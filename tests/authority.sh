#!/usr/bin/env bash
# 第一批补丁（BOT_REMOVE_PROTECTED / BOT_DELETE_ORPHAN）的自包含回归：只用试验实例 + 假数据。用法：authority.sh <含 lib.sh 的目录>
source "${1:-$(dirname "$0")}/lib.sh"
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
FAIL=0
mk() { # mk EXT NAME → 同步建成员，输出成员 id
  bot POST /api/v1/members/sync "$(jq -n --arg e "$1" --arg n "$2" '{provider:"eve",externalId:$e,name:$n,role:"member",identities:[{provider:"eve",id:$e,name:$n,main:true}]}')"; printf '%s' "$BODY" | jq -r '.member.id'; }
promote() { call owner POST /api/role "$(jq -n --arg m "$1" --arg r "$2" '{member:$m,role:$r}')"; }

echo "===== A1 受保护角色可被外部系统移出（OW / VP / MA）====="
for role in ma vp; do
  id=$(mk "96${#role}1" "[T] auth-$role"); promote "$id" "$role"
  bot DELETE "/api/v1/members/$id"; chk "DELETE $role" "$CODE" "200"
done
echo "===== A2 移出后同一外部角色可重新同步（上游是 409）====="
id=$(mk 9611 "[T] reborn"); bot DELETE "/api/v1/members/$id"; chk "DELETE 普通成员" "$CODE" "200"
bot POST /api/v1/members/sync '{"provider":"eve","externalId":"9611","name":"[T] reborn","role":"member","identities":[{"provider":"eve","id":"9611","name":"x","main":true}]}'; chk "再次同步" "$CODE" "201"
echo "===== A3 仍然受保护：激活 / 授予 / sync 改管理层角色 ====="
id=$(mk 9621 "[T] keep-ma"); promote "$id" ma
bot POST /api/v1/members/activate "$(jq -n --arg m "$id" '{memberId:$m}')"; chk "activate MA" "$CODE" "403"
bot POST /api/v1/members/sync '{"provider":"eve","externalId":"9621","name":"[T] keep-ma","role":"guest"}'; chk "sync 降级 MA：返回 protected" "$(printf '%s' "$BODY" | jq -r '.protected')" "true"
chk "sync 降级 MA：角色不变" "$(printf '%s' "$BODY" | jq -r '.member.role')" "ma"
bot POST /api/v1/members/sync '{"provider":"eve","externalId":"9622","name":"x","role":"ma"}'; chk "sync 授予 ma" "$CODE" "400"
bot DELETE "/api/v1/members/$id"; chk "清理：DELETE 该 MA" "$CODE" "200"
echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
