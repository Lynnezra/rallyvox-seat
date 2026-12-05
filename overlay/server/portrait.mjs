// [fork] EVE 主角色肖像当账号头像（EVE_AVATAR=1 开启，默认关闭 = 与上游逐字节一致）：
// 由 RallyVox 服务端替 SeAT 同步来的账号拉取其 EVE 主角色肖像（images.evetech.net），缓存后经 /files/eve-… 同源提供，
// 浏览器不直连 CCP 的 CDN。与 Mumble 桥接进程的做法一致：桥接自己拉图缓存 1 小时当 Mumble 头像，这里由服务端拉图并缓存。
// 图只放内存缓存，拉图的路径上不写库：关掉开关 / 回滚镜像即恢复原状。头像 URL = eve-<账号id>-<HMAC 前缀>：
// 不含角色 id（公开的成员视图不能外泄任何角色 id），主角色换了 URL 就变、浏览器缓存自然失效，从 URL 也反推不出角色 id。
// 本文件只依赖 node:crypto，不 import core.mjs / server.mjs / 任何会反过来引用它的模块（core.mjs 要 import 本文件，互相引用会撞暂时性死区）；
// 需要的外部能力（userById、reject）由 server.mjs 调用时传参。
import { createHash, createHmac, randomBytes } from 'node:crypto';

export const eveAvatarEnabled = process.env.EVE_AVATAR === '1';
// EVE_IMAGE_BASE 只给测试用（允许 http://127.0.0.1:<端口>），生产默认 CCP 的图片服务
const IMAGE_BASE = (process.env.EVE_IMAGE_BASE || 'https://images.evetech.net').replace(/\/+$/, '');
// 缓存新鲜期：默认 1 小时；EVE_AVATAR_TTL 仅测试用（秒）
const TTL = (Number(process.env.EVE_AVATAR_TTL) || 3600) * 1000;
const SIZE = 128;
const MAX_BYTES = 256 * 1024; // 响应体上限，超过当失败
const STALE_MAX = 7 * 86_400_000; // 重新拉失败时旧图最多再兜底 7 天
const FAIL_COOLDOWN = 60_000; // 一次都没成功过且拉失败：60 秒内不再去拉、直接失败
const MAX_ENTRIES = 2000; // 缓存条目数上限，超了删最旧的
const MAX_CONCURRENT = 4; // 全局并发上限

// 内存缓存：角色 id -> { at, type, bytes, etag }（at 用于新鲜期 / 7 天兜底判断）
const cache = new Map();
// 去重：同一角色同时多个请求只发一次拉取
const inflight = new Map();
// 失败冷却：角色 id -> 冷却截止时间戳
const cooldownUntil = new Map();
// 简单信号量：并发上限 4
let activeFetches = 0;
const waiters = [];
function acquire() {
  return new Promise(resolve => {
    if (activeFetches < MAX_CONCURRENT) {
      activeFetches += 1;
      resolve();
    } else {
      waiters.push(() => {
        activeFetches += 1;
        resolve();
      });
    }
  });
}
function release() {
  activeFetches -= 1;
  const next = waiters.shift();
  if (next) next();
}

// 该账号 EVE 主角色的 id 字符串：identities 里第一个 provider==='eve' && main===true 且 id 是纯数字（1–12 位）的项；没有则 null
export function mainCharacter(user) {
  for (const item of user?.identities || []) {
    if (item && item.provider === 'eve' && item.main === true && /^\d{1,12}$/.test(String(item.id))) return String(item.id);
  }
  return null;
}

// 「账号头像由 EVE 主角色决定」
export const managed = user => eveAvatarEnabled && Boolean(user) && mainCharacter(user) !== null;

// 密钥惰性读取 OWNER_CODE；为空时用模块首次用到时生成的随机串（本进程内稳定）。不 import core.mjs 的 ownerCode。
let secretValue = null;
const secret = () => (secretValue ??= process.env.OWNER_CODE || randomBytes(32).toString('hex'));

// <v> 按角色 id 缓存：publicMember 每次推送都对每个成员调用，别每次都算 HMAC
const vCache = new Map();
function vFor(characterId) {
  let v = vCache.get(characterId);
  if (!v) {
    v = createHmac('sha256', secret()).update(`eve-avatar:${characterId}`).digest('hex').slice(0, 10);
    vCache.set(characterId, v);
  }
  return v;
}

// 头像文件 id：eve-<账号id>-<v>；不受管则 null
export function avatarId(user) {
  if (!eveAvatarEnabled || !user) return null; // 开关关闭时一行返回：publicMember 每次推送对每个成员都会调，别去遍历 identities
  const characterId = mainCharacter(user);
  if (characterId === null) return null;
  return `eve-${user.id}-${vFor(characterId)}`;
}

