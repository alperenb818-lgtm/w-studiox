'use strict';
// Autotune (perde düzeltme), Noise Gate ve De-esser pencereleri.
// Ortak düğme/pencere altyapısı fx.js'te; burası bu üç efektin görünümünü ve ayarlarını ekler.

const NOTE_TR = ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
const NOTE_EN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const SCALES = [
  ['minor', 'Minör (doğal)', [0, 2, 3, 5, 7, 8, 10]],
  ['major', 'Majör', [0, 2, 4, 5, 7, 9, 11]],
  ['chromatic', 'Kromatik (tüm notalar)', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]],
  ['harmonic', 'Harmonik minör · Nihavent', [0, 2, 3, 5, 7, 8, 11]],
  ['melodic', 'Melodik minör', [0, 2, 3, 5, 7, 9, 11]],
  ['pentmin', 'Pentatonik minör', [0, 3, 5, 7, 10]],
  ['pentmaj', 'Pentatonik majör', [0, 2, 4, 7, 9]],
  ['blues', 'Blues', [0, 3, 5, 6, 7, 10]],
  ['phrygian', 'Frigyen · Kürdi', [0, 1, 3, 5, 7, 8, 10]],
  ['hicaz', 'Hicaz', [0, 1, 4, 5, 7, 8, 10]],
  ['dorian', 'Dorian', [0, 2, 3, 5, 7, 9, 10]],
  ['mixolydian', 'Miksolidyen', [0, 2, 4, 5, 7, 9, 10]],
  ['lydian', 'Lidyen', [0, 2, 4, 6, 7, 9, 11]],
];
const INPUT_TYPES = [['soprano', 'SOPRANO', 150], ['tenor', 'ALTO / TENOR', 95], ['low', 'KALIN ERKEK', 70], ['bass', 'BAS', 50]];
const noteName = (m) => { const r = Math.round(m); return `${NOTE_TR[((r % 12) + 12) % 12]}${Math.floor(r / 12) - 1}`; };
const noteNameEn = (m) => { const r = Math.round(m); return `${NOTE_EN[((r % 12) + 12) % 12]}${Math.floor(r / 12) - 1}`; };

function tuneMask(t) {
  if (t.scale === 'custom' && t.notes?.length === 12) return t.notes;
  const iv = (SCALES.find(([v]) => v === t.scale) ?? SCALES[2])[2];
  const m = Array(12).fill(0);
  for (const i of iv) m[(t.key + i) % 12] = 1;
  return m;
}
function tuneLatencyMs(input) {
  const sr = S.st?.audio?.sampleRate || 48000;
  const fmin = (INPUT_TYPES.find(([v]) => v === input) ?? INPUT_TYPES[1])[2];
  const pmax = Math.ceil(sr / fmin) + 2;
  return ((Math.floor(pmax * 3.6) + 48) / sr) * 1000;
}

// ---------- Parametreler ----------
const fmtMsV = (v) => (v < 0.5 ? '0 ms' : `${Math.round(v)} ms`);
const fmtSt = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(Math.abs(v) % 1 ? 1 : 0)} st`;
const fmtPanH = (v) => (Math.abs(v) < 1 ? 'ORTA' : `${v < 0 ? 'S' : 'Ğ'} ${Math.round(Math.abs(v))}`);
Object.assign(P, {
  'tune.speed':    { label: 'RETUNE SPEED', min: 0, max: 400, curve: 2.6, def: 0, fmt: fmtMsV },
  'tune.humanize': { label: 'HUMANIZE', min: 0, max: 100, def: 0, fmt: fmtPct },
  'tune.flex':     { label: 'FLEX-TUNE', min: 0, max: 100, def: 0, fmt: fmtPct },
  'tune.vibrato':  { label: 'NATURAL VIBRATO', min: -100, max: 100, def: 0, fmt: (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v))}%`, bi: true },
  'tune.formant':  { label: 'FORMANT', min: -7, max: 7, def: 0, fmt: fmtSt, bi: true },
  'tune.transpose':{ label: 'TRANSPOZE', min: -24, max: 24, def: 0, fmt: fmtSt, bi: true, step: 1 },
  'tune.mix':      { label: 'MİKS', min: 0, max: 100, def: 100, fmt: fmtPct },
  'tune.vibDepth': { label: 'DERİNLİK', min: 0, max: 100, def: 0, fmt: (v) => `${Math.round(v)} cent` },
  'tune.vibRate':  { label: 'HIZ', min: 2, max: 9, def: 5.5, fmt: (v) => `${v.toFixed(1)} Hz` },
  'tune.detune':   { label: 'DETUNE', min: 430, max: 450, def: 440, fmt: (v) => `${v.toFixed(1)} Hz` },
  'tune.tracking': { label: 'TRACKING', min: 0, max: 100, def: 50, fmt: (v) => `${Math.round(v)}` },
  'tune.vibDelay': { label: 'GECİKME', min: 0, max: 1500, def: 300, fmt: (v) => `${Math.round(v)} ms` },
  'tune.h1Lvl': { label: 'SEVİYE', min: 0, max: 100, def: 50, fmt: fmtPct },
  'tune.h1Pan': { label: 'PAN', min: -100, max: 100, def: 0, fmt: fmtPanH, bi: true },
  'tune.h1Fmt': { label: 'FORMANT', min: -7, max: 7, def: 0, fmt: fmtSt, bi: true },
  'tune.h1Int': { def: '8vb' }, 'tune.h1On': { def: false },
  'tune.h2Lvl': { label: 'SEVİYE', min: 0, max: 100, def: 45, fmt: fmtPct },
  'tune.h2Pan': { label: 'PAN', min: -100, max: 100, def: -50, fmt: fmtPanH, bi: true },
  'tune.h2Fmt': { label: 'FORMANT', min: -7, max: 7, def: 0, fmt: fmtSt, bi: true },
  'tune.h2Int': { def: '3u' }, 'tune.h2On': { def: false },
  'tune.h3Lvl': { label: 'SEVİYE', min: 0, max: 100, def: 35, fmt: fmtPct },
  'tune.h3Pan': { label: 'PAN', min: -100, max: 100, def: 0, fmt: fmtPanH, bi: true },
  'tune.h3Fmt': { label: 'FORMANT', min: -7, max: 7, def: 0, fmt: fmtSt, bi: true },
  'tune.h3Int': { def: '8va' }, 'tune.h3On': { def: false },
  'tune.h4Lvl': { label: 'SEVİYE', min: 0, max: 100, def: 45, fmt: fmtPct },
  'tune.h4Pan': { label: 'PAN', min: -100, max: 100, def: 50, fmt: fmtPanH, bi: true },
  'tune.h4Fmt': { label: 'FORMANT', min: -7, max: 7, def: 0, fmt: fmtSt, bi: true },
  'tune.h4Int': { def: '5u' }, 'tune.h4On': { def: false },
  'gate.threshold':{ label: 'EŞİK', min: -80, max: 0, def: -50, fmt: fmtDb },
  'gate.range':    { label: 'AZALTMA', min: 0, max: 80, def: 40, fmt: (v) => `${Math.round(v)} dB` },
  'gate.attack':   { label: 'ATAK', min: 0.1, max: 50, log: true, def: 1, fmt: (v) => `${v < 10 ? v.toFixed(1) : Math.round(v)} ms` },
  'gate.hold':     { label: 'TUTMA', min: 0, max: 500, def: 60, fmt: (v) => `${Math.round(v)} ms` },
  'gate.release':  { label: 'BIRAKMA', min: 10, max: 1000, log: true, def: 150, fmt: (v) => `${Math.round(v)} ms` },
  'deess.freq':    { label: 'FREKANS', min: 2000, max: 12000, log: true, def: 6500, fmt: fmtHz },
  'deess.threshold': { label: 'EŞİK', min: -60, max: 0, def: -30, fmt: fmtDb },
  'deess.range':   { label: 'MAKS. AZALTMA', min: 0, max: 20, def: 8, fmt: (v) => `${v.toFixed(1)} dB` },
});

