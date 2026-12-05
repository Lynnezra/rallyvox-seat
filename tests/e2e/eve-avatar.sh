#!/usr/bin/env bash
# 「EVE 主角色肖像当头像」真浏览器测试的一键脚本（调 eve-avatar.mjs）：
# 用 Bot API 建两个带 EVE 主角色的成员 A、B（再用「设置密码」接口设好用户名密码），手工账号 C 复用 bootstrap.sh 建的 plainuser；
# 断言 B 登录后成员面板里 A 与 B 的头像 <img> src 以 /files/eve- 开头且真的加载出来了、C 是首字母占位（没有 <img>）、
# B 的「编辑资料」更换头像按钮不可见且提示是「头像由 SeAT 同步…」、C 的按钮可见；全程没有页面错误。
# 要求被测实例以 EVE_AVATAR=1 EVE_IMAGE_BASE=http://127.0.0.1:38561 启动；先跑过 ../bootstrap.sh。只对 127.0.0.1 上的试验实例 + 假图片服务。
# 用法：./eve-avatar.sh [站点 URL，默认 $RV_BASE 或 http://127.0.0.1:7419] [截图目录]
HERE=$(cd "$(dirname "$0")" && pwd)
source "$HERE/../lib.sh"
URL=${1:-$B}; SHOTS=${2:-.}
RUN=$((RANDOM % 900 + 100)); PW="Eve-Avatar-$RUN-A!"; IDS=()
mkdir -p "$SHOTS"

node "$HERE/../fake-eve-images.mjs" 38561 > "$W/fake-eve.log" 2>&1 &
IMG_PID=$!
trap 'kill $IMG_PID 2>/dev/null' EXIT
for _ in $(seq 1 50); do curl -fs -m 2 "http://127.0.0.1:38561/__mode?fail=0" >/dev/null 2>&1 && break; sleep 0.1; done

mk() { # mk 标签 角色id 用户名 → 建成员并设密码，输出成员 id
  local label=$1 ext=$2 uname=$3
  bot POST /api/v1/members/sync "$(jq -n --arg e "$ext" --arg n "头像$label$RUN" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"EVA",main:true}]}')"
  local id; id=$(printf '%s' "$BODY" | jq -r '.member.id'); [ -n "$id" ] && [ "$id" != null ] || { echo "建成员 $label 失败：HTTP $CODE" >&2; return 1; }
  bot POST /api/v1/members/password "$(jq -n --arg m "$id" --arg u "$uname" --arg p "$PW" '{memberId:$m,username:$u,password:$p}')"
  [ "$CODE" = 200 ] || { echo "给 $label 设密码失败：HTTP $CODE" >&2; return 1; }
  echo "$id"
}
ID_A=$(mk A $((30000 + RUN)) "eA$RUN") || exit 1; IDS+=("$ID_A")
ID_B=$(mk B $((31000 + RUN)) "eB$RUN") || { bot DELETE "/api/v1/members/$ID_A" >/dev/null; exit 1; }; IDS+=("$ID_B")
bot GET /api/v1/members
ID_C=$(printf '%s' "$BODY" | jq -r '.members[]|select(.username=="plainuser")|.id')
[ -n "$ID_C" ] && [ "$ID_C" != null ] || { echo "找不到手工账号 plainuser（先跑 ../bootstrap.sh）" >&2; exit 1; }

RV_MEMBER_A="$ID_A" RV_MEMBER_B="$ID_B" RV_MEMBER_C="$ID_C" \
RV_USER_B="eB$RUN" RV_PASS_B="$PW" RV_USER_C="plainuser" RV_PASS_C="Trial-Pass-2026!" \
node "$HERE/eve-avatar.mjs" "$URL" "$SHOTS"; RC=$?
bot DELETE "/api/v1/members/$ID_A" >/dev/null; bot DELETE "/api/v1/members/$ID_B" >/dev/null; echo "已移出测试成员"
exit $RC
