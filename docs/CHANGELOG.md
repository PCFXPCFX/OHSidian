# 版本记录

> 本文件只记录对外发布与用户可感知的变化，每条一行。
> 逐轮实现细节与真机取证见 [archive/CHANGES](archive/README.md)。
> 版本号以 `AppScope/app.json5` 为准，渲染补丁版本以 `OHSIDIAN_PATCH_REV` 为准。

## 2.3.0（弹窗接管 + 窗口/边框/状态栏修复）

`versionCode 2030055` · Obsidian 1.15.1 · 渲染补丁 `rev 239` · 内核 `ink rev 63` · pandoc rev 213

---

### 页面样式弹窗（默认开启）

- `<select>`、`input[type=date|datetime-local]`、`input[type=color]` 统一改用 Obsidian 菜单层，
  跟随主题、无白底子窗；默认开启，设置新增「恢复系统默认弹窗控件」开关（默认关闭，开启即退回引擎原生控件）。
- 取色器：新增 native bypass（逃生项不再被自身 capture 拦截）与可见性门（隐藏/程序化颜色输入交还引擎 picker），
  修复"系统取色器没反应/桌面模式选色不生效"。
- 日期：新增月历层 + datetime 时/分步进，提交写 `YYYY-MM-DD` / `YYYY-MM-DDTHH:mm`；分钟显示与提交值一致。
- 定位：按渲染宽度钳制左右边界（修复颜色板右缘越界）、visualViewport 上下翻转、按侧 max-height；
  层内滚动独立（touch-action:pan-y），窗口滚动不再误关弹层；层开时吞掉 Enter/Space/方向键避免双弹层。

### 启动与窗口

- S-04：SurfaceReady 事件化（onSurfaceChanged 同尺寸事件×2 或事件+单次读取确认即启动），省掉 ≥150ms 固定下限；
  轮询兜底与 5s 逃生保留，取消时释放监听（审计 F-2）。
- S-01：documentsDir/pandocDir/字体/沙箱发布移到 loadContent 后首个宏任务，离开首帧关键路径。
- W-01：窗口监听注销补齐 `windowTitleButtonRectChange`（审计 F-1）；S-03 字体指纹跳过；S-05 last-active 缓存；W-02 合并写。
- F-9：`FLOATING` 从 TOUCH_FULL 保持 TOUCH_FULL（与规格一致，触摸态失守自愈恢复可达）。

### 审计修复（增量审计 v2.0）

- F-6：pandoc 主进程不再 require/fork 渲染层给的路径，改为自解析安装包内 pandoc 资源并做 realpath 越界校验；
  诊断探针不再有 fork 副作用。
- F-8：pandoc-wasm 锁缺失/损坏不再静默重写，必需条目缺失直接失败（仅 `--update-lock` 可重写）。
- F-13/F-14：`--extract-media` 媒体路径做目录包含校验；无 `-o` 时 stdout 超过 8 MB 报错。
- F-12/F-15：工具进程退出/错误/调用超时都会唤醒等待者（10s 启动 + 180s 调用看门狗）；`end()` 立即启动，
  定时兜底 250ms→1200ms 并对迟到写入告警。
- F-16：ink rev 63——"当前视图没有手写层/准备中"属受阻提示，不再被「减少提示」静音。
- F-20：移除临时 toolbar 命中测试探针。
- F-23/24/25/26：verify-release 泛化 probe 断言（BRAT 两个状态除外）、verify-asar 固定 ink rev、
  release 模板不再把失败当成功（未捕获 rejection 直接失败）、删除对话框 trash-note 断言。
- IME：键盘 detach 的 `12800009`（input method client detached）由 ERROR 降为 info。
## 2.2.1（退格吞字修复）

`versionCode 2020001` · Obsidian 1.15.1 · 内核 `ink rev 62`

> 修 2.2.0 引入的输入法副作用：微信输入法手写态按一次退格会同时吞掉候选前的一个正文字
> （`测试今天天气不错` → `测今天天气不`）。根因仍在引擎桥面（无组字通道），本次是适配层钳制。

