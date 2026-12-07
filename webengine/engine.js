// W-StudioX tarayıcı ses motoru. Mac'teki Swift motorunun yerine geçer; arayüzle aynı komut/olay dilini konuşur.
// Windows ve Mac'te Chrome / Edge ile çalışır. Ses işleme Web Audio + AudioWorklet ile bu bilgisayarda yapılır.
import { kv, files, deleteProject, persist } from './store.js';

const BASE = new URL('.', import.meta.url).href;

// ---------------------------------------------------------------- olaylar
const listeners = new Set();
export const onEmit = (fn) => listeners.add(fn);
export function emit(o) { for (const l of listeners) { try { l(o); } catch (e) { console.error(e); } } }
export function toast(message, level = 'info') { emit({ type: 'toast', level, message }); }

// ---------------------------------------------------------------- varsayılanlar
const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const dbToLin = (db) => Math.pow(10, db / 20);
export const newId = () => Math.random().toString(16).slice(2, 10);
const trackColors = ['#e0a458', '#7fb7a4', '#c97b84', '#8fa6d6', '#b8a1d9', '#d6c27a', '#79b4d1', '#d18f6a'];

export const TUNE_DEF = { on: false, key: 0, scale: 'minor', speed: 0, humanize: 0, flex: 0, vibrato: 0, formant: 0, preserve: true, transpose: 0,
  mix: 100, input: 'tenor', vibDepth: 0, vibRate: 5.5, vibDelay: 300, classic: true };
const GATE_DEF = { on: false, threshold: -50, range: 40, attack: 1, hold: 60, release: 150 };
const DEESS_DEF = { on: false, freq: 6500, threshold: -30, range: 8, listen: false };
const fxClean = () => ({
  eq: { on: false, lowCut: 80, lowGain: 0, midFreq: 2500, midGain: 0, highGain: 0 },
  comp: { on: false, threshold: -18, makeup: 4, speed: 'medium' },
  reverb: { on: false, room: 'plate', mix: 18 },
  delay: { on: false, time: 0.25, feedback: 25, mix: 12 },
  tune: clone(TUNE_DEF), gate: clone(GATE_DEF), deess: clone(DEESS_DEF),
});
const PRESETS = {
  clean: () => fxClean(),
  rap: () => ({ eq: { on: true, lowCut: 100, lowGain: -1, midFreq: 3000, midGain: 2.5, highGain: 3 }, comp: { on: true, threshold: -20, makeup: 6, speed: 'fast' },
    reverb: { on: true, room: 'plate', mix: 10 }, delay: { on: true, time: 0.18, feedback: 15, mix: 8 } }),
  pop: () => ({ eq: { on: true, lowCut: 90, lowGain: 0, midFreq: 4000, midGain: 2, highGain: 4 }, comp: { on: true, threshold: -18, makeup: 5, speed: 'medium' },
    reverb: { on: true, room: 'hall', mix: 22 }, delay: { on: true, time: 0.33, feedback: 25, mix: 12 } }),
  backing: () => ({ eq: { on: true, lowCut: 200, lowGain: -3, midFreq: 2500, midGain: -2, highGain: 2 }, comp: { on: true, threshold: -24, makeup: 4, speed: 'medium' },
    reverb: { on: true, room: 'bighall', mix: 35 }, delay: { on: false, time: 0.25, feedback: 25, mix: 12 } }),
  beat: () => ({ eq: { on: false, lowCut: 0, lowGain: 0, midFreq: 2500, midGain: 0, highGain: 0 }, comp: { on: true, threshold: -10, makeup: 1, speed: 'slow' },
    reverb: { on: false, room: 'plate', mix: 18 }, delay: { on: false, time: 0.25, feedback: 25, mix: 12 } }),
};
const MASTER_CLEAN = { eqOn: false, low: 0, midFreq: 300, mid: 0, high: 0, compOn: false, glue: 30, speed: 'medium', limOn: false, loud: 4, ceiling: -1, target: -14, gain: 0 };
const BUS_DEF = { revRoom: 'plate', revPre: 20, revCut: 250, revVol: 0.8, revMute: false, dlyTime: '1/8.', dlyFeedback: 30, dlyTone: 6000, dlyVol: 0.7, dlyMute: false };
const SETTINGS_DEF = { recordBuffer: 128, mixBuffer: 1024, latencyOffsetMs: 0, autoSwitch: true, lastProject: null, sampleRate: null, inputUID: null, outputUID: null };

function fullFX(fx) {
  const d = fxClean(), o = fx ? clone(fx) : {};
  for (const k of Object.keys(d)) o[k] = { ...d[k], ...(o[k] || {}) };
  return o;
}
const makeTrack = (name, index) => ({ id: newId(), name, color: trackColors[index % trackColors.length], volume: 0.8, pan: 0, mute: false, solo: false,
  armed: false, monitor: true, input: 0, stereo: false, clips: [], fx: fxClean() });

export function folderName(name) {
  const map = { ç: 'c', Ç: 'C', ğ: 'g', Ğ: 'G', ı: 'i', İ: 'I', ö: 'o', Ö: 'O', ş: 's', Ş: 'S', ü: 'u', Ü: 'U' };
  let s = [...name].map((ch) => map[ch] ?? ch).join('');
  s = s.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return s || 'Sarki';
}
export function tuneMinHz(input) { return input === 'soprano' ? 150 : input === 'low' ? 70 : input === 'bass' ? 50 : 95; }
export function tuneLatency(input, sr) { const pmax = Math.ceil(sr / tuneMinHz(input)) + 2; return Math.floor(pmax * 3.6) + 48; }
const trackLatency = (t, sr) => (t.fx?.tune?.on ? tuneLatency(t.fx.tune.input || 'tenor', sr) / sr : 0);

const AUTO_PARAMS = ['volume', 'pan', 'reverb', 'delay', 'sendRev', 'sendDly'];
function autoValue(pts, t) {
  if (!pts?.length) return null;
  if (t <= pts[0].t) return pts[0].v;
  for (let i = 1; i < pts.length; i++) if (pts[i].t >= t) {
    const a = pts[i - 1], b = pts[i], k = b.t - a.t > 1e-9 ? (t - a.t) / (b.t - a.t) : 1;
    return a.v + (b.v - a.v) * k;
  }
  return pts[pts.length - 1].v;
}
export function delaySeconds(s, bpm) {
  const beat = 60 / clamp(bpm, 30, 300);
  const map = { '1/2': 2, '1/4': 1, '1/4.': 1.5, '1/4t': 2 / 3, '1/8': 0.5, '1/8.': 0.75, '1/8t': 1 / 3, '1/16': 0.25 };
  if (map[s] != null) return clamp(beat * map[s], 0.01, 2);
  if (!isNaN(Number(s))) return clamp(Number(s) / 1000, 0.01, 2);
  return beat * 0.75;
}

// ---------------------------------------------------------------- ses yüksekliği
export class Loudness {
  constructor() { this.reset(); }
  reset() { this.blocks = []; this.gated = []; this.peak = 0; }
  static lufs(p) { return p > 0 ? -0.691 + 10 * Math.log10(p) : -100; }
  addBlock(p) {
    this.blocks.push(p);
    if (this.blocks.length > 30) this.blocks.shift();
    if (this.blocks.length >= 4) {
      const m = this.blocks.slice(-4).reduce((a, b) => a + b, 0) / 4;
      if (Loudness.lufs(m) > -70) this.gated.push(m);
    }
  }
  get momentary() { return this.blocks.length >= 4 ? Loudness.lufs(this.blocks.slice(-4).reduce((a, b) => a + b, 0) / 4) : -100; }
  get shortTerm() { return this.blocks.length ? Loudness.lufs(this.blocks.reduce((a, b) => a + b, 0) / this.blocks.length) : -100; }
  get integrated() {
    if (!this.gated.length) return -100;
    const ung = Loudness.lufs(this.gated.reduce((a, b) => a + b, 0) / this.gated.length);
    const kept = this.gated.filter((p) => Loudness.lufs(p) > ung - 10);
    return kept.length ? Loudness.lufs(kept.reduce((a, b) => a + b, 0) / kept.length) : ung;
  }
}
/// Biquad (analiz için, çift duyarlıklı)
export class BQ {
  constructor(c) { [this.b0, this.b1, this.b2, this.a1, this.a2] = c; this.z1 = 0; this.z2 = 0; }
  run(x) { const y = this.b0 * x + this.z1; this.z1 = this.b1 * x - this.a1 * y + this.z2; this.z2 = this.b2 * x - this.a2 * y; return y; }
  static lp(f, sr, q = 0.707) { const w = 2 * Math.PI * f / sr, al = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + al; return new BQ([(1 - c) / 2 / a0, (1 - c) / a0, (1 - c) / 2 / a0, -2 * c / a0, (1 - al) / a0]); }
  static hp(f, sr, q = 0.707) { const w = 2 * Math.PI * f / sr, al = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + al; return new BQ([(1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0, -2 * c / a0, (1 - al) / a0]); }
  static kShelf(sr) {
    const f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
    const K = Math.tan(Math.PI * f0 / sr), Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416), a0 = 1 + K / Q + K * K;
    return new BQ([(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0]);
  }
  static kHigh(sr) { const f0 = 38.13547087602444, Q = 0.5003270373238773, K = Math.tan(Math.PI * f0 / sr), d = 1 + K / Q + K * K; return new BQ([1, -2, 1, 2 * (K * K - 1) / d, (1 - K / Q + K * K) / d]); }
}
/// Bir AudioBuffer'ın ses yüksekliği ölçümü (dışa aktarma / analiz)
export function measureBuffer(buf, from = 0, to = buf.length) {
  const sr = buf.sampleRate, chs = Math.min(2, buf.numberOfChannels), L = new Loudness();
  const f1 = [BQ.kShelf(sr), BQ.kShelf(sr)], f2 = [BQ.kHigh(sr), BQ.kHigh(sr)];
  const blockN = Math.max(1, Math.round(sr / 10));
  const data = [...Array(chs)].map((_, c) => buf.getChannelData(c));
  let acc = 0, fill = 0, peak = 0;
  for (let i = from; i < to; i++) {
    for (let c = 0; c < chs; c++) {
      const x = data[c][i], a = Math.abs(x);
      if (a > peak) peak = a;
      const y = f2[c].run(f1[c].run(x)); acc += y * y;
    }
    if (++fill >= blockN) { L.addBlock((chs === 1 ? acc * 2 : acc) / blockN); acc = 0; fill = 0; }
  }
  L.peak = peak;
  return L;
}

// ---------------------------------------------------------------- dosya yardımcıları
export function encodeWav(chans, sr, bits = 24) {
  const n = chans[0].length, ch = chans.length, bps = bits / 8;
  const buf = new ArrayBuffer(44 + n * ch * bps), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * ch * bps, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, bits === 32 ? 3 : 1, true); v.setUint16(22, ch, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * ch * bps, true); v.setUint16(32, ch * bps, true); v.setUint16(34, bits, true);
  w(36, 'data'); v.setUint32(40, n * ch * bps, true);
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) {
    let x = chans[c][i];
    if (bits === 32) { v.setFloat32(o, x, true); o += 4; continue; }
    x = x > 1 ? 1 : x < -1 ? -1 : x;
    if (bits === 16) { v.setInt16(o, Math.round(x * 32767), true); o += 2; }
    else { const s = Math.round(x * 8388607); v.setUint8(o, s & 255); v.setUint8(o + 1, (s >> 8) & 255); v.setUint8(o + 2, (s >> 16) & 255); o += 3; }
  }
  return new Blob([buf], { type: 'audio/wav' });
}
export function computePeaks(buf) {
  const rate = 200, block = Math.max(1, Math.floor(buf.sampleRate / rate));
  const chs = [...Array(buf.numberOfChannels)].map((_, c) => buf.getChannelData(c));
  const peaks = [];
  for (let s = 0; s < buf.length; s += block) {
    let m = 0;
    const e = Math.min(buf.length, s + block);
    for (const d of chs) for (let i = s; i < e; i++) { const a = d[i] < 0 ? -d[i] : d[i]; if (a > m) m = a; }
    peaks.push(Math.round(Math.min(1, m) * 255));
  }
  return { rate, peaks };
}
export function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

