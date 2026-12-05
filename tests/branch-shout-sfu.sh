#!/usr/bin/env bash
# 三级频道里的分层喊话（talking = branch:<频道 id>）的真实语音路由：谁的转发槽位里会出现发言者（只用试验实例 + 假数据）。
# 前提：已跑过 bootstrap.sh；实例以 ROOM_LEVELS=3 和语音转发（SFU）启动（沙箱 dev-run.sh 没有 SFU，跑不了，要对试验实例跑）。
# 做法：不起 WebRTC——用 SSE 连接 + /api/room 制造「在线位置」，服务端按 canHear 给每个听者算槽位，并经 SSE 的 voice-slots 事件推给本人；
#       解析每个听者收到的最后一条 voice-slots，看发言者的成员 id 在不在里面。
# 树：顶级 T → 军团甲 LA、军团乙 LB；LA → 会议甲 MA；LB → 集结乙 MB；另有一个无关的顶级频道 O。结束时删掉这些频道、移出测试成员。
source "${1:-$(dirname "$0")}/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }

bot GET /api/v1/meta
LEVELS=$(printf '%s' "$BODY" | jq -r '.roomLevels // 2')
[ "$LEVELS" = 3 ] || { echo "跳过：实例的 roomLevels 是 $LEVELS（需要 ROOM_LEVELS=3）"; exit 0; }

# onboard 外部ID 名字 jar 用户名 [权限组 JSON] [身份] [管辖频道]  → 同步 + 激活 + 自设用户名密码（与 group-shout.sh 相同）
onboard() { local ext=$1 nm=$2 jar=$3 user=$4 groups=${5:-null} role=${6:-member} scope=${7:-}
  bot POST /api/v1/members/sync "$(jq -n --arg e "$ext" --arg n "$nm" --argjson g "$groups" --arg r "$role" --arg s "$scope" \
    '{provider:"eve",externalId:$e,name:$n,role:$r,identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"BS",main:true}]} + (if $g==null then {} else {groups:$g} end) + (if $s=="" then {} else {scope:$s} end)')"
  local id; id=$(printf '%s' "$BODY" | jq -r '.member.id'); echo "$id" > "$W/$jar.id"
  bot POST /api/v1/members/activate "$(jq -n --arg m "$id" '{memberId:$m}')"
  local tok; tok=$(printf '%s' "$BODY" | jq -r '.url' | sed 's/.*token=//')
  curl -s -o /dev/null -c "$W/$jar.jar" -H "Origin: $B" --data-urlencode "token=$tok" "$B/api/auth/activate"
  call "$jar" POST /api/account "$(jq -n --arg u "$user" '{username:$u,password:"Member-Pass-2026!"}')"; }
# 建频道（站长）：mkroom 名字 [上级 id] → 打印新频道 id
mkroom() { call owner POST /api/channels "$(jq -n --arg n "$1" --arg p "${2:-}" '{name:$n} + (if $p=="" then {} else {parent:$p} end)')"
  [ "$CODE" = 200 ] || { echo "建频道「$1」失败：HTTP $CODE $(printf '%s' "$BODY" | cut -c1-120)" >&2; return 1; }
  call owner GET /api/state; printf '%s' "$BODY" | jq -r --arg n "$1" '[.rooms[]|select(.name==$n)][0].id'; }
# SSE 连接（保持「在线位置」并把事件流存下来）
SSE_PIDS=""; sse() { ( curl -s -N -m 200 -b "$W/$1.jar" "$B/events" > "$W/$1.sse" ) & SSE_PIDS="$SSE_PIDS $!"; }
trap 'kill $SSE_PIDS 2>/dev/null' EXIT
# 某听者收到的最后一条 voice-slots 里有没有某成员 id（没收到任何一条按没有）
hears() { local v; v=$(awk '/^event: voice-slots/{getline d; last=d} END{print last}' "$W/$1.sse" | sed 's/^data: *//' | jq -r --arg id "$2" 'if .slots then (.slots | index($id) != null) else false end' 2>/dev/null); echo "${v:-false}"; }
talk() { call "$1" POST /api/talk "$(jq -n --arg t "$2" '{target:(if $t=="" then null else $t end)}')"; }

