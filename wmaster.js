'use strict';
// W-Master: şarkının tamamı için ayrı mastering eklentisi.
// Solda modül zinciri, ortada seçili modül, sağda ölçerler, altta ton dengesi ve asistan sonrası hızlı ayarlar.

const WM_GENRES = [['genel', 'Genel'], ['hiphop', 'Hip-hop / Rap'], ['trap', 'Trap / Drill'], ['pop', 'Pop'], ['rnb', 'R&B'], ['edm', 'Elektronik / EDM'],
  ['rock', 'Rock'], ['akustik', 'Akustik'], ['arabesk', 'Arabesk / Türk pop']];
const WM_DEST = [['stream', 'Spotify / YouTube · −14 LUFS'], ['apple', 'Apple Music · −16 LUFS'], ['loud', 'Yüksek (rap, pop) · −9 LUFS'], ['club', 'Kulüp / DJ · −7.5 LUFS']];
const WM_DEST_LUFS = { stream: -14, youtube: -14, apple: -16, loud: -9, club: -7.5 };
const wmDestLufs = (d) => d === 'ref' ? Math.max(-20, Math.min(-6, suiteOf().refLufs ?? -14)) : WM_DEST_LUFS[d] ?? -14;
// referans yüklendiyse tür ve hedef listelerine "Referans" seçeneği eklenir
function wmFillSelects() {
  const su = suiteOf(), sig = su.ref ? `${su.ref}:${su.refLufs}` : '';
  if (WM.selSig === sig) return;
  WM.selSig = sig;
  const g = su.ref ? [['ref', `Referans: ${su.ref}`], ...WM_GENRES] : WM_GENRES;
  const d = su.ref ? [['ref', `Referans · ${su.refLufs} LUFS`], ...WM_DEST] : WM_DEST;
  WM.genre.replaceChildren(...g.map(([v, l]) => h('option', { value: v }, l)));
  WM.dest.replaceChildren(...d.map(([v, l]) => h('option', { value: v }, l)));
}
function wmPickRef() {
  const inp = h('input', { type: 'file', accept: 'audio/*,.wav,.mp3,.m4a,.aif,.aiff,.flac' });
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    WM.refWait = true; WM.doneMsg = ''; renderWM();
    await fetch(`/api/upload?kind=ref&name=${encodeURIComponent(f.name)}`, { method: 'POST', body: f });
  };
  inp.click();
}
// motorla aynı hedef eğriler (9 nokta, pembe gürültüye göre dB)
const WM_TARGETS = {
  genel: [4, 3.5, 1.5, 0.5, 0, -0.5, -1.5, -3, -6], hiphop: [6.5, 5, 2, 0.5, 0, -0.5, -1.5, -3.5, -7], trap: [7.5, 5, 1.5, 0.3, 0, -0.3, -1, -3, -6.5],
  pop: [4, 3.5, 1.5, 0.5, 0, -0.3, -1, -2.5, -5.5], rnb: [5.5, 4.5, 2, 0.5, 0, -0.5, -1.5, -3.5, -7], edm: [6, 4.5, 1, 0, 0, -0.3, -1, -2.5, -5],
  rock: [3, 3.5, 2, 1, 0, -0.3, -1, -3, -6.5], akustik: [1.5, 2.5, 2, 1, 0, -0.5, -1.5, -3.5, -7], arabesk: [2.5, 3, 2, 1, 0, 0, -1.5, -3.5, -7.5],
};
const WM_THIRDS = Array.from({ length: 31 }, (_, i) => 20 * Math.pow(2, i / 3));
const wmTarget = (g, f) => {
  const r = g === 'ref' && suiteOf().refTonal;
  if (r && r.length === 31) {
    const sm = (i) => (r[Math.max(0, i - 1)] + 2 * r[i] + r[Math.min(30, i + 1)]) / 4;
    const x = Math.max(0, Math.min(30, 3 * Math.log2(Math.max(20, f) / 20))), lo = Math.min(29, Math.floor(x)), fr = x - lo;
    return sm(lo) * (1 - fr) + sm(lo + 1) * fr;
  }
  const t = WM_TARGETS[g] || WM_TARGETS.genel, x = Math.log2(Math.max(20, f) / 60), lo = Math.floor(x), fr = x - lo;
  return lo < 0 ? t[0] : lo >= t.length - 1 ? t[t.length - 1] : t[lo] * (1 - fr) + t[lo + 1] * fr;
};

// ---------- Ayarlar (motordaki SK.def ile aynı) ----------
const WM_DEF = (() => {
  const d = {
    'bal.on': 0, 'eq.on': 1, 'match.on': 0, 'stab.on': 0, 'clar.on': 0, 'low.on': 0, 'dyn.on': 0, 'imp.on': 0, 'exc.on': 0, 'img.on': 0, 'max.on': 1, 'dith.on': 0,
    x1: 120, x2: 1000, x3: 6000, 'eq.amt': 100, 'match.amt': 100,
    'stab.amt': 30, 'stab.speed': 50, 'stab.smooth': 50, 'stab.cut': 0, 'clar.amt': 30, 'clar.tilt': 0, 'clar.lo': 300, 'clar.speed': 50,
    'low.f': 120, 'low.contrast': 0, 'low.mode': 0, 'low.gain': 0, 'dyn.mix': 100, 'dyn.rms': 1, 'exc.mix': 100, 'img.st': 0,
    'max.gain': 0, 'max.ceil': -1, 'max.char': 3, 'max.tp': 1, 'max.clip': 0, 'max.trans': 0, 'max.up': 0, 'max.link': 100,
    'dith.bits': 16, 'dith.shape': 1, 'bal.voc': 0, 'bal.bass': 0, 'bal.drum': 0,
  };
  const F = [30, 80, 250, 800, 2500, 6000, 10000, 18000], Q = [0.707, 0.707, 1, 1, 1, 1, 0.707, 0.707];
  for (let i = 1; i <= 8; i++) Object.assign(d, { [`eq.${i}.f`]: F[i - 1], [`eq.${i}.g`]: 0, [`eq.${i}.q`]: Q[i - 1], [`eq.${i}.on`]: i === 1 || i === 8 ? 0 : 1 });
  const A = [30, 20, 10, 5], R = [150, 120, 100, 80];
  for (let b = 1; b <= 4; b++) Object.assign(d, { [`dyn.${b}.th`]: -18, [`dyn.${b}.ratio`]: 2, [`dyn.${b}.atk`]: A[b - 1], [`dyn.${b}.rel`]: R[b - 1], [`dyn.${b}.gain`]: 0, [`imp.${b}.amt`]: 0, [`exc.${b}.amt`]: 0, [`exc.${b}.mode`]: 0, [`img.${b}.w`]: 0 });
  return d;
})();

