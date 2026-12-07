'use strict';
// Master: Ozone tarzı ayrı modüller (EQ, kompresör, maximizer) + otomatik master + ses yüksekliği ölçer.

const MASTER_DEF = { eqOn: false, low: 0, midFreq: 300, mid: 0, high: 0, compOn: false, glue: 30, speed: 'medium', limOn: false, loud: 4, ceiling: -1, target: -14, gain: 0 };
const MOD_OF = { low: 'eqOn', midFreq: 'eqOn', mid: 'eqOn', high: 'eqOn', glue: 'compOn', speed: 'compOn', loud: 'limOn', ceiling: 'limOn', gain: 'limOn' };
const TARGETS = [[-14, 'Spotify / YouTube  −14'], [-16, 'Apple Music  −16'], [-11, 'Pop, güçlü  −11'], [-9, 'Rap / kulüp  −9'], [-8, 'Çok yüksek  −8']];

Object.assign(P, {
  'master.low': { label: 'BAS', min: -6, max: 6, def: 0, fmt: fmtDb, bi: true },
  'master.midFreq': { label: 'ORTA FRK', min: 100, max: 5000, log: true, def: 300, fmt: fmtHz },
  'master.mid': { label: 'ORTA', min: -6, max: 6, def: 0, fmt: fmtDb, bi: true },
  'master.high': { label: 'PARLAKLIK', min: -6, max: 6, def: 0, fmt: fmtDb, bi: true },
  'master.glue': { label: 'MİKTAR', min: 0, max: 100, def: 30, fmt: fmtPct },
  'master.loud': { label: 'SES YÜKSEKLİĞİ', min: 0, max: 18, def: 4, fmt: (v) => `+${v.toFixed(1)} dB` },
  'master.gain': { label: 'GİRİŞ', min: -12, max: 24, def: 0, fmt: fmtDb, bi: true },
  'master.ceiling': { label: 'TAVAN', min: -3, max: -0.1, def: -1, fmt: (v) => `${v.toFixed(1)} dBTP` },
});

function mfx() {
  const p = S.st?.project;
  if (!p) return { ...MASTER_DEF };
  if (!p.masterFX) p.masterFX = { ...MASTER_DEF };
  return p.masterFX;
}
const masterActive = () => { const m = mfx(); return m.eqOn || m.compOn || m.limOn; };

S.mQueue = {};
function setMasterV(key, v) {
  const k = key.split('.')[1];
  const p = P[key];
  if (p && typeof v === 'number') v = Math.round(v * 100) / 100;
  const m = mfx();
  m[k] = v;
  S.mQueue[k] = v;
  if (MOD_OF[k]) { m[MOD_OF[k]] = true; S.mQueue[MOD_OF[k]] = true; }
  if (!S.fxFlush) S.fxFlush = requestAnimationFrame(flushFX);
  renderMaster();
}
function setMaster(values) {
  Object.assign(mfx(), values);
  cmd({ cmd: 'setMasterFX', values });
  renderMaster();
}

