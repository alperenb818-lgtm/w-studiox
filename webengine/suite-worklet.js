// W-Master: şarkının tamamına uygulanan mastering işlemcisi (Suite.swift SuiteKernel'in birebir karşılığı).
// Zincir: Denge → EQ → Ton eşleme → Dengeleyici → Netlik → Bas odak
//         → [4 bant: Dinamik → Vuruş → Isıtıcı → Genişlik] → Yükseltici → Dither
import { v, curve, adCenters, thirds, BQ, thirdBands } from './suite-sk.js';

const db2a = (d) => Math.pow(10, d / 20);
const a2db = (a) => 20 * Math.log10(Math.max(a, 1e-9));
const coef = (ms, sr) => 1 - Math.exp(-1 / (Math.max(ms, 0.05) * 0.001 * sr));

// filtre havuzu yerleşimi (kanal başına 128)
const fEQ = 0, fMatch = 8, fStab = 39, fClar = 48, fBass = 57, fLow = 59, fSplit = 63, fDC = 83;
const fStabD = 256, fClarD = 265, fVoc = 274;
const sStabLv = 0, sStabG = 9, sClarLv = 18, sClarG = 27, sDynEnv = 40, sImpF = 48, sImpS = 52, sMisc = 60;

function shape(x, m) {
  switch (m) {
    case 1: return x / (1 + Math.abs(x));
    case 2: return x >= 0 ? Math.tanh(x) : Math.tanh(1.35 * x) / 1.35;
    case 3: return Math.tanh(x + 0.18 * x * x) - Math.tanh(0.18 * x * x) * 0.5;
    case 4: { const c = Math.max(-1, Math.min(1, x)); return 1.5 * c - 0.5 * c * c * c; }
    default: return Math.tanh(x);
  }
}

