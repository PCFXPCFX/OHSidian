# 基座迁移 Phase 0 · L0-1 双线核验结果（2026-12-09）

> 依据《OHSidian 基座迁移评估与实施计划 v2.0》执行 Phase 0 第一项。
> 本文只记录**实测事实**与对计划的勘误；Go/No-Go 与目标选线待 L0-3（真机硬解）后定谳。

## 0. 基线与环境（与计划的差异）

| 项 | 计划 v2.0 | 本次实测 |
| --- | --- | --- |
| 代码基线 | rev212 / `c40f584`（称 2.3 未到盘） | **2.3.0 / `e48e5cb`（rev220）已在盘**；迁移计划需按 2.3 增量重新核对 touch-mode rev220 / ink rev63 / pandoc 锁语义修复 |
| 本地 SDK | — | DevEco SDK **API 26（26.0.0.105）**；hvigor/ohpm 在 `D:\program\DevEco Studio\tools` |
| 设备 | — | `hdc list targets` **为空**（L0-2/L0-3 需接设备） |
| 现基座 so | 160.7 MB（L0-6 记录） | 实测 `libelectron.so` 160,722,000 B；`libadapter` 1,500,704 / `libffmpeg` 2,181,032 / `libextractor` 1,267,840 / `libc++_shared` 1,261,960 |

## 1. L0-1 结果：两条线的发行包均真实可用

两份包均从 CPF-Electron/Electron releases 下载（两层压缩：zip → `libelectron_13x.tar.gz`）：

| 项 | v37.2.1 | v40.0.1 |
| --- | --- | --- |
| 发布资产 | `v37.2.1-openharmony-arm64.zip` | `v40.0.1.20261028.2-release.zip` |
| zip 大小 / sha256 | 365,756,936 B / `2a1421f6…a9e8` | 385,446,137 B / `5268fe3c…b1ac`（与社区 Homebrew 记录独立吻合） |
| 中间层 | `libelectron_138.tar.gz` 368,744,215 B | `libelectron_144.tar.gz` 389,351,686 B |
| `libelectron.so` | **177,551,720 B**（sha256 `a18791b9…8021e`） | **186,990,528 B**（sha256 `3afb8387…de46`） |
| `libadapter.so` | 2,619,184（`b1a18b8b…1eb4`） | 7,807,136（`d6ab5617…d687`） |
| `libffmpeg.so` | 2,198,160（`8002a0c8…fb3a`） | 2,206,464（`9e1d6a49…b1b8`） |
| 其它 so | `libc++_shared.so` 7,519,624 | **无** `libc++_shared`（NEEDED 只有 `libc.so`） |
| **引擎三连实测** | `Chrome/138.0.7204.45` / **`Electron v37.2.0`** / `node.js/v22.17.0` | `Chrome/144.0.7559.76` / **`Electron v40.1.0`** / `node.js/v24.11.1` |
| ELF NEEDED | 39（含 `libhilog_ndk.z.so`、`libhuks_ndk.z.so`、`libnative_media_vdec.so` 等） | 40（另含 `libqos.so`、`libohprint.so`） |

### 与计划 L0-1 判据的差异（需修正判据，不是包的问题）

1. v37.2.1 包内引擎**自报 `Electron v37.2.0`**（不是 `v37.2.1*`）、Node **22.17.0**（计划写 22.16.0）。社区已有同样观察（leakscope-electron 页脚 `ELECTRON 37.2.0`）。→ L0-1 通过判据改为 `Electron v37.2.*` + `Chrome/138.*` + `node.js/v22.17.*`。
2. v40.0.1 包内引擎**自报 `Electron v40.1.0`**（不是计划引用的 `v40.0.1-release`），Chromium/Node 与计划一致。→ 判据改为 `Electron v40.*`。
3. 两条线的 **NEEDED ≈ 39/40** 均符合计划（含鸿蒙系依赖）。
4. 计划 §3.4 的 `+16%` 体积增长在 v40 成立（186.99 MB vs 160.72 MB）；v37 为 177.55 MB（+10.5%）。

## 2. 壳工程结构（L0-4 预检）

| 项 | v37.2.1 `ohos_hap/` | v40.0.1 `ohos_hap/` | OHSidian 2.3.0 |
| --- | --- | --- | --- |
| 顶层 | AppScope / electron / web_engine / hvigor / docs | 同构（另含 `lib.unstripped/` 符号目录） | 同构 |
| bundleName / multiInstance | `com.huawei.ohos_electron` / maxCount 2 | 待核 | `com.mikannqaq.obsidian` / maxCount 1 |
| compatibleSdkVersion | **5.0.5(17)** | 待核（社区口径 6.0.0(20)） | 6.0.2(22) / target 6.1.1(24) |
| adapter / jsbindings / components | 43 / 42 / **7** | 49 / 48 / 6 | 51 / 49 / 6 |
| 注入点 `resfile/resources/app` | **不存在**（需自建） | 待核 | 存在（asar 负载） |
| `libextractor.so` | 无 | 无 | 有（旧基座件，迁移时按 dependency 决定去留） |
| 包内 LICENSE/NOTICE | **0 个** | **0 个** | —（L0-5 风险未解除） |
| 签名配置 | 指向打包者 Mac 路径（不可用） | 待核 | 本机 DevEco 自动签名可用 |

- v37 壳新增：`EtsBridgeAdapter`、`NativeMessagingAdapter`、`WebNodeHandleWindow`、`WebNodeHandleSubWindow`、`InstallationPackageDialog`（NodeHandle 架构直接证据，D16）。
- 我们相对 v37 壳独有：10 个 adapter（Battery / CloudSync / Geolocation / NetConnection / Ocr / PdfInkWriter / PowerMonitor / ScreenlockMonitor / Stylus / Trash）+ 对应 Binding + `NativeVideoOverlay` / `EngineFlags` / `SurfaceReady` / `BackPressBridge`。
- **L0-4 预检量级**：ours 与 v37 壳共享文件中 **93 个不同、约 10.7k 行差异**（adapter 41 文件/4.7k 行、ability 4 文件/4.3k 行、binding 40/1.2k、components 5/0.3k、utils 3/0.25k）；v40 壳 adapter 数更接近我们（49 vs 51），需完整解包后再出正式冲突清单。

## 3. 迁移前必须处理的既有问题（顺带发现）

- **G-1 仍未修**：本仓 `web_engine/src/main/ets/jsbindings/JsBindingMethod.ets` 中 `ExternalProtocol` 零命中——`ExternalProtocolAdapterBind.bind()` 未注册，属计划 L2-a 的 2 行修复，迁移时一并落。
- **our 侧 2.3 增量**（相对计划 rev212 基线）：touch-mode rev220（弹窗接管自检/颜色/日期/视口）、ink rev63、pandoc 主进程路径/锁加固、窗口监听补齐 F-1、窗口状态机 F-9/F-10——迁移 rebase 需把这些差异一并带入，计划 §3.3/§9 的 2.3 缺位声明作废。

## 4. 阻塞与下一步

| 项 | 状态 | 下一步 |
| --- | --- | --- |
| L0-2 官方壳冒烟 | ⏸ 未执行 | 需接设备（`hdc list targets`）；把壳工程 `compatibleSdkVersion` 调到本机 API 26 可编译范围、换本机签名后先跑 v37 示例负载 |
| L0-3 硬解 spike | ⏸ 未执行 | 接设备后：壳内放 `<video>` 测试页 + `.cache/webcodecs-test/` 的 HEVC/AVC 样例，hilog 过滤 `OH_VideoDecoder_Configure`/`RenderOutputData` |
| L0-5 许可 | ❌ 未解除 | 两包内均无 LICENSE/NOTICE；需向 CPF-Electron 社区/仓库确认再分发条款（计划 R4） |
| L0-4 正式 diff | 🟡 预检完成 | v40 壳已解包，可出双线完整冲突清单与工期校准 |

**结论**：L0-1 双线**通过**（版本、体积、鸿蒙依赖、壳结构全部可验证；版本号自报与发布 tag 差一位属上游打包惯例，按修正后的判据接受）。迁移的第一道硬闸门转移到 **L0-2/L0-3（需真机）** 与 **L0-5（许可）**。

## 5. L0-2 官方壳冒烟（双线，真机通过）

设备：**HUAWEI MatePad Air（BKY-W10）**，OpenHarmony 7.0.0.111（SP16），API 26，tablet。
本机 DevEco SDK 26.0.0.105 + hvigor/ohpm；签名沿用本机 DevEco 自动生成的 debug profile
（bundle `com.mikannqaq.obsidian`、UDID 已绑定、7 个 ACL）。

为让 CPF 壳在本机签名材料下可安装，冒烟壳做了 4 处**仅工程侧**调整（不涉及引擎二进制）：

| 调整 | 原因 |
| --- | --- |
| `bundleName` 改为 `com.mikannqaq.obsidian`、versionCode 高于已装 2.3.0 | 本机 debug profile 绑定该 bundle + 设备 UDID；升级安装保留应用数据 |
| `signingConfigs` 换成本机 DevEco 材料；`compatibleSdkVersion 6.0.2(22)` / target `6.1.1(24)` | 壳原始配置指向打包者 Mac 路径（v40 甚至没有 signingConfigs） |
| 裁剪 `requestPermissions` 中本机 profile 不授予的 ACL 项（如 `WEB_NATIVE_MESSAGING`） | 首次安装报 `9568329`（install failed due to grant request permissions failed）——即计划 D11 的真实复现 |
| 注入最小 Electron payload 到 `resfile/resources/app/`（含视频测试页与 4 个 mp4） | 壳包内没有 app 负载；注入点与 OHSidian 完全一致 |

两线均 **BUILD SUCCESSFUL → install bundle successfully → EntryAbility 拉起开窗**；壳自报版本正确
（v37：`electron=37.2.0 chrome=138.0.7204.45 node=22.17.0`；v40：`electron=40.0.1-release chrome=144.0.7559.76 node=24.11.1`，
`platform=openharmony arch=arm64`）。

## 6. L0-3 硬解定谳（双线均通过，第一验收项）

测试页在 `<video muted autoplay>` 中同时播放 4 路文件，逐路统计 `currentTime / requestVideoFrameCallback 帧数 / waiting+stalled 次数 / 错误`，真机连续 ≥60 s：

| 用例 | v37.2.1（60 s 采样） | v40.0.1（60 s 采样） |
| --- | --- | --- |
| HEVC 8-bit 1080p（2 s loop） | frames **1973**，maxT 1.96，errors 0 | frames **1844**，maxT 1.97，errors 0 |
| HEVC 10-bit 1080p（2 s loop） | frames **1975**，maxT 1.95，errors 0 | frames **1839**，maxT 1.97，errors 0 |
| HEVC 8-bit 720p（10 s） | 正常播完 `ENDED`（t=10.00） | 正常播完 `ENDED`（t=10.00） |
| H.264 720p（10 s 对照） | 正常播完 `ENDED`（t=10.00） | 正常播完 `ENDED`（t=10.00） |

**硬解证据（hilog）**：
- v37：系统 `av_codec_service/VCODEC` 出现 `hevc_get_remain_img` 等 HEVC 解码器日志；chromium `ohos_media_decoder_bridge_impl.cc: StartBridgeDecoder[VideoDecoder] start decoder`、`CodecClient {Start} success`；
- v40：`av_codec_service/HCODEC: InBufUsToOmx got first input, pts=0, len=43677`（**硬件编解码器 OMX**）+ `CodecClient {Start} success`；
- 两线 **`Configure invalid argument` 计数 = 0**（旧 132 基座的三层缺陷 L1 症状不再出现）；
- 观察项：循环/flush 边界会出现 `OhosVideoDecoder::DequeueOutput failed/drained` 警告，未影响持续播放（Phase 1 回归观察项）。

（v37.2.1 HEVC 60 秒真机截图已移除，见提交说明）

（v40.0.1 HEVC 60 秒真机截图已移除，见提交说明）

> 判定：**双线通过**（§8.3 第一分支）→ 目标基座取更新代际 **v40.0.1**；`NativeVideoOverlay` 降为默认关闭的兜底；
> W 路线（WebCodecs + Canvas）可重估。HEVC 8/10-bit 内联 `<video>` 在两条线上都真实出帧，
> 旧基座「1 帧后停」未被复现。

## 7. L0-4 合并量（双线实测，修正计划的「40 线冲突更少」假设）

以 OHSidian **2.3.0（rev220）** 为 ours，与两线壳的 web_engine 逐文件对比：

| 子域 | v37 shared / differing / changed lines | v40 shared / differing / changed lines |
| --- | --- | --- |
| adapter | 41 / 41 / 4,721 | 44 / 44 / 6,660 |
| jsbindings | 40 / 40 / 1,239 | 43 / 43 / 1,721 |
| components | 5 / 5 / 304 | 4 / 4 / 458 |
| utils | 3 / 3 / 248 | 3 / 3 / 317 |
| ability | 4 / 4 / 4,252 | 4 / 4 / 4,624 |
| **合计** | **93 / 10,764** | **98 / 13,780** |

v40 壳相比 v37 更接近我们的 adapter 族（49 vs 43；ours 51 / bindings 49 / components 6），但**共享文件的差异行更多**
（13.8k vs 10.8k，主要来自 ability/adapters 的上游演进），不能按「代数更新=冲突更少」估算工期；
计划 §5/R1 的 L2 工作量以 **v40 的 98 文件 / 13.8k 行** 为基线。

v40 壳独有（需决定保留/删除）：`AutoUpdaterAdapter`、`EtsBridgeAdapter`、`NativeMessagingAdapter`、`ShareAdapter`、`WebAppAdapter`；
OHSidian 独有（必须迁移）：`CloudSyncAdapter`、`PasteBoardApadter`、`PdfInkWriter`、`PopupWindowAdapter`、`ScreenshotAdapter`、`StylusAdapter`、`TrashAdapter` 等 7 个 adapter 与对应 Bind。

## 8. 阶段结论与下一步

- **Go**：L0-1/L0-2/L0-3 全部通过，目标线 = **v40.0.1**；迁移按 §10 进入 Phase 1。
- **仍阻塞**：L0-5 许可（两包内无 LICENSE/NOTICE，需 CPF 社区确认再分发条款）；
- 设备已恢复 **OHSidian 2.3.0**（本地为升级安装临时使用 versionCode 2030003，仓库源码保持 2030000，未提交版本变更）；
  spike 壳 HAP、测试 payload 与证据位于 `.dsh-tmp/electron-ohos/`（未入库）。
- Phase 1 第一批：以 v40 壳为基替换 `electron/libs/arm64-v8a` 三 so + Chromium 资源族，保留 pandoc/字体/vulkan/asar 负载；
  同步把 v40 壳的 `requestPermissions` ACL 差异、`account_quick_login` HAR、`web_engine/childProcess` 模块边界纳入 L2-g。

## 9. Phase 1 里程碑：v40.0.1 基座分支可启动（2026-12-09）

分支：`rebase/electron-oh40`（从 2.3.0/rev220 切出，`main` 不动）。

**已完成（L1 基座替换 + 壳初始化）**

- `electron/libs/arm64-v8a/`：换成 v40 三件套（libelectron 186,990,528 / libadapter 7,807,136 / libffmpeg 2,206,464）；
  旧基座的 `libextractor.so`、`libc++_shared.so` 移除（v40 不再需要）。
- `web_engine/`：整模块换成 v40 上游壳（NodeHandle 组件、49 adapter/48 binding），保留 OHSidian 资产：
  `resfile/resources/app`（Obsidian asar 负载）、`pandoc/`、`style_font_config.json`；Chromium 资源族
  （`icudtl.dat`/`*.pak`/`snapshot`/`locales`/`vulkan`）随 v40 包替换。
- 工程接线：新增 `account_quick_login` 模块（v40 壳依赖）；`build-profile.example.json5` 增加该模块；
  按本机 debug profile 过滤 6 个本机不可授予的 ACL 权限（与 Phase 0 spike 同法，CI 正式签名时需恢复/申请）。
- 构建：DevEco SDK 26 下 **BUILD SUCCESSFUL**（注意：v40 上游 ArkTS 代码在 `buildMode=debug` 下会因
  `arkts-no-classes-as-obj` 报错，默认 release 构建仅为 warning——这是迁移期与 SDK 26 兼容的已知约束，
  L2 合并时应对齐或加 lint 豁免）。HAP 268,952,423 B。

**真机验证（MatePad Air / API 26）**：签名安装成功、EntryAbility 拉起，
**OHSidian 的 Obsidian 负载在 v40.0.1 引擎上正常显示**（见截图；视频标签为此前会话遗留）。

（Phase 1 基座启动截图已移除，见提交说明）

**下一步（L2）**：以 v40 壳为基，把 98 文件/13.8k 行的 OHSidian 定制合并回来（窗口族 NodeHandle 挂接、
touch-mode 补丁、NativeVideoOverlay、IME、弹窗接管等），并按 §7 的 D16–D20 逐项回归。

## 10. L2-d 先行：视频覆盖层改为引擎感知选项（v40 默认关，真机通过）

分支 `rebase/electron-oh40` 上先落地了"旧视频方案降级为选项"（渲染补丁 rev221/rev222）：

- **策略**：默认值由引擎决定——Chromium ≥ 138 或 Electron ≥ 37 → 原生覆盖层**默认关闭**（系统硬解直接播）；
  旧 132 引擎 → 默认开启（保持 2.3.0 现有行为）。用户偏好 `videoOverlay` 写入 `ohsidian-ui-prefs.json` 后优先。
- **设置项**：「视频使用原生覆盖层（旧方案）」放在「常规」组，默认状态随引擎；关闭时立即拆掉已打开的覆盖层与入口，
  开启时重新扫描 `<video>`。
- **门控点**：`ohsidianScanNativeButtons` / `ohsidianEnsureNativeShell` / `ohsidianOpenNativePlayer` 三处入口全部短路，
  不会写 `ohsidian-native-video.json` 请求；关闭动作会 `ohsidianStopNativeTracking` 并移除 `.ohsidian-native-shell`。

**v40.0.1 分支真机验证（MatePad Air / API 26）**：Obsidian 媒体标签使用**原生 HTML5 控件**播放，
hilog 中 `HCODEC` 走 `SurfaceImage-*` 输出、`ohsidian-native-videoSurface` 出现 **0 次**、`Configure invalid argument` **0 次**
——即覆盖层确实关闭，视频由新 Chromium 的平台硬解直接播放。

（覆盖层关闭时的原生视频截图已移除，见提交说明）

> 注：v40 分支当前只合并了上游壳，`NativeVideoOverlay` 组件尚未随迁，因此分支上"手动开启"暂时不会出现覆盖层；
> 该开关在旧 132 引擎（2.3.x）立即生效，待 L2-d 把组件接回 v40 后同样生效。

## 11. 旧基座「窗口绕行」清单审计（迁移期，逐项真机验证后清理）

旧 Electron/Chromium 132 引擎在窗口与输入层有大量缺陷，OHSidian 为此加了许多绕行代码。v40 的
NodeHandle 窗口架构与 Chromium 144 可能已原生修好其中一部分；下面把已知绕行按「依赖原因」分类，
作为 Phase 2/3 的清理台账（**未真机验证前不删代码**）。

