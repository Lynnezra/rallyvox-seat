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
- `account-form.sh`（调 `account-form.mjs`）：「个人设置 → 账号与安全」表单各输入项（用户名 / 补绑邮箱 / 邮箱验证码 / 旧密码 / 新密码 / 保存 / 退出）与说明文字的显隐。要在**三种实例配置**下各跑一遍：全部开关关（基线，必须和上游一致）、只开 `EXTERNAL_PASSWORD_ONLY=1`（只有带外部身份且不是站长的账号被锁，手工账号不受影响）、再加邮箱验证（`SMTP_HOST` / `SMTP_FROM` / `SMTP_REQUIRE_VERIFY=1`，补绑邮箱区块只给还没邮箱的、不受管的账号）；用 `EXPECT_EXTERNAL_ONLY=0|1 EXPECT_VERIFY=0|1` 告诉脚本实例是哪种配置。手工账号用 `bootstrap.sh` 建的 `plainuser`（要在**没开**邮箱验证时注册，开了就要邮箱验证码），外部账号由脚本用 Bot 同步 + 设置密码接口建。
- `same-room.sh`（调 `same-room.mjs`）：两个普通成员同在一个频道，B 观察 A。核对：B 的成员面板里 A 只显示「在线」、A 反复进出频道的整个过程里也不闪出频道名；有人进出你所在的频道时播进出提示音（监视 `AudioContext.createOscillator`）；触屏界面（`RV_TOUCH=1`，`pointer: coarse`）的资料卡里有逐人音量条；自己的资料卡仍写着自己所在的频道；全程没有页面错误。**两种登录顺序都要跑**（`RV_FIRST=A` 与 `RV_FIRST=B`）——先连上事件流的人是服务端分桶里「第一个人」，按观看者打标的实现只会在这里露馅。
- `eve-avatar.sh`（调 `eve-avatar.mjs`）：EVE 主角色肖像当头像（实例需 `EVE_AVATAR=1 EVE_IMAGE_BASE=http://127.0.0.1:38561`）。建两个带 EVE 主角色的成员 A、B 与一个手工账号 C（复用 `plainuser`），B 登录后核对：成员面板里 A 与 B 自己的头像 `<img>` 的 `src` 以 `/files/eve-` 开头且真的加载出来了（`naturalWidth>0`）、C 的头像是首字母占位（没有 `<img>`）；B 打开自己的「编辑资料」：更换头像按钮不可见、提示是「头像由 SeAT 同步…」；C 打开「编辑资料」：按钮可见（没被误伤）；全程没有页面错误。
- `alert-forward-ui.sh`（调 `alert-forward-ui.mjs`）：作战通知「外推」改由 SeAT 转发的真浏览器验证。脚本自己用 `dev-instance.sh` 起两个一次性实例（一个 `ALERT_FORWARD=1`、一个不设）并各跑 `bootstrap.sh`；站长登录 → 打开「作战通知」→「发布」表单 → 核对「外推」勾选框：开转发时可见（实例没有任何 webhook）、不设时不可见；开转发的实例再勾上并发布，`GET /api/v1/alerts` 里出现它；全程没有页面错误。`node --check` / `bash -n` 已通过，真浏览器在真机上跑。
- `room-levels.sh`（调 `room-levels.mjs`）：三级频道（`ROOM_LEVELS=3`）的真浏览器验证。脚本自己用 `dev-instance.sh` 起两个一次性实例（一个 `ROOM_LEVELS=3`、一个不设）并各跑 `bootstrap.sh`；站长登录 → 右键顶级「添加子频道」→ 右键二级「添加子频道」→ 三级右键没有「添加子频道」；三级行的缩进（`padding-left`）比二级大 16px；「新建频道」对话框的上级下拉里没有三级频道；喊话目标菜单里有「含子频道」（`branch:`）项；两个不同军团下各建同名「会议室」都成功；默认两级实例只验证二级右键没有「添加子频道」；全程没有页面错误。`node --check` / `bash -n` 已通过，真浏览器在真机上跑。
- `../listen-max-sfu.sh`：频道单向监听（`LISTEN_MAX`）真实语音路由的**非浏览器** SFU 测试（同 `../branch-shout-sfu.sh` 的做法：SSE + `/api/room` 制造在线位置、解析 `voice-slots` 判断谁听得到谁）。需带 SFU 的实例，脚本自己 `bash -n` 已通过，真机在试验实例上跑。
- `dev-instance.sh`：起一个一次性的宿主实例（上游 `/app` + 本仓库 `overlay/`，假数据，只绑 127.0.0.1，不带 SFU），给不需要语音的真浏览器测试用（`eve-avatar.sh`、`account-form.sh`、`same-room.sh` 的非语音部分都可以）。`RV_BASE_APP=<上游 /app> ./dev-instance.sh <端口> <实例目录> [KEY=VALUE…]`，再 `RV_BASE=… RV_TEST_DIR=… OWNER_CODE=dev-owner-code-<端口> ../bootstrap.sh`。Chromium 缺系统库又没有 root 时：`apt-get download libnss3 libnspr4`，`dpkg -x` 解到 `~/.cache/rv-chromium-libs/root`，设 `LD_LIBRARY_PATH=~/.cache/rv-chromium-libs/root/usr/lib/x86_64-linux-gnu`（别放 /tmp，重启会丢）。
