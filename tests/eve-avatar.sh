#!/usr/bin/env bash
# dev-run-env: EVE_AVATAR=1 EVE_IMAGE_BASE=http://127.0.0.1:38561 EVE_AVATAR_TTL=3
# EVE 主角色肖像当头像：avatar = eve-<账号id>-<10 位十六进制>（不含角色 id）、同源 /files/eve-… 拉图与缓存（新鲜期 / 304 / 失败冷却 / 旧图兜底）、
# 换主角色、受管账号上传头像被拒、非纯数字角色 id 不受管、手工账号不受影响、错误 <v> 与不存在账号。只对 127.0.0.1 上的假数据实例 + 假图片服务。
source "$(dirname "$0")/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
jqb() { printf '%s' "$BODY" | jq -r "$@"; }
N=$((RANDOM % 900 + 100))
IMG=http://127.0.0.1:38561
hits() { curl -s "$IMG/__hits/$1" | jq -r '.hits'; }
reset() { curl -s "$IMG/__reset" >/dev/null; }
mode() { curl -s "$IMG/__mode?fail=$1" >/dev/null; }
fimg() { curl -s "$IMG/characters/$1/portrait?size=128"; }
B64="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="

node "$(dirname "$0")/fake-eve-images.mjs" 38561 > "$W/fake-eve.log" 2>&1 &
IMG_PID=$!
trap 'kill $IMG_PID 2>/dev/null' EXIT
for _ in $(seq 1 50); do curl -fs -m 2 "$IMG/__mode?fail=0" >/dev/null 2>&1 && break; sleep 0.1; done

E1=$((30000 + N)); E2=$((31000 + N)); E3=$((32000 + N)); E4=$((33000 + N))
U1="evea$N"; U2="eveb$N"; PW="Eve-Avatar-$N-A!"
mk() { # mk 标签 角色id 用户名 → 同步 + 设密码，输出成员 id
  local label=$1 ext=$2 uname=$3
  bot POST /api/v1/members/sync "$(jq -n --arg e "$ext" --arg n "头像$label$N" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"EVA",main:true}]}')"
  local id; id=$(printf '%s' "$BODY" | jq -r '.member.id')
  [ -n "$id" ] && [ "$id" != null ] || { bad "同步成员 $label 失败（HTTP $CODE）"; return 1; }
  bot POST /api/v1/members/password "$(jq -n --arg m "$id" --arg u "$uname" --arg p "$PW" '{memberId:$m,username:$u,password:$p}')"
  [ "$CODE" = 200 ] || { bad "给 $label 设密码失败（HTTP $CODE）"; return 1; }
  echo "$id"
}
MA=$(mk A "$E1" "$U1") || exit 1
MB=$(mk B "$E2" "$U2") || exit 1

sleep 6   # 等 warm() 预取跑完（启动后 2 秒、只跑一次）并让它预取的缓存过期（TTL=3s），再 /__reset 归零，计数由脚本自己控制

echo "===== 基本：avatar = eve-<账号id>-<10hex>，不含角色 id；两个观看者成员列表逐字节一致 ====="
call eva POST /api/login "$(jq -n --arg u "$U1" --arg p "$PW" '{username:$u,password:$p}')"; chk "A 登录" "$CODE" 200
call eva GET /api/state
AV=$(jqb ".members[]|select(.id==\"$MA\")|.avatar")
chk "A 的 avatar 形如 eve-<id>-<10hex>" "$(printf '%s' "$AV" | grep -cE "^eve-$MA-[0-9a-f]{10}$")" 1
chk "avatar 字符串不含角色 id $E1" "$(printf '%s' "$AV" | grep -c "$E1")" 0
chk "A 自己的 account.avatarManaged=true" "$(jqb '.account.avatarManaged')" true
printf '%s' "$BODY" | jq -c '.members' > "$W/members-a.json"

call evb POST /api/login "$(jq -n --arg u "$U2" --arg p "$PW" '{username:$u,password:$p}')"; chk "B 登录" "$CODE" 200
call evb GET /api/state
chk "B 看到 A 的 avatar 也是 eve-…" "$(jqb ".members[]|select(.id==\"$MA\")|.avatar")" "$AV"
printf '%s' "$BODY" | jq -c '.members' > "$W/members-b.json"
chk "A、B 看到的成员列表逐字节一致" "$(cmp -s "$W/members-a.json" "$W/members-b.json" && echo 相同 || echo 不同)" 相同

