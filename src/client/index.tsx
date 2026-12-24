/**
 * dsh-tool-autoexpand 的浏览器半身。
 *
 * 按帧合并工具卡的展开操作，保留内部的行数折叠和用户手动收起的卡片。
 * 侧栏开关依次为不干预、展开、不干预、折叠，档位存入 localStorage。
 *
 * @module dsh-tool-autoexpand/client
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'

/** 插件名，同时也是配置项 id。 */
export const name = 'dsh-tool-autoexpand'
/** 本插件需要的客户端服务。 */
export const inject = ['slots', 'locale']

/** 开关档位：0 不干预，1 展开，2 不干预，3 折叠。 */
type Mode = 0 | 1 | 2 | 3

/** 单档在界面上的文案。 */
interface ModeMeta {
  readonly pill: string
  readonly title: string
  readonly desc: string
}

/** 支持的界面语言。 */
type Lang = 'zh' | 'en'

/** 开关组件全部界面文案。 */
interface Copy {
  readonly cardTitle: string
  readonly hint: string
  readonly modeLabel: string
  readonly hintAriaLabel: string
  readonly modes: Record<Mode, ModeMeta>
}

/** 中英文双语文案表，逻辑有 4 档而界面保留「不干预 / 展开 / 折叠」三种外观。 */
const COPY: Record<Lang, Copy> = {
  zh: {
    cardTitle: '展开工具调用',
    hint: '轮次结束时 DSH 会收回展开，想常开请把展示模式切成「{mode}」',
    modeLabel: '完全展开',
    hintAriaLabel: '展开说明',
    modes: {
      0: { pill: '不干预', title: '展开工具调用：不干预', desc: '不做处理' },
      1: { pill: '　展开', title: '展开工具调用：展开', desc: '靠近视口自动展开' },
      2: { pill: '不干预', title: '展开工具调用：不干预', desc: '不做处理' },
      3: { pill: '折叠　', title: '展开工具调用：折叠', desc: '全部折叠' },
    },
  },
  en: {
    cardTitle: 'Expand tool calls',
    hint: 'DSH re-collapses when the turn ends. To keep it open, set Work details to "{mode}".',
    modeLabel: 'Verbose',
    hintAriaLabel: 'Expansion hint',
    modes: {
      0: { pill: 'Leave', title: 'Expand tool calls: Leave alone', desc: 'No action' },
      1: { pill: 'Expand', title: 'Expand tool calls: Expand', desc: 'Expand near view' },
      2: { pill: 'Leave', title: 'Expand tool calls: Leave alone', desc: 'No action' },
      3: { pill: 'Collapse', title: 'Expand tool calls: Collapse', desc: 'Collapse all' },
    },
  },
}

/** 将语言标识归一为 `en` 或 `zh`，未知或缺失时回退为 `zh`。 */
function resolveLang(raw: string | undefined): Lang {
  const normalized = raw?.trim().toLowerCase() ?? ''
  if (normalized.startsWith('en')) return 'en'
  if (normalized.startsWith('zh')) return 'zh'
  return 'zh'
}

/** 按宿主 locale 服务、`document.documentElement.lang`、`navigator.language` 顺序探测语言。 */
function detectLang(ctx: ClientContext, doc: Document | null): Lang {
  const getService = ctx.get as ((service: string) => unknown) | undefined
  const locale = typeof getService === 'function'
    ? (getService.call(ctx, 'locale') as { getSnapshot?: () => { active?: string } } | undefined)
    : undefined
  const active = locale?.getSnapshot?.()?.active?.trim()
  if (active) return resolveLang(active)
  const docLang = doc?.documentElement?.lang?.trim()
  if (docLang) return resolveLang(docLang)
  const navLang = typeof navigator !== 'undefined' ? navigator.language?.trim() : ''
  if (navLang) return resolveLang(navLang)
  return 'zh'
}

/**
 * 读取宿主当前语言下「完全展开」档位的名称。
 * 通过 `chat` 字典取设置项文案；服务、字典或键缺失时返回 null，调用方改用内置档位名。
 */
function hostModeName(ctx: ClientContext): string | null {
  const getService = ctx.get as ((service: string) => unknown) | undefined
  const locale = typeof getService === 'function'
    ? (getService.call(ctx, 'locale') as { bind?: (ns: string) => (key: string) => string } | undefined)
    : undefined
  if (locale === undefined || typeof locale.bind !== 'function') return null
  const tChat = locale.bind('chat')
  if (typeof tChat !== 'function') return null
  const name = tChat('settings.transcript.verbose')
  if (typeof name !== 'string' || name === '' || name === 'settings.transcript.verbose') return null
  return name
}

