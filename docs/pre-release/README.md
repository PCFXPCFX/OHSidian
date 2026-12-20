# 预发布（RC）方案

> 适用于本仓库的 RC 预发布。正式发布仍以 [RELEASE](../RELEASE.md) 为准；本文件只规定
> RC 的版本命名、tag、发布标记、门禁与转正规则。
>
> 本文件不写具体版本号、分支名和当前功能状态；这些以 `AppScope/app.json5`、实际 tag、
> `scripts/branch-scope.json` 与 CI 配置为准。

## 1. 版本号与 tag

目标正式版记为 `X.Y.Z`。RC 使用 semver 预发布后缀，编号从 1 开始递增：

| 发布 | tag | `versionName` | `versionCode` |
|---|---|---|---|
| RC | `vX.Y.Z-rc.N` | `X.Y.Z-rc.N` | `base + N` |
| 正式版 | `vX.Y.Z` | `X.Y.Z` | `base + 99` |

`base = X * 1000000 + Y * 10000 + Z * 100`，其中 RC 的 N 为 1..98。

- 同一目标版本内，RC 的 `versionCode` 必须逐次递增；正式版 `base + 99` 高于所有 RC，且
  低于下一个修订版本的基准 `base + 100`。
- 每个 RC 在 [AppScope/app.json5](../../AppScope/app.json5) 同步写入 `versionName` 与
  `versionCode`；tag 去掉前缀 `v` 后必须与 `versionName` 完全一致。CI 会校验提交值，不一致
  直接失败，不会自动改写。
- [docs/CHANGELOG.md](../CHANGELOG.md) 必须有与当前 `versionName` 一致的小节（如
  `## X.Y.Z-rc.N`），并写明 `versionCode`，满足版本漂移门禁。
- 已推送的 tag 不移动、不重打；需要修复时发布下一个 `rc.N`。
- 新算法只适用于本规则生效后创建的新 tag；历史已发布 tag 不重打，也不按新规则补发。
  本地开发用的 `app.json5` 构建号不改变 stable tag 的 `base + 99` 校验。

## 2. 分支与提交

- RC 在本次实际发布的分支上提交并打 tag，tag 必须指向已经推送、且完成门禁的提交；不新开
  release 分支。
- 打 tag 前先把分支推到远端，工作树保持干净；个人台账、agent 探针 HAP 等不进入发布。
- 未移植功能及发布说明的限制以 [scripts/branch-scope.json](../../scripts/branch-scope.json)
  为准；发布说明不得声称已包含其中声明的未移植项，并必须写明对应缺口。`verify-release` 的
  已声明 WARN 需要记录，不能当作通过项省略。
- 先完成本地门禁和本地构建冒烟，再推送 tag。每个 RC 的版本提交应包含 `app.json5`、
  `CHANGELOG.md` 和发布说明相关改动。
- RC 同样由 GitHub Actions 发布：推送 `vX.Y.Z-rc.N` tag 后由 `build-release` 构建并创建
  GitHub pre-release；本地 HAP 只用于冒烟。

## 3. 发布产物与 GitHub Release

- 沿用两种桌面图标变体和 `SHA256SUMS.txt` / `MD5SUMS.txt`；产物名遵循
  `OHSidian-vX.Y.Z-rc.N-<icon>-icon-<signed|unsigned>.hap`。
- RC 的 GitHub Release 必须标记为 **pre-release**，且不设为 Latest；不占用正式版入口。
- RC 仍由 `mirror` 作业上传到 OSCA 保存，但发布页不提供/不插入 OSCA 链接，也不追加国内
  加速下载区块；OSCA 不上传 `icon-*.png` 图标预览图。
- 发布说明顶部只放简洁的预发布风险提示：Electron 大版本升级可能引入未知 bug、该版本可能
  不稳定；同时提供 GitHub Issues 入口和 QQ 反馈方式。详细变化与待真机项链接到 CHANGELOG。
  发布说明中的证据状态仍按 [AGENT-WORKFLOW](../AGENT-WORKFLOW.md) 区分，未上真机不写
  「已修复」。

## 4. RC 验收门禁

推送 tag 前至少执行：

```powershell
node scripts/check-docs.cjs
node scripts/check-version-drift.cjs
node scripts/verify-native-libs.cjs
node scripts/verify-safety.cjs
node scripts/verify-window-machine.cjs
node scripts/verify-mode-file.cjs
node scripts/verify-workflows.cjs
node scripts/verify-release.cjs
node scripts/verify-asar.cjs
```

按 [RELEASE](../RELEASE.md) 第 1 节完成构建与真机冒烟；窗口相关改动还要按
[WINDOW-STATE-MACHINE-v2](../WINDOW-STATE-MACHINE-v2.md) 的回归矩阵执行。构建后核对 HAP 内
`module.json` 的版本字段与关于页显示；若 hvigor 不接受带 `-rc.N` 的 `versionName`，先调整
方案再发布。

tag 推送后下载 CI 产物做真机验收；未通过就发布下一个 `rc.N`，不要把失败的 RC tag 改作正式版。

## 5. RC 发布必须的 CI 能力

发布 workflow 必须保持以下能力；改动后若缺失，不得推送 RC tag：

1. **版本解析**：能解析 `vX.Y.Z-rc.N`，按第 1 节计算并校验 `versionName` / `versionCode`；
   不能把 RC 后缀当作普通版本的一部分，也不能让不同 RC 共用同一个 `versionCode`。
2. **Release 版本号**：release 作业接受 RC 版本，发布说明不回退到旧版本号。
3. **GitHub Release 标记**：RC 设置 `prerelease: true`、`make_latest: false`；正式版行为不变。
4. **镜像作业**：RC 上传 OSCA 保存但不写公开链接；OSCA 不上传图标预览图。
5. **发布说明**：RC 页面顶部有简洁的预发布风险提示（Electron 大版本升级的未知风险）与
   GitHub Issues / QQ 反馈入口，不展开为长清单；不得把未移植项写成已实现。
6. **构建输入安全**：`workflow_dispatch` 输入和 tag 必须经 env 传入并校验，禁止直接拼进
   shell；`HARMONYOS_CLI_SHA256` 必填，tag release 不得跳过。

## 6. 转正与回滚

- RC 通过真机验收后，提升为 `X.Y.Z` / `base + 99`，把 RC 说明并入 `## X.Y.Z`，打
  `vX.Y.Z` tag；正式版 Release 恢复正常标记，并允许镜像。
- 已安装 RC 的设备可直接升级到正式版；正式版降级到更早版本会因 `versionCode` 更低被拒绝，
  需要卸载后重装。
- tag 不移动、不删除；发现严重问题时发布下一个 `rc.N`，并在旧 Release 页面标注已被取代。
  只完成 RC 未通过验收时，目标正式版保持未发布状态。