| # | 绕行/机制 | 位置（现 main） | 旧引擎问题 | v40 预期 | 建议 |
| --- | --- | --- | --- | --- | --- |
| W1 | WindowShapeMachine 状态机（TOUCH_FULL 保持、MAXIMIZE 自愈、allow* 守卫） | `web_engine/src/main/ets/common/WindowShapeMachine.ets` | WMS 对平板/2in1 的形态事件错报（FLOATING/MAXIMIZE 误报） | NodeHandle + 新 WMS 可能正确上报 | 先保留；真机窗口矩阵通过后评估删减 |
| W2 | 子窗 bounds 补偿：adjustBounds 仅 top、FEEDBACK_X 2px | `SubWindowAdapter.ets` | 旧引擎子窗坐标/反馈偏差 | NodeHandle 子窗重写 | 重点验证「子窗内弹窗/键盘避让」后清理 |
| W3 | 标题栏/装饰保留（hideTitleBar、caption rect、decor capability、frame-style 5s 轮询） | `WebWindow.ets`、`WindowDecorCapability.ets`、`WindowStyle.ets`、`PlatformAdaptation` 系列 | 旧引擎 `setWindowDecorVisible/`titleButtonRect` 行为不完整 | 新壳可能已统一 | 逐项 hilog/截图验证；保留「隐藏标题栏」产品能力即可 |
| W4 | SurfaceReady 轮询/事件化 | `utils/SurfaceReady.ets` | XComponent 首帧尺寸时序 | v40 改为 Show 时创建窗口（D16） | 保留事件化版本，评估是否可简化为单次 ready |
| W5 | EngineFlags：touchSlopDistance / forceDeviceScaleFactor / UA+平台 class / 解码旗标 | `utils/EngineFlags.ets`、`ohsidian-flags.json`、`touch-mode.js` | 旧引擎触摸 slop、DPR、UA 识别、编解码缺陷 | 新版设备/输入管线更完整 | 逐旗标验证：UA/平台 class 若不再必要则移除；**解码旗标永久不要恢复** |
| W6 | `.mobile-toolbar -webkit-app-region:no-drag`、titlebar 拖拽区修正 | `touch-mode.js`（BUG-005） | 旧引擎 app-region 拖拽误判 | 新引擎可能修好 app-region | 真机手势验证后评估是否保留（保留仅为防回归亦可） |
| W7 | 原生视频覆盖层（AVPlayer + XSurface） | `NativeVideoOverlay.ets`、`touch-mode.js` 视频块 | 旧引擎 HEVC 硬解三层缺陷 | 144 平台硬解可用（Phase 0 已实测） | **已改为设置选项、默认关**；随迁后保留为兜底 |
| W8 | 弹窗接管（select/date/color → DOM 层） | `touch-mode.js` 弹窗块 | 引擎子窗弹窗样式/延迟/键盘问题 | 新引擎弹窗实现可能变化 | 保留（产品体验项）；按 D16 子窗变化回归 |
| W9 | IME/候选段记账、键盘高度、安全区垫片 | `IMFAdapter.ets`、`touch-mode.js`、`Index.ets` | 旧引擎 IME 桥缺陷 | 144 IME 切 C API（D 系） | **保留**（与引擎修复叠加，不做清理） |
| W10 | 多实例/PC 模式/状态栏/悬浮窗适配 | `WebAbility.ets`、`SystemFloatingWindowAdapter.ets`、`StatusBarManager.ets` | 旧壳窗口族能力缺失 | v40 壳已带 NodeHandle + 系统 PiP | 逐项对照 v40 壳：可被原生替代的删适配器，保留产品级开关 |

**清理原则**：① 输入/IME/手写/弹窗/安全区这些**产品行为**不因引擎升级而删除；② 只针对
「旧引擎缺陷」的补丁（W1/W2/W3/W5/W6/W10）在对应真机用例通过后进入删除队列；③ 每删一项都
先在 `rebase/electron-oh40` 上单独提交 + 回归，不与 L2 合并混在一起。

## 12. L2 进度：协议加固 + 引擎旗标接线（2026-12-09，分支 rebase/electron-oh40）

- **L2-a 外链协议**：v40 上游壳已包含 `ExternalProtocolAdapterBind.bind()` 注册（旧基座 G-1 的
  "ExternalProtocol 未注册" 在 v40 不存在，无需再修）。已把 main 的**加固版**
  `ExternalProtocolAdapter` 移植过来：scheme 白名单（http/https/mailto/tel/obsidian）、
  http(s) 优先 `openLink`（App Linking 语义）、失败回退隐式 Want；Bind 改为同步调用。
- **L2-f 引擎旗标**：移植 `EngineFlags`（`ohsidian-flags.json` + 用户层 `ohsidian-flags-user.json`），
  并接到 v40 的**单一命令行装配点** `CmdArgsHelper.buildArgs()`（不再像旧壳那样在每个窗口组件里
  `appendSwitch`）。`--touch-slop-distance` / `--force-device-scale-factor` / `extraFlags` 对所有
  BrowserWindow、NodeHandle 窗口与 embedded 窗口一次性生效。
- 构建结果：`assembleHap` 通过（release 模式）；下一步 L2-b 窗口族（NodeHandle 挂接、W1–W10 台账）
  与 L2-d `NativeVideoOverlay` 随迁。

## 13. L2-b/L2-c 进度：窗口/对话框架构差异审计 + 能力适配器移植（2026-12-09）

**窗口/对话框架构对比结论（支持"很多绕行已不必要"的判断）**

- v40 上游的重构：`DialogAdapter.showMessageBox` 直接用 `UIContext.showDialog` 实现（本地分支
  `MessageBox` 组件、`AbilityManager.addMessageBox`、`WindowShapeMachine`、`SurfaceReady`、
  `NodeContainer`/`WindowNodeController` 经检索均 **0 引用**）。这些是旧引擎窗口/对话框缺陷的绕行，
  在 v40 上**确认不需要随迁**（与 §11 台账的"待验证"相比，W1/W2/W3/W4/W6 可降级为"不迁"）。
- v40 上游已自带 49 adapter / 48 binding；`ExternalProtocolAdapterBind` 已注册，旧 G-1 在 v40 不存在。
- 旧 `Index.ets` 的 2,028 行定制（NodeContainer、消息框、窗口状态机、IME/覆盖层接线）不应整体搬运；
  v40 用 XComponent + `CmdArgsHelper`/NodeHandle 的新装配方式，产品能力按需补、绕行不补。

**OHSidian 独有适配器处置表**

| 适配器 | 处置 | 说明 |
| --- | --- | --- |
| `CloudSyncAdapter` | **不迁** | main 已注释为 inert（华为云同步已移除，攻击面清理） |
| `TrashAdapter` | **已迁** | 恢复 `shell.trashItem` 能力（文件删除进回收站） |
| `ScreenshotAdapter` | **已迁** | 恢复应用截图能力 |
| `PasteBoardApadter` | 待迁 | 依赖 `OhosPasteDataRecord`，需与剪贴板回归一起验证 |
| `PopupWindowAdapter` | 待迁 | 依赖旧 `BaseWindowAdapter`/`WindowStyle`，v40 弹窗实现已变，需重估 |
| `StylusAdapter` / `PdfInkWriter` | 随 L2-d/e | 绑定在旧 Index.ets 的墨迹/PDF 预览 UI 上，随窗口页迁移 |

本轮已提交 `TrashAdapter`/`ScreenshotAdapter` + 两个 Bind + `AdapterModule`/`JsBindingMethod` 注册，
构建通过；下一步在真机回归删除/截图，再决定 `PasteBoardAdapter` 与 L2-d 视频覆盖层随迁。

## 14. L2-b 真机修复：无边框样式顶部避让过度 + 系统窗口按钮残留（2026-12-09）

真机反馈（MatePad Air / API 26，v40 分支）：**窗口边框样式 = 隐藏（默认）** 时
① 页面顶部避让过大；② 右上角仍显示系统窗口控件（关闭/最小化/最大化）。切到原生样式正常。

根因与修复：

1. **顶部避让过度（双计）**：v40 壳在平板上已 `setWindowLayoutFullScreen(true)` 并隐藏状态栏，
   但仍把 `avoidArea.topRect.height` 写入 `statusBarHeight`；`Index.ets` 用它做顶部 padding，
   `WebWindow.setDefaultBounds` 又把它加进 `drawableRect.top` —— 无边框模式下内容被避让两次。
   修复：`WebAbility` 读取渲染层 `ohsidian-ui-prefs.json` 的 `frameStyle`，**hidden/custom 时
   `statusBarHeight` 发布为 0**（安全区交给渲染层 CSS 处理），原生样式仍发布真实内边距。
2. **系统窗口控件残留**：引擎在窗口显示后调用 `AppWindowAdapter.setUseNativeFrame(true)`，
   无论渲染层怎么隐藏标题栏，系统 caption 和窗口三键都会回来。
   修复：在 v40 的 `setUseNativeFrame` 里加入 OHSidian 覆盖——`frameStyle=hidden/custom` 时强制
   `setWindowDecorVisible(false)` + `setWindowTitleButtonVisible(keep,keep,keep)`（`keep` 读取
   设置项「隐藏模式下保留系统窗口按钮」，默认 false），并保持标题栏拖动可用。

两项修复均在本文件 §14 提交的真机包中生效；原生样式路径保持不变。

## 15. L2-b 真机二轮修复：无边框触屏布局的「右上空白」与避让层级（2026-12-09）

真机反馈（隐藏边框、触摸全屏）：顶部仍有一段空白，尤其右上角（窗口按钮区域）留空；
切原生边框正常。逐层定位到三个独立原因，全部修复：

1. **渲染层不知道自己是触屏布局**：v40 壳不再写 `ohsidian-mode.json`，`resolveWant()` 只能
   把系统模式当未知 → Obsidian 保持桌面布局，桌面标题栏/窗口按钮区域被保留。
   修复：v40 `WebAbility` 在 window stage 发布 `systemMode=touch`、`windowDecor`、`insets` 与
   `focusedWindow`；并**清空旧版本遗留的 `windows[].insetsTop=38.67` 几何**，否则它会在
   `resolveGeometry()` 里继续压过新值。
2. **桌面 frameless 的右侧保留位**：`body.is-frameless` 生效时 Obsidian 的 app.css 写入
   `--frame-right-space: calc(126px - 0px)`，`.workspace-tab-header-container` 的 padding-right
   变成 134px——这正是右上那片空白的来源。修复：touch-mode 在移动布局下把
   `--frame-right-space` 归零、tab header 右 padding 收回 8px（rev231 起）。
3. **系统装饰被引擎重新打开**：引擎在窗口显示后调 `setUseNativeFrame(true)`，重建系统 caption/
   窗口三键。修复见 §14（`AppWindowAdapter.setUseNativeFrame` 读到 `frameStyle=hidden/custom`
   时强制关闭，保留「隐藏模式下保留系统窗口按钮」开关的语义）。

**避让层级收敛**：调试数据证明同一份 38.67 曾同时出现在 ArkUI Index padding、WebWindow
`drawableRect` 偏移、渲染层 body CSS 三处（三重避让 → 顶部留白）。现统一为**一层**：
ArkTS 只发布 `insets`（CSS px，38.67），Index padding 与 drawable 偏移保持 0，渲染层 body
padding 一次到位。

**验证**：调试探针显示 `bodyFrameRight=0px`、tab header padding-right=8px、`windows={}`、
`insets={top:38.67,bottom:0}`、tab header y=39（状态栏下方一行）；真机截图中桌面标题栏、
系统窗口三键与右上保留空白均消失，仅剩 Obsidian 移动布局自身的标签条与控件。探针已随 rev231
清理，`verify-asar` 断言同步。

## 16. L2-e 功能恢复：手写笔/PDF 墨迹、粘贴板、视频覆盖层组件与输入法/字体缩放（2026-12-09）

按「恢复以前的功能」清单，把 v40 壳未携带的 OHSidian 组件/适配器接回（均来自 main 2.3.0）：

| 能力 | 文件 | 状态 |
| --- | --- | --- |
| 原生视频覆盖层（旧方案） | `components/NativeVideoOverlay.ets` | 已移植并导出（等待窗口页接线，UI 开关已存在） |
| 手写笔 | `adapter/StylusAdapter.ets` | 已移植并导出 |
| PDF 墨迹写入/预览 | `adapter/PdfInkWriter.ets` | 已移植并导出 |
| 粘贴板 | `adapter/PasteBoardApadter.ets` + `PasteBoardAdapterBind` | 已移植，绑定注册进 `JsBindingMethod` |
| `StringUtil.filterFileDocs` | `utils/StringUtil.ts` | 补回 main 超集版本（粘贴板依赖） |

另外两项「看不见但影响体验」的旧能力也接回：

- **输入法高度发布**：`WebAbility` 的 `keyboardHeightChange` 现在把高度换算成 CSS px 写入
  `ohsidian-mode.json` 的 `keyboard` 字段；渲染层据此设置 `--keyboard-height`（移动布局的浮动
  工具栏/编辑区底部避让依赖它）。
- **系统字体缩放**：启动时读取 `context.config.fontSizeScale`、`onConfigurationUpdate` 时增量
  更新 `cfg.fontScale`；渲染层用 `webFrame.setZoomFactor` 应用，避免被 Obsidian 自己的样式改写。

构建通过；下一步是把旧 `Index.ets` 里的**墨迹画布 / 视频覆盖层接线 / 状态栏控制**按 v40 的窗口页
结构合回来（L2-e 主体），再做一次手写笔与视频的真机回归。

## 17. L2-e 主体：旧 Index 窗口页随迁（2026-12-09）

把 main 2.3.0 的 `electron/pages/Index.ets`（2,028 行：墨迹画布、PDF 预览、原生视频覆盖层
接线、状态栏/沉浸式控制、返回手势、窗口几何等）整页移植到 v40 分支，并补齐其依赖：

- `web_engine/src/main/ets/common/PenSampleTap.ets`（手写采样，旧 Index 的 `PenSampleTap` 来源）
- `web_engine/src/main/ets/utils/BackPressBridge.ets`（返回桥）
- `web_engine/Index.ets` 新增导出：`BackPressBridge`、`PenSampleTap`

**编译**：旧 Index 对 v40 `WebWindow`/`web_engine` 的 import 面全部兼容，一次通过（仅需补上述
依赖与导出）；构建成功并在真机安装、启动、Obsidian 正常显示。

这意味着以下旧能力在 v40 分支上**代码已接线**：

- 手写笔墨迹画布与笔迹采集（`InkCanvas` + `StylusAdapter` + `PdfInkWriter`）；
- 原生视频覆盖层（读 `ohsidian-native-video.json`、窗口 rect 叠加、设置开关默认关）；
- ArkTS 侧窗口/状态栏/返回控制（`BackPressBridge` 等）。

**待真机回归**：手写笔书写/橡皮/导出、视频覆盖层（设置里开启旧方案）、返回键 ladder、
状态栏沉浸式切换。若发现某段旧代码依赖 v40 已移除的 API，会在回归时逐段修正。

## 18. L2-e 接线补全：窗口几何发布（覆盖层/键盘识别的最后一环）

旧 `Index.ets` 的覆盖层、键盘、焦点逻辑都依赖 `ohsidian-mode.json` 里的 `windows[<id>]` 几何条目
（含 `xcomponentId` 身份）；v40 分支之前只有顶层字段，导致覆盖层请求因"无身份"被静默拒绝。
现 `WebAbility` 在窗口创建/几何变化时发布：

- `windows[browser1] = { l,t,w,h, insetsTop, insetsBottom, decor, keyboard, xcomponentId }`；
- `focusedWindow = browser1`；
  数值按显示密度换算为 CSS px（1244.4×817.8 @ insetsTop 38.67），与渲染层 `outerWidth/Height`
  的 ±2px 匹配逻辑对齐。

真机读回验证：`windows.browser1.w/h` 与窗口一致、`xcomponentId=browser1`、`focusedWindow=browser1`、
`keyboard=0`、`fontScale=1`。至此旧 Index 的原生视频覆盖层、键盘高度与焦点识别均具备实际数据源。

**待用户真机回归**：手写笔书写/导出、设置中开启「视频使用原生覆盖层（旧方案）」后播放 HEVC、
返回手势、复制粘贴。

## 19. 关键修正：旧 Index 页承载 WebNodeHandleWindow（页面级能力真正生效）

上一轮把旧 Index 整页移植后，页面特性（返回 ladder / 墨迹画布 / 覆盖层）仍不生效。根因：
v40 引擎 `IsSupportNodeHandleFeature()` 为 true，`getContentPath()` 返回的是
`pages/NodeHandleWindow`，旧 `pages/Index` 根本不会被加载——所以 back 直接退出、旧视频方案与
手写笔页面逻辑都没跑。

修复：

- `pages/Index` 的窗口内容由 `WebWindow()` 改为 **`WebNodeHandleWindow()`**，保留旧 Index 页面的
  Stack 结构（墨迹画布、NativeVideoOverlay、状态栏控制、返回桥）叠在 NodeHandle 窗口之上；
- `WebBaseAbility.getContentPath()` 统一返回 `pages/Index`（子窗继续走 NodeHandleSubWindow）。

真机验证：安装后 Obsidian 正常启动，内嵌视频（原生控件）正常渲染，页面级 Stack 可见——说明
NodeHandle 窗口创建与旧页面叠加共存成立。

**待回归**：侧边栏/弹窗打开时返回键先关它们；设置里开启旧视频方案后 HEVC 出现原生覆盖层；
手写笔书写与长按菜单。这三项此前失败正是"页面未加载"，现在应进入真实回归阶段。

## 20. 键盘高度写入 per-window 条目（浮动工具栏/编辑区避让）

渲染层 `resolveKeyboardEntry()` 优先使用 `windows[<id>].keyboard`；此前只更新顶层 `keyboard`，
窗口条目里的 `keyboard` 恒为 0，浮动工具栏因此"不响应键盘"。现 `keyboardHeightChange` 同时
写 `cfg.keyboard` 与 `windows[browser1].keyboard`（CSS px），渲染层两条路径都能拿到真实高度。

**待真机回归**：键盘弹出时浮动工具栏/编辑区是否上移；侧边栏/弹窗返回；旧视频方案；手写笔长按菜单。

## 21. 自由多窗识别 / 窗口尺寸适配 + 长按菜单回归（2026-12-09）

**问题**：真机在「自由多窗」里运行时，布局模式、装饰与几何都还按全屏触屏处理，窗口大小变化不
重新发布；长按文本无菜单。

**修复（`WebAbility`）**：

- 新增 `ohsidianApplyWindowMode()`：按 `getWindowStatus()` 判定当前是否 `FULL_SCREEN`；
  平板全屏 → 触屏布局 + 隐藏系统栏 + 按 frameStyle 隐藏装饰；非全屏（自由窗/PC 窗）→
  `setWindowLayoutFullScreen(false)`、恢复系统状态栏、**强制显示系统 caption 与三键**（BUG-003），
  `windowDecor` 发布为 `system`，insets 归零；
- 监听 `windowStatusChange` / `windowSizeChange` / `avoidAreaChange`，任一变化都重新应用并发布
  `systemMode`、`windowDecor`、`insets` 与 `windows[].{l,t,w,h}`（vp 换算）；
- 真机读回自由窗状态：`systemMode=desktop`、`windowDecor=system`、`insets={0,0}`、
  `windows.browser1 = {l:302,t:182,w:875,h:621}`，与屏幕上的浮动窗口一致。

**长按菜单**：页面激活后（§19）真机长按文件行已能弹出 Obsidian 上下文菜单（桌面布局走
右键语义，移动布局走长按菜单）；此前无菜单的根因是旧 Index 页未加载。

**待回归**：全屏触屏布局下长按编辑器文本的移动端菜单；自由窗 ↔ 全屏来回切换后的布局刷新；
窗口拖拽缩放后的内容适配。

## 22. 窗口模式系统三键 + 底部空白排查（2026-12-09）

**窗口控件规则（用户澄清）**：全屏触摸模式不显示系统窗口控件；自由窗 / PC 窗在「窗口边框样式=
隐藏（默认）」下也要显示系统 caption（关闭/最大化/最小化）。

修复：
- `AppWindowAdapter.setUseNativeFrame` 的隐藏覆盖加状态判断——只有 `FULL_SCREEN` 才强制隐藏，
  非全屏窗恢复正常 caption + `setWindowTitleButtonVisible(true,true,true)`；
- `WebAbility.ohsidianApplyWindowMode` 的非全屏分支同样强制 `setWindowDecorVisible(true)` + 三键可见
  + 标题栏拖动/窗口拖拽缩放，避免自由窗被 Obsidian 的 `frameStyle=hidden` 连带隐藏系统装饰。

**底部白色空白**：本轮窗口/页面布局核验（layout dump）显示窗口 rect 与 app 内容 bounds 完全一致
（1922×1214，内容恰好填满，无未覆盖区域），当前自由窗状态下未复现；需要用户补充出现场景
（全屏触摸模式 / 自由窗、是否键盘弹出/切换后出现）再定位。

### 22.1 窗口模式标题栏改为「渲染层自绘」（2026-12-09 真机验证）

真机发现：HarmonyOS 自由窗并不会绘制系统 caption，`setWindowDecorVisible(true)` 只预留了条带
而不画按钮；同时若发布 `windowDecor=system`，渲染层又会隐藏 Obsidian 自己的标题栏——两边都空。
正确做法：**窗口模式发布 `windowDecor=none`**，系统装饰保持关闭，由 Obsidian 自绘标题栏
（自带 —/□/× 三键）；全屏触摸模式仍按 frameStyle 决定（hidden → 无标题栏）。

真机截图确认：自由窗口右上角出现 Obsidian 的 **最小化 / 最大化 / 关闭** 三键，窗口可拖动缩放；
全屏触摸模式不受影响。

### 22.2 自由窗退出后「页面拉伸/右侧超界」根因与修复（2026-12-09）

现象：关闭自由多窗回到全屏后，页面按错误 DPR 渲染（内容放大、右侧超出屏幕、顶部避让变大），
重启进程后恢复正常。

取证：异常时模式文件 `windows[browser1].w/h = 1464×962`、`insetsTop 45.49`（正常为 1244×818、
38.67），说明 Chromium 的 screen-info/DPR 停留在自由窗的缩放状态；系统 DisplayManager 仍是
density 2.25 / virtual 1244×817。

根因：`ohsidianApplyWindowMode` 在窗口模式切换时调用了 `setWindowLayoutFullScreen(false)`，
再回全屏时 `setWindowLayoutFullScreen(true)`——v40 引擎的 screen-info 在这一次切换后没有刷新
（切回时只按旧 DPR 重排），进程重启才恢复。

修复：**窗口模式/全屏切换时不再切换 `setWindowLayoutFullScreen`**（平板始终保持布局全屏，
与 v40 上游一致），只切换系统状态栏的显隐与系统装饰；避免 Chromium 缓存的 DPR 被自由窗污染。

### 22.3 全屏→自由窗白边 & 自由窗→全屏拉伸：layoutFullScreen 切换 + 延迟重算（2026-12-09）

两向切换其实是同一个问题的两面：

- **全屏→自由窗**：不再切 `setWindowLayoutFullScreen(false)` 后，窗口仍是"布局全屏"语义，
  内容按全屏尺寸排版，窗口右侧/底部出现白边（窗口比内容视口大）。→ 恢复窗口模式下的
  `setWindowLayoutFullScreen(false)`；
- **自由窗→全屏**：切回时 Chromium 的 screen-info/DPR 可能仍停在自由窗的缩放（页面拉伸、
  右侧超界、顶部避让变大，重启才恢复）。→ 全屏分支除了立即 `setWindowLayoutFullScreen(true)`，
  再在 700ms 后**重新断言一次并重新发布模式文件**，让引擎在稳定的 surface 上重算 metrics。

待真机验证：两次方向切换后是否都不再出现白边/拉伸；若自由窗→全屏仍有残留，下一步将改为
在切换完成后重建窗口 surface（或自动重启窗口进程）作为兜底。

### 22.4 双向切换的真正根因：NodeHandle 内容 surface 的 viewport 未随窗口更新

两次白边/拉伸取证指向同一件事：`ContentSlot` 的引擎 viewport 只在创建时由
`WebNodeHandleWindow.setDefaultBounds()` 通过 `OnWindowInitSize` 设置一次；之后全屏↔自由窗
切换时窗口 rect 变了，但**引擎 viewport 没有重新下发**——于是：

- 全屏 → 自由窗：viewport 仍按全屏，内容比窗口大/或页面按旧尺寸排版，窗口右侧/底部露白；
- 自由窗 → 全屏：viewport 仍是自由窗的尺寸，页面被拉伸、右侧超界（并伴随 DPR 相关比例异常）。

修复：新增 `ohsidianPushWindowSize()`，在每次窗口状态/尺寸/避让变化后按当前
`getWindowProperties()` 重新调用 `OnWindowInitSize(windowRect, drawableRect, displayId)` 与
`OnWindowInitState(status)`；全屏延迟 700ms 的 settle 回调里也再推一次。

验证：安装后双向切换观察白边/拉伸是否消失；若仍有残留，将升级为重建 ContentSlot（重新
OnContentLoaded/runBrowser）兜底。

### 22.5 窗口切换未生效的真正原因：状态事件没送达（改为每秒轮询）

真机实测发现：切换自由窗/全屏后，`ohsidian-mode.json` 里的 `systemMode`/`windows` 完全没变——
说明 `window.on('windowStatusChange')` / `windowSizeChange` 在该设备/版本上**没有回调**，
之前所有"切换后重新计算"的逻辑根本没被执行（所以无论怎么修都无变化）。

修复：

- `WebAbility` 增加 **1 秒轮询**：比较 `getWindowStatus()` 与 `windowRect`，变化才触发
  `ohsidianApplyWindowMode()`（避免空转）。切换后 ≤1s 一定会重新应用布局并发布模式文件；
- 引擎 viewport 改为按**完整 windowRect** 下发（自由窗的 drawableRect 可能小于 windowRect，
  正是右侧/底部白边的来源）；
- Index 页根容器加 `expandSafeArea([SYSTEM, CUTOUT], [TOP,BOTTOM,START,END])`，阻止 ArkUI 预留
  安全区色带。

并保留临时 `dbgGeo` 探针（windowRect/drawableRect/avoidArea 原始 px），便于切换后直接读模式文件
定位；回归通过后移除。

### 22.6 全屏→自由窗残留白边：新窗口初始 viewport 偏小，靠拖拽才纠正

真机现象：自由窗→全屏已正常；全屏→自由窗仍有右侧/底部白边，但**手动拖动窗口改变大小后立刻恢复**
——说明新自由窗创建时引擎拿到的是偏小的初始视口，之后没有任何 resize 事件去纠正。

修复：

1. `WebNodeHandleWindow` 的初始 `OnWindowInitSize` 改用**完整 windowRect**（此前用 drawableRect
   并减去 statusBarHeight，导致初始 surface 比窗口小）；
2. `WebAbility` 在 loadContent 后按 600ms / 1800ms / 3500ms **再应用三次窗口模式**，模拟
   "拖拽后纠正"的时机；配合每秒轮询，新自由窗在稳定后必然拿到最终 viewport。

若仍有残留，兜底方案是在切换后重建 ContentSlot（重新 OnContentLoaded + runBrowser）。

### 22.7 切换后 5 秒暴力修正（每 500ms 一次 resize nudge）

用户建议：切换窗口后 5 秒内每 0.5 秒"激活一次、修正窗口"。实现于 `WebAbility`：

- 监听窗口状态变化（`ohsidianLastAppliedStatus`），变化时启动 burst；
- burst 每 500ms：重新执行 `ohsidianApplyWindowMode()`（重发模式文件 + 引擎 viewport），并做一次
  2px 的 `window.resize(w+2,h+2)` → 40ms 后 `resize(w,h)` 复原 —— 效果等同于手动拖拽窗口
  触发引擎重算，但肉眼不可见；
- 共 10 次（5 秒）后自动停止，避免持续抖动。

这样可以覆盖"新窗口初始视口偏小 + 之后无 resize 事件"的所有时序，切换后 0.5s 内即恢复。

## 23. 去掉窗口切换抖动 + 迁移缺口清单（2026-12-10）

### 23.1 抖动修正已移除

自动修正的 resize nudge / 状态栏闪烁全部移除（切换后的 600ms/1800ms/3500ms 重应用与每秒轮询保留，
它们不产生可见抖动）。窗口切换的残余观感问题留待后续逐 bug 处理。

### 23.2 相对 main 2.3.0 还没迁过来的文件（11 个）

| 文件 | 处置 |
| --- | --- |
| `adapter/CloudSyncAdapter.ets`、`jsbindings/CloudSyncAdapterBind.ets` | 不迁（华为云同步已废弃） |
| `adapter/PopupWindowAdapter.ets`、`jsbindings/PopupWindowAdapterBind.ets`、`common/BaseWindowAdapter.ets` | **待迁**（引擎弹层/系统级弹窗接管） |
| `jsbindings/DeviceInfoAdapterBind.ets` | 低优先级（main 里也未注册） |
| `common/WindowShapeMachine.ets`、`common/WindowDecorCapability.ets`、`utils/SurfaceReady.ets`、`components/MessageBox.ets` | 确认不需要（旧引擎窗口绕行 / v40 原生对话框替代） |
| `electron/pages/QuickLoginButtonComponent.ets` | 由 v40 的 `account_quick_login` HAR 覆盖，待确认 |

### 23.3 共享文件里的定制差异（未完全回移）

- `WebAbility`：main 的窗口形态机/PC 模式判定/深链/权限授予/沙箱探测/字体扫描等大段逻辑尚未逐段回移
  （v40 壳对应的原生能力已部分替代）；
- `AppWindowAdapter`：只回移了 `setUseNativeFrame` 的 frameStyle 覆盖；其余窗口特性待核对；
- `pages/WindowNode`（BrowserAbility 的内容页）仍是 v40 版，未接 OHSidian 的返回/墨迹/覆盖层逻辑；
- 渲染层 asar 补丁（touch-mode 等）与 main 完全一致，已全部生效。

### 23.4 运行时编译 / JIT 的性能选项

- **Electron(V8) JIT**：`libelectron` 内嵌 V8 默认启用 JIT/优化编译器，应用层无需开关；
  我们的 `ohsidian-flags.json` 没有加 `--jitless` 之类禁用项；
- **ArkTS JSVM JIT**：OpenHarmony 5.1.0.51 起 JSVM JIT 默认关闭，需 AGC 受限权限
  `ohos.permission.kernel.ALLOW_EXECUTABLE_FORT_MEMORY` 才能启用（只影响 ArkTS JSVM，不影响 Electron 的 V8）；
- **ArkTS AOT**：可在 release 包通过模块级 `buildOption.arkOptions.apPath` + 空 `.ap` 文件 +
  设备 `hdc shell param set ark.profile true` 触发热点 AOT；对 OHSidian 收益主要在壳层（窗口/绑定），
  远小于 Obsidian 渲染本身，优先级低，可留作性能实验项。

## 24. 继续完善迁移：浏览器窗口返回、Documents 目录、沙箱字段、系统字体（2026-12-10）

本轮补齐的 main 2.3.0 能力：

| 能力 | 实现 | 说明 |
| --- | --- | --- |
| 浏览器窗口返回 ladder | `pages/WindowNode.ets` 换回 main 版本 | BrowserAbility 打开的窗口现在也走 `BackPressBridge`（弹层/抽屉优先、根才退出） |
| Documents 目录发布 | `WebAbility.ohsidianPublishDocumentsDir()` | 读 `directory_document` 权限后发布 `documentsDir/documentsDirGranted`，渲染层的新仓库/回收站可落到用户可见目录 |
| 沙箱诊断字段 | 模式文件 `sandbox/sandboxDeclared/sandboxApi` | 诊断页显示 strong/ACL 原因，当前为 strong（无 CUSTOM_SANDBOX ACL） |
| 系统字体发布（简化版） | `ohsidianPublishSystemFonts()` | `font.getSystemFontList` + `getFontByName` 生成 `systemFonts/fontFiles/fingerprint`；真机读到 6 个可映射字族（楷体/仿宋/书宋/方正小标宋/…），样式字体后续可加 descriptor 扫描 |

**暂缓**：`PopupWindowAdapter` 的移植遇到 v40 接口差异（`WindowType`/`WindowPreferences`/`NewWindowParam.is_modal`
在 v40 `CommonInterface.ts` 中不存在，`WebProxy` 也多了 v40 新方法），需要先把这些类型/接口对齐再迁。
`QuickLoginButtonComponent` 由 v40 `account_quick_login` HAR 覆盖，待确认是否需要。

## 25. PopupWindowAdapter 移植完成（弹层/子窗接管）

对 v40 接口做兼容对齐后，main 2.3.0 的弹层适配器已接回：

- `CommonInterface.ts` 补回 `WindowType`、`WindowPreferences`，并给 `NewWindowParam` 增加
  `show/minimizable/maximizable/closable/always_on_top/resizable/is_modal/is_panel/is_stateless`
  可选字段（v40 主线的同名接口已精简掉这些）；
- `BaseWindowAdapter` 补齐 v40 `WebProxy` 的新增方法（`getAbilityId`、`closeWindow`、`hideWindow`、
  `isUIAbility`、`updateAvoidAreaStatus`、`setDeviceModeChangeEvent`），`createSubWindow` 签名对齐；
- `PopupWindowAdapter` 的 `closeWindow/hideWindow` 因与 v40 `WebProxy` 无参版本冲突，内部改名为
  `closePopupWindow/hidePopupWindow`（JSBind 名 `PopupWindow.CloseWindow/HideWindow` 不变），
  子窗内容页改用 `pages/NodeHandleSubWindow`；
- `PopupWindowAdapterBind` 已注册进 `JsBindingMethod`。

构建通过、真机启动正常。弹层（下拉/日期/颜色/系统子窗）的实际行为需要真机回归；若某类弹层异常，
优先检查 `PopupWindow.CreateWindow` 的 native 调用参数与 `pages/NodeHandleSubWindow` 的内容加载。

## 26. 系统字体发布补全（descriptor 扫描，282 个字族可映射）

上一轮的简化版只能拿到 `font.getFontByName` 能解析的静态字体（6 个），字体选择器会缺绝大多数
条目。本轮按 main 2.3.0 的完整管线补齐：

1. `font.getSystemFontList()`（为空时回退 `text.getSystemFontFullNamesByType(ALL)`）；
2. 静态 pass：`getFontByName` → 路径；
3. descriptor pass ×2（`STYLISH` + `ALL`）：`text.getFontDescriptorByFullName` 拿到
   `/sys_prod` 样式字体等 Skia 看不见的字体，同时登记 `fontFamily` 与 `fullName` 两个键；
4. **沙箱拷贝**：`/sys_prod`、`/data/` 下的字体复制到 `filesDir/fonts/font-<family>.ttf`（按体积缓存、
   上限 24 个），因为 Web 渲染进程的 Node fs 读不到这些原始目录；`/system/fonts` 原样透传；
5. **指纹跳过**：家族列表指纹不变时跳过 280+ 次查找（指纹含 SDK 版本）；
6. **重试**：字体服务未就绪时每 2s 重试，最多 5 次；
7. **运行期变化**：1s 轮询里比较家族数量，用户新装字体后自动重发。

真机结果：`systemFonts` 282 项、`fontFiles` 282 项（含楷体-简/仿宋-简/书宋-简/方正小标宋-简/
FZXiaoBS-SC/ShuS-SC 等样式字体），指纹 `6:d75aee29`；应用启动与界面无异常。

## 27. 启动发布补齐：pandoc 目录 / obsidian 深链 / 样式字体与主题字体 / 系统配置监听

这些字段渲染层一直在读，但 v40 壳此前从不发布（老设备上还能读到旧构建留下的值，新装设备会静默
退化）。本轮按 main 2.3.0 的语义补齐，并合并成一次 `ohsidianDeferredStartupPublishes()`（窗口起来后
800ms 执行一次；字体族那一组每进程一次）：

| 字段 | 作用 | 真机结果 |
| --- | --- | --- |
| `pandocDir` / `pandocDirTried` / `resourceDir` / `bundleCodeDir` | Pandoc WASM 资源目录（按实际安装布局探测 `pandoc-service.cjs`） | `/data/storage/el1/bundle/electron/resources/resfile/pandoc`，首次候选即命中 |
| `ohsidian-protocol.json`（items/seq） | `obsidian://` 深链队列（OAuth 回调）：`openURL` 拦截后入队，渲染层轮询消费 | `aa start -U "obsidian://open?vault=q"` → 队列 seq=3 正确追加 |
| `fontId` + `styleFonts` | 系统「字体样式」→ CSS family 映射（`fontId` 由 `onFontIdUpdated` 推送） | `fontId=22200001`，`styleFonts` 6 条 |
| `themeFontPath` | 主题字体（ArkUI 注册为 `OhosThemeFont`，Skia 不可见）→ 复制进沙箱后发布路径 | 默认样式为 stub，正确发布空值（回落 HarmonyOS Sans） |
| `onSystemConfigurationUpdated` | 运行期字体样式/字号变化推送 | 监听注册成功（进程内一次） |

