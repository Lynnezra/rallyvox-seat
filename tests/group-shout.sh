#!/usr/bin/env bash
# 组内喊话（talking = group:<权限组 id>）：谁能喊、谁看得到（只用试验实例 + 假数据）。
# 规则：只有 CA 及以上能用；MA 及以上可对任意组，CA 只能对自己所在的组；
#       说话态只给「持有该组的人 / MA 及以上 / 说话者本人」看，其他人（含 OBS 叠加页）看到的是没在说话。
# 前提：已跑过 bootstrap.sh。会建 2 个权限组和 7 个成员，最后移出成员。
source "${1:-$(dirname "$0")}/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
code() { printf '%s' "$BODY" | jq -r '.code // empty' 2>/dev/null; }
# onboard 外部ID 名字 jar 用户名 [权限组 JSON] [身份] [管辖频道]  → 同步 + 激活 + 自设用户名密码
onboard() { local ext=$1 nm=$2 jar=$3 user=$4 groups=${5:-null} role=${6:-member} scope=${7:-}
  bot POST /api/v1/members/sync "$(jq -n --arg e "$ext" --arg n "$nm" --argjson g "$groups" --arg r "$role" --arg s "$scope" \
    '{provider:"eve",externalId:$e,name:$n,role:$r,identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"GS",main:true}]} + (if $g==null then {} else {groups:$g} end) + (if $s=="" then {} else {scope:$s} end)')"
  local id; id=$(printf '%s' "$BODY" | jq -r '.member.id'); echo "$id" > "$W/$jar.id"
  bot POST /api/v1/members/activate "$(jq -n --arg m "$id" '{memberId:$m}')"
  local tok; tok=$(printf '%s' "$BODY" | jq -r '.url' | sed 's/.*token=//')
  curl -s -o /dev/null -c "$W/$jar.jar" -H "Origin: $B" --data-urlencode "token=$tok" "$B/api/auth/activate"
  call "$jar" POST /api/account "$(jq -n --arg u "$user" '{username:$u,password:"Member-Pass-2026!"}')"; }
SSE_PIDS=""; sse() { ( curl -s -N -m 150 -b "$W/$1.jar" "$B/events" >/dev/null ) & SSE_PIDS="$SSE_PIDS $!"; }
trap 'kill $SSE_PIDS 2>/dev/null' EXIT
# 某人眼中发言者的 talking（没有就是 null）
sees() { call "$1" GET /api/state; printf '%s' "$BODY" | jq -r --arg id "$(cat "$W/gsspk.id")" '[.members[]|select(.id==$id)][0].talking // "null"'; }
# 某人叠加页里发言者的 talking：先生成叠加密钥，再读事件流的第一条（叠加页显示本人当前语音所在频道的人）
overlay_sees() {
  call "$1" POST /api/overlay-key '{}'; local key; key=$(printf '%s' "$BODY" | jq -r '.key')
  curl -s -N -m 3 "$B/overlay-events?key=$key" 2>/dev/null | grep -m1 '^data:' | sed 's/^data: *//' | jq -r --arg n "$SPKNAME" '[.members[]|select(.name==$n)][0].talking // "null"'; }

RUN=$((RANDOM % 900 + 100)); SPKNAME="组喊话发言者$RUN"
echo "===== 准备：两个权限组 + 七个成员 ====="
bot POST /api/v1/groups "$(jq -n --arg a "喊话甲$RUN" --arg b "喊话乙$RUN" '{groups:[{name:$a},{name:$b}]}')"
# 上游 §3.13 返回本社区的全部权限组，按名字取新建的两个的 id
GA=$(printf '%s' "$BODY" | jq -r --arg n "喊话甲$RUN" '.groups[]|select(.name==$n)|.id'); GB=$(printf '%s' "$BODY" | jq -r --arg n "喊话乙$RUN" '.groups[]|select(.name==$n)|.id')
onboard $((12000+RUN)) "$SPKNAME"        gsspk "gsspk$RUN" "[\"$GA\"]" ca teams   # 发言者：CA，管辖 teams，持有甲组
onboard $((12100+RUN)) "组喊话同组成员$RUN" gsmem "gsmem$RUN" "[\"$GA\"]"           # 同组、同频道，普通成员（不能喊，能看）
onboard $((12200+RUN)) "组喊话同组听众$RUN" gslis "gslis$RUN" "[\"$GA\"]"           # 同组、另一个频道
onboard $((12300+RUN)) "组喊话路人$RUN"     gsout "gsout$RUN" '[]'                  # 无组、同频道
onboard $((12400+RUN)) "组喊话乙组$RUN"     gsoth "gsoth$RUN" "[\"$GB\"]"           # 乙组
onboard $((12500+RUN)) "组喊话乙组CA$RUN"   gscao "gscao$RUN" "[\"$GB\"]" ca teams  # CA 但只持有乙组
for j in gsspk gsmem gslis gsout gsoth gscao owner; do sse $j; done; sleep 2
call gsspk POST /api/room '{"room":"lobby"}'; call gsmem POST /api/room '{"room":"lobby"}'; call gsout POST /api/room '{"room":"lobby"}'
call gslis POST /api/room '{"room":"team-b"}'; call gsoth POST /api/room '{"room":"teams"}'; call gscao POST /api/room '{"room":"teams"}'; call owner POST /api/room '{"room":"lobby"}'
echo "  发言者 / 同组成员 / 路人 / 站长在 lobby；同组听众在 team-b；乙组成员与乙组 CA 在 teams"

