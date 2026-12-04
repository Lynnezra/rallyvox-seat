# rallyvox-seat

[RallyVox](https://github.com/rallyvox/rallyvox) v0.6.1 加一组小补丁，让 **SeAT（或任何外部系统）成为语音权限的唯一权威**。
RallyVox 本体版权属其作者，许可证 **AGPL-3.0-only**（见 `LICENSE`）；本仓库只含修改过的 10 个源文件、构建/部署套件和测试脚本。
*English: RallyVox v0.6.1 + a small patch set so an external system (SeAT) can fully control membership, names and channel access. AGPL-3.0-only.*

## 改了什么

所有开关**默认关闭 = 与上游行为完全一致**。（0.5.x 版里的 `NAME_MAX` 已退役：上游 0.6.1 把昵称上限提到 128 字，够放「军团-昵称丨角色名」。）逐文件差异见 `patches/0001-seat-authority.patch`（可干净地打到上游 v0.6.1），被改文件头部都有 `[fork]` 标注。

| 开关 / 端点 | 作用 |
|---|---|
| `BOT_REMOVE_PROTECTED=1` | Bot 可以移出 / 拉黑 OW、VP、MA（上游一律 403）。**激活链接、授予身份、sync 改管理层角色仍受保护**：令牌泄露最坏是被删人，夺不了权 |
| `BOT_DELETE_ORPHAN=1` | Bot 移出后不再属于任何社区的账号一并删除（站长除外）。上游只删成员关系，账号和绑定的 EVE 身份成了孤儿，**同一角色再同步永远 409 `err.eveBoundOther`** |
| `NAME_LOCKED=1` | 外部系统同步来的成员不能自改昵称（防冒充管理层）；手工账号不受影响 |
| `EVE_BIND_LOCKED=1` | 成员本人不能「解绑 / 设为主角色」EVE 角色（403 `err.eveBindLocked`）。上游允许：设了用户名密码后把全部 EVE 角色解绑，账号就**脱离外部系统**——外部系统按 identities 反查成员，找不到就不再检查资格，失格也不会被移出 |
| `BOT_ADOPT_ORPHAN=1` | 成员被踢出社区（站长在界面里踢出 / 自己退出）后，账号和绑定的 EVE 身份还留在库里成了「孤儿」（不属于任何社区）。外部系统再同步这些角色时，上游回 **409 `err.eveBoundOther`，那个人再也进不来**（Bot 的 DELETE 只认本社区成员，清不掉孤儿）。开启后把该账号**接回本社区**（保留用户名、密码、语音统计）。只接「恰好一个」孤儿：站长账号不接；命中多个不同账号、或已有成员占着其中的角色仍 409；被拉黑的仍 403 |
| `BOT_API_LOCAL_ONLY=1` | Bot API（`/api/v1/*`）只收内网直连：请求带 `X-Real-IP` / `X-Forwarded-For`（= 经公网反代进来）一律 **403 `err.botLocalOnly`**，且在校验令牌之前就拒绝，外面连令牌有没有效都探测不出。上游的入口反代会把 `/api/v1/` 一并转给源站，令牌一旦泄露公网上就能直接用；外部系统走内网 / VPN 直连源站（不带这两个头）不受影响。沿用上游 `/internal/tls-ask` 的「带转发头即公网」约定 |
| `MEMBER_MAX=<n>` | 每个社区的成员数上限（不含临时访客）。上游把 500 写死在注册、邀请加入、EVE 登录、Bot 同步 6 处判断里；不设 = 500（与上游一致），正整数 = 该上限，`0`（或 `unlimited`）= 不设上限。上限也是一道保险：令牌泄露 / 同步出 bug 时账号不会无限增长。到顶后新增被拒（409 `err.memberLimit`），已有成员的更新不受影响。容量参考见下文「容量」 |
| `POST /api/v1/role-names` | 身份显示名（`members:write`）：`{"names":{"owner":"总指挥","ca":"FC"}}` 把 OW / VP / MA / CA / CA2 / 会员 / 嘉宾 / 游客 显示成外部系统自己的叫法（如 SeAT 小队名）；只改给出的身份，空字符串 / `null` = 恢复默认名。名字最长 20 字，不能含尖括号、引号、`&`、反引号和控制字符（防止注入前端字典），生效后不能重名（含另一身份正在用的默认名）。只改显示，不改权限。`GET /api/v1/meta` 多出 `roleNames`。实现：服务端在 `/i18n.js` 末尾追加一句 `Object.assign(zh / en, …)`，不改客户端代码；没设置时与上游逐字节一致；浏览器刷新后可见。名字会出现在**公开**的 `/i18n.js` 里；按请求域名对应的社区（没有则默认社区）取名字，多社区实例不适用 |
| 悬浮窗 / OBS 叠加页的名字 | 同步来的显示名已含角色名（如「军团-昵称丨角色名」）时，叠加页只显示这一个名字，不再接「/ [缩写] 角色名」——那一段是重复内容，会把一行撑得很长（`.ov-row` 是 `max-content`），浮窗里冒出横向滚动条。昵称不含角色名时仍是上游的「[缩写] 角色名 / 昵称」。另给浮窗加一小段布局补丁（单列 `minmax(0,1fr)` + 行 `border-box`）：名字再长也只会显示省略号，不会撑出横向滚动条（实测：上游在窗口 ≤360px 时就会出，补丁后 200–440px 都不出；内容不变的行宽高与上游逐像素一致）。无开关，纯前端（`overlay-view.js`），主界面不变 |
| `GET /api/v1/voice-logs?since=<ms>&limit=` | 语音进出日志（`audit:read`），旧→新，便于增量归档。库里只留 30 天 / 每社区 5000 条，须及时拉走 |
| `POST /api/v1/groups` | 创建 / 改名权限组（`members:write`）：`{"names":["组名",…]}` 批量创建（已有同名组不重复建、原样返回）、`{"name":…}`、`{"rename":<组 id>,"name":…}`。名字最长 20 字、不分大小写不能重名、每社区最多 100 个；不开放删除（组可能仍被频道规则引用）。让外部系统把自己的分组（如 SeAT 小队）镜像成权限组，不用在网页里一个个手建 |
| `POST /api/v1/rooms/<id>/access` | 设置频道访问规则（`members:write`），见下表；`GET /api/v1/meta` 的频道多出对应字段 |
| `EXTRA_ORIGINS=https://a,https://b` | 多入口节点：除 `PUBLIC_ORIGIN` 外，这些 origin 的写请求也算同源（上游只认 `PUBLIC_ORIGIN` 一个）。其余 Origin 仍一律 403 |
| `SFU_PUBLIC_IPS=主机名=IP,…` | 多入口节点：SFU 是 ICE-lite，SDP 里只有一个候选地址（`SFU_PUBLIC_IP`）。按玩家所用入口主机名（`Host` 头）把候选地址换成该节点的公网 IP，节点用 UDP 转发把语音接到源站。部署见 `deploy/README.md` |
| `GET /source` → `SOURCE_URL` | AGPL §13 源码入口，部署修改版时**必须**把 `SOURCE_URL` 设成本仓库的公开地址 |
| 修复上游 bug | 只设了权限组、没设最低身份的频道，无权者尝试进入时 `roles[undefined].name` 抛 TypeError → 500。现返回 403 `err.roomGroup` |

## 频道访问：三条相互独立的规则

| 规则 | 字段 | 含义 |
|---|---|---|
| 进入 | `minRole`、`allowedGroups`（上游已有） | 谁能加入这个频道 |
| 可见 | `seeMinRole`、`seeGroups` | 谁能**看到**这个隐藏频道（可以只看得见、进不去）。设了任一项频道即对其他人隐藏 |
| 看人数 | `peekMinRole`、`peekGroups` | 谁能看到频道里有几个人、有谁。没命中、也不管理该频道的人看到的是空频道 |

每条规则内「最低身份」与「权限组」任一命中即通过；都没设 = 该规则未启用。能进入的人一定看得见；自己所在的频道总能看；MA 及以上管理所有非隐藏频道，也能看人。
过滤在**服务端按人完成**（沿用上游的「真隐身」机制：频道列表、成员的 `room` / `talking`、权限组定义与成员身上的组标签都按人裁剪），没权限的人收到的数据里就没有这些信息。规则目前**只能通过 Bot API 设置**（网页管理界面没有对应控件）。

```sh
# 例：team-a 仅情报组可进；情报组和指挥组看得见；只有情报组看得到里面有谁
curl -s -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"allowedGroups":["<情报组id>"],"seeGroups":["<情报组id>","<指挥组id>"],"peekGroups":["<情报组id>"]}' \
  https://voice.example.com/api/v1/rooms/team-a/access
```

## 组内喊话（group:<id>）

喊话目标除了频道 / 全员广播，还可以是权限组：`target` 传 `group:<组 id>`，只有当前持有该组的成员能听到，与双方所在的语音频道无关。

- **谁能喊**：只有 CA 及以上（FC 及管理层）。普通成员即使持有某个组（比如人人都在的「全员」组）也不能喊，否则等于全员广播。MA 及以上可对任意组喊话；CA 只能对自己所在的组喊话，不能借组喊话跨组骚扰。
- **谁看得到谁在喊**：说话态（谁在对哪个组喊话）只下发给「持有该组的成员、MA 及以上、说话者本人」；其他人——包括 OBS 叠加页——看到的是没在说话，既看不到谁在喊，也看不到喊给哪个组。声音本来就只发给组内成员。
- 组内喊话不改变频道、不落文本消息；被移出组或被降到 CA 以下时，服务端立即清掉正在进行的组喊话。

## 部署（源站 + 入口节点）

`deploy/` 里有生产落地套件：源站 compose / `.env.example`（只绑隧道地址）、节点的 UDP 转发脚本（带 SNAT）与开机 unit、1Panel / OpenResty 与 nginx 的入口反代配置，以及按顺序执行并可回滚的运行手册 `deploy/README.md`。

## 构建与运行

```sh
docker build -t rallyvox-seat:0.6.1-seat11 .        # 在上游镜像（digest 钉住）上覆盖 overlay/，无编译步骤
```
其余部署照上游文档，把镜像换成 `rallyvox-seat:0.6.1-seat11`，并在 `.env` 里加：
```ini
BOT_REMOVE_PROTECTED=1
BOT_DELETE_ORPHAN=1
BOT_ADOPT_ORPHAN=1
EVE_BIND_LOCKED=1
BOT_API_LOCAL_ONLY=1
NAME_LOCKED=1
# MEMBER_MAX=500        # 成员数上限：不设 = 500；0 = 不限
SOURCE_URL=https://github.com/<你的账号>/rallyvox-seat
```

## 测试

只对 `127.0.0.1` 上的**假数据**试验实例运行：
```sh
cd tests
OWNER_CODE=<实例 .env 里的 OWNER_CODE> ./bootstrap.sh   # 开服向导 → 站长会话 → Bot 令牌 → 一个手工账号
./authority.sh                                           # 移出 OW/VP/MA、孤儿清理、仍受保护项
./newfeat.sh                                             # 名字锁定、语音日志端点、频道三规则与泄露检查
./role-names.sh                                          # 身份显示名：设置 / 读回 / /i18n.js 注入与 ETag / 校验（含注入字符）/ 恢复后与上游逐字节一致
./member-max.sh                                          # MEMBER_MAX（只能对一次性的空社区实例跑，会灌几百个假成员；EXPECT_MAX=50|unlimited|500，见脚本头）
./local-only.sh                                          # BOT_API_LOCAL_ONLY：直连放行、带反代头 403（含无令牌 / 错令牌也是 403 不是 401）
./group-shout.sh                                         # 组内喊话：只有 CA 及以上能喊（CA 只能喊自己所在的组）；说话态只给组内成员 / MA 及以上 / 说话者本人看（含 OBS 叠加页）；停止与降级后收回
./overlay-view.sh                                        # 悬浮窗 / 叠加页的名字渲染（纯函数，在一次性容器里跑镜像里的文件，不需要实例）：显示名已含角色名时不再重复接一段
./nodes.sh                                               # 多入口：SDP 候选地址按 Host 改写、EXTRA_ORIGINS（实例需带 SFU_PUBLIC_IPS / EXTRA_ORIGINS，见脚本头）
./forward-udp-docker.sh                                  # 在一次性容器里验证 deploy/node/forward-udp.sh（DNAT + SNAT、幂等、可移除）
node udp-probe.mjs <站点 URL> --user … --pass … --expect-ip <节点 IP>   # 不用浏览器，端到端验证「玩家→节点→源站 SFU」的 UDP 链路
e2e/groupshout.sh                                       # 真浏览器三人：同组跨频道收得到音频、同频道不在组的人收不到且界面上看不到谁在喊（见 tests/e2e/README.md）
```

## 跟进上游

1. 三方合并比直接 `patch` 好用：基底 = 当前 `UPSTREAM` 镜像里的 7 个文件（`docker run --rm --entrypoint cat <镜像> /app/<文件>`），我方 = `overlay/`，对方 = 新版本镜像里的同名文件；对每个文件 `git merge-file -L ours -L base -L upstream overlay副本 基底 对方`，冲突处手工合并 `[fork]` 段（0.5.4 → 0.6.1 共 7 处，集中在 `core.mjs`、`integrations.mjs`、`rooms.mjs`）。
2. 更新 `Dockerfile` 里的 `UPSTREAM` digest 和 `overlay/` 下的文件，对新版本文件重新生成补丁（`diff -u`），并用 `patch -p1` 回放确认与 overlay 逐字节一致。
3. 跑上面的测试脚本（含 `tests/e2e` 真浏览器），全绿再构建发布。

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

- 三条频道规则没有网页界面，只能由 Bot（SeAT）设置；网页里改频道权限时不会动这些字段，但把频道「取消隐藏」会被拒绝（见 `err.hiddenNeedRole`）。
- 「可见」组（`seeGroups`）与「进入」组（`allowedGroups`）对看得见该频道的人可见（与上游对可见频道的行为一致）；「看人数」组（`peekGroups`）只给本组成员看。
- 同步来的账号没有本地密码，首次靠一次性激活链接登录，之后可自设用户名和密码（上游行为）；忘记密码没有官方恢复路径，外部系统可「删除 → 重新同步 → 新激活链接」。
- 未改动任何前端界面，Windows 桌面壳等客户端行为与上游一致。
