# OHSidian {{VERSION}}

{{PRE_RELEASE_RISKS}}

构建提交：`{{COMMIT}}`

[Obsidian](https://obsidian.md) 的非官方 HarmonyOS 移植版：在 HarmonyOS **平板 / 2in1 电脑**上直接运行原版 Obsidian。

仅支持平板与 2in1 电脑；手机不在支持范围。HAP 清单声明 `phone` 是为了让普通平板获得系统多窗口入口，手机界面与引擎适配尚未完成，安装成功不代表可用。

## 下载

### HAP

{{HAP_TABLE}}

### 本地安装 APP（Developer ID）

{{APP_TABLE}}

GitHub Release 以 `.app.zip` 提供 HarmonyOS PC / 2in1 的本地安装 APP，每个 zip 内只有
一个 `.app`；下载后先解压，再安装 `.app`。`.app` 容器和包内 HAP 都使用 Developer ID
证书与 Profile 签名。OSCA 镜像目录中提供解压后的 `.app`。安装要求：HarmonyOS PC
7.0.0.130 SP7+、应用市场 7.10.1.300+（MatePad Edge 不支持）；首次安装前在
“设置 > 隐私和安全 > 高级”打开“允许来自非应用市场的应用”。

同一版本提供两种桌面图标：**OHsidian 图标版**（本移植版专属）与 **Obsidian 官方图标版**，功能完全一致，按喜好任选其一即可。

## 安装与签名

HAP 是否可直接安装取决于文件名：含 `unsigned` 的需要自行签名，含 `signed` 的已由项目证书签名（如果证书与你的设备不匹配，仍需重签）。

本地安装 APP 的 `.app` 容器和其中的 HAP 都使用 Developer ID 证书/Profile 签名。

推荐使用图形化工具完成签名安装：

1. **HoKit** —— 一站式 HarmonyOS NEXT 应用开发辅助工具，支持应用解析、重签名与一键安装：<https://github.com/yabi-zzh/HoKit>
2. **小白调试助手**（原 Auto-Installer）—— 基于 OpenHarmony HDC 工具链的图形化安装器：<https://github.com/likuai2010/auto-installer>

也可以使用 DevEco Studio 手动签名后安装，详细步骤见 [docs/RELEASE.md](https://github.com/PCFXPCFX/OHSidian/blob/{{TAG}}/docs/RELEASE.md)。

## 本版更新

完整变更见 [CHANGELOG](https://github.com/PCFXPCFX/OHSidian/blob/{{TAG}}/docs/CHANGELOG.md)。

## 校验值

下载后建议先核对文件完整性：

- Linux / macOS / Git Bash：`sha256sum -c SHA256SUMS.txt`
- Windows PowerShell：`Get-FileHash .\OHSidian-v{{VERSION}}-*.hap -Algorithm SHA256`
- Windows PowerShell（本地安装 APP）：`Get-FileHash .\OHSidian-v{{VERSION}}-*.app.zip -Algorithm SHA256`

SHA-256：

```
{{SHA256}}
```

MD5：

```
{{MD5}}
```

## 支持项目

如果这个项目对你有帮助，点亮 **Star** 就是对作者最大的鼓励 ⭐

<https://github.com/PCFXPCFX/OHSidian>
