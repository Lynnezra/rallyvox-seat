# RallyVox「SeAT 权威版」—— 手搓版：不拉官方应用镜像，从上游源码（按 tag + commit 钉死）自己编译语音转发程序、自己装配应用。
# 构建方式：先 scripts/fetch-upstream.sh 把上游源码取到 upstream/（脚本按 UPSTREAM 文件里的 tag + commit 校验，防止 tag 被移动），再 docker build -t rallyvox-seat:0.6.1-seat25 .
# 换上游版本：改 UPSTREAM（tag + 完整 commit）→ 重新 fetch → 用 scripts/rebase-overlay.sh 三方合并 overlay/ → 重新核对 rallyvox-sfu 的 sha256 → 构建。
# 构建上下文 = 本目录：upstream/（上游源码，由 fetch-upstream.sh 取并校验 commit）、overlay/（我们覆盖的文件）。
# 与上游 Dockerfile 的区别只有三处：①源码来自 upstream/（不是 `FROM` 官方应用镜像）；②在 chmod 只读之前把 overlay/ 叠上去；③带本仓库的 LABEL。
# 上游：https://github.com/rallyvox/rallyvox （AGPL-3.0）。基础镜像 rust / node 仍是 Docker Hub 的通用镜像（按 digest 钉死见下）。
# rust:1-alpine（rustc 1.100.1，2026-11-25）按摘要钉死：同一份源码在这个工具链下编出的 rallyvox-sfu 与官方镜像里的逐字节相同（sha256 2954225981fd…）
FROM --platform=$BUILDPLATFORM rust@sha256:18f976945a72e7862f00f6aa3b3c96e4abb0db4316dbb098498b0eb1b936c915 AS sfu-builder
ARG TARGETARCH
ARG UPSTREAM_DIR=upstream
RUN apk add --no-cache musl-dev
RUN case "$TARGETARCH" in \
      amd64) arch=x86_64 ;; \
      arm64) arch=aarch64 ;; \
      *) echo "不支持的目标架构:$TARGETARCH(只支持 amd64 / arm64)" >&2; exit 1 ;; \
    esac \
    && target="$arch-unknown-linux-musl" && echo "export CARGO_BUILD_TARGET=$target" > /cross.env \
    && if [ "$arch" != "$(apk --print-arch)" ]; then \
         lower="$(echo "$target" | tr - _)" && upper="$(echo "$lower" | tr a-z A-Z)" \
         && apk add --no-cache clang llvm \
         && apk add --no-cache --root /sysroot --arch "$arch" --initdb --keys-dir "/usr/share/apk/keys/$arch" --repositories-file /etc/apk/repositories musl-dev \
         && rustup target add "$target" \
         && printf '%s\n' "export CC_$lower=clang" "export AR_$lower=llvm-ar" \
            "export CFLAGS_$lower='--target=$arch-alpine-linux-musl --sysroot=/sysroot'" "export CARGO_TARGET_${upper}_LINKER=rust-lld" >> /cross.env; \
       fi
WORKDIR /build/sfu
COPY ${UPSTREAM_DIR}/sfu/Cargo.toml ${UPSTREAM_DIR}/sfu/Cargo.lock ./
RUN . /cross.env && mkdir src && echo 'fn main() {}' > src/main.rs \
    && cargo build --release --locked --bin rallyvox-sfu
COPY ${UPSTREAM_DIR}/sfu/src ./src
RUN . /cross.env && touch src/main.rs \
    && cargo build --release --locked --bin rallyvox-sfu \
    && cp "target/$CARGO_BUILD_TARGET/release/rallyvox-sfu" /build/rallyvox-sfu

# node:24-alpine（Node 24.23.0）按摘要钉死
FROM node@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54
ARG UPSTREAM_DIR=upstream
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=7419 TMPDIR=/app/data DATA_FILE=/app/data/guild.json
COPY ${UPSTREAM_DIR}/package.json ${UPSTREAM_DIR}/server.mjs ${UPSTREAM_DIR}/store.mjs ${UPSTREAM_DIR}/LICENSE ./
COPY ${UPSTREAM_DIR}/server ./server
COPY ${UPSTREAM_DIR}/public ./public
COPY ${UPSTREAM_DIR}/plugins ./plugins
# 我们的覆盖文件叠在上游文件之上（在下面 chmod 只读之前，权限与上游一致）
COPY overlay/ ./
COPY --from=sfu-builder /build/rallyvox-sfu /usr/local/bin/rallyvox-sfu
RUN chmod a+rx /usr/local/bin/rallyvox-sfu && chmod -R a-w /app && mkdir -m 700 data && chown node:node data
USER node
EXPOSE 7419/tcp 3479-3486/udp
VOLUME ["/app/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:7419/api/state >/dev/null || exit 1
LABEL org.opencontainers.image.title="rallyvox-seat" \
      org.opencontainers.image.description="RallyVox v0.6.1 built from source (SFU compiled locally) with SeAT-authority overlay" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
CMD ["node", "--disable-warning=ExperimentalWarning", "server.mjs"]