Object.assign(FX_NAMES, { tune: 'AUTOTUNE', gate: 'NOISE GATE', deess: 'DE-ESSER' });
FX_MENU.splice(0, FX_MENU.length,
  ['gate', 'Noise gate (gürültü kapısı)'], ['tune', 'Autotune (perde düzeltme)'], ['eq', 'Equalizer (EQ)'],
  ['comp', 'Kompresör'], ['deess', 'De-esser ("s" yumuşatıcı)'], ['delay', 'Delay (yankı)'], ['reverb', 'Reverb (oda)']);

Object.assign(FX_PRESETS, {
  tune: [
    ['Hard-Tune · rap efekti (T-Pain)', { speed: 0, humanize: 0, flex: 0, vibrato: 0, classic: true, formant: 0, transpose: 0, mix: 100, vibDepth: 0 }],
    ['Trap melodik (modern rap)', { speed: 4, humanize: 5, flex: 0, vibrato: 0, classic: false, formant: 0, transpose: 0, mix: 100, vibDepth: 0 }],
    ['R&B tatlı', { speed: 15, humanize: 20, flex: 10, vibrato: 0, classic: false, formant: 0, transpose: 0, mix: 100, vibDepth: 0 }],
    ['Doğal düzeltme (pop)', { speed: 40, humanize: 30, flex: 25, vibrato: 0, classic: false, formant: 0, transpose: 0, mix: 100, vibDepth: 0 }],
    ['Robot (Cher, vibratosuz)', { speed: 0, humanize: 0, flex: 0, vibrato: -100, classic: true, formant: 0, transpose: 0, mix: 100, vibDepth: 0 }],
    ['Hafif dokunuş (fark edilmez)', { speed: 90, humanize: 55, flex: 60, vibrato: 0, classic: false, formant: 0, transpose: 0, mix: 100, vibDepth: 0 }],
    ['Arabesk / makam – doğal', { speed: 70, humanize: 45, flex: 45, vibrato: 15, classic: false, formant: 0, transpose: 0, mix: 100, vibDepth: 0 }],
    ['Balad – canlı vibrato', { speed: 35, humanize: 35, flex: 15, vibrato: 0, classic: false, formant: 0, transpose: 0, mix: 100, vibDepth: 35, vibRate: 5.2, vibDelay: 350 }],
    ['İnce ses (chipmunk)', { speed: 10, humanize: 0, flex: 0, vibrato: 0, classic: false, formant: 4, transpose: 5, mix: 100, vibDepth: 0 }],
    ['Kalın ses (pitch down)', { speed: 10, humanize: 0, flex: 0, vibrato: 0, classic: false, formant: -3, transpose: -5, mix: 100, vibDepth: 0 }],
    ['Oktav üst katman', { speed: 15, humanize: 10, flex: 0, vibrato: 0, classic: false, formant: 0, transpose: 12, mix: 50, vibDepth: 0 }],
  ],
  gate: [
    ['Hafif – nefesleri azalt', { threshold: -50, range: 12, attack: 1, hold: 80, release: 200 }],
    ['Oda gürültüsünü kes', { threshold: -45, range: 40, attack: 0.5, hold: 60, release: 150 }],
    ['Sıkı kapı (rap)', { threshold: -38, range: 60, attack: 0.3, hold: 30, release: 80 }],
    ['Yumuşak (şarkı)', { threshold: -55, range: 20, attack: 3, hold: 120, release: 350 }],
  ],
  deess: [
    ['Erkek vokal', { freq: 5500, threshold: -30, range: 8 }],
    ['Kadın vokal', { freq: 7500, threshold: -30, range: 8 }],
    ['Hafif', { freq: 6500, threshold: -24, range: 4 }],
    ['Güçlü', { freq: 6000, threshold: -38, range: 12 }],
    ['Rap – sert "s"', { freq: 6000, threshold: -34, range: 10 }],
  ],
});
Object.assign(FX_DEFAULTS, {
  tune: { speed: 0, humanize: 0, flex: 0, vibrato: 0, classic: true, formant: 0, preserve: true, transpose: 0, mix: 100, vibDepth: 0, vibRate: 5.5, vibDelay: 300,
    h1On: false, h2On: false, h3On: false, h4On: false, h1Int: '8vb', h2Int: '3u', h3Int: '8va', h4Int: '5u',
    h1Lvl: 50, h2Lvl: 45, h3Lvl: 35, h4Lvl: 45, h1Pan: 0, h2Pan: -50, h3Pan: 0, h4Pan: 50, h1Fmt: 0, h2Fmt: 0, h3Fmt: 0, h4Fmt: 0 },
  gate: { threshold: -50, range: 40, attack: 1, hold: 60, release: 150 },
  deess: { freq: 6500, threshold: -30, range: 8, listen: false },
});
const ALL_FX = ['gate', 'tune', 'eq', 'comp', 'deess', 'delay', 'reverb'];

