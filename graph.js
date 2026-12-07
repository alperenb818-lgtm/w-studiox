'use strict';
// Autotune GRAPH modu: kaydın notalarını gösterir, her notayı sürükleyerek hedef perdesini değiştirmeyi sağlar.
// Gri çizgi: özgün perde · altın çizgi: düzeltilmiş perde · bloklar: notalar (altın: otomatik, mavi: elle, kesikli: dokunma)

const GR = { win: null, tid: null, data: null, edits: {}, view: { t0: 0, pps: 120, mid: 55, span: 16 }, drag: null, sel: null, busy: false, pending: false, cut: false, preview: null };

function openGraph(tid) {
  $('#graphWin')?.remove();
  GR.tid = tid; GR.data = null; GR.sel = null; GR.fitted = false; GR.busy = false; GR.pending = false; GR.cut = false;
  GR.edits = JSON.parse(JSON.stringify(trackOf(tid)?.noteEdits || {}));
  const cv = h('canvas', { class: 'gr-canvas' });
  const info = h('div', { class: 'gr-info' }, 'Kayıt analiz ediliyor…');
  const apply = h('span', { class: 'gr-status' }, '');
  const cutBtn = h('button', { class: 'tn-undo gr-cut', title: 'Kesme aracı: notaya tıkla, o noktadan ikiye böl. Kesme çizgisine tıklarsan kesme silinir. (Araç kapalıyken ⌘ + tık da keser)', onclick: () => grCutMode(!GR.cut) }, '✂ Kes');
  const reset = h('button', { class: 'tn-undo', title: 'Elle yapılan tüm değişiklikleri ve kesmeleri sil, her notayı otomatiğe al', onclick: () => { GR.edits = {}; grChanged(); } }, 'Tümünü otomatiğe al');
  const play = h('button', { class: 'tn-undo', title: 'Çal / durdur (Boşluk)', onclick: () => $('#btnPlay')?.click() }, '▶︎ Çal');
  const el = h('div', { class: 'fxwin w-graph on', id: 'graphWin' },
    h('div', { class: 'fxwin-head' },
      h('span', { class: 'fxwin-title' }, 'AUTOTUNE · GRAPH'),
      h('span', { class: 'fxwin-track' }, trackOf(tid)?.name || ''),
      h('button', { class: 'fxwin-x', style: { marginLeft: 'auto' }, title: 'Kapat (Esc)', onclick: () => grClose() }, '×')),
    h('div', { class: 'fxwin-body gr-body' },
      h('div', { class: 'gr-wrap' }, cv),
      h('div', { class: 'gr-bar' }, info, apply, cutBtn, play, reset)),
    h('div', { class: 'fxwin-foot' },
      h('b', {}, 'Sürükle'), ': notayı taşı (anında çalar) · ', h('b', {}, 'çift tık'), ': dokunma / otomatik · ', h('b', {}, '⌘ + tık'), ': kes · ',
      h('b', {}, 'tekerlek'), ': kaydır, ', h('b', {}, '⌘ + tekerlek'), ': yakınlaştır · ', h('b', {}, '⌥'), ' ile sürükle: gam dışına da taşı'));
  GR.win = el; GR.cv = cv; GR.info = info; GR.apply = apply; GR.cutBtn = cutBtn;
  document.body.append(el);
  el.style.left = Math.max(10, (innerWidth - el.offsetWidth) / 2) + 'px';
  el.style.top = Math.max(50, (innerHeight - el.offsetHeight) / 2 - 30) + 'px';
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
  cv.addEventListener('pointerdown', grDown);
  cv.addEventListener('pointermove', grMove);
  cv.addEventListener('pointerup', grUp);
  cv.addEventListener('dblclick', grDbl);
  cv.addEventListener('wheel', grWheel, { passive: false });
  cmd({ cmd: 'tuneNotes', id: tid });
  grLoop();
}

