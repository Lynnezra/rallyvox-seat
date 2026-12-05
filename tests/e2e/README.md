# 真浏览器语音端到端测试

用无头 Chrome（假麦克风）扮演两个成员：登录 → 自动进入接待频道并连上 SFU → 一方按住说话键(F7)，另一方应收到经 SFU 转发的音频；再反向做一次。
比 `../udp-probe.mjs` 多验证的是：真实浏览器的 ICE / DTLS / SRTP、SFU 转发、以及按入口主机名改写的候选地址（输出里的「SFU 候选」）。

```sh
# 一次性准备：playwright + chromium（缺系统库又没有 root 时，可 `apt-get download libnss3 libnspr4`，`dpkg -x` 解到本地目录后设 LD_LIBRARY_PATH）
npm i playwright && npx playwright install chromium
node mkwav.mjs speechlike.wav                       # 生成「像说话」的假麦克风音频（循环播放）

FAKE_MIC_WAV=$PWD/speechlike.wav \
RV_USER_A=… RV_PASS_A=… RV_USER_B=… RV_PASS_B=… \
node voice.mjs https://<入口主机名> ./shots          # 截图（登录后 / 连上后 / 说话时）存到 ./shots
```

- 账号密码走环境变量。两个账号须能进同一个频道（默认接待频道）；应用是单端登录，别让同一账号同时在别处登录。
- 只对自己的实例使用；会产生真实的登录与语音会话。
- 应用默认开着降噪（RNNoise），会把测试用的纯音当噪声压成静音，脚本已在 localStorage 里关掉；第一次按键只负责「自动开麦」，开好后再按住才开始说话，脚本按这个流程做。
- `rolenames.mjs`：核对「身份显示名」在网页上的实际显示（字典、成员面板的身份分组标题、「身份权限说明」）。先用 Bot API 设置名字（见 `../role-names.sh`），再：
  `RV_USER=… RV_PASS=… node rolenames.mjs <站点 URL> '{"owner":"总指挥","ma":"mumble管理"}' ./shots`（第二个参数是期望的「身份 id → 名字」，用站长账号登录）。
- 输出里「发出 +N B / 收到 +N B」两边应当一致（SFU 逐包转发）；整个断言失败时退出码为 1。
- `groupshout.sh`（调 `groupshout.mjs`）：组内喊话的真浏览器验证，三个浏览器——发言者（CA，持有甲组）、同组但在另一个频道的听众、与发言者同频道但不在甲组的路人。断言：听众收到音频（>2000 B）、路人收不到（<1500 B）；听众界面上显示「权限组 / 组名」，路人界面上看不到。脚本自己建权限组与成员并在结束时移出；需先在试验实例上跑过 `../bootstrap.sh`，并设 `FAKE_MIC_WAV`（同上）。
- `profile-conn.sh`（调 `profile-conn.mjs`）：seat12 的「资料卡连接信息」真浏览器验证——普通成员登录进语音（服务端记下 IP 与客户端），站长点开其资料卡能看到「连接 IP · 浏览器 · 系统」折叠栏和最近记录，站长自己的资料卡没有，普通成员看不到别人的（直接请求也是 403、状态快照里没有 IP），并核对网页前端每个 `/api` 请求都带 `X-RallyVox-Client: web`。需要实例 `CONNECTION_LOG=1`；账号由脚本用 Bot API 建（含新的「设置密码」接口）并在结束时移出。
