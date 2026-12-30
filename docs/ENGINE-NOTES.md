# 引擎事实与已知问题

> 本文记录代码无法表达的内容：当前引擎基座、实测取证、向引擎上游反馈的问题。
> 迁移过程的逐轮记录已归档到 `archive/ELECTRON-UPGRADE-PHASE0.md`。

## 1. 当前基座

| 项 | 值 | 来源 |
|---|---|---|
| 运行时 | Electron-OH v40.0.1，引擎自报 `electron=40.0.1-release` | 发布包 `v40.0.1.20261028.2-release.zip` |
| Chromium | 144.0.7559.76 | `libelectron.so` 字符串与 `process.versions.chrome` |
| Node | 24.11.1 | 同上 |
| 发布包 | 385,446,137 B，sha256 `5268fe3c…b1ac` | CPF-Electron releases |
| `libelectron.so` | 186,990,528 B，sha256 `3afb8387…de46` | `electron/libs/arm64-v8a` |
| `libadapter.so` | 7,807,136 B，sha256 `d6ab5617…d687` | 同上 |
| `libffmpeg.so` | 2,206,464 B，sha256 `9e1d6a49…b1b8` | 同上 |
| Obsidian | 1.16.2，asar sha256 `2cd0ee58…48d84` | `scripts/obsidian-artifacts.json` |
| 渲染补丁 | rev 254 | `scripts/patches/touch-mode.js` |

JS 侧 `process.versions.electron` 由 `main-process.js` 与 `touch-mode.js` 的 shim 统一为
`28.2.3`（引擎原生值 `v40.0.1-release` 的 major 解析为非数，shim 走兜底）。主进程
`to=parseInt(Wi.split(".")[0])` 因此为 28：`to<21`、`to>=29`、1.16.2 新增的 `to>=37`
三个分支都为 false。不要把 shim 或文本 floor 抬高。

原生库的唯一事实来源是 `scripts/native-libs-manifest.json`：`verify-native-libs.cjs`
按它校验 ELF 魔数 / 尺寸 / sha256，`check-version-drift.cjs` 再把它与本表、
`docs/RELEASE.md`、补丁 rev 互相核对。**换引擎二进制必须同一个提交里改 manifest、
本表与 RELEASE 清单**，否则门禁失败（2026-12-13 审计 OHS-003 的成因就是只换了二进制）。

`libadapter.so` 与 `libelectron.so` 必须同代。只替换引擎二进制、保留旧 ArkTS 壳，
或反向操作，都会出现接口缺失。

## 2. 已知引擎缺陷：窗口缩放因子不跟随显示密度

### 2.1 现象

自由多窗打开时，系统把显示密度从 2.25 降到 1.9125。退出后密度恢复 2.25，
窗口矩形也恢复为 `[0 0 2800 1840]`。引擎仍按 1.9125 换算：

```
2800 / 1.9125 = 1465 CSS 像素（正确值 1244）
1465 × 2.25 = 3296 像素（超出窗口 18%）
```

自由多窗内方向相反：窗口 1644 像素，引擎按 2.25 折算成 732 CSS 像素，
正确值 860，网页内容比窗口小 15%。

### 2.2 取证

设备日志（MatePad Air，API 26，历史 2030055 构建）：

| 时刻 | 场景 | 系统密度 | 渲染层视口 | 换算 |
|---|---|---|---|---|
| 20:37:02 | 触摸全屏 | 2.25 | 1245×818 | 2801 像素，等于窗口 |
| 20:37:11 | 自由多窗内 | 1.9125 | 860×609 | 1644 像素，等于窗口 |
| 20:37:18 | 退出自由多窗后 | 2.25 | 1465×963 | 3296 像素，超出窗口 |

二进制取证：`UpdateWindowDeviceModeSwitchCB` 的处理函数位于 `0xf3b20`，
只把模式写入全局变量后返回，不更新窗口缩放。`ScreenAdapter::ConvertDisplay`
（`0x700b08`）能读到最新密度，但窗口的 px→DIP 换算不使用它。

`OnDisplayChangeCallback` 不会让既有窗口重新读取密度。重新推送同一矩形无效，
因为换算仍用旧缩放。

### 2.3 壳层兜底：乘性校准

`ohsidianCalibrateViewport` 做闭环校正。

```
渲染层报告 innerWidth/innerHeight/dpr/ts + pushId/pushNonce/pushSeq → ohsidian-viewport.json
分子 = 实际推送的视口（可绘制区）
s ← s × (推送值 / 渲染值)，钳位 [0.5, 2]
收敛后比值≈1，保持系数，不再清零
形态翻转 / 密度变化 / 窗口尺寸变化超过 8 像素 → 整组复位（系数+矩形+签名）
复位后 400 毫秒内不学习（磁盘上的上报仍描述旧几何）
上报 pushId/pushNonce/pushSeq 与本阶段最新推送不完全一致 → 不学习（D-6 因果门；
  Round-21 已删除 ts 兜底：缺因果字段的上报一律不学，安全方向为暂停校准）
push 信号 seq 仅在文件写成功后提交；每舞台 nonce 防止重启后 seq 重置造成的旧报告碰撞
读取失败（含 BOM）→ 每 10 秒一条 warn，不再静默失效
```

