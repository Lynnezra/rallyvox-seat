// 真浏览器：频道移动（ROOM_LEVELS=3）的界面验证。用站长账号从右键菜单 / 「新建频道」建出
//   「顶级 A → 二级 A1 → 三级 A2」以及另一个顶级 B、一个隐藏顶级「密室」。
// 覆盖（对应 FRONT 任务书）：
//   ① 站长把二级 A1（连同它的下级 A2）拖到顶级 B 下 → /api/state 里 A1.parent 变成 B，A2 仍跟着 A1；
//   ② 再把 A1 拖到「移到顶层」落点 → A1 回到顶级；
//   ③ 把顶级 A 拖进它自己的三级下级 A2 → 被拒：不高亮、parent 不变；
//   ④ 把可见频道拖进隐藏频道 → 隐藏状态变化，先弹确认框（page.on('dialog')），接受后才移动；
//   ⑤ 频道设置里的「移动到…」下拉 + 「移动」按钮能把 A 移到 B 下；
//   ⑥ 普通会员（plainuser）的频道行没有 draggable，也看不到「移动到…」行 / 频道设置菜单。
// 用法：RV_USER=… RV_PASS=… [RV_MEMBER_USER=… RV_MEMBER_PASS=…] node room-move.mjs <站点 URL> [截图目录]
// 沙箱没有浏览器：本文件只做了 node --input-type=module --check，真实交互没验证，由宿主跑。
import { launch, newPage, sleep } from './lib.mjs';
import { join } from 'node:path';

