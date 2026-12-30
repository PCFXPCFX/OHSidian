# Electron-OH 基座升级 Playbook（可执行手册）

> 目标：把「升级 Electron / Chromium 基座」从一次性的探险变成**照单执行**的流程。
> 背景与实测数据见 [ELECTRON-UPGRADE-PHASE0](archive/ELECTRON-UPGRADE-PHASE0.md)；
> 跟随策略与流程概览见 [ELECTRON-UPGRADE-GUIDE](ELECTRON-UPGRADE-GUIDE.md)。
> 本文件是操作层：命令、检查点、验收表、回滚路径。

---

## 0. 先读结论（省时间）

- **贵在哪**：跨代 Chromium（如 132→144）+ 窗口架构换代（XComponent 窗 → NodeHandle 窗）同时发生。
  两者叠加才有 98 文件 / 13.8k 行的合并量。
- **便宜的路径**：同代小版本只换 `electron/libs` + Chromium 资源族，壳层 diff 几十个文件；
  一代一代升（每次跨 ≤1 个大代），不要连跳。
- **必须守的三条铁律**：
  1. `libadapter.so` 与 `web_engine` HAR **必须同代**，绝不混用；
  2. `libelectron / libadapter / libffmpeg` 整组替换，不从别的构建拆件；
  3. 分支升级，`main` 永远保持可发版。

---

## 1. 版本与角色分工

| 层 | 谁提供 | 我们是否修改 | 升级时的动作 |
| --- | --- | --- | --- |
| `libelectron.so` / `libadapter.so` / `libffmpeg.so` | CPF-Electron 发布包 | 否（二进制） | 整组替换 |
| Chromium 资源族（`icudtl.dat`、`*.pak`、`snapshot_blob.bin`、`locales/`、`vulkan/`） | 同上 | 否 | 整组替换 |
| `web_engine` ArkTS 壳（adapter / jsbindings / components / ability） | 上游壳 + 我们的定制 | **是**（大量） | 三方合并 |
| `electron` ArkTS 壳（pages / entryability / process） | 上游壳 + 我们的定制 | **是** | 三方合并 |
| `resfile/resources/app`（`obsidian.asar` + pandoc + 字体配置） | 我们（脚本生成） | 是 | 保留，不随引擎变 |
| `scripts/patches/*.js`（touch-mode 等） | 我们 | 是 | **不随引擎变**，仅回归 |

判断"要不要重写"的快速法则：**改动在 `resfile` 或 `scripts/patches` 里 → 不用改；改动在 `web_engine` / `electron` 的 `.ets` 里 → 要合并。**

---

## 2. 升级前置：环境与基线

```powershell
# 1) 确认工作区干净（docs/BUG-BACKLOG.md 是长期未跟踪文件，可忽略）
cd D:\project\bachelor\junior\OHobsidian
git status --porcelain

# 2) 记录当前基线（写进升级分支的 commit message）
git log --oneline -1
git describe --tags --always

# 3) 工具链
#    DevEco Studio（当前 26.0.0.105）：hvigor / ohpm / hdc
#    本机签名材料：%USERPROFILE%\.ohos\config\default_OHobsidian_*.p7b|.cer|.p12
```

**铁律**：升级在 `rebase/electron-oh<版本>` 分支做；`main` 不动。

```powershell
git checkout -b rebase/electron-oh45   # 例：升到 v45
```

---

## 3. 步骤 A：下载并核验发布包

1. 从 CPF-Electron 组织（AtomGit / GitCode `CPF-Electron/Electron`）的 release 取包。
   两层结构：外 zip → 内 `libelectron_<n>.tar.gz` → `libelectron/ohos_hap/`（壳）+ `libs/`（so）。
2. 记录体积与 sha256，写进升级分支文档：

```powershell
Get-FileHash .dsh-tmp\electron-ohos\v45.0.1-release.zip -Algorithm SHA256
(Get-Item .dsh-tmp\electron-ohos\v45.0.1-release.zip).Length
```