// ---------- Ortak küçük parçalar ----------
function grMeter(label = 'GR') {
  const bar = h('i'), num = h('div', { class: 'gr-num' }, '0.0');
  const el = h('div', { class: 'gr big' }, h('div', { class: 'gr-lbl' }, label), h('div', { class: 'gr-bar' }, bar), num);
  el.gr = (db) => { const v = Math.min(40, Math.abs(db || 0)); bar.style.height = `${(v / 40) * 100}%`; num.textContent = `−${v.toFixed(1)}`; };
  return el;
}
function toggleChip(tid, key, label, title) {
  const el = h('button', { class: 'chip', title, onclick: () => setV(tid, key, !getV(tid, key)) }, label);
  el.update = () => el.classList.toggle('on', !!getV(tid, key));
  return el;
}
function selectBox(tid, key, opts, cls = '') {
  const el = h('select', { class: `fx-sel ${cls}` }, ...opts.map(([v, l]) => h('option', { value: v }, l)));
  el.onchange = () => setV(tid, key, isNaN(Number(el.value)) ? el.value : Number(el.value));
  el.update = () => { if (document.activeElement !== el) el.value = String(getV(tid, key)); };
  return el;
}

// ---------- Canlı perde verisi ----------
S.pitch = {};
const PITCH_N = 1600; // ~8 sn
function pushPitch(tid, rows) {
  let p = S.pitch[tid];
  if (!p) p = S.pitch[tid] = { a: new Float32Array(PITCH_N * 3).fill(-1), n: 0, t: 0 };
  for (const r of rows) {
    const k = (p.n % PITCH_N) * 3;
    p.a[k] = r[0]; p.a[k + 1] = r[1]; p.a[k + 2] = r[2];
    p.n++;
  }
  p.t = performance.now();
}
const _onTickTune = onTick;
onTick = function (m) {
  _onTickTune(m);
  if (m.pitch) for (const [tid, rows] of Object.entries(m.pitch)) if (rows.length) pushPitch(tid, rows);
};

// ---------- Armoni / katman sesleri (Auto-Tune Pro 11 tarzı) ----------
const HARM_IV = [['8vb', 'Oktav alt'], ['5d', '5\'li alt'], ['3d', '3\'lü alt'], ['uni', 'Dublaj (aynı nota)'], ['3u', '3\'lü üst'], ['5u', '5\'li üst'], ['8va', 'Oktav üst']];
const hmSet = (o) => Object.fromEntries(Object.entries(o).flatMap(([i, v]) => Object.entries(v).map(([k, x]) => [`h${i}${k}`, x])));
const HARM_PRESETS = [
  ['Armoni (3\'lü + 5\'li)', 'Ana sesin üstüne gamdan 3\'lü ve 5\'li: koro gibi armoni', hmSet({ 1: { On: false }, 2: { On: true, Int: '3u', Lvl: 45, Pan: -55, Fmt: 0 }, 3: { On: false }, 4: { On: true, Int: '5u', Lvl: 38, Pan: 55, Fmt: 0 } })],
  ['Oktav katman', 'Bir oktav alt (kalın) + bir oktav üst (ince): rap hook sesi', hmSet({ 1: { On: true, Int: '8vb', Lvl: 50, Pan: 0, Fmt: 0 }, 2: { On: false }, 3: { On: true, Int: '8va', Lvl: 30, Pan: 0, Fmt: 0 }, 4: { On: false } })],
  ['Dublaj geniş', 'Aynı notada iki kopya sağa-sola: geniş, çift kayıt etkisi', hmSet({ 1: { On: true, Int: 'uni', Lvl: 60, Pan: -80, Fmt: 0.3 }, 2: { On: false }, 3: { On: false }, 4: { On: true, Int: 'uni', Lvl: 60, Pan: 80, Fmt: -0.3 } })],
  ['Koro', 'Oktav alt + 3\'lü + 5\'li + oktav üst', hmSet({ 1: { On: true, Int: '8vb', Lvl: 45, Pan: 0, Fmt: 0 }, 2: { On: true, Int: '3u', Lvl: 40, Pan: -50, Fmt: 0 }, 3: { On: true, Int: '8va', Lvl: 28, Pan: 0, Fmt: 0 }, 4: { On: true, Int: '5u', Lvl: 40, Pan: 50, Fmt: 0 } })],
  ['Derin (oktav alt)', 'Sadece bir oktav alt: karanlık, kalın efekt', hmSet({ 1: { On: true, Int: '8vb', Lvl: 65, Pan: 0, Fmt: 0 }, 2: { On: false }, 3: { On: false }, 4: { On: false } })],
];
function harmBox(tid, reg) {
  const same = (k, x) => { const c = getV(tid, `tune.${k}`); return typeof x === 'number' ? Math.abs(c - x) < 0.01 : (c ?? false) === x; };
  const pre = h('div', { class: 'hm-pre' },
    ...HARM_PRESETS.map(([l, ti, v], i) => h('button', { class: 'chip', 'data-i': i, title: ti, onclick: () => applyFXPreset(tid, 'tune', v) }, l)),
    h('button', { class: 'chip hm-off', title: 'Bütün armoni seslerini kapat', onclick: () => applyFXPreset(tid, 'tune', hmSet({ 1: { On: false }, 2: { On: false }, 3: { On: false }, 4: { On: false } })) }, 'KAPAT'));
  pre.update = () => {
    $$('button[data-i]', pre).forEach((b) => {
      const v = HARM_PRESETS[+b.dataset.i][2];
      // kapalı seslerin diğer ayarları önemsiz
      b.classList.toggle('on', Object.entries(v).every(([k, x]) => { const n = k.slice(0, 2); return v[`${n}On`] === false && k !== `${n}On` ? true : same(k, x); }));
    });
  };
  reg(pre);
  const cards = [1, 2, 3, 4].map((i) => {
    const on = reg(toggleChip(tid, `tune.h${i}On`, `SES ${i}`, 'Bu armoni sesini aç / kapat'));
    const iv = reg(selectBox(tid, `tune.h${i}Int`, HARM_IV, 'hm-iv'));
    const ks = ['Lvl', 'Pan', 'Fmt'].map((k) => reg(knob(tid, `tune.h${i}${k}`, 40)));
    const card = h('div', { class: 'hm-card' }, h('div', { class: 'hm-top' }, on, iv), h('div', { class: 'knobs' }, ...ks));
    card.update = () => card.classList.toggle('on', !!getV(tid, `tune.h${i}On`));
    reg(card);
    return card;
  });
  return h('div', { class: 'tn-box tn-harm' },
    h('div', { class: 'tn-lbl' }, 'ARMONİ / KATMAN  ·  ana sesten gamdaki notalarla ek sesler üretir'),
    pre, h('div', { class: 'hm-grid' }, ...cards));
}

