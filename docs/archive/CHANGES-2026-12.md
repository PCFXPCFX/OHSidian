# OHSidian 变更记录（2026-12）

承接 `docs/CHANGES-2026-11.md`：格式、真机取证习惯（hilog / 模式文件 / 探针）、
六维审计标准（必要性/正确性/安全性/代码质量/架构/耗电性）不变。

## 第 1 轮（2026-12-06）：启动/窗口与弹窗两份审计的核验与落地

### 审计核验结论

| 报告 | 核验结论 |
|---|---|
| 《启动与窗口管理审计与改进 合并定稿 v3.0》 | S/W 22 项方向绝大多数成立且证据链可复核；**一处结论性错误**见下。其余按报告自身 §7 的"度量先行 / 禁新增定时器梯子 / 引擎推送永不去重 / 每个缓存必须带失效源"纪律筛选落地。 |
| 《弹窗控件审计与改造定谳 合并版 v1.1》 | 机制链、11 成员 4 载体、六病灶、方案 A（渲染层 DOM 弹层化）与代码一致，采信。唯一系统性偏差：正文行号取自 touch-mode.js **rev191**，仓库实际为 **rev213**（本轮后 214），行号整体后移，按内容而非行号核对。 |

**报告一 S-01.3 的错误**："`pandocDir` 字段全仓 grep 无任何消费者、可移出启动路径" 不成立。
渲染器 `ohsidianBuiltinPandocDir()`（`scripts/patches/touch-mode.js`）仍读 `mode.pandocDir` 作为内置
pandoc 路径（`ohsidianPandocProbeLines` 与 pandoc 自检共用），是活跃消费者。**因此未删除
`publishPandocDir`**；该函数仍应随 S-02 的启动段合并发布一起优化，而不是移除。

### 落地项

1. **弹窗接管（报告二方案 A 一期）**：`touch-mode.js` 新增通用原生弹窗拦截层。
   - `<select>` 下拉与 `<input type=color>` 不再走引擎子窗（白底矩形、引擎字体、错主题、≥150ms
     SurfaceReady 门、无键盘焦点），改为 Obsidian 自己的 `.menu` DOM 弹层：主题色/圆角/阴影/
     `--layer-menu:65`/字体全部继承 app.css。
   - 合法性门：disabled / multiple / size>1 / 0 option / aria-hidden / tabIndex=-1 / iframe /
     含 `manage-vaults`（hookVaultSelect 既有绕行）/ `data-ohsidianNative=1` 一律放过。
   - 交互合同：touchstart/mousedown/click/keydown 四通道 + 同一手势 700ms 去重；选中回写
     `select.selectedIndex` 后派发 `change`（Obsidian DropdownComponent 唯一合同）；颜色回写
     `value` + `input`/`change`。
   - 关闭路径：backLadder **新增首梯**（先于 modal，避免文档序把 Escape 交给 modal）、Escape、
     外部点击、resize/scroll/blur；body 定位 + 视口翻转 + max-height 滚动。
   - 失败安全：安装时自检（离屏 select 走 open→commit→change 全链），失败即自动关闭接管、
     回退引擎原生弹窗；ui-prefs `selectPopup:"native"` 手动回退；设置页新增「原生下拉框改用页面弹层」。
   - `OHSIDIAN_PATCH_REV` 213 → **214**；`verify-asar` 新增 8 条断言（接管安装/select+color 路径/
     backLadder 首梯/手动回退开关/rev214）。
2. **W-01（监听器注销）**：`WebAbility.onWindowStageDestroy` 现在显式 `off` 7 个窗口监听 +
   `windowStageClose`；`Index.aboutToDisappear` 注销页级 `keyboardHeightChange`。每项独立
   try/catch（1300002 是常态），避免窗口重建期旧窗事件串扰。
3. **W-02（热路径丢更新）**：新增 `updateModeFileAtomic`（重读 → 仅改自有字段 → 原子写，
   与渲染器 `patchModeFile` 同构）；`writeInsetsToFile` / `removeWindowGeometryEntry` /
   `publishFocusedWindow` / `publishSystemFontsInner` 改为合并写，不再用陈旧快照整文件覆盖
   `override` / `fontScaleOverride` / `backAck`。启动期一次性发布点仍为整文件写，与 S-02 合并
   发布一起做（先量化）。
4. **S-03（字体发布跨 boot 跳过）**：启动时先用一次 `getSystemFontList()` 计算指纹
   （家族数 + FNV-1a 名单哈希 + sdkApiVersion），与 mode 文件 `systemFontsFingerprint` 相同且
   `systemFonts`/`fontFiles` 在位时**跳过 154 次 `getFontByName` 与两轮描述符扫描**；命中日志
   `publishSystemFonts: fingerprint unchanged, skipping N family lookups`。写点改合并写并持久化指纹。
5. **S-05（onAcceptWant 同步往返）**：`WebAbility` 在 WINDOW_ACTIVE 记录 `lastActiveWidgetId`
   （xcomponentId），窗口离开 liveInstances 时清理；`WebAbilityStage.onAcceptWant` 优先返回该缓存，
   miss 才回落原同步 `kGetLastActiveWidget`（3s 级阻塞路径保留为兜底）。
