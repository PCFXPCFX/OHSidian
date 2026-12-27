# OHSidian 发版前审计报告核验（2026-12-28）

> 核验基线：`main@7f5fe716d749bd1c50ec669bb9773181bb74b8f1`，提交时间
> 2026-12-28 00:11:33 +08:00。原报告写“2026-12-27 16:11”，是该提交的 UTC 时刻，
> 漏写时区并写成前一日。
>
> 核验对象：《OHSidian 发版前审计报告（2026-12-28）》对 `accc31b24` 之后 3 个提交及
> 发版就绪状态的审计。基线版本 `2.4.0 / 2040099`，渲染补丁 `rev 253`，Obsidian `1.16.2`，
> Electron-OH 引擎 `40.0.1-release`（Chromium 144.0.7559.76 / Node 24.11.1）。
>
> 证据边界：逐条看提交/tag、当前树函数级调用链、GitHub Release API 和本机门禁实跑；
> 本次没有重跑原报告引用的真机实验，不新增 `DEVICE_VERIFIED` / `USER_ACCEPTED`。

## 1. 核验结论

| 原项 | 结论 | 摘要 |
|---|---|---|
| F-1 版本错位 | **属实，一项子结论不准确** | 当前树确实改写了已发布 `v2.4.0` 的版本说明，且新的发版号未 bump。但 `release-version.cjs` 用当前树校验 `v2.4.0` 实际通过；“会拒绝重打旧 tag”不属实。真正的问题是旧 tag 已发布、下一版本不匹配。 |
| F-2 手机适配风险 | **部分属实** | 清单确实扩大为 `[phone,2in1,tablet]`，手机未适配的若干代码事实成立；但“手机恒发布桌面布局”和“两套发布谓词矛盾”是基于误读。README 与已发布 Release 原本已声明只支持平板/2in1。定为产品范围风险，不是已证实的手机回归。 |
| F-3 clamp 空转 | **属实** | `ohsidianApplyWindowMode` 的 live placement 分支调用 clamp，但函数内第一闸只认 `inWindowForm`，普通平板触摸 FLOATING/SPLIT 立即返回。已修并加门禁。 |
| F-4 `isTouchRegime` 桥回归 | **不属实** | `WindowShapeMachine.isTouchRegime()` 的 `allow*` 没有生产调用者；`AppWindowAdapter` 的同名私有方法读实时窗口状态，普通平板 FLOATING/SPLIT 下返回 false，不会命中报告列出的早退。 |
| F-5 设备校准/视觉/容差 | **属实（均非本次三提交引入的阻断）** | rev253 的 SPLIT 顶部 0、焦点钉住的副作用、无 ±1px 容差的覆盖判断均有代码依据；未新增真机结论。已补文档，容差项保留为低风险记录。 |
| 新发现 N-1 | **属实** | 多处文档/注释仍声称“手机装不上”“SPLIT 顶部 inset 待修”，与当前清单和 rev253 代码冲突；已修。 |

## 2. 逐条证据与处理

### F-1：已发布 2.4.0 的版本说明被改写

- 本地 annotated tag `v2.4.0` 指向 `96d294403ffd527b43bb5c3c37779eb1b28f70fc`
  （2026-12-22 17:01:53 +08:00）。该提交的 `AppScope/app.json5` 为
  `2.4.0 / 2040099`，`docs/CHANGELOG.md` 头部为 `Obsidian 1.15.1 · 渲染补丁 rev 250`，
  `touch-mode.js` 的 `OHSIDIAN_PATCH_REV` 为 250。
- GitHub Release API（<https://api.github.com/repos/PCFXPCFX/OHSidian/releases/tags/v2.4.0>）
  返回已发布、非草稿，发布时间 2026-12-22T09:33:06Z，含两种图标的 HAP、`.app.zip` 和
  `SHA256SUMS.txt` / `MD5SUMS.txt`。校验文件只证明附件完整性，不能单独证明内核版本；
  内核/补丁版本由 tag 文件和发布后的 CHANGELOG 记录证明。
- 核验时 `HEAD` 是 tag 后 13 个提交，仍写 `2.4.0 / 2040099`，但 CHANGELOG 头部却写
  `Obsidian 1.16.2 · rev 253`，并把 12-26、12-27、12-28 的新改动记在 2.4.0 节下。
  `check-version-drift.cjs` 只校验树内互相一致，不读 tag，故仍为 42 checks OK。
