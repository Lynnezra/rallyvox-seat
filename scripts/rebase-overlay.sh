#!/usr/bin/env bash
# 为什么：跟进上游新版本时，把「我们的 overlay/ 改动」从旧上游三方合并到新上游，而不是手工重打。
# 对 overlay/ 下每个文件：新旧上游都有同名文件 → git merge-file 三方合并（我方=overlay、基底=旧上游、对方=新上游）；
# 上游没改（新旧相同）或 overlay 里是「我们新增的文件」→ 原样拷。逐文件打印结果和总冲突数。
# 本脚本只往输出目录里写新文件，绝不删除任何东西（旧 overlay / 旧上游目录一概不动）。
# 用法：scripts/rebase-overlay.sh <旧上游目录> <新上游目录> <输出目录>
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/.." && pwd)
OV="$REPO/overlay"

[ $# -eq 3 ] || { echo "用法：$0 <旧上游目录> <新上游目录> <输出目录>" >&2; exit 2; }
OLD=$1
NEW=$2
OUT=$3

[ -d "$OV" ] || { echo "找不到 overlay/（$OV）" >&2; exit 2; }
[ -d "$OLD" ] || { echo "旧上游目录不存在：$OLD" >&2; exit 2; }
[ -d "$NEW" ] || { echo "新上游目录不存在：$NEW" >&2; exit 2; }

# 输出目录已存在且非空 → 报错退出（不覆盖、不删除）。
if [ -d "$OUT" ] && [ -n "$(ls -A "$OUT" 2>/dev/null)" ]; then
  echo "输出目录 $OUT 已存在且非空；本脚本不删除任何东西，请换一个输出目录" >&2
  exit 1
fi
mkdir -p "$OUT"

conflicts=0
while IFS= read -r f; do
  rel=${f#"$OV"/}
  dst="$OUT/$rel"
  mkdir -p "$(dirname "$dst")"

  if [ -f "$OLD/$rel" ] && [ -f "$NEW/$rel" ]; then
    if cmp -s "$OLD/$rel" "$NEW/$rel"; then
      # 上游没改：我们的改动仍原样适用，直接拷 overlay 里的文件。
      cp "$f" "$dst"
      echo "$rel：上游没改"
    else
      # 三方合并：我方=overlay、基底=旧上游、对方=新上游。git merge-file 的退出码 = 冲突处数（1..127），>127 才是真出错。
      rc=0
      git merge-file -p "$f" "$OLD/$rel" "$NEW/$rel" > "$dst" || rc=$?
      if [ "$rc" -gt 127 ]; then
        echo "$rel：三方合并出错（退出码 $rc）" >&2
        conflicts=$((conflicts + 1))
        continue
      fi
      n=$(grep -c '^<<<<<<<' "$dst" || true)
      if [ "$n" -gt 0 ]; then
        echo "$rel：有 $n 处冲突"
        conflicts=$((conflicts + n))
      else
        echo "$rel：自动合并"
      fi
    fi
  else
    # 我们新增的文件（上游没有同名文件）：原样拷。
    cp "$f" "$dst"
    echo "$rel：我们新增"
  fi
done < <(find "$OV" -type f | sort)

echo "总冲突数：$conflicts"
