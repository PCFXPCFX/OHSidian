# 窗口行为表

> 本文只描述当前代码的行为。文档与代码冲突时，以代码为准。
> 修改窗口逻辑前先改本表，再改代码。引用使用函数名，不绑定行号（行号随提交漂移）。
> 设计规格与决策表见 [WINDOW-STATE-MACHINE-v2](WINDOW-STATE-MACHINE-v2.md)（规格 v2.0）。

## 1. 输入信号

窗口形态由四路信号决定，全部汇入 `ohsidianApplyWindowMode`。

| 信号 | 来源 | 代码位置 |
|---|---|---|
| `windowStatusChange` | 系统窗口状态（FULL_SCREEN/MAXIMIZE/FLOATING/SPLIT/MINIMIZE） | `ohsidianApplyWindowMode` |
| `freeWindowModeChange` | 自由多窗进入/离开事件，API 22 起 | 事件回调登记于 `WebAbility.ets` 窗口创建段 |
| `isInFreeWindowMode()` | 自由多窗当前状态；窗口最大化时仍为 true | `ohsidianQueryFreeWindowMode` |
| `densityPixels` | 显示密度；自由多窗内降档，离开后恢复 | `ohsidianDensityPixels` |

事件可能缺失，因此三种来源互相兜底：

1. `isInFreeWindowMode()` 返回 `undefined` 时，用密度判断。
2. 密度低于启动密度的 90%，或等于最近一次在自由多窗内记住的档位（差 < 0.02）时，视为自由多窗。
3. 轮询每 1 秒采样一次；形态切换后 2 秒内提速到 250 毫秒。

## 2. 形态判定

`ohsidianSettleWindowForm` 维护已稳定形态。

| 场景 | 判定 | 生效时机 |
|---|---|---|
| 电脑模式（`window_pcmode_switch_status` 为 `true`） | 窗口模式 | 立即 |
| 2in1 设备 | 窗口模式 | 立即 |
| `isInFreeWindowMode()` 为 `true` | 窗口模式 | 立即 |
| 普通平板（非 PC、非自由多窗）收到 FLOATING、SPLIT_SCREEN、MAXIMIZE 或 FULL_SCREEN | **仍是触摸呈现**；FLOATING/SPLIT 记录真实摆放，只改变窗口矩形与视口，不切桌面形态 | 立即 |
| 刚关闭电脑模式（3 秒内）收到 FULL_SCREEN 驱逐事件，且不在自由多窗 | 触摸全屏；事件时立即整屏校正 | 立即（不等 200 毫秒迟滞） |
| 以上都不满足 | 触摸模式 | 延迟 200 毫秒 |

离开窗口模式的延迟用来吸收过渡期多步翻转。进入窗口模式不延迟。

关闭电脑模式（PC 模式）时，WMS 可能把 FLOATING 小窗驱逐成 FULL_SCREEN。该驱逐事件
若落在离开窗口形态的 200 毫秒迟滞内，`ohsidianApplyWindowMode` 走 clamp（对
FULL_SCREEN 是 no-op）。因此 `WebAbility` 在 PC 模式关闭后的 3 秒 recency 内，对非自由多窗的
FULL_SCREEN 驱逐事件立即调用 `ohsidianForceFullscreenWindow`；若驱逐事件先于 pcmode
观察者到达，观察者用最后喂入的 FULL_SCREEN 状态重喂形状机并用该状态补校正。

**形态与物理摆放分离（I6）**：普通平板、非 PC、非自由多窗时，`WindowShape` 仍可记录
`FREE_FLOAT`/`SPLIT`/`MAXIMIZED` 等真实系统摆放，但 `publishValue()` 始终发布 `TOUCH`：
不会启动桌面布局、系统标题栏或桌面侧栏。FLOATING 使用实际 `drawableRect` 作触摸
视口，`layoutFullscreen=false`，几何走钳制而不是强制整屏。触摸 SPLIT 同样保持
`layoutFullscreen=false`：按华为官方语义，ArkUI 已自动把组件放进状态栏/导航条避让后的
安全区，因此引擎视口取 `windowRect` 扣除 `getWindowAvoidArea` 顶部、底部避让后的
实际 XComponent 区域（2026-12-31 本机为 72px 顶条 + 63px 手势区，高度 1705px），
不在浏览器内重复发布顶部或底部 padding；FLOATING 仍按屏幕交集发布真实顶部安全区、
按底部三源/出屏量发布底部安全区；
2026-12-31 的日志实证修正：顶部避让 = 屏幕锚定状态栏与视口**屏幕顶边**的交集（浮窗在
状态栏下方时正确值为 0），底部再并入 `drawableRect` 雕刻量与视口底边出屏量；rev255 的
浮窗视口钳制已撤除（窗口化摆放的引擎不采纳推送，且会污染闭环校准），改由 insets +
FLOATING 入场归位处理。BKY-W10 类拖拽点式横条设备在分屏 tab 行上方可能出现一条系统
色带，这是安全区语义的外观代价，不再按单机常量隐藏。
从 `FREE_FLOAT`/`SPLIT` 最大化，以及收到 `FULL_SCREEN`，都落回 `TOUCH_FULL` 并恢复
整屏交互；PC 模式、2in1、自由多窗的桌面呈现规则不变。

窗口形态下，形状机的启动种子与状态转移按窗口形状落态
（`FREE_FLOAT`/`SPLIT`/`MAXIMIZED`/`FULLSCREEN`）。形状机的 E9 `allow*` 五守卫目前
没有调用者；真实窗口命令守卫在 `AppWindowAdapter.isTouchRegime()`，2in1/PC/自由窗
在基线已放行。F11 走既有 `AppWindowAdapter` 路径；窗口几何记忆不依赖形状机：

- **保存**：Obsidian 主进程在 `<userData>/<vaultId>.json` 写
  `x/y/width/height/isMaximized`；主进程补丁在窗口 resize/move 后 250ms 也写一次，
  因此任务管理器划掉 / `aa force-stop`（不触发 `BrowserWindow close`）也能保留最后位置。
