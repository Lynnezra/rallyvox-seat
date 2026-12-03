#!/usr/bin/env node
// 端到端 UDP 探针：不用浏览器，验证「玩家 → 入口节点 → (WireGuard) → 源站 SFU」这条 UDP 链路。
//   1) 登录站长账号（或用开服密钥，见下）；2) POST 语音自测接口，拿到 SFU 的 SDP 应答（候选地址、ICE 用户名/密码）；
//   3) 向候选地址发一个带 MESSAGE-INTEGRITY 的 STUN Binding Request（ICE 连通性检查）；4) 收到 Binding Success 即链路通。
//
// 用法：node udp-probe.mjs <站点 URL> (--user <站长> --pass <密码> | --setup-token <开服密钥>) [选项]
//   <站点 URL>        玩家使用的入口地址（决定请求的 Host 与 Origin，也决定 SDP 里的候选地址，见 SFU_PUBLIC_IPS）
//   --connect <URL>   实际去连的地址（默认同站点）。例：--connect http://<源站的隧道地址>:7419 经隧道直连源站，仍带站点的 Host / Origin
//   --setup-token     开服前（还没建站长）用 OWNER_CODE 调开服向导的自测接口，不需要账号；建好站长后该接口关闭，改用 --user/--pass
//   --expect-ip <IP>  断言 SDP 里的候选地址等于该 IP（验证按入口主机名改写 SFU_PUBLIC_IPS 生效）
//   --udp-host <IP>   改向这个地址发 UDP（默认就是 SDP 里的候选地址）。测某个节点时用：--udp-host <节点公网 IP>
//   --timeout <ms>    等 STUN 应答的时间（默认 4000）
// 注意：自测接口的探针连接只存活 12 秒，且不进任何频道；接口自带限流（每分钟 6 次）。只对自己的服务器使用。
import { createHmac, randomBytes } from 'node:crypto';
import dgram from 'node:dgram';
import http from 'node:http';
import https from 'node:https';
import { crc32 } from 'node:zlib';

const args = process.argv.slice(2);
const base = args.find(arg => /^https?:\/\//.test(arg));
const opt = name => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
if (!base || !(opt('setup-token') || (opt('user') && opt('pass')))) {
  console.error('用法：node udp-probe.mjs <站点 URL> (--user <用户名> --pass <密码> | --setup-token <开服密钥>) [--connect URL] [--expect-ip IP] [--udp-host IP] [--timeout ms]');
  process.exit(2);
}
const site = new URL(base);
const connect = new URL(opt('connect') || base);
const timeout = Number(opt('timeout')) || 4000;
const fail = message => { console.error(`✘ ${message}`); process.exit(1); };

// HTTP：Host / Origin 取站点的，连接目标可以另指（经 WG 直连源站），HTTPS 的 SNI 用站点主机名
function request(method, path, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const secure = connect.protocol === 'https:';
    const req = (secure ? https : http).request({
      hostname: connect.hostname, port: connect.port || (secure ? 443 : 80), method, path, servername: site.hostname,
      headers: { Host: site.host, Origin: site.origin, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}), ...headers },
    }, res => {
      let text = '';
      res.on('data', chunk => (text += chunk));
      res.on('end', () => resolve({ status: res.statusCode, cookies: res.headers['set-cookie'] || [], text }));
    });
    req.on('error', reject);
    req.setTimeout(15_000, () => req.destroy(new Error('请求超时')));
    if (data) req.write(data);
    req.end();
  });
}

// 1) 手写最小 SDP offer（少了 msid / extmap / rtcp 等行 SFU 会拒绝）
const clientUfrag = randomBytes(2).toString('hex');
const fingerprint = [...randomBytes(32)].map(byte => byte.toString(16).padStart(2, '0').toUpperCase()).join(':');
const offer = ['v=0', 'o=- 4611731400430051336 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0', 'a=extmap-allow-mixed', 'a=msid-semantic: WMS',
  'm=audio 9 UDP/TLS/RTP/SAVPF 111', 'c=IN IP4 0.0.0.0', 'a=rtcp:9 IN IP4 0.0.0.0', `a=ice-ufrag:${clientUfrag}`, 'a=ice-pwd:0123456789abcdefghijklmn', 'a=ice-options:trickle',
  `a=fingerprint:sha-256 ${fingerprint}`, 'a=setup:actpass', 'a=mid:0', 'a=extmap:1 urn:ietf:params:rtp-hdrext:ssrc-audio-level', 'a=sendrecv', 'a=rtcp-mux', 'a=rtpmap:111 opus/48000/2', 'a=fmtp:111 minptime=10;useinbandfec=1', ''].join('\r\n');

