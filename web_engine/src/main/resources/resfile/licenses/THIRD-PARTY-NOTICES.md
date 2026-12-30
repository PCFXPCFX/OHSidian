# Third-Party Notices（OHSidian）

本文件列出随 OHSidian HAP 分发或在其构建/运行中使用的主要第三方组件及其许可归属。
OHSidian 自身代码以仓库根目录 [LICENSE](LICENSE)（BSD-3-Clause）授权；以下组件不被该许可覆盖。

## 1. 运行时引擎（Electron-OH / CPF-Electron）

| 项 | 内容 |
| --- | --- |
| 上游组织 | **CPF-Electron**（Electron 鸿蒙化适配项目） |
| 上游仓库 | **CPF-Electron/Electron**：[GitCode](https://gitcode.com/CPF-Electron/Electron) · [AtomGit](https://atomgit.com/CPF-Electron/Electron) |
| 使用基线 | release tag `v40.0.1`，commit `b59ade8e8533e6c6f1b444294256f1004f6436a9`；`v40.0.1.20261028.2-release.zip`（sha256 `5268fe3c994ec2ce48a999fd6b5029d9cb0e409b07c0395e2a6072e50cb3e1ac`） |
| 上游许可证 | **MIT**（tag `v40.0.1` 根 `LICENSE`；版权行为 `Copyright (c) Electron contributors`、`Copyright (c) 2013-2020 GitHub Inc.`） |
| 随包许可 | `resources/resfile/licenses/engine/CPF-Electron-LICENSE.txt`（上游原文，sha256 `5154e165bd6c2cc0cfbcd8916498c7abab0497923bafcd5cb07673fe8480087d`）；同目录 `CPF-Electron-NOTICE.txt` 记录来源 |
| 引擎自报 | Electron `v40.0.1-release` · Chromium `144.0.7559.76` · Node `24.11.1`（aarch64/openharmony） |
| 组成 | `libelectron.so`、`libadapter.so`、`libffmpeg.so` 及随包 Chromium 资源（`icudtl.dat`、`*.pak`、`v8_context_snapshot.bin`、`snapshot_blob.bin`、`locales/`、`vulkan/`） |

引擎由多个上游项目组成，按各自许可分发（详见发布包与上游仓库）：

- **Electron**：MIT License（https://github.com/electron/electron）
- **Chromium**：BSD-3-Clause 及组件各自许可（Chromium `LICENSE`；含 V8、ICU、Skia、abseil 等）
- **Node.js**：MIT License（https://github.com/nodejs/node）
- **FFmpeg**（Chromium 自带构建）：LGPL-2.1-or-later（https://ffmpeg.org/legal.html）
- **CPF-Electron OpenHarmony 适配层**：CPF-Electron/Electron 仓库根 `LICENSE` 为 MIT；上游 README 指向的 Chromium 144 源码为 CPF-Chromium/chromium `v144-openharmony`

CPF-Electron/Electron `v40.0.1` tag 根目录的 `LICENSE` 为 MIT；本仓于 2026-12-31 从该 tag
取得原文并随 HAP 分发（`resources/resfile/licenses/engine/CPF-Electron-LICENSE.txt`），
同时随包提供本声明和项目 LICENSE。此前 L0-5“再分发条款原文尚未取得”的缺口据此关闭。
该 MIT 只覆盖 CPF-Electron 项目自身的代码，不重新授权 Chromium、Node.js、FFmpeg 等上游组件；
这些组件仍按各自许可分发。OHSidian 自己的 BSD-3-Clause 也不覆盖引擎二进制。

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

每次升级 Electron-OH 基座（见仓库 `docs/ELECTRON-UPGRADE-GUIDE.md`）时：

1. 更新本文件 §1 的上游 tag/commit、发行包版本、zip sha256、引擎三连版本；
2. 从新 tag 根 `LICENSE` 重新取得原文，更新
   `web_engine/src/main/resources/resfile/licenses/engine/CPF-Electron-LICENSE.txt` 和
   `CPF-Electron-NOTICE.txt`，同步 `scripts/native-libs-manifest.json` 的上游字段与
   `verify-engine-license.cjs` 的 SHA-256；
3. 同步随包的 `resources/resfile/licenses/THIRD-PARTY-NOTICES.md` 与
   `resources/resfile/licenses/OHSidian-LICENSE.txt`（由 `verify-engine-license.cjs` 断言逐字节一致）；
4. 在 `docs/CHANGELOG.md` 与 `docs/RELEASE.md` 的发布资产说明中同步记录，并运行
   `node scripts/verify-engine-license.cjs`。
