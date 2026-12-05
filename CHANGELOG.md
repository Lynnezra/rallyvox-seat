# Changelog

本仓库是 [RallyVox](https://github.com/rallyvox/rallyvox) v0.6.1 的 SeAT 权威版覆盖层。功能说明以 [README.md](README.md) 为准，这里只记生产镜像的增量。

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
