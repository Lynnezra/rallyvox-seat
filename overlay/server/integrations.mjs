// 外部集成:EVE 同步与 SSO 回调、外部管理 Bot API(/api/v1/*)、一次性激活、外部接口令牌
// [fork 2026-12-03] 本文件在上游 v0.6.1 基础上做了修改（AGPL-3.0 §5 修改声明）：
//   开关 BOT_REMOVE_PROTECTED / BOT_DELETE_ORPHAN / BOT_ADOPT_ORPHAN / EVE_BIND_LOCKED / BOT_API_LOCAL_ONLY（默认全部关闭 = 与上游行为一致）；
//   新增 Bot 端点 GET /api/v1/voice-logs、POST /api/v1/rooms/<id>/access、POST /api/v1/groups（创建 / 改名权限组）、POST /api/v1/role-names（身份显示名）；开关 MEMBER_MAX（成员数上限，默认 500）；GET /api/v1/meta 的频道多出 seeMinRole / seeGroups / peekMinRole / peekGroups；
//   再新增 POST /api/v1/members/password（外部系统替成员设登录用户名 / 密码，OW / VP / MA 不可）与 GET /api/v1/connections（进入语音时的 IP 与客户端，需 CONNECTION_LOG=1 与 audit:read）；成员列表多出 username / hasPassword / connection。
// [fork 2026-12 seat13-A] 开关 BOT_MANAGE_PROTECTED=1（默认关）：SeAT 全权管理 OW / VP / MA 与所有人的密码。
//   新增令牌权限 members:admin（只有站点站长 superAdmin 能创建带它的令牌）；给 OW / VP / MA 设密码；sync / sync-batch 带 manageProtected:true 时可任命 / 撤换 VP 与 MA；
//   新增端点 POST /api/v1/guild/owner（任命 OW，语义与界面 /api/guilds/transfer 完全一致，复用 rooms.mjs 的 transferOwner）；GET /api/v1/meta 多出 ownerId / manageProtected / tokenScopes。
//   所有受保护操作都要求开关打开 + 令牌有 members:admin（sync 另需该条显式 manageProtected:true），并写独立审计日志、给在线管理层发通知。
// [fork 2026-12 seat22-A] 开关 ALERT_FORWARD=1（默认关）：作战通知「外推」改由 SeAT 转发。GET /api/v1/meta 多出 alertForward；新增 GET /api/v1/alerts（ops:read）拉取勾了外推的通知。
// [fork 2026-12 seat23] ROOM_LEVELS=3：CA / CA2 作用范围校验放宽、GET /api/v1/meta 多出 roomLevels、频道访问规则与受影响的移人按任意深度（AGPL-3.0 §5 修改声明）。
// [fork 2026-12 seat24] LISTEN_MAX:频道「单向监听」来源个数上限可配置(默认 3)。/i18n.js 末尾按 listenMax !== 3 追加 err.listenLimit / app.room.listenFrom 的文案覆盖,默认环境下追加内容与现在逐字节一致(AGPL-3.0 §5 修改声明)。
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as eve from '../plugins/eve.mjs';
import { t, zh } from '../public/i18n.js';
import { activeSeconds, canHaveChildren, isGlobal, levelOf, maxGroups, roles, roomPath } from '../public/model.js';
import { alertForwardEnabled, altGroups, backupStatus, banned, body, clearTalk, closeRevokedStreams, data, demoteGuest, digest, escapeHtml, eveConfig, evictUnwelcome, finishKick, guildData, guildIdsOf, guildLang, guildView, kickMember, limitMember, listenMax, memberIn, memberMax, roomLevels, notice, notify, origin, overlays, persist, persistGuild, pickGuild, presence, publicMember, receptionRoom, recentErrors, registerLimiter, reject, reply, secure, sfuBin, startSession, store, streams, tell, termParams, text, trustProxy, turnInfo, userById, weekSeconds, withLog } from './core.mjs';
import { sfuLocalOnly, sfuStatus } from './sfu.mjs';
import { publishAlert } from './alerts.mjs';
import { createTempLink, hashPassword, purgeGuildTemps, revokeTempLink, usernamePattern, validPassword } from './auth.mjs';
import { transferOwner } from './rooms.mjs';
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
// [fork] BOT_REMOVE_PROTECTED=1:外部系统(SeAT)可以移出 / 拉黑 OW、VP、MA。激活、授予身份、sync 改角色仍受保护,令牌泄露也夺不了权,最坏是被删人
const botRemoveProtected = process.env.BOT_REMOVE_PROTECTED === '1';
// [fork] BOT_DELETE_ORPHAN=1:被外部系统移出后不再属于任何社区的账号一并删除(站长除外),释放用户名与外部身份,之后可被重新同步
// (上游只删成员关系,账号与 EVE 身份留成孤儿,同一角色再同步会 409 err.eveBoundOther)
const botDeleteOrphan = process.env.BOT_DELETE_ORPHAN === '1';
// [fork] EVE_BIND_LOCKED=1:EVE 角色绑定由外部系统(SeAT)管理,成员本人不能「解绑 / 设为主角色」。
// (上游允许:设了用户名密码后把全部 EVE 角色解绑,账号就脱离外部系统——它按 identities 反查成员,找不到就不再检查资格、失格也不会被移出)
const eveBindLocked = process.env.EVE_BIND_LOCKED === '1';
// [fork] BOT_ADOPT_ORPHAN=1:成员被踢出社区(站长在界面里踢出 / 自己退出)后,全局账号和它绑定的 EVE 身份还留在库里,不属于任何社区(孤儿);
// 外部系统再同步这些角色时,把这个账号接回本社区(保留用户名、密码、语音统计),而不是 409 err.eveBoundOther。
// 只接「恰好一个」孤儿:站长账号不接;命中多个不同账号、或已有成员占着其中的角色仍 409;被拉黑的照旧 403。
// (上游里这样的人再也进不来:Bot 的 DELETE 只认本社区成员,清不掉孤儿)
const botAdoptOrphan = process.env.BOT_ADOPT_ORPHAN === '1';
// [fork] BOT_API_LOCAL_ONLY=1:Bot API(/api/v1/*)只收内网直连。经公网反代进来的请求(反代总会带 X-Real-IP / X-Forwarded-For)一律 403,
// 且在校验令牌之前就拒绝,外面既用不了、也探测不出令牌是否有效。SeAT 走 WG / 内网直连源站,不带这两个头,不受影响。
// (上游的入口反代把 /api/v1/ 一并转给源站,不带令牌返回 401——令牌一旦泄露,公网上就能直接用;同 /internal/tls-ask 的「带转发头即公网」约定)
const botLocalOnly = process.env.BOT_API_LOCAL_ONLY === '1';
// [fork] 身份显示名:外部系统(SeAT)把 OW / VP / … 显示成自己的叫法(如 SeAT 小队名)。存在 settings.roleNames(身份 id → 名字,≤20 字),
// 界面靠服务端在 /i18n.js 末尾追加一句 Object.assign(zh / en, …) 生效:不改客户端代码、不动上游 i18n.js 本体,刷新页面后可见。
// 名字会注入前端字典(前端可能用 innerHTML 渲染字典字符串),所以拒绝 < > & " ' ` 与控制字符:令牌泄露也做不成存储型 XSS
const roleLabelKeys = { owner: ['role.owner', 'role.owner.short'], vp: ['role.vp', 'role.vp.short'], ma: ['role.ma', 'role.ma.short'], ca: ['role.ca', 'role.ca.short'], ca2: ['role.ca2', 'role.ca2.short'],
  member: ['role.member'], vip: ['role.vip'], guest: ['role.guest'] };
