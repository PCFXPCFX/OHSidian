# 手写笔方案

> 本文记录手写笔的分层、输入仲裁、墨迹模型、各表面实现与验收。
> 逐轮排查过程见 git 历史。


## 1. 目标与边界

目标：在 OHsidian（Obsidian 运行于 HarmonyOS Electron 兼容层）中提供可用的
M-Pencil 书写体验：

- 压力/倾斜墨迹、笔杆双击/轻捏；
- 笔记、PDF、内嵌 PDF、Canvas 标注；
- PDF 可写回真实注释，首次写入前备份原文件；
- 手掌/手指与笔分离，笔不误触 Obsidian 自身控件；
- 平板优先：低延迟、低功耗、无持续后台重绘。

非目标：不改 Obsidian 内核、不重写编辑器、不做云同步、不做 P3 原生低延迟覆盖层。

## 2. 分层与数据流

```text
Pen Kit / ArkUI Touch
        │
        ▼
Index.ets（ArkTS 输入仲裁、压力采样、PDF IPC）
        │  newline JSON over 127.0.0.1
        ▼
ohsidian-ink.js（渲染层：事件归一化、墨迹、UI）
        │
        ▼
InkDoc 侧车 <vault>/.obsidian/ohsidian-ink/docs/<key>.json
        │
        ├─ Markdown 分块 canvas
        ├─ PDF 页 canvas / pdfdom overlay
        ├─ Canvas 分块 canvas
        └─ PdfInkWriter（PDF Kit，直接写回）
```

- **ArkTS 是唯一可靠的笔数据源**（压力、tilt、Pen Kit 手势）；渲染层只消费。
- **IPC** 与视频覆盖层共用 loopback 端口，按 `action/event` 区分；不支持时只保留叠加层。
- **墨迹侧车是编辑源**；PDF 注释是可移植副本，不是编辑源。

## 3. 输入仲裁（关键规则）

## 4. 墨迹数据模型

每个目标文件一个 sidecar：

```json
{
  "v": 1,
  "target": "笔记/文档.md",
  "strokes": [],
  "layout": {"hash": "...", "width": 0, "blocks": 0},
  "orphans": []
}
```

Stroke：

```js
{
  id, space, tool, color, auto, width, px?, opacity,
  device, pts: [[x,y,pressure,tiltX,tiltY,tMs]], bbox, baked?, written?
}
```

坐标空间：

| kind | space | 坐标 |
|---|---|---|
| markdown | `md:abs` | sizer 内容坐标（CSS px） |
| PDF 真实 viewer | `pdf:<page>` | PDF user space points |
| PDF DOM 回退 | `pdfdom:<file>:<page>` | 页面归一化 0–1 |
| 内嵌 PDF | `embed:<src>:<page>` | 页面归一化 0–1 |
| Canvas | `canvas` | canvas 内容坐标 |

## 5. 各表面实现

## 6. PDF 写回

## 7. 性能与功耗

1. **增量 live**：`drawLiveIncremental()` 只画新增段；高亮笔因 alpha 重叠仍整条重绘。
2. **提交只追加**：抬笔只把当前笔追加到 base canvas；undo/redo/erase/主题仍全量。
3. **PDF 原生滚动**：pdfdom canvas 在滚动内容内，滚动零 JS 重定位。
4. **坐标缓存**：`beginStroke()` 缓存 sizer/page/canvas rect。
5. **橡皮预览**：pointermove 只在 base canvas 上用 `destination-out` 挖圆；pointerup 一次性应用路径（bbox 预筛、浅拷贝）。
6. **撤销快照引用**：`snapshotSpace()` 存 stroke 引用，不再 JSON 深拷贝整页。
7. **保存节流**：`saveSoon` 900ms 合并；关闭/失焦 flush。
8. **光标节流**：hover ring 约 60fps；橡皮圆环与擦除半径一致。
9. **UI 效果默认省电**：毛玻璃默认关，减少动画默认开。
10. **PDF 叠层按需**：关闭时 0 张；开启时只给视口 ±1.2 屏分配。
11. **单页重绘**：`pagerendered` 只清/画该页。
12. **页表清理**：`prunePages()` 删除 detached 条目。
13. **内核像素上限（仅高 DPI 触摸设备）**：`capCanvasAreaFactor` 在 `dpr≥2` 且粗指针时取 `0`，否则保持上游 `200`。
14. **关闭即停**：`inkEnabled=false` 时同时停止 ArkTS 的 `penSamplesOn` 采样流。
15. **worker 真线程**：`app://` 补 MIME 后，`pdf.worker.min.mjs` 以 module worker 加载。
16. **写回不打断阅读**：默认 `leave` 时机；`idle` 可选（会重载）。
17. **脏页批量写回**：按 doc 中 `!written` 的 space 与擦除/撤销/清空标记逐页写。
18. **写回前校验**：PDFKit 保存后重新 load 并检查页数，坏文件不替换。

