#!/usr/bin/env bash
# 移动频道 API 层验收(默认两级):两级下移动成功、深度限制按整棵子树算、目标不能再挂子频道、
#   环 / 重名 / unchanged,以及移动前后数据都不带 path(保证 ROOM_LEVELS=2 时存储与上游一致)。
source "$(dirname "$0")/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
jqb() { printf '%s' "$BODY" | jq -r "$@"; }
code() { printf '%s' "$BODY" | jq -r '.code // empty' 2>/dev/null; }
state() { call owner GET /api/state; }
rid() { printf '%s' "$BODY" | jq -r --arg n "$1" '[.rooms[]|select(.name==$n)|.id][0]'; }
mkroom() { call owner POST /api/channels "$(jq -n --arg n "$1" --arg p "${2:-}" '{name:$n} + (if $p=="" then {} else {parent:$p} end)')"; }
move() { local r=$1 p=${2:-}; if [ -z "$p" ]; then call owner POST /api/room-move "$(jq -n --arg r "$r" '{room:$r,parent:null}')"; else call owner POST /api/room-move "$(jq -n --arg r "$r" --arg p "$p" '{room:$r,parent:$p}')"; fi; }

N=$((RANDOM % 900 + 100))
echo "===== 默认两级 ====="
state; chk "roomLevels=2" "$(jqb '.roomLevels')" 2; chk "初始没有任何 path 字段" "$(jqb '[.rooms[]|select(has("path"))]|length')" 0
mkroom "两级联盟A$N"; chk "建顶级A" "$CODE" 200; TOP_A=$(rid "两级联盟A$N")
mkroom "两级子A$N" "$TOP_A"; chk "建子频道A" "$CODE" 200; SUB_A=$(rid "两级子A$N")
mkroom "两级联盟B$N"; chk "建顶级B" "$CODE" 200; TOP_B=$(rid "两级联盟B$N")
mkroom "两级子B$N" "$TOP_B"; chk "建子频道B" "$CODE" 200; SUB_B=$(rid "两级子B$N")

echo "===== 成功移动 / 到顶层 / 不落 path ====="
move "$SUB_A" "$TOP_B"; chk "子频道换到另一个顶级下" "$CODE" 200
state
chk "parent 改为新顶级" "$(jqb --arg id "$SUB_A" '.rooms[]|select(.id==$id)|.parent')" "$TOP_B"
chk "移动后仍没有任何 path 字段" "$(jqb '[.rooms[]|select(has("path"))]|length')" 0
move "$SUB_A" ""; chk "子频道移到顶层" "$CODE" 200
state
chk "移到顶层后 parent 清空" "$(jqb --arg id "$SUB_A" '.rooms[]|select(.id==$id)|has("parent")')" false
chk "到顶层后仍没有 path 字段" "$(jqb '[.rooms[]|select(has("path"))]|length')" 0
move "$SUB_A" "$TOP_A"; chk "移回顶级A" "$CODE" 200

echo "===== 错误:深度按整棵子树 / 目标上限 / 环 / 重名 ====="
move "$TOP_A" "$TOP_B"; chk "带子频道的顶级移到另一个顶级下" "$CODE" 409; chk "错误码(深度)" "$(code)" err.moveDepth
move "$SUB_A" "$SUB_B"; chk "移到二级频道下" "$CODE" 400; chk "错误码(上级)" "$(code)" err.parentRoom
move "$TOP_A" "$TOP_A"; chk "移到自己" "$CODE" 400; chk "错误码(环)" "$(code)" err.moveCycle
mkroom "两级子A$N" "$TOP_B"; chk "在新顶级下建同名子频道" "$CODE" 200
move "$SUB_A" "$TOP_B"; chk "移到已有同名频道的上级下" "$CODE" 409; chk "错误码(重名)" "$(code)" err.roomDuplicate

echo "===== 没变化:unchanged 且不新增日志 ====="
state; LOGS_BEFORE=$(jqb '.logs|length')
move "$SUB_A" "$TOP_A"; chk "目标就是当前上级" "$CODE" 200; chk "返回 unchanged" "$(jqb '.unchanged')" true
state; chk "日志条数不变" "$(jqb '.logs|length')" "$LOGS_BEFORE"
chk "全程没有写入 path 字段" "$(jqb '[.rooms[]|select(has("path"))]|length')" 0
chk "有 log.moveRoom 日志" "$(jqb '[.logs[]|select(.actionCode=="log.moveRoom")]|length > 0')" true

echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
