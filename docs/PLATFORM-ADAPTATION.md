# 平台能力差异

> 本文记录鸿蒙平台与桌面平台的能力差异，以及当前的适配结论。
> 逐轮排查过程见 `archive/ELECTRON-UPGRADE-PHASE0.md`。
> 代码与本文冲突时，以代码为准。


## 一、平台判定分支

| # | 依赖点 | 原文 | 鸿蒙上的后果 | 适配建议 |
|---|--------|------|--------------|----------|
| A1 | `hasPhysicalKeyboard` 启动时被置 true | `rd.isDesktopApp=!0,rd.isDesktop=!0,rd.hasPhysicalKeyboard=!0` | **只在桌面模式成立**：触摸模式的 `EmulateMobile` 分支（唯一子串 `rd.hasPhysicalKeyboard=!1,o.addClass("emulate-mobile")`）已自行改成 false。真正暴露的只剩"桌面模式 + 无物理键盘"（2in1 拆掉键盘） | 不建议改；若要做，用 `inputDevice.getDeviceList()` 取真值，且只在桌面模式判断 |
| A2 | `isPhone` 由**视口** `matchMedia` 判定 | `rd.isTablet=i.matches,rd.isPhone=!i.matches`，`i=window.matchMedia("(min-width:600px) and (min-height:600px)")`；该段**只在触摸模式的 EmulateMobile 分支里执行** | 桌面模式 `isPhone` 恒 false；触摸模式下按视口宽高判 tablet/phone，小窗触摸会被判成 phone 布局 | 目前无实际症状，观察为主 |
| A3 | 更新链接硬拼平台 | `app.js@1170582`：`"win32"===t?"win":"darwin"===t?"mac":"linux"` | "检查更新"给出 linux/x64 安装包链接，鸿蒙上无法安装（当前更新器已禁，影响小） | 返回 HAP 下载页或官网 |
| A4 | ctime 假设 | `app.js@3710117`：`"win32"!==pne&&"darwin"!==pne` | 文件时间戳分支按 Linux 走，优先级低 | 暂不处理 |
| A5 | 插件 `require` 被移动模拟门控（**已修，2.0.1**） | `loadPlugin` 的 shim：`a=document.body.hasClass("emulate-mobile")`，命中时白名单（仅 `obsidian` + CodeMirror 6 + Lezer）之外的模块一律 `null` | 触屏模式下凡顶层 `require` Node 模块的插件直接抛错 →「插件加载失败」；懒加载的则设置页空白。**本移植的渲染层有完整 Node**（内核自己就用 `window.require` 取 `fs`/`electron`），`null` 是纯策略误判 | 已把判据常量化为 `a=!1`（保留白名单优先），触屏模式与桌面模式插件语义一致；`verify-asar` 有正/负断言。布局侧的 `isMobile/isTablet/isPhone` 分支不受影响 |
| A6 | 应用内 execve 外部二进制被内核拒绝（**诊断已修正，第 215/216 轮**） | 诊断面板三候选：`.../Cellar/pandoc/3.12.1/bin/pandoc` 文件层全绿却 `EPERM`；`.local/share/pandoc` `ENOENT`；`harmonybrew/Cellar/pandoc` `EACCES`（目标是目录） | 旧探针模板只有 ENOENT/EACCES/ENOEXEC/ETXTBSY/超时，`EPERM` 落到"能启动但退出码非零"的兜底句 → 误报"问题在这个程序内部"；目录目标被误报成 SELinux/沙箱拒绝 | 已补 `EPERM` 分支（强制代码签名 + 应用执行域裁决，路径/chmod/调用方式均无效，应用层无解：HNP 随包或 HiShell）与 `isDirectory()` 特判（给出正确写法 `<keg>/<版本>/bin/pandoc`，并跳过无意义的 execve 实测）。第 216 轮再把 `EACCES` 按文件层证据分化（缺执行位/X_OK → `exec-eacces-perm`，**可修**）、只对绝对路径实测、shell 侧改 argv 传参，并在报告顶部给「结论汇总」+ HiShell 自证与「导出 Markdown 到电脑端转换」两步绕行。能力出路本身是产品决策（HB-1） |

## 二、引擎能力

