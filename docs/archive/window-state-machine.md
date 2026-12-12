# OHSidian 窗口状态机

> 本文档是 TODO 6（窗口状态机重构）的规范。所有窗口几何相关代码
> （WebAbility.ets、AppWindowAdapter.ets）必须与本表一致；后续改动先改表再改代码。

## 1. 三种形态

| 形态 | 判定 | 窗口矩形 | 系统栏/标题条 | 渲染层职责 |
|------|------|----------|---------------|------------|
| 平板触摸模式 | `tablet && !pcModeEnabled` | **正好全屏** `(0,0,display.w,display.h)`，启动/切回时校正一次（forceFullscreen 被拒的残留浮窗矩形除外，见 §9 C2） | 状态栏+导航条由系统管理（可见）；无标题条 | 按 `cfg.insets` 避让上下系统栏 |
| 平板窗口模式 | `tablet && pcModeEnabled` 的自由窗口 | 正常浮窗大小；不得超出屏幕（超出→钳制）；用户可记忆化 | WMS 系统标题条（名称+三钮）必然存在 | 无避让（浮窗不压系统栏）；`windowDecor=system` → 隐藏 Obsidian 自绘 .titlebar |
| 平板窗口模式（最大化） | 同上 + 整屏判定 | windowRect=整屏（边到边），导航指示条浮于窗口上 | 无标题条（全屏化） | 视口=**全矩形**（沉浸；第 87 轮反转第 56/63 轮的显式扣条——被裁掉的底部既非内容也非系统栏，是死区）；insets 照实发布，渲染层 desktop-safe-pad CSS 避让，与触摸形态同构（见 §9 B1） |
| PC / 2in1 | `deviceType === '2in1'`（及 phone 走触摸分支） | 普通窗口，大小由用户决定 | 同上（自由窗口有标题条） | 同上 |

## 2. 事件 → 期望动作

| 事件 | 动作 |
|------|------|
| 启动（onWindowStageCreate） | **⓪ 先解析形态**（第 102 轮，见文末 Round 102 小节）：`onWindowStageCreate` **顶部**同步读 `window_pcmode_switch_status`（`resolvePcModeAtBoot`）seed `pcModeEnabled`；随后在 `loadContent` **之前**（设备诊断块之后）执行一次 `updateWindowPcmodeSwitchStatus`——**所有形态相关动作（布局全屏 / 整屏校正 / 钳制）必须在此完成**；`pcModeEnabled` 的字段默认值 `false` **不**代表形态，解析前禁止任何几何动作。① 触摸形态：窗口校正为整屏（**该形态下所有 EntryAbility 窗口**，不只主窗口——`isMainAppWindow` 只表示"启动 want 无 xcomponentId"，换库窗口 main=false，见 Round 107；已整屏则跳过——重复 resize 会被 WMS 拒 1300002）；窗口 show 之前若被 WMS 拒绝，`loadContent` 回调里保留一次**幂等**的触摸专属重申。② 窗口/PC 形态：**不**强制尺寸（系统按上次状态恢复；记忆化由 Obsidian 主进程 `<userData>/<vaultId>.json` 完成，见 §4）；系统标题条显隐由 `pushSafeAreaInsets()` **单点**决定。③ `setWindowTitleMoveEnabled(true)` 无条件启用（拖动面=系统标题条，见 §5）。 |
| `window_pcmode_switch_status` 变化 | 重写触摸模式文件 → 重发布 insets/decor → 触摸形态校正整屏 / 窗口形态钳制入屏。**不**再 500/1500ms 双延时补推（见 §3）。 |
| `windowSizeChange` / `windowRectChange` / `avoidAreaChange` / `WINDOW_SHOWN` | 统一走 `pushSafeAreaInsets()`（insets+decor 发布）+ `computeViewportBound()` 视口重推。引擎推送**无条件**（第 88 轮修订：值比对去重会吞掉同值事件——含 WINDOW_SHOWN 重申与 reason 标记的 rect 事件——引擎窗口状态机断裂，真机复现为"无法动态调整窗口/无法全屏贴合"）。**第 106 轮唯一例外**：`repushViewportBounds()` 路径上，完全相同的 bound 且距上次推送 < 150ms 时合并（只针对同一帧内多个事件源造成的突发；`windowStatusChange` 对账推传 `force=true`，永不被合并）。无延时补丁。 |
| `windowStatusChange`（MAXIMIZE/FULL_SCREEN/FLOATING） | 补推 insets + 视口（第 56 轮，修"最大化后底部被导航条遮住"）。动画落定竞态：事件可能先于动画完成到达——随后**单发一次对账**（约 300ms 后重读矩形，无条件重推；第 87 轮 A2，第 88 轮去掉值比对，第 106 轮 `force=true` 保证不被突发合并吞掉，见 §3 说明）。 |
| `keyboardHeightChange` | 直接换算 css px → 发布本窗口条目 `cfg.windows[<id>].keyboard`（主窗口另镜像顶层 `cfg.keyboard`；不轮询，TODO 8；第 87 轮起按窗口拆分，见 §9 B2）。 |
| 首次启动 viewport 未落定 | **唯一允许的补偿**：`SurfaceReady` 稳定门（同矩形连续 3 次 50ms 轮询）在引擎侧解决，与窗口几何无关。 |

## 3. 已删除的补丁（本轮重构）

| 补丁 | 位置 | 删除理由 |
|------|------|----------|
| 启动 600/1500/3000ms 三连补推 | WebAbility.loadContent 回调 | SurfaceReady 稳定门已根治 0×0 启动；定时器补推只是掩盖。 |
| 模式切换 500/1500ms 双连补推 | updateWindowPcmodeSwitchStatus | 同上；且补推会抢在 WMS 落定前把旧矩形推给引擎，反而制造不匹配。 |
| 触摸模式切换后强制 maximize | settleViewportLater(forceFullscreen) | 改为 `forceFullscreenWindow()`（显式 resize 到 display 矩形）在切换处理里**同步调用一次**；maximize(ENTER_IMMERSIVE) 在 API 24 平板语义不稳（第 11 轮实测 2385x1711 vs 2800x1753）。 |
| 启动期回调内**重复**的形态校正/决策（`if (!pcModeEnabled) forceFullscreenWindow()`） | WebAbility.loadContent 回调 | 执行时 `pcModeEnabled` 还是字段默认值 `false`（真值首读在回调**末尾**），窗口模式冷启动被误判为触摸形态 → 窗口闪动放大、再由引擎 `setBounds` 恢复记忆矩形（第 102 轮）。形态决策与整屏校正移入启动期 `updateWindowPcmodeSwitchStatus`（**唯一应用点**）；回调内只保留一次**幂等**的触摸专属重申（已整屏直接跳过、窗口形态被 `forceFullscreenWindow` 守卫挡掉），用于"窗口 show 之前 resize 被 WMS 拒"的兜底。 |
| `setWindowLayoutFullScreen(...)` 无条件调用 | onWindowStageCreate | 第 9 轮实锤：API 24 平板 WMS 直接拒（`device not support`），调用无效但无害仅限触摸形态；**窗口模式下开 true 会把 web 内容铺到标题条热区之下，正是"标题条拖不动"的根因**。旧门是 `deviceType === 'tablet' || 'phone'`。第 102 轮：收敛为 `applyLayoutFullscreenForMode()` **单一入口**——平板/手机按形态给 true/false（窗口形态显式 false 复位，因此启动路径也会调用），2in1 不触碰该标志（代码 `deviceType` 门，历史行为）；启动路径不再有独立调用。 |

第 87 轮补充（A2 对账推与本表的关系），第 88 轮修订：唯一允许的延时
动作是 windowStatusChange 之后的**单发对账推**（`scheduleViewportReconcile`，
约 300ms 后重读矩形，**无条件重推**）。它与本表删除的"定时补推"的
区别：补推梯子在计时器上反复无条件推送，与 WMS 落定长期赛跑；对账推
单发、跟随最后一次状态转换重排（不堆叠），只做一次落定后的收敛。
**第 88 轮教训**：第 87 轮曾给对账推和事件推送都加"值比对去重"——
错在把引擎推送通道当成纯几何流，实际上引擎消费每个事件（WINDOW_SHOWN
的同值重申是隐藏期后的再同步锚点；windowRectChange 的 reason 参数是
最大化/恢复状态机的输入，同值事件被吞后 reason 丢失）。引擎推送通道
永不去做重；去重只属于文件写入通道（见 §7/§9 的 unchanged 检测）。
**第 106 轮细化**：唯一的同值合并发生在 `repushViewportBounds()` 内部的
启动突发（同 bound 且 <150ms），且对账推以 `force=true` 调用，因此上表
"对账推无条件"仍然成立。
**第 153 轮补充**：第二个（也是最后一个）允许的延时动作是**触摸整屏校正
的单发重试**——`forceFullscreenWindow()` 的 resize 被 WMS 以 1300002
（窗口状态异常，PC↔触摸 layout 过渡尚未落定）拒绝时，约 350ms 后重试一次，
且只重试一次（不堆叠、不成梯子）；切回窗口形态时该重试自行放弃。这与
"补推梯子"的区别同样是：单发、只针对一次失败、不参与长期赛跑。

