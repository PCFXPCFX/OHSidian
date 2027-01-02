# 版本记录

> 本文件只记录对外发布与用户可感知的变化，每条一行。
> 版本号以 `AppScope/app.json5` 为准，渲染补丁版本以 `OHSIDIAN_PATCH_REV` 为准。

## 2.5.1（开发版，未发布）

`versionCode 2050199` · Obsidian 1.16.2 · 渲染补丁 `rev 255` · 内核 `ink rev 64` · pandoc rev 214

---

### 2027-01-02 切换仓库：从当前焦点窗口发起新仓库窗口（后台主窗被 201 拒绝）

- **真机根因（两轮 HiLog：11:14:11 与 11:45:51）**：触摸模式切库时，`vault-open`
  的 OHSidian 补丁先为旧仓库窗口（primary `browser1`）调度 flush + destroy。
  `ohsidianLaunchContext()` 仍按 Round 99 的“优先 primary”逻辑，选中了 `browser1`
  的 Context；但此时焦点已在仓库选择器 `browser4` 上（`set current active
  window:browser4`，此后无焦点变化），旧仓库 UIAbility 在**后台**。HarmonyOS 按
  调用方 UIAbility 判定前后台，后台 Ability 的 `startAbility` 返回 201
  （`START_ABILITIES_FROM_BACKGROUND`）。日志链：`launch from primary window
  context` → `status-bar launch rejected (16000067)` → `regular-window retry
  failed: {"code":201} - launching bare` → `bare launch failed. Cause:
  {"code":201}` → `createWindow: every launch attempt failed for window browser6`，
  没有新实例 `onCreate` / `onWindowStageCreate`，只剩选择器。同一进程在
  11:45:47.515（primary 仍在前台）从 primary 启动选择器成功，11:45:51.099 起失败；
  `vault-open` 到 `createWindow` 仅 8 ms，flush 尚未完成，没有 `closeWindow:
  window browser1 marked closing`——只恢复“跳过正在关闭窗口”的守卫不够。两轮日志
  两窗均为 `mode:1`、`isInFreeWindowMod 0`，不是分屏专属。
- **修正**：`ohsidianLaunchContext()` 优先当前 active/focused 且未在关闭中的窗口
  Context（`ctxAdapter.getActiveWindow()`）；不可用时回退仍存活的 primary → 最老的
  存活窗口 → active Context。同时恢复 v40 rebase 丢失的 Round 106 守卫：
  `AppWindowAdapter.closeWindow()` 在 `terminateSelf()` 之前把窗口 id 记入
  `closingWindows`（缺 Context 或 terminate 被拒绝时回滚），代理消失后清理标记。
- **启动失败不再吞**：`LaunchHelper.LaunchWithOptions` 恢复 `onAllFailed` 回调与
  “几何重试 → bare”梯子；`AppWindowAdapter.createWindow` 在梯子耗尽时记录
  `createWindow: every launch attempt failed for window <id>`。`16000067` 的降级选项
  保留 `windowMode`（以及窗口上下限、背景色与 displayId），不再退化成系统默认浮窗。
  `verify-release.cjs` 增加 active 上下文与关闭守卫的源码断言。
- **审计对照**：《分屏后无法切换仓库》审计报告的 H2（启动上下文错误、LaunchHelper
  吞失败、16000067 重试丢 windowMode）属实，但根因要改成“primary 旧仓库窗口在
  后台”而不只是“正在关闭”；H1（新窗已创建、只是被分屏里的另一个应用挡住）与两轮
  日志矛盾（无新实例，启动明确报 201），未按 H1 改前台逻辑。F3 同条修复；F1/F2/F4
  未实施（无日志证据或非根因）。
- **证据状态**：`STATIC_CONFIRMED`（代码 + 两轮 HiLog 链）+ `UNIT_TESTED`
  （verify-release / check-version-drift 等门禁）+ `BUILD_VERIFIED`（2027-01-02
  本地 debug 构建：`hvigorw assembleHap --mode module -p product=default -p
  buildMode=debug --no-daemon`，`BUILD SUCCESSFUL in 39 s 844 ms`；未签名 HAP
  148,230,918 B，SHA-256 `fcc0d829…1904ee`；签名 HAP 148,293,902 B，SHA-256
  `bff168dc…fcfaf4`）。第二轮真机日志来自第一版修复版（含失败回传）；安装第二版
  （active 上下文优先）HAP 后，用户于 2027-01-02 复测报告“现在正常了”，记为
  `DEVICE_VERIFIED`（用户真机复测）+ `USER_ACCEPTED`。渲染补丁零改动，
  `OHSIDIAN_PATCH_REV` 仍为 255，版本仍为 `2.5.1 / 2050199`。

### 2026-12-31 分屏避让改为官方安全区语义：视口取实际安全区，不再补魔法 inset

- **官方依据**：华为《应用布局适配智慧多窗》要求用 `windowSizeChange` / `windowRect` 按窗口尺寸调整布局；《开发应用沉浸式效果》说明 `setWindowLayoutFullScreen(false)` 时组件布局避让状态栏/导航条，`true` 时布局延伸到整个窗口，需用 `getWindowAvoidArea()` / `avoidAreaChange` 获取避让区并自行 padding；`Window.getWindowAvoidArea()` 明确用于获取当前窗口避让区，`WindowProperties.drawableRect` 是“窗口内的可绘制区域”。
- **真机根因**：非沉浸式触摸分屏的 UI 树中，Web `XComponent` 是 `[0,72][1828,1777]`（1828×1705），而我们的引擎视口仍使用完整 `windowRect`（1855×1840），渲染层因此报告 `w=825,h=818@2.25`。二者高度差 135px 正好是 72px 顶部分屏条 + 63px 底部手势避让区（60 CSS px），所以页面底部被裁。rev255 直接发布 32px 顶部 inset 与这次底部补偿都只是在错误视口上叠 CSS，前者让顶部多空带，后者只是把 72px “搬”到底部，语义不对。
- **修正**：触摸 SPLIT 保持非沉浸式布局（ArkUI 自己把 XComponent 放进安全区），
  `ohsidianComputeViewportBound(prop, status, frameWindow)` 对 SPLIT 用
  `getWindowAvoidArea` 的顶部/底部值、底部 carve 和 overhang 从高度里扣除：
  本机 `1840 - 72 - 63 = 1705px`。`windowSizeChange` / `windowRectChange` /
  `windowEvent` / `avoidAreaChange` 与视口推送都传 `Window` 以此计算；SPLIT 的 CSS
  insets 发布 `0,0`，不再二次 padding。FLOATING、全屏、窗口形态仍走各自原路径。
- **删除临时补丁**：`skipSplitTop`、`splitTopReservePx`、`bottomPublishPx` 及把顶条
  高度加到 `insetsBottom` 的逻辑全部删除；代码中没有 72/60 这类设备常量，数值全部
  来自 `getWindowAvoidArea`。
- **真机复测**：1391px 与拖分隔条到 1855px 两种宽度，渲染层报告均为 `h=758`、
  `insetTop=0, insetBottom=0`，推送为 `1391×1705` / `1855×1705`，日志
  `avoidTop=72 barsB=0/63/0 carve=0 overhang=0 -> insets 0,0`。打开文件列表侧栏后，
  底部搜索框、齿轮、图钉与“14 个文件，1 个文件夹”全部在窗内；顶部标签行正常。
- **不抢系统分屏动画**：`ohsidianClampWindowToWorkArea` 对普通平板触摸 FLOATING /
  SPLIT 都不移动窗口，避免在 WMS one-step 过渡帧 `win=-1265` 上调用 `moveWindowTo`。
- **门禁与文档**：`verify-release.cjs` 改为断言官方安全区视口、SPLIT CSS insets=0、
  无上述临时变量；`docs/WINDOW-BEHAVIOR.md`、`docs/WINDOW-STATE-MACHINE-v2.md` 同步
  并列出官方文档链接。渲染补丁零改动，`OHSIDIAN_PATCH_REV` 仍为 255，版本仍为
  `2.5.1 / 2050199`。
- **构建**：release 签名 HAP `OHSidian-v2.5.1-split-safe-viewport-20261231-signed.hap`
  （`electron-default-signed.hap`），146,327,763 B，SHA-256
  `d06d29712e4c2aa73edb1d4a5fae0b06439b97e844a9ef1653042a929a96df59`；
  `BUILD SUCCESSFUL in 22 s 481 ms`；无签名副本
  `OHSidian-v2.5.1-split-safe-viewport-20261231-unsigned.hap`，146,265,985 B，
  SHA-256 `b7638a8fe0550d38e40a9a262c5b3977f4194268baa6bd26bcb4f0f8268a6b37`。
- **证据状态**：`STATIC_CONFIRMED`（官方文档 + 本机 `getWindowAvoidArea` 与 UI 树
  实测）+ `UNIT_TESTED`（14 项门禁全通过）+ `BUILD_VERIFIED`（HAP 摘要见下条）+
  `DEVICE_VERIFIED`（MatePad Air / BKY-W10，API 26，密度 2.25；1391 与 1855
  两宽度、文件列表侧栏打开）。未取得 `USER_ACCEPTED`，未做 PC/自由多窗真机回归。

### 2026-12-31 撤回 taskKeeping ACL 安装试验请求

- **移除权限请求**：从 [web_engine/src/main/module.json5](../web_engine/src/main/module.json5)
  的 `requestPermissions` 与 [scripts/permissions-baseline.json](../scripts/permissions-baseline.json)
  移除 `ohos.permission.KEEP_BACKGROUND_RUNNING_SYSTEM`。工作区权限基线由 26 项降为
  25 项；重建 HAP 的 `module.json` 请求数由 25 降为 24，`RUNNING_LOCK` 保留。
  L2 taskKeeping 运行时仍未实现，仍无可宣称的后台常驻能力。
- **防御性剥离保留**：[prepare-local-install.js](../scripts/ci/prepare-local-install.js)
  的 `RESTRICTED_PERMISSIONS` 仍保留该名称（清单已无此项时为空操作），并继续移除
  `SYSTEM_FLOAT_WINDOW`；仅作为未来误加的防线，不代表当前仍在申请 ACL。
- **门禁与文档**：`verify-release.cjs` 改为断言 `web_engine` 清单与权限基线均不含该
  权限、本地安装脚本仍保留防御性剥离；`docs/BACKGROUND-BEHAVIOR.md`、
  `docs/RELEASE.md` 同步为"安装试验已撤回"，旧的试验构建记录标注为历史留档。
- **证据状态**：`STATIC_CONFIRMED` + `UNIT_TESTED`（14 项门禁，
  `check-permissions-drift` 25 requests） + `BUILD_VERIFIED`（release 无签名 HAP
  `OHSidian-v2.5.1-aclremoved-20261231-unsigned.hap`，146,265,217 B，SHA-256
  `ec2221bcfb9082ea722a15d05b4abbe7f30a8981567ee1976df75423239e94b9`；
  `BUILD SUCCESSFUL in 39 s 799 ms`；开包 `module.json` 为 `2.5.1 / 2050199`、
  请求 24 项、不含 `KEEP_BACKGROUND_RUNNING_SYSTEM`、保留 `RUNNING_LOCK`、0 个 `.sig`）。
  未安装真机，无 `DEVICE_VERIFIED` / `USER_ACCEPTED`。

### 2026-12-31 LICENSE 纯文本化与 SECURITY 现状校正

- **根 LICENSE 去除 Markdown 语法**：删除 `LICENSE` 中的粗体、反引号行内代码和
  Markdown 链接，改为纯文本；保留 BSD 3-Clause 正文、版权行、范围说明、第三方许可
  归属与 GPL 源码提供声明。随包 `resources/resfile/licenses/OHSidian-LICENSE.txt`
  同步（SHA-256 `224144a533acfc35630a5d3fef2020435945b684e77f30c6fc070f75e2af6969`）；
  `verify-engine-license.cjs` 新增"根 LICENSE 必须是纯文本、无 Markdown 标题/链接/
  强调/代码跨度"断言（25 checks）。
- **SECURITY 定位与权限现状**：`docs/SECURITY.md` 开头明确它是面向维护者与用户的
  **安全现状说明**（记录真实安全属性、已知取舍与待验证边界），不是隐私政策、
  Windows/GitHub SECURITY 策略或漏洞奖励承诺；第 4 节改为当前权限事实：
  `WINDOW_TOPMOST` 按 normal/system_grant 声明保留，`PRIVACY_WINDOW`（防截屏）等因
  无核心调用方已撤回。
