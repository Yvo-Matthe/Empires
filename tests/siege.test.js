'use strict';
// Catapults: built at the Siege Workshop, crewed by two soldiers, and used by the AI.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const T = S.TILE;
const run = (g, seconds) => { for (let i = 0; i < seconds * 20; i++) { g.step(); g.events.length = 0; } };

function field() {
  const g = new S.Game({ seed: 3, ai: [false, false] });
  const tc = g.entities.find((e) => e.owner === 0 && e.type === 'towncenter');
  const x = tc.x + 6 * T, y = tc.y;
  g.clearArea(Math.floor(x / T), Math.floor(y / T), 6);
  const cat = g.addUnit(0, 'catapult', x, y);
  return { g, cat, x, y };
}

test('a catapult is built at the Siege Workshop and takes no population', () => {
  const g = new S.Game({ seed: 3, ai: [false, false] });
  const p = g.players[0];
  p.res = { food: 5000, wood: 5000, stone: 5000, gold: 5000, iron: 5000 };
  const tc = g.entities.find((e) => e.owner === 0 && e.type === 'towncenter');
  assert.ok(!g.buildingUnlocked(0, 'siegeworkshop'), 'needs a barracks first');
  g.addBuilding(0, 'barracks', tc.tx + 8, tc.ty, true);
  assert.ok(g.buildingUnlocked(0, 'siegeworkshop'));
  const ws = g.addBuilding(0, 'siegeworkshop', tc.tx - 8, tc.ty, true);
  g.updatePop();
  const pop = p.pop;
  assert.ok(g.cmdTrain(ws, 'catapult').ok);
  run(g, S.UNITS.catapult.time + 1);
  const cat = g.entities.find((e) => e.type === 'catapult');
  assert.ok(cat, 'catapult built');
  g.updatePop();
  assert.strictEqual(p.pop, pop, 'the engine itself takes no population');
});

test('a catapult cannot move or shoot without two crew', () => {
  const { g, cat, x, y } = field();
  g.cmdMove([cat], x + 4 * T, y);
  run(g, 3);
  assert.ok(Math.abs(cat.x - x) < 1, 'no crew: it stays put');
  const one = g.addUnit(0, 'manatarms', x - 2 * T, y);
  assert.strictEqual(g.cmdSmart(0, [one], cat.x, cat.y, cat), 'crew');
  run(g, 3);
  assert.ok(!cat.manned && Math.abs(cat.x - x) < 1, 'one crew is not enough');
  const two = g.addUnit(0, 'archer', x - 2 * T, y + T);
  g.cmdSmart(0, [two], cat.x, cat.y, cat);
  run(g, 3);
  assert.ok(cat.manned, 'two crew man it');
  run(g, 6);
  assert.ok(cat.x > x + 2 * T, 'and now it rolls');
  assert.ok(Math.hypot(one.x - cat.x, one.y - cat.y) < 2.5 * T, 'the crew walks with it');
});

test('only men-at-arms and archers on foot can crew, two at most', () => {
  const { g, cat, x, y } = field();
  const spear = g.addUnit(0, 'spearman', x - T, y);
  const v = g.addUnit(0, 'peasant', x - T, y + T);
  const knight = g.addUnit(0, 'knight', x - T, y - T);
  assert.strictEqual(g.cmdCrew([spear, v, knight], cat).length, 0);
  const crew = [0, 1, 2].map((i) => g.addUnit(0, i === 1 ? 'archer' : 'manatarms', x - 2 * T, y + i * 10));
  assert.strictEqual(g.cmdCrew(crew, cat).length, 2);
  assert.strictEqual(cat.crew.length, 2);
});

test('a manned catapult wrecks buildings and splashes troops but not at its feet', () => {
  const { g, cat, x, y } = field();
  const crew = [g.addUnit(0, 'manatarms', x - T, y), g.addUnit(0, 'archer', x - T, y + T)];
  g.cmdCrew(crew, cat);
  run(g, 2);
  assert.ok(cat.manned);
  const tower = g.addBuilding(1, 'tower', Math.floor(x / T) + 6, Math.floor(y / T) - 1, true);
  g.cmdAttack([cat], tower);
  const hp = tower.hp;
  run(g, 12);
  assert.ok(hp - tower.hp >= 2 * (S.UNITS.catapult.atk + S.UNITS.catapult.bonus.building - S.BUILDINGS.tower.armor), 'big damage to a tower');

  // A packed group: one stone hits several.
  const { g: g2, cat: c2, x: x2, y: y2 } = field();
  g2.cmdCrew([g2.addUnit(0, 'manatarms', x2 - T, y2), g2.addUnit(0, 'archer', x2 - T, y2 + T)], c2);
  run(g2, 2);
  const foes = [0, 1, 2].map((i) => g2.addUnit(1, 'spearman', x2 + 7 * T + i * 8, y2 + (i % 2) * 8));
  foes.forEach((f) => { f.def = { ...f.def }; f.def.sight = 0; f.def.speed = 0; }); // let them stand still
  g2.cmdAttack([c2], foes[0]);
  run(g2, 3);
  assert.ok(foes.filter((f) => f.hp < f.maxHp).length >= 2, 'splash hits more than one');

  // Right next to it: it cannot fire.
  const { g: g3, cat: c3, x: x3, y: y3 } = field();
  g3.cmdCrew([g3.addUnit(0, 'manatarms', x3 - T, y3), g3.addUnit(0, 'archer', x3 - T, y3 + T)], c3);
  run(g3, 2);
  const close = g3.addUnit(1, 'spearman', x3 + T, y3);
  g3.cmdAttack([c3], close);
  run(g3, 1);
  assert.ok(!g3.projectiles.some((p) => p.stone), 'no stone at point-blank range');
});

