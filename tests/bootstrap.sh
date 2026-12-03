#!/usr/bin/env bash
# 在「全新」的试验实例上准备测试环境：开服向导 → 站长会话 → Bot 令牌 → 一个手工账号。
# 用法：OWNER_CODE=<.env 里的 OWNER_CODE> ./bootstrap.sh     （只对 127.0.0.1 上的假数据实例使用）
set -u
source "$(dirname "$0")/lib.sh"
: "${OWNER_CODE:?请设置 OWNER_CODE}"
call owner POST /api/setup "$(jq -n --arg t "$OWNER_CODE" '{token:$t,username:"admin",name:"站长",password:"Admin-Trial-2026!",createGuild:true,guildName:"试验社区",publicJoin:false}')"
if [ "$CODE" = 201 ]; then printf '%s' "$BODY" | jq -r '.inviteCode' > "$W/invite.code"; echo "开服向导完成"
else
  call owner POST /api/login '{"username":"admin","password":"Admin-Trial-2026!"}'; [ "$CODE" = 200 ] || { echo "实例已初始化且无法用 admin 登录（$CODE）"; exit 1; }
  [ -s "$W/invite.code" ] || { call owner POST /api/invites '{"role":"member","days":7,"maxUses":50}'; printf '%s' "$BODY" | jq -r '.code' > "$W/invite.code"; }
fi
call owner POST /api/bot-tokens '{"name":"seat-trial","scopes":["members:read","members:write","alerts:write","ops:read","audit:read"]}'
printf '%s' "$BODY" | jq -r '.token' > "$W/bot.token"; echo "Bot 令牌已生成（$(wc -c < "$W/bot.token") 字符）"
call plainuser POST /api/register "$(jq -n --arg i "$(cat "$W/invite.code")" '{username:"plainuser",name:"测试成员",password:"Trial-Pass-2026!",invite:$i}')"; if [ "$CODE" != 201 ]; then call plainuser POST /api/login '{"username":"plainuser","password":"Trial-Pass-2026!"}'; fi
echo "手工账号 plainuser 就绪: HTTP $CODE"
