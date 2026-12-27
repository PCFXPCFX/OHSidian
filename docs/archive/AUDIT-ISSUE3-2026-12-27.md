# Issue #3 两份分析文档核验与改动审计

> 核验基线：`main@58d053a`（2026-12-27）。报告写作基线为 `86a27a16a`，后者的行号与部分
> 断言已过期；本文按函数名、事件流与实际源码复核。
>
> 核验对象：《OHSidian-Issue3-平板普通模式分屏菜单缺失-根因分析与修复方案》与
> 《OHSidian-Issue3-深入分屏-进入后的实际影响与bug清单》。
>
> 证据状态：代码事实 `STATIC_CONFIRMED`；形状机行为 `UNIT_TESTED`；本地 HAP
> `BUILD_VERIFIED`；两份报告所述的根因排序、菜单是否恢复及分屏 pane 状态语义都未取得
> `DEVICE_VERIFIED`。

## 1. 结论

两份报告的代码调查大部分成立：触摸平板启动显式传 FULLSCREEN、四个用户可见 Ability
没有声明 `supportWindowMode`、系统分屏被当作窗口形态、分屏退出后形状机滞留窗口族，
这些都能在基线源码中复核。

不能直接照单落地的部分：

1. “E1 零风险 / 行为中性”是推断，不是证明。官方缺省值与显式声明同值，但仓库历史明确
   记录显式声明可能改变系统呈现路径；本次把它作为低风险单变量验证，不据此宣称根因已定。
2. “2in1/PC/自由多窗完全不受影响”与当前 `createWindow` 代码不符：`touchFullscreen`
   直接调用 `isTouchFormFactorStrict()`，后者只看 `isPcMode()`，不检查自由多窗。因此
   E2 若实施会覆盖自由多窗内的新窗口路径，不能按报告的风险面直接合入。
3. BUG-1 成立，但建议条件 `profile !== PC2IN1` 过宽；实现收紧为 `profile === TABLET`，
   并删除被通用转移吸收的 `pcModeLeftPending`。
4. BUG-2 的代码链条件性可达，但“pane 仍在分屏时上报 MAXIMIZE”没有证据，且与官方
   “MAXIMIZE 仅在自由窗口态存在”的定义冲突；建议的 3 秒短忆没有可靠失效来源，会把真实
   退出分屏/全屏误判为窗口态，不采用。
5. BUG-3 是既有 200ms 迟滞的设计取舍，不改。

本次落地 E1（仅清单声明）与 BUG-1（通用 FULL_SCREEN 回归）。E2、
`windowMode=FULLSCREEN` 删除、processMode 实验、E3 运行日志和 BUG-2 短忆守卫均未夹带。

## 2. 第一份报告：菜单缺失与根因假设

| 报告断言 | 核验 | 证据与处理 |
|---|---|---|
| 基线 `86a27a16a`；触摸启动传 `WINDOW_MODE_FULLSCREEN` | 基本属实，基线过期 | 当前 `AppWindowAdapter.createWindow` 仍是同一触摸分支；`main@58d053a` 只另改了 PC 模式关闭后的驱逐校正 |
| 笔记窗是引擎 `startAbility` 二次拉起的 UIAbility | 属实（代码路径） | `createWindow` → `LaunchHelper.LaunchWithOptions`，`processMode` 恒为 `ATTACH_TO_STATUS_BAR_ITEM` |
| v2.2.1 与 v2.3.0 的 `AppWindowAdapter.ets` 相同 | 属实 | `git diff --exit-code v2.2.1 v2.3.0 -- web_engine/src/main/ets/adapter/AppWindowAdapter.ets` 为 0；不是 2.3.0 新增逻辑 |
| manifest 未声明 `supportWindowMode` | 属实 | 基线有 5 个 UIAbility，其中 4 个用户可见；HideKeeperAbility 非用户可见 |
| 官方缺省三模式，且非自由窗口态只有清单属性生效 | 属实（官方资料） | [OpenHarmony 窗口模式简介](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/windowmanager/window-mode-overview.md) 同口径；不能据此证明本机没有偏离缺省 |
| `windowMode=FULLSCREEN` 是主嫌，C1→C4 已有排序 | 未证实 | 没有真机 A/B，不能把 C1 写成根因；本次不删除 `windowMode`，不拿现有整屏几何安全网替代真机验证 |
| E1 零风险、理论行为中性 | 部分属实，风险结论过强 | 缺省与显式同值，但仓库 `227daba` 记录“声明本身会改变系统呈现路径，未验证”；本次只改四个用户可见 Ability 的声明，targetSdk 与最小尺寸保持回退 |
| `isTouchFormFactorStrict()` 在自由多窗也返回 false | **不属实** | 该方法只判 `!shared.isPcMode()`；`isTouchRegime()` 才叠加 `inWindowForm()`。E2 的实际影响面比报告写的更大，未合入 |
| `setSupportedWindowModes([FLOATING])` 路径可能裁菜单（C3） | 代码路径存在，触发未知 | 引擎闭源，仓库内看不到调用频率；未加入仅用于排障的 E3 日志，未改该映射 |

建议的 E0（用户侧兼容模式/手势分屏绕过）属于现场判别，不是仓库内可静态验收项；未写成
已通过。

## 3. 第二份报告：进入分屏后的影响

