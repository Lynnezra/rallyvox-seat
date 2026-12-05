#!/usr/bin/env bash
# 孤儿账号（只用试验实例 + 假数据）：站长在界面里「踢出社区」（或成员自己退出）后，全局账号和它绑定的 EVE 身份还留在库里，
# 不属于任何社区。之后外部系统（SeAT）再同步这些角色时，照上游 v0.7.0 §3.3 无条件自动接回：
#   200 {member, created:false, reattached:true}，保留原账号 id / 用户名 / 密码 / 语音统计；没有 BOT_ADOPT_ORPHAN 开关，也没有 adopted 字段。
# 前提：已跑过 bootstrap.sh（有 owner.jar 站长会话与 bot.token）。
source "${1:-$(dirname "$0")}/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }

PASS='Member-Pass-2026!'
payload() { jq -n --arg e "$1" --arg n "$2" --argjson ids "$3" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:$ids}'; }
idents() { local out="[" sep=""; for id in "$@"; do out="$out$sep{\"provider\":\"eve\",\"id\":\"$id\",\"name\":\"pilot-$id\",\"corpTicker\":\"TST\",\"main\":$([ "$id" = "$1" ] && echo true || echo false)}"; sep=","; done; printf '%s]' "$out"; }
# onboard EXT ALT NAME JAR USER → 同步、激活、自设用户名密码；成员 id 写到 $W/<jar>.id
onboard() { local ext=$1 alt=$2 nm=$3 jar=$4 user=$5
  bot POST /api/v1/members/sync "$(payload "$ext" "$nm" "$(idents "$ext" "$alt")")"
  local id; id=$(printf '%s' "$BODY" | jq -r '.member.id'); echo "$id" > "$W/$jar.id"
  bot POST /api/v1/members/activate "$(jq -n --arg m "$id" '{memberId:$m}')"
  local tok; tok=$(printf '%s' "$BODY" | jq -r '.url' | sed 's/.*token=//')
  curl -s -o /dev/null -c "$W/$jar.jar" -H "Origin: $B" --data-urlencode "token=$tok" "$B/api/auth/activate"
  call "$jar" POST /api/account "$(jq -n --arg u "$user" --arg p "$PASS" '{username:$u,password:$p}')"; }
kick() { call owner POST /api/moderate "$(jq -n --arg m "$(cat "$W/$1.id")" '{member:$m,action:"kick-guild"}')"; }
isMember() { bot GET /api/v1/members; printf '%s' "$BODY" | jq -r --arg id "$(cat "$W/$1.id")" '[.members[]|select(.id==$id)]|length'; }

# 各角色 id 互不重叠（重叠会让两个测试账号占同一个角色，测出来的就不是预期的场景）
N=$((RANDOM % 900 + 100)); BASE=$((7000 + N * 100)); A=$((BASE + 1)); B1=$((BASE + 2)); C=$((BASE + 3)); C2=$((BASE + 4)); D=$((BASE + 5)); D2=$((BASE + 6)); E=$((BASE + 7)); E2=$((BASE + 8))
echo "== 准备：同步一个带两个 EVE 角色的成员，激活并自设用户名密码，再由站长在界面里踢出 =="
onboard $A $B1 "孤儿测试$N" orph1 "orph1_$N"; chk "自设用户名密码" "$CODE" 200
kick orph1; chk "站长踢出社区" "$CODE" 200
chk "踢出后不再是成员（Bot 的成员列表里没有）" "$(isMember orph1)" 0

echo "== 外部系统再同步同一批角色 =="
bot POST /api/v1/members/sync "$(payload $A "孤儿测试$N" "$(idents $A $B1)")"
chk "同步返回 200（接回）" "$CODE" 200
chk "reattached=true" "$(printf '%s' "$BODY" | jq -r '.reattached')" true
chk "created=false" "$(printf '%s' "$BODY" | jq -r '.created')" false
chk "没有 adopted 字段" "$(printf '%s' "$BODY" | jq -r 'has("adopted")')" false
chk "接回的是原来那个账号（id 不变）" "$(printf '%s' "$BODY" | jq -r '.member.id')" "$(cat "$W/orph1.id")"
chk "已重新成为成员" "$(isMember orph1)" 1
call orph1b POST /api/login "$(jq -n --arg u "orph1_$N" --arg p "$PASS" '{username:$u,password:$p}')"; chk "原用户名密码仍可登录" "$CODE" 200
call orph1b GET /api/state; chk "登录后看到的身份" "$(printf '%s' "$BODY" | jq -r '.member.role')" member
bot POST /api/v1/members/sync "$(payload $A "孤儿测试$N" "$(idents $A $B1)")"; chk "再同步一次（已是成员）：200 不重复建" "$CODE" 200
chk "再同步不报 reattached" "$(printf '%s' "$BODY" | jq -r '.reattached // "无"')" "无"
chk "再同步 created=false" "$(printf '%s' "$BODY" | jq -r '.created')" false

echo "== 两个不同的孤儿账号同时占着载荷里的角色：不能含糊接回，仍 409 =="
onboard $C $C2 "孤儿甲$N" orph2 "orph2_$N" >/dev/null; kick orph2
onboard $D $D2 "孤儿乙$N" orph3 "orph3_$N" >/dev/null; kick orph3
bot POST /api/v1/members/sync "$(payload $C "合并测试$N" "$(idents $C $D)")"; chk "命中两个不同的孤儿 → 409" "$CODE" 409

echo "== 被预拉黑的角色：孤儿也接不回 =="
onboard $E $E2 "拉黑测试$N" orph4 "orph4_$N" >/dev/null; kick orph4
bot POST /api/v1/bans "$(jq -n --arg e "$E" '{provider:"eve",externalId:$e,name:"预拉黑",reason:"test"}')"
bot POST /api/v1/members/sync "$(payload $E "拉黑测试$N" "$(idents $E $E2)")"; chk "被拉黑的孤儿同步 → 403" "$CODE" 403

echo "== 清理 =="
for j in orph1 orph2 orph3 orph4; do id=$(cat "$W/$j.id" 2>/dev/null); [ -n "$id" ] && bot DELETE "/api/v1/members/$id" >/dev/null 2>&1; done
bot GET /api/v1/bans >/dev/null 2>&1; for bid in $(printf '%s' "$BODY" | jq -r '.bans[]?|select(.reason=="test")|.id' 2>/dev/null); do bot DELETE "/api/v1/bans/$bid" >/dev/null 2>&1; done
echo "  已移出测试成员并解除测试拉黑（孤儿账号若未接回会留在库里，试验实例无所谓）"
exit $FAIL
