// 真浏览器：三级频道（ROOM_LEVELS=3）的界面验证。用 Bot API 不需要，直接站长登录，经右键菜单建出「顶级 → 军团 → 会议室」三级链：
//   ① 右键顶级「添加子频道」→ 建军团；右键军团「添加子频道」→ 建会议室；右键会议室没有「添加子频道」；
//   ② 三级行的缩进（padding-left）比二级大 16px（--depth 每层 16px）；
//   ③ 「新建频道」对话框的「上级」下拉里没有三级频道；
//   ④ 喊话目标菜单里有「含子频道」（branch:）项；
//   ⑤ 两个不同军团下各建同名「会议室」都成功；
//   ⑥ 全程无 pageerror。ROOM_LEVELS=2 的实例只验证：二级频道右键菜单没有「添加子频道」。
// 用法：RV_USER=… RV_PASS=… [RV_LEVELS=3] node room-levels.mjs <站点 URL> [截图目录]
import { launch, newPage, sleep } from './lib.mjs';
import { join } from 'node:path';

const [base, outDir = '.'] = process.argv.slice(2);
const { RV_USER, RV_PASS } = process.env;
const LEVELS = process.env.RV_LEVELS === '2' ? 2 : 3;
if (!base || !RV_USER || !RV_PASS) {
  console.error('用法：RV_USER=… RV_PASS=… [RV_LEVELS=3] node room-levels.mjs <站点 URL> [截图目录]');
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
// 通过页面内 fetch 调 POST 接口（结果经 SSE 推送回来，界面随后刷新）
const post = (page, path, body) => page.evaluate(async ([p, b]) => {
  const response = await fetch(p, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  return { status: response.status, body: await response.json() };
}, [path, body]);

const origin = new URL(base).origin;
const browser = await launch();
try {
  const { page } = await newPage(browser, origin);
  let pageErrors = 0;
  page.on('pageerror', () => { pageErrors += 1; });
  const closeMenu = () => page.locator('#context-menu').evaluate(el => { el.hidden = true; });
  await login(page, RV_USER, RV_PASS);
  const st = await state(page);
  const top = st.rooms.find(room => !room.parent && room.id === st.guild?.reception) || st.rooms.find(room => !room.parent);
  check(Boolean(top), `找到顶级频道（${top?.name}）`);

  // 右键顶级 → 添加子频道（建军团A）
  await page.locator(`.room-link[data-room="${top.id}"]`).click({ button: 'right' });
  await page.locator('#context-menu:not([hidden])').waitFor({ timeout: 5000 });
  const topHasAdd = await page.locator('#context-menu button[data-menu="room-add"]').count() > 0;
  check(topHasAdd, '右键顶级：有「添加子频道」');
  await closeMenu();

  // 建两个军团，各建一个同名「会议室」
  const makeLegion = async name => {
    await page.locator(`.room-link[data-room="${top.id}"]`).click({ button: 'right' });
    await page.locator('#context-menu button[data-menu="room-add"]').click();
    await page.locator('#channel-dialog[open]').waitFor({ timeout: 5000 });
    await page.locator('#channel-form input[name=name]').fill(name);
    await page.locator('#channel-form button[type=submit]').click();
    // 关着的 <dialog> 不可见:要等「隐藏」状态(waitFor 默认等可见,会永远超时)
    await page.locator('#channel-dialog[open]').waitFor({ state: 'hidden', timeout: 5000 });
    await page.locator(`#channels .room-link .name`, { hasText: name }).first().waitFor({ timeout: 5000 });
    const snap = await state(page);
    return snap.rooms.find(room => room.name === name && room.parent === top.id);
  };
  const legionA = await makeLegion('军团A');
  const legionB = await makeLegion('军团B');
  check(Boolean(legionA && legionB), '两个军团都建出来了');
  await sleep(400);

  if (LEVELS === 3) {
    // 右键军团A → 添加子频道（建会议室）
    await page.locator(`.room-link[data-room="${legionA.id}"]`).click({ button: 'right' });
    await page.locator('#context-menu:not([hidden])').waitFor({ timeout: 5000 });
    const l2HasAdd = await page.locator('#context-menu button[data-menu="room-add"]').count() > 0;
    check(l2HasAdd, '右键二级（军团）：有「添加子频道」');
    await closeMenu();

    const makeMeeting = async (legion) => {
      await page.locator(`.room-link[data-room="${legion.id}"]`).click({ button: 'right' });
      await page.locator('#context-menu button[data-menu="room-add"]').click();
      await page.locator('#channel-dialog[open]').waitFor({ timeout: 5000 });
      await page.locator('#channel-form input[name=name]').fill('会议室');
      await page.locator('#channel-form button[type=submit]').click();
      await page.locator('#channel-dialog[open]').waitFor({ state: 'hidden', timeout: 5000 });
      const snap = await state(page);
      return snap.rooms.find(room => room.name === '会议室' && room.parent === legion.id);
    };
    const meetingA = await makeMeeting(legionA);
    const meetingB = await makeMeeting(legionB);
    check(Boolean(meetingA && meetingB) && meetingA.id !== meetingB.id, '两个不同军团下各建同名「会议室」都成功');
    await sleep(400);

    // 右键会议室（三级）→ 没有「添加子频道」
    await page.locator(`.room-link[data-room="${meetingA.id}"]`).click({ button: 'right' });
    await page.locator('#context-menu:not([hidden])').waitFor({ timeout: 5000 });
    const l3HasAdd = await page.locator('#context-menu button[data-menu="room-add"]').count() > 0;
    check(!l3HasAdd, '右键三级（会议室）：没有「添加子频道」');
    await closeMenu();

    // 缩进：三级行的 padding-left 比二级大 16px
    const padLeft = sel => page.locator(sel).evaluate(el => getComputedStyle(el).paddingLeft);
    const padL2 = parseFloat(await padLeft(`.room-link[data-room="${legionA.id}"]`));
    const padL3 = parseFloat(await padLeft(`.room-link[data-room="${meetingA.id}"]`));
    check(Math.round(padL3 - padL2) === 16, `三级缩进比二级大 16px（${padL2} → ${padL3}）`);

    // 「新建频道」对话框的「上级」下拉里没有三级频道
    await page.locator('#channel-add').click();
    await page.locator('#channel-dialog[open]').waitFor({ timeout: 5000 });
    const parentValues = await page.locator('#channel-form select[name=parent] option').evaluateAll(options => options.map(option => option.value));
    check(!parentValues.includes(meetingA.id), '「新建频道」上级下拉里没有三级频道');
    await page.keyboard.press('Escape');

    // 喊话目标菜单里有「含子频道」（branch:）
    await post(page, '/api/room', { room: top.id });
    await page.locator('#voice-card:not([hidden])').waitFor({ timeout: 5000 });
    await page.locator('#voice-card [data-action="target"]').click();
    await page.locator('#context-menu:not([hidden])').waitFor({ timeout: 5000 });
    const branchItems = await page.locator('#context-menu button[data-menu^="pick-target-branch:"]').count();
    check(branchItems > 0, `喊话目标菜单里有「含子频道」项（${branchItems} 项）`);
    await closeMenu();
    await page.screenshot({ path: join(outDir, 'room-levels.png') });
  } else {
    // ROOM_LEVELS=2：二级频道右键没有「添加子频道」
    await page.locator(`.room-link[data-room="${legionA.id}"]`).click({ button: 'right' });
    await page.locator('#context-menu:not([hidden])').waitFor({ timeout: 5000 });
    const l2HasAdd = await page.locator('#context-menu button[data-menu="room-add"]').count() > 0;
    check(!l2HasAdd, '两级模式：右键二级（军团）没有「添加子频道」');
  }

  await sleep(300);
  check(pageErrors === 0, `全程无 pageerror（${pageErrors} 个）`);
} finally {
  await browser.close();
}
console.log(failed ? '结果：有失败项' : '结果：全部通过');
process.exit(failed ? 1 : 0);
