#!/usr/bin/env bash
# dev-run-env: ROOM_LEVELS=3 ROOM_MAX=60
# 移动频道 API 层验收(三级):成功移动 / 整棵子树重算 path / 到顶层 / 深度 / 环 / 重名 / 上级 / 权限 / 隐藏 404 /
#   接待频道 / 管辖冲突 / 移回接待 / unchanged 不写日志 / log.moveRoom / 两个观看者的频道列表一致。
source "$(dirname "$0")/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
jqb() { printf '%s' "$BODY" | jq -r "$@"; }
code() { printf '%s' "$BODY" | jq -r '.code // empty' 2>/dev/null; }
state() { call owner GET /api/state; }
rid() { printf '%s' "$BODY" | jq -r --arg n "$1" '[.rooms[]|select(.name==$n)|.id][0]'; }
mkroomAs() {
  local jar=$1 name=$2 parent=${3:-}
  call "$jar" POST /api/channels "$(jq -n --arg n "$name" --arg p "$parent" '{name:$n} + (if $p=="" then {} else {parent:$p} end)')"
}
mkroom() { mkroomAs owner "$1" "$2"; }
# mk 外部ID 名字 用户名 → 同步成员 + 设密码,输出成员 id
mk() {
  bot POST /api/v1/members/sync "$(jq -n --arg e "$1" --arg n "$2" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"TST",main:true}]}')"
  local id; id=$(jqb '.member.id')
  bot POST /api/v1/members/password "$(jq -n --arg m "$id" --arg u "$3" --arg p "$PW" '{memberId:$m,username:$u,password:$p}')" >/dev/null
  printf '%s' "$id"
}
login() { call "$1" POST /api/login "$(jq -n --arg u "$1$N" --arg p "$PW" '{username:$u,password:$p}')"; }
setrole() { local id=$1 role=$2 scope=${3:-}; call owner POST /api/role "$(jq -n --arg m "$id" --arg r "$role" --arg s "$scope" '{member:$m,role:$r} + (if $s=="" then {} else {scope:$s} end)')"; }
guildset() {
  state
  local n i a g
  n=$(jqb '.guild.name'); i=$(jqb '.guild.intro'); a=$(jqb '.guild.accent'); g=$(jqb '.guild.guestsReceptionOnly')
  call owner POST /api/guild "$(jq -n --arg n "$n" --arg i "$i" --arg a "$a" --argjson g "$g" --argjson x "$1" '{name:$n,intro:$i,accent:$a,guestsReceptionOnly:$g} * $x')"
}
moveAs() { local jar=$1 r=$2 p=${3:-}; if [ -z "$p" ]; then call "$jar" POST /api/room-move "$(jq -n --arg r "$r" '{room:$r,parent:null}')"; else call "$jar" POST /api/room-move "$(jq -n --arg r "$r" --arg p "$p" '{room:$r,parent:$p}')"; fi; }
move() { moveAs owner "$@"; }
view() { call "$1" GET /api/state; printf '%s' "$BODY" > "$W/view-$1.json"; }

N=$((RANDOM % 900 + 100)); PW="Move-Pass-$N-A!"
SSE_PIDS=""; sse() { ( curl -s -N -m 180 -b "$W/$1.jar" -H "Origin: $B" "$B/events" >/dev/null 2>&1 ) & SSE_PIDS="$SSE_PIDS $!"; }
trap 'kill $SSE_PIDS 2>/dev/null' EXIT

