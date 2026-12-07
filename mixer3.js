'use strict';
// Mikser paneli: başlık çubuğuyla açılır/kapanır, sürükleyerek boyu değişir.
// Her kanal şeridinde "seçenekler" (⋯) ikonu: tıklayınca efekt listesi açılır, seçilen efekt
// kanala eklenir ve şeridin üstündeki efekt yuvalarında görünür.

// ---------- Açılır / kapanır panel ----------
toggleMixer = function (on = !MX.open) {
  MX.open = on;
  localStorage.setItem('wsx-mixer', on ? '1' : '0');
  const mx = $('#mixer');
  mx.hidden = false;
  mx.classList.toggle('collapsed', !on);
  $('#btnMixer').classList.toggle('on', on);
  $('#mxTog').title = on ? 'Mikseri kapat (F3)' : 'Mikseri aç (F3)';
  MX.sig = '';
  renderMixer();
  S.sig = ''; renderTracks();
};
function mixerBar() {
  const bar = $('#mxBar');
  const mx = $('#mixer');
  const saved = +localStorage.getItem('wsx-mx-h');
  if (saved) mx.style.setProperty('--mxh', `${saved}px`);
  // tık: aç/kapat · sürükle: boyunu değiştir
  bar.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('.mx-bar-right')) return;
    const y0 = e.clientY, h0 = MX.open ? mx.getBoundingClientRect().height : 26;
    let moved = false;
    bar.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const dy = y0 - ev.clientY;
      if (!moved && Math.abs(dy) < 4) return;
      if (!moved) { moved = true; if (!MX.open) toggleMixer(true); mx.classList.add('sizing'); }
      const hh = Math.max(180, Math.min(innerHeight - 220, h0 + dy));
      mx.style.setProperty('--mxh', `${hh}px`);
    };
    const up = () => {
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', up);
      mx.classList.remove('sizing');
      if (moved) localStorage.setItem('wsx-mx-h', Math.round(mx.getBoundingClientRect().height));
      else toggleMixer();
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up);
  });
}

// ---------- Kanala eklenen efektler ----------
// "Eklendi" bilgisi: efekt açıkken ya da kullanıcı eklediyse (kapatılsa da yuvada kalır).
const INS_KEY = 'wsx-ins';
const insAdded = () => JSON.parse(localStorage.getItem(INS_KEY) || '{}');
const addedOf = (t) => {
  const a = insAdded()[t.id] || [];
  return INSERTS.map(([s]) => s).filter((s) => t.fx?.[s] && (t.fx[s].on || a.includes(s)));
};
function setAdded(tid, sec, yes) {
  const all = insAdded();
  const a = new Set(all[tid] || []);
  yes ? a.add(sec) : a.delete(sec);
  all[tid] = [...a];
  localStorage.setItem(INS_KEY, JSON.stringify(all));
}
function addFX(tid, sec) {
  setAdded(tid, sec, true);
  if (!trackOf(tid)?.fx?.[sec]?.on) setOn(tid, sec, true);
  openFXWindow(tid, sec);
  updateMixer();
}
async function removeFX(tid, sec) {
  setAdded(tid, sec, false);
  if (trackOf(tid)?.fx?.[sec]?.on) setOn(tid, sec, false);
  closeFXWindow?.(`${tid}|${sec}`);
  updateMixer();
}
const INS_SHORT = { gate: 'Gate', tune: 'Autotune', eq: 'EQ', comp: 'Kompresör', deess: 'De-esser', delay: 'Delay', reverb: 'Reverb' };

