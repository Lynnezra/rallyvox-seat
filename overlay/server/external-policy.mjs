// [fork] 外部接管策略的生效值(纯函数,单独成文件便于在 overlay 不完整的仓库里直接自测;core.mjs 原样再导出)。
// 社区设置里有值(含 false)就用它;没设过(undefined)时回落到旧的环境变量。
// 为什么:升级到 0.7.0 后生产 .env 里原有的 EVE_BIND_LOCKED / NAME_LOCKED / BOT_REMOVE_PROTECTED 行为必须原样延续。
export function externalPolicyOf(settings = {}) {
  return {
    lockExternalIdentities: Boolean(settings.lockExternalIdentities ?? process.env.EVE_BIND_LOCKED === '1'),
    lockSyncedNames: Boolean(settings.lockSyncedNames ?? process.env.NAME_LOCKED === '1'),
    botCanRemoveProtected: Boolean(settings.botCanRemoveProtected ?? process.env.BOT_REMOVE_PROTECTED === '1'),
  };
}
