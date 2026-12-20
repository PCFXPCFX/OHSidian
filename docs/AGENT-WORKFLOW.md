# AI / 人工协作开发规范（OHSidian）

> 来源：2026-12-13 源码审计报告第 4、5 节（"为什么之前的 AI 会出现这些问题"与
> "推荐的 AI 编码防错制度"）。本文件把那些建议变成可执行、可检查的规则。
> 仓库根目录的 `AGENTS.md` 是本文件的简短入口；两者冲突时以本文件为准。

## 1. 基线锁定（开始任何修改之前）

写下一行基线，并贴进任务说明 / 提交信息：

```
分支=rebase/electron-oh40  commit=<sha>  应用=<versionName>/<versionCode>
渲染补丁=rev<N>  内核=<obsidian 版本>  引擎=<Electron-OH 版本 + 三只 so 的 sha256 前 8 位>
```

- 用 `git log -1 --oneline` 取 commit；用 `node scripts/check-version-drift.cjs` 一次性核对
  版本、补丁 rev、原生库清单与文档是否一致；不一致先修基线，再改功能。
- 未锁定基线就开始改代码，等于允许"基于旧代码提出修复、用过期的行号"（审计 §4.6）。
- 阅读顺序：`docs/README.md` → `docs/ARCHITECTURE.md` → `docs/ENGINE-NOTES.md` →
  对应模块规范（窗口：`WINDOW-BEHAVIOR.md`；平台：`PLATFORM-ADAPTATION.md`；
  安全：`SECURITY.md`）。
- 改动前先全仓搜索**已有实现与调用方**，特别是"删掉/无消费者"类结论：必须查
  静态引用、动态访问（`require`、字符串拼接）、配置文件、IPC 消费者、插件侧间接使用。

## 2. 修改过程中（硬规则）

1. 一次只修一个明确问题；不夹带未验证的"顺手改动"（2026-12 窗口审计 N-03/N-04 就是
   夹带未装机验证的改动导致窗口内容错乱）。
2. **不吞掉重要 Promise rejection；不用成功回调伪装失败；不把超时当作成功**
   （审计 OHS-001/OHS-004）。
3. 文件删除 / 覆盖 / 迁移必须设计失败保护：先清理自己能证明创建的东西，再报错；
   不允许"失败后留下不可重试的半成品"（OHS-005）。
4. 一切路径安全判断必须考虑符号链接：字符串前缀检查不是边界，用 `realpath` 校验
   真实路径；无法解析时 fail closed（OHS-002）。
5. 跨窗口 / 跨进程状态必须有明确身份来源（xcomponentId、窗口 status 事件值），
   不能靠"尺寸相同"或"最后写入者"推断。
6. 补丁锚点（`update-obsidian.mjs` 的 app.js/main.js 文本锚点）变化时必须停止并明确报错，
   不允许静默跳过。
7. 区分三层语义：Electron 官方语义 / Electron-OH 实现语义 / HarmonyOS 系统语义。
   关键接口先查类型声明、绑定实现、原生库符号或运行日志；无法证明的行为写
   "待真机验证"，不得写成事实（审计 §4.2）。

## 3. 修改完成后（证据状态机）

每个涉及行为的修复按顺序取得证据，**任何一层都不能替代下一层**：

| 状态 | 含义 | 证据 |
|---|---|---|
| `STATIC_CONFIRMED` | 代码阅读确认控制流/根因 | 文件:行号 + 调用链说明 |
| `UNIT_TESTED` | 行为测试通过 | `node scripts/verify-safety.cjs` 或对应测试输出 |
| `BUILD_VERIFIED` | 构建/打包门禁通过 | hvigor `BUILD SUCCESSFUL`；`verify-asar` / `verify-release` 通过 |
| `DEVICE_VERIFIED` | 真机复现步骤通过 | 设备型号/系统版本 + hilog 或截图取证（截图不入库，见隐私规则） |
| `USER_ACCEPTED` | 用户确认现象消失 | 用户原话 / 验收记录 |

- 提交信息与发布说明必须区分"已验证"和"未验证"。设备离线时只能写到
  `BUILD_VERIFIED`，**不得写"已修复"**（审计 §4.7 的正是这类问题）。
