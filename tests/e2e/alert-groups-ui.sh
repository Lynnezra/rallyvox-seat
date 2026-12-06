#!/usr/bin/env bash
# 作战通知「按小组（权限组）」（ALERT_GROUPS=1）的真浏览器测试一键脚本（调 alert-groups-ui.mjs）：
#   用 dev-instance.sh 起两个一次性实例（一个 ALERT_GROUPS=1、一个不设），各跑 bootstrap.sh 后：
#   站长登录 → 打开「作战通知」→「发布」表单 → 核对范围下拉：开关打开时多出「按小组(权限组)」并能列出组、勾选后发布，通知卡片显示组名；关着时没有这一项。
#   只对 127.0.0.1 上的假数据实例；需要 bash curl jq node(>=24)；真浏览器由 .mjs 的无头 Chrome 跑（PLAYWRIGHT_PATH / CHROME_PATH 原样传给 node）。
# 用法：./alert-groups-ui.sh [上游 /app 目录，默认 $RV_BASE_APP 或 /opt/rv-base/app] [截图目录]
HERE=$(cd "$(dirname "$0")" && pwd)
source "$HERE/../lib.sh"
BASE_APP=${1:-${RV_BASE_APP:-/opt/rv-base/app}}; SHOTS=${2:-.}
[ -f "$BASE_APP/server.mjs" ] || { echo "找不到上游 $BASE_APP/server.mjs" >&2; exit 2; }
mkdir -p "$SHOTS"
RUN=$((RANDOM % 900 + 100)); TMP=$(mktemp -d "${TMPDIR:-/tmp}/rv-ag-ui.XXXXXX")
free_port() { local p; for _ in $(seq 1 50); do p=$((20000 + RANDOM % 20000)); (exec 3<>/dev/tcp/127.0.0.1/$p) 2>/dev/null || { echo $p; return; }; done; echo 27419; }
RC=0
run_case() { # run_case <on:1|0> <label>
  local on=$1 label=$2 port inst
  port=$(free_port); inst="$TMP/inst-$label"
  export RV_BASE_APP="$BASE_APP"
  if [ "$on" = 1 ]; then "$HERE/dev-instance.sh" "$port" "$inst" ALERT_GROUPS=1 >/dev/null; else "$HERE/dev-instance.sh" "$port" "$inst" >/dev/null; fi
  export RV_BASE="http://127.0.0.1:$port" RV_TEST_DIR="$TMP/test-$label" OWNER_CODE="dev-owner-code-$port"
  B=$RV_BASE; W=$RV_TEST_DIR/work
  bash "$HERE/../bootstrap.sh" > "$TMP/boot-$label.txt" 2>&1 || { echo "✘ bootstrap 失败（$label），日志末尾："; tail -5 "$TMP/boot-$label.txt"; kill "$(cat "$inst/pid")" 2>/dev/null; return 1; }
  # 准备两个组（站长界面里的「按小组」要有东西可选）
  bot POST /api/v1/groups "$(jq -n --arg a "界面甲组$RUN" --arg b "界面乙组$RUN" '{groups:[{name:$a},{name:$b}]}')"
  [ "$CODE" = 200 ] || { echo "✘ 建组失败 $CODE"; kill "$(cat "$inst/pid")" 2>/dev/null; return 1; }
  # 甲组里放一个成员：否则站长按甲组发会因「没有可通知的人」被拒
  local ga; ga=$(printf '%s' "$BODY" | jq -r --arg n "界面甲组$RUN" '.groups[]|select(.name==$n)|.id')
  bot POST /api/v1/members/sync "$(jq -n --arg e "ui$RUN" --arg g "$ga" '{provider:"eve",externalId:$e,name:"界面成员",role:"member",groups:[$g],identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"TST",main:true}]}')"
  [ "$CODE" = 200 ] || [ "$CODE" = 201 ] || { echo "✘ 同步成员失败 $CODE"; kill "$(cat "$inst/pid")" 2>/dev/null; return 1; }
  RV_ALERT_GROUPS=$on RV_GROUP_A="界面甲组$RUN" RV_GROUP_B="界面乙组$RUN" RV_BOT_TOKEN="$(cat "$RV_TEST_DIR/work/bot.token")" node "$HERE/alert-groups-ui.mjs" "$RV_BASE" "$SHOTS"
  local rc=$?; kill "$(cat "$inst/pid")" 2>/dev/null
  return $rc
}
echo "== 实例 1：ALERT_GROUPS=1（下拉应有「按小组」，能选组、发布、卡片显示组名）=="
run_case 1 on || RC=1
echo "== 实例 2：不设 ALERT_GROUPS（下拉不应有「按小组」）=="
run_case 0 off || RC=1
# 不删除任何东西：临时目录（含两个一次性实例的数据与日志）留在 $TMPDIR（默认 /tmp），由系统清理
echo "临时目录：$TMP"
exit $RC