echo "===== /files/<avatar>：无需登录、200、PNG、ETag、max-age=86400、字节一致、304 与缓存 ====="
reset
curl -s -m 10 -D "$W/h1.txt" -o "$W/got.bin" "$B/files/$AV"
chk "/files/<avatar> 无需登录 → 200" "$(awk 'NR==1{print $2}' "$W/h1.txt")" 200
chk "Content-Type 为 image/png" "$(tr -d '\r' < "$W/h1.txt" | grep -i '^Content-Type:' | head -1)" "Content-Type: image/png"
ET=$(tr -d '\r' < "$W/h1.txt" | grep -i '^ETag:' | head -1 | sed 's/^[Ee][Tt][Aa][Gg]: //')
chk "有 ETag" "$([ -n "$ET" ] && echo 有 || echo 无)" 有
chk "Cache-Control 为 public, max-age=86400" "$(tr -d '\r' < "$W/h1.txt" | grep -i '^Cache-Control:' | head -1)" "Cache-Control: public, max-age=86400"
chk "假服务对 $E1 只被 RallyVox 拉了一次" "$(hits "$E1")" 1
fimg "$E1" > "$W/want1.bin"   # 直接向假服务取参考字节（计数 +1，由脚本自己负责）
chk "字节与假服务返回一致" "$(cmp -s "$W/got.bin" "$W/want1.bin" && echo 相同 || echo 不同)" 相同
curl -s -m 10 -o /dev/null -w '%{http_code}' -H "If-None-Match: $ET" "$B/files/$AV" > "$W/c304.txt"
chk "带 If-None-Match 再请求 → 304" "$(cat "$W/c304.txt")" 304
chk "304 后假服务计数不再增加（缓存生效）" "$(hits "$E1")" 2

echo "===== 新鲜期（TTL=3s）过后重拉，计数变 3 ====="
sleep 4
curl -s -m 10 -o /dev/null "$B/files/$AV"
chk "过期后重拉：假服务计数变 3" "$(hits "$E1")" 3

echo "===== fail=1 后过期再取：仍 200（旧图兜底），冷却期内不再打假服务 ====="
mode 1
sleep 4
curl -s -m 10 -o /dev/null -w '%{http_code}' "$B/files/$AV" > "$W/cfail.txt"
chk "fail=1 且过期后取 → 仍 200（旧图兜底）" "$(cat "$W/cfail.txt")" 200
chk "失败重拉让计数 +1（到 4）" "$(hits "$E1")" 4
curl -s -m 10 -o /dev/null -w '%{http_code}' "$B/files/$AV" > "$W/cfail2.txt"
chk "冷却期内再取 → 仍 200" "$(cat "$W/cfail2.txt")" 200
chk "冷却期内不再打假服务（计数仍 4）" "$(hits "$E1")" 4

echo "===== 换主角色（E1 → E3）====="
mode 0
bot POST /api/v1/members/sync "$(jq -n --arg e "$E1" --arg e3 "$E3" '{provider:"eve",externalId:$e,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"EVA",main:false},{provider:"eve",id:$e3,name:"pilot3",corpTicker:"EVA",main:true}]}')"
chk "再次 sync 成功" "$CODE" 200
call eva GET /api/state
AV2=$(jqb ".members[]|select(.id==\"$MA\")|.avatar")
chk "换主角色后 avatar 变化" "$([ "$AV2" != "$AV" ] && echo 变了 || echo 没变)" 变了
chk "新 avatar 仍不含角色 id $E3" "$(printf '%s' "$AV2" | grep -c "$E3")" 0
reset
curl -s -m 10 -D "$W/h2.txt" -o "$W/got2.bin" "$B/files/$AV2"
fimg "$E3" > "$W/want3.bin"
chk "新头像字节 = E3 的图" "$(cmp -s "$W/got2.bin" "$W/want3.bin" && echo 相同 || echo 不同)" 相同
chk "新头像 Cache-Control max-age=86400" "$(tr -d '\r' < "$W/h2.txt" | grep -i '^Cache-Control:' | head -1)" "Cache-Control: public, max-age=86400"
curl -s -m 10 -D "$W/h3.txt" -o "$W/got-old.bin" "$B/files/$AV"
chk "旧 URL 仍 200" "$(awk 'NR==1{print $2}' "$W/h3.txt")" 200
chk "旧 URL 返回当前主角色的图（E3）" "$(cmp -s "$W/got-old.bin" "$W/want3.bin" && echo 相同 || echo 不同)" 相同
chk "旧 URL Cache-Control max-age=60" "$(tr -d '\r' < "$W/h3.txt" | grep -i '^Cache-Control:' | head -1)" "Cache-Control: public, max-age=60"

