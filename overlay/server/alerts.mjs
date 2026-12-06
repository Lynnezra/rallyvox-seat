// 作战通知:发布、响应、催促 / 结束、到点提醒,以及六平台官方群机器人外推
// [fork] ALERT_FORWARD=1:作战通知「外推」改由 SeAT 转发——勾了外推的通知在对象上记 external:true 供 SeAT 插件拉取,
//   原有的 webhook 外推照旧(两条路可以同时存在)。其余情况通知对象与上游逐字节一致(AGPL-3.0 §5 修改声明)。
// [fork seat23] ROOM_LEVELS=3:按频道发作战通知连带该频道的全部下级(任意深度,仍须 may(kid))。
// [fork seat29] ALERT_GROUPS=1:新增「按权限组」范围;组名做快照,组被 SeAT 同步删掉后老通知仍能显示范围。(AGPL-3.0 §5 修改声明)
import { randomUUID } from 'node:crypto';
import { t } from '../public/i18n.js';
import { canAssignGroup, canSeeRoom, isGlobal, manages, roles, roomPath } from '../public/model.js';
import { alertCounts, alertForwardEnabled, alertGroupsEnabled, alertFull, alertView, alertVisible, data, event, flushNotify, guarded, guildData, guildLang, guildView, guildZone, limitMember, notify, origin, persist, persistGuild, presence, registerLimiter, reject, reply, sent, streams, tell, termParams, text, withLog } from './core.mjs';

// ===== 作战通知 =====
const alertLife = 2 * 3_600_000;
const alertActive = alert => !alert.closedAt && Date.now() < (alert.startAt || alert.at) + alertLife;
const alertAttempts = registerLimiter(new Map(), 60_000);
// 只允许各平台官方地址,防止借服务器访问内网(SSRF)
const webhookHosts = { discord: ['discord.com', 'discordapp.com'], telegram: ['api.telegram.org'], slack: ['hooks.slack.com'], wecom: ['qyapi.weixin.qq.com'], dingtalk: ['oapi.dingtalk.com'], feishu: ['open.feishu.cn', 'open.larksuite.com'] };
// 仅供自动化测试:允许向该 http 主机推送,生产环境不要设置
const webhookTestHost = process.env.WEBHOOK_TEST_HOST || '';

function webhookUrl(type, value) {
  let url;
  try {
    url = new URL(text(value, 500));
  } catch {
    reject(400, 'err.webhookUrl');
  }
  const testing = webhookTestHost && url.protocol === 'http:' && url.host === webhookTestHost;
  if (!testing && (url.protocol !== 'https:' || url.port || url.username || url.password || !webhookHosts[type].includes(url.hostname))) reject(400, 'err.webhookUrl');
  if (type === 'telegram' && !url.searchParams.get('chat_id')) reject(400, 'err.webhookUrl');
  return url.href;
}

// 各平台都用纯文本,不开 markdown,防止标题里夹带 @全体 之类的注入
function webhookBody(type, url, content) {
  if (type === 'discord') return { content, allowed_mentions: { parse: [] } };
  if (type === 'slack') return { text: content.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') };
  if (type === 'telegram') return { chat_id: new URL(url).searchParams.get('chat_id'), text: content, disable_web_page_preview: true };
  // 飞书纯文本里的 <at user_id="all"> 仍会 @所有人,尖括号换成全角
  if (type === 'feishu') return { msg_type: 'text', content: { text: content.replaceAll('<', '＜').replaceAll('>', '＞') } };
  return { msgtype: 'text', text: { content } };
}

async function pushWebhook(g, hook, content) {
  let error = '';
  try {
    const target = new URL(hook.url);
    if (hook.type === 'telegram') target.searchParams.delete('chat_id');
    const response = await fetch(target, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(webhookBody(hook.type, hook.url, content)),
      signal: AbortSignal.timeout(5000), redirect: 'error',
    });
    // 企业微信、钉钉、飞书出错时也返回 200,要看 errcode / code
    const body = await response.json().catch(() => ({}));
    if (!response.ok) error = `HTTP ${response.status}`;
    else if (body.errcode || body.code || body.ok === false) error = String(body.errmsg || body.msg || body.description || body.errcode || body.code);
  } catch (failure) {
    error = failure.name === 'TimeoutError' ? 'timeout' : 'network';
  }
  // 请求期间数据可能已变(社区可能已被删):按最新数据写回
  const fresh = guildData(g.id);
  if (!fresh) return error;
  const webhooks = (fresh.settings.webhooks || []).map(item => item.id === hook.id ? { ...item, lastError: error.slice(0, 80), lastAt: Date.now() } : item);
  persistGuild(fresh, { ...fresh, settings: { ...fresh.settings, webhooks } });
  notify();
  return error;
}