| 报告断言 | 核验 | 证据与处理 |
|---|---|---|
| SPLIT_SCREEN 被当作窗口形态，发布 desktop，无分屏专属渲染分支 | 代码事实成立 | `ohsidianStatusIsFreeWindow` 含 FLOATING/SPLIT_SCREEN；`ohsidianWindowFormWanted` 先判 PC/2in1/自由多窗/状态；发布与几何走同一入口 |
| BUG-1：SPLIT→FULL_SCREEN 在触摸表落 FULLSCREEN，Round-153 自愈永久失效 | **属实** | 原 FULL_SCREEN 臂只把来自 TOUCH_FULL/STARTING 的归为 TOUCH_FULL；SPLIT 落入窗口族，后续 `correctTouchFullscreen` 要求 shape 为 TOUCH_FULL。已实现通用返回臂并新增行为测试 |
| 修法应合并 pcMode-off 与分屏两个入口 | 属实 | 以 tablet + pcMode=false + freeWindowModeFlag=false 为条件，不再用一次性 `pcModeLeftPending`；保留观察者晚到重喂与 3 秒几何校正 |
| 建议条件 `profile !== PC2IN1` | 过宽 | 收紧为 `profile === TABLET`，避免 OTHER/phone profile 被误送回触摸族 |
| BUG-2：分屏 pane 最大化后状态为 MAXIMIZE，会把 pane 当触摸窗口 | 条件性；未证实触发语义 | 代码链在收到 MAXIMIZE 且不在 PC/2in1/自由多窗/尚未稳定的情况下可达；但官方定义 MAXIMIZE 仅在自由窗口态，未取得设备 `getWindowStatus()` 读数 |
| BUG-2 用 3 秒内见过 SPLIT 的短忆守卫 | 不建议 | 会把真实退出分屏/全屏误判为窗口态，且当前代码没有可证明的持续刷新与失效来源；未实现，已列入 WINDOW-BEHAVIOR/规格的待真机项 |
| BUG-3：退出分屏的 200ms 布局闪变 | 属实，既有设计 | 不单独调整；形状回归修复不改变迟滞 |
| 窗口恢复三闸、adapter 实时谓词、clamp 对半屏 no-op、per-window 发布无串扰 | 静态核对成立 | 只证明代码条件，不等于真机矩阵通过；无 `DEVICE_VERIFIED` |

## 4. 本次改动与验证

- `electron/src/main/module.json5`：EntryAbility、BrowserAbility、StatelessAbility、
  TaskManagerAbility 显式声明 `["fullscreen", "split", "floating"]`；不改
  HideKeeperAbility、targetSdkVersion 或最小尺寸。
- `WindowShapeMachine.ets`：新增 `fullScreenReturnsToTouch()`；触摸平板非 PC/非自由多窗时，
  窗口族收到 FULL_SCREEN 回到 TOUCH_FULL；删除 `pcModeLeftPending` 及其清理分支。
- `WebAbility.ets`：保留 PC 模式关闭后的观察者晚到重喂与事件时整屏校正，只同步注释。
- **构建阻塞修正**：基线 `WebAbility` 的局部 `window` 值遮蔽了 `@ohos.window` 导入，
  PC 模式分支的 `window.WindowStatusType.FULL_SCREEN` 在 ArkTS 编译失败（两处）。把
  `FULL_SCREEN` 值提取为模块常量 `OHSIDIAN_WINDOW_STATUS_FULL_SCREEN` 后编译通过；
  不改变状态值或判断逻辑。
- `scripts/verify-window-shape-machine.cjs`：直接加载生产 `.ets` 的行为测试（20 checks）；
  `verify-release.cjs` 新增四个 Ability 的声明与形状机断言；CI 与 RELEASE 门禁接线。
- 文档：WINDOW-BEHAVIOR、WINDOW-STATE-MACHINE-v2、PLATFORM-ADAPTATION、RELEASE、
  CHANGELOG 与本归档同步；另修正 PLATFORM-ADAPTATION §8.1 仍写 targetSdkVersion 26.0.0
  的旧行，当前实际值为 6.1.1(24)。

## 5. 验证证据

- `verify-window-shape-machine.cjs`：`WINDOW-SHAPE VERIFY: OK (20 checks)`，直接执行生产
  `WindowShapeMachine.ets`；覆盖 SPLIT 退出回归、自愈重臂、PC 模式、2in1、自由多窗。
- `verify-window-machine.cjs`：`WINDOW-MACHINE VERIFY: OK (69 checks)`；渲染层既有窗口决策
  未回归。
- `verify-release.cjs`：`RELEASE VERIFY: OK - no device-agent probe in app.js`，仅有仓库已声明
  的 Issue #2 与 S-04 WARN；新增 Issue #3 声明/形状机断言通过。
- `assembleHap --mode module -p product=default -p buildMode=release --no-daemon`：
  `BUILD SUCCESSFUL in 23 s 414 ms`，`BUILD_VERIFIED`。
- 本地 release HAP：`electron-default-signed.hap`，145,386,652 B，sha256
  `dace3885d40c23ae0923b7d8bd2db49fbbeced3fc1b4a7d9caeb381a25932a73`。
  包内 `module.json` 为 2.4.0/2040099；四个用户可见 Ability 的 `supportWindowMode`
  均为 `["fullscreen","split","floating"]`，HideKeeperAbility 未声明；
  `ets/modules.abc` 含 `fullScreenReturnsToTouch` 与
  `OHSIDIAN_WINDOW_STATUS_FULL_SCREEN`。这是打包内容核验，不是真机验证。
- 真机待测：普通平板模式窗口菜单是否出现分屏；手势/兼容模式进入分屏后退出是否回到
  `TOUCH_FULL`；分屏内最大化时 `getWindowStatus()` 的真实值；PC 模式关闭、自由多窗、
  2in1 对照。未取得 `DEVICE_VERIFIED` 或 `USER_ACCEPTED`。
