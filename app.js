'use strict';
// Stüdyo arayüzü. Ses motoru yerelde çalışır; burası sadece kontrol ve görüntü.

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const h = (tag, props = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') el.className = v;
    else if (k === 'style') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (v !== undefined && v !== null && v !== false) el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null) el.append(c);
  return el;
};

const S = {
  st: null,            // motorun son durumu
  devices: [],
  pps: 40,             // saniye başına piksel
  base: { pos: 0, t: performance.now(), playing: false },
  recSec: 0,
  recStart: 0,
  wasRecording: false,
  selectedClip: null,
  peaks: new Map(),    // dosya -> {rate, peaks} | 'loading'
  sig: '',
  drag: null,
  exportFmt: 'wav',
  lv: {},             // gösterge seviyeleri (dB), anında yükselir yavaş iner
  lvT: performance.now(),
  livePeaks: [],       // kayıt sırasında gelen dalga değerleri (200/sn)
  liveDrawn: 0,        // canlı tuvalde çizilmiş piksel sayısı
};

const cmd = (o) => fetch('/api/cmd', { method: 'POST', body: JSON.stringify(o) });

// ---------- Yardımcılar ----------
const fmtTime = (s) => {
  s = Math.max(0, s);
  const m = Math.floor(s / 60), r = s - m * 60;
  return `${String(m).padStart(2, '0')}:${r.toFixed(1).padStart(4, '0')}`;
};
const gainToDb = (g) => (g <= 0.001 ? -60 : 20 * Math.log10(g));
const dbToGain = (db) => (db <= -59.9 ? 0 : Math.pow(10, db / 20));
const dbText = (db) => (db <= -59.9 ? '−∞' : `${db > 0 ? '+' : ''}${db.toFixed(1)}`);
const meterFrac = (p) => (p <= 0.0001 ? 0 : Math.max(0, Math.min(1, (20 * Math.log10(p) + 60) / 60)));
const setMeterH = (el, vals) => {
  if (!el) return;
  const bars = el.children;
  for (let i = 0; i < bars.length; i++) {
    const v = vals[Math.min(i, vals.length - 1)] ?? 0;
    bars[i].style.clipPath = `inset(0 ${100 - meterFrac(v) * 100}% 0 0)`;
  }
};
const setMeterV = (el, v) => { if (el) el.firstElementChild.style.clipPath = `inset(${100 - meterFrac(v) * 100}% 0 0 0)`; };
const isTyping = (e) => ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName) && e.target.type !== 'range' && e.target.type !== 'checkbox';
const tracks = () => S.st?.project?.tracks ?? [];
const songEnd = () => Math.max(0, ...tracks().flatMap((t) => t.clips.map((c) => c.start + c.length)));

function toast(message, level = 'info', actions = []) {
  const el = h('div', { class: `toast ${level}` }, h('span', {}, message), ...actions);
  $('#toasts').append(el);
  setTimeout(() => el.remove(), level === 'error' ? 8000 : actions.length ? 12000 : 4000);
}

// ---------- Motor bağlantısı ----------
function connect() {
  const es = new EventSource('/events');
  es.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    switch (m.type) {
      case 'state': onState(m); break;
      case 'devices': S.devices = m.devices; renderSettings(); break;
      case 'tick': onTick(m); break;
      case 'toast': toast(m.message, m.level); break;
      case 'exportDone': onExportDone(m); break;
      case 'autoMasterDone': onAutoMasterDone(m); break;
      case 'latencyResult': onLatencyResult(m); break;
      default: S.on?.[m.type]?.(m); break;
      case 'projectSaved': toast(`Proje kaydedildi: ${m.path}`, 'info', [h('button', { onclick: () => reveal(m.path) }, 'Tekrar indir')]); break;
    }
  };
  es.onerror = () => { $('#sbDevice').textContent = 'Bağlantı koptu, yeniden bağlanıyor…'; };
}

function onState(m) {
  const prevRec = S.st?.transport?.recording;
  S.st = m;
  const tr = m.transport;
  if (tr.recording && !prevRec) { S.recStart = tr.recStart ?? tr.position; S.recSec = 0; S.livePeaks = []; S.liveDrawn = 0; }
  if (!tr.recording) S.recSec = 0;
  S.base = { pos: tr.position, t: performance.now(), playing: tr.playing };
  render();
}

function onTick(m) {
  S.base = { pos: m.pos, t: performance.now(), playing: m.playing };
  if (m.recording) {
    S.recSec = m.recSec;
    if (m.recPeaks?.length) for (const v of m.recPeaks) S.livePeaks.push(v);
  }
  S.gr = m.gr || {};
  S.loud = m.loud || [];
  m.out.forEach((v, i) => feed('out' + i, v));
  m.in.forEach((v, i) => feed('in' + i, v));
  for (const [id, v] of Object.entries(m.tracks)) feed('tr:' + id, v);
  // kayda hazır kanalın göstergesi mikrofonu da göstersin
  const armed = tracks().find((t) => t.armed);
  if (armed && m.in.length) feed('tr:' + armed.id, Math.max(...m.in));
}

