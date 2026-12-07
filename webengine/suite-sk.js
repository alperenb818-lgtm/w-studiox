// W-Master ayar anahtarları, varsayılanlar ve tür hedefleri (Suite.swift SK ile aynı).
export const bandF = [30, 80, 250, 800, 2500, 6000, 10000, 18000];
export const bandQ = [0.707, 0.707, 1, 1, 1, 1, 0.707, 0.707];
export const DEF = (() => {
  const d = {
    'bal.on': 0, 'eq.on': 1, 'match.on': 0, 'stab.on': 0, 'clar.on': 0, 'low.on': 0,
    'dyn.on': 0, 'imp.on': 0, 'exc.on': 0, 'img.on': 0, 'max.on': 1, 'dith.on': 0,
    x1: 120, x2: 1000, x3: 6000, 'eq.amt': 100, 'match.amt': 100,
    'stab.amt': 30, 'stab.speed': 50, 'stab.smooth': 50, 'stab.cut': 0,
    'clar.amt': 30, 'clar.tilt': 0, 'clar.lo': 300, 'clar.speed': 50,
    'low.f': 120, 'low.contrast': 0, 'low.mode': 0, 'low.gain': 0,
    'dyn.mix': 100, 'dyn.rms': 1, 'exc.mix': 100, 'img.st': 0,
    'max.gain': 0, 'max.ceil': -1, 'max.char': 3, 'max.tp': 1, 'max.clip': 0, 'max.trans': 0, 'max.up': 0, 'max.link': 100,
    'dith.bits': 16, 'dith.shape': 1, 'bal.voc': 0, 'bal.bass': 0, 'bal.drum': 0,
  };
  for (let i = 1; i <= 8; i++) { d[`eq.${i}.f`] = bandF[i - 1]; d[`eq.${i}.g`] = 0; d[`eq.${i}.q`] = bandQ[i - 1]; d[`eq.${i}.on`] = (i === 1 || i === 8) ? 0 : 1; }
  const atk = [30, 20, 10, 5], rel = [150, 120, 100, 80];
  for (let b = 1; b <= 4; b++) {
    d[`dyn.${b}.th`] = -18; d[`dyn.${b}.ratio`] = 2; d[`dyn.${b}.atk`] = atk[b - 1]; d[`dyn.${b}.rel`] = rel[b - 1]; d[`dyn.${b}.gain`] = 0;
    d[`imp.${b}.amt`] = 0; d[`exc.${b}.amt`] = 0; d[`exc.${b}.mode`] = 0; d[`img.${b}.w`] = 0;
  }
  return d;
})();
export const adCenters = [60, 120, 250, 500, 1000, 2000, 4000, 8000, 14000];
export const targets = {
  genel: [4, 3.5, 1.5, 0.5, 0, -0.5, -1.5, -3, -6],
  hiphop: [6.5, 5, 2, 0.5, 0, -0.5, -1.5, -3.5, -7],
  trap: [7.5, 5, 1.5, 0.3, 0, -0.3, -1, -3, -6.5],
  pop: [4, 3.5, 1.5, 0.5, 0, -0.3, -1, -2.5, -5.5],
  rnb: [5.5, 4.5, 2, 0.5, 0, -0.5, -1.5, -3.5, -7],
  edm: [6, 4.5, 1, 0, 0, -0.3, -1, -2.5, -5],
  rock: [3, 3.5, 2, 1, 0, -0.3, -1, -3, -6.5],
  akustik: [1.5, 2.5, 2, 1, 0, -0.5, -1.5, -3.5, -7],
  arabesk: [2.5, 3, 2, 1, 0, 0, -1.5, -3.5, -7.5],
};
export const thirds = Array.from({ length: 31 }, (_, i) => 20 * Math.pow(2, i / 3));
export const v = (s, k) => (s?.p && s.p[k] != null ? s.p[k] : DEF[k] ?? 0);
export function refCurve(s) {
  const t = s?.refTonal;
  if (!s || s.genre !== 'ref' || !t || t.length !== 31) return null;
  return t.map((m, i) => (t[Math.max(0, i - 1)] + 2 * m + t[Math.min(30, i + 1)]) / 4);
}
export function curve(s) {
  const r = refCurve(s);
  if (r) return adCenters.map((f) => {
    const x = 3 * Math.log2(f / 20), lo = Math.max(0, Math.min(29, Math.floor(x))), fr = Math.max(0, Math.min(1, x - lo));
    return r[lo] * (1 - fr) + r[lo + 1] * fr;
  });
  return targets[s?.genre || 'genel'] || targets.genel;
}
export function target(g, f) {
  const t = targets[g] || targets.genel, x = Math.log2(Math.max(20, f) / 60), lo = Math.floor(x), fr = x - lo;
  if (lo < 0) return t[0];
  if (lo >= t.length - 1) return t[t.length - 1];
  return t[lo] * (1 - fr) + t[lo + 1] * fr;
}

