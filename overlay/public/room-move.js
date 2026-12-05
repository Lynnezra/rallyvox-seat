// [fork] 移动频道(改上级)的共用纯函数:服务端 /api/room-move 与浏览器拖拽 / 「移动到…」共用同一套规则,
// 免得前后端各写一遍判断而出现「界面允许、服务端拒绝」。本文件不做 I/O、不碰 DOM,只依赖 model.js 的纯函数。
import { canHaveChildren, canSeeRoom, canShout, hasPeekRule, hasSeeRule, isGlobal, roomDepth, roomPath } from './model.js';

// [fork seat28] 同级排序键:排过序的频道用 order,从没排过序的用创建时递增的 num;两者都没有(演示数据等)按 0。
// 为什么不能直接改数组位置:服务端推送是按 id 的增删改差异,不带顺序,顺序必须落在频道自己的字段上。
export const roomOrderKey = room => room?.order ?? room?.num ?? 0;

// 返回按排序键排好的新数组,不改入参。JS 的 sort 自 ES2019 起是稳定排序,键相同按原数组下标,
// 所以同组兄弟的顺序符合「键相同按数组下标」,不需要额外带下标。
export function sortRooms(rooms) {
  return [...(rooms || [])].sort((left, right) => roomOrderKey(left) - roomOrderKey(right));
}

// 同一上级下的兄弟(顶层 parentId 传 null),按键排序。orderPlan 与界面都用它;含看不见的频道,调用方自己按需过滤。
export function siblingsOf(rooms, parentId) {
  return sortRooms((rooms || []).filter(room => (room.parent ?? null) === (parentId ?? null)));
}

// 把频道放进目标上级的兄弟序列,返回需要改 order 的频道 → 新值。
// [fork BACK3] 隐私:旧实现整组重编号,普通成员看到两个兄弟键只差 1 就能推断中间夹着隐藏频道。
// 现在只改被移频道自己的键,取新邻居键的中点,其他兄弟(含隐藏的)一律不动;只有相邻键之间已经没有
// 空隙(浮点精度耗尽 / 键相同)时才退回旧算法「整组重编号」,这是罕见兜底。
// before 为字符串 = 插到该兄弟之前;null / 缺省 = 排到最后。
export function orderPlan(rooms, id, parentId, before) {
  const list = rooms || [];
  const room = list.find(item => item.id === id);
  const plan = new Map();
  if (!room) return plan;
  const siblings = siblingsOf(list, parentId).filter(item => item.id !== id);
  const index = typeof before === 'string' ? siblings.findIndex(item => item.id === before) : -1;
  const at = index === -1 ? siblings.length : index;
  const sequence = [...siblings];
  sequence.splice(at, 0, room);
  // 同组内调序且相对顺序没变(例如拖到自己上 / 下沿、给的就是当前位置):直接返回空,
  // 调用方据此回 unchanged;否则下面的新算法会写一个其实没必要的 order。
  const current = siblingsOf(list, parentId);
  if (current.length === sequence.length && current.every((item, i) => item.id === sequence[i].id)) return plan;

  const key = roomOrderKey(room);
  // 目标组只有自己:保持原键(新键与当前键相同,所以没有要写的项)。
  if (!siblings.length) return plan;
  // 插到最前:只有后邻,取「后邻键 - 1」。只写被移频道,别的兄弟键保持原样。
  if (at === 0) {
    const next = roomOrderKey(siblings[0]) - 1;
    if (Number.isFinite(next) && next !== key) plan.set(room.id, next);
    return plan;
  }
  // 排到最后:只有前邻,取整 + 1,保证 num / order 一直是整数(与新建频道的 num 规则一致)。
  if (at === siblings.length) {
    const prev = Math.floor(roomOrderKey(siblings[at - 1])) + 1;
    if (Number.isFinite(prev) && prev !== key) plan.set(room.id, prev);
    return plan;
  }
  // 前后邻都有:取中点。中点必须严格落在两个键之间,否则说明这个空隙已经用尽
  // (相邻键相同,或浮点精度再也挤不进一个数),只能退回整组重编号保证顺序正确。
  const prevKey = roomOrderKey(siblings[at - 1]);
  const nextKey = roomOrderKey(siblings[at]);
  const middle = (prevKey + nextKey) / 2;
  if (middle <= prevKey || middle >= nextKey) {
    const base = Math.min(...siblings.map(roomOrderKey));
    sequence.forEach((item, i) => {
      const value = base + i;
      if (value !== roomOrderKey(item)) plan.set(item.id, value);
    });
    return plan;
  }
  if (Number.isFinite(middle) && middle !== key) plan.set(room.id, middle);
  return plan;
}

