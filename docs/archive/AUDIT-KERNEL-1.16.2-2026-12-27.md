# Obsidian 1.16.2 内核升级：文档核验、落地与审计

> 核验基线：`main@be02ea4`（2026-12-27）。分析文档自述基线为 `main@86a27a16a`，其后已有
> 两个窗口修复提交；本文按 1.16.2 官方 asar 的实际源码与当前仓库复核，不沿用过期行号。
>
> 基线版本：`2.4.0 / 2040099`，渲染补丁 `rev 250`，内核 Obsidian `1.15.1`，
> 引擎 Electron-OH `v40.0.1-release`（Chromium 144.0.7559.76 / Node 24.11.1），
> `libadapter.so` `d6ab5617…d687`、`libelectron.so` `3afb8387…de46`、
> `libffmpeg.so` `9e1d6a49…b1b8`。
>
> 证据状态：asar 锚点比对与代码事实 `STATIC_CONFIRMED`；门禁 `UNIT_TESTED`；
> 本地 release HAP `BUILD_VERIFIED`；未上真机，未取得 `DEVICE_VERIFIED` / `USER_ACCEPTED`。

## 1. 结论

分析文档的总体方向与大部分事实成立：1.16.2 是官方稳定版，锚点 18 个中 15 个失配、
3 个存活；可以升级，但必须随重锚同步门禁。**不能按文档原样落地**，实际源码推翻了其中
三处关键设计判断，另有多处计数/行号/版本注释错误。本次按 1.16.2 实际源码修正后实施。

### 1.1 官方件核验（`STATIC_CONFIRMED`）

| 项 | 实测 |
|---|---|
| `desktop-releases.json` 提交 | `83418170eb61197cd5184f54be6b46657cc6b2c5`（2026-12-22，Update public to v1.16.2） |
| `latestVersion` | 1.16.2 |
| gz 大小 / base64 SHA-256 | 8,806,486 B / `8OQfccdEdt7jjNLxDN+babJ+LCSCiFAHrNnLj3Sap/A=`，与官方 JSON 一致 |
| RSA-SHA256 | 用 `scripts/cert-obsidian.pem` 验证通过 |
| asar 解包大小 | 25,644,201 B；版本确认 1.16.2 |
| app.js / main.js | 3,805,469 B / 232,328 B |
| pdf.js | `version.json` 5.3.34（build 34，commit cc1e2a3e0），三件 `.mjs` 仍是模块 worker |

## 2. 逐条回应：文档错误与修正

