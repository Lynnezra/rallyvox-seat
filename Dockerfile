# RallyVox「SeAT 权威版」：在上游官方镜像（v0.6.1，按 digest 钉住）上覆盖 17 个源文件，无编译步骤。
# 上游：https://github.com/rallyvox/rallyvox （AGPL-3.0）。本仓库的修改说明见 README.md，逐文件差异见 patches/。
# 构建：docker build -t rallyvox-seat:0.6.1-seat22 .
ARG UPSTREAM=ghcr.io/rallyvox/rallyvox@sha256:03993ab8db5cbe2f1a793f0eaadf18b71517f8cd5278002128f34fa705da7ce5
FROM ${UPSTREAM}
COPY overlay/ /app/
LABEL org.opencontainers.image.title="rallyvox-seat" \
      org.opencontainers.image.description="RallyVox v0.6.1 with SeAT-authority patches (Bot API: remove OW/VP/MA, orphan cleanup/adopt, groups, voice-logs, room access rules, local-only, role display names, member limit, group shout restricted to CA and above and visible only to the group, Bot-set member passwords, connection log with IP and client, superAdmin-only bot tokens, custom role display names, member channel-location privacy)" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