// ---------- Autotune gövdesi ----------
function tuneBody(tid, reg) {
  const t = () => trackOf(tid).fx.tune;
  // Ton
  const keySel = selectBox(tid, 'tune.key', NOTE_TR.map((n, i) => [i, `${n} (${NOTE_EN[i]})`]), 'key');
  const scaleSel = h('select', { class: 'fx-sel scale' }, ...SCALES.map(([v, l]) => h('option', { value: v }, l)), h('option', { value: 'custom' }, 'Özel (klavyeden)'));
  scaleSel.onchange = () => setV(tid, 'tune.scale', scaleSel.value);
  scaleSel.update = () => { if (document.activeElement !== scaleSel) scaleSel.value = t().scale; };
  reg(keySel); reg(scaleSel);
  const keyInfo = h('div', { class: 'tn-keyinfo' });
  const findBtn = h('button', { class: 'tn-find', title: 'Ton Bulucu eklentisini açar (F6): beat\'in tonunu ve akordunu bulup bu kanala uygular', onclick: () => openKeyFinder() }, '✦ Ton bulucu');
  keyInfo.update = () => {
    const m = tuneMask(t());
    const on = m.map((v, i) => (v === 1 ? NOTE_TR[i] : null)).filter(Boolean);
    keyInfo.textContent = on.length === 12 ? 'Tüm notalar' : on.join(' · ');
  };
  reg(keyInfo);
  const keyRes = h('div', { class: 'tn-keyres' });
  keyRes.update = () => {
    const r = typeof songKey === 'function' ? songKey() : null;
    const cur = t();
    keyRes.hidden = !r;
    if (!r) return;
    const [rk, rs] = kfRel(r.key, r.scale);
    const match = cur.scale !== 'custom' && ((cur.key === r.key && cur.scale === r.scale) || (cur.key === rk && cur.scale === rs));
    keyRes.replaceChildren(h('b', {}, `Beat: ${kfName(r.key, r.scale)} (${kfEn(r.key, r.scale)})`), h('span', {}, ` · güven %${r.conf}`),
      match ? h('span', { class: 'ok' }, ' · bu kanal uyumlu ✔')
        : h('button', { class: 'tn-use', onclick: () => kfApply([tid]) }, 'Bu kanala uygula'));
    keyRes.classList.toggle('unsure', r.conf < 60);
  };
  reg(keyRes);
  // Detone düzeltme (çevrimdışı, nota nota)
  const hasRec = () => trackOf(tid).clips.length > 0;
  const fixed = () => trackOf(tid).clips.some((c) => c.orig);
  const fixBtn = h('button', { class: 'tn-find fix', title: 'Kaydın tamamını dinler, sesine en uygun tonu bulur; her notayı o tondaki doğru notaya oturtur, notanın içindeki kaymayı giderir. Vibrato ve geçişler doğal kalır.', onclick: () => {
    if (!hasRec()) return toast('Bu kanalda düzeltilecek kayıt yok', 'warn');
    fixBtn.disabled = true; fixBtn.textContent = 'Düzeltiliyor…';
    S.fixFor = tid;
    // ton sesin kendisinden bulunur; beat'in tonu biliniyorsa ve sese neredeyse aynı uyuyorsa o seçilir
    const sk = songKey();
    cmd({ cmd: 'fixPitch', id: tid, autoKey: true, ...(sk && /^(major|minor)$/.test(sk.scale) ? { preferKey: sk.key, preferScale: sk.scale } : {}) });
    setTimeout(() => { if (S.fixFor === tid) { S.fixFor = null; fixBtn.disabled = false; fixBtn.update(); } }, 60000);
  } }, '');
  fixBtn.update = () => {
    if (S.fixFor === tid) return;
    fixBtn.disabled = false;
    const fm = trackOf(tid).fixMask;
    const stale = fixed() && fm && JSON.stringify(fm) !== JSON.stringify(tuneMask(t()));
    fixBtn.textContent = stale ? '⚠ Ton değişti · yeniden düzelt' : fixed() ? '✔ Detoneler düzeltildi · yeniden' : '♪ Detoneleri düzelt';
    fixBtn.title = stale ? 'Kayıt başka bir tona göre düzeltilmiş; şu anki ton farklı. Beat\'le uyumsuz (detone) duyulur. Tıkla: şu anki tona göre yeniden düzelt.' : fixBtn.title;
    fixBtn.classList.toggle('done', fixed() && !stale);
    fixBtn.classList.toggle('stale', !!stale);
  };
  const undoFix = h('button', { class: 'tn-undo', title: 'Kaydın düzeltilmemiş özgün hâline dön', onclick: () => cmd({ cmd: 'unfixPitch', id: tid }) }, 'Özgün hâli');
  undoFix.update = () => { undoFix.hidden = !fixed(); };
  reg(fixBtn); reg(undoFix);
  const graphBtn = h('button', { class: 'tn-find graph', title: 'Nota düzenleyici: kaydın notalarını gör, istediğin notayı sürükleyip düzelt', onclick: () => openGraph(tid) }, '◧ GRAPH · notaları düzenle');
  // Giriş tipi
  const inSeg = h('div', { class: 'seg3 tn-input' }, INPUT_TYPES.map(([v, l]) => h('button', { 'data-v': v, onclick: () => setV(tid, 'tune.input', v) }, l)));
  const latEl = h('div', { class: 'tn-lat' });
  inSeg.update = () => {
    $$('button', inSeg).forEach((b) => b.classList.toggle('on', b.dataset.v === t().input));
    latEl.textContent = `Gecikme ${tuneLatencyMs(t().input).toFixed(0)} ms (çalarken otomatik telafi edilir)`;
  };
  reg(inSeg);

  // Perde ekranı (geçmiş) + ortadaki kadran
  const cv = h('canvas', { class: 'tn-canvas' });
  const dial = h('canvas', { class: 'tn-dial' });
  const display = h('div', { class: 'tn-display' }, cv);
  display.live = { cv, dial, view: null, hold: false };
  const holdBtn = h('button', { class: 'tn-holdbtn', title: 'Ekranı dondur: son notayı ve perde eğrisini incelemek için', onclick: () => {
    display.live.hold = !display.live.hold; holdBtn.classList.toggle('on', display.live.hold);
  } }, '❄ HOLD');
  // Düğmeler: Auto-Tune düzeni — solda Retune/Flex, ortada kadran, sağda Humanize/Natural Vibrato
  const speed = reg(knob(tid, 'tune.speed', 104));
  speed.classList.add('big');
  speed.append(h('div', { class: 'tn-hint' }, h('span', {}, 'EFEKT'), h('span', {}, 'DOĞAL')));
  speed.title = '0–5 ms: rapçilerin kullandığı autotune efekti (notalar arası basamak gibi atlar). 20–80 ms: fark edilmeyen doğal düzeltme.';
  const flex = reg(knob(tid, 'tune.flex', 64));
  flex.title = 'Notaya zaten yakın söylenen yerlere dokunmaz. Efekt için 0.';
  const hum = reg(knob(tid, 'tune.humanize', 64));
  hum.title = 'Uzun tutulan notalarda düzeltmeyi yumuşatır (doğallık). Efekt için 0.';
  const natv = reg(knob(tid, 'tune.vibrato', 64));
  natv.title = 'Sesindeki vibratoyu azaltır (−) ya da artırır (+).';
  const ks2 = ['tune.formant', 'tune.transpose', 'tune.mix'].map((k) => reg(knob(tid, k, 50)));
  const ks3 = ['tune.detune', 'tune.tracking'].map((k) => reg(knob(tid, k, 50)));
  ks3[0].title = 'Akort referansı (La4). Beat 440 Hz\'e göre akortlu değilse Ton Bulucu bunu otomatik ayarlar.';
  ks3[1].title = 'Perde takibi: düşük = sadece temiz ses düzeltilir, yüksek = nefesli/pürüzlü ses de düzeltilir';
  const preserve = reg(toggleChip(tid, 'tune.preserve', 'FORMANT KORUMA', 'Açıkken ses rengi (formant) korunur; kapalıyken perdeyle birlikte değişir'));
  const classic = reg(toggleChip(tid, 'tune.classic', 'CLASSIC', 'Klasik Auto-Tune 5 karakteri: notalar arası daha keskin atlar, vibratoyu da düzleştirir. Hard-Tune için açık.'));
  const vib = ['tune.vibDepth', 'tune.vibRate', 'tune.vibDelay'].map((k) => reg(knob(tid, k, 46)));
  // Stil düğmeleri (tek tıkla hazır ayar)
  const STYLES = [['HARD-TUNE', 0, 'Rapçilerin kullandığı autotune efekti: robotik, basamaklı'], ['TRAP', 1, 'Modern melodik rap: efekt belirgin ama biraz daha yumuşak'],
    ['R&B', 2, 'Tatlı, hafif efekt'], ['DOĞAL', 3, 'Fark edilmeyen ton düzeltme']];
  const styles = h('div', { class: 'tn-styles' }, STYLES.map(([l, i, ti]) => h('button', { 'data-i': i, title: ti, onclick: () => applyFXPreset(tid, 'tune', FX_PRESETS.tune[i][1]) }, l)));
  styles.update = () => {
    const m = matchPreset('tune', t());
    $$('button', styles).forEach((b) => b.classList.toggle('on', +b.dataset.i === m));
  };
  reg(styles);
  const adv = h('details', { class: 'tn-adv' });
  adv.open = localStorage.getItem('wsx.tuneAdv') === '1';
  adv.addEventListener('toggle', () => localStorage.setItem('wsx.tuneAdv', adv.open ? '1' : '0'));
  // Klavye
  const kb = h('div', { class: 'tn-kb' });
  const WHITE = [0, 2, 4, 5, 7, 9, 11], BLACK = [[1, 1], [3, 2], [6, 4], [8, 5], [10, 6]];
  const keys = [];
  const mk = (i, black) => {
    const el = h('button', { class: `tk ${black ? 'b' : 'w'}`, title: 'Tıkla: hedef / kaldır · Sağ tık: dokunma (bypass)' }, h('span', {}, NOTE_TR[i]));
    el.addEventListener('click', () => setNote(tid, i, tuneMask(t())[i] === 1 ? 0 : 1));
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); setNote(tid, i, tuneMask(t())[i] === 2 ? 1 : 2); });
    keys[i] = el;
    return el;
  };
  WHITE.forEach((i) => kb.append(mk(i, false)));
  BLACK.forEach(([i, pos]) => { const el = mk(i, true); el.style.left = `calc(${(pos / 7) * 100}% - 4.6%)`; kb.append(el); });
  kb.update = () => { const m = tuneMask(t()); keys.forEach((el, i) => { el.classList.toggle('on', m[i] === 1); el.classList.toggle('byp', m[i] === 2); }); };
  kb.keys = keys;
  reg(kb);
  display.kb = kb;
  reg(display);
  S.tuneDisplays = S.tuneDisplays || new Map();
  S.tuneDisplays.set(tid, display);

  adv.append(h('summary', {}, 'GELİŞMİŞ  ·  formant, transpoze, akort, vibrato oluştur'),
    h('div', { class: 'tn-advgrid' },
      h('div', { class: 'tn-box' }, h('div', { class: 'tn-lbl' }, 'SES RENGİ'), h('div', { class: 'knobs' }, ...ks2), h('div', { class: 'tn-row c' }, preserve)),
      h('div', { class: 'tn-box' }, h('div', { class: 'tn-lbl' }, 'AKORT / TAKİP'), h('div', { class: 'knobs' }, ...ks3), latEl),
      h('div', { class: 'tn-box' }, h('div', { class: 'tn-lbl' }, 'VİBRATO OLUŞTUR'), h('div', { class: 'knobs' }, ...vib))));
  return [
    h('div', { class: 'tn-hdr' },
      h('div', { class: 'tn-field' }, h('div', { class: 'tn-lbl' }, 'INPUT TYPE'), inSeg),
      h('div', { class: 'tn-field' }, h('div', { class: 'tn-lbl' }, 'KEY'), keySel),
      h('div', { class: 'tn-field grow' }, h('div', { class: 'tn-lbl' }, 'SCALE'), scaleSel),
      h('div', { class: 'tn-field' }, h('div', { class: 'tn-lbl' }, '\u00a0'), findBtn)),
    h('div', { class: 'tn-sub' }, keyInfo, keyRes),
    h('div', { class: 'tn-stage' },
      h('div', { class: 'tn-col' }, speed, flex),
      h('div', { class: 'tn-center' }, styles, dial, h('div', { class: 'tn-row c' }, holdBtn, classic)),
      h('div', { class: 'tn-col' }, hum, natv)),
    display,
    h('div', { class: 'tn-box tn-kbbox' }, h('div', { class: 'tn-lbl' }, 'NOTALAR  ·  altın: hedef  ·  sönük: kaldırıldı  ·  mavi: dokunma (sağ tık)'), kb),
    h('div', { class: 'tn-fixbar' }, h('span', { class: 'tn-lbl' }, 'KAYDI DÜZELT'), fixBtn, graphBtn, undoFix),
    harmBox(tid, reg),
    adv,
  ];
}