const wmMs = (v) => `${v < 10 ? v.toFixed(1) : Math.round(v)} ms`;
const wmRatio = (v) => `${v.toFixed(1)}:1`;
const wmSgn = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v))}`;
const wmHz = (v) => (v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : `${Math.round(v)}`) + ' Hz';
(() => {
  const add = (k, o) => { P[`suite.${k}`] = { def: WM_DEF[k], ...o }; };
  for (let i = 1; i <= 8; i++) {
    add(`eq.${i}.f`, { label: 'FRK', min: 20, max: 20000, log: true, fmt: wmHz });
    add(`eq.${i}.g`, { label: 'KAZANÇ', min: -15, max: 15, fmt: fmtDb, bi: true });
    add(`eq.${i}.q`, { label: i === 1 || i === 8 ? 'EĞİM' : 'Q', min: 0.3, max: 8, log: true, fmt: (v) => v.toFixed(2) });
  }
  add('eq.amt', { label: 'MİKTAR', min: 0, max: 200, fmt: fmtPct });
  add('match.amt', { label: 'MİKTAR', min: 0, max: 200, fmt: fmtPct });
  add('stab.amt', { label: 'MİKTAR', min: 0, max: 100, fmt: fmtPct });
  add('stab.speed', { label: 'HIZ', min: 0, max: 100, fmt: (v) => (v < 34 ? 'hızlı' : v < 67 ? 'orta' : 'yavaş') });
  add('stab.smooth', { label: 'YUMUŞAKLIK', min: 0, max: 100, fmt: fmtPct });
  add('clar.amt', { label: 'MİKTAR', min: 0, max: 100, fmt: fmtPct });
  add('clar.tilt', { label: 'EĞİM', min: -3, max: 3, fmt: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB/okt`, bi: true });
  add('clar.lo', { label: 'BAŞLANGIÇ', min: 300, max: 8000, log: true, fmt: wmHz });
  add('clar.speed', { label: 'HIZ', min: 0, max: 100, fmt: (v) => (v < 34 ? 'hızlı' : v < 67 ? 'orta' : 'yavaş') });
  add('low.f', { label: 'BAS SINIRI', min: 40, max: 300, log: true, fmt: wmHz });
  add('low.contrast', { label: 'KONTRAST', min: -100, max: 100, fmt: wmSgn, bi: true });
  add('low.gain', { label: 'BAS SEVİYESİ', min: -12, max: 12, fmt: fmtDb, bi: true });
  for (const k of ['x1', 'x2', 'x3']) add(k, { label: k === 'x1' ? 'BAS | ALT-ORTA' : k === 'x2' ? 'ALT-ORTA | ÜST-ORTA' : 'ÜST-ORTA | TİZ', min: 40, max: 16000, log: true, fmt: wmHz });
  for (let b = 1; b <= 4; b++) {
    add(`dyn.${b}.th`, { label: 'EŞİK', min: -60, max: 0, fmt: fmtDb });
    add(`dyn.${b}.ratio`, { label: 'ORAN', min: 1, max: 10, log: true, fmt: wmRatio });
    add(`dyn.${b}.atk`, { label: 'ATAK', min: 0.5, max: 200, log: true, fmt: wmMs });
    add(`dyn.${b}.rel`, { label: 'BIRAKMA', min: 10, max: 1000, log: true, fmt: wmMs });
    add(`dyn.${b}.gain`, { label: 'KAZANÇ', min: -12, max: 12, fmt: fmtDb, bi: true });
    add(`imp.${b}.amt`, { label: 'VURUŞ', min: -100, max: 100, fmt: wmSgn, bi: true });
    add(`exc.${b}.amt`, { label: 'MİKTAR', min: 0, max: 100, fmt: fmtPct });
    add(`img.${b}.w`, { label: 'GENİŞLİK', min: -100, max: 100, fmt: (v) => (v <= -99.5 ? 'MONO' : wmSgn(v)), bi: true });
  }
  add('dyn.mix', { label: 'KARIŞIM', min: 0, max: 100, fmt: fmtPct });
  add('exc.mix', { label: 'KARIŞIM', min: 0, max: 100, fmt: fmtPct });
  add('img.st', { label: 'GENİŞLETME', min: 0, max: 100, fmt: fmtPct });
  add('max.gain', { label: 'YÜKSELTME', min: 0, max: 24, fmt: (v) => `+${v.toFixed(1)} dB` });
  add('max.ceil', { label: 'TAVAN', min: -3, max: 0, fmt: (v) => `${v.toFixed(1)} dB` });
  add('max.char', { label: 'KARAKTER', min: 0, max: 10, fmt: (v) => `${v.toFixed(1)} · ${v < 2 ? 'sert' : v < 6 ? 'dengeli' : 'yumuşak'}` });
  add('max.clip', { label: 'YUMUŞAK KIRPMA', min: 0, max: 100, fmt: fmtPct });
  add('max.trans', { label: 'VURUŞ KORUMA', min: 0, max: 100, fmt: fmtPct });
  add('max.up', { label: 'SESSİZİ YÜKSELT', min: 0, max: 12, fmt: (v) => `+${v.toFixed(1)} dB` });
  add('max.link', { label: 'STEREO BAĞ', min: 0, max: 100, fmt: fmtPct });
  add('bal.voc', { label: 'VOKAL', min: -12, max: 12, fmt: fmtDb, bi: true });
  add('bal.bass', { label: 'BAS', min: -12, max: 12, fmt: fmtDb, bi: true });
  add('bal.drum', { label: 'DAVUL / VURUŞ', min: -12, max: 12, fmt: fmtDb, bi: true });
})();

