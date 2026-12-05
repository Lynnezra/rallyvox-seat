// 真浏览器核对「成员资料卡里的连接信息」（seat12，CONNECTION_LOG=1）：
//   成员 A（普通成员）登录 → 自动进入语音并连上 SFU（服务端此时记下 IP 与客户端）；
//   站长登录 → 点开 A 的资料卡 → 看到「连接 <IP> · <浏览器 · 系统>」折叠栏和最近记录；点开自己的资料卡没有这一栏；
//   A 点开站长的资料卡 → 没有这一栏，直接请求 /api/member-connection 也是 403，A 收到的状态快照里没有任何 IP；
//   另外核对网页前端每个 /api 请求都带了 X-RallyVox-Client: web。
// 用法：RV_OWNER_USER=… RV_OWNER_PASS=… RV_USER_A=… RV_PASS_A=… node profile-conn.mjs <站点 URL> [截图目录]
// 环境变量同 voice.mjs：PLAYWRIGHT_PATH / CHROME_PATH。只对自己的试验实例用（会产生真实登录与语音会话；应用是单端登录，账号别同时在别处登录）。
import { launch, newPage, rtcSummary, sleep } from './lib.mjs';
import { join } from 'node:path';

const [base, outDir = '.'] = process.argv.slice(2);
if (!base || ['RV_OWNER_USER', 'RV_OWNER_PASS', 'RV_USER_A', 'RV_PASS_A'].some(key => !process.env[key])) {
  console.error('用法：RV_OWNER_USER=… RV_OWNER_PASS=… RV_USER_A=… RV_PASS_A=… node profile-conn.mjs <站点 URL> [截图目录]');
  process.exit(2);
}
let failed = false;
const check = (ok, message) => { console.log(ok ? '  ✔' : '  ✘', message); if (!ok) failed = true; };

async function login(page, user, pass) {
  await page.goto(base, { waitUntil: 'networkidle', timeout: 45000 });
  const form = page.locator('form.auth-form:visible').first();
  await form.locator('input[name=username]').fill(user);
  await form.locator('input[name=password]').fill(pass);
  await form.locator('button[type=submit]').click();
  await page.locator('form.auth-form:visible').first().waitFor({ state: 'hidden', timeout: 20000 });
}
const snapshot = page => page.evaluate(() => fetch('/api/state', { credentials: 'same-origin' }).then(response => response.text()));
// 点开某成员的资料卡：成员面板或频道树里的那个人
async function openCard(page, id) {
  const target = page.locator(`#members [data-member="${id}"], .tree-member[data-member="${id}"]`).first();
  await target.waitFor({ state: 'visible', timeout: 15000 });
  await target.click();
  await page.locator('#profile-card:not([hidden])').waitFor({ timeout: 5000 });
}

const origin = new URL(base).origin;
const browser = await launch();
try {
  console.log('== 成员 A：登录、自动进入语音 ==');
  const A = await newPage(browser, origin);
  const headers = new Set();
  let apiCalls = 0;
  A.page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/')) { apiCalls += 1; headers.add(request.headers()['x-rallyvox-client'] ?? '（缺）'); }
  });
  await login(A.page, process.env.RV_USER_A, process.env.RV_PASS_A);
  let rtc = {};
  for (let i = 0; i < 40; i += 1) { rtc = await rtcSummary(A.page); if (rtc.connectionState === 'connected') break; await sleep(500); }
  check(rtc.connectionState === 'connected', `A 已连上语音（WebRTC ${rtc.connectionState ?? '无连接'}）`);
  check(apiCalls > 0 && [...headers].join() === 'web', `网页前端的每个 /api 请求都带 X-RallyVox-Client: web（共 ${apiCalls} 个，取值：${[...headers].join('、')}）`);
  const idA = JSON.parse(await snapshot(A.page)).member?.id;
  check(Boolean(idA), '拿到 A 的成员 id');

  console.log('== 站长：点开 A 的资料卡 ==');
  const O = await newPage(browser, origin);
  await login(O.page, process.env.RV_OWNER_USER, process.env.RV_OWNER_PASS);
  const idO = JSON.parse(await snapshot(O.page)).member?.id;
  await openCard(O.page, idA);
  const conn = O.page.locator('#profile-card .pc-conn');
  await conn.waitFor({ state: 'visible', timeout: 10000 });
  const summary = (await conn.locator('summary').innerText()).trim();
  const ip = summary.match(/\b(\d{1,3}(?:\.\d{1,3}){3})\b/)?.[1];
  check(summary.startsWith('连接 ') && Boolean(ip), `站长的资料卡里有连接栏：「${summary}」`);
  check(/Chrome \d+/.test(summary) && /Linux/.test(summary), '客户端描述里有浏览器与系统（从 User-Agent 解析）');
  check(summary.includes('仅管理员可见'), '栏上标明「仅管理员可见」');
  await conn.locator('summary').click();
  const rows = await conn.locator('.eve-item').allInnerTexts();
  check(rows.length >= 1 && rows.some(row => ip && row.includes(ip)), `展开后有最近记录（${rows.length} 条）：${rows[0] ?? ''}`);
  await O.page.screenshot({ path: join(outDir, 'profile-conn-owner.png') });
  await openCard(O.page, idO);
  await sleep(1500);
  check(await O.page.locator('#profile-card .pc-conn').count() === 0, '站长点开自己的资料卡：没有连接栏');

  console.log('== 普通成员 A：看不到别人的连接信息 ==');
  await openCard(A.page, idO);
  await sleep(2000);
  check(await A.page.locator('#profile-card .pc-conn').count() === 0, 'A 点开站长的资料卡：没有连接栏（DOM 里也没有）');
  const status = await A.page.evaluate(async id => (await fetch('/api/member-connection', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ member: id }) })).status, idO);
  check(status === 403, `A 直接请求 /api/member-connection → ${status}（应为 403）`);
  const raw = await snapshot(A.page);
  check(ip && !raw.includes(ip), 'A 收到的状态快照里没有任何成员的 IP');
  await A.page.screenshot({ path: join(outDir, 'profile-conn-member.png') });
} finally {
  await browser.close();
}
console.log(failed ? '结果：有失败项' : '结果：全部通过');
process.exit(failed ? 1 : 0);
