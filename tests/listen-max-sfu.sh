#!/usr/bin/env bash
# 频道「单向监听」的真实语音路由（只用试验实例 + 假数据；需要带 SFU 的实例，沙箱 dev-run.sh 没有 SFU，跑不了）。
# 前提：已跑过 bootstrap.sh；实例建议以 LISTEN_MAX=6 启动（脚本按 LISTEN_MAX 环境变量判断「设 6 个来源」的期望，未设按默认 3）。
# 做法：不起 WebRTC——用 SSE 连接 + /api/room 制造「在线位置」，服务端按 canHear 给每个听者算槽位，并经 SSE 的 voice-slots 事件推给本人；
#       解析每个听者收到的最后一条 voice-slots，看发言者的成员 id 在不在里面。
# 覆盖：设 5 个来源读回 listenFrom 长度为 5；设 6 个按 LISTEN_MAX 判断；单向（来源频道的人说话，监听频道的人听得到，反过来听不到）；
#       互相监听（A 监听 B、B 监听 A 各设一次后两边互听）；只认一跳不传递（C 监听 B，A 里的人说话 C 听不到）；删除来源频道自动从 listenFrom 摘掉。
# 结束时删掉它建的频道、移出它建的成员（只碰自己建的、名字带 $RUN 前缀的东西）。
source "${1:-$(dirname "$0")}/lib.sh"
# 注意：lib.sh 里 $B 是服务器地址，房间 id 不能存进名为 B 的变量（会让后面所有请求打到一个 UUID 主机上）——这里用 RA / RB / RC。
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
code() { printf '%s' "$BODY" | jq -r '.code // empty' 2>/dev/null; }

bot GET /api/v1/meta
[ "$CODE" = 200 ] || { echo "跳过：实例不可用（GET /api/v1/meta = $CODE）"; exit 0; }
call owner GET /api/state
SFU=$(printf '%s' "$BODY" | jq -r '.sfu // 0')
[ "${SFU:-0}" = "0" ] && { echo "跳过：实例没有语音转发 SFU（state.sfu=$SFU）"; exit 0; }
LM=${LISTEN_MAX:-3}
case "$LM" in 0|unlimited|infinite|Unlimited|Infinite) LMN=999;; *) LMN=$((LM + 0)) 2>/dev/null || LMN=3;; esac
[ "$LMN" -ge 5 ] || { echo "跳过：实例 LISTEN_MAX=$LM 小于 5，无法测「设 5 个来源」"; exit 0; }

# onboard 外部ID 名字 jar 用户名 → 同步 + 激活 + 自设用户名密码（与 branch-shout-sfu.sh 相同）
onboard() { local ext=$1 nm=$2 jar=$3 user=$4
  bot POST /api/v1/members/sync "$(jq -n --arg e "$ext" --arg n "$nm" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"LM",main:true}]}')"
  local id; id=$(printf '%s' "$BODY" | jq -r '.member.id'); echo "$id" > "$W/$jar.id"
  bot POST /api/v1/members/activate "$(jq -n --arg m "$id" '{memberId:$m}')"
  local tok; tok=$(printf '%s' "$BODY" | jq -r '.url' | sed 's/.*token=//')
  curl -s -o /dev/null -c "$W/$jar.jar" -H "Origin: $B" --data-urlencode "token=$tok" "$B/api/auth/activate"
  call "$jar" POST /api/account "$(jq -n --arg u "$user" '{username:$u,password:"Member-Pass-2026!"}')"; }
# 建频道（站长）：mkroom 名字 → 打印新频道 id
mkroom() { call owner POST /api/channels "$(jq -n --arg n "$1" '{name:$n}')"
  [ "$CODE" = 200 ] || { echo "建频道「$1」失败：HTTP $CODE $(printf '%s' "$BODY" | cut -c1-120)" >&2; return 1; }
  call owner GET /api/state; printf '%s' "$BODY" | jq -r --arg n "$1" '[.rooms[]|select(.name==$n)][0].id'; }
setlisten() { call owner POST /api/room-settings "$(jq -n --arg r "$1" --argjson s "$2" '{room:$r,listenFrom:$s}')"; }
# SSE 连接（保持「在线位置」并把事件流存下来）
SSE_PIDS=""; sse() { ( curl -s -N -m 240 -b "$W/$1.jar" "$B/events" > "$W/$1.sse" ) & SSE_PIDS="$SSE_PIDS $!"; }
trap 'kill $SSE_PIDS 2>/dev/null' EXIT
# 某听者收到的最后一条 voice-slots 里有没有某成员 id（没收到任何一条按没有）
hears() { local v; v=$(awk '/^event: voice-slots/{getline d; last=d} END{print last}' "$W/$1.sse" | sed 's/^data: *//' | jq -r --arg id "$2" 'if .slots then (.slots | index($id) != null) else false end' 2>/dev/null); echo "${v:-false}"; }
talk() { call "$1" POST /api/talk "$(jq -n --arg t "$2" '{target:(if $t=="" then null else $t end)}')"; }
place() { call "$1" POST /api/room "$(jq -n --arg r "$2" '{room:$r}')"; }

RUN=$((RANDOM % 900 + 100))
echo "===== 准备：中心 X、来源 S1…S6、无关频道 O、互听 A/B/C ====="
X=$(mkroom "中心$RUN") || exit 1
S1=$(mkroom "来源一$RUN") || exit 1; S2=$(mkroom "来源二$RUN") || exit 1; S3=$(mkroom "来源三$RUN") || exit 1
S4=$(mkroom "来源四$RUN") || exit 1; S5=$(mkroom "来源五$RUN") || exit 1; S6=$(mkroom "来源六$RUN") || exit 1
O=$(mkroom "无关$RUN") || exit 1
RA=$(mkroom "互听甲$RUN") || exit 1; RB=$(mkroom "互听乙$RUN") || exit 1; RC=$(mkroom "互听丙$RUN") || exit 1

