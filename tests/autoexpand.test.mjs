import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

async function loadPlugin(t) {
  const browser = await chromium.launch(process.platform === 'win32' ? { channel: 'msedge' } : {})
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.route('http://localhost/', route => route.fulfill({ contentType: 'text/html', body: '<main id="root"></main>' }))
  await page.goto('http://localhost/')
  await page.evaluate(() => {
    const root = document.getElementById('root')
    window.framesRequested = 0
    const request = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = fn => {
      window.framesRequested++
      return request(fn)
    }
    window.settle = () => new Promise(resolve => request(() => request(() => request(resolve))))
    window.__ModuleLoader__ = {
      load({ factory }) {
        const plugin = factory(() => ({}))
        plugin.apply({ slots: { inject() {} }, effect(start) { window.stopPlugin = start() } })
      },
    }
    window.clicked = []
    root.addEventListener('click', event => {
      const el = event.target
      window.clicked.push(el.id)
      el.setAttribute('aria-expanded', String(el.getAttribute('aria-expanded') === 'false'))
      if (el.id === 'outer' && el.getAttribute('aria-expanded') === 'true') {
        el.insertAdjacentHTML('afterend', '<div id="nested" aria-expanded="false"></div>')
      }
    })
  })
  await page.addScriptTag({ path: fileURLToPath(new URL('../lib/client.js', import.meta.url)) })
  return page
}

test('重复写入折叠状态保留本帧待展开项，手动收起仍然生效', async t => {
  const page = await loadPlugin(t)
  const clicks = await page.evaluate(async () => {
    const root = document.getElementById('root')
    root.innerHTML = '<button id="same" data-process-activity aria-expanded="false"></button><button id="manual" data-process-activity aria-expanded="false"></button>'
    await Promise.resolve()
    document.getElementById('same').setAttribute('aria-expanded', 'false')
    const manual = document.getElementById('manual')
    manual.click()
    manual.click()
    manual.setAttribute('aria-expanded', 'false')
    window.clicked = []
    await window.settle()
    return window.clicked
  })
  assert.deepEqual(clicks, ['same'])
})

test('嵌套工具卡只展开本会话的轮次，每帧仅在会话内查询一次', async t => {
  const page = await loadPlugin(t)
  const result = await page.evaluate(async () => {
    const root = document.getElementById('root')
    root.innerHTML = ['left', 'right'].map(id => '<section data-chat-flow id="' + id + '"><button id="' + id + '-turn" data-turn-process="1" aria-expanded="true"></button><div data-chat-flow data-step-process-content></div></section>').join('')
    await window.settle()
    document.getElementById('left-turn').click()
    document.getElementById('right-turn').click()
    await window.settle()
    window.clicked = []
    const queries = []
    for (const scope of [document, root, ...root.querySelectorAll('section')]) {
      const query = scope.querySelectorAll.bind(scope)
      scope.querySelectorAll = selector => {
        if (selector.includes('data-turn-process')) queries.push(scope.id ?? 'document')
        return query(selector)
      }
    }
    const group = root.querySelector('#left [data-step-process-content]')
    group.innerHTML = '<div data-chat-flow-kind="tool-call" data-chat-turn="1" data-turn-process-hidden></div>'.repeat(20)
    await window.settle()
    return { clicks: window.clicked, queries }
  })
  assert.deepEqual(result.clicks, ['left-turn'])
  assert.deepEqual(result.queries, ['left'])
})

test('流式替换纯文本跳过等待列表，移除子树时释放观察', async t => {
  const page = await loadPlugin(t)
  const result = await page.evaluate(async () => {
    const root = document.getElementById('root')
    root.innerHTML = '<div id="stream">内容</div><section data-chat-flow style="height:400px;overflow:auto">' + '<button data-process-activity aria-expanded="false" style="display:block;height:100px"></button>'.repeat(64) + '</section>'
    const flow = root.lastElementChild
    const last = flow.lastElementChild
    const stream = root.firstElementChild
    await window.settle()
    let reads = 0
    let released = 0
    const connected = Object.getOwnPropertyDescriptor(Node.prototype, 'isConnected').get
    Object.defineProperty(last, 'isConnected', { get() { reads++; return connected.call(this) } })
    const unobserve = IntersectionObserver.prototype.unobserve
    IntersectionObserver.prototype.unobserve = function (target) {
      if (target === last) released++
      return unobserve.call(this, target)
    }
    for (let i = 0; i < 100; i++) {
      stream.textContent = String(i)
      await Promise.resolve()
    }
    const textReads = reads
    flow.remove()
    await window.settle()
    return { textReads, released }
  })
  assert.deepEqual(result, { textReads: 0, released: 1 })
})

