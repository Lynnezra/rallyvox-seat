// 频道层级(三级)与频道三规则的纯函数单测:roomPath / roomDepth / canHaveChildren / inBranch / hiddenIn /
// manages / canDeleteRoom / isMutedIn / canShoutTo / canHear,以及 D1 的 passesRule / canSeeRoom / canPeekRoom / isSecretGroup。由 room-levels-model.sh 调用:
// 它把 overlay 的 model.js 与上游的 i18n.js(+i18n/ 目录)拷到临时目录,再用 `node room-levels-model.mjs <临时目录>` import。
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) {
  console.error('用法: node room-levels-model.mjs <含 model.js 的目录>');
  process.exit(2);
}
const model = await import(pathToFileURL(join(dir, 'model.js')).href);
const { roomPath, roomDepth, canHaveChildren, inBranch, hiddenIn, manages, canDeleteRoom, isMutedIn, canShoutTo, canHear,
  passesRule, hasSeeRule, hasPeekRule, ruleGroups, canSeeRoom, canPeekRoom, isSecretGroup } = model;

let failed = false;
const check = (ok, message) => { console.log(ok ? '  ✔' : '  ✘', message); if (!ok) failed = true; };
const eq = (actual, expected, message) => check(JSON.stringify(actual) === JSON.stringify(expected), `${message}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`);

// 三级频道数据:联盟(top) → 军团A(level2, path 不存在) → 会议室(level3, 有 path);另有一支 军团B
const top = { id: 'top', name: '联盟' };
const legionA = { id: 'legionA', parent: 'top', name: '军团A' };
const meeting = { id: 'meeting', parent: 'legionA', path: ['top', 'legionA'], name: '会议室' };
const legionB = { id: 'legionB', parent: 'top', name: '军团B' };
const meetingB = { id: 'meetingB', parent: 'legionB', path: ['top', 'legionB'], name: '集结' };
const top2 = { id: 'top2', name: '联盟二' };
const legionC = { id: 'legionC', parent: 'top2', name: '军团C' };

console.log('== roomPath / roomDepth ==');
eq(roomPath(top), [], '顶级 roomPath 为空');
eq(roomPath(legionA), ['top'], '二级(无 path)roomPath 由 parent 推');
eq(roomPath(meeting), ['top', 'legionA'], '三级(有 path)roomPath 完整');
eq(roomDepth(top), 0, '顶级 depth 0');
eq(roomDepth(legionA), 1, '二级 depth 1');
eq(roomDepth(meeting), 2, '三级 depth 2');

console.log('== canHaveChildren ==');
check(canHaveChildren(top, 2) === true, '两级:顶级可建子频道');
check(canHaveChildren(legionA, 2) === false, '两级:二级不可再建');
check(canHaveChildren(top, 3) === true, '三级:顶级可建');
check(canHaveChildren(legionA, 3) === true, '三级:二级可建');
check(canHaveChildren(meeting, 3) === false, '三级:三级不可再建');

console.log('== inBranch ==');
check(inBranch(meeting, 'top') === true, '会议室在顶级这一支');
check(inBranch(meeting, 'legionA') === true, '会议室在军团A这一支');
check(inBranch(meeting, 'meeting') === true, '会议室在自身这一支');
check(inBranch(meeting, 'legionB') === false, '会议室不在军团B这一支');
check(inBranch(top, 'legionA') === false, '顶级不在军团A这一支');

console.log('== hiddenIn ==');
eq(hiddenIn(top, [top, legionA, meeting]), false, '都没隐藏 → false');
check(hiddenIn({ ...meeting, hidden: true }, [top, legionA]) === true, '本频道隐藏 → true');
check(hiddenIn(meeting, [top, { ...legionA, hidden: true }, meeting]) === true, '上级隐藏 → true');
check(hiddenIn(meeting, [{ ...top, hidden: true }, legionA, meeting]) === true, '顶级隐藏 → true');
check(hiddenIn(legionA, [{ ...top, hidden: true }, legionA]) === true, '二级的上级隐藏 → true');

