'use strict';
// Efekt rafı: EQ (eğri + noktalar), kompresör (eğri + GR), delay, reverb.
// Tüm düğmeler: sürükle (Shift = ince), tekerlek, çift tık = sıfırla, değere tıkla = elle yaz.

const fmtHz = (v) => (v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 1 : 2)} kHz` : `${Math.round(v)} Hz`);
const fmtDb = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)} dB`;
const fmtPct = (v) => `${Math.round(v)}%`;
const fmtMs = (v) => `${Math.round(v * 1000)} ms`;

// Parametre tanımları: aralık, ölçek, varsayılan, gösterim
const P = {
  'eq.lowCut':      { label: 'ALT KESİM', min: 20, max: 500, log: true, def: 80, fmt: (v) => (v < 20.5 ? 'KAPALI' : fmtHz(v)), off0: true },
  'eq.lowGain':     { label: 'BAS', min: -15, max: 15, def: 0, fmt: fmtDb, bi: true },
  'eq.midFreq':     { label: 'ORTA FRK', min: 200, max: 10000, log: true, def: 2500, fmt: fmtHz },
  'eq.midGain':     { label: 'ORTA', min: -15, max: 15, def: 0, fmt: fmtDb, bi: true },
  'eq.highGain':    { label: 'PARLAKLIK', min: -15, max: 15, def: 0, fmt: fmtDb, bi: true },
  'comp.threshold': { label: 'EŞİK', min: -40, max: 0, def: -18, fmt: fmtDb },
  'comp.makeup':    { label: 'KAZANÇ', min: 0, max: 24, def: 4, fmt: fmtDb },
  'delay.time':     { label: 'SÜRE', min: 0.03, max: 1.5, log: true, def: 0.25, fmt: fmtMs },
  'delay.feedback': { label: 'TEKRAR', min: 0, max: 90, def: 25, fmt: fmtPct },
  'delay.mix':      { label: 'MİKTAR', min: 0, max: 100, def: 12, fmt: fmtPct },
  'reverb.mix':     { label: 'MİKTAR', min: 0, max: 100, def: 18, fmt: fmtPct },
};
const ROOMS = [['room', 'ODA'], ['studio', 'STÜDYO'], ['plate', 'PLATE'], ['hall', 'SALON'], ['bighall', 'BÜYÜK SALON'], ['cathedral', 'KATEDRAL']];
const SPEEDS = [['fast', 'HIZLI'], ['medium', 'ORTA'], ['slow', 'YAVAŞ']];
const PRESETS = [['clean', 'Temiz (hepsi kapalı)'], ['rap', 'Rap vokal'], ['pop', 'Pop vokal'], ['backing', 'Arka vokal'], ['beat', 'Beat / enstrüman']];

const toN = (p, v) => {
  v = Math.max(p.min, Math.min(p.max, v));
  if (p.curve) return Math.pow((v - p.min) / (p.max - p.min), 1 / p.curve);
  return p.log ? Math.log(v / p.min) / Math.log(p.max / p.min) : (v - p.min) / (p.max - p.min);
};
const fromN = (p, n) => {
  n = Math.max(0, Math.min(1, n));
  if (p.curve) return p.min + Math.pow(n, p.curve) * (p.max - p.min);
  return p.log ? p.min * Math.pow(p.max / p.min, n) : p.min + n * (p.max - p.min);
};
const trackOf = (tid) => tracks().find((t) => t.id === tid);
const getV = (tid, key) => {
  if (tid === 'suite') return suiteV(key.slice(6));
  const [sec, k] = key.split('.');
  if (tid === 'master') return mfx()[k];
  if (tid === 'bus') return busV()[k];
  return trackOf(tid)?.fx?.[sec]?.[k] ?? P[key]?.def;
};