// 解析 eve-… 文件 id：^eve-(.+)-([0-9a-f]{10})$。账号 id 可能含「-」，用贪婪匹配最后一段当 <v>
export function parseAvatarId(fileId) {
  const match = /^eve-(.+)-([0-9a-f]{10})$/.exec(String(fileId));
  return match ? { userId: match[1], v: match[2] } : null;
}

// 按魔数判定类型（Content-Type 以魔数为准，不信上游响应头）
function magicType(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  return null;
}

async function fetchPortrait(characterId) {
  await acquire();
  try {
    // redirect:'manual'：出现 3xx 当失败（不跟着跳）
    const response = await fetch(`${IMAGE_BASE}/characters/${characterId}/portrait?size=${SIZE}`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    });
    if (response.status !== 200) throw new Error('portrait status');
    if (Number(response.headers.get('content-length')) > MAX_BYTES) throw new Error('portrait too large'); // 声明过大就不读体了
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > MAX_BYTES) throw new Error('portrait too large');
    const type = magicType(bytes);
    if (!type) throw new Error('portrait bad magic');
    const etag = `"${createHash('sha1').update(bytes).digest('hex').slice(0, 16)}"`;
    return { at: Date.now(), type, bytes, etag };
  } finally {
    release();
  }
}

function setCache(characterId, entry) {
  cache.delete(characterId); // 刷新插入顺序（Map 的迭代顺序 = 插入顺序），把最旧的留在头部
  cache.set(characterId, entry);
  while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value);
}

// 取某角色的肖像：新鲜期内直接返回；过期则重新拉；拉失败继续返回旧图（最多 7 天）；一次都没成功过且拉失败抛错并记 60 秒失败冷却。
// 同一角色并发请求去重；并发受全局上限约束
async function getPortrait(characterId) {
  const now = Date.now();
  const hit = cache.get(characterId);
  if (hit && now - hit.at < TTL) return hit;
  // 旧图（已过期但仍在 7 天兜底期内）才可在重新拉失败时继续用
  const stale = hit && now - hit.at <= STALE_MAX ? hit : null;
  if (inflight.has(characterId)) return inflight.get(characterId);
  // 失败冷却期内：有旧图就返回旧图（不再去拉），没有就直接失败
  if (now < (cooldownUntil.get(characterId) || 0)) {
    if (stale) return stale;
    throw new Error('portrait cooldown');
  }
  const task = (async () => {
    try {
      const fresh = await fetchPortrait(characterId);
      cooldownUntil.delete(characterId);
      setCache(characterId, fresh);
      return fresh;
    } catch (error) {
      cooldownUntil.set(characterId, now + FAIL_COOLDOWN);
      if (stale) return stale;
      throw error;
    } finally {
      inflight.delete(characterId);
    }
  })();
  inflight.set(characterId, task);
  return task;
}

// GET /files/eve-…：userById / reject 由 server.mjs 传入（reject(status, code) 抛错即由现有流程回错误 JSON）
export async function serve(req, res, fileId, { userById, reject }) {
  const parsed = eveAvatarEnabled ? parseAvatarId(fileId) : null;
  if (!parsed) reject(404, 'err.fileMissing');
  const user = userById(parsed.userId);
  const characterId = user && mainCharacter(user);
  if (!characterId) reject(404, 'err.fileMissing');
  let entry;
  try {
    entry = await getPortrait(characterId);
  } catch {
    reject(502, 'err.avatarFetch');
  }
  // <v> 与当前主角色一致 → 可长缓存；不一致（主角色已换、这是旧 URL）→ 仍返回当前主角色的图，但短缓存
  const fresh = parsed.v === vFor(characterId);
  const headers = {
    'Content-Type': entry.type,
    'ETag': entry.etag,
    'Cache-Control': `public, max-age=${fresh ? 86400 : 60}`,
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff',
  };
  if (req.headers['if-none-match'] === entry.etag) {
    res.writeHead(304, headers);
    res.end();
    return;
  }
  res.writeHead(200, headers);
  res.end(entry.bytes);
}

// 服务启动后（延迟 2 秒、unref 的定时器）后台预取所有受管账号的肖像：让头一批玩家打开页面时不用现拉；失败静默、不阻塞启动
export function warm(listUsers) {
  if (!eveAvatarEnabled) return;
  const started = setTimeout(() => {
    const users = typeof listUsers === 'function' ? listUsers() : [];
    for (const user of users) {
      const characterId = mainCharacter(user);
      if (characterId === null) continue;
      getPortrait(characterId).catch(() => {});
    }
  }, 2000);
  started.unref();
}
