'use strict';
// Çoklu seçim, kopyala/kes/yapıştır/çoğalt, klip gain ve normalize, işaretler (marker),
// take seçici (comping), otomasyon şeritleri, tempo bulma / tempoya uydurma, yedekten geri yükleme.

// ---------- Yardımcılar ----------
const clipLoc = (id) => { for (const t of tracks()) { const c = t.clips.find((x) => x.id === id); if (c) return { t, c }; } return null; };
const clipEl = (id) => $(`.lane .clip[data-id="${id}"]`);
const dbFmt = (g) => `${g > 0 ? '+' : g < 0 ? '−' : ''}${Math.abs(g).toFixed(1)} dB`;
(S.on ??= {});

// ---------- Seçim ----------
S.sel = new Set();
function syncSel() {
  const ids = new Set(tracks().flatMap((t) => t.clips.map((c) => c.id)));
  for (const id of [...S.sel]) if (!ids.has(id)) S.sel.delete(id);
  if (S.selectedClip && !ids.has(S.selectedClip)) S.selectedClip = null;
  if (!S.selectedClip) S.sel.clear();
  else if (!S.sel.has(S.selectedClip)) S.sel = new Set([S.selectedClip]);
}
function markSel() {
  $$('.lane .clip[data-id]').forEach((el) => el.classList.toggle('selected', S.sel.has(el.dataset.id)));
  const n = S.sel.size;
  const sb = $('#sbSel');
  if (sb) sb.textContent = n > 1 ? `${n} klip seçili` : '';
}
function setSel(ids, primary) {
  S.sel = new Set(ids);
  S.selectedClip = primary ?? ids[ids.length - 1] ?? null;
  markSel();
}
const selIds = () => (S.sel.size ? [...S.sel] : S.selectedClip ? [S.selectedClip] : []);

// Klibi tut-sürükle: seçili kliplerin hepsi birlikte taşınır, başka kanala da geçebilir
startClipDrag = function (e, c, el) {
  if (e.button !== 0) return;
  e.stopPropagation();
  if (e.shiftKey || e.metaKey || e.ctrlKey) {
    if (S.sel.has(c.id)) { S.sel.delete(c.id); S.selectedClip = [...S.sel].pop() ?? null; } else { S.sel.add(c.id); S.selectedClip = c.id; }
    markSel();
    return;
  }
  const wasSel = S.sel.has(c.id) && S.sel.size > 1;
  if (!S.sel.has(c.id)) setSel([c.id]); else { S.selectedClip = c.id; markSel(); }
  const ts = tracks();
  const group = [...S.sel].map((id) => ({ ...clipLoc(id), el: clipEl(id) })).filter((g) => g.c && g.el);
  const idx = (t) => ts.findIndex((x) => x.id === t.id);
  const own = idx(clipLoc(c.id).t);
  const lanesEls = $$('#lanes .lane');
  const minIdx = Math.min(...group.map((g) => idx(g.t))), maxIdx = Math.max(...group.map((g) => idx(g.t)));
  const minStart = Math.min(...group.map((g) => g.c.start));
  const x0 = e.clientX;
  let moved = false, delta = 0, dT = 0;
  S.drag = { id: c.id };
  const move = (ev) => {
    const dx = ev.clientX - x0;
    if (Math.abs(dx) > 3) moved = true;
    if (moved) delta = Math.max(-minStart, snapTime(c.start + dx / S.pps, ev) - c.start);
    const lane = document.elementsFromPoint(ev.clientX, ev.clientY).find((n) => n.classList?.contains('lane'));
    const li = lane ? lanesEls.indexOf(lane) : -1;
    if (li >= 0) dT = Math.max(-minIdx, Math.min(ts.length - 1 - maxIdx, li - own));
    for (const g of group) {
      g.el.style.left = (g.c.start + delta) * S.pps + 'px';
      const from = lanesEls[idx(g.t)], to = lanesEls[idx(g.t) + dT];
      g.el.style.transform = dT && from && to ? `translateY(${to.offsetTop - from.offsetTop}px)` : '';
      g.el.classList.toggle('moving', moved || !!dT);
    }
  };
  const up = () => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    S.drag = null;
    if ((moved && Math.abs(delta) > 1e-6) || dT) {
      cmd({ cmd: 'moveClips', moves: group.map((g) => ({ id: g.c.id, start: g.c.start + delta, toTrack: dT ? ts[idx(g.t) + dT].id : undefined })) });
    } else {
      group.forEach((g) => { g.el.style.transform = ''; g.el.classList.remove('moving'); });
      if (wasSel && !moved) setSel([c.id]);
    }
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
};

