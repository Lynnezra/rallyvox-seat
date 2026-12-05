#!/usr/bin/env bash
# 频道移动（ROOM_LEVELS=3）的真浏览器测试一键脚本（调 room-move.mjs）：
#   用 dev-instance.sh 起一个一次性实例（ROOM_LEVELS=3），跑 bootstrap.sh 后由站长登录：
#   建「顶级甲 → 二级甲子 → 三级甲孙」、顶级乙、隐藏的顶级密室、顶级丙；
#   拖二级甲子到乙下（树里层级变化，甲孙跟着走）→ 拖到「移到顶层」落点 → 拖顶级甲进自己的下级被拒（不高亮 / 不生效）
#   → 把丙拖进隐藏密室时弹确认框（page.on('dialog')）→ 设置里的「移动到…」下拉 + 按钮把甲移到乙下
#   → 普通会员（bootstrap 的 plainuser）频道行不可拖、看不到「移动到…」/频道设置入口；全程无 pageerror。
#   只对 127.0.0.1 上的假数据实例；需要 bash curl jq node(>=24)；真浏览器由 .mjs 的无头 Chrome 跑
#   （PLAYWRIGHT_PATH / CHROME_PATH 原样传给 node）。沙箱没有浏览器：只做过 node --check / bash -n，真实交互没验证。
# 用法：./room-move.sh [上游 /app 目录，默认 $RV_BASE_APP 或 /opt/rv-base/app] [截图目录]
HERE=$(cd "$(dirname "$0")" && pwd)
source "$HERE/../lib.sh"
BASE_APP=${1:-${RV_BASE_APP:-/opt/rv-base/app}}; SHOTS=${2:-.}
[ -f "$BASE_APP/server.mjs" ] || { echo "找不到上游 $BASE_APP/server.mjs" >&2; exit 2; }
mkdir -p "$SHOTS"
TMP=$(mktemp -d "${TMPDIR:-/tmp}/rv-room-move.XXXXXX")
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
  node "$HERE/room-move.mjs" "$RV_BASE" "$SHOTS"
RC=$?
kill "$(cat "$INST/pid")" 2>/dev/null
# 不删除任何东西：临时目录（含一次性实例的数据与日志）留在 $TMPDIR，由系统清理
echo "临时目录：$TMP"
exit $RC
