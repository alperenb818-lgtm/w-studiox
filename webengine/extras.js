// Ek özellikler (tarayıcı): beat'in tonu, tempo, klibi tempoya/tona uydurma, detone düzeltme, gecikme ölçümü.
// Analysis.swift, KeyDetect.swift, PitchFix.swift ve Ops.swift measureLatency karşılığı.
import { emit, toast, newId, clamp, encodeWav } from './engine.js';
import { files } from './store.js';
import { Tuner, tuneMinHz, tuneParams, SCALES } from './tuner.js';

const yieldUI = () => new Promise((r) => setTimeout(r, 0));

// ---------------------------------------------------------------- FFT (önceden hesaplanmış dönüşlerle)
class FFT {
  constructor(n) {
    this.n = n; this.re = new Float64Array(n); this.im = new Float64Array(n);
    this.rev = new Uint32Array(n);
    for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; this.rev[i] = j; }
    this.cos = new Float64Array(n / 2); this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) { this.cos[i] = Math.cos(2 * Math.PI * i / n); this.sin[i] = -Math.sin(2 * Math.PI * i / n); }
    this.win = new Float64Array(n);
    for (let i = 0; i < n; i++) this.win[i] = 0.8165 * (1 - Math.cos(2 * Math.PI * i / n));   // vDSP_HANN_NORM
  }
  run(re, im) {
    const n = this.n, rev = this.rev;
    for (let i = 1; i < n; i++) { const j = rev[i]; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1, step = n / len;
      for (let i = 0; i < n; i += len) {
        for (let k = 0, t = 0; k < half; k++, t += step) {
          const wr = this.cos[t], wi = this.sin[t], p = i + k, q = p + half;
          const tr = re[q] * wr - im[q] * wi, ti = re[q] * wi + im[q] * wr;
          re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
        }
      }
    }
  }
  /// x[start..start+n] → genlik (n/2), vDSP ölçeğiyle (2×)
  mag(x, start = 0) {
    const n = this.n, re = this.re, im = this.im, w = this.win;
    for (let i = 0; i < n; i++) { re[i] = x[start + i] * w[i]; im[i] = 0; }
    this.run(re, im);
    const out = new Float32Array(n / 2);
    for (let k = 0; k < n / 2; k++) out[k] = 2 * Math.sqrt(re[k] * re[k] + im[k] * im[k]);
    return out;
  }
}

/// AudioBuffer → mono, yaklaşık hedef hıza seyreltilmiş (en çok maxSec)
function readMono(buf, offset = 0, length = null, target = 11025, maxSec = 240) {
  const rate = buf.sampleRate, dec = Math.max(1, Math.floor(rate / target)), outRate = rate / dec;
  const start = Math.max(0, Math.floor(offset * rate));
  const total = Math.min(buf.length - start, Math.floor((length != null ? Math.min(length, maxSec) : maxSec) * rate));
  if (total <= 0) return null;
  const ch = [...Array(buf.numberOfChannels)].map((_, c) => buf.getChannelData(c)), C = ch.length;
  const out = new Float32Array(Math.floor(total / dec));
  for (let o = 0; o < out.length; o++) {
    let acc = 0;
    for (let j = 0, i = start + o * dec; j < dec; j++, i++) { let v = 0; for (let c = 0; c < C; c++) v += ch[c][i]; acc += v / C; }
    out[o] = acc / dec;
  }
  return [out, outRate];
}

const isRecorded = (c) => c.name.startsWith('Take ') || c.name === 'Kurtarılan kayıt' || /-take\d+\.(wav|caf)$/.test(c.file);