test('moving a catapult with its crew keeps the crew; release frees them', () => {
  const { g, cat, x, y } = field();
  const crew = [g.addUnit(0, 'manatarms', x - T, y), g.addUnit(0, 'archer', x - T, y + T)];
  g.cmdCrew(crew, cat);
  run(g, 2);
  g.cmdSmart(0, [cat, ...crew], x + 3 * T, y, null);
  assert.ok(crew.every((u) => u.order && u.order.type === 'crew'), 'crew keeps its post');
  g.cmdDismount([cat]);
  assert.ok(crew.every((u) => !u.order) && cat.crew.length === 0, 'released');
  g.cmdCrew(crew, cat);
  g.cmdMove([crew[0]], x - 5 * T, y);
  assert.strictEqual(cat.crew.length, 1, 'ordering a crew member away frees its seat');
  g.kill(crew[1], null);
  run(g, 0.1);
  assert.strictEqual(cat.crew.length, 0, 'a fallen crew member leaves an empty seat');
});

test('snapshots carry crews and catapult stones', () => {
  const { g, cat, x, y } = field();
  g.cmdCrew([g.addUnit(0, 'manatarms', x - T, y), g.addUnit(0, 'archer', x - T, y + T)], cat);
  run(g, 2);
  const tower = g.addBuilding(1, 'tower', Math.floor(x / T) + 6, Math.floor(y / T) - 1, true);
  g.cmdAttack([cat], tower);
  for (let i = 0; i < 40 && !g.projectiles.some((p) => p.stone); i++) g.step();
  const snap = S.makeSnapshot(g);
  const c = snap.e.find((d) => d.i === cat.id);
  assert.strictEqual(JSON.stringify(c.cw), '[2,1]');
  assert.ok(snap.pr.some((p) => p[2] === 0), 'a stone in flight');
});

test('the AI trains catapults at its Siege Workshop, crews them and throws stones', () => {
  // Units start with a little randomness; pin it so the game plays the same every run.
  // Both AIs start with a Barracks, a Siege Workshop, twelve men-at-arms and some savings, so the
  // test reaches siege play quickly. (A whole game from the start was too fragile: any change to
  // the economy moved the first catapult past the end of the test.)
  let seed = 2;
  const random = Math.random;
  Math.random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const g = new S.Game({ seed: 7, ai: [true, true], difficulty: 'hard' });
  for (const pid of [0, 1]) {
    const tc = g.entities.find((e) => e.owner === pid && e.type === 'towncenter');
    for (const type of ['barracks', 'siegeworkshop']) {
      let placed = false;
      for (let r = 6; r < 20 && !placed; r++) for (let dy = -r; dy <= r && !placed; dy++) for (let dx = -r; dx <= r && !placed; dx++) {
        if (g.canPlace(pid, type, tc.tx + dx, tc.ty + dy)) { g.addBuilding(pid, type, tc.tx + dx, tc.ty + dy, true); placed = true; }
      }
    }
    for (let i = 0; i < 12; i++) g.addUnit(pid, 'manatarms', tc.x + (i % 4 - 2) * 20, tc.y1 + 40 + Math.floor(i / 4) * 20);
    for (const r in g.players[pid].res) g.players[pid].res[r] += 600;
  }
  let crewed = 0, cats = 0, stones = 0;
  for (let i = 0; i < 1200 * 20 && !(cats && crewed && stones); i++) {
    g.step();
    if (g.events.some((e) => e.type === 'impact')) stones++;
    g.events.length = 0;
    if (i % 200 === 0) {
      for (const e of g.entities) if (e.type === 'catapult') { cats = Math.max(cats, 1); if (e.manned) crewed++; }
    }
    if (g.over) break;
  }
  Math.random = random;
  assert.ok(cats > 0, 'some AI built a catapult');
  assert.ok(crewed > 0, 'and crewed it');
  assert.ok(stones > 0, 'and threw stones');
});