S.on.tuneNotes = (m) => {
  if (m.id !== GR.tid || !GR.win?.isConnected) return;
  GR.data = m.files;
  // ilk açılışta görünümü notalara göre ayarla
  const all = grNotes();
  if (all.length && !GR.fitted) {
    GR.fitted = true;
    const ps = all.map((n) => n.c).sort((a, b) => a - b);
    GR.view.mid = ps[Math.floor(ps.length / 2)];
    GR.view.span = Math.max(14, Math.min(30, ps[ps.length - 1] - ps[0] + 6));
    GR.view.t0 = Math.max(0, all[0].T - 0.5);
  }
  GR.busy = false;
  grRelabel();
};
S.on.pitchFixed = ((prev) => (m) => {
  prev?.(m);
  if (m.id !== GR.tid) return;
  GR.busy = false;
  if (GR.pending) { GR.pending = false; grSend(); return; }   // bu arada yeni değişiklik geldi: sonuncusunu uygula
  if (GR.preview && m.live) {
    const p = GR.preview; GR.preview = null;
    if (!S.base?.playing) {
      cmd({ cmd: 'play', from: Math.max(0, p.from) });
      clearTimeout(GR.stopT);
      GR.stopT = setTimeout(() => { if (S.base?.playing) cmd({ cmd: 'stop' }); }, (p.to - p.from) * 1000 + 120);
    }
  }
  if (GR.win?.isConnected) { cmd({ cmd: 'tuneNotes', id: GR.tid }); grStatus(); }
})(S.on.pitchFixed);

// Dosya zamanını şarkı zamanına çevir (klipler üzerinden). Görünen her notaya şarkı zamanı T eklenir.
function grNotes() {
  const t = trackOf(GR.tid);
  if (!GR.data || !t) return [];
  const out = [];
  for (const f of GR.data) {
    const clips = t.clips.filter((c) => (c.orig || c.file) === f.file && !c.muted);
    for (const c of clips) {
      for (const n of f.notes) {
        if (n.e <= c.offset || n.s >= c.offset + c.length) continue;
        out.push({ ...n, file: f.file, T: c.start + (n.s - c.offset), E: c.start + (n.e - c.offset) });
      }
    }
  }
  return out.sort((a, b) => a.T - b.T);
}

const grEdit = (n) => (GR.edits[n.file] || []).find((e) => !e.cut && Math.abs(e.s - n.s) < 0.04);
function grSetEdit(n, v) {
  const list = (GR.edits[n.file] ||= []);
  const i = list.findIndex((e) => !e.cut && Math.abs(e.s - n.s) < 0.04);
  if (i >= 0) list.splice(i, 1);
  if (v) list.push({ s: n.s, ...v });
  grStatus();
}
// notanın şu anki hedefi (düzenlemeler dahil)
function grTarget(n) {
  const e = grEdit(n);
  if (e?.keep) return null;
  return e?.t ?? n.a;
}
// durum yazısı: değişiklikler her zaman anında uygulanır ve kaydedilir
function grStatus() {
  if (!GR.apply) return;
  const fixed = trackOf(GR.tid)?.clips.some((c) => c.orig);
  GR.apply.textContent = GR.busy ? 'Uygulanıyor…' : fixed ? '✓ Kaydedildi' : '';
  GR.apply.classList.toggle('busy', GR.busy);
}
function grRelabel() {
  const ns = grNotes();
  const off = ns.filter((n) => { const t = grTarget(n); return t != null && Math.abs(n.c - t) > 0.15; }).length;
  const ed = ns.filter((n) => grEdit(n)).length;
  const fixed = trackOf(GR.tid)?.clips.some((c) => c.orig);
  GR.info.textContent = !GR.data ? 'Kayıt analiz ediliyor…' : !ns.length ? 'Bu kanalda şarkı söylenen nota bulunamadı'
    : fixed ? `${ns.length} nota · ${off} kayık nota hedefine oturtuldu${ed ? ` · ${ed} elle düzenlendi` : ''} · kayıt düzeltilmiş halde çalıyor`
      : `${ns.length} nota · ${off} tanesi 15 centten fazla kayık${ed ? ` · ${ed} elle düzenlendi` : ''} · henüz uygulanmadı`;
  grStatus();
}
// her değişiklikte: motora gönder (kayıt yeniden çizilir, proje kaydedilir), çalmıyorsa o yeri dinlet
function grChanged(preview) {
  grRelabel();
  if (preview) GR.preview = preview;
  if (GR.busy) { GR.pending = true; return; }
  grSend();
}
function grSend() {
  GR.busy = true; grStatus();
  const edits = Object.fromEntries(Object.entries(GR.edits).filter(([, v]) => v.length));
  cmd({ cmd: 'fixPitch', id: GR.tid, edits, live: true });
}
function grClose() {
  clearTimeout(GR.stopT);
  GR.win?.remove();
}
function grCutMode(on) {
  GR.cut = on;
  GR.cutBtn?.classList.toggle('on', on);
  if (GR.cv) GR.cv.style.cursor = on ? 'crosshair' : 'default';
}
const grCuts = (file) => (GR.edits[file] || []).filter((e) => e.cut);
// şarkı zamanındaki x'e göre kesme ekle / var olan kesmeyi sil
function grCutAt(n, x) {
  const t = grT(x);
  const fs = Math.round((n.s + (t - n.T)) * 1000) / 1000;
  const list = (GR.edits[n.file] ||= []);
  const near = list.findIndex((e) => e.cut && Math.abs(grX(n.T + (e.s - n.s)) - x) < 5);
  if (near >= 0) list.splice(near, 1);
  else {
    if (fs - n.s < 0.07 || n.e - fs < 0.07) { toast('Notanın kenarına çok yakın, biraz daha içeriden kes'); return; }
    list.push({ s: fs, cut: true });
  }
  grChanged({ from: n.T - 0.3, to: n.E + 0.4 });
}
// var olan kesme çizgisine tıklandı mı
function grCutHit(x) {
  const t = trackOf(GR.tid);
  if (!t) return null;
  for (const [file, list] of Object.entries(GR.edits)) {
    for (const e of list.filter((e) => e.cut)) {
      for (const c of t.clips.filter((c) => (c.orig || c.file) === file && !c.muted)) {
        const T = c.start + (e.s - c.offset);
        if (Math.abs(grX(T) - x) < 5) return { file, e };
      }
    }
  }
  return null;
}

