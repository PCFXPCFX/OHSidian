# Third-Party Notices（OHSidian）

本文件列出随 OHSidian HAP 分发或在其构建/运行中使用的主要第三方组件及其许可归属。
OHSidian 自身代码以仓库根目录 [LICENSE](LICENSE)（BSD-3-Clause）授权；以下组件不被该许可覆盖。

## 1. 运行时引擎（Electron-OH / CPF-Electron）

| 项 | 内容 |
| --- | --- |
| 发行包 | CPF-Electron/Electron `v40.0.1`（`v40.0.1.20261028.2-release.zip`，sha256 `5268fe3c994ec2ce48a999fd6b5029d9cb0e409b07c0395e2a6072e50cb3e1ac`） |
| 来源 | AtomGit `CPF-Electron/Electron` releases / GitCode 同仓 releases（社区维护的 openharmony-sig/electron 下游发行渠道） |
| 引擎自报 | Electron `v40.0.1-release` · Chromium `144.0.7559.76` · Node `24.11.1`（aarch64/openharmony） |
| 组成 | `libelectron.so`、`libadapter.so`、`libffmpeg.so` 及随包 Chromium 资源（`icudtl.dat`、`*.pak`、`v8_context_snapshot.bin`、`snapshot_blob.bin`、`locales/`、`vulkan/`） |

引擎由多个上游项目组成，按各自许可分发（详见发布包与上游仓库）：

- **Electron**：MIT License（https://github.com/electron/electron）
- **Chromium**：BSD-3-Clause 及组件各自许可（Chromium `LICENSE`；含 V8、ICU、Skia、abseil 等）
- **Node.js**：MIT License（https://github.com/nodejs/node）
- **FFmpeg**（Chromium 自带构建）：LGPL-2.1-or-later（https://ffmpeg.org/legal.html）
- **OpenHarmony/OHOS 适配层**：随 CPF-Electron / openharmony-sig/electron 仓库的许可

> 注意（L0-5 未结项）：CPF-Electron 发布包的**再分发条款原文**尚未取得（仓库/发布包内均未附
> LICENSE/NOTICE）。在正式对外发布包含该引擎的 HAP 前，维护者需向 CPF-Electron 社区确认发布物
> 再分发许可；确认后请把上游 LICENSE/NOTICE 原文补入本文件/发布包。本仓库仅记录事实来源，
> 不对引擎重新授权。

## 2. Obsidian 应用内核

随包的 `obsidian.asar` 由官方 Obsidian 发行产物构建并注入 OHSidian 补丁。
**Obsidian 是专有软件**，版权归 Obsidian.md 及其作者所有；本仓库不改变其许可，
使用与再分发须遵守 Obsidian 的官方条款（https://obsidian.md/license）。OHSidian 仅提供
HarmonyOS 运行外壳与适配补丁。

## 3. 构建/运行依赖

| 组件 | 许可 | 说明 |
| --- | --- | --- |
| `@electron/remote` | MIT | 随 Obsidian 负载；兼容 Obsidian 对 remote 的使用 |
| `pandoc-wasm` / pandoc | GPL-2.0-or-later | 内置 WebAssembly 转换引擎；许可全文见 `web_engine/src/main/resources/resfile/pandoc/LICENSE-GPL-2.0.txt` |
| `browser_wasi_shim` | MIT | pandoc WASI 运行时；许可见 resfile `LICENSE-browser-wasi-shim.txt` |
| `inversify` / `reflect-metadata` | MIT | ArkTS 壳依赖注入 |
| 华为 HarmonyOS SDK / DevEco 工具链 | 华为开发者协议 | 仅构建期使用，不随仓库分发 |

## 4. 更新规则

每次升级 Electron-OH 基座（见 [docs/ELECTRON-UPGRADE-GUIDE.md](docs/ELECTRON-UPGRADE-GUIDE.md)）时：

1. 更新本文件 §1 的发行包版本、zip sha256、引擎三连版本；
2. 若上游随包提供 LICENSE/NOTICE，原样放入 `licenses/engine/` 并在 §1 引用；
3. 在 `docs/CHANGELOG.md` 与 `docs/RELEASE.md` 的发布资产说明中同步记录。
