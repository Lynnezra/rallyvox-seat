#!/usr/bin/env bash
# ROOM_LEVELS / ROOM_MAX 关闭(默认)时的验收:ROOM_LEVELS=2、ROOM_MAX=40,行为与上游一致。
#   覆盖:meta/state 的 roomLevels=2;二级下再建三级 → 400 err.parentRoom;CA scope=二级 → 400 err.caScope、CA2 scope=顶级 → 400 err.ca2Scope;
#   名称唯一性放宽(不依赖开关):不同上级下同名成功、同一上级下重名 → 409、顶级重名 → 409;ROOM_MAX=40 到顶后第 41 个 → 409 err.roomLimit。
source "$(dirname "$0")/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
jqb() { printf '%s' "$BODY" | jq -r "$@"; }
code() { printf '%s' "$BODY" | jq -r '.code // empty' 2>/dev/null; }
N=$((RANDOM % 900 + 100))
# mkroom 名字 [上级id] → 建频道,只设置 CODE/BODY(不输出)
mkroom() {
  local name=$1 parent=${2:-}
  call owner POST /api/channels "$(jq -n --arg n "$name" --arg p "$parent" '{name:$n} + (if $p=="" then {} else {parent:$p} end)')"
}
# rid 名字 → 从最近一次 /api/state 的 BODY 里取频道 id(取第一个)
rid() { printf '%s' "$BODY" | jq -r --arg n "$1" '[.rooms[]|select(.name==$n)|.id][0]'; }
count() { call owner GET /api/state; printf '%s' "$BODY" | jq -r '.rooms|length'; }

echo "===== 默认开关:roomLevels=2 ====="
bot GET /api/v1/meta; chk "GET /api/v1/meta" "$CODE" 200; chk "meta.roomLevels" "$(jqb '.roomLevels')" 2
call owner GET /api/state; chk "state.roomLevels" "$(jqb '.roomLevels')" 2

echo "===== 最多两级:二级下不能再建 ====="
mkroom "顶级$N"; chk "建顶级" "$CODE" 200; TOP=$(rid "顶级$N")
mkroom "二级$N" "$TOP"; chk "建二级" "$CODE" 200; L2=$(rid "二级$N")
mkroom "三级$N" "$L2"; chk "二级下再建三级" "$CODE" 400; chk "错误码" "$(code)" err.parentRoom

echo "===== CA / CA2 作用范围:默认只认两级 ====="
bot POST /api/v1/members/sync "$(jq -n --arg e "$((40000+N))" --arg n "范围成员$N" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"TST",main:true}]}')"
chk "同步成员" "$CODE" 201
MID=$(jqb '.member.id')
call owner POST /api/role "$(jq -n --arg m "$MID" --arg s "$L2" '{member:$m,role:"ca",scope:$s}')"
chk "CA scope=二级" "$CODE" 400; chk "错误码" "$(code)" err.caScope
call owner POST /api/role "$(jq -n --arg m "$MID" --arg s "$TOP" '{member:$m,role:"ca2",scope:$s}')"
chk "CA2 scope=顶级" "$CODE" 400; chk "错误码" "$(code)" err.ca2Scope

echo "===== 名称唯一性放宽(不依赖开关) ====="
mkroom "父一$N"; chk "建顶级 父一" "$CODE" 200; P1=$(rid "父一$N")
mkroom "父二$N"; chk "建顶级 父二" "$CODE" 200; P2=$(rid "父二$N")
mkroom "会议室$N" "$P1"; chk "父一下建「会议室」" "$CODE" 200
mkroom "会议室$N" "$P2"; chk "父二下建同名「会议室」(不同上级允许)" "$CODE" 200
mkroom "会议室$N" "$P1"; chk "父一下再建同名「会议室」" "$CODE" 409; chk "错误码" "$(code)" err.roomLimit
mkroom "父一$N"; chk "再建同名顶级「父一」" "$CODE" 409; chk "错误码" "$(code)" err.roomLimit

echo "===== ROOM_MAX 默认 40 ====="
NOW=$(count); echo "  当前频道数 $NOW(含初始 5 个)"
NEED=$((40 - NOW))
if [ "$NEED" -gt 0 ]; then
  for i in $(seq 1 "$NEED"); do mkroom "满$N-$i"; [ "$CODE" = 200 ] || { bad "灌到 40 个时第 $i 个失败 HTTP $CODE"; break; }; done
fi
chk "灌满后频道数" "$(count)" 40
mkroom "第41个$N"; chk "第 41 个" "$CODE" 409; chk "错误码" "$(code)" err.roomLimit

echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
