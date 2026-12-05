#!/usr/bin/env bash
# D2：外部接管策略的社区设置与环境变量默认值（API 层，只用试验实例 + 假数据）。
# 实例默认带 NAME_LOCKED=1 / BOT_REMOVE_PROTECTED=1 / EVE_BIND_LOCKED=1；社区设置里显式设了值（含 false）就压过环境变量。
# 依据上游 v0.7.0 §3.3 / §3.15、社区设置 externalPolicy，以及合并策略 D2 的 externalPolicyOf 回落规则。
# 前提：已跑过 bootstrap.sh（有 owner.jar 站长会话与 bot.token）。
source "${1:-$(dirname "$0")}/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
jqb() { printf '%s' "$BODY" | jq -r "$@"; }
code() { printf '%s' "$BODY" | jq -r '.code // empty' 2>/dev/null; }
state() { call owner GET /api/state; }
# guildset JSON_EXTRA → 带上现有资料字段（避免 err.guildName）改社区设置
guildset() { state; local n i a g
  n=$(jqb '.guild.name'); i=$(jqb '.guild.intro'); a=$(jqb '.guild.accent'); g=$(jqb '.guild.guestsReceptionOnly')
  call owner POST /api/guild "$(jq -n --arg n "$n" --arg i "$i" --arg a "$a" --argjson g "$g" --argjson x "$1" '{name:$n,intro:$i,accent:$a,guestsReceptionOnly:$g} * $x')"; }
# mk EXT 名字 [组JSON] → 同步成员并设密码；输出成员 id
mk() { local ext=$1 nm=$2 groups=${3:-[]} id
  bot POST /api/v1/members/sync "$(jq -n --arg e "$ext" --arg n "$nm" --argjson g "$groups" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"TST",main:true}]} + (if ($g|length)>0 then {groups:$g} else {} end)')"
  id=$(jqb '.member.id')
  bot POST /api/v1/members/password "$(jq -n --arg m "$id" --arg u "$ext" --arg p "$PW" '{memberId:$m,username:$u,password:$p}')" >/dev/null
  printf '%s' "$id"; }
login() { call "$1" POST /api/login "$(jq -n --arg u "$1$N" --arg p "$PW" '{username:$u,password:$p}')"; }
setrole() { local id=$1 role=$2; call owner POST /api/role "$(jq -n --arg m "$id" --arg r "$role" '{member:$m,role:$r}')"; }
nameOf() { bot GET "/api/v1/members?provider=eve&externalId=$1"; printf '%s' "$BODY" | jq -r --arg id "$2" '.members[]|select(.id==$id)|.name'; }
identities() { bot GET "/api/v1/members?provider=eve&externalId=$1"; printf '%s' "$BODY" | jq -r --arg id "$2" '.members[]|select(.id==$id)|.identities|length'; }

N=$((RANDOM % 900 + 100)); PW="Ext-Pass-$N!"
DEFAULT_POLICY='{"botCanRemoveProtected":true,"lockExternalIdentities":true,"lockSyncedNames":true}'

echo "===== 0. 默认生效值：没设过时等于环境变量；MA 及以上可见，普通成员看不到 ====="
MA=$(mk "em$N" "策略MA$N"); login em; chk "MA 账号登录" "$CODE" 200; setrole "$MA" ma; chk "提为 MA" "$CODE" 200
state; chk "站长快照的 externalPolicy 等于环境变量默认值" "$(printf '%s' "$BODY" | jq -cS '.externalPolicy')" "$DEFAULT_POLICY"
call em GET /api/state; chk "MA 快照的 externalPolicy 等于环境变量默认值" "$(printf '%s' "$BODY" | jq -cS '.externalPolicy')" "$DEFAULT_POLICY"
call plainuser GET /api/state; chk "普通成员快照里没有 externalPolicy" "$(printf '%s' "$BODY" | jq -r 'has("externalPolicy")')" false

echo "===== 1. 同步昵称锁：默认 NAME_LOCKED=1；社区设置 false 压过环境变量，再设 true 又被拦 ====="
NM=$(mk "en$N" "同步改名$N"); login en; chk "同步成员登录" "$CODE" 200
call en POST /api/profile "$(jq -n --arg n "改名被拦$N" '{name:$n,bio:"",tags:[],nameColor:""}')"
chk "默认（NAME_LOCKED=1）改名 → 403" "$CODE" 403; chk "错误码" "$(code)" err.nameLocked
chk "名字不变" "$(nameOf "en$N" "$NM")" "同步改名$N"
guildset '{"lockSyncedNames":false}'; chk "社区设置 lockSyncedNames=false" "$CODE" 200
call en POST /api/profile "$(jq -n --arg n "改名放行$N" '{name:$n,bio:"",tags:[],nameColor:""}')"
chk "显式 false 后改名 → 200（社区设置压过环境变量）" "$CODE" 200
chk "名字已改" "$(nameOf "en$N" "$NM")" "改名放行$N"
guildset '{"lockSyncedNames":true}'; chk "社区设置 lockSyncedNames=true" "$CODE" 200
call en POST /api/profile "$(jq -n --arg n "再改被拦$N" '{name:$n,bio:"",tags:[],nameColor:""}')"
chk "再设 true 后改名 → 403" "$CODE" 403; chk "错误码" "$(code)" err.nameLocked
chk "名字仍不变" "$(nameOf "en$N" "$NM")" "改名放行$N"

