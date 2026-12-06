#!/usr/bin/env bash
# ROSTER_BY_ROLE 关闭（默认，本脚本不设新开关）：
#   /api/state（站长登录态与未登录）里没有 rosterByRole 键，成员仍有 online（公开成员字段与改前一致）；
#   Bot API 成员也仍有 online；/i18n.js 里没有 app.roster.countRoles 与新的临时访客文案。
# 这条保证默认环境与改前逐字节一致。只用 127.0.0.1 上的一次性试验实例 + 假数据。
source "$(dirname "$0")/lib.sh"
FAIL=0
ok()  { printf '  ✔ %s\n' "$1"; }
bad() { printf '  ✘ %s\n' "$1"; FAIL=1; }
chk() { if [ "$2" = "$3" ]; then ok "$1（$2）"; else bad "$1：期望 $3，实际 $2"; fi; }
jqb() { printf '%s' "$BODY" | jq -r "$@"; }
SITE=${RV_BASE:?需要 RV_BASE（tests/dev-run.sh 会设置）}
# 默认环境 publicMember 的字段集合（roster-roles.sh 打开开关时应正好少一个 online）
BASELINE='["active","avatar","bio","gameIdentity","groups","id","joinedAt","level","listening","muted","mutedIn","name","nameColor","online","priority","role","room","scope","tags","talking","voiceSeconds"]'

echo "===== /api/state：默认环境没有 rosterByRole 键 ====="
call owner GET /api/state; chk "站长 state" "$CODE" 200
chk "站长 state 没有 rosterByRole" "$(jqb 'has("rosterByRole")')" false
chk "站长 state 的成员都有 online 键" "$(jqb '[.members[]|has("online")]|all')" true
chk "所有成员的字段集合相同" "$(jqb '[.members[]|keys]|unique|length')" 1
chk "成员字段集合仍是默认基线（含 online）" "$(jqb -c '[.members[]|keys]|unique|.[0]')" "$BASELINE"
curl -s "$SITE/api/state" > "$W/state-anon.json"
chk "未登录 state 没有 rosterByRole" "$(jq -r 'has("rosterByRole")' "$W/state-anon.json")" false

echo "===== Bot API：默认环境成员仍有 online ====="
bot GET /api/v1/members
chk "Bot API 成员列表有 online 键" "$(jqb '[.members[]|has("online")]|all')" true
chk "Bot API 成员有 online 布尔值" "$(jqb '[.members[].online|type]|unique|.[0]')" boolean

echo "===== /i18n.js：默认环境没有新文案 ====="
curl -s "$SITE/i18n.js" > "$W/i18n.js"
chk "没有 app.roster.countRoles" "$(grep -F -c 'app.roster.countRoles' "$W/i18n.js")" 0
chk "没有中文新文案" "$(grep -F -c '共 {total} 人' "$W/i18n.js")" 0
chk "没有英文新文案" "$(grep -F -c '{total} members' "$W/i18n.js")" 0
chk "没有去掉「在线」的中文临时访客摘要" "$(grep -F -c '{room} · 已用 {uses} · {time} 到期' "$W/i18n.js")" 0
chk "没有去掉「在线」的中文一键清退文案" "$(grep -F -c '一键清退全部临时访客({count} 人)' "$W/i18n.js")" 0
chk "没有去掉「在线」的英文临时访客文案" "$(grep -F -c 'Remove all temporary guests ({count})' "$W/i18n.js")" 0

echo; [ "$FAIL" = 0 ] && echo "全部通过" || { echo "有失败项"; exit 1; }