- 文档中描述"当前行为"的句子，必须在提交前与代码逐条对照；改行为要同提交改文档。
- 提交通前检查：
  1. `node --check` 覆盖改动的 `.js/.cjs/.mjs`；
  2. `node scripts/verify-safety.cjs`（文件安全）/ `node scripts/verify-window-machine.cjs`
     （窗口决策与身份，规格 v2.0 M1/D-5/D-6）/ `node scripts/verify-mode-file.cjs`
     （renderer/ArkTS mode 文件写者隔离）/ `node scripts/verify-workflows.cjs`
     （workflow shell 输入）/ 对应行为测试；
  3. `node scripts/check-docs.cjs`；
  4. `node scripts/check-version-drift.cjs`；
  5. `node scripts/verify-native-libs.cjs`（动了引擎/构建时）；
  6. `node scripts/verify-release.cjs`（动了 ArkTS / 发布门禁时；它按**本分支真实代码**断言，
     另一分支才有的门禁必须在 `scripts/branch-scope.json` 声明并附文档锚点，否则必须红）；
  7. `git diff` 完整审查（含行尾与误改文件）；
  8. 真机回归并按需保留日志。
- 门禁失败先判断是"代码回归"还是"门禁与当前分支不一致"：后者属于缺陷（审计 OHS-003 类），
  修门禁/文档而不是忽略；不允许把长期红灯的门禁留在仓库里。

## 4. 审计回应协议

收到外部审计报告时，逐条给出**结论 + 证据**，不允许"全部照改"或"一概不理"：

| 结论 | 要求 |
|---|---|
| 属实，已修 | 写修法与落点（文件:行号）；附行为测试/构建结果 |
| 属实，暂不修 | 写原因、风险、触发条件、计划；在文档或台账留痕 |
| 部分属实 | 写清哪部分成立、哪部分是误读（附代码证据） |
| 不属实 | 附反证（调用方、数据流、官方文档），不要只说"已检查" |

- 审计基线必须写清 commit；若审计期间有新提交，先做基线对账，区分"已处理/新发现"。
- 审计结论中的"建议做法"若与本仓库架构冲突（例如类化改造需要同时改写多个写入者），
  允许不采纳，但必须写明取舍理由与已知残留风险。

## 5. 单一写入者与并发

- 同一分支同一时间只允许一个写入者（人或 Agent）；并行 Agent 只做只读分析，
  修改由单一集成者合并。审计 §4.6 记录过并行编辑导致基线漂移、行号过期、覆盖他人修改。
- 使用共享任务板/任务说明时，为每个任务声明"写作用域"（要改的文件/目录），
  写作用域重叠的任务不要并行执行。
- 多人/多 Agent 交替修改后，集成者必须重新跑第 3 节全部门禁并审查完整 diff。

## 6. 隐私与仓库卫生

- 真机截图、hilog 原始片段、账号/设备标识**不得提交**到仓库；取证放
  `.dsh-tmp/`（已忽略）或本地目录，文档只写结论。
- `docs/BUG-BACKLOG.md` 等个人台账默认不入库（除非明确要提交）。
- 发布相关：`artifacts/`、`config.local.json`、`scripts/patches/ohsidian-probe.js`
  绝不提交（`verify-release` 会拦）。

## 7. 常见失效模式速查

| 失效模式 | 反例 | 防范 |
|---|---|---|
| 把 API 名称当行为 | 假设 `safeStorage` 可用、`ipcRenderer` 在 `@electron/remote` 上 | 追到绑定实现/运行日志 |
| 只看局部代码 | `Promise.all` 里 rejection 全被 `.then(()=>{},()=>{})` 吞掉 | 列出成功/失败/超时/取消/重复回调五条路径 |
| 依赖字符串标记 | 补丁片段在文件里 ≠ 行为正确 | 加行为测试（`verify-safety` 模式） |
| "无消费者"结论 | `pandocDir` 被判死代码，实际渲染层仍在用 | 全仓引用 + 动态访问 + IPC + 插件侧检查 |
| 并行编辑 | 审计期间文件被另一会话改写 | 单一写入者 |
| 静态当成品 | 设备离线仍写"修复完成" | 证据状态机，区分验证层级 |
