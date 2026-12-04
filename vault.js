// Toolkit App · vault.js (0.6)
// A locked copy of your Hub on this Mac, so the app opens at once (online or not) and catches up in the background.
// What's kept: the tabs your Toolkit Helper handed over at the last read, your Hub's code, and the changes you made
// since (with the ones still on their way to your Hub, so none is lost if the app closes while offline).
// How it's locked: AES-GCM, with a key made from your app key (HKDF-SHA-256 and a random salt kept here). Without the
// app key the copy can't be opened; the app key itself is kept on this Mac only if "Remember the key" is ticked.
// 0.7: with Family emails in the app on, your family contacts, family-email record, Email Wording and Staff (no photos)
// are part of the read, so they're kept here too, locked the same way (his call, Dec 4).
// "Forget this Mac" erases all of it. Everything stays in Chrome's storage for this app's address only.
/* exported VAULT */
'use strict';
const VAULT = (() => {
  const DB = 'toolkit-app', STORE = 'kept', V = 1, TE = new TextEncoder(), TD = new TextDecoder();
  const INFO = 'Toolkit App · the copy of your Hub on this Mac · 1';
  let dbp = null, keyFor = null, key = null;
  const ok = () => typeof indexedDB !== 'undefined' && !!(crypto && crypto.subtle);
  function db() {
    if (!dbp) dbp = new Promise((resolve, reject) => {
      const q = indexedDB.open(DB, 1);
      q.onupgradeneeded = () => { if (!q.result.objectStoreNames.contains(STORE)) q.result.createObjectStore(STORE); };
      q.onsuccess = () => resolve(q.result);
      q.onerror = () => reject(q.error || new Error('This Mac\'s storage for the app couldn\'t be opened.'));
      q.onblocked = () => reject(new Error('Another Toolkit App window is updating its storage. Close it and try again.'));
    });
    return dbp;
  }
  function req(mode, f) {
    return db().then(d => new Promise((resolve, reject) => {
      const t = d.transaction(STORE, mode), s = t.objectStore(STORE);
      let out;
      const r = f(s);
      if (r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error || new Error('This Mac\'s storage for the app said no.'));
      t.onabort = () => reject(t.error || new Error('This Mac\'s storage for the app is full or said no.'));
    }));
  }
  const get = k => req('readonly', s => s.get(k));
  const put = (k, v) => req('readwrite', s => s.put(v, k));
  const del = k => req('readwrite', s => s.delete(k));

  async function keyOf(appKey) {
    if (key && keyFor === appKey) return key;
    let salt = await get('salt');
    if (!salt) { salt = crypto.getRandomValues(new Uint8Array(16)); await put('salt', salt); }
    const base = await crypto.subtle.importKey('raw', TE.encode(String(appKey)), 'HKDF', false, ['deriveKey']);
    key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: TE.encode(INFO) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    keyFor = appKey;
    return key;
  }
  /** Locks obj (anything JSON can carry) under name. The name is sealed in too, so one record can't stand in for another. */
  async function seal(appKey, name, obj) {
    const k = await keyOf(appKey), iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: TE.encode(name) }, k, TE.encode(JSON.stringify(obj)));
    await put(name, { v: V, iv, data, at: Date.now(), size: data.byteLength });
  }
  /** What's kept under name: null if nothing is; throws { locked: true } if the app key doesn't open it. */
  async function open(appKey, name) {
    const rec = await get(name);
    if (!rec || rec.v !== V || !rec.data) return null;
    const k = await keyOf(appKey);
    let plain;
    try { plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: rec.iv, additionalData: TE.encode(name) }, k, rec.data); }
    catch (e) { const err = new Error('That app key doesn\'t open the copy of your Hub kept on this Mac.'); err.locked = true; throw err; }
    return JSON.parse(TD.decode(plain));
  }
  /** When each record was kept and how big it is (nothing about what's in it). */
  async function about(name) { const rec = await get(name); return rec && rec.data ? { at: rec.at, size: rec.size || rec.data.byteLength } : null; }
  /** Erases everything the app keeps here (the salt too: a new one is made next time). */
  function clearAll() { key = null; keyFor = null; return req('readwrite', s => s.clear()); }
  /** Asks Chrome to keep the app's storage even when the disk is nearly full (an installed app is usually allowed). */
  function persist() { try { return navigator.storage && navigator.storage.persist ? navigator.storage.persist() : Promise.resolve(false); } catch (e) { return Promise.resolve(false); } }
  return { ok, seal, open, about, del, clearAll, persist };
})();
