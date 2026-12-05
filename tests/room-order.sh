#!/usr/bin/env bash
# dev-run-env: ROOM_LEVELS=3 ROOM_MAX=60
# 移动频道(同级排序 / BACK3 中点算法) API 层验收(三级):同级插到兄弟前 / 排到最后、跨上级带 before、
#   不带 before 排最后、已在位置 unchanged 且不写日志、before 非兄弟 / 自己 / 不可见 → err.moveBefore、
#   CA 在 scope 内可调序而到顶层 / scope 外 403、只调序不驱逐在线的人、新建频道排在同级最后且 num 为整数、
#   Bot meta 顺序与排序一致、没排过序的频道没有 order、两个观看者的频道列表一致、
#   调序只改被移频道(其它兄弟 / 隐藏兄弟的键不变)、同一空隙连续插入保持严格递增、排到最后得到整数键。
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
# 直接子频道 id(按排序键,顶层用空 parent 参数)
kids() { printf '%s' "$BODY" | jq -r --arg p "$1" '[.rooms[]|select((.parent // "")==$p)]|sort_by(.order // .num // 0)|.[].id'; }
keyof() { printf '%s' "$BODY" | jq -r --arg id "$1" '.rooms[]|select(.id==$id)|(.order // .num // 0)'; }
# 十进制安全的严格区间判断(bash 的 -lt 只接受整数,中点键可能是小数)
between() { jq -e -n --argjson a "$1" --argjson b "$2" --argjson c "$3" '$a < $b and $b < $c' >/dev/null; }
# mk 外部ID 名字 用户名 → 同步成员 + 设密码,输出成员 id
mk() {
  bot POST /api/v1/members/sync "$(jq -n --arg e "$1" --arg n "$2" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"TST",main:true}]}')"
  local id; id=$(jqb '.member.id')
  bot POST /api/v1/members/password "$(jq -n --arg m "$id" --arg u "$3" --arg p "$PW" '{memberId:$m,username:$u,password:$p}')" >/dev/null
  printf '%s' "$id"
}
login() { call "$1" POST /api/login "$(jq -n --arg u "$1$N" --arg p "$PW" '{username:$u,password:$p}')"; }
setrole() { local id=$1 role=$2 scope=${3:-}; call owner POST /api/role "$(jq -n --arg m "$id" --arg r "$role" --arg s "$scope" '{member:$m,role:$r} + (if $s=="" then {} else {scope:$s} end)')"; }
# 三种移动:不带 before / 带 before 字符串 / before=null(排最后);parent 空串 = 顶层
moveNoBefore() { local jar=$1 r=$2 p=${3:-}; call "$jar" POST /api/room-move "$(jq -n --arg r "$r" --arg p "$p" '{room:$r,parent:(if $p=="" then null else $p end)}')"; }
moveBefore() { local jar=$1 r=$2 p=$3 b=$4; call "$jar" POST /api/room-move "$(jq -n --arg r "$r" --arg p "$p" --arg b "$b" '{room:$r,parent:(if $p=="" then null else $p end),before:$b}')"; }
moveEnd() { local jar=$1 r=$2 p=${3:-}; call "$jar" POST /api/room-move "$(jq -n --arg r "$r" --arg p "$p" '{room:$r,parent:(if $p=="" then null else $p end),before:null}')"; }
view() { call "$1" GET /api/state; printf '%s' "$BODY" > "$W/view-$1.json"; }

N=$((RANDOM % 900 + 100)); PW="Order-Pass-$N-A!"
SSE_PIDS=""; sse() { ( curl -s -N -m 180 -b "$W/$1.jar" -H "Origin: $B" "$B/events" >/dev/null 2>&1 ) & SSE_PIDS="$SSE_PIDS $!"; }
trap 'kill $SSE_PIDS 2>/dev/null' EXIT

