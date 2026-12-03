#!/usr/bin/env bash
# 测试辅助：只用于试验实例 + 假数据。用法：source lib.sh
B=${RV_BASE:-http://127.0.0.1:7419}
W=${RV_TEST_DIR:-$HOME/.cache/rallyvox-seat-tests}/work
mkdir -p "$W"; umask 077

# call JAR METHOD PATH [JSON]  → 设置 CODE / BODY；JAR 为 cookie 文件名（不含 .jar）
call() {
  local jar=$1 m=$2 p=$3 d=${4:-} out
  out=$(curl -s -m 20 -b "$W/$jar.jar" -c "$W/$jar.jar" -H "Origin: $B" -X "$m" \
        ${d:+-H 'Content-Type: application/json' -d "$d"} -w '\n%{http_code}' "$B$p")
  CODE=${out##*$'\n'}; BODY=${out%$'\n'*}
}
# bot METHOD PATH [JSON]  → 用 Bot 令牌（$W/bot.token）
bot() {
  local m=$1 p=$2 d=${3:-} out
  out=$(curl -s -m 20 -H "Authorization: Bearer $(cat "$W/bot.token")" -X "$m" \
        ${d:+-H 'Content-Type: application/json' -d "$d"} -w '\n%{http_code}' "$B$p")
  CODE=${out##*$'\n'}; BODY=${out%$'\n'*}
}
# say "标题" [宽度]  → 打印 HTTP 码与（截断的）响应体
say() { printf '%-34s %s  %s\n' "$1" "$CODE" "$(printf '%s' "$BODY" | tr -d '\n' | cut -c1-${2:-260})"; }