3. **读引擎自报版本**（包 tag 与自报版本可能差一位，属上游惯例，不算错）：

```powershell
# 在解包出来的 libelectron.so 里找三个字符串
node -e "const fs=require('fs');const b=fs.readFileSync('.dsh-tmp/electron-ohos/v4501/libelectron/ohos_hap/electron/libs/arm64-v8a/libelectron.so');for(const k of ['Chrome/','Electron v','node.js/v']){const i=b.indexOf(Buffer.from(k));console.log(k,'=>',i>=0?b.slice(i,i+40).toString().replace(/[^\x20-\x7e]/g,'·'):'NOT FOUND')}"
```

**检查点 A**：三个版本号与 release notes 的代数一致（如 chrome 144 / electron v40 / node 24）→ 继续。

---

## 4. 步骤 B：替换引擎层（机械操作，脚本化）

```powershell
# 只替换二进制与 Chromium 资源，不碰 ArkTS 壳
node .dsh-tmp/electron-ohos/replace-engine.cjs <解包目录>   # 若脚本缺失，按下面手工做
```

手工等价操作：

| 目标 | 来源 | 说明 |
| --- | --- | --- |
| `electron/libs/arm64-v8a/*` | 新包 `libs/arm64-v8a/*` | **整组**替换；旧包有、新包没有的（如 `libextractor.so`、`libc++_shared.so`）要删 |
| `web_engine/.../resfile/{icudtl.dat,*.pak,snapshot_blob.bin,locales/,vulkan/}` | 新包 `ohos_hap/web_engine/.../resfile/` | 整组替换 |
| `web_engine/.../resfile/resources/app/**` | **我们自己** | 保留（Obsidian 负载） |
| `web_engine/.../resfile/pandoc/`、`style_font_config.json` | **我们自己** | 保留 |

**检查点 B**：

```powershell
# so 体积应与新包一致（个体积差 1 字节都说明拿错文件）
Get-ChildItem electron/libs/arm64-v8a | Select-Object Name,Length

# 原生库清单门禁：manifest 必须与新二进制同一提交更新（审计 OHS-003）
node scripts/verify-native-libs.cjs
node scripts/check-version-drift.cjs
```

替换 `electron/libs/arm64-v8a/*` 时，**同一个提交**必须更新：

1. `scripts/native-libs-manifest.json`：文件清单 + size + sha256（sha256 即 LFS oid），
   以及 `baseline` 里的 Electron / Chromium / Node 版本；
2. `docs/ENGINE-NOTES.md` §1：基座版本、每只 `.so` 的 size 与 sha256 前 8 位、`渲染补丁` rev；
3. `docs/RELEASE.md`：原生库数量与门禁说明。

`check-version-drift.cjs` 会四处交叉核对；漏改任何一处，发布门禁直接失败（不是警告）。

---

## 5. 步骤 C：ArkTS 壳三方合并（真正花时间的部分）

### 5.1 生成差异报告（先量化，再动手）

```powershell
# 上游新壳 vs 我们的当前壳：按目录统计
git diff --stat main rebase/electron-oh40 -- web_engine electron
# 逐文件清单（合并量评估 + 后续 checklist）
git diff --name-status main rebase/electron-oh40 -- web_engine/src/main/ets electron/src/main/ets
```

历史上 v40 的参考数字（用于判断"这次是不是大升级"）：

| 子域 | v37（Chromium 138） | v40（Chromium 144） |
| --- | --- | --- |
| adapter | 41 文件 / 4,721 行 | 44 文件 / 6,660 行 |
| jsbindings | 40 / 1,239 | 43 / 1,721 |
| components | 5 / 304 | 4 / 458 |
| utils | 3 / 248 | 3 / 317 |
| ability | 4 / 4,252 | 4 / 4,624 |
| **合计** | 93 / 10,764 | **98 / 13,780** |

> 经验：**>60 文件或 >10k 行差异 = 大升级**（按周计）；几十文件以内 = 小升级（按天计）。

### 5.2 分类处理（关键！别一律三方合并）

