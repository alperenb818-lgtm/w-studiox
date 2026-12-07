'use strict';
// Mikserde: reverb/delay gönderimleri (send), ortak reverb ve delay dönüş kanalları (bus),
// harici Audio Unit eklentileri (insert) ve eklenti tarayıcısı.

const BUS_DEF = { revRoom: 'plate', revPre: 20, revCut: 250, revVol: 0.8, revMute: false, dlyTime: '1/8.', dlyFeedback: 30, dlyTone: 6000, dlyVol: 0.7, dlyMute: false };
const busV = () => (S.st.project.bus ??= { ...BUS_DEF });
const DLY_TIMES = [['1/2', '1/2'], ['1/4', '1/4'], ['1/4.', '1/4 noktalı'], ['1/4t', '1/4 triole'], ['1/8', '1/8'], ['1/8.', '1/8 noktalı'], ['1/8t', '1/8 triole'], ['1/16', '1/16']];
Object.assign(P, {
  'bus.revPre': { label: 'ÖN GECİKME', min: 0, max: 200, def: 20, fmt: (v) => `${Math.round(v)} ms` },
  'bus.revCut': { label: 'ALT KESİM', min: 20, max: 1000, log: true, def: 250, fmt: (v) => (v < 21 ? 'KAPALI' : fmtHz(v)) },
  'bus.revVol': { label: 'DÖNÜŞ', min: 0, max: 1.4, def: 0.8, fmt: (v) => (v < 0.001 ? '−∞' : fmtDb(20 * Math.log10(v))) },
  'bus.dlyFeedback': { label: 'TEKRAR', min: 0, max: 90, def: 30, fmt: fmtPct },
  'bus.dlyTone': { label: 'TON', min: 1000, max: 18000, log: true, def: 6000, fmt: fmtHz },
  'bus.dlyVol': { label: 'DÖNÜŞ', min: 0, max: 1.4, def: 0.7, fmt: (v) => (v < 0.001 ? '−∞' : fmtDb(20 * Math.log10(v))) },
});

S.busQ = {};
function setBusV(key, v) {
  const k = key.split('.')[1];
  busV()[k] = v;
  S.busQ[k] = v;
  if (!S.busFlush) S.busFlush = requestAnimationFrame(() => { S.busFlush = 0; cmd({ cmd: 'setBus', values: S.busQ }); S.busQ = {}; });
  updateBusWin();
  updateMixer();
}

