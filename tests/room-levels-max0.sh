#!/usr/bin/env bash
# dev-run-env: ROOM_LEVELS=3 ROOM_MAX=0
# ROOM_MAX=0(不限)的验收:超过上游默认的 40 个上限后仍能继续建频道(建到 45 个都成功)。
source "$(dirname "$0")/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
jqb() { printf '%s' "$BODY" | jq -r "$@"; }
N=$((RANDOM % 900 + 100))
mkroom() { call owner POST /api/channels "$(jq -n --arg n "$1" '{name:$n}')"; }
count() { call owner GET /api/state; printf '%s' "$BODY" | jq -r '.rooms|length'; }

call owner GET /api/state; chk "roomLevels=3" "$(jqb '.roomLevels')" 3
NOW=$(count); echo "  当前频道数 $NOW(初始 5 个)"
NEED=$((45 - NOW))
for i in $(seq 1 "$NEED"); do mkroom "不限$N-$i"; [ "$CODE" = 200 ] || { bad "建到 45 个时第 $i 个失败 HTTP $CODE"; break; }; done
chk "超过默认 40 上限后仍能建到 45" "$(count)" 45

echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