主题字体探测顺序与 main 一致：`/data/themes/<a|b>/app/fonts/manifest.json`（ArkUI 自己也读这个）→
`CUSTOMIZED` 路径 → `ALL` 描述符扫描（上限 60 次、每次 3s 超时，避免无限等待）。

## 28. 系统分享/打开方式入站 + 前后台运行锁（main 2.3.0 对齐）

本轮补齐"其它应用把文件/文字分享给 OHSidian"的入站管线，以及屏幕常亮/后台保活随可见性释放：

| 组件 | 作用 |
| --- | --- |
| `ContextAdapter.getActiveWindow()` | 入站内容需要当前活动窗口 id |
| `DragDropAdapter.ingestExternalContent()` | 把外部内容按 **enter → move → drop** 合成拖放序列注入引擎（引擎只为活动拖拽会话物化 drop） |
| `WebAbility.ohsidianIngestSharedWant()` | Share Kit `getSharedData` → `SharedData` 记录；失败回退到 want 参数启发式 |
| `ohsidianWantSharedFileUris / ohsidianIsAcceptableSharedUri` | 只接受标准分享键的 `file://` URI；拒绝指向自身沙箱的 URI（防私有文件外泄） |
| 冷启动分享 | `onCreate` 记住分享 want，窗口就绪后 4s 投递一次 |
| 热分享 | `onNewWant` 立即投递 |
| `RunningLockAdapter.notifyAppForeground/Background` | 引擎持有的常亮/保活锁在应用退后台时释放，回前台按需重新应用 |

真机验证：`aa start -A ohos.want.action.sendData --ps ability.want.params.content hello` 触发
`onNewWant` → Share Kit 解析失败（非 Share Kit 负载，`1003703001`）→ 启发式回退 →
`ingestExternalContent into browser1, files=0` 成功进入拖放管线。

**待真机回归**：从文件管理器分享一个文件到 OHSidian（冷启动 + 热启动各一次），确认编辑器收到 drop。

## 29. 与 main 的完整差异盘点（2026-12-11）

`git diff main HEAD`：**220 个文件**，其中带 OHSidian 标记的定制文件 14 个、无标记的上游/资源文件 196 个、
相对 main 删除 8 个、重命名 2 个。按目录：`web_engine/src` 163 文件（+8,979 / −13,370），`electron/src` 24 文件。

### 29.1 已经完全一致（无需再迁）

- 渲染层补丁四件套：`touch-mode.js`（仅多出移动布局右保留位归零 + rev231）、`main-process.js`、
  `ohsidian-ink.js`、`pandoc-wasm.js`，以及 `update-obsidian.mjs`；
- 整文件移植的适配器/组件：Trash、Screenshot、Stylus、PdfInkWriter、PasteBoard、ExternalProtocol、
  PenSampleTap、EngineFlags、BackPressBridge、NativeVideoOverlay、StringUtil、`pages/WindowNode`（与 main 逐字节一致）；
  PopupWindow/BaseWindowAdapter/JsBindingMethod/AdapterModule 只有 v40 接口适配的最小改动。

### 29.2 刻意不迁（确认过的）

- `CloudSyncAdapter` + Bind（华为云同步已废弃）、`WindowShapeMachine`、`WindowDecorCapability`、
  `SurfaceReady`、`MessageBox`（旧引擎窗口绕行，v40 原生能力替代）；
- `libextractor.so`、`libc++_shared.so`（v40 引擎不再携带）。

### 29.3 仍有实质差异的地方

**A. `AppWindowAdapter.ets`（main 1,511 行，分支 1,087 行）—— 差异最大的一处**

main 有而分支没有的方法（按用途）：

| 用途 | main 独有方法 | 说明 |
| --- | --- | --- |
| 全屏/简单全屏/窗口状态查询 | `setFullScreen`、`setSimpleFullScreen`、`isFullscreenWindow`、`getWindowStatus`、`touchWindowAlreadyDisplay`、`windowIsMinimized` | 分支用 v40 自带的 `setFullscreen`/`maximize`/`minimize`，语义接近但缺少触摸形态下的状态判定 |
| 三键可用性 | `setMinimizable`、`setMaximizable`、`setClosable`、`showWindowTitleButtons`、`applyWindowTitleButtonVisible` | 渲染层 Obsidian 调 `setMinimizable` 等时分支侧无对应实现 |
| 置顶/模态 | `setAlwaysOnTop`、`setWindowModal` | 分支缺失 |
| 窗口恢复/前置 | `bringWindowToFront`、`launchContext`、`isTabletPcMode`、`isTouchFormFactorStrict`、`getDisplayDensity`、`shiftWindowEvent` | 最小化恢复、窗口事件转发等行为差异 |
| 关闭流程 | `isClosing`、`pruneClosingWindows` | Round 106 的"关闭中不再拉起"保护 |

**B. `SystemFloatingWindowAdapter.ets`**：main 有"每侧边框"换算修正（round 95 Bug 2：原生边框只有顶部标题栏，
对称扣减会让视口每次 resize 缩一截）；分支是上游版本。

**C. `WebAbility.ets`**：方法数已对齐甚至超过 main（175 vs 168 处标记），但 main 的窗口形态机
（`repairTouchWindowState`、`repushViewportBounds`、`scheduleViewportReconcile`、`forceFullscreenWindow`、
`enforceFrameStyle`、`captionForm` 等约 20 个方法）由分支的 `ohsidianApplyWindowMode` + 轮询 +
载入后重应用替代，**行为不完全等价**（这是切换残留的来源）。

**D. 上游演进文件（148 个 `web_engine/src` 文件无 OHSidian 标记）**：v40 上游重构（NodeHandle、
`CmdArgsHelper`、`AutoUpdater`/`Share`/`WebApp`/`EtsBridge`/`NativeMessaging` 适配器、登录窗口等），
属于正常升级差异，不需要"迁回"。

## 30. AppWindowAdapter 窗口 API 补齐（main 2.3.0 对齐，v40 接口重写）

main 的 `AppWindowAdapter` 有约 20 个 v40 上游没有的窗口方法/守卫。本轮按 v40 接口重建（不依赖已删除的
`WindowShapeMachine` / `WindowDecorCapability`，用实时状态判定替代）并接上 JSBind：

**新增 JSBind（Obsidian 可调）**

| Bridge | 行为 |
| --- | --- |
| `AppWindow.SetMinimizable / SetMaximizable / SetClosable` | 更新窗口偏好并同步系统三键可见性（`setMaximizable` 同时调整支持的窗口模式） |
| `AppWindow.SetAlwaysOnTop` | 系统置顶（失败降级为 warn） |
| `AppWindow.SetContentProtection` | 隐私模式（截屏防泄露） |
| `AppWindow.SetWindowModal` | 窗口级模态 |
| `AppWindow.GetWindowStatus` | 返回实时窗口状态（读失败返回 UNDEFINED，不抛异常） |
| `AppWindow.ShiftWindowEvent` | 跨窗口指针事件转移（API ≥ 15） |

**行为守卫（修复 main 已修过的 bug 类）**

- `setBounds`：触摸全屏窗（窗口即整屏）直接跳过引擎的"记忆矩形恢复"（之前每次都被 WMS 拒绝，导致引擎尺寸
  模型与真实窗口发散）；空几何 `{}` 请求保持当前矩形；**每侧边框换算**（原生边框只有顶部标题栏，
  对称 "+2x" 会让保存的高度每次多一截——"宽度记得住、高度漂移"的根因）；
- `setWindowLimits`：同样的每侧边框换算；
- `setFullscreen`：触摸形态下窗口已是整屏时忽略（避免无意义的 MAXIMIZE/FULL_SCREEN 事件→模式文件→重载）；
- `restore`：触摸形态下仅当窗口确实 MINIMIZE 时才恢复（否则会把本应是全屏的窗口变回浮动窗）。

**接口适配**：`WebProxy` 增加 `getWindowPreferences/setWindowPreferences`（v40 删除了窗口偏好面，
`WebBaseAbility`/`WebBaseExtensionAbility` 以内存偏好实现），`CommonInterface.WindowPreferences` 已补。

真机：安装、启动正常，`setUseNativeFrame`、`setTitle`、`setBackgroundColor` 调用链无错误。

**仍待评估（影响小）**：`launchContext`（从稳定窗口拉起新窗口）、`isClosing/pruneClosingWindows`（关闭中
不再拉起的保护）、`SystemFloatingWindowAdapter` 的每侧边框换算。v40 的窗口创建链路与 main 不同，
这三项需要在真机复现"打开新仓库跳转/关闭后拉起失败"时再决定是否移植。

## 31. 两份审计报告的核验结论与修复（窗口/生命周期/全屏切换）

对 `OHSidian-全屏与自由多窗切换窗口错位-代码级根因报告-v1.0` 与
`OHSidian-rebase-electron-oh40-窗口与生命周期增量审计-v1.0` 逐条核验后修复。结论：**主因判断正确**，
个别条目是误报或同源遗留，下面逐条记录。

### 31.1 属实且已修复（P0）

| 报告条目 | 核验 | 修复 |
| --- | --- | --- |
| 运行期视口重推用了 `OnWindowInitSize`（只写初值、不发 resize 事件） | 属实：`ohsidianPushWindowSize` 全链路（状态事件/轮询/600-1800-3500 补推）都汇入它；上游 v40 只在创建路径用该 API，运行期一律 `OnWindowSizeChange` | `ohsidianPushWindowSize` 改为 `OnWindowSizeChange(xcomponentId, bound)`，新增 `ohsidianComputeViewportBound`（触摸=windowRect，自由窗=drawableRect）、150ms 同值合并、300ms 单发对账 |
| 缺少 `repairTouchWindowState`（引擎按旧自由窗矩形建 surface） | 属实 | 移植：`loadContent` 前把当前 vault 状态改写为整屏 DIP + `isMaximized` |
| 缺少 `clampWindowToWorkArea` / `forceFullscreenWindow` | 属实 | 移植（含 1300002 单发重试） |
| 缺少 `scheduleViewportReconcile`（状态事件早于动画落定） | 属实 | 移植：300ms 单发、强制重推 |
| `setWindowLayoutFullScreen` 无值闩锁 | 属实 | 加 `ohsidianLayoutFullscreenApplied`，成功后才闩锁，舞台重建复位 |
| 几何监听器 `drawableRect.left` 用两次、高度用 left | 属实（三处） | 统一走 `ohsidianComputeViewportBound` |
| `cfg.windows` 整表替换、`focusedWindow` 无条件写自己 | 属实 | 读-改-写保留其他窗口；焦点改由 `WINDOW_ACTIVE/INACTIVE` + 舞台 ACTIVE 维护 |
| 键盘高度每次发布被归零 | 属实 | 记住 `ohsidianKeyboardCss` 并写入窗口条目 |
| 轮询 timer / 监听器不在销毁时清理 | 属实 | `ohsidianDetachWindowListeners` + 清理 poll/reconcile/retry timer、复位闩锁 |
| 平板启动无条件 layout-fullscreen + 隐藏状态栏 | 属实（在 `getMainWindow` 回调里对每个窗口执行） | 整段删除：形态统一由 `ohsidianApplyWindowMode` 决定 |
| `createWindow` 单位混用 / 空几何 / 固定 `STARTUP_SHOW` / 丢窗口偏好 | 属实（v40 上游代码，main 已修） | 移植 main 的完整实现：空几何回退 800×650 居中、位置×density、尺寸 DIP、每侧边框 px→DIP、按 `param.show`/触摸形态决定 visibility、透传 minimizable/maximizable/closable/alwaysOntop/resizable/isModal/isPanel |
| `AppLifecycleAdapter.destroy` 不按 context 去重 | 属实 | 按 `getWindowContext()` 去重后逐个 `terminateSelf` |
| `IMFAdapter.offListenIME` 不复位 `IMEonListen` | 属实 | 复位标志；`showTextInput` 前按需重新注册监听 |
| `PopupWindowAdapter` 缺 `abilityId`/`originWindowId`/`subWindowParams` | 属实（`WebNodeHandleSubWindow` 读这三个键） | 补齐（abilityId 取父 ability），并加空几何守卫 |
| `SystemFloatingWindowAdapter.cacheWindow` 用 active proxy 代替 parent_id | 属实 | 改为按 `param.parent_id` 解析父窗口，分支无 proxy 注册时不再注册（该适配器不实现 WebProxy） |
| `setWindowLimits`/`SystemFloating.setBounds`/`setWindowLimits` 对称边框 | 属实 | 全部改每侧边框 |
| `SubWindowAdapter.adjustBounds` 把左边框加到 top | 属实 | 改用 `drawableRect.top` |
| `SubWindowAdapter` 空几何 / `proxy?.createSubWindow().then` 空值 / `addReuseWindow` 缺 return / `cancelSubWindow` 未 catch | 属实 | 四项逐个补 |
| `maximize`/`minimize` 缺触摸形态守卫 | 属实 | 触摸形态直接 return（main Round 111 语义） |
| `setUseNativeFrame` 与 `ohsidianApplyWindowMode` 双入口互相覆盖装饰 | 属实 | 装饰收敛到 `ohsidianApplyWindowMode`；`setUseNativeFrame` 只按策略应用（始终隐藏系统标题栏，触摸全屏按偏好保留三键） |
| `WebAppAdapter` 硬编码 `com.huawei.ohos_chromium` / 适配器里 `getContext(this)` | 属实 | 改用自身 bundleName + 注入的 ContextAdapter 上下文 |
| `RunningLockAdapter` 用 `typeof err === 'undefined'` 判成功 | 属实（null 会被误判） | 改 `if (!err)` |