## 4. 窗口大小/位置记忆化（TODO 1/2）

- Obsidian 桌面主进程**本来就做**记忆化：每窗口关闭时把 bounds 写
  `<userData>/<vaultId>.json`（main.js `me()`/`pe()`/`ee()`），启动时
  `pe(u)` 恢复 x/y/width/height（`Dt()` 校验落点在显示器内），`u.isMaximized`
  为真才 `maximize()`。经 BrowserWindow 构造参数 → 引擎 `AppWindow.CreateWindow`
  → `StartOptions.windowLeft/Top/Width/Height` 生效。
- 因此 **ArkTS 侧不再需要任何"启动最大化"补偿**：系统按上次状态恢复的
  悬浮窗（第 11 轮现象）在触摸形态才是问题，在窗口形态正是记忆化本身。
- TODO 2（启动不最大化）：删除 WebAbility 对 `setFullScreen/maximize` 的
  启动期调用后自然满足。AppWindowAdapter 的 `setFullScreen/setSimpleFullScreen`
  保留——那是 Electron 显式全屏 API（F11 等用户主动行为）。

## 5. 标题条拖动（TODO 3）

- **根因（第 56 轮定案）**：`setWindowTitleMoveEnabled(!hideTitleBar)` 在
  主窗口 hideTitleBar=true（无框 BrowserWindow）时**关闭了 WMS 标题拖动
  能力**；第 40 轮 decor='system' 把标题条重新显示但没重新启用拖动，
  于是"看得见拖不动"。系统标题条在场时它就是拖动面；引擎同样会消费 web 侧
  `-webkit-app-region`，但只在**无边框**路径（第 182/183 轮真机定案，
  BUG-005），所以两者不是替代关系。
- **修复**：`setWindowTitleMoveEnabled(true)` 无条件启用（三处：启动、
  decor='system' 分支、setUseNativeFrame）；"可移动"与"可见标题条"
  绑定同步。ArkTS PanGesture 只转发鼠标滚轮/捏合（Finger 源被
  MultiInputAdapter 丢弃），与标题条无竞争，无需 parallelGesture。
- `setWindowTitleMoveEnabled(!hideTitleBar)`（WebAbility:605、
  AppWindowAdapter.setUseNativeFrame:591）语义保留：隐藏自绘标题条时允许
  系统标题拖动。

## 6. 模式切换 bug（TODO 5）排查结论

- 主窗口从不在切换时被 `destroyWindow`（仅 login/sub/popup 子窗口走
  destroy，已审计）；"窗口无响应"的实际来源是 **WMS MoveToAsync 布局
  超时**——在 WMS 落定过程中 resize/move 自由窗口（forceFullscreenWindow
  注释中已记录）。删除双连补推后此类竞态窗口大幅缩小。
- `windowSizeChange` 等监听器只注册在主窗口且主窗口生命周期 = Ability
  生命周期，无"旧监听绑 null"路径。
- 切换后仓库不匹配：触摸模式文件 `ohsidian-mode.json` 在切换处理
  **第一时间**写入（writeTouchModeFile），渲染层轮询 400ms 内跟随；本轮把
  窗口几何动作收敛到单次同步调用后，"首次进入平板页面窗口不匹配"的
  补推竞态源被移除。

## 7. 键盘高度（TODO 8）

- ArkTS：`keyboardHeightChange` → css px → 本窗口条目
  `cfg.windows[<OHOS 窗口 id>].keyboard` 发布（主窗口另镜像顶层
  `cfg.keyboard`；第 87 轮 B2 拆分后不再互相覆盖）。每次变化必写
  （写侧 unchanged 检测只跳过相同值，不合并不同值）。
- 渲染层：**纯事件驱动**——统一的 200ms"文件内容变化"检查（无变化零工
  作）在内容真正变化时才重跑 applyKeyboard（更新 `--keyboard-height` 并
  派发 keyboardWillShow/Hide 各一次）；不再有 400ms/5s 自适应键盘轮询。
  键盘值按 §9 的窗口条目解析（匹配不到时回退顶层镜像）。
- 覆盖缺口（安全键盘等无事件的场景）：ArkTS 侧 IMFAdapter 已有
  attach/detach 事件钩子，后续如确认存在无事件场景，在 ArkTS 侧补事件源，
  不在渲染层恢复轮询。

## 8. 窗口边框样式联动（TODO 4 核对结论，无需改码）

Obsidian 设置 → 高级 → 窗口边框样式（`D.frame`，三档：hidden / custom
"Obsidian 风格" / native），**重启后生效**（设置页自带"重新启动"按钮）。

| 档位 | main.js `Ae/Ue` | 引擎窗口装饰 | Obsidian 渲染层 |
|------|------------------|----------------|------------------|
| hidden（默认） | `frame:false, titleBarStyle:'hidden'` | ArkTS 启动即 `setWindowDecorVisible(!hideTitleBar)`，`hideTitleBar` 默认 true → 无系统标题条 | `is-hidden-frameless`：自绘 `.titlebar`（zI）成为标题栏 |
| custom（Obsidian 风格） | 同上 frameless | 同上 | 同上（自绘按钮显式可见） |
| native | `frame:true, titleBarStyle:'default'` | 引擎/系统绘制原生装饰 | 不建 frameDom；平板自由窗口上我们额外 `setWindowDecorVisible(true)`（pushSafeAreaInsets 的 decor='system' 分支），二者一致 |

方向核对结论：**"隐藏 → 系统边框、Obsidian 风格 → 自绘边框"的期望与
现有实现一致**（hidden/native 都映射到正确的装饰状态）；平板窗口模式下
pushSafeAreaInsets 强制显示系统标题条的行为优先级更高（第 40 轮决策，
触摸/移动布局没有自绘标题条），不受该设置影响。与拖动（§5）不冲突：
`setWindowTitleMoveEnabled(!hideTitleBar)` 仅在系统标题条存在时有意义。


## 9. 第 87 轮窗口几何修正（窗口审计落地）

### B2：mode 文件窗口几何按窗口拆分

`ohsidian-mode.json` 过去是"全局单槽"：每个 EntryAbility 实例（每个
Obsidian 窗口）都写同一份顶层 `insets/windowDecor/keyboard`，多窗口下
一个 200ms 渲染轮询内就互相覆盖（窗口 A 最大化写入 insets>0，浮窗 B
写回 0，反之亦然）。

- **写侧**：窗口几何（insets/decor/keyboard + 窗口矩形 l/t/w/h，CSS px）
  写入 `cfg.windows[<OHOS 窗口 id>]`；各窗口只写自己的键（read-modify-
  write 保留他人键），窗口销毁时移除自己的键。顶层全局字段
  （systemMode/override/字体/documentsDir 等）不变。
- **主窗口兼容镜像**：主窗口（DEFAULT_WINDOW_ID）把自身几何同时镜像到
  旧顶层字段——主进程补丁（默认仓库/回收站清理）只读全局字段，单窗口
  会话（最常见情形）由顶层字段完整服务。`cfg.viewportAvoidsBars` 恒写
  false（B1 反转后保留字段，只为把旧版本写入的 true 收敛掉，防止存量
  文件永久抑制 CSS 避让）。
