# 鸿蒙开发环境搭建指南(新手向)

目标:让 OHsidian 在你的 Windows 电脑上能构建,并安装到你的华为平板上调试。

---

## 第 0 步:准备华为开发者账号

1. 打开 https://developer.huawei.com/consumer/cn/ 注册并**实名认证**(免费,
   但签名调试必须要有)。

## 第 1 步:安装 DevEco Studio

DevEco Studio 是华为官方 IDE(基于 IntelliJ 平台,和 Android Studio 类似)。

1. 下载地址:https://developer.huawei.com/consumer/cn/deveco-studio/
   (选 Windows 64 位,建议最新版本,需支持 **HarmonyOS 6.1.1 (API 24)** 的 SDK)
2. 双击安装包一路 Next,勾选"添加到 PATH"和"创建桌面快捷方式"。
3. 首次启动按向导完成:
   - 导入/新建设置(选 Do not import settings 即可)
   - **登录华为开发者账号**(右上角头像图标,后面自动签名要用)
   - 在 **Settings > HarmonyOS SDK** 里确认勾选了 HarmonyOS SDK,
     API 版本选 **6.1.1(24)**(项目 targetSdkVersion 就是它),点 Apply 等待下载完成。

> 项目要求 Node.js 18+,DevEco Studio 自带 Node,无需单独安装。

## 第 2 步:打开项目并补齐本地配置

仓库里有两个文件**故意不提交**(含个人信息/密钥),需要你本地生成:

### 2.1 build-profile.json5(签名配置)

1. `File > Project Structure > Project > Signing Configs`,勾选
   **"Support HarmonyOS"** 和 **"Automatically generate signature"**。
2. 确保已登录开发者账号,点 **Sign in** 后 DevEco 会自动生成调试证书/Profile,
   自动写出 `build-profile.json5`。
3. 如果想手动配置,参考仓库里的 `build-profile.example.json5`。

> 注意:项目的 `bundleName` 是 `com.mikannqaq.obsidian`(原作者的包名)。
> 本地调试签名不校验包名归属,**可以直接构建安装**;
> 只有要发布到应用市场 / 使用华为 AGC 服务时才需要改成你自己注册的包名。

### 2.2 华为云 / AGC 配置(本移植版 已移除,无需配置)

本移植版 已完全移除华为云相关功能(云同步 / 华为账号一键登录 / AGC 初始化),
**不需要** agconnect-services.json,构建与运行均无涉及。原上游的
配置说明已随功能移除。

## 第 3 步:构建

> **obsidian.asar 需在首次构建前手动生成**:仓库不包含 `obsidian.asar`(它是官方
> 签名产物加运行时补丁)。hvigorfile 当前不再自动调用生成钩子,请先执行
> `node scripts/update-obsidian.mjs --repatch`(从官方源下载、校验 SHA-256 与 RSA
> 签名并注入补丁,约 27 MB,一次性),或执行 `node scripts/ensure-obsidian-asar.mjs`。
> 无法直连 GitHub 时,把官方 `obsidian-<版本>.asar.gz` 放入 `scripts/.tmp-update/`
> 后再执行上述命令,管线总是校验哈希与签名。升级内核同样执行 `update-obsidian.mjs`。

DevEco Studio 里:**Build > Build Hap(s)/APP(s) > Build Hap(s)**。
成功后产物在 `electron/build/default/outputs/default/*.hap`。

命令行方式(可选):

```bash
hvigorw assembleHap --mode module -p product=default
```

## 第 4 步:平板上安装调试

1. **平板开启开发者模式**:
   `设置 > 关于平板电脑 > 版本号` 连点 7 次 →
   `设置 > 系统和更新 > 开发人员选项` → 打开 **USB 调试**。
2. 数据线连接电脑,平板上弹窗允许调试。
3. DevEco Studio 顶部设备选择器里应能看到你的平板(也可用 `hdc list targets` 验证)。
4. 点绿色 **Run ▶** 按钮 → 自动签名、安装、启动。
5. 看日志:底部 **Log** 窗口,可按标签过滤(`WebAbility`、`EngineFlags`、`ohos` 等)。

## 第 5 步:验证本次修改的效果

