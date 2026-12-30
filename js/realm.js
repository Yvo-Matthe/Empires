'use strict';
// The Realm: one big, seamless map where the whole war happens in real time. Coasts, rivers,
// mountain ranges and forests are generated from noise, the land is split into provinces around
// their towns, and roads (with bridges and mountain passes) link every town. Each player starts
// in a capital at a random town, hidden from the others; the other towns belong to the Free Lords until someone takes them.

const REALM_SIZES = [
  { key: 'large', tiles: 256, name: 'Large (256 × 256)' },
  { key: 'huge', tiles: 384, name: 'Huge (384 × 384)' },
  { key: 'vast', tiles: 512, name: 'Vast (512 × 512)' },
];
const REALM_TAX = 20; // gold per province per minute
const REALM_TAX_PERIOD = 60;
const REALM_CAPITAL_VOTES = 3;
// A town falls when enemy soldiers hold its square (within SIEGE_RANGE tiles of the Town Center)
// with no defenders left, for SIEGE_TIME seconds. Bringing its Town Center down takes it at once.
const SIEGE_RANGE = 7;
const SIEGE_TIME = 20;
const SIEGE_MIN = 3; // soldiers needed to hold a town square
const REALM_START_YEAR = 1200;
const REALM_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// Troops guarding each free town, by how far it lies from the nearest capital (0 = close, 2 = far).
const FREE_GARRISON = [
  { spearman: 3, archer: 2 },
  { spearman: 4, archer: 3, swordsman: 2 },
  { spearman: 5, archer: 4, swordsman: 3, knight: 2 },
];
const FREE_TOWERS = [1, 1, 2];
// Every player's king starts in the capital with a small guard.
const ROYAL_GUARD_REALM = { spearman: 4, archer: 2 };

const NAME_HEAD = ['Ash', 'Bram', 'Cold', 'Dun', 'Elder', 'Fen', 'Gal', 'Hart', 'Iver', 'Kel', 'Lark', 'Mar', 'Nor', 'Oak',
  'Pell', 'Quen', 'Rook', 'Stag', 'Thorn', 'Ul', 'Vel', 'Wyn', 'Yar', 'Brack', 'Corr', 'Drey', 'Frost', 'Glen', 'Holl', 'Lynd'];
const NAME_TAIL = ['ford', 'mere', 'wick', 'holt', 'vale', 'burgh', 'stead', 'moor', 'crest', 'haven', 'march', 'field',
  'gate', 'wood', 'bury', 'dale', 'shire', 'combe', 'ness', 'well'];

function realmSize(key) { return (REALM_SIZES.find((s) => s.key === key) || REALM_SIZES[1]).tiles; }

function generateRealm(seed, { size = 384, players = 2 } = {}) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const map = tryGenerateRealm(seed + attempt * 7919, size, players);
    if (map) return map;
  }
  throw new Error('Could not generate a realm');
}