// 该频道及其全部下级(任意深度)。为什么用 roomPath:第 1、2 级没有 path 字段,roomPath 会按 parent 推导;
// 第 3 级存了完整路径,所以一个 includes 就能判断任意深度的祖先关系。
export function subtreeIds(rooms, id) {
  const ids = new Set();
  for (const item of rooms || []) if (item.id === id || roomPath(item).includes(id)) ids.add(item.id);
  return ids;
}

// 子树比该频道自己再深几层(叶子 0)。移动整棵子树时深度要按最深的那个后代算,不是只看被移频道本身。
export function subtreeHeight(rooms, id) {
  const list = rooms || [];
  const root = list.find(item => item.id === id);
  if (!root) return 0;
  const base = roomDepth(root);
  let height = 0;
  for (const item of list) {
    if (item.id === id || roomPath(item).includes(id)) height = Math.max(height, roomDepth(item) - base);
  }
  return Math.max(0, height);
}

// 被移频道及其全部下级移动后的 parent / path。内部结构不变:只有被移频道本身换上级,后代的 parent 保持原样;
// path 只在「新深度 == 2」时写入(与创建第三级频道的存储规则一致),其它深度一律 undefined,调用方要删掉旧键。
export function movePlan(rooms, id, parentId) {
  const list = rooms || [];
  const plan = new Map();
  const root = list.find(item => item.id === id);
  if (!root) return plan;
  const parent = parentId == null ? null : list.find(item => item.id === parentId);
  const ids = subtreeIds(list, id);
  const basePath = parent ? [...roomPath(parent), parent.id] : [];
  const paths = new Map();
  // 为什么递归算「概念上的完整祖先链」:第 1、2 级的 path 不落库,但推后代的 path 时仍需要它;
  // 父链一定在子树内(否则按 roomPath 也进不了子树),所以不会绕圈。
  const pathOf = (item, seen = new Set()) => {
    if (paths.has(item.id)) return paths.get(item.id);
    if (item.id === id) {
      paths.set(item.id, basePath);
      return basePath;
    }
    const next = item.parent ? list.find(candidate => candidate.id === item.parent) : null;
    if (!next || !ids.has(next.id) || seen.has(item.id)) {
      // 数据异常(祖先不在子树里)时保守回落到旧路径;正常数据不会走到这里。
      const value = roomPath(item);
      paths.set(item.id, value);
      return value;
    }
    seen.add(item.id);
    const value = [...pathOf(next, seen), item.parent];
    paths.set(item.id, value);
    return value;
  };
  for (const item of list) {
    if (!ids.has(item.id)) continue;
    const path = pathOf(item);
    const newParent = item.id === id ? (parentId == null ? undefined : parentId) : item.parent;
    plan.set(item.id, { parent: newParent, path: path.length === 2 ? path : undefined });
  }
  return plan;
}

