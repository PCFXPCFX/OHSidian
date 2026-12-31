# 窗口总状态机规格 v2.0（布局模式 × 边框样式 × 系统状态栏）

> **状态：已作为设计基线入库（2026-12-13，rev 244）。** 本文是实现与回归的唯一对照表；
> 「应该是什么」以本文为准，「现在是什么」以代码与 [WINDOW-BEHAVIOR](WINDOW-BEHAVIOR.md) 为准。
> §9.2 的差距清单落地状态见本文末尾「落地记录」；回归按 §10 的 18 行矩阵执行。
# OHSidian 窗口总状态机规格 v2.0——布局模式 × 边框样式 × 系统状态栏统一设计

> **文档性质**：设计稿（规格），供实现与回归对照。基线代码 `rebase/electron-oh40 @ 138eaaa`（渲染补丁 rev 242，2026-12-13 拉取，为分支尖端）。
> **设计依据**：三方资料 + 全量代码取证——① 华为官方 FAQ/最佳实践（窗口装饰、沉浸式、自由多窗语义）；② Obsidian 官方文档与论坛（Window frame style 三值语义）；③ CPF-Electron 引擎（Electron-OH v40.0.1，AtomGit `CPF-Electron/Electron`，含 `libadapter.so` 符号取证）；④ 本仓库真机实证（docs/ENGINE-NOTES.md、docs/WINDOW-BEHAVIOR.md 与 git 提交记录）。
> **覆盖维度**（用户点名）：窗口模式（Obsidian 触摸/桌面）、窗口边框样式（隐藏/原生/Obsidian 风格）、是否隐藏系统状态栏、各状态切换注意事项。
> **原则**：与代码冲突时以代码与真机实证为准；本规格只定义「应该是什么」，落地差距见 §10。

---

## 0. 摘要

OHSidian 的窗口问题从来不是单个 API 用错，而是**三个用户维度（布局模式、边框样式、状态栏）分散在四个写入者手里，彼此用闩锁隔离、用轮询兜底、用纪元握手**。本规格把三者统一为一台**「1 + 4」状态机**：

```
L0 DeviceProfile（设备形态，进程常量）
L1 WindowShape（窗口形状子机，8 态，事件驱动）      ← 已存在，保留
L2 FormRegime（形态域：TOUCH / WINDOW，200ms 迟滞）  ← 已存在，保留
   ┌──────────────────────────────────────────────┐
   │ 三个用户维度子机（正交，各自独立转移）            │
   │  M1 LayoutMode   布局模式机（触摸/桌面 + override）│
   │  M2 FrameDecor   边框样式机（隐藏/原生/Obsidian） │
   │  M3 SystemBars   状态栏机（显/隐 + 沉浸式）       │
   └──────────────────────────────────────────────┘
   横切：视口校准组 + 焦点仲裁（多窗口单写者）
```

三条设计铁律：

1. **单一执行入口**：所有 WMS 写入只从 `applyWindowMode` 一条流水线发出；引擎桥（`AppWindow.*`）与外部写入者只提交「请求」，不直接写 WMS。
2. **状态即守卫**：801 禁区、沉浸式四步链、自由窗强制标题栏等平台怪癖全部编码为「形状 × 形态 × 能力」的**决策表**，不再散落为 if 分支和闩锁。
3. **用户意图最高、系统事件为准、闩锁必须配复位钥匙**：override 锁死发布值；形状由 WMS 事件驱动；任何「已应用」缓存必须能被明确的几何事件作废。

---

## 1. 设计动机：为什么必须是一台统一状态机

现状（138eaaa）已经收敛了大半：`WindowShapeMachine` 管形状、`settleWindowForm` 管形态、`applyCaption/applySystemBars` 管边框与栏、`decorWriteEpoch` 管外部写入（该装饰纪元协议已在 rev244 D-2 退役，此处保留为设计基线描述）。但三个用户维度仍然：

| 维度 | 用户输入落点 | 决策者 | 执行者 | 消费者 | 病灶 |
|---|---|---|---|---|---|
| 布局模式 | 命令面板 override / 系统形态 | ArkTS 形态 + 渲染层 resolveWant | mode.json `systemMode` | 渲染层 applyMobile→reload | 发布链 2~4 秒；popout 可覆写共享文件（A-01） |
| 边框样式 | Obsidian 设置「外观→窗口边框样式」（obsidian.json `frame`） | 渲染层 frame IPC + ArkTS applyCaption | 适配器 setUseNativeFrame + applyCaption | 渲染层 applyWindowDecor（CSS 藏自绘栏） | 两个写入者靠谓词镜像+纪元维持一致（R-04/R-05） |
| 状态栏 | OHSidian 设置「隐藏系统状态栏」（ui-prefs `hideSystemBar`） | ArkTS applySystemBars | layoutFullScreen + barEnable 四步链 | 渲染层 insets 避让 | 官方语义约束多、MAXIMIZE 单向门史（N-02） |

历史缺陷全部是「维度间耦合未被建模」的利息：双标题栏（两维度同时要栏）、无栏窗口（两维度同时弃栏）、最大化丢三键（维度二写入了 801 禁区）、18% 视口超界（形态翻转未通知校准组）。**统一状态机的目的就是把这些耦合变成显式转移表。**

---

## 2. 三方事实基础（设计输入）

### 2.1 鸿蒙侧（华为官方 FAQ《自由窗口下如何自定义窗口标题栏》等）

| API / 语义 | 官方事实 | 对状态机的约束 |
|---|---|---|
| `WindowStatusType` | UNDEFINED=0 / FULL_SCREEN=1 / MAXIMIZE=2 / MINIMIZE=3 / FLOATING=4 / SPLIT_SCREEN=5 | 形状子机事件全集 |
| `setWindowDecorVisible` | 「对**存在标题栏和三键区的窗口形态**生效」；需在 loadContent/setUIContent 之后调用 | **仅自由窗口形态可写**；TOUCH 全屏/FULL_SCREEN 非自由窗形态 → 801/空操作 |
| `setWindowTitleButtonVisible` | 「在支持且**处于自由窗口状态**的设备上可正常调用；不处于自由窗口状态或不支持的设备返回 801」 | 同上；MAXIMIZE 真机实证 801（WMS 拥有三键） |
| `setWindowDecorHeight` / `setDecorButtonStyle` | 同 decor 语义（仅主窗/子窗、需在 loadContent 后） | 本规格不使用（保持系统默认高度） |
| `setWindowLayoutFullScreen(true)` | 官方沉浸式模式：内容延伸到系统栏下方，avoid area 仍报 insets | 状态栏机的基础动作；触摸形态常开 |
| `setWindowSystemBarEnable` | 控制系统栏显隐；恢复「显示」需要先关布局全屏再开（本仓库四步链真机实证） | 四步链为状态栏机的标准恢复序列 |
| `maximize(MaximizePresentation)` | `EXIT_IMMERSIVE`=显示标题栏的最大化；`ENTER_IMMERSIVE_DISABLE_TITLE_AND_DOCK_HOVER`=沉浸式（藏标题栏与停靠悬停） | MAXIMIZE 子态来源；**状态跃迁是单向门**（N-02 教训：藏栏不得借道它） |
| `recover()` | 从最大化恢复为自由窗 | 官方还原路径；AppWindow.Restore 桥已接 |
| `isInFreeWindowMode()` / `freeWindowModeChange` | API 22+；自由多窗内窗口最大化时仍为 true | 形态域权威信号 |
| `window_pcmode_switch_status` | 设置键，旧式电脑模式判定（v1 路线） | 形态域第二信号 |
| 自由多窗 DPI 档 | 进入自由多窗系统按设计降档（本机 2.25→1.9125），退出恢复记忆值；**用户在窗内手调 DPI 则退出后保留** | 密度兜底信号 + 校准组复位触发器 |
| `setTitleAndDockHoverShown(false,true)` | 最大化沉浸时 hover 不弹标题栏 | 备用（当前未用，记录） |
| `startMoving/stopMoving/ShiftWindowEvent` | 窗口拖拽与分合屏事件转移 | 引擎已桥接（AppWindow.StartWindowMoving/ShiftWindow*） |
| 状态栏图标颜色 | 系统不会自行反色，应用须下发对比内容色 | 状态栏机颜色子步 |
| `supportWindowMode` 清单默认 | `["fullscreen","split","floating"]` | 官方缺省三模式；Issue #3 已在四个用户可见 Ability 显式声明同值，仍待真机验证效果 |

**社区指导的甄别**（Flutter 自由多窗指导）：「自由多窗（浮窗）内无法直接用 setWindowLayoutFullScreen 实现沉浸，应分别用 decor/按钮接口」。这与本仓库真机结论不矛盾——**该句针对 FLOATING 浮窗**（不覆盖显示区，无栏可藏）；MAXIMIZE（窗内最大化）在 MatePad Air 上 `layoutFullScreen+barEnable` 双向可靠（N-02 真机实证）。设计按形状区分两路。

### 2.2 Obsidian 侧（官方文档/论坛/团队回复）

| 事实 | 对状态机的约束 |
|---|---|
| 设置「外观→窗口边框样式」三值：**native / hidden / obsidian（内部 `custom`）**，默认 **hidden**（Obsidian 团队 Liam 原话："only draggable from the region behind the tab, similar to Chrome"） | 边框样式机的三档输入 |
| 存储在**全局配置** `<userData>/obsidian.json` 的 `frame` 字段；渲染层 bootstrap 用 `ipcRenderer.sendSync("frame")` 向主进程要值 | 边框样式的唯一事实源；ArkTS 不可直接读，需渲染层转发布 |
| `native` → Obsidian 不画标题栏（系统标题栏负责）；`hidden/custom` → Obsidian 自绘 frameDom，body 加 `is-frameless`，`app.css` 预留 `--titlebar-height:30px` 与 `--frame-right-space:126px` | 双栏/空白带问题根源；渲染层需 CSS 清零两条预留 |
| `hidden` 下三键默认并入侧边栏顶行；`obsidian` 下三键在自绘栏上 | keepSystemTitleButtons 只对 hidden 档有意义 |
| `is-mobile` body class → 移动布局（抽屉+浮动导航），移动布局**没有桌面标题栏** | 布局模式机的渲染侧状态；touch 模式下 .titlebar 本就藏 |
| 移动模拟硬编码 iPhone 刘海 insets（59/34px），桌面归零 | 渲染层必须用真实 insets 覆盖（applySafeArea 现状） |
| 窗口拖动：`-webkit-app-region: drag`（.titlebar、tab header） | hidden/custom 档的拖动面在渲染层；引擎 C++ 实现该 CSS（PAN→StartWindowMoving） |

