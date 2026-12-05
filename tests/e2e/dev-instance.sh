#!/usr/bin/env bash
# 起一个一次性的宿主 RallyVox 实例（上游 /app + 本仓库 overlay/，假数据，只绑 127.0.0.1，不带语音转发 SFU），给真浏览器测试用——
# 不需要 Docker 栈，也不碰试验实例。开关默认值与 ../dev-run.sh 一致；命令行里的 KEY=VALUE 追加 / 覆盖。
# 用法：RV_BASE_APP=<上游 /app 目录> ./dev-instance.sh <端口> <实例目录> [KEY=VALUE ...]
#   例：RV_BASE_APP=$HOME/dsh-jobs/rv-base/app ./dev-instance.sh 7561 /tmp/rv-e2e EVE_AVATAR=1 EVE_IMAGE_BASE=http://127.0.0.1:38561
# 站长恢复码 OWNER_CODE=dev-owner-code-<端口>（给 ../bootstrap.sh 用）；pid 写在 <实例目录>/pid，日志在 <实例目录>/server.log；结束用 kill $(cat <实例目录>/pid)。
PORT=${1:?端口}; INST=${2:?实例目录}; shift 2
HERE=$(cd "$(dirname "$0")" && pwd); REPO=$(cd "$HERE/../.." && pwd)
BASE=${RV_BASE_APP:-/opt/rv-base/app}
[ -f "$BASE/server.mjs" ] || { echo "找不到上游 $BASE/server.mjs（用 RV_BASE_APP 指定）"; exit 2; }
mkdir -p "$INST/app" "$INST/data"; cp -r "$BASE/." "$INST/app/"; chmod -R u+w "$INST/app"; cp -rf "$REPO/overlay/." "$INST/app/"
# 子 shell 用 exec 被 node 取代并把输出全接到日志：否则后台子 shell 会一直握着调用方的管道，`| tail` 之类永远不返回
( cd "$INST/app" && exec env HOST=127.0.0.1 PORT=$PORT PUBLIC_ORIGIN=http://127.0.0.1:$PORT OWNER_CODE=dev-owner-code-$PORT DATA_FILE=$INST/data/guild.json TMPDIR=$INST/data NODE_ENV=production \
  BOT_REMOVE_PROTECTED=1 BOT_DELETE_ORPHAN=1 BOT_ADOPT_ORPHAN=1 EVE_BIND_LOCKED=1 NAME_LOCKED=1 BOT_API_LOCAL_ONLY=1 TRUST_PROXY=1 CONNECTION_LOG=1 "$@" \
  node --disable-warning=ExperimentalWarning server.mjs > "$INST/server.log" 2>&1 < /dev/null ) &
echo $! > "$INST/pid"
for _ in $(seq 1 60); do curl -fs -m 2 "http://127.0.0.1:$PORT/api/state" >/dev/null 2>&1 && { echo "实例已起 port=$PORT pid=$(cat "$INST/pid")"; exit 0; }; sleep 0.5; done
echo "实例没起来："; tail -5 "$INST/server.log"; exit 1