**修复**

- 真机事件流：一次退格 = `DeleteLeft(6) → InsertText(∅) → DeleteLeft(1) → InsertText(∅)×2 →
  InsertText("今天天气不")`。6 字候选携带 7 个删除量，多出的第 7 删在候选已删完、替换候选尚未
  写入时执行，于是删掉正文「试」。
- 适配层两处修正：① 空插入（组字边界标记）照常转发但**不再清空候选段记账**——此前恰好在这一步
  致盲；② 40 ms 窗口内「本段已删掉上一个候选（≥2 字）」后**丢弃后续删除**（日志
  `IME over-delete dropped`），单段最多丢 2 次，长按退格不受影响；独立开关
  `IME_OVERDELETE_GUARD_ENABLED` 可回滚。
- 新增事件级诊断日志 `IME_DEBUG_EVENTS`（默认关，只记长度与窗口状态、不记文本内容）。
- `verify-release` 的 IME 断言 11 → 13 项（过删钳制、空插入保记账）。

**仍需真机回归**：微信输入法「前缀 + 手写 + 退格」、连续退格、40 ms 内快速退格、小艺输入法对照、
手写堆叠场景不回归（清单见 [IME-BRIDGE](IME-BRIDGE.md) §4）。

## 2.2.0（Obsidian 1.15.1 内核 + Issue #2 输入法缓解）

`versionCode 2020000` · Obsidian 1.15.1 · 内核 `ink rev 62`

> 内核 1.13.7 → **1.15.1**（官方签名件，SHA-256 + RSA-SHA256 双验证）；
> Issue #2（手写输入法文字重复堆叠）在 ArkTS 适配层补候选段记账——**缓解，不是定谳修复**
> （根因在引擎桥面，见 [IME-BRIDGE](IME-BRIDGE.md)）。

**内核 1.15.1**

- 13 处 app.js + 6 处 main.js 文本锚点全部重锚（src-first + 应用后专用标记，漏打即门禁失败）。
- 新增 `nativeTheme` 一行兜底：1.15.1 首窗路径读 `shouldUseDarkColors`，本引擎主进程无该模块。
- 插件安装完整性按 1.15.1 形态重写（下载合并进单一 `UEe()`，改为整函数替换）；`secretStorage`
  明文兜底、设置键去重、插件 require 判据同步重锚。
- 渲染层 Electron 版本常量保持 28.2.3，不抬高（29+ 会切到引擎未验证的路径）。
- asar 26.4 → 25.4 MB（HAP 约 −1 MB）；pdf.js 三件逐字节未变。

**Issue #2 缓解**

- **桥面 `DeleteBackward` 忽略数量**（2026-11-24 真机 HiLog 定位）：`deleteLeft(2)` 实际只删 1 个字符，
  候选每长一个字就残留一段（"我爱北京天安门" → `我 我我 我我爱 我我爱北…`）。适配层把删除展开为
  n 次单删（`imeDeleteBack`），n>1 时写日志 `IME multi-delete emulated: N`。
- ArkTS `IMFAdapter` 记账：40 ms 内"删除紧跟插入且同前缀"判为一次候选修订，先补足欠删再插入；
  只补欠删（≤12 字符），其它输入事件清空记账；`IME_SEGMENT_CORRECTION_ENABLED=false` 回滚。
- 记账状态放**模块级**（`IMFAdapter` 经 `Inject.getOrCreate()` 以 transient 作用域解析，实例字段会被
  重置、监听会重复注册）；含代理对（生僻字/emoji）的候选段跳过纠正，避免两种字符计数单位分叉误删。
- 需真机回归：手写逐笔 / 拼音英文键盘 / 退格后快速输入 / 移动光标 / 多窗口 / 生僻字与 emoji
  （清单见 IME-BRIDGE §4）。

**手写笔反馈（ink rev 62）**