- **读侧（渲染层）**：渲染层拿不到 OHOS 窗口 id（引擎未暴露任何渲染层
  可见的窗口标识通道，已核实 @electron/remote、ipc、mode 文件均无），
  按窗口矩形**尺寸**匹配自身（outerWidth/outerHeight，±2px）：几何载荷
  （insets/decor）是整屏判定的纯函数，同尺寸窗口载荷必然相同，尺寸匹
  配无歧义。同尺寸窗口的 keyboard 值（跟随焦点窗口）用 screenX/Y 消歧。
  回退顺序：唯一条目 → 顶层镜像字段（前 B2 形态）。
  - **第 99 轮更正**：上面"同尺寸窗口用 screenX/Y 消歧"在触摸模式下
    是**错的**——触摸模式所有窗口都是同一块整屏矩形且都在 (0,0)，
    尺寸匹配后 screenX/Y 全为 0，只能退回 `bySize[0]`（最小键 = 最老
    窗口），于是"切换仓库后新窗口读旧窗口的 keyboard:0"（真机取证：
    520/522 同几何，522 已写 344，渲染层仍读 520）。
  - **第 100 轮更正（更根本）**：尺寸门在触摸模式下**从未命中过**。
    真机取证：渲染层自报 `outerWidth×outerHeight = 1468×966`（dpr 2.25），
    而 ArkTS 用 `getWindowProperties().windowRect` 发布的条目是
    `1244×818`（vp）——两者相差 1.18 倍（页面按 dpr 2.25 渲染、视口比
    窗口大 18% 后再缩放），永远差得超过 ±2px。因此两个窗口以上时
    `resolveGeometry()` 一律返回 null，所有消费方退回顶层镜像字段
    （只有主窗口写 = 0）：键盘高度恒 0、工具栏不动；而杀掉旧窗口后
    `entries.length===1` 走的是**最前面的早退分支**，与尺寸无关，于是
    "一杀就好"。结论：**尺寸门不能作为身份前提**。
  - 现行口径：身份 = 焦点。ArkTS 在 WINDOW_ACTIVE/INACTIVE 发布
    `cfg.focusedWindow`（= OHOS 窗口 id，与 `cfg.windows` 的键同源）；
    渲染层 `focusedEntry()` 在触摸模式直接信任它（任意时刻只有一个
    可见窗口=焦点窗口），桌面/PC 模式仍要求 `document.hasFocus()`（多窗
    口同屏，后台窗口不得采用前台几何）。键盘另有
    `resolveKeyboardEntry()` 独立链路：焦点 → 唯一条目 → 唯一
    `keyboard>0` → 最大 `keyboard`（同一 IME，取大者安全），完全不经过
    尺寸门；`resolveGeometry()` 在尺寸候选为空时才回退到焦点条目。
  - 销毁清理的失败模式（第 99 轮）：`removeWindowGeometryEntry()` 曾用
    `mainWindow.getWindowProperties()` 取 id，而销毁阶段该调用抛
    1300002，清理被整体跳过、条目永久残留——"关掉旧窗口也不恢复"的
    直接原因。现改为使用 `onWindowStageCreate` 缓存的 `ownerWindowId`。
- **生命周期（第 88 轮补）**：硬杀的窗口不跑 destroy 清理，残留条目会
  让尺寸匹配拿到死 insets——主窗口启动时 `clearStaleWindowEntries()`
  清空全部 `cfg.windows`（本次会话的窗口随后立即重写自己的条目）。
- **写入节流（第 88 轮补）**：矩形进了条目后，拖拽缩放的每帧
  windowSizeChange 都会触发写文件（UI 线程 I/O，真机上表现为窗口调整
  卡顿加重）——几何-only 变化（载荷 insets/decor/keyboard 不变）限频
  500ms 一次；载荷变化立即写。

### B1：最大化窗口反转回"沉浸 + CSS 避让"

第 56/63 轮的"视口显式扣条"（computeViewportBound 整屏分支扣
底/左右 + `cfg.viewportAvoidsBars=true` 抑制渲染层 pad）产生死区：
底部条高区域既非 web 内容（Surface 被裁）也非系统栏（指示条只是浮线），
是暴露窗口背景的一条带——"最大化后底部无法融入界面"。第 87 轮反转：

- `computeViewportBound` 不再扣除任何避让区（PC/自由窗口 = drawableRect，
  触摸 = windowRect）；
- `cfg.viewportAvoidsBars` 恒 false（见 B2）；
- 渲染层 desktop-safe-pad 成为**所有**桌面布局窗口的唯一避让路径
  （触摸切桌面 + PC 最大化同构）。

需真机验证：最大化时指示条手势热区与 pad 后 Obsidian 状态栏落位。

### C2：栏重叠按矩形判定

insets 发布条件从"触摸模式无条件为真"改为纯几何判定（窗口矩形 ≥ 整屏）：
forceFullscreen 被拒残留的浮窗矩形不再拿到真实栏 insets（原"未定义
象限"）。`computeViewportBound` 触摸分支维持返回 windowRect——它天然
跟随实际矩形，无需改走 drawableRect。

### C3：删除 cfg.caption

`cfg.caption` 自发布起渲染层从未消费（仅注释提及）；captionCss 只在
windowTitleButtonRectChange 更新，全屏后不复位，是无消费者的死数据。
删除：captionCss 字段、标题条回调里的跟踪、writeInsetsToFile 的发布。
引擎通道 `OnCaptionButtonRectChange`（CaptionButtonRect 转发）不受影响。

### C1：desktop-safe-pad 覆盖 body 流 + 全屏浮层根（第 88 轮定型）

第 87 轮把 pad 从 `.app-container` 扩展到 `.modal-container`/
`.prompt-container`——真机复现顶部导航条仍不躲避。从 app.css 反查
（第 88 轮）得到三个事实，推翻了该实现：

1. `.titlebar`（~30px，含窗口按钮）在 **body 流内**、位于
   `.app-container` 之上——只 pad `.app-container` 时顶部那条 ( Obsidian
   自绘导航条 ) 仍画在系统状态栏底下；
2. `.modal-container` 是 `position:absolute`、`.suggestion-bg` 是
   `position:fixed`——完全脱离 body 流，祖先 padding 对它们无效；
3. `.prompt-container` **不存在**（第 87 轮那条规则是死的，prompt 活在
   `.modal-container` 里）。

第 88 轮定型：

- **body inline padding**（`!important` + `box-sizing:border-box`，
  dataset 标记 `data-ohsidian-pad` 只清理自己设的）把整个流（titlebar +
  app-container）推到栏内侧；
- `.modal-container` / `.suggestion-bg` 自身 padding（style 块）拉回
  flex 居中内容；
- pad 条件放宽为 `top>0 || bottom>0`（bottom-only 形态：无状态栏仅有
  手势指示条——旧 `ins.top>0` 漏掉它）。
- 光标锚定的 `.menu`/tooltip 仍无法用容器 padding 避让，待真机确认。

### 第 88 轮回归修复（第 87 轮真机复现的三症状）

| 症状 | 根因 | 修复 |
|------|------|------|
| 无法动态调整窗口；任何模式无法全屏贴合 | 第 87 轮的引擎推送"值比对去重"：`windowStatusChange` 先经 `OnWindowSizeChange` 推了中间矩形并记入 latch，落定后的 `windowRectChange(reason=MAXIMIZE)` 算出同值 bound 被吞——引擎从此收不到带 reason 的矩形事件，最大化/恢复状态机断裂；`WINDOW_SHOWN` 的同值重申（v7 时代就有的再同步锚点）同样被吞 | 引擎推送通道全部回退为无条件推送（v7 语义）；保留单发对账（300ms 后重读、无条件重推） |
| 拖拽缩放卡顿加重 | 窗口矩形进 `cfg.windows` 条目后，拖拽每帧 windowSizeChange 都绕过 unchanged 检测重写文件 | 几何-only 写入限频 500ms；载荷变化（insets/decor/keyboard）立即写 |
| 顶部导航条不躲避（触摸切桌面布局） | pad 只作用 `.app-container`，而 `.titlebar` 在 body 流内位于其上方；`.modal-container`/`.suggestion-bg` 是 absolute/fixed，祖先 padding 无效；`.prompt-container` 不存在 | body inline padding（border-box + dataset 自清理标记）+ `.modal-container`/`.suggestion-bg` 自身 padding；pad 条件 `top>0 \|\| bottom>0` |
| （防御）升级/强杀残留 `cfg.windows` 条目配出死 insets | destroy 清理只覆盖优雅退出 | 主窗口启动 `clearStaleWindowEntries()` 清空全部条目后由本会话窗口重写 |

### Round 89：桌面布局全屏形窗口改为隐藏系统栏（CSS pad 降为兜底）

第 88 轮的 body padding 在真机上仍输掉"同一条屏幕区域的归属权之争"：
状态栏/三键导航条持续盖住 Obsidian 顶栏与底部栏，无论 CSS 如何避让。
栏与内容无法共享那条带子，第 89 轮起（经用户授权）改为**栏让位**：