// --- Değeri değiştir: yerelde hemen uygula, motora kare başına bir kez gönder ---
S.fxQueue = {};
function setV(tid, key, v, { round = true } = {}) {
  if (tid === 'suite') return setSuiteV(key, v);
  if (tid === 'master') return setMasterV(key, v);
  if (tid === 'bus') return setBusV(key, v);
  const t = trackOf(tid);
  if (!t) return;
  const [sec, k] = key.split('.');
  const p = P[key];
  if (p && typeof v === 'number') {
    if (p.off0 && v < 20.5) v = 0;
    else if (p.step) v = Math.round(v / p.step) * p.step;
    else if (round) v = Math.round(v * 1000) / 1000;
  }
  t.fx[sec][k] = v;
  t.fx[sec].on = true;
  const q = (S.fxQueue[`${tid}|${sec}`] ??= {});
  q[k] = v; q.on = true;
  if (!S.fxFlush) S.fxFlush = requestAnimationFrame(flushFX);
  updateWindows();
}
function flushFX() {
  S.fxFlush = 0;
  for (const [key, values] of Object.entries(S.fxQueue)) {
    const [id, section] = key.split('|');
    cmd({ cmd: 'updateFX', id, section, values });
  }
  S.fxQueue = {};
  if (S.mQueue && Object.keys(S.mQueue).length) { cmd({ cmd: 'setMasterFX', values: S.mQueue }); S.mQueue = {}; }
}
function setOn(tid, sec, on) {
  const t = trackOf(tid);
  if (!t) return;
  t.fx[sec].on = on;
  cmd({ cmd: 'updateFX', id: tid, section: sec, values: { on } });
  updateWindows();
  updateTrackControls();
}

// --- Ortak sürükleme davranışı ---
function dragBehavior(el, tid, key, { axis = 'y' } = {}) {
  const p = P[key];
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    S.fxDragging = true;
    let n = toN(p, Math.max(p.min, getV(tid, key) || p.min));
    let last = axis === 'y' ? e.clientY : e.clientX;
    const move = (ev) => {
      const pos = axis === 'y' ? ev.clientY : ev.clientX;
      const d = axis === 'y' ? last - pos : pos - last;
      last = pos;
      n = Math.max(0, Math.min(1, n + d / (ev.shiftKey ? 1600 : 180)));
      setV(tid, key, fromN(p, n));
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      S.fxDragging = false;
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  });
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    const n = toN(p, Math.max(p.min, getV(tid, key) || p.min));
    setV(tid, key, fromN(p, n + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 0.002 : 0.015)));
  }, { passive: false });
  el.addEventListener('dblclick', () => setV(tid, key, p.def));
}

// Değer etiketine tıklayınca elle yazma
function editValue(lbl, tid, key) {
  const p = P[key];
  const cur = getV(tid, key);
  const inp = h('input', { type: 'text', class: 'fx-edit', value: key === 'delay.time' ? Math.round(cur * 1000) : (Math.round(cur * 10) / 10) });
  lbl.replaceChildren(inp);
  inp.focus(); inp.select();
  const done = (save) => {
    if (save) {
      let v = parseFloat(inp.value.replace(',', '.').replace('−', '-'));
      if (!isNaN(v)) {
        if (key === 'delay.time') v /= 1000;
        if (/k/i.test(inp.value) && p.fmt === fmtHz) v *= 1000;
        setV(tid, key, Math.max(p.off0 ? 0 : p.min, Math.min(p.max, v)));
      }
    }
    lbl.textContent = p.fmt(getV(tid, key));
  };
  inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') inp.blur(); if (e.key === 'Escape') { inp.value = ''; done(false); } });
  inp.addEventListener('blur', () => done(true));
}