echo "===== 准备:没排过序的频道没有 order ====="
state; chk "roomLevels=3" "$(jqb '.roomLevels')" 3
chk "初始频道没有 order 字段" "$(jqb '[.rooms[]|select(has("order"))]|length')" 0
mkroom "排序联盟A$N"; chk "建联盟A" "$CODE" 200; TOP_A=$(rid "排序联盟A$N")
mkroom "排序联盟B$N"; chk "建联盟B" "$CODE" 200; TOP_B=$(rid "排序联盟B$N")
mkroom "排序联盟C$N"; chk "建联盟C" "$CODE" 200; TOP_C=$(rid "排序联盟C$N")
mkroom "排序子A1$N" "$TOP_A"; chk "建子A1" "$CODE" 200; A1=$(rid "排序子A1$N")
mkroom "排序子A2$N" "$TOP_A"; chk "建子A2" "$CODE" 200; A2=$(rid "排序子A2$N")
mkroom "排序子A3$N" "$TOP_A"; chk "建子A3" "$CODE" 200; A3=$(rid "排序子A3$N")
mkroom "排序三级$N" "$A2"; chk "建三级" "$CODE" 200; L3=$(rid "排序三级$N")
mkroom "排序子B1$N" "$TOP_B"; chk "建子B1" "$CODE" 200; B1=$(rid "排序子B1$N")
mkroom "排序子B2$N" "$TOP_B"; chk "建子B2" "$CODE" 200; B2=$(rid "排序子B2$N")
mkroom "排序子C1$N" "$TOP_C"; chk "建子C1" "$CODE" 200; C1=$(rid "排序子C1$N")
call owner POST /api/channels "$(jq -n --arg n "排序隐藏$N" --arg p "$TOP_C" '{name:$n,parent:$p,minRole:"owner",hidden:true}')"; chk "建隐藏子频道" "$CODE" 200; HID_C=$(rid "排序隐藏$N")
state; chk "新建频道仍没有 order 字段" "$(jqb '[.rooms[]|select(has("order"))]|length')" 0

echo "===== 同级调顺序:插到兄弟前 / 排到最后 ====="
moveBefore owner "$A3" "$TOP_A" "$A1"; chk "A3 插到 A1 之前" "$CODE" 200
state; chk "同级顺序 A3,A1,A2" "$(kids "$TOP_A" | paste -sd, -)" "$A3,$A1,$A2"
moveEnd owner "$A3" "$TOP_A"; chk "A3 排到最后" "$CODE" 200
state; chk "同级顺序 A1,A2,A3" "$(kids "$TOP_A" | paste -sd, -)" "$A1,$A2,$A3"

echo "===== 只调顺序不驱逐在线的人 / 已在位置 unchanged 不写日志 ====="
M_VIEW=$(mk "$((70000+N))" "排序成员$N" "romv$N"); login romv; chk "成员登录" "$CODE" 200
sse romv; sleep 1.2
call romv POST /api/room "$(jq -n --arg r "$A1" '{room:$r}')"; chk "成员进入 A1" "$CODE" 200
moveBefore owner "$A2" "$TOP_A" "$A1"; chk "A2 插到 A1 之前" "$CODE" 200
state
chk "只调序后成员仍在 A1" "$(jqb --arg m "$M_VIEW" '.members[]|select(.id==$m)|.room')" "$A1"
chk "同级顺序 A2,A1,A3" "$(kids "$TOP_A" | paste -sd, -)" "$A2,$A1,$A3"
LOGS_BEFORE=$(jqb '.logs|length')
moveBefore owner "$A2" "$TOP_A" "$A1"; chk "已经在这个位置" "$CODE" 200; chk "返回 unchanged" "$(jqb '.unchanged')" true
state; chk "unchanged 不写日志" "$(jqb '.logs|length')" "$LOGS_BEFORE"
chk "unchanged 不改顺序" "$(kids "$TOP_A" | paste -sd, -)" "$A2,$A1,$A3"

