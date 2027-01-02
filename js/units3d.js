'use strict';
// People and horses as small solid 3D figures, like the buildings: bodies built from boxes
// (lit on the left, shaded on the right), round heads, hats, helmets, tools and weapons, horses
// with a barrel body, neck, head, legs and tail. A figure turns to face where it walks or works,
// and the view can be turned. Each pose is drawn once into a little picture (per look, colour,
// direction, animation frame and zoom) and then copied, so a big army stays cheap to draw.

const U3_HEADINGS = 8;
const U3_SKIN = '#e8b98f';

function u3Shade(color, k) {
  let r, g, b;
  if (color[0] === '#') { const n = parseInt(color.slice(1), 16); r = n >> 16; g = (n >> 8) & 255; b = n & 255; }
  else [r, g, b] = (color.match(/\d+(\.\d+)?/g) || [0, 0, 0]).map(Number);
  const f = (v) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}

// Draws one figure into a 2D context. Local coordinates: f forward, s to the right, h up, in
// pixels; `a` is the heading on the turned view (0 = towards the screen's lower right).
class FigurePainter {
  constructor(c, ox, oy, S, a) {
    this.c = c; this.ox = ox; this.oy = oy; this.S = S;
    this.ca = Math.cos(a); this.sa = Math.sin(a);
    this.items = [];
  }
  // Local point to the turned ground plane.
  ground(f, s) { return [f * this.ca - s * this.sa, f * this.sa + s * this.ca]; }
  pt(f, s, h) {
    const [dx, dy] = this.ground(f, s);
    return [this.ox + (dx - dy) * ISO_X * this.S, this.oy + ((dx + dy) * ISO_Y - h) * this.S];
  }
  depth(f, s, h) { const [dx, dy] = this.ground(f, s); return dx + dy + h * 0.02; }
  // A block: footprint l x w (along f, s) at h0, narrowing to l1 x w1 at h1, its top shifted
  // by (tf, ts) (for leaning necks and legs).
  block(f, s, h0, h1, l, w, color, o = {}) {
    this.items.push({ kind: 'block', f, s, h0, h1, l, w, l1: o.l1 ?? l, w1: o.w1 ?? w, tf: o.tf || 0, ts: o.ts || 0, color, d: this.depth(f + (o.tf || 0) / 2, s, (h0 + h1) / 2) + (o.bias || 0) });
  }
  ball(f, s, h, r, color, o = {}) { this.items.push({ kind: 'ball', f, s, h, r, color, d: this.depth(f, s, h) + (o.bias || 0) }); }
  stick(a, b, width, color, o = {}) { this.items.push({ kind: 'stick', a, b, width, color, d: this.depth((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2) + (o.bias || 0) }); }
  disc(f, s, h, r, color, o = {}) { this.items.push({ kind: 'disc', f, s, h, r, color, d: this.depth(f, s, h) + (o.bias || 0) }); }
  custom(d, fn) { this.items.push({ kind: 'custom', d, fn }); }

  flush() {
    this.items.sort((x, y) => x.d - y.d);
    for (const it of this.items) this['draw_' + it.kind](it);
    this.items = [];
  }

  poly(pts, fill) {
    const c = this.c;
    c.beginPath();
    pts.forEach((q, i) => (i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1])));
    c.closePath(); c.fillStyle = fill; c.fill();
    c.strokeStyle = 'rgba(20,12,6,0.45)'; c.lineWidth = Math.max(0.4, 0.5 * this.S); c.stroke();
  }
  // Light comes from the screen's left: on the turned ground that is the direction (-1, 1).
  light(nf, ns) {
    const [nx, ny] = this.ground(nf, ns);
    if (nx + ny <= 0) return null; // faces away from the viewer
    return 0.68 + 0.42 * Math.max(0, (ny - nx) / Math.SQRT2);
  }
  draw_block(b) {
    const { f, s, h0, h1, l, w, l1, w1, tf, ts, color } = b;
    const B = [[f - l / 2, s - w / 2], [f + l / 2, s - w / 2], [f + l / 2, s + w / 2], [f - l / 2, s + w / 2]];
    const T = [[f + tf - l1 / 2, s + ts - w1 / 2], [f + tf + l1 / 2, s + ts - w1 / 2], [f + tf + l1 / 2, s + ts + w1 / 2], [f + tf - l1 / 2, s + ts + w1 / 2]];
    const normals = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    for (let k = 0; k < 4; k++) {
      const L = this.light(normals[k][0], normals[k][1]);
      if (L === null) continue;
      const k2 = (k + 1) % 4;
      this.poly([this.pt(B[k][0], B[k][1], h0), this.pt(B[k2][0], B[k2][1], h0), this.pt(T[k2][0], T[k2][1], h1), this.pt(T[k][0], T[k][1], h1)], u3Shade(color, L));
    }
    this.poly(T.map(([pf, ps]) => this.pt(pf, ps, h1)), u3Shade(color, 1.12));
  }
  draw_ball(b) {
    const c = this.c, [x, y] = this.pt(b.f, b.s, b.h), r = b.r * this.S;
    const g = c.createRadialGradient(x - r * 0.4, y - r * 0.45, r * 0.1, x, y, r);
    g.addColorStop(0, u3Shade(b.color, 1.18)); g.addColorStop(0.6, b.color); g.addColorStop(1, u3Shade(b.color, 0.7));
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fillStyle = g; c.fill();
    c.strokeStyle = 'rgba(20,12,6,0.45)'; c.lineWidth = Math.max(0.4, 0.5 * this.S); c.stroke();
  }
  draw_stick(k) {
    const c = this.c, a = this.pt(...k.a), b = this.pt(...k.b);
    c.lineCap = 'round';
    c.strokeStyle = 'rgba(20,12,6,0.5)'; c.lineWidth = (k.width + 0.8) * this.S;
    c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke();
    c.strokeStyle = k.color; c.lineWidth = k.width * this.S;
    c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke();
  }
  // A flat round thing lying level (a hat brim), seen from above at an angle.
  draw_disc(k) {
    const c = this.c, [x, y] = this.pt(k.f, k.s, k.h), r = k.r * this.S;
    c.beginPath(); c.ellipse(x, y, r * Math.SQRT2 * ISO_X, r * Math.SQRT2 * ISO_Y, 0, 0, Math.PI * 2);
    c.fillStyle = k.color; c.fill();
    c.strokeStyle = 'rgba(20,12,6,0.45)'; c.lineWidth = Math.max(0.4, 0.5 * this.S); c.stroke();
  }
  draw_custom(k) { k.fn(this); }
}

