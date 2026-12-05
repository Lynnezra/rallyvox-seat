#!/usr/bin/env bash
# dev-run-env: ROOM_LEVELS=3 ROOM_MAX=60
# ROOM_LEVELS=3 的验收:三级频道(顶级 → 二级 → 三级)、CA 管 scope 及全部下级、CA2 三级 scope、连带删除 / 隐藏 / 移人、
#   接待频道在三级时的限制、按频道发作战通知连带三级、名称唯一性放宽、ROOM_MAX=60。语音纯函数(canHear / canShoutTo)另由 room-levels-model.sh 覆盖。
source "$(dirname "$0")/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
jqb() { printf '%s' "$BODY" | jq -r "$@"; }
code() { printf '%s' "$BODY" | jq -r '.code // empty' 2>/dev/null; }
N=$((RANDOM % 900 + 100)); PW="RL-Pass-$N-A!"
SSE_PIDS=""; sse() { ( curl -s -N -m 180 -b "$W/$1.jar" -H "Origin: $B" "$B/events" >/dev/null 2>&1 ) & SSE_PIDS="$SSE_PIDS $!"; }
trap 'kill $SSE_PIDS 2>/dev/null' EXIT
# mkroomAs jar 名字 [上级id] → 建频道,只设置 CODE/BODY(不输出)
mkroomAs() {
  local jar=$1 name=$2 parent=${3:-}
  call "$jar" POST /api/channels "$(jq -n --arg n "$name" --arg p "$parent" '{name:$n} + (if $p=="" then {} else {parent:$p} end)')"
}
mkroom() { mkroomAs owner "$1" "$2"; }
# rid 名字 → 从最近一次 /api/state 的 BODY 里取频道 id(取第一个)
rid() { printf '%s' "$BODY" | jq -r --arg n "$1" '[.rooms[]|select(.name==$n)|.id][0]'; }
state() { call owner GET /api/state; }
count() { state; printf '%s' "$BODY" | jq -r '.rooms|length'; }
# mk 外部ID 名字 用户名 → 同步成员 + 设密码,输出成员 id(用 $() 捕获,内部 CODE 不对外)
mk() {
  bot POST /api/v1/members/sync "$(jq -n --arg e "$1" --arg n "$2" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"TST",main:true}]}')"
  local id; id=$(jqb '.member.id')
  bot POST /api/v1/members/password "$(jq -n --arg m "$id" --arg u "$3" --arg p "$PW" '{memberId:$m,username:$u,password:$p}')" >/dev/null
  printf '%s' "$id"
}
# login jar → 用 jar$N 的用户名登录(用户名约定 = jar 名 + N)
login() { call "$1" POST /api/login "$(jq -n --arg u "$1$N" --arg p "$PW" '{username:$u,password:$p}')"; }
# guildset JSON_EXTRA → 带上资料字段(避免 err.guildName)的 /api/guild
guildset() {
  state
  local n i a g
  n=$(jqb '.guild.name'); i=$(jqb '.guild.intro'); a=$(jqb '.guild.accent'); g=$(jqb '.guild.guestsReceptionOnly')
  call owner POST /api/guild "$(jq -n --arg n "$n" --arg i "$i" --arg a "$a" --argjson g "$g" --argjson x "$1" '{name:$n,intro:$i,accent:$a,guestsReceptionOnly:$g} * $x')"
}

echo "===== 开关:roomLevels=3 ====="
bot GET /api/v1/meta; chk "GET /api/v1/meta" "$CODE" 200; chk "meta.roomLevels" "$(jqb '.roomLevels')" 3
state; chk "state.roomLevels" "$(jqb '.roomLevels')" 3; REC=$(jqb '.guild.reception')

echo "===== 三级链:顶级 → 二级 → 三级,三级之下不能再建 ====="
mkroom "联盟$N"; chk "建顶级" "$CODE" 200; TOP=$(rid "联盟$N")
mkroom "军团$N" "$TOP"; chk "建二级" "$CODE" 200; L2=$(rid "军团$N")
mkroom "会议室$N" "$L2"; chk "建三级" "$CODE" 200; L3=$(rid "会议室$N")
state
chk "三级有 path=[顶级,二级]" "$(jqb --arg id "$L3" '.rooms[]|select(.id==$id)|.path|join(",")')" "$TOP,$L2"
chk "三级的 parent=二级" "$(jqb --arg id "$L3" '.rooms[]|select(.id==$id)|.parent')" "$L2"
chk "二级没有 path 字段" "$(jqb --arg id "$L2" '.rooms[]|select(.id==$id)|has("path")')" false
chk "顶级没有 path 字段" "$(jqb --arg id "$TOP" '.rooms[]|select(.id==$id)|has("path")')" false
mkroom "四级$N" "$L3"; chk "三级之下再建" "$CODE" 400; chk "错误码" "$(code)" err.parentRoom

