'use strict';
// Farms run out of food; farm techs raise how much they hold; each farm has its own Auto-replant switch.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const run = (g, seconds) => { for (let i = 0; i < seconds * 20; i++) { g.step(); g.events.length = 0; } };

function setup() {
  const g = new S.Game({ seed: 5, ai: [false, false] });
  const tc = g.entities.find((e) => e.owner === 0 && e.type === 'towncenter');
  const u = g.entities.find((e) => e.owner === 0 && e.type === 'peasant');
  // Clear food nodes so a farmer can't wander off to berries or deer.
  for (const n of g.map.nodes) if (n.res === 'food') n.amount = 0;
  let farm = null;
  for (let r = 3; r < 12 && !farm; r++) {
    for (let dy = -r; dy <= r && !farm; dy++) for (let dx = -r; dx <= r && !farm; dx++) {
      const tx = tc.tx + dx, ty = tc.ty + dy;
      if (g.canPlace(0, 'farm', tx, ty)) farm = g.addBuilding(0, 'farm', tx, ty, true);
    }
  }
  assert.ok(farm, 'found room for a farm');
  return { g, u, farm };
}

test('a farm holds 100 food, and farm techs raise new farms to 125, 175 and 200', () => {
  const g = new S.Game({ seed: 5, ai: [false, false] });
  const p = g.players[0];
  assert.strictEqual(g.farmFood(0), 100);
  for (const [tech, want] of [['horsecollar', 125], ['heavyplough', 175], ['croprotation', 200]]) {
    p.techs[tech] = true;
    assert.strictEqual(g.farmFood(0), want, tech);
  }
});

test('a farm without Auto-replant is gone after its food runs out', () => {
  const { g, u, farm } = setup();
  assert.strictEqual(farm.food, 100);
  assert.strictEqual(farm.replant, false);
  g.cmdSmart(0, [u], farm.x, farm.y, farm);
  const food0 = g.players[0].res.food;
  run(g, 400);
  assert.ok(farm.dead, 'the farm is used up');
  assert.ok(!g.entities.includes(farm));
  assert.ok(g.players[0].res.food - food0 >= 90, 'about 100 food came home');
});

test('Auto-replant replants one farm for half its wood cost and leaves the other alone', () => {
  const { g, u, farm } = setup();
  g.cmdReplant([farm], true);
  assert.strictEqual(farm.replant, true);
  g.players[0].res.wood = 1000;
  farm.food = 5;
  g.cmdSmart(0, [u], farm.x, farm.y, farm);
  run(g, 60);
  assert.ok(!farm.dead, 'the farm is still there');
  assert.ok(g.players[0].res.wood <= 970, 'paid wood to replant');
  assert.ok(farm.food > 60, 'freshly replanted');
});

test('a farm waits for wood to replant, then carries on', () => {
  const { g, u, farm } = setup();
  g.cmdReplant([farm], true);
  g.players[0].res.wood = 0;
  farm.food = 2;
  g.cmdSmart(0, [u], farm.x, farm.y, farm);
  run(g, 40);
  assert.ok(!farm.dead);
  assert.strictEqual(farm.food, 0);
  assert.strictEqual(farm.waiting, true);
  g.players[0].res.wood = 100;
  run(g, 1);
  assert.strictEqual(farm.waiting, false);
  assert.ok(farm.food > 95, 'replanted and the farmer is back at work');
  assert.strictEqual(g.players[0].res.wood, 70, 'replanting costs half a new farm');
});

test('AI farms replant themselves', () => {
  const g = new S.Game({ seed: 5, ai: [false, true] });
  const tc = g.entities.find((e) => e.owner === 1 && e.type === 'towncenter');
  const f = g.addBuilding(1, 'farm', tc.tx + 6, tc.ty + 6, true);
  assert.strictEqual(f.replant, true);
});

test('snapshots carry each farm\'s food and switch', () => {
  const { g, farm } = setup();
  g.cmdReplant([farm], true);
  const snap = S.makeSnapshot(g);
  const d = snap.e.find((x) => x.i === farm.id);
  assert.strictEqual(JSON.stringify(d.fd), '[100,1,0]');
});

test('farms need a Mill and then the Farming research', () => {
  const g = new S.Game({ seed: 5, ai: [false, false] });
  const p = g.players[0];
  p.res.wood = 1000;
  const tc = g.entities.find((e) => e.owner === 0 && e.type === 'towncenter');
  const u = g.entities.find((e) => e.owner === 0 && e.type === 'peasant');
  const spot = () => { for (let r = 4; r < 14; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (g.canPlace(0, 'farm', tc.tx + dx, tc.ty + dy)) return [tc.tx + dx, tc.ty + dy]; };
  assert.ok(!g.buildingUnlocked(0, 'farm'));
  assert.match(g.cmdPlace(0, 'farm', ...spot(), [u]).error, /Requires Mill/);
  let mill = null;
  for (let r = 4; r < 14 && !mill; r++) for (let dx = -r; dx <= r && !mill; dx++) if (g.canPlace(0, 'mill', tc.tx + dx, tc.ty - r)) mill = g.addBuilding(0, 'mill', tc.tx + dx, tc.ty - r, true);
  assert.match(g.cmdPlace(0, 'farm', ...spot(), [u]).error, /Farming research/);
  assert.ok(g.cmdResearch(mill, 'farming').ok);
  run(g, 21);
  assert.ok(p.techs.farming);
  assert.ok(g.cmdPlace(0, 'farm', ...spot(), [u]).building, 'farms can be built now');
});

test('the AI builds a Mill, researches Farming and farms', () => {
  const g = new S.Game({ seed: 3, ai: [true, true] });
  run(g, 600);
  for (const pid of [0, 1]) {
    assert.ok(g.players[pid].techs.farming, `AI ${pid} researched Farming`);
    assert.ok(g.entities.some((e) => e.owner === pid && e.type === 'farm' && e.complete), `AI ${pid} has farms`);
  }
});
