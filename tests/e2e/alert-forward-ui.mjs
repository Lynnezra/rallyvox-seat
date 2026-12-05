// 真浏览器：作战通知「外推」改由 SeAT 转发（ALERT_FORWARD=1）的勾选框可见性与「发布 → 拉取」闭环。
//   站长登录 → 打开「作战通知」→「发布」表单 → 核对「外推」勾选框：
//     RV_ALERT_FORWARD=1（无任何 webhook）：可见；勾上并发布后 GET /api/v1/alerts 里出现它；
//     RV_ALERT_FORWARD=0（无任何 webhook）：不可见。
//   全程无 pageerror。用法：RV_ALERT_FORWARD=1|0 RV_BOT_TOKEN=<bot 令牌> [RV_USER=admin] [RV_PASS=Admin-Trial-2026!] node alert-forward-ui.mjs <站点 URL> [截图目录]
//   环境变量同 voice.mjs：PLAYWRIGHT_PATH / CHROME_PATH。只对自己的试验实例用。
import { launch, newPage } from './lib.mjs';
import { join } from 'node:path';

const [base, outDir = '.'] = process.argv.slice(2);
const expectVisible = process.env.RV_ALERT_FORWARD === '1';
const token = process.env.RV_BOT_TOKEN || '';
const RV_USER = process.env.RV_USER || 'admin';
const RV_PASS = process.env.RV_PASS || 'Admin-Trial-2026!';
if (!base) { console.error('用法：RV_ALERT_FORWARD=1|0 RV_BOT_TOKEN=… node alert-forward-ui.mjs <站点 URL> [截图目录]'); process.exit(2); }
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

  // 站长（能发作战通知）登录后，顶栏的「作战通知」入口应可见
  const openBtn = page.locator('#alerts-open');
  await openBtn.waitFor({ state: 'visible', timeout: 20000 });
  await openBtn.click();
  await page.locator('#alerts-dialog').waitFor({ state: 'visible', timeout: 5000 });
  await page.locator('#alert-new').waitFor({ state: 'visible', timeout: 5000 });
  await page.locator('#alert-new').click();
  const form = page.locator('#alert-form');
  await form.waitFor({ state: 'visible', timeout: 5000 });

  const ext = page.locator('#alert-external');
  const extVisible = await ext.isVisible().catch(() => false);
  check(extVisible === expectVisible, expectVisible ? '「外推」勾选框可见（无 webhook、开了转发）' : '「外推」勾选框不可见（无 webhook、没开转发）');

  if (expectVisible) {
    const title = `UI外推${Date.now() % 1000000}`;
    await form.locator('input[name=title]').fill(title);
    await ext.locator('input[name=external]').check();
    await form.locator('button[type=submit]').click();
    await form.waitFor({ state: 'hidden', timeout: 10000 });
    const res = await fetch(`${base}/api/v1/alerts?since=0`, { headers: { Authorization: `Bearer ${token}` } });
    const got = await res.json();
    check(got.enabled === true, 'GET /api/v1/alerts enabled=true');
    const found = (got.alerts || []).some(item => item.title === title);
    check(found, `勾上并发布后，GET /api/v1/alerts 里出现它（${title}）`);
    await page.screenshot({ path: join(outDir, 'alert-forward-ui-on.png') });
  } else {
    await page.screenshot({ path: join(outDir, 'alert-forward-ui-off.png') });
  }
  check(pageErrors === 0, `全程无 pageerror（${pageErrors} 次）`);
} finally {
  await browser.close();
}
console.log(failed ? '结果：有失败项' : '结果：全部通过');
process.exit(failed ? 1 : 0);