// RBJ biquad katsayıları [b0,b1,b2,a1,a2]
export const BQ = {
  peaking(f, g, q, sr) { const A = 10 ** (g / 40), w = 2 * Math.PI * Math.min(f, sr * 0.45) / sr, al = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + al / A; return [(1 + al * A) / a0, -2 * c / a0, (1 - al * A) / a0, -2 * c / a0, (1 - al / A) / a0]; },
  lowShelf(f, g, q, sr) { const A = 10 ** (g / 40), w = 2 * Math.PI * Math.min(f, sr * 0.45) / sr, c = Math.cos(w), al = Math.sin(w) / (2 * q), s = 2 * Math.sqrt(A) * al, a0 = (A + 1) + (A - 1) * c + s; return [A * ((A + 1) - (A - 1) * c + s) / a0, 2 * A * ((A - 1) - (A + 1) * c) / a0, A * ((A + 1) - (A - 1) * c - s) / a0, -2 * ((A - 1) + (A + 1) * c) / a0, ((A + 1) + (A - 1) * c - s) / a0]; },
  highShelf(f, g, q, sr) { const A = 10 ** (g / 40), w = 2 * Math.PI * Math.min(f, sr * 0.45) / sr, c = Math.cos(w), al = Math.sin(w) / (2 * q), s = 2 * Math.sqrt(A) * al, a0 = (A + 1) - (A - 1) * c + s; return [A * ((A + 1) + (A - 1) * c + s) / a0, -2 * A * ((A - 1) + (A + 1) * c) / a0, A * ((A + 1) + (A - 1) * c - s) / a0, 2 * ((A - 1) - (A + 1) * c) / a0, ((A + 1) - (A - 1) * c - s) / a0]; },
  bandpass(f, q, sr) { const w = 2 * Math.PI * Math.min(f, sr * 0.45) / sr, al = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + al; return [al / a0, 0, -al / a0, -2 * c / a0, (1 - al) / a0]; },
  lowpass(f, sr, q = 0.707) { const w = 2 * Math.PI * f / sr, al = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + al; return [(1 - c) / 2 / a0, (1 - c) / a0, (1 - c) / 2 / a0, -2 * c / a0, (1 - al) / a0]; },
  highpass(f, sr, q = 0.707) { const w = 2 * Math.PI * f / sr, al = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + al; return [(1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0, -2 * c / a0, (1 - al) / a0]; },
};

// küçük FFT (gerçek giriş, n = 2^k): güç spektrumu
export function powerSpectrum(x) {
  const n = x.length, re = Float64Array.from(x), im = new Float64Array(n);
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const p = i + k, q = p + len / 2, tr = re[q] * cr - im[q] * ci, ti = re[q] * ci + im[q] * cr;
        re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
  const pw = new Float64Array(n / 2);
  for (let k = 0; k < n / 2; k++) pw[k] = re[k] * re[k] + im[k] * im[k];
  return pw;
}
/// 4096 örneklik pencere → 31 üçte bir oktav bandı (dB), Swift spectrum() ile aynı ölçek
export function thirdBands(x, sr) {
  const n = x.length, w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = x[i] * 0.8165 * (1 - Math.cos(2 * Math.PI * i / n)); // vDSP_HANN_NORM
  const pw = powerSpectrum(w);
  for (let k = 0; k < pw.length; k++) pw[k] *= 4; // vDSP_fft_zrip 2× ölçek (güçte 4×)
  const binHz = sr / n;
  return thirds.map((fc) => {
    const lo = fc / 2 ** (1 / 6), hi = fc * 2 ** (1 / 6);
    let s = 0, k = Math.max(1, Math.floor(lo / binHz)), cnt = 0;
    while (k * binHz < hi && k < n / 2) { s += pw[k]; k++; cnt++; }
    if (!cnt) { const b = Math.min(n / 2 - 1, Math.max(1, Math.round(fc / binHz))); s = pw[b] * (hi - lo) / binHz; }
    return Math.round(10 * Math.log10(Math.max(s, 1e-20)) * 10) / 10;
  });
}