// ---------- Ortak efekt kanalları penceresi ----------
function openBusWindow(focus = 'rev') {
  closeAllFX();
  $('#busWin')?.remove();
  const items = [];
  const reg = (x) => (items.push(x), x);
  const room = reg(stepper('bus', 'bus.revRoom', ROOMS));
  const time = reg(segSwitch('bus', 'bus.dlyTime', DLY_TIMES.map(([v, l]) => [v, l.replace(' noktalı', '.').replace(' triole', 't')])));
  const revMute = h('button', { class: 'chip', onclick: () => setBusV('bus.revMute', !busV().revMute) }, 'SUSTUR');
  const dlyMute = h('button', { class: 'chip', onclick: () => setBusV('bus.dlyMute', !busV().dlyMute) }, 'SUSTUR');
  revMute.update = () => revMute.classList.toggle('on', !!busV().revMute);
  dlyMute.update = () => dlyMute.classList.toggle('on', !!busV().dlyMute);
  reg(revMute); reg(dlyMute);
  const bpmInfo = h('span', { class: 'bus-bpm' });
  bpmInfo.update = () => { const b = proj().bpm || 90; bpmInfo.textContent = `${b} BPM · ${Math.round(delayMs(busV().dlyTime, b))} ms`; };
  reg(bpmInfo);
  const el = h('div', { class: 'fxwin w-bus on', id: 'busWin' },
    h('div', { class: 'fxwin-head' },
      h('span', { class: 'fxwin-title' }, 'ORTAK EFEKT KANALLARI'),
      h('span', { class: 'fxwin-track' }, 'Tüm kanallar buraya gönderebilir'),
      h('button', { class: 'fxwin-x', style: { marginLeft: 'auto' }, title: 'Kapat (Esc)', onclick: () => el.remove() }, '×')),
    h('div', { class: 'fxwin-body bus-body' },
      h('div', { class: 'tn-box' + (focus === 'rev' ? ' focus' : '') },
        h('div', { class: 'bus-h' }, h('b', {}, 'REVERB'), revMute),
        room,
        h('div', { class: 'knobs' }, ...['bus.revPre', 'bus.revCut', 'bus.revVol'].map((k) => reg(knob('bus', k, 52))))),
      h('div', { class: 'tn-box' + (focus === 'dly' ? ' focus' : '') },
        h('div', { class: 'bus-h' }, h('b', {}, 'DELAY'), bpmInfo, dlyMute),
        time,
        h('div', { class: 'knobs' }, ...['bus.dlyFeedback', 'bus.dlyTone', 'bus.dlyVol'].map((k) => reg(knob('bus', k, 52)))))),
    h('div', { class: 'fxwin-foot' }, 'Kanallardaki ', h('b', {}, 'REV / DLY'), ' gönderimini aç: hepsi aynı odayı ve yankıyı paylaşır, miks daha bütün olur. Delay şarkının temposuna kilitlidir.'));
  el.items = items;
  document.body.append(el);
  el.style.left = Math.max(10, (innerWidth - el.offsetWidth) / 2) + 'px';
  el.style.top = Math.max(60, (innerHeight - el.offsetHeight) / 2 - 40) + 'px';
  el.style.zIndex = ++fxZ;
  const head = $('.fxwin-head', el);
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    head.setPointerCapture(e.pointerId);
    const dx = e.clientX - el.offsetLeft, dy = e.clientY - el.offsetTop;
    const move = (ev) => { el.style.left = ev.clientX - dx + 'px'; el.style.top = Math.max(0, ev.clientY - dy) + 'px'; };
    const up = () => { head.removeEventListener('pointermove', move); head.removeEventListener('pointerup', up); };
    head.addEventListener('pointermove', move); head.addEventListener('pointerup', up);
  });
  updateBusWin();
}
function updateBusWin() { $('#busWin')?.items.forEach((x) => x.update?.()); }
function delayMs(s, bpm) {
  const m = { '1/2': 2, '1/4': 1, '1/4.': 1.5, '1/4t': 2 / 3, '1/8': 0.5, '1/8.': 0.75, '1/8t': 1 / 3, '1/16': 0.25 }[s] ?? 0.75;
  return (60000 / bpm) * m;
}
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#busWin')) $('#busWin').remove(); });
const _closeAllFX2 = closeAllFX;
closeAllFX = function () { _closeAllFX2(); $('#busWin')?.remove(); };