// ---- Koordinatlar ----
const grX = (t) => (t - GR.view.t0) * GR.view.pps + 46;
const grT = (x) => (x - 46) / GR.view.pps + GR.view.t0;
const grY = (m, H) => H / 2 - (m - GR.view.mid) * (H / GR.view.span);
const grM = (y, H) => GR.view.mid + (H / 2 - y) / (H / GR.view.span);

function grHit(e) {
  const r = GR.cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, H = r.height;
  const rowH = H / GR.view.span;
  for (const n of grNotes()) {
    const tg = grTarget(n) ?? n.c;
    const x0 = grX(n.T), x1 = grX(n.E);
    if (x < x0 - 2 || x > x1 + 2) continue;
    for (const m of [tg, n.c]) if (Math.abs(y - grY(m, H)) < Math.max(7, rowH * 0.45)) return n;
  }
  return null;
}
function grDown(e) {
  const n = grHit(e);
  const r = GR.cv.getBoundingClientRect();
  if ((GR.cut || e.metaKey) && e.clientY - r.top >= 18) {
    const ch = grCutHit(e.clientX - r.left);
    if (ch) { GR.edits[ch.file] = GR.edits[ch.file].filter((x) => x !== ch.e); grChanged(); return; }
    if (n) grCutAt(n, e.clientX - r.left);
    return;
  }
  if (!n) {
    if (e.clientY - r.top < 18) { const t = Math.max(0, grT(e.clientX - r.left)); cmd({ cmd: 'seek', pos: t }); }
    GR.sel = null; return;
  }
  GR.sel = n;
  GR.cv.setPointerCapture(e.pointerId);
  GR.drag = { n, y0: e.clientY, m0: grTarget(n) ?? n.c, moved: false };
}
function grMove(e) {
  const r = GR.cv.getBoundingClientRect();
  if (!GR.drag) { GR.cv.style.cursor = GR.cut || e.metaKey ? 'crosshair' : grHit(e) ? 'ns-resize' : e.clientY - r.top < 18 ? 'pointer' : 'default'; return; }
  const d = GR.drag;
  const dm = -(e.clientY - d.y0) / (r.height / GR.view.span);
  if (Math.abs(dm) < 0.3 && !d.moved) return;
  d.moved = true;
  const t = trackOf(GR.tid)?.fx?.tune;
  const ref = 1200 * Math.log2((t?.detune || 440) / 440) / 100;
  let m = Math.round(d.m0 + dm - ref) + ref;
  if (!e.altKey && t) {
    // gamdaki en yakın notaya yapış
    const mask = tuneMask(t);
    let best = m, bd = 99;
    for (let k = -6; k <= 6; k++) {
      const c = Math.round(d.m0 + dm - ref) + k;
      if (mask[((c % 12) + 12) % 12] === 1 && Math.abs(c + ref - (d.m0 + dm)) < bd) { bd = Math.abs(c + ref - (d.m0 + dm)); best = c + ref; }
    }
    m = best;
  }
  d.cur = m;
}
function grUp() {
  const d = GR.drag;
  GR.drag = null;
  if (!d?.moved || d.cur == null) return;
  if (Math.abs(d.cur - d.n.a) < 0.01) grSetEdit(d.n, null);
  else grSetEdit(d.n, { t: Math.round(d.cur * 100) / 100 });
  grChanged({ from: d.n.T - 0.3, to: d.n.E + 0.4 });
}
function grDbl(e) {
  const n = grHit(e);
  if (!n) return;
  const ed = grEdit(n);
  grSetEdit(n, ed?.keep ? null : { keep: true });
  grChanged({ from: n.T - 0.3, to: n.E + 0.4 });
}
function grWheel(e) {
  e.preventDefault();
  const r = GR.cv.getBoundingClientRect();
  if (e.metaKey || e.ctrlKey) {
    const t = grT(e.clientX - r.left);
    GR.view.pps = Math.max(15, Math.min(1200, GR.view.pps * Math.exp(-e.deltaY * 0.004)));
    GR.view.t0 = Math.max(0, t - (e.clientX - r.left - 46) / GR.view.pps);
  } else if (e.shiftKey) {
    GR.view.mid += e.deltaY * 0.02;
  } else {
    GR.view.t0 = Math.max(0, GR.view.t0 + (e.deltaX || e.deltaY) / GR.view.pps);
    if (!e.deltaX) GR.view.mid += 0; // dikey kaydırma: shift
  }
}