6. **门禁**：`verify-release` 新增 6 条源码断言（W-02 helper+4 处调用、W-01 两文件注销、
   S-03 指纹、S-05 缓存），防止这些改动被静默回退。

### 未落地（及原因）

- **S-01 / S-02**（启动段整体后移、模式文件单次发布）：报告要求先落 HiTraceMeter 分段实测，
  且改动面在首帧门之前，按报告自身纪律留待拿真机数字后做。
- **S-04 SurfaceReady 事件化 / S-06 kGetWidget 预分配 / S-07 轮询事件化与集中化 / S-08 分享提前派发**：
  涉及渲染器-引擎时序与 taskpool/worker 探针，报告标注"度量先行/探针先行"，下一轮处理。
- **W-03 settings 缓存 / W-04·W-08 超时与父亡对账 / W-05·W-06**：正确性改进但改动面较大，
  与多窗回归一起排期。
- 报告二**二期**（移除 hookVaultSelect、date/datetime 日历自绘）：按报告要求待一期真机稳定
  一个版本后再做；datalist/tooltip 按 P3 记录不动。

### 验证（当次实际输出）

- `update-obsidian.mjs --repatch`：WARNING=0，`FRESH-PROCESS VERIFY: SYNTAX OK | all markers present`；
- `verify-plugin-install`：OK；`verify-release`：OK（IME 13 项 + 本轮 6 项）；`verify-native-libs`：OK；
  `build-pandoc-wasm --check`：`licenses present`；`check-docs`：0 断链；
- HAP 重建 **136,682,762 B**，sha256 `2e72d5fb3b58ecc0912a851a0955c2891bdd61e4ceb8c50f7537ec91461c3797`；
  `module.json` 2.2.1/2020001（本轮未改版本号）；`ets/modules.abc` 含 `updateModeFileAtomic` /
  `detachWindowListeners` / `fontListFingerprint` / `lastActiveWidgetId`；asar 内核 1.15.1、patch rev 214。

### 待真机

设置页/插件设置下拉与返回键三连（弹层先关、modal 后关、根目录退出）、Escape、弹层内滚动、
颜色弹窗与「系统取色器…」逃生口、窗口重建/投射切换、多窗、冷启动与温启动；S-03 指纹命中日志；
W-01 重建期无旧窗事件串扰；W-02 布局切换（override）不再被几何写入覆盖。

## 第 2 轮（2026-12-06）：弹窗一期真机问题修复 + 启动事件化/延迟发布

真机反馈 4 项，逐项根因与修复（patch rev 214 → 215）：

1. **系统取色器没反应**：逃生项 input.click() 被自身的 document capture 再次拦截（没有 native bypass），
   且 ink 调色板的隐藏 <input type=color> 是程序化点击，被接管后弹层定位到隐藏节点、看起来无反应。
   修复：新增 ohsidianPopupBypass 计数（逃生项重派发期间所有 capture 直接放过）+ 颜色路径检查；
   新增 ohsidianPopupVisible 门——隐藏/0 尺寸/aria-hidden/opacity 0 的颜色输入一律交给引擎原生 picker。
2. **桌面模式选色不生效**：同一根因（隐藏/程序化颜色输入被错误接管）。恢复原生路径后，ink 长按色钮、
   插件设置里的颜色输入都回到引擎 picker；可见颜色输入仍用主题色板，回写 value + input/change。
3. **日期/日期时间选择器未接管**：新增日历弹层（月历 + 前后月导航 + 日期网格；datetime-local 追加
   时/分步进与「确定」），提交写 YYYY-MM-DD / YYYY-MM-DDTHH:mm 并派发 input/change；
   backLadder 首梯、Escape、外部点击关闭同样生效。
4. **select 上下界限与触控滑动**：定位改用 visualViewport 边界 + 按选中侧的 max-height + 上下翻转；
   .menu-scroll 独立滚动（	ouch-action:pan-y、overscroll-behavior:contain）；
   窗口 scroll 关闭监听忽略层内滚动（旧实现把层内滚动当成关闭）。
5. **启动没有明显变快**：按报告 S-04/S-01 落地——SurfaceReady 改为事件驱动
   （onSurfaceChanged 同尺寸事件×2，或事件×1 + 50ms 后单次读取确认即启动；轮询兜底与 5s 逃生保留），
   省掉 ≥150ms 固定下限；documentsDir / pandocDir / 字体 / 沙箱发布移到 loadContent 之后的首个宏任务。
   引擎冷启动（4-6s 主体）不变，本轮只削 ArkTS 壳层，预计 0.1-0.2s 量级，需 HiTraceMeter 复测确认。

**验证**：--repatch 无 WARNING；verify-asar（rev215 + 日期/绕过/滚动断言）SYNTAX OK；
verify-plugin-install / verify-release / verify-native-libs / check-docs 全绿；HAP 136,702,589 B，
sha256 3e9f0b45a65676a5d8adaae7282677a5b42519da5abc4bebd5f6bed1406ca4ae；
modules.abc 含 setRectNotify / event + read / deferredStartupPublishes；asar patch rev 215。

## 第 3 轮（2026-12-06）：启动日志分析——自检误关接管层修复（patch rev 216）

真机会话 17:27 的 HiLog 分析结论：