### 2.3 CPF-Electron 引擎侧（Electron-OH v40.0.1）

`libadapter.so` 符号取证 + jsbindings 绑定表（AppWindowAdapterBind.ets）确认引擎面向壳层暴露的完整窗口 API 面：

```
AppWindow.Create/Close/Hide/Show/Activate/Minimize/Maximize/UnMaximize/Restore
AppWindow.SetFullscreen / SetSimpleFullScreen / SetBounds / SetWindowLimits
AppWindow.SetUseNativeFrame(id, useNativeFrame)      ← Electron BrowserWindow frame 选项触发
AppWindow.SetWindowButtonVisibility / GetWindowButtonVisibility
AppWindow.SetMaximizable/Minimizable/Closable/Resizable/Movable/SetEnabled/…
AppWindow.StartWindowMoving / StartWindowMovingWithOffset / ShiftWindow{Mouse,Touch}Event
回调：OnWindowSizeChange / OnWindowRectChange / OnWindowStatusChange /
       OnDisplayChangeCallback / UpdateWindowDeviceModeSwitchCB / OnKeyboardHeightChange
```

**引擎已知怪癖（本仓库二进制取证，ENGINE-NOTES §2）**——状态机必须代偿的三件事：

1. **E-01 缩放闩锁**：`UpdateWindowDeviceModeSwitchCB@0xf3b20` 只写模式全局不更新窗口缩放；`ScreenAdapter::ConvertDisplay@0x700b08` 读得到新密度但窗口 px→DIP 换算不用它。密度切换后视口错位 15%~18%，**壳层乘性校准是唯一代偿**。
2. **OnWindowInitSize 只存创建矩形**：不构造 resize 事件；形态切换必须由壳层 `OnWindowSizeChange` 主动推。
3. **app-region 已实现**：自绘标题栏可拖窗（5px pan 即触发 `AppWindowAdapter#startWindowMoving`）——这也是 mobile-toolbar 需 no-drag 补丁的原因。

---

## 3. 状态空间总定义

### 3.0 L0 DeviceProfile（进程常量，不转移）

`tablet` / `2in1` / `other`。`electron` 的 `deviceTypes` 现含 `phone`，仅用于让普通平板获得系统多窗口入口；phone 运行时仍归 `other`，不在支持范围。`2in1`：发布恒 desktop、不做触摸整屏校正（I11 常量）；`other` 同。**tablet 是唯一会经历 TOUCH⇄WINDOW 双向迁移的 profile。**

### 3.1 L1 WindowShape（形状子机，保留现有 8 态与转移表）

```
STARTING → (boot seed)
TOUCH_FULL / FREE_FLOAT / SPLIT / MAXIMIZED / FULLSCREEN / MINIMIZED / UNKNOWN
```

转移表沿用 `shapeOfEvent`（transition-start 语义 I2）：
- **窗口形态（PC 模式或 2in1）**：FLOATING⇒FREE_FLOAT、SPLIT⇒SPLIT、MAXIMIZE⇒MAXIMIZED、
  FULL_SCREEN⇒FULLSCREEN、MINIMIZE⇒MINIMIZED。2in1 与自由多窗内不会自动回到 TOUCH_FULL。
- **普通平板触摸呈现（非 PC、非自由多窗）**：FLOATING⇒FREE_FLOAT、SPLIT_SCREEN⇒SPLIT
  记录真实系统摆放；MAXIMIZE 从 FREE_FLOAT/SPLIT/窗口族 ⇒ **TOUCH_FULL** 并触发整屏自愈；
  FULL_SCREEN 从窗口族 ⇒ TOUCH_FULL；TOUCH_FULL/STARTING ⇒ TOUCH_FULL。
  **这些形状在普通平板一律 `publishValue()==TOUCH`**；窗口族不等于桌面呈现。
- **自由多窗**：保持窗口族转移；FLOATING ← TOUCH_FULL 按触摸态失守处理并保持 TOUCH_FULL，
  SPLIT⇒SPLIT，MAXIMIZE ← TOUCH_FULL/STARTING ⇒ TOUCH_FULL、其余 ⇒ MAXIMIZED，
  FULL_SCREEN ← 窗口族 ⇒ FULLSCREEN、其余 ⇒ TOUCH_FULL。
- `isTouchRegime()`：普通平板的 STARTING/MINIMIZED/UNKNOWN 以外形状为 true（包括
  FREE_FLOAT/SPLIT），与 `publishValue()` 的 TOUCH 呈现一致；PC/2in1/自由多窗不适用。
- MINIMIZE ⇒ 记 returnShape、发布 KEEP
- UNKNOWN ⇒ 保持（I7）

### 3.2 L2 FormRegime（形态域，真机已实现语义的正式化）

```
TOUCH_REGIME（触摸形态：窗口即整屏） ⇄ WINDOW_REGIME（窗口形态：浮窗族/电脑模式）
```

**进入 WINDOW 立即生效；离开 WINDOW 迟滞 200ms**（吸收多步过渡）。判定优先级：

```
pcMode(setting) == true                → WINDOW（立即）
isInFreeWindowMode() == true           → WINDOW（立即）
其它（含 FLOATING/SPLIT_SCREEN/MAXIMIZE）→ TOUCH；离开窗口形态时迟滞 200ms
兜底（API undefined）：密度 < normal×0.9 或 ≈ 记住的自由档 → WINDOW
```

**触摸呈现与系统摆放解耦（I6）**：2in1 恒为 WINDOW；平板的呈现只由 PC 开关与自由
多窗标志迁移。普通平板收到 FLOATING/SPLIT_SCREEN 时形状机照常记录物理摆放并发布
TOUCH，运行时形态缓存不翻成 WINDOW；布局全屏、系统标题栏、浏览器视口也以呈现为准，
但几何使用真实的浮窗/分屏矩形（通过 `ohsidianHasLiveWindowPlacement` 区分），不会把
系统分屏强行拉回整屏。离开 PC/自由多窗仍有 200ms 迟滞，且不得由裸 WMS 状态触发。

**Regime 是三个子机的共同输入，且是校准组复位的触发边**（形态翻转 ⇒ 整组复位 + 400ms 不学习）。

### 3.3 M1 LayoutMode 布局模式机（用户维度一：触摸/桌面）

状态 =（regime, override）→ 发布值：

```
            override
regime      auto        touch       desktop
──────────────────────────────────────────────
TOUCH     → touch       touch*       desktop*
WINDOW    → desktop     touch*       desktop*
* = 用户锁定：形状照常迁移，发布不动（I8）
```

渲染侧子状态（消费端，300ms 稳定窗 + 2000ms 上限语义的正式化）：

```
[启动] 首读值 → 直接初始布局，不 reload
[auto 路径] systemMode 翻转 → 300ms 稳定窗（几何同步稳定；窗口内再翻转重置计时、只留最新；2000ms 硬上限）
          → 到期 → applyMobile → 写布局文件 → location.reload()
[手动路径] override 命令 → 取消 pending 合并窗 → 立即 applyMobile
```

### 3.4 M2 FrameDecor 边框样式机（用户维度二：隐藏/原生/Obsidian）

输入：`frameStyle ∈ {native, hidden, custom}` + shape + regime + pcMode + capability + freeWindow。
输出（四元组）：`decorVisible ∈ {show,hide,keep}`、`buttons ∈ {all,keep,none}`、`rendererTitlebar ∈ {draw,hide}`、`publishedDecor ∈ {system,none}`。

**capability（能力位）**：`setWindowDecorVisible(true)` 抛错（本机 801）⇒ capability=false，一经记录永写 ui-prefs，并触发 frame IPC 降级链（native→hidden）。capability=true 时 Obsidian frame IPC 答 native，否则答 hidden。

### 3.5 M3 SystemBars 状态栏机（用户维度三）

输入：`hidePref ∈ {on,off}` + shape + regime + coversDisplay（avail-area 真值优先，85% 兜底仅冷启动）。
输出（三元组）：`layoutFullscreen`、`barEnable ∈ {all,none}`、`insets 发布值`。
内部微状态：`SHOWN / HIDDEN / RESTORING(四步链中)`，配 2s 重发节流与 3s leaveImmersive 节流。

---

## 4. 决策表（核心交付物一）

### 4.1 边框决策表 M2（形状 × 形态 × frameStyle）

| # | regime | shape | pcMode | frameStyle | 系统标题栏 | 三键 | 渲染层自绘栏 | 发布 decor | 依据/注意事项 |
|---|---|---|---|---|---|---|---|---|---|
| F1 | TOUCH | TOUCH_FULL | – | 任意 | 不适用（窗口无三键区形态） | 不适用 | mobile 布局本无桌面栏；CSS 兜底藏 `.titlebar` | none | 触摸=手机范式，无栏是设计而非缺陷 |
| F2 | WINDOW | FREE_FLOAT / SPLIT | off | 任意（含 hidden/custom） | **强制显示** | **全显** | 隐藏（CSS） | system | **forceCaption**：自由窗必须有拖动面+最大化按钮（F2/B-08）；用户 frameStyle 被 override |
| F3 | WINDOW | FREE_FLOAT / SPLIT | off | 任意 | capability=false ⇒ 无法显示 | – | **自绘**（frameDom=拖动面，app-region 拖动） | none | 能力降级链：decor 藏不了→发布 none→frame IPC 答 hidden→Obsidian 自绘 |
| F4 | WINDOW | FREE_FLOAT / SPLIT | on / 2in1 | native | 显示 | 全显 | 隐藏 | system | PC 模式尊重用户样式 |
| F5 | WINDOW | FREE_FLOAT / SPLIT | on / 2in1 | hidden/custom | 隐藏 | `keepSystemTitleButtons` | 自绘 | none | 三键默认并入侧栏行（hidden 档）；Obsidian 语义 |
| F6 | WINDOW | MAXIMIZED | – | 任意 | **WMS 拥有，禁写**（801） | WMS 拥有（还原按钮载体） | 隐藏 | capability? system : none | **801 禁区**；发布值只指导渲染层藏自绘栏；R1 降级 |
| F7 | WINDOW | FULLSCREEN | – | 任意 | 隐藏（沉浸定义） | keep=hidePref 且 FULL_SCREEN 时保留 | 隐藏 | none | 沉浸式=无栏；三键 API 此形态 801 容忍 |
| F8 | – | MINIMIZED | – | – | 保持 | 保持 | 保持 | KEEP | 不可见窗口零动作 |