// Boş yere tıkla: çizgiyi oraya getir. Sürükle: kutu çizerek birden çok klip seç.
function laneDown(e) {
  if (e.target !== e.currentTarget || e.button !== 0) return;
  const lanes = $('#lanes');
  const x0 = e.clientX, y0 = e.clientY;
  const base = e.shiftKey || e.metaKey ? new Set(S.sel) : new Set();
  let band = null;
  const move = (ev) => {
    if (!band && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
    const lr = lanes.getBoundingClientRect();
    if (!band) { band = h('div', { class: 'sel-band' }); lanes.append(band); }
    const l = Math.min(x0, ev.clientX), r = Math.max(x0, ev.clientX), t = Math.min(y0, ev.clientY), b = Math.max(y0, ev.clientY);
    Object.assign(band.style, { left: l - lr.left + 'px', top: t - lr.top + 'px', width: r - l + 'px', height: b - t + 'px' });
    const ids = new Set(base);
    for (const el of $$('.lane .clip[data-id]')) {
      const cr = el.getBoundingClientRect();
      if (cr.right > l && cr.left < r && cr.bottom > t && cr.top < b) ids.add(el.dataset.id);
    }
    setSel([...ids]);
  };
  const up = (ev) => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    if (band) { band.remove(); return; }
    if (!base.size) setSel([]);
    seekFromEvent(ev);
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
}

// ---------- Kopyala / kes / yapıştır / çoğalt ----------
S.clipboard = null;
function grabSel() {
  const items = selIds().map(clipLoc).filter(Boolean);
  if (!items.length) { toast('Önce bir klip seç'); return null; }
  const t0 = Math.min(...items.map(({ c }) => c.start));
  const end = Math.max(...items.map(({ c }) => c.start + c.length));
  return { t0, span: end - t0, clips: items.map(({ t, c }) => ({ trackId: t.id, file: c.file, name: c.name, offset: c.offset, length: c.length, fadeIn: c.fadeIn, fadeOut: c.fadeOut, gain: c.gain, muted: c.muted, rel: c.start - t0 })) };
}
function copyClips(cut = false) {
  const g = grabSel();
  if (!g) return;
  S.clipboard = g;
  if (cut) { cmd({ cmd: 'removeClips', ids: selIds() }); setSel([]); }
  toast(`${g.clips.length} klip ${cut ? 'kesildi' : 'kopyalandı'} · yapıştırmak için çizgiyi götür, ${fmtKey('Mod+V')}`);
}
function placeClips(g, at) {
  const ids = new Set(tracks().map((t) => t.id));
  const fallback = selTrack()?.id;
  const clips = g.clips.map(({ rel, ...x }) => ({ ...x, trackId: ids.has(x.trackId) ? x.trackId : fallback, start: at + rel })).filter((x) => x.trackId);
  if (clips.length) cmd({ cmd: 'addClips', clips });
}
function pasteClips() {
  if (!S.clipboard) { toast('Pano boş: önce bir klip kopyala'); return; }
  placeClips(S.clipboard, snapTime(curPos()));
}
function duplicateClips() {
  const g = grabSel();
  if (!g) return;
  let at = g.t0 + g.span;
  if (proj().snap) at = Math.ceil((at - 0.001) / beatLen()) * beatLen();
  placeClips(g, at);
}
S.on.clipsAdded = (m) => { if (m.ids?.length) { S.selectedClip = m.ids[m.ids.length - 1]; S.sel = new Set(m.ids); markSel(); } };

// ---------- Klip gain ----------
function decorateClip(el) {
  if (el.querySelector('.gain-h')) return;
  const loc = clipLoc(el.dataset.id);
  if (!loc) return;
  const { t, c } = loc;
  el.classList.toggle('comp', !!c.src);
  const g = c.gain || 0;
  const lbl = h('span', {}, g ? dbFmt(g) : '0 dB');
  const hd = h('div', { class: 'gain-h' + (g ? ' set' : ''), title: 'Klip ses seviyesi — yukarı/aşağı sürükle (Shift: ince) · çift tık: 0 dB' }, h('i'), lbl);
  el.append(hd);
  hd.addEventListener('dblclick', (e) => { e.stopPropagation(); cmd({ cmd: 'clipGain', id: c.id, gain: 0 }); });
  hd.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    if (!S.sel.has(c.id)) setSel([c.id]);
    const y0 = e.clientY, g0 = c.gain || 0;
    let v = g0, raf = 0;
    const cv = el.querySelector('canvas:not(.live)');
    S.drag = { id: c.id };
    hd.classList.add('drag');
    const move = (ev) => {
      v = Math.max(-40, Math.min(24, g0 + (y0 - ev.clientY) * (ev.shiftKey ? 0.02 : 0.15)));
      v = Math.round(v * 10) / 10;
      lbl.textContent = dbFmt(v);
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; drawWave(cv, t, { ...c, gain: v }); });
    };
    const up = () => {
      window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
      S.drag = null; hd.classList.remove('drag');
      if (Math.abs(v - g0) > 0.01) cmd({ cmd: 'clipGain', id: c.id, gain: v });
    };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  });
}
function normalizeSel(target = -1) {
  const ids = selIds();
  if (!ids.length) { toast('Önce bir klip seç'); return; }
  cmd({ cmd: 'normalizeClips', ids, target });
}
async function clipGainDialog() {
  const ids = selIds();
  if (!ids.length) return;
  const cur = clipLoc(ids[0])?.c.gain || 0;
  const v = await askText(`Klip ses seviyesi (dB)${ids.length > 1 ? ` · ${ids.length} klip` : ''}`, String(cur));
  if (v == null) return;
  const n = parseFloat(v.replace(',', '.').replace('−', '-'));
  if (isNaN(n)) return;
  ids.forEach((id) => cmd({ cmd: 'clipGain', id, gain: Math.max(-40, Math.min(24, n)) }));
}

