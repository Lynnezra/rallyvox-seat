// 外部集成:EVE 同步与 SSO 回调、外部管理 Bot API(/api/v1/*)、一次性激活、外部接口令牌
// [fork 2026-12-03] 本文件在上游 v0.6.1 基础上做了修改（AGPL-3.0 §5 修改声明）；已合并上游 v0.7.0（AGPL-3.0 §5 修改声明）：
//   保留的独有功能：MEMBER_MAX（成员数上限）、LISTEN_MAX（频道单向监听来源上限）、ALERT_FORWARD（作战通知外推）、
//   POST /api/v1/members/password、GET /api/v1/connections、成员列表的 username / hasPassword / connection、频道三级深度（ROOM_LEVELS）、
//   GET /api/v1/meta 的 ownerId / manageProtected / tokenScopes / alertForward / roomLevels。
//   BOT_REMOVE_PROTECTED / EVE_BIND_LOCKED 走 externalPolicyOf(settings)（社区设置未设时回落环境变量）；BOT_DELETE_ORPHAN 照上游由 ?deleteOrphan / 环境变量控制；
//   BOT_API_LOCAL_ONLY 采用上游 localRequest 的单一检查；孤儿账号照上游无条件接回（不再有 BOT_ADOPT_ORPHAN / adopted）。
// [fork 2026-12 seat13-A] 开关 BOT_MANAGE_PROTECTED=1（默认关）：SeAT 全权管理 OW / VP / MA 与所有人的密码。
//   新增令牌权限 members:admin（只有站点站长 superAdmin 能创建带它的令牌）；给 OW / VP / MA 设密码；sync / sync-batch 带 manageProtected:true 时可任命 / 撤换 VP 与 MA；
//   新增端点 POST /api/v1/guild/owner（任命 OW，语义与界面 /api/guilds/transfer 完全一致，复用 rooms.mjs 的 transferOwner）；GET /api/v1/meta 多出 ownerId / manageProtected / tokenScopes。
//   所有受保护操作都要求开关打开 + 令牌有 members:admin（sync 另需该条显式 manageProtected:true），并写独立审计日志、给在线管理层发通知。
// [fork 2026-12 seat22-A] 开关 ALERT_FORWARD=1（默认关）：作战通知「外推」改由 SeAT 转发。GET /api/v1/meta 多出 alertForward；新增 GET /api/v1/alerts（ops:read）拉取勾了外推的通知。
// [fork 2026-12 seat23] ROOM_LEVELS=3：CA / CA2 作用范围校验放宽、GET /api/v1/meta 多出 roomLevels、频道访问规则与受影响的移人按任意深度（AGPL-3.0 §5 修改声明）。
// [fork 2026-12 seat24] LISTEN_MAX:频道「单向监听」来源个数上限可配置(默认 3)。/i18n.js 末尾按 listenMax !== 3 追加 err.listenLimit / app.room.listenFrom 的文案覆盖,默认环境下追加内容与现在逐字节一致(AGPL-3.0 §5 修改声明)。
// [fork 2026-12 seat29] ALERT_GROUPS / BOT_GROUP_DELETE:meta 仅在开关打开时多出 alertGroups / botGroupDelete;新增 DELETE /api/v1/groups/:id(默认关)。(AGPL-3.0 §5 修改声明)
// [fork seat30] ROSTER_BY_ROLE=1:成员栏按职位列已绑定成员、网页共享视图不传 online(默认关);/i18n.js 仅在开关打开时追加 app.roster.countRoles 与去掉「在线」的临时访客文案。(AGPL-3.0 §5 修改声明)
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as eve from '../plugins/eve.mjs';
import { t } from '../public/i18n.js';
import { activeSeconds, canHaveChildren, hasSeeRule, isGlobal, levelOf, maxGroups, roles, roomPath, ruleGroups } from '../public/model.js';
import { sortRooms } from '../public/room-move.js';
import { alertForwardEnabled, alertGroupsEnabled, altGroups, backupStatus, banned, body, botGroupDeleteEnabled, clearTalk, closeRevokedStreams, data, demoteGuest, digest, escapeHtml, eveConfig, evictUnwelcome, externalPolicyOf, extraOrigins, finishKick, guildData, guildIdsOf, guildLang, guildView, kickMember, limitMember, listenMax, localRequest, logMeta, memberIn, memberMax, notice, notify, origin, overlays, persist, persistGuild, pickGuild, presence, publicMember, receptionRoom, recentErrors, registerLimiter, reject, reply, roomLevels, rosterByRoleEnabled, secure, sfuBin, startSession, store, streams, tell, termParams, text, trustProxy, turnInfo, userById, weekSeconds, withLog } from './core.mjs';
import { sfuLocalOnly, sfuStatus } from './sfu.mjs';
import { publishAlert } from './alerts.mjs';
import { createTempLink, hashPassword, purgeGuildTemps, revokeTempLink, usernamePattern, validPassword } from './auth.mjs';
import { groupNames, transferOwner } from './rooms.mjs';
import { connectionLogEnabled, lastConnection, listConnections } from './connections.mjs';

// ===== EVE 集成(每个社区各自配置):角色归属刷新、规则同步、退团处置 =====
const eveStates = new Map();
const eveSyncAttempts = registerLimiter(new Map(), 60_000);
// [fork] 外部系统替成员设密码：同一成员每分钟最多 5 次
const botPasswordSets = registerLimiter(new Map(), 60_000);
// [fork] 外部系统任命 OW：同一令牌每分钟最多 5 次（与同类写接口一致）
const botOwnerTransfers = registerLimiter(new Map(), 60_000);
const eveSystem = { id: null, name: 'EVE Online' };
// 昵称全服唯一:重名时加 #2…#9 后缀;都被占用则返回 null
// members:批量同步时同批里刚建 / 改名、还没写库的成员也算占用
function uniqueName(base, selfId, members = []) {
  const taken = name => [...data.users, ...members].some(item => item.id !== selfId && item.name.toLowerCase() === name.toLowerCase());
  if (!taken(base)) return base;
  for (let i = 2; i < 10; i++) {
    const name = `${[...base].slice(0, 126).join('')}#${i}`;
    if (!taken(name)) return name;
  }
  return null;
}
const mainOf = member => (member.identities || []).find(item => item.provider === 'eve' && item.main);
// 账号还加入了别的社区(或是站长):单个社区的 Bot / EVE 同步只能改本社区的身份,不能改全局的昵称与外部身份
const sharedAccount = member => Boolean(member.superAdmin || guildIdsOf(member.id).length > 1);
// 社区开了「锁定外部身份」:外部身份是全局账号字段,本人加入的任一社区锁定即不能自助绑定、解绑或更换主角色。
// [fork] 为什么走 externalPolicyOf:社区设置没设过(undefined)时回落到 EVE_BIND_LOCKED 环境变量,升级后生产 .env 的行为不变
const identitiesLocked = userId => guildIdsOf(userId).some(id => externalPolicyOf(guildData(id).settings).lockExternalIdentities);

// 按社区 g 的规则算出成员的新记录;返回 { next } 或 { kick: true }。外部接管模式只刷新归属,不动身份
function eveApply(g, member, cfg = eveConfig(g)) {
  if (cfg.authority !== 'builtin') return { next: member };
  const result = eve.nextRole(cfg, member, g.rooms);
  if (result.kick) return { kick: true };
  let next = result.role === member.role && result.scope === member.scope ? member : { ...member, role: result.role, scope: result.scope };
  const main = mainOf(next);
  if (cfg.syncNickname && main && next.role !== 'guest' && !sharedAccount(member)) {
    const name = uniqueName(eve.nickname(main), member.id);
    if (name && name !== next.name) next = { ...next, name };
  }
  return { next };
}

// 刷新社区里全部已绑定角色的归属并执行规则;返回统计
async function eveSync(view, actor = eveSystem) {
  const ids = view.members.flatMap(member => (member.identities || []).filter(item => item.provider === 'eve').map(item => item.id));
  const counts = { checked: ids.length, updated: 0, demoted: 0, kicked: 0 };
  if (!ids.length) return counts;
  const found = await eve.affiliation(ids);
  const info = new Map();
  for (const [id, aff] of found) info.set(id, await eve.describe(aff));
  // 网络请求期间数据可能已变(社区可能已被删):按最新数据计算,全部结果合并成一次写入
  const g = guildData(view.id);
  if (!g) return counts;
  const cfg = eveConfig(g);
  let state = g;
  const members = [];
  const kicked = [];
  const demoted = [];
  const changed = [];
  for (const current of g.members) {
    if (!current.identities?.some(item => item.provider === 'eve')) {
      members.push(current);
      continue;
    }
    const identities = current.identities.map(item => (item.provider === 'eve' && info.has(item.id) ? { ...item, ...info.get(item.id), syncedAt: Date.now() } : item));
    const { next: applied, kick } = eveApply(g, { ...current, identities }, cfg);
    if (kick) {
      kicked.push(current);
      state = withLog(state, actor, 'log.eveKick', current, '', termParams(g.settings));
      continue;
    }
    // 还在别的社区的账号:刷新后的归属只用来判定本社区身份,不写回全局的外部身份
    const next = sharedAccount(current) ? { ...current, role: applied.role, scope: applied.scope } : applied;
    if (next.role === 'guest' && current.role !== 'guest') {
      demoted.push(current.id);
      state = withLog(state, actor, 'log.eveDemote', current);
    } else if (next.role !== current.role || next.scope !== current.scope || next.name !== current.name) counts.updated++;
    if (next.role !== current.role || next.scope !== current.scope) changed.push(current.id);
    members.push(next);
  }
  persistGuild(g, { ...state, members });
  for (const member of kicked) finishKick(g, member, actor);
  for (const id of demoted) demoteGuest(g, id);
  evictUnwelcome(g, changed);
  Object.assign(counts, { kicked: kicked.length, demoted: demoted.length });
  notify();
  return counts;
}
// SSO 回调:换令牌、验签、查归属,再按意图绑定 / 登录 / 加入 / 自动建号(都在发起授权时所在的社区);返回跳回首页时带的 hash
const eveFail = code => { throw Object.assign(new Error(code), { eve: code, status: 400 }); };
async function eveCallback(res, pending, code) {
  if (!guildData(pending.guildId)) eveFail('state');
  const cfg = eveConfig(guildData(pending.guildId));
  if (!cfg.enabled || !cfg.clientId) eveFail('disabled');
  const token = await eve.exchangeCode({ code, verifier: pending.verifier, clientId: cfg.clientId, clientSecret: cfg.clientSecret });
  const character = await eve.verifyToken(token, cfg.clientId);
  const aff = (await eve.affiliation([character.id])).get(character.id);
  if (!aff) eveFail('sso');
  const identity = { provider: 'eve', id: character.id, name: character.name, ...(await eve.describe(aff)), syncedAt: Date.now() };
  // 以下按网络请求之后的最新数据判断
  const g = guildData(pending.guildId);
  if (!g) eveFail('state');
  // 角色绑定在全局账号上:同一个 EVE 角色全服只属于一个账号
  const holderUser = data.users.find(item => item.identities?.some(entry => entry.provider === 'eve' && entry.id === character.id));
  const refresh = list => list.map(entry => (entry.provider === 'eve' && entry.id === character.id ? { ...identity, main: entry.main } : entry));
  // 本人走 SSO:全局外部身份照常刷新;身份只改本社区的
  const save = (before, next) => {
    persistGuild(g, { ...g, members: [...g.members.filter(item => item.id !== next.id), next] });
    if (next.role === 'guest' && before.role !== 'guest') demoteGuest(g, next.id);
    if (next.role !== before.role || next.scope !== before.scope) evictUnwelcome(g, [next.id]);
  };
  if (pending.intent === 'bind') {
    const self = g.members.find(item => item.id === pending.memberId);
    if (!self) eveFail('state');
    if (holderUser && holderUser.id !== self.id) eveFail('boundOther');
    const list = self.identities || [];
    const identities = holderUser ? refresh(list) : [...list, { ...identity, main: !list.some(entry => entry.provider === 'eve') }];
    const { next, kick } = eveApply(g, { ...self, identities }, cfg);
    if (kick) {
      kickMember(g, self, eveSystem);
      eveFail('left');
    }
    save(self, next);
    notify();
    return '#eve=bound';
  }
  if (banned(g, '', pending.device, null, null, [identity])) eveFail('banned');
  if (holderUser) {
    // 主号或任一已绑定小号登录,都进同一个账号;已是本社区成员按规则刷新身份,还不是则按规则加入(陌生人按策略拒绝或设为游客)
    const holder = g.members.find(item => item.id === holderUser.id);
    let next;
    if (holder) {
      const result = eveApply(g, { ...holder, identities: refresh(holder.identities) }, cfg);
      if (result.kick) {
        kickMember(g, holder, eveSystem);
        eveFail('left');
      }
      next = result.next;
    } else {
      if (cfg.authority !== 'builtin') eveFail('externalOnly');
      if (g.members.filter(item => !item.temp).length >= memberMax) eveFail('memberLimit');
      if (banned(g, holderUser.name, pending.device, holderUser.id, holderUser.devices, holderUser.identities)) eveFail('banned');
      const hit = eve.evaluate(cfg, [identity], g.rooms);
      if (!hit && cfg.unmatched !== 'guest') eveFail('notAllowed');
      next = { ...holderUser, identities: refresh(holderUser.identities), role: hit?.role || 'guest', ...(hit?.scope && { scope: hit.scope }), joinedAt: Date.now() };
    }
    const account = startSession(res, { ...next, lastGuildId: g.id }, true, pending.device, true);
    save(holder || { role: null }, account);
    closeRevokedStreams(userById(account.id), notice('notice.replacedLogin'));
    notify();
    return '';
  }
  // 新账号:外部接管模式不自动建号;内置规则模式按规则给身份,陌生人按策略拒绝或设为游客
  if (cfg.authority !== 'builtin') eveFail('externalOnly');
  if (g.members.filter(item => !item.temp).length >= memberMax) eveFail('memberLimit');
  const hit = eve.evaluate(cfg, [identity], g.rooms);
  if (!hit && cfg.unmatched !== 'guest') eveFail('notAllowed');
  const base = cfg.syncNickname ? eve.nickname(identity) : [...character.name].slice(0, 128).join('');
  const name = uniqueName(base) || `${[...base].slice(0, 123).join('')}#${randomBytes(2).toString('hex')}`;
  if (banned(g, name, pending.device, null, null, [identity])) eveFail('banned');
  const fresh = { id: randomUUID(), username: null, name, role: hit?.role || 'guest', ...(hit?.scope && { scope: hit.scope }), joinedAt: Date.now(), createdAt: Date.now(), lastGuildId: g.id, sessions: [], identities: [{ ...identity, main: true }] };
  persistGuild(g, { ...g, members: [...g.members, startSession(res, fresh, true, pending.device)] });
  notify();
  return '';
}

