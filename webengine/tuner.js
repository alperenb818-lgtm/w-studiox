// Autotune çekirdeği (Vox.swift Tuner + PitchDetector karşılığı): YIN perde bulucu + TD-PSOLA perde kaydırma.
// Hem ses iş parçacığında (vox-worklet) hem çevrimdışı perde düzeltmede (extras) kullanılır.

export function tuneMinHz(input) { return input === 'soprano' ? 150 : input === 'low' ? 70 : input === 'bass' ? 50 : 95; }
export function tuneLatency(input, sr) { const pmax = Math.ceil(sr / tuneMinHz(input)) + 2; return Math.floor(pmax * 3.6) + 48; }

export const SCALES = {
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10],
  harmonic: [0, 2, 3, 5, 7, 8, 11], melodic: [0, 2, 3, 5, 7, 9, 11], pentmaj: [0, 2, 4, 7, 9],
  pentmin: [0, 3, 5, 7, 10], blues: [0, 3, 5, 6, 7, 10], dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10], hicaz: [0, 1, 4, 5, 7, 8, 10], mixolydian: [0, 2, 4, 5, 7, 9, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
};
const HARM_DEF = [['8vb', 50, 0], ['3u', 45, -50], ['8va', 35, 0], ['5u', 45, 50]];

/// Kanal ayarlarındaki "tune" nesnesinden çekirdek parametreleri (Studio.swift TrackChain.apply ile aynı)
export function tuneParams(t = {}) {
  let mask;
  if (t.scale === 'custom' && Array.isArray(t.notes) && t.notes.length === 12) mask = t.notes.slice();
  else { mask = new Array(12).fill(0); for (const i of SCALES[t.scale] || SCALES.chromatic) mask[((t.key || 0) + i) % 12] = 1; }
  const harm = [0, 1, 2, 3].map((i) => {
    const k = i + 1, d = HARM_DEF[i];
    return { on: !!t[`h${k}On`], iv: t[`h${k}Int`] ?? d[0], lvl: Math.max(0, Math.min(150, t[`h${k}Lvl`] ?? d[1])) / 100,
      pan: Math.max(-100, Math.min(100, t[`h${k}Pan`] ?? d[2])) / 100, fmt: t[`h${k}Fmt`] ?? 0 };
  });
  return {
    mask, speedMs: t.speed ?? 0, humanize: t.humanize ?? 0, flex: t.flex ?? 0, vibrato: t.vibrato ?? 0, formant: t.formant ?? 0,
    preserve: t.preserve ?? true, transpose: t.transpose ?? 0, mix: Math.max(0, Math.min(1, (t.mix ?? 100) / 100)),
    vibDepth: t.vibDepth ?? 0, vibRate: t.vibRate ?? 5.5, vibDelay: (t.vibDelay ?? 300) / 1000, input: t.input || 'tenor',
    refCents: 1200 * Math.log2((t.detune ?? 440) / 440), tracking: t.tracking ?? 50, classic: t.classic ?? false, harm,
  };
}

class PitchDetector {
  constructor(sd, fmin, fmax) {
    this.sd = sd;
    this.tauMax = Math.floor(sd / fmin) + 2;
    this.tauMin = Math.max(2, Math.floor(sd / fmax));
    this.win = Math.max(96, this.tauMax);
    this.frame = new Float32Array(this.win + this.tauMax + 4);
    this.d = new Float32Array(this.tauMax + 2);
  }
  get need() { return this.win + this.tauMax + 1; }
  /// [periyot (seyreltilmiş örnek), aperiyodiklik, rms]
  detect() {
    const f = this.frame, d = this.d, win = this.win, tauMax = this.tauMax, tauMin = this.tauMin;
    let ms = 0;
    for (let i = 0; i < win; i++) ms += f[i] * f[i];
    const rms = Math.sqrt(ms / win);
    d[0] = 1;
    let run = 0;
    for (let tau = 1; tau <= tauMax; tau++) {
      let v = 0;
      for (let i = 0; i < win; i++) { const e = f[i] - f[i + tau]; v += e * e; }
      run += v;
      d[tau] = run > 0 ? v * tau / run : 1;
    }
    const thr = 0.14;
    let best = -1, bestV = 10;
    for (let tau = tauMin; tau < tauMax; tau++) {
      if (d[tau] < thr) {
        while (tau + 1 < tauMax && d[tau + 1] < d[tau]) tau++;
        best = tau; bestV = d[tau]; break;
      }
    }
    if (best < 0) for (let t = tauMin; t < tauMax; t++) if (d[t] < bestV) { bestV = d[t]; best = t; }
    if (!(best > tauMin && best < tauMax)) return [0, 1, rms];
    const a = d[best - 1], b = d[best], c = d[best + 1], den = a - 2 * b + c;
    const shift = Math.abs(den) > 1e-9 ? 0.5 * (a - c) / den : 0;
    return [best + Math.max(-0.5, Math.min(0.5, shift)), bestV, rms];
  }
}