- **原报告错误子结论**：在当前树设置 `GITHUB_REF_TYPE=tag`、
  `GITHUB_REF_NAME=v2.4.0` 实跑 `scripts/ci/release-version.cjs`，返回
  `release version: 2.4.0 (code 2040099, prerelease false)`、退出 0；设置为 `v2.5.0`
  才因 `2040099 ≠ 2050099` 退出 1。脚本没有“已发布 tag 指纹”，不会因 tag 已存在而拒绝
  相同版本；阻止重打的是 Git/发布纪律。准确结论是：旧版本线已被占用，当前树没有可用的
  **新**版本 tag。
- **处理**：`AppScope/app.json5` → `2.5.0 / 2050099`；CHANGELOG 新开待发布 2.5.0 节，把
  12-26 之后的功能/修复移入；2.4.0 节恢复为 `1.15.1 / rev 250` 并保留正式版及后续
  资产重签记录。`RELEASE.md` 的适用版本、示例 tag/文件名同步为 2.5.0。

### F-2：手机安装资格扩大，但适配不在支持范围

- 属实部分：`electron/src/main/module.json5` 的 `deviceTypes` 为
  `[phone, 2in1, tablet]`；这扩大了设备安装资格，但本次没有实际在手机安装，
  “已可安装”应表述为“清单已允许”。
- `AppWindowAdapter.createWindow` 的 `touchFullscreen` 仍只认 tablet，phone 在该分支为
  false，可能走 800×650 构造几何与 `STARTUP_HIDE`；进入 FLOATING/SPLIT 时
  `ohsidianStatusIsFreeWindow` 仍只对 phone 返回 true，会选桌面呈现。这些都是真实的
  未适配风险面；“切库退出动画回归”的具体现象仍属预期，未在手机实测。
- **原报告 G3 不属实**：`WindowShapeMachine.publishValue()` 对 phone/OTHER 返回
  `DESKTOP` 属实，但当前 WebAbility 发布路径没有消费 `result.publish`，而是自己用
  `touchLayout = touchDevice && !inWindowForm(status)` 后选择 `systemMode`。因此 phone
  在触摸全屏路径可以发布 touch，并非“恒 desktop”。`publishValue` 的返回值只有类内
  `setPcMode`/`onStatus` 赋值，`WebAbility.ohsidianFeedShapeStatus` 只读
  `shapeChanged` / `correctTouchFullscreen`。
- **原报告 G4 不属实**：`touchDevice` 含 phone 是触摸设备集合；`inWindowForm(status)`
  对 phone 的 FLOATING/SPLIT 返回 true，是旧手机分支的有意形状判定。它与实际
  `ohsidianPublishSystemMode` 的 `touchLayout` 相反相成，不构成两套“发布”互相矛盾。
- 原报告建议的“README/Release 声明未适配”在基线已存在：中文 README 写只支持平板/2in1，
  Release API 返回的 v2.4.0 正文也写同一支持范围。需要改的是“无法运行”这一未经验证的
  绝对措辞以及对 `phone` 声明用途的解释。**处理**：README/README_EN、发布说明模板与
  RELEASE 清单统一为“不在支持范围；清单声明用于普通平板系统多窗口入口；不代表手机可用”。
- 决定 A 的“启动提示”未实现：属于新 UI 行为，本次无手机真机验证，不夹带。

### F-3：clamp 的调用分支与函数内闸不一致

- `ohsidianApplyWindowMode` 以 `if (inWindowForm || liveWindowPlacement)` 调用
  `ohsidianClampWindowToWorkArea`；但 clamp 第一闸仍为
  `if (!this.ohsidianInWindowForm(status)) return`。普通平板非 PC/非自由多窗时
  `inWindowForm=false`，而 FLOATING/SPLIT 的 `liveWindowPlacement=true`，故必然在
  第一闸返回。函数内第二闸只处理 live FLOATING/SPLIT，本来足以承担过滤。
- **处理**：第一闸改为
  `!inWindowForm(status) && !hasLiveWindowPlacement(status)`；保留主显示器、状态和
  8px 容差检查。`verify-release.cjs` 增加“调用分支与内部闸同时成立”的源码断言；
  `WINDOW-BEHAVIOR` §4/§5 同步。证据状态 `STATIC_CONFIRMED + UNIT_TESTED`，未上真机，
  不宣称越界症状已消失。

### F-4：形参谓词不是桥守卫的判据

- `WindowShapeMachine.isTouchRegime()` 只被本类 `allowMaximize`、
  `allowEnterImmersive`、`allowExitImmersive`、`allowMinimize` 调用；全仓生产调用为零，
  只在 `verify-window-shape-machine.cjs` 作为纯类行为断言。