const WM_MODS = [
  ['bal', 'Denge', 'Bitmiş miksin içinde vokal, bas ve vuruşları ayrı ayrı açar/kısar'],
  ['eq', 'EQ', '8 bantlı ton ayarı: eğriyi sürükle'],
  ['match', 'Ton eşleme', 'Referans şarkıya ya da türe göre 31 bantlık eğri'],
  ['stab', 'Dengeleyici', 'Şarkı boyunca ton dengesini hedefte tutan uyarlanır EQ'],
  ['clar', 'Netlik', 'Bastırılmış frekansları açar, miksi aydınlatır'],
  ['low', 'Bas odak', 'Basın vuruşunu sıkılaştırır ya da yumuşatır'],
  ['dyn', 'Dinamik', '4 bantlı kompresör'],
  ['imp', 'Vuruş', 'Her bantta vuruşları öne çıkarır ya da yumuşatır'],
  ['exc', 'Isıtıcı', 'Bant bant analog sıcaklık ve parlaklık'],
  ['img', 'Genişlik', 'Bant bant stereo genişliği, bas ortada'],
  ['max', 'Yükseltici', 'Tavanı aşmadan sesi yükseltir'],
  ['dith', 'Dither', 'Dışa aktarırken bit derinliği düşerken oluşan pürüzü giderir'],
];
const WM_BANDS = ['BAS', 'ALT-ORTA', 'ÜST-ORTA', 'TİZ'];
const EXC_MODES = [[0, 'Sıcak'], [1, 'Bant'], [2, 'Lamba'], [3, 'Triyot'], [4, 'Retro']];

// ---------- Durum ----------
const WM = { sel: localStorage.getItem('wsx.wmSel') || 'max', spec: null, specT: 0 };
const suiteOf = () => (S.st?.project ? (S.st.project.suite ??= { on: false, p: {} }) : { on: false, p: {} });
const suiteV = (k) => suiteOf().p?.[k] ?? WM_DEF[k];
S.suiteQ = {};
function setSuiteV(key, v) {
  const k = key.startsWith('suite.') ? key.slice(6) : key;
  if (typeof v === 'boolean') v = v ? 1 : 0;
  if (typeof v === 'number') v = Math.round(v * 1000) / 1000;
  const su = suiteOf();
  su.p ??= {};
  su.p[k] = v;
  S.suiteQ[k] = v;
  const mod = k.split('.')[0];
  const owner = /^x\d$/.test(k) ? null : `${mod}.on`;
  if (owner && owner !== k && WM_DEF[owner] !== undefined && !suiteV(owner)) { su.p[owner] = 1; S.suiteQ[owner] = 1; }
  if (!su.on) { su.on = true; S.suiteOnQ = true; }
  if (!S.suiteFlush) S.suiteFlush = requestAnimationFrame(flushSuite);
  renderWM();
}
function flushSuite() {
  S.suiteFlush = 0;
  const o = { cmd: 'setSuite', values: S.suiteQ };
  if (S.suiteOnQ) o.on = true;
  cmd(o);
  S.suiteQ = {}; S.suiteOnQ = false;
}
function setSuite(o) {
  const su = suiteOf();
  if (o.values) Object.assign((su.p ??= {}), o.values);
  for (const k of ['on', 'genre', 'dest', 'match']) if (k in o) su[k] = o[k];
  if (o.reset) { su.p = {}; su.match = null; }
  if (o.clearRef) { su.ref = su.refLufs = su.refTonal = null; if (su.genre === 'ref') su.genre = 'genel'; if (su.dest === 'ref') su.dest = 'stream'; WM.sig = ''; }
  cmd({ cmd: 'setSuite', ...o });
  renderWM();
}

// ---------- Küçük parçalar ----------
const wk = (k, size = 44) => knob('suite', `suite.${k}`, size);
function wChip(k, label, title) {
  const el = h('button', { class: 'chip', title, onclick: () => setSuiteV(k, suiteV(k) ? 0 : 1) }, label);
  el.update = () => el.classList.toggle('on', !!suiteV(k));
  return el;
}
function wSeg(k, opts) {
  const el = h('div', { class: 'seg3' }, opts.map(([v, l]) => h('button', { 'data-v': v, onclick: () => setSuiteV(k, v) }, l)));
  el.update = () => $$('button', el).forEach((b) => b.classList.toggle('on', +b.dataset.v === suiteV(k)));
  return el;
}
function wSelect(k, opts) {
  const el = h('select', { class: 'fx-sel' }, ...opts.map(([v, l]) => h('option', { value: v }, l)));
  el.onchange = () => setSuiteV(k, Number(el.value));
  el.update = () => { if (document.activeElement !== el) el.value = String(suiteV(k)); };
  return el;
}
function grBarV(get) {
  const bar = h('i'), num = h('small', {}, '0.0');
  const el = h('div', { class: 'wm-grv', title: 'Kazanç azaltma' }, h('div', { class: 'wm-grv-bar' }, bar), num);
  el.update = () => {};
  el.tick = () => { const v = Math.min(12, Math.abs(get() || 0)); el.shown = Math.max(v, (el.shown || 0) * 0.86); bar.style.height = `${(el.shown / 12) * 100}%`; num.textContent = `−${el.shown.toFixed(1)}`; };
  return el;
}

