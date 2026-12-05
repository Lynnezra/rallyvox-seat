#!/usr/bin/env bash
# 移动频道第二步(同级排序) API 层验收(默认两级):同级插到兄弟前 / 排到最后、跨上级带 before、
#   不带 before 排最后、已在位置 unchanged 且不写日志、before 非兄弟 / 自己 / 不存在 → err.moveBefore、
#   调序之后新建频道排在同级最后,以及全程不产生 path(默认两级存储仍与上游一致)。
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
kids() { printf '%s' "$BODY" | jq -r --arg p "$1" '[.rooms[]|select((.parent // "")==$p)]|sort_by(.order // .num // 0)|.[].id'; }
moveNoBefore() { local r=$1 p=${2:-}; call owner POST /api/room-move "$(jq -n --arg r "$r" --arg p "$p" '{room:$r,parent:(if $p=="" then null else $p end)}')"; }
moveBefore() { local r=$1 p=$2 b=$3; call owner POST /api/room-move "$(jq -n --arg r "$r" --arg p "$p" --arg b "$b" '{room:$r,parent:(if $p=="" then null else $p end),before:$b}')"; }
moveEnd() { local r=$1 p=${2:-}; call owner POST /api/room-move "$(jq -n --arg r "$r" --arg p "$p" '{room:$r,parent:(if $p=="" then null else $p end),before:null}')"; }

N=$((RANDOM % 900 + 100))
echo "===== 默认两级 / 准备 ====="
state; chk "roomLevels=2" "$(jqb '.roomLevels')" 2
chk "初始频道没有 order 字段" "$(jqb '[.rooms[]|select(has("order"))]|length')" 0
mkroom "两级排序联盟A$N"; chk "建联盟A" "$CODE" 200; TOP_A=$(rid "两级排序联盟A$N")
mkroom "两级排序联盟B$N"; chk "建联盟B" "$CODE" 200; TOP_B=$(rid "两级排序联盟B$N")
mkroom "两级排序子A1$N" "$TOP_A"; chk "建子A1" "$CODE" 200; A1=$(rid "两级排序子A1$N")
mkroom "两级排序子A2$N" "$TOP_A"; chk "建子A2" "$CODE" 200; A2=$(rid "两级排序子A2$N")
mkroom "两级排序子A3$N" "$TOP_A"; chk "建子A3" "$CODE" 200; A3=$(rid "两级排序子A3$N")
mkroom "两级排序子B1$N" "$TOP_B"; chk "建子B1" "$CODE" 200; B1=$(rid "两级排序子B1$N")
mkroom "两级排序子B2$N" "$TOP_B"; chk "建子B2" "$CODE" 200; B2=$(rid "两级排序子B2$N")
state; chk "新建频道仍没有 order 字段" "$(jqb '[.rooms[]|select(has("order"))]|length')" 0
chk "始终没有 path 字段" "$(jqb '[.rooms[]|select(has("path"))]|length')" 0

echo "===== 同级调顺序:插到兄弟前 / 排到最后 ====="
moveBefore "$A3" "$TOP_A" "$A1"; chk "A3 插到 A1 之前" "$CODE" 200
state; chk "同级顺序 A3,A1,A2" "$(kids "$TOP_A" | paste -sd, -)" "$A3,$A1,$A2"
moveEnd "$A3" "$TOP_A"; chk "A3 排到最后" "$CODE" 200
state; chk "同级顺序 A1,A2,A3" "$(kids "$TOP_A" | paste -sd, -)" "$A1,$A2,$A3"
chk "调序不产生 path" "$(jqb '[.rooms[]|select(has("path"))]|length')" 0

echo "===== 跨上级:带 before / 不带 before 排最后 ====="
moveBefore "$A2" "$TOP_B" "$B2"; chk "A2 跨到 B2 之前" "$CODE" 200
state; chk "B 组顺序 B1,A2,B2" "$(kids "$TOP_B" | paste -sd, -)" "$B1,$A2,$B2"
moveNoBefore "$A1" "$TOP_B"; chk "A1 跨上级不带 before" "$CODE" 200
state; chk "不带 before 排到最后" "$(kids "$TOP_B" | tail -1)" "$A1"
chk "跨上级后仍没有任何 path" "$(jqb '[.rooms[]|select(has("path"))]|length')" 0

echo "===== 已在位置 unchanged 且不写日志 ====="
LOGS_BEFORE=$(jqb '.logs|length')
moveBefore "$A2" "$TOP_B" "$B2"; chk "A2 已经在 B2 之前" "$CODE" 200; chk "返回 unchanged" "$(jqb '.unchanged')" true
state; chk "unchanged 不写日志" "$(jqb '.logs|length')" "$LOGS_BEFORE"
chk "unchanged 不改顺序" "$(kids "$TOP_B" | paste -sd, -)" "$B1,$A2,$B2,$A1"

echo "===== 错误:before 非兄弟 / 自己 / 不存在 ====="
moveBefore "$B1" "$TOP_B" "$A3"; chk "before 不在目标上级下" "$CODE" 400; chk "错误码" "$(code)" err.moveBefore
moveBefore "$B1" "$TOP_B" "$B1"; chk "before 是自己" "$CODE" 400; chk "错误码" "$(code)" err.moveBefore
moveBefore "$B1" "$TOP_B" "missing-$N"; chk "before 不存在" "$CODE" 400; chk "错误码" "$(code)" err.moveBefore

echo "===== 调序之后新建频道排在同级最后 ====="
mkroom "两级排序子A4$N" "$TOP_A"; chk "调序后再建子A4" "$CODE" 200; A4=$(rid "两级排序子A4$N")
state
chk "新建频道排在同级最后" "$(kids "$TOP_A" | tail -1)" "$A4"
chk "新建频道本身不带 order" "$(jqb --arg id "$A4" '.rooms[]|select(.id==$id)|has("order")')" false
chk "新键大于同级所有已有键" "$(jqb --arg p "$TOP_A" --arg id "$A4" '(.rooms[]|select(.id==$id)|.num) > ([.rooms[]|select((.parent // "")==$p and .id!=$id)|(.order // .num // 0)]|max)')" true
chk "排过序的频道确实有 order 字段" "$(jqb '[.rooms[]|select(has("order"))]|length > 0')" true
chk "全程没有写入 path 字段" "$(jqb '[.rooms[]|select(has("path"))]|length')" 0
chk "有 log.reorderRoom 日志" "$(jqb '[.logs[]|select(.actionCode=="log.reorderRoom")]|length > 0')" true

echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
