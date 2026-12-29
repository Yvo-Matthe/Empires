'use strict';
// How much bigger than its base drawing a catapult is shown.
const CATAPULT_SCALE = 1.8;
// How deep (in px) the side walls and roofs of buildings show: the slight 3D look.
const BUILDING_DEPTH = 7;
// Canvas renderer. All art is drawn procedurally, so the game ships without image assets.

const SKIN = '#e8b98f';
const CHUNK = 16; // tiles per side of a cached terrain chunk
const OVERVIEW = 4; // overview pixels per tile
const OVERVIEW_ZOOM = 0.2; // below this zoom the map is shown as the painted overview
const FULL_ZOOM = 0.6; // from this zoom up, terrain is drawn at full resolution

// Lighter (amt > 0) or darker version of a '#rrggbb' or 'rgb(r,g,b)' colour.
function shade(color, amt) {
  let r, g, b;
  if (color[0] === '#') { const n = parseInt(color.slice(1), 16); r = n >> 16; g = (n >> 8) & 255; b = n & 255; }
  else [r, g, b] = (color.match(/\d+(\.\d+)?/g) || [0, 0, 0]).map(Number);
  const f = (c) => clamp(Math.round(c + amt * 255), 0, 255);
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}

class Renderer {
  constructor(canvas, game) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.game = game;
    this.W = game.map.w;
    this.H = game.map.h;
    this.cam = { x: 0, y: 0, zoom: 1 };
    this.rng = mulberry32(game.seed + 99);
    this.tileNoise = new Float32Array(this.W * this.H).map(() => this.rng());
    this.ground = new Ground(game.map, game.seed);
    this.markers = []; // command feedback
    this.pings = []; // minimap alerts
    this.puffs = []; // dust where catapult stones land
    this.buildTerrain();
    this.visionSeen = -1;
    this.fog = document.createElement('canvas');
    this.fog.width = this.W;
    this.fog.height = this.H;
    this.fogCtx = this.fog.getContext('2d');
    this.fogImg = this.fogCtx.createImageData(this.W, this.H);
    this.miniBase = null;
  }

  get viewW() { return this.canvas.width / this.cam.zoom; }
  get viewH() { return this.canvas.height / this.cam.zoom; }
  // Zoomed far enough out to see the whole map, but no further.
  get minZoom() { return Math.min(0.5, Math.min(this.canvas.width / (this.W * TILE), this.canvas.height / (this.H * TILE)) * 0.9); }

  centerOn(x, y) {
    this.cam.x = x - this.viewW / 2;
    this.cam.y = y - this.viewH / 2;
    this.clampCam();
  }
  clampCam() {
    this.cam.zoom = clamp(this.cam.zoom, this.minZoom, 1.6);
    const mw = this.W * TILE, mh = this.H * TILE;
    this.cam.x = this.viewW > mw ? (mw - this.viewW) / 2 : clamp(this.cam.x, -64, mw - this.viewW + 64);
    this.cam.y = this.viewH > mh ? (mh - this.viewH) / 2 : clamp(this.cam.y, -64, mh - this.viewH + 64);
  }
  toWorld(sx, sy) { return { x: this.cam.x + sx / this.cam.zoom, y: this.cam.y + sy / this.cam.zoom }; }

  // ---------- terrain ----------
  // The ground is drawn in chunks of CHUNK x CHUNK tiles, on demand, at full or half
  // resolution depending on the zoom, so even the biggest realm fits in memory. Far out, a
  // painted overview of the whole map takes over.
  buildTerrain() {
    this.chunks = [new Map(), new Map()]; // [half resolution, full resolution]
    this.chunkBudget = 0;
    this.buildOverview();
  }

  chunk(cx, cy, full) {
    const cache = this.chunks[full ? 1 : 0], key = cy * 10000 + cx;
    let ch = cache.get(key);
    if (ch) { cache.delete(key); cache.set(key, ch); return ch; }
    if (this.chunkBudget <= 0) return null;
    this.chunkBudget--;
    const scale = full ? 1 : 0.5, px = CHUNK * TILE * scale;
    ch = document.createElement('canvas');
    ch.width = px; ch.height = px;
    const c = ch.getContext('2d');
    c.scale(scale, scale);
    c.translate(-cx * CHUNK * TILE, -cy * CHUNK * TILE);
    this.paintArea(c, cx * CHUNK, cy * CHUNK, cx * CHUNK + CHUNK - 1, cy * CHUNK + CHUNK - 1, scale);
    cache.set(key, ch);
    const cap = full ? 90 : 220;
    while (cache.size > cap) cache.delete(cache.keys().next().value);
    return ch;
  }

  // Ground, then the resources standing on it (a one-tile margin catches art that overhangs).
  paintArea(c, x0, y0, x1, y1, scale) {
    const W = this.W, H = this.H, map = this.game.map;
    this.ground.paint(c, x0, y0, x1, y1, scale);
    for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(W - 1, x1); x++) this.drawGround(c, x, y);
    for (let y = Math.max(0, y0 - 1); y <= Math.min(H - 1, y1 + 1); y++) for (let x = Math.max(0, x0 - 1); x <= Math.min(W - 1, x1 + 1); x++) {
      const n = map.nodeAt[y * W + x];
      if (n && !n.dead && n.kind !== 'deer') this.drawNode(c, n); // deer walk about: drawn each frame
    }
  }

  // Details on top of the painted ground: crags, bridge planks, grass blades, flowers, pebbles.
  drawGround(c, tx, ty) {
    const map = this.game.map, i = ty * this.W + tx;
    const px = tx * TILE, py = ty * TILE;
    const t = map.terrain[i];
    const r = mulberry32(i * 7 + 3);
    if (t === T_WATER) return;
    if (t === T_BRIDGE) {
      // Wooden planks across the water, with posts and a shadow on the water.
      c.fillStyle = 'rgba(0,20,40,0.3)';
      c.fillRect(px, py + TILE - 2, TILE, 3);
      c.fillStyle = '#7a5532';
      c.fillRect(px, py + 2, TILE, TILE - 4);
      c.fillStyle = 'rgba(255,230,180,0.12)';
      c.fillRect(px, py + 3, TILE, 3);
      c.fillStyle = '#5c3d22';
      for (let k = 0; k < 4; k++) c.fillRect(px + k * 8 + 1, py + 2, 1.5, TILE - 4);
      c.fillStyle = '#3e2a17';
      c.fillRect(px, py + 1, TILE, 2); c.fillRect(px, py + TILE - 3, TILE, 2);
      c.fillRect(px + 2, py, 3, 3); c.fillRect(px + TILE - 5, py + TILE - 3, 3, 3);
      return;
    }
    if (t === T_MOUNTAIN) {
      // Rocky crags, lit from the top left.
      const rr = mulberry32(i * 11 + 5);
      for (let k = 0; k < 2; k++) {
        const cx = px + 6 + rr() * 20, cy = py + 10 + rr() * 16, s = 7 + rr() * 7;
        c.fillStyle = 'rgba(0,0,0,0.22)';
        c.beginPath(); c.moveTo(cx - s + 3, cy + s * 0.5 + 2); c.lineTo(cx + 3, cy - s + 4); c.lineTo(cx + s + 4, cy + s * 0.5 + 2); c.closePath(); c.fill();
        c.fillStyle = `hsl(30, 8%, ${26 + rr() * 8}%)`;
        c.beginPath(); c.moveTo(cx - s, cy + s * 0.5); c.lineTo(cx, cy - s); c.lineTo(cx + s, cy + s * 0.5); c.closePath(); c.fill();
        c.fillStyle = `hsl(30, 8%, ${40 + rr() * 8}%)`;
        c.beginPath(); c.moveTo(cx - s, cy + s * 0.5); c.lineTo(cx, cy - s); c.lineTo(cx - s * 0.1, cy + s * 0.5); c.closePath(); c.fill();
        c.fillStyle = `hsl(30, 6%, ${60 + rr() * 12}%)`;
        c.beginPath(); c.moveTo(cx - s * 0.25, cy - s * 0.5); c.lineTo(cx, cy - s); c.lineTo(cx + s * 0.4, cy - s * 0.35); c.closePath(); c.fill();
      }
      return;
    }
    if (t === T_GRASS) {
      // Tufts of grass blades in a darker and a lighter green.
      const n = 3 + Math.floor(r() * 4);
      c.lineWidth = 1;
      for (let k = 0; k < n; k++) {
        const gx = px + 3 + r() * 26, gy = py + 5 + r() * 24, hgt = 2.5 + r() * 3;
        c.strokeStyle = r() < 0.6 ? 'rgba(28,62,18,0.5)' : 'rgba(176,206,104,0.4)';
        c.beginPath();
        c.moveTo(gx - 2, gy - hgt * 0.8); c.lineTo(gx, gy); c.lineTo(gx + 0.5, gy - hgt);
        c.moveTo(gx, gy); c.lineTo(gx + 2.5, gy - hgt * 0.7);
        c.stroke();
      }
      if (r() < 0.12) {
        // A little cluster of wild flowers.
        const fc = ['#f4e04d', '#ffffff', '#c86dd7', '#ef6f5e'][Math.floor(r() * 4)];
        const fx = px + 6 + r() * 20, fy = py + 6 + r() * 20;
        for (let k = 0; k < 3; k++) {
          const ax = fx + (r() - 0.5) * 7, ay = fy + (r() - 0.5) * 6;
          c.fillStyle = 'rgba(20,50,15,0.5)'; c.fillRect(ax, ay + 1, 2, 2);
          c.fillStyle = fc; c.fillRect(ax, ay, 2, 2);
        }
      }
      return;
    }
    // Dirt and roads: pebbles with a lit top.
    const n = t === T_ROAD ? 2 : 3;
    for (let k = 0; k < n; k++) {
      const sx = px + 3 + r() * 26, sy = py + 3 + r() * 26, rad = 1 + r() * 1.6;
      c.fillStyle = 'rgba(40,28,14,0.35)';
      c.beginPath(); c.ellipse(sx + 0.6, sy + 0.8, rad, rad * 0.7, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = 'rgba(214,196,160,0.45)';
      c.beginPath(); c.ellipse(sx, sy, rad * 0.8, rad * 0.55, 0, 0, Math.PI * 2); c.fill();
    }
  }

  // The whole map painted at OVERVIEW pixels per tile: the view from far above.
  buildOverview() {
    const W = this.W, H = this.H, S = OVERVIEW, map = this.game.map;
    this.overview = document.createElement('canvas');
    this.overview.width = W * S; this.overview.height = H * S;
    const oc = this.overview.getContext('2d');
    const img = oc.createImageData(W * S, H * S), d = img.data;
    const NODE_RGB = { tree: [34, 72, 32], berries: [150, 60, 70], deer: [150, 110, 60], fish: [120, 170, 210], stone: [175, 175, 175],
      gold: [235, 200, 60], iron: [160, 85, 55] };
    for (let ty = 0; ty < H; ty++) for (let tx = 0; tx < W; tx++) {
      const i = ty * W + tx, t = map.terrain[i], nz = this.tileNoise[i];
      const h = map.height ? map.height[i] : 0.5;
      const shade = map.height && tx > 0 && ty > 0 ? (h - map.height[i - W - 1]) * 60 : 0;
      let rgb;
      if (t === T_WATER) { const k = this.ground.depth[i]; rgb = [74 - k * 48, 146 - k * 82, 160 - k * 48]; }
      else if (t === T_BRIDGE) rgb = [120, 85, 50];
      else if (t === T_MOUNTAIN) { const v = 92 + h * 60 + shade * 4; rgb = [v + 8, v, v - 10]; }
      else if (t === T_ROAD) rgb = [170, 142, 98];
      else if (t === T_DIRT) rgb = [126, 100, 66];
      else rgb = [70 + nz * 24 + shade * 3, 120 + nz * 24 + shade * 3, 46 + nz * 12];
      const n = map.nodeAt[i] && map.nodeAt[i].kind !== 'deer' ? map.nodeAt[i] : null; // deer wander off
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        let c = rgb;
        // Trees and deposits as little dots on their tile.
        if (n && !n.dead && (n.kind === 'tree' ? (sx + sy + tx) % 2 === 0 : sx > 0 && sy > 0 && sx < S - 1 && sy < S - 1)) c = NODE_RGB[n.kind];
        else if (n && n.kind === 'tree') c = [44, 86, 38];
        const k = ((ty * S + sy) * W * S + tx * S + sx) * 4;
        d[k] = c[0]; d[k + 1] = c[1]; d[k + 2] = c[2]; d[k + 3] = 255;
      }
    }
    oc.putImageData(img, 0, 0);
  }

  // Provinces tinted in the colour of whoever holds them, with their borders drawn.
  provinceLayer() {
    const g = this.game, map = g.map;
    if (!map.province) return null;
    // Only what the viewer knows: a town nobody has seen yet looks like a Free Lords town.
    const owners = map.sites.map((s) => { const o = g.knownOwner(s.id); return o < 0 ? g.neutral : o; });
    const sig = owners.join(',');
    if (this.provSig === sig) return this.provCanvas;
    this.provSig = sig;
    const W = this.W, H = this.H;
    if (!this.provCanvas) { this.provCanvas = document.createElement('canvas'); this.provCanvas.width = W; this.provCanvas.height = H; }
    const pc = this.provCanvas.getContext('2d'), img = pc.createImageData(W, H), d = img.data;
    const rgb = g.players.map((p) => { const n = parseInt(p.color.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; });
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, pv = map.province[i];
      if (pv === 255) continue;
      const o = owners[pv], neutral = o === g.neutral;
      const edge = (x + 1 < W && map.province[i + 1] !== pv && map.province[i + 1] !== 255) || (y + 1 < H && map.province[i + W] !== pv && map.province[i + W] !== 255) ||
        (x > 0 && map.province[i - 1] !== pv && map.province[i - 1] !== 255) || (y > 0 && map.province[i - W] !== pv && map.province[i - W] !== 255);
      const c = rgb[o];
      d[i * 4] = edge && neutral ? 40 : c[0]; d[i * 4 + 1] = edge && neutral ? 30 : c[1]; d[i * 4 + 2] = edge && neutral ? 20 : c[2];
      d[i * 4 + 3] = edge ? (neutral ? 110 : 230) : neutral ? 0 : 60;
    }
    pc.putImageData(img, 0, 0);
    return this.provCanvas;
  }

  drawNode(c, n) {
    const px = n.tx * TILE, py = n.ty * TILE, v = n.variant;
    c.save();
    if (n.kind === 'tree') {
      // Each tree stands a little off the tile's centre, so a forest doesn't look like a grid.
      const jr = mulberry32(n.tx * 92821 + n.ty * 68917);
      const jx = (jr() - 0.5) * 7, jy = (jr() - 0.5) * 5, big = 0.92 + jr() * 0.2;
      c.translate(px + 16 + jx, py + 24 + jy); c.scale(big, big);
      // Soft shadow to the lower right.
      c.fillStyle = 'rgba(0,0,0,0.18)';
      c.beginPath(); c.ellipse(5, 1, 15, 6, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = 'rgba(0,0,0,0.18)';
      c.beginPath(); c.ellipse(2, 1, 10, 4, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#4a2f18'; c.fillRect(-2.5, -8, 5, 10);
      c.fillStyle = '#6e4826'; c.fillRect(-2.5, -8, 2, 10);
      if (v < 0.45) {
        // Pine: tiers of needles, dark on the shady right side, with a lit left edge.
        const hue = 135 + v * 20;
        for (let k = 0; k < 4; k++) {
          const top = -27 + k * 5.5, bot = -12 + k * 3.6, half = 7 + k * 2.6;
          c.fillStyle = `hsl(${hue}, 42%, ${12 + v * 8}%)`;
          c.beginPath(); c.moveTo(0, top - 1); c.lineTo(-half - 1, bot + 1); c.lineTo(half + 1, bot + 1); c.closePath(); c.fill();
          c.fillStyle = `hsl(${hue}, 40%, ${20 + v * 10}%)`;
          c.beginPath(); c.moveTo(0, top); c.lineTo(-half, bot); c.lineTo(half, bot); c.closePath(); c.fill();
          c.fillStyle = `hsl(${hue - 10}, 38%, ${28 + v * 12}%)`;
          c.beginPath(); c.moveTo(0, top); c.lineTo(-half, bot); c.lineTo(-half * 0.2, bot - 1); c.closePath(); c.fill();
        }
      } else {
        // Broadleaf: a dark rim, a mid-green crown and sunlit clumps on the top left.
        const hue = 92 + v * 30;
        const blobs = [[-7, -14, 8], [6, -15, 8], [0, -21, 9], [0, -11, 9], [-3, -17, 7]];
        c.fillStyle = `hsl(${hue}, 45%, ${13 + v * 5}%)`;
        for (const [ox, oy, r] of blobs) { c.beginPath(); c.arc(ox, oy, r + 1.3, 0, Math.PI * 2); c.fill(); }
        c.fillStyle = `hsl(${hue}, 42%, ${23 + v * 7}%)`;
        for (const [ox, oy, r] of blobs) { c.beginPath(); c.arc(ox, oy, r, 0, Math.PI * 2); c.fill(); }
        c.fillStyle = `hsl(${hue - 6}, 44%, ${31 + v * 8}%)`;
        for (const [ox, oy, r] of [[-8, -16, 5], [-2, -23, 6], [4, -18, 4.5]]) { c.beginPath(); c.arc(ox, oy, r, 0, Math.PI * 2); c.fill(); }
        c.fillStyle = `hsla(${hue - 20}, 60%, 62%, 0.35)`;
        for (const [ox, oy, r] of [[-9, -18, 2.4], [-3, -25, 2.8], [3, -20, 2]]) { c.beginPath(); c.arc(ox, oy, r, 0, Math.PI * 2); c.fill(); }
      }
    } else if (n.kind === 'berries') {
      c.fillStyle = 'rgba(0,0,0,0.22)';
      c.beginPath(); c.ellipse(px + 19, py + 26, 12, 4.5, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#1d4a1a';
      for (const [ox, oy, rr] of [[10, 18, 7.5], [22, 18, 7.5], [16, 12, 8.5]]) { c.beginPath(); c.arc(px + ox, py + oy, rr + 1.2, 0, Math.PI * 2); c.fill(); }
      c.fillStyle = '#2f6b2a';
      for (const [ox, oy, rr] of [[10, 18, 7.5], [22, 18, 7.5], [16, 12, 8.5]]) { c.beginPath(); c.arc(px + ox, py + oy, rr, 0, Math.PI * 2); c.fill(); }
      c.fillStyle = '#44913a';
      c.beginPath(); c.arc(px + 13, py + 11, 5, 0, Math.PI * 2); c.arc(px + 8, py + 16, 3.5, 0, Math.PI * 2); c.fill();
      const r = mulberry32(n.tx * 31 + n.ty);
      for (let k = 0; k < 10; k++) {
        const bx = px + 7 + r() * 18, by = py + 8 + r() * 16;
        c.fillStyle = '#7a1022'; c.beginPath(); c.arc(bx + 0.5, by + 0.5, 2.2, 0, Math.PI * 2); c.fill();
        c.fillStyle = '#d0283f'; c.beginPath(); c.arc(bx, by, 1.8, 0, Math.PI * 2); c.fill();
        c.fillStyle = 'rgba(255,255,255,0.7)'; c.fillRect(bx - 1, by - 1, 1, 1);
      }
    } else if (n.kind === 'deer') {
      this.drawDeer(c, n, px + 16, py + 20);
    } else if (n.kind === 'fish') {
      const r = mulberry32(n.tx * 19 + n.ty * 5);
      c.strokeStyle = 'rgba(255,255,255,0.35)'; c.lineWidth = 1;
      c.beginPath(); c.ellipse(px + 16, py + 16, 11, 6, 0, 0, Math.PI * 2); c.stroke();
      for (let k = 0; k < 3; k++) {
        const fx = px + 8 + r() * 16, fy = py + 10 + r() * 12, d = r() < 0.5 ? -1 : 1;
        c.fillStyle = 'rgba(200,220,235,0.85)';
        c.beginPath(); c.ellipse(fx, fy, 3.5, 1.6, 0, 0, Math.PI * 2); c.fill();
        c.beginPath(); c.moveTo(fx - 3 * d, fy); c.lineTo(fx - 6 * d, fy - 2); c.lineTo(fx - 6 * d, fy + 2); c.fill();
      }
    } else {
      const base = n.kind === 'gold' ? '#8a7f6a' : n.kind === 'iron' ? '#5e5753' : '#8d9298';
      const r = mulberry32(n.tx * 17 + n.ty * 3);
      for (let k = 0; k < 3; k++) {
        const cx = px + 8 + r() * 16, cy = py + 10 + r() * 14, rad = 6 + r() * 5;
        c.fillStyle = 'rgba(0,0,0,0.25)';
        c.beginPath(); c.ellipse(cx + 2, cy + 3, rad, rad * 0.6, 0, 0, Math.PI * 2); c.fill();
        c.fillStyle = base;
        c.beginPath();
        c.moveTo(cx - rad, cy + 2); c.lineTo(cx - rad * 0.4, cy - rad); c.lineTo(cx + rad * 0.6, cy - rad * 0.8);
        c.lineTo(cx + rad, cy + 2); c.lineTo(cx, cy + rad * 0.6); c.closePath(); c.fill();
        c.strokeStyle = 'rgba(20,16,12,0.45)'; c.lineWidth = 1; c.stroke();
        // Lit top-left face, shaded bottom-right face.
        c.fillStyle = 'rgba(255,255,255,0.2)';
        c.beginPath(); c.moveTo(cx - rad, cy + 2); c.lineTo(cx - rad * 0.4, cy - rad); c.lineTo(cx + rad * 0.6, cy - rad * 0.8); c.lineTo(cx - rad * 0.1, cy - rad * 0.1); c.closePath(); c.fill();
        c.fillStyle = 'rgba(0,0,0,0.18)';
        c.beginPath(); c.moveTo(cx - rad * 0.1, cy - rad * 0.1); c.lineTo(cx + rad, cy + 2); c.lineTo(cx, cy + rad * 0.6); c.closePath(); c.fill();
        if (n.kind === 'gold') {
          c.fillStyle = '#ffd34d';
          for (let s = 0; s < 3; s++) c.fillRect(cx - rad * 0.6 + r() * rad, cy - rad * 0.5 + r() * rad * 0.8, 3, 2);
        } else if (n.kind === 'iron') {
          c.fillStyle = '#a5532e';
          for (let s = 0; s < 3; s++) c.fillRect(cx - rad * 0.6 + r() * rad, cy - rad * 0.5 + r() * rad * 0.8, 3, 2);
        }
      }
    }
    c.restore();
  }

  // A deer standing at (x, y) (its feet a little below), walking legs when it moves.
  drawDeer(c, n, x, y) {
    const f = n.facing || (mulberry32(n.id * 13)() < 0.5 ? -1 : 1);
    const swing = n.walking ? Math.sin((n.walkAnim || 0) * 14) * 1.5 : 0;
    // Grazing: now and then the head goes down to the grass.
    const graze = !n.walking && Math.sin(this.game.time * 0.7 + n.id) > 0.6 ? 6 : 0;
    c.save();
    c.translate(x, y); c.scale(f, 1);
    c.fillStyle = 'rgba(0,0,0,0.25)';
    c.beginPath(); c.ellipse(0, 6, 10, 3, 0, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#9a6a3a';
    c.fillRect(-7 + swing, -1, 2, 7); c.fillRect(5 - swing, -1, 2, 7); c.fillRect(-4 - swing, 0, 2, 6); c.fillRect(2 + swing, 0, 2, 6);
    c.beginPath(); c.ellipse(0, -2, 9, 4.5, 0, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#e8d6b8'; c.beginPath(); c.arc(-9, -3, 1.6, 0, Math.PI * 2); c.fill();
    c.translate(0, graze);
    c.fillStyle = '#8a5c30';
    c.beginPath(); c.moveTo(6, -4 - graze); c.lineTo(9, -11); c.lineTo(12, -10); c.lineTo(9, -3 - graze); c.fill();
    c.beginPath(); c.ellipse(11, -11, 3.5, 2.5, 0.3, 0, Math.PI * 2); c.fill();
    c.strokeStyle = '#d9c7a0'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(10, -13); c.lineTo(8, -18); c.moveTo(9, -16); c.lineTo(6, -17); c.moveTo(12, -13); c.lineTo(13, -18); c.stroke();
    c.restore();
  }

  refreshDepleted() {
    const d = this.game.depleted;
    if (!d.length) return;
    for (const n of d) {
      // Repaint the tile (and its neighbours, whose art may overhang it) in every cached chunk.
      const cx = Math.floor(n.tx / CHUNK), cy = Math.floor(n.ty / CHUNK);
      for (const full of [0, 1]) {
        const ch = this.chunks[full].get(cy * 10000 + cx);
        if (!ch) continue;
        const c = ch.getContext('2d');
        c.save();
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.scale(full ? 1 : 0.5, full ? 1 : 0.5);
        c.translate(-cx * CHUNK * TILE, -cy * CHUNK * TILE);
        c.beginPath(); c.rect(cx * CHUNK * TILE, cy * CHUNK * TILE, CHUNK * TILE, CHUNK * TILE); c.clip();
        this.paintArea(c, n.tx - 1, n.ty - 1, n.tx + 1, n.ty + 1, full ? 1 : 0.5);
        // A stump, or a few bones where a deer was.
        if (n.kind === 'tree') {
          c.fillStyle = '#6b4a2b';
          c.beginPath(); c.ellipse(n.tx * TILE + 16, n.ty * TILE + 20, 4, 3, 0, 0, Math.PI * 2); c.fill();
        }
        if (n.kind === 'deer') {
          c.fillStyle = '#e8e0cc';
          c.fillRect(n.tx * TILE + 11, n.ty * TILE + 18, 10, 2);
          c.fillRect(n.tx * TILE + 14, n.ty * TILE + 15, 2, 8);
        }
        c.restore();
      }
      // The overview: plain ground where the node stood.
      const oc = this.overview.getContext('2d'), S = OVERVIEW;
      const nb = this.game.map.terrain[n.ty * this.W + n.tx];
      oc.fillStyle = nb === T_WATER ? 'rgb(50,100,150)' : nb === T_DIRT ? 'rgb(112,98,66)' : 'rgb(70,110,52)';
      oc.fillRect(n.tx * S, n.ty * S, S, S);
      if (this.miniBase) this.setMiniPixel(n.tx, n.ty);
    }
    d.length = 0;
  }

  // ---------- frame ----------
  render(ui) {
    this.viewer = ui.player;
    const c = this.ctx, g = this.game, cam = this.cam;
    this.refreshDepleted();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#0b0d10';
    c.fillRect(0, 0, this.canvas.width, this.canvas.height);
    c.setTransform(cam.zoom, 0, 0, cam.zoom, -cam.x * cam.zoom, -cam.y * cam.zoom);
    c.imageSmoothingEnabled = false;
    const far = cam.zoom < OVERVIEW_ZOOM;
    this.drawTerrain(c, far);

    const inView = (e, pad) => e.x > cam.x - pad && e.x < cam.x + this.viewW + pad && e.y > cam.y - pad && e.y < cam.y + this.viewH + pad;
    const shown = (e) => !e.inside && (g.isAlly(e.owner, ui.player) || (e.entity === 'building' ? g.explored[Math.floor(e.y / TILE) * this.W + Math.floor(e.x / TILE)] : g.isVisible(e)));
    const sel = ui.selection;

    if (!far) this.drawWaterGlints(c);

    // Provinces, seen from above.
    const prov = cam.zoom < FULL_ZOOM && this.provinceLayer();
    if (prov) {
      c.globalAlpha = far ? 1 : 0.6;
      c.imageSmoothingEnabled = !far; // close up, soft borders instead of tile steps
      c.drawImage(prov, 0, 0, this.W * TILE, this.H * TILE);
      c.imageSmoothingEnabled = false;
      c.globalAlpha = 1;
    }

    if (far) {
      this.renderFar(c, ui, inView, shown);
      return;
    }

    // Ground-level things first.
    const list = [];
    for (const e of g.entities) {
      if (!inView(e, 160) || !shown(e)) continue;
      if (e.entity === 'building' && e.def.walkable) this.drawBuilding(c, e);
      else list.push(e);
    }
    // Deer roam, so they are drawn with the units rather than baked into the ground.
    for (const n of g.herd()) {
      if (!n.dead && inView(n, 64)) list.push(n); // the fog on top hides the ones nobody sees
    }
    // A selected sergeant or leader shows how far the boost reaches.
    for (const e of sel) {
      if (e.dead || !e.def || !(e.def.sergeant || e.type === 'leader') || e.inside || e.owner !== ui.player) continue;
      const ar = (e.type === 'leader' ? LEADER_AURA : SERGEANT_AURA).radius * TILE;
      c.strokeStyle = 'rgba(242,201,76,0.35)'; c.fillStyle = 'rgba(242,201,76,0.06)'; c.lineWidth = 1.5;
      c.setLineDash([6, 6]);
      c.beginPath(); c.ellipse(e.x, e.y + 4, ar, ar, 0, 0, Math.PI * 2); c.fill(); c.stroke();
      c.setLineDash([]);
    }
    // Selection rings under units.
    for (const e of sel) if (!e.dead) this.drawSelection(c, e, e.owner === ui.player ? '#7CFC6A' : e.owner === undefined ? '#ffe680' : g.isAlly(e.owner, ui.player) ? '#6ab0ff' : '#ff5a5a');
    if (ui.hover && !sel.includes(ui.hover) && !ui.hover.dead) this.drawSelection(c, ui.hover, 'rgba(255,255,255,0.5)');

    list.sort((a, b) => (a.entity === 'building' ? a.y1 - 4 : a.y) - (b.entity === 'building' ? b.y1 - 4 : b.y));
    for (const e of list) {
      if (e.entity === 'building') this.drawBuilding(c, e);
      else if (e.entity === 'node') this.drawDeer(c, e, e.x, e.y + 4);
      else this.drawUnit(c, e);
    }

    // Projectiles (arrows)
    c.strokeStyle = '#2b1d0e';
    c.lineWidth = 1.5;
    for (const p of g.projectiles) {
      const t = p.target;
      if (!inView(p, 64)) continue;
      if (p.stone) {
        // A stone in flight, with its shadow on the ground below.
        c.fillStyle = 'rgba(0,0,0,0.25)';
        c.beginPath(); c.ellipse(p.x, p.y, 4, 2, 0, 0, Math.PI * 2); c.fill();
        c.fillStyle = '#6f6a62';
        c.beginPath(); c.arc(p.x, p.y - (p.h || 0), 4, 0, Math.PI * 2); c.fill();
        c.fillStyle = '#9a948a';
        c.beginPath(); c.arc(p.x - 1, p.y - (p.h || 0) - 1, 1.6, 0, Math.PI * 2); c.fill();
        continue;
      }
      const a = Math.atan2(t.y - p.y, t.x - p.x);
      c.beginPath();
      c.moveTo(p.x - Math.cos(a) * 7, p.y - Math.sin(a) * 7);
      c.lineTo(p.x + Math.cos(a) * 4, p.y + Math.sin(a) * 4);
      c.stroke();
    }

    // Dust clouds where stones landed.
    const nowP = performance.now();
    this.puffs = this.puffs.filter((pf) => nowP - pf.t < 700);
    for (const pf of this.puffs) {
      const k = (nowP - pf.t) / 700;
      c.fillStyle = `rgba(150,130,100,${0.55 * (1 - k)})`;
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + pf.x;
        c.beginPath(); c.arc(pf.x + Math.cos(a) * 14 * k, pf.y - 4 + Math.sin(a) * 7 * k, 5 + 9 * k, 0, Math.PI * 2); c.fill();
      }
    }

    // Health bars
    for (const e of list) {
      if (e.entity === 'node') continue;
      const recent = g.time - e.lastHit < 3;
      if (sel.includes(e) || recent || e.siege > 0 || (e.entity === 'building' && e.hp < e.maxHp && e.complete) || ui.hover === e) this.drawHp(c, e);
    }

    // Rally point
    for (const e of sel) {
      if (e.entity === 'building' && e.rally && e.owner === ui.player) {
        c.strokeStyle = 'rgba(255,255,255,0.35)';
        c.setLineDash([4, 4]);
        c.beginPath(); c.moveTo(e.x, e.y); c.lineTo(e.rally.x, e.rally.y); c.stroke();
        c.setLineDash([]);
        this.drawFlag(c, e.rally.x, e.rally.y, g.players[e.owner].color);
      }
    }

    this.drawMarkers(c, 1);
    this.drawFacing(c, ui, 1);
    this.drawFog(c);

    // Placement ghost
    if (ui.placing && ui.mouseWorld) {
      const def = BUILDINGS[ui.placing];
      const tx = Math.floor(ui.mouseWorld.x / TILE - def.size / 2 + 0.5), ty = Math.floor(ui.mouseWorld.y / TILE - def.size / 2 + 0.5);
      const ok = g.canPlace(ui.player, ui.placing, tx, ty);
      const ghost = { entity: 'building', type: ui.placing, def, owner: ui.player, tx, ty, size: def.size,
        x: (tx + def.size / 2) * TILE, y: (ty + def.size / 2) * TILE, x0: tx * TILE, y0: ty * TILE,
        x1: (tx + def.size) * TILE, y1: (ty + def.size) * TILE, complete: true, progress: 1, hp: 1, maxHp: 1, queue: [] };
      c.globalAlpha = 0.6;
      this.drawBuilding(c, ghost);
      c.globalAlpha = 1;
      c.fillStyle = ok ? 'rgba(80,255,80,0.18)' : 'rgba(255,40,40,0.35)';
      c.fillRect(ghost.x0, ghost.y0, def.size * TILE, def.size * TILE);
      ui.placeTile = { tx, ty, ok };
    }

    c.setTransform(1, 0, 0, 1, 0, 0);
    this.drawVignette(c);
    this.drawTownLabels(c, false);
    this.drawDragBox(c, ui);
  }

  // Sunlight sparkling on the water and slow ripples drifting across it (drawn each frame,
  // under the fog, so only water the player can see shimmers).
  drawWaterGlints(c) {
    const cam = this.cam, map = this.game.map, W = this.W;
    if (cam.zoom < 0.35) return;
    const t = performance.now() / 1000;
    const tx0 = Math.max(0, Math.floor(cam.x / TILE)), ty0 = Math.max(0, Math.floor(cam.y / TILE));
    const tx1 = Math.min(W - 1, Math.floor((cam.x + this.viewW) / TILE)), ty1 = Math.min(this.H - 1, Math.floor((cam.y + this.viewH) / TILE));
    c.lineWidth = 1.2;
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
      const i = ty * W + tx;
      if (map.terrain[i] !== T_WATER || this.ground.depth[i] <= 0) continue;
      const nz = this.tileNoise[i];
      if (nz > 0.45) continue;
      const a = Math.sin(t * 1.3 + nz * 40);
      if (a <= 0.2) continue;
      const drift = ((t * 4 + nz * 60) % 24) - 12;
      const gx = tx * TILE + 16 + drift, gy = ty * TILE + 8 + nz * 36;
      c.strokeStyle = `rgba(235,245,255,${(a - 0.2) * 0.45})`;
      c.beginPath(); c.moveTo(gx - 5, gy); c.quadraticCurveTo(gx, gy - 2.5, gx + 5, gy); c.stroke();
    }
  }

  // Darker, slightly warm corners frame the view like a painting.
  drawVignette(c) {
    const w = this.canvas.width, h = this.canvas.height;
    if (!this.vig || this.vig.w !== w || this.vig.h !== h) {
      const g = c.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) * 0.6);
      g.addColorStop(0, 'rgba(40,24,8,0)');
      g.addColorStop(1, 'rgba(25,14,4,0.38)');
      this.vig = { w, h, g };
    }
    c.fillStyle = this.vig.g;
    c.fillRect(0, 0, w, h);
  }

  // Terrain chunks in view; where a chunk is not painted yet, the overview stands in.
  drawTerrain(c, far) {
    const cam = this.cam;
    const vx0 = Math.max(0, cam.x), vy0 = Math.max(0, cam.y);
    const vx1 = Math.min(this.W * TILE, cam.x + this.viewW), vy1 = Math.min(this.H * TILE, cam.y + this.viewH);
    if (vx1 <= vx0 || vy1 <= vy0) return;
    const S = OVERVIEW / TILE;
    if (far) {
      c.imageSmoothingEnabled = true;
      c.drawImage(this.overview, vx0 * S, vy0 * S, (vx1 - vx0) * S, (vy1 - vy0) * S, vx0, vy0, vx1 - vx0, vy1 - vy0);
      c.imageSmoothingEnabled = false;
      return;
    }
    const full = cam.zoom >= FULL_ZOOM, CW = CHUNK * TILE;
    this.chunkBudget = full ? 2 : 6; // painting a full chunk takes a few ms; the rest follow next frames
    const cx0 = Math.floor(vx0 / CW), cx1 = Math.floor((vx1 - 1) / CW), cy0 = Math.floor(vy0 / CW), cy1 = Math.floor((vy1 - 1) / CW);
    // Paint the chunks nearest the centre of the screen first.
    const mx = (cx0 + cx1) / 2, my = (cy0 + cy1) / 2, todo = [];
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) todo.push([cx, cy, Math.hypot(cx - mx, cy - my)]);
    todo.sort((a, b) => a[2] - b[2]);
    for (const [cx, cy] of todo) {
      const ch = this.chunk(cx, cy, full) || this.chunks[full ? 0 : 1].get(cy * 10000 + cx);
      if (ch) c.drawImage(ch, cx * CW, cy * CW, CW, CW);
      else {
        c.imageSmoothingEnabled = true;
        c.drawImage(this.overview, cx * CHUNK * OVERVIEW, cy * CHUNK * OVERVIEW, CHUNK * OVERVIEW, CHUNK * OVERVIEW, cx * CW, cy * CW, CW, CW);
        c.imageSmoothingEnabled = false;
      }
    }
  }

  // The view from far above: buildings as blocks, troops as dots, towns as banners.
  renderFar(c, ui, inView, shown) {
    const g = this.game, z = this.cam.zoom;
    const dot = 2.6 / z;
    for (const e of g.entities) {
      if (e.entity !== 'building' || !inView(e, 200) || !shown(e)) continue;
      c.fillStyle = g.players[e.owner].color;
      const pad = Math.max(0, 3 / z - (e.x1 - e.x0)) / 2;
      c.fillRect(e.x0 - pad, e.y0 - pad, e.x1 - e.x0 + pad * 2, e.y1 - e.y0 + pad * 2);
      c.strokeStyle = 'rgba(0,0,0,0.6)'; c.lineWidth = 1 / z;
      c.strokeRect(e.x0 - pad, e.y0 - pad, e.x1 - e.x0 + pad * 2, e.y1 - e.y0 + pad * 2);
    }
    const sel = new Set(ui.selection);
    for (const e of g.entities) {
      if (e.entity !== 'unit' || !inView(e, 50) || !shown(e)) continue;
      c.fillStyle = sel.has(e) ? '#ffffff' : g.players[e.owner].color;
      c.beginPath(); c.arc(e.x, e.y, e.type === 'leader' ? dot * 1.6 : dot, 0, Math.PI * 2); c.fill();
      c.strokeStyle = 'rgba(0,0,0,0.7)'; c.lineWidth = 0.8 / z; c.stroke();
      if (e.type === 'leader') {
        c.fillStyle = '#ffd34d';
        c.beginPath(); c.arc(e.x, e.y, dot * 0.6, 0, Math.PI * 2); c.fill();
      }
    }
    this.drawMarkers(c, 1 / z);
    this.drawFacing(c, ui, 1 / z);
    c.globalAlpha = 0.55; // from far above, the fog only dims the map
    this.drawFog(c);
    c.globalAlpha = 1;
    c.setTransform(1, 0, 0, 1, 0, 0);
    this.drawTownLabels(c, true);
    this.drawDragBox(c, ui);
  }

  // While the right button is dragged: an arrow for the way the group will face, and a dot where each will stand.
  drawFacing(c, ui, scale) {
    const p = ui.facingPreview && ui.facingPreview();
    if (!p) return;
    c.fillStyle = 'rgba(124,252,106,0.55)';
    for (const s of p.spots) { c.beginPath(); c.ellipse(s.x, s.y + 4, 6 * scale, 4 * scale, 0, 0, Math.PI * 2); c.fill(); }
    const { from, to } = p, a = Math.atan2(to.y - from.y, to.x - from.x), h = 12 * scale;
    c.strokeStyle = '#7CFC6A'; c.fillStyle = '#7CFC6A'; c.lineWidth = 3 * scale;
    c.beginPath(); c.moveTo(from.x, from.y); c.lineTo(to.x, to.y); c.stroke();
    c.beginPath(); c.moveTo(to.x + Math.cos(a) * h * 0.4, to.y + Math.sin(a) * h * 0.4);
    c.lineTo(to.x - Math.cos(a - 0.5) * h, to.y - Math.sin(a - 0.5) * h); c.lineTo(to.x - Math.cos(a + 0.5) * h, to.y - Math.sin(a + 0.5) * h);
    c.closePath(); c.fill();
  }

  drawMarkers(c, scale) {
    const now = performance.now();
    this.markers = this.markers.filter((m) => now - m.t < 600);
    for (const m of this.markers) {
      const k = (now - m.t) / 600;
      c.strokeStyle = m.color;
      c.globalAlpha = 1 - k;
      c.lineWidth = 2 * scale;
      const r = (4 + k * 10) * scale;
      c.beginPath(); c.ellipse(m.x, m.y, r, r * 0.6, 0, 0, Math.PI * 2); c.stroke();
      c.globalAlpha = 1;
    }
  }

  // Has the player seen this town's square? Only seen places get a name on the map.
  townSeen(s) {
    const g = this.game;
    if (!g.explored || !g.visible) return true;
    const i = Math.floor(s.y) * this.W + Math.floor(s.x);
    return !!(g.explored[i] || g.visible[i]);
  }

  // Town names on banners in their holder's colour (screen space).
  drawTownLabels(c, far) {
    const g = this.game, map = g.map;
    if (!map.sites) return;
    const z = this.cam.zoom;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const s of map.sites) {
      const wx = (s.x) * TILE, wy = (s.y - (far ? 0 : 3)) * TILE;
      const sx = (wx - this.cam.x) * z, sy = (wy - this.cam.y) * z;
      if (sx < -100 || sy < -40 || sx > this.canvas.width + 100 || sy > this.canvas.height + 40) continue;
      if (!this.townSeen(s)) continue; // no name over land the player has never seen (or can't see in total darkness)
      const known = g.knownOwner(s.id), o = known < 0 ? g.neutral : known, p = g.players[o];
      const label = (s.capital >= 0 && known >= 0 ? '♛ ' : '') + s.name;
      c.font = `bold ${far ? 13 : 12}px Georgia, serif`;
      const w = c.measureText(label).width + 14, y = far ? sy - 16 : sy - 4;
      c.fillStyle = 'rgba(20,16,10,0.78)';
      c.fillRect(sx - w / 2, y - 9, w, 18);
      c.fillStyle = p.color;
      c.fillRect(sx - w / 2, y - 9, 4, 18);
      c.fillRect(sx + w / 2 - 4, y - 9, 4, 18);
      c.fillStyle = o === g.neutral ? '#d8d2c4' : '#fff3c4';
      c.fillText(label, sx, y + 1);
    }
  }

  drawDragBox(c, ui) {
    if (ui.drag && ui.drag.active) {
      const { sx, sy, ex, ey } = ui.drag;
      c.strokeStyle = '#7CFC6A';
      c.lineWidth = 1;
      c.fillStyle = 'rgba(124,252,106,0.08)';
      c.fillRect(Math.min(sx, ex), Math.min(sy, ey), Math.abs(ex - sx), Math.abs(ey - sy));
      c.strokeRect(Math.min(sx, ex) + 0.5, Math.min(sy, ey) + 0.5, Math.abs(ex - sx), Math.abs(ey - sy));
    }
  }

  // Fog of war. In a realm the land itself is known from maps, so unexplored ground is only dimmed
  // (except in total darkness, where it is black like everywhere else).
  drawFog(c) {
    const g = this.game;
    if (this.visionSeen !== g.visionVersion) {
      this.visionSeen = g.visionVersion;
      const d = this.fogImg.data, dark = g.map.realm && g.fog !== 'dark' ? 165 : 255;
      for (let i = 0, n = this.W * this.H; i < n; i++) d[i * 4 + 3] = g.visible[i] ? 0 : g.explored[i] ? 110 : dark;
      this.fogCtx.putImageData(this.fogImg, 0, 0);
    }
    c.imageSmoothingEnabled = true;
    c.drawImage(this.fog, -0.5 * TILE, -0.5 * TILE, this.W * TILE + TILE, this.H * TILE + TILE);
    c.imageSmoothingEnabled = false;
  }

  drawSelection(c, e, color) {
    c.strokeStyle = color;
    c.lineWidth = 1.5;
    if (e.entity === 'unit') {
      c.beginPath(); c.ellipse(e.x, e.y + 6, e.radius + 4, (e.radius + 4) * 0.5, 0, 0, Math.PI * 2); c.stroke();
    } else if (e.entity === 'building') {
      c.strokeRect(e.x0 + 1, e.y0 + 1, e.x1 - e.x0 - 2, e.y1 - e.y0 - 2);
    } else {
      c.strokeRect(e.tx * TILE + 1, e.ty * TILE + 1, TILE - 2, TILE - 2);
    }
  }

  drawHp(c, e) {
    const w = e.entity === 'building' ? Math.min(80, e.size * 18) : 22;
    const top = e.entity === 'building' ? e.y0 - 6 : e.y - (e.def.siege ? 52 : e.def.tags.includes('cavalry') ? 30 : 24);
    const k = clamp(e.hp / e.maxHp, 0, 1);
    c.fillStyle = 'rgba(0,0,0,0.6)';
    c.fillRect(e.x - w / 2 - 1, top - 1, w + 2, 5);
    c.fillStyle = k > 0.6 ? '#4cd137' : k > 0.3 ? '#fbc531' : '#e84118';
    c.fillRect(e.x - w / 2, top, w * k, 3);
    if (e.siege > 0) {
      // A town under siege: how close it is to falling.
      c.fillStyle = 'rgba(0,0,0,0.6)';
      c.fillRect(e.x - w / 2 - 1, top + 5, w + 2, 5);
      c.fillStyle = '#ff9f1a';
      c.fillRect(e.x - w / 2, top + 6, w * Math.min(1, e.siege), 3);
    }
  }

  drawFlag(c, x, y, color) {
    c.strokeStyle = '#3b2a1a';
    c.lineWidth = 2;
    c.beginPath(); c.moveTo(x, y); c.lineTo(x, y - 22); c.stroke();
    c.fillStyle = color;
    const wave = Math.sin(performance.now() / 200) * 2;
    c.beginPath(); c.moveTo(x, y - 22); c.lineTo(x + 12, y - 18 + wave); c.lineTo(x, y - 13); c.closePath(); c.fill();
  }

  // ---------- buildings ----------
  drawBuilding(c, b) {
    const p = this.game.players[b.owner];
    const col = p.color, trim = p.trim;
    const x = b.x0, y = b.y0, w = b.x1 - b.x0, h = b.y1 - b.y0;
    if (!b.complete) {
      // Foundation, then the building rising as it is constructed.
      c.fillStyle = '#7a6448';
      c.fillRect(x + 2, y + 2, w - 4, h - 4);
      c.strokeStyle = '#4e3d28';
      c.lineWidth = 1;
      for (let k = 6; k < w; k += 8) { c.beginPath(); c.moveTo(x + k, y + 2); c.lineTo(x + k, y + h - 2); c.stroke(); }
      if (b.progress > 0.02) {
        c.save();
        const hh = (h + 30) * b.progress;
        c.beginPath(); c.rect(x - 20, y + h - hh, w + 40, hh); c.clip();
        c.globalAlpha *= 0.85;
        this.drawBuildingArt(c, b, x, y, w, h, col, trim);
        c.restore();
      }
      // Scaffolding
      c.strokeStyle = '#a07c4a';
      c.lineWidth = 2;
      c.strokeRect(x + 3, y + 3, w - 6, h - 6);
      c.beginPath(); c.moveTo(x + 3, y + 3); c.lineTo(x + w - 3, y + h - 3); c.moveTo(x + w - 3, y + 3); c.lineTo(x + 3, y + h - 3); c.stroke();
      return;
    }
    this.drawBuildingArt(c, b, x, y, w, h, col, trim);
    if (b.guest) this.drawRoyalStandard(c, b.x, y - 26);
    if (b.def.upgrade && b.owner === this.viewer && b.staff && b.staff.length) {
      // Villagers gone in to upgrade a House: how many of how many.
      c.save();
      c.fillStyle = '#f1c40f';
      c.font = 'bold 11px sans-serif'; c.textAlign = 'center';
      c.fillText(`🧑 ${b.staff.length}/${b.def.upgrade.workers}`, b.x, y - 20);
      c.restore();
    }
    if (b.def.staff && b.owner === this.viewer) {
      // A Stable or Siege Workshop short of workers: how many work inside.
      const n = b.staff ? b.staff.length : 0;
      if (n < b.def.staff) {
        c.save();
        c.fillStyle = '#e74c3c';
        c.font = 'bold 11px sans-serif'; c.textAlign = 'center';
        c.fillText(`👷 ${n}/${b.def.staff}`, b.x, y - 20);
        c.restore();
      }
    }
  }

  // A gold standard with a crown over a building the leader shelters in.
  drawRoyalStandard(c, x, y) {
    c.strokeStyle = '#3b2a1a';
    c.lineWidth = 2;
    c.beginPath(); c.moveTo(x, y + 18); c.lineTo(x, y - 16); c.stroke();
    const wave = Math.sin(performance.now() / 220) * 2;
    c.fillStyle = '#ffd34d';
    c.beginPath(); c.moveTo(x, y - 16); c.lineTo(x + 20, y - 12 + wave); c.lineTo(x + 18, y - 2 + wave); c.lineTo(x, y - 4); c.closePath(); c.fill();
    c.strokeStyle = '#8a6a10'; c.lineWidth = 1; c.stroke();
    // Crown
    c.fillStyle = '#b8860b';
    const cx = x + 9, cy = y - 7 + wave * 0.5;
    c.beginPath();
    c.moveTo(cx - 5, cy + 3); c.lineTo(cx - 5, cy - 2); c.lineTo(cx - 2.5, cy + 0.5); c.lineTo(cx, cy - 3);
    c.lineTo(cx + 2.5, cy + 0.5); c.lineTo(cx + 5, cy - 2); c.lineTo(cx + 5, cy + 3); c.closePath(); c.fill();
  }

  drawBuildingArt(c, b, x, y, w, h, col, trim) {
    const t = performance.now() / 1000;
    // A soft shadow cast to the lower right (the sun is at the top left), darkest at the walls.
    const shadow = () => {
      for (let k = 0; k < 3; k++) {
        c.fillStyle = `rgba(0,0,0,${0.1 + k * 0.04})`;
        c.beginPath();
        c.moveTo(x + 8 + k * 2, y + h - 2);
        c.lineTo(x + w + 2 - k * 2, y + h + 4 - k * 2);
        c.lineTo(x + w + 10 - k * 3, y + 16 + k * 2);
        c.lineTo(x + w - 4, y + 10 + k * 2);
        c.closePath(); c.fill();
      }
      c.fillStyle = 'rgba(0,0,0,0.22)';
      c.beginPath(); c.ellipse(x + w / 2 + 2, y + h - 3, w / 2 - 2, 5, 0, 0, Math.PI * 2); c.fill();
    };
    // Seen from a little to the right and above, buildings show a shaded side wall and a lit
    // top edge (DEPTH px deep), so they stand up from the ground instead of lying flat.
    const D = BUILDING_DEPTH;
    const walls = (wx, wy, ww, wh, color) => {
      c.fillStyle = shade(color, -0.22); // side wall, in shade
      c.beginPath(); c.moveTo(wx + ww, wy); c.lineTo(wx + ww + D, wy - D * 0.6); c.lineTo(wx + ww + D, wy + wh - D * 0.6); c.lineTo(wx + ww, wy + wh); c.closePath(); c.fill();
      c.fillStyle = 'rgba(0,0,0,0.12)';
      c.beginPath(); c.moveTo(wx + ww, wy + wh - 5); c.lineTo(wx + ww + D, wy + wh - 5 - D * 0.6); c.lineTo(wx + ww + D, wy + wh - D * 0.6); c.lineTo(wx + ww, wy + wh); c.closePath(); c.fill();
      c.fillStyle = shade(color, 0.12); // top of the wall, in the sun
      c.beginPath(); c.moveTo(wx, wy); c.lineTo(wx + D, wy - D * 0.6); c.lineTo(wx + ww + D, wy - D * 0.6); c.lineTo(wx + ww, wy); c.closePath(); c.fill();
      c.fillStyle = color; c.fillRect(wx, wy, ww, wh);
      // Light from the top left: a lit left edge, a darker foot.
      c.fillStyle = 'rgba(255,255,255,0.12)'; c.fillRect(wx, wy, 2, wh);
      c.fillStyle = 'rgba(0,0,0,0.15)'; c.fillRect(wx, wy + wh - 4, ww, 4);
      c.strokeStyle = 'rgba(0,0,0,0.3)'; c.lineWidth = 1; c.strokeRect(wx + 0.5, wy + 0.5, ww - 1, wh - 1);
    };
    const roof = (rx, ry, rw, rh, color) => {
      // The roof's far slope and gable end show behind and to the right.
      c.fillStyle = shade(color, -0.25);
      c.beginPath(); c.moveTo(rx + rw * 0.82, ry); c.lineTo(rx + rw * 0.82 + D, ry - D * 0.6); c.lineTo(rx + rw + 3 + D, ry + rh - D * 0.6); c.lineTo(rx + rw + 3, ry + rh); c.closePath(); c.fill();
      c.fillStyle = shade(color, 0.1);
      c.beginPath(); c.moveTo(rx + rw * 0.18, ry); c.lineTo(rx + rw * 0.18 + D, ry - D * 0.6); c.lineTo(rx + rw * 0.82 + D, ry - D * 0.6); c.lineTo(rx + rw * 0.82, ry); c.closePath(); c.fill();
      c.fillStyle = color;
      c.beginPath(); c.moveTo(rx - 3, ry + rh); c.lineTo(rx + rw * 0.18, ry); c.lineTo(rx + rw * 0.82, ry); c.lineTo(rx + rw + 3, ry + rh); c.closePath(); c.fill();
      c.fillStyle = 'rgba(0,0,0,0.18)';
      c.beginPath(); c.moveTo(rx + rw / 2, ry); c.lineTo(rx + rw * 0.82, ry); c.lineTo(rx + rw + 3, ry + rh); c.lineTo(rx + rw / 2, ry + rh); c.closePath(); c.fill();
      c.strokeStyle = 'rgba(0,0,0,0.2)'; c.lineWidth = 1;
      for (let k = 1; k < 4; k++) { c.beginPath(); c.moveTo(rx, ry + (rh * k) / 4); c.lineTo(rx + rw, ry + (rh * k) / 4); c.stroke(); }
    };
    // Doors are sized to the people who use them: a person on foot stands about 26 px tall,
    // a rider about 34 px, so a door is at least that high. Drawn from its bottom centre.
    const door = (cx, bottom, dw, dh) => {
      const dx = cx - dw / 2, dy = bottom - dh;
      const arch = (ox, oy, ow, oh) => {
        c.beginPath(); c.moveTo(ox, oy + oh); c.lineTo(ox, oy + ow / 2); c.arc(ox + ow / 2, oy + ow / 2, ow / 2, Math.PI, 0); c.lineTo(ox + ow, oy + oh); c.closePath(); c.fill();
      };
      c.fillStyle = 'rgba(0,0,0,0.25)'; arch(dx - 2, dy - 2, dw + 4, dh + 2); // frame
      c.fillStyle = '#3a2614'; arch(dx, dy, dw, dh);
      c.strokeStyle = 'rgba(0,0,0,0.3)'; c.lineWidth = 1; // planks
      for (let k = dw / 3; k < dw - 1; k += dw / 3) { c.beginPath(); c.moveTo(dx + k, dy + 3); c.lineTo(dx + k, bottom); c.stroke(); }
      c.fillStyle = '#c9a24a'; c.fillRect(dx + dw - 4, dy + dh * 0.55, 2, 2); // handle
    };
    const window_ = (wx, wy, ww, wh) => {
      c.fillStyle = '#3a2c1c'; c.fillRect(wx, wy, ww, wh);
      c.fillStyle = 'rgba(255,220,140,0.35)'; c.fillRect(wx + 1, wy + 1, ww - 2, wh - 2);
      c.strokeStyle = '#6b4a2b'; c.lineWidth = 1; c.strokeRect(wx, wy, ww, wh);
    };
    const banner = (bx, by, len = 18) => {
      c.strokeStyle = '#2b2b2b'; c.lineWidth = 2;
      c.beginPath(); c.moveTo(bx, by); c.lineTo(bx, by - len); c.stroke();
      const wv = Math.sin(t * 4 + bx) * 2;
      c.fillStyle = col;
      c.beginPath(); c.moveTo(bx, by - len); c.lineTo(bx + 13, by - len + 3 + wv); c.lineTo(bx, by - len + 8); c.closePath(); c.fill();
      c.fillStyle = trim; c.fillRect(bx + 2, by - len + 3, 3, 2);
    };
    const crenel = (cx, cy, cw, color) => {
      c.fillStyle = color;
      for (let k = 0; k < cw; k += 6) c.fillRect(cx + k, cy - 4, 4, 4);
    };
    const stone = '#a9a39a', stoneD = '#8a847a', wood = '#c8a26b', woodD = '#8a6a3e';

    switch (b.type) {
      case 'farm': {
        // Ploughed soil in furrows.
        c.fillStyle = '#6b4f2c'; c.fillRect(x + 2, y + 2, w - 4, h - 4);
        for (let k = 4; k < h - 4; k += 6) {
          c.fillStyle = 'rgba(40,26,10,0.35)'; c.fillRect(x + 3, y + k + 3, w - 6, 2);
          c.fillStyle = 'rgba(170,130,80,0.25)'; c.fillRect(x + 3, y + k + 1, w - 6, 1);
        }
        const grow = (Math.sin(this.game.time / 20 + b.id) + 1) / 2;
        const crop = `hsl(${100 - grow * 55}, 55%, ${35 + grow * 12}%)`, cropL = `hsl(${100 - grow * 55}, 60%, ${48 + grow * 14}%)`;
        // Crop rows are harvested away as the farm's food runs down; a used-up farm is bare soil.
        const left = b.complete && b.food !== undefined ? Math.min(1, b.food / this.game.farmFood(b.owner)) : 1;
        for (let k = 6; k < h - 4; k += 6) {
          if (k > 6 + (h - 10) * left) continue;
          // A row of little plants, swaying a bit in the wind, with ears when ripe.
          const sway = Math.sin(t * 1.6 + k * 0.4 + b.id) * 0.8;
          c.fillStyle = 'rgba(30,20,5,0.3)'; c.fillRect(x + 5, y + k + 2, w - 10, 1.5);
          for (let s2 = x + 6; s2 < x + w - 6; s2 += 3) {
            const hgt = 3 + ((s2 * 7 + k * 3) % 3);
            c.fillStyle = crop; c.fillRect(s2 + sway * 0.5, y + k + 3 - hgt, 1.5, hgt);
            c.fillStyle = cropL; c.fillRect(s2 + sway, y + k + 2 - hgt, 1.5, grow > 0.5 ? 2 : 1);
          }
        }
        if (b.replant && b.owner === this.viewer) { c.font = '10px sans-serif'; c.fillText('🔁', x + w - 14, y + 13); }
        // A little wooden fence of posts and a rail.
        c.strokeStyle = '#9b7a4b'; c.lineWidth = 1.5; c.strokeRect(x + 2.5, y + 2.5, w - 5, h - 5);
        c.fillStyle = '#6e5230';
        for (let k = 2; k <= w - 4; k += 12) { c.fillRect(x + k, y + 1, 2.5, 4); c.fillRect(x + k, y + h - 5, 2.5, 4); }
        for (let k = 2; k <= h - 4; k += 12) { c.fillRect(x + 1, y + k, 2.5, 4); c.fillRect(x + w - 4, y + k, 2.5, 4); }
        c.fillStyle = col; c.fillRect(x + 2, y + 2, 5, 5);
        break;
      }
      case 'house':
        shadow();
        walls(x + 6, y + 14, w - 12, h - 18, '#d9c8a0');
        c.fillStyle = woodD; c.fillRect(x + 6, y + 14, 3, h - 18); c.fillRect(x + w - 9, y + 14, 3, h - 18);
        c.fillRect(x + 6, y + 30, w - 12, 2);
        roof(x + 4, y - 10, w - 8, 26, '#8b4a2b');
        window_(x + 12, y + 20, 8, 7); window_(x + w - 20, y + 20, 8, 7);
        door(x + w / 2, y + h - 4, 14, 26);
        c.fillStyle = col; c.fillRect(x + w / 2 - 6, y - 10, 12, 3);
        break;
      case 'bighouse':
        // Two storeys under a steep roof, with a chimney.
        shadow();
        walls(x + 3, y + 4, w - 6, h - 8, '#e3d3ad');
        c.fillStyle = woodD;
        c.fillRect(x + 3, y + 4, 3, h - 8); c.fillRect(x + w - 6, y + 4, 3, h - 8); c.fillRect(x + w / 2 - 1, y + 4, 3, h - 8);
        c.fillRect(x + 3, y + 22, w - 6, 2); c.fillRect(x + 3, y + 40, w - 6, 2);
        c.fillStyle = '#6b5a4a'; c.fillRect(x + w - 18, y - 26, 8, 18);
        roof(x, y - 20, w, 26, '#7a3f22');
        window_(x + 10, y + 10, 8, 7); window_(x + w - 18, y + 10, 8, 7);
        window_(x + 10, y + 28, 8, 7); window_(x + w - 18, y + 28, 8, 7);
        door(x + w / 2, y + h - 4, 14, 24);
        c.fillStyle = col; c.fillRect(x + w / 2 - 8, y - 20, 16, 3);
        break;
      case 'mill': {
        shadow();
        walls(x + 10, y + 10, w - 20, h - 14, '#d9c8a0');
        roof(x + 8, y - 4, w - 16, 16, '#8b4a2b');
        door(x + w / 2, y + h - 4, 14, 26);
        const cx = x + w / 2, cy = y + 6, a = t * 1.2;
        c.strokeStyle = '#5a3e22'; c.lineWidth = 3;
        for (let k = 0; k < 4; k++) {
          const aa = a + (k * Math.PI) / 2;
          c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.cos(aa) * 22, cy + Math.sin(aa) * 22); c.stroke();
          c.fillStyle = 'rgba(240,230,210,0.85)';
          c.save(); c.translate(cx, cy); c.rotate(aa); c.fillRect(8, -1, 14, 6); c.restore();
        }
        c.fillStyle = col; c.beginPath(); c.arc(cx, cy, 3, 0, Math.PI * 2); c.fill();
        break;
      }
      case 'lumbercamp':
        shadow();
        walls(x + 4, y + 16, w - 8, h - 20, wood);
        roof(x + 2, y + 4, w - 4, 14, woodD);
        c.fillStyle = '#7a5230';
        for (let k = 0; k < 3; k++) { c.beginPath(); c.ellipse(x + 14 + k * 9, y + h - 8, 5, 4, 0, 0, Math.PI * 2); c.fill(); }
        c.fillStyle = '#c49a68';
        for (let k = 0; k < 3; k++) { c.beginPath(); c.ellipse(x + 14 + k * 9, y + h - 8, 2.5, 2, 0, 0, Math.PI * 2); c.fill(); }
        banner(x + w - 6, y + 14);
        break;
      case 'miningcamp':
        shadow();
        walls(x + 4, y + 16, w - 8, h - 20, stoneD);
        roof(x + 2, y + 4, w - 4, 14, woodD);
        c.fillStyle = '#5c4026'; c.fillRect(x + 10, y + h - 16, 20, 10);
        c.fillStyle = '#ffd34d'; c.fillRect(x + 12, y + h - 19, 6, 4);
        c.fillStyle = '#9aa0a6'; c.fillRect(x + 20, y + h - 19, 7, 4);
        c.fillStyle = '#222'; c.beginPath(); c.arc(x + 13, y + h - 5, 3, 0, Math.PI * 2); c.arc(x + 27, y + h - 5, 3, 0, Math.PI * 2); c.fill();
        banner(x + w - 6, y + 14);
        break;
      case 'market': {
        shadow();
        // Three stalls with striped awnings around a little square.
        c.fillStyle = '#b9a47c'; c.fillRect(x + 4, y + 8, w - 8, h - 12);
        const stall = (sx, sy, sw, awn) => {
          walls(sx, sy + 10, sw, 18, wood);
          for (let k = 0; k < sw; k += 6) { c.fillStyle = (k / 6) % 2 ? '#f3ead2' : awn; c.fillRect(sx - 2 + k, sy, 6, 10); }
          c.fillStyle = '#7a5230'; c.fillRect(sx + 3, sy + 20, sw - 6, 4);
        };
        stall(x + 8, y + 6, 30, col);
        stall(x + w - 40, y + 6, 30, '#c0392b');
        stall(x + w / 2 - 16, y + h - 38, 32, '#d4a017');
        c.fillStyle = '#ffd34d'; c.beginPath(); c.arc(x + 20, y + 30, 2.5, 0, Math.PI * 2); c.fill();
        c.fillStyle = '#8a5a2b'; c.fillRect(x + w - 30, y + 28, 6, 4);
        c.fillStyle = '#6f7d8c'; c.fillRect(x + w - 22, y + 28, 6, 4);
        banner(x + w / 2, y + 22, 16);
        break;
      }
      case 'university': {
        // A pale stone hall of learning: a long roofed hall with tall windows, a clock tower with a
        // little dome in the middle and a lantern of light at the top.
        shadow();
        walls(x + 4, y + 30, w - 8, h - 34, '#d8cfbd');
        roof(x + 2, y + 14, w - 4, 20, '#5b4a7a');
        for (let k = 0; k < 4; k++) window_(x + 12 + k * ((w - 30) / 3) - 3, y + 40, 8, 14);
        // Clock tower.
        const tx = x + w / 2 - 12;
        walls(tx, y - 12, 24, 44, '#e6ddca');
        c.fillStyle = '#f5f0e2'; c.beginPath(); c.arc(tx + 12, y + 2, 7, 0, Math.PI * 2); c.fill();
        c.strokeStyle = '#3a2c1c'; c.lineWidth = 1.5;
        const hand = t * 0.3;
        c.beginPath(); c.moveTo(tx + 12, y + 2); c.lineTo(tx + 12 + Math.cos(hand) * 5, y + 2 + Math.sin(hand) * 5); c.stroke();
        c.beginPath(); c.moveTo(tx + 12, y + 2); c.lineTo(tx + 12, y - 2); c.stroke();
        c.fillStyle = '#5b4a7a'; c.beginPath(); c.arc(tx + 12, y - 12, 13, Math.PI, 0); c.fill();
        c.fillStyle = `rgba(255,220,120,${0.6 + Math.sin(t * 2 + b.id) * 0.25})`;
        c.beginPath(); c.arc(tx + 12, y - 27, 3, 0, Math.PI * 2); c.fill();
        door(x + w / 2, y + h - 4, 14, 28);
        c.fillStyle = col; c.fillRect(x + 8, y + 30, w - 16, 3);
        banner(x + 10, y + 16, 18);
        break;
      }
      case 'blacksmith': {
        // A stone forge under a dark roof, with a smoking chimney, the fire glowing in the open front
        // and an anvil in the yard.
        shadow();
        walls(x + 6, y + 26, w - 12, h - 30, stoneD);
        c.fillStyle = stone;
        for (let k = 0; k < 6; k++) c.fillRect(x + 10 + (k % 3) * 24, y + 34 + Math.floor(k / 3) * 16, 14, 3);
        c.fillStyle = '#6b6259'; c.fillRect(x + w - 30, y - 14, 14, 30);
        roof(x + 4, y + 6, w - 8, 24, '#4a3f38');
        for (let k = 0; k < 3; k++) {
          const r = ((t * 0.6 + k / 3) % 1);
          c.fillStyle = `rgba(90,90,90,${0.45 * (1 - r)})`;
          c.beginPath(); c.arc(x + w - 23 + Math.sin(t + k) * 3 + r * 6, y - 18 - r * 26, 4 + r * 6, 0, Math.PI * 2); c.fill();
        }
        // Open forge front with the fire.
        c.fillStyle = '#2a1d14'; c.fillRect(x + 14, y + h - 30, 30, 24);
        const glow = 0.75 + Math.sin(t * 6 + b.id) * 0.25;
        c.fillStyle = `rgba(255,${Math.round(120 + glow * 60)},40,${glow})`;
        c.beginPath(); c.ellipse(x + 29, y + h - 11, 11, 6, 0, 0, Math.PI * 2); c.fill();
        c.fillStyle = '#ffe08a'; c.beginPath(); c.ellipse(x + 29, y + h - 11, 5, 3, 0, 0, Math.PI * 2); c.fill();
        // Anvil on a stump.
        c.fillStyle = '#6b4a2b'; c.fillRect(x + w - 30, y + h - 14, 10, 10);
        c.fillStyle = '#3a3d42';
        c.beginPath(); c.moveTo(x + w - 36, y + h - 20); c.lineTo(x + w - 14, y + h - 20); c.lineTo(x + w - 18, y + h - 14);
        c.lineTo(x + w - 32, y + h - 14); c.closePath(); c.fill();
        c.fillStyle = col; c.fillRect(x + 10, y + 26, w - 20, 4);
        banner(x + 12, y + 8, 18);
        break;
      }
      case 'barracks':
      case 'archeryrange':
      case 'siegeworkshop':
      case 'stable': {
        shadow();
        const wallC = b.type === 'stable' || b.type === 'siegeworkshop' ? wood : '#cbbd9c';
        walls(x + 6, y + 30, w - 12, h - 34, wallC);
        c.fillStyle = woodD;
        for (let k = x + 6; k < x + w - 6; k += 16) c.fillRect(k, y + 30, 3, h - 34);
        roof(x + 4, y + 8, w - 8, 24, b.type === 'stable' ? '#7a5a33' : '#6d3b2a');
        c.fillStyle = col; c.fillRect(x + 10, y + 30, w - 20, 4);
        // Stable doors are tall enough for a rider; the others for a soldier on foot.
        if (b.type === 'stable') door(x + w / 2, y + h - 4, 24, 36);
        else door(x + w / 2, y + h - 4, 20, 30);
        if (b.type === 'barracks') {
          c.strokeStyle = '#ccc'; c.lineWidth = 2;
          c.beginPath(); c.moveTo(x + 14, y + h - 6); c.lineTo(x + 20, y + h - 24); c.moveTo(x + 22, y + h - 6); c.lineTo(x + 16, y + h - 24); c.stroke();
        } else if (b.type === 'archeryrange') {
          for (const [cx, cy] of [[x + 16, y + h - 14], [x + w - 16, y + h - 14]]) {
            c.fillStyle = '#f5f0e0'; c.beginPath(); c.arc(cx, cy, 7, 0, Math.PI * 2); c.fill();
            c.fillStyle = '#c0392b'; c.beginPath(); c.arc(cx, cy, 4.5, 0, Math.PI * 2); c.fill();
            c.fillStyle = '#f5f0e0'; c.beginPath(); c.arc(cx, cy, 2, 0, Math.PI * 2); c.fill();
          }
        } else if (b.type === 'siegeworkshop') {
          // Spare wheels and a half-built throwing arm in the yard.
          for (const wx of [x + 16, x + w - 16]) {
            c.fillStyle = '#3f2a17'; c.beginPath(); c.arc(wx, y + h - 11, 7, 0, Math.PI * 2); c.fill();
            c.fillStyle = wood; c.beginPath(); c.arc(wx, y + h - 11, 2.5, 0, Math.PI * 2); c.fill();
          }
          c.strokeStyle = woodD; c.lineWidth = 3;
          c.beginPath(); c.moveTo(x + w / 2 - 20, y + h - 4); c.lineTo(x + w / 2 + 20, y + h - 30); c.stroke();
        } else {
          c.fillStyle = '#e1c25a';
          c.fillRect(x + 8, y + h - 14, 14, 9); c.fillRect(x + w - 22, y + h - 14, 14, 9);
          c.strokeStyle = '#b8962e'; c.lineWidth = 1;
          c.strokeRect(x + 8, y + h - 14, 14, 9); c.strokeRect(x + w - 22, y + h - 14, 14, 9);
        }
        banner(x + w - 10, y + 12, 20);
        break;
      }
      case 'tower': {
        c.fillStyle = 'rgba(0,0,0,0.28)'; c.beginPath(); c.ellipse(x + w / 2 + 6, y + h - 6, w / 2, 8, 0, 0, Math.PI * 2); c.fill();
        const tx = x + 14, tw = w - 28;
        walls(tx, y - 14, tw, h + 8, stone);
        c.fillStyle = stoneD;
        for (let k = 0; k < 6; k++) c.fillRect(tx + (k % 2) * 10 + 4, y - 8 + k * 12, 10, 3);
        crenel(tx - 3, y - 14, tw + 6, stone);
        c.fillStyle = '#222'; c.fillRect(x + w / 2 - 2, y + 4, 4, 9);
        door(x + w / 2, y + h - 6, 14, 26);
        c.fillStyle = col;
        c.beginPath(); c.moveTo(tx - 3, y - 18); c.lineTo(x + w / 2, y - 38); c.lineTo(tx + tw + 3, y - 18); c.closePath(); c.fill();
        banner(x + w / 2, y - 36, 12);
        break;
      }
      case 'towncenter': {
        shadow();
        walls(x + 8, y + 40, w - 16, h - 46, stone);
        c.fillStyle = stoneD;
        for (let k = 0; k < 8; k++) c.fillRect(x + 12 + (k % 4) * 26, y + 48 + Math.floor(k / 4) * 22, 16, 3);
        roof(x + 4, y + 18, w - 8, 26, shade(col, -0.15));
        // Central keep
        walls(x + w / 2 - 20, y + 6, 40, 40, '#bdb6ab');
        c.fillStyle = col;
        c.beginPath(); c.moveTo(x + w / 2 - 24, y + 8); c.lineTo(x + w / 2, y - 20); c.lineTo(x + w / 2 + 24, y + 8); c.closePath(); c.fill();
        c.fillStyle = 'rgba(0,0,0,0.18)';
        c.beginPath(); c.moveTo(x + w / 2, y - 20); c.lineTo(x + w / 2 + 24, y + 8); c.lineTo(x + w / 2, y + 8); c.closePath(); c.fill();
        c.fillStyle = '#2a1e12'; c.fillRect(x + w / 2 - 4, y + 20, 8, 10);
        door(x + w / 2, y + h - 6, 28, 38);
        c.fillStyle = trim; c.fillRect(x + w / 2 - 14, y + 40, 28, 3);
        banner(x + w / 2, y - 18, 14);
        banner(x + 12, y + 40); banner(x + w - 12, y + 40);
        break;
      }
      case 'castle': {
        shadow();
        walls(x + 4, y + 22, w - 8, h - 26, stone);
        crenel(x + 4, y + 22, w - 8, stone);
        c.fillStyle = stoneD;
        for (let k = 0; k < 12; k++) c.fillRect(x + 12 + (k % 4) * 26, y + 34 + Math.floor(k / 4) * 22, 14, 3);
        // Keep
        walls(x + w / 2 - 26, y - 6, 52, 52, '#b9b2a6');
        crenel(x + w / 2 - 26, y - 6, 52, '#b9b2a6');
        c.fillStyle = '#222'; c.fillRect(x + w / 2 - 3, y + 8, 6, 12);
        // Corner towers
        for (const [cx, cy] of [[x + 2, y + 10], [x + w - 22, y + 10], [x + 2, y + h - 30], [x + w - 22, y + h - 30]]) {
          walls(cx, cy, 20, 30, '#b0a99e');
          c.fillStyle = col;
          c.beginPath(); c.moveTo(cx - 2, cy); c.lineTo(cx + 10, cy - 16); c.lineTo(cx + 22, cy); c.closePath(); c.fill();
        }
        // Gatehouse with a portcullis, high enough for mounted knights.
        c.fillStyle = 'rgba(0,0,0,0.25)'; c.beginPath(); c.moveTo(x + w / 2 - 18, y + h - 4); c.lineTo(x + w / 2 - 18, y + h - 28); c.arc(x + w / 2, y + h - 28, 18, Math.PI, 0); c.lineTo(x + w / 2 + 18, y + h - 4); c.fill();
        c.fillStyle = '#3a2614'; c.beginPath(); c.moveTo(x + w / 2 - 16, y + h - 4); c.lineTo(x + w / 2 - 16, y + h - 28); c.arc(x + w / 2, y + h - 28, 16, Math.PI, 0); c.lineTo(x + w / 2 + 16, y + h - 4); c.fill();
        c.strokeStyle = '#777'; c.lineWidth = 1;
        for (let k = -12; k <= 12; k += 4) { const top = y + h - 28 - Math.sqrt(Math.max(0, 256 - k * k)) + 2; c.beginPath(); c.moveTo(x + w / 2 + k, top); c.lineTo(x + w / 2 + k, y + h - 4); c.stroke(); }
        for (let k = y + h - 36; k < y + h - 4; k += 8) { c.beginPath(); c.moveTo(x + w / 2 - 15, k); c.lineTo(x + w / 2 + 15, k); c.stroke(); }
        // Hanging banners in empire colors
        for (const bx of [x + w / 2 - 22, x + w / 2 + 14]) {
          c.fillStyle = col; c.fillRect(bx, y + 6, 8, 22);
          c.fillStyle = trim; c.fillRect(bx + 2, y + 12, 4, 4);
        }
        banner(x + w / 2, y - 10, 20);
        break;
      }
    }
  }

  // ---------- units ----------
  drawUnit(c, u) {
    const p = this.game.players[u.owner];
    const col = p.color, trim = p.trim;
    if (u.def.siege) { this.drawCatapult(c, u, col, trim); return; }
    const cav = u.def.tags.includes('cavalry') || u.def.horse;
    // A sergeant looks like his soldiers, with a banner on his back.
    const look = u.def.sergeant || u.type;
    const bob = u.moving ? Math.sin(u.anim * 14) * 1.5 : 0;
    const swing = u.attackAnim > 0 ? Math.sin((u.attackAnim / 0.25) * Math.PI) : (u.working ? Math.abs(Math.sin(u.anim * 6)) : 0);
    c.save();
    c.translate(Math.round(u.x), Math.round(u.y));
    c.fillStyle = 'rgba(0,0,0,0.3)';
    c.beginPath(); c.ellipse(0, 7, cav ? 13 : 7, cav ? 4 : 3, 0, 0, Math.PI * 2); c.fill();
    const leader = u.type === 'leader';
    if (leader) {
      // A golden ring marks the leader everyone must protect (or hunt).
      c.strokeStyle = 'rgba(242,201,76,0.8)'; c.lineWidth = 1.5;
      c.beginPath(); c.ellipse(0, 7, 16, 6, 0, 0, Math.PI * 2); c.stroke();
    }
    c.scale(u.facing, 1);

    if (cav) {
      // Horse
      const leg = u.moving ? Math.sin(u.anim * 16) * 4 : 0;
      // The breed shows: light horses are slim and bare, heavy ones bulky and barded in steel.
      const ride = u.def.horse ? u.type : u.mount;
      const breed = ride === 'lighthorse' ? 'light' : ride === 'heavyhorse' ? 'heavy' : 'medium';
      const horse = look === 'paladin' ? '#ece6da' : leader ? '#2b2420' : breed === 'light' ? '#a8754a' : breed === 'heavy' ? '#4a3020' : '#6b4226';
      const bulk = breed === 'light' ? 0.85 : breed === 'heavy' ? 1.15 : 1;
      c.strokeStyle = shade(horse === '#ece6da' ? '#a8a090' : horse, -0.1);
      c.lineWidth = 2.5 * bulk;
      c.beginPath();
      c.moveTo(-7, 0); c.lineTo(-7 + leg, 7); c.moveTo(-3, 0); c.lineTo(-3 - leg, 7);
      c.moveTo(5, 0); c.lineTo(5 + leg, 7); c.moveTo(8, 0); c.lineTo(8 - leg, 7);
      c.stroke();
      c.fillStyle = horse;
      c.beginPath(); c.ellipse(0, -3 + bob * 0.5, 11 * bulk, 5.5 * bulk, 0, 0, Math.PI * 2); c.fill();
      c.beginPath(); c.moveTo(7, -6); c.lineTo(14, -13); c.lineTo(17, -11); c.lineTo(11, -3); c.closePath(); c.fill();
      c.fillStyle = '#2a1a10'; c.fillRect(-12, -6, 2, 7);
      if (breed === 'light' || u.def.horse) {
        // Just a saddle blanket (riderless horses wear their owner's color here too).
        c.fillStyle = col; c.fillRect(-5, -7, 9, 5);
      } else {
        // Caparison in player colors
        c.fillStyle = col;
        c.beginPath(); c.moveTo(-9, -6); c.lineTo(7, -6); c.lineTo(8, 1); c.lineTo(-10, 1); c.closePath(); c.fill();
        c.fillStyle = trim; c.fillRect(-9, 0, 17, 1.5);
      }
      if (breed === 'heavy') {
        // Steel barding on the head, neck and chest.
        c.fillStyle = '#b8bec4';
        c.beginPath(); c.moveTo(8, -6); c.lineTo(14, -13); c.lineTo(17, -11); c.lineTo(12, -4); c.closePath(); c.fill();
        c.fillRect(7, -6, 5, 6);
        c.fillStyle = 'rgba(255,255,255,0.35)'; c.fillRect(-9, -6, 16, 1.5);
      }
      if (u.def.horse) { c.restore(); return; } // no rider
      c.translate(0, -10 + bob * 0.5);
    } else {
      // Legs
      const leg = u.moving ? Math.sin(u.anim * 14) * 3 : 0;
      c.strokeStyle = '#3a2c20'; c.lineWidth = 2;
      c.beginPath(); c.moveTo(-2, 1); c.lineTo(-2 + leg, 7); c.moveTo(2, 1); c.lineTo(2 - leg, 7); c.stroke();
      c.translate(0, bob);
    }

    if (u.def.sergeant) {
      // A banner pole over the shoulder, in the owner's colours.
      const wave = Math.sin(u.anim * 5) * 1.5;
      c.strokeStyle = '#5b3a1e'; c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(-6, 2); c.lineTo(-6, -30); c.stroke();
      c.fillStyle = col;
      c.beginPath(); c.moveTo(-6, -30); c.lineTo(5, -28 + wave); c.lineTo(5, -21 + wave); c.lineTo(-6, -22); c.closePath(); c.fill();
      c.fillStyle = trim; c.fillRect(-4, -27, 2, 3);
    }
    // Body / tabard
    const peasant = look === 'peasant';
    if (leader) {
      // Royal cape
      c.fillStyle = col;
      c.beginPath(); c.moveTo(-3, -12); c.lineTo(3, -12); c.lineTo(-2, 2); c.lineTo(-9, 1); c.closePath(); c.fill();
    }
    if (peasant && u.female) {
      // Long dress over the legs
      c.fillStyle = '#8a6a8f';
      c.beginPath(); c.moveTo(-4, -11); c.lineTo(4, -11); c.lineTo(6, 5); c.lineTo(-6, 5); c.closePath(); c.fill();
      c.fillStyle = col; c.fillRect(-4.5, -5, 9, 2);
    } else {
      c.fillStyle = peasant ? '#9c7b52' : leader ? '#c9ccd1' : (u.def.armor >= 2 ? '#9aa1a8' : '#7a6a55');
      c.beginPath(); c.roundRect(-5, -11, 10, 12, 3); c.fill();
      c.fillStyle = col;
      if (peasant) c.fillRect(-5, -4, 10, 2.5);
      else { c.beginPath(); c.roundRect(-3.5, -10, 7, 11, 2); c.fill(); c.fillStyle = trim; c.fillRect(-1, -8, 2, 6); }
    }

    // Head
    c.fillStyle = SKIN;
    c.beginPath(); c.arc(0, -14, 3.6, 0, Math.PI * 2); c.fill();
    if (leader) {
      c.fillStyle = '#f2c94c';
      c.beginPath();
      c.moveTo(-4, -16); c.lineTo(-4, -21); c.lineTo(-2, -18.5); c.lineTo(0, -22); c.lineTo(2, -18.5); c.lineTo(4, -21); c.lineTo(4, -16);
      c.closePath(); c.fill();
      c.fillStyle = '#c0392b'; c.fillRect(-0.8, -18.5, 1.6, 1.6);
    } else if (peasant && u.female) {
      // Braided hair under a kerchief
      c.fillStyle = '#6b3e1f';
      c.fillRect(-5, -15, 2.2, 8);
      c.fillStyle = '#efe4c8';
      c.beginPath(); c.arc(0, -15.5, 4, Math.PI, 0); c.lineTo(4, -14); c.lineTo(-4, -14); c.fill();
    } else if (peasant) {
      c.fillStyle = '#d8c070';
      c.beginPath(); c.ellipse(0, -16.5, 6, 1.8, 0, 0, Math.PI * 2); c.fill();
      c.fillRect(-3, -19, 6, 3);
    } else if (look === 'militia') {
      // Padded leather cap
      c.fillStyle = '#6b4a2b';
      c.beginPath(); c.arc(0, -15, 4.1, Math.PI, 0); c.fill();
      c.fillRect(-4.1, -15.5, 8.2, 1.5);
    } else if (look === 'archer' || look === 'longbowman') {
      c.fillStyle = look === 'longbowman' ? '#2e5d34' : '#5b6b3a';
      c.beginPath(); c.arc(0, -15, 4.2, Math.PI, 0); c.lineTo(4, -12); c.lineTo(-4, -12); c.fill();
    } else {
      c.fillStyle = look === 'paladin' ? '#e6c25a' : '#8e969e';
      c.beginPath(); c.arc(0, -15, 4.2, Math.PI, 0); c.fill();
      c.fillRect(-4.2, -15, 8.4, 2);
      if (look === 'knight' || look === 'paladin') {
        c.fillStyle = look === 'paladin' ? '#fff' : col;
        c.fillRect(-0.8, -22, 1.6, 4);
      }
    }

    // Weapon / tool
    c.save();
    c.translate(4, -8);
    c.lineCap = 'round';
    switch (look === 'knight' && u.mount ? 'knight-lance' : look) {
      case 'peasant': {
        c.rotate(-0.6 + swing * 1.2);
        const carry = u.carry.res, building = u.order && u.order.type === 'build';
        c.strokeStyle = '#6b4a2b'; c.lineWidth = 1.6;
        c.beginPath(); c.moveTo(0, 2); c.lineTo(0, -9); c.stroke();
        if (building) { c.fillStyle = '#777'; c.fillRect(-3, -11, 6, 3); }
        else if (u.order && u.order.type === 'gather' && u.order.target && u.order.target.res && u.order.target.res !== 'food') {
          c.strokeStyle = '#999'; c.lineWidth = 2;
          c.beginPath();
          if (u.order.target.res === 'wood') { c.moveTo(0, -9); c.lineTo(3.5, -7); }
          else { c.moveTo(-4, -8); c.quadraticCurveTo(0, -11, 4, -8); }
          c.stroke();
        }
        c.restore();
        if (u.carry.amount > 0) {
          const cc = { food: '#d84a3a', wood: '#8a5a2b', stone: '#a0a4a8', gold: '#f1c40f', iron: '#6f7d8c' }[carry];
          c.fillStyle = cc;
          c.beginPath(); c.arc(-5, -8, 3 + Math.min(1, u.carry.amount / this.game.carryCap(u.owner)) * 1.5, 0, Math.PI * 2); c.fill();
        }
        break;
      }
      case 'spearman':
        c.rotate(-0.15 + swing * 0.9);
        c.strokeStyle = '#7a5530'; c.lineWidth = 1.6;
        c.beginPath(); c.moveTo(-2, 8); c.lineTo(4, -18); c.stroke();
        c.fillStyle = '#ccc'; c.beginPath(); c.moveTo(4, -18); c.lineTo(3, -23); c.lineTo(6, -18); c.fill();
        c.restore();
        c.fillStyle = shade(col, -0.2); c.beginPath(); c.arc(-5, -6, 4, 0, Math.PI * 2); c.fill();
        break;
      case 'militia':
        // A woodsman's axe
        c.rotate(-0.7 + swing * 1.6);
        c.strokeStyle = '#7a5530'; c.lineWidth = 1.8;
        c.beginPath(); c.moveTo(0, 2); c.lineTo(0, -12); c.stroke();
        c.fillStyle = '#a9adb2';
        c.beginPath(); c.moveTo(0, -12); c.lineTo(4.5, -13.5); c.lineTo(4.5, -8); c.lineTo(0, -9); c.closePath(); c.fill();
        c.restore();
        break;
      case 'swordsman':
      case 'knight':
      case 'paladin':
      case 'leader':
        c.rotate(-0.8 + swing * 1.8);
        c.strokeStyle = '#ddd'; c.lineWidth = 2;
        c.beginPath(); c.moveTo(0, 0); c.lineTo(0, -13); c.stroke();
        c.strokeStyle = look === 'swordsman' ? '#6b4a2b' : look === 'knight' ? '#9aa1a8' : '#e6c25a';
        c.beginPath(); c.moveTo(-3, -1); c.lineTo(3, -1); c.stroke();
        c.restore();
        c.fillStyle = col;
        c.beginPath(); c.moveTo(-9, -11); c.lineTo(-2, -11); c.lineTo(-2, -4); c.lineTo(-5.5, 0); c.lineTo(-9, -4); c.closePath(); c.fill();
        c.fillStyle = trim; c.fillRect(-6.5, -10, 2, 7);
        break;
      case 'archer':
      case 'longbowman': {
        const big = look === 'longbowman' ? 1.4 : 1;
        c.translate(1, 0);
        c.strokeStyle = '#6b4a2b'; c.lineWidth = 1.6;
        c.beginPath(); c.arc(0, -2, 8 * big, -1.2, 1.2); c.stroke();
        c.strokeStyle = 'rgba(240,240,240,0.8)'; c.lineWidth = 0.7;
        const pull = swing * 4;
        c.beginPath(); c.moveTo(Math.cos(-1.2) * 8 * big, -2 + Math.sin(-1.2) * 8 * big); c.lineTo(-pull, -2); c.lineTo(Math.cos(1.2) * 8 * big, -2 + Math.sin(1.2) * 8 * big); c.stroke();
        c.restore();
        c.fillStyle = '#5b3a1e'; c.fillRect(-6, -12, 3, 9);
        break;
      }
      case 'knight-lance':
        c.rotate(0.15 - swing * 0.4);
        c.strokeStyle = '#7a5530'; c.lineWidth = 2;
        c.beginPath(); c.moveTo(-6, 2); c.lineTo(18, -4); c.stroke();
        c.fillStyle = trim; c.beginPath(); c.moveTo(-2, 0); c.lineTo(2, -3); c.lineTo(3, 1); c.fill();
        c.restore();
        c.fillStyle = col; c.beginPath(); c.arc(-5, -6, 4, 0, Math.PI * 2); c.fill();
        break;
      default:
        c.restore();
    }
    c.restore();
  }

  // A wooden catapult on four wheels. The arm swings up when it throws; a red flag shows
  // when it has no full crew and cannot move or shoot.
  drawCatapult(c, u, col, trim) {
    c.save();
    c.translate(Math.round(u.x), Math.round(u.y));
    // Drawn at CATAPULT_SCALE: a siege engine stands well above a man or a horse.
    c.scale(CATAPULT_SCALE, CATAPULT_SCALE);
    c.fillStyle = 'rgba(0,0,0,0.3)';
    c.beginPath(); c.ellipse(0, 7, 16, 5, 0, 0, Math.PI * 2); c.fill();
    c.scale(u.facing, 1);
    const wood = '#8a6238', woodD = '#5e4024';
    // Frame
    c.fillStyle = wood; c.fillRect(-14, -3, 28, 5);
    c.fillStyle = woodD; c.fillRect(-14, 1, 28, 2);
    c.fillStyle = col; c.fillRect(-12, -2, 6, 3);
    c.fillStyle = trim; c.fillRect(-11, -1.5, 4, 1);
    // Wheels
    const spin = u.moving ? u.anim * 6 : 0;
    for (const wx of [-10, 9]) {
      c.fillStyle = '#3f2a17'; c.beginPath(); c.arc(wx, 4, 4.5, 0, Math.PI * 2); c.fill();
      c.strokeStyle = '#a07a4a'; c.lineWidth = 1;
      c.beginPath(); c.moveTo(wx + Math.cos(spin) * 4, 4 + Math.sin(spin) * 4); c.lineTo(wx - Math.cos(spin) * 4, 4 - Math.sin(spin) * 4); c.stroke();
    }
    // How far it is packed up: 1 in Move mode, 0 set up in Attack mode, in between while switching.
    const sw = u.switching, pk = sw ? (sw.to === 'attack' ? sw.t / SIEGE_PACK_TIME : 1 - sw.t / SIEGE_PACK_TIME) : u.mode === 'attack' ? 0 : 1;
    if (pk < 0.5) {
      // Set up: braces staked into the ground.
      c.strokeStyle = woodD; c.lineWidth = 2;
      c.beginPath(); c.moveTo(-14, 0); c.lineTo(-19, 8); c.moveTo(14, 0); c.lineTo(19, 8); c.stroke();
    }
    // Uprights and crossbar
    c.fillStyle = woodD;
    c.fillRect(-1, -14 + pk * 6, 3, 12 - pk * 6); c.fillRect(-4, -15 + pk * 6, 9, 3);
    // Throwing arm: cocked back when set up, flung forward right after a throw, lying flat when packed.
    const ang = u.attackAnim > 0 ? -0.6 : -2.5 + (-Math.PI + 2.5) * pk;
    c.save();
    c.translate(0, -2);
    c.rotate(ang);
    c.strokeStyle = wood; c.lineWidth = 3;
    c.beginPath(); c.moveTo(-4, 0); c.lineTo(18, 0); c.stroke();
    // Bucket, loaded with a stone when ready.
    c.fillStyle = woodD; c.beginPath(); c.arc(18, 0, 3.5, 0, Math.PI * 2); c.fill();
    if (u.attackAnim <= 0 && pk < 0.5) { c.fillStyle = '#7a756c'; c.beginPath(); c.arc(18, -1, 2.4, 0, Math.PI * 2); c.fill(); }
    c.restore();
    // Counterweight rope
    c.strokeStyle = '#c9b48a'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(-9, -1); c.lineTo(-3, -6); c.stroke();
    if (u.owner === this.viewer) {
      // What it still lacks: crew, a horse to move, or time to finish switching modes.
      const tags = [];
      if (!u.manned) tags.push(`👷 ${u.crew ? u.crew.length : 0}/${u.def.crew}`);
      if (!u.pulled && u.mode === 'move' && !sw) tags.push('🐎 0/1');
      if (sw) tags.push(`⏳ ${Math.ceil(sw.t)}s`);
      if (tags.length) {
        c.scale(u.facing / CATAPULT_SCALE, 1 / CATAPULT_SCALE);
        c.fillStyle = sw && u.manned ? '#ffe680' : '#e74c3c';
        c.font = 'bold 10px sans-serif'; c.textAlign = 'center';
        c.fillText(tags.join('  '), 0, -62);
      }
    }
    c.restore();
  }

  // ---------- minimap ----------
  setMiniPixel(tx, ty) {
    const g = this.game, i = ty * this.W + tx, d = this.miniBase.data;
    const n = g.map.nodeAt[i];
    let rgb;
    if (n) rgb = { tree: [28, 70, 30], berries: [170, 60, 70], deer: [160, 110, 60], fish: [120, 180, 220], stone: [170, 170, 170],
      gold: [235, 200, 60], iron: [150, 80, 60] }[n.kind];
    else if (g.map.terrain[i] === T_WATER) rgb = [40, 90, 140];
    else if (g.map.terrain[i] === T_DIRT) rgb = [110, 96, 64];
    else if (g.map.terrain[i] === T_MOUNTAIN) rgb = [125, 115, 104];
    else if (g.map.terrain[i] === T_ROAD) rgb = [180, 152, 100];
    else if (g.map.terrain[i] === T_BRIDGE) rgb = [120, 85, 50];
    else rgb = [70, 110, 50];
    d.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
  }

  drawMinimap(mc, size, player) {
    const g = this.game;
    if (!this.miniBase) {
      this.miniBase = mc.createImageData(this.W, this.H);
      for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) this.setMiniPixel(x, y);
      this.miniCanvas = document.createElement('canvas');
      this.miniCanvas.width = this.W; this.miniCanvas.height = this.H;
    }
    const m = this.miniCanvas.getContext('2d');
    m.putImageData(this.miniBase, 0, 0);
    for (const e of g.entities) {
      if (e.inside) continue; // a sheltering leader shows as the building
      if (e.owner !== player && !(e.entity === 'building' ? g.explored[Math.floor(e.y / TILE) * this.W + Math.floor(e.x / TILE)] : g.isVisible(e))) continue;
      m.fillStyle = g.players[e.owner].color;
      const big = this.W > 160 ? 2 : 0; // keep things visible on a big map
      if (e.entity === 'building') m.fillRect(e.tx - big, e.ty - big, e.size + big * 2, e.size + big * 2);
      else m.fillRect(Math.floor(e.x / TILE) - big / 2, Math.floor(e.y / TILE) - big / 2, 1 + big, 1 + big);
    }
    // Fog
    const fd = m.getImageData(0, 0, this.W, this.H), d = fd.data;
    for (let i = 0; i < this.W * this.H; i++) {
      if (g.visible[i]) continue;
      const k = g.explored[i] ? 0.55 : g.map.realm && g.fog !== 'dark' ? 0.3 : 0;
      d[i * 4] *= k; d[i * 4 + 1] *= k; d[i * 4 + 2] *= k;
    }
    m.putImageData(fd, 0, 0);
    mc.imageSmoothingEnabled = false;
    mc.clearRect(0, 0, size, size);
    mc.drawImage(this.miniCanvas, 0, 0, size, size);
    const s = size / (this.W * TILE);
    mc.strokeStyle = '#fff';
    mc.lineWidth = 1;
    mc.strokeRect(this.cam.x * s + 0.5, this.cam.y * s + 0.5, this.viewW * s, this.viewH * s);
    const now = performance.now();
    this.pings = this.pings.filter((pg) => now - pg.t < 3000);
    for (const pg of this.pings) {
      const k = ((now - pg.t) % 1000) / 1000;
      mc.strokeStyle = `rgba(255,60,60,${1 - k})`;
      mc.lineWidth = 2;
      mc.beginPath(); mc.arc(pg.x * s, pg.y * s, 3 + k * 10, 0, Math.PI * 2); mc.stroke();
    }
  }
}
