#!/usr/bin/env bash
# 成员列表的「增量一致性」（只用试验实例 + 假数据）：服务端给同一分桶的连接共用同一份成员列表的指纹与增量，所以成员列表不能有「因观看者而异」的字段。
#   三个人依次连上事件流（A 最先），随后各自进出频道；核对：
#   ① 事件流里没有 roomHidden 这类按观看者打的标（seat16–19 曾给「别人」打标，导致最先连上的人的视图被发给全桶：他的位置泄露、别人的自己条目被标成隐藏）；
#   ② 每个人用 state + patch 重建出来的成员列表 == 同一时刻他请求到的整份快照（增量与整份同一口径）；
#   ③ 三个人眼里的成员列表完全一致（试验实例没有任何频道可见性规则，所以不该有差别）。
source "${1:-$(dirname "$0")}/lib.sh"
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
FAIL=0
N=$((RANDOM % 900 + 100)); PW="Shared-List-$N-A!"; INV=$(cat "$W/invite.code")
for u in a b c; do
  call u$u POST /api/register "$(jq -n --arg u "sm$u$N" --arg n "成员表$u$N" --arg p "$PW" --arg i "$INV" '{username:$u,name:$n,password:$p,invite:$i}')"
  chk "注册 $u" "$CODE" 201
done
call ua GET /api/state
R1=$(printf '%s' "$BODY" | jq -r '.rooms[0].id')
R2=$(printf '%s' "$BODY" | jq -r '[.rooms[]|select(.minRole==null and .id!="'"$R1"'" and .parent==null)][0].id')

echo "===== 三个人依次连上事件流（A 最先），再各自进出频道 ====="
sse() { curl -sN -m 20 -b "$W/$1.jar" -H "Origin: $B" "$B/events" > "$W/sse-$1.txt" 2>/dev/null & }
sse ua; P1=$!; sleep 0.8; sse ub; P2=$!; sleep 0.8; sse uc; P3=$!; sleep 1.2
mv_() { call "$1" POST /api/room "$(jq -n --arg r "$2" '{room:(if $r=="" then null else $r end)}')"; [ "$CODE" = 200 ] || echo "    （$1 进出频道 $2 → HTTP $CODE）"; sleep 0.35; }
mv_ ua "$R1"; mv_ ub "$R1"; mv_ uc "$R2"
mv_ ua ""; mv_ ua "$R2"; mv_ ua "$R1"
mv_ ub ""; mv_ ub "$R2"; mv_ uc "$R1"; mv_ ua "$R2"; mv_ ua "$R1"
sleep 1.5
# 同一时刻：每人取整份快照，并记下他的事件流此刻收到了多少字节（之后只用这一段重建，避免后面连接断开引起的下线变化混进来）
for who in a b c; do
  call u$who GET /api/state; printf '%s' "$BODY" | jq -S '[.members[]]|sort_by(.id)' > "$W/snap-u$who.json"
  stat -c %s "$W/sse-u$who.txt" > "$W/size-u$who.txt"
done
kill "$P1" "$P2" "$P3" 2>/dev/null; wait "$P1" "$P2" "$P3" 2>/dev/null

# 用 state + patch 重建成员列表（只用事件流的前 size 字节），输出排好序的 JSON 数组
rebuild() {
  head -c "$2" "$1" | node --input-type=module -e "
import { readFileSync } from 'node:fs';
const text = readFileSync(0, 'utf8');
let members = new Map(); let states = 0, patches = 0;
for (const block of text.split('\n\n')) {
  const event = /^event: (\w+)/m.exec(block)?.[1]; const data = /^data: (.*)$/m.exec(block)?.[1];
  if (!event || !data) continue;
  let body; try { body = JSON.parse(data); } catch { continue; }   // 末尾可能被截断的半个事件
  if (event === 'state') { states++; members = new Map((body.members || []).map(item => [item.id, item])); }
  if (event === 'patch') {
    patches++;
    if (Array.isArray(body.set?.members)) members = new Map(body.set.members.map(item => [item.id, item]));
    const diff = body.lists?.members;
    if (diff) { for (const item of diff.upsert || []) members.set(item.id, item); for (const id of diff.remove || []) members.delete(id); }
  }
}
console.error(JSON.stringify({ states, patches }));
console.log(JSON.stringify([...members.values()].sort((a, b) => a.id < b.id ? -1 : 1)));
" | jq -S '.'
}
for who in a b c; do
  rebuild "$W/sse-u$who.txt" "$(cat "$W/size-u$who.txt")" > "$W/rebuilt-u$who.json" 2> "$W/rebuild-u$who.err"
  echo "  u$who：$(tr -d '\n' < "$W/rebuild-u$who.err")"
  chk "u$who 的事件流里没有 roomHidden 字段" "$(grep -c roomHidden "$W/sse-u$who.txt")" 0
  chk "u$who 用增量重建的成员列表 == 同一时刻的整份快照" "$(cmp -s "$W/rebuilt-u$who.json" "$W/snap-u$who.json" && echo 相同 || echo 不同)" 相同
done
chk "A、B 眼里的成员列表完全一致" "$(cmp -s "$W/snap-ua.json" "$W/snap-ub.json" && echo 相同 || echo 不同)" 相同
chk "A、C 眼里的成员列表完全一致" "$(cmp -s "$W/snap-ua.json" "$W/snap-uc.json" && echo 相同 || echo 不同)" 相同
chk "整份快照里没有 roomHidden 字段" "$(cat "$W"/snap-u*.json | grep -c roomHidden)" 0

echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
