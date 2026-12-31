# 安全说明

> 定位：本文是面向维护者与用户的安全现状说明，记录当前实现的安全属性、已知取舍和
> 待验证边界；不是隐私政策、漏洞奖励承诺或运行时安全机制。发现安全问题按第 5 节反馈。
>
> 本文只写**当前实现真实的安全属性**。任何"加密""安全存储"的说法，若本节未列出，
> 都视为文档错误。实现改动时同步本节（`check-version-drift` 不检查本文措辞，靠评审）。
> 相关：2026-12-13 源码审计 OHS-006（明文 SecretStorage）、OHS-002/OHS-001/OHS-005
> （文件操作安全）。

## 1. 一句话结论

**应用沙箱保护不等于加密存储。** OHSidian 把插件凭据明文保存在应用私有数据目录；
文件系统层面受 HarmonyOS 应用沙箱保护（其他应用无法直接读取），但**不是**静态加密，
有设备 root、完整备份导出或应用自身漏洞时会被读出。

## 2. 插件密钥（Obsidian `app.secretStorage`）

- **现状：明文。** 引擎（Electron-OH v40）没有实现 `safeStorage`，内核桌面适配器
  构造时读不到它，插件会静默失败（BRAT 迁移 Token 即是报告的案例）。适配层选择
  "明文透传"兜底：`isEncryptionAvailable()` 返回 `false`，后端名 `basic_text`，
  `encryptString`/`decryptString` 原样返回。这与 Obsidian 内核移动端适配器语义一致。
- **存储位置：** Obsidian 内核把秘密写进其 localStorage（profile 的
  `secrets-encrypted` 键），位于应用私有目录，卸载应用即删除；不写入仓库文件。
- **谁会用到：** BRAT 的 GitHub Token、使用 `app.secretStorage` 的社区插件的
  API Key / 登录凭据等。
- **可见性：** 设置 → 常规 有一行只读说明「插件密钥存储（明文）」；内核在插件写入
  秘密时也会显示"密钥未加密"警告。诊断页 `isEncryptionAvailable=false（明文模式）`
  属预期，不是故障。
- **用户建议：** 不要在本机保存高价值、长期有效的 Token（尤其是带仓库写权限的
  GitHub Token）；用最小权限的 Token 并定期轮换；发现设备可能被 root / 备份被导出时
  到插件侧吊销凭据。
- **后续方向（未实现，明确的安全债务）：** 接 HarmonyOS 系统级密钥库（HUKS /
  Asset Store）实现真正的 `safeStorage` 适配器；密钥不与密文同地明文保存；提供
  已有明文数据的迁移流程。完成前，本项目不得在任何文案中称该功能为"加密存储"。

## 3. 文件操作安全（删除 / 回收站 / 仓库迁移）

渲染层补丁 `scripts/patches/touch-mode.js` 的 `OH-SAFETY` 块（rev 242 起）承担这些保证，
并由 `node scripts/verify-safety.cjs` 用真实临时目录树做行为验证：

| 场景 | 保证 |
|---|---|
| 删除仓库内文件 | 先做字符串边界检查，再做 `realpath` 真实路径检查；**中间目录符号链接指向仓库外时拒绝删除**并报错，不静默成功 |
| 删除时的回收站目标 | 回收站目标目录自身若被符号链接重定向到外部，拒绝移动 |
| 回收站底层失败 | 同步抛错转换为 Promise 拒绝，Obsidian 不会显示"删除成功" |
| 仓库迁移开始前 | 所有编辑器 `save()` 必须全部成功（3 秒未完成即中止）；保存失败或超时**不复制任何文件** |
| 仓库复制过程中 | 复制到目标同级的 staging 目录，复制后比对文件数与总字节；不一致则中止 |
| 迁移失败后 | 只清理本次创建的 staging 与已移入的副本；用户选择的**已有空目录保持为空**，不会留下不可重试的半成品 |
| 迁移目标检查 | 拒绝迁移到当前仓库内部或同级冲突位置；目标非空一律拒绝 |

已知边界：迁移采用"逐文件复制 + 校验"，不做逐字节哈希；迁移期间若外部进程同时改动
源仓库，校验只保证"复制完成时刻计数与字节一致"，不保证快照隔离。

## 4. 网络与权限（摘要）

- 应用不声明明文流量；所有下载（Obsidian 内核、字体、插件）走 HTTPS，内核 asar 另有
  固定发行证书的 RSA-SHA256 校验（见 [RELEASE](RELEASE.md)）。
- 当前权限以 [permissions-baseline.json](../scripts/permissions-baseline.json) 与各模块
  `module.json5` 为准。`WINDOW_TOPMOST` 已按 normal/system_grant 声明，供 PC/2in1
  自由窗的置顶；`PRIVACY_WINDOW`（防截屏）因无核心调用方已撤回，不再声明；
  `PRINT`、`ACCESS_CERT_MANAGER`、`CUSTOM_SCREEN_CAPTURE` 同样撤回。权限变更由
  `node scripts/check-permissions-drift.cjs` 对照基线校验。
- 设备探针（`scripts/patches/ohsidian-probe.js`）仅维护者本地存在，发布门禁
  `verify-release` 禁止其进入仓库与发布包。

## 5. 漏洞与安全审计

发现安全问题请附复现步骤与影响范围；本文件第 2、3 节列出的是**已知且已接受**的
取舍，其余按缺陷处理。改动安全相关代码时：先更新 [AGENT-WORKFLOW](AGENT-WORKFLOW.md)
要求的证据状态，并在提交信息里区分"已静态确认 / 已行为测试 / 已真机验证"。

## 6. 启动参数与外部入口（2026-12-21 审计修复）

- 引擎命令行不再默认带 `--inspect`；Node inspector 默认监听 `127.0.0.1:9229`，
  而同机应用共享 loopback，调试需要走显式开发配置。
- `filesDir/ohsidian-flags-user.json` 的用户层开关改为白名单：只允许缩放、
  触摸容差与 `--enable-features`/`--disable-features`，其余开关丢弃并记日志。
- 外部 Want 的 `startUri`/`uri` 若形如 `--switch` 会被拒绝；热启动
  `parameters.cmdArgs` 中的所有开关被丢弃；`appId` 只接受 `--app-id=<id>`。
- `FileManagerAdapter.openExternal` 与 `openUrlInDefaultBrowser` 复用
  `ExternalProtocolAdapter` 的 scheme 白名单（后者仅 http/https）。
- CI 镜像任务固定 rclone 版本并校验 SHA-256；全部第三方 action 固定到完整
  commit SHA；`gen-build-profile.js` 改用 `JSON.parse`，不再 `eval`。

上述为 `STATIC_CONFIRMED`；`--inspect` 端口可达性、窗口单位换算与真机窗口形态
仍以真机取证为准，未写入"已真机验证"。