// The figure for a unit: which body, colours, hat and gear. Returns null for things that are
// not people or horses (catapults keep their own drawing).
function u3Spec(r, u) {
  if (u.def.siege) return null;
  const p = r.game.players[u.owner];
  const look = u.def.sergeant || u.type;
  const horseUnit = !!u.def.horse;
  const cav = horseUnit || u.def.tags.includes('cavalry');
  const ride = horseUnit ? u.type : u.mount;
  const breed = !cav ? null : ride === 'lighthorse' ? 'light' : ride === 'heavyhorse' ? 'heavy' : 'medium';
  const sp = { look, col: p.color, trim: p.trim || '#f1c40f', breed, rider: !horseUnit, horseOnly: horseUnit,
    leader: u.type === 'leader', sergeant: !!u.def.sergeant, female: !!u.female };
  if (breed) sp.coat = look === 'paladin' ? '#ece6da' : sp.leader ? '#2b2420' : breed === 'light' ? '#a8754a' : breed === 'heavy' ? '#4a3020' : '#6b4226';
  if (look === 'peasant') {
    const o = u.order;
    sp.tool = o && o.type === 'build' ? 'hammer' : o && o.type === 'gather' && o.target && o.target.res === 'wood' ? 'axe'
      : o && o.type === 'gather' && o.target && o.target.res && o.target.res !== 'food' ? 'pick' : 'stick';
    if (u.carry && u.carry.amount > 0) sp.carry = u.carry.res;
  }
  return sp;
}

// Body colours for each kind of person.
function u3Look(sp) {
  const L = sp.look;
  const steel = '#a3aab1', leather = '#7a5c3e';
  if (L === 'peasant') return sp.female
    ? { torso: '#8a6a8f', legs: '#8a6a8f', dress: true, belt: sp.col, hat: 'kerchief', arms: '#8a6a8f' }
    : { torso: '#9c7b52', legs: '#4a3a2a', belt: sp.col, hat: 'straw', arms: '#9c7b52' };
  if (L === 'militia') return { torso: leather, legs: '#4a3a2a', tabard: sp.col, hat: 'cap', arms: leather, weapon: 'axe' };
  if (L === 'spearman') return { torso: '#7a6a55', legs: '#4a3a2a', tabard: sp.col, hat: 'helm', arms: '#7a6a55', weapon: 'spear', shield: 'round' };
  if (L === 'archer' || L === 'longbowman') return { torso: L === 'longbowman' ? '#3f5a34' : '#6b6a45', legs: '#4a3a2a', tabard: sp.col, hat: 'hood', hood: L === 'longbowman' ? '#2e5d34' : '#5b6b3a', arms: '#6b5a40', weapon: L === 'longbowman' ? 'longbow' : 'bow', quiver: true };
  if (L === 'priest') return { torso: '#e8e1cf', legs: '#e8e1cf', dress: true, tabard: sp.col, hat: 'mitre', arms: '#e8e1cf', weapon: 'staff' };
  if (L === 'leader') return { torso: '#c9ccd1', legs: '#6b1f3a', tabard: sp.col, hat: 'crown', arms: '#c9ccd1', weapon: 'sword', shield: 'kite', cape: sp.col };
  if (L === 'paladin') return { torso: '#d8dde2', legs: steel, tabard: sp.col, hat: 'greathelm', plume: '#ffffff', arms: '#d8dde2', weapon: sp.breed ? 'lance' : 'sword', shield: 'kite', gold: true };
  if (L === 'knight') return { torso: steel, legs: steel, tabard: sp.col, hat: 'greathelm', plume: sp.col, arms: steel, weapon: sp.breed ? 'lance' : 'sword', shield: 'kite' };
  if (L === 'swordsman') return { torso: steel, legs: '#5a5f66', tabard: sp.col, hat: 'helm', arms: steel, weapon: 'sword', shield: 'kite' };
  return { torso: '#7a6a55', legs: '#4a3a2a', tabard: sp.col, hat: 'helm', arms: '#7a6a55', weapon: 'sword' };
}