// --- Döner düğme ---
const ARC0 = -135, ARC1 = 135;
const polar = (cx, cy, r, deg) => { const a = ((deg - 90) * Math.PI) / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; };
function arcPath(cx, cy, r, a0, a1) {
  if (Math.abs(a1 - a0) < 0.01) return '';
  const [x0, y0] = polar(cx, cy, r, a0), [x1, y1] = polar(cx, cy, r, a1);
  return `M${x0} ${y0} A${r} ${r} 0 ${Math.abs(a1 - a0) > 180 ? 1 : 0} ${a1 > a0 ? 1 : 0} ${x1} ${y1}`;
}
function knob(tid, key, size = 46) {
  const p = P[key];
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('width', size); svg.setAttribute('height', size);
  svg.innerHTML = `<path class="k-track" d="${arcPath(24, 24, 20, ARC0, ARC1)}"/><path class="k-val"/>
    <circle class="k-cap" cx="24" cy="24" r="14.5"/><line class="k-ptr" x1="24" y1="24" x2="24" y2="13"/>`;
  const val = h('div', { class: 'k-num', title: 'Tıkla ve değeri yaz' });
  const el = h('div', { class: 'knob', 'data-key': key }, h('div', { class: 'k-lbl' }, p.label), svg, val);
  dragBehavior(svg, tid, key);
  val.addEventListener('click', () => editValue(val, tid, key));
  el.update = () => {
    const v = getV(tid, key);
    const n = toN(p, p.off0 && v < 20 ? p.min : v);
    const ang = ARC0 + n * (ARC1 - ARC0);
    const from = p.bi ? ARC0 + toN(p, 0) * (ARC1 - ARC0) : ARC0;
    svg.querySelector('.k-val').setAttribute('d', arcPath(24, 24, 20, Math.min(from, ang), Math.max(from, ang)));
    svg.querySelector('.k-ptr').setAttribute('transform', `rotate(${ang} 24 24)`);
    if (!val.querySelector('input')) val.textContent = p.fmt(v);
  };
  return el;
}

// --- Seçici (◀ değer ▶) ---
function stepper(tid, key, opts) {
  const lcd = h('div', { class: 'lcd-val' });
  const go = (d) => {
    const i = opts.findIndex(([v]) => v === getV(tid, key));
    setV(tid, key, opts[(i + d + opts.length) % opts.length][0]);
  };
  const el = h('div', { class: 'lcd' },
    h('button', { class: 'lcd-arr', onclick: () => go(-1), 'aria-label': 'Önceki' }, '‹'), lcd,
    h('button', { class: 'lcd-arr', onclick: () => go(1), 'aria-label': 'Sonraki' }, '›'));
  el.update = () => { lcd.textContent = (opts.find(([v]) => v === getV(tid, key)) ?? opts[0])[1]; };
  return el;
}
function segSwitch(tid, key, opts) {
  const el = h('div', { class: 'seg3' }, opts.map(([v, l]) => h('button', { 'data-v': v, onclick: () => setV(tid, key, v) }, l)));
  el.update = () => $$('button', el).forEach((b) => b.classList.toggle('on', b.dataset.v === getV(tid, key)));
  return el;
}

