// 真浏览器：同一个频道里的两个人（B 看 A）——seat16–19「成员位置隐私」不能误伤「同频道才有的功能」，也不能因连接先后泄露位置：
//   ① 点开同频道的人的资料卡：有逐人音量条（听别人的音量）；
//   ② 有人进出你所在的频道：播进出提示音（客户端用 AudioContext 振荡器发声，这里用计数器监视）；
//   ③ 右侧成员面板：别人只显示在线 / 离线，不显示在哪个频道；A 反复进出频道的整个过程里，B 的面板也不能闪出 A 的频道名（增量不能泄露）；
//   ④ 自己的条目不被标成「隐藏位置」（自己的资料卡里仍写着自己所在的频道）。
// 用法：RV_USER_A=… RV_PASS_A=… RV_USER_B=… RV_PASS_B=… [RV_ROOM=lobby] [RV_FIRST=A|B] [RV_TOUCH=1] node same-room.mjs <站点 URL> [截图目录]
// RV_FIRST 决定谁先登录（默认 A 先）：先登录的就是「最先连上事件流的人」——位置隐私不能因登录先后而不同，两种顺序都要跑。环境变量同 voice.mjs：PLAYWRIGHT_PATH / CHROME_PATH。只对自己的试验实例用。
import { launch, newPage, sleep } from './lib.mjs';
import { join } from 'node:path';

const [base, outDir = '.'] = process.argv.slice(2);
const { RV_USER_A, RV_PASS_A, RV_USER_B, RV_PASS_B } = process.env;
const ROOM = process.env.RV_ROOM || 'lobby';
const FIRST = process.env.RV_FIRST === 'B' ? 'B' : 'A';   // 谁先登录（= 谁是「最先连上事件流的人」）
if (!base || !RV_USER_A || !RV_PASS_A || !RV_USER_B || !RV_PASS_B) {
  console.error('用法：RV_USER_A=… RV_PASS_A=… RV_USER_B=… RV_PASS_B=… [RV_ROOM=lobby] [RV_FIRST=A|B] [RV_TOUCH=1] node same-room.mjs <站点 URL> [截图目录]');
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
const state = page => page.evaluate(() => fetch('/api/state', { credentials: 'same-origin' }).then(response => response.json()));
const goRoom = (page, room) => page.evaluate(async id => (await fetch('/api/room', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ room: id }) })).status, room);
const osc = page => page.evaluate(() => window.__osc || 0);

const origin = new URL(base).origin;
const browser = await launch();
try {
  const A = await newPage(browser, origin);
  const B = await newPage(browser, origin, { touch: process.env.RV_TOUCH === '1' });
  // 监视进出提示音：客户端 playChannelSound 每响一次会 createOscillator 一次
  await B.page.addInitScript(() => {
    window.__osc = 0;
    const create = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function (...args) { window.__osc += 1; return create.apply(this, args); };
  });
  console.log(`== ${FIRST} 先登录，另一个后登录，两人都进同一个频道 ==`);
  let idA, idB;
  if (FIRST === 'A') {
    await login(A.page, RV_USER_A, RV_PASS_A); idA = (await state(A.page)).member?.id; await sleep(1200);
    await login(B.page, RV_USER_B, RV_PASS_B);
  } else {
    await login(B.page, RV_USER_B, RV_PASS_B); await sleep(1200);
    await login(A.page, RV_USER_A, RV_PASS_A); idA = (await state(A.page)).member?.id;
  }
  const stateB = await state(B.page);
  idB = stateB.member?.id;
  check(Boolean(idA && idB), '拿到 A、B 的成员 id');
  const roomName = stateB.rooms.find(room => room.id === ROOM)?.name;
  check(Boolean(roomName), `频道 ${ROOM} 存在（名字：${roomName}）`);
  await goRoom(A.page, ROOM); await goRoom(B.page, ROOM);
  let seen = null;
  for (let i = 0; i < 40 && !(seen?.room === ROOM); i += 1) { await sleep(250); seen = (await state(B.page)).members.find(member => member.id === idA); }
  check(seen?.room === ROOM, 'B 的快照里 A 在同一个频道（room 仍下发，供语音建连）');
  await sleep(800);

  console.log('== ③ 成员面板：别人只显示在线，A 反复进出期间也不能闪出频道名 ==');
  const roster = id => B.page.locator(`#members [data-member="${id}"] small`).first().innerText().catch(() => '');
  const leaks = [];
  const watcher = (async () => { for (let i = 0; i < 45; i += 1) { const text = await roster(idA); if (roomName && text.includes(roomName)) leaks.push(text); await sleep(100); } })();
  for (const room of [null, 'teams', null, ROOM, 'teams', ROOM]) { await goRoom(A.page, room); await sleep(500); }
  await watcher;
  check(leaks.length === 0, `A 进出频道的整个过程里，B 的成员面板从没显示过 A 的频道名（闪现 ${leaks.length} 次）`);
  await sleep(600);
  const rosterA = (await roster(idA)).trim();
  check(rosterA !== '' && !rosterA.includes(roomName), `稳定后 B 的成员面板里 A 显示「${rosterA}」而不是频道名`);

  const coarse = await B.page.evaluate(() => matchMedia('(pointer: coarse)').matches);
  console.log(`== ① 同频道的人：资料卡里有逐人音量条（只有触屏界面把音量条放在资料卡里；这次 B 是${coarse ? '触屏' : '桌面'}界面）==`);
  await B.page.locator(`#members [data-member="${idA}"]`).first().click();
  await B.page.locator('#profile-card:not([hidden])').waitFor({ timeout: 5000 });
  await sleep(800);
  if (coarse) {
    const volumeVisible = await B.page.locator('#profile-card .volume').first().isVisible().catch(() => false);
    check(volumeVisible, `B 点开同频道的 A 的资料卡：音量条可见（${volumeVisible ? '可见' : '被隐藏了'}）`);
  } else {
    console.log('  （桌面界面：资料卡里没有音量条，音量在成员右键菜单里——跳过；要测触屏界面设 RV_TOUCH=1）');
  }
  await B.page.screenshot({ path: join(outDir, 'same-room-profile.png') });
  await B.page.keyboard.press('Escape');

  console.log('== ② 有人进出你所在的频道：进出提示音 ==');
  const before = await osc(B.page);
  await goRoom(A.page, null);
  await sleep(2000);
  const afterLeave = await osc(B.page);
  check(afterLeave > before, `A 离开 B 所在的频道：B 播了离开提示音（振荡器 ${before} → ${afterLeave}）`);
  await goRoom(A.page, ROOM);
  await sleep(2000);
  const afterJoin = await osc(B.page);
  check(afterJoin > afterLeave, `A 进入 B 所在的频道：B 播了进入提示音（振荡器 ${afterLeave} → ${afterJoin}）`);

  console.log('== ④ 自己的条目不被标成隐藏位置 ==');
  await B.page.locator(`#members [data-member="${idB}"]`).first().click();
  await B.page.locator('#profile-card:not([hidden])').waitFor({ timeout: 5000 });
  await sleep(800);
  const meta = await B.page.locator('#profile-card .pc-meta').innerText();
  check(meta.includes(roomName), `B 点开自己的资料卡：写着自己所在的频道（「${meta.trim()}」）`);
  await B.page.screenshot({ path: join(outDir, 'same-room-self.png') });
} finally {
  await browser.close();
}
console.log(failed ? '结果：有失败项' : '结果：全部通过');
process.exit(failed ? 1 : 0);