function tryGenerateRealm(seed, size, players) {
  const W = size, H = size, N = W * H;
  const rng = mulberry32(seed);
  const noise = (cell) => makeNoise(rng, cell, W, H);
  const hA = noise(size / 5), hB = noise(size / 14), hC = noise(9);
  const ridge = noise(size / 9), river = noise(size / 6), river2 = noise(size / 8);
  const forestA = noise(14), forestB = noise(5), dirtN = noise(7);

  // Height: rolling land that falls into the sea near the edges.
  const height = new Float32Array(N);
  const SEA = 0.34;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const edge = clamp(Math.min(x, y, W - 1 - x, H - 1 - y) / (size * 0.14) + (hB(x, y) - 0.5) * 1.6, 0, 1);
    const fall = edge >= 1 ? 1 : edge * edge * (3 - 2 * edge);
    const h = hA(x, y) * 0.55 + hB(x, y) * 0.3 + hC(x, y) * 0.15;
    height[y * W + x] = h * (0.55 + 0.45 * fall) + 0.18 * fall - 0.08;
  }

  const terrain = new Uint8Array(N);
  const nodeKind = new Array(N).fill(null);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, h = height[i];
    if (h < SEA || x < 2 || y < 2 || x >= W - 2 || y >= H - 2) { terrain[i] = T_WATER; continue; }
    // Mountain ranges follow the ridges of a noise field, on higher ground.
    const rg = 1 - Math.abs(ridge(x, y) * 2 - 1);
    if (rg > 0.915 && h > 0.44) { terrain[i] = T_MOUNTAIN; continue; }
    // Rivers run along the contour lines of two noise fields.
    if (h < 0.62 && (Math.abs(river(x, y) - 0.5) < 0.014 || Math.abs(river2(x, y) - 0.5) < 0.01)) { terrain[i] = T_WATER; continue; }
    if (dirtN(x, y) > 0.7) terrain[i] = T_DIRT;
    const f = forestA(x, y) * 0.75 + forestB(x, y) * 0.25;
    if (f > 0.6 || rng() < 0.006) nodeKind[i] = 'tree';
  }
  const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? T_WATER : terrain[y * W + x]);
  const isLand = (x, y) => { const t = at(x, y); return t !== T_WATER && t !== T_MOUNTAIN; };

  // ---------- towns ----------
  // Spread town sites over the land, a province's width apart, away from coasts and mountains.
  const spacing = Math.max(42, Math.round(size * 0.15));
  const sites = [];
  const roomy = (x, y) => {
    for (const [dx, dy] of [[0, 0], [8, 0], [-8, 0], [0, 8], [0, -8], [6, 6], [-6, -6], [6, -6], [-6, 6]]) if (!isLand(x + dx, y + dy)) return false;
    return x > 16 && y > 16 && x < W - 16 && y < H - 16;
  };
  for (let k = 0; k < 6000 && sites.length < 60; k++) {
    const x = Math.floor(rng() * W), y = Math.floor(rng() * H);
    if (!roomy(x, y)) continue;
    if (sites.some((s) => Math.hypot(s.x - x, s.y - y) < spacing)) continue;
    sites.push({ x, y });
  }
  if (sites.length < Math.max(players + 3, 6)) return null;

  // Capitals: random towns anywhere on the map, so nobody knows where the others begin. They
  // keep a fair distance apart (a third of the map, less if the land is too cramped for that).
  const capitals = [];
  for (let gap = size * 0.34; capitals.length < players; gap *= 0.85) {
    capitals.length = 0;
    const order = sites.map((s, i) => i);
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    for (const i of order) {
      if (capitals.length >= players) break;
      if (capitals.every((c) => Math.hypot(sites[c].x - sites[i].x, sites[c].y - sites[i].y) >= gap)) capitals.push(i);
    }
  }
  // Names, and a tier for free towns: the farther from every capital, the stronger the garrison.
  const used = new Set();
  sites.forEach((s, i) => {
    s.id = i;
    let name;
    do name = NAME_HEAD[Math.floor(rng() * NAME_HEAD.length)] + NAME_TAIL[Math.floor(rng() * NAME_TAIL.length)];
    while (used.has(name) && used.size < NAME_HEAD.length * NAME_TAIL.length);
    used.add(name);
    s.name = name;
    s.capital = capitals.indexOf(i); // player index, or -1 for a free town
    const d = Math.min(...capitals.map((c) => Math.hypot(sites[c].x - s.x, sites[c].y - s.y))) / size;
    s.tier = s.capital >= 0 ? -1 : d < 0.2 ? 0 : d < 0.36 ? 1 : 2;
  });

  // ---------- resources around every town ----------
  const place = (x, y, kind) => {
    if (x < 2 || y < 2 || x >= W - 2 || y >= H - 2) return;
    const i = y * W + x;
    terrain[i] = T_GRASS;
    nodeKind[i] = kind;
  };
  const cluster = (cx, cy, kind, count) => {
    const pts = [];
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) pts.push([cx + dx, cy + dy, dx * dx + dy * dy + rng()]);
    pts.sort((a, b) => a[2] - b[2]);
    pts.slice(0, count).forEach(([x, y]) => place(x, y, kind));
  };
  for (const s of sites) {
    // The layout around a town is the classic base layout, turned to a random side.
    const rot = Math.floor(rng() * 4);
    const R = (dx, dy) => {
      for (let k = 0; k < rot; k++) [dx, dy] = [-dy, dx];
      return [s.x + dx, s.y + dy];
    };
    for (let y = s.y - 9; y <= s.y + 9; y++) for (let x = s.x - 9; x <= s.x + 9; x++) {
      if (x < 2 || y < 2 || x >= W - 2 || y >= H - 2 || Math.hypot(x - s.x, y - s.y) > 9) continue;
      const i = y * W + x;
      nodeKind[i] = null;
      if (terrain[i] !== T_GRASS && terrain[i] !== T_DIRT) terrain[i] = T_GRASS;
    }
    cluster(...R(7, -5), 'berries', 6);
    cluster(...R(-6, -8), 'gold', 5);
    cluster(...R(9, 5), 'stone', 4);
    cluster(...R(3, 9), 'iron', 4);
    for (const [x, y] of [[-9, 8], [-8, 9], [-7, 7], [15, -2], [16, 0], [14, 1]]) place(...R(x, y), 'deer');
    for (const [x, y] of [[5, 15], [6, 16], [4, 16]]) place(...R(x, y), 'goat');
    place(...R(-13, 1), 'boar');
    for (let dy = -3; dy <= 3; dy++) for (let dx = 0; dx < 3; dx++) place(...R(12 + dx, -12 + dy + dx), 'tree');
    for (let dx = -4; dx <= 4; dx++) for (let dy = 0; dy < 2; dy++) place(...R(dx, -13 - dy), 'tree');
  }
  // Wild resources out in the country, for whoever claims them.
  const wild = Math.round((W * H) / 2600);
  for (let k = 0; k < wild; k++) {
    const x = 4 + Math.floor(rng() * (W - 8)), y = 4 + Math.floor(rng() * (H - 8));
    if (!isLand(x, y) || sites.some((s) => Math.hypot(s.x - x, s.y - y) < 16)) continue;
    const r = rng();
    if (r < 0.3) cluster(x, y, 'gold', 4 + Math.floor(rng() * 3));
    else if (r < 0.52) cluster(x, y, 'stone', 4 + Math.floor(rng() * 2));
    else if (r < 0.74) cluster(x, y, 'iron', 4 + Math.floor(rng() * 2));
    else if (r < 0.86) cluster(x, y, 'berries', 5);
    else {
      // A herd of wild animals: mostly deer and goats, now and then boars or elephants.
      const a = rng(), kind = a < 0.4 ? 'deer' : a < 0.65 ? 'goat' : a < 0.85 ? 'boar' : 'elephant';
      const count = kind === 'elephant' ? 2 + Math.floor(rng() * 2) : kind === 'boar' ? 2 : 4;
      for (let d = 0; d < count; d++) place(x + Math.floor(rng() * 4), y + Math.floor(rng() * 4), kind);
    }
  }
  // Fish shoals in the shallows.
  for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
    if (terrain[y * W + x] !== T_WATER || rng() > 0.07) continue;
    if (isLand(x + 1, y) || isLand(x - 1, y) || isLand(x, y + 1) || isLand(x, y - 1)) nodeKind[y * W + x] = 'fish';
  }

  // ---------- roads ----------
  // Link every town to its nearest neighbours (a spanning tree plus a few extra roads), then carve
  // each road along the cheapest line: through forest if it must, over rivers on bridges and
  // through mountains by a pass.
  const edges = new Set();
  const key = (a, b) => (a < b ? a + ',' + b : b + ',' + a);
  const inTree = new Set([0]);
  while (inTree.size < sites.length) {
    let best = null, bd = Infinity;
    for (const a of inTree) sites.forEach((s, b) => {
      if (inTree.has(b)) return;
      const d = Math.hypot(sites[a].x - s.x, sites[a].y - s.y);
      if (d < bd) { bd = d; best = [a, b]; }
    });
    inTree.add(best[1]);
    edges.add(key(...best));
  }
  sites.forEach((s, a) => {
    const near = sites.map((t, b) => [b, Math.hypot(t.x - s.x, t.y - s.y)]).filter(([b]) => b !== a).sort((p, q) => p[1] - q[1]);
    for (const [b, d] of near.slice(0, 2)) if (d < spacing * 1.9) edges.add(key(a, b));
  });
  const road = new Uint8Array(N);
  const cost = (i) => {
    if (road[i]) return 0.35;
    const t = terrain[i];
    if (t === T_WATER) return height[i] < SEA - 0.03 ? 80 : 9;
    if (t === T_MOUNTAIN) return 14;
    return nodeKind[i] === 'tree' ? 3 : 1;
  };
  const carve = (i) => {
    const x = i % W, y = (i / W) | 0;
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 2 || ny < 2 || nx >= W - 2 || ny >= H - 2) continue;
      const j = ny * W + nx;
      road[j] = 1;
      nodeKind[j] = null;
      terrain[j] = terrain[j] === T_WATER ? T_BRIDGE : T_ROAD;
    }
  };
  for (const e of edges) {
    const [a, b] = e.split(',').map(Number);
    const path = cheapestPath(W, H, sites[a], sites[b], cost);
    if (!path) return null;
    for (const i of path) carve(i);
  }
  // Water next to a bridge stays water; land tiles left as isolated "bridges" become road.
  for (let i = 0; i < N; i++) if (terrain[i] === T_BRIDGE && height[i] >= SEA && !nearWater(terrain, W, H, i)) terrain[i] = T_ROAD;

  // ---------- provinces ----------
  const province = new Uint8Array(N).fill(255);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (terrain[i] === T_WATER && height[i] < SEA) continue;
    let best = 255, bd = Infinity;
    for (const s of sites) {
      const d = (s.x - x) * (s.x - x) + (s.y - y) * (s.y - y);
      if (d < bd) { bd = d; best = s.id; }
    }
    province[i] = best;
  }

  // ---------- nodes and blocking ----------
  const block = new Uint8Array(N);
  const nodes = [];
  const nodeAt = new Array(N).fill(null);
  let nid = 1;
  for (let i = 0; i < N; i++) {
    const t = terrain[i];
    if (t === T_WATER) block[i] = B_WATER;
    else if (t === T_MOUNTAIN) block[i] = B_ROCK;
    const kind = nodeKind[i];
    if (!kind || (t === T_WATER) !== (kind === 'fish') || t === T_MOUNTAIN || t === T_ROAD || t === T_BRIDGE) continue;
    const x = i % W, y = Math.floor(i / W);
    const node = {
      id: -nid++, entity: 'node', kind, res: NODE_RES[kind], amount: NODE_AMOUNT[kind],
      tx: x, ty: y, x: (x + 0.5) * TILE, y: (y + 0.5) * TILE, variant: rng(),
    };
    // Strong animals must be brought down before their meat can be gathered.
    if (ANIMALS[kind] && ANIMALS[kind].hp) node.hp = node.maxHp = ANIMALS[kind].hp;
    nodes.push(node);
    nodeAt[i] = node;
    if (t !== T_WATER) block[i] = B_NODE;
  }
  const starts = capitals.map((c) => ({ x: sites[c].x, y: sites[c].y }));
  const map = { w: W, h: H, terrain, block, nodes, nodeAt, seed, version: 0, realm: true, height, province, sites, starts };
  indexNodes(map);
  if (!realmConnected(map)) return null;
  return map;
}

