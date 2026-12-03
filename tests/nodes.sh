#!/usr/bin/env bash
# 多入口节点的 API 回归：SDP 候选地址按入口主机名（Host）改写 + EXTRA_ORIGINS 同源放行。
# 前提：实例以 SFU_PUBLIC_IPS=a.test=203.0.113.10,b.test=203.0.113.20 与 EXTRA_ORIGINS=https://a.test,https://b.test 启动，
#       SFU_PUBLIC_IP=127.0.0.1，PUBLIC_ORIGIN=http://127.0.0.1:7419；站长会话 owner.jar 已由 bootstrap.sh 建好。
source "${1:-$(dirname "$0")}/lib.sh"
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
FAIL=0
FP=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' | tr a-f A-F | sed 's/../&:/g; s/:$//')
# 与浏览器 offer 同形的最小音频 SDP（少了 msid / extmap / rtcp 等行 SFU 会拒绝）
OFFER=$(printf 'v=0\r\no=- 4611731400430051336 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=group:BUNDLE 0\r\na=extmap-allow-mixed\r\na=msid-semantic: WMS\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nc=IN IP4 0.0.0.0\r\na=rtcp:9 IN IP4 0.0.0.0\r\na=ice-ufrag:abcd\r\na=ice-pwd:0123456789abcdefghijklmn\r\na=ice-options:trickle\r\na=fingerprint:sha-256 %s\r\na=setup:actpass\r\na=mid:0\r\na=extmap:1 urn:ietf:params:rtp-hdrext:ssrc-audio-level\r\na=sendrecv\r\na=rtcp-mux\r\na=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10;useinbandfec=1\r\n' "$FP")
# 显式带会话 Cookie：curl 在手动指定 Host 头时会按该主机名匹配 Cookie 域，罐里 127.0.0.1 的 Cookie 就发不出去
SESSION=$(awk -F'\t' '$6=="echo_session"{print $7}' "$W/owner.jar" | tail -1)
# probe HOST ORIGIN → 设置 CODE 与候选 IP
probe() {
  local out try
  for try in 1 2; do
    out=$(curl -s -H "Cookie: echo_session=$SESSION" -H "Host: $1" -H "Origin: $2" -H 'Content-Type: application/json' -d "$(jq -n --arg s "$OFFER" '{sdp:$s}')" -w '\n%{http_code}' "$B/api/admin/voice-probe")
    CODE=${out##*$'\n'}; BODY=${out%$'\n'*}
    # 语音自测接口自带限流（每分钟 6 次）：遇到 429 等一分钟再试一次
    [ "$CODE" = 429 ] && { echo "  （自测接口限流，等 62 秒重试）"; sleep 62; } || break
  done
  IP=$(printf '%s' "$BODY" | jq -r '.answer // empty' | tr -d '\r' | sed -n 's/^a=candidate:[^ ]* [0-9]* udp [0-9]* \([^ ]*\) [0-9]* typ host.*/\1/p' | head -1)
}
echo "===== N5 多入口节点：SDP 候选地址与同源放行 ====="
probe a.test https://a.test;          chk "入口 a.test → 候选地址换成该节点 IP" "$IP" "203.0.113.10"
probe b.test https://b.test;          chk "入口 b.test → 候选地址换成该节点 IP" "$IP" "203.0.113.20"
probe A.TEST:443 https://a.test;      chk "主机名大小写、端口不影响匹配" "$IP" "203.0.113.10"
probe 127.0.0.1:7419 "$B";            chk "主站（没配映射）保持 SFU_PUBLIC_IP" "$IP" "127.0.0.1"
probe unknown.test https://a.test;    chk "没配映射的主机名保持默认" "$IP" "127.0.0.1"
probe a.test https://evil.test;       chk "不在 PUBLIC_ORIGIN / EXTRA_ORIGINS 里的 Origin 被拒绝" "$CODE" "403"
probe a.test "";                      chk "没有 Origin 的写请求被拒绝" "$CODE" "403"
echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