// 后台每小时静默同步(各社区分别:仅启用且为内置规则模式)
setInterval(() => {
  for (const { id } of data.guilds) {
    const g = guildData(id);
    const cfg = eveConfig(g);
    if (cfg.enabled && cfg.authority === 'builtin') eveSync(g).catch(error => console.warn('EVE 定时同步失败', error.message));
  }
}, Number(process.env.EVE_SYNC_MS) || 3_600_000).unref();

// ===== 外部管理 Bot API(/api/v1/*):Bearer 令牌鉴权,供 Alliance Auth、SeAT、Neucore 等外部系统调用 =====
const botScopes = ['members:read', 'members:write', 'alerts:write', 'ops:read', 'audit:read', 'members:admin'];
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
// Bot 只能授予这些身份;OW / VP / MA 既不能授予,也不能被 Bot 降级或移出
const botRoles = ['ca', 'ca2', 'member', 'vip', 'guest'];
const botProtected = role => ['owner', 'vp', 'ma'].includes(role);
// [fork] BOT_MANAGE_PROTECTED=1:SeAT 全权管理 OW / VP / MA 与所有人的密码(默认关 = 与上游逐字节一致)。
// 受保护操作(给 OW/VP/MA 设密码、sync 改 vp/ma、POST /api/v1/guild/owner)都要求此开关打开且令牌有 members:admin;sync 另需该条显式 manageProtected:true
const botManageProtected = process.env.BOT_MANAGE_PROTECTED === '1';
// [fork] seat13 的几条界面文案(令牌权限勾选框的标签、「此账号由 SeAT 管理」的说明)。不整文件覆盖上游的 i18n/app.js、i18n/html.js(那两个文件很大、每个上游版本都会改,
// 覆盖了就会让追上游很痛苦),而是由服务端在 /i18n.js 末尾追加 Object.assign(zh / en, …)。静态文案,所有人一样
const forkStrings = {
  zh: { 'ui.botScopeAdmin': '管理管理层(OW/VP/MA)身份与密码（服务器需开启 BOT_MANAGE_PROTECTED）', 'app.bot.scope.members:admin': '管理层',
    'app.account.externalManaged': '此账号由 SeAT 管理：请到 SeAT 的「我的 RallyVox」页修改用户名和密码。',
    'app.profile.avatarManaged': '头像由 SeAT 同步，使用你 EVE 主角色的肖像。',
    // [fork] 频道移动（FRONT）：拖拽与设置里的「移动到…」共用；{room} 由 confirm 填入频道名
    'app.room.moveTo': '移动到…', 'app.room.moveTop': '顶层', 'app.room.moveHere': '移动',
    'app.room.moveDropTop': '移到顶层', 'app.room.moveConfirmHidden': '移动「{room}」会改变隐藏状态，确定继续吗？',
    // [fork] 同级排序（FRONT2）：频道设置里 ▲ / ▼ 按钮的悬停 / 无障碍标签
    'app.room.moveUp': '上移', 'app.room.moveDown': '下移',
    // [fork seat29] 只在对应开关打开时合并,默认环境 /i18n.js 逐字节不变
    ...(alertGroupsEnabled && { 'app.alert.scope.groups': '按小组(权限组)', 'app.alert.pickGroups': '选择小组(权限组)', 'err.alertGroup': '不能向所选权限组发作战通知。' }),
    // [fork seat30] 成员对象不再带 online,临时访客数不出「在线」,文案去掉这部分;开关关着时不合并,保持上游原文案
    ...(rosterByRoleEnabled && { 'app.roster.countRoles': '共 {total} 人', 'app.temp.summary': '{room} · 已用 {uses} · {time} 到期', 'app.temp.purgeAll': '一键清退全部临时访客({count} 人)' }),
    ...(botGroupDeleteEnabled && { 'err.botGroupDelete': 'Bot 删除权限组未开启。' }) },
  en: { 'ui.botScopeAdmin': 'Manage admin (OW/VP/MA) roles and passwords (the server needs BOT_MANAGE_PROTECTED)', 'app.bot.scope.members:admin': 'Admins',
    'app.account.externalManaged': 'This account is managed by SeAT. Change your username and password on the "My RallyVox" page in SeAT.',
    'app.profile.avatarManaged': "Your avatar is your EVE main character's portrait (synced from SeAT).",
    'app.room.moveTo': 'Move to…', 'app.room.moveTop': 'Top level', 'app.room.moveHere': 'Move',
    'app.room.moveDropTop': 'Move to top level', 'app.room.moveConfirmHidden': 'Moving "{room}" changes its hidden state. Continue?',
    'app.room.moveUp': 'Move up', 'app.room.moveDown': 'Move down',
    ...(alertGroupsEnabled && { 'app.alert.scope.groups': 'By group', 'app.alert.pickGroups': 'Groups', 'err.alertGroup': 'You cannot send an alert to the selected group.' }),
    ...(rosterByRoleEnabled && { 'app.roster.countRoles': '{total} members', 'app.temp.summary': '{room} · used {uses} · expires {time}', 'app.temp.purgeAll': 'Remove all temporary guests ({count})' }),
    ...(botGroupDeleteEnabled && { 'err.botGroupDelete': 'Deleting groups via the bot API is not enabled.' }) },
};
// [fork] LISTEN_MAX 的界面文案:只有上限不是默认的 3 时才追加覆盖(默认环境下 forkStringsSnippet 的输出与现在逐字节一致)。
// 数字写死在上游 i18n/server.js 的 err.listenLimit 与 i18n/app.js 的 app.room.listenFrom(CRLF 大文件,不整文件覆盖),这里照现有 seat13 的做法按需覆盖。
// 标点沿用上游:zh 用半角逗号与括号;不限(0 / unlimited / infinite)时去掉数字、措辞换成「不限 / any number」
const listenMaxStrings = (() => {
  if (listenMax === 3) return { zh: {}, en: {} };
  const n = Number.isFinite(listenMax) ? listenMax : null;
  return {
    zh: {
      'err.listenLimit': n ? `监听频道最多 ${n} 个,旁听最多 2 个。` : '监听频道不限个数,旁听最多 2 个。',
      'app.room.listenFrom': n ? `单向监听其他频道(最多 ${n} 个)` : '单向监听其他频道',
    },
    en: {
      'err.listenLimit': n ? `A channel can listen to up to ${n} channels; you can monitor up to 2.` : 'A channel can listen to any number of channels; you can monitor up to 2.',
      'app.room.listenFrom': n ? `Listen to other channels (up to ${n})` : 'Listen to other channels',
    },
  };
})();
const forkStringsSnippet = `\n// [fork] seat13 的界面文案\n{ Object.assign(zh, ${JSON.stringify({ ...forkStrings.zh, ...listenMaxStrings.zh })}); Object.assign(en, ${JSON.stringify({ ...forkStrings.en, ...listenMaxStrings.en })}); }\n`;
// [fork] D4:身份显示名改随社区快照(guild.roleNames)下发,不再注入公开的 /i18n.js;这里只输出我们的界面文案。
// 签名接受并忽略调用处传来的 roleNames 参数,以免 server.mjs 的调用点（另一作业负责）报错。
export const i18nSnippet = (..._ignored) => forkStringsSnippet;
const botAttempts = registerLimiter(new Map(), 60_000);
// 一次性免密激活链接:只存令牌摘要,内存保存 15 分钟,不落盘
const activateTokens = new Map();
function botMember(member) {
  const { id, name, role, scope, muted, online, room, joinedAt } = publicMember(member);
  // 语音时长按整秒(不按小时取整),供 SeAT / AA 统计活跃、清理僵尸号
  // [fork] username / hasPassword：外部系统据此告诉成员「登录名是什么、有没有设过密码」（不含口令哈希）
  return { id, name, role, scope, muted, online, room, joinedAt, username: member.username ?? null, hasPassword: Boolean(member.passwordHash), identities: member.identities || [], groups: member.groups || [],
    voiceSeconds: Math.floor(member.voiceSeconds || 0), weekVoiceSeconds: Math.floor(weekSeconds(member)), active: weekSeconds(member) >= activeSeconds, level: levelOf(member.voiceSeconds) };
}

