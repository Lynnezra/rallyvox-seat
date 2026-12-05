# Changelog

本仓库是 [RallyVox](https://github.com/rallyvox/rallyvox) v0.6.1 的 SeAT 权威版覆盖层。功能说明以 [README.md](README.md) 为准，这里只记生产镜像的增量。

## 2026-12-05 — `0.6.1-seat22`（作战通知「外推」改由 SeAT 转发，新开关 `ALERT_FORWARD=1`，默认关）

- 新：开关打开后，作战通知发布时勾了「外推」的通知会被记下（通知对象多 `external: true`，不下发网页端），SeAT 插件经新的 Bot API `GET /api/v1/alerts?since=&limit=`（`ops:read`，按 `at` 从旧到新）来取，再经 seat-qq-center 的统一出口发到 QQ 群（NapCat / 官方 QQ 桥两条通道都支持，带防封节流）。`GET /api/v1/meta` 多 `alertForward`；网页端「外推」勾选框在开了转发时即使没配 webhook 也显示（`alertForward` 是全局布尔，放进共享字段，对所有观看者一致）。原有的 6 种 webhook 外推照旧，两条路可以同时存在。
- 新 overlay 文件：`overlay/server/alerts.mjs`（只在 `publishAlert` 里多记 `external`）、`overlay/public/app/alerts.js`（只改勾选框的显示条件）。开关关闭时通知对象、`/api/state`、`/api/v1/*` 与现在逐字节一致。
- 测试：`tests/alert-forward-off.sh`（12）、`tests/alert-forward.sh`（51）、`tests/e2e/alert-forward-ui.sh`（真浏览器：勾选框可见性与「发布 → 拉取」闭环）；补丁重新生成（17 个文件）。

## 2026-12-05 — `0.6.1-seat21`（EVE 主角色肖像当头像，新开关 `EVE_AVATAR=1`，默认关）

- 新：SeAT 同步来的账号（`identities` 里有 `main:true` 的纯数字 `eve` 角色），头像 = 该账号 EVE 主角色的肖像，和 Mumble 一致。由 RallyVox 服务端向 EVE 图片服务拉取并缓存（新鲜 1 小时、拉失败用旧图最多 7 天、失败 60 秒冷却、并发 4、只拉成员自己的主角色），经同源 `/files/eve-<账号id>-<10 位 HMAC>` 提供——浏览器不直连 CCP 的 CDN；头像 URL 不含角色 id，主角色一换 URL 就变。新文件 `overlay/server/portrait.mjs`。
- 有 EVE 主角色的账号不能再自传头像（`POST /api/upload` 的 `avatar` 用途 → 403 `err.avatarManaged`），编辑资料弹窗隐藏「更换头像」并提示由 SeAT 同步；手工账号 / 没有 EVE 身份的账号不受影响。成员列表仍对所有观看者一致（头像值只取决于成员自己）。
- 关开关即恢复：图只放内存、拉图路径上不写库、不改数据库结构；`/files/eve-…` 在开关关闭时仍是「找不到文件 → 404」。
- 测试：`tests/eve-avatar.sh`（44）、`tests/eve-avatar-off.sh`（9）、`tests/fake-eve-images.mjs`（假图片服务）、`tests/e2e/eve-avatar.sh`（真浏览器）；`tests/e2e/dev-instance.sh` 起宿主实例供真浏览器测试用；补丁重新生成（15 个文件）。

## 2026-12-05 — `0.6.1-seat20`（修 seat16–19 的位置隐私实现；显示效果不变）

- 修：服务端不再给「别人」的成员条目打 `roomHidden`。同一分桶的连接共用同一份成员列表的指纹与增量，按观看者打标会让桶里第一个连上的人的视图被发给全桶——他的真实位置会显示给所有人、别人自己的条目被标成隐藏；增量重建出的成员列表也与整份快照对不上。现在成员列表对所有人一致，「别人在哪个频道不显示」由前端按「是不是本人」判断（`hidesRoom`），显示效果与 seat19 设计一致（成员面板 / 资料卡只写在线，频道树按看人数权限）。
- 修：同频道才有的功能被误伤——有人进出你所在的频道的提示音（除了偶然未被打标的人，其余人都不响）、悬浮窗 / 画中画里的同频道名单（只剩自己）、触屏资料卡里的逐人音量条与质量角标。它们照旧按 `room` 判断。
- 修：成员面板把说话状态（「正在说话」/「喊话 → 目标」）也一起隐藏了，组内成员看不到「谁在对本组喊话」（`e2e/groupshout.sh` 因此失败）；现在照旧显示，只隐藏频道名。
- 修：登录前（演示数据、没有本人）渲染时 `canPeekRoom(null, …)` 的空引用。
- 性能：去掉每个观看者各自重建一份成员数组（在线 500 人时每次广播多约 18 ms，1000 人约 75 ms）。
- 测试：新增 `tests/shared-members.sh`（成员列表对所有人一致、增量重建 == 整份快照）与 `tests/e2e/same-room.sh`（真浏览器：两种登录先后顺序 + 触屏界面）；补丁 `patches/` 重新生成（14 个文件，回放逐字节一致）。

## 2026-12-05 — `0.6.1-seat19`

- 成员频道位置隐私：右侧成员列表 / 资料卡只显示在线，不显示频道；左侧频道树按频道 `peekMinRole` / `peekGroups` 权限显示成员，没权限的看不到。
- 服务端保留 `room` 供 `voice.js` 建连，前端用 `roomHidden` 过滤；这是展示层隐私，不改语音路由。

## 2026-12-05 — `0.6.1-seat18`

- 收紧频道位置：同频道、MA+、OW、站长也不再看到别人的频道；只有本人保留自己的当前频道。
- 改用 `roomHidden` 展示标记，不再把 `room` 置空，避免破坏 WebRTC 建连。

## 2026-12-05 — `0.6.1-seat16`

- 普通成员的成员列表 / 资料卡不再显示他人在哪个频道（最初版保留同频道与管理员例外，已被 seat18 取代）。

## 2026-12-05 — `0.6.1-seat15`

- Bot 令牌改为仅站点站长（`superAdmin`）可创建、吊销、查看；OW / VP / MA 一律 `403 err.botTokenOwner`，网页令牌列表与表单也隐藏。
- `members:admin` 仍只随站长签发的令牌发放。

## 2026-12-05 — `0.6.1-seat14`

- 首次收紧令牌：创建 / 吊销只认站长或当前 OW；VP / MA 不能再签发 `members:write` 令牌（已被 seat15 进一步收紧为仅 `superAdmin`）。

## 2026-12-05 — `0.6.1-seat13`

- Bot 管理面：`BOT_MANAGE_PROTECTED=1` + `members:admin` 时，SeAT 可任命 / 撤换 VP、MA，可给 OW / VP / MA 代设密码，可 `POST /api/v1/guild/owner` 移交 OW。
- SeAT 同步 `vp` / `ma` 时带 `manageProtected:true`，取消小队映射会把 VP/MA 降回成员。
- `EXTERNAL_PASSWORD_ONLY=1`：有外部身份的账号不能在 RallyVox 自改用户名 / 密码 / 邮箱。

## 2026-12-05 — `0.6.1-seat12`

- 外部系统代设登录密码：`POST /api/v1/members/password`，设置后登出该成员所有设备。
- 连接记录：`CONNECTION_LOG=1`，记录进入语音的 IP / 客户端，Bot 可增量拉取，MA+ 在资料卡可见。

## 更早

- 基线 `0.6.1`：SeAT 权威成员 / 显示名 / 权限组 / 角色 / 频道三规则、失格移出、孤儿清理 / 接回、组内喊话、语音日志、多入口、悬浮窗修正等，见 README「与上游 RallyVox 的不同」。