- **恢复**：从桌面图标冷启动时，系统先创建 ability 窗口，引擎随后才创建 BrowserWindow；
  引擎的 BrowserWindow 构造参数不会移动这个既有窗口（hilog 锚点：
  `Create Electron BrowserWindow for external instance`）。`WebAbility` 在 `loadContent`
  前捕获活动仓库状态与上一会话的精确矩形，在 `loadContent` 后约 500ms 只对主窗、
  窗口形态、`FLOATING/SPLIT` 恢复；触摸整屏、`MAXIMIZE`/`FULL_SCREEN` 不移动。
- **精度**：引擎保存的 DIP 对 x/y 向下取整、对 w/h 向上取整，直接回放会每次漂移 1–2 DIP。
  恢复优先使用启动前 `ohsidian-mode.json` 的 `windows[browser1]` 精确矩形（强杀后仍有），
  或主窗优雅关闭时写入的顶层 `lastPrimaryWindow`（`windows[id]` 已被销毁逻辑删除）；
  只有与 `<vaultId>.json` 偏差 ≤6 DIP 时才采用，避免跨仓库误用。
- 触摸形态仍由 `ohsidianRepairTouchWindowState` 把状态文件校成全屏 DIP，不参与上述恢复。

## 3. 状态与归属

| 状态 | 标题栏归属 | 系统栏 | 布局全屏 | 应用是否调用窗口装饰接口 |
|---|---|---|---|---|
| 触摸全屏（FULL_SCREEN，触摸形态） | 无 | 按「隐藏系统状态栏」偏好 | 是 | 是（仅隐藏） |
| FLOATING / SPLIT_SCREEN | 系统标题栏 | 显示 | 否 | 是 |
| MAXIMIZE | 系统 | 显示 | 否 | **否** |
| FULL_SCREEN（窗口形态） | 系统 | 隐藏 | 是 | 是（仅隐藏） |
| MINIMIZE | 保持 | 保持 | 保持 | 否 |

规则说明：

1. MAXIMIZE 的标题栏与三键由系统窗口管理服务（WMS）负责。应用调用
   `setWindowDecorVisible` 或 `setWindowTitleButtonVisible` 会返回 801。
   调用失败后若隐藏三键，窗口会失去还原按钮。
2. 自由窗需要系统标题栏提供拖动面与最大化按钮。用户选择「隐藏」边框样式时，
   应用仍显示系统标题栏，并让渲染层隐藏自绘标题栏。
3. 系统标题栏不可用的设备，主进程把 `frame` 询问降级为 `hidden`，
   由 Obsidian 自绘标题栏。

## 4. 单一入口

`ohsidianApplyWindowMode` 是唯一执行入口。它按顺序完成：

1. 采样密度与可用区。
2. 稳定形态。
3. 布局全屏（`setWindowLayoutFullScreen`）。
4. 标题栏策略（`ohsidianApplyCaption`）。
5. 状态栏配色与显隐（`ohsidianApplySystemBarProperties`、`ohsidianApplySystemBars`）。
6. 矩形纠正：窗口形态走工作区钳制；普通平板触摸 FLOATING 仅由入场归位处理，SPLIT
   由 WMS 管理、不调用工作区移动，其余触摸形态强制整屏。
7. 发布模式文件。
8. 推送视口。

两个外部写入者只更新输入，不直接写窗口装饰：

| 写入者 | 行为 |
|---|---|
| `AppWindowAdapter.setUseNativeFrame` | **只提交请求**（`WindowShapeMachine.requestUseNativeFrame`），不写任何 WMS 装饰；主窗路径的唯一策略执行者 `ohsidianApplyCaption` 在下一轮询按 M2 决策表执行（规格 v2.0 F10/D-2，装饰纪元握手已退役）。Round-21 限定：`SubWindowAdapter`/`SystemFloatingWindowAdapter` 与 2in1/PC 标题按钮桥仍写各自窗口的 decor/按钮，不在「主入口唯一」范围内 |
| `WebAbility.updateAvoidAreaStatus` | 只设置布局全屏，随后调用统一的状态栏逻辑 |

引擎桥不再是写入者（规格 v2.0 F10）：`setUseNativeFrame` 只递增 `requestUseNativeFrame` 的
请求纪元，主入口在下一个轮询周期清空标题栏闩锁并按 M2 决策表重新断言。旧 R-04/R-05 的
「双谓词镜像 + 装饰纪元」过渡协议已退役，主窗路径的边框/标题栏策略写入只剩主入口一处。
请求是**进程级**重断言触发：任何窗口的请求都会让所有 WebAbility 重新 apply；请求负载
（window/useNativeFrame）目前只进日志；apply 失败不会重试（Round-21 列为残留，见归档 §52）。

## 5. 矩形纠正

| 形态 | 函数 | 行为 |
|---|---|---|
| 窗口形态（PC、自由多窗、2in1） | `ohsidianClampWindowToWorkArea` | 只处理窗口形态的 FLOATING/SPLIT、主显示器（尺寸取主显示区）；越界时平移回显示区并保留用户尺寸；任何窗口大于显示区时缩到显示区（含 browser2+）。8 像素内偏差不纠正；只在窗口状态/模式应用时触发（拖动中不抢窗口）。普通平板触摸 FLOATING/SPLIT 不走这里（见 §12.7） |
| 普通平板触摸 FLOATING（仅摆放进入时） | `ohsidianMoveFloatingOnScreen` | 恢复态窗口超出屏幕 >24px 时平移回显示区（保留尺寸，不缩放）；只由摆放进入 FLOATING 触发，每舞台最多 2 次，失败只记日志。拖动期间的几何事件不调用它，用户可主动把窗口停在屏边 |
| 其余触摸形态 | `ohsidianForceFullscreenWindow` | 矩形与显示区近似相等且位于原点时跳过；否则缩放为显示区并移到原点 |

失败重试上限一次。错误码 1300002 表示系统仍在过渡，此时等待 350 毫秒再试一次。

## 6. 视口口径

`ohsidianComputeViewportBound`。

| 形态 | 基准 |
|---|---|
| 触摸形态 | 整个窗口矩形 |
| 窗口形态 | 可绘制区（`drawableRect`），含标题栏偏移 |

