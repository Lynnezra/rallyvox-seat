// 假 EVE 图片服务（只用于 127.0.0.1 上的试验实例）：
//   GET /characters/<id>/portrait?size=128 → 返回一张按角色 id 区别开的 8×8 合法 PNG（颜色由 id 决定，浏览器可解码），并记录该 id 的请求次数；
//   GET /__hits/<id>  → {"hits":N}；GET /__reset → 清空计数；GET /__mode?fail=1|0 → 之后所有图片请求返回 500 / 恢复正常。
// 用法：node fake-eve-images.mjs [端口，默认 38561]
import { createServer } from 'node:http';
import { deflateSync } from 'node:zlib';

const PORT = Number(process.argv[2] || 38561);
const hits = new Map();
let fail = false;

// CRC32（PNG 块校验）
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(4 + 4 + data.length + 4);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])), 8 + data.length);
  return out;
}
// 8×8 RGB PNG，颜色由 id 决定（r = id，g = id>>8，b = id>>16，各取低 8 位）
function pngFor(id) {
  const n = Number(id) || 0;
  const r = n & 0xff, g = (n >> 8) & 0xff, b = (n >> 16) & 0xff;
  const row = Buffer.alloc(1 + 8 * 3);
  row[0] = 0; // 每行过滤类型 0（None）
  for (let x = 0; x < 8; x += 1) {
    row[1 + x * 3] = r;
    row[2 + x * 3] = g;
    row[3 + x * 3] = b;
  }
  const raw = Buffer.concat(Array.from({ length: 8 }, () => row));
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(8, 0);
  ihdr.writeUInt32BE(8, 4);
  ihdr[8] = 8;  // 位深
  ihdr[9] = 2;  // 颜色类型：真彩色
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0; // 压缩 / 过滤 / 交错
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const json = (res, obj) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
};

createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname.startsWith('/__hits/')) {
    const id = url.pathname.slice('/__hits/'.length);
    return json(res, { hits: hits.get(id) || 0 });
  }
  if (url.pathname === '/__reset') {
    hits.clear();
    return json(res, { ok: true });
  }
  if (url.pathname === '/__mode') {
    fail = url.searchParams.get('fail') === '1';
    return json(res, { fail });
  }
  const match = /^\/characters\/([^/]+)\/portrait$/.exec(url.pathname);
  if (!match) {
    res.writeHead(404).end();
    return;
  }
  const id = match[1];
  hits.set(id, (hits.get(id) || 0) + 1);
  if (fail) {
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('fail');
    return;
  }
  const bytes = pngFor(id);
  res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': bytes.length });
  res.end(bytes);
}).listen(PORT, '127.0.0.1', () => console.log(`fake eve images on 127.0.0.1:${PORT}`));