- 常规操作（切工具、切视图、成形、选中、清除确认、自动写回 PDF）默认不再显示文字——结果本就在屏幕上；
  只在失败/受阻时提示。「笔尖点在界面上」的 20 秒 Notice 移除；设置项「安静反馈」改为「减少提示」。
- 首次用笔给一行上手提示（笔写画 · 手指操作界面 · 双击笔杆开工具条），只出现一次。

**门禁**

- `verify-asar` 6 个漂移标记同步 + 4 条新断言；`verify-plugin-install` 的 NF-015 改为对新 `UEe()`
  的行为门禁；`verify-release` 新增 ArkTS 记账断言。

## 2.1.1（内置 Pandoc 许可合规）

`versionCode 2010001` · Obsidian 1.13.7 · 内核 `ink rev 61`

> 在 2.1.0 的基础上补齐内置 Pandoc 的许可合规材料；功能与 2.1.0 一致。

**许可合规（本版新增）**

- 随包提供 **GPL-2.0 许可证全文**（`resources/resfile/pandoc/LICENSE-GPL-2.0.txt`），
  不再只有许可声明；
- 随包提供 WASI 运行时 `browser_wasi_shim` 的 **MIT 许可证全文**；
- `PANDOC-SOURCE.txt` 重写为完整第三方声明：三个组件（Pandoc 3.10 引擎 GPL-2.0-or-later、
  `pandoc-wasm` 封装 MIT、`browser_wasi_shim` MIT OR Apache-2.0）的版权/许可、Hackage 与
  GitHub 精确源码地址、两个 npm tarball 的 sha256，以及 GPL-2.0 第 3 条的源码提供声明；
- 项目 `LICENSE` 新增中英双语「第三方组件」一节，README / README_EN 的许可段同步；
- 组件仍随 HAP **内置**、离线可用，**无需用户下载**；发布门禁新增许可断言
  （漏带许可证会直接失败）。

**与 2.1.0 的关系**：功能完全相同；2.1.0 的 tag 已发布，许可材料随 2.1.1 一并发布。

## 2.1.0（内置 Pandoc 版）

`versionCode 2010000` · Obsidian 1.13.7 · 内核 `ink rev 61`

> 功能级版本：**不用弱沙箱、不用原生二进制，平板与 PC 都能用真实 Pandoc 导出**；窗口形态改为
> 显式状态机；插件链（安装完整性 / 安全存储 / 日志）与设置诊断一并落地，并把 2026-11-22 两轮
> 外部审计的发现修完。

**内置 Pandoc（新）**

- 随包内置官方 Pandoc 3.10（WebAssembly，`pandoc-wasm@1.1.0`，GPL-2.0-or-later）：
  Enhancing Export、pandoc 类插件调用 `pandoc` 时自动由内置引擎执行，**无需安装 pandoc、
  无需弱沙箱权限**；平板与 PC 同一构建。
- 设备引擎的 V8 是 jitless（渲染/主进程均无 `WebAssembly`），内置引擎改在独立工具进程以
  `--no-jitless` 执行；自检 version/html/docx 三项通过，工具进程崩溃不影响主界面。
- 限制：不能输出 PDF、不联网、只支持 Lua filter（可执行 filter 明确拒绝）；pandoc 的
  `execSync`/`spawnSync` 明确报"只支持异步"，其它命令的同步调用照常执行。
- 设置「Pandoc」分区：版本/状态/位置/宿主只读信息 + 外部路径（默认内置位置）+ 自检。

**窗口与形态**

- 新增三层窗口状态机（LayoutProfile / WindowShape / PublishMode）与不变量守卫：焦点窗决定
  发布者、切窗按形状重发布；2in1 最大化/分屏/浮窗不再误发布移动布局。
- 触摸形态忽略浮窗记忆尺寸、启动铺满；自绘/原生标题条二选一，不再两套按钮重叠。

**插件链**