// 2) 拿 SDP 应答
let probe;
if (opt('setup-token')) {
  probe = await request('POST', '/api/setup/probe', { token: opt('setup-token'), sdp: offer });
} else {
  const login = await request('POST', '/api/login', { username: opt('user'), password: opt('pass') });
  if (login.status !== 200) fail(`登录失败 HTTP ${login.status}（站长账号？Origin ${site.origin} 是否在 PUBLIC_ORIGIN / EXTRA_ORIGINS 里？）`);
  probe = await request('POST', '/api/admin/voice-probe', { sdp: offer }, { Cookie: login.cookies.map(item => item.split(';')[0]).join('; ') });
}
if (probe.status !== 200) fail(`语音自测接口 HTTP ${probe.status}：${probe.text.slice(0, 140)}`);
const result = JSON.parse(probe.text);
if (result.mode !== 'sfu') fail(`服务端不是转发（SFU）模式：${result.mode}`);
const answer = result.answer;
const candidate = /^a=candidate:\S+ \d+ udp \d+ (\S+) (\d+) typ host/m.exec(answer);
const serverUfrag = /^a=ice-ufrag:(\S+)/m.exec(answer)?.[1];
const serverPwd = /^a=ice-pwd:(\S+)/m.exec(answer)?.[1];
if (!candidate || !serverUfrag || !serverPwd) fail('SDP 应答里没有候选地址或 ICE 凭据');
const [, candidateIp, candidatePort] = candidate;
console.log(`SDP 候选地址: ${candidateIp}:${candidatePort}（站点 ${site.origin}${opt('connect') ? `，直连 ${connect.origin}` : ''}）`);
if (opt('expect-ip') && opt('expect-ip') !== candidateIp) fail(`候选地址应为 ${opt('expect-ip')}，实际 ${candidateIp}`);
if (opt('expect-ip')) console.log(`✔ 候选地址与期望一致（${candidateIp}）`);

// 3) STUN Binding Request（RFC 8445：USERNAME = 对端 ufrag:本端 ufrag，MESSAGE-INTEGRITY 用对端 pwd，FINGERPRINT）
const tid = randomBytes(12);
const attribute = (type, value) => { const head = Buffer.alloc(4); head.writeUInt16BE(type, 0); head.writeUInt16BE(value.length, 2); return Buffer.concat([head, value, Buffer.alloc((4 - (value.length % 4)) % 4)]); };
const header = length => { const buffer = Buffer.alloc(20); buffer.writeUInt16BE(0x0001, 0); buffer.writeUInt16BE(length, 2); buffer.writeUInt32BE(0x2112a442, 4); tid.copy(buffer, 8); return buffer; };
const priority = Buffer.alloc(4); priority.writeUInt32BE(0x6e0001ff, 0);
let body = Buffer.concat([attribute(0x0006, Buffer.from(`${serverUfrag}:${clientUfrag}`)), attribute(0x0024, priority), attribute(0x802a, randomBytes(8))]);
body = Buffer.concat([body, attribute(0x0008, createHmac('sha1', Buffer.from(serverPwd)).update(Buffer.concat([header(body.length + 24), body])).digest())]);
const fingerprintValue = Buffer.alloc(4); fingerprintValue.writeUInt32BE((crc32(Buffer.concat([header(body.length + 8), body])) ^ 0x5354554e) >>> 0, 0);
body = Buffer.concat([body, attribute(0x8028, fingerprintValue)]);
const request_ = Buffer.concat([header(body.length), body]);

// 4) 发出并等应答
const target = opt('udp-host') || candidateIp;
const socket = dgram.createSocket('udp4');
const started = process.hrtime.bigint();
const outcome = await new Promise(resolve => {
  const timer = setTimeout(() => resolve({ ok: false }), timeout);
  socket.on('message', (message, remote) => {
    if (message.length >= 20 && message.readUInt16BE(0) === 0x0101 && message.subarray(8, 20).equals(tid)) {
      clearTimeout(timer);
      let mapped = '';
      for (let offset = 20; offset + 4 <= message.length;) {
        const type = message.readUInt16BE(offset); const length = message.readUInt16BE(offset + 2);
        if (type === 0x0020) { const port = message.readUInt16BE(offset + 6) ^ 0x2112; const ip = [0, 1, 2, 3].map(index => message[offset + 8 + index] ^ [0x21, 0x12, 0xa4, 0x42][index]).join('.'); mapped = `${ip}:${port}`; }
        offset += 4 + length + ((4 - (length % 4)) % 4);
      }
      resolve({ ok: true, from: `${remote.address}:${remote.port}`, mapped });
    }
  });
  socket.send(request_, Number(candidatePort), target);
});
socket.close();
const ms = Number(process.hrtime.bigint() - started) / 1e6;
if (!outcome.ok) fail(`向 ${target}:${candidatePort} 发 STUN 请求，${timeout} ms 内没有应答（UDP 链路不通：节点转发规则 / 源站端口 / 防火墙 / WG）`);
console.log(`✔ 收到 STUN Binding Success：来自 ${outcome.from}，服务端看到我的地址 ${outcome.mapped}，往返 ${ms.toFixed(1)} ms`);
