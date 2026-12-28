# 分屏/悬浮避让时效与底部越界审计核验（2026-12-28）

> 核验基线：`main@34fc6b4aaf25ce88ed2fd6f9f832ee510737a8b5`，版本 `2.5.0 / 2050099`，
> 渲染补丁 `rev 253`（修复前），Obsidian 1.16.2，Electron-OH 40.0.1-release
> （Chromium 144.0.7559.76 / Node 24.11.1）。
>
> 核验对象：《分屏/悬浮窗上下避让：迟避与底部越界——根因分析、官方实践对照与修复方案》。
> 报告基线 `7f5fe716d` 是当前 HEAD 的祖先；其间 `WebAbility.ets` 只有 clamp 判定修正，
> `touch-mode.js` 未变，报告引用的避让/发布/消费链路均可在当前树复核。
>
> 证据边界：本轮只做源码走读、类型声明核对、门禁实跑与本地构建；没有重跑真机的
> `[rect-probe]`、录像或 hilog，不新增 `DEVICE_VERIFIED` / `USER_ACCEPTED`。

## 1. 根因逐条回应

| 项 | 结论 | 当前树证据与说明 |
|---|---|---|
| R1 状态事件时同步读避让区，可能读到陈旧 0 | **属实** | `windowStatusChange` 直接调用 `ohsidianApplyWindowMode` → `ohsidianPublishSystemMode`，后者同步调用 `getWindowAvoidArea` 并立刻发布。官方说明该事件触发时窗口属性可能尚未更新；报告引用的 BKY-W10 `[rect-probe]` 是已有真机数据，本轮没有重测。 |
| R2 视口快路径与 insets 慢路径不对称 | **属实** | `windowSizeChange`/`windowRectChange` 立即调 `nativeContext.OnWindowSizeChange` 等；insets 却经 `ohsidianSchedulePublishMode` 的 180ms 去抖、模式文件，再由渲染层 200ms（隐藏态 1s）轮询消费。 |
| R3 `avoidAreaChange` 丢弃 NAV/CUTOUT | **属实** | 修复前处理器在 `data.type !== TYPE_SYSTEM` 时直接 return，而底部手势条在目标设备走 `TYPE_NAVIGATION_INDICATOR`。 |
| R4 300ms 单次 reconcile 不覆盖约 0.9s 过渡 | **属实** | `ohsidianScheduleViewportReconcile` 只有一个 300ms timer，没有稳定判定；后续尺寸事件虽有 180ms 去抖发布，但不保证覆盖 WMS 的后段更新。 |
| R5 resize 钩子不应用安全区 | **属实** | 修复前 `resize` 只清 `vpTimer` 并安排 250ms 后的 `ohsidianPublishViewport`，没有调用 `applySafeArea`。 |

补充排除项（算式错、键盘、WMS 0.79 缩放）与报告一致：本轮没有改
`ohsidianTopBarPx` 的 `drawableRect.top` 差值，没有改键盘通道，也没有把 insets
从引擎视口边界里扣除。

## 2. P1–P5 落地对照

| 项 | 落地 | 与报告伪代码的差异及原因 |
|---|---|---|
| P1 事件类型 | `onPadWindowStageCreate` 的 `avoidAreaChange` 接受 SYSTEM、NAVIGATION_INDICATOR、CUTOUT；都走 `ohsidianSchedulePublishMode` 与 `OnWindowRectChange`；仅 SYSTEM 更新 `statusBarHeight`、`displayAdapter` 与 `OnAvoidAreaChangeCallback` | 未改 180ms 去抖与 SYSTEM 原有侧效应。 |
| P2 阶梯 | 新增 `ohsidianTrackWindowedPlacement`、`ohsidianArmWindowedSettle`、`ohsidianRunWindowedSettleStep`。进入、离开或 FLOATING↔SPLIT 互切后，在 300/800/1500ms 推视口、重断言系统栏、发布，最多 3 次 | 伪码用 500ms 定时循环（会落在 500/1000/1500ms）且按 `snap === prev` 直接早停；连续两次陈旧 0 会误停。实现改为明确的 300/800/1500 三个槽位，早停要求两个相邻样本相等、至少一项大于 0、实时摆放匹配当前轮次。300ms 与既有 reconcile 合并；离开小窗同样启动一轮。 |
| P2 取消与重置 | timer 句柄 + `ohsidianWindowedSettleEpoch`；“armed 期间 `ohsidianScheduleViewportReconcile` 直接返回”；舞台创建/销毁取消 | 防止队列里已到期的旧回调跨摆放或跨舞台落地，也防止后续事件不断顺延截止时间。 |
| P3 resize 即时应用 | `touch-mode.js` 的 resize 先 `try{lastModeRaw=null;invalidateModeCache()}catch(eC){}`，随后 `try{applySafeArea()}catch(eA){}`；250ms 视口去抖不变 | 报告伪码只清 `lastModeRaw`。`applySafeArea → readInsets → readMode` 在 `modeCacheValid` 为真时直接返回旧 `modeCfgCache`，照抄伪码仍然读不到新文件；必须同时失效解析缓存。 |
| P4 陈旧零保护 | 在 `ohsidianPublishSystemMode` 的真实小窗分支 `touchWindowed && !fullscreenLike` 内：顶部仅在 `!skipSplitTop` 时缓存/恢复，底部独立缓存/恢复；触发时记 `[OHSidian] stale-zero guard kept insets` | 不在 `SPLIT` 的校准 top=0 上回填；缓存只在此分支更新，`fullscreenLike` 中间帧不污染；`ohsidianTrackWindowedPlacement` 与舞台创建/销毁清空。缓存为本次 Ability 实例内存的 CSS px。 |
| P5 CUTOUT | `ohsidianBottomBarPx` 对 SYSTEM、NAVIGATION_INDICATOR、CUTOUT 的 `bottomRect.height` 取 max，仍保留 `windowRect - drawableRect` 回退 | 与报告一致；顶部读数未并入 CUTOUT，避免改变 rev253 的 SPLIT 校准和 FLOATING 顶部语义。 |