- **隐藏条件**：`fullscreenLike 窗口 && 桌面布局意图`。桌面布局意图 =
  渲染层 resolveWant 的 ArkTS 镜像（override 优先，auto 跟随
  systemMode）。覆盖症状场景：触摸模式切桌面布局（override=desktop）
  与 PC 模式最大化（systemMode=desktop）。
- **API**：窗口级 `setWindowSystemBarEnable([])` 隐藏（状态栏+导航条），
  `['status','navigation']` 恢复。边缘滑动仍可临时唤出（系统行为）。
- **触发**：几何事件路径（pushSafeAreaInsets 开头重估）+ **1s 监视器**
  （barWatchTimer：override 由渲染层写入、无几何事件伴随，纯事件驱动
  会漏掉"切布局"瞬间）。监视器 tick 只读 mode 文件；
  applySystemBarVisibility 在 want===barsHidden 时早退。
- **insets 联动**：barsHidden=true 时 pushSafeAreaInsets 发布
  **0 / 底部指示条高**（第 90 轮修订：`setWindowSystemBarEnable([])`
  隐藏状态栏，但平板 WMS 仍保留手势小白条浮于底缘——真机实测；
  底部 inset 避让小白条，渲染层 bottom-only pad 抬升内容、背景延伸到
  小白条下；三键导航机型上三键同样可能不被该 API 隐藏，TYPE_SYSTEM
  底部读数一并取 max 覆盖），渲染层 pad 随 insets 收敛（200ms 内）。
- **降级**：WMS 拒绝隐藏时 barsHidden 保持 false，真实 insets 照常
  发布，第 88 轮 CSS pad（body + .modal-container/.suggestion-bg）继续
  兜底——退化为第 88 轮行为，不会更糟。
- **移动布局不受影响**：触摸+移动布局消费 inset vars 正常（round 87
  之前即工作），栏保持可见。
- **清理**：窗口销毁时停监视器并恢复系统栏显示。

### Round 91：最大化后收起残留 decor（日志驱动）

真机日志（窗口模式最大化）确认两件事：其一，第 90 轮的 bottom-only
inset 场景成立（最大化矩形=整屏、小白条 avoid area 高 63 物理 px），
该日志属第 89 轮部署；其二，**最大化后 WMS 不主动收起浮窗期开启的
caption**——hasDecor:1、drawableRect.top=71 残留，视口被裁出一条
caption 高的顶部死带。修复：fullscreenLike 窗口显式
`setWindowDecorVisible(false)`（decorVisibleLast 状态跟踪，跳变才
调用；启动路径同步登记），恢复浮窗时按原逻辑重新开启。

### Round 92：最大化判定改用 available area（修正第 91 轮）

真机日志（第二份，窗口最大化全程）确认本机几何：物理屏 2800×1840，
available area 2800×1753（top=87），**自由窗口最大化 = available
area**。整屏判定（rect≥display）在该场景恒 false，导致 insets/pad/
隐藏栏全部失活——小白条遮挡的主因。

- `coversDisplayArea(rect)`：整屏 **或** available area 即真；用于
  overlapsBars 与 applySystemBarVisibility。
- decor 判定**维持整屏基准**：available-area 最大化的窗口显示
  caption（恢复按钮所在，合法 UI），drawableRect.top 扣除是正确
  避让；第 91 轮的收起分支撤销（当时把 hasDecor:1 误判为残留）。
- 隐藏栏仅当用户选桌面布局（override=desktop）时激活；移动布局 /
  触摸布局走 insets 避让。

### Round 93：窗口边框默认改为 native（hidden frameless 冲突）

默认 hidden（无框）下，本机最大化自由窗口的 WMS 按钮（最小化/最大化/
关闭）浮在内容上、与 Obsidian 自绘右上角控件重叠，caption 条本身
不显示。native/custom 均正常（用户实测）。渲染层补丁 v10：app 就绪
时若 `vault.getConfig("frame") == null`（用户从未选择过）则写
`setConfig("frame","native")`（重启生效，Notice 提示一次）；用户
显式选择永远优先。

### Round 102：启动期形态解析时序（窗口模式"闪动放大再恢复记忆"根因）

**真机现象**：系统处于窗口模式（PC 模式）时冷启动/重开应用，窗口先被
放大到整屏，随后"恢复记忆"（回到上次关闭时的浮窗矩形）。

**根因（形态解析晚于形态动作，与 §2 启动行 ①/② 直接冲突）**：
`pcModeEnabled` 字段默认 `false`（= 触摸），真值由
`updateWindowPcmodeSwitchStatus` 写入，而该首读原本位于 `loadContent`
回调**末尾**；启动几何块（`if (!pcModeEnabled) forceFullscreenWindow()`）
与无条件 `setWindowLayoutFullScreen(true)` 都在它之前执行。于是窗口模式
冷启动的实际序列是：系统恢复记忆矩形 → 触摸专用整屏校正 `resize` 到
display 矩形（肉眼"放大"）→ 首读把 `pcModeEnabled` 翻成 true（只复位
布局全屏，没有任何代码把窗口缩回去）→ 引擎主进程按记忆化主动
`setBounds`（桌面版恢复窗口位置行为，第 5/14c 轮实证；全屏窗口上会被
系统以 1300010 拒绝）把窗口放回记忆矩形（肉眼"恢复记忆"）。触摸形态
看不到该现象，正是因为引擎的 `setBounds` 在整屏窗口上会失败——"该失败"
本身就是触摸形态的预期。

**修复（方案 C：解析先于动作，第 102 轮）**：

- 新增 `resolvePcModeAtBoot()`：无副作用同步读。`onWindowStageCreate`
  第一件事 seed `pcModeEnabled` 并复位 `pcModeObserved`（每个窗口舞台的
  首同步都算首同步）；读取失败按**窗口形态**处理（不动窗口是不可破坏
  默认，随后首读若确为 false 会走 `modeChanged` 路径自愈）。
- `registerKeyObserver` + 首读 `updateWindowPcmodeSwitchStatus` 前移到
  `loadContent` **之前**（注册改用 `this.context`，与销毁期 unregister
  同源；`getContext()` 依赖已加载 UI，不适合该时点）；注册包 try/catch，
  它在主路径上，异常不得中断窗口创建。
- 布局全屏收敛为 `applyLayoutFullscreenForMode()` 单入口（触摸 true /
  窗口显式 false），删除启动路径上的独立 `setWindowLayoutFullScreen(true)`。
- 系统标题条（decor）在窗口形态下只由 `pushSafeAreaInsets()` 决定；
  `loadContent` 回调里的 `setWindowDecorVisible(!hideTitleBar)` 只对触摸
  形态执行——否则它会成为顺序反转后的"最后写入者"，把窗口形态的标题条
  又藏掉（系统条 + Obsidian 自绘条同时消失）。
- 整屏校正只由首读执行一次；`loadContent` 回调里的
  `forceFullscreenWindow()` 改为**触摸专属、幂等**的兜底（已整屏跳过、
  窗口形态被守卫挡掉），用于窗口 show 前 resize 被 WMS 拒绝的情况。
- `forceFullscreenWindow()` 增加"窗口形态直接忽略"不变量守卫（当前调用图
  无触发路径，纯防御）。
- `computeViewportBound()` 在 `drawableRect` 宽/高 ≤ 0（标题条尚未合成）
  时回退 `windowRect`，避免窗口形态从第一个几何事件起就推 0×0 视口。
- `clearStaleWindowEntries()` 前移到 `onWindowStageCreate` 顶部（首读会
  先写本窗口条目，之后再清会把它删掉）。
- `updateWindowPcmodeSwitchStatus` 的 `getValueSync` 包内层 try/catch，
  读失败回退已解析形态而不是跳过整个 apply。

**不变量（今后改动必须保持）**：形态解析先于任何几何/布局动作；未解析
≠ 触摸形态；窗口形态启动只允许"钳制入屏"，不允许任何 resize 到
display 矩形；布局全屏标志与系统标题条各自只有一个写入者。

### Round 106：进程级资源 / 窗口级资源的边界（换库窗口创建失败与多窗口观察者）

来源是真机 hilog（平板触摸形态冷启动 + 换库）。本轮不改形态判定本身，而是
修正三类"把进程当窗口"的假设：

**1. 进程级资源只能在进程内初始化一次**

`settings.registerKeyObserver`、`onSystemConfigurationUpdated`、字体/主题/
文档目录发布写入的都是**共享** mode 文件或进程全局监听。此前每个新窗口都
重做一遍，且窗口销毁时按窗口注销，导致：

