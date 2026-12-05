// 移动频道共用纯函数单测:subtreeIds / subtreeHeight / movePlan / moveError。由 room-move-model.sh 调用:
// 它把 overlay 的 model.js、room-move.js 与上游的 i18n.js(+i18n/ 目录)拷到临时目录,再用 `node room-move-model.mjs <临时目录>` import。
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) {
  console.error('用法: node room-move-model.mjs <含 model.js / room-move.js 的目录>');
  process.exit(2);
}
const move = await import(pathToFileURL(join(dir, 'room-move.js')).href);
const { subtreeIds, subtreeHeight, movePlan, moveError, roomOrderKey, sortRooms, siblingsOf, orderPlan } = move;

let failed = false;
const check = (ok, message) => { console.log(ok ? '  ✔' : '  ✘', message); if (!ok) failed = true; };
const eq = (actual, expected, message) => check(JSON.stringify(actual) === JSON.stringify(expected), `${message}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`);
const ids = set => [...set].sort();
const codeOf = error => error && error.code;
const statusOf = error => error && error.status;

// 三级数据:联盟A → 军团A → 会议室A;联盟B → 军团B → 会议室B;另有顶级 C、隐藏的受限顶级、同名频道用的分支。
const topA = { id: 'topA', name: '联盟A' };
const l2A = { id: 'l2A', parent: 'topA', name: '军团A' };
const l3A = { id: 'l3A', parent: 'l2A', path: ['topA', 'l2A'], name: '会议室A' };
const topB = { id: 'topB', name: '联盟B' };
const l2B = { id: 'l2B', parent: 'topB', name: '军团B' };
const l3B = { id: 'l3B', parent: 'l2B', path: ['topB', 'l2B'], name: '会议室B' };
// 没有下级的二级频道:用来单独验证「CA / CA2 的 scope 被移得太深」,避免先被整棵子树的深度限制拦下。
const l2leaf = { id: 'l2leaf', parent: 'topB', name: '军团C' };
const topC = { id: 'topC', name: '联盟C' };
const restTop = { id: 'restTop', hidden: true, minRole: 'owner', name: '受限顶级' };
const dupTop = { id: 'dupTop', name: '联盟D' };
const dupA = { id: 'dupA', parent: 'dupTop', name: '军团A' };
const rooms = [topA, l2A, l3A, topB, l2B, l3B, l2leaf, topC, restTop, dupTop, dupA];
const guild = { reception: 'l3A' };
const owner = { id: 'u-owner', role: 'owner' };
const vp = { id: 'u-vp', role: 'vp' };
const ma = { id: 'u-ma', role: 'ma' };
const caA = { id: 'u-ca', role: 'ca', scope: 'topA' };
const ca2 = { id: 'u-ca2', role: 'ca2', scope: 'l2leaf' };
const member = { id: 'u-member', role: 'member' };
const guest = { id: 'u-guest', role: 'guest' };
const call = (actor, room, parentId, rest = {}) => moveError({ actor, room, parentId, before: rest.before, rooms, members: rest.members || [], guild, levels: rest.levels ?? 3, receptionId: rest.receptionId });

console.log('== subtreeIds / subtreeHeight ==');
eq(ids(subtreeIds(rooms, 'topA')), ['l2A', 'l3A', 'topA'], '顶级包含自己与全部后代');
eq(ids(subtreeIds(rooms, 'l2A')), ['l2A', 'l3A'], '二级包含自己与三级');
eq(ids(subtreeIds(rooms, 'l3A')), ['l3A'], '叶子只有自己');
eq(ids(subtreeIds(rooms, 'missing')), [], '不存在的频道为空');
eq(subtreeHeight(rooms, 'l3A'), 0, '叶子高度 0');
eq(subtreeHeight(rooms, 'l2A'), 1, '二级高度 1');
eq(subtreeHeight(rooms, 'topA'), 2, '顶级高度 2');
eq(subtreeHeight(rooms, 'missing'), 0, '不存在的频道高度 0');

console.log('== movePlan(parent / path) ==');
const planAB = movePlan(rooms, 'l2A', 'topB');
eq(planAB.get('l2A'), { parent: 'topB', path: undefined }, '二级换到另一个顶级下:parent 改、无 path');
eq(planAB.get('l3A'), { parent: 'l2A', path: ['topB', 'l2A'] }, '三级跟着换:父不变、path 按新顶级重算');
const planTop = movePlan(rooms, 'l2A', null);
eq(planTop.get('l2A'), { parent: undefined, path: undefined }, '移到顶层:parent 清空、无 path');
eq(planTop.get('l3A'), { parent: 'l2A', path: undefined }, '子树里的三级变为二级:path 删除');
const planL3 = movePlan(rooms, 'l3A', 'topB');
eq(planL3.get('l3A'), { parent: 'topB', path: undefined }, '三级直接移到顶级下:变二级、path 删除');
const planSame = movePlan(rooms, 'l2A', 'topA');
eq(planSame.get('l2A'), { parent: 'topA', path: undefined }, '换到同一上级也给出同样结果');
eq(planSame.get('l3A'), { parent: 'l2A', path: ['topA', 'l2A'] }, '同一上级时三级的 path 保持正确');
eq([...movePlan(rooms, 'missing', 'topB').keys()], [], '不存在的频道没有移动计划');

