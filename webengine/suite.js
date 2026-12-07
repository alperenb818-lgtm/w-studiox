// W-Master asistanı ve referans eşleme (SuiteAssist.swift karşılığı).
import { emit, toast, clone, songEndOf, Loudness, BQ as AB } from './engine.js';
import { v, thirds, refCurve, target as sTarget, powerSpectrum } from './suite-sk.js';

const N = 4096;
const HANN = (() => { const w = new Float64Array(N); for (let i = 0; i < N; i++) w[i] = 0.8165 * (1 - Math.cos(2 * Math.PI * i / N)); return w; })();
const cl = (x, a, b) => Math.max(a, Math.min(b, x));
const r1 = (x) => Math.round(x * 10) / 10;

/// Şarkı analizi: ses yüksekliği, 31 bant ton dengesi, 4 bant orta/yan enerji, tepe/RMS
export class SuiteAnalyzer {
  constructor(sr, x = [120, 1000, 6000]) {
    this.sr = sr; this.loud = new Loudness();
    this.k1 = [AB.kShelf(sr), AB.kShelf(sr)]; this.k2 = [AB.kHigh(sr), AB.kHigh(sr)];
    this.blockN = Math.max(1, Math.round(sr / 10)); this.acc = 0; this.bfill = 0;
    this.mBuf = new Float64Array(N); this.sBuf = new Float64Array(N); this.fill = 0;
    this.bands = new Float64Array(31); this.midP = [0, 0, 0, 0]; this.sideP = [0, 0, 0, 0];
    this.chunks = 0; this.peak = 0; this.sumSq = 0; this.count = 0; this.perSec = []; this.secFill = 0;
    this.x = x; this.bandSq = [0, 0, 0, 0];
    this.bf = [AB.lp(x[1], sr), AB.lp(x[1], sr), AB.hp(x[1], sr), AB.hp(x[1], sr), AB.lp(x[0], sr), AB.lp(x[0], sr), AB.hp(x[0], sr), AB.hp(x[0], sr),
      AB.lp(x[2], sr), AB.lp(x[2], sr), AB.hp(x[2], sr), AB.hp(x[2], sr)];
  }
  process(buf) {
    const L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L, n = buf.length, bf = this.bf, sr1 = Math.floor(this.sr);
    for (let i = 0; i < n; i++) {
      const l = L[i], r = R[i];
      const al = Math.abs(l), ar = Math.abs(r); if (al > this.peak) this.peak = al; if (ar > this.peak) this.peak = ar;
      this.sumSq += (l * l + r * r) * 0.5; this.count++;
      const yl = this.k2[0].run(this.k1[0].run(l)), yr = this.k2[1].run(this.k1[1].run(r));
      this.acc += yl * yl + yr * yr;
      if (++this.bfill >= this.blockN) { this.loud.addBlock(this.acc / this.blockN); this.acc = 0; this.bfill = 0; }
      const m = (l + r) * 0.5;
      this.mBuf[this.fill] = m; this.sBuf[this.fill] = (l - r) * 0.5;
      const lo = bf[1].run(bf[0].run(m)), hi = bf[3].run(bf[2].run(m));
      const b0 = bf[5].run(bf[4].run(lo)), b1 = bf[7].run(bf[6].run(lo)), b2 = bf[9].run(bf[8].run(hi)), b3 = bf[11].run(bf[10].run(hi));
      this.bandSq[0] += b0 * b0; this.bandSq[1] += b1 * b1; this.bandSq[2] += b2 * b2; this.bandSq[3] += b3 * b3;
      if (++this.fill === N) { this.chunk(); this.fill = 0; }
      if (++this.secFill >= sr1) { this.secFill = 0; this.perSec.push(this.loud.shortTerm); }
    }
    return this;
  }
  power(x) {
    const w = new Float64Array(N);
    for (let i = 0; i < N; i++) w[i] = x[i] * HANN[i];
    const pw = powerSpectrum(w);
    for (let k = 0; k < pw.length; k++) pw[k] *= 4;
    return pw;
  }
  chunk() {
    const pm = this.power(this.mBuf), ps = this.power(this.sBuf);
    let e = 0; for (let k = 0; k < N / 2; k++) e += pm[k];
    if (e < 1e-6) return;
    this.chunks++;
    const binHz = this.sr / N;
    thirds.forEach((fc, b) => {
      const lo = fc / 2 ** (1 / 6), hi = fc * 2 ** (1 / 6);
      let s = 0, k = Math.max(1, Math.floor(lo / binHz)), cnt = 0;
      while (k * binHz < hi && k < N / 2) { s += pm[k] + ps[k]; k++; cnt++; }
      if (!cnt) { const k2 = Math.min(N / 2 - 1, Math.max(1, Math.round(fc / binHz))); s = (pm[k2] + ps[k2]) * (hi - lo) / binHz; }
      this.bands[b] += s;
    });
    const edges = [20, this.x[0], this.x[1], this.x[2], 20000];
    for (let b = 0; b < 4; b++) {
      let k = Math.max(1, Math.floor(edges[b] / binHz));
      while (k * binHz < edges[b + 1] && k < N / 2) { this.midP[b] += pm[k]; this.sideP[b] += ps[k]; k++; }
    }
  }
  get tonal() {
    const d = [...this.bands].map((x) => 10 * Math.log10(Math.max(x / Math.max(1, this.chunks), 1e-20)));
    const ref = d.filter((_, i) => thirds[i] >= 200 && thirds[i] <= 4000);
    const m = ref.reduce((a, b) => a + b, 0) / Math.max(1, ref.length);
    return d.map((x) => x - m);
  }
  get widthDb() { return [0, 1, 2, 3].map((b) => this.midP[b] > 0 ? 10 * Math.log10(Math.max(this.sideP[b], 1e-20) / this.midP[b]) : -60); }
  get crest() { return this.count > 0 && this.peak > 0 ? 20 * Math.log10(this.peak / Math.sqrt(this.sumSq / this.count)) : 0; }
  loudest(len) {
    const p = this.perSec;
    if (p.length <= len) return 0;
    let best = -1e9, at = 0;
    for (let i = 0; i <= p.length - len; i++) { let s = 0; for (let k = i; k < i + len; k++) s += p[k]; if (s > best) { best = s; at = i; } }
    return Math.max(0, at - 3);
  }
}