// ---------- EQ eğrisi (sürüklenebilir noktalar) ----------
function rbj(type, f, g, q, fs = 48000) {
  const A = Math.pow(10, g / 40), w = (2 * Math.PI * Math.min(f, fs * 0.45)) / fs, c = Math.cos(w), sn = Math.sin(w), al = sn / (2 * q);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else if (type === 'pk') { b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A; }
  else {
    const s = 2 * Math.sqrt(A) * al;
    if (type === 'ls') { b0 = A * ((A + 1) - (A - 1) * c + s); b1 = 2 * A * ((A - 1) - (A + 1) * c); b2 = A * ((A + 1) - (A - 1) * c - s); a0 = (A + 1) + (A - 1) * c + s; a1 = -2 * ((A - 1) + (A + 1) * c); a2 = (A + 1) + (A - 1) * c - s; }
    else { b0 = A * ((A + 1) + (A - 1) * c + s); b1 = -2 * A * ((A - 1) + (A + 1) * c); b2 = A * ((A + 1) + (A - 1) * c - s); a0 = (A + 1) - (A - 1) * c + s; a1 = 2 * ((A - 1) - (A + 1) * c); a2 = (A + 1) - (A - 1) * c - s; }
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}
const WM_EQT = ['hp', 'ls', 'pk', 'pk', 'pk', 'pk', 'hs', 'lp'];
const WM_EQC = ['#7aa2ff', '#e0a458', '#f08a5d', '#c6d86b', '#6bd0b0', '#8fb6ff', '#c99bff', '#ff8fb1'];
function wmEqBands() {
  const amt = suiteV('eq.amt') / 100;
  return WM_EQT.map((t, i) => (suiteV(`eq.${i + 1}.on`) ? rbj(t, suiteV(`eq.${i + 1}.f`), suiteV(`eq.${i + 1}.g`) * amt, suiteV(`eq.${i + 1}.q`)) : null)).filter(Boolean);
}
function wmCanvas(cls, draw) {
  const cv = h('canvas', { class: cls });
  cv.update = () => {
    const W = cv.clientWidth, H = cv.clientHeight;
    if (!W) return;
    const dpr = devicePixelRatio || 1;
    if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    draw(g, W, H);
  };
  return cv;
}
const fX = (f, W) => (Math.log(f / 20) / Math.log(1000)) * W;
const xF = (x, W) => 20 * Math.pow(1000, x / W);
function gridF(g, W, H) {
  g.strokeStyle = '#1d1f24'; g.fillStyle = '#4a4d55'; g.font = '9px -apple-system, sans-serif';
  for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
    const x = fX(f, W) + 0.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
    g.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, x + 3, H - 4);
  }
}
function eqCurve() {
  const R = 16;
  const yDb = (db, H) => H / 2 - (db / R) * (H / 2 - 10);
  const dbY = (y, H) => ((H / 2 - y) / (H / 2 - 10)) * R;
  const cv = wmCanvas('wm-eqcv', (g, W, H) => {
    gridF(g, W, H);
    for (const d of [-12, -6, 6, 12]) { g.strokeStyle = '#191b1f'; g.beginPath(); g.moveTo(0, yDb(d, H) + 0.5); g.lineTo(W, yDb(d, H) + 0.5); g.stroke(); }
    g.strokeStyle = '#33363d'; g.beginPath(); g.moveTo(0, yDb(0, H) + 0.5); g.lineTo(W, yDb(0, H) + 0.5); g.stroke();
    const bands = wmEqBands(), on = !!suiteV('eq.on');
    g.beginPath();
    for (let x = 0; x <= W; x += 2) { const db = bands.reduce((a, c) => a + magDb(c, xF(x, W)), 0); x ? g.lineTo(x, yDb(db, H)) : g.moveTo(x, yDb(db, H)); }
    g.lineTo(W, yDb(0, H)); g.lineTo(0, yDb(0, H)); g.closePath();
    g.fillStyle = on ? 'rgba(224,164,88,.10)' : 'rgba(120,120,120,.06)'; g.fill();
    g.beginPath();
    for (let x = 0; x <= W; x += 2) { const db = bands.reduce((a, c) => a + magDb(c, xF(x, W)), 0); x ? g.lineTo(x, yDb(db, H)) : g.moveTo(x, yDb(db, H)); }
    g.strokeStyle = on ? '#e0a458' : '#5d6069'; g.lineWidth = 2; g.stroke(); g.lineWidth = 1;
    for (let i = 0; i < 8; i++) {
      const bOn = suiteV(`eq.${i + 1}.on`), x = fX(suiteV(`eq.${i + 1}.f`), W);
      const y = i === 0 || i === 7 ? yDb(0, H) : yDb(suiteV(`eq.${i + 1}.g`) * suiteV('eq.amt') / 100, H);
      g.beginPath(); g.arc(x, y, i === WM.eqBand ? 7 : 5.5, 0, Math.PI * 2);
      g.fillStyle = bOn ? WM_EQC[i] : '#2a2c31'; g.fill();
      g.strokeStyle = '#0c0d0f'; g.lineWidth = 1.5; g.stroke(); g.lineWidth = 1;
      g.fillStyle = bOn ? '#111' : '#777'; g.font = 'bold 8px -apple-system, sans-serif'; g.textAlign = 'center'; g.fillText(String(i + 1), x, y + 3); g.textAlign = 'left';
    }
  });
  cv.addEventListener('pointerdown', (e) => {
    const r = cv.getBoundingClientRect(), W = r.width, H = r.height;
    let best = -1, bd = 1e9;
    for (let i = 0; i < 8; i++) {
      const x = fX(suiteV(`eq.${i + 1}.f`), W), y = i === 0 || i === 7 ? yDb(0, H) : yDb(suiteV(`eq.${i + 1}.g`) * suiteV('eq.amt') / 100, H);
      const d = Math.hypot(x - (e.clientX - r.left), y - (e.clientY - r.top));
      if (d < bd) { bd = d; best = i; }
    }
    if (best < 0 || bd > 28) return;
    WM.eqBand = best; renderWM();
    const k = best + 1;
    if (!suiteV(`eq.${k}.on`)) setSuiteV(`eq.${k}.on`, 1);
    if (e.detail === 2) { setSuiteV(`eq.${k}.g`, 0); return; }
    cv.setPointerCapture(e.pointerId); S.fxDragging = true;
    const move = (ev) => {
      const x = ev.clientX - r.left, y = ev.clientY - r.top;
      setSuiteV(`eq.${k}.f`, Math.round(Math.max(20, Math.min(20000, xF(Math.max(0, Math.min(W, x)), W)))));
      if (k !== 1 && k !== 8) setSuiteV(`eq.${k}.g`, Math.round(Math.max(-15, Math.min(15, dbY(y, H) / (suiteV('eq.amt') / 100 || 1))) * 10) / 10);
    };
    const up = () => { S.fxDragging = false; cv.removeEventListener('pointermove', move); cv.removeEventListener('pointerup', up); renderWM(); };
    cv.addEventListener('pointermove', move); cv.addEventListener('pointerup', up);
  });
  cv.addEventListener('wheel', (e) => {
    if (WM.eqBand == null) return;
    e.preventDefault();
    const k = `eq.${WM.eqBand + 1}.q`, v = suiteV(k);
    setSuiteV(k, Math.max(0.3, Math.min(8, v * (e.deltaY < 0 ? 1.08 : 1 / 1.08))));
  }, { passive: false });
  cv.title = 'Noktayı sürükle: frekans/kazanç · tekerlek: genişlik (Q) · çift tık: sıfırla';
  return cv;
}

