# 手机适配实验结论

> 日期：2026-12-28。状态：**实验已关闭，全部实验代码与构建产物已回撤**；
> 当前 `main` 不包含本报告的临时修复或手机启动参数。本文记录可复用的结论，
> 供后续壳层修复或 Electron-OH 上游适配使用。

## 1. 结论摘要

1. **当前阻断不在 NodeHandle 的两个字段初始化调用。** 最小 HAP 只执行
   `getNativeContext(0)` 与 `new NodeContent()`，在参考手机上可以稳定启动。
   不能再用“手机 ArkUI native 构造必崩”解释当前闪退。
2. **发现并验证了一处真实的 JS 异常退出。** 手机 `loadContent` 回调内
   `setWindowTitleButtonVisible` 同步抛 801，而该调用在现有 `try` 之外；
   系统以 `RuntimeError` / `Js Error` 终止进程（退出码 254）。这是可修的壳层缺陷，
   已由真机日志确认；**修复后能越过启动回调，但仍不能显示页面**。
3. **最终可见阻断是 Electron-OH 的多进程架构与手机能力不匹配。** 手机明确返回
   `16010004 NCP_ERR_MULTI_PROCESS_DISABLED`，Ark 子进程回退返回 `801`；
   在真实 NodeHandle 已接通、`runBrowser` 已执行后，GPU 与 NetworkService
   子进程仍无法启动。OpenHarmony 26 SDK 的 `childProcessManager` 类型注释明确写明
   这些子进程接口只在 PC、2in1、平板可用。
4. **用 Chromium 单进程参数绕行没有走通。** 手机追加
   `--single-process --in-process-gpu` 时进程内 EGL 初始化失败，随后
   `Chrome_InProcRe` 线程 `SIGTRAP`；改成
   `--single-process --disable-gpu` 后 EGL 报错消失，但仍在同一线程
   `SIGTRAP`、`Cpp Crash`、退出信号 5。未取得 faultlog，具体断言位置未知。
5. **手机适配需要引擎层工作，不是继续调壳层参数或重新打包能解决的。**
   未证明 SoC 与 `libelectron.so` 不兼容；相反主进程能初始化 NodeHandle、加载
   Electron/Chromium 与 `main.js`。目前的失败点是手机不提供子进程能力，而现有
   引擎及尝试过的单进程参数尚不能在手机完成 renderer 初始化。不要发布“支持手机”。

## 2. 基线

- 起点：`main` 的 `7a7f619af38625974214755afca83b7e1ca75f98`；实验分支为一次性
  `experiment-phone-nodehandle-demo`，已删除。
- 应用基线：`2.5.0 / 2050099`；Obsidian 1.16.2；渲染补丁 rev 254。
- 引擎基线：Electron-OH v40.0.1（`40.0.1-release`），Chromium 144.0.7559.76，
  Node 24.11.1；三只原生库位于 `electron/libs/arm64-v8a/`，其中
  `libadapter.so` SHA-256 前缀 `d6ab5617`，`libelectron.so` 前缀 `3afb8387`。
- 工具链：DevEco Studio SDK 26.0.0.105；debug 签名复用了
  `com.mikannqaq.obsidian` 的现有调试 Profile。实验包因此会覆盖升级原应用，
  不能与 OHsidian 同时安装。
- 真机日志来源为用户提供的 hilog 摘录；没有取得可定位断言帧的 faultlog。
  参考资料保留在本机，不提交原始设备日志、账号或设备标识。

## 3. 实验阶梯与证据

| 轮次 | 变量 | 真机结果 | 证据 |
|---|---|---|---|
| 最小 NodeHandle 探针 | 仅 `getNativeContext(0)` + `new NodeContent()`，单页，无引擎 | 可启动并保持显示 | 用户真机报告；未附 hilog。只排除这两项组成的字段初始化组合 |
| `.1` | 换成真实 `WebAbilityStage`、`WebAbility`、`WebNodeHandleWindow`、三只原生库和完整引擎资源 | 启动闪退 | `WebAbility.ets:789` 同步抛 `setWindowTitleButtonVisible` 801，`RuntimeError`、`PROCESS_KILL reason=Js Error`，退出码 254；尚未到 `runBrowser` |
| `.2` | 给启动处的标题三键调用加独立 `try/catch` | 不再闪退，弹权限询问，但白屏 | `WebNodeHandleWindow aboutToAppear` 的 ID 为空；`OnContentLoaded` 报 `Ability not found:`；`RunBrowser` 已启动；GPU/NetworkService 子进程失败 |
| `.3` | 实验页补 `LocalStorage.getShared()` + `@Entry(storage)`，并保留 `CustomChildProcess` | 仍白屏 | 日志确认 `aboutToAppear browser1`、`set current active window:browser1`、`RunBrowser out g_initialized: 1`；但子进程仍失败：原生 `16010004`，Ark 回退 `801` |
| `.4` | 手机追加 `--single-process --in-process-gpu` | 闪退 | 参数确实进入 `RunBrowser`，子进程错误消失；`OpenGLWrapper` 报 EGL 初始化失败，`Chrome_InProcRe` 线程 `SIGTRAP`，系统记录 `Cpp Crash` |
| `.5` | 手机改为 `--single-process --disable-gpu` | 仍闪退 | EGL 报错消失，但 `DfxSignalHandler signo(5)`、线程 `Chrome_InProcRe`、`PROCESS_KILL reason=Cpp Crash`、`appspawn exit with signal:5` |