function fxPicker(e, t) {
  e.preventDefault(); e.stopPropagation();
  const c = cur(t);
  const added = addedOf(c);
  const r = e.currentTarget.getBoundingClientRect();
  const ps = c.plugins || [];
  openMenu($('#clipMenu'), r.left, r.bottom + 4, [
    ...FX_MENU.filter(([sec]) => c.fx?.[sec]).map(([sec, label]) => (added.includes(sec)
      ? { label: `✓ ${label}`, cur: true, run: () => openFXWindow(t.id, sec) }
      : { label: `+ ${label}`, run: () => addFX(t.id, sec) })),
    '-',
    ...ps.map((p) => ({ label: `✓ ${p.name} (${p.maker})`, cur: true, run: () => cmd({ cmd: 'openPlugin', id: t.id, slot: p.id }) })),
    { label: '+ Harici eklenti (AU)…', run: () => openPluginBrowser(t.id) },
    '-',
    ...PRESETS.map(([v, l]) => ({ label: `Hazır ayar: ${l}`, run: () => cmd({ cmd: 'presetFX', id: t.id, preset: v }) })),
    { label: 'Gönderim ve ayrıntılar (yan panel)', run: () => toggleInserts(t.id) },
  ]);
}

function slotList(t) {
  const box = h('div', { class: 'ms-slots' });
  box.update = () => {
    const c = cur(t);
    const secs = addedOf(c);
    const ps = c.plugins || [];
    const sig = JSON.stringify([secs.map((s) => [s, c.fx[s].on]), ps.map((p) => [p.id, p.on, p.name])]);
    if (sig === box.sig) return;
    box.sig = sig;
    const row = (on, name, title, toggle, open, remove) => h('div', { class: 'slot' + (on ? ' on' : ''), title, oncontextmenu: (e) => { e.preventDefault(); remove(); } },
      h('button', { class: 'led', title: 'Aç / kapat (bypass)', onclick: toggle }),
      h('button', { class: 'slot-name', title: 'Ayarlarını aç', onclick: open }, name),
      h('button', { class: 'slot-x', title: 'Kanaldan kaldır', onclick: remove }, '×'));
    box.replaceChildren(
      ...secs.map((s) => row(c.fx[s].on, INS_SHORT[s], `${INS_SHORT[s]} — tıkla: ayarlar · sağ tık / ×: kaldır`,
        () => { setAdded(t.id, s, true); setOn(t.id, s, !c.fx[s].on); }, () => openFXWindow(t.id, s), () => removeFX(t.id, s))),
      ...ps.map((p) => row(p.on, p.name, `${p.name} — ${p.maker}`,
        () => cmd({ cmd: 'togglePlugin', id: t.id, slot: p.id }), () => cmd({ cmd: 'openPlugin', id: t.id, slot: p.id }),
        async () => { if (await askConfirm(`"${p.name}" kaldırılsın mı?`, 'Eklentinin ayarları da silinir. ⌘Z ile geri alabilirsin.', { ok: 'Kaldır', danger: true })) cmd({ cmd: 'removePlugin', id: t.id, slot: p.id }); })),
      h('button', { class: 'slot-add', title: 'Efekt ekle', onclick: (e) => fxPicker(e, t) }, secs.length || ps.length ? '+' : '+ Efekt ekle'));
  };
  return box;
}

const _buildStrip3 = buildStrip;
buildStrip = function (t) {
  const el = _buildStrip3(t);
  const exp = $('.ms-exp', el);
  // üst satır: seçenekler ikonu + yan panel oku
  const opt = h('button', { class: 'ms-opt', title: 'Efekt ekle / seçenekler', onclick: (e) => fxPicker(e, t) }, h('b', {}, 'FX'), h('span', {}, '⋯'));
  const side = h('button', { class: 'ms-side', title: 'Gönderim ve ayrıntılar', onclick: () => toggleInserts(t.id) }, '▸');
  const top = h('div', { class: 'ms-top' }, opt, side);
  exp.hidden = true;   // eski düğme (mixer2 sayacını günceller) gizli kalır
  exp.before(top);
  const slots = slotList(t);
  top.after(slots);
  const base = el.update;
  el.update = () => {
    base();
    slots.update();
    side.classList.toggle('on', MX.expanded.has(t.id));
  };
  return el;
};

window.addEventListener('DOMContentLoaded', () => {
  mixerBar();
  $('#mixer').hidden = false;
  $('#mixer').classList.toggle('collapsed', !MX.open);
});