function setNote(tid, i, v) {
  const t = trackOf(tid)?.fx.tune;
  if (!t) return;
  const m = tuneMask(t).slice();
  m[i] = v;
  t.scale = 'custom'; t.notes = m; t.on = true;
  cmd({ cmd: 'updateFX', id: tid, section: 'tune', values: { scale: 'custom', notes: m, on: true } });
  updateWindows();
}

// Perde ekranını çiz (her karede)
// Auto-Tune tarzı kadran: −100…+100 cent; söylenen sapma (yeşil/kırmızı çizgi), düzeltme miktarı (altın yay), ortada nota
function drawTuneDial(cv, t, lastIn, lastOut, lastT, stale) {
  const W = cv.clientWidth, H = cv.clientHeight;
  if (!W) return;
  const dpr = devicePixelRatio || 1;
  if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const cx = W / 2, cy = H / 2 + 6, R = Math.min(W, H) / 2 - 18;
  const A = (c) => (-90 + (c / 100) * 125) * Math.PI / 180;   // cent → açı (üst = 0)
  // zemin
  const bg = g.createRadialGradient(cx, cy - R * 0.3, R * 0.1, cx, cy, R * 1.05);
  bg.addColorStop(0, '#1d1f24'); bg.addColorStop(1, '#0c0d0f');
  g.fillStyle = bg; g.beginPath(); g.arc(cx, cy, R * 0.74, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#25272d'; g.lineWidth = 1; g.stroke();
  const live = lastIn > 0 && !stale;
  const tgt = live ? (lastT > 0 ? lastT : Math.round(lastIn)) : null;
  const dev = live ? Math.max(-100, Math.min(100, (lastIn - tgt) * 100)) : null;
  const corr = live && t.on ? Math.max(-100, Math.min(100, (lastOut - lastIn) * 100)) : 0;
  // çentikler
  for (let c = -100; c <= 100; c += 4) {
    const a = A(c), major = c % 25 === 0;
    const r0 = R * (major ? 0.8 : 0.84), r1 = R * 0.95;
    let col = c === 0 ? '#e6e7ea' : major ? '#5b5e66' : '#2f3138';
    if (live && t.on && corr && ((c <= 0 && c >= -corr) || (c >= 0 && c <= -corr))) col = '#e0a458';   // düzeltme yayı
    if (live && Math.abs(c - dev) < 2.5) col = Math.abs(dev) < 10 ? '#7fb7a4' : '#e5484d';
    g.strokeStyle = col; g.lineWidth = major ? 2 : 1.6;
    g.beginPath(); g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0); g.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); g.stroke();
  }
  g.fillStyle = '#6f727b'; g.font = '500 10px ui-monospace, Menlo, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const c of [-100, -50, 0, 50, 100]) {
    const a = A(c);
    g.fillText(c > 0 ? `+${c}` : `${c}`, cx + Math.cos(a) * (R + 9), cy + Math.sin(a) * (R + 9));
  }
  // nota
  if (live) {
    const pc = ((Math.round(tgt) % 12) + 12) % 12;
    g.fillStyle = t.on ? '#f2c982' : '#c9ccd2';
    g.shadowColor = 'rgba(242,201,130,.35)'; g.shadowBlur = t.on ? 18 : 0;
    g.font = `700 ${Math.round(R * 0.42)}px ui-rounded, -apple-system, system-ui`;
    g.fillText(NOTE_EN[pc], cx, cy - R * 0.08);
    g.shadowBlur = 0;
    g.font = `600 ${Math.round(R * 0.13)}px system-ui`; g.fillStyle = '#9a9da5';
    g.fillText(`${NOTE_TR[pc]}${Math.floor(Math.round(tgt) / 12) - 1}`, cx, cy + R * 0.25);
    g.font = '600 11px ui-monospace, Menlo, monospace';
    g.fillStyle = Math.abs(dev) < 10 ? '#7fb7a4' : '#e5a05a';
    g.fillText(`${dev > 0 ? '+' : ''}${Math.round(dev)} cent`, cx, cy + R * 0.45);
  } else {
    g.fillStyle = '#3f4249'; g.font = `700 ${Math.round(R * 0.36)}px ui-rounded, -apple-system, system-ui`;
    g.fillText('—', cx, cy - R * 0.05);
    g.font = '500 10.5px system-ui'; g.fillStyle = '#555861';
    g.fillText(stale ? 'çalınca görünür' : 'ses yok', cx, cy + R * 0.35);
  }
  g.textAlign = 'start'; g.textBaseline = 'alphabetic';
}

