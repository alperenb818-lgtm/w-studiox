'use strict';
// Ton Bulucu: beat'in tonunu ve akordunu bulan ayrı eklenti. Sonucu istenen autotune kanallarına uygular.

const KF_TR = ['Do', 'Do#', 'Re', 'Mi♭', 'Mi', 'Fa', 'Fa#', 'Sol', 'La♭', 'La', 'Si♭', 'Si'];
const KF_EN = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const kfName = (k, sc) => `${KF_TR[k]} ${sc === 'minor' ? 'minör' : 'majör'}`;
const kfEn = (k, sc) => `${KF_EN[k]}${sc === 'minor' ? 'm' : ''}`;
const kfRel = (k, sc) => (sc === 'minor' ? [(k + 3) % 12, 'major'] : [(k + 9) % 12, 'minor']);
const kfStoreKey = () => `wsx.songKey.${S.st?.projectFolder}`;

function songKey() {
  if (S.songKeyFor !== S.st?.projectFolder) {
    S.songKeyFor = S.st?.projectFolder;
    try { S.songKey = JSON.parse(localStorage.getItem(kfStoreKey()) || 'null'); } catch { S.songKey = null; }
  }
  return S.songKey;
}

// Kayıt (vokal) kanalı mı: autotune açık ya da kaydedilmiş klip var
const isVocalTrack = (t) => t.fx?.tune?.on || t.clips.some((c) => /^Take |Kurtarılan kayıt/.test(c.name) || /-take\d+\./.test(c.file) || c.orig);

function kfApply(ids) {
  const r = songKey();
  if (!r) return;
  const hz = Math.round(440 * Math.pow(2, (r.cents || 0) / 1200) * 10) / 10;
  for (const id of ids) {
    const t = trackOf(id);
    if (!t) continue;
    const values = { key: r.key, scale: r.scale, detune: Math.abs(hz - 440) >= 1 ? hz : 440 };
    Object.assign(t.fx.tune, values);
    cmd({ cmd: 'updateFX', id, section: 'tune', values });
  }
  updateWindows();
  updateKeyFinder();
  toast(`${ids.length} kanalın autotune'u ${kfName(r.key, r.scale)} tonuna ayarlandı`);
}

function openKeyFinder() {
  let el = $('#keyWin');
  if (el) { el.style.zIndex = ++fxZ; return; }
  const listen = h('button', { class: 'kf-listen', onclick: () => {
    listen.disabled = true; listen.textContent = 'Beat dinleniyor…';
    S.keyListening = true;
    cmd({ cmd: 'detectKey' });
    setTimeout(() => { if (S.keyListening) { S.keyListening = false; updateKeyFinder(); } }, 15000);
  } }, '');
  const big = h('div', { class: 'kf-key' });
  const ring = h('div', { class: 'kf-ring' }, big);
  const facts = h('div', { class: 'kf-facts' });
  const notes = h('div', { class: 'kf-notes' });
  const list = h('div', { class: 'kf-list' });
  const apply = h('button', { class: 'kf-apply', onclick: () => kfApply($$('input:checked', list).map((i) => i.value)) }, 'Seçili kanallara uygula');
  el = h('div', { class: 'fxwin w-key on', id: 'keyWin' },
    h('div', { class: 'fxwin-head' },
      h('span', { class: 'fxwin-title' }, 'TON BULUCU'),
      h('span', { class: 'fxwin-track' }, 'Beat\'in tonu ve akordu'),
      h('button', { class: 'fxwin-x', style: { marginLeft: 'auto' }, title: 'Kapat (Esc)', onclick: () => el.remove() }, '×')),
    h('div', { class: 'fxwin-body kf-body' },
      h('div', { class: 'kf-main' }, ring, h('div', { class: 'kf-side' }, facts, notes, listen)),
      h('div', { class: 'tn-box' }, h('div', { class: 'tn-lbl' }, 'AUTOTUNE KANALLARI'), list, apply)),
    h('div', { class: 'fxwin-foot' }, 'Beat\'teki akorları, 808 basını ve melodiyi dinler; davulları ve vokalleri ayıklar. ',
      h('b', {}, 'Aynı notaları paylaşan'), ' iki ton (ör. Sol minör / Si♭ majör) autotune için aynıdır.'));
  el.parts = { listen, big, ring, facts, notes, list, apply };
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
  updateKeyFinder(true);
}