补充说明：

- `.2`、`.3` 的白屏还暴露出实验最小页自己的两处遗漏：没有连接
  `LocalStorage.getShared()`，以及没有保留 `CustomChildProcess`。完整应用原页面本来
  就有这两项，因此它们不是对原应用缺陷的发现；`.3` 的事实也证明仅把
  `CustomChildProcess` 编进字节码并不能越过手机的多进程限制。
- `.5` 同时出现 `2DGraphics: LoadFromTypeface ... not variable font!`，这是文本字体
  回退提示，与 `SIGTRAP` 无关，不能拿来当根因。
- `napi_unwrap fail`、目录权限 801、`profile=other`、`ResourceManager` 缺主题/字体等
  都是已观察到的非本次致死死因日志；其中 `profile=other` 仍是后续要修的 G3，
  但不会在当前阶段让进程 `SIGTRAP`。

## 4. 关键源码与 SDK 证据

- 基线 [WebAbility.ets](../web_engine/src/main/ets/ability/WebAbility.ets) 第 789 行：
  `window.setWindowTitleButtonVisible(...)` 位于后面的 `try` 之前。手机进入
  `isPadNormalModel() === false` 分支时，该 API 同步抛 801。后续
  `ohsidianHideCaption` 中逐个 setter 的 `try/catch` 并没有覆盖启动路径这一行。
  修复方向是给启动调用独立捕获并记日志；运行时其它装饰 setter 的守卫保持不变。
- [CmdArgsHelper.ets](../web_engine/src/main/ets/utils/CmdArgsHelper.ets) 基线只为
  tablet 添加 `--in-process-gpu`；实验曾仅对 phone 加单进程参数并以
  `RunBrowser arg:` 日志确认生效，不能把“参数没有传进去”当失败原因。
- OpenHarmony 26 SDK：
  - `native/sysroot/usr/include/AbilityKit/native_child_process.h`：
    `NCP_ERR_MULTI_PROCESS_DISABLED = 16010004`。
  - `ets/api/@ohos.app.ability.childProcessManager.d.ts`：
    `startArkChildProcess` 与 `startNativeChildProcess` 的注释均写明只在
    PC/2in1/平板可用，其它设备返回 801。手机日志的 `16010004` → 回退 `801`
    与此一致。
- `.4` 的证据同时包含 EGL 失败与 `SIGTRAP`；`.5` 去掉进程内 GPU 后 EGL 报错消失
  但崩溃不变，说明**单进程 renderer 本身不可用**，不能再用“只是 GPU 不兼容”解释。

## 5. 后续建议

1. **保持支持边界。** 在引擎具备手机可用路径前，不发布手机包、不把“已适配手机”
   写进 README/Release。`electron` 模块的 `deviceTypes` 仍保留 `"phone"`，
   因为它同时是普通平板分屏/悬浮资格（Issue #3）的开关；不要为撤回手机支持直接
   删除它。
2. **优先走上游/引擎源码。** 向 Electron-OH 反馈“HarmonyOS 手机禁用
   childProcessManager，原生和 Ark 子进程均不可用；单进程渲染器 `SIGTRAP`”这一
   组合问题。后续需引擎提供手机可用的渲染/进程架构，或在官方支持下确认可用的
   单进程路径；壳层或打包侧没有已验证的替代方案。
3. **先补齐证据再继续。** 若后续拿到 `.5` 同次崩溃的 faultlog（`/data/log/faultlog/`，
   含 `Chrome_InProcRe` 的 `SIGTRAP` 栈），先确定是哪条 Chromium 断言，再决定是否
   值得继续尝试；不要继续盲加 `--disable-gpu-*` 等开关。可先用 SDK 26 的
   `childProcessManager.isArkChildProcessSupported()` /
   `isNativeChildProcessSupported()` 在手机做能力探测，避免把平台限制误判为壳层 bug。
4. **独立处理已验证可修的壳层项。** 启动 801 的三键调用捕获、G3 的 phone 形状机
   profile、G1/G2/G4 及权限裁剪可作为后续小提交分别做；它们都不能替代引擎层
   多进程阻断的解决。改这些项时按仓库门禁逐项加断言，`standard` 压缩保持开启。

## 6. 回撤记录

- 已切回 `main`（`7a7f619`），原工作区自带的未跟踪 `docs/BUG-BACKLOG.md` 保留。
- 已删除一次性分支 `experiment-phone-nodehandle-demo`（删除前尖端 `23194f0`）；
  该分支上的最小探针、801 捕获、实验页接线、`CmdArgsHelper` 单进程参数、
  `verify-release` 断言及 CHANGELOG/ENGINE-NOTES 修改均未合入 `main`。
- 已删除实验目录、全部本地 HAP、校验和清单、Hvigor 构建缓存和签名验证临时代码；
  不保留可安装实验包，避免误装或误发。
- 当前对 `main` 的唯一改动是本文及文档索引链接。本报告不是“手机已修复”的发布说明。
