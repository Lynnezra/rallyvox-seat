// [fork seat30] 右侧成员栏「只按职位列人」的纯函数:过滤未绑定成员、按身份分组、组内按界面语言的名字排序。
// 放在独立模块里是为了能在 Node 里直接单测(不拉 DOM);ROSTER_BY_ROLE 打开时网页共享视图不再下发 online,room 照旧,这里只决定怎么显示。
// (AGPL-3.0 §5 修改声明)

// 「已绑定」的唯一判定:服务端 publicMember 的 gameIdentity 非空(有 EVE 主角色);手工账号 / 站长 / 临时访客都是 null。
// 不为成员新增任何字段,避免共享列表里出现因开关或观看者而异的数据。
export function rosterMembers(members) {
  return (members || []).filter(member => member && member.gameIdentity);
}

// 组顺序固定按 roles 的键顺序(站长 → … → 访客),不按在线与否重排;每个身份只返回有人的组。
// localeCompare 用界面语言,保证中文按拼音、英文按字母;名字相同时保持原顺序(Array.prototype.sort 是稳定的)。
export function rosterGroups(members, roleOrder, lang = 'zh-CN') {
  const grouped = new Map(roleOrder.map(role => [role, []]));
  for (const member of rosterMembers(members)) {
    if (grouped.has(member.role)) grouped.get(member.role).push(member);
  }
  return roleOrder
    .filter(role => grouped.get(role).length)
    .map(role => ({ role, members: grouped.get(role).sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''), lang)) }));
}

// 一次算出栏头总数与分组,避免 renderRoster 里重复过滤 / 重复排序。
export function rosterByRole(members, roleOrder, lang = 'zh-CN') {
  const groups = rosterGroups(members, roleOrder, lang);
  return { total: groups.reduce((sum, group) => sum + group.members.length, 0), groups };
}