function nearWater(terrain, W, H, i) {
  const x = i % W, y = (i / W) | 0;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const nx = x + dx, ny = y + dy;
    if (nx >= 0 && ny >= 0 && nx < W && ny < H && terrain[ny * W + nx] === T_WATER) return true;
  }
  return false;
}

// Weighted A* over a cost grid, used to lay roads. Returns tile indices from a to b.
function cheapestPath(W, H, a, b, cost) {
  const N = W * H, g = new Float32Array(N).fill(Infinity), parent = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
  const heap = [];
  const push = (i, f) => {
    heap.push([f, i]);
    let k = heap.length - 1;
    while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1, r = l + 1;
        let m = k;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k], heap[m]];
        k = m;
      }
    }
    return top[1];
  };
  const start = a.y * W + a.x, goal = b.y * W + b.x;
  g[start] = 0;
  push(start, 0);
  const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.41], [1, -1, 1.41], [-1, 1, 1.41], [-1, -1, 1.41]];
  while (heap.length) {
    const cur = pop();
    if (closed[cur]) continue;
    if (cur === goal) break;
    closed[cur] = 1;
    const cx = cur % W, cy = (cur / W) | 0;
    for (const [dx, dy, len] of DIRS) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 1 || ny < 1 || nx >= W - 1 || ny >= H - 1) continue;
      const ni = ny * W + nx;
      if (closed[ni]) continue;
      const ng = g[cur] + len * cost(ni);
      if (ng < g[ni]) {
        g[ni] = ng;
        parent[ni] = cur;
        push(ni, ng + Math.hypot(b.x - nx, b.y - ny) * 0.9);
      }
    }
  }
  if (parent[goal] < 0) return null;
  const path = [];
  for (let i = goal; i !== -1; i = parent[i]) path.push(i);
  return path;
}

// Every town must be reachable on foot from the first capital.
function realmConnected(map) {
  const { w, h, block } = map;
  const seen = new Uint8Array(w * h);
  // Check just below each town's Town Center (a 4 x 4 footprint around the site).
  const spot = (s) => (s.y + 3) * w + s.x;
  const start = spot(map.sites[0]);
  if (block[start]) return false;
  const q = [start];
  seen[start] = 1;
  while (q.length) {
    const i = q.pop();
    const x = i % w, y = (i / w) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (seen[j] || block[j]) continue;
      seen[j] = 1;
      q.push(j);
    }
  }
  return map.sites.every((s) => seen[spot(s)]);
}