把差异分成四类，分别处理：

| 类别 | 特征 | 处理 |
| --- | --- | --- |
| **C1 上游演进** | 只是上游改了我们没碰过的代码 | 直接取上游新版本 |
| **C2 我们的定制（独立文件）** | `CloudSyncAdapter`、`TrashAdapter`、`ScreenshotAdapter`、`StylusAdapter`、`PdfInkWriter`、`PopupWindowAdapter` 等 | 文件级"整文件移植"，不参与行级冲突 |
| **C3 我们的定制（改在共享文件里）** | `WebAbility`、`AppWindowAdapter`、`JsBindingMethod`、`AdapterModule`、`CommonInterface` | **必须逐段对齐 + 打 `OHSidian:` 标记** |
| **C4 我们要删除的旧绕行** | 旧窗口机、MessageBox、SurfaceReady 等 | 确认真机不需要后删除，别搬回去 |

**做法**：

```powershell
# C2：整文件从我们的新基线拿（示例）
git show rebase/electron-oh40:web_engine/src/main/ets/adapter/TrashAdapter.ets > web_engine/src/main/ets/adapter/TrashAdapter.ets
# 然后确认它的 import 在新壳里都存在（用编译报错来暴露最省事）
```

### 5.3 我们的定制清单（每次升级都要过一遍的表）

**独立文件（整文件移植，多为直接可用）**

| 文件 | 用途 | 依赖注意 |
| --- | --- | --- |
| `adapter/TrashAdapter.ets` | 回收站 | 无 |
| `adapter/ScreenshotAdapter.ets` | 整文件移植保留；**当前无调用方，未登记 `CUSTOM_SCREEN_CAPTURE`**（2026-12-31 复核） | 无 |
| `adapter/StylusAdapter.ets` | 手写笔 | `@kit.Penkit` |
| `adapter/PdfInkWriter.ets` | PDF 墨迹 | `@kit.PDFKit` |
| `adapter/PasteBoardApadter.ets` | 粘贴板 | `StringUtil.filterFileDocs` |
| `adapter/PopupWindowAdapter.ets` | 弹层/子窗 | `BaseWindowAdapter` + `WindowType`/`WindowPreferences`/`is_modal` |
| `common/BaseWindowAdapter.ets` | 子窗基类 | 需实现完整 `WebProxy` 接口 |
| `jsbindings/PopupWindowAdapterBind.ets` | 弹层 JSBind | 内部方法名 `closePopupWindow/hidePopupWindow`（避免与 `WebProxy` 冲突） |
| `jsbindings/PasteBoardAdapterBind.ets` | 粘贴板 JSBind | 无 |
| `common/PenSampleTap.ets` | 笔采样 | 无 |
| `utils/EngineFlags.ets` | 引擎旗标 | `CmdArgsHelper` 挂载点 |
| `utils/BackPressBridge.ets` | 返回桥 | `pages/Index` / `pages/WindowNode` 调用 |
| `components/NativeVideoOverlay.ets` | 原生视频覆盖层 | `@kit.MediaKit` |
| `pages/Index.ets`（electron） | 主窗口页（墨迹/覆盖层/返回/状态栏） | 承载 `WebNodeHandleWindow` |
| `pages/WindowNode.ets`（electron） | 浏览器窗口页 | 返回 ladder |

**共享文件里的定制段落（逐段核对）**

