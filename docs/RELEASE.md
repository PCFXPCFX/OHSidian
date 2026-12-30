# 发布流程：构建、门禁、签名与 Release

> 适用版本：**v2.5.0（正式版，待发布）**。发布前按第 1 节逐项打勾；构建细节与
> CI 实现见第 2–5 节。安装包体积分析已归档到 [archive/HAP-SIZE](archive/HAP-SIZE.md)。
>
> 预发布（RC）流程见 [PRE-RELEASE](pre-release/README.md)。

## 1. 发布前检查清单

按顺序执行，任何一项失败都不要打 tag。

### 1.1 版本与文档

- [ ] `AppScope/app.json5`：`versionName` 与本次 tag 一致，`versionCode` 单调递增
      并按 [PRE-RELEASE](pre-release/README.md) 的规则取值（RC 用 `base+N`，正式版用
      `base+99`）；tag 构建会校验提交值，不一致直接失败。新规则只适用于新 tag，
      历史已发布 tag 不重打、不按新规则补发。
- [ ] `README.md` / `README_EN.md` 的版本号、系统要求、构建命令与当前实现一致。
- [ ] `node scripts/check-docs.cjs` 通过（相对链接无失效）。
- [ ] `node scripts/check-version-drift.cjs` 通过：`app.json5` 版本 / 补丁 rev /
      `verify-asar` 断言 / `scripts/native-libs-manifest.json` / 本文件与
      [ENGINE-NOTES](ENGINE-NOTES.md) 的引擎基座必须一致（2026-12-13 审计 §3.3：
      引擎升到 v40 后门禁与文档仍写旧五库基座，导致发布门禁在正确工作树上失败）。
- [ ] `node scripts/check-permissions-drift.cjs` 通过：`electron` / `web_engine` 的
      `requestPermissions` 按模块对照 `scripts/permissions-baseline.json`，不含
      `definePermissions`；有意增删权限须在同一提交改基线并写一行原因。
- [ ] `node scripts/verify-engine-license.cjs` 通过：引擎归属写明 **CPF-Electron /
      CPF-Electron/Electron**，`v40.0.1` tag 的 MIT 原文逐字节一致并随
      `resources/resfile/licenses/` 打包；项目 LICENSE、第三方声明和随包副本一致。
- [ ] `node scripts/verify-safety.cjs` 通过：文件安全行为门禁（回收站符号链接越界、
      迁移保存屏障、迁移失败清理、同步异常传播）。它跑的是 `touch-mode.js` 里
      `OH-SAFETY` 标记块的**同一份字节**，不是另写一套逻辑。
- [ ] `node scripts/verify-window-machine.cjs` 通过：窗口决策与身份门禁（布局模式 override 表 +
      布局翻转稳定触发 / 2000ms 上限 + 同尺寸/尺寸 miss 身份信任表与递归边界），跑的是
      `OH-WINDOW` 与 `OH-WINDOW-ID` 标记块的同一份字节（规格 v2.0 M1/D-5/D-6）。
- [ ] `node scripts/verify-window-shape-machine.cjs` 通过：直接加载生产 `WindowShapeMachine.ets`，
      覆盖 SPLIT→FULL_SCREEN 回到 `TOUCH_FULL`、自愈重臂、PC 模式关闭驱逐、2in1 与自由多窗对照。
- [ ] 门禁结论必须抄当次实际输出（`verify-*` / `check-*` 的末行与失败项），
      不要凭印象写"全绿"——2026-11-22 审计发现 28 个提交都声称 check-docs 全绿，
      实际存在 1 条存量断链，已在本轮修掉并把这条写进模板。
- [ ] 内置 Pandoc 的三份许可证与源码声明随包：`node scripts/build-pandoc-wasm.mjs --check`
      输出 `licenses present`，`node scripts/verify-pandoc-wasm.cjs` 的许可断言（GPL 全文 /
      shim MIT / 声明含 sha256 / 项目 LICENSE 已登记）全过。
