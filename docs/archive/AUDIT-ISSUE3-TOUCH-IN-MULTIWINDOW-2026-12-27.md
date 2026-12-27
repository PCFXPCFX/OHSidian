# Issue #3 普通平板多窗内保持触摸呈现审计

基线：`main@accc31b`。范围：平板、未开 PC 模式、未开自由多窗；允许系统分屏/悬浮。

## 1. 根因与修复边界

`supportWindowMode` 已是三模式，缺的是系统识别所需 `deviceTypes.phone`。只补这一行会让
WMS 的 FLOATING/SPLIT 进入原状态机，而原 `publishValue()` 把平板窗口族直接发布为
`desktop`，运行时也把裸状态当作窗口形态，导致触摸排版被替换成桌面标题栏/侧栏。

本次修复采用两个轴：

- **物理摆放 `WindowShape`**：真实记录 TOUCH_FULL/FREE_FLOAT/SPLIT；从 FLOATING/SPLIT
  最大化或回到 FULL_SCREEN 归一到 TOUCH_FULL。
- **产品呈现 `PublishMode`/运行时形态**：普通平板始终 TOUCH，不论物理摆放；
  只有 PC 模式、2in1、自由多窗选择桌面呈现。

## 2. 实现审计

- `electron/src/main/module.json5` 的 `deviceTypes` 增加 `"phone"`，不再移除用户需要的
  系统多屏入口。
- `WindowShapeMachine.publishValue()` 增加普通平板分支返回 TOUCH；
  `isTouchRegime()` 在普通平板的 FREE_FLOAT/SPLIT 也为 true；FLOATING 记录
  FREE_FLOAT（不再当作失守的 TOUCH_FULL 毛刺），MAXIMIZE 从窗口族回 TOUCH_FULL。
- `WebAbility` 的 `ohsidianHasLiveWindowPlacement` 仅用于物理摆放；
  FLOATING/SPLIT 下 `layoutFullscreen=false`，几何走钳制/保留真实矩形，不强行整屏；
  形态缓存仍为 touch，系统标题栏不显示，桌面侧栏不启用。手机旧分支保留，PC/2in1/
  自由多窗原有规则与迟滞未改。
- `ohsidianComputeViewportBound` 对非铺屏摆放改用 drawableRect；实测浮窗 drawableRect
  与 windowRect 相等，因此**不单独宣称它解决了上下裁切**。

## 3. 真机验证（BKY-W10，普通模式）

- 全屏菜单四项：分屏 / 切换悬浮窗 / 窗口最小化 / 关闭。
- 悬浮：`shape TOUCH_FULL→FREE_FLOAT`，WMS `Mode=102`，矩形约 `[1983,242,954,1696]`；
  日志 `systemMode=touch windowDecor=none layoutFullscreen=false`；稳定后触摸排版随浮窗
  宽度，无桌面侧栏。系统浮窗顶部控制条仍由 WMS 绘制。
- 点击正确的最大化按钮（不是最小化）：`shape FREE_FLOAT→TOUCH_FULL`，WMS 回
  `[0,0,2800,1840]`、Mode 1，恢复触摸全屏；中途出现 1300002 重试日志，最终全屏
  触摸内容正确。
- 分屏：`shape TOUCH_FULL→SPLIT`，WMS `Mode=105`、`[0,0,1391,1840]`；日志
  `systemMode=touch windowDecor=none layoutFullscreen=false`。稳定后左侧 OHsidian 为
  触摸排版，无桌面侧栏；退出分屏 `SPLIT→TOUCH_FULL`，WMS 回全屏触摸。

证据：`UNIT_TESTED`（状态机 25 checks、窗口决策 69 checks、release/文档等门禁）、
`BUILD_VERIFIED`、`DEVICE_VERIFIED`（悬浮、最大化、分屏、退出；普通平板未开自由多窗）。
自由多窗与 PC 的运行时回归未在本轮真机执行。

## 4. 尚未解决的适配问题：上下裁切

临时 `[rect-probe]` 真机数据（已从提交移除）：

| 场景 | windowRect(px) | drawableRect(px，窗口内) | TYPE_SYSTEM.topRect | bottomRect | nav bottomRect |
|---|---|---|---|---|---|
| 浮窗 | `1983,242,954,1696` | `0,0,954,1696` | `h=87` | 0 | 0 |
| 分屏（稳定） | `0,0,1391,1840` | `0,0,1391,1840` | `h=72` | 0 | 0 |

显示为 `2800x1840@2.25`；浮窗矩形右下到 `(2937,1938)`，原始值超出屏幕。WMS 对浮窗
有约 0.79 的动画缩放，因此不能直接把未缩放 windowRect 裁到屏幕像素。

**下一步数据采集结论**：

1. 内容矩形优先看 `WindowProperties.drawableRect`（相对窗口左上，px），别拿
   `windowRect` 当可绘制区；本机浮窗两者等大，说明不能靠 drawable 扣除顶部系统浮窗条，
   它由 AvoidArea 单独报告。
2. 上/下安全区来自 `getWindowAvoidArea(TYPE_SYSTEM / TYPE_NAVIGATION_INDICATOR /
   TYPE_CUTOUT)` 的 `topRect/bottomRect`；本机浮窗/分屏顶部必须避让 87/72px，底部 API
   报 0。当前 `ohsidianPublishSystemMode` 在 `fullscreenLike=false` 时把 top/bottom
   inset 都发 0，是顶部溢出/被覆盖的直接缺口，尚未修复。
