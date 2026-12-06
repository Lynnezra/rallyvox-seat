#!/usr/bin/env bash
# dev-run-env: ALERT_GROUPS=1
# seat29「按权限组发作战通知」验收（只用试验实例 + 假数据）：
#   目标 = 持有所选组之一的全部成员（含不在线；去掉临时访客与发布者）；空选择 / 不存在的组 400；
#   VP 对未持有的密室组 403 err.alertGroup、持有后成功；CA（非全局）403 err.alertPublish；Bot 不限组；
#   meta / state 出现 alertGroups、/i18n.js 有新文案；组被删后老通知仍带发布时的 groupNames 快照。
source "$(dirname "$0")/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
jqb() { printf '%s' "$BODY" | jq -r "$@"; }
code() { printf '%s' "$BODY" | jq -r '.code // empty' 2>/dev/null; }
state() { call owner GET /api/state; printf '%s' "$BODY" > "$W/state.json"; }
jqs() { jq -r "$@" "$W/state.json"; }
# mk 外部ID 名字 组JSON → 同步成员（角色 member），输出成员 id
mk() { local ext=$1 nm=$2 groups=$3 id
  bot POST /api/v1/members/sync "$(jq -n --arg e "$ext" --arg n "$nm" --argjson g "$groups" '{provider:"eve",externalId:$e,name:$n,role:"member",groups:$g,identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"TST",main:true}]}')"
  id=$(jqb '.member.id'); printf '%s' "$id"; }
# pass 成员id 用户名 口令 → Bot 代设登录名 / 密码（成员在提升身份前设置，不需要管理面开关）
pass() { bot POST /api/v1/members/password "$(jq -n --arg m "$1" --arg u "$2" --arg p "$3" '{memberId:$m,username:$u,password:$p}')"; }

N=$((RANDOM % 900 + 100)); PW="AlertGroups-$N-A!"; TAG="组通知$N"
GA_NAME="甲组$N"; GB_NAME="乙组$N"
echo "===== 准备：两个组、A 两人 / B 一人 / 无组一人 / 密室里的临时访客 ====="
bot POST /api/v1/groups "$(jq -n --arg a "$GA_NAME" --arg b "$GB_NAME" '{groups:[{name:$a},{name:$b}]}')"
chk "Bot 建两个组 → 200" "$CODE" 200
GA=$(jqb --arg n "$GA_NAME" '.groups[]|select(.name==$n)|.id'); GB=$(jqb --arg n "$GB_NAME" '.groups[]|select(.name==$n)|.id')
[ -n "$GA" ] && [ -n "$GB" ] && ok "拿到两个组 id" || bad "组 id 为空"
bot GET /api/v1/meta; ROOM=$(jqb '.rooms[0].id')
A1=$(mk "ga1$N" "甲组一号$N" "[\"$GA\"]"); A2=$(mk "ga2$N" "甲组二号$N" "[\"$GA\"]")
B1=$(mk "gb1$N" "乙组一号$N" "[\"$GB\"]"); C0=$(mk "gc0$N" "无组一人$N" '[]')
chk "同步 4 个成员" "$([ -n "$A1" ] && [ -n "$A2" ] && [ -n "$B1" ] && [ -n "$C0" ] && echo yes)" yes
# 密室只允许甲组进入：甲组因此成为「密室组」；临时访客绑在这个频道里，用来验证通知不收临时访客
call owner POST /api/channels "$(jq -n --arg n "$TAG密室" --arg g "$GA" '{name:$n,hidden:true,allowedGroups:[$g]}')"
chk "建甲组密室 → 200" "$CODE" 200
state; RID=$(jqb --arg n "$TAG密室" '[.rooms[]|select(.name==$n)|.id][0]')
[ -n "$RID" ] && ok "拿到密室 id" || bad "密室 id 为空"
bot POST /api/v1/temp-links "$(jq -n --arg r "$RID" '{roomId:$r,hours:1,label:"组通知访客"}')"
chk "建临时链接 → 201" "$CODE" 201; TL=$(jqb '.link.code')
call guest POST /api/temp-join "$(jq -n --arg c "$TL" --arg n "组通知临时$N" '{code:$c,name:$n}')"
chk "临时访客进入 → 201" "$CODE" 201; TEMP=$(jqb '.member.id')
state; chk "甲组一号不在线" "$(jqs --arg id "$A1" '.members[]|select(.id==$id)|.online')" false