推送走 `ohsidianPushWindowSize`。150 毫秒内相同值合并，
强制推送时跳过合并。

校准系数只属于它学到的那个矩形：窗口矩形变化超过 8 像素，或离开窗口形态的
200 毫秒迟滞计时器尚未到点时，推送**不带**校准系数（否则会把自由窗的 1.175
系数用到刚恢复的整屏窗口上，真机表现为内容超出窗口约 18%）。

## 7. 发布口径

| 文件 | 写入方 | 字段 |
|---|---|---|
| `ohsidian-mode.json` | **ArkTS 单写**：共享字段仅主窗口写（`browser1`；`windowCount` 是真实浏览器窗口数，不含嵌入/弹窗代理，窗口关闭时重算）；每个窗口只写自己的 `windows[id]` 条目；`keyboard` 由触发 IME 的窗口写；`BackPressBridge` 只写 `backPress`（同一进程 UI 线程） | 共享：`systemMode`、`insets`、`colorScheme`、`fontScale`、`windowDecor`、`windowCount`、`sandbox*`、`lastPrimaryWindow`（主窗优雅关闭前保存的精确 DIP 矩形，跨启动保留）；逐窗口：`l/t/w/h`、`insetsTop/Bottom`、`decor`、`keyboard`、`systemMode`、`xcomponentId` |
| `ohsidian-renderer.json` | 渲染层写（2026-12-19 起；ArkTS 只读） | `override`、`fontScaleOverride`、`systemFontOverride`、`backAck`；首次写入时从旧 mode 文件迁移。损坏/数组内容先移存为 `ohsidian-renderer.json.corrupt-<time>-<rand>` 再重建，普通写入仍用私有临时名 + JSON 回读 + rename |
| `ohsidian-viewport.json` | 各窗口渲染层共同写（共享文件） | `w`、`h`、`dpr`、`ts`、`padTop/padLeft`、`hdrY/hdrH`、`tbY/tbH`、`mobile`、`insetTop`；命中自身推送信号时另带 `pushId`、`pushNonce`、`pushSeq`、`pushKey` |
| `ohsidian-ui-prefs.json` | 渲染层写偏好，ArkTS 补写 `systemCaptionAvailable` | 边框样式、按钮偏好、隐藏状态栏 |
| `ohsidian-push-<id>.json` | ArkTS 单写（每窗口一个文件） | 最近一次视口推送的 `id`/`nonce`/`seq`/`key`/`ts`；`nonce` 每舞台生成。渲染层回显 `pushId`/`pushNonce`/`pushSeq` 用于校准因果门（规格 v2.0 D-6 / Round-21）。舞台预加载与销毁时删除自身文件；主窗每进程首次 pre-load 清扫残留（含 `.tmp`，B-06） |

**已知竞态（Round-21 更正 B-01）**：

- **ArkTS↔ArkTS 不存在交错**：所有 ArkTS 写者都在同一 UI 线程同步执行
  （`ohsidianPublishSystemMode` 内无 await；`BackPressBridge` 注释同述；归档 round-31 同一结论）。
  rev245 的 B-01「非主窗写入前再读共享字段」基于不可达前提，已撤销；它还会把本 pass 刚清掉的
  `focusedWindow` 复活（自审 P2）。
- **渲染层不再改写 ArkTS 的 mode 文件（2026-12-19 WIN-02）**：渲染层字段拆到
  `ohsidian-renderer.json`，`patchModeFile` 只写这个 sidecar；每次写入使用私有临时名
  （pid/时间/随机数）、读回校验 JSON 后原子 rename，失败不回退为直接截断覆盖。旧 mode 文件里
  的渲染层字段在首次写入时迁移；`BackPressBridge` 用 sidecar 的 `override`/`backAck`（sidecar
  缺失时才回退旧 mode 字段）。损坏或数组 JSON 不会被当作有效 state；先移存为
  `ohsidian-renderer.json.corrupt-<time>-<rand>` 再重建。**残留**：多个渲染层进程仍可能对同一 sidecar 的
  `override`/`fontScaleOverride`/`backAck` 做读改写，但 ArkTS 的 geometry/insets/keyboard/
  focusedWindow 已不在该文件中，不会再被渲染层快照回滚。
- **死条目（真机 2026-12-14）**：rev245 及之前 `windows[id]` 从不在关闭时删除；设备上 1 个活窗
  （WMS 仅 `obsidian0`）却有 `browser1/browser4/browser6` 三条，旧 `probe`/`dbg*` 字段自
  2026-10-18 残留。Round-21：关闭/舞台销毁删自身条目与 `focusedWindow`；主窗每进程首次
  pre-load 清理死条目与旧调试字段；身份解析不再信任无法确认属于本窗的条目。
- **坏文件不覆写（Round-21b）**：mode 文件存在但不可解析时，`ohsidianPublishSystemMode` 先尝试
  移存为 `ohsidian-mode.json.corrupt`（失败则跳过本次发布，不覆盖），随后重建新文件；
  `ohsidianReadJsonFile` 的读改写调用方中止写入；`BackPressBridge` 继续拒写不可读文件；
  `ohsidianRecordCaptionCapability` 与 renderer `ohsidianWriteUiPrefs`（`__ohsidianUiPrefsCorrupt`）
  拒绝从 `{}` 覆写损坏的 ui-prefs（内存里的 capability/latch 仍更新，落盘待文件修复/重启）；
  `pandoc-wasm` 的 mode 读取补 BOM 容忍。
- **清扫与活窗（Round-21b）**：`ohsidianSweepStalePushSignals` 跳过 `getProxyList()` 中存活
  代理的 `ohsidian-push-<id>.json(.tmp)`，避免 restore 顺序下误删活 popout 的信号。