- **关键异常**：17:27:23.975 与 17:27:28.919 连续两次新建窗口（persistentId 729/730）出现
  `UpdateViewportConfig: invalid width: 0, height: 0` → `WMS GetResult: wait for 100, timeout` /
  `window attach state timeout` (3 s) → `NotifyWMSWindowDestroyed` / `AceSubWindow ... Fail to get
  subwindow in dialogSubwindowMap_`。这是**引擎原生子窗路径**仍在被使用（下拉/日期/颜色本应已改 DOM 弹层）。
- **根因（v2 自检 bug）**：自检探针是离屏且 `opacity:0` 的 select，被 v2 新增的 `ohsidianPopupVisible`
  可见性门判为不可见 → `ohsidianPopupOpenSelect` 返回 false → 自检抛错 → `ohsidianPopupFail()` 把整个
  接管层永久关闭（`__ohsidianPopupInstalled` 已置位）。即每次启动接管层都自我禁用，回到引擎子窗。
- **修复**：自检传入 `ignoreVisible`（绕开可见性门，只用于探针）；接管状态写入
  `window.__ohsidianPopupState`，状态报告新增「弹层接管 / 自检」行；失败日志由 `console.warn` 改为
  `console.error`（默认 error 级才进 console 桥）。rev 215 → 216。

**日志其余项定性（不改）**：APPSPAWN / CODE_SIGN / NativePreferences / MMG 名称大小写 / AppKit
fontSize/language empty / `font default.ttf` 与 `not variable font!` / libvulkan / OpenGLWrapper /
APS_MANAGER / EAWorkers 上限 / UDMF / NETSTACK / `SetWindowType: permission denied` /
`XComponentManager::Initialize napi_unwrap fail` / `PenKit: no xcomponent bound` 均属系统或引擎既有噪声，
与本轮改动无因果关系（`SetWindowType` 是 WMS 拒绝引擎的窗口类型设置，`PenKit` 是笔服务在 XComponent
绑定前的首轮探测）。S-03 首次启动仍会做全量字体扫描（并写指纹），**第二次启动**应出现
`publishSystemFonts: fingerprint unchanged, skipping N family lookups`。

**验证**：`--repatch` 无 WARNING；verify-asar（rev216 + 自检绕门 + 状态诊断断言）SYNTAX OK；
verify-plugin-install / verify-release / verify-native-libs / check-docs 全绿；HAP 136,702,587 B，
sha256 `0c40a91fca996f5256db235854c465af38a01a333532f333916055c99ba2a935`；
asar patch rev 216，app.js 内容指纹 `fe0b6ab9…0e5b`。

## 第 4 轮（2026-12-06）：取色器/弹层右侧越界修复（patch rev 217）

- **现象**：颜色色板在靠近右边的输入框旁向右超出屏幕边界。
- **根因**：定位函数用「请求的最小宽度」（颜色弹层固定 220px）做左边界钳制，但 8×22px 色板
  + 间距 + 内边距的实际宽度约 234px；渲染宽度大于钳制基准，右缘溢出。
- **修复**：① append 后读取 `getBoundingClientRect().width` 的实际渲染宽度再钳制
  （`vw - actualW - margin`），并加 `box-sizing:border-box` / `overflow-x:hidden`；
  ② 色板网格改 `repeat(auto-fit,minmax(22px,1fr))` + `max-width:100%`，窄视口自动换行，
  不再被固定 8 列撑宽。所有弹层（select/日期/颜色）共用同一套定位修正。
- verify-asar 增 rev217 + 「按渲染宽度钳制 / 自适应色板网格」断言。

**验证**：`--repatch` 无 WARNING；verify-asar / verify-plugin-install / verify-release /
verify-native-libs / check-docs 全绿；HAP 136,702,588 B，sha256
`bf6f89c9364ecc99b605a17d05b5656df994397bd679a0c69e7291389c9b8255`；asar patch rev 217，
app.js 内容指纹 `56798a52…a8e3`。

## 第 5 轮（2026-12-06）：启动日志复核 + 设置文案精简（patch rev 218）

**新日志复核（17:34:55 启动）**：

- 无 `UpdateViewportConfig: invalid width:0,height:0`、无 `window attach state timeout`、
  无 `AceSubWindow ... Fail to get subwindow` —— 弹窗接管层已生效，引擎不再创建原生子窗。
- 其余仍为既有系统/引擎噪声：APPSPAWN / CODE_SIGN / NativePreferences / MMG 名称大小写 /
  AppKit / `XComponentManager::Initialize napi_unwrap fail` / `SetWindowType: permission denied` /
  `PencilEngineNative no xcomponent bound` / `LoadThemeFont default.ttf` / `not variable font!` /
  libvulkan / OpenGLWrapper / APS_MANAGER / EAWorkers / UDMF / GameService / AceTheme 缺 style 等，
  与本项目改动无因果关系。
- 唯一可改项：`IMFAdapter#cursorUpdate` 在键盘 detach 时把 12800009（input method client
  detached）记成 ERROR，每次收起键盘产生两行错误（两个瞬态实例各一）。改为 info，真实失败仍 error。