- 触屏模式下依赖 Node 模块的插件不再"加载失败"（`require` 判据常量化，与桌面语义一致）。
- **插件安装完整性校验**：先下载并做与内核同级的语法校验，截断体不再落盘；已坏插件有专用提示。
- **`secretStorage` 明文兜底**（引擎无 `safeStorage`，对齐内核移动端语义）：BRAT 等 1.11.4+
  插件迁移不再静默失败、设置页正常注册（密钥以明文存本地，设置页会提示未加密）。
- 渲染层日志默认 error 级落盘（可切全量/关闭），插件失败不再黑箱。

**设置与诊断**

- 设置页底部新增 Pandoc / 诊断 / 日志三个分区（普通用户默认隐藏，用「显示高级信息」展开）：
  三个诊断（通用 / Pandoc / 插件）一次只跑一个，报告为纯事实「键: 值」格式。
- 路径只给复制按钮；日志捕获/详细日志开关 + 「运行日志 / 插件错误」选项卡。
- Pandoc 外部路径检查使用真实 `child_process` 直测 execve，并标明"执行面"（原始/内置接管）。

**审计修复（rev213）**

- pandoc hook 不再伪造非 pandoc 的 `execSync`/`spawnSync`（真实 errno 重新可见）；
- pandoc wasm 锁改钉解压后 wasm 的 sha256（跨 zlib 可复现），并修正下载包校验键名；
- 门禁升级为行为 + 补丁交互（7 项）；BRAT 未收录构建文案去罪化；docs 断链修复。

**已知问题**

- 内置 Pandoc 的插件级端到端导出（docx/pptx/epub）仍需真机确认；弱沙箱
  （`CUSTOM_SANDBOX`）仍需手动签名 + AGC 受限 ACL 审核，本版不涉及。
- 旧问题保留：退出前刚改名且此后再未书写的最后一笔可能丢失；同一 PDF 在第二个窗口的
  "恢复原始 PDF"需重开文档才同步。

## 2.0.1（插件修复）

`versionCode 2000001` · Obsidian 1.13.7 · 内核 `ink rev 61`

**插件（主要修复）**

- **触屏模式下依赖 Node 模块的插件不再"加载失败"**。原因是内核给插件的 `require` 只在"模拟移动端"时生效，
  白名单（仅 `obsidian` + CodeMirror/Lezer）之外的模块一律返回 `null`；而本移植的触屏模式正是靠模拟移动端实现的，
  于是插件 `require("fs"/"path"/"electron")` 直接抛错。本移植的渲染层有完整 Node，这个 `null` 属于误判，
  现已改为始终走真实的 `require`。
- 因此**同一批插件在触屏模式与桌面窗口模式下的加载语义一致**，不会再出现"一动模式插件全变"。
- 副产品：加载成功但设置页里懒加载 Node 模块的插件，设置页也不再空白。

**手写笔**

- 绘图工具（笔/荧光笔/橡皮/套索）激活时，笔尖点在界面上会给一次提示：笔尖只画不点界面，请用手指或切回「指针」。
  拦笔行为本身不变（掌托与误触防护依赖它）。

**已知问题**

- 仍然存在的插件失败面与模式无关：内核硬拒载名单（`settings-search`、旧版 `cmdr`/`obsidian-image-toolkit`、`better-pdf-plugin` 1.4.0）、
  deprecated 版本表、真正只在移动端工作的插件、以及依赖原生模块/未实现 Electron API 的插件。
- 关闭应用前刚改过文件名、且此后再未书写时，最后一笔仍可能在退出时丢失（计划下一版补 `beforeunload` 兜底）。
- 同一 PDF 在第二个窗口打开时，"恢复原始 PDF"只对执行恢复的窗口立即生效，另一窗口重开该文档后同步。

## 2.0.0（手写线首个版本）

`versionCode 2000000` · Obsidian 1.13.7 · 内核 `ink rev 60`

> 这是 1.4.2 之后的第一个正式版：手写线整体入库，并在发布前按两轮外部审计把回归与
> 文件安全问题全部修完（见下方"发布前修复"）。

**手写笔**