echo "===== 开关与准备 ====="
state; chk "roomLevels=3" "$(jqb '.roomLevels')" 3; REC=$(jqb '.guild.reception')
mkroom "联盟A$N"; chk "建联盟A" "$CODE" 200; TOP_A=$(rid "联盟A$N")
mkroom "联盟B$N"; chk "建联盟B" "$CODE" 200; TOP_B=$(rid "联盟B$N")
mkroom "联盟C$N"; chk "建联盟C" "$CODE" 200; TOP_C=$(rid "联盟C$N")
mkroom "联盟D$N"; chk "建联盟D" "$CODE" 200; TOP_D=$(rid "联盟D$N")
mkroom "军团A$N" "$TOP_A"; chk "建军团A" "$CODE" 200; L2_A=$(rid "军团A$N")
mkroom "会议室A$N" "$L2_A"; chk "建会议室A" "$CODE" 200; L3_A=$(rid "会议室A$N")
mkroom "军团B$N" "$TOP_B"; chk "建军团B" "$CODE" 200; L2_B=$(rid "军团B$N")
mkroom "会议室B$N" "$L2_B"; chk "建会议室B" "$CODE" 200; L3_B=$(rid "会议室B$N")
mkroom "军团D$N" "$TOP_D"; chk "建军团D" "$CODE" 200; L2_D=$(rid "军团D$N")
mkroom "会议室D$N" "$L2_D"; chk "建会议室D" "$CODE" 200; L3_D=$(rid "会议室D$N")
call owner POST /api/channels "$(jq -n --arg n "密室$N" '{name:$n,minRole:"owner",hidden:true}')"; chk "建隐藏顶级" "$CODE" 200; HID_TOP=$(rid "密室$N")

echo "===== 成功:二级换另一个顶级,整棵子树 path 重算 ====="
move "$L2_A" "$TOP_B"; chk "二级移到另一个顶级下" "$CODE" 200
state
chk "二级 parent 改为新顶级" "$(jqb --arg id "$L2_A" '.rooms[]|select(.id==$id)|.parent')" "$TOP_B"
chk "三级 parent 不变" "$(jqb --arg id "$L3_A" '.rooms[]|select(.id==$id)|.parent')" "$L2_A"
chk "三级 path 按新顶级重算" "$(jqb --arg id "$L3_A" '.rooms[]|select(.path!=null)|select(.id==$id)|.path|join(",")')" "$TOP_B,$L2_A"
chk "二级不写 path" "$(jqb --arg id "$L2_A" '.rooms[]|select(.id==$id)|has("path")')" false
chk "所有 path 都只属于第三级(path 长度 2)" "$(jqb '[.rooms[]|select(has("path"))|select((.path|length)!=2)]|length')" 0

echo "===== 成功:移到顶层 / 再移回去 ====="
move "$L2_A" ""; chk "二级移到顶层" "$CODE" 200
state
chk "移到顶层后 parent 清空" "$(jqb --arg id "$L2_A" '.rooms[]|select(.id==$id)|has("parent")')" false
chk "子树里的三级变为二级且 path 删除" "$(jqb --arg id "$L3_A" '.rooms[]|select(.id==$id)|has("path")')" false
chk "三级 parent 仍是原二级" "$(jqb --arg id "$L3_A" '.rooms[]|select(.id==$id)|.parent')" "$L2_A"
move "$L2_A" "$TOP_A"; chk "移回原顶级" "$CODE" 200
state
chk "三级的 path 再次写回" "$(jqb --arg id "$L3_A" '.rooms[]|select(.id==$id)|.path|join(",")')" "$TOP_A,$L2_A"

echo "===== 错误:深度(整棵子树) / 环 / 重名 / 上级 ====="
move "$L2_D" "$L2_B"; chk "带下级的二级移到另一个二级下" "$CODE" 409; chk "错误码(深度)" "$(code)" err.moveDepth
move "$TOP_D" "$TOP_B"; chk "带两级下级的顶级移到另一个顶级下" "$CODE" 409; chk "错误码(深度)" "$(code)" err.moveDepth
move "$L2_D" "$L2_D"; chk "移到自己" "$CODE" 400; chk "错误码(环)" "$(code)" err.moveCycle
move "$TOP_D" "$L2_D"; chk "移到自己的下级" "$CODE" 400; chk "错误码(环)" "$(code)" err.moveCycle
mkroomAs owner "军团A$N" "$TOP_B"; chk "在新顶级下建同名频道" "$CODE" 200
move "$L2_A" "$TOP_B"; chk "移到已有同名频道的上级下" "$CODE" 409; chk "错误码(重名)" "$(code)" err.roomDuplicate
move "$L3_A" "$L3_D"; chk "移到第三级(不能再挂子频道)" "$CODE" 400; chk "错误码(上级)" "$(code)" err.parentRoom