**身份歧义（B-02 / Round-21 / 2026-12-19 WIN-01）**：`resolveGeometry` 返回的条目只在
「单窗会话（`windowCount<=1`）」或「唯一尺寸匹配且条目尺寸确实等于本窗外接尺寸」时被信任；
旧 mode 文件没有 `windowCount` 时按有效条目数降级。`windowCount` 只统计真实浏览器
窗口（`getBrowserProxyCount()`，不含嵌入/弹窗代理），关闭窗口后由 ArkTS 重算写回；
同尺寸多窗仍可能 `ambiguous`（身份模型残留，待真机与窗口 token 方案）。
`document.hasFocus()`/`cfg.focusedWindow` 不再是身份证明：同尺寸候选 >1、或尺寸门 miss 后经
`focusedEntry` 回退到别的窗口时，`resolveSystemMode` 返回 `ambiguous`，`resolveWant` 返回
`null`（保持当前布局）；`ohsidianOwnWindowId` 返回空，不回显 `pushId/pushNonce/pushSeq`。
`readInsets`、`applyWindowDecor`、`ohsidianNativeWindowKey`、`ohsidianNativeXComponentId` 都统一
走 `ohsidianOwnGeometry`；歧义时这些消费者取 0/空，不借用兄弟窗口字段。**键盘是表现层例外**：
渲染层没有可验证窗口 ID，聚焦窗口可能仍是唯一 IME 持有者（Round-99），因此
`resolveKeyboardEntry` 只在 `document.hasFocus()` 为真时，允许取唯一非零 keyboard 的候选；
后台窗口保持 0。单窗口（`windowCount<=1`）/无条目保留旧的顶层共享字段回退。ArkTS 校准要求
`pushId=本窗 + nonce=本阶段 + seq=最新`，否则不学习。

**真机待验证（2026-12-19 审计后）**：上述 identity/insets 收紧与键盘聚焦回退尚未上真机；
重点观察多窗口同尺寸、size miss、快速 A→B→A 下的窗口布局、键盘工具栏（Round-99）和
安全区/decor 是否出现瞬时回退。

`systemMode` 由实时形态决定：窗口形态发布 `desktop`，触摸形态发布 `touch`。
渲染层先按 `windows[id]` 条目（尺寸 + `focusedWindow` 匹配）取自己的 `systemMode`；
单窗（`windowCount<=1`）/无条目时退回顶层共享值，多窗后台窗口无法确认自身条目时保持当前布局（Round-21）——
因此弹 out 窗口发布 `desktop` 不会再把触摸全屏主窗口翻成桌面布局（A-01）。

同一「单所有者」原则适用于系统栏与状态栏配色：`ohsidianApplySystemBars` 与
`ohsidianApplySystemBarProperties` 均只允许主窗口调用（A-10）。

## 8. 状态栏

`ohsidianApplySystemBars`。

1. 只有窗口铺满显示区时才操作系统栏。
2. 偏好开启时调用 `setWindowSystemBarEnable([])`，同时隐藏状态栏与导航栏。
3. FULL_SCREEN 状态强制隐藏。
4. MAXIMIZE 且偏好关闭时不调用接口，系统保持可见。
5. 每次轮询按当前可见状态重新判断，系统恢复栏后会被纠正。

图标颜色由 `ohsidianApplySystemBarProperties` 设置（仅主窗口写入，见 §4）。
系统不会自动反色。深浅色切换时重新下发。

### 8.1 恢复系统栏

偏好从开改为关时，只调用 setWindowSystemBarEnable(['status','navigation']) 不生效。
官方语义：该接口只在全屏主窗口可见时才可靠工作。恢复顺序固定为四步：

1. setWindowLayoutFullScreen(false)，让显示系统栏的调用被接受；
2. setWindowSystemBarEnable(['status','navigation'])；
3. setWindowLayoutFullScreen(<当前形态的布局全屏目标值>)：实现取
   `ohsidianWantedLayoutFullscreen`。当前调用面只有 FULL_SCREEN 与 MAXIMIZE，两者都满足
   「全屏形态」，因此该值**恒为 true**，与旧硬编码等价；保留变量只为将来新增非全屏调用方
   时不会静默用错布局（审计 A-03 纠正了此前"自由窗形态不再被强上触摸布局"的过度表述）；
4. 重新发布模式并推送视口，渲染层按新 insets 避让。

第 3 步不能省略。布局全屏关闭时，可绘制区从状态栏下方开始，引擎仍按整个窗口渲染，
内容整体上移一个状态栏高度（真机表现为标签栏被状态栏压掉一半）。恢复后
drawableRect 等于 windowRect，与启动时的第 4 步状态一致。

最大化窗口内「隐藏系统状态栏」走同一对接口：`setWindowLayoutFullScreen(true)` +
`setWindowSystemBarEnable([])`，**不改变窗口状态**，因此关掉偏好后最大化状态、
系统标题栏与三键都还在。该路径按观测到的系统栏可见性重新下发，不依赖额外闩锁。

残留的沉浸式状态由 ohsidianLeaveImmersive（WebAbility.ets）处理，按 3 秒节流。
系统栏恢复后立即停止调用，避免每秒 ecover()。

## 9. 已知限制

1. 引擎窗口缩放因子不跟随显示密度。自由多窗内窗口为 1644 像素，网页视口为 732 像素，
   正确值应为 860 像素。壳层用乘性校准补偿（`ohsidianCalibrateViewport`），
   布局正确，输入坐标仍有偏差，需引擎修复。
2. 状态栏图标颜色依赖系统深浅色；应用内主题切换不影响系统栏。
3. `setWindowTitleMoveEnabled` 在本机恒返回 801，拖动面由系统标题栏或渲染层负责。
4. 校准只修正布局：输入坐标仍按引擎旧缩放换算，退出自由多窗后右下约 18% 区域
   短时可能点击偏移，需引擎修复（同第 1 条根因）。
5. 分屏 pane 内点最大化是条件性待验证项：若设备在窗口仍居半屏时上报 `MAXIMIZE`，
   现有实时谓词会按触摸形态处理，200 毫秒后可能切换到触摸布局并尝试整屏 resize。
   官方窗口模式文档把 `MAXIMIZE` 定义为自由窗口态下的全屏形态；设备是否在分屏 pane
   内上报该值尚未实测。本轮没有加入“3 秒内见过 SPLIT”的时间短忆守卫，因为它同样会
   把真实的退出分屏/全屏误判为窗口态，且没有可靠的失效来源。