## 3. 明确未做

- **不改全局轮询、180ms 去抖、视口口径、键盘通道**：沿用报告“明确不做”清单，避免拖动风暴和双重避让回归。
- **不注册 `windowStatusDidChange`**：报告将其列为可选增强。本机 DevEco SDK 的
  `@ohos.window.d.ts` 有 `@since 20` 的声明（`SessionManager`），但目标设备的实际
  能力和回调时机未做真机确认；有界阶梯已覆盖过渡，不把未证实的 API 作为依赖。
- **不改 WMS 0.79 缩放**：仍由引擎与壳层校准处理；本轮只修避让发布/消费时效。
- **不新增跨设备常量**：FLOATING/SPLIT 顶部与底部仍按真实读数；只有报告确认的
  BKY-W10 SPLIT 顶部 0 校准继续保留。

## 4. 防回归与证据

| 检查 | 结果 |
|---|---|
| `node --check scripts/patches/touch-mode.js` 及改动的门禁脚本 | 通过 |
| `node scripts/verify-window-machine.cjs` | **71 checks OK**；新增 resize 同时失效原始/解析缓存、先后顺序及 250ms 视口去抖断言 |
| `node scripts/verify-release.cjs` | 通过；新增 P1 类型白名单/SYSTEM-only 侧效应、P2 阶梯常量与 epoch/上限、P2 非零稳定样本、P4 小窗分支与清理、P5 CUTOUT max 源码断言 |
| `node scripts/check-version-drift.cjs` | **42 checks OK**；version 2.5.0 / patch rev 254 / 3 native libraries |
| `node scripts/check-docs.cjs` | 通过（链接与文档索引核对） |
| `node scripts/verify-mode-file.cjs` / `verify-workflows.cjs` / `verify-safety.cjs` | 通过 |
| `update-obsidian.mjs --repatch` + `verify-asar.cjs` | 通过；asar 内 touch-mode rev254 与 resize 断言一致 |
| 本地 release HAP 构建 | **BUILD SUCCESSFUL**（最终改动重编译 24s 944ms，原生命令退出码 0）；signed HAP 146,327,818 B，sha256 `8e885bb19cd29cd5d5e5f63103d6661fcfde0ab5f5128c712a4aace27c2143de`；只证明编译通过，不代替真机验收 |

**状态：`STATIC_CONFIRMED` + `UNIT_TESTED` + `BUILD_VERIFIED`（本地 release HAP）。**
尚未取得 `DEVICE_VERIFIED`，因此不写“已修复”。真机按原报告 §7 执行，重点补：

1. 进入/退出分屏与悬浮的前 1 秒录像，确认顶部不压条、底部内容不进入手势区；
2. hilog 核对 `windowed settle 1/3..3/3` 的 300/800/1500ms 序列、insets 稳定值
   （SPLIT top=0 / bottom=28 是 BKY-W10 的校准期望，换机需重测），以及
   `stale-zero guard kept insets` 只在过渡窗口出现；
3. FLOATING↔SPLIT 快速切换、退出回全屏后无幽灵 padding、弹出窗不串写；
4. 触摸底部让手势条显隐，确认 NAV 事件触发重发布；PC/自由多窗/2in1/键盘回归。