| # | 文档断言 | 结论 | 实际源码证据与处理 |
|---|---|---|---|
| A1 | §3.2：UEe 消失后市场安装链是 `kge()`，应改 `kge` 做 NF-015 | **不属实（关键）** | 1.16.2 `installPlugin()` 调用的是 `let d=await V3e(e,i)`；`V3e(o,t)` 取 manifest/main/styles 后返回 `{manifest:ArrayBuffer, main:ArrayBuffer, styles}`。`kge(o)` 只在受管插件仓库的 `read()` 里通过 `store.read` 回调读取本地 bundle（定义 + 2 处读取），不是市场下载路径。改 `kge` 对市场安装零效果。**实现改为整函数替换 `V3e`，`kge` 保持上游形状并加门禁断言防误改** |
| A2 | 上游安装链自带 `bundle incomplete` 缺文件检查；R6 需把 `{error}` 转 throw | **不属实（对象混淆）** | `bundle incomplete: missing …` 只在 `kge` 的 `{error}` 返回里；`V3e`/`installPlugin` 不返回 `{error}`，网络失败由 `rr()` 抛异常。NF-015 的解析防线仍必须由 `V3e` 补丁承担，不需要也不应做 `{error}` 转 throw |
| A3 | R5：保留自研代理重试会与上游 yMe 叠加成 4 次超时 | **部分属实，结论不准确** | 1.16.2 新增 `yMe` 代理重试，只在 `rr()` 请求 **抛错** 且 URL 属于 `fI`/`TV` 时触发一次。截断响应若正常 resolve，`.text()` 返回残文，`yMe` 不会重试；此时只有补丁的解析失败重试能恢复。两条路径互斥，不构成双重重试。**保留一次解析失败代理重试**，既有行为门禁也继续覆盖它 |
| A4 | §3.1 的 DST 三元表达式可直接替换 CS 体内 setItem 尾部 | **不属实（会带 bug）** | 文档 DST 只把 `setItem(...)` 放进三元，末尾 `,location.reload()` 仍在三元之外，打开桌面 chooser 后还会无条件 reload。**实现把 setItem + reload 一起放进 fallback 分支**；并在 `install(app)` 中发布 `window.__ohsidianApp=app`（touch-mode.js 是注入 IIFE，不是插件，没有 `onload()`），rev 250→251 |
| A5 | §4.2 若干个 API 命中数：openVaultChooser 4、mobile-toolbar 2、`.titlebar` 10 | **不属实（计数错）** | 1.16.2 原始 asar 的精确子串命中：`openVaultChooser` 12（1.15.1 为 11）、`mobile-toolbar` 22（11）、`.titlebar` 17（15）、`emulate-mobile` 3、`EmulateMobile` 1、`trashOption` 4、`.trash(` 5、`frameDom` 8、`mobile-selected-vault` 5（main 0）。结论“这些目标仍存在”成立，数字已纠正 |
| A6 | §5 #3 的 verify-asar 同步清单只列 :450/:528/:543/:547/:553/:559/:602-604 | **不完整** | 还要同步 `Ix="28.2.3"`→`QM="28.2.3"`、`if($t<21)`→`if(to<21)`、MIME 断言 `E.set`/`T[...]`→`V.set`/`x[...]`、`k.frame==null`→`F.frame==null`，以及 updater/geometry 的整段断言。文档行号也已漂移（settings 断言实际在 :548、几何在 :560） |
| A7 | §0：“verify-asar 286 条断言” | **不属实** | 升级前 `verify-asar` 输出 231 条 OK（含 pandoc 内联钩子与嵌套 verify-plugin-install）；升级后 238 条 OK、0 FAIL。不再引用 286 |
| A8 | R8：pdf.js 子版本是否漂移“本次未能比对”；§4.3 webUtils/systemPreferences 无法与 1.15.1 比对 | **已用本地 1.15.1 官方缓存补证** | 1.15.1 官方 asar（`scripts/.tmp-update/obsidian-1.15.1.asar`，sha256 `42bf7f34…bb2eb`）与 1.16.2 比对：pdfjs `pdf.min.mjs` 566,729 B、`pdf.viewer.min.mjs` 488,821 B、`pdf.worker.min.mjs` 1,130,698 B、`version.json` 65 B **四件逐字节相同**。`webUtils` 4→4 不变；`systemPreferences` 2→3，新增调用在 `IP()` 内且先判 `S.isMacOS&&S.isDesktopApp`，鸿蒙不走 mac 分支，属既有 macOS 功能，不是新增硬依赖 |
| A9 | §3.4：“引擎报 28.2.3 → to>=37 恒 false” | **结论属实，措辞需改** | 引擎原生值 `v40.0.1-release` 的 major 解析为 NaN，`main-process.js`/`touch-mode.js` shim 把 `process.versions.electron` 覆盖为 `28.2.3`；主进程 `to=28`。真机日志见 `.dsh-tmp` 的 `shimmed process.versions.electron v40.0.1-release -> 28.2.3`。由此 `to<21`、`to>=29`、`to>=37` 全 false，**不得抬高** |
| A10 | §3.3：加载失败文案“插在 new O(...) 前即可” | **部分属实，实现需保留记账臂** | 1.16.2 catch 里新增 `Object.hasOwn(this.plugins,e)&&this.failedLoads.add(e)`；实现完整保留该臂与 `new O(w.interface.msgFailedToLoadPlugin({plugin:e}))`，再插 `(a instanceof SyntaxError)&&(new O(...),console.error(...))`，最后保留原 `console.error("Plugin failure: "+e,a),!1` |
| A11 | Appendix A #6 注释“双表 Mge/Sge 结构见 §3.3 上下文” | **引用错** | 双表在 `loadPluginOnce()` 的 require 白名单位置，不在 §3.3；实现已按 `s=document.body.hasClass("emulate-mobile"),l=p=>Object.hasOwn(Mge,p)?` 重锚 |
| A12 | §1 “app.js / main.js 3,805,469 / 232,328 B”；hash 双验证；pdf 5.3.34 .mjs | **属实** | 本次重新下载并验证一致，已写入 artifacts 与 ENGINE-NOTES |