console.log('== moveError:权限 ==');
check(call(owner, l2A, 'topB') === null, 'OW 可移动看得见的频道');
check(call(vp, l2A, 'topB') === null, 'VP 可移动看得见的频道');
check(call(ma, l2A, 'topB') === null, 'MA 可移动看得见的频道');
check(call(owner, l2A, null) === null, 'OW 可移到顶层');
check(call(caA, l3A, 'topA') === null, 'CA 可把 scope 内的三级移到 scope 本身下');
check(codeOf(call(caA, l2A, 'topB')) === 'err.moveForbidden', 'CA 不能移到 scope 外');
check(codeOf(call(caA, topA, 'topB')) === 'err.moveForbidden', 'CA 不能移动 scope 频道本身');
check(codeOf(call(caA, l2A, null)) === 'err.moveForbidden', 'CA 不能移到顶层');
check(codeOf(call(ca2, l3B, 'topB')) === 'err.moveForbidden', 'CA2 不能移动频道');
check(codeOf(call(member, l2A, 'topB')) === 'err.moveForbidden', '会员不能移动频道');
check(codeOf(call(guest, l2A, 'topB')) === 'err.moveForbidden', '游客不能移动频道');
check(codeOf(call(ma, restTop, 'topB')) === 'err.roomMissing' && statusOf(call(ma, restTop, 'topB')) === 404, 'MA 看不见的隐藏频道按不存在 404');
check(codeOf(call(member, restTop, 'topB')) === 'err.roomMissing', '会员看不见的隐藏频道也不泄露（404）');

console.log('== moveError:上级 / 环 / 深度 / 重名 ==');
const parentMissing = call(owner, l2A, 'nope');
check(codeOf(parentMissing) === 'err.parentRoom' && statusOf(parentMissing) === 400, '目标上级不存在 → 400 err.parentRoom');
check(codeOf(call(owner, topC, 'l3A')) === 'err.parentRoom', '目标是不能挂子频道的三级 → 400 err.parentRoom');
const selfCycle = call(owner, l2A, 'l2A');
check(codeOf(selfCycle) === 'err.moveCycle' && statusOf(selfCycle) === 400, '移到自己 → 400 err.moveCycle');
check(codeOf(call(owner, topA, 'l2A')) === 'err.moveCycle', '移到自己的下级 → 400 err.moveCycle');
check(codeOf(call(owner, l2A, 'l2B')) === 'err.moveDepth', '带下级的整棵子树超过三级 → 409 err.moveDepth');
check(codeOf(call(owner, topA, 'topB', { levels: 2 })) === 'err.moveDepth', '两级模式下整棵子树超过两级 → 409 err.moveDepth');
check(codeOf(call(owner, l2A, 'dupTop')) === 'err.roomDuplicate', '目标上级下已有同名频道 → 409 err.roomDuplicate');
check(codeOf(call(owner, l2A, null, { levels: 3 })) === null, '同名频道在别处不影响移到顶层');

console.log('== moveError:接待频道 / 管辖冲突 / 没变化 ==');
const receptionDeep = call(owner, l2A, 'restTop', { receptionId: 'l3A' });
check(codeOf(receptionDeep) === 'err.reception' && statusOf(receptionDeep) === 400, '接待频道子树移到隐藏上级下 → 400 err.reception');
check(codeOf(call(owner, l2A, null, { receptionId: 'l3A' })) === null, '接待频道子树移到顶层可以');
check(codeOf(call(owner, l2leaf, 'l2A', { members: [{ role: 'ca', scope: 'l2leaf' }] })) === 'err.moveScope', 'CA 的 scope 被移到太深 → 409 err.moveScope');
check(codeOf(call(owner, l2leaf, null, { members: [{ role: 'ca2', scope: 'l2leaf' }] })) === 'err.moveScope', 'CA2 的 scope 被移到顶层 → 409 err.moveScope');
check(call(owner, l2leaf, 'l2A', { members: [{ role: 'ca2', scope: 'l2leaf' }] }) === null, 'CA2 的 scope 有上级时仍可移动');
check(call(owner, l2A, 'topA') === null, '目标就是当前上级:moveError 返回 null（由调用方判 unchanged）');