console.log('== D1 passesRule(设了的条件都要满足) ==');
const owner = { role: 'owner', groups: [] };
const maMgr = { role: 'ma', groups: [] };
const caTopMgr = { role: 'ca', scope: 'top', groups: [] };
const memberNoGroup = { role: 'member', groups: [] };
const memberGroupA = { role: 'member', groups: ['groupA'] };
const memberGroupB = { role: 'member', groups: ['groupB'] };
const guestGroupA = { role: 'guest', groups: ['groupA'] };
// 只设身份:只看最低身份
check(passesRule(memberNoGroup, 'member', undefined) === true, '只设身份:达到身份即通过');
check(passesRule(guestGroupA, 'member', undefined) === false, '只设身份:身份不够即失败(持组也不行)');
// 只设组:只看权限组
check(passesRule(memberGroupA, undefined, ['groupA']) === true, '只设组:持有其中一组即通过');
check(passesRule(memberNoGroup, undefined, ['groupA']) === false, '只设组:没有组即失败');
// 都设:两项都要满足(AND)
check(passesRule(memberGroupA, 'member', ['groupA']) === true, '都设:身份与组都满足才通过');
check(passesRule(memberNoGroup, 'member', ['groupA']) === false, '都设:身份够但没组 → 失败(AND)');
check(passesRule(guestGroupA, 'member', ['groupA']) === false, '都设:有组但身份不够 → 失败(AND)');
// 都不设:人人满足,但成员为空时不满足
check(passesRule(memberNoGroup, undefined, undefined) === true, '都不设:普通成员满足');
check(passesRule(guestGroupA, null, []) === true, '都不设:游客也满足(空组等于没设)');
check(passesRule(null, undefined, undefined) === false, '都不设:没有成员仍不满足');

console.log('== D1 canSeeRoom(可见规则独占 / 站长恒可见 / 管理者无后门) ==');
// 只设可见组,并同时设了进入组和很高的进入身份:可见规则一旦启用就只按它判断
const hiddenSeeGroupOnly = { id: 'secretA', hidden: true, seeGroups: ['groupA'], allowedGroups: ['groupB'], minRole: 'owner' };
check(hasSeeRule(hiddenSeeGroupOnly) === true, '设了可见规则 hasSeeRule 为真');
check(canSeeRoom(memberGroupA, hiddenSeeGroupOnly, {}, []) === true, '只设可见组:持组者可见(即使不满足进入组/身份)');
check(canSeeRoom(memberGroupB, hiddenSeeGroupOnly, {}, []) === false, '可见规则独占:仅满足进入组也不可见');
check(canSeeRoom(owner, hiddenSeeGroupOnly, {}, []) === true, '站长恒可见(即使不在可见组)');
check(canSeeRoom(maMgr, hiddenSeeGroupOnly, {}, []) === false, '管理者无后门:MA 不在可见组也看不到');
const hiddenSeeTop = { id: 'top', hidden: true, seeGroups: ['groupA'] };
check(canSeeRoom(caTopMgr, hiddenSeeTop, {}, []) === false, '管理者无后门:管辖该频道的 CA 也看不到');
// 只设可见身份
const hiddenSeeRoleOnly = { id: 'secretRole', hidden: true, seeMinRole: 'member' };
check(canSeeRoom(memberNoGroup, hiddenSeeRoleOnly, {}, []) === true, '只设可见身份:达到身份即可见');
check(canSeeRoom(guestGroupA, hiddenSeeRoleOnly, {}, []) === false, '只设可见身份:身份不够不可见');
// 都设:身份与组都要满足
const hiddenSeeBoth = { id: 'secretBoth', hidden: true, seeMinRole: 'member', seeGroups: ['groupA'] };
check(canSeeRoom(memberGroupA, hiddenSeeBoth, {}, []) === true, '可见规则都设:身份与组都满足才可见');
check(canSeeRoom(memberNoGroup, hiddenSeeBoth, {}, []) === false, '可见规则都设:身份够但没组不可见');
check(canSeeRoom(guestGroupA, hiddenSeeBoth, {}, []) === false, '可见规则都设:有组但身份不够不可见');
// 都没设:按进入规则回落
const hiddenNoSeeRule = { id: 'secretFallback', hidden: true, allowedGroups: ['groupB'] };
check(hasSeeRule(hiddenNoSeeRule) === false, '没设可见规则 hasSeeRule 为假');
check(canSeeRoom(memberGroupB, hiddenNoSeeRule, {}, []) === true, '没设可见规则:回落到进入组');
check(canSeeRoom(memberGroupA, hiddenNoSeeRule, {}, []) === false, '没设可见规则:进入组不满足仍不可见');

