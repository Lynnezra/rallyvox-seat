#!/usr/bin/env bash
# dev-run-env: ALERT_FORWARD=1
# seat22-A「全开」验收：ALERT_FORWARD=1 时，勾了外推（external:true）的作战通知被记下来，经 GET /api/v1/alerts（ops:read）拉取。
#   覆盖：meta / state 的 alertForward=true（全局字段）；只含 A、C 且按 at 从旧到新、字段齐全、B 不出现；since / limit 过滤与校验（limit=0 / since=abc → 400 err.params）；
#   无 ops:read 令牌 → 403 err.botScope；网页端视图不含 external；站长网页 POST /api/alert 也记；无 MA 权限（CA）发 external 仍 403 err.alertExternal。
source "$(dirname "$0")/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
jqb() { printf '%s' "$BODY" | jq -r "$@"; }
# bot2：只有 alerts:write、没有 ops:read 的令牌
bot2() { local m=$1 p=$2 d=${3:-} out; out=$(curl -s -m 20 -H "Authorization: Bearer $(cat "$W/alertsonly.token")" -X "$m" ${d:+-H 'Content-Type: application/json' -d "$d"} -w '\n%{http_code}' "$B$p"); CODE=${out##*$'\n'}; BODY=${out%$'\n'*}; }
N=$((RANDOM % 900 + 100)); A_TITLE="集结作战$N"; B_TITLE="普通通知B$N"; C_TITLE="紧急集合$N"
FUTURE=$(node -e 'console.log(Date.now()+3600000)')

echo "===== 开关：meta 与 /api/state（全局字段，站长与普通成员一致） ====="
bot GET /api/v1/meta; chk "GET /api/v1/meta" "$CODE" 200; chk "meta.alertForward=true" "$(jqb '.alertForward')" true
call owner GET /api/state; chk "站长 state.alertForward=true" "$(jqb '.alertForward')" true
call plainuser GET /api/state; chk "普通成员 state.alertForward=true" "$(jqb '.alertForward')" true

echo "===== 发三条通知：A(external+频道)、B(无 external)、C(external+urgent+将来) ====="
ROOM=$(jqb '.rooms[0].id'); ROOM2=$(jqb '.rooms[1].id'); ROOM2_NUM=$(jqb '.rooms[1].num')
bot POST /api/v1/alerts "$(jq -n --arg t "$A_TITLE" --arg r "$ROOM2" --arg n "A的备注$N" '{title:$t,room:$r,note:$n,external:true}')"
chk "A → 201" "$CODE" 201; AID=$(jqb '.alert')
bot POST /api/v1/alerts "$(jq -n --arg t "$B_TITLE" --arg r "$ROOM" '{title:$t,room:$r}')"
chk "B → 201" "$CODE" 201
bot POST /api/v1/alerts "$(jq -n --arg t "$C_TITLE" --arg r "$ROOM" --argjson s "$FUTURE" '{title:$t,room:$r,level:"urgent",startAt:$s,external:true}')"
chk "C → 201" "$CODE" 201; CID=$(jqb '.alert')

echo "===== GET /api/v1/alerts?since=0：只含 A、C，按 at 从旧到新，字段齐全 ====="
bot GET "/api/v1/alerts?since=0"; chk "GET /api/v1/alerts" "$CODE" 200
chk "enabled=true" "$(jqb '.enabled')" true
chk "共 2 条" "$(jqb '.alerts|length')" 2
chk "第 0 条是 A" "$(jqb '.alerts[0].title')" "$A_TITLE"
chk "第 1 条是 C" "$(jqb '.alerts[1].title')" "$C_TITLE"
chk "B 不出现" "$(jqb --arg t "$B_TITLE" '[.alerts[].title]|map(select(.==$t))|length')" 0
A_AT=$(jqb '.alerts[0].at'); C_AT=$(jqb '.alerts[1].at')
chk "A.id 是字符串" "$(jqb '.alerts[0].id|type')" string
chk "A.id 与发布返回一致" "$(jqb '.alerts[0].id')" "$AID"
chk "A.at 是数字" "$(jqb '.alerts[0].at|type')" number
chk "A.startAt 是数字" "$(jqb '.alerts[0].startAt|type')" number
chk "A.level=normal" "$(jqb '.alerts[0].level')" normal
chk "A.title" "$(jqb '.alerts[0].title')" "$A_TITLE"
chk "A.note" "$(jqb '.alerts[0].note')" "A的备注$N"
chk "A.byName 是字符串" "$(jqb '.alerts[0].byName|type')" string
chk "A.room.id" "$(jqb '.alerts[0].room.id')" "$ROOM2"
chk "A.room.name 是字符串" "$(jqb '.alerts[0].room.name|type')" string
chk "A.room.num 是数字" "$(jqb '.alerts[0].room.num|type')" number
chk "A.room.num" "$(jqb '.alerts[0].room.num')" "$ROOM2_NUM"
chk "A.scope.type" "$(jqb '.alerts[0].scope.type')" all
chk "A.targets 是数字" "$(jqb '.alerts[0].targets|type')" number
chk "C.level=urgent" "$(jqb '.alerts[1].level')" urgent
chk "C.startAt=将来时间" "$(jqb '.alerts[1].startAt')" "$FUTURE"
chk "C.room 是对象" "$(jqb '.alerts[1].room|type')" object

echo "===== since / limit 过滤与校验 ====="
bot GET "/api/v1/alerts?since=$A_AT"; chk "since=A.at 只剩 1 条" "$(jqb '.alerts|length')" 1
chk "剩下的是 C" "$(jqb '.alerts[0].title')" "$C_TITLE"
bot GET "/api/v1/alerts?since=$C_AT"; chk "since=C.at 为空" "$(jqb '.alerts|length')" 0
bot GET "/api/v1/alerts?limit=1"; chk "limit=1 只返回 1 条" "$(jqb '.alerts|length')" 1
chk "最旧一条是 A" "$(jqb '.alerts[0].title')" "$A_TITLE"
bot GET "/api/v1/alerts?limit=0"; chk "limit=0 → 400" "$CODE" 400; chk "错误码 err.params" "$(jqb '.code')" err.params
bot GET "/api/v1/alerts?since=abc"; chk "since=abc → 400" "$CODE" 400; chk "错误码 err.params" "$(jqb '.code')" err.params

echo "===== 令牌权限：没有 ops:read → 403 err.botScope ====="
call owner POST /api/bot-tokens '{"name":"seat-alertsonly","scopes":["alerts:write"]}'; chk "创建只有 alerts:write 的令牌" "$CODE" 201
printf '%s' "$BODY" | jq -r '.token' > "$W/alertsonly.token"
bot2 GET "/api/v1/alerts?since=0"; chk "无 ops:read → 403" "$CODE" 403; chk "错误码 err.botScope" "$(jqb '.code')" err.botScope

echo "===== 网页端视图：站长 /api/state 的 alerts 里不含 external ====="
call owner GET /api/state; chk "站长 GET /api/state" "$CODE" 200
chk "alerts 里没有任何 external 字段" "$(jqb '[.alerts[]|has("external")]|any')" false

echo "===== 站长网页 POST /api/alert 发 external:true 也被记下来 ====="
call owner POST /api/alert "$(jq -n --arg t "站长外推$N" --arg r "$ROOM" '{title:$t,room:$r,scope:{type:"all"},external:true}')"
chk "站长 POST /api/alert → 200" "$CODE" 200
OID=$(jqb '.alert')
bot GET "/api/v1/alerts?since=0"
chk "站长发的也被记下来" "$(jqb --arg id "$OID" '[.alerts[]|select(.id==$id)]|length')" 1

echo "===== 无 MA 权限（CA）发 external 仍 403 err.alertExternal ====="
bot POST /api/v1/members/sync "$(jq -n --arg e "$((30000+N))" --arg n "频道管理$N" --arg r "ca" --arg s "teams" '{provider:"eve",externalId:$e,name:$n,role:$r,scope:$s,identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"TST",main:true}]}')"
chk "同步 CA → 201" "$CODE" 201
CAID=$(jqb '.member.id'); CA_U="ca$N"; CA_PW="Ca-Pass-$N-A!"
bot POST /api/v1/members/password "$(jq -n --arg m "$CAID" --arg u "$CA_U" --arg p "$CA_PW" '{memberId:$m,username:$u,password:$p}')"
chk "给 CA 设密码" "$CODE" 200
call ca POST /api/login "$(jq -n --arg u "$CA_U" --arg p "$CA_PW" '{username:$u,password:$p}')"; chk "CA 登录" "$CODE" 200
call ca POST /api/alert "$(jq -n --arg t "CA外推$N" --arg r "teams" '{title:$t,room:$r,scope:{type:"rooms",rooms:["teams"]},external:true}')"
chk "CA 发 external → 403" "$CODE" 403; chk "错误码 err.alertExternal" "$(jqb '.code')" err.alertExternal

echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
