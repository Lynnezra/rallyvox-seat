#!/usr/bin/env bash
# EXTERNAL_PASSWORD_ONLY 的判定（纯函数 externalManagedBy，在 overlay/public/model.js）：开关 × 外部身份 × 站长账号 的真值表。
# 不需要运行中的实例，只需要合并后的应用目录（上游 /app + overlay）：dev-run.sh 会设 RV_APP_DIR；单独跑时自己设。
APP=${RV_APP_DIR:-}
[ -f "$APP/public/model.js" ] || { echo "需要 RV_APP_DIR 指向「上游 /app + overlay」合并后的目录（tests/dev-run.sh 会设置）"; exit 2; }
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
RESULT=$(cd "$APP" && node --input-type=module -e "
import { externalManagedBy as f } from './public/model.js';
const synced = { identities: [{ provider: 'eve', id: '1' }] };
const out = {
  '开关开 + 同步来的账号 → 受管': f(true, synced),
  '开关关 + 同步来的账号 → 不受管': f(false, synced),
  '开关开 + 手工账号（无外部身份）→ 不受管': f(true, { identities: [] }),
  '开关开 + 没有 identities 字段 → 不受管': f(true, {}),
  '开关开 + 站长且绑了外部身份 → 不受管（豁免）': f(true, { ...synced, superAdmin: true }),
  '开关开 + 空账号 → 不受管（不抛错）': f(true, null),
};
console.log(JSON.stringify(out));")
expect() { local got; got=$(printf '%s' "$RESULT" | jq -r --arg k "$1" '.[$k]'); if [ "$got" = "$2" ]; then ok "$1（$got）"; else bad "$1：期望 $2，实际 $got"; fi; }
expect '开关开 + 同步来的账号 → 受管' true
expect '开关关 + 同步来的账号 → 不受管' false
expect '开关开 + 手工账号（无外部身份）→ 不受管' false
expect '开关开 + 没有 identities 字段 → 不受管' false
expect '开关开 + 站长且绑了外部身份 → 不受管（豁免）' false
expect '开关开 + 空账号 → 不受管（不抛错）' false
[ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