**设置文案精简**：
  「原生下拉框改用页面弹层」→「弹窗使用页面样式」；
  描述 →「下拉、日期、颜色选择用 Obsidian 样式（跟随主题）；关闭则恢复系统弹窗。」

**门禁**：verify-asar 增 rev218 + 新文案断言；verify-release 增「IME detach 不记 error」断言。

**验证**：`--repatch` 无 WARNING；verify-asar / verify-plugin-install / verify-release /
verify-native-libs / check-docs 全绿；HAP 136,702,431 B，sha256
`4c89e4717e385b64a661e69f0a254268e49ee6aca1a37987f6722bf6d83c5cf4`；asar patch rev 218，
app.js 内容指纹 `b4f0840b…d407`。

## 第 6 轮（2026-12-06）：弹窗开关语义修正——功能默认开、开关=恢复旧控件（rev 219）

用户澄清（此前理解反了）：页面样式弹窗应**默认开启**；设置里的开关**默认关闭**，
而这个开关的语义是「恢复以前的系统默认控件」。按此实现：

- `selectPopup` 只有显式 `"native"` 才关闭接管；**缺省（无该字段）即页面样式生效**。
- 设置项：标题「恢复系统默认弹窗控件」，描述「默认使用 Obsidian 样式（下拉、日期、颜色选择
  跟随主题）；开启则退回系统默认控件，立即生效。」开关默认关闭。
- 交互：打开开关 = 立即退回系统控件（写 `selectPopup:"native"`、关闭现有弹层）；
  关闭开关 = 重新启用页面样式并**当场跑一次自检**，失败则保留系统控件、开关自动回到「开启」
  并提示「页面弹窗不可用，已保留系统默认控件」。
- 启动自检只在页面样式生效时运行；退回系统控件状态下不跑探针（诊断显示 `off(user)`）。
- verify-asar 更新 rev219 +「恢复开关 / 默认开启」断言。

**验证**：`--repatch` 无 WARNING；verify-asar / verify-plugin-install / verify-release /
verify-native-libs / check-docs 全绿；HAP 136,702,429 B，sha256
`121d455e6c01e2c3e8e58d6007fb4ce183a647721a7ea536e2320e65ede139a7`；asar patch rev 219，
app.js 内容指纹 `3ece6a32…8162`。

## 第 7 轮（2026-12-06）：增量审计 v2.0 修复落地 + 2.3.0

对《增量代码审计报告 v2.0（e528275→3ef51c2）》逐条复核后落地如下；报告 31 条中发现的可复现项全部修复，
两处结论按复核修正（F-11 行尾为误报、F-6 严重度在本项目信任模型下应降级为纵深加固）。

**渲染层（touch rev 220 / ink rev 63）**
- F-17：弹层打开时吞掉 Enter/Space/方向键/Tab，避免底层 input 再开一个引擎弹窗（双弹层）。
- F-18：datetime 打开时把分钟归一到 5 的倍数，"确定"提交值与显示值一致（原显示 05 提交 09:03）。
- F-22：颜色提交后 `input.focus()`，与 select/date 一致。
- F-16：ink rev 62→63——"当前视图没有手写层/切换准备中"属受阻提示，改回 `inkStatus`，不被「减少提示」静音。
- F-20：删除临时 toolbar 命中测试探针及其安装调用；verify-asar 改为反向断言。

**ArkTS**
- F-1：`detachWindowListeners` 补 `windowTitleButtonRectChange` off（注册/注销 9 vs 8 的唯一缺口）。
- F-2：SurfaceReady 取消时释放 surface 监听与定时器，避免已取消窗口残留监听。
- F-9：`FLOATING` 从 TOUCH_FULL 保持 TOUCH_FULL（与 docs/window-state-machine.md §6.3 一致），
  `correctTouchFullscreen` 的 FLOATING 自愈分支恢复可达。
- F-10：删除零调用的 `allowSetBounds()`；文档 E9 守卫表改为 5 个已接线命令 + setBounds 实时判据说明。
- F-11（部分）：weak-sandbox 增加 module 级 build-profile fallback；复核确认 `module.json5` 实为 166 行全 CRLF
  （报告"全 LF"为误报），根 `build-profile.json5` 是 .gitignore 的本机签名文件，干净检出缺失属预期。

**pandoc 链**
- F-6：主进程不再 require/fork 渲染层给的 `servicePath`，改自解析安装包内 `pandoc/` 并做 realpath 越界校验；
  `ohs-pandoc-host` 诊断探针不再有 fork 副作用。
- F-8：锁文件缺失/损坏不再静默重写；`outputs-wasm-raw/service/host` 缺条目直接失败（仅 `--update-lock` 可写）。
- F-13：`--extract-media` 媒体名做目录包含校验，拒绝 `../` 越界。
- F-14：无 `-o` 时 stdout 超过 8 MB 直接报错（IPC 内存上限）。
- F-12：boot waiter 10s 超时、进程 exit/error 唤醒全部等待者、每次调用 180s 看门狗。
- F-15：`end()` 立即启动；盲定时 250ms→1200ms 兜底，迟到写入打印告警而非静默丢弃。

**门禁**：F-23 verify-release 泛化 `__ohsidian*Probe` 断言（BRAT 两个状态除外）；F-24 verify-asar 固定
`ink rev 63`；F-25 verify-plugin-install 链尾 `.catch`（未捕获 rejection 不再 exit 0）；F-26 删除对话框
trash-note 消费断言。

