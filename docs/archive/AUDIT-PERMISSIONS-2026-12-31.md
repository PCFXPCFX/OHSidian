# 权限缺口手册核验与实施记录（2026-12-31）

> 输入：外部《OHSidian 权限缺口修复决策与实施手册：逐项判定、调用链与精确改法
> （2026-12-31）》。本文是该报告的逐项回应与当次证据，不作为当前行为文档；
> 当前行为以 [ENGINE-NOTES](../ENGINE-NOTES.md) 与构建产物为准。

## 基线与范围

- 分支 `main`，基线 `bfc3b46`，应用 `2.5.0 / 2050099`，渲染补丁 `rev 254`，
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

### G-2 `PRIVACY_WINDOW`：属实，已回补声明并更正文档

- `AppWindowAdapter.ets:1462` 等路径调用 `setWindowPrivacyMode`；SDK 对该 API 标注
  `@permission ohos.permission.PRIVACY_WINDOW`。权限定义为
  `normal / system_grant / since 9`，API 9–10 曾为 system_basic，API 11 起为 normal，
  **不是 ACL**。
- [ENGINE-NOTES](../ENGINE-NOTES.md) §4 原“需要 ACL 权限，当前降级”已改为权限事实与
  “真机行为待验证”。防截屏效果未在设备上验证。

### G-3 `PRINT`：属实，已回补声明并找回打印补丁

- `PrintAdapter.showPrintDialog` 调用 `print.print`，`PrintPdfFiles` 调用带
  `PrintDocumentAdapter` 的打印；SDK 对应接口标注 `@permission ohos.permission.PRINT`，
  权限定义 `normal / system_grant / since 10`。
- 原 HEAD 的 `closePrintFiles`、`printFiles` 数组、打开失败处理、成功/取消/失败关闭
  与空列表保护均缺失；v2.3.0 有完整补丁。已按 v2.3.0 找回（`PrintAdapter.ets:40,85`），
  同时恢复同文件同次被覆盖的 F54 去重（`writtenKey`，`:104-115`；见
  [AUDIT-FIXES](AUDIT-FIXES-2026-09-29.md) F54）。手册只列 fd 清理，未提 F54；
  只恢复 fd 会留下重复布局写入损坏 PDF 的已知回归。
- 仍只做到静态确认与构建成功；物理打印、取消/失败、连续打印的 fd 计数待真机验证。

### G-4 `ACCESS_CERT_MANAGER`：属实，已回补声明

- `CertManagerAdapterBind.ets` 注册安装个人证书、查询用户信任证书、移除、签名、
  取 CRL 和用户 ID 等绑定；adapter 使用 `certManager` / `certificateManager`。
- SDK `@ohos.security.certManager.d.ts` 对相关接口标注该权限；权限定义为
  `normal / system_grant / since 9`。未做真实 mTLS 端到端，也未用 `bm dump` 验证授权。

### G-5 `WINDOW_TOPMOST`：核心属实，设备/API 表述需收窄

- 绑定 `AppWindow.SetAlwaysOnTop` 存在，adapter `ohsidian_setAlwaysOnTop`
  （`AppWindowAdapter.ets:1444`）调用 `setWindowTopmost`。SDK 权限定义为
  `normal / system_grant / since 13`，**不是 ACL**；原 ENGINE-NOTES 的 ACL 说法已改。
- 手册“平板调用会因设备不支持失败”过于绝对。SDK `@ohos.window.d.ts` 的
  `setWindowTopmost` 标注 since 14，设备行为为“仅在支持并处于自由窗口状态时可正常调用”，
  其他状态/设备返回 801；官方权限页仅列支持设备 PC/2in1。文档按
  “权限列表仅列 PC/2in1；接口要求自由窗口，否则可能 801，adapter 记录失败”表述。
- 未验证置顶效果或其他形态的返回值。

### G-6 `CUSTOM_SCREEN_CAPTURE`：属实，已补 user_grant 声明与资源

- `PermissionManagerAdapter.ets:58-60` 有 `'screenshot' -> CUSTOM_SCREEN_CAPTURE`
  映射并走 `requestPermissionsFromUser`；`ScreenshotAdapter.ets:46` 调
  `screenshot.capture()`；SDK 对 capture 标注该权限。权限为
  `normal / user_grant / since 14`；声明本身不弹窗，运行时请求才可能弹。
- 已补 `reason: $string:screen_capture`、base/zh_CN 文案，以及四个真实 ability 的
  `usedScene`（`EntryAbility`、`BrowserAbility`、`StatelessAbility`、
  `TaskManagerAbility`，`when: inuse`）。
- 手册给出的门禁写法错误：当前清单的三个其他权限（LOCATION、APPROXIMATELY_LOCATION、
  ACCESS_BLUETOOTH）仍含 `"FormAbility"`，若在整份 manifests 上断言
  `!includes('"FormAbility"')`，门禁必然常红。本实现改为仅检查
  `CUSTOM_SCREEN_CAPTURE` 自身条目、真实 ability 列表、`inuse` 与两份文案资源；
  其余 `FormAbility` 按手册 §3 本版不动。仍属已知残留。
- 未触发真实授权弹窗或验证授权后的截图结果。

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
2. **G-6 门禁**：不能对整个清单断言没有 `FormAbility`（见 G-6），已改为条目级断言。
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

- 权限门禁正向 `PERMISSION-DRIFT: OK (30 requests in 2 modules match ...)`；
  在 `.dsh-tmp` 副本中分别删除 PRINT、新增 TEST_EXTRA、重复 INTERNET、从 electron
  删除 VIBRATE（INTERNET 仍同时在两模块），四种均退出 1 并准确报错；恢复后退出 0。
- `verify-release.cjs` 通过（仍只有既有的 Issue #2 / S-04 两项声明分支缺口 WARN）；
  `check-docs` 146 links / 0 broken；`check-version-drift` 42 checks OK；
  `verify-workflows` 通过；其余 `verify-*` 门禁在最终提交前实跑。
- 未签名 release 构建（DEVECO SDK、`product=default`、`buildMode=release`、
  `assembleHap --no-daemon`）：`BUILD SUCCESSFUL in 32 s 537 ms`，49 tasks，
  `WARN: No signingConfig found for product default`。本地签名 `build-profile.json5`
  构建前备份、构建后按 SHA-256 校验恢复。
- 产物 `dist/OHSidian-v2.5.0-ohsidian-icon-unsigned-permission-parity.hap`：
  146,269,050 B，SHA-256
  `9af2f5f432b8f504a5d8e3ef5c7d5dd20e1b1e6ea464ae0c1f6f2512ef4a4eff`。
  ZIP 共 76 条目、0 个签名类似条目；打包后的 `module.json` 含 29 项请求，六项均在；
  `CUSTOM_SCREEN_CAPTURE` 的 reason/usedScene 正确；未出现 normal
  `KEEP_BACKGROUND_RUNNING`、`backgroundModes` 或 `taskKeeping`。未安装。

## 未做与后续真机矩阵

- G-1 系统 X / Dock 退出 / 关机与 close 拦截；G-2 防截屏；G-3 打印对话框、取消/失败、
  连续打印 fd；G-4 授权/证书流；G-5 置顶与 801；G-6 首次授权弹窗/拒绝/允许后截图。
- 所有新增权限的 `bm dump`/实际 granted 状态；v2.3.0 所谓“用户曾经拥有”只能证明
  当时有清单与实现，不能证明该设备 Profile 实际授予。
- G-7 的登录模块清退，及历史遗留的三处 `FormAbility`、后台 taskKeeping 运行时。