// ---------- İşaretler (marker) ----------
const markers = () => [...(proj().markers || [])].sort((a, b) => a.t - b.t);
function drawMarkers() {
  const r = $('#ruler');
  $$('.marker', r).forEach((x) => x.remove());
  let shade = $('#markerLines');
  if (!shade) { shade = h('div', { id: 'markerLines', class: 'marker-lines' }); }
  if (shade.parentElement !== $('#timeline')) $('#timeline').append(shade);
  shade.style.height = $('#lanes').offsetHeight + 'px';
  const lines = [];
  for (const [i, m] of markers().entries()) {
    const el = h('div', { class: 'marker', style: { left: m.t * S.pps + 'px' }, title: `${m.name} — tıkla: git · sürükle: taşı · çift tık: ad · sağ tık: sil` },
      h('b', {}, String(i + 1)), h('span', {}, m.name));
    el.addEventListener('mousedown', (e) => markerDrag(e, m, el));
    el.addEventListener('dblclick', async (e) => { e.stopPropagation(); const n = await askText('İşaret adı', m.name); if (n) cmd({ cmd: 'updateMarker', id: m.id, name: n }); });
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault(); e.stopPropagation();
      openMenu($('#clipMenu'), e.clientX, e.clientY, [
        { label: 'Buraya git', run: () => cmd({ cmd: 'seek', pos: m.t }) },
        { label: 'Adını değiştir…', run: async () => { const n = await askText('İşaret adı', m.name); if (n) cmd({ cmd: 'updateMarker', id: m.id, name: n }); } },
        { label: 'Döngüyü bu bölüme ayarla', run: () => { const nx = markers().find((x) => x.t > m.t + 0.01); setP({ loopStart: m.t, loopEnd: nx ? nx.t : songEnd(), loopOn: true }); } },
        '-',
        { label: 'Sil', run: () => cmd({ cmd: 'removeMarker', id: m.id }) },
      ]);
    });
    r.append(el);
    lines.push(h('i', { style: { left: m.t * S.pps + 'px' } }));
  }
  shade.replaceChildren(...lines);
}
function markerDrag(e, m, el) {
  if (e.button !== 0) return;
  e.preventDefault(); e.stopPropagation();
  const x0 = e.clientX;
  let t = m.t, moved = false;
  const move = (ev) => {
    if (Math.abs(ev.clientX - x0) > 3) moved = true;
    if (!moved) return;
    t = Math.max(0, snapTime(m.t + (ev.clientX - x0) / S.pps, ev));
    el.style.left = t * S.pps + 'px';
  };
  const up = () => {
    window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
    if (moved) { m.t = t; cmd({ cmd: 'updateMarker', id: m.id, t }); } else cmd({ cmd: 'seek', pos: m.t });
  };
  window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
}
function gotoMarker(dir) {
  const p = curPos();
  const ms = markers();
  const m = dir > 0 ? ms.find((x) => x.t > p + 0.05) : [...ms].reverse().find((x) => x.t < p - 0.25);
  cmd({ cmd: 'seek', pos: m ? m.t : dir > 0 ? songEnd() : 0 });
}
const gotoMarkerN = (n) => () => { const m = markers()[n - 1]; if (m) cmd({ cmd: 'seek', pos: m.t }); else toast(`${n}. işaret yok · ${fmtKey('N')} ile işaret koy`); };