**复核未改**：F-21（SurfaceReady 事件路径过渡 rect）按报告建议保持现状先真机取数；F-27/F-28/F-29 为
诊断语义/提示项，记录不单改。

**版本**：2.2.1/2020001 → **2.3.0 / 2030000**（`v2.3.0` tag 由维护者推送）。门禁全绿：verify-asar /
verify-plugin-install / verify-release / verify-native-libs / verify-pandoc-wasm / build-pandoc-wasm --check /
check-docs。HAP 136,706,501 B，sha256
`4a0ccc98f6a03f4f4ce1b912c3ca13c4abee45384b9005ae2ae7d83f5254e962`；asar 内核 1.15.1、touch rev 220、
ink rev 63、pandoc 链 rev 213；app.js `6bbeb81c…ecf9`、main.js `cb2c6963…3a8`。

## 第 8 轮（2026-12-06）：自审计（对第 7 轮修复的复核）

对第 7 轮改动做"修复是否真的生效/是否引入新问题"的自审计，发现并修正 2 个自引入问题：

1. **F-6 资源目录深度错误（会让 pandoc 全链不可用）**：asar 内主模块的 `__dirname` 是
   `<app>/obsidian.asar`，打包的 pandoc 位于 `resfile/pandoc`，即向上**三级**；第 7 轮的固定
   `../../pandoc` 假设 `__dirname=<app>`，在真机上会找不到资源目录 → 所有 pandoc 调用报
   "pandoc 资源目录未找到"。改为从 `__dirname` 逐级向上探测（最多 6 级，每级同时尝试 `pandoc/` 与
   `resfile/pandoc/`）+ `process.resourcesPath`，保留 realpath 越界校验；用真实目录布局
   （`resfile/resources/app/obsidian.asar` → `resfile/pandoc`）做了单元验证：
   `walk result === expected`。
2. **F-12 boot waiter 超时未移除**：10s 超时后 waiter 仍留在 `bootWaiters`，迟到的 boot 消息会
   resolve 一个已 reject 的陈旧 waiter，且数组随超时增长。超时分支先 `splice` 再 reject。

其余复核结论：
- F-1：`this.mainWindow = mainWin`（:3267），注册对象与 `off` 对象同一实例，注销有效；
- F-15：`started` 是 `fakeChildProcess` 闭包变量，引用存在；F-18 归一化位于 `ohsidianPopupOpenDate`
  内、`DateParts` 之后、渲染之前；
- F-9/F-10/F-2 ArkTS 改动经 hvigor 编译通过；F-11 复核维持"报告行尾结论为误报"；
- HAP 内容复核：`pandoc-service.cjs` 含 `refusing unsafe media path` / `stdout exceeds` / `MAX_STDOUT`，
  无 probe 残留，`module.json` = 2.3.0/2030000，asar touch rev 220 / ink rev 63。

**新产物**：HAP 136,706,505 B，sha256
`03fece9ae1fe85dbe817d00ca3b2486d9bc58fc59509c8d806952e90a683e41b`；asar 25,454,296 B，
app.js `6bbeb81c…ecf9`、main.js `7d59871b…9a57`（F-6/F-12 修正后）。门禁全绿：verify-asar /
verify-plugin-install / verify-release / verify-native-libs / verify-pandoc-wasm /
build-pandoc-wasm --check / check-docs。

## 第 9 轮（2026-12-27）：Issue #3 分屏文档核验与落地

对两份 Issue #3 分屏文档做基线对账：报告写于 `86a27a16a`，本轮基线为 `58d053a`。
逐条核验与取舍见 [AUDIT-ISSUE3-2026-12-27](AUDIT-ISSUE3-2026-12-27.md)。

### 审计核验结论

- 触摸启动 `WINDOW_MODE_FULLSCREEN`、缺省 manifest 无 `supportWindowMode`、SPLIT 被当作
  窗口形态、SPLIT→FULL_SCREEN 滞留窗口族均属实；v2.2.1 与 v2.3.0 的
  `AppWindowAdapter.ets` 逐字节相同也已复核。
- 报告把 E1 说成“零风险/行为中性”过强；仓库历史明确记录显式声明可能改变系统呈现路径。
  本轮只做单变量清单声明，未宣称根因已定或菜单已恢复。
- 报告声称 E2 在自由多窗“完全不受影响”不属实：`createWindow` 的 `touchFullscreen` 只看
  `isTouchFormFactorStrict()`，后者未检查自由多窗。E2 未合入。
- BUG-1 成立；修法收紧为 `profile === TABLET` 的通用 FULL_SCREEN 回归，并删除被吸收的
  `pcModeLeftPending`。BUG-1 的自愈重臂在本轮行为测试中覆盖。
- BUG-2 的触发依赖设备在仍居分屏 pane 时上报 `MAXIMIZE`，与官方“MAXIMIZE 仅在自由窗口态”
  的定义冲突，尚未实测；3 秒短忆会误伤真实退出分屏/全屏且无可靠失效源，未采用。
  BUG-3 的 200ms 迟滞是既有设计，不改。

### 落地