### 31.2 误报 / 不适用（未改）

- **`setFullscreen` 没有退出路径（报告 3.6）**：报告按 main 的 JS 契约 `SetFullscreen(bool,id)` 推测；本分支的
  原生侧是 v40 的 `libadapter.so`，其绑定与 v40 上游 ArkTS 一致（`SetFullscreen(id)`）。改签名反而会与原生不匹配。
- **模式文件读-改-写并发（报告 3.7）**：全部写入都是主线程同步 `fileIo` 调用（`ohsidianWriteModeFile`
  同步读写+rename），单线程下不存在两次读同一份旧内容的交错，误报。
- **`PopupWindowAdapter` 单例多弹层（报告 2.3）**：与 main 同源设计；v40 的 HTML 弹层走 `SubWindowAdapter`
  的多实例路径，`PopupWindow.*` 仅在原生显式调用时使用。保持现状，待真机确认是否有调用。
- **`DeviceInfoAdapter` 死状态**：`registerDeviceModeChange` 在 main 与分支都无调用点（同源遗留）。本轮不激活它
  （激活会额外引入 `updateAvoidAreaStatus` 的 layout-fullscreen 写入，与新的单入口策略冲突），而是把两个调用点
  改为直接读系统设置的 `isTouchFormFactorStrict()`。
- **`SubWindowAdapter.reuseSubWindow` 复用旧 surface（报告 1.5）**：该实现是 v40 上游自身的 NodeHandle 复用
  机制（`OnContentLoaded` 重新绑定 NodeContent），与 main 时代的 XComponent 复用语义不同，禁用会破坏 v40 的
  子窗池行为。保持现状。

- **`MAXIMIZE` 是否算"全屏"（报告 3.6）**：本轮的策略是**最大化仍按桌面/自由窗处理**
  （`layoutFullScreen=false` + 显示状态栏），因为 HarmonyOS 的最大化窗口铺满工作区、状态栏仍在窗口之上，
  内容不需要延伸到状态栏下方；`FULL_SCREEN`（触摸全屏）才进 touch 形态。若真机出现"最大化后内容被状态栏挤小"
  再改成 `layoutFullScreen=true` + insets 避让。
- **`setBounds` 的 `hasFrame` 语义（报告 4.6）**：v40 绑定是 `SetBounds(id, bounds)`，没有 `hasFrame` 参数；
  本轮在 `setBounds` 里加了 `requested / actual windowRect / drawableRect` 诊断日志，真机抓一次即可判断是否重复
  加标题条（如果 `actual.height - requested.height` 恒等于一个 caption 高度，说明引擎传的就是外框）。

### 31.3 待真机回归（设备本轮离线，未能执行）

1. 全屏 ↔ 自由多窗各 5 次：无白边/无拉伸，`hilog` 出现 `[OHSidian] viewport pushed:`（而不是 `window bounds pushed:`）；
2. `ohsidian-mode.json` 中 `windows` 在多窗口时保留两个条目、键盘高度不归零；
3. 下拉/日期/颜色弹层内容正常、连续开两个弹层无残留；
4. 关闭应用无大量 `terminateSelf` 失败；
5. IME：弹出键盘→切窗→再点输入框仍可输入；
6. PC 模式切换后 layout-fullscreen/状态栏/标题栏立即同步，无需拖动窗口；
7. 新建仓库窗口尺寸/位置正确（`hilog` 无 `16000067`）。

## 32. 第三轮审计（修复核验 + 性能深查）的核验与改进

对 `OHSidian-rebase-electron-oh40-修复核验与性能深度审计-v1.0` 核对代码后的结论与改动。

### 32.1 性能问题：全部属实，已处理

| 报告条目 | 核验 | 处理 |
| --- | --- | --- |
| 模式文件 34.6KB（真机 282 字族）在拖窗/缩放时每帧读-解析-序列化-写回 | 属实（`mode-48.json` 实测 34.6KB；size/rect 事件里直接调 `ohsidianPublishSystemMode`） | ①字体负载拆到 `ohsidian-fonts.json`（`systemFonts`/`fontFiles`/`styleFonts`/指纹），并清理模式文件里的旧键 → 热文件降到 ~1KB；②几何事件改走 `ohsidianSchedulePublishMode`（180ms 尾随去抖）；③`ohsidianPublishSystemMode` 先比对文件原文，内容相同直接返回（不写盘、不打印） |
| `ohsidianIsTouchTablet()` 每几何事件一次设置同步 IPC | 属实 | 加 `ohsidianTouchTabletCache`，由既有 `window_pcmode_switch_status` 观察者失效 |
| `ohsidianUserDrawsFrame()` 每次发布读两次 prefs | 属实 | 新增 `ohsidianReadUiPrefs()` 一次读到 `{drawsFrame, keepButtons}`，发布/装饰/状态栏都用它 |
| 渲染层每变化 tick 9 次 `readMode()`（9 次读+解析 34KB） | 属实 | `readMode()` 加文本级缓存，`pollTick` 把自己读到的文本直接注入缓存 → 每 tick 1 次读、1 次解析；`focus`/`blur` 主动失效 |
| 键盘动画期写风暴 | 属实 | `ohsidianScheduleKeyboard`：高度变化 ≥1px 才排队，100ms 去抖后一次写 |
| 1 秒轮询无退避、不看可见性 | 属实 | 改成自适应 `setTimeout`：静止 30 tick 后退避到 5s；`windowVisibilityChange` 不可见时只做 5s 存活检查 |
| 首启字体扫描阻塞主线程 | 属实 | 把**异步 descriptor 扫描提到最前**，`font.getFontByName` 只处理剩余族（原来对 282 族逐个同步 IPC） |
| `mode published` 日志无去抖 | 属实 | 内容相同即不写不打印 |

### 32.2 修复残留 / 新引入问题

| 报告条目 | 核验 | 处理 |
| --- | --- | --- |
| `clampWindowToWorkArea` 只认主显、无形态门，外显窗口被拽回 | 属实 | 只在 `FLOATING`/`SPLIT_SCREEN` 且窗口 `displayId === 主显` 时钳制 |
| `setBounds` 诊断日志 `JSON.stringify(napi)` 打印 `{}` | 属实（main 有同样的注释） | 改标量拼接（requested / actual / drawable） |
| 偏好字段 `=== true` 归一化覆盖默认 | 属实 | 改为「引擎传了才写」（`param.minimizable !== undefined` 等），不再把 undefined 变成显式 false |
| `ohsidianFocused` 初始 true 的首次发布竞态 | 属实 | 初始 false；`WINDOW_ACTIVE`/舞台 ACTIVE 置 true；主窗口在无人认领时兜底写入 `focusedWindow` |
| `reuseSubWindow` 的 undefined abilityId 原生调用 | 属实 | 父 ability 解析不到时 `return ""`（走 fresh create），abilityId 只取一次 |
| Popup `(0,0)` 不移动 | 属实 | 改为按坐标有效性判断（`isNaN`） |
| `reuseSubWindow` 空几何日志文案写错 | 属实 | 已改 |
| `windowRectChange` 用 `getWindowProperties()` 快照而非事件 rect | 可接受取舍 | 保留（300ms 对账兜底），文档记录 |
| IMF 双注册 | 行为正确 | 保留（两处都判 `IMEonListen`） |

### 32.3 顺带修掉的同类问题（报告未列）

- `onPadWindowStageCreate()` 仍会 `updateAvoidAreaStatus(false)`（= 对每个平板窗口强制 layout-fullscreen）并二次设置装饰——
  与 §31 的单入口策略冲突，已删除这两处副作用；`avoidAreaChange` 里的视口换算也改为共用 `ohsidianComputeViewportBound`。

### 32.4 渲染层配套

- `OHSIDIAN_PATCH_REV` 231 → 232，`scripts/verify-asar.cjs` 同步更新标记，asar 已 `--repatch`；
- 渲染层新增 `readFonts()`：优先读 `ohsidian-fonts.json`，旧安装回退到模式文件里的旧字段（平滑升级）；
- 字体选择器/样式字体解析同样改为先读字体文件。

### 32.5 真机回归项（承接 §31.3）

新增统计项：拖窗 30s 的 `mode published` 行数、`ohsidian-mode.json` mtime 频率、键盘开合一次的文件写入次数、
静置 10 分钟的轮询频率（应退避到 5s）、外显窗口最大化/恢复不再被拽回主显。

## 33. 第四轮审计（e742faf 后：修复核验 + 机器级性能深查）的核验与改进

审计对象为 `e742faf` 快照（rev 232）。结论：两个 P0 与两个 P1 全部属实并已修复；P2/P3 除少数维持
原判外也已处理。渲染层补丁升到 **rev 233**，asar 已 `--repatch`，构建 **2030053** 已安装上机。

### 33.1 两个 P0（均由第三轮性能提交引入，本轮必现）

| 问题 | 核验 | 修复 |
|---|---|---|
| 渲染层 `readMode()` 缓存投毒（轮询把 `modeCfgCache` 置 null 却置 valid=true，此后全部消费者拿到 null；设置里切布局/字体缩放会把模式文件整份抹掉） | 属实：纯 JS 语义必现 | `pollTick` 检测到变化后立即 `JSON.parse` 并同时写缓存；用从补丁真实代码抽出的沙盒脚本验证（`.dsh-tmp/verify-modecache-fix.cjs`）：变化后 `readMode()` 返回最新 cfg、同 tick 0 次额外读盘 |
| `ohsidianTouchTabletCache` 永不失效（PC 模式切换后整条 re-apply 链按旧形态计算） | 属实：观察者不复位缓存 | 观察者回调首行复位 `ohsidianTouchTabletCache = undefined`；re-apply 链（apply/clamp/force/publish）即读到新形态 |

双源分歧（`isTouchFormFactorStrict` 默认值 `''`≠`false`、手机分支两侧相反）确认属实但**未收敛**——本轮只修
缓存过期这一半，语义统一留作结构性改造（见 §33.5）。

### 33.2 P1 与埋雷

| 问题 | 处理 |
|---|---|
| 轮询每次检测到几何变化同步拉 `getSystemFontList()` 整表 IPC | 限速 60s 一次（`ohsidianFontCheckAt`） |
| apply 每次无条件发 5 个窗口 setter IPC | 五个 setter 打包成 `decorKey` 值闩锁（`ohsidianDecorApplied`），舞台重建 / PC 观察者 / 监听器卸载 / `onWindowStageDestroy` 四处复位 |
| `maximize` 内 `updateAvoidAreaStatus(false)` 死分支（顶部触摸守卫后不可达） | 已删除 |
| `updateAvoidAreaStatus` 参数只控状态栏、layout-fullscreen 硬编码 true（埋雷：任何后来者当"反全屏"用会静默强制沉浸式并使闩锁脱同步） | 参数现在真正控制 layout；`WebAbility` 侧 override 先复位两个闩锁再走基类（setFullscreen 这条活路径不再绕过单入口闩锁） |

### 33.3 P2/P3

已修：`dataDir()` 会话级缓存（pollTick 不再每 tick 一次远程 IPC）；`readFonts()` 加 stat 门（未变直接用缓存）；
子窗池逐出补 `removeNodeContent`；Popup 未传 bounds 时不再被钉到 (0,0)；`@LogMethod` 加 `LOG_METHOD_ENABLED`
门（默认 false）；`logger()` 改 2s 缓冲批量刷盘（副作用：崩溃时最多丢最后 2s 的 `obsidian.log`）；apply 的
keepButtons 改用 `ohsidianReadUiPrefs()`（不再单独读盘）；`avoidAreaChange` 改走 `ohsidianSchedulePublishMode`。

未修（维持原判/低优先级）：跨进程读-改-写丢更新窗口（两侧都 tmp+rename，只会丢字段可自愈）；字体可用性
探测 400×measureText 一次性突发（分块待做）；`embedFontDataUrl`、`windowRectChange` 快照取舍、`fs.watch`
结构改造、writeModeFile 兜底路径重试。

### 33.4 修订记录

- `scripts/patches/touch-mode.js`：rev 233——投毒修复、`dataDir` 缓存、`readFonts` stat 门；`verify-asar.cjs` 标记同步。
- `WebAbility.ets`：PC 观察者复位形态缓存、decor 闩锁、字体探测限速、`updateAvoidAreaStatus` override。
- `WebBaseAbility.ets` / `AppWindowAdapter.ets`：updateAvoidAreaStatus 透传 + maximize 死分支删除。
- `SubWindowAdapter.ets` / `PopupWindowAdapter.ets` / `LogDecorator.ts` / `main.js`（resfile）：P2 批次。

### 33.5 真机状态（2030053，BKY-W10）

已确认：安装启动正常；模式文件 2.9KB 且 ArkTS 字段齐全，字体数据在独立的 `ohsidian-fonts.json`（32KB）；
`LogMethodCall` 零行（装饰器门生效）；触摸形态 `maximize` 正确被忽略；轮询 1s→30 tick 后退避 5s
（WMSPc `OnGetWindowStatus` 节奏与设计一致）。

排查记录：首轮抓不到 `[WebEngine]` 日志是 hilog 域流控作用于共用域 `0x0000`（`hilog -Q pidoff/domainoff`
后恢复），与代码无关；第二次是平板自动锁屏（10106102）导致启动失败。待屏幕解锁后补做：启动期
`layout fullscreen applied` / `poll started` 日志确认、侧划返回、键盘开合、全屏↔自由窗、设置内切换
override/fontScale 后模式文件完整性、PC 模式切换。

## 34. 第四轮根因报告（全屏↔自由多窗切换错位，v1.0）的核验与修正

审计对象仍是 `e742faf`（即本轮改动之前的 HEAD），报告提出 F1-F6 六个根因。逐条核验结论：

| # | 报告主张 | 核验 | 处理 |
|---|---|---|---|
| F1 | 形态缓存永不失效 | **属实，但 `3882ca0` 已修**（观察者首行复位缓存，§33.1） | 已修 |
| F2 | 启动读 `isSystemModePc`（全仓库唯一出现）、运行读 `window_pcmode_switch_status`，两个键可不一致 | **属实**（grep 证实唯一出现点在 loadContent 回调内） | 已删 `isSystemModePc`，启动与运行统一走 `ohsidianIsTouchTablet()`（同一键 + 同一缓存） |
| F3 | v40 引擎二进制没有 PC 模式通道，只能重建引擎 | **结论需修正**：v40 libadapter 没有main 的 `UpdateWindowPcmodeSwitchStatusCB` 符号（本仓库二进制检索证实），**但有上游自己的同用途通道** `UpdateWindowDeviceModeSwitchCB(deviceMode)`（含日志串 `device_mode:%d`），libelectron 亦有 `NormalWindowMode`/`FreeWindowsMode` 枚举串；ArkTS 侧封装 `DeviceInfoAdapter.registerDeviceModeChange()` 完整存在，只是**从未被调用**（上游也为死代码） | 已接线：平板启动时调用 `registerDeviceModeChange()`（幂等），启动即推送真实 deviceMode，切换经观察者再推；`setDeviceModeChangeEvent(CHANGE_TO_NORMAL/FREE)` 随下次窗口状态变化经 `OnDeviceModeChange` 补发。移除该函数内两处 `updateAvoidAreaStatus(false)`（与单 owner 形态机冲突，形状重应用归 WebAbility 自己的观察者） |
| F4 | apply 每次无条件 force/clamp，与 WMS 赛跑 | **部分属实但已有门控**：`ohsidianForceFullscreenWindow` 仅在窗口 status=FULL_SCREEN 且 rect 未覆盖屏幕时动手（等价 main 的 correctTouchFullscreen 语义）；`clamp` 亦先做 fits 判断且限 FLOATING/SPLIT+主显 | 维持现状；形状机重构属结构性项 |
| F5 | `avoidAreaChange` 只在 touch 启动路径注册（被 `isSystemModePc` 门控），PC 会话全程缺失 | **属实** | 改为每个窗口无条件注册；状态栏相关副作用（storage/displayAdapter/`OnAvoidAreaChangeCallback`）按**实时**形态因子门控——自由窗不延伸到状态栏下，非零 inset 会被窗口矩形重复计算。已核对消费方：`Index.ets` 不读 `statusBarHeight`；`pages/NodeHandleWindow`（系统悬浮窗用，独立 storage）不受影响；`DisplayAdapter` 的两处消费被 `isNormalWindowMode()` 把守 |
| F6 | WebAbility 缓存 与 `AppWindowAdapter.isTouchFormFactorStrict` 缺键默认值相反（'false' vs 'true'）、手机分支相反 | **属实**（缺键时两侧对同一窗口做出相反判定） | 已统一平板分支：默认 `'false'`、`value !== 'true'`（与 `ohsidianIsTouchTablet`/`isTabletPcMode` 一致）。手机分支维持原状（`ohsidianIsTouchTablet` 对 phone 返回 false 用于布局判定，`isTouchFormFactorStrict` 对 phone 返回 true 用于 setBounds 跳过——两个谓词语义本就不同，改动需真机验证，暂不动） |

### 34.1 接线 `registerDeviceModeChange` 的副作用面（需真机确认）

`DeviceInfoAdapter.deviceMode` 原为死状态（默认 `kPcMode`，无人更新），因此 `DisplayAdapter.isNormalWindowMode()`
恒为 false，状态栏对引擎可见可用区的修正在**所有**会话里都是死代码。接线后：

- 触摸会话：`deviceMode = kNormalWindowMode` → `getALLDisplays` / `onAvailableAreaChangeCallback` 对主显的
  可用区做 `top += statusBarHeight; height -= statusBarHeight`（上游语义：普通窗口模式下引擎可见的可用区
  不含状态栏；实测值 2800×1840 → top 87 / 高 1753）。触摸全屏窗口由 force 兜底不受影响；触摸浮窗的
  workArea 语义更正确。**这是行为变化，待真机验证**。
- PC 会话：`kFreeWindowsMode` → 不修正，与现状一致。
- 引擎对 `UpdateWindowDeviceModeSwitchCB` 的实际反应无法静态验证，待真机回归（切 PC 模式后观察
  `UpdateWindowDeviceModeSwitchCB device_mode:` 日志与布局跟随）。

### 34.2 本轮真机回归补充

在 §33.5 清单之上增加：

1. 启动日志应出现 `UpdateWindowDeviceModeSwitchCB device_mode:0`（触摸）/`1`（PC）与
   `Get devicemode from system window_pcmode_switch_status`；
2. 触摸会话：新开窗口/最大化使用的可用区高度应为 1753（含状态栏扣除）而非 1840——若出现内容
   顶部空白叠加，回退本项接线并在文档记录；
3. PC 模式切换后：引擎侧布局跟随（`OnDeviceModeChange` 日志）+ ArkTS 侧 re-apply（`layout fullscreen
   applied` 变化）都应出现。

## 35. 第五轮定谳报告（日志+代码+二进制）的核验与修复：移植 main 形态机

审计对象 `f3cad0c`。核心主张属实：分支此前只用 `window_pcmode_switch_status` 一个设置位判定形态，而
HarmonyOS 平板的「自由多窗」可以在该开关**关闭**的情况下把窗口变成 FLOATING（main BUG-003 设备实证），
于是所有几何门都按错误的形态工作。本轮按报告 F-D 把 main 的 `WindowShapeMachine` 原样移植
（`web_engine/src/main/ets/common/WindowShapeMachine.ets`，纯类无依赖），并按 main 的调用方式接线。

### 35.1 逐条核验

| # | 报告主张 | 核验 | 处理 |
|---|---|---|---|
| R1 | 形态信号退化：只读设置位不看窗口状态 | **属实** | 新增 `ohsidianPcMode()` / `ohsidianStatusIsFreeWindow()` / `ohsidianInWindowForm()`（= main `inWindowForm`：PC 模式 **或** 实时 FLOATING/SPLIT）。视口基准、钳制门、布局全屏、标题栏、发布、状态栏副作用全部改用它 |
| R2 | 强制回全屏只在 FULL_SCREEN 之后调用（WMS 在该状态拒绝 resize）；重试无上限无守卫 | **属实** | 纠正改在触摸形态的任意状态下尝试（窗口仍为 FLOATING/MAXIMIZE 时可生效）；`forceFullscreenWindow` 加 main 的 `inWindowForm()` 守卫；重试封顶 1 次 + 触发时形态守卫（消除 350ms 无限 IPC 循环） |
| R3 | clamp 被设置位永久旁路 | **属实** | 门改为 `!inWindowForm`，自由多窗浮窗挂出屏幕会被拉回 |
| R4 | 状态回调里 live 重读状态 | **属实** | `windowStatusChange` 把**事件值**传给 apply（main 不变量 I2），轮询/启动/观察者路径仍读实时值 |
| R5 | 引擎侧无法在仓库内审计 | 属实 | 无 ArkTS 侧动作；若修复后仍有 ±DPI 档级残留错位，需上游处理 |
| M2 | `isTouchFormFactorStrict` 每次桥调用一次同步 IPC | 属实 | 有活动窗口时改读共享形态机的 pcMode（无 IPC），无窗口时回退设置读取 |
| M3 | `setWindowLimits` 单位跨界 | 未处理（P2，与本 bug 无直接关系） | 待单独核验 |