// ---- Çizim ----
function grLoop() {
  if (!GR.win?.isConnected) return;
  requestAnimationFrame(grLoop);
  const cv = GR.cv, W = cv.clientWidth, H = cv.clientHeight;
  if (!W) return;
  const dpr = devicePixelRatio || 1;
  if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const t = trackOf(GR.tid)?.fx?.tune;
  const mask = t ? tuneMask(t) : Array(12).fill(1);
  const rowH = H / GR.view.span;
  const lo = Math.floor(GR.view.mid - GR.view.span / 2) - 1, hi = Math.ceil(GR.view.mid + GR.view.span / 2) + 1;
  // nota satırları
  for (let m = lo; m <= hi; m++) {
    const y = grY(m, H), pc = ((m % 12) + 12) % 12;
    const inScale = mask[pc] === 1;
    g.fillStyle = inScale ? (pc === t?.key ? 'rgba(224,164,88,.10)' : 'rgba(255,255,255,.035)') : 'rgba(0,0,0,.25)';
    g.fillRect(0, y - rowH / 2, W, rowH);
    g.strokeStyle = 'rgba(255,255,255,.04)';
    g.beginPath(); g.moveTo(0, y + rowH / 2); g.lineTo(W, y + rowH / 2); g.stroke();
    g.fillStyle = inScale ? (pc === t?.key ? '#f2c982' : '#9a9da5') : '#4a4d55';
    g.font = '600 10px ui-monospace, Menlo, monospace';
    if (rowH > 9) g.fillText(noteName(m), 5, y + 3.5);
  }
  // zaman çizgisi
  g.fillStyle = '#0d0e10'; g.fillRect(46, 0, W - 46, 18);
  const tStep = GR.view.pps > 200 ? 0.5 : GR.view.pps > 60 ? 1 : GR.view.pps > 25 ? 5 : 10;
  g.fillStyle = '#6f727b'; g.font = '500 10px ui-monospace, Menlo, monospace';
  for (let s = Math.ceil(grT(46) / tStep) * tStep; grX(s) < W; s += tStep) {
    const x = grX(s);
    g.fillRect(x, 12, 1, 6);
    g.fillText(`${Math.floor(s / 60)}:${(s % 60).toFixed(tStep < 1 ? 1 : 0).padStart(tStep < 1 ? 4 : 2, '0')}`, x + 3, 10);
  }
  g.save(); g.beginPath(); g.rect(46, 18, W - 46, H - 18); g.clip();
  const ns = grNotes();
  const tr = trackOf(GR.tid);
  // perde eğrileri
  if (GR.data && tr) {
    for (const f of GR.data) {
      for (const c of tr.clips.filter((c) => (c.orig || c.file) === f.file && !c.muted)) {
        const i0 = Math.max(0, Math.floor((c.offset + Math.max(0, grT(46) - c.start)) / f.dt));
        const i1 = Math.min(f.curve.length - 1, Math.ceil((c.offset + Math.min(c.length, grT(W) - c.start)) / f.dt));
        for (const [arr, col, lw] of [[f.curve, 'rgba(170,175,185,.55)', 1.2], [f.out, 'rgba(242,201,130,.9)', 1.6]]) {
          if (arr === f.out && !tr.clips.some((x) => x.orig)) continue;
          g.strokeStyle = col; g.lineWidth = lw; g.beginPath();
          let pen = false;
          for (let i = i0; i <= i1; i++) {
            const v = arr[i];
            if (v == null) { pen = false; continue; }
            const x = grX(c.start + i * f.dt - c.offset), y = grY(v, H);
            if (pen) g.lineTo(x, y); else { g.moveTo(x, y); pen = true; }
          }
          g.stroke();
        }
      }
    }
  }
  // notalar
  for (const n of ns) {
    const x0 = grX(n.T), x1 = grX(n.E);
    if (x1 < 46 || x0 > W) continue;
    const e = grEdit(n);
    const tg = GR.drag?.n === n && GR.drag.cur != null ? GR.drag.cur : grTarget(n);
    const yC = grY(n.c, H);
    const bh = Math.max(6, rowH * 0.72);
    // özgün nota yeri (soluk)
    g.fillStyle = 'rgba(160,165,175,.16)';
    rr(g, x0, yC - bh / 2, Math.max(3, x1 - x0), bh, 4); g.fill();
    if (tg == null) {
      g.setLineDash([4, 3]); g.strokeStyle = '#7c7f88'; g.lineWidth = 1.2;
      rr(g, x0, yC - bh / 2, Math.max(3, x1 - x0), bh, 4); g.stroke(); g.setLineDash([]);
      continue;
    }
    const yT = grY(tg, H);
    if (Math.abs(yT - yC) > 2) {
      g.strokeStyle = 'rgba(255,255,255,.25)'; g.lineWidth = 1;
      g.beginPath(); g.moveTo((x0 + x1) / 2, yC); g.lineTo((x0 + x1) / 2, yT); g.stroke();
    }
    const manual = !!e?.t || (GR.drag?.n === n && GR.drag.cur != null);
    g.fillStyle = manual ? 'rgba(122,168,230,.85)' : 'rgba(224,164,88,.8)';
    rr(g, x0, yT - bh / 2, Math.max(3, x1 - x0), bh, 4); g.fill();
    if (GR.sel === n) { g.strokeStyle = '#fff'; g.lineWidth = 1.5; rr(g, x0, yT - bh / 2, Math.max(3, x1 - x0), bh, 4); g.stroke(); }
    const dev = Math.round((n.c - tg) * 100);
    if (x1 - x0 > 34 && Math.abs(dev) >= 5) {
      g.fillStyle = 'rgba(20,20,22,.9)'; g.font = '600 9px ui-monospace, Menlo, monospace';
      g.fillText(`${dev > 0 ? '+' : ''}${dev}`, x0 + 4, yT + 3);
    }
  }
  // kesme çizgileri
  if (tr) {
    g.strokeStyle = '#ff8a5c'; g.lineWidth = 1.5; g.setLineDash([3, 3]);
    for (const [file, list] of Object.entries(GR.edits)) {
      for (const e of list.filter((e) => e.cut)) {
        for (const c of tr.clips.filter((c) => (c.orig || c.file) === file && !c.muted)) {
          const x = grX(c.start + (e.s - c.offset));
          if (x < 46 || x > W) continue;
          g.beginPath(); g.moveTo(x, 18); g.lineTo(x, H); g.stroke();
        }
      }
    }
    g.setLineDash([]);
  }
  // çalma imleci
  const pos = S.base ? (S.base.playing ? S.base.pos + (performance.now() - S.base.t) / 1000 : S.base.pos) : 0;
  const px = grX(pos);
  if (px > 46 && px < W) { g.fillStyle = '#e5484d'; g.fillRect(px, 0, 1.5, H); }
  if (S.base?.playing && (px > W - 40 || px < 46)) GR.view.t0 = Math.max(0, pos - 1);
  g.restore();
  if (!GR.data) { g.fillStyle = '#9a9da5'; g.font = '500 13px system-ui'; g.fillText('Notalar çıkarılıyor…', W / 2 - 60, H / 2); }
}
function rr(g, x, y, w, hh, r) {
  r = Math.min(r, w / 2, hh / 2);
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + hh, r); g.arcTo(x + w, y + hh, x, y + hh, r);
  g.arcTo(x, y + hh, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
