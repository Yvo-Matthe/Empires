'use strict';
// Painted ground. Instead of one flat colour per tile, every pixel blends the tiles around it
// with a little noise, so grass, dirt, roads, rock and water flow into each other with soft,
// natural edges: winding shores with foam and wet sand, deeper water away from land, big
// patches of lusher and drier grass, and on a Realm the hills lit from the top left.
// Used by the Renderer to paint its cached terrain chunks.

const G_SHALLOW = [74, 146, 160], G_DEEP = [26, 64, 112], G_FOAM = [214, 228, 222];
const G_SAND = [198, 180, 124], G_GRASS_A = [66, 116, 44], G_GRASS_B = [98, 146, 58], G_GRASS_DRY = [134, 144, 66];
const G_DIRT = [126, 100, 66], G_ROAD = [170, 142, 98], G_ROCK = [112, 106, 98];

function gSmooth(t) { return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t); }
function gStep(a, b, x) { return gSmooth((x - a) / (b - a)); }

class Ground {
  constructor(map, seed) {
    const W = map.w, H = map.h, N = W * H;
    this.map = map; this.W = W; this.H = H;
    this.seed = (seed * 2654435761) >>> 0;
    this.wat = new Float32Array(N); this.rock = new Float32Array(N);
    this.dirt = new Float32Array(N); this.road = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const t = map.terrain[i];
      if (t === T_WATER || t === T_BRIDGE) this.wat[i] = 1;
      else if (t === T_MOUNTAIN) this.rock[i] = 1;
      else if (t === T_DIRT) this.dirt[i] = 1;
      else if (t === T_ROAD) this.road[i] = 1;
    }
    // How far each water tile is from land (0 at the shore, 1 four tiles out): deeper colour.
    this.depth = new Float32Array(N);
    const dist = new Int16Array(N).fill(-1), queue = [];
    for (let i = 0; i < N; i++) if (!this.wat[i]) { dist[i] = 0; queue.push(i); }
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q], x = i % W, y = (i / W) | 0, d = dist[i];
      if (d >= 5) continue;
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1]) {
        if (j >= 0 && dist[j] < 0) { dist[j] = d + 1; queue.push(j); }
      }
    }
    for (let i = 0; i < N; i++) this.depth[i] = this.wat[i] ? (dist[i] < 0 ? 1 : Math.min(1, (dist[i] - 1) / 4)) : 0;
    // Light from the top left on hills (only a Realm has heights).
    this.light = null;
    if (map.height) {
      this.light = new Float32Array(N);
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
        const i = y * W + x;
        this.light[i] = clamp((map.height[i - W - 1] - map.height[i + W + 1]) * 9, -0.35, 0.35);
      }
    }
  }

  hash(x, y) {
    let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + this.seed) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  // Smooth value noise, one random value per lattice point.
  noise(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y), fx = gSmooth(x - ix), fy = gSmooth(y - iy);
    const a = this.hash(ix, iy), b = this.hash(ix + 1, iy), c = this.hash(ix, iy + 1), d = this.hash(ix + 1, iy + 1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  }

  // Paint tiles x0..x1, y0..y1 into c (which draws in world pixels) at `scale` canvas pixels per world pixel.
  paint(c, x0, y0, x1, y1, scale) {
    const W = this.W, H = this.H;
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(W - 1, x1); y1 = Math.min(H - 1, y1);
    if (x1 < x0 || y1 < y0) return;
    scale = Math.min(scale, 0.5); // the blend is soft anyway: paint at half size and let smoothing fill in
    const pw = Math.round((x1 - x0 + 1) * TILE * scale), ph = Math.round((y1 - y0 + 1) * TILE * scale);
    const can = document.createElement('canvas');
    can.width = pw; can.height = ph;
    const cc = can.getContext('2d'), img = cc.createImageData(pw, ph), d = img.data;
    const { wat, rock, dirt, road, depth, light } = this;
    const step = 1 / scale, ox = x0 * TILE, oy = y0 * TILE;
    let i00 = 0, i10 = 0, i01 = 0, i11 = 0, w00 = 0, w10 = 0, w01 = 0, w11 = 0;
    const bil = (f) => f[i00] * w00 + f[i10] * w10 + f[i01] * w01 + f[i11] * w11;
    for (let py = 0; py < ph; py++) {
      const wy = oy + (py + 0.5) * step;
      const v = wy / TILE - 0.5, iy0 = Math.floor(v), fy = gSmooth(v - iy0);
      const ra = clamp(iy0, 0, H - 1) * W, rb = clamp(iy0 + 1, 0, H - 1) * W;
      for (let px = 0; px < pw; px++) {
        const wx = ox + (px + 0.5) * step;
        const u = wx / TILE - 0.5, ix0 = Math.floor(u), fx = gSmooth(u - ix0);
        const ca = clamp(ix0, 0, W - 1), cb = clamp(ix0 + 1, 0, W - 1);
        i00 = ra + ca; i10 = ra + cb; i01 = rb + ca; i11 = rb + cb;
        w00 = (1 - fx) * (1 - fy); w10 = fx * (1 - fy); w01 = (1 - fx) * fy; w11 = fx * fy;
        const n1 = this.noise(wx / 13, wy / 13) * 0.6 + this.noise(wx / 5, wy / 5) * 0.4; // ragged edges
        const grain = this.hash(wx | 0, wy | 0);
        let r, g, b;
        const w = bil(wat) + (n1 - 0.5) * 0.45;
        if (w > 0.5) {
          const k = Math.min(1, bil(depth) + (n1 - 0.5) * 0.2);
          r = G_SHALLOW[0] + (G_DEEP[0] - G_SHALLOW[0]) * k;
          g = G_SHALLOW[1] + (G_DEEP[1] - G_SHALLOW[1]) * k;
          b = G_SHALLOW[2] + (G_DEEP[2] - G_SHALLOW[2]) * k;
          const ripple = (this.noise(wx / 22, wy / 7) - 0.5) * 16;
          r += ripple; g += ripple; b += ripple;
          if (w < 0.6) { // foam along the shore
            const f = (1 - (w - 0.5) / 0.1) * 0.75;
            r += (G_FOAM[0] - r) * f; g += (G_FOAM[1] - g) * f; b += (G_FOAM[2] - b) * f;
          }
        } else {
          // Grass in big lusher and drier patches.
          const p1 = this.noise(wx / 150, wy / 150), p2 = gStep(0.62, 0.9, this.noise(wx / 90 + 71, wy / 90 + 13));
          r = G_GRASS_A[0] + (G_GRASS_B[0] - G_GRASS_A[0]) * p1; g = G_GRASS_A[1] + (G_GRASS_B[1] - G_GRASS_A[1]) * p1; b = G_GRASS_A[2] + (G_GRASS_B[2] - G_GRASS_A[2]) * p1;
          r += (G_GRASS_DRY[0] - r) * p2 * 0.7; g += (G_GRASS_DRY[1] - g) * p2 * 0.7; b += (G_GRASS_DRY[2] - b) * p2 * 0.7;
          const kd = gStep(0.32, 0.62, bil(dirt) + (n1 - 0.5) * 0.55);
          if (kd > 0) { const t = 0.85 + n1 * 0.3; r += (G_DIRT[0] * t - r) * kd; g += (G_DIRT[1] * t - g) * kd; b += (G_DIRT[2] * t - b) * kd; }
          const kr = gStep(0.38, 0.6, bil(road) + (n1 - 0.5) * 0.35);
          if (kr > 0) { const t = 0.9 + n1 * 0.2; r += (G_ROAD[0] * t - r) * kr; g += (G_ROAD[1] * t - g) * kr; b += (G_ROAD[2] * t - b) * kr; }
          const km = gStep(0.4, 0.6, bil(rock) + (n1 - 0.5) * 0.45);
          if (km > 0) {
            const h = this.map.height ? bil(this.map.height) : 0.5, t = 0.75 + h * 0.45 + (n1 - 0.5) * 0.3;
            r += (G_ROCK[0] * t - r) * km; g += (G_ROCK[1] * t - g) * km; b += (G_ROCK[2] * t - b) * km;
          }
          const ks = gStep(0.22, 0.46, w); // sand, then wet sand, at the water's edge
          if (ks > 0) {
            const wet = gStep(0.4, 0.5, w) * 0.3;
            r += (G_SAND[0] * (1 - wet) - r) * ks; g += (G_SAND[1] * (1 - wet) - g) * ks; b += (G_SAND[2] * (1 - wet * 0.6) - b) * ks;
          }
          if (light) { const l = 1 + bil(light); r *= l; g *= l; b *= l; }
        }
        const t = 0.94 + grain * 0.12;
        const k4 = (py * pw + px) * 4;
        d[k4] = r * t; d[k4 + 1] = g * t; d[k4 + 2] = b * t; d[k4 + 3] = 255;
      }
    }
    cc.putImageData(img, 0, 0);
    const smooth = c.imageSmoothingEnabled;
    c.imageSmoothingEnabled = true;
    c.drawImage(can, ox, oy, (x1 - x0 + 1) * TILE, (y1 - y0 + 1) * TILE);
    c.imageSmoothingEnabled = smooth;
  }
}
