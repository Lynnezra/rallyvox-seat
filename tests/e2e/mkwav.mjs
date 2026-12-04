// 生成 12 秒、48kHz、单声道、16bit 的「像说话」的测试音：基频 180Hz + 谐波，音节速率(4Hz)幅度调制，-8 dBFS
import { writeFileSync } from 'node:fs';
const rate = 48000, secs = 12, n = rate * secs;
const buf = Buffer.alloc(44 + n * 2);
buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
for (let i = 0; i < n; i++) {
  const t = i / rate;
  const f0 = 180 + 25 * Math.sin(2 * Math.PI * 0.7 * t);                     // 缓慢起伏的音高
  const voiced = [1, 0.6, 0.45, 0.3, 0.2].reduce((sum, a, k) => sum + a * Math.sin(2 * Math.PI * f0 * (k + 1) * t), 0) / 2.6;
  const syllable = 0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t);              // 4Hz 音节包络
  const sample = Math.max(-1, Math.min(1, voiced * syllable * 0.4)) * 32767;
  buf.writeInt16LE(Math.round(sample), 44 + i * 2);
}
writeFileSync(process.argv[2], buf);
console.log('已生成', process.argv[2], (buf.length / 1024).toFixed(0) + ' KB');
