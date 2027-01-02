'use strict';
// Saving and loading a game in progress (used by Realm mode).
//
// A Game is a web of plain objects that point at each other (orders point at targets, the AI
// points back at the game, the map's node buckets share the nodes). encodeGame() flattens that
// web into a table of objects where every link becomes { $r: index }, so shared objects stay
// shared after loading. Links into the fixed game data (UNITS, BUILDINGS, EMPIRES...) are saved
// by name ({ $c: 'UNITS.spearman' }), typed arrays as base64, and seeded random number
// generators by their state. decodeGame() rebuilds the exact same game.

const SAVE_VERSION = 1;

// Classes whose objects are saved; anything else with a prototype is refused.
const SAVE_CLASSES = { Game: () => Game, AIController: () => AIController };
const SAVE_TYPED = { Uint8Array, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array };
// Caches that are rebuilt on the fly: not worth saving.
const SAVE_SKIP = { Game: ['grid', 'pathCache', 'events'] };

// Fixed game data, found by name.
let saveConstants = null;
function constantTables() {
  return { EMPIRES, UNITS, BUILDINGS, TECHS, DIFFICULTY, MARKET, START_PRESETS, RESOURCES, START_RES, GATHER_RATE, NODE_AMOUNT, NODE_RES };
}
function constantsIndex() {
  if (saveConstants) return saveConstants;
  const byObj = new Map(), byName = new Map();
  const walk = (o, name) => {
    if (o === null || typeof o !== 'object' || byObj.has(o)) return;
    byObj.set(o, name);
    byName.set(name, o);
    for (const k of Object.keys(o)) walk(o[k], `${name}.${k}`);
  };
  for (const [name, table] of Object.entries(constantTables())) walk(table, name);
  saveConstants = { byObj, byName };
  return saveConstants;
}

// ---------- base64 (works without btoa/Buffer, also on the server) ----------
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function bytesToB64(bytes) {
  const out = [];
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out.push(B64[n >> 18] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63]);
  }
  if (i < bytes.length) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8);
    out.push(B64[n >> 18] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=') + '=');
  }
  return out.join('');
}
function b64ToBytes(s) {
  const rev = new Uint8Array(128);
  for (let i = 0; i < 64; i++) rev[B64.charCodeAt(i)] = i;
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  const bytes = new Uint8Array((s.length / 4) * 3 - pad);
  let j = 0;
  for (let i = 0; i < s.length; i += 4) {
    const n = (rev[s.charCodeAt(i)] << 18) | (rev[s.charCodeAt(i + 1)] << 12) | (rev[s.charCodeAt(i + 2)] << 6) | rev[s.charCodeAt(i + 3)];
    if (j < bytes.length) bytes[j++] = n >> 16;
    if (j < bytes.length) bytes[j++] = (n >> 8) & 255;
    if (j < bytes.length) bytes[j++] = n & 255;
  }
  return bytes;
}

// ---------- encode ----------
function encodeGame(game) {
  const consts = constantsIndex().byObj;
  const index = new Map();
  const table = [];
  const pending = [];
  const ref = (v) => {
    if (v === undefined) return { $u: 1 };
    if (typeof v === 'number') return Number.isFinite(v) ? v : { $n: String(v) };
    if (v === null || typeof v !== 'object') {
      if (typeof v === 'function') {
        if (typeof v.state === 'number') return { $g: v.state };
        throw new Error('Cannot save a function');
      }
      return v;
    }
    if (consts.has(v)) return { $c: consts.get(v) };
    let i = index.get(v);
    if (i === undefined) {
      i = table.length;
      index.set(v, i);
      table.push(null);
      pending.push(v);
    }
    return { $r: i };
  };
  const entry = (o) => {
    if (Array.isArray(o)) return { a: o.map(ref) };
    if (ArrayBuffer.isView(o)) {
      const name = o.constructor.name;
      if (!SAVE_TYPED[name]) throw new Error(`Cannot save a ${name}`);
      return { t: name, d: bytesToB64(new Uint8Array(o.buffer, o.byteOffset, o.byteLength)) };
    }
    if (o instanceof Map) return { m: [...o].map(([k, v]) => [ref(k), ref(v)]) };
    if (o instanceof Set) return { s: [...o].map(ref) };
    const proto = Object.getPrototypeOf(o);
    let cls = null;
    if (proto !== Object.prototype && proto !== null) {
      cls = proto.constructor && proto.constructor.name;
      if (!SAVE_CLASSES[cls]) throw new Error(`Cannot save a ${cls}`);
    }
    const skip = (cls && SAVE_SKIP[cls]) || [];
    const fields = {};
    for (const k of Object.keys(o)) if (!skip.includes(k)) fields[k] = ref(o[k]);
    return cls ? { o: fields, p: cls } : { o: fields };
  };
  // Objects are filled in from a queue, so long chains of links never run deep.
  const root = ref(game);
  for (let k = 0; k < pending.length; k++) table[k] = entry(pending[k]);
  return { version: SAVE_VERSION, root, table };
}

