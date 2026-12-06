// 真浏览器：作战通知「按小组（权限组）」（ALERT_GROUPS=1）。站长登录 → 打开「作战通知」→「发布」表单：
//   RV_ALERT_GROUPS=1：范围下拉有「按小组(权限组)」；选它后「选择小组(权限组)」列出本社区的组；勾甲组、发布后，通知列表里该条显示组名；
//   RV_ALERT_GROUPS=0：下拉里没有这一项。全程无 pageerror。
//   用法：RV_ALERT_GROUPS=1|0 RV_GROUP_A=甲组名 RV_GROUP_B=乙组名 [RV_USER=admin] [RV_PASS=Admin-Trial-2026!] node alert-groups-ui.mjs <站点 URL> [截图目录]
//   环境变量同 voice.mjs：PLAYWRIGHT_PATH / CHROME_PATH。只对自己的试验实例用。
import { launch, newPage } from './lib.mjs';
import { join } from 'node:path';

const [base, outDir = '.'] = process.argv.slice(2);
const expectOn = process.env.RV_ALERT_GROUPS === '1';
const groupA = process.env.RV_GROUP_A || '';
const groupB = process.env.RV_GROUP_B || '';
const RV_USER = process.env.RV_USER || 'admin';
const RV_PASS = process.env.RV_PASS || 'Admin-Trial-2026!';
if (!base) { console.error('用法：RV_ALERT_GROUPS=1|0 RV_GROUP_A=… RV_GROUP_B=… node alert-groups-ui.mjs <站点 URL> [截图目录]'); process.exit(2); }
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

const browser = await launch();
let pageErrors = 0;
try {
  const { page } = await newPage(browser, new URL(base).origin);
  page.on('pageerror', () => { pageErrors += 1; });
  await login(page, RV_USER, RV_PASS);
  await page.locator('#alerts-open').waitFor({ state: 'visible', timeout: 20000 });
  await page.locator('#alerts-open').click();
  await page.locator('#alerts-dialog').waitFor({ state: 'visible', timeout: 5000 });
  await page.locator('#alert-new').click();
  const form = page.locator('#alert-form');
  await form.waitFor({ state: 'visible', timeout: 5000 });

  const scope = form.locator('select[name=scope]');
  const options = await scope.locator('option').evaluateAll(list => list.map(option => ({ value: option.value, text: option.textContent })));
  const hasGroups = options.some(option => option.value === 'groups');
  check(hasGroups === expectOn, expectOn ? `范围下拉有「按小组」（${options.map(option => option.text).join(' / ')}）` : '范围下拉没有「按小组」（没开 ALERT_GROUPS）');

  if (expectOn) {
    await scope.selectOption('groups');
    const pick = page.locator('#alert-pick');
    await pick.waitFor({ state: 'visible', timeout: 5000 });
    const legend = (await pick.locator('legend').textContent()) || '';
    check(legend.includes('小组'), `选择区的标题是「${legend}」`);
    const labels = await pick.locator('label').allTextContents();
    check(labels.some(text => text.includes(groupA)) && labels.some(text => text.includes(groupB)), `选择区列出了这两个组（${labels.join('、')}）`);
    const title = `UI按组${Date.now() % 1000000}`;
    await form.locator('input[name=title]').fill(title);
    // 复选框被 label 里的 span 盖住（上游样式），像人一样点标签文字
    await pick.locator('label', { hasText: groupA }).click();
    check(await pick.locator('label', { hasText: groupA }).locator('input[name=pick]').isChecked(), `点标签后「${groupA}」被勾上`);
    await form.locator('button[type=submit]').click();
    await form.waitFor({ state: 'hidden', timeout: 10000 });
    const text = await page.locator('#alerts-dialog').innerText();
    check(text.includes(title), `发布成功，通知列表里有「${title}」`);
    check(text.includes(groupA), `通知卡片的范围显示组名「${groupA}」`);
    await page.screenshot({ path: join(outDir, `alert-groups-ui-${expectOn ? 'on' : 'off'}.png`) });
  } else {
    await page.screenshot({ path: join(outDir, 'alert-groups-ui-off.png') });
  }
} finally {
  await browser.close();
}
check(pageErrors === 0, `全程无 pageerror（${pageErrors} 个）`);
process.exit(failed ? 1 : 0);