- [ ] 内核 pin 与锚点：`resfile/resources/app/package.json` version = `1.16.2`
       （`scripts/obsidian-artifacts.json` 有该条目），`--repatch` 日志 **无 `WARNING:`**，
      `verify-asar` 的 nativeTheme / `QM="28.2.3"` / `if(to<21)` 断言通过。
- [ ] 引擎原生库不是 LFS 指针：`node scripts/verify-native-libs.cjs` 输出
      `NATIVE-LIBS VERIFY: OK`（当前基座 3 只 `.so` 的 ELF 魔数 / 尺寸 / sha256，
      清单来自 `scripts/native-libs-manifest.json`；换引擎时 manifest、ENGINE-NOTES、
      本文件三处同提交更新）。
- [ ] HAP 原生库压缩未被误删：`hvigor/hvigor-config.json5` 必须保留
      `"ohos.pack.compressLevel": "standard"`；`verify-release` 会断言。丢失后 `.so`
      会以 STORED 打包，包体积可翻倍（见 [HAP-SIZE](archive/HAP-SIZE.md)）。
- [ ] Issue #2 改动需真机回归（清单见 [IME-BRIDGE](IME-BRIDGE.md) §4）；未过真机前，
      发布说明只能写"缓解"，不得写"修复"。
- [ ] Issue #3 改动需真机回归：普通平板模式窗口菜单是否出现分屏、手势/兼容模式进入分屏、
      退出分屏后形状是否回到 `TOUCH_FULL`、分屏内最大化状态读数、PC 模式/自由多窗/2in1
      对照；未过真机前不得写“已修复”。
- [ ] 手机不在支持范围：`deviceTypes` 的 `phone` 仅用于普通平板的系统多窗口资格，手机
      UI/触摸与引擎适配未完成；README、Release 与 CHANGELOG 不得宣称支持手机。
- [ ] [CHANGELOG](CHANGELOG.md) 已写本次发布内容；[STYLUS](STYLUS.md) 的 `ink rev`
      与 `scripts/patches/ohsidian-ink.js` 一致。
- [ ] `git status` 干净，没有把 `artifacts/`、`config.local.json`、`scripts/patches/ohsidian-probe.js`
      提交进去。

### 1.2 门禁

```powershell
# 文档链接 / 版本-补丁rev-原生库清单三方一致（不读设备）
node scripts/check-docs.cjs
node scripts/check-version-drift.cjs

# 各模块请求权限集合必须与基线一致（权限被上游模板裁掉时红灯）
node scripts/check-permissions-drift.cjs

# CPF-Electron/Electron 上游许可、随包许可文件与声明一致性
node scripts/verify-engine-license.cjs

# workflow 的 shell run 正文不得内联 GitHub 表达式（CI-01/02 注入门禁）
node scripts/verify-workflows.cjs

# 引擎原生库（LFS 指针防混入；清单 scripts/native-libs-manifest.json）
node scripts/verify-native-libs.cjs

# 文件安全行为门禁（回收站符号链接 / 迁移保存屏障与失败清理）
node scripts/verify-safety.cjs

# 窗口决策/身份门禁（override 表 / 翻转稳定触发 / 身份信任与递归边界，规格 v2.0）
node scripts/verify-window-machine.cjs

# 窗口形状机行为门禁（Issue #3：分屏退出回归 / 自愈重臂 / 非触摸形态对照）
node scripts/verify-window-shape-machine.cjs

# 渲染层 mode 文件拆分 / 写者隔离（WIN-02）
node scripts/verify-mode-file.cjs

# release asar 必须干净
node scripts/verify-release.cjs
node scripts/verify-asar.cjs

# asar 内容指纹（归档用：app.js / main.js sha256，跨工具链稳定）
node scripts/asar-fingerprint.cjs

# 手写回归（需要设备 + 笔；只跑断言，不录屏）
node scripts/stylus-eval/run.mjs --mode gate
```

