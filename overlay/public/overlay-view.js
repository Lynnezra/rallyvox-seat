// 游戏内人员展示:置顶浮窗与 OBS 叠加页共用
import { currentLanguage, t } from './i18n.js';

const blockHtml = new WeakMap();
export function setHtml(el, html) {
  if (blockHtml.get(el) === html) return false;
  el.innerHTML = html;
  blockHtml.set(el, html);
  return true;
}

const esc = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

// 昵称同时存在于主界面与 OBS 成员数据中，两处共用同一组八色头像。
export function avatarStyle(name) {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)) % 8;
  const hue = hash * 45;
  return `--avatar-bg:hsl(${hue} 45% 82%);--avatar-ink:hsl(${hue} 48% 22%)`;
}

// 默认头像的首字(主界面与叠加页共用):优先取游戏角色名;否则跳过昵称开头的军团前缀(「[缩写] 」「【军团名】」等方括号类,可连续多个),
// 取后面游戏 ID 的首字,免得全团头像都是「[」「【」;去掉后为空就退回原昵称
export function avatarInitial(member) {
  const name = member.gameIdentity?.name || String(member.name || '').replace(/^(?:[\[【［〖「][^\]】］〗」]*[\]】］〗」]\s*)+/, '') || member.name;
  return [...name][0];
}

// 游戏身份(主界面与叠加页共用):主文本「[缩写] 角色名」,昵称不同时以次要样式接在后面;昵称与游戏名相同(不分大小写)只显示一次
// [fork] SeAT 权威:同步来的显示名已经含角色名时(如「军团-昵称丨角色名」),把它放主位,游戏身份退到次要行
export function gameName(member) {
  const game = member.gameIdentity;
  if (!game) return null;
  const tag = (game.ticker ? `[${game.ticker}] ` : '') + game.name;
  const name = String(member.name || '');
  const same = [tag, game.name].some(value => value.toLowerCase() === name.toLowerCase());
  if (name && !same && name.toLowerCase().includes(game.name.toLowerCase())) return { tag: name, nick: tag, merged: true };
  return { tag, nick: same ? '' : name };
}

// [fork] 浮窗 / 叠加页的布局补丁,避免名字一长页面就出现横向滚动条(窗口底部一条可拖动的长条):
// ① 单列 minmax(0,1fr):行宽不超过窗口,超长名字走 .ov-name 自带的省略号(默认的 auto 列会被 width:max-content 的行撑宽);
// ② 行改 border-box:max-width:100% 才把内边距算进去(上游是 content-box,会多出 13px)。正常长度的行宽度不变
const layoutFix = '<style>.ov-list{grid-template-columns:minmax(0,1fr)}.ov-row{box-sizing:border-box}</style>';

// mode: 'all' 显示频道内全部成员,'speaking' 只显示正在说话的人
export function overlayHtml({ room, members, mode }, lang = currentLanguage()) {
  if (!room) return `<p class="ov-empty">${t(lang, 'overlay.noChannel')}</p>`;
  const list = mode === 'speaking' ? members.filter(member => member.talking) : members;
  const rows = list.map(member => {
    const game = gameName(member);
    // 头像底色仍按昵称取,保持稳定;优先发言(服务端只在仍管理该频道时保留 priority)、跨频道喊话 / 广播加 shouting(橙色)
    // [fork] 显示名已含角色名(merged)时不再接「/ [缩写] 角色名」:那一段只是把角色名与军团缩写又重复一遍,让一行变得很长(.ov-row 是 max-content),浮窗里会冒出横向滚动条
    const nick = game && !game.merged ? game.nick : '';
    const name = game ? `${esc(game.tag)}${nick ? `<span class="ov-nick"> / ${esc(nick)}</span>` : ''}` : esc(member.name);
    return `<li class="ov-row ${!member.talking ? '' : member.talking === 'current' && !member.priority ? 'talking' : 'talking shouting'}">
    <span class="ov-avatar" style="${avatarStyle(member.name)}">${esc(avatarInitial(member))}</span><span class="ov-name">${name}</span>${member.muted ? `<span class="ov-muted">${t(lang, 'overlay.muted')}</span>` : ''}</li>`;
  }).join('');
  return `${layoutFix}<div class="ov-room">${esc(room)}</div><ul class="ov-list">${rows}</ul>`;
}