// ---------------------------------------------------------------- reverb darbe tepkisi
const ROOMS = { room: [0.45, 0.55, 0.004], studio: [0.8, 0.5, 0.008], plate: [1.5, 0.9, 0.001], hall: [1.9, 0.45, 0.018], bighall: [2.7, 0.4, 0.025], cathedral: [4.6, 0.33, 0.035] };
const irCache = new Map();
function makeIR(ctx, room) {
  const key = room + ':' + ctx.sampleRate;
  if (irCache.has(key)) return irCache.get(key);
  const [rt, bright, pre] = ROOMS[room] || ROOMS.plate, sr = ctx.sampleRate;
  const len = Math.floor(sr * (rt * 1.1 + pre)), b = ctx.createBuffer(2, len, sr);
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x3fffffff - 1; };
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    let lp = 0;
    const p0 = Math.floor(pre * sr);
    for (let i = p0; i < len; i++) {
      const t = (i - p0) / sr, env = Math.exp(-6.9 * t / rt);
      // zamanla koyulaşan ses (yüksek frekanslar daha çabuk söner)
      const k = clamp(bright * Math.exp(-t * 2.2 / rt) + 0.04, 0.03, 0.98);
      lp += (rnd() - lp) * k;
      d[i] = lp * env * (t < 0.006 ? t / 0.006 : 1);
    }
  }
  irCache.set(key, b);
  return b;
}

// ---------------------------------------------------------------- ses grafiği
function wetDry(ctx) {
  const inp = ctx.createGain(), out = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain();
  inp.connect(dry).connect(out); wet.connect(out);
  return { inp, out, dry, wet };
}
const setP = (p, v, ctx, live) => { if (live && ctx.state === 'running') p.setTargetAtTime(v, ctx.currentTime, 0.015); else p.value = v; };
const compRatio = (headroom) => clamp(1 + 22 / Math.max(1, headroom), 1.5, 20);
/// Tarayıcının DynamicsCompressor'ı kendiliğinden kazanç ekler (Web Audio şartnamesi): bunu geri al
function autoMakeup(thresholdDb, kneeDb, ratio) {
  const lin = (d) => Math.pow(10, d / 20), db = (x) => 20 * Math.log10(x);
  const lt = lin(thresholdDb), ktDb = thresholdDb + kneeDb, kt = lin(ktDb);
  const knee = (x, k) => (x < lt ? x : lt + (1 - Math.exp(-k * (x - lt))) / k);
  const slope = (x, k) => { const x2 = x * 1.001; return (db(knee(x2, k)) - db(knee(x, k))) / (db(x2) - db(x)); };
  let lo = 0.1, hi = 10000, k = 5;
  for (let i = 0; i < 60; i++) { k = Math.sqrt(lo * hi); if (slope(kt, k) > 1 / ratio) lo = k; else hi = k; }
  const yk = db(knee(kt, k));
  const full = lin(yk + (0 - ktDb) / ratio);
  return Math.pow(1 / full, 0.6);
}

class TrackChain {
  constructor(ctx, master, bus, live) {
    this.ctx = ctx; this.live = live;
    this.sum = ctx.createGain();
    this.pre = new AudioWorkletNode(ctx, 'wsx-vox', { outputChannelCount: [2], processorOptions: { post: false } });
    // EQ
    this.eq = wetDry(ctx);
    this.f = [ctx.createBiquadFilter(), ctx.createBiquadFilter(), ctx.createBiquadFilter(), ctx.createBiquadFilter()];
    this.f[0].type = 'highpass'; this.f[1].type = 'lowshelf'; this.f[1].frequency.value = 120;
    this.f[2].type = 'peaking'; this.f[2].Q.value = 1.15; this.f[3].type = 'highshelf'; this.f[3].frequency.value = 9000;
    this.eq.inp.connect(this.f[0]).connect(this.f[1]).connect(this.f[2]).connect(this.f[3]).connect(this.eq.wet);
    // kompresör
    this.cm = wetDry(ctx);
    this.comp = ctx.createDynamicsCompressor(); this.comp.knee.value = 6;
    this.makeup = ctx.createGain();
    this.cm.inp.connect(this.comp).connect(this.makeup).connect(this.cm.wet);
    this.post = new AudioWorkletNode(ctx, 'wsx-vox', { outputChannelCount: [2], processorOptions: { post: true } });
    // delay
    this.dl = wetDry(ctx);
    this.dNode = ctx.createDelay(2.5); this.dLP = ctx.createBiquadFilter(); this.dLP.frequency.value = 7000; this.dFB = ctx.createGain();
    this.dl.inp.connect(this.dNode).connect(this.dLP); this.dLP.connect(this.dFB).connect(this.dNode); this.dLP.connect(this.dl.wet);
    // reverb
    this.rv = wetDry(ctx);
    this.conv = ctx.createConvolver(); this.room = '';
    this.rv.inp.connect(this.conv).connect(this.rv.wet);
    // ses / pan / gönderimler
    this.vol = ctx.createGain(); this.pan = ctx.createStereoPanner();
    this.sum.connect(this.pre).connect(this.eq.inp); this.eq.out.connect(this.cm.inp); this.cm.out.connect(this.post);
    this.post.connect(this.dl.inp); this.dl.out.connect(this.rv.inp); this.rv.out.connect(this.vol).connect(this.pan);
    this.pan.connect(master.bus);
    this.sendR = ctx.createGain(); this.sendD = ctx.createGain(); this.sendR.gain.value = 0; this.sendD.gain.value = 0;
    this.pan.connect(this.sendR).connect(bus.revIn); this.pan.connect(this.sendD).connect(bus.dlyIn);
    if (live) { this.anal = ctx.createAnalyser(); this.anal.fftSize = 2048; this.pan.connect(this.anal); this.abuf = new Float32Array(2048); }
    this.gr = 0; this.gateGR = 0; this.deessGR = 0;
    this.pre.port.onmessage = (e) => this.onVox(e.data);
    this.post.port.onmessage = (e) => this.onVox(e.data);
    this.pitchLog = [];
  }
  onVox(d) {
    if ('gateGR' in d) this.gateGR = d.gateGR;
    if ('deessGR' in d) this.deessGR = d.deessGR;
    if (d.pitch) for (const p of d.pitch) this.pitchLog.push(p);
    if (this.pitchLog.length > 1200) this.pitchLog.splice(0, this.pitchLog.length - 1200);
  }
  apply(fx0, sr) {
    const fx = fullFX(fx0), ctx = this.ctx, L = this.live;
    const e = fx.eq;
    this.f[0].frequency.value = Math.max(20, e.lowCut || 20);
    this.f[0].Q.value = 0.707;
    if ((e.lowCut || 0) < 20) this.f[0].frequency.value = 10;
    setP(this.f[1].gain, e.lowGain, ctx, L); setP(this.f[2].frequency, e.midFreq, ctx, L); setP(this.f[2].gain, e.midGain, ctx, L); setP(this.f[3].gain, e.highGain, ctx, L);
    setP(this.eq.wet.gain, e.on ? 1 : 0, ctx, L); setP(this.eq.dry.gain, e.on ? 0 : 1, ctx, L);
    const c = fx.comp;
    const [atk, rel] = c.speed === 'fast' ? [0.002, 0.08] : c.speed === 'slow' ? [0.03, 0.3] : [0.01, 0.15];
    this.comp.threshold.value = clamp(c.threshold, -100, 0); this.comp.ratio.value = compRatio(5);
    this.comp.attack.value = atk; this.comp.release.value = rel;
    setP(this.makeup.gain, dbToLin(c.makeup) / autoMakeup(this.comp.threshold.value, this.comp.knee.value, this.comp.ratio.value), ctx, L);
    setP(this.cm.wet.gain, c.on ? 1 : 0, ctx, L); setP(this.cm.dry.gain, c.on ? 0 : 1, ctx, L);
    this.compOn = c.on;
    const d = fx.delay;
    setP(this.dNode.delayTime, clamp(d.time, 0.01, 2), ctx, L); setP(this.dFB.gain, clamp(d.feedback, 0, 90) / 100, ctx, L);
    this.dOn = d.on; this.dMix = d.mix;
    const r = fx.reverb;
    if (this.room !== r.room) { this.conv.buffer = makeIR(ctx, r.room); this.room = r.room; }
    this.rOn = r.on; this.rMix = r.mix;
    this.setDelayMix(d.mix); this.setRevMix(r.mix);
    const t = fx.tune, g = fx.gate, ds = fx.deess;
    this.pre.port.postMessage({ gate: g, tune: t, lat: t.on ? tuneLatency(t.input || 'tenor', sr) : 0 });
    this.post.port.postMessage({ deess: ds });
  }
  setDelayMix(m) { const ctx = this.ctx, on = this.dOn; setP(this.dl.wet.gain, on ? m / 100 : 0, ctx, this.live); setP(this.dl.dry.gain, on ? 1 - m / 100 : 1, ctx, this.live); }
  setRevMix(m) { const ctx = this.ctx, on = this.rOn; setP(this.rv.wet.gain, on ? m / 100 : 0, ctx, this.live); setP(this.rv.dry.gain, on ? 1 - m / 100 : 1, ctx, this.live); }
  peak() {
    if (!this.anal) return 0;
    this.anal.getFloatTimeDomainData(this.abuf);
    let m = 0; for (const v of this.abuf) { const a = v < 0 ? -v : v; if (a > m) m = a; }
    return m;
  }
}

class BusChain {
  constructor(ctx, master) {
    this.ctx = ctx;
    this.revIn = ctx.createGain(); this.revPre = ctx.createDelay(0.5); this.revHP = ctx.createBiquadFilter(); this.revHP.type = 'highpass';
    this.revLP = ctx.createBiquadFilter(); this.revLP.frequency.value = 9000; this.rev = ctx.createConvolver(); this.revOut = ctx.createGain(); this.room = '';
    this.revIn.connect(this.revPre).connect(this.revHP).connect(this.revLP).connect(this.rev).connect(this.revOut).connect(master.bus);
    this.dlyIn = ctx.createGain(); this.dly = ctx.createDelay(2.5); this.dlyLP = ctx.createBiquadFilter(); this.dlyFB = ctx.createGain(); this.dlyOut = ctx.createGain();
    this.dlyIn.connect(this.dly).connect(this.dlyLP); this.dlyLP.connect(this.dlyFB).connect(this.dly); this.dlyLP.connect(this.dlyOut).connect(master.bus);
  }
  apply(b0, bpm) {
    const b = { ...BUS_DEF, ...(b0 || {}) };
    this.revPre.delayTime.value = clamp(b.revPre / 1000, 0, 0.25);
    this.revHP.frequency.value = b.revCut < 21 ? 10 : b.revCut;
    if (this.room !== b.revRoom) { this.rev.buffer = makeIR(this.ctx, b.revRoom); this.room = b.revRoom; }
    this.revOut.gain.value = b.revMute ? 0 : b.revVol;
    this.dly.delayTime.value = delaySeconds(b.dlyTime, bpm);
    this.dlyFB.gain.value = clamp(b.dlyFeedback, 0, 90) / 100;
    this.dlyLP.frequency.value = clamp(b.dlyTone, 500, 18000);
    this.dlyOut.gain.value = b.dlyMute ? 0 : b.dlyVol;
  }
}

