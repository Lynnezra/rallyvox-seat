#!/usr/bin/env bash
# 为什么：把上游源码按「tag + commit」钉死地取到本地——只 clone、只校验，防止上游移动 tag 后静默换掉源码。
# 本脚本绝不删除任何东西；目标目录已存在且非空时就停下来让用户自己处理，绝不替用户删目录。
# 用法：
#   scripts/fetch-upstream.sh                    # 读仓库根目录的 UPSTREAM（第一行非注释 = tag commit），目录默认 upstream
#   scripts/fetch-upstream.sh <tag> <commit>     # 显式给 tag / commit，目录默认 upstream
#   scripts/fetch-upstream.sh <tag> <commit> <目录>
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/.." && pwd)

if [ $# -eq 0 ]; then
  # 默认读仓库根目录的 UPSTREAM 文件：取第一条非注释、非空行
  UPSTREAM_FILE="$REPO/UPSTREAM"
  [ -f "$UPSTREAM_FILE" ] || { echo "找不到 $UPSTREAM_FILE（也没有给 tag commit 参数）" >&2; exit 2; }
  line=$(grep -vE '^[[:space:]]*(#|$)' "$UPSTREAM_FILE" | head -n 1)
  [ -n "$line" ] || { echo "UPSTREAM 里没有 tag + commit 行" >&2; exit 2; }
  TAG=$(printf '%s\n' "$line" | awk '{print $1}')
  COMMIT=$(printf '%s\n' "$line" | awk '{print $2}')
  DIR=upstream
elif [ $# -ge 2 ]; then
  TAG=$1
  COMMIT=$2
  DIR=${3:-upstream}
else
  echo "用法：$0 [tag commit [目录]]" >&2
  echo "  不给参数时读仓库根目录的 UPSTREAM 文件（第一行非注释 = tag commit），目录默认 upstream" >&2
  exit 2
fi

[ -n "${TAG:-}" ] && [ -n "${COMMIT:-}" ] || { echo "tag / commit 不能为空" >&2; exit 2; }

# 目录已存在且非空：只有在「已是目标 commit」时才放行（幂等），否则报错让用户自己改名挪开。
if [ -d "$DIR" ] && [ -n "$(ls -A "$DIR" 2>/dev/null)" ]; then
  if [ -d "$DIR/.git" ]; then
    cur=$(git -C "$DIR" rev-parse HEAD 2>/dev/null || true)
    if [ "$cur" = "$COMMIT" ]; then
      echo "目录 $DIR 已是 commit $COMMIT，无需重新拉取"
      exit 0
    fi
  fi
  echo "目录 $DIR 已存在且非空（当前 HEAD=${cur:-未知}，不是目标 commit $COMMIT）" >&2
  echo "本脚本不删除任何东西，请自行改名 / 挪开该目录后再重跑" >&2
  exit 1
fi

git clone --depth 1 --branch "$TAG" https://github.com/rallyvox/rallyvox.git "$DIR"
got=$(git -C "$DIR" rev-parse HEAD)
if [ "$got" != "$COMMIT" ]; then
  echo "错误：clone 得到的 HEAD=$got 与 UPSTREAM 里的 commit $COMMIT 不一致（tag 可能已被移动），已停下" >&2
  exit 1
fi
echo "已取到 $DIR：tag=$TAG commit=$got"
