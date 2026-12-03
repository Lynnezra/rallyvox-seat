#!/usr/bin/env bash
# 入口节点：把本机 UDP 端口转发到源站（经 WireGuard 等隧道 / 内网）。
#
# 必须带 SNAT（MASQUERADE）：WireGuard 只接受源地址落在该 peer 的 AllowedIPs 里的包；节点转发时若保留玩家的公网源地址，
# 源站侧通常会直接丢弃它。MASQUERADE 把源地址换成节点自己的隧道地址，返回包也就自然走回节点。
#
# 用法：sudo ./forward-udp.sh apply|remove|status
# 配置：环境变量 ORIGIN（源站的隧道地址，apply/remove 必填）、PORTS（默认 3479:3482，须与源站 SFU_WORKERS 一致）；
#       没设环境变量时读 /etc/default/rallyvox-forward（systemd unit 与手动执行共用这一份）。
# 幂等：重复 apply 不会重复加规则；规则都带 comment "rallyvox-voice"，remove 只删自己的。
set -euo pipefail

# 环境变量优先，其次配置文件
_ORIGIN=${ORIGIN:-}; _PORTS=${PORTS:-}
if [ -r /etc/default/rallyvox-forward ]; then set -a; . /etc/default/rallyvox-forward; set +a; fi
ORIGIN=${_ORIGIN:-${ORIGIN:-}}
PORTS=${_PORTS:-${PORTS:-3479:3482}}
TAG=rallyvox-voice
need_origin() { [ -n "$ORIGIN" ] || { echo "请设置 ORIGIN（源站的隧道地址），或写进 /etc/default/rallyvox-forward" >&2; exit 1; }; }

[ "$(id -u)" = 0 ] || { echo "需要 root（sudo）" >&2; exit 1; }

# 规则：表 链 位置(A=追加, I=插到最前) 参数…
rules() {
  echo "nat PREROUTING A -p udp -m udp --dport $PORTS -m comment --comment $TAG -j DNAT --to-destination $ORIGIN"
  echo "nat POSTROUTING A -d $ORIGIN/32 -p udp -m udp --dport $PORTS -m comment --comment $TAG -j MASQUERADE"
  # FORWARD 放行放在最前，免得被 docker / ufw 的链先丢掉
  echo "filter FORWARD I -d $ORIGIN/32 -p udp -m udp --dport $PORTS -m comment --comment $TAG -j ACCEPT"
  echo "filter FORWARD I -s $ORIGIN/32 -p udp -m udp --sport $PORTS -m comment --comment $TAG -j ACCEPT"
}

case "${1:-status}" in
  apply)
    need_origin
    [ "$(cat /proc/sys/net/ipv4/ip_forward)" = 1 ] || { echo "net.ipv4.ip_forward 不是 1，先 sysctl -w net.ipv4.ip_forward=1 并写进 /etc/sysctl.d" >&2; exit 1; }
    ip route get "$ORIGIN" >/dev/null 2>&1 || { echo "到 $ORIGIN 没有路由（隧道没起来？）" >&2; exit 1; }
    rules | while read -r table chain pos rest; do
      # shellcheck disable=SC2086
      iptables -t "$table" -C "$chain" $rest 2>/dev/null || iptables -t "$table" "-$pos" "$chain" $rest
    done
    echo "已应用：udp $PORTS → $ORIGIN（DNAT + MASQUERADE）" ;;
  remove)
    need_origin
    rules | while read -r table chain pos rest; do
      # shellcheck disable=SC2086
      while iptables -t "$table" -C "$chain" $rest 2>/dev/null; do iptables -t "$table" -D "$chain" $rest; done
    done
    echo "已移除 $TAG 的规则" ;;
  status)
    iptables -t nat -S | grep -- "$TAG" || echo "（nat 表里没有 $TAG 规则）"
    iptables -S FORWARD | grep -- "$TAG" || echo "（FORWARD 里没有 $TAG 规则）"
    # 没装 conntrack 时跳过（不能让最后一条命令的失败变成脚本的退出码）
    if command -v conntrack >/dev/null; then echo "当前 UDP 转发连接数: $(conntrack -L -p udp 2>/dev/null | grep -c "dport=${PORTS%%:*}" || true)"; fi ;;
  *) echo "用法：$0 apply|remove|status" >&2; exit 2 ;;
esac