// 能否移动。返回 null 表示规则上可以(「目标就是当前上级」也返回 null,由调用方先判 unchanged 并不写库);
// 否则返回 { status, code },服务端直接 reject。检查顺序按设计:权限 → 存在/上级 → 环 → 深度 → 重名 → 接待 → 管辖。
export function moveError({ actor, room, parentId, before, rooms, members, guild, levels, receptionId }) {
  const list = rooms || [];
  const depthLimit = levels ?? 2;
  const missing = { status: 404, code: 'err.roomMissing' };
  const forbidden = { status: 403, code: 'err.moveForbidden' };
  // 被移频道不存在或看不见:按不存在处理,免得普通成员借 404/403 的差别探出隐藏频道。
  if (!room || !canSeeRoom(actor, room, guild, list)) return missing;
  const parent = parentId == null ? null : list.find(item => item.id === parentId);

  // 1. 权限:OW / VP / MA 可移自己看得见的频道,目标也要看得见;CA 只能在自己 scope 之内动,且 scope 本身不能移、不能移到顶层。
  if (isGlobal(actor?.role)) {
    if (parentId != null && parent && !canSeeRoom(actor, parent, guild, list)) return missing;
    if (parentId == null && !canShout(actor?.role)) return forbidden;
  } else if (actor?.role === 'ca') {
    const scope = actor.scope;
    if (!scope || room.id === scope || !roomPath(room).includes(scope)) return forbidden;
    if (parentId == null || !parent) return forbidden;
    if (parent.id !== scope && !roomPath(parent).includes(scope)) return forbidden;
    if (!canSeeRoom(actor, parent, guild, list)) return missing;
  } else return forbidden;

  // [fork seat28] 排序位置:before 只能是目标上级下的另一个、且操作者看得见的频道。
  // 放在权限之后、unchanged 之前:同上级内调顺序也要校验 before,而且无权者不能借「调顺序」绕过 403。
  if (before !== undefined && before !== null) {
    const target = list.find(item => item.id === before);
    if (typeof before !== 'string' || !target || target.id === room.id || (target.parent ?? null) !== (parentId ?? null) || !canSeeRoom(actor, target, guild, list)) {
      return { status: 400, code: 'err.moveBefore' };
    }
  }

  // 8.(提前)目标就是当前上级:规则上不是错误,调用方据此返回 unchanged 且不写库 / 不写日志。
  // 为什么放在权限之后:否则无权者可以用「移到当前上级」绕过 403;放在深度 / 重名等之前:没变化就不该因现状再报错。
  if ((room.parent ?? null) === (parentId ?? null)) return null;

  // 2. 目标上级须存在且还能再挂子频道(两级时只有顶级可挂,三级时第 1、2 级可挂)。
  if (parentId != null && !parent) return { status: 400, code: 'err.parentRoom' };
  if (parent && !canHaveChildren(parent, depthLimit)) return { status: 400, code: 'err.parentRoom' };

  // 3. 环:不能移到自己或自己的任何下级里。
  if (parent && (parent.id === room.id || roomPath(parent).includes(room.id))) return { status: 400, code: 'err.moveCycle' };

  // 4. 深度:按整棵子树的最深一层算,不是只看被移频道自己。
  if ((parent ? roomDepth(parent) + 1 : 0) + subtreeHeight(list, room.id) > depthLimit - 1) return { status: 409, code: 'err.moveDepth' };

  // 5. 同级重名:目标上级之下(顶层则在顶级之间)不能已有另一个同名频道。
  if (list.some(item => item.id !== room.id && (item.parent ?? null) === (parentId ?? null) && item.name === room.name)) {
    return { status: 409, code: 'err.roomDuplicate' };
  }

  // 6. 接待频道:整棵子树里含接待频道时,新的上级链上不能有任何隐藏 / 进入 / 可见 / 看人数限制。
  if (receptionId && subtreeIds(list, room.id).has(receptionId)) {
    const chain = parent ? [...roomPath(parent), parent.id] : [];
    for (const id of chain) {
      const item = list.find(candidate => candidate.id === id);
      if (item && (item.hidden || item.minRole || item.allowedGroups?.length || hasSeeRule(item) || hasPeekRule(item))) return { status: 400, code: 'err.reception' };
    }
  }

  // 7. 管辖冲突:CA 的 scope 移动后必须还能挂子频道;CA2 的 scope 移动后必须仍有上级。
  //    只查本次真正被移动的 scope(成员表里其他人不受影响),members 传空数组时跳过(浏览器端不做这一条)。
  const plan = movePlan(list, room.id, parentId);
  for (const member of members || []) {
    if (!member?.scope) continue;
    const scopeRoom = list.find(item => item.id === member.scope);
    if (!scopeRoom || !plan.has(scopeRoom.id)) continue;
    const change = plan.get(scopeRoom.id);
    if (member.role === 'ca') {
      const next = { ...scopeRoom };
      delete next.path;
      if (change.parent === undefined) delete next.parent;
      else next.parent = change.parent;
      if (change.path !== undefined) next.path = change.path;
      if (!canHaveChildren(next, depthLimit)) return { status: 409, code: 'err.moveScope' };
    } else if (member.role === 'ca2' && change.parent === undefined) {
      return { status: 409, code: 'err.moveScope' };
    }
  }
  return null;
}
