'use strict';
// Tempo / metronom, döngü ve punch-in, ızgara, klip kırpma-fade-bölme, dışa aktarma penceresi, gecikme ölçümü.

const proj = () => S.st?.project ?? {};
const beatLen = () => 60 / (proj().bpm || 90);
const barLen = () => beatLen() * (proj().beats || 4);
const curPos = () => (S.base.playing ? S.base.pos + (performance.now() - S.base.t) / 1000 : S.base.pos);
const hasRegion = () => proj().loopStart != null && proj().loopEnd != null && proj().loopEnd - proj().loopStart > 0.2;

function snapTime(t, ev) {
  if (!proj().snap || ev?.altKey) return t;
  const b = beatLen();
  return Math.round(t / b) * b;
}

function laneGridStyle() {
  if (!proj().snap) return { backgroundSize: `${S.pps * tickStep()}px 100%` };
  const beat = beatLen() * S.pps, bar = barLen() * S.pps;
  if (beat < 10) return { backgroundImage: 'linear-gradient(90deg, var(--line-2) 1px, transparent 1px)', backgroundSize: `${bar}px 100%` };
  return {
    backgroundImage: 'linear-gradient(90deg, var(--line-2) 1px, transparent 1px), linear-gradient(90deg, #1d1f23 1px, transparent 1px)',
    backgroundSize: `${bar}px 100%, ${beat}px 100%`,
  };
}

function setP(o) {
  Object.assign(S.st.project, o);
  cmd({ cmd: 'setProject', ...o });
  renderEdit();
  S.sig = '';
  renderTracks();
}

function ensureRegion() {
  if (hasRegion()) return {};
  const bar = barLen();
  const start = Math.max(0, Math.floor(curPos() / bar) * bar);
  return { loopStart: start, loopEnd: start + bar * 4 };
}

// ---------- Araç çubuğu ----------
function renderEdit() {
  const p = proj();
  const bpm = $('#bpm');
  if (document.activeElement !== bpm) bpm.value = Math.round((p.bpm || 90) * 10) / 10;
  $('#beats').value = String(p.beats || 4);
  $('#countIn').value = String(p.countIn || 0);
  $('#btnClick').classList.toggle('on', !!p.metronome);
  $('#btnLoop').classList.toggle('on', !!p.loopOn);
  $('#btnPunch').classList.toggle('on', !!p.punch);
  $('#btnSnap').classList.toggle('on', !!p.snap);
  $('#btnUndo').disabled = !S.st.canUndo;
  $('#btnRedo').disabled = !S.st.canRedo;
}

function bindEdit() {
  const bpm = $('#bpm');
  const setBpm = (v) => { v = Math.max(30, Math.min(300, Math.round(v * 10) / 10)); if (v !== proj().bpm) setP({ bpm: v }); };
  bpm.addEventListener('change', () => setBpm(Number(bpm.value) || 90));
  bpm.addEventListener('keydown', (e) => { if (e.key === 'Enter') bpm.blur(); e.stopPropagation(); });
  bpm.addEventListener('wheel', (e) => { e.preventDefault(); setBpm((proj().bpm || 90) + (e.deltaY < 0 ? 1 : -1)); }, { passive: false });
  $('#beats').onchange = (e) => setP({ beats: Number(e.target.value) });
  $('#countIn').onchange = (e) => setP({ countIn: Number(e.target.value) });
  $('#btnClick').onclick = () => setP({ metronome: !proj().metronome });
  $('#btnLoop').onclick = () => setP({ loopOn: !proj().loopOn, ...ensureRegion() });
  $('#btnPunch').onclick = () => {
    const on = !proj().punch;
    setP({ punch: on, ...ensureRegion() });
    if (on) toast('Punch-in açık: kayıt sadece altın bölgede alınır, öncesinde 2 sn çalar.');
  };
  $('#btnSnap').onclick = () => setP({ snap: !proj().snap });
  $('#btnUndo').onclick = () => cmd({ cmd: 'undo' });
  $('#btnRedo').onclick = () => cmd({ cmd: 'redo' });
  $('#btnMeasure').onclick = () => {
    $('#measureResult').innerHTML = '<p class="note">Ölçülüyor… sessiz ol, birkaç tık duyacaksın.</p>';
    cmd({ cmd: 'measureLatency' });
  };

  // Cetvelde Shift ile sürükle: yeni döngü bölgesi
  $('#timeline').addEventListener('mousedown', (e) => {
    if (!e.shiftKey || !e.target.closest('#ruler')) return;
    e.preventDefault(); e.stopPropagation();
    const a = snapTime(posFromEvent(e), e);
    let b = a;
    const move = (ev) => { b = snapTime(posFromEvent(ev), ev); S.st.project.loopStart = Math.min(a, b); S.st.project.loopEnd = Math.max(a, b); drawLoopRegion(); };
    const up = () => {
      window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
      if (Math.abs(b - a) > 0.2) setP({ loopStart: Math.min(a, b), loopEnd: Math.max(a, b), loopOn: true });
    };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  }, true);
}


