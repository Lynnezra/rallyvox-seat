#!/usr/bin/env bash
# LISTEN_MAX 不设（默认）= 与上游一致：频道「单向监听」来源个数上限仍是 3。
#   覆盖：设 4 个来源 → 400 err.listenLimit；设 3 个 → 409 err.listenNeedSfu（沙箱无 SFU，过了上限校验的表现是卡在 SFU 上）；
#   /i18n.js 没有追加 err.listenLimit / app.room.listenFrom 的覆盖，基础文案仍是「最多 3 个 / up to 3」。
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

echo "===== 准备：目标频道 + 4 个来源频道 ====="
mkroom "监听台$N"; chk "建目标频道" "$CODE" 200
call owner GET /api/state; X=$(rid "监听台$N")
for i in 1 2 3 4; do mkroom "来源$N-$i"; [ "$CODE" = 200 ] || { bad "建来源 $i 失败 HTTP $CODE"; break; }; done
call owner GET /api/state
S1=$(rid "来源$N-1"); S2=$(rid "来源$N-2"); S3=$(rid "来源$N-3"); S4=$(rid "来源$N-4")
chk "拿到全部频道 id" "$(printf '%s\n' "$X" "$S1" "$S2" "$S3" "$S4" | grep -c '^null$')" 0

echo "===== 上限：默认 3 ====="
setlisten "$X" "$S1" "$S2" "$S3" "$S4"; chk "设 4 个来源" "$CODE" 400; chk "错误码" "$(code)" err.listenLimit
setlisten "$X" "$S1" "$S2" "$S3";   chk "设 3 个来源（过上限、卡在 SFU）" "$CODE" 409; chk "错误码" "$(code)" err.listenNeedSfu

echo "===== /i18n.js 不追加覆盖，基础文案仍是 3 ====="
curl -s -m 10 "$B/i18n.js" > "$W/i18n.js"
chk "i18n.js 没有追加 err.listenLimit 覆盖" "$(grep -c '"err.listenLimit"' "$W/i18n.js")" 0
chk "i18n.js 没有追加 app.room.listenFrom 覆盖" "$(grep -c '"app.room.listenFrom"' "$W/i18n.js")" 0
curl -s -m 10 "$B/i18n/server.js" > "$W/server.i18n"
curl -s -m 10 "$B/i18n/app.js" > "$W/app.i18n"
chk "server.js 的 err.listenLimit(zh) 仍是 3" "$(grep -c '监听频道最多 3 个,旁听最多 2 个。' "$W/server.i18n")" 1
chk "server.js 的 err.listenLimit(en) 仍是 3" "$(grep -c 'A channel can listen to up to 3 channels; you can monitor up to 2.' "$W/server.i18n")" 1
chk "app.js 的 app.room.listenFrom(zh) 仍是 3" "$(grep -c '单向监听其他频道(最多 3 个)' "$W/app.i18n")" 1
chk "app.js 的 app.room.listenFrom(en) 仍是 3" "$(grep -c 'Listen to other channels (up to 3)' "$W/app.i18n")" 1

echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
