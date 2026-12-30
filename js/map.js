'use strict';
// Procedural, point-symmetric map so both empires start on equal ground.

const T_GRASS = 0;
const T_WATER = 1;
const T_DIRT = 2;
// Realm terrain (see realm.js): mountains block movement, roads and bridges speed it up.
const T_MOUNTAIN = 3;
const T_ROAD = 4;
const T_BRIDGE = 5;
const ROAD_SPEED = 1.35;

// Blocking values in map.block
const B_FREE = 0;
const B_WATER = 1;
const B_NODE = 2;
const B_BUILDING = 3;
const B_ROCK = 4;

// The map has 4-fold rotational symmetry, so the players start on equal ground.
// Up to four players play on the classic 96-tile map, one base in each corner; players 0 and 1
// sit in opposite corners, which keeps 1v1 games as far apart as possible. Five to eight
// players get a bigger map with a second ring of bases halfway along each edge.
const MAX_PLAYERS = 8;
const BIG_MAP = 160; // tiles per side when more than four players play
const rotateIn = (W, x, y) => [W - 1 - y, x]; // 90 degrees around the map centre
const rotationsIn = (W, x, y) => {
  const out = [[x, y]];
  for (let k = 0; k < 3; k++) out.push(rotateIn(W, ...out[k]));
  return out; // [original, 90, 180, 270]
};
const rotations = (x, y) => rotationsIn(MAP_W, x, y);
const START_POS = (() => {
  const r = rotations(13, 82);
  return [r[0], r[2], r[1], r[3]].map(([x, y]) => ({ x, y }));
})();
function mapSizeFor(players) { return players > 4 ? BIG_MAP : MAP_W; }
// The bases of a map, the "seed" bases (in the bottom-left quadrant) that get their resources
// placed and rotated, and the order players take them in.
function mapLayout(players) {
  if (players <= 4) return { W: MAP_W, seeds: [START_POS[0]], starts: START_POS };
  const W = BIG_MAP, edge = 14;
  const corner = rotationsIn(W, edge, W - 1 - edge), side = rotationsIn(W, edge, W / 2);
  // All eight bases going round the map: corner, edge middle, corner, ...
  const ring = [];
  for (let k = 0; k < 4; k++) ring.push(corner[k], side[k]);
  // Spread the players evenly round the ring, so neighbours are always about as far apart.
  const picks = [];
  for (let i = 0; i < players; i++) picks.push(Math.round(i * 8 / players) % 8);
  const starts = picks.map((k) => ({ x: ring[k][0], y: ring[k][1] }));
  return { W, seeds: [{ x: corner[0][0], y: corner[0][1] }, { x: side[0][0], y: side[0][1] }], starts };
}
function makeNoise(rng, cell, w = MAP_W, h = MAP_H) {
  const gw = Math.ceil(w / cell) + 2;
  const gh = Math.ceil(h / cell) + 2;
  const g = new Float32Array(gw * gh).map(() => rng());
  const smooth = (t) => t * t * (3 - 2 * t);
  return (x, y) => {
    const fx = x / cell, fy = y / cell;
    const ix = Math.floor(fx), iy = Math.floor(fy);
    const tx = smooth(fx - ix), ty = smooth(fy - iy);
    const a = g[iy * gw + ix], b = g[iy * gw + ix + 1];
    const c = g[(iy + 1) * gw + ix], d = g[(iy + 1) * gw + ix + 1];
    return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
  };
}

function generateMap(seed, players = 2) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const map = tryGenerateMap(seed + attempt * 7919, players);
    if (mapConnected(map)) return map;
  }
  throw new Error('Could not generate a connected map');
}