| # | 依赖点 | 原文 | 后果 | 建议 |
|---|--------|------|------|------|
| B1 | ~~`@electron/remote` 兜底对象只有两个键~~ **不成立** | 包装层确有 `remote={initialize,enable}` 两键兜底，但 `@electron/remote` **整包已随 HAP**（`resfile/resources/app/node_modules/@electron`） | 不会走到那个兜底 | 无需处理 |
| B2 | 剪贴板按 electron 主版本分支 | `app.js@757916`：`mf<40?electron.clipboard:electron.remote.clipboard` | 我们把版本钉成 28.2.3 → 只走渲染层 `clipboard`，若兼容层只镜像 remote 侧则复制失效 | 实测后统一走 remote |
| B3 | ~~`app.relaunch()` 无实现~~ **不成立** | 引擎已实现：`ElectronAppAdapter.relaunch()` → `applicationContext.restartApp(want)`，并把 `electronRelaunchArgs` 透传 | 剩下的风险只是上游 `app.relaunch(); app.quit()` 的顺序——quit 可能把刚发起的重启关掉 | 若要修，只调整调用顺序/屏蔽随后的 quit |
| B4 | 麦克风权限只预检 macOS | `app.js@3146503` | 鸿蒙拒权不弹提示，录出空文件 | 接 `abilityAccessCtrl` |
| B5 | 回收站语义 | 包装层 `main.js:150-192` 用 vault `.trash` 重命名替代 `shell.trashItem` | 与"系统回收站"设置不一致 | 已在文档说明，暂不动 |
| B6 | 外部链接外呼走隐式 Want（**已升级，第 215 轮**） | `ExternalProtocolAdapter.openExternal`：`startAbility(want, FLAG_START_WITHOUT_TIPS)` | http/https 缺少"没有匹配应用时的浏览器兜底"与域名校验（官方自 API 12 推荐的入口不是它） | 已改 `context.openLink(url, {appLinkingOnly:false})`，失败/不支持时回落到原隐式 Want；`mailto`/`tel`/`obsidian` 属 Deep Linking，保持 `startAbility` |

> 未找到：`trafficLightPosition` / `titleBarOverlay` / `windowControlsOverlay` / `setWindowOpenHandler` 在 `app.js` 中都不存在；`setVibrancy` 只在 darwin 分支。

## 三、CSS 变量与类

| # | 依赖点 | 原文 | 后果 | 建议 |
|---|--------|------|------|------|
| C1 | `-webkit-app-region` 共 32 处 | `app.css:4138/4150` 等；`.mobile-toolbar` 也在其中 | 见下方"矛盾记录" | 已对工具栏做 no-drag（第 175 轮） |
| C2 | 折叠箭头只在 hover 显形 | `app.css:7928-7936`：`opacity:0` + `@media (hover:hover){:hover{opacity:1}}` | 触摸设备恒定 `opacity:0` → 折叠按钮点不到；同类 hover 媒体查询共 149 块 | 触摸端常显 |
| C3 | 分栏分隔条过窄 | `app.css:2198`：`--divider-width:1px; --divider-width-hover:3px` | 手指无法命中 1–3px | 触摸端 ≥12px |
| C4 | 自绘滚动条 | `app.js@3884513` + `app.css:9654`：非 mac 加 `styled-scrollbars` | 滚动条宽度参与布局，与移动 overlay 语义不符 | 触摸模式跳过该类 |

## 四、输入与手势

| # | 依赖点 | 原文 | 后果 | 建议 |
|---|--------|------|------|------|
| D1 | 长按→`contextmenu` | ~~`rd.isIosApp&&…dispatchEvent(new MouseEvent("contextmenu"…))`~~ | **原判断错误（第 178 轮更正）**：用户实测长按能唤出右键菜单 | 见下方"更正" |

> **更正（第 178 轮，两次迭代后）**：
> - **事实**：`app.js` 里**唯一**的"长按→contextmenu"实现确实只有 iOS 那一条（`rd.isIosApp && … dispatchEvent(new MouseEvent("contextmenu"))`）。全文件另有 5 处合成 `contextmenu`，都与长按无关；我们的补丁里 `contextmenu`/`longPress` 命中数为 0。
> - **但真机长按确实能出菜单**：来源是**引擎**——ArkTS 已把 PanGesture/PinchGesture 转发进引擎（`WebWindowNode.ets:187-214`），引擎识别出长按后由 Blink 派发 DOM `contextmenu`，命中桌面那套 `on("contextmenu", ".nav-file-title…", openFileContextMenu)`。
> - **因此不要按本条去改**：把条件换成 `isMobile`/OHOS 会造成**双触发**（引擎一次 + Obsidian 一次），还会引入 `-webkit-touch-callout:none` 与 800/1200ms 的手势竞争（引擎约 500ms 就认）。结论：保持现状，本条移出清单。
| D2 | 中键/修饰键语义 | `app.js@1133443`：`1===e.button?"tab":isModifier(t,"Mod")…` | 中键新标签、Ctrl 点击、Alt 拆屏、Shift 连选全不可用 | 补长按菜单/多选入口 |
| D3 | 缩放只认 wheel | `app.js@1727661`、`@2418740` | 图片/Canvas/图谱无法双指缩放 | 合成 pinch → scale |
| D4 | Ctrl+滚轮字体缩放 | `app.js@3101987` | 触摸不可用（系统档已由 fontScale 补丁覆盖，用户手动缩放失效） | 设置项接 `fontScaleOverride` |