RUN=$((RANDOM % 900 + 100))
echo "===== 准备：三级树 + 一个无关频道 + 七个成员 ====="
T=$(mkroom "分层顶级$RUN") || exit 1
LA=$(mkroom "军团甲$RUN" "$T") || exit 1; LB=$(mkroom "军团乙$RUN" "$T") || exit 1
MA=$(mkroom "会议甲$RUN" "$LA") || exit 1; MB=$(mkroom "集结乙$RUN" "$LB") || exit 1
O=$(mkroom "旁路$RUN") || exit 1
call owner GET /api/state   # mkroom 在子 shell 里跑，$BODY 不会带回来，这里重新取一次
chk "三级频道建成（会议甲在军团甲之下）" "$(printf '%s' "$BODY" | jq -r --arg m "$MA" --arg p "$LA" '[.rooms[]|select(.id==$m)][0].parent == $p')" true
chk "第三级频道带 path = [顶级, 军团甲]；第二级不存 path" "$(printf '%s' "$BODY" | jq -r --arg m "$MA" --arg l "$LA" --arg t "$T" '([.rooms[]|select(.id==$m)][0].path == [$t,$l]) and (([.rooms[]|select(.id==$l)][0]|has("path"))|not)')" true
onboard $((13000+RUN)) "分层CA甲$RUN"  bsca "bsca$RUN" null ca "$LA"   # CA，管辖军团甲（二级频道）
onboard $((13100+RUN)) "分层CA顶$RUN"  bsta "bsta$RUN" null ca "$T"    # CA，管辖顶级 T
onboard $((13200+RUN)) "分层听众顶$RUN" lt   "lt$RUN"   null            # 在顶级 T
onboard $((13300+RUN)) "分层听众甲$RUN" la   "la$RUN"   null            # 在军团甲
onboard $((13400+RUN)) "分层听众会$RUN" ma   "ma$RUN"   null            # 在会议甲（三级）
onboard $((13500+RUN)) "分层听众集$RUN" mb   "mb$RUN"   null            # 在集结乙（三级）
onboard $((13600+RUN)) "分层路人$RUN"   lo   "lo$RUN"   null            # 在无关频道
for j in bsca bsta lt la ma mb lo owner; do sse $j; done; sleep 2
call owner POST /api/room "$(jq -n --arg r "$T" '{room:$r}')";  call bsta POST /api/room "$(jq -n --arg r "$T" '{room:$r}')"; call lt POST /api/room "$(jq -n --arg r "$T" '{room:$r}')"
call bsca POST /api/room "$(jq -n --arg r "$LA" '{room:$r}')";  call la POST /api/room "$(jq -n --arg r "$LA" '{room:$r}')"
call ma POST /api/room "$(jq -n --arg r "$MA" '{room:$r}')";    call mb POST /api/room "$(jq -n --arg r "$MB" '{room:$r}')"; call lo POST /api/room "$(jq -n --arg r "$O" '{room:$r}')"
sleep 1; OWN=$(cat "$W/owner.id" 2>/dev/null); [ -n "$OWN" ] || { call owner GET /api/state; OWN=$(printf '%s' "$BODY" | jq -r '.member.id'); }
SCA=$(cat "$W/bsca.id"); STA=$(cat "$W/bsta.id")
echo "  站长 / 顶级 CA / 听众顶在 T；军团甲 CA / 听众甲在 LA；听众会在 MA（三级）；听众集在 MB（三级）；路人在 O"

echo "===== B1 站长对 branch:T 喊话：整棵树（含三级）都听得到，无关频道听不到 ====="
talk owner "branch:$T"; chk "站长对顶级分层喊话" "$CODE" 200; sleep 1.5
chk "T 里的听众听到" "$(hears lt "$OWN")" true
chk "军团甲里的听众听到" "$(hears la "$OWN")" true
chk "三级（会议甲）里的听众听到" "$(hears ma "$OWN")" true
chk "另一支的三级（集结乙）里的听众听到" "$(hears mb "$OWN")" true
chk "军团甲的 CA（在 LA）听到" "$(hears bsca "$OWN")" true
chk "无关频道的路人听不到" "$(hears lo "$OWN")" false
talk owner ""; sleep 1.2
chk "站长停止喊话后，三级听众的槽位里没有他了" "$(hears ma "$OWN")" false

