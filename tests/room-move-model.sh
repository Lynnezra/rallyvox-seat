#!/usr/bin/env bash
# 移动频道纯函数的 node 单测(room-move.js 只依赖同目录 model.js,model.js 只依赖 i18n.js):
# 把 overlay 的 model.js / room-move.js 与上游 i18n.js(+i18n/ 目录)拷到临时目录再 import,避免起实例。
# 用法: ./room-move-model.sh   (不依赖实例;上游目录按 RV_BASE_APP → /opt/rv-base/app → dev-run.sh 导出的 RV_APP_DIR 的顺序找)
# 不删除任何东西:临时目录留在 $TMPDIR(默认 /tmp),由系统清理(与 dev-run.sh 一致)
set -u
HERE=$(cd "$(dirname "$0")" && pwd); REPO=$(cd "$HERE/.." && pwd)
BASE=${RV_BASE_APP:-/opt/rv-base/app}
[ -f "$BASE/public/i18n.js" ] || BASE=${RV_APP_DIR:-$BASE}
TMP=$(mktemp -d "${TMPDIR:-/tmp}/rv-move-model.XXXXXX")
cp "$REPO/overlay/public/model.js" "$TMP/model.js"
cp "$REPO/overlay/public/room-move.js" "$TMP/room-move.js"
cp "$BASE/public/i18n.js" "$TMP/i18n.js"
cp -r "$BASE/public/i18n" "$TMP/i18n"
node "$HERE/room-move-model.mjs" "$TMP"
exit $?