| 修改点 | 预期现象 |
|--------|---------|
| Obsidian 1.15.1 | 启动后 `帮助 > 关于` 显示 1.15.1;若启动异常,回滚命令见 docs/CHANGES-2026-09.md |
| 触屏模式跟随系统 | 平板切到 PC 窗口模式后界面自动变桌面布局;命令面板可手动切换("OHSidian: 切换触屏模式") |
| 触摸触发范围 | 按钮更容易按中;若还难按,把 ohsidian-flags.json 的 touchSlopDistance 调大(见 docs/CHANGES-2026-09.md) |
| 触屏模式 | Ctrl+Shift+P 或侧栏命令面板搜"触屏"或 "touch mode",执行后切换为移动布局 |

## 第 6 步:远程仓库与分支追踪

本仓库是 fork 结构,两个 remote:

| remote | 地址 | 用途 |
|--------|------|------|
| `origin` | `git@github.com:PCFXPCFX/OHSidian.git` | 自己的仓库:推分支、推 tag、发版资产 |
| `upstream` | `git@github.com:HanversionOvO/OHSidian.git` | 原作者仓库:只 fetch,用来同步上游改动 |

分支追踪(已配置,新克隆的机器照做一遍):

```powershell
# 每个工作分支都追踪 origin 上的同名分支
git config branch.main.remote origin
git config branch.main.merge refs/heads/main
git config branch.rebase/electron-oh40.remote origin
git config branch.rebase/electron-oh40.merge refs/heads/rebase/electron-oh40
# 裸 git push 推当前分支到 origin 的同名分支(首次会自动创建)
git config push.default current
# 同步上游时顺手清掉已删除的分支
git config remote.upstream.prune true
```

首次推送(远程还没有该分支时 `git status` 会显示 `[gone]`,属正常):

```powershell
git push -u origin rebase/electron-oh40   # 迁移分支
git push origin main                      # 主分支
```

同步原作者仓库的改动(可选,注意本仓库已大幅定制,rebase 冲突要人工判断):

```powershell
git fetch upstream
git log --oneline HEAD..upstream/main     # 先看上游多了什么
git rebase upstream/main                  # 只在自己的工作分支上做
```

> 注意:CI/agent 环境里没有 GitHub 的 SSH 私钥(`Permission denied (publickey)`),
> 推送和打 tag 必须在有凭据的机器上执行。

## 常见问题

- **hvigor 下载依赖很慢**:Settings > Build 找到 Hvigor 配置,可在
  `hvigor/hvigor-config.json5` 里配国内镜像(华为官方 mirror)。
- **签名失败 `sign tool` 报错**:删除 `~/.ohos/config` 下的调试证书缓存后,
  在 Signing Configs 里重新自动生成。
- **`hvigor WARN: Will skip sign` / 自动签名失败**:这条只是"没签名,产物是
  unsigned HAP"(装不上、云测试也传不了)。自动签名要连 AGC 接口,常见拦路是
  **代理配置**:Settings > Appearance & Behavior > System Settings >
  HTTP Proxy 里若用了 PAC,SOCKS/PAC 地址要填完整 URL;国内直连一般选
  **No proxy** 更省事。改完再回 Signing Configs 点 Apply,成功后
  `~/.ohos/config` 会新增 `default_OHobsidian_*.p12/.cer/.p7b`,
  `build-profile.json5` 的 `material` 会自动回填。
- **安装到一半失败**:卸载旧的 OHsidian(com.mikannqaq.obsidian)再装,
  因为签名不一致时系统会拒绝覆盖安装(旧版数据先备份 Vault)。
- **DevEco 版本太旧没有 API 24 的 SDK**:升级 DevEco Studio(6.1.1 起提供
  API 24),或临时把 build-profile 里的 targetSdkVersion 降回已支持的版本
  (闭源中间层按 API 22 验证过,降级后需真机回归)。
- **云测试报"仅支持 compatibleSdkVersion 小于等于 23 的应用"**:云真机只认
  `compatibleSdkVersion <= 23`(API 22 = `6.0.2(22)`、23 = `6.1.0(23)`、
  24 = `6.1.1(24)`);本项目固定 `6.0.2(22)`,`targetSdkVersion` 可保留 24。
  改完须重新构建,让 HAP 里的 `minAPIVersion` 变为 `60002022`。
