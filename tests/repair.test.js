'use strict';
// Villagers repair damaged buildings, paid in the building's own resources.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const run = (g, seconds) => { for (let i = 0; i < seconds * 20; i++) { g.step(); g.events.length = 0; } };
const setup = () => {
  const g = new S.Game({ seed: 1, empires: ['aldermark', 'valmont'], ai: [false, false] });
  const p = g.players[0];
  const vs = g.entities.filter((e) => e.owner === 0 && e.type === 'peasant').slice(0, 2);
  return { g, p, vs };
};

test('repairing a House costs wood, a Castle stone and gold, at half the build cost for a full repair', () => {
  const { g } = setup();
  const house = { owner: 0, type: 'house', maxHp: S.BUILDINGS.house.hp };
  const full = g.repairCost(house, house.maxHp);
  assert.deepStrictEqual(Object.keys(full), ['wood']);
  assert.strictEqual(full.wood, g.buildingCost(0, 'house').wood * S.REPAIR_COST);
  const castle = { owner: 0, type: 'castle', maxHp: S.BUILDINGS.castle.hp };
  const c = g.repairCost(castle, castle.maxHp);
  assert.ok(c.stone > 0 && c.gold > 0 && !c.wood);
});

test('villagers repair a damaged Town Center and pay for it', () => {
  const { g, p, vs } = setup();
  const tc = g.entities.find((e) => e.owner === 0 && e.type === 'towncenter');
  tc.hp = 1000;
  p.res.wood = 1000; p.res.stone = 1000;
  g.cmdBuild(vs, tc);
  run(g, 20);
  const healed = tc.hp - 1000;
  assert.ok(healed > 300, `repaired ${healed}`);
  const cost = g.repairCost(tc, healed);
  assert.ok(Math.abs(1000 - p.res.wood - cost.wood) < 0.01, 'wood paid');
  assert.ok(Math.abs(1000 - p.res.stone - cost.stone) < 0.01, 'stone paid');
});

test('without the resources the repair waits, and goes on once they arrive', () => {
  const { g, p, vs } = setup();
  const tc = g.entities.find((e) => e.owner === 0 && e.type === 'towncenter');
  tc.hp = 1000;
  p.res.stone = 0; p.res.wood = 1000;
  g.cmdBuild(vs, tc);
  run(g, 15);
  assert.strictEqual(tc.hp, 1000, 'no stone, no repair');
  assert.ok(vs.every((u) => u.order && u.order.type === 'build'), 'they wait at the building');
  p.res.stone = 500;
  run(g, 5);
  assert.ok(tc.hp > 1000, 'repair resumes');
});