// ---------- Göstergeler ----------
function feed(key, v) {
  const db = v > 0.00001 ? 20 * Math.log10(v) : -90;
  if (db > (S.lv[key] ?? -90)) S.lv[key] = db;
}
const lvAmp = (key) => { const db = S.lv[key] ?? -90; return db <= -89 ? 0 : Math.pow(10, db / 20); };
function drawMeters(now) {
  const dt = Math.min(0.1, (now - S.lvT) / 1000);
  S.lvT = now;
  for (const k in S.lv) S.lv[k] = Math.max(-90, S.lv[k] - dt * 26); // saniyede 26 dB iner
  setMeterH($('#masterMeter'), [lvAmp('out0'), lvAmp('out1')]);
  setMeterH($('#inputMeter'), [lvAmp('in0'), lvAmp('in1') || lvAmp('in0')]);
  for (const t of tracks()) setMeterV($(`.track[data-id="${t.id}"] .meter`), lvAmp('tr:' + t.id));
  $$('.in-row .meter').forEach((el, i) => setMeterH(el, [lvAmp('in' + i)]));
}

// ---------- Çizim ----------
function render() {
  const st = S.st;
  if (!st) return;
  const a = st.audio, lat = a.latency;
  $('#projectName').textContent = st.project.name;
  document.title = `${st.project.name} — W-StudioX`;

  const rt = lat.roundTripMs;
  const badge = $('#latencyBadge');
  badge.className = 'latency ' + (rt < 12 ? 'good' : rt < 25 ? 'mid' : 'bad');
  $('#latencyText').textContent = a.mode === 'record' ? `Kendini duyma ~${rt.toFixed(1)} ms` : `Miks modu · ${rt.toFixed(0)} ms`;
  const mb = $('#modeBadge');
  mb.textContent = a.mode === 'record' ? 'KAYIT MODU' : 'MİKS MODU';
  mb.className = 'mode ' + a.mode;

  $('#btnPlay').classList.toggle('on', st.transport.playing && !st.transport.recording);
  $('#btnRec').classList.toggle('on', st.transport.recording);
  $('#master').value = st.project.master;

  const d = st.device || {};
  $('#sbDevice').textContent = a.error ? a.error : (d.name ? `Aygıt: ${d.name}` : 'Aygıt yok');
  $('#sbDevice').className = a.error ? 'bad' : '';
  $('#sbFormat').textContent = `${(a.sampleRate / 1000).toFixed(1)} kHz · buffer ${lat.buffer}`;
  const mic = $('#sbMic');
  mic.textContent = a.mic === 'denied' ? 'Mikrofon izni yok' : a.hasInput ? '' : 'Giriş yok';
  mic.className = a.mic === 'denied' || !a.hasInput ? 'bad' : '';

  renderTracks();
  renderSettings();
  renderFX();
  renderEdit();
  renderMaster();
}

function trackSig() {
  const pr = S.st.project;
  return JSON.stringify([S.pps, S.selectedClip, S.st.audio.inputChannels, pr.snap, pr.bpm, pr.beats, tracks().map((t) => [t.id, t.name, t.color, t.clips.map((c) => [c.id, c.start, c.length, c.offset, c.muted, c.name, c.fadeIn, c.fadeOut, c.gain, c.src])])]);
}

function renderTracks() {
  const sig = trackSig();
  const ts = tracks();
  $('#empty').hidden = ts.some((t) => t.clips.length) || ts.length > 1;
  if (sig !== S.sig) {
    S.sig = sig;
    buildTracks();
  }
  updateTrackControls();
  drawRuler();
}

function inputOptions(t) {
  const n = S.st.audio.inputChannels || 0;
  const opts = [];
  for (let i = 0; i < Math.max(n, 1); i++) opts.push(h('option', { value: `${i}:m`, selected: !t.stereo && t.input === i }, `Giriş ${i + 1}`));
  for (let i = 0; i + 1 < n; i += 2) opts.push(h('option', { value: `${i}:s`, selected: t.stereo && t.input === i }, `Giriş ${i + 1}+${i + 2} stereo`));
  return opts;
}

const GRIP = '<svg viewBox="0 0 10 16"><circle cx="2.5" cy="3" r="1.4"/><circle cx="7.5" cy="3" r="1.4"/><circle cx="2.5" cy="8" r="1.4"/><circle cx="7.5" cy="8" r="1.4"/><circle cx="2.5" cy="13" r="1.4"/><circle cx="7.5" cy="13" r="1.4"/></svg>';
const ICON_HP = '<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 0 0-9 9v6a3 3 0 0 0 3 3h2v-8H5v-1a7 7 0 0 1 14 0v1h-3v8h2a3 3 0 0 0 3-3v-6a9 9 0 0 0-9-9z"/></svg>';