console.log('== D1 canPeekRoom(看人数规则 / 站长恒可看 / 管理者无后门) ==');
const openPeekGroupOnly = { id: 'openA', peekGroups: ['groupA'] };
check(hasPeekRule(openPeekGroupOnly) === true, '设了看人数规则 hasPeekRule 为真');
check(canPeekRoom(memberGroupA, openPeekGroupOnly, {}, []) === true, '只设看人数组:持组者可看');
check(canPeekRoom(memberNoGroup, openPeekGroupOnly, {}, []) === false, '只设看人数组:没组不可看');
check(canPeekRoom(owner, openPeekGroupOnly, {}, []) === true, '看人数:站长恒可看(即使不在组)');
check(canPeekRoom(maMgr, openPeekGroupOnly, {}, []) === false, '看人数管理者无后门:MA 不在组也不可看');
const openPeekTop = { id: 'top', peekGroups: ['groupA'] };
check(canPeekRoom(caTopMgr, openPeekTop, {}, []) === false, '看人数管理者无后门:管辖该频道的 CA 也不可看');
// 只设看人数身份
const openPeekRoleOnly = { id: 'openRole', peekMinRole: 'member' };
check(canPeekRoom(memberNoGroup, openPeekRoleOnly, {}, []) === true, '只设看人数身份:达到身份即可看');
check(canPeekRoom(guestGroupA, openPeekRoleOnly, {}, []) === false, '只设看人数身份:身份不够不可看');
// 都设:身份与组都要满足
const openPeekBoth = { id: 'openBoth', peekMinRole: 'member', peekGroups: ['groupA'] };
check(canPeekRoom(memberGroupA, openPeekBoth, {}, []) === true, '看人数规则都设:身份与组都满足才可看');
check(canPeekRoom(memberNoGroup, openPeekBoth, {}, []) === false, '看人数规则都设:身份够但没组不可看');
check(canPeekRoom(guestGroupA, openPeekBoth, {}, []) === false, '看人数规则都设:有组但身份不够不可看');
// 都没设:回落到社区级 peekMinRole(没设则人人可看)
const openNoPeekRule = { id: 'openFallback' };
check(hasPeekRule(openNoPeekRule) === false, '没设看人数规则 hasPeekRule 为假');
check(canPeekRoom(memberNoGroup, openNoPeekRule, {}, []) === true, '没设看人数规则:社区也没设时人人可看');
check(canPeekRoom(memberNoGroup, openNoPeekRule, { peekMinRole: 'ca' }, []) === false, '没设看人数规则:回落到社区级 peekMinRole');
check(canPeekRoom(caTopMgr, openNoPeekRule, { peekMinRole: 'ca' }, []) === true, '没设看人数规则:达到社区级身份可看');

