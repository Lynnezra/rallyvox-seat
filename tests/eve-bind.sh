#!/usr/bin/env bash
# 成员本人能否「解绑 / 设为主角色」由 SeAT(Bot) 同步来的 EVE 角色（只用试验实例 + 假数据）。
# 上游行为：设了用户名密码后可以把全部 EVE 角色解绑，账号随即脱离外部系统（SeAT）的管理——SeAT 按 identities 反查成员，
#          找不到就不再检查资格，也不会把它移出。fork 的 EVE_BIND_LOCKED=1 把这两个操作对成员关掉。
# 用法：EXPECT=locked ./eve-bind.sh   （实例以 EVE_BIND_LOCKED=1 启动：期望 403，身份不变）
#       EXPECT=open   ./eve-bind.sh   （未设置该开关：上游行为，期望 200，全部解绑后 SeAT 看不到这个成员）
# 前提：已跑过 bootstrap.sh。
source "${1:-$(dirname "$0")}/lib.sh"
EXPECT=${EXPECT:-locked}
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }

MAIN=$((9500 + RANDOM % 400)); ALT=$((MAIN + 1000))
echo "== 准备：Bot 同步一个带两个 EVE 角色的成员（$MAIN 主，$ALT 小号），激活后自设用户名密码 =="
bot POST /api/v1/members/sync "$(jq -n --arg a "$MAIN" --arg b "$ALT" '{provider:"eve",externalId:$a,name:"绑定测试\($a)",role:"member",identities:[{provider:"eve",id:$a,name:"pilot-main",corpTicker:"TST",main:true},{provider:"eve",id:$b,name:"pilot-alt",corpTicker:"TST",main:false}]}')"
ID=$(printf '%s' "$BODY" | jq -r '.member.id'); { [ "$ID" != null ] && [ -n "$ID" ]; } || { say "同步失败"; exit 1; }
bot POST /api/v1/members/activate "$(jq -n --arg m "$ID" '{memberId:$m}')"
TOK=$(printf '%s' "$BODY" | jq -r '.url' | sed 's/.*token=//')
curl -s -o /dev/null -c "$W/evebind.jar" -H "Origin: $B" --data-urlencode "token=$TOK" "$B/api/auth/activate"
call evebind POST /api/account "$(jq -n --arg u "evebind_$MAIN" '{username:$u,password:"Member-Pass-2026!"}')"; chk "自设用户名密码" "$CODE" 200

# 该成员在 Bot 眼里的 EVE 身份个数（SeAT 就是靠它反查成员）
identities() { bot GET /api/v1/members; printf '%s' "$BODY" | jq -r --arg id "$ID" '[.members[]|select(.id==$id)|.identities[]?|select(.provider=="eve")]|length'; }
chk "初始 EVE 身份数" "$(identities)" 2

if [ "$EXPECT" = locked ]; then WANT=403; else WANT=200; fi
echo "== 本人操作（期望 HTTP $WANT）=="
call evebind POST /api/account/eve "$(jq -n --arg i "$ALT" '{id:$i,action:"set-main"}')"; chk "设小号为主角色" "$CODE" $WANT
call evebind POST /api/account/eve "$(jq -n --arg i "$ALT" '{id:$i,action:"unbind"}')";   chk "解绑小号" "$CODE" $WANT
call evebind POST /api/account/eve "$(jq -n --arg i "$MAIN" '{id:$i,action:"unbind"}')";  chk "解绑最后一个角色" "$CODE" $WANT
if [ "$EXPECT" = locked ]; then
  chk "错误码" "$(printf '%s' "$BODY" | jq -r '.code')" err.eveBindLocked
  chk "身份数保持不变" "$(identities)" 2
else
  chk "全部解绑后 SeAT 能反查到的 EVE 身份数（0 = 已脱离 SeAT 管理）" "$(identities)" 0
fi

echo "== 清理：移出测试成员 =="
bot DELETE "/api/v1/members/$ID"; say "移出测试成员"
exit $FAIL
