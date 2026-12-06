// seat30「右侧成员栏只按职位列人」的纯函数自检（无浏览器、无实例、不联网）：
//   绑定过滤（gameIdentity 为空的不显示）、按 roles 键顺序分组（空身份不出现）、组内按界面语言的名字排序、
//   在线 / 离线同组且不按在线重排、栏头总数只算名单里的人。逻辑与 overlay/public/roster-roles.js 共用同一份代码。
import { rosterByRole, rosterMembers, rosterGroups } from '../overlay/public/roster-roles.js';

let failed = false;
const check = (ok, message) => { console.log(ok ? '  ✔' : '  ✘', message); if (!ok) failed = true; };
const roleOrder = ['owner', 'vp', 'ma', 'ca', 'ca2', 'member', 'vip', 'guest'];
const identity = name => ({ provider: 'eve', name, ticker: 'TST' });
const member = (id, name, role, extra = {}) => ({ id, name, role, online: false, gameIdentity: identity(name), ...extra });

console.log('■ 绑定过滤：没有 EVE 主角色（gameIdentity 为空）的不显示');
const unbound = [{ id: 'admin', name: '站长', role: 'owner', gameIdentity: null }, { id: 'plain', name: '手工账号', role: 'member' }];
const bound = [member('a', 'Alpha', 'member'), member('b', 'Bravo', 'member')];
check(rosterMembers([...unbound, ...bound]).map(item => item.id).join(',') === 'a,b', '只留下 gameIdentity 非空的成员（少字段也当没绑定）');
check(rosterByRole([...unbound, ...bound], roleOrder).total === 2, '栏头总数只算已绑定成员（2 人）');
check(rosterByRole(unbound, roleOrder).groups.length === 0, '全是未绑定成员时名单为空（不会退化成演示数据）');

console.log('■ 分组：组顺序 = roles 键顺序，只保留有人的身份');
const mixed = [
  member('m1', '某个会员', 'member'),
  member('v1', '某个嘉宾', 'vip'),
  member('ma1', '某个管理', 'ma'),
  member('c1', '某个子频道管理', 'ca'),
  member('m2', '另一个会员', 'member'),
];
const groups = rosterGroups(mixed, roleOrder);
check(groups.map(group => group.role).join(',') === 'ma,ca,member,vip', `组顺序是 ma → ca → member → vip（实际 ${groups.map(group => group.role).join(',')}）`);
check(!groups.some(group => group.role === 'owner' || group.role === 'vp' || group.role === 'ca2' || group.role === 'guest'), '没有人的身份不出组头');
check(groups.find(group => group.role === 'member').members.length === 2, '同一身份的成员都在同一个组里');

console.log('■ 组内排序：按名字（界面语言），在线 / 离线不参与排序');
const sameRole = [
  member('late', 'Bravo', 'member', { online: false }),
  member('early', 'Alpha', 'member', { online: true }),
  member('mid', 'Charlie', 'member', { online: false }),
];
const sorted = rosterGroups(sameRole, roleOrder, 'en')[0].members.map(item => item.name).join(',');
check(sorted === 'Alpha,Bravo,Charlie', `在线与否不影响顺序，只按名字排（${sorted}）`);
check(rosterByRole(sameRole, roleOrder, 'en').groups[0].members.map(item => item.id).join(',') === 'early,late,mid', '在线的人不会因为 online=true 被提前');
const zh = [member('z', '张三', 'member'), member('l', '李四', 'member')];
const expectedZh = ['张三', '李四'].sort((a, b) => a.localeCompare(b, 'zh-CN')).join(',');
check(rosterGroups(zh, roleOrder, 'zh-CN')[0].members.map(item => item.name).join(',') === expectedZh, `中文按拼音排序（${expectedZh}）`);

console.log('■ 不改共享列表：输入数组与成员对象保持原样');
const input = [member('b', 'Bravo', 'member'), member('a', 'Alpha', 'member')];
const before = input.map(item => item.id).join(',');
rosterByRole(input, roleOrder, 'en');
check(input.map(item => item.id).join(',') === before, '排序用的是副本，没有就地打乱调用方的成员列表');

console.log(failed ? `结果：${failed} 项失败` : '结果：全部通过');
process.exit(failed ? 1 : 0);