console.log('== roomOrderKey / sortRooms / siblingsOf ==');
eq(roomOrderKey({ order: 7, num: 3 }), 7, '有 order 时用 order');
eq(roomOrderKey({ num: 3 }), 3, '没 order 时用 num');
eq(roomOrderKey({}), 0, '都没有时用 0');
const ordered = [
  { id: 'oa', num: 2 }, { id: 'ob', num: 1 }, { id: 'oc', num: 1 },
  { id: 'ox', parent: 'oa', num: 5 }, { id: 'oy', parent: 'oa', num: 4 },
];
const sorted = sortRooms(ordered);
eq(sorted.map(item => item.id), ['ob', 'oc', 'oa', 'oy', 'ox'], 'sortRooms 按键排序、键相同保持原数组顺序');
eq(ordered.map(item => item.id), ['oa', 'ob', 'oc', 'ox', 'oy'], 'sortRooms 不改入参');
eq(siblingsOf(ordered, 'oa').map(item => item.id), ['oy', 'ox'], 'siblingsOf 只取同一上级并按 key 排序');
eq(siblingsOf(ordered, null).map(item => item.id), ['ob', 'oc', 'oa'], 'siblingsOf(null) 取顶层');
eq(siblingsOf(ordered, 'missing').map(item => item.id), [], 'siblingsOf 没有兄弟时为空');

console.log('== orderPlan ==');
const orderRooms = [
  { id: 'top1', num: 1 }, { id: 'top2', num: 2 },
  { id: 'a', parent: 'top1', num: 11 }, { id: 'b', parent: 'top1', num: 13 }, { id: 'c', parent: 'top1', num: 14 },
  { id: 'x', parent: 'top2', order: 5, num: 50 }, { id: 'y', parent: 'top2', order: 9, num: 51 },
];
const mapObj = plan => Object.fromEntries([...plan].sort());
eq(mapObj(orderPlan(orderRooms, 'c', 'top1', 'a')), { c: 10 }, '同组插到最前:只改被移频道,新键 = 后邻键 - 1');
eq(mapObj(orderPlan(orderRooms, 'a', 'top1', null)), { a: 15 }, '同组排到最后:只改被移频道,新键 = 前邻键取整 + 1');
eq(mapObj(orderPlan(orderRooms, 'a', 'top1', 'b')), {}, '已经在 b 之前:没有任何变化');
eq(mapObj(orderPlan(orderRooms, 'x', 'top1', 'b')), { x: 12 }, '跨上级插到 b 之前:取前后邻中点,目标组其他兄弟不动');
eq(mapObj(orderPlan(orderRooms, 'a', 'top2', undefined)), { a: 10 }, '缺省 before = 目标组最后:只改被移频道');
eq(mapObj(orderPlan(orderRooms, 'a', 'empty', null)), {}, '目标组只有自己时用自己当前的键(没有变化)');
eq([...orderPlan(orderRooms, 'missing', 'top1', null).keys()], [], '不存在的频道没有排序计划');

// ① 调序后其它兄弟(尤其隐藏兄弟)的键完全不变,普通成员看到的相邻键不会因这次调序被改写。
const hiddenPeerRooms = [
  { id: 'hp', name: '隐藏测试上级' },
  { id: 'hv1', parent: 'hp', num: 10 },
  { id: 'hh', parent: 'hp', num: 11, hidden: true, minRole: 'owner' },
  { id: 'hv2', parent: 'hp', num: 12 },
  { id: 'hv3', parent: 'hp', num: 13 },
];
const hiddenPeerKeys = new Map(hiddenPeerRooms.map(item => [item.id, roomOrderKey(item)]));
const hiddenPeerPlan = orderPlan(hiddenPeerRooms, 'hv3', 'hp', 'hv1');
eq(mapObj(hiddenPeerPlan), { hv3: 9 }, '①隐藏兄弟夹在中间时只改被移频道');
check(hiddenPeerRooms.filter(item => item.id !== 'hv3').every(item => roomOrderKey(item) === hiddenPeerKeys.get(item.id)), '①其它兄弟(含隐藏兄弟)的键完全不变');
check(!hiddenPeerPlan.has('hh') && !hiddenPeerPlan.has('hv1') && !hiddenPeerPlan.has('hv2'), '①看不见的兄弟没有被重新编号,调序不暴露它');