// A wooden catapult on four wheels, pointing forward. `pack` is 1 when packed up for travel
// (arm lying flat) and 0 when set up (braced, arm cocked back); `step` turns the wheels and
// `throwing` swings the arm up and over.
function u3Catapult(P, sp, step, pack, throwing) {
  const wood = '#8a6238', dark = '#5e4024';
  for (const s of [-8.6, 8.6]) {
    for (const f of [-10, 10]) {
      // A wheel: a flat round face seen edge on from the sides, with a turning spoke.
      const hub = [f, s, 4.6], a = step * Math.PI / 2;
      const rim = (k) => [f + Math.cos(k) * 4.6, s, 4.6 + Math.sin(k) * 4.6];
      for (let i = 0; i < 10; i++) P.stick(rim((i / 10) * Math.PI * 2), rim(((i + 1) / 10) * Math.PI * 2), 1.8, '#3f2a17');
      for (let i = 0; i < 4; i++) P.stick(hub, rim(a + (i * Math.PI) / 2), 0.8, '#a07a4a');
    }
  }
  // The frame: two beams with cross pieces, the owner's colour along the sides.
  for (const s of [-5.5, 5.5]) P.block(0, s, 3.5, 7.5, 30, 2.6, wood);
  for (const f of [-13, 0, 13]) P.block(f, 0, 3.8, 6.6, 3, 11, dark);
  for (const s of [-7, 7]) P.block(-6, s, 4.6, 6.8, 9, 0.6, sp.col, { bias: 0.04 });
  if (pack < 0.5) {
    // Braces staked into the ground.
    for (const f of [-1, 1]) for (const s of [-1, 1]) P.stick([f * 13, s * 5.5, 6], [f * 19, s * 10, 0], 1.8, dark);
  }
  // Uprights and the crossbar the arm strikes.
  const top = 20 - pack * 8;
  for (const s of [-5.5, 5.5]) P.block(3, s, 6, top, 2.6, 2.4, dark);
  P.block(3, 0, top - 1.5, top + 1.5, 2.8, 14, wood, { bias: 0.05 });
  // The throwing arm, pivoting on the frame: cocked back low when set up, flung forward right
  // after a throw, lying level when packed.
  const pivot = [-1, 0, 8];
  const ang = throwing ? 1.25 : 2.75 + pack * (Math.PI - 2.75);
  const end = [pivot[0] + Math.cos(ang) * 17, 0, pivot[2] + Math.sin(ang) * 17 + pack * 2];
  P.stick(pivot, end, 2.8, wood, { bias: 0.08 });
  P.ball(end[0], 0, end[2], 3, dark, { bias: 0.09 });
  if (!throwing && pack < 0.5) P.ball(end[0], 0, end[2] + 2, 2.3, '#8d877c', { bias: 0.1 });
}