function suiteDest(d) {
  switch (d) {
    case 'loud': return [-9, -0.5, true];
    case 'apple': return [-16, -1, true];
    case 'club': return [-7.5, -0.1, false];
    case 'youtube': return [-14, -1, true];
    default: return [-14, -1, true];
  }
}

export function install(studio) {
  const analyze = async (proj, from, to, x) => {
    const b = await studio.renderOffline(proj, { from, to, master: true });
    return new SuiteAnalyzer(b.sampleRate, x).process(b);
  };

  /// Referans şarkı: ses yüksekliği ve ton dengesi
  studio.suiteRefBlob = async (blob, name) => {
    emit({ type: 'suiteAssist', stage: 'referans' });
    let buf;
    try {
      const ctx = studio.ctx || new OfflineAudioContext(2, 1, 48000);
      buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    } catch { return toast('Referans dosyası açılamadı', 'error'); }
    const an = new SuiteAnalyzer(buf.sampleRate).process(buf);
    const lu = an.loud.integrated;
    if (!(lu > -60) || an.chunks <= 4) return toast('Referans çok kısa ya da sessiz', 'error');
    studio.pushUndo('suiteRef-' + Date.now());
    const su = studio.project.suite || { on: false, p: {} };
    su.ref = String(name || 'referans').replace(/\.[^.]+$/, '');
    su.refLufs = r1(lu); su.refTonal = an.tonal.map(r1);
    su.genre = 'ref'; su.dest = 'ref';
    studio.project.suite = su;
    studio.graph?.master.applySuite(su);
    studio.saveProject(); studio.emitState();
    emit({ type: 'suiteRefDone', name: su.ref, lufs: r1(lu), crest: r1(an.crest) });
  };

  studio.suiteAssist = async (genre, dest) => {
    if (studio.analyzing) return;
    if (studio.playing) studio.stopTransport();
    const snap = clone(studio.project), end = songEndOf(snap);
    if (!(end > 1)) return toast('Önce şarkıya ses ekle', 'error');
    studio.analyzing = true; studio.emitState();
    emit({ type: 'suiteAssist', stage: 'dinleniyor' });
    try {
      const base = clone(snap.suite || { on: false, p: {} }); base.p = base.p || {};
      const off = clone(snap); off.suite = { ...clone(base), on: false };
      const xs = [v(base, 'x1'), v(base, 'x2'), v(base, 'x3')];
      const an = await analyze(off, 0, end, xs);
      const before = an.loud.integrated;
      if (!(before > -60)) { studio.analyzing = false; studio.emitState(); return toast('Şarkı çok sessiz, asistan çalışamadı', 'error'); }
      emit({ type: 'suiteAssist', stage: 'ayarlanıyor' });
      let [target, ceilDb, tp] = suiteDest(dest);
      if (dest === 'ref' && base.refLufs != null) target = cl(base.refLufs, -20, -6);
      const refC = refCurve({ ...base, genre });
      const tgtAt = (i) => (refC ? refC[i] : sTarget(genre, thirds[i]));
      const p = {};
      const tonal = an.tonal;
      let diff = tonal.map((t, i) => { let d = tgtAt(i) - t; if (thirds[i] < 30 || thirds[i] > 16000) d *= 0.4; return d; });
      const tRef = thirds.map((f, i) => [f, i]).filter(([f]) => f >= 200 && f <= 4000).map(([, i]) => tgtAt(i));
      const tm = tRef.reduce((a, b) => a + b, 0) / tRef.length;
      diff = diff.map((d) => d - tm);
      const sm = diff.map((_, i) => {
        const a = diff[Math.max(0, i - 1)], b = diff[i], c = diff[Math.min(30, i + 1)];
        return refC ? r1(cl((a + 2 * b + c) / 4 * 0.8, -6, 6)) : r1(cl((a + 2 * b + c) / 4 * 0.5, -3, 3));
      });
      p['match.on'] = 1; p['match.amt'] = 100;
      const crest = an.crest;
      const excess = crest - (genre === 'akustik' ? 14 : genre === 'trap' || genre === 'edm' ? 9 : 11);
      p['dyn.on'] = excess > 0 ? 1 : 0;
      const bandRms = [0, 1, 2, 3].map((b) => 10 * Math.log10(Math.max(an.bandSq[b] / Math.max(1, an.count), 1e-12)));
      for (let b = 0; b < 4; b++) { p[`dyn.${b + 1}.ratio`] = r1(cl(1.3 + excess * 0.12, 1.3, 2.5)); p[`dyn.${b + 1}.th`] = r1(cl(bandRms[b] + 4, -50, -6)); }
      p['dyn.mix'] = 100;
      const wd = an.widthDb, wide = genre === 'akustik' || genre === 'arabesk' ? 0.5 : 1;
      p['img.on'] = 1; p['img.1.w'] = wd[0] > -18 ? -70 : -40; p['img.2.w'] = 0;
      p['img.3.w'] = r1(cl((-9 - wd[2]) * 2, 0, 20) * wide); p['img.4.w'] = r1(cl((-7 - wd[3]) * 2 + 8, 0, 30) * wide);
      let hiGap = 0; for (let i = 20; i <= 26; i++) hiGap += tgtAt(i) - tonal[i]; hiGap = hiGap / 7 - tm;
      p['exc.on'] = 1; p['exc.mix'] = 100;
      p['exc.1.amt'] = ['hiphop', 'trap', 'rnb'].includes(genre) ? 10 : 5; p['exc.1.mode'] = 2;
      p['exc.2.amt'] = 4; p['exc.2.mode'] = 1;
      p['exc.3.amt'] = r1(cl(6 + hiGap * 3, 0, 20)); p['exc.3.mode'] = 0;
      p['exc.4.amt'] = r1(cl(8 + hiGap * 4, 0, 25)); p['exc.4.mode'] = 1;
      p['clar.on'] = 1; p['clar.amt'] = 20; p['clar.tilt'] = 0;
      p['stab.on'] = 1; p['stab.amt'] = 25; p['stab.speed'] = 50; p['stab.smooth'] = 60;
      const punchy = ['hiphop', 'trap', 'edm', 'rnb'].includes(genre);
      p['low.on'] = punchy ? 1 : 0; p['low.contrast'] = punchy ? 25 : 0; p['low.mode'] = 0; p['low.f'] = 120;
      p['max.on'] = 1; p['max.ceil'] = ceilDb; p['max.tp'] = tp ? 1 : 0;
      p['max.char'] = punchy ? 2.5 : 3.5; p['max.clip'] = target > -10 ? 30 : 15; p['max.trans'] = punchy ? 15 : 8;
      p['max.up'] = 0; p['max.link'] = 100; p['eq.on'] = 1;
      Object.assign(base.p, p);
      base.match = sm; base.genre = genre; base.dest = dest; base.on = true;
      // yükseltici kazancını en yüksek sesli 20 sn'de hedefe oturt
      const s0 = an.loudest(20), s1 = Math.min(end, s0 + 20);
      const segOrig = (await analyze(off, s0, s1, xs)).loud.integrated;
      const segTarget = target + (segOrig - before) * 0.6;
      let gain = cl(target - before - 1, 0, 20), segAfter = segOrig;
      for (let k = 0; k < 5; k++) {
        const pr = clone(snap); pr.suite = clone(base); pr.suite.p['max.gain'] = r1(gain);
        segAfter = (await analyze(pr, s0, s1, xs)).loud.integrated;
        const d = segTarget - segAfter;
        if (Math.abs(d) < 0.3) break;
        gain = cl(gain + d * 1.1, 0, 24);
      }
      base.p['max.gain'] = r1(gain);
      let after = segAfter - segOrig + before;
      for (let k = 0; k < 2; k++) {
        const pr = clone(snap); pr.suite = clone(base);
        after = (await analyze(pr, 0, end, xs)).loud.integrated;
        const d = target - after;
        if (Math.abs(d) < 0.4) break;
        gain = cl(gain + d * 1.15, 0, 24);
        base.p['max.gain'] = r1(gain);
      }
      studio.analyzing = false;
      studio.pushUndo('suiteAssist-' + Date.now());
      studio.project.suite = base;
      studio.graph?.master.applySuite(base);
      studio.saveProject(); studio.emitState();
      emit({ type: 'suiteAssistDone', before: r1(before), after: r1(after), target, crest: r1(crest), tonal: tonal.map(r1), genre, dest, maxed: gain >= 23.9 });
    } catch (e) {
      console.error(e); studio.analyzing = false; studio.emitState(); toast('W-Master asistanı çalışamadı', 'error');
    }
  };
}
