#!/usr/bin/env bash
# 为什么：换上游版本重新构建后，核对新镜像与旧镜像在「内容 / 权限 / SFU 字节 / 运行配置」上是否如预期一致，
# 用 docker run 起一次性容器（--rm）逐个字段比较，避免肉眼比对。
# 比较三块：①/app（排除 /app/data）全部文件的 md5 与权限 / 属主；②/usr/local/bin/rallyvox-sfu 的 sha256；③.Config 的 Entrypoint/Cmd/User/WorkingDir/ExposedPorts/Volumes/Healthcheck/Env。
# 任何一处内容不一致就退出码非 0；最后一行是总结。
# 用法：scripts/compare-images.sh <镜像A> <镜像B>
set -euo pipefail

[ $# -eq 2 ] || { echo "用法：$0 <镜像A> <镜像B>" >&2; exit 2; }
IMG_A=$1
IMG_B=$2

# 在容器里列出 /app（跳过 /app/data）每个文件一行：路径<TAB>md5<TAB>权限:属主组
MANIFEST_SH=$(cat <<'EOF'
cd /app
find . -path ./data -prune -o -type f -print | sort | while IFS= read -r f; do
  m=$(md5sum "$f"); m=${m%% *}
  p=$(stat -c '%a:%u:%g' "$f")
  printf '%s\t%s\t%s\n' "$f" "$m" "$p"
done
EOF
)

manifest() {
  docker run --rm --entrypoint sh "$1" -c "$MANIFEST_SH"
}

tmp=$(mktemp -d)
manifest "$IMG_A" > "$tmp/a"
manifest "$IMG_B" > "$tmp/b"

# 文件集合差异（新增 / 缺失）
only_a=$(comm -23 <(cut -f1 "$tmp/a") <(cut -f1 "$tmp/b") | wc -l)
only_b=$(comm -13 <(cut -f1 "$tmp/a") <(cut -f1 "$tmp/b") | wc -l)

# 共同文件里的 md5 / 权限差异计数
read -r md5_diff perm_diff <<< "$(join -t "$(printf '\t')" "$tmp/a" "$tmp/b" | awk -F'\t' '
  { if ($2 != $4) md5++; if ($3 != $5) perm++ }
  END { print md5+0, perm+0 }')"

# ② rallyvox-sfu 的 sha256
sfu_a=$(docker run --rm --entrypoint sh "$IMG_A" -c 'sha256sum /usr/local/bin/rallyvox-sfu' | awk '{print $1}')
sfu_b=$(docker run --rm --entrypoint sh "$IMG_B" -c 'sha256sum /usr/local/bin/rallyvox-sfu' | awk '{print $1}')

# ③ .Config 的指定字段
cfg_sel='{Entrypoint,Cmd,User,WorkingDir,ExposedPorts,Volumes,Healthcheck,Env}'
cfg_a=$(docker image inspect "$IMG_A" --format '{{json .Config}}' | jq -c "$cfg_sel")
cfg_b=$(docker image inspect "$IMG_B" --format '{{json .Config}}' | jq -c "$cfg_sel")

ok=1
summary=()
if [ "$only_a" -eq 0 ] && [ "$only_b" -eq 0 ]; then
  summary+=("/app 文件集合一致")
else
  ok=0; summary+=("/app 文件集合不一致：只在镜像A=$only_a 个，只在镜像B=$only_b 个")
fi
if [ "$md5_diff" -eq 0 ]; then
  summary+=("/app 全部文件 md5 一致")
else
  ok=0; summary+=("/app 有 $md5_diff 个文件 md5 不一致")
fi
summary+=("/app 权限/属主不同的文件数：$perm_diff")
[ "$perm_diff" -eq 0 ] || ok=0
if [ "$sfu_a" = "$sfu_b" ]; then
  summary+=("rallyvox-sfu sha256 一致（$sfu_a）")
else
  ok=0; summary+=("rallyvox-sfu sha256 不一致：镜像A=$sfu_a 镜像B=$sfu_b")
fi
if [ "$cfg_a" = "$cfg_b" ]; then
  summary+=(".Config 指定字段一致")
else
  ok=0; summary+=(".Config 指定字段不一致")
  printf '镜像A: %s\n镜像B: %s\n' "$cfg_a" "$cfg_b"
fi

printf '%s\n' "${summary[@]}"
if [ "$ok" -eq 1 ]; then
  echo "总结：两个镜像一致（/app 内容与权限、SFU 字节、Config 均一致）"
else
  echo "总结：两个镜像存在不一致，见上"
  exit 1
fi
