#!/usr/bin/env bash
# dev-run-env: BOT_GROUP_DELETE=1
# seat29「Bot 删除权限组」验收（只用试验实例 + 假数据）：
#   建组 → 分给成员 → DELETE 200（组消失、成员身上的组清掉、记 log.groupDelete）；第二次删同一 id 是 404；
#   被频道三条规则（进入 / 可见 / 看人数）任一引用 → 409 err.groupInUse 且组与成员都不动；
#   令牌只有 members:read → 403；meta 有 botGroupDelete。
source "$(dirname "$0")/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
jqb() { printf '%s' "$BODY" | jq -r "$@"; }
code() { printf '%s' "$BODY" | jq -r '.code // empty' 2>/dev/null; }
# mk 外部ID 名字 组JSON → 同步成员，输出成员 id
mk() { local ext=$1 nm=$2 groups=$3 id
  bot POST /api/v1/members/sync "$(jq -n --arg e "$ext" --arg n "$nm" --argjson g "$groups" '{provider:"eve",externalId:$e,name:$n,role:"member",groups:$g,identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"TST",main:true}]}')"
  id=$(jqb '.member.id'); printf '%s' "$id"; }
# 成员身上的组（排序后用逗号连接）
membergroups() { bot GET "/api/v1/members?provider=eve&externalId=$1"; jqb --arg id "$2" '.members[]|select(.id==$id)|(.groups//[])|sort|join(",")'; }
# 组是否还在
exists() { bot GET /api/v1/meta; jqb --arg i "$1" '[.groups[]|select(.id==$i)]|length'; }
# 只有 members:read 的令牌
ro() { local m=$1 p=$2 out; out=$(curl -s -m 20 -H "Authorization: Bearer $(cat "$W/readonly.token")" -X "$m" -w '\n%{http_code}' "$B$p"); CODE=${out##*$'\n'}; BODY=${out%$'\n'*}; }

N=$((RANDOM % 900 + 100)); TAG="删组$N"
echo "===== 准备：建组、分给一个成员 ====="
bot POST /api/v1/groups "$(jq -n --arg t "$TAG" '{groups:[{name:"\($t)主组"}]}')"
chk "Bot 建组 → 200" "$CODE" 200
G=$(jqb --arg n "${TAG}主组" '.groups[]|select(.name==$n)|.id')
EXT="gd$N"
M=$(mk "$EXT" "删组成员$N" "[\"$G\"]")
chk "成员带上这个组" "$(membergroups "$EXT" "$M")" "$G"

echo "===== 成功删除：200、组消失、成员身上的组被清、记日志 ====="
bot DELETE "/api/v1/groups/$G"
chk "DELETE → 200" "$CODE" 200
chk "ok=true" "$(jqb '.ok')" true
chk "返回的最新组列表里没有它" "$(jqb --arg i "$G" '[.groups[]|select(.id==$i)]|length')" 0
chk "meta 里也没有它" "$(exists "$G")" 0
chk "成员身上的组被清空" "$(membergroups "$EXT" "$M")" ""
bot GET '/api/v1/logs?limit=200'; chk "管理日志有 log.groupDelete" "$(jqb --arg n "${TAG}主组" '[.logs[]|select(.actionCode=="log.groupDelete" and .targetName==$n)]|length|if .>0 then "有" else "无" end')" 有
bot DELETE "/api/v1/groups/$G"
chk "重复删同一个 id → 404" "$CODE" 404
chk "错误码 err.groupMissing" "$(code)" err.groupMissing

echo "===== meta 标志位（BOT_GROUP_DELETE 打开） ====="
bot GET /api/v1/meta; chk "meta.botGroupDelete=true" "$(jqb '.botGroupDelete')" true
chk "meta 没有 alertGroups（另一个开关没开）" "$(jqb 'has("alertGroups")')" false

echo "===== 被频道三条规则引用：进入 / 可见 / 看人数各一次 → 409，组与成员都不动 ====="
bot POST /api/v1/groups "$(jq -n --arg t "$TAG" '{groups:[{name:"\($t)进入组"},{name:"\($t)可见组"},{name:"\($t)人数组"}]}')"
chk "再建三个组 → 200" "$CODE" 200
G1=$(jqb --arg n "${TAG}进入组" '.groups[]|select(.name==$n)|.id')
G2=$(jqb --arg n "${TAG}可见组" '.groups[]|select(.name==$n)|.id')
G3=$(jqb --arg n "${TAG}人数组" '.groups[]|select(.name==$n)|.id')
EXT2="gr$N"; M2=$(mk "$EXT2" "规则引用成员$N" "[\"$G1\",\"$G2\",\"$G3\"]")
EXPECT=$(printf '%s\n' "$G1" "$G2" "$G3" | sort | paste -sd, -)
chk "成员带上三个组" "$(membergroups "$EXT2" "$M2")" "$EXPECT"
bot GET /api/v1/meta; R1=$(jqb '[.rooms[]|select(.id!="lobby")][0].id'); R2=$(jqb '[.rooms[]|select(.id!="lobby")][1].id'); R3=$(jqb '[.rooms[]|select(.id!="lobby")][2].id')

bot POST "/api/v1/rooms/$R1/access" "$(jq -n --arg g "$G1" '{allowedGroups:[$g]}')"
chk "设进入规则引用 G1" "$CODE" 200
bot DELETE "/api/v1/groups/$G1"; chk "进入规则引用 → 409" "$CODE" 409; chk "错误码 err.groupInUse" "$(code)" err.groupInUse
chk "G1 还在" "$(exists "$G1")" 1
chk "成员身上的三个组都没动" "$(membergroups "$EXT2" "$M2")" "$EXPECT"

bot POST "/api/v1/rooms/$R2/access" "$(jq -n --arg g "$G2" '{seeGroups:[$g]}')"
chk "设可见规则引用 G2" "$CODE" 200
bot DELETE "/api/v1/groups/$G2"; chk "可见规则引用 → 409" "$CODE" 409; chk "错误码 err.groupInUse" "$(code)" err.groupInUse
chk "G2 还在" "$(exists "$G2")" 1
chk "成员身上的三个组仍没动" "$(membergroups "$EXT2" "$M2")" "$EXPECT"

bot POST "/api/v1/rooms/$R3/access" "$(jq -n --arg g "$G3" '{peekGroups:[$g]}')"
chk "设看人数规则引用 G3" "$CODE" 200
bot DELETE "/api/v1/groups/$G3"; chk "看人数规则引用 → 409" "$CODE" 409; chk "错误码 err.groupInUse" "$(code)" err.groupInUse
chk "G3 还在" "$(exists "$G3")" 1
chk "成员身上的三个组仍没动" "$(membergroups "$EXT2" "$M2")" "$EXPECT"

echo "===== 令牌权限：只有 members:read → 403 ====="
call owner POST /api/bot-tokens "$(jq -n --arg n "删组只读$N" '{name:$n,scopes:["members:read"]}')"
chk "创建只有 members:read 的令牌" "$CODE" 201
printf '%s' "$BODY" | jq -r '.token' > "$W/readonly.token"
ro DELETE "/api/v1/groups/$G1"
chk "无 members:write → 403" "$CODE" 403
chk "错误码 err.botScope" "$(code)" err.botScope
chk "G1 仍然还在" "$(exists "$G1")" 1

echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
