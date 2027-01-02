const DB_NAME = 'aroha_journey_db';
const DB_VER = 2;
const STORE_LATEST = 'sessions';
const STORE_LOG = 'history';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_LATEST)) {
        db.createObjectStore(STORE_LATEST, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_LOG)) {
        db.createObjectStore(STORE_LOG, { keyPath: 'ts' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveJourneyCheckpoint(state) {
  const db = await openDb();
  const payload = { id: 'latest', updatedAt: new Date().toISOString(), ...state };
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_LATEST], 'readwrite');
    tx.objectStore(STORE_LATEST).put(payload);
    tx.oncomplete = () => resolve(payload);
    tx.onerror = () => reject(tx.error);
  });
}

export async function logJourneySnapshot(state) {
  const db = await openDb();
  const entry = { ts: Date.now(), iso: new Date().toISOString(), ...state };
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_LOG], 'readwrite');
    const store = tx.objectStore(STORE_LOG);
    store.put(entry);
    const allKeysReq = store.getAllKeys();
    allKeysReq.onsuccess = () => {
      const keys = allKeysReq.result || [];
      if (keys.length > 50) {
        keys.slice(0, keys.length - 50).forEach(k => store.delete(k));
      }
    };
    tx.oncomplete = () => resolve(entry);
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadJourneyCheckpoint() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_LATEST], 'readonly');
    const req = tx.objectStore(STORE_LATEST).get('latest');
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function exportJourneyHistory() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_LATEST, STORE_LOG], 'readonly');
    const latestReq = tx.objectStore(STORE_LATEST).get('latest');
    const logReq = tx.objectStore(STORE_LOG).getAll();
    tx.oncomplete = () => resolve({
      exportedAt: new Date().toISOString(),
      latest: latestReq.result || null,
      history: logReq.result || []
    });
    tx.onerror = () => reject(tx.error);
  });
}