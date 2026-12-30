# 文档索引

> 文档与代码冲突时，以代码为准。本文索引之外的内容属于历史取证，不作为行为依据。
>
> 新增内容请并入下面对应文件，不要另建平行文档。

## 给 AI 辅助开发的阅读顺序

1. 本索引
2. [AGENT-WORKFLOW](AGENT-WORKFLOW.md)：强制工作规范、证据状态机、审计回应协议（根目录 `AGENTS.md` 为入口）
3. [ARCHITECTURE](ARCHITECTURE.md)：分层与目录
4. [WINDOW-BEHAVIOR](WINDOW-BEHAVIOR.md)：窗口行为表
5. [WINDOW-STATE-MACHINE-v2](WINDOW-STATE-MACHINE-v2.md)：窗口总状态机设计规格（改窗口前先对照决策表）
6. [ENGINE-NOTES](ENGINE-NOTES.md)：引擎事实与已知问题
7. [SECURITY](SECURITY.md)：安全属性与已知债务（明文密钥、文件操作保证）
8. 升级期追加：[GUIDE](ELECTRON-UPGRADE-GUIDE.md)、[PLAYBOOK](ELECTRON-UPGRADE-PLAYBOOK.md)

其他文档按需阅读，不要整仓喂入。

## 发布

| 文档 | 用途 |
|---|---|
| [RELEASE](RELEASE.md) | 发布前检查清单、签名、哈希、tag 流程 |
| [PRE-RELEASE](pre-release/README.md) | 预发布（RC）版本号、tag、CI 与验收规则 |
| [CHANGELOG](CHANGELOG.md) | 对外版本记录 |
| [STYLUS](STYLUS.md) | 手写笔方案、18 个评测场景、发版验收 |
| [PERFORMANCE](PERFORMANCE.md) | 真机性能结论与已修复项 |

## 使用与功能

| 文档 | 用途 |
|---|---|
| [README](../README.md) / [README_EN](../README_EN.md) | 项目介绍、构建、文档入口 |
| [FEATURES](FEATURES.md) | 相对原版 Obsidian 的功能差异 |
| [tablet-demo](tablet-demo.md) | 平板功能演示（含 GIF） |

## 开发与设计

| 文档 | 用途 |
|---|---|
| [ARCHITECTURE](ARCHITECTURE.md) | 分层、模块、适配器、目录结构 |
| [DEV-ENV-SETUP](DEV-ENV-SETUP.md) | 从零搭建 DevEco 环境并安装到平板 |
| [AGENT-WORKFLOW](AGENT-WORKFLOW.md) | AI / 人工协作规范、证据状态、审计回应、单一写入者 |
| [SECURITY](SECURITY.md) | 安全属性：明文密钥债务、回收站/迁移文件安全保证 |
| [WINDOW-BEHAVIOR](WINDOW-BEHAVIOR.md) | 窗口形态、标题栏归属、状态栏、视口口径 |
| [WINDOW-STATE-MACHINE-v2](WINDOW-STATE-MACHINE-v2.md) | 窗口总状态机设计规格 v2.0（布局模式×边框样式×状态栏、决策表、回归矩阵） |
| [ENGINE-NOTES](ENGINE-NOTES.md) | 引擎基座事实、已知缺陷、与 main 的机制对照 |
| [PLATFORM-ADAPTATION](PLATFORM-ADAPTATION.md) | 平台能力差异与弱沙箱、插件加载结论 |
| [BACKGROUND-BEHAVIOR](BACKGROUND-BEHAVIOR.md) | 后台留存与运行锁：报告核实、L1 引擎对齐、L2 taskKeeping 的 ACL 前置条件 |
| [PHONE-EXPERIMENT](PHONE-EXPERIMENT.md) | 2026-12-28 手机适配实验结论、阻断证据与回撤记录 |
| [DRAG-DROP-INBOUND](DRAG-DROP-INBOUND.md) | 拖入、分享、碰一碰的入站管线 |
| [IME-BRIDGE](IME-BRIDGE.md) | 输入法桥接 |
| [ELECTRON-UPGRADE-GUIDE](ELECTRON-UPGRADE-GUIDE.md) | 何时升级、升到哪个版本 |
| [ELECTRON-UPGRADE-PLAYBOOK](ELECTRON-UPGRADE-PLAYBOOK.md) | 升级操作步骤、合并方法、回归矩阵、回滚 |

## 历史取证

| 位置 | 说明 |
|---|---|
| [archive/](archive/README.md) | 逐轮开发日志、审计报告、迁移期记录。只用于追溯，不作为行为依据 |

历史结论已合并进 `WINDOW-BEHAVIOR`、`ENGINE-NOTES` 与 `PLATFORM-ADAPTATION`。
两份视频文档的结论：HEVC 硬解受限于引擎解码桥缺少像素格式，等上游修复；
原生视频覆盖层保留为设置项，默认关闭。

## 维护约定

1. 一个主题一个文件。手写只改 `STYLUS.md`，发布只改 `RELEASE.md`。
2. 当前行为写进顶层文档。一次性取证、审计、长日志放 `archive/`。
3. 版本号只以 `AppScope/app.json5` 与 `OHSIDIAN_PATCH_REV` 为准。写文档前核对。
4. 发布前执行 `node scripts/check-docs.cjs` 与 `node scripts/check-version-drift.cjs`：
   相对链接必须存在，版本 / 补丁 rev / 原生库清单 / 文档必须一致。
5. 写作用语参考《中文技术文档写作规范》：结论直述，不写反转句式，中英文之间加空格。