// ---------- Döngü bölgesi ----------
function drawLoopRegion() {
  const p = proj();
  let reg = $('#loopRegion'), shade = $('#loopShade');
  if (!hasRegion()) { reg?.remove(); shade?.remove(); return; }
  if (!reg) {
    reg = h('div', { id: 'loopRegion', class: 'loop-region', title: 'Döngü bölgesi — sürükle, kenarlarından uzat. Shift+sürükle: yeni bölge' },
      h('i', { class: 'edge l' }), h('i', { class: 'edge r' }));
    reg.addEventListener('mousedown', startRegionDrag);
    reg.addEventListener('dblclick', (e) => { e.stopPropagation(); setP({ loopOn: !proj().loopOn }); });
  }
  if (!shade) shade = h('div', { id: 'loopShade', class: 'loop-shade' });
  if (reg.parentElement !== $('#ruler')) $('#ruler').append(reg);
  if (shade.parentElement !== $('#timeline')) $('#timeline').append(shade);
  const active = p.loopOn || p.punch;
  for (const el of [reg, shade]) {
    el.style.left = p.loopStart * S.pps + 'px';
    el.style.width = (p.loopEnd - p.loopStart) * S.pps + 'px';
    el.classList.toggle('off', !active);
    el.classList.toggle('punch', !!p.punch);
  }
  shade.style.height = $('#lanes').offsetHeight + 'px';
}

function startRegionDrag(e) {
  if (e.button !== 0) return;
  e.preventDefault(); e.stopPropagation();
  const p = proj();
  const mode = e.target.classList.contains('l') ? 'l' : e.target.classList.contains('r') ? 'r' : 'm';
  const s0 = p.loopStart, e0 = p.loopEnd, x0 = e.clientX;
  const move = (ev) => {
    const d = (ev.clientX - x0) / S.pps;
    if (mode === 'l') p.loopStart = Math.max(0, Math.min(e0 - 0.25, snapTime(s0 + d, ev)));
    else if (mode === 'r') p.loopEnd = Math.max(s0 + 0.25, snapTime(e0 + d, ev));
    else { const ns = Math.max(0, snapTime(s0 + d, ev)); p.loopStart = ns; p.loopEnd = ns + (e0 - s0); }
    drawLoopRegion();
  };
  const up = () => {
    window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
    if (p.loopStart !== s0 || p.loopEnd !== e0) setP({ loopStart: p.loopStart, loopEnd: p.loopEnd });
  };
  window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
}

// ---------- Klip: kırpma, fade, bölme ----------
function fileDur(c) {
  const d = S.peaks.get(c.file.split('/').pop());
  return d && d !== 'loading' ? d.peaks.length / d.rate : Infinity;
}

function drawFades(svg, c) {
  const w = Math.max(2, c.length * S.pps);
  svg.setAttribute('viewBox', `0 0 ${w} 100`);
  const fi = (c.fadeIn || 0) * S.pps, fo = (c.fadeOut || 0) * S.pps;
  let d = '';
  if (fi > 0.5) d += `M0 0 L${fi} 0 Q${fi * 0.35} ${55} 0 100 Z `;
  if (fo > 0.5) d += `M${w} 0 L${w - fo} 0 Q${w - fo * 0.35} ${55} ${w} 100 Z`;
  svg.querySelector('path').setAttribute('d', d);
  const hl = svg.parentElement?.querySelector('.h-fade.l'), hr = svg.parentElement?.querySelector('.h-fade.r');
  if (hl) hl.style.left = fi + 'px';
  if (hr) hr.style.right = fo + 'px';
}