function tryGenerateMap(seed, players = 2) {
  const rng = mulberry32(seed);
  const { W, seeds, starts } = mapLayout(players);
  const MAP_W = W, MAP_H = W; // this map's own size (the classic one is 96)
  const rotations = (x, y) => rotationsIn(W, x, y);
  const N = MAP_W * MAP_H;
  const terrain = new Uint8Array(N);
  const block = new Uint8Array(N);
  const nodeKind = new Array(N).fill(null); // a key of NODE_RES

  const forestA = makeNoise(rng, 9, W, W), forestB = makeNoise(rng, 4, W, W);
  const lake = makeNoise(rng, 13, W, W);
  const dirt = makeNoise(rng, 6, W, W);

  const baseDist = (x, y) => Math.min(...starts.map((p) => Math.hypot(x - p.x, y - p.y)));

  // Fill the bottom-left quadrant, then rotate it into the other three.
  for (let y = MAP_H / 2; y < MAP_H; y++) for (let x = 0; x < MAP_W / 2; x++) {
    const i = y * MAP_W + x;
    const bd = baseDist(x, y);
    let t = T_GRASS, kind = null;
    const edge = Math.min(x, y, MAP_W - 1 - x, MAP_H - 1 - y);
    if (lake(x, y) > 0.74 && bd > 14) t = T_WATER;
    else {
      if (dirt(x, y) > 0.68) t = T_DIRT;
      const f = forestA(x, y) * 0.75 + forestB(x, y) * 0.25;
      if ((f > 0.6 || edge < 2) && bd > 9) kind = 'tree';
    }
    for (const [rx, ry] of rotations(x, y)) {
      terrain[ry * MAP_W + rx] = t;
      nodeKind[ry * MAP_W + rx] = kind;
    }
  }

  // Fish shoals in the shallows next to the shore.
  const isLand = (x, y) => x >= 0 && y >= 0 && x < MAP_W && y < MAP_H && terrain[y * MAP_W + x] !== T_WATER;
  for (let y = MAP_H / 2; y < MAP_H; y++) for (let x = 0; x < MAP_W / 2; x++) {
    if (terrain[y * MAP_W + x] !== T_WATER) continue;
    if (!(isLand(x + 1, y) || isLand(x - 1, y) || isLand(x, y + 1) || isLand(x, y - 1)) || rng() > 0.09) continue;
    for (const [rx, ry] of rotations(x, y)) nodeKind[ry * MAP_W + rx] = 'fish';
  }

  // Starting resources around each base (defined for player 0, rotated for the others).
  const place = (x, y, kind) => {
    for (const [px, py] of rotations(x, y)) {
      if (px < 1 || py < 1 || px >= MAP_W - 1 || py >= MAP_H - 1) continue;
      const i = py * MAP_W + px;
      terrain[i] = T_GRASS;
      nodeKind[i] = kind;
    }
  };
  const cluster = (cx, cy, kind, count) => {
    const pts = [];
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) pts.push([cx + dx, cy + dy, dx * dx + dy * dy + rng()]);
    pts.sort((a, b) => a[2] - b[2]);
    pts.slice(0, count).forEach(([x, y]) => place(x, y, kind));
  };
  for (const s of seeds) {
    cluster(s.x + 7, s.y - 5, 'berries', 6);
    cluster(s.x - 6, s.y - 8, 'gold', 5);
    cluster(s.x + 9, s.y + 5, 'stone', 4);
    cluster(s.x + 3, s.y + 9, 'iron', 4);
    // Two small deer herds to hunt early on.
    for (const [x, y] of [[-9, 8], [-8, 9], [-7, 7], [15, -2], [16, 0], [14, 1]]) place(s.x + x, s.y + y, 'deer');
    // A few wild goats, and a boar that fights back.
    for (const [x, y] of [[5, 15], [6, 16], [4, 16]]) place(s.x + x, s.y + y, 'goat');
    place(s.x - 13, s.y + 1, 'boar');
    // A guaranteed woodline near the base.
    for (let dy = -3; dy <= 3; dy++) for (let dx = 0; dx < 3; dx++) place(s.x + 12 + dx, s.y - 12 + dy + dx, 'tree');
    for (let dx = -4; dx <= 4; dx++) for (let dy = 0; dy < 2; dy++) place(s.x + dx, s.y - 13 - dy, 'tree');
  }
  // Contested resources toward the middle (laid out for the classic map, spread out on a bigger one).
  const k = W / 96, at = (v) => Math.round(v * k);
  const mid = (x, y, kind, n) => cluster(at(x), at(y), kind, n);
  mid(38, 58, 'gold', 6);
  mid(26, 44, 'stone', 5);
  mid(52, 72, 'gold', 4);
  mid(44, 48, 'berries', 5);
  mid(31, 68, 'iron', 5);
  mid(18, 54, 'iron', 4);
  const herds = [[40, 64, [[0, 0], [1, 1], [-1, 2]]], [30, 52, [[0, 0], [1, -1], [-1, 1]]]];
  for (const [cx, cy, deer] of herds) for (const [dx, dy] of deer) place(at(cx) + dx, at(cy) + dy, 'deer');
  // Out in the middle: elephants (they take a group of hunters), boars and goats.
  for (const [x, y, kind] of [[42, 40, 'elephant'], [43, 42, 'elephant'], [24, 62, 'boar'], [56, 40, 'goat'], [57, 41, 'goat'], [55, 42, 'goat']]) {
    place(at(x), at(y), kind);
  }
  if (W > 96) {
    // More players share the middle, so it holds a little more.
    mid(48, 32, 'stone', 5);
    mid(60, 52, 'gold', 5);
    mid(14, 30, 'berries', 5);
  }

  // Clear immediate surroundings of the Town Centers.
  for (const p of starts) {
    for (let y = p.y - 4; y <= p.y + 4; y++) for (let x = p.x - 4; x <= p.x + 4; x++) {
      const i = y * MAP_W + x;
      if (nodeKind[i] === 'tree') nodeKind[i] = null;
      terrain[i] = T_GRASS;
    }
  }

  const nodes = [];
  const nodeAt = new Array(N).fill(null);
  let nid = 1;
  for (let i = 0; i < N; i++) {
    const water = terrain[i] === T_WATER;
    if (water) block[i] = B_WATER;
    const kind = nodeKind[i];
    if (!kind || water !== (kind === 'fish')) continue;
    const x = i % MAP_W, y = Math.floor(i / MAP_W);
    const node = {
      id: -nid++, entity: 'node', kind, res: NODE_RES[kind], amount: NODE_AMOUNT[kind],
      tx: x, ty: y, x: (x + 0.5) * TILE, y: (y + 0.5) * TILE, variant: rng(),
    };
    // Strong animals must be brought down before their meat can be gathered.
    if (ANIMALS[kind] && ANIMALS[kind].hp) node.hp = node.maxHp = ANIMALS[kind].hp;
    nodes.push(node);
    nodeAt[i] = node;
    if (!water) block[i] = B_NODE;
  }
  const map = { w: MAP_W, h: MAP_H, terrain, block, nodes, nodeAt, seed, version: 0, starts };
  indexNodes(map);
  return map;
}