- 桥实际使用 `AppWindowAdapter` 的私有
  `isTouchRegime(windowClass) = isTouchFormFactorStrict() && !inWindowForm(windowClass)`。
  `inWindowForm` 在普通平板实时 FLOATING/SPLIT 返回 true，因此该私有谓词返回 false：
  - `setFullscreen` 与 `touchWindowAlreadyDisplay` 不早退，走引擎最大化；
  - `maximize`、`minimize` 不命中 `isTouchRegime` 的忽略分支；
  - `restore` 的额外条件 `isTouchRegime && !minimized` 不成立；
  - `setBounds` 用 `isTouchFullscreen = isFullscreenWindow && isTouchRegime`，分屏/浮窗
    下不跳过。
- 结论：没有报告所述“分屏/悬浮中弹窗 5 个桥守卫静默无反应”的代码路径。该段及“建议记
  已知问题”不成立，未改行为，也未把误报写入限制。原报告引用
  `WindowShapeMachine.isTouchRegime` 放宽的 diff，不能推出 adapter 行为变化。

### F-5：设备校准与视觉副作用

1. SPLIT 顶部 inset=0 由 `skipSplitTop` 在 `publishedStatus === SPLIT_SCREEN` 时生效；
   代码注释与真机审计明确依据是 BKY-W10 上标签栏已自行避开 72px 拖动点。这是设备校准值，
   不是普适规则；`WINDOW-BEHAVIOR` 已补“换机/系统更新复测”。独立复测未做。
2. `ohsidianPinTabletTabFocus()` 只对 `body.is-tablet.is-mobile` 且 mode 为 touch 生效，
   在 `applySafeArea`、`blur`、`pollTick` 调用；普通单窗切到其他应用也会补回
   `is-focused`。视觉影响和语义取舍属实，已记入 `WINDOW-BEHAVIOR` 已知限制，不改变行为。
3. `ohsidianCoversDisplay` 确为整数 `>=`，无 ±1px 容差；当 `availArea` 高度无效时回退到
   `0.85 × display.height`。这是既有低概率边界，不属于三提交新增回归；本次保留记录，
   不在没有真机复现时改几何判据。

### N-1：审计中新发现的过期表述

- `WindowShapeMachine.ets` 文件头仍写“phone intentionally absent / phone can never install”，
  与 manifest 冲突；改为 phone 已声明但仅 tablet 有普通触摸 profile、phone 仍 OTHER。
- `WINDOW-BEHAVIOR` 的 I6 段仍写浮窗/分屏安全区“下一项待修”，实际 rev252/253 已发布
  真实 inset 并跳过 SPLIT 顶部；已同步现状、校准边界与焦点钉住取舍。
- `WINDOW-STATE-MACHINE-v2` §3.0 仍写“本工程不装 phone”；已改为清单含 phone 仅作普通
  平板多窗口资格、phone 仍归 OTHER 且不在支持范围。
- README/发布模板的“手机上无法运行”属未验证的绝对断言，已改为“不在支持范围 / 未适配”。

## 3. 本次验证（实际输出）

修复前基线：

| 命令 | 实际结果 |
|---|---|
| `node scripts/check-docs.cjs` | 121 checked / 0 broken / 23 files |
| `node scripts/check-version-drift.cjs` | 42 checks OK（version 2.4.0 / rev 253） |
| `node scripts/verify-window-shape-machine.cjs` | 25 checks OK |
| `node scripts/verify-window-machine.cjs` | 69 checks OK |
| `node scripts/verify-mode-file.cjs` | 19 checks OK |
| `node scripts/verify-release.cjs` | 退出 0；仅 Issue #2 IME 与 S-04 已声明缺口 WARN。不存在原报告所称的 obsidian.asar 缺失；该描述只是其沙盒环境 |
| `node scripts/verify-asar.cjs` | 239 条 OK、0 FAIL、`PLUGIN-INSTALL VERIFY: OK` |
| `release-version.cjs` tag 形态 | `v2.4.0` 退出 0；`v2.5.0` 退出 1（2040099 ≠ 2050099） |
| `prepare-local-install.js` | 在 `.dsh-tmp` 的一次性副本实跑退出 0；三份清单 `deviceTypes -> ["2in1"]`，web_engine 同时移除受限 `SYSTEM_FLOAT_WINDOW` 权限；未改工作树 |

修复后门禁、最终 diff 与提交见 [CHANGES-2026-12 第 11 轮](CHANGES-2026-12.md)
和提交记录。未运行真机，不把静态/UNIT 门禁冒充 `DEVICE_VERIFIED`。