/** localStorage 键名，沿用旧版以便无缝升级。 */
const STORE_KEY = 'dsh-tool-autoexpand.enabled'

/** 同时覆盖窗口和 DSH 内层的滚动区域。 */
const VIEW_MARGIN = { rootMargin: '900px 0px', scrollMargin: '900px 0px' }

/** 默认不自动展开的读取类工具名，展开后内容太长会刷屏。 */
const SKIP_TOOLS = ['read', 'read_remote']

/**
 * 命中读取类工具卡的选择器。
 * read 与通用卡片用 data-tool 标注；dsh-remote-file-system 自绘的 read_remote 卡片根只有专用 class，
 * 所以补一条 .dsh-rfs-root 兜底。
 */
const SKIP_TOOL_SCOPE = `${SKIP_TOOLS.map(name => `[data-tool="${name}"]`).join(', ')}, .dsh-rfs-root`

/** 元素是否位于默认不展开的读取类工具卡内部。 */
function insideSkippedTool(el: Element): boolean {
  return el.closest(SKIP_TOOL_SCOPE) !== null
}

/** 非按钮元素也可能带 disabled 属性，读不到时按未禁用处理。 */
function isDisabled(el: HTMLElement): boolean {
  return (el as HTMLElement & { disabled?: boolean }).disabled === true
}

/** 流式替换纯文本时，待展开的控件仍然留在原处。 */
function removedElement(nodes: NodeList): boolean {
  for (const node of nodes) if (node instanceof Element) return true
  return false
}

/** sidebar.footer.action 槽位注入的 owner 面。 */
interface ToggleProps {
  /** 侧栏是否为宽栏；false 表示收起成窄 rail。 */
  readonly wide: boolean
}

/** 开关卡头部一行：图标、标题、状态胶囊。 */
const HEAD_STYLE: CSSProperties = { display: 'flex', alignItems: 'center', gap: '7px', minWidth: 0 }
/** 收起态头部去掉间距，只留居中的图标。 */
const HEAD_COLLAPSED_STYLE: CSSProperties = { ...HEAD_STYLE, gap: 0 }
/** 头部左侧图标。 */
const ICON_STYLE: CSSProperties = {
  display: 'inline-flex',
  flex: 'none',
  width: '16px',
  height: '16px',
  alignItems: 'center',
  justifyContent: 'center',
  opacity: 0.85,
}
/** 卡片标题。 */
const TITLE_STYLE: CSSProperties = {
  fontSize: '12.5px',
  fontWeight: 600,
  lineHeight: '16px',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
}
/** 卡片副标题，说明当前档位做了什么。 */
const DESC_STYLE: CSSProperties = {
  fontSize: '11px',
  lineHeight: '14px',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  color: 'var(--dsw-alias-label-secondary)',
}
/** 头部右侧的状态胶囊，三态平等，靠文字区分。 */
const PILL_STYLE: CSSProperties = {
  marginLeft: 'auto',
  flex: 'none',
  display: 'inline-flex',
  alignItems: 'center',
  gap: '5px',
  height: '20px',
  padding: '0 7px',
  borderRadius: '10px',
  border: '1px solid var(--dsw-alias-border-l2)',
  background: 'var(--dsw-alias-surface-elevated)',
  fontSize: '10.5px',
  lineHeight: 1,
  fontWeight: 600,
  letterSpacing: '.2px',
  color: 'var(--dsw-alias-label-secondary)',
}

/** 提示图标：点开或悬浮时给出抗折叠说明。 */
const HINT_ICON_STYLE: CSSProperties = {
  flex: 'none',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '14px',
  height: '14px',
  borderRadius: '50%',
  border: '1px solid var(--dsw-alias-border-l2)',
  fontSize: '9.5px',
  lineHeight: 1,
  fontWeight: 600,
  color: 'var(--dsw-alias-label-secondary)',
  cursor: 'pointer',
}

/** 提示行：说明抗折叠该用 DSH 自带的展示模式，插件不再重复实现。 */
const HINT_STYLE: CSSProperties = {
  fontSize: '10.5px',
  lineHeight: '14px',
  whiteSpace: 'normal',
  color: 'var(--dsw-alias-label-secondary)',
  opacity: 0.85,
}

/**
 * 把自动展开逻辑与侧栏开关挂到客户端上下文。
 * @param ctx 客户端根上下文。
 */