const MCAP = 2048, HV = 4;

export class Tuner {
  constructor(sr) {
    this.sr = sr;
    let s = 16384; while (s < sr * 0.4) s <<= 1;
    this.size = s; this.mask = s - 1;
    const buf = () => new Float32Array(s);
    this.x0 = buf(); this.x1 = buf(); this.o0 = buf(); this.o1 = buf(); this.win = buf();
    this.vL = []; this.vR = []; this.vW = [];
    for (let i = 0; i < HV; i++) { this.vL.push(buf()); this.vR.push(buf()); this.vW.push(buf()); }
    this.D = sr > 60000 ? 4 : 2;
    let ds = 4096; while (ds < s / this.D) ds <<= 1;
    this.dsize = ds; this.dmask = ds - 1; this.dec = new Float32Array(ds);
    this.hop = Math.max(64, Math.floor(sr / 200));
    this.puv = Math.max(32, Math.floor(sr / 180));
    this.mPos = new Int32Array(MCAP); this.mPer = new Float32Array(MCAP); this.mRat = new Float32Array(MCAP).fill(1); this.mVoi = new Uint8Array(MCAP);
    this.mRatV = new Float32Array(HV * MCAP).fill(1);
    this.vSynth = [0, 0, 0, 0]; this.vK = [0, 0, 0, 0]; this.vRatio = [1, 1, 1, 1]; this.vWasOn = [false, false, false, false];
    this.pol = 1; this.polAcc = 0;
    this.hist = [0, 0, 0]; this.vibPhase = 0;
    this.p = tuneParams({});
    this.log = [];            // [[giriş, çıkış, hedef]] (sessiz: -1)
    this.curve = null; this.curveHop = 1; this.curveOff = 0; this.pcurve = null;
    this.ol = 0; this.or = 0;
    this.configure('tenor');
  }
  get harmActive() { return this.p.harm.some((h) => h.on && h.lvl > 0.001); }

  configure(input) {
    const fmin = tuneMinHz(input);
    this.detector = new PitchDetector(this.sr / this.D, fmin, input === 'bass' ? 600 : 1150);
    this.pmax = Math.ceil(this.sr / fmin) + 2;
    this.L = tuneLatency(input, this.sr);
    this.input = input;
    this.reset();
  }

  reset() {
    for (const b of [this.x0, this.x1, this.o0, this.o1, this.win, ...this.vL, ...this.vR, ...this.vW]) b.fill(0);
    this.vSynth = [0, 0, 0, 0]; this.vK = [0, 0, 0, 0]; this.vRatio = [1, 1, 1, 1];
    this.dec.fill(0);
    this.n = 0; this.decN = 0; this.decAcc = 0; this.decCnt = 0;
    this.mHead = 0; this.mCount = 0; this.mK = 0;
    this.lastMark = 0; this.synth = 0; this.lastVoiced = false; this.anaPos = 0;
    this.period = 0; this.voiced = false; this.ratio = 1; this.shift = 0; this.targetNote = -1; this.hold = 0; this.center = 0;
    this.unvoicedRun = 0;
  }

  perAt(pos) {
    const c = this.pcurve;
    if (!c || !c.length) return 0;
    const x = (pos - this.curveOff) / this.curveHop;
    const i = Math.max(0, Math.min(c.length - 1, Math.trunc(x))), j = Math.min(c.length - 1, i + 1);
    if (c[i] > 0 && c[j] > 0) { const f = Math.max(0, x - i); return c[i] + (c[j] - c[i]) * Math.min(1, f); }
    return c[Math.max(0, Math.min(c.length - 1, Math.round(x)))];
  }
  curveAt(pos) {
    const c = this.curve;
    if (!c || !c.length) return this.ratio;
    const x = (pos - this.curveOff) / this.curveHop;
    if (x <= 0) return c[0];
    const i = Math.trunc(x);
    if (i >= c.length - 1) return c[c.length - 1];
    return c[i] + (c[i + 1] - c[i]) * (x - i);
  }