echo "===== 权限:OW / VP / MA / CA / CA2 / 会员 ====="
M_CA=$(mk "$((60000+N))" "移动CA$N" "rmca$N"); login rmca; chk "CA 登录" "$CODE" 200; setrole "$M_CA" ca "$TOP_A"; chk "设 CA scope=联盟A" "$CODE" 200
moveAs rmca "$L3_A" "$TOP_A"; chk "CA 在 scope 内移动" "$CODE" 200
moveAs rmca "$L3_A" "$L2_A"; chk "CA 再移回" "$CODE" 200
moveAs rmca "$TOP_A" "$TOP_B"; chk "CA 不能移动 scope 本身" "$CODE" 403; chk "错误码" "$(code)" err.moveForbidden
moveAs rmca "$TOP_A" ""; chk "CA 不能移到顶层" "$CODE" 403; chk "错误码" "$(code)" err.moveForbidden
moveAs rmca "$L2_A" "$TOP_C"; chk "CA 不能移到 scope 外" "$CODE" 403; chk "错误码" "$(code)" err.moveForbidden
M_CA2=$(mk "$((60100+N))" "移动CA2$N" "rmcb$N"); login rmcb; chk "CA2 登录" "$CODE" 200; setrole "$M_CA2" ca2 "$L2_A"; chk "设 CA2 scope=军团A" "$CODE" 200
moveAs rmcb "$L3_A" "$TOP_C"; chk "CA2 不能移动频道" "$CODE" 403; chk "错误码" "$(code)" err.moveForbidden
M_MEM=$(mk "$((60200+N))" "移动会员$N" "rmcm$N"); login rmcm; chk "会员登录" "$CODE" 200
moveAs rmcm "$L3_A" "$TOP_C"; chk "会员不能移动频道" "$CODE" 403; chk "错误码" "$(code)" err.moveForbidden
M_VP=$(mk "$((60300+N))" "移动VP$N" "rmcv$N"); login rmcv; chk "VP 登录" "$CODE" 200; setrole "$M_VP" vp; chk "提为 VP" "$CODE" 200
mkroom "联盟E$N"; chk "建联盟E" "$CODE" 200; TOP_E=$(rid "联盟E$N")
call rmcv POST /api/room-move "$(jq -n --arg r "$TOP_E" --arg p "$TOP_B" '{room:$r,parent:$p}')"; chk "VP 可移动" "$CODE" 200
M_MA=$(mk "$((60400+N))" "移动MA$N" "rmcma$N"); login rmcma; chk "MA 登录" "$CODE" 200; setrole "$M_MA" ma; chk "提为 MA" "$CODE" 200
call rmcma POST /api/room-move "$(jq -n --arg r "$TOP_E" '{room:$r,parent:null}')"; chk "MA 可移到顶层" "$CODE" 200

echo "===== 错误:看不见的隐藏频道 404 ====="
call rmcma POST /api/room-move "$(jq -n --arg r "$HID_TOP" --arg p "$TOP_B" '{room:$r,parent:$p}')"
chk "MA 移动看不见的隐藏频道" "$CODE" 404; chk "错误码(源)" "$(code)" err.roomMissing
call rmcma POST /api/room-move "$(jq -n --arg r "$L2_A" --arg p "$HID_TOP" '{room:$r,parent:$p}')"
chk "MA 移到看不见的隐藏上级" "$CODE" 404; chk "错误码(目标)" "$(code)" err.roomMissing

