#!/usr/bin/env bash
# dev-run-env: LISTEN_MAX=0 ROOM_MAX=60
# LISTEN_MAX=0（不限）的验收：设 20 个来源 → 409 err.listenNeedSfu（不是 400 err.listenLimit）；
#   /i18n.js 追加的覆盖文案是「不限 / any number」版本。
source "$(dirname "$0")/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
jqb() { printf '%s' "$BODY" | jq -r "$@"; }
code() { printf '%s' "$BODY" | jq -r '.code // empty' 2>/dev/null; }
N=$((RANDOM % 900 + 100))
mkroom() { call owner POST /api/channels "$(jq -n --arg n "$1" '{name:$n}')"; }
rid() { printf '%s' "$BODY" | jq -r --arg n "$1" '[.rooms[]|select(.name==$n)|.id][0]'; }
setlisten() {
  local r=$1; shift
  local arr; arr=$(jq -nc '$ARGS.positional' --args "$@")
  call owner POST /api/room-settings "$(jq -n --arg r "$r" --argjson s "$arr" '{room:$r,listenFrom:$s}')"
}

echo "===== 准备：目标频道 + 20 个来源频道 ====="
mkroom "监听台$N"; chk "建目标频道" "$CODE" 200
call owner GET /api/state; X=$(rid "监听台$N")
for i in $(seq 1 20); do mkroom "来源$N-$i"; [ "$CODE" = 200 ] || { bad "建来源 $i 失败 HTTP $CODE"; break; }; done
call owner GET /api/state
SRC=$(printf '%s' "$BODY" | jq -c --arg n "来源$N" '[.rooms[]|select(.name|startswith($n))|.id]')

echo "===== 上限：不限 ====="
setlisten "$X" $(printf '%s' "$SRC" | jq -r '.[]'); chk "设 20 个来源（过上限、卡在 SFU）" "$CODE" 409; chk "错误码" "$(code)" err.listenNeedSfu
chk "不是 400（不限）" "$CODE" 409

echo "===== /i18n.js 覆盖文案是「不限」版本 ====="
curl -s -m 10 "$B/i18n.js" > "$W/i18n.js"
chk "zh err.listenLimit 不限" "$(grep -c '"err.listenLimit":"监听频道不限个数,旁听最多 2 个。"' "$W/i18n.js")" 1
chk "zh app.room.listenFrom 不限" "$(grep -c '"app.room.listenFrom":"单向监听其他频道"' "$W/i18n.js")" 1
chk "en err.listenLimit 不限" "$(grep -c '"err.listenLimit":"A channel can listen to any number of channels; you can monitor up to 2."' "$W/i18n.js")" 1
chk "en app.room.listenFrom 不限" "$(grep -c '"app.room.listenFrom":"Listen to other channels"' "$W/i18n.js")" 1

echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