// Resource nodes are bucketed in square cells so finding the nearest one stays cheap
// however big the map gets.
const NODE_CELL = 8;
function indexNodes(map) {
  map.cellCols = Math.ceil(map.w / NODE_CELL);
  map.cells = Array.from({ length: map.cellCols * Math.ceil(map.h / NODE_CELL) }, () => []);
  for (const n of map.nodes) map.cells[Math.floor(n.ty / NODE_CELL) * map.cellCols + Math.floor(n.tx / NODE_CELL)].push(n);
}
function unindexNode(map, n) {
  const cell = map.cells[Math.floor(n.ty / NODE_CELL) * map.cellCols + Math.floor(n.tx / NODE_CELL)];
  const k = cell.indexOf(n);
  if (k >= 0) cell.splice(k, 1);
}
// Calls fn for every node whose tile lies within r pixels (square) of (x, y).
function forNodesNear(map, x, y, r, fn) {
  const c0 = Math.max(0, Math.floor((x - r) / TILE / NODE_CELL)), c1 = Math.min(map.cellCols - 1, Math.floor((x + r) / TILE / NODE_CELL));
  const rows = map.cells.length / map.cellCols;
  const r0 = Math.max(0, Math.floor((y - r) / TILE / NODE_CELL)), r1 = Math.min(rows - 1, Math.floor((y + r) / TILE / NODE_CELL));
  for (let cy = r0; cy <= r1; cy++) for (let cx = c0; cx <= c1; cx++) for (const n of map.cells[cy * map.cellCols + cx]) fn(n);
}

function mapConnected(map) {
  const N = map.w * map.h;
  const seen = new Uint8Array(N);
  const a = map.starts[0];
  const start = (a.y + 3) * map.w + a.x;
  // Every base must be reachable from the first one (checked just below each Town Center).
  const goals = new Set(map.starts.slice(1).map((p) => (p.y + 3) * map.w + p.x));
  const q = [start];
  seen[start] = 1;
  while (q.length) {
    const i = q.pop();
    if (goals.delete(i) && !goals.size) return true;
    const x = i % map.w, y = (i / map.w) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= map.w || ny >= map.h) continue;
      const j = ny * map.w + nx;
      if (seen[j] || map.block[j]) continue;
      seen[j] = 1;
      q.push(j);
    }
  }
  return false;
}
