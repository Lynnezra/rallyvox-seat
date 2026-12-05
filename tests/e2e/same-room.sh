#!/usr/bin/env bash
# 「同频道的功能 + 位置隐私」真浏览器测试的一键脚本（调 same-room.mjs）：用 Bot API 建两个普通成员 A、B（再用「设置密码」接口给它们设好用户名密码），
# A 先登录、B 后登录并同在接待频道；结束时把两人移出。只对 127.0.0.1 上的试验实例 + 假数据；需要先跑过 ../bootstrap.sh；
# playwright 的环境变量（PLAYWRIGHT_PATH / CHROME_PATH / LD_LIBRARY_PATH）原样传给 node，见 README。
# 用法：./same-room.sh [站点 URL，默认 $RV_BASE 或 http://127.0.0.1:7419] [截图目录]
HERE=$(cd "$(dirname "$0")" && pwd)
source "$HERE/../lib.sh"
URL=${1:-$B}; SHOTS=${2:-.}
RUN=$((RANDOM % 900 + 100)); PW="Same-Room-$RUN-A!"; IDS=()
mkdir -p "$SHOTS"
mk() { # mk 标签 → 建成员并设密码，输出成员 id；用户名 srA$RUN / srB$RUN
  local label=$1 ext=$((20000 + RUN * 10 + $2)) uname="sr$1$RUN"
  bot POST /api/v1/members/sync "$(jq -n --arg e "$ext" --arg n "同频道$label$RUN" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"SRM",main:true}]}')"
  local id; id=$(printf '%s' "$BODY" | jq -r '.member.id'); [ -n "$id" ] && [ "$id" != null ] || { echo "建成员 $label 失败：HTTP $CODE" >&2; return 1; }
  bot POST /api/v1/members/password "$(jq -n --arg m "$id" --arg u "$uname" --arg p "$PW" '{memberId:$m,username:$u,password:$p}')"
  [ "$CODE" = 200 ] || { echo "给 $label 设密码失败：HTTP $CODE" >&2; return 1; }
  echo "$id"
}
ID_A=$(mk A 1) || exit 1; ID_B=$(mk B 2) || { bot DELETE "/api/v1/members/$ID_A" >/dev/null; exit 1; }
RV_FIRST=${RV_FIRST:-A} RV_USER_A="srA$RUN" RV_PASS_A="$PW" RV_USER_B="srB$RUN" RV_PASS_B="$PW" node "$HERE/same-room.mjs" "$URL" "$SHOTS"; RC=$?
bot DELETE "/api/v1/members/$ID_A" >/dev/null; bot DELETE "/api/v1/members/$ID_B" >/dev/null; echo "已移出测试成员"
exit $RC
