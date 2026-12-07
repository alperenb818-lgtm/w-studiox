// Tüm komutlar tek yerde: menü çubuğu, kısayollar ve kısayol ayarları buradan beslenir.
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);

// Seçili kanal: seçili klibin kanalı, yoksa kayda hazır kanal, yoksa ilk kanal
function selTrack() {
  const ts = tracks();
  return ts.find((t) => t.clips.some((c) => c.id === S.selectedClip)) ?? ts.find((t) => t.armed) ?? ts[0];
}
function selClip() { return tracks().flatMap((t) => t.clips).find((c) => c.id === S.selectedClip); }
const trackCmd = (field) => () => { const t = selTrack(); if (t) cmd({ cmd: 'updateTrack', id: t.id, [field]: !t[field] }); };
const fxOf = (sec) => () => { const t = selTrack(); if (t) openFXWindow(t.id, sec); };
const seekBy = (sec) => cmd({ cmd: 'seek', pos: Math.max(0, curPos() + sec) });

const MENUS = ['Dosya', 'Düzen', 'Şarkı', 'Kanal', 'Klip', 'Çalma', 'Görünüm', 'Yardım'];

// id, menü, ad, varsayılan kısayollar, çalıştır, (ayırıcıdan sonra mı)
const ACTIONS = [
  // Dosya
  { id: 'file.new', menu: 'Dosya', label: 'Yeni şarkı…', keys: [], run: async () => { const n = await askText('Yeni şarkının adı', 'Yeni Şarkı'); if (n) { S.peaks.clear(); cmd({ cmd: 'newProject', name: n }); } } },
  { id: 'file.songs', menu: 'Dosya', label: 'Şarkılar…', keys: ['Mod+O'], run: () => $('#projectBtn').click() },
  { id: 'file.rename', menu: 'Dosya', label: 'Şarkının adını değiştir…', keys: [], run: async () => { const n = await askText('Şarkının adı', S.st.project.name); if (n) cmd({ cmd: 'renameProject', name: n }); } },
  { id: 'file.saveTo', menu: 'Dosya', sep: true, label: 'Şarkıyı dosya olarak indir (.zip)…', keys: ['Mod+S'], run: async () => { const f = await chooseFolder('Projenin kaydedileceği klasörü seç'); if (f) cmd({ cmd: 'saveProjectTo', folder: f }); } },
  { id: 'file.openFrom', menu: 'Dosya', label: 'Şarkı dosyası aç (.zip)…', keys: ['Mod+Shift+O'], run: async () => { const f = await chooseFolder('W-StudioX proje klasörünü seç'); if (f) { S.peaks.clear(); cmd({ cmd: 'openProjectFrom', folder: f }); } } },
  { id: 'file.import', menu: 'Dosya', sep: true, label: 'Ses dosyası içe aktar…', keys: ['Mod+I'], run: () => $('#fileInput').click() },
  { id: 'file.export', menu: 'Dosya', label: 'Dışa aktar…', keys: ['Mod+E'], run: () => $('#btnExport').click() },
  { id: 'file.audio', menu: 'Dosya', sep: true, label: 'Ses kartı ayarları…', keys: ['Mod+,'], run: () => $('#btnSettings').click() },

  // Düzen
  { id: 'edit.undo', menu: 'Düzen', label: 'Geri al', keys: ['Mod+Z'], run: () => cmd({ cmd: 'undo' }) },
  { id: 'edit.redo', menu: 'Düzen', label: 'Yinele', keys: ['Mod+Shift+Z', 'Mod+Y'], run: () => cmd({ cmd: 'redo' }) },
  { id: 'edit.split', menu: 'Düzen', sep: true, label: 'Klibi oynatma çizgisinden böl', keys: ['B'], run: () => splitSelected() },
  { id: 'edit.delete', menu: 'Düzen', label: 'Seçili klibi sil', keys: ['Backspace', 'Delete'], run: () => { if (S.selectedClip) { cmd({ cmd: 'removeClip', id: S.selectedClip }); S.selectedClip = null; } } },
  { id: 'edit.deselect', menu: 'Düzen', label: 'Seçimi kaldır', keys: [], run: () => { S.selectedClip = null; S.sig = ''; renderTracks(); } },
  { id: 'edit.keys', menu: 'Düzen', sep: true, label: 'Klavye kısayolları…', keys: ['Mod+K'], run: () => openKeysWindow() },

  // Şarkı
  { id: 'song.click', menu: 'Şarkı', label: 'Metronom aç / kapat', keys: ['K'], run: () => $('#btnClick').click() },
  { id: 'song.countIn', menu: 'Şarkı', label: 'Kayıttan önce sayma (0 / 1 / 2 ölçü)', keys: ['C'], run: () => setP({ countIn: ((proj().countIn || 0) + 1) % 3 }) },
  { id: 'song.bpmUp', menu: 'Şarkı', sep: true, label: 'Tempo +1 BPM', keys: [], run: () => setP({ bpm: Math.min(300, (proj().bpm || 90) + 1) }) },
  { id: 'song.bpmDown', menu: 'Şarkı', label: 'Tempo −1 BPM', keys: [], run: () => setP({ bpm: Math.max(30, (proj().bpm || 90) - 1) }) },
  { id: 'song.loop', menu: 'Şarkı', sep: true, label: 'Döngü aç / kapat', keys: ['L'], run: () => $('#btnLoop').click() },
  { id: 'song.punch', menu: 'Şarkı', label: 'Punch-in aç / kapat', keys: ['P'], run: () => $('#btnPunch').click() },
  { id: 'song.loopClip', menu: 'Şarkı', label: 'Döngüyü seçili klibe ayarla', keys: ['Shift+L'], run: () => { const c = selClip(); if (c) setP({ loopStart: c.start, loopEnd: c.start + c.length, loopOn: true }); } },
  { id: 'song.snap', menu: 'Şarkı', sep: true, label: 'Izgaraya yapış aç / kapat', keys: ['G'], run: () => $('#btnSnap').click() },
  { id: 'song.master', menu: 'Şarkı', sep: true, label: 'Master efektleri…', keys: ['F4'], run: () => openMasterWindow() },
  { id: 'song.autoMaster', menu: 'Şarkı', label: 'Otomatik master', keys: [], run: () => { openMasterWindow(); $('.fxwin.w-master .m-auto')?.click(); } },

  // Kanal (seçili kanal)
  { id: 'track.add', menu: 'Kanal', label: 'Yeni vokal kanalı', keys: ['T'], run: () => cmd({ cmd: 'addTrack' }) },
  { id: 'track.arm', menu: 'Kanal', sep: true, label: 'Seçili kanalı kayda hazırla', keys: ['Shift+R'], run: trackCmd('armed') },
  { id: 'track.mute', menu: 'Kanal', label: 'Seçili kanalı sustur', keys: ['Shift+M'], run: trackCmd('mute') },
  { id: 'track.solo', menu: 'Kanal', label: 'Seçili kanalı solo', keys: ['S'], run: trackCmd('solo') },
  { id: 'track.monitor', menu: 'Kanal', label: 'Kendini kulaklıkta duy', keys: [], run: trackCmd('monitor') },
  { id: 'track.eq', menu: 'Kanal', sep: true, label: 'Equalizer…', keys: ['Shift+1'], run: fxOf('eq') },
  { id: 'track.comp', menu: 'Kanal', label: 'Kompresör…', keys: ['Shift+2'], run: fxOf('comp') },
  { id: 'track.delay', menu: 'Kanal', label: 'Delay…', keys: ['Shift+3'], run: fxOf('delay') },
  { id: 'track.reverb', menu: 'Kanal', label: 'Reverb…', keys: ['Shift+4'], run: fxOf('reverb') },
  { id: 'track.delete', menu: 'Kanal', sep: true, label: 'Seçili kanalı sil', keys: [], run: () => { const t = selTrack(); if (t) deleteTrack(t); } },

  // Klip
  { id: 'clip.mute', menu: 'Klip', label: 'Seçili klibi sustur', keys: ['M'], run: () => { const c = selClip(); if (c) cmd({ cmd: 'updateClip', id: c.id, muted: !c.muted }); } },
  { id: 'clip.front', menu: 'Klip', label: 'En üste al (bu take duyulsun)', keys: [], run: () => { const c = selClip(); if (c) cmd({ cmd: 'updateClip', id: c.id, toFront: true, muted: false }); } },
  { id: 'clip.rename', menu: 'Klip', label: 'Klibin adını değiştir…', keys: [], run: async () => { const c = selClip(); if (!c) return; const n = await askText('Klip adı', c.name); if (n) cmd({ cmd: 'updateClip', id: c.id, name: n }); } },
  { id: 'clip.toStart', menu: 'Klip', sep: true, label: 'Klibi başa (0:00) taşı', keys: [], run: () => { const c = selClip(); if (c) cmd({ cmd: 'updateClip', id: c.id, start: 0 }); } },
  { id: 'clip.toCursor', menu: 'Klip', label: 'Klibi oynatma çizgisine taşı', keys: [], run: () => { const c = selClip(); if (c) cmd({ cmd: 'updateClip', id: c.id, start: curPos() }); } },
  { id: 'clip.noFades', menu: 'Klip', sep: true, label: 'Fade\'leri kaldır', keys: [], run: () => { const c = selClip(); if (c) cmd({ cmd: 'updateClip', id: c.id, fadeIn: 0, fadeOut: 0 }); } },

  // Çalma
  { id: 'tr.play', menu: 'Çalma', label: 'Çal / Durdur', keys: ['Space'], run: () => cmd({ cmd: 'togglePlay' }) },
  { id: 'tr.stop', menu: 'Çalma', label: 'Durdur', keys: [], run: () => cmd({ cmd: 'stop' }) },
  { id: 'tr.rec', menu: 'Çalma', label: 'Kayıt', keys: ['R'], run: () => cmd({ cmd: 'record' }) },
  { id: 'tr.home', menu: 'Çalma', sep: true, label: 'Başa dön', keys: ['Enter', 'Home'], run: () => cmd({ cmd: 'seek', pos: 0 }) },
  { id: 'tr.end', menu: 'Çalma', label: 'Sona git', keys: ['End'], run: () => cmd({ cmd: 'seek', pos: songEnd() }) },
  { id: 'tr.back', menu: 'Çalma', label: '1 ölçü geri', keys: ['ArrowLeft'], run: () => seekBy(-barLen()) },
  { id: 'tr.fwd', menu: 'Çalma', label: '1 ölçü ileri', keys: ['ArrowRight'], run: () => seekBy(barLen()) },
  { id: 'tr.back5', menu: 'Çalma', label: '5 saniye geri', keys: ['Shift+ArrowLeft'], run: () => seekBy(-5) },
  { id: 'tr.fwd5', menu: 'Çalma', label: '5 saniye ileri', keys: ['Shift+ArrowRight'], run: () => seekBy(5) },
  { id: 'tr.loopStart', menu: 'Çalma', sep: true, label: 'Döngü başına git', keys: [], run: () => cmd({ cmd: 'seek', pos: proj().loopStart || 0 }) },

  // Görünüm
  { id: 'view.mixer', menu: 'Görünüm', label: 'Mikser', keys: ['F3'], run: () => toggleMixer() },
  { id: 'view.master', menu: 'Görünüm', label: 'Master penceresi', keys: [], run: () => openMasterWindow() },
  { id: 'view.closeFx', menu: 'Görünüm', label: 'Açık eklenti pencerelerini kapat', keys: ['Alt+W'], run: () => closeAllFX() },
  { id: 'view.zoomIn', menu: 'Görünüm', sep: true, label: 'Yakınlaştır', keys: ['+', '=', 'Mod+=', 'Mod++'], run: () => setZoom(S.pps * 1.4) },
  { id: 'view.zoomOut', menu: 'Görünüm', label: 'Uzaklaştır', keys: ['-', 'Mod+-'], run: () => setZoom(S.pps / 1.4) },
  { id: 'view.fit', menu: 'Görünüm', label: 'Şarkının tamamını sığdır', keys: ['0'], run: () => { const tl = $('#timeline'); setZoom((tl.clientWidth - 40) / Math.max(10, songEnd())); tl.scrollLeft = 0; } },
  { id: 'view.zoomReset', menu: 'Görünüm', label: 'Normal yakınlık', keys: ['Mod+0'], run: () => setZoom(40) },
  { id: 'view.follow', menu: 'Görünüm', sep: true, label: 'Oynatma çizgisine git', keys: ['F'], run: () => { const tl = $('#timeline'); tl.scrollLeft = Math.max(0, curPos() * S.pps - tl.clientWidth / 3); } },

  // Yardım
  { id: 'help.keys', menu: 'Yardım', label: 'Klavye kısayolları…', keys: [], run: () => openKeysWindow() },
  { id: 'help.latency', menu: 'Yardım', label: 'Gecikmeyi ölç…', keys: [], run: () => { $('#btnSettings').click(); setTimeout(() => $('#btnMeasure')?.scrollIntoView({ block: 'center' }), 50); } },
];
const ACT = Object.fromEntries(ACTIONS.map((a) => [a.id, a]));