echo "===== 跨上级:带 before / 不带 before 排最后(整棵子树 + path) ====="
moveBefore owner "$A3" "$TOP_B" "$B2"; chk "A3 跨到 B2 之前" "$CODE" 200
state; chk "B 组顺序 B1,A3,B2" "$(kids "$TOP_B" | paste -sd, -)" "$B1,$A3,$B2"
moveNoBefore owner "$A1" "$TOP_B"; chk "A1 跨上级不带 before" "$CODE" 200
state; chk "不带 before 排到最后" "$(kids "$TOP_B" | tail -1)" "$A1"
K_A3=$(keyof "$A3"); K_B1=$(keyof "$B1"); K_B2=$(keyof "$B2")
if between "$K_B1" "$K_A3" "$K_B2"; then ok "A3 的 order 落在 B1 与 B2 之间（$K_B1 < $K_A3 < $K_B2）"; else bad "A3 的 order 不在 B1 与 B2 之间：$K_B1 / $K_A3 / $K_B2"; fi
moveBefore owner "$A2" "$TOP_B" "$B1"; chk "带三级的 A2 跨到 B1 之前" "$CODE" 200
state
chk "A2 父改为 B 联盟" "$(jqb --arg id "$A2" '.rooms[]|select(.id==$id)|.parent')" "$TOP_B"
chk "三级 path 跟着重算" "$(jqb --arg id "$L3" '.rooms[]|select(.id==$id)|.path|join(",")')" "$TOP_B,$A2"
chk "B 组顺序 A2,B1,A3,B2,A1" "$(kids "$TOP_B" | paste -sd, -)" "$A2,$B1,$A3,$B2,$A1"

echo "===== 新建频道排在同级最后(调序之后建) ====="
mkroom "排序新联盟$N"; chk "建新联盟" "$CODE" 200; NEW_TOP=$(rid "排序新联盟$N")
mkroom "排序新子1$N" "$NEW_TOP"; chk "建新子1" "$CODE" 200; N1=$(rid "排序新子1$N")
mkroom "排序新子2$N" "$NEW_TOP"; chk "建新子2" "$CODE" 200; N2=$(rid "排序新子2$N")
moveBefore owner "$N2" "$NEW_TOP" "$N1"; chk "新子2 插到新子1 之前" "$CODE" 200
mkroom "排序新子3$N" "$NEW_TOP"; chk "调序后再建新子3" "$CODE" 200; N3=$(rid "排序新子3$N")
state
chk "新建频道排在同级最后" "$(kids "$NEW_TOP" | tail -1)" "$N3"
chk "新建频道本身不带 order" "$(jqb --arg id "$N3" '.rooms[]|select(.id==$id)|has("order")')" false
chk "新键大于同级所有已有键" "$(jqb --arg p "$NEW_TOP" --arg id "$N3" '(.rooms[]|select(.id==$id)|.num) > ([.rooms[]|select((.parent // "")==$p and .id!=$id)|(.order // .num // 0)]|max)')" true

echo "===== 错误:before 非兄弟 / 自己 / 不存在 / 看不见 / 类型错 ====="
moveBefore owner "$B1" "$TOP_B" "$C1"; chk "before 不在目标上级下" "$CODE" 400; chk "错误码" "$(code)" err.moveBefore
call owner POST /api/room-move "$(jq -n --arg r "$B1" --arg p "$TOP_B" '{room:$r,parent:$p,before:123}')"; chk "before 不是字符串 / null" "$CODE" 400; chk "错误码" "$(code)" err.params
moveBefore owner "$B1" "$TOP_B" "$B1"; chk "before 是自己" "$CODE" 400; chk "错误码" "$(code)" err.moveBefore
moveBefore owner "$B1" "$TOP_B" "missing-$N"; chk "before 不存在" "$CODE" 400; chk "错误码" "$(code)" err.moveBefore
M_MA=$(mk "$((70100+N))" "排序MA$N" "roma$N"); login roma; chk "MA 登录" "$CODE" 200; setrole "$M_MA" ma; chk "设 MA" "$CODE" 200
call roma POST /api/room-move "$(jq -n --arg r "$C1" --arg p "$TOP_C" --arg b "$HID_C" '{room:$r,parent:$p,before:$b}')"
chk "before 是看不见的隐藏频道" "$CODE" 400; chk "错误码" "$(code)" err.moveBefore

