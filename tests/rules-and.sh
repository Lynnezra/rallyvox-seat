#!/usr/bin/env bash
# D1：频道三条访问规则（进入 / 可见 / 看人数）的 AND 语义（API 层，只用试验实例 + 假数据）。
# 依据上游 v0.7.0 §3.16 / public/model.js：passesRule = 设了的条件都要满足；可见规则一旦设了只按它判断，
# 站长恒可见、MA 没有后门；看人数规则同理。用 Bot 的 POST /api/v1/rooms/:id/access 配规则，再用各成员自己的
# 会话看 GET /api/state 与 POST /api/room。
# 前提：已跑过 bootstrap.sh（有 owner.jar 站长会话与 bot.token）。
source "${1:-$(dirname "$0")}/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
jqb() { printf '%s' "$BODY" | jq -r "$@"; }
code() { printf '%s' "$BODY" | jq -r '.code // empty' 2>/dev/null; }
view() { call "$1" GET /api/state; printf '%s' "$BODY" > "$W/view-$1.json"; }
hasRoom() { jq -r --arg id "$2" '[.rooms[]|select(.id==$id)]|length' "$W/view-$1.json"; }
roomOfMember() { jq -r --arg m "$2" '[.members[]|select(.id==$m)] | if length==0 then "无此成员" else (.[0].room|tostring) end' "$W/view-$1.json"; }
groupid() { call owner GET /api/state; printf '%s' "$BODY" | jq -r --arg n "$1" '.groups[]|select(.name==$n)|.id'; }

N=$((RANDOM % 900 + 100)); TAG="规则$N"; PW="Rules-Pass-$N!"
SSE_PIDS=""
trap '[ -z "$SSE_PIDS" ] || kill $SSE_PIDS 2>/dev/null' EXIT
sse() { ( curl -s -N -m 120 -b "$W/$1.jar" "$B/events" >/dev/null 2>&1 ) & SSE_PIDS="$SSE_PIDS $!"; }
login() { call "$1" POST /api/login "$(jq -n --arg u "$1$N" --arg p "$PW" '{username:$u,password:$p}')"; }
# mk EXT 名字 组JSON → 同步成员并设密码；输出成员 id（组用本社区的组 id 数组）
mk() { local ext=$1 nm=$2 groups=$3 id
  bot POST /api/v1/members/sync "$(jq -n --arg e "$ext" --arg n "$nm" --argjson g "$groups" '{provider:"eve",externalId:$e,name:$n,role:"member",groups:$g,identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"TST",main:true}]}')"
  id=$(jqb '.member.id')
  bot POST /api/v1/members/password "$(jq -n --arg m "$id" --arg u "$ext" --arg p "$PW" '{memberId:$m,username:$u,password:$p}')" >/dev/null
  printf '%s' "$id"; }
setrole() { local id=$1 role=$2 scope=${3:-}; call owner POST /api/role "$(jq -n --arg m "$id" --arg r "$role" --arg s "$scope" '{member:$m,role:$r} + (if $s=="" then {} else {scope:$s} end)')"; }
mkroom() { call owner POST /api/channels "$(jq -n --arg n "$1" '{name:$n}')"; chk "建频道「$1」" "$CODE" 200; call owner GET /api/state; RID=$(jqb --arg n "$1" '[.rooms[]|select(.name==$n)|.id][0]'); }

echo "===== 准备：权限组、频道、各身份的成员 ====="
call owner POST /api/guild-groups "$(jq -n --arg n "${TAG}可见组" '{name:$n}')"; chk "建可见组" "$CODE" 200
call owner POST /api/guild-groups "$(jq -n --arg n "${TAG}另一组" '{name:$n}')"; chk "建另一组" "$CODE" 200
GI=$(groupid "${TAG}可见组"); GS=$(groupid "${TAG}另一组")
echo "  可见组=${GI:0:8}… 另一组=${GS:0:8}…"

mkroom "${TAG}进入"; RA=$RID
mkroom "${TAG}可见"; RB=$RID
mkroom "${TAG}独占"; RC=$RID
mkroom "${TAG}人数"; RD=$RID
mkroom "${TAG}隐藏"; RF=$RID
mkroom "${TAG}辖区"; RE=$RID

CA1=$(mk "ra1$N" "规则CA有组$N" "[\"$GI\"]"); login ra1; chk "CA有组登录" "$CODE" 200; setrole "$CA1" ca "$RE"; chk "CA有组 scope" "$CODE" 200
CA0=$(mk "ra0$N" "规则CA无组$N" '[]'); login ra0; chk "CA无组登录" "$CODE" 200; setrole "$CA0" ca "$RE"; chk "CA无组 scope" "$CODE" 200
MG=$(mk "rmg$N" "规则会员有组$N" "[\"$GI\"]"); login rmg; chk "会员有组登录" "$CODE" 200
M0=$(mk "rm0$N" "规则会员无组$N" '[]'); login rm0; chk "会员无组登录" "$CODE" 200
MAN=$(mk "rma$N" "规则MA无组$N" '[]'); login rma; chk "MA登录" "$CODE" 200; setrole "$MAN" ma; chk "提为 MA" "$CODE" 200

sse owner; sse ra1; sse ra0; sse rmg; sse rm0; sse rma; sleep 2
for j in owner ra1 ra0 rmg rm0 rma; do call "$j" GET /api/state >/dev/null; [ "$CODE" = 200 ] || bad "$j 的会话不可用（$CODE）"; done

