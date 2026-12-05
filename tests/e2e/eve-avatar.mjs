// 真浏览器：EVE 主角色肖像当头像（EVE_AVATAR=1）。
//   ① B 登录后，成员面板里 A 与 B 自己的头像 <img> 的 src 以 /files/eve- 开头，且真的加载出来了（naturalWidth>0）；
//   ② 手工账号 C（无 EVE 身份）的头像是首字母占位（没有 <img>）；
//   ③ B 打开自己的「编辑资料」：更换头像按钮不可见、提示文字是「头像由 SeAT 同步…」；
//   ④ C 打开「编辑资料」：按钮可见（没被误伤）；全程没有页面错误（pageerror）。
// 用法：RV_MEMBER_A=… RV_MEMBER_B=… RV_MEMBER_C=… RV_USER_B=… RV_PASS_B=… RV_USER_C=… RV_PASS_C=… node eve-avatar.mjs <站点 URL> [截图目录]
import { launch, newPage, sleep } from './lib.mjs';
import { join } from 'node:path';

const [base, outDir = '.'] = process.argv.slice(2);
const { RV_USER_B, RV_PASS_B, RV_USER_C, RV_PASS_C, RV_MEMBER_A, RV_MEMBER_B, RV_MEMBER_C } = process.env;
if (!base || !RV_USER_B || !RV_PASS_B || !RV_USER_C || !RV_PASS_C || !RV_MEMBER_A || !RV_MEMBER_B || !RV_MEMBER_C) {
  console.error('用法：RV_MEMBER_A/B/C=… RV_USER_B=… RV_PASS_B=… RV_USER_C=… RV_PASS_C=… node eve-avatar.mjs <站点 URL> [截图目录]');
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
  await page.locator('form.auth-form:visible').first().waitFor({ state: 'hidden', timeout: 20000 });   // 登录表单消失才算登录完（别在 form 里再套一层 locator：它永远匹配不到，hidden 会立刻成立）
}

const origin = new URL(base).origin;
const browser = await launch();
try {
  const B = await newPage(browser, origin);
  const C = await newPage(browser, origin);
  const pageErrors = [];
  B.page.on('pageerror', error => pageErrors.push(String(error.message)));
  C.page.on('pageerror', error => pageErrors.push(String(error.message)));

  await login(B.page, RV_USER_B, RV_PASS_B);
  await sleep(1500);

  console.log('== 成员面板：A、B 的头像是 EVE 主角色肖像，C 是首字母占位 ==');
  const imgState = id => B.page.evaluate(async mid => {
    const el = document.querySelector(`#members [data-member="${mid}"] .avatar img`);
    if (!el) return { img: false, src: '', width: 0 };
    el.scrollIntoView({ block: 'center' });
    return { img: true, src: el.getAttribute('src') || '', width: el.naturalWidth };
  }, id);
  const waitImg = async id => {
    for (let i = 0; i < 40; i += 1) {
      const s = await imgState(id);
      if (s.img && s.width > 0) return s;
      await sleep(100);
    }
    return imgState(id);
  };
  const aImg = await waitImg(RV_MEMBER_A);
  check(aImg.img && aImg.src.startsWith('/files/eve-'), `A 的头像 <img> src 以 /files/eve- 开头（${aImg.src}）`);
  check(aImg.width > 0, `A 的头像真的加载出来了（naturalWidth=${aImg.width}）`);
  const bImg = await waitImg(RV_MEMBER_B);
  check(bImg.img && bImg.src.startsWith('/files/eve-'), `B 自己的头像 <img> src 以 /files/eve- 开头（${bImg.src}）`);
  check(bImg.width > 0, `B 自己的头像真的加载出来了（naturalWidth=${bImg.width}）`);
  const cHasImg = await B.page.evaluate(mid => {
    const el = document.querySelector(`#members [data-member="${mid}"] .avatar`);
    return Boolean(el && el.querySelector('img'));
  }, RV_MEMBER_C);
  check(!cHasImg, '手工账号 C 的头像是首字母占位（没有 <img>）');

  console.log('== B 打开自己的「编辑资料」：更换头像按钮不可见、提示是 SeAT 同步 ==');
  await B.page.locator(`#members [data-member="${RV_MEMBER_B}"]`).first().click();
  await B.page.locator('#profile-card:not([hidden])').waitFor({ timeout: 5000 });
  await B.page.locator('#profile-card [data-pc="edit"]').click();
  await B.page.locator('#profile-dialog[open]').waitFor({ timeout: 5000 });
  await sleep(500);
  const btnVisible = await B.page.locator('#profile-dialog .avatar-edit label.button').isVisible().catch(() => false);
  check(!btnVisible, 'B 的「更换头像」按钮不可见');
  const hintB = await B.page.locator('#profile-dialog .avatar-edit small').innerText().catch(() => '');
  check(hintB.includes('头像由 SeAT 同步'), `B 的提示文字是「头像由 SeAT 同步…」（「${hintB.trim()}」）`);
  await B.page.screenshot({ path: join(outDir, 'eve-avatar-b-edit.png') });
  await B.page.evaluate(() => { const dialog = document.querySelector('#profile-dialog'); if (dialog?.open) dialog.close(); });
  await B.page.keyboard.press('Escape');

  console.log('== C（手工账号）打开「编辑资料」：按钮可见（没被误伤）==');
  await login(C.page, RV_USER_C, RV_PASS_C);
  await sleep(1200);
  await C.page.locator(`#members [data-member="${RV_MEMBER_C}"]`).first().click();
  await C.page.locator('#profile-card:not([hidden])').waitFor({ timeout: 5000 });
  await C.page.locator('#profile-card [data-pc="edit"]').click();
  await C.page.locator('#profile-dialog[open]').waitFor({ timeout: 5000 });
  await sleep(500);
  const cBtnVisible = await C.page.locator('#profile-dialog .avatar-edit label.button').isVisible().catch(() => false);
  check(cBtnVisible, 'C 的「更换头像」按钮可见（没被误伤）');
  await C.page.screenshot({ path: join(outDir, 'eve-avatar-c-edit.png') });

  check(pageErrors.length === 0, `全程没有页面错误（${pageErrors.length} 个）`);
  for (const error of pageErrors.slice(0, 5)) console.log('  [pageerror]', error);
} finally {
  await browser.close();
}
console.log(failed ? '结果：有失败项' : '结果：全部通过');
process.exit(failed ? 1 : 0);