echo "===== 站长按 [A] 发：目标是 A 的两位非访客成员（含不在线），不含无组 / B / 访客 ====="
TITLE_A="按甲组$N"
call owner POST /api/alert "$(jq -n --arg t "$TITLE_A" --arg r "$ROOM" --arg g "$GA" '{title:$t,room:$r,scope:{type:"groups",groups:[$g]}}')"
chk "站长按 [A] → 200" "$CODE" 200; AID=$(jqb '.alert')
state
chk "scope.type=groups" "$(jqs --arg id "$AID" '.alerts[]|select(.id==$id)|.scope.type')" groups
chk "scope.groups=[A]" "$(jqs --arg id "$AID" --arg g "$GA" '(.alerts[]|select(.id==$id)|.scope.groups)==[$g]')" true
chk "scope.groupNames=[发布时的 A 名]" "$(jqs --arg id "$AID" --arg n "$GA_NAME" '(.alerts[]|select(.id==$id)|.scope.groupNames)==[$n]')" true
chk "目标恰好 A1/A2（含离线）" "$(jqs --arg id "$AID" --arg a1 "$A1" --arg a2 "$A2" '((.alerts[]|select(.id==$id)|.targets)|sort)==([$a1,$a2]|sort)')" true
chk "目标人数 2" "$(jqs --arg id "$AID" '.alerts[]|select(.id==$id)|.targets|length')" 2
chk "不含临时访客" "$(jqs --arg id "$AID" --arg m "$TEMP" '(.alerts[]|select(.id==$id)|.targets)|index($m)==null')" true
chk "不含无组的人" "$(jqs --arg id "$AID" --arg m "$C0" '(.alerts[]|select(.id==$id)|.targets)|index($m)==null')" true
chk "不含 B 组的人" "$(jqs --arg id "$AID" --arg m "$B1" '(.alerts[]|select(.id==$id)|.targets)|index($m)==null')" true

echo "===== 站长按 [A,A,B] 发：去重后取并集 A1/A2/B1 ====="
TITLE_AB="按甲甲乙$N"
call owner POST /api/alert "$(jq -n --arg t "$TITLE_AB" --arg r "$ROOM" --arg a "$GA" --arg b "$GB" '{title:$t,room:$r,scope:{type:"groups",groups:[$a,$a,$b]}}')"
chk "站长按 [A,A,B] → 200" "$CODE" 200; AIDAB=$(jqb '.alert')
state
chk "scope.groups 去重为 2 个" "$(jqs --arg id "$AIDAB" '.alerts[]|select(.id==$id)|.scope.groups|length')" 2
chk "scope.groupNames 也是 2 个" "$(jqs --arg id "$AIDAB" '.alerts[]|select(.id==$id)|.scope.groupNames|length')" 2
chk "目标是 A1/A2/B1 的并集" "$(jqs --arg id "$AIDAB" --arg a1 "$A1" --arg a2 "$A2" --arg b1 "$B1" '((.alerts[]|select(.id==$id)|.targets)|sort)==([$a1,$a2,$b1]|sort)')" true

echo "===== 空选择 / 不存在的组 → 400 err.alertScope ====="
call owner POST /api/alert "$(jq -n --arg t "空组$N" --arg r "$ROOM" '{title:$t,room:$r,scope:{type:"groups",groups:[]}}')"
chk "空选择 → 400" "$CODE" 400; chk "错误码 err.alertScope" "$(code)" err.alertScope
call owner POST /api/alert "$(jq -n --arg t "不存在组$N" --arg r "$ROOM" '{title:$t,room:$r,scope:{type:"groups",groups:["00000000-0000-0000-0000-000000000000"]}}')"
chk "不存在的组 → 400" "$CODE" 400; chk "错误码 err.alertScope" "$(code)" err.alertScope
call owner POST /api/alert "$(jq -n --arg t "混合组$N" --arg r "$ROOM" --arg g "$GA" '{title:$t,room:$r,scope:{type:"groups",groups:[$g,"00000000-0000-0000-0000-000000000000"]}}')"
chk "混有不存在的组 → 400" "$CODE" 400; chk "错误码 err.alertScope" "$(code)" err.alertScope

echo "===== Bot API 按组发：actor.id 为空，不限组 ====="
BOT_TITLE="Bot按甲组$N"
bot POST /api/v1/alerts "$(jq -n --arg t "$BOT_TITLE" --arg r "$ROOM" --arg g "$GA" '{title:$t,room:$r,scope:{type:"groups",groups:[$g]}}')"
chk "Bot 按 [A] → 201" "$CODE" 201; BOTID=$(jqb '.alert')
state; chk "Bot 的目标也是 A1/A2" "$(jqs --arg id "$BOTID" --arg a1 "$A1" --arg a2 "$A2" '((.alerts[]|select(.id==$id)|.targets)|sort)==([$a1,$a2]|sort)')" true

