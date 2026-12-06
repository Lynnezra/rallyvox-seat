#!/usr/bin/env bash
# ALERT_GROUPS / BOT_GROUP_DELETE 关闭（默认，本脚本不设新开关）：
#   按 groups 发作战通知仍是 400 err.alertScope；/i18n.js 与 /api/state 没有新增文案 / 键；meta 没有 alertGroups / botGroupDelete；
#   DELETE /api/v1/groups/:id 路由存在但开关先拒绝（403 err.botGroupDelete，不会泄露组是否存在）。
source "$(dirname "$0")/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
jqb() { printf '%s' "$BODY" | jq -r "$@"; }
code() { printf '%s' "$BODY" | jq -r '.code // empty' 2>/dev/null; }
N=$((RANDOM % 900 + 100)); NAME="关闭测试组$N"

echo "===== 准备：建一个组（创建 / 改名接口不受新开关影响） ====="
bot POST /api/v1/groups "$(jq -n --arg n "$NAME" '{groups:[{name:$n}]}')"
chk "Bot 建组 → 200" "$CODE" 200
GID=$(jqb --arg n "$NAME" '.groups[]|select(.name==$n)|.id')
[ -n "$GID" ] && ok "拿到组 id" || bad "组 id 为空"
bot GET /api/v1/meta; ROOM=$(jqb '.rooms[0].id')

echo "===== 按 groups 发通知：开关关 = 400 err.alertScope ====="
call owner POST /api/alert "$(jq -n --arg t "关闭时按组$N" --arg r "$ROOM" --arg g "$GID" '{title:$t,room:$r,scope:{type:"groups",groups:[$g]}}')"
chk "站长按组发 → 400" "$CODE" 400
chk "错误码 err.alertScope" "$(code)" err.alertScope

echo "===== /i18n.js 里没有新增键 / 文案 ====="
curl -s "$B/i18n.js" > "$W/i18n.js"
for key in app.alert.scope.groups app.alert.pickGroups err.alertGroup err.botGroupDelete; do
  chk "没有 $key" "$(grep -F -c "$key" "$W/i18n.js")" 0
done

echo "===== /api/state 里没有 alertGroups ====="
call owner GET /api/state; chk "站长 state" "$CODE" 200
chk "state 没有 alertGroups 键" "$(jqb 'has("alertGroups")')" false
call plainuser GET /api/state; chk "普通成员 state" "$CODE" 200
chk "普通成员 state 也没有 alertGroups 键" "$(jqb 'has("alertGroups")')" false

echo "===== meta 里没有新标志位 ====="
bot GET /api/v1/meta; chk "GET /api/v1/meta" "$CODE" 200
chk "没有 botGroupDelete" "$(jqb 'has("botGroupDelete")')" false
chk "没有 alertGroups" "$(jqb 'has("alertGroups")')" false

echo "===== DELETE /api/v1/groups/:id：路由存在但默认 403 err.botGroupDelete ====="
bot DELETE "/api/v1/groups/$GID"
chk "开关关 → 403" "$CODE" 403
chk "错误码 err.botGroupDelete" "$(code)" err.botGroupDelete
bot GET /api/v1/meta; chk "组没有被删" "$(jqb --arg i "$GID" '[.groups[]|select(.id==$i)]|length')" 1
bot DELETE "/api/v1/groups/no-such-id"
chk "不存在的 id 也先 403（先判开关再判组）" "$CODE" 403
chk "错误码仍是 err.botGroupDelete" "$(code)" err.botGroupDelete

echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
