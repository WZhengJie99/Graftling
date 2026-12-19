/* What this browser keeps: only its key to the garden on the server (and who's signed in).
   The garden itself is never saved here. */
(function (G) {
  'use strict';

  const DB_NAME = 'graftling';
  let dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbp;
  }

  function done(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  }

  async function get(key) {
    const db = await open();
    const tx = db.transaction('kv');
    const req = tx.objectStore('kv').get(key);
    await done(tx);
    return req.result;
  }

  async function put(key, value) {
    const db = await open();
    const tx = db.transaction('kv', 'readwrite', { durability: 'strict' });
    tx.objectStore('kv').put(value, key);
    return done(tx);
  }

  G.store = { get: get, put: put };
})(globalThis.G = globalThis.G || {});