- 第二个窗口注册返回 `res:false`（`already registered`），回调绑死在首个
  窗口的 ability 上；首个窗口销毁并注销后，存活窗口再也收不到 PC 模式切换；
- 每个窗口再注册一个配置监听、从不 off，闭包指向已销毁的 ability（泄漏 +
  死窗口回调）；
- 每个窗口重发 277–280 条字体映射与一次主题字体全描述符扫描。

现在的边界：

- **进程级**：pcmode 观察者（静态 once + 广播到 `liveInstances` 全体；优先用
  `getApplicationContext()` 注册，最后一个窗口销毁才注销）、系统配置监听
  （静态 once，回调 `dispatch` 到 `primaryLiveInstance()`）、字体/主题发布
  （`bootPublishesDone` 静态 once；字体列表变化时由 `onFontIdUpdated` 重置并
  重发布；监听器注册与文档目录发布留在 once 块外，首次失败后下一窗口可重试）。
- **窗口级**：形态解析与应用、布局全屏、decor/insets、视口推送、mode 文件的
  per-window 条目仍然逐窗口。窗口只负责"进出 `liveInstances`"。

**2. 新窗口的启动上下文不得来自正在关闭的窗口**

`closeWindow()` → `terminateSelf()` 是异步的，proxy 要到
`onWindowStageDestroy` 才移除。换库流程是"先关旧库窗口、再建新库窗口"，
`launchContext()` 旧实现仍优先选 primary，而它已在关闭中：`startAbility`
三级重试全部失败（16000067 → 16200001），引擎等一个永不出现的
`browserN` 约 20 秒，随后系统另起一个**新实例**（新 xcomponentId）与引擎
期待的 window id 错位。

不变量：`closeWindow()` 必须**先**把该引擎 window id 记入 `closingWindows`；
`launchContext()` 不得返回 closing 窗口（优先存活 primary → 最老存活窗口 →
明确失败日志）。全部窗口都在关闭时回退 `getActiveContext()`：SDK 的
`ApplicationContext` 没有 `startAbility`，进程级上下文不能替代；这是唯一
仍会走"三连失败"的极端路径，失败由 `onAllFailed` 日志暴露。

**3. 触摸全屏窗口上的几何 API 是 no-op**

触摸形态下窗口就是整块 display：`moveWindowToAsync` 会被 WMS 以 1300010
拒绝，`setWindowLimits` 回 `fullscreen or compatible mode could not update
new size`，`setResizeByDragEnabled` 无效果。引擎在启动/建窗时会连发这些调用
（日志里 4 次 `setBounds`、4 组 limits、1 次 resizable），既浪费 WMS 往返，
又让引擎的尺寸认知（1800×1519）与实际窗口（2800×1840）分裂。

不变量：触摸形态（平板触摸 / 手机）+ 窗口 `FULL_SCREEN` 时，adapter 短路
`setBounds`。触摸判定必须是**严格读**：只有成功读到 `'false'` 才算触摸，读失败
按非触摸处理（不跳过）——跳过是破坏性动作，不能由一次读失败触发。
**`setWindowLimits` / `setResizable` 不短路**（审计 P2-1）：这两个
调用携带状态（"窗口必须保持这个尺寸/不可缩放"），全屏时丢弃会在窗口离开全屏
后变成"限制从未生效、不可缩放窗口变成可拖拽"——比多一次 WMS 往返更糟。
窗口形态（`pcModeEnabled=true`）也不短路——`setBounds` 正是引擎恢复记忆矩形
的手段。

**4. 视口推送允许"同值突发"合并（对账推除外）**

round 88 确立"推送无条件"是为了应对 WMS 动画后不发 `windowSizeChange`；
但启动期 `windowSizeChange` / `windowRectChange` / `avoidAreaChange` /
`windowStatusChange` 会在同一帧内连续触发，产生 3ms 内 5 次相同推送
（随后 ProcessJank）。现在的规则：**完全相同**的 bound 且距上次推送
< 150 ms 时跳过；状态变化后的 300 ms `scheduleViewportReconcile` 以
`force=true` 调用，**永远**送达，round 88 的"同值重申"语义不变。推送
latch 在 native 调用成功之后才推进（调用抛异常不得吞掉同突发的下一条）。

### Round 107：触摸形态的整屏校正不是"主窗口特权"（换库窗口停留在 PC 记忆尺寸）

**真机现象**：触摸模式（PC 模式关闭）下切换仓库，切换成功，但新窗口不是
整屏，而是"上次窗口模式记忆的尺寸"。

**根因**：状态机 §1/§2 要求"触摸形态下窗口就是整块 display"，但该不变量的
实现 `forceFullscreenWindow()` 带了一道 `if (!this.isMainAppWindow) return;`
（Round 88 为保护"引擎创建的浮窗"而加）。而 `isMainAppWindow` 的真实语义是
"**启动 want 里没有 xcomponentId**"（应用第一个窗口），不是"应用当前的主窗口"：

- 换库窗口由引擎 `createWindow()` 发起，want 必带 `xcomponentId`
  （`AppWindowAdapter.createWindow`），所以新窗口 `main=false`；
- 旧窗口随后销毁，新窗口**不会**被重新标记为主窗口，于是永久 `main=false`；
- 触摸形态的三个校正执行点——启动首同步（`updateWindowPcmodeSwitchStatus`）、
  `loadContent` 回调重申、运行期切回触摸——全部被这道门挡掉；
- 引擎随后按桌面版记忆（`<userData>/<vaultId>.json`）`setBounds` 到记忆矩形；
  此时窗口若为浮窗（见下），`moveWindowToAsync`/`resizeAsync` 成功，窗口
  就停在记忆尺寸（main 窗口之所以看不到该现象，是因为它已被整屏，`setBounds`
  被 1300010 拒绝）。

浮窗从哪来（任一即可）：① `LaunchHelper` 三级重试的最后一档原来传 `{}`，
`windowMode=FULLSCREEN` 丢失，本设备支持自由窗口（`windowModeSupportType=63`）
时可能以浮窗创建；② 系统在 show/恢复阶段给出浮窗，而代码没有触摸兜底。

第 99-101 轮审计的"已知残留风险 1"已经记录过"触摸模式换库后本会话不再有主
窗口，仅主窗口的启动期作业不会再跑"——当时只按"启动期语义、运行期无依赖"
记录；本轮证明整屏校正也在这批作业里，属于运行期依赖，必须修。

**修复（第 107 轮）**

- `forceFullscreenWindow()`：删除 `isMainAppWindow` 门，改为**形态门**——
  `pcModeEnabled` 直接返回（窗口形态，Round 102 的不变量）；非
  `tablet`/`phone` 返回（2in1 保持桌面窗口，H15 下 pcModeEnabled 可能为
  false，不能误强制）。触摸形态下所有 EntryAbility 窗口（主窗口、换库窗口、
  starter/chooser、panel）都校正为 display 矩形；已整屏仍幂等跳过。
- `LaunchHelper` 的第三档重试由 "bare"（空 `StartOptions`）改为
  **"windowMode-only"**：保留 `windowMode`，让第三次尝试仍以触摸全屏创建。
  被 WMS 拒绝的是 `processMode/startupVisibility`（Round 99 结论），
  `windowMode` 必须活过梯子。
- 文档：§2 启动行"仅主窗口"改为"该形态下所有窗口"；`isMainAppWindow`
  今后只允许用于进程级一次性副作用（启动权限、陈旧条目清理），不得用于
  形态判定。

**不变量（今后改动必须保持）**

1. 形态不变量（触摸整屏、窗口只钳制）按**形态**判定，不按"是否主窗口"判定；
2. `isMainAppWindow` = "启动 want 无 xcomponentId"，换库后为 false 是常态；
3. 启动重试梯子的每一档都必须保留 `windowMode`（形态信息不得在降级中丢失）；
4. 引擎的桌面 bounds 记忆只在窗口形态下允许落地；触摸形态下的记忆尺寸必须
   被整屏校正覆盖（引擎 `setBounds` 在整屏窗口上被 1300010 拒绝）。

### Round 111：触摸形态没有"最小化/最大化窗口"状态

**真机现象**：触摸模式冷启动约 2.5s 后窗口被最小化、应用退到后台，引擎随后
的 show 请求被 WMS 以 `16000067` 拒绝，应用停在后台直到日志结束；整份日志
没有任何输入事件（不是用户点最小化）。

**根因（以代码为准）**

