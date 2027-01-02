'use strict';
// Buildings as solid 3D shapes in the tilted view: boxes, roofs, towers and cones, lit from
// the left, drawn from the side that faces the viewer whichever way the view is turned.
// Shapes are given in the building's own footprint pixels (0..size*TILE across, x east and
// y south, like the world) with heights in pixels; the painter projects them.

// Buildings stand this much taller than their footprint numbers say, so a door fits a person
// and a wall is a storey high next to the 3D figures (js/units3d.js).
const B3_HEIGHT = 1.3;
// Doors and windows are drawn this much bigger, and not stretched by B3_HEIGHT, so they keep
// their shape and a person fits through a door.
const B3_DETAIL = 1.35;
const B3_LIGHT = { left: 1, right: 0.74, top: 1.12 }; // brightness of faces turned left / right / up

function b3Shade(color, k) {
  let r, g, b;
  if (color[0] === '#') { const n = parseInt(color.slice(1), 16); r = n >> 16; g = (n >> 8) & 255; b = n & 255; }
  else [r, g, b] = (color.match(/\d+(\.\d+)?/g) || [0, 0, 0]).map(Number);
  const f = (v) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}

class IsoPainter {
  // (ox, oy) is the screen point that lands on the canvas's own origin; picking uses it.
  constructor(renderer, c, b, rise = 1, ox = 0, oy = 0) {
    this.r = renderer; this.c = c; this.b = b;
    this.ox = ox; this.oy = oy;
    this.z = renderer.cam.zoom;
    this.rise = rise; // 0..1 while the building goes up
    const [r0, r1, r2, r3] = renderer.rotMatrix();
    this.R = [r0, r1, r2, r3];
  }
  // Screen point of footprint point (x, y) at height h.
  p(x, y, h = 0) {
    const q = this.r.toScreen(this.b.x0 + x, this.b.y0 + y);
    return [q.x - this.ox, q.y - h * B3_HEIGHT * this.rise * this.z - this.oy];
  }
  // Which way a world direction points on the turned view: [rx, ry].
  turn(nx, ny) { const R = this.R; return [R[0] * nx + R[1] * ny, R[2] * nx + R[3] * ny]; }
  // How bright a face with outward world normal (nx, ny) is; null if it faces away.
  faceLight(nx, ny) {
    const [rx, ry] = this.turn(nx, ny);
    if (rx + ry <= 0) return null;
    return ry > 0 ? B3_LIGHT.left : B3_LIGHT.right;
  }
  depth(x, y) { const [rx, ry] = this.turn(x, y); return rx + ry; }