// 频道的三条访问规则(进入 / 可见 / 看人数),meta 与 rooms/:id/access 共用。
// [fork] 保留我们 meta / access 响应里的 id / num / name / parent / mode(上游这个函数只有规则字段)
const roomAccess = room => ({ id: room.id, num: room.num, name: room.name, parent: room.parent || null, mode: room.mode,
  hidden: Boolean(room.hidden), minRole: room.minRole || null, allowedGroups: room.allowedGroups || [], seeMinRole: room.seeMinRole || null, seeGroups: room.seeGroups || [],
  peekMinRole: room.peekMinRole || null, peekGroups: room.peekGroups || [] });

// Bot 看到的黑名单条目:不含设备指纹
const botBan =ban => ({ id: ban.id, name: ban.name, userId: ban.userId || null, externalIds: ban.externalIds || [], reason: ban.reason || '', by: ban.by || '', at: ban.at });

// 拉黑社区内的成员:移出本社区、写黑名单(账号、昵称、设备与全部外部身份),对方收到被拉黑提示;返回黑名单条目
function banMember(g, subject, actor, reason) {
  const ban = { id: randomUUID(), guildId: g.id, userId: subject.id, name: subject.name, devices: subject.devices || [], externalIds: (subject.identities || []).map(item => `${item.provider}:${item.id}`), reason, by: actor.name, at: Date.now() };
  persistGuild(g, withLog({ ...g, bans: [...g.bans, ban], members: g.members.filter(item => item.id !== subject.id) }, actor, 'log.ban', subject, reason));
  finishKick(g, subject, actor, notice('notice.banned', { name: actor.name }));
  return ban;
}

// 只读运维诊断:只给计数、开关与告警,不含任何密钥、成员信息、聊天内容、地址与目录路径
function diagnostics(g) {
  const sfu = sfuStatus();
  const count = map => [...map.values()].reduce((total, connections) => total + connections.size, 0);
  const memory = process.memoryUsage();
  const checks = [
    sfuLocalOnly && { id: 'sfu_public_ip', level: 'warn', detail: 'SFU_PUBLIC_IP is unset or loopback while PUBLIC_ORIGIN is public; remote clients cannot reach voice' },
    sfuBin && !sfu.running && { id: 'sfu_down', level: 'error', detail: 'SFU_BIN is set but the forwarder process is not running' },
    origin.startsWith('https://') && !trustProxy && { id: 'trust_proxy', level: 'warn', detail: 'PUBLIC_ORIGIN is https but TRUST_PROXY is not 1; rate limits see the proxy address' },
    backupStatus.enabled && backupStatus.lastError && { id: 'backup_failed', level: 'warn', detail: 'the last scheduled backup failed' },
    turnInfo().partial && { id: 'turn_partial', level: 'warn', detail: 'only one of TURN_URLS and TURN_SECRET is set; relay is disabled' },
  ].filter(Boolean);
  return {
    version, node: process.version, uptimeSec: Math.floor(process.uptime()),
    memoryMb: { rss: Math.round(memory.rss / 1_048_576), heapUsed: Math.round(memory.heapUsed / 1_048_576) },
    counts: { guilds: data.guilds.length, members: g.members.length, online: streams.size, inVoice: presence.size, streams: count(streams), overlays: count(overlays), rooms: g.rooms.length },
    sfu, backup: backupStatus, checks, recentErrors,
  };
}

// 仅认 Authorization: Bearer;按令牌限流;最近使用时间距上次记录超过 5 分钟才写库
function botAuth(req) {
  const raw = /^Bearer (\S+)$/.exec(req.headers.authorization || '')?.[1];
  const hash = raw && Buffer.from(digest(raw));
  let g;
  let token;
  for (const guild of hash ? data.guilds : []) {
    token = (guild.botTokens || []).find(item => timingSafeEqual(Buffer.from(item.hash), hash));
    if (token) {
      g = guildData(guild.id);
      break;
    }
  }
  if (!token) reject(401, 'err.botToken');
  limitMember(botAttempts, token.id, 60_000, 60, 'err.botRate');
  const now = Date.now();
  if (now - (token.lastUsedAt || 0) > 300_000) {
    persistGuild(g, { ...g, settings: { ...g.settings, botTokens: g.settings.botTokens.map(item => item.id === token.id ? { ...item, lastUsedAt: now } : item) } });
    notify();
  }
  return { token, g };
}

// 外部传入的身份列表:最多 20 条,字段截断,重复的 (provider, id) 只留一条;主角色只保留第一条,都没有则首条为主角色
function botIdentities(value) {
  if (!Array.isArray(value) || value.length > 20) reject(400, 'err.params');
  const now = Date.now();
  const list = value.map(item => {
    if (!item || typeof item !== 'object' || !/^[a-z0-9_-]{2,20}$/.test(item.provider || '')) reject(400, 'err.params');
    const field = (key, max) => text(String(item[key] ?? ''), max);
    const id = field('id', 64);
    if (!id) reject(400, 'err.params');
    return { provider: item.provider, id, name: field('name', 37) || id, corpId: field('corpId', 20), corpName: field('corpName', 64), corpTicker: field('corpTicker', 8),
      allianceId: field('allianceId', 20), allianceName: field('allianceName', 64), allianceTicker: field('allianceTicker', 8), main: item.main === true, syncedAt: now };
  }).filter((item, index, all) => all.findIndex(other => other.provider === item.provider && other.id === item.id) === index);
  const first = Math.max(0, list.findIndex(item => item.main));
  return list.map((item, index) => ({ ...item, main: index === first }));
}

// 单条成员同步的校验与计算(sync 与 sync-batch 共用):在工作副本 members 上算出结果,不写库、不推送;不合法直接 reject。
// 批量时逐条调用,后一条看得到前一条刚建 / 改的成员(同批重名、重复外部身份不会撞库)
// hasAdmin = 开关 BOT_MANAGE_PROTECTED 开且令牌有 members:admin;只有它和本条 manageProtected:true 同时成立时,才允许动 vp / ma
function syncMember(g, members, input, hasAdmin = false) {
  const find = (provider, id) => members.find(member => member.identities?.some(item => item.provider === provider && item.id === id));
  if (!input || typeof input !== 'object' || Array.isArray(input)) reject(400, 'err.params');
  const provider = /^[a-z0-9_-]{2,20}$/.test(input.provider || '') ? input.provider : reject(400, 'err.params');
  const externalId = text(String(input.externalId ?? ''), 64) || reject(400, 'err.params');
  // [fork] 三重门槛(开关开 + 令牌有 members:admin + 本条显式 manageProtected:true)才放开 vp / ma;owner 仍不允许(OW 只能走 /api/v1/guild/owner)。
  // 开关开着但令牌没 members:admin 却带了 manageProtected:true → 该条 403 err.botScope;开关关着时 manageProtected 被忽略,行为与现在一致
  const manage = input.manageProtected === true;
  if (manage && botManageProtected && !hasAdmin) reject(403, 'err.botScope');
  const roleAllowed = botManageProtected && hasAdmin && manage;
  const allowedRoles = roleAllowed ? [...botRoles, 'vp', 'ma'] : botRoles;
  if (!allowedRoles.includes(input.role)) reject(400, 'err.params');
  let scope;
  if (roles[input.role].scoped) {
    const room = g.rooms.find(item => item.id === input.scope);
    if (!room || (input.role === 'ca' ? !canHaveChildren(room, roomLevels) : !room.parent)) reject(400, input.role === 'ca' ? 'err.caScope' : 'err.ca2Scope');
    scope = room.id;
  }
  const given = input.identities === undefined ? null : botIdentities(input.identities);
  // 横向权限组(可选):须都是本社区已有的组;省略则不动原分组,传数组则整体替换
  let groups;
  if (input.groups !== undefined) {
    if (!Array.isArray(input.groups) || input.groups.length > maxGroups || input.groups.some(id => !(g.settings.groups || []).some(group => group.id === id))) reject(400, 'err.params');
    groups = [...new Set(input.groups)];
  }
  // 外部身份全服只属于一个账号(不限本社区)
  const anyHolder = (p, id) => data.users.find(user => user.identities?.some(item => item.provider === p && item.id === id));
  // 外部 ID 与身份列表里的角色只能属于同一个成员
  const owners = new Set([find(provider, externalId), ...(given || []).map(item => find(item.provider, item.id))].filter(Boolean));
  if (owners.size > 1) reject(409, 'err.eveBoundOther');
  // [fork] 孤儿接回要改 existing,所以用 let(上游同)
  let [existing] = owners;
  // [fork] vp 与界面同一上限(每社区最多 3 位);批量按顺序处理,这里的工作副本 members 已含前面各条的结果
  if (input.role === 'vp' && roleAllowed && existing?.role !== 'owner' && members.filter(item => item.role === 'vp' && item.id !== existing?.id).length >= 3) reject(409, 'err.vpLimit');
  const nick = text(input.name, 128);
  // 防回流(先于外部身份占用检查,被拉黑的角色一律回 403):已拉黑的账号、昵称或外部身份(含预拉黑的角色)不能被定时同步再拉回社区
  const identities = given || existing?.identities || [{ provider, id: externalId }];
  if (banned(g, existing?.name || nick, null, existing?.id, existing?.devices, [{ provider, id: externalId }, ...identities])) reject(403, 'err.banned', termParams(g.settings));
  // 外部身份全服只属于一个账号:已绑在不是本社区成员的账号上就拒绝,不能借 Bot 把别人拉进来或抢走身份
  const holders = [anyHolder(provider, externalId), ...(given || []).map(item => anyHolder(item.provider, item.id))].filter(Boolean);
  // 孤儿账号自动接回:本社区没人持有这些身份,而全服恰好 1 个账号持有、它已不属于任何社区(被移出后留下的全局账号)且不是站长——
  // 接回本社区(保留用户名、密码与语音统计),再按正常同步刷新资料、身份与权限组;持有者不止一个、还在别的社区或是站长时照旧 409
  const orphan = !existing && holders.length && holders.every(user => user === holders[0]) && !holders[0].superAdmin && !guildIdsOf(holders[0].id).length
    && !members.some(member => member.id === holders[0].id) ? holders[0] : null;
  if (!orphan && holders.some(user => !owners.has(members.find(member => member.id === user.id)))) reject(409, 'err.eveBoundOther');
  if (orphan && banned(g, orphan.name, null, orphan.id, orphan.devices, orphan.identities)) reject(403, 'err.banned', termParams(g.settings));
  if (!existing && members.filter(item => !item.temp).length >= memberMax) reject(409, 'err.memberLimit', termParams(g.settings));
  if (!existing && !orphan) {
    const baseName = nick || [...externalId].slice(0, 128).join('');
    const name = uniqueName(baseName, undefined, members) || `${[...baseName].slice(0, 123).join('')}#${randomBytes(2).toString('hex')}`;
    const fresh = { id: randomUUID(), username: null, name, role: input.role, ...(scope && { scope }), ...(groups?.length && { groups }), joinedAt: Date.now(), sessions: [],
      identities: given || [{ provider, id: externalId, name: text(input.name, 37) || externalId, main: true, syncedAt: Date.now() }] };
    // [fork] 三重门槛放开时直接建成 vp / ma:同样记 log.botRoleProtected 并通知在线管理层(没有「旧身份」,日志里旧身份写 —)
    return { member: fresh, created: true, changed: true, protectedChange: roleAllowed && ['vp', 'ma'].includes(fresh.role), members: [...members, fresh] };
  }
  // 接回的孤儿账号按「本社区还没有身份、没有组」的新成员关系起算,下面照常算出身份、昵称、外部身份与组
  if (orphan) existing = { ...orphan, joinedAt: Date.now() };
  // OW / VP / MA 受保护:保留原身份与管辖频道,只刷新昵称与身份列表。
  // 权限组以外部系统为准(单一事实来源):显式传了 groups 时受保护身份也照常刷新,免得高管退出 SIG 后语音标签忘了撤
  // [fork] 三重门槛满足时,已存在的 vp / ma 不再走 guarded(按传入 role 更新,vp / ma 无管辖频道 scope 置空);现任 OW 始终保持 owner
  const guarded = existing.role === 'owner' || (botProtected(existing.role) && !roleAllowed);
  let next = guarded ? { ...existing } : { ...existing, role: input.role, scope };
  if (groups) next.groups = groups.length ? groups : undefined;
  // 还加入了别的社区(或是站长)的账号:只改本社区的身份,不动全局的昵称与外部身份
  const shared = sharedAccount(existing);
  if (!shared && nick && nick !== existing.name) next.name = uniqueName(nick, existing.id, members) || existing.name;
  if (!shared && given) next.identities = given;
  const roleChanged = next.role !== existing.role || next.scope !== existing.scope;
  const removed = (existing.groups || []).filter(id => !next.groups?.includes(id));
  const groupsChanged = removed.length > 0 || (next.groups || []).some(id => !existing.groups?.includes(id));
  // [fork] 身份发生升降且涉及受保护身份(升到 vp/ma,或从 vp/ma 降下来)时,写 log.botRoleProtected 而不是普通 log.botSync
  const protectedChange = roleChanged && !guarded && (['vp', 'ma'].includes(existing.role) || ['vp', 'ma'].includes(next.role));
  // 比较外部身份时忽略 syncedAt(每次同步都是新时间戳),否则带 identities 的定时同步每轮都被判为有变化、整批写库与推送
  const idsKey = list => JSON.stringify(list?.map(({ syncedAt, ...item }) => item));
  const changed = roleChanged || groupsChanged || next.name !== existing.name || idsKey(next.identities) !== idsKey(existing.identities);
  if (!changed) next = existing;
  return { member: next, existing, created: false, ...(orphan && { reattached: true }), guarded, shared, roleChanged, groupsChanged, removed, protectedChange, changed,
    members: orphan ? [...members, next] : changed ? members.map(item => (item.id === existing.id ? next : item)) : members };
}
// 同步写库之后的善后(只管本社区的语音):降为游客按游客处理;身份变了或被撤了组,收回说话态;已无权留在当前频道的移回接待频道
function afterSync(g, results) {
  const evict = [];
  for (const { member, existing, roleChanged, groupsChanged, removed } of results) {
    if (!existing || (!roleChanged && !groupsChanged)) continue;
    const active = presence.get(member.id);
    if (member.role === 'guest' && existing.role !== 'guest') demoteGuest(g, member.id);
    else if ((roleChanged || removed.length) && active?.guildId === g.id) clearTalk(active);
    evict.push(member.id);
  }
  if (evict.length) evictUnwelcome(g, evict);
}

