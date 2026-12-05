#!/usr/bin/env bash
# 连接记录：进入语音（/api/voice/offer 建连）时记下 IP 与客户端；Bot API（audit:read）与 MA 及以上的资料卡能读（只用试验实例 + 假数据）。
# 前提：已跑过 bootstrap.sh；实例以 CONNECTION_LOG=1 和 TRUST_PROXY=1 启动（后者让服务端采信入口节点传来的 X-Real-IP，生产就是这样；不开则记到的是连接的对端地址）且 SFU 开着。
source "${1:-$(dirname "$0")}/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
jqb() { printf '%s' "$BODY" | jq -r "$@"; }
N=$((RANDOM % 900 + 100)); PW="Conn-Pass-$N-A!"
FP=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' | tr a-f A-F | sed 's/../&:/g; s/:$//')
# 与浏览器 offer 同形的最小音频 SDP（同 nodes.sh）
OFFER=$(printf 'v=0\r\no=- 4611731400430051336 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=group:BUNDLE 0\r\na=extmap-allow-mixed\r\na=msid-semantic: WMS\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nc=IN IP4 0.0.0.0\r\na=rtcp:9 IN IP4 0.0.0.0\r\na=ice-ufrag:abcd\r\na=ice-pwd:0123456789abcdefghijklmn\r\na=ice-options:trickle\r\na=fingerprint:sha-256 %s\r\na=setup:actpass\r\na=mid:0\r\na=extmap:1 urn:ietf:params:rtp-hdrext:ssrc-audio-level\r\na=sendrecv\r\na=rtcp-mux\r\na=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10;useinbandfec=1\r\n' "$FP")
UA_EDGE='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'
UA_FF='Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0'
UA_AND='Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
SSE_PIDS=""; sse() { ( curl -s -N -m 120 -b "$W/$1.jar" "$B/events" >/dev/null ) & SSE_PIDS="$SSE_PIDS $!"; }
trap 'kill $SSE_PIDS 2>/dev/null' EXIT
# mk 外部ID 名字 用户名 → 同步成员并用新接口设好密码，输出成员 id
mk() {
  bot POST /api/v1/members/sync "$(jq -n --arg e "$1" --arg n "$2" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"TST",main:true}]}')"
  local id; id=$(jqb '.member.id')
  bot POST /api/v1/members/password "$(jq -n --arg m "$id" --arg u "$3" --arg p "$PW" '{memberId:$m,username:$u,password:$p}')" >/dev/null
  printf '%s' "$id"
}
# offer JAR IP UA [CLIENT] → 模拟该成员从某个 IP / 客户端进入语音（需已在语音里），设置 CODE / BODY
offer() {
  local out
  out=$(curl -s -m 20 -b "$W/$1.jar" -c "$W/$1.jar" -H "Origin: $B" -H "X-Real-IP: $2" -H "User-Agent: $3" ${4:+-H "X-RallyVox-Client: $4"} \
        -H 'Content-Type: application/json' -d "$(jq -n --arg s "$OFFER" '{sdp:$s}')" -w '\n%{http_code}' "$B/api/voice/offer")
  CODE=${out##*$'\n'}; BODY=${out%$'\n'*}
}

echo "===== 准备：三个成员（甲浏览器、乙桌面客户端、丙从不进语音）====="
EA=$((17000 + N)); EB=$((17100 + N)); EC=$((17200 + N))
IA=$(mk "$EA" "连接测试甲$N" "ca$N"); IB=$(mk "$EB" "连接测试乙$N" "cb$N"); IC=$(mk "$EC" "连接测试丙$N" "cc$N")
for pair in "ca$N:ja" "cb$N:jb" "cc$N:jc"; do
  call "${pair#*:}" POST /api/login "$(jq -n --arg u "${pair%%:*}" --arg p "$PW" '{username:$u,password:$p}')"; chk "${pair%%:*} 登录" "$CODE" 200
done
sse ja; sse jb; sleep 1.5
call ja POST /api/room '{"room":"lobby"}'; call jb POST /api/room '{"room":"lobby"}'

echo "===== 进入语音时记下 IP 与客户端 ====="
offer ja 203.0.113.7 "$UA_EDGE";                         chk "甲 建连成功（SFU 应答）" "$CODE" 200
offer jb 198.51.100.23 "$UA_FF" desktop;                 chk "乙 建连成功" "$CODE" 200
bot GET /api/v1/connections
chk "记录功能已开启（enabled）" "$(jqb '.enabled')" true
chk "甲：IP" "$(jqb --arg m "$IA" '[.connections[]|select(.memberId==$m)][0].ip')" 203.0.113.7
chk "甲：客户端描述（Edge 131 · Windows 10/11）" "$(jqb --arg m "$IA" '[.connections[]|select(.memberId==$m)][0].client')" "Edge 131 · Windows 10/11"
chk "甲：app=web" "$(jqb --arg m "$IA" '[.connections[]|select(.memberId==$m)][0].app')" web
chk "乙：IP" "$(jqb --arg m "$IB" '[.connections[]|select(.memberId==$m)][0].ip')" 198.51.100.23
chk "乙：桌面客户端（请求头 X-RallyVox-Client: desktop）" "$(jqb --arg m "$IB" '[.connections[]|select(.memberId==$m)][0].client')" "桌面客户端 · Linux"
chk "乙：app=desktop" "$(jqb --arg m "$IB" '[.connections[]|select(.memberId==$m)][0].app')" desktop
chk "乙：浏览器内核仍从 UA 里解析（Firefox 133）" "$(jqb --arg m "$IB" '[.connections[]|select(.memberId==$m)][0].browser')" "Firefox 133"
chk "记录里带频道名" "$(jqb --arg m "$IA" '[.connections[]|select(.memberId==$m)][0].roomName|length>0')" true
chk "原始 UA 也留着（排查用）" "$(jqb --arg m "$IA" '[.connections[]|select(.memberId==$m)][0].ua|startswith("Mozilla/5.0")')" true

echo "===== 去重与变化 ====="
offer ja 203.0.113.7 "$UA_EDGE"
bot GET "/api/v1/connections?member=$IA"; chk "同 IP、同客户端 10 分钟内重连不重复记（仍 1 条）" "$(jqb '.connections|length')" 1
offer ja 203.0.113.9 "$UA_EDGE"
bot GET "/api/v1/connections?member=$IA"; chk "换了 IP → 新增一条（2 条）" "$(jqb '.connections|length')" 2
offer ja 203.0.113.55 "$UA_AND"
bot GET "/api/v1/connections?member=$IA"; chk "换了 IP 和客户端 → 再新增一条（3 条）" "$(jqb '.connections|length')" 3
chk "安卓手机客户端描述" "$(jqb '.connections[-1].client')" "Chrome 131 · Android 14"
chk "按时间从旧到新排列" "$(jqb '[.connections[].at]|. == sort')" true
FIRST_AT=$(jqb '.connections[0].at')
bot GET "/api/v1/connections?member=$IA&since=$FIRST_AT"; chk "带 since：只取更新的（2 条）" "$(jqb '.connections|length')" 2
bot GET "/api/v1/connections?member=$IA&limit=1"; chk "不带 since、limit=1：取最新的一条" "$(jqb '.connections[0].ip')" 203.0.113.55
bot GET "/api/v1/connections?limit=abc"; chk "limit 不是数字 → 400" "$CODE" 400

echo "===== 成员列表带上在线成员的最近连接 ====="
bot GET "/api/v1/members?online=1"
chk "甲在线：connection.ip 是最新的" "$(jqb --arg m "$IA" '.members[]|select(.id==$m)|.connection.ip')" 203.0.113.55
bot GET "/api/v1/members?provider=eve&externalId=$EC"
chk "丙从没进过语音：connection 为 null" "$(jqb '.members[0].connection')" null

echo "===== MA 及以上看资料卡里的连接信息 ====="
call owner POST /api/member-connection "$(jq -n --arg m "$IA" '{member:$m}')"
chk "站长查甲 → 200" "$CODE" 200
chk "在线" "$(jqb '.online')" true
chk "当前连接 IP" "$(jqb '.last.ip')" 203.0.113.55
chk "最近记录（3 条）" "$(jqb '.recent|length')" 3
call owner POST /api/member-connection "$(jq -n --arg m "$IC" '{member:$m}')"; chk "丙没有记录：last 为 null" "$(jqb '.last')" null
call jc POST /api/member-connection "$(jq -n --arg m "$IA" '{member:$m}')";    chk "普通成员查别人 → 403（看不到别人的 IP）" "$CODE" 403
call jc POST /api/member-connection '{"member":"00000000-0000-0000-0000-000000000000"}'; chk "管理员以外一律 403，不泄露成员是否存在" "$CODE" 403
call owner POST /api/member-connection '{"member":"00000000-0000-0000-0000-000000000000"}'; chk "站长查不存在的成员 → 404" "$CODE" 404

echo "===== 状态快照里没有 IP（IP 只走上面两条受控的路）====="
call ja GET /api/state; chk "成员自己拿到的状态里不含他人 IP" "$(printf '%s' "$BODY" | grep -c '203\.0\.113\.\|198\.51\.100\.')" 0

echo "===== 落盘（可选：试验容器在本机时检查 JSONL 文件）====="
C=${RV_CONTAINER:-rallyvox-trial-echo-guild-1}
if docker inspect "$C" >/dev/null 2>&1; then
  n=$(docker exec "$C" sh -c 'cat /app/data/connections.jsonl 2>/dev/null | wc -l'); [ "${n:-0}" -ge 4 ] && ok "connections.jsonl 里有记录（$n 行）" || bad "connections.jsonl 行数不够（${n:-0}）"
else echo "  （没有 $C 容器，跳过）"; fi

echo "===== 清理 ====="
for id in "$IA" "$IB" "$IC"; do bot DELETE "/api/v1/members/$id" >/dev/null; done; echo "  已移出测试成员"
[ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
