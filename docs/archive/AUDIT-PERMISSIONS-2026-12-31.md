# 权限缺口手册核验与实施记录（2026-12-31）

> 输入：外部《OHSidian 权限缺口修复决策与实施手册：逐项判定、调用链与精确改法
> （2026-12-31）》。本文是该报告的逐项回应与当次证据，不作为当前行为文档；
> 当前行为以 [ENGINE-NOTES](../ENGINE-NOTES.md) 与构建产物为准。

> 后续清理：首次退权时保留的适配器与绑定已在同日清理删除，文中“adapter 保留”
> 描述的是退权当时状态；最终状态见文末“后续清理（同日）”。

## 基线与范围

- 分支 `main`，初始基线 `bfc3b46`；同日屏幕捕获复核基于 `b3ea8c1`，其余五项
  按核心调用方复核基于 `e7951e1`。应用 `2.5.0 / 2050099`，渲染补丁 `rev 254`，
  Obsidian `1.16.2`，Electron-OH `40.0.1-release`（三只原生库与版本门禁一致）。
- 已读 `docs/README.md`、`ENGINE-NOTES.md`、`RELEASE.md`、`AGENT-WORKFLOW.md`、
  `ELECTRON-UPGRADE-PLAYBOOK.md`，并核对本地 SDK 的
  `toolchains/lib/PermissionDefinitions.json`、`@ohos.window.d.ts`、
  `@ohos.print.d.ts`、`@ohos.screenshot.d.ts`、`UIAbility.d.ts`、`AbilityStage.d.ts`
  与 `@ohos.security.certManager.d.ts`。
- 只做静态核验、门禁测试与本地无签名打包；**未安装到设备**。没有 `DEVICE_VERIFIED`
  或 `USER_ACCEPTED`。

## 逐项判定

### G-1 `PREPARE_APP_TERMINATE`：属实，已回补声明

- `WebAbility.onPrepareToTerminate()`（`WebAbility.ets:1217`）确实向引擎发送
  `WINDOW_CLOSE`；`WebAbilityStage.onPrepareTerminationAsync()`
  （`WebAbilityStage.ets:76`）确实执行托盘退出与应用关闭握手。全仓未找到
  `windowWillClose` / `windowStageClose` 监听。
- 本地 SDK 的 `UIAbility.d.ts` 与 `AbilityStage.d.ts` 对上述回调标注
  `@permission ohos.permission.PREPARE_APP_TERMINATE`；`PermissionDefinitions.json`
  为 `normal / system_grant / since 10`。
- 已在 `web_engine` 声明；未上 PC 真机，不能据此宣告“保存钩子已修复”。

### G-2 `PRIVACY_WINDOW`：底层有接线，核心无调用；已撤回登记

- `AppWindowAdapter.ets:1462` 等路径调用 `setWindowPrivacyMode`；SDK 对该 API 标注
  `@permission ohos.permission.PRIVACY_WINDOW`。权限定义为
  `normal / system_grant / since 9`，API 9–10 曾为 system_basic，API 11 起为 normal，
  **不是 ACL**。
- **调用方复核**：Obsidian `app.js` / `main.js` 均无 `setContentProtection` 调用，
  OHSidian 的 ArkTS、主进程和补丁也无调用；原生 `libadapter.so` 有
  `AppWindow.SetContentProtection` 绑定名，只能证明插件/引擎 API 可被转发，不能
  证明当前核心使用。Obsidian 核心不需要防截屏接口。
- **最终处置**：首轮 `b3ea8c1` 曾回补声明；按实际调用方复核后撤回，adapter 保留。
  [ENGINE-NOTES](../ENGINE-NOTES.md) §4 已更正为“未登记，仅插件兼容面”，不再宣称
  防截屏为当前能力。

### G-3 `PRINT`：适配器与补丁存在，核心无调用；已撤回登记

- `PrintAdapter.showPrintDialog` 调用 `print.print`，`PrintPdfFiles` 调用带
  `PrintDocumentAdapter` 的打印；SDK 对应接口标注 `@permission ohos.permission.PRINT`，
  权限定义 `normal / system_grant / since 10`。`libadapter.so` 有
  `PrintAdapter.ShowPrintDialog` 等原生绑定名，底层可被插件调用转发。
- 原 HEAD 的 `closePrintFiles`、`printFiles` 数组、打开失败处理、成功/取消/失败关闭
  与空列表保护均缺失；v2.3.0 有完整补丁。已按 v2.3.0 找回（`PrintAdapter.ets:40,85`），
  同时恢复同文件同次被覆盖的 F54 去重（`writtenKey`，`:104-115`；见
  [AUDIT-FIXES](AUDIT-FIXES-2026-09-29.md) F54）。手册只列 fd 清理，未提 F54；
  只恢复 fd 会留下重复布局写入损坏 PDF 的已知回归。
