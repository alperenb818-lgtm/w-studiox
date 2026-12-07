// Tarayıcı sürümü köprüsü: arayüzün sunucuya yaptığı istekleri (fetch /api/…, EventSource /events)
// sayfanın içindeki ses motoruna yönlendirir. Arayüz dosyaları değişmeden çalışır.
(() => {
  'use strict';
  window.WSX_BROWSER = true;
  const B = new URL('.', document.currentScript.src).href;
  const realFetch = window.fetch.bind(window);
  let studio = null, engine = null;
  const ready = import(B + 'engine.js').then(async (m) => {
    engine = m; studio = m.studio; window.WSX = m;
    m.onEmit((o) => { const s = JSON.stringify(o); for (const es of sources) es._msg(s); });
    try { const s = await import(B + 'suite.js'); s.install?.(studio); } catch (e) { console.warn('W-Master yüklenemedi', e); }
    try { const x = await import(B + 'extras.js'); x.install?.(studio); } catch (e) { console.warn('ek özellikler yüklenemedi', e); }
    await studio.init();
    return studio;
  });

  // komutlar sırayla işlenir
  let queue = Promise.resolve();
  const run = (fn) => (queue = queue.then(fn).catch((e) => console.error(e)));

  let pendingOpenZip = false;
  function pickFile(accept) {
    return new Promise((res) => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = accept;
      inp.onchange = () => res(inp.files[0] || null);
      inp.click();
    });
  }

  const ok = (body = null, status = 204) => new Response(body, { status });
  const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'Content-Type': 'application/json' } });

  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    if (url.origin !== location.origin) return realFetch(input, init);
    const p = decodeURIComponent(url.pathname.replace(/^.*?\/(api|project)\//, '/$1/'));
    if (p === '/api/cmd') {
      const c = JSON.parse(init.body);
      if (c.cmd === 'openProjectFrom') {
        pendingOpenZip = false;
        const f = await pickFile('.zip,application/zip');
        if (f) run(async () => { await ready; await studio.openProjectZip(f); });
        return ok();
      }
      run(async () => { await ready; await studio.handle(c); });
      return ok();
    }
    if (p === '/api/upload') {
      const body = init.body, q = url.searchParams;
      run(async () => {
        await ready;
        if (q.get('kind') === 'ref') await studio.suiteRefBlob?.(body, q.get('name') || body.name);
        else await studio.importBlob(body, q.get('name') || body.name, q.get('track') || null, Number(q.get('start') || 0));
      });
      return ok();
    }
    if (p === '/api/chooseFolder') return json({ folder: 'tarayici' });
    if (p === '/api/reveal') {
      const { path } = JSON.parse(init.body || '{}');
      await ready;
      const name = String(path || '').split('/').pop();
      const b = studio.exports.get(name);
      if (b) engine.download(b, name);
      return ok();
    }
    if (p.startsWith('/project/')) {
      await ready;
      const rel = p.slice('/project/'.length);
      const { files } = await import(B + 'store.js');
      const b = await files.get(studio.folder + '/' + rel);
      if (!b) return ok(null, 404);
      return new Response(b, { status: 200 });
    }
    return realFetch(input, init);
  };

  // Olay akışı
  const sources = new Set();
  const RealES = window.EventSource;
  window.EventSource = class {
    constructor(u) {
      if (!String(u).endsWith('/events')) return new RealES(u);
      this.onmessage = null; this.onerror = null; this.readyState = 1;
      sources.add(this);
      ready.then(() => { studio.emitDevices(); studio.emitState(); });
    }
    _msg(data) { this.onmessage?.({ data }); }
    close() { sources.delete(this); }
    addEventListener() {}
  };

  // Ses tarayıcıda ancak bir tıklamayla başlar: başlangıç perdesi
  function gate() {
    const el = document.createElement('div');
    el.id = 'wsxStart';
    el.innerHTML = `<div class="wsx-start-box"><div class="wsx-start-logo">W-Studio<b>X</b></div>
      <p>Kayıt, miks ve mastering stüdyosu. Tarayıcında çalışır, sesin bilgisayarından dışarı çıkmaz.</p>
      <button id="wsxStartBtn">Stüdyoyu aç</button>
      <small>Chrome ya da Edge önerilir · Windows ve Mac</small></div>`;
    const st = document.createElement('style');
    st.textContent = `#wsxStart{position:fixed;inset:0;z-index:99999;display:grid;place-items:center;background:rgba(8,9,11,.92);backdrop-filter:blur(6px);font-family:-apple-system,Segoe UI,sans-serif}
      .wsx-start-box{text-align:center;max-width:420px;padding:34px 30px;border-radius:16px;background:#15161a;border:1px solid #2a2c31;color:#d9dbe0}
      .wsx-start-logo{font-size:30px;font-weight:800;letter-spacing:1px;margin-bottom:10px}.wsx-start-logo b{color:#e0a458}
      .wsx-start-box p{font-size:13.5px;line-height:1.5;color:#9a9da5;margin:0 0 20px}
      #wsxStartBtn{height:42px;padding:0 26px;border-radius:10px;border:0;background:#e0a458;color:#1a1206;font-weight:800;font-size:15px;cursor:pointer}
      .wsx-start-box small{display:block;margin-top:14px;color:#6a6d76;font-size:11px}`;
    document.head.append(st);
    document.body.append(el);
    const btn = el.querySelector('#wsxStartBtn');
    btn.onclick = async () => {
      btn.disabled = true; btn.textContent = 'Açılıyor…';
      await ready;
      await studio.startAudio();
      el.remove();
    };
    // sekme geri gelince ses bağlamı askıdaysa sürdür
    document.addEventListener('visibilitychange', () => { if (!document.hidden && studio?.ctx?.state === 'suspended') studio.ctx.resume(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', gate); else gate();
})();
