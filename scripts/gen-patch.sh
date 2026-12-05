#!/usr/bin/env bash
# 为什么：patches/0001-seat-authority.patch 是「overlay 相对上游源码」的统一补丁（AGPL-3.0 §5 修改声明，也方便读 diff）。
# 以前上游原文取自官方镜像；现在构建配方已钉死上游源码（UPSTREAM + scripts/fetch-upstream.sh），直接对那份源码做差异，并逐文件回放验证。
# 用法：scripts/gen-patch.sh [上游源码目录，默认 upstream]
# 不删除任何东西：回放用新建的临时目录（留给系统清理）；只覆盖 patches/0001-seat-authority.patch。
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/.." && pwd)
UP=$(cd "${1:-$REPO/upstream}" && pwd)
OV="$REPO/overlay"
OUT="$REPO/patches/0001-seat-authority.patch"
[ -f "$UP/server.mjs" ] || { echo "找不到上游源码 $UP/server.mjs（先 scripts/fetch-upstream.sh，或把目录当参数传入）" >&2; exit 2; }

TMP=$(mktemp -d)
mkdir -p "$TMP/a"
files=$(cd "$OV" && find . -type f | sed 's|^\./||' | sort)
: > "$TMP/new.patch"
for f in $files; do
  if [ -f "$UP/$f" ]; then
    # diff 有差异时退出码是 1，不是错误
    diff -u --label "a/$f" --label "b/$f" "$UP/$f" "$OV/$f" >> "$TMP/new.patch" || true
    mkdir -p "$TMP/a/$(dirname "$f")"; cp "$UP/$f" "$TMP/a/$f"
  else
    # 我们新增的文件（上游没有）：对 /dev/null 做差异
    diff -u --label /dev/null --label "b/$f" /dev/null "$OV/$f" >> "$TMP/new.patch" || true
  fi
done
echo "补丁行数 $(wc -l < "$TMP/new.patch")，overlay 文件 $(printf '%s\n' $files | wc -l) 个"

# 回放验证：把上游原文拷到临时目录，打补丁，逐个文件与 overlay 比
chmod -R u+w "$TMP/a"
( cd "$TMP/a" && patch -p1 --no-backup-if-mismatch < "$TMP/new.patch" >/dev/null ) || { echo "✘ 补丁应用失败" >&2; exit 1; }
ok=0; total=0
for f in $files; do
  total=$((total + 1))
  if cmp -s "$TMP/a/$f" "$OV/$f"; then ok=$((ok + 1)); else echo "✘ 回放不一致或缺失：$f" >&2; fi
done
echo "回放一致 $ok/$total"
[ "$ok" = "$total" ] || exit 1
cp "$TMP/new.patch" "$OUT"
echo "已写入 $OUT"