// A horse standing (or walking, by `step` 0..1) with its feet at h = 0.
function u3Horse(P, sp, step, moving) {
  const bulk = sp.breed === 'light' ? 0.86 : sp.breed === 'heavy' ? 1.16 : 1;
  const coat = sp.coat, dark = u3Shade(coat, 0.6);
  // Broad enough to still read as a horse when it walks straight towards or away from you.
  const legH = 7 * (sp.breed === 'heavy' ? 0.95 : 1), bodyW = 7 * bulk, bodyL = 16 * bulk;
  const ph = step * Math.PI * 2, sw = moving ? 2.2 : 0;
  // Legs: diagonal pairs move together.
  const legs = [[5.2, -2.4, Math.sin(ph)], [5.2, 2.4, -Math.sin(ph)], [-5.2, -2.4, -Math.sin(ph)], [-5.2, 2.4, Math.sin(ph)]];
  for (const [lf, ls, k] of legs) {
    P.block(lf * bulk + k * sw * 0.5, ls * bulk, 0, legH, 1.9, 1.9, coat, { tf: -k * sw * 0.6, l1: 2.2, w1: 2.2 });
    P.block(lf * bulk + k * sw * 0.5, ls * bulk, 0, 1.2, 2.3, 2.3, '#2a1a10');
  }
  // Barrel body, neck, head.
  P.block(0, 0, legH - 0.5, legH + 5.5 * bulk, bodyL, bodyW, coat, { l1: bodyL * 0.95, w1: bodyW * 0.9 });
  P.block(bodyL / 2 - 1.5, 0, legH + 2.5, legH + 10.5 * bulk, 4.4 * bulk, 4.2 * bulk, coat, { tf: 2.2, l1: 3.2 * bulk, w1: 3.2 * bulk });
  P.block(bodyL / 2 + 1.8, 0, legH + 8.5 * bulk, legH + 11.5 * bulk, 5.4 * bulk, 3.6 * bulk, coat, { tf: 1.2, l1: 4.4 * bulk, w1: 3.2 * bulk, bias: 0.05 });
  for (const e of [-1, 1]) P.block(bodyL / 2 + 0.6, e * 1.3 * bulk, legH + 11.5 * bulk, legH + 14 * bulk, 1.2, 1.1, dark, { l1: 0.4, w1: 0.4, bias: 0.07 }); // ears
  P.block(bodyL / 2 - 1.2, 0, legH + 8 * bulk, legH + 12.5 * bulk, 1.6, 1.2, dark, { tf: 1.8, bias: 0.06 }); // mane
  P.block(-bodyL / 2 - 0.8, 0, legH + 1, legH + 5 * bulk, 1.4, 1.2, dark, { tf: -1.6, bias: -0.05 }); // tail
  if (sp.leader || sp.breed === 'medium' || (sp.breed === 'heavy' && !sp.horseOnly)) {
    // Caparison in the owner's colours, hanging over the sides.
    P.block(-0.5, 0, legH - 1.5, legH + 5.9 * bulk, bodyL * 0.72, bodyW + 0.8, sp.col, { l1: bodyL * 0.62, w1: bodyW + 0.6, bias: 0.01 });
    P.block(-0.5, 0, legH - 1.6, legH - 0.6, bodyL * 0.74, bodyW + 1, sp.trim, { bias: 0.012 });
  } else {
    P.block(-0.5, 0, legH + 5.5 * bulk, legH + 6.3 * bulk, 5, bodyW + 0.6, sp.col, { bias: 0.01 }); // saddle blanket
  }
  if (sp.breed === 'heavy') {
    // Steel barding on the chest and head.
    P.block(bodyL / 2 - 0.6, 0, legH, legH + 6 * bulk, 2.4, bodyW + 0.6, '#b8bec4', { bias: 0.02 });
    P.block(bodyL / 2 + 2, 0, legH + 9.6 * bulk, legH + 11.8 * bulk, 3.6, 3.8 * bulk, '#c8cdd2', { tf: 1, bias: 0.07 });
  }
  return { back: legH + 5.5 * bulk };
}