// ---------- Modül panelleri ----------
function bandCols(mod, rows, extra) {
  return h('div', { class: 'wm-bands' }, ...WM_BANDS.map((n, b) => h('div', { class: 'wm-band' },
    h('div', { class: 'wm-band-name' }, n, h('small', {}, b === 0 ? `< ${wmHz(suiteV('x1'))}` : b === 3 ? `> ${wmHz(suiteV('x3'))}` : '')),
    ...rows.map((k) => wk(`${mod}.${b + 1}.${k}`, 40)), ...(extra ? extra(b) : []))));
}
function crossRow() {
  return h('div', { class: 'wm-cross' }, h('span', { class: 'wm-lbl' }, 'BANT SINIRLARI (Dinamik, Vuruş, Isıtıcı, Genişlik ortak)'), wk('x1', 36), wk('x2', 36), wk('x3', 36));
}
function wmPanel(mod) {
  const reg = (x) => (WM.items.push(x), x);
  switch (mod) {
    case 'bal': return [h('div', { class: 'knobs wm-row' }, reg(wk('bal.voc', 58)), reg(wk('bal.bass', 58)), reg(wk('bal.drum', 58))),
      h('p', { class: 'wm-note' }, 'Ayrı kanallara ihtiyaç duymadan tahmini ayırma yapar: vokal = ortadaki konuşma bandı, bas = 120 Hz altı, davul = vuruşlar. Hafif kullan (±3 dB).')];
    case 'eq': {
      const cv = reg(eqCurve());
      const tabs = h('div', { class: 'wm-eqtabs' });
      tabs.update = () => {
        if (tabs.sig === WM.eqBand + ':' + [1, 2, 3, 4, 5, 6, 7, 8].map((i) => suiteV(`eq.${i}.on`)).join('')) return;
        tabs.sig = WM.eqBand + ':' + [1, 2, 3, 4, 5, 6, 7, 8].map((i) => suiteV(`eq.${i}.on`)).join('');
        tabs.replaceChildren(...WM_EQT.map((t, i) => h('button', { class: `wm-eqtab${WM.eqBand === i ? ' sel' : ''}${suiteV(`eq.${i + 1}.on`) ? ' on' : ''}`, style: { '--c': WM_EQC[i] },
          title: 'Tıkla: seç · çift tık: aç/kapat', onclick: () => { WM.eqBand = i; WM.sig = ''; renderWM(); }, ondblclick: () => setSuiteV(`eq.${i + 1}.on`, suiteV(`eq.${i + 1}.on`) ? 0 : 1) },
          h('b', {}, String(i + 1)), ['Alçak kes', 'Bas raf', 'Çan', 'Çan', 'Çan', 'Çan', 'Tiz raf', 'Yüksek kes'][i])));
      };
      reg(tabs);
      const b = (WM.eqBand ?? 2) + 1;
      const bandOn = reg(wChip(`eq.${b}.on`, `BANT ${b} AÇIK`, 'Bu bandı aç / kapat'));
      return [cv, tabs, h('div', { class: 'knobs wm-row' }, bandOn, reg(wk(`eq.${b}.f`, 48)), ...(b !== 1 && b !== 8 ? [reg(wk(`eq.${b}.g`, 48))] : []), reg(wk(`eq.${b}.q`, 48)), h('span', { class: 'wm-sp' }), reg(wk('eq.amt', 48)))];
    }
    case 'match': {
      const cv = reg(wmCanvas('wm-eqcv', (g, W, H) => {
        gridF(g, W, H);
        const m = suiteOf().match || [], amt = suiteV('match.amt') / 100, y = (d) => H / 2 - (d / 8) * (H / 2 - 10);
        g.strokeStyle = '#33363d'; g.beginPath(); g.moveTo(0, y(0) + 0.5); g.lineTo(W, y(0) + 0.5); g.stroke();
        if (!m.length) { g.fillStyle = '#6f727b'; g.font = '12px -apple-system, sans-serif'; g.fillText('Henüz eğri yok: referans şarkı yükle ya da yukarıdan ✦ Asistan\'ı çalıştır.', 16, 24); return; }
        const bw = W / 31;
        m.forEach((d, i) => { const x = fX(WM_THIRDS[i], W); const v = d * amt; g.fillStyle = v >= 0 ? 'rgba(224,164,88,.55)' : 'rgba(110,160,255,.5)'; g.fillRect(x - bw * 0.35, Math.min(y(0), y(v)), bw * 0.7, Math.abs(y(v) - y(0))); });
      }));
      const su = suiteOf();
      const ref = su.ref
        ? h('div', { class: 'wm-ref on' }, h('span', { class: 'wm-lbl' }, 'REFERANS'), h('b', {}, su.ref), h('small', {}, `${su.refLufs} LUFS`),
          h('button', { class: 'fxwin-reset', title: 'Başka bir referans seç', onclick: wmPickRef }, 'Değiştir'),
          h('button', { class: 'fxwin-reset', title: 'Referansı kaldır', onclick: () => setSuite({ clearRef: true }) }, '×'))
        : h('div', { class: 'wm-ref' }, h('button', { class: 'wm-refbtn', onclick: wmPickRef }, '+ Referans şarkı yükle'),
          h('small', {}, 'Sesini beğendiğin bir şarkıyı seç; ton dengesi ve ses yüksekliği ona göre eşlenir.'));
      return [ref, cv, h('div', { class: 'knobs wm-row' }, reg(wk('match.amt', 52)), h('button', { class: 'fxwin-reset', onclick: () => setSuite({ match: Array(31).fill(0) }) }, 'Eğriyi düzle'),
        ...(su.ref ? [h('span', { class: 'wm-sp' }), h('button', { class: 'wm-assist', title: 'Şarkıyı dinler, referansın ton dengesine ve ses yüksekliğine göre bütün modülleri ayarlar', disabled: !!S.st?.analyzing,
          onclick: () => { cmd({ cmd: 'suiteAssist', genre: 'ref', dest: 'ref' }); WM.stage = 'Şarkı dinleniyor…'; WM.doneMsg = ''; renderWM(); } }, '✦ Referansa eşle')] : []))];
    }
    case 'stab': return [h('div', { class: 'knobs wm-row' }, reg(wk('stab.amt', 58)), reg(wk('stab.speed', 46)), reg(wk('stab.smooth', 46)), reg(wChip('stab.cut', 'SADECE KES', 'Sadece fazla olan frekansları kısar, hiç yükseltmez'))),
      h('p', { class: 'wm-note' }, 'Hedef eğri yukarıdaki TÜR seçiminden gelir. Şarkı çalarken ton dengesini sürekli bu hedefe doğru yumuşakça çeker.')];
    case 'clar': return [h('div', { class: 'knobs wm-row' }, reg(wk('clar.amt', 58)), reg(wk('clar.tilt', 46)), reg(wk('clar.lo', 46)), reg(wk('clar.speed', 46))),
      h('p', { class: 'wm-note' }, 'Başlangıç frekansının üstünde, diğerlerinin altında kalan bölgeleri en çok 6 dB açar. Eğim + ise parlak, − ise koyu sonuç.')];
    case 'low': return [h('div', { class: 'knobs wm-row' }, reg(wk('low.contrast', 58)), reg(wk('low.f', 46)), reg(wk('low.gain', 46)), reg(wSeg('low.mode', [[0, 'VURUCU'], [1, 'YUMUŞAK']]))),
      h('p', { class: 'wm-note' }, 'Kontrast +: kick ve 808 daha vurucu, net. Kontrast −: bas daha düz ve dolgun.')];
    case 'dyn': {
      const grs = [0, 1, 2, 3].map((b) => reg(grBarV(() => S.suiteM?.dyn?.[b])));
      return [crossRow(), regAll(bandCols('dyn', ['th', 'ratio', 'atk', 'rel', 'gain'], (b) => [grs[b]])),
        h('div', { class: 'knobs wm-row' }, reg(wk('dyn.mix', 44)), reg(wSeg('dyn.rms', [[1, 'RMS'], [0, 'TEPE']])))];
    }
    case 'imp': return [crossRow(), regAll(bandCols('imp', ['amt'])), h('p', { class: 'wm-note' }, '+: vuruşlar öne çıkar (daha canlı) · −: vuruşlar yumuşar (daha sıkı, daha yüksek ses).')];
    case 'exc': return [crossRow(), regAll(bandCols('exc', ['amt'], (b) => [reg(wSelect(`exc.${b + 1}.mode`, EXC_MODES))])), h('div', { class: 'knobs wm-row' }, reg(wk('exc.mix', 44)))];
    case 'img': {
      const corr = h('div', { class: 'wm-corr' }, h('span', { class: 'wm-lbl' }, 'FAZ UYUMU'), h('div', { class: 'wm-corr-bar' }, h('i')), h('small', {}, '−1 · 0 · +1'));
      corr.tick = () => { const c = S.suiteM?.corr ?? 1; corr.querySelector('i').style.left = `${((c + 1) / 2) * 100}%`; corr.classList.toggle('bad', c < 0); };
      reg(corr);
      return [crossRow(), regAll(bandCols('img', ['w'])), h('div', { class: 'knobs wm-row' }, reg(wk('img.st', 48)), corr)];
    }
    case 'max': {
      const gr = reg(grBarV(() => S.suiteM?.lim));
      return [h('div', { class: 'wm-max' },
        h('div', { class: 'wm-max-main' }, reg(wk('max.gain', 92)), gr),
        h('div', { class: 'wm-max-side' },
          h('div', { class: 'knobs wm-row' }, reg(wk('max.ceil', 46)), reg(wk('max.char', 46)), reg(wk('max.link', 40))),
          h('div', { class: 'knobs wm-row' }, reg(wk('max.clip', 44)), reg(wk('max.trans', 44)), reg(wk('max.up', 44))),
          h('div', { class: 'wm-row' }, reg(wChip('max.tp', 'GERÇEK TEPE', 'Örnekler arasındaki tepeleri de yakalar (yayın platformları için açık tut)')))))];
    }
    case 'dith': return [h('div', { class: 'wm-row' }, h('span', { class: 'wm-lbl' }, 'BİT DERİNLİĞİ'), reg(wSeg('dith.bits', [[24, '24'], [20, '20'], [16, '16']])), reg(wChip('dith.shape', 'GÜRÜLTÜ ŞEKİLLENDİRME', 'Pürüzü kulağın az duyduğu tizlere iter'))),
      h('p', { class: 'wm-note' }, 'Yalnızca 16 bit WAV/CD için aç. 24 bit ya da MP3 dışa aktarırken gerek yok. Zincirin en sonunda çalışır.')];
  }
  return [];
}
function regAll(el) { WM.bandEls.push(el); return el; }