class MasterChain {
  constructor(ctx, dest) {
    this.ctx = ctx;
    this.bus = ctx.createGain(); this.trim = ctx.createGain();
    this.eq = wetDry(ctx);
    this.f = [ctx.createBiquadFilter(), ctx.createBiquadFilter(), ctx.createBiquadFilter()];
    this.f[0].type = 'lowshelf'; this.f[0].frequency.value = 100; this.f[1].type = 'peaking'; this.f[1].Q.value = 1.41;
    this.f[2].type = 'highshelf'; this.f[2].frequency.value = 10000;
    this.eq.inp.connect(this.f[0]).connect(this.f[1]).connect(this.f[2]).connect(this.eq.wet);
    this.cm = wetDry(ctx); this.comp = ctx.createDynamicsCompressor(); this.comp.knee.value = 8; this.makeup = ctx.createGain();
    this.cm.inp.connect(this.comp).connect(this.makeup).connect(this.cm.wet);
    this.lim = new AudioWorkletNode(ctx, 'wsx-lim', { outputChannelCount: [2] });
    this.suite = new AudioWorkletNode(ctx, 'wsx-suite', { outputChannelCount: [2] });
    this.out = ctx.createGain();
    this.bus.connect(this.trim).connect(this.eq.inp); this.eq.out.connect(this.cm.inp); this.cm.out.connect(this.lim).connect(this.suite).connect(this.out).connect(dest);
    this.limGR = 0; this.suiteM = null;
    this.lim.port.onmessage = (e) => { this.limGR = e.data.gr; };
    this.suite.port.onmessage = (e) => { this.suiteM = e.data; };
    this.compOn = false;
  }
  apply(m0, master, enabled = true) {
    const m = { ...MASTER_CLEAN, ...(m0 || {}) };
    this.bus.gain.value = master;
    this.f[0].gain.value = m.low; this.f[1].frequency.value = m.midFreq; this.f[1].gain.value = m.mid; this.f[2].gain.value = m.high;
    const eqOn = enabled && m.eqOn;
    this.eq.wet.gain.value = eqOn ? 1 : 0; this.eq.dry.gain.value = eqOn ? 0 : 1;
    const g = clamp(m.glue, 0, 100) / 100;
    const [atk, rel] = m.speed === 'fast' ? [0.005, 0.1] : m.speed === 'slow' ? [0.05, 0.4] : [0.02, 0.2];
    this.comp.threshold.value = -24 * g; this.comp.ratio.value = compRatio(14 - 9 * g); this.comp.attack.value = atk; this.comp.release.value = rel;
    this.makeup.gain.value = dbToLin(4 * g) / autoMakeup(this.comp.threshold.value, this.comp.knee.value, this.comp.ratio.value);
    this.compOn = enabled && m.compOn;
    this.cm.wet.gain.value = this.compOn ? 1 : 0; this.cm.dry.gain.value = this.compOn ? 0 : 1;
    const limOn = enabled && m.limOn;
    this.trim.gain.value = dbToLin(limOn ? clamp(m.gain ?? 0, -12, 24) : 0);
    this.lim.port.postMessage({ on: limOn, pre: clamp(m.loud, 0, 18) });
    this.out.gain.value = limOn ? dbToLin(Math.min(0, m.ceiling)) : 1;
  }
  applySuite(s, enabled = true) { this.suite.port.postMessage({ settings: s ?? null, enabled }); }
  get gainReduction() { return this.compOn ? this.comp.reduction : 0; }
}

/// Bir bağlamda (canlı ya da çevrimdışı) bütün çalma grafiğini kurar
function buildGraph(ctx, proj, dest, { live = false } = {}) {
  const g = { ctx, chains: new Map(), lat: new Map(), pdc: 0 };
  g.master = new MasterChain(ctx, dest);
  g.bus = new BusChain(ctx, g.master);
  g.bus.apply(proj.bus, proj.bpm ?? 90);
  for (const t of proj.tracks) g.lat.set(t.id, trackLatency(t, ctx.sampleRate));
  g.pdc = Math.max(0, ...g.lat.values());
  for (const t of proj.tracks) {
    const ch = new TrackChain(ctx, g.master, g.bus, live);
    ch.apply(t.fx, ctx.sampleRate);
    g.chains.set(t.id, ch);
  }
  return g;
}

/// Kanal sesi / pan / gönderim / efekt miktarı (otomasyon dahil)
function applyAutomation(g, proj, pos, only = null, when = null) {
  const anySolo = proj.tracks.some((t) => t.solo);
  const ctx = g.ctx;
  const set = (p, v) => { if (when != null) p.setValueAtTime(v, when); else setP(p, v, ctx, true); };
  for (const t of proj.tracks) {
    const ch = g.chains.get(t.id);
    if (!ch) continue;
    const audible = only ? t.id === only : (!t.mute && (!anySolo || t.solo));
    const a = (t.autoOn ?? true) ? (t.auto || {}) : {};
    const v = autoValue(a.volume, pos);
    set(ch.vol.gain, !audible ? 0 : v != null ? (v <= -59.9 ? 0 : dbToLin(v)) : t.volume);
    const p = autoValue(a.pan, pos);
    set(ch.pan.pan, clamp(p ?? t.pan, -1, 1));
    const rv = autoValue(a.reverb, pos), dv = autoValue(a.delay, pos);
    const fx = fullFX(t.fx);
    const rm = clamp(rv ?? fx.reverb.mix, 0, 100), dm = clamp(dv ?? fx.delay.mix, 0, 100);
    const ron = fx.reverb.on, don = fx.delay.on;
    set(ch.rv.wet.gain, ron ? rm / 100 : 0); set(ch.rv.dry.gain, ron ? 1 - rm / 100 : 1);
    set(ch.dl.wet.gain, don ? dm / 100 : 0); set(ch.dl.dry.gain, don ? 1 - dm / 100 : 1);
    set(ch.sendR.gain, clamp(autoValue(a.sendRev, pos) ?? t.sends?.rev ?? 0, 0, 1));
    set(ch.sendD.gain, clamp(autoValue(a.sendDly, pos) ?? t.sends?.dly ?? 0, 0, 1));
  }
}
const hasAuto = (proj) => proj.tracks.some((t) => (t.autoOn ?? true) && Object.values(t.auto || {}).some((p) => p?.length));

/// Üst üste binen kliplerde sonradan eklenen (son take) duyulur.
function segments(t) {
  const active = t.clips.filter((c) => !c.muted), out = [];
  active.forEach((c, i) => {
    let ivs = [[c.start, c.start + c.length]];
    for (const later of active.slice(i + 1)) {
      const a = later.start, b = later.start + later.length;
      ivs = ivs.flatMap(([x, y]) => {
        if (b <= x || a >= y) return [[x, y]];
        const r = [];
        if (a > x) r.push([x, a]);
        if (b < y) r.push([b, y]);
        return r;
      });
    }
    for (const [x, y] of ivs) if (y - x > 0.001) out.push([c, x, y]);
  });
  return out;
}
const songEndOf = (p) => Math.max(0, ...p.tracks.flatMap((t) => t.clips.filter((c) => !c.muted).map((c) => c.start + c.length)));
const smooth = (g) => { g = clamp(g, 0, 1); return g * g * (3 - 2 * g); };

/// Bir klip parçasını çal: [s, e) şarkı zamanı, `at` bağlam zamanında
function playPiece(ctx, buf, c, s, e, at, dest, list) {
  if (!buf) return;
  const off = c.offset + (s - c.start), dur = e - s;
  if (off >= buf.duration || dur <= 0.0005) return;
  const src = ctx.createBufferSource(); src.buffer = buf;
  const gn = ctx.createGain(), base = dbToLin(clamp(c.gain ?? 0, -40, 24));
  gn.gain.value = base;
  const fi = Math.max(0, c.fadeIn || 0), fo = Math.max(0, c.fadeOut || 0), ce = c.start + c.length;
  const curve = (a, b) => {
    if (b - a < 0.002) return;
    const n = Math.max(2, Math.ceil((b - a) * 400)), arr = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = a + (b - a) * i / (n - 1);
      let k = 1;
      if (fi > 0) k = Math.min(k, (t - c.start) / fi);
      if (fo > 0) k = Math.min(k, (ce - t) / fo);
      arr[i] = base * smooth(k);
    }
    gn.gain.setValueCurveAtTime(arr, at + (a - s), b - a);
  };
  if (fi > 0 && s < c.start + fi) { const b = Math.min(e, c.start + fi); gn.gain.setValueAtTime(base * smooth((s - c.start) / fi), at); curve(s, b); }
  if (fo > 0 && e > ce - fo) { const a = Math.max(s, ce - fo, fi > 0 ? Math.min(e, c.start + fi) : s); if (a < e) curve(a, e); }
  src.connect(gn).connect(dest);
  src.start(Math.max(at, ctx.currentTime), off + Math.max(0, ctx.currentTime - at), dur);
  list?.push(src);
  src.onended = () => { try { gn.disconnect(); } catch {} };
}

// ---------------------------------------------------------------- motor
class Studio {
  constructor() {
    this.settings = { ...SETTINGS_DEF };
    this.project = { name: 'Yeni Şarkı', master: 1, tracks: [] };
    this.folder = 'Ilk-Sarki';
    this.projList = [];
    this.ctx = null; this.graph = null; this.ready = false;
    this.buffers = new Map(); this.loading = new Map();
    this.playing = false; this.recording = false; this.position = 0; this.startPos = 0; this.returnPos = 0;
    this.t0 = 0; this.runLoop = null; this.audioIter = 0; this.clickIter = 0; this.clickK = 0; this.clickOn = false; this.countInEnd = -Infinity;
    this.sources = []; this.clickSources = [];
    this.undoStack = []; this.redoStack = []; this.lastUndoKey = ''; this.lastUndoTime = 0;
    this.analyzing = false; this.engineError = null;
    this.stream = null; this.inSrc = null; this.recNode = null; this.monGain = null;
    this.hasInput = false; this.inputChannels = 0; this.inChannels = 1; this.mic = 'unknown';
    this.inPeak = []; this.outPeak = [0, 0]; this.loud = new Loudness();
    this.rec = null; this.recSec = 0; this.recPeaksPending = []; this.recStartPos = 0;
    this.devices = []; this.device = {}; this.inDevice = {};
    this.exports = new Map();
    this.saveTimer = 0;
  }

  // ---------- başlangıç
  async init() {
    persist();
    const s = await kv.get('settings');
    if (s) this.settings = { ...SETTINGS_DEF, ...s };
    await this.refreshList();
    const folder = this.settings.lastProject || 'Ilk-Sarki';
    if (!(await this.openProject(folder))) {
      if (this.projList.length) await this.openProject(this.projList[0].folder);
      else await this.createProject('İlk Şarkı');
    }
    try { const st = await navigator.permissions.query({ name: 'microphone' }); this.mic = st.state === 'granted' ? 'granted' : st.state === 'denied' ? 'denied' : 'unknown'; st.onchange = () => { this.mic = st.state === 'granted' ? 'granted' : st.state === 'denied' ? 'denied' : 'unknown'; this.emitState(); }; } catch {}
    navigator.mediaDevices?.addEventListener?.('devicechange', () => this.devicesChanged());
    await this.listDevices();
    setInterval(() => this.tick(), 40);
    setInterval(() => { if (this.playing && hasAuto(this.project)) applyAutomation(this.graph, this.project, Math.max(0, this.currentPos())); }, 15);
    setInterval(() => this.backupNow(), 120000);
    this.emitDevices(); this.emitState();
  }

  /// Kullanıcı tıklayınca: ses bağlamını aç
  async startAudio() {
    if (this.ctx && this.ctx.state !== 'closed') { await this.ctx.resume(); this.emitState(); return; }
    await this.rebuild(true);
  }

  async makeContext() {
    const opt = { latencyHint: 'interactive' };
    if (this.settings.sampleRate) opt.sampleRate = this.settings.sampleRate;
    const ctx = new AudioContext(opt);
    await ctx.audioWorklet.addModule(BASE + 'worklets.js');
    await ctx.audioWorklet.addModule(BASE + 'vox-worklet.js');
    await ctx.audioWorklet.addModule(BASE + 'suite-worklet.js');
    if (this.settings.outputUID && ctx.setSinkId) { try { await ctx.setSinkId(this.settings.outputUID.replace(/^out:/, '')); } catch { this.settings.outputUID = null; } }
    return ctx;
  }

  get armedTrack() { return this.project.tracks.find((t) => t.armed); }
  get mode() { return this.armedTrack ? 'record' : 'mix'; }
  get sr() { return this.ctx?.sampleRate || 48000; }

  async rebuild(fresh = false) {
    if (this.playing || this.recording) this.stopTransport();
    this.engineError = null;
    try {
      if (fresh || !this.ctx || this.ctx.state === 'closed' || (this.settings.sampleRate && this.ctx.sampleRate !== this.settings.sampleRate)) {
        if (this.ctx) { try { await this.ctx.close(); } catch {} }
        this.ctx = await this.makeContext();
        this.clicks = null;
      }
      const ctx = this.ctx;
      if (this.graph) this.teardown();
      this.outNode = ctx.createGain();
      this.meterNode = new AudioWorkletNode(ctx, 'wsx-meter', { outputChannelCount: [2] });
      this.outNode.connect(this.meterNode).connect(ctx.destination);
      this.meterNode.port.onmessage = (e) => {
        const d = e.data;
        this.outPeak[0] = Math.max(this.outPeak[0], d.pk[0]); this.outPeak[1] = Math.max(this.outPeak[1], d.pk[1]);
        for (const b of d.blocks) this.loud.addBlock(b);
        this.loud.peak = Math.max(this.loud.peak, d.pk[0], d.pk[1]);
      };
      this.graph = buildGraph(ctx, this.project, this.outNode, { live: true });
      this.clickGain = ctx.createGain(); this.clickGain.gain.value = this.project.clickVol ?? 0.7;
      this.clickGain.connect(this.graph.master.out);
      if (!this.clicks) this.makeClicks();
      await this.setupInput();
      this.applyMix();
      this.graph.master.applySuite(this.project.suite);
      await ctx.resume();
      this.ready = true;
      this.loadAllBuffers();
    } catch (e) {
      console.error(e);
      this.engineError = 'Ses motoru başlatılamadı: ' + (e.message || e);
      toast(this.engineError, 'error');
    }
    this.emitState();
  }