- **调用方复核**：Obsidian `app.js` 中三处 `.print(` 都是其内部 PDF 导出辅助方法
  （`this.print(...)`），不是 `window.print`；`main.js` 的导出 IPC `print-to-pdf`
  调用 `printToPDF`。Obsidian 核心没有 `window.print` / `webContents.print`，
  **导出 PDF 不依赖 `PRINT`**；核心也没有打印按钮。
- **最终处置**：`b3ea8c1` 曾回补 `PRINT` 并恢复打印源码补丁；复核后只撤回
  `PRINT` 权限登记，保留 `closePrintFiles` 与 F54 修复（休眠代码，无系统打印权限）。
  不把物理打印列为当前可用能力，未来若插件明确需要再重新论证。

### G-4 `ACCESS_CERT_MANAGER`：引擎有边缘路径，核心未调用；已撤回登记

- `CertManagerAdapterBind.ets` 注册安装个人证书、查询用户信任证书、移除、签名、
  取 CRL 和用户 ID 等绑定；adapter 使用 `certManager` / `certificateManager`。
- SDK `@ohos.security.certManager.d.ts` 对相关接口标注该权限；权限定义为
  `normal / system_grant / since 9`。原生 `libelectron.so` 存在
  `CertManagerAdapter` C++ 引用与 `select-client-certificate` 事件，
  `libadapter.so` 有对应 ArkTS 绑定；这证明引擎有客户端证书适配面。
- **调用方复核**：Obsidian `app.js` / `main.js` 没有 `select-client-certificate`、
  `certificate-error` 处理或 `CertManager` 调用，OHSidian 也没有。普通 HTTPS /
  Obsidian Sync 只用服务端证书验证，不需要客户端证书权限；该权限只在 mTLS 客户端
  证书这种边缘场景可能被引擎网络栈使用，不是当前核心功能的前提。
- **最终处置**：`b3ea8c1` 曾回补声明；复核后撤回登记，保留 adapter 与绑定代码。
  未做真实 mTLS 端到端，也未取得该边缘场景的用户需求。

### G-5 `WINDOW_TOPMOST`：核心有调用，引擎到适配器尚未证实；保留登记

- **核心调用成立**：解包 Obsidian 的 `app.js` 有 `window:toggle-always-on-top`
  命令，直接调用当前窗口的 `setAlwaysOnTop(!isAlwaysOnTop())`；`main.js` 也注册了
  “Always on Top” 菜单项，并在最大化/进入全屏时调用 `setAlwaysOnTop(false)`。
  这是实际核心调用面，不是手册推测的插件场景。
- 绑定 `AppWindow.SetAlwaysOnTop` 与 adapter `ohsidian_setAlwaysOnTop`
  （`AppWindowAdapter.ets:1444`）都存在，后者调用 `setWindowTopmost`。SDK 权限
  定义为 `normal / system_grant / since 13`，**不是 ACL**。
- **接线疑点**：`libadapter.so` 的 38 个 `AppWindow.*` 原生绑定名中没有
  `AppWindow.SetAlwaysOnTop`；`libadapter.so` / `libelectron.so` 也没有
  `setWindowTopmost` 或 `WINDOW_TOPMOST`。引擎 JS 内部有 Electron
  `setAlwaysOnTop` 接口与状态字段，但没有找到它调用该 ArkTS 适配器的证据。
  因此“核心调用了 `setAlwaysOnTop`”成立，“实际走到 `setWindowTopmost` 并需要
  该权限”仍待验证。
- 手册“平板调用会因设备不支持失败”过于绝对。SDK `@ohos.window.d.ts` 的
  `setWindowTopmost` 标注 since 14，设备行为为“仅在支持并处于自由窗口状态时可正常调用”，
  其他状态/设备返回 801；官方权限页仅列支持设备 PC/2in1。文档按
  “权限列表仅列 PC/2in1；接口要求自由窗口，否则可能 801，adapter 记录失败”表述。
- **最终处置**：按最小影响原则**保留声明**，因为删掉它可能影响 Obsidian 已有置顶
  功能；同时明确标注其接线和真机效果未验证，不把它算作“已证明必需”。

### G-6 `CUSTOM_SCREEN_CAPTURE`：权限事实属实，触发面不成立；已撤回声明

- 权限定义与底层适配确实存在：`PermissionManagerAdapter.ets:58-60` 有
  `'screenshot' -> CUSTOM_SCREEN_CAPTURE` 映射并走 `requestPermissionsFromUser`；
  `ScreenshotAdapter.ets:46` 调 `screenshot.capture()`；SDK 对 capture 标注该权限。
  `PermissionDefinitions.json` 为 `normal / user_grant / since 14`。
