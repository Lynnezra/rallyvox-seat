#!/usr/bin/env bash
# LISTEN_MAX 非法值 → 仍拒绝超过 3 个来源（设 4 个来源 → 400 err.listenLimit）。用法：tests/dev-run.sh --env LISTEN_MAX=abc listen-max-invalid.sh（再各用 -1、1.5 跑一遍）。
#   说明：写法照抄 MEMBER_MAX / ROOM_MAX——abc / -1 落回默认 3；1.5 按 Math.floor 取整为 1。三种值下「设 4 个来源」都仍是 400，观测点一致。
source "$(dirname "$0")/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
code() { printf '%s' "$BODY" | jq -r '.code // empty' 2>/dev/null; }
N=$((RANDOM % 900 + 100))
mkroom() { call owner POST /api/channels "$(jq -n --arg n "$1" '{name:$n}')"; }
rid() { printf '%s' "$BODY" | jq -r --arg n "$1" '[.rooms[]|select(.name==$n)|.id][0]'; }
setlisten() {
  local r=$1; shift
  local arr; arr=$(jq -nc '$ARGS.positional' --args "$@")
  call owner POST /api/room-settings "$(jq -n --arg r "$r" --argjson s "$arr" '{room:$r,listenFrom:$s}')"
}

echo "===== LISTEN_MAX 非法值：设 4 个来源仍 400 ====="
mkroom "监听台$N"; chk "建目标频道" "$CODE" 200
call owner GET /api/state; X=$(rid "监听台$N")
for i in 1 2 3 4; do mkroom "来源$N-$i"; [ "$CODE" = 200 ] || { bad "建来源 $i 失败 HTTP $CODE"; break; }; done
call owner GET /api/state
S1=$(rid "来源$N-1"); S2=$(rid "来源$N-2"); S3=$(rid "来源$N-3"); S4=$(rid "来源$N-4")
setlisten "$X" "$S1" "$S2" "$S3" "$S4"; chk "设 4 个来源" "$CODE" 400; chk "错误码" "$(code)" err.listenLimit

echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