| 文件 | 我们的改动 | 定位关键词 |
| --- | --- | --- |
| `web_engine/src/main/module.json5` / `electron/src/main/module.json5` | 请求权限集合（2026-12-31 最终回补 `PREPARE_APP_TERMINATE` 与 `WINDOW_TOPMOST`；`PRIVACY_WINDOW`、`PRINT`、`ACCESS_CERT_MANAGER`、`CUSTOM_SCREEN_CAPTURE` 无核心调用方，不登记；taskKeeping ACL 只随 HAP，本地安装 APP 会裁剪）**走 `check-permissions-drift` 基线，不依赖人工清单**；增删权限须同提交更新 `scripts/permissions-baseline.json` | `node scripts/check-permissions-drift.cjs`、`requestPermissions` |
| `ability/WebAbility.ets` | 模式文件发布（`systemMode`/`windowDecor`/`insets`/`windows`/`keyboard`/`fontScale`/`documentsDir`/`pandocDir`/`sandbox`/字体三件套）、窗口模式应用与轮询、`obsidian://` 深链队列、系统分享入站、前后台钩子 | 自定义方法以 `ohsidian` 前缀为主；**`onForeground`/`onBackground`/`onDestroy` 是标准 UIAbility 方法名，`git grep -n ohsidian` 看不到**，升级时必须按固定清单逐项核对（2026-12-30 已回接） |
| `ability/WebBaseAbility.ets` | `getContentPath()` 指向 `pages/Index` | `OHSidian legacy page` |
| `adapter/AppWindowAdapter.ets` | `setUseNativeFrame` 的 frameStyle 抑制（仅全屏） | `OHSidian` |
| `jsbindings/JsBindingMethod.ets` | 注册 Trash/Screenshot/PasteBoard/PopupWindow | `Bind();` |
| `common/AdapterModule.ets` | 注册 `TrashAdapter` | `bind(TrashAdapter)` |
| `utils/CmdArgsHelper.ets` | 追加 `EngineFlags` | `EngineFlags.getFlags` |
| `adapter/DragDropAdapter.ets` | `ingestExternalContent`（分享入站的合成拖放）+ `ctxAdapter` 注入 | `ohsidianDrawableCenter` |
| `adapter/RunningLockAdapter.ets` | 前后台通知（按 ability 实例去重，最后一个前台窗退后台才释放常亮/保活，`onDestroy` 清理） | `notifyAppForeground` |
| `adapter/PrintAdapter.ets` | v2.3.0 的 `closePrintFiles` 文件描述符清理与 F54 `jobId:fd` 写入去重（上游模板覆盖后于 2026-12-31 找回） | `closePrintFiles`、`writtenKey` |
| `adapter/ContextAdapter.ets` | `getActiveWindow()` | 入站内容目标窗口 |
| `interface/CommonInterface.ts` | `WindowType`/`WindowPreferences`/`NewWindowParam` 扩展字段 | `OHSidian parity` |

### 5.4 合并时的编译兜底

```powershell
$env:DEVECO_SDK_HOME='D:\program\DevEco Studio\sdk'
node "D:\program\DevEco Studio\tools\hvigor\bin\hvigorw.js" --mode module -p product=default -p module=electron@default assembleHap --no-daemon *> .dsh-tmp/hvigor-upgrade.log
Select-String -Path .dsh-tmp/hvigor-upgrade.log -Pattern 'Error Message' | Select-Object -First 20
```

已知基线约束（不是我们的 bug）：

- DevEco 26 **不允许**显式配置 `compileSdkVersion`（配了报 `00303313`）；
- 上游 v40 的 ArkTS 代码在 `buildMode=debug` 下会因 `arkts-no-classes-as-obj` 报 **error**，默认 release 构建只是 **warning** → 升级时用默认（不传 `buildMode`）；
- `account_quick_login/build-profile.json5` 被 `.gitignore` 忽略 → 需要 `!` 例外 + `git add -f`；
- 本机 debug profile 只授予固定 ACL，壳的受限权限会触发 `9568289` 安装失败 → 冒烟时裁剪（发布走 CI/AGC）。

---

## 6. 步骤 D：构建 + 安装 + 冒烟

```powershell
# 1) 版本号临时抬高（仅为覆盖安装；提交前必须回滚）
node .dsh-tmp/bump-local.cjs            # 把 AppScope/app.json5 的 versionCode +1
# 2) 构建
node "D:\program\DevEco Studio\tools\hvigor\bin\hvigorw.js" --mode module -p product=default -p module=electron@default assembleHap --no-daemon
# 3) 安装 + 启动
& $hdc shell "aa force-stop com.mikannqaq.obsidian"
& $hdc install -r 'electron\build\default\outputs\default\electron-default-signed.hap'
& $hdc shell "aa start -a EntryAbility -b com.mikannqaq.obsidian"
# 4) 截图
& $hdc shell "snapshot_display -f /data/local/tmp/smoke.jpeg"
& $hdc file recv /data/local/tmp/smoke.jpeg .dsh-tmp/smoke.jpeg
# 5) 回滚源码里的版本号
git checkout -- AppScope/app.json5
```

