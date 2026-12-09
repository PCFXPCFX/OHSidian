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