// A person with feet at h = base (or sitting on a horse whose back is at `base`).
function u3Person(P, sp, step, moving, swing, base, mounted) {
  const lk = u3Look(sp);
  const ph = step * Math.PI * 2, legSw = moving && !mounted ? Math.sin(ph) * 1.6 : 0;
  const hip = mounted ? base + 1 : base + 7.5;
  // Legs (astride the horse they hang down its sides).
  if (mounted) {
    for (const s of [-1, 1]) P.block(0.6, s * 4.3, base - 5, base + 1.5, 2.2, 1.8, lk.legs, { tf: 0.8 });
  } else if (lk.dress) {
    P.block(0, 0, base, hip + 3, 5.2, 6, lk.torso, { l1: 3.4, w1: 4.6 });
  } else {
    for (const s of [-1, 1]) {
      P.block(-s * legSw * 0.5, s * 1.5, base + 1.2, hip, 2.2, 2.3, lk.legs, { tf: s * legSw, l1: 2.4, w1: 2.4 });
      P.block(-s * legSw * 0.5 + 0.4, s * 1.5, base, base + 1.3, 2.9, 2.4, '#3a2a1a');
    }
  }
  // Cape (the leader's) hangs behind.
  if (lk.cape) P.block(-2.2, 0, hip - 4, hip + 9, 0.8, 6.6, lk.cape, { w1: 6, bias: -0.2 });
  // Torso, with a tabard or a belt in the owner's colour.
  const top = hip + 8.5;
  P.block(0, 0, hip, top, 3.8, 6, lk.torso, { l1: 3.4, w1: 6.4 });
  if (lk.tabard) P.block(0.25, 0, hip - 1.5, top - 1, 3.6, 4.2, lk.tabard, { l1: 3.5, w1: 4, bias: 0.01 });
  if (lk.belt) P.block(0, 0, hip + 2.6, hip + 3.8, 4, 6.2, lk.belt, { bias: 0.02 });
  if (lk.gold) P.block(0.3, 0, top - 3, top - 1.6, 3.8, 4.4, '#e6c25a', { bias: 0.02 });
  if (lk.quiver) P.block(-2.6, -1.4, hip + 3, top + 2, 1.8, 1.8, '#5b3a1e', { tf: -0.6, bias: -0.1 });
  if (sp.carry) {
    const cc = { food: '#d84a3a', wood: '#8a5a2b', stone: '#a0a4a8', gold: '#f1c40f', iron: '#6f7d8c' }[sp.carry] || '#a98a5a';
    // Wood as logs on the shoulder, everything else in a full sack over it.
    if (sp.carry === 'wood') { P.block(-0.4, 1.2, top - 0.5, top + 1.6, 9, 1.8, cc, { bias: 0.2 }); P.block(-0.4, -0.6, top - 0.5, top + 1.6, 8, 1.8, u3Shade(cc, 1.15), { bias: 0.21 }); }
    else { P.ball(-1.2, 2.2, top + 1, 2.9, cc, { bias: 0.2 }); }
  }
  if (sp.sergeant) {
    // A banner on a pole over the shoulder.
    P.stick([-2.4, -2.6, hip + 2], [-2.4, -2.6, top + 15], 0.9, '#5b3a1e', { bias: -0.2 });
    P.block(-2.4, -0.4, top + 9, top + 15, 0.5, 4.4, sp.col, { bias: -0.15 });
  }
  // Arms: the left swings while walking (or holds the shield); the right holds the tool.
  const armSw = moving && !mounted ? -Math.sin(ph) * 1.4 : 0;
  P.block(armSw * 0.5, -3.7, top - 6.5, top - 0.5, 1.7, 1.7, lk.arms, { tf: -armSw, bias: 0.01 });
  P.block(0.6, 3.7, top - 6.5, top - 0.5, 1.7, 1.7, lk.arms, { tf: 0.4, bias: 0.01 });
  // Head and headgear.
  const hh = top + 3;
  P.ball(0, 0, hh, 2.7, U3_SKIN, { bias: 0.03 });
  if (lk.hat === 'straw') { P.disc(0, 0, hh + 1.8, 4.6, '#d8c070', { bias: 0.05 }); P.block(0, 0, hh + 1.8, hh + 4, 3, 3, '#d8c070', { l1: 2.2, w1: 2.2, bias: 0.06 }); }
  else if (lk.hat === 'kerchief') { P.block(-0.3, 0, hh + 0.4, hh + 3, 4.8, 5.4, '#efe4c8', { l1: 3, w1: 4, bias: 0.05 }); P.block(-2.4, 0, hh - 3.5, hh + 0.5, 1, 2.4, '#6b3e1f', { bias: -0.05 }); }
  else if (lk.hat === 'cap') P.block(0, 0, hh + 0.4, hh + 2.8, 5.2, 5.4, '#6b4a2b', { l1: 3.6, w1: 4, bias: 0.05 });
  else if (lk.hat === 'hood') P.block(-0.4, 0, hh - 1.5, hh + 3.2, 5.2, 5.8, lk.hood, { l1: 2.2, w1: 2.6, tf: -0.6, bias: 0.05 });
  else if (lk.hat === 'mitre') {
    P.block(0, 0, hh + 1.6, hh + 6.4, 3, 5, '#f4efe0', { l1: 1.2, w1: 1, bias: 0.05 });
    P.block(0.1, 0, hh + 1.6, hh + 2.8, 3.3, 5.3, '#e6c25a', { bias: 0.055 });
  } else if (lk.hat === 'crown') {
    P.block(0, 0, hh + 1.3, hh + 3.6, 4.6, 4.6, '#f2c94c', { bias: 0.05 });
    P.custom(P.depth(0, 0, hh + 4) + 0.06, (Q) => { for (const [f, s] of [[2, 0], [0, 2], [-2, 0], [0, -2]]) Q.draw_block({ f, s, h0: hh + 3.6, h1: hh + 5, l: 1, w: 1, l1: 0.3, w1: 0.3, tf: 0, ts: 0, color: '#f2c94c' }); });
  } else if (lk.hat === 'greathelm') {
    P.block(0, 0, hh - 2.6, hh + 2.6, 5.6, 5.6, lk.torso, { l1: 5, w1: 5, bias: 0.05 });
    P.block(2.75, 0, hh - 0.4, hh + 0.3, 0.3, 4, '#222', { bias: 0.055 }); // eye slit
    P.block(0, 0, hh + 2.6, hh + 6, 0.8, 1.2, lk.plume, { tf: -1.4, w1: 0.6, bias: 0.06 });
  } else if (lk.hat === 'helm') { P.block(0, 0, hh + 0.2, hh + 3.2, 5.4, 5.4, '#8e969e', { l1: 2.4, w1: 2.4, bias: 0.05 }); P.disc(0, 0, hh + 0.4, 3.4, '#7c848c', { bias: 0.04 }); }
  // Shield on the left arm.
  if (lk.shield === 'round') P.custom(P.depth(0.6, -4.6, top - 4), (Q) => { Q.draw_block({ f: 0.6, s: -4.7, h0: top - 8, h1: top - 1.5, l: 5.4, w: 0.8, l1: 5.4, w1: 0.8, tf: 0, ts: 0, color: u3Shade(sp.col, 0.8) }); });
  if (lk.shield === 'kite') P.custom(P.depth(0.6, -4.6, top - 4), (Q) => {
    Q.draw_block({ f: 0.6, s: -4.7, h0: top - 10, h1: top - 1, l: 2, w: 0.8, l1: 5.4, w1: 0.8, tf: 0, ts: 0, color: sp.col });
    Q.draw_block({ f: 0.9, s: -5.2, h0: top - 8, h1: top - 2, l: 0.8, w: 0.3, l1: 0.8, w1: 0.3, tf: 0, ts: 0, color: sp.trim });
  });
  // The tool or weapon in the right hand, swinging with `swing` (0 resting, 1 struck).
  const hand = [1.4, 4.2, top - 6];
  const tool = sp.tool || lk.weapon;
  const at = (ang, len) => [hand[0] + Math.sin(ang) * len, hand[1], hand[2] + Math.cos(ang) * len];
  if (tool === 'stick' || tool === 'hammer' || tool === 'axe' || tool === 'pick') {
    const ang = -0.5 + swing * 2.1, tip = at(ang, 8);
    P.stick(hand, tip, 1, '#6b4a2b', { bias: 0.1 });
    if (tool === 'hammer') P.stick(at(ang - 0.25, 8.4), at(ang + 0.25, 8.4), 2, '#7c7c7c', { bias: 0.11 });
    if (tool === 'axe') P.stick(tip, at(ang + 0.35, 7.2), 2.2, '#a9adb2', { bias: 0.11 });
    if (tool === 'pick') P.stick(at(ang - 0.4, 7.6), at(ang + 0.4, 7.6), 1.2, '#a9adb2', { bias: 0.11 });
  } else if (tool === 'staff') {
    // A tall staff topped with a golden cross, raised a little while healing.
    const lift = swing * 2.5, x = hand[0] + 0.6, y = hand[1];
    P.stick([x, y, base + 0.5 + lift], [x, y, top + 9 + lift], 1, '#7a5530', { bias: 0.1 });
    P.stick([x, y, top + 8 + lift], [x, y, top + 14 + lift], 1.4, '#f2c94c', { bias: 0.11 });
    P.stick([x, y - 2.2, top + 11.6 + lift], [x, y + 2.2, top + 11.6 + lift], 1.4, '#f2c94c', { bias: 0.12 });
  } else if (tool === 'spear') {
    const ang = 0.25 + swing * 0.9;
    P.stick(at(ang + Math.PI, 6), at(ang, 16), 1, '#7a5530', { bias: 0.1 });
    P.stick(at(ang, 15), at(ang, 19), 1.6, '#d0d4d8', { bias: 0.11 });
  } else if (tool === 'sword') {
    const ang = -0.6 + swing * 2;
    P.stick(at(ang, 1.5), at(ang, 11), 1.3, '#e2e6ea', { bias: 0.1 });
    P.stick([hand[0] + Math.sin(ang) * 1.5 - Math.cos(ang) * 1.6, hand[1], hand[2] + Math.cos(ang) * 1.5 + Math.sin(ang) * 1.6],
      [hand[0] + Math.sin(ang) * 1.5 + Math.cos(ang) * 1.6, hand[1], hand[2] + Math.cos(ang) * 1.5 - Math.sin(ang) * 1.6], 1, '#6b4a2b', { bias: 0.11 });
  } else if (tool === 'axe' || lk.weapon === 'axe') {
    const ang = -0.6 + swing * 2, tip = at(ang, 9);
    P.stick(hand, tip, 1.1, '#7a5530', { bias: 0.1 }); P.stick(tip, at(ang + 0.3, 8), 2.4, '#a9adb2', { bias: 0.11 });
  } else if (tool === 'bow' || tool === 'longbow') {
    const big = tool === 'longbow' ? 1.35 : 1, pull = swing * 2.4;
    const bh = [hand[0] + 2.2, -1.8, top - 4];
    P.custom(P.depth(bh[0], bh[1], bh[2]) + 0.1, (Q) => {
      const t = Q.pt(bh[0], bh[1], bh[2] + 7 * big), m = Q.pt(bh[0] + 2.4, bh[1], bh[2]), b = Q.pt(bh[0], bh[1], bh[2] - 7 * big), st = Q.pt(bh[0] - pull, bh[1], bh[2]);
      const c = Q.c; c.lineCap = 'round';
      c.strokeStyle = '#6b4a2b'; c.lineWidth = 1.3 * Q.S;
      c.beginPath(); c.moveTo(t[0], t[1]); c.quadraticCurveTo(m[0] * 2 - (t[0] + b[0]) / 2, m[1] * 2 - (t[1] + b[1]) / 2, b[0], b[1]); c.stroke();
      c.strokeStyle = 'rgba(240,240,240,0.85)'; c.lineWidth = 0.5 * Q.S;
      c.beginPath(); c.moveTo(t[0], t[1]); c.lineTo(st[0], st[1]); c.lineTo(b[0], b[1]); c.stroke();
    });
  } else if (tool === 'lance') {
    const ang = 1.35 - swing * 0.25;
    P.stick(at(ang + Math.PI, 5), at(ang, 20), 1.3, '#7a5530', { bias: 0.1 });
    P.stick(at(ang, 19), at(ang, 23), 1.7, '#d0d4d8', { bias: 0.11 });
  }
}