### 2.1 未变的 3 个锚点

`deleteNote`（`r==="local"?l.createEl("p",{text:w.dialogue.labelMoveToVaultTrash()}):`）、
`pdfCanvas`（`maxCanvasPixels:16777216,`）、`secretStorage`
（`this.safeStorage=window.electron.remote.safeStorage}`）在 1.16.2 中仍逐字节存在且唯一；
对应 DST 与 verify-asar 断言保持有效。

### 2.2 新锚点集合

旧 18 个锚点（11 app + 7 main）里 15 失配、3 存活。重锚后脚本共 17 个锚点：
app.js 10 个（vault drawer 与 settings 两个锚点合流为一个 `CS(o)` 体锚点）、main.js 7 个。
全部在 1.16.2 原始 asar 中唯一命中；更新脚本重放时日志无 `WARNING:`。

## 3. 本次落地改动

- `scripts/obsidian-artifacts.json`：新增 1.16.2 的 URL/hash/signature/source；保留 1.15.1、1.13.7。
- `scripts/update-obsidian.mjs`：18 个旧锚点的 15 个失配项全部按 1.16.2 重锚
  （vault `CS(o)`、font `ZR`、require `s`/`Mge`、NF-015 `V3e`、install fail `ol`、
  load fail 新 `failedLoads` 臂、settings `m5e`、main `Wi/to`、`So/F`、MIME `V*`/`p,x`、
  frame `ot/Rt/F`、`Do`、geometry `V/le(o,u)`）；版本注释同步到 1.16.2。
- `scripts/patches/touch-mode.js`：`install(app)` 发布 `window.__ohsidianApp`；
  `OHSIDIAN_PATCH_REV` 250→251。未改 ink / pandoc rev。
- `scripts/verify-asar.cjs`：同步全部重锚点断言，新增 `CS(o)` 三调用点
  （`CS(t.path)`/`CS(h)`/`CS(d.value)`）、`window.__ohsidianApp`、`V3e` 补丁形态、
  `failedLoads` 臂、`kge` 未被误改、安装失败文案等断言；旧 `UEe`/`AEe`/`$t`/`Ix` 等
  混淆名断言已全部替换。
- `scripts/verify-plugin-install.cjs`：NF-015 行为门禁从 `UEe(sr/Xm/TV/IV/Kp)` 重写为
  驱动真实 `V3e`（`rr/Hb/Fn/Na/Xs/oz/az/Td/vn`），覆盖完整下载、解析失败经代理重试
  一次、双重截断拒绝并带标记、普通网络错误原样传播、空体拒绝、styles HTTP 错误容忍
  返回 null；并断言 `kge` 保持上游原形。假 `rr()` 用 getter 只在被读取时创建 promise，
  避免测试夹具自身留下未处理 rejection。
- 文档：`ENGINE-NOTES`（版本/asar sha/rev/shim 说明）、`ARCHITECTURE`、`RELEASE`、
  `FEATURES`、`DEV-ENV-SETUP`、`README`/`README_EN` 徽标、`CHANGELOG`；归档索引新增本文。
- 未改动引擎二进制、窗口行为、原生库与 release workflow。

## 4. 验证证据