  poly(pts, fill, stroke = 'rgba(0,0,0,0.35)') {
    const c = this.c;
    c.beginPath();
    pts.forEach((q, i) => (i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1])));
    c.closePath();
    c.fillStyle = fill; c.fill();
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = Math.max(0.5, this.z * 0.8); c.stroke(); }
  }

  // A soft shadow on the ground, cast away from the light (towards the screen's lower right).
  shadow(x0, y0, x1, y1, h) {
    const c = this.c, z = this.z, s = h * B3_HEIGHT * this.rise * 0.45 * z;
    const pts = [this.p(x0, y0), this.p(x1, y0), this.p(x1, y1), this.p(x0, y1)];
    const all = pts.concat(pts.map((q) => [q[0] + s, q[1] + s * 0.35]));
    // Convex hull of the footprint and its shifted copy.
    all.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], hi = [];
    for (const q of all) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (let i = all.length - 1; i >= 0; i--) { const q = all[i]; while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop(); hi.push(q); }
    this.poly(lo.slice(0, -1).concat(hi.slice(0, -1)), 'rgba(0,0,0,0.24)', null);
    c.fillStyle = 'rgba(0,0,0,0)';
  }

  // The four walls of a box as [side, normal, corner a, corner b] (a to b runs along the wall).
  walls(x0, y0, x1, y1) {
    return [['n', [0, -1], [x0, y0], [x1, y0]], ['e', [1, 0], [x1, y0], [x1, y1]], ['s', [0, 1], [x1, y1], [x0, y1]], ['w', [-1, 0], [x0, y1], [x0, y0]]];
  }

  // A solid box. deco(side, face) may draw doors and windows on a visible wall (see onFace).
  box(x0, y0, x1, y1, h0, h1, color, deco, top = true) {
    for (const [side, [nx, ny], a, b] of this.walls(x0, y0, x1, y1)) {
      const L = this.faceLight(nx, ny);
      if (L === null) continue;
      this.poly([this.p(a[0], a[1], h0), this.p(b[0], b[1], h0), this.p(b[0], b[1], h1), this.p(a[0], a[1], h1)], b3Shade(color, L));
      if (deco) deco(side, { a, b, h0, h1, L });
    }
    if (top) this.poly([this.p(x0, y0, h1), this.p(x1, y0, h1), this.p(x1, y1, h1), this.p(x0, y1, h1)], b3Shade(color, B3_LIGHT.top));
  }

  // Draw on a wall as if it were flat paper: u runs along the wall from its screen-left end,
  // v runs up from the wall's foot (both in pixels). fn(c, width, height).
  onFace(face, fn) {
    let { a, b } = face;
    const pa = this.p(a[0], a[1], face.h0), pb = this.p(b[0], b[1], face.h0);
    if (pb[0] < pa[0]) { [a, b] = [b, a]; }
    const A = this.p(a[0], a[1], face.h0), B = this.p(b[0], b[1], face.h0);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const ux = (B[0] - A[0]) / len, uy = (B[1] - A[1]) / len, vy = -this.z * this.rise * B3_HEIGHT;
    const c = this.c;
    c.save();
    c.setTransform(ux, uy, 0, vy, A[0], A[1]);
    fn(c, len, face.h1 - face.h0);
    c.restore();
  }

  // A pitched roof over x0..x1, y0..y1 from height h0, ridge `ridge` px higher, along `axis`.
  gable(x0, y0, x1, y1, h0, ridge, axis, color, over = 4) {
    x0 -= over; y0 -= over; x1 += over; y1 += over;
    const H = h0 + ridge, faces = [];
    if (axis === 'x') {
      const ym = (y0 + y1) / 2;
      faces.push({ pts: [[x0, y0, h0], [x1, y0, h0], [x1, ym, H], [x0, ym, H]], n: [0, -1], slope: true });
      faces.push({ pts: [[x0, y1, h0], [x1, y1, h0], [x1, ym, H], [x0, ym, H]], n: [0, 1], slope: true });
      faces.push({ pts: [[x0 + over, y0 + over, h0], [x0 + over, y1 - over, h0], [x0 + over, ym, H - 2]], n: [-1, 0], gable: true });
      faces.push({ pts: [[x1 - over, y0 + over, h0], [x1 - over, y1 - over, h0], [x1 - over, ym, H - 2]], n: [1, 0], gable: true });
    } else {
      const xm = (x0 + x1) / 2;
      faces.push({ pts: [[x0, y0, h0], [x0, y1, h0], [xm, y1, H], [xm, y0, H]], n: [-1, 0], slope: true });
      faces.push({ pts: [[x1, y0, h0], [x1, y1, h0], [xm, y1, H], [xm, y0, H]], n: [1, 0], slope: true });
      faces.push({ pts: [[x0 + over, y0 + over, h0], [x1 - over, y0 + over, h0], [xm, y0 + over, H - 2]], n: [0, -1], gable: true });
      faces.push({ pts: [[x0 + over, y1 - over, h0], [x1 - over, y1 - over, h0], [xm, y1 - over, H - 2]], n: [0, 1], gable: true });
    }
    this.drawFaces(faces, color);
  }

  // A roof rising to a point (or a short ridge) over the box.
  hip(x0, y0, x1, y1, h0, peak, color, over = 4) {
    x0 -= over; y0 -= over; x1 += over; y1 += over;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, H = h0 + peak;
    this.drawFaces([
      { pts: [[x0, y0, h0], [x1, y0, h0], [cx, cy, H]], n: [0, -1], slope: true },
      { pts: [[x1, y0, h0], [x1, y1, h0], [cx, cy, H]], n: [1, 0], slope: true },
      { pts: [[x1, y1, h0], [x0, y1, h0], [cx, cy, H]], n: [0, 1], slope: true },
      { pts: [[x0, y1, h0], [x0, y0, h0], [cx, cy, H]], n: [-1, 0], slope: true },
    ], color);
  }

  drawFaces(faces, color) {
    // Back faces first, then the ones facing the viewer.
    for (const f of faces) {
      const [rx, ry] = this.turn(f.n[0], f.n[1]);
      f.d = rx + ry; f.lit = ry > 0 ? 1.08 : rx > 0 ? 0.72 : 0.9;
    }
    faces.sort((a, b) => a.d - b.d);
    for (const f of faces) {
      const col = f.gable ? b3Shade(f.wall || '#cdbf9f', f.lit) : b3Shade(color, f.d > 0 ? f.lit : 0.6);
      this.poly(f.pts.map(([x, y, h]) => this.p(x, y, h)), col);
    }
  }

  // An upright round tower: an ellipse-capped cylinder, lit on its left.
  cyl(cx, cy, rad, h0, h1, color) {
    const c = this.c, z = this.z, base = this.p(cx, cy, h0), top = this.p(cx, cy, h1);
    const rx = rad * Math.SQRT2 * ISO_X * z, ry = rad * Math.SQRT2 * ISO_Y * z;
    const g = c.createLinearGradient(base[0] - rx, 0, base[0] + rx, 0);
    g.addColorStop(0, b3Shade(color, 0.95)); g.addColorStop(0.35, b3Shade(color, 1.12)); g.addColorStop(1, b3Shade(color, 0.62));
    c.beginPath();
    c.moveTo(base[0] - rx, base[1]); c.ellipse(base[0], base[1], rx, ry, 0, Math.PI, 0, true);
    c.lineTo(top[0] + rx, top[1]); c.ellipse(top[0], top[1], rx, ry, 0, 0, Math.PI, true);
    c.closePath();
    c.fillStyle = g; c.fill();
    c.strokeStyle = 'rgba(0,0,0,0.35)'; c.lineWidth = Math.max(0.5, z * 0.8); c.stroke();
    c.beginPath(); c.ellipse(top[0], top[1], rx, ry, 0, 0, Math.PI * 2);
    c.fillStyle = b3Shade(color, B3_LIGHT.top); c.fill(); c.stroke();
    return { rx, ry, base, top };
  }

  // A pointed cone roof on a round tower.
  cone(cx, cy, rad, h0, h1, color) {
    const c = this.c, z = this.z, base = this.p(cx, cy, h0), tip = this.p(cx, cy, h1);
    const rx = rad * Math.SQRT2 * ISO_X * z, ry = rad * Math.SQRT2 * ISO_Y * z;
    const g = c.createLinearGradient(base[0] - rx, 0, base[0] + rx, 0);
    g.addColorStop(0, b3Shade(color, 1.1)); g.addColorStop(0.4, b3Shade(color, 1)); g.addColorStop(1, b3Shade(color, 0.6));
    c.beginPath();
    c.moveTo(base[0] - rx, base[1]); c.ellipse(base[0], base[1], rx, ry, 0, Math.PI, 0, true);
    c.lineTo(tip[0], tip[1]); c.closePath();
    c.fillStyle = g; c.fill();
    c.strokeStyle = 'rgba(0,0,0,0.35)'; c.lineWidth = Math.max(0.5, z * 0.8); c.stroke();
  }

  // Battlements along the top of the visible walls of a box.
  crenels(x0, y0, x1, y1, h, color, step = 8) {
    for (const [, [nx, ny], a, b] of this.walls(x0, y0, x1, y1)) {
      if (this.faceLight(nx, ny) === null) continue;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]), dx = (b[0] - a[0]) / len, dy = (b[1] - a[1]) / len;
      for (let k = 2; k + 4 <= len; k += step) {
        const ax = a[0] + dx * k, ay = a[1] + dy * k, bx = ax + dx * 4, by = ay + dy * 4;
        const ix = -nx * 3, iy = -ny * 3; // a little inward
        this.box(Math.min(ax, bx, ax + ix), Math.min(ay, by, ay + iy), Math.max(ax, bx, ax + ix), Math.max(ay, by, ay + iy), h, h + 5, color);
      }
    }
  }

  // A flag on a pole standing at (x, y) from height h.
  flag(x, y, h, color, len = 18) {
    const c = this.c, z = this.z, b = this.p(x, y, h), t = this.p(x, y, h + len);
    c.strokeStyle = '#2b2b2b'; c.lineWidth = Math.max(1, 1.6 * z);
    c.beginPath(); c.moveTo(b[0], b[1]); c.lineTo(t[0], t[1]); c.stroke();
    const wv = Math.sin(performance.now() / 250 + x) * 2 * z;
    c.fillStyle = color;
    c.beginPath(); c.moveTo(t[0], t[1]); c.lineTo(t[0] + 13 * z, t[1] + 3 * z + wv); c.lineTo(t[0], t[1] + 8 * z); c.closePath(); c.fill();
  }
}