**检查点 D**：出现 Obsidian 界面（不是浏览器壳、不是白屏）。白屏优先查 `resfile/resources/app` 是否被误替换。

---

## 7. 步骤 E：真机回归矩阵（必须逐项过）

### 7.1 引擎/媒体

| 用例 | 期望 | 取证方式 |
| --- | --- | --- |
| HEVC 8-bit 1080p 内联 `<video>` 播放 ≥60s | 出帧、无 stall、errors=0 | hilog `HCODEC`/`VCODEC`，`Configure invalid argument` 计数=0 |
| HEVC 10-bit 1080p | 同上 | 同上 |
| H.264 对照 | 正常播完 ENDED | 同上 |
| 音频播放/暂停 | 正常 | 听感 + 控件状态 |

> 参考实现：`.cache/webcodecs-test/` 下的样例视频 + 一个 `<video muted autoplay>` 测试页。

### 7.2 窗口/布局

| 用例 | 期望 |
| --- | --- |
| 全屏触摸模式启动 | 无系统标题栏、无窗口三键、顶部只避让一次 |
| 全屏 → 自由多窗 | 无右侧/底部白边（必要时手动拖一下验证引擎是否只是即时视口问题） |
| 自由多窗 → 全屏 | 页面不拉伸、不右侧超界 |
| 自由窗拖拽缩放 | 内容跟随 |
| 自由窗标题栏 | 显示最小化/最大化/关闭（我们自绘） |
| 键盘弹出 | 浮动工具栏/编辑区跟随上升 |

### 7.3 输入/交互

| 用例 | 期望 |
| --- | --- |
| 长按编辑器文本 | 出现移动端菜单 |
| 长按文件行 | 出现文件上下文菜单 |
| 手写笔书写/擦除 | 笔迹正确、压力生效 |
| 返回手势（侧边栏/弹层打开时） | 先关侧边栏/弹层，不退出 |
| 返回手势（根页面） | 退出应用 |
| 复制/粘贴 | 双向生效 |
| 下拉/日期/颜色弹层 | 正常弹出、可选值回填 |

### 7.4 应用功能

| 用例 | 期望 |
| --- | --- |
| 打开仓库/切换仓库 | 正常 |
| 插件加载 | 无"插件加载失败" |
| Pandoc 导出（docx/html） | 成功 |
| 设置页 10 个选项卡 | 全部可打开 |
| 删除文件 → 回收站 | 进入 Documents/OHSidianTrash |
| 截图能力 | 生成图片 |

---

### 7.1 窗口五项验收

| # | 操作 | 预期 | 日志锚点 |
|---|---|---|---|
| 1 | 关闭自由多窗 | 500 毫秒内切回触摸布局 | `free window mode (density fallback)` |
| 2 | 自由多窗内最大化 | 系统标题栏与还原按钮全程可见，可还原 | 无 decor 801 报错 |
| 3 | 边框样式选「隐藏」后重启 | 启动即无系统边框 | `ui-prefs changed` 首次即触发 |
| 4 | 退出自由多窗后静置 10 秒 | 视口校准收敛，不振荡 | `viewport calibration` 收敛后静默 |
| 5 | 点击窗口右侧与底部 | 命中正确，无偏移 | 无 |

## 8. 步骤 F：收口（文档 + 提交 + 分支策略）

1. **更新文档**：
   - `docs/ELECTRON-UPGRADE-PHASE0.md` 追加本次升级章节（下载量/sha256、引擎三连、合并量、回归结果、已知问题）；
   - `THIRD-PARTY-NOTICES.md` 更新引擎版本、发行包、sha256；
   - 若壳结构变化，更新本 playbook 的 §1/§5.3 表格。