// ---------- Gönderim çubuğu (0-100%) ----------
function sendBar(label, get, set, cls) {
  const fill = h('i');
  const val = h('em');
  const el = h('div', { class: `snd ${cls}`, title: `${label} gönderimi — sürükle · çift tık: kapat` }, h('b', {}, label), h('div', { class: 'snd-bar' }, fill), val);
  el.update = () => { const v = get(); fill.style.width = `${v * 100}%`; val.textContent = v < 0.005 ? '—' : `${Math.round(v * 100)}`; el.classList.toggle('on', v >= 0.005); };
  const bar = el.children[1];
  bar.addEventListener('pointerdown', (e) => {
    e.preventDefault(); bar.setPointerCapture(e.pointerId);
    MX.drag = true;
    const r = bar.getBoundingClientRect();
    let v = e.shiftKey ? get() : (e.clientX - r.left) / r.width, lx = e.clientX;
    const apply = () => { v = Math.max(0, Math.min(1, v)); set(Math.round(v * 100) / 100); el.update(); };
    apply();
    const move = (ev) => { v += ((ev.clientX - lx) / r.width) * (ev.shiftKey ? 0.15 : 1); lx = ev.clientX; apply(); };
    const up = () => { MX.drag = false; bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', up); };
    bar.addEventListener('pointermove', move); bar.addEventListener('pointerup', up);
  });
  bar.addEventListener('dblclick', () => { set(0); el.update(); });
  return el;
}
S.sendQ = {};
function setSend(tid, k, v) {
  const t = trackOf(tid);
  if (!t) return;
  (t.sends ??= { rev: 0, dly: 0 })[k] = v;
  (S.sendQ[tid] ??= {})[k] = v;
  if (!S.sendFlush) S.sendFlush = requestAnimationFrame(() => {
    S.sendFlush = 0;
    for (const [id, o] of Object.entries(S.sendQ)) cmd({ cmd: 'setSends', id, ...o });
    S.sendQ = {};
  });
}

// ---------- Eklentiler ----------
function pluginRows(t) {
  const list = h('div', { class: 'plug-list' });
  list.update = () => {
    const ps = cur(t).plugins || [];
    const sig = JSON.stringify(ps.map((p) => [p.id, p.on, p.name]));
    if (sig === list.sig) return;
    list.sig = sig;
    list.replaceChildren(...ps.map((p) => h('div', { class: 'ins plug' + (p.on ? ' on' : ''), title: `${p.name} — ${p.maker}` },
      h('button', { class: 'led', title: 'Aç / kapat (bypass)', onclick: () => cmd({ cmd: 'togglePlugin', id: t.id, slot: p.id }) }),
      h('button', { class: 'ins-name', title: 'Eklentinin penceresini aç', onclick: () => cmd({ cmd: 'openPlugin', id: t.id, slot: p.id }) }, h('span', {}, p.name), h('small', {}, p.maker)),
      h('button', { class: 'plug-x', title: 'Kaldır', onclick: async () => { if (await askConfirm(`"${p.name}" kaldırılsın mı?`, 'Eklentinin ayarları da silinir. ⌘Z ile geri alabilirsin.', { ok: 'Kaldır', danger: true })) cmd({ cmd: 'removePlugin', id: t.id, slot: p.id }); } }, '×'))));
  };
  return list;
}
S.on.plugins = (m) => { S.pluginList = m.list || []; if (S.plugFor) showPluginBrowser(S.plugFor); };
function openPluginBrowser(tid) {
  S.plugFor = tid;
  if (S.pluginList) showPluginBrowser(tid);
  cmd({ cmd: 'listPlugins' });
}
function showPluginBrowser(tid) {
  const t = trackOf(tid);
  if (!t) return;
  $('#plugBrowser')?.remove();
  const all = S.pluginList || [];
  const q = h('input', { type: 'search', class: 'dlg-input', placeholder: 'Ara: ad veya firma (ör. FabFilter, Waves, Auto-Tune)…' });
  const body = h('div', { class: 'pb-list' });
  const close = () => { wrap.remove(); S.plugFor = null; document.removeEventListener('keydown', key, true); };
  const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  const draw = () => {
    const s = q.value.trim().toLocaleLowerCase('tr');
    const hit = all.filter((p) => !s || `${p.name} ${p.maker}`.toLocaleLowerCase('tr').includes(s));
    const third = hit.filter((p) => !p.apple), apple = hit.filter((p) => p.apple);
    const group = (title, arr) => {
      if (!arr.length) return [];
      const makers = [...new Set(arr.map((p) => p.maker))];
      return [h('div', { class: 'pb-group' }, title), ...makers.flatMap((mk) => [
        h('div', { class: 'pb-maker' }, mk),
        ...arr.filter((p) => p.maker === mk).map((p) => h('button', { class: 'pb-item', onclick: () => { close(); cmd({ cmd: 'addPlugin', id: tid, type: p.type, sub: p.sub, manu: p.manu }); toast(`${p.name} ekleniyor…`); } },
          h('span', {}, p.name), p.v3 ? h('em', { title: 'Yeni nesil (AUv3) eklenti' }, 'v3') : null)),
      ])];
    };
    const rows = [...group('YÜKLÜ EKLENTİLER', third), ...group('MAC İLE GELENLER (APPLE)', apple)];
    body.replaceChildren(...(rows.length ? rows : [h('p', { class: 'pb-empty' }, all.length ? 'Aramaya uyan eklenti yok.' : 'Eklentiler taranıyor…')]));
  };
  q.oninput = draw;
  const wrap = h('div', { class: 'dlg', id: 'plugBrowser', onmousedown: (e) => { if (e.target === wrap) close(); } },
    h('div', { class: 'dlg-panel pb' },
      h('h3', {}, `Eklenti ekle · ${t.name}`),
      h('p', {}, 'Bilgisayarındaki Audio Unit (AU) eklentileri. Eklenen eklenti kanalın efektlerinden sonra çalışır; ayarları şarkıyla birlikte kaydedilir.'),
      q, body,
      h('div', { class: 'dlg-actions' }, h('span', { class: 'pb-count' }, `${all.length} eklenti`), h('button', { class: 'btn', onclick: close }, 'Kapat'))));
  document.body.append(wrap);
  document.addEventListener('keydown', key, true);
  draw();
  q.focus();
}

// ---------- Mikser şeridine ekle ----------
const _buildStrip2 = buildStrip;
buildStrip = function (t) {
  const el = _buildStrip2(t);
  const rev = sendBar('REV', () => cur(t).sends?.rev ?? 0, (v) => setSend(t.id, 'rev', v), 'rev');
  const dly = sendBar('DLY', () => cur(t).sends?.dly ?? 0, (v) => setSend(t.id, 'dly', v), 'dly');
  const plugs = pluginRows(t);
  const ins = $('.ms-ins', el);
  const preset = $('.ins-preset', ins);
  ins.insertBefore(h('div', { class: 'ms-ins-head sub' }, 'EKLENTİLER'), preset);
  ins.insertBefore(plugs, preset);
  ins.insertBefore(h('button', { class: 'ins-add', onclick: () => openPluginBrowser(t.id) }, '+ Eklenti ekle'), preset);
  ins.insertBefore(h('div', { class: 'ms-ins-head sub' }, 'GÖNDERİM'), preset);
  ins.insertBefore(rev, preset);
  ins.insertBefore(dly, preset);
  // kapalıyken de görünsün diye ana şeride küçük gönderim göstergesi
  const mini = h('div', { class: 'ms-sends', title: 'Reverb / delay gönderimi (ayrıntı için FX\'e tıkla)' }, h('i', { class: 'r' }), h('i', { class: 'd' }));
  $('.ms-main .mp', el).after(mini);
  const base = el.update;
  el.update = () => {
    base();
    rev.update(); dly.update(); plugs.update();
    const c = cur(t);
    mini.children[0].style.width = `${(c.sends?.rev ?? 0) * 100}%`;
    mini.children[1].style.width = `${(c.sends?.dly ?? 0) * 100}%`;
    const np = (c.plugins || []).filter((p) => p.on).length;
    $('.ms-exp b', el).textContent = np ? `FX+${np}` : 'FX';
  };
  return el;
};

function buildBusStrip(kind) {
  const isRev = kind === 'rev';
  const volK = isRev ? 'revVol' : 'dlyVol', muteK = isRev ? 'revMute' : 'dlyMute';
  const fd = fader(() => { const v = busV()[volK]; return v < 0.001 ? -60 : 20 * Math.log10(v); }, (db) => setBusV(`bus.${volK}`, db <= -59.9 ? 0 : Math.pow(10, db / 20)));
  const mute = h('button', { class: 'tb mute', title: 'Sustur', onclick: () => setBusV(`bus.${muteK}`, !busV()[muteK]) }, 'M');
  const db = h('div', { class: 'ms-db' });
  const info = h('small', { class: 'bus-info' });
  const el = h('div', { class: `mstrip bus ${kind}` },
    h('div', { class: 'ms-main' },
      h('button', { class: 'ms-exp bus-open', title: 'Ayarlarını aç', onclick: () => openBusWindow(kind) }, h('b', {}, isRev ? 'REVERB' : 'DELAY'), h('em', {}, '⚙')),
      info,
      h('div', { class: 'ms-btns' }, mute),
      h('div', { class: 'ms-fz' }, fd),
      db,
      h('div', { class: 'ms-name' }, isRev ? 'Reverb dönüş' : 'Delay dönüş')));
  el.update = () => {
    const b = busV();
    fd.update();
    mute.classList.toggle('on', !!b[muteK]);
    const v = b[volK];
    db.textContent = v < 0.001 ? '−∞' : dbText(20 * Math.log10(v));
    info.textContent = isRev ? (ROOMS.find(([r]) => r === b.revRoom)?.[1] ?? '').toLowerCase() : `${b.dlyTime} · ${Math.round(b.dlyFeedback)}%`;
    const users = tracks().filter((t) => (isRev ? t.sends?.rev : t.sends?.dly) > 0.005).length;
    el.title = users ? `${users} kanal gönderiyor` : 'Henüz gönderen kanal yok';
    el.classList.toggle('idle', !users);
  };
  return el;
}
const _renderMixer2 = renderMixer;
renderMixer = function () {
  _renderMixer2();
  if (!MX.open || !S.st) return;
  const box = $('#mxStrips');
  if (!MX.buses || !MX.buses[0].isConnected) {
    MX.buses = [buildBusStrip('rev'), buildBusStrip('dly')];
    box.append(h('div', { class: 'ms-sep' }), ...MX.buses);
  }
  MX.buses.forEach((b) => b.update());
};
const _updateMixer2 = updateMixer;
updateMixer = function () { _updateMixer2(); if (MX.open && MX.buses && !MX.drag) MX.buses.forEach((b) => b.update()); updateBusWin(); };

// Sağ tık efekt menüsüne harici eklenti ve gönderim
const _fxMenuItems2 = fxMenuItems;
fxMenuItems = function (t) {
  const base = _fxMenuItems2(t);
  if (!t?.fx) return base;
  const ps = t.plugins || [];
  return [
    ...base.slice(0, FX_MENU.length),
    ...ps.map((p) => ({ label: `${p.on ? '● ' : '○ '}${p.name} (${p.maker})`, run: () => cmd({ cmd: 'openPlugin', id: t.id, slot: p.id }) })),
    { label: 'Harici eklenti ekle (AU)…', run: () => openPluginBrowser(t.id) },
    { label: 'Ortak reverb / delay ayarları…', run: () => openBusWindow('rev') },
    ...base.slice(FX_MENU.length),
  ];
};

addActions('song.autoMaster', [
  { id: 'song.bus', menu: 'Şarkı', label: 'Ortak reverb / delay kanalları…', keys: ['F5'], run: () => openBusWindow('rev') },
]);
addActions('track.reverb', [
  { id: 'track.gate', menu: 'Kanal', label: 'Noise gate…', keys: ['Shift+5'], run: fxOf('gate') },
  { id: 'track.tune', menu: 'Kanal', label: 'Autotune…', keys: ['Shift+6'], run: fxOf('tune') },
  { id: 'track.deess', menu: 'Kanal', label: 'De-esser…', keys: ['Shift+7'], run: fxOf('deess') },
  { id: 'track.plugin', menu: 'Kanal', label: 'Harici eklenti ekle (AU)…', keys: [], run: () => { const t = selTrack(); if (t) openPluginBrowser(t.id); } },
]);
window.addEventListener('DOMContentLoaded', () => rebuildKeyMap());