// ---------- Ton dengesi ----------
function tonalView() {
  return wmCanvas('wm-tonal', (g, W, H) => {
    const su = suiteOf(), gen = su.genre || 'genel';
    const y = (d) => H / 2 - (d / 12) * (H / 2 - 8);
    gridF(g, W, H);
    // hedef bant (±2.5 dB)
    g.beginPath();
    for (let x = 0; x <= W; x += 3) { const v = wmTarget(gen, xF(x, W)) + 2.5; x ? g.lineTo(x, y(v)) : g.moveTo(x, y(v)); }
    for (let x = W; x >= 0; x -= 3) g.lineTo(x, y(wmTarget(gen, xF(x, W)) - 2.5));
    g.closePath(); g.fillStyle = 'rgba(107,208,176,.10)'; g.fill();
    g.strokeStyle = 'rgba(107,208,176,.35)'; g.setLineDash([3, 4]); g.beginPath();
    for (let x = 0; x <= W; x += 3) { const v = wmTarget(gen, xF(x, W)); x ? g.lineTo(x, y(v)) : g.moveTo(x, y(v)); }
    g.stroke(); g.setLineDash([]);
    // asistanın ölçtüğü (önce)
    const before = WM.tonalBefore;
    if (before) {
      g.strokeStyle = 'rgba(160,163,170,.45)'; g.beginPath();
      before.forEach((v, i) => { const x = fX(WM_THIRDS[i], W); i ? g.lineTo(x, y(v)) : g.moveTo(x, y(v)); }); g.stroke();
    }
    // canlı çıkış
    const sp = WM.spec;
    if (sp && performance.now() - WM.specT < 1500) {
      const ref = sp.slice(10, 24).reduce((a, b) => a + b, 0) / 14;
      const bw = W / 33;
      sp.forEach((v, i) => {
        const d = v - ref, x = fX(WM_THIRDS[i], W), t = wmTarget(gen, WM_THIRDS[i]);
        const off = Math.abs(d - t) > 2.5;
        g.fillStyle = off ? (d > t ? 'rgba(240,138,93,.8)' : 'rgba(122,162,255,.8)') : 'rgba(224,164,88,.85)';
        g.fillRect(x - bw * 0.35, y(d) - 2, bw * 0.7, 4);
      });
    } else {
      g.fillStyle = '#5d6069'; g.font = '11px -apple-system, sans-serif';
      g.fillText('Çal: çıkışın ton dengesi burada türün hedefiyle (yeşil bant) karşılaştırılır', 12, 16);
    }
  });
}

