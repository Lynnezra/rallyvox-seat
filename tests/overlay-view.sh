#!/usr/bin/env bash
# 悬浮窗 / OBS 叠加页的名字渲染（纯函数，不需要实例，不联网）：在一次性容器里直接跑镜像里的 overlay-view.js。
# 要点：SeAT 同步来的显示名已含角色名（如「军团-昵称丨角色名」）时，叠加页只显示这一个名字，
#       不再接「/ [缩写] 角色名」（重复内容，会把一行撑得很长、浮窗里冒出横向滚动条）；输出自带一小段布局补丁，名字再长也不出滚动条；
#       其他情形保持上游行为；主界面共用的 gameName() 返回值不变。
# 用法：./overlay-view.sh [镜像，默认 rallyvox-seat:0.6.1-seat11]
IMG=${1:-rallyvox-seat:0.6.1-seat11}
docker run --rm -i --network none --entrypoint node "$IMG" --input-type=module - <<'JS'
import { gameName, overlayHtml } from '/app/public/overlay-view.js';

let failed = 0;
const check = (label, condition, detail = '') => {
  console.log((condition ? '  ✔ ' : '  ✘ ') + label + (condition || !detail ? '' : '：' + detail));
  if (!condition) failed++;
};
const room = (members, mode = 'all') => overlayHtml({ room: '大厅', members, mode }, 'zh');
const pilot = { ticker: 'YAO.G', name: 'Uati Akiba' };

console.log('SeAT 同步来的显示名（已含角色名）');
const synced = room([{ name: 'YAO.G-大白丨Uati Akiba', gameIdentity: pilot }]);
check('只显示显示名', synced.includes('<span class="ov-name">YAO.G-大白丨Uati Akiba</span>'), synced);
check('没有「/ [缩写] 角色名」那一段', !synced.includes('ov-nick') && !synced.includes(' / '), synced);
check('不分大小写也算含角色名', !room([{ name: 'YAO.G-大白丨uati akiba', gameIdentity: pilot }]).includes('ov-nick'));
const shared = gameName({ name: 'YAO.G-大白丨Uati Akiba', gameIdentity: pilot });
check('主界面共用的 gameName() 仍返回次要名（只多一个 merged 标记）', shared.tag === 'YAO.G-大白丨Uati Akiba' && shared.nick === '[YAO.G] Uati Akiba' && shared.merged === true, JSON.stringify(shared));

console.log('其他情形保持上游行为');
const plain = room([{ name: '大白', gameIdentity: pilot }]);
check('昵称不含角色名：「[缩写] 角色名 / 昵称」', plain.includes('[YAO.G] Uati Akiba<span class="ov-nick"> / 大白</span>'), plain);
const gameNamePlain = gameName({ name: '大白', gameIdentity: pilot });
check('该情形没有 merged 标记', gameNamePlain.merged === undefined);
check('昵称与角色名相同：只显示一次', !room([{ name: 'Uati Akiba', gameIdentity: pilot }]).includes('ov-nick'));
check('没有游戏身份：显示昵称', room([{ name: '路人甲' }]).includes('<span class="ov-name">路人甲</span>'));
check('名字里的 HTML 被转义', room([{ name: '<b>x</b>' }]).includes('&lt;b&gt;x&lt;/b&gt;'));

console.log('布局补丁（防止横向滚动条；真浏览器对比见 README）');
check('带单列 minmax(0,1fr) 与行 border-box', synced.includes('grid-template-columns:minmax(0,1fr)') && synced.includes('box-sizing:border-box'), synced);
check('没有频道时不带布局补丁', !overlayHtml({ room: null, members: [] }, 'zh').includes('<style>'));

console.log('其他渲染不受影响');
check('mode=speaking 只列正在说话的人', (room([{ name: '甲', talking: 'current' }, { name: '乙' }], 'speaking').match(/<li /g) || []).length === 1);
check('静音标记仍在', room([{ name: '甲', muted: true }]).includes('ov-muted'));
check('没有频道：提示语', overlayHtml({ room: null, members: [] }, 'zh').includes('ov-empty'));

console.log(failed ? `结果：${failed} 项失败` : '结果：全部通过');
process.exit(failed ? 1 : 0);
JS
