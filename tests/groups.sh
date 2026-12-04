#!/usr/bin/env bash
# POST /api/v1/groups：外部系统创建 / 改名权限组（只用试验实例 + 假数据）。
# 前提：已跑过 bootstrap.sh（有 owner.jar 站长会话与 bot.token）。
source "${1:-$(dirname "$0")}/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
jqb() { printf "%s" "$BODY" | jq -r "$@"; }

N=$((RANDOM % 900 + 100)); TAG="测$N"
G1="${TAG}无畏组"; G2="${TAG}FC"; G3="${TAG}总监"
echo "== 批量创建 =="
bot POST /api/v1/groups "$(jq -n --arg a "$G1" --arg b "$G2" --arg c "$G3" '{names:[$a,$b,$c]}')"
chk "返回 201" "$CODE" 201
chk "三个都是新建" "$(jqb '[.groups[]|select(.created)]|length')" 3
ID1=$(jqb --arg n "$G1" '.groups[0].id'); ID2=$(jqb '.groups[1].id'); ID3=$(jqb '.groups[2].id')
echo "== 幂等：同名（含大小写不同）不重复建 =="
bot POST /api/v1/groups "$(jq -n --arg a "$G1" --arg b "$(printf '%s' "$G2" | tr 'A-Z' 'a-z')" '{names:[$a,$b]}')"
chk "全是已有 → 200" "$CODE" 200
chk "没有新建" "$(jqb '[.groups[]|select(.created)]|length')" 0
chk "返回的是原来的 id" "$(jqb '[.groups[0].id,.groups[1].id]|join(",")')" "$ID1,$ID2"
echo "== 单个 name 的写法 =="
bot POST /api/v1/groups "$(jq -n --arg a "${TAG}补损" '{name:$a}')"; chk "name 单个创建" "$CODE" 201
ID4=$(jqb '.groups[0].id')
echo "== 名字规则 =="
LONG="一二三四五六七八九十一二三四五六七八九十甲乙丙$N"
bot POST /api/v1/groups "$(jq -n --arg a "$LONG" '{name:$a}')"; chk "超过 20 字截到 20" "$(jqb '.groups[0].name|length')" 20
ID5=$(jqb '.groups[0].id')
bot POST /api/v1/groups '{"name":"   "}'; chk "空名字 400" "$CODE" 400
bot POST /api/v1/groups '{}'; chk "缺参数 400" "$CODE" 400
echo "== meta 里能看到 =="
bot GET /api/v1/meta; chk "meta 含新建的组" "$(jqb --arg i "$ID1" '[.groups[]|select(.id==$i)]|length')" 1
echo "== 改名 =="
bot POST /api/v1/groups "$(jq -n --arg i "$ID2" --arg n "${TAG}战斗指挥" '{rename:$i,name:$n}')"; chk "改名 200" "$CODE" 200
bot POST /api/v1/groups "$(jq -n --arg i "$ID3" --arg n "${TAG}战斗指挥" '{rename:$i,name:$n}')"; chk "改成已有的名字 409" "$CODE" 409
bot POST /api/v1/groups '{"rename":"no-such-id","name":"x"}'; chk "不存在的组 404" "$CODE" 404
echo "== 能分配给成员（sync 的 groups 要求组已存在）=="
EXT=$((7000000 + N)); bot POST /api/v1/members/sync "$(jq -n --arg e "$EXT" --arg g1 "$ID1" --arg g4 "$ID4" '{provider:"eve",externalId:$e,name:"权限组测试",role:"member",groups:[$g1,$g4],identities:[{provider:"eve",id:$e,name:"pilot",main:true}]}')"
chk "带组同步成功" "$CODE" 201
MID=$(jqb '.member.id'); chk "成员拿到两个组" "$(jqb '.member.groups|length')" 2
echo "== 数量上限（每社区最多 100 个）=="
bot GET /api/v1/meta; HAVE=$(jqb '.groups|length'); NEED=$((100 - HAVE))
if [ "$NEED" -gt 0 ]; then bot POST /api/v1/groups "$(jq -n --argjson k "$NEED" --arg t "$TAG" '{names:[range($k)|"\($t)填\(.)"]}')"; chk "补满到 100 个" "$CODE" 201; fi
bot POST /api/v1/groups "$(jq -n --arg t "$TAG" '{name:"\($t)第101个"}')"; chk "第 101 个 409" "$CODE" 409
chk "错误码" "$(jqb '.code')" err.groupLimit

echo "== 清理：移出测试成员，并用站长身份删掉本次建的组 =="
bot DELETE "/api/v1/members/$MID" >/dev/null 2>&1
bot GET /api/v1/meta
for gid in $(jqb --arg t "$TAG" '.groups[]|select(.name|startswith($t) or startswith("一二三四五六七八九十一二三四五六七八九十甲乙"))|.id'); do call owner POST /api/guild-groups "$(jq -n --arg i "$gid" '{delete:$i}')"; done
bot GET /api/v1/meta; echo "  清理后剩余权限组: $(jqb '.groups|length') 个"
exit $FAIL