// A catapult is drawn this much bigger than a man, turning in sixteenths.
const ENGINE_SCALE = 1.7, ENGINE_HEADINGS = 16;

class UnitFigures {
  constructor(renderer) {
    this.r = renderer;
    this.cache = new Map();
    this.pixels = 0;
    this.heading = new Map(); // unit id -> { x, y, a } (world angle it faces)
    this.calls = 0;
  }

  // Which way a unit faces in the world: towards what it works on or fights, else where it went.
  worldAngle(u) {
    let h = this.heading.get(u.id);
    if (!h) { h = { x: u.x, y: u.y, a: u.facing < 0 ? Math.PI : 0 }; this.heading.set(u.id, h); }
    const o = u.order, t = o && o.target;
    const dx = u.x - h.x, dy = u.y - h.y;
    // A catapult's crew and horse point the way it does.
    if (u.order && (u.order.type === 'crew' || u.order.type === 'hitch') && u.heading !== undefined && !(u.attackAnim > 0)) { h.a = u.heading; h.x = u.x; h.y = u.y; return h.a; }
    if (dx * dx + dy * dy > 0.25) { h.a = Math.atan2(dy, dx); h.x = u.x; h.y = u.y; }
    // Standing where it was told to face (right-drag).
    if (u.look !== undefined && !u.moving) h.a = u.look;
    if (t && !u.moving && (u.working || u.attackAnim > 0)) {
      const tx = t.x !== undefined ? t.x : (t.tx + 0.5) * TILE, ty = t.y !== undefined ? t.y : (t.ty + 0.5) * TILE;
      if (Math.abs(tx - u.x) + Math.abs(ty - u.y) > 1) h.a = Math.atan2(ty - u.y, tx - u.x);
    }
    return h.a;
  }