- `module.json5`：四个用户可见 Ability 增加三值 `supportWindowMode`，其余 Ability 与
  targetSdk/minWindowSize 不变。
- `WindowShapeMachine.ets`：新增 `fullScreenReturnsToTouch()`，触摸平板在 PC 关闭、非自由
  多窗时把窗口族的 FULL_SCREEN 统一回到 `TOUCH_FULL`；删除 `pcModeLeftPending`。
- `WebAbility.ets`：修正编译阻塞——局部 `window` 遮蔽导入，改用模块常量
  `OHSIDIAN_WINDOW_STATUS_FULL_SCREEN`；保留 PC 关闭的观察者重喂与整屏校正。
- 新增 `scripts/verify-window-shape-machine.cjs`（直接加载生产 `.ets`，20 checks），
  `verify-release` 加四个 Ability 与形状机断言，两个 HAP workflow 与 RELEASE 接门禁。
- WINDOW-BEHAVIOR、WINDOW-STATE-MACHINE-v2、PLATFORM-ADAPTATION 同步当前行为/限制；
  修正 PLATFORM-ADAPTATION §8.1 仍写 targetSdk 26.0.0 的旧行（实际 6.1.1(24)）。

### 验证

- `check-docs`：119 links / 0 broken；`check-version-drift`：42 checks OK；
  `verify-window-machine`：69 checks OK；`verify-window-shape-machine`：20 checks OK；
  `verify-mode-file`：19 checks OK；`verify-safety`：35 checks OK；
  `verify-workflows`：3 workflows OK；`verify-release`：OK（仅声明缺口 WARN）。
- 本地 release HAP：145,386,652 B，sha256
  `dace3885d40c23ae0923b7d8bd2db49fbbeced3fc1b4a7d9caeb381a25932a73`；
  包内 `module.json` 版本 2.4.0/2040099，四个用户可见 Ability 的三模式声明在位；
  `ets/modules.abc` 含 `fullScreenReturnsToTouch` 与
  `OHSIDIAN_WINDOW_STATUS_FULL_SCREEN`。证据到 `BUILD_VERIFIED`，未上真机。

## 第 10 轮（2026-12-27）：Obsidian 1.15.1 → 1.16.2 内核升级

对《OHSidian-Obsidian内核升级 1.15.1→1.16.2 适配分析与重锚清单》做核验并按 1.16.2
实际源码落地；逐条回应、修正与验证证据见
[AUDIT-KERNEL-1.16.2-2026-12-27](AUDIT-KERNEL-1.16.2-2026-12-27.md)。

### 核验结论

- 官方件 `obsidian-1.16.2.asar.gz` 的 SHA-256（`8OQfccd…Sap/A=`）与 1.16.2 的
  RSA-SHA256 双验证通过；原始 asar 25,644,201 B。
- 旧 18 个锚点 15 失配 / 3 存活；重锚后脚本为 10 个 app.js + 7 个 main.js 锚点，
  全部唯一命中。
- **分析文档的关键错误**：1.16.2 市场安装调用 `V3e(o,t)`，`kge(o)` 只读受管插件
  仓库（`store.read` 回调），不能按文档去改 `kge`；`bundle incomplete` 与
  `{error}` 形态只在 `kge`，不在市场安装链。补丁改 `V3e`，保留上游 `yMe` 的抛错
  代理重试，并对“resolve 了但解析失败”的截断体再重试一次。
- 文档 §3.1 的三元 DST 会把 `location.reload()` 留在三元之外，打开 chooser 后仍
  reload；实现把 setItem+reload 一起放进 fallback 分支，并在 `touch-mode.js` 的
  `install(app)`（不是不存在的插件 `onload()`）发布 `window.__ohsidianApp`。
- 1.15.1 官方缓存补证：pdf.js 三件 `.mjs` + `version.json` 与 1.16.2 逐字节相同；
  `systemPreferences` 新增的一处调用受 `S.isMacOS` 守卫，不是鸿蒙新增依赖。

### 落地

- `scripts/obsidian-artifacts.json` 增 1.16.2 条目（保留 1.15.1/1.13.7 回滚）。
- `scripts/update-obsidian.mjs`：重锚 vault `CS(o)`、font `ZR`、require `s/Mge`、
  NF-015 `V3e`、install fail `ol`、load fail 的 `failedLoads` 臂、settings `m5e`、
  main `Wi/to`、`So/F`、MIME `V`/`p,x`、frame `ot/Rt/F`、`Do`、geometry `V/le(o,u)`。
- `scripts/patches/touch-mode.js`：发布 `window.__ohsidianApp`，rev 250 → 251。
- `scripts/verify-asar.cjs`：同步旧混淆名断言并新增 vault 三调用点、`window.__ohsidianApp`、
  `V3e` 补丁形态、`failedLoads` 臂、`kge` 保持上游等断言。
- `scripts/verify-plugin-install.cjs`：NF-015 行为门禁改为驱动 `V3e`，用从 app.js
  提取的真实 `oz/az` 常量；覆盖完整下载、代理重试一次、双重截断拒绝、普通网络错误
  原样传播、空体拒绝、styles HTTP 错误容忍、`kge` 未被误改。
