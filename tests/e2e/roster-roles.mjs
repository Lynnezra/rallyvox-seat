// 真浏览器：右侧成员栏「只按职位列人」+ 服务端不下发 online（ROSTER_BY_ROLE=1）。
//   开着的实例：站长登录后成员栏只出现已绑定的 member / vip / ca / ma 成员；组头按 roles 顺序；组内按名字排（在线的不提前）；
//     整个成员栏没有「在线」「离线」文字、没有 offline 行 / 头像；未绑定的站长与 plainuser 不出现；资料卡不写在线 / 离线；
//     站长快照里的成员都没有 online 键（即使另一个浏览器登录着）；临时访客链接区块没有「人在线」。
//   关着的实例：成员栏仍有「离线」分组（现状）。全程无 pageerror。
//   用法：RV_EXPECT_ON=1|0 [RV_ONLINE_USER=… RV_ONLINE_PASS=… RV_ONLINE_ID=… RV_OFFLINE_ID=…] node roster-roles.mjs <站点 URL> [截图目录]
//   环境变量同 voice.mjs：PLAYWRIGHT_PATH / CHROME_PATH。只对自己的试验实例用。
import { launch, newPage, sleep } from './lib.mjs';
import { join } from 'node:path';

const [base, outDir = '.'] = process.argv.slice(2);
const expectOn = process.env.RV_EXPECT_ON === '1';
const onlineUser = process.env.RV_ONLINE_USER || '';
const onlinePass = process.env.RV_ONLINE_PASS || '';
const onlineId = process.env.RV_ONLINE_ID || '';
const offlineId = process.env.RV_OFFLINE_ID || '';
if (!base || (expectOn && (!onlineUser || !onlinePass || !onlineId || !offlineId))) {
  console.error('用法：RV_EXPECT_ON=1|0 RV_ONLINE_USER=… RV_ONLINE_PASS=… RV_ONLINE_ID=… RV_OFFLINE_ID=… node roster-roles.mjs <站点 URL> [截图目录]');
  process.exit(2);
}
let failed = false;
const check = (ok, message) => { console.log(ok ? '  ✔' : '  ✘', message); if (!ok) failed = true; };

// 与 public/model.js 的 roles 键顺序一致；默认中文身份名（本测试不设自定义身份名）。
const roleOrder = ['owner', 'vp', 'ma', 'ca', 'ca2', 'member', 'vip', 'guest'];
const roleLabels = { owner: '频道所有者', vp: '总管理', ma: '全频道管理员', ca: '子频道管理员', ca2: '二级子频道管理员', member: '会员', vip: '嘉宾', guest: '游客' };

async function login(page, user, pass) {
  await page.goto(base, { waitUntil: 'networkidle', timeout: 45000 });
  const form = page.locator('form.auth-form:visible').first();
  await form.locator('input[name=username]').fill(user);
  await form.locator('input[name=password]').fill(pass);
  await form.locator('button[type=submit]').click();
  await page.locator('form.auth-form:visible').first().waitFor({ state: 'hidden', timeout: 20000 });
}
const state = page => page.evaluate(() => fetch('/api/state', { credentials: 'same-origin' }).then(response => response.json()));
const rosterInfo = page => page.evaluate(() => {
  const container = document.querySelector('#members');
  const groups = [];
  let current = null;
  for (const node of container.children) {
    if (node.classList.contains('role-group')) {
      current = { label: node.textContent.trim(), ids: [] };
      groups.push(current);
    } else if (current && node.classList.contains('member-row')) {
      current.ids.push(node.dataset.member);
    }
  }
  const count = document.querySelector('#member-count');
  return {
    groups,
    text: container.innerText,
    rows: [...container.querySelectorAll('.member-row')].map(node => node.dataset.member),
    offlineClasses: container.querySelectorAll('.offline').length,
    offlineRows: container.querySelectorAll('.member-row.offline').length,
    count: count?.textContent ?? '',
    countHidden: Boolean(count?.hidden),
    countTip: count?.dataset.tip ?? '',
  };
});
const waitFor = async (fn, label) => {
  for (let i = 0; i < 50; i += 1) { const value = await fn(); if (value) return value; await sleep(150); }
  console.log(`  （等待超时：${label}）`);
  return null;
};