echo "===== 2. 外部接口移出 VP / MA：默认 BOT_REMOVE_PROTECTED=1 允许；社区设置 false 后 403；所有者永远 403 ====="
VP1=$(mk "ev1$N" "策略VP1$N"); setrole "$VP1" vp; chk "提拔 VP1" "$CODE" 200
bot DELETE "/api/v1/members/$VP1"; chk "默认允许移出 VP → 200" "$CODE" 200
MA1=$(mk "em1$N" "策略MA1$N"); setrole "$MA1" ma; chk "提拔 MA1" "$CODE" 200
bot DELETE "/api/v1/members/$MA1"; chk "默认允许移出 MA → 200" "$CODE" 200
bot GET /api/v1/meta; OWID=$(jqb '.ownerId')
bot DELETE "/api/v1/members/$OWID"; chk "默认开关下所有者仍 403" "$CODE" 403; chk "错误码" "$(code)" err.botProtectedRole
guildset '{"botCanRemoveProtected":false}'; chk "社区设置 botCanRemoveProtected=false" "$CODE" 200
VP2=$(mk "ev2$N" "策略VP2$N"); setrole "$VP2" vp; chk "提拔 VP2" "$CODE" 200
bot DELETE "/api/v1/members/$VP2"; chk "显式 false 后移出 VP → 403" "$CODE" 403; chk "错误码" "$(code)" err.botProtectedRole
MA2=$(mk "em2$N" "策略MA2$N"); setrole "$MA2" ma; chk "提拔 MA2" "$CODE" 200
bot DELETE "/api/v1/members/$MA2"; chk "显式 false 后移出 MA → 403" "$CODE" 403; chk "错误码" "$(code)" err.botProtectedRole
bot DELETE "/api/v1/members/$OWID"; chk "关闭开关后所有者仍 403" "$CODE" 403; chk "错误码" "$(code)" err.botProtectedRole
ORD=$(mk "eo$N" "策略普通$N")
bot DELETE "/api/v1/members/$ORD"; chk "普通成员不受该开关影响 → 200" "$CODE" 200

echo "===== 3. 自助解绑 EVE 身份：默认 EVE_BIND_LOCKED=1 拒绝；社区设置 false 后放行 ====="
EV=$(bot POST /api/v1/members/sync "$(jq -n --arg a "eb$N" --arg b "ebx$N" '{provider:"eve",externalId:$a,name:"绑定策略\($a)",role:"member",identities:[{provider:"eve",id:$a,name:"pilot-main",corpTicker:"TST",main:true},{provider:"eve",id:$b,name:"pilot-alt",corpTicker:"TST",main:false}]}')"; jqb '.member.id')
bot POST /api/v1/members/password "$(jq -n --arg m "$EV" --arg u "eb$N" --arg p "$PW" '{memberId:$m,username:$u,password:$p}')" >/dev/null
login eb; chk "绑定成员登录" "$CODE" 200
chk "初始 EVE 身份数" "$(identities "eb$N" "$EV")" 2
call eb POST /api/account/eve "$(jq -n --arg i "ebx$N" '{id:$i,action:"unbind"}')"
chk "默认（EVE_BIND_LOCKED=1）解绑 → 403" "$CODE" 403; chk "错误码" "$(code)" err.eveBindLocked
chk "解绑被拒后身份数不变" "$(identities "eb$N" "$EV")" 2
guildset '{"lockExternalIdentities":false}'; chk "社区设置 lockExternalIdentities=false" "$CODE" 200
call eb POST /api/account/eve "$(jq -n --arg i "ebx$N" '{id:$i,action:"unbind"}')"; chk "显式 false 后解绑 → 200" "$CODE" 200
chk "解绑后身份数减一" "$(identities "eb$N" "$EV")" 1
guildset '{"lockExternalIdentities":true}'; chk "社区设置 lockExternalIdentities=true" "$CODE" 200
call eb POST /api/account/eve "$(jq -n --arg i "eb$N" '{id:$i,action:"unbind"}')"; chk "再设 true 后解绑 → 403" "$CODE" 403; chk "错误码" "$(code)" err.eveBindLocked

echo "===== 4. 快照里的 externalPolicy 是生效值 ====="
FINAL_POLICY='{"botCanRemoveProtected":false,"lockExternalIdentities":true,"lockSyncedNames":true}'
call em GET /api/state; chk "MA 看到更新后的生效值" "$(printf '%s' "$BODY" | jq -cS '.externalPolicy')" "$FINAL_POLICY"
state; chk "站长看到更新后的生效值" "$(printf '%s' "$BODY" | jq -cS '.externalPolicy')" "$FINAL_POLICY"
call plainuser GET /api/state; chk "普通成员仍拿不到" "$(printf '%s' "$BODY" | jq -r 'has("externalPolicy")')" false

echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
