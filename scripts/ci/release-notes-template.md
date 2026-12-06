# OHSidian {{VERSION}}

[Obsidian](https://obsidian.md) 的非官方 HarmonyOS 移植版：在 HarmonyOS **平板 / 2in1 电脑**上直接运行原版 Obsidian。

仅支持平板与 2in1 电脑：Electron 应用受平台限制，无法在手机上运行。

## 下载

{{HAP_TABLE}}

同一版本提供两种桌面图标：**OHsidian 图标版**（本移植版专属）与 **Obsidian 官方图标版**，功能完全一致，按喜好任选其一即可。

## 安装与签名

HAP 是否可直接安装取决于文件名：含 `unsigned` 的需要自行签名，含 `signed` 的已由项目证书签名（如果证书与你的设备不匹配，仍需重签）。

推荐使用图形化工具完成签名安装：

1. **HoKit** —— 一站式 HarmonyOS NEXT 应用开发辅助工具，支持应用解析、重签名与一键安装：<https://github.com/yabi-zzh/HoKit>
2. **小白调试助手**（原 Auto-Installer）—— 基于 OpenHarmony HDC 工具链的图形化安装器：<https://github.com/likuai2010/auto-installer>

也可以使用 DevEco Studio 手动签名后安装，详细步骤见 [docs/RELEASE.md](https://github.com/PCFXPCFX/OHSidian/blob/main/docs/RELEASE.md)。

## 本版更新

- **页面样式弹窗**：下拉 / 日期 / 颜色统一使用 Obsidian 菜单层，跟随主题；默认开启，可在设置中一键「恢复系统默认弹窗控件」。
- **启动与窗口**：SurfaceReady 事件化、就绪发布后移；补齐窗口监听注销、字体指纹跳过与 last-active 缓存。
- **手写与稳定性**：受阻提示不再被「减少提示」静音；pandoc 路径/锁、窗口状态机、弹层边界与焦点等审计项修复。
- 完整清单见 [CHANGELOG](https://github.com/PCFXPCFX/OHSidian/blob/main/docs/CHANGELOG.md)。

## 校验值

下载后建议先核对文件完整性：

- Linux / macOS / Git Bash：`sha256sum -c SHA256SUMS.txt`
- Windows PowerShell：`Get-FileHash .\OHSidian-v{{VERSION}}-*.hap -Algorithm SHA256`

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
