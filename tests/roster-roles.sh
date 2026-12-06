#!/usr/bin/env bash
# dev-run-env: ROSTER_BY_ROLE=1
# seat30「右侧成员栏只按职位列人」+ seat30b「服务端不再向网页下发 online」的 API 验收
# （只用 127.0.0.1 上的试验实例 + 假数据）：
#   开关打开时站长 / 未登录快照都有 rosterByRole:true；/i18n.js 的 zh / en 都带新文案；
#   网页成员对象的字段集合 = 默认环境的字段集合去掉 online；Bot API 成员仍有 online，
#   并随该成员的 SSE 连上 / 断开变成 true / false，而站长 /api/state 的成员对象在整轮前后完全不变。
source "$(dirname "$0")/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
jqb() { printf '%s' "$BODY" | jq -r "$@"; }
SITE=${RV_BASE:?需要 RV_BASE（tests/dev-run.sh 会设置）}
# 关着时 publicMember 的字段集合（基线，见 roster-roles-off.sh）；开关打开时只应少一个 online
BASELINE='["active","avatar","bio","gameIdentity","groups","id","joinedAt","level","listening","muted","mutedIn","name","nameColor","online","priority","role","room","scope","tags","talking","voiceSeconds"]'
EXPECTED=$(printf '%s' "$BASELINE" | jq -c 'map(select(. != "online"))')
N=$((RANDOM % 900 + 100))
SSE_PID=""
trap 'kill $SSE_PID 2>/dev/null' EXIT
snapshot() { call owner GET /api/state; chk "站长 GET /api/state（$1）" "$CODE" 200; printf '%s' "$BODY" > "$W/state-$1.json"; }
save_member() {
  jq -S --arg id "$MID" '.members[]|select(.id==$id)' "$W/state-$1.json" > "$W/member-$1.json"
  jq -S '[.members[]]|sort_by(.id)' "$W/state-$1.json" > "$W/members-$1.json"
}
# 轮询 Bot API 里该成员的 online（SSE 连上 / 断开的处理在服务端是异步的）；结果放在 BOT_ONLINE，避免命令替换里再调 curl
BOT_ONLINE=missing
poll_bot_online() {
  local want=$1
  BOT_ONLINE=missing
  for _ in $(seq 1 60); do
    bot GET /api/v1/members
    BOT_ONLINE=$(printf '%s' "$BODY" | jq -r --arg id "$MID" 'if any(.members[]; .id==$id) then (.members[]|select(.id==$id)|.online|tostring) else "missing" end' 2>/dev/null)
    [ "$BOT_ONLINE" = "$want" ] && return 0
    sleep 0.25
  done
  return 1
}

echo "===== 准备：同步一个带 EVE 主角色的成员，并给他设密码 / 登录（只登录，不建 SSE） ====="
bot POST /api/v1/members/sync "$(jq -n --arg e "roster$N" --arg n "职位成员$N" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"TST",main:true}]}')"
chk "同步成员 → 200/201" "$([ "$CODE" = 200 ] || [ "$CODE" = 201 ] && echo yes)" yes
MID=$(jqb '.member.id'); [ -n "$MID" ] && ok "拿到成员 id" || bad "成员 id 为空"
PW="Roster-Pass-$N-A!"
bot POST /api/v1/members/password "$(jq -n --arg m "$MID" --arg u "roster$N" --arg p "$PW" '{memberId:$m,username:$u,password:$p}')"
chk "给成员设密码" "$CODE" 200
call roster POST /api/login "$(jq -n --arg u "roster$N" --arg p "$PW" '{username:$u,password:$p}')"
chk "成员登录（尚未建立 SSE）" "$CODE" 200