补充行：

| # | 事件 | 动作 |
|---|---|---|
| F9 | frameStyle 变更（渲染层 1s 重发布 ui-prefs） | 仅重算 F4/F5/F7 分支与发布值；**不改形状、不改发布、不动状态栏机**； prefs 值比对触发（不用 mtime） |
| F10 | 外部写入者（引擎 `AppWindow.SetUseNativeFrame`）到达 | **只作为请求**：走本表重算，实际写入仍由单一入口执行；**rev244 已退役装饰纪元**（D-2：本桥只调用 `WindowShapeMachine.requestUseNativeFrame`，不再写 WMS） |

### 4.2 状态栏决策表 M3（形状 × 形态 × hidePref）

| # | regime | shape | hidePref | layoutFullscreen | barEnable | insets | 备注 |
|---|---|---|---|---|---|---|---|
| B1 | TOUCH | TOUCH_FULL | off | true | all | 真值（top+bottom 取 max 三键/小白条） | 触摸形态常开布局全屏；内容避让真实栏 |
| B2 | TOUCH | TOUCH_FULL | on | true | none | bottom 小白条仍保留（Round 92） | 手势胶囊悬浮，预留底部 inset |
| B3 | WINDOW | FREE_FLOAT/SPLIT | 任意 | false | all | 0 | 浮窗不拥有显示区条带；hidePref 不适用（coversDisplay=false） |
| B4 | WINDOW | MAXIMIZED | off | false | all | 真值 | 最大化保持栏（官方设计：三键与栏在场） |
| B5 | WINDOW | MAXIMIZED | on | **true** | none | 0 | **N-02 路径**：layoutFullScreen(true)+[] 成对下发，按观测可见性重发；**绝不跃迁窗口状态**（单向门教训） |
| B6 | WINDOW | FULLSCREEN | on | true | none | 0 | 沉浸定义 |
| B7 | WINDOW | FULLSCREEN | off | true→(四步链)→true | 四步恢复 | 真值 | 唯一需要 RESTORING 微状态的场景（见 4.3） |
| B8 | 任意 | 覆盖判据 | coversDisplay=true 的大浮窗 | on | 可套用 B2/B5 | 视形状 | avail-area 真值优先于 85% 启发 |

**状态栏颜色子步**（每次栏变化 + 深浅色切换时）：`setWindowSystemBarProperties` 下发与背景对比的内容色（系统不自行反色——华为 FAQ）。

### 4.3 四步恢复链（B7 的标准序列，已真机验证）

```
1. setWindowLayoutFullScreen(false)   ← 让「显示栏」的调用被接受
2. setWindowSystemBarEnable(['status','navigation'])
3. setWindowLayoutFullScreen(当前形态目标值)  ← 触摸=true；窗口形态按 fullscreenShape 判定
   （缺省第 3 步 = 内容整体上移一个状态栏高——标签栏被压半）
4. 重发布 mode 文件 + 推送视口         ← 渲染层按新 insets 重新避让
```

MAXIMIZE 的隐藏/恢复（B5）走同一对 API 但**不换状态**；FULL_SCREEN 的恢复（B7）才可能换。catch 兜底：失败仍调度 300ms 重发布 + 视口重推（N-06）。

### 4.4 引擎调用守卫表（E9，形状门）

| 引擎桥调用 | TOUCH_FULL | FREE_FLOAT/SPLIT | MAXIMIZED | FULLSCREEN | MINIMIZED |
|---|---|---|---|---|---|
| SetFullscreen | 拒（已是整屏，只产多余事件） | 允许（进 S5） | 拒 | 拒 | 拒 |
| SetBounds | 拒（1300010） | 允许 | 允许 | 允许 | 拒 |
| Maximize | 拒（触摸态） | 允许（→S4） | 拒（幂等） | 拒 | 拒 |
| UnMaximize/Restore | 拒 | 拒（非最大化） | 允许（→S2） | 允许 | 允许 |
| SetUseNativeFrame | 走边框表 F1 | 走 F2/F4/F5 | **禁写（801）** | 走 F7 | 拒 |
| StartWindowMoving | 由 app-region 触发，形状无关 | | | | |

（现行 `allowMaximize/allowEnterImmersive/allowExitImmersive/allowMinimize/allowRestore` 五守卫保留，本表为其完整化。
**2026-12-21 审计现状**：这 5 个方法在仓库内没有调用者；真实窗口命令守卫在
`AppWindowAdapter.isTouchRegime()`。本表是设计意图，不代表已接线行为。）

---

## 5. 输入信号全集（驱动 + 兜底 + 可靠性分级）

| 信号 | 类型 | 可靠性 | 兜底 |
|---|---|---|---|
| `windowStatusChange` | 事件 | 高（部分构建不投递——代码自证） | 1s 轮询 status/size 比对 |
| `freeWindowModeChange` | 事件（API22+） | 中（构建差异） | `isInFreeWindowMode()` 轮询 → 密度分档回退 |
| `isInFreeWindowMode()` | 查询 | 中（WMS 自己的标志比事件晚到） | 密度 < normal×0.9 或 ≈ 自由档（R-07 分档记忆） |
| `densityPixels` | 查询（1s 轮询） | 高（系统按设计切档） | 唯一信号时是最后防线 |
| `window_pcmode_switch_status` | 设置键观察 | 高 | 缓存 + 懒读（IPC 节流） |
| ui-prefs 值比对（frameStyle/keepButtons/hideSystemBar） | 1s 轮询（Round-21 专用 prefs watcher，空闲也不回退） | 高 | BOM 容忍统一读入口 |
| viewport 上报（共享文件，各窗口渲染层写） | 事件驱动（resize 250ms 防抖 + 5s 周期） | 高 | 键盘 >0 时不校准；D-6 因果门（id+nonce+seq） |
| 引擎调用（AppWindow.*） | 桥 | 高（但语义属请求） | 守卫表 + 请求纪元（rev244：桥只记请求） |
| 渲染层 override 写（mode.json） | 文件 | 高 | 值比对防抖（I9） |

**快轮询**：任何形态翻转后 2s 内提速 250ms；空闲 ≥30 tick 退 5s；隐藏窗口 5s 只做活性检查。

---

## 6. 状态切换剧本（核心交付物二：转换注意事项）

> 每个剧本：前置 → 事件序列 → 状态轨迹 → 动作顺序（为什么是这个顺序）→ **注意事项**（坑位编号 P-n，与历轮审计对应）。

### 剧本 A：触摸全屏 → 进入自由多窗

```
前置：FormRegime=TOUCH，shape=TOUCH_FULL，bars=(layout on, hidePref?)，校准组已收敛
事件：用户从屏幕角落拖出窗口 → WMS 降密度(2.25→1.9125) → statusChange(FLOATING)
轨迹：shape: TOUCH_FULL --(previous==TOUCH_FULL ⇒ 保持+自愈)--> TOUCH_FULL
      随 freeWindowModeChange(true) ⇒ FormRegime 立即 → WINDOW
      ⇒ shape 才落 FREE_FLOAT
动作：① regime 翻转先于一切：整组复位校准（系数=1、矩形=0、签名=''、400ms 不学习）
      ② form settle 立即（进入窗口形态不迟滞）
      ③ applyWindowMode 流水线：layoutFullscreen→false；F2 强制系统标题栏；
         bars→all+insets=0；钳制窗口入显示区；发布 desktop；推视口（不带旧系数）
      ④ 密度事件链：250ms 后 refreshEngineDeviceMode + OnDisplayChange + 重推
⑤ 渲染层：200ms 轮询读到 desktop → 300ms 稳定窗（2000ms 上限）→ reload（触摸→移动消失，桌面 chrome 出现）
```

**注意事项**：
- **P-A1 事件次序**：density 事件可能先/后于 status 事件；regime 判定不依赖单一事件次序（三信号或）。
- **P-A2 校准冻结**：进入后的 400ms 内渲染层上报仍描述旧几何，**不得学习**；第一份新读数到来才重学（R-01/R-03）。
- **P-A3 视口小 15%**：引擎锁死 2.25（E-01），第一轮推送=未校准矩形 → 上报 732→校准乘 1.175 → 重推 1932px 引擎若接受则收敛 860；**若引擎忽略推送，校准只允许在新矩形内再试一次（止损），不得对同一读数反复乘算**。
- **P-A4 自绘栏残留**：TOUCH 期间 renderer 曾应用过 frame CSS；发布 decor=system 后 `applyWindowDecor` 必须同时清 `--titlebar-height` 30px 预留与藏 `.titlebar`（审计 L），否则自由窗顶部出空白带。
- **P-A5 密度学习**：进入时把 1.9125 记为 freeDensity 档（R-07），供下一次「exact tier」兜底。

### 剧本 B：自由多窗 → 退出（回到触摸全屏）

```
前置：FormRegime=WINDOW，shape=FREE_FLOAT，校准组收敛在 860 档
事件：用户把窗口甩回边缘 → statusChange(FULL_SCREEN) 与密度恢复(2.25) 时序不定
轨迹：settleWindowForm want=false ⇒ 启动 200ms 迟滞计时器（期间 formInFlux=true）
      计时器到 ⇒ FormRegime→TOUCH；shape: FULL_SCREEN←FREE_FLOAT ⇒ FULLSCREEN?
      实测最终 TOUCH_FULL（整屏自愈路径）
动作：① 迟滞期内 pushWindowSize 一律**不带系数**（formInFlux：计时器在 + 矩形偏离 >8px 双门）
      ② regime 翻转 ⇒ 校准组整组复位 + 400ms 禁学
      ③ 强制整屏（forceFullscreenWindow）：缩放到显示区并移到原点（幂等；1300002 过渡错→350ms 单次重试）
      ④ bars 回到 B1/B2；insets 重发真值
      ⑤ 渲染层合并窗 → reload → 移动布局
```