function buildTracks() {
  const hdr = $('#trackHeaders'), lanes = $('#lanes');
  hdr.replaceChildren();
  lanes.replaceChildren();
  const width = Math.max((songEnd() + 90) * S.pps, $('#timeline').clientWidth);
  lanes.style.width = width + 'px';
  $('#ruler').style.width = width + 'px';

  for (const t of tracks()) {
    const nameEl = h('div', { class: 'name', title: 'Adını değiştirmek için çift tıkla', ondblclick: () => renameTrack(t, nameEl) }, t.name);
    const head = h('div', { class: 'track', 'data-id': t.id, style: { '--c': t.color } },
      h('div', { class: 'strip', title: 'Sürükleyerek sırala', onmousedown: (e) => startTrackDrag(e, t) }),
      h('div', { class: 'body' },
        h('div', { class: 'row' },
          h('span', { class: 'grip', title: 'Sürükleyerek sırala', html: GRIP, onmousedown: (e) => startTrackDrag(e, t) }),
          nameEl,
          h('button', { class: 'tb arm', title: 'Kayda hazırla', onclick: () => cmd({ cmd: 'updateTrack', id: t.id, armed: !cur(t).armed }) }, 'R'),
          h('button', { class: 'tb mon', title: 'Kendini kulaklıkta duy', html: ICON_HP, onclick: () => cmd({ cmd: 'updateTrack', id: t.id, monitor: !cur(t).monitor }) }),
          h('button', { class: 'tb mute', title: 'Sustur', onclick: () => cmd({ cmd: 'updateTrack', id: t.id, mute: !cur(t).mute }) }, 'M'),
          h('button', { class: 'tb solo', title: 'Solo', onclick: () => cmd({ cmd: 'updateTrack', id: t.id, solo: !cur(t).solo }) }, 'S'),
          h('button', { class: 'tb fx', title: 'Efektler (EQ, kompresör, reverb)', onclick: (e) => { const r = e.currentTarget.getBoundingClientRect(); trackMenu({ preventDefault() {}, clientX: r.left, clientY: r.bottom + 4 }, cur(t)); } }, 'FX'),
          h('button', { class: 'del', title: 'Kanalı sil', onclick: () => deleteTrack(t) }, '×'),
        ),
        h('div', { class: 'row' },
          h('select', { class: 'input-sel', title: 'Ses kartı girişi', onchange: (e) => {
            const [i, m] = e.target.value.split(':');
            cmd({ cmd: 'updateTrack', id: t.id, input: Number(i), stereo: m === 's' });
          } }, inputOptions(t)),
          h('input', { type: 'range', class: 'pan', min: -1, max: 1, step: 0.01, title: 'Sağ/sol (çift tık: orta)',
            oninput: (e) => cmd({ cmd: 'updateTrack', id: t.id, pan: Number(e.target.value) }),
            ondblclick: (e) => { e.target.value = 0; cmd({ cmd: 'updateTrack', id: t.id, pan: 0 }); } }),
        ),
        h('div', { class: 'row' },
          h('input', { type: 'range', class: 'vol', min: -60, max: 6, step: 0.1, title: 'Ses seviyesi (çift tık: 0 dB)',
            oninput: (e) => { const db = Number(e.target.value); e.target.nextSibling.textContent = dbText(db); cmd({ cmd: 'updateTrack', id: t.id, volume: dbToGain(db) }); },
            ondblclick: (e) => { e.target.value = 0; cmd({ cmd: 'updateTrack', id: t.id, volume: 1 }); } }),
          h('span', { class: 'db' }, ''),
        ),
      ),
      h('div', { class: 'meter v' }, h('i')),
    );
    head.addEventListener('contextmenu', (e) => { if (!e.target.closest('input,select')) trackMenu(e, cur(t)); });
    hdr.append(head);

    const lane = h('div', { class: 'lane', 'data-id': t.id, style: laneGridStyle() });
    t.clips.forEach((c, idx) => lane.append(buildClip(t, c, idx)));
    attachDrop(lane, t.id);
    lane.addEventListener('contextmenu', (e) => { if (e.target === lane) trackMenu(e, cur(t)); });
    lane.addEventListener('mousedown', (e) => {
      if (e.target !== lane || e.button !== 0) return;
      S.selectedClip = null; S.sig = '';
      seekFromEvent(e);
      renderTracks();
    });
    lanes.append(lane);
  }
}

function cur(t) { return tracks().find((x) => x.id === t.id) ?? t; }

function updateTrackControls() {
  for (const t of tracks()) {
    const el = $(`.track[data-id="${t.id}"]`);
    if (!el) continue;
    $('.arm', el).classList.toggle('on', t.armed);
    $('.mon', el).classList.toggle('on', t.monitor);
    $('.mute', el).classList.toggle('on', t.mute);
    $('.solo', el).classList.toggle('on', t.solo);
    const fx = t.fx;
    $('.fx', el).classList.toggle('on', !!fx && ['gate', 'tune', 'eq', 'comp', 'deess', 'delay', 'reverb'].some((s) => fx[s]?.on));
    $('.fx', el).classList.toggle('open', hasOpenFX(t.id));
    $(`.lane[data-id="${t.id}"]`)?.classList.toggle('armed', t.armed);
    const vol = $('.vol', el), pan = $('.pan', el), db = gainToDb(t.volume);
    if (document.activeElement !== vol) { vol.value = db; $('.db', el).textContent = dbText(db); }
    if (document.activeElement !== pan) pan.value = t.pan;
    const sel = $('.input-sel', el);
    if (document.activeElement !== sel) sel.value = `${t.input}:${t.stereo ? 's' : 'm'}`;
  }
}

function buildClip(t, c, idx) {
  const el = h('div', {
    class: 'clip' + (c.muted ? ' muted' : '') + (S.selectedClip === c.id ? ' selected' : ''),
    'data-id': c.id,
    style: { '--c': t.color, left: c.start * S.pps + 'px', width: Math.max(2, c.length * S.pps) + 'px', zIndex: c.muted ? 0 : idx + 1 },
  }, h('span', { class: 'label' }, c.name));
  const cv = h('canvas');
  el.append(cv);
  addClipHandles(el, t, c);
  requestAnimationFrame(() => drawWave(cv, t, c));
  el.addEventListener('mousedown', (e) => startClipDrag(e, c, el));
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); clipMenu(e, c); });
  return el;
}

