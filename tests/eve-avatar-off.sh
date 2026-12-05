#!/usr/bin/env bash
# EVE_AVATAR 关闭（默认，本脚本不设新开关）：带 EVE 主角色的成员头像仍是 null（自己上传才是普通文件 id）；/files/eve-… → 404；
# account.avatarManaged=false；用该账号上传头像照常（200，之后 avatar 是普通文件 id、/files/<id> 能取回）。
source "$(dirname "$0")/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
jqb() { printf '%s' "$BODY" | jq -r "$@"; }
N=$((RANDOM % 900 + 100)); E=$((25000 + N)); U="offa$N"; PW="Off-Avatar-$N-A!"
bot POST /api/v1/members/sync "$(jq -n --arg e "$E" --arg n "关闭头像$N" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"OFF",main:true}]}')"
MID=$(jqb '.member.id'); [ -n "$MID" ] && [ "$MID" != null ] || { bad "同步成员失败（HTTP $CODE）"; exit 1; }
bot POST /api/v1/members/password "$(jq -n --arg m "$MID" --arg u "$U" --arg p "$PW" '{memberId:$m,username:$u,password:$p}')"; chk "给成员设密码" "$CODE" 200

call off POST /api/login "$(jq -n --arg u "$U" --arg p "$PW" '{username:$u,password:$p}')"; chk "登录" "$CODE" 200
call off GET /api/state
chk "成员视图里 avatar 为 null" "$(jqb ".members[]|select(.id==\"$MID\")|.avatar")" null
chk "account.avatarManaged=false" "$(jqb '.account.avatarManaged')" false

call anon GET /files/eve-whatever; chk "/files/eve-whatever → 404" "$CODE" 404

B64="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
call off POST /api/upload "$(jq -n --arg d "data:image/png;base64,$B64" '{purpose:"avatar",data:$d}')"
chk "上传头像 → 200" "$CODE" 200
FID=$(jqb '.account.avatar')
chk "avatar 变成普通文件 id（非 eve-、非 null）" "$(printf '%s' "$FID" | grep -c '^eve-' )" 0
[ "$FID" != null ] && [ -n "$FID" ] && ok "avatar 非空" || { bad "avatar 为空"; FID=""; }
if [ -n "$FID" ] && [ "$FID" != null ]; then
  call anon GET "/files/$FID"; chk "/files/<id> 能取回 → 200" "$CODE" 200
fi

echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