echo "===== B2 军团甲的 CA 对 branch:LA 喊话：只有军团甲这一支 ====="
talk bsca "branch:$LA"; chk "CA 对自己管辖的军团甲分层喊话" "$CODE" 200; sleep 1.5
chk "军团甲里的听众听到" "$(hears la "$SCA")" true
chk "三级（会议甲）里的听众听到" "$(hears ma "$SCA")" true
chk "顶级 T 里的听众听不到（不越界）" "$(hears lt "$SCA")" false
chk "另一支的三级（集结乙）听不到" "$(hears mb "$SCA")" false
chk "无关频道的路人听不到" "$(hears lo "$SCA")" false
talk bsca ""; sleep 1

echo "===== B3 军团甲的 CA 的权限边界 ====="
talk bsca "branch:$T";  chk "对上级（顶级 T）喊话被拒" "$CODE" 403
talk bsca "branch:$LB"; chk "对别的军团（军团乙）喊话被拒" "$CODE" 403
talk bsca "branch:$O";  chk "对无关频道喊话被拒" "$CODE" 403
talk bsca "branch:$MA"; chk "对自己管辖范围内的三级频道喊话" "$CODE" 200; sleep 1.5
chk "会议甲里的听众听到" "$(hears ma "$SCA")" true
chk "军团甲里的听众听不到（范围只是会议甲）" "$(hears la "$SCA")" false
talk bsca ""; sleep 1
talk lt "branch:$T"; chk "普通成员不能分层喊话" "$CODE" 403

echo "===== B4 顶级 CA 对任意子支喊话 ====="
talk bsta "branch:$T"; chk "顶级 CA 对自己管辖的 T 分层喊话" "$CODE" 200; sleep 1.5
chk "三级（会议甲）听到" "$(hears ma "$STA")" true
chk "三级（集结乙）听到" "$(hears mb "$STA")" true
chk "无关频道听不到" "$(hears lo "$STA")" false
talk bsta "branch:$LB"; chk "顶级 CA 对自己管辖范围内的军团乙喊话" "$CODE" 200; sleep 1.5
chk "集结乙里的听众听到" "$(hears mb "$STA")" true
chk "会议甲里的听众这时听不到" "$(hears ma "$STA")" false
talk bsta "branch:$O"; chk "顶级 CA 对范围外的无关频道喊话被拒" "$CODE" 403
talk bsta ""; sleep 1

echo "===== B5 喊话进行中换频道：路由随位置重算 ====="
talk owner "branch:$LA"; sleep 1.5
chk "集结乙里的听众一开始听不到军团甲的喊话" "$(hears mb "$OWN")" false
call mb POST /api/room "$(jq -n --arg r "$MA" '{room:$r}')"; sleep 1.5
chk "挪进会议甲后听到" "$(hears mb "$OWN")" true
call mb POST /api/room "$(jq -n --arg r "$MB" '{room:$r}')"; sleep 1.5
chk "挪回集结乙后又听不到" "$(hears mb "$OWN")" false
talk owner ""; sleep 1

echo "===== B6 删除军团甲：连带删三级，里面的人回接待频道，管辖它的 CA 降为成员 ====="
call owner POST /api/channels "$(jq -n --arg d "$LA" '{delete:$d}')"; chk "站长删除军团甲" "$CODE" 200; sleep 1.5
call owner GET /api/state
chk "军团甲没了" "$(printf '%s' "$BODY" | jq -r --arg id "$LA" '[.rooms[]|select(.id==$id)]|length')" 0
chk "它下面的三级（会议甲）也没了" "$(printf '%s' "$BODY" | jq -r --arg id "$MA" '[.rooms[]|select(.id==$id)]|length')" 0
chk "另一支（军团乙与集结乙）还在" "$(printf '%s' "$BODY" | jq -r --arg a "$LB" --arg b "$MB" '[.rooms[]|select(.id==$a or .id==$b)]|length')" 2
call ma GET /api/state; chk "原来在会议甲里的人被移到接待频道" "$(printf '%s' "$BODY" | jq -r '.voice.roomId // "无"')" "$(printf '%s' "$BODY" | jq -r '.guild.reception')"
call bsca GET /api/state; chk "管辖军团甲的 CA 被降为成员" "$(printf '%s' "$BODY" | jq -r '.member.role')" member

echo "===== 清理：删掉测试频道、移出测试成员 ====="
for r in "$T" "$O"; do call owner POST /api/channels "$(jq -n --arg d "$r" '{delete:$d}')"; done
for j in bsca bsta lt la ma mb lo; do bot DELETE "/api/v1/members/$(cat "$W/$j.id")" >/dev/null; done; echo "  已清理"
exit $FAIL
