# OHSidian {{VERSION}}

[Obsidian](https://obsidian.md) 的非官方 HarmonyOS 移植版：在 HarmonyOS **平板 / 2in1 电脑**上直接运行原版 Obsidian。仅支持平板与 2in1，暂不支持手机。

> 目标系统 HarmonyOS 6.0.2+（compatible API 22 / target API 24）。反馈请提 [Issue](https://github.com/PCFXPCFX/OHSidian/issues)。

## 下载

{{HAP_TABLE}}

- `unsigned` 需自行签名，`signed` 可直接安装；两种桌面图标功能完全一致。
- 签名与安装：[小白调试助手](https://github.com/likuai2010/auto-installer) · [HoKit](https://github.com/yabi-zzh/HoKit) · [手动步骤](https://github.com/PCFXPCFX/OHSidian/blob/main/docs/RELEASE.md)

## 本版更新

- **页面样式弹窗**：下拉 / 日期 / 颜色统一使用 Obsidian 菜单层，跟随主题；默认开启，可在设置中一键「恢复系统默认弹窗控件」。
- **启动与窗口**：SurfaceReady 事件化、就绪发布后移；补齐窗口监听注销、字体指纹跳过与 last-active 缓存。
- **手写与稳定性**：受阻提示不再被「减少提示」静音；pandoc 路径/锁、窗口状态机、弹层边界与焦点等审计项修复。
- 完整清单见 [CHANGELOG](https://github.com/PCFXPCFX/OHSidian/blob/main/docs/CHANGELOG.md)。

## 校验

下载后建议核对 `SHA256SUMS.txt` / `MD5SUMS.txt`：`sha256sum -c SHA256SUMS.txt`（Windows：`Get-FileHash .\OHSidian-v{{VERSION}}-*.hap -Algorithm SHA256`）。

<details><summary>SHA-256</summary>

```
{{SHA256}}
```

</details>

<details><summary>MD5</summary>

```
{{MD5}}
```

</details>
