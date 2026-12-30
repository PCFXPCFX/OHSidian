# 归档文档

这里的文件是**历史记录**，用于追溯当时的取证、审计与决策，不代表当前行为。
当前行为以 `docs/` 顶层文档为准；发布前不需要读本目录。

| 文件 | 内容 | 为什么归档 |
|---|---|---|
| [AUDIT-FIXES-2026-09-29](AUDIT-FIXES-2026-09-29.md) | 外部审计 48 项修复/误报结论 | 已完成，结论已进 CHANGES |
| [AUDIT-FILE-MANAGEMENT-2026-10-19](AUDIT-FILE-MANAGEMENT-2026-10-19.md) | 文件管理/权限/回收站审计 | 已完成，遗留项见 BUG-BACKLOG |
| [APP-PERF-AUDIT](APP-PERF-AUDIT.md) | 整体性能真机审计（2026-10-30） | 结论已提炼到 [PERFORMANCE](../PERFORMANCE.md) |
| [PDF-PERF-AUDIT](PDF-PERF-AUDIT.md) | PDF 显示性能审计（2026-10-28） | 结论已提炼到 [PERFORMANCE](../PERFORMANCE.md) |
| [HAP-SIZE](HAP-SIZE.md) | HAP 压缩参数与实测体积 | 一次性工程结论，发布流程不再展开 |

归档文件里的路径/行号/版本号停留在写作时；引用补丁位置请以函数名或唯一子串为准。
| [CHANGES-2026-09](CHANGES-2026-09.md) / [CHANGES-2026-10](CHANGES-2026-10.md) / [CHANGES-2026-11](CHANGES-2026-11.md) / [CHANGES-2026-12](CHANGES-2026-12.md) | 逐轮开发日志（1.13.7 到 1.15.1，含真机取证） | 结论已并入代码与顶层文档 |
| [ELECTRON-UPGRADE-PHASE0](ELECTRON-UPGRADE-PHASE0.md) | Electron 基座迁移全过程（46 节） | 持续价值已提炼到 [ENGINE-NOTES](../ENGINE-NOTES.md) 与 [WINDOW-BEHAVIOR](../WINDOW-BEHAVIOR.md) |
| [window-state-machine](window-state-machine.md) | 旧引擎窗口状态机规范（main 分支） | 与 v40 代码冲突，已由 [WINDOW-BEHAVIOR](../WINDOW-BEHAVIOR.md) 取代 |
| [HEVC-HARDWARE-DECODE-ANALYSIS](HEVC-HARDWARE-DECODE-ANALYSIS.md) | HEVC 硬解可行性取证 | 结论一句话：引擎解码桥缺像素格式，等上游修复 |
| [B-NATIVE-OVERLAY](B-NATIVE-OVERLAY.md) | 内联原生视频覆盖层设计 | 已改为引擎感知设置项，默认关闭 |
| [AUDIT-ISSUE3-2026-12-27](AUDIT-ISSUE3-2026-12-27.md) | Issue #3 两份分屏分析文档核验、取舍与改动审计 | 根因与分屏 pane 语义仍待真机验证 |
| [AUDIT-KERNEL-1.16.2-2026-12-27](AUDIT-KERNEL-1.16.2-2026-12-27.md) | Obsidian 1.15.1 → 1.16.2 分析文档核验、重锚实现与验证证据 | 结论已并入代码与顶层文档，真机回归待补 |
| [AUDIT-PRERELEASE-2026-12-28](AUDIT-PRERELEASE-2026-12-28.md) | 发版前审计报告逐条核验：版本线、手机范围、clamp、谓词误读与门禁实跑 | 版本线已拆为 2.5.0，clamp 已修；真机回归不因本轮静态验证而补记 |
| [AUDIT-ISSUE3-AVOIDANCE-2026-12-28](AUDIT-ISSUE3-AVOIDANCE-2026-12-28.md) | 分屏/悬浮避让时效、陈旧零值、NAV/CUTOUT 与 resize 即时应用（rev254）的逐条核验 | 代码与门禁已落地；真机过渡期时序和手势区回归待补 |
| [AUDIT-PERMISSIONS-2026-12-31](AUDIT-PERMISSIONS-2026-12-31.md) | 六项 v40 权限缺口手册的核验、门禁/构建证据、按实际调用方收缩登记与死代码/临时产物清理 | 最终只新增 `PREPARE_APP_TERMINATE` 与 `WINDOW_TOPMOST`；适配器死代码已删除；真机行为未验证 |
