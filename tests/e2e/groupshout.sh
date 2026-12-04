#!/usr/bin/env bash
# 组内喊话的真浏览器测试的一键脚本：先用 Bot API 建一个权限组和三个成员（A=CA 持组、B=同组成员、C=无组成员），再跑 groupshout.mjs，最后移出成员。
# 只对 127.0.0.1 上的试验实例 + 假数据；需要先跑过 ../bootstrap.sh，并按 README 准备好 playwright / 假麦克风（FAKE_MIC_WAV 等环境变量原样传给 node）。
# 用法：./groupshout.sh [站点 URL，默认 $RV_BASE 或 http://127.0.0.1:7419] [截图目录]
HERE=$(cd "$(dirname "$0")" && pwd)
source "$HERE/../lib.sh"
URL=${1:-$B}; SHOTS=${2:-.}
RUN=$((RANDOM % 900 + 100)); GN="喊话测试组$RUN"
onboard() { local ext=$1 nm=$2 jar=$3 user=$4 groups=$5 role=${6:-member} scope=${7:-}
  bot POST /api/v1/members/sync "$(jq -n --arg e "$ext" --arg n "$nm" --argjson g "$groups" --arg r "$role" --arg s "$scope" \
    '{provider:"eve",externalId:$e,name:$n,role:$r,groups:$g,identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"GS",main:true}]} + (if $s=="" then {} else {scope:$s} end)')"
  local id; id=$(printf '%s' "$BODY" | jq -r '.member.id'); echo "$id" > "$W/$jar.id"
  bot POST /api/v1/members/activate "$(jq -n --arg m "$id" '{memberId:$m}')"
  local tok; tok=$(printf '%s' "$BODY" | jq -r '.url' | sed 's/.*token=//')
  curl -s -o /dev/null -c "$W/$jar.jar" -H "Origin: $B" --data-urlencode "token=$tok" "$B/api/auth/activate"
  call "$jar" POST /api/account "$(jq -n --arg u "$user" '{username:$u,password:"Member-Pass-2026!"}')"; }
bot POST /api/v1/groups "$(jq -n --arg a "$GN" '{names:[$a]}')"; GA=$(printf '%s' "$BODY" | jq -r '.groups[0].id')
onboard $((14000+RUN)) "声音发言者$RUN" ea "ea$RUN" "[\"$GA\"]" ca teams
onboard $((14100+RUN)) "声音听众$RUN"   eb "eb$RUN" "[\"$GA\"]"
onboard $((14200+RUN)) "声音路人$RUN"   ec "ec$RUN" '[]'
cd "$HERE" && RV_USER_A=ea$RUN RV_USER_B=eb$RUN RV_USER_C=ec$RUN RV_PASS='Member-Pass-2026!' RV_GROUP_NAME="$GN" node groupshout.mjs "$URL" "$SHOTS"
rc=$?
for j in ea eb ec; do bot DELETE "/api/v1/members/$(cat "$W/$j.id")" >/dev/null; done; echo "（测试成员已移出）"
exit $rc
