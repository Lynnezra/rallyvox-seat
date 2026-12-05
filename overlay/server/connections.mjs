// [fork] 连接记录（新增文件；CONNECTION_LOG=1 开启，默认关闭 = 与上游行为一致）：谁、从哪个 IP、用什么客户端进入语音。
// 在 WebRTC 建连（/api/voice/offer）时记一条。IP 与客户端只在这里留存：内存里最近 5000 条 + 数据目录下一个可轮转的 JSONL 文件，
// 不进数据库表、不进状态快照；只有 Bot API（audit:read）和 MA 及以上的成员资料读得到。
// IP 取法与登录限流一致：TRUST_PROXY=1 时用入口节点传来的 X-Real-IP，否则用连接的对端地址。
import { appendFileSync, existsSync, readFileSync, renameSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { trustProxy } from './core.mjs';

export const connectionLogEnabled = process.env.CONNECTION_LOG === '1';
const file = join(dirname(process.env.DATA_FILE || './data/guild.db'), 'connections.jsonl');
const MAX_BYTES = 8 * 1024 * 1024; // 单个文件超过这个大小就轮转一次，只保留上一份
const MAX_MEMORY = 5000; // 内存里留最近这么多条供查询
const DEDUPE_MS = 10 * 60_000; // 同一人、同 IP、同客户端 10 分钟内的重连不重复记

const entries = []; // 旧 → 新
const lastByMember = new Map(); // 成员 id → 最近一条
let bytes = 0;

// 客户端 IP：与 auth.mjs 的 ipOf 同一规则；去掉 IPv4 映射前缀
export function clientIp(req) {
  const proxied = trustProxy ? String(req.headers['x-real-ip'] || '').split(',')[0].trim() : '';
  return (proxied || req.socket?.remoteAddress || '').replace(/^::ffff:/i, '').slice(0, 64);
}

// 客户端描述：桌面壳（Tauri，前端在请求头 X-RallyVox-Client 里自报 desktop）与浏览器；系统与浏览器版本从 User-Agent 里取
export function describeClient(ua = '', hint = 'web') {
  const raw = String(ua).slice(0, 300);
  let match;
  let os = '';
  if ((match = raw.match(/Windows NT ([\d.]+)/))) os = match[1] === '10.0' ? 'Windows 10/11' : `Windows NT ${match[1]}`;
  else if ((match = raw.match(/Android ([\d.]+)/))) os = `Android ${match[1].split('.')[0]}`;
  else if ((match = raw.match(/(?:iPhone|CPU) OS ([\d_]+)/))) os = `iOS ${match[1].split('_')[0]}`;
  else if (/Mac OS X/.test(raw)) os = 'macOS';
  else if (/CrOS/.test(raw)) os = 'ChromeOS';
  else if (/Linux/.test(raw)) os = 'Linux';
  let browser = '';
  if ((match = raw.match(/Edg(?:e|A|iOS)?\/(\d+)/))) browser = `Edge ${match[1]}`;
  else if ((match = raw.match(/OPR\/(\d+)/))) browser = `Opera ${match[1]}`;
  else if ((match = raw.match(/(?:Firefox|FxiOS)\/(\d+)/))) browser = `Firefox ${match[1]}`;
  else if ((match = raw.match(/(?:Chrome|CriOS)\/(\d+)/))) browser = `Chrome ${match[1]}`;
  else if ((match = raw.match(/Version\/(\d+).*Safari/))) browser = `Safari ${match[1]}`;
  const app = hint === 'desktop' ? 'desktop' : 'web';
  const label = [app === 'desktop' ? '桌面客户端' : browser, os].filter(Boolean).join(' · ') || '未知客户端';
  return { app, browser, os, label };
}

const publicEntry = entry => ({ at: entry.at, memberId: entry.memberId, name: entry.name, guildId: entry.guildId, roomId: entry.roomId, roomName: entry.roomName,
  ip: entry.ip, client: entry.client, app: entry.app, browser: entry.browser, os: entry.os, ua: entry.ua });

function remember(entry) {
  entries.push(entry);
  if (entries.length > MAX_MEMORY) entries.splice(0, entries.length - MAX_MEMORY);
  lastByMember.set(entry.memberId, entry);
}

function persist(entry) {
  const line = `${JSON.stringify(entry)}\n`;
  try {
    if (bytes + line.length > MAX_BYTES && existsSync(file)) {
      renameSync(file, `${file}.1`);
      bytes = 0;
    }
    appendFileSync(file, line);
    bytes += line.length;
  } catch (error) {
    console.warn('连接记录写入失败（不影响语音）', error.message);
  }
}

// 进入语音（WebRTC 建连）时调用：req 是这次 /api/voice/offer 请求；member 是成员；spot 是此刻的语音位置
export function noteConnection(req, member, spot) {
  if (!connectionLogEnabled) return;
  try {
    const ip = clientIp(req);
    const ua = String(req.headers['user-agent'] || '').slice(0, 300);
    const client = describeClient(ua, String(req.headers['x-rallyvox-client'] || '').toLowerCase() === 'desktop' ? 'desktop' : 'web');
    const now = Date.now();
    const last = lastByMember.get(member.id);
    if (last && last.ip === ip && last.ua === ua && last.app === client.app && now - last.at < DEDUPE_MS) return;
    const entry = { at: now, memberId: member.id, name: member.name, guildId: spot.guildId, roomId: spot.room, roomName: spot.roomName, ip, client: client.label, app: client.app, browser: client.browser, os: client.os, ua };
    remember(entry);
    persist(entry);
  } catch (error) {
    console.warn('连接记录失败（不影响语音）', error.message); // 记录出任何问题都不能让建连失败
  }
}

// 某成员最近一次连接（在线时就是此刻的连接）；没有记录返回 null
export const lastConnection = memberId => (lastByMember.has(memberId) ? publicEntry(lastByMember.get(memberId)) : null);

// 查询（从旧到新排列）：带 since 时取 at > since 的最旧 limit 条（便于增量归档）；不带 since 时取最新的 limit 条；可按成员 / 社区过滤
export function listConnections({ since = null, limit = 200, memberId = null, guildId = null } = {}) {
  const matched = entries.filter(entry => (since === null || entry.at > since) && (!memberId || entry.memberId === memberId) && (!guildId || entry.guildId === guildId));
  const take = Math.max(1, Math.min(500, limit));
  return (since === null ? matched.slice(-take) : matched.slice(0, take)).map(publicEntry);
}

// 启动时把上一轮留下的记录读回内存（先旧文件后新文件）
if (connectionLogEnabled) {
  for (const path of [`${file}.1`, file]) {
    try {
      if (!existsSync(path)) continue;
      if (path === file) bytes = statSync(path).size;
      for (const line of readFileSync(path, 'utf8').split('\n')) {
        if (!line) continue;
        try {
          const entry = JSON.parse(line);
          if (entry?.memberId && entry.at) remember(entry);
        } catch { /* 跳过坏行 */ }
      }
    } catch (error) {
      console.warn('读取连接记录失败', error.message);
    }
  }
}
