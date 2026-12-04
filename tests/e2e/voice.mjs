// 真浏览器语音全链路：两个账号各开一个无头 Chrome（假麦克风），登录 → 自动进入接待频道并连上 SFU →
// 一方按住说话键(F7)，另一方应收到经 SFU 转发的音频；再反向做一次。
// 用法：RV_USER_A=… RV_PASS_A=… RV_USER_B=… RV_PASS_B=… node voice.mjs <站点 URL> [截图目录]
// 账号密码走环境变量（不进命令行/进程列表）。只对自己的 RallyVox 实例使用。
import { launch, newPage, rtcSummary, sleep } from './lib.mjs';
import { join } from 'node:path';

const base = process.argv[2];
const outDir = process.argv[3] || '.';
const accounts = [
  { tag: 'A', user: process.env.RV_USER_A, pass: process.env.RV_PASS_A },
  { tag: 'B', user: process.env.RV_USER_B, pass: process.env.RV_PASS_B },
];
if (!base || accounts.some(a => !a.user || !a.pass)) { console.error('用法：RV_USER_A/RV_PASS_A/RV_USER_B/RV_PASS_B=… node voice.mjs <站点 URL> [截图目录]'); process.exit(2); }

const origin = new URL(base).origin;
const browser = await launch();
const sessions = [];
let failed = false;
const fail = message => { console.log('✘', message); failed = true; };

const connected = page => page.waitForFunction(() => (window.__pcs || []).some(pc => pc.connectionState === 'connected'), null, { timeout: 25000 }).then(() => true).catch(() => false);

// from 按住说话键 secs 秒，to 应当收到音频
async function oneWay(from, to, secs = 6) {
  await from.page.bringToFront();
  // 应用的设计：麦克风没开时，第一次按键只负责「自动开麦」，开好后要再按住才开始说话
  await from.page.keyboard.down('F7'); await sleep(300); await from.page.keyboard.up('F7');
  await from.page.waitForFunction(() => document.body.innerText.includes('已开启') || document.body.innerText.includes('麦克风已'), null, { timeout: 8000 }).catch(() => {});
  await sleep(1500);
  const before = { from: await rtcSummary(from.page), to: await rtcSummary(to.page) };
  await from.page.keyboard.down('F7');
  await sleep(secs * 1000);
  const after = { from: await rtcSummary(from.page), to: await rtcSummary(to.page) };
  await from.page.screenshot({ path: join(outDir, `voice-${from.tag}-3-talking.png`) });
  await from.page.keyboard.up('F7');
  const sent = (after.from.outbound?.bytes || 0) - (before.from.outbound?.bytes || 0);
  const recv = (after.to.inbound?.bytes || 0) - (before.to.inbound?.bytes || 0);
  console.log(`${from.tag}→${to.tag}：${from.tag} 发出 +${sent}B，${to.tag} 收到 +${recv}B（${after.to.inbound?.streams} 路入站）`);
  if (sent <= 0) fail(`${from.tag} 按住说话键后没有发出音频`);
  if (recv <= 0) fail(`${to.tag} 没有收到 ${from.tag} 的音频（SFU 没转发？）`);
}

try {
  for (const account of accounts) {
    const { context, page } = await newPage(browser, origin);
    sessions.push({ ...account, context, page });
    await page.goto(base, { waitUntil: 'networkidle', timeout: 45000 });
    const form = page.locator('form.auth-form:visible').first();
    await form.locator('input[name=username]').fill(account.user, { timeout: 15000 });
    await form.locator('input[name=password]').fill(account.pass, { timeout: 15000 });
    await form.locator('button[type=submit]').click({ timeout: 15000 });
    await page.locator('form.auth-form:visible').first().waitFor({ state: 'hidden', timeout: 20000 }).catch(() => fail(`${account.tag} 登录后弹窗仍在（账号/密码不对，或被限流）`));
    console.log(`${account.tag} 已登录（${account.user}）`);
  }

  for (const s of sessions) {
    // 登录后应用会自动进入接待频道并建立 SFU 连接；若没有，再点「接入语音」
    let ok = await connected(s.page);
    if (!ok) {
      const button = s.page.getByRole('button', { name: /接入语音/ }).first();
      if (await button.count()) { await button.click(); ok = await connected(s.page); }
    }
    console.log(`${s.tag} WebRTC ${ok ? '已连上' : '没连上'}`);
    if (!ok) fail(`${s.tag} 没连上（看截图）`);
    await s.page.screenshot({ path: join(outDir, `voice-${s.tag}-2-connected.png`) });
  }
  await sleep(1500);
  for (const s of sessions) {
    const r = await rtcSummary(s.page);
    console.log(`${s.tag}: 连接 ${r.connectionState}/ICE ${r.iceConnectionState}/DTLS ${r.dtls}；SFU 候选 ${r.selected?.remote}；RTT ${r.rttMs ?? '?'}ms`);
    if (r.connectionState !== 'connected' || r.dtls !== 'connected') fail(`${s.tag} 连接/DTLS 状态不是 connected`);
  }

  if (!failed) {
    await oneWay(sessions[0], sessions[1]);
    await oneWay(sessions[1], sessions[0]);
    if (!failed) console.log('✔ 双向语音都经 SFU 转发成功');
  }
} catch (error) {
  fail(String(error.message).split('\n')[0]);
} finally {
  await browser.close();
}
console.log(failed ? '结果：有失败项' : '结果：全部通过');
process.exit(failed ? 1 : 0);