## 8. 工具、设置与诊断

- 工具条：指针 / 笔 / 高亮 / 橡皮 / 撤销 / 重做 / 5 色调色盘 / 自定义色 / 粗细 / 更多。
- 笔尖：第一下展开，第二下收起。
- 笔杆双击：默认只唤醒工具条；可选笔↔橡皮、撤销、调色盘。
- 笔杆轻捏：默认打开工具条/调色盘。
- 橡皮：圆环显示擦除范围；长按或双击橡皮按钮打开“滑动清除本页”面板。
- 调色盘：设置 → 手写笔 → 颜色 → 工具条调色盘，配置 5 个常用颜色（`inkPalette`）。
- 界面效果：毛玻璃（默认关）与减少动画（默认开）。
- 反馈：默认只在失败/受阻时提示；切工具、切视图、成形、选中、自动写回等不再显示文字（设置「减少提示」关闭后恢复逐条提示）。首次用笔给一行上手提示（笔写画、手指操作界面、双击笔杆开工具条），之后不再重复。

设置项：

| 分组 | 项 |
|---|---|
| 功能 | 手写笔模式（默认关）、工具条显示/位置、减少提示、笔尖光标、界面效果 |
| 输入与手势 | 掌托过滤、允许手指绘制、橡皮半径、笔杆双击、笔杆轻捏、边缘手势 |
| 压力 | 来源（自动/强制）、预设、死区、gamma、曲线图 |
| 颜色 | 跟随主题、自选墨色、高亮色、工具条调色盘 |
| PDF 与诊断 | 写入后叠加层、直接写入 PDF、写回时机、注释样式、恢复原始 PDF、诊断 |

命令：手写模式开/关、启用手写、笔/高亮/橡皮/指针、撤销/重做/清空本页、
写入 PDF、恢复 PDF 原始备份、导出本页 SVG、按主题重新着色、显示/隐藏工具条、手写笔诊断。

HiLog 关键标签：

```text
InkUI boot / surface / commit / gesture / nativeTool / setTool
InkUI penCompatBlocked / pdfdomOverlay / surfaceWaitTimeout
PdfInk write/restore
```

诊断面板的 `PDF叠层` 行给出叠层张数、页表页数、总字节、overlay `dpr`；关闭手写笔模式后应为 **0 张**。`PDF写回` 行给出时机/样式/次数/上次写回时间/fake worker 计数。

## 9. 回归评测

### 9.4 18 个场景

| # | id | 功能 | 窗口 |
|---|---|---|---|
| 01 | `pen-pressure` | 压感笔迹 | 12s |
| 02 | `hold-straight` | 长按拉直 | 10s |
| 03 | `highlighter-pdf` | PDF 荧光笔（黑字不被冲淡） | 14s |
| 04 | `pdf-writeback` | PDF 标注写回与坐标 | 16s |
| 05 | `eraser-partial` | 局部橡皮 | 10s |
| 06 | `eraser-stroke` | 整笔橡皮 | 12s |
| 07 | `pressure-eraser` | 压感橡皮 | 14s |
| 08 | `shape-square` | 一笔成形：方形 | 10s |
| 09 | `shape-circle` | 一笔成形：圆形 | 10s |
| 10 | `lasso-move` | 套索选择/移动 | 14s |
| 11 | `lasso-copy-delete` | 套索复制/删除 | 22s |
| 12 | `predict` | 点预测（实验） | 12s |
| 13 | `markdown-highlighter` | Markdown 荧光笔 | 12s |
| 14 | `undo-redo` | 手写撤销 / 重做 | 16s |
| 15 | `pdf-embed` | Markdown 内嵌 PDF 手写 | 16s |
| 16 | `canvas-ink` | Canvas 白板手写 | 12s |
| 17 | `eraser-hl-only` | 只擦荧光笔 | 14s |
| 18 | `palm-rejection` | 掌托防误触 | 12s |

