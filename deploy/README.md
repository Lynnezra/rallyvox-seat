# 部署：一个源站 + 多个入口节点

```
玩家 ──HTTPS 443──▶ 入口节点（反向代理，保留 Host）──隧道──▶ 源站 <隧道地址>:7419        （网页 / API / SSE）
玩家 ──UDP 3479-3482──▶ 入口节点（DNAT + MASQUERADE）──隧道──▶ 源站 <隧道地址>:3479-3482   （语音 SFU）
```

- **源站只绑隧道（WireGuard）地址**，不暴露公网；入口节点经隧道访问源站。源站的公网 IP 不需要出现在任何 DNS 记录里。
- **SFU 是 ICE-lite，SDP 里只有一个候选地址**（`SFU_PUBLIC_IP`）。多入口靠 `SFU_PUBLIC_IPS`：按玩家所用的入口主机名（`Host` 头）把候选地址换成该节点的公网 IP，所以节点反代**必须原样传 Host**。
- 每个入口主机名各自的登录 Cookie 互不相通（上游行为）；玩家用哪个节点就在哪个主机名下登录。激活链接指向 `PUBLIC_ORIGIN`（主入口）。
- UDP 转发**必须带 SNAT**：WireGuard 只接受源地址落在该 peer 的 `AllowedIPs` 里的包，节点要把源地址换成自己的隧道地址。

## 前置条件

| 项 | 说明 |
|---|---|
| DNS | 每个入口主机名 → 对应节点的公网 IP，用「仅 DNS」（别走 CDN 代理；语音 UDP 走节点公网 IP） |
| 隧道 | 每个节点都能访问源站的隧道地址（`ping`、`curl http://<隧道地址>:7419` 通） |
| 镜像 | `docker save rallyvox-seat:<tag> \| gzip \| ssh <源站> 'gunzip \| sudo docker load'`，或在源站直接 `docker build` |
| 源码入口 | `SOURCE_URL` 指向公开的 fork 仓库（AGPL §13） |

## 1. 源站

```sh
sudo mkdir -p /opt/rallyvox && cd /opt/rallyvox
# 放入 compose.yaml 与 .env（由 .env.example 填写；OWNER_CODE 用 openssl rand -hex 24 生成；chmod 600 .env）
sudo docker compose up -d
```
验证：
```sh
curl -s -o /dev/null -w '%{http_code}\n' http://<隧道地址>:7419/api/state     # 200
ss -lntuH | grep -E '<隧道地址>:(7419|347[9]|348)'                              # 只在隧道地址上监听
```

## 2. 每个入口节点

**UDP 转发**
```sh
sudo install -m 755 forward-udp.sh /usr/local/sbin/rallyvox-forward
printf 'ORIGIN=<源站的隧道地址>\nPORTS=3479:3482\n' | sudo tee /etc/default/rallyvox-forward
sudo install -m 644 rallyvox-forward.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now rallyvox-forward
sudo rallyvox-forward status
```
**HTTPS 反代**：由 1Panel / OpenResty 管理的节点按 `node/openresty-voice.conf`；直接用 nginx 的节点按 `node/nginx-voice.conf`（含证书步骤）。改完**先校验配置再重载**。

**首次开服**：浏览器打开 `https://<入口主机名>/`，在向导第 1 步粘贴 `.env` 里的 `OWNER_CODE`，建站长账号和社区；关掉公开搜索加入，并撤销向导生成的邀请链接（成员只通过外部系统同步进入）。

**验证 UDP 链路**（不用浏览器，从任意外部机器）：
```sh
# 开服前（还没建站长）：用开服密钥，经隧道直连源站做自测，再向节点的公网 IP 发 STUN
node tests/udp-probe.mjs https://<入口主机名> --connect http://<隧道地址>:7419 --setup-token <OWNER_CODE> --expect-ip <节点公网 IP> --udp-host <节点公网 IP>
# 入口的 HTTPS 已通、但还没建站长时，也可以直接对入口地址做全链路验证（证书 / 反代 / Host 保留 / SDP 候选改写 / UDP 转发一次测完）：
node tests/udp-probe.mjs https://<入口主机名> --setup-token <OWNER_CODE> --expect-ip <节点公网 IP>
# 建好站长之后：
node tests/udp-probe.mjs https://<入口主机名> --user <站长> --pass <密码> --expect-ip <节点公网 IP>
# ✔ 候选地址与期望一致  ✔ 收到 STUN Binding Success
```

## 回滚

| 位置 | 操作 | 影响 |
|---|---|---|
| 节点 UDP | `sudo rallyvox-forward remove`（或 `systemctl disable --now rallyvox-forward`） | 只删带 `rallyvox-voice` 注释的规则 |
| 节点网站 | 删除 / 停用对应的站点配置，校验后重载 | 不影响同机其他站点 |
| 源站 | `sudo docker compose stop`（数据卷保留） | |

## 容量与运维备忘

- 语音走 SFU 转发：每位收听者同时最多收 `SFU_LOUDEST`（默认 6）路 Opus，约 30–40 kbps 一路；平时多数时间只有 1–3 人在说话。留意节点的**月流量额度**（每条语音流量会过两次：玩家→节点、节点→源站）。
- 延迟：玩家到源站的往返 = 玩家→节点 + 节点→源站；源站离玩家越远延迟越高，节点只是把线路接稳。
- 备份：每 24 小时在线备份到数据卷 `/app/data/backups`（保留 7 份）；离站备份需自行接入。
- 升级：新镜像加载后改 `.env` 的 `ECHO_IMAGE`，`docker compose up -d`；上游升级见仓库根 README 的「跟进上游」。
