// [fork] 移动频道(改上级)的共用纯函数:服务端 /api/room-move 与浏览器拖拽 / 「移动到…」共用同一套规则,
// 免得前后端各写一遍判断而出现「界面允许、服务端拒绝」。本文件不做 I/O、不碰 DOM,只依赖 model.js 的纯函数。
import { canHaveChildren, canSeeRoom, canShout, hasPeekRule, hasSeeRule, isGlobal, roomDepth, roomPath } from './model.js';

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
export function moveError({ actor, room, parentId, rooms, members, guild, levels, receptionId }) {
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