echo "===== CA / CA2 作用范围 ====="
E1=$((50000+N)); E2=$((50100+N)); E3=$((50200+N))
M1=$(mk "$E1" "军团管理$N" "rla$N"); M2=$(mk "$E2" "三级管理$N" "rlb$N")
call owner POST /api/role "$(jq -n --arg m "$M1" --arg s "$L2" '{member:$m,role:"ca",scope:$s}')"; chk "CA scope=二级" "$CODE" 200
call owner POST /api/role "$(jq -n --arg m "$M1" --arg s "$L3" '{member:$m,role:"ca",scope:$s}')"; chk "CA scope=三级" "$CODE" 400; chk "错误码" "$(code)" err.caScope
call owner POST /api/role "$(jq -n --arg m "$M2" --arg s "$L3" '{member:$m,role:"ca2",scope:$s}')"; chk "CA2 scope=三级" "$CODE" 200
login rla; chk "CA 登录" "$CODE" 200
call rla POST /api/room-settings "$(jq -n --arg r "$L3" --arg n "会议室改$N" '{room:$r,name:$n}')"; chk "CA 改三级频道设置" "$CODE" 200
mkroomAs rla "集结$N" "$L2"; chk "CA 在二级下建三级" "$CODE" 200; L3B=$(rid "集结$N")
call rla POST /api/room-settings "$(jq -n --arg r "$TOP" --arg n "联盟改$N" '{room:$r,name:$n}')"; chk "CA 不能改顶级设置" "$CODE" 403; chk "错误码" "$(code)" err.manageRoom
bot POST /api/v1/members/sync "$(jq -n --arg e "$E3" --arg n "Bot范围$N" --arg s "$L2" '{provider:"eve",externalId:$e,name:$n,role:"ca",scope:$s}')"; chk "Bot 同步 CA scope=二级" "$CODE" 201
bot POST /api/v1/members/sync "$(jq -n --arg e "$E3" --arg n "Bot范围$N" --arg s "$L3" '{provider:"eve",externalId:$e,name:$n,role:"ca",scope:$s}')"; chk "Bot 同步 CA scope=三级" "$CODE" 400; chk "错误码" "$(code)" err.caScope

echo "===== 删除二级 → 连带删三级、移人、scoped 角色降级 ====="
M3=$(mk "$E3" "被删成员$N" "rlc$N")
login rlc; chk "成员登录" "$CODE" 200
sse rlc; sleep 1.2
call rlc POST /api/room "$(jq -n --arg r "$L3" '{room:$r}')"; chk "成员进三级" "$CODE" 200
call owner POST /api/channels "$(jq -n --arg id "$L2" '{delete:$id}')"; chk "删除二级" "$CODE" 200
state
chk "二级已删" "$(jqb --arg id "$L2" '[.rooms[]|select(.id==$id)]|length')" 0
chk "三级一并删除" "$(jqb --arg id "$L3" '[.rooms[]|select(.id==$id)]|length')" 0
chk "三级成员被移回接待频道" "$(jqb --arg m "$M3" '.members[]|select(.id==$m)|.room')" "$(jqb '.guild.reception')"
chk "挂在被删三级上的 CA2 降级为成员" "$(jqb --arg m "$M2" '.members[]|select(.id==$m)|.role')" member
chk "降级后 scope 清空" "$(jqb --arg m "$M2" '.members[]|select(.id==$m)|.scope')" null

echo "===== 隐藏连带:顶级隐藏 → 二级三级不可见、三级成员被移回接待 ====="
mkroom "联盟二$N"; chk "建顶级二" "$CODE" 200; TOP2=$(rid "联盟二$N")
mkroom "军团二$N" "$TOP2"; chk "建二级二" "$CODE" 200; L2_2=$(rid "军团二$N")
mkroom "会议室二$N" "$L2_2"; chk "建三级二" "$CODE" 200; L3_2=$(rid "会议室二$N")
M4=$(mk "$((50300+N))" "隐藏成员$N" "rld$N")
login rld; chk "成员登录" "$CODE" 200
sse rld; sleep 1.2
call rld POST /api/room "$(jq -n --arg r "$L3_2" '{room:$r}')"; chk "成员进三级二" "$CODE" 200
call owner POST /api/room-settings "$(jq -n --arg r "$TOP2" '{room:$r,minRole:"owner",hidden:true}')"; chk "顶级设进入权限并隐藏" "$CODE" 200
call rld GET /api/state
chk "无权者 state 里没有顶级二" "$(jqb --arg id "$TOP2" '[.rooms[]|select(.id==$id)]|length')" 0
chk "无权者 state 里没有二级二" "$(jqb --arg id "$L2_2" '[.rooms[]|select(.id==$id)]|length')" 0
chk "无权者 state 里没有三级二" "$(jqb --arg id "$L3_2" '[.rooms[]|select(.id==$id)]|length')" 0
state
chk "三级二里的成员被移回接待" "$(jqb --arg m "$M4" '.members[]|select(.id==$m)|.room')" "$(jqb '.guild.reception')"