- **触发面复核（同日追加）**：首轮据 adapter/绑定存在判为“必加”，没有证明有调用方。
  进一步检查未找到活跃调用：
  - `ScreenshotAdapterBind.ets:39-47` 只注册 `ScreenshotAdapter.StartCapture`；
    OHSidian 的 ArkTS、Electron 主进程、`scripts/patches/` 均无调用者。
  - Obsidian 的 `app.js` / `main.js` 无 `desktopCapturer`、`getDisplayMedia`、
    `chromeMediaSource` 或 `ScreenshotAdapter` 调用；`@electron/remote` 的声明只
    表示“能暴露”，不是调用者。
  - `libadapter.so` / `libelectron.so` 未找到 `ScreenshotAdapter.StartCapture`
    这个精确绑定名。引擎含 Chromium desktopCapturer、OH_AVScreenCapture 与
    `CUSTOM_SCREEN_CAPTURE` 字符串，但不足以证明 Obsidian 核心正在走此权限链。
  - Obsidian 自带 “Take a screenshot”（`app.js` 的 dev:screenshot 等路径）使用
    `webContents.capturePage()` 截自身窗口，不经过 `@ohos.screenshot.capture()`；
    其 `getUserMedia` 只用于录音（`audio: true, video: false`）。
- **最终处置**：首轮提交 `b3ea8c1` 曾补入 `CUSTOM_SCREEN_CAPTURE` 与
  `screen_capture` 文案；同日复核后按最小权限撤回声明及两份文案，基线删除该条目，
  `verify-release.cjs` 改为断言它与文案不得重新入清单。`ScreenshotAdapter` 和绑定
  代码保留，不删除现有能力面；也没有取得真实授权弹窗或截图结果。插件未来若提出
  明确桌面捕获需求，应连同真实调用链重新论证，不能沿用本次“必加”结论。

### G-7 `account_quick_login`：部分属实，本版不动，但“零消费”不成立

- `electron/oh-package.json5:10` 依赖 HAR，`build-profile.example.json5:45` 纳入模块；
  `account_quick_login/src/main/module.json5` 无 `requestPermissions`，所以本版权限
  基线不涉及它。未改其构建接线。
- 反证：`electron/src/main/ets/pages/Login.ets:6,41` 直接 import 并渲染
  `QuickLoginButtonComponent`；`AppWindowAdapter.ets:1178` 仍有
  `loadContent('pages/Login')`，绑定 `AppWindow.ShowHuaweiQuickLogin` 仍在。
  对 `obsidian.asar` 的字节搜索未见相关符号，仓库内也未找到引擎发出的调用点，
  因此“无活跃 Obsidian 流程触发”有依据，但“无 import/无 Ability 引用/零消费”不实。
- 后续删除不能只删依赖、模块与目录（会打断 `Login.ets` 编译），还须处理登录页、
  ArkTS/原生绑定和可能的引擎调用。Playbook 的 QuickLogin 遗留项已改成这一准确表述；
  本轮不删模块。

## 对手册“精确改法”的修正

1. **版本线**：手册要求进 `2.5.1`，但当前 `AppScope/app.json5` 为 `2.5.0/2050099`，
   仓库没有 2.5.1 版本节；本轮写入现有 2.5.0 节，不擅自 bump。
2. **G-6 门禁与权限本身**：手册对整份清单断言没有 `FormAbility` 会常红（另外三处
   旧权限仍含该值）；更关键的是其“网页/插件 → PermissionManagerAdapter →
   screenshot.capture”触发链没有实际调用证据。权限最终未登记，无 `screen_capture`
   文案，发布门禁断言不得重新登记；三处旧 `FormAbility` 仍按手册 §3 本版不动。
3. **权限漂移门禁**：手册示例用一个 Set 合并两个清单，且全文件正则 `"name"` 会吃进
   `definePermissions`（如 electron 的 `ALLOW_WRITABLE_CODE_MEMORY`）。两大缺陷：
   定义权限被当请求权限；共享权限（INTERNET）只在另一模块也曾出现时，单模块丢失被掩盖。
   实现改为 `scripts/manifest-request-permissions.cjs` 只提取 `requestPermissions`
   的顶层条目，`scripts/permissions-baseline.json` 按 `electron` / `web_engine`
   分模块保存；值即一行原因。门禁同时报缺项、新增、重复，不接受漂移。
4. **G-3 补丁完整性**：除手册列的 fd 清理外，同文件 F54 也已丢失，一并恢复；两者
   均加 `verify-release` 断言。
5. **版本/行为措辞**：回补声明或找回源码并不等于设备上“恢复可用/已修复”；
   文档与 CHANGELOG 只写 `STATIC_CONFIRMED` / `UNIT_TESTED` / `BUILD_VERIFIED`。