**注意事项**：
- **P-B1 18% 超界的两道门**（真机 20:37:18 的 3296px 案例）：旧系数 1.175 只属于它学到的 drawable 矩形——迟到几何事件（矩形已变）与迟滞未到期都禁用系数。
- **P-B2 输入坐标残余**：校准只修布局；退出后右下 ~18% 区域短时点击偏移（E-01 引擎侧，壳层不可修，需向用户解释）。
- **P-B3 抖动**：离开窗口形态的 200ms 迟滞 + 渲染层 300ms 稳定窗（2000ms 上限），双层防抖缺一不可（少一层=一次窗口操作变多次 reload）。

### 剧本 C：自由窗内最大化 → 还原

```
事件：点系统标题栏最大化 ⇒ MAXIMIZE（WMS 拥有标题栏/三键）
轨迹：shape: FREE_FLOAT → MAXIMIZED；regime 不变（WINDOW）；发布不变（desktop）
动作：F6（禁写 decor，发布 system 指导渲染层）；几何=available area(2800×1753)；bars 走 B4/B5
还原：用户点还原键 ⇒ statusChange(FLOATING)（WMS 自办，无 app 调用）
      shape: MAXIMIZED → FREE_FLOAT；F2 强制标题栏重断言
      【闩锁钥匙】MAXIMIZE 期间 CaptionApplied 必须为 false（R-06：不写"已应用"谎言），
      否则还原后 ensure 短路、窗口无栏拖不动（历史病）
```

**注意事项**：
- **P-C1 801 禁区**：MAXIMIZE 下任何 decor/按钮写入都拒绝；唯一合法动作是发布值。
- **P-C2 能力缓存复位**：decor API 失败 ⇒ capability=false 记档 + ui-prefs 回写 + 下一轮询强制重应用（R2 语义）。
- **P-C3 状态栏在 MAXIMIZE**：hidePref 开启走 B5 成对 API；关闭按观测可见性 leaveImmersive——**绝不 maximize(ENTER_IMMERSIVE)**（单向门，N-02 已删）。

### 剧本 D：边框样式切换（设置→外观→窗口边框样式三档）

```
前置分场合：D-1 触摸全屏 / D-2 自由窗 / D-3 MAXIMIZE / D-4 能力降级机
事件：Obsidian 写 obsidian.json frame → 渲染层 1s 重发布 frameStyle → ui-prefs 值比对触发
轨迹：无形状变化；只走 F9（重算边框表分支）
D-1 TOUCH：无系统栏；发布 none；mobile CSS 已藏 .titlebar——**用户感知≈0**（触摸无栏是范式）
D-2 WINDOW/自由窗：forceCaption 无视 frameStyle ⇒ 系统标题栏恒在、渲染层自绘栏恒藏
    ⇒ 用户感知≈0（这是有意的：自由窗需要拖动面。用户切到 hidden 想要无栏触摸感→不成立，需教育文案）
D-3 MAXIMIZE：F6——发布值按 capability；无写入
D-4 capability=false：F3——native 请求也走自绘（frame IPC 已降级），自绘栏=拖动面
```

**注意事项**：
- **P-D1 双写者（历史）**：`setUseNativeFrame`（引擎触发）曾与本表同谓词（R-04 的 forceCaption 镜像）；任何一侧谓词漂移 = 无栏窗口回归。rev244 D-2 已把引擎调用降为请求（F10），主窗路径的装饰写入只剩主入口。
- **P-D2 30px 空白带**：decor=system 时 CSS 必须清 `body.is-frameless` 的 padding-top 与 `--frame-right-space:126px`（移动布局额外清）。
- **P-D3 生效延迟**：1s 重发布 + 1s ui-prefs 轮询 ⇒ 最长约 2s。历史：rev244 只改了重发布（1s），ArkTS 空闲轮询仍退到 5s，实测最坏约 6s；Round-21 增加独立 1s prefs watcher 后才达到约 2s。
- **P-D4 隐藏档的三键**：keepSystemTitleButtons 只作用于 hidden 档（F5）；切换不跨档携带。

### 剧本 E：隐藏系统状态栏开关

```
E-1 TOUCH 全屏：B1⇄B2 —— layoutFullscreen 恒 true；barEnable all⇄none；insets 真值⇄小白条
    注意：开启后每 2s 按观测重发（WMS 自会恢复栏）；observedVisible 判据避免每秒 IPC
E-2 MAXIMIZE：B4⇄B5 —— 成对 API（layout on/off + enable），不跃迁状态；RESTORING 微状态走四步链
E-3 自由窗 FLOATING：B3 恒定 —— 开关不适用（窗口不拥有显示区条带）；设置项文案需说明
E-4 FULL_SCREEN（窗口形态）：B6/B7 —— 唯一走完整四步链的切换
```

**注意事项**：
- **P-E1 恢复顺序不可换**：四步链 1↔2 互换=「显示」调用被拒；缺第 3 步=内容上移一个状态栏高（真机：标签栏被压半）。
- **P-E2 insets 联动**：每次栏显隐变化必须重发 insets + 视口推 + 模式文件——渲染层避让完全靠它；漏掉=内容压到栏下或顶空一条。
- **P-E3 catch 兜底**：四步链任一步 reject ⇒ 仍调度 300ms 重发布+视口重推（N-06），轮询不感知 layout 标志。
- **P-E4 颜色重发**：栏显隐切换后 content color 需重发（对比色随背景/深浅色）。

### 剧本 F：电脑模式进入/退出

```
进入：pcMode 观察 ⇒ regime→WINDOW（regime 判定第 1 优先级，立即）
      发布恒 desktop（I8/D2：PC 模式不是发布输入）；边框走 F4/F5（尊重 frameStyle）
退出：pcMode=false ⇒ 依 isInFreeWindowMode/密度归位；TOUCH 恢复需迟滞+整屏自愈
注意：2in1 的发布恒 desktop 且整屏校正永不作为（I11 常量）——pcMode 与 profile 是两个正交事实
```

**FULL_SCREEN 回到触摸形态（2026-12-27）**：

- 条件只用事件时刻的机器状态：`profile === TABLET`、`pcMode === false`、
  `freeWindowModeFlag === false`，且 `FULL_SCREEN` 来自 FREE_FLOAT/SPLIT/MAXIMIZED/FULLSCREEN。
- 该臂统一处理 PC 模式关闭后的 WMS 驱逐与退出系统分屏，落位 `TOUCH_FULL`；
  PC 模式、2in1、自由多窗内的 FULLSCREEN 保持窗口形状。旧的 `pcModeLeftPending`
  一次性标志已删除，不再需要由后续事件清理，也不会被普通分屏跳过。
- pcmode 观察者在关闭时若最后喂入状态是 `FULL_SCREEN`（驱逐先于观察者），仍清
  `ohsidianShapeFedStatus` 后重喂该状态，让通用回归臂重新落位；`WebAbility` 同时用该
  事件态补一次整屏校正。驱逐事件先于观察者且 live 仍 FLOATING 时，这个事件态是唯一能
  通过 `inWindowForm` 闸的校正依据。
- 3 秒 recency：`WebAbility` 在 PC 模式关闭后 3 秒内对 FULL_SCREEN 驱逐事件做事件时
  整屏校正；迟滞到期后的重放不能替代（此时窗口已是 FULL_SCREEN，WMS 拒绝 resize）。

### 剧本 G：布局模式 override 手动切换（触摸/桌面/auto 三态循环）

```
命令面板写 override（mode.json）：
  override=touch/desktop ⇒ 发布锁定（I8）；形状照常迁移但发布不动
  override=auto ⇒ 解锁，发布重新=regime 派生值
渲染层：手动路径取消 pending 合并窗立即 applyMobile；auto 路径走 300ms 稳定窗（2000ms 上限）；自身条目无法可靠识别（歧义）时保持当前布局，不跟随别的窗口
注意：override 与系统形态不一致（如 WINDOW+touch）是合法态——用户意图最高；
     此时视口/边框/栏决策照常按 regime=WINDOW 走（渲染布局 ≠ WMS 形态）
```

### 剧本 H：引擎调用到达（SetUseNativeFrame / SetFullscreen / SetBounds）

```
SetUseNativeFrame(id, false)：引擎按 Electron frame:false 请求无边框
  ⇒ 守卫表：MAXIMIZE 拒（801）；自由窗走 F2 forceCaption（用户偏好被系统形态 override）
  ⇒ 桥只记录请求（requestUseNativeFrame，进程级请求纪元）⇒ 下一轮询清闩锁并按 M2 表重断言；实际写入仅主入口执行。请求是进程级重断言触发，window/useNativeFrame 负载目前只进日志（Round-21 明确，见 §52 审计记录）
SetFullscreen：走 E9 守卫表；触摸整屏已成立时拒绝（省一次事件→发布→reload 的无效循环）
SetBounds：TOUCH_FULL 拒（1300010）；窗口形态走显示区钳制（按完整显示区，不避让系统栏）
```

### 剧本 I：弹出子窗（popout）在场——横切：焦点仲裁与单写者

```
事实：popout = BrowserAbility 实例（继承 WebAbility 全套），有自己的 stage/shape/轮询
风险（A-01）：共享 mode.json 被非焦点窗口覆写 ⇒ 主窗渲染层被翻布局 / insets 被覆盖 /
      popout 读到 touch 后 reapSiblingVaultWindows 关掉主窗
规则（已落地 rev243 A-01）：**mode.json 的共享字段（systemMode/insets/theme/...）与 bars / bar-color 仍只由主窗口写**；
      popout 只写自己的 windows[id] 条目（含逐窗口 systemMode），渲染层按自身条目解析（A-01）；
      焦点仲裁：focusedWindow 由 WMS 焦点事件发布，渲染层仅在能确认条目属于本窗时使用（B-02 / Round-21）；
      Round-21 起：窗口关闭/舞台销毁会删除自己的 windows[id]，主窗每进程首次 pre-load 清理死条目与遗留调试字段
```

---

## 7. 不变量清单（I2 系列——改动状态机时逐条核对）