  analyze() {
    const det = this.detector, need = det.need;
    if (this.decN <= need) return;
    for (let i = 0, k = this.decN - need; i < need; i++, k++) det.frame[i] = this.dec[k & this.dmask];
    const [tau, ap, rms] = det.detect();
    const lag = need - (det.win + (tau > 0 ? tau : det.tauMax)) / 2;
    this.anaPos = this.n - Math.trunc(lag * this.D);
    const sr = this.sr, dt = this.hop / sr;
    const isVoiced = tau > 0 && ap < 0.1 + this.p.tracking / 100 * 0.25 && rms > 0.0025;
    if (isVoiced) {
      let per = tau * this.D;
      const m = 12 * Math.log2(sr / per / 440) + 69;
      const h = this.hist;
      h[0] = h[1]; h[1] = h[2]; h[2] = m;
      let mm = m;
      if (this.voiced) {
        mm = [...h].sort((a, b) => a - b)[1];
        if (Math.abs(m - this.center) > 9 && ap > 0.1) mm = this.center;
      } else { this.hist = [m, m, m]; this.center = m; }
      per = sr / (440 * Math.pow(2, (mm - 69) / 12));
      this.period = Math.min(this.pmax, Math.max(sr / 1200, per));
      this.voiced = true; this.unvoicedRun = 0;
      this.correct(mm, dt);
    } else {
      this.unvoicedRun++;
      if (this.unvoicedRun > 2) { this.voiced = false; this.ratio = 1; this.targetNote = -1; this.hold = 0; this.vRatio = [1, 1, 1, 1]; }
      this.log.push([-1, -1, -1]);
    }
  }

  allowed(note) { return this.p.mask[((note % 12) + 12) % 12]; }

  harmOffset(iv, note, rf) {
    if (iv === '8vb') return -12;
    if (iv === '8va') return 12;
    if (iv === 'uni') return 0.09;
    const deg = { '3u': 2, '5u': 4, '3d': -2, '5d': -4 }[iv] ?? 2;
    const count = this.p.mask.filter((x) => x === 1).length;
    if (count >= 12 || count < 3) return { '3u': 4, '5u': 7, '3d': -3, '5d': -5 }[iv] ?? 4;
    const r = Math.round(note - rf), dir = deg > 0 ? 1 : -1;
    let x = r, c = 0, g = 0;
    while (c < Math.abs(deg) && g < 24) { x += dir; g++; if (this.allowed(x) === 1) c++; }
    return x - r;
  }

  correct(midi, dt) {
    const p = this.p;
    const cTau = p.classic ? 0.025 : 0.08;
    if (Math.abs(midi - this.center) > (p.classic ? 0.6 : 0.8)) this.center = midi; else this.center += (midi - this.center) * (1 - Math.exp(-dt / cTau));
    const center = this.center, vib = midi - center, base = center, rf = p.refCents / 100;
    let t = this.targetNote;
    if (t < 0 || Math.abs(base - t) > (p.classic ? 0.52 : 0.62) || this.allowed(Math.round(t - rf)) === 0) {
      let best = -1, bd = 99;
      const c = Math.round(base - rf);
      for (let nn = c - 7; nn <= c + 7; nn++) {
        if (this.allowed(nn) === 0) continue;
        const dd = Math.abs(nn + rf - base);
        if (dd < bd) { bd = dd; best = nn + rf; }
      }
      t = best;
    }
    if (t !== this.targetNote) { this.hold = 0; this.vibPhase = 0; } else this.hold += dt;
    this.targetNote = t;
    let outMidi = midi;
    if (t >= 0 && this.allowed(Math.round(t - rf)) === 1) {
      const dev = Math.abs(base - t), zone = p.classic ? 1 : 1 - 0.94 * (p.flex / 100);
      let w = 1;
      if (dev > zone) w = Math.max(0, 1 - (dev - zone) / zone);
      w = w * w * (3 - 2 * w);
      const hs = Math.min(1, Math.max(0, (this.hold - 0.12) / 0.33));
      const speed = p.classic ? p.speedMs : p.speedMs + p.humanize / 100 * 260 * hs * hs * (3 - 2 * hs);
      const a = speed < 0.5 ? 1 : 1 - Math.exp(-dt * 1000 / speed);
      this.shift += ((t - center) - this.shift) * a;
      const keep = p.classic ? 0 : speed / (speed + 28);
      outMidi = center + w * this.shift + vib * (w * keep + (1 - w)) * (1 + p.vibrato / 100);
    } else {
      this.shift = 0;
      outMidi = center + vib * (1 + p.vibrato / 100);
    }
    if (p.vibDepth > 0.5 && this.hold > p.vibDelay) {
      this.vibPhase += dt * p.vibRate;
      const fade = Math.min(1, (this.hold - p.vibDelay) / 0.35);
      outMidi += p.vibDepth / 100 * Math.sin(2 * Math.PI * this.vibPhase) * fade;
    }
    outMidi += p.transpose;
    this.ratio = Math.max(0.25, Math.min(4, Math.pow(2, (outMidi - midi) / 12)));
    for (let v = 0; v < HV; v++) {
      if (!p.harm[v].on) continue;
      const vm = outMidi + this.harmOffset(p.harm[v].iv, outMidi - p.transpose, rf);
      this.vRatio[v] = Math.max(0.25, Math.min(4, Math.pow(2, (vm - midi) / 12)));
    }
    const r2 = (x) => Math.round(x * 100) / 100;
    this.log.push([r2(midi), r2(outMidi), t >= 0 ? r2(t + p.transpose) : -1]);
  }

