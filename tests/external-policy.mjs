// externalPolicyOf 的小自测:社区设置优先(含 false),没设过(undefined)才回落到旧环境变量。
// 纯函数拆在 overlay/server/external-policy.mjs,core.mjs 从那里再导出(仓库里的 overlay 不完整,直接 import core 会缺 store.mjs)。
import assert from 'node:assert/strict';
import { externalPolicyOf } from '../overlay/server/external-policy.mjs';

const keys = ['EVE_BIND_LOCKED', 'NAME_LOCKED', 'BOT_REMOVE_PROTECTED'];
const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
const setEnv = value => {
  for (const key of keys) process.env[key] = value;
};
try {
  // 1) 三项都没设过:回落到环境变量
  setEnv('1');
  assert.deepEqual(externalPolicyOf({}), { lockExternalIdentities: true, lockSyncedNames: true, botCanRemoveProtected: true });
  setEnv('0');
  assert.deepEqual(externalPolicyOf({}), { lockExternalIdentities: false, lockSyncedNames: false, botCanRemoveProtected: false });
  assert.deepEqual(externalPolicyOf(), { lockExternalIdentities: false, lockSyncedNames: false, botCanRemoveProtected: false });

  // 2) 社区设置里明确写了 false:必须优先于环境变量的 1(不能用 ||)
  setEnv('1');
  assert.deepEqual(externalPolicyOf({ lockExternalIdentities: false, lockSyncedNames: false, botCanRemoveProtected: false }),
    { lockExternalIdentities: false, lockSyncedNames: false, botCanRemoveProtected: false });

  // 3) 社区设置里明确写了 true:环境变量没开也生效
  setEnv('0');
  assert.deepEqual(externalPolicyOf({ lockExternalIdentities: true, lockSyncedNames: true, botCanRemoveProtected: true }),
    { lockExternalIdentities: true, lockSyncedNames: true, botCanRemoveProtected: true });

  // 4) 逐项回落:设过的用设置,没设过的用各自的环境变量
  process.env.EVE_BIND_LOCKED = '1';
  process.env.NAME_LOCKED = '0';
  process.env.BOT_REMOVE_PROTECTED = '1';
  assert.deepEqual(externalPolicyOf({ lockSyncedNames: true }),
    { lockExternalIdentities: true, lockSyncedNames: true, botCanRemoveProtected: true });
  assert.deepEqual(externalPolicyOf({ lockExternalIdentities: false }),
    { lockExternalIdentities: false, lockSyncedNames: false, botCanRemoveProtected: true });

  console.log('✔ externalPolicyOf:设置优先(含 false)、undefined 逐项回落环境变量');
} finally {
  for (const key of keys) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
}