## 五、弱沙箱

### 5.1 权限事实

| 权限 | 授予方式 | 级别 | 作用 |
| --- | --- | --- | --- |
| `ohos.permission.CUSTOM_SANDBOX` | 系统授予，无弹窗 | `system_basic`（受限权限） | 允许应用域内执行非系统签名产物 |
| `ohos.permission.READ_WRITE_USER_FILE` | 系统授予，无弹窗 | `system_basic`（受限权限） | 被执行的程序可读写用户家目录 |

两条权限的授予都取决于签名 profile 的 ACL 列表，没有用户授权弹窗。

### 5.2 生效条件

1. `electron/src/main/module.json5` 声明两条权限，执行 `node scripts/weak-sandbox.mjs apply`；
2. 签名 profile 的 ACL 含同两条权限；
3. 重新构建并重签 HAP；
4. 设备 API 不低于 18；
5. 验证矩阵通过。

`READ_WRITE_USER_FILE` 在 DevEco 自动签名支持的 ACL 清单内。`CUSTOM_SANDBOX` 不在其中，
需要手动签名并向 AGC 申请受限权限，普通应用不保证获批。离线修改 profile 不可行，
profile 由 AGC 签名，改动一个字节即验签失败。

没有受限权限渠道时，弱沙箱不可得。发行包保持强沙箱，pandoc 执行需求改走随包 HNP
或服务端导出。

### 5.3 代码侧

| 部分 | 内容 | 位置 |
| --- | --- | --- |
| 清单开关 | `apply` / `revert` / `status`，幂等 | `scripts/weak-sandbox.mjs` |
| 运行时自检 | 启动时检查权限，把 `sandbox: weak\|strong` 写入模式文件，失败方向为 `strong` | `WebAbility` 沙箱字段发布 |
| 消费侧 | 诊断面板显示沙箱形态；弱沙箱下 pandoc 探针改查 noexec、损坏、架构 | `touch-mode.js` |

### 5.4 边界

弱沙箱放宽签名身份裁决，不改变文件系统隔离。被执行的程序仍受应用沙箱路径限制。

## 六、插件加载与 secretStorage

两类失败现象与对策：

| 现象 | 原因 | 对策 |
| --- | --- | --- |
| 弹出「插件加载失败」 | `main.js` 下载被截断，解析报错，插件启用失败 | 安装前完整性校验、代理重试、显式失败提示、错误落盘 |
| 无弹窗但设置页消失 | 设置页注册位于吞错的异步链末端；调用 `secretStorage` 时引擎缺实现，异常被 `.catch` 吞掉 | `safeStorage` 明文兜底；被吞异常写入日志 |

现场判别：有弹窗时查插件文件完整性；无弹窗但页面缺失时查 `secretStorage` 状态。

**安全边界（必须明确）：** 这里的 `safeStorage` 兜底是**明文**透传
（`isEncryptionAvailable()=false`、后端 `basic_text`），等价于内核移动端适配器语义。
密钥保存在应用私有目录，受应用沙箱保护，但**应用沙箱保护不等于加密存储**；不要把它
描述为"加密存储"或"安全存储"。用户可见说明在 设置 → 常规「插件密钥存储（明文）」，完整
取舍与后续方向见 [SECURITY](SECURITY.md) 第 2 节。

安装完整性校验要点：

1. 先下载后写盘，manifest 与 `main.js` 一起预取；
2. 用与加载相同的方式解析 `main.js`，空体或过短判为不完整；
3. 语法失败时经代理重试一次；
4. 失败即中止，不写任何文件，并给出明确提示；
5. 已安装的坏文件在启用失败时追加专用提示，与普通加载错误区分。