// ---------- Pencere ----------
function openWMaster() {
  if (WM.el) { WM.el.style.zIndex = ++fxZ; return; }
  const genre = h('select', { class: 'fxwin-preset wm-genre', title: 'Müzik türü: asistan ve dengeleyici bu hedefe göre çalışır' }, ...WM_GENRES.map(([v, l]) => h('option', { value: v }, l)));
  genre.onchange = () => setSuite({ genre: genre.value });
  const dest = h('select', { class: 'fxwin-preset wm-dest', title: 'Şarkı nerede yayınlanacak: hedef ses yüksekliği ve tavan' }, ...WM_DEST.map(([v, l]) => h('option', { value: v }, l)));
  dest.onchange = () => setSuite({ dest: dest.value });
  const assist = h('button', { class: 'wm-assist', title: 'Şarkıyı baştan sona dinler; seçilen tür ve hedefe göre bütün modülleri ayarlar', onclick: () => { cmd({ cmd: 'suiteAssist', genre: genre.value, dest: dest.value }); WM.stage = 'Şarkı dinleniyor…'; WM.doneMsg = ''; renderWM(); } }, '✦ Asistan');
  const power = h('button', { class: 'wm-power', title: 'W-Master açık / kapalı (karşılaştır)', onclick: () => setSuite({ on: !suiteOf().on }) }, h('i'), h('span', {}, 'AÇIK'));
  const chain = h('div', { class: 'wm-chain' });
  const panel = h('div', { class: 'wm-panel' });
  const meters = h('div', { class: 'wm-meters' });
  const tonal = tonalView();
  const macros = h('div', { class: 'wm-macros' });
  const status = h('span', { class: 'wm-status' });
  const el = h('div', { class: 'fxwin w-wmaster' },
    h('div', { class: 'fxwin-head' },
      power,
      h('span', { class: 'fxwin-title wm-title' }, 'W', h('b', {}, '·'), 'MASTER'),
      h('label', { class: 'fxwin-auto' }, h('span', {}, 'TÜR'), genre),
      h('label', { class: 'fxwin-auto wm-dl' }, h('span', {}, 'HEDEF'), dest),
      assist, status,
      h('button', { class: 'fxwin-reset', title: 'Bütün modülleri varsayılana döndür', onclick: async () => { if (await askConfirm('W-Master sıfırlansın mı?', 'Bütün modül ayarları varsayılana döner. ⌘Z ile geri alabilirsin.', { ok: 'Sıfırla' })) setSuite({ reset: true, undo: true }); } }, '↺'),
      h('button', { class: 'fxwin-x', title: 'Kapat (Esc)', onclick: closeWMaster }, '×')),
    h('div', { class: 'wm-body' }, chain, h('div', { class: 'wm-mid' }, panel, h('div', { class: 'wm-bottom' }, h('div', { class: 'wm-tonal-wrap' }, h('div', { class: 'wm-lbl' }, 'TON DENGESİ  ·  turuncu: çıkış  ·  yeşil: hedef (tür ya da referans)  ·  gri: asistandan önce'), tonal), macros)), meters));
  document.body.append(el);
  el.style.left = Math.max(10, (innerWidth - el.offsetWidth) / 2) + 'px';
  el.style.top = Math.max(50, (innerHeight - el.offsetHeight) / 2 - 20) + 'px';
  el.style.zIndex = ++fxZ;
  el.addEventListener('pointerdown', () => (el.style.zIndex = ++fxZ));
  const head = $('.fxwin-head', el);
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button,select,label')) return;
    head.setPointerCapture(e.pointerId);
    const dx = e.clientX - el.offsetLeft, dy = e.clientY - el.offsetTop;
    const move = (ev) => { el.style.left = Math.max(0, Math.min(innerWidth - 80, ev.clientX - dx)) + 'px'; el.style.top = Math.max(0, Math.min(innerHeight - 40, ev.clientY - dy)) + 'px'; };
    const up = () => { head.removeEventListener('pointermove', move); head.removeEventListener('pointerup', up); };
    head.addEventListener('pointermove', move); head.addEventListener('pointerup', up);
  });
  // ölçerler
  const lu = { s: h('b', {}, '—'), i: h('span', {}, '—'), pk: h('span', {}, '—'), bar: h('i'), mark: h('em'), note: h('div', { class: 'wm-mnote' }) };
  meters.append(
    h('div', { class: 'wm-lbl' }, 'SES YÜKSEKLİĞİ'),
    h('div', { class: 'wm-big' }, lu.s, h('small', {}, 'LUFS')),
    h('div', { class: 'wm-lbar' }, lu.bar, lu.mark),
    lu.note,
    h('div', { class: 'wm-mrow' }, h('small', {}, 'Bütün şarkı'), lu.i),
    h('div', { class: 'wm-mrow' }, h('small', {}, 'Tepe'), lu.pk));
  const limGr = grBarV(() => S.suiteM?.lim);
  meters.append(h('div', { class: 'wm-lbl', style: { marginTop: '10px' } }, 'YÜKSELTİCİ'), limGr);
  Object.assign(WM, { el, chain, panel, tonal, macros, genre, dest, assist, power, status, lu, limGr, sig: '' });
  renderWM();
}
function closeWMaster() { WM.el?.remove(); WM.el = null; }

