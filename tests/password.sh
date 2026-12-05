#!/usr/bin/env bash
# POST /api/v1/members/password：外部系统（SeAT）替成员设置登录用户名 / 密码（只用试验实例 + 假数据）。
# 前提：已跑过 bootstrap.sh（有 owner.jar 站长会话与 bot.token，令牌需有 members:read / members:write / audit:read）。
source "${1:-$(dirname "$0")}/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
jqb() { printf '%s' "$BODY" | jq -r "$@"; }
N=$((RANDOM % 900 + 100)); P1="Good-Pass-$N-A!"; P2="Good-Pass-$N-B!"
# mk 外部ID 名字 → 同步一个普通成员（带一个 EVE 身份），输出成员 id
mk() {
  bot POST /api/v1/members/sync "$(jq -n --arg e "$1" --arg n "$2" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"TST",main:true}]}')"
  jqb '.member.id'
}
setpw() { bot POST /api/v1/members/password "$(jq -n --arg m "$1" --arg u "${2:-}" --arg p "${3:-}" '{memberId:$m,password:$p} + (if $u=="" then {} else {username:$u} end)')"; }
EA=$((16000 + N)); EB=$((16100 + N)); UA="pwa$N"; UB="pwb$N"
MA=$(mk "$EA" "密码测试甲$N"); MB=$(mk "$EB" "密码测试乙$N")

echo "===== 初始状态 ====="
bot GET "/api/v1/members?provider=eve&externalId=$EA"
chk "新同步的成员没有设过密码" "$(jqb '.members[0].hasPassword')" false
chk "也没有用户名" "$(jqb '.members[0].username')" null

echo "===== 参数校验 ====="
setpw "$MA" "" "$P1";                chk "还没有用户名又不传 → 400" "$CODE" 400
setpw "$MA" "$UA" "short";           chk "密码太短 → 400" "$CODE" 400; chk "错误码" "$(jqb '.code')" err.passwordLength
setpw "$MA" "ab" "$P1";              chk "用户名太短 → 400" "$CODE" 400; chk "错误码" "$(jqb '.code')" err.username
setpw "$MA" "bad name!" "$P1";       chk "用户名含非法字符 → 400" "$CODE" 400
bot POST /api/v1/members/password "$(jq -n --arg m "$MA" '{memberId:$m,password:12345678,username:"okname"}')"; chk "密码不是字符串 → 400" "$CODE" 400

echo "===== 设置成功 ====="
call pwa POST /api/login "$(jq -n --arg u "$UA" --arg p "$P1" '{username:$u,password:$p}')"; chk "设置前用这个用户名登录 → 403（账号还没有这个用户名）" "$CODE" 403
setpw "$MA" "$UA" "$P1";             chk "设置用户名和密码 → 200" "$CODE" 200; chk "回显用户名" "$(jqb '.username')" "$UA"
chk "响应里不含口令" "$(printf '%s' "$BODY" | grep -c "$P1")" 0
call pwa POST /api/login "$(jq -n --arg u "$UA" --arg p "$P1" '{username:$u,password:$p}')"; chk "用新口令登录 → 200" "$CODE" 200
bot GET "/api/v1/members?provider=eve&externalId=$EA"
chk "成员列表里 hasPassword=true" "$(jqb '.members[0].hasPassword')" true
chk "成员列表里带着用户名" "$(jqb '.members[0].username')" "$UA"
chk "成员列表里没有口令哈希" "$(printf '%s' "$BODY" | grep -c 'scrypt\|passwordHash')" 0

echo "===== 再设一次（不传用户名，沿用）：旧口令、旧会话都作废 ====="
setpw "$MA" "" "$P2";                chk "不传 username → 200（沿用）" "$CODE" 200; chk "用户名不变" "$(jqb '.username')" "$UA"
call pwa POST /api/logout '{}';     chk "之前登录的会话已被清空（需要登录的接口得 401）" "$CODE" 401
call pwa2 POST /api/login "$(jq -n --arg u "$UA" --arg p "$P1" '{username:$u,password:$p}')"; chk "旧口令登录 → 403" "$CODE" 403
call pwa2 POST /api/login "$(jq -n --arg u "$UA" --arg p "$P2" '{username:$u,password:$p}')"; chk "新口令登录 → 200" "$CODE" 200

echo "===== 用户名冲突 ====="
setpw "$MB" "$UA" "$P1";             chk "别人已占用的用户名 → 409" "$CODE" 409; chk "错误码" "$(jqb '.code')" err.usernameTaken
setpw "$MB" "$UB" "$P1";             chk "换一个就行 → 200" "$CODE" 200

echo "===== 受保护身份：OW / VP / MA 不可 ====="
call owner POST /api/role "$(jq -n --arg m "$MA" '{member:$m,role:"vp"}')"; chk "站长把甲提拔成 VP → 200" "$CODE" 200
setpw "$MA" "" "$P1";                chk "VP → 403" "$CODE" 403; chk "错误码" "$(jqb '.code')" err.botProtectedRole
call owner POST /api/role "$(jq -n --arg m "$MA" '{member:$m,role:"ma"}')"; chk "提拔成 MA → 200" "$CODE" 200
setpw "$MA" "" "$P1";                chk "MA → 403" "$CODE" 403
call owner POST /api/role "$(jq -n --arg m "$MA" '{member:$m,role:"member"}')"; chk "降回成员 → 200" "$CODE" 200
setpw "$MA" "" "$P1";                chk "降回成员后又可以 → 200" "$CODE" 200

echo "===== 不存在的成员 ====="
setpw "00000000-0000-0000-0000-000000000000" "$UA" "$P1"; chk "不存在 → 404" "$CODE" 404

echo "===== 限流：同一成员每分钟最多 5 次 ====="
codes=""; for i in 1 2 3 4 5 6 7; do setpw "$MB" "" "$P1"; codes="$codes $CODE"; done
chk "前面成功、之后被限流（出现 429）" "$(printf '%s' "$codes" | grep -c 429 | sed 's/^0$/无/; s/^[1-9].*$/有/')" 有
echo "  各次结果：$codes"

echo "===== 审计与泄露 ====="
bot GET "/api/v1/logs?limit=60"
chk "管理日志里有「外部接口设置登录密码」" "$(jqb '[.logs[]|select(.actionCode=="log.botSetPassword")]|length|if .>0 then "有" else "无" end')" 有
chk "日志里不含口令" "$(printf '%s' "$BODY" | grep -c "$P1\|$P2")" 0

echo "===== 清理 ====="
bot DELETE "/api/v1/members/$MA" >/dev/null; bot DELETE "/api/v1/members/$MB" >/dev/null; echo "  已移出测试成员"
[ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