// ---------- decode ----------
function decodeGame(data) {
  if (!data || !Array.isArray(data.table)) throw new Error('This is not an Empires save');
  if (data.version > SAVE_VERSION) throw new Error('This save comes from a newer version of Empires');
  data = renameOld(data);
  const consts = constantsIndex().byName;
  const objs = new Array(data.table.length);
  // First make every object empty (so links can point anywhere), then fill them in.
  data.table.forEach((e, i) => {
    if (e.a) objs[i] = new Array(e.a.length);
    else if (e.t) {
      const bytes = b64ToBytes(e.d);
      const T = SAVE_TYPED[e.t];
      objs[i] = new T(bytes.buffer, 0, bytes.length / T.BYTES_PER_ELEMENT);
    } else if (e.m) objs[i] = new Map();
    else if (e.s) objs[i] = new Set();
    else if (e.p) {
      if (!SAVE_CLASSES[e.p]) throw new Error(`Unknown saved class ${e.p}`);
      objs[i] = Object.create(SAVE_CLASSES[e.p]().prototype);
    } else objs[i] = {};
  });
  const val = (v) => {
    if (v === null || typeof v !== 'object') return v;
    if (v.$r !== undefined) return objs[v.$r];
    if (v.$c !== undefined) {
      if (!consts.has(v.$c)) throw new Error(`Unknown game data ${v.$c}`);
      return consts.get(v.$c);
    }
    if (v.$g !== undefined) { const r = mulberry32(0); r.state = v.$g; return r; }
    if (v.$n !== undefined) return Number(v.$n);
    if (v.$u) return undefined;
    throw new Error('Damaged save');
  };
  data.table.forEach((e, i) => {
    const o = objs[i];
    if (e.a) e.a.forEach((v, k) => { o[k] = val(v); });
    else if (e.m) for (const [k, v] of e.m) o.set(val(k), val(v));
    else if (e.s) for (const v of e.s) o.add(val(v));
    else if (e.o) for (const k of Object.keys(e.o)) o[k] = val(e.o[k]);
  });
  const game = val(data.root);
  if (!(game instanceof Game)) throw new Error('This save holds no game');
  // Rebuild the caches that were left out.
  game.grid = Array.from({ length: game.cellCols * Math.ceil(game.map.h / GRID_CELL) }, () => []);
  game.pathCache = new Map();
  game.events = [];
  game.visionT = 0;
  game.fixOldQueues();
  // Saves from when deer and goats could be gathered alive: give the untouched ones their health.
  // One that was already partly eaten stays a carcass.
  for (const n of game.map.nodes) {
    if (ANIMALS[n.kind] && n.maxHp === undefined && n.amount >= (n.full || NODE_AMOUNT[n.kind])) n.hp = n.maxHp = ANIMALS[n.kind].hp;
  }
  // Saves from before the Scholarship research: whoever has a University (or learned something
  // there) keeps the right to build one.
  game.players.forEach((p, pid) => {
    if (game.entities.some((e) => e.entity === 'building' && e.owner === pid && e.type === 'university') ||
      Object.keys(p.techs).some((t) => TECHS[t] && TECHS[t].at === 'university')) p.techs.scholarship = true;
  });
  game.computeVision();
  return game;
}

// A short description of a saved game for the load list.
function describeSave(game, player = 0) {
  const p = game.players[player];
  const cap = game.realm ? game.map.sites.find((s) => s.capital === player) : null;
  const provinces = game.realm ? game.provincesOf(player).length : 0;
  return {
    empire: p.empireKey,
    title: cap ? `${cap.name} (${game.realmName(player)})` : game.realmName(player),
    date: game.realm ? game.realmDate().text : '',
    provinces,
    time: Math.floor(game.time),
  };
}
