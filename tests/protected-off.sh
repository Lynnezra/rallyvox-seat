#!/usr/bin/env bash
# 默认环境（不设 BOT_MANAGE_PROTECTED / EXTERNAL_PASSWORD_ONLY）的回归：一切与现在相同——
# 给 OW / VP / MA 设密码 403 err.botProtectedRole；sync（即便带 manageProtected:true）不改受保护身份、vp/ma 仍 400；
# POST /api/v1/guild/owner 403 err.botManageProtectedOff；meta 的 manageProtected=false；外部账号照常能改密码；
# 创建带 members:admin 的令牌 VP 失败、站长成功。只用试验实例 + 假数据。
source "${1:-$(dirname "$0")}/lib.sh"
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
jqb() { printf '%s' "$BODY" | jq -r "$@"; }
FAIL=0
N=$((RANDOM % 900 + 100)); PW="Off-Pass-$N-A!"; NW="Off-Pass-$N-B!"
mk() { # mk EXT 名字 → 同步一个普通成员（带 EVE 身份），输出成员 id
  bot POST /api/v1/members/sync "$(jq -n --arg e "$1" --arg n "$2" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"TST",main:true}]}')"
  jqb '.member.id'
}
roleof() { bot GET /api/v1/members; printf '%s' "$BODY" | jq -r --arg id "$1" '.members[]|select(.id==$id)|.role'; }

echo "===== 1. 给 OW / VP / MA 设密码仍 403 err.botProtectedRole ====="
VP=$(mk "ofvp$N" "默认VP$N"); call owner POST /api/role "$(jq -n --arg m "$VP" '{member:$m,role:"vp"}')"; chk "提拔 VP" "$CODE" 200
bot POST /api/v1/members/password "$(jq -n --arg m "$VP" '{memberId:$m,password:"'"$PW"'"}')"; chk "VP 设密码" "$CODE" 403; chk "错误码" "$(jqb '.code')" err.botProtectedRole
call owner POST /api/role "$(jq -n --arg m "$VP" '{member:$m,role:"ma"}')"; chk "提拔 MA" "$CODE" 200
bot POST /api/v1/members/password "$(jq -n --arg m "$VP" '{memberId:$m,password:"'"$PW"'"}')"; chk "MA 设密码" "$CODE" 403; chk "错误码" "$(jqb '.code')" err.botProtectedRole
bot GET /api/v1/meta; OWID=$(jqb '.ownerId')
bot POST /api/v1/members/password "$(jq -n --arg m "$OWID" '{memberId:$m,password:"'"$PW"'"}')"; chk "OW 设密码" "$CODE" 403; chk "错误码" "$(jqb '.code')" err.botProtectedRole

echo "===== 2. sync 即便带 manageProtected:true 也不改受保护身份、vp/ma 仍 400 ====="
bot POST /api/v1/members/sync "$(jq -n --arg e "ofvp$N" '{provider:"eve",externalId:$e,role:"member",manageProtected:true}')"
chk "sync 降级 MA：返回 protected" "$(jqb '.protected')" true
chk "sync 降级 MA：角色不变" "$(jqb '.member.role')" ma
bot POST /api/v1/members/sync "$(jq -n --arg e "ofvp$N" '{provider:"eve",externalId:$e,role:"vp",manageProtected:true}')"; chk "sync 授予 vp（带 manageProtected）仍 400" "$CODE" 400
bot POST /api/v1/members/sync "$(jq -n --arg e "ofvp$N" '{provider:"eve",externalId:$e,role:"ma",manageProtected:true}')"; chk "sync 授予 ma（带 manageProtected）仍 400" "$CODE" 400

echo "===== 3. POST /api/v1/guild/owner → 403 err.botManageProtectedOff ====="
bot POST /api/v1/guild/owner "$(jq -n --arg m "$VP" '{memberId:$m}')"; chk "任命 OW" "$CODE" 403; chk "错误码" "$(jqb '.code')" err.botManageProtectedOff

echo "===== 4. meta 的 manageProtected 为 false ====="
bot GET /api/v1/meta; chk "manageProtected" "$(jqb '.manageProtected')" false
chk "tokenScopes 是数组" "$(jqb '.tokenScopes|type')" array
chk "tokenScopes 不含 members:admin" "$(jqb '.tokenScopes|index("members:admin") != null')" false

echo "===== 5. EXTERNAL_PASSWORD_ONLY 关着：同步来的账号照常能改密码 ====="
SY=$(mk "ofsy$N" "默认同步$N"); USY="ofsy$N"
bot POST /api/v1/members/password "$(jq -n --arg m "$SY" --arg u "$USY" --arg p "$PW" '{memberId:$m,username:$u,password:$p}')"; chk "先由 Bot 设好用户名密码" "$CODE" 200
call sy POST /api/login "$(jq -n --arg u "$USY" --arg p "$PW" '{username:$u,password:$p}')"; chk "同步账号登录" "$CODE" 200
call sy GET /api/state; chk "开关关着 externalManaged=false" "$(jqb '.account.externalManaged')" false
call sy POST /api/account "$(jq -n --arg u "$USY" --arg p "$NW" --arg o "$PW" '{username:$u,password:$p,oldPassword:$o}')"; chk "同步账号在 RallyVox 里改密码 → 200" "$CODE" 200

echo "===== 6. 创建带 members:admin 的令牌：VP 失败、站长成功 ====="
bot GET /api/v1/members; PU=$(jqb '.members[]|select(.username=="plainuser")|.id')
call owner POST /api/role "$(jq -n --arg m "$PU" '{member:$m,role:"vp"}')"; chk "把 plainuser 提拔为 VP" "$CODE" 200
call vp POST /api/login '{"username":"plainuser","password":"Trial-Pass-2026!"}'; chk "以 VP 身份登录" "$CODE" 200
call vp POST /api/bot-tokens '{"name":"vp-try","scopes":["members:read","members:write","members:admin"]}'; chk "VP 创建带 members:admin 的令牌 → 403" "$CODE" 403
call owner POST /api/bot-tokens '{"name":"owner-admin","scopes":["members:read","members:write","members:admin"]}'; chk "站长创建带 members:admin 的令牌 → 201" "$CODE" 201

echo "===== 7. /i18n.js 带上 seat13 的界面文案（服务端追加，不整文件覆盖上游的 i18n/*.js）====="
curl -s -m 10 "$B/i18n.js" > "$W/i18n-served.js"
chk "含令牌权限标签 ui.botScopeAdmin" "$(grep -c 'ui.botScopeAdmin' "$W/i18n-served.js")" 1
chk "含「此账号由 SeAT 管理」app.account.externalManaged" "$(grep -c 'app.account.externalManaged' "$W/i18n-served.js")" 1
curl -s -m 10 "$B/i18n/app.js" > "$W/i18n-app-served.js"
chk "上游的界面词典 /i18n/app.js 原样还在（app.account.security）" "$(grep -c 'app.account.security' "$W/i18n-app-served.js" | sed 's/^0$/无/; s/^[1-9].*$/有/')" 有
chk "上游词典里没有被塞进 seat13 的文案（只走 /i18n.js 追加）" "$(grep -c 'app.account.externalManaged' "$W/i18n-app-served.js")" 0

echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