- `AppWindowAdapter.minimize()` 无条件执行桌面语义的 `windowClass.minimize()`。
  触摸形态是"单窗口 = 整块 display"的形态，窗口没有"最小化"这一状态；引擎侧
  （桌面窗口状态恢复 / 自绘标题栏）一次 `win.minimize()` 就能把应用藏起来。
- `AppWindowAdapter.showWindow()` 只发 `showAbility()`，而本 WMS 固定回
  `16000067`（StartOptions quirk）。旧代码把 16000067 一律当"启动期无害
  no-op"，于是窗口在后台时**无法恢复**（日志 42.616 实证）。
- `maximize()` 在触摸形态对已是 display 的窗口执行桌面 maximize；WMS 回
  `device not supported` 但 Promise resolve，旧日志打 `Succeeded`，会污染
  Obsidian 的 `isMaximized` 记忆。

**修复（第 111 轮）**

- `minimize()`：触摸形态（严格读）直接忽略；PC 形态不变。
- `showWindow()`：`16000067` + 触摸形态时走 `bringWindowToFront()`——窗口
  `MINIMIZE` 先 `restore()` 再 `show()`，否则 `show()`；失败只 warn。
- `maximize()`：触摸形态直接忽略，不再执行桌面 maximize，也不再打假成功日志。

**不变量（今后改动必须保持）**

1. 触摸形态的窗口状态只能由形态动作（整屏校正 / 布局全屏）和系统（Home /
   返回 / 任务切换）改变；桌面窗口状态调用（`win.minimize()` /
   `win.maximize()`）**不得**改变它。
2. 前台恢复不得只依赖 `showAbility()`：本 WMS 对它的 `16000067` 是固定行为。
   触摸形态下仅当窗口状态为 `MINIMIZE` 时用 `window.restore()` + `window.show()`
   兜底（`restore()` 失败也要继续 `show()`）；窗口已在前台时不得再调
   `window.show()`（启动期会调三次 `showWindow`，冗余调用会带来额外的 WMS
   往返与焦点抖动）。
3. 形态判定复用 `isTouchFormFactorStrict()`：严格读（只有成功读到 `'false'`
   才算触摸），读失败保持旧行为——取消用户/引擎动作时，失败方向必须是
   "不改变"而不是"误取消"。

### Round 153：触摸整屏校正被 1300002 拒绝后的单发重试（"第一次不铺满"）

**真机现象**：触摸模式下"第一次"窗口不铺满——具体是 PC 模式切回触摸
（或从 PC 记忆矩形冷启动）时，窗口停在上次的浮窗尺寸（如
`578,219 1644x1233`），要等系统自己把窗口 maximize 才铺满。

**日志证据**（07:39:58 切换回触摸）：

```
58.815  update window_pcmode_switch_status, new status:false
58.838  pc mode handled: enabled=false, changed=true
58.843  layout fullscreen true applied for pcMode=false
58.844  force fullscreen (rect) failed: {"code":1300002}     ← 同步校正被拒
58.910  UpdateRect: [578 219 1644 1233] -> [0 0 2800 1840] reason:1
```

`1300002` = 窗口状态异常：`setWindowLayoutFullScreen(true)` 之后 layout/模式
过渡尚未落定，同步 `resize` 被 WMS 拒绝。之后的铺满来自 **WMS 自己**的
maximize（`reason:1`），不是代码保证的；WMS 不做时窗口就停在浮窗尺寸。
冷启动路径同理：boot sync 与 `loadContent` 重申都在窗口 show 之前，若都被
1300002 拒绝，没有任何延时补偿。

**根因（以代码为准）**：`forceFullscreenWindow()` 的失败分支只 `warn`，
没有任何重试；而触摸整屏校正的三个调用点（启动首同步、`loadContent` 重申、
模式切回）全部是**同步一次**；`windowStatusChange` 处理器只推 viewport/insets，
不再检查"触摸形态但窗口仍是浮窗"。

**修复（第 153 轮）**

- `forceFullscreenWindow()` 的 `catch`：错误码 `1300002` 时调用
  `scheduleFullscreenRetry()`——**单发** 350ms 后重试；重试前若已切回窗口
  形态则放弃；成功后清零重试预算。**只重试一次**，不堆叠、不成梯子。
- `windowStatusChange` 处理器：`!pcModeEnabled` 且状态为
  `FLOATING`/`MAXIMIZE` 时再调一次 `forceFullscreenWindow()`（幂等，已整屏
  立即返回），覆盖"延时重试也失败但窗口落定为浮窗"的情况。
- 定时器生命周期：窗口舞台重建时清零预算并清除挂起的定时器；
  `onWindowStageDestroy` 一并清除（不得对已销毁窗口执行 resize）。
- 规格：§3 的"唯一允许的延时动作"更新为"对账推 + 触摸整屏校正的单发重试"。

**不变量（今后改动必须保持）**

1. 触摸形态下窗口落定为非全屏（FLOATING/MAXIMIZE）时必须重新校正；
2. 整屏校正的延时补偿只允许**单发、只针对 1300002、只重试一次**，不得演化
   成定时梯子（第 87/88 轮的教训）；
3. 重试必须自查形态（切回 PC 模式后放弃）与窗口存活（销毁时清除定时器）。

### Round 157：装饰/标题条是"形态"属性；caption API 每次状态只调一次

**真机证据**（同一份 07:39:31–07:40:03 HiLog，窗口 1493）

- 触摸→窗口模式→触摸的一次往返中，`pushSafeAreaInsets()` 被调用 10 次
  （每次几何/inset/status 事件一次）。旧代码在 PC 模式下**每次**都重新下发
  标题条相关 API：`SetWindowTitleMoveEnabled: enable:1` 12 次、
  `OnSetWindowTitleButtonVisible` 17 次、Ace 侧 `HideWindowTitleButton` 12 次
  （47.237–47.248、49.675–49.689、50.619–50.634 三串风暴）。
- 切回触摸的过渡期窗口还是浮窗 `1644x1233`，旧代码用**几何**判断"要 caption"，
  于是连着 4 次调用本设备不支持的系统标题条 API：
  `show system caption failed: {"code":801}` ×4、
  `SetWindowTitleMoveEnabled: The device is not supported` ×4
  （58.828–58.866），并且仍把 `decor='system'` 写进 `ohsidian-mode.json`。
  引擎据此隐藏自绘 `.titlebar`，而系统标题条又弹不出来 → 过渡期（约 100ms，
  若整屏校正失败则持续）**窗口没有任何标题条/拖拽面**。
- `setWindowLimits` 在触摸形态下被重复请求同一组值（36.951 与 59.646 都是
  450×282），WMS 两次都回 "could not update new size"；唯一生效的是窗口模式
  那次 383×311@1.9125。
- `SetLayoutFullScreenByApiVersion status 1` 每次进触摸下发两次
  （32.063 + 32.132 冷启动；58.737 系统 + 58.843 我们）。

**修复（第 157 轮）**

- `pushSafeAreaInsets()`：`decor` 由**形态**决定——触摸形态恒 `none`，且不调用
  任何系统标题条 API；只有窗口模式才做"是否整屏（captionless）"的几何判断。
- 新增 `ensureSystemCaption()`：caption（decor + 标题按钮 + 拖拽）每个 caption
  状态只应用到一次（`captionApplied` 闩锁）；调用失败返回 false，调用方把
  `decor` 回退为 `none`，让引擎保留自绘标题条作为拖拽面。离开 caption 状态
  （回触摸）时复位闩锁与 `decorVisibleLast`。
- `applyLayoutFullscreenForMode()`：值闩锁 `layoutFullscreenApplied`（只在
  `.then` 成功后才记录），同值重复调用直接返回；窗口舞台重建时复位。
- `AppWindowAdapter.setWindowLimits()`：触摸形态下与上次完全相同的 limits
  直接跳过（窗口模式仍全量转发，重建窗口需要重新下发）。

**不变量（今后改动必须保持）**

1. decor/caption 是**形态属性**：触摸形态恒无系统标题条，不得因"窗口暂时
   不是整屏"而调用 caption API；窗口模式才看几何。
2. 系统标题条相关 API（decor/标题按钮/拖拽）每次 caption 状态最多调一次；
   pushSafeAreaInsets 只负责写 insets/decor 字段。
3. caption 调用失败时 `decor` 必须回退 `none`（宁可用引擎自绘标题条，也不能
   出现"系统标题条没有、自绘标题条被隐藏"的无标题条窗口）。
