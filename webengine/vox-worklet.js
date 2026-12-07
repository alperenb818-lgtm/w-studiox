// Kanal ön/son işlemcisi (Vox.swift VoxKernel karşılığı).
//  ön (pre):  noise gate → autotune (perde düzeltme + armoni)
//  son (post): de-esser → otomasyon kazancı
import { Tuner, tuneParams } from './tuner.js';

const BQhp = (f, sr, q = 0.7071) => { const w = 2 * Math.PI * f / sr, al = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + al; return [(1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0, -2 * c / a0, (1 - al) / a0]; };

class VoxProc extends AudioWorkletProcessor {
  constructor(opt) {
    super();
    this.post = !!opt.processorOptions?.post;
    this.sr = sampleRate;
    // gate
    this.gate = { on: false, threshold: -50, range: 40, attack: 1, hold: 60, release: 150 };
    this.gEnv = 0; this.gGain = 1; this.gHoldLeft = 0; this.gOpen = false; this.gateGR = 0;
    // autotune
    this.tuneOn = false; this.tuner = this.post ? null : new Tuner(this.sr);
    // de-esser
    this.ds = { on: false, freq: 6500, threshold: -30, range: 8, listen: false };
    this.hp = [[0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0]]; this.dsFreqSet = 0; this.dsEnv = 0; this.dsGain = 1; this.deessGR = 0;
    this.autoGain = 1; this.curAuto = 1;
    this.sendN = Math.round(this.sr * 0.04); this.cnt = 0;
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d.gate) this.gate = { ...this.gate, ...d.gate };
      if (d.tune && this.tuner) {
        const p = tuneParams(d.tune), t = this.tuner;
        if (d.tune.on && !this.tuneOn) t.reset();
        if (p.input !== t.input) t.configure(p.input);
        t.p = p; this.tuneOn = !!d.tune.on;
      }
      if (d.deess) this.ds = { ...this.ds, ...d.deess };
      if ('autoGain' in d) this.autoGain = d.autoGain;
    };
  }

  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0];
    const n = out[0].length;
    const L = inp[0], R = inp[1] || inp[0];
    const o0 = out[0], o1 = out[1];
    if (!L) { o0.fill(0); if (o1) o1.fill(0); }
    else if (this.post) this.processPost(L, R, o0, o1, n);
    else this.processPre(L, R, o0, o1, n);
    this.cnt += n;
    if (this.cnt >= this.sendN) {
      this.cnt = 0;
      if (this.post) { if (this.ds.on) this.port.postMessage({ deessGR: this.deessGR }); }
      else {
        const m = {};
        if (this.gate.on) m.gateGR = this.gateGR;
        if (this.tuneOn && this.tuner.log.length) { m.pitch = this.tuner.log.slice(-400); this.tuner.log = []; }
        if (Object.keys(m).length) this.port.postMessage(m);
      }
    }
    return true;
  }

  processPre(inL, inR, outL, outR, frames) {
    const g = this.gate, srf = this.sr;
    const atk = 1 - Math.exp(-1 / (Math.max(0.05, g.attack) * 0.001 * srf));
    const rel = 1 - Math.exp(-1 / (Math.max(5, g.release) * 0.001 * srf));
    const envRel = Math.exp(-1 / (0.012 * srf));
    const floorG = Math.pow(10, -g.range / 20), thrLin = Math.pow(10, g.threshold / 20), closeLin = Math.pow(10, (g.threshold - 5) / 20);
    const holdS = Math.trunc(g.hold * 0.001 * srf);
    let minG = 1;
    const t = this.tuneOn ? this.tuner : null;
    if (!g.on && !t) { outL.set(inL); if (outR) outR.set(inR); this.gateGR = 0; return; }
    for (let i = 0; i < frames; i++) {
      let l = inL[i], r = inR[i];
      if (g.on) {
        const lv = Math.max(Math.abs(l), Math.abs(r));
        this.gEnv = lv > this.gEnv ? lv : this.gEnv * envRel;
        if (this.gEnv > thrLin) { this.gOpen = true; this.gHoldLeft = holdS; }
        else if (this.gEnv < closeLin) { if (this.gHoldLeft > 0) this.gHoldLeft--; else this.gOpen = false; }
        const target = this.gOpen ? 1 : floorG;
        this.gGain += (target - this.gGain) * (target > this.gGain ? atk : rel);
        l *= this.gGain; r *= this.gGain;
        if (this.gGain < minG) minG = this.gGain;
      }
      if (t) { t.process(l, r); l = t.ol; r = t.or; }
      outL[i] = l; if (outR) outR[i] = r;
    }
    this.gateGR = g.on ? 20 * Math.log10(Math.max(minG, 1e-5)) : 0;
  }

  processPost(inL, inR, outL, outR, frames) {
    const d = this.ds, srf = this.sr;
    if (!d.on && Math.abs(this.autoGain - 1) < 1e-4 && Math.abs(this.curAuto - 1) < 1e-4) {
      outL.set(inL); if (outR) outR.set(inR); this.deessGR = 0; return;
    }
    if (d.on && this.dsFreqSet !== d.freq) {
      this.dsFreqSet = d.freq;
      const c = BQhp(d.freq, srf);
      this.hp = [[...c, 0, 0], [...c, 0, 0]];
    }
    const atk = 1 - Math.exp(-1 / (0.0004 * srf)), rel = 1 - Math.exp(-1 / (0.06 * srf));
    const gs = 1 - Math.exp(-1 / (0.002 * srf)), as = 1 - Math.exp(-1 / (0.006 * srf));
    const [h0, h1] = this.hp;
    for (let i = 0; i < frames; i++) {
      let l = inL[i], r = inR[i];
      if (d.on) {
        let y = h0[0] * l + h0[5]; h0[5] = h0[1] * l - h0[3] * y + h0[6]; h0[6] = h0[2] * l - h0[4] * y; const hl = y;
        y = h1[0] * r + h1[5]; h1[5] = h1[1] * r - h1[3] * y + h1[6]; h1[6] = h1[2] * r - h1[4] * y; const hr = y;
        const lv = Math.max(Math.abs(hl), Math.abs(hr));
        this.dsEnv += (lv - this.dsEnv) * (lv > this.dsEnv ? atk : rel);
        const over = 20 * Math.log10(Math.max(this.dsEnv, 1e-6)) - d.threshold;
        const red = over > 0 ? Math.min(d.range, over * 0.75) : 0;
        this.dsGain += (Math.pow(10, -red / 20) - this.dsGain) * gs;
        if (d.listen) { l = hl * this.dsGain; r = hr * this.dsGain; }
        else { l -= hl * (1 - this.dsGain); r -= hr * (1 - this.dsGain); }
      }
      this.curAuto += (this.autoGain - this.curAuto) * as;
      outL[i] = l * this.curAuto; if (outR) outR[i] = r * this.curAuto;
    }
    this.deessGR = d.on ? -20 * Math.log10(Math.max(1e-5, this.dsGain)) : 0;
  }
}
registerProcessor('wsx-vox', VoxProc);
