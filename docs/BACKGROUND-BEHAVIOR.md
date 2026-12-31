# 后台留存与运行锁

> 日期：2026-12-30。基线：`main` 的 `8222c48`；应用 `2.5.0 / 2050099`；
> Obsidian 1.16.2；渲染补丁 rev 254；Electron-OH v40.0.1；Chromium 144.0.7559.76；
> Node 24.11.1；DevEco SDK 26.0.0.105。
>
> **结论先行：L1（引擎对齐）已落地。平板后台常驻的 L2（长时任务 taskKeeping）**
> **需要受限 ACL，当前未获批、运行时也未实现，不能宣称“后台留存已修复”。**
> 2026-12-30 追加：仅为安装试验，在 HAP 清单声明了受限 ACL 请求
> `KEEP_BACKGROUND_RUNNING_SYSTEM`；本地安装 APP 流水线剥离该请求。**清单声明不是
> 权限授予，也不等于 taskKeeping 已接线。**

## 1. 结论

1. v40 基座替换后，`web_engine` 同时丢了两样东西：`RUNNING_LOCK` 权限声明，
   以及 `WebAbility` 对 `onForeground`/`onBackground` 的覆盖。前者让 v40 上游
   adapter 的 `runningLock.create()` 必然失败，后者让已经移植过来的
   `notifyAppForeground/Background` 没有任何调用者。
2. 本轮恢复 `ohos.permission.RUNNING_LOCK`，在 `WebAbility` 回接
   `onForeground`/`onBackground`/`onDestroy`，并把 adapter 的“全局布尔”改为
   **按 ability 实例去重的前台窗口集合**：只有最后一个前台窗口退后台才释放
   常亮与 `prevent-app-suspension` 锁，`onDestroy` 清理未走 `onBackground`
   就被销毁的窗口。这样既恢复电池护栏，也不在分屏/多窗下让第一个退后台的
   窗口误释放其他窗口仍需要的锁。
3. 这些改动修复的是**引擎接口对齐与耗电护栏**。`RUNNING_LOCK` 只在 API 23+
   生效，`BACKGROUND_USER_IDLE` 的语义是阻止系统闲时睡眠，不是阻止应用被挂起；
   因此它们不构成平板后台常驻方案，不要拿权限回补当作留存修复。
4. 根据报告提供的华为官方规则，普通平板上 `deviceTypes` 含 `phone` 会让窗口
   退后台驱动 UIAbility 后台化，而仅声明 `tablet`/`2in1` 的“PC 类应用”享受
   生命周期豁免。该规则本轮通过官方文档检索摘要复核到条文，但 **v2.3.0 /
   v2.4.0 / v2.5.0 的真机 A/B 本轮没有执行**，`v2.4.0` 是否早已回归仍未钉死。
   不撤 `phone`：它是 Issue #3 分屏入口的既有修复，且手机适配实验已说明撤/留
   `phone` 与后台留存是同一字段的两面。
5. L2 的官方路径是长时任务 `TASK_KEEPING`。普通平板（非 PC/2in1）从 API 21
   起需要受限 ACL `ohos.permission.KEEP_BACKGROUND_RUNNING_SYSTEM`；没有 ACL
   时调用只会得到 `9800005`。2026-12-30 的后续改动把该权限**请求**写入 HAP
   清单，供未签名 HAP 安装试验；HAP 流水线保留，本地安装 APP 流水线在一次性
   清单中移除。仍没有加入 `KEEP_BACKGROUND_RUNNING` normal 权限、
   `backgroundModes: ["taskKeeping"]` 或 `startBackgroundRunning` 调用。

## 2. 对报告《后台留存退化——根因核实与官方修复方案》的核实