class SuiteProc extends AudioWorkletProcessor {
  constructor() {
    super();
    const sr = sampleRate;
    this.sr = sr;
    this.enabled = false; this.s = null; this.dirty = true;
    this.F = new Float64Array(300 * 7);
    for (let i = 0; i < 300; i++) this.F[i * 7] = 1;
    this.S = new Float64Array(512);
    this.blockCount = 0;
    this.L = Math.max(16, Math.min(400, Math.floor(sr * 0.0015)));
    this.D = this.L - 1 + 8;
    this.dly = new Float32Array(1024); this.req = new Float64Array(1024); this.box = new Float64Array(1024);
    this.hist = new Float64Array(32); this.tpc = new Float64Array(48); this.T = new Float64Array(32);
    for (let ph = 1; ph <= 3; ph++) {
      const fr = ph / 4; let sum = 0;
      for (let k = 0; k < 16; k++) {
        const x = k - 7 - fr, sinc = Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x), w = 0.5 + 0.5 * Math.cos(Math.PI * x / 8.5);
        this.tpc[(ph - 1) * 16 + k] = sinc * w; sum += sinc * w;
      }
      for (let k = 0; k < 16; k++) this.tpc[(ph - 1) * 16 + k] /= sum;
    }
    this.haas = new Float32Array(2048); this.haasPos = 0;
    this.rnd = 0x9E3779B9 >>> 0; this.dErr = [0, 0];
    this.cLL = 0; this.cRR = 0; this.cLR = 0;
    this.spec = new Float32Array(8192); this.specW = 0;
    this.stabTarget = new Float64Array(9); this.M = new Float64Array(31);
    this.excModes = [0, 0, 0, 0];
    this.mLim = 0; this.mDyn = [0, 0, 0, 0];
    this.sendN = Math.round(sr * 0.05); this.n = 0; this.specN = 0;
    this.reset();
    this.port.onmessage = (e) => {
      const d = e.data;
      if ('settings' in d) {
        const s = d.settings || { on: false, p: {} };
        const wasOn = this.enabled;
        this.s = s; this.enabled = !!(d.enabled && s.on);
        const t = curve(s); for (let i = 0; i < 9; i++) this.stabTarget[i] = t[i];
        const m = s.match || []; for (let i = 0; i < 31; i++) this.M[i] = m[i] || 0;
        this.dirty = true;
        if (this.enabled && !wasOn) this.reset();
      }
    };
  }

  reset() {
    const F = this.F, S = this.S;
    for (let i = 0; i < 300; i++) { F[i * 7 + 5] = 0; F[i * 7 + 6] = 0; }
    S.fill(0);
    for (let i = 0; i < 9; i++) { S[sStabLv + i] = -60; S[sClarLv + i] = -60; }
    for (let b = 0; b < 4; b++) S[sDynEnv + b] = -90;
    this.dly.fill(0); this.req.fill(1); this.box.fill(1);
    this.boxSum = [this.L, this.L]; this.env = [1, 1]; this.lpos = 0; this.dpos = 0;
    this.hist.fill(0); this.haas.fill(0); this.haasPos = 0; this.dErr = [0, 0];
  }

  set(i, c) { const F = this.F, o = i * 7; F[o] = c[0]; F[o + 1] = c[1]; F[o + 2] = c[2]; F[o + 3] = c[3]; F[o + 4] = c[4]; }
  run(i, x) {
    const F = this.F, o = i * 7;
    const y = F[o] * x + F[o + 5];
    F[o + 5] = F[o + 1] * x - F[o + 3] * y + F[o + 6];
    F[o + 6] = F[o + 2] * x - F[o + 4] * y;
    return y;
  }

  refresh() {
    const sr = this.sr, p = (k) => v(this.s, k);
    const P = this.P = {};
    for (const k of ['bal.on', 'eq.on', 'match.on', 'stab.on', 'clar.on', 'low.on', 'dyn.on', 'imp.on', 'exc.on', 'img.on', 'max.on', 'dith.on',
      'bal.bass', 'bal.voc', 'bal.drum', 'low.mode', 'low.contrast', 'low.gain', 'dyn.mix', 'dyn.rms', 'exc.mix', 'img.st',
      'max.ceil', 'max.gain', 'max.char', 'max.tp', 'max.clip', 'max.trans', 'max.up', 'max.link', 'dith.bits', 'dith.shape',
      'stab.speed', 'clar.speed', 'stab.amt', 'stab.smooth', 'stab.cut', 'clar.amt', 'clar.tilt', 'clar.lo']) P[k] = p(k);
    P.eqB = []; P.dynTh = []; P.dynR = []; P.dynA = []; P.dynRl = []; P.dynG = []; P.imp = []; P.exc = []; P.img = [];
    for (let b = 1; b <= 8; b++) P.eqB.push(p(`eq.${b}.on`) > 0.5);
    for (let b = 1; b <= 4; b++) {
      P.dynTh.push(p(`dyn.${b}.th`)); P.dynR.push(Math.max(1, p(`dyn.${b}.ratio`))); P.dynA.push(p(`dyn.${b}.atk`)); P.dynRl.push(p(`dyn.${b}.rel`));
      P.dynG.push(p(`dyn.${b}.gain`)); P.imp.push(p(`imp.${b}.amt`) / 100); P.exc.push(p(`exc.${b}.amt`) / 100); P.img.push(p(`img.${b}.w`));
      this.excModes[b - 1] = Math.trunc(p(`exc.${b}.mode`));
    }
    for (let c = 0; c < 2; c++) {
      const o = c * 128, amt = p('eq.amt') / 100;
      for (let b = 0; b < 8; b++) {
        const f = p(`eq.${b + 1}.f`), g = p(`eq.${b + 1}.g`) * amt, q = Math.max(0.1, p(`eq.${b + 1}.q`));
        const bq = b === 0 ? BQ.highpass(f, sr, q) : b === 1 ? BQ.lowShelf(f, g, q, sr) : b === 6 ? BQ.highShelf(f, g, q, sr) : b === 7 ? BQ.lowpass(Math.min(f, sr * 0.45), sr, q) : BQ.peaking(f, g, q, sr);
        this.set(o + fEQ + b, bq);
      }
      const ma = p('match.amt') / 100;
      for (let b = 0; b < 31; b++) this.set(o + fMatch + b, BQ.peaking(thirds[b], this.M[b] * ma, 4.3, sr));
      this.set(o + fBass, BQ.lowpass(120, sr)); this.set(o + fBass + 1, BQ.lowpass(120, sr));
      const lf = p('low.f');
      this.set(o + fLow, BQ.lowpass(lf, sr)); this.set(o + fLow + 1, BQ.lowpass(lf, sr));
      this.set(o + fLow + 2, BQ.highpass(lf, sr)); this.set(o + fLow + 3, BQ.highpass(lf, sr));
      const x1 = p('x1'), x2 = Math.max(x1 * 1.5, p('x2')), x3 = Math.max(x2 * 1.5, p('x3')), s = o + fSplit;
      for (const [f, k] of [[x2, 0], [x1, 4], [x3, 8], [x3, 12], [x1, 16]]) {
        this.set(s + k, BQ.lowpass(f, sr)); this.set(s + k + 1, BQ.lowpass(f, sr)); this.set(s + k + 2, BQ.highpass(f, sr)); this.set(s + k + 3, BQ.highpass(f, sr));
      }
      this.set(o + fDC, BQ.highpass(5, sr));
    }
    for (let i = 0; i < 9; i++) { this.set(fStabD + i, BQ.bandpass(adCenters[i], 1.4, sr)); this.set(fClarD + i, BQ.bandpass(adCenters[i], 1.4, sr)); }
    this.set(fVoc, BQ.highpass(250, sr)); this.set(fVoc + 1, BQ.lowpass(5000, sr));
  }

  adaptive() {
    const sr = this.sr, sp = sr / 32, S = this.S, P = this.P;
    if (P['stab.on'] > 0.5) {
      const amt = P['stab.amt'] / 100, smooth = coef(50 + P['stab.smooth'] * 20, sp), cut = P['stab.cut'] > 0.5;
      let ref = 0;
      for (let i = 2; i <= 6; i++) ref += S[sStabLv + i] - this.stabTarget[i];
      ref /= 5;
      for (let i = 0; i < 9; i++) {
        const lv = S[sStabLv + i];
        let want = lv < -70 ? 0 : (this.stabTarget[i] + ref - lv) * amt;
        want = Math.max(-9, Math.min(9, want));
        if (cut) want = Math.min(0, want);
        const gi = sStabG + i;
        S[gi] += (want - S[gi]) * smooth;
        const c = BQ.peaking(adCenters[i], S[gi], 1.1, sr);
        this.set(fStab + i, c); this.set(128 + fStab + i, c);
      }
    }
    if (P['clar.on'] > 0.5) {
      const amt = P['clar.amt'] / 100, tilt = P['clar.tilt'], lo = P['clar.lo'], sm = coef(80, sp);
      let ref = 0;
      for (let i = 3; i <= 5; i++) ref += S[sClarLv + i] - tilt * Math.log2(adCenters[i] / 1000);
      ref /= 3;
      for (let i = 0; i < 9; i++) {
        const fc = adCenters[i], lv = S[sClarLv + i];
        let want = 0;
        if (fc >= lo * 0.9 && lv > -70) want = Math.max(-2, Math.min(6, (ref + tilt * Math.log2(fc / 1000) - lv) * amt * 0.6));
        const gi = sClarG + i;
        S[gi] += (want - S[gi]) * sm;
        const c = BQ.peaking(fc, S[gi], 1.1, sr);
        this.set(fClar + i, c); this.set(128 + fClar + i, c);
      }
    }
  }

  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0];
    const n = out[0].length;
    if (!inp.length) { for (const o of out) o.fill(0); return true; }
    const i0 = inp[0], i1 = inp[1] || inp[0], o0 = out[0], o1 = out[1];
    if (!this.enabled) {
      o0.set(i0); if (o1) o1.set(i1);
      this.mLim = 0; this.tickMeters(n, false);
      return true;
    }
    if (this.dirty) { this.dirty = false; this.refresh(); }
    const sr = this.sr, P = this.P, S = this.S, T = this.T, ms = sMisc, run = (i, x) => this.run(i, x);
    const balOn = P['bal.on'] > 0.5, eqOn = P['eq.on'] > 0.5, matchOn = P['match.on'] > 0.5, stabOn = P['stab.on'] > 0.5, clarOn = P['clar.on'] > 0.5;
    const lowOn = P['low.on'] > 0.5, dynOn = P['dyn.on'] > 0.5, impOn = P['imp.on'] > 0.5, excOn = P['exc.on'] > 0.5, imgOn = P['img.on'] > 0.5;
    const maxOn = P['max.on'] > 0.5, dithOn = P['dith.on'] > 0.5, bandsOn = dynOn || impOn || excOn || imgOn;
    const gBass = db2a(P['bal.bass']) - 1, gVoc = db2a(P['bal.voc']) - 1, drum = P['bal.drum'];
    const lowPunch = P['low.mode'] < 0.5;
    const lfA = coef(lowPunch ? 2 : 10, sr), lfR = coef(lowPunch ? 40 : 100, sr), lsA = coef(lowPunch ? 40 : 100, sr), lsR = coef(lowPunch ? 300 : 600, sr);
    const lowC = P['low.contrast'] / 100, lowG = db2a(P['low.gain']);
    for (let b = 0; b < 4; b++) { T[16 + b] = coef(P.dynA[b], sr); T[20 + b] = coef(P.dynRl[b], sr); T[24 + b] = 0; }
    const dMix = P['dyn.mix'] / 100, rms = P['dyn.rms'] > 0.5;
    const iFA = coef(1, sr), iFR = coef(30, sr), iSA = coef(30, sr), iSR = coef(250, sr);
    const excMix = P['exc.mix'] / 100;
    const st = P['img.st'] / 100 * 0.5, hd = Math.min(2000, Math.floor(sr * 0.011));
    const ceil = db2a(Math.min(0, P['max.ceil'])), gain = db2a(P['max.gain']);
    const char = Math.max(0, Math.min(10, P['max.char'])), relC = coef(1 + char * char * 2, sr);
    const tp = P['max.tp'] > 0.5, clip = P['max.clip'] / 100, trans = P['max.trans'] / 100, up = P['max.up'], link = P['max.link'] / 100;
    const upA = coef(300, sr);
    const bits = Math.max(8, Math.min(24, P['dith.bits'])), q = Math.pow(2, bits - 1), shapeA = P['dith.shape'] > 0.5 ? 1 : 0;
    const sA = coef(P['stab.speed'] * 10 + 30, sr), cA = coef(P['clar.speed'] * 10 + 30, sr);
    const L = this.L, D = this.D, hist = this.hist, tpc = this.tpc, req = this.req, box = this.box, dly = this.dly, env = this.env, boxSum = this.boxSum;
    let limMin = 1;

    for (let i = 0; i < n; i++) {
      let l = i0[i], r = i1[i];
      if (balOn) {
        if (gBass !== 0) { const bl = run(fBass + 1, run(fBass, l)), br = run(128 + fBass + 1, run(128 + fBass, r)); l += gBass * bl; r += gBass * br; }
        if (gVoc !== 0) { const m = run(fVoc + 1, run(fVoc, (l + r) * 0.5)); l += gVoc * m; r += gVoc * m; }
        if (drum !== 0) {
          const a = Math.max(Math.abs(l), Math.abs(r));
          S[ms] += (a - S[ms]) * (a > S[ms] ? iFA : iFR);
          S[ms + 1] += (a - S[ms + 1]) * (a > S[ms + 1] ? iSA : iSR);
          const rdb = Math.max(0, a2db(S[ms] + 1e-9) - a2db(S[ms + 1] + 1e-9));
          const g = db2a(Math.max(-12, Math.min(12, drum / 12 * 2 * rdb))); l *= g; r *= g;
        }
      }
      if (eqOn) for (let b = 0; b < 8; b++) if (P.eqB[b]) { l = run(fEQ + b, l); r = run(128 + fEQ + b, r); }
      if (matchOn) for (let b = 0; b < 31; b++) if (this.M[b] !== 0) { l = run(fMatch + b, l); r = run(128 + fMatch + b, r); }
      if (stabOn || clarOn) {
        const m = (l + r) * 0.5;
        if (stabOn) {
          for (let b = 0; b < 9; b++) { const y = run(fStabD + b, m); S[200 + b] += (y * y - S[200 + b]) * sA; }
          for (let b = 0; b < 9; b++) { l = run(fStab + b, l); r = run(128 + fStab + b, r); }
        }
        if (clarOn) {
          for (let b = 0; b < 9; b++) { const y = run(fClarD + b, m); S[220 + b] += (y * y - S[220 + b]) * cA; }
          for (let b = 0; b < 9; b++) { l = run(fClar + b, l); r = run(128 + fClar + b, r); }
        }
        if (++this.blockCount >= 32) {
          this.blockCount = 0;
          for (let b = 0; b < 9; b++) { S[sStabLv + b] = 10 * Math.log10(Math.max(S[200 + b], 1e-12)); S[sClarLv + b] = 10 * Math.log10(Math.max(S[220 + b], 1e-12)); }
          this.adaptive();
        }
      }
      if (lowOn) {
        const ll = run(fLow + 1, run(fLow, l)), lr = run(128 + fLow + 1, run(128 + fLow, r));
        const hl = run(fLow + 3, run(fLow + 2, l)), hr = run(128 + fLow + 3, run(128 + fLow + 2, r));
        const a = Math.max(Math.abs(ll), Math.abs(lr));
        S[ms + 2] += (a - S[ms + 2]) * (a > S[ms + 2] ? lfA : lfR);
        S[ms + 3] += (a - S[ms + 3]) * (a > S[ms + 3] ? lsA : lsR);
        const rdb = a2db(S[ms + 2] + 1e-9) - a2db(S[ms + 3] + 1e-9);
        const g = db2a(Math.max(-12, Math.min(12, lowC * 1.5 * rdb))) * lowG;
        l = hl + ll * g; r = hr + lr * g;
      }
      if (bandsOn) {
        for (let c = 0; c < 2; c++) {
          const s = c * 128 + fSplit, x = c === 0 ? l : r;
          let lo = run(s + 1, run(s, x)), hi = run(s + 3, run(s + 2, x));
          lo = run(s + 13, run(s + 12, lo)) + run(s + 15, run(s + 14, lo));
          hi = run(s + 17, run(s + 16, hi)) + run(s + 19, run(s + 18, hi));
          const o = c * 4;
          T[o] = run(s + 5, run(s + 4, lo)); T[o + 1] = run(s + 7, run(s + 6, lo));
          T[o + 2] = run(s + 9, run(s + 8, hi)); T[o + 3] = run(s + 11, run(s + 10, hi));
        }
        for (let b = 0; b < 4; b++) {
          let xl = T[b], xr = T[4 + b];
          if (dynOn) {
            const e = sDynEnv + b;
            const lv = rms ? 10 * Math.log10(Math.max((xl * xl + xr * xr) * 0.5, 1e-12)) : a2db(Math.max(Math.abs(xl), Math.abs(xr)));
            const cur = S[e];
            S[e] = cur + (lv - cur) * (lv > cur ? T[16 + b] : T[20 + b]);
            const ra = P.dynR[b], over = S[e] - P.dynTh[b];
            let gr = 0;
            if (over > 3) gr = (1 / ra - 1) * over; else if (over > -3) gr = (1 / ra - 1) * (over + 3) * (over + 3) / 12;
            if (-gr > T[24 + b]) T[24 + b] = -gr;
            const g = 1 - dMix + db2a(gr + P.dynG[b]) * dMix;
            xl *= g; xr *= g;
          }
          if (impOn) {
            const amt = P.imp[b];
            if (amt !== 0) {
              const a = Math.max(Math.abs(xl), Math.abs(xr)), f = sImpF + b, s2 = sImpS + b;
              S[f] += (a - S[f]) * (a > S[f] ? iFA : iFR);
              S[s2] += (a - S[s2]) * (a > S[s2] ? iSA : iSR);
              const g = db2a(Math.max(-10, Math.min(10, amt * (a2db(S[f] + 1e-9) - a2db(S[s2] + 1e-9)))));
              xl *= g; xr *= g;
            }
          }
          if (excOn) {
            const a = P.exc[b];
            if (a > 0) {
              const k = 1 + a * 24, m = this.excModes[b], w = excMix * (0.5 + a);
              xl += (shape(k * xl, m) / k - xl) * w;
              xr += (shape(k * xr, m) / k - xr) * w;
            }
          }
          if (imgOn) {
            const mid = (xl + xr) * 0.5, side = (xl - xr) * 0.5 * Math.max(0, 1 + P.img[b] / 100);
            xl = mid + side; xr = mid - side;
          }
          T[b] = xl; T[4 + b] = xr;
        }
        l = T[0] + T[1] + T[2] + T[3];
        r = T[4] + T[5] + T[6] + T[7];
        if (imgOn && st > 0) {
          const m = (T[1] + T[2] + T[3] + T[5] + T[6] + T[7]) * 0.5;
          this.haas[this.haasPos] = m;
          const d = this.haas[(this.haasPos - hd + 2048) & 2047];
          this.haasPos = (this.haasPos + 1) & 2047;
          l += st * d; r -= st * d;
        }
      }
      if (excOn) { l = run(fDC, l); r = run(128 + fDC, r); }
      if (maxOn) {
        if (up > 0) {
          S[ms + 4] += ((l * l + r * r) * 0.5 - S[ms + 4]) * upA;
          const want = Math.max(0, Math.min(up, (-24 - 10 * Math.log10(Math.max(S[ms + 4], 1e-12))) * 0.5));
          S[ms + 5] += (want - S[ms + 5]) * upA;
          const g = db2a(S[ms + 5]); l *= g; r *= g;
        }
        if (trans > 0) {
          const a = Math.max(Math.abs(l), Math.abs(r));
          S[ms + 6] += (a - S[ms + 6]) * (a > S[ms + 6] ? iFA : iFR);
          S[ms + 7] += (a - S[ms + 7]) * (a > S[ms + 7] ? iSA : iSR);
          const g = db2a(Math.min(6, trans * Math.max(0, a2db(S[ms + 6] + 1e-9) - a2db(S[ms + 7] + 1e-9)))); l *= g; r *= g;
        }
        l *= gain; r *= gain;
        if (clip > 0) {
          const t = ceil * (1 - clip * 0.5), k = ceil * 1.25 - t;
          if (Math.abs(l) > t) l = Math.sign(l) * (t + k * Math.tanh((Math.abs(l) - t) / k));
          if (Math.abs(r) > t) r = Math.sign(r) * (t + k * Math.tanh((Math.abs(r) - t) / k));
        }
        for (let c = 0; c < 2; c++) {
          const x = c === 0 ? l : r, h = c * 16;
          hist.copyWithin(h, h + 1, h + 16);
          hist[h + 15] = x;
          let m = Math.abs(hist[h + 7]);
          if (tp) {
            for (let ph = 0; ph < 3; ph++) {
              let y = 0;
              for (let k = 0; k < 16; k++) y += hist[h + k] * tpc[ph * 16 + k];
              if (Math.abs(y) > m) m = Math.abs(y);
            }
          } else m = Math.max(m, Math.abs(hist[h + 8]));
          T[8 + c] = Math.min(1, ceil / Math.max(m, 1e-9));
        }
        const rm = Math.min(T[8], T[9]);
        for (let c = 0; c < 2; c++) {
          const o = c * 512;
          req[o + this.lpos] = link * rm + (1 - link) * T[8 + c];
          let hold = 1;
          for (let k = 0; k < L; k++) if (req[o + k] < hold) hold = req[o + k];
          if (hold < env[c]) env[c] = hold; else env[c] += (hold - env[c]) * relC;
          boxSum[c] += env[c] - box[o + this.lpos];
          box[o + this.lpos] = env[c];
          const g = boxSum[c] / L;
          const delayed = dly[o + this.dpos];
          dly[o + this.dpos] = c === 0 ? l : r;
          T[10 + c] = Math.max(-ceil, Math.min(ceil, delayed * g));
          if (g < limMin) limMin = g;
        }
        this.lpos = this.lpos + 1 === L ? 0 : this.lpos + 1;
        this.dpos = this.dpos + 1 === D ? 0 : this.dpos + 1;
        l = T[10]; r = T[11];
      }
      if (dithOn) {
        for (let c = 0; c < 2; c++) {
          let x32 = this.rnd;
          x32 = (x32 ^ (x32 << 13)) >>> 0; x32 = (x32 ^ (x32 >>> 17)) >>> 0; x32 = (x32 ^ (x32 << 5)) >>> 0;
          const u1 = x32 / 4294967296;
          x32 = (x32 ^ (x32 << 13)) >>> 0; x32 = (x32 ^ (x32 >>> 17)) >>> 0; x32 = (x32 ^ (x32 << 5)) >>> 0;
          const u2 = x32 / 4294967296;
          this.rnd = x32;
          const x = (c === 0 ? l : r) - shapeA * this.dErr[c];
          const qd = Math.round(x * q + u1 - u2) / q;
          this.dErr[c] = qd - x;
          if (c === 0) l = qd; else r = qd;
        }
      }
      o0[i] = l; if (o1) o1[i] = r;
      this.cLL = this.cLL * 0.9995 + l * l; this.cRR = this.cRR * 0.9995 + r * r; this.cLR = this.cLR * 0.9995 + l * r;
      this.spec[this.specW] = (l + r) * 0.5;
      this.specW = (this.specW + 1) & 8191;
    }
    const lim = maxOn ? -a2db(limMin) : 0;
    if (lim > this.mLim) this.mLim = lim;
    for (let b = 0; b < 4; b++) { const d = dynOn ? T[24 + b] : 0; if (d > this.mDyn[b]) this.mDyn[b] = d; }
    this.tickMeters(n, true);
    return true;
  }

  tickMeters(n, on) {
    this.n += n;
    if (this.n < this.sendN) return;
    this.n = 0;
    const den = Math.sqrt(this.cLL * this.cRR);
    const msg = { lim: this.mLim, dyn: this.mDyn.slice(), corr: den > 1e-9 ? this.cLR / den : 1 };
    if (on && (this.specN = (this.specN + 1) % 2) === 0) {
      const N = 4096, x = new Float64Array(N);
      for (let i = 0; i < N; i++) x[i] = this.spec[(this.specW - N + i + 8192) & 8191];
      msg.spec = thirdBands(x, this.sr);
    }
    this.port.postMessage(msg);
    this.mLim = 0; this.mDyn = [0, 0, 0, 0];
  }
}
registerProcessor('wsx-suite', SuiteProc);
