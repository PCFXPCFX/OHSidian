# AGENTS.md — 本仓库的强制工作规则

本文件供所有 AI 编码 Agent（及其使用者）阅读。完整版见
[docs/AGENT-WORKFLOW.md](docs/AGENT-WORKFLOW.md)；两者冲突时以完整版为准。

## 开始前

1. 锁定基线并把以下信息写进任务说明：分支、commit、`versionName`/`versionCode`、
   渲染补丁 rev、Obsidian 内核版本、Electron-OH 引擎版本。
   一条命令自查：`node scripts/check-version-drift.cjs`。
2. 阅读 `docs/README.md`、`docs/ARCHITECTURE.md`、`docs/ENGINE-NOTES.md` 与对应模块规范。
3. 全仓搜索已有实现、调用方与测试；对"死代码/无消费者"结论必须给出反证搜索范围。
4. 先给计划，再修改；一次只修一个明确问题。

## 修改时

- 不吞 Promise rejection、不用成功回调伪装失败、不把超时当成功。
- 文件删除/覆盖/迁移必须可失败恢复；路径安全必须用真实路径（realpath）判断符号链接。
- 跨窗口状态必须有身份来源；补丁锚点失配必须报错而非跳过。
- 区分 Electron 官方语义 / Electron-OH 实现语义 / HarmonyOS 系统语义；无法证明的行为
  标注"待真机验证"。
- 同一分支同一时间只允许一个写入者；并行 Agent 只做只读分析。

## 提交前（全部门禁）

```powershell
node scripts/check-docs.cjs
node scripts/check-version-drift.cjs
node scripts/verify-native-libs.cjs   # 动引擎/构建时
node scripts/verify-safety.cjs        # 动文件删除/迁移/回收站时
node scripts/verify-window-machine.cjs # 动窗口模式/边框/状态栏/布局翻转时
node scripts/verify-mode-file.cjs     # 动 renderer/ArkTS 共享 mode 文件时
node scripts/verify-workflows.cjs     # 动 .github/workflows 时
node scripts/verify-release.cjs       # 动 ArkTS / 发布门禁时（按本分支真实代码断言）
node scripts/verify-asar.cjs          # 动渲染层补丁时（先 --repatch）
```

- 门禁红灯先分清"代码回归"还是"门禁与分支不一致"：后者按缺陷修（`scripts/branch-scope.json`
  声明 + 文档锚点），不允许长期留红灯或静默跳过。

- 改行为必须同提交改文档（`docs/WINDOW-BEHAVIOR.md` / `ENGINE-NOTES.md` 等）并同步
  补丁 rev / `verify-asar` 断言 / `CHANGELOG`。
- 提交信息与发布说明必须区分证据状态：`STATIC_CONFIRMED`、`UNIT_TESTED`、
  `BUILD_VERIFIED`、`DEVICE_VERIFIED`、`USER_ACCEPTED`。未上真机不得写"已修复"。
- 真机截图、hilog、账号/设备标识不得入库（隐私）；`docs/BUG-BACKLOG.md` 等个人台账默认不提交。
- 收到审计报告时逐条回应（属实/部分/不属实 + 证据），不夹带未验证改动。