echo "===== /api/state：开关打开时有 rosterByRole:true，成员没有 online ====="
snapshot before
save_member before
chk "站长 state.rosterByRole=true" "$(jq -r '.rosterByRole' "$W/state-before.json")" true
chk "站长 state 有 rosterByRole 键" "$(jq -r 'has("rosterByRole")' "$W/state-before.json")" true
chk "同步成员有 gameIdentity" "$(jq -r --arg id "$MID" '.members[]|select(.id==$id)|.gameIdentity.provider' "$W/state-before.json")" eve
chk "没有任何成员带 online 键" "$(jq -r '[.members[]|has("online")]|any' "$W/state-before.json")" false
chk "所有成员的字段集合相同" "$(jq -r '[.members[]|keys]|unique|length' "$W/state-before.json")" 1
chk "成员字段集合 = 默认环境的字段集合减去 online" "$(jq -r -c '[.members[]|keys]|unique|.[0]' "$W/state-before.json")" "$EXPECTED"
chk "没有任何成员带 rosterByRole 字段" "$(jq -r '[.members[]|has("rosterByRole")]|any' "$W/state-before.json")" false
curl -s "$SITE/api/state" > "$W/state-anon.json"
chk "未登录 state.rosterByRole=true" "$(jq -r '.rosterByRole' "$W/state-anon.json")" true
chk "未登录 state 有 rosterByRole 键" "$(jq -r 'has("rosterByRole")' "$W/state-anon.json")" true

echo "===== /i18n.js：zh / en 都有新文案（含去掉「在线」的临时访客文案） ====="
curl -s "$SITE/i18n.js" > "$W/i18n.js"
chk "有 app.roster.countRoles 键" "$(grep -F -c 'app.roster.countRoles' "$W/i18n.js")" 1
chk "中文文案「共 {total} 人」" "$(grep -F -c '共 {total} 人' "$W/i18n.js")" 1
chk "英文文案「{total} members」" "$(grep -F -c '{total} members' "$W/i18n.js")" 1
chk "中文临时访客摘要没有在线人数" "$(grep -F -c '{room} · 已用 {uses} · {time} 到期' "$W/i18n.js")" 1
chk "中文一键清退文案只数人数" "$(grep -F -c '一键清退全部临时访客({count} 人)' "$W/i18n.js")" 1
chk "英文临时访客摘要没有在线人数" "$(grep -F -c '{room} · used {uses} · expires {time}' "$W/i18n.js")" 1
chk "英文一键清退文案只数人数" "$(grep -F -c 'Remove all temporary guests ({count})' "$W/i18n.js")" 1
cp "$W/i18n.js" "$W/i18n-check.mjs"; node --check "$W/i18n-check.mjs" 2>/dev/null && ok "/i18n.js 语法正确（node --check）" || bad "/i18n.js 语法错误"
chk "静态模块 /roster-roles.js 可访问" "$(curl -s -o "$W/roster-roles.js" -w '%{http_code}' "$SITE/roster-roles.js")" 200
node --check "$W/roster-roles.js" 2>/dev/null && ok "/roster-roles.js 语法正确（node --check）" || bad "/roster-roles.js 语法错误"

echo "===== Bot API：成员仍有 online；SSE 连上 / 断开时 true / false ====="
bot GET /api/v1/members
chk "Bot API 成员列表仍有 online 键" "$(jqb '[.members[]|has("online")]|all')" true
chk "SSE 连上前该成员 offline" "$(jqb --arg id "$MID" '.members[]|select(.id==$id)|.online')" false
# 照 alert-forward.sh / group-shout.sh 的写法：curl 保持一条 /events 连接
curl -sN -m 60 -b "$W/roster.jar" -H "Origin: $SITE" "$SITE/events" > "$W/roster.sse" 2>/dev/null &
SSE_PID=$!
poll_bot_online true; chk "SSE 连上后 Bot API online=true" "$BOT_ONLINE" true
snapshot online
save_member online
chk "SSE 连上时网页成员仍没有 online" "$(jq -r '[.members[]|has("online")]|any' "$W/state-online.json")" false
chk "SSE 连上时网页该成员仍没有 online" "$(jq -r --arg id "$MID" '[.members[]|select(.id==$id)|has("online")]|any' "$W/state-online.json")" false
kill "$SSE_PID" 2>/dev/null; wait "$SSE_PID" 2>/dev/null; SSE_PID=""
poll_bot_online false; chk "SSE 断开后 Bot API online=false" "$BOT_ONLINE" false
snapshot after
save_member after
chk "整轮连上 / 断开后，站长 state 的该成员对象完全不变" "$(cmp -s "$W/member-before.json" "$W/member-after.json" && echo 相同 || echo 不同)" 相同
chk "整轮连上 / 断开后，站长 state 的成员列表完全不变" "$(cmp -s "$W/members-before.json" "$W/members-after.json" && echo 相同 || echo 不同)" 相同

echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