- **证据状态**：`STATIC_CONFIRMED` + `UNIT_TESTED`（14 项门禁，其中
  `verify-engine-license` 25 checks、`check-docs` 115 links）+ `BUILD_VERIFIED`
  （release 无签名 HAP `OHSidian-v2.5.1-licensefix-20261231-unsigned.hap`，
  146,265,267 B，SHA-256
  `adc08afe51bcf42509236b1c17b27b8fef027edc982623f07b55f2b46fddef56`；
  `BUILD SUCCESSFUL in 21 s 365 ms`；开包 `module.json` 为 `2.5.1 / 2050199`，
  包内 `OHSidian-LICENSE.txt` 与根 `LICENSE` 哈希一致、Markdown 语法命中 0、0 个
  `.sig`）。未安装真机，无 `DEVICE_VERIFIED` / `USER_ACCEPTED`。

### 2026-12-31 审计修正：2.5.1 版本线、外接屏主屏门与 ACL 安装试验告知

- **版本线（审计 F-1）**：`AppScope/app.json5` 升到 `2.5.1 / 2050199`；`CHANGELOG` 新开
  `2.5.1（开发版，未发布）` 节，收编 `v2.5.0` tag 之后的条目；`2.5.0` 节改回已发布事实
  并标注 `rev 253`，不再把发布后的 rev254/rev255 记在已发布版本名下。
  `docs/RELEASE.md` 适用版本同步为 v2.5.1（开发版，未发布）。
- **外接屏/主屏参照（审计 F-2）**：底部 overhang 只在
  `prop.displayId === primary.id` 时按 `getPrimaryDisplaySync().height` 计算；入场归位
  `ohsidianMoveFloatingOnScreen` 对非主屏窗口直接返回。外接屏/扩展投屏窗口不再被
  主屏高度算出幻象过屏或被拖回主屏；单屏平板行为不变。`verify-release` 增加对应
  源码断言。
- **ACL 安装试验用户告知（审计 F-3）**：本版 unsigned HAP 仍携带
  `KEEP_BACKGROUND_RUNNING_SYSTEM` 受限 ACL 的安装试验请求（仅清单声明、无运行时
  消费者，不代表后台常驻可用）。若你的签名 Profile 未包含该 ACL，安装可能被拒——请
  记录精确错误码与安装工具并回报；`v2.5.0` 不含该请求，本地安装 APP 渠道会在一次性
  工作区剥离它。
  **更正（2026-12-31 稍后）**：该安装试验已按用户要求撤回，见本文件顶部最新条目；
  此后重建的 HAP 不再携带该请求，上面这段只适用于撤回前构建的旧试验包。
- **审计核验说明**：F-7 所称“`requestPermissions` 内重复”不成立——`LOCK_WINDOW_CURSOR`
  分别位于 `requestPermissions` 与 `definePermissions`（两套不同契约），
  `check-permissions-drift.cjs` 已有同一申请列表内的重复检测；未删除 `definePermissions`
  条目。F-4/F-8 为已记录观察项，本轮未改。
- **证据状态**：`STATIC_CONFIRMED` + `UNIT_TESTED`（全部门禁）+ `BUILD_VERIFIED`
  （release 无签名 HAP `OHSidian-v2.5.1-windowed-avoidance-20261231-unsigned.hap`，
  146,265,323 B，SHA-256
  `6884ab145528c5ad036a0105f865de323cc30e1feea09ccb378f8eb7fcdc0c59`；
  `BUILD SUCCESSFUL in 34 s 443 ms`；开包 `module.json` 为
  `versionName 2.5.1 / versionCode 2050199`，0 个 `.sig`、4 个许可条目，包内
  `obsidian.asar` 与工作树一致）。未安装真机，无 `DEVICE_VERIFIED` / `USER_ACCEPTED`；
  渲染补丁 `touch-mode.js` 零改动，`OHSIDIAN_PATCH_REV` 保持 255。

### 2026-12-31 窗口避让日志实证修正：屏幕交集、底部出屏量、拖动后重武装与浮窗入场归位

- **悬浮/分屏顶部按屏幕坐标求交（FIX-A）**：`TYPE_SYSTEM.topRect` 在本机按屏幕锚定上报
  完整状态栏（悬浮窗位于屏幕 y=242 仍读 87px）。顶部 inset 改为
  `max(0, 状态栏参考高 − windowRect.top − drawableRect.top)`，SPLIT 的参考高用
  `min(当次 avoidTop, 已采样状态栏高)` 防止把手条并入。浮窗低于状态栏时正确发布 0，
  消除 38.67dip 的幽灵空带；分屏/全屏保持真实安全区。
- **底部并入屏幕外溢出量（FIX-B）**：`TYPE_SYSTEM` / `NAVIGATION_INDICATOR` / `CUTOUT`
  三个系统条仍分别与 drawable 视口求交，但不再互相替代，也不再用"三源都缺失"才回退
  carve。最终底部 inset 取 `max(三个系统条, drawable 底部雕刻, 视口底边超出屏幕的高度)`；
  本机浮窗底部出屏 98px → 43.6dip，超过 32px CSS 地板，内容不再落入不可见条带。
- **拖动 divider 后自愈（FIX-C/D）**：同一 FLOATING/SPLIT 摆放内 `windowRect` 变化达到
  8px 粒度时，去抖发布后清空顶部/底部好值缓存并复用 300/800/1500ms 短梯重新发布；
  拖动中的连续事件只重置 180ms 去抖，安静后才武装。过渡期脏读不再永久停留。
- **撤除浮窗视口钳制并禁止窗口化校准（FIX-E/G）**：MatePad Air 日志证明触摸窗口化摆放
  的引擎不采纳视口推送（回显 seq 但仍是整窗 956×1699 布局），rev255 的
  `ohsidianClampFloatingViewport` 反而让闭环校准锁存无物理根据的 0.854/0.941。
  该钳制整体删除；`ohsidianCalibrateViewport` 对触摸 FLOATING/SPLIT 直接跳过学习，
  自由多窗/窗口形态的密度校准不变。
- **恢复态浮窗入场归位（FIX-F）**：仅在摆放进入 FLOATING（含启动即浮窗）时检查窗口
  四边出屏量；大于 24px 才用 `moveWindowTo` 平移回屏内，保留窗口尺寸，每舞台最多 2 次，
  失败只记日志；几何监听不调用它，用户拖动不受干扰。触摸 FLOATING 不再走通用
  `ohsidianClampWindowToWorkArea`，避免两个 mover 同时抢窗口。
- **诊断（FIX-H）**：发布段 500ms 节流输出
  `[OHSidian] avoid inputs: win=… draw=… avoidTop=… barsB=… carve=… overhang=… status=… touchWin=… full=… -> insets …`，
  下一次拖动 hilog 可直接定位是哪一个读数处于过渡态。
- **门禁与文档**：`verify-release.cjs` 删除视口 clamp 与旧 Rect 裁剪断言，新增顶/底
  几何公式、后置短梯与缓存失效、校准学习门、入场归位、`avoid inputs` 诊断断言；
  `docs/WINDOW-BEHAVIOR.md` §12.5–§12.8 与 `WINDOW-STATE-MACHINE-v2.md` 落地记录同步，
  rev255 的 H-A 候选标注为已证伪并撤除。
- **证据状态**：`STATIC_CONFIRMED`（代码路径 + 手册引用的外部 HiLog 算术闭环；原始日志
  文件未入库）、`UNIT_TESTED`（`check-docs`、`check-version-drift` 44 项、`verify-safety`
  35 项、`verify-window-machine` 72 项、`verify-mode-file` 19 项、`verify-workflows`、
  `verify-native-libs`、`verify-engine-license` 24 项、`verify-release`、`verify-asar`
  全部通过）、`BUILD_VERIFIED`（release 无签名 HAP
  `OHSidian-v2.5.0-windowed-avoidance-20261231-unsigned.hap`，146,265,175 B，
  SHA-256 `326e8124c0ee43a6dee056e54618297cf892b17dcae61b0d48a5f7ed2d3ba4da`；
  `BUILD SUCCESSFUL in 25 s 599 ms`；开包 4 个许可条目、0 个 `.sig` 签名条目，包内
  `obsidian.asar` SHA-256 `ec64363ee73ca009be215474cd60c29058dc8a4989ee7fc2a9589313338c9399`
  与工作树一致，`ets/modules.abc` 含新的归位/重武装/`avoid inputs` 字符串而不含
  `floating viewport clamped`、`skipSplitTop`）。未安装真机，无 `DEVICE_VERIFIED` /
  `USER_ACCEPTED`；渲染补丁 `touch-mode.js` 零改动，`OHSIDIAN_PATCH_REV` 保持 255，
  版本保持 2.5.0 / 2050099。

### 2026-12-31 分屏/悬浮避让：真实安全区、底部缓存与浮窗视口钳制（rev 255）

- **分屏顶部不再设备校准**：删除 `skipSplitTop`，触摸 FLOATING 与 SPLIT 都发布真实顶部
  安全区。旧机型的拖拽点式横条上方可能重新出现系统色带；这是安全区语义的外观代价，
  不再用单机常量隐藏系统条。
- **上下避让按 Rect 位置计算**：`TYPE_SYSTEM` / `NAVIGATION_INDICATOR` / `CUTOUT` 的
  避让矩形只计算真正进入 `drawableRect` 视口的部分，顶部同时扣除已有 drawable 偏移，
  底部按视口底边到避让矩形上沿计算；窗口外或已被视口挖除的部分不再重复计为 padding。
- **拖动过渡不再写坏底部值**：底部有效值在 FLOATING↔SPLIT 互切时保留，进入/离开窗口族
  和舞台销毁时清空；顶部随摆放切换重学。陈旧零守卫覆盖过渡期的 fullscreen-like 帧，
  但系统栏主动隐藏时不回填顶部。
- **浮窗视口钳制（H-A 候选）**：触摸 FLOATING 推送前把校准后的 bound 与主屏可见范围求交，
  防止 WMS 过渡缩放使布局高度超出实际表面；SPLIT、桌面/自由窗、2in1 不启用。
- **诊断字段**：视口探针新增 `insetBottom` 与 `.view-content` 的 `vcBottom`，便于真机
  对照 CSS 底部避让与视口高度。渲染补丁 rev 254 → 255。
- **文档精简**：移除 `docs/archive/` 的历史审计与逐轮长日志、已关闭的手机实验报告、
  重复的平板演示文档与 10MB 演示 GIF，以及未引用的架构图变体；文档索引只保留当前
  行为、设计、发布与模块规范。个人未跟踪的 `docs/BUG-BACKLOG.md` 未改动。
- **证据状态**：`STATIC_CONFIRMED` + `UNIT_TESTED`（窗口决策、release/asar 源码断言）+
  `BUILD_VERIFIED`（release 无签名 HAP
  `OHSidian-v2.5.0-ohsidian-icon-unsigned-core-permissions.hap`，146,261,755 B，
  SHA-256 `a2c6baac14525c3e3607a1ff34ffa9f3d51949e935efcde322d9993576bcb9b5`；
  `BUILD SUCCESSFUL in 34 s 741 ms`，包内 `obsidian.asar` 与重锚后的工作树逐字节一致，
  4 个许可条目、0 个签名条目）；本机无 hdc，顶部可见柄、实际视口与 `bottom=0`
  过渡帧尚未真机取证，未取得 `DEVICE_VERIFIED` / `USER_ACCEPTED`。

> 2026-12-31 后续更正：本条的"浮窗视口钳制（H-A 候选）"已被 MatePad Air 日志证伪并
> 撤除，底部/顶部公式与拖动后重武装以 2.5.0 节最新条目和 `WINDOW-BEHAVIOR.md`
> §12.5–§12.8 为准。

### 2026-12-31 更正 CPF-Electron/Electron v40.0.1 入库许可与署名