  teardown() {
    for (const s of this.sources) { try { s.stop(); } catch {} }
    this.sources = [];
    try { this.outNode?.disconnect(); this.meterNode?.disconnect(); } catch {}
    const g = this.graph;
    if (g) {
      try { g.master.bus.disconnect(); g.master.out.disconnect(); } catch {}
      for (const ch of g.chains.values()) { try { ch.sum.disconnect(); ch.pan.disconnect(); ch.pre.port.close(); ch.post.port.close(); } catch {} }
      try { g.master.lim.port.close(); g.master.suite.port.close(); } catch {}
    }
    if (this.monGain) { try { this.monGain.disconnect(); } catch {} }
    this.graph = null;
  }

  /// Mikrofon: yalnızca kayda hazır kanal varken açılır
  async setupInput() {
    const ctx = this.ctx;
    const armed = this.armedTrack;
    if (this.inSrc) { try { this.inSrc.disconnect(); } catch {} this.inSrc = null; }
    if (this.recNode) { try { this.recNode.disconnect(); } catch {} this.recNode = null; }
    if (!armed && !this.forceInput) {
      if (this.stream) { for (const t of this.stream.getTracks()) t.stop(); this.stream = null; }
      this.hasInput = false; this.inputChannels = 0;
      return;
    }
    this.forceInput = false;
    try {
      const want = this.settings.inputUID?.replace(/^in:/, '');
      const cur = this.stream?.getAudioTracks()[0]?.getSettings().deviceId;
      if (!this.stream || (want && cur !== want)) {
        if (this.stream) for (const t of this.stream.getTracks()) t.stop();
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: {
          deviceId: want ? { exact: want } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false,
          channelCount: { ideal: 2 }, latency: { ideal: 0.005 }, sampleRate: { ideal: ctx.sampleRate } } });
        this.mic = 'granted';
        this.listDevices();
      }
    } catch (e) {
      this.stream = null; this.hasInput = false;
      if (e.name === 'NotAllowedError') { this.mic = 'denied'; toast('Mikrofon izni verilmedi. Adres çubuğundaki kilit simgesinden mikrofona izin ver.', 'error'); }
      else toast('Mikrofon açılamadı: ' + e.message, 'error');
      return;
    }
    const tr = this.stream.getAudioTracks()[0], st = tr.getSettings();
    this.inputChannels = st.channelCount || 1;
    this.inLatency = typeof st.latency === 'number' ? st.latency : 0.012;
    this.inDevice = this.devices.find((d) => d.uid === 'in:' + st.deviceId) || { uid: 'in:' + st.deviceId, name: tr.label, inputs: this.inputChannels, outputs: 0, transport: 'other', sampleRate: ctx.sampleRate };
    this.inSrc = ctx.createMediaStreamSource(this.stream);
    // kanal seçimi: girişin ilk kanalı (ya da iki kanal stereo)
    const first = armed && armed.input < this.inputChannels ? armed.input : 0;
    const stereo = armed?.stereo && this.inputChannels >= 2;
    this.inChannels = stereo ? 2 : 1;
    const split = ctx.createChannelSplitter(Math.max(2, this.inputChannels));
    const merge = ctx.createChannelMerger(this.inChannels);
    this.inSrc.connect(split);
    split.connect(merge, first, 0);
    if (stereo) split.connect(merge, Math.min(first + 1, this.inputChannels - 1), 1);
    this.recNode = new AudioWorkletNode(ctx, 'wsx-rec', { channelCount: this.inChannels, channelCountMode: 'explicit', numberOfOutputs: 1, outputChannelCount: [1] });
    merge.connect(this.recNode);
    const mute = ctx.createGain(); mute.gain.value = 0; this.recNode.connect(mute).connect(ctx.destination);
    this.recNode.port.onmessage = (e) => this.onRecMsg(e.data);
    this.inPeak = new Array(this.inChannels).fill(0);
    // kendini duyma: kanalın efektlerinden geçer
    this.monGain = ctx.createGain();
    merge.connect(this.monGain);
    const dest = armed ? this.graph.chains.get(armed.id)?.sum : this.graph.master.bus;
    this.monGain.connect(dest || this.graph.master.bus);
    this.hasInput = true;
  }

  applyMix() {
    const g = this.graph;
    if (!g) return;
    applyAutomation(g, this.project, Math.max(0, this.playing ? this.currentPos() : this.position));
    g.bus.apply(this.project.bus, this.project.bpm ?? 90);
    g.master.apply(this.project.masterFX, this.project.master);
    g.master.applySuite(this.project.suite);
    if (this.monGain) this.monGain.gain.value = this.armedTrack?.monitor ? 1 : 0;
  }

  // ---------- dosyalar
  key(file, folder = this.folder) { return folder + '/' + file; }
  async loadBuffer(file) {
    if (this.buffers.has(file)) return this.buffers.get(file);
    if (this.loading.has(file)) return this.loading.get(file);
    const p = (async () => {
      const blob = await files.get(this.key(file));
      if (!blob) { toast('Dosya bulunamadı: ' + file, 'error'); return null; }
      const ctx = this.ctx || new OfflineAudioContext(2, 1, 48000);
      try {
        const b = await ctx.decodeAudioData(await blob.arrayBuffer());
        this.buffers.set(file, b);
        return b;
      } catch { toast('Ses dosyası açılamadı: ' + file, 'error'); return null; } finally { this.loading.delete(file); }
    })();
    this.loading.set(file, p);
    return p;
  }
  async loadAllBuffers(proj = this.project) {
    const all = [...new Set(proj.tracks.flatMap((t) => t.clips.map((c) => c.file)))];
    await Promise.all(all.map((f) => this.loadBuffer(f)));
  }
  fileDuration(file) { return this.buffers.get(file)?.duration ?? null; }
  async writePeaks(file, buf) {
    const b = buf || (await this.loadBuffer(file));
    if (!b) return;
    const name = file.split('/').pop();
    await files.set(this.key('peaks/' + name + '.json'), new Blob([JSON.stringify(computePeaks(b))], { type: 'application/json' }));
  }
  async uniqueFile(dir, name) {
    const dot = name.lastIndexOf('.'), stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
    let n = 2, f = `${dir}/${name}`;
    while (await files.has(this.key(f))) f = `${dir}/${stem}-${n++}${ext}`;
    return f;
  }

  // ---------- proje
  async refreshList() {
    const keys = await kv.keys('proj:');
    const out = [];
    for (const k of keys) {
      const p = await kv.get(k), f = k.slice(5);
      out.push({ folder: f, name: p?.name ?? f, t: (await kv.get('meta:' + f)) || 0 });
    }
    this.projList = out.sort((a, b) => b.t - a.t).map(({ folder, name }) => ({ folder, name }));
  }
  saveSettings() { kv.set('settings', this.settings); }
  saveProject(now = false) {
    clearTimeout(this.saveTimer);
    if (!this.loaded) return;    // açılış sırasında boş varsayılan proje asla kaydedilmez
    const f = this.folder, snap = () => clone(this.project);
    const run = () => { this.saveTimer = 0; kv.set('proj:' + f, snap()); kv.set('meta:' + f, Date.now()); };
    if (now) run(); else this.saveTimer = setTimeout(run, 250);
  }
  async openProject(folder) {
    const p = await kv.get('proj:' + folder);
    if (!p) return false;
    if (this.playing) this.stopTransport();
    if (this.saveTimer) this.saveProject(true);
    this.project = p;
    for (const t of p.tracks) t.fx = fullFX(t.fx);
    this.undoStack = []; this.redoStack = [];
    this.folder = folder; this.position = 0; this.loaded = true;
    this.buffers.clear();
    this.settings.lastProject = folder; this.saveSettings();
    await kv.set('meta:' + folder, Date.now());
    await this.refreshList();
    this.loadAllBuffers();
    return true;
  }
  async createProject(name) {
    let folder = folderName(name), n = 2;
    while (await kv.get('proj:' + folder)) folder = folderName(name) + '-' + n++;
    if (this.saveTimer) this.saveProject(true);
    this.folder = folder; this.loaded = true;
    this.project = { name, master: 1, tracks: [makeTrack('Vokal 1', 0)] };
    this.undoStack = []; this.redoStack = []; this.position = 0; this.buffers.clear();
    await kv.set('proj:' + folder, clone(this.project)); await kv.set('meta:' + folder, Date.now());
    this.settings.lastProject = folder; this.saveSettings();
    await this.refreshList();
    return true;
  }

  // ---------- geri al
  pushUndo(key) {
    const now = Date.now();
    if (key && key === this.lastUndoKey && now - this.lastUndoTime < 1500) { this.lastUndoTime = now; return; }
    this.lastUndoKey = key; this.lastUndoTime = now;
    this.undoStack.push(clone(this.project));
    if (this.undoStack.length > 150) this.undoStack.shift();
    this.redoStack = [];
  }
  undoKey(c) {
    const cmd = c.cmd, id = c.id || '', keys = Object.keys(c).filter((k) => k !== 'cmd' && k !== 'id').sort().join(',');
    switch (cmd) {
      case 'updateTrack': return ['name', 'volume', 'pan', 'mute', 'solo', 'autoOn'].some((k) => k in c) ? `${cmd}|${id}|${keys}` : null;
      case 'updateFX': return `${cmd}|${id}|${c.section || ''}`;
      case 'setMasterFX': case 'setMaster': return `${cmd}|${keys}`;
      case 'setProject': return ['bpm', 'beats', 'loopStart', 'loopEnd', 'countIn'].some((k) => k in c) ? `${cmd}|${keys}` : null;
      case 'updateClip': return `${cmd}|${id}|${keys}`;
      case 'setAuto': return `${cmd}|${id}|${c.param || ''}`;
      case 'setSends': case 'clipGain': return `${cmd}|${id}|${keys}`;
      case 'setBus': return `${cmd}|${keys}`;
      case 'updateMarker': return `${cmd}|${id}|${keys}`;
      case 'addTrack': case 'removeTrack': case 'moveTrack': case 'presetFX': case 'removeClip': case 'splitClip': case 'renameProject':
      case 'addMarker': case 'removeMarker': case 'compClear':
        return `${cmd}|${id}|${Date.now()}`;
      default: return null;
    }
  }
  async restore(p) {
    if (this.playing) this.stopTransport();
    const np = clone(p);
    for (const t of np.tracks) {
      const cur = this.project.tracks.find((x) => x.id === t.id);
      if (cur) Object.assign(t, { armed: cur.armed, monitor: cur.monitor, input: cur.input, stereo: cur.stereo });
      else t.armed = false;
    }
    const same = np.tracks.map((t) => t.id).sort().join() === this.project.tracks.map((t) => t.id).sort().join();
    this.project = np; this.lastUndoKey = '';
    this.saveProject();
    if (same && this.graph) {
      for (const t of this.project.tracks) this.graph.chains.get(t.id)?.apply(t.fx, this.sr);
      this.refreshLatency(); this.applyMix(); await this.loadAllBuffers(); this.emitState();
    } else await this.rebuild();
  }
  async undo() { const p = this.undoStack.pop(); if (!p) return toast('Geri alınacak bir şey yok'); this.redoStack.push(clone(this.project)); await this.restore(p); }
  async redo() { const p = this.redoStack.pop(); if (!p) return toast('Yinelenecek bir şey yok'); this.undoStack.push(clone(this.project)); await this.restore(p); }
  refreshLatency() {
    const g = this.graph; if (!g) return;
    for (const t of this.project.tracks) g.lat.set(t.id, trackLatency(t, this.sr));
    g.pdc = Math.max(0, ...g.lat.values());
  }

  // ---------- çalma
  get beatLen() { return 60 / clamp(this.project.bpm ?? 90, 30, 300); }
  get loopRegion() { const { loopStart: a, loopEnd: b } = this.project; return a != null && b != null && b - a > 0.2 ? [a, b] : null; }
  currentPos() {
    if (!this.playing) return this.position;
    const el = this.ctx.currentTime - this.t0 - this.graph.pdc;
    if (el <= 0) return this.startPos;
    if (this.runLoop) {
      const [ls, le] = this.runLoop, first = le - this.startPos;
      if (el < first) return this.startPos + el;
      return ls + ((el - first) % (le - ls));
    }
    return this.startPos + el;
  }
  get elapsed() { return this.playing ? Math.max(0, this.ctx.currentTime - this.t0) : 0; }
  iterInfo(k) {
    if (!this.runLoop) return [this.startPos, Infinity, 0];
    const [ls, le] = this.runLoop;
    if (k === 0) return [this.startPos, le, 0];
    return [ls, le, (le - this.startPos) + (k - 1) * (le - ls)];
  }
  schedule(from, to = Infinity, offset = 0) {
    const g = this.graph, ctx = this.ctx;
    for (const t of this.project.tracks) {
      const ch = g.chains.get(t.id); if (!ch) continue;
      const comp = g.pdc - (g.lat.get(t.id) || 0);
      for (const [c, a, b] of segments(t)) {
        const s = Math.max(a, from), e = Math.min(b, to);
        if (e <= s + 0.0005) continue;
        playPiece(ctx, this.buffers.get(c.file), c, s, e, this.t0 + offset + comp + (s - from), ch.sum, this.sources);
      }
    }
    if (this.sources.length > 400) this.sources = this.sources.filter((s) => s.buffer && !s._done);
  }
  makeClicks() {
    const sr = this.ctx.sampleRate;
    const make = (f, amp) => { const n = Math.floor(sr * 0.035), b = this.ctx.createBuffer(1, n, sr), d = b.getChannelData(0); for (let i = 0; i < n; i++) { const t = i / sr; d[i] = amp * Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 120); } return b; };
    this.clicks = [make(1600, 0.9), make(1050, 0.6)];
  }
  refill() {
    if (!this.playing) return;
    const el = this.elapsed;
    if (this.runLoop) {
      while (this.audioIter < 5000) {
        const [f, t, off] = this.iterInfo(this.audioIter);
        if (off > el + 3) break;
        this.schedule(f, t, off); this.audioIter++;
      }
    }
    const bl = this.beatLen, beats = Math.max(1, this.project.beats ?? 4);
    for (let guard = 0; guard < 5000; guard++) {
      const [from, to, off] = this.iterInfo(this.clickIter);
      const t = this.clickK * bl;
      if (t >= to - 1e-9) {
        if (!this.runLoop) return;
        this.clickIter++; this.clickK = Math.ceil((this.iterInfo(this.clickIter)[0] - 1e-9) / bl); continue;
      }
      const pt = off + (t - from);
      if (pt > el + 3) return;
      if (this.clickOn || t < this.countInEnd - 1e-6) {
        const k = ((this.clickK % beats) + beats) % beats;
        const s = this.ctx.createBufferSource(); s.buffer = this.clicks[k === 0 ? 0 : 1]; s.connect(this.clickGain);
        const at = this.t0 + pt + this.graph.pdc;
        if (at >= this.ctx.currentTime - 0.005) { s.start(at); this.clickSources.push(s); s.onended = () => { this.clickSources = this.clickSources.filter((x) => x !== s); }; }
      }
      this.clickK++;
    }
  }
  startTransport(p, loop = true) {
    if (!this.graph || !this.ctx) { toast('Ses motoru çalışmıyor', 'error'); return 0; }
    if (this.ctx.state !== 'running') this.ctx.resume();
    this.stopSources();
    this.startPos = p; this.returnPos = p; this.runLoop = null;
    const l = this.loopRegion;
    if (loop && this.project.loopOn && l && p < l[1]) this.runLoop = l;
    this.t0 = this.ctx.currentTime + 0.08;
    this.playing = true;
    if (this.runLoop) { this.schedule(p, this.runLoop[1], 0); this.audioIter = 1; } else this.schedule(p);
    this.clickIter = 0; this.clickK = Math.ceil((p - 1e-9) / this.beatLen); this.clickOn = !!this.project.metronome;
    this.refill();
    this.loud.reset();
    if (hasAuto(this.project)) applyAutomation(this.graph, this.project, p);
    return this.t0;
  }
  stopSources() {
    for (const s of this.sources) { try { s.stop(); } catch {} }
    for (const s of this.clickSources) { try { s.stop(); } catch {} }
    this.sources = []; this.clickSources = [];
  }
  stopTransport() {
    this.stopSources();
    const was = this.playing;
    this.playing = false;
    if (this.recording) this.finishRecording();
    this.runLoop = null; this.countInEnd = -Infinity;
    if (was) this.position = Math.max(0, this.returnPos);
  }
  async refreshPlayers() { await this.loadAllBuffers(); }
  async restartIfPlaying(fn) {
    const was = this.playing && !this.recording, pos = this.currentPos(), back = this.returnPos;
    if (was) this.stopTransport();
    await fn?.();
    if (was) { this.startTransport(pos); this.returnPos = back; }
  }

  // ---------- kayıt
  get outLatency() { return this.ctx ? (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0) : 0; }
  get compensationSec() { return (this.inLatency || 0) + this.outLatency + this.settings.latencyOffsetMs / 1000; }
  async record() {
    if (!this.hasInput || !this.graph) {
      toast(this.mic === 'denied' ? 'Mikrofon izni yok. Adres çubuğundaki kilit simgesinden izin ver.' : 'Kayıt girişi bulunamadı. Önce bir kanalda kayıt düğmesine bas.', 'error'); return;
    }
    const t = this.armedTrack;
    if (!t) { toast('Önce bir kanalda kayıt düğmesine (R) bas', 'error'); return; }
    if (this.playing) this.stopTransport();
    await this.loadAllBuffers();
    const base = folderName(t.name).toLowerCase();
    let n = t.clips.length + 1, name = `audio/${base}-take${n}.wav`;
    while (await files.has(this.key(name))) name = `audio/${base}-take${++n}.wav`;
    const bar = this.beatLen * Math.max(1, this.project.beats ?? 4), ci = Math.max(0, this.project.countIn ?? 0) * bar;
    let recAt = this.position, recUntil = null;
    const l = this.loopRegion;
    if (this.project.punch && l) { recAt = l[0]; recUntil = l[1]; }
    const pre = recUntil != null ? Math.max(ci, 2) : ci;
    const startAt = recAt - pre;
    this.recStartPos = recAt;
    this.countInEnd = ci > 0 ? recAt : -Infinity;
    const back = this.position;
    const t0 = this.startTransport(startAt, false);
    this.returnPos = back;
    const sr = this.ctx.sampleRate, comp = this.compensationSec;
    this.rec = { trackId: t.id, file: name, chans: [], frames: 0, clipped: false, sess: (this.rec?.sess || 0) + 1,
      from: Math.round((t0 + Math.max(0, pre + comp)) * sr), until: recUntil != null ? Math.round((t0 + (recUntil - startAt) + comp) * sr) : Infinity,
      acc: 0, fill: 0, block: Math.max(1, Math.round(sr / 200)), rate: sr };
    this.recPeaksPending = []; this.recSec = 0;
    this.recNode.port.postMessage({ on: true });
    this.recording = true;
    if (recUntil != null) {
      const sess = this.rec.sess;
      setTimeout(() => { if (this.recording && this.rec?.sess === sess) { this.stopTransport(); this.emitState(); } }, (0.08 + (recUntil - startAt) + 0.5) * 1000);
    }
    this.emitState();
  }
  onRecMsg(d) {
    if (d.pk) { for (let i = 0; i < d.pk.length && i < this.inPeak.length; i++) this.inPeak[i] = Math.max(this.inPeak[i], d.pk[i]); }
    if (d.done) { this.recDone?.(); return; }
    const r = this.rec;
    if (!d.data || !r || r.closed) return;
    const n = d.data[0].length;
    const a = Math.max(0, r.from - d.frame), b = Math.min(n, r.until - d.frame);
    if (b <= a) return;
    if (!r.chans.length) r.chans = d.data.map(() => []);
    for (let c = 0; c < d.data.length; c++) r.chans[c].push(d.data[c].subarray(a, b));
    for (let i = a; i < b; i++) {
      let v = 0;
      for (const ch of d.data) { const x = ch[i] < 0 ? -ch[i] : ch[i]; if (x > v) v = x; }
      if (v >= 0.999) r.clipped = true;
      if (v > r.acc) r.acc = v;
      if (++r.fill >= r.block) { this.recPeaksPending.push(Math.round(Math.min(1, r.acc) * 255)); r.acc = 0; r.fill = 0; }
    }
    r.frames += b - a;
    this.recSec = r.frames / r.rate;
  }
  finishRecording() {
    this.recording = false;
    const r = this.rec;
    if (!r) return;
    const done = new Promise((res) => { this.recDone = res; setTimeout(res, 600); });
    this.recNode?.port.postMessage({ on: false });
    done.then(async () => {
      r.closed = true; this.recDone = null;
      const len = r.frames / r.rate;
      const ti = this.project.tracks.findIndex((t) => t.id === r.trackId);
      if (len < 0.05 || ti < 0) { toast('Kayıt çok kısa, silindi'); return; }
      const chans = r.chans.map((parts) => { const out = new Float32Array(r.frames); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; });
      const blob = encodeWav(chans, r.rate, 24);
      await files.set(this.key(r.file), blob);
      const ab = this.ctx.createBuffer(chans.length, r.frames, r.rate);
      chans.forEach((d, c) => ab.copyToChannel(d, c));
      this.buffers.set(r.file, ab);
      await this.writePeaks(r.file, ab);
      const clip = { id: newId(), file: r.file, name: `Take ${this.project.tracks[ti].clips.length + 1}`, start: this.recStartPos, offset: 0, length: len, muted: false };
      this.pushUndo('rec-' + clip.id);
      this.project.tracks[ti].clips.push(clip);
      this.saveProject(true);
      this.emitState();
      if (r.clipped) toast('Dikkat: kayıtta ses patladı (clip). Ses kartındaki gain\'i biraz kıs.', 'warn');
    });
  }

  // ---------- içe aktarma
  async importBlob(blob, name, trackId, start) {
    name = (name || 'ses.wav').replace(/[\\/]/g, '_');
    let buf;
    try {
      const ctx = this.ctx || new OfflineAudioContext(2, 1, 48000);
      buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    } catch { toast('Bu ses dosyası açılamadı (WAV, MP3, AIFF, M4A, FLAC desteklenir)', 'error'); return; }
    const rel = await this.uniqueFile('audio', name);
    await files.set(this.key(rel), blob);
    this.buffers.set(rel, buf);
    await this.writePeaks(rel, buf);
    const base = name.replace(/\.[^.]+$/, '');
    let ti = this.project.tracks.findIndex((t) => t.id === trackId), newTrack = false;
    if (ti < 0) { this.project.tracks.push(makeTrack(base, this.project.tracks.length)); ti = this.project.tracks.length - 1; newTrack = true; }
    this.pushUndo('import-' + rel + '-' + Date.now());
    this.project.tracks[ti].clips.push({ id: newId(), file: rel, name: base, start: Math.max(0, start || 0), offset: 0, length: buf.duration, muted: false });
    this.saveProject(true);
    if (newTrack) await this.rebuild(); else this.emitState();
    return rel;
  }

  // ---------- aygıtlar
  async listDevices() {
    let list = [];
    try { list = await navigator.mediaDevices.enumerateDevices(); } catch {}
    const tag = (l) => /usb/i.test(l) ? 'usb' : /bluetooth|airpods|hands-free|buds/i.test(l) ? 'bluetooth' : /virtual|cable|vb-audio|voicemeeter|teams|zoom|blackhole|loopback/i.test(l) ? 'virtual' : 'builtin';
    const sr = this.ctx?.sampleRate || 48000;
    this.devices = list.filter((d) => d.kind !== 'videoinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications').map((d, i) => {
      const inp = d.kind === 'audioinput', name = d.label || (inp ? `Mikrofon ${i + 1}` : `Hoparlör ${i + 1}`);
      return { id: i, uid: (inp ? 'in:' : 'out:') + d.deviceId, name, inputs: inp ? 2 : 0, outputs: inp ? 0 : 2, transport: tag(name), sampleRate: sr, buffer: 128, bufferMin: 128, bufferMax: 4096 };
    });
    const outs = this.devices.filter((d) => d.outputs);
    this.device = outs.find((d) => d.uid === this.settings.outputUID) || { uid: '', name: 'Varsayılan çıkış', inputs: 0, outputs: 2, transport: 'builtin', sampleRate: sr };
    if (!this.hasInput) this.inDevice = this.devices.find((d) => d.uid === this.settings.inputUID) || { uid: '', name: 'Varsayılan mikrofon', inputs: 2, outputs: 0, transport: 'builtin', sampleRate: sr };
  }
  emitDevices() { emit({ type: 'devices', devices: this.devices }); }
  async devicesChanged() {
    const before = new Set(this.devices.map((d) => d.uid));
    await this.listDevices();
    this.emitDevices();
    const gone = [this.settings.inputUID, this.settings.outputUID].filter((u) => u && before.has(u) && !this.devices.some((d) => d.uid === u));
    if (gone.length) { toast('Seçili ses aygıtı çıkarıldı, varsayılana geçildi.', 'warn'); await this.rebuild(this.settings.outputUID && gone.includes(this.settings.outputUID)); }
    else this.emitState();
  }

  // ---------- durum
  latencyDict() {
    const out = this.outLatency * 1000, inp = (this.inLatency || 0) * 1000, buf = (this.ctx?.baseLatency || 0) * 1000;
    const r = (x) => Math.round(x * 10) / 10;
    return { buffer: Math.round((this.ctx?.baseLatency || 0) * this.sr), bufferMs: r(buf), inputMs: r(inp), outputMs: r(out), roundTripMs: r(inp + out), compensationMs: r(this.compensationSec * 1000) };
  }
  emitState() {
    emit({
      type: 'state', project: this.project, projectFolder: this.folder, projectDir: 'tarayici/' + this.folder, projects: this.projList,
      settings: this.settings, device: this.device, inDevice: this.hasInput ? this.inDevice : (this.mode === 'record' ? this.inDevice : {}),
      audio: { running: this.ctx?.state === 'running', error: this.engineError, sampleRate: this.sr, inputRate: this.sr, hasInput: this.hasInput,
        inputChannels: this.inputChannels, monitorChannels: this.inChannels, mode: this.mode, mic: this.mic, latency: this.latencyDict(), browser: true, suspended: this.ctx?.state !== 'running' },
      transport: { playing: this.playing, recording: this.recording, position: this.currentPos(), recStart: this.recStartPos },
      canUndo: this.undoStack.length > 0, canRedo: this.redoStack.length > 0, analyzing: this.analyzing,
    });
  }
  tick() {
    if (this.playing) this.refill();
    const g = this.graph;
    const tracks = {}, gr = {}, pitch = {};
    if (g) {
      gr.master = g.master.gainReduction;
      for (const [id, ch] of g.chains) {
        tracks[id] = ch.peak();
        if (ch.compOn) gr[id] = ch.comp.reduction;
        if (ch.gateGR) gr[id + ':gate'] = ch.gateGR;
        if (ch.deessGR) gr[id + ':deess'] = ch.deessGR;
        if (ch.pitchLog.length) { pitch[id] = ch.pitchLog; ch.pitchLog = []; }
      }
    }
    let suite = {};
    if (this.project.suite?.on && g?.master.suiteM) { suite = { ...g.master.suiteM }; if (!this.playing) delete suite.spec; }
    const L = this.loud;
    const loud = [L.momentary, L.shortTerm, L.integrated, L.peak > 0 ? 20 * Math.log10(L.peak) : -100];
    emit({ type: 'tick', gr, suite, loud, pitch, pos: this.currentPos(), playing: this.playing, recording: this.recording, recSec: this.recSec,
      recPeaks: this.recPeaksPending.splice(0), in: this.inPeak.slice(), out: this.outPeak.slice(), tracks });
    this.inPeak.fill(0); this.outPeak = [0, 0];
    if (this.playing && !this.recording && !this.runLoop && this.currentPos() > songEndOf(this.project) + 4 && songEndOf(this.project) > 0) { this.stopTransport(); this.emitState(); }
  }

  // ---------- çevrimdışı çizim
  /// Projeyi hızlıca işler; ses (AudioBuffer) döner. only: sadece bu kanal
  async renderOffline(proj, { from = 0, to, master = true, only = null, rate } = {}) {
    rate = rate || this.sr;
    await this.loadAllBuffers(proj);
    const tracksIn = proj.tracks.filter((t) => !only || t.id === only);
    const tail = tracksIn.some((t) => t.fx?.reverb?.on || t.fx?.delay?.on || (t.sends?.rev || 0) > 0 || (t.sends?.dly || 0) > 0) ? 3 : 0.3;
    const lat = Math.max(0, ...proj.tracks.map((t) => trackLatency(t, rate)));
    const len = Math.ceil((to - from + tail + lat) * rate);
    const ctx = new OfflineAudioContext(2, Math.max(1, len), rate);
    await ctx.audioWorklet.addModule(BASE + 'worklets.js');
    await ctx.audioWorklet.addModule(BASE + 'vox-worklet.js');
    await ctx.audioWorklet.addModule(BASE + 'suite-worklet.js');
    const g = buildGraph(ctx, proj, ctx.destination);
    g.master.apply(proj.masterFX, only ? 1 : proj.master, master);
    g.master.applySuite(proj.suite, master && !only);
    applyAutomation(g, proj, from, only, 0);
    if (hasAuto(proj)) {
      for (let t = 0.01; t < to - from; t += 0.01) applyAutomation(g, proj, from + t, only, t + lat);
    }
    for (const t of proj.tracks) {
      if (only && t.id !== only) continue;
      const ch = g.chains.get(t.id), comp = lat - (g.lat.get(t.id) || 0);
      for (const [c, a, b] of segments(t)) {
        const s = Math.max(a, from), e = Math.min(b, to);
        if (e > s + 0.0005) playPiece(ctx, this.buffers.get(c.file), c, s, e, comp + (s - from), ch.sum, null);
      }
    }
    // worklet ayarlarının ulaşması için kısa bekleme (mesajlar ilk işlemden önce gelsin)
    await new Promise((r) => setTimeout(r, 30));
    const out = await ctx.startRendering();
    const skip = Math.round(lat * rate);
    if (!skip) return out;
    const res = new AudioBuffer({ numberOfChannels: 2, length: out.length - skip, sampleRate: rate });
    for (let c = 0; c < 2; c++) res.copyToChannel(out.getChannelData(c).subarray(skip), c);
    return res;
  }

  async export(c) {
    if (this.playing) this.stopTransport();
    const name = folderName(c.name || this.project.name);
    const bits = c.bits || 24, rate = c.rate > 0 ? c.rate : this.sr, stems = !!c.stems, masterOn = c.master ?? true;
    const mp3 = c.format === 'mp3' || c.mp3;
    let from = 0, to = songEndOf(this.project);
    if (c.range === 'loop' && this.loopRegion) [from, to] = this.loopRegion;
    if (!(to > from)) return toast('Dışa aktarılacak ses yok', 'error');
    toast('Dışa aktarılıyor…');
    const outFiles = [];
    let peak = 0, lufs = -100;
    const write = async (fname, only, master) => {
      const buf = await this.renderOffline(this.project, { from, to, master, only, rate });
      const L = measureBuffer(buf);
      const chans = [buf.getChannelData(0), buf.getChannelData(1)];
      if (bits === 16) for (const d of chans) for (let i = 0; i < d.length; i++) d[i] += (Math.random() + Math.random() - 1) / 32768;
      let blob, fn = fname + '.wav';
      if (mp3) {
        const enc = await this.mp3(chans, rate, c.kbps || 320);
        if (enc) { blob = enc; fn = fname + '.mp3'; }
      }
      blob ||= encodeWav(chans, rate, bits);
      this.exports.set(fn, blob);
      download(blob, fn);
      outFiles.push(fn);
      return L;
    };
    try {
      const L = await write(name, null, masterOn);
      peak = L.peak; lufs = L.integrated;
      if (stems) for (const t of this.project.tracks) if (t.clips.some((x) => !x.muted)) await write(`${name} - ${folderName(t.name)}`, t.id, false);
    } catch (e) { console.error(e); return toast('Dışa aktarma başarısız: ' + e.message, 'error'); }
    const db = peak > 0 ? 20 * Math.log10(peak) : -120;
    emit({ type: 'exportDone', files: outFiles, folder: 'İndirilenler', mp3: false, kbps: c.kbps || 320, peakDb: Math.round(db * 10) / 10, lufs: Math.round(lufs * 10) / 10,
      clipped: peak > 1, seconds: to - from, bits, rate });
  }
  async mp3(chans, rate, kbps) {
    try {
      if (!window.lamejs) await new Promise((res, rej) => { const s = document.createElement('script'); s.src = BASE + 'lame.min.js'; s.onload = res; s.onerror = rej; document.head.append(s); });
      const enc = new window.lamejs.Mp3Encoder(2, rate, kbps);
      const toI16 = (d) => { const o = new Int16Array(d.length); for (let i = 0; i < d.length; i++) { const x = Math.max(-1, Math.min(1, d[i])); o[i] = x * 32767; } return o; };
      const L = toI16(chans[0]), R = toI16(chans[1]), parts = [];
      for (let i = 0; i < L.length; i += 1152) { const b = enc.encodeBuffer(L.subarray(i, i + 1152), R.subarray(i, i + 1152)); if (b.length) parts.push(new Uint8Array(b)); }
      const end = enc.flush(); if (end.length) parts.push(new Uint8Array(end));
      return new Blob(parts, { type: 'audio/mpeg' });
    } catch { toast('MP3 kodlayıcı yüklenemedi, WAV olarak indirildi.', 'warn'); return null; }
  }

  // ---------- otomatik master (basit master bölümü)
  async autoMaster(target) {
    if (this.analyzing) return;
    if (this.playing) this.stopTransport();
    const snap = clone(this.project), end = songEndOf(snap);
    if (end <= 0.5) return toast('Önce şarkıya ses ekle', 'error');
    this.analyzing = true; this.emitState();
    try {
      const b1 = await this.renderOffline(snap, { to: end, master: false });
      const a1 = mixAnalyze(b1), before = a1.lufs;
      const m = { ...MASTER_CLEAN, ...(snap.masterFX || {}) };
      const r2 = (x) => Math.round(x * 2) / 2;
      Object.assign(m, { target, eqOn: true, low: r2(clamp((-6 - a1.lowRel) * 0.6, -4, 4)), high: r2(clamp((-17 - a1.highRel) * 0.6, -3, 4)), midFreq: 300,
        mid: r2(clamp(-(a1.mudRel + 7) * 0.5, -3, 0)), compOn: true, glue: a1.crest > 18 ? 45 : a1.crest > 14 ? 35 : 22, speed: 'medium', limOn: true, ceiling: -1 });
      m.gain = before < -24 ? clamp(Math.round(-20 - before), 0, 24) : 0;
      m.loud = clamp(target - before - m.gain - 1, 0, 18);
      let after = before;
      if (before > -70) for (let i = 0; i < 4; i++) {
        const p2 = clone(snap); p2.masterFX = m;
        after = measureBuffer(await this.renderOffline(p2, { to: end })).integrated;
        const diff = target - after;
        if (Math.abs(diff) < 0.3) break;
        const want = m.loud + diff;
        m.loud = Math.round(clamp(want, 0, 18) * 10) / 10;
        if (want > 18) m.gain = clamp(m.gain + (want - 18), 0, 24);
      }
      this.analyzing = false;
      if (before <= -70) { this.emitState(); return toast('Şarkı çok sessiz, master yapılamadı', 'error'); }
      this.pushUndo('autoMaster-' + Date.now());
      this.project.masterFX = m; this.saveProject(); this.applyMix(); this.emitState();
      const r1 = (x) => Math.round(x * 10) / 10;
      emit({ type: 'autoMasterDone', before: r1(before), after: r1(after), target, crest: r1(a1.crest) });
    } catch (e) { console.error(e); this.analyzing = false; this.emitState(); toast('Otomatik master yapılamadı', 'error'); }
  }

  // ---------- yedekler
  async backupNow() {
    if (this.recording) return;
    const js = JSON.stringify(this.project), key = this.folder + js;
    if (key === this.lastBackup) return;
    this.lastBackup = key;
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    const name = `yedek_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}.json`;
    await kv.set(`bak:${this.folder}:${name}`, js);
    const all = (await kv.keys(`bak:${this.folder}:`)).sort();
    for (const k of all.slice(0, Math.max(0, all.length - 60))) await kv.del(k);
  }
  async listBackups() {
    const all = (await kv.keys(`bak:${this.folder}:`)).sort().reverse(), out = [];
    for (const k of all) {
      const p = JSON.parse((await kv.get(k)) || '{}');
      out.push({ name: k.split(':').slice(2).join(':'), tracks: p.tracks?.length || 0, clips: (p.tracks || []).reduce((a, t) => a + t.clips.length, 0) });
    }
    return out;
  }

  // ---------- proje dosyası (zip)
  async saveProjectZip() {
    this.saveProject(true);
    const entries = [{ name: 'project.json', data: new TextEncoder().encode(JSON.stringify(this.project, null, 2)) }];
    for (const k of await files.keys(this.folder + '/')) {
      const b = await files.get(k);
      entries.push({ name: k.slice(this.folder.length + 1), data: new Uint8Array(await b.arrayBuffer()) });
    }
    const { makeZip } = await import('./zip.js');
    const blob = makeZip(entries, this.folder);
    download(blob, folderName(this.project.name) + '.wsx.zip');
    emit({ type: 'projectSaved', path: folderName(this.project.name) + '.wsx.zip' });
  }
  async openProjectZip(file) {
    const { readZip } = await import('./zip.js');
    let entries;
    try { entries = await readZip(file); } catch { return toast('Bu dosya açılamadı (W-StudioX proje zip\'i değil)', 'error'); }
    const strip = (n) => n.replace(/^[^/]+\/(?=project\.json$|audio\/|peaks\/|ref\/)/, '');
    const pj = entries.find((e) => strip(e.name) === 'project.json');
    if (!pj) return toast('Bu dosyada W-StudioX projesi yok (project.json bulunamadı)', 'error');
    const proj = JSON.parse(new TextDecoder().decode(pj.data));
    let folder = folderName(proj.name || 'Proje'), n = 2;
    while (await kv.get('proj:' + folder)) folder = folderName(proj.name || 'Proje') + '-' + n++;
    for (const e of entries) {
      const rel = strip(e.name);
      if (rel === 'project.json' || e.name.endsWith('/')) continue;
      if (/^(audio|peaks|ref)\//.test(rel)) await files.set(folder + '/' + rel, new Blob([e.data]));
    }
    await kv.set('proj:' + folder, proj); await kv.set('meta:' + folder, Date.now());
    if (await this.openProject(folder)) { await this.loadAllBuffers(); for (const f of new Set(proj.tracks.flatMap((t) => t.clips.map((c) => c.file)))) if (!(await files.has(this.key('peaks/' + f.split('/').pop() + '.json')))) await this.writePeaks(f); await this.rebuild(); }
  }

  // ---------- komutlar
  trackIndex(c) { const id = c.id ?? c.trackId; return this.project.tracks.findIndex((t) => t.id === id); }
  clipLoc(id) {
    for (let ti = 0; ti < this.project.tracks.length; ti++) { const ci = this.project.tracks[ti].clips.findIndex((c) => c.id === id); if (ci >= 0) return [ti, ci]; }
    return null;
  }

  async handle(c) {
    const P = this.project, cmd = c.cmd;
    const k = this.undoKey(c); if (k) this.pushUndo(k);
    switch (cmd) {
      case 'hello': this.emitDevices(); this.emitState(); break;
      case 'setDevice': {
        const kind = c.kind || 'both';
        if (kind !== 'in') this.settings.outputUID = c.uid && c.uid.startsWith('out:') ? c.uid : null;
        if (kind !== 'out') this.settings.inputUID = c.uid && c.uid.startsWith('in:') ? c.uid : null;
        this.saveSettings();
        if (this.stream) { for (const t of this.stream.getTracks()) t.stop(); this.stream = null; }
        await this.listDevices();
        await this.rebuild(kind !== 'in');
        break;
      }
      case 'setAudio': {
        for (const k of ['recordBuffer', 'mixBuffer', 'sampleRate', 'autoSwitch', 'latencyOffsetMs']) if (k in c) this.settings[k] = c[k];
        this.saveSettings();
        if ('sampleRate' in c) await this.rebuild(true); else this.emitState();
        break;
      }
      case 'newProject': if (this.playing) this.stopTransport(); await this.createProject(c.name || 'Yeni Şarkı'); await this.rebuild(); break;
      case 'openProject': if (c.folder && (await this.openProject(c.folder))) await this.rebuild(); else toast('Proje açılamadı', 'error'); break;
      case 'deleteProject': if (c.folder && c.folder !== this.folder) { await deleteProject(c.folder); await this.refreshList(); this.emitState(); } break;
      case 'renameProject': if (c.name) { P.name = c.name; this.saveProject(true); await this.refreshList(); this.emitState(); } break;
      case 'addTrack': {
        if (this.playing) this.stopTransport();
        const n = P.tracks.filter((t) => t.name.startsWith('Vokal')).length + 1;
        P.tracks.push(makeTrack(c.name || `Vokal ${n}`, P.tracks.length));
        this.saveProject(); await this.rebuild(); break;
      }
      case 'removeTrack': { const ti = this.trackIndex(c); if (ti >= 0) { if (this.playing) this.stopTransport(); P.tracks.splice(ti, 1); this.saveProject(); await this.rebuild(); } break; }
      case 'updateTrack': {
        const ti = this.trackIndex(c); if (ti < 0) return;
        const t = P.tracks[ti]; let need = false;
        if (typeof c.name === 'string') t.name = c.name;
        if (typeof c.volume === 'number') t.volume = clamp(c.volume, 0, 2);
        if (typeof c.pan === 'number') t.pan = clamp(c.pan, -1, 1);
        for (const k of ['mute', 'solo', 'monitor', 'autoOn']) if (typeof c[k] === 'boolean') t[k] = c[k];
        if (typeof c.armed === 'boolean' && c.armed !== t.armed) { t.armed = c.armed; need = true; if (c.armed) P.tracks.forEach((x, i) => { if (i !== ti) x.armed = false; }); }
        if (typeof c.input === 'number' && c.input !== t.input) { t.input = c.input; need = need || t.armed; }
        if (typeof c.stereo === 'boolean' && c.stereo !== t.stereo) { t.stereo = c.stereo; need = need || t.armed; }
        this.saveProject();
        if (need) { if (this.playing) this.stopTransport(); await this.setupInput(); this.applyMix(); this.emitState(); } else { this.applyMix(); this.emitState(); }
        break;
      }
      case 'moveTrack': { const ti = this.trackIndex(c); if (ti >= 0 && c.to >= 0 && c.to < P.tracks.length) { const [t] = P.tracks.splice(ti, 1); P.tracks.splice(c.to, 0, t); this.saveProject(); this.emitState(); } break; }
      case 'updateClip': {
        const loc = this.clipLoc(c.id); if (!loc) return;
        const [ti, ci] = loc, clip = P.tracks[ti].clips[ci];
        if (typeof c.start === 'number') clip.start = Math.max(0, c.start);
        if (typeof c.muted === 'boolean') clip.muted = c.muted;
        if (typeof c.name === 'string') clip.name = c.name;
        if (typeof c.offset === 'number') clip.offset = Math.max(0, c.offset);
        if (typeof c.length === 'number') clip.length = Math.max(0.01, c.length);
        const dur = this.fileDuration(clip.file);
        if (dur != null) { clip.offset = Math.min(clip.offset, Math.max(0, dur - 0.01)); clip.length = Math.min(clip.length, dur - clip.offset); }
        if (typeof c.fadeIn === 'number') { if (c.fadeIn > 0.001) clip.fadeIn = c.fadeIn; else delete clip.fadeIn; }
        if (typeof c.fadeOut === 'number') { if (c.fadeOut > 0.001) clip.fadeOut = c.fadeOut; else delete clip.fadeOut; }
        if (clip.fadeIn) clip.fadeIn = Math.min(clip.fadeIn, clip.length);
        if (clip.fadeOut) clip.fadeOut = Math.min(clip.fadeOut, clip.length - (clip.fadeIn || 0));
        if (c.toTrack) { const nti = P.tracks.findIndex((t) => t.id === c.toTrack); if (nti >= 0 && nti !== ti) { P.tracks[ti].clips.splice(ci, 1); P.tracks[nti].clips.push(clip); } }
        if (c.toFront) { const l2 = this.clipLoc(c.id); const [cl] = P.tracks[l2[0]].clips.splice(l2[1], 1); P.tracks[l2[0]].clips.push(cl); }
        this.saveProject();
        await this.restartIfPlaying();
        this.emitState(); break;
      }
      case 'updateFX': {
        const ti = this.trackIndex(c); if (ti < 0 || !c.section || !c.values) return;
        const t = P.tracks[ti], oldLat = trackLatency(t, this.sr);
        t.fx = fullFX(t.fx); t.fx[c.section] = { ...(t.fx[c.section] || {}), ...c.values };
        this.graph?.chains.get(t.id)?.apply(t.fx, this.sr);
        this.saveProject();
        if (oldLat !== trackLatency(t, this.sr)) await this.restartIfPlaying(() => this.refreshLatency());
        this.applyMix(); this.emitState(); break;
      }
      case 'presetFX': {
        const ti = this.trackIndex(c), mk = PRESETS[c.preset]; if (ti < 0 || !mk) return;
        const old = fullFX(P.tracks[ti].fx), fx = fullFX(mk());
        fx.tune = old.tune; fx.gate = old.gate; fx.deess = old.deess;
        P.tracks[ti].fx = fx; this.graph?.chains.get(P.tracks[ti].id)?.apply(fx, this.sr);
        this.saveProject(); this.applyMix(); this.emitState(); break;
      }
      case 'removeClip': { const loc = this.clipLoc(c.id); if (loc) { P.tracks[loc[0]].clips.splice(loc[1], 1); this.saveProject(); await this.restartIfPlaying(); this.emitState(); } break; }
      case 'importFile': toast('Dosyayı pencereye sürükle ya da "+ Beat / ses dosyası" ile seç', 'warn'); break;
      case 'play': if (this.recording) return; if (typeof c.from === 'number') this.position = Math.max(0, c.from); await this.ensureAudio(); this.startTransport(this.position); this.emitState(); break;
      case 'stop': if (this.playing) this.stopTransport(); else this.position = 0; this.emitState(); break;
      case 'togglePlay': if (this.playing) this.stopTransport(); else { await this.ensureAudio(); this.startTransport(this.position); } this.emitState(); break;
      case 'record': if (this.recording) this.stopTransport(); else { await this.ensureAudio(); await this.record(); } this.emitState(); break;
      case 'seek': { const p = Math.max(0, c.pos || 0); if (this.playing) { this.stopTransport(); this.position = p; this.startTransport(p); } else this.position = p; this.emitState(); break; }
      case 'setMaster': if (typeof c.value === 'number') { P.master = clamp(c.value, 0, 2); this.applyMix(); this.saveProject(); this.emitState(); } break;
      case 'export': await this.export(c); break;
      case 'undo': await this.undo(); break;
      case 'redo': await this.redo(); break;
      case 'splitClip': this.splitClip(c.id, c.at); break;
      case 'setProject': {
        const was = this.playing && !this.recording, pos = this.currentPos();
        if (typeof c.bpm === 'number') P.bpm = clamp(c.bpm, 30, 300);
        if (typeof c.beats === 'number') P.beats = clamp(c.beats, 1, 12);
        if (typeof c.metronome === 'boolean') P.metronome = c.metronome;
        if (typeof c.clickVol === 'number') { P.clickVol = clamp(c.clickVol, 0, 1.5); if (this.clickGain) this.clickGain.gain.value = P.clickVol; }
        if (typeof c.countIn === 'number') P.countIn = clamp(c.countIn, 0, 4);
        for (const k of ['loopOn', 'punch', 'snap']) if (typeof c[k] === 'boolean') P[k] = c[k];
        if (typeof c.loopStart === 'number') P.loopStart = Math.max(0, c.loopStart);
        if (typeof c.loopEnd === 'number') P.loopEnd = Math.max(0, c.loopEnd);
        if (P.loopStart != null && P.loopEnd != null && P.loopEnd < P.loopStart) [P.loopStart, P.loopEnd] = [P.loopEnd, P.loopStart];
        this.saveProject();
        if (was && ['bpm', 'beats', 'metronome', 'loopOn', 'loopStart', 'loopEnd'].some((k) => k in c)) { const back = this.returnPos; this.startTransport(pos); this.returnPos = back; }
        if ('bpm' in c) this.graph?.bus.apply(P.bus, P.bpm ?? 90);
        this.emitState(); break;
      }
      case 'setMasterFX': if (c.values) { P.masterFX = { ...MASTER_CLEAN, ...(P.masterFX || {}), ...c.values }; this.applyMix(); this.saveProject(); this.emitState(); } break;
      case 'setSuite': {
        let su = P.suite || { on: false, p: {} };
        su.p ||= {};
        if (typeof c.on === 'boolean') su.on = c.on;
        if (c.values) for (const [k, v] of Object.entries(c.values)) su.p[k] = typeof v === 'boolean' ? (v ? 1 : 0) : Number(v);
        if (c.genre) su.genre = c.genre;
        if (c.dest) su.dest = c.dest;
        if (Array.isArray(c.match)) su.match = c.match;
        if (c.reset) su = { on: su.on, p: {}, genre: su.genre, dest: su.dest, ref: su.ref, refLufs: su.refLufs, refTonal: su.refTonal };
        if (c.clearRef) { delete su.ref; delete su.refLufs; delete su.refTonal; if (su.genre === 'ref') su.genre = 'genel'; if (su.dest === 'ref') su.dest = 'stream'; }
        if (c.undo) this.pushUndo('suite-' + Date.now());
        P.suite = su; this.graph?.master.applySuite(su); this.saveProject(); this.emitState(); break;
      }
      case 'suiteAssist': await this.suiteAssist?.(c.genre || 'genel', c.dest || 'stream'); break;
      case 'autoMaster': await this.autoMaster(c.target ?? -14); break;
      case 'measureLatency': await this.measureLatency?.(); break;
      case 'saveProjectTo': await this.saveProjectZip(); break;
      case 'restartAudio': await this.rebuild(true); break;
      // ---- ek komutlar
      case 'addClips': {
        const ids = [];
        if (!c.clips?.length) return;
        this.pushUndo('addClips-' + Date.now());
        for (const d of c.clips) {
          const ti = P.tracks.findIndex((t) => t.id === d.trackId);
          if (ti < 0 || !d.file || !(d.length > 0.005)) continue;
          const clip = { id: newId(), file: d.file, name: d.name || 'Klip', start: Math.max(0, d.start || 0), offset: Math.max(0, d.offset || 0), length: d.length, muted: !!d.muted };
          for (const k of ['fadeIn', 'fadeOut', 'gain']) if (typeof d[k] === 'number') clip[k] = d[k];
          P.tracks[ti].clips.push(clip); ids.push(clip.id);
        }
        this.saveProject(); await this.loadAllBuffers(); this.emitState(); emit({ type: 'clipsAdded', ids }); break;
      }
      case 'removeClips': { if (!c.ids?.length) return; this.pushUndo('removeClips-' + Date.now()); const s = new Set(c.ids); for (const t of P.tracks) t.clips = t.clips.filter((x) => !s.has(x.id)); this.saveProject(); await this.restartIfPlaying(); this.emitState(); break; }
      case 'moveClips': {
        if (!c.moves?.length) return;
        this.pushUndo('moveClips-' + Date.now());
        await this.restartIfPlaying(() => {
          for (const m of c.moves) {
            const loc = this.clipLoc(m.id); if (!loc) continue;
            const [ti, ci] = loc, clip = P.tracks[ti].clips[ci];
            if (typeof m.start === 'number') clip.start = Math.max(0, m.start);
            if (m.toTrack) { const nti = P.tracks.findIndex((t) => t.id === m.toTrack); if (nti >= 0 && nti !== ti) { P.tracks[ti].clips.splice(ci, 1); P.tracks[nti].clips.push(clip); } }
          }
        });
        this.saveProject(); this.emitState(); break;
      }
      case 'clipGain': { const loc = this.clipLoc(c.id); if (!loc || typeof c.gain !== 'number') return; const clip = P.tracks[loc[0]].clips[loc[1]]; if (Math.abs(c.gain) < 0.05) delete clip.gain; else clip.gain = clamp(c.gain, -40, 24); this.saveProject(); this.emitState(); break; }
      case 'normalizeClips': await this.normalizeClips(c.ids || [], c.target ?? -1); break;
      case 'compSelect': this.compSelect(c.trackId, c.take, c.from, c.to); break;
      case 'compClear': { const ti = this.trackIndex(c); if (ti >= 0) { P.tracks[ti].clips = P.tracks[ti].clips.filter((x) => !x.src); this.saveProject(); this.emitState(); } break; }
      case 'addMarker': {
        const ms = P.markers || [], t = Math.max(0, c.t ?? this.position);
        if (ms.some((m) => Math.abs(m.t - t) < 0.05)) return;
        ms.push({ id: newId(), t, name: c.name || `İşaret ${ms.length + 1}` }); P.markers = ms.sort((a, b) => a.t - b.t); this.saveProject(); this.emitState(); break;
      }
      case 'updateMarker': { const m = P.markers?.find((x) => x.id === c.id); if (!m) return; if (typeof c.t === 'number') m.t = Math.max(0, c.t); if (c.name) m.name = c.name; P.markers.sort((a, b) => a.t - b.t); this.saveProject(); this.emitState(); break; }
      case 'removeMarker': P.markers = (P.markers || []).filter((m) => m.id !== c.id); this.saveProject(); this.emitState(); break;
      case 'setAuto': {
        const ti = this.trackIndex(c); if (ti < 0 || !AUTO_PARAMS.includes(c.param)) return;
        const pts = (c.points || []).filter((p) => p.length === 2).map(([t, v]) => ({ t: Math.max(0, t), v })).sort((a, b) => a.t - b.t);
        const a = P.tracks[ti].auto || {};
        if (pts.length) a[c.param] = pts; else delete a[c.param];
        if (Object.keys(a).length) P.tracks[ti].auto = a; else delete P.tracks[ti].auto;
        this.saveProject(); this.applyMix(); this.emitState(); break;
      }
      case 'setSends': { const ti = this.trackIndex(c); if (ti < 0) return; const s = P.tracks[ti].sends || { rev: 0, dly: 0 }; if (typeof c.rev === 'number') s.rev = clamp(c.rev, 0, 1); if (typeof c.dly === 'number') s.dly = clamp(c.dly, 0, 1); P.tracks[ti].sends = s; this.saveProject(); this.applyMix(); this.emitState(); break; }
      case 'setBus': if (c.values) { P.bus = { ...BUS_DEF, ...(P.bus || {}), ...c.values }; this.saveProject(); this.applyMix(); this.emitState(); } break;
      case 'listPlugins': emit({ type: 'plugins', list: [] }); toast('Harici eklentiler (Audio Unit / VST) tarayıcı sürümünde kullanılamıyor.', 'warn'); break;
      case 'addPlugin': case 'openPlugin': case 'removePlugin': case 'togglePlugin': toast('Harici eklentiler tarayıcı sürümünde kullanılamıyor.', 'warn'); break;
      case 'listBackups': emit({ type: 'backups', list: await this.listBackups() }); break;
      case 'restoreBackup': {
        const js = await kv.get(`bak:${this.folder}:${c.name}`);
        if (!js) return toast('Yedek açılamadı', 'error');
        await this.backupNow(); this.pushUndo('backup-' + Date.now()); await this.restore(JSON.parse(js));
        toast('Yedekten geri yüklendi. Beğenmezsen Ctrl/⌘+Z ile geri alabilirsin.'); break;
      }
      default:
        if (this.extra && (await this.extra(c))) break;
        toast('Bu özellik tarayıcı sürümüne henüz eklenmedi: ' + cmd, 'warn');
    }
  }
  async ensureAudio() {
    if (!this.ctx || this.ctx.state === 'closed') await this.rebuild(true);
    else if (this.ctx.state !== 'running') await this.ctx.resume();
    await this.loadAllBuffers();
  }
  splitClip(id, at) {
    const loc = this.clipLoc(id); if (!loc) return;
    const [ti, ci] = loc, c = this.project.tracks[ti].clips[ci];
    if (!(at > c.start + 0.02 && at < c.start + c.length - 0.02)) return toast('Bölmek için çizgiyi klibin üstüne getir');
    const a = { ...c, length: at - c.start }; delete a.fadeOut;
    const b = { ...c, id: newId(), start: at, offset: c.offset + (at - c.start), length: c.start + c.length - at, name: c.name.endsWith(' (2)') ? c.name : c.name + ' (2)' };
    delete b.fadeIn;
    this.project.tracks[ti].clips.splice(ci, 1, a, b);
    this.saveProject(); this.emitState();
  }
  async normalizeClips(ids, target) {
    let changed = false;
    for (const id of ids) {
      const loc = this.clipLoc(id); if (!loc) continue;
      const c = this.project.tracks[loc[0]].clips[loc[1]], b = await this.loadBuffer(c.file); if (!b) continue;
      const s = Math.floor(c.offset * b.sampleRate), e = Math.min(b.length, Math.floor((c.offset + c.length) * b.sampleRate));
      let pk = 0;
      for (let ch = 0; ch < b.numberOfChannels; ch++) { const d = b.getChannelData(ch); for (let i = s; i < e; i++) { const a = Math.abs(d[i]); if (a > pk) pk = a; } }
      if (pk < 0.00001) continue;
      if (!changed) this.pushUndo('normalize-' + Date.now());
      changed = true;
      const g = target - 20 * Math.log10(pk);
      if (Math.abs(g) < 0.05) delete c.gain; else c.gain = clamp(Math.round(g * 10) / 10, -40, 24);
    }
    if (changed) { this.saveProject(); this.emitState(); toast(`Normalize edildi (tepe ${target} dB)`); }
  }
  compSelect(trackId, take, from, to) {
    const t = this.project.tracks.find((x) => x.id === trackId), src = t?.clips.find((x) => x.id === take);
    if (!src) return;
    const a = Math.max(from, src.start), b = Math.min(to, src.start + src.length);
    if (b - a <= 0.02) return;
    this.pushUndo('comp-' + Date.now());
    const out = [];
    for (const c of t.clips) {
      if (!c.src) { out.push(c); continue; }
      const cs = c.start, ce = c.start + c.length;
      if (ce <= a + 0.0005 || cs >= b - 0.0005) { out.push(c); continue; }
      if (cs < a - 0.01) out.push({ ...c, length: a - cs, fadeOut: 0.008 });
      if (ce > b + 0.01) out.push({ ...c, id: newId(), start: b, offset: c.offset + (b - cs), length: ce - b, fadeIn: 0.008 });
    }
    const piece = { id: newId(), file: src.file, name: src.name, start: a, offset: src.offset + (a - src.start), length: b - a, muted: false, fadeIn: 0.008, fadeOut: 0.008, src: src.id };
    if (src.gain != null) piece.gain = src.gain;
    out.push(piece);
    t.clips = out;
    this.saveProject(); this.emitState();
  }
}