| # | 不变量 | 破坏后果（历史实证） |
|---|---|---|
| I2-1 | 形态与几何分离：发布只消费 regime+override；矩形/密度数值不进发布 | G-1/G-5 类发布抖动 |
| I2-2 | 转移起点语义：事件回调内禁现读状态 | 「最大化像变手机」误判 |
| I2-3 | 发布幂等+原子：值不变不写盘；tmp+rename | 文件撕裂/多余重载 |
| I2-4 | 单写者/分键：mode.json 共享字段=主窗；windows[id]=各窗口；override=渲染层；viewport=渲染层（共享文件）；ui-prefs=渲染层写+ArkTS 只补 capability；push 信号=各窗 ArkTS | A-01 popout 覆写主窗布局 |
| I2-5 | 焦点仲裁：多窗口发布取焦点窗 | 弹窗期主窗布局翻转 |
| I2-6 | 触摸态封闭：TOUCH 只经真实形态迁移/自愈离开；窗内 S2⇄S4⇄S5 不经 TOUCH | 「进入自由多窗铺不满」 |
| I2-7 | 失败方向=不改变：读失败/调用失败/发布失败一律保持现值 | 假失败扩散 |
| I2-8 | 用户意图最高：override 锁发布，不锁形状 | 手动切换被系统覆盖 |
| I2-9 | 重载最小化：auto 路径 300ms 稳定窗（2000ms 上限）；手动立即；常规一窗一 reload（快速 A→B→A 仍可能两次，见 WINDOW-BEHAVIOR §11） | 一次拖动多次重载 |
| I2-10 | 触摸态动作白名单：整屏校正/layout 全屏/caption 藏 仅限 tablet+TOUCH 形状 | 每秒无效 IPC 循环 |
| I2-11 | 2in1 常量：发布 desktop、校正不作为 | 2in1 上多余动作 |
| I2-12 | 官方手势可预期性：2.4 节每个手势在任何组合下产出名义效果 | 用户「点不动/回不去」 |
| I2-13 | **闩锁必有复位钥匙**：CaptionApplied/DecorApplied/CalibSig/BarsLatch 的每个写点都定义清零事件（形状翻转/prefs 变化/请求纪元移动/密度/矩形 >8px） | 冻结型缺陷（N-01/R-01 家族） |
| I2-14 | **校准组整组复位**：系数+矩形+签名是一个状态组，任何复位键全清 + 400ms 禁学 | 第二次往返 18% 永久超界 |
| I2-15 | **801 禁区静态化**：decor/按钮写入只发生在「存在标题栏三键区的形态」（自由窗族），MAXIMIZE 恒禁 | 三键丢失无法还原 |
| I2-16 | **栏变化联动 insets**：barEnable/layoutFullscreen 任一翻转 ⇒ 重发 insets+视口+模式文件 | 内容压栏/顶空一条 |
| I2-17 | **能力位缓存有失效路径**：capability 变化 ⇒ 强制重应用 + ui-prefs 回写（BOM 容忍读） | 降级后永不恢复 |

---

## 8. 陷阱速查表（实现/回归必读）

### 8.1 801 禁区矩阵（真机实证）

| 写入 | FREE_FLOAT/SPLIT | MAXIMIZED | FULL_SCREEN | TOUCH_FULL |
|---|---|---|---|---|
| setWindowDecorVisible | OK | **801** | 本机 801/无效果 | 不适用 |
| setWindowTitleButtonVisible | OK | **801** | 801 容忍（按 keep） | 不适用 |
| setWindowTitleMoveEnabled | **本机恒 801**（逐 setter 容忍，闩锁照写） | 801 | 801 | 801 |

### 8.2 时序竞态

| 竞态 | 表现 | 状态机防线 |
|---|---|---|
| status 事件先于密度恢复 | 旧系数推 3293px 进 2800 窗 | formInFlux 双门（计时器+矩形 >8px） |
| 分屏/悬浮过渡期 avoid-area 读数为陈旧 0 | 安全区 padding 清零、内容压系统条或越界 | rev254：进入/离开/切换摆放时 300/800/1500ms 有界重发布；同摆放会话保留上一有效 insets；连续 0 不早停；NAV/CUTOUT 事件也调度发布 |
| freeWindowModeChange 晚于 status | 形态短暂误判 | regime 三信号或 + 事件不单独定谳 |
| isInFreeWindowMode 返回陈旧值 | 刚进入读 false 弹回触摸 | 事件值优先，查询只做轮询兜底（注释自证：WMS 自己的标志晚于事件） |
| 弹出子窗创建期 pre-load 发布 | 主窗模式文件被覆写 | I2-4 共享字段单写 + windows[id] 分键 + 焦点身份（A-01/B-02） |
| 窗口关闭后 `windows[id]` 残留 | 死条目污染尺寸匹配/同尺寸计数（真机 2026-12-14：1 活窗 3 条目） | Round-21：销毁删自身条目；主窗每进程首次 pre-load 清理死条目与旧调试字段 |
| 渲染层上报描述旧几何 / 来自别的窗口 | 校准学错或跨窗学习 | 400ms 禁学 + 签名止损 + D-6 因果门（id+nonce+seq，Round-21 去掉 ts 兜底） |

### 8.3 闩锁复位钥匙对照表

| 闩锁 | 清零事件（必须全配齐） |
|---|---|
| CaptionApplied / DecorApplied / DecorVisibleLast | 形态翻转、prefs 值变、请求纪元移动、舞台销毁、settle 触发 |
| CalibSig / CalibratedRect / Scales | 形态翻转、密度变、矩形 >8px、舞台销毁（整组） |
| BarsHidden / BarsReassertAt | 形态翻转、prefs 值变、观测可见性不符 |
| LayoutFullscreenApplied | 形态翻转、updateAvoidAreaStatus、leaveImmersive 尾步 |
| freeWindowModeFlag（静态） | onWindowStageDestroy 必须复位（进程级污染） |

### 8.4 参数速查表（全部真机调优值，改动需回归）

| 参数 | 值 | 用途 |
|---|---|---|
| 离开窗口形态迟滞 | 200ms | form settle |
| 渲染层翻转合并窗 | 300ms 稳定 / 2000ms 上限（rev244 D-5；旧的固定 2000ms 已废） | auto 路径 reload 合并 |
| 校准禁学窗 | 400ms | 复位后不学旧上报 |
| 密度再喂延迟 | 250ms | refreshEngineDeviceMode |
| 视口 reconcile | 300ms | WMS 动画落定后重推 |
| 多窗避让收尾阶梯 | 300/800/1500ms，最多 3 次 | 触摸 FLOATING/SPLIT 进入、离开或互切；相邻非零同值才早停，摆放变化/销毁取消 |
| 推送去重 | 150ms | 同值合并 |
| 栏重发节流 | 2000ms | observedVisible 重发 |
| leaveImmersive 节流 | 3000ms | 防每秒 recover |
| 形态快轮询 | 2s@250ms | 翻转后 |
| 常规轮询 | 1s（空闲 5s） | status/size/密度 |
| ui-prefs 轮询 | 1s（Round-21 独立 prefs watcher，空闲不回退） | D-8 frameStyle 生效 |
| frameStyle 重发布 | 1s | 渲染层 → ui-prefs |
| push 信号 | id+nonce+seq（Round-21） | D-6 因果门 |
| 矩形偏离阈值 | 8px | 校准组重置门 |
| 校准比值/系数钳位 | [0.7,1.4] / [0.5,2] | 止损 |

### 8.5 官方语义红区（不可绕过）

1. 恢复系统栏必须「先关布局全屏→开栏→再回布局全屏」。
2. 藏栏不得借道 `maximize(ENTER_IMMERSIVE...)`（单向门）；MAXIMIZE 藏栏用成对 API。
3. 装饰写入仅对「存在标题栏三键区的窗口形态」生效（loadContent 后调用）。
4. 自由多窗 DPI 记忆语义：窗内手调后退出不恢复 ⇒ 密度兜底必须分档记忆。
5. 状态栏图标颜色不自行反色 ⇒ 应用下发对比内容色。
6. `supportWindowMode` 默认即三模式全支持；Issue #3 在四个用户可见 Ability 显式声明
   同值，用于验证设备对缺省声明与显式声明的处理是否不同，效果待真机确认。

---

## 9. 与现状（138eaaa）的落地映射

### 9.1 已符合本规格的部分（直接保留）

| 规格条目 | 现状实现 |
|---|---|
| L1 形状机 8 态 + 转移表 | `WindowShapeMachine.ets` 全量 |
| L2 形态域 + 200ms 迟滞 | `ohsidianSettleWindowForm` |
| M1 发布表 + override 锁定 | `ohsidianPublishSystemMode` + `resolveWant` |
| M1 渲染侧合并窗 | `ohsidianFlipSettle*`（300ms 稳定 + 2000ms 上限；Round-21 起几何时钟从 arm 起算） |
| M2 决策表 F1-F7 | `ohsidianApplyCaption`（主窗路径唯一策略执行；`setUseNativeFrame` 只记请求，D-2） |
| M2 能力降级链 | `ohsidianRecordCaptionCapability` + frame IPC `__ohEffectiveFrame` |
| M3 决策表 B1-B7 | `ohsidianApplySystemBars` + N-02 成对路径 |
| 四步恢复链 | `ohsidianLeaveImmersive` |
| I2-13/14 闩锁钥匙 + 校准整组复位 | rev 240~242（N-01/R-01/R-02 系列） |
| E9 守卫表（5 条） | `allowMaximize` 等五守卫 |
| 装饰写入单一执行（D-2，rev244） | `AppWindowAdapter.setUseNativeFrame` 只提交请求；`ohsidianApplyCaption` 是主窗路径的唯一策略执行者（SubWindow/SystemFloating 适配器与 2in1/PC 标题按钮桥仍写各自窗口，Round-21 修正措辞） |

### 9.2 差距清单（按优先级；138eaaa 基线快照，落地状态见文末「落地记录」）