function addClipHandles(el, t, c) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'fades');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.append(document.createElementNS(ns, 'path'));
  el.append(svg,
    h('i', { class: 'h-trim l', title: 'Baştan kırp' }), h('i', { class: 'h-trim r', title: 'Sondan kırp' }),
    h('i', { class: 'h-fade l', title: 'Fade in (sürükle, çift tık: kaldır)' }), h('i', { class: 'h-fade r', title: 'Fade out (sürükle, çift tık: kaldır)' }));
  requestAnimationFrame(() => drawFades(svg, c));

  for (const hd of $$('.h-trim, .h-fade', el)) {
    hd.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      if (hd.classList.contains('h-fade')) cmd({ cmd: 'updateClip', id: c.id, [hd.classList.contains('l') ? 'fadeIn' : 'fadeOut']: 0 });
    });
    hd.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      S.selectedClip = c.id;
      $$('.clip.selected').forEach((x) => x.classList.remove('selected'));
      el.classList.add('selected');
      const x0 = e.clientX;
      const left = hd.classList.contains('l');
      const fade = hd.classList.contains('h-fade');
      const n = { start: c.start, offset: c.offset, length: c.length, fadeIn: c.fadeIn || 0, fadeOut: c.fadeOut || 0 };
      S.drag = { id: c.id };
      const move = (ev) => {
        const d = (ev.clientX - x0) / S.pps;
        if (fade) {
          if (left) n.fadeIn = Math.max(0, Math.min(c.length - n.fadeOut, (c.fadeIn || 0) + d));
          else n.fadeOut = Math.max(0, Math.min(c.length - n.fadeIn, (c.fadeOut || 0) - d));
          drawFades(svg, { ...c, ...n });
          return;
        }
        if (left) {
          const ns0 = snapTime(c.start + d, ev);
          const ns1 = Math.max(c.start - c.offset, 0, Math.min(c.start + c.length - 0.05, ns0));
          n.start = ns1; n.offset = c.offset + (ns1 - c.start); n.length = c.length - (ns1 - c.start);
        } else {
          const ne = snapTime(c.start + c.length + d, ev);
          n.length = Math.max(0.05, Math.min(fileDur(c) - c.offset, ne - c.start));
        }
        el.style.left = n.start * S.pps + 'px';
        el.style.width = Math.max(2, n.length * S.pps) + 'px';
      };
      const up = () => {
        window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
        S.drag = null;
        if (fade) cmd({ cmd: 'updateClip', id: c.id, fadeIn: n.fadeIn, fadeOut: n.fadeOut });
        else if (n.start !== c.start || n.length !== c.length) cmd({ cmd: 'updateClip', id: c.id, start: n.start, offset: n.offset, length: n.length });
      };
      window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
    });
  }
}

function splitSelected() {
  const p = curPos();
  let c = tracks().flatMap((t) => t.clips).find((x) => x.id === S.selectedClip);
  if (!c || p <= c.start || p >= c.start + c.length) {
    // seçili yoksa çizginin altındaki klip(ler)
    const under = tracks().flatMap((t) => t.clips).filter((x) => !x.muted && p > x.start + 0.02 && p < x.start + x.length - 0.02);
    if (!under.length) { toast('Bölmek için oynatma çizgisini bir klibin üstüne getir'); return; }
    c = under.find((x) => x.id === S.selectedClip) ?? under[under.length - 1];
  }
  cmd({ cmd: 'splitClip', id: c.id, at: p });
}

// ---------- Klasör seçme ----------
async function chooseFolder(prompt) {
  try {
    const r = await fetch('/api/chooseFolder', { method: 'POST', body: JSON.stringify({ prompt }) });
    const { folder } = await r.json();
    return folder || null;
  } catch { return null; }
}

// ---------- Dışa aktarma penceresi ----------
S.ex = Object.assign({ folder: '', format: 'wav', bits: 24, kbps: 320, rate: 0, range: 'all', master: true, stems: false },
  JSON.parse(localStorage.getItem('wsx-export') || '{}'));