async function loadPeaks(file) {
  const key = file.split('/').pop();
  if (S.peaks.has(key)) return S.peaks.get(key);
  S.peaks.set(key, 'loading');
  for (let i = 0; i < 10; i++) {
    const r = await fetch(`/project/peaks/${encodeURIComponent(key)}.json`);
    if (r.ok) { const d = await r.json(); S.peaks.set(key, d); return d; }
    await new Promise((res) => setTimeout(res, 300));
  }
  S.peaks.delete(key);
  return null;
}

async function drawWave(cv, t, c) {
  const data = await loadPeaks(c.file);
  if (!data || data === 'loading') { setTimeout(() => cv.isConnected && drawWave(cv, t, c), 200); return; }
  const w = Math.min(Math.max(2, Math.round(c.length * S.pps)), 16000);
  const hgt = cv.clientHeight || 60;
  const dpr = window.devicePixelRatio || 1;
  cv.width = w * dpr; cv.height = hgt * dpr;
  const g = cv.getContext('2d');
  g.scale(dpr, dpr);
  g.fillStyle = t.color;
  const { rate, peaks } = data;
  const secPerPx = c.length / w;
  const mid = hgt / 2;
  const gl = Math.pow(10, (c.gain || 0) / 20);
  g.clearRect(0, 0, w, hgt);
  for (let x = 0; x < w; x++) {
    const i0 = Math.floor((c.offset + x * secPerPx) * rate);
    const i1 = Math.max(i0 + 1, Math.floor((c.offset + (x + 1) * secPerPx) * rate));
    let m = 0;
    for (let i = i0; i < i1 && i < peaks.length; i++) if (peaks[i] > m) m = peaks[i];
    const amp = Math.min(mid - 1, (m / 255) * (mid - 1) * gl);
    g.fillRect(x, mid - amp, 1, Math.max(1, amp * 2));
  }
}

function tickStep() {
  const steps = [1, 2, 5, 10, 15, 30, 60, 120];
  return steps.find((s) => s * S.pps >= 70) ?? 120;
}

function drawRuler() {
  const r = $('#ruler');
  const width = parseFloat($('#lanes').style.width) || r.clientWidth;
  const end = width / S.pps;
  const frag = document.createDocumentFragment();
  const pr = S.st?.project;
  if (pr?.snap) {
    // ölçü numaraları (1, 2, 3 …)
    const bar = barLen();
    let every = 1;
    while (bar * every * S.pps < 46) every *= 2;
    for (let i = 0; i * bar <= end; i += every) {
      frag.append(h('div', { class: 'tick bar', style: { left: i * bar * S.pps + 'px' } }, String(i + 1)));
    }
  } else {
    const step = tickStep();
    for (let s = 0; s <= end; s += step) {
      const m = Math.floor(s / 60), sec = s % 60;
      frag.append(h('div', { class: 'tick', style: { left: s * S.pps + 'px' } }, `${m}:${String(sec).padStart(2, '0')}`));
    }
  }
  r.replaceChildren(frag);
  drawLoopRegion();
}

function frame() {
  requestAnimationFrame(frame); // hata olsa bile döngü durmasın
  const now = performance.now();
  drawMeters(now);
  if (typeof drawGR === 'function') drawGR();
  const pos = S.base.playing ? S.base.pos + (now - S.base.t) / 1000 : S.base.pos;
  $('#clock').textContent = fmtTime(pos);
  const ph = $('#playhead');
  const x = pos * S.pps;
  ph.style.left = x + 'px';
  const rec = !!S.st?.transport?.recording;
  ph.classList.toggle('rec', rec);
  ph.style.height = Math.max($('#timeline').scrollHeight, $('#timeline').clientHeight) + 'px';
  const tl = $('#timeline');
  if (S.base.playing && !S.drag && (x > tl.scrollLeft + tl.clientWidth - 80 || x < tl.scrollLeft)) tl.scrollLeft = Math.max(0, x - 120);

  // kayıt sırasında canlı klip
  let live = $('#liveClip');
  const armed = tracks().find((t) => t.armed);
  if (rec && armed) {
    const lane = $(`.lane[data-id="${armed.id}"]`);
    if (lane && (!live || live.parentElement !== lane)) {
      live?.remove();
      live = h('div', { class: 'clip recording', id: 'liveClip', style: { '--c': '#e5484d', zIndex: 99 } },
        h('span', { class: 'label' }, 'Kaydediliyor…'), h('canvas', { class: 'live' }));
      lane.append(live);
      S.liveDrawn = 0;
    }
    if (live) {
      live.style.left = S.recStart * S.pps + 'px';
      live.style.width = Math.max(2, (pos - S.recStart) * S.pps) + 'px';
      drawLive(live.querySelector('canvas'));
    }
  } else live?.remove();
}

