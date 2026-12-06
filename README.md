# rallyvox-seat

[RallyVox](https://github.com/rallyvox/rallyvox) v0.7.0 加一组小补丁，让 **SeAT（或任何外部系统）成为语音权限的唯一权威**。
RallyVox 本体版权属其作者，许可证 **AGPL-3.0-only**（见 `LICENSE`）；本仓库只含修改 / 新增的 18 个覆盖源文件、构建/部署套件和测试脚本；构建时从上游源码自编，不再基于官方镜像。
*English: RallyVox v0.7.0 plus a small overlay patch set that makes an external system (SeAT) the single authority for membership, display names, permission groups, roles and channel visibility — with group shout, password setting from the external system, a voice-connection log (IP and client), multi-entry deployment and overlay fixes on top. Fork-specific switches default to off; the three external-policy environment variables act only as fallbacks when the community setting is unset. AGPL-3.0-only.*

## 与上游 RallyVox 的不同

**一句话**：上游 RallyVox 是通用的自部署游戏语音，成员、身份、频道权限靠它自己的网页界面手工管理。rallyvox-seat 在它之上叠一层小补丁，让**外部系统（如 SeAT）成为语音权限的唯一权威**——谁能进、叫什么名字、属于哪些权限组、是什么身份、哪些频道谁能看见 / 进入 / 看人数，都由外部系统决定并推送，之后持续对账纠偏；RallyVox 本身只是执行端。语音转发（SFU）是上游原样的，前端界面也几乎没动。本仓库新增的开关默认关闭；外部接管策略的三个环境变量只在社区设置没设过时作为默认值（可能因此与上游默认不同）。组内喊话、悬浮窗显示修正、成员频道位置隐藏没有开关；没人对权限组喊话、显示名里不含角色名时，前两项行为与上游相同，频道位置隐藏则始终生效（只有本人保留自己的当前频道）；连接记录有开关、默认关闭；Bot 新增的「设置密码」只在外部系统调用时才有作用。上游 v0.7.0 已吸收三条频道规则、身份显示名、孤儿接回、权限组接口、语音日志与外部接管社区设置，下面只列仍属本仓库独有的差异。

### 功能一览

- **外部系统说了算**：成员资格、显示名、权限组、身份、频道规则都由外部系统通过 Bot API 推送；外部系统每次对账时发现 RallyVox 里被人手工改动，会改回去。
- **失格即移出，又防令牌夺权**：社区策略允许时，Bot 可以移出 / 拉黑 VP、MA（**所有者永不可移出**）；授予、激活管理层身份仍然受保护——令牌泄露最坏是被删人，夺不了权。**Bot 令牌只有站点站长（superAdmin）能创建 / 吊销**，OW / VP / MA 连列表都看不到。
- **管理层由 SeAT 任命**：VP / MA / CA / CA2 按 SeAT 小队映射；OW 仍由站长在 RallyVox 里移交（也可保留一个纯手工 OW 作保底，不参与 SeAT 同步、不会被自动移出）。
- **账号不脱离管理**：同步来的成员不能自己解绑 EVE 角色、不能自改昵称（昵称锁开着时自改返回 403 `err.nameLocked`）；手工账号不受影响。
- **外部接管策略的默认值**：社区设置里的「锁定外部身份 / 锁定同步昵称 / 允许外部接口移出 VP·MA」以社区设置为准；社区没设过时，用 `EVE_BIND_LOCKED` / `NAME_LOCKED` / `BOT_REMOVE_PROTECTED` 作为默认值，升级后旧 `.env` 的行为不变；显式取消（false）能落库。
- **组内喊话**：除频道、分层和全员广播外，可以对一个权限组喊话，跨频道也听得到。只有 CA 及以上能用，CA 只能喊自己所在的组；说话状态只给组内成员和管理层看，组外的人（包括 OBS 叠加页）看不到谁在对哪个组喊话。
- **悬浮窗 / OBS 叠加页**：同步来的显示名已含角色名时只显示一次；名字再长也只显示省略号，不会撑出横向滚动条。
- **成员频道位置隐私**：成员列表 / 资料卡只显示「在线」，不显示别人在哪个频道（同频道、MA+、站长也一样）。左侧频道树按频道自己的「看人数 / 有谁」权限显示成员：有权限的看得到谁在频道里，没权限的看不到；本人始终保留自己的当前频道。
- **密码由外部系统代设**：成员在外部系统（SeAT）的页面里就能设置 / 修改自己的登录用户名和密码，不用先登进语音、也不用旧密码和邮箱；设好后其他设备的登录会话作废。默认只开放普通成员；开启 `BOT_MANAGE_PROTECTED=1` 且令牌带 `members:admin` 后，OW / VP / MA 也可由外部系统代设（令牌泄露最坏是被删人，授予管理层身份仍受保护）。
- **连接记录（IP 与客户端）**：成员进入语音时记下 IP 与客户端（浏览器 / 桌面客户端、系统）。外部系统（审计权限）可增量拉取，MA 及以上在成员资料卡里能看到；默认关闭，开启后只留在服务端的内存与一个可轮转的文件里，不进数据库、不进下发给成员的状态快照。
- **EVE 主角色肖像当头像（`EVE_AVATAR=1`）**：SeAT 同步来的账号头像 = 该账号 EVE 主角色的肖像（和 Mumble 一致）。由 RallyVox 服务端拉取并缓存、同源提供，浏览器不直连 CCP 的 CDN；头像 URL 不含角色 id；手工账号 / 没有 EVE 身份的账号不受影响。
- **作战通知外推改由 SeAT 转发（`ALERT_FORWARD=1`）**：勾了「外推」的通知不再（也不只）直接推到各平台群机器人，而是被记下来，由 SeAT 插件定时拉取并经 QQ 机器人转发到 QQ 群。RallyVox 自己不直连 QQ；原有的 webhook 外推照旧，两条路可以同时存在。
- **按权限组发作战通知（`ALERT_GROUPS=1`）**：发布范围在全员 / 身份 / 频道之外多一个「按小组(权限组)」，可以联动 SeAT 小队镜像出来的组。通知发给持有所选组的**全部成员（含不在线）**，临时访客与发布者照旧剔除；只有 OW / VP / MA 能用，且只能选自己「管得了」的组（VP 未持有的密室组、MA 不能选的密室组都选不了，防止借通知目标探出密室成员）。
- **成员栏只按职位列人（`ROSTER_BY_ROLE=1`）**：右侧成员栏按身份（站长 → … → 访客）列出所有已绑定（有 EVE 主角色）的成员，不显示在线 / 离线、说话状态或所在频道，也没有「离线」分组；未绑定成员（站长手工账号、临时访客等）不显示。资料卡与手机底部「成员」角标也不再显示在线状态。**服务端不再向网页下发成员的「在线」标志（`online`）**；Bot API 的成员列表（SeAT 点名用）与管理者工具里的在线信息保留。频道树里「谁在语音里」（`room` / `talking`）照旧，受「看人数」等权限约束。仍能推断出在线的渠道：在语音里的人（频道树）、聊天里「正在输入」、管理者专用的连接记录 / 审计页。
- **Bot 删除权限组（`BOT_GROUP_DELETE=1`）**：SeAT 删小队时可通过 `DELETE /api/v1/groups/:id` 删掉对应权限组；被任一频道规则（进入 / 可见 / 看人数）引用的组拒绝删除（409），重复删同一个 id 是 404（插件据此判断「已经没了」）。默认关闭，关着时路由也返回 403，不泄露组是否存在。
- **三级频道（`ROOM_LEVELS=3`）与频道数上限（`ROOM_MAX`）**：频道从两级放宽到三级（联盟 → 各军团 → 各军团的会议室 / 集结），CA 管自己 scope 及其全部下级；连带删除 / 隐藏 / 喊话 / 禁言都按任意深度。名称唯一性放宽为「同一上级之下不重名」。频道数上限从写死的 40 改成可配。详见下文「三级频道」。
- **多入口、源站不暴露**：语音源站只绑隧道地址，玩家经多个入口节点进来；服务端按玩家访问的入口主机名改写语音候选地址。开启 `BOT_API_LOCAL_ONLY=1` 后 Bot API 只收内网直连（带公网反代头一律拒绝，连令牌有没有效都探测不出）。配套的部署套件见 `deploy/`。
- **AGPL §13 源码入口**：`/source` 跳到修改版源码。

### 与上游的对照

| 方面 | 上游 RallyVox | rallyvox-seat |
|---|---|---|
| 谁管成员与权限 | 站长 / 管理员在网页里手工管理 | 外部系统通过 Bot API 推送并持续纠偏，网页里的手工改动会被改回 |
| Bot 能做什么 | 可按社区策略移出 / 拉黑 VP、MA；有权限组、身份显示名、语音日志接口 | 另有管理层任命 / 撤换、代设 OW·VP·MA 密码、连接记录、作战通知外推；Bot 令牌只有站长能签发 |
| 成员自己能改什么 | 可以解绑 EVE 角色、改昵称（解绑后账号会脱离外部系统） | 打开锁定时同步来的成员不能；手工账号不受影响 |
| 喊话目标 | 频道、分层、全员广播 | 另可对权限组喊话（CA 及以上）；说话状态组外不可见 |
| 入口 | 一个 `PUBLIC_ORIGIN`；语音候选地址只有一个 | 多个入口主机名；候选地址按入口改写；Bot API 仅内网 |
| 悬浮窗 / 叠加页 | 名字后面重复接「[缩写] 角色名」，名字一长就出现横向滚动条 | 只显示一次，超长用省略号，不出滚动条 |
| 登录密码 | 成员自己在 RallyVox 里设；忘记只能靠邮件找回（要配 SMTP）或站长重置 | 另可由外部系统通过 Bot API 替成员设置；默认只开放普通成员，开启管理面后 OW / VP / MA 也可由 SeAT 代设，成员在 SeAT 页面里自助修改 |
| 成员从哪个 IP、什么客户端进语音 | 不记录 | 可选记录（开关）；Bot 可拉取，MA 及以上的资料卡可见 |
| 成员在哪个频道 | 成员列表和频道树都显示 | 右侧成员列表全部只显示在线；左侧频道树按频道「看人数 / 有谁」权限显示 |
| Bot 令牌 | 站长 / OW / MA 都能创建 | 只有站点站长（superAdmin）能创建 / 吊销 / 查看 |
| 默认行为 | — | 本仓库新增开关默认关闭；外部接管策略未设置时沿用环境变量作为默认值；成员频道位置隐私始终生效（没有开关）；以覆盖文件的方式叠加，可对上游新版本重放 |

**没改的**：语音转发（SFU）、数据库结构（不需要迁移），前端界面除了上面提到的几处（喊话入口、悬浮窗、MA 及以上的成员资料卡里多一段连接信息）都与上游一致。
**配套**：本仓库只含 RallyVox 这一侧。SeAT 一侧的插件（把资格、小队、规则推过来并持续对账）单独维护；任何外部系统都可以用同样的接口。版本增量见 [CHANGELOG.md](CHANGELOG.md)。

## 改了什么

本仓库自己的开关**默认关闭**；外部接管策略的 `EVE_BIND_LOCKED` / `NAME_LOCKED` / `BOT_REMOVE_PROTECTED` 只在社区设置没设过时作为默认值（见 `overlay/server/external-policy.mjs`）。`BOT_ADOPT_ORPHAN` 自 v0.7.0 起不再识别（写在 `.env` 里无害）：孤儿账号由上游无条件接回。（0.5.x 版里的 `NAME_MAX` 已退役：上游从 0.6.1 起把昵称上限提到 128 字，够放「军团-昵称丨角色名」。）逐文件差异见 `patches/0001-seat-authority.patch`（可干净地打到上游 v0.7.0），被改文件头部都有 `[fork]` 标注。

| 开关 / 端点 | 作用 |
|---|---|
| `BOT_REMOVE_PROTECTED=1` | 社区设置「允许外部接口移出总管理与全频道管理员」（`botCanRemoveProtected`）没设过时的默认值，`1` = 默认允许。生效后 Bot 可以移出 / 拉黑 VP、MA（**所有者永不可移出**）。**激活链接、授予身份、sync 改管理层角色仍受保护**：令牌泄露最坏是被删人，夺不了权 |
| `BOT_DELETE_ORPHAN=1` | Bot 移出后不再属于任何社区的账号一并删除（站长除外）。上游 v0.7.0 同名同义；不设时只删成员关系，之后同一角色再同步会由上游**无条件接回**原账号（保留用户名、密码、语音统计） |
| `NAME_LOCKED=1` | 社区设置「锁定同步昵称」（`lockSyncedNames`）没设过时的默认值，`1` = 默认锁定。锁定后外部系统同步来的成员不能自改昵称（403 `err.nameLocked`，防冒充管理层）；手工账号不受影响 |
| `EVE_BIND_LOCKED=1` | 社区设置「锁定外部身份」（`lockExternalIdentities`）没设过时的默认值，`1` = 默认锁定。锁定后成员本人不能「解绑 / 设为主角色」EVE 角色（403 `err.eveBindLocked`）。不锁时上游允许：设了用户名密码后把全部 EVE 角色解绑，账号就**脱离外部系统**——外部系统按 identities 反查成员，找不到就不再检查资格，失格也不会被移出 |
| `BOT_API_LOCAL_ONLY=1` | 上游 v0.7.0 已内置同名同义开关（本仓库采用上游实现）。Bot API（`/api/v1/*`）只收内网直连：请求带 `X-Real-IP` / `X-Forwarded-For`（= 经公网反代进来）一律 **403 `err.botLocalOnly`**，且在校验令牌之前就拒绝，外面连令牌有没有效都探测不出。上游的入口反代会把 `/api/v1/` 一并转给源站，令牌一旦泄露公网上就能直接用；外部系统走内网 / VPN 直连源站（不带这两个头）不受影响。沿用上游 `/internal/tls-ask` 的「带转发头即公网」约定 |
| `MEMBER_MAX=<n>` | 每个社区的成员数上限（不含临时访客）。上游把 500 写死在注册、邀请加入、EVE 登录、Bot 同步 6 处判断里；不设 = 500（与上游一致），正整数 = 该上限，`0`（或 `unlimited`）= 不设上限。上限也是一道保险：令牌泄露 / 同步出 bug 时账号不会无限增长。到顶后新增被拒（409 `err.memberLimit`），已有成员的更新不受影响。容量参考见下文「容量」 |
| `EVE_AVATAR=1` | SeAT 同步来的账号头像 = 该账号 EVE 主角色的肖像（和 Mumble 一致）。由服务端拉取并缓存、经 `/files/eve-…` 同源提供，浏览器不直连 CCP 的 CDN；头像 URL 不含角色 id，主角色换了 URL 就变、浏览器缓存自然失效。默认关闭 = 与上游一致（头像仍是自己上传的普通文件）；手工账号 / 无 EVE 身份的账号不受影响。详情见下文「EVE 主角色肖像当头像」 |
| `ALERT_FORWARD=1` | 作战通知「外推」改由 SeAT 转发：勾了外推的通知被记下来（通知对象多一个可选字段 `external:true`），SeAT 插件经 `GET /api/v1/alerts` 拉取后转发到 QQ 群。原有 webhook 外推照旧（两条路可同时存在）。默认关闭 = 与上游逐字节一致。详情见下文「作战通知外推改由 SeAT 转发」 |
| `ALERT_GROUPS=1` | 作战通知可按权限组发布（默认关）：范围类型 `groups`，`scope.groups` 是组 id、`scope.groupNames` 是发布时的组名快照（组被 SeAT 同步删掉后老通知仍能显示范围）。目标 = 持有所选组之一的全部成员（含不在线；临时访客与发布者剔除）。只有 OW / VP / MA 能用，且每个所选组都要通过 `canAssignGroup`（VP 只能选自己持有的密室组，MA 不能选密室组）；空选择 / 不存在的组 400 `err.alertScope`，选了自己管不了的组 403 `err.alertGroup`。开关打开时 `/api/state` 多出 `alertGroups:true`、`GET /api/v1/meta` 多出 `alertGroups:true`，`/i18n.js` 追加对应文案；默认关 = 逐字节一致 |
| `ROSTER_BY_ROLE=1` | 右侧成员栏只按身份列出已绑定（有 EVE 主角色）的成员（默认关）：不显示在线 / 离线、说话状态与所在频道，也没有「离线」分组；未绑定成员（站长手工账号、临时访客等）不显示。资料卡与手机底部「成员」角标不再显示在线状态，人数栏只显示名单总人数，组头人数仍按人数统计可见范围显示。**服务端不再向网页下发成员的 `online`**；Bot API 的成员列表（SeAT 点名用）与管理者工具里的在线信息保留。频道树里「谁在语音里」（`room` / `talking`）照旧、受「看人数」等权限约束；仍能推断出在线的渠道：在语音里的人（频道树）、聊天里「正在输入」、管理者专用的连接记录 / 审计页。开关打开时 `/api/state` 多出 `rosterByRole:true` 且成员对象不含 `online`，`/i18n.js` 追加 `app.roster.countRoles` 与去掉「在线」的临时访客文案；默认关 = 逐字节一致 |
| `BOT_GROUP_DELETE=1` | Bot 可删权限组（默认关）：`DELETE /api/v1/groups/:id`（`members:write`）。开关没开先 403 `err.botGroupDelete`（不泄露组是否存在）；组不存在 404 `err.groupMissing`；被任一频道规则（进入 / 可见 / 看人数）引用 409 `err.groupInUse`；成功则从 `settings.groups` 移除、清掉所有成员身上的这个组、记 `log.groupDelete`，返回 `200 {ok:true,groups:[{id,name}…]}`。重复删同一个 id 第二次是 404（不做幂等）。开关打开时 `GET /api/v1/meta` 多出 `botGroupDelete:true`；默认关 = 逐字节一致 |
| `ROOM_LEVELS=<n>` | 频道最多几级，默认 `2`（与上游一致），只认 `2` 或 `3`，其它一律按 `2`。`3` = 允许第三级（顶级 → 二级 → 三级，3 级就够）。第 1、2 级频道**不存任何新字段**（由 `parent` 推导），只有第 3 级存 `path`，所以 `ROOM_LEVELS=2` 时存储与下发和上游逐字节一致。`GET /api/v1/meta` 与 `/api/state` 多出数字字段 `roomLevels`。详见下文「三级频道」 |
| `ROOM_MAX=<n>` | 每个社区的频道数上限，默认 `40`（与上游一致）。写法同 `MEMBER_MAX`：`0` / `unlimited` / `infinite` = 不限，其它按正整数，非法按默认 40。到顶后新建被拒（409 `err.roomLimit`），报错文案不变 |
| `LISTEN_MAX=<n>` | 每个频道「单向监听」（`room.listenFrom`）的来源频道数上限，默认 `3`（与上游一致）。写法同 `MEMBER_MAX` / `ROOM_MAX`：`0` / `unlimited` / `infinite` = 不限，其它按正整数，非法按默认 3。只放大「谁听谁」的判定上限（`canHear` 里是数组 `includes`，上限放大不影响性能）；每个听者同时最多收 `SFU_SLOTS` 路的上限不变。到顶后 `/api/room-settings` 设来源被拒（400 `err.listenLimit`）；**个人旁听上限仍是 2**（409 `err.listenLimit` 的旁听部分不变）。设了非默认值时 `/i18n.js` 末尾追加 `err.listenLimit` / `app.room.listenFrom` 的文案覆盖，默认 3 时与上游逐字节一致。详见下文「频道单向监听上限」 |
| `POST /api/v1/role-names` | 身份显示名（`members:write`，已并入上游 v0.7.0）：`{"roleNames":{"owner":"CEO","vp":"总监","ma":"指挥","ca":"FC","ca2":"管理"}}` 把 OW / VP / MA / CA / CA2 / 会员 / 嘉宾 / 游客 显示成自己的叫法；只改给出的身份，空字符串 = 恢复默认名（或回落到 SeAT 小队名，由外部系统决定）。名字最长 20 字，不能含尖括号、引号、`&`、反引号和控制字符，生效后不能重名（含另一身份正在用的默认名；重名 409 `err.roleNameDuplicate`）。只改显示，不改权限。`GET /api/v1/meta` 的 `roleNames` 可读回。显示名随登录后的社区快照 `guild.roleNames` 下发，**不再写进公开的 `/i18n.js`**；未登录拿不到 |
| 悬浮窗 / OBS 叠加页的名字 | 同步来的显示名已含角色名（如「军团-昵称丨角色名」）时，叠加页只显示这一个名字，不再接「/ [缩写] 角色名」——那一段是重复内容，会把一行撑得很长（`.ov-row` 是 `max-content`），浮窗里冒出横向滚动条。昵称不含角色名时仍是上游的「[缩写] 角色名 / 昵称」。另给浮窗加一小段布局补丁（单列 `minmax(0,1fr)` + 行 `border-box`）：名字再长也只会显示省略号，不会撑出横向滚动条（真浏览器对比过：上游窗口一窄就会出，补丁后不会；内容不变的行与上游外观一致）。无开关，纯前端（`overlay-view.js`），主界面不变 |
| `GET /api/v1/voice-logs?after=<seq>&limit=` | 语音进出日志（`audit:read`，已并入上游 v0.7.0）：返回 `{logs:[{seq,…}]}`，按 `seq` 从旧到新，便于增量归档（`limit` 1–500，默认 100）。库里只留 30 天 / 每社区 5000 条，须及时拉走 |
| `POST /api/v1/members/password` | 外部系统替成员设置登录用户名 / 密码（`members:write`）：`{"memberId":…,"password":…,"username":…}`（也可用 `provider` + `externalId` 找人）。密码 8–128 位；用户名 3–20 位小写字母 / 数字 / 下划线，账号已有用户名时可不传（沿用），被别人占用回 409 `err.usernameTaken`。成员忘了密码也能设（不要旧密码、不要邮箱，外部系统已确认过身份）；设好后该成员**所有登录会话作废**（其他设备被登出，正在进行的语音连接断开）。**OW / VP / MA 默认 403 `err.botProtectedRole`**（与激活链接同一道保护：令牌泄露不能借此接管管理层账号）；开启 `BOT_MANAGE_PROTECTED=1` 且令牌带 `members:admin` 后允许（见下一行），跨社区共用的账号、临时访客仍不可；同一成员每分钟最多 5 次（429）；口令只在请求里出现、响应不回显、日志不记（只记 `log.botSetPassword`）。`GET /api/v1/members` 与 sync 返回的成员多出 `username` / `hasPassword`（不含哈希） |
| `BOT_MANAGE_PROTECTED=1` | SeAT 全权管理 OW / VP / MA 与所有人的密码（默认关）。开关打开 **且** 令牌有 `members:admin` 时：给 OW / VP / MA 设密码（记 `log.botSetPasswordProtected` 并通知在线管理层，站长与跨社区共用账号仍 403 `err.botCrossGuild`）；`sync` / `sync-batch` 在该条显式带 `manageProtected:true` 时任命 / 撤换 VP 与 MA（`vp` 仍受每社区最多 3 位上限 `err.vpLimit`，`owner` 在 sync 里始终不变、传 `owner` 仍 400）；`POST /api/v1/guild/owner` 任命 OW。开关关着时全部与上游逐字节一致：设密码仍 403 `err.botProtectedRole`、sync 不改受保护身份（`protected:true` 照旧、`vp`/`ma` 仍 400、`manageProtected` 被忽略）、`guild/owner` 403 `err.botManageProtectedOff`。**SeAT 侧同步 `vp`/`ma` 时会自动带 `manageProtected:true`（降级为 member 也会带），所以取消小队映射能把 VP/MA 降回成员** |
| `EXTERNAL_PASSWORD_ONLY=1` | 绑定了外部身份（SeAT 同步来的）的账号，RallyVox 自己的改用户名 / 改密码 / 绑定或更换邮箱 / 邮箱找回密码一律拒绝（改密类 403 `err.externalManaged`；邮箱找回照常回 200、不发信，`reset-password` 400 `err.emailCodeInvalid`），让 SeAT 成为唯一入口。无外部身份的账号（站长、手工账号）不受影响；Bot 的 `POST /api/v1/members/password` 不受影响。前端「账号与安全」在 `externalManaged:true` 时隐藏输入项与保存按钮、显示说明，退出登录保留 |
| `POST /api/v1/guild/owner` | 任命 OW（`BOT_MANAGE_PROTECTED=1` + `members:admin` + `members:write`）：`{"memberId":…}` 或 `{"provider","externalId"}`，可选 `expectedOwnerId`（乐观并发：不等于当前 OW → 409 `err.ownerChanged`）。语义与界面 `/api/guilds/transfer` 完全一致（新 OW 清 `scope`、原 OW 降为 `vp`、`ownerId` 更新；复用 rooms.mjs 的 `transferOwner`）；目标已是 OW → 200 `unchanged:true`（幂等，SeAT 定时对账会重复调用）；目标不存在 / 临时访客 → 400 `err.transferTarget`；每令牌每分钟最多 5 次（429 `err.attempts`）；记 `log.botTransferOwner` 并给新 OW 与原 OW 发通知 |
| 令牌创建权限 | **所有 Bot 令牌只有站点站长（superAdmin）能创建、吊销**（OW / VP / MA 403 `err.botTokenOwner`）；网页里的令牌列表也只对站点站长显示。`members:admin` 权限仍只随这类令牌发放，避免 OW / VP 私自签发能删成员 / 改身份的令牌 |
| 令牌权限 `members:admin` | 新 Bot 令牌权限：只有站点站长（superAdmin）能创建带它的令牌（OW / VP 403 `err.botTokenOwner`）；界面勾选框与中英文标签齐全（`ui.botScopeAdmin` / `app.bot.scope.members:admin`）。`GET /api/v1/meta` 多出 `ownerId`（当前 OW 成员 id，没有则 null）、`manageProtected`（开关是否开着）、`tokenScopes`（本次请求令牌自己的权限数组），方便 SeAT 判断并提示「令牌缺少 members:admin」 |
| `CONNECTION_LOG=1` + `GET /api/v1/connections` | 连接记录：成员进入语音（WebRTC 建连）时记下成员、IP、客户端、频道。IP 与登录限流同一规则——`TRUST_PROXY=1` 时取入口节点传来的 `X-Real-IP`，否则取连接对端地址；客户端是浏览器 + 系统（从 User-Agent 解析），桌面客户端由前端在请求头 `X-RallyVox-Client: desktop` 里自报。同一人、同 IP、同客户端 10 分钟内的重连只记一次。留存：内存里最近 5000 条 + 数据目录下的 `connections.jsonl`（超过 8 MB 轮转一次、只留上一份），**不进数据库、不进状态快照**。读取：① `GET /api/v1/connections?since=<ms>&limit=&member=<成员 id>`（`audit:read`，旧→新，带 `since` 取更新的最旧 N 条便于增量归档，不带取最新 N 条，最多 500；`enabled=false` 表示服务端没开这项记录）；② `GET /api/v1/members` 在令牌有 `audit:read` 时每个成员多一个 `connection`（最近一条）；③ MA 及以上在网页的成员资料卡里看到一段「连接 IP · 客户端」折叠栏（`POST /api/member-connection`，普通成员一律 403）。默认关闭 = 与上游一致 |
| `POST /api/v1/groups` | 创建 / 改名权限组（`members:write`，已并入上游 v0.7.0）：`{"groups":[{"id":"<可选组 id>","name":"组名"}]}`；带 `id` 改名、不带 `id` 按名称创建（已有同名组视为已存在，幂等），返回本社区全部组与 `created` / `renamed`。名字最长 20 字、不分大小写不能重名（重名 409 `err.groupDuplicate`）、每社区最多 100 个；默认不开放删除（组可能仍被频道规则引用），打开 `BOT_GROUP_DELETE=1` 后另见 `DELETE /api/v1/groups/:id`。让外部系统把自己的分组（如 SeAT 小队）镜像成权限组，不用在网页里一个个手建 |
| `DELETE /api/v1/groups/:id` | 删除权限组（`members:write` + `BOT_GROUP_DELETE=1`，默认关）：200 → 组消失、所有成员身上的这个组被清掉、记 `log.groupDelete`，返回最新全部组；开关没开 403 `err.botGroupDelete`（先判开关再判组）；组不存在 / 已删除 404 `err.groupMissing`；被频道进入 / 可见 / 看人数规则引用 409 `err.groupInUse`（组与成员都不动）。SeAT 删小队时用它同步删组 |
| `POST /api/v1/rooms/<id>/access` | 设置频道访问规则（`members:write`），以上游 v0.7.0 §3.16 为底（`err.seeNeedHidden` / `err.hiddenNeedRole`），并保留我们的三级深度语义，见下表；`GET /api/v1/meta` 的频道多出对应字段 |
| `EXTRA_ORIGINS=https://a,https://b` | 多入口节点：除 `PUBLIC_ORIGIN` 外，这些 origin 的写请求也算同源（上游只认 `PUBLIC_ORIGIN` 一个）。其余 Origin 仍一律 403 |
| `SFU_PUBLIC_IPS=主机名=IP,…` | 多入口节点：SFU 是 ICE-lite，SDP 里只有一个候选地址（`SFU_PUBLIC_IP`）。按玩家所用入口主机名（`Host` 头）把候选地址换成该节点的公网 IP，节点用 UDP 转发把语音接到源站。部署见 `deploy/README.md` |
| `GET /source` → `SOURCE_URL` | AGPL §13 源码入口，部署修改版时**必须**把 `SOURCE_URL` 设成本仓库的公开地址 |

`BOT_ADOPT_ORPHAN` 不再被识别（写在 `.env` 里无害）：孤儿账号由上游 v0.7.0 无条件接回（200 + `reattached:true`）。

## 频道访问：三条规则（进入 / 可见 / 看人数）

规则语义以上游 v0.7.0 为准（三条规则已并入上游）；三级频道深度语义是本仓库的保留项。

| 规则 | 字段 | 含义 |
|---|---|---|
| 进入 | `minRole`、`allowedGroups` | 谁能加入这个频道；管理者可进入其管辖频道 |
| 可见 | `seeMinRole`、`seeGroups` | 谁能**看到**这个隐藏频道（可以只看得见、进不去）。设了任一项频道即对其他人隐藏；一旦设置就只按它判断。站长始终可见 |
| 看人数 | `peekMinRole`、`peekGroups` | 谁能看到频道里有几个人、有谁。没设时按上游原有回落；设了就只按它判断，站长恒可看、管理者没有后门 |

每条规则内，**设了的条件都要满足**：最低身份与权限组同时设就都要满足，只设一项就只看那一项；两项都没设 = 该规则未启用（人人满足，是否启用看 `hasSeeRule` / `hasPeekRule`）。
「可见」规则一旦设了就**只**按它判断，与进入规则无关：满足进入但不满足可见的人看不见，也进不去；站长始终可见，MA / CA 等管理该频道的管理者没有后门。没设可见规则时按上游原有的进入规则回落。「看人数」规则同理：站长恒可看，其余按规则，管理者没有后门。能进入的人一定看得见（进入校验先过可见）。
过滤在**服务端按人完成**（沿用上游的「真隐身」机制：频道列表、成员的 `room` / `talking`、权限组定义与成员身上的组标签都按人裁剪），没权限的人收到的数据里就没有这些信息。规则目前**只能通过 Bot API 设置**（网页管理界面没有对应控件）。

```sh
# 例：team-a 仅情报组可进；情报组和指挥组看得见；只有情报组看得到里面有谁
curl -s -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"allowedGroups":["<情报组id>"],"seeGroups":["<情报组id>","<指挥组id>"],"peekGroups":["<情报组id>"]}' \
  https://voice.example.com/api/v1/rooms/team-a/access
```

## 身份显示名（自定义 / SeAT 小队）

身份还是 OW / VP / MA / CA / CA2 / 会员 / 嘉宾 / 游客，显示名可以换（该接口已并入上游 v0.7.0）：

```sh
curl -s -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"roleNames":{"owner":"CEO","vp":"总监","ma":"指挥","ca":"FC","ca2":"管理"}}' \
  https://voice.example.com/api/v1/role-names
```

- 只改显示，不改权限；`/api/v1/meta` 的 `roleNames` 可读回。
- 名字最长 20 字，不能含 `< > & " ' \`` 和控制字符，不能重名（重名 409 `err.roleNameDuplicate`）；传空字符串恢复默认名。
- SeAT 插件的「身份显示名」列会优先用这里的自定义名；留空时回落到所选 SeAT 小队名，再回落到默认名。插件保存后会调用这个接口，不需要在 RallyVox 里手动改。
- 显示名随登录后的社区快照（`guild.roleNames`）下发，**不再写进公开的 `/i18n.js`**；未登录拿不到，浏览器刷新后生效。

## 成员频道位置隐私

- **右侧成员列表 / 资料卡**：所有人只显示「在线」/「离线」，不显示别人在哪个频道——同频道、MA、VP、OW、站长也一样。
- **左侧语音频道树**：按频道自己的「看人数 / 有谁」规则（`peekMinRole` / `peekGroups`）显示成员；有权限的看得到谁在频道里，没权限的看不到。本人所在的频道始终保留自己。
- 实现上，服务端照常下发成员的 `room`（`voice.js` 建连要用；而且同一分桶的人共用同一份成员列表与增量，列表里不能有「因观看者而异」的字段——seat16–19 曾给「别人」打 `roomHidden` 标，结果先连上的人的位置会泄露给所有人、别人的进出提示音失效，seat20 起改正），由前端按「是不是本人」决定显示不显示别人的位置（`hidesRoom`）。它只管**显示**：同频道才有的功能（悬浮窗名单、进出提示音、触屏资料卡里的音量条）照旧按 `room` 判断。**这是展示层隐私，不是加密**：浏览器开发者工具里仍能看到 `room` 字段。要连底层字段也隐藏，需要改成纯 SFU 服务端路由。
- 配置示例（只让 MA 及以上看到 `team-a` 里有谁）：

```sh
curl -s -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"peekMinRole":"ma"}' \
  https://voice.example.com/api/v1/rooms/team-a/access
```

  没设 `peekMinRole` / `peekGroups` 时默认人人可见；要严格限制就显式设门槛。规则目前只能通过 Bot API 设置，网页管理界面没有对应控件。

## 管理层与 Bot 令牌

- **身份**：VP / MA / CA / CA2 由 SeAT 小队映射；OW 只能由站长在 RallyVox 里移交（`POST /api/v1/guild/owner` 也可，但仍需管理面）。SeAT 的 sync 不会把任何人设成 OW。
- **OW 保底账号**：纯手工 OW（没有 EVE 身份）不参与 SeAT 同步、不会被自动移出，也不计入「一轮移出人数」的熔断分母；密码仍由站长在 RallyVox 里重置。
- **VP / MA 任命与降级**：SeAT 同步时带 `manageProtected:true`；取消小队映射会把 VP/MA 降回成员。VP 仍有每社区最多 3 位的上限。
- **密码**：普通成员可在 SeAT 页面自助设置；开启 `BOT_MANAGE_PROTECTED=1` 且令牌带 `members:admin` 后，OW / VP / MA 也可由 SeAT 代设（会登出该成员所有设备）。`EXTERNAL_PASSWORD_ONLY=1` 会禁止有外部身份的账号在 RallyVox 里自改用户名 / 密码 / 邮箱。
- **Bot 令牌**：只有站点站长（`superAdmin`）能创建、吊销、查看列表；OW / VP / MA 一律 403 `err.botTokenOwner`。令牌明文只在创建时显示一次，库里只存摘要。
- **最小权限**：只读成员 / 日志用 `members:read` / `audit:read`；要管 VP/MA 或代设管理层密码才加 `members:admin`，并同时开 `BOT_MANAGE_PROTECTED=1`。

## 组内喊话（group:<id>）

喊话目标除了频道 / 全员广播，还可以是权限组：`target` 传 `group:<组 id>`，只有当前持有该组的成员能听到，与双方所在的语音频道无关。

- **谁能喊**：只有 CA 及以上（FC 及管理层）。普通成员即使持有某个组（比如人人都在的「全员」组）也不能喊，否则等于全员广播。MA 及以上可对任意组喊话；CA 只能对自己所在的组喊话，不能借组喊话跨组骚扰。
- **谁看得到谁在喊**：说话态（谁在对哪个组喊话）只下发给「持有该组的成员、MA 及以上、说话者本人」；其他人——包括 OBS 叠加页——看到的是没在说话，既看不到谁在喊，也看不到喊给哪个组。声音本来就只发给组内成员。
- 组内喊话不改变频道、不落文本消息；被移出组或被降到 CA 以下时，服务端立即清掉正在进行的组喊话。

## 三级频道（`ROOM_LEVELS=3`）

上游频道只有两级：顶级频道 + 二级子频道（`room.parent` 指向顶级）。用户要「联盟 → 各家军团 → 各军团的会议室 / 集结」三层。`ROOM_LEVELS=3` 允许第三级，**3 级就够，不允许更深**；默认 `2` 时行为与上游完全一致。

- **层级定义**：第 1 级 = 顶级（无 `parent`），第 2 级 = 直接子频道（`parent` 指向顶级），第 3 级 = 孙频道（`parent` 指向二级）。层级由 `parent` 链推导，不新增数据库结构。
- **`path` 的存储规则**：第 3 级频道才存 `path`（`[顶级 id, 上级 id]`，不含自己）；第 1、2 级**不存任何新字段**（由 `parent` 推导）。所以 `ROOM_LEVELS=2` 时存储与下发和上游逐字节一致。创建时 `path = [...roomPath(parent), parent.id]`，只有 `path.length > 1` 才写进对象；移动频道（见下节「移动频道」）时整棵子树一起重算，仍然只写第 3 级。
- **管理范围**：OW / VP / MA 管全部（不变）。CA 管「自己 scope 的频道」及其下面所有层级（`room.id === scope || roomPath(room).includes(scope)`）；CA2 只管 scope 那一个频道（不变）。CA 的 scope 须还能再挂子频道（两级时 = 顶级，三级时第 1、2 级都行），CA2 的 scope 须有 `parent`（第 2 或第 3 级）。
- **连带删除**：删除一个频道会连带删除它的全部下级（任意深度）；挂在这些频道上的 scoped 角色（CA / CA2）降级为成员、`mutedIn` 里对这些频道的禁言清掉、别的频道的 `listenFrom` 摘掉、临时访客链接吊销、频道里的人移回接待频道。接待频道（或它的任一上级）不可删。
- **隐藏 / 访问权限变化后移人**：隐藏一个频道时，它的全部下级里已无权留下的人一并移回接待频道；接待频道的任一上级都不能被设限制或隐藏；设置接待 / 挂机频道时，「任一上级隐藏」也算隐藏（`hiddenIn`）。
- **喊话**：分层喊话 `branch:<频道 id>` 的目标可以是任一**有下级**的频道（不再要求顶级）；收听者所在频道在 `branch` 这一支里（含任意下级）就能听到。
- **禁言继承**：`mutedIn` 里含本频道或任一上级，即视为被禁言。
- **名称唯一性放宽**：频道名改为「同一上级之下不重名」——顶级频道之间不重名，不同上级下可以有同名频道（每家军团下都能有自己的「会议室」「集结」）。这条**不依赖开关**，默认环境下也生效。
- **`ROOM_MAX`**：每个社区的频道数上限，默认 40（与上游一致），`0` / `unlimited` / `infinite` = 不限。
- **回滚注意**：建了第三级频道之后，退回不认识 `path` 的旧版本前，**要先删掉第三级**——旧代码删上级只会连带删直接子频道，删不掉孙级，会留下孤儿频道。

## 移动频道（改上级）

频道建好后可以改上级（Mumble 式的「把频道拖进另一个频道」），不用删了重建。

- **入口**：在频道树上把频道行拖到另一个频道行 = 变成它的子频道；拖到树的空白处或拖拽时出现的「移到顶层」= 变成顶级。频道设置对话框里也有「移动到…」下拉（手机 / 触屏用）。
- **浏览器兼容**：拖拽在 Chromium 内核浏览器（含桌面客户端）上做过真浏览器验证；若别的浏览器拖不动频道行（频道行是 `<button>`，个别浏览器不让拖按钮），请用频道设置里的「移动到…」，效果相同。手机上没有拖拽，只能用「移动到…」。
- **谁能移**：OW / VP / MA 可以移动任何自己看得见的频道（目标上级也要看得见；移到顶层同样要求 shout 权限）；CA 只能移动自己 scope 之内、且不是 scope 本身的频道，目标必须在 scope 之内，不能移到顶层；CA2、会员、嘉宾、游客都不能移动。看不见的隐藏频道按不存在处理（404）。
- **规则**：目标上级必须还能再挂子频道；不能移到自己或自己的下级（环）；整棵子树一起算层级，移动后不能超过 `ROOM_LEVELS`；目标上级下不能有另一个同名频道；接待频道所在的子树只能移到没有隐藏 / 进入 / 可见 / 看人数限制的上级链下；移动后若某个 CA 的 scope 不能再挂子频道、或某个 CA2 的 scope 失去上级，会被拒绝。移动整棵子树后，服务端会把已经无权留在原频道的人移回接待频道。
- **调整顺序**：把频道拖到兄弟行的**上沿 / 下沿** = 排到它前面 / 后面（拖到行中间仍是变成它的子频道）；频道设置里的「移动到…」旁边有 **▲ / ▼**，在同级可见兄弟里上移 / 下移，可连点。顺序保存在频道可选字段 `order`（数字）里，同级排序键是 `order ?? num ?? 0`：从没排过序的频道**没有 `order` 字段**，默认仍按创建时递增的 `num` 排序；调序只写 `order`，不改频道在数组里的位置。新频道创建时 `num` 取「已有 `num` / `order` 的最大值 + 1」，所以总排在同级最后；`GET /api/v1/meta` 的 `rooms` 也按同一顺序返回，SeAT 插件看到的顺序与界面一致。只调顺序不改权限，不会把人移出频道；目标就是当前位置时返回 `unchanged:true`，不写库也不写日志。（顺序存在频道的可选字段 `order` 里：排序键 = `order`，没排过序的用创建时递增的 `num`；调序只改被移频道自己的键、取新邻居键的中点，不动别的兄弟〔含你看不见的隐藏频道〕，所以不会暴露隐藏频道的存在；新建频道的 `num` 取现有 `num` / `order` 最大值 + 1，始终排在同级最后。）
- **数据**：改上级时只改被移频道及其全部下级的 `parent` / `path`，频道 id、数组位置和其它字段都不变；调顺序时只改 `order`。`path` 仍只写第 3 级，默认两级时移动不会产生任何 `path` 字段，存储与上游一致。
- **接口**：`POST /api/room-move`，body `{room, parent, before?}`。`parent` 为 `null` / 缺省 = 顶层；`before` 为兄弟频道 id = 插到它之前，`null` / 缺省 = 排到最后。`before` 必须是目标上级下另一个看得见的频道，否则 400 `err.moveBefore`；只调顺序时用新的 `log.reorderRoom` 日志（`before` 那个频道也在日志 meta 里）。
- **对 SeAT 插件无影响**：移动只改上级关系，**频道 id 不变**；插件按 id 引用频道（成员 scope、访问规则、接待 / 挂机频道等）都不需要跟着改。管理日志里会记 `log.moveRoom`（从哪个上级到哪个上级，顶层也照记）。
- **没有变化时**：目标就是当前上级，接口返回 `unchanged:true`，不写库也不写日志。

## 频道单向监听上限（`LISTEN_MAX`）

上游把「频道级单向监听」（`room.listenFrom`）的来源个数写死为 3。`LISTEN_MAX` 把它改成可配置，默认 `3`（与上游完全一致），`0` / `unlimited` / `infinite` = 不限。

- **语义**：频道监听是**单向**的——设了「A 监听 B」后，A 里的人听得到 B 里的人说话，反过来听不到；**只认一跳、不传递**——C 监听 B、B 监听 A 时，A 里的人说话 C 也听不到（C 只听得到 B 里的话）。要让两个频道「互相监听」，必须**两边各设一次**（A 监听 B、B 监听 A）。
- **个人旁听上限仍是 2**（`/api/listen`、`member.listening`、`listening.length >= 2` → 409 `err.listenLimit`），本开关不改变它。
- **取值**：`0` / `unlimited` / `infinite` = 不限；其它按正整数；非法值按默认 3（写法照抄 `MEMBER_MAX` / `ROOM_MAX`）。只放大「谁听谁」的判定上限（`canHear` 里是数组 `includes`，上限放大不影响性能）；每个听者同时最多收 `SFU_SLOTS` 路的限制不变。
- **界面文案**：设了非默认值（`listenMax !== 3`）时，`/i18n.js` 末尾追加 `err.listenLimit` 与 `app.room.listenFrom` 的覆盖（沿用上游标点：中文半角逗号 / 括号；不限时去掉数字、措辞换成「不限 / any number」）；默认 3 时输出与上游逐字节一致。
- **校验顺序不变**：`/api/room-settings` 里仍是「上限 → SFU → 权限」，所以没开语音转发（SFU）时设来源会得到 409 `err.listenNeedSfu`（而不是 400 `err.listenLimit`）。

## EVE 主角色肖像当头像（`EVE_AVATAR=1`）

SeAT 同步来的账号，头像 = 该账号 **EVE 主角色**的肖像，和 Mumble 保持一致。Mumble 那边是桥接进程自己去 `https://images.evetech.net/characters/{角色id}/portrait` 拉图并缓存 1 小时当 Mumble 头像；RallyVox 这边照同样思路，但**由 RallyVox 服务端拉取并缓存、同源提供**，浏览器不直连 EVE 图片服务（玩家多在国内直连不稳，也不想让每个玩家的 IP 都去连 CCP 的 CDN）。**SeAT 插件不用改**——同步时已经把全部 EVE 角色放进 `identities`（`{provider:'eve', id:'<角色id>', name, corpTicker, …, main:true|false}`），`main:true` 的就是主角色。

- **行为**：开关打开后，`publicMember` / 本人账号视图里的 `avatar` 变为 `eve-<账号id>-<10 位十六进制>`（HMAC-SHA256 前缀），前端照常渲染成 `/files/<avatar>`，由服务端返回当前主角色的肖像。**URL 里不含角色 id**（公开的成员视图不含任何角色 id），主角色换了 URL 就变、浏览器缓存自然失效，从 URL 也反推不出角色 id。
- **手工账号 / 无 EVE 身份的账号不受影响**：`identities` 里没有 `main:true` 的纯数字 `eve` 角色时，`avatar` 仍是自己上传的普通文件 id，编辑资料弹窗照常能换头像。
- **受管账号不能自己上传头像**：`POST /api/upload` 且 `purpose:'avatar'` 返回 403 `err.avatarManaged`；`purpose:'chat'` 等其它用途不受影响。前端编辑资料弹窗里「更换头像」按钮隐藏、提示改为「头像由 SeAT 同步，使用你 EVE 主角色的肖像。」。
- **关开关即恢复**：图只放内存缓存、拉图路径上不写库、不改数据库结构；关掉 `EVE_AVATAR` / 回滚镜像即恢复原状（`/files/eve-…` 回到「找不到文件 → 404」）。
- **环境变量**：`EVE_AVATAR=1` 打开；`EVE_IMAGE_BASE`（默认 `https://images.evetech.net`）与 `EVE_AVATAR_TTL`（秒，默认 3600）仅测试用（可指向 `http://127.0.0.1:<端口>` 的假图片服务）。
- **拉取与缓存**：只拉成员**自己**的主角色；`GET {EVE_IMAGE_BASE}/characters/<角色id>/portrait?size=128`，`redirect:'manual'`（3xx 当失败）、8 秒超时、响应体上限 256 KB、只收 HTTP 200 且魔数是 JPEG / PNG（Content-Type 以魔数为准）。内存缓存新鲜期 1 小时；过期重新拉，拉失败继续用旧图（最多 7 天）；一次都没成功过且拉失败 → 502 `err.avatarFetch` 并记 60 秒失败冷却（冷却期内不再去拉）；同一角色并发请求去重；全局并发上限 4；缓存条目上限 2000（超了删最旧的）；ETag = 字节 sha1 前 16 位十六进制。服务启动后延迟 2 秒后台预取所有受管账号的肖像（失败静默、不阻塞启动）。

## 作战通知外推改由 SeAT 转发（`ALERT_FORWARD=1`）

RallyVox 的「作战通知」发布时，MA+ 勾了「外推」的通知原本只推到社区配置的外部群机器人（Discord / Telegram / Slack / 企业微信 / 钉钉 / 飞书）。用户 SeAT 里已有 QQ 机器人（NapCat + 官方 QQ 桥，统一出口 `QqRelay`，带防封节流），要让「外推」的通知也能发到 QQ 群。**不让 RallyVox 自己直连 QQ**（节流与凭据都在 SeAT 那边），而是 RallyVox 把「勾了外推」的通知记下来，开放一个 Bot API 给 SeAT 插件来取（拉取模式）。本仓库只做 RallyVox 这一侧；SeAT 插件另有人做。

### 行为

- 环境变量 `ALERT_FORWARD=1`（默认关）。打开后，「作战通知」勾了「外推」的通知会被**记下来**（通知对象多一个可选字段 `external:true`，存在现有文档里），由 SeAT 插件来取并转发到 QQ 群；原有的 webhook 外推照旧（配了 webhook 的照推，同时被记下来给 SeAT 取）。
- 前端只有在配了 webhook **或**开了转发时才显示「外推」勾选框。

### 接口约定（RallyVox fork 与 SeAT 插件两边共同遵守）

- RallyVox 环境变量 `ALERT_FORWARD=1`（默认关）：打开后，「作战通知」勾了「外推」的通知会被记下来，由 SeAT 插件来取并转发到 QQ 群。
- `GET /api/v1/meta` 的响应里多一个布尔字段 `alertForward`（环境变量是否打开）。
- 新端点 `GET /api/v1/alerts?since=<毫秒时间戳，默认 0>&limit=<1–100，默认 50>`，令牌权限 `ops:read`（没有 → 403 `err.botScope`）：
  - 开关没开 → `200 {"enabled": false, "alerts": []}`；
  - 开关打开 → `200 {"enabled": true, "alerts": [ … ]}`：只含「勾了外推」的通知（存储里有 `external: true` 的），且 `at > since`，按 `at` 从旧到新，最多 `limit` 条。每条：
    ```json
    { "id": "<uuid>", "at": 1764900000000, "startAt": 1764900600000, "level": "normal" | "urgent",
      "title": "…", "note": "…" (没有就是空串), "byName": "发布者名字",
      "room": { "id": "lobby", "name": "大厅", "num": 1001 } | null,
      "scope": { "type": "all" | "roles" | "rooms" }, "targets": 12 }
    ```
    （`at` = 发布时刻，`startAt` = 集合开始时刻，都是毫秒；`room.num` 是频道的数字编号，RallyVox 的进入链接是 `<站点地址>/#c=<num>`；`targets` = 通知目标人数。）
- `external` 不下发给网页端（`alertView` 里剔除）。

### SeAT 插件侧怎么用

SeAT 插件 `seat-rallyvox-system` 每约 30 秒用上面的接口取一次新通知（游标 = 已处理的最大 `at`），格式化成纯文本，经 seat-qq-center 的统一出口 `\Seat\QqCenter\Services\QqRelay::send(int $qqGroupId, string $message): bool` 发到管理页「作战通知 → QQ 群转发」里选定的 QQ 群（QQ 官方机器人那条通道不允许消息里带链接）。

**默认关闭 = 与上游行为完全一致**（存储里的通知对象、`/api/state`、`/api/v1/*`、网页行为都不变）。

## 按权限组发作战通知与 Bot 删组（`ALERT_GROUPS` / `BOT_GROUP_DELETE`）

SeAT 把小队镜像成 RallyVox 的权限组后，作战通知也要能直接按这些组发；SeAT 删小队时，对应的组也要能删掉。两个能力各有一个默认关闭的环境变量。

### 按权限组发作战通知（`ALERT_GROUPS=1`）

- 网页发布表单的范围下拉多一个「按小组(权限组)」，只列出发布者「管得了」的组：OW 任意；VP 普通组 + 自己持有的密室组；MA 只能普通组（与 `canAssignGroup` 同一口径）。没有可选的组时给一行提示。
- Bot API 也可以按组发（`alerts:write`，Bot 不限组）：`scope: { "type": "groups", "groups": ["<组 id>", …] }`。`groups` 会去重；空选择或有不存在的组 → 400 `err.alertScope`；网页端非全局发布者用 `groups` → 403 `err.alertPublish`；全局发布者选了自己管不了的组 → 403 `err.alertGroup`。
- 目标 = `g.members` 里 `groups` 与所选组有交集的人（**含不在线**）；之后照旧去掉临时访客、去掉发布者；一个都不剩 → 400 `err.alertNobody`。
- 通知对象里 `scope = {type:'groups', groups:[组 id…], groupNames:[发布时的组名…]}`；组名是快照，组之后被删，老通知卡片仍能显示范围。`alertView` 原样下发。
- 开关打开时网页端 `/api/state` 多出全局字段 `alertGroups:true`，`GET /api/v1/meta` 也多出 `alertGroups:true`；`/i18n.js` 追加 `app.alert.scope.groups` / `app.alert.pickGroups` / `err.alertGroup` 的中英文文案。默认关时这些键与文案都不出现。

### Bot 删除权限组（`BOT_GROUP_DELETE=1`）

`DELETE /api/v1/groups/:id`（令牌权限 `members:write`）：

| 情况 | 响应 |
|---|---|
| 开关没开 | 403 `err.botGroupDelete`（先判开关再判组，不泄露组是否存在） |
| 组不存在 / 重复删同一个 id | 404 `err.groupMissing`（不做幂等 200，插件靠它判断「已经没了」） |
| 被任一频道规则引用（进入 `allowedGroups` / 可见 `seeGroups` / 看人数 `peekGroups`） | 409 `err.groupInUse`，组与成员都不动 |
| 成功 | 200 `{ok:true,groups:[{id,name}…]}`：从 `settings.groups` 移除、清掉所有成员身上的这个组、记 1 条 `log.groupDelete`（`logMeta(g,[],[id])`）、`notify()` |

开关打开时 `GET /api/v1/meta` 多出 `botGroupDelete:true`；默认关时接口仍存在但一律 403，且 meta 里没有这个键。

## 部署（源站 + 入口节点）

`deploy/` 里有生产落地套件：源站 compose / `.env.example`（只绑隧道地址）、节点的 UDP 转发脚本（带 SNAT）与开机 unit、1Panel / OpenResty 与 nginx 的入口反代配置，以及按顺序执行并可回滚的运行手册 `deploy/README.md`。

## 构建与运行

先取上游源码（按 `UPSTREAM` 里的 tag + commit 钉死、校验），再构建：

```sh
scripts/fetch-upstream.sh                              # 拉取并校验上游源码到 upstream/（防 tag 被移动）
docker build -t rallyvox-seat:0.7.0-seat28 .           # 从 upstream/ 源码自编 SFU、再叠 overlay/ 装配 /app
```

SFU 由 `Cargo.lock --locked` 编译，基础镜像按摘要钉死；实测编出的 `rallyvox-sfu` 与官方镜像里的逐字节相同（v0.7.0 的 sha256 为 `2954225981fda1c8f2aee68bee177c5e28bbd31222abbe31e7086dd9b24ea1ca`，换版本后要重新核对）。
其余部署照上游文档，把镜像换成 `rallyvox-seat:0.7.0-seat28`，并在 `.env` 里加：
```ini
# BOT_REMOVE_PROTECTED / EVE_BIND_LOCKED / NAME_LOCKED 是社区设置没设过时的默认值
BOT_REMOVE_PROTECTED=1
BOT_DELETE_ORPHAN=1
EVE_BIND_LOCKED=1
BOT_API_LOCAL_ONLY=1
NAME_LOCKED=1
CONNECTION_LOG=1       # 记录进入语音时的 IP 与客户端（默认关）；IP 取自入口节点的 X-Real-IP，需同时 TRUST_PROXY=1
# BOT_MANAGE_PROTECTED=1  # SeAT 全权管理 OW / VP / MA 与密码（默认关；需令牌有 members:admin，只有站点站长 superAdmin 能发这种令牌）
# EXTERNAL_PASSWORD_ONLY=1  # 有外部身份的账号只能由 SeAT 改用户名/密码/邮箱（默认关）
# MEMBER_MAX=500        # 成员数上限：不设 = 500；0 = 不限
# ALERT_FORWARD=1       # 作战通知「外推」改由 SeAT 转发（默认关；勾了外推的通知记下来给 SeAT 拉取转发到 QQ 群）
# ALERT_GROUPS=1        # 作战通知可按权限组发（默认关；只列发布者管得了的组，目标含不在线成员）
# BOT_GROUP_DELETE=1    # Bot 可删权限组（默认关；DELETE /api/v1/groups/:id，被频道规则引用 409、重复删 404）
# ROSTER_BY_ROLE=1      # 右侧成员栏只按职位列出已绑定成员（默认关；不显示在线/离线与未绑定成员，网页共享视图不再下发 online）
# ROOM_LEVELS=3         # 频道最多几级：不设 = 2（两级）；3 = 允许第三级（顶级 → 二级 → 三级）
# ROOM_MAX=60           # 每个社区的频道数上限：不设 = 40；0 = 不限
# LISTEN_MAX=6          # 频道「单向监听」来源数上限：不设 = 3；0 = 不限
SOURCE_URL=https://github.com/<你的账号>/rallyvox-seat
```

## 测试

只对 `127.0.0.1` 上的**假数据**试验实例运行：
```sh
cd tests
# 没有 Docker 栈也想快速回归：./dev-run.sh authority.sh password.sh protected.sh …（每个脚本起一个一次性实例、不带 SFU，需要 node ≥ 24；SFU 相关的 connections / nodes / group-shout 与 e2e 只能在试验实例上跑）
OWNER_CODE=<实例 .env 里的 OWNER_CODE> ./bootstrap.sh   # 开服向导 → 站长会话 → Bot 令牌 → 一个手工账号
./authority.sh                                           # 移出 VP/MA（所有者永不可移出）、孤儿接回、仍受保护项
./newfeat.sh                                             # 名字锁定（403 err.nameLocked）、语音日志端点（after/seq）与频道规则 / 泄露检查
./role-names.sh                                          # 身份显示名：新接口 {roleNames} / 读回 / 快照 guild.roleNames 下发 / 不再注入公开 /i18n.js 且 ETag 不变 / 校验（含注入字符）；真浏览器核对见 e2e/rolenames.mjs
./groups.sh                                              # 权限组批量创建 / 改名：上游 {groups:[…]} 契约、幂等、重名 / 上限 / 截断、旧写法作废
./orphan.sh                                              # 孤儿账号：再次同步无条件接回（reattached:true、保留原账号），BOT_ADOPT_ORPHAN 不再识别
./rules-and.sh                                           # 频道三规则 AND 语义：最低身份与权限组都满足 / 可见规则独占 / 站长恒可见 / 管理者无后门 / 服务端裁剪
./external-policy.sh                                     # 外部接管策略：社区设置压过环境变量（显式 false 生效）、所有者永不可移出
./member-max.sh                                          # MEMBER_MAX（只能对一次性的空社区实例跑，会灌几百个假成员；EXPECT_MAX=50|unlimited|500，见脚本头）
./local-only.sh                                          # BOT_API_LOCAL_ONLY：直连放行、带反代头 403（含无令牌 / 错令牌也是 403 不是 401）
./password.sh                                            # Bot 设置密码：校验 / 设置并登录 / 旧会话与旧口令作废 / 用户名冲突 / OW·VP·MA 不可 / 限流 / 日志与响应里没有口令
./protected-off.sh                                       # 默认环境（全关）回归：给 OW·VP·MA 设密码仍 403 err.botProtectedRole、sync 不改受保护身份、guild/owner 403 err.botManageProtectedOff、外部账号照常能改密码、members:admin 令牌 VP 失败站长成功
./protected.sh                                           # 全开（BOT_MANAGE_PROTECTED=1 EXTERNAL_PASSWORD_ONLY=1）：令牌权限、给 VP·MA·非站长 OW 设密码、sync 任命/撤换 VP·MA（manageProtected + vp 上限 + 批量）、POST /api/v1/guild/owner（幂等/并发/限流/日志）、外部账号锁定与手工账号不受影响
./external-managed.sh                                    # EXTERNAL_PASSWORD_ONLY 的判定（纯函数 externalManagedBy）：开关 × 外部身份 × 站长账号的真值表（需 RV_APP_DIR，dev-run.sh 会设）
./shared-members.sh                                      # 成员列表对所有人一致、增量重建 == 整份快照（三个人依次连上事件流再进出频道；seat16–19 的按观看者打标会让它失败）
./eve-avatar-off.sh                                      # EVE_AVATAR 关闭（默认）：带 EVE 主角色的成员头像仍为 null、/files/eve-… → 404、account.avatarManaged=false、上传头像照常
./eve-avatar.sh                                          # EVE_AVATAR=1：avatar = eve-<账号id>-<10hex> 且不含角色 id、两个观看者成员列表一致、/files/eve-… 拉图与缓存（新鲜期/304/失败冷却/旧图兜底）、换主角色、上传头像被拒、非纯数字角色 id 不受管、手工账号不受影响、错误 <v> 与不存在账号（需 node 起假图片服务）
./alert-forward-off.sh                                   # ALERT_FORWARD 关闭（默认）：meta.alertForward=false、GET /api/v1/alerts 返回 enabled:false 空列表、external:true 的通知照常发布但不记 external、网页端视图无 external
./alert-forward.sh                                       # ALERT_FORWARD=1：meta/state 的 alertForward=true（全局字段）、只拉 external 的通知（按 at 从旧到新、字段齐全）、since/limit 过滤与校验（limit=0/since=abc → 400 err.params）、无 ops:read → 403 err.botScope、网页端视图无 external、站长网页发布也记、无 MA 权限发 external 仍 403 err.alertExternal
./alert-groups-off.sh                                    # ALERT_GROUPS / BOT_GROUP_DELETE 关闭（默认）：按 groups 发通知 400 err.alertScope、/i18n.js 与 /api/state 无新增键 / 文案、meta 无新标志、DELETE 组 403 err.botGroupDelete
./alert-groups.sh                                        # ALERT_GROUPS=1：按组目标（含离线、去临时访客 / 发布者）、多组并集去重、空 / 不存在组 400、VP 未持有密室组 403 / 持有后成功、CA 403 err.alertPublish、Bot 不限组、meta/state/i18n、删组后老通知仍带 groupNames 快照
./group-delete.sh                                        # BOT_GROUP_DELETE=1：删组 200 并清掉成员身上的组、log.groupDelete、重复删 404、三条频道规则引用各 409 且组 / 成员不动、只有 members:read 403、meta 有 botGroupDelete
./roster-roles-off.sh                                    # ROSTER_BY_ROLE 关闭（默认）：/api/state（站长 / 未登录）没有 rosterByRole 键、成员仍有 online、Bot API 也有、/i18n.js 没有新文案
./roster-roles.sh                                        # ROSTER_BY_ROLE=1：站长 / 未登录 state 都有 rosterByRole:true、成员字段集合 = 默认字段集合去掉 online、Bot API 仍有 online（SSE 连上/断开时 true/false 且网页成员对象不变）、/i18n.js 的新文案
node roster-roles-ui.mjs                                  # 成员栏纯函数自检（无浏览器）：绑定过滤、按 roles 顺序分组、组内按名字排序、在线不提前、不改共享列表
node alert-groups-ui.mjs <覆盖后的 /app>                  # 无浏览器自检：范围类型 / 可选的组 / 范围文字（groups 快照与老通知不崩），需 Node ≥ 24
./room-levels-off.sh                                      # ROOM_LEVELS/ROOM_MAX 关闭（默认）：meta/state roomLevels=2、二级下再建 → 400 err.parentRoom、CA scope=二级 → 400 err.caScope、CA2 scope=顶级 → 400 err.ca2Scope、名称唯一性放宽（不同上级同名成功 / 同上级重名 409 / 顶级重名 409）、ROOM_MAX=40 到顶
./room-levels.sh                                          # ROOM_LEVELS=3 ROOM_MAX=60：三级链（path 只在第三级、三级之下不能再建）、CA 管 scope 及全部下级 / CA2 三级 scope / Bot 同步校验、连带删除（移人 + scoped 角色降级）、隐藏连带、接待频道在三级时的限制、按频道发通知连带三级、名称唯一性、ROOM_MAX=60
./room-order.sh                                           # 移动频道第二步（ROOM_LEVELS=3 ROOM_MAX=60）：同级插到兄弟前 / 最后、跨上级带 before、不带 before 排最后、已在位置 unchanged 且不写日志、before 非兄弟 / 自己 / 不可见 → 400 err.moveBefore、CA 在 scope 内调序而到顶层 / scope 外 403、只调序不驱逐在线的人、调序后新建排同级最后、Bot meta 顺序与排序一致、没排过序的频道没有 order、两个不同观看者的频道列表（含 order）一致
./room-order-2.sh                                         # 移动频道第二步（默认两级）：同级 / 跨上级调序、before 校验、unchanged 不写日志、调序后新建排同级最后，全程不产生 path
./room-levels-model.sh                                    # 频道层级纯函数单测（roomPath / roomDepth / canHaveChildren / inBranch / hiddenIn / manages / canDeleteRoom / isMutedIn / canShoutTo / canHear；沙箱无 SFU，语音纯函数用它覆盖）
./room-levels-max0.sh                                     # ROOM_MAX=0（不限）：超过默认 40 上限后仍能建频道（建到 45 个都成功）
./listen-max-off.sh                                        # LISTEN_MAX 不设（默认 3）：设 4 个来源 → 400 err.listenLimit、设 3 个 → 409 err.listenNeedSfu；/i18n.js 不追加覆盖、基础文案仍是「最多 3 个 / up to 3」
./listen-max.sh                                            # LISTEN_MAX=6 ROOM_MAX=60：设 6 个来源 → 409 err.listenNeedSfu、7 个 → 400 err.listenLimit；/i18n.js 覆盖文案数字是 6
./listen-max-unlimited.sh                                  # LISTEN_MAX=0 ROOM_MAX=60：设 20 个来源 → 409 err.listenNeedSfu（不是 400）；/i18n.js 覆盖文案是「不限」版本
./listen-max-invalid.sh                                    # LISTEN_MAX=abc / -1 / 1.5（各用 dev-run.sh --env 跑一遍）→ 设 4 个来源仍 400 err.listenLimit
./listen-max-sfu.sh                                        # 【需要带 SFU 的实例】频道单向监听真实语音路由：设 5 个来源读回 listenFrom、单向（来源说话监听频道听得到 / 反过来听不到）、互相监听（各设一次）、只认一跳不传递、删来源频道自动摘掉
./branch-shout-sfu.sh                                  # 【需要带 SFU 的实例，ROOM_LEVELS=3】三级里分层喊话的真实语音路由：建三级树，站长 / 顶级 CA / 军团 CA 分别对 branch:<频道> 喊话，用 SSE 的 voice-slots 核对谁收得到（整棵树含三级、不越界、权限边界、喊话中换频道、删上级连带删三级）
./connections.sh                                         # 连接记录：进入语音时记下 IP 与客户端、去重、增量读取、资料卡权限、状态快照里没有 IP（实例需 CONNECTION_LOG=1、TRUST_PROXY=1，SFU 开着）
./group-shout.sh                                         # 组内喊话：只有 CA 及以上能喊（CA 只能喊自己所在的组）；说话态只给组内成员 / MA 及以上 / 说话者本人看（含 OBS 叠加页）；停止与降级后收回（建组改用上游 groups 接口）
./overlay-view.sh                                        # 悬浮窗 / 叠加页的名字渲染（纯函数，在一次性容器里跑镜像里的文件，不需要实例）：显示名已含角色名时不再重复接一段
./nodes.sh                                               # 多入口：SDP 候选地址按 Host 改写、EXTRA_ORIGINS（实例需带 SFU_PUBLIC_IPS / EXTRA_ORIGINS，见脚本头）
./forward-udp-docker.sh                                  # 在一次性容器里验证 deploy/node/forward-udp.sh（DNAT + SNAT、幂等、可移除）
node udp-probe.mjs <站点 URL> --user … --pass … --expect-ip <节点 IP>   # 不用浏览器，端到端验证「玩家→节点→源站 SFU」的 UDP 链路
e2e/profile-conn.sh                                      # 真浏览器：普通成员进语音 → 站长的资料卡里看得到「连接 IP · 客户端」，普通成员看不到（需 CONNECTION_LOG=1）
e2e/groupshout.sh                                       # 真浏览器三人：同组跨频道收得到音频、同频道不在组的人收不到且界面上看不到谁在喊（建组改用上游 groups 接口；见 tests/e2e/README.md）
e2e/account-form.sh                                     # 真浏览器：「账号与安全」表单各输入项的显隐（全关 = 与上游一致；EXTERNAL_PASSWORD_ONLY 只锁带外部身份的账号；见脚本头的三种实例配置）
e2e/same-room.sh                                        # 真浏览器两人：同频道才有的功能（进出提示音、触屏资料卡音量条）照常，别人的频道不显示、不因谁先连上而泄露（RV_FIRST=A|B、RV_TOUCH=1 各跑一遍）
e2e/eve-avatar.sh                                       # 真浏览器：EVE 主角色肖像当头像（成员面板 A/B 头像 <img> 以 /files/eve- 开头且真的加载、C 是首字母占位；B 的编辑资料隐藏更换头像按钮并显示 SeAT 同步提示、C 的按钮可见；全程无页面错误）
e2e/alert-forward-ui.sh                                 # 真浏览器：作战通知「外推」勾选框的可见性（ALERT_FORWARD=1 时可见、不设时不可见；实例没有任何 webhook）、勾上发布后 GET /api/v1/alerts 里出现它；全程无页面错误（脚本自己用 dev-instance.sh 起两个一次性实例）
e2e/roster-roles.sh                                     # 真浏览器：成员栏按职位列已绑定成员（ROSTER_BY_ROLE=1）——身份组顺序、组内按名字排、无在线/离线文字与 offline 类、资料卡不写在线/离线、临时访客链接对话框没有「人在线」；关闭实例仍有离线分组（脚本自己用 dev-instance.sh 起两个一次性实例）
e2e/room-levels.sh                                      # 真浏览器：三级频道（ROOM_LEVELS=3）——右键顶级/二级「添加子频道」、三级没有；三级缩进比二级大 16px；「新建频道」上级下拉没有三级；喊话目标有「含子频道」；两个军团下各建同名「会议室」；默认两级实例二级右键没有「添加子频道」（脚本自己用 dev-instance.sh 起两个一次性实例）
```

## 跟进上游

当前已跟进到上游 v0.7.0（`UPSTREAM` 里钉死 tag + 完整 commit）。下次跟进时：

1. 改 `UPSTREAM`（tag + 完整 commit，钉死到新版本）。
2. 取新旧两份源码：`scripts/fetch-upstream.sh <旧 tag> <旧 commit> upstream-old`、`scripts/fetch-upstream.sh <新 tag> <新 commit> upstream-new`。
3. `scripts/rebase-overlay.sh upstream-old upstream-new overlay-next`：对每个 overlay 文件做三方合并（`git merge-file`），冲突处手工合并 `[fork]` 段；看总冲突数，把 `overlay-next/` 里满意的结果替换进 `overlay/`（旧文件可保留、自行比对）。
4. 重新生成补丁（`diff -u`）并用 `patch -p1` 回放核对，确认与 `overlay/` 逐字节一致。
5. 跑全套测试（`tests/dev-run.sh` + `tests/e2e` 真浏览器），全绿再构建。
6. 构建后 `scripts/compare-images.sh <旧镜像> <新镜像>` 核对 /app 内容与权限、SFU 字节与 `.Config` 是否一致。

## 容量（实测参考）

成员数上限只是一道保险，真正的约束在别处：单机语音按「同时在线」算（上游压测 300 人），成员总数只影响首次连接的快照体积和 O(成员数) 的遍历（之后的状态推送是增量补丁）。
用 `MEMBER_MAX=0` + `sync-batch` 灌假成员实测（容器 2 核 / 1G；每个成员约 400 字节快照；数据是合成的，名字重复多，压缩比偏乐观）：

| 成员数 | 站长快照 | 构建耗时 | Bot 成员表 | 单次 sync | 容器内存 | 网页（无头 Chrome，桌面级 CPU） |
|---|---|---|---|---|---|---|
| 523 | 211 KB（gz 19） | 5 ms | 185 KB | 2 ms | 31 MiB | — |
| 1000 | 402 KB（gz 34） | 6 ms | 355 KB | 3 ms | 46 MiB | — |
| 2000 | 801 KB（gz 67） | 12 ms | 711 KB | 9 ms | 71 MiB | — |
| 5000 | 2.0 MB（gz 166） | 39 ms | 1.8 MB | 14 ms | 42 MiB | — |
| 10000 | 4.0 MB（gz 331） | 63 ms | 3.6 MB | 29 ms | 81 MiB | 9.2 万个 DOM 节点，主线程累计卡顿约 2 s（最长 1 s） |

服务端到 1 万成员都很轻；先扛不住的是**网页**：成员面板没有虚拟滚动，全部成员（含离线）都渲染成 DOM，弱设备上几千人起就会明显卡。
首次连接要下发整份快照（SSE，反代通常不压缩 `text/event-stream`），每个成员约 0.4 KB。建议给 `MEMBER_MAX` 设个有限的大数（如 3000）而不是 0。

## 已知限制

- 三条频道规则没有网页界面，只能由 Bot（SeAT）设置；网页里改频道权限时不会动这些字段，但把设了可见规则的频道「取消隐藏」会被拒绝（见 `err.seeNeedHidden`），没有进入权限 / 权限组 / 可见规则时也不能隐藏（见 `err.hiddenNeedRole`）。
- 「可见」组（`seeGroups`）与「进入」组（`allowedGroups`）对看得见该频道的人可见（与上游对可见频道的行为一致）；「看人数」组（`peekGroups`）只给本组成员看。
- 同步来的账号没有本地密码，首次靠一次性激活链接登录，之后可自设用户名和密码（上游行为）；外部系统也可以用 `POST /api/v1/members/password` 替成员设置。默认只开放普通成员；开启 `BOT_MANAGE_PROTECTED=1` + `members:admin` 后 OW / VP / MA 也能由 SeAT 代设。没开管理面时，OW / VP / MA 忘记密码只能靠邮件找回（要在站长面板里配好 SMTP 并开启「邮箱验证」）或由站长处理。
- 连接记录里的 IP 是入口节点看到的客户端地址：经 VPN / 代理 / 共享出口（网吧、宿舍、手机热点）的人会得到出口地址，同一个 IP 上出现多个账号不等于同一个人；只覆盖「进入语音」的建连，只看不进语音的人没有记录。留存很短（内存 5000 条 + 一份轮转文件），要长期保留请由外部系统拉走。
- 前端只动了几处：可见性 / 喊话判定（`model.js`，前后端共用）、悬浮窗与叠加页的名字渲染（`overlay-view.js`）、喊话菜单里的「权限组」入口与每次请求带上的 `X-RallyVox-Client` 请求头（`app.js`）、MA 及以上的成员资料卡里的连接信息栏（`app/dialogs.js`）；其余界面以及 Windows 桌面壳等客户端的行为与上游一致。