6. 分屏/悬浮顶部遵循系统安全区；安全区可能大于肉眼可见的拖动装饰，尤其在拖拽点式
   横条设备上会形成同色色带。若实际仍以半个窗口的几何覆盖 tab 行，属于未确认的设备
   差异，须用第 12 节的视口/避让探针复测，不能再用设备校准表覆盖。
7. `ohsidianPinTabletTabFocus()` 在平板触摸布局的 `blur` 与轮询中持续补回
   `body.is-focused`，包括切到其他应用的单窗失焦场景；标签仍保持聚焦亮态，这是为了
   避免分屏失焦时文字近黑不可见的视觉取舍。

## 10. 校准恢复（R-01/R-02/R-03）

校准组 = 系数（宽/高）+ 已校准矩形 + 已处理上报签名。任何一项变化都必须整组复位，
否则第二次往返会命中「已处理签名」而永久冻结在 15%/18% 偏差上。

| 触发 | 行为 |
|---|---|
| 形态翻转（触摸 <-> 窗口） | 整组复位；此后的推送不带旧系数 |
| 显示密度变化 | 整组复位 |
| 窗口矩形变化超过 8 像素 | 整组复位，本轮不学习（等新读数） |
| 复位后 400 毫秒内 | 不读渲染层上报（磁盘上的上报仍描述旧几何） |
| 上报的 `pushId`/`pushNonce`/`pushSeq` 与本阶段最新推送不完全一致 | 不学习（规格 v2.0 D-6 因果门；Round-21 收紧为三元组全匹配） |
| 上报缺少 `pushId`/`pushNonce`/`pushSeq`（身份歧义或旧渲染层） | 不学习（Round-21 删除时间戳兜底；安全方向：宁可暂停校准也不学错） |
| 上报签名与上次相同且矩形未变 | 不重复乘算（引擎忽略补偿推送时的止损） |

收敛后签名照常记录；只要矩形或密度再变，签名随之作废，因此每次形态切换都
重新获得一次补偿机会。

## 11. 布局翻转与生效延迟（规格 v2.0 D-5/D-8）

渲染层 `syncFromSystem` 发现发布的 `systemMode` 变化后，不再等固定 2000 毫秒：

| 阶段 | 行为 |
|---|---|
| 合并条件 | 待应用的目标值连续稳定 300 毫秒，且窗口几何（innerW×innerH@screenX,screenY）也稳定 300 毫秒；Round-21 起几何时钟从 arm 起算，最早约 300ms（旧实现实际最早 arm+400ms） |
| 硬上限 | 2000 毫秒（旧固定窗，防卡住的过渡永远不落） |
| 合并语义 | 窗口内的新翻转重置计时并只保留最新目标；回到已渲染值则零动作 |
| 手动路径 | 命令面板 override 立即应用并取消 pending 合并窗 |
| 歧义保护 | 多窗后台窗口无法确认自身条目时 `resolveWant` 返回 `null`，保持当前布局、不 reload，并取消已 arm 的 pending flip（旧目标不会在 300ms 后落地，Round-21b；旧 B-02 会退回主窗共享模式，可能把 popout 翻成触摸布局） |
| 重载次数 | 常规一次窗口操作最多一次 `location.reload()`；快速 A→B→A（B 已应用且 reload 已启动）仍可能两次，未根治（真机矩阵第 1 行观察） |

**B-04 自审（Round-21）**：rev245 的 500ms「回归目标」稳定窗已撤销。`prevRendered/appliedAt`
只存在于旧页面，`applyMobile` 一返回就排程 `location.reload()`，新页面初始化 `lastWant=null`
并在启动路径立即 `applyMobile`；该窗只在旧页面尚未卸载的窄窗口内可能生效，无法减少 A→B→A 的
reload 次数，还可能把本可合并的一次 reload 拖成两次。原门禁只把 500 当参数传入同一个 helper，
从未测 `returnFlip` 或跨 reload 语义。有效缓解需要延迟 reload 或局部重排（未来工程）。

边框样式（Obsidian `外观→窗口边框样式`）的生效链：渲染层每 **1 秒**把 `frame` 值
重发布进 `ohsidian-ui-prefs.json`；ArkTS 由 Round-21 新增的独立 **1 秒** prefs watcher
（仅窗口可见时，空闲也不回退到 5s）做值比对后重应用；最长约 2 秒生效。
历史：rev244 只改了重发布（1s），ArkTS 空闲轮询仍退到 5s（设备 WMS 日志实测约 5s 一次），
最坏约 6s；旧值原为 5s 重发布 ⇒ 最长约 10s（空闲）/6s（活跃）。

## 12. 多窗避让时序（rev254 起，rev255 更新）

触摸呈现的 FLOATING/SPLIT 仍把真实窗口矩形作为视口；系统条压住的是 Chromium 表面，
所以在 ArkUI 的 `layoutFullscreen=false` 之外，网页内容继续由 ArkTS 发布的
`insetsTop/insetsBottom` 经 CSS 安全区变量避让。本节只描述这条避让链，不改视口口径。

### 12.1 避让事件（P1）

| `avoidAreaChange` 类型 | 行为 |
|---|---|
| `TYPE_SYSTEM` | 走共享 180ms 发布去抖；保留 `statusBarHeight` / `OnAvoidAreaChangeCallback` 的 SYSTEM-only 侧效应；推送一次原生窗口矩形 |
| `TYPE_NAVIGATION_INDICATOR` | 同样调度发布（手势条走这个类型）；不改 `statusBarHeight` 侧效应 |
| `TYPE_CUTOUT` | 同样调度发布；不改 `statusBarHeight` 侧效应 |
| 其他类型 | 忽略 |

`ohsidianBottomBarPx` 取下、左/右不变：`bottomRect.height` 在 `TYPE_SYSTEM`、
`TYPE_NAVIGATION_INDICATOR` 与 `TYPE_CUTOUT` 三者中取最大值；都读不到时保留原来的
`windowRect` 与 `drawableRect` 差值回退（P5）。

### 12.2 过渡期收尾阶梯（P2）

`ohsidianApplyWindowMode` 检测到触摸呈现的摆放发生变化时，以
`ohsidianTrackWindowedPlacement` 开始一轮收尾：进入 FLOATING/SPLIT、离开它们、
以及两者之间切换都算变化。每轮属于当前 `WebAbility` 实例，时间点固定为事件后的
**300ms、800ms、1500ms**：