// ---------- Pencere ----------
const MW = {};
function masterCurve() {
  const cv = h('canvas', { class: 'm-curve' });
  cv.update = () => {
    const m = mfx(), W = cv.clientWidth, H = cv.clientHeight;
    if (!W) return;
    const dpr = devicePixelRatio || 1;
    if (cv.width !== W * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const fx2 = (f) => (Math.log(f / 20) / Math.log(1000)) * W, R = 8;
    const y = (db) => H / 2 - (db / R) * (H / 2 - 4);
    g.strokeStyle = '#1e2025';
    for (const f of [100, 1000, 10000]) { g.beginPath(); g.moveTo(fx2(f) + 0.5, 0); g.lineTo(fx2(f) + 0.5, H); g.stroke(); }
    g.strokeStyle = '#34373e'; g.beginPath(); g.moveTo(0, y(0) + 0.5); g.lineTo(W, y(0) + 0.5); g.stroke();
    const bands = [biquad('ls', 100, m.low, 0.707), biquad('peak', m.midFreq, m.mid, 1.41), biquad('hs', 10000, m.high, 0.707)];
    g.beginPath();
    for (let x = 0; x <= W; x += 2) {
      const f = 20 * Math.pow(1000, x / W);
      const db = bands.reduce((a, c) => a + magDb(c, f), 0);
      x ? g.lineTo(x, y(db)) : g.moveTo(x, y(db));
    }
    g.strokeStyle = m.eqOn ? '#e0a458' : '#5d6069'; g.lineWidth = 2; g.stroke(); g.lineWidth = 1;
  };
  return cv;
}

function mModule(flag, title, reset, ...body) {
  const led = h('button', { class: 'led', title: 'Aç / kapat', onclick: () => setMaster({ [flag]: !mfx()[flag] }) });
  const el = h('div', { class: 'm-mod', 'data-flag': flag },
    h('div', { class: 'm-mod-head' }, led, h('span', {}, title),
      h('button', { class: 'm-reset', title: 'Varsayılana dön', onclick: () => setMaster(reset) }, '↺')),
    h('div', { class: 'm-mod-body' }, ...body));
  return el;
}

function openMasterWindow() {
  if (MW.el) { MW.el.style.zIndex = ++fxZ; return; }
  [...S.fxWins.keys()].forEach(closeFXWindow);
  const items = [];
  const reg = (x) => (items.push(x), x);
  const target = h('select', { class: 'fxwin-preset m-target', title: 'Hedef ses yüksekliği' },
    ...TARGETS.map(([v, l]) => h('option', { value: v }, l)));
  target.onchange = () => setMaster({ target: Number(target.value) });
  const auto = h('button', { class: 'm-auto', onclick: () => { cmd({ cmd: 'autoMaster', target: Number(target.value) }); } }, '✦ Otomatik master');
  const compare = h('button', { class: 'fxwin-reset', title: 'Master açık/kapalı karşılaştır' }, 'Karşılaştır');
  compare.onclick = () => {
    const m = mfx();
    if (masterActive()) { MW.saved = { eqOn: m.eqOn, compOn: m.compOn, limOn: m.limOn }; setMaster({ eqOn: false, compOn: false, limOn: false }); }
    else if (MW.saved) { setMaster(MW.saved); MW.saved = null; }
  };
  const grBar = h('i'), grNum = h('div', { class: 'gr-num' }, '0.0');
  const lm = {
    s: h('b', {}, '—'), m: h('span', {}, '—'), i: h('span', {}, '—'), pk: h('span', {}, '—'),
    bar: h('i'), mark: h('em'),
  };
  const curve = reg(masterCurve());
  const el = h('div', { class: 'fxwin w-master on' },
    h('div', { class: 'fxwin-head' },
      h('span', { class: 'fxwin-title' }, 'MASTER'),
      h('span', { class: 'fxwin-track' }, 'Şarkının son hali'),
      h('label', { class: 'fxwin-auto' }, h('span', {}, 'HEDEF'), target),
      auto, compare,
      h('button', { class: 'fxwin-x', title: 'Kapat (Esc)', onclick: closeMasterWindow }, '×')),
    h('div', { class: 'm-body' },
      mModule('eqOn', 'TON DENGESİ · EQ', { low: 0, midFreq: 300, mid: 0, high: 0 }, curve,
        h('div', { class: 'knobs' }, ...['master.low', 'master.midFreq', 'master.mid', 'master.high'].map((k) => reg(knob('master', k, 44))))),
      mModule('compOn', 'YAPIŞTIRICI · KOMPRESÖR', { glue: 30, speed: 'medium' },
        h('div', { class: 'm-comp' }, reg(knob('master', 'master.glue', 58)),
          h('div', { class: 'gr' }, h('div', { class: 'gr-lbl' }, 'GR'), h('div', { class: 'gr-bar' }, grBar), grNum)),
        reg(segSwitch('master', 'master.speed', SPEEDS))),
      mModule('limOn', 'MAXIMIZER · LİMİTER', { loud: 4, ceiling: -1, gain: 0 },
        h('div', { class: 'knobs' }, reg(knob('master', 'master.gain', 44)), reg(knob('master', 'master.loud', 58)), reg(knob('master', 'master.ceiling', 44)))),
      h('div', { class: 'm-loud' },
        h('div', { class: 'm-loud-lbl' }, 'SES YÜKSEKLİĞİ'),
        h('div', { class: 'm-loud-big' }, lm.s, h('small', {}, 'LUFS kısa')),
        h('div', { class: 'm-loud-bar' }, lm.bar, lm.mark),
        h('div', { class: 'm-loud-rows' },
          h('div', {}, h('small', {}, 'Anlık'), lm.m),
          h('div', {}, h('small', {}, 'Bütün şarkı'), lm.i),
          h('div', {}, h('small', {}, 'Tepe'), lm.pk)),
        h('div', { class: 'm-loud-note' }, 'Ölçmek için şarkıyı çal.'))),
    h('div', { class: 'fxwin-foot' }, h('b', {}, 'Otomatik master'), ' şarkını baştan sona dinler; EQ, kompresör ve limiter\'ı hedefe göre ayarlar. Sonra her modülü ışığından kapatıp açabilir, düğmelerle ince ayar yapabilirsin.'));
  document.body.append(el);
  el.style.left = Math.max(10, (innerWidth - el.offsetWidth) / 2) + 'px';
  el.style.top = Math.max(60, (innerHeight - el.offsetHeight) / 2 - 30) + 'px';
  el.style.zIndex = ++fxZ;
  el.addEventListener('pointerdown', () => (el.style.zIndex = ++fxZ));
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
    head.addEventListener('pointermove', move); head.addEventListener('pointerup', up);
  });
  Object.assign(MW, { el, items, target, auto, grBar, grNum, lm });
  renderMaster();
}
function closeMasterWindow() { MW.el?.remove(); MW.el = null; }

