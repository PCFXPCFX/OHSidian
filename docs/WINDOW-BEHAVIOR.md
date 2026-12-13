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
| `isInFreeWindowMode()` 为 `true` | 窗口模式 | 立即 |
| 状态为 FLOATING 或 SPLIT_SCREEN | 窗口模式 | 立即 |
| 以上都不满足 | 触摸模式 | 延迟 200 毫秒 |

离开窗口模式的延迟用来吸收过渡期多步翻转。进入窗口模式不延迟。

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
6. 矩形纠正：窗口形态钳制，触摸形态强制整屏。
7. 发布模式文件。
8. 推送视口。

两个外部写入者只更新输入，不直接写窗口装饰：

| 写入者 | 行为 |
|---|---|
| `AppWindowAdapter.setUseNativeFrame` | **只提交请求**（`WindowShapeMachine.requestUseNativeFrame`），不写任何 WMS 装饰；单一入口在下一轮询按 M2 决策表执行（规格 v2.0 F10/D-2，装饰纪元握手已退役） |
| `WebAbility.updateAvoidAreaStatus` | 只设置布局全屏，随后调用统一的状态栏逻辑 |

引擎桥不再是写入者（规格 v2.0 F10）：`setUseNativeFrame` 只递增 `requestUseNativeFrame` 的
请求纪元，主入口在下一个轮询周期清空标题栏闩锁并按 M2 决策表重新断言。旧 R-04/R-05 的
「双谓词镜像 + 装饰纪元」过渡协议已退役，装饰写入只剩主入口一处。

## 5. 矩形纠正

| 形态 | 函数 | 行为 |
|---|---|---|
| 窗口形态 | `ohsidianClampWindowToWorkArea` | 只处理 FLOATING/SPLIT，主显示器，越界时缩放并居中 |
| 触摸形态 | `ohsidianForceFullscreenWindow` | 矩形与显示区近似相等且位于原点时跳过；否则缩放为显示区并移到原点 |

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
| `ohsidian-mode.json` | ArkTS 单写；**共享字段仅主窗口写**（`browser1`），每个窗口只写自己的 `windows[id]` 条目 | 共享：`systemMode`、`insets`、`colorScheme`、`fontScale`、`windowDecor`；逐窗口：`l/t/w/h`、`insetsTop/Bottom`、`decor`、`keyboard`、`systemMode`、`xcomponentId` |
| `ohsidian-viewport.json` | 渲染层单写 | `w`、`h`、`dpr`、`ts` |
| `ohsidian-ui-prefs.json` | 渲染层写偏好，ArkTS 补写 `systemCaptionAvailable` | 边框样式、按钮偏好、隐藏状态栏 |
| `ohsidian-push-<id>.json` | ArkTS 单写（每窗口一个文件） | 最近一次视口推送的 `id`/`seq`/`key`/`ts`，渲染层回显 `pushId`/`seq` 用于校准因果门（规格 v2.0 D-6）；窗口销毁时删除，主窗启动时清扫残留（B-06） |

**已知竞态（B-01，文档已披露、部分缓解）**：`ohsidian-mode.json` 是整文件读-改-写，
`tmp+rename` 只保证单次写不撕裂，不保证 lost-update。非主窗口发布时会在写入前**重新读一次**
并只沿用其中的共享字段（B-01 修复），把竞态窗口从「一整轮 apply」压到「读→rename 的毫秒级」；
残留风险仍存在但已不可感知（不会长时间回滚正确值）。彻底单一化（popout 改写 sidecar、
主窗轮询合并）列为中期方案，见 `docs/WINDOW-STATE-MACHINE-v2.md` 相关条目。

**身份歧义（B-02）**：两个窗口外接矩形相同/±2px 时，尺寸匹配无法区分；渲染层此时只在
**本窗有焦点**时采用焦点决胜，否则退回共享 `systemMode`，并且不向视口上报回显
`pushId`/`seq`（ArkTS 校准回退时间戳门）。校准侧另有 `pushId === xcomponentId` 硬校验，
异窗写入的报告不会被本窗学习。

`systemMode` 由实时形态决定：窗口形态发布 `desktop`，触摸形态发布 `touch`。
渲染层先按 `windows[id]` 条目（尺寸 + `focusedWindow` 匹配）取自己的 `systemMode`，
取不到才退回顶层共享值——因此弹 out 窗口发布 `desktop` 不会再把触摸全屏主窗口翻成桌面布局
（A-01）。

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

## 10. 校准恢复（R-01/R-02/R-03）

校准组 = 系数（宽/高）+ 已校准矩形 + 已处理上报签名。任何一项变化都必须整组复位，
否则第二次往返会命中「已处理签名」而永久冻结在 15%/18% 偏差上。

| 触发 | 行为 |
|---|---|
| 形态翻转（触摸 <-> 窗口） | 整组复位；此后的推送不带旧系数 |
| 显示密度变化 | 整组复位 |
| 窗口矩形变化超过 8 像素 | 整组复位，本轮不学习（等新读数） |
| 复位后 400 毫秒内 | 不读渲染层上报（磁盘上的上报仍描述旧几何） |
| 上报的 `pushSeq` 与最近一次推送不一致 | 不学习（规格 v2.0 D-6 因果门；渲染层回显它已看到的推送序号） |
| 上报没有 `pushSeq`（旧渲染层）且 `ts` 早于最后推送 | 不学习（A-06 时间戳兜底） |
| 上报签名与上次相同且矩形未变 | 不重复乘算（引擎忽略补偿推送时的止损） |

收敛后签名照常记录；只要矩形或密度再变，签名随之作废，因此每次形态切换都
重新获得一次补偿机会。

## 11. 布局翻转与生效延迟（规格 v2.0 D-5/D-8）

渲染层 `syncFromSystem` 发现发布的 `systemMode` 变化后，不再等固定 2000 毫秒：

| 阶段 | 行为 |
|---|---|
| 合并条件 | 待应用的目标值连续稳定 300 毫秒，且窗口几何（innerW×innerH@screenX,screenY）也稳定 300 毫秒 |
| 回归目标（B-04） | 目标等于**上一次已应用翻转之前**渲染的值（A→B→A 的 A）且距上次应用 <3 秒时，稳定窗放宽到 500 毫秒，吸收 WMS 中间态 |
| 硬上限 | 2000 毫秒（旧固定窗，防卡住的过渡永远不落） |
| 合并语义 | 窗口内的新翻转重置计时并只保留最新目标；回到已渲染值则零动作 |
| 手动路径 | 命令面板 override 立即应用并取消 pending 合并窗 |
| 重载次数 | 一次窗口操作最多一次 `location.reload()`；快速 A→B→A 震荡仍可能两次（B-04 已知权衡，真机矩阵第 1 行观察） |

边框样式（Obsidian `外观→窗口边框样式`）的生效链：渲染层每 **1 秒**把 `frame` 值
重发布进 `ohsidian-ui-prefs.json`，ArkTS 1 秒轮询做值比对后重应用；最长约 2 秒生效
（旧值：5 秒重发布 ⇒ 最长约 6 秒）。
