#!/usr/bin/env bash
# 在一次性 Docker 容器里验证 deploy/node/forward-udp.sh：造一个「节点」容器（与试验实例同网络），应用转发规则，
# 再用 udp-probe 经由它去打 SFU；并断言：① 经节点转发后收到 STUN 应答 ② 服务端看到的源地址是节点的地址（SNAT 生效）
# ③ remove 之后同样的探测不通。全程只动一个 --rm 的临时容器，不碰宿主 iptables。
# 前提：试验实例在跑（容器 rallyvox-trial-echo-guild-1，网络 rallyvox-trial_default），站长账号 admin / Admin-Trial-2026!。
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
NET=${NET:-rallyvox-trial_default}; ORIGIN_CT=${ORIGIN_CT:-rallyvox-trial-echo-guild-1}; BASE=${BASE:-http://127.0.0.1:7419}
USER_=${RV_USER:-admin}; PASS=${RV_PASS:-Admin-Trial-2026!}
ORIGIN_IP=$(docker inspect -f "{{(index .NetworkSettings.Networks \"$NET\").IPAddress}}" "$ORIGIN_CT")
NAME=rv-fwd-test
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
FAIL=0
docker run -d --rm --name $NAME --network "$NET" --cap-add NET_ADMIN --sysctl net.ipv4.ip_forward=1 -v "$HERE/../deploy/node/forward-udp.sh:/forward-udp.sh:ro" alpine:3.20 sleep 600 >/dev/null
trap 'docker stop $NAME >/dev/null 2>&1 || true' EXIT
docker exec $NAME sh -c 'apk add --no-cache iptables bash >/dev/null 2>&1 && echo "节点容器就绪（iptables 已装）"'
NODE_IP=$(docker inspect -f "{{(index .NetworkSettings.Networks \"$NET\").IPAddress}}" $NAME)
echo "节点 $NODE_IP → 源站 $ORIGIN_IP"

fwd() { docker exec -e ORIGIN="$ORIGIN_IP" -e PORTS=3479:3482 $NAME bash /forward-udp.sh "$1"; }
probe() { node "$HERE/udp-probe.mjs" "$BASE" --user "$USER_" --pass "$PASS" --udp-host "$NODE_IP" --timeout 3000 2>&1; }

echo "== apply（应用两次，验证幂等）=="; fwd apply; fwd apply >/dev/null; fwd status | head -6
RULES=$(docker exec $NAME iptables -t nat -S | grep -c rallyvox-voice); [ "$RULES" = 2 ] && ok "nat 表恰好 2 条规则（没有重复）" || bad "nat 表规则数 $RULES，应为 2"

echo "== 经节点转发探测 =="; OUT=$(probe); echo "$OUT" | sed 's/^/  /'
echo "$OUT" | grep -q "STUN Binding Success" && ok "经节点收到 STUN 应答（DNAT 生效）" || bad "经节点没有收到 STUN 应答"
SEEN=$(echo "$OUT" | sed -n 's/.*服务端看到我的地址 \([0-9.]*\):.*/\1/p'); [ "$SEEN" = "$NODE_IP" ] && ok "服务端看到的源地址是节点 $NODE_IP（MASQUERADE 生效，不是我的真实地址）" || bad "服务端看到的源地址是 ${SEEN:-空}，应为节点 $NODE_IP"

echo "== remove 之后同样的探测应不通 =="; fwd remove; docker exec $NAME iptables -t nat -S | grep -q rallyvox-voice && bad "remove 后仍有规则" || ok "规则已全部移除"
OUT=$(probe || true); echo "$OUT" | grep -q "STUN Binding Success" && bad "remove 后仍然通" || ok "remove 后探测不通（超时），证明之前能通确实靠这些规则"
echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
