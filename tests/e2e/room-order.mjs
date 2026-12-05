// 真浏览器：频道同级排序（ROOM_LEVELS=3）的界面验证。站长先建「排序甲 / 排序乙 / 排序丙」，
// 再在排序甲下建「排序甲子」（默认展开，用来验证有可见子频道的行没有下区）。
// 覆盖（对应 FRONT2 任务书）：
//   ① 把排序丙拖到排序甲上沿 → 插到它前面；再拖到排序乙下沿 → 排到最后，看树里的 DOM 顺序；
//   ② 第二个已登录浏览器（普通会员 plainuser，不刷新）实时看到同一顺序变化；
//   ③ 展开且有可见子频道的行不提供下区（拖到它的下半部仍按「变成子频道」处理，不高亮 drop-after）；
//   ④ 频道设置里的 ▲ / ▼：只在还有上一个 / 下一个时可点，连点后按钮状态跟着服务端快照刷新，对话框不关闭；
//   ⑤ 刷新后顺序保持（order 字段随快照下发）。
// 用法：RV_USER=… RV_PASS=… [RV_MEMBER_USER=… RV_MEMBER_PASS=…] node room-order.mjs <站点 URL> [截图目录]
// 沙箱没有浏览器：本文件只做 node --input-type=module --check，真实交互没验证，由宿主跑。
import { launch, newPage } from './lib.mjs';
import { join } from 'node:path';

