#!/usr/bin/env bash
# seat30「右侧成员栏只按职位列人」（ROSTER_BY_ROLE=1）的真浏览器测试一键脚本（调 roster-roles.mjs）：
#   用 dev-instance.sh 起两个一次性实例（一个 ROSTER_BY_ROLE=1、一个不设），各跑 bootstrap.sh 后：
#   开着的实例：Bot 建 member / vip / ca / ma 四个身份的已绑定成员（其中一个设密码并在第二个浏览器登录保持在线），
#     站长登录后核对成员栏只有已绑定成员、按 roles 顺序分组、没有在线 / 离线文字或 offline 类、资料卡不写在线 / 离线；
#     并先用 Bot API 建一条临时访客链接，核对「临时访客链接」区块没有「人在线」字样；
#   关着的实例：成员栏仍保留「离线」分组（现状）。全程无 pageerror。
#   只对 127.0.0.1 上的假数据实例；真浏览器由 .mjs 的无头 Chrome 跑（PLAYWRIGHT_PATH / CHROME_PATH 原样传给 node）。
# 用法：./roster-roles.sh [上游 /app 目录，默认 $RV_BASE_APP 或 /opt/rv-base/app] [截图目录]
HERE=$(cd "$(dirname "$0")" && pwd)
BASE_APP=${1:-${RV_BASE_APP:-/opt/rv-base/app}}; SHOTS=${2:-.}
[ -f "$BASE_APP/server.mjs" ] || { echo "找不到上游 $BASE_APP/server.mjs" >&2; exit 2; }
mkdir -p "$SHOTS"
RUN=$((RANDOM % 900 + 100)); TMP=$(mktemp -d "${TMPDIR:-/tmp}/rv-roster-ui.XXXXXX")
free_port() { local p; for _ in $(seq 1 50); do p=$((20000 + RANDOM % 20000)); (exec 3<>/dev/tcp/127.0.0.1/$p) 2>/dev/null || { echo $p; return; }; done; echo 27419; }
RC=0
jqb() { printf '%s' "$BODY" | jq -r "$@"; }
run_case() { # run_case <on:1|0> <label>
  local on=$1 label=$2 port inst
  port=$(free_port); inst="$TMP/inst-$label"
  export RV_BASE_APP="$BASE_APP"
  if [ "$on" = 1 ]; then "$HERE/dev-instance.sh" "$port" "$inst" ROSTER_BY_ROLE=1 >/dev/null; else "$HERE/dev-instance.sh" "$port" "$inst" >/dev/null; fi
  export RV_BASE="http://127.0.0.1:$port" RV_TEST_DIR="$TMP/test-$label" OWNER_CODE="dev-owner-code-$port"
  # 让 lib.sh 的 call / bot 指向本次实例（避免自己用变量名 B）
  source "$HERE/../lib.sh"
  bash "$HERE/../bootstrap.sh" > "$TMP/boot-$label.txt" 2>&1 || { echo "✘ bootstrap 失败（$label），日志末尾："; tail -5 "$TMP/boot-$label.txt"; kill "$(cat "$inst/pid")" 2>/dev/null; return 1; }
  local online_user="" online_pass="" online_id="" offline_id=""
  if [ "$on" = 1 ]; then
    # 页面上要看到一条真实的临时访客链接；服务端记录 / 列表本身没有变，只是文案不再数「在线」
    bot POST /api/v1/temp-links '{"roomId":"lobby","hours":1,"label":"e2e临时访客"}'
    [ "$CODE" = 201 ] || { echo "✘ 建临时访客链接失败 $CODE"; kill "$(cat "$inst/pid")" 2>/dev/null; return 1; }
    local ca_scope m1 m2 vip ca ma pw
    pw="Roster-$RUN-Pass!"
    # 所有成员先按普通成员同步，再逐个提升身份：Bot 默认不能直接任命 MA；CA 需要指定一个可再挂子频道的顶级频道
    bot POST /api/v1/members/sync "$(jq -n --arg e "rosterOff$RUN" --arg n "会员甲$RUN" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"TST",main:true}]}')"
    [ "$CODE" = 200 ] || [ "$CODE" = 201 ] || { echo "✘ 同步会员甲失败 $CODE"; kill "$(cat "$inst/pid")" 2>/dev/null; return 1; }
    m1=$(jqb '.member.id')
    bot POST /api/v1/members/sync "$(jq -n --arg e "rosterOn$RUN" --arg n "会员乙$RUN" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"TST",main:true}]}')"
    [ "$CODE" = 200 ] || [ "$CODE" = 201 ] || { echo "✘ 同步会员乙失败 $CODE"; kill "$(cat "$inst/pid")" 2>/dev/null; return 1; }
    m2=$(jqb '.member.id')
    bot POST /api/v1/members/sync "$(jq -n --arg e "rosterVip$RUN" --arg n "嘉宾$RUN" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"TST",main:true}]}')"
    [ "$CODE" = 200 ] || [ "$CODE" = 201 ] || { echo "✘ 同步嘉宾失败 $CODE"; kill "$(cat "$inst/pid")" 2>/dev/null; return 1; }
    vip=$(jqb '.member.id')
    bot POST /api/v1/members/sync "$(jq -n --arg e "rosterCa$RUN" --arg n "子频道管理$RUN" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"TST",main:true}]}')"
    [ "$CODE" = 200 ] || [ "$CODE" = 201 ] || { echo "✘ 同步 CA 失败 $CODE"; kill "$(cat "$inst/pid")" 2>/dev/null; return 1; }
    ca=$(jqb '.member.id')
    bot POST /api/v1/members/sync "$(jq -n --arg e "rosterMa$RUN" --arg n "全频道管理$RUN" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"TST",main:true}]}')"
    [ "$CODE" = 200 ] || [ "$CODE" = 201 ] || { echo "✘ 同步 MA 失败 $CODE"; kill "$(cat "$inst/pid")" 2>/dev/null; return 1; }
    ma=$(jqb '.member.id')
    # 在线的那位先设好密码（普通成员阶段），再提升其他人的身份
    bot POST /api/v1/members/password "$(jq -n --arg m "$m2" --arg u "roster$RUN" --arg p "$pw" '{memberId:$m,username:$u,password:$p}')"
    [ "$CODE" = 200 ] || { echo "✘ 给在线成员设密码失败 $CODE"; kill "$(cat "$inst/pid")" 2>/dev/null; return 1; }
    bot GET /api/v1/meta; ca_scope=$(jqb '[.rooms[]|select(.parent==null and .id!="lobby")][0].id')
    call owner POST /api/role "$(jq -n --arg m "$vip" '{member:$m,role:"vip"}')"; [ "$CODE" = 200 ] || { echo "✘ 提升 VIP 失败 $CODE"; kill "$(cat "$inst/pid")" 2>/dev/null; return 1; }
    call owner POST /api/role "$(jq -n --arg m "$ca" --arg s "$ca_scope" '{member:$m,role:"ca",scope:$s}')"; [ "$CODE" = 200 ] || { echo "✘ 提升 CA 失败 $CODE"; kill "$(cat "$inst/pid")" 2>/dev/null; return 1; }
    call owner POST /api/role "$(jq -n --arg m "$ma" '{member:$m,role:"ma"}')"; [ "$CODE" = 200 ] || { echo "✘ 提升 MA 失败 $CODE"; kill "$(cat "$inst/pid")" 2>/dev/null; return 1; }
    online_user="roster$RUN"; online_pass="$pw"; online_id="$m2"; offline_id="$m1"
  fi
  RV_EXPECT_ON=$on RV_ONLINE_USER="$online_user" RV_ONLINE_PASS="$online_pass" RV_ONLINE_ID="$online_id" RV_OFFLINE_ID="$offline_id" \
    node "$HERE/roster-roles.mjs" "$RV_BASE" "$SHOTS"
  local rc=$?; kill "$(cat "$inst/pid")" 2>/dev/null
  return $rc
}
echo "== 实例 1：ROSTER_BY_ROLE=1（成员栏按职位列已绑定成员，无在线 / 离线）=="
run_case 1 on || RC=1
echo "== 实例 2：不设 ROSTER_BY_ROLE（成员栏仍有离线分组）=="
run_case 0 off || RC=1
# 不删除任何东西：临时目录（含两个一次性实例的数据与日志）留在 $TMPDIR（默认 /tmp），由系统清理
echo "临时目录：$TMP"
exit $RC