export function apply(ctx: ClientContext): void {
  const slots = ctx.slots
  const DOC: Document | null = typeof document !== 'undefined' ? document : null

  /** 当前档位，先给默认值，再由 localStorage 覆盖。 */
  const state: { mode: Mode } = { mode: 1 }
  const storedMode = readStoredMode()
  if (storedMode !== null) state.mode = storedMode

  let observer: MutationObserver | null = null
  const CARD = '[data-chat-flow-kind="tool-call"]'
  const CANDIDATE = '[aria-expanded="false"],' + CARD
  const pending = new Set<HTMLElement>()
  const hiddenCards = new Set<HTMLElement>()
  const waiting = new Set<HTMLElement>()
  let visibility: IntersectionObserver | null = null
  let frame: number | null = null

  /** 只处理过程组、工具活动和卡片折叠行，保留代码与输出的行数开关。 */
  function collect(el: HTMLElement): void {
    if (el.hasAttribute('data-turn-process-hidden') && el.matches(CARD)) hiddenCards.add(el)
    if (el.getAttribute('aria-expanded') !== 'false') return
    if (el.tagName === 'BUTTON') {
      if (!el.matches('[data-turn-process],[data-process-activity]')) return
    } else if (!el.closest(CARD)) return
    if (!insideSkippedTool(el)) pending.add(el)
  }

  /** 观察器每次只检查新增子树，嵌套卡片挂载时再收集下一层。 */
  function collectIn(scope: Element | Document): void {
    if (scope instanceof HTMLElement && scope.matches(CANDIDATE)) collect(scope)
    for (const el of scope.querySelectorAll<HTMLElement>(CANDIDATE)) collect(el)
  }

  function forget(el: HTMLElement): void {
    if (waiting.delete(el)) visibility?.unobserve(el)
  }

  function expand(el: HTMLElement): void {
    if (el.isConnected && !isDisabled(el) && el.getAttribute('aria-expanded') === 'false') el.click()
  }

  /** 大批量挂载时让浏览器判断距离，滚动过程中每个开关只处理一次。 */
  function waitForView(el: HTMLElement): void {
    visibility ??= new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (!(target instanceof HTMLElement) || !waiting.has(target) || !isIntersecting) continue
        forget(target)
        expand(target)
      }
    }, VIEW_MARGIN)
    waiting.add(el)
    visibility.observe(el)
  }

  /** 分组内还有一层聊天流，轮次按钮位于外层。 */
  function chatScope(el: HTMLElement): Element {
    return el.closest('[data-chat-flow]:not([data-step-process-content]), #root') ?? el.ownerDocument.documentElement
  }

  /** 每个相关会话只查一次，按会话区分相同的轮次编号。 */
  function collectHiddenTurns(): void {
    const scopes = new Map<Element, Set<string>>()
    for (const card of hiddenCards) {
      const turn = card.dataset.chatTurn
      if (!card.isConnected || turn === undefined) continue
      const scope = chatScope(card)
      const turns = scopes.get(scope)
      if (turns) turns.add(turn)
      else scopes.set(scope, new Set([turn]))
    }
    hiddenCards.clear()
    for (const [scope, turns] of scopes) {
      for (const button of scope.querySelectorAll<HTMLButtonElement>('button[data-turn-process][aria-expanded="false"]')) {
        const turn = button.dataset.turnProcess
        if (turn !== undefined && turns.has(turn) && chatScope(button) === scope) pending.add(button)
      }
    }
  }

  /** 宿主先恢复阅读位置，少量新增工具与嵌套卡片仍在同一帧展开。 */
  function expandPending(): void {
    frame = null
    if (hiddenCards.size > 0) collectHiddenTurns()
    const bulk = pending.size > 20 && typeof IntersectionObserver !== 'undefined'
    for (const el of pending) {
      if (!el.isConnected || isDisabled(el) || el.getAttribute('aria-expanded') !== 'false') continue
      if (bulk && el.closest('[data-chat-flow]')) waitForView(el)
      else expand(el)
    }
    pending.clear()
  }

  function scheduleExpansion(): void {
    if (frame !== null || pending.size + hiddenCards.size === 0) return
    frame = requestAnimationFrame(expandPending)
  }

  /**
   * 只折叠工具调用卡片的顶层折叠行。
   * 点击每个 aria-expanded="true" 且非 <button> 的元素；内层行数折叠是真 <button>，会被跳过，
   * 卡片只收回到摘要行，不会缩进嵌套的行数块。
   */
  function collapseCard(root: Element): void {
    if (!(root instanceof HTMLElement)) return
    for (const el of root.querySelectorAll<HTMLElement>('[aria-expanded="true"]')) {
      if (el.tagName === 'BUTTON') continue
      if (isDisabled(el)) continue
      try {
        el.click()
      } catch (error) {
        console.warn('[dsh-tool-autoexpand] 收起工具卡失败', error)
      }
    }
  }

  /** 折叠页面上所有已展开的工具调用卡片，开关切到折叠档时调用。 */
  function collapseAll(): void {
    if (!DOC) return
    for (const root of DOC.querySelectorAll('[data-chat-flow-kind="tool-call"]')) collapseCard(root)
  }

  /** 离开展开档时释放待处理节点。 */
  function stop(): void {
    observer?.disconnect()
    observer = null
    visibility?.disconnect()
    visibility = null
    waiting.clear()
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null
    pending.clear()
    hiddenCards.clear()
  }

  /** 切换档位时收集已有卡片，后续新增卡片按帧合并。 */
  function start(): void {
    if (!DOC || observer) return
    observer = new MutationObserver(mutations => {
      let removed = false
      for (const mutation of mutations) {
        if (mutation.type === 'attributes') {
          const el = mutation.target
          if (!(el instanceof HTMLElement)) continue
          // 只补上刚有开关或刚解除禁用的控件，保留用户手动收起的卡片。
          if (mutation.attributeName === 'aria-expanded' && mutation.oldValue !== null) {
            // 同值重写保留等待位置，同批次内真正收起的记录仍会取消展开。
            if (mutation.oldValue === 'false' && el.getAttribute('aria-expanded') === 'false') continue
            forget(el)
            pending.delete(el)
            continue
          }
          if (!isDisabled(el)) collect(el)
          continue
        }
        if (!removed && waiting.size > 0 && mutation.removedNodes.length > 0) removed = removedElement(mutation.removedNodes)
        for (const node of mutation.addedNodes) {
          if (node instanceof Element) collectIn(node)
        }
      }
      if (removed) {
        for (const el of waiting) if (!el.isConnected) forget(el)
      }
      scheduleExpansion()
    })
    observer.observe(DOC.querySelector('#root') ?? DOC.documentElement, {
      childList: true, subtree: true, attributeFilter: ['disabled', 'aria-expanded'], attributeOldValue: true,
    })
    collectIn(DOC)
    scheduleExpansion()
  }

  /** 读取四档开关，旧版 1 对应展开，0 对应不干预。 */
  function readStoredMode(): Mode | null {
    const storage = DOC?.defaultView?.localStorage
    if (!storage) return null
    try {
      const value = storage.getItem(STORE_KEY)
      if (value === '0' || value === '1' || value === '2' || value === '3') return Number(value) as Mode
    } catch (error) {
      console.warn('[dsh-tool-autoexpand] 读取展开档位失败', error)
    }
    return null
  }

  /** 在当前浏览器保存档位。 */
  function writeStoredMode(mode: Mode): void {
    const storage = DOC?.defaultView?.localStorage
    if (!storage) return
    try {
      storage.setItem(STORE_KEY, String(mode))
    } catch (error) {
      console.warn('[dsh-tool-autoexpand] 保存展开档位失败', error)
    }
  }

  /**
   * 按档位应用全局行为：只对「展开」档启动观察器并展开全页，
   * 「折叠」档停止观察器并折叠全页，两个「不干预」档停止观察器且不动已有卡片。
   */
  function applyMode(mode: Mode): void {
    if (mode === 1) {
      start()
    } else if (mode === 3) {
      stop()
      collapseAll()
    } else {
      stop()
    }
  }

  /**
   * 收起态/展开态共用的图标，语义为「自动展开工具调用」。
   * 上方三条横线表示内容行，底部是向下展开的实心箭头；单色 currentColor 跟随主题。
   */
  function ToolExpandIcon(): ReactElement {
    return (
      <svg viewBox="0 0 16 16" width={16} height={16} fill="currentColor" aria-hidden="true">
        <rect x={2.5} y={3} width={11} height={1.8} rx={0.9} />
        <rect x={2.5} y={6} width={9} height={1.8} rx={0.9} />
        <rect x={2.5} y={9} width={7} height={1.8} rx={0.9} />
        <path d="M8 11 10.4 13.4 8 15.8 5.6 13.4 8 11Z" />
      </svg>
    )
  }

  /** 侧栏底部的开关卡，点击在四档间循环；样式全部内联，不注入任何 CSS。 */
  function Toggle({ wide }: ToggleProps): ReactElement {
    const [mode, setMode] = useState<Mode>(state.mode)
    const [lang, setLang] = useState<Lang>(() => detectLang(ctx, DOC))
    const [modeName, setModeName] = useState<string | null>(() => hostModeName(ctx))
    const [hovered, setHovered] = useState(false)
    const [pressed, setPressed] = useState(false)
    const [showHint, setShowHint] = useState(false)
    const ref = useRef<HTMLButtonElement | null>(null)
    const copy = COPY[lang]
    const meta = copy.modes[mode]
    const hint = copy.hint.replace('{mode}', () => modeName ?? copy.modeLabel)

    // 监听宿主语言切换，使侧栏文案与引用的设置项名称随界面语言即时更新。
    useEffect(() => {
      const refresh = (): void => {
        setLang(detectLang(ctx, DOC))
        setModeName(hostModeName(ctx))
      }
      refresh()
      const subscribe = (ctx as {
        on?: (event: string, listener: () => void) => (() => void) | undefined
      }).on
      if (typeof subscribe !== 'function') return
      const dispose = subscribe.call(ctx, 'locale/change', refresh)
      return typeof dispose === 'function' ? dispose : undefined
    }, [])

    // 侧栏底部改为纵向排列，让开关占满整行，卸载时还原。
    useEffect(() => {
      const el = ref.current
      if (!el) return
      const container = el.closest<HTMLElement>('[class*="footerActions"]')
      if (!container) return
      const previousDirection = container.style.flexDirection
      const previousAlign = container.style.alignItems
      container.style.flexDirection = 'column'
      container.style.alignItems = wide ? 'stretch' : 'center'
      return () => {
        container.style.flexDirection = previousDirection
        container.style.alignItems = previousAlign
      }
    }, [wide])

    const background = pressed
      ? 'var(--dsw-alias-interactive-bg-active)'
      : hovered
        ? 'var(--dsw-alias-interactive-bg-hover)'
        : 'transparent'

    const buttonStyle: CSSProperties = wide
      ? {
          display: 'flex',
          flexDirection: 'column',
          gap: '5px',
          width: '100%',
          minWidth: 0,
          padding: '7px 9px 8px',
          border: `1px solid ${hovered ? 'var(--dsw-alias-border-l2)' : 'var(--dsw-alias-border-l1)'}`,
          borderRadius: '9px',
          background,
          cursor: 'pointer',
          textAlign: 'left',
          color: 'var(--dsw-alias-label-primary)',
          fontFamily: 'inherit',
          transition: 'background .12s ease,border-color .12s ease',
        }
      : {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: '36px',
          height: '36px',
          padding: 0,
          border: '1px solid transparent',
          borderRadius: '12px',
          background,
          cursor: 'pointer',
          color: 'var(--dsw-alias-label-primary)',
          fontFamily: 'inherit',
        }

    return (
      <button
        ref={ref}
        data-mode={String(mode)}
        type="button"
        title={meta.title}
        aria-label={meta.title}
        style={buttonStyle}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => {
          setHovered(false)
          setPressed(false)
        }}
        onMouseDown={() => setPressed(true)}
        onMouseUp={() => setPressed(false)}
        onClick={() => {
          const next = ((mode + 1) % 4) as Mode
          setMode(next)
          state.mode = next
          writeStoredMode(next)
          applyMode(next)
        }}
      >
        <span style={wide ? HEAD_STYLE : HEAD_COLLAPSED_STYLE}>
          <span style={ICON_STYLE} aria-hidden="true">
            <ToolExpandIcon />
          </span>
          {wide && <span style={TITLE_STYLE}>{copy.cardTitle}</span>}
          {wide && mode === 1 && (
            <span
              style={HINT_ICON_STYLE}
              role="button"
              tabIndex={0}
              title={hint}
              aria-label={copy.hintAriaLabel}
              aria-expanded={showHint}
              onClick={(event) => {
                event.stopPropagation()
                setShowHint(value => !value)
              }}
            >?</span>
          )}
          {wide && <span style={PILL_STYLE}>{meta.pill}</span>}
        </span>
        {wide && <span style={DESC_STYLE}>{meta.desc}</span>}
        {wide && mode === 1 && showHint && (
          <span style={HINT_STYLE}>{hint}</span>
        )}
      </button>
    )
  }

  slots.inject('sidebar.footer.action', () =>
    slots.register(
      {
        name: 'sidebar.footer.action',
        id: 'dsh-tool-autoexpand-toggle',
        order: 20,
      },
      Toggle,
    ),
  )

  ctx.effect(() => {
    applyMode(state.mode)
    return () => {
      stop()
    }
  })
}

/** 兼容旧产物的默认导出形态：同时提供命名导出与 default。 */
export default { name, inject, apply }