const origin = new URL(base).origin;
const browser = await launch();
const pageErrors = [];
const watch = page => page.on('pageerror', error => pageErrors.push(String(error.message)));
try {
  const owner = await newPage(browser, origin);
  watch(owner.page);
  await login(owner.page, process.env.RV_USER || 'admin', process.env.RV_PASS || 'Admin-Trial-2026!');

  if (!expectOn) {
    console.log('== 关着 ROSTER_BY_ROLE：成员栏仍是上游的「在线 / 离线」分组 ==');
    const info = await waitFor(async () => {
      const value = await rosterInfo(owner.page);
      return value.groups.some(group => group.label.includes('离线')) ? value : null;
    }, '成员栏出现离线分组');
    const snap = await state(owner.page);
    check(!Object.hasOwn(snap, 'rosterByRole'), '/api/state 没有 rosterByRole 键');
    check(Boolean(info && info.groups.some(group => group.label.includes('离线'))), `成员栏有「离线」组头（${info?.groups.map(group => group.label).join(' / ') || '无'}）`);
    check(Boolean(info && info.offlineRows > 0), `离线成员的行仍带 offline 类（${info?.offlineRows ?? 0} 行）`);
    if (info) check(info.text.includes('在线') || info.text.includes('离线'), '成员栏仍会写在线 / 离线文字（现状）');
    await owner.page.screenshot({ path: join(outDir, 'roster-roles-off.png') });
  } else {
    console.log('== 开着的实例：第二个浏览器登录一个已绑定成员，让他在线 ==');
    const memberPage = await newPage(browser, origin);
    watch(memberPage.page);
    await login(memberPage.page, onlineUser, onlinePass);
    // 第二个浏览器登录后页面会自己建立 /events；用成员页左下状态判断连接已建立，而不是靠网页快照里的 online
    const connected = await waitFor(() => memberPage.page.evaluate(() => document.querySelector('#status')?.classList.contains('online') ?? false), '成员页 SSE 已连接');
    check(Boolean(connected), '第二个浏览器已连上事件流（成员页状态为在线）');
    const onlineSnap = await state(owner.page);
    const onlineMember = onlineSnap.members.find(item => item.id === onlineId);
    check(Boolean(onlineMember), '在线成员出现在站长快照里');
    check(Boolean(onlineMember && !Object.hasOwn(onlineMember, 'online')), '在线成员的站长快照里没有 online 键');
    check(onlineSnap.members.every(item => !Object.hasOwn(item, 'online')), '站长快照里所有成员都没有 online 键');

    console.log('== 成员栏：只列已绑定成员，按身份分组，组内按名字排 ==');
    const info = await waitFor(async () => {
      const value = await rosterInfo(owner.page);
      return value.rows.includes(offlineId) && value.rows.includes(onlineId) ? value : null;
    }, '成员栏出现两个会员');
    const snap = await state(owner.page);
    check(snap.rosterByRole === true, '站长的 /api/state 有 rosterByRole:true');
    const bound = snap.members.filter(item => item.gameIdentity);
    const unbound = snap.members.filter(item => !item.gameIdentity);
    const expected = roleOrder
      .filter(role => bound.some(item => item.role === role))
      .map(role => ({ role, ids: bound.filter(item => item.role === role).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')).map(item => item.id) }));
    const actual = info?.groups || [];
    check(actual.length === expected.length, `组头数量与有人的身份数一致（${actual.length}/${expected.length}）`);
    for (let i = 0; i < expected.length; i += 1) {
      const want = expected[i], got = actual[i];
      check(Boolean(got && got.label.startsWith(roleLabels[want.role])), `第 ${i + 1} 组是「${roleLabels[want.role]}」（${got?.label || '无'}）`);
      check(Boolean(got && JSON.stringify(got.ids) === JSON.stringify(want.ids)), `「${roleLabels[want.role]}」组内按名字排、没有按在线重排（${got?.ids.map(id => bound.find(item => item.id === id)?.name).join('、') || '无'}）`);
    }
    const shown = new Set(info?.rows || []);
    check(bound.every(item => shown.has(item.id)), `已绑定成员都在成员栏里（${bound.length} 人）`);
    check(unbound.every(item => !shown.has(item.id)), `未绑定成员都不在成员栏里（站长 / plainuser 等 ${unbound.length} 个）`);
    check(!unbound.some(item => info?.text.includes(item.name)), '成员栏文字里没有未绑定成员的名字');
    check(Boolean(info && !info.text.includes('在线') && !info.text.includes('离线')), '整个成员栏没有「在线」「离线」字样');
    check((info?.offlineClasses ?? 1) === 0, `没有 .offline 行或头像（${info?.offlineClasses ?? 0} 个）`);
    check(!info?.countHidden && info?.count === String(bound.length), `栏头人数是名单总数（${info?.count || '空'} / ${bound.length}）`);
    check(!String(info?.count).includes('/'), '栏头不再显示「在线/总数」');
    check(info?.countTip === `共 ${bound.length} 人`, `栏头提示用新文案（${info?.countTip || '空'}）`);
    const memberGroup = actual.find(group => group.label.startsWith(roleLabels.member));
    check(Boolean(memberGroup && memberGroup.ids.includes(onlineId) && memberGroup.ids.includes(offlineId)), '在线的那位与离线的会员在同一个「会员」组里');
    check(Boolean(memberGroup && memberGroup.ids.indexOf(onlineId) > memberGroup.ids.indexOf(offlineId)), '在线的人没有因为 online=true 被提前（按名字排）');
    await owner.page.screenshot({ path: join(outDir, 'roster-roles-on.png') });

    console.log('== 资料卡：不再写别人的在线 / 离线 ==');
    await owner.page.locator(`#members [data-member="${onlineId}"]`).first().click();
    await owner.page.locator('#profile-card:not([hidden])').waitFor({ timeout: 5000 });
    const meta = await owner.page.locator('#profile-card .pc-meta').innerText();
    check(!meta.includes('在线') && !meta.includes('离线'), `资料卡里没有在线 / 离线（「${meta.trim()}」）`);
    await owner.page.screenshot({ path: join(outDir, 'roster-roles-profile.png') });
    await owner.page.keyboard.press('Escape');

    console.log('== 临时访客链接：不再写「人在线」 ==');
    await owner.page.locator('#guild-open').click();
    await owner.page.locator('#guild-nav [data-section="access"]').click();
    const tempSection = owner.page.locator('#temp-section');
    await tempSection.waitFor({ state: 'visible', timeout: 5000 });
    const tempText = await tempSection.innerText();
    check(!tempText.includes('人在线'), `临时访客链接区块没有「人在线」字样（「${tempText.replace(/\s+/g, ' ').trim().slice(0, 120)}」）`);
    check(tempText.includes('已用') && tempText.includes('到期'), '临时访客摘要改用不含在线的文案');
    await owner.page.screenshot({ path: join(outDir, 'roster-roles-temp-links.png') });
  }
} finally {
  await browser.close();
}
check(pageErrors.length === 0, `全程没有 pageerror（${pageErrors.length} 个）`);
for (const error of pageErrors.slice(0, 5)) console.log('  [pageerror]', error);
console.log(failed ? '结果：有失败项' : '结果：全部通过');
process.exit(failed ? 1 : 0);