echo "===== 设置监听：5 个来源读回长度为 5；6 个按 LISTEN_MAX 判断 ====="
setlisten "$X" "[\"$S1\",\"$S2\",\"$S3\",\"$S4\",\"$S5\"]"; chk "X 设 5 个来源" "$CODE" 200
call owner GET /api/state
chk "读回 X 的 listenFrom 长度" "$(printf '%s' "$BODY" | jq -r --arg x "$X" '[.rooms[]|select(.id==$x)][0].listenFrom|length')" 5
setlisten "$X" "[\"$S1\",\"$S2\",\"$S3\",\"$S4\",\"$S5\",\"$S6\"]"
if [ "$LMN" -ge 6 ]; then
  chk "设 6 个来源（LISTEN_MAX=$LM）" "$CODE" 200
  call owner GET /api/state
  chk "读回 X 的 listenFrom 长度" "$(printf '%s' "$BODY" | jq -r --arg x "$X" '[.rooms[]|select(.id==$x)][0].listenFrom|length')" 6
else
  chk "设 6 个来源（LISTEN_MAX=$LM）" "$CODE" 400; chk "错误码" "$(code)" err.listenLimit
fi

echo "===== 成员：LX 在 X、来源里各放一个说话者、路人在 O、互听成员在 A/B/C ====="
onboard $((21000+RUN)) "监听者$RUN"   lx  "lx$RUN"
onboard $((21100+RUN)) "说话者一$RUN" sp1 "sp1$RUN"
onboard $((21110+RUN)) "说话者二$RUN" sp2 "sp2$RUN"
onboard $((21120+RUN)) "说话者三$RUN" sp3 "sp3$RUN"
onboard $((21130+RUN)) "说话者四$RUN" sp4 "sp4$RUN"
onboard $((21140+RUN)) "说话者五$RUN" sp5 "sp5$RUN"
onboard $((21200+RUN)) "路人$RUN"     p   "p$RUN"
onboard $((21300+RUN)) "互听甲员$RUN" ma  "ma$RUN"
onboard $((21310+RUN)) "互听乙员$RUN" mb  "mb$RUN"
onboard $((21320+RUN)) "互听丙员$RUN" mc  "mc$RUN"
for j in lx sp1 sp2 sp3 sp4 sp5 p ma mb mc owner; do sse $j; done; sleep 2
place lx "$X"; place sp1 "$S1"; place sp2 "$S2"; place sp3 "$S3"; place sp4 "$S4"; place sp5 "$S5"; place p "$O"
place ma "$RA"; place mb "$RB"; place mc "$RC"
sleep 1; LX=$(cat "$W/lx.id"); SP1=$(cat "$W/sp1.id"); P=$(cat "$W/p.id"); MA=$(cat "$W/ma.id"); MB=$(cat "$W/mb.id"); MC=$(cat "$W/mc.id")

echo "===== 单向：来源频道的人说话，监听频道听得到；反过来听不到 ====="
talk sp1 "current"; chk "S1 里的人说话" "$CODE" 200; sleep 1.5
chk "X 里的听者听到 S1 的说话者" "$(hears lx "$SP1")" true
chk "无关频道的路人听不到" "$(hears p "$SP1")" false
talk sp1 ""; sleep 1
talk lx "current"; chk "X 里的人说话" "$CODE" 200; sleep 1.5
chk "S1 里的人听不到 X（单向）" "$(hears sp1 "$LX")" false
talk lx ""; sleep 1

echo "===== 互相监听：各设一次后两边互听；只认一跳不传递 ====="
setlisten "$RA" "[\"$RB\"]"; chk "A 监听 B" "$CODE" 200
setlisten "$RB" "[\"$RA\"]"; chk "B 监听 A" "$CODE" 200
setlisten "$RC" "[\"$RB\"]"; chk "C 监听 B" "$CODE" 200
sleep 1
talk ma "current"; chk "A 里的人说话" "$CODE" 200; sleep 1.5
chk "B 里的人听到 A" "$(hears mb "$MA")" true
chk "C 里的人听不到 A（只认一跳）" "$(hears mc "$MA")" false
talk ma ""; sleep 1
talk mb "current"; chk "B 里的人说话" "$CODE" 200; sleep 1.5
chk "A 里的人听到 B" "$(hears ma "$MB")" true
talk mb ""; sleep 1

echo "===== 删除来源频道：X 的 listenFrom 自动摘掉它 ====="
call owner POST /api/channels "$(jq -n --arg d "$S5" '{delete:$d}')"; chk "删除来源 S5" "$CODE" 200; sleep 1.5
call owner GET /api/state
chk "X 的 listenFrom 不再含 S5" "$(printf '%s' "$BODY" | jq -r --arg x "$X" --arg s "$S5" '[.rooms[]|select(.id==$x)][0].listenFrom|index($s) != null')" false

echo "===== 清理：删掉测试频道、移出测试成员 ====="
for r in "$X" "$S1" "$S2" "$S3" "$S4" "$S5" "$S6" "$O" "$RA" "$RB" "$RC"; do [ -n "$r" ] && call owner POST /api/channels "$(jq -n --arg d "$r" '{delete:$d}')" >/dev/null; done
for j in lx sp1 sp2 sp3 sp4 sp5 p ma mb mc; do bot DELETE "/api/v1/members/$(cat "$W/$j.id" 2>/dev/null)" >/dev/null 2>&1; done; echo "  已清理"
exit $FAIL