// Kayıt sırasında dalgayı sadece yeni gelen kısmı ekleyerek çizer.
function drawLive(cv) {
  const rate = 200;
  const dpr = window.devicePixelRatio || 1;
  const hgt = cv.parentElement.clientHeight - 14;
  const need = Math.ceil((S.livePeaks.length / rate) * S.pps);
  if (cv.width / dpr < need + 2 || cv.height !== Math.round(hgt * dpr)) {
    const w = Math.min(16000, need + 1500);
    cv.width = w * dpr; cv.height = Math.round(hgt * dpr);
    cv.style.width = w + 'px'; cv.style.height = hgt + 'px';
    S.liveDrawn = 0;
  }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#ff6b6f';
  const mid = hgt / 2;
  const perPx = rate / S.pps;
  for (let x = S.liveDrawn; x < need && x < cv.width / dpr; x++) {
    const i0 = Math.floor(x * perPx), i1 = Math.max(i0 + 1, Math.floor((x + 1) * perPx));
    if (i1 > S.livePeaks.length) break;
    let m = 0;
    for (let i = i0; i < i1; i++) if (S.livePeaks[i] > m) m = S.livePeaks[i];
    const amp = (m / 255) * (mid - 1);
    g.fillRect(x, mid - amp, 1, Math.max(1, amp * 2));
    S.liveDrawn = x + 1;
  }
}

// ---------- Etkileşim ----------
function posFromEvent(e) {
  const tl = $('#timeline');
  const rect = tl.getBoundingClientRect();
  return Math.max(0, (e.clientX - rect.left + tl.scrollLeft) / S.pps);
}
function seekFromEvent(e) {
  const p = posFromEvent(e);
  S.base = { ...S.base, pos: p, t: performance.now() };
  cmd({ cmd: 'seek', pos: p });
}

function startClipDrag(e, c, el) {
  if (e.button !== 0) return;
  e.stopPropagation();
  S.selectedClip = c.id;
  $$('.clip.selected').forEach((x) => x.classList.remove('selected'));
  el.classList.add('selected');
  const x0 = e.clientX, start0 = c.start;
  let moved = false;
  S.drag = { id: c.id };
  const move = (ev) => {
    const dx = ev.clientX - x0;
    if (Math.abs(dx) > 3) moved = true;
    if (moved) el.style.left = Math.max(0, snapTime(start0 + dx / S.pps, ev)) * S.pps + 'px';
  };
  const up = (ev) => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    S.drag = null;
    const laneEl = document.elementsFromPoint(ev.clientX, ev.clientY).find((n) => n.classList?.contains('lane'));
    const toTrack = laneEl?.dataset.id;
    const owner = tracks().find((t) => t.clips.some((x) => x.id === c.id));
    if (moved || (toTrack && owner && toTrack !== owner.id)) {
      const start = Math.max(0, snapTime(start0 + (ev.clientX - x0) / S.pps, ev));
      cmd({ cmd: 'updateClip', id: c.id, start, toTrack: toTrack !== owner?.id ? toTrack : undefined });
    } else {
      S.sig = '';
      renderTracks();
    }
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
}

// Sol panelde kanalı tutup yukarı/aşağı sürükleyerek sırasını değiştirir.
function startTrackDrag(e, t) {
  if (e.button !== 0) return;
  e.preventDefault();
  const heads = $$('#trackHeaders .track');
  const lanesEls = $$('#lanes .lane');
  const from = heads.findIndex((el) => el.dataset.id === t.id);
  if (from < 0) return;
  const laneH = heads[from].offsetHeight;
  const y0 = e.clientY;
  let to = from;
  heads[from].classList.add('dragging');
  lanesEls[from]?.classList.add('dragging');
  const move = (ev) => {
    const dy = ev.clientY - y0;
    to = Math.max(0, Math.min(heads.length - 1, Math.round(from + dy / laneH)));
    heads.forEach((el, i) => {
      let off = 0;
      if (i === from) off = dy;
      else if (from < to && i > from && i <= to) off = -laneH;
      else if (from > to && i >= to && i < from) off = laneH;
      el.style.transform = `translateY(${off}px)`;
      if (lanesEls[i]) lanesEls[i].style.transform = `translateY(${off}px)`;
    });
  };
  const up = () => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    if (to !== from) {
      // sunucu cevabı gelene kadar yeni sırada dursun diye yerel durumu da güncelle
      const ts = S.st.project.tracks;
      ts.splice(to, 0, ts.splice(from, 1)[0]);
      cmd({ cmd: 'moveTrack', id: t.id, to });
    }
    S.sig = '';
    renderTracks();
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
}

function closeMenus() { $$('.menu').forEach((m) => (m.hidden = true)); }
function openMenu(menu, x, y, items) {
  closeMenus();
  menu.replaceChildren(...items.map((it) => (it === '-' ? h('hr') : h('button', { class: it.cur ? 'cur' : '', onclick: () => { closeMenus(); it.run(); } }, it.label))));
  menu.hidden = false;
  menu.style.left = Math.min(x, innerWidth - 220) + 'px';
  menu.style.top = Math.min(y, innerHeight - menu.offsetHeight - 10) + 'px';
}