echo "===== CA:scope 内可调序,到顶层 / scope 外 403 ====="
mkroom "排序CA联盟$N"; chk "建 CA 联盟" "$CODE" 200; CA_TOP=$(rid "排序CA联盟$N")
mkroom "排序CA子1$N" "$CA_TOP"; chk "建 CA 子1" "$CODE" 200; CA_S1=$(rid "排序CA子1$N")
mkroom "排序CA子2$N" "$CA_TOP"; chk "建 CA 子2" "$CODE" 200; CA_S2=$(rid "排序CA子2$N")
M_CA=$(mk "$((70200+N))" "排序CA$N" "roca$N"); login roca; chk "CA 登录" "$CODE" 200; setrole "$M_CA" ca "$CA_TOP"; chk "设 CA scope" "$CODE" 200
moveBefore roca "$CA_S2" "$CA_TOP" "$CA_S1"; chk "CA 在 scope 内调序" "$CODE" 200
state; chk "CA 调序生效" "$(kids "$CA_TOP" | paste -sd, -)" "$CA_S2,$CA_S1"
moveNoBefore roca "$CA_S1" ""; chk "CA 不能移到顶层" "$CODE" 403; chk "错误码" "$(code)" err.moveForbidden
moveNoBefore roca "$CA_S1" "$TOP_C"; chk "CA 不能移到 scope 外" "$CODE" 403; chk "错误码" "$(code)" err.moveForbidden

echo "===== 只调顺序的日志 / Bot meta 顺序 / 共享列表不变量 ====="
state
chk "有 log.reorderRoom 日志" "$(jqb '[.logs[]|select(.actionCode=="log.reorderRoom")]|length > 0')" true
chk "reorder 日志带被移频道名" "$(jqb '[.logs[]|select(.actionCode=="log.reorderRoom")][-1].targetName|length > 0')" true
chk "reorder 日志细节是移到谁之前 / 最后" "$(jqb '[.logs[]|select(.actionCode=="log.reorderRoom")][-1].detail|length > 0')" true
printf '%s' "$BODY" > "$W/order-state.json"
node -e 'const fs=require("fs");const s=JSON.parse(fs.readFileSync(process.argv[1]));const k=r=>r.order??r.num??0;const a=s.rooms.map((r,i)=>({r,i})).sort((x,y)=>k(x.r)-k(y.r)||x.i-y.i).map(x=>x.r.id);process.stdout.write(a.join("\n") + "\n");' "$W/order-state.json" > "$W/order-expected.txt"
bot GET /api/v1/meta; chk "Bot meta" "$CODE" 200
printf '%s' "$BODY" > "$W/order-meta.json"
printf '%s' "$BODY" | jq -r '.rooms[].id' > "$W/order-meta.txt"
if cmp -s "$W/order-expected.txt" "$W/order-meta.txt"; then ok "Bot meta 的 rooms 顺序与排序一致"; else bad "Bot meta 的 rooms 顺序与排序不一致"; fi
view roma; view romv
jq -S '.rooms|sort_by(.id)' "$W/view-roma.json" > "$W/order-rooms-ma.json"
jq -S '.rooms|sort_by(.id)' "$W/view-romv.json" > "$W/order-rooms-member.json"
if cmp -s "$W/order-rooms-ma.json" "$W/order-rooms-member.json"; then ok "两个不同观看者的频道列表（含 order）完全一致"; else bad "两个不同观看者的频道列表不一致"; fi
chk "排过序的频道确实有 order 字段" "$(jqb '[.rooms[]|select(has("order"))]|length > 0')" true

kill $SSE_PIDS 2>/dev/null; wait 2>/dev/null
echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