test('切换会话时合并展开，保留手动收起与行数开关', async t => {
  const page = await loadPlugin(t)
  const first = await page.evaluate(async () => {
    const root = document.getElementById('root')
    root.innerHTML = '<button id="turn" data-turn-process="1" aria-expanded="false"></button><div data-chat-flow-kind="tool-call" data-chat-turn="1" data-turn-process-hidden><div id="outer" aria-expanded="false"></div><button aria-expanded="false" id="lines"></button><div data-tool="read"><div aria-expanded="false" id="read"></div></div><div class="dsh-rfs-root"><div aria-expanded="false" id="remote"></div></div></div>'
    for (let i = 0; i < 60; i++) root.insertAdjacentHTML('beforeend', `<button id="task${i}" data-process-activity aria-expanded="false"></button>`)
    await window.settle()
    return { clicks: window.clicked, frames: window.framesRequested }
  })
  assert.equal(first.frames, 2)
  assert.deepEqual(first.clicks, ['turn', 'outer', ...Array.from({ length: 60 }, (_, i) => 'task' + i), 'nested'])
  const later = await page.evaluate(async () => {
    document.getElementById('outer').click()
    window.clicked = []
    const root = document.getElementById('root')
    root.insertAdjacentHTML('beforeend', '<button data-process-activity disabled id="late" aria-expanded="false"></button>')
    await window.settle()
    document.getElementById('late').disabled = false
    await window.settle()
    return window.clicked
  })
  assert.deepEqual(later, ['late'])
  await page.evaluate(() => {
    const root = document.getElementById('root')
    root.innerHTML = '<section data-chat-flow style="height:400px;overflow:auto"></section>'
    const flow = root.firstChild
    for (let i = 0; i < 64; i++) flow.insertAdjacentHTML('beforeend', `<button style="height:100px;display:block" id="row${i}" data-process-activity aria-expanded="false"></button>`)
  })
  await page.waitForSelector('#row0[aria-expanded=true]')
  assert.equal(await page.locator('#row63').getAttribute('aria-expanded'), 'false')
  await page.evaluate(async () => {
    document.getElementById('row0').click()
    document.getElementById('row61').setAttribute('aria-expanded', 'false')
    document.getElementById('row62').click()
    document.getElementById('row62').click()
    await window.settle()
    document.getElementById('row63').scrollIntoView()
  })
  await page.waitForSelector('#row63[aria-expanded=true]')
  assert.equal(await page.locator('#row61').getAttribute('aria-expanded'), 'true')
  assert.equal(await page.locator('#row62').getAttribute('aria-expanded'), 'false')
  await page.evaluate(async () => {
    document.getElementById('row0').scrollIntoView()
    await window.settle()
  })
  assert.equal(await page.locator('#row0').getAttribute('aria-expanded'), 'false')
  assert.equal(await page.locator('#row32').getAttribute('aria-expanded'), 'false')
  const after = await page.evaluate(async () => {
    const root = document.getElementById('root')
    window.clicked = []
    const previous = root.firstChild
    root.innerHTML = '<button data-turn-process="2" id="removed" aria-expanded="false"></button>'
    await Promise.resolve()
    root.replaceChildren()
    await window.settle()
    root.innerHTML = '<button data-turn-process="3" id="cancelled" aria-expanded="false"></button>'
    await Promise.resolve()
    window.stopPlugin()
    root.replaceChildren(previous)
    document.getElementById('row32').scrollIntoView()
    await window.settle()
    return window.clicked
  })
  assert.deepEqual(after, [])
})
