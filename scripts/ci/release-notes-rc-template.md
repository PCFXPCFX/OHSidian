# OHSidian {{VERSION}}

{{PRE_RELEASE_RISKS}}

构建提交：`{{COMMIT}}`

仅支持 HarmonyOS 平板 / 2in1 电脑，不支持手机。

## 下载

### HAP

{{HAP_TABLE}}

### 本地安装 APP（Developer ID）

{{APP_TABLE}}

`.app.zip` 解压后得到一个 `.app`；包内 HAP 使用 Developer ID 证书/Profile 签名，
外层是本地安装容器，不单独签名。仅支持 HarmonyOS PC / 2in1，首次安装前打开
“允许来自非应用市场的应用”。OSCA 镜像目录中提供解压后的 `.app`。

两种图标功能一致，任选其一。

## 安装与校验

`unsigned` 需自行签名，`signed` 已用项目证书签名；步骤见
[RELEASE.md](https://github.com/PCFXPCFX/OHSidian/blob/{{TAG}}/docs/RELEASE.md)。
校验见附件 `SHA256SUMS.txt` / `MD5SUMS.txt`；Windows 可用
`Get-FileHash .\OHSidian-v{{VERSION}}-*.hap -Algorithm SHA256` 和
`Get-FileHash .\OHSidian-v{{VERSION}}-*.app.zip -Algorithm SHA256`。

## 变更

完整变更见 [CHANGELOG](https://github.com/PCFXPCFX/OHSidian/blob/{{TAG}}/docs/CHANGELOG.md)。
