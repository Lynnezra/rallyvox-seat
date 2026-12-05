#!/usr/bin/env bash
# 「个人设置 → 账号与安全」表单显隐的真浏览器测试的一键脚本（调 account-form.mjs）：
#   ① bootstrap.sh 建的手工账号 plainuser（没有外部身份）——无论开关怎样都不应被判为「受外部系统管理」；
#   ② 用 Bot API 同步建一个带外部身份的成员 + seat12 的「设置密码」接口给它设好用户名密码——仅当实例开了 EXTERNAL_PASSWORD_ONLY=1 时才应受管。
# 实例的开关要和期望对上（脚本不能从外面读出实例的环境变量）：
#   EXPECT_EXTERNAL_ONLY=1  实例以 EXTERNAL_PASSWORD_ONLY=1 启动（默认 0）
#   EXPECT_VERIFY=1         实例开着邮箱验证（配了 SMTP_HOST/SMTP_FROM 且 SMTP_REQUIRE_VERIFY=1，默认 0）
# 建议跑三种实例各一遍：全部开关关（基线，必须和上游行为一致）/ 只开 EXTERNAL_PASSWORD_ONLY / 再加邮箱验证。
# 只对 127.0.0.1 上的试验实例 + 假数据；需要先跑过 ../bootstrap.sh；playwright 的环境变量（PLAYWRIGHT_PATH / CHROME_PATH / LD_LIBRARY_PATH）原样传给 node，见 README。
# 用法：EXPECT_EXTERNAL_ONLY=0|1 EXPECT_VERIFY=0|1 ./account-form.sh [站点 URL，默认 $RV_BASE 或 http://127.0.0.1:7419] [截图目录]
HERE=$(cd "$(dirname "$0")" && pwd)
source "$HERE/../lib.sh"
URL=${1:-$B}; SHOTS=${2:-.}
EXT_ONLY=${EXPECT_EXTERNAL_ONLY:-0}; VERIFY=${EXPECT_VERIFY:-0}
RUN=$((RANDOM % 900 + 100)); UNAME="acf$RUN"; PW="Acct-Form-$RUN-A!"; EXT=$((19000 + RUN))
mkdir -p "$SHOTS"
bot POST /api/v1/members/sync "$(jq -n --arg e "$EXT" --arg n "账号表单测试$RUN" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"ACF",main:true}]}')"
ID=$(printf '%s' "$BODY" | jq -r '.member.id')
[ -n "$ID" ] && [ "$ID" != null ] || { echo "建同步成员失败：HTTP $CODE"; exit 1; }
bot POST /api/v1/members/password "$(jq -n --arg m "$ID" --arg u "$UNAME" --arg p "$PW" '{memberId:$m,username:$u,password:$p}')"
[ "$CODE" = 200 ] || { echo "设置同步成员密码失败：HTTP $CODE"; bot DELETE "/api/v1/members/$ID" >/dev/null; exit 1; }
RC=0
echo "== 手工账号 plainuser（期望：不受管；邮箱验证=$VERIFY）"
RV_USER=plainuser RV_PASS='Trial-Pass-2026!' EXPECT_MANAGED=0 EXPECT_VERIFY=$VERIFY node "$HERE/account-form.mjs" "$URL" "$SHOTS" "manual-ext$EXT_ONLY-verify$VERIFY" || RC=1
echo "== 同步来的账号 $UNAME（期望：EXTERNAL_PASSWORD_ONLY=$EXT_ONLY → 受管=$EXT_ONLY；邮箱验证=$VERIFY）"
RV_USER="$UNAME" RV_PASS="$PW" EXPECT_MANAGED=$EXT_ONLY EXPECT_VERIFY=$VERIFY node "$HERE/account-form.mjs" "$URL" "$SHOTS" "synced-ext$EXT_ONLY-verify$VERIFY" || RC=1
bot DELETE "/api/v1/members/$ID" >/dev/null; echo "已移出测试成员"
exit $RC