推导：设引擎缩放为 `e`，推送 `p` 后渲染层报告 `p/e`，则 `s ← s × e`。
`s` 收敛到 `e` 后渲染值等于推送值，控制器停止。

推送侧也按同一口径门控：窗口矩形离开已校准矩形超过 8 像素，或离开窗口形态的
200 毫秒迟滞尚未到点时，推送**不带** `s`。这一条是退出自由多窗时「18% 超界」的
直接修复——状态事件先于密度恢复到达时，旧形态的 `s` 被用到刚恢复的整屏窗口上。

限制：校准只修正布局。输入坐标仍由引擎按旧缩放换算，右侧与底部约 18% 的区域
可能点击偏移。彻底解决需要引擎修复。

### 2.4 上游建议

在 `ScreenAdapter::OnDisplayChange` 中通知所有 `WindowAdapter` 重新读取密度，
并重发窗口尺寸事件；或新增 JSI `AppWindow.SetDeviceScaleFactor`。


### 2.5 系统侧成因

系统在进入自由多窗时把显示密度降到最小档，并记住原值；退出时恢复。本机实测
2.25 降到 1.9125，即 2.25 乘 0.85，与「最小档」的倍数一致。

因此这是系统设计行为与引擎缺陷的叠加：系统按设计切档，引擎没有重新锁定缩放。
壳层校准只能修布局，输入坐标仍在引擎内按旧缩放换算。

### 2.6 校准的止损条件

引擎可能忽略补偿后的视口推送。此时渲染层上报值不变，继续按同一份读数乘算会让系数
发散到钳位上限，并把远超窗口的尺寸推给引擎（实测 1644 像素窗口被推 3288 像素）。

止损规则：每份新的渲染层上报只允许调整一次；上报未变化时不再读取。单次比值钳位
0.7 到 1.4，系数钳位 0.5 到 2.0。

止损必须配复位钥匙（审计 R-01）：止损只该拦住「同一份读数反复乘算」，不能把整个
补偿冻死。复位键是**几何事件**，不是新读数：

- 形态翻转（触摸 <-> 窗口）、密度变化、窗口矩形变化超过 8 像素，三者都整组复位；
- 复位后 400 毫秒内不学习，等渲染层按新几何重新上报；
- 引擎一旦忽略补偿推送，读数不变，止损只在「同一矩形」内生效；形态一换即重试。

此前缺失复位键的后果：第一次退出自由多窗正常，第二次起渲染层上报签名与上次完全
相同，校准直接跳过，15%/18% 偏差永久化。

## 3. 与 main 分支的机制对照

main 使用旧引擎，rebase 分支使用 v40。两者不是同一套接口，不能逐行平移。

| 关注点 | main | rebase 现状 |
|---|---|---|
| 形态判定 | 电脑模式开关加实时窗口状态 | 电脑模式或 `isInFreeWindowMode()` 或实时浮窗状态；密度兜底 |
| 发布 `systemMode` | 形态机按形状记忆决定 | 实时形态决定 |
| 布局全屏 | 触摸形态与全屏窗口都开启 | 相同 |
| 系统栏显隐 | `setWindowSystemBarEnable([])`，始终隐藏 | 同一接口，可配置；隐藏要求处于全屏状态 |
| 状态栏配色 | 未处理 | 透明底色加深浅色图标 |
| 标题栏策略 | `appDrawsFrame()` 判据；平板自由窗强制系统标题栏 | 同一判据；自由窗强制，电脑模式尊重用户样式 |
| 视口基准 | 触摸用整窗，窗口用可绘制区 | 相同 |
| 安全区发布 | 覆盖显示区时隐藏只给底部，可见给顶部加底部 | 相同 |
| 深浅色 | ArkTS 推送主题源 | ArkTS 推送加主进程 `nativeTheme.themeSource` |
| 矩形纠正 | 触摸形态自愈加钳制 | 形态机自愈加事件口径强制加钳制 |

## 4. 引擎接口接线状态