// ---------- Take seçici (comping) ----------
const CP = { tid: null };
function openComp(tid) {
  tid = tid ?? selTrack()?.id;
  if (!tid) return;
  CP.tid = tid;
  let p = $('#compPanel');
  if (!p) {
    p = h('div', { id: 'compPanel', class: 'comp-panel' });
    document.body.append(p);
  }
  p.hidden = false;
  CP.sig = '';
  renderComp();
}
function closeComp() { CP.tid = null; $('#compPanel')?.remove(); }
function renderComp() {
  const p = $('#compPanel');
  if (!p || !CP.tid) return;
  const t = trackOf(CP.tid);
  if (!t) { closeComp(); return; }
  const takes = t.clips.filter((c) => !c.src);
  const comps = t.clips.filter((c) => c.src);
  const width = parseFloat($('#lanes').style.width) || 2000;
  const sig = JSON.stringify([S.pps, width, takes.map((c) => [c.id, c.start, c.length, c.offset, c.name, c.gain]), comps.map((c) => [c.src, c.start, c.length])]);
  if (sig === CP.sig) return;
  CP.sig = sig;
  const rows = takes.map((c, i) => {
    const cv = h('canvas');
    const used = comps.filter((x) => x.src === c.id);
    const clip = h('div', { class: 'cp-take', style: { left: c.start * S.pps + 'px', width: Math.max(2, c.length * S.pps) + 'px', '--c': t.color } }, cv,
      ...used.map((u) => h('div', { class: 'cp-used', style: { left: (u.start - c.start) * S.pps + 'px', width: u.length * S.pps + 'px' } })));
    const row = h('div', { class: 'cp-row' }, clip);
    row.addEventListener('mousedown', (e) => compDrag(e, row, t, c));
    requestAnimationFrame(() => drawWave(cv, t, c));
    return [h('div', { class: 'cp-name' + (used.length ? ' used' : ''), title: c.name }, h('b', {}, `TAKE ${i + 1}`), h('span', {}, c.name)), row];
  });
  const body = h('div', { class: 'cp-body' }, h('div', { class: 'cp-rows', style: { width: width + 'px' } }, ...rows.map((r) => r[1])));
  body.addEventListener('scroll', () => { if (CP.syncing) return; CP.syncing = true; $('#timeline').scrollLeft = body.scrollLeft; CP.syncing = false; });
  p.replaceChildren(
    h('div', { class: 'cp-head' },
      h('span', { class: 'cp-title' }, 'TAKE SEÇİCİ'),
      h('span', { class: 'cp-track', style: { '--c': t.color } }, t.name),
      h('span', { class: 'cp-hint' }, takes.length < 2 ? 'Bu kanalda tek take var. Aynı yere tekrar kayıt alınca take\'ler burada alt alta dizilir.' : 'Bir take\'in üstünde sürükle: o bölüm duyulur · tıkla: take\'in tamamı · altın: seçili bölümler'),
      h('button', { class: 'btn small', disabled: !comps.length, onclick: () => cmd({ cmd: 'compClear', id: t.id }) }, 'Seçimleri temizle'),
      h('button', { class: 'fxwin-x', title: 'Kapat', onclick: closeComp }, '×')),
    h('div', { class: 'cp-main' }, h('div', { class: 'cp-names' }, ...rows.map((r) => r[0])), body));
  body.scrollLeft = $('#timeline').scrollLeft;
}
function compDrag(e, row, t, take) {
  if (e.button !== 0) return;
  e.preventDefault();
  const rr = () => row.getBoundingClientRect();
  const at = (ev) => Math.max(take.start, Math.min(take.start + take.length, snapTime((ev.clientX - rr().left) / S.pps, ev)));
  const a = at(e);
  let b = a;
  const band = h('div', { class: 'cp-band' });
  row.append(band);
  const draw = () => { band.style.left = Math.min(a, b) * S.pps + 'px'; band.style.width = Math.abs(b - a) * S.pps + 'px'; };
  draw();
  const move = (ev) => { b = at(ev); draw(); };
  const up = () => {
    window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
    band.remove();
    const [x, y] = Math.abs(b - a) * S.pps < 4 ? [take.start, take.start + take.length] : [Math.min(a, b), Math.max(a, b)];
    cmd({ cmd: 'compSelect', trackId: t.id, take: take.id, from: x, to: y });
  };
  window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
}