- **上游归属**：明确引擎来自 **CPF-Electron** 组织的
  **CPF-Electron/Electron** 仓库：[GitCode](https://gitcode.com/CPF-Electron/Electron) /
  [AtomGit](https://atomgit.com/CPF-Electron/Electron)，使用 release tag `v40.0.1`
  （commit `b59ade8e8533e6c6f1b444294256f1004f6436a9`，
  `v40.0.1.20261028.2-release.zip`，sha256 `5268fe3c…b1ac`）。
- **许可证更正**：上游 tag 根 `LICENSE` 为 **MIT**（Copyright (c) Electron contributors；
  Copyright (c) 2013-2020 GitHub Inc.）。删除 `LICENSE` 中“libelectron.so 以同 BSD 3-Clause
  分发的闭源二进制”的旧表述，并关闭 `THIRD-PARTY-NOTICES.md` 里“L0-5 再分发条款尚未取得”
  的未结项；说明 CPF-Electron MIT 仅覆盖其 Electron-OH 项目代码，Chromium、Node.js、
  FFmpeg 及 Obsidian 仍按各自许可处理，OHSidian 的 BSD-3-Clause 不覆盖引擎。
- **随包许可**：新增 `web_engine/src/main/resources/resfile/licenses/`，随 HAP 携带
  OHSidian `LICENSE`、完整 `THIRD-PARTY-NOTICES.md`、CPF-Electron 上游 MIT 原文
  （SHA-256 `5154e165…087d`）及带 tag/commit/发布包摘要的 `CPF-Electron-NOTICE.txt`；
  根 `LICENSE`、README（中英文）、ENGINE-NOTES 和 Electron 升级指南同步署名及链接。
- **维护门禁**：`scripts/native-libs-manifest.json` 增加上游组织、仓库、tag、commit、
  license、随包路径与正文 SHA-256；新增 `scripts/verify-engine-license.cjs`（24 项检查），
  校验许可正文、声明副本逐字节一致及文档归属，并接入两条 CI；`RELEASE.md` 和
  `check-version-drift.cjs` 同步接线（版本门禁现 44 checks）。
- **证据状态**：`STATIC_CONFIRMED`（从上游 tag `v40.0.1` 根 `LICENSE` 下载并核对
  SHA-256；许可声明与代码归属核对）、`UNIT_TESTED`（license 门禁正反用例及全部门禁）、
  `BUILD_VERIFIED`（清理后重新构建，release 无签名 HAP
  `OHSidian-v2.5.0-ohsidian-icon-unsigned-core-permissions.hap`，146,259,470 B，
  SHA-256 `0489d9138e96f50217889d1957d3892d7c7147acd2f7e17cf19aa808b7d90f96`，
  `BUILD SUCCESSFUL in 22 s 815 ms`；开包 4 个 `licenses/` 条目、上游 MIT 原文散列一致、
  25 项请求权限、0 个签名条目；未安装）；无 `DEVICE_VERIFIED` / `USER_ACCEPTED`。

### 2026-12-31 清理已撤回权限的死代码与无意义临时产物

- **删除适配器**：移除 `CertManagerAdapter`、`PrintAdapter`、`ScreenshotAdapter` 及
  对应的 `*AdapterBind.ets` 共 6 个文件；同时移除 `JsBindingMethod` 的 import 与
  `bind()` 调用。它们对应的权限已撤回，核心没有调用方，保留代码只会形成无权限的
  假入口。
- **清理关联项**：移除 `PermissionManagerAdapter` 的 `'screenshot'` 权限映射、
  `openPermissionConfirm` 的 screenshot 分支及 `openScreenshotPermissionConfirm`；
  删除 `CommonInterface` 的 `PrintPageSize` / `PrintJobData` 和 `@ohos.print` 导入；
  删除 base/en_US/zh_CN 中仅由这些适配器使用的打印/截图文案；删除仅含
  `print_tip_button` 的颜色文件（空 `color` 数组不被资源编译器接受）。
- **工作区清理**：删除 `dist` 中旧的 ACL HAP，只保留本版未签名 HAP；删除
  `.dsh-tmp` 的旧 HAP 副本、签名配置备份、测试副本、构建/门禁日志和旧内核副本，
  以及可再生成的 `electron/build`、`web_engine/build`、`account_quick_login/build`、
  `.hvigor` 缓存。`build-profile.json5`（本地签名配置）保留；个人的
  `docs/BUG-BACKLOG.md` 不动。最终源码中不再有已删适配器的引用。
- **门禁**：`verify-release.cjs` 删除只针对已删 `PrintAdapter` 的断言；保留两项
  权限的正向断言及其余权限的负向断言。`permissions-baseline.json` 仍为 26 项请求。
- **证据状态**：`STATIC_CONFIRMED`（引用搜索与源码清理）、`UNIT_TESTED`（门禁与
  权限负向用例）、`BUILD_VERIFIED`（清理后首个构建因空颜色资源失败，删除该文件后
  重建 `BUILD SUCCESSFUL in 40 s 568 ms`；release 无签名 HAP
  `OHSidian-v2.5.0-ohsidian-icon-unsigned-core-permissions.hap`，146,242,998 B，
  SHA-256 `6ad320e73d4558861eb222f94df6c9ea2f4c171865af7c4c4d11e1aa57920e69`；
  开包 25 项请求与清理前一致，资源索引不含已删打印/截图文案，0 个签名条目；未安装）；
  无 `DEVICE_VERIFIED` / `USER_ACCEPTED`。

### 2026-12-31 按实际调用方撤回三项无核心必要的权限登记

- **撤回声明**：从 `web_engine` 的 `requestPermissions` 移除 `PRIVACY_WINDOW`、
  `PRINT`、`ACCESS_CERT_MANAGER`，同步删除基线条目。三者均为 normal/system_grant，
  本次不是因签名或 ACL 撤回，而是当前没有 Obsidian 核心调用方。
- **逐项依据**：`setContentProtection` 在 Obsidian `app.js` / `main.js` 与 OHSidian
  均无调用；Obsidian 导出 PDF 走 `printToPDF`，没有 `window.print` /
  `webContents.print`，`app.js` 的 `.print(` 是内部 PDF 导出辅助方法；客户端证书
  适配只在 mTLS 边缘场景可能用到，Obsidian 核心没有客户端证书处理，普通 HTTPS /
  同步不依赖。`PRINT` 撤回后，v2.3.0 的 `closePrintFiles` 与 F54 去重修复仍保留，
  但系统打印能力不启用；`CertManagerAdapter` 等适配器代码也保留。
- **保留两项**：`PREPARE_APP_TERMINATE`（PC 系统关闭/退出回调链）与
  `WINDOW_TOPMOST`（Obsidian 核心有 always-on-top 命令和菜单，调用
  `setAlwaysOnTop`；v40 引擎到 ArkTS 适配器接线仍待真机验证，按最小影响保留）。
  最终 `requestPermissions` 基线为 26 项（`web_engine` 24 + `electron` 2）。
- **门禁**：`verify-release.cjs` 改为只正向断言保留的两项，并断言
  `PRIVACY_WINDOW` / `PRINT` / `ACCESS_CERT_MANAGER` 未登记；
  `CUSTOM_SCREEN_CAPTURE` 及其文案继续不得重新入清单。
- **证据状态**：`STATIC_CONFIRMED`（Obsidian asar 调用面、ArkTS 与原生库引用）、
  `UNIT_TESTED`（权限漂移门禁正向与负向用例）、`BUILD_VERIFIED`（release 无签名 HAP
  `OHSidian-v2.5.0-ohsidian-icon-unsigned-core-permissions.hap`，146,268,546 B，
  SHA-256 `4dd5ebb05853abeb9d26a466f138ef3a29027504b627d28151a6d268e8fc5454`，
  `BUILD SUCCESSFUL`；开包 25 项请求，只新增 `PREPARE_APP_TERMINATE` /
  `WINDOW_TOPMOST`，三项撤回权限及 `CUSTOM_SCREEN_CAPTURE` 均不存在，0 个签名条目；
  未安装）；无 `DEVICE_VERIFIED` / `USER_ACCEPTED`。

### 2026-12-31 撤回未证实使用的屏幕捕获权限

- **撤回声明**：从 `web_engine` 的 `requestPermissions` 移除
  `CUSTOM_SCREEN_CAPTURE`，同时移除 base/zh_CN 的 `screen_capture` 文案和权限基线
  条目。保留 `ScreenshotAdapter` 及绑定代码，只停止登记这项 OS 权限。
- **核验依据**：该权限只存在于 `ScreenshotAdapter.StartCapture` 绑定和
  `PermissionManagerAdapter('screenshot')` 映射中；Obsidian asar、OHSidian 主进程/
  补丁及 ArkTS 调用方均未找到实际调用者，原生库也未见该精确绑定名的调用证据。
  Obsidian 自带的 “Take a screenshot” 使用 `webContents.capturePage()` 截取自身窗口，
  录音使用音频 `getUserMedia`，二者均不依赖 `CUSTOM_SCREEN_CAPTURE`。插件使用
  `desktopCapturer` / `getDisplayMedia` 的路径仅属未证实的可能性。
- **保留项**：其余五项权限和打印补丁不变；`scripts/permissions-baseline.json`
  从 30 项请求收紧为 29 项。`verify-release.cjs` 增加负向断言，若未出现真实调用方
  又登记 `CUSTOM_SCREEN_CAPTURE` 或 `screen_capture` 文案，发布门禁失败。
- **证据状态**：`STATIC_CONFIRMED`（源码、Obsidian asar 与原生库引用检查）、
  `UNIT_TESTED`（权限漂移门禁与发布断言）、`BUILD_VERIFIED`（release 无签名 HAP
  `OHSidian-v2.5.0-ohsidian-icon-unsigned-five-permissions.hap`，146,268,668 B，
  SHA-256 `226aec63a1720d043d7829f30522193b4a9308bea09f2b25e6efe2fe42648bee`，
  `BUILD SUCCESSFUL`；开包 28 项请求、`CUSTOM_SCREEN_CAPTURE` 不存在、
  `screen_capture` 不在资源索引、0 个签名条目；未安装）；无 `DEVICE_VERIFIED` /
  `USER_ACCEPTED`。

### 2026-12-31 恢复六项能力权限声明、打印清理与权限基线门禁（未签名 HAP）

- **退出事件链**：`web_engine` 声明 `PREPARE_APP_TERMINATE`（normal/system_grant），
  使系统关闭、Dock/托盘退出、关机路径的 `onPrepareToTerminate` /
  `onPrepareTerminationAsync` 具备触发前提，继而通知引擎 close/before-quit。
- **防截屏与窗口置顶**：声明 `PRIVACY_WINDOW`（API 11 起 normal）与
  `WINDOW_TOPMOST`（normal；官方权限列表仅列 PC/2in1）。二者都不是 ACL；
  更正 [ENGINE-NOTES](ENGINE-NOTES.md) §4 的过时“需要 ACL”记载。置顶接口还要求
  自由窗口状态，否则可能返回 801。
- **打印**：声明 `PRINT`（normal/system_grant）；找回 v2.3.0 的
  `closePrintFiles`（打印结束、取消、失败与下一次任务前关闭并清空 fd）及 F54
  `jobId:fd` 重复布局写入去重，避免反复打印泄漏 fd 或重复拼接收损 PDF。
- **客户端证书**：声明 `ACCESS_CERT_MANAGER`（normal/system_grant），覆盖
  `CertManagerAdapter` 的证书查询、安装、签名与 CRL 绑定。
- **屏幕捕获**：声明 `CUSTOM_SCREEN_CAPTURE`（normal/user_grant，since 14），
  带 `reason: $string:screen_capture`（base/zh_CN 文案已补）与指向
  `EntryAbility`、`BrowserAbility`、`StatelessAbility`、`TaskManagerAbility`
  的 `usedScene`（`inuse`）；不使用模板残留的 `FormAbility`。声明本身不弹窗，
  只在运行时由 `PermissionManagerAdapter('screenshot')` 申请。**同日复核未找到
  活跃调用方，已在后续条目撤回该权限及文案。**
- **权限基线门禁**：新增 `scripts/check-permissions-drift.cjs` 与按模块的
  `scripts/permissions-baseline.json`，只读 `requestPermissions`，校验缺项、新增、
  重复与跨模块差异；`build-release` 与 `build-local-app` 均在门禁阶段运行。
  增删权限须同提交改基线并写原因；`definePermissions` 不在范围内。
- **范围与边界**：保留尚未发布的 `2.5.0 / 2050099` 版本线（未 bump 到手册所称的
  2.5.1）；不改 `account_quick_login` 构建接线或其余 `FormAbility` 残留；
  不新增 normal `KEEP_BACKGROUND_RUNNING`、`backgroundModes` 或 taskKeeping
  运行时。六项权限声明或打印静态修复均未取得真机行为证据。
- **验证与证据状态**：`STATIC_CONFIRMED`（源码调用链与本地 SDK 权限定义）、
  `UNIT_TESTED`（权限门禁正向、缺项、新增、重复、单模块丢失五类用例均符合预期；
  相关 `check-*`、`verify-*` 通过）、`BUILD_VERIFIED`（release 无签名 HAP
  `OHSidian-v2.5.0-ohsidian-icon-unsigned-permission-parity.hap`，146,269,050 B，
  SHA-256 `9af2f5f432b8f504a5d8e3ef5c7d5dd20e1b1e6ea464ae0c1f6f2512ef4a4eff`，
  `BUILD SUCCESSFUL`；开包确认六项均在 `module.json`，无签名条目，未安装）；
  无 `DEVICE_VERIFIED` / `USER_ACCEPTED`。

### 2026-12-30 未签名 HAP 携带平板 taskKeeping ACL 请求（安装试验）

- **HAP 清单**：`web_engine` 的 `requestPermissions` 增加受限 ACL 请求
  `ohos.permission.KEEP_BACKGROUND_RUNNING_SYSTEM`，随 HAP 构建分发，用于验证
  unsigned HAP 的安装/授权表现。
- **APP 排除**：`scripts/ci/prepare-local-install.js` 在一次性 APP 工作区同时移除
  `SYSTEM_FLOAT_WINDOW` 与该 ACL；本地安装 APP 的 Developer ID Profile 不含此能力，
  APP 包不声明该请求。
- **仍未实现**：未声明 normal `KEEP_BACKGROUND_RUNNING`、未添加
  `backgroundModes: ["taskKeeping"]` / `startBackgroundRunning`，taskKeeping 运行时
  未实现。**清单声明不等于 ACL 获批或已授予**；安装结果待真机尝试。若配置
  `SIGNING_*`，signed HAP 也会继承该请求，ACL 获批前试验只用 unsigned HAP。
- **门禁**：`verify-release.cjs` 增加“ACL 请求留在 HAP、APP 清单预处理移除”断言；
  在 `.dsh-tmp` 的一次性 APP 副本中执行 `prepare-local-install.js`，两份受限权限均被
  移除。
- **证据状态**：`STATIC_CONFIRMED`、`UNIT_TESTED`、`BUILD_VERIFIED`（unsigned release
  HAP 146,267,687 B，SHA-256 `29b5e217…e06ca6`，`BUILD SUCCESSFUL`；开包见
  `KEEP_BACKGROUND_RUNNING_SYSTEM` 且无签名条目；未安装）；无 `DEVICE_VERIFIED` /
  `USER_ACCEPTED`。

### 2026-12-30 后台运行锁与前后台护栏对齐

- **权限回补**：`web_engine` 恢复 `ohos.permission.RUNNING_LOCK`（normal/system_grant）。
  v40 上游 `RunningLockAdapter.holdRunningLock()` 的 `runningLock.create(..., BACKGROUND_USER_IDLE)`
  不再因缺权限必然失败；`sdkApiVersion < 23` 的门保持不变。
- **生命周期钩子回接**：`WebAbility` 恢复 `onForeground`/`onBackground` 覆盖并新增
  `onDestroy` 清理，四个用户可见 ability 的现有转发因此生效。v40 迁移时
  `notifyAppForeground/Background` 只有定义、没有调用者；v2.3.0 的原始钩子只做
  亮屏保护，不是后台留存机制。
- **多窗护栏**：adapter 由全局布尔改为按 ability 实例去重的集合；仅最后一个前台窗口
  退后台才 `keepScreenOn(false)` 并释放 `prevent-app-suspension` 锁，窗口销毁时清理
  旧实例。避免分屏下首个退后台窗口误释放其他窗口的请求，也避免重复
  `onForeground` / 漏 `onBackground` 造成计数泄漏。
- **未做与边界**：不撤 `phone`（分屏入口），不接 `HideKeeperAbility`；平板常驻的
  taskKeeping 长时任务需要 `KEEP_BACKGROUND_RUNNING_SYSTEM` ACL，当前未获批，本轮
  未声明受限权限、未加 `backgroundModes` / `startBackgroundRunning`。**后台留存本身
  仍未修复**；需 ACL 后再实现并按真机矩阵验证。报告中的三版 A/B 与 v2.4.0 回归
  归因未执行，仍待真机。
- **文档**：新增 [BACKGROUND-BEHAVIOR](BACKGROUND-BEHAVIOR.md)（报告逐条核实、L1 实现、
  L2 前置条件与真机矩阵）；修正 [ELECTRON-UPGRADE-PLAYBOOK](ELECTRON-UPGRADE-PLAYBOOK.md)
  “`git grep ohsidian` 可看全”的不实说法并登记生命周期固定清单；[ENGINE-NOTES](ENGINE-NOTES.md)
  登记 RunningLock 回接与 HideKeeper 未接线。
- **门禁**：`verify-release.cjs` 增加 3 条后台护栏源码断言；`check-docs`、
  `check-version-drift` 等通过。
- **证据状态**：`STATIC_CONFIRMED`、`UNIT_TESTED`、`BUILD_VERIFIED`（本地 debug HAP
  148,305,812 B，SHA-256 `8e13eb5c…daf224`，`BUILD SUCCESSFUL`，未安装）；无
  `DEVICE_VERIFIED` / `USER_ACCEPTED`。

### 2026-12-28 分屏/悬浮避让时效与过渡期零值（rev 254）

- **避让事件补全**：`avoidAreaChange` 不再丢弃 `NAVIGATION_INDICATOR`（手势条）与
  `CUTOUT`，三类事件都进入共享 180ms 发布去抖；`statusBarHeight` 侧效应仍只由
  `SYSTEM` 驱动。底部避让量在 `SYSTEM`、手势条与挖孔区三者中取最大值。
- **过渡期有界收尾**：触摸呈现的 FLOATING/SPLIT 进入、离开或互切后，在 300ms、800ms、
  1500ms 各做一次全量 reconcile（推视口、系统栏、模式文件），最多 3 次；只有连续两次
  insets 相同且至少一项非零才提前结束。新的摆放切换、页面销毁会取消旧 timer，已在
  排队的旧回调由 epoch 拒绝；阶梯期间不再叠加普通 300ms reconcile。
- **陈旧零保护**：真实浮窗/分屏小窗分支读到避让量为 0 时，暂用本次摆放会话上一有效值
  并写 hilog；SPLIT 的顶部校准 0 不会被回填。离开小窗、切换摆放或舞台销毁立即清空，
  缓存不落盘、不跨窗口。
- **渲染层即时应用**：resize 时同时失效原始与已解析的模式缓存，然后立即应用安全区；
  不再等下一次最多 200ms 的轮询。250ms 视口上报去抖与全局轮询节奏保持不变。
- **门禁**：`verify-window-machine.cjs` 71 checks（含 resize 双缓存失效断言）；
  `verify-release.cjs` 增加 P1/P2/P4/P5 源码断言；`verify-asar` 同步 rev254 与
  resize 断言；`check-version-drift` 四处一致。
- **证据状态**：`STATIC_CONFIRMED`、`UNIT_TESTED`、`BUILD_VERIFIED`（本地 release HAP
  146,327,818 B，sha256 `8e885bb1…143de`，`BUILD SUCCESSFUL`）；真机过渡期顶部/底部、
  快速切换、退出后幽灵 padding 与手势条显隐回归待执行，未取得 `DEVICE_VERIFIED`。

## 2.5.0（正式版，已发布 2026-12-28）

`versionCode 2050099` · Obsidian 1.16.2 · 渲染补丁 `rev 253` · 内核 `ink rev 64` · pandoc rev 214

---

### 2026-12-28 发版审计：分离 2.4.0 版本线并修正 clamp

- **版本线纠正**：`v2.4.0` 已发布并固定为 `2040099 / Obsidian 1.15.1 / rev 250`；本轮新内核
  与分屏修复属于未发布的 `2.5.0 / 2050099`，不再改写已发布版本说明。
- **普通平板 clamp**：触摸呈现的 FLOATING/SPLIT 现在能通过
  `ohsidianClampWindowToWorkArea` 的内部形态闸；越界时按主显示区平移回屏内并保留用户
  尺寸，过大时缩到显示区。`verify-release` 增加对应源码断言。
- **支持边界与文档纠正**：手机不在支持范围，`deviceTypes.phone` 只用于普通平板的系统
  多窗口入口；同时修正“手机装不上”、SPLIT 顶部 inset 仍待修等过期表述。
- **证据状态**：`STATIC_CONFIRMED` + `UNIT_TESTED`（源码门禁与文档门禁）；本轮未上真机，
  不新增 `DEVICE_VERIFIED` 或 `USER_ACCEPTED`。

### 2026-12-27 普通平板分屏/悬浮保持触摸呈现

- **系统入口恢复**：`electron` 模块 `deviceTypes` 增加 `"phone"`，普通平板重新获得系统
  分屏、切换悬浮窗入口。
- **形态与呈现解耦**：普通平板（非 PC、非自由多窗）的窗口形状继续记录真实的
  FREE_FLOAT/SPLIT，但 `publishValue()` 始终发布 TOUCH；运行时形态不再因裸 FLOATING/
  SPLIT 切桌面。FLOATING/SPLIT 使用真实窗口矩形与 `layoutFullscreen=false`，保留系统
  分屏宽度且不出现桌面标题栏/桌面侧栏；从浮窗/分屏最大化或 FULL_SCREEN 回到
  TOUCH_FULL 并整屏自愈。PC、2in1、自由多窗规则不变。
- **验证**：状态机门禁 25 checks、窗口决策 69 checks、release/文档/版本/安全等门禁
  通过；真机普通模式验证浮窗 `systemMode=touch windowDecor=none`、最大化回触摸全屏、
  分屏 `Mode=105 width=1391` 仍为触摸排版、退出分屏回触摸全屏。
- **安全区续修（DEVICE_VERIFIED）**：触摸呈现的 FLOATING/SPLIT 现在也读取
  `getWindowAvoidArea()` 并发布真实上/下 inset，不再因 `windowRect` 不整屏而发布 0。
  真机实测浮窗 `insetsTop=38.67`；分屏底部稳定后 `insetsBottom=28`。分屏顶部随后证伪为
  过避让（见下面的 rev253 修复），最终发布 `insetsTop=0`。
- **真机复测（完整流程：选择第二个应用并等动画结束）**：浮窗顶部工具区完整可见；
  分屏 619×818 CSS 中 rev252 时 `.mod-root` 的 `padding-top=32px` 只证明了 CSS 已生效，
  不代表顶部适配正确：它让标签栏下移并产生多余空白，且失焦后标签文字仍会消失。
  滚到底部时正文在窗内结束并留有空白，不存在底部不可达内容。相关误判已在审计中更正。
- **证据边界**：`STATIC_CONFIRMED` + `UNIT_TESTED` + `BUILD_VERIFIED` +
  `DEVICE_VERIFIED`（普通平板触摸悬浮/分屏）；未做 PC/自由多窗真机回归，尚无
  `USER_ACCEPTED`。

### 2026-12-28 分屏失焦后顶部标签不再消失，并移除顶部多余空白

- **真因一**：分屏内切到另一应用后，Obsidian 从 `<body>` 移除 `is-focused`；平板/移动
  暗色主题把标签文字和图标压到近黑，只剩标签轮廓。此前没截到这个状态，误以为顶部
  已经全部修复。
- **真因二**：只发布 `TYPE_SYSTEM` 的 72px 顶部 inset 对分屏过避让。标签栏恢复可见后，
  它上方出现明显空白带；分屏触摸栏已经自行避让系统居中拖动点，不应再叠加整块 padding。
- **修复（rev 251 → 253）**：渲染补丁在平板触摸布局中用独立的
  `ohsidianPinTabletTabFocus()` 固定 `is-focused`，并在 `applySafeArea()`、`blur`
  事件及 200ms 轮询三处补回，避免只靠一次 class 变更漏掉；ArkTS 的
  `ohsidianPublishSystemMode` 对纯 SPLIT 不再发布顶部 inset，FLOATING 和底部 inset
  保持原值，桌面/自由多窗分支不变。
- **真机验证**：最终 rev253 包在右侧 Miju 弹窗取得焦点、等待 3 秒后，顶部标签图标、
  标题、关闭、加号及工具栏完整可见；顶部标签行位于 92–141px、工具栏 198–241px，
  与全屏正常态（107–156px）同量级，不再有 32 DIP 的多余空白。发布值
  `insetsTop=0, insetsBottom=28, systemMode=touch`。详见审计第 6 节。

### 2026-12-27 Obsidian 内核 1.15.1 → 1.16.2

- **内核升级**：官方 `obsidian-1.16.2.asar.gz` 经 SHA-256 与钉住证书的 RSA-SHA256
  双验证；原始 asar 25,644,201 B，app.js 3,805,469 B、main.js 232,328 B。1.15.1
  回滚条目继续保留在 `scripts/obsidian-artifacts.json`。
- **全锚点重锚**：18 个文本锚点中 15 个失配、3 个存活（删除对话框文案、PDF 画布上限、
  secretStorage 兜底）。vault 换仓改为 1.16.2 的共享 `CS(o)` 单点补丁，覆盖 drawer、
  drawer header 新按钮与 settings 下拉三处；`app://` MIME 补丁与 PDF 模块 worker 按新
  混淆名重锚。`pdf.js` 三件及 `version.json` 经逐字节比对仍为 5.3.34，与 1.15.1 相同。
- **插件安装完整性（NF-015）**：1.16.2 市场安装走 `V3e(o,t)`；`kge()` 只是受管插件
  仓库的读取（`store.read`），不改它。补丁保留上游 `rr()/yMe()` 对抛错请求的代理重试，
  并在 `V3e` 内按真实 `oz/az` 变换解析校验 main.js；解析失败再经 release proxy 重试
  一次，仍失败则抛带标记的“下载不完整”错误，不写盘。加载失败臂保留 1.16.2 新增的
  `failedLoads.add(e)` 记账。
- **渲染补丁 rev 250 → 251**：`touch-mode.js` 发布 `window.__ohsidianApp` 供 vault 路由
  使用；引擎版本 shim 保持 28.2.3，新增的 `to>=37` 分支与既有 `to>=29` 分支在引擎上
  恒 false，不抬高。
- **门禁**：`verify-asar` 同步全部重锚点；`verify-plugin-install` 的 NF-015 行为门禁改为
  驱动 `V3e`（真实 `oz/az` 常量、代理重试一次、截断拒绝、styles HTTP 错误容忍、普通
  网络错误原样传播）；新增 `failedLoads` 臂、安装失败文案与 `kge` 未被误改的断言。
- **验证**：`STATIC_CONFIRMED`（旧表 18 个锚点中 15 失配、3 存活；重锚后新脚本为
  10 个 app.js + 7 个 main.js 锚点，全部命中且唯一；pdf.js 三件与 1.15.1 逐字节相同）+
  `UNIT_TESTED`（`verify-asar` 238 条 OK、0 FAIL；`verify-plugin-install` 全绿）+
  `BUILD_VERIFIED`（本地 release HAP 146,316,443 B，sha256
  `e8f0bd4640b96b48a3270e68652950e13f6dc0a9935e898b0230f7abf1f8bce3`；包内
  `obsidian.asar` 与工作树逐字节一致，versionName/versionCode 为 2.4.0/2040099）；
  `DEVICE_VERIFIED` 待真机按内核升级回归清单执行。

### 2026-12-26 平板窗口模式切换越界

- **窗口模式关闭后小窗越界**：WMS 把 FLOATING 小窗驱逐成 FULL_SCREEN 的事件若落在
  200ms 形态迟滞内，`ohsidianApplyWindowMode` 走 clamp（对 FULL_SCREEN 是 no-op）；
  迟滞到期后窗口已是 FULL_SCREEN，WMS 拒绝 resize，驱逐留下的坏矩形驻留。现在
  `WebAbility` 在 PC 模式关闭后 3 秒内对 FULL_SCREEN 驱逐事件立即做整屏校正，并在
  pcmode 观察者侧覆盖“驱逐先于观察者”的事件序；`WindowShapeMachine` 增加一次性
  `pcModeLeftPending`，把驱逐落位为 `TOUCH_FULL`，2in1 不受影响。
- 证据状态：`STATIC_CONFIRMED`（源码、规格与 release 源断言）；真机复现矩阵（自由多窗
  进出、自由多窗内 maximize、F11 沉浸、PC 模式方向切换、最小化后关模式再点开、2in1）
  待执行，未取得 `DEVICE_VERIFIED`。

### 2026-12-27 Issue #3 分屏支持声明与退出形态

- **分屏支持声明**：EntryAbility、BrowserAbility、StatelessAbility、TaskManagerAbility
  四个用户可见 UIAbility 显式声明 `supportWindowMode: ["fullscreen", "split", "floating"]`；
  HideKeeperAbility、targetSdk 与最小尺寸不变，仍保留触摸启动的
  `WINDOW_MODE_FULLSCREEN` 与 `processMode` 以便单变量真机验证。
- **退出分屏后的形状回归**：触摸平板在 PC 模式关闭且不在自由多窗时，形状机收到来自
  窗口族的 `FULL_SCREEN` 统一回到 `TOUCH_FULL`，同时覆盖 PC 模式关闭驱逐与系统分屏退出；
  删除仅覆盖前者的 `pcModeLeftPending`，后续 FLOATING/MAXIMIZE 毛刺可再次触发整屏自愈。
  2in1、PC 模式内与自由多窗内仍保持窗口形状。
- **构建阻塞**：修正 `WebAbility` 局部 `window` 遮蔽 `@ohos.window` 导致的 ArkTS 编译错误，
  用模块常量保存 `FULL_SCREEN` 状态值。
- 证据状态：`STATIC_CONFIRMED` + `UNIT_TESTED`（形状机 20 checks、窗口决策 69 checks、
  release 断言）+ `BUILD_VERIFIED`（本地 release HAP 145,386,652 B，sha256
  `dace3885…932a73`，包内清单已核对）。根因排序、菜单恢复、分屏 pane 的 MAXIMIZE 上报
  语义仍待真机；E2、BUG-2 短忆守卫与 E3 日志未合入，未取得 `DEVICE_VERIFIED`。

## 2.4.0（正式版）

`versionCode 2040099` · Obsidian 1.15.1 · 渲染补丁 `rev 250` · 内核 `ink rev 64` · pandoc rev 214

---

### 2026-12-22 正式版

- 汇总 2.4.0-rc.1 至 2.4.0-rc.3 的全部变更，作为 2.4.0 首个正式版发布。
- **Release 同时发布 HAP 与本地安装 APP**：`build-release` 在 tag 流水线中调用
  `build-local-app`，把 HAP 与 Developer ID 签名的本地安装 APP 合并到同一个
  GitHub Release。GitHub Release 附件为每个 `.app` 单独的 `.app.zip`（每个 zip 只含
  一个 `.app`）；OSCA 镜像目录提供解压后的 `.app`，校验文件按实际文件生成。
- **本地安装 APP 外层容器签名修复**：首次发布的 `.app` 只签了包内 HAP，真机安装提示
  “未签名 / 不知名开发者”；`build-local-app` 现在用同一 Developer ID 证书/Profile 对
  `.app` 容器再次签名，并重新生成 v2.4.0 的 `.app.zip` 与 OSCA `.app`。
- **本地安装 HAP 签名块 V3 修复**：`-compatibleVersion` 的语义是最低兼容 API 版本，
  此前把 `6.0.2(22)` 截成大版本 `6`，导致内层 HAP 落到设备不认的旧版 V2 签名块、
  codesign 数据缺失；现象是能安装但白屏。现在使用 API `22`，并对每个签名后的 HAP
  断言 `version: 3`。
- **ACL 提示**：Developer ID Profile 的 `allowed-acls` 为空，桌面目录/剪贴板/持久化
  读取会降级；这不是白屏原因，需在 AGC 单独申请 ACL。
- 本地安装 APP 要求 HarmonyOS PC 7.0.0.130 SP7+、应用市场 7.10.1.300+；
  首次安装前在“设置 > 隐私和安全 > 高级”打开“允许来自非应用市场的应用”。
- 证据状态：`STATIC_CONFIRMED`（版本号、Release 集成、`.app.zip`/OSCA 方案与门禁）；
  本地安装 APP 流水线在 rc.2 手动构建已产出 `.app`，包内 HAP 通过
  `hap-sign-tool verify-app`；`v2.4.0` tag 构建已产出 HAP/APP，GitHub Release 已发布
  HAP + `.app.zip` + 校验文件（发布状态经 GitHub API 核实）；外层容器签名修复后真机已能
  安装但白屏，查到内层 HAP 签名块为 `version: 2`；V3 修复后 Release `.app.zip` 已重新
  上架（API 核实，资产 digest 更新），用户确认修复后安装正常（`USER_ACCEPTED`；未附
  hilog，未新增正式 `DEVICE_VERIFIED` 记录）。

## 2.4.0-rc.3（窗口记忆、本地安装与身份修复）

`versionCode 2040003` · Obsidian 1.15.1 · 渲染补丁 `rev 250` · 内核 `ink rev 64` · pandoc rev 214

---

### 2026-12-22 版本与内核补丁号

- `versionName` 2.4.0-rc.2 → 2.4.0-rc.3，`versionCode` 2040002 → 2040003；
  内核补丁号 `ink rev 63 → 64`，渲染补丁 `rev 250` 不变。
- 证据状态：`STATIC_CONFIRMED`（版本/文档/门禁对齐）+ `BUILD_VERIFIED`（本机 release HAP，
  Obsidian 图标；本地 signed 为 DevEco debug profile）；未新增 `DEVICE_VERIFIED`。

### 2026-12-22 入口 Ability 名称修复

- **安装/启动显示名**：`electron` 模块的 `EntryAbility_label` 由模板遗留值 `Electron`
  改为 `OHsidian`（base/en_US/zh_CN 三套资源），安装器与桌面不再显示 `Electron`。
- 证据状态：`STATIC_CONFIRMED`（源码与资源引用核对）；未在本轮真机复验。

### 2026-12-21 审计修复

- **窗口记忆化**：窗口越界钳制改为只平移并保留用户尺寸（8 像素内偏差不纠正）；
  任何窗口大于显示区时缩到显示区（含 `browser2+`，2026-12-21 审计后修正）；重复注释清理。
- **窗口计数**：`windowCount` 只统计真实浏览器窗口（不含嵌入式/弹窗代理），窗口关闭后
  重新派生并写回；避免单窗会话被误判为多窗而丢失身份/insets/decor。
- **引擎启动参数**：移除发布 argv 中的 `--inspect`；用户层 `ohsidian-flags-user.json`
  改为开关白名单；外部 Want 的 `startUri`/`uri` 与热启动 `cmdArgs` 不再能注入
  Chromium 开关；`appId` 只接受 `--app-id=<id>`。
- **外部链接**：`FileManagerAdapter.openExternal`/`openUrlInDefaultBrowser` 接
  scheme 白名单（后者仅 http/https）。
- **日志脱敏**：`onNewWant`/`onAcceptWant`/`LaunchHelper` 不再打印完整
  `want.parameters`，`emitSecondInstance` 只打参数数量，KVStore 不再打印写入/读取的 value（key 名仍保留）。
- **正确性小件**：系统浮窗 `adjustBounds` 不再改写入参并改用每侧边框公式，
  浮窗表倒序删除，缩略图重试定时器纳入页面清理。
- **快捷方式元数据**：KVManager 按当前 bundleName 初始化并等待写入结果，
  不再在写入缺失时向引擎返回成功；AppWindowAdapter 构造时同步解析
  bundleName，避免启动早期窗口创建带错 bundle。
- **发布链路**：mirror 固定 rclone 版本并校验 SHA-256、`rclone obscure` 密码走
  stdin；全部第三方 action pin 到 commit SHA；`mirror-release.py` 入口校验 tag；
  `gen-build-profile.js` 用 `JSON.parse` 取代 `eval`；`ensure-obsidian-asar.mjs`
  在缺少 `@electron/asar` 时 fail-closed。
- 证据状态：ArkTS/启动参数与窗口改动为 `STATIC_CONFIRMED` + `BUILD_VERIFIED`（2026-12-21
  debug 与 release 构建通过）；CI 脚本改动经仓库门禁与自测，未在 GitHub Actions 实跑；
  尚未取得 `DEVICE_VERIFIED`；`setBounds` 单位换算、密度闩锁修复与切仓几何落盘仍待真机取证后处理。
  （窗口记忆化的冷启动恢复另见下一节，已取得限定范围的 `DEVICE_VERIFIED`。）

### 2026-12-21 窗口记忆化（冷启动恢复）

- **根因**：从桌面图标冷启动时系统先创建 ability 窗口，引擎的
  `Create Electron BrowserWindow for external instance` 随后才接入；引擎构造参数里的
  记忆矩形不会移动这个既有窗口。上一提交的 M-1 clamp 只阻止越界窗口被缩成 80%，
  不负责把记忆矩形写回窗口（真机：关闭前窗口实际几何为 `353.987,290.196`，引擎状态
  文件存成 `353,290 861x645`；重开却回到系统恢复的 `302,181`）。
- **保存**：`scripts/update-obsidian.mjs` 注入的主进程补丁在窗口 resize/move 后 250ms
  落盘 `<vaultId>.json`；任务管理器划掉 / `aa force-stop` 不触发 BrowserWindow close
  时也能保留最后位置。优雅关闭会删除 `windows[browser1]`，删除前先把精确 DIP 矩形
  存入 `ohsidian-mode.json` 顶层 `lastPrimaryWindow`。
- **恢复**：`WebAbility` 在 `loadContent` 前捕获活动仓库状态与上一会话的精确矩形，
  `loadContent` 后约 500ms 仅对主窗、窗口形态、`FLOATING/SPLIT` 恢复；触摸整屏、
  `MAXIMIZE`/`FULL_SCREEN` 不参与。精确矩形优先取启动前 `windows[browser1]`
  （强杀路径）或 `lastPrimaryWindow`（优雅关闭路径），只有与 `<vaultId>.json`
  偏差 ≤6 DIP 时采用。
- **恢复侧防漂移**：引擎保存的 DIP 对 x/y 向下取整、对 w/h 向上取整；恢复时优先使用
  上述精确 DIP，尺寸偏差 ≤8 像素时只移动不缩放，避免每次启动增长/偏移。
- 证据状态：`STATIC_CONFIRMED` + `BUILD_VERIFIED` + `DEVICE_VERIFIED`（限
  BKY-W10 / 平板 PC 模式 / 单窗，2026-12-21：正常 X 关闭后重开、`aa force-stop`
  后重开均恢复到关闭前的同一 DIP 矩形；连续 3 次冷启动位置与尺寸无漂移）。
  触摸整屏、2in1、外接显示器与切仓场景未真机复测。

### 2026-12-22 本地安装 APP（Developer ID）

- **本地安装 APP 流水线**：新增独立 `build-local-app` workflow，使用 Command Line Tools
  26.0.1 构建 HAP，再用 SDK 的 `hap-sign-tool` 以 Developer ID 证书/Profile 签名，最后由
  SDK 打包工具的 installer 模式生成 2in1 本地安装 `.app`。本地安装构建从 `web_engine`
  清单移除 `SYSTEM_FLOAT_WINDOW`，避免申请与笔记应用场景不匹配的受限 ACL；现有 HAP 发布
  流程不变。rc.3 阶段产物先上传 workflow artifact；正式版由 `build-release` 统一挂载到同一 Release。
- **应用元数据**：`vendor` 改为 `PCFXPCFX`。
- 证据状态：`STATIC_CONFIRMED`；GitHub Actions 首次手动构建、Release 挂载与真机侧载验证
  待完成（尚未取得 `BUILD_VERIFIED` / `DEVICE_VERIFIED`）。

## 2.4.0-rc.2（PC 窗口、权限与诊断修复）

`versionCode 2040002` · Obsidian 1.15.1 · 渲染补丁 `rev 250` · 内核 `ink rev 63` · pandoc rev 214

---

### 2026-12-20 诊断与发布修复

- **2in1/PC 窗口形态分类**：2in1 纳入窗口形态（caption/clamp 走窗口形态）；PC 模式与 2in1
  下的形状机启动种子/内部状态按窗口形状落态（FREE_FLOAT/SPLIT/MAXIMIZED/FULLSCREEN）。
  E9 `allow*` 五守卫目前没有调用者，真实命令守卫仍在 `AppWindowAdapter.isTouchRegime()`；
  F11/窗口尺寸记忆不依赖形状机（clamp 只负责越界纠正）。
- **首次安装文件夹权限**：首启请求文档目录权限（结果持久化，拒绝后不再重复弹窗），
  授权后默认仓库落在 Documents；权限理由与 usedScene 同步修正。
- **Emoji**：默认字体栈加入 `HMOS Color Emoji`，不再依赖系统兜底。
- **Obsidian 内核显示**：设置 → 诊断与通用诊断共用 `ohsidianObsidianVersion()`；
  当 `window.app.version` 尚未就绪时回退到 `@electron/remote.app.getVersion()`，
  不再显示“未知”。
- **Pandoc 同步调用**：补齐 `execFileSync` 拦截；`execSync`/`execFileSync`/`spawnSync`
  对 `pandoc --version` 直接返回内置版本，避免插件版本探针落入真实 `execve` 而在强沙箱
  EPERM；同步转换仍返回明确的“只支持异步”错误。
- **发布链路**：mirror 在 checkout 前解析 tag 时显式传 `--repo`；恢复
  `ohos.pack.compressLevel=standard`，并在 `verify-release` 增加回归断言。
- 证据状态：`STATIC_CONFIRMED` + `UNIT_TESTED` + `BUILD_VERIFIED`（本机 DevEco 编译）；
  本轮不宣称新的 `DEVICE_VERIFIED`。

## 2.4.0-rc.1（Electron 40 基座 + 窗口状态机 + 审计修复）

`versionCode 2040001` · Obsidian 1.15.1 · 渲染补丁 `rev 248` · 内核 `ink rev 63` · pandoc rev 213

> 目标正式版 2.4.0；本 RC 是 Electron-OH v40.0.1（Chromium 144 / Node 24）基座上的首个预发布。
> 证据状态见本节末尾；未移植项见“分支差异与未移植”。

---

### Electron 40 / Chromium 144 基座

- 引擎升级到 Electron-OH v40.0.1（Chromium 144.0.7559.76 / Node 24.11.1），三只原生库与
  `scripts/native-libs-manifest.json` 对齐；`compatibleSdkVersion` 保持 6.0.2(22)，
  `targetSdkVersion` 保持 6.1.1(24)。
- 旧引擎 workaround 按 `ENGINE-NOTES` / `scripts/branch-scope.json` 记录；未移植项不得在
  发布说明中声称已实现。

### 2026-12-20 二轮审计修复（rev 248）

- **workflow 注入门禁补强**：`verify-workflows` 能识别带注释/缩进/引号键/anchor 的 YAML
  块标量，并拒绝 alias；CI 每次自动 self-test；`mirror-release` 的 tag 校验与
  `release-version` 统一为 RC 1..98。
- **身份残余（WIN-01）**：ArkTS 发布 live `windowCount`，多窗会话中不再信任唯一陈旧条目；
  `readInsets`/`applyWindowDecor`/native 身份继续严格走可信条目。键盘保留聚焦窗口的唯一
  非零 IME 回退（Round-99），后台窗口保持 0；该例外已写入 `WINDOW-BEHAVIOR §7`。
  `verify-window-machine` 扩到 69 checks。
- **sidecar 坏文件（WIN-02）**：`readRendererStateInfo` 区分缺失/损坏/数组；损坏的
  `ohsidian-renderer.json` 先移存为 `.corrupt-<time>-<rand>` 再重建；数组 state 写入被拒绝，
  `BackPressBridge` 也拒绝数组 JSON。`verify-mode-file` 扩到 19 checks。渲染层↔渲染层 RMW
  仍作为已知残留记录。
- **WMS 代际（WIN-03）**：bars epoch 只在派发请求或期望状态变化时递增；普通 poll 不再作废
  正常完成回调。
- **版本/发布文案**：`release-version` 自测覆盖历史 `v2.3.0` 旧构建号的拒绝路径；RC 风险块
  从 `native-libs-manifest.json` 读取引擎名，不再写死“Electron 大版本更新”。

### 2026-12-19 审计修复（并入 rev 248；未单独提交 rev 247）

- **发布 workflow 输入安全（CI-01/02/03）**：`workflow_dispatch` 的 CLI URL 与 tag 改为经 env
  传入并校验；`HARMONYOS_CLI_SHA256` 改为必填，release tag 不可绕过；新增 `verify-workflows`
  门禁禁止 `run:` 正文内联 GitHub 表达式。
- **窗口身份（WIN-01）**：去掉 `document.hasFocus()` 直接信任分支；多窗口同尺寸或 size miss
  歧义时 mode 为 `ambiguous`、身份不回显；`readInsets`、`applyWindowDecor`、
  `resolveKeyboardEntry`、native window id 等统一走可信身份入口。`verify-window-machine` 新增窗口身份与歧义回归测试。
- **mode 文件并发（WIN-02）**：渲染层独占字段拆到 `ohsidian-renderer.json`；临时文件名唯一，
  写入后回读校验 JSON 再 rename，失败不回退直接覆盖；`BackPressBridge` 读取 sidecar 的
  `override`/`backAck`。新增 `verify-mode-file` 渲染层 sidecar 测试。
- **异步 WMS 缓存（WIN-03）**：布局全屏、系统栏与恢复链加入 epoch，过期完成回调不再覆盖
  新状态缓存。
- **版本规则边界（REL-01）**：稳定版 `base+99` 规则只适用于新 tag；历史 tag 不重打。


### 自审更正（2026-12-14 · Round-21，rev 246）

- **撤销 B-01**：rev245 的「非主窗写入前再读共享字段」基于不可达前提——ArkTS 写者都在
  同一 UI 线程同步执行，不存在读→写→写回交错；该补丁还会把本 pass 刚清掉的
  `focusedWindow` 复活。真实跨进程竞态（渲染层整文件读-改写）与中期 sidecar 方案在
  `WINDOW-BEHAVIOR` §7 如实披露。
- **B-02 身份信任表**（2026-12-19 rev247 收紧为仅单条目/唯一尺寸；见上节）：仅当本窗有焦点、唯一窗口、或唯一尺寸匹配且尺寸确实相符时才采用
  `windows[id]` 条目；同尺寸/尺寸门 miss 歧义时保持当前布局（常规路径不再退回主窗共享模式，
  避免把后台 popout 翻成触摸布局），且不回显推送身份。同时修复
  `resolveGeometry↔focusedEntry↔resolveWant↔resolveSystemMode` 的递归（尺寸 miss 时
  1.6k~2.9k 层、每次 10~64ms、结果取决于栈溢出落点）。
  当时残留（rev247 收紧；rev248 补 windowCount）：焦点窗口拿不到可信条目时仍回落到共享 `systemMode`；trust 表只覆盖
  `resolveSystemMode`/`ohsidianOwnWindowId`，`resolveGeometry` 的 insets/decor/keyboard/
  native 身份消费者仍可能经 `focusedEntry` 回退（见 archive §52.5）。
- **撤销 B-04**：500ms 回归稳定窗随 reload 丢失、新页面立即应用，无法减少 A→B→A 重载；
  原门禁只测了 helper 传参。A→B→A 双 reload 作为已知权衡明示，根治需延迟 reload 或局部重排。
- **多窗口死条目**：关闭/舞台销毁删除自身 push 信号与 `windows[id]`/`focusedWindow`；主窗
  每进程首次 pre-load 清理死 `windows[]` 条目、旧 probe/dbg 字段与残留信号（真机
  2026-12-14：仅 1 个活窗，`windows[]` 却有 3 条，旧 probe 字段自 2026-10-18 残留）。
- **校准因果门收紧**：push 信号增加每舞台 `nonce`，渲染层回显 `pushId+pushNonce+pushSeq`；
  无因果字段的上报一律不学习（删除时间戳兜底）；`seq` 仅在信号写成功后提交。歧义窗口最坏
  暂停校准（安全方向），不会用别的窗口几何学习。
- **BOM 与坏文件**：模式文件读取在 renderer / `BackPressBridge` / main-process 全部容忍
  BOM；`ohsidianReadJsonFile` 对「存在但解析失败」抛错，读改写路径中止写入而不是用 `{}`
  覆写；`BackPressBridge` 不再覆写不可读的模式文件。`ohsidianPublishSystemMode` 遇到损坏
  mode 文件时先移存为 `.corrupt`（失败则跳过发布）再重建；`ohsidianRecordCaptionCapability`
  与 renderer `ohsidianWriteUiPrefs` 对损坏 prefs 拒绝落盘（内存中的 capability/latch 仍更新）；
  `pandoc-wasm` 的 mode 读取补 BOM 容忍。
- **frameStyle 生效链补全**：新增独立 1s `ui-prefs` watcher（仅可见时，空闲不回退），
  最坏约 2s（rev244 只改重发布，ArkTS 空闲仍 5s，实测最坏约 6s）。
- **评审后补修（Round-21b）**：`resolveWant` 返回 null（歧义/未知 override）时取消已 arm
  的布局翻转，旧目标不再在 300ms 后落地；`ohsidianSweepStalePushSignals` 按 live proxies
  过滤，不再误删活 popout 的信号；移除死方法 `ohsidianKeepSystemTitleButtons`。
  当时残留（rev247 收紧；rev248 补 windowCount）：`ohsidianOwnEntryTrusted` 的焦点/单条目捷径在焦点标记滞后或自身条目
  缺失时仍可能信任兄弟条目；未在无真机证据下改 `resolveGeometry` 的 focus/position 排序与
  trust 语义（详见 archive §52.5 与 `WINDOW-BEHAVIOR` §7）。
- **文档与门禁**：规格/行为表按 rev244~246 对齐；D-2「单一写者」限定为主窗路径；
  `verify-window-machine` 扩到 49 checks（含身份/歧义/递归边界、生产常量与 null-want
  取消 pending），`verify-asar` rev 246，`verify-release` 断言更新（含坏文件保留、sweep
  live-proxy、死方法移除）。


### 窗口总状态机规格 v2.0 落地（2026-12-13）

- 引擎 `SetUseNativeFrame` 降为**请求**：适配器不再自行写系统装饰，主窗路径的装饰写入只剩
  主入口一处（规格 F10/D-2），去掉「双谓词镜像 + 装饰纪元」过渡协议。
- 布局切换不再固定等 2 秒：目标值与窗口几何各稳定 300ms 即应用，2000ms 仅作硬上限；
  常规一次窗口操作最多一次重载（快速 A→B→A 仍可能两次，规格 D-5/I2-9）。手动切换仍立即生效。
- 视口校准改为**因果门**：ArkTS 每次推送写 `ohsidian-push-<id>.json`，渲染层在视口上报中
  回显 `pushId/pushNonce/pushSeq`，校准只学习「已看到本阶段最新推送」的上报（规格 D-6；
  Round-21 收紧为三元组全匹配并删除时间戳兜底）。
- 边框样式生效延迟从最长约 6 秒降到约 2 秒（渲染层重发布 5s→1s + Round-21 独立 1s
  `ui-prefs` 轮询，规格 D-8）。
- 「隐藏系统状态栏」说明改为「全屏与最大化时生效；自由窗口不适用」（规格 B3/E-3）。
- 设计规格入库：[WINDOW-STATE-MACHINE-v2](WINDOW-STATE-MACHINE-v2.md)，含决策表、
  转换剧本与 18 行回归矩阵；落地记录见文末。


### 新增提交审计修复（2026-12-13 · A 系列）

- 多窗口模式文件改为**单所有者**：只有主窗口写共享的布局模式/主题/insets，弹 out 窗口只写
  自己的窗口条目；渲染层按自己的窗口条目决定布局。修复"触摸全屏下打开 popout 约 2 秒后
  主窗口被翻成桌面布局"，同类的系统栏颜色写入也加了守卫。
- 仓库迁移保存超时时提供**显式逃生口**：对话框询问"仍然迁移（只复制已保存到磁盘的内容）"
  或取消；显式保存失败仍硬中止，不复制。
- 视口校准只学习**本窗口推送之后**产生的渲染层上报（按上报自带时间戳），慢重载时不再用旧
  几何学习；视口上报文件读取容忍 BOM，读取失败不再静默（每 10 秒一条 warn）。
- 窗口形态迟滞计时器在舞台销毁时清理，避免重建后的新窗口被旧回调多 apply 一次。
- 门禁：`verify-release` 新增"分支范围条目不得被 CHANGELOG 声称已实现"断言，
  `verify-native-libs` 的 LFS 指针失败文案修正。


### 源码审计修复（2026-12-13）

- 仓库迁移：编辑器保存失败或超过 3 秒未完成时**中止迁移并提示**，不再复制半写入的文件
  （旧实现把保存失败当成功、超时后继续复制）；目标目录为空但已存在时，先复制到同级
  staging 目录并校验文件数与总字节，成功后才合并，失败只清理本次产生的副本。
- 删除文件：仓库内目录符号链接指向仓库外部时**拒绝删除**并报错（旧实现只做字符串前缀
  检查，可被中间目录链接绕过，把仓库外文件移进回收站）；回收站底层同步抛错不再被
  吞成"删除成功"。
- 设置 → 常规 新增只读说明「插件密钥存储（明文）」：引擎无系统密钥库，插件 Token 以
  明文保存，应用沙箱不等于加密（[SECURITY](SECURITY.md)）。
- 门禁：新增 `verify-safety`（文件安全行为测试）与 `check-version-drift`（版本 / 补丁 rev /
  原生库清单 / 文档一致性）；`verify-native-libs` 改为读取
  `scripts/native-libs-manifest.json`，与 v40 基座的 3 只 `.so` 对齐（此前仍写旧五库清单，
  正确工作树上门禁也会失败）。
- 发布门禁按分支范围核验：`rebase/electron-oh40` 未移植的 main 功能（Issue #2 输入法
  记账、S-04 表面就绪门）登记在 `scripts/branch-scope.json`，`verify-release` 输出明确
  WARN 并禁止发布说明声称已包含；删除声明或文档说明即恢复为失败。


### 自由多窗与边框（回归审计专项）

- 自由多窗来回切换后内容视口每轮重新校准：进入时的「内容比窗口小 15%」与退出时的
  「内容超出屏幕 18%」不再从第二次起永久化；退出后若因事件次序抢先推送也会自愈。
- 进入/退出自由多窗的状态切换不再带上一形态的校准系数，先发无系数矩形再校准。
- 边框样式为「隐藏/Obsidian 风格」时，自由窗内始终保留系统标题栏（拖动面 + 最大化按钮），
  不再出现「窗口没有标题栏、拖不动」；最大化还原后标题栏会重新断言。
- 「隐藏系统状态栏」在最大化窗口内开关来回可恢复，不再丢失最大化状态与三键。
- 密度兜底记住自由窗档位：在自由窗内调过显示 DPI 后，下一次进入仍能识别。
- 偏好文件读取统一容忍 UTF-8 BOM，边框样式/按钮/状态栏开关改动即时生效。
- 发布目标保持 `targetSdkVersion 6.1.1(24)`；26.0.0 与子窗相对定位两项实验改动已回退。



### 分支差异与未移植

- **本分支未移植 S-04**（main 分支的 SurfaceReady 表面就绪事件门）：v40 壳的启动就绪由
  `WebWindowNode.onSurfaceChanged` 上报、引擎自管首帧。状态见 `scripts/branch-scope.json`
  与 [ARCHITECTURE](ARCHITECTURE.md)「分支差异」，发布说明不得声称已实现。
- Issue #2 输入法候选段记账在本分支未移植（`scripts/branch-scope.json`）；发布说明不得声称已实现。

### 证据状态（本 RC）

- `STATIC_CONFIRMED`：rev248 的 workflow、ArkTS、renderer、文档改动及 mode/WMS 静态断言。
- `UNIT_TESTED`：`verify-window-machine` 69 checks、`verify-mode-file` 19 checks、
  `verify-workflows` self-test、`verify-release`/`verify-asar`、`release-version`/`mirror`
  self-test（本机结果）。
- 未完成：`BUILD_VERIFIED`（本机无 HarmonyOS SDK/hvigor，未构建 HAP）；`DEVICE_VERIFIED` /
  `USER_ACCEPTED`（窗口身份/键盘/insets、多窗口时序与 WMS 异步链需真机矩阵）。ArkTS 代码尚未
  本地编译，需由 CI/真机验证。

## 2.3.0（弹窗接管 + 启动/窗口审计修复）

`versionCode 2030000` · Obsidian 1.15.1 · 内核 `ink rev 63` / touch `rev 220` · pandoc rev 213

---

### 页面样式弹窗（默认开启）

- `<select>`、`input[type=date|datetime-local]`、`input[type=color]` 统一改用 Obsidian 菜单层，
  跟随主题、无白底子窗；默认开启，设置新增「恢复系统默认弹窗控件」开关（默认关闭，开启即退回引擎原生控件）。
- 取色器：新增 native bypass（逃生项不再被自身 capture 拦截）与可见性门（隐藏/程序化颜色输入交还引擎 picker），
  修复"系统取色器没反应/桌面模式选色不生效"。
- 日期：新增月历层 + datetime 时/分步进，提交写 `YYYY-MM-DD` / `YYYY-MM-DDTHH:mm`；分钟显示与提交值一致。
- 定位：按渲染宽度钳制左右边界（修复颜色板右缘越界）、visualViewport 上下翻转、按侧 max-height；
  层内滚动独立（touch-action:pan-y），窗口滚动不再误关弹层；层开时吞掉 Enter/Space/方向键避免双弹层。

### 启动与窗口

- S-01：documentsDir/pandocDir/字体/沙箱发布移到 loadContent 后首个宏任务，离开首帧关键路径。
- W-01：窗口监听注销补齐 `windowTitleButtonRectChange`（审计 F-1）；S-03 字体指纹跳过；S-05 last-active 缓存；W-02 合并写。
- F-9：`FLOATING` 从 TOUCH_FULL 保持 TOUCH_FULL（与规格一致，触摸态失守自愈恢复可达）。

### 审计修复（增量审计 v2.0）

- F-6：pandoc 主进程不再 require/fork 渲染层给的路径，改为自解析安装包内 pandoc 资源并做 realpath 越界校验；
  诊断探针不再有 fork 副作用。
- F-8：pandoc-wasm 锁缺失/损坏不再静默重写，必需条目缺失直接失败（仅 `--update-lock` 可重写）。
- F-13/F-14：`--extract-media` 媒体路径做目录包含校验；无 `-o` 时 stdout 超过 8 MB 报错。
- F-12/F-15：工具进程退出/错误/调用超时都会唤醒等待者（10s 启动 + 180s 调用看门狗）；`end()` 立即启动，
  定时兜底 250ms→1200ms 并对迟到写入告警。
- F-16：ink rev 63——"当前视图没有手写层/准备中"属受阻提示，不再被「减少提示」静音。
- F-20：移除临时 toolbar 命中测试探针。
- F-23/24/25/26：verify-release 泛化 probe 断言（BRAT 两个状态除外）、verify-asar 固定 ink rev、
  release 模板不再把失败当成功（未捕获 rejection 直接失败）、删除对话框 trash-note 断言。
- IME：键盘 detach 的 `12800009`（input method client detached）由 ERROR 降为 info。
## 2.2.1（退格吞字修复）

`versionCode 2020001` · Obsidian 1.15.1 · 内核 `ink rev 62`

> 修 2.2.0 引入的输入法副作用：微信输入法手写态按一次退格会同时吞掉候选前的一个正文字
> （`测试今天天气不错` → `测今天天气不`）。根因仍在引擎桥面（无组字通道），本次是适配层钳制。

**修复**

- 真机事件流：一次退格 = `DeleteLeft(6) → InsertText(∅) → DeleteLeft(1) → InsertText(∅)×2 →
  InsertText("今天天气不")`。6 字候选携带 7 个删除量，多出的第 7 删在候选已删完、替换候选尚未
  写入时执行，于是删掉正文「试」。
- 适配层两处修正：① 空插入（组字边界标记）照常转发但**不再清空候选段记账**——此前恰好在这一步
  致盲；② 40 ms 窗口内「本段已删掉上一个候选（≥2 字）」后**丢弃后续删除**（日志
  `IME over-delete dropped`），单段最多丢 2 次，长按退格不受影响；独立开关
  `IME_OVERDELETE_GUARD_ENABLED` 可回滚。
- 新增事件级诊断日志 `IME_DEBUG_EVENTS`（默认关，只记长度与窗口状态、不记文本内容）。
- `verify-release` 的 IME 断言 11 → 13 项（过删钳制、空插入保记账）。

**仍需真机回归**：微信输入法「前缀 + 手写 + 退格」、连续退格、40 ms 内快速退格、小艺输入法对照、
手写堆叠场景不回归（清单见 [IME-BRIDGE](IME-BRIDGE.md) §4）。

## 2.2.0（Obsidian 1.15.1 内核 + Issue #2 输入法缓解）

`versionCode 2020000` · Obsidian 1.15.1 · 内核 `ink rev 62`

> 内核 1.13.7 → **1.15.1**（官方签名件，SHA-256 + RSA-SHA256 双验证）；
> Issue #2（手写输入法文字重复堆叠）在 ArkTS 适配层补候选段记账——**缓解，不是定谳修复**
> （根因在引擎桥面，见 [IME-BRIDGE](IME-BRIDGE.md)）。

**内核 1.15.1**

- 13 处 app.js + 6 处 main.js 文本锚点全部重锚（src-first + 应用后专用标记，漏打即门禁失败）。
- 新增 `nativeTheme` 一行兜底：1.15.1 首窗路径读 `shouldUseDarkColors`，本引擎主进程无该模块。
- 插件安装完整性按 1.15.1 形态重写（下载合并进单一 `UEe()`，改为整函数替换）；`secretStorage`
  明文兜底、设置键去重、插件 require 判据同步重锚。
- 渲染层 Electron 版本常量保持 28.2.3，不抬高（29+ 会切到引擎未验证的路径）。
- asar 26.4 → 25.4 MB（HAP 约 −1 MB）；pdf.js 三件逐字节未变。

**Issue #2 缓解**

- **桥面 `DeleteBackward` 忽略数量**（2026-11-24 真机 HiLog 定位）：`deleteLeft(2)` 实际只删 1 个字符，
  候选每长一个字就残留一段（"我爱北京天安门" → `我 我我 我我爱 我我爱北…`）。适配层把删除展开为
  n 次单删（`imeDeleteBack`），n>1 时写日志 `IME multi-delete emulated: N`。
- ArkTS `IMFAdapter` 记账：40 ms 内"删除紧跟插入且同前缀"判为一次候选修订，先补足欠删再插入；
  只补欠删（≤12 字符），其它输入事件清空记账；`IME_SEGMENT_CORRECTION_ENABLED=false` 回滚。
- 记账状态放**模块级**（`IMFAdapter` 经 `Inject.getOrCreate()` 以 transient 作用域解析，实例字段会被
  重置、监听会重复注册）；含代理对（生僻字/emoji）的候选段跳过纠正，避免两种字符计数单位分叉误删。
- 需真机回归：手写逐笔 / 拼音英文键盘 / 退格后快速输入 / 移动光标 / 多窗口 / 生僻字与 emoji
  （清单见 IME-BRIDGE §4）。

**手写笔反馈（ink rev 62）**

- 常规操作（切工具、切视图、成形、选中、清除确认、自动写回 PDF）默认不再显示文字——结果本就在屏幕上；
  只在失败/受阻时提示。「笔尖点在界面上」的 20 秒 Notice 移除；设置项「安静反馈」改为「减少提示」。
- 首次用笔给一行上手提示（笔写画 · 手指操作界面 · 双击笔杆开工具条），只出现一次。

**门禁**

- `verify-asar` 6 个漂移标记同步 + 4 条新断言；`verify-plugin-install` 的 NF-015 改为对新 `UEe()`
  的行为门禁；`verify-release` 新增 ArkTS 记账断言。

## 2.1.1（内置 Pandoc 许可合规）

`versionCode 2010001` · Obsidian 1.13.7 · 内核 `ink rev 61`

> 在 2.1.0 的基础上补齐内置 Pandoc 的许可合规材料；功能与 2.1.0 一致。

**许可合规（本版新增）**

- 随包提供 **GPL-2.0 许可证全文**（`resources/resfile/pandoc/LICENSE-GPL-2.0.txt`），
  不再只有许可声明；
- 随包提供 WASI 运行时 `browser_wasi_shim` 的 **MIT 许可证全文**；
- `PANDOC-SOURCE.txt` 重写为完整第三方声明：三个组件（Pandoc 3.10 引擎 GPL-2.0-or-later、
  `pandoc-wasm` 封装 MIT、`browser_wasi_shim` MIT OR Apache-2.0）的版权/许可、Hackage 与
  GitHub 精确源码地址、两个 npm tarball 的 sha256，以及 GPL-2.0 第 3 条的源码提供声明；
- 项目 `LICENSE` 新增中英双语「第三方组件」一节，README / README_EN 的许可段同步；
- 组件仍随 HAP **内置**、离线可用，**无需用户下载**；发布门禁新增许可断言
  （漏带许可证会直接失败）。

**与 2.1.0 的关系**：功能完全相同；2.1.0 的 tag 已发布，许可材料随 2.1.1 一并发布。

## 2.1.0（内置 Pandoc 版）

`versionCode 2010000` · Obsidian 1.13.7 · 内核 `ink rev 61`

> 功能级版本：**不用弱沙箱、不用原生二进制，平板与 PC 都能用真实 Pandoc 导出**；窗口形态改为
> 显式状态机；插件链（安装完整性 / 安全存储 / 日志）与设置诊断一并落地，并把 2026-11-22 两轮
> 外部审计的发现修完。

**内置 Pandoc（新）**

- 随包内置官方 Pandoc 3.10（WebAssembly，`pandoc-wasm@1.1.0`，GPL-2.0-or-later）：
  Enhancing Export、pandoc 类插件调用 `pandoc` 时自动由内置引擎执行，**无需安装 pandoc、
  无需弱沙箱权限**；平板与 PC 同一构建。
- 设备引擎的 V8 是 jitless（渲染/主进程均无 `WebAssembly`），内置引擎改在独立工具进程以
  `--no-jitless` 执行；自检 version/html/docx 三项通过，工具进程崩溃不影响主界面。
- 限制：不能输出 PDF、不联网、只支持 Lua filter（可执行 filter 明确拒绝）；pandoc 的
  `execSync`/`spawnSync` 明确报"只支持异步"，其它命令的同步调用照常执行。
- 设置「Pandoc」分区：版本/状态/位置/宿主只读信息 + 外部路径（默认内置位置）+ 自检。

**窗口与形态**

- 新增三层窗口状态机（LayoutProfile / WindowShape / PublishMode）与不变量守卫：焦点窗决定
  发布者、切窗按形状重发布；2in1 最大化/分屏/浮窗不再误发布移动布局。
- 触摸形态忽略浮窗记忆尺寸、启动铺满；自绘/原生标题条二选一，不再两套按钮重叠。

**插件链**

- 触屏模式下依赖 Node 模块的插件不再"加载失败"（`require` 判据常量化，与桌面语义一致）。
- **插件安装完整性校验**：先下载并做与内核同级的语法校验，截断体不再落盘；已坏插件有专用提示。
- **`secretStorage` 明文兜底**（引擎无 `safeStorage`，对齐内核移动端语义）：BRAT 等 1.11.4+
  插件迁移不再静默失败、设置页正常注册（密钥以明文存本地，设置页会提示未加密）。
- 渲染层日志默认 error 级落盘（可切全量/关闭），插件失败不再黑箱。

**设置与诊断**

- 设置页底部新增 Pandoc / 诊断 / 日志三个分区（普通用户默认隐藏，用「显示高级信息」展开）：
  三个诊断（通用 / Pandoc / 插件）一次只跑一个，报告为纯事实「键: 值」格式。
- 路径只给复制按钮；日志捕获/详细日志开关 + 「运行日志 / 插件错误」选项卡。
- Pandoc 外部路径检查使用真实 `child_process` 直测 execve，并标明"执行面"（原始/内置接管）。

**审计修复（rev213）**

- pandoc hook 不再伪造非 pandoc 的 `execSync`/`spawnSync`（真实 errno 重新可见）；
- pandoc wasm 锁改钉解压后 wasm 的 sha256（跨 zlib 可复现），并修正下载包校验键名；
- 门禁升级为行为 + 补丁交互（7 项）；BRAT 未收录构建文案去罪化；docs 断链修复。

**已知问题**

- 内置 Pandoc 的插件级端到端导出（docx/pptx/epub）仍需真机确认；弱沙箱
  （`CUSTOM_SANDBOX`）仍需手动签名 + AGC 受限 ACL 审核，本版不涉及。
- 旧问题保留：退出前刚改名且此后再未书写的最后一笔可能丢失；同一 PDF 在第二个窗口的
  "恢复原始 PDF"需重开文档才同步。

## 2.0.1（插件修复）

`versionCode 2000001` · Obsidian 1.13.7 · 内核 `ink rev 61`

**插件（主要修复）**

- **触屏模式下依赖 Node 模块的插件不再"加载失败"**。原因是内核给插件的 `require` 只在"模拟移动端"时生效，
  白名单（仅 `obsidian` + CodeMirror/Lezer）之外的模块一律返回 `null`；而本移植的触屏模式正是靠模拟移动端实现的，
  于是插件 `require("fs"/"path"/"electron")` 直接抛错。本移植的渲染层有完整 Node，这个 `null` 属于误判，
  现已改为始终走真实的 `require`。
- 因此**同一批插件在触屏模式与桌面窗口模式下的加载语义一致**，不会再出现"一动模式插件全变"。
- 副产品：加载成功但设置页里懒加载 Node 模块的插件，设置页也不再空白。

**手写笔**

- 绘图工具（笔/荧光笔/橡皮/套索）激活时，笔尖点在界面上会给一次提示：笔尖只画不点界面，请用手指或切回「指针」。
  拦笔行为本身不变（掌托与误触防护依赖它）。

**已知问题**

- 仍然存在的插件失败面与模式无关：内核硬拒载名单（`settings-search`、旧版 `cmdr`/`obsidian-image-toolkit`、`better-pdf-plugin` 1.4.0）、
  deprecated 版本表、真正只在移动端工作的插件、以及依赖原生模块/未实现 Electron API 的插件。
- 关闭应用前刚改过文件名、且此后再未书写时，最后一笔仍可能在退出时丢失（计划下一版补 `beforeunload` 兜底）。
- 同一 PDF 在第二个窗口打开时，"恢复原始 PDF"只对执行恢复的窗口立即生效，另一窗口重开该文档后同步。

## 2.0.0（手写线首个版本）

`versionCode 2000000` · Obsidian 1.13.7 · 内核 `ink rev 60`

> 这是 1.4.2 之后的第一个正式版：手写线整体入库，并在发布前按两轮外部审计把回归与
> 文件安全问题全部修完（见下方"发布前修复"）。

**手写笔**

- 华为 M-Pencil 压力/倾斜墨迹，笔杆双击/轻捏。
- 笔记、PDF、内嵌 PDF、Canvas 四个表面书写；墨迹侧车存 `.obsidian/ohsidian-ink/`。
- 长按拉直、一笔成形（方形/椭圆）、套索移动/复制/删除、点预测、压感橡皮、只擦荧光笔。
- 掌托过滤与笔事件仲裁；关闭手写笔模式后 PDF 不保留任何叠层。
- PDF 标注写回真实注释（`/PolyLine`，可切 `/Ink`），离开 PDF 时按脏页批量写，首次写入前备份。
- 修复 PDF 写回整体左下偏移：不再重复减 CropBox 原点。

**发布与评测**

- 新增 18 场景手写回归评测与宣传素材流水线（`scripts/stylus-eval/`）。
- agent 探针构建独立为 `scripts/build-agent.mjs`，产物只进 `artifacts/agent/`，不混入 release。
- 性能探针里的 PDF 自动滚动改为显式开启，不再影响正常阅读。
- `verify-release` 保证发布 asar 不含设备探针。

**平板与窗口**

- 触摸形态忽略浮窗记忆尺寸，修复启动画面不全屏（窗口被记忆成 869×706 的问题）。
- 2in1 保持原窗口行为，不受触摸形态整屏校正影响。

**发布前修复（对比 1.4.2）**

- 鼠标与触控板：修复主窗、弹窗、内嵌窗里**滚轮与捏合完全失效**（手写笔改动误删了引擎唯一的手势转发通道）。笔迹书写仍不会拖动页面。
- 删除：插件直接调用系统回收站删掉的文件，不再因为"内容修改时间很旧"被清理逻辑当场永久删除。
- 切换仓库：旧仓库最后几秒的编辑与窗口布局先落盘再关窗，不再丢失。
- "恢复原始 PDF"：恢复动作本身不再可能截断当前 PDF；恢复后荧光笔不再从屏幕消失，注释可在下次书写时按需重建。
- PDF 写回：备份键不再串到另一个同名 PDF；两个窗口同写一个 PDF 不再互相覆盖；单页笔迹过多时明确提示而不是静默超时。
- 文件改名/移动：墨迹侧车迁移先等保存落定、写入改为原子替换，失败会提示，不再"墨迹凭空消失"。
- 内嵌 PDF：套索"副本"不再落到页面外（也不再写进 PDF 越界注释）。
- 模式文件：返回手势不再把键盘高度、窗口几何回退成旧值。
- 设置页开关：手写笔设置里的开关恢复为 Obsidian 自己的 `<label>` 结构，不会再出现"只能开、点不灭"。

**已知问题**

- 关闭应用前刚改过文件名、且此后再未书写时，最后一笔仍可能在退出时丢失（计划下一版补 `beforeunload` 兜底）。
- 同一 PDF 在第二个窗口打开时，"恢复原始 PDF"只影响执行恢复的那个窗口；另一个窗口需重新打开该文档才同步（无数据丢失）。
- 构建与发布内部：asar 安装改为"校验 → 备份 → 原子替换"，输出目录不再残留可被误打进包的备份文件（用户不可感知，记录备查）。

## 1.x 系列（平板适配）

- 窗口：layout fullscreen + 真实系统条 insets、触摸/桌面布局跟随系统、自由窗口钳制、
  标题栏与边框样式联动。
- 输入：键盘高度透传、格式化工具栏跟随输入法、触摸模式仓库切换。
- 外部内容：拖入即插入、跨应用文件取回、Share Kit 分享目标、碰一碰。
- 数据安全：删除进 `文档/OHSidianTrash/`，30 天自动清理，可恢复。
- 工程：`obsidian://` 深链、关闭自动更新、关闭 Release ArkGuard 混淆、CI 双图标发布。
- 性能：PDF 墨迹层按需分配、单页像素上限、pdf.js 真 worker；具体数据见
  [PERFORMANCE](PERFORMANCE.md)。

历史逐轮记录可从 git 提交历史追溯。