const [base, outDir = '.'] = process.argv.slice(2);
const { RV_USER, RV_PASS, RV_MEMBER_USER = 'plainuser', RV_MEMBER_PASS = 'Trial-Pass-2026!' } = process.env;
if (!base || !RV_USER || !RV_PASS) {
  console.error('用法：RV_USER=… RV_PASS=… [RV_MEMBER_USER=… RV_MEMBER_PASS=…] node room-move.mjs <站点 URL> [截图目录]');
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
// 通过页面内 fetch 调 POST 接口（结果经 SSE 推送回来，界面随后刷新）；只用于准备「隐藏频道」这类前置数据
const post = (page, path, body) => page.evaluate(async ([p, b]) => {
  const response = await fetch(p, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  return { status: response.status, body: await response.json() };
}, [path, body]);
const parentOf = (snap, id) => snap.rooms.find(room => room.id === id)?.parent ?? null;
const waitParent = (page, id, expected) => page.waitForFunction(([roomId, want]) =>
  fetch('/api/state', { credentials: 'same-origin' }).then(response => response.json())
    .then(snap => ((snap.rooms.find(room => room.id === roomId)?.parent ?? null) === want)), [id, expected], { timeout: 10000 });

const origin = new URL(base).origin;
const browser = await launch();
let pageErrors = 0;
try {
  const { page } = await newPage(browser, origin);
  page.on('pageerror', () => { pageErrors += 1; });
  const closeMenu = () => page.locator('#context-menu').evaluate(el => { el.hidden = true; });
  await login(page, RV_USER, RV_PASS);
  const st = await state(page);
  check(Number(st.roomLevels) === 3, `实例是 ROOM_LEVELS=3（${st.roomLevels}）`);

  // 建频道：顶级用「新建频道」，下级用右键「添加子频道」
  async function createTop(name) {
    await page.locator('#channel-add').click();
    await page.locator('#channel-dialog[open]').waitFor({ timeout: 5000 });
    await page.locator('#channel-form input[name=name]').fill(name);
    await page.locator('#channel-form button[type=submit]').click();
    await page.locator('#channel-dialog[open]').waitFor({ state: 'hidden', timeout: 5000 });
    await page.locator('#channels .room-link .name', { hasText: name }).first().waitFor({ timeout: 5000 });
    const snap = await state(page);
    return snap.rooms.find(room => room.name === name && !room.parent);
  }
  async function createChild(parent, name) {
    await page.locator(`.room-link[data-room="${parent.id}"]`).click({ button: 'right' });
    await page.locator('#context-menu:not([hidden])').waitFor({ timeout: 5000 });
    await page.locator('#context-menu button[data-menu="room-add"]').click();
    await page.locator('#channel-dialog[open]').waitFor({ timeout: 5000 });
    await page.locator('#channel-form input[name=name]').fill(name);
    await page.locator('#channel-form button[type=submit]').click();
    await page.locator('#channel-dialog[open]').waitFor({ state: 'hidden', timeout: 5000 });
    await page.locator('#channels .room-link .name', { hasText: name }).first().waitFor({ timeout: 5000 });
    const snap = await state(page);
    return snap.rooms.find(room => room.name === name && room.parent === parent.id);
  }

  const alpha = await createTop('拖拽甲');
  const beta = await createTop('拖拽乙');
  const secret = await createTop('拖拽密室');
  const gamma = await createTop('拖拽丙');
  check(Boolean(alpha && beta && secret && gamma), '四个用于拖拽的顶级频道都建出来了');
  const child = await createChild(alpha, '拖拽甲子');
  const grand = await createChild(child, '拖拽甲孙');
  check(Boolean(child && grand), '甲下面有二级甲子、三级甲孙');

  // 前置：把「密室」设成隐藏（最低身份 CA；站长自己仍看得到）
  const hidden = await post(page, '/api/room-settings', { room: secret.id, minRole: 'ca', hidden: true });
  check(hidden.status === 200, `把「密室」设成隐藏（HTTP ${hidden.status}）`);
  await sleep(400);

  // ③ 拖进自己的下级：先测真实拖拽不生效，再用一次合成 dragover 看是否高亮
  await page.locator(`.room-link[data-room="${alpha.id}"]`).dragTo(page.locator(`.room-link[data-room="${grand.id}"]`));
  await sleep(700);
  let snap = await state(page);
  check(parentOf(snap, alpha.id) === null, '把甲拖进自己的下级甲孙：不生效（甲仍是顶级）');
  const highlighted = await page.evaluate(([from, to]) => {
    const source = document.querySelector(`.room-link[data-room="${from}"]`);
    const target = document.querySelector(`.room-link[data-room="${to}"]`);
    const transfer = new DataTransfer();
    source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    const result = target.classList.contains('drop-target');
    source.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: transfer }));
    return result;
  }, [alpha.id, grand.id]);
  check(highlighted === false, '把甲拖进自己的下级甲孙：目标行不高亮');

  // ① 把二级甲子（带三级甲孙）拖到顶级乙下
  await page.locator(`.room-link[data-room="${child.id}"]`).dragTo(page.locator(`.room-link[data-room="${beta.id}"]`));
  await waitParent(page, child.id, beta.id);
  snap = await state(page);
  check(parentOf(snap, child.id) === beta.id, '甲子拖到乙下：甲子的上级变成乙');
  check(parentOf(snap, grand.id) === child.id, '甲孙仍跟着甲子（整棵子树一起移动）');

  // ② 把甲子拖到「移到顶层」落点。
  //    落点在真实拖拽开始后才出现（任务要求「拖拽期间才出现」），而 Playwright 的 dragTo 会先算目标位置；
  //    这里先用一个合成 dragstart 让落点出现，再用 dragTo 做真实的鼠标拖拽。
  await page.evaluate(roomId => {
    const source = document.querySelector(`.room-link[data-room="${roomId}"]`);
    source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }));
  }, child.id);
  await page.locator(`.room-link[data-room="${child.id}"]`).dragTo(page.locator('#room-drop-top'));
  await waitParent(page, child.id, null);
  snap = await state(page);
  check(parentOf(snap, child.id) === null, '拖到「移到顶层」落点：甲子回到顶级');
  check(parentOf(snap, grand.id) === child.id, '甲孙仍跟着甲子');

  // ④ 隐藏状态会变：把可见的丙拖进隐藏的密室，先弹原生确认框
  let dialogText = '';
  const onDialog = async dialog => { dialogText = dialog.message(); await dialog.accept(); };
  page.on('dialog', onDialog);
  await page.locator(`.room-link[data-room="${gamma.id}"]`).dragTo(page.locator(`.room-link[data-room="${secret.id}"]`));
  await waitParent(page, gamma.id, secret.id);
  page.off('dialog', onDialog);
  check(Boolean(dialogText), `隐藏状态变化时出现确认框（${dialogText.slice(0, 60)}）`);
  check(parentOf(await state(page), gamma.id) === secret.id, '确认后丙移进了密室');

  // ⑤ 设置里的「移动到…」：把甲从顶级移到乙下
  await page.locator(`.room-link[data-room="${alpha.id}"]`).click({ button: 'right' });
  await page.locator('#context-menu button[data-menu="room-settings"]').click();
  await page.locator('#room-dialog[open]').waitFor({ timeout: 5000 });
  check(await page.locator('#room-move-row').isVisible(), '站长打开频道设置：出现「移动到…」行');
  const optionValues = await page.locator('#room-move-target option').evaluateAll(options => options.map(option => option.value));
  const optionLabels = await page.locator('#room-move-target option').evaluateAll(options => options.map(option => option.textContent.trim()));
  check(optionValues.includes(''), '设置下拉里有「顶层」');
  check(optionValues.includes(beta.id), '设置下拉里乙是合法目标');
  check(!optionValues.includes(alpha.id), '设置下拉里没有频道自己');
  check(optionLabels.every(label => !label.includes(' / /')), '设置下拉选项用完整路径（无空段）');
  await page.locator('#room-move-target').selectOption(beta.id);
  await page.locator('#room-move-go').click();
  await waitParent(page, alpha.id, beta.id);
  check(parentOf(await state(page), alpha.id) === beta.id, '设置里点「移动」：甲的上级变成乙');
  await page.keyboard.press('Escape');

  // ⑥ 普通会员：频道行不可拖，「移动到…」不可见（也开不出频道设置）
  const member = await newPage(browser, origin);
  member.page.on('pageerror', () => { pageErrors += 1; });
  await login(member.page, RV_MEMBER_USER, RV_MEMBER_PASS);
  const draggableRows = await member.page.locator('.room-link[draggable="true"]').count();
  check(draggableRows === 0, `会员登录后没有可拖拽的频道行（${draggableRows} 行）`);
  check(await member.page.locator('#room-move-row').count() === 0, '会员看不到「移动到…」行');
  await member.page.locator(`.room-link[data-room="${beta.id}"]`).click({ button: 'right' });
  await member.page.locator('#context-menu:not([hidden])').waitFor({ timeout: 5000 });
  check(await member.page.locator('#context-menu button[data-menu="room-settings"]').count() === 0, '会员右键频道没有「频道设置」入口');
  await member.page.locator('#context-menu').evaluate(el => { el.hidden = true; });
  await member.context.close();

  await page.screenshot({ path: join(outDir, 'room-move.png') });
  check(pageErrors === 0, `全程无 pageerror（${pageErrors} 个）`);
} finally {
  await browser.close();
}
console.log(failed ? '结果：有失败项' : '结果：全部通过');
process.exit(failed ? 1 : 0);