  // Draws u on the screen context c (screen pixels). Returns false if u is not a figure.
  // Draws a catapult, pointing the way it rolls or aims.
  drawEngine(c, u) {
    const r = this.r, z = r.cam.zoom, p = r.game.players[u.owner];
    const S = Math.round(z * UNIT_SCALE * ENGINE_SCALE * 25) / 25;
    const wa = u.heading || 0, R = r.rotMatrix();
    const va = Math.atan2(R[2] * Math.cos(wa) + R[3] * Math.sin(wa), R[0] * Math.cos(wa) + R[1] * Math.sin(wa));
    const dir = ((Math.round(va / (Math.PI * 2 / ENGINE_HEADINGS)) % ENGINE_HEADINGS) + ENGINE_HEADINGS) % ENGINE_HEADINGS;
    const sw = u.switching;
    const pack = Math.round((sw ? (sw.to === 'attack' ? sw.t / SIEGE_PACK_TIME : 1 - sw.t / SIEGE_PACK_TIME) : u.mode === 'attack' ? 0 : 1) * 4) / 4;
    const step = u.moving ? Math.floor((((u.anim || 0) * 3) % 1) * 4) / 4 : 0;
    const throwing = u.attackAnim > 0;
    const key = `engine|${p.color}|${dir}|${pack}|${step}|${throwing ? 1 : 0}|${S}`;
    const pic = this.picture(key, S, () => {
      const cv = document.createElement('canvas');
      cv.width = Math.ceil(64 * S); cv.height = Math.ceil(72 * S);
      const P = new FigurePainter(cv.getContext('2d'), 32 * S, 50 * S, S, dir * (Math.PI * 2 / ENGINE_HEADINGS));
      u3Catapult(P, { col: p.color }, step, pack, throwing);
      P.flush();
      return cv;
    });
    const q = r.toScreen(u.x, u.y);
    c.fillStyle = 'rgba(0,0,0,0.28)';
    c.beginPath(); c.ellipse(q.x, q.y, 20 * z * UNIT_SCALE, 9 * z * UNIT_SCALE, 0, 0, Math.PI * 2); c.fill();
    c.drawImage(pic, Math.round(q.x - 32 * S), Math.round(q.y - 50 * S));
    return { x: q.x, y: q.y - 36 * z * UNIT_SCALE * ENGINE_SCALE };
  }