// ---------- Kısayol ayarları (localStorage) ----------
const KEYS_STORE = 'wsx-keys';
let keyOverrides = {};
try { keyOverrides = JSON.parse(localStorage.getItem(KEYS_STORE)) || {}; } catch { keyOverrides = {}; }
const keysOf = (id) => keyOverrides[id] ?? ACT[id].keys;
const saveKeys = () => { localStorage.setItem(KEYS_STORE, JSON.stringify(keyOverrides)); rebuildKeyMap(); };
let KEYMAP = new Map();
function rebuildKeyMap() {
  KEYMAP = new Map();
  for (const a of ACTIONS) for (const k of keysOf(a.id)) if (!KEYMAP.has(k)) KEYMAP.set(k, a.id);
}

const CODE_KEYS = { Space: 'Space', Enter: 'Enter', NumpadEnter: 'Enter', Backspace: 'Backspace', Delete: 'Delete', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown', Tab: 'Tab' };
// Klavye olayını "Mod+Shift+K" biçimine çevirir (Türkçe klavyede de doğru çalışsın diye karakteri kullanır)
function comboOf(e) {
  if (['Meta', 'Control', 'Shift', 'Alt', 'CapsLock'].includes(e.key)) return null;
  let key;
  let shift = e.shiftKey;
  if (CODE_KEYS[e.code]) key = CODE_KEYS[e.code];
  else if (/^F\d{1,2}$/.test(e.key)) key = e.key;
  else if (/^Key[A-Z]$/.test(e.code) && (e.altKey || e.metaKey || e.ctrlKey)) key = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code) && (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey)) key = e.code.slice(5);
  else if (e.key.length === 1) {
    key = e.key.toLocaleUpperCase('en');
    if (!/[A-Z0-9]/.test(key)) shift = false; // "+" gibi işaretlerde Shift zaten karakterde var
  } else return null;
  const mods = [];
  if (e.metaKey || e.ctrlKey) mods.push('Mod');
  if (e.altKey) mods.push('Alt');
  if (shift) mods.push('Shift');
  return [...mods, key].join('+');
}
const KEY_LABEL = { Mod: IS_MAC ? '⌘' : 'Ctrl', Shift: '⇧', Alt: IS_MAC ? '⌥' : 'Alt', Space: 'Boşluk', Enter: '↵', Backspace: '⌫', Delete: 'Del', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Tab: '⇥' };
// "Mod+Shift+K" → "⌘⇧K"; artı tuşunun kendisi de olabilir ("Mod++")
function fmtKey(combo) {
  const key = combo.endsWith('+') ? '+' : combo.split('+').pop();
  const mods = combo.slice(0, combo.length - key.length).split('+').filter(Boolean);
  return [...mods, key].map((p) => KEY_LABEL[p] ?? p).join(IS_MAC ? '' : '+');
}