// [fork] seat13 的几条界面文案(令牌权限勾选框的标签、「此账号由 SeAT 管理」的说明)。不整文件覆盖上游的 i18n/app.js、i18n/html.js(那两个文件很大、每个上游版本都会改,
// 覆盖了就会让追上游很痛苦),而是和身份显示名一样,由服务端在 /i18n.js 末尾追加 Object.assign(zh / en, …)。静态文案,所有人一样
const forkStrings = {
  zh: { 'ui.botScopeAdmin': '管理管理层(OW/VP/MA)身份与密码（服务器需开启 BOT_MANAGE_PROTECTED）', 'app.bot.scope.members:admin': '管理层',
    'app.account.externalManaged': '此账号由 SeAT 管理：请到 SeAT 的「我的 RallyVox」页修改用户名和密码。',
    'app.profile.avatarManaged': '头像由 SeAT 同步，使用你 EVE 主角色的肖像。' },
  en: { 'ui.botScopeAdmin': 'Manage admin (OW/VP/MA) roles and passwords (the server needs BOT_MANAGE_PROTECTED)', 'app.bot.scope.members:admin': 'Admins',
    'app.account.externalManaged': 'This account is managed by SeAT. Change your username and password on the "My RallyVox" page in SeAT.',
    'app.profile.avatarManaged': "Your avatar is your EVE main character's portrait (synced from SeAT)." },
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
export const i18nSnippet = roleNames => roleLabelsSnippet(roleNames) + forkStringsSnippet;
export function roleLabelsSnippet(roleNames) {
  const labels = {};
  for (const [role, keys] of Object.entries(roleLabelKeys)) {
    if (typeof roleNames?.[role] === 'string' && roleNames[role]) for (const key of keys) labels[key] = roleNames[role];
  }
  return Object.keys(labels).length ? `\n// [fork] 社区自定义的身份显示名\n{ const labels = ${JSON.stringify(labels)}; Object.assign(zh, labels); Object.assign(en, labels); }\n` : '';
}
function dropOrphan(subject) {
  if (!botDeleteOrphan || guildIdsOf(subject.id).length || userById(subject.id)?.superAdmin) return;
  persist({ ...data, users: data.users.filter(item => item.id !== subject.id) });
}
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

// [fork] Bot 看到 / 设置的频道访问规则：进入 = minRole / allowedGroups；可见 = seeMinRole / seeGroups（设了任一项频道即对其他人隐藏，可以只看得见、进不去）；
// 看人数 = peekMinRole / peekGroups（没命中、也不管理该频道的人，看不到这个频道里有几个人、有谁）。三条规则相互独立
const botRoom = room => ({ id: room.id, num: room.num, name: room.name, parent: room.parent || null, mode: room.mode, minRole: room.minRole || null, hidden: Boolean(room.hidden), allowedGroups: room.allowedGroups || [],
  seeMinRole: room.seeMinRole || null, seeGroups: room.seeGroups || [], peekMinRole: room.peekMinRole || null, peekGroups: room.peekGroups || [] });

// Bot 看到的黑名单条目:不含设备指纹
const botBan = ban => ({ id: ban.id, name: ban.name, userId: ban.userId || null, externalIds: ban.externalIds || [], reason: ban.reason || '', by: ban.by || '', at: ban.at });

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
  if (botLocalOnly && (req.headers['x-forwarded-for'] || req.headers['x-real-ip'])) reject(403, 'err.botLocalOnly');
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
  // [fork] BOT_ADOPT_ORPHAN=1:这批角色没有本社区成员占着、却都绑在同一个「孤儿」账号(不属于任何社区、不是站长)上时,把它接回来。
  // 做法:把孤儿账号当作「恰好是本社区成员」放进工作副本(账号字段原样带上,角色等成员字段先占位),下面的更新逻辑照常刷新名字 / 身份 / 角色 / 权限组
  const claimed = [{ provider, id: externalId }, ...(given || [])];
  let adopted = false;
  if (botAdoptOrphan && !claimed.some(item => find(item.provider, item.id))) {
    const holders = new Set(claimed.map(item => anyHolder(item.provider, item.id)).filter(Boolean));
    const [orphan] = holders;
    if (holders.size === 1 && !orphan.superAdmin && !guildIdsOf(orphan.id).length) {
      if (members.filter(item => !item.temp).length >= memberMax) reject(409, 'err.memberLimit', termParams(g.settings));
      const { dmRead, ...account } = orphan;
      members = [...members, { ...account, role: 'guest', joinedAt: Date.now(), reads: { ...dmRead } }];
      adopted = true;
    }
  }
  // 外部 ID 与身份列表里的角色只能属于同一个成员
  const owners = new Set([find(provider, externalId), ...(given || []).map(item => find(item.provider, item.id))].filter(Boolean));
  if (owners.size > 1) reject(409, 'err.eveBoundOther');
  const [existing] = owners;
  // [fork] vp 与界面同一上限(每社区最多 3 位);批量按顺序处理,这里的工作副本 members 已含前面各条的结果
  if (input.role === 'vp' && roleAllowed && existing?.role !== 'owner' && members.filter(item => item.role === 'vp' && item.id !== existing?.id).length >= 3) reject(409, 'err.vpLimit');
  const nick = text(input.name, 128);
  // 防回流(先于外部身份占用检查,被拉黑的角色一律回 403):已拉黑的账号、昵称或外部身份(含预拉黑的角色)不能被定时同步再拉回社区
  const identities = given || existing?.identities || [{ provider, id: externalId }];
  if (banned(g, existing?.name || nick, null, existing?.id, existing?.devices, [{ provider, id: externalId }, ...identities])) reject(403, 'err.banned', termParams(g.settings));
  // 外部身份全服只属于一个账号:已绑在不是本社区成员的账号上就拒绝,不能借 Bot 把别人拉进来或抢走身份
  const holders = [anyHolder(provider, externalId), ...(given || []).map(item => anyHolder(item.provider, item.id))].filter(Boolean);
  if (holders.some(user => !owners.has(members.find(member => member.id === user.id)))) reject(409, 'err.eveBoundOther');
  if (!existing) {
    if (members.filter(item => !item.temp).length >= memberMax) reject(409, 'err.memberLimit', termParams(g.settings));
    const baseName = nick || [...externalId].slice(0, 128).join('');
    const name = uniqueName(baseName, undefined, members) || `${[...baseName].slice(0, 123).join('')}#${randomBytes(2).toString('hex')}`;
    const fresh = { id: randomUUID(), username: null, name, role: input.role, ...(scope && { scope }), ...(groups?.length && { groups }), joinedAt: Date.now(), sessions: [],
      identities: given || [{ provider, id: externalId, name: text(input.name, 37) || externalId, main: true, syncedAt: Date.now() }] };
    // [fork] 三重门槛放开时直接建成 vp / ma:同样记 log.botRoleProtected 并通知在线管理层(没有「旧身份」,日志里旧身份写 —)
    return { member: fresh, created: true, changed: true, protectedChange: roleAllowed && ['vp', 'ma'].includes(fresh.role), members: [...members, fresh] };
  }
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
  const changed = adopted || roleChanged || groupsChanged || next.name !== existing.name || idsKey(next.identities) !== idsKey(existing.identities);
  if (!changed) next = existing;
  return { member: next, existing, created: adopted, guarded, shared, roleChanged, groupsChanged, removed, protectedChange, changed, members: changed ? members.map(item => (item.id === existing.id ? next : item)) : members };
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
      rooms: g.rooms.map(botRoom),
      groups: (g.settings.groups || []).map(({ id, name }) => ({ id, name })),
      roles: botRoles.map(id => ({ id, name: t('zh-CN', roles[id].name), nameEn: t('en', roles[id].name) })),
      roleNames: g.settings.roleNames || {},
      // [fork] 供 SeAT 判断:当前 OW 成员 id(没有则 null)、BOT_MANAGE_PROTECTED 开关状态、本次请求令牌自己的权限数组
      ownerId: g.members.find(item => item.role === 'owner')?.id ?? null,
      manageProtected: botManageProtected,
      tokenScopes: token.scopes,
      // [fork] ALERT_FORWARD 是否打开(供 SeAT 插件决定要不要拉取作战通知外推)
      alertForward: alertForwardEnabled,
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
  // [fork] 语音进出日志(audit:read)：at > since 的从旧到新取 limit 条(默认 200，最多 500)，便于外部系统增量归档；more=true 表示还有更多，用最后一条的 at 当下一次的 since。
  // 库里只留 30 天、每社区最多 5000 条，须及时拉走。含隐藏频道（这是系统级审计，不按人过滤）
  if (req.method === 'GET' && path === '/api/v1/voice-logs') {
    need('audit:read');
    const number = (key, fallback) => {
      const value = Number(searchParams.get(key) ?? fallback);
      return Number.isFinite(value) ? value : reject(400, 'err.params');
    };
    const limit = Math.min(500, Math.max(1, Math.floor(number('limit', 200))));
    const since = number('since', 0);
    const fresh = [];
    for (let cursor = null; ;) {
      const page = store.listVoiceLogs({ guildId: g.id, userId: null, roomId: null, beforeAt: cursor?.at, beforeId: cursor?.id, limit: 500 });
      fresh.push(...page.filter(item => item.at > since));
      if (page.length < 500 || page.at(-1).at <= since) break;
      cursor = page.at(-1);
    }
    const items = fresh.reverse();
    return reply(res, 200, { items: items.slice(0, limit), more: items.length > limit });
  }
  if (req.method === 'DELETE' && path.startsWith('/api/v1/members/')) {
    need('members:write');
    const subject = g.members.find(item => item.id === tail('/api/v1/members/'));
    if (!subject) reject(404, 'err.memberMissing');
    if (botProtected(subject.role) && !botRemoveProtected) reject(403, 'err.botProtectedRole');
    // ?ban=1:移出的同时拉黑(带外部身份与设备,防 SeAT / AA 定时器再同步回来);默认仍只移出
    if (['1', 'true'].includes(searchParams.get('ban'))) {
      const ban = banMember(g, subject, actor, text(searchParams.get('reason') || '', 80));
      dropOrphan(subject);
      notify();
      return reply(res, 200, { ok: true, ban: botBan(ban) });
    }
    kickMember(g, subject, actor, 'log.botKick');
    dropOrphan(subject);
    notify();
    return reply(res, 200, { ok: true });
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
  if (req.method !== 'POST') reject(404, 'err.notFound');
  // 批量同步放宽到 256 KB(100 人的身份列表),其余接口仍是默认 32 KB
  const input = await body(req, path === '/api/v1/members/sync-batch' ? 262_144 : 32_768);
  // [fork] 频道访问规则(members:write)：POST /api/v1/rooms/<频道 id>/access，只改请求里带了的项，null / [] 清空该项。
  //   进入：minRole、allowedGroups；可见：seeMinRole、seeGroups（设了任一项 = 频道对其他人隐藏）；看人数：peekMinRole、peekGroups。
  //   接待频道不能设任何限制；组须是本社区已有的组（组只能在网页里建）；改完后已无权留在频道里的人被移回接待频道。
  const roomRoute = /^\/api\/v1\/rooms\/([\w-]{1,64})\/access$/.exec(path);
  if (roomRoute) {
    need('members:write');
    const room = g.rooms.find(item => item.id === roomRoute[1]);
    if (!room) reject(404, 'err.roomMissing');
    const reception = receptionRoom(g);
    const roleOf = value => {
      if (value === null || value === '') return undefined;
      if (typeof value !== 'string' || !Object.hasOwn(roles, value) || value === 'guest') reject(400, 'err.params');
      return value;
    };
    const groupsOf = value => {
      if (!Array.isArray(value) || value.length > maxGroups) reject(400, 'err.params');
      const ids = [...new Set(value)];
      if (ids.some(id => !(g.settings.groups || []).some(group => group.id === id))) reject(400, 'err.params');
      return ids.length ? ids : undefined;
    };
    if (input.hidden !== undefined && typeof input.hidden !== 'boolean') reject(400, 'err.params');
    const next = { ...room };
    for (const key of ['minRole', 'seeMinRole', 'peekMinRole']) if (input[key] !== undefined) next[key] = roleOf(input[key]);
    for (const key of ['allowedGroups', 'seeGroups', 'peekGroups']) if (input[key] !== undefined) next[key] = groupsOf(input[key]);
    const hasSee = Boolean(next.seeMinRole || next.seeGroups?.length);
    const hasEnter = Boolean(next.minRole || next.allowedGroups?.length);
    const restricted = hasSee || hasEnter || Boolean(next.peekMinRole || next.peekGroups?.length);
    if (restricted && (room.id === reception.id || roomPath(reception).includes(room.id))) reject(400, 'err.reception');
    // 设了「可见」规则就必须隐藏；隐藏必须有依据（进入或可见规则）；两者都没有就不隐藏
    if (input.hidden === false && hasSee) reject(400, 'err.params');
    if (input.hidden === true && !hasSee && !hasEnter) reject(400, 'err.hiddenNeedRole');
    next.hidden = hasSee || ((input.hidden ?? Boolean(room.hidden)) && hasEnter) ? true : undefined;
    const sig = item => JSON.stringify([item.minRole, item.allowedGroups, item.seeMinRole, item.seeGroups, item.peekMinRole, item.peekGroups, Boolean(item.hidden)]);
    if (sig(next) !== sig(room)) {
      persistGuild(g, withLog({ ...g, rooms: g.rooms.map(item => (item.id === room.id ? next : item)) }, actor, 'log.editRoom', { name: next.name }));
      // 规则变了：本频道及其全部下级里已无权留下的人移回接待频道（与网页里改频道权限一致）
      const affected = new Set([room.id, ...g.rooms.filter(item => roomPath(item).includes(room.id)).map(item => item.id)]);
      evictUnwelcome(g, [...presence].filter(([, spot]) => affected.has(spot.room)).map(([id]) => id));
      notify();
    }
    return reply(res, 200, { room: botRoom(next) });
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
      return reply(res, 200, { member: botMember(result.member), created: false, protected: result.guarded, ...(result.shared && { sharedAccount: true }) });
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
          return { index, ok: true, created: result.created, protected: Boolean(result.guarded), ...(result.shared && { sharedAccount: true }), member: result.member };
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
    // [fork] 权限组(横向频道权限组)的创建 / 改名:让外部系统(SeAT)把自己的分组(小队)镜像成 RallyVox 的权限组,不必在网页里一个个手建。
    // 请求体 { names: ["组名", …] }(批量,最多 maxGroups 个;已有同名组原样返回、不重复建)、{ name } 或 { rename: <组 id>, name }。
    // 名字规则与网页一致:最长 20 字、不分大小写不能重名、一个社区最多 maxGroups 个。不开放删除(组可能仍被频道规则引用,删除留给站长在网页里做)
    case '/api/v1/role-names': {
      // [fork] {"names":{"owner":"总指挥","vp":"…","ca":"FC"}}:只改给出的身份;空字符串 / null = 恢复 RallyVox 默认名。八个身份都能改(owner vp ma ca ca2 member vip guest)
      need('members:write');
      if (!input.names || typeof input.names !== 'object' || Array.isArray(input.names)) reject(400, 'err.params');
      const next = { ...(g.settings.roleNames || {}) };
      for (const [role, raw] of Object.entries(input.names)) {
        if (!Object.hasOwn(roleLabelKeys, role) || (raw !== null && typeof raw !== 'string')) reject(400, 'err.params');
        const label = [...(raw ?? '').trim()].slice(0, 20).join('');
        if (/[<>&"'`\u0000-\u001f\u007f\u2028\u2029]/.test(label)) reject(400, 'err.roleName');
        if (label) next[role] = label;
        else delete next[role];
      }
      // 生效后的名字(自定义或默认)不能重名,否则界面上分不出谁是谁
      const shown = new Map();
      for (const role of Object.keys(roleLabelKeys)) {
        const name = next[role] || zh[`role.${role}`];
        if (shown.has(name.toLowerCase())) reject(409, 'err.roleNameTaken', { name });
        shown.set(name.toLowerCase(), role);
      }
      if (JSON.stringify(next) !== JSON.stringify(g.settings.roleNames || {})) {
        persistGuild(g, withLog({ ...g, settings: { ...g.settings, roleNames: next } }, actor, 'log.roleNames', { name: Object.entries(next).map(([role, name]) => `${role}=${name}`).join('、') || '—' }));
        notify();
      }
      return reply(res, 200, { roleNames: next });
    }
    case '/api/v1/groups': {
      need('members:write');
      const list = g.settings.groups || [];
      const named = value => text(value, 20) || reject(400, 'err.groupName');
      const save = (groups, code, name) => persistGuild(g, withLog({ ...g, settings: { ...g.settings, groups } }, actor, code, { name }));
      if (input.rename !== undefined) {
        const group = list.find(item => item.id === input.rename) || reject(404, 'err.groupMissing');
        const name = named(input.name);
        if (list.some(item => item.id !== group.id && item.name.toLowerCase() === name.toLowerCase())) reject(409, 'err.groupDuplicate');
        if (name !== group.name) {
          save(list.map(item => (item === group ? { ...item, name } : item)), 'log.groupRename', `${group.name} → ${name}`);
          notify();
        }
        return reply(res, 200, { group: { id: group.id, name }, created: false });
      }
      const wanted = Array.isArray(input.names) ? input.names : input.name !== undefined ? [input.name] : reject(400, 'err.params');
      if (!wanted.length || wanted.length > maxGroups) reject(400, 'err.params');
      const next = [...list];
      const out = wanted.map(raw => {
        const name = named(raw);
        const hit = next.find(item => item.name.toLowerCase() === name.toLowerCase());
        if (hit) return { id: hit.id, name: hit.name, created: false };
        if (next.length >= maxGroups) reject(409, 'err.groupLimit', { max: maxGroups });
        const group = { id: randomUUID(), name };
        next.push(group);
        return { ...group, created: true };
      });
      const created = out.filter(item => item.created);
      if (created.length) {
        save(next, 'log.groupCreate', created.map(item => item.name).join('、'));
        notify();
      }
      return reply(res, created.length ? 201 : 200, { groups: out });
    }
    case '/api/v1/bans': {
      need('members:write');
      const reason = text(input.reason, 80);
      const banSubject = subject => {
        if (botProtected(subject.role) && !botRemoveProtected) reject(403, 'err.botProtectedRole');
        const ban = banMember(g, subject, actor, reason);
        dropOrphan(subject);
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
    const owner = guildData(activateTokens.get(digest(token))?.guildId) || guildData(pickGuild());
    const lang = guildLang(owner);
    const name = escapeHtml(guildView(owner).name);
    // 表单提交要带真实 Origin 供同源校验,本页的 Referrer-Policy 不能是 no-referrer
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; style-src-attr 'unsafe-inline'" });
    res.end(`<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>${name}</title></head>`
      + `<body style="margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,sans-serif"><form method="post" action="/api/auth/activate" style="max-width:320px;padding:24px;text-align:center">`
      + `<h1 style="margin:0 0 8px;font-size:20px">${name}</h1><p style="margin:0 0 20px;font-size:14px;opacity:.75">${escapeHtml(t(lang, 'activate.hint'))}</p>`
      + `<input type="hidden" name="token" value="${escapeHtml(token)}"><button type="submit" style="height:36px;padding:0 24px;border:0;border-radius:6px;background:#16a34a;color:#fff;font-size:14px;cursor:pointer">${escapeHtml(t(lang, 'activate.button'))}</button></form></body></html>`);
    return;
  },
  'POST /api/auth/activate': async ({ req, res, device }) => {
    // 确认页提交:同源校验后立即消费令牌,签发会话(单端顶号)并回到首页
    if (req.headers.origin !== (origin || `http://${req.headers.host}`)) reject(403, 'err.origin');
    let form = '';
    for await (const chunk of req) {
      form += chunk;
      if (form.length > 4096) reject(413, 'err.tooLarge');
    }
    const back = hash => res.writeHead(302, { Location: `/${hash}`, 'Cache-Control': 'no-store' }).end();
    const tokenKey = digest(new URLSearchParams(form).get('token') || '');
    const entry = activateTokens.get(tokenKey);
    activateTokens.delete(tokenKey);
    const g = entry && guildData(entry.guildId);
    const subject = g && entry.expiresAt > Date.now() && g.members.find(item => item.id === entry.memberId);
    if (!subject) return back('#eve_err=state');
    // 签发后的 15 分钟内对方可能已升为受保护身份或加入了别的社区:消费时按最新数据再核一遍(与签发时同一条规则)
    if (botProtected(subject.role) || sharedAccount(subject)) return back('#eve_err=state');
    if (banned(g, subject.name, device, subject.id, subject.devices, subject.identities)) return back('#eve_err=banned');
    const account = startSession(res, { ...subject, lastGuildId: g.id }, true, device, true);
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
    // 本人管理已绑定的 EVE 角色:设为主角色 / 解绑
    if (eveBindLocked) reject(403, 'err.eveBindLocked');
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