  s(i) { return this.x0[i & this.mask] + this.x1[i & this.mask]; }

  placeMarks() {
    const pm = MCAP - 1;
    for (;;) {
      let v = this.voiced && this.period > 0, per = this.period;
      if (this.pcurve) { const q = this.perAt(this.lastMark + this.puv); v = q > 0; per = Math.min(this.pmax, q); }
      const P = v ? per : this.puv;
      const pred = this.lastMark + Math.round(P);
      const reach = v ? Math.trunc(P * (this.lastVoiced ? 0.3 : 0.5)) : 0;
      if (pred + reach >= (this.pcurve ? this.n - 1 : Math.min(this.n - 1, this.anaPos))) return;
      let m = pred;
      if (v) {
        let best = -Infinity, bestN = -Infinity, mN = pred;
        for (let j = Math.max(this.lastMark + 8, pred - reach); j <= pred + reach; j++) {
          const val = this.s(j);
          if (val * this.pol > best) { best = val * this.pol; m = j; }
          if (-val * this.pol > bestN) { bestN = -val * this.pol; mN = j; }
        }
        this.polAcc = this.polAcc * 0.97 + (best - bestN);
        if (this.polAcc < -0.02) { this.pol = -this.pol; this.polAcc = -this.polAcc; m = mN; }
      }
      const k = (this.mHead + this.mCount) & pm;
      if (this.mCount === MCAP) {
        this.mHead = (this.mHead + 1) & pm; this.mK = Math.max(0, this.mK - 1);
        for (let h = 0; h < HV; h++) this.vK[h] = Math.max(0, this.vK[h] - 1);
      } else this.mCount++;
      this.mPos[k] = m; this.mPer[k] = v ? per : this.puv;
      this.mRat[k] = v ? (this.curve ? this.curveAt(m) : this.ratio) : 1; this.mVoi[k] = v ? 1 : 0;
      for (let h = 0; h < HV; h++) this.mRatV[h * MCAP + k] = v ? this.vRatio[h] : 1;
      this.lastMark = m; this.lastVoiced = v;
    }
  }

  placeGrains() {
    this.grains(-1);
    if (this.harmActive) for (let v = 0; v < HV; v++) if (this.p.harm[v].on) this.grains(v);
  }

