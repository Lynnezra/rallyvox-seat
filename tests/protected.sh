#!/usr/bin/env bash
# dev-run-env: BOT_MANAGE_PROTECTED=1 EXTERNAL_PASSWORD_ONLY=1
# seat13-A 的「全开」验收：SeAT 全权管理 OW / VP / MA 与所有人的密码。
# 令牌权限（members:admin）、给 VP / MA / 非站长 OW 设密码、sync 任命 / 撤换 VP 与 MA（manageProtected 三重门槛 + vp 上限 + 批量）、
# POST /api/v1/guild/owner（幂等 / 并发 / 限流 / 日志）、EXTERNAL_PASSWORD_ONLY（外部账号锁定、手工账号不受影响）。
# 只用试验实例 + 假数据。
source "${1:-$(dirname "$0")}/lib.sh"
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
jqb() { printf '%s' "$BODY" | jq -r "$@"; }
FAIL=0
N=$((RANDOM % 900 + 100)); PW="Good-Pass-$N-A!"; PW2="Good-Pass-$N-B!"
# botadmin：带 members:admin 的令牌（受保护操作）；botow：另一个带 members:admin 的令牌（专门跑 OW 任命与限流，额度互不干扰）
botadmin() { local m=$1 p=$2 d=${3:-} out; out=$(curl -s -m 20 -H "Authorization: Bearer $(cat "$W/botadmin.token")" -X "$m" ${d:+-H 'Content-Type: application/json' -d "$d"} -w '\n%{http_code}' "$B$p"); CODE=${out##*$'\n'}; BODY=${out%$'\n'*}; }
botow()    { local m=$1 p=$2 d=${3:-} out; out=$(curl -s -m 20 -H "Authorization: Bearer $(cat "$W/botow.token")" -X "$m" ${d:+-H 'Content-Type: application/json' -d "$d"} -w '\n%{http_code}' "$B$p"); CODE=${out##*$'\n'}; BODY=${out%$'\n'*}; }
mk() { # mk EXT 名字 → 同步一个普通成员（带 EVE 身份），输出成员 id
  bot POST /api/v1/members/sync "$(jq -n --arg e "$1" --arg n "$2" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"TST",main:true}]}')"
  jqb '.member.id'
}
roleof() { bot GET /api/v1/members; printf '%s' "$BODY" | jq -r --arg id "$1" '.members[]|select(.id==$id)|.role'; }
haslog() { botadmin GET "/api/v1/logs?limit=200"; jqb --arg c "$1" '[.logs[]|select(.actionCode==$c)]|length|if .>0 then "有" else "无" end'; }

echo "===== 准备：两个带 members:admin 的令牌 ====="
call owner POST /api/bot-tokens '{"name":"seat-admin","scopes":["members:read","members:write","members:admin","audit:read"]}'; chk "创建 seat-admin" "$CODE" 201
printf '%s' "$BODY" | jq -r '.token' > "$W/botadmin.token"
call owner POST /api/bot-tokens '{"name":"seat-owtest","scopes":["members:read","members:write","members:admin"]}'; chk "创建 seat-owtest" "$CODE" 201
printf '%s' "$BODY" | jq -r '.token' > "$W/botow.token"

echo "===== 令牌权限：没有 members:admin 的令牌做受保护操作 → 403 err.botScope ====="
VP=$(mk "pv$N" "受保护VP$N"); call owner POST /api/role "$(jq -n --arg m "$VP" '{member:$m,role:"vp"}')"; chk "提拔 VP" "$CODE" 200
bot POST /api/v1/members/password "$(jq -n --arg m "$VP" '{memberId:$m,password:"'"$PW"'"}')"; chk "无 admin 令牌给 VP 设密码" "$CODE" 403; chk "错误码" "$(jqb '.code')" err.botScope
bot POST /api/v1/members/sync "$(jq -n --arg e "pv$N" '{provider:"eve",externalId:$e,role:"vp",manageProtected:true}')"; chk "无 admin 令牌 sync 带 manageProtected" "$CODE" 403; chk "错误码" "$(jqb '.code')" err.botScope
bot POST /api/v1/guild/owner "$(jq -n --arg m "$VP" '{memberId:$m}')"; chk "无 admin 令牌任命 OW" "$CODE" 403; chk "错误码" "$(jqb '.code')" err.botScope

echo "===== 给 VP / MA 设密码成功（旧会话失效、不回显、日志动作） ====="
botadmin POST /api/v1/members/password "$(jq -n --arg m "$VP" --arg u "vpu$N" --arg p "$PW" '{memberId:$m,username:$u,password:$p}')"; chk "给 VP 设密码 → 200" "$CODE" 200; chk "回显用户名" "$(jqb '.username')" "vpu$N"
chk "响应里不含口令" "$(printf '%s' "$BODY" | grep -c "$PW")" 0
call vp1 POST /api/login "$(jq -n --arg u "vpu$N" --arg p "$PW" '{username:$u,password:$p}')"; chk "用新口令登录 → 200" "$CODE" 200
call vp1 POST /api/bot-tokens '{"name":"vp-normal","scopes":["members:read"]}'; chk "VP 创建普通令牌 → 403" "$CODE" 403; chk "错误码" "$(jqb '.code')" err.botTokenOwner
MA=$(mk "pm$N" "受保护MA$N"); call owner POST /api/role "$(jq -n --arg m "$MA" '{member:$m,role:"ma"}')"; chk "提拔 MA" "$CODE" 200
botadmin POST /api/v1/members/password "$(jq -n --arg m "$MA" --arg u "mau$N" --arg p "$PW" '{memberId:$m,username:$u,password:$p}')"; chk "给 MA 设密码 → 200" "$CODE" 200
chk "日志动作 log.botSetPasswordProtected" "$(haslog log.botSetPasswordProtected)" 有
botadmin GET "/api/v1/logs?limit=200"; chk "日志里不含口令" "$(printf '%s' "$BODY" | grep -c "$PW")" 0
botadmin GET /api/v1/meta; OWID=$(jqb '.ownerId')
botadmin POST /api/v1/members/password "$(jq -n --arg m "$OWID" '{memberId:$m,password:"'"$PW"'"}')"; chk "OW 是站长账号 → 403" "$CODE" 403; chk "错误码" "$(jqb '.code')" err.botCrossGuild

echo "===== POST /api/v1/guild/owner ====="
botadmin GET /api/v1/meta; OLD_OW=$(jqb '.ownerId')
NEWOW=$(mk "ow$N" "新OW$N")
botow POST /api/v1/guild/owner "$(jq -n --arg m "$NEWOW" '{memberId:$m}')"; chk "任命 OW 成功" "$CODE" 200; chk "返回 ownerId" "$(jqb '.ownerId')" "$NEWOW"
botadmin GET /api/v1/meta; chk "meta.ownerId 更新" "$(jqb '.ownerId')" "$NEWOW"
chk "新 OW 角色为 owner" "$(roleof "$NEWOW")" owner
chk "原 OW 降为 vp" "$(roleof "$OLD_OW")" vp
botow POST /api/v1/guild/owner "$(jq -n --arg m "$NEWOW" '{memberId:$m}')"; chk "目标已是 OW → unchanged" "$(jqb '.unchanged')" true
botow POST /api/v1/guild/owner '{"memberId":"00000000-0000-0000-0000-000000000000"}'; chk "目标不存在 → 400" "$CODE" 400; chk "错误码" "$(jqb '.code')" err.transferTarget
bot POST /api/v1/temp-links '{"roomId":"lobby","hours":1,"label":"t"}'; TL=$(jqb '.link.code')
call guest POST /api/temp-join "$(jq -n --arg c "$TL" '{code:$c,name:"临时访客"}')"; TEMPID=$(jqb '.member.id')
botow POST /api/v1/guild/owner "$(jq -n --arg m "$TEMPID" '{memberId:$m}')"; chk "临时访客 → 400" "$CODE" 400; chk "错误码" "$(jqb '.code')" err.transferTarget
OTHER=$(mk "ot$N" "另一个目标$N")
botow POST /api/v1/guild/owner "$(jq -n --arg m "$OTHER" --arg e "stale-$N" '{memberId:$m,expectedOwnerId:$e}')"; chk "expectedOwnerId 不符 → 409" "$CODE" 409; chk "错误码" "$(jqb '.code')" err.ownerChanged
chk "日志动作 log.botTransferOwner" "$(haslog log.botTransferOwner)" 有
botadmin POST /api/v1/members/password "$(jq -n --arg m "$NEWOW" --arg u "owu$N" --arg p "$PW2" '{memberId:$m,username:$u,password:$p}')"; chk "非站长 OW 设密码 → 200" "$CODE" 200

echo "===== sync 任命 / 撤换 VP 与 MA（三重门槛） ====="
M1=$(mk "m1$N" "同步成员1$N")
botadmin POST /api/v1/members/sync "$(jq -n --arg e "m1$N" '{provider:"eve",externalId:$e,role:"vp",manageProtected:true}')"; chk "普通成员升 VP" "$(jqb '.member.role')" vp
M2=$(mk "m2$N" "同步成员2$N")
botadmin POST /api/v1/members/sync "$(jq -n --arg e "m2$N" '{provider:"eve",externalId:$e,role:"vp",manageProtected:true}')"; chk "第 4 个 VP → 409" "$CODE" 409; chk "错误码" "$(jqb '.code')" err.vpLimit
botadmin POST /api/v1/members/sync "$(jq -n --arg e "pm$N" '{provider:"eve",externalId:$e,role:"member",manageProtected:true}')"; chk "MA 降回 member" "$(jqb '.member.role')" member
botadmin POST /api/v1/members/sync "$(jq -n --arg e "pv$N" '{provider:"eve",externalId:$e,role:"member"}')"; chk "不带 manageProtected 改 VP：protected" "$(jqb '.protected')" true; chk "VP 角色不变" "$(jqb '.member.role')" vp
botadmin POST /api/v1/members/sync "$(jq -n --arg e "m2$N" '{provider:"eve",externalId:$e,role:"ma"}')"; chk "不带 manageProtected 授予 ma 仍 400" "$CODE" 400
botadmin POST /api/v1/members/sync "$(jq -n --arg e "m2$N" '{provider:"eve",externalId:$e,role:"owner",manageProtected:true}')"; chk "sync 传 owner → 400" "$CODE" 400
botadmin POST /api/v1/members/sync "$(jq -n --arg e "ow$N" --arg n "新OW改名$N" '{provider:"eve",externalId:$e,role:"member",name:$n,manageProtected:true}')"; chk "对现任 OW 传 member：protected" "$(jqb '.protected')" true; chk "OW 保持 owner" "$(jqb '.member.role')" owner; chk "OW 名字照常刷新" "$(jqb '.member.name')" "新OW改名$N"
chk "日志动作 log.botRoleProtected" "$(haslog log.botRoleProtected)" 有

echo "===== 批量 sync：一条超限不影响其它；无 admin 令牌带 manageProtected → 该条 403 ====="
botadmin POST /api/v1/members/sync-batch "$(jq -n --arg e1 "m2$N" --arg e2 "m4$N" '{members:[{provider:"eve",externalId:$e1,role:"vp",manageProtected:true},{provider:"eve",externalId:$e2,name:"批量成员4",role:"member",identities:[{provider:"eve",id:$e2,name:"pilot4",corpTicker:"TST",main:true}]}]}')"
chk "批量第 0 条超限失败" "$(jqb '.results[0].status')" 409; chk "错误码" "$(jqb '.results[0].code')" err.vpLimit
chk "批量第 1 条成功" "$(jqb '.results[1].ok')" true
bot POST /api/v1/members/sync-batch "$(jq -n --arg e1 "m4$N" '{members:[{provider:"eve",externalId:$e1,role:"vp",manageProtected:true}]}')"
chk "无 admin 令牌批量该条 → 403" "$(jqb '.results[0].status')" 403; chk "错误码" "$(jqb '.results[0].code')" err.botScope

echo "===== EXTERNAL_PASSWORD_ONLY：外部账号锁定、手工账号不受影响 ====="
M3=$(mk "m3$N" "外部账号$N")
botadmin POST /api/v1/members/password "$(jq -n --arg m "$M3" --arg u "ext$N" --arg p "$PW" '{memberId:$m,username:$u,password:$p}')"; chk "给外部账号设密码" "$CODE" 200
call ext POST /api/login "$(jq -n --arg u "ext$N" --arg p "$PW" '{username:$u,password:$p}')"; chk "外部账号登录" "$CODE" 200
call ext GET /api/state; chk "state 里 externalManaged=true" "$(jqb '.account.externalManaged')" true
call ext POST /api/account "$(jq -n --arg u "ext$N" --arg p "$PW2" --arg o "$PW" '{username:$u,password:$p,oldPassword:$o}')"; chk "外部账号改密码 → 403" "$CODE" 403; chk "错误码" "$(jqb '.code')" err.externalManaged
call ext POST /api/account/email-code '{"email":"seat-trial@example.invalid"}'; chk "绑邮箱发码 → 403" "$CODE" 403; chk "错误码" "$(jqb '.code')" err.externalManaged
call ext POST /api/account/change-email-code '{"email":"seat-trial@example.invalid"}'; chk "换邮箱发码 → 403" "$CODE" 403; chk "错误码" "$(jqb '.code')" err.externalManaged
call ext POST /api/account/change-email '{"email":"seat-trial@example.invalid","code":"123456","password":"'"$PW"'"}'; chk "换邮箱 → 403" "$CODE" 403; chk "错误码" "$(jqb '.code')" err.externalManaged
call plainuser POST /api/account "$(jq -n --arg o "Trial-Pass-2026!" --arg p "Trial-Pass-2026-C!" '{password:$p,oldPassword:$o}')"; chk "手工账号改密码 → 200" "$CODE" 200

echo "===== 新建成员直接是 MA（三重门槛放开）：记 log.botRoleProtected，没有「旧身份」 ====="
botadmin GET "/api/v1/logs?limit=500"; BEFORE=$(jqb '[.logs[]|select(.actionCode=="log.botRoleProtected")]|length')
botadmin POST /api/v1/members/sync "$(jq -n --arg e "cm$N" --arg n "直接是MA$N" '{provider:"eve",externalId:$e,name:$n,role:"ma",manageProtected:true,identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"TST",main:true}]}')"
chk "新建成员并直接任命 MA → 201" "$CODE" 201; chk "角色是 ma" "$(jqb '.member.role')" ma
botadmin GET "/api/v1/logs?limit=500"; AFTER=$(jqb '[.logs[]|select(.actionCode=="log.botRoleProtected")]|length')
chk "log.botRoleProtected 多了一条" "$((AFTER - BEFORE))" 1
bot POST /api/v1/members/sync "$(jq -n --arg e "cm$N" --arg n "直接是MA$N" '{provider:"eve",externalId:$e,name:$n,role:"ma",manageProtected:true}')"; chk "无 admin 令牌给这位 MA 同步 → 该条 403（令牌没有 members:admin）" "$CODE" 403

echo "===== 现任 OW 在 sync 里传 role:vp：不因 VP 已满 3 位而报错，且仍是 owner ====="
botadmin POST /api/v1/members/sync "$(jq -n --arg e "ow$N" '{provider:"eve",externalId:$e,role:"vp",manageProtected:true}')"
chk "对现任 OW 传 vp → 200" "$CODE" 200; chk "protected" "$(jqb '.protected')" true; chk "仍是 owner" "$(jqb '.member.role')" owner

echo "===== 受保护操作后，在线的管理层经 SSE 收到 notice（普通成员收不到）====="
curl -sN -m 7 -b "$W/owner.jar" -H "Origin: $B" "$B/events" > "$W/sse-owner.txt" 2>/dev/null & SSE_OWNER=$!
curl -sN -m 7 -b "$W/plainuser.jar" -H "Origin: $B" "$B/events" > "$W/sse-plain.txt" 2>/dev/null & SSE_PLAIN=$!
sleep 1.5
botadmin POST /api/v1/members/sync "$(jq -n --arg e "sse$N" --arg n "通知用MA$N" '{provider:"eve",externalId:$e,name:$n,role:"ma",manageProtected:true,identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"TST",main:true}]}')"
chk "任命一位新 MA → 201" "$CODE" 201
wait "$SSE_OWNER" "$SSE_PLAIN" 2>/dev/null
chk "站长的事件流连上了" "$(grep -c '^: connected' "$W/sse-owner.txt")" 1
chk "站长收到 notice.botRoleProtected" "$(grep -c 'notice.botRoleProtected' "$W/sse-owner.txt")" 1
chk "通知里带了新 MA 的名字" "$(grep 'notice.botRoleProtected' "$W/sse-owner.txt" | grep -c "通知用MA$N")" 1
chk "普通成员的事件流连上了" "$(grep -c '^: connected' "$W/sse-plain.txt")" 1
chk "普通成员收不到 notice.botRoleProtected" "$(grep -c 'notice.botRoleProtected' "$W/sse-plain.txt")" 0

echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