// [fork] 给本社区所有在线的 owner / vp / ma 发系统通知(SeAT 做完受保护操作后让现任管理层知情;不含口令)。
// 通知经 SSE 的 notice 事件送达;离线成员下次上线也不补发(审计靠管理日志)
function tellManagement(g, code, params) {
  for (const member of g.members) {
    if (!['owner', 'vp', 'ma'].includes(member.role)) continue;
    if (streams.has(member.id)) tell(member.id, 'notice', notice(code, params));
  }
}
// [fork] 受保护身份变更的日志细节(旧 → 新);新建成员没有旧身份,写 —
const roleChangeDetail = (g, result) => [{ code: 'log.roleChange', params: { from: result.existing ? botRoleName(g, result.existing.role, result.existing.scope) : '—', to: botRoleName(g, result.member.role, result.member.scope) } }];
// [fork] 受保护身份变更日志的旧 / 新身份描述:scoped 身份(CA/CA2)带管辖频道,其余用身份名(前端按语言渲染)
const botRoleName = (g, role, scope) => {
  const scoped = roles[role].scoped && g.rooms.find(item => item.id === scope);
  const name = { code: roles[role].name };
  return scoped ? { code: 'log.scopedRole', params: { role: name, room: scoped.name } } : name;
};

async function botRoute(req, res, path, searchParams, { token, g }) {
  const need = scope => token.scopes.includes(scope) || reject(403, 'err.botScope');
  const actor = { id: null, name: token.name, botId: token.id };
  const base = origin || `http://${req.headers.host}`;
  const tail = prefix => {
    try {
      return decodeURIComponent(path.slice(prefix.length));
    } catch {
      reject(400, 'err.params');
    }
  };
  const find = (provider, id) => g.members.find(member => member.identities?.some(item => item.provider === provider && item.id === id));
  if (req.method === 'GET' && path === '/api/v1/diagnostics') {
    need('ops:read');
    return reply(res, 200, diagnostics(g));
  }
  if (req.method === 'GET' && path === '/api/v1/meta') {
    need('members:read');
    const guild = guildView(g);
    return reply(res, 200, {
      guild: { name: guild.name, number: guild.number, reception: guild.reception, lang: guild.lang, timeZone: guild.timeZone },
      // [fork seat28] 频道按同级排序键输出,与界面看到的顺序一致(SeAT 插件据此展示频道列表)。
      rooms: sortRooms(g.rooms).map(roomAccess),
      groups: (g.settings.groups || []).map(({ id, name }) => ({ id, name })),
      roles: botRoles.map(id => ({ id, name: t('zh-CN', roles[id].name), nameEn: t('en', roles[id].name) })),
      roleNames: g.settings.roleNames || {},
      // [fork] 供 SeAT 判断:当前 OW 成员 id(没有则 null)、BOT_MANAGE_PROTECTED 开关状态、本次请求令牌自己的权限数组
      ownerId: g.members.find(item => item.role === 'owner')?.id ?? null,
      manageProtected: botManageProtected,
      tokenScopes: token.scopes,
      // [fork] ALERT_FORWARD 是否打开(供 SeAT 插件决定要不要拉取作战通知外推)
      alertForward: alertForwardEnabled,
      // [fork seat29] 仅开关打开时出现:SeAT 插件据此判断服务端是否允许删组 / 按组发通知
      ...(botGroupDeleteEnabled && { botGroupDelete: true }),
      ...(alertGroupsEnabled && { alertGroups: true }),
      // [fork] ROOM_LEVELS(供 SeAT 插件决定 CA 作用范围可选哪些层级)
      roomLevels,
    });
  }
  // [fork] ALERT_FORWARD=1 时,SeAT 插件拉取「勾了外推」的作战通知转发的 QQ 群(ops:read)。
  //   开关没开 → enabled:false 空列表;开了只返回 external:true 且 at > since 的,按 at 从旧到新最多 limit 条(默认 50,1–100)。
  //   room 从 g.rooms 里取 {id,name,num}(找不到则 null);level 只输出 normal / urgent(与存储同口径)。
  if (req.method === 'GET' && path === '/api/v1/alerts') {
    need('ops:read');
    const number = (key, fallback) => {
      const value = Number(searchParams.get(key) ?? fallback);
      return Number.isFinite(value) ? value : reject(400, 'err.params');
    };
    const since = number('since', 0);
    const limit = number('limit', 50);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) reject(400, 'err.params');
    if (!alertForwardEnabled) return reply(res, 200, { enabled: false, alerts: [] });
    const alerts = [...g.alerts]
      .filter(alert => alert.external === true && alert.at > since)
      .sort((a, b) => a.at - b.at)
      .slice(0, limit)
      .map(alert => {
        const room = g.rooms.find(item => item.id === alert.room);
        return { id: alert.id, at: alert.at, startAt: alert.startAt, level: alert.level === 'urgent' ? 'urgent' : 'normal',
          title: alert.title, note: alert.note || '', byName: alert.byName,
          room: room ? { id: room.id, name: room.name, num: room.num } : null,
          scope: { type: alert.scope.type }, targets: alert.targets.length };
      });
    return reply(res, 200, { enabled: true, alerts });
  }
  if (req.method === 'GET' && path === '/api/v1/members') {
    need('members:read');
    const provider = searchParams.get('provider');
    const externalId = searchParams.get('externalId');
    if ((provider === null) !== (externalId === null)) reject(400, 'err.params');
    // 可叠加的过滤:online=1 只要在线的;room=<频道 id> 只要此刻在该语音频道里的(频道不存在时为空)
    const online = ['1', 'true'].includes(searchParams.get('online'));
    const room = searchParams.get('room');
    // [fork] CONNECTION_LOG=1 且令牌有 audit:read 时，每个成员多一个 connection（最近一次进入语音的 IP 与客户端；离线成员为 null）
    const withConnection = connectionLogEnabled && token.scopes.includes('audit:read');
    const list = (provider === null ? g.members : [find(provider, externalId)].filter(Boolean)).map(botMember)
      .map(member => (withConnection ? { ...member, connection: lastConnection(member.id) } : member))
      .filter(member => (!online || member.online) && (room === null || member.room === room));
    return reply(res, 200, { members: list });
  }
  if (req.method === 'GET' && path === '/api/v1/bans') {
    need('members:read');
    // 不含设备指纹
    return reply(res, 200, { bans: g.bans.map(botBan) });
  }
  // 审计只读(audit:read,默认不勾选):同设备多号分组只给成员资料,不含设备指纹、会话、邮箱
  if (req.method === 'GET' && path === '/api/v1/alts') {
    need('audit:read');
    return reply(res, 200, { groups: altGroups(g).groups.map(list => list.map(member => ({ id: member.id, name: member.name, role: member.role, joinedAt: member.joinedAt ?? null, identities: member.identities || [] }))) });
  }
  // 管理日志:默认最新在前取 limit 条;带 since 时只取 at > since 的,从旧到新取 limit 条(便于增量归档)
  if (req.method === 'GET' && path === '/api/v1/logs') {
    need('audit:read');
    const number = (key, fallback) => {
      const value = Number(searchParams.get(key) ?? fallback);
      return Number.isFinite(value) ? value : reject(400, 'err.params');
    };
    const limit = Math.min(500, Math.max(1, Math.floor(number('limit', 100))));
    const since = searchParams.get('since') === null ? null : number('since');
    const sorted = [...g.logs].sort((a, b) => a.at - b.at);
    const picked = since === null ? sorted.slice(-limit).reverse() : sorted.filter(log => log.at > since).slice(0, limit);
    return reply(res, 200, { logs: picked.map(({ id, at, actor, actorName, actionCode, action, targetName, detail }) => ({ id, at, actor, actorName, actionCode, action, targetName, detail })) });
  }
  // [fork] 连接记录(audit:read；CONNECTION_LOG=1 才有数据)：谁、从哪个 IP、用什么客户端进入语音。从旧到新排列：带 since 时取 at > since 的最旧 limit 条(增量归档)，
  // 不带 since 时取最新的 limit 条(默认 200，最多 500)；member=<成员 id> 只看某人。enabled=false 表示服务端没开这项记录
  if (req.method === 'GET' && path === '/api/v1/connections') {
    need('audit:read');
    const number = (key, fallback) => {
      const value = Number(searchParams.get(key) ?? fallback);
      return Number.isFinite(value) ? value : reject(400, 'err.params');
    };
    const limit = Math.min(500, Math.max(1, Math.floor(number('limit', 200))));
    const since = searchParams.get('since') === null ? null : number('since');
    return reply(res, 200, { enabled: connectionLogEnabled, connections: listConnections({ since, limit, memberId: searchParams.get('member'), guildId: g.id }) });
  }
  // 语音进出日志(audit:read):按写入顺序从旧到新;seq 是自增游标,after=<seq> 只取它之后的,limit 1–500(默认 100),供考勤 / 点名增量归档
  if (req.method === 'GET' && path === '/api/v1/voice-logs') {
    need('audit:read');
    const after = Number(searchParams.get('after') ?? 0);
    const limit = Number(searchParams.get('limit') ?? 100);
    if (!Number.isSafeInteger(after) || after < 0 || !Number.isFinite(limit)) reject(400, 'err.params');
    return reply(res, 200, { logs: store.voiceLogsAfter(g.id, after, Math.min(500, Math.max(1, Math.floor(limit)))) });
  }
  if (req.method === 'DELETE' && path.startsWith('/api/v1/members/')) {
    need('members:write');
    const subject = g.members.find(item => item.id === tail('/api/v1/members/'));
    if (!subject) reject(404, 'err.memberMissing');
    // 频道所有者永远不能被外部接口移出;VP / MA 须生效的「允许外部接口移出总管理与全频道管理员」。
    // [fork] 为什么走 externalPolicyOf:社区设置没设过时回落 BOT_REMOVE_PROTECTED 环境变量,升级后生产 .env 的行为不变
    if (subject.role === 'owner' || (botProtected(subject.role) && !externalPolicyOf(g.settings).botCanRemoveProtected)) reject(403, 'err.botProtectedRole');
    // ?deleteOrphan=1(不带时看 BOT_DELETE_ORPHAN=1,默认关):移出后该账号已不属于任何社区且不是站长,就连同会话物理删除账号
    const orphanParam = searchParams.get('deleteOrphan');
    const dropOrphan = orphanParam === null ? process.env.BOT_DELETE_ORPHAN === '1' : ['1', 'true'].includes(orphanParam);
    const dropAccount = () => {
      if (!dropOrphan || guildIdsOf(subject.id).length || userById(subject.id).superAdmin) return {};
      persist({ ...data, users: data.users.filter(user => user.id !== subject.id) });
      return { accountDeleted: true };
    };
    // ?ban=1:移出的同时拉黑(带外部身份与设备,防 SeAT / AA 定时器再同步回来);默认仍只移出
    if (['1', 'true'].includes(searchParams.get('ban'))) {
      const ban = banMember(g, subject, actor, text(searchParams.get('reason') || '', 80));
      const dropped = dropAccount();
      notify();
      return reply(res, 200, { ok: true, ban: botBan(ban), ...dropped });
    }
    kickMember(g, subject, actor, 'log.botKick');
    const dropped = dropAccount();
    notify();
    return reply(res, 200, { ok: true, ...dropped });
  }
  if (req.method === 'DELETE' && path.startsWith('/api/v1/bans/')) {
    need('members:write');
    const ban = g.bans.find(item => item.id === tail('/api/v1/bans/'));
    if (!ban) reject(404, 'err.banMissing');
    persistGuild(g, withLog({ ...g, bans: g.bans.filter(item => item !== ban) }, actor, 'log.unban', { name: ban.name }));
    notify();
    return reply(res, 200, { ok: true });
  }
  // 临时访客链接:列表带此刻在线的访客数;完整链接社区设了前缀时走 /g/<前缀>
  const tempView = link => ({ id: link.id, code: link.code, roomId: link.roomId, label: link.label, allowTalk: link.allowTalk, maxUses: link.maxUses, uses: link.uses, expiresAt: link.expiresAt, by: link.by, at: link.at,
    online: g.members.filter(member => member.temp?.linkId === link.id && streams.has(member.id)).length });
  const tempUrl = link => `${base}/${g.settings.slug ? `g/${g.settings.slug}` : ''}#temp=${link.code}`;
  if (req.method === 'GET' && path === '/api/v1/temp-links') {
    need('members:read');
    return reply(res, 200, { links: g.invites.filter(item => item.kind === 'temp' && item.expiresAt > Date.now()).map(tempView) });
  }
  if (req.method === 'DELETE' && path.startsWith('/api/v1/temp-links/')) {
    need('members:write');
    const purged = revokeTempLink(g, actor, tail('/api/v1/temp-links/'), ['1', 'true'].includes(searchParams.get('purge')));
    notify();
    return reply(res, 200, { ok: true, purged });
  }
  // [fork seat29] BOT_GROUP_DELETE=1:Bot 删除权限组(默认关,开关没开先拒绝,免得靠 404 / 409 探测组是否存在)。
  // 语义与网页 /api/guild-groups 的 delete 完全一致:被任一频道规则引用则 409,否则删组并清掉所有成员身上的这个组,记 1 条日志。
  // 不做幂等:重复删同一个 id 第二次是 404,SeAT 插件据此判断「已经没了」。
  if (req.method === 'DELETE' && path.startsWith('/api/v1/groups/')) {
    need('members:write');
    if (!botGroupDeleteEnabled) reject(403, 'err.botGroupDelete');
    const id = tail('/api/v1/groups/');
    const list = g.settings.groups || [];
    const group = list.find(item => item.id === id);
    if (!group) reject(404, 'err.groupMissing');
    if (g.rooms.some(room => ruleGroups(room).includes(group.id))) reject(409, 'err.groupInUse');
    const members = g.members.map(item => (item.groups?.includes(group.id) ? { ...item, groups: item.groups.filter(groupId => groupId !== group.id) } : item));
    const groups = list.filter(item => item !== group);
    persistGuild(g, withLog({ ...g, settings: { ...g.settings, groups }, members }, actor, 'log.groupDelete', { name: group.name }, '', {}, logMeta(g, [], [group.id])));
    notify();
    return reply(res, 200, { ok: true, groups: groups.map(({ id, name }) => ({ id, name })) });
  }
  if (req.method !== 'POST') reject(404, 'err.notFound');
  // 批量同步放宽到 256 KB(100 人的身份列表),其余接口仍是默认 32 KB
  const input = await body(req, path === '/api/v1/members/sync-batch' ? 262_144 : 32_768);
  // 频道三条访问规则:hidden、进入 minRole / allowedGroups、可见 seeMinRole / seeGroups、看人数 peekMinRole / peekGroups。
  // 只改传了的字段(身份传 '' 或 null 清除,组传 [] 清除);设了可见规则的频道自动隐藏、不能取消隐藏;隐藏须有进入或可见规则,都没有时自动取消隐藏。
  // [fork] 保留三级深度:接待频道及其任意上级都不能设限制 / 隐藏(按 roomPath 深查);级联驱逐全部下级,peek 也算 restricted
  const access = /^\/api\/v1\/rooms\/([^/]+)\/access$/.exec(path);
  if (access) {
    need('members:write');
    const room = g.rooms.find(item => item.id === access[1]);
    if (!room) reject(404, 'err.roomMissing');
    const next = { ...room };
    for (const key of ['minRole', 'seeMinRole', 'peekMinRole']) {
      if (input[key] === undefined) continue;
      if (input[key] !== null && input[key] !== '' && (!Object.hasOwn(roles, input[key]) || input[key] === 'guest')) reject(400, 'err.params');
      next[key] = input[key] || undefined;
    }
    for (const key of ['allowedGroups', 'seeGroups', 'peekGroups']) {
      if (input[key] === undefined) continue;
      if (!Array.isArray(input[key]) || input[key].length > maxGroups || input[key].some(id => !(g.settings.groups || []).some(group => group.id === id))) reject(400, 'err.params');
      next[key] = input[key].length ? [...new Set(input[key])] : undefined;
    }
    if (input.hidden !== undefined && typeof input.hidden !== 'boolean') reject(400, 'err.params');
    const see = hasSeeRule(next);
    const enter = Boolean(next.minRole || next.allowedGroups);
    if (input.hidden === false && see) reject(400, 'err.seeNeedHidden');
    if (input.hidden === true && !see && !enter) reject(400, 'err.hiddenNeedRole');
    next.hidden = see || ((input.hidden ?? Boolean(room.hidden)) && enter) || undefined;
    const reception = receptionRoom(g);
    const restricted = enter || see || Boolean(next.peekMinRole || next.peekGroups?.length);
    if (restricted && (room.id === reception.id || roomPath(reception).includes(room.id))) reject(400, 'err.reception');
    const same = key => JSON.stringify(next[key] ?? null) === JSON.stringify(room[key] ?? null);
    const role = value => ({ code: value ? roles[value].name : 'log.allRoles' });
    const groups = ids => (ids ? groupNames(g, ids) : { code: 'log.groupsNone' });
    const changes = [
      !same('hidden') && { code: next.hidden ? 'log.roomHiddenOn' : 'log.roomHiddenOff' },
      !same('minRole') && { code: 'log.minRole', params: { value: role(next.minRole) } },
      !same('allowedGroups') && (next.allowedGroups ? { code: 'log.roomGroups', params: { value: groupNames(g, next.allowedGroups) } } : { code: 'log.roomGroupsClear' }),
      !same('seeMinRole') && { code: 'log.roomSeeMinRole', params: { value: role(next.seeMinRole) } },
      !same('seeGroups') && { code: 'log.roomSeeGroups', params: { value: groups(next.seeGroups) } },
      !same('peekMinRole') && { code: 'log.roomPeekMinRole', params: { value: role(next.peekMinRole) } },
      !same('peekGroups') && { code: 'log.roomPeekGroups', params: { value: groups(next.peekGroups) } },
    ].filter(Boolean);
    if (changes.length) {
      const rooms = g.rooms.map(item => (item.id === room.id ? next : item));
      // 改前或改后是隐藏频道的,日志只给看得到它的人(频道日后被删则只给 OW 与站长)
      const meta = logMeta({ ...g, rooms }, [room.id], [...ruleGroups(room), ...ruleGroups(next)]);
      persistGuild(g, withLog({ ...g, rooms }, actor, 'log.botRoomAccess', { name: room.name }, changes, {}, { ...meta, ...(room.hidden && { secret: true }) }));
      // [fork] 规则变了:本频道及其全部下级(任意深度)里已无权留下的人移回接待频道
      const affected = new Set([room.id, ...g.rooms.filter(item => roomPath(item).includes(room.id)).map(item => item.id)]);
      evictUnwelcome(g, [...presence].filter(([, spot]) => affected.has(spot.room)).map(([id]) => id));
      notify();
    }
    return reply(res, 200, { room: roomAccess(next), changed: changes.length > 0 });
  }
  switch (path) {
    case '/api/v1/members/sync': {
      need('members:write');
      const result = syncMember(g, g.members, input, token.scopes.includes('members:admin'));
      if (result.changed) {
        // [fork] 涉及受保护身份的升降写 log.botRoleProtected(带旧 / 新身份),其余照旧 log.botSync
        const code = result.protectedChange ? 'log.botRoleProtected' : 'log.botSync';
        const detail = result.protectedChange ? roleChangeDetail(g, result) : '';
        persistGuild(g, result.created || result.roleChanged ? withLog({ ...g, members: result.members }, actor, code, result.member, detail) : { ...g, members: result.members });
      }
      afterSync(g, [result]);
      if (result.changed) {
        // [fork] 涉及受保护身份的升降通知在线的 owner / vp / ma（按写库后的最新身份判断）
        if (result.protectedChange) tellManagement(guildData(g.id), 'notice.botRoleProtected', { name: result.member.name, role: { code: roles[result.member.role].name } });
        notify();
      }
      if (result.created) return reply(res, 201, { member: botMember(result.member), created: true });
      return reply(res, 200, { member: botMember(result.member), created: false, protected: result.guarded, ...(result.shared && { sharedAccount: true }), ...(result.reattached && { reattached: true }) });
    }
    // 批量同步(SeAT / AA 全团定时任务):整批只计 1 次限流;逐条顺序处理,单条失败不中断;整批只写一次库、只推送一次、最多记 1 条汇总日志
    case '/api/v1/members/sync-batch': {
      need('members:write');
      if (!Array.isArray(input.members) || !input.members.length || input.members.length > 100) reject(400, 'err.params');
      let members = g.members;
      const done = [];
      const results = input.members.map((item, index) => {
        try {
          const result = syncMember(g, members, item, token.scopes.includes('members:admin'));
          members = result.members;
          done.push(result);
          return { index, ok: true, created: result.created, protected: Boolean(result.guarded), ...(result.shared && { sharedAccount: true }), ...(result.reattached && { reattached: true }), member: result.member };
        } catch (error) {
          if (!error.status) throw error;
          return { index, ok: false, status: error.status, code: error.code, error: t(guildLang(g), error.code, error.params) };
        }
      });
      // 同一成员在批内被改了多次时以最后一次为准(member 字段按写库后的结果输出)
      const latest = new Map(members.map(member => [member.id, member]));
      const created = done.filter(result => result.created).length;
      const roleChanges = new Set(done.filter(result => result.roleChanged).map(result => result.member.id)).size;
      if (members !== g.members) {
        let next = { ...g, members };
        // [fork] 涉及受保护身份的升降逐条写 log.botRoleProtected(带旧 / 新身份),其余仍只记 1 条汇总日志
        for (const result of done.filter(item => item.protectedChange)) {
          next = withLog(next, actor, 'log.botRoleProtected', result.member, roleChangeDetail(g, result));
        }
        next = created || roleChanges ? withLog(next, actor, 'log.botSyncBatch', null, '', { created, updated: roleChanges }) : next;
        persistGuild(g, next);
      }
      afterSync(g, done);
      if (members !== g.members) {
        // [fork] 涉及受保护身份的升降通知在线的 owner / vp / ma（按写库后的最新身份判断）
        for (const result of done.filter(item => item.protectedChange)) tellManagement(guildData(g.id), 'notice.botRoleProtected', { name: result.member.name, role: { code: roles[result.member.role].name } });
        notify();
      }
      const ok = results.filter(item => item.ok);
      const summary = { total: results.length, created, updated: ok.filter((item, i) => !item.created && done[i].changed).length, unchanged: ok.filter((item, i) => !done[i].changed).length, failed: results.length - ok.length };
      return reply(res, 200, { results: results.map(item => (item.ok ? { ...item, member: botMember(latest.get(item.member.id)) } : item)), summary });
    }
    // 拉黑:{ memberId } 拉黑社区内已有成员;{ provider, externalId, name? } 按外部身份拉黑——有绑定它的成员就一并移出,还没进过社区的角色写预拉黑记录。
    // 同一外部身份已在黑名单里时幂等返回 200 created: false
    case '/api/v1/bans': {
      need('members:write');
      const reason = text(input.reason, 80);
      const banSubject = subject => {
        // [fork] 与 DELETE 成员同一套保护:所有者永不可移出;VP / MA 须生效的 botCanRemoveProtected(未设时回落环境变量)
        if (subject.role === 'owner' || (botProtected(subject.role) && !externalPolicyOf(g.settings).botCanRemoveProtected)) reject(403, 'err.botProtectedRole');
        const ban = banMember(g, subject, actor, reason);
        // [fork] 保留我们「拉黑即删孤儿」的行为:BOT_DELETE_ORPHAN=1 且账号已不属于任何社区、不是站长时一并删除
        if (process.env.BOT_DELETE_ORPHAN === '1' && !guildIdsOf(subject.id).length && !userById(subject.id)?.superAdmin) persist({ ...data, users: data.users.filter(item => item.id !== subject.id) });
        notify();
        return reply(res, 201, { ban: botBan(ban), created: true });
      };
      if (input.memberId !== undefined) {
        const subject = g.members.find(item => item.id === input.memberId);
        if (!subject) reject(404, 'err.memberMissing');
        return banSubject(subject);
      }
      const provider = /^[a-z0-9_-]{2,20}$/.test(input.provider || '') ? input.provider : reject(400, 'err.params');
      const externalId = text(String(input.externalId ?? ''), 64) || reject(400, 'err.params');
      const key = `${provider}:${externalId}`;
      const known = g.bans.find(ban => ban.externalIds?.includes(key));
      if (known) return reply(res, 200, { ban: botBan(known), created: false });
      const subject = find(provider, externalId);
      if (subject) return banSubject(subject);
      const ban = { id: randomUUID(), guildId: g.id, userId: null, name: text(input.name, 128) || externalId, devices: [], externalIds: [key], reason, by: actor.name, at: Date.now() };
      persistGuild(g, withLog({ ...g, bans: [...g.bans, ban] }, actor, 'log.ban', { name: ban.name }, reason));
      notify();
      return reply(res, 201, { ban: botBan(ban), created: true });
    }
    // 批量建 / 改名权限组(不开放删除,免得误删频道授权):groups 为 [{ id?, name }]——带 id 改名,不带 id 按名称建(已有同名的组视为已存在,幂等)。
    // 名称与上限与社区设置同一套规则(1–20 字、不分大小写不重名、最多 100 个);全部校验通过才写库,只记 1 条汇总日志,返回最新的组列表
    case '/api/v1/groups': {
      need('members:write');
      if (!Array.isArray(input.groups) || !input.groups.length || input.groups.length > maxGroups) reject(400, 'err.params');
      let list = g.settings.groups || [];
      const touched = [];
      let created = 0;
      for (const item of input.groups) {
        if (!item || typeof item !== 'object') reject(400, 'err.params');
        const name = text(item.name, 20);
        if (!name) reject(400, 'err.groupName');
        const same = list.find(group => group.name.toLowerCase() === name.toLowerCase());
        if (item.id === undefined) {
          if (same) continue;
          if (list.length >= maxGroups) reject(409, 'err.groupLimit', { max: maxGroups });
          const id = randomUUID();
          list = [...list, { id, name }];
          touched.push(id);
          created++;
          continue;
        }
        const group = list.find(entry => entry.id === item.id);
        if (!group) reject(404, 'err.groupMissing');
        if (same && same !== group) reject(409, 'err.groupDuplicate');
        if (group.name === name) continue;
        list = list.map(entry => (entry === group ? { ...entry, name } : entry));
        touched.push(group.id);
      }
      const renamed = touched.length - created;
      if (touched.length) {
        persistGuild(g, withLog({ ...g, settings: { ...g.settings, groups: list } }, actor, 'log.botGroups', null, '', { created, renamed }, logMeta(g, [], touched)));
        notify();
      }
      return reply(res, 200, { groups: list.map(({ id, name }) => ({ id, name })), created, renamed });
    }
    // 本社区的自定义身份显示名(只改显示、不改权限):roleNames 为 { 身份: 名称 },只改传了的身份,空字符串恢复默认。
    // 1–20 字,不能含控制字符与 < > & " ' `;生效后各身份不能显示成同一个名字(仍用默认名的身份按中英文的全称与简称算)。
    // 只随本社区成员的快照下发(guild.roleNames),不进公开的 /i18n.js
    case '/api/v1/role-names': {
      need('members:write');
      const wanted = input.roleNames;
      if (!wanted || typeof wanted !== 'object' || Array.isArray(wanted) || Object.entries(wanted).some(([role, name]) => !Object.hasOwn(roles, role) || typeof name !== 'string')) reject(400, 'err.params');
      const names = { ...g.settings.roleNames };
      const changed = [];
      for (const [role, value] of Object.entries(wanted)) {
        const name = value.trim();
        if ([...name].length > 20 || /[\p{Cc}<>&"'`]/u.test(name)) reject(400, 'err.roleName');
        if ((names[role] || '') === name) continue;
        if (name) names[role] = name;
        else delete names[role];
        changed.push(role);
      }
      for (const lang of ['zh-CN', 'en']) {
        const labels = Object.keys(roles).flatMap(role => (names[role] ? [names[role]] : [...new Set([roles[role].name, roles[role].short])].map(key => t(lang, key))).map(label => [label.toLowerCase(), role]));
        if (labels.some(([label, role]) => labels.some(([other, id]) => other === label && id !== role))) reject(409, 'err.roleNameDuplicate');
      }
      if (changed.length) {
        const details = changed.map(role => (names[role] ? { code: 'log.roleNameSet', params: { role: role.toUpperCase(), value: names[role] } } : { code: 'log.roleNameReset', params: { role: role.toUpperCase() } }));
        persistGuild(g, withLog({ ...g, settings: { ...g.settings, roleNames: Object.keys(names).length ? names : undefined } }, actor, 'log.botRoleNames', null, details));
        notify();
      }
      return reply(res, 200, { roleNames: names, changed });
    }
    case '/api/v1/members/activate': {
      need('members:write');
      const subject = input.memberId !== undefined ? g.members.find(item => item.id === input.memberId) : find(input.provider, text(String(input.externalId ?? ''), 64));
      if (!subject || subject.temp) reject(404, 'err.memberMissing');
      if (botProtected(subject.role)) reject(403, 'err.botProtectedRole');
      if (sharedAccount(subject)) reject(403, 'err.botCrossGuild');
      const now = Date.now();
      for (const [key, item] of activateTokens) if (item.expiresAt < now) activateTokens.delete(key);
      if (activateTokens.size >= 1000) reject(429, 'err.botRate');
      const raw = randomBytes(32).toString('base64url');
      const expiresAt = now + 15 * 60_000;
      activateTokens.set(digest(raw), { memberId: subject.id, guildId: g.id, expiresAt });
      // 签发即记管理日志(与重置密码对齐):谁的令牌、给谁签发
      persistGuild(g, withLog(g, actor, 'log.botActivate', subject));
      notify();
      return reply(res, 200, { url: `${base}/api/auth/activate?token=${raw}`, expiresAt });
    }
    // [fork] 外部系统（SeAT）替成员设置登录用户名 / 密码：外部系统已经确认了「你是你」，成员忘了密码时不用旧密码、不用邮箱就能设新的。
    // 与 activate 同一道保护：OW / VP / MA 不可（令牌泄露最坏是被删人，夺不了管理层账号）；跨社区共用的账号、临时访客也不可。
    // [fork] BOT_MANAGE_PROTECTED=1 且令牌有 members:admin 时，允许给 OW / VP / MA 设密码（受保护账号写 log.botSetPasswordProtected 并通知在线管理层）；
    // 开关关着仍回 403 err.botProtectedRole。用户名：账号还没有用户名时必填，已有时可不传（沿用）。设置成功后清空该账号全部登录会话（其他设备被登出）。口令只在本次请求里出现，不写日志。
    case '/api/v1/members/password': {
      need('members:write');
      const subject = input.memberId !== undefined ? g.members.find(item => item.id === input.memberId) : find(input.provider, text(String(input.externalId ?? ''), 64));
      if (!subject || subject.temp) reject(404, 'err.memberMissing');
      const hasAdmin = token.scopes.includes('members:admin');
      if (botProtected(subject.role)) {
        if (!botManageProtected) reject(403, 'err.botProtectedRole');
        need('members:admin');
      }
      if (sharedAccount(subject)) reject(403, 'err.botCrossGuild');
      const password = validPassword(input.password);
      if (input.username !== undefined && typeof input.username !== 'string') reject(400, 'err.params');
      const username = (input.username === undefined ? '' : text(input.username, 20).toLowerCase()) || userById(subject.id)?.username || '';
      if (!usernamePattern.test(username)) reject(400, 'err.username');
      if (data.users.some(item => item.username === username && item.id !== subject.id)) reject(409, 'err.usernameTaken');
      limitMember(botPasswordSets, subject.id, 60_000, 5, 'err.attempts');
      const passwordHash = await hashPassword(password);
      // 派生期间对方可能已被移出、被提拔成管理层或改了密码：以最新数据为准。
      // 管理层账号只有在开关开且令牌有 members:admin 时才允许继续（否则回 409，与原来一致）
      const fresh = guildData(g.id);
      const current = fresh?.members.find(item => item.id === subject.id);
      if (!current || (botProtected(current.role) && !(botManageProtected && hasAdmin)) || sharedAccount(current) || current.passwordHash !== subject.passwordHash) reject(409, 'err.resetPassword');
      const next = { ...userById(current.id), username, passwordHash, sessions: [] };
      persistGuild(fresh, withLog(fresh, actor, botProtected(current.role) ? 'log.botSetPasswordProtected' : 'log.botSetPassword', current), () => {});
      persist({ ...data, users: data.users.map(item => (item.id === next.id ? next : item)) });
      closeRevokedStreams(next);
      if (botProtected(current.role)) tellManagement(fresh, 'notice.botPasswordProtected', { name: current.name });
      notify();
      return reply(res, 200, { ok: true, username });
    }
    case '/api/v1/temp-links': {
      need('members:write');
      const link = createTempLink(g, actor, input);
      notify();
      return reply(res, 201, { link: tempView(link), url: tempUrl(link) });
    }
    case '/api/v1/temp-links/purge': {
      need('members:write');
      const result = purgeGuildTemps(g, actor, input);
      notify();
      return reply(res, 200, { ok: true, ...result });
    }
    case '/api/v1/alerts': {
      need('alerts:write');
      const alert = publishAlert(g, actor, { ...input, scope: input.scope ?? { type: 'all' } }, true, base);
      return reply(res, 201, { alert: alert.id });
    }
    // [fork] POST /api/v1/guild/owner：SeAT 全权任命 OW。权限：BOT_MANAGE_PROTECTED=1 + members:admin + members:write。
    // 语义与界面 /api/guilds/transfer 完全一致（复用 rooms.mjs 的 transferOwner）；目标已是 OW 幂等返回 unchanged:true（SeAT 会定时对账重复调用）。
    // 请求体 { memberId } 或 { provider, externalId }，可选 expectedOwnerId（乐观并发：不等于当前 OW 成员 id → 409 err.ownerChanged）。每令牌每分钟最多 5 次。
    case '/api/v1/guild/owner': {
      need('members:write');
      if (!botManageProtected) reject(403, 'err.botManageProtectedOff');
      need('members:admin');
      const subject = input.memberId !== undefined ? g.members.find(item => item.id === input.memberId) : find(input.provider, text(String(input.externalId ?? ''), 64));
      if (!subject || subject.temp) reject(400, 'err.transferTarget');
      const currentOwnerId = g.members.find(item => item.role === 'owner')?.id ?? null;
      if (input.expectedOwnerId !== undefined && input.expectedOwnerId !== currentOwnerId) reject(409, 'err.ownerChanged');
      if (subject.role === 'owner') return reply(res, 200, { ok: true, unchanged: true, ownerId: subject.id });
      limitMember(botOwnerTransfers, token.id, 60_000, 5, 'err.attempts');
      const { ownerId } = transferOwner(g, subject, actor, 'log.botTransferOwner');
      tellManagement(guildData(g.id), 'notice.botRoleProtected', { name: subject.name, role: { code: roles.owner.name } });
      return reply(res, 200, { ok: true, ownerId });
    }
    default:
      reject(404, 'err.notFound');
  }
}

// Bot API 的错误统一为 { error, code },按社区默认语言输出
export async function handleBot(req, res, path, searchParams) {
  let auth;
  try {
    // BOT_API_LOCAL_ONLY=1:只答本机 / 内网直连(与 /internal/tls-ask 同一口径),带转发头(经公网反代)或公网来源一律 403;先于令牌校验,不给公网探测令牌是否有效
    if (process.env.BOT_API_LOCAL_ONLY === '1' && !localRequest(req)) reject(403, 'err.botLocalOnly');
    auth = botAuth(req);
    await botRoute(req, res, path, searchParams, auth);
  } catch (error) {
    if (!error.status) throw error;
    reply(res, error.status, { error: t(guildLang(auth?.g || guildData(pickGuild())), error.code, error.params), code: error.code });
  }
}

// 请求体解析之前分发的接口(键为「方法 路径」):EVE 授权跳转与回调、成员外部身份、一次性激活
export const early = {
  'GET /api/auth/eve/start': ({ req, res, member, self, g, searchParams, device }) => {
    const cfg = eveConfig(g);
    if (!cfg.enabled || !cfg.clientId) reject(404, 'err.eveDisabled');
    const intent = searchParams.get('intent') === 'bind' ? 'bind' : 'login';
    if (intent === 'bind' && !self) reject(401, 'err.join', termParams(g.settings));
    // 外部身份已锁定:这是页面跳转,按 SSO 失败的口径带原因跳回首页提示
    if (intent === 'bind' && identitiesLocked(member.id)) return res.writeHead(302, { Location: '/#eve_err=locked', 'Cache-Control': 'no-store' }).end();
    const state = randomBytes(24).toString('base64url');
    const nonce = randomBytes(24).toString('base64url');
    const { verifier, challenge } = eve.pkce();
    const now = Date.now();
    for (const [key, item] of eveStates) if (item.expiresAt < now) eveStates.delete(key);
    if (eveStates.size >= 1000) reject(429, 'err.attempts');
    eveStates.set(state, { intent, guildId: g.id, memberId: member?.id, verifier, nonce: digest(nonce), device, expiresAt: now + 600_000 });
    // 与 state 配对的一次性 Cookie,防止登录 CSRF;CCP 跳回是顶级跨站导航,须用 Lax
    res.appendHeader('Set-Cookie', `echo_oauth=${nonce}; Path=/api/auth/eve; HttpOnly; SameSite=Lax; Max-Age=600${secure()}`);
    const redirectUri = `${origin || `http://${req.headers.host}`}/api/auth/eve/callback`;
    res.writeHead(302, { Location: eve.authorizeUrl({ clientId: cfg.clientId, redirectUri, state, challenge }), 'Cache-Control': 'no-store' }).end();
    return;
  },
  'GET /api/auth/eve/callback': async ({ req, res, searchParams }) => {
    res.appendHeader('Set-Cookie', `echo_oauth=; Path=/api/auth/eve; HttpOnly; SameSite=Lax; Max-Age=0${secure()}`);
    const back = hash => res.writeHead(302, { Location: `/${hash}`, 'Cache-Control': 'no-store' }).end();
    const pending = eveStates.get(searchParams.get('state') || '');
    eveStates.delete(searchParams.get('state') || '');
    const nonce = req.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith('echo_oauth='))?.slice(11);
    if (!pending || pending.expiresAt < Date.now() || !nonce || digest(nonce) !== pending.nonce) return back('#eve_err=state');
    // 玩家在 CCP 页面取消授权等情况下没有 code
    if (!searchParams.get('code')) return back('#eve_err=sso');
    try {
      back(await eveCallback(res, pending, searchParams.get('code') || ''));
    } catch (error) {
      // 只有业务上预期的失败(eveFail)不记日志;CCP / ESI 返回 4xx、5xx 与其他异常都要留下痕迹
      if (!error.eve) console.warn('EVE 登录失败', error.message);
      back(`#eve_err=${error.eve || 'sso'}`);
    }
    return;
  },
  'GET /api/member-identities': ({ res, member, self, g, searchParams }) => {
    if (!member) reject(401, 'err.join', termParams(g.settings));
    if (!isGlobal(self?.role)) reject(403, 'err.manageGuild', termParams(g.settings));
    const subject = g.members.find(item => item.id === searchParams.get('member'));
    if (!subject) reject(404, 'err.memberMissing');
    return reply(res, 200, { identities: subject.identities || [] });
  },
  'GET /api/auth/activate': ({ res, searchParams, device }) => {
    // 一次性免密激活的确认页:只展示按钮,不消费令牌(聊天软件的链接预览会先抓一次链接)
    const token = searchParams.get('token') || '';
    if (!token) return res.writeHead(302, { Location: '/#eve_err=state', 'Cache-Control': 'no-store' }).end();
    const entry = activateTokens.get(digest(token));
    const owner = guildData(entry?.guildId) || guildData(pickGuild());
    const lang = guildLang(owner);
    const name = escapeHtml(guildView(owner).name);
    // 有登录名的账号(忘了密码的老成员)可以顺带重设密码,留空只登录;没有登录名的外部同步账号登录后到「账号与安全」设置用户名和密码
    const username = entry?.expiresAt > Date.now() && owner.members.find(item => item.id === entry.memberId)?.username;
    // 本页只能用行内样式(CSP 不放行 <style>):light-dark() 随系统深浅色切换,取值同主界面的主题变量;按钮用社区主色
    const muted = 'color:light-dark(#5b6472,#8b93a1)';
    const line = 'light-dark(rgb(15 23 42/.08),rgb(255 255 255/.07))';
    const password = username ? `<div style="display:grid;gap:12px;padding-top:16px;border-top:1px solid ${line}">`
      + `<div style="display:flex;justify-content:space-between;gap:12px"><span style="${muted}">${escapeHtml(t(lang, 'activate.username'))}</span><strong style="overflow-wrap:anywhere">${escapeHtml(username)}</strong></div>`
      + `<label style="display:grid;gap:6px;font-weight:600">${escapeHtml(t(lang, 'activate.password'))}<input type="password" name="password" minlength="8" maxlength="128" autocomplete="new-password" `
      + `style="box-sizing:border-box;width:100%;height:40px;padding:0 12px;border:1px solid light-dark(#cbd5e1,#2a3140);border-radius:8px;background:light-dark(#fff,#161b24);color:inherit;font:inherit;font-size:16px;font-weight:400">`
      + `<small style="font-size:12px;font-weight:400;${muted}">${escapeHtml(t(lang, 'activate.passwordHint'))}</small></label></div>` : '';
    // 表单提交要带真实 Origin 供同源校验,本页的 Referrer-Policy 不能是 no-referrer
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; style-src-attr 'unsafe-inline'" });
    res.end(`<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>${name}</title></head>`
      + `<body style="margin:0;min-height:100vh;min-height:100dvh;box-sizing:border-box;display:grid;place-items:center;padding:16px;color-scheme:light dark;background:light-dark(#eef2f6,#0b0d11);`
      + `color:light-dark(#0f172a,#e8eef6);font:14px/1.5 'Segoe UI Variable','Segoe UI','Microsoft YaHei UI','PingFang SC',system-ui,sans-serif">`
      + `<form method="post" action="/api/auth/activate" style="box-sizing:border-box;width:min(100%,400px);display:grid;gap:20px;padding:28px 24px;border:1px solid ${line};border-radius:14px;background:light-dark(#fff,#1a1f2a)">`
      + `<div style="display:grid;gap:6px;text-align:center;text-wrap:balance;overflow-wrap:anywhere"><h1 style="margin:0;font-size:18px;font-weight:600">${name}</h1><p style="margin:0;${muted}">${escapeHtml(t(lang, 'activate.hint'))}</p></div>`
      + `<input type="hidden" name="token" value="${escapeHtml(token)}">${password}`
      + `<button type="submit" style="height:40px;border:0;border-radius:8px;background:${guildView(owner).accent || '#0284c7'};color:#fff;font:inherit;font-weight:600;cursor:pointer">${escapeHtml(t(lang, 'activate.button'))}</button></form></body></html>`);
    return;
  },
  'POST /api/auth/activate': async ({ req, res, device }) => {
    // 确认页提交:同源校验后消费令牌,签发会话(单端顶号)并回到首页
    if (req.headers.origin !== (origin || `http://${req.headers.host}`) && !extraOrigins.includes(req.headers.origin)) reject(403, 'err.origin');
    let form = '';
    for await (const chunk of req) {
      form += chunk;
      if (form.length > 4096) reject(413, 'err.tooLarge');
    }
    const back = hash => res.writeHead(302, { Location: `/${hash}`, 'Cache-Control': 'no-store' }).end();
    const params = new URLSearchParams(form);
    const tokenKey = digest(params.get('token') || '');
    // 选填的新密码:令牌有效才派生(不给无效令牌白耗 scrypt);不合规回 400 且不消耗令牌;派生期间令牌可能已被并发的另一次提交用掉,派生完再取
    if (!activateTokens.has(tokenKey)) return back('#eve_err=state');
    const passwordHash = params.get('password') ? await hashPassword(validPassword(params.get('password'))) : null;
    const entry = activateTokens.get(tokenKey);
    activateTokens.delete(tokenKey);
    const g = entry && guildData(entry.guildId);
    const subject = g && entry.expiresAt > Date.now() && g.members.find(item => item.id === entry.memberId);
    if (!subject) return back('#eve_err=state');
    // 签发后的 15 分钟内对方可能已升为受保护身份或加入了别的社区:消费时按最新数据再核一遍(与签发时同一条规则)
    if (botProtected(subject.role) || sharedAccount(subject)) return back('#eve_err=state');
    if (banned(g, subject.name, device, subject.id, subject.devices, subject.identities)) return back('#eve_err=banned');
    // 重设密码只对有登录名的账号生效(单端顶号本就作废其他会话);账号 id、语音时长与身份照旧
    const account = startSession(res, { ...subject, lastGuildId: g.id, ...(passwordHash && subject.username && { passwordHash }) }, true, device, true);
    persistGuild(g, { ...g, members: g.members.map(item => item.id === account.id ? account : item) });
    closeRevokedStreams(userById(account.id), notice('notice.replacedLogin'));
    notify();
    return back('');
  },
};