`asar-fingerprint` 的 `app.js` / `main.js` sha256 是发版归档值；`obsidian.asar` 整体哈希仅作辅助
（asar 头部 integrity 表随 `@electron/asar` 版本变化，两个合规环境重建可差数 KB，内容不变）。

手写改动（`ohsidian-ink.js`、Pen Kit、PDF 写回）必须跑 gate；文件删除/回收站/仓库迁移
改动必须跑 `verify-safety`；窗口模式/边框/状态栏改动必须同时跑 `verify-window-machine`
并对照 [WINDOW-STATE-MACHINE-v2](WINDOW-STATE-MACHINE-v2.md) §10 矩阵做真机回归；
改发布 workflow 必须跑 `verify-workflows`；改 mode 文件读写必须跑 `verify-mode-file`；
纯文档改动可只跑 `check-docs` + `check-version-drift`。
需要宣传素材时用 `--mode capture`，详见 [STYLUS](STYLUS.md) 第 9 节。

### 1.3 本地构建与真机冒烟

```powershell
hvigorw assembleHap --mode module -p product=default -p buildMode=debug --no-daemon
```

安装 `electron/build/default/outputs/default/electron-default-signed.hap`，确认：

- [ ] 冷启动进入上次仓库，窗口铺满（平板触摸形态）；**不得出现「加载 Obsidian 时发生错误」**
      （`verify-asar` 的 PluginManager 工厂门禁已覆盖"压缩类被补丁截断"这类回归）；
- [ ] 设置 → 手写笔可打开，笔能出墨，关闭后 PDF 叠层为 0；
- [ ] 打开 PDF 写一笔，离开后注释位置正确（不整体左下偏移）；
- [ ] 关于页显示与 `AppScope/app.json5` 一致的版本、内核 `1.16.2`；弹窗/深浅色跟随/PDF 打开/删除文案/换仓/字体列表冒烟正常。
- [ ] 微信输入法：前缀 + 手写候选 + 退格一次，正文不被吞（清单见 [IME-BRIDGE](IME-BRIDGE.md) §4）。
- [ ] 出货 HAP 归档：记录构建提交（须含 `ink rev 64`、touch rev 251）、HAP sha256、`asar-fingerprint` 的
      app.js / main.js 内容指纹，写入 Release 说明；tag 指向该构建提交，避免"tag ≠ 实际出货"。

本地 HAP 只用于冒烟；对外发布包由 CI 以 tag 重新构建。

### 1.4 agent 包不会混入发布

agent 探针只通过 `node scripts/build-agent.mjs` 临时注入，产物在
`artifacts/agent/OHSidian-agent-<版本>-<时间>.hap`，脚本结束会恢复 release asar。
不要用 agent 包打 tag，也不要把 agent HAP 上传到 Release。

## 2. CI 如何工作

`.github/workflows/build-release.yml` 在**推送 `v*` 标签**或**手动触发**时运行：

1. 单个构建作业 Checkout（含 LFS：`libelectron.so` 等大文件），并运行文档 / 版本 /
   安全 / 窗口 / 原生库门禁；
2. `build-pandoc-wasm.mjs` 下载官方 pandoc-wasm（pinned + sha256），生成
   `resources/resfile/pandoc/`（`pandoc.wasm.gz` ≈ 15.5 MB + 打包后的 service）；
3. `verify-pandoc-wasm.cjs` 行为门禁（markdown→html/docx、Lua filter、PDF 拒绝）；
4. `update-obsidian.mjs --repatch` 下载、校验并注入补丁；`verify-asar.cjs` 与
   `verify-release.cjs` 校验补丁；
5. 下载并校验官方 **HarmonyOS command-line-tools**（含 hvigor、ohpm、SDK）一次，
   两个图标变体在同一作业内复用，不再重复下载/解压工具链；
