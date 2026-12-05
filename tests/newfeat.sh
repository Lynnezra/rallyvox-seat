#!/usr/bin/env bash
# 新增功能的 API 回归（只用试验实例 + 假数据）：长名字与锁定 / 语音日志端点 / 频道 可见·看人数·进入 三规则与泄露检查。
# 语音日志走 v0.7.0 §3.14（after=seq / limit / {logs}）；同步昵称锁走 §D2（403 err.nameLocked）。
# 依赖 ../rv-test/lib.sh 提供 call / bot / say（cookie 罐在 work/ 下）；需要已有站长会话 owner.jar 与 Bot 令牌 bot.token。
source "${1:-$(dirname "$0")}/lib.sh"
ok()   { printf '  ✔ %s\n' "$1"; }
bad()  { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk()  { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
FAIL=0

# onboard EXTID NAME JAR USER [GROUPS_JSON]  → 同步（可带权限组）→ 激活 → 自设用户名密码；成员 id 写到 $W/<jar>.id
onboard() { local ext=$1 nm=$2 jar=$3 user=$4 groups=${5:-null}
  bot POST /api/v1/members/sync "$(jq -n --arg e "$ext" --arg n "$nm" --argjson g "$groups" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"ALPHA",main:true}]} + (if $g==null then {} else {groups:$g} end)')"
  local id; id=$(printf '%s' "$BODY" | jq -r '.member.id'); echo "$id" > "$W/$jar.id"
  bot POST /api/v1/members/activate "$(jq -n --arg m "$id" '{memberId:$m}')"
  local tok; tok=$(printf '%s' "$BODY" | jq -r '.url' | sed 's/.*token=//')
  curl -s -o /dev/null -c "$W/$jar.jar" -H "Origin: $B" --data-urlencode "token=$tok" "$B/api/auth/activate"
  call "$jar" POST /api/account "$(jq -n --arg u "$user" '{username:$u,password:"Member-Pass-2026!"}')"; }
# sse JAR  → 后台挂住长连接（成员在线才能进频道），pid 记到 SSE_PIDS
SSE_PIDS=""; sse() { ( curl -s -N -m 90 -b "$W/$1.jar" "$B/events" >/dev/null ) & SSE_PIDS="$SSE_PIDS $!"; }
# view JAR  → 该成员眼中的 state（rooms / members / groups）
view() { call "$1" GET /api/state; printf '%s' "$BODY" > "$W/view-$1.json"; }
roomsOf() { jq -r '[.rooms[].id]|join(",")' "$W/view-$1.json"; }
roomOfMember() { jq -r --arg m "$2" '[.members[]|select(.id==$m)] | if length==0 then "无此成员" else (.[0].room|tostring) end' "$W/view-$1.json"; }   # 注意 jq 的 // 会把 null 当成「没有」，所以不用它

echo "===== N1 长名字与名字锁定 ====="
LONG="ALPHA-十二个汉字的昵称哈哈哈哈丨Xerxes the Magnificent"      # 约 50 字符（上游 0.5.x 固定 24 字，0.6.1 起 128 字）
onboard 9301 "$LONG" longname longname
bot GET "/api/v1/members?provider=eve&externalId=9301"; N=$(printf '%s' "$BODY" | jq -r '.members[0].name'); printf '  存下的名字: %s（%s 字）\n' "$N" "$(printf '%s' "$N" | jq -Rr 'length')"
chk "超过 24 字的名字完整保留（0.6.1 昵称上限 128）" "$N" "$LONG"
HUGE=$(printf 'X%.0s' $(seq 1 200))
bot POST /api/v1/members/sync "$(jq -n --arg n "$HUGE" '{provider:"eve",externalId:"9302",name:$n,role:"member"}')"; chk "超过 128 字的名字截到 128" "$(printf '%s' "$BODY" | jq -r '.member.name|length')" "128"
call longname POST /api/profile '{"name":"我想改名","bio":"","tags":[],"nameColor":""}'; chk "同步来的成员自改昵称被拒（NAME_LOCKED）" "$CODE" "403"; chk "错误码" "$(printf '%s' "$BODY" | jq -r '.code')" "err.nameLocked"; bot GET "/api/v1/members?provider=eve&externalId=9301"; chk "名字保持不变" "$(printf '%s' "$BODY" | jq -r '.members[0].name')" "$LONG"
call plainuser POST /api/profile '{"name":"手工账号可改名","bio":"","tags":[],"nameColor":""}'; call owner GET /api/state; chk "手工建的账号仍可改昵称" "$(printf '%s' "$BODY" | jq -r '[.members[]|select(.name=="手工账号可改名")]|length')" "1"

echo; echo "===== N2 语音日志 Bot 端点 ====="
sse longname; sleep 2
call longname POST /api/room '{"room":"lobby"}'; sleep 0.3; call longname POST /api/room '{"room":"teams"}'; sleep 0.3; call longname POST /api/room '{"room":"team-b"}'; sleep 0.3; call longname POST /api/room '{"room":null}'; sleep 0.5
bot GET '/api/v1/voice-logs?after=0&limit=3'; printf '  状态 %s；%s 条；返回字段=%s\n' "$CODE" "$(printf '%s' "$BODY" | jq -r '.logs|length')" "$(printf '%s' "$BODY" | jq -r 'keys|join(",")')"
chk "limit=3 时返回 3 条" "$(printf '%s' "$BODY" | jq -r '.logs|length')" "3"
chk "每条都有 seq" "$(printf '%s' "$BODY" | jq -r '[.logs[]|has("seq")]|all')" "true"
chk "按写入顺序（seq 递增）" "$(printf '%s' "$BODY" | jq -r '[.logs[].seq]|. == sort')" "true"
LASTSEQ=$(printf '%s' "$BODY" | jq -r '.logs[-1].seq'); FIRSTID=$(printf '%s' "$BODY" | jq -r '.logs[0].id')
bot GET "/api/v1/voice-logs?after=$LASTSEQ"; chk "以最后一条的 seq 为 after 续取，不重复" "$(printf '%s' "$BODY" | jq -r --arg id "$FIRSTID" '[.logs[]|select(.id==$id)]|length')" "0"
bot GET '/api/v1/voice-logs?after=0&limit=500'; TOTAL=$(printf '%s' "$BODY" | jq -r '.logs|length'); MINSEQ=$(printf '%s' "$BODY" | jq -r '.logs[0].seq'); call owner GET '/api/audit/voice?limit=100'; chk "条数与网页里的语音日志一致（网页一页最多 100 条）" "$(( TOTAL > 100 ? 100 : TOTAL ))" "$(printf '%s' "$BODY" | jq -r '.items|length')"
bot GET '/api/v1/voice-logs?limit=2'; chk "不带 after 从最早一条起" "$(printf '%s' "$BODY" | jq -r '.logs[0].seq')" "$MINSEQ"
bot GET '/api/v1/voice-logs?after=0&limit=0'; chk "limit=0 夹到 1" "$(printf '%s' "$BODY" | jq -r '.logs|length')" "1"
bot GET '/api/v1/voice-logs?after=0&limit=-9'; chk "limit 负数夹到 1" "$(printf '%s' "$BODY" | jq -r '.logs|length')" "1"
bot GET '/api/v1/voice-logs?after=abc'; chk "非法 after 返回 400（上游 Number 不是安全整数）" "$CODE" "400"; chk "错误码" "$(printf '%s' "$BODY" | jq -r '.code')" "err.params"
bot GET '/api/v1/voice-logs?after=-1'; chk "负数 after 返回 400" "$CODE" "400"; chk "错误码" "$(printf '%s' "$BODY" | jq -r '.code')" "err.params"
bot GET '/api/v1/voice-logs?after=1.5'; chk "小数 after 返回 400" "$CODE" "400"
bot GET '/api/v1/voice-logs?after=0&limit=abc'; chk "非法 limit 返回 400" "$CODE" "400"

echo; echo "===== N3 频道：进入 / 可见 / 看人数 三规则 ====="
call owner POST /api/guild-groups '{"name":"情报组"}'; call owner POST /api/guild-groups '{"name":"指挥组"}'
bot GET /api/v1/meta; GI=$(printf '%s' "$BODY" | jq -r '.groups[]|select(.name=="情报组")|.id'); GF=$(printf '%s' "$BODY" | jq -r '.groups[]|select(.name=="指挥组")|.id')
echo "  组: 情报组=${GI:0:8}… 指挥组=${GF:0:8}…"
onboard 9401 "ALPHA-情报员丨Intel One" intel1 intel1 "[\"$GI\"]"
onboard 9402 "ALPHA-指挥官丨Fleet Boss" fc1 fc1 "[\"$GF\"]"
onboard 9403 "ALPHA-路人丨Plain Joe" plain1 plain1 '[]'
II=$(cat "$W/intel1.id"); FI=$(cat "$W/fc1.id"); PI=$(cat "$W/plain1.id")
sse intel1; sse fc1; sse plain1; sleep 2

# team-a：进入=情报组；可见=情报组+指挥组；看人数=情报组
bot POST /api/v1/rooms/team-a/access "$(jq -n --arg i "$GI" --arg f "$GF" '{allowedGroups:[$i],seeGroups:[$i,$f],peekGroups:[$i]}')"; say "  设 team-a 三规则" 200
chk "设了可见规则 → 频道自动隐藏" "$(printf '%s' "$BODY" | jq -r '.room.hidden')" "true"
# team-b：只有「看人数」规则（人人看得见、人人进得去，但只有指挥组能看里面有谁）
bot POST /api/v1/rooms/team-b/access "$(jq -n --arg f "$GF" '{peekGroups:[$f]}')"; chk "team-b 只设看人数规则，不隐藏" "$(printf '%s' "$BODY" | jq -r '.room.hidden')" "false"

call intel1 POST /api/room '{"room":"team-a"}'; chk "情报组成员能进 team-a" "$CODE" "200"
call plain1 POST /api/room '{"room":"team-b"}'; chk "路人能进 team-b（没有进入限制）" "$CODE" "200"
call fc1 POST /api/room '{"room":"team-a"}';    chk "指挥组成员看得见但进不去 team-a" "$CODE" "403"
call plain1 POST /api/room '{"room":"team-a"}'; chk "路人进 team-a：当作不存在（404）" "$CODE" "404"
sleep 0.5
for v in intel1 fc1 plain1 owner; do view "$v"; done
echo "  各人眼中的频道: 情报员=[$(roomsOf intel1)]"; echo "                 指挥官=[$(roomsOf fc1)]"; echo "                 路人=[$(roomsOf plain1)]"
chk "情报员看得见 team-a" "$(roomsOf intel1 | grep -c team-a)" "1"
chk "指挥官看得见 team-a（可见≠可进）" "$(roomsOf fc1 | grep -c team-a)" "1"
chk "路人看不见 team-a" "$(roomsOf plain1 | grep -c team-a)" "0"
chk "站长看得见 team-a" "$(roomsOf owner | grep -c team-a)" "1"
chk "情报员能看到谁在 team-a（自己）" "$(roomOfMember intel1 "$II")" "team-a"
chk "指挥官看不到 team-a 里有谁（有可见、无看人数）" "$(roomOfMember fc1 "$II")" "null"
chk "路人看不到 team-a 里有谁" "$(roomOfMember plain1 "$II")" "null"
chk "站长（管理者）能看到 team-a 里的人" "$(roomOfMember owner "$II")" "team-a"
chk "team-b：指挥组能看到里面有路人" "$(roomOfMember fc1 "$PI")" "team-b"
chk "team-b：情报员看不到里面有谁" "$(roomOfMember intel1 "$PI")" "null"
chk "team-b：路人自己总能看到自己的频道" "$(roomOfMember plain1 "$PI")" "team-b"
echo "  各人眼中的权限组定义: 情报员=$(jq -c '[.groups[].name]' "$W/view-intel1.json") 指挥官=$(jq -c '[.groups[].name]' "$W/view-fc1.json") 路人=$(jq -c '[.groups[].name]' "$W/view-plain1.json")"
chk "路人看不到「情报组」这个组的存在" "$(jq -r '[.groups[]|select(.name=="情报组")]|length' "$W/view-plain1.json")" "0"
chk "路人也看不到谁属于「情报组」" "$(jq -r --arg g "$GI" '[.members[]|select(.groups|index($g))]|length' "$W/view-plain1.json")" "0"
chk "路人（正在 team-b 里）看不到「指挥组」的存在" "$(jq -r '[.groups[]|select(.name=="指挥组")]|length' "$W/view-plain1.json")" "0"
chk "路人（正在 team-b 里）也看不到谁属于「指挥组」" "$(jq -r --arg g "$GF" '[.members[]|select(.groups|index($g))]|length' "$W/view-plain1.json")" "0"
chk "指挥官自己仍看得到「指挥组」" "$(jq -r '[.groups[]|select(.name=="指挥组")]|length' "$W/view-fc1.json")" "1"
# 文字聊天：只看得见的人不能读 team-a 的聊天记录
call fc1 GET '/api/history?room=team-a'; printf '  指挥官读 team-a 聊天记录 → HTTP %s\n' "$CODE"
[ "$CODE" != "200" ] && ok "只看得见的人读不了聊天记录" || bad "只看得见的人读到了 team-a 聊天记录"

echo; echo "===== N3b 校验与清除 ====="
bot POST /api/v1/rooms/team-a/access '{"hidden":false}';               chk "有可见规则时不允许 hidden:false" "$CODE" "400"
bot POST /api/v1/rooms/lobby/access "$(jq -n --arg i "$GI" '{seeGroups:[$i]}')"; chk "接待频道不能设限制" "$CODE" "400"
bot POST /api/v1/rooms/team-a/access '{"seeGroups":["不存在的组"]}';     chk "未知权限组被拒绝" "$CODE" "400"
bot POST /api/v1/rooms/nope/access '{"hidden":false}';                 chk "未知频道 404" "$CODE" "404"
bot POST /api/v1/rooms/team-a/access '{"seeMinRole":"guest"}';         chk "guest 不能当门槛" "$CODE" "400"
bot POST /api/v1/rooms/team-a/access '{"seeGroups":[],"seeMinRole":null,"peekGroups":[],"allowedGroups":[]}'; chk "清空全部规则" "$CODE" "200"
chk "清空后频道不再隐藏" "$(printf '%s' "$BODY" | jq -r '.room.hidden')" "false"
bot POST /api/v1/rooms/team-b/access '{"peekGroups":[]}'; chk "team-b 清空看人数规则" "$CODE" "200"
sleep 0.5; view plain1; chk "清空后路人又能看见 team-a" "$(roomsOf plain1 | grep -c team-a)" "1"
chk "清空后路人又能看到 team-a 里有谁" "$(roomOfMember plain1 "$II")" "team-a"

kill $SSE_PIDS 2>/dev/null; wait 2>/dev/null
echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