/// Otomatik master için miks analizi
function mixAnalyze(buf) {
  const sr = buf.sampleRate, L = measureBuffer(buf);
  const chs = [buf.getChannelData(0), buf.getChannelData(1)];
  let pAll = 0, pLow = 0, pHigh = 0, pMud = 0;
  for (const d of chs) {
    const lp = BQ.lp(150, sr), hp = BQ.hp(6000, sr), m1 = BQ.hp(200, sr), m2 = BQ.lp(500, sr);
    for (let i = 0; i < d.length; i++) {
      const x = d[i]; pAll += x * x;
      const l = lp.run(x); pLow += l * l; const h = hp.run(x); pHigh += h * h; const m = m2.run(m1.run(x)); pMud += m * m;
    }
  }
  const rel = (p) => (pAll > 0 && p > 0 ? 10 * Math.log10(p / pAll) : -60);
  const rms = Math.sqrt(pAll / (buf.length * 2));
  return { lufs: L.integrated, lowRel: rel(pLow), highRel: rel(pHigh), mudRel: rel(pMud), crest: rms > 0 && L.peak > 0 ? 20 * Math.log10(L.peak / rms) : 0, peak: L.peak };
}

export const studio = new Studio();
export { Studio, songEndOf, clone, clamp, fullFX, segments };