// Wall details, drawn on a face with IsoPainter.onFace (u along the wall, v up, in pixels).
const B3 = {
  door(c, u, w, hgt) {
    w *= B3_DETAIL; hgt *= B3_DETAIL / B3_HEIGHT;
    const arch = w / 3 / B3_HEIGHT;
    c.fillStyle = 'rgba(0,0,0,0.3)'; c.fillRect(u - w / 2 - 1.5, 0, w + 3, hgt + 1.5);
    c.fillStyle = '#3a2614'; c.fillRect(u - w / 2, 0, w, hgt);
    c.beginPath(); c.ellipse(u, hgt, w / 2, arch, 0, 0, Math.PI); c.fill();
    c.strokeStyle = 'rgba(0,0,0,0.35)'; c.lineWidth = 0.8;
    for (let k = -w / 2 + w / 3; k < w / 2 - 1; k += w / 3) { c.beginPath(); c.moveTo(u + k, 0); c.lineTo(u + k, hgt); c.stroke(); }
  },
  window(c, u, v, w = 6, h = 6) {
    w *= B3_DETAIL; h *= B3_DETAIL / B3_HEIGHT;
    c.fillStyle = '#2b2015'; c.fillRect(u - w / 2, v, w, h);
    c.fillStyle = 'rgba(255,214,130,0.55)'; c.fillRect(u - w / 2 + 1, v + 1, w - 2, h - 2);
    c.fillStyle = '#5a3f26'; c.fillRect(u - 0.4, v, 0.8, h); c.fillRect(u - w / 2, v + h / 2 - 0.4, w, 0.8);
  },
  slit(c, u, v) { c.fillStyle = '#1e1810'; c.fillRect(u - 1.2, v, 2.4, 7 * B3_DETAIL / B3_HEIGHT); },
  beams(c, len, hgt, color = '#6b4a2b') {
    c.fillStyle = color;
    c.fillRect(0, hgt - 2.5, len, 2.5); c.fillRect(0, 0, len, 2);
    c.fillRect(0, 0, 2.5, hgt); c.fillRect(len - 2.5, 0, 2.5, hgt);
    for (let k = len / 3; k < len - 4; k += len / 3) c.fillRect(k - 1, 0, 2, hgt);
  },
  stones(c, len, hgt) {
    c.strokeStyle = 'rgba(0,0,0,0.14)'; c.lineWidth = 0.8;
    for (let v = 6, row = 0; v < hgt; v += 6, row++) {
      c.beginPath(); c.moveTo(0, v); c.lineTo(len, v); c.stroke();
      for (let u = (row % 2) * 6; u < len; u += 12) { c.beginPath(); c.moveTo(u, v - 6); c.lineTo(u, v); c.stroke(); }
    }
  },
  planks(c, len, hgt) {
    c.strokeStyle = 'rgba(0,0,0,0.18)'; c.lineWidth = 0.8;
    for (let u = 5; u < len; u += 5) { c.beginPath(); c.moveTo(u, 0); c.lineTo(u, hgt); c.stroke(); }
  },
  shield(c, u, v, col, trim) {
    c.fillStyle = col;
    c.beginPath(); c.moveTo(u - 5, v + 9); c.lineTo(u + 5, v + 9); c.lineTo(u + 5, v + 3); c.lineTo(u, v - 1); c.lineTo(u - 5, v + 3); c.closePath(); c.fill();
    c.fillStyle = trim; c.fillRect(u - 1, v + 1, 2, 7);
  },
};