const [base, outDir = '.'] = process.argv.slice(2);
const { RV_USER, RV_PASS, RV_MEMBER_USER = 'plainuser', RV_MEMBER_PASS = 'Trial-Pass-2026!' } = process.env;
if (!base || !RV_USER || !RV_PASS) {
  console.error('用法：RV_USER=… RV_PASS=… [RV_MEMBER_USER=… RV_MEMBER_PASS=…] node room-order.mjs <站点 URL> [截图目录]');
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
// 顶层频道在树里的 DOM 顺序（每行一个 .branch，频道行是它的第一个子节点）
const topOrder = page => page.evaluate(() => [...document.querySelectorAll('#channels > .branch > .room-link')].map(node => node.dataset.room));
const relativeTop = async (page, ids) => (await topOrder(page)).filter(id => ids.includes(id));
const waitRelative = (page, ids, expected) => page.waitForFunction(([wanted, list]) => {
  const seen = [...document.querySelectorAll('#channels > .branch > .room-link')].map(node => node.dataset.room).filter(id => wanted.includes(id));
  return JSON.stringify(seen) === JSON.stringify(list);
}, [ids, expected], { timeout: 10000 });

const origin = new URL(base).origin;
const browser = await launch();
let pageErrors = 0;
try {
  const { page } = await newPage(browser, origin);
  page.on('pageerror', () => { pageErrors += 1; });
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
    await page.locator(`.room-link[data-room="${parent.id}"]`).first().click({ button: 'right' });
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

  const alpha = await createTop('排序甲');
  const beta = await createTop('排序乙');
  const gamma = await createTop('排序丙');
  const child = alpha && await createChild(alpha, '排序甲子');
  check(Boolean(alpha && beta && gamma && child), '排序甲 / 乙 / 丙与甲子都建出来了');
  const ours = [alpha.id, beta.id, gamma.id];
  const initial = [alpha.id, beta.id, gamma.id];
  await waitRelative(page, ours, initial);
  check(JSON.stringify(await relativeTop(page, ours)) === JSON.stringify(initial), '没排过序时按创建顺序（num）显示');
  check(await page.locator(`.room-link[data-room="${child.id}"]`).isVisible(), '排序甲默认展开，甲子可见（用于验证下区）');

  // 第二个已登录浏览器：普通会员，先看到同样的顺序
  const member = await newPage(browser, origin);
  member.page.on('pageerror', () => { pageErrors += 1; });
  await login(member.page, RV_MEMBER_USER, RV_MEMBER_PASS);
  await member.page.locator('#channels .room-link').first().waitFor({ timeout: 10000 });
  await waitRelative(member.page, ours, initial);
  check(JSON.stringify(await relativeTop(member.page, ours)) === JSON.stringify(initial), '会员第二个浏览器登录后看到相同顺序');

  // ① 拖到上沿 / 下沿。Playwright 的 targetPosition 按目标元素计算，y=2 落在上 25%，y=height-3 落在下 25%
  async function dragRoom(roomId, targetId, edge) {
    const source = page.locator(`.room-link[data-room="${roomId}"]`).first();
    const target = page.locator(`.room-link[data-room="${targetId}"]`).first();
    const box = await target.boundingBox();
    const y = edge === 'top' ? 2 : Math.max(2, Math.floor(box.height) - 3);
    await source.dragTo(target, { targetPosition: { x: 12, y } });
  }
  await dragRoom(gamma.id, alpha.id, 'top');
  await waitRelative(page, ours, [gamma.id, alpha.id, beta.id]);
  check(JSON.stringify(await relativeTop(page, ours)) === JSON.stringify([gamma.id, alpha.id, beta.id]), '拖到排序甲上沿：排序丙插到甲前面');
  await waitRelative(member.page, ours, [gamma.id, alpha.id, beta.id]);
  check(JSON.stringify(await relativeTop(member.page, ours)) === JSON.stringify([gamma.id, alpha.id, beta.id]), '会员不刷新实时看到顺序变化（上沿）');

  await dragRoom(gamma.id, beta.id, 'bottom');
  await waitRelative(page, ours, initial);
  check(JSON.stringify(await relativeTop(page, ours)) === JSON.stringify(initial), '拖到排序乙下沿：排序丙排到最后');
  await waitRelative(member.page, ours, initial);
  check(JSON.stringify(await relativeTop(member.page, ours)) === JSON.stringify(initial), '会员不刷新实时看到顺序变化（下沿）');

  // ③ 展开且有可见子频道的行：下半部不提供下区，仍按「变成子频道」处理
  const zone = await page.evaluate(([from, to]) => {
    const source = document.querySelector(`.room-link[data-room="${from}"]`);
    const target = document.querySelector(`.room-link[data-room="${to}"]`);
    const transfer = new DataTransfer();
    source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    const rect = target.getBoundingClientRect();
    target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: rect.left + 20, clientY: rect.bottom - 2 }));
    const result = { after: target.classList.contains('drop-after'), child: target.classList.contains('drop-target') };
    source.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: transfer }));
    return result;
  }, [gamma.id, alpha.id]);
  check(zone.after === false, '展开且有可见子频道的行：下半部没有 drop-after 下区');
  check(zone.child === true, '同一位置按「变成子频道」高亮（drop-target）');

  // ④ 设置里的 ▲ / ▼：打开排序丙的设置，从最后一位开始连点
  await page.locator(`.room-link[data-room="${gamma.id}"]`).first().click({ button: 'right' });
  await page.locator('#context-menu:not([hidden])').waitFor({ timeout: 5000 });
  await page.locator('#context-menu button[data-menu="room-settings"]').click();
  await page.locator('#room-dialog[open]').waitFor({ timeout: 5000 });
  check(await page.locator('#room-move-row').isVisible(), '站长打开频道设置：出现「移动到…」行');
  check(!(await page.locator('#room-move-up').isDisabled()), '最后一位时 ▲ 可点');
  check(await page.locator('#room-move-down').isDisabled(), '最后一位时 ▼ 不可点');

  await page.locator('#room-move-up').click();
  await waitRelative(page, ours, [alpha.id, gamma.id, beta.id]);
  check(JSON.stringify(await relativeTop(page, ours)) === JSON.stringify([alpha.id, gamma.id, beta.id]), '点 ▲：排序丙上移一位');
  check(await page.locator('#room-dialog[open]').count() === 1, '点 ▲ 后对话框不关闭（可以连点）');
  check(!(await page.locator('#room-move-down').isDisabled()), '服务端快照后 ▼ 的可点状态已刷新');

  await page.locator('#room-move-up').click();
  await waitRelative(page, ours, [gamma.id, alpha.id, beta.id]);
  check(JSON.stringify(await relativeTop(page, ours)) === JSON.stringify([gamma.id, alpha.id, beta.id]), '再点 ▲：排序丙到第一位');
  // 顶层还有别的频道（接待大厅等）排在这三个前面时，▲ 仍然可点——所以按「整个顶层是否排第一」核对，不只看三个测试频道
  const topNow = await topOrder(page);
  check((await page.locator('#room-move-up').isDisabled()) === (topNow[0] === gamma.id), '▲ 的可点状态与「是否排在整个顶层第一位」一致');

  await page.locator('#room-move-down').click();
  await waitRelative(page, ours, [alpha.id, gamma.id, beta.id]);
  check(JSON.stringify(await relativeTop(page, ours)) === JSON.stringify([alpha.id, gamma.id, beta.id]), '点 ▼：排序丙下移一位');
  await page.locator('#room-move-down').click();
  await waitRelative(page, ours, initial);
  check(JSON.stringify(await relativeTop(page, ours)) === JSON.stringify(initial), '再点 ▼：排序丙排到最后');
  check(await page.locator('#room-move-down').isDisabled(), '到最后一位后 ▼ 不可点');
  await page.keyboard.press('Escape');

  // ⑤ 再拖一次产生不同的顺序，然后两个浏览器都刷新，顺序应保持（order 字段持久化）
  await dragRoom(gamma.id, alpha.id, 'top');
  await waitRelative(page, ours, [gamma.id, alpha.id, beta.id]);
  await waitRelative(member.page, ours, [gamma.id, alpha.id, beta.id]);
  const finalOrder = [gamma.id, alpha.id, beta.id];
  await member.page.reload({ waitUntil: 'networkidle', timeout: 45000 });
  await member.page.locator('#channels .room-link').first().waitFor({ timeout: 10000 });
  await waitRelative(member.page, ours, finalOrder);
  check(JSON.stringify(await relativeTop(member.page, ours)) === JSON.stringify(finalOrder), '会员刷新后顺序保持');
  await page.reload({ waitUntil: 'networkidle', timeout: 45000 });
  await page.locator('#channels .room-link').first().waitFor({ timeout: 10000 });
  await waitRelative(page, ours, finalOrder);
  check(JSON.stringify(await relativeTop(page, ours)) === JSON.stringify(finalOrder), '站长刷新后顺序保持');

  await page.screenshot({ path: join(outDir, 'room-order.png') });
  check(pageErrors === 0, `全程无 pageerror（${pageErrors} 个）`);
} finally {
  await browser.close();
}
console.log(failed ? '结果：有失败项' : '结果：全部通过');
process.exit(failed ? 1 : 0);