function renderExport() {
  const ex = S.ex;
  const seg = (el, opts, cur, pick) => el.replaceChildren(...opts.map(([v, l, dis]) =>
    h('button', { class: v === cur ? 'on' : '', disabled: !!dis, onclick: () => { pick(v); renderExport(); } }, l)));
  const sr = S.st?.audio?.sampleRate || 48000;
  seg($('#exFormat'), [['wav', 'WAV'], ['mp3', 'MP3']], ex.format, (v) => (ex.format = v));
  seg($('#exBits'), [[16, '16-bit'], [24, '24-bit'], [32, '32-bit float']], ex.bits, (v) => (ex.bits = v));
  seg($('#exKbps'), [[192, '192k'], [256, '256k'], [320, '320k']], ex.kbps, (v) => (ex.kbps = v));
  seg($('#exRate'), [[0, `Proje (${(sr / 1000).toFixed(1)}k)`], [44100, '44.1k'], [48000, '48k'], [96000, '96k']], ex.rate, (v) => (ex.rate = v));
  seg($('#exRange'), [['all', 'Tüm şarkı'], ['loop', 'Sadece döngü bölgesi', !hasRegion()]], hasRegion() ? ex.range : 'all', (v) => (ex.range = v));
  $('#exBitsField').hidden = ex.format === 'mp3';
  $('#exKbpsField').hidden = ex.format !== 'mp3';
  $('#exMaster').checked = ex.master;
  $('#exStems').checked = ex.stems;
  $('#exportFolder').textContent = ex.folder || 'Proje klasörü › export';
  $('#exportFolder').title = ex.folder || '';
  const end = songEnd();
  const len = ex.range === 'loop' && hasRegion() ? proj().loopEnd - proj().loopStart : end;
  const rate = ex.rate || sr;
  const fmt = ex.format === 'mp3' ? `MP3 ${ex.kbps} kbps` : `WAV ${ex.bits === 32 ? '32-bit float' : ex.bits + '-bit'}`;
  const stems = ex.stems ? ` + ${tracks().filter((t) => t.clips.some((c) => !c.muted)).length} kanal dosyası (master'sız)` : '';
  $('#exNote').innerHTML = `<b>${fmt}</b> · ${(rate / 1000).toFixed(1)} kHz · ${fmtTime(len)} süre${stems}. ` +
    (ex.bits === 16 && ex.format === 'wav' ? '16-bit için titreşim (dither) eklenir. ' : '') +
    'Susturulan kanallar dahil edilmez; solo açıksa sadece solo kanallar çıkar.';
  localStorage.setItem('wsx-export', JSON.stringify(ex));
}

function bindExport() {
  $('#btnExport').onclick = () => {
    $('#exportName').value = S.st?.project?.name ?? 'Şarkı';
    renderExport();
    $('#exportModal').hidden = false;
    $('#exportName').focus();
  };
  $('#pickFolder').onclick = async () => {
    const f = await chooseFolder('Şarkının kaydedileceği klasörü seç');
    if (f) { S.ex.folder = f; renderExport(); }
  };
  $('#exportFolder').ondblclick = () => { S.ex.folder = ''; renderExport(); };
  $('#exMaster').onchange = (e) => { S.ex.master = e.target.checked; renderExport(); };
  $('#exStems').onchange = (e) => { S.ex.stems = e.target.checked; renderExport(); };
  $('#doExport').onclick = () => {
    const ex = S.ex;
    $('#exportModal').hidden = true;
    toast('Dışa aktarılıyor…');
    cmd({
      cmd: 'export', name: $('#exportName').value.trim(), folder: ex.folder || undefined,
      format: ex.format, bits: ex.bits, kbps: ex.kbps, rate: ex.rate,
      range: hasRegion() ? ex.range : 'all', master: ex.master, stems: ex.stems,
    });
  };
}

// ---------- Gecikme ölçümü sonucu ----------
function onLatencyResult(m) {
  const el = $('#measureResult');
  if (!el) return;
  if (!m.ok) {
    el.innerHTML = `<p class="note bad">Tık sesi girişte yakalanamadı (${m.found}/6). Kulaklığı mikrofona yaklaştır, gain'i biraz aç ve tekrar dene.</p>`;
    return;
  }
  el.innerHTML = `<p class="note ok">Ölçülen toplam gecikme <b>${m.ms} ms</b>. Kayıt kayması düzeltmesi <b>${m.offsetMs > 0 ? '+' : ''}${m.offsetMs} ms</b> olarak ayarlandı` +
    (m.spreadMs > 3 ? ` (ölçümler ${m.spreadMs} ms dalgalandı, istersen tekrar ölç).` : '. Kayıtlar artık beat ile tam üst üste.') + '</p>';
  toast(`Gecikme ölçüldü: ${m.ms} ms. Düzeltme kaydedildi.`);
}

window.addEventListener('DOMContentLoaded', bindEdit);