function updateKeyFinder(rebuildList = false) {
  const el = $('#keyWin');
  if (!el) return;
  const { listen, big, ring, facts, notes, list, apply } = el.parts;
  const r = songKey();
  listen.disabled = !!S.keyListening;
  listen.textContent = S.keyListening ? 'Beat dinleniyor…' : r ? '✦ Yeniden dinle' : '✦ Beat\'i dinle ve tonu bul';
  ring.classList.toggle('busy', !!S.keyListening);
  if (!r) {
    big.replaceChildren(h('b', {}, '?'), h('small', {}, 'henüz dinlenmedi'));
    facts.replaceChildren(h('p', { class: 'kf-hint' }, 'Beat\'i içe aktardıktan sonra dinlet. Birkaç saniye sürer.'));
    notes.replaceChildren();
  } else {
    const [rk, rs] = kfRel(r.key, r.scale);
    const conf = r.conf ?? 0;
    ring.style.setProperty('--conf', conf);
    ring.classList.toggle('unsure', conf < 60);
    big.replaceChildren(h('b', {}, kfName(r.key, r.scale)), h('small', {}, `${kfEn(r.key, r.scale)} · ${kfName(rk, rs)} ile aynı notalar`));
    const hz = (440 * Math.pow(2, (r.cents || 0) / 1200)).toFixed(1);
    const row = (k, v, cls = '') => h('div', { class: 'kf-fact ' + cls }, h('small', {}, k), h('b', {}, v));
    facts.replaceChildren(
      row('GÜVEN', `%${conf}`, conf < 60 ? 'warn' : 'ok'),
      row('AKORT', `${hz} Hz${Math.abs(r.cents) >= 5 ? ` (${r.cents > 0 ? '+' : ''}${r.cents} cent)` : ''}`),
      row('KAYNAK', r.source || '—'),
      ...(conf < 60 && r.alt ? [row('OLASI DİĞER TON', kfName(r.alt.key, r.alt.scale), 'warn')] : []),
      ...(r.tonal < 25 ? [h('p', { class: 'kf-hint warn' }, 'Seçilen klipte akor/melodi çok az. Beat\'i içe aktardığından emin ol.')] : []));
    const iv = r.scale === 'minor' ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
    notes.replaceChildren(...iv.map((i, n) => h('span', { class: n === 0 ? 'root' : '' }, KF_TR[(r.key + i) % 12])));
  }
  if (rebuildList || list.dataset.sig !== tracks().map((t) => t.id + t.name).join()) {
    list.dataset.sig = tracks().map((t) => t.id + t.name).join();
    const src = r?.sourceTrack;
    const cands = tracks().filter((t) => t.id !== src);
    list.replaceChildren(...(cands.length ? cands.map((t) => h('label', { class: 'kf-tr' },
      h('input', { type: 'checkbox', value: t.id, checked: isVocalTrack(t) }),
      h('i', { style: { background: t.color } }), h('span', {}, t.name), h('small', { 'data-tid': t.id }))) : [h('p', { class: 'kf-hint' }, 'Kanal yok')]));
  }
  for (const s of $$('small[data-tid]', list)) {
    const t = trackOf(s.dataset.tid);
    if (!t) continue;
    const tu = t.fx?.tune;
    const same = r && tu && ((tu.key === r.key && tu.scale === r.scale) || (r && kfRel(r.key, r.scale)[0] === tu.key && kfRel(r.key, r.scale)[1] === tu.scale));
    s.textContent = !tu ? '' : `${tu.on ? 'autotune açık' : 'autotune kapalı'} · ${KF_TR[tu.key]} ${tu.scale === 'minor' ? 'minör' : tu.scale === 'major' ? 'majör' : tu.scale}${same ? ' ✔' : ''}`;
    s.classList.toggle('ok', !!same);
  }
  apply.disabled = !r;
}

S.on.keyResult = (m) => {
  S.keyListening = false;
  S.songKey = m;
  S.songKeyFor = S.st?.projectFolder;
  try { localStorage.setItem(kfStoreKey(), JSON.stringify(m)); } catch { /* yer yok */ }
  if (!$('#keyWin')) openKeyFinder();
  updateKeyFinder(true);
  updateWindows();
  toast(`Beat'in tonu: ${kfName(m.key, m.scale)} · güven %${m.conf}`);
};

// pencere açıkken tazele (kanal eklendi, autotune değişti…)
setInterval(() => { if ($('#keyWin') && !document.hidden) updateKeyFinder(); }, 700);

addActions('song.autoMaster', [
  { id: 'song.keyFinder', menu: 'Şarkı', sep: true, label: 'Ton bulucu…', keys: ['F6'], run: () => openKeyFinder() },
]);