function clipMenu(e, c) {
  S.selectedClip = c.id;
  openMenu($('#clipMenu'), e.clientX, e.clientY, [
    { label: c.muted ? 'Bu take\'i aç' : 'Bu take\'i sustur', run: () => cmd({ cmd: 'updateClip', id: c.id, muted: !c.muted }) },
    { label: 'En üste al (bu take duyulsun)', run: () => cmd({ cmd: 'updateClip', id: c.id, toFront: true, muted: false }) },
    { label: 'Adını değiştir…', run: async () => { const n = await askText('Klip adı', c.name); if (n) cmd({ cmd: 'updateClip', id: c.id, name: n }); } },
    { label: 'Başa (0:00) taşı', run: () => cmd({ cmd: 'updateClip', id: c.id, start: 0 }) },
    { label: 'Oynatma çizgisinden böl (B)', run: () => { S.selectedClip = c.id; splitSelected(); } },
    ...(c.fadeIn || c.fadeOut ? [{ label: 'Fade\'leri kaldır', run: () => cmd({ cmd: 'updateClip', id: c.id, fadeIn: 0, fadeOut: 0 }) }] : []),
    '-',
    { label: 'Sil', run: () => cmd({ cmd: 'removeClip', id: c.id }) },
    '-',
    ...fxMenuItems(cur(tracks().find((t) => t.clips.some((x) => x.id === c.id)))),
  ]);
}

function renameTrack(t, nameEl) {
  const inp = h('input', { type: 'text', value: t.name });
  nameEl.replaceChildren(inp);
  inp.focus(); inp.select();
  const done = (save) => {
    if (save && inp.value.trim() && inp.value !== t.name) cmd({ cmd: 'updateTrack', id: t.id, name: inp.value.trim() });
    else { S.sig = ''; renderTracks(); }
  };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); });
  inp.addEventListener('blur', () => done(true));
}

async function deleteTrack(t) {
  const n = t.clips.length;
  if (n && !(await askConfirm(`"${t.name}" kanalı silinsin mi?`, `${n} klip var. Ses dosyaları diskte kalır.`, { ok: 'Sil', danger: true }))) return;
  cmd({ cmd: 'removeTrack', id: t.id });
}

// Dosya sürükle-bırak ve yükleme
async function upload(file, trackId, start = 0) {
  toast(`Yükleniyor: ${file.name}`);
  const q = new URLSearchParams({ name: file.name, start: String(start) });
  if (trackId) q.set('track', trackId);
  await fetch(`/api/upload?${q}`, { method: 'POST', body: file });
}
function attachDrop(el, trackId) {
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('dragover'); });
  el.addEventListener('dragleave', () => el.classList.remove('dragover'));
  el.addEventListener('drop', async (e) => {
    e.preventDefault(); e.stopPropagation();
    el.classList.remove('dragover');
    const start = trackId ? posFromEvent(e) : 0;
    for (const f of e.dataTransfer.files) await upload(f, trackId, start);
  });
}

// ---------- Ayarlar ----------
const TRANSPORT_TAG = { usb: 'USB', thunderbolt: 'THUNDERBOLT', firewire: 'FIREWIRE', pci: 'PCI', builtin: 'DAHİLİ', virtual: 'SANAL', bluetooth: 'BLUETOOTH', aggregate: 'BİRLEŞİK', other: 'DİĞER' };
const isExt = (d) => !['builtin', 'virtual', 'aggregate', 'other', 'bluetooth'].includes(d.transport);

function segButtons(el, values, current, label, onPick) {
  el.replaceChildren(...values.map((v) => h('button', { class: v === current ? 'on' : '', onclick: () => onPick(v) }, ...label(v))));
}