// ---------- Tuşa basınca ----------
let recording = null; // kısayol kaydı sırasında
// Düğme / seçici odakta kalmasın: Space ve kısayollar hep çalma komutlarına gitsin (seçiciyi tekrar açmasın, düğmeye tekrar basmasın)
const isTextField = (el) => el && (el.tagName === 'TEXTAREA' || el.isContentEditable || (el.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button'].includes(el.type)));
document.addEventListener('change', (e) => { if (e.target.tagName === 'SELECT' && !e.target.closest('.dlg')) e.target.blur(); }, true);
document.addEventListener('click', (e) => { const b = e.target.closest?.('button, summary, input[type=checkbox], input[type=range]'); if (b && !b.closest('.dlg')) b.blur(); }, true);
window.addEventListener('keydown', (e) => {
  if (recording || document.querySelector('.dlg')) return;
  const el = document.activeElement;
  if (e.code === 'Space' && !isTextField(el) && el && el !== document.body) {
    e.preventDefault();   // seçiciyi açma, düğmeye basma
    el.blur();
    const id = KEYMAP.get(comboOf(e));
    if (id) { e.stopImmediatePropagation(); closeMenuBar(); ACT[id].run(); }
  }
}, true);
window.addEventListener('keydown', (e) => {
  if (recording) return;
  if (e.key === 'Escape') { if ($('.mb-drop')) { e.preventDefault(); closeMenuBar(); } return; }
  if (isTyping(e) || document.querySelector('.dlg')) return;
  const combo = comboOf(e);
  if (!combo) return;
  const id = KEYMAP.get(combo);
  if (!id) return;
  e.preventDefault();
  closeMenuBar();
  ACT[id].run();
});

// ---------- Menü çubuğu ----------
let mbOpen = null;
function renderMenuBar() {
  const bar = $('#menubar');
  if (!bar) return;
  bar.replaceChildren(...MENUS.map((m) => {
    const b = h('button', { class: 'mb-item' + (mbOpen === m ? ' open' : ''), onmousedown: (e) => { e.preventDefault(); mbOpen === m ? closeMenuBar() : openMenuBar(m); }, onmouseenter: () => { if (mbOpen && mbOpen !== m) openMenuBar(m); } }, m);
    b.dataset.m = m;
    return b;
  }));
}
function openMenuBar(m) {
  closeMenus?.();
  $('.mb-drop')?.remove();
  mbOpen = m;
  markMenuBar();
  const btn = $(`#menubar [data-m="${m}"]`);
  const r = btn.getBoundingClientRect();
  const st = { mute: 'track.mute', solo: 'track.solo', armed: 'track.arm', monitor: 'track.monitor' };
  const t = selTrack(), p = proj?.() ?? {};
  const checked = { 'song.click': !!p.metronome, 'song.loop': !!p.loopOn, 'song.punch': !!p.punch, 'song.snap': !!p.snap, 'view.mixer': !!MX?.open };
  if (t) for (const [f, id] of Object.entries(st)) checked[id] = !!t[f];
  const needClip = (id) => id.startsWith('clip.') || id === 'edit.split' || id === 'edit.delete' || id === 'song.loopClip';
  const needTrack = (id) => id.startsWith('track.') && id !== 'track.add';
  const rows = [];
  for (const a of ACTIONS.filter((x) => x.menu === m)) {
    if (a.sep && rows.length) rows.push(h('hr'));
    const off = (needClip(a.id) && !S.selectedClip) || (needTrack(a.id) && !t) || (a.id === 'edit.undo' && !S.st?.canUndo) || (a.id === 'edit.redo' && !S.st?.canRedo);
    const k = keysOf(a.id)[0];
    rows.push(h('button', { class: 'mb-row' + (checked[a.id] ? ' on' : ''), disabled: off, onclick: () => { closeMenuBar(); a.run(); } },
      h('span', { class: 'mb-check' }, checked[a.id] ? '✓' : ''),
      h('span', { class: 'mb-label' }, a.label),
      h('span', { class: 'mb-key' }, k ? fmtKey(k) : '')));
  }
  if (m === 'Kanal' && t) rows.unshift(h('div', { class: 'mb-ctx' }, `Seçili: ${t.name}`), h('hr'));
  const drop = h('div', { class: 'mb-drop' }, ...rows);
  drop.style.left = r.left + 'px';
  drop.style.top = r.bottom + 'px';
  document.body.append(drop);
}
function closeMenuBar() {
  if (!mbOpen && !$('.mb-drop')) return;
  mbOpen = null;
  $('.mb-drop')?.remove();
  markMenuBar();
}
// Düğmeleri yeniden çizmeden sadece açık olanı işaretle
function markMenuBar() { $$('#menubar .mb-item').forEach((b) => b.classList.toggle('open', b.dataset.m === mbOpen)); }
window.addEventListener('mousedown', (e) => { if (mbOpen && !e.target.closest('.mb-drop, #menubar')) closeMenuBar(); });
window.addEventListener('blur', closeMenuBar);

// ---------- Kısayol ayarları penceresi ----------
function openKeysWindow() {
  closeMenuBar();
  $('.keys-win')?.remove();
  const search = h('input', { type: 'text', class: 'keys-search', placeholder: 'Komut ya da tuş ara…' });
  const list = h('div', { class: 'keys-list' });
  const close = () => { stopRec(); wrap.remove(); };
  const draw = () => {
    const q = search.value.trim().toLocaleLowerCase('tr');
    const groups = [];
    for (const m of MENUS) {
      const acts = ACTIONS.filter((a) => a.menu === m && (!q || a.label.toLocaleLowerCase('tr').includes(q) || m.toLocaleLowerCase('tr').includes(q) || keysOf(a.id).some((k) => fmtKey(k).toLocaleLowerCase('tr').includes(q))));
      if (!acts.length) continue;
      groups.push(h('div', { class: 'keys-group' }, m));
      for (const a of acts) {
        const changed = !!keyOverrides[a.id];
        const chips = keysOf(a.id).map((k) => h('span', { class: 'kchip' }, fmtKey(k),
          h('button', { class: 'kchip-x', title: 'Kaldır', onclick: () => setKeys(a.id, keysOf(a.id).filter((x) => x !== k)) }, '×')));
        const add = h('button', { class: 'kadd', title: 'Yeni kısayol ata' }, chips.length ? '+' : 'Ata');
        add.onclick = () => startRec(a.id, add);
        groups.push(h('div', { class: 'keys-row' + (changed ? ' changed' : '') },
          h('span', { class: 'keys-name' }, a.label.replace('…', '')),
          h('span', { class: 'keys-chips' }, ...chips, add),
          h('button', { class: 'keys-reset', title: 'Varsayılana döndür', disabled: !changed, onclick: () => { delete keyOverrides[a.id]; saveKeys(); draw(); } }, '↺')));
      }
    }
    list.replaceChildren(...(groups.length ? groups : [h('p', { class: 'note', style: { padding: '14px' } }, 'Sonuç yok.')]));
  };
  const setKeys = (id, ks) => {
    const def = ACT[id].keys;
    if (ks.length === def.length && ks.every((k, i) => k === def[i])) delete keyOverrides[id];
    else keyOverrides[id] = ks;
    saveKeys(); draw();
  };
  let recBtn = null;
  const stopRec = () => {
    if (!recording) return;
    window.removeEventListener('keydown', recording, true);
    recording = null;
    recBtn?.classList.remove('rec');
    recBtn = null;
  };
  const startRec = (id, btn) => {
    stopRec();
    recBtn = btn;
    btn.classList.add('rec');
    btn.textContent = 'Tuşa bas…';
    recording = (e) => {
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') { stopRec(); draw(); return; }
      const combo = comboOf(e);
      if (!combo) return;
      stopRec();
      const other = ACTIONS.find((a) => a.id !== id && keysOf(a.id).includes(combo));
      if (other) {
        setKeys(other.id, keysOf(other.id).filter((k) => k !== combo));
        toast(`${fmtKey(combo)} artık "${ACT[id].label.replace('…', '')}" için. "${other.label.replace('…', '')}" komutundan kaldırıldı.`, 'warn');
      }
      if (!keysOf(id).includes(combo)) setKeys(id, [...keysOf(id), combo]);
      else draw();
    };
    window.addEventListener('keydown', recording, true);
  };
  search.addEventListener('input', draw);
  const resetAll = h('button', { class: 'btn', onclick: async () => {
    if (!(await askConfirm('Tüm kısayollar varsayılana dönsün mü?', 'Yaptığın değişiklikler silinir.', { ok: 'Sıfırla', danger: true }))) return;
    keyOverrides = {}; saveKeys(); draw();
  } }, '↺ Tümünü varsayılana döndür');
  const wrap = h('div', { class: 'dlg keys-win', onmousedown: (e) => { if (e.target === wrap) close(); } },
    h('div', { class: 'dlg-panel keys-panel' },
      h('div', { class: 'keys-head' }, h('h3', {}, 'Klavye kısayolları'), h('button', { class: 'x', onclick: close }, '×')),
      h('p', { class: 'note' }, 'Bir komuta yeni tuş atamak için yanındaki ', h('b', {}, '+'), ' düğmesine bas, sonra istediğin tuşa (ya da ⌘ / ⇧ / ⌥ ile birlikte) bas. Esc iptal eder.'),
      search, list,
      h('div', { class: 'dlg-actions' }, resetAll, h('button', { class: 'btn primary', onclick: close }, 'Tamam'))));
  document.body.append(wrap);
  draw();
  search.focus();
  // Pencere açıkken Esc ile kapat
  const esc = (e) => {
    if (!document.body.contains(wrap)) { window.removeEventListener('keydown', esc, true); return; }
    if (e.key === 'Escape' && !recording && !document.querySelector('.dlg:not(.keys-win)')) { e.preventDefault(); e.stopPropagation(); close(); }
  };
  window.addEventListener('keydown', esc, true);
}

window.addEventListener('DOMContentLoaded', () => { rebuildKeyMap(); renderMenuBar(); });