// ② 连续在同一空隙里插多次:每次只改新插入的那个,键保持严格递增且排序正确。
const gapRooms = [
  { id: 'g1', parent: 'gp', num: 10 },
  { id: 'g9', parent: 'gp', num: 20 },
];
const gapInserted = [];
for (let i = 0; i < 4; i += 1) {
  const inserted = { id: `gn${i}`, parent: 'gp' };
  gapRooms.push(inserted);
  const plan = orderPlan(gapRooms, inserted.id, 'gp', 'g9');
  eq([...plan.keys()], [inserted.id], `②第 ${i + 1} 次插入同一空隙只改新频道`);
  for (const [roomId, value] of plan) gapRooms.find(item => item.id === roomId).order = value;
  gapInserted.push(inserted);
}
eq(sortRooms(siblingsOf(gapRooms, 'gp')).map(item => item.id), ['g1', 'gn0', 'gn1', 'gn2', 'gn3', 'g9'], '②多次插入后顺序正确');
check(gapInserted.every((item, i) => i === 0 || roomOrderKey(gapInserted[i - 1]) < roomOrderKey(item)), '②多次插入的键严格递增');
check(gapInserted.every(item => roomOrderKey(item) < roomOrderKey(gapRooms.find(room => room.id === 'g9'))), '②插入的键都小于后邻');

// ③ 空隙耗尽(相邻键相同 / 精度耗尽)时退回整组重编号,顺序仍正确。
const tightRooms = [
  { id: 't1', parent: 'tp', order: 5 },
  { id: 't2', parent: 'tp', order: 5 },
  { id: 't3', parent: 'tp', order: 5 },
];
const fallbackPlan = orderPlan(tightRooms, 't3', 'tp', 't2');
eq(mapObj(fallbackPlan), { t2: 7, t3: 6 }, '③相邻键没有空隙时退回整组重编号(只返回键变了的项)');
for (const [roomId, value] of fallbackPlan) tightRooms.find(item => item.id === roomId).order = value;
eq(sortRooms(siblingsOf(tightRooms, 'tp')).map(item => item.id), ['t1', 't3', 't2'], '③兜底后顺序仍正确');

// ④ 排到最后得到整数键。
const endKey = orderPlan(orderRooms, 'a', 'top1', null).get('a');
check(Number.isInteger(endKey), `④排到最后得到整数键（${endKey}）`);

// ⑥ 隐藏兄弟夹在两个可见兄弟之间,调序一个可见频道后其它可见兄弟的键不变(普通会员看不出夹层)。
const hiddenBetweenRooms = [
  { id: 'vp1', parent: 'vp', num: 10 },
  { id: 'vph', parent: 'vp', num: 11, hidden: true, minRole: 'owner' },
  { id: 'vp2', parent: 'vp', num: 12 },
];
const visibleKeysBefore = new Map([['vp1', roomOrderKey(hiddenBetweenRooms[0])], ['vp2', roomOrderKey(hiddenBetweenRooms[2])]]);
const hiddenBetweenPlan = orderPlan(hiddenBetweenRooms, 'vp2', 'vp', 'vp1');
eq(mapObj(hiddenBetweenPlan), { vp2: 9 }, '⑥可见频道调序只改它自己');
check(roomOrderKey(hiddenBetweenRooms[0]) === visibleKeysBefore.get('vp1'), '⑥另一个可见兄弟的键不变,不会暴露中间的隐藏频道');
check(roomOrderKey(hiddenBetweenRooms[1]) === 11, '⑥隐藏兄弟的键也不变');

console.log('== moveError:before ==');
check(call(owner, topC, null, { before: 'topB' }) === null, 'OW 顶层调到另一个顶级之前');
check(call(owner, topC, null, { before: 'topB' }) === null, '同上级内调顺序:before 合法时返回 null');
check(codeOf(call(owner, l2A, 'topA', { before: 'l2A' })) === 'err.moveBefore', 'before 是自己 → err.moveBefore');
check(codeOf(call(owner, l2A, 'topB', { before: 'l2A' })) === 'err.moveBefore', 'before 不是目标上级下的频道 → err.moveBefore');
check(codeOf(call(owner, l2A, 'topA', { before: 'missing' })) === 'err.moveBefore', 'before 不存在 → err.moveBefore');
check(codeOf(call(ma, topA, null, { before: 'restTop' })) === 'err.moveBefore', 'before 看不见 → err.moveBefore');
check(codeOf(call(caA, l3A, 'topA', { before: 'topB' })) === 'err.moveBefore', 'CA 调序时 before 不在目标上级下 → err.moveBefore');
check(codeOf(call(caA, l3A, 'topA', { before: 'topA' })) === 'err.moveBefore', 'CA 的 before 至少要在同一上级下');

console.log(failed ? '结果：有失败项' : '结果：全部通过');
process.exit(failed ? 1 : 0);