// 外推正文按社区语言与时区输出;中文用全角括号与冒号,英文用 [ ] 与半角冒号
function alertText(g, alert, base) {
  const lang = guildLang(g);
  const zh = lang === 'zh-CN';
  const room = g.rooms.find(item => item.id === alert.room);
  const when = new Intl.DateTimeFormat(lang, { timeZone: guildZone(g), month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' }).format(alert.startAt);
  const line = (key, value) => `${t(lang, key)}${zh ? ':' : ': '}${value}`;
  const tag = t(lang, alert.level === 'urgent' ? 'alert.urgentTag' : 'alert.tag');
  return [
    zh ? `【${tag}】${alert.title}` : `[${tag}] ${alert.title}`,
    line('alert.gather', room?.name || ''), line('alert.start', when), alert.note,
    line('alert.join', `${base}/#c=${room?.num || ''}`),
  ].filter(Boolean).join('\n');
}

// 提醒事件跨社区照发(人在看别的社区也要收到),带上来源社区供前端提示与跳转
const alertSource = g => ({ guildId: g.id, guildName: guildView(g).name });

// 发布作战通知(公屏发布与 Bot API 共用):校验、写入、推送、可选外推;Bot 的 actor.id 为 null,不受频道管辖限制
export function publishAlert(g, actor, input, global, base) {
  // 看不到的隐藏密室不能选,按频道发时也不连带其中的隐藏二级频道(发布者能看到完整目标名单,免得借此探出密室里有谁)
  const may = room => !actor.id || (manages(actor, room) && canSeeRoom(actor, room, guildView(g), g.rooms));
  const title = text(input.title, 40);
  if (!title) reject(400, 'err.alertTitle');
  const room = g.rooms.find(item => item.id === input.room);
  if (!room || !may(room)) reject(403, 'err.alertRoom');
  const now = Date.now();
  const startAt = input.startAt == null ? now : Number(input.startAt);
  if (!Number.isFinite(startAt) || startAt < now - 300_000 || startAt > now + 7 * 86_400_000) reject(400, 'err.alertStart');
  const type = input.scope?.type;
  const picked = key => [...new Set(Array.isArray(input.scope[key]) ? input.scope[key] : [])];
  let scope;
  let targets;
  if (type === 'all' && global) {
    scope = { type };
    targets = g.members;
  } else if (type === 'roles' && global) {
    scope = { type, roles: picked('roles').filter(role => Object.hasOwn(roles, role)) };
    targets = g.members.filter(member => scope.roles.includes(member.role));
  } else if (type === 'groups' && global && alertGroupsEnabled) {
    // [fork seat29] 按权限组:空选择 / 不存在的组按范围无效处理;每个所选组都要「管得了」。
    // 原因同按频道的隐藏密室:VP / MA 看得到组名不等于能拿它发通知,尤其不能借通知目标探出密室组的成员名单。
    const chosen = picked('groups').map(id => g.settings.groups?.find(item => item.id === id));
    if (!chosen.length || chosen.some(item => !item)) reject(400, 'err.alertScope');
    if (actor.id && chosen.some(item => !canAssignGroup(actor, item.id, g.rooms))) reject(403, 'err.alertGroup');
    // 组名快照:组随时可能被 SeAT 同步删掉,通知卡片还要能显示发布时的范围
    scope = { type, groups: chosen.map(item => item.id), groupNames: chosen.map(item => item.name) };
    // 目标 = 持有所选组之一的全部成员(含不在线,与按身份一致);临时访客 / 发布者仍由下面统一剔除
    const ids = new Set(chosen.map(item => item.id));
    targets = g.members.filter(member => member.groups?.some(id => ids.has(id)));
  } else if (type === 'rooms') {
    const chosen = picked('rooms').map(id => g.rooms.find(item => item.id === id));
    if (!chosen.length || chosen.some(item => !item || !may(item))) reject(403, 'err.alertRoom');
    // 按频道 = 发布时在这些频道(含全部下级,任意深度,仍须 may(kid))里的在线成员
    const inside = new Set(chosen.flatMap(item => g.rooms.filter(kid => (kid.id === item.id || roomPath(kid).includes(item.id)) && may(kid)).map(kid => kid.id)));
    scope = { type, rooms: chosen.map(item => item.id) };
    targets = g.members.filter(member => inside.has(presence.get(member.id)?.room));
  } else reject(type === 'all' || type === 'roles' || (type === 'groups' && alertGroupsEnabled) ? 403 : 400, type === 'all' || type === 'roles' || (type === 'groups' && alertGroupsEnabled) ? 'err.alertPublish' : 'err.alertScope');
  if (input.external && !global) reject(403, 'err.alertExternal');
  // 临时访客是外部人员,不收作战通知
  const ids = targets.filter(member => !member.temp).map(member => member.id).filter(id => id !== actor.id);
  if (!ids.length) reject(400, 'err.alertNobody');
  limitMember(alertAttempts, actor.id || `bot:${actor.botId}`, 60_000, 3, 'err.alertRate');
  const alert = { id: randomUUID(), title, note: text(input.note, 200), room: room.id, startAt, level: input.level === 'urgent' ? 'urgent' : 'normal',
    scope, targets: ids, by: actor.id, byName: actor.name, at: now, responses: {},
    // [fork] 只记「勾了外推」的标记给 SeAT 拉取;开关没开或没勾外推时,对象与上游逐字节一致(字段放在对象字面量现有字段之后)
    ...(alertForwardEnabled && input.external && { external: true }) };
  persistGuild(g, withLog({ ...g, alerts: [...g.alerts, alert].slice(-50) }, actor, 'log.alert', null, title));
  // 提醒事件要引用这条通知:先把合批中的状态补丁立即刷出去
  notify();
  flushNotify();
  for (const id of ids) tell(id, 'alert', { id: alert.id, kind: 'new', ...alertSource(g) });
  if (input.external) {
    const content = alertText(g, alert, base);
    for (const hook of g.settings.webhooks || []) pushWebhook(g, hook, content).catch(error => console.error(error));
  }
  return alert;
}

// 到开始时间时,再提醒一次在线且未响应的目标
setInterval(guarded('作战通知到点提醒', () => {
  const now = Date.now();
  const due = data.alerts.filter(alert => !alert.remindedAt && alert.startAt > alert.at + 60_000 && alert.startAt <= now && alertActive(alert));
  if (!due.length) return;
  persist({ ...data, alerts: data.alerts.map(alert => due.includes(alert) ? { ...alert, remindedAt: now } : alert) });
  for (const alert of due) {
    const g = guildData(alert.guildId);
    if (!g) continue;
    for (const id of alert.targets) if (!alert.responses[id]) tell(id, 'alert', { id: alert.id, kind: 'remind', ...alertSource(g) });
  }
  notify();
}), 5_000).unref();

export const routes = {
  '/api/alert': ({ req, res, input, actor, g }) => {
    // 作战通知:MA+ 可发全员 / 按身份 / 按频道;CA、CA2 只能按管辖频道发
    const global = isGlobal(actor.role);
    if (!global && !['ca', 'ca2'].includes(actor.role)) reject(403, 'err.alertPublish');
    const alert = publishAlert(g, actor, input, global, origin || `http://${req.headers.host}`);
    return reply(res, 200, { alert: alert.id });
  },
  '/api/alert-respond': ({ res, input, actor, g }) => {
    const alert = g.alerts.find(item => item.id === input.alert);
    if (!alert || !alert.targets.includes(actor.id)) reject(403, 'err.alertMissing');
    if (!alertActive(alert)) reject(400, 'err.alertEnded');
    if (!['ack', 'omw', 'no'].includes(input.status)) reject(400, 'err.params');
    if (alert.responses[actor.id]?.status === input.status) return reply(res, 200, { ok: true });
    const next = { ...alert, responses: { ...alert.responses, [actor.id]: { status: input.status, at: Date.now() } } };
    const beforeAlerts = g.alerts;
    persistGuild(g, { ...g, alerts: g.alerts.map(item => item === alert ? next : item) });
    // 写库后社区视图换了新引用:指纹的数据源要对上最新的列表,否则下次推送会误判为没变或重复整推
    const afterAlerts = guildData(g.id).alerts;
    // 只推轻量的响应事件,不重发整条通知;同步各连接已发送的指纹,免得下次 notify() 又把整条推一遍
    const counts = alertCounts(next);
    const { at } = next.responses[actor.id];
    for (const [id, connections] of streams) {
      const member = g.members.find(item => item.id === id);
      if (!member || !alertVisible(next, member)) continue;
      const mine = id === actor.id && { myResponse: input.status };
      const payload = alertFull(next, member) ? { id: next.id, counts, member: actor.id, status: input.status, at, ...mine } : { id: next.id, counts, ...mine };
      const json = JSON.stringify(alertView(next, member));
      for (const stream of connections) {
        // 只推给正在看本社区的连接:看别的社区的连接,指纹里存的是那个社区的通知,不能被这里改写
        if (stream.guildId !== g.id) continue;
        event(stream, 'alert-response', payload);
        const previous = sent.get(stream);
        previous?.alerts?.set(next.id, json);
        // 该连接此前已是最新才推进数据源;若还有合批中未推出的通知变更(如另一条刚被结束),留给下次推送去比对
        if (previous?.sources?.alerts[0] === beforeAlerts) previous.sources.alerts[0] = afterAlerts;
      }
    }
    return reply(res, 200, { ok: true });
  },
  '/api/alert-action': ({ input, actor, g }) => {
    const alert = g.alerts.find(item => item.id === input.alert);
    if (!alert || (alert.by !== actor.id && !isGlobal(actor.role))) reject(403, 'err.alertManage');
    if (!alertActive(alert)) reject(400, 'err.alertEnded');
    const now = Date.now();
    const update = changes => g.alerts.map(item => item === alert ? { ...alert, ...changes } : item);
    if (input.action === 'close') {
      persistGuild(g, withLog({ ...g, alerts: update({ closedAt: now }) }, actor, 'log.alertClose', null, alert.title));
    } else if (input.action === 'nudge') {
      if (now - (alert.nudgedAt || 0) < 60_000) reject(429, 'err.alertNudgeRate');
      persistGuild(g, { ...g, alerts: update({ nudgedAt: now }) });
      for (const id of alert.targets) if (!alert.responses[id]) tell(id, 'alert', { id: alert.id, kind: 'nudge', ...alertSource(g) });
    } else reject(400, 'err.params');
  },
  '/api/webhooks': async ({ res, input, actor, g }) => {
    // 外部推送地址含密钥,只有 MA 及以上能看和改
    if (!isGlobal(actor.role)) reject(403, 'err.manageGuild', termParams(g.settings));
    const list = g.settings.webhooks || [];
    if (input.test) {
      const hook = list.find(item => item.id === input.test);
      if (!hook) reject(404, 'err.webhookMissing');
      limitMember(alertAttempts, actor.id, 60_000, 3, 'err.alertRate');
      const error = await pushWebhook(g, hook, t(guildLang(g), 'alert.testMessage'));
      return reply(res, 200, { ok: !error, error });
    }
    let next;
    let hook;
    if (input.remove) {
      hook = list.find(item => item.id === input.remove);
      if (!hook) reject(404, 'err.webhookMissing');
      next = list.filter(item => item !== hook);
    } else {
      if (!Object.hasOwn(webhookHosts, input.type)) reject(400, 'err.webhookUrl');
      if (list.length >= 6) reject(409, 'err.webhookLimit');
      hook = { id: randomUUID(), type: input.type, url: webhookUrl(input.type, input.url) };
      next = [...list, hook];
    }
    persistGuild(g, withLog({ ...g, settings: { ...g.settings, webhooks: next } }, actor, input.remove ? 'log.webhookRemove' : 'log.webhookAdd', null, t('zh-CN', `webhook.${hook.type}`)));
  },
};
