'use strict';
// Mikser: her kanal için şerit (fader, pan, M/S/R, gösterge). Şeridin yanındaki ok,
// o kanalın efekt (insert) listesini yana açar; efekte tıklayınca penceresi açılır.

const MX = { open: localStorage.getItem('wsx-mixer') === '1', expanded: new Set(JSON.parse(localStorage.getItem('wsx-mx-exp') || '[]')), sig: '', drag: false };
const INSERTS = [['gate', 'Gate'], ['tune', 'Autotune'], ['eq', 'EQ'], ['comp', 'Kompresör'], ['deess', 'De-esser'], ['delay', 'Delay'], ['reverb', 'Reverb']];
const MASTER_INS = [['eqOn', 'EQ'], ['compOn', 'Kompresör'], ['limOn', 'Maximizer']];
const ROOM_TR = Object.fromEntries(ROOMS);

// Fader eğrisi: alt kısım sıkışık, 0 dB civarı geniş (gerçek mikserlerdeki gibi)
const dbToF = (db) => (db <= -60 ? 0 : db >= -12 ? 0.55 + ((Math.min(6, db) + 12) / 18) * 0.45 : ((db + 60) / 48) * 0.55);
const fToDb = (f) => (f <= 0.002 ? -60 : f >= 0.55 ? -12 + ((f - 0.55) / 0.45) * 18 : (f / 0.55) * 48 - 60);

function insSummary(sec, fx) {
  const s = fx[sec];
  if (!s) return '';
  if (sec === 'tune') return s.scale === 'custom' ? 'özel' : `${NOTE_EN[s.key]}${s.scale === 'minor' ? 'm' : s.scale === 'major' ? '' : ' ' + s.scale.slice(0, 4)} · ${Math.round(s.speed)}ms`;
  if (sec === 'gate') return `${Math.round(s.threshold)} dB`;
  if (sec === 'deess') return `${(s.freq / 1000).toFixed(1)} kHz`;
  if (sec === 'eq') return `${s.lowCut >= 20 ? Math.round(s.lowCut) + ' Hz' : ''}${s.midGain ? ` ${s.midGain > 0 ? '+' : ''}${s.midGain.toFixed(1)}` : ''}`.trim() || 'düz';
  if (sec === 'comp') return `${s.threshold.toFixed(0)} dB`;
  if (sec === 'delay') return `${Math.round(s.time * 1000)} ms`;
  return `${(ROOM_TR[s.room] || '').toLowerCase()} ${Math.round(s.mix)}%`;
}

function toggleMixer(on = !MX.open) {
  MX.open = on;
  localStorage.setItem('wsx-mixer', on ? '1' : '0');
  $('#mixer').hidden = !on;
  $('#btnMixer').classList.toggle('on', on);
  MX.sig = '';
  renderMixer();
  S.sig = ''; renderTracks();
}

function toggleInserts(id) {
  MX.expanded.has(id) ? MX.expanded.delete(id) : MX.expanded.add(id);
  localStorage.setItem('wsx-mx-exp', JSON.stringify([...MX.expanded]));
  renderMixer();
}

// ---------- Dikey fader ----------
function fader(get, set, reset) {
  const thumb = h('i', { class: 'mf-thumb' });
  const track = h('div', { class: 'mf-track' }, h('div', { class: 'mf-zero' }), thumb);
  const el = h('div', { class: 'mf', title: 'Sürükle (Shift: ince) · çift tık: 0 dB' }, track);
  let dragging = false;
  el.update = () => { if (!dragging) thumb.style.bottom = `calc(${dbToF(get()) * 100}% - 9px)`; };
  track.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    track.setPointerCapture(e.pointerId);
    dragging = true; MX.drag = true;
    const r = track.getBoundingClientRect();
    let f = dbToF(get());
    if (e.target !== thumb) f = 1 - (e.clientY - r.top) / r.height;
    let ly = e.clientY;
    const apply = () => { f = Math.max(0, Math.min(1, f)); thumb.style.bottom = `calc(${f * 100}% - 9px)`; set(Math.round(fToDb(f) * 10) / 10); };
    apply();
    const move = (ev) => { f += ((ly - ev.clientY) / r.height) * (ev.shiftKey ? 0.15 : 1); ly = ev.clientY; apply(); };
    const up = () => { dragging = false; MX.drag = false; track.removeEventListener('pointermove', move); track.removeEventListener('pointerup', up); };
    track.addEventListener('pointermove', move);
    track.addEventListener('pointerup', up);
  });
  track.addEventListener('dblclick', () => set(0));
  track.addEventListener('wheel', (e) => { e.preventDefault(); set(Math.max(-60, Math.min(6, Math.round((get() + (e.deltaY < 0 ? 0.5 : -0.5)) * 10) / 10))); }, { passive: false });
  return el;
}

