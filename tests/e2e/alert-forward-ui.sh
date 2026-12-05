#!/usr/bin/env bash
# 作战通知「外推」改由 SeAT 转发（ALERT_FORWARD=1）的真浏览器测试一键脚本（调 alert-forward-ui.mjs）：
#   用 dev-instance.sh 起两个一次性实例（一个 ALERT_FORWARD=1、一个不设），各跑 bootstrap.sh 后：
#   站长登录 → 打开「作战通知」→「发布」表单 → 核对「外推」勾选框：开转发时可见（实例没有任何 webhook）、关着时不可见；
#   开转发的实例再勾上并发布，GET /api/v1/alerts 里出现它；全程无 pageerror。
#   只对 127.0.0.1 上的假数据实例；需要 bash curl jq node(>=24)；真浏览器由 .mjs 的无头 Chrome 跑（PLAYWRIGHT_PATH / CHROME_PATH 原样传给 node）。
# 用法：./alert-forward-ui.sh [上游 /app 目录，默认 $RV_BASE_APP 或 /opt/rv-base/app] [截图目录]
HERE=$(cd "$(dirname "$0")" && pwd)
source "$HERE/../lib.sh"
BASE_APP=${1:-${RV_BASE_APP:-/opt/rv-base/app}}; SHOTS=${2:-.}
[ -f "$BASE_APP/server.mjs" ] || { echo "找不到上游 $BASE_APP/server.mjs" >&2; exit 2; }
mkdir -p "$SHOTS"
RUN=$((RANDOM % 900 + 100)); TMP=$(mktemp -d "${TMPDIR:-/tmp}/rv-af-ui.XXXXXX")
free_port() { local p; for _ in $(seq 1 50); do p=$((20000 + RANDOM % 20000)); (exec 3<>/dev/tcp/127.0.0.1/$p) 2>/dev/null || { echo $p; return; }; done; echo 27419; }
RC=0
run_case() { # run_case <forward:1|0> <label>
  local fwd=$1 label=$2 port inst
  port=$(free_port); inst="$TMP/inst-$label"
  export RV_BASE_APP="$BASE_APP"
  if [ "$fwd" = 1 ]; then "$HERE/dev-instance.sh" "$port" "$inst" ALERT_FORWARD=1 >/dev/null; else "$HERE/dev-instance.sh" "$port" "$inst" >/dev/null; fi
  export RV_BASE="http://127.0.0.1:$port" RV_TEST_DIR="$TMP/test-$label" OWNER_CODE="dev-owner-code-$port"
  bash "$HERE/../bootstrap.sh" > "$TMP/boot-$label.txt" 2>&1 || { echo "✘ bootstrap 失败（$label），日志末尾："; tail -5 "$TMP/boot-$label.txt"; kill "$(cat "$inst/pid")" 2>/dev/null; return 1; }
  RV_ALERT_FORWARD=$fwd RV_BOT_TOKEN="$(cat "$RV_TEST_DIR/work/bot.token")" node "$HERE/alert-forward-ui.mjs" "$RV_BASE" "$SHOTS"
  local rc=$?; kill "$(cat "$inst/pid")" 2>/dev/null
  return $rc
}
echo "== 实例 1：ALERT_FORWARD=1（勾选框应可见，发布后能被拉取）=="
run_case 1 on || RC=1
echo "== 实例 2：不设 ALERT_FORWARD（勾选框应不可见）=="
run_case 0 off || RC=1
# 不删除任何东西：临时目录（含两个一次性实例的数据与日志）留在 $TMPDIR（默认 /tmp），由系统清理
echo "临时目录：$TMP"
exit $RC