// The shape of each building. Each gets the painter, its size in pixels, the owner's colours
// and the building itself. maxH is how tall it stands (for picking and health bars).
const BUILDING_MODELS = {
  house: { maxH: 54, draw(P, S, col) {
    P.shadow(10, 12, S - 10, S - 8, 40);
    P.box(10, 12, S - 10, S - 8, 0, 24, '#e2d3ae', (side, f) => P.onFace(f, (c, len, hgt) => {
      B3.beams(c, len, hgt);
      if (side === 's') { B3.door(c, len / 2, 9, 15); B3.window(c, len * 0.2, 12); B3.window(c, len * 0.8, 12); }
      else B3.window(c, len / 2, 11);
    }));
    P.box(S - 22, 18, S - 15, 25, 24, 46, '#7d6a58');
    P.gable(10, 12, S - 10, S - 8, 24, 20, 'x', '#a5522c');
    P.flag(S / 2, (S + 4) / 2, 44, col, 10);
  } },
  bighouse: { maxH: 74, draw(P, S, col) {
    P.shadow(7, 9, S - 7, S - 6, 56);
    P.box(7, 9, S - 7, S - 6, 0, 40, '#e8dcbd', (side, f) => P.onFace(f, (c, len, hgt) => {
      B3.beams(c, len, hgt); c.fillStyle = '#6b4a2b'; c.fillRect(0, hgt / 2 - 1, len, 2);
      B3.window(c, len * 0.25, 27); B3.window(c, len * 0.75, 27);
      if (side === 's') B3.door(c, len / 2, 9, 16); else { B3.window(c, len * 0.25, 8); B3.window(c, len * 0.75, 8); }
    }));
    P.box(S - 20, 14, S - 13, 21, 40, 66, '#7d6a58');
    P.gable(7, 9, S - 7, S - 6, 40, 24, 'x', '#7a3f22');
    P.flag(S / 2, (S + 3) / 2, 62, col, 10);
  } },
  towncenter: { maxH: 108, draw(P, S, col, trim) {
    P.shadow(10, 14, S - 10, S - 10, 70);
    const stone = '#bcb5a9';
    P.box(10, 14, S - 10, S - 10, 0, 34, stone, (side, f) => P.onFace(f, (c, len, hgt) => {
      B3.stones(c, len, hgt);
      for (let u = 14; u < len - 10; u += 18) if (!(side === 's' && Math.abs(u - len / 2) < 16)) B3.window(c, u, 18, 6, 8);
      if (side === 's') { B3.door(c, len / 2, 16, 24); c.fillStyle = trim; c.fillRect(len / 2 - 14, 27, 28, 2.5); }
    }));
    P.gable(10, 14, S - 10, S - 10, 34, 22, 'x', b3Shade(col, 0.85));
    P.box(S / 2 - 18, S / 2 - 16, S / 2 + 18, S / 2 + 16, 44, 76, '#c7c0b4', (side, f) => P.onFace(f, (c, len, hgt) => { B3.stones(c, len, hgt); B3.window(c, len / 2, 12, 7, 10); }));
    P.hip(S / 2 - 18, S / 2 - 16, S / 2 + 18, S / 2 + 16, 76, 26, col);
    P.flag(S / 2, S / 2, 100, col, 16);
    P.flag(14, S - 12, 34, col); P.flag(S - 12, 16, 34, col);
  } },
  castle: { maxH: 112, draw(P, S, col, trim) {
    P.shadow(8, 8, S - 8, S - 8, 80);
    const stone = '#a9a39a';
    P.box(16, 16, S - 16, S - 16, 0, 44, stone, (side, f) => P.onFace(f, (c, len, hgt) => {
      B3.stones(c, len, hgt);
      for (let u = 16; u < len - 8; u += 14) B3.slit(c, u, 26);
      if (side === 's') { B3.door(c, len / 2, 18, 26); B3.shield(c, len / 2, 32, col, trim); }
    }));
    P.crenels(16, 16, S - 16, S - 16, 44, stone);
    P.box(S / 2 - 16, S / 2 - 16, S / 2 + 16, S / 2 + 16, 44, 74, '#b4aea4', (side, f) => P.onFace(f, (c, len, hgt) => { B3.stones(c, len, hgt); B3.slit(c, len / 2, 12); }));
    P.crenels(S / 2 - 16, S / 2 - 16, S / 2 + 16, S / 2 + 16, 74, '#b4aea4', 7);
    P.flag(S / 2, S / 2, 79, col, 22);
    // Corner towers, back ones first.
    const corners = [[16, 16], [S - 16, 16], [16, S - 16], [S - 16, S - 16]].sort((a, b) => P.depth(a[0], a[1]) - P.depth(b[0], b[1]));
    for (const [tx, ty] of corners) { P.cyl(tx, ty, 13, 0, 62, '#b0aaa0'); P.cone(tx, ty, 15, 62, 92, col); }
  } },
  tower: { maxH: 104, draw(P, S, col) {
    P.shadow(S / 2 - 14, S / 2 - 14, S / 2 + 14, S / 2 + 14, 80);
    const t = P.cyl(S / 2, S / 2, 15, 0, 70, '#b8b1a6');
    const c = P.c, z = P.z;
    c.fillStyle = '#1e1810';
    for (const v of [24, 46]) { const q = P.p(S / 2, S / 2, v); c.fillRect(q[0] - 1 * z, q[1] - 7 * z, 2 * z, 7 * z); }
    void t;
    P.cone(S / 2, S / 2, 18, 70, 100, col);
  } },
  mill: { maxH: 74, draw(P, S, col, trim, b) {
    P.shadow(14, 14, S - 14, S - 10, 40);
    P.box(14, 14, S - 14, S - 10, 0, 34, '#ddcca3', (side, f) => P.onFace(f, (c, len, hgt) => {
      B3.planks(c, len, hgt); if (side === 's') B3.door(c, len / 2, 9, 16); else B3.window(c, len / 2, 20);
    }));
    P.gable(14, 14, S - 14, S - 10, 34, 18, 'y', '#8b4a2b');
    // Sails turning in front of the screen-front wall.
    const c = P.c, z = P.z, hub = P.p(S / 2, S - 10, 38), a = performance.now() / 1000 * 1.2;
    c.strokeStyle = '#5a3e22'; c.lineWidth = 2.5 * z;
    for (let k = 0; k < 4; k++) {
      const aa = a + (k * Math.PI) / 2;
      c.beginPath(); c.moveTo(hub[0], hub[1]); c.lineTo(hub[0] + Math.cos(aa) * 34 * z, hub[1] + Math.sin(aa) * 34 * z); c.stroke();
      c.save(); c.translate(hub[0], hub[1]); c.rotate(aa); c.fillStyle = 'rgba(240,230,210,0.9)'; c.fillRect(11 * z, -1 * z, 22 * z, 7 * z); c.restore();
    }
    c.fillStyle = col; c.beginPath(); c.arc(hub[0], hub[1], 3 * z, 0, Math.PI * 2); c.fill();
    void trim; void b;
  } },
  lumbercamp: { maxH: 48, draw(P, S, col) {
    P.shadow(8, 10, S - 8, S - 22, 30);
    P.box(8, 10, S - 8, S - 22, 0, 22, '#b48a56', (side, f) => P.onFace(f, (c, len, hgt) => { B3.planks(c, len, hgt); if (side === 's') B3.door(c, len / 2, 10, 15); }));
    P.gable(8, 10, S - 8, S - 22, 22, 14, 'x', '#6e4f2c');
    // A pile of logs in the yard.
    for (let k = 0; k < 3; k++) P.box(10 + k * 2, S - 18 + k * 0, S - 12, S - 12, k * 5, k * 5 + 5, '#7a5230');
    P.flag(S - 10, S - 24, 22, col, 14);
  } },
  miningcamp: { maxH: 48, draw(P, S, col) {
    P.shadow(8, 10, S - 8, S - 22, 30);
    P.box(8, 10, S - 8, S - 22, 0, 22, '#8f877b', (side, f) => P.onFace(f, (c, len, hgt) => { B3.stones(c, len, hgt); if (side === 's') B3.door(c, len / 2, 10, 15); }));
    P.gable(8, 10, S - 8, S - 22, 22, 14, 'x', '#6e4f2c');
    // An ore cart.
    P.box(14, S - 18, S - 26, S - 8, 3, 10, '#5c4026');
    P.box(16, S - 16, 26, S - 10, 10, 13, '#ffd34d', null);
    P.box(28, S - 16, S - 28, S - 10, 10, 13, '#9aa0a6', null);
    P.flag(S - 10, S - 24, 22, col, 14);
  } },
  market: { maxH: 50, draw(P, S, col) {
    P.shadow(10, 10, S - 10, S - 10, 14);
    const stall = (x0, y0, x1, y1, awn) => {
      P.box(x0, y0, x1, y1, 0, 14, '#c8a26b', (side, f) => P.onFace(f, (c, len, hgt) => { B3.planks(c, len, hgt); }));
      P.gable(x0, y0, x1, y1, 18, 10, 'x', awn, 3);
    };
    const st = [[10, 10, 44, 32, col], [S - 44, 10, S - 10, 32, '#c0392b'], [S / 2 - 18, S - 34, S / 2 + 18, S - 12, '#d4a017']]
      .sort((a, b) => P.depth((a[0] + a[2]) / 2, (a[1] + a[3]) / 2) - P.depth((b[0] + b[2]) / 2, (b[1] + b[3]) / 2));
    for (const s of st) stall(...s);
    P.flag(S / 2, S / 2, 0, col, 26);
  } },
  barracks: { maxH: 66, draw(P, S, col, trim) {
    P.shadow(8, 12, S - 8, S - 12, 50);
    P.box(8, 12, S - 8, S - 12, 0, 30, '#c9bb9a', (side, f) => P.onFace(f, (c, len, hgt) => {
      c.fillStyle = '#9b9183'; c.fillRect(0, 0, len, 9); B3.beams(c, len, hgt);
      for (let u = 12; u < len - 8; u += 16) if (!(side === 's' && Math.abs(u - len / 2) < 14)) B3.window(c, u, 16);
      if (side === 's') { B3.door(c, len / 2, 14, 20); B3.shield(c, len / 2, 21, col, trim); }
    }));
    P.gable(8, 12, S - 8, S - 12, 30, 24, 'x', '#6d3b2a');
    P.flag(14, 14, 30, col, 22); P.flag(S - 14, S - 14, 30, col, 22);
  } },
  archeryrange: { maxH: 58, draw(P, S, col, trim) {
    P.shadow(8, 8, S - 30, S - 10, 44);
    P.box(8, 8, S - 30, S - 10, 0, 28, '#c8a26b', (side, f) => P.onFace(f, (c, len, hgt) => {
      B3.planks(c, len, hgt); if (side === 's') { B3.door(c, len / 2, 12, 18); B3.shield(c, len / 2, 21, col, trim); } else B3.window(c, len / 2, 15);
    }));
    P.gable(8, 8, S - 30, S - 10, 28, 18, 'y', '#7a4a2a');
    // Two targets on stands in the yard.
    const c = P.c, z = P.z;
    for (const ty of [22, S - 30]) {
      const q = P.p(S - 14, ty, 0), t = P.p(S - 14, ty, 18);
      c.strokeStyle = '#5a3e22'; c.lineWidth = 2 * z; c.beginPath(); c.moveTo(q[0], q[1]); c.lineTo(t[0], t[1]); c.stroke();
      for (const [rr, cc] of [[8, '#f3ead2'], [5.5, '#c0392b'], [3, '#f3ead2'], [1.5, '#c0392b']]) { c.fillStyle = cc; c.beginPath(); c.arc(t[0], t[1], rr * z, 0, Math.PI * 2); c.fill(); }
    }
  } },
  stable: { maxH: 54, draw(P, S, col, trim) {
    P.shadow(8, 14, S - 8, S - 12, 40);
    P.box(8, 14, S - 8, S - 12, 0, 24, '#b48a56', (side, f) => P.onFace(f, (c, len, hgt) => {
      B3.planks(c, len, hgt); B3.beams(c, len, hgt, '#6e4f2c');
      if (side === 's') { B3.door(c, len * 0.3, 16, 20); B3.door(c, len * 0.7, 16, 20); }
      else B3.window(c, len / 2, 14, 8, 5);
    }));
    P.gable(8, 14, S - 8, S - 12, 24, 20, 'x', '#7a5a33');
    P.box(12, S - 10, 26, S - 2, 0, 7, '#d8b84a'); // hay
    P.flag(S - 12, 16, 24, col, 18);
    void trim;
  } },
  siegeworkshop: { maxH: 70, draw(P, S, col) {
    P.shadow(8, 14, S - 22, S - 10, 44);
    P.box(8, 14, S - 22, S - 10, 0, 30, '#b48a56', (side, f) => P.onFace(f, (c, len, hgt) => {
      B3.planks(c, len, hgt); if (side === 's') B3.door(c, len / 2, 22, 24); else B3.window(c, len / 2, 18);
    }));
    P.gable(8, 14, S - 22, S - 10, 30, 18, 'y', '#5c4a36');
    // A wooden crane in the yard.
    const c = P.c, z = P.z, base = P.p(S - 12, S / 2, 0), top = P.p(S - 12, S / 2, 56), arm = P.p(S - 12, 12, 52);
    c.strokeStyle = '#6e4f2c'; c.lineWidth = 3 * z;
    c.beginPath(); c.moveTo(base[0], base[1]); c.lineTo(top[0], top[1]); c.lineTo(arm[0], arm[1]); c.stroke();
    c.strokeStyle = '#3a2a1a'; c.lineWidth = 1 * z; c.beginPath(); c.moveTo(arm[0], arm[1]); c.lineTo(arm[0], arm[1] + 20 * z); c.stroke();
    P.flag(10, 16, 30, col, 18);
  } },
  blacksmith: { maxH: 70, draw(P, S, col, trim) {
    P.shadow(10, 12, S - 10, S - 14, 44);
    P.box(10, 12, S - 10, S - 14, 0, 28, '#8f877b', (side, f) => P.onFace(f, (c, len, hgt) => {
      B3.stones(c, len, hgt);
      if (side === 's') { B3.door(c, len * 0.35, 14, 18); c.fillStyle = '#ff8c2a'; c.fillRect(len * 0.65 - 6, 6, 12, 8); c.fillStyle = 'rgba(255,220,120,0.7)'; c.fillRect(len * 0.65 - 4, 7, 8, 4); }
      else B3.window(c, len / 2, 14);
    }));
    P.gable(10, 12, S - 10, S - 14, 28, 18, 'x', '#5b3a28');
    P.box(S - 30, 16, S - 20, 26, 28, 58, '#6f665c');
    // Smoke from the forge chimney.
    const c = P.c, z = P.z, top = P.p(S - 25, 21, 58), t = performance.now() / 1000;
    for (let k = 0; k < 3; k++) { const ph = (t * 0.5 + k / 3) % 1; c.fillStyle = `rgba(120,120,120,${0.45 * (1 - ph)})`; c.beginPath(); c.arc(top[0] + ph * 8 * z, top[1] - ph * 26 * z, (3 + ph * 6) * z, 0, Math.PI * 2); c.fill(); }
    P.box(16, S - 12, 26, S - 6, 0, 6, '#3a3a3a'); // anvil
    P.flag(14, S - 16, 28, col, 14);
    void trim;
  } },
  church: { maxH: 112, draw(P, S, col, trim) {
    // A stone nave under a slate roof, with a bell tower and spire at its west end.
    P.shadow(10, 20, S - 8, S - 18, 50);
    const stone = '#d6d0c2';
    const nave = () => {
      P.box(32, 22, S - 8, S - 20, 0, 32, stone, (side, f) => P.onFace(f, (c, len, hgt) => {
        B3.stones(c, len, hgt);
        if (side === 'e') { B3.door(c, len / 2, 15, 22); c.fillStyle = '#6fa8dc'; c.beginPath(); c.arc(len / 2, 27, 3.5, 0, Math.PI * 2); c.fill(); }
        else for (let u = 10; u < len - 6; u += 17) B3.window(c, u, 18, 6, 13);
      }));
      P.gable(32, 22, S - 8, S - 20, 32, 22, 'x', '#4f5a66');
    };
    const tower = () => {
      P.box(8, 26, 34, S - 26, 0, 62, stone, (side, f) => P.onFace(f, (c, len, hgt) => {
        B3.stones(c, len, hgt);
        B3.window(c, len / 2, 46, 8, 10);
        c.fillStyle = col; c.fillRect(len / 2 - 5, 14, 10, 20);
        c.fillStyle = trim || '#f2c94c'; c.fillRect(len / 2 - 1, 18, 2, 13); c.fillRect(len / 2 - 4, 25, 8, 2);
      }));
      const mx = 21, my = (26 + S - 26) / 2;
      P.cone(mx, my, 17, 62, 94, '#4f5a66');
      // The golden cross on the spire.
      const c = P.c, z = P.z, a = P.p(mx, my, 92), b = P.p(mx, my, 108);
      const h = a[1] - b[1];
      c.strokeStyle = '#f2c94c'; c.lineWidth = 2.5 * z;
      c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.moveTo(b[0] - 5 * z, b[1] + h * 0.3); c.lineTo(b[0] + 5 * z, b[1] + h * 0.3); c.stroke();
    };
    if (P.depth(20, S / 2) > P.depth(S - 30, S / 2)) { nave(); tower(); } else { tower(); nave(); }
  } },
  university: { maxH: 98, draw(P, S, col, trim) {
    P.shadow(8, 10, S - 8, S - 10, 60);
    P.box(8, 10, S - 8, S - 10, 0, 36, '#e6ddca', (side, f) => P.onFace(f, (c, len, hgt) => {
      // Columns along the wall.
      for (let u = 6; u < len - 3; u += 11) { c.fillStyle = 'rgba(0,0,0,0.12)'; c.fillRect(u + 2, 0, 2, hgt - 4); c.fillStyle = '#f6f0e2'; c.fillRect(u, 0, 3, hgt - 4); }
      c.fillStyle = '#cfc4ac'; c.fillRect(0, hgt - 5, len, 5);
      if (side === 's') { B3.door(c, len / 2, 14, 22); } else B3.window(c, len / 2, 16, 8, 10);
    }));
    P.hip(8, 10, S - 8, S - 10, 36, 14, '#5b4a7a');
    P.cyl(S / 2, S / 2, 14, 46, 60, '#e6ddca');
    P.cone(S / 2, S / 2, 16, 60, 84, col);
    P.flag(S / 2, S / 2, 84, trim || col, 12);
  } },
};
