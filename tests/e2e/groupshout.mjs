// 真浏览器验证「组内喊话」的声音路由与界面可见性：三个账号各开一个无头 Chrome（假麦克风）。
//   A = CA（持有某权限组，发言者，在大厅）  B = 同组成员（在另一个频道）  C = 不在组里的成员（和 A 同在大厅）
// 期望：A 在本频道说话 → 只有同频道的 C 收到；A 对该组喊话 → 只有同组的 B 收到（跨频道也收到），C 收不到；
//       且组内的 B 界面上看得到「喊话 → 权限组 / 组名」，不在组里的 C 界面上看不到。
// 用法（账号由 groupshout.sh 建好并传入）：
//   RV_USER_A=… RV_USER_B=… RV_USER_C=… RV_PASS=… RV_GROUP_NAME=<组名> node groupshout.mjs <站点 URL> [截图目录]
// 环境变量同 voice.mjs：PLAYWRIGHT_PATH / CHROME_PATH / FAKE_MIC_WAV。只对自己的试验实例用。
import { launch, newPage, rtcSummary, sleep } from './lib.mjs';
import { join } from 'node:path';

const base = process.argv[2];
const outDir = process.argv[3] || '.';
const group = process.env.RV_GROUP_NAME;
const accounts = { A: process.env.RV_USER_A, B: process.env.RV_USER_B, C: process.env.RV_USER_C };
if (!base || !group || !process.env.RV_PASS || Object.values(accounts).some(user => !user)) {
  console.error('用法：RV_USER_A/B/C=… RV_PASS=… RV_GROUP_NAME=<组名> node groupshout.mjs <站点 URL> [截图目录]');
  process.exit(2);
}
const origin = new URL(base).origin;
const browser = await launch();
const S = {};
let failed = false;
const ok = (condition, message) => { console.log(condition ? '✔' : '✘', message); if (!condition) failed = true; };
const connected = page => page.waitForFunction(() => (window.__pcs || []).some(pc => pc.connectionState === 'connected'), null, { timeout: 25000 }).then(() => true).catch(() => false);
const inbound = async tag => (await rtcSummary(S[tag].page)).inbound?.bytes || 0;
const bodyText = tag => S[tag].page.evaluate(() => document.body.innerText);

try {
  for (const [tag, user] of Object.entries(accounts)) {
    const { page } = await newPage(browser, origin);
    S[tag] = { page };
    await page.goto(base, { waitUntil: 'networkidle', timeout: 45000 });
    const form = page.locator('form.auth-form:visible').first();
    await form.locator('input[name=username]').fill(user);
    await form.locator('input[name=password]').fill(process.env.RV_PASS);
    await form.locator('button[type=submit]').click();
    await page.locator('form.auth-form:visible').first().waitFor({ state: 'hidden', timeout: 20000 });
    ok(await connected(page), `${tag} 已登录并连上 SFU（${user}）`);
  }
  // B 去另一个频道，A、C 留在大厅
  const moved = await S.B.page.evaluate(() => fetch('/api/room', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ room: 'team-b' }) }).then(r => r.status));
  ok(moved === 200, `B 换到 team-b（HTTP ${moved}）`);
  await sleep(2500);

  async function phase(name, press, release, secs = 6) {
    await S.A.page.bringToFront();
    const before = { B: await inbound('B'), C: await inbound('C') };
    await press();
    await sleep(secs * 1000);
    const after = { B: await inbound('B'), C: await inbound('C') };
    const seen = { B: await bodyText('B'), C: await bodyText('C') };
    await S.A.page.screenshot({ path: join(outDir, `groupshout-${name}-A.png`) });
    await S.C.page.screenshot({ path: join(outDir, `groupshout-${name}-C.png`) });
    await release();
    const delta = { B: after.B - before.B, C: after.C - before.C };
    console.log(`  [${name}] B(同组、另一频道) 收到 +${delta.B}B ｜ C(无组、同频道) 收到 +${delta.C}B`);
    return { delta, seen };
  }

  // 应用的设计：麦克风没开时，第一次按键只负责「自动开麦」
  await S.A.page.keyboard.down('F7'); await sleep(300); await S.A.page.keyboard.up('F7'); await sleep(2000);

  console.log('--- 对照：A 在本频道说话（F7）---');
  const base1 = await phase('current', () => S.A.page.keyboard.down('F7'), () => S.A.page.keyboard.up('F7'));
  ok(base1.delta.C > 2000, 'C（同频道）收到本频道语音');
  ok(base1.delta.B < 1500, 'B（另一频道）没收到本频道语音');
  await sleep(1500);

  console.log(`--- 组内喊话：A（CA）在界面里选「权限组 / ${group}」后按住 F8 ---`);
  await S.A.page.locator('button[data-action="target"]').first().click({ timeout: 5000 });
  const entry = S.A.page.getByText(new RegExp(`权限组 / ${group}`)).first();
  const listed = await entry.count().then(n => n > 0);
  ok(listed, `CA 的喊话目标菜单里有「权限组 / ${group}」`);
  if (listed) await entry.click({ timeout: 5000 });
  const shout = await phase('group', () => S.A.page.keyboard.down('F8'), () => S.A.page.keyboard.up('F8'));
  ok(shout.delta.B > 2000, 'B（同组、在另一个频道）收到了组内喊话');
  ok(shout.delta.C < 1500, 'C（无组、同频道）没有收到组内喊话');
  ok(shout.seen.B.includes('权限组 /'), 'B（组内）的界面上看得到「喊话 → 权限组 / 组名」');
  ok(!shout.seen.C.includes('权限组 /'), 'C（不在组里）的界面上看不到谁在对哪个组喊话');
} catch (error) {
  console.log('✘ 异常：', String(error.message).split('\n')[0]);
  failed = true;
} finally {
  await browser.close();
}
console.log(failed ? '结果：有失败项' : '结果：全部通过');
process.exit(failed ? 1 : 0);
