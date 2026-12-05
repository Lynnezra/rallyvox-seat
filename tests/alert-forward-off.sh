#!/usr/bin/env bash
# ALERT_FORWARD 关闭（默认，本脚本不设新开关）：GET /api/v1/meta 的 alertForward=false；GET /api/v1/alerts 返回 enabled:false 空列表；
# Bot 发一条 external:true 的通知照常 201，但不会被记下来（/api/v1/alerts 仍为空），网页端 /api/state 里 alertForward=false 且该通知视图里没有 external 字段。
source "$(dirname "$0")/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
jqb() { printf '%s' "$BODY" | jq -r "$@"; }
N=$((RANDOM % 900 + 100))

echo "===== meta 与拉取端点（开关关） ====="
bot GET /api/v1/meta; chk "GET /api/v1/meta" "$CODE" 200; chk "meta.alertForward=false" "$(jqb '.alertForward')" false
ROOM=$(jqb '.rooms[0].id')
bot GET "/api/v1/alerts?since=0"; chk "GET /api/v1/alerts" "$CODE" 200
chk "alerts.enabled=false" "$(jqb '.enabled')" false
chk "alerts 为空数组" "$(jqb '.alerts|length')" 0
chk "响应体正好是 enabled:false + 空 alerts" "$(printf '%s' "$BODY" | jq -c '.')" '{"enabled":false,"alerts":[]}'

echo "===== 开关关时发 external:true 的通知：照常发布但不记 external ====="
bot POST /api/v1/alerts "$(jq -n --arg t "外推关闭$N" --arg r "$ROOM" '{title:$t,room:$r,level:"normal",note:"关闭时的外推",external:true}')"
chk "POST /api/v1/alerts → 201" "$CODE" 201
AID=$(jqb '.alert'); [ -n "$AID" ] && [ "$AID" != null ] && ok "拿到通知 id" || bad "通知 id 为空"
bot GET "/api/v1/alerts?since=0"; chk "拉取仍为空" "$(jqb '.alerts|length')" 0

echo "===== 站长网页端视图：alertForward=false，通知里没有 external ====="
call owner GET /api/state; chk "站长 GET /api/state" "$CODE" 200
chk "state.alertForward=false" "$(jqb '.alertForward')" false
chk "通知视图里没有 external 字段" "$(jqb --arg id "$AID" '.alerts[]|select(.id==$id)|has("external")')" false

echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