4. `setWindowLayoutFullScreen` 同值不重复下发，且只有成功后才闩锁。

## 7. 2026-11-17 移交包（线 A：窗口/布局）落地记录（第 215 轮）

> 输入：外部审计移交包 8 份报告（审计基线 `e528275`），本轮对当前 HEAD 复核锚点后
> 落地低风险项、显式延后需要真机回归的结构性项。线 B（pandoc/鸿蒙能力）
> 的落地见 `docs/CHANGES-2026-11.md` 第 215 轮与 `docs/PLATFORM-ADAPTATION.md` A6。

### 7.1 已落地

| 编号 | 内容 | 位置 |
| --- | --- | --- |
| WM-3（=Bug1 R2 / 规格 D1） | 2in1 发布值常量化 | `WebAbility.writeTouchModeFile()`（见 7.2） |
| WM-2（=G-1 入口 4 / DB-1） | `setFullScreen` / `setSimpleFullScreen` 形态守卫 | `AppWindowAdapter`（见 7.3） |
| WM-5（=G-4） | 官方五枚举全覆盖 | `WebAbility` 状态监听器（见 7.4） |
| WM-10（=DB-3） | 4 处"引擎不实现 `-webkit-app-region`"的过时注释更正 | 本节正文 + 两处 .ets |

### 7.2 已落地：2in1 发布值常量化（WM-3 = Bug1 R2 = 规格 D1）

`windowStatusChange` 的 `MAXIMIZE`/`FULL_SCREEN` 分支原来调用
`writeTouchModeFile(this.pcModeEnabled)`，而 `writeTouchModeFile` 对
`phone/tablet/2in1` 一视同仁。**报障设备是鸿蒙电脑，其 `deviceInfo.deviceType`
就是 `'2in1'`**（既不是「平板 + 键盘」专属形态，也不是「平板 PC 关 + 自由多窗」
场景）；而 `window_pcmode_switch_status` 在 2in1 上不保证存在（H15 因此跳过启动
读取，读出来恒 `'false'`），于是**第一次最大化**就把 `systemMode` 发布成 `touch`
—— 启动路径又根本不写（缺键 = desktop），这条不对称正是「最大化 → 整页重载 →
移动布局」的确定性成因。

**改动**（两处）：

1. `2in1` 从该共享分支里拆出，发布值为**档案常量 `desktop`**（规格 §6.2 的
   `profile == P-2IN1 → desktop`）。启动路径（`deviceType === 'tablet'` 才读键）
   不动，H15 的警告继续成立；渲染层 `override`（desktop/touch）仍然生效，所以
   「2in1 上强制用移动布局」这个用户意图没有被拿走。
2. **启动自愈**：`onWindowStageCreate` 里 2in1 在内容加载前按常量回写一次。旧版本
   已经写过 `systemMode='touch'` 的机器，`resolveWant` 启动时仍会读到 `touch` ——
   只改发布点的话用户升级后**看不到修复效果**，要等下一次最大化/恢复事件才被纠正。
   回写在值已是 `desktop` 时只做一次小读就返回，不产生写盘。

### 7.3 已落地：`setFullScreen` 形态守卫（WM-2 / G-1 入口 4）

`setFullScreen` / `setSimpleFullScreen`（F11、View 菜单、插件）原先**完全没有**
形态守卫，与 maximize/minimize/setBounds 的守卫不对称：触摸形态下窗口已经是
整屏，`maximize(ENTER_IMMERSIVE)` 只会再造一次 `MAXIMIZE/FULL_SCREEN` 事件，
让发布链路去猜（Bug1 那类"事件→模式文件→重载"）。

**判据**（`touchWindowAlreadyDisplay()`）：仅当 **形态是触摸** 且**实时状态是
`FULL_SCREEN`/`MAXIMIZE`** 时才忽略。两点刻意的选择：

1. 不只看形态——平板 PC 关下的真实自由窗（`FLOATING`）仍允许进沉浸，
   否则等于把规格 §6.4 的"其余 → S5"也一起砍掉；
2. 状态读失败时**保持原行为**（继承审计 P2-2：失败方向不得改变现状）。

**退出方向（第 216 轮补）**：守卫最初对 `true`/`false` 一视同仁，于是
"平板 PC 关 + 自由窗 → F11 进沉浸"之后**退不出来**（退出调用被同一个守卫
吞掉）。现在按窗口 id 记录"由本桥进入的沉浸"（`bridgeImmersiveId`）：进入
方向照旧守卫，退出方向放行自己开的那一次；不是本桥开的触摸 S1 窗口仍然不可
退出。`AppWindow.UnMaximize` 的直接 binding **不加盲守卫**——它是 S5→S2 的
正常退出通道，这类"触摸窗不得变浮窗"的保护仍未全覆盖（记入 §7.7 待办）。

### 7.4 已落地：五枚举覆盖（WM-5 / G-4）

监听器原来只认 `FLOATING` / `MAXIMIZE` / `FULL_SCREEN` 三值：

- `SPLIT_SCREEN` 现在按自由窗族发布，**常量 `true`**（与 `FLOATING` 分支同一
  语义：分屏就是自由窗形态）。**手机除外**：手机上分屏仍是移动布局。第 216 轮
  修正了两处：① 第 215 轮把该分支写进了 `if (MAXIMIZE||FULL_SCREEN||FLOATING)`
  **内层**，永远不可达（等价于没做）；② 发布值改常量后不再依赖
  `freeWindowForm()` 的二次实时读——那次读若抛错会把平板分屏误发布成 `touch`。
- `MINIMIZE` 与 enum 之外的值：显式不发布。最小化是可见性变化不是形态变化
  （恢复事件会按返回形状发布）；未知值继承"不改变"方向。

### 7.5 延后：WM-1（S4 最大化）——"实时读形态"其实是自愈职责

规格 D4 要求平板 PC 关 + 自由多窗下把 S4（最大化）发布成 desktop。**本轮不落**，
原因是实现细节：`writeTouchModeFile` 里 `pcModeEnabled || freeWindowForm()` 的
"实时读形态"同时承担了一次**自愈**——平板关闭自由多窗回到整屏时，只有靠
"此刻状态不是 FLOATING"才能把发布值翻回 `touch`；若仅把 MAXIMIZE 改成 desktop
而不引入**转移起点**状态（规格第 2 层状态机 + 不变量 I2），就会出现
"关掉自由多窗后仍停在移动布局"的回退，且比现状更难排查。

落地条件：按规格 §十二 步 2 整体落（发布函数 + 转移表 + 守卫表），验收锚点 =
Bug1 四入口全部不再产生 `systemMode=touch` 日志 + V1-V15 核心行，**需真机**。

### 7.6 延后：装饰子机与辅助窗口线（WM-9/11/12/13/14）

按钮可见性四个决策写点、`SetMovable` 收编（I-D8）、浮窗/弹窗/子窗三条辅助线
（I-D7/I-D9）属规格 §十二 步 3 的结构性收敛，验收矩阵 B1-B12 全在真机；
单独落风险大于收益，等按钮报告 §5.6 的 3a→3d 顺序一次做完。


### 7.7 第 216 轮收尾（三处守卫 + 一处死代码）

| 项 | 内容 | 备注 |
| --- | --- | --- |
| WM-2 回归 | 守卫曾双向生效 → 平板自由窗 F11 进沉浸后退不出；改为 `bridgeImmersiveId` 记录 | 见 §7.3 退出方向 |
| WM-5 死代码 | `SPLIT_SCREEN` 分支挪出外层三值白名单，发布常量 `true` | 见 §7.4 |
| 16000067 兜底 | `showWindow` 的 MINIMIZE 兜底改为**形态无关**（原来被 `isTouchFormFactorStrict()` 门住，桌面窗口最小化后无人恢复） | 规格 §十 怪癖表要求"P-全部"；启动期冗余仍由 MINIMIZE 白名单排除 |
| `restore()` 守卫 | 触摸形态 + 非最小化 → 忽略（否则把触摸窗还原成浮窗）；`bringWindowToFront` 内部直接调 `windowClass.restore()`，不受影响 | DB-6 / Round 111 不变式 1 |
| I7 裸读 | `maximize()` 的幂等读与 `getWindowStatus` 桥补 try，读失败按"未最大化 / UNDEFINED"（不改变方向） | 同文件其他消费点早有 try |

**2in1 的可见副作用（正确方向，写 release note 时说明）**：桌面布局恢复后，
根返回不再退出应用（`BackPressBridge` 的 touch 分支不再命中）、切换仓库不再
关闭兄弟窗口（`touch-mode.js` 的 touch 分支不再触发）。这两条都是"2in1 本来就
该是桌面语义"的回归修复，对既有 2in1 用户是行为变化。

