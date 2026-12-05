#!/usr/bin/env bash
# 资料卡连接信息的真浏览器测试的一键脚本：先用 Bot API 建一个普通成员 A（再用 seat12 的密码接口给它设好用户名和密码），
# 再跑 profile-conn.mjs（A 登录进语音、站长点开 A 的资料卡），最后把 A 移出。
# 只对 127.0.0.1 上的试验实例 + 假数据；需要先跑过 ../bootstrap.sh，实例以 CONNECTION_LOG=1 启动；
# playwright 按 README 准备好，PLAYWRIGHT_PATH / CHROME_PATH / LD_LIBRARY_PATH 等环境变量原样传给 node。
# 用法：./profile-conn.sh [站点 URL，默认 $RV_BASE 或 http://127.0.0.1:7419] [截图目录]
HERE=$(cd "$(dirname "$0")" && pwd)
source "$HERE/../lib.sh"
URL=${1:-$B}; SHOTS=${2:-.}
RUN=$((RANDOM % 900 + 100)); UNAME="pcc$RUN"; PW="Prof-Conn-$RUN-A!"; EXT=$((18000 + RUN))
bot POST /api/v1/members/sync "$(jq -n --arg e "$EXT" --arg n "资料卡测试$RUN" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"PCC",main:true}]}')"
ID=$(printf '%s' "$BODY" | jq -r '.member.id')
[ -n "$ID" ] && [ "$ID" != null ] || { echo "建测试成员失败：HTTP $CODE"; exit 1; }
bot POST /api/v1/members/password "$(jq -n --arg m "$ID" --arg u "$UNAME" --arg p "$PW" '{memberId:$m,username:$u,password:$p}')"
[ "$CODE" = 200 ] || { echo "设置测试成员密码失败：HTTP $CODE"; bot DELETE "/api/v1/members/$ID" >/dev/null; exit 1; }
mkdir -p "$SHOTS"
# 站长账号是 bootstrap.sh 建的（试验实例的占位凭据）
RV_OWNER_USER=admin RV_OWNER_PASS='Admin-Trial-2026!' RV_USER_A="$UNAME" RV_PASS_A="$PW" node "$HERE/profile-conn.mjs" "$URL" "$SHOTS"; RC=$?
bot DELETE "/api/v1/members/$ID" >/dev/null; echo "已移出测试成员"
exit $RC