插件排查面：清单、加载状态、错误记录三项，见设置页「诊断」。

## 七、内核 1.15.1 与输入法桥面（2026-11-24）

## 八、鸿蒙 6/7 能力接入状态

依据内部审计（f7e9739 与 SDK 提升专项）逐条处理。API 版本以设备 `sdkApiVersion` 运行时判断。

| 编号 | 能力 | 版本 | 状态 |
| --- | --- | --- | --- |
| H6-01 | 窗口缩放跟随显示密度 | — | 未修，属引擎缺陷，见 [ENGINE-NOTES](ENGINE-NOTES.md) 第 2 节 |
| H6-02 | 子窗跟随父窗（`setRelativePositionToParentWindowEnabled`） | 20 | **已回退（`227daba`）**。引擎仍以绝对屏坐标 `setBounds`/`moveWindowToAsync` 定位子窗，相对定位会重基坐标系、与绝对坐标叠加造成弹层整体偏移（"多个窗口内容错乱"），未装机验证前不启用 |
| H6-03 | 窗口姿态模式（`isInWindowPostureMode`） | 26 | 不采纳。SDK 文档规定 `DESKTOP_MODE` 要求折叠屏半折叠与折痕区域条件；平板电脑模式不满足，继续使用 `window_pcmode_switch_status` |
| H6-04 | 窗口容器配色（`setWindowContainerColor`） | 20 | 未接。需要焦点与非焦点配色设计，`SET_WINDOW_TRANSPARENT` 权限暂时闲置，不影响功能 |
| H6-05 | 窗口模式与最小尺寸声明 | — | **部分恢复（Issue #3）**：EntryAbility、BrowserAbility、StatelessAbility、TaskManagerAbility 四个用户可见 Ability 显式声明 `supportWindowMode: ["fullscreen", "split", "floating"]`；HideKeeperAbility、`targetSdkVersion` 与最小尺寸保持 `227daba` 回退。声明值与官方缺省一致，菜单恢复和系统呈现路径仍待真机验证 |
| H6-06 | targetSdkVersion | — | **已回退到 `6.1.1(24)`（`227daba`）**，compatible 保持 `6.0.2(22)`。26.0.0 的 18 条行为变更（权限策略、EmbeddedComponent 获焦、Core File Kit 探测等）一条都未回归，提升时须先过回归矩阵 |
| H6-07 | 应用预加载（`appPreloadPhase`） | 20 | 未配置。需实测冷启动收益后再定阶段 |
| H6-08 | 外观服务（`uiAppearance`） | 20 | 未接。字体缩放与深浅色已有来源，`fontWeightScale` 当前无消费方 |
| H6-09 | 笔输入报点预测（C API） | 20 | 未接。点预测由渲染层自研，待引擎缩放缺陷修复后评估 |
| H6-10 | 闪控窗（`floatView`） | 26 | 机会项。需要 `FLOAT_VIEW` 权限，产品立项后再做 |
| H6-11 | 碰一碰精准分享 | 26 | 机会项。分享入口已就位，与「插入当前笔记光标」联动需产品排期 |
| H6-12 | 智能排序、知识检索、智能体技能 | 26 | 机会项 |
| H6-13 | 超级隐私模式状态查询 | 22 | 未接。置顶与防截屏仍需受限权限，隐私模式只解决提示层 |
| H6-14 | 最大化按钮置灰 | 20 | 未接。与全屏偏好存在语义重叠，优先级低 |
| H6-15 | 能力判断统一为 `canIUse` | — | 未做。现有 `sdkApiVersion` 数值守卫的语义在目标版本区间内明确，暂不批量替换 |

### 8.1 SDK 版本策略

三字段关系：`compatibleSdkVersion ≤ targetSdkVersion ≤ compileSdkVersion`。

| 字段 | 值 | 说明 |
| --- | --- | --- |
| compatibleSdkVersion | `6.0.2(22)` | 安装面下限，保持不变。云测试要求不超过 23 |
| targetSdkVersion | `6.1.1(24)` | H6-06 已回退到 24；26.0.0 的 18 条行为变更尚未回归 |
| compileSdkVersion | 由 DevEco 内置 SDK 决定（当前 26.0.0.105） | |

提升 targetSdkVersion 不改变旧设备的安装与运行，只影响新系统上的行为模式。
新 API 通过运行时判断获取，与 compatibleSdkVersion 无关。

回滚方式：CI 设置 `TARGET_SDK=6.1.1(24)` 重新出包。
