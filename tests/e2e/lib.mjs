// 真浏览器端到端测试的公共部分：拉起无头 Chrome（假麦克风）、记录所有 RTCPeerConnection、读 WebRTC 统计。
// 只用于自己的 RallyVox 实例（试验实例 / 自己的生产实例）。
// 环境变量：PLAYWRIGHT_PATH（playwright 包的路径，默认直接 require('playwright')）、CHROME_PATH（浏览器可执行文件，默认用 Playwright 自带的）、
//          FAKE_MIC_WAV（假麦克风循环播放的 WAV，见 mkwav.mjs；不给就是 Chrome 自带的滴声，会被应用的降噪当噪声压掉）。
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');

export async function launch({ wav = process.env.FAKE_MIC_WAV } = {}) {
  return chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
    headless: true,
    args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required',
      ...(wav ? [`--use-file-for-fake-audio-capture=${wav}`] : [])],
  });
}

// 应用把语音偏好存在 localStorage['echo-settings']：测试时关掉降噪 / 回声消除 / 自动增益，按键说话
const SETTINGS_HOOK = () => {
  localStorage.setItem('echo-settings', JSON.stringify({ mode: 'ptt', rnnoise: false, noiseSuppression: false, echoCancellation: false, autoGainControl: false }));
};

// 每个新页面都先注入：把页面里创建的 RTCPeerConnection 收集到 window.__pcs，便于之后取统计
const HOOK = () => {
  window.__pcs = [];
  const Native = window.RTCPeerConnection;
  window.RTCPeerConnection = function (...args) {
    const pc = new Native(...args);
    window.__pcs.push(pc);
    return pc;
  };
  window.RTCPeerConnection.prototype = Native.prototype;
};

export async function newPage(browser, origin, { permissions = ['microphone'], touch = false } = {}) {
  const context = await browser.newContext({ permissions, viewport: { width: 1280, height: 800 }, locale: 'zh-CN', ...(touch ? { hasTouch: true } : {}) });
  await context.grantPermissions(permissions, { origin });
  const page = await context.newPage();
  await page.addInitScript(SETTINGS_HOOK);
  await page.addInitScript(HOOK);
  page.on('pageerror', error => console.log('  [pageerror]', String(error.message).slice(0, 160)));
  return { context, page };
}

// 汇总 PeerConnection 的关键统计（SFU 模式下每个客户端只有一个）
export async function rtcSummary(page) {
  return page.evaluate(async () => {
    const pc = (window.__pcs || [])[0];
    if (!pc) return { pcs: 0 };
    const report = await pc.getStats();
    const out = { pcs: window.__pcs.length, connectionState: pc.connectionState, iceConnectionState: pc.iceConnectionState, dtls: null, rttMs: null, selected: null, outbound: { bytes: 0, packets: 0 }, inbound: { bytes: 0, packets: 0, streams: 0 } };
    let selectedId = null;
    report.forEach(stat => { if (stat.type === 'transport' && stat.selectedCandidatePairId) { selectedId = stat.selectedCandidatePairId; out.dtls = stat.dtlsState; } });
    report.forEach(stat => {
      if (stat.type === 'candidate-pair' && (stat.id === selectedId || stat.nominated || stat.selected)) {
        if (typeof stat.currentRoundTripTime === 'number') out.rttMs = Math.round(stat.currentRoundTripTime * 1000);
        const remote = report.get(stat.remoteCandidateId);
        out.selected = { state: stat.state, bytesSent: stat.bytesSent, bytesReceived: stat.bytesReceived, remote: remote ? `${remote.address || remote.ip}:${remote.port}` : null };
      }
      if (stat.type === 'outbound-rtp' && stat.kind === 'audio') { out.outbound.bytes += stat.bytesSent || 0; out.outbound.packets += stat.packetsSent || 0; }
      if (stat.type === 'inbound-rtp' && stat.kind === 'audio') { out.inbound.bytes += stat.bytesReceived || 0; out.inbound.packets += stat.packetsReceived || 0; out.inbound.streams += 1; }
    });
    return out;
  });
}

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