// ---------- Otomasyon ----------
const AUTO_P = {
  volume: { label: 'Ses (dB)', min: -60, max: 6, fmt: (v) => (v <= -59.9 ? '−∞' : dbFmt(v)), toY: (v) => dbToF(v), fromY: (f) => Math.round(fToDb(f) * 10) / 10, cur: (t) => gainToDb(t.volume) },
  pan: { label: 'Sağ / sol', min: -1, max: 1, fmt: (v) => (Math.abs(v) < 0.01 ? 'Orta' : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`), cur: (t) => t.pan },
  sendRev: { label: 'Reverb gönderimi', min: 0, max: 1, fmt: (v) => `${Math.round(v * 100)}%`, cur: (t) => t.sends?.rev ?? 0 },
  sendDly: { label: 'Delay gönderimi', min: 0, max: 1, fmt: (v) => `${Math.round(v * 100)}%`, cur: (t) => t.sends?.dly ?? 0 },
  reverb: { label: 'Reverb miktarı (insert)', min: 0, max: 100, fmt: (v) => `${Math.round(v)}%`, cur: (t) => t.fx?.reverb.mix ?? 0 },
  delay: { label: 'Delay miktarı (insert)', min: 0, max: 100, fmt: (v) => `${Math.round(v)}%`, cur: (t) => t.fx?.delay.mix ?? 0 },
};
const apToY = (P, v) => (P.toY ? P.toY(v) : (v - P.min) / (P.max - P.min));
const apFromY = (P, f) => { f = Math.max(0, Math.min(1, f)); return P.fromY ? P.fromY(f) : Math.round((P.min + f * (P.max - P.min)) * 1000) / 1000; };
S.autoView = JSON.parse(localStorage.getItem('wsx-auto') || '{}');
const saveAutoView = () => localStorage.setItem('wsx-auto', JSON.stringify(S.autoView));
function toggleAuto(tid, param) {
  tid = tid ?? selTrack()?.id;
  if (!tid) return;
  if (param) S.autoView[tid] = param;
  else if (S.autoView[tid]) delete S.autoView[tid];
  else S.autoView[tid] = 'volume';
  saveAutoView();
  drawAutos();
}
function drawAutos() {
  for (const t of tracks()) {
    const lane = $(`.lane[data-id="${t.id}"]`);
    if (!lane) continue;
    const param = S.autoView[t.id];
    let ov = $('.auto-ov', lane);
    $(`.track[data-id="${t.id}"] .tb.auto`)?.classList.toggle('on', !!param);
    $(`.track[data-id="${t.id}"] .tb.auto`)?.classList.toggle('has', Object.values(t.auto || {}).some((p) => p.length));
    if (!param) { ov?.remove(); continue; }
    if (!ov) { ov = buildAutoOverlay(t); lane.append(ov); }
    ov.draw();
  }
}
function buildAutoOverlay(t0) {
  const tid = t0.id;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'auto-svg');
  const sel = h('select', { class: 'auto-sel', title: 'Hangi ayar otomatik değişsin' }, ...Object.entries(AUTO_P).map(([k, p]) => h('option', { value: k }, p.label)));
  sel.onchange = () => toggleAuto(tid, sel.value);
  const read = h('button', { class: 'auto-read', title: 'Kapalıyken otomasyon yok sayılır, normal ayar çalar' });
  read.onclick = () => { const t = trackOf(tid); t.autoOn = !(t.autoOn ?? true); cmd({ cmd: 'updateTrack', id: tid, autoOn: t.autoOn }); ov.draw(); };
  const clear = h('button', { class: 'auto-clear', title: 'Bu ayarın tüm noktalarını sil' }, 'Temizle');
  clear.onclick = async () => { const p = S.autoView[tid]; if (await askConfirm('Otomasyon silinsin mi?', `${AUTO_P[p].label} için çizilen tüm noktalar silinecek.`, { ok: 'Sil', danger: true })) setAuto(tid, p, []); };
  const tip = h('div', { class: 'auto-tip' });
  const bar = h('div', { class: 'auto-bar' }, h('b', {}, 'OTOMASYON'), sel, read, clear, h('button', { class: 'auto-x', title: 'Otomasyonu gizle', onclick: () => toggleAuto(tid) }, '×'));
  const ov = h('div', { class: 'auto-ov' }, svg, bar, tip);
  const H = () => ov.clientHeight || 92;
  const PAD = 8;
  const yOf = (P, v) => PAD + (1 - apToY(P, v)) * (H() - PAD * 2);
  const vOf = (P, y) => apFromY(P, 1 - (y - PAD) / (H() - PAD * 2));
  const pts = () => (trackOf(tid)?.auto?.[S.autoView[tid]] || []).map((p) => ({ ...p }));
  ov.draw = () => {
    const t = trackOf(tid);
    const param = S.autoView[tid];
    if (!t || !param) return;
    const P = AUTO_P[param];
    if (document.activeElement !== sel) sel.value = param;
    const on = t.autoOn ?? true;
    read.textContent = on ? 'OKUMA: AÇIK' : 'OKUMA: KAPALI';
    read.classList.toggle('on', on);
    ov.classList.toggle('off', !on);
    const ps = pts();
    const W = parseFloat($('#lanes').style.width) || lane().clientWidth;
    svg.setAttribute('width', W); svg.setAttribute('height', H());
    const yc = yOf(P, P.cur(t));
    let d = '';
    if (ps.length) {
      d = `M0 ${yOf(P, ps[0].v)} ` + ps.map((p) => `L${p.t * S.pps} ${yOf(P, p.v)}`).join(' ') + ` L${W} ${yOf(P, ps[ps.length - 1].v)}`;
    }
    svg.innerHTML = (ps.length ? `<path class="auto-fill" d="${d} L${W} ${H()} L0 ${H()} Z"/><path class="auto-line" d="${d}"/>` : `<line class="auto-base" x1="0" x2="${W}" y1="${yc}" y2="${yc}"/>`) +
      ps.map((p, i) => `<circle class="auto-pt" data-i="${i}" cx="${p.t * S.pps}" cy="${yOf(P, p.v)}" r="4.5"/>`).join('');
    clear.disabled = !ps.length;
  };
  const lane = () => ov.parentElement;
  const showTip = (P, p, x, y) => { tip.hidden = false; tip.textContent = `${fmtTime(p.t)} · ${P.fmt(p.v)}`; tip.style.left = x + 10 + 'px'; tip.style.top = Math.max(0, y - 24) + 'px'; };
  ov.addEventListener('mousemove', (e) => {
    if (e.buttons || e.target.closest('.auto-bar')) return;
    const P = AUTO_P[S.autoView[tid]];
    const r = ov.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    showTip(P, { t: x / S.pps, v: vOf(P, y) }, x, y);
  });
  ov.addEventListener('mouseleave', () => (tip.hidden = true));
  ov.addEventListener('dblclick', (e) => {
    const c = e.target.closest('.auto-pt');
    if (!c) return;
    const ps = pts();
    ps.splice(Number(c.dataset.i), 1);
    setAuto(tid, S.autoView[tid], ps);
  });
  ov.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || e.target.closest('.auto-bar')) return;
    e.preventDefault(); e.stopPropagation();
    const param = S.autoView[tid], P = AUTO_P[param];
    const r = ov.getBoundingClientRect();
    let ps = pts();
    let i;
    const c = e.target.closest('.auto-pt');
    if (c && e.altKey) { ps.splice(Number(c.dataset.i), 1); setAuto(tid, param, ps); return; }
    if (c) i = Number(c.dataset.i);
    else {
      const t = snapTime((e.clientX - r.left) / S.pps, e);
      // ilk nokta: önce mevcut değerle başlangıç noktası koy ki çizgi o ana kadar düz kalsın
      const v = vOf(P, e.clientY - r.top);
      ps.push({ t, v });
      ps.sort((a, b) => a.t - b.t);
      i = ps.findIndex((p) => p.t === t && p.v === v);
    }
    const lo = i > 0 ? ps[i - 1].t + 0.005 : 0, hi = i < ps.length - 1 ? ps[i + 1].t - 0.005 : Infinity;
    const write = () => { const t = trackOf(tid); (t.auto ??= {})[param] = ps; ov.draw(); };
    write();
    const move = (ev) => {
      const x = ev.clientX - r.left, y = ev.clientY - r.top;
      ps[i] = { t: Math.max(lo, Math.min(hi, snapTime(x / S.pps, ev))), v: vOf(P, ev.shiftKey ? yOf(P, ps[i].v) : y) };
      showTip(P, ps[i], ps[i].t * S.pps, yOf(P, ps[i].v));
      write();
    };
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); setAuto(tid, param, ps); };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  });
  return ov;
}
function setAuto(tid, param, ps) {
  const t = trackOf(tid);
  if (!t) return;
  (t.auto ??= {})[param] = ps;
  cmd({ cmd: 'setAuto', id: tid, param, points: ps.map((p) => [p.t, p.v]) });
  drawAutos();
}

// ---------- Tempo / tempoya uydurma ----------
function detectTempo(clipId) {
  S.tempoFor = clipId ?? null;
  toast('Tempo dinleniyor…');
  cmd({ cmd: 'detectTempo', id: clipId ?? undefined });
}
S.on.tempoResult = async (m) => {
  if (S.stretchDlg && m.clip && S.stretchDlg.id === m.clip) { S.stretchDlg.setBpm(m.bpm); return; }
  const cur = proj().bpm || 90;
  const yes = await askConfirm(`Tempo: ${m.bpm} BPM`, `Şarkının şu anki temposu ${cur} BPM. Proje temposu ${m.rounded} BPM yapılsın mı? (Izgara ve metronom buna göre ayarlanır.)`, { ok: `${m.rounded} BPM yap` });
  if (yes) setP({ bpm: m.rounded });
};
function stretchDialog() {
  const loc = clipLoc(S.selectedClip);
  if (!loc) { toast('Önce bir klip seç'); return; }
  const { c } = loc;
  const target = proj().bpm || 90;
  const bpmIn = h('input', { type: 'number', class: 'dlg-input', min: 30, max: 300, step: 0.1, value: target });
  const stIn = h('input', { type: 'number', class: 'dlg-input', min: -12, max: 12, step: 1, value: 0 });
  const info = h('p', { class: 'dlg-info' });
  const find = h('button', { class: 'btn small', onclick: () => { find.disabled = true; find.textContent = 'Dinleniyor…'; detectTempo(c.id); } }, '✦ Klibin temposunu bul');
  const upd = () => {
    const src = Number(bpmIn.value) || target, st = Number(stIn.value) || 0;
    const rate = target / src;
    info.textContent = `Hız ×${rate.toFixed(3)} · yeni uzunluk ${fmtTime(c.length / rate)}${st ? ` · ton ${st > 0 ? '+' : ''}${st} yarım ton` : ''}. Orijinal dosya korunur, yeni dosya oluşturulur.`;
  };
  bpmIn.oninput = upd; stIn.oninput = upd; upd();
  const close = () => { wrap.remove(); S.stretchDlg = null; document.removeEventListener('keydown', key, true); };
  const go = () => {
    const src = Number(bpmIn.value) || target, st = Math.round(Number(stIn.value) || 0);
    close();
    cmd({ cmd: 'stretchClip', id: c.id, rate: target / src, semitones: st });
  };
  const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); go(); } };
  const wrap = h('div', { class: 'dlg', onmousedown: (e) => { if (e.target === wrap) close(); } },
    h('div', { class: 'dlg-panel wide' },
      h('h3', {}, 'Tempoya uydur / ton değiştir'),
      h('p', {}, `"${c.name}" — şarkının temposu ${target} BPM.`),
      h('label', { class: 'dlg-field' }, h('span', {}, 'Klibin temposu (BPM)'), h('div', { class: 'dlg-row' }, bpmIn, find)),
      h('label', { class: 'dlg-field' }, h('span', {}, 'Ton (yarım ton, −12…+12)'), stIn),
      info,
      h('div', { class: 'dlg-actions' }, h('button', { class: 'btn', onclick: close }, 'İptal'), h('button', { class: 'btn primary', onclick: go }, 'Uygula'))));
  document.body.append(wrap);
  document.addEventListener('keydown', key, true);
  S.stretchDlg = { id: c.id, setBpm: (b) => { bpmIn.value = b; find.disabled = false; find.textContent = '✦ Klibin temposunu bul'; upd(); } };
  bpmIn.focus(); bpmIn.select();
}

// ---------- Yedekten geri yükle ----------
function openBackups() { cmd({ cmd: 'listBackups' }); }
S.on.backups = (m) => {
  const list = m.list || [];
  const fmtName = (n) => {
    const x = n.replace('yedek_', '').replace('.json', '').split('_');
    if (x.length < 2) return n;
    const [y, mo, d] = x[0].split('-');
    return `${d}.${mo}.${y}  ${x[1].replace(/-/g, ':')}`;
  };
  const close = () => { wrap.remove(); document.removeEventListener('keydown', key, true); };
  const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  const rows = list.length ? list.map((b) => h('div', { class: 'bk-row' },
    h('span', { class: 'bk-date' }, fmtName(b.name)),
    h('span', { class: 'bk-info' }, `${b.tracks} kanal · ${b.clips} klip`),
    h('button', { class: 'btn small', onclick: async () => { close(); if (await askConfirm('Bu yedeğe dönülsün mü?', `${fmtName(b.name)} anındaki hâline döner. Şu anki hâli de önce yedeklenir; ⌘Z ile geri alabilirsin.`, { ok: 'Geri yükle' })) cmd({ cmd: 'restoreBackup', name: b.name }); } }, 'Geri yükle')))
    : [h('p', {}, 'Henüz yedek yok. Çalışırken her 2 dakikada bir otomatik yedek alınır.')];
  const wrap = h('div', { class: 'dlg', onmousedown: (e) => { if (e.target === wrap) close(); } },
    h('div', { class: 'dlg-panel wide' },
      h('h3', {}, 'Yedekten geri yükle'),
      h('p', {}, 'Şarkı her 2 dakikada bir (değişiklik varsa) otomatik yedeklenir; son 60 yedek saklanır.'),
      h('div', { class: 'bk-list' }, ...rows),
      h('div', { class: 'dlg-actions' }, h('button', { class: 'btn', onclick: close }, 'Kapat'))));
  document.body.append(wrap);
  document.addEventListener('keydown', key, true);
};

// ---------- Komutlar (menü + kısayol) ----------
function addActions(afterId, list) {
  const i = ACTIONS.findIndex((a) => a.id === afterId);
  ACTIONS.splice(i < 0 ? ACTIONS.length : i + 1, 0, ...list);
  for (const a of list) ACT[a.id] = a;
}
ACT['edit.delete'].label = 'Seçili klipleri sil';
ACT['edit.delete'].run = () => { const ids = selIds(); if (ids.length) { cmd({ cmd: 'removeClips', ids }); setSel([]); } };
ACT['edit.deselect'].run = () => setSel([]);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && S.sel.size && !S.fxWins?.size && !$('.dlg') && !$('.mb-drop') && !isTyping(e)) setSel([]);
});
addActions('edit.split', [
  { id: 'edit.copy', menu: 'Düzen', sep: true, label: 'Kopyala', keys: ['Mod+C'], run: () => copyClips(false) },
  { id: 'edit.cut', menu: 'Düzen', label: 'Kes', keys: ['Mod+X'], run: () => copyClips(true) },
  { id: 'edit.paste', menu: 'Düzen', label: 'Yapıştır (oynatma çizgisine)', keys: ['Mod+V'], run: pasteClips },
  { id: 'edit.dup', menu: 'Düzen', label: 'Çoğalt (hemen arkasına)', keys: ['Mod+D'], run: duplicateClips },
  { id: 'edit.selAll', menu: 'Düzen', sep: true, label: 'Tüm klipleri seç', keys: ['Mod+A'], run: () => setSel(tracks().flatMap((t) => t.clips.map((c) => c.id))) },
  { id: 'edit.selTrack', menu: 'Düzen', label: 'Kanaldaki tüm klipleri seç', keys: ['Mod+Shift+A'], run: () => { const t = selTrack(); if (t) setSel(t.clips.map((c) => c.id)); } },
]);
addActions('clip.noFades', [
  { id: 'clip.normalize', menu: 'Klip', sep: true, label: 'Normalize et (tepe −1 dB)', keys: ['Mod+Shift+N'], run: () => normalizeSel(-1) },
  { id: 'clip.gain', menu: 'Klip', label: 'Klip ses seviyesi…', keys: [], run: clipGainDialog },
  { id: 'clip.gainReset', menu: 'Klip', label: 'Klip ses seviyesini sıfırla (0 dB)', keys: [], run: () => selIds().forEach((id) => cmd({ cmd: 'clipGain', id, gain: 0 })) },
  { id: 'clip.stretch', menu: 'Klip', sep: true, label: 'Tempoya uydur / ton değiştir…', keys: [], run: stretchDialog },
  { id: 'clip.tempo', menu: 'Klip', label: 'Klibin temposunu bul', keys: [], run: () => { if (S.selectedClip) detectTempo(S.selectedClip); } },
]);
addActions('song.snap', [
  { id: 'song.tempo', menu: 'Şarkı', label: 'Beat\'in temposunu bul', keys: [], run: () => detectTempo(null) },
]);
addActions('song.loopClip', [
  { id: 'song.marker', menu: 'Şarkı', sep: true, label: 'İşaret koy (oynatma çizgisine)', keys: ['N'], run: () => cmd({ cmd: 'addMarker', t: curPos() }) },
  { id: 'song.markerPrev', menu: 'Şarkı', label: 'Önceki işarete git', keys: ['Alt+ArrowLeft'], run: () => gotoMarker(-1) },
  { id: 'song.markerNext', menu: 'Şarkı', label: 'Sonraki işarete git', keys: ['Alt+ArrowRight'], run: () => gotoMarker(1) },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ id: `song.marker${n}`, menu: '', label: `${n}. işarete git`, keys: [String(n)], run: gotoMarkerN(n) })),
]);
addActions('track.delete', [
  { id: 'track.comp', menu: 'Kanal', sep: true, label: 'Take seçici (comping)…', keys: ['Shift+T'], run: () => openComp() },
  { id: 'track.auto', menu: 'Kanal', label: 'Otomasyonu göster / gizle', keys: ['A'], run: () => toggleAuto() },
]);
addActions('file.audio', [
  { id: 'file.backups', menu: 'Dosya', label: 'Yedekten geri yükle…', keys: [], run: openBackups },
]);

// Klibe sağ tık menüsü
clipMenu = function (e, c) {
  if (!S.sel.has(c.id)) setSel([c.id]); else S.selectedClip = c.id;
  const n = S.sel.size;
  const many = n > 1 ? ` (${n} klip)` : '';
  const owner = cur(tracks().find((t) => t.clips.some((x) => x.id === c.id)));
  openMenu($('#clipMenu'), e.clientX, e.clientY, [
    { label: `Kopyala${many}`, run: () => copyClips(false) },
    { label: `Kes${many}`, run: () => copyClips(true) },
    { label: `Çoğalt${many}`, run: duplicateClips },
    ...(S.clipboard ? [{ label: 'Yapıştır (oynatma çizgisine)', run: pasteClips }] : []),
    '-',
    { label: c.muted ? 'Bu take\'i aç' : 'Bu take\'i sustur', run: () => cmd({ cmd: 'updateClip', id: c.id, muted: !c.muted }) },
    { label: 'En üste al (bu take duyulsun)', run: () => cmd({ cmd: 'updateClip', id: c.id, toFront: true, muted: false }) },
    { label: 'Take seçici (comping)…', run: () => openComp(owner.id) },
    { label: 'Adını değiştir…', run: async () => { const v = await askText('Klip adı', c.name); if (v) cmd({ cmd: 'updateClip', id: c.id, name: v }); } },
    { label: 'Oynatma çizgisinden böl (B)', run: () => { S.selectedClip = c.id; splitSelected(); } },
    ...(c.fadeIn || c.fadeOut ? [{ label: 'Fade\'leri kaldır', run: () => cmd({ cmd: 'updateClip', id: c.id, fadeIn: 0, fadeOut: 0 }) }] : []),
    '-',
    { label: `Normalize et (tepe −1 dB)${many}`, run: () => normalizeSel(-1) },
    { label: `Ses seviyesi…${c.gain ? ` (${dbFmt(c.gain)})` : ''}`, run: clipGainDialog },
    { label: 'Tempoya uydur / ton değiştir…', run: stretchDialog },
    '-',
    { label: `Sil${many}`, run: () => ACT['edit.delete'].run() },
    '-',
    ...fxMenuItems(owner),
  ]);
};

// ---------- Çizim kancaları ----------
const _renderTracks2 = renderTracks;
renderTracks = function () {
  _renderTracks2();
  syncSel();
  // kanal başlığına otomasyon düğmesi
  for (const t of tracks()) {
    const fxBtn = $(`.track[data-id="${t.id}"] .tb.fx`);
    if (fxBtn && !fxBtn.previousElementSibling?.classList.contains('auto')) {
      fxBtn.before(h('button', { class: 'tb auto', title: 'Otomasyon (A)', onclick: () => toggleAuto(t.id) }, 'A'));
    }
  }
  $$('.lane .clip[data-id]').forEach(decorateClip);
  markSel();
  drawAutos();
  renderComp();
};
const _drawRuler2 = drawRuler;
drawRuler = function () { _drawRuler2(); drawMarkers(); };

// Kanal satırı boş yere tıklanınca: çizgi + kutu seçimi (app.js'teki eski davranışın yerine)
window.addEventListener('mousedown', (e) => {
  const lane = e.target.classList?.contains('lane') ? e.target : null;
  if (!lane || e.button !== 0) return;
  e.stopPropagation();
  laneDown({ target: lane, currentTarget: lane, button: 0, clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey, metaKey: e.metaKey });
}, true);

// Take seçici, zaman çizelgesiyle birlikte kaysın
window.addEventListener('DOMContentLoaded', () => {
  $('#timeline').addEventListener('scroll', () => {
    const b = $('#compPanel .cp-body');
    if (b && !CP.syncing) { CP.syncing = true; b.scrollLeft = $('#timeline').scrollLeft; CP.syncing = false; }
  });
  const sb = $('#sbDevice')?.parentElement;
  if (sb && !$('#sbSel')) sb.append(h('span', { id: 'sbSel', class: 'sb-sel' }));
});
