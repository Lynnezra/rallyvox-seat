// 真浏览器核对「个人设置 → 账号与安全」表单各输入项的显隐（seat13：EXTERNAL_PASSWORD_ONLY 不能改变不受管账号的任何显示）：
//   登录一个账号 → 点底部状态栏的齿轮 →「账号与安全」→ 读出各输入项 / 保存按钮 / 说明文字的可见性，与期望逐项比对。
// 用法：RV_USER=… RV_PASS=… EXPECT_MANAGED=0|1 EXPECT_VERIFY=0|1 node account-form.mjs <站点 URL> [截图目录] [标签]
//   EXPECT_MANAGED：这个账号是否应被判为「受外部系统管理」（实例开了 EXTERNAL_PASSWORD_ONLY 且账号有外部身份且不是站长）
//   EXPECT_VERIFY ：实例是否开启了邮箱验证（站长在「全服策略」勾选并配好 SMTP）
// 期望规则：受管 → 所有输入项与保存按钮隐藏、说明改成「由 SeAT 管理」；不受管 → 完全沿用上游逻辑（旧密码栏看有没有密码、补绑邮箱区块看邮箱验证是否开启）。
// 环境变量同 voice.mjs：PLAYWRIGHT_PATH / CHROME_PATH。只对自己的试验实例用。
import { launch, newPage, sleep } from './lib.mjs';
import { join } from 'node:path';

const [base, outDir = '.', tag = 'account'] = process.argv.slice(2);
const { RV_USER, RV_PASS } = process.env;
const managed = process.env.EXPECT_MANAGED === '1';
const verify = process.env.EXPECT_VERIFY === '1';
if (!base || !RV_USER || !RV_PASS) { console.error('用法：RV_USER=… RV_PASS=… EXPECT_MANAGED=0|1 EXPECT_VERIFY=0|1 node account-form.mjs <站点 URL> [截图目录] [标签]'); process.exit(2); }
let failed = false;
const check = (ok, message) => { console.log(ok ? '  ✔' : '  ✘', message); if (!ok) failed = true; };

const browser = await launch();
try {
  const { page } = await newPage(browser, new URL(base).origin);
  await page.goto(base, { waitUntil: 'networkidle', timeout: 45000 });
  const form = page.locator('form.auth-form:visible').first();
  await form.locator('input[name=username]').fill(RV_USER);
  await form.locator('input[name=password]').fill(RV_PASS);
  await form.locator('button[type=submit]').click();
  await page.locator('form.auth-form:visible').first().waitFor({ state: 'hidden', timeout: 20000 });
  await page.locator('button[data-action="settings"]').first().click();
  await page.locator('#settings-nav button[data-section="account"]').click();
  await page.locator('#account-form').waitFor({ state: 'visible', timeout: 10000 });
  await sleep(600);
  const read = () => page.evaluate(() => {
    const vis = el => Boolean(el) && !el.hidden && el.getClientRects().length > 0;
    const f = document.querySelector('#account-form');
    const label = name => [...f.querySelectorAll('label')].find(item => (item.id || item.querySelector('input')?.name) === name);
    return { username: vis(label('username')), bindEmail: vis(label('account-bind-email')), bindCode: vis(label('account-bind-code')), oldPassword: vis(label('old-password-field')),
      password: vis(label('password')), submit: vis(f.querySelector('[type=submit]')), logout: vis(document.querySelector('#logout')), hint: document.querySelector('#account-hint')?.textContent || '' };
  });
  const expectation = { username: !managed, bindEmail: !managed && verify, bindCode: !managed && verify, oldPassword: !managed, password: !managed, submit: !managed, logout: true };
  const states = await read();
  for (const [key, want] of Object.entries(expectation)) check(states[key] === want, `${RV_USER}：${key} 应${want ? '可见' : '隐藏'}（实际${states[key] ? '可见' : '隐藏'}）`);
  check(managed ? states.hint.includes('由 SeAT 管理') : !states.hint.includes('由 SeAT 管理'), `说明文字${managed ? '应是「由 SeAT 管理」' : '不应是「由 SeAT 管理」'}：「${states.hint.trim()}」`);
  await page.screenshot({ path: join(outDir, `account-form-${tag}.png`) });
} finally {
  await browser.close();
}
console.log(failed ? '结果：有失败项' : '结果：全部通过');
process.exit(failed ? 1 : 0);