3. 同时采集 `display.getDefaultDisplaySync()` 的 width/height/density、WMS 的实际缩放、
   渲染层 `innerWidth/innerHeight/devicePixelRatio` 与视口回传；浮窗 `windowRect`
   下沿超过屏幕不代表实际可见区域必然越界，需要确认缩放后再决定是否按显示区相交。
4. `layoutFullscreen=false` 时不能沿用触摸全屏的 insets=0；应在物理摆放为
   FLOATING/SPLIT 时按 AvoidArea 计算并发布触摸布局的上下 inset，再验证底部是否仍有
   50–100px 被裁。此项需要下一轮单独单变量修改与真机回归，不与本次形态修复混在一起。

## 5. 后续实现与真机结果（2026-12-27）

- `ohsidianPublishSystemMode` 新增 `touchWindowed = touchLayout && publishedWindowPlacement`；
  `fullscreenLike || touchWindowed` 时按原有公式发布 inset。桌面/自由多窗浮窗不进入该分支。
- 真机发布值：浮窗 `insetsTop=38.6667, insetsBottom=0`；分屏稳定后
  `insetsTop=32, insetsBottom=28`（分屏中底部会从 0 变为 28，须等系统栏与动画都稳定）。
  状态均为 `systemMode=touch, windowDecor=none`。
- 复测曾把两种非最终画面误判为裁切：①只点了“分屏”但左侧出现窄条时，系统还在等选择
  第二个应用；此时应用上报的 l=-562 是系统过渡值，继续 `aa start` 打开设置后恢复 l=0。
  ②该中间态截图中只剩标签栏边框，是 Obsidian 自动隐藏导航的过渡帧；重启后按完整流程
  （选择第二个应用并等待稳定）截图，顶部标签栏图标、标题、关闭和加号均完整可见。
- 最终渲染层实测（稳定分屏）：`innerWidth=619, innerHeight=818, dpr=2.25`，
  `.workspace-split.mod-root` `padding-top=32px`，标签栏 32–72、工具栏 72–124、
  `.view-content` 124–818.2；DOM 无裁切、无负偏移。向上/向下滚动到底后正文在窗内
  结束并留有空白，没有不可达的底部内容。浮窗 `424×754`，`is-phone` 布局下
  `.view-header` 为 `top=38.7, h=44.4`，`mobile-navbar` 为 `top=683.2, h=52`，
  顶部工具区完整（`mobile-navbar` 在平板宽度拓扑下不可见，但也不遮挡内容）。
- 结论：inset 发布缺口已修，普通平板触摸悬浮/分屏的上下裁切在完整流程下已消失
  （STATIC_CONFIRMED + UNIT_TESTED + BUILD_VERIFIED + DEVICE_VERIFIED）。尚无
  USER_ACCEPTED；PC/自由多窗真机回归未在本轮进行。

## 6. 续修（2026-12-28）：分屏失焦标签消失与顶部过避让

- 用户反馈“上面都被遮挡了”属实。分屏右侧应用（实测 Miju，打开 PM2.5 弹窗取得焦点）
  激活后，Obsidian 从 `body` 移除 `is-focused`；暗色主题下 tablet/mobile 的标签标题
  与图标颜色接近背景色，只剩标签轮廓，看起来像顶部被遮挡。此前只截到 Obsidian 仍然
  focused 的帧，漏掉该状态，结论不成立。
- 第一次补 `is-focused`（rev252）后用户又指出“避让多了，有空白”，随后反馈“又没有避让
  了”：一是分屏触摸标签栏已自行避开系统拖动点，我们额外发布 72px 顶 inset 造成大块
  空白；二是最初的 pin 只在 `applySafeArea()` 中调用一次且依赖 `resolveSystemMode`，
  在某些失焦/重排后没有持续生效，标签再次只剩轮廓。
- rev253 的修复分两处：
  1. 渲染补丁新增 `ohsidianPinTabletTabFocus()`，直接用 `cfg.systemMode==="touch"`
     判断，在 `applySafeArea()`、`window.blur` 和 200ms `pollTick` 三处调用，仅作用于
     `body.is-tablet.is-mobile`，持续补回 `is-focused`；桌面/自由多窗分支不干预。
  2. ArkTS 在触摸 FLOATING/SPLIT 的 inset 发布中新增 `skipSplitTop`：稳定 SPLIT
     不发布顶部 inset（最终 `insetsTop=0`），仍发布真实底部 `insetsBottom=28`；FLOATING
     维持顶部真实值，整屏 fullscreenLike 路径不变。
- 最终 rev253 包真机验证：安装后保留原分屏/右侧 Miju 弹窗状态，等 3 秒再截图。左侧顶部
  标签图标、标题、关闭、加号与工具栏完整可见；亮度行带为标签 `92–141px`、工具栏
  `198–241px`（全屏正常态为 `107–156px`），不再像 rev252 那样把标签推到 `164–213px`
  留下额外 72px 空白。发布文件同时为 `systemMode=touch, insetsTop=0, insetsBottom=28`。
  该结果证明本轮这两个已复现问题在最终包上消失；`USER_ACCEPTED` 仍待用户确认，未做
  PC/自由多窗真机回归。