echo "===== ① 进入规则：身份 + 组都设，两者都要满足 ====="
bot POST "/api/v1/rooms/$RA/access" "$(jq -n --arg g "$GI" '{minRole:"ca",allowedGroups:[$g]}')"
chk "设进入规则" "$CODE" 200
chk "进入规则本身不隐藏" "$(jqb '.room.hidden')" false
call ra1 POST /api/room "$(jq -n --arg r "$RA" '{room:$r}')"; chk "CA + 组：能进" "$CODE" 200
call rmg POST /api/room "$(jq -n --arg r "$RA" '{room:$r}')"; chk "只有组、身份不够：进不去" "$CODE" 403; chk "错误码（身份）" "$(code)" err.roomRole
call ra0 POST /api/room "$(jq -n --arg r "$RA" '{room:$r}')"; chk "只有身份、组不够：进不去" "$CODE" 403; chk "错误码（组）" "$(code)" err.roomGroup
call owner POST /api/room "$(jq -n --arg r "$RA" '{room:$r}')"; chk "站长（管理者）仍能进" "$CODE" 200

echo "===== ② 可见规则：身份 + 组都设，只满足身份 → 看不见 ====="
bot POST "/api/v1/rooms/$RB/access" "$(jq -n --arg g "$GI" '{seeMinRole:"ca",seeGroups:[$g]}')"
chk "设可见规则" "$CODE" 200
chk "设了可见规则 → 自动隐藏" "$(jqb '.room.hidden')" true
view ra1; chk "CA + 组：看得见" "$(hasRoom ra1 "$RB")" 1
view ra0; chk "只有身份、组不够：看不见" "$(hasRoom ra0 "$RB")" 0
view rmg; chk "只有组、身份不够：看不见" "$(hasRoom rmg "$RB")" 0
view owner; chk "站长恒可见" "$(hasRoom owner "$RB")" 1
call ra0 POST /api/room "$(jq -n --arg r "$RB" '{room:$r}')"; chk "看不见也进不去（404）" "$CODE" 404

echo "===== ③ 可见规则独占：满足进入规则、不满足可见规则 → 看不见也进不去 ====="
bot POST "/api/v1/rooms/$RC/access" "$(jq -n --arg g "$GI" '{allowedGroups:[$g]}')"; chk "独占频道先设进入规则" "$CODE" 200
call rmg POST /api/room "$(jq -n --arg r "$RC" '{room:$r}')"; chk "会员有组先满足进入规则、能进" "$CODE" 200
bot POST "/api/v1/rooms/$RC/access" "$(jq -n --arg g "$GS" '{seeGroups:[$g]}')"; chk "再设一个他不满足的可见规则" "$CODE" 200
chk "频道自动隐藏" "$(jqb '.room.hidden')" true
view rmg; chk "满足进入规则但看不见" "$(hasRoom rmg "$RC")" 0
call rmg POST /api/room "$(jq -n --arg r "$RC" '{room:$r}')"; chk "看不见时按不存在（404）" "$CODE" 404
view rmg; chk "被移出了原频道（回接待频道）" "$(roomOfMember rmg "$MG")" "$(jq -r '.guild.reception' "$W/view-rmg.json")"
view owner; chk "站长仍看得见" "$(hasRoom owner "$RC")" 1

echo "===== ④ 站长恒可见；MA 没有后门 ====="
view rma; chk "MA 不满足可见规则 → 看不见" "$(hasRoom rma "$RB")" 0
call rma POST /api/room "$(jq -n --arg r "$RB" '{room:$r}')"; chk "MA 进看不见的频道 → 404" "$CODE" 404
view owner; chk "站长看得见" "$(hasRoom owner "$RB")" 1

echo "===== ⑤ 看人数规则：身份 + 组都设，站长恒可看，其余按规则 ====="
bot POST "/api/v1/rooms/$RD/access" "$(jq -n --arg g "$GI" '{peekMinRole:"ca",peekGroups:[$g]}')"; chk "设看人数规则" "$CODE" 200
chk "看人数规则不隐藏频道" "$(jqb '.room.hidden')" false
call rm0 POST /api/room "$(jq -n --arg r "$RD" '{room:$r}')"; chk "无组会员能进（没有进入限制）" "$CODE" 200
view ra1; chk "CA + 组：看得到谁在里面" "$(roomOfMember ra1 "$M0")" "$RD"
view ra0; chk "只有身份、组不够：看不到" "$(roomOfMember ra0 "$M0")" null
view rmg; chk "只有组、身份不够：看不到" "$(roomOfMember rmg "$M0")" null
view rma; chk "MA 无组：看不到（无后门）" "$(roomOfMember rma "$M0")" null
view owner; chk "站长恒可看" "$(roomOfMember owner "$M0")" "$RD"
view rm0; chk "本人总能看到自己的频道" "$(roomOfMember rm0 "$M0")" "$RD"

echo "===== ⑥ 一致性校验 ====="
bot POST "/api/v1/rooms/$RB/access" '{"hidden":false}'; chk "有可见规则时传 hidden:false → 400" "$CODE" 400; chk "错误码" "$(code)" err.seeNeedHidden
bot POST "/api/v1/rooms/$RF/access" '{"hidden":true}'; chk "无进入 / 可见规则时隐藏 → 400" "$CODE" 400; chk "错误码" "$(code)" err.hiddenNeedRole

kill $SSE_PIDS 2>/dev/null; wait 2>/dev/null
echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
