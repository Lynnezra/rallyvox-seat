#!/usr/bin/env bash
# 身份显示名（POST /api/v1/role-names）：外部系统（SeAT）把 OW / VP / … 显示成自己的叫法（只用试验实例 + 假数据）。
# 生效方式：服务端在 /i18n.js 末尾追加 Object.assign(zh / en, …)，没设置时与上游逐字节一致。
# 前提：已跑过 bootstrap.sh（要有 Bot 令牌，含 members:write / audit:read）。
source "${1:-$(dirname "$0")}/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
code() { printf '%s' "$BODY" | jq -r '.code // empty' 2>/dev/null; }
names() { bot GET /api/v1/meta; printf '%s' "$BODY" | jq -cS '.roleNames'; }
ALL_NULL='{"names":{"owner":null,"vp":null,"ma":null,"ca":null,"ca2":null,"member":null,"vip":null,"guest":null}}'
# i18n [If-None-Match]  → 设置 ETAG / ICODE，响应体存 $W/i18n.body
i18n() { curl -s -o "$W/i18n.body" -D "$W/i18n.head" -w '%{http_code}' ${1:+-H "If-None-Match: $1"} "$B/i18n.js" > "$W/i18n.code"; ICODE=$(cat "$W/i18n.code"); ETAG=$(grep -i '^etag:' "$W/i18n.head" | cut -d' ' -f2- | tr -d '\r'); }

echo "===== R1 起点：清空 → 与上游一致 ====="
bot POST /api/v1/role-names "$ALL_NULL"; chk "清空全部" "$CODE" 200
chk "meta.roleNames 为空" "$(names)" '{}'
i18n; E0=$ETAG; chk "/i18n.js" "$ICODE" 200
if grep -q '社区自定义的身份显示名' "$W/i18n.body"; then bad "没设置时不应追加任何内容"; else ok "没设置时不追加内容（与上游一致）"; fi

echo "===== R2 设置五个缩写身份 ====="
bot POST /api/v1/role-names '{"names":{"owner":"admin上级","vp":"总指挥","ma":"mumble管理","ca":"FC","ca2":"瑶光总监"}}'; chk "设置" "$CODE" 200
chk "返回的 roleNames" "$(printf '%s' "$BODY" | jq -cS '.roleNames')" '{"ca":"FC","ca2":"瑶光总监","ma":"mumble管理","owner":"admin上级","vp":"总指挥"}'
chk "meta 读回" "$(names)" '{"ca":"FC","ca2":"瑶光总监","ma":"mumble管理","owner":"admin上级","vp":"总指挥"}'

echo "===== R3 /i18n.js 注入 ====="
i18n; E1=$ETAG; chk "/i18n.js" "$ICODE" 200
grep -q 'Object.assign(zh, labels); Object.assign(en, labels);' "$W/i18n.body" && ok "末尾追加了 Object.assign(zh / en)" || bad "没追加"
for n in admin上级 总指挥 mumble管理 FC 瑶光总监; do grep -q "\"$n\"" "$W/i18n.body" && ok "含「$n」" || bad "缺「$n」"; done
grep -q '"role.owner.short":"admin上级"' "$W/i18n.body" && ok "短名与全名同步（role.owner.short）" || bad "缺 role.owner.short"
if sed -n '/社区自定义的身份显示名/,$p' "$W/i18n.body" | grep -q 'role\.member'; then bad "没设置的身份（member）被误改"; else ok "没设置的身份（member）不被覆盖"; fi
[ "$E0" != "$E1" ] && ok "ETag 随名字变化" || bad "ETag 没变"
cp "$W/i18n.body" "$W/i18n-check.mjs"; node --check "$W/i18n-check.mjs" 2>/dev/null && ok "追加后的模块语法正确（node --check）" || bad "语法错误"
i18n "$E1"; chk "带 If-None-Match 重新验证" "$ICODE" 304

echo "===== R4 局部更新与清除 ====="
bot POST /api/v1/role-names '{"names":{"vp":"总指挥2"}}'; chk "只改 vp" "$CODE" 200
chk "其余保持不变" "$(names)" '{"ca":"FC","ca2":"瑶光总监","ma":"mumble管理","owner":"admin上级","vp":"总指挥2"}'
bot POST /api/v1/role-names '{"names":{"ca2":"","ca":null}}'; chk "空字符串 / null 清除" "$CODE" 200
chk "清除后" "$(names)" '{"ma":"mumble管理","owner":"admin上级","vp":"总指挥2"}'
bot POST /api/v1/role-names '{"names":{"vp":"总指挥2"}}'; chk "重复提交相同内容（幂等）" "$CODE" 200

echo "===== R5 校验（失败的请求不改变状态）====="
BEFORE=$(names)
bot POST /api/v1/role-names '{"names":{"boss":"x"}}';        chk "未知身份" "$CODE" 400
bot POST /api/v1/role-names '{"names":{"owner":123}}';       chk "名字不是字符串" "$CODE" 400
bot POST /api/v1/role-names '{}';                            chk "缺 names" "$CODE" 400
bot POST /api/v1/role-names '{"names":["owner"]}';           chk "names 是数组" "$CODE" 400
for x in '<b>x' 'a"b' "a'b" 'a`b' 'a&b' $'a\001b'; do
  bot POST /api/v1/role-names "$(jq -n --arg n "$x" '{names:{owner:$n}}')"; chk "含危险字符「$(printf '%s' "$x" | tr -d '\001')」被拒" "$CODE" 400
done
chk "错误码" "$(code)" err.roleName
bot POST /api/v1/role-names '{"names":{"ca":"FC","ma":"fc"}}'; chk "两个身份重名（不分大小写）" "$CODE" 409; chk "错误码" "$(code)" err.roleNameTaken
bot POST /api/v1/role-names '{"names":{"vp":"会员"}}'; chk "与另一身份正在用的默认名冲突（member 没自定义，仍叫「会员」）" "$CODE" 409
bot POST /api/v1/role-names '{"names":{"vp":"全频道管理员"}}'; chk "与已被自定义覆盖的默认名不冲突（ma 已改名，「全频道管理员」没在用）" "$CODE" 200
bot POST /api/v1/role-names '{"names":{"vp":"总指挥2"}}'
chk "以上失败都没改动状态" "$(names)" "$BEFORE"
LONG=$(printf '长%.0s' $(seq 1 30))
bot POST /api/v1/role-names "$(jq -n --arg n "$LONG" '{names:{guest:$n}}')"; chk "30 字的名字" "$CODE" 200
chk "截到 20 字" "$(printf '%s' "$BODY" | jq -r '.roleNames.guest|length')" 20
bot POST /api/v1/role-names '{"names":{"guest":"  游客甲  "}}'; chk "两端空白被去掉" "$(printf '%s' "$BODY" | jq -r '.roleNames.guest')" "游客甲"

echo "===== R6 鉴权 ====="
curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{"names":{}}' "$B/api/v1/role-names" > "$W/c.txt"; chk "无令牌" "$(cat "$W/c.txt")" 401

echo "===== R7 操作日志 ====="
bot GET '/api/v1/logs'; chk "日志里有「修改身份显示名」" "$(printf '%s' "$BODY" | jq -r '[.logs[]|select(.actionCode=="log.roleNames")]|length > 0')" true

echo "===== R8 恢复 ====="
bot POST /api/v1/role-names "$ALL_NULL"; chk "清空全部" "$CODE" 200
chk "meta.roleNames 为空" "$(names)" '{}'
i18n; chk "ETag 回到初始值（与上游逐字节一致）" "$ETAG" "$E0"
exit $FAIL
