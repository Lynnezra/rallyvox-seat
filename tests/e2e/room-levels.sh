#!/usr/bin/env bash
# 三级频道（ROOM_LEVELS=3）的真浏览器测试一键脚本（调 room-levels.mjs）：
#   用 dev-instance.sh 起两个一次性实例（一个 ROOM_LEVELS=3、一个不设默认两级），各跑 bootstrap.sh 后：
#   站长登录 → 右键顶级「添加子频道」→ 右键二级「添加子频道」→ 三级没有「添加子频道」；三级缩进比二级大 16px；
#   「新建频道」上级下拉没有三级；喊话目标菜单有「含子频道」；两个军团下各建同名「会议室」；全程无 pageerror。
#   默认实例（ROOM_LEVELS=2）只验证二级右键没有「添加子频道」。
#   只对 127.0.0.1 上的假数据实例；需要 bash curl jq node(>=24)；真浏览器由 .mjs 的无头 Chrome 跑（PLAYWRIGHT_PATH / CHROME_PATH 原样传给 node）。
# 用法：./room-levels.sh [上游 /app 目录，默认 $RV_BASE_APP 或 /opt/rv-base/app] [截图目录]
HERE=$(cd "$(dirname "$0")" && pwd)
source "$HERE/../lib.sh"
BASE_APP=${1:-${RV_BASE_APP:-/opt/rv-base/app}}; SHOTS=${2:-.}
[ -f "$BASE_APP/server.mjs" ] || { echo "找不到上游 $BASE_APP/server.mjs" >&2; exit 2; }
mkdir -p "$SHOTS"
RUN=$((RANDOM % 900 + 100)); TMP=$(mktemp -d "${TMPDIR:-/tmp}/rv-room-lv.XXXXXX")
free_port() { local p; for _ in $(seq 1 50); do p=$((20000 + RANDOM % 20000)); (exec 3<>/dev/tcp/127.0.0.1/$p) 2>/dev/null || { echo $p; return; }; done; echo 27419; }
RC=0
run_case() { # run_case <levels:3|2> <label>
  local levels=$1 label=$2 port inst
  port=$(free_port); inst="$TMP/inst-$label"
  export RV_BASE_APP="$BASE_APP"
  if [ "$levels" = 3 ]; then "$HERE/dev-instance.sh" "$port" "$inst" ROOM_LEVELS=3 >/dev/null; else "$HERE/dev-instance.sh" "$port" "$inst" >/dev/null; fi
  export RV_BASE="http://127.0.0.1:$port" RV_TEST_DIR="$TMP/test-$label" OWNER_CODE="dev-owner-code-$port"
  bash "$HERE/../bootstrap.sh" > "$TMP/boot-$label.txt" 2>&1 || { echo "✘ bootstrap 失败（$label），日志末尾："; tail -5 "$TMP/boot-$label.txt"; kill "$(cat "$inst/pid")" 2>/dev/null; return 1; }
  RV_LEVELS=$levels RV_USER=admin RV_PASS='Admin-Trial-2026!' node "$HERE/room-levels.mjs" "$RV_BASE" "$SHOTS"
  local rc=$?; kill "$(cat "$inst/pid")" 2>/dev/null
  return $rc
}
echo "== 实例 1：ROOM_LEVELS=3 =="
run_case 3 on || RC=1
echo "== 实例 2：默认两级 =="
run_case 2 off || RC=1
# 不删除任何东西：临时目录（含两个一次性实例的数据与日志）留在 $TMPDIR（默认 /tmp），由系统清理
echo "临时目录：$TMP"
exit $RC