// --- EQ eğrisi ---
function biquad(type, f0, gain, Q, fs = 48000) {
  const A = Math.pow(10, gain / 40), w0 = (2 * Math.PI * f0) / fs, cs = Math.cos(w0), sn = Math.sin(w0), al = sn / (2 * Q);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'hp') { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = (1 + cs) / 2; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
  else if (type === 'peak') { b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A; }
  else {
    const s = 2 * Math.sqrt(A) * al, sg = type === 'ls' ? 1 : -1;
    b0 = A * ((A + 1) - sg * (A - 1) * cs + s); b1 = sg * 2 * A * ((A - 1) - sg * (A + 1) * cs); b2 = A * ((A + 1) - sg * (A - 1) * cs - s);
    a0 = (A + 1) + sg * (A - 1) * cs + s; a1 = -sg * 2 * ((A - 1) + sg * (A + 1) * cs); a2 = (A + 1) + sg * (A - 1) * cs - s;
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}
function magDb(c, f, fs = 48000) {
  const w = (2 * Math.PI * f) / fs;
  const c1 = Math.cos(w), s1 = -Math.sin(w), c2 = Math.cos(2 * w), s2 = -Math.sin(2 * w);
  const nr = c[0] + c[1] * c1 + c[2] * c2, ni = c[1] * s1 + c[2] * s2;
  const dr = 1 + c[3] * c1 + c[4] * c2, di = c[3] * s1 + c[4] * s2;
  return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
}
const F0 = 20, F1 = 20000, DBR = 18;
function eqGraph(tid) {
  const cv = h('canvas', { class: 'eq-canvas' });
  const wrap = h('div', { class: 'eq-graph' }, cv);
  const geo = () => ({ W: cv.clientWidth, H: cv.clientHeight });
  const fx = (f, W) => (Math.log(f / F0) / Math.log(F1 / F0)) * W;
  const xf = (x, W) => F0 * Math.pow(F1 / F0, x / W);
  const ydb = (db, H) => H / 2 - (db / DBR) * (H / 2 - 8);
  const dby = (y, H) => ((H / 2 - y) / (H / 2 - 8)) * DBR;
  const nodes = () => {
    const e = trackOf(tid).fx.eq;
    return [
      { id: 'hp', f: e.lowCut < 20 ? 20 : e.lowCut, g: 0, fKey: 'eq.lowCut', lbl: 'HP' },
      { id: 'ls', f: 120, g: e.lowGain, gKey: 'eq.lowGain', lbl: 'B' },
      { id: 'pk', f: e.midFreq, g: e.midGain, fKey: 'eq.midFreq', gKey: 'eq.midGain', lbl: 'O' },
      { id: 'hs', f: 9000, g: e.highGain, gKey: 'eq.highGain', lbl: 'P' },
    ];
  };
  wrap.update = () => {
    const t = trackOf(tid);
    if (!t) return;
    const e = t.fx.eq;
    const { W, H } = geo();
    if (!W) return;
    const dpr = devicePixelRatio || 1;
    if (cv.width !== W * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    // ızgara
    g.font = '9px ui-monospace, Menlo, monospace';
    g.textBaseline = 'top';
    for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
      const x = Math.round(fx(f, W)) + 0.5;
      g.strokeStyle = f === 100 || f === 1000 || f === 10000 ? '#2a2c32' : '#1e2025';
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
      g.fillStyle = '#4c4f57';
      g.fillText(f >= 1000 ? `${f / 1000}k` : String(f), x + 3, H - 12);
    }
    for (const db of [-12, -6, 0, 6, 12]) {
      const y = Math.round(ydb(db, H)) + 0.5;
      g.strokeStyle = db === 0 ? '#34373e' : '#1e2025';
      g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
      if (db) { g.fillStyle = '#4c4f57'; g.fillText(`${db > 0 ? "+" : ""}${db}`, 3, y + 2); }
    }
    // eğri
    const bands = [];
    if (e.lowCut >= 20) bands.push(biquad('hp', e.lowCut, 0, 0.707));
    bands.push(biquad('ls', 120, e.lowGain, 0.707), biquad('peak', e.midFreq, e.midGain, 1.17), biquad('hs', 9000, e.highGain, 0.707));
    const pts = [];
    for (let x = 0; x <= W; x += 2) {
      const f = xf(x, W);
      const db = bands.reduce((a, c) => a + magDb(c, f), 0);
      pts.push([x, Math.max(-4, Math.min(H + 4, ydb(db, H)))]);
    }
    const accent = e.on ? '#e0a458' : '#5d6069';
    g.beginPath();
    g.moveTo(0, ydb(0, H));
    pts.forEach(([x, y]) => g.lineTo(x, y));
    g.lineTo(W, ydb(0, H));
    g.closePath();
    g.fillStyle = e.on ? 'rgba(224,164,88,.12)' : 'rgba(120,120,130,.08)';
    g.fill();
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.strokeStyle = accent; g.lineWidth = 2; g.stroke(); g.lineWidth = 1;
    // noktalar
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '600 8.5px -apple-system, sans-serif';
    for (const n of nodes()) {
      const x = fx(n.f, W), y = ydb(n.g, H);
      const active = wrap.hover === n.id;
      g.beginPath(); g.arc(x, y, active ? 8 : 7, 0, Math.PI * 2);
      g.fillStyle = e.on ? (active ? '#f2c982' : '#e0a458') : '#6b6e77';
      g.fill();
      g.fillStyle = '#16120b';
      g.fillText(n.lbl, x, y + 0.5);
    }
    g.textAlign = 'left';
  };
  const hit = (ev) => {
    const r = cv.getBoundingClientRect(), { W, H } = geo();
    const mx = ev.clientX - r.left, my = ev.clientY - r.top;
    let best = null, bd = 14;
    for (const n of nodes()) {
      const d = Math.hypot(fx(n.f, W) - mx, ydb(n.g, H) - my);
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  };
  cv.addEventListener('pointermove', (ev) => {
    if (wrap.drag) return;
    const n = hit(ev);
    const id = n?.id ?? null;
    cv.style.cursor = n ? (n.fKey && n.gKey ? 'move' : n.fKey ? 'ew-resize' : 'ns-resize') : 'default';
    if (id !== wrap.hover) { wrap.hover = id; wrap.update(); }
  });
  cv.addEventListener('pointerleave', () => { if (!wrap.drag) { wrap.hover = null; wrap.update(); } });
  cv.addEventListener('pointerdown', (ev) => {
    const n = hit(ev);
    if (!n) return;
    ev.preventDefault();
    cv.setPointerCapture(ev.pointerId);
    wrap.drag = true; S.fxDragging = true;
    const { W, H } = geo();
    let nx = fx(n.f, W), ny = ydb(n.g, H), lx = ev.clientX, ly = ev.clientY;
    const move = (e2) => {
      const k = e2.shiftKey ? 0.12 : 1;
      nx += (e2.clientX - lx) * k; ny += (e2.clientY - ly) * k;
      lx = e2.clientX; ly = e2.clientY;
      if (n.fKey) { const p = P[n.fKey]; setV(tid, n.fKey, Math.max(p.min, Math.min(p.max, xf(Math.max(0, Math.min(W, nx)), W)))); }
      if (n.gKey) setV(tid, n.gKey, Math.max(-15, Math.min(15, dby(ny, H))));
    };
    const up = () => {
      cv.removeEventListener('pointermove', move);
      cv.removeEventListener('pointerup', up);
      wrap.drag = false; S.fxDragging = false;
    };
    cv.addEventListener('pointermove', move);
    cv.addEventListener('pointerup', up);
  });
  cv.addEventListener('dblclick', (ev) => {
    const n = hit(ev);
    if (!n) return;
    if (n.gKey) setV(tid, n.gKey, 0);
    if (n.fKey) setV(tid, n.fKey, P[n.fKey].def);
  });
  return wrap;
}

// --- Kompresör eğrisi + GR ---
function compGraph(tid) {
  const cv = h('canvas', { class: 'comp-canvas' });
  const grBar = h('i');
  const grNum = h('div', { class: 'gr-num' }, '0.0');
  const wrap = h('div', { class: 'comp-graph' }, cv, h('div', { class: 'gr' }, h('div', { class: 'gr-lbl' }, 'GR'), h('div', { class: 'gr-bar' }, grBar), grNum));
  wrap.update = () => {
    const c = trackOf(tid)?.fx.comp;
    if (!c) return;
    const W = cv.clientWidth, H = cv.clientHeight;
    if (!W) return;
    const dpr = devicePixelRatio || 1;
    if (cv.width !== W * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const lo = -48;
    const px = (db) => ((db - lo) / -lo) * W, py = (db) => H - ((db - lo) / -lo) * H;
    g.strokeStyle = '#1e2025';
    for (const d of [-36, -24, -12]) { g.beginPath(); g.moveTo(px(d) + 0.5, 0); g.lineTo(px(d) + 0.5, H); g.moveTo(0, py(d) + 0.5); g.lineTo(W, py(d) + 0.5); g.stroke(); }
    g.setLineDash([3, 3]); g.strokeStyle = '#34373e';
    g.beginPath(); g.moveTo(0, H); g.lineTo(W, 0); g.stroke();
    g.strokeStyle = c.on ? 'rgba(224,164,88,.45)' : '#3a3d44';
    g.beginPath(); g.moveTo(px(c.threshold) + 0.5, 0); g.lineTo(px(c.threshold) + 0.5, H); g.stroke();
    g.setLineDash([]);
    g.beginPath();
    for (let i = 0; i <= 48; i++) {
      const x = lo + i;
      const y = (x > c.threshold ? c.threshold + (x - c.threshold) / 4 : x) + c.makeup;
      i ? g.lineTo(px(x), py(Math.min(0, y))) : g.moveTo(px(x), py(Math.min(0, y)));
    }
    g.strokeStyle = c.on ? '#e0a458' : '#5d6069'; g.lineWidth = 2; g.stroke(); g.lineWidth = 1;
  };
  wrap.gr = (db) => {
    const v = Math.min(20, Math.abs(db || 0));
    grBar.style.height = `${(v / 20) * 100}%`;
    grNum.textContent = `−${v.toFixed(1)}`;
  };
  return wrap;
}

// --- Efekt pencereleri: her efekt kendi ayrı, taşınabilir panelinde ---
const FX_NAMES = { eq: 'EQUALIZER', comp: 'KOMPRESÖR', delay: 'DELAY', reverb: 'REVERB' };
const FX_MENU = [['eq', 'Equalizer (EQ)'], ['comp', 'Kompresör'], ['delay', 'Delay (yankı)'], ['reverb', 'Reverb (oda)']];
S.fxWins = new Map();

// Her efektin kendi otomatik ayarları
const FX_PRESETS = {
  eq: [
    ['Düz (etkisiz)', { lowCut: 0, lowGain: 0, midFreq: 2500, midGain: 0, highGain: 0 }],
    ['Rap vokal – net', { lowCut: 100, lowGain: -1, midFreq: 3000, midGain: 2.5, highGain: 3 }],
    ['Pop vokal – parlak', { lowCut: 90, lowGain: 0, midFreq: 4000, midGain: 2, highGain: 4 }],
    ['Sıcak vokal', { lowCut: 80, lowGain: 2, midFreq: 3000, midGain: -1, highGain: 1 }],
    ['Kalın / derin ses', { lowCut: 60, lowGain: 3.5, midFreq: 2500, midGain: 0, highGain: 0.5 }],
    ['Çamuru temizle', { lowCut: 120, lowGain: -3, midFreq: 400, midGain: -3, highGain: 1 }],
    ['Burun sesini azalt', { lowCut: 80, lowGain: 0, midFreq: 1000, midGain: -3.5, highGain: 0.5 }],
    ['Sert "s" sesini yumuşat', { lowCut: 80, lowGain: 0, midFreq: 7000, midGain: -4, highGain: -1.5 }],
    ['Arka vokal – ince', { lowCut: 200, lowGain: -3, midFreq: 2500, midGain: -2, highGain: 2 }],
    ['Telefon / radyo efekti', { lowCut: 400, lowGain: -12, midFreq: 1500, midGain: 8, highGain: -15 }],
    ['Beat – bası güçlendir', { lowCut: 0, lowGain: 3, midFreq: 400, midGain: -1.5, highGain: 1 }],
  ],
  comp: [
    ['Hafif – doğal', { threshold: -14, makeup: 2, speed: 'medium' }],
    ['Rap vokal – sıkı', { threshold: -22, makeup: 6, speed: 'fast' }],
    ['Pop vokal – dengeli', { threshold: -18, makeup: 5, speed: 'medium' }],
    ['Yavaş şarkı – yumuşak', { threshold: -16, makeup: 3, speed: 'slow' }],
    ['Ağır – agresif', { threshold: -30, makeup: 10, speed: 'fast' }],
    ['Arka vokal', { threshold: -24, makeup: 4, speed: 'medium' }],
    ['Beat – yapıştır', { threshold: -10, makeup: 1, speed: 'slow' }],
  ],
  delay: [
    ['Kısa slapback', { time: 0.09, feedback: 0, mix: 15 }],
    ['Rap – kısa eko', { time: 0.18, feedback: 15, mix: 8 }],
    ['Pop – klasik eko', { time: 0.33, feedback: 25, mix: 12 }],
    ['Uzun yankı', { time: 0.5, feedback: 40, mix: 15 }],
    ['Atmosfer – dağ yankısı', { time: 0.75, feedback: 60, mix: 20 }],
    ['Ping – çok tekrar', { time: 0.25, feedback: 70, mix: 14 }],
  ],
  reverb: [
    ['Küçük oda', { room: 'room', mix: 12 }],
    ['Stüdyo kabini', { room: 'studio', mix: 10 }],
    ['Vokal plate', { room: 'plate', mix: 18 }],
    ['Rap – kuru, az', { room: 'plate', mix: 8 }],
    ['Salon', { room: 'hall', mix: 22 }],
    ['Büyük salon', { room: 'bighall', mix: 30 }],
    ['Katedral – dev', { room: 'cathedral', mix: 40 }],
  ],
};
const FX_DEFAULTS = {
  eq: { lowCut: 80, lowGain: 0, midFreq: 2500, midGain: 0, highGain: 0 },
  comp: { threshold: -18, makeup: 4, speed: 'medium' },
  delay: { time: 0.25, feedback: 25, mix: 12 },
  reverb: { room: 'plate', mix: 18 },
};
function resetFX(tid, sec) {
  const t = trackOf(tid);
  if (!t) return;
  Object.assign(t.fx[sec], FX_DEFAULTS[sec]);
  cmd({ cmd: 'updateFX', id: tid, section: sec, values: { ...FX_DEFAULTS[sec] } });
  updateWindows();
}
function applyFXPreset(tid, sec, vals) {
  const t = trackOf(tid);
  if (!t) return;
  Object.assign(t.fx[sec], vals, { on: true });
  cmd({ cmd: 'updateFX', id: tid, section: sec, values: { ...vals, on: true } });
  updateWindows();
  updateTrackControls();
}
const matchPreset = (sec, cur) => FX_PRESETS[sec].findIndex(([, v]) => Object.entries(v).every(([k, x]) => (typeof x === 'number' ? Math.abs(cur[k] - x) < 0.01 : cur[k] === x)));
let fxZ = 100;

function fxBody(tid, sec, reg) {
  if (sec === 'eq') {
    return [reg(eqGraph(tid)), h('div', { class: 'knobs' }, ...['eq.lowCut', 'eq.lowGain', 'eq.midFreq', 'eq.midGain', 'eq.highGain'].map((k) => reg(knob(tid, k, 48))))];
  }
  if (sec === 'comp') {
    return [reg(compGraph(tid)), h('div', { class: 'knobs' }, reg(knob(tid, 'comp.threshold', 52)), reg(knob(tid, 'comp.makeup', 52))), reg(segSwitch(tid, 'comp.speed', SPEEDS))];
  }
  if (sec === 'delay') {
    return [h('div', { class: 'knobs' }, reg(knob(tid, 'delay.time', 52)), reg(knob(tid, 'delay.feedback', 52)), reg(knob(tid, 'delay.mix', 52)))];
  }
  return [reg(stepper(tid, 'reverb.room', ROOMS)), h('div', { class: 'knobs' }, reg(knob(tid, 'reverb.mix', 60)))];
}

function openFXWindow(tid, sec) {
  const key = `${tid}|${sec}`;
  const old = S.fxWins.get(key);
  if (old) { old.el.style.zIndex = ++fxZ; return; }
  closeAllFX();
  const items = [];
  const reg = (x) => (items.push(x), x);
  const name = h('span', { class: 'fxwin-track' });
  const preset = h('select', { class: 'fxwin-preset', title: 'Otomatik ayarlar' },
    h('option', { value: '' }, 'Özel ayar'),
    ...FX_PRESETS[sec].map(([l], i) => h('option', { value: i }, l)));
  preset.addEventListener('change', () => { if (preset.value !== '') applyFXPreset(tid, sec, FX_PRESETS[sec][preset.value][1]); });
  const el = h('div', { class: `fxwin w-${sec}` },
    h('div', { class: 'fxwin-head' },
      h('button', { class: 'led', title: 'Aç / kapat', onclick: () => setOn(tid, sec, !trackOf(tid).fx[sec].on) }),
      h('span', { class: 'fxwin-title' }, FX_NAMES[sec]),
      name,
      h('label', { class: 'fxwin-auto' }, h('span', {}, 'OTOMATİK'), preset),
      h('button', { class: 'fxwin-reset', title: 'Varsayılana dön', onclick: () => resetFX(tid, sec) }, '↺ Sıfırla'),
      h('button', { class: 'fxwin-x', title: 'Kapat (Esc)', onclick: () => closeFXWindow(key) }, '×')),
    h('div', { class: 'fxwin-body' }, ...fxBody(tid, sec, reg)),
    h('div', { class: 'fxwin-foot' }, 'Sürükle · ', h('b', {}, 'Shift'), ' ince ayar · çift tık sıfırla · değere tıkla yaz'));
  const n = S.fxWins.size;
  document.body.append(el);
  el.style.left = Math.max(10, (innerWidth - el.offsetWidth) / 2 + n * 26) + 'px';
  el.style.top = Math.max(60, (innerHeight - el.offsetHeight) / 2 - 40 + n * 26) + 'px';
  el.style.zIndex = ++fxZ;
  el.addEventListener('pointerdown', () => (el.style.zIndex = ++fxZ));
  // başlıktan sürükleyerek taşı
  const head = $('.fxwin-head', el);
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button,select,label')) return;
    head.setPointerCapture(e.pointerId);
    const dx = e.clientX - el.offsetLeft, dy = e.clientY - el.offsetTop;
    const move = (ev) => {
      el.style.left = Math.max(0, Math.min(innerWidth - 80, ev.clientX - dx)) + 'px';
      el.style.top = Math.max(0, Math.min(innerHeight - 40, ev.clientY - dy)) + 'px';
    };
    const up = () => { head.removeEventListener('pointermove', move); head.removeEventListener('pointerup', up); };
    head.addEventListener('pointermove', move);
    head.addEventListener('pointerup', up);
  });
  S.fxWins.set(key, { el, items, tid, sec, name, preset, comp: sec === 'comp' ? items[0] : null });
  updateWindows();
  updateTrackControls();
}

// Yeni eklenti açılınca öncekiler kendiliğinden kapansın
function closeAllFX() {
  [...S.fxWins.keys()].forEach(closeFXWindow);
  if (typeof closeMasterWindow === 'function') closeMasterWindow();
}

function closeFXWindow(key) {
  const w = S.fxWins.get(key);
  if (!w) return;
  w.el.remove();
  S.fxWins.delete(key);
  updateTrackControls();
}

function updateWindows() {
  for (const [key, w] of S.fxWins) {
    const t = trackOf(w.tid);
    if (!t?.fx) { closeFXWindow(key); continue; }
    w.el.classList.toggle('on', t.fx[w.sec].on);
    w.el.style.setProperty('--c', t.color);
    w.name.textContent = t.name;
    if (document.activeElement !== w.preset) w.preset.value = String(matchPreset(w.sec, t.fx[w.sec])).replace('-1', '');
    w.items.forEach((x) => x.update?.());
  }
}

function renderFX() { if (!S.fxDragging) updateWindows(); }

function drawGR() {
  for (const w of S.fxWins.values()) {
    if (!w.comp) continue;
    const target = Math.abs(S.gr?.[w.tid] ?? 0);
    w.shown = Math.max(target, (w.shown ?? 0) * 0.9);
    w.comp.gr(w.shown);
  }
}

const hasOpenFX = (tid) => [...S.fxWins.values()].some((w) => w.tid === tid);

// Sağ tık menüsündeki efekt satırları
function fxMenuItems(t) {
  const fx = t.fx;
  if (!fx) return [];
  const all = typeof ALL_FX !== 'undefined' ? ALL_FX : ['eq', 'comp', 'delay', 'reverb'];
  const any = all.some((s) => fx[s]?.on);
  return [
    ...FX_MENU.filter(([sec]) => fx[sec]).map(([sec, label]) => ({ label: `${fx[sec].on ? '● ' : '○ '}${label}`, cur: fx[sec].on, run: () => openFXWindow(t.id, sec) })),
    '-',
    ...PRESETS.map(([v, l]) => ({ label: `Hazır ayar: ${l}`, run: () => cmd({ cmd: 'presetFX', id: t.id, preset: v }) })),
    { label: any ? 'Tüm efektleri kapat' : 'Tüm efektleri aç', run: () => all.forEach((s) => fx[s] && setOn(t.id, s, !any)) },
  ];
}
function trackMenu(e, t) {
  e.preventDefault();
  openMenu($('#clipMenu'), e.clientX, e.clientY, fxMenuItems(t));
}

window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !S.fxWins.size) return;
  const top = [...S.fxWins.entries()].sort((a, b) => b[1].el.style.zIndex - a[1].el.style.zIndex)[0];
  closeFXWindow(top[0]);
});
window.addEventListener('resize', () => updateWindows());