console.log('== D1 isSecretGroup(并集:隐藏频道规则 + 任意频道 peekGroups) ==');
const hiddenRefs = { id: 'hiddenRefs', hidden: true, allowedGroups: ['enterGroup'], seeGroups: ['seeGroup'], peekGroups: ['peekGroup'] };
const openPeekRef = { id: 'openPeekRef', peekGroups: ['openPeekGroup'] };
const openOtherRef = { id: 'openOtherRef', allowedGroups: ['openEnterGroup'], seeGroups: ['openSeeGroup'] };
const secretRooms = [hiddenRefs, openPeekRef, openOtherRef];
eq(ruleGroups(hiddenRefs), ['enterGroup', 'seeGroup', 'peekGroup'], 'ruleGroups 取隐藏频道三条规则的并集');
eq(ruleGroups(openOtherRef), ['openEnterGroup', 'openSeeGroup'], 'ruleGroups 不含未设的 peekGroups');
check(isSecretGroup('enterGroup', secretRooms) === true, '秘密组:隐藏频道的进入组');
check(isSecretGroup('seeGroup', secretRooms) === true, '秘密组:隐藏频道的可见组');
check(isSecretGroup('peekGroup', secretRooms) === true, '秘密组:隐藏频道的看人数组');
check(isSecretGroup('openPeekGroup', secretRooms) === true, '秘密组并集:非隐藏频道的 peekGroups 也算');
check(isSecretGroup('openEnterGroup', secretRooms) === false, '秘密组并集:非隐藏频道的进入组不算(不扩大秘密范围)');
check(isSecretGroup('openSeeGroup', secretRooms) === false, '秘密组并集:非隐藏频道的可见组不算');
check(isSecretGroup('unusedGroup', secretRooms) === false, '秘密组:没被引用的组不算');
check(isSecretGroup('enterGroup', []) === false, '秘密组:没有频道时不算');

console.log('== manages ==');
const ma = { role: 'ma' };
const caTop = { role: 'ca', scope: 'top' };
const caLegion = { role: 'ca', scope: 'legionA' };
const ca2Legion = { role: 'ca2', scope: 'legionA' };
const ca2Meeting = { role: 'ca2', scope: 'meeting' };
check(manages(ma, top) === true && manages(ma, meeting) === true, '全局角色管全部');
check(manages(caTop, top) === true && manages(caTop, legionA) === true && manages(caTop, meeting) === true && manages(caTop, legionB) === true, 'CA(顶级 scope) 管顶级与其整支');
check(manages(caTop, top2) === false && manages(caTop, legionC) === false, 'CA(顶级 scope) 不管别的顶级频道及其分支');
check(manages(caLegion, legionA) === true && manages(caLegion, meeting) === true, 'CA(军团 scope) 管军团与其下级');
check(manages(caLegion, top) === false && manages(caLegion, legionB) === false && manages(caLegion, meetingB) === false, 'CA(军团 scope) 不管顶级与别的分支');
check(manages(ca2Legion, legionA) === true && manages(ca2Legion, meeting) === false && manages(ca2Legion, top) === false, 'CA2 只管 scope 那一个');
check(manages(ca2Meeting, meeting) === true && manages(ca2Meeting, legionA) === false, 'CA2(三级 scope) 只管那一个三级');
// 旧的两级数据(无 path):CA(顶级 scope) 管顶级与直接二级、不管别的顶级下的二级
const oldTop = { id: 't', role: 'ca', scope: 'top' };
check(manages(oldTop, legionA) === true && manages(oldTop, legionB) === true, '旧两级数据 CA(顶级) 管本顶级下的二级(与改前一致)');
check(manages(oldTop, legionC) === false, '旧两级数据 CA(顶级) 不管别的顶级下的二级(与改前一致)');

console.log('== canDeleteRoom(公式不变,isDefault 新语义由调用方算) ==');
// 新语义:isDefault = room.id === reception.id || roomPath(reception).includes(room.id)
const isDefaultOf = (room, reception) => room.id === reception.id || roomPath(reception).includes(room.id);
check(isDefaultOf(top, meeting) === true && isDefaultOf(legionA, meeting) === true && isDefaultOf(meeting, meeting) === true, '接待=三级时:顶级/二级/三级都是「默认接待那支」');
check(isDefaultOf(legionB, meeting) === false && isDefaultOf(meetingB, meeting) === false, '接待=三级时:别的分支不是默认接待');
check(canDeleteRoom(ma, meeting, legionA, isDefaultOf(meeting, meeting)) === false, '接待频道本身不可删(isDefault)');
check(canDeleteRoom(ma, top, null, false) === true, '全局角色可删顶级');
check(canDeleteRoom(ma, meeting, legionA, false) === true, '全局角色可删三级');
check(canDeleteRoom(caLegion, meeting, legionA, false) === true, 'CA(军团) 可删其下的三级');
check(canDeleteRoom(ca2Legion, meeting, legionA, false) === true, 'CA2(军团) 可删其下的三级(管上级)');
check(canDeleteRoom(ca2Meeting, meeting, legionA, false) === false, 'CA2(三级 scope) 管不了上级,删不了这个三级');