function renderWM() {
  if (!WM.el || !S.st) return;
  const su = suiteOf();
  WM.el.classList.toggle('on', !!su.on);
  WM.power.classList.toggle('on', !!su.on);
  WM.power.querySelector('span').textContent = su.on ? 'AÇIK' : 'KAPALI';
  wmFillSelects();
  if (document.activeElement !== WM.genre) WM.genre.value = su.genre || 'genel';
  if (document.activeElement !== WM.dest) WM.dest.value = su.dest || 'stream';
  const busy = !!S.st.analyzing;
  WM.assist.disabled = busy;
  WM.assist.textContent = busy ? 'Dinleniyor…' : '✦ Asistan';
  WM.status.textContent = busy ? (WM.stage || 'Şarkı dinleniyor…') : WM.refWait ? 'Referans dinleniyor…' : (WM.doneMsg || '');
  // zincir
  const csig = WM_MODS.map(([m]) => suiteV(`${m}.on`)).join('') + WM.sel;
  if (WM.chain.sig !== csig) {
    WM.chain.sig = csig;
    WM.chain.replaceChildren(h('div', { class: 'wm-lbl' }, 'ZİNCİR'), ...WM_MODS.map(([m, name, desc], i) => h('div', { class: `wm-mod${suiteV(`${m}.on`) ? ' on' : ''}${WM.sel === m ? ' sel' : ''}`, title: desc, onclick: () => { WM.sel = m; localStorage.setItem('wsx.wmSel', m); WM.sig = ''; renderWM(); } },
      h('button', { class: 'led', title: 'Aç / kapat', onclick: (e) => { e.stopPropagation(); setSuiteV(`${m}.on`, suiteV(`${m}.on`) ? 0 : 1); } }),
      h('span', { class: 'wm-mod-n' }, String(i + 1).padStart(2, '0')), h('span', {}, name))));
  }
  // panel
  const psig = WM.sel + (WM.sel === 'eq' ? WM.eqBand : '') + (WM.sel === 'match' ? (su.ref || '') + busy : '');
  if (WM.sig !== psig) {
    WM.sig = psig;
    WM.items = []; WM.bandEls = [];
    const [, name, desc] = WM_MODS.find(([m]) => m === WM.sel);
    const led = h('button', { class: 'led', onclick: () => setSuiteV(`${WM.sel}.on`, suiteV(`${WM.sel}.on`) ? 0 : 1) });
    led.update = () => WM.panel.classList.toggle('on', !!suiteV(`${WM.sel}.on`));
    WM.items.push(led);
    const body = wmPanel(WM.sel);
    WM.panel.replaceChildren(h('div', { class: 'wm-panel-head' }, led, h('b', {}, name.toUpperCase()), h('span', {}, desc),
      h('button', { class: 'm-reset', title: 'Bu modülü varsayılana döndür', onclick: () => resetMod(WM.sel) }, '↺')), h('div', { class: 'wm-panel-body' }, ...body));
    // bant sütunlarındaki knob'lar update listesine
    WM.panel.querySelectorAll('.knob').forEach((k) => { if (!WM.items.includes(k) && k.update) WM.items.push(k); });
  }
  // makrolar
  const msig = !!su.genre + ':' + (su.match ? 1 : 0);
  if (WM.macros.sig !== msig) {
    WM.macros.sig = msig;
    WM.macroItems = [wk('match.amt', 40), wk('max.gain', 40), wk('dyn.mix', 40), wk('img.st', 40), wk('clar.amt', 40), wk('stab.amt', 40)];
    const names = ['EQ', 'YÜKSEKLİK', 'DİNAMİK', 'GENİŞLİK', 'NETLİK', 'DENGE'];
    WM.macroItems.forEach((k, i) => { k.querySelector('.k-lbl').textContent = names[i]; });
    WM.macros.replaceChildren(h('div', { class: 'wm-lbl' }, 'HIZLI AYAR'), h('div', { class: 'wm-mac' }, ...WM.macroItems));
  }
  if (!S.fxDragging) { WM.items.forEach((x) => x.update?.()); WM.macroItems?.forEach((x) => x.update?.()); }
  WM.panel.querySelectorAll('.wm-band-name small').forEach((s, b) => { s.textContent = b === 0 ? `< ${wmHz(suiteV('x1'))}` : b === 3 ? `> ${wmHz(suiteV('x3'))}` : `${wmHz(suiteV(b === 1 ? 'x1' : 'x2'))}–${wmHz(suiteV(b === 1 ? 'x2' : 'x3'))}`; });
  WM.tonal.update();
}
function resetMod(m) {
  const vals = {};
  for (const [k, v] of Object.entries(WM_DEF)) if (k.startsWith(m + '.') && k !== `${m}.on`) vals[k] = v;
  setSuite({ values: vals });
}

// ---------- Ölçer güncellemesi ----------
const _onTickWM = onTick;
onTick = function (m) {
  _onTickWM(m);
  S.suiteM = m.suite || {};
  if (m.suite?.spec?.length) {
    const s = m.suite.spec;
    WM.spec = WM.spec ? WM.spec.map((v, i) => (s[i] > v ? v + (s[i] - v) * 0.5 : v + (s[i] - v) * 0.15)) : s.slice();
    WM.specT = performance.now();
  }
};
setInterval(() => {
  if (!WM.el) return;
  const L = S.loud || [], playing = S.base.playing, tgt = wmDestLufs(suiteOf().dest || 'stream');
  const pos = (v) => Math.max(0, Math.min(100, ((v + 30) / 30) * 100));
  WM.lu.s.textContent = playing && L[1] > -70 ? L[1].toFixed(1) : '—';
  WM.lu.i.textContent = L[2] > -70 ? `${L[2].toFixed(1)} LUFS` : '—';
  WM.lu.pk.textContent = L[3] > -70 ? `${L[3].toFixed(1)} dB` : '—';
  WM.lu.bar.style.width = playing && L[1] > -70 ? pos(L[1]) + '%' : '0%';
  WM.lu.mark.style.left = pos(tgt) + '%';
  const near = playing && L[1] > -70 ? L[1] - tgt : null;
  WM.lu.note.textContent = near == null ? `Hedef ${tgt} LUFS` : Math.abs(near) < 1.5 ? 'Hedefte' : near < 0 ? `Hedefin ${(-near).toFixed(1)} dB altında` : `Hedefin ${near.toFixed(1)} dB üstünde`;
  WM.limGr.tick();
  WM.items?.forEach((x) => x.tick?.());
  WM.tonal.update();
}, 80);

// ---------- Asistan olayları ----------
S.on.suiteAssist = (m) => { WM.stage = m.stage === 'ayarlanıyor' ? 'Ayarlanıyor, ses yüksekliği oturtuluyor…' : m.stage === 'referans' ? 'Referans dinleniyor…' : 'Şarkı dinleniyor…'; renderWM(); };
S.on.suiteRefDone = (m) => {
  WM.refWait = false; WM.doneMsg = `Referans: ${m.lufs} LUFS`;
  toast(`Referans hazır: ${m.name} (${m.lufs} LUFS). Şimdi "✦ Referansa eşle" ile şarkını ona göre ayarla.`);
  openWMaster(); WM.sel = 'match'; WM.sig = ''; WM.selSig = null; renderWM();
};
S.on.suiteAssistDone = (m) => {
  WM.tonalBefore = m.tonal;
  WM.doneMsg = `${m.before} → ${m.after} LUFS`;
  toast(`W-Master asistanı hazır: ${m.before} → ${m.after} LUFS (hedef ${m.target}).${m.maxed ? ' Kaynak çok sessiz, yükseltici sınırda.' : ''} Alttaki hızlı ayarlarla ince ayar yapabilirsin.`);
  openWMaster();
  WM.sig = ''; WM.macros && (WM.macros.sig = ''); WM.chain && (WM.chain.sig = '');
  renderWM();
};
const _renderWM0 = render;
render = function () { _renderWM0(); renderWM(); $('#btnWMaster')?.classList.toggle('on', !!S.st?.project?.suite?.on); };

addActions('song.autoMaster', [
  { id: 'song.wmaster', menu: 'Şarkı', label: 'W-Master (mastering eklentisi)…', keys: ['F7'], run: () => openWMaster() },
]);
window.addEventListener('DOMContentLoaded', () => { const b = $('#btnWMaster'); if (b) b.onclick = openWMaster; rebuildKeyMap(); });
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && WM.el && !S.fxWins.size && !document.querySelector('.dlg')) closeWMaster(); });