// ---------------------------------------------------------------- ton bulma
const KD = {
  bps: 5, octaves: 7, fmin: 32.703 * Math.pow(2, -2 / 60),
  kMaj: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  kMin: [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
  majS: [0, 2, 4, 5, 7, 9, 11], hminS: [0, 2, 3, 5, 7, 8, 11], w5: [0.3, 0.7, 1, 0.7, 0.3],
};

async function logSpec(x, rate, n, hop) {
  const nb = 12 * KD.bps * KD.octaves, fft = new FFT(n), kern = [];
  for (let b = 0; b < nb; b++) {
    const cf = KD.fmin * Math.pow(2, b / (12 * KD.bps)), bw = Math.max(cf * (Math.pow(2, 1 / 60) - 1), rate / n);
    const lo = Math.floor((cf - bw) * n / rate), hi = Math.ceil((cf + bw) * n / rate), row = [];
    for (let k = Math.max(0, lo); k <= Math.min(n / 2 - 1, Math.max(0, hi)); k++) {
      const f = k * rate / n;
      if (f > cf - bw && f < cf + bw) row.push([k, 1 - Math.abs(f - cf) / bw]);
    }
    kern.push(row);
  }
  const out = [];
  let cnt = 0;
  for (let i = 0; i + n <= x.length; i += hop) {
    const m = fft.mag(x, i), r = new Float32Array(nb);
    for (let b = 0; b < nb; b++) { let s = 0; for (const [k, w] of kern[b]) s += m[k] * w; r[b] = Math.sqrt(s); }
    out.push(r);
    if (++cnt % 100 === 0) await yieldUI();
  }
  return out;
}
function whiten(S, sub) {
  const w = 12 * KD.bps, h = w / 2;
  return S.map((r) => {
    const nb = r.length, pre = new Float64Array(nb + w + 1);
    for (let i = 0; i < nb + w; i++) pre[i + 1] = pre[i] + r[Math.min(nb - 1, Math.max(0, i - h))];
    const o = new Float32Array(nb);
    for (let i = 0; i < nb; i++) { const mean = (pre[i + w] - pre[i]) / w; o[i] = Math.max(0, r[i] - mean * sub); }
    return o;
  });
}
function clean(S, med, sub = 1) {
  const T = S.length;
  if (!T) return S;
  const nb = S[0].length, M = S.map((r) => Float32Array.from(r));
  if (med > 1) {
    const h = med >> 1, win = new Float32Array(med);
    for (let b = 0; b < nb; b++) for (let t = 0; t < T; t++) {
      for (let j = 0; j < med; j++) win[j] = S[Math.min(T - 1, Math.max(0, t - h + j))][b];
      win.sort(); M[t][b] = win[h];
    }
  }
  return whiten(M, sub);
}
function tuning(S) {
  let zr = 0, zi = 0, ws = 0;
  const bps = KD.bps;
  for (const r of S) for (let j = 1; j < r.length - 1; j++) {
    const a = r[j - 1], b = r[j], c = r[j + 1];
    if (!(b > a && b >= c && b > 0)) continue;
    const den = a - 2 * b + c, off = Math.abs(den) > 1e-9 ? 0.5 * (a - c) / den : 0;
    let pos = (j + off) % bps; if (pos < 0) pos += bps;
    const ang = 2 * Math.PI * (pos - Math.floor(bps / 2)) / bps, w = b * b;
    zr += w * Math.cos(ang); zi += w * Math.sin(ang); ws += w;
  }
  if (!(ws > 0)) return [0, 0];
  return [Math.atan2(zi, zr) / (2 * Math.PI) * 100, Math.sqrt(zr * zr + zi * zi) / ws];
}
const semis = (S, shift) => S.map((r) => {
  const nb = r.length, ns = Math.floor(nb / KD.bps), o = new Float32Array(ns);
  for (let s = 0; s < ns; s++) { let v = 0; for (let p = 0; p < KD.bps; p++) v += r[(((s * KD.bps + p + shift) % nb) + nb) % nb] * KD.w5[p]; o[s] = v; }
  return o;
});
const fold = (M, lo, hi) => M.map((r) => {
  const c = new Float64Array(12);
  for (let s = 0; s < r.length; s++) { const f = 32.703 * Math.pow(2, s / 12); if (f >= lo && f < hi) c[s % 12] += r[s]; }
  return c;
});
function agg(C) {
  const e = C.map((r) => r.reduce((a, b) => a + b, 0)), emax = Math.max(Math.max(0, ...e), 1e-9), v = new Array(12).fill(0);
  C.forEach((r, t) => { const mx = Math.max(...r) + 1e-9, w = Math.sqrt(e[t] / emax); for (let k = 0; k < 12; k++) v[k] += r[k] / mx * w; });
  const m = Math.max(Math.max(...v), 1e-9);
  return v.map((x) => x / m);
}
function corr(a, b) {
  const ma = a.reduce((x, y) => x + y, 0) / a.length, mb = b.reduce((x, y) => x + y, 0) / b.length;
  let n = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) { n += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return da > 0 && db > 0 ? n / Math.sqrt(da * db) : 0;
}
const rot = (a, k) => [...Array(12)].map((_, i) => a[(i + k) % 12]);
function fit(r, set) {
  const ins = set.reduce((s, i) => s + r[i], 0) / set.length;
  const outs = [...Array(12).keys()].filter((i) => !set.includes(i));
  return ins - outs.reduce((s, i) => s + r[i], 0) / outs.length;
}
function triad(root, minor) {
  const t = new Array(12).fill(0);
  t[((root % 12) + 12) % 12] = 1; t[(root + (minor ? 3 : 4)) % 12] = 1; t[(root + 7) % 12] = 0.8;
  const n = Math.sqrt(t.reduce((s, x) => s + x * x, 0));
  return t.map((x) => x / n);
}
const dot = (a, b) => { let s = 0; for (let i = 0; i < 12; i++) s += a[i] * b[i]; return s; };

async function keyAnalyze(x, rate) {
  const A = await logSpec(x, rate, 16384, 2048), B = await logSpec(x, rate, 8192, 1024);
  if (A.length <= 4 || B.length <= 8) return null;
  const S = clean(A, 9);
  await yieldUI();
  const [cents, R] = tuning(S);
  const shift = Math.round(cents / (100 / KD.bps));
  const C = agg(fold(semis(S, shift), 110, 3500));
  const T = B.length, nb = B[0].length, Bm = B.map((r) => Float32Array.from(r));
  for (let t = 0; t < T; t++) for (let b = 0; b < nb; b++) {
    let m = B[t][b];
    for (let j = Math.max(0, t - 2); j <= Math.min(T - 1, t + 2); j++) if (B[j][b] < m) m = B[j][b];
    Bm[t][b] = m;
  }
  const bc = fold(semis(whiten(Bm, 0.5), shift), 28, 130);
  let bt = new Array(12).fill(0);
  for (const r of bc) for (let k = 0; k < 12; k++) bt[k] += r[k];
  const bsum = bt.reduce((a, b) => a + b, 0);
  bt = bt.map((v) => (bsum > 0 ? v / bsum : 0));
  const res = [];
  for (let k = 0; k < 12; k++) {
    const r = rot(C, k), rm = rot(C, (k + 9) % 12);
    const fM = fit(r, KD.majS), fH = fit(rm, KD.hminS), pM = corr(r, KD.kMaj), pm = corr(rm, KD.kMin);
    const bM = 2 * (bt[k] + 0.3 * bt[(k + 7) % 12]), bm = 2 * (bt[(k + 9) % 12] + 0.3 * bt[(k + 4) % 12]);
    res.push({ score: 3 * fM + pM + bM, key: k, minor: false, prof: pM });
    res.push({ score: 3 * Math.max(fM, fH * 0.9) + pm + bm, key: (k + 9) % 12, minor: true, prof: pm });
  }
  res.sort((a, b) => b.score - a.score);
  const best = res[0], K = best.minor ? (best.key + 3) % 12 : best.key, mK = (K + 9) % 12;
  const sM = res.find((r) => r.key === K && !r.minor).prof, sm = res.find((r) => r.key === mK && r.minor).prof;
  const rival = res.find((r) => (r.minor ? (r.key + 3) % 12 : r.key) !== K);
  const Sb = clean(B, 5);
  await yieldUI();
  const ch = fold(semis(Sb, shift), 110, 2500);
  const e = ch.map((r) => r.reduce((a, b) => a + b, 0));
  const pos = e.filter((v) => v > 0).sort((a, b) => a - b), medE = pos.length ? pos[pos.length >> 1] : 0;
  const ok = e.map((v) => v > 0.15 * medE && v > 0);
  const cn = ch.map((r) => { const n = Math.sqrt(r.reduce((s, v) => s + v * v, 0)) + 1e-9; return Array.from(r, (v) => v / n); });
  const chords = [[K, false], [K + 2, true], [K + 4, true], [K + 5, false], [K + 7, false], [K + 9, true], [K + 7, true], [K + 4, false]];
  const tmpl = chords.map(([r, m]) => triad(r, m));
  let nI = 0, nvi = 0, nV3 = 0, tot = 0;
  for (let t = 0; t < cn.length; t++) {
    if (!ok[t]) continue;
    const sc = tmpl.map((tp) => dot(cn[t], tp)), mx = Math.max(...sc);
    if (!(mx > 0.55)) continue;
    tot++;
    const ix = sc.indexOf(mx);
    if (ix === 0) nI++; else if (ix === 5) nvi++; else if (ix === 7) nV3++;
  }
  const ds = (nvi - nI) / Math.max(1, tot), v3 = nV3 / Math.max(1, tot);
  let st = 0;
  const hop = 1024 / rate, t0 = ok.indexOf(true);
  if (t0 >= 0 && ok.filter(Boolean).length > 20) {
    const n = cn.length - t0, mean = new Array(12).fill(0);
    for (let t = t0; t < cn.length; t++) for (let k = 0; k < 12; k++) mean[k] += cn[t][k] / n;
    const X = []; for (let t = t0; t < cn.length; t++) X.push(cn[t].map((v, k) => v - mean[k]));
    const l0 = Math.trunc(1.5 / hop), l1 = Math.min(Math.trunc(24 / hop), n >> 1);
    if (l1 - l0 > 3) {
      const ac = [];
      for (let L = l0; L < l1; L++) { let s = 0; for (let i = 0; i < n - L; i++) s += dot(X[i], X[i + L]); ac.push(s / (n - L)); }
      const mx = Math.max(...ac);
      let L = l0 + ac.indexOf(mx);
      for (let i = 1; i < ac.length - 1; i++) if (ac[i] >= ac[i - 1] && ac[i] >= ac[i + 1] && ac[i] >= 0.98 * mx) { L = l0 + i; break; }
      const win = Math.max(2, Math.min(L >> 2, Math.trunc(2 / hop)));
      let s = new Array(12).fill(0), cnt = 0;
      for (let p = t0; p + win < cn.length; p += L) { for (let t = p; t < p + win; t++) for (let k = 0; k < 12; k++) s[k] += cn[t][k] / win; cnt++; }
      if (cnt > 0) { const nrm = Math.sqrt(s.reduce((a, v) => a + v * v, 0)) + 1e-9; s = s.map((v) => v / nrm); st = dot(s, tmpl[5]) - dot(s, tmpl[0]); }
    }
  }
  const z = (bt[mK] - bt[K]) + (sm - sM) + 2 * ds + 4 * st + v3, isMinor = z > 0;
  const conf = Math.max(0, Math.min(1, (best.score - rival.score) * 2.2 + 0.25)) * Math.min(1, R * 2.5 + 0.2);
  return { key: isMinor ? mK : K, minor: isMinor, conf, cents, tonal: R, alt: { key: rival.key, minor: rival.minor } };
}

// ---------------------------------------------------------------- detone düzeltme (PitchFix)
class PitchDet {
  constructor(sd, fmin, fmax) {
    this.tauMax = Math.floor(sd / fmin) + 2; this.tauMin = Math.max(2, Math.floor(sd / fmax));
    this.win = Math.max(96, this.tauMax); this.frame = new Float32Array(this.win + this.tauMax + 4); this.d = new Float32Array(this.tauMax + 2);
  }
  get need() { return this.win + this.tauMax + 1; }
  detect() {
    const f = this.frame, d = this.d, win = this.win, tauMax = this.tauMax, tauMin = this.tauMin;
    let ms = 0; for (let i = 0; i < win; i++) ms += f[i] * f[i];
    const rms = Math.sqrt(ms / win);
    d[0] = 1; let run = 0;
    for (let tau = 1; tau <= tauMax; tau++) { let v = 0; for (let i = 0; i < win; i++) { const e = f[i] - f[i + tau]; v += e * e; } run += v; d[tau] = run > 0 ? v * tau / run : 1; }
    let best = -1, bestV = 10;
    for (let tau = tauMin; tau < tauMax; tau++) if (d[tau] < 0.14) { while (tau + 1 < tauMax && d[tau + 1] < d[tau]) tau++; best = tau; bestV = d[tau]; break; }
    if (best < 0) for (let t = tauMin; t < tauMax; t++) if (d[t] < bestV) { bestV = d[t]; best = t; }
    if (!(best > tauMin && best < tauMax)) return [0, 1, rms];
    const a = d[best - 1], b = d[best], c = d[best + 1], den = a - 2 * b + c;
    return [best + Math.max(-0.5, Math.min(0.5, Math.abs(den) > 1e-9 ? 0.5 * (a - c) / den : 0)), bestV, rms];
  }
}

async function pfTrack(x, sd, fmin, fmax) {
  const det = new PitchDet(sd, fmin, fmax), hop = Math.max(16, Math.trunc(sd / 200)), need = det.need, out = [], rmsAll = [];
  let cnt = 0;
  for (let p = 0; p + need < x.length; p += hop) {
    det.frame.set(x.subarray(p, p + need));
    const [tau, ap, rms] = det.detect();
    rmsAll.push(rms);
    out.push(tau > 0 && ap < 0.2 ? 12 * Math.log2(sd / tau / 440) + 69 : NaN);
    if (++cnt % 400 === 0) await yieldUI();
  }
  const loud = [...rmsAll].sort((a, b) => a - b), ref = loud.length ? loud[Math.trunc((loud.length - 1) * 0.95)] : 0, thr = Math.max(0.002, ref * 0.04);
  for (let i = 0; i < out.length; i++) if (rmsAll[i] < thr) out[i] = NaN;
  return [out, hop / sd];
}

function planNotes(raw, dt, mask, ref, { strength = 1, drift = 0.9, edits = [] } = {}) {
  const n = raw.length, outNotes = [], m = raw.slice(), st = { notes: 0, before: 0, after: 0, moved: 0 };
  const isN = Number.isNaN;
  const w = Math.max(3, Math.trunc(0.15 / dt));
  for (let i = 0; i < n; i++) {
    if (isN(m[i])) continue;
    const v = [];
    for (let j = Math.max(0, i - w); j <= Math.min(n - 1, i + w); j++) if (!isN(raw[j])) v.push(raw[j]);
    v.sort((a, b) => a - b);
    const med = v[v.length >> 1];
    if (Math.abs(m[i] - med) > 8) m[i] += 12 * Math.round((med - m[i]) / 12);
  }
  const s = m.slice();
  for (let i = 1; i < Math.max(1, n - 1); i++) if (!isN(m[i - 1]) && !isN(m[i]) && !isN(m[i + 1])) s[i] = [m[i - 1], m[i], m[i + 1]].sort((a, b) => a - b)[1];
  const runs = [];
  for (let i = 0; i < n;) {
    if (isN(s[i])) { i++; continue; }
    let e = i, gap = 0;
    for (let j = i + 1; j < n; j++) { if (isN(s[j])) { gap++; if (gap > 3) break; } else { gap = 0; e = j; } }
    for (let k = i; k <= e; k++) if (isN(s[k])) {
      let a = k - 1; while (a > i && isN(s[a])) a--;
      let b = k + 1; while (b < e && isN(s[b])) b++;
      s[k] = s[a] + (s[b] - s[a]) * (k - a) / Math.max(1, b - a);
    }
    if ((e - i + 1) * dt >= 0.05) runs.push([i, e]);
    i = e + 1;
  }
  const nearest = (c) => {
    const base = c - ref, r = Math.round(base); let best = null, bd = 99;
    for (let nn = r - 6; nn <= r + 6; nn++) if (mask[((nn % 12) + 12) % 12] === 1) { const d = Math.abs(nn - base); if (d < bd) { bd = d; best = nn + ref; } }
    return best;
  };
  const smooth = (a, lo, hi, r) => {
    const o = a.slice();
    for (let k = lo; k <= hi; k++) { let sum = 0, c = 0; for (let j = Math.max(lo, k - r); j <= Math.min(hi, k + r); j++) { sum += a[j]; c++; } o[k] = sum / c; }
    return o;
  };
  let shift = new Array(n).fill(NaN);
  const pitch = new Array(n).fill(NaN);
  for (const [a, b] of runs) for (let k = a; k <= b; k++) pitch[k] = s[k];
  const lpN = Math.max(2, Math.trunc(0.02 / dt)), drN = Math.max(3, Math.trunc(0.07 / dt));
  for (const [a, b] of runs) {
    const lp = smooth(s, a, b, lpN);
    let segs = [], sa = a, refP = lp[a], cnt = 1, away = 0;
    const minAway = Math.max(2, Math.trunc(0.03 / dt));
    for (let k = a + 1; k <= b; k++) {
      if (Math.abs(lp[k] - refP) > 0.55) away++; else { away = 0; refP += (lp[k] - refP) / Math.min(cnt + 1, 12); cnt++; }
      if (away >= minAway) { const cut = k - away + 1; if (cut > sa) segs.push([sa, cut - 1]); sa = cut; refP = lp[Math.min(b, cut + 1)]; cnt = 1; away = 0; }
    }
    segs.push([sa, b]);
    const cuts = edits.filter((e) => e.cut === true).map((e) => Math.round(e.s / dt)).filter((c) => c > a && c <= b).sort((x, y) => x - y);
    if (cuts.length) {
      const ns = [];
      for (const [x0, x1] of segs) { let st0 = x0; for (const c of cuts) if (c > st0 + 1 && c < x1 - 1) { ns.push([st0, c - 1]); st0 = c; } ns.push([st0, x1]); }
      segs = ns;
    }
    const notes = [];
    for (const [x0, x1] of segs) {
      const len = x1 - x0 + 1;
      if (len * dt < 0.06) continue;
      const q0 = x0 + Math.trunc(len / 5), q1 = Math.max(q0, x1 - Math.trunc(len / 5));
      const center = s.slice(q0, q1 + 1).sort((x, y) => x - y)[(q1 - q0) >> 1];
      const auto = nearest(center);
      if (auto == null) continue;
      let t = auto, keep = false, edited = false;
      const ed = edits.find((e) => e.cut !== true && Math.abs(e.s - x0 * dt) < 0.04);
      if (ed) { edited = true; if (ed.keep === true) { keep = true; t = center; } else if (ed.t != null) t = ed.t; }
      outNotes.push({ s: x0 * dt, e: (x1 + 1) * dt, center, target: t, auto, keep, edited });
      notes.push([x0, x1, center, keep ? NaN : t - center]);
      st.notes++; st.before += Math.abs(center - t) * 100; if (Math.abs(center - t) > 0.15) st.moved++;
    }
    if (!notes.length) continue;
    for (const [x0, x1, center, sh] of notes) {
      const len = x1 - x0 + 1, sl = smooth(s, x0, x1, Math.min(drN, Math.max(1, len >> 2)));
      const dr = len < Math.trunc(0.3 / dt) ? 1 : drift;
      for (let k = x0; k <= x1; k++) shift[k] = isN(sh) ? 0 : strength * (sh - dr * (sl[k] - center));
    }
    let last = null;
    for (let k = a; k <= b; k++) if (!isN(shift[k])) {
      if (last != null && k - last > 1) for (let j = last + 1; j < k; j++) shift[j] = shift[last] + (shift[k] - shift[last]) * (j - last) / (k - last);
      last = k;
    }
    let firstK = a; while (isN(shift[firstK])) firstK++;
    for (let k = a; k < firstK; k++) shift[k] = shift[firstK];
    for (let k = last + 1; k <= b; k++) shift[k] = shift[last];
  }
  let lastV = 0;
  for (let k = 0; k < n; k++) { if (isN(shift[k])) shift[k] = lastV; else lastV = shift[k]; }
  if (n > 0) shift = smooth(shift, 0, n - 1, Math.max(1, Math.trunc(0.01 / dt)));
  if (st.notes > 0) { st.before /= st.notes; st.after = st.before * (1 - strength); }
  return { shift, st, pitch, notes: outNotes };
}

function decimMono(buf) {
  const sr = buf.sampleRate, D = sr > 60000 ? 4 : 2, total = buf.length;
  const L = buf.getChannelData(0), R = buf.getChannelData(Math.min(1, buf.numberOfChannels - 1));
  const mono = new Float32Array(Math.floor(total / D));
  for (let i = 0; i < mono.length; i++) { let a = 0; for (let j = 0; j < D; j++) a += L[i * D + j] + R[i * D + j]; mono[i] = a / (2 * D); }
  return [mono, sr / D, D];
}
const rangeFor = (input) => (input === 'bass' ? 'bass' : 'low');
const fmaxFor = (input) => (input === 'bass' ? 600 : 1150);

async function pfAnalyze(buf, mask, ref, input, edits) {
  const [mono, sd] = decimMono(buf);
  const [raw, dt] = await pfTrack(mono, sd, tuneMinHz(rangeFor(input)), fmaxFor(input));
  const { shift, pitch, notes } = planNotes(raw, dt, mask, ref, { edits });
  const step = Math.max(1, Math.round(0.01 / dt)), curve = [], outc = [], r2 = (x) => Math.round(x * 100) / 100;
  for (let i = 0; i < pitch.length; i += step) {
    const v = pitch[i];
    if (Number.isNaN(v)) { curve.push(null); outc.push(null); } else { curve.push(r2(v)); outc.push(r2(v + shift[i])); }
  }
  return { dt: step * dt, curve, out: outc, dur: buf.duration,
    notes: notes.map((n) => ({ s: Math.round(n.s * 1000) / 1000, e: Math.round(n.e * 1000) / 1000, c: r2(n.center), t: r2(n.target), a: n.auto, k: n.keep, ed: n.edited })) };
}

async function pfRender(buf, mask, ref, input, edits) {
  const sr = buf.sampleRate, total = buf.length;
  if (total <= sr * 0.2) return [null, 'ses çok kısa'];
  const [mono, sd, D] = decimMono(buf);
  const rng = rangeFor(input), fmin = tuneMinHz(rng), fmax = fmaxFor(input);
  const [raw, dt] = await pfTrack(mono, sd, fmin, fmax);
  const { shift, st, pitch } = planNotes(raw, dt, mask, ref, { edits });
  if (!(st.notes > 0)) return [null, 'kayıtta şarkı söylenen nota bulunamadı'];
  const det = new PitchDet(sd, fmin, fmax), tuner = new Tuner(sr);
  tuner.configure(rng);
  const p = tuneParams({}); p.mix = 1; p.speedMs = 0; tuner.p = p;
  tuner.curve = Float32Array.from(shift, (v) => Math.pow(2, v / 12));
  tuner.pcurve = Float32Array.from(pitch, (v, k) => (Number.isNaN(v) || (k < raw.length && Number.isNaN(raw[k])) ? 0 : sr / (440 * Math.pow(2, (v - 69) / 12))));
  tuner.curveHop = dt * sr; tuner.curveOff = (det.need >> 1) * D;
  const lat = tuner.L, L = buf.getChannelData(0), R = buf.getChannelData(Math.min(1, buf.numberOfChannels - 1));
  const oL = new Float32Array(total), oR = new Float32Array(total);
  for (let i = 0; i < total + lat; i++) {
    tuner.process(i < total ? L[i] : 0, i < total ? R[i] : 0);
    const o = i - lat;
    if (o >= 0 && o < total) { oL[o] = tuner.ol; oR[o] = tuner.or; }
    if ((i & 65535) === 0) await yieldUI();
  }
  return [{ stats: st, chans: buf.numberOfChannels >= 2 ? [oL, oR] : [Float32Array.from(oL, (v, i) => (v + oR[i]) * 0.5)] }, null];
}

async function voiceKey(bufs, ref, input, prefer) {
  const notes = [];
  for (const buf of bufs) {
    const [mono, sd] = decimMono(buf);
    const [raw, dt] = await pfTrack(mono, sd, tuneMinHz(rangeFor(input)), fmaxFor(input));
    for (const n of planNotes(raw, dt, new Array(12).fill(1), ref).notes) notes.push({ c: n.center - ref, d: n.e - n.s });
  }
  if (notes.length < 3) return null;
  const cost = (key, scale) => {
    const m = new Array(12).fill(false); for (const i of SCALES[scale]) m[(key + i) % 12] = true;
    let c = 0;
    for (const n of notes) { const r = Math.round(n.c); let bd = 99; for (let nn = r - 3; nn <= r + 3; nn++) if (m[((nn % 12) + 12) % 12]) bd = Math.min(bd, Math.abs(nn - n.c)); c += bd * n.d; }
    return c;
  };
  const pcDur = new Array(12).fill(0);
  for (const n of notes) pcDur[((Math.round(n.c) % 12) + 12) % 12] += n.d;
  const tonic = (k) => pcDur[k] + 0.5 * pcDur[(k + 7) % 12];
  let best = [0, 'minor'], bc = Infinity;
  for (let k = 0; k < 12; k++) for (const sc of ['minor', 'major']) {
    const c = cost(k, sc);
    if (c < bc - 1e-6 || (Math.abs(c - bc) <= 1e-6 && tonic(k) > tonic(best[0]))) { bc = c; best = [k, sc]; }
  }
  if (prefer && SCALES[prefer[1]] && cost(prefer[0], prefer[1]) <= bc * 1.15 + 0.05) return { key: prefer[0], scale: prefer[1] };
  return { key: best[0], scale: best[1] };
}

const maskOf = (t = {}) => tuneParams(t).mask;
const refCentsOf = (t = {}) => 1200 * Math.log2((t.detune ?? 440) / 440);

// ---------------------------------------------------------------- tempo / ton değiştirme (faz vokoderi)
function pvStretch(x, a) {
  // x'i zamanda a katına uzatır (perde aynı kalır). Kimlik faz kilitlemeli faz vokoderi.
  const N = 4096, Hs = 512, fft = new FFT(N), half = N / 2;
  const win = new Float64Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const outLen = Math.round(x.length * a), out = new Float32Array(outLen + N), norm = new Float32Array(outLen + N);
  const Ha = Hs / a, prevPh = new Float64Array(half + 1), sumPh = new Float64Array(half + 1);
  const re = fft.re, im = fft.im, mag = new Float64Array(half + 1), ph = new Float64Array(half + 1);
  const omega = (k) => 2 * Math.PI * k / N;
  let first = true;
  for (let t = 0, ap = -N / 2; t < outLen + N / 2; t += Hs, ap += Ha) {
    const s0 = Math.round(ap);
    for (let i = 0; i < N; i++) { const j = s0 + i; re[i] = (j >= 0 && j < x.length ? x[j] : 0) * win[i]; im[i] = 0; }
    fft.run(re, im);
    for (let k = 0; k <= half; k++) { mag[k] = Math.hypot(re[k], im[k]); ph[k] = Math.atan2(im[k], re[k]); }
    if (first) { for (let k = 0; k <= half; k++) sumPh[k] = ph[k]; first = false; }
    else {
      // tepeler: faz ilerlemesi tepelerde hesaplanır, çevresi tepeye kilitlenir
      const peak = new Int32Array(half + 1).fill(-1);
      for (let k = 2; k < half - 1; k++) if (mag[k] > mag[k - 1] && mag[k] > mag[k - 2] && mag[k] >= mag[k + 1] && mag[k] >= mag[k + 2]) peak[k] = k;
      const pk = []; for (let k = 0; k <= half; k++) if (peak[k] >= 0) pk.push(k);
      const adv = new Float64Array(half + 1);
      for (const k of pk) {
        let d = ph[k] - prevPh[k] - omega(k) * Ha;
        d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
        adv[k] = sumPh[k] + (omega(k) + d / Ha) * Hs;
      }
      const ns = new Float64Array(half + 1);
      if (!pk.length) for (let k = 0; k <= half; k++) { let d = ph[k] - prevPh[k] - omega(k) * Ha; d -= 2 * Math.PI * Math.round(d / (2 * Math.PI)); ns[k] = sumPh[k] + (omega(k) + d / Ha) * Hs; }
      else {
        let pi = 0;
        for (let k = 0; k <= half; k++) {
          while (pi + 1 < pk.length && Math.abs(pk[pi + 1] - k) < Math.abs(pk[pi] - k)) pi++;
          const p = pk[pi];
          ns[k] = adv[p] + (ph[k] - ph[p]);
        }
      }
      for (let k = 0; k <= half; k++) sumPh[k] = ns[k];
    }
    for (let k = 0; k <= half; k++) prevPh[k] = ph[k];
    for (let k = 0; k <= half; k++) { re[k] = mag[k] * Math.cos(sumPh[k]); im[k] = mag[k] * Math.sin(sumPh[k]); }
    for (let k = 1; k < half; k++) { re[N - k] = re[k]; im[N - k] = -im[k]; }
    // ters FFT: eşlenik al, ileri dönüşüm, eşlenik ve 1/N
    for (let i = 0; i < N; i++) im[i] = -im[i];
    fft.run(re, im);
    const o0 = t - N / 2;
    for (let i = 0; i < N; i++) {
      const j = o0 + i; if (j < 0 || j >= out.length) continue;
      out[j] += re[i] / N * win[i]; norm[j] += win[i] * win[i];
    }
  }
  const y = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) y[i] = norm[i] > 1e-3 ? out[i] / norm[i] : 0;
  return y;
}
function resample(x, step) {
  const n = Math.floor((x.length - 1) / step), y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * step, i0 = Math.floor(p), f = p - i0;
    const xm = x[Math.max(0, i0 - 1)], x0 = x[i0], x1 = x[Math.min(x.length - 1, i0 + 1)], x2 = x[Math.min(x.length - 1, i0 + 2)];
    y[i] = x0 + 0.5 * f * (x1 - xm + f * (2 * xm - 5 * x0 + 4 * x1 - x2 + f * (3 * (x0 - x1) + x2 - xm)));
  }
  return y;
}