### 35.2 与 main 的两处有意差异

1. **发布 `systemMode` 用实时形态而非形态机的形状值**：main 的转移表里「TOUCH_FULL 收到 FLOATING」
   形状保持 TOUCH_FULL（视为丢失矩形），会继续发布 `touch`。在开关不翻转的自由多窗里这意味着浮窗内仍是
   触摸布局（标题栏隐藏、无拖拽面）。本分支对实时自由窗发布 `desktop`，让渲染层显示自带标题栏。
2. **标题栏策略沿用 main Round 154 / BUG-003**：窗口形态下整屏窗口无标题栏；其余情况尝试显示系统标题栏
   （平板自由窗强制，PC 模式尊重「窗口边框样式」）。本机 SDK 的 `setWindowDecorVisible` 为同步 `void`，
   拒绝（801）由同步 try/catch 与 400ms 后的 `getWindowDecorVisible()` 核验兜住，失败则回退
   `decor='none'`。**此前本分支的政策是"任何形态都隐藏系统标题栏"，本轮改为与 main 一致。**

另：布局全屏现在是**触摸形态的属性**（main 语义），不再要求 status=FULL_SCREEN——被 WMS "顺手最大化"
的触摸窗口同样沉浸。这与 §31 记录的「MAXIMIZE 按桌面处理」不同，以本轮为准。

### 35.3 真机状态

- 构建 **2030055**（源码 versionCode 同步为 2030055，便于 DevEco 直接部署）已安装；启动时屏幕锁定
  （10106102），**本轮改动尚未在真机上运行过**。
- 待验证：`[OHSidian] window shape machine: profile=tablet, pcMode=…, shape=…` 启动日志；进入/退出
  自由多窗各 5 次，`viewport pushed` 的矩形应等于 `drawableRect`（自由窗）/整窗（触摸）；切换后
  `window shape … -> …` 日志；自由多窗下标题栏是否可用（`ensureSystemCaption` 日志及是否出现回退）；
  最大化/最小化在自由多窗下是否生效。

## 36. 真机回归定位：退出自由多窗后内容超界（显示密度恢复未被引擎跟随）

实测（2030055，MatePad Air + 20:37 会话日志）：
- 进入自由多窗与启动都已正常；**只有「自由多窗 → 全屏」出现内容超出屏幕**。

### 36.1 取证（WMS/ACE 密度 + 渲染层自报 viewport）

| 时刻 | 场景 | `UpdateViewportConfig` 密度 | 渲染层 `InkUI boot` viewport | dpr | 换算结果 |
|---|---|---|---|---|---|
| 20:37:02 | 触摸全屏 | 2.250000 | 1245×818 | 2.25 | 2801px = 窗口宽 ✓ |
| 20:37:07 | 进入自由多窗 | 2.250000 → **1.912500** | — | — | 窗口 1644×1233 |
| 20:37:11 | 自由多窗内 | 1.912500 | 860×609 | 1.9125 | 1644px ✓ |
| 20:37:14.182 | 退出瞬间（窗口已 `[0 0 2800 1840]`） | **1.912500** | — | — | — |
| 20:37:14.467 | 系统恢复密度 | **2.250000** | — | — | — |
| 20:37:18.027 | 退出后 | 2.250000 | **1465×963** | 2.25 | **3296px ✗（超出 2800 约 18%）** |

结论：窗口在系统侧是正确的整屏矩形（`UpdateRect newRect=[0 0 2800 1840]`），问题在**引擎的窗口缩放因子**
滞留在自由多窗的低密度 1.9125——它把 2800px 换算成 1465 CSS px（正解应为 1244），而 `devicePixelRatio`
已是 2.25，于是内容按 1465 CSS px 布局、按 2.25 光栅化，超出窗口约 18%。退出后我们又推了两次
2800×1840（14.526 / 14.744）都无效：**引擎不会因尺寸事件重新读取显示密度**。

### 36.2 修复（ArkTS 侧"密度对账"）

- `WebAbility.ohsidianCheckDensity()`：轮询 tick 与每次 apply 时采样
  `display.getDefaultDisplaySync().densityPixels`，与上次不同即在 450ms 后（等系统值落定）：
  ① `DeviceInfoAdapter.refreshEngineDeviceMode()` 强制重推 `UpdateWindowDeviceModeSwitchCB`（让引擎重新
  锁定窗口缩放语义）；② `nativeContext.OnDisplayChangeCallback('change', primaryDisplayId)` 让引擎重新
  拉取显示信息；③ 强制重推视口（绕过 150ms 同值去重）。
- 该检查独立于状态/尺寸变化检测：自由多窗关闭时窗口可能已经等于整屏，没有新的尺寸事件。
- 日志锚点：`[OHSidian] display density changed: <d>` 与 `[OHSidian] density reconciled: settled=…`。

### 36.3 待验证 / 兜底方案

真机验证点：退出后渲染层 `InkUI boot`/`innerWidth` 应为 1244（dpr 2.25 × 1244 = 2800）。若引擎仍不跟随，
兜底方案（按复杂度排序）：
1. 退出后做一次 `setWindowLayoutFullScreen(false→true)` 强制布局往返，使引擎在正确密度下处理一次完整窗口变更；
2. 在 ArkUI 侧强制 NodeContent 重新布局（会重建 surface，可能可见闪烁）；
3. 按 `d_old/d_new` 比例补偿推送 px（引擎按旧密度换算，补偿后 DIP 正确），属最后手段。

## 37. 第六轮定谳报告（退回全屏错位，对象 cacfb673）的核验与修复

报告针对 `cacfb673`（形态机移植提交，**早于** §36 的密度对账）。逐条核验与处理：

| # | 报告主张 | 核验 | 处理 |
|---|---|---|---|
| R-A | 事件值只在 `ohsidianApplyWindowMode` 顶部用一次，五个下游执行体（视口/钳制/强制/发布）各自实时重读 `getWindowStatus()` | **属实**（代码逐行确认） | **已修**：`ohsidianInWindowForm(status = -1)` 改为纯函数（传事件值即不读实时值）；`ohsidianComputeViewportBound`/`ohsidianPushWindowSize`/`ohsidianClampWindowToWorkArea`/`ohsidianForceFullscreenWindow`/`ohsidianPublishSystemMode` 全部接收 status；`ohsidianApplyWindowMode` 把事件状态传给全部五处。轮询/几何事件/对账路径传 -1（读实时值），语义不变 |
| R-D | 强制回全屏的时机反转：FLOATING 中间态被实时门跳过、FULL_SCREEN 时又必被 WMS 拒 | **属实** | **已修**：`forceFullscreenWindow` 的门改用**事件口径**。返回方向（事件=FULL_SCREEN/MAXIMIZE，实时仍 FLOATING）现在会立刻在“唯一可 resize 的窗口期”尝试 `resize+move`；保留「矩形已覆盖屏幕则跳过」与 1300002 单次重试 |
| R-C | 引擎自算矩形（DIP 口径）在中间态穿透桥守卫并落到真实窗口 | **本场景已排除**：16MB 真机捕获（20:37 会话）中 `setBounds requested=`/`setWindowLimits` **一条都没有**——按报告 §7-1 判据即 R-C 不成立；报告依据的是 main 分支旧引擎的 Round-106 实测 | 未改单位换算（盲目按 DIP×密度 换算会破坏当前已正常的自由窗恢复路径）。桥守卫保持「FULL_SCREEN/MAXIMIZE 不执行 move/resize」。若后续日志出现 setBounds 落到错矩形，再按 §37.2 的判据启用换算 |
| R-B | 形态机的 `publish` 无消费点；一轮往返模式文件翻转两次并触发两次整页 reload | **属实**（架构层面） | **暂缓**：把发布接回形态机（main LAYER-3）会让自由多窗内发布 `touch`（main 行为），即回到“浮窗用触摸布局、无自带标题栏”——与本轮刚验收通过的“浮窗桌面布局 + 系统标题栏”相反。§36 的密度对账已把 reload 时刻的视口测量修正（reconcile 在 ~450ms，而 renderer 的 reload 合并窗 ≥2000ms）。若修完仍有 reload 引起的残留，再启用“返回方向以形态机为准”的冻结 |
| R-E | DPI 档恢复未闭环 | 已在 §36 实测确认为**本场景实际根因**并修复 | 已修 |

### 37.1 本轮真机状态

- 构建 2030055（含 §36 密度对账 + §37 的 F-1/F-2）已安装；安装后屏幕锁定，**尚未运行**。
- 用户上一轮反馈（未含本节修复）：进入自由多窗正常；退回全屏内容超界（§36 已定位为引擎缩放因子滞留 1.9125）。

### 37.2 待实机核定项

1. 退回全屏后：`[OHSidian] display density changed` + `density reconciled` 是否出现；渲染层 `InkUI boot`/innerWidth 是否回到 1244（dpr 2.25 × 1244 = 2800）。
2. 退回过程中是否出现 `forced fullscreen rect: 2800x1840`（F-2 生效）与 `1300002` 计数（应 ≤1）。
3. 若仍有超界且**比例恒定**（非整数倍关系）⇒ R-E 未闭合，按 §36.3 兜底 1/2；若按绝对 px 偏移 ⇒ 需按 R-C 判据抓 `setBounds requested=` 再启用单位换算。

## 38. 设置页改版：旧功能 / Pandoc 独立分区 + 隐藏系统状态栏开关（rev234）

### 38.1 渲染层（`scripts/patches/touch-mode.js`，补丁 rev 233 → 234）

- 新增 `collapsibleGroup(heading, desc)`：标题行 + 折叠箭头，**默认收起**，点击展开；返回 body 列表，
  与既有的 `itemEl/newGroup` 行构造器兼容。
- **旧功能（Legacy）**：新的折叠分区，收纳旧方案开关。首项从「常规」迁移过来：
  「视频使用原生覆盖层（旧方案）」（默认关，仍是 opt-in）。
- **Pandoc**：从「显示高级信息」门控里独立出来，改为自己的折叠分区（默认收起），内容不变：
  版本/状态/位置复制/宿主/外部路径/自检。「诊断」「日志」仍在「显示高级信息」之下。
- **隐藏系统状态栏**（常规分区，默认关）：默认行为改为**触摸全屏也显示系统状态栏**（内容仍
  edge-to-edge，渲染层按发布的 `insets` 避让）；开启后只在「触摸全屏」和「窗口全屏
  （FULL_SCREEN / MAXIMIZE）」隐藏状态栏，浮窗不受影响。
  偏好写入 `ohsidian-ui-prefs.json` 的 `hideSystemBar`，与 ArkTS 共享。

### 38.2 ArkTS 侧（`WebAbility.ets`）

- `OhsidianUiPrefs` 增加 `hideSystemBar`；`ohsidianReadUiPrefs()` 读取该字段。
- 状态栏改为**独立闩锁** `ohsidianStatusBarApplied` + `ohsidianApplyStatusBar(win, status, inWindowForm)`：
  `hide = hideSystemBar && (触摸形态 | 窗口形态的 FULL_SCREEN/MAXIMIZE)`。此前状态栏与装饰混在同一个
  `decorKey` 里（且触摸全屏恒隐藏）。
- 新增 `ohsidianCheckUiPrefs(win)`：轮询 tick 对比 `ohsidian-ui-prefs.json` 的 mtime，变化时复位
  装饰/状态栏/标题栏闩锁并 re-apply —— 设置页开关**数秒内生效**（此前这类偏好要重启）。
- 闩锁在舞台重建 / 监听器卸载 / PC 模式切换 / stage 销毁处一并复位。

### 38.3 校验与产物

- `verify-asar.cjs`：`app settings sections are native rows` 断言更新为折叠分区结构，新增
  `app status bar switch present`；补丁 rev 标记 234。
- asar 已 `--repatch` 并通过 `verify-asar`（SYNTAX OK | all markers present）；HAP 已构建并安装，
  安装后屏幕锁定未运行。

### 38.4 rev235：分区顺序与文案

- 顺序调整：**常规 → Pandoc → 旧功能 → 诊断 → 日志**（Pandoc 在旧功能之上）。实现上先创建
  Pandoc 分区再创建旧功能分区（`collapsibleGroup` 按创建顺序插入），行内容仍在后面追加。
- 文案精简（去掉"默认收起/普通使用无需开启"这类说明，改为一句话）：
  「隐藏系统状态栏」= 全屏时隐藏鸿蒙状态栏；「隐藏模式下保留系统窗口按钮」= 边框样式选「隐藏」时仍显示
  系统窗口按钮；「嵌入网页跟随界面字体」= 网页视图也使用当前字体，只改正文；「恢复系统默认弹窗控件」
  = 改用系统自带的弹窗控件；「显示高级信息」= 显示诊断与日志；Pandoc 各行描述压到最短
  （内核版本 / 运行状态 / 资源目录 / 运行进程 / 仅供环境检查 / 执行 version / html / docx 转换）；
  诊断与日志行同步精简。
- 补丁 rev 234 → 235；`verify-asar` 的两条文案断言（弹窗开关、视频覆盖层标题）随文案改写同步收紧为
  稳定片段。

## 39. 窗口模式全屏 / 状态栏隐藏 / 形态识别灵敏度（Round-9）

用户反馈三件事：①窗口模式里开全屏会切回触摸布局；②`隐藏系统状态栏` 在窗口模式全屏不生效；
③触摸 / 自由多窗的识别不灵敏。三者同一个缺口：**"我在不在窗口模式"此前只能从 `windowStatusType`
推断**，而自由多窗里的窗口一旦最大化/全屏，status 就是 `FULL_SCREEN/MAXIMIZE`，与平板自身的触摸全屏
完全同形。

### 39.1 有权威信号可用：`isInFreeWindowMode`（@since 22，设备 API 26）

- `window.isInFreeWindowMode(): boolean`：**在自由多窗内即使窗口最大化/全屏也保持 true**，离开才变 false；
- `window.on('freeWindowModeChange', (bool) => …)`：进入/离开自由多窗立即回调（不再轮询推断）。

### 39.2 修复

1. **形态判定**：`ohsidianInWindowForm()` = PC 模式 **或** `isInFreeWindowMode()` **或** 实时
   FLOATING/SPLIT。窗口模式里开全屏 → 仍判为窗口模式 → 发布 `desktop`、不切触摸布局；只有离开
   自由多窗才回到触摸布局。
2. **发布口径**：`systemMode` 继续跟实时形态（含上述信号），**不接形态机的 `publishValue()`**——形态机
   继承 main 的"TOUCH_FULL 收到 FLOATING 视作丢失矩形、保持 TOUCH_FULL"规则，在本设备上就是自由多窗
   本身，接了会在浮窗里发布 `touch`（与刚验收的行为相反）。形态机继续负责触摸矩形自愈与日志。
3. **状态栏**：窗口模式全屏（FULL_SCREEN/MAXIMIZE）在 `隐藏系统状态栏` 开启时，同时打开
   layout-fullscreen（窗口才会接管状态栏那片区域，否则 WMS 忽略隐藏请求），并按发布口径输出 insets；
   隐藏动作**每次都重新下发**（WMS 会在自身模式切换时把状态栏恢复，旧的值闩锁会把它永久留在可见）。
4. **灵敏度**：注册 `freeWindowModeChange`，进入/离开自由多窗立即 re-apply + 对账 + 发布；启动时读一次
   `isInFreeWindowMode()` 作为初值；离开事件同时清除装饰/状态栏/标题栏闩锁。

日志锚点：`[OHSidian] free window mode: true|false`、`free window mode at boot:`。

## 40. 窗口模式全屏收尾：形态抖动、系统栏模型、边框样式联动（Round-10）

真机反馈四项：①自由多窗全屏下 `隐藏系统状态栏` 不生效；②关闭它后底部出现空白、内容被切；
③窗口模式没跟 Obsidian 的「窗口边框样式」联动；④从窗口模式（全屏）退出到平板默认全屏仍右/下超出。

### 40.1 形态抖动（②④的直接放大器）

设备日志 23:10:59：**300ms 内 `mode published` 在 touch/desktop 之间往复 6 次**。原因：退出自由多窗时
`isInFreeWindowMode()`、`window_pcmode_switch_status`、`windowStatusType` 是分步翻转的，而每次翻转都
触发一次 apply + 发布 → 渲染层反复重排/重载，出现空白与错位。

修复：形态判定加**迟滞**——`ohsidianWindowFormWanted()` 给出原始判断，`ohsidianSettleWindowForm()` 维护
"已稳定形态"：进入窗口模式立即生效；离开则连续 400ms 不再满足才切换（切换后重跑一次 apply）。

### 40.2 系统栏：改用 main 的 `setWindowSystemBarEnable` 模型

原实现用 `setSpecificSystemBarEnabled('status', ...)` 只关状态栏，且没有重申机制——WMS 在自身模式切换时
会把栏恢复，值闩锁又挡住了重新下发（问题①）。现按 main `applySystemBarVisibility` 重写：

- **只有在窗口铺满显示区（`coversDisplayArea`，含可用区最大化）时才操作系统栏**；
- `隐藏系统状态栏` 开 → `setWindowSystemBarEnable([])` 同时隐藏状态栏与导航栏；关（默认）→
  `['status','navigation']` 显示；
- **按观测差异重申**：读 `getWindowAvoidArea().topRect` 判断当前是否可见，与期望不符才重发（原先每个
  轮询 tick 都重发一次，2 秒一次的多余重排）；
- 轮询里也跑一次（等价 main 的 1 秒看门狗）；
- **insets 口径重写**：铺满显示区时——栏隐藏 → 只给出底部手势条的 inset（main round 90 设备结论：
  隐藏后系统仍会浮着那条小胶囊）；栏可见 → 同时给出顶部状态栏与底部手势条高度；浮窗 → 0/0。
  问题②的"下方空白/内容被切"即由此前的 insets 口径造成。

### 40.3 与「窗口边框样式」联动

按 main 的 `appDrawsFrame()` 语义接上（`scripts/patches` 无需改动，读取 `ohsidian-ui-prefs.frameStyle`）：

| frameStyle | 系统标题栏 | 应用自绘标题栏 |
|---|---|---|
| `隐藏` / `custom`（应用自绘） | 关闭（`decor='none'`）；系统三键跟随 `keepSystemTitleButtons` | 渲染层显示 |
| `native`（系统绘制） | 窗口形态下打开（`decor='system'`），触摸形态下仍无标题栏 | 渲染层隐藏 |

另去掉"400ms 后核验装饰是否真的可见再回退"的写法：本机 `getWindowDecorVisible()` 会在标题栏已显示时
仍返回 false，回退逻辑导致 `decor` 在 system/none 之间反复抖动（23:16:57 日志）；现在只按调用是否抛错
（801）决定回退。

### 40.4 待验证

1. 自由多窗全屏 + 隐藏系统状态栏开 → 状态栏与导航栏都消失（`system bars hidden`）；
2. 关掉该开关 → 状态栏回归、内容不被底部手势条压住（insets 底部生效）；
3. 切换「窗口边框样式」→ 窗口形态立即跟随（`decor=system` ↔ `decor=none`）；
4. 从窗口模式全屏退出到平板默认全屏 → 不应再右/下超出（形态迟滞 + 密度对账 + insets 三者共同作用）。

## 41. 深色模式 / 原生边框 / 状态栏隐藏与配色 / 退出自由多窗无响应（Round-11，含官方文档依据）

### 41.1 官方约束（本轮全部修复的依据）

- 窗口模式文档：**MAXIMIZE 最大化「铺满屏幕但保留 dock、状态栏和标题栏」**；只有 **FULL_SCREEN 全屏**
  才是「无 dock、标题栏、状态栏」。
- FAQ：`setWindowSystemBarEnable` / `setSpecificSystemBarEnabled` **只在“全屏主窗口”状态生效**；在分屏、
  自由悬浮、自由多窗模式下调用**不会立刻生效**。
- API 文档：`setWindowDecorVisible` **只在自由窗口状态生效**；非自由窗口（含全屏）调用“不报错不生效”。
- FAQ：状态栏图标**不会自动反色**，必须在背景/深浅色变化时调用
  `setWindowSystemBarProperties({statusBarColor, statusBarContentColor})`；非全屏场景下系统可能接管。

### 41.2 四项修复

| 问题 | 根因 | 修复 |
|---|---|---|
| 外观颜色不跟随系统 | 引擎的 `SetThemeSource`（Chromium native theme，`prefers-color-scheme` 的来源）只在 `onConfigurationUpdate` 里推送，启动时不推 → 要等用户手动切一次系统主题才生效 | `WebAbilityStage.runTaskAsync` 启动时读 `context.config.colorMode` 并 `setSystemNativeTheme()`；日志 `theme source pushed at boot: 0`（0=深色） |
| 选「原生(系统)边框」后标题栏消失 | `AppWindowAdapter.setUseNativeFrame()` **无条件** `setWindowDecorVisible(false)`，把系统的原生标题栏抹掉；全屏下按文档本就无标题栏 | `setUseNativeFrame` 改为服从 `窗口边框样式`：系统样式 + 窗口形态 → 显示系统标题栏与三键；应用自绘样式 → 保持隐藏。与 `WebAbility.ohsidianApplyCaption` 使用同一套判据，避免双写打架 |
| 窗口模式全屏无法隐藏状态栏；状态栏图标不配色 | ①MAXIMIZE 按设计保留状态栏，栏显隐 API 在该状态不生效；②从未调用 `setWindowSystemBarProperties` | ①`隐藏系统状态栏` 开启且窗口处于 MAXIMIZE 时，主动 `maximize(ENTER_IMMERSIVE_DISABLE_TITLE_AND_DOCK_HOVER)` 提升为 FULL_SCREEN（3 秒频率保护），随后 `setWindowSystemBarEnable([])` 才生效；②新增 `ohsidianApplySystemBarProperties`：透明状态栏底色 + 按系统深浅色给 `statusBarContentColor`（深色 `#FFFFFFFF` / 浅色 `#FF000000`），随 apply 重申 |
| 从自由多窗回到默认全屏“没反应” | 退出自由多窗时窗口已铺满屏幕，**没有 status/size 变化**，轮询的变化检测因此不触发 apply | 轮询里增加 `isInFreeWindowMode()` 采样：与缓存不一致即视为形态切换，复位闩锁并 apply + 对账。另加 `freeWindowModeChange` 事件（已在 Round-9）双保险 |