function drawTuneDisplays() {
  if (!S.tuneDisplays) return;
  for (const [tid, d] of S.tuneDisplays) {
    if (!d.isConnected) { S.tuneDisplays.delete(tid); continue; }
    if (d.live.hold) continue;          // HOLD: ekran donar
    const t = trackOf(tid)?.fx?.tune;
    if (!t) continue;
    const { cv } = d.live;
    const W = cv.clientWidth, H = cv.clientHeight;
    if (!W) continue;
    const dpr = devicePixelRatio || 1;
    if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const p = S.pitch[tid];
    const N = Math.min(800, PITCH_N);         // 4 sn görünür
    const mask = tuneMask(t);
    // görünür aralık: son perdelerin ortası ± 7 yarım ton (yumuşak takip)
    let lastIn = -1, lastOut = -1, lastT = -1;
    if (p && p.n) {
      for (let k = 1; k <= Math.min(40, p.n); k++) {
        const j = ((p.n - k) % PITCH_N) * 3;
        if (p.a[j] > 0) { lastIn = p.a[j]; lastOut = p.a[j + 1]; lastT = p.a[j + 2]; break; }
      }
    }
    const stale = !p || performance.now() - p.t > 400;
    // görünür bölgedeki en alçak/en yüksek perdeye göre ekranı yumuşakça kaydır
    let vmin = 1e9, vmax = -1e9;
    if (p && p.n) for (let k = Math.max(0, p.n - 800); k < p.n; k++) {
      const j = (k % PITCH_N) * 3;
      for (const o of [0, 1]) { const v = p.a[j + o]; if (v > 0) { if (v < vmin) vmin = v; if (v > vmax) vmax = v; } }
    }
    const want = vmax > 0 ? [(vmin + vmax) / 2, Math.max(13, vmax - vmin + 5)] : null;
    if (want) d.live.view = d.live.view ? [d.live.view[0] + (want[0] - d.live.view[0]) * 0.05, d.live.view[1] + (want[1] - d.live.view[1]) * 0.05] : want;
    const mid = d.live.view?.[0] ?? 57;
    const span = d.live.view?.[1] ?? 15;
    const lo = mid - span / 2;
    const y = (m) => H - ((m - lo) / span) * H;
    const labelW = 44;
    // satırlar
    g.font = '600 10px ui-monospace, Menlo, monospace';
    g.textBaseline = 'middle';
    for (let n = Math.floor(lo); n <= lo + span + 1; n++) {
      const pc = ((n % 12) + 12) % 12;
      const yy = y(n);
      const st = mask[pc];
      g.fillStyle = st === 1 ? 'rgba(224,164,88,.07)' : st === 2 ? 'rgba(110,150,220,.07)' : 'rgba(0,0,0,.25)';
      g.fillRect(labelW, yy - H / span / 2, W - labelW, H / span);
      g.strokeStyle = '#1b1c20';
      g.beginPath(); g.moveTo(labelW, Math.round(yy - H / span / 2) + 0.5); g.lineTo(W, Math.round(yy - H / span / 2) + 0.5); g.stroke();
      g.fillStyle = st === 1 ? '#e0a458' : st === 2 ? '#8fa6d6' : '#3f4249';
      if (lastT > 0 && Math.round(lastT) === n && !stale) { g.fillStyle = '#16120b'; g.fillRect(0, yy - H / span / 2, labelW - 4, H / span); g.fillStyle = '#f2c982'; }
      g.fillText(`${NOTE_TR[pc]}${Math.floor(n / 12) - 1}`, 6, yy);
    }
    g.fillStyle = '#0c0d0f'; g.fillRect(labelW - 4, 0, 1, H);
    // çizgiler
    if (p && p.n) {
      const dx = (W - labelW) / N;
      const line = (off, color, width) => {
        g.strokeStyle = color; g.lineWidth = width; g.lineJoin = 'round';
        g.beginPath();
        let pen = false;
        for (let k = 0; k < N; k++) {
          const idx = p.n - N + k;
          if (idx < 0) continue;
          const v = p.a[(idx % PITCH_N) * 3 + off];
          if (v <= 0) { pen = false; continue; }
          const xx = labelW + k * dx, yy = y(v);
          pen ? g.lineTo(xx, yy) : g.moveTo(xx, yy);
          pen = true;
        }
        g.stroke();
      };
      line(0, 'rgba(127,183,164,.85)', 1.5);
      line(1, t.on ? '#f2c982' : 'rgba(150,150,160,.5)', 2.2);
      g.lineWidth = 1;
    }
    // kadran
    drawTuneDial(d.live.dial, t, lastIn, lastOut, lastT, stale);
    // klavyede şu an söylenen ve hedef
    const keys = d.kb.keys;
    keys.forEach((el, i) => {
      el.classList.toggle('sing', lastIn > 0 && !stale && ((Math.round(lastIn) % 12) + 12) % 12 === i);
      el.classList.toggle('hit', lastT > 0 && !stale && ((Math.round(lastT) % 12) + 12) % 12 === i);
    });
  }
}

