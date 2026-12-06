# Changelog

本仓库是 [RallyVox](https://github.com/rallyvox/rallyvox) v0.7.0 的 SeAT 权威版覆盖层。功能说明以 [README.md](README.md) 为准，这里只记生产镜像的增量。

## 2026-12-06 — `0.7.0-seat30`（成员栏只按职位列人 + 网页不再下发在线标志）

- 新：开关 `ROSTER_BY_ROLE=1`（默认关）。右侧成员栏只按身份（站长 → … → 访客）列出**已绑定**（有 EVE 主角色，即服务端已下发的 `gameIdentity` 非空）的成员，组内按名字排：没有「离线」分组、不按在线排序，行里没有「在线 / 离线」文字、头像不变灰、不显示频道名与说话状态；栏头人数改成名单总数（`app.roster.countRoles`，仍只有 MA 及以上能看）。未绑定的成员（站长手工账号、手工账号、临时访客）不在成员栏里。只在已登录且已在该社区时生效，未登录的演示数据与浏览未加入的社区保持原样。
- 同一开关下，**服务端不再向网页下发成员的 `online` 标志**（有没有网页连接）：`core.mjs` 新增只给网页共享视图用的 `webMember`（在 `publicMember` 结果上去掉 `online`），`sharedView` 用它；`publicMember` 本身不变，所以 **Bot API 的成员列表（`botMember`，SeAT「点名」靠它判断谁在线）、成员连接记录、审计与站长后台统计里的在线信息都保留**。成员连上 / 断开不再造成成员列表补丁。频道树里「谁在语音里」（`room` / `talking`）照旧，受「看人数」等权限约束；仍能推断出在线的渠道有：在语音里的人、聊天里「正在输入」、管理者专用的连接记录 / 审计页。
- 连带处理：资料卡不再写「在线 / 离线」（本人所在频道、说话状态、加入日期照旧）；手机底栏「成员」标签的在线人数角标隐藏（上游 `app/mobile.js` 第一次放进 overlay，只改这一处）；临时访客链接列表与「一键清退」的文案去掉「在线」字样（走 `forkStrings`，仅开关打开时覆盖），清退计数改为全部临时访客数。新增静态模块 `/roster-roles.js`（过滤 / 分组 / 排序纯函数，浏览器与 Node 单测共用）。
- 默认环境（不设开关）：`/i18n.js`、`/api/state`、SSE 首包与 seat29 逐字节一致（去掉动态 `now`）；新增的静态模块 `/roster-roles.js` 与 `app/mobile.js` 覆盖副本是仅有的新增资源。
- 测试：新增 `roster-roles-off.sh`（14）、`roster-roles.sh`（34：成员字段集合 = 默认减 `online`、Bot API 仍有 `online` 且随 SSE 连上 / 断开变 true / false、网页成员对象整轮不变）、`roster-roles-ui.mjs`（无浏览器纯函数）、`e2e/roster-roles.sh`（真浏览器：分组顺序、组内按名字排、无在线 / 离线字样与 `.offline`、未绑定不显示、资料卡与临时访客链接对话框无在线状态；关着的实例仍是离线分组）；其余非 SFU 脚本与 SFU 套件全过。

## 2026-12-06 — `0.7.0-seat29`（作战通知「按权限组」+ Bot 删除权限组）

- 新：作战通知的发布范围多一项「按小组(权限组)」（开关 `ALERT_GROUPS=1`，默认关）。目标 = 持有所选权限组的全部成员（含不在线，去掉临时访客与发布者）；只有 OW / VP / MA 能用，且只能选自己「管得了」的组（`canAssignGroup`：VP 看不到未持有的密室组，MA 不能选密室组；Bot 不限），免得借通知目标名单探出密室组的成员。通知对象里记 `scope: { type: 'groups', groups, groupNames }`，组名是发布时的快照——组被 SeAT 同步删掉后老通知仍能显示范围。网页与 Bot API（`POST /api/v1/alerts`）共用。
- 新：Bot API `DELETE /api/v1/groups/:id`（开关 `BOT_GROUP_DELETE=1`，默认关，需 `members:write`）。上游的 `POST /api/v1/groups` 只能新建 / 改名、明确不开放删除；SeAT 插件要在 SeAT 删小队时把对应的组也删掉，所以加这个接口。语义与网页删组一致：被任一频道规则（进入 / 可见 / 看人数）引用 → 409 `err.groupInUse`；否则从社区设置里移除并清掉所有成员身上的这个组，记 `log.groupDelete`。开关没开 → 403 `err.botGroupDelete`（先判开关再判组）；不存在或重复删 → 404 `err.groupMissing`（不做幂等，插件靠它判断「已经没了」）。
- 标志位：`GET /api/v1/meta` 仅在开关打开时多出 `alertGroups` / `botGroupDelete`（SeAT 插件据此决定能不能删组）；共享视图（`/api/state` 与增量推送）仅在 `ALERT_GROUPS=1` 时多出 `alertGroups`，前端据此显示「按小组」。新文案走 `forkStrings`，只在对应开关打开时追加。
- 默认环境（不设这两个开关）：`/i18n.js`、`/api/v1/meta`、`/api/state` 与 seat28 逐字节一致（去掉 `now` / `lastUsedAt` 这类运行时字段后比对），路由 `DELETE /api/v1/groups/:id` 存在但一律 403。
- 测试：新增 `alert-groups-off.sh`（20）、`alert-groups.sh`（55）、`group-delete.sh`（33）、`alert-groups-ui.mjs`（无浏览器纯函数）、`e2e/alert-groups-ui.sh`（真浏览器：下拉出现「按小组」、列出组、勾选发布、卡片显示组名；关着时没有这一项）；其余非 SFU 脚本与 SFU 套件全过。

## 2026-12-06 — `0.7.0-seat28`（移动频道第二步：同级排序）

- 新：频道可**同级排序**。把频道拖到兄弟行的上沿 / 下沿 = 排到它前 / 后（中间仍是变成它的子频道）；频道设置里的「移动到…」旁边加 ▲ / ▼，可在同级可见兄弟里上移 / 下移。顺序落在频道可选字段 `order`（数字）上：同级排序键 `order ?? num ?? 0`，从没排过序的频道没有 `order` 字段，默认仍按创建时的 `num` 顺序，默认两级的数据与之前逐字节一致。
- 接口：`POST /api/room-move` 的 body 扩展为 `{room, parent, before?}`。`before` = 插到该兄弟之前，`null` / 缺省 = 排到最后；只调顺序（`parent` 没变且有 `before`）时只写 `order`，不驱逐任何人，日志用新的 `log.reorderRoom`（细节 `log.reorderRoomBefore` / `log.reorderRoomEnd`）。目标就是当前位置时返回 `unchanged:true`，不写库也不写日志。`before` 不是目标上级下的另一个可见频道 → 400 `err.moveBefore`。
- 新建频道：创建分支的 `num` 改为取「已有 `num` / `order` 的最大值 + 1」（至少 1000 + 1），所以调序之后新建的频道仍排在同级最后；默认没有 `order` 时结果与现在完全相同。
- 数据与隐私：同级顺序落在频道的可选字段 `order` 上（推送是「按 id 的增删改差异」，不带顺序，只改数组位置推不出去）；排序键 = `order`，没有则用创建时递增的 `num`，所以**没排过序的频道数据不变、顺序不变**（已用生产数据核对：所有同级组按 `num` 排序与现有顺序一致）。调序**只改被移频道自己的键**（取新邻居键的中点；插到最前 = 后邻 − 1；排到最后 = 前邻取整 + 1），其它兄弟（包括普通成员看不见的隐藏频道）的键一律不动，所以看得见的兄弟键之间的差值不会暴露隐藏频道的存在；相邻键之间没有空隙（精度耗尽）时才退回整组重新编号。
- Bot API：`GET /api/v1/meta` 的 `rooms` 改为按同一排序键输出，SeAT 插件看到的频道顺序与界面一致。
- 测试：`room-move-model.mjs` 补 `roomOrderKey / sortRooms / siblingsOf / orderPlan / moveError(before)` 的断言；新增 `tests/room-order.sh`（三级 API）与 `tests/room-order-2.sh`（默认两级 API）；现有非 SFU 脚本（含第一步的 `room-move.sh` / `room-move-2.sh`）重跑。

## 2026-12-06 — `0.7.0-seat27`（移动频道：改上级）

- 新：频道可改上级（`POST /api/room-move`，body `{room, parent}`；`parent` 为 `null` = 顶级）。服务端与浏览器共用纯函数 `overlay/public/room-move.js`；拖拽频道行与频道设置里的「移动到…」都能用。移动整棵子树时只改 `parent` / `path`，第 3 级才写 `path`，默认两级仍与上游数据一致；`path` 不再创建后固定。
- 权限与校验：OW / VP / MA 可移动看得见的频道；CA 只能在自己 scope 内移动、不能移 scope 本身、不能到顶层；CA2 / 会员等一律拒绝。新增错误码 `err.moveForbidden` / `err.moveCycle` / `err.moveDepth` / `err.moveScope`（沿用 `err.parentRoom` / `err.roomDuplicate` / `err.reception` / `err.roomMissing`）。移动后无权留在原频道的人移回接待频道；管理日志记 `log.moveRoom`；目标就是当前上级时返回 `unchanged:true` 且不写库 / 不写日志。
- 对 SeAT 插件无影响：频道 id 不变，插件按 id 引用的 scope、规则、接待 / 挂机频道都不需要改。
- 测试：新增 `room-move-model.sh`（纯函数）、`room-move.sh`（三级 API）、`room-move-2.sh`（默认两级 API）；非 SFU 现有脚本重跑。

## 2026-12-06 — `0.7.0-seat26`（合并上游 v0.7.0：规则语义改用上游，若干自造接口并入上游）

- 基线从 v0.6.1 升到 v0.7.0：三方合并共解 34 处冲突；`overlay/` 现为 18 个文件（新增 `server/external-policy.mjs`，承载三个外部接管开关的「社区设置优先、环境变量兜底」判定）。
- 用户可感知的变化：
  - ① 频道三条规则（进入 / 可见 / 看人数）里「最低身份」与「权限组」由「任一满足」改为**都满足**；只设一项就只看那一项。
  - ②「可见」规则一旦设置就**只**按它判断（满足进入但不满足可见的人看不见也进不去）；站长始终可见，管理者没有后门。看人数规则同理。
  - ③ 同步来的成员改昵称（昵称锁开着时）由「静默忽略」改为 **403 `err.nameLocked`**。
  - ④ 外部接口永远不能移出所有者；VP/MA 须「允许外部接口移出」生效（`botCanRemoveProtected`，社区设置没设过时回落 `BOT_REMOVE_PROTECTED`）。
  - ⑤ 孤儿账号（被踢出社区的账号）再被同步时**无条件接回**（200 + `reattached:true`，不再有 `BOT_ADOPT_ORPHAN` 开关）。
  - ⑥ 身份显示名随登录后的社区快照（`guild.roleNames`）下发，**不再写进公开的 `/i18n.js`**。
- 接口变化（SeAT 插件已同步适配）：
  - `POST /api/v1/groups` 改为 `{groups:[{id?,name}]}`（返回全部组与 `created` / `renamed`）。
  - `POST /api/v1/role-names` 改为 `{roleNames:{…}}`（重名 409 `err.roleNameDuplicate`）。
  - `GET /api/v1/voice-logs` 改为 `?after=<seq>&limit=` → `{logs:[{seq,…}]}`。
  - `POST /api/v1/rooms/:id/access` 以上游 §3.16 为底（`err.seeNeedHidden` / `err.hiddenNeedRole`），并保留我们的三级深度语义。
- 环境变量的新角色：`NAME_LOCKED` / `EVE_BIND_LOCKED` / `BOT_REMOVE_PROTECTED` 变成**社区设置没设过时的默认值**（`externalPolicyOf`，见 `overlay/server/external-policy.mjs`）；站长在「社区设置 → 外部接管策略」里勾选 / 取消后以社区设置为准，界面显示的是生效值。显式取消（false）现在能正确落库（修了上游 `Boolean(undefined)===false` 被当成「没变」的问题，见 `overlay/server/rooms.mjs`）。`BOT_ADOPT_ORPHAN` 不再被识别（写在 .env 里无害）；`BOT_DELETE_ORPHAN` 与上游同名同义。
- 保留的独有功能：三级频道、位置隐私（含「看人数」组永远只给本组成员看）、连接记录、作战通知外推、EVE 头像、监听上限、组内喊话 / 分层喊话、`BOT_MANAGE_PROTECTED` 整套（`members:admin`、`POST /api/v1/guild/owner`）、`botTokens` 只给站点站长、`MEMBER_MAX`、`EXTERNAL_PASSWORD_ONLY`。
- 运维：上游 v0.7.0 没有改库结构（`store.mjs` 只多一条按 rowid 的查询），回滚到 `0.6.1-seat25` 不需要还原数据库；SFU 二进制与上游官方逐字节相同（`Cargo.lock --locked`，sha256 `2954225981fda1c8f2aee68bee177c5e28bbd31222abbe31e7086dd9b24ea1ca`）。
- 测试：新增 `rules-and.sh`（AND / 可见独占 / 站长恒可见）、`external-policy.sh`（社区设置压过环境变量、所有者永不可移出）；改写 `groups.sh` / `role-names.sh` / `newfeat.sh`（voice-logs）/ `orphan.sh`；`tests/e2e/rolenames.mjs` 改为核对「字典里不含自定义名 + 快照里有」；`group-shout.sh`、`e2e/groupshout.sh` 改用上游 groups 接口。非 SFU 脚本 28 个，SFU 脚本与真浏览器 e2e 全部通过。

## 2026-12-06 — `0.6.1-seat25`（改为从上游源码自编，不再基于官方镜像）

- 功能与 seat24 完全相同，不改任何运行行为（开关、接口、SFU、前端都不变）。
- 构建方式变化：不再 `FROM` 官方应用镜像，改为从上游源码（tag + commit 钉死，见 `UPSTREAM`）自己编译 SFU（`Cargo.lock --locked`）、自己装配 `/app`；rust / node 基础镜像仍按摘要钉死。
- 编出的 `rallyvox-sfu` 与官方镜像里的逐字节相同；17 个覆盖文件叠上去后 `/app` 内容与旧镜像一致，覆盖文件权限变 444（与上游 `chmod -R a-w /app` 一致）。
- 新脚本：`scripts/fetch-upstream.sh`（取源码并核对 commit）、`scripts/rebase-overlay.sh`（跟进新版本时三方合并 overlay）、`scripts/compare-images.sh`（比对两个镜像的 /app、SFU 与 Config）。
- 换版本流程见 README「跟进上游」。

## 2026-12-05 — `0.6.1-seat24`（频道「单向监听」来源个数上限可配置，新开关 `LISTEN_MAX`；含 seat23 的三级频道）

- 新：`LISTEN_MAX`（每个频道「单向监听」的来源个数上限，默认 `3` = 与上游一致；`0` / `unlimited` / `infinite` = 不限，其它按正整数，非法按默认；写法同 `MEMBER_MAX`）。用于「让两个频道互相监听」「让中心频道同时监听多个频道」：监听仍是单向、只认一跳、不传递，互相监听要两边各设一次；个人旁听（`/api/listen`）的上限 2 不动；每个听者同时最多收 `SFU_SLOTS` 路的限制不变。
- 界面提示（「单向监听其他频道(最多 N 个)」）与超限报错文案跟着配置走：由服务端在 `/i18n.js` 末尾追加覆盖，只在 `LISTEN_MAX` 不是默认 3 时才追加，默认环境下 `/i18n.js` 与之前逐字节一致。
- 测试：`listen-max-off.sh`（12）、`listen-max.sh`（9）、`listen-max-unlimited.sh`（8）、`listen-max-invalid.sh`（3，三种非法值各跑一遍）、`listen-max-sfu.sh`（17，需要带语音转发的实例：真实语音路由——来源频道的人说话监听频道听得到、反过来听不到、互相监听后两边互听、只认一跳不传递、删来源自动摘掉）；补丁重新生成（17 个文件）。
- 对应的 SeAT 插件（`seat-rallyvox-system`）按 `GET /api/v1/meta` 的 `roomLevels` 适配三级：CA / CA2 管辖频道下拉、频道规则页的树形缩进与接待频道上级锁定；旧版服务端没有该字段时按两级处理。

## 2026-12-05 — `0.6.1-seat23`（三级频道，新开关 `ROOM_LEVELS=3`；频道数上限 `ROOM_MAX`；频道名放宽为「同一上级下不重名」）

- 新：频道可以有三级（顶级 → 二级 → 三级，3 级就够，例如「联盟 → 各军团 → 各军团的会议室 / 集结」）。`ROOM_LEVELS`（默认 `2` = 与上游一致，只认 `2` / `3`）。**只有第三级频道存 `path`**（`[顶级 id, 上级 id]`），第 1、2 级频道不存任何新字段（由 `parent` 推导），所以默认两级时存储与下发与之前一致；`/api/state` 与 `GET /api/v1/meta` 只多一个数字字段 `roomLevels`（全局共享字段，供 SeAT 插件决定 CA 作用范围可选哪些层级）。
- CA 管「自己 scope 的频道及其下面所有层级」，CA2 仍只管 scope 那一个频道；CA 的 scope 须是还能再挂子频道的频道（两级时即顶级，三级时第 1、2 级都行），CA2 的 scope 须有上级。删除频道连带删除全部下级、隐藏 / 改进入权限后移人、接待 / 挂机频道的「上级是否隐藏」、作战通知按频道发、禁言继承、分层喊话 `branch:<频道>` 都按任意深度；分层喊话的目标不再要求是顶级（默认两级下 CA 因此也能对自己管辖范围内的单个子频道发 `branch:`，等同单频道喊话，界面不列出该选项）。
- 新：`ROOM_MAX`（每社区频道数上限，默认 `40` = 与上游一致；`0` / `unlimited` / `infinite` = 不限）。频道名唯一性放宽为「同一上级之下不重名」（顶级频道之间不重名）：每家军团下都能有各自的「会议室」「集结」。这一条不依赖开关，默认环境下也生效。
- 语音转发（Rust SFU）与路由逻辑未改（`server/sfu.mjs` 不动）；「谁听谁」的判断在真实代码上与 seat22 对比，在测量噪声内（在线 1000 人 / 60 频道 / 5 人同时说话：约 0.7 ms，前后无差别）。
- 测试：`room-levels-off.sh`（23）、`room-levels.sh`（76）、`room-levels-max0.sh`（2）、`room-levels-model.sh`（62，纯函数单测）、`branch-shout-sfu.sh`（40，需要带语音转发的实例，用 SSE 的 `voice-slots` 核对三级里分层喊话的真实路由）、`e2e/room-levels.sh`（真浏览器）；补丁重新生成（17 个文件）。
- 回滚注意：建了第三级频道之后，退回 seat22 之前要先删掉第三级频道（旧代码删上级只会连带删直接子频道，删不掉孙级）。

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
