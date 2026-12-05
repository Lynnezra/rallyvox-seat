#!/usr/bin/env bash
# 频道同级排序（ROOM_LEVELS=3）的真浏览器测试一键脚本（调 room-order.mjs）：
#   用 dev-instance.sh 起一个一次性实例（ROOM_LEVELS=3），跑 bootstrap.sh 后由站长登录：
#   建「排序甲 / 乙 / 丙」和甲下的「甲子」；把丙拖到甲上沿、再拖到乙下沿看重排；
#   第二个已登录的普通会员（bootstrap 的 plainuser）不刷新实时看到顺序变化；
#   展开且有可见子频道的行没有下区；设置里 ▲ ▼ 连点并刷新按钮状态；两个浏览器刷新后顺序保持。
#   只对 127.0.0.1 上的假数据实例；需要 bash curl jq node(>=24)；真浏览器由 .mjs 的无头 Chrome 跑
#   （PLAYWRIGHT_PATH / CHROME_PATH 原样传给 node）。沙箱没有浏览器：只做过 node --check / bash -n，真实交互没验证。
# 用法：./room-order.sh [上游 /app 目录，默认 $RV_BASE_APP 或 /opt/rv-base/app] [截图目录]
HERE=$(cd "$(dirname "$0")" && pwd)
source "$HERE/../lib.sh"
BASE_APP=${1:-${RV_BASE_APP:-/opt/rv-base/app}}; SHOTS=${2:-.}
[ -f "$BASE_APP/server.mjs" ] || { echo "找不到上游 $BASE_APP/server.mjs" >&2; exit 2; }
mkdir -p "$SHOTS"
TMP=$(mktemp -d "${TMPDIR:-/tmp}/rv-room-order.XXXXXX")
free_port() { local p; for _ in $(seq 1 50); do p=$((20000 + RANDOM % 20000)); (exec 3<>/dev/tcp/127.0.0.1/$p) 2>/dev/null || { echo $p; return; }; done; echo 27419; }
PORT=$(free_port); INST="$TMP/inst"
export RV_BASE_APP="$BASE_APP"
"$HERE/dev-instance.sh" "$PORT" "$INST" ROOM_LEVELS=3 >/dev/null || { echo "实例没起来，看 $INST/server.log" >&2; exit 1; }
export RV_BASE="http://127.0.0.1:$PORT" RV_TEST_DIR="$TMP/test" OWNER_CODE="dev-owner-code-$PORT"
if ! bash "$HERE/../bootstrap.sh" > "$TMP/boot.txt" 2>&1; then
  echo "✘ bootstrap 失败，日志末尾："; tail -5 "$TMP/boot.txt"
  kill "$(cat "$INST/pid")" 2>/dev/null
  exit 1
fi
RV_USER=admin RV_PASS='Admin-Trial-2026!' RV_MEMBER_USER=plainuser RV_MEMBER_PASS='Trial-Pass-2026!' \
  node "$HERE/room-order.mjs" "$RV_BASE" "$SHOTS"
RC=$?
kill "$(cat "$INST/pid")" 2>/dev/null
# 不删除任何东西：临时目录（含一次性实例的数据与日志）留在 $TMPDIR，由系统清理
echo "临时目录：$TMP"
exit $RC