- 文档同步：ENGINE-NOTES（1.16.2 / asar sha `2cd0ee58…48d84` / rev 251 / shim 说明）、
  ARCHITECTURE、RELEASE、FEATURES、DEV-ENV-SETUP、README 徽标、CHANGELOG 与归档索引。

### 验证

- `update-obsidian.mjs 1.16.2`：哈希 + RSA 通过，重放日志无 WARNING，staged verify
  通过；安装 asar 26,435,896 B（app.js 4,556,479 / main.js 272,957 B）。
- 门禁：`verify-asar` 238 条 OK / 0 FAIL；`verify-plugin-install` OK；
  `verify-safety` 35、`verify-mode-file` 19、`verify-window-machine` 69、
  `verify-window-shape-machine` 20、`verify-workflows` 3、`verify-native-libs` 3、
  `verify-pandoc-wasm` OK、`verify-release` 仅已声明缺口 WARN、`check-version-drift`
  42 checks OK、`check-docs` 0 broken。
- 本地 release HAP：`electron-default-signed.hap` 146,316,443 B，sha256
  `e8f0bd4640b96b48a3270e68652950e13f6dc0a9935e898b0230f7abf1f8bce3`；
  `BUILD SUCCESSFUL in 52 s 380 ms`；包内 `obsidian.asar` 与工作树逐字节一致
  （sha256 `6f2da9de…49d5f724`），`module.json` 2.4.0/2040099，嵌入 package version 1.16.2。
  证据到 `BUILD_VERIFIED`，未上真机（`DEVICE_VERIFIED` 待补）。

## 第 11 轮（2026-12-28）：发版前审计报告核验、2.5.0 版本线拆分与 clamp 修复

以 `main@7f5fe716d`（2026-12-28 00:11:33 +08:00）为基线，核验《OHSidian 发版前审计报告
（2026-12-28）》。逐条结论、代码证据与原报告错误见
[AUDIT-PRERELEASE-2026-12-28](AUDIT-PRERELEASE-2026-12-28.md)。原报告漏写时区，把该提交的
UTC 时刻 2026-12-27 16:11 写成前一日无时区时间；基线 commit 本身未变。

### 核验结论

- **F-1 版本错位属实，一项子结论需纠正**：`v2.4.0` annotated tag 指向 `96d2944`，其
  app.json5 为 2.4.0/2040099、CHANGELOG 与补丁为 Obsidian 1.15.1 / rev 250；GitHub
  Release API 确认已发布 HAP/APP 与校验文件。当前树把 12-26 之后的新改动写进 2.4.0
  且继续用 2040099，下一版本无法合法发 tag。**但** `release-version.cjs` 在当前树校验
  `v2.4.0` 实际退出 0，`v2.5.0` 才退出 1；脚本没有 tag 指纹，不会“拒绝重打 v2.4.0”。
- **F-2 部分属实**：清单含 phone 扩大安装资格，createWindow 仍只对 tablet 设
  `touchFullscreen`、phone 的 FLOATING/SPLIT 仍走旧桌面判定，手机确未适配。原报告 G3
  “phone 恒发布桌面”不属实：WebAbility 实际发布不读 `WindowShapeMachine.publishValue`
  的返回值，phone 全屏路径可走 `touchLayout`；G4 所述“两套发布互相矛盾”随之不成立。
  README 与已发布 Release 早已声明只支持平板/2in1，本次只把“无法运行”的绝对措辞改为
  “不在支持范围、未适配”，并说明 `phone` 声明仅用于普通平板系统多窗口资格；不改手机行为。
- **F-3 属实，已修**：`ohsidianApplyWindowMode` 对普通平板 live FLOATING/SPLIT 调用
  clamp，函数内第一闸却只认 `inWindowForm`，所以空转。改为
  `!inWindowForm && !hasLiveWindowPlacement` 才返回，保留后继状态闸、主屏和 8px 容差。
  证据状态 `STATIC_CONFIRMED + UNIT_TESTED`，未上真机。
- **F-4 不属实**：`WindowShapeMachine.isTouchRegime()` 只被本类四个 `allow*` 调用，生产
  无外层调用者；桥守卫用 `AppWindowAdapter` 私有同名方法，实时 FLOATING/SPLIT 时
  `inWindowForm=true`，故该谓词返回 false，不会早退/忽略最大化、最小化、恢复或 F11。
  不把该误报写成已知问题，也不据此改桥。
- **F-5 记录成立但不阻断**：SPLIT 顶部 0 是 BKY-W10 实测校准；焦点钉住在单窗失焦时也
  保持聚焦亮态；`ohsidianCoversDisplay` 的整数覆盖判断无 ±1px 容差、availArea 无效时
  回退 0.85 倍高度。前两项补入 WINDOW-BEHAVIOR，容差项保留为既有低风险。
- **新发现 N-1**：`WindowShapeMachine.ets` 顶部注释仍写“phone 装不上”；
  WINDOW-BEHAVIOR 仍写浮窗/分屏 insets 待修；WINDOW-STATE-MACHINE-v2 仍写工程不装
  phone；README/发布模板仍写“手机上无法运行”。均与当前清单或 rev253 代码不符，已纠正。

### 落地