function renderSettings() {
  const st = S.st;
  if (!st || $('#settings').hidden) return;
  const a = st.audio, lat = a.latency, set = st.settings, curUid = st.device?.uid;
  const devs = [...S.devices].sort((x, y) => isExt(y) - isExt(x));
  const devList = (el, kind, cur, chosen) => {
    const has = (d) => (kind === 'in' ? d.inputs : d.outputs) > 0;
    const curName = cur?.name;
    const autoBtn = h('button', { class: 'device auto' + (!chosen ? ' on' : ''), onclick: () => cmd({ cmd: 'setDevice', kind, uid: null }) },
      h('b', {}, 'Otomatik'),
      h('small', {}, `takılı ses kartını kullanır, yoksa Mac'in kendisini${!chosen && curName ? ` · şu an: ${curName}` : ''}`),
      h('span', { class: 'tag ext' }, 'ÖNERİLEN'));
    el.replaceChildren(autoBtn, ...devs.filter(has).map((d) => h('button', {
      class: 'device' + (chosen && d.uid === cur?.uid ? ' on' : '') + (!chosen && d.uid === cur?.uid ? ' live' : ''),
      onclick: () => cmd({ cmd: 'setDevice', kind, uid: d.uid }) },
      h('b', {}, d.name),
      h('small', {}, kind === 'in' ? `${d.inputs} giriş · ${(d.sampleRate / 1000).toFixed(1)} kHz` : `${d.outputs} çıkış · ${(d.sampleRate / 1000).toFixed(1)} kHz`),
      h('span', { class: 'tag' + (isExt(d) ? ' ext' : '') }, TRANSPORT_TAG[d.transport] ?? d.transport))));
    // seçili aygıt şu an takılı değilse belirt
    if (chosen && !devs.some((d) => d.uid === chosen)) el.append(h('div', { class: 'device-missing' }, 'Seçtiğin aygıt takılı değil — takınca otomatik ona dönülecek. Şimdilik yedek aygıt kullanılıyor.'));
  };
  devList($('#inDeviceList'), 'in', st.inDevice?.uid ? st.inDevice : null, set.inputUID);
  devList($('#outDeviceList'), 'out', st.device?.uid ? st.device : null, set.outputUID);
  $('#autoSwitch').checked = set.autoSwitch;

  $('#latGrid').replaceChildren(
    h('div', {}, h('small', {}, 'Kendini duyma'), h('b', {}, `${lat.roundTripMs.toFixed(1)} ms`)),
    h('div', {}, h('small', {}, 'Giriş'), h('b', {}, `${lat.inputMs.toFixed(1)} ms`)),
    h('div', {}, h('small', {}, 'Çıkış'), h('b', {}, `${lat.outputMs.toFixed(1)} ms`)),
  );
  const ms = (b) => `${((b / a.sampleRate) * 1000).toFixed(1)} ms`;
  segButtons($('#recBufSeg'), [32, 64, 128, 256], set.recordBuffer, (v) => [String(v), h('small', {}, ms(v))], (v) => cmd({ cmd: 'setAudio', recordBuffer: v }));
  segButtons($('#mixBufSeg'), [256, 512, 1024, 2048], set.mixBuffer, (v) => [String(v), h('small', {}, ms(v))], (v) => cmd({ cmd: 'setAudio', mixBuffer: v }));
  segButtons($('#rateSeg'), [44100, 48000], Math.round(a.sampleRate), (v) => [`${(v / 1000).toFixed(1)} kHz`], (v) => cmd({ cmd: 'setAudio', sampleRate: v }));
  const off = $('#latOffset');
  if (document.activeElement !== off) off.value = set.latencyOffsetMs;
  $('#latOffsetVal').textContent = `${Number(off.value) > 0 ? '+' : ''}${Number(off.value).toFixed(1)} ms`;

  const driverMs = Math.max(0, lat.roundTripMs - 2 * lat.bufferMs);
  let note = '';
  if (a.mode === 'mix') note = 'Şu an <b>miks modundasın</b>: buffer büyük, gecikme yüksek ama takılma olmaz. Bir kanalda <b>R</b>\'ye basınca kayıt moduna geçer ve gecikme düşer.';
  else if (lat.roundTripMs >= 12) note = `Ses kartının sürücüsü kendi başına <b>${driverMs.toFixed(1)} ms</b> ekliyor. Sıfır gecikme istersen ses kartındaki <b>direct monitor / mix</b> düğmesini kullan ve kanaldaki kulaklık düğmesini kapat.`;
  else note = 'Gecikme fark edilmeyecek kadar düşük. Takılma (cızırtı) olursa kayıt buffer\'ını bir kademe artır.';
  note += ` Kayıtlar otomatik <b>${lat.compensationMs.toFixed(1)} ms</b> öne kaydırılır, böylece vokal beat'le tam üst üste oturur.`;
  $('#latNote').innerHTML = note;

  const armed = tracks().find((t) => t.armed);
  const ic = $('#inputCheck');
  if (a.mic === 'denied') {
    ic.innerHTML = '<p class="note"><b>Mikrofon izni kapalı.</b> Sistem Ayarları › Gizlilik ve Güvenlik › Mikrofon bölümünden izin ver, sonra uygulamayı yeniden başlat.</p>';
  } else if (!a.hasInput) {
    ic.innerHTML = '<p class="note">Bu aygıtta giriş yok. Mikrofonun takılı olduğu ses kartını seç.</p>';
  } else if (!ic.querySelector('.in-row') || ic.dataset.k !== `${a.monitorChannels}`) {
    ic.dataset.k = `${a.monitorChannels}`;
    const names = armed ? (armed.stereo ? [`Giriş ${armed.input + 1}`, `Giriş ${armed.input + 2}`] : [`Giriş ${armed.input + 1}`]) : ['Giriş 1'];
    ic.replaceChildren(
      ...names.map((n) => h('div', { class: 'in-row' }, h('span', {}, n), h('div', { class: 'meter h' }, h('i')))),
      h('p', { class: 'note', html: 'Konuşunca çubuk hareket etmiyorsa ses kartındaki <b>gain</b> düğmesini aç. Condenser mikrofon kullanıyorsan <b>48V (phantom)</b> düğmesini aç. Kırmızıya değiyorsa gain\'i kıs.' }),
    );
  }
}

// ---------- Dışa aktarma ----------
function reveal(path) { fetch('/api/reveal', { method: 'POST', body: JSON.stringify({ path }) }); }
function onExportDone(m) {
  const files = m.files || [];
  const first = files[0]?.split('/').pop() ?? '';
  const more = files.length > 1 ? ` + ${files.length - 1} kanal dosyası` : '';
  const lufs = m.lufs > -70 ? ` · ${m.lufs} LUFS` : '';
  toast(`Hazır: ${first}${more}${lufs} · tepe ${m.peakDb} dB`, 'info', [
    h('button', { onclick: () => reveal(files[0]) }, 'Tekrar indir'),
  ]);
  if (m.clipped) toast('Dikkat: miks 0 dB\'yi aşıyor, patlama olabilir. Master\'da limiter\'ı aç ya da Master\'ı kıs.', 'warn');
}