| 命令/产物 | 结果 |
|---|---|
| `node scripts/update-obsidian.mjs 1.16.2` | gz SHA-256 + RSA-SHA256 通过；18 个旧锚点重放无 `WARNING:`；staged verify 通过；安装 1.16.2，asar 26,435,896 B |
| `node scripts/verify-asar.cjs` | `FRESH-PROCESS VERIFY: SYNTAX OK | all markers present`；238 条 OK、0 FAIL |
| `node scripts/verify-plugin-install.cjs` | `PLUGIN-INSTALL VERIFY: OK` |
| `verify-safety.cjs` | `SAFETY VERIFY: OK (35 checks)` |
| `verify-mode-file.cjs` | `MODE-FILE VERIFY: OK (19 checks)` |
| `verify-window-machine.cjs` | `WINDOW-MACHINE VERIFY: OK (69 checks)` |
| `verify-window-shape-machine.cjs` | `WINDOW-SHAPE VERIFY: OK (20 checks)` |
| `verify-workflows.cjs` | `WORKFLOW-EXPR VERIFY: OK (3 workflows…)` |
| `verify-native-libs.cjs` | `NATIVE-LIBS VERIFY: OK (3 libraries, ELF + size + sha256…)` |
| `verify-pandoc-wasm.cjs` | `PANDOC-WASM VERIFY: OK` |
| `verify-release.cjs` | `RELEASE VERIFY: WARN - declared branch gaps: s-04-surface-readiness`（仅有已登记分支缺口 WARN，无 FAIL） |
| `check-version-drift.cjs` | `VERSION-DRIFT: OK (42 checks: version 2.4.0 / patch rev 251 / 3 native libraries)` |
| `check-docs.cjs` | 相对链接检查通过（含本文归档链接） |
| `hvigorw assembleHap --mode module -p product=default -p buildMode=release --no-daemon` | `BUILD SUCCESSFUL in 52 s 380 ms`，`BUILD_VERIFIED` |
| 本地 release HAP | `electron/build/default/outputs/default/electron-default-signed.hap`，146,316,443 B，sha256 `e8f0bd4640b96b48a3270e68652950e13f6dc0a9935e898b0230f7abf1f8bce3` |
| HAP 内容核验 | 包内 `resources/resfile/resources/app/obsidian.asar` 26,435,896 B、sha256 `6f2da9de…49d5f724`，与工作树 asar 逐字节一致；包内 `module.json` 为 `electron 2.4.0 / 2040099`；嵌入 `package.json` version = 1.16.2 |
| `asar-fingerprint.cjs` | kernel 1.16.2；app.js 4,556,479 B sha256 `8761f3a1…2cafcbbd33`；main.js 272,957 B sha256 `000c8e25…1b1431aba4` |

说明：`D:\program\DevEco Studio` 自带的 hvigor 在构建中输出了既有 ArkTS 模板告警
（如 `@Entry` 导出建议），不影响 `BUILD SUCCESSFUL`；本次未修改 ArkTS 源码。

## 5. 真机回归清单（未执行，`DEVICE_VERIFIED` 待补）

```text
启动/布局
[ ] 冷启动进入 Obsidian 1.16.2，非白屏；关于页/诊断显示 1.16.2 与补丁 rev 251
[ ] 触摸布局（EmulateMobile）、系统条 insets、IME 键盘高度正常
[ ] PC 模式 / 自由多窗 / 2in1 对照无回归
vault 三入口（CS(o) 单点）
[ ] drawer 选 vault → 桌面 vault 选择器打开，且不随后 reload
[ ] settings 页 <select> 切 vault → 同上
[ ] drawer header 新 vault 角色按钮 → 同上
[ ] 「管理仓库」与原有 hookVaultSelect 行为不冲突
插件链（V3e / require / failedLoads / secretStorage）
[ ] 插件市场安装大型插件（≥4MB，如 nutstore-sync）成功
[ ] 断网或截断场景安装 → 出现“下载不完整”提示，未写坏 main.js
[ ] 触摸模式下带 top-level require("fs") 的插件可加载
[ ] 故意损坏的已安装插件 → 加载失败提示专用文案，failedLoads 记账正常
[ ] BRAT/secretStorage 插件 token 迁移与 Nutstore 重复设置组不串组
删除/回收站 / PDF / 窗口
[ ] 删除笔记 → OHSidianTrash 文案与 30 天清理正常
[ ] PDF 模块 worker 正常加载、手写/翻页/擦除/写回正常（pdf.js 5.3.34 未变）
[ ] 拖窗后 force-stop 几何恢复；深浅色跟随系统；自动更新保持关闭；系统字体列表可见
[ ] 文件拖入（webUtils）与系统偏好相关路径无新增异常
```