| 时间 | 动作 |
|---|---|
| 300ms | 原来的 reconcile 槽位：强制推视口、重断言系统栏、发布模式文件 |
| 800ms | 再推一次视口、重断言系统栏、发布模式文件 |
| 1500ms | 最后一次，同上；无论是否稳定都结束 |

最多 3 次收尾发布，跨度 1500ms。两次相邻的已发布 insets 完全一致、至少有一项大于 0，
且实时窗口状态仍属于该轮摆放时，才提前结束；**连续两个陈旧的 0 不算稳定**。进入时
尚未离开“铺满显示区”的中间帧不参与稳定样本，以免在真正的分屏/浮窗矩形出现前误停。

摆放再次变化会清除旧 timer 并递增 `ohsidianWindowedSettleEpoch`，已排队的旧回调也
无法落到新摆放；`onWindowStageCreate` / `onWindowStageDestroy` 同样取消。阶梯 armed
期间 `ohsidianScheduleViewportReconcile` 不另排 300ms 定时器，避免重复发布或把有界
截止时间不断后移。阶梯结束后的普通窗口事件仍走原有单次 reconcile。

**同摆放的几何后置梯（2026-12-31）**：拖动 divider 只改变 `windowRect`，摆放仍是
SPLIT，所以只按摆放变化武装的阶梯不会启动，而 180ms 去抖发布可能读到 WMS 过渡值。
因此 `ohsidianSchedulePublishMode` 在去抖回调发布之后，用 8px 粒度的
`ohsidianWindowedRectSignature`（`ohsidianWindowedSettleRectSig`）比较窗口矩形：同一
触摸摆放内矩形发生实质变化时，取消在飞样本、**清空顶部与底部好值缓存**，再按同一
300/800/1500ms 阶梯重新武装。比较在去抖回调里进行，连续拖动只会不断重置去抖，安静
后才开始阶梯；摆放进入时记录当前签名，避免入场后的首个几何事件重复武装。阶梯步直接
调用发布，不经过本函数，不会递归。

### 12.3 陈旧零值保护（P4）

`ohsidianPublishSystemMode` 在 `touchWindowed` 成立时执行零值保护，包括窗口状态仍是
FLOATING/SPLIT、但几何短暂 `fullscreenLike` 的拖动过渡帧。有效 insets 以 CSS px
保存在内存中：

- 本次读到 0、缓存大于 0 ⇒ 使用缓存值，并记录
  `[OHSidian] stale-zero guard kept insets ...`；本次读到非 0 ⇒ 立即更新缓存。
- **底部缓存跨 FLOATING↔SPLIT 保留**，因为两种摆放共享同一条底部手势区；
  **顶部缓存每次摆放切换都清空**并重新学习，两种形态的顶部条高度不同。
- **几何签名变化即失效（2026-12-31）**：同一摆放内 `windowRect` 变化超过 8px 粒度时
  顶部与底部缓存一并清空，下一个阶梯步以当前几何重新填充。缓存只是过渡零值的短期
  保护，不是"曾经非零就永久保留"；它曾把浮窗低于状态栏时正确的 0 顶回 38.67dip，
  该幽灵值由几何交集公式与签名失效共同消除。
- 进入或离开窗口族时清空顶部和底部缓存；舞台创建/销毁也清空。离开到触摸全屏、PC、
  自由多窗或 2in1 后不会留下幽灵 padding。
- 系统栏主动隐藏（`fullscreenLike && ohsidianBarsHidden`）时顶部 0 是期望值，
  守卫不回填顶部；底部仍按窗口态处理。

缓存不落盘，不跨 `WebAbility` 实例。稳态真值为 0 时能否进入保护只取决于同一窗口族
会话是否曾有正值；进入/离开窗口族会清除缓存，退出后不会永久豁免。

### 12.4 渲染层即时应用（P3）

touch-mode 的 `resize` 处理器先清 `lastModeRaw` 与 `modeCacheValid`（调用
`invalidateModeCache()`），再立即 `applySafeArea()`；未变化时幂等，变化时不必等下一次
200ms 轮询。只清原始 key 不够，因为 `readMode()` 会返回旧的已解析 `modeCfgCache`。
视口上报仍按原 250ms 去抖，200ms/隐藏态 1s 的全局轮询节奏不变。

### 12.5 避让几何：屏幕交集与底部溢出（2026-12-31 修正）

rev255 曾把 `getWindowAvoidArea` 当作窗口内矩形并与 `drawableRect` 求交。2026-12-31
的 MatePad Air HiLog（外部取证，未入库）证明这一假设不成立：窗口位于屏幕
`1983,242 954×1696`、屏幕 `2800×1840` 时，`TYPE_SYSTEM.topRect` 仍上报完整状态栏
87px（`Avoidarea changes,type:0,statusBarHeight:87`），而 `drawableRect.top=0`，
旧公式发布了 `87/2.25 = 38.67dip`；窗口顶边实际比状态栏下沿低 155px。底部三源全 0、
carve 也为 0，但窗口底边在屏幕外 98px，发布 `bottom=0`。现改为：

- **顶部（FIX-A）**：`ohsidianTopBarPx` 只读 `TYPE_SYSTEM.topRect.height`（原始状态栏
  高度，物理 px）。发布段在 `publishedStatus !== SPLIT_SCREEN && avoidTopPx > 0` 时刷新
  `ohsidianStatusBarPx`；SPLIT 的 `topRect` 可能并入拖拽把手，因此参考值取
  `min(avoidTopPx, ohsidianStatusBarPx)`（尚未采样时回落当次 `avoidTopPx`）。
  `topPx = max(0, barRefPx - windowRect.top - drawableRect.top)`，
  `insetsTop = topPx / densityPixels`。日志场景：`87 - 242 - 0 = 0`；全屏保持同一
  数值。浮窗低于状态栏时不再产生幽灵空带。
