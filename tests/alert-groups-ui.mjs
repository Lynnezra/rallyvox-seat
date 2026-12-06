// [fork seat29] 无浏览器自检：直接导入 public/app/alerts.js 里抽出来的三个纯函数，
// 验证「按小组」的范围类型、发布者能选的组、范围文字（含老通知没有 groupNames 的情况）。不启动实例、不依赖 DOM。
import { pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';

const app = resolve(process.argv[2] || process.env.RV_APP_DIR || '');
if (!app) {
  console.error('用法：node alert-groups-ui.mjs <覆盖后的 /app 目录>（或设置 RV_APP_DIR）');
  process.exit(2);
}
const { alertScopeTypes, assignableAlertGroups, formatAlertScope } = await import(pathToFileURL(join(app, 'public/app/alerts.js')).href);

let fail = 0;
const ok = name => console.log(`  ✔ ${name}`);
const bad = (name, got, want) => { fail = 1; console.log(`  ✘ ${name}：期望 ${JSON.stringify(want)}，实际 ${JSON.stringify(got)}`); };
const chk = (name, got, want) => JSON.stringify(got) === JSON.stringify(want) ? ok(name) : bad(name, got, want);

console.log('===== 范围类型：只有全局管理者 + 开关打开才多出 groups =====');
chk('站长 + 开关开 → all/roles/groups/rooms', alertScopeTypes(true, true), ['all', 'roles', 'groups', 'rooms']);
chk('站长 + 开关关 → 保持上游', alertScopeTypes(true, false), ['all', 'roles', 'rooms']);
chk('CA（非全局）+ 开关开 → 只有 rooms', alertScopeTypes(false, true), ['rooms']);

console.log('===== 可选的组：与 canAssignGroup 同口径（密室组只给持有者） =====');
const rooms = [{ id: 'r1', hidden: true, allowedGroups: ['secret'] }];
const groups = [{ id: 'secret', name: '密室组' }, { id: 'normal', name: '普通组' }];
const ids = member => assignableAlertGroups(groups, member, rooms).map(group => group.id);
chk('OW 能选全部组', ids({ role: 'owner', groups: [] }), ['secret', 'normal']);
chk('MA 只能选普通组', ids({ role: 'ma', groups: ['secret'] }), ['normal']);
chk('VP 未持有密室组 → 看不到', ids({ role: 'vp', groups: [] }), ['normal']);
chk('VP 已持有密室组 → 能选', ids({ role: 'vp', groups: ['secret'] }), ['secret', 'normal']);
chk('没有组定义时返回空数组', assignableAlertGroups(undefined, { role: 'owner' }, rooms), []);

console.log('===== 范围文字：groups 用发布时快照，老通知不崩 =====');
const tr = key => ({ 'app.alert.scopeAll': '全员', 'app.list.separator': '、' }[key] ?? key);
const roleLabel = role => ({ ca: '分队管理' }[role] ?? role);
const roomName = id => ({ lobby: '大厅' }[id] ?? id);
chk('groups 用 groupNames 快照连接', formatAlertScope({ type: 'groups', groups: ['a', 'b'], groupNames: ['甲组', '乙组'] }, tr, roleLabel, roomName), '甲组、乙组');
chk('groups 没有 groupNames 不崩', formatAlertScope({ type: 'groups', groups: ['a'] }, tr, roleLabel, roomName), '');
chk('all 仍是全员', formatAlertScope({ type: 'all' }, tr, roleLabel, roomName), '全员');
chk('roles 仍按角色显示', formatAlertScope({ type: 'roles', roles: ['ca'] }, tr, roleLabel, roomName), '分队管理');
chk('rooms 仍按频道显示', formatAlertScope({ type: 'rooms', rooms: ['lobby'] }, tr, roleLabel, roomName), '大厅');

console.log(fail ? '有失败项' : '全部通过');
process.exit(fail);
