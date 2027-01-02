'use strict';
// The University: locked until a Blacksmith stands and has done the Scholarship research, then it
// researches stronger buildings, faster building, better tower arrows, siege and maps.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const run = (g, seconds) => { for (let i = 0; i < seconds * 20; i++) { g.step(); g.events.length = 0; } };

function place(g, pid, type, complete = true) {
  const tc = g.entities.find((e) => e.owner === pid && e.type === 'towncenter');
  for (let r = 4; r < 16; r++) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (g.canPlace(pid, type, tc.tx + dx, tc.ty + dy)) return g.addBuilding(pid, type, tc.tx + dx, tc.ty + dy, complete);
    }
  }
  throw new Error('no room for a ' + type);
}
const rich = (p) => { for (const r of S.RESOURCES) p.res[r] = 5000; };

test('the University needs the Scholarship research, which opens after two researches at the Blacksmith', () => {
  const g = new S.Game({ seed: 3, ai: [false, false] });
  assert.strictEqual(S.UNIVERSITY_NEEDS, 2);
  assert.ok(g.lockReason(0, 'university').startsWith('Requires Blacksmith'));
  place(g, 0, 'barracks');
  place(g, 0, 'blacksmith');
  const smith = g.entities.find((e) => e.owner === 0 && e.type === 'blacksmith');
  assert.strictEqual(g.lockReason(0, 'university'), 'Requires Scholarship research at the Blacksmith (opens after 2 researches there, 0 of 2 done)');
  assert.ok(!g.researchable(smith).includes('scholarship'));
  g.finishTech(0, 'forging');
  assert.ok(g.lockReason(0, 'university').includes('1 of 2'));
  g.finishTech(0, 'scalemail');
  assert.strictEqual(g.lockReason(0, 'university'), 'Requires Scholarship research at the Blacksmith');
  assert.ok(g.researchable(smith).includes('scholarship'));
  g.finishTech(0, 'scholarship');
  assert.strictEqual(g.lockReason(0, 'university'), '');
  // Losing the Blacksmith locks it again (the research stays done).
  const bs = g.entities.find((e) => e.owner === 0 && e.type === 'blacksmith');
  g.kill(bs, null); g.removeDead();
  assert.ok(!g.buildingUnlocked(0, 'university'));
  // The other player still has nothing.
  assert.ok(!g.buildingUnlocked(1, 'university'));
});

test('University research strengthens buildings, building speed, towers, catapults and sight', () => {
  const g = new S.Game({ seed: 3, ai: [false, false] });
  const p = g.players[0];
  rich(p);
  const uni = place(g, 0, 'university');
  assert.deepStrictEqual([...g.researchable(uni)].sort(), ['arrowslits', 'cartography', 'fortifications', 'masonry', 'siegecraft', 'siegeengineers', 'theology', 'treadmillcrane']);
  const tower = place(g, 0, 'tower');
  const house = place(g, 0, 'house');
  house.hp = house.maxHp / 2;
  // Aldermark pays less for Treadmill Crane; Valmont pays less for Masonry.
  assert.deepStrictEqual({ ...g.techCost(0, 'treadmillcrane') }, { food: 160, wood: 120 });
  assert.deepStrictEqual({ ...g.techCost(1, 'masonry') }, { food: 120, stone: 80 });
  assert.deepStrictEqual({ ...g.techCost(0, 'masonry') }, { food: 150, stone: 100 });

  assert.ok(g.cmdResearch(uni, 'masonry').ok);
  run(g, 41);
  assert.ok(p.techs.masonry);
  assert.strictEqual(house.maxHp, Math.round(S.BUILDINGS.house.hp * 1.1));
  assert.ok(Math.abs(house.hp - house.maxHp / 2) < 1, 'keeps its share of health');
  assert.strictEqual(g.buildingArmor(house), S.BUILDINGS.house.armor + 1);
  const fresh = place(g, 0, 'mill');
  assert.strictEqual(fresh.maxHp, Math.round(S.BUILDINGS.mill.hp * 1.1), 'new buildings too');
  assert.ok(g.researchable(uni).includes('architecture'));
  g.finishTech(0, 'architecture');
  assert.strictEqual(house.maxHp, Math.round(S.BUILDINGS.house.hp * 1.21));
  // A catapult stone hits a stronger building softer.
  const cat = S.UNITS.catapult;
  const enemyHouse = place(g, 1, 'house');
  assert.strictEqual(g.damage(cat, house) + 2, g.damage(cat, enemyHouse));

  // Towers.
  const a0 = g.buildingAttack(tower);
  g.finishTech(0, 'arrowslits'); g.finishTech(0, 'ballistics');
  const a1 = g.buildingAttack(tower);
  assert.strictEqual(a1.atk, a0.atk + 2);
  assert.strictEqual(a1.range, a0.range + 1);
  assert.strictEqual(S.BUILDINGS.tower.attack.atk, a0.atk, 'the shared definition is untouched');

  // Catapults and sight.
  const c0 = g.unitDef(0, 'catapult'), v0 = g.unitDef(0, 'peasant'), k0 = g.unitDef(0, 'knight');
  g.finishTech(0, 'siegeengineers'); g.finishTech(0, 'cartography');
  const c1 = g.unitDef(0, 'catapult');
  assert.strictEqual(c1.atk, c0.atk + 4);
  assert.strictEqual(c1.range, c0.range + 1);
  assert.strictEqual(c1.sight, c0.sight + 1);
  assert.strictEqual(g.unitDef(0, 'peasant').sight, v0.sight + 1);
  assert.strictEqual(g.unitDef(0, 'knight').sight, k0.sight + 1);
  assert.strictEqual(g.unitDef(1, 'peasant').sight, v0.sight, 'only for the player who researched it');
});