- `AppScope/app.json5`：`versionCode 2040099 → 2050099`，`versionName 2.4.0 → 2.5.0`。
- `docs/CHANGELOG.md`：新开 `2.5.0（正式版，待发布）`，把 12-26/27/28 新改动移入；
  `2.4.0` 头部恢复 `Obsidian 1.15.1 · rev 250`，保留正式版发布及后续资产重签记录。
- `WebAbility.ets`：clamp 内部第一闸接受普通平板 live placement；
  `verify-release.cjs` 新增源码断言，覆盖调用分支与内部闸同时成立。
- `README.md` / `README_EN.md` / `scripts/ci/release-notes-template.md` / `docs/RELEASE.md`：
  统一“手机不在支持范围、未适配；清单声明为平板系统多窗口资格”，RELEASE 清单增加该
  边界，当前版本示例同步 2.5.0。
- `docs/WINDOW-BEHAVIOR.md`：I6 写入触摸 FLOATING/SPLIT 的实际 inset 发布、SPLIT 顶部
  设备校准；矩形纠正改口为 live FLOATING/SPLIT 走 clamp；已知限制补焦点钉住副作用。
- `WindowShapeMachine.ets` 顶部注释放行 phone 的新清单事实；`WINDOW-STATE-MACHINE-v2`
  §3.0 同步 phone 归 OTHER；归档索引加入本轮报告。

### 验证

- 修复前基线：`check-docs` 121 checked / 0 broken；`check-version-drift` 42 checks OK
  （version 2.4.0 / rev 253）；`verify-window-shape-machine` 25、`verify-window-machine`
  69、`verify-mode-file` 19、`verify-asar` 239 OK / 0 FAIL 均通过；`verify-release`
  退出 0，仅有 Issue #2 与 S-04 的已声明缺口 WARN（本机有 obsidian.asar，不存在原报告
  所称的该缺失）；`release-version` 对 v2.4.0 退出 0、对 v2.5.0 退出 1。
- `prepare-local-install.js` 在 `.dsh-tmp` 一次性副本实跑退出 0；三个清单均改写为
  `["2in1"]`，web_engine 同时移除受限 `SYSTEM_FLOAT_WINDOW`；工作树原件未改。
- 修复后：`check-version-drift` 42 checks OK（version 2.5.0 / rev 253）；`release-version`
  自测通过且 tag 形态 `v2.5.0` 输出 `2.5.0 (code 2050099, prerelease false)`；
  `check-docs` 0 broken（最终链接总数以提交前最后一次输出为准）；`verify-window-machine`
  69、`verify-window-shape-machine` 25、`verify-mode-file` 19、`verify-safety` 35、
  `verify-native-libs` 3 libraries、`verify-workflows` 3 workflows、`verify-asar`
  239 OK / 0 FAIL、`verify-release` 均退出 0（release 仍仅已有已声明 WARN）；
  `node --check scripts/verify-release.cjs` 与 `git diff --check` 通过。
- 未改渲染补丁/asar/原生库/workflow；未上真机、未构建新 HAP，不新增
  `BUILD_VERIFIED` / `DEVICE_VERIFIED` / `USER_ACCEPTED`。

### 补记（2026-12-28）：Release 正文按用户反馈精简

- `scripts/ci/release-notes-template.md` 重排为“项目 → 本版更新 → 下载 → 安装”：
  开头直接列出 Obsidian 1.16.2、普通平板分屏/悬浮窗和安全区修复、窗口越界钳制三项更新。
- 下载仅分 `HAP` 与 `APP`，删去“Developer ID”、设备版本/系统要求、APK/APP 大段说明与
  独立校验值章节；安装保留一行签名/解压步骤、工具入口与 `SHA256SUMS.txt` 校验提示。
- HoKit 后明确标注“内含付费功能”；验证边界压缩为一句，保留未做 PC/自由多窗/2in1
  回归的提示。模板仍由 CI 注入 HAP/APP 表、构建提交、版本、tag 与 CHANGELOG 链接。
- 安装工具再拆为三个独立条目：轻启商店（原轻启安装器，含应用商城）、HoKit（内含付费
  功能）、小白调试助手。OSCA 不在模板中重复写；`mirror-release` 成功后仍自动在正文末尾
  追加国内加速下载块，正式版显示，RC 只存储不公示。

### 补记（2026-12-28）：OSCA 区块 Markdown 渲染修复

- 现象：OSCA TIP 区内行内代码的反引号原样显示。根因是 `<a>` 开始后到关闭后没有空行，
  GitHub 把后续内容一起按原始 HTML 块处理。按用户要求保留 `[!TIP]` 提示块，但 OSCA
  区块内不再使用反引号或行内代码：提取码、下载目录、`.app`、`.app.zip` 全为纯文本。
- `scripts/ci/mirror-release.py`：保留链接的 `target="_blank"` 与
  `rel="noopener noreferrer"`，链接文字只保留“打开 OSCA 分享页”；链接后增加引用空行
  结束 HTML 块，再用普通列表显示提取码与下载目录，说明拆成短段。
- 自测新增断言：链接必须保留 `target="_blank"`、不得出现“新标签页”、`</a>` 后必须有
  引用空行、提取码/下载目录必须按列表渲染、OSCA 区块不得含反引号。仅改生成脚本，不改
  已发布 tag 指向的提交。