  // A cached figure picture, made by `make` the first time.
  picture(key, S, make) {
    let pic = this.cache.get(key);
    if (pic) { this.cache.delete(key); this.cache.set(key, pic); return pic; } // most recently used last
    pic = make();
    this.cache.set(key, pic);
    // Keep the pictures under about 100 MB, dropping the ones not used for longest.
    this.pixels += pic.width * pic.height;
    while (this.pixels > 25e6 && this.cache.size > 1) {
      const [k, old] = this.cache.entries().next().value;
      this.cache.delete(k); this.pixels -= old.width * old.height;
    }
    return pic;
  }

  draw(c, u) {
    const sp = u3Spec(this.r, u);
    if (!sp) return false;
    if (++this.calls % 5000 === 0) for (const id of this.heading.keys()) if (!this.r.game.byId.has(id)) this.heading.delete(id);
    const r = this.r, z = r.cam.zoom;
    const S = Math.round(z * UNIT_SCALE * 25) / 25;
    // The heading on the turned view, in eighths of a turn.
    const wa = this.worldAngle(u), R = r.rotMatrix();
    const va = Math.atan2(R[2] * Math.cos(wa) + R[3] * Math.sin(wa), R[0] * Math.cos(wa) + R[1] * Math.sin(wa));
    const dir = ((Math.round(va / (Math.PI * 2 / U3_HEADINGS)) % U3_HEADINGS) + U3_HEADINGS) % U3_HEADINGS;
    const moving = !!u.moving;
    const step = moving ? Math.floor((((u.anim || 0) * 14) / (Math.PI * 2) % 1) * 4) / 4 : 0;
    const swingRaw = u.attackAnim > 0 ? Math.sin((u.attackAnim / 0.25) * Math.PI) : (u.working ? Math.abs(Math.sin((u.anim || 0) * 6)) : 0);
    const swing = Math.round(Math.max(0, swingRaw) * 3) / 3;
    const key = `${sp.look}|${sp.female ? 1 : 0}|${sp.col}|${sp.breed || ''}|${sp.horseOnly ? 1 : 0}|${sp.tool || ''}|${sp.carry || ''}|${dir}|${moving ? step : 'i'}|${swing}|${S}`;
    const pic = this.picture(key, S, () => {
      const cv = document.createElement('canvas');
      cv.width = Math.ceil(64 * S); cv.height = Math.ceil(72 * S);
      const pc = cv.getContext('2d');
      const P = new FigurePainter(pc, 32 * S, 56 * S, S, dir * (Math.PI * 2 / U3_HEADINGS));
      let base = 0;
      if (sp.breed) {
        const hz = u3Horse(P, sp, step, moving);
        base = hz.back;
        if (!sp.horseOnly) u3Person(P, sp, step, false, swing, base, true);
      } else u3Person(P, sp, step, moving, swing, 0, false);
      P.flush();
      return cv;
    });
    const q = r.toScreen(u.x, u.y);
    const footY = q.y + 6 * z * UNIT_SCALE; // the old figures stood a little below their point
    // Shadow on the ground, then the figure.
    c.fillStyle = 'rgba(0,0,0,0.28)';
    c.beginPath(); c.ellipse(q.x + 2 * z, footY, (sp.breed ? 12 : 6) * z * UNIT_SCALE, (sp.breed ? 5 : 3) * z * UNIT_SCALE, 0, 0, Math.PI * 2); c.fill();
    if (sp.leader) {
      c.strokeStyle = 'rgba(242,201,76,0.85)'; c.lineWidth = 1.5 * z;
      c.beginPath(); c.ellipse(q.x, footY, 16 * z * UNIT_SCALE, 7 * z * UNIT_SCALE, 0, 0, Math.PI * 2); c.stroke();
    }
    c.drawImage(pic, Math.round(q.x - 32 * S), Math.round(footY - 56 * S));
    return true;
  }
}