// ---------- Bağlama ----------
function bind() {
  $('#btnPlay').onclick = () => cmd({ cmd: 'togglePlay' });
  $('#btnStop').onclick = () => cmd({ cmd: 'stop' });
  $('#btnHome').onclick = () => cmd({ cmd: 'seek', pos: 0 });
  $('#btnRec').onclick = () => cmd({ cmd: 'record' });
  $('#btnAddTrack').onclick = () => cmd({ cmd: 'addTrack' });
  $('#fileInput').onchange = async (e) => { for (const f of e.target.files) await upload(f, null, 0); e.target.value = ''; };
  $('#master').oninput = (e) => cmd({ cmd: 'setMaster', value: Number(e.target.value) });
  $('#zoom').oninput = (e) => setZoom(Number(e.target.value));
  // Cmd/Ctrl + tekerlek veya trackpad'de iki parmakla sıkıştırma: farenin olduğu yere yakınlaş
  $('#timeline').addEventListener('wheel', (e) => {
    if (!(e.metaKey || e.ctrlKey)) return;
    e.preventDefault();
    const rect = $('#timeline').getBoundingClientRect();
    setZoom(S.pps * Math.exp(-e.deltaY * (e.ctrlKey && !e.metaKey ? 0.01 : 0.002)), e.clientX - rect.left);
  }, { passive: false });
  $('#ruler').addEventListener('mousedown', (e) => {
    seekFromEvent(e);
    const move = (ev) => { const p = posFromEvent(ev); S.base = { ...S.base, pos: p, t: performance.now() }; };
    const up = (ev) => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); seekFromEvent(ev); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });
  $('#timeline').addEventListener('scroll', (e) => { $('#trackHeaders').style.transform = `translateY(${-e.target.scrollTop}px)`; });
  attachDrop($('#dropNew'), null);
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => { e.preventDefault(); for (const f of e.dataTransfer.files) upload(f, null, 0); });

  const openSettings = () => { $('#settings').hidden = false; renderSettings(); };
  $('#btnSettings').onclick = openSettings;
  $('#latencyBadge').onclick = openSettings;
  $('#autoSwitch').onchange = (e) => cmd({ cmd: 'setAudio', autoSwitch: e.target.checked });
  $('#latOffset').oninput = (e) => { $('#latOffsetVal').textContent = `${Number(e.target.value).toFixed(1)} ms`; };
  $('#latOffset').onchange = (e) => cmd({ cmd: 'setAudio', latencyOffsetMs: Number(e.target.value) });

  bindExport();
  $$('[data-close]').forEach((b) => (b.onclick = () => { b.closest('.drawer, .modal').hidden = true; }));
  $$('.drawer, .modal').forEach((d) => d.addEventListener('mousedown', (e) => { if (e.target === d) d.hidden = true; }));

  $('#projectBtn').onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const cf = S.st?.projectFolder;
    openMenu($('#projectMenu'), r.left, r.bottom + 4, [
      ...(S.st?.projects ?? []).map((p) => ({ label: p.name, cur: p.folder === cf, run: () => { S.peaks.clear(); cmd({ cmd: 'openProject', folder: p.folder }); } })),
      '-',
      { label: '+ Yeni şarkı…', run: async () => { const n = await askText('Yeni şarkının adı', 'Yeni Şarkı'); if (n) { S.peaks.clear(); cmd({ cmd: 'newProject', name: n }); } } },
      { label: 'Adını değiştir…', run: async () => { const n = await askText('Şarkının adı', S.st.project.name); if (n) cmd({ cmd: 'renameProject', name: n }); } },
      '-',
      { label: 'Projeyi klasöre kaydet (tüm kanallarıyla)…', run: async () => { const f = await chooseFolder('Projenin kaydedileceği klasörü seç'); if (f) cmd({ cmd: 'saveProjectTo', folder: f }); } },
      { label: 'Şarkı dosyası aç (.zip)…', run: async () => { const f = await chooseFolder('W-StudioX proje klasörünü seç'); if (f) { S.peaks.clear(); cmd({ cmd: 'openProjectFrom', folder: f }); } } },
    ]);
  };
  window.addEventListener('mousedown', (e) => { if (!e.target.closest('.menu') && !e.target.closest('#projectBtn')) closeMenus(); });

  // Kısayollar commands.js'te; burada sadece Esc ile menü/çekmece kapatma
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !isTyping(e)) { closeMenus(); $$('.drawer, .modal').forEach((d) => (d.hidden = true)); }
  });
  window.addEventListener('resize', () => { S.sig = ''; renderTracks(); });
}

// Yakınlaştırma: + / - (veya Cmd + / Cmd -), 0 = şarkının tamamını sığdır
const ZOOM_MIN = 2, ZOOM_MAX = 240;
function setZoom(pps, anchorX) {
  const tl = $('#timeline');
  const ax = anchorX ?? tl.clientWidth / 2;
  const t = (tl.scrollLeft + ax) / S.pps;
  S.pps = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, pps));
  $('#zoom').value = S.pps;
  S.sig = '';
  renderTracks();
  tl.scrollLeft = Math.max(0, t * S.pps - ax);
}
// fx.js de yüklendikten sonra başla
window.addEventListener('DOMContentLoaded', () => {
  bind();
  connect();
  cmd({ cmd: 'hello' });
  requestAnimationFrame(frame);
});
