// Tarayıcı deposu (IndexedDB): projeler, ayarlar, yedekler ve ses dosyaları.
// kv:    'settings' | 'proj:<klasör>' | 'meta:<klasör>' (değişme zamanı) | 'bak:<klasör>:<ad>'
// files: '<klasör>/<yol>' → Blob
const DB_NAME = 'w-studiox', DB_VER = 1;
let dbp = null;

function db() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, DB_VER);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
      if (!d.objectStoreNames.contains('files')) d.createObjectStore('files');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}

async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then((v) => { out = v; });
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const kv = {
  get: (k) => tx('kv', 'readonly', (s) => req(s.get(k))),
  set: (k, v) => tx('kv', 'readwrite', (s) => { s.put(v, k); }),
  del: (k) => tx('kv', 'readwrite', (s) => { s.delete(k); }),
  keys: (prefix) => tx('kv', 'readonly', (s) => req(s.getAllKeys(IDBKeyRange.bound(prefix, prefix + '￿')))),
};

export const files = {
  get: (k) => tx('files', 'readonly', (s) => req(s.get(k))),
  set: (k, blob) => tx('files', 'readwrite', (s) => { s.put(blob, k); }),
  del: (k) => tx('files', 'readwrite', (s) => { s.delete(k); }),
  keys: (prefix) => tx('files', 'readonly', (s) => req(s.getAllKeys(IDBKeyRange.bound(prefix, prefix + '￿')))),
  has: async (k) => (await tx('files', 'readonly', (s) => req(s.count(k)))) > 0,
};

/// Bir projeyi (json + bütün dosyaları) sil
export async function deleteProject(folder) {
  for (const k of await files.keys(folder + '/')) await files.del(k);
  for (const k of await kv.keys('bak:' + folder + ':')) await kv.del(k);
  await kv.del('proj:' + folder);
  await kv.del('meta:' + folder);
}

/// Depolama kotası: tarayıcıdan kalıcı depolama iste (silinmesin)
export async function persist() {
  try { if (navigator.storage?.persist) await navigator.storage.persist(); } catch {}
}
