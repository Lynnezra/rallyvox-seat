#!/usr/bin/env bash
# POST /api/v1/groups：外部系统批量创建 / 改名横向频道权限组（只用试验实例 + 假数据）。
# 契约（上游 v0.7.0 §3.13）：{groups:[{name}|{id,name}]} → 200 {groups:[{id,name}],created,renamed}；
# 按名字（不分大小写）幂等；名称 1–20 字（超出截断）；改名撞名 409 err.groupDuplicate、id 不存在 404 err.groupMissing、
# 超过 100 个组 409 err.groupLimit、空名 400 err.groupName；整批校验通过才写库。旧的 {names}/{name}/{rename} 已作废。
# 前提：已跑过 bootstrap.sh（有 owner.jar 站长会话与 bot.token）。
source "${1:-$(dirname "$0")}/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
jqb() { printf "%s" "$BODY" | jq -r "$@"; }
code() { printf '%s' "$BODY" | jq -r '.code // empty' 2>/dev/null; }
gid() { printf '%s' "$BODY" | jq -r --arg n "$1" '.groups[]|select(.name==$n)|.id'; }

N=$((RANDOM % 900 + 100)); TAG="测$N"
G1="${TAG}无畏组"; G2="${TAG}FC"; G3="${TAG}总监"
echo "== 批量创建（groups:[{name}...]）=="
bot POST /api/v1/groups "$(jq -n --arg a "$G1" --arg b "$G2" --arg c "$G3" '{groups:[{name:$a},{name:$b},{name:$c}]}')"
chk "返回 200" "$CODE" 200
chk "created=3" "$(jqb '.created')" 3
chk "renamed=0" "$(jqb '.renamed')" 0
ID1=$(gid "$G1"); ID2=$(gid "$G2"); ID3=$(gid "$G3")
chk "返回新建的组（1/3）" "$([ -n "$ID1" ] && echo yes)" yes
chk "返回新建的组（2/3）" "$([ -n "$ID2" ] && echo yes)" yes
chk "返回新建的组（3/3）" "$([ -n "$ID3" ] && echo yes)" yes

echo "== 幂等：同名（含大小写不同）不重复建 =="
bot POST /api/v1/groups "$(jq -n --arg a "$G1" --arg b "$(printf '%s' "$G2" | tr 'A-Z' 'a-z')" '{groups:[{name:$a},{name:$b}]}')"
chk "全是已有 → 200" "$CODE" 200
chk "created=0" "$(jqb '.created')" 0
chk "renamed=0" "$(jqb '.renamed')" 0
chk "返回的是原来的 id（1/2）" "$(gid "$G1")" "$ID1"
chk "返回的是原来的 id（2/2）" "$(gid "$G2")" "$ID2"

echo "== 单项写法 + 名字规则 =="
bot POST /api/v1/groups "$(jq -n --arg a "${TAG}补损" '{groups:[{name:$a}]}')"; chk "单项创建 → 200" "$CODE" 200; chk "created=1" "$(jqb '.created')" 1
ID4=$(gid "${TAG}补损")
LONG="一二三四五六七八九十一二三四五六七八九十甲乙丙$N"
EXPECT_NAME=$(jq -n --arg n "$LONG" -r '$n[0:20]')
bot POST /api/v1/groups "$(jq -n --arg a "$LONG" '{groups:[{name:$a}]}')"; chk "超过 20 字 → 200" "$CODE" 200
chk "截到 20 字" "$(jqb --arg n "$EXPECT_NAME" '[.groups[]|select(.name==$n)]|length')" 1
ID5=$(gid "$EXPECT_NAME")
bot POST /api/v1/groups '{"groups":[{"name":"   "}]}'; chk "空名字 400" "$CODE" 400; chk "错误码" "$(code)" err.groupName
bot POST /api/v1/groups '{"groups":[]}'; chk "空数组 400" "$CODE" 400
bot POST /api/v1/groups '{}'; chk "缺参数 400" "$CODE" 400