echo "===== 错误:接待频道子树移到隐藏上级下 ====="
guildset '{"reception":"'"$L3_A"'"}'; chk "接待设为三级" "$CODE" 200
state; chk "接待已是三级" "$(jqb '.guild.reception')" "$L3_A"
move "$L2_A" "$HID_TOP"; chk "接待频道子树移到隐藏上级下" "$CODE" 400; chk "错误码" "$(code)" err.reception
guildset '{"reception":"'"$REC"'"}'; chk "接待改回原频道" "$CODE" 200

echo "===== 移动后无权留下的人被移回接待频道 ====="
M_EVICT=$(mk "$((60500+N))" "被移成员$N" "rmev$N"); login rmev; chk "成员登录" "$CODE" 200
sse rmev; sleep 1.2
call rmev POST /api/room "$(jq -n --arg r "$L3_A" '{room:$r}')"; chk "成员进三级" "$CODE" 200
move "$L2_A" "$HID_TOP"; chk "整棵子树移到隐藏上级下" "$CODE" 200
state
chk "无权留下的成员被移回接待频道" "$(jqb --arg m "$M_EVICT" '.members[]|select(.id==$m)|.room')" "$REC"
move "$L2_A" "$TOP_A"; chk "子树移回原顶级" "$CODE" 200

echo "===== 错误:CA / CA2 的 scope 冲突 ====="
mkroom "军团CA$N" "$TOP_A"; chk "建 CA scope 叶子" "$CODE" 200; SCOPE_CA=$(rid "军团CA$N")
M_SCOPE_CA=$(mk "$((60600+N))" "范围CA$N" "rmsca$N"); login rmsca; chk "范围 CA 登录" "$CODE" 200; setrole "$M_SCOPE_CA" ca "$SCOPE_CA"; chk "设 CA scope=叶子二级" "$CODE" 200
move "$SCOPE_CA" "$L2_B"; chk "CA 的 scope 被移到太深" "$CODE" 409; chk "错误码" "$(code)" err.moveScope
mkroom "军团CA2$N" "$TOP_A"; chk "建 CA2 scope 叶子" "$CODE" 200; SCOPE_CA2=$(rid "军团CA2$N")
M_SCOPE_CA2=$(mk "$((60700+N))" "范围CA2$N" "rmsca2$N"); login rmsca2; chk "范围 CA2 登录" "$CODE" 200; setrole "$M_SCOPE_CA2" ca2 "$SCOPE_CA2"; chk "设 CA2 scope=叶子二级" "$CODE" 200
move "$SCOPE_CA2" ""; chk "CA2 的 scope 被移到顶层" "$CODE" 409; chk "错误码" "$(code)" err.moveScope

echo "===== 没变化:unchanged 且不新增日志 ====="
state; LOGS_BEFORE=$(jqb '.logs|length')
move "$L2_A" "$TOP_A"; chk "目标就是当前上级" "$CODE" 200; chk "返回 unchanged" "$(jqb '.unchanged')" true
state; chk "日志条数不变" "$(jqb '.logs|length')" "$LOGS_BEFORE"

echo "===== 管理日志 / 共享列表不变量 ====="
state
chk "有 log.moveRoom 日志" "$(jqb '[.logs[]|select(.actionCode=="log.moveRoom")]|length > 0')" true
chk "日志带被移频道名" "$(jqb '[.logs[]|select(.actionCode=="log.moveRoom")][-1].targetName|length > 0')" true
chk "日志细节是「从…到…」" "$(jqb '[.logs[]|select(.actionCode=="log.moveRoom")][-1].detail|contains("从") and contains("到")')" true
view rmcm; view rmev
jq -S '.rooms|sort_by(.id)' "$W/view-rmcm.json" > "$W/rooms-a.json"
jq -S '.rooms|sort_by(.id)' "$W/view-rmev.json" > "$W/rooms-b.json"
if cmp -s "$W/rooms-a.json" "$W/rooms-b.json"; then ok "两个不同观看者的频道列表完全一致"; else bad "两个不同观看者的频道列表不一致"; fi

kill $SSE_PIDS 2>/dev/null; wait 2>/dev/null
echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