另：标题栏的「整屏无标题栏」判据从“几何铺满”改为 **status === FULL_SCREEN**——否则 MAXIMIZE（按文档应保留
标题栏）会被误判成无标题栏，正是“原生边框消失”的另一半原因。

## 42. 与 main 的对照清单（窗口形态 / 系统栏 / 主题 / 视口）

main（2.3.0，hweb 引擎）与 rebase（v40 Electron-OH）不是同一个引擎，能力与 API 语义不同，因此不能逐行平移。
下表列出两边的**机制差异**与 rebase 当前取法：

| 关注点 | main（旧引擎） | rebase（v40）现状 | 结论 |
|---|---|---|---|
| 形态判定 | `pcModeEnabled`（设置）+ `freeWindowForm()`（实时 status）；`WindowShapeMachine` 用形状记忆做发布 | `pcMode` + `window.isInFreeWindowMode()`（@since 22，自由多窗权威信号，最大化时仍为 true）+ 实时 FLOATING/SPLIT；形态机只用于触摸矩形自愈与日志 | **rebase 更强**：`isInFreeWindowMode` 是官方为此提供的接口，比用 status 推断可靠 |
| 发布 `systemMode` | 形态机 `publishValue()`（TOUCH_FULL→touch，其余→desktop） | 实时形态（含自由多窗信号） | 有意偏离：形态机的 TOUCH_FULL+FLOATING 规则会把本机自由多窗误判为触摸 |
| 布局全屏 | `want = !inWindowForm()`（触摸与全屏窗口都 true） | 同左：`!inWindowForm \|\| FULL_SCREEN/MAXIMIZE` | 一致 |
| 系统栏显隐 | `setWindowSystemBarEnable([]/['status','navigation'])` + 1s 看门狗；**始终**在桌面式全屏隐藏 | 同 API；但**可配置**（默认显示，开关打开才隐藏），且隐藏需先处于 FULL_SCREEN（MAXIMIZE 会被提升） | 语义差异来自产品设置；API 用法已对齐 |
| 状态栏配色 | 未处理（旧引擎由系统接管） | `setWindowSystemBarProperties`：透明底色 + 按系统深浅色设置图标色 | rebase 补上（官方 FAQ：不会自动反色） |
| 标题栏策略 | `appDrawsFrame()` 决定；平板自由窗强制系统标题栏（BUG-003） | 同 `frameStyle` 判据，但不再强制平板自由窗；`setUseNativeFrame` 也服从该判据 | 按用户偏好调整（强制会覆盖“隐藏”样式） |
| 视口基准 | 触摸=windowRect，窗口=windowRect+drawableRect 偏移 | 同左；自由窗由 `inWindowForm` 判定 | 一致 |
| insets 发布 | 覆盖显示区时：隐藏→只给底部手势条；可见→给顶部+底部；浮窗 0/0 | 同左 | 一致（round 10 对齐） |
| 深浅色 | ArkTS `SetThemeSource`（引擎 JSI） | ArkTS 启动推送 + 模式文件 `colorScheme` + **主进程 `nativeTheme.themeSource`**（引擎自带 Electron 模块） | rebase 双保险；引擎里确有 nativeTheme/prefers-color-scheme 实现 |
| 矩形纠正 | `correctTouchFullscreen` 自愈 + clamp | 形态机自愈 + 事件口径强制 + clamp | 一致 |
| 重试 | force 失败 1 次上限 | 同左 + 3s 沉浸提升保护 | 一致 |

## 43. 按《oh40 vs main 差异清单与问题台账》逐条修复（Round-12）

依据随附 XLSX（问题台账 B-01~B-18）与 DOCX（§4/§6 的代码落点与 main 对照）逐条处理。

### 43.1 已修

| 台账 | 缺陷 | 落点与做法 |
|---|---|---|
| B-02 / S1 | 底部 inset 只取 TYPE_SYSTEM，手势胶囊（TYPE_NAVIGATION_INDICATOR）漏掉 | 新增 \ohsidianBottomBarPx\：两类 avoid area 取 max，均为 0 时回退 drawable/window 差值 |
| B-03 / S2 | 顶部 inset 未减 drawableRect.top，布局全屏被拒时双避让 | \	opPx = max(0, avoid.top - drawableRect.top)\ 后再除密度 |
| B-04 / S3 | 状态栏颜色闩锁从不重置 | freeWindowModeChange、poll 形态翻转、onWindowStageDestroy、ui-prefs 变更、onConfigurationUpdate 五处重置 |
| B-05 / S5 | FULL_SCREEN 下仍可能按偏好“显示”栏；MAXIMIZE 下发无效 IPC | FULL_SCREEN 直接强制 hidden 并返回；MAXIMIZE 且偏好关闭时不发 show |
| B-06 / S6 | 主题切换不重申图标颜色 | onConfigurationUpdate 中重置闩锁并立即重下发 |
| B-07 / F1 | \AppWindowAdapter.inWindowForm\ 不含自由多窗信号，与 WebAbility 谓词相反 | \WindowShapeMachine\ 增加静态 freeWindowMode 标记（WebAbility 在启动读取/事件/轮询三处写入），Adapter 读取它 |
| B-08 / F2 | 自由窗 + 应用自绘样式会隐藏系统标题栏，浮窗失去拖动/最大化面 | 恢复 main BUG-003 语义：自由窗且非 PC 模式时强制系统标题栏；PC 模式仍尊重「窗口边框样式」 |
| B-09 / M1 | 400ms 形态迟滞把 force 挡到 FULL_SCREEN 之后 | \ohsidianForceFullscreenWindow\：事件状态为 FULL_SCREEN/MAXIMIZE 时跳过 settled 门，仍在 FLOATING 窗口期执行 |
| B-10 / F3 | ensureSystemCaption 半成功也写闩锁 | 只有 decor 调用成功才写；失败返回 false 让上游走隐藏分支 |
| B-12 / F5 | 子窗 limits 用对称边框公式 | 改为 per-side（左右/上下分别加），与 AppWindowAdapter 一致 |
| B-13 | 丢失 obsidian:// 与系统分享 skills | \electron/src/main/module.json5\ 补回 obsidian scheme + sendData/sendMultipleData + UTD 列表 |
| B-14 | electron 模块 INTERNET/VIBRATE 权限为 0 | module.json5 补回两项（普通权限，无弹窗） |
| B-16 / S4 | coversDisplay 仅 0.85 启发式，大浮窗误判为铺满 | 增加 \getAvailableArea\ 缓存（每次 apply 刷新），先比可用区再退回 85% |
| B-01 / P0 | 引擎窗口 scale 滞留（本机实测：自由窗内 1644px 被折成 732 CSS，应 860） | 壳层无法重编译引擎，改为**闭环校准**：渲染层把真实 \innerWidth/innerHeight/dpr\ 写入模式文件（rev238），ArkTS 用 \窗口像素 ÷ 视口像素\ 算出系数再推视口，偏差 ≤2% 自动清除。文档 §1 已注明该系数不能修输入坐标（引擎侧根治仍需重编译） |

### 43.2 未修（附原因）

| 台账 | 原因 |
|---|---|
| B-11 / F4 | 未恢复整个 WindowDecorCapability 类；改为每个 setter 独立 try/catch 且仅在状态变化时打日志，801 噪声已降但未彻底去重 |
| B-15 | PRIVACY_WINDOW / WINDOW_TOPMOST 属需要签名 ACL 的权限，单纯写回 module.json5 会静默失败；建议在设置页明确禁用并说明，而不是假装恢复 |
| B-17 | \setWindowTitleMoveEnabled\ 在本机恒 801，且 SDK 无 \setWindowMoveEnabled\；需在 UI 上禁用该开关（未做） |
| B-18 | \setOpacity\ 只改背景 alpha，需要引擎透明度通道，ArkTS 无解 |
| §6.2 兜底 | 未接 relaunch 兜底：每次自由多窗往返都重启应用不可接受；等引擎修复 |

### 43.3 关于深色模式

用户诊断输出已显示 \深色查询: dark\，说明引擎的 \prefers-color-scheme\ 已跟随系统（Round-11 的 \
ativeTheme.themeSource\ 生效）。若 Obsidian 仍显示浅色，则该应用的「基础颜色」被显式设成了浅色而非“跟随系统”，属应用内设置，不在壳层。

### 43.4 追加（本轮同一批修完的剩余项）

| 文档条目 | 状态 |
|---|---|
| §6.3 \egisterDisplayMonitor\ / \egisterAvailableAreaMonitor\ 从未调用 | **已修**：\WebAbilityStage.runTaskAsync\ 启动时注册两者；\DisplayAdapter.onChangeCallback\ 增加 \display change: displayId=… density=…\ 日志。真机已见该日志 → 系统显示变化确实到达进程 |
| §4.4.3 / M3 时序最坏 ~1.85s | **已修**：密度对账 450ms → 250ms；形态翻转/自由多窗事件后 2 秒内轮询提速到 250ms |
| §6.9 setWindowShadow 半径单位 | **未改**：15px 在 2.25 屏上偏小，需先确认真机观感再调 |
| §3.4 / §7.2 ContextPathAdapter 旧绑定消失 | **未改**：属接口换血，需逐个确认 Obsidian/插件是否调用旧名；贸然加回会产生两套语义 |
| §6.2 relaunch 兜底 | **未接**：每次自由多窗往返都重启不可接受；等引擎侧 B-01 修复 |

## 44. 按《d23423b 自由多窗关闭与边框状态机审计》修复（Round-13）

### 44.1 已修

| 审计条目 | 结论 | 修法 |
|---|---|---|
| §2.2 快轮询分支是空的（P0） | **属实，是我上一轮引入的 bug**：else if (fastPollUntil) 只改 delay=250，2 秒内密度/prefs/自由多窗/系统栏/校准/状态尺寸检查全部被跳过 | 检查永远执行，快轮询只缩短下一次间隔 |
| §2.3 isInFreeWindowMode() 返回 undefined 时轮询永久失明 | 属实 | ① undefined 时改用密度信号（本机 1.9125 vs 启动 2.25）；② 密度变化本身作为形态回退：降到 bootDensity−0.05 以下视为自由多窗，翻转缓存 + 设置快轮询 + 立即 apply |
| §2.4 400ms settle 叠加延迟 | 属实 | 离开窗口形态的迟滞 400 → 200ms |
| §2.5.2 强制全屏 >= 早退，窗口比屏幕大也不缩回 | 属实 | 改为"几乎等于（±1px）且在原点"才早退；过大时 esize(display) 缩回 |
| §3.2 MAXIMIZE 下调用 decor/button API（801 → 还原按钮消失） | 属实，且是"最大化后无法缩回"的直接原因 | ohsidianApplyCaption 增加 MAXIMIZE 显式分支：WMS 拥有标题栏与三键，应用**不调用**任何 decor API，只发布 decor='system' 让渲染层隐藏自绘标题栏；AppWindowAdapter.setUseNativeFrame 同样在 MAXIMIZE 直接返回 |
| §3.2 失败回退隐藏全部三键 | 属实 | 失败回退改为保留三键（keepButtons=true），保证窗口始终有还原路径 |
| §3.1 ui-prefs 首次调用只记 mtime 不应用、mtime 秒级精度 | 属实（"打开有系统边框，全屏再缩小又没了"的成因） | 去掉 mtime 快路径与 first 跳过，改为比对 frameStyle|keepSystemTitleButtons|hideSystemBar 的值键，任何变化立即 apply |
| §3.3.1 `frame=custom` + 系统标题栏的 30px 空白带 | 属实 | `applyWindowDecor` 在 decor=system 时同时把 `body.is-frameless` 的 30px padding 归零（rev239） |
| §4（上一轮报告 §4.2）`frame IPC` 默认 `native`、无能力探测、晚注册 | 属实 | 主进程 __ohEffectiveFrame 读取 systemCaptionAvailable，不可用时降级为 "hidden"（Obsidian 画自己的标题栏）；`frame IPC` 改为模块加载即注册；ArkTS 在 caption 调用抛错时记录该能力标记 |
| §5.6 模式文件读写竞争 | 属实 | 渲染层视口上报拆到独立文件 ohsidian-viewport.json（rev239） |
| §5.2/§5.4/§5.5/§5.7 校准振荡、口径、键盘、未重置 | 属实 | 校准改为**乘性更新**（s ← s × bound/rendered）并锁存：收敛后 ratio≈1 不再清零；分子用实际推送的 bound（drawableRect）；键盘打开时跳过；destroy/密度变化时重置 |
| §2.5.1 引擎 scale 本身（B-01） | 仍属引擎侧 | 校准只是可用性兜底；输入坐标偏差需引擎修复，文档已记录 |

### 44.2 未采纳

- **完整 WindowModeStateMachine 类**：方向正确，但当前 apply 层已按状态显式分支（TOUCH/FULL_SCREEN/MAXIMIZE/FLOATING 各自动作），再把 decor/bar 写入收敛进一个纯类需要同时改写 5 个写入者，风险与收益不匹配。本轮先落实审计给出的**转换表规则**（MAXIMIZE 归 WMS、FLOATING 才允许应用操作标题栏、FULL_SCREEN 隐藏、TOUCH 无标题栏），把类化列为后续结构性工作。
- §3.4 多写入者合并：updateAvoidAreaStatus 在上一轮已改为只设置布局全屏（不再写系统栏），setUseNativeFrame 本轮加了 MAXIMIZE 门，写入者已从 5 个降到 3 个（apply / setUseNativeFrame / applySystemBars），剩余合并随状态机一起做。

## 45. 按《d2373f4 完整审计终稿》修复残留 R1-R5（Round-14）

终稿对我上一轮的核验（19 项修复）与 6 个残留判断基本准确。逐条处理：

| 残留 | 级别 | 处理 |
|---|---|---|
| R1 MAXIMIZE 分支 decor 恒为 system，capability 降级时 Obsidian 自绘栏也不显示 | P2 | MAXIMIZE 分支按 ohsidianCaptionCapability 决定发布值：能力不可用（探测抛 801）时发布 decor='none'，让渲染层保留自绘标题栏；可用时仍为 system |
| R2 ohsidianRecordCaptionCapability 不重置值键 | P2 | 能力变化时清空 ohsidianAppliedPrefsKey、装饰/标题栏闩锁，让下一次轮询重新 apply（不在 apply 内部递归调用） |
| R3 密度回退阈值是绝对值 0.05 | P2 | 改为比例阈值 density < bootDensity × 0.9（轮询回退与密度主动回退两处） |
| R4 eventFullscreen 含 MAXIMIZE，口径偏宽 | P3 | 收窄为 status === FULL_SCREEN && !isInFreeWindowMode()：自由多窗内的最大化不再触发触摸矩形纠正 |
| R5 三处 setWindowLimits 未做 DIP→px 换算 | P3 | AppWindowAdapter / SubWindowAdapter / SystemFloatingWindowAdapter 统一先按 densityPixels 把 DIP 转 px，再加 per-side 边框（边框本来就是 px） |
| R6 B-11/B-15/B-17/B-18 有意搁置 | P3 | 维持原判（文档 §43.2 / §43.4 已记录理由）；设置页禁用文案属产品决策，未自行改动 |

### 45.1 状态

构建通过（release HAP）。设备离线，本轮与上一轮的安装验证都未完成——待设备上线后按终稿 §6.1 的矩阵验收。

## 46. 按《68481e0 回归审计》修复与止损回退（Round-15）

审计判定与用户体感一致。本轮处理：

### 46.1 回退（审计 N-03 / N-04）

| 项 | 处理 | 理由 |
|---|---|---|
| setRelativePositionToParentWindowEnabled（H6-02） | **回退**，删除调用 | 子窗搬移仍是绝对坐标（moveWindowToAsync）。相对定位若重基坐标系，弹窗/菜单会整体偏移父窗原点。这正是"多个窗口内容错乱"的首要嫌疑，且从未装机验证 |
| supportWindowMode / 最小尺寸声明（H6-05） | **回退** | 声明分屏能力会改变系统的窗口呈现路径，未验证 |
| targetSdkVersion 26.0.0（N-04） | **回退到 6.1.1(24)** | 18 条行为变更一条都没回归，其中权限策略、EmbeddedComponent 获焦、Core File Kit 探测都落在本工程使用面上 |

三处均在本轮重新评估，需要真机矩阵通过后再单独提交。

### 46.2 修复

| 项 | 修法 |
|---|---|
| **N-01（P0）校准签名闩锁冻结** | 密度变化重置块、矩形变化重置块各补 ohsidianCalibReportSig = ''；收敛早退补记当前签名（收敛也是一次决策）。第二次及以后的自由多窗往返不会再命中"已处理签名"而跳过校准 |
| **N-02（P1）promote 单向门** | 删掉 maximize(ENTER_IMMERSIVE_...) 提升路径。MAXIMIZE 下隐藏状态栏改为 setWindowLayoutFullScreen(true) + setWindowSystemBarEnable([])，与四步恢复链天然对称，窗口状态不再跃迁，系统标题栏与三键可恢复 |
| **N-05** FULL_SCREEN 重发无节流 | 在可见重发分支前补 ohsidianBarsReassertAt 检查 |
| **N-06** 恢复链 catch 跳过重发布 | catch 中补 SchedulePublishMode(300) 与 ScheduleViewportReconcile，单步失败不再让模式文件陈旧 |

### 46.3 真机确认

安装后自由窗口内容恢复正常（视口 860×609@1.9125 = 窗口可绘制区 1644×1164 像素，无空白）。N-01 的三轮往返验收、N-02 的最大化开关来回仍需真机按审计 §5 脚本执行。

## 47. 按《最新代码回归审计——自由多窗·边框样式·视口校准专项》修复（Round-16）

审计基线是 `68481e0`（21:44），晚于它的 `227daba`（22:24）已处理其 R-02/R-08/R-12，
本轮逐条复核后处理余下各项。**本轮按要求不连接设备**：只做代码与编译验证（hvigor
`BUILD SUCCESSFUL`），真机验收待设备可用时按审计 §6 矩阵执行。

### 47.1 复核：审计基线之后已处理项

| 审计项 | 状态 |
|---|---|
| R-02 密度/销毁不复位签名 | 已由 `227daba`（N-01）修复；本轮再补 `onWindowStageDestroy` 的签名与延迟门复位 |
| R-08 子窗相对定位（H6-02） | 已由 `227daba` 回退；本轮把 `PLATFORM-ADAPTATION` 能力表从「已接」改为「已回退」 |
| R-12 targetSdkVersion 26.0.0 | 已由 `227daba` 回退到 `6.1.1(24)`；平台文档同步 |

### 47.2 修复

| 审计项 | 级别 | 修法 |
|---|---|---|
| **R-01 止损后无恢复路径** | P0 | 新增 `ohsidianResetCalibration`：系数+已校准矩形+上报签名整组复位，并加 400ms「等新读数」门。复位键是几何事件：形态翻转（`ohsidianApplyWindowMode` 内比较 `ohsidianLastFormWindow`）、密度变化、窗口矩形变化 > 8px（`ohsidianCalibrateViewport` 改为先算矩形、变化则复位后 return，不再用旧矩形下的读数学习） |
| **R-03 转换期事件次序竞态** | P1 | `ohsidianPushWindowSize` 增加「系数只属于它学到的矩形」门控：离开窗口形态的 200ms 迟滞未到点，或矩形已偏离已校准矩形 > 8px 时，推送不带系数。状态事件抢在密度恢复前到达时不再把 3293px 推给 2800px 窗口 |
| **R-04 双写入者缺 forceCaption 谓词** | P1 | `AppWindowAdapter.setUseNativeFrame` 增加与主入口同口径的自由窗强制系统标题栏分支（`isFreeWindowMode()` 或实时 FLOATING/SPLIT，且非电脑模式），并在每次写装饰后递增装饰纪元 |
| **R-05 标题栏闩锁短路** | P1 | `ohsidianEnsureSystemCaption` 只有在「闩锁为真**且** `ohsidianDecorVisibleLast === true`」时才直通；主入口在轮询中发现装饰纪元变化即清闩锁并重新断言策略 |
| **R-06 MAXIMIZE 分支闩锁谎言** | P2 | MAXIMIZE 分支不再写 `CaptionApplied = true`，改为 `false` + 清 `DecorVisibleLast`，从最大化还原后 ensure 真正重断言 |
| **R-07 自由窗内调 DPI 后密度兜底失明** | P3 | 密度的「最高档记忆」改为「分档记忆」：`ohsidianNormalDensity` 只在非自由档更新，新增 `ohsidianFreeDensity` 记住自由档；判定 = 低于正常档 90% **或** 与自由档相差 < 0.02 |
| **R-09 ui-prefs BOM** | P3 | 四个读取点统一走新增的 `ohsidianReadPrefsJson()`（BOM 容忍的唯一解析入口），`checkUiPrefs` 不再因 BOM 静默失效 |
| **R-10 死状态 `ohsidianPromotedFullscreen`** | P4 | 删除；最大化隐藏状态栏改为按观测到的系统栏可见性重新下发 |
| **R-11 leaveImmersive 尾步硬编码布局全屏** | P2 | 恢复链第 3 步改用 `ohsidianWantedLayoutFullscreen`（主入口按当前形态记录的目标值），自由窗形态不再被强上触摸布局 |

### 47.3 未采纳/待验证

- **装饰单一 owner 的类化改造**（审计 §5.3 根治方案）：本轮只做谓词对齐 + 装饰纪元握手，没有把 WMS 写入收敛进 `WindowShapeMachine`。理由同 §44.2：需要同时改写 5 个写入者，风险与收益不匹配；本轮已消除「外部写入把自由窗标题栏藏掉」的实际病灶。
- **R-12 target 26 的 A/B 剥离实验**：需要真机双包，本轮不连接设备故未做；改动已回退，仍按 `6.1.1(24)` 发布。
- 真机验收清单（审计 §6 第 1-8 项）全部待执行：形态往返 ×5、最大化往返、边框三档切换、自由窗内弹层位置、状态栏开关 ×3。


## 48. 按《OHSidian 源码审计报告》修正软件与工作流（Round-17）

2026-12-13 源码审计（对象为 `rebase/electron-oh40` 快照，无 `.git`）提出 3 项 P1、2 项 P2、
1 项安全取舍与一套 AI 防错制度。本轮按"逐条结论 + 证据"处理，**不连接设备**：
只取得 `STATIC_CONFIRMED` / `UNIT_TESTED` / `BUILD_VERIFIED`，真机项仍待设备。
基线：补丁 rev 242（241→242）、引擎 v40.0.1、内核 1.15.1。

### 48.1 逐条处理

