# Electron-OH 基座升级与 Chromium 跟随指南

> 面向维护者：如何在后续 Electron-OH / CPF-Electron 发版时，把 OHSidian 平滑升级到新的
> Chromium / Electron 内核。Phase 0 的实测依据见 [ELECTRON-UPGRADE-PHASE0](archive/ELECTRON-UPGRADE-PHASE0.md)。

## 1. 当前基座（2026-12-09 起）

| 项 | 当前值 | 来源 |
| --- | --- | --- |
| 运行时 | **Electron-OH v40.0.1**（`electron=electron v40.0.1-release`） | CPF-Electron/Electron release `v40.0.1` |
| 上游归属 | **CPF-Electron** 组织的 **CPF-Electron/Electron**，tag `v40.0.1`（commit `b59ade8e8533e6c6f1b444294256f1004f6436a9`） | [GitCode](https://gitcode.com/CPF-Electron/Electron) / [AtomGit](https://atomgit.com/CPF-Electron/Electron) |
| 上游许可证 | **MIT**；原文随 HAP `resources/resfile/licenses/engine/CPF-Electron-LICENSE.txt`，不得被本项目 BSD-3-Clause 覆盖 | 上游 tag `v40.0.1` 根 `LICENSE` |
| Chromium | **144.0.7559.76** | `libelectron.so` 内字符串 + `process.versions.chrome` |
| Node | **24.11.1** | 同上 |
| 发布包 | `v40.0.1.20261028.2-release.zip`（385,446,137 B，sha256 `5268fe3c…b1ac`） | [AtomGit CPF-Electron](https://atomgit.com/CPF-Electron/Electron)、[GitCode 同仓 releases](https://gitcode.com/CPF-Electron/Electron/releases) |
| 上游源码 | CPF-Electron/Electron、CPF-Chromium/chromium `v144-openharmony` | 按 CPF-Electron README；只读参考，不自行编译 |
| 引擎 so | libelectron 186,990,528 / libadapter 7,807,136 / libffmpeg 2,206,464 | v40 包 `electron/libs/arm64-v8a` |

`ArkTS` 壳来自同一发布包的 `ohos_hap/`（含 NodeHandle 窗口族）；OHSidian 只替换/合并
`electron`、`web_engine`、`AppScope` 与 `resfile/resources/app` 负载。

## 2. 跟踪节奏

1. **订阅发布**：CPF-Electron 组织（AtomGit/GitCode）的 Electron 仓 releases；关注两条线：
   - 37.x 稳定线（Chromium 138 代）；
   - 40.x+ 代际线（当前主线）。
2. **每季度或出现 Chromium 安全公告时**检查是否有新 release；优先跟现行大版本（38→40→…），
   不跨两个以上大版本跳跃，避免一次性吞下过多行为差异。
3. **每次升级开一个 `rebase/electron-oh<version>` 分支**，`main` 保持可发版；升级完成并以真机回归
   通过后再合并，回滚 = 切回上一个 tag/分支。

## 3. 升级标准流程（以 v37→v40 为模板）

1. **下载并离线核验发布包**（两层压缩：zip → `libelectron_1xx.tar.gz`）：
   - 记录 zip 的 `size` + `sha256`；解包 `electron/libs/arm64-v8a/*.so` 实测体积与 sha256；
   - 用脚本读 `libelectron.so` 内的 `Chrome/<version>`、`Electron v<version>`、`node.js/v<version>`
     三连，和 release notes 对齐（注意包 tag 与引擎自报版本可能差一位，属上游打包惯例）。
2. **替换引擎件**：整组替换 `electron/libs/arm64-v8a/`（libelectron/libadapter/libffmpeg 以及该包
   实际携带的 `libc++_shared` 等）。**铁律**：`libadapter.so` 与 `web_engine` HAR 必须同代；
   严禁只换 so 留旧 HAR，也不得从其它 Chromium 构建拆换 `libffmpeg.so`。
3. **替换 Chromium 资源族**：`icudtl.dat`、`resources.pak`、`chrome_100/200_percent.pak`、
   `v8_context_snapshot.bin`、`snapshot_blob.bin`、`locales/`、`vulkan/`（以发布包为准），
   保留 OHSidian 资产：`resfile/resources/app`（Obsidian 负载）、`pandoc/`、`style_font_config.json`。
4. **ArkTS 壳三方合并**：以新包 `ohos_hap/web_engine` 为 theirs，OHSidian 定制为 ours，
   上一代壳为 base。逐文件 diff（Phase 0 实测 v40：98 文件 / 13.8k 行差异），重点关注：
   - 窗口族：`WebWindow`/`WebSubWindow`/`WebWindowNode`/`WebWindowEmbedded`、NodeHandle 挂接点、
     `AppWindowAdapter`/`SubWindowAdapter`/`SystemFloatingWindowAdapter`；
   - `WebAbility`/`WebBaseAbility`（生命周期、深链、窗口事件）；
   - `EngineFlags`/命令行参数（新版改为 ETS 侧统一管理）、`@electron/remote` 调用面；
   - 新增模块（如 `account_quick_login` HAR）与 `build-profile.example.json5` 的模块清单。
5. **重放渲染补丁**：`touch-mode.js`/`main-process.js`/`ohsidian-ink.js`/`pandoc-wasm.js` 四件套，
   逐段复核（触摸 slop、笔输入、弹窗接管、输入法、视频覆盖层开关、日志桥）。补丁 rev 与
   `verify-asar.cjs` 的断言必须同步更新。
6. **构建门禁**：
   - DevEco SDK 26 下 `compileSdkVersion` 不可显式降级；若上游 ArkTS 代码过老，`buildMode=debug`
     会因 `arkts-no-classes-as-obj` 等规则报错，**默认 release 构建**可过——这是工具链约束，
     合并时逐步修正或加 lint 豁免。
   - `build-profile.example.json5` 的 modules 必须与壳一致；`account_quick_login/build-profile.json5`
     被 .gitignore 忽略，需要 `!` 例外 + `git add -f`（本仓已处理）。
   - 本机 debug 签名 profile 绑定 `com.mikannqaq.obsidian` + 设备 UDID，且只授予固定 ACL；
     壳请求的受限权限安装时会报 `9568289`，冒烟时按需裁掉，正式发版走 CI/AGC 签名与 ACL 申请。
7. **真机回归**（见 `docs/ELECTRON-UPGRADE-PHASE0.md` §11 矩阵）：视频硬解、深链、多窗口、
   触控/笔、输入法、弹窗控件、插件加载、pandoc 导出、性能/稳定性。
8. **收口**：更新 `AppScope/app.json5` 版本（major*1e6+minor*1e4+patch）、CHANGELOG/RELEASE/
   STYLUS；更新 `THIRD-PARTY-NOTICES.md` 的引擎版本、CPF-Electron 组织/仓库、tag/commit 与
   许可证，从新 tag 根 `LICENSE` 更新随包原文和 `scripts/native-libs-manifest.json` 的上游字段；
   重跑 `verify-engine-license.cjs`，打 tag 前跑完整门禁与 HAP 真机安装。

## 4. 需要长期盯住的兼容点

| 风险 | 症状 | 规避 |
| --- | --- | --- |
| so/HAR 错配 | 启动即崩 / JSBind 未注册 | 整包同代替换；冒烟先跑最小负载 |
| ArkTS 规则收紧 | debug 编译 `arkts-no-classes-as-obj` 等 | 默认 release 构建；逐步修源码 |
| 权限 ACL | 安装 `9568289` | 冒烟裁剪；发布用带 ACL 的 profile |
| remote 默认禁用 | Obsidian 主/渲染进程报错 | 打 asar/main 补丁或显式启用 |
| 窗口架构 NodeHandle | 旧窗口 hack 失效/叠加 | 见 §11 清单，逐项真机验证后清理 |
| 媒体栈 | 硬解配置/呈现回归 | 用 `.cache/webcodecs-test` 样例 + hilog `HCODEC/VCODEC` 回归 |

## 5. 相关文档

- Phase 0 实测与目标选线：[ELECTRON-UPGRADE-PHASE0](archive/ELECTRON-UPGRADE-PHASE0.md)
- 窗口状态机与历史修正：[window-state-machine](WINDOW-BEHAVIOR.md)
- HEVC 硬解定谳（旧基座根因）：[HEVC-HARDWARE-DECODE-ANALYSIS](archive/HEVC-HARDWARE-DECODE-ANALYSIS.md)
- 第三方组件、引擎来源与许可证：[THIRD-PARTY-NOTICES](../THIRD-PARTY-NOTICES.md)