// ---------------------------------------------------------------- kurulum
export function install(studio) {
  const S = studio;
  const saveAudio = async (rel, chans, sr) => {
    const blob = new Blob([encodeWav(chans, sr, 24)], { type: 'audio/wav' });
    await files.set(S.key(rel), blob);
    const ab = new AudioBuffer({ numberOfChannels: chans.length, length: chans[0].length, sampleRate: sr });
    chans.forEach((c, i) => ab.copyToChannel(c, i));
    S.buffers.set(rel, ab);
    await S.writePeaks(rel, ab);
    return ab;
  };

  S.detectKey = async (exclude) => {
    let cands = [];
    for (const t of S.project.tracks) {
      if (t.id === exclude || t.fx?.tune?.on) continue;
      for (const c of t.clips) if (!c.muted && !c.src && !isRecorded(c)) cands.push([c, t.id]);
    }
    if (!cands.length) for (const t of S.project.tracks) { if (t.id === exclude) continue; for (const c of t.clips) if (!c.muted && !c.src) cands.push([c, t.id]); }
    if (!cands.length) return toast('Tonu bulmak için önce beat ekle', 'error');
    cands.sort((a, b) => b[0].length - a[0].length);
    const seen = new Set(); cands = cands.filter(([c]) => !seen.has(c.file) && seen.add(c.file)).slice(0, 3);
    let best = null;
    for (const [c, tid] of cands) {
      const buf = await S.loadBuffer(c.file); if (!buf) continue;
      const mono = readMono(buf, c.offset, c.length, 11025, 180); if (!mono) continue;
      const r = await keyAnalyze(mono[0], mono[1]); if (!r) continue;
      if (!best || r.tonal > best[0].tonal + 0.15) best = [r, c.name, tid];
    }
    if (!best) return toast('Ton bulunamadı (ses okunamadı)', 'error');
    const [r, name, tid] = best;
    emit({ type: 'keyResult', key: r.key, scale: r.minor ? 'minor' : 'major', conf: Math.round(r.conf * 100), cents: Math.round(r.cents),
      tonal: Math.round(r.tonal * 100), source: name, sourceTrack: tid, alt: { key: r.alt.key, scale: r.alt.minor ? 'minor' : 'major' } });
  };

  S.detectTempo = async (clipId) => {
    let c = null;
    if (clipId) { const l = S.clipLoc(clipId); if (l) c = S.project.tracks[l[0]].clips[l[1]]; }
    else {
      const all = S.project.tracks.filter((t) => !t.fx?.tune?.on).flatMap((t) => t.clips).filter((x) => !x.muted && !x.src);
      c = all.sort((a, b) => b.length - a.length)[0] || null;
    }
    if (!c) return toast('Tempoyu bulmak için önce beat ekle', 'error');
    const buf = await S.loadBuffer(c.file), mono = buf && readMono(buf, c.offset, c.length, 11025, 120);
    if (!mono || mono[0].length <= 44100) return toast('Tempo için ses çok kısa', 'error');
    const [x, rate] = mono, n = 1024, hop = 128, fft = new FFT(n), prev = new Float32Array(n / 2), env = [];
    for (let i = 0; i + n <= x.length; i += hop) {
      const m = fft.mag(x, i); let flux = 0;
      for (let b = 2; b < n / 2; b++) { const v = Math.log(1 + 100 * m[b]), d = v - prev[b]; if (d > 0) flux += d; prev[b] = v; }
      env.push(flux);
      if (env.length % 2000 === 0) await yieldUI();
    }
    const fps = rate / hop, w = Math.trunc(fps * 0.4), on = new Float64Array(env.length);
    let run = 0;
    for (let i = 0; i < env.length; i++) { run += env[i]; if (i >= w) run -= env[i - w]; on[i] = Math.max(0, env[i] - run / Math.min(i + 1, w)); }
    const ac = (lag) => { const l0 = Math.trunc(lag), f = lag - l0; let s = 0; for (let i = 0; i + l0 + 1 < on.length; i++) s += on[i] * (on[i + l0] * (1 - f) + on[i + l0 + 1] * f); return s / Math.max(1, on.length - l0); };
    let bestBpm = 0, bestScore = 0;
    for (let bpm = 60; bpm <= 200; bpm += 0.1) {
      const lag = fps * 60 / bpm;
      let sc = ac(lag) + 0.5 * ac(lag * 2) + 0.25 * ac(lag * 4);
      sc *= 0.6 + 0.4 * Math.exp(-Math.pow(Math.log2(bpm / 110), 2) / (2 * 0.81));
      if (sc > bestScore) { bestScore = sc; bestBpm = bpm; }
    }
    let fine = bestBpm, fs = 0;
    for (let b2 = bestBpm - 0.3; b2 <= bestBpm + 0.3; b2 += 0.02) { const lag = fps * 60 / b2, sc = ac(lag) + 0.5 * ac(lag * 2) + 0.25 * ac(lag * 4); if (sc > fs) { fs = sc; fine = b2; } }
    const result = Math.round(fine * 10) / 10;
    if (!(result > 0)) return toast('Tempo bulunamadı', 'error');
    emit({ type: 'tempoResult', bpm: result, rounded: Math.round(result), clip: clipId ?? null });
  };

  S.stretchClip = async (id, rate, semitones) => {
    const loc = S.clipLoc(id); if (!loc) return;
    const c = S.project.tracks[loc[0]].clips[loc[1]];
    if (!(Math.abs(rate - 1) > 0.0005 || Math.abs(semitones) > 0.01)) return;
    if (!(rate >= 0.25 && rate <= 4)) return toast('Bu kadar büyük hız değişimi yapılamaz', 'error');
    if (S.playing) S.stopTransport();
    const buf = await S.loadBuffer(c.file); if (!buf) return;
    S.analyzing = true; S.emitState(); toast(`İşleniyor… (${c.name})`);
    try {
      const sr = buf.sampleRate, a0 = Math.floor(c.offset * sr), a1 = Math.min(buf.length, a0 + Math.floor(c.length * sr));
      const p = Math.pow(2, semitones / 12), chans = [];
      for (let ch = 0; ch < buf.numberOfChannels; ch++) {
        const x = buf.getChannelData(ch).subarray(a0, a1);
        let y = pvStretch(x, p / rate);
        if (Math.abs(p - 1) > 1e-4) y = resample(y, p);
        chans.push(y);
        await yieldUI();
      }
      const base = c.file.split('/').pop().replace(/\.(wav|mp3|m4a|aiff?|flac|ogg)$/i, '');
      let tag = '';
      if (Math.abs(rate - 1) > 0.0005) tag += `-x${rate.toFixed(3)}`;
      if (Math.abs(semitones) > 0.01) tag += `-${semitones > 0 ? '+' : ''}${Math.round(semitones)}st`;
      const rel = `audio/${base}${tag}.wav`;
      const ab = await saveAudio(rel, chans, sr);
      S.analyzing = false;
      const l2 = S.clipLoc(id); if (!l2) return S.emitState();
      S.pushUndo('stretch-' + id + '-' + Date.now());
      const nc = S.project.tracks[l2[0]].clips[l2[1]];
      nc.file = rel; nc.offset = 0; nc.length = ab.duration;
      if (nc.fadeIn != null) nc.fadeIn /= rate;
      if (nc.fadeOut != null) nc.fadeOut /= rate;
      S.saveProject(); S.emitState();
      toast(`Hazır: ${nc.name} yeni tempoya/tona uyduruldu`);
    } catch (e) { console.error(e); S.analyzing = false; S.emitState(); toast('İşlenemedi', 'error'); }
  };

  S.tuneNotes = async (trackId) => {
    const t = S.project.tracks.find((x) => x.id === trackId); if (!t) return;
    const tune = t.fx?.tune || {}, fl = [...new Set(t.clips.map((c) => c.orig ?? c.file))].sort(), edits = t.noteEdits || {};
    const out = [];
    for (const f of fl) {
      const buf = await S.loadBuffer(f); if (!buf) continue;
      const a = await pfAnalyze(buf, maskOf(tune), refCentsOf(tune) / 100, tune.input || 'tenor', edits[f] || []);
      a.file = f; out.push(a);
    }
    emit({ type: 'tuneNotes', id: trackId, files: out });
  };

  S.fixPitch = async (trackId, ref, newEdits, live, autoKey, prefer) => {
    const ti = S.project.tracks.findIndex((x) => x.id === trackId); if (ti < 0) return;
    if (newEdits) S.project.tracks[ti].noteEdits = Object.keys(newEdits).length ? newEdits : undefined;
    const t = S.project.tracks[ti], allEdits = t.noteEdits || {}, tune = t.fx?.tune || {};
    let mask = maskOf(tune);
    if (!autoKey && !mask.includes(1)) return toast('Önce ton seç ya da Beat\'ten bul', 'error');
    const fl = [...new Set(t.clips.map((c) => c.orig ?? c.file))].sort();
    if (!fl.length) return toast('Bu kanalda düzeltilecek kayıt yok', 'error');
    if (S.playing && !live) S.stopTransport();
    if (!live) { S.analyzing = true; S.emitState(); toast(`Detoneler düzeltiliyor… (${fl.length} kayıt)`); }
    const input = tune.input || 'tenor', refC = ref ? ref : refCentsOf(tune);
    try {
      const bufs = {};
      for (const f of fl) bufs[f] = await S.loadBuffer(f);
      let found = null;
      if (autoKey) {
        found = await voiceKey(Object.values(bufs).filter(Boolean), refC / 100, input, prefer);
        if (found) { mask = new Array(12).fill(0); for (const i of SCALES[found.scale]) mask[(found.key + i) % 12] = 1; }
        else if (!mask.includes(1)) { S.analyzing = false; S.emitState(); return toast('Kayıtta ton bulmaya yetecek nota yok', 'error'); }
      }
      const done = {}, tot = { notes: 0, before: 0, moved: 0 };
      let err = null;
      for (const src of fl) {
        if (!bufs[src]) { err = 'kaynak okunamadı'; continue; }
        const [r, e] = await pfRender(bufs[src], mask, refC / 100, input, allEdits[src] || []);
        if (!r) { err = e; continue; }
        const base = src.split('/').pop().replace(/\.[^.]+$/, ''), name = `audio/${base}-ayar.wav`;
        await saveAudio(name, r.chans, bufs[src].sampleRate);
        done[src] = name;
        tot.before += r.stats.before * r.stats.notes; tot.notes += r.stats.notes; tot.moved += r.stats.moved;
      }
      S.analyzing = false;
      const ti2 = S.project.tracks.findIndex((x) => x.id === trackId);
      if (!Object.keys(done).length || ti2 < 0) { S.emitState(); return toast('Düzeltilemedi: ' + (err || 'bilinmeyen hata'), 'error'); }
      if (!live) S.pushUndo('fixPitch-' + Date.now());
      await S.restartIfPlaying(async () => {
        const tr = S.project.tracks[ti2];
        for (const c of tr.clips) { const src = c.orig ?? c.file; if (done[src]) { c.orig = src; c.file = done[src]; } }
        tr.fixMask = mask;
        if (found) { tr.fx = { ...(tr.fx || {}), tune: { ...(tr.fx?.tune || {}), key: found.key, scale: found.scale } }; S.applyMix(); }
        S.saveProject();
      });
      S.emitState();
      emit({ type: 'pitchFixed', id: trackId, notes: tot.notes, moved: tot.moved, before: Math.round(tot.notes ? tot.before / tot.notes : 0), live: !!live,
        key: found?.key ?? -1, scale: found?.scale ?? '' });
    } catch (e) { console.error(e); S.analyzing = false; S.emitState(); toast('Düzeltilemedi', 'error'); }
  };

  S.unfixPitch = async (trackId) => {
    const t = S.project.tracks.find((x) => x.id === trackId);
    if (!t || !t.clips.some((c) => c.orig)) return;
    if (S.playing) S.stopTransport();
    S.pushUndo('unfixPitch-' + Date.now());
    for (const c of t.clips) if (c.orig) { c.file = c.orig; delete c.orig; }
    delete t.fixMask;
    S.saveProject(); S.emitState();
    toast('Kayıt özgün haline döndü');
  };

  /// Gecikme ölçümü: çıkıştan tık sesleri çal, girişte ne kadar sonra duyulduğunu bul
  S.measureLatency = async () => {
    if (!S.hasInput) { S.forceInput = true; await S.setupInput(); }
    if (!S.hasInput || !S.recNode) return toast('Ölçmek için mikrofon izni ver ve bir giriş seç', 'error');
    if (S.playing) S.stopTransport();
    const ctx = S.ctx, sr = ctx.sampleRate, count = 6, gap = 0.4;
    const n = Math.round(sr * 0.002), ping = ctx.createBuffer(1, n, sr), pc = ping.getChannelData(0);
    for (let i = 0; i < n; i++) pc[i] = 0.8 * Math.sin(2 * Math.PI * 3000 * i / sr) * Math.sin(Math.PI * i / n);
    const cap = [], old = S.recNode.port.onmessage;
    const monWas = S.monGain ? S.monGain.gain.value : null;
    if (S.monGain) S.monGain.gain.value = 0;
    S.recNode.port.onmessage = (e) => { if (e.data.data) cap.push([e.data.frame, e.data.data[0]]); old?.(e); };
    S.recNode.port.postMessage({ on: true });
    const t0 = ctx.currentTime + 0.4;
    for (let k = 0; k < count; k++) { const s = ctx.createBufferSource(); s.buffer = ping; s.connect(ctx.destination); s.start(t0 + k * gap); }
    toast('Gecikme ölçülüyor… (birkaç tık sesi duyacaksın)');
    await new Promise((r) => setTimeout(r, (0.4 + count * gap + 0.6) * 1000));
    S.recNode.port.postMessage({ on: false });
    await new Promise((r) => setTimeout(r, 100));
    S.recNode.port.onmessage = old;
    if (S.monGain && monWas != null) S.monGain.gain.value = monWas;
    const f0 = Math.round(t0 * sr);
    let noise = 0;
    for (const [fr, d] of cap) for (let i = 0; i < d.length && fr + i < f0; i++) noise = Math.max(noise, Math.abs(d[i]));
    const thr = Math.max(0.02, noise * 6), found = [];
    for (let k = 0; k < count; k++) {
      const tp = f0 + Math.round(k * gap * sr), lim = tp + Math.round(0.3 * sr);
      outer: for (const [fr, d] of cap) {
        if (fr + d.length <= tp || fr >= lim) continue;
        for (let i = Math.max(0, tp - fr); i < d.length; i++) if (Math.abs(d[i]) > thr) { found.push((fr + i - tp) / sr); break outer; }
      }
    }
    if (found.length < 3) {
      emit({ type: 'latencyResult', ok: false, found: found.length });
      return toast('Tık sesi girişte duyulmadı. Kulaklığı mikrofona yaklaştır ya da çıkışı girişe kabloyla bağla, gain\'i aç.', 'error');
    }
    found.sort((a, b) => a - b);
    const med = found[found.length >> 1], spread = (found[found.length - 1] - found[0]) * 1000;
    const base = (S.inLatency || 0) + S.outLatency;
    S.settings.latencyOffsetMs = clamp(Math.round((med - base) * 10000) / 10, -50, 50);
    S.saveSettings();
    emit({ type: 'latencyResult', ok: true, ms: Math.round(med * 10000) / 10, offsetMs: S.settings.latencyOffsetMs, spreadMs: Math.round(spread * 10) / 10, found: found.length });
    S.emitState();
  };

  S.extra = async (c) => {
    switch (c.cmd) {
      case 'detectKey': await S.detectKey(c.exclude); return true;
      case 'detectTempo': await S.detectTempo(c.id); return true;
      case 'stretchClip': await S.stretchClip(c.id, c.rate ?? 1, c.semitones ?? 0); return true;
      case 'tuneNotes': await S.tuneNotes(c.id); return true;
      case 'unfixPitch': await S.unfixPitch(c.id); return true;
      case 'fixPitch': {
        let ed = null;
        if (c.edits && typeof c.edits === 'object') {
          ed = {};
          for (const [f, list] of Object.entries(c.edits)) {
            const l = (Array.isArray(list) ? list : []).filter((d) => typeof d.s === 'number')
              .map((d) => ({ s: d.s, t: d.t ?? undefined, keep: d.keep ?? undefined, cut: d.cut ?? undefined }))
              .filter((d) => d.t != null || d.keep === true || d.cut === true);
            if (l.length) ed[f] = l;
          }
        }
        const prefer = Number.isInteger(c.preferKey) && typeof c.preferScale === 'string' ? [c.preferKey, c.preferScale] : null;
        await S.fixPitch(c.id, c.ref ?? 0, ed, !!c.live, !!c.autoKey, prefer); return true;
      }
      case 'removePlugin': case 'togglePlugin': case 'openPlugin':
        toast('Eklentiler (AU/VST) tarayıcı sürümünde kullanılamaz', 'error'); return true;
      default: return false;
    }
  };
}
