'use strict';
// The Blacksmith researches better weapons and armour for melee soldiers, archers and horses.
// Each empire has its own research there, pays less or more for some, and lacks one.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const run = (g, seconds) => { for (let i = 0; i < seconds * 20; i++) { g.step(); g.events.length = 0; } };

function smithFor(g, pid) {
  const tc = g.entities.find((e) => e.owner === pid && e.type === 'towncenter');
  for (let r = 4; r < 14; r++) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (g.canPlace(pid, 'blacksmith', tc.tx + dx, tc.ty + dy)) return g.addBuilding(pid, 'blacksmith', tc.tx + dx, tc.ty + dy, true);
    }
  }
  throw new Error('no room for a blacksmith');
}
const rich = (p) => { for (const r of S.RESOURCES) p.res[r] = 5000; };

test('the Blacksmith needs a Barracks and offers each empire its own research', () => {
  const g = new S.Game({ seed: 3, ai: [false, false] });
  assert.ok(g.lockReason(0, 'blacksmith').includes('Barracks'));
  const a = smithFor(g, 0), v = smithFor(g, 1);
  const first = ['forging', 'scalemail', 'fletching', 'paddedjacket', 'horseshoes', 'barding'];
  assert.deepStrictEqual([...g.researchable(a)].sort(), [...first].sort());
  assert.deepStrictEqual([...g.researchable(v)].sort(), [...first].sort());
  g.players[0].techs.forging = true; g.players[0].techs.fletching = true;
  g.players[1].techs.forging = true; g.players[1].techs.fletching = true;
  assert.ok(g.researchable(a).includes('knightlyorders') && !g.researchable(a).includes('yewbows'));
  assert.ok(g.researchable(v).includes('yewbows') && !g.researchable(v).includes('knightlyorders'));
  // Aldermark never gets Bodkin Arrows; Valmont never gets Plate Barding.
  assert.ok(!g.researchable(a).includes('bodkin') && g.researchable(v).includes('bodkin'));
  g.players[0].techs.barding = true; g.players[1].techs.barding = true;
  assert.ok(g.researchable(a).includes('platebarding') && !g.researchable(v).includes('platebarding'));
  // Aldermark pays less for melee research and more for archer research; Valmont the other way round.
  assert.deepStrictEqual({ ...g.techCost(0, 'forging') }, { food: 80, iron: 40 });
  assert.deepStrictEqual({ ...g.techCost(1, 'forging') }, { food: 100, iron: 50 });
  assert.deepStrictEqual({ ...g.techCost(0, 'fletching') }, { food: 120, wood: 60, gold: 30 });
  assert.deepStrictEqual({ ...g.techCost(1, 'fletching') }, { food: 80, wood: 40, gold: 20 });
});

test('research raises the stats of soldiers already in the field and of new ones', () => {
  const g = new S.Game({ seed: 3, ai: [false, false] });
  const p = g.players[0];
  rich(p);
  const b = smithFor(g, 0);
  const man = g.addUnit(0, 'manatarms', b.x, b.y + 80);
  const archer = g.addUnit(0, 'archer', b.x, b.y + 80);
  const horse = g.addUnit(0, 'heavyhorse', b.x, b.y + 80);
  const sgt = g.addUnit(0, 'manatarmssgt', b.x, b.y + 80);
  const v = g.entities.find((e) => e.owner === 0 && e.type === 'peasant');
  const base = { man: { ...man.def }, archer: { ...archer.def }, horse: { ...horse.def }, sgt: { ...sgt.def }, v: { ...v.def } };
  const food = p.res.food;
  assert.ok(g.cmdResearch(b, 'forging').ok);
  assert.strictEqual(p.res.food, food - 80, 'Aldermark paid its lower price');
  run(g, 31);
  assert.ok(p.techs.forging);
  assert.strictEqual(man.def.atk, base.man.atk + 1);
  assert.strictEqual(sgt.def.atk, base.sgt.atk + 1, 'sergeants count as their soldiers');
  assert.strictEqual(archer.def.atk, base.archer.atk, 'melee research leaves archers alone');
  assert.strictEqual(v.def.atk, base.v.atk, 'villagers are no soldiers');
  for (const t of ['scalemail', 'chainmail', 'paddedjacket', 'barding', 'platebarding', 'horseshoes']) g.finishTech(0, t);
  assert.strictEqual(man.def.armor, base.man.armor + 2);
  assert.strictEqual(archer.def.armor, base.archer.armor + 1);
  assert.strictEqual(horse.def.armor, base.horse.armor + 3);
  assert.ok(Math.abs(horse.def.speed - base.horse.speed * 1.1) < 1e-9);
  // A knight on a barded heavy horse gets the barding too.
  const k = g.unitDef(0, 'knight', 'heavyhorse');
  assert.strictEqual(k.armor, S.UNITS.knight.armor + 2 + S.UNITS.heavyhorse.armor + 3);
  const kn = g.unitDef(0, 'knight').atk;
  g.finishTech(0, 'knightlyorders');
  assert.strictEqual(g.unitDef(0, 'knight').atk, kn + 2);
  assert.strictEqual(g.unitDef(0, 'paladinsgt').armor, g.unitDef(0, 'paladin').armor + 1);
  // Cancelling gives back what was paid.
  const iron = p.res.iron;
  assert.ok(g.cmdResearch(b, 'ironcasting').ok);
  g.cmdCancelResearch(b);
  assert.strictEqual(p.res.iron, iron);
});

test("Valmont's Yew Longbows add range to archers and longbowmen", () => {
  const g = new S.Game({ seed: 3, ai: [false, false] });
  const r = g.unitDef(1, 'longbowman').range, a = g.unitDef(1, 'archer').range;
  g.finishTech(1, 'fletching');
  g.finishTech(1, 'yewbows');
  assert.strictEqual(g.unitDef(1, 'longbowman').range, r + 1);
  assert.strictEqual(g.unitDef(1, 'archer').range, a + 1);
  assert.strictEqual(g.unitDef(1, 'archer').atk, S.UNITS.archer.atk + 2);
});