**仍未闭环**：`AppWindow.Restore` / `AppWindow.UnMaximize` 的直接 binding 仍可能
把触摸窗变成浮窗（第 215/216 轮只守了 `setFullScreen*` 与 `restore()`）；
`phone` 的 `FLOATING` 仍会发布 desktop（手机小窗是否真以上报 FLOATING 待取证）。
## 8. 状态机实现（第 218 轮，已落地）

> 规格出处：移交包《OHSidian-跨设备窗口与布局状态机规格》。本节记录**实现事实**与
> 与规格的差异，改动状态机前先读 §8.3 的差异清单。
> **手机不在实现范围内**：`module.json5` 的 `deviceTypes` 只有 `2in1`、`tablet`，
> 手机装不上，规格里的 P-PHONE 整列作废（代码里映射为 P-OTHER → 恒 desktop）。

### 8.1 模块与分层

`web_engine/src/main/ets/common/WindowShapeMachine.ets`（纯逻辑，零 WMS 调用）：

| 层 | 实现 | 说明 |
| --- | --- | --- |
| 第 1 层 DeviceProfile | `LayoutProfile { TABLET, PC2IN1, OTHER }` | 构造时按 `deviceInfo.deviceType` 锁定一次，`2in1` → PC2IN1、`tablet` → TABLET，其余 OTHER |
| 第 2 层 WindowShape | `WindowShape` 8 态 + `onStatus()` | 只消费事件值 + 当前形状（转移起点语义，I2），**不读** `getWindowStatus()` |
| 第 3 层 发布 | `PublishMode { KEEP, DESKTOP, TOUCH }` | `WebAbility.publishSystemMode()` 是 `systemMode` 的唯一写者（I4） |
| E9 守卫表 | `allowMaximize/allowEnterImmersive/allowExitImmersive/allowMinimize/allowRestore` | `AppWindowAdapter` 的 5 个窗口命令桥改为问它；`setBounds` 保留实时 `isTouchFullscreen()` 判据（多窗下更安全，审计 F-10） |

### 8.2 已接线的调用点

| 位置 | 之前 | 现在 |
| --- | --- | --- |
| `onWindowStageCreate` | 只做设备诊断 | `bind(主窗 machine)` + `seedStatus(实时状态)`（S0→S1/S2，不发布）+ 日志 `window shape machine: …` |
| `windowStatusChange` | 事件里直接 `writeTouchModeFile(实时判据)`（Bug1 根因） | `onStatus(event)` → 形状迁移日志 → `applyShapePublish(result.publish)`（KEEP 不写盘，I3/I7） |
| Round 153 自愈边 | `!inWindowForm() && (FLOATING\|\|MAXIMIZE)` 现读判据 | `result.correctTouchFullscreen`（形状条件，不现读） |
| PC 开关观察者 / 启动读 | `writeTouchModeFile(pcMode)` 内含设备分支 | `setPcMode(on)` → 机器给发布值；2in1 常量、H15、BUG-003 全在机器里 |
| 多窗仲裁（I5） | 每个窗口都写 mode 文件（G-3 竞争） | **焦点窗发布**（`WINDOW_ACTIVE` 设 `focusedInstance` 并重新发布它自己的形状）；无焦点信息时主窗发布；无主窗存活时才轮到子窗（`shouldPublishLayout()`） |
| `maximize/minimize/restore/setFullScreen*` | 各自 `isTouchFormFactorStrict()` + 实时状态 | 问机器；**未绑定时回落到原判据**（启动早期调用行为不变） |

### 8.3 与规格的差异（如实记录）

1. **phone 整列不实现**（见上）；代码里 `deviceType === 'phone'` 的旧分支保留原样不再维护。
2. **override（I8）仍在渲染层**：`writeSystemMode` 照写，渲染层 `resolveWant` 以 override 优先，语义与改造前一致。
3. **几何 / insets（横切 B）/ 装饰（横切 A）未迁移**：`pushSafeAreaInsets`、`ensureSystemCaption`、`applyLayoutFullscreenForMode`、`forceFullscreenWindow` 仍用 `inWindowForm()/freeWindowForm()`（其中 `freeWindowForm()` 仍读实时状态）。它们**不参与发布判定**（I1 成立），迁移留到步 3。
   - 第 219 轮（NF-017，报告 T2-2）只做了**噪声治理与能力缓存**：`WindowDecorCapability` 按调用 kind
     缓存 801（首条 info，重复降 debug，**不跳过调用**），启动装饰块的标题条族只在窗口形态
     `captionForm()`（`inWindowForm() || 2in1`——2in1 上 `inWindowForm()` 恒 false，只按它会漏发）
     时调用。装饰/insets **仍未**由形状机驱动；不要把"设备不支持 801"当成"状态判定错误"。
4. **SPLIT 只发布**：分屏的 rect/inset 刷新交给 `windowRectChange/windowSizeChange`，不重跑自由窗几何阶梯（避免与 Round 87/92/153 打架）。
5. **焦点仲裁已实现**：`windowEvent` 的 `WINDOW_ACTIVE/INACTIVE` 已有（Round 99 的 `publishFocusedWindow` 就用它），因此规格 §5.3 的"焦点窗形状优先"直接落地——切到哪个窗口就按那个窗口的形状重新发布，后台窗口不再写文件。剩余差异只有横切 A/B（装饰/insets）的迁移。

### 8.4 as-built 转移表（tablet；2in1 除发布恒 desktop 外同表）

| 当前 | 事件 | 新形状 | 发布 | 备注 |
| --- | --- | --- | --- | --- |
| STARTING | FULL_SCREEN | TOUCH_FULL | touch | 启动 seed |
| STARTING | FLOATING | FREE_FLOAT | desktop | tablet 电脑模式 / 2in1 启动 |
| TOUCH_FULL | MAXIMIZE | **TOUCH_FULL**（不变） | touch（去重不写） | 触摸态失守 → `correctTouchFullscreen` 自愈 |
| TOUCH_FULL | FLOATING | **TOUCH_FULL**（不变） | touch | 同上（Round 153 语义扩展到 FLOATING） |
| FREE_FLOAT/SPLIT | MAXIMIZE | MAXIMIZED | **desktop** | **Bug1 的根修复**（WM-1，平板自由窗最大化不再切移动布局） |
| FREE_FLOAT/SPLIT/MAXIMIZED | FULL_SCREEN | FULLSCREEN | desktop | 沉浸属自由窗族（D5） |
| FULLSCREEN | FULL_SCREEN | FULLSCREEN | desktop | 幂等 |
| 任意 | MINIMIZE | MINIMIZED | **KEEP** | 可见性变化，恢复事件按返回形状发布 |
| 任意 | 未知值 | 不变 | KEEP | I7 |
| − | PC 开 | 形状不变 | **desktop 常量** | 平板电脑模式 |
| − | 2in1 任意 | 形状照常 | **desktop 常量** | I11/D1，与启动自愈对称 |

### 8.5 取证锚点（真机验收用）

- 形状迁移：`window shape <旧> -> <新> (<原因>), profile=…, pcMode=…, shape=…`
- 发布：`touch mode file updated: systemMode=…, override=…, profile=…, pcMode=…, shape=…`
- 守卫拒绝：`maximize ignored (…)` / `minimize ignored (…)` / `restore ignored: …` /
  `setFullScreen(true|false) ignored: …`
- 焦点仲裁：`focused window: <xcomponentId>` 之后应看到一次按该窗口形状的发布日志（或 `systemMode` 未变时的早退）
- 启动：`window shape machine: profile=…, pcMode=false, shape=…`
- decor 能力（NF-017）：`decor API answered 801 (device does not support it): <kind> - repeats at debug level`
  （每 kind 一次；触屏形态启动另有 debug 行 `caption decor calls skipped: touch form factor 801=[…]`）。

验收矩阵仍以规格 §十三 V1-V15 + 按钮报告 B1-B12 为准；本轮新增的重点三条：
① 平板 PC 关 + 自由多窗最大化 → **无 reload**、仍桌面布局（V4）；
② 触摸态被 WMS 铺满（reason:1）→ 只有 `correctTouchFullscreen` 自愈加一次日志、无发布（V5）；
③ 2in1 上最大化/恢复/沉浸三种操作 → 发布值恒 desktop、无 reload（V1/V2）。
