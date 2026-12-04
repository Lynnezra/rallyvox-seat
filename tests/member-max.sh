#!/usr/bin/env bash
# MEMBER_MAX：每个社区的成员数上限（上游固定 500）。**只用一次性的容量实验实例**——会往社区里灌假成员，别对试验实例 / 真实社区用。
# 用法：EXPECT_MAX=50 ./member-max.sh          （实例以 MEMBER_MAX=50 启动：灌到 49 个 → 注册第 50 个 → 到顶后新增被拒、更新不受影响）
#       EXPECT_MAX=unlimited ./member-max.sh   （实例以 MEMBER_MAX=0 启动：灌过上游的 500 上限后，新增 / 注册仍然成功）
#       EXPECT_MAX=500 ./member-max.sh         （实例不设该开关 = 上游行为；库里已有 ≥500 个成员时只验证「到顶」）
# 前提：已跑过 bootstrap.sh（RV_BASE / RV_TEST_DIR 指向该实例）；最好是只有站长和 bootstrap 手工账号的空社区。
source "${1:-$(dirname "$0")}/lib.sh"
MAX=${EXPECT_MAX:-500}
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
code() { printf '%s' "$BODY" | jq -r '.code // empty' 2>/dev/null; }
total() { bot GET /api/v1/members; printf '%s' "$BODY" | jq -r '.members|length'; }
# 注册一个新账号（凭 bootstrap 建的邀请码）→ 设置 CODE
register() { call "reg$RANDOM" POST /api/register "$(jq -n --arg u "lim$RANDOM$RANDOM" --arg i "$(cat "$W/invite.code")" '{username:$u,name:"注册\($u)",password:"Trial-Pass-2026!",invite:$i}')"; }
mkbatch() { jq -n --argjson from "$1" --argjson n "$2" '{members:[range($from;$from+$n)|{provider:"loadtest",externalId:"lt-\(.)",name:"压测\(.)",role:"guest"}]}'; }
# fill 目标数：用 100 一批的 sync-batch 灌到库里恰好有 $1 个成员（限流 60 次/分钟，批间隔 1.1 秒）
fill() {
  local goal=$1 next=$(( $(date +%s) % 1000000 * 10000 )) n take
  while [ "$(total)" -lt "$goal" ]; do
    n=$(total); take=$(( goal - n )); [ $take -gt 100 ] && take=100
    bot POST /api/v1/members/sync-batch "$(mkbatch $next $take)"; next=$((next + take))
    [ "$CODE" = 200 ] || { bad "批量同步失败 HTTP $CODE：$(printf '%s' "$BODY" | cut -c1-200)"; return 1; }
    local failed; failed=$(printf '%s' "$BODY" | jq -r '[.results[]|select(.ok==false)]|length')
    [ "$failed" = 0 ] || { bad "有 $failed 条失败：$(printf '%s' "$BODY" | jq -c '[.results[]|select(.ok==false)][0]')"; return 1; }
    sleep 1.1
  done
}

N=$(total); echo "===== 起点：当前成员数 $N，期望上限 $MAX ====="
if [ "$MAX" = unlimited ]; then
  echo "===== U1 灌过上游的 500 上限（目标 ${UNLIMITED_FILL:-520}）====="
  fill "${UNLIMITED_FILL:-520}" && chk "成员数" "$(total)" "${UNLIMITED_FILL:-520}"
  echo "===== U2 过了 500 之后：新增 / 注册 / 更新都不被拒 ====="
  BEFORE=$(total)
  bot POST /api/v1/members/sync "$(jq -n --arg e "over-$RANDOM" '{provider:"loadtest",externalId:$e,name:"超过五百的新成员",role:"guest"}')"; chk "Bot 同步新成员" "$CODE" 201
  register; chk "凭邀请码注册新账号" "$CODE" 201
  chk "成员数 +2" "$(total)" $((BEFORE + 2))
  exit $FAIL
fi

if [ "$N" -lt "$MAX" ]; then
  echo "===== M1 灌到「还差 1 个就到顶」====="
  fill $((MAX - 1)) && chk "灌到上限前一个" "$(total)" $((MAX - 1))
  echo "===== M2 最后一个名额：凭邀请码注册 ====="
  register; chk "第 $MAX 个（刚好到顶）" "$CODE" 201
  chk "成员数" "$(total)" "$MAX"
else
  echo "  （库里已有 ≥ $MAX 个成员，跳过灌人，直接验证到顶行为）"
fi

echo "===== M3 到顶后：新增被拒，已有成员的更新不受影响 ====="
bot POST /api/v1/members/sync "$(jq -n --arg e "new-$RANDOM" '{provider:"loadtest",externalId:$e,name:"新来的",role:"guest"}')"; chk "Bot 同步新成员" "$CODE" 409; chk "错误码" "$(code)" err.memberLimit
register; chk "凭邀请码注册新账号" "$CODE" 409; chk "错误码" "$(code)" err.memberLimit
bot POST /api/v1/members/sync-batch "$(jq -n '{members:[{provider:"loadtest",externalId:"batch-new-\(now|floor)",name:"批量新来的",role:"guest"}]}')"; chk "批量同步新成员（整批 200，该条失败）" "$(printf '%s' "$BODY" | jq -r '.results[0].ok')" false
bot GET /api/v1/members; EXIST=$(printf '%s' "$BODY" | jq -r '[.members[]|select(.identities[0].provider=="loadtest")][0].identities[0].id')
if [ -n "$EXIST" ] && [ "$EXIST" != null ]; then
  bot POST /api/v1/members/sync "$(jq -n --arg e "$EXIST" '{provider:"loadtest",externalId:$e,name:"改过名的压测成员",role:"guest"}')"; chk "更新已有成员（到顶也要能更新）" "$CODE" 200
fi
exit $FAIL
