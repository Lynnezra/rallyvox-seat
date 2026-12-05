#!/usr/bin/env bash
# 本地开发用：把「上游的 /app + 本仓库的 overlay/」拷到临时目录，起一个一次性的 RallyVox 实例（假数据、只绑 127.0.0.1、不带语音转发 SFU），
# 依次跑指定的测试脚本——每个脚本都用一个全新的实例并先跑 bootstrap.sh——最后汇总每个脚本的 ✔ / ✘ 数与退出码。
# 用法：tests/dev-run.sh [--base DIR] [--env KEY=VALUE]... [--keep] 测试脚本名...
#   --base DIR   上游 RallyVox 的 /app 目录（默认 $RV_BASE_APP，再默认 /opt/rv-base/app）
#   --env K=V    给实例加（或覆盖）环境变量；可重复。默认开关见 DEFAULT_ENV，与试验实例一致（不含 SFU）
#   --keep       结束后打印并保留临时目录（含服务端日志 server.log、每个脚本的完整输出 out-<脚本>.txt）
# 测试脚本头部可以写一行  # dev-run-env: KEY=VALUE KEY=VALUE  ，本脚本会自动给那个测试的实例加上这些环境变量。
# 例：tests/dev-run.sh authority.sh password.sh
#     tests/dev-run.sh --env BOT_MANAGE_PROTECTED=1 protected.sh
# 说明：需要语音转发（SFU）的测试（connections.sh / nodes.sh / group-shout.sh / e2e/*）在这里跑不了。需要 bash curl jq node(>=24)。
# 不删除任何东西：临时目录留在 $TMPDIR（默认 /tmp），由系统清理。
set -u
HERE=$(cd "$(dirname "$0")" && pwd); REPO=$(cd "$HERE/.." && pwd)
BASE=${RV_BASE_APP:-/opt/rv-base/app}; KEEP=0; EXTRA=(); TESTS=()
DEFAULT_ENV=(BOT_REMOVE_PROTECTED=1 BOT_DELETE_ORPHAN=1 BOT_ADOPT_ORPHAN=1 EVE_BIND_LOCKED=1 NAME_LOCKED=1 BOT_API_LOCAL_ONLY=1 TRUST_PROXY=1 CONNECTION_LOG=1 'GUILD_NAME=RallyVox试验')
while [ $# -gt 0 ]; do
  case "$1" in
    --base) BASE=${2:?--base 需要目录}; shift 2;;
    --env) EXTRA+=("${2:?--env 需要 KEY=VALUE}"); shift 2;;
    --keep) KEEP=1; shift;;
    -h|--help) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0;;
    *) TESTS+=("$1"); shift;;
  esac
done
[ ${#TESTS[@]} -gt 0 ] || { echo "要给出至少一个测试脚本名（见 --help）"; exit 2; }
[ -f "$BASE/server.mjs" ] || { echo "找不到上游 $BASE/server.mjs（用 --base 或 RV_BASE_APP 指定）"; exit 2; }
for c in curl jq node; do command -v $c >/dev/null || { echo "缺少命令：$c"; exit 2; }; done

W=$(mktemp -d "${TMPDIR:-/tmp}/rv-dev.XXXXXX")
mkdir -p "$W/app" "$W/data" "$W/test"
cp -r "$BASE/." "$W/app/"
chmod -R u+w "$W/app"                      # 上游文件可能是只读权限，不放开的话 overlay 覆盖不上
cp -rf "$REPO/overlay/." "$W/app/" || { echo "拷 overlay 失败"; exit 2; }   # 与 Dockerfile 的 COPY overlay/ /app/ 一致
SERVER_PID=""
stop_server() { [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null; SERVER_PID=""; }
trap stop_server EXIT

free_port() { local p; for _ in $(seq 1 50); do p=$((20000 + RANDOM % 20000)); (exec 3<>/dev/tcp/127.0.0.1/$p) 2>/dev/null || { echo $p; return; }; done; echo 27419; }
overall=0; summary=()
for t in "${TESTS[@]}"; do
  [ -f "$HERE/$t" ] || { echo "没有这个测试脚本：$t"; overall=1; continue; }
  PORT=$(free_port); CODE="dev-owner-code-$RANDOM$RANDOM$RANDOM"
  data="$W/data-$t"; mkdir -p "$data" "$W/test-$t"
  own=$(grep -m1 '^# dev-run-env:' "$HERE/$t" | sed 's/^# dev-run-env: *//')
  ENVS=("${DEFAULT_ENV[@]}" $own "${EXTRA[@]}")
  ( cd "$W/app" && exec env HOST=127.0.0.1 PORT=$PORT PUBLIC_ORIGIN=http://127.0.0.1:$PORT OWNER_CODE=$CODE DATA_FILE=$data/guild.json TMPDIR=$data NODE_ENV=production "${ENVS[@]}" \
      node --disable-warning=ExperimentalWarning server.mjs ) > "$W/server-$t.log" 2>&1 &
  SERVER_PID=$!
  ready=0; for _ in $(seq 1 60); do curl -fs -m 2 "http://127.0.0.1:$PORT/api/state" >/dev/null 2>&1 && { ready=1; break; }; sleep 0.5; done
  if [ $ready != 1 ]; then echo "✘ $t：实例没起来，服务端日志末尾："; tail -5 "$W/server-$t.log"; stop_server; overall=1; summary+=("$t：实例没起来"); continue; fi
  export RV_BASE=http://127.0.0.1:$PORT RV_TEST_DIR=$W/test-$t OWNER_CODE=$CODE RV_APP_DIR=$W/app
  bash "$HERE/bootstrap.sh" > "$W/boot-$t.txt" 2>&1
  bash "$HERE/$t" > "$W/out-$t.txt" 2>&1; rc=$?
  ok=$(grep -c '✔' "$W/out-$t.txt"); ng=$(grep -c '✘' "$W/out-$t.txt")
  stop_server
  line="$t：退出码 $rc，✔ $ok，✘ $ng"; summary+=("$line")
  [ "$rc" = 0 ] && [ "$ng" = 0 ] || { overall=1; echo "---- $t 失败的行 ----"; grep -E '✘|有失败项' "$W/out-$t.txt" | head -20; }
done
echo "================ 汇总 ================"
printf '%s\n' "${summary[@]}"
[ "$KEEP" = 1 ] && echo "临时目录：$W"
exit $overall