2. **提交规范**：

```
feat(rebase): 升级到 Electron-OH v45 / Chromium 146 基座
fix(rebase): …（每一个真机修复单独提交，便于回滚）
docs(upgrade): …（升级报告）
```
   提交信息可引用 issue 号，但**不要写 "fixed"/"close"**。

3. **分支策略**：
   - 升级全程在 `rebase/electron-oh<版本>`；
   - 真机回归矩阵全绿后再快进合并回 `main`，打 tag 发版；
   - 保留分支不删（下次升级可当"上一次升级后的 ours"基线）。

---

## 9. 回滚路径（三档）

| 场景 | 操作 |
| --- | --- |
| 只装错包 | `git checkout main -- electron/libs web_engine/.../resfile` 后重新构建安装 |
| 分支合并出问题 | `git checkout main`，用 main 构建发版；升级分支留着慢慢修 |
| 已发布版本有严重问题 | 回到上一个 tag 重新构建发版（`AppScope` versionCode 需高于问题版本才能覆盖安装） |

---

## 10. 让下次更便宜（长期投资）

1. **所有定制都打 `OHSidian:` 标记**：升级时 `git grep -n "OHSidian"` 一眼看全。
2. **能独立文件就不要改共享文件**：新能力优先做成 `xxxAdapter.ets` + `xxxBind.ets`，注册点只加一行。
3. **通用缺陷提上游**：以下这些其实是引擎/壳的通用问题，提给 CPF-Electron 后下次就不用背：
   - 平板窗口模式切换后 Chromium screen-info / DPR 不刷新；
   - NodeHandle 内容 surface 的 viewport 不随窗口变化重算；
   - 自由窗不绘制系统 caption（`setWindowDecorVisible(true)` 只留空条）；
   - 应用无法感知 `windowStatusChange`（需要轮询兜底）。
4. **升级分支自带差异报告脚本**（见 §5.1），每次先量化再动手。
5. **回归矩阵脚本化**：把 §7 的 hilog 取证（`Configure invalid argument` 计数、`HCODEC` 提示）做成一条命令。

---

## 11. 附录：常用命令速查

```powershell
$hdc='D:\program\DevEco Studio\sdk\default\openharmony\toolchains\hdc.exe'

# 应用生命周期
& $hdc shell "aa force-stop com.mikannqaq.obsidian"
& $hdc shell "aa start -a EntryAbility -b com.mikannqaq.obsidian"
& $hdc install -r 'electron\build\default\outputs\default\electron-default-signed.hap'

# 截图 / UI 树
& $hdc shell "snapshot_display -f /data/local/tmp/s.jpeg"
& $hdc shell "uitest dumpLayout -p /data/local/tmp/l.json"

# 模拟输入（长按/点击/滑动，坐标为物理像素）
& $hdc shell "uitest uiInput longClick 700 1430"
& $hdc shell "uitest uiInput click 1394 1052"
& $hdc shell "uitest uiInput swipe 2760 60 2760 1400 400"

# 日志与状态
& $hdc shell "hilog -r"                     # 清缓冲
& $hdc shell "hilog -x" | Out-File hilog.txt  # 全量导出
Select-String -Path hilog.txt -Pattern 'HCODEC|VCODEC|Configure invalid|OHSidian'

# 读模式文件（应用私有目录，root/hdc shell 可读）
& $hdc shell "cat /data/app/el2/100/base/com.mikannqaq.obsidian/files/ohsidian-mode.json"

# 窗口/显示信息
& $hdc shell "hidumper -s WindowManagerService -a '-a'" | Select-String 'obsidian0'
& $hdc shell "hidumper -s DisplayManagerService -a '-a'" | Select-String 'Density|Virtual'

# 构建
$env:DEVECO_SDK_HOME='D:\program\DevEco Studio\sdk'
node "D:\program\DevEco Studio\tools\hvigor\bin\hvigorw.js" --mode module -p product=default -p module=electron@default assembleHap --no-daemon

# 打补丁（改了 scripts/patches 或 update-obsidian 里的替换点之后）
cd scripts; node update-obsidian.mjs --repatch; cd ..
node scripts/check-docs.cjs        # 文档链接门禁
```