| # | 差距 | 规格目标 | 现状病灶 | 建议动作 |
|---|---|---|---|---|
| D-1 | **mode.json 多写者（A-01）** | 主窗单写或按窗口分键 | popout 覆写共享文件 | `ohsidianPublishSystemMode/SchedulePublishMode/ApplySystemBarProperties` 加 `xcomponentId===DEFAULT_WINDOW_ID` 守卫（最小 10 行）或 windows[id] 分键 |
| D-2 | 引擎桥直写 WMS | F10：桥=请求 | `setUseNativeFrame` 仍直写（靠谓词镜像维持一致） | 把四分支改为提交请求→统一入口执行；纪元降级为调试计数 |
| D-3 | R-11 空操作 | F7 语义清晰化 | `restoreLayout` 恒 true | 删误导注释或真正按形态取值 |
| D-4 | `FormSettleTimer` 销毁不清理 | 生命周期完备 | 舞台重建竞态 | onWindowStageDestroy 补 clearTimeout |
| D-5 | 布局切换 2~4 秒 | I2-9 收紧 | 2000ms 固定窗 + reload | 合并窗改「几何稳定即触发」；或形态切换走局部重排免 reload（需渲染层配合，大工程） |
| D-6 | 400ms 禁学是时间启发式 | 因果信号 | 慢渲染层仍可能学旧值 | viewport.json 回显 pushKey，校准只学与最近推送匹配的上报 |
| D-7 | 视口文件 BOM | 读取统一容忍 | 校准静默失效 | 同 `ohsidianReadPrefsJson` 处理 |
| D-8 | frameStyle 生效 6s | ≤1s | 5s 重发布+1s 轮询 | 重发布改 1s 或 Obsidian 设置变更事件化 |
| D-9 | setUseNativeFrame 弹出窗 forceCaption | popout 场景边框语义 | 进程级 freeWindow 误强制 popout 标题栏 | 谓词加「非 DEFAULT 窗尊重自身样式」或随 D-1 分键解决 |
| D-10 | CHANGELOG/文档行号漂移 | 文档一致性 | A-02/A-09 | 修文档 + verify-release 增 branch-scope↔CHANGELOG 断言 |

---

## 10. 验证矩阵（状态机验收总纲）

> 每行 = 一个「前置状态 × 手势/操作 × 期望终态」；执行时同时核对：发布值、装饰、栏、insets、视口、reload 次数（期望 1 或 0）。

| # | 前置 | 操作 | 期望 | 覆盖 |
|---|---|---|---|---|
| 1 | 触摸全屏 | 拖出自由窗 ×5（每次退回） | 每次窗口与内容 ≤3s 收敛；第 2 次起不劣化 | 剧本 A/P-A2/P-A3 |
| 2 | 自由窗 | 甩回全屏 ×5 | 无 18% 超界；点按右下无偏移感 | 剧本 B/P-B1 |
| 3 | 自由窗 | 最大化→还原 ×3 | 还原后系统标题栏必在、可拖 | 剧本 C/P-C1 |
| 4 | 边框=隐藏 | 自由窗冷启动 | 系统标题栏在（拖动面） | F2 forceCaption |
| 5 | 边框=隐藏 | 窗内最大化→还原 | 无栏窗口不出现 | P-C2 闩锁钥匙 |
| 6 | 任意 | 边框三档各切换一次 | ≤2s 生效（Round-21：1s 重发布 + 1s prefs 轮询；rev244 空闲轮询仍 5s ⇒ 最坏约 6s）；无双栏/无栏瞬态 | 剧本 D |
| 7 | 边框=原生，能力正常 | 触摸全屏 | 无栏且可手势导航（范式） | F1 |
| 8 | 触摸全屏 | 状态栏开关 ×3 | 开=内容避让；关=沉浸+底 inset 保留 | 剧本 E-1 |
| 9 | MAXIMIZE | 状态栏开关 ×3 | 三键与最大化状态全程不丢 | 剧本 E-2/P-E1 |
| 10 | 自由窗 | 状态栏开关 | 不适用（文案说明） | 剧本 E-3 |
| 11 | 触摸全屏 | 命令面板 override 三态循环 | 手动立即；auto 恢复跟随 | 剧本 G/I2-8 |
| 12 | 触摸全屏 | 打开 popout | 主窗布局不翻转、不被关闭 | 剧本 I/D-1 |
| 13 | popout 打开 | 拖动主窗 | 主窗不 reload、insets 不被 popout 覆盖 | D-1 |
| 14 | 电脑模式 | 进/出 | 发布恒 desktop；触摸恢复走迟滞+自愈 | 剧本 F |
| 15 | 自由窗内 | 手调显示 DPI 后退出再进 | 仍识别自由多窗 | R-07 分档 |
| 16 | 深浅色切换 | 任意形态 | 状态栏内容色重发且对比正确 | §4.2 颜色子步 |
| 17 | 全部 | 键盘弹起时校准 | 不学习（P-A2 关联） | §5 信号表 |
| 18 | 引擎调用 | `BrowserWindow({frame:false})` 创建弹窗 | 走守卫表；MAXIMIZE 拒写 | 剧本 H |

---

## 11. 附录

### 11.1 参考来源

**鸿蒙**：
- 华为官方 FAQ《自由窗口下如何自定义窗口标题栏》（decor/按钮 801 语义、MaximizePresentation、setTitleAndDockHoverShown、loadContent 前置）：https://developer.huawei.com/consumer/cn/doc/harmonyos-faqs/faqs-computer-14
- 华为《窗口模式（多设备窗口模式最佳实践）》（自由多窗 DPI 记忆语义、supportWindowMode 默认值、最小窗尺寸）：https://developer.huawei.com/consumer/cn/doc/best-practices/bpta-multi-device-window-mode
- Flutter 自由多窗开发指导（isInFreeWindowMode API22+ / window_pcmode_switch_status v1、浮窗沉浸路线差异）：itying.com 社区指导帖
- 窗口分合场景适配指导（setWindowTitleMoveEnabled、startMoving、事件转移）：harmonyosdev 社区

**Obsidian**：
- Obsidian 官方帮助「设置」（外观分区结构）：https://obsidian.md/zh/help/settings
- Obsidian 官方 CSS 变量参考「Window frame」（titlebar 变量族，需切换 Obsidian frame 才可见 titlebar）：https://docs.obsidian.md/Reference/CSS+variables/Window/Window+frame
- Obsidian 团队 Liam 论坛回复（Window frame style 三值语义与默认 hidden）：https://forum.obsidian.md/t/cannot-drag-the-window-of-v1-0-0/44896

**Electron / CPF**：
- Electron 官方教程「Custom Title Bar」（titleBarStyle hidden、titleBarOverlay、app-region: drag）：https://www.electronjs.org/docs/latest/tutorial/custom-title-bar
- CPF-Electron 引擎发行页（Electron-OH v40.0.1，2026-10-28 构建）：https://atomgit.com/CPF-Electron/Electron/releases/tag/v40.0.1
- 本仓库引擎二进制取证：`docs/ENGINE-NOTES.md` §2（E-01 密度闩锁、0xf3b20/0x700b08 符号）；`libadapter.so` 符号表（本文 §2.3 取证）
- 本仓库行为基准：`docs/WINDOW-BEHAVIOR.md`（当前工作树；行号会漂移，按函数名检索）

### 11.2 术语表

| 术语 | 定义 |
|---|---|
| 形态（Regime） | 触摸形态（窗口=整屏）vs 窗口形态（浮窗族/电脑模式）——布局发布的根 |
| 形状（Shape） | WMS 窗口状态机八态（TOUCH_FULL/FREE_FLOAT/SPLIT/MAXIMIZED/FULLSCREEN/MINIMIZED…） |
| decor | 系统窗口装饰（标题栏+三键）——`setWindowDecorVisible` 的对象 |
| 发布（Publish） | 写 mode.json 供渲染层消费的动作；发布值 systemMode/systemDecor |
| 纪元（Epoch） | 进程级计数器；rev244 起装饰纪元已退役，只剩「原生边框请求纪元」（桥只记请求，主入口据此重跑） |
| 校准组 | 视口乘性校准的状态组（系数+矩形+签名），形态/密度/矩形变化整组复位 |
| 四步链 | 恢复系统栏的官方序列（关布局全屏→开栏→回布局全屏→重发布+推视口） |
| 801 | 非自由窗口状态下装饰 API 的错误码——禁区的直接判据 |

### 11.3 状态机 ASCII 总图

```
                    ┌────────────── WMS 事件/轮询/偏好 ──────────────┐
                    ▼                                               │
  [L1 WindowShape] ◄── windowStatusChange(事件值) ──┐               │
        │ seed/onStatus                              │               │
        ▼                                            │               │
  [L2 FormRegime] ◄── pcMode/isInFreeWindowMode/status/密度 ────────┤
        │ 200ms 迟滞(离) / 立即(进)                  │               │
        ▼                                            ▼               │
  applyWindowMode 单一执行流水线 ─────────────────────────────────┤
   ├─ 校准组复位（形态翻转边）                                        │
   ├─ M3 SystemBars → layoutFullscreen / barEnable / insets / 颜色 │
   ├─ M2 FrameDecor → decorVisible / buttons / 发布 decor / 能力位  │
   ├─ 矩形纠正（窗形钳制 / 触摸整屏）                                │
   ├─ M1 LayoutMode → 发布 systemMode（override 锁定）              │
   └─ 推视口（formInFlux 门 / 校准系数）──────────────┐             │
        │ mode.json(共享字段主窗写 / windows[id] 各窗写) / viewport 推送 │             │
        ▼                                            ▼             │
  [渲染层] 轮询 200ms → 值 diff 分发：                                 │
     systemMode 翻转 → 300ms 稳定触发（2000ms 上限）→ applyMobile → reload(≤1；快速 A→B→A 可两次)      │
     windowDecor → applyWindowDecor（藏自绘栏+清 30px/126px 预留）     │
     insets → applySafeArea（body inline 重断言）                      │
```

---

## 12. 结语

本规格没有发明新机制——它把 40+ 轮真机实证、华为官方语义、Obsidian 与 Electron 的窗口契约**收编成一张可执行的表**。三条用户维度（触摸/桌面、边框三档、状态栏开关）从此有了统一的状态空间、统一的转移表和统一的注意事项清单；历轮缺陷（B 族、N 族、R 族、A 族）逐条映射到表中的行或不变量。落地不需要重写：§9.1 列出的 12 项现状实现直接保留，§9.2 的 10 项差距里只有 D-1（mode.json 单写者）与 D-2（引擎桥降为请求）是结构性改动，其余是参数与文案修正。验收以 §10 的 18 行矩阵为准；第 12/13 行（popout 在场）是 138eaaa 基线上唯一已知会翻车的前置状态，rev243（A-01 分键）与 rev244（D-2/D-5/D-6）已处理主体，Round-21 自审又修了同尺寸/尺寸 miss 身份、递归与死条目，仍以真机矩阵复核为最终判据。

