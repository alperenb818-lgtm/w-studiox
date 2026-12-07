// Temel ses iş parçacığı işlemcileri (AudioWorklet): ölçer, kayıt, limiter.

// K ağırlıklı (ITU-R BS.1770) iki aşamalı filtre katsayıları
function kCoefs(sr) {
  let f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
  let K = Math.tan(Math.PI * f0 / sr), Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const s1 = [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
  f0 = 38.13547087602444; Q = 0.5003270373238773;
  K = Math.tan(Math.PI * f0 / sr);
  const d = 1 + K / Q + K * K;
  const s2 = [1, -2, 1, 2 * (K * K - 1) / d, (1 - K / Q + K * K) / d];
  return [s1, s2];
}

/// Çıkış ölçer: kanal tepeleri + 100 ms'lik K ağırlıklı güç blokları. Sesi olduğu gibi geçirir.
class MeterProc extends AudioWorkletProcessor {
  constructor() {
    super();
    [this.c1, this.c2] = kCoefs(sampleRate);
    this.z = [new Float64Array(4), new Float64Array(4)];
    this.acc = [0, 0]; this.fill = 0; this.blockN = Math.max(1, Math.round(sampleRate / 10));
    this.pk = [0, 0]; this.blocks = []; this.n = 0; this.sendN = Math.round(sampleRate * 0.04);
  }
  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0];
    const chs = inp.length;
    if (!chs) return true;
    const n = inp[0].length;
    for (let c = 0; c < out.length; c++) out[c].set(inp[Math.min(c, chs - 1)]);
    const c1 = this.c1, c2 = this.c2;
    for (let c = 0; c < Math.min(2, chs); c++) {
      const x = inp[c], z = this.z[c];
      let pk = this.pk[c], acc = this.acc[c];
      let z1 = z[0], z2 = z[1], w1 = z[2], w2 = z[3];
      for (let i = 0; i < n; i++) {
        const v = x[i], a = v < 0 ? -v : v;
        if (a > pk) pk = a;
        const y = c1[0] * v + z1; z1 = c1[1] * v - c1[3] * y + z2; z2 = c1[2] * v - c1[4] * y;
        const u = c2[0] * y + w1; w1 = c2[1] * y - c2[3] * u + w2; w2 = c2[2] * y - c2[4] * u;
        acc += u * u;
      }
      z[0] = z1; z[1] = z2; z[2] = w1; z[3] = w2;
      this.pk[c] = pk; this.acc[c] = acc;
    }
    if (chs === 1) { this.pk[1] = this.pk[0]; this.acc[1] = this.acc[0]; }
    this.fill += n;
    if (this.fill >= this.blockN) {
      this.blocks.push((this.acc[0] + this.acc[1]) / this.fill);
      this.acc[0] = this.acc[1] = 0; this.fill = 0;
    }
    this.n += n;
    if (this.n >= this.sendN) {
      this.port.postMessage({ pk: this.pk.slice(), blocks: this.blocks });
      this.pk = [0, 0]; this.blocks = []; this.n = 0;
    }
    return true;
  }
}
registerProcessor('wsx-meter', MeterProc);

/// Kayıt: açıkken gelen sesi parçalar halinde ana iş parçacığına yollar; her zaman giriş tepesini bildirir.
class RecProc extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = false; this.buf = null; this.fill = 0; this.chunk = 4096; this.start = 0;
    this.pk = [0, 0]; this.n = 0; this.sendN = Math.round(sampleRate * 0.04);
    this.port.onmessage = (e) => {
      if (e.data.on !== undefined) {
        if (!e.data.on && this.on) { this.flush(); this.port.postMessage({ done: true }); }
        this.on = e.data.on; this.fill = 0; this.buf = null;
      }
    };
  }
  flush() {
    if (!this.buf || !this.fill) return;
    this.port.postMessage({ frame: this.start, data: this.buf.map((b) => b.slice(0, this.fill)) }, this.buf.map((b) => b.buffer));
    this.buf = null; this.fill = 0;
  }
  process(inputs) {
    const inp = inputs[0];
    if (!inp.length) return true;
    const n = inp[0].length;
    for (let c = 0; c < Math.min(2, inp.length); c++) {
      let pk = this.pk[c]; const x = inp[c];
      for (let i = 0; i < n; i++) { const a = x[i] < 0 ? -x[i] : x[i]; if (a > pk) pk = a; }
      this.pk[c] = pk;
    }
    if (this.on) {
      if (!this.buf) { this.buf = inp.map(() => new Float32Array(this.chunk)); this.fill = 0; this.start = currentFrame; }
      for (let c = 0; c < this.buf.length; c++) this.buf[c].set(inp[Math.min(c, inp.length - 1)], this.fill);
      this.fill += n;
      if (this.fill + 128 > this.chunk) this.flush();
    }
    this.n += n;
    if (this.n >= this.sendN) { this.port.postMessage({ pk: this.pk.slice(0, inp.length) }); this.pk = [0, 0]; this.n = 0; }
    return true;
  }
}
registerProcessor('wsx-rec', RecProc);

/// Tepe sınırlayıcı (master limiter): ön kazanç, 4 ms ileri bakış, 0 dBFS'de keser.
class LimProc extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = false; this.pre = 1;
    this.L = Math.max(8, Math.round(sampleRate * 0.004));
    this.size = 1; while (this.size < this.L * 4) this.size <<= 1;
    this.d = [new Float32Array(this.size), new Float32Array(this.size)];
    this.w = 0; this.g = 1; this.rel = Math.exp(-1 / (sampleRate * 0.06));
    this.hold = new Float32Array(this.size); this.minG = 1; this.gr = 0; this.n = 0;
    this.port.onmessage = (e) => { if ('on' in e.data) this.on = e.data.on; if ('pre' in e.data) this.pre = Math.pow(10, e.data.pre / 20); };
  }
  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0];
    if (!inp.length) return true;
    const n = inp[0].length, L = this.L, m = this.size - 1;
    const l = inp[0], r = inp[Math.min(1, inp.length - 1)];
    if (!this.on) {
      out[0].set(l); if (out[1]) out[1].set(r);
      this.g = 1; return true;
    }
    let gMin = 1;
    for (let i = 0; i < n; i++) {
      const a = l[i] * this.pre, b = r[i] * this.pre;
      this.d[0][this.w] = a; this.d[1][this.w] = b;
      const pk = Math.max(Math.abs(a), Math.abs(b));
      const want = pk > 0.98 ? 0.98 / pk : 1;
      this.hold[this.w] = want;
      // ileri bakış penceresindeki en küçük kazanç
      let t = 1;
      for (let k = 0; k < L; k += 4) { const v = this.hold[(this.w - k) & m]; if (v < t) t = v; }
      if (t < this.g) this.g += (t - this.g) * 0.25; else this.g = t + (this.g - t) * this.rel;
      const ri = (this.w - L) & m;
      let o0 = this.d[0][ri] * this.g, o1 = this.d[1][ri] * this.g;
      o0 = o0 > 1 ? 1 : o0 < -1 ? -1 : o0; o1 = o1 > 1 ? 1 : o1 < -1 ? -1 : o1;
      out[0][i] = o0; if (out[1]) out[1][i] = o1;
      if (this.g < gMin) gMin = this.g;
      this.w = (this.w + 1) & m;
    }
    this.n += n;
    if (gMin < this.minG) this.minG = gMin;
    if (this.n >= sampleRate * 0.05) { this.port.postMessage({ gr: 20 * Math.log10(this.minG) }); this.minG = 1; this.n = 0; }
    return true;
  }
}
registerProcessor('wsx-lim', LimProc);