echo "===== 接待频道放在三级:其上级不能隐藏/设限制;隐藏频道之下的三级不能当接待/挂机 ====="
call owner POST /api/room-settings "$(jq -n --arg r "$TOP2" '{room:$r,minRole:null,hidden:false}')"; chk "取消顶级二隐藏" "$CODE" 200
guildset '{"reception":"'"$L3_2"'"}'; chk "接待设成三级二" "$CODE" 200
call owner POST /api/room-settings "$(jq -n --arg r "$TOP2" '{room:$r,minRole:"owner",hidden:true}')"; chk "接待的顶级不能隐藏" "$CODE" 400; chk "错误码" "$(code)" err.hiddenNeedRole
call owner POST /api/room-settings "$(jq -n --arg r "$L2_2" '{room:$r,minRole:"owner",hidden:true}')"; chk "接待的二级不能隐藏" "$CODE" 400; chk "错误码" "$(code)" err.hiddenNeedRole
bot POST "/api/v1/rooms/$TOP2/access" '{"minRole":"owner"}'; chk "Bot 给接待的顶级设限制" "$CODE" 400; chk "错误码" "$(code)" err.reception
bot POST "/api/v1/rooms/$L2_2/access" '{"minRole":"owner"}'; chk "Bot 给接待的二级设限制" "$CODE" 400; chk "错误码" "$(code)" err.reception
guildset '{"reception":"'"$REC"'"}'; chk "接待改回原接待频道" "$CODE" 200
mkroom "隐藏顶级$N"; chk "建隐藏顶级" "$CODE" 200; TOP3=$(rid "隐藏顶级$N")
call owner POST /api/room-settings "$(jq -n --arg r "$TOP3" '{room:$r,minRole:"owner",hidden:true}')"; chk "把该顶级隐藏" "$CODE" 200
mkroom "隐藏军团$N" "$TOP3"; chk "隐藏顶级下建二级" "$CODE" 200; L2_3=$(rid "隐藏军团$N")
mkroom "隐藏会议室$N" "$L2_3"; chk "隐藏顶级下建三级" "$CODE" 200; L3_3=$(rid "隐藏会议室$N")
guildset '{"reception":"'"$L3_3"'"}'; chk "隐藏频道之下的三级当接待" "$CODE" 400; chk "错误码" "$(code)" err.reception
guildset '{"afkRoomId":"'"$L3_3"'"}'; chk "隐藏频道之下的三级当挂机" "$CODE" 400; chk "错误码" "$(code)" err.afkRoom

echo "===== 按频道发作战通知:连带三级里的在线成员 ====="
M5=$(mk "$((50400+N))" "通知成员$N" "rle$N")
login rle; chk "成员登录" "$CODE" 200
sse rle; sleep 1.2
call rle POST /api/room "$(jq -n --arg r "$L3_2" '{room:$r}')"; chk "成员进三级二" "$CODE" 200
call owner POST /api/alert "$(jq -n --arg t "按军团通知$N" --arg r "$L2_2" '{title:$t,room:$r,scope:{type:"rooms",rooms:[$r]}}')"; chk "按二级频道发通知" "$CODE" 200
AID=$(jqb '.alert')
state; chk "通知目标包含三级里的成员" "$(jqb --arg a "$AID" --arg m "$M5" '.alerts[]|select(.id==$a)|.targets|index($m) != null')" true

echo "===== 名称唯一性放宽(三级模式) ====="
mkroom "军团三$N" "$TOP2"; chk "顶级二下建第二个军团" "$CODE" 200; L2_B=$(rid "军团三$N")
mkroom "会议室$N" "$L2_2"; chk "军团二下建「会议室」" "$CODE" 200
mkroom "会议室$N" "$L2_B"; chk "军团三下建同名「会议室」(不同二级允许)" "$CODE" 200
mkroom "集结$N" "$L2_2"; chk "军团二下建「集结」" "$CODE" 200
mkroom "会议室$N" "$L2_2"; chk "同一军团二下重名「会议室」" "$CODE" 409; chk "错误码" "$(code)" err.roomLimit
state; REN=$(rid "会议室$N")
call owner POST /api/room-settings "$(jq -n --arg r "$REN" --arg n "集结$N" '{room:$r,name:$n}')"; chk "改名到同一上级下已有的名字" "$CODE" 409; chk "错误码" "$(code)" err.roomDuplicate

echo "===== ROOM_MAX=60 ====="
NOW=$(count); echo "  当前频道数 $NOW"
NEED=$((60 - NOW))
if [ "$NEED" -gt 0 ]; then
  for i in $(seq 1 "$NEED"); do mkroom "满$N-$i"; [ "$CODE" = 200 ] || { bad "灌到 60 个时第 $i 个失败 HTTP $CODE"; break; }; done
fi
chk "灌满后频道数" "$(count)" 60
mkroom "第61个$N"; chk "第 61 个" "$CODE" 409; chk "错误码" "$(code)" err.roomLimit

echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