- **底部（FIX-B）**：`ohsidianBottomBarPx` 返回 `OhsidianBottomBars`，分别保留
  `systemPx` / `indicatorPx` / `cutoutPx`（每个仍与 `drawableRect` 视口求交，避免与
  雕刻重复计入）。发布段再计算
  `bottomCarvePx = max(0, windowRect.height - drawableRect.top - drawableRect.height)`，
  `vpBottomPx = windowRect.top + windowRect.height - bottomCarvePx`，
  `overhangPx` 只在窗口位于主显示区（`prop.displayId === getPrimaryDisplaySync().id`）时
  按 `max(0, vpBottomPx - primaryDisplay.height)` 计算；外接屏/扩展屏上的窗口合法地位于
  主屏之外，不产生幻象 overhang（审计 F-2）。最终
  `bottomPx = max(systemPx, indicatorPx, cutoutPx, bottomCarvePx, overhangPx)`。
  一般形态发布 `insetsBottom = bottomPx / densityPixels`；稳定触摸 SPLIT 的底部值
  用于缩减安全区视口高度（见下段），不再发布到 CSS。日志场景：
  `242 + 1696 - 0 - 1840 = 98px = 43.6dip`，大于 32px CSS 地板，因此必须进入 inset。
  出屏量不再只是"三源都读不到"时的回退，而是始终参与 `max`；三源缺失不能抹掉它。
  系统栏主动隐藏的 `fullscreenLike && ohsidianBarsHidden` 分支仍只发布底部。
- **触摸 SPLIT 安全区视口（2026-12-31 官方语义）**：华为《开发应用沉浸式效果》规定
  `setWindowLayoutFullScreen(false)` 时组件布局已避让状态栏/导航条，`true` 时才需要
  页面按 `getWindowAvoidArea()` 的避让区自行 padding；《应用布局适配智慧多窗》要求用
  `windowSizeChange` / `windowRect` 按窗口尺寸调整布局
  （[官方文档](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/arkts-develop-apply-immersive-effects)、
  [智慧多窗](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/multi-window-layout-adapt)）。
  本机 UI 树实测 Web XComponent 为 `[0,72][1828,1777]`（1828×1705），渲染层却因
  `OnWindowSizeChange` 拿到完整 1855×1840 而报告 `w=825,h=818@2.25`，底部 32 CSS px
  被裁。`ohsidianComputeViewportBound(prop, status, frameWindow)` 现在对
  `!inWindowForm && status=SPLIT_SCREEN` 用本节的 `topPx`、底部 `bottomPx`
  （三源、carve、overhang）计算 `height = windowRect.height - topPx - bottomPx`：
  本机 `1840 - 72 - 63 = 1705px`。`windowSizeChange` / `windowRectChange` /
  `windowEvent` / `avoidAreaChange` 与 `ohsidianPushWindowSize` 都传 `Window` 走同一
  函数。SPLIT 的 CSS `insetsTop/insetsBottom` 发布 0，因为安全区已经由 ArkUI 放进
  XComponent 的实际尺寸，不再需要二次 padding。代码中无 72 / 60 常量；数值全部来自
  `getWindowAvoidArea`。`skipSplitTop`、`splitTopReservePx`、`bottomPublishPx` 均不存在。
  FLOATING、全屏、PC/自由窗保持原路径。

**诊断（FIX-H）**：发布段在守卫前以 500ms 节流输出
`[OHSidian] avoid inputs: win=l,t,w,h draw=l,t,w,h avoidTop= barsB=sys/nav/cutout carve=
overhang= status= touchWin= full= -> insets top,bottom`。
下一份拖动日志可直接看出是
`drawableTop`、`drawableHeight`、`avoid` 还是 `bars` 在过渡期变脏。

### 12.6 视口模型：撤除 rev255 钳制与校准学习门

rev255 的 `ohsidianClampFloatingViewport` 已**整体删除**（`ohsidianPushWindowSize` 与
`ohsidianCalibrateViewport` 都不再调用），`ohsidianComputeViewportBound` 回到原来的
窗口形态 `drawableRect` / 触摸全屏 `windowRect` 口径，不做任何屏幕交集钳制。

撤除依据是 MatePad Air 日志的因果观测：本应用把 `817×1598` 推送了五到六次，渲染器
回显了最新 `pushId/nonce/seq`，但 `clientWidth×dpr` 始终是 `956×1699`（整窗尺寸）；
窗口化摆放的引擎几何由 WMS 所有，推送信号被看见并不改变布局。钳制值参与闭环校准后
学出了无物理根据的 `817/956 = 0.854` 与 `1598/1699 = 0.941` 并锁存。出屏条带改由
FIX-B 的 insets 与 FIX-F 的入场归位表达，不再借用无效的视口通道。

**FIX-G 学习门**：`ohsidianCalibrateViewport` 开头若
`ohsidianTouchWindowedPlacement(live status) !== -1` 直接返回。自由多窗/窗口形态的
密度校准不受影响（`ohsidianTouchWindowedPlacement` 对 `inWindowForm` 返回 -1）。
此判断使用实时状态；过渡帧读到窗口摆放时跳过本轮学习是安全方向。

### 12.7 浮窗入场归位（FIX-F）

右侧出屏量没有 CSS 通道（Obsidian 只消费 top/bottom 安全区），所以恢复态窗口必须
自己移回屏内。`ohsidianMoveFloatingOnScreen` 只在
`ohsidianTrackWindowedPlacement` 返回 true 且新摆放为 `FLOATING` 时由
`ohsidianApplyWindowMode` 调用（首次启动即以浮窗建立摆放也包括在内）；几何监听、
180ms 去抖与阶梯都不调用它，用户拖动中可以把窗口停在屏边。

- 出屏量 `worst = max(-left, -top, left+width-display.width, top+height-display.height)`；
  `worst <= 24px` 不处理；每个 ability 舞台最多移动 2 次
  （`ohsidianOverhangMoves`，`ohsidianResetWindowedSettleState` 复位）。
- 参照系是主显示区：`display.getPrimaryDisplaySync()`。`prop.displayId` 不是主屏时直接
  返回（审计 F-2），否则外接屏窗口会被误拖回主屏。参照系不再用
  `getDefaultDisplaySync()`（多屏 PC 上二者可能不同）。