echo "===== G1 权限：只有 CA 及以上能组喊话 ====="
call gsmem POST /api/talk "$(jq -n --arg g "group:$GA" '{target:$g}')";  chk "普通成员对自己所在的组喊话" "$CODE" 403
call gsout POST /api/talk "$(jq -n --arg g "group:$GA" '{target:$g}')";  chk "无组的普通成员对组喊话" "$CODE" 403
call gsspk POST /api/talk "$(jq -n --arg g "group:$GB" '{target:$g}')";  chk "CA 对别人的组（乙组）喊话" "$CODE" 403
call gscao POST /api/talk "$(jq -n --arg g "group:$GA" '{target:$g}')";  chk "乙组 CA 对甲组喊话（不在甲组）" "$CODE" 403
call gscao POST /api/talk "$(jq -n --arg g "group:$GB" '{target:$g}')";  chk "乙组 CA 对自己的乙组喊话" "$CODE" 200
call gscao POST /api/talk '{"target":null}';                                         chk "乙组 CA 停止喊话" "$CODE" 200
call owner POST /api/talk "$(jq -n --arg g "group:$GB" '{target:$g}')";  chk "站长对任意组（乙组）喊话" "$CODE" 200
call owner POST /api/talk '{"target":null}';                                         chk "站长停止喊话" "$CODE" 200
call gsspk POST /api/talk '{"target":"group:00000000-0000-0000-0000-000000000000"}'; chk "CA 对不存在的组喊话" "$CODE" 403
call gsspk POST /api/talk '{"target":123}';                              chk "非字符串目标不崩（不是 500）" "$CODE" 403

echo "===== G2 可见性：CA 正在对甲组喊话 ====="
call gsspk POST /api/talk "$(jq -n --arg g "group:$GA" '{target:$g}')";  chk "CA 对自己所在的组（甲组）喊话" "$CODE" 200; sleep 1
chk "说话者本人看到自己的喊话" "$(sees gsspk)" "group:$GA"
chk "同组同频道的成员看到" "$(sees gsmem)" "group:$GA"
chk "同组、另一个频道的听众看到" "$(sees gslis)" "group:$GA"
chk "站长（MA 及以上）看到" "$(sees owner)" "group:$GA"
chk "无组的路人看不到" "$(sees gsout)" null
chk "乙组成员看不到" "$(sees gsoth)" null
chk "乙组 CA 也看不到（CA 不是全局管理）" "$(sees gscao)" null
echo "===== G3 OBS 叠加页同样不泄露 ====="
chk "同组同频道成员的叠加页" "$(overlay_sees gsmem)" "group:$GA"
chk "无组路人的叠加页" "$(overlay_sees gsout)" null
echo "===== G4 停止喊话 / 降级后收回 ====="
call gsspk POST /api/talk '{"target":null}'; sleep 1; chk "停止后同组成员看到" "$(sees gsmem)" null
call gsspk POST /api/talk "$(jq -n --arg g "group:$GA" '{target:$g}')"; sleep 0.5
bot POST /api/v1/members/sync "$(jq -n --arg e "$((12000+RUN))" --arg n "$SPKNAME" '{provider:"eve",externalId:$e,name:$n,role:"member",groups:[]}')"; sleep 1.5
call gsspk GET /api/state; chk "被降为成员后，进行中的组喊话被收回" "$(printf '%s' "$BODY" | jq -r '.voice.talking // "null"')" null
call gsspk POST /api/talk "$(jq -n --arg g "group:$GA" '{target:$g}')"; chk "降级后不能再组喊话" "$CODE" 403

echo "===== 清理：移出测试成员 ====="
for j in gsspk gsmem gslis gsout gsoth gscao; do bot DELETE "/api/v1/members/$(cat "$W/$j.id")" >/dev/null; done; echo "  已移出"
exit $FAIL