新增功能时**必须同时加场景**，否则 gate 不会保护它。`palm-rejection` 没有可自动
断言的探针，只做人工目视；其余场景的断言都参与 gate。

新增功能时必须同时加场景，否则 gate 不会保护它。
`palm-rejection` 没有可自动断言的探针，只做人工目视；其余场景的断言参与 gate。


## 10. 发布前验收清单

代码与门禁：

1. `node scripts/build-agent.mjs` 成功，`artifacts/agent/` 有包；
2. 设备安装 agent 包，`--mode doctor` 全绿；
3. `--mode gate` 全绿（或明确记录 `manual` 项的人工结论）；
4. release asar 已恢复，`node scripts/verify-release.cjs` 与
   `node scripts/verify-asar.cjs` 都通过；
5. release HAP 的 `module.json` 为 `versionName=2.4.0-rc.2`、`versionCode=2040002`、
   `minAPIVersion=60002022`，且 asar 内无 `probeHook`。

真机手写（逐项）：

1. 开启手写笔模式；笔尖/工具条出现。
2. 笔在正文、PDF、Canvas、内嵌 PDF 上书写；换页/滚动/缩放后墨迹对齐。
3. 橡皮圆环可见；快速擦除时墨迹即时消失，抬手不卡。
4. 长按/双击橡皮打开清除面板；滑到底清空本页。
5. 笔可点工具条/色块/滑块；笔不触发 Obsidian 侧栏/控件。
6. 手指在笔离开 1.2s 后正常点按/滚动；手掌不误触。
7. 双击笔杆只唤醒工具条；可配置为笔↔橡皮。
8. 调色盘 5 色可在设置修改；工具条立即更新。
9. PDF 写回成功；备份位于主目录或 PDF 同目录；恢复可用。
10. 关闭手写笔模式后完全回到普通 Obsidian：PDF 无叠层 canvas，诊断 `PDF叠层` 为 0。
11. 长 PDF 滚动/翻页只挂载可见页，内存不随页数线性增长。
12. 打开设置、文件列表、大纲、命令面板时工具条/菜单不可见、点不到；关闭后 0.5s 内恢复。
12. PDF 打开/翻页无持续白页；`PDF写回` 的 `fake worker=0`。
13. 写到第 3 页、翻到第 5 页再离开：两页都写回；写回后叠加层仍在，页面不长时间白屏。

## 11. 文件

| 文件 | 作用 |
|---|---|
| `electron/src/main/ets/pages/Index.ets` | 笔/手指仲裁、压力采样、PDF/恢复 IPC、taskpool |
| `web_engine/src/main/ets/adapter/StylusAdapter.ets` | Pen Kit 双击/轻捏订阅与广播 |
| `web_engine/src/main/ets/common/PenSampleTap.ets` | TouchEvent + historical points 压力采样 |
| `web_engine/src/main/ets/adapter/PdfInkWriter.ets` | PDF 注释写入、replace、备份、恢复 |
| `scripts/patches/ohsidian-ink.js` | 渲染层：输入、surface、墨迹、工具条、设置 |
| `scripts/patches/touch-mode.js` | 设置页/独立“手写笔”tab、IPC 端口 |
| `scripts/update-obsidian.mjs` | 内核补丁：`capCanvasAreaFactor:0` |
| `scripts/build-agent.mjs` | 临时注入探针、构建 agent 包、恢复 release asar |
| `scripts/stylus-eval/` | 评测/录制/报告流水线 |
| `scripts/verify-asar.cjs` | 校验补丁标记与 asar 语法 |
| `scripts/verify-release.cjs` | 断言 release 不含设备探针 |