| 审计项 | 结论 | 修法 |
|---|---|---|
| **OHS-001（P1）迁移保存屏障失效** | 属实：`pending.push(r.then(function(){},function(){}))` 把保存失败转成成功，`flushThen` 的 3 秒 timer 无条件继续复制 | 新增 `__ohsidianSaveBarrier`：任一 save 拒绝或 3 秒未完成即中止迁移并提示"未复制任何文件"；`flushThen(cb)` 改为 `cb(err)` 语义，两个调用点都在 err 时中止 |
| **OHS-002（P1）回收站路径可被中间目录符号链接绕过** | 属实：只用 `path.resolve` 前缀比较，审计已用独立 Node 场景复现 | 新增 `__ohsidianConfinePath`：解析仓库根与目标**父目录**的 realpath 后比较；无法解析 fail closed；文档回收站与仓库内 `.trash` 目标目录各自再做一次 realpath 边界；拒绝行为改为 `Promise.reject` |
| **OHS-003（P1/发布阻塞）原生库校验清单与 v40 不一致** | 属实：`verify-native-libs.cjs` 仍写旧五库（1,500,704 / 160,722,000 / …），正确 v40 工作树上门禁必失败 | 新增 `scripts/native-libs-manifest.json`（v40 三库 size+sha256、Electron/Chromium/Node 基线、废弃库名单）；`verify-native-libs.cjs` 改为 manifest 驱动，识别 LFS 指针的 oid/size 并与清单比对；`docs/RELEASE.md`"5 只 .so"改为 3 只 |
| **OHS-004（P2）回收站 fallback 同步异常被当成功** | 属实：`catch(e){return Promise.resolve()}` | 新增 `__ohsidianCallOrReject`：同步异常转 rejection（带标签）；`localFallback` 走该入口，删除失败不再被上层记为成功 |
| **OHS-005（P2）迁移到"已存在空目录"失败后留半成品** | 属实：清理条件 `!targetExisted` 使既有空目录残留部分副本，且下次迁移因非空被拒 | 新增 `__ohsidianMigrateTree`：复制到目标同级的 `.ohsidian-migration-*.tmp` 暂存目录，复制后比对文件数与总字节，成功后 `rename`（新目录）或逐子项合并（既有空目录）；失败只清理本次创建的暂存目录与已移入子项，既有空目录保持为空 |
| **OHS-006（安全取舍）secretStorage 明文** | 属实且为有意兼容（内核移动端同语义） | 新增 [SECURITY](../SECURITY.md) 明确"应用沙箱 ≠ 加密存储"、影响范围、用户建议与 HUKS 后续方向；设置 → 常规 增加只读说明「插件密钥存储（明文）」；`PLATFORM-ADAPTATION` §六 补安全边界段 |
| 审计 §3.3 文档与代码版本漂移 | 属实（ENGINE-NOTES rev 239 vs 241，RELEASE 五只 .so） | `check-version-drift.cjs` 把 app.json5 版本 / 补丁 rev / verify-asar 断言 / 原生库 manifest / ENGINE-NOTES / RELEASE 全部交叉核对；本轮 ENGINE-NOTES 改为 rev 242 并补 `libffmpeg.so` sha，RELEASE 修正 versionCode 公式（`2030055` 不得回落 `2030000`）与三库说明 |
| 审计 §4/§5 AI 防错制度 | — | 新增根目录 `AGENTS.md` 与 [AGENT-WORKFLOW](../AGENT-WORKFLOW.md)：基线锁定、五条硬规则、证据状态机（STATIC_CONFIRMED → USER_ACCEPTED）、审计回应协议、单一写入者、门禁清单与常见失效模式 |

### 48.2 新增门禁（CI 已接线）

| 门禁 | 作用 | 本轮结果 |
|---|---|---|
| `node scripts/verify-safety.cjs` | 从 `touch-mode.js` 的 `OH-SAFETY` 块**切出同一份字节**在 Node + 真实临时目录树中执行：符号链接越界、保存失败/超时、迁移失败清理、截断校验 | `SAFETY VERIFY: OK (32 checks)` |
| `node scripts/check-version-drift.cjs` | 版本 / 补丁 rev / 原生库 manifest / 文档 / CI 五方一致 | `VERSION-DRIFT: OK (32 checks: version 2.3.0 / patch rev 242 / 3 native libraries)` |
| `node scripts/verify-native-libs.cjs`（重写） | manifest 驱动的 ELF/尺寸/sha256/LFS 指针检查 | `NATIVE-LIBS VERIFY: OK (3 libraries, ELF + size + sha256)` |
| CI `build-release.yml` | `npm ci` 后依次跑 `check-docs`、`check-version-drift`、`verify-safety`，再进 `verify-native-libs` 与构建 | 已接线（未在 GitHub 上实际运行） |

### 48.3 证据状态

- `STATIC_CONFIRMED`：6 项审计结论全部与源码逐行核对（行号见审计附录 A，本轮改动后
  对应到新函数）。
- `UNIT_TESTED`：`verify-safety.cjs` 32 项行为断言通过（含审计自己的"中间目录符号链接"
  复现场景）。
- `BUILD_VERIFIED`：`update-obsidian.mjs --repatch` 重新打包并安装 asar →
  `verify-asar` 输出 `SYNTAX OK | all markers present`（含新注入断言）→ hvigor
  `BUILD SUCCESSFUL`（release HAP 已产出）。
- `DEVICE_VERIFIED` / `USER_ACCEPTED`：**未做**（本轮不连接设备）。待真机验证：
  ① 仓库内放一个指向外部的目录符号链接后删除其中文件 → 应报错拒绝，仓库外文件不动；
  ② 删除普通文件 → 回收站行为不回归；③ 迁移到已有空目录途中失败（可制造只读/空间不足）
  → 目标目录仍为空、无暂存目录残留；④ 迁移成功 → 新仓库可打开、文件数与总字节一致。

### 48.4 边界与未采纳

- 迁移校验用"文件数 + 总字节"，不做逐字节哈希：成本/收益取舍，已在 SECURITY §3 写明
  "不保证快照隔离"。
- SecretStorage 真加密未实现（引擎无 `safeStorage`），本轮只做透明披露与文档定谳；
  HUKS/Asset Store 适配器列为后续安全债务。
- 审计建议的"引擎基座 ↔ manifest 绑定文件"已落地为 `scripts/native-libs-manifest.json`；
  未额外引入 JSON Schema 校验（脚本自身做字段检查）。
- `verify-plugin-install` / `verify-release` / `verify-asar` 在审计环境因 ZIP 缺
  `@electron/asar` 与 asar 被标 BLOCKED：本地工作区有依赖与缓存，本轮实测
  `verify-asar` 通过；该"BLOCKED"是审计环境限制，不是仓库缺陷。

### 48.5 附加发现：`verify-release` 在正确工作树上失败（本轮一并修正）

审计环境缺少 `@electron/asar`，`verify-release` 被标 BLOCKED，因此没有暴露一个同类问题：
该脚本的 Issue #2 IME 记账断言与 2026-12 启动/窗口审计断言，**全部按 `main` 分支的
函数名书写**。`rebase/electron-oh40` 用 `ohsidian*` 前缀与 `GlobalThisHelper` 实现了同类
修复、且本分支从未移植 IME 记账，于是：

- 修复前本地实测：`RELEASE VERIFY: FAIL` —— IME 14 项 + 审计块 7 项，全部为"命名不匹配/
  未移植"，不是代码回归；
- 这正是审计 OHS-003 同类缺陷：门禁在不该失败的工作树上失败，会让所有人忽略门禁红灯。

修法（不夹带未验证功能代码）：

1. 新增 `scripts/branch-scope.json`：登记"只在另一分支存在的门禁"（`gate` id、源分支、
   文档路径与锚点、原因、移植前置条件）；
2. `verify-release.cjs` 增加 `declaredGap()`：声明 + 文档锚点同时存在才降级为
   `WARN`，删掉任一项立即恢复为 `FAIL`；未声明的不匹配照旧失败；
3. 已在当前分支以改名/替代实现存在的 5 项（W-01/W-02/S-01/S-03/S-05）改为按本分支
   真实代码断言；`S-04`（v40 壳无 `SurfaceReady.ets`）与 IME 记账登记为已声明缺口，
   文档锚点分别在 `docs/ARCHITECTURE.md`「分支差异」与 `docs/IME-BRIDGE.md` §0；
4. `check-version-drift.cjs` 交叉校验声明中的 engine 与原生库 manifest 一致、每条声明的
   文档与锚点存在。

修复后：`RELEASE VERIFY` 退出码 0，输出两条明确 WARN（缺口真实存在、禁止发布说明声称
已缓解）；此前为退出码 1。真机移植后删除声明与文档条目即可。

（本轮为本地取证与构建验证；真机回归取得证据后应把第 48.3 节对应行改为
`DEVICE_VERIFIED` 并补设备/系统版本与日志路径。）

## 49. 按《新增提交审计（138eaaa · rev 242）》修复（Round-18）

2026-12-13 对 `68481e0..138eaaa` 三个提交的复审：A-01~A-10 共 10 项新发现（2 项 P2）。
本轮逐条验证后修复，**未连接设备**：证据到 `BUILD_VERIFIED`。基线：补丁 rev 243（242→243）、
引擎 v40.0.1、内核 1.15.1。

### 49.1 逐条处理

| 审计项 | 级别 | 验证 | 修法 |
|---|---|---|---|
| **A-01** `ohsidian-mode.json` 多写入者，弹 out 可翻转主窗口布局 | P2 | 属实：`ohsidianPublishSystemMode` 顶部字段不区分窗口，弹 out（`BrowserAbility`，id browser2+）以 FLOATING 发布 `desktop` | 共享字段（`systemMode`/`fontScale`/`colorScheme`/`windowDecor`/`insets`/sandbox）仅 `DEFAULT_WINDOW_ID` 写；每个窗口的 `windows[id]` 条目新增 `systemMode`；渲染层新增 `resolveSystemMode()`（复用 `resolveGeometry` 的尺寸/焦点匹配），`resolveWant`、`reapSiblingVaultWindows`、触屏模式命令均改用它，取不到才退回顶层值 |
| **A-02** CHANGELOG 声称 S-04 已实现，本分支未移植 | P2 | 属实（文档与 `branch-scope.json`/`ARCHITECTURE` 自相矛盾） | CHANGELOG 改为「**本分支未移植 S-04**」并指向 branch-scope；`branch-scope.json` 新增 `mustNotClaim`/`mustState`；`verify-release` 与 `check-version-drift` 均断言"未移植门禁不得被声称已实现、且必须写明缺口" |
| A-03 R-11 是空操作 | P3 | 属实：`leaveImmersive` 只在 FULL_SCREEN/MAXIMIZE 被调用，`restoreLayout` 恒 true | 保留按形态取值（防未来调用面扩展），注释与 `WINDOW-BEHAVIOR` §8.1 改为「当前恒为 true、与旧硬编码等价」，不再声称行为变化 |
| A-04 `ohsidianFormSettleTimer` 销毁未清理 | P3 | 属实 | `onWindowStageDestroy` 补清理（与其余六个计时器一致） |
| A-05 `verify-native-libs` LFS 指针失败文案反转 | P3 | 属实 | 失败 label 改为描述观测事实（`is an LFS pointer (not pulled)`、`oid/size equals the manifest`） |
| A-06 400ms 等待门不是因果信号 | P3 | 属实 | 增加因果门：视口上报自带 `ts`，只学习 `ts` 晚于本窗口最后推送（`ohsidianLastPushedAt`）的上报；400ms 门保留为最短稳定期。未实现审计建议的 pushKey 回显（需要渲染层与推送侧协议变更，留作后续） |
| A-07 保存屏障无逃生口 | P3 | 属实 | 仅对 **save 超时** 提供显式对话框「取消迁移 / 仍然迁移（只复制已保存到磁盘的内容）」；显式 save 失败仍硬中止。`verify-safety` 覆盖超时判定 |
| A-08 视口文件读取未容 BOM 且静默失败 | P4 | 属实 | 读取改为 BOM 容忍；`catch` 改为每 10 秒一条 warn（不再静默禁用校准） |
| A-09 文档行号漂移 | P4 | 属实（WINDOW-BEHAVIOR 9 处、ENGINE-NOTES 1 处） | 全部改为函数名引用；文档头注明"引用函数名不绑行号" |
| A-10 系统栏颜色属性未加单所有者守卫 | P4 | 属实 | `ohsidianApplySystemBarProperties` 增加与系统栏相同的 `DEFAULT_WINDOW_ID` 守卫 |

补充：审计 §6.2 指出的测试缺口补了一半——`verify-safety` 增加「merge 模式发布阶段部分失败」
用例（已移入目标目录的子项必须回滚、既有空目录保持为空），35 项通过；回收站**目标目录**
符号链接守卫在 ArkTS 内，Node 侧不可执行，只能由 `verify-release` 静态断言 + 真机覆盖。

### 49.2 门禁结果（本工作树实跑）

```
SAFETY VERIFY: OK (35 checks)
VERSION-DRIFT: OK (39 checks: version 2.3.0 / patch rev 243 / 3 native libraries)
NATIVE-LIBS VERIFY: OK (3 libraries, ELF + size + sha256)
docs links: 103 checked, 0 broken
RELEASE VERIFY: OK（+2 条已声明 WARN：IME 记账 / S-04）
verify-asar: SYNTAX OK | all markers present（rev 243 已 repatch 安装）
hvigor: BUILD SUCCESSFUL
```

`verify-release` 新增 5 条 A 系列 ArkTS 静态断言（单所有者发布 / 计时器清理 / ts 因果门 /
BOM+日志 / 栏属性守卫），ArkTS 修复不再只有"提交说明"作为证据。

### 49.3 证据状态

- `STATIC_CONFIRMED`：A-01~A-10 全部在 138eaaa 树上逐条复核（A-01/A-02 为代码+文档实锤）。
- `UNIT_TESTED`：`verify-safety` 35 项（新增 merge 发布失败回滚）。
- `BUILD_VERIFIED`：repatch → `verify-asar` 全标记通过 → hvigor `BUILD SUCCESSFUL`。
- `DEVICE_VERIFIED` / `USER_ACCEPTED`：**未做**（本轮不连接设备）。待真机按审计 §7.2：
  ① 触摸全屏下开 popout（detached note）→ 主窗口不翻桌面布局、不重载；
  ② popout 内布局仍为窗口/桌面样式、几何与键盘不串；
  ③ 触摸全屏下开 popout 后拖主窗口 → 不闪桌面布局；
  ④ 迁移时让插件 save 永不 resolve → 出现「仍然迁移」确认，选取消时零复制、选迁移时新仓库完整；
  ⑤ 其余窗口/边框/状态栏回归项同前轮矩阵。

### 49.4 未采纳 / 边界

- **A-06 的 pushKey 回显**：需要渲染层上报"我最近收到哪个 push"，属协议级改动；本轮先用
  `ts` 因果门，效果等价于"只学习推送之后的读数"，但无法区分"推送之后渲染层只是重写了同一
  旧尺寸"——该情形由签名门（同签名不重学）兜住。
- **症状③（2~4 秒不敏感）**：本轮仍未触碰渲染层 2000ms 合并窗与整页 reload，与审计判定一致；
  需要单独一轮设计（几何稳定即触发 / 局部重排）。
- 回收站目标目录 symlink 守卫无 Node 侧行为测试，依赖 `verify-release` 静态断言与真机矩阵。

## 50. 落地《窗口总状态机规格 v2.0》（Round-19）

设计规格《OHSidian 窗口总状态机规格 v2.0——布局模式 × 边框样式 × 系统状态栏统一设计》
作为设计基线入库为 `docs/WINDOW-STATE-MACHINE-v2.md`（含决策表、转换剧本、18 行回归矩阵、
落地记录）。§9.2 的 10 项差距在 rev 243（`d10b93b`）已落地 6 项，本轮补齐结构性 4 项并
收尾文档。**未连接设备**：证据到 `BUILD_VERIFIED`，真机按规格 §10 矩阵。基线 rev 244。

### 50.1 差距清单落地状态

| # | 差距 | 本轮处理 |
|---|---|---|
| D-1 | mode.json 多写者（A-01） | 已在 rev 243 落地（共享字段仅主窗口 + `windows[id]` 分键 + 渲染层按自身条目解析）。本轮复核通过，未改 |
| **D-2** | 引擎桥直写 WMS（F10） | **本轮落地**：`AppWindowAdapter.setUseNativeFrame` 改为只调 `WindowShapeMachine.requestUseNativeFrame()`，不执行任何 WMS 写入，并删除适配器里重复的边框谓词/预读（`readUiPrefs`/`userDrawsFrame`/`keepSystemTitleButtonsPref` 及 `fileIo` 依赖）；主入口轮询发现请求纪元变化即清标题栏闩锁并按 M2 表重断言。R-04/R-05 的「双谓词镜像 + 装饰纪元」过渡协议**退役** |
| D-3 | R-11 空操作 | 已在 rev 243 落地（注释/WINDOW-BEHAVIOR 改为「当前恒为 true」） |
| D-4 | FormSettleTimer 销毁不清理 | 已在 rev 243 落地 |
| **D-5** | 布局切换 2~4 秒（I2-9） | **本轮落地**：渲染层合并窗由固定 2000ms 改为「待应用目标与窗口几何各稳定 300ms 即应用」，2000ms 仅作硬上限；轮询 100ms；手动 override 路径仍立即并取消 pending。决策逻辑抽为 `OH-WINDOW` 纯函数块，`scripts/verify-window-machine.cjs` 切出同一份字节做 16 项边界测试 |
| **D-6** | 400ms 禁学是时间启发式 | **本轮落地**：ArkTS 每次视口推送写 `ohsidian-push-<xcomponentId>.json`（seq/key/ts，单写者、独立文件避免 mode 文件抖动）；渲染层在 `ohsidian-viewport.json` 回显它已看到的 `pushSeq`/`pushKey`；校准只学习 `pushSeq === 最新推送序号` 的上报；旧渲染层无该字段时回退 ts 比较（A-06 兜底保留） |
| D-7 | 视口文件 BOM | 已在 rev 243 落地 |
| **D-8** | frameStyle 生效 6s | **本轮落地**：渲染层重发布 5s→1s；链路变为「1s 重发布 + 200ms 轮询 + 1s 值比对」，最长约 2s |
| D-9 | popout forceCaption | **评估后不采纳**：Obsidian `frame` 是全局配置，popout 与主窗同一档边框样式；自由窗族强制系统标题栏是规格 F2 规则，按设计保留。谓词已仅在主入口一处（D-2 后） |
| D-10 | 文档一致性 | 已在 rev 242~243 落地 |

附带（规格 §4.2 B3/E-3）：设置「隐藏系统状态栏」说明改为「全屏与最大化时隐藏；自由窗口
不占用系统栏，此开关不适用」。

### 50.2 新增门禁

| 门禁 | 内容 | 结果 |
|---|---|---|
| `scripts/verify-window-machine.cjs` | 从 `touch-mode.js` 的 `OH-WINDOW` 块切出**同一份字节**，验证 M1 用户意图表（auto/touch/desktop、未知 override）与 D-5 翻转决策（稳定窗前/后、几何移动中、2000ms 上限、重新稳定），并断言渲染层真的调用这些 helper（防"测试死代码"） | `WINDOW-MACHINE VERIFY: OK (16 checks)` |
| `verify-asar` | rev 244 标记 + D-5/D-6/OH-WINDOW 注入断言（含调用点） | `SYNTAX OK | all markers present` |
| `verify-release` | 新增 D-2（适配器无 decor 写 + 主入口处理请求）、D-6（推送信号 + 校准比较）ArkTS 静态断言 | OK（+2 条既有声明 WARN） |
| CI / RELEASE / AGENT 文档 | 新增门禁接入 `npm ci` 后的步骤与发布清单 | 已接线（CI 未实际运行） |

其余门禁保持：`SAFETY VERIFY: OK (35 checks)`、`VERSION-DRIFT: OK (40 checks)`、
`NATIVE-LIBS VERIFY: OK (3 libraries)`、`docs links: 108 checked, 0 broken`。

### 50.3 证据状态

- `STATIC_CONFIRMED`：规格 §9.2 十项逐条对照代码；D-2/D-5/D-6/D-8 为本轮新实现。
- `UNIT_TESTED`：`verify-window-machine` 16 项（M1/D-5 决策表）；`verify-safety` 35 项不变。
- `BUILD_VERIFIED`：asar repatch（rev 244）→ `verify-asar` 全标记 → hvigor `BUILD SUCCESSFUL`。
- `DEVICE_VERIFIED` / `USER_ACCEPTED`：**未做**（不连接设备）。rev 244 触及规格 §10 矩阵
  第 1/2/6/12/13/18 行：自由窗往返 ±3s 收敛、退出无 18% 超界、边框三档 ≤2s 生效、
  触摸全屏开 popout 主窗不翻布局/不被关、popout 下拖主窗不重载、`BrowserWindow({frame:false})`
  走守卫表。

### 50.4 边界与未做

- **D-5 只缩短合并窗，未改局部重排**：规格 §9.2 给出的替代方案（形态切换免 reload、局部
  重排）属大工程，本轮按「几何稳定即触发」落地，期望从 2~4s 降到约 0.5~1s（合并窗
  300ms + 渲染层 200ms 轮询 + reload 1~3s 仍是主要成本，reload 本身未动）。
- **D-6 的 pushKey 仅在渲染层回显、ArkTS 只比对 seq**：key 也写入并回显，便于将来做
  更精细的「与当前矩形匹配」判断；当前 seq 已满足因果门语义。
- **D-9 不采纳**已在规格落地记录写明理由；若未来要支持按窗口边框样式，需先引入逐窗口
  配置（Obsidian 现有 `frame` 是全局值）。
- 真机验收不在本轮：规格 §10 的 18 行矩阵仍需设备执行，含本轮新参数（300ms 稳定窗、
  1s 重发布、pushSeq）的观感确认。

## 51. 按《新增提交审计（0bc6e11 · rev 244）》修复 B 系列（Round-20）

审计确认 `138eaaa → 0bc6e11` 四症状修复与规格 v2.0 落地如实兑现、无 P0/P1，新发现 6 项
P3/P4（B-01~B-06）。本轮逐条修完，**未连接设备**：证据到 `BUILD_VERIFIED`，真机复核项
见 §51.3。基线 rev 245（244→245）。

### 51.1 逐条处理