export const routes = {
  '/api/bot-tokens': ({ res, input, actor, user, g }) => {
    // 外部接口令牌:仅站点站长(superAdmin)创建、吊销;OW / VP / MA 都不行。
    // 令牌能删成员、改身份,只认 superAdmin,避免 OW 也能签发管理面令牌。
    if (!user?.superAdmin) reject(403, 'err.botTokenOwner', termParams(g.settings));
    const list = g.settings.botTokens || [];
    const save = (botTokens, code, name) => persistGuild(g, withLog({ ...g, settings: { ...g.settings, botTokens } }, actor, code, null, name));
    if (input.revoke !== undefined) {
      const entry = list.find(item => item.id === input.revoke);
      if (!entry) reject(404, 'err.botTokenMissing');
      save(list.filter(item => item !== entry), 'log.botTokenRevoke', entry.name);
      notify();
      return reply(res, 200, { ok: true });
    }
    const name = text(input.name, 32);
    const scopes = Array.isArray(input.scopes) ? [...new Set(input.scopes)] : [];
    if (!name || !scopes.length || scopes.some(scope => !botScopes.includes(scope))) reject(400, 'err.params');
    if (list.length >= 10) reject(409, 'err.botTokenLimit');
    const token = `rvx_bot_${randomBytes(32).toString('base64url')}`;
    const { hash, ...entry } = { id: randomUUID(), name, prefix: token.slice(0, 12), hash: digest(token), scopes, by: actor.name, createdAt: Date.now(), lastUsedAt: null };
    save([...list, { ...entry, hash }], 'log.botTokenCreate', name);
    notify();
    return reply(res, 201, { token, entry });
  },
  '/api/account/eve': ({ input, actor, g }) => {
    // 本人管理已绑定的 EVE 角色:设为主角色 / 解绑(外部身份已锁定时都不行;锁走 externalPolicyOf,未设时回落 EVE_BIND_LOCKED)
    if (identitiesLocked(actor.id)) reject(403, 'err.eveBindLocked');
    const list = actor.identities || [];
    const target = list.find(item => item.provider === 'eve' && item.id === String(input.id));
    if (!target) reject(404, 'err.eveCharacter');
    let identities;
    if (input.action === 'set-main') identities = list.map(item => (item.provider === 'eve' ? { ...item, main: item === target } : item));
    else if (input.action === 'unbind') {
      // 没有本地密码时至少保留一个外部身份,否则无法再登录
      if (!actor.passwordHash && list.length === 1) reject(400, 'err.eveLastLogin');
      identities = list.filter(item => item !== target);
      const rest = identities.filter(item => item.provider === 'eve');
      if (target.main && rest.length) identities = identities.map(item => (item === rest[0] ? { ...item, main: true } : item));
    } else reject(400, 'err.params');
    let next = { ...actor, identities };
    // 解绑掉全部 EVE 角色时,内置规则已启用就照样判定(没有命中即按退团策略),防止设密码后解绑来绕过;会长豁免
    const cfg = eveConfig(g);
    if (identities.some(item => item.provider === 'eve') || (cfg.enabled && cfg.authority === 'builtin')) {
      const result = eveApply(g, next, cfg);
      if (result.kick) reject(409, 'err.eveUnbindLeave', termParams(g.settings));
      next = result.next;
    }
    persistGuild(g, { ...g, members: g.members.map(item => item.id === actor.id ? next : item) });
    if (next.role === 'guest' && actor.role !== 'guest') demoteGuest(g, actor.id);
    if (next.role !== actor.role || next.scope !== actor.scope) evictUnwelcome(g, [actor.id]);
  },
  '/api/plugins/eve': ({ input, actor, g }) => {
    if (!isGlobal(actor.role)) reject(403, 'err.manageGuild', termParams(g.settings));
    const current = eveConfig(g);
    const pick = (value, list) => (list.includes(value) ? value : reject(400, 'err.params'));
    const digits = value => (/^\d{1,12}$/.test(String(value ?? '')) ? String(value) : reject(400, 'err.params'));
    // 规则条目:类型、ID、名称、缩写、身份;CA 须指定顶级子频道
    const entry = item => {
      if (!item || typeof item !== 'object') reject(400, 'err.params');
      const role = pick(item.role, ['member', 'vip', 'guest', 'ca']);
      const scope = role === 'ca' ? item.scope : undefined;
      if (role === 'ca' && !g.rooms.some(room => room.id === scope && canHaveChildren(room, roomLevels))) reject(400, 'err.eveScope');
      return { type: pick(item.type, ['corp', 'alliance']), id: digits(item.id), name: text(item.name, 64), ticker: text(item.ticker, 8), role, ...(scope && { scope }) };
    };
    const scopeMode = pick(input.scopeMode, ['corp', 'alliance']);
    const primary = input.primary ? entry(input.primary) : null;
    if (primary && (primary.type !== scopeMode || primary.role === 'ca')) reject(400, 'err.params');
    if (!Array.isArray(input.rules) || input.rules.length > 50) reject(400, 'err.params');
    const cfg = {
      enabled: Boolean(input.enabled), clientId: text(input.clientId, 64),
      clientSecret: input.clearSecret ? '' : text(input.clientSecret, 128) || current.clientSecret,
      authority: pick(input.authority, ['builtin', 'external']), scopeMode, primary,
      allowSameAlliance: Boolean(input.allowSameAlliance), sameAllianceRole: pick(input.sameAllianceRole, ['member', 'vip', 'guest']),
      primaryAllianceId: primary?.type === 'corp' && input.primaryAllianceId ? digits(input.primaryAllianceId) : null,
      primaryAllianceName: primary?.type === 'corp' ? text(input.primaryAllianceName, 64) : '',
      rules: input.rules.map(entry), unmatched: pick(input.unmatched, ['deny', 'guest']), onLeave: pick(input.onLeave, ['guest', 'kick']),
      syncNickname: Boolean(input.syncNickname), protectAdmins: Boolean(input.protectAdmins),
    };
    if (cfg.enabled && !cfg.clientId) reject(400, 'err.eveClientId');
    persistGuild(g, withLog({ ...g, settings: { ...g.settings, plugins: { ...g.settings.plugins, eve: cfg } } }, actor, 'log.eveConfig'));
  },
  '/api/plugins/eve/resolve': async ({ res, input, actor, g }) => {
    if (!isGlobal(actor.role)) reject(403, 'err.manageGuild', termParams(g.settings));
    const type = ['corp', 'alliance'].includes(input.type) ? input.type : reject(400, 'err.params');
    const query = text(input.query, 64);
    if (!query) reject(400, 'err.params');
    limitMember(eveSyncAttempts, `resolve:${actor.id}`, 60_000, 20, 'err.eveRate');
    let found;
    try {
      found = await eve.resolve(type, query);
    } catch (error) {
      console.warn('EVE 解析失败', error.message);
      reject(502, 'err.eveUpstream');
    }
    if (!found) reject(404, 'err.eveNotFound');
    return reply(res, 200, found);
  },
  '/api/plugins/eve/sync': async ({ res, actor, g }) => {
    if (!isGlobal(actor.role)) reject(403, 'err.manageGuild', termParams(g.settings));
    limitMember(eveSyncAttempts, actor.id, 60_000, 3, 'err.eveRate');
    try {
      return reply(res, 200, await eveSync(g, actor));
    } catch (error) {
      if (error.code) throw error;
      console.warn('EVE 同步失败', error.message);
      reject(502, 'err.eveUpstream');
    }
  },
};
