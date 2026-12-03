/**
 * Local Persistence Module (IndexedDB + localStorage) for T046
 * - Stores per-scene drafts (params, depth source, layer visibility/lock, raw 6-layer buffers, custom color image blob)
 * - Stores user-created custom parameter presets
 * - Remembers last active scene id
 * Zero external dependencies; gracefully degrades if IndexedDB is unavailable.
 */

const DB_NAME = 'T046_LandscapeSceneEditor_v2';
const DB_VERSION = 1;
const STORE_DRAFTS = 'scene_drafts';
const STORE_META = 'meta';

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_DRAFTS)) {
        db.createObjectStore(STORE_DRAFTS, { keyPath: 'sceneKey' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      console.warn('[Storage] IndexedDB open failed:', req.error);
      resolve(null);
    };
  });
  return dbPromise;
}

function idbReq(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveSceneDraft(sceneKey, payload) {
  const db = await openDB();
  if (!db) return false;
  try {
    const tx = db.transaction(STORE_DRAFTS, 'readwrite');
    tx.objectStore(STORE_DRAFTS).put({
      sceneKey,
      updatedAt: Date.now(),
      ...payload,
    });
    await new Promise((res, rej) => {
      tx.oncomplete = res;
      tx.onerror = () => rej(tx.error);
    });
    return true;
  } catch (err) {
    console.warn('[Storage] saveSceneDraft failed:', err);
    return false;
  }
}

export async function loadSceneDraft(sceneKey) {
  const db = await openDB();
  if (!db) return null;
  try {
    const tx = db.transaction(STORE_DRAFTS, 'readonly');
    const rec = await idbReq(tx.objectStore(STORE_DRAFTS).get(sceneKey));
    return rec || null;
  } catch (err) {
    console.warn('[Storage] loadSceneDraft failed:', err);
    return null;
  }
}

export async function deleteSceneDraft(sceneKey) {
  const db = await openDB();
  if (!db) return false;
  try {
    const tx = db.transaction(STORE_DRAFTS, 'readwrite');
    tx.objectStore(STORE_DRAFTS).delete(sceneKey);
    await new Promise((res, rej) => {
      tx.oncomplete = res;
      tx.onerror = () => rej(tx.error);
    });
    return true;
  } catch {
    return false;
  }
}

export async function saveMeta(key, value) {
  const db = await openDB();
  if (!db) {
    try { localStorage.setItem(`t046_${key}`, JSON.stringify(value)); } catch {}
    return;
  }
  try {
    const tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put({ key, value, updatedAt: Date.now() });
    await new Promise((res, rej) => {
      tx.oncomplete = res;
      tx.onerror = () => rej(tx.error);
    });
  } catch (err) {
    console.warn('[Storage] saveMeta failed:', err);
  }
}

export async function loadMeta(key, fallback = null) {
  const db = await openDB();
  if (!db) {
    try {
      const raw = localStorage.getItem(`t046_${key}`);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }
  try {
    const tx = db.transaction(STORE_META, 'readonly');
    const rec = await idbReq(tx.objectStore(STORE_META).get(key));
    return rec ? rec.value : fallback;
  } catch {
    return fallback;
  }
}
