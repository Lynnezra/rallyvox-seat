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
const { subtreeIds, subtreeHeight, movePlan, moveError } = move;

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
const call = (actor, room, parentId, rest = {}) => moveError({ actor, room, parentId, rooms, members: rest.members || [], guild, levels: rest.levels ?? 3, receptionId: rest.receptionId });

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

console.log(failed ? '结果：有失败项' : '结果：全部通过');
process.exit(failed ? 1 : 0);