  grains(v) {
    const p = this.p, pm = MCAP - 1, mask = this.mask, x0 = this.x0, x1 = this.x1;
    let st = v < 0 ? this.synth : this.vSynth[v];
    let kk = v < 0 ? this.mK : this.vK[v];
    const fr0 = Math.pow(2, (p.formant + (v >= 0 ? p.harm[v].fmt : 0)) / 12);
    const oL = v < 0 ? this.o0 : this.vL[v], oR = v < 0 ? this.o1 : this.vR[v], wb = v < 0 ? this.win : this.vW[v];
    const mix = v < 0 ? p.mix : 1;
    const uvGain = v >= 0 && p.harm[v].iv !== 'uni' ? 0.3 : 1;
    for (;;) {
      if (this.mCount <= 1) break;
      if (kk >= this.mCount) kk = this.mCount - 1;
      while (kk + 1 < this.mCount) {
        const a = this.mPos[(this.mHead + kk) & pm], b = this.mPos[(this.mHead + kk + 1) & pm];
        if (Math.abs(b - st) <= Math.abs(a - st)) kk++; else break;
      }
      const lastPos = this.mPos[(this.mHead + this.mCount - 1) & pm];
      if (lastPos <= st + (this.pmax >> 1)) break;
      const k = (this.mHead + kk) & pm, voi = this.mVoi[k] === 1;
      const m = voi ? this.mPos[k] : st;
      let per = this.mPer[k];
      if (voi && kk + 1 < this.mCount) {
        const k2 = (this.mHead + kk + 1) & pm;
        if (this.mVoi[k2]) { const sp = this.mPos[k2] - this.mPos[k]; if (sp > per * 0.6 && sp < per * 1.6) per = sp; }
      }
      const r = v < 0 ? this.mRat[k] : this.mRatV[v * MCAP + k];
      const half = Math.max(16, Math.round(per));
      let fr = fr0;
      if (!p.preserve && voi) fr *= Math.min(1.5, Math.max(0.67, r));
      fr = voi ? Math.min(1.5, Math.max(0.67, fr)) : 1;
      if (m + Math.trunc(half * fr) + 2 >= this.n) break;
      const gm = voi ? mix : mix * uvGain, inv = 1 / half;
      for (let j = -half; j < half; j++) {
        const w = 0.5 - 0.5 * Math.cos(Math.PI * (j + half) * inv);
        const src = m + j * fr, i0 = Math.floor(src), f = src - i0;
        const a0 = x0[i0 & mask], b0 = x0[(i0 + 1) & mask], a1 = x1[i0 & mask], b1 = x1[(i0 + 1) & mask];
        const o = (st + j) & mask;
        oL[o] += w * (a0 + (b0 - a0) * f) * gm;
        oR[o] += w * (a1 + (b1 - a1) * f) * gm;
        wb[o] += w;
      }
      st += voi ? Math.max(16, Math.round(per / r)) : half;
    }
    if (v < 0) { this.synth = st; this.mK = kk; } else { this.vSynth[v] = st; this.vK[v] = kk; }
  }

  /// bir örnek işle: sonuç this.ol / this.or
  process(l, r) {
    const mask = this.mask, i = this.n & mask, p = this.p;
    this.x0[i] = l; this.x1[i] = r;
    this.decAcc += (l + r) * 0.5;
    if (++this.decCnt === this.D) { this.dec[this.decN & this.dmask] = this.decAcc / this.D; this.decN++; this.decAcc = 0; this.decCnt = 0; }
    this.n++;
    if (this.n % this.hop === 0 && !this.pcurve) this.analyze();   // çevrimdışı düzeltmede perde eğrisi hazır
    this.placeMarks();
    this.placeGrains();
    const o = this.n - 1 - this.L;
    if (o < 0) { this.ol = 0; this.or = 0; return; }
    const j = o & mask, w = this.win[j];
    const g = w > 0.001 ? 1 / Math.max(w, 0.4) : 0, dry = 1 - p.mix;
    let outL = this.o0[j] * g + this.x0[j] * dry, outR = this.o1[j] * g + this.x1[j] * dry;
    this.o0[j] = 0; this.o1[j] = 0; this.win[j] = 0;
    for (let v = 0; v < HV; v++) {
      const hv = p.harm[v], on = hv.on && hv.lvl > 0.001;
      if (on !== this.vWasOn[v]) {
        this.vWasOn[v] = on;
        this.vL[v].fill(0); this.vR[v].fill(0); this.vW[v].fill(0);
        this.vSynth[v] = this.synth; this.vK[v] = this.mK;
      }
      if (!on) { this.vSynth[v] = this.synth; continue; }
      const dl = hv.iv === 'uni' ? Math.trunc(0.018 * this.sr) : 0, j2 = (o - dl) & mask, w2 = this.vW[v][j2];
      const g2 = w2 > 0.001 ? hv.lvl / Math.max(w2, 0.4) : 0;
      const ang = (Math.min(1, Math.max(-1, hv.pan)) + 1) * Math.PI / 4;
      outL += this.vL[v][j2] * g2 * Math.cos(ang) * 1.4142;
      outR += this.vR[v][j2] * g2 * Math.sin(ang) * 1.4142;
      this.vL[v][j2] = 0; this.vR[v][j2] = 0; this.vW[v][j2] = 0;
      if (this.vSynth[v] < o - this.pmax) this.vSynth[v] = o;
    }
    if (this.synth < o - this.pmax) this.synth = o;
    this.ol = outL; this.or = outR;
  }
}