echo "== 整批校验通过才写库（原子性）=="
ATOMIC="${TAG}原子组"
bot POST /api/v1/groups "$(jq -n --arg a "$ATOMIC" '{groups:[{name:$a},{id:"no-such-id",name:"不会写入"}]}')"
chk "批里有一个不存在的 id → 404" "$CODE" 404; chk "错误码" "$(code)" err.groupMissing
bot GET /api/v1/meta; chk "同批前面的新建没有落库" "$(jqb --arg a "$ATOMIC" '[.groups[]|select(.name==$a)]|length')" 0

echo "== meta 里能看到 =="
bot GET /api/v1/meta; chk "meta 含新建的组" "$(jqb --arg i "$ID1" '[.groups[]|select(.id==$i)]|length')" 1

echo "== 改名（{id,name}）=="
bot POST /api/v1/groups "$(jq -n --arg i "$ID2" --arg n "${TAG}战斗指挥" '{groups:[{id:$i,name:$n}]}')"
chk "改名 200" "$CODE" 200; chk "renamed=1" "$(jqb '.renamed')" 1; chk "created=0" "$(jqb '.created')" 0
chk "返回改名后的名字" "$(gid "${TAG}战斗指挥")" "$ID2"
bot POST /api/v1/groups "$(jq -n --arg i "$ID3" --arg n "${TAG}战斗指挥" '{groups:[{id:$i,name:$n}]}')"; chk "改成已有的名字 409" "$CODE" 409; chk "错误码" "$(code)" err.groupDuplicate
bot POST /api/v1/groups '{"groups":[{"id":"no-such-id","name":"x"}]}'; chk "不存在的组 404" "$CODE" 404; chk "错误码" "$(code)" err.groupMissing

echo "== 能分配给成员（sync 的 groups 要求组已存在）=="
EXT=$((7000000 + N)); bot POST /api/v1/members/sync "$(jq -n --arg e "$EXT" --arg g1 "$ID1" --arg g4 "$ID4" '{provider:"eve",externalId:$e,name:"权限组测试",role:"member",groups:[$g1,$g4],identities:[{provider:"eve",id:$e,name:"pilot",main:true}]}')"
chk "带组同步成功" "$CODE" 201
MID=$(jqb '.member.id'); chk "成员拿到两个组" "$(jqb '.member.groups|length')" 2

echo "== 数量上限（每社区最多 100 个）=="
bot GET /api/v1/meta; HAVE=$(jqb '.groups|length'); NEED=$((100 - HAVE))
if [ "$NEED" -gt 0 ]; then
  bot POST /api/v1/groups "$(jq -n --argjson k "$NEED" --arg t "$TAG" '{groups:[range($k)|{name:"\($t)填\(.)"}]}')"
  chk "补满到 100 个 → 200" "$CODE" 200
  chk "created=缺少的数量" "$(jqb '.created')" "$NEED"
fi
bot GET /api/v1/meta; chk "组数到 100" "$(jqb '.groups|length')" 100
bot POST /api/v1/groups "$(jq -n --arg t "$TAG" '{groups:[{name:"\($t)第101个"}]}')"; chk "第 101 个 409" "$CODE" 409
chk "错误码" "$(code)" err.groupLimit
bot GET /api/v1/meta; chk "超限失败后组数不变" "$(jqb '.groups|length')" 100

echo "== 清理：移出测试成员，并用站长身份删掉本次建的组 =="
bot DELETE "/api/v1/members/$MID" >/dev/null 2>&1
bot GET /api/v1/meta
for groupid in $(jqb --arg t "$TAG" '.groups[]|select(.name|startswith($t) or startswith("一二三四五六七八九十一二三四五六七八九十"))|.id'); do call owner POST /api/guild-groups "$(jq -n --arg i "$groupid" '{delete:$i}')"; done
bot GET /api/v1/meta; echo "  清理后剩余权限组: $(jqb '.groups|length') 个"
exit $FAIL
