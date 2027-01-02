// IndexedDB: keeps every record on the device so the app works with no internet.
// Stores: rows ("table:id" -> row), outbox (changes not yet uploaded), meta (settings, sync cursors).
let dbp = null;
function open() {
  return dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open(window.__DEMO__ ? 'cgpos-demo' : 'cgpos2', 1);
    r.onupgradeneeded = () => { const d = r.result; for (const s of ['rows', 'outbox', 'meta']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}
function req(store, mode, fn) {
  return open().then(d => new Promise((res, rej) => {
    const t = d.transaction(store, mode), s = t.objectStore(store);
    let out; const r = fn(s);
    if (r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  }));
}
export const put = (store, key, value) => req(store, 'readwrite', s => s.put(value, key));
export const del = (store, key) => req(store, 'readwrite', s => s.delete(key));
export const get = (store, key) => req(store, 'readonly', s => s.get(key));
export const clear = store => req(store, 'readwrite', s => s.clear());
export function entries(store) {
  return open().then(d => new Promise((res, rej) => {
    const out = [], t = d.transaction(store, 'readonly'), c = t.objectStore(store).openCursor();
    c.onsuccess = () => { const k = c.result; if (k) { out.push({ key: k.key, value: k.value }); k.continue(); } };
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error);
  }));
}
// Several writes in one transaction (faster for big downloads).
export function putMany(store, pairs) {
  if (!pairs.length) return Promise.resolve();
  return open().then(d => new Promise((res, rej) => {
    const t = d.transaction(store, 'readwrite'), s = t.objectStore(store);
    for (const [k, v] of pairs) s.put(v, k);
    t.oncomplete = () => res(); t.onerror = () => rej(t.error);
  }));
}
