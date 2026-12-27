# OHSidian {{VERSION}}

OHSidian 是 [Obsidian](https://obsidian.md) 的非官方 HarmonyOS 移植版，支持平板与 2in1 电脑，不支持手机。

## 本版更新

- **Obsidian 1.16.2**：升级内核并同步全部适配补丁。
- **分屏与悬浮窗**：恢复普通平板的系统入口，保持触摸排版；修复顶部安全区、失焦后标签消失及顶部多余空白。
- **窗口边界**：普通平板触摸模式的分屏、悬浮窗也纳入越界钳制。

## 下载

### HAP

{{HAP_TABLE}}

### APP

{{APP_TABLE}}

两种桌面图标功能一致，任选其一。

## 安装

- HAP：`unsigned` 需自行签名；步骤见 [RELEASE.md](https://github.com/PCFXPCFX/OHSidian/blob/{{TAG}}/docs/RELEASE.md)。
- APP：解压 `.app.zip` 后安装 `.app`。
- 校验：下载后可使用附件 `SHA256SUMS.txt`。

推荐工具：

- [轻启商店](https://quietstart.store/)（原轻启安装器，含应用商城）
- [HoKit](https://github.com/yabi-zzh/HoKit)（内含付费功能）
- [小白调试助手](https://github.com/likuai2010/auto-installer)

构建提交：`{{COMMIT}}`

完整变更见 [CHANGELOG](https://github.com/PCFXPCFX/OHSidian/blob/{{TAG}}/docs/CHANGELOG.md)。

*验证边界：本轮真机验证覆盖普通平板触摸模式的悬浮与分屏；PC 模式、自由多窗和 2in1 的回归尚未完成。*
