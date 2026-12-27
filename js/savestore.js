'use strict';
// Saved Realm games in the browser (IndexedDB, which holds far more than localStorage).
// Each save is a gzip-compressed encodeGame() result; the list shows only small descriptions.
// A realm can have any number of named save slots (save as a new slot, or overwrite one),
// plus one shared autosave slot.

const SaveStore = {
  DB: 'empires-saves',
  AUTO_ID: 'autosave',
  db: null,

  open() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(new Error('This browser cannot store saved games')); return; }
      const req = indexedDB.open(this.DB, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('meta', { keyPath: 'id' });
        req.result.createObjectStore('data');
      };
      req.onsuccess = () => { this.db = req.result; resolve(this.db); };
      req.onerror = () => reject(req.error || new Error('Could not open the saved games'));
    });
  },
  async tx(stores, mode, fn) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(stores, mode);
      const out = fn(t);
      t.oncomplete = () => resolve(out && out.result !== undefined ? out.result : out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('Saving was cancelled (is the disk full?)'));
    });
  },

  // Saved games, newest first.
  async list() {
    const all = await this.tx(['meta'], 'readonly', (t) => t.objectStore('meta').getAll());
    return all.sort((a, b) => b.savedAt - a.savedAt);
  },
  newId(kind) { return `${kind}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`; },
  // slot: the id of a save to overwrite; none makes a new slot. name: what the player called it.
  async save(game, { auto = false, slot = null, name = '' } = {}) {
    if (!game.saveId) game.saveId = this.newId('realm');
    const id = auto ? this.AUTO_ID : slot || this.newId('save');
    const blob = await packSave(encodeGame(game));
    const meta = { id, realm: game.saveId, auto, name: String(name).trim().slice(0, 60), savedAt: Date.now(), bytes: blob.size, ...describeSave(game, 0) };
    await this.tx(['meta', 'data'], 'readwrite', (t) => { t.objectStore('meta').put(meta); t.objectStore('data').put(blob, id); });
    return meta;
  },
  async loadBlob(id) {
    const blob = await this.tx(['data'], 'readonly', (t) => t.objectStore('data').get(id));
    if (!blob) throw new Error('That save is gone');
    return blob;
  },
  async load(id) { return unpackSave(await this.loadBlob(id)); },
  async remove(id) {
    await this.tx(['meta', 'data'], 'readwrite', (t) => { t.objectStore('meta').delete(id); t.objectStore('data').delete(id); });
  },
};

// Game -> gzip Blob, and back. Without CompressionStream the JSON is stored as it is.
async function packSave(data) {
  const text = JSON.stringify(data);
  if (typeof CompressionStream === 'undefined') return new Blob([text], { type: 'application/json' });
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Blob([await new Response(stream).arrayBuffer()], { type: 'application/gzip' });
}
async function unpackSave(blob) {
  const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  let text;
  if (head[0] === 0x1f && head[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot open compressed saves');
    text = await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text();
  } else text = await blob.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('This is not an Empires save'); }
  return decodeGame(data);
}