| 报告条目 | 核实结果 | 本轮依据与修正 |
|---|---|---|
| v2.3.0 声明 `RUNNING_LOCK`；v2.4.0/v2.5.0 丢失 | **属实** | `git show v2.3.0:web_engine/src/main/module.json5` 有该权限；本轮改动前 `main` 的 [module.json5](../web_engine/src/main/module.json5) 没有。 |
| v2.3.0 的 `RunningLockAdapter` 只做 `setWindowKeepScreenOn`，不持 `runningLock` | **属实** | v2.3.0 adapter 没有 `runningLock` import，也没有 `holdRunningLock`；因此该权限在 v2.3.0 是闲置声明，不能把当年的常驻归因于持锁。 |
| v2.5.0 的 `notifyAppForeground/Background` 已移植但没有调用者 | **属实** | `8288937` 只改了 adapter 和分享/深链；本轮改动前全仓只有定义与 `RunningLockAdapterBind` 的引擎方向绑定，`WebAbility`/`WebBaseAbility` 均无生命周期覆盖。`EntryAbility` 等四个 ability 只写 `super.onForeground()/super.onBackground()` 空壳，不能替代基类实现。 |
| 钩子只防“亮屏锁泄漏”，不是常驻机制 | **属实** | v2.3.0 钩子最终只到 `setWindowKeepScreenOn`；v40 adapter 另有 `prevent-app-suspension` 分支，但 `holdRunningLock` 用的是 `BACKGROUND_USER_IDLE`，且低于 API 23 直接返回。 |
| `HideKeeperAbility` 只有 `WebBaseAbility.hideWindow()` 的 `startAbility` 入口，实际 hide 走 `AppWindowAdapter.hideWindow(id)` | **属实** | 全仓搜索 `HideKeeperAbility` 仅 manifest、`HideKeeperAbility.ets`、`WebBaseAbility.ets:205-227`；没有 `.hideWindow()` 的无参调用；引擎绑定 `AppWindow.HideWindow` 到 `AppWindowAdapter.hideWindow(id)`，失败兜底 `minimize()`。v2.3.0 没有该 Ability，属 v40 新机制，不是旧能力退化。本轮不改；[ENGINE-NOTES](ENGINE-NOTES.md) §4 已登记“未接线”。 |
| 官方“平板设备生命周期差异化”规则是根因 | **机制方向有官方条文支持；具体版本回归待真机** | [Window Lifecycle 官方文档](https://developer.huawei.com/consumer/en/doc/HarmonyOS-Guides/window-lifecycle) 的 “Differentiated Behavior of UIAbility Lifecycle on Different Devices” 在平板描述中包含“可同时支持 phone 和 PC/2in1 的应用会驱动 UIAbility 后台”。本轮只做了文档检索复核，没有拿到可用于引用的页面正文，也没有做三版 A/B；**不能把 v2.3.0 豁免、v2.4.0 回归或 v2.5.0 被回收写成真机已证**。 |
| Playbook 的“所有定制都有 `ohsidian` 前缀，`git grep -n ohsidian` 一次看全” | **不属实** | `onForeground/onBackground` 是标准 UIAbility 方法名，正是这个定位策略的结构性盲区，也是 8288937 漏接调用侧的原因。已修正 [ELECTRON-UPGRADE-PLAYBOOK](ELECTRON-UPGRADE-PLAYBOOK.md) 的表述，并要求生命周期钩子按固定清单核对。 |
| 报告 §5.2.2 的 `BackgroundKeepAlive` 示例可直接照搬 | **不属实（示例逻辑有缺陷）** | `if (++this.foregroundWindows > 0) return;` 恒为真，永远不会申请；`onAbilityForeground` 的 stop 条件写在计数归零之后、实际 `=== 0` 才返回、`> 0` 反而 stop，正反颠倒。示例还只给 `EntryAbility` 配 `backgroundModes`，但 `BrowserAbility`/`StatelessAbility`/`TaskManagerAbility` 也都可能是最后一个退后台的窗口 ability。本轮没有照抄该示例，也没有在未获 ACL 时加入 taskKeeping。 |
| taskKeeping 在非 PC/2in1 平板上从 API 21 起需要 `KEEP_BACKGROUND_RUNNING_SYSTEM` ACL | **属实** | 本地 SDK 26 的 `@ohos.resourceschedule.backgroundTaskManager.d.ts` 在 `BackgroundMode.TASK_KEEPING` 注释写明：API 21 起非 PC/2in1 需该 ACL；`PermissionDefinitions.json` 中该权限 `availableLevel=system_basic`、`since=20`。`RUNNING_LOCK` 为 `normal`、`system_grant`、`since=7`。 |
| v1.1.0 / v1.4.2 / v2.2.x 的逐 tag 核对、后端挂起 6–12 秒等细节 | **本轮未重做** | 报告结论的方向与已复核到的条目一致；没有重新拉取这些 tag，也没有在真机抓 hilog，不在本文当作独立证据引用。 |

## 3. L1 本轮实现

### 3.1 权限回补

[web_engine/src/main/module.json5](../web_engine/src/main/module.json5) 的
`requestPermissions` 恢复：

```json5
{ "name": "ohos.permission.RUNNING_LOCK" }
```

该权限是 `normal` 级、`system_grant`，不新增用户授权弹窗。恢复后
[RunningLockAdapter](../web_engine/src/main/ets/adapter/RunningLockAdapter.ets)
的 `runningLock.create('prevent_app_suspension', RunningLockType.BACKGROUND_USER_IDLE, …)`
才有权限成功；`< 23` 的 SDK 静默门保持不变。

### 3.2 生命周期钩子回接

[WebAbility](../web_engine/src/main/ets/ability/WebAbility.ets) 新增三个覆盖：

- `onForeground()` → `RunningLockAdapter.notifyAppForeground(this)`
- `onBackground()` → `RunningLockAdapter.notifyAppBackground(this)`
- `onDestroy()` → `RunningLockAdapter.notifyAppWindowDestroyed(this)`，然后调用
  `super.onDestroy()`

四个用户可见 ability（`EntryAbility`、`BrowserAbility`、`StatelessAbility`、
`TaskManagerAbility`）都已转发到 `WebAbility`；`WebEmbeddedAbility` 是
UIExtension，不在此链路内，保持原日志实现。三个钩子均单独 `try/catch` 并写
warn 日志，不吞异常后的返回值，不把失败当成功。

### 3.3 多窗语义：按窗口实例去重，而不是全局布尔或裸计数

本轮改动前 adapter 只有 `ohsidianAppForeground: boolean`，任何一次
`notifyAppBackground()` 都会把全局 `keepScreenOn(false)` 与
`holdRunningLock(false)` 都执行；如果直接把钩子接上，分屏里第一个退后台的窗口
就会误伤仍在前台的另一个窗口。现在：

- `ohsidianForegroundWindows: Set<Object>` 以**当前 `WebAbility` 实例**为身份
  （不是可复用的 `abilityId` 字符串，也不依赖 `xcomponentId` 的命名约定）。
- `notifyAppForeground(this)`：首次进入（集合从空变非空）时，按引擎记录的
  `ohsidianWantsDisplayOn` / `ohsidianWantsAppAwake` 重新应用 `keepScreenOn(true)`
  与 `holdRunningLock(true)`；重复调用是幂等的。
- `notifyAppBackground(this)`：删除该实例；集合仍非空则直接返回；只有集合为空
  才执行 `ohsidianReleaseAppLocks()`（`keepScreenOn(false)` + `holdRunningLock(false)`）。
- `notifyAppWindowDestroyed(this)` 复用上述删除与判定。它补的是“前台窗口被销毁
  但不经过 `onBackground`”的泄漏面：没有这一步，集合会永远留着旧实例，电池护栏
  再也不释放。
- 引擎侧 `start(lockType)`/`stop(lockType)` 的请求记忆（`ohsidianWantsDisplayOn` /
  `ohsidianWantsAppAwake`）保持不变；本轮不改变引擎调用的参考计数语义。

不要把它改成 v2.3.0 的裸计数：`onForeground` 重入会多加一次，实例不经
`onBackground` 就销毁会少减一次。两者都会让集合/计数长期非零，使护栏失效。

### 3.4 本轮明确不改

- **不撤 `phone`**：`deviceTypes: ["phone", "2in1", "tablet"]` 保持，回退 Issue #3
  的分屏/悬浮入口与手机安装面。
- **不接 `HideKeeperAbility`**：上游 v40 的 PC hide 语义，本轮没有 PC/2in1 全量
  回归，不把“关窗留哨兵”的行为变更混进来。
- **不改 `RUNNING_LOCK` 的 API 23 门、不改 `BACKGROUND_USER_IDLE` 类型**：这是
  v40 上游语义，本轮只补齐它缺的权限与调用侧。
- **不修改渲染层/asar**：渲染补丁 rev 仍为 254，本轮没有运行 `--repatch`，也没有
  新增 renderer 补丁。

## 4. L2 长时任务（taskKeeping）：运行时未实现，HAP 声明 ACL 请求

报告给出的官方方向成立，但当前仓库没有 AGC ACL 授权，也没有可写入签名 Profile
的受限权限批准，故本轮不交付“半成品 taskKeeping”。原因与前置条件：

1. 需要在 `electron/src/main/module.json5` 增加 normal 权限
   `ohos.permission.KEEP_BACKGROUND_RUNNING`，并给四个窗口 ability 都加
   `"backgroundModes": ["taskKeeping"]`（只给 EntryAbility 会在别的窗口最后退后台
   时校验失败）。
2. 平板还必须持有受限 ACL `ohos.permission.KEEP_BACKGROUND_RUNNING_SYSTEM`，
   需 AGC 申请、承诺书与签名 Profile 授权；PC/2in1 免 ACL。没有 ACL 时运行时
   调用只会得到 `9800005`，不属于可发布状态。
3. 运行时状态机必须基于“**最后一个前台窗口离开**”才 `startBackgroundRunning`，
   “**任一窗口回到前台**”就 `stopBackgroundRunning`；还要处理 start 尚未 resolve
   就回到前台的竞态（resolve 后立即 stop）、进程重建后的残留任务、以及
   `on('continuousTaskCancel')` 的取消原因日志。报告 §5.2.2 的示例不能直接使用。
4. `TASK_KEEPING` 结束后必须停止对应资源；纯闲置后台可能被系统一致性校验判定
   “未使用对应模式资源”而挂起，这需要真机 30 分钟闲置用例，不能用其他后台类型
   或假活绕过接入规范。

后续顺序：先申请 ACL → 获批后单独立项实现并补 `verify-release` 断言 →
平板上按 §5 真机矩阵验证 → 取得 `DEVICE_VERIFIED` 才可写“已修复”。报告提到的
用户侧“启动管理 → 允许后台活动”与“电脑模式”只能作为说明，本轮没有真机确认。

### 4.1 当前 ACL 试验边界（2026-12-30 追加）

- 按用户要求，[web_engine/src/main/module.json5](../web_engine/src/main/module.json5)
  的 `requestPermissions` 增加 `ohos.permission.KEEP_BACKGROUND_RUNNING_SYSTEM`，
  随 HAP 构建分发，用于验证 unsigned HAP 的安装/授权表现。
- 本地安装 APP 的 Developer ID Profile 不含该 ACL，故
  [prepare-local-install.js](../scripts/ci/prepare-local-install.js) 在一次性 APP
  工作区中移除它（与 `SYSTEM_FLOAT_WINDOW` 一并），APP 包不声明。
- **ACL 授予是签名 Profile 的属性，不是 manifest 文本。** unsigned HAP 没有签名，
  清单声明只是向系统请求；安装是否成功、权限是否授予，必须由用户真机尝试后才知道。
  不得写成“ACL 已获批/已授予”，也不得据此写“taskKeeping 可用”。
- 当前仍未声明 normal `KEEP_BACKGROUND_RUNNING`、未添加
  `backgroundModes: ["taskKeeping"]`、未调用 `startBackgroundRunning`；只做装包试验。
  若安装被拒或权限未授予，仍需走 AGC ACL 申请。
- 若 CI 配置了 `SIGNING_*`，同一默认 HAP 清单也会带该请求，但其签名 Profile 若没有
  该 ACL 同样不满足授权条件；ACL 获批前不要将 signed HAP 作为可安装产物，试验只用
  unsigned HAP。

**用户提示（2.5.1 发布说明，2026-12-31 审计 F-3）**：本版 unsigned HAP 携带
`KEEP_BACKGROUND_RUNNING_SYSTEM` 受限 ACL 的安装试验请求，仅用于安装/授权验证，
**不代表后台常驻功能可用**。若你的签名 Profile 未包含该 ACL，安装可能被拒（例如
Profile ACL 缺失类错误码）；请记录精确错误码与所用安装工具并回报。`v2.5.0` 不含该
请求；本地安装 APP 渠道也会在一次性工作区剥离它。

## 5. 仍需真机验证（未执行）

| 用例 | 预期 | 当前状态 |
|---|---|---|
| v2.3.0 / v2.4.0 / v2.5.0 同机同 vault，解锁态后台 15 分钟，`pidof` + 回前台是否重载 | 钉死回归起点与 `phone` 字段因果 | **未做**（报告 §8.1） |
| v2.4.0 锁屏态后台 15 分钟 | 判断锁屏路径/状态栏接入是否候选 A | **未做** |
| v2.5.0 退后台 hilog 是否出现对应 UIAbility `onBackground`，v2.3.0 是否没有 | 验证官方生命周期规则 | **未做** |
| 分屏：A 窗退后台、B 窗仍前台，`keepScreenOn`/运行锁不被误释放 | L1 多窗护栏有效 | **未做**（本轮仅静态断言 + 构建） |
| 引擎 `prevent-app-suspension` 请求后 hilog 无 201，`holdRunningLock` 成功 | L1 权限回补有效 | **未做** |
| 退后台/退出窗口后亮屏标志清除；旧 ability 销毁后不再泄漏集合项 | 电池护栏有效 | **未做** |
| L2 常驻 30 分钟、纯闲置 30 分钟、锁屏 30 分钟、通知消失与任务取消 | ACL 获批并实现后验证 | **本轮未实现，不可测** |
| 安装带 `KEEP_BACKGROUND_RUNNING_SYSTEM` 请求的 unsigned HAP | 安装是否成功、权限是否授予；失败的精确错误 | **未做**（产物已构建，待用户尝试） |

## 6. 门禁与证据状态

- 本轮新增的 `verify-release.cjs` 静态断言覆盖：`RUNNING_LOCK` 在
  `web_engine` manifest 中；`WebAbility` 三个钩子把 `this` 交给 adapter；
  adapter 以 `Set<Object>` 记录前台实例、集合非空不释放、无旧
  `ohsidianAppForeground` 布尔。
- 证据状态：**STATIC_CONFIRMED**（源码/manifest/SDK 类型核对）、
  **UNIT_TESTED**（Node 门禁脚本）、**BUILD_VERIFIED**（构建记录见 §6.1），
  **没有 DEVICE_VERIFIED，也没有 USER_ACCEPTED**。
- 本轮改动上真机前不得在 `CHANGELOG`、Release 说明或 issue 回复里写“后台留存
  已修复”或“已常驻”。

### 6.1 本地 HAP 构建

**L1（引擎对齐，2026-12-30 前段）**

- 命令（`DEVECO_SDK_HOME=D:\program\DevEco Studio\sdk`）：
  `node "D:\program\DevEco Studio\tools\hvigor\bin\hvigorw.js" --mode module -p product=default -p module=electron@default -p buildMode=debug assembleHap --no-daemon`。
- 结果：`BUILD SUCCESSFUL in 16 s 400 ms`，23 executed / 26 up-to-date，49 tasks。
- 产物：`electron/build/default/outputs/default/electron-default-signed.hap`，
  148,305,812 B，SHA-256
  `8e13eb5c441e60aa38f6f4346ddd386846716921a9082230802b7b0166daf224`。
  **未安装**，也未在真机上运行。
- 开包核对产物内 `module.json`：含 `ohos.permission.RUNNING_LOCK`；不含
  `KEEP_BACKGROUND_RUNNING`、`taskKeeping` / `backgroundModes`，与“L2 未实现”一致。
- 说明：打包前修复了本地未入库的 `web_engine/oh_modules` 中两个指向上轮已删除
  手机实验工程目录的 `inversify` / `reflect-metadata` 悬空 junction（改用根
  `oh_modules/.ohpm` 缓存）；否则 ArkTS 把 `inversify` 当外部依赖，产生与本次
  源码改动无关的大量类型错误。此环境修复不在提交内。
- 该产物只证明 debug 构建链通过（`BUILD_VERIFIED`），不证明权限在设备上已被
  授予、锁创建成功、或后台留存恢复；这些仍属 §5 的未执行真机用例。

**ACL 安装试验（2026-12-30 追加，unsigned release HAP）**

- 先用 `node scripts/ci/gen-build-profile.js`（清空 `SIGNING_JSON` / `LOCAL_INSTALL`）
  从 example 生成无签名配置，再以同一条 hvigor 命令、`-p buildMode=release`
  执行 `assembleHap`。
- 结果：`BUILD SUCCESSFUL in 45 s 774 ms`，42 executed / 7 up-to-date，49 tasks；
  hvigor 输出 `WARN: No signingConfig found for product default`，表明产物未签名。
- 产物：`electron/build/default/outputs/default/electron-default-unsigned.hap`，
  146,267,687 B，SHA-256
  `29b5e2177ac0b32c900a5eab27fd8b749da7eb005a64d6144197e514afe06ca6`；
  另复制到 gitignore 的 `dist/OHSidian-v2.5.0-ohsidian-icon-unsigned-acl.hap`
  供手动安装试验。**未安装**，也没有真机结果。
- 开包核对 `module.json`：含 `ohos.permission.RUNNING_LOCK` 与
  `ohos.permission.KEEP_BACKGROUND_RUNNING_SYSTEM`；不含 normal
  `ohos.permission.KEEP_BACKGROUND_RUNNING`、`taskKeeping` / `backgroundModes`。
  HAP zip 中没有 `META-INF`/签名条目；build 后已恢复本地带 debug 签名的
  `build-profile.json5`（gitignore，未入库）。
- APP 排除验证：把 `scripts/ci/prepare-local-install.js` 与三份 module 清单复制到
  `.dsh-tmp` 的一次性副本执行，退出码 0；`web_engine` 同时移除
  `SYSTEM_FLOAT_WINDOW` 与 `KEEP_BACKGROUND_RUNNING_SYSTEM`，三份 deviceTypes 都
  变为 `["2in1"]`。**未构建 APP**；该验证只证明 APP 流水线的一次性清单处理不请求
  两个 ACL，不证明 signed APP 真机安装/运行。
- 边界：清单里的权限名只是请求，是否授予取决于签名 Profile/系统校验；unsigned
  HAP 安装与授权结果未知，不能把本次 `BUILD_VERIFIED` 当作 `DEVICE_VERIFIED`。

## 7. 参考

- 报告原文（用户提供，不随仓库提交）：`OHSidian-后台留存退化-根因核实与官方修复方案.md`
- [窗口生命周期（官方）](https://developer.huawei.com/consumer/en/doc/HarmonyOS-Guides/window-lifecycle)
- [长时任务（官方）](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/continuous-task)
- [Background Tasks Kit 接入规范（官方）](https://developer.huawei.com/consumer/cn/doc/HarmonyOS-guides/bgtask-design-formula)
- [backgroundTaskManager API / 错误码（官方）](https://developer.huawei.com/consumer/cn/doc/harmonyos-references/errorcode-backgroundtaskmgr)
- 本地 SDK 26 类型：`@ohos.resourceschedule.backgroundTaskManager.d.ts`（`BackgroundMode.TASK_KEEPING` 注释）、
  `toolchains/lib/PermissionDefinitions.json`（两个权限的 `availableLevel`/`since`）。
- 相关代码：[module.json5](../web_engine/src/main/module.json5)、
  [WebAbility.ets](../web_engine/src/main/ets/ability/WebAbility.ets)、
  [RunningLockAdapter.ets](../web_engine/src/main/ets/adapter/RunningLockAdapter.ets)。