*设计人：Z.ai（GLM）· 2026-12-13 · 基于 138eaaa（rev 242）工作树与三方官方资料成稿；全部行号与引用可复核*

---

## 落地记录（随实现更新）

| 差距 | 状态 | 落点 |
|---|---|---|
| D-1 mode.json 单写者（A-01） | **已落地** | 共享字段仅主窗口写；windows[id] 分键 + 渲染层按自身条目解析（rev 243，d10b93b） |
| D-2 引擎桥降为请求（F10） | **已落地**（rev 244） | AppWindowAdapter.setUseNativeFrame 只调 WindowShapeMachine.requestUseNativeFrame，不写 WMS；单一入口轮询处理请求；装饰纪元握手退役 |
| D-3 R-11 空操作 | 已落地（rev 243） | 注释与 WINDOW-BEHAVIOR §8.1 改为「当前恒为 true」 |
| D-4 FormSettleTimer 销毁清理 | 已落地（rev 243） | onWindowStageDestroy |
| D-5 布局切换 2~4 秒（I2-9） | **已落地**（rev 244；Round-21 修正） | 渲染层合并窗改为 300ms 稳定触发 + 2000ms 硬上限轮询；手动路径仍立即；Round-21 把几何稳定时钟改为从 arm 起算（先前实际最早 arm+400ms），并删除无效的 B-04 500ms 回归窗。决策表由 `scripts/verify-window-machine.cjs` 从 `OH-WINDOW` + `OH-WINDOW-ID` 块切出同一份字节做 49 checks（含身份/歧义/递归边界与 null-want 取消 pending） |
| D-6 pushKey 因果信号 | **已落地**（rev 244；Round-21 收紧） | ohsidian-push-<id>.json 推送信号；viewport 回显 id+nonce+seq；校准只学与本阶段最新推送匹配的上报。Round-21：去掉 ts 兜底（无因果字段一律不学，避免 B-02 歧义上报被任意窗口学习）；seq 只在信号写成功后提交 |
| D-7 视口文件 BOM | 已落地（rev 243） | 读取容忍 BOM + 失败 10s 节流 warn |
| D-8 frameStyle 生效 6s | **已落地**（rev 244；Round-21 补全） | 渲染层重发布 5s→1s；Round-21 增加独立 1s ui-prefs watcher（空闲不回退），最坏约 2s（rev244 时空闲轮询仍 5s，实测最坏约 6s） |
| D-9 popout forceCaption | **不采纳（评估结论）** | Obsidian `frame` 是全局配置，popout 与主窗同一档；自由窗族强制系统标题栏是 F2 规则，按设计保留。主窗路径的谓词已只在主入口一处（其他适配器窗口另论） |
| D-10 文档一致性 | 已落地（rev 242~243） | A-02/A-09 修复 + 双门禁断言 |

补注：
- §9.1 的 12 项「现状实现保留」在 rev 244 仍成立；本轮只动 §9.2 中的 D-2/D-5/D-6/D-8。
- D-9 的措辞（「若用户为 popout 选了隐藏边框」）与 Obsidian 的全局 `frame` 事实不符，落地按全局样式处理；
  若未来要支持「popout 独立边框」，需先引入按窗口样式配置，属新需求。
- 真机验收按 §10 18 行矩阵；rev 244 触及 #1/#2/#6/#12/#13/#18 六行。

### 落地记录补充：Round-21 自审（2026-12-14，rev 246）

自审对象：`0bc6e11`（rev244）+ `93980a2`（rev245）。设备只读证据（已安装 rev245；WMS 仅一个活窗
`obsidian0`，mode 文件的 `windows[]` 却有 `browser1/browser4/browser6` 三条；WMS 日志约 5s 一次
印证空闲轮询；`probe`/旧 `dbg*` 字段自 2026-10-18 残留）直接支持了死条目与 D-8 两条结论。

修正：

- **撤销 B-01 非主窗新鲜读**：ArkTS 写者都在同一 UI 线程同步执行，A 窗读→B 窗写→A 窗写回的
  交错不可达（与归档 round-31 同一结论）；该补丁还会把本 pass 刚清掉的 `focusedWindow` 复活。
  真实的跨进程 RMW 债务（渲染层 `patchModeFile` vs ArkTS 整文件写）改在 `WINDOW-BEHAVIOR §7` 如实披露。
- **B-02 身份信任**：条目只有在「本窗有焦点 / 唯一窗口 / 唯一尺寸匹配」时才被信任；否则
  `resolveSystemMode` 返回 `ambiguous`、`resolveWant` 返回 `null`（保持当前布局），不再退回主窗共享模式。
  同时修掉 `resolveGeometry ↔ focusedEntry ↔ resolveWant ↔ resolveSystemMode` 递归
  （尺寸 miss 时 1.6k~2.9k 层、每次 10~64ms、结果取决于栈溢出落点）。
  残留（待真机矩阵 #12/#13）：焦点标记滞后或本窗条目缺失时，focus/单条目捷径仍可能信任兄弟条目；
  `resolveGeometry` 的 insets/decor/keyboard/native 身份消费者未走 trust 表（见 `WINDOW-BEHAVIOR §7`）。
  **2026-12-19 rev247 已收紧**：focus 不再作为身份信任依据，所有消费者统一走 trusted wrapper；
  真机矩阵仍待复测（见文末）。
- **撤销 B-04 500ms 回归窗**：`prevRendered/appliedAt` 随 reload 丢失，新页 `lastWant=null` 立即应用，
  无法减少 A→B→A 的 reload 次数；原门禁只测了 helper 传参。A→B→A 双 reload 作为已知权衡明示。
- **D-6 收紧**：push 信号加 per-stage `nonce`；校准要求 `id+nonce+seq` 全匹配，删除 ts 兜底；
  `seq` 只在信号写成功后提交；渲染层 dedupe 比较 `pushId/pushKey/pushNonce`。
- **B-05 补全**：`ohsidianReadJsonFile` 对「存在但解析失败」抛错（RMW 调用方中止写入，不再用 `{}` 覆写）；
  补 renderer 的 `readMode/pollTick/readFonts`、`BackPressBridge`、main-process 的 mode 读取 BOM 容忍；
  `BackPressBridge` 对不可读文件不再覆写整文件；`ohsidianPublishSystemMode` 对损坏 mode 文件先移存
  `.corrupt`（失败则跳过发布）再重建；`ohsidianRecordCaptionCapability` 与 renderer `ohsidianWriteUiPrefs`
  拒绝从 `{}` 覆写损坏 prefs；`pandoc-wasm` 的 mode 读取补 BOM。
- **B-06 + 死条目**：销毁时删自身 push 信号与 `windows[id]`/`focusedWindow`；主窗每进程首次 pre-load
  清扫一次信号（含 `.tmp`，跳过 live proxies）、清理死 `windows[]` 条目与旧调试字段；pre-load 删自身信号
  （覆盖主窗崩溃残留）。
- **D-8 补全**：新增独立 1s `ui-prefs` watcher（仅可见时），空闲也 1s 内比对；最坏约 2s。
- **Round-21b 评审补修**：`resolveWant` 返回 `null`（歧义/未知 override）时取消已 arm 的 pending flip；
  sweep 按 live proxies 过滤；移除死方法 `ohsidianKeepSystemTitleButtons`。
- **文档**：§3.3/§4.1 F9/§5/§6/§7/§8.2–8.4/§9.1/§10 #6/§11.1/§11.3/§12 全部对齐；
  D-2 的「单一写者」限定为主窗路径（SubWindow/SystemFloating 适配器与 2in1/PC 标题按钮桥仍在写各自窗口）。
- **门禁**：`verify-window-machine.cjs` 49 checks（新增 `OH-WINDOW-ID` 行为与递归边界、生产常量取值、
  null-want 取消 pending 的静态断言）；`verify-asar` rev 246；`verify-release` 新断言（坏文件保留、
  sweep live-proxy、死方法移除）。

未做/残留：A→B→A 双 reload 未根治（需局部重排或延迟 reload）；共享 viewport 报告仍可能让
无身份窗口暂停校准（安全方向，不会学错）；D-2 请求仍是进程级广播、可重放、apply 失败不重试；
2in1/PC 的其他装饰写入者未收编；G1/G2 的 focus/单条目信任捷径与 `resolveGeometry` 非 identity
消费者回退在当时未改语义（rev247/248 已处理，见文末）；真机复测待做。

### 落地记录补充：2026-12-19/20 审计修复（rev 248，含未单独提交的中间修订）

- **WIN-01 身份边界**：ArkTS 发布 live `windowCount`；`ohsidianOwnEntryTrusted` 只在
  `windowCount<=1` 或唯一尺寸匹配时信任条目，多窗口会话中的一个陈旧条目不再可信。
  `resolveSystemMode`、`ohsidianOwnWindowId`、`readInsets`、`applyWindowDecor`、
  `ohsidianNativeWindowKey`、`ohsidianNativeXComponentId` 继续走 `ohsidianOwnGeometry`；
  多窗口歧义时 mode=`ambiguous`、want=`null`、identity 回显空、insets/decor 取 0。
  键盘是表现层例外：仅当本渲染层有焦点时，允许取唯一非零 keyboard 的候选（Round-99），
  后台窗口保持 0。真机重点：矩阵 #12/#13、Round-99 键盘工具栏、同尺寸候选、size miss 与
  A→B→A 时序（待验证）。
- **WIN-02 mode 文件单写者**：ArkTS 的 mode 文件只由 ArkTS 写；渲染层把 `override`/
  `fontScaleOverride`/`systemFontOverride`/`backAck` 写入独立 `ohsidian-renderer.json`。
  双端临时名唯一，JSON 回读校验后原子 rename，取消直接截断回退；旧 mode 字段首次写入迁移。
  损坏/数组 sidecar 先移存为 `.corrupt-<time>-<rand>` 再重建；`BackPressBridge` 也拒绝数组
  JSON。`verify-mode-file.cjs` 覆盖迁移、字段保留、删除、损坏、数组和 mode 文件不变性。
  渲染层↔渲染层 RMW 仍是已知残留。
- **WIN-03 异步代际**：`ohsidianApplyWindowMode`、`ohsidianApplySystemBars`、
  `ohsidianLeaveImmersive` 及更新避免区路径对 layout/bars 请求捕获 epoch；bars epoch 只在
  派发请求或期望状态变化时递增，普通 poll 不作废正常完成回调。