console.log('== isMutedIn(任一上级) ==');
check(isMutedIn({ muted: true }, meeting) === true, '全局禁言');
check(isMutedIn({ mutedIn: ['meeting'] }, meeting) === true, '本频道禁言');
check(isMutedIn({ mutedIn: ['legionA'] }, meeting) === true, '上级禁言(三级)');
check(isMutedIn({ mutedIn: ['top'] }, meeting) === true, '顶级禁言(三级)');
check(isMutedIn({ mutedIn: ['legionB'] }, meeting) === false, '无关频道禁言不影响');
// 旧两级:本频道或直接上级
check(isMutedIn({ mutedIn: ['top'] }, legionA) === true, '旧两级:上级禁言');

console.log('== canShoutTo(分层喊话) ==');
const rooms = [top, legionA, meeting, legionB, meetingB];
check(canShoutTo(ma, 'branch:top', rooms) === true && canShoutTo(ma, 'branch:legionA', rooms) === true, '全局角色可对任意支喊话');
check(canShoutTo(caTop, 'branch:top', rooms) === true && canShoutTo(caTop, 'branch:legionA', rooms) === true, 'CA(顶级) 对自己整支喊话');
check(canShoutTo(caLegion, 'branch:legionA', rooms) === true, 'CA(军团) 对自己 scope 喊话');
check(canShoutTo(caLegion, 'branch:meeting', rooms) === true, 'CA(军团) 对 scope 之内的下一层喊话(顶级限制已去掉)');
check(canShoutTo(caLegion, 'branch:top', rooms) === false, 'CA(军团) 不能对顶级喊话');
check(canShoutTo(caLegion, 'branch:legionB', rooms) === false, 'CA(军团) 不能对别的分支喊话');
check(canShoutTo({ role: 'member' }, 'branch:top', rooms) === false, '普通成员不能分层喊话');

console.log('== canHear(branch 到三级) ==');
const spk = (branch) => ({ id: 's', room: 'x', talking: `branch:${branch}` });
const lis = (room) => ({ id: 'l', room });
check(canHear(spk('top'), lis('top'), rooms) === true, '分层:顶级收得到顶级喊话');
check(canHear(spk('top'), lis('legionA'), rooms) === true, '分层:二级收得到顶级喊话');
check(canHear(spk('top'), lis('meeting'), rooms) === true, '分层:三级收得到顶级喊话');
check(canHear(spk('legionA'), lis('meeting'), rooms) === true, '分层:三级收得到军团喊话');
check(canHear(spk('legionA'), lis('legionA'), rooms) === true, '分层:军团自己收得到');
check(canHear(spk('legionA'), lis('top'), rooms) === false, '分层:顶级收不到军团喊话(不越界)');
check(canHear(spk('legionA'), lis('legionB'), rooms) === false, '分层:别的军团收不到');
check(canHear(spk('legionA'), lis('meetingB'), rooms) === false, '分层:别的军团的三级收不到');
// 兜底(与改前一致):没传频道列表 / 列表里找不到收听者所在频道时,收听者就在 branch 频道本身仍听得到;不在则听不到
check(canHear(spk('legionA'), lis('legionA'), undefined) === true, '分层:没传 rooms 时,收听者就在 branch 频道本身仍收得到');
check(canHear(spk('legionA'), lis('legionA'), []) === true, '分层:rooms 里找不到收听者频道时,就在 branch 频道本身仍收得到');
check(canHear(spk('legionA'), lis('meeting'), undefined) === false, '分层:没传 rooms 时无法判断下级,保守不放行');

console.log(failed ? '结果：有失败项' : '结果：全部通过');
process.exit(failed ? 1 : 0);