// ---------- Pan çubuğu ----------
function panBar(get, set) {
  const fill = h('i');
  const el = h('div', { class: 'mp', title: 'Sağ/sol — sürükle, çift tık: orta' }, fill);
  el.update = () => {
    const v = get();
    fill.style.left = `${50 + Math.min(0, v) * 50}%`;
    fill.style.width = `${Math.abs(v) * 50}%`;
    el.dataset.v = Math.abs(v) < 0.01 ? 'C' : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`;
  };
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault(); el.setPointerCapture(e.pointerId);
    let v = get(), lx = e.clientX;
    const move = (ev) => { v = Math.max(-1, Math.min(1, v + ((ev.clientX - lx) / 120) * (ev.shiftKey ? 0.2 : 1))); lx = ev.clientX; set(Math.round(v * 100) / 100); };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
  });
  el.addEventListener('dblclick', () => set(0));
  return el;
}

// ---------- Şeritler ----------
function setTrack(t, o) { Object.assign(cur(t), o); cmd({ cmd: 'updateTrack', id: t.id, ...o }); updateTrackControls(); updateMixer(); }

function buildStrip(t) {
  const fx = () => cur(t).fx;
  const fd = fader(() => gainToDb(cur(t).volume), (db) => setTrack(t, { volume: dbToGain(db) }));
  const pan = panBar(() => cur(t).pan, (v) => setTrack(t, { pan: v }));
  const dots = h('span', { class: 'ms-dots' });
  const slots = INSERTS.map(([sec, name]) => {
    const sum = h('small');
    const row = h('div', { class: 'ins', 'data-sec': sec },
      h('button', { class: 'led', title: 'Aç / kapat', onclick: () => setOn(t.id, sec, !fx()[sec].on) }),
      h('button', { class: 'ins-name', title: 'Ayarlarını aç', onclick: () => openFXWindow(t.id, sec) }, h('span', {}, name), sum));
    row.update = () => { row.classList.toggle('on', !!fx()[sec]?.on); sum.textContent = insSummary(sec, fx()); };
    return row;
  });
  const preset = h('select', { class: 'ins-preset', title: 'Kanal hazır ayarı' },
    h('option', { value: '' }, 'Hazır ayar…'), ...PRESETS.map(([v, l]) => h('option', { value: v }, l)));
  preset.onchange = () => { if (preset.value) cmd({ cmd: 'presetFX', id: t.id, preset: preset.value }); preset.value = ''; };
  const ins = h('div', { class: 'ms-ins' }, h('div', { class: 'ms-ins-head' }, 'INSERT'), ...slots, preset);
  const meter = h('div', { class: 'ms-meter' }, h('i'));
  const db = h('div', { class: 'ms-db' });
  const btn = (cls, label, key, title) => h('button', { class: `tb ${cls}`, title, onclick: () => (key === 'armed' ? cmd({ cmd: 'updateTrack', id: t.id, armed: !cur(t).armed }) : setTrack(t, { [key]: !cur(t)[key] })) }, label);
  const el = h('div', { class: 'mstrip', 'data-id': t.id, style: { '--c': t.color } },
    h('div', { class: 'ms-main' },
      h('button', { class: 'ms-exp', title: 'Efektleri göster', onclick: () => toggleInserts(t.id) }, h('b', {}, 'FX'), dots, h('em', {}, '▸')),
      pan,
      h('div', { class: 'ms-btns' }, btn('mute', 'M', 'mute', 'Sustur'), btn('solo', 'S', 'solo', 'Solo'), btn('arm', 'R', 'armed', 'Kayda hazırla')),
      h('div', { class: 'ms-fz' }, fd, meter),
      db,
      h('div', { class: 'ms-name', title: t.name }, t.name)),
    ins);
  el.update = () => {
    const c = cur(t);
    el.classList.toggle('expanded', MX.expanded.has(t.id));
    fd.update(); pan.update();
    db.textContent = dbText(gainToDb(c.volume));
    $('.mute', el).classList.toggle('on', c.mute);
    $('.solo', el).classList.toggle('on', c.solo);
    $('.arm', el).classList.toggle('on', c.armed);
    slots.forEach((s) => s.update());
    const on = INSERTS.filter(([s]) => c.fx?.[s]?.on).length;
    dots.replaceChildren(...INSERTS.map(([s]) => h('i', { class: c.fx?.[s]?.on ? 'on' : '' })));
    dots.title = `${on} efekt açık`;
  };
  el.meter = meter;
  return el;
}

function buildMasterStrip() {
  const m = () => mfx();
  const fd = fader(() => gainToDb(S.st.project.master), (db) => { S.st.project.master = dbToGain(db); cmd({ cmd: 'setMaster', value: dbToGain(db) }); updateMixer(); });
  const slots = MASTER_INS.map(([flag, name]) => {
    const row = h('div', { class: 'ins' },
      h('button', { class: 'led', title: 'Aç / kapat', onclick: () => setMaster({ [flag]: !m()[flag] }) }),
      h('button', { class: 'ins-name', onclick: openMasterWindow }, h('span', {}, name)));
    row.update = () => row.classList.toggle('on', !!m()[flag]);
    return row;
  });
  const meter = h('div', { class: 'ms-meter st' }, h('i'), h('i'));
  const db = h('div', { class: 'ms-db' });
  const lufs = h('div', { class: 'ms-lufs' });
  const el = h('div', { class: 'mstrip master expanded' },
    h('div', { class: 'ms-ins' }, h('div', { class: 'ms-ins-head' }, 'MASTER'), ...slots,
      h('button', { class: 'ins-auto', onclick: openMasterWindow }, '✦ Otomatik master'), lufs),
    h('div', { class: 'ms-main' },
      h('div', { class: 'ms-exp static' }, h('b', {}, 'ÇIKIŞ')),
      h('div', { class: 'ms-fz' }, fd, meter),
      db,
      h('div', { class: 'ms-name' }, 'Master')));
  el.update = () => { fd.update(); db.textContent = dbText(gainToDb(S.st.project.master)); slots.forEach((s) => s.update()); };
  el.meter = meter; el.lufs = lufs;
  return el;
}

function renderMixer() {
  if (!MX.open || !S.st) return;
  const sig = JSON.stringify(tracks().map((t) => [t.id, t.name, t.color]));
  if (sig !== MX.sig) {
    MX.sig = sig;
    MX.strips = tracks().map(buildStrip);
    $('#mxStrips').replaceChildren(...MX.strips);
    MX.master = buildMasterStrip();
    $('#mxMaster').replaceChildren(MX.master);
  }
  updateMixer();
}
function updateMixer() {
  if (!MX.open || !MX.strips || MX.drag) return;
  MX.strips.forEach((s) => s.update());
  MX.master.update();
}

// Göstergeler (kanal ve master)
function mixerMeters() {
  requestAnimationFrame(mixerMeters);
  if (!MX.open || !MX.strips) return;
  for (const s of MX.strips) setMeterV(s.meter, lvAmp('tr:' + s.dataset.id));
  const bars = MX.master.meter.children;
  bars[0].style.clipPath = `inset(${100 - meterFrac(lvAmp('out0')) * 100}% 0 0 0)`;
  bars[1].style.clipPath = `inset(${100 - meterFrac(lvAmp('out1')) * 100}% 0 0 0)`;
  const L = S.loud || [];
  MX.master.lufs.textContent = S.base.playing && L[1] > -70 ? `${L[1].toFixed(1)} LUFS` : '';
}

window.addEventListener('DOMContentLoaded', () => {
  $('#btnMixer').onclick = () => toggleMixer();
  requestAnimationFrame(mixerMeters);
});
// İlk durum gelince mikseri aç (kapalıysa kapalı kalır)
const _origRender = render;
render = function () { _origRender(); if (MX.open && $('#mixer').hidden) toggleMixer(true); renderMixer(); };