6. 从 `build-profile.example.json5` 生成 CI 专用 `build-profile.json5`：
   **compatible `6.0.2(22)` / target `6.1.1(24)`**（与真机验证组合一致），按需签名并安装
   ohpm 依赖；
7. `scripts/ci/release-version.cjs` 解析并校验 tag 版本（tag 必须与 `app.json5` 一致）；
8. 在同一作业内依次构建 `ohsidian` / `obsidian` 两种桌面图标变体（每种各出 signed/unsigned
   HAP），并校验 HAP 内 `startIcon` 与图标源文件一致；
9. 合并两种图标的产物（HAP、`SHA256SUMS.txt`、`MD5SUMS.txt` 与图标预览）上传为 workflow
    artifact；
10. tag 推送时并行调用 `build-local-app.yml` 生成 Developer ID 本地安装 APP；`release` job
    同时依赖 HAP 与 APP 构建，任一失败都不会创建 Release；
11. `release` job 合并 HAP/APP 产物，把每个 `.app` 打成独立 `.app.zip`，统一生成校验
    文件并创建 GitHub Release（RC tag 为 pre-release）；手动触发时保留 HAP workflow
    artifact，APP 由手动运行 `build-local-app` 验证。

HAP 作业内工具链只下载并解压一次，两种图标顺序构建；APP 作业由 `build-local-app.yml`
使用自己的 `LOCAL_HARMONYOS_*` 变量独立构建。

### 2.1 必须配置一次的变量

在仓库 **Settings → Secrets and variables → Actions → Variables** 新建：

| 变量 | 作用 |
|---|---|
| `HARMONYOS_CLI_URL` | **Linux x64** Command Line Tools 的下载直链（`.tar.gz` / `.tgz` / `.zip`）；必须为 HTTPS 且主机为华为/dbank 域名 |
| `HARMONYOS_CLI_SHA256` | **必填**：该压缩包的 64 位十六进制 SHA-256；缺失或格式错误时在解压前失败 |

获取直链：<https://developer.huawei.com/consumer/cn/download/command-line-tools-for-hmos>
→ 选 **Linux X64** → 复制下载链接。华为 CDN 直链有时效，403/404 时回下载页换新链接。
若官网需要登录，可用社区镜像
<https://huggingface.co/csukuangfj/harmonyos-commandline-tools> 的对应 linux 包。

不配置 `HARMONYOS_CLI_URL`、或缺少/写错 `HARMONYOS_CLI_SHA256` 时构建作业直接失败；
没有未验证回退。`workflow_dispatch` 输入和 tag 都经 env 传入并校验，不允许直接拼接进 shell。

### 2.2 SDK 版本不要改错

`compatibleSdkVersion` 是 HAP 能安装的**最低**系统版本，必须 ≤ 23：

- API 22 = `6.0.2(22)`（本项目默认，也是闭源中间层验证过的版本）
- API 23 = `6.1.0(23)`
- API 24 = `6.1.1(24)`

`targetSdkVersion` 只声明行为语义，可以保留 24。工作流输入与 `gen-build-profile.js`
的默认值都是 22；如果手动改成 24，HAP 将无法安装到 HarmonyOS 6.0.2 设备上。

### 2.3 本地安装 APP 所需配置

tag 发布时 `build-release.yml` 会调用 `build-local-app.yml` 生成 Developer ID 本地安装
`.app`，因此还必须配置：

- Variables：`LOCAL_HARMONYOS_CLI_URL`、`LOCAL_HARMONYOS_CLI_SHA256`（Linux x64
  Command Line Tools 26.0.1 的下载直链和 SHA-256）；
- Secrets：`LOCAL_SIGN_STORE_P12`、`LOCAL_SIGN_CERT_CER`、`LOCAL_SIGN_PROFILE_P7B`、
  `LOCAL_SIGN_KEY_ALIAS`、`LOCAL_SIGN_STORE_PASSWORD`、`LOCAL_SIGN_KEY_PASSWORD`。