echo "===== 标志位与文案（ALERT_GROUPS 打开） ====="
bot GET /api/v1/meta; chk "meta.alertGroups=true" "$(jqb '.alertGroups')" true
chk "meta 没有 botGroupDelete（另一个开关没开）" "$(jqb 'has("botGroupDelete")')" false
state; chk "站长 state.alertGroups=true" "$(jqs '.alertGroups')" true
call plainuser GET /api/state; chk "普通成员 state.alertGroups=true" "$(jqb '.alertGroups')" true
curl -s "$B/i18n.js" > "$W/i18n.js"
chk "/i18n.js 有 app.alert.scope.groups" "$(grep -F -c 'app.alert.scope.groups' "$W/i18n.js")" 1
chk "/i18n.js 有 app.alert.pickGroups" "$(grep -F -c 'app.alert.pickGroups' "$W/i18n.js")" 1
chk "/i18n.js 有 err.alertGroup" "$(grep -F -c 'err.alertGroup' "$W/i18n.js")" 1
chk "/i18n.js 文案是「按小组(权限组)」" "$(grep -F -c '按小组(权限组)' "$W/i18n.js")" 1
chk "/i18n.js 没有 botGroupDelete 文案（开关没开）" "$(grep -F -c 'err.botGroupDelete' "$W/i18n.js")" 0

echo "===== VP：未持有密室组 403 err.alertGroup；持有后成功 ====="
VP=$(mk "gvp$N" "通知副总$N" '[]')
pass "$VP" "gvp$N" "$PW"; chk "给 VP 预设密码" "$CODE" 200
call owner POST /api/role "$(jq -n --arg m "$VP" '{member:$m,role:"vp"}')"; chk "提升 VP" "$CODE" 200
call vp POST /api/login "$(jq -n --arg u "gvp$N" --arg p "$PW" '{username:$u,password:$p}')"; chk "VP 登录" "$CODE" 200
call vp POST /api/alert "$(jq -n --arg t "VP未持有$N" --arg r "$ROOM" --arg g "$GA" '{title:$t,room:$r,scope:{type:"groups",groups:[$g]}}')"
chk "VP 选未持有的密室组 → 403" "$CODE" 403; chk "错误码 err.alertGroup" "$(code)" err.alertGroup
call owner POST /api/member-groups "$(jq -n --arg m "$VP" --arg g "$GA" '{member:$m,groups:[$g]}')"
chk "站长把 A 分给 VP" "$CODE" 200
call vp POST /api/alert "$(jq -n --arg t "VP持有$N" --arg r "$ROOM" --arg g "$GA" '{title:$t,room:$r,scope:{type:"groups",groups:[$g]}}')"
chk "VP 持有密室组后 → 200" "$CODE" 200

echo "===== CA（非全局）按组发 → 403 err.alertPublish ====="
CA=$(mk "gca$N" "通知频道管理$N" '[]')
pass "$CA" "gca$N" "$PW"; chk "给 CA 预设密码" "$CODE" 200
bot GET /api/v1/meta; CASC=$(jqb '[.rooms[]|select(.parent==null and .id!="lobby")][0].id')
call owner POST /api/role "$(jq -n --arg m "$CA" --arg s "$CASC" '{member:$m,role:"ca",scope:$s}')"; chk "提升 CA 并设管辖频道" "$CODE" 200
call ca POST /api/login "$(jq -n --arg u "gca$N" --arg p "$PW" '{username:$u,password:$p}')"; chk "CA 登录" "$CODE" 200
call ca POST /api/alert "$(jq -n --arg t "CA按组$N" --arg r "$CASC" --arg g "$GB" '{title:$t,room:$r,scope:{type:"groups",groups:[$g]}}')"
chk "CA 按组发 → 403" "$CODE" 403; chk "错误码 err.alertPublish" "$(code)" err.alertPublish

echo "===== 删掉组 A 后，老通知的 scope 仍带发布时的组名快照 ====="
bot POST "/api/v1/rooms/$RID/access" '{"allowedGroups":[]}'; chk "先解除密室的 A 组引用" "$CODE" 200
call owner POST /api/guild-groups "$(jq -n --arg i "$GA" '{delete:$i}')"; chk "网页删组 A → 200" "$CODE" 200
state; chk "组 A 已从 state.groups 消失" "$(jqs --arg i "$GA" '[.groups[]|select(.id==$i)]|length')" 0
chk "老通知 scope.type 仍是 groups" "$(jqs --arg id "$AID" '.alerts[]|select(.id==$id)|.scope.type')" groups
chk "老通知 scope.groupNames 仍是快照名" "$(jqs --arg id "$AID" --arg n "$GA_NAME" '(.alerts[]|select(.id==$id)|.scope.groupNames)==[$n]')" true

echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