// ---------- Gate ve de-esser gövdeleri ----------
function gateBody(tid, reg) {
  const gr = grMeter('GR');
  const body = [h('div', { class: 'dyn-row' },
    h('div', { class: 'knobs' }, ...['gate.threshold', 'gate.range'].map((k) => reg(knob(tid, k, 58)))),
    gr),
  h('div', { class: 'knobs' }, ...['gate.attack', 'gate.hold', 'gate.release'].map((k) => reg(knob(tid, k, 48)))),
  h('p', { class: 'fx-note' }, 'Eşiğin altındaki sesleri (oda gürültüsü, nefes, kulaklık sızıntısı) kısar. Eşiği, sessiz kısımlardaki gürültünün biraz üstüne ayarla.')];
  body.gr = gr;
  return body;
}
function deessBody(tid, reg) {
  const gr = grMeter('GR');
  const listen = reg(toggleChip(tid, 'deess.listen', 'SADECE "S" SESİNİ DİNLE', 'Neyin kısıldığını duymak için aç; ayarlayınca kapat'));
  const body = [h('div', { class: 'dyn-row' },
    h('div', { class: 'knobs' }, ...['deess.freq', 'deess.threshold', 'deess.range'].map((k) => reg(knob(tid, k, 58)))),
    gr),
  h('div', { class: 'tn-row c' }, listen),
  h('p', { class: 'fx-note' }, 'Sert "s", "ş", "ç" seslerini sadece o anlarda yumuşatır. Erkek vokalde 5–6 kHz, kadın vokalde 7–8 kHz civarı iyi başlangıçtır.')];
  body.gr = gr;
  return body;
}