- 华为 M-Pencil 压力/倾斜墨迹，笔杆双击/轻捏。
- 笔记、PDF、内嵌 PDF、Canvas 四个表面书写；墨迹侧车存 `.obsidian/ohsidian-ink/`。
- 长按拉直、一笔成形（方形/椭圆）、套索移动/复制/删除、点预测、压感橡皮、只擦荧光笔。
- 掌托过滤与笔事件仲裁；关闭手写笔模式后 PDF 不保留任何叠层。
- PDF 标注写回真实注释（`/PolyLine`，可切 `/Ink`），离开 PDF 时按脏页批量写，首次写入前备份。
- 修复 PDF 写回整体左下偏移：不再重复减 CropBox 原点。

**发布与评测**

- 新增 18 场景手写回归评测与宣传素材流水线（`scripts/stylus-eval/`）。
- agent 探针构建独立为 `scripts/build-agent.mjs`，产物只进 `artifacts/agent/`，不混入 release。
- 性能探针里的 PDF 自动滚动改为显式开启，不再影响正常阅读。
- `verify-release` 保证发布 asar 不含设备探针。

**平板与窗口**

- 触摸形态忽略浮窗记忆尺寸，修复启动画面不全屏（窗口被记忆成 869×706 的问题）。
- 2in1 保持原窗口行为，不受触摸形态整屏校正影响。

**发布前修复（对比 1.4.2）**

- 鼠标与触控板：修复主窗、弹窗、内嵌窗里**滚轮与捏合完全失效**（手写笔改动误删了引擎唯一的手势转发通道）。笔迹书写仍不会拖动页面。
- 删除：插件直接调用系统回收站删掉的文件，不再因为"内容修改时间很旧"被清理逻辑当场永久删除。
- 切换仓库：旧仓库最后几秒的编辑与窗口布局先落盘再关窗，不再丢失。
- "恢复原始 PDF"：恢复动作本身不再可能截断当前 PDF；恢复后荧光笔不再从屏幕消失，注释可在下次书写时按需重建。
- PDF 写回：备份键不再串到另一个同名 PDF；两个窗口同写一个 PDF 不再互相覆盖；单页笔迹过多时明确提示而不是静默超时。
- 文件改名/移动：墨迹侧车迁移先等保存落定、写入改为原子替换，失败会提示，不再"墨迹凭空消失"。
- 内嵌 PDF：套索"副本"不再落到页面外（也不再写进 PDF 越界注释）。
- 模式文件：返回手势不再把键盘高度、窗口几何回退成旧值。
- 设置页开关：手写笔设置里的开关恢复为 Obsidian 自己的 `<label>` 结构，不会再出现"只能开、点不灭"。

**已知问题**

- 关闭应用前刚改过文件名、且此后再未书写时，最后一笔仍可能在退出时丢失（计划下一版补 `beforeunload` 兜底）。
- 同一 PDF 在第二个窗口打开时，"恢复原始 PDF"只影响执行恢复的那个窗口；另一个窗口需重新打开该文档才同步（无数据丢失）。
- 构建与发布内部：asar 安装改为"校验 → 备份 → 原子替换"，输出目录不再残留可被误打进包的备份文件（用户不可感知，记录备查）。

## 1.x 系列（平板适配）

- 窗口：layout fullscreen + 真实系统条 insets、触摸/桌面布局跟随系统、自由窗口钳制、
  标题栏与边框样式联动。
- 输入：键盘高度透传、格式化工具栏跟随输入法、触摸模式仓库切换。
- 外部内容：拖入即插入、跨应用文件取回、Share Kit 分享目标、碰一碰。
- 数据安全：删除进 `文档/OHSidianTrash/`，30 天自动清理，可恢复。
- 工程：`obsidian://` 深链、关闭自动更新、关闭 Release ArkGuard 混淆、CI 双图标发布。
- 性能：PDF 墨迹层按需分配、单页像素上限、pdf.js 真 worker；具体数据见
  [PERFORMANCE](PERFORMANCE.md)。

更早的逐轮记录从 [CHANGES-2026-09](archive/CHANGES-2026-09.md) 开始。