test('Treadmill Crane makes villagers build faster', () => {
  const time = (crane) => {
    const g = new S.Game({ seed: 3, ai: [false, false] });
    if (crane) g.finishTech(0, 'treadmillcrane');
    const b = place(g, 0, 'house', false);
    const v = g.entities.find((e) => e.owner === 0 && e.type === 'peasant');
    v.x = b.x; v.y = b.y1 + 10;
    g.setOrder(v, { type: 'build', target: b });
    let s = 0;
    while (!b.complete && s < 2000) { g.step(); g.events.length = 0; s++; }
    return s;
  };
  const slow = time(false), fast = time(true);
  assert.ok(fast < slow * 0.88, `${fast} vs ${slow}`);
});

test('the AI builds a University and researches there', () => {
  const g = new S.Game({ seed: 3, ai: [false, true] });
  const p = g.players[1];
  rich(p);
  place(g, 1, 'barracks'); place(g, 1, 'blacksmith');
  g.finishTech(1, 'forging'); g.finishTech(1, 'fletching');
  for (let i = 0; i < 8; i++) {
    const tc = g.entities.find((e) => e.owner === 1 && e.type === 'towncenter');
    g.addUnit(1, 'swordsman', tc.x + 60, tc.y + 60);
  }
  g.time = 900;
  let uni = null;
  for (let s = 0; s < 240 && !(uni && Object.keys(p.techs).some((t) => S.TECHS[t].at === 'university')); s++) {
    rich(p);
    run(g, 1);
    uni = g.entities.find((e) => e.owner === 1 && e.type === 'university' && e.complete);
  }
  assert.ok(uni, 'built a University');
  assert.ok(Object.keys(p.techs).some((t) => S.TECHS[t].at === 'university') || uni.research, 'researches there');
});

test('the AI gets Fortifications at the University, building one for it', () => {
  const g = new S.Game({ seed: 3, ai: [false, true] });
  const p = g.players[1];
  rich(p);
  for (const t of ['mill', 'barracks', 'blacksmith']) place(g, 1, t);
  p.techs.siegecraft = true;
  for (let i = 0; i < 12; i++) g.addUnitNear(1, 'peasant', g.entities.find((e) => e.owner === 1 && e.type === 'towncenter').x, g.entities.find((e) => e.owner === 1 && e.type === 'towncenter').y + 4 * S.TILE);
  g.time = 730;
  for (let s = 0; s < 400 && !p.techs.fortifications; s++) { rich(p); run(g, 1); }
  assert.ok(p.techs.fortifications, 'researched Fortifications');
});

test('a saved game keeps University research and building health', () => {
  const g = new S.Game({ seed: 3, ai: [false, false] });
  g.finishTech(0, 'masonry');
  const h = place(g, 0, 'house');
  const g2 = S.decodeGame(S.encodeGame(g));
  const h2 = g2.byId.get(h.id);
  assert.strictEqual(h2.maxHp, h.maxHp);
  assert.strictEqual(g2.buildingArmor(h2), S.BUILDINGS.house.armor + 1);
});

test('a save from before Scholarship keeps the right to build a University', () => {
  const g = new S.Game({ seed: 3, ai: [false, false] });
  place(g, 0, 'university');
  const g2 = S.decodeGame(S.encodeGame(g));
  assert.ok(g2.players[0].techs.scholarship);
  assert.ok(!g2.players[1].techs.scholarship);
});
