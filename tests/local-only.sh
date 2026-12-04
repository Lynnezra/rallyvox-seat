#!/usr/bin/env bash
# Bot API 是否只收内网直连（BOT_API_LOCAL_ONLY；只用试验实例 + 假数据）。
# 上游行为：入口反代把 /api/v1/ 一并转给源站——不带令牌 401、带令牌就能用，令牌一旦泄露公网上就能直接操作。
#          fork 的 BOT_API_LOCAL_ONLY=1：请求带 X-Real-IP / X-Forwarded-For（= 经公网反代进来）一律 403，且在校验令牌之前拒绝。
# 用法：EXPECT=on  ./local-only.sh   （实例以 BOT_API_LOCAL_ONLY=1 启动：带反代头一律 403，含无令牌 / 错令牌）
#       EXPECT=off ./local-only.sh   （未设置该开关：上游行为，带反代头照常 200 / 401）
# 前提：已跑过 bootstrap.sh（要有 Bot 令牌）。
source "${1:-$(dirname "$0")}/lib.sh"
EXPECT=${EXPECT:-on}
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
code() { printf '%s' "$BODY" | jq -r '.code // empty' 2>/dev/null; }

# hit [curl 参数…] 路径  → 设置 CODE / BODY（不带 Origin，也不带 cookie：模拟一个单纯的 HTTP 客户端）
hit() {
  local p=${*: -1} out
  out=$(curl -s -m 20 "${@:1:$#-1}" -w '\n%{http_code}' "$B$p")
  CODE=${out##*$'\n'}; BODY=${out%$'\n'*}
}
AUTH=(-H "Authorization: Bearer $(cat "$W/bot.token")")
BAD=(-H "Authorization: Bearer rvx_bot_0000000000000000000000000000000000000000000")
PROXY_IP=(-H 'X-Real-IP: 203.0.113.9')
PROXY_XFF=(-H 'X-Forwarded-For: 203.0.113.9')

echo "== 直连（不带反代头）：开关开不开都应正常 =="
hit "${AUTH[@]}" /api/v1/meta;  chk "带令牌" "$CODE" 200
hit /api/v1/meta;               chk "不带令牌" "$CODE" 401; chk "错误码" "$(code)" err.botToken

if [ "$EXPECT" = on ]; then
  echo "== 带反代头（= 经公网入口）：期望 403 err.botLocalOnly =="
  hit "${AUTH[@]}" "${PROXY_IP[@]}" /api/v1/meta;  chk "有效令牌 + X-Real-IP" "$CODE" 403;       chk "错误码" "$(code)" err.botLocalOnly
  hit "${AUTH[@]}" "${PROXY_XFF[@]}" /api/v1/meta; chk "有效令牌 + X-Forwarded-For" "$CODE" 403; chk "错误码" "$(code)" err.botLocalOnly
  hit "${PROXY_IP[@]}" /api/v1/meta;               chk "无令牌 + X-Real-IP（不是 401：令牌是否有效也探测不出）" "$CODE" 403
  hit "${BAD[@]}" "${PROXY_IP[@]}" /api/v1/meta;   chk "错令牌 + X-Real-IP" "$CODE" 403
  hit "${AUTH[@]}" "${PROXY_IP[@]}" -X POST -H 'Content-Type: application/json' -d '{}' /api/v1/members/sync; chk "写接口 + X-Real-IP" "$CODE" 403
else
  echo "== 带反代头：开关关闭时应与上游一致（照常 200 / 401）=="
  hit "${AUTH[@]}" "${PROXY_IP[@]}" /api/v1/meta;  chk "有效令牌 + X-Real-IP" "$CODE" 200
  hit "${AUTH[@]}" "${PROXY_XFF[@]}" /api/v1/meta; chk "有效令牌 + X-Forwarded-For" "$CODE" 200
  hit "${PROXY_IP[@]}" /api/v1/meta;               chk "无令牌 + X-Real-IP" "$CODE" 401
fi

echo "== 非 Bot 路径带反代头：公网用户照常可用（两种模式都一样）=="
hit "${PROXY_IP[@]}" /;                              chk "首页" "$CODE" 200
hit "${PROXY_IP[@]}" "/api/auth/activate?token=bogus"; if [ "$CODE" = 403 ] && [ "$(code)" = err.botLocalOnly ]; then bad "激活确认页被误拦"; else ok "激活确认页没被拦（$CODE）"; fi
exit $FAIL