- 证据状态：`STATIC_CONFIRMED` + 部分 `UNIT_TESTED`（`verify-window-machine` 69 checks、
  `verify-mode-file` 19 checks、`verify-release` 静态断言）；ArkTS 已编译（2026-12-21
  本机 debug + release 构建通过，`BUILD_VERIFIED`）；WMS 真机行为未验证，无 `DEVICE_VERIFIED`。

### 落地记录补充：2026-12-27 Issue #3

- **显式窗口模式支持声明**：四个用户可见 UIAbility 增加 `supportWindowMode:
  ["fullscreen", "split", "floating"]`；HideKeeperAbility、targetSdk 与最小尺寸不改。
- **分屏退出回到 TOUCH_FULL**：`WindowShapeMachine.fullScreenReturnsToTouch` 统一触摸平板
  的 PC 模式关闭驱逐与 SPLIT 退出；删除 `pcModeLeftPending` 一次性标志。
- `verify-window-shape-machine.cjs` 直接加载生产 `WindowShapeMachine.ets`，覆盖分屏往返回归、
  自愈重臂、PC 模式、2in1 与自由多窗对照；`verify-release` 同时断言四个 Ability 的声明。
- 证据状态：`STATIC_CONFIRMED`、`UNIT_TESTED`、`BUILD_VERIFIED`（本地 HAP）；真机分屏
  往返、自愈毛刺、PC 模式切换与 2in1 回归仍待执行，未取得 `DEVICE_VERIFIED`。

### 落地记录：2026-12-27 普通平板分屏/悬浮仍为触摸呈现（I6）

- **恢复系统入口**：`electron` 模块 `deviceTypes` 增加 `"phone"`；系统菜单恢复
  “分屏 / 切换悬浮窗 / 窗口最小化 / 关闭”。
- **形态与呈现分离**：普通平板（非 PC、非自由多窗）的 `WindowShape` 记录系统真实摆放，
  `publishValue()` 始终返回 `TOUCH`；`isTouchRegime()` 对 FREE_FLOAT/SPLIT/MAXIMIZED
  也成立，不再是“进入窗口族即桌面”。从 FLOATING/SPLIT 最大化或收到 FULL_SCREEN
  回 `TOUCH_FULL` 并整屏自愈。
- **运行时**：`ohsidianHasLiveWindowPlacement` 只用于几何/layout fullscreen 判断：
  FLOATING/SPLIT 用实际矩形、钳制而非强拉整屏；`inWindowForm` 只由 PC、2in1、
  自由多窗与既有迟滞决定，裸系统状态不再触发桌面标题栏或桌面侧栏。
- **真机**：悬浮 `shape 1→2 (FREE_FLOAT)`，WMS `Mode=102`、`[954,1696]`，日志
  `systemMode=touch windowDecor=none`，稳定后触摸排版随浮窗宽度；最大化
  `shape 2→1 (TOUCH_FULL)` 恢复全屏触摸。分屏 `shape 1→3 (SPLIT)`，WMS `Mode=105`、
  `[0,0,1391,1840]`，仍 `systemMode=touch windowDecor=none`；退出分屏 `3→1`
  回到触摸全屏。系统浮窗外框按钮仍由 WMS 提供，不属于应用桌面形态。
- 证据状态：`UNIT_TESTED`（状态机 25 checks、窗口决策 69 checks、release 断言）、
  `BUILD_VERIFIED`、`DEVICE_VERIFIED`（悬浮/分屏/最大化/退出，普通平板未开自由多窗）。
  自由多窗与 PC 的运行时回归未在本轮真机覆盖。

### 落地记录：2026-12-28 分屏/悬浮避让时效与过渡零值（rev254）

- **P1 事件完整性**：`avoidAreaChange` 现在接收 SYSTEM、NAVIGATION_INDICATOR 与
  CUTOUT 并调度共享 180ms 发布；`statusBarHeight` / `OnAvoidAreaChangeCallback`
  仍只在 SYSTEM 分支更新。
- **P2 收尾阶梯**：触摸 FLOATING/SPLIT 进入、离开或互切时启动 300/800/1500ms、
  最多 3 次的全量 reconcile（推视口 + 系统栏 + 发布）。相邻非零同值才早停；
  旧 timer 由 timer 句柄与 epoch 双门取消。armed 期间不再另起普通 300ms reconcile。
- **P4 零值保护**：真实小窗分支读取为 0 时保留本摆放会话上一有效值并按需记日志；
  SPLIT 的校准 top=0 不受保护影响；摆放切换、进入非小窗与舞台销毁会清空。
- **P5 / 渲染层**：底部避让取 SYSTEM、NAV、CUTOUT 最大值；resize 同时失效原始/
  解析模式缓存并立即 `applySafeArea()`，250ms 视口去抖与全局 200ms 轮询不变。
- 证据状态：`STATIC_CONFIRMED` + `UNIT_TESTED`（窗口决策 71 checks、release 源码
  断言、rev254 版本/文档门禁）+ `BUILD_VERIFIED`（本地 release HAP 146,327,818 B，
  sha256 `8e885bb1…143de`，本地编译通过）；真机时序与 BKY-W10 手势区回归待执行，
  本轮未取得 `DEVICE_VERIFIED`。

### 落地记录：2026-12-31 分屏顶部安全区、避让 Rect 语义与浮窗视口（rev255）

- **顶部统一安全区**：删除 SPLIT 单机校准 `skipSplitTop`，FLOATING/SPLIT 都按真实
  顶部避让发布；BKY-W10 类设备上可能出现系统控制条色带，这是声明的外观变化。
- **避免矩形按位置裁剪**：顶部取避让矩形底边进入视口的部分，底部取视口底边到避让矩形
  上沿的部分；`drawableRect` 已挖除的上下区域不重复计数，窗口外矩形不产生 padding。
- **过渡期零值保护**：底部好值缓存跨 FLOATING↔SPLIT 保留；顶部随摆放切换清空。
  守卫扩大到 `touchWindowed`，覆盖仍然是窗口摆放但 `fullscreenLike` 的过渡帧；
  系统栏主动隐藏时不回填顶部。进入/离开窗口族与舞台销毁仍清空全部缓存。
- **浮窗视口 H-A 候选（已于 2026-12-31 撤除）**：MatePad Air 日志证明窗口化摆放的
  引擎不采纳视口推送，且钳制值污染闭环校准锁存 `0.854/0.941`；代码已删除该钳制，
  出屏改由底部 overhang inset 与 FLOATING 入场归位表达，并为触摸窗口化摆放加校准
  学习门。详见 `docs/WINDOW-BEHAVIOR.md` §12.5–§12.7 与最新 CHANGELOG 条目。
- **探针与证据边界**：rev255 的视口探针新增 `insetBottom` / `vcBottom`。当前只有
  静态推导、门禁与构建证据；P1/P2/P3 的分屏/浮窗实测值未在本轮取得，不能据此
  标记 `DEVICE_VERIFIED`。

### 落地记录：2026-12-31 避让几何按屏幕交集、拖动后重武装与浮窗入场归位

> 2026-12-31 稍后真机复核更正：稳态触摸 SPLIT 的顶部重新固定为 0（`skipSplitTop`），
> 仅 FLOATING/全屏/过渡帧按屏幕交集发布；通用工作区钳制也不再移动普通平板触摸
> FLOATING/SPLIT。MatePad Air 配对后实测 `win=0,0,1391,1840`、
> `avoidTop=72 barsB=0/63/0 carve=0 overhang=0 -> insets 0,60`，顶部空带不再存在；
> 分屏 one-step 动画帧 `win=-1265,0,...` 不再触发 `moveWindowTo`。后续进一步发现
> 渲染层 innerHeight=818 CSS 而 Web XComponent 仅 1705px 高（界面树
> `[0,72][1828,1777]`），于是稳态 SPLIT 的底部 inset 另加 72px 顶条占用：
> `splitTopReservePx=barRefPx`、`bottomPublishPx=bottomPx+splitTopReservePx`。
> 1391 与 1855 两宽度均实测 `insets 0,60`，侧栏底部工具条完整可见。详见顶部最新
> CHANGELOG 条目与 `WINDOW-BEHAVIOR.md` §12.5/§12.8。

- **顶部 FIX-A / 底部 FIX-B**：顶 inset = `max(0, 状态栏参考高 - windowRect.top -
  drawableRect.top)`；底 inset = `max(三系统条, drawable carve, 视口底边出屏量)`。
  由 MatePad Air 日志的 87px 状态栏 / 窗口 y=242 → top=0、底部 98px 出屏 → 43.6dip。
- **拖动后自愈 FIX-C / FIX-D**：同摆放内 8px 粒度窗口矩形变化时，清空顶部/底部好值
  缓存并以 300/800/1500ms 阶梯重新发布；去抖回调内武装，不逐帧触发。
- **撤除 FIX-E / 校准门 FIX-G**：删除 rev255 的浮窗视口钳制；触摸窗口化摆放禁止
  闭环校准学习；自由多窗/窗口形态的密度校准保留。
- **入场归位 FIX-F**：仅进入 FLOATING 时，将出屏 >24px 的恢复态窗口平移回屏内
  （保留尺寸，每舞台 ≤2 次）；触摸 FLOATING 不再经过通用工作区钳制。
- **多屏边界（2026-12-31 审计 F-2）**：FIX-B 的 overhang 只在窗口位于主显示区时
  按主显示区高度计算；FIX-F 只对 `prop.displayId === primaryDisplay.id` 的窗口执行。
  外接屏/扩展屏窗口不再被幻象 overhang 压缩或被拖回主屏。
- **诊断 FIX-H**：发布段 500ms 节流输出 `avoid inputs` 一行（win/draw/avoidTop/
  barsB/carve/overhang/status/touchWin/full → insets）。
- **证据状态**：`STATIC_CONFIRMED`（代码与手册所引日志算术）+ `UNIT_TESTED`（窗口
  决策、release 源码断言、版本/文档门禁）+ `BUILD_VERIFIED`（最终 HAP 见 CHANGELOG）；
  未连接真机，无 `DEVICE_VERIFIED` / `USER_ACCEPTED`。渲染补丁 `touch-mode.js` 零改动，
  `OHSIDIAN_PATCH_REV` 保持 255。