这组 `LOCAL_SIGN_*` 是 Developer ID 证书 / Profile 与对应口令，和 HAP 使用的
`SIGN_*` 分开。APP 构建失败会阻塞 Release；`LOCAL_APP_ENABLED` 已不再使用，tag 发布
不需要再单独打开开关。

GitHub Release 无法直接接受 `.app` 后缀，因此每个 `.app` 单独打成一个 `.app.zip`
（每个 zip 只含一个 `.app`）；`mirror-release` 镜像到 OSCA 时解压回 `.app`，并按
HAP + `.app` 重新生成 OSCA 目录内的校验文件。

## 3. 签名（决定别人能不能直接安装）

HarmonyOS NEXT 之后的 HAP **必须签名才能安装**，签名证书与开发者账号绑定。

| 方案 | 配置 | 适用 |
|---|---|---|
| A. CI 内置签名（推荐） | 配置 6 个 Secrets | Release 里的 HAP 开箱即装 |
| B. 用户自行签名 | 无需配置 | 用户用图形化工具或 DevEco Studio 签名后安装 |
| C. 用户自己编译 | 无需配置 | 开发者/贡献者 |

**方案 B 的图形化工具**（Release 页附同样说明）：

- [HoKit](https://github.com/yabi-zzh/HoKit)
- [小白调试助手](https://github.com/likuai2010/auto-installer)（原 Auto-Installer）

**方案 A 需要的 Secrets**（Base64 用 `base64 -w0 文件` 生成）：

| Secret | 内容 |
|---|---|
| `SIGN_STORE_P12` | 签名密钥库 `.p12`（Base64） |
| `SIGN_CERT_CER` | 证书 `.cer`（Base64） |
| `SIGN_PROFILE_P7B` | Profile `.p7b`（Base64） |
| `SIGN_KEY_ALIAS` | 密钥别名 |
| `SIGN_STORE_PASSWORD` | 密钥库密码 |
| `SIGN_KEY_PASSWORD` | 密钥密码 |

证书与 Profile 来源：登录 [AGC](https://developer.huawei.com/consumer/console/) → 证书 /
APP ID / Profile，生成 release 证书与 release Profile（关联包名
`com.mikannqaq.obsidian`）。未配置 Secrets 时 CI 产出 **unsigned HAP** 并在日志说明；
此时需要引导用户走方案 B/C。

本地安装 APP 使用另一套 `LOCAL_SIGN_*` Secrets：Hvigor 生成未签名 HAP，SDK
`hap-sign-tool` 在 CI 内用 Developer ID 证书/Profile 签名，再用 SDK 打包工具生成
`.app` 容器，最后用同一 Developer ID 证书/Profile 对 `.app` 容器本身签名
（`hap-sign-tool sign-app -inForm zip`）；系统同时验证容器签名和包内 HAP 签名。

HAP 与 APP 的受限权限差异（2026-12-30）：`web_engine` 清单为 HAP 构建声明
`ohos.permission.KEEP_BACKGROUND_RUNNING_SYSTEM`（平板 taskKeeping 的受限 ACL
请求），unsigned HAP 用于该权限的安装试验。本地安装 APP 流水线在一次性工作区中
移除它和 `SYSTEM_FLOAT_WINDOW`（见 `scripts/ci/prepare-local-install.js`），因为
Developer ID Profile 不含这些 ACL。**manifest 声明不是 ACL 授予**；安装结果待
真机验证。若配置 `SIGNING_*`，signed HAP 也会继承该请求，ACL 获批前不要将其作为
可安装产物，试验只用 unsigned HAP。

内层 HAP 的 `-compatibleVersion` 必须传 **API 级别**（`6.0.2(22)` → `22`），不能传
HarmonyOS 大版本 `6`；< 8 会让 `hap-sign-tool` 写出旧版 V2 签名块，设备端只认 V3，
表现为能安装但无法启动/白屏。CI 对每个签名后的 HAP 运行 `verify-app` 并断言
`version: 3`，同时校验 `.app` 容器也是 V3。

## 4. 校验哈希

GitHub Release 附件的 `SHA256SUMS.txt` / `MD5SUMS.txt` 覆盖 HAP 与 `.app.zip`。
`.app` 扩展名被 GitHub 拒绝，所以每个本地安装 APP 单独打成一个 `.app.zip`；
OSCA 镜像目录中则是解压后的 `.app`，校验文件按 OSCA 目录内实际文件单独生成。

产物命名：

```text
OHSidian-v<版本>-<图标>-icon-<signed|unsigned>.hap
OHSidian-v<版本>-<图标>-icon-local-install.app.zip   # zip 内是单个 .app
# 例：OHSidian-v2.5.0-obsidian-icon-unsigned.hap
# 例：OHSidian-v2.5.0-obsidian-icon-local-install.app.zip
```

图标段 `ohsidian` / `obsidian` 对应两种桌面图标变体。校验：

```bash
# Linux / macOS
sha256sum -c SHA256SUMS.txt
md5sum -c MD5SUMS.txt
```

```powershell
# Windows PowerShell
Get-FileHash .\OHSidian-v2.5.0-*-icon-unsigned.hap -Algorithm SHA256
Get-FileHash .\OHSidian-v2.5.0-*-icon-unsigned.hap -Algorithm MD5
Get-FileHash .\OHSidian-v2.5.0-*-icon-local-install.app.zip -Algorithm SHA256
```

## 5. 发布操作顺序

1. 完成第 1 节清单，提交并推送目标分支；
2. 确认 `build-release` 的 `workflow_dispatch` 能跑通（不创建 Release，只产 artifact）；
3. 打 tag 并推送：

   ```bash
   git tag -a v2.5.0 -m "OHSidian 2.5.0（正式版）"
   git push origin v2.5.0
   ```

   **tag 决定版本**：CI 解析 tag 并校验 `app.json5` 的 `versionName`/`versionCode` 与规则
   一致，不一致直接失败；无 tag 手动构建使用 `app.json5` 的值。
4. Actions 构建完成后检查 Release 附件：两个图标各一个 HAP、两个本地安装
   `.app.zip`（每个内含一个 `.app`）、两个哈希文件 + 图标预览；HAP 与 APP 必须在同一个
   Release；OSCA 镜像目录内提供解压后的 `.app`；
5. 下载其中一个 HAP，核对 `SHA256SUMS.txt`，安装并做一次冷启动冒烟；
6. Release 正文：正式版由 `scripts/ci/release-notes-template.md` 渲染，RC 使用更短的
   `scripts/ci/release-notes-rc-template.md`；`{{HAP_TABLE}}` / `{{APP_TABLE}}` /
   `{{VERSION}}` / `{{TAG}}` / `{{COMMIT}}` 与预发布风险块自动填充。预发布风险块保持
   简洁，说明当前引擎基座的未知风险，并附 GitHub Issues 与 QQ 反馈入口；单次发布的已知
   问题可在页面上手动补充。

## 6. 常见问题

- **CI 报 403/404 下载 command-line-tools**：直链过期，更新 `HARMONYOS_CLI_URL`。
- **HAP 装到 6.0.2 设备提示版本不兼容**：检查 CI 日志里的 `compatibleSdkVersion` 是否
  被改成了 24；应为 `6.0.2(22)`，HAP `minAPIVersion=60002022`。
- **Release 里 HAP 是 unsigned**：未配置签名 Secrets，属预期；按第 3 节方案 B 引导用户。
- **手写 gate 失败**：先确认设备装的是 agent 包（`--mode doctor` 看 `boot.rev`），
  再检查对应场景的探针；不要在 gate 未过时发版。
- **构建成功但启动闪退**：确认 `buildMode` 为 `release` 时 ArkGuard 仍关闭；本仓库
  已在构建配置中关闭混淆，若手动改动过请恢复。
- **插件加载失败 / 插件没有设置页**：先让用户跑 设置 →「诊断」→「插件诊断」→ 运行，整份报告可一键复制。
  报告里：`插件清单` 用 `BAD`/`!` 定位可疑插件，
  `插件错误` 给出带 `plugin:<id>:行:列` 的错误栈（含上次会话，持久化在
  `<Documents|userData>/OHSidian/plugin-errors.json`），`渲染层日志` 优先列 error/插件行。
  有「加载失败」弹窗 = 文件可能被截断（`BAD`，卸载后换网络重装）；无弹窗、只是设置页缺失 =
  `secretStorage` 吞错型（看 `secretStorage` 行，`WARN … false（明文模式）` 属正常）。完整
  排查链路见 `docs/PLATFORM-ADAPTATION.md` §六。
- **插件用 pandoc 导出失败**：本版内置 pandoc 3.10（WebAssembly，+≈16 MB），插件用
  `execFile`/`spawn` 调 pandoc 会被自动接管，`--version`/md→docx/html/epub/pptx/odt/Lua filter
  /reference-doc 均可用，**PC 与平板一致，无需弱沙箱或外部二进制**。不支持：PDF 输出（需
  LaTeX/Typst，请改用内置 PDF 导出）、远程 URL 资源（不联网）、可执行 filter（仅 Lua）。
  诊断：设置 →「诊断」→「Pandoc」→ 运行（卡片内含环境路径输入与内置自检）。
  构建侧：`npm ci --prefix scripts && node scripts/build-pandoc-wasm.mjs`（未执行时内置 pandoc
  显示"不可用"，但不会影响其它功能）。
- **需要渲染层日志**：error 级默认就落盘（`<Documents|userData>/OHSidian/console.log`，
  512 KB 轮转）；要 log/info 全量，用 设置 →「常规」→「运行日志捕获」→ 切换 切到「全量」
  并重启（重启生效）。「通用诊断」报告自带
  console.log 尾部，一份报告即可作为支持附件（**只列本会话**，更早启动的记录已折叠；要清零用设置「诊断」组的
  「清空渲染层日志」）。

## 7. 国内镜像（OSCA 联盟云，可选）

Release 发布后，`build-release` 的 `mirror` 作业会调用 `.github/workflows/mirror-release.yml`，
把 HAP、解压后的 `.app` 与校验文件上传到 OSCA 联盟云；图标预览图不上传。GitHub Release
附件是 `.app.zip`，镜像作业负责解压成 `.app` 并把 OSCA 目录的校验文件改为覆盖 HAP + `.app`。
正式版在 Release 正文**末尾**插入「⚡ 国内加速下载」提示块（只放带 `target="_blank"` 的
OSCA 分享页链接，不放直链）；预发布（RC）只上传保存，不在正文插入任何 OSCA 链接。未配置
或不可用时不阻断发布。

### 7.1 OSCA 网关参数（已内置默认值）

| 参数 | 默认 / 说明 |
| --- | --- |
| S3 Endpoint | `https://fgws3-ocloud.ihep.ac.cn`（OSCA 文件网关；必须路径模式） |
| Region | `us-east-1` |
| Bucket | `20927-ohsidian` |
| 对象路径 | `releases/<tag>/<文件名>`（桶内完整路径 `20927-ohsidian/releases/<tag>/`） |
| 分享页路径 | 分享建在 `releases` 目录时，分享页内直接看到 `vX.Y.Z/` |

### 7.2 仓库需要配置什么（Settings → Secrets and variables → Actions）

**Secrets（加密；凭据只放这里）**

| 名称 | 必填 | 说明 |
| --- | --- | --- |
| `OSCA_ACCESS_KEY_ID` | 是 | OSCA 控制台「密钥管理」的 AccessKeyId |
| `OSCA_SECRET_ACCESS_KEY` | 是 | 对应 SecretKey |
| `OSCA_WEBDAV_USER` | 否 | WebDAV 用户名；缺省用 AccessKeyId |
| `OSCA_WEBDAV_PASSWORD` | 否 | WebDAV 密码；缺省用 SecretKey |

**Variables（明文；只放端点/开关，不是凭据）**

| 名称 | 必填 | 说明 |
| --- | --- | --- |
| `OSCA_SHARE_URL` | **是** | OSCA 控制台创建的公开分享页 URL（建议分享 `releases` 目录） |
| `OSCA_SHARE_PASSWORD` | 可选 | 分享页提取码（会公开显示在 Release 正文） |
| `OSCA_SHARE_ROOT` | 否 | 分享页对应目录，缺省 `releases` |
| `OSCA_S3_ENDPOINT` / `OSCA_S3_BUCKET` / `OSCA_S3_REGION` | 否 | 覆盖默认网关/桶/region |
| `OSCA_WEBDAV_URL` | 可选 | 若控制台提供文件网关 WebDAV 地址才填 |
| `OSCA_PATH_PREFIX` | 否 | 对象前缀，缺省 `releases` |

### 7.3 公开可下载性（实测结论，重要）

OSCA 的 S3 网关**不支持匿名读取**，实测：

| 尝试 | 结果 |
| --- | --- |
| 匿名 GET 桶/对象 | **403** |
| 对象带 `x-amz-acl: public-read` 上传 | 上传 200，匿名 GET 仍 **403**（ACL 被忽略） |
| 桶策略 `PUT ?policy` | **501 NotImplemented** |
| 用 AK/SK 调分享创建 API | ❌ `Code:5 用户未登录`（分享创建属网页会话能力） |

因此发布页**只公示 OSCA 分享页**（由维护者在控制台手动创建一次，分享 `releases` 目录即可
覆盖后续所有版本）；不再生成预签名直链/匿名直链。
注意 `https://fgws3-ocloud.ihep.ac.cn/?fgwapi=share&ShareUrl=<uuid>&pwd=<code>` 会把**整个分享目录**
打成 zip（`releases.zip`，含所有版本），只在需要整包下载时使用，不作为发布页链接。

WebDAV：OSCA 官方文档以 S3 为主；若控制台"文件网关"另给 WebDAV 地址，填 `OSCA_WEBDAV_URL` 可并行上传。

### 7.4 发布与验收

1. tag 推送 → `build-release` 创建 Release（RC 为 pre-release）→ 同一次运行的 `mirror`
   作业自动上传；正式版还会写正文区块，RC 只上传不写链接
   （不用等 `release: published`：`GITHUB_TOKEN` 创建的 Release 不会触发新工作流）。
2. 手动回填：Actions → `mirror-release` → Run workflow → 填 tag。
3. 上传前先 `rclone lsd` 预检凭据：报 `InvalidAccessKeyId` 时按 7.2 重新填 Secrets。
   mirror 任务固定安装 rclone `1.76.1` 并在解压前校验 SHA-256；升级 rclone 需同时修改
   `.github/workflows/mirror-release.yml` 里的版本与哈希，校验失败会让镜像任务直接失败。
4. 成功日志：`mirror: s3 uploaded N file(s) under releases/<tag>/`，正式版 Release 末尾出现
   国内加速下载提示块（分享页 + 提取码 + v<tag>/ 下载目录）；预发布只上传，正文不出现
   OSCA 链接。
5. 失败不影响 GitHub Release；修好配置后手动重跑即可（区块幂等替换）。
   重跑时 HAP 已存在的同名对象会跳过；`.app` 与校验文件每次覆盖，确保修复后的签名 APP
   能替换 OSCA 上的旧文件。（write-once；不再用 `--immutable`，因为 S3 的 mtime 是上传时间，
   必然与本地不一致。）
6. 本地预演：`MIRROR_DRY_RUN=1 python scripts/ci/mirror-release.py vX.Y.Z`（不联网、不写 Release）。
7. GitHub 托管机访问国内网关受限时，可把工作流放到自托管 runner 运行。
