// localStorage: зашифрованный ключ и настройки. IndexedDB: история.
const VAULT = 'tg.vault', SET = 'tg.settings', FAILS = 'tg.fails';

export const DEFAULTS = {
  theme: 'dark', model: 'gpt-image-2.5-sunburst', customModel: '', quality: 'high',
  sizePreset: '1024x1024', customSize: '', n: 1, format: 'png',
  downscale: true, maxPx: 1536, autolock: 30,
};

export function loadSettings() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SET) || '{}') }; } catch { return { ...DEFAULTS }; }
}
export const saveSettings = (s) => localStorage.setItem(SET, JSON.stringify(s));

export function loadVault() {
  const raw = localStorage.getItem(VAULT) ?? sessionStorage.getItem(VAULT);
  try { return raw ? JSON.parse(raw) : null; } catch { return null; }
}
export function vaultIsPersistent() { return localStorage.getItem(VAULT) !== null; }
export function saveVault(vault, remember) {
  localStorage.removeItem(VAULT); sessionStorage.removeItem(VAULT);
  (remember ? localStorage : sessionStorage).setItem(VAULT, JSON.stringify(vault));
}
export function clearVault() { localStorage.removeItem(VAULT); sessionStorage.removeItem(VAULT); localStorage.removeItem(FAILS); }

export function getFails() { try { return JSON.parse(localStorage.getItem(FAILS)) || { n: 0, until: 0 }; } catch { return { n: 0, until: 0 }; } }
export const setFails = (f) => (f.n ? localStorage.setItem(FAILS, JSON.stringify(f)) : localStorage.removeItem(FAILS));

let dbp;
function db() {
  return (dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open('thumb-generator', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('chats', { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction('chats', mode);
    const req = fn(t.objectStore('chats'));
    t.oncomplete = () => res(req?.result);
    t.onerror = () => rej(t.error);
  });
}
export const putChat = (c) => tx('readwrite', (s) => s.put(c));
export const deleteChat = (id) => tx('readwrite', (s) => s.delete(id));
export const clearChats = () => tx('readwrite', (s) => s.clear());
export const listChats = async () => ((await tx('readonly', (s) => s.getAll())) || []).sort((a, b) => b.updated - a.updated);