function renderMaster() {
  $('#btnMaster')?.classList.toggle('on', masterActive());
  if (!MW.el || !S.st) return;
  const m = mfx();
  for (const mod of $$('.m-mod', MW.el)) mod.classList.toggle('on', !!m[mod.dataset.flag]);
  if (document.activeElement !== MW.target) MW.target.value = String(m.target ?? -14);
  const busy = !!S.st.analyzing;
  MW.auto.disabled = busy;
  MW.auto.textContent = busy ? 'Şarkı dinleniyor…' : '✦ Otomatik master';
  MW.el.classList.toggle('busy', busy);
  if (!S.fxDragging) MW.items.forEach((x) => x.update?.());
}

// Ölçer ve GR ekranı
const fmtL = (v) => (v > -70 ? v.toFixed(1) : '—');
setInterval(() => {
  const L = S.loud || [];
  const playing = S.base.playing;
  $('#lufsText').textContent = playing && L[1] > -70 ? `${L[1].toFixed(1)} LUFS` : '— LUFS';
  if (!MW.el) return;
  const gr = Math.min(12, Math.abs(S.gr?.master ?? 0));
  MW.grShown = Math.max(gr, (MW.grShown ?? 0) * 0.85);
  MW.grBar.style.height = `${(MW.grShown / 12) * 100}%`;
  MW.grNum.textContent = `−${MW.grShown.toFixed(1)}`;
  const target = mfx().target ?? -14;
  const pos = (v) => Math.max(0, Math.min(100, ((v + 36) / 36) * 100));
  MW.lm.s.textContent = playing ? fmtL(L[1]) : '—';
  MW.lm.m.textContent = playing ? fmtL(L[0]) : '—';
  MW.lm.i.textContent = fmtL(L[2] ?? -100);
  MW.lm.pk.textContent = L[3] > -70 ? `${L[3].toFixed(1)} dB` : '—';
  MW.lm.bar.style.width = playing && L[1] > -70 ? pos(L[1]) + '%' : '0%';
  MW.lm.mark.style.left = pos(target) + '%';
  const near = playing && L[1] > -70 ? L[1] - target : null;
  const note = $('.m-loud-note', MW.el);
  note.textContent = near == null ? `Hedef ${target} LUFS. Ölçmek için şarkıyı çal.`
    : Math.abs(near) < 1.5 ? 'Hedefte 👌' : near < 0 ? `Hedefin ${(-near).toFixed(1)} dB altında` : `Hedefin ${near.toFixed(1)} dB üstünde`;
  MW.lm.bar.classList.toggle('over', L[3] > -0.1);
}, 100);

function onAutoMasterDone(m) {
  toast(`Otomatik master hazır: ${m.before} → ${m.after} LUFS (hedef ${m.target}). Modülleri açıp kapatarak karşılaştırabilirsin.`);
  openMasterWindow();
}

window.addEventListener('DOMContentLoaded', () => { $('#btnMaster').onclick = openMasterWindow; });
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && MW.el && !S.fxWins.size) closeMasterWindow(); });
