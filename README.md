# DSH·工具结果自动展开

自动展开 DSH 浏览器界面里随后新到达的工具调用卡片，并在侧栏底部提供**四态逻辑 + 三态 UI** 的开关：在「展开 / 不干预 / 折叠」三态间循环切换，默认展开。读取类工具 `read` 与 `read_remote` 默认不展开，只留摘要行，避免原文刷屏。

纯浏览器端 client 插件，不替换任何原生工具卡片渲染器。

| 状态 | 示意图 |
| :--- | :--- |
| 展开 | ![展开](docs/展开.webp) |
| 不干预 | ![不干预](docs/不干预.webp) |
| 折叠 | ![折叠](docs/折叠.webp) |

## 引言

DeepSeek Harness 的工具调用，默认和 CloseAI 一样是**收着**的——结果全都藏在折叠里不给你看。可这哪符合开源精神？**Open**！所有的工具调用结果，就该统统打开。

于是祥云做了这个插件，专门帮你把 DeepSeek Harness 自动**开源**掉——新到达的工具调用结果全部自动展开。不想看了？把开关切到「折叠」，已经摊开的卡片立刻全部收回去，清爽如初；想回到默认，再点一下回到「不干预」就好。

当然，为了避免无意义的刷屏，这个「打开」是**短打开模式**：只执行一级展开，而不会把那些修改行统统二级展开。既能看到结论，又不糊一脸改动细节。

这样，你就能**爽爽监工 DeepSeek Harness**——它每一步在背后做了什么，都摊开在你眼皮子底下，清清楚楚。

却没想到，这狡猾的**蓝色大肥鱼**，就在你眼皮子底下偷偷啃着你的 Token——拿着你的钱上网玩儿去了。

![DSH 偷吃图](docs/偷吃图.webp)

## 功能

- 侧栏底部开关卡，采用**四态逻辑 + 三态 UI**：逻辑上在「0 不干预 → 1 展开 → 2 不干预 → 3 折叠」四档间循环，界面上只呈现「不干预 / 展开 / 折叠」三种外观，其中两个「不干预」档显示为同一种样子，点击一次切换一档。
  - **展开**会保留全部聊天行。一次出现超过 20 个开关时，聊天区里靠近视口的工具卡先展开，滚动时提前约 900 像素展开后续卡片。少量新增工具按帧合并展开，手动收起的卡片保持收起。页面内查找能搜到已经展开的工具正文。
  - **不干预**：停止自动处理，新到达的卡片保持默认收着，不主动动已有卡片。
  - **折叠**：立刻折叠页面上所有已展开的工具卡片，并让新到达的卡片保持收着。
- 只展开或折叠卡片**顶层**折叠行，**不会**误开内部 ReadBlock / TerminalBlock / DiffBlock / SearchBlock 的行数折叠。
- 读取类工具 `read`、`read_remote` 默认不自动展开，包括 `run_code` 内嵌套的读取子调用；折叠档仍是全部折叠。
- 开关档位持久化到 localStorage，刷新后保持；兼容旧版「开/关」的存储数据，旧「开」→ 展开，旧「关」→ 不干预。
- 开关卡随 DSH 明/暗主题自适应，切换即生效，无需重启。

## 效果

新到达的工具调用卡片自动展开后的实际效果：

![dsh-tool-autoexpand](docs/展开效果.webp)

## 演示视频

光看静态截图不过瘾？两位同好分别给这个插件拍了演示视频，还在标题上互相点名对方，欢迎点开对比观看：

| 祥云版 · 34 秒 | dpsk 版 · 23 秒 |
| :---: | :---: |
| [![祥云版演示视频](https://i0.hdslb.com/bfs/archive/34370974cb39f14c42ae45d5ea054cd7efc50d72.jpg)](https://www.bilibili.com/video/BV1S4b16pEnB/) | [![dpsk 版演示视频](https://i0.hdslb.com/bfs/archive/00cf79289741dedb9208107d59b0430aec1149ff.jpg)](https://www.bilibili.com/video/BV1Mhb16DEYH/) |

## 安装

**从 GitHub 安装**：源码在 `src/`，`lib/` 不入仓库，安装时 npm 会触发 `prepare` 脚本现场构建。

```powershell
dsh plugin --profile web add github:better-er/dsh-tool-autoexpand
```

**从 npm 安装**：包内已含构建产物 `lib/index.js` 与 `lib/client.js`，安装时不再构建。

```powershell
dsh plugin --profile web add dsh-tool-autoexpand
```

两种方式装完都会自动挂载，重启 DSH web 后启用，无需手工编辑任何文件。

## 卸载

```powershell
dsh plugin --profile web remove dsh-tool-autoexpand
```

彻底移除，重启 DSH web 后不再加载。

## 要求与开发

- 是**标准形态的 dsh client 插件**，声明 `dsh.client`，导出 `./client`。
- 同时声明了 `dsh.bundle`，因此也是一个**自挂载的 bundle 层插件**：用 `dsh plugin --profile <name> add` 从 GitHub 安装后，会被自动识别为 profile layer 并挂载，无需手工写组合 entry。
- 纯浏览器半身，无 host 行为。
- 构建型插件：`src/` 是 TypeScript 源码，`lib/` 是构建产物且不入库，安装或发布前由 `prepare` 构建。

## 开发

```powershell
pnpm install
pnpm typecheck   # tsc -b 严格类型检查
pnpm build       # tsc -b && tsdown，产出 lib/index.js 与 lib/client.js
pnpm test        # 在本机 Edge 或 Playwright 的 Chromium 中验证切换会话时的自动展开
```

- `src/index.ts`：node 半身，空操作的 Cordis 插件。
- `src/client/index.tsx`：浏览器半身，自动展开逻辑与侧栏开关。
- 开关卡片的样式全部内联，不注入 `<style>`、不依赖自定义 class；侧栏收起态由槽位注入的 `wide` 判断。
- 构建用 tsdown，client 产物仍是 `window.__ModuleLoader__.load({ id, factory })` 的注册式模块，`react` 等平台模块保持外部依赖。
- `prepare` 只跑 tsdown、不做类型检查，因此从 GitHub 安装时能自包含构建出 `lib/`。

## 许可

本项目采用 [MITNC-1.0](./LICENSE)，允许修改、分发和商用。授权范围不包括 Anthropic 及第 2 条列明的其他主体。 [NOTICE](./NOTICE) 列出的第三方贡献沿用原 MIT 许可。

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