// fx.js'in pencere gövdesi bu efektler için buraya yönlensin
const _fxBodyBase = fxBody;
fxBody = function (tid, sec, reg) {
  if (sec === 'tune') return tuneBody(tid, reg);
  if (sec === 'gate') { const b = gateBody(tid, reg); S.grEls = S.grEls || new Map(); S.grEls.set(`${tid}:gate`, b.gr); return b; }
  if (sec === 'deess') { const b = deessBody(tid, reg); S.grEls = S.grEls || new Map(); S.grEls.set(`${tid}:deess`, b.gr); return b; }
  return _fxBodyBase(tid, sec, reg);
};

const _drawGRBase = drawGR;
drawGR = function () {
  _drawGRBase();
  if (S.grEls) for (const [k, el] of S.grEls) {
    if (!el.isConnected) { S.grEls.delete(k); continue; }
    const target = Math.abs(S.gr?.[k] ?? 0);
    el.shown = Math.max(target, (el.shown ?? 0) * 0.88);
    el.gr(el.shown);
  }
  drawTuneDisplays();
};

// Anahtar bulma sonucu
S.on ??= {};
S.on.pitchFixed = (m) => {
  S.fixFor = null;
  const tr = trackOf(m.id);
  // bulunan ton autotune'a da yazılır (canlı autotune açık kalır, aynı tonda çalışır)
  if (m.key >= 0 && tr?.fx?.tune) { tr.fx.tune.key = m.key; tr.fx.tune.scale = m.scale; }
  updateWindows();
  if (m.live) return;   // graph'tan anlık düzenleme: her seferinde bildirim gösterme
  const kn = m.key >= 0 ? `Sesine en uygun ton: ${kfName(m.key, m.scale)}. ` : '';
  toast(kn + (m.moved ? `${m.notes} notadan ${m.moved} tanesi doğru notaya oturtuldu (ortalama sapma ${m.before} cent → ~0).`
    : `Notalar zaten yerindeydi (${m.notes} nota), sadece küçük kaymalar giderildi.`));
};