- 目标 `left/top` 分别钳在 `[0, display - size]`，保留窗口尺寸；窗口本身大于显示区时
  无法靠移动完全归位，本路径不缩放它，直接返回。`moveWindowTo` 成功后强制重推视口，
  失败只记录日志。日志前缀 `[OHSidian] floating window moved on-screen:`。
- 触摸 `FLOATING` 与 `SPLIT_SCREEN` 都不走 `ohsidianClampWindowToWorkArea`（函数开头
  直接返回）；该通用钳制只服务窗口形态与自由窗。真机从全屏进入分屏时 WMS 的 one-step
  过渡先报 `win=-1265,0,1391,1840`；旧代码对这个动画帧 `moveWindowTo(0,0)`，WMS 虽
  接受请求，但应用侧 `windowRect` 仍为 -1265、4 秒后截图仍停在左侧约 126px 的窄条。
  该帧是等待第二应用的 one-step 过渡；分屏几何归 WMS，配对后它自己回到
  `[0,0,1391,1840]`，应用不再主动修改动画帧。

### 12.8 证据边界与复测

当前实现状态为 `STATIC_CONFIRMED`（代码路径 + 真机 HiLog 算术闭环；原始日志与截图
不入库）+ `UNIT_TESTED`（窗口决策、release/asar 源码断言、文档/版本门禁）+
`BUILD_VERIFIED`（最终 HAP 摘要见 [CHANGELOG](CHANGELOG.md) 本轮条目）+
`DEVICE_VERIFIED`（2026-12-31 MatePad Air / BKY-W10，API 26，密度 2.25）：
系统“分屏”入口配对浏览器后 `win=0,0,1391,1840`、`avoidTop=72`、`barsB=0/63/0`、
`carve=0`、`overhang=0`，稳定发布 `insets=0,0`，推送视口 `1391×1705`，渲染层报告
`w=619,h=758@2.25, insetTop=0, insetBottom=0`。把分隔条拖到 1855×1840 后，推送
`1855×1705`，渲染层报告 `w=825,h=758@2.25`，insets 仍为 `0,0`。UI 树实测
XComponent 分别为 1364×1705 / 1828×1705（对应窗口 1391 / 1855 减去 72px 顶条与
63px 底条）；文件列表侧栏打开后，底部搜索输入、齿轮、图钉和文件计数均完整位于窗内，
顶部标签行也正常。未取得 `USER_ACCEPTED`，未做 PC/自由多窗真机回归。

复测时抓取 `[OHSidian] avoid inputs`、`viewport pushed`、`windowed settle`、
`stale-zero guard kept insets`、`windowed geometry changed, settle re-armed`、
`floating window moved on-screen` 六类行：进入分屏静止 2s；拖动 divider 后停 3s，期望
去抖发布一次后出现 1/3 阶梯并收敛到稳态；退出分屏回全屏；浮窗入屏与恢复态出屏各一次。
rev255 已转正的视口探针 `insetBottom` / `vcBottom` 继续用于对照 CSS 底部避让。

## 13. 仓库切换的窗口启动上下文（2027-01-02）

- 触摸模式切库时，`vault-open` 的 OHSidian 主进程补丁先为旧仓库窗口（primary
  `browser1`）调度 flush + destroy，Obsidian 自己的监听器随后才创建新仓库窗口。
  此时焦点已经在仓库选择器（`browser4`）上，旧仓库 UIAbility 在后台。
  `AppWindowAdapter.ohsidianLaunchContext()` 必须优先使用**当前 active/focused
  窗口且未在关闭中**的 Context；不可用时回退仍存活的 primary → 最老的存活窗口 →
  active Context。
- 原因：HarmonyOS 的组件启动规则按**调用方 UIAbility** 判定前后台；同进程有前台
  的兄弟 Ability 并不能让后台 Ability 的 `startAbility` 通过，会返回 201
  （`ohos.permission.START_ABILITIES_FROM_BACKGROUND`）。Round 99 的“优先 primary”
  在切库时选中的正是旧仓库窗口；Round 106 的 `closingWindows` 守卫也救不了它——
  `vault-open` 只调度 flush，8ms 后 `createWindow` 时旧窗尚未 `terminateSelf`，
  没有 `closeWindow: ... marked closing` 日志。
- `AppWindowAdapter.closeWindow()` 在 `terminateSelf()` 之前把窗口 id 加入
  `closingWindows`；`getWindowContext()` 为空或 `terminateSelf()` 被拒绝时移除
  标记；`onWindowStageDestroy()` 移除代理后，下一次解析启动 Context 时清理已消失
  的标记。该守卫处理“已请求关闭但代理仍在列表里”的窗口。
- 失败可见：`LaunchHelper.LaunchWithOptions(..., onAllFailed)` 的 `16000067` 降级
  保留 `windowMode`、窗口上下限、背景色与 `displayId`，仍失败再发一次 bare want；
  整梯耗尽、缺 Context 或首错非 `16000067` 时调用 `onAllFailed`，`createWindow`
  记录 `createWindow: every launch attempt failed for window <id> - no XComponent
  will be created for it`。失败不再被静默吞掉。
- 真机依据（2027-01-02 两轮 HiLog，MatePad Air）：
  `set current active window:browser4`（11:45:47.727，之后无焦点变化）→ 切库时
  `vault-open: flushed+closed 1 old vault window(s) behind the chooser` →
  `launch from primary window context` → `status-bar launch rejected (16000067)` →
  `regular-window retry failed: {"code":201} - launching bare` → `bare launch failed.
  Cause: {"code":201}` → `createWindow: every launch attempt failed for window
  browser6`。没有 `closeWindow: window browser1 marked closing`，也没有新实例
  `onCreate` / `onWindowStageCreate`。同一进程在 11:45:47.515（primary 仍在前台）
  从 primary 启动选择器成功，说明 201 不是选项或路径问题。该次两窗均为
  `mode:1`、`isInFreeWindowMod 0`，不是分屏专属。修复为 `STATIC_CONFIRMED` +
  门禁断言；第二版（active 上下文优先）HAP 安装后用户于 2027-01-02 复测报告
  “现在正常了”（`DEVICE_VERIFIED` + `USER_ACCEPTED`）。
