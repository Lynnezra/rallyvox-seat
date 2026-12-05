// 真浏览器核对「身份显示名」：站长登录后，网页上的身份文案应是外部系统（SeAT）设置的名字，而不是 OW / VP / … 的默认叫法。
// 前提：已用 Bot API 设置过名字（见 ../role-names.sh；本脚本只读）。
// 用法：RV_USER=… RV_PASS=… node rolenames.mjs <站点 URL> '{"owner":"总指挥","ma":"mumble管理"}' [截图目录]
//   第二个参数是期望的「身份 id → 名字」；站长账号的身份是 owner，所以成员面板里应出现 owner 的名字，原来的「频道所有者」不应再出现。
import { launch, newPage } from './lib.mjs';
const [base, expectJson, outDir = '.'] = process.argv.slice(2);
const expected = JSON.parse(expectJson || '{}');
if (!base || !process.env.RV_USER || !process.env.RV_PASS) { console.error('用法：RV_USER=… RV_PASS=… node rolenames.mjs <站点 URL> \'{"owner":"名字"}\' [截图目录]'); process.exit(2); }
const keys = { owner: ['role.owner', 'role.owner.short'], vp: ['role.vp', 'role.vp.short'], ma: ['role.ma', 'role.ma.short'], ca: ['role.ca', 'role.ca.short'], ca2: ['role.ca2', 'role.ca2.short'], member: ['role.member'], vip: ['role.vip'], guest: ['role.guest'] };
const defaults = { owner: '频道所有者', vp: '总管理', ma: '全频道管理员', ca: '子频道管理员', ca2: '二级子频道管理员', member: '会员', vip: '嘉宾', guest: '游客' };
const browser = await launch();
const { page } = await newPage(browser, new URL(base).origin);
let failed = false;
const check = (ok, message) => { console.log(ok ? '✔' : '✘', message); if (!ok) failed = true; };
await page.goto(base, { waitUntil: 'networkidle', timeout: 45000 });
const form = page.locator('form.auth-form:visible').first();
await form.locator('input[name=username]').fill(process.env.RV_USER);
await form.locator('input[name=password]').fill(process.env.RV_PASS);
await form.locator('button[type=submit]').click();
await page.locator('form.auth-form:visible').first().waitFor({ state: 'hidden', timeout: 20000 });
await page.waitForTimeout(1500);

// 1) 字典（seat26 / D4）：自定义名不再注入公开的 /i18n.js，字典里每个身份都应还是默认名；自定义名随登录后的社区快照（guild.roleNames）下发
const dict = await page.evaluate(async () => { const m = await import('/i18n.js'); const out = {}; for (const key of Object.keys(m.zh).filter(k => k.startsWith('role.'))) out[key] = [m.t('zh-CN', key), m.t('en', key)]; return out; });
for (const role of Object.keys(keys)) check(dict[keys[role][0]]?.[0] === defaults[role], `字典里 ${role} 仍是默认「${defaults[role]}」（自定义名不进公开的 /i18n.js）`);
const snap = await page.evaluate(async () => (await fetch('/api/state', { credentials: 'same-origin' })).json());
for (const [role, name] of Object.entries(expected)) check(snap.guild?.roleNames?.[role] === name, `快照 guild.roleNames.${role} = 「${name}」`);

// 2) 真实界面：成员面板按身份分组，站长在 owner 组下
const panel = await page.evaluate(() => document.body.innerText);
if (expected.owner) {
  check(panel.includes(expected.owner), `界面里出现「${expected.owner}」（站长所在的身份分组标题）`);
  check(!panel.includes(defaults.owner), `界面里不再出现默认的「${defaults.owner}」`);
}
await page.screenshot({ path: `${outDir}/rolenames-ui.png` });
// 3) 身份权限说明里的各个身份名（点开「身份权限说明」）
const help = page.getByText('身份权限说明').first();
if (await help.count()) { await help.click().catch(() => {}); await page.waitForTimeout(500); const text = await page.evaluate(() => document.body.innerText); for (const [role, name] of Object.entries(expected)) check(text.includes(name), `「身份权限说明」里含「${name}」`); await page.screenshot({ path: `${outDir}/rolenames-help.png` }); }
await browser.close();
console.log(failed ? '结果：有失败项' : '结果：全部通过');
process.exit(failed ? 1 : 0);