| 接口 | 状态 |
|---|---|
| `registerDisplayMonitor` | 已接，启动时注册 |
| `registerAvailableAreaMonitor` | 已接 |
| `OnDisplayChangeCallback` | 密度校正时手动调用，监视器自动调用 |
| `UpdateWindowDeviceModeSwitchCB` | 已接，只写模式，不影响缩放 |
| `SetWindowShadow` / `SetWindowIcon` / `SetFocusable` | 已实现 |
| `ShiftWindowMouse/TouchEvent` | 已实现 |
| `setContentProtection` → `setWindowPrivacyMode`（主窗/子窗/悬浮窗） | **未登记 `PRIVACY_WINDOW`**：绑定仍在，但 Obsidian 核心 `app.js` / `main.js` 与 OHSidian 均无 `setContentProtection` 调用，核心不需要；仅第三方插件兼容面，按最少权限撤回声明 |
| `setAlwaysOnTop` → `setWindowTopmost`（主窗） | 2026-12-31 **保留 `WINDOW_TOPMOST`**：Obsidian 核心有 `window:toggle-always-on-top` 命令和菜单调用 `setAlwaysOnTop`，ArkTS adapter 调 `setWindowTopmost`。但 v40 原生库的 `AppWindow` 绑定清单没有该绑定名，引擎到适配器是否真正走到待验证；权限列表只列 PC/2in1，接口还要求自由窗口状态，否则可能返回 801 |
| `onPrepareToTerminate` / `onPrepareTerminationAsync`（系统关闭、Dock/托盘退出、关机） | 已接线。2026-12-31 回补 `PREPARE_APP_TERMINATE`（normal/system_grant）；系统回调到引擎 close/before-quit 的端到端结果待 PC 真机验证 |
| `PrintAdapter`（`@ohos.print`） | **未登记 `PRINT`**：Obsidian 核心导出 PDF 走 `printToPDF`，没有 `window.print` / `webContents.print` 调用；仅插件物理打印兼容面。v2.3.0 的 `closePrintFiles` 与 F54 `jobId:fd` 去重修复仍保留，但系统打印权限已撤回 |
| `CertManagerAdapter`（mTLS 客户端证书） | **未登记 `ACCESS_CERT_MANAGER`**：原生引擎有 `CertManagerAdapter` / `select-client-certificate` 代码，但 Obsidian 核心没有客户端证书处理或调用；普通 HTTPS / 同步不依赖，仅 mTLS 边缘场景可能用到 |
| `ScreenshotAdapter` / `PermissionManagerAdapter('screenshot')` | **未登记 `CUSTOM_SCREEN_CAPTURE`**：2026-12-31 复核发现只有 adapter 与绑定，Obsidian asar、OHSidian 主进程/补丁和原生绑定均未找到调用方；Obsidian 自带 “Take a screenshot” 走 `webContents.capturePage()`，不走系统全屏捕获。原权限声明与 `reason` 文案已撤回 |
| `setWindowLimits`（三个适配器） | 已实现，输入按 DIP 处理并换算为像素 |
| RunningLock / `powerSaveBlocker` | 2026-12-30 回补 `RUNNING_LOCK` 权限并回接 `onForeground`/`onBackground`；按 ability 实例去重，最后一个前台窗退后台才释放。平台上限与真机状态见 [BACKGROUND-BEHAVIOR](BACKGROUND-BEHAVIOR.md) |
| `HideKeeperAbility`（`WebBaseAbility.hideWindow()` 哨兵） | **未接线**：v40 上游新增的 PC hide 机制，当前无调用者；引擎 hide 走 `AppWindowAdapter.hideWindow(id)` → `hideAbility()` / `minimize()`。与平板后台留存无关，本轮不改 |

`LOCATION`、`APPROXIMATELY_LOCATION`、`ACCESS_BLUETOOTH` 的 `usedScene.abilities` 仍引用本 HAP
不存在的 `FormAbility`（2026-12-31 反向清查，本版未动）。本轮最终只登记
`PREPARE_APP_TERMINATE` 与 `WINDOW_TOPMOST` 两项新增权限；`PRIVACY_WINDOW`、
`PRINT`、`ACCESS_CERT_MANAGER`、`CUSTOM_SCREEN_CAPTURE` 均不登记。权限请求集合由
`scripts/check-permissions-drift.cjs` 按模块基线校验。

### 4.1 冷启动的外部实例窗口不应用 BrowserWindow 几何

从桌面图标冷启动时，系统先创建 EntryAbility 窗口，引擎随后才创建 BrowserWindow。
真机 hilog（2026-12-21，BKY-W10）顺序：
`onWindowStageCreate` → `free window mode at boot` →
`Create Electron BrowserWindow for external instance: browser1`，且整个启动过程
没有 `setBounds`。`<userData>/<vaultId>.json` 的 x/y/width/height 被 Obsidian 放进
BrowserWindow 构造参数，但这个属于外部实例既有窗口的构造不会移动 OHOS 窗口；
系统按自己的记忆恢复窗口。壳层在 `loadContent` 后按保存的 DIP 矩形主动
`resize`/`moveWindowTo` 是必需的，否则该文件里的几何在冷启动时被忽略。

## 5. 待上游修复清单

1. 窗口缩放跟随显示密度（第 2 节）。
2. `setWindowTitleMoveEnabled` 在平板恒返回 801。
3. 引擎透明通道缺失，`setOpacity` 只影响窗口背景。