## 本轮验证

- 权限门禁正向 `PERMISSION-DRIFT: OK (26 requests in 2 modules match ...)`；
  在 `.dsh-tmp` 副本中分别删除 `PREPARE_APP_TERMINATE`、新增 TEST_EXTRA、重复
  INTERNET、从 electron 删除 VIBRATE（INTERNET 仍同时在两模块）、把已撤回的
  `CUSTOM_SCREEN_CAPTURE` / `PRIVACY_WINDOW` / `PRINT` / `ACCESS_CERT_MANAGER`
  加回，均退出 1 并准确报错；基线副本退出 0。
- `verify-release.cjs` 通过（仍只有既有的 Issue #2 / S-04 两项声明分支缺口 WARN）；
  `check-docs` 148 links / 0 broken；`check-version-drift` 44 checks OK；
  `verify-workflows`、`verify-native-libs`、`verify-safety`、`verify-window-machine`、
  `verify-window-shape-machine`、`verify-mode-file`、`verify-asar` 全部通过。
- 未签名 release 构建（DEVECO SDK、`product=default`、`buildMode=release`、
  `assembleHap --no-daemon`）：`BUILD SUCCESSFUL in 40 s 568 ms`，49 tasks，
  `WARN: No signingConfig found for product default`。本地签名 `build-profile.json5`
  构建前备份、构建后按 SHA-256 校验恢复。
- 最终产物 `dist/OHSidian-v2.5.0-ohsidian-icon-unsigned-core-permissions.hap`：
  146,242,998 B，SHA-256
  `6ad320e73d4558861eb222f94df6c9ea2f4c171865af7c4c4d11e1aa57920e69`。
  ZIP 共 76 条目、0 个签名类似条目；打包后的 `module.json` 含 25 项请求，最终只新增
  `PREPARE_APP_TERMINATE` 与 `WINDOW_TOPMOST`；`PRIVACY_WINDOW`、`PRINT`、
  `ACCESS_CERT_MANAGER`、`CUSTOM_SCREEN_CAPTURE` 均不在。未出现 normal
  `KEEP_BACKGROUND_RUNNING`、`backgroundModes` 或 `taskKeeping`；资源索引也不含
  已删的截图/打印文案。未安装。

## 后续清理（同日）

- 按“不要保留没有意义的东西”，首轮退权时暂时保留的适配器全部删除：
  `adapter/CertManagerAdapter.ets`、`adapter/PrintAdapter.ets`、
  `adapter/ScreenshotAdapter.ets` 及各自 `jsbindings/*AdapterBind.ets` 共 6 个文件；
  `JsBindingMethod.ets` 的 import 与 `bind()` 注册同步删除。
- `PermissionManagerAdapter` 删除 `'screenshot'` 权限映射、确认框分支与
  `openScreenshotPermissionConfirm`；`CommonInterface` 删除仅打印使用的
  `PrintPageSize`、`PrintJobData` 与 `@ohos.print` 导入；base/en_US/zh_CN 删除
  仅这些适配器使用的 7 个打印/截图文案；仅剩 `print_tip_button` 的
  `base/element/color.json` 整体删除。删除后源码检索无上述符号引用。
- 清理后的首次资源编译报 `The array or object node 'color' cannot be empty`；
  删除空颜色资源文件后重建成功（`BUILD SUCCESSFUL in 40 s 568 ms`）。最终构建产物与
  权限清单见上节，权限数仍为 25，资源索引确认旧截图/打印键不存在。
- 工作区清理：删除全部 `.dsh-tmp`（旧 HAP 副本、含签名字段的历史配置备份、测试副本、
  门禁/构建日志、旧内核副本）、`electron/build`、`web_engine/build`、
  `account_quick_login/build`、`.hvigor` 缓存、`dist` 中的旧 ACL HAP；`dist` 只保留
  本条最终未签名 HAP，本地 `build-profile.json5` 保留。个人文件
  `docs/BUG-BACKLOG.md` 不属于本次清理范围，仍未跟踪。

## 未做与后续真机矩阵

- G-1 系统 X / Dock 退出 / 关机与 close 拦截；G-5 置顶与 801，以及验证 v40 引擎是否
  真正把 Obsidian 的 `setAlwaysOnTop` 接到 ArkTS `setWindowTopmost`。G-2/G-3/G-4/G-6
  均未登记，不列入本轮权限真机矩阵。
- 所有新增权限的 `bm dump`/实际 granted 状态；v2.3.0 所谓“用户曾经拥有”只能证明
  当时有清单与实现，不能证明该设备 Profile 实际授予。
- G-7 的登录模块清退，及历史遗留的三处 `FormAbility`、后台 taskKeeping 运行时。