---

## 12. 变更记录

| 日期 | 内容 |
| --- | --- |
| 2026-12-10 | 初版：从 132→v40（Chromium 144）迁移的实践沉淀，含分类处理法、回归矩阵、回滚三档 |

---

## 13. 迁移状态

状态属于发布记录，见 [CHANGELOG](CHANGELOG.md)。升级时按本节作为 ours 基线清单使用。

当前基座见 [ENGINE-NOTES](ENGINE-NOTES.md) 第 1 节。窗口行为见
[WINDOW-BEHAVIOR](WINDOW-BEHAVIOR.md)。

**已完成**

- 引擎层：libelectron/libadapter/libffmpeg + Chromium 资源族整体替换；
- 窗口页：`pages/Index`（承载 `WebNodeHandleWindow` + 墨迹/覆盖层/返回/状态栏）、
  `pages/WindowNode`（浏览器窗口返回 ladder）；
- 窗口模式：全屏触屏 ↔ 自由窗切换（布局/装饰/几何发布 + 每秒轮询 + 载入后重应用）；
- 能力适配器：Trash / Screenshot / PasteBoard / PopupWindow / Stylus / PdfInkWriter /
  NativeVideoOverlay / BackPressBridge / EngineFlags；
- 启动发布：Documents 目录、pandoc 目录、沙箱字段、系统字体（282 字族 + 沙箱拷贝 +
  指纹跳过 + 重试）、样式字体、主题字体、`fontScale`、键盘高度、`obsidian://` 深链队列；
- 入站：系统分享/打开方式（Share Kit + 启发式回退 + 合成拖放）；
- 运行锁：前台/后台随可见性释放与恢复（2026-12-30 回接 `WebAbility` 生命周期钩子；v40 迁移时这里曾漏接，见 [BACKGROUND-BEHAVIOR](BACKGROUND-BEHAVIOR.md)）；
- 渲染层：asar 补丁与 main 完全一致（rev233，含 readMode 缓存修复），含视频覆盖层引擎感知开关。

**已知遗留（下次或之后处理）**

- 全屏↔自由窗切换的布局收敛已改为 300ms 单发对账（旧 600/1800/3500ms 梯子已删）+ 每秒轮询（闲置退避 5s）；
  如仍有残留，考虑重建 ContentSlot；
- `PopupWindowAdapter` 子窗内容页用的是 `pages/NodeHandleSubWindow`，真机弹层体验待回归；
- `QuickLoginButtonComponent`：v40 `account_quick_login` HAR 已覆盖；`Login.ets` 和
  `AppWindow.ShowHuaweiQuickLogin` 绑定仍在（当前未在 Obsidian asar 找到调用）。
  “零 import”说法不成立，后续若删除须同时处理登录页与绑定，不能只删模块；
- `CloudSyncAdapter`：不迁（华为云同步已废弃）；
- `WindowShapeMachine` / `WindowDecorCapability` / `SurfaceReady` / `MessageBox`：旧引擎窗口绕行，
  确认不需要随迁；
- 性能：V8 JIT 默认开启，无需应用层开关；ArkTS AOT 属实验项；
- 结构性（四轮审计建议，未排期）：形态判定收敛为单一注入服务（`ohsidianIsTouchTablet` 与
  `isTouchFormFactorStrict` 语义/默认值仍有分歧）、渲染层轮询改主进程 fs.watch 广播、
  首启字体可用性探测分块、跨进程模式文件读-改-写丢更新窗口。

**升级时最重要的三个动作**

1. 引擎层整组替换（so + Chromium 资源）；
2. `web_engine`/`electron` 壳三方合并，`git grep -n ohsidian` 核对所有定制；
3. 按 §7 回归矩阵逐项真机验收。