echo "===== 一次都没成功过的角色：fail=1 → 502 + 失败冷却 ====="
mode 1
bot POST /api/v1/members/sync "$(jq -n --arg e "$E4" --arg n "头像失败$N" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:"pilot",corpTicker:"EVA",main:true}]}')"
MC=$(jqb '.member.id')
call eva GET /api/state
AVC=$(jqb ".members[]|select(.id==\"$MC\")|.avatar")
chk "新成员 avatar 是 eve-…" "$(printf '%s' "$AVC" | grep -cE "^eve-$MC-[0-9a-f]{10}$")" 1
reset
curl -s -m 10 -w '\n%{http_code}' "$B/files/$AVC" > "$W/c1.txt"
chk "一次都没成功过且 fail=1 → 502" "$(tail -1 "$W/c1.txt")" 502
chk "错误码 err.avatarFetch" "$(head -n -1 "$W/c1.txt" | jq -r '.code')" err.avatarFetch
H1=$(hits "$E4")
curl -s -m 10 -w '\n%{http_code}' "$B/files/$AVC" > "$W/c2.txt"
chk "冷却期内第二次请求仍 502" "$(tail -1 "$W/c2.txt")" 502
chk "冷却期内第二次请求不再打假服务（计数不增加）" "$(hits "$E4")" "$H1"

echo "===== 手工账号（无 EVE 身份）不受影响 ====="
mode 0
call plain POST /api/login '{"username":"plainuser","password":"Trial-Pass-2026!"}'; chk "plainuser 登录" "$CODE" 200
call plain POST /api/upload "$(jq -n --arg d "data:image/png;base64,$B64" '{purpose:"avatar",data:$d}')"
chk "手工账号上传头像 → 200" "$CODE" 200
PF=$(jqb '.account.avatar')
chk "手工账号 avatar 是普通文件 id（非 eve-）" "$(printf '%s' "$PF" | grep -c '^eve-')" 0
call anon GET "/files/$PF"; chk "手工账号头像 /files/<id> → 200" "$CODE" 200

echo "===== 受管账号：account.avatarManaged=true、上传头像被拒、chat 不受影响 ====="
call eva POST /api/upload "$(jq -n --arg d "data:image/png;base64,$B64" '{purpose:"avatar",data:$d}')"
chk "受管账号上传头像 → 403" "$CODE" 403
chk "错误码 err.avatarManaged" "$(jqb '.code')" err.avatarManaged
call eva POST /api/upload "$(jq -n --arg d "data:image/png;base64,$B64" '{purpose:"chat",data:$d}')"
chk "受管账号上传聊天图 → 200" "$CODE" 200

echo "===== 非纯数字主角色 id 不受管 ====="
bot POST /api/v1/members/sync "$(jq -n --arg n "非数字$N" '{provider:"eve",externalId:"12ab",name:$n,role:"member",identities:[{provider:"eve",id:"12ab",name:"pilot",corpTicker:"EVA",main:true}]}')"
MD=$(jqb '.member.id')
call eva GET /api/state
chk "非纯数字主角色 id 的成员 avatar 为 null（不受管）" "$(jqb ".members[]|select(.id==\"$MD\")|.avatar")" null

echo "===== 不存在账号 / 错误 <v> ====="
call anon GET /files/eve-nope-0123456789; chk "/files/eve-nope-0123456789 → 404" "$CODE" 404
curl -s -m 10 -D "$W/h4.txt" -o /dev/null "$B/files/eve-$MA-0000000000"
chk "/files/eve-<真id>-错误v → 200" "$(awk 'NR==1{print $2}' "$W/h4.txt")" 200
chk "错误 v 时 Cache-Control max-age=60" "$(tr -d '\r' < "$W/h4.txt" | grep -i '^Cache-Control:' | head -1)" "Cache-Control: public, max-age=60"

echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