| # | 级别 | 验证 | 修法 |
|---|---|---|---|
| **B-01** 模式文件共享字段 lost-update | P3 | 属实：每个窗口整文件读-改-写，popout 用旧快照回写可短暂回滚主窗共享字段 | 非主窗口在**写入前重新读一次**文件，只沿用其中的共享字段（systemMode/fontScale/colorScheme/windowDecor/insets/sandbox*）与 `focusedWindow`（本窗非焦点时），把竞态窗口从「一整轮 apply」压到「读→rename 毫秒级」；`WINDOW-BEHAVIOR §7` 增「已知竞态」披露与中期 sidecar 方案 |
| **B-02** 尺寸碰撞时身份误解析 | P3 | 属实：`resolveSystemMode` / `ohsidianOwnWindowId` 共用 `resolveGeometry` 的焦点决胜，背景渲染层可解析到焦点窗条目 | 渲染层新增 `ohsidianSameSizeWindowCount()` 与 `documentHasFocusSafe()`：同尺寸候选 >1 且本窗无焦点时，布局解析退回共享 `systemMode`、身份解析返回空（不回显 `pushId`/`seq`，校准走时间戳兜底）；推送信号新增 `id`，ArkTS 校准新增 `reportId === xcomponentId` 硬校验 |
| **B-03** 规格正文与落地记录矛盾 | P3 | 属实：§9.1 仍把 `decorWriteEpoch` 列为保留、§11.3 仍写 2000ms 合并窗、§4.1 F10 仍写「过渡期」 | 三处按 rev244 事实改写；顺带更新 §8.4 参数表（300ms 稳定/2000ms 上限）与术语表「纪元」；归档 §50.2 的 `VERSION-DRIFT` 计数 39→40 |
| **B-04** 300ms 稳定窗对中间态吸收力下降 | P3 | 属设计权衡（A→B→A 可能双 reload） | 新增 `ohsidianFlipReturnStableMs=500`：目标等于**上次已应用翻转之前**渲染的值且距上次应用 <3s 时用 500ms 稳定窗；普通单次翻转仍 300ms。权衡写入 `WINDOW-BEHAVIOR §11`，真机矩阵第 1 行观察 reload 次数 |
| **B-05** 键盘发布等读取未做 BOM 容忍 | P4 | 属实：`ohsidianPublishKeyboard` 等读改写路径直接 `JSON.parse` | 新增 `ohsidianReadJsonFile()` 统一 BOM 容忍入口，替换键盘发布、协议队列、模式 patch、字体指纹/风格字体、removeModeFields 等读改写路径；只读路径（字体 manifest、仓库注册、窗口状态）统一加 `.replace(/^\uFEFF/, '')` |
| **B-06** `ohsidian-push-<id>.json` 无回收 | P4 | 属实 | 窗口 `onWindowStageDestroy` 删除自己的信号文件；主窗口启动时 `ohsidianSweepStalePushSignals()` 清扫崩溃残留（只动 `ohsidian-push-*.json`） |

### 51.2 门禁与测试

| 门禁 | 结果 |
|---|---|
| `verify-window-machine.cjs` | **OK (21 checks)**——新增 B-04 回归稳定窗 500ms 边界 1 项、B-02 身份守卫/推送 id/B-04 调用点断言 4 项 |
| `verify-asar.cjs` | rev245 + B-02/B-04 注入断言（含调用点）；repatch 后 `SYNTAX OK | all markers present` |
| `verify-release.cjs` | 新增 B-01/B-02/B-05/B-06 四条 ArkTS 静态断言 |
| `verify-safety.cjs` | OK (35 checks)（不变） |
| `check-version-drift.cjs` | OK (40 checks：2.3.0 / rev 245 / 3 native libs) |
| `check-docs.cjs` | 108 checked, 0 broken |
| `verify-native-libs.cjs` | OK (3 libraries) |
| hvigor | BUILD SUCCESSFUL |

### 51.3 证据状态与真机项

- `STATIC_CONFIRMED`：B-01~B-06 全部在 0bc6e11 树上复核；声称与代码逐条对照。
- `UNIT_TESTED`：`verify-window-machine` 21 项（含 B-04 放宽窗边界、B-02 调用点）。
- `BUILD_VERIFIED`：asar repatch（rev 245）→ verify-asar 全标记 → hvigor `BUILD SUCCESSFUL`。
- `DEVICE_VERIFIED` / `USER_ACCEPTED`：**未做**（不连接设备）。待真机：
  ① 矩阵第 12/13 行（popout 在场）同时观察 B-01 是否可感知为 insets 闪动；
  ② 矩阵第 1/2 行观察每次形态往返的 reload 次数（期望 1；B-04 的 A→B→A 快速震荡场景若
  出现双 reload，再评估是否把回归稳定窗继续放宽或引入局部重排）；
  ③ 可选 B-02 场景：把 popout 拖到与主窗外接矩形 ±2px，观察主窗布局是否翻转（期望不翻）。

### 51.4 边界与未做

- **B-01 残留竞态**：本轮只把 lost-update 窗口压缩到毫秒级；彻底单一化（popout 写
  sidecar、主窗轮询合并）未实现，已作为中期方案写入文档。
- **B-02 残留**：同尺寸 + 背景窗 + 无 `pushId` 的旧渲染层三者同时成立时，仍回退时间戳门
  （rev243 之前的行为）；新渲染层在歧义时不上报身份，实际已关闭该路径。
- **B-04**：不是消除双 reload，而是降低概率；reload 本身（1~3s）仍未动，规格中的
  「局部重排免 reload」仍属未来工程。
- **B-06** 清扫只在主窗口启动时执行；若主窗口崩溃而 popout 残留，下次启动会被清扫。
> **§51 更正（Round-21 自审，2026-12-14）**：§51.1 的 B-01「属实」与 §51.4 的
> 「新渲染层在歧义时不上报身份，实际已关闭该路径」不成立（ArkTS 写者都在单一 UI 线程
> 同步执行，读→写→写回交错不可达；新渲染层在歧义时同样不报身份，仍会落回 ts 门）。
> B-04 的 500ms 回归窗无效且已撤销。B-02/B-05/B-06 的残留范围见 §52。§51 保留为当轮
> 原始记录，事实以 §52 为准。

---

## 52. 自审 0bc6e11 + 93980a2（Round-21，rev 246）

自审对象：`0bc6e11`（rev244，窗口总状态机规格 v2.0 落地）与 `93980a2`（rev245，B 系列）。
未连接设备即开始的纯静态审计，随后在用户授权下补做了**只读**设备取证（未安装新包、
未改设置；探索性安装/交互测试被用户停止，故功能矩阵仍未做）。本轮发现 **无 P0**，
2 项 P2 回归（均由 rev245 引入）、1 项 P2 递归（既有、rev244 放大）、若干 P3/P4；
全部已在 rev246 修正或明确列为残留。

### 52.1 方法与证据

- 全量 diff 通读 + 独立只读评审（ArkTS / 渲染层+门禁 / B 系列三个视角）；用 Node vm 从
  `touch-mode.js` 原样切出 `resolveGeometry..resolveSystemMode` 复现递归与身份解析；
  运行全部门禁；对 0bc6e11/93980a2 的每条提交声称逐条对照。
- **设备只读取证**（已安装 rev245；`obsidian.asar` 含 rev245 标记，`files/ohsidian-push-browser1.json`
  含 `id`、viewport 含 `pushId/pushSeq`）：
  - WMS 仅一个活窗 `obsidian0`（pid 9629），但 `ohsidian-mode.json` 的 `windows[]` 有
    `browser1`、`browser4`（同尺寸）、`browser6`（浮窗）**三条**；后两者无 push 文件/端口文件，
    是死条目。
  - 旧 `probe`/`dbgBoot`/`dbgSync`/`dbgApply`/`dbgDom`/`dbgGeo` 字段自 2026-10-18 残留，
    当前源码已无写入者（mode 文件 RMW 从不清理未知键）。
  - WMS 日志约每 5s 一次（`WMSImms OnIsInFreeWindowMode`），印证空闲轮询 5s。
- 证据状态：`STATIC_CONFIRMED`、`UNIT_TESTED`（verify-window-machine 49 checks）、
  `BUILD_VERIFIED`（rev246 构建，见 §52.4）；`DEVICE_VERIFIED` 仅限上述只读观察，
  功能矩阵未做。未入库真机截图/日志/设备标识。

### 52.2 发现与处置

| # | 级别 | 发现 | 验证 | 处置 |
|---|---|---|---|---|
| F-01 | P2 | `resolveGeometry → focusedEntry → resolveWant → resolveSystemMode → resolveGeometry` 互递归：尺寸门 miss 时递归 1.6k~2.9k 层，每次 10~64ms，结果取决于栈溢出落点；rev244 让显式 override 也先求值几何，rev244/245 又新增 `ohsidianOwnWindowId` 调用点 | 属实（Node vm 计数 1888~2856 次 `focusedEntry`；设备旧 probe 记录过 1140×724/1467×929 的尺寸 miss） | `focusedEntry` 改用不解析几何的 `ohsidianTouchHint`；`resolveWant` 对显式 override 短路；渲染层门禁加递归/确定性边界（读次数 ≤50） |
| F-02 | P2 | B-01 的「非主窗写入前再读共享字段」前提不可达（ArkTS 单 UI 线程同步；归档 round-31 与 `BackPressBridge` 注释同结论），且会把本 pass 刚清掉的 `focusedWindow` 又写回（popout 失焦后仍指向自己） | 属实 | 撤销该块；B-01 原结论改判误报；WINDOW-BEHAVIOR §7 如实披露真正的渲染层↔ArkTS 整文件 RMW 债务 |
| F-03 | P2 | B-02 歧义时退回顶层 `systemMode`（主窗的），同尺寸后台 popout（desktop）会被翻成主窗的 touch 布局并 reload | 属实（VM 复现：primary touch + 两个同尺寸 popout，后台 popout 得到 `ambiguous→touch`） | 歧义时 `resolveSystemMode` 返回 `ambiguous`、`resolveWant` 返回 `null`（保持当前布局）；`ohsidianOwnWindowId` 返回空；不再跟随主窗/焦点窗 |
| F-04 | P3 | B-02 守卫只判「同尺寸候选 >1」；尺寸门 miss 走 `focusedEntry` 时计数可能为 0，后台窗仍会回显焦点兄弟的 `pushId/seq`（可复活 A-01 翻转与校准串窗） | 属实（VM：1140×724 后台得到焦点窗 id；设备确有尺寸 miss 记录） | 身份信任表：有焦点 / 唯一窗口 / 唯一尺寸匹配且尺寸相符；`ohsidianOwnWindowId` 与 `resolveSystemMode` 共用；门禁覆盖 8 组场景 |
| F-05 | P2 | B-04 500ms 回归窗跨 `location.reload()` 丢失；新页面 `lastWant=null` 启动即 apply；旧门禁只把 500 当参数传入 helper，未测 `returnFlip` | 属实 | 撤销 500ms 回归窗与状态变量；A→B→A 双 reload 作为已知权衡写入 WINDOW-BEHAVIOR §11；门禁改断言其已移除 |
| F-06 | P2 | D-8 声称「最长约 2s」，但 ArkTS 空闲轮询退到 5s，rev244 后最坏仍约 6s | 属实（设备 WMS 日志约 5s 一次） | 新增独立 1s `ui-prefs` watcher（仅可见时；状态/尺寸轮询仍 5s 空闲退避）；文档改为约 2s，并记录 rev244 的 6s 事实 |
| F-07 | P3 | D-6 共享 viewport 报告 + 各窗 seq 从 1 计数：同 seq 碰撞可跨窗学习；歧义匿名报告走 ts 门；dedupe 不比较 id/nonce；`pushSeq` 先自增后写信号，写失败会拒绝到下次成功推送；重启后旧报告 seq 可与新 seq 重合 | 属实（静态 + 设设备代码路径） | 推送信号加每舞台 `nonce`，渲染层回显 `pushId+pushNonce+pushSeq`；ArkTS 要求三元组全匹配，删除 ts 兜底；seq 写成功后提交；dedupe 比较 id/key/nonce |
| F-08 | P3 | `windows[id]` 从不在关闭时删除：设备 1 活窗却有 3 条；同尺寸计数被死条目污染，单活窗失焦时也被判歧义 | 属实（设备取证） | 关闭/舞台销毁删自身条目与 `focusedWindow`；主窗每进程首次 pre-load 清理死条目与旧调试字段（一次性，避免主窗重建误删活 popout） |
| F-09 | P3 | B-05 只修了 WebAbility 的 BOM；renderer `readMode/pollTick/readFonts`、`BackPressBridge`、main-process 仍 BOM 敏感且坏文件会整文件覆写；`ohsidianReadJsonFile` 把「缺失」与「解析失败」都当 undefined，坏文件仍触发 `{}` 覆写 | 属实 | 上述读取统一 strip BOM；helper 对「存在但解析失败」抛错（RMW 调用方中止写入）；`BackPressBridge` 对不可读文件不再覆写 |
| F-10 | P3 | B-06 的清扫每次主窗 pre-load 都跑（可删活 popout 信号）、跳过主窗自己的崩溃残留、不清 `.tmp` | 属实 | 每个窗口 pre-load 删自身信号（覆盖主窗残留）；清扫仅每进程首次且含 `.tmp`；销毁路径保留 |
| F-11 | P3 | B-03 的规格自洽只修了 3 处，仍有多处与 rev244/245 代码矛盾（F9 5s、§3.3/剧本 A/B/G 的 2000ms 合并窗、§8.4 frameStyle 5s、§9.1 R-04 镜像、§12、16→21 项等） | 属实 | 规格/行为表/CHANGELOG/ENGINE-NOTES 全面对齐；D-2「单一写者」限定为主窗路径 |
| F-12 | P3 | `verify-window-machine` 用硬编码 300/2000、只测两个纯函数；B-04 测试空洞；tick/arm/身份均无行为覆盖；`source.indexOf` 断言可命中注释；`verify-asar`/`verify-release` 多为存在性断言 | 属实（评审做 7/9 变异漏过） | 门禁改为读取生产常量、加载 `OH-WINDOW-ID` 真实切片、覆盖 8 组身份/歧义/递归场景与 override 短路；新增 49 checks |
| F-13 | P4 | D-2「装饰写入只剩主入口」过强：SubWindowAdapter / SystemFloatingWindowAdapter / 2in1·PC 标题按钮桥仍在写各自窗口；请求是进程级广播、可重放、apply 失败不重试；请求负载只进日志 | 属实 | 文档限定作用域；请求广播/重放/不重试列为残留（未改行为，避免无真机验证的 2in1 改动） |
| F-14 | P4 | D-5 几何稳定时钟从 arm 后首个 tick 起算，实际最早 arm+400ms 而非文档 300ms；`pushKey` 只写不校验；`ohsidianPrefsMtime`/`ohsidianUserDrawsFrame` 死代码；旧 5s/「external writer」注释 | 属实 | arm 时即记几何时间戳；`pushKey` 保留为未来 bound 校验的资料（D-6 现在靠 nonce/id/seq）；死字段/注释删除或修正 |

### 52.3 处置后的已知残留（如实记录）

1. **A→B→A 双 reload 未根治**：稳定窗 300ms 下 B 若稳定超过 300ms 被应用并 reload，回翻 A
   仍会再 reload；有效缓解需延迟 reload 或局部重排，属未来工程。
2. **共享 viewport 报告**：仍可能让「无身份」窗口暂停校准（安全方向，不会学错）；同尺寸
   窗口的校准学习机会取决于谁最后写报告。
3. **D-2 请求模型**：进程级广播 + 可重放 + apply 失败不重试；请求负载未消费。
4. **其他装饰写入者**：2in1/PC 标题按钮桥与 SubWindow/SystemFloating 适配器未收编进单一入口。
5. **`pushKey` 未消费**：D-6 不证明「上报几何对应本次推送」，只证明「上报看到了本阶段最新
   推送信号」。
6. **真机功能矩阵未做**：本轮只做只读观察；§10 的 18 行矩阵与 B-02/B-04/D-8 的复测待做。
   删除旧 `probe`/`dbg*` 与死 `windows[]` 只在下次冷启动/正常关闭后生效。

### 52.4 门禁与构建（本工作树，rev 246）

| 门禁 | 结果 |
|---|---|
| `verify-window-machine.cjs` | OK (49 checks)（新切片 + 身份/歧义/递归 + 生产常量 + null-want 取消 pending） |
| `verify-safety.cjs` | OK (35 checks) |
| `check-version-drift.cjs` | OK (40 checks：2.3.0 / rev 246 / 3 native libs) |
| `check-docs.cjs` | OK（链接 0 broken） |
| `verify-native-libs.cjs` | OK (3 libraries) |
| `verify-release.cjs` | OK（+2 条已声明 WARN） |
| `verify-asar.cjs` | SYNTAX OK | all markers present（rev 246 已 repatch） |
| hvigor | BUILD SUCCESSFUL（见提交记录） |

（构建与门禁的当次实际输出抄在本轮提交信息与回执中；本文件不复制真机截图/日志。）

## 52.5 评审补修（Round-21b，2026-12-14）

人类在评审后要求「总结审计并修复问题」；lead 交接写权后，本轮只补可静态验证的评审缺口，未改设备状态、未安装新包。

### 52.5.1 评审发现与处置（G 系列）

| # | 级别 | 发现 | 处置 |
|---|---|---|---|
| G1 | P2 | `ohsidianOwnEntryTrusted` 的「本窗有焦点」「唯一条目」捷径只证明解析到的条目被选中，不证明它属于本窗：焦点标记滞后或本窗条目尚未写入/被清时，size 门 miss 可信任兄弟条目（焦点窗翻布局、校准因 id 不匹配暂停） | **未改语义**（无真机验证，按 lead 决策保留）；写入 `WINDOW-BEHAVIOR §7` 残留，列为设备矩阵 #12/#13 验证项 |
| G2 | P2 | trust 表只覆盖 `resolveSystemMode`/`ohsidianOwnWindowId`；`resolveGeometry` 的 size-miss 回退仍经 `focusedEntry`（共享 `systemMode` 作 touch hint）供 insets/decor/keyboard/native 身份使用 | **未改语义**；写入 `WINDOW-BEHAVIOR §7` 残留；待真机混合形态验证后再决定是否加位置匹配或严格信任 |
| G3 | P3 | `syncFromSystem` 对 `resolveWant()===null`（歧义/未知 override）直接 return，未取消已 arm 的 pending flip，旧目标仍会在 300ms 后应用 | **已修**：`if(want===null){ ohsidianFlipSettleCancel(); return curWant; }`；`verify-window-machine` 新增静态断言（49 checks） |
| G4 | P3 | `ohsidianPublishSystemMode` 解析失败回退 `{}` 后重写整个 mode 文件，会丢其它窗口条目与 renderer 字段 | **已修**：损坏文件先尽力移存 `ohsidian-mode.json.corrupt`（再失败用 `.corrupt-<ts>`；都失败则跳过发布），随后用新文件重建；不静默覆盖 |
| G5 | P3 | `ohsidianRecordCaptionCapability` 在 ui-prefs 存在但不可解析时从 `{}` 写回；renderer `ohsidianPublishFrameStyle`/设置写也会在坏 prefs 上覆写 | **已修**：ArkTS 区分缺失/不可读，不可读时仅 warn 并跳过落盘（内存 capability/latch 仍更新）；renderer 新增 `__ohsidianUiPrefsCorrupt`，读失败后所有 `ohsidianWriteUiPrefs` 拒绝写入并只 warn 一次；文件修复/成功读后自动恢复 |
| G6 | P4 | `pandoc-wasm` 读 mode 仍对 BOM 敏感；`ohsidianPublishFonts` 对坏 fonts 文件会重写（派生缓存） | **已修** pandoc BOM；fonts 缓存保持（派生数据，低风险） |
| G7 | P4 | `ohsidianSweepStalePushSignals` 不查 live proxies，restore 顺序下可能删活 popout 信号 | **已修**：清扫前按 `getProxyList()` 构造 live 集（`getWindowId()`=xcomponentId），跳过活窗的 `ohsidian-push-<id>.json(.tmp)` |
| G8 | P4 | 死方法 `ohsidianKeepSystemTitleButtons`（HEAD 已无调用者） | **已删**；tmp 同名债务保留（未改） |
| G9 | P4 | CHANGELOG/规格中「B-02 不再退回主窗共享」「读改写全部中止写入」等表述过于绝对 | **已改**：CHANGELOG/规格/WINDOW-BEHAVIOR 补充焦点无条目边界、`.corrupt` 与 prefs 守卫例外、G1/G2 残留 |

### 52.5.2 最终门禁与构建（本工作树，rev 246）

| 检查 | 结果 |
|---|---|
| `node --check`（touch-mode / pandoc-wasm / main-process / verify-window-machine / verify-release / verify-asar） | 全部通过 |
| `verify-window-machine.cjs` | OK (49 checks) |
| `verify-safety.cjs` | OK (35 checks) |
| `check-version-drift.cjs` | OK (40 checks：2.3.0 / rev 246 / 3 native libs) |
| `check-docs.cjs` | 108 links, 0 broken, 22 files |
| `verify-release.cjs` | OK（+2 条已声明 WARN） |
| `verify-asar.cjs` | OK（FRESH-PROCESS VERIFY: SYNTAX OK | all markers present） |
| `verify-native-libs.cjs` | OK（3 libraries） |
| `update-obsidian.mjs --repatch` | 无 WARNING；asar repatch rev 246（含 Round-21b 改动） |
| hvigor assembleHap | BUILD SUCCESSFUL；signed HAP 269,979,636 B，SHA256 `ED5EEF6416206BED5196A1E00166517C87895B07E61D60831E46CF4DDD8589C1`，2026-12-14 22:09:05（Lead 最终复跑；Round-21b 后再补一处：ui-prefs 损坏时 frameStyle 变更只在写成功后记日志，不每秒刷屏） |
| HAP 内容抽查 | `obsidian.asar` 含 `__ohsidianUiPrefsCorrupt`、`if(want===null){`、`OHSIDIAN_PATCH_REV="246"`；`ets/modules.abc` 含 `preserved as .corrupt`、`ui-prefs unreadable; caption capability not persisted`、`mode file unreadable; preserved as .corrupt and rebuilding` |

证据状态：`STATIC_CONFIRMED` + `UNIT_TESTED`（49 checks）+ `BUILD_VERIFIED`；`DEVICE_VERIFIED` 仍只有 2026-12-14 的只读观察（已安装 rev245，见 §52.1），未安装本轮新 HAP、未做功能矩阵、未做 G1/G2 真机验证；`USER_ACCEPTED` 未做。

### 52.5.3 未做/残留（不变项另见 §52.3）

1. **G1/G2 信任与几何回退**：未改 focus/单条目捷径与 `resolveGeometry` 的消费者回退顺序；需真机 popout/焦点时序（矩阵 #12/#13）后再决定位置匹配或严格信任。
2. **A→B→A 双 reload、共享 viewport 报告暂停校准、D-2 请求广播/重放/不重试、2in1/PC 其他装饰写者、`pushKey` 未消费**：同 §52.3，未变。
3. **Kernel 升级/其他功能**：不在本轮范围。
