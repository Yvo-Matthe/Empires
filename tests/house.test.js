'use strict';
// Villagers going into a House: 5 make it a Big House (10 population), 10 more a Town Center.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const run = (g, seconds) => { for (let i = 0; i < seconds * 20; i++) g.step(); };
const tcOf = (g, pid) => g.entities.find((e) => e.owner === pid && e.type === 'towncenter');
const villagers = (g, pid) => g.entities.filter((e) => e.owner === pid && e.type === 'peasant' && !e.dead);
// A finished House with room around it for a Town Center, near the player's Town Center.
function house(g, pid = 0) {
  const tc = tcOf(g, pid);
  for (let r = 7; r < 20; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    if (g.canPlace(pid, 'towncenter', tc.tx + dx - 1, tc.ty + dy - 1)) return g.addBuilding(pid, 'house', tc.tx + dx, tc.ty + dy, true);
  }
  throw new Error('no room for a house');
}
function addVillagers(g, b, n, pid = 0) {
  return Array.from({ length: n }, (_, i) => g.addUnit(pid, 'peasant', b.x + (i % 5) * 20 - 40, b.y + 90 + Math.floor(i / 5) * 20));
}

test('5 villagers make a House a Big House, 10 more make it a Town Center; they are used up', () => {
  const g = new S.Game({ seed: 4, ai: [false, false] });
  const p = g.players[0];
  const h = house(g);
  const tcs = () => g.entities.filter((e) => e.owner === 0 && e.type === 'towncenter' && !e.dead).length;
  run(g, 0.1);
  const cap0 = p.popCap;
  const five = addVillagers(g, h, 5);
  const before = villagers(g, 0).length;
  assert.strictEqual(g.cmdSmart(0, five, h.x, h.y, h), 'staff');
  run(g, 10);
  assert.strictEqual(h.staff.length, 5, 'all five are inside');
  assert.strictEqual(h.type, 'house', 'still a house while they work');
  run(g, 16);
  assert.strictEqual(h.type, 'bighouse');
  assert.ok(five.every((u) => !g.byId.get(u.id)), 'the five are gone');
  assert.strictEqual(villagers(g, 0).length, before - 5);
  assert.strictEqual(p.popCap, cap0 + 5, 'a Big House supports 10 instead of 5');
  assert.strictEqual(p.stats.lost, 0, 'used up, not lost');

  // Call workers sends the nearest villagers; it takes ten.
  const ten = addVillagers(g, h, 10);
  const r = g.cmdCallStaff(h);
  assert.ok(r.ok);
  run(g, 15);
  assert.strictEqual(h.staff.length, 10);
  run(g, 41);
  assert.strictEqual(h.type, 'towncenter');
  assert.strictEqual(h.size, 4);
  assert.strictEqual(tcs(), 2);
  assert.ok(ten.every((u) => !g.byId.get(u.id)));
  // It works as a real Town Center: trains villagers.
  p.res.food = 500;
  assert.ok(g.cmdTrain(h, 'peasant', true).ok);
  const n = villagers(g, 0).length;
  run(g, 30);
  assert.strictEqual(villagers(g, 0).length, n + 1);
});

test('villagers sent out again stay villagers and the house stays a house', () => {
  const g = new S.Game({ seed: 5, ai: [false, false] });
  const h = house(g);
  const v = addVillagers(g, h, 3);
  g.cmdSmart(0, v, h.x, h.y, h);
  run(g, 10);
  assert.strictEqual(h.staff.length, 3);
  g.cmdReleaseStaff(h);
  run(g, 20);
  assert.strictEqual(h.type, 'house');
  assert.ok(v.every((u) => g.byId.get(u.id) && !u.inside));
});

test('a Big House with no room around it cannot become a Town Center', () => {
  const g = new S.Game({ seed: 6, ai: [false, false] });
  const h = house(g);
  g.reshapeBuilding(h, 'bighouse', h.tx, h.ty);
  // Fence it in with houses on every side.
  for (const [dx, dy] of [[-2, -2], [0, -2], [2, -2], [-2, 0], [2, 0], [-2, 2], [0, 2], [2, 2]]) g.addBuilding(0, 'house', h.tx + dx, h.ty + dy, true);
  assert.strictEqual(g.upgradeSpot(h), null);
  assert.ok(/no room/i.test(g.cmdCallStaff(h).error));
});

test('a house being upgraded survives a save and load', () => {
  const g = new S.Game({ seed: 4, ai: [false, false], realm: { size: 256 } });
  const tc = tcOf(g, 0);
  let h = null;
  for (let r = 7; r < 30 && !h; r++) for (let d = -r; d <= r && !h; d++) {
    if (g.canPlace(0, 'towncenter', tc.tx + d - 1, tc.ty + r - 1)) h = g.addBuilding(0, 'house', tc.tx + d, tc.ty + r, true);
  }
  g.reshapeBuilding(h, 'bighouse', h.tx, h.ty);
  g.cmdSmart(0, addVillagers(g, h, 10), h.x, h.y, h);
  run(g, 25);
  assert.strictEqual(h.staff.length, 10);
  const copy = S.decodeGame(JSON.parse(JSON.stringify(S.encodeGame(g))));
  const h2 = copy.byId.get(h.id);
  assert.strictEqual(h2.type, 'bighouse');
  assert.strictEqual(h2.staff.length, 10);
  run(copy, 45);
  assert.strictEqual(h2.type, 'towncenter');
});

test('the AI grows a second Town Center out of a house when it has villagers to spare', () => {
  const g = new S.Game({ seed: 4, ai: [false, true] });
  const p = g.players[1];
  const h = house(g, 1);
  p.res.food = 5000;
  addVillagers(g, h, 40, 1);
  run(g, 150);
  assert.ok(g.entities.filter((e) => e.owner === 1 && e.type === 'towncenter' && !e.dead).length >= 2, 'the AI has two Town Centers');
});

test("a Big House and a grown Town Center never go past the player's own max population", () => {
  const g = new S.Game({ seed: 6, ai: [false, false], maxPop: [15, 200] });
  const a = house(g, 0), b = house(g, 1);
  g.reshapeBuilding(a, 'bighouse', a.tx, a.ty);
  g.reshapeBuilding(b, 'bighouse', b.tx, b.ty);
  g.updatePop();
  assert.strictEqual(g.players[0].popCap, 15); // Town Center 10 + Big House 10, cut to 15
  assert.strictEqual(g.players[1].popCap, 20);
  for (const h of [a, b]) { const spot = g.upgradeSpot(h); g.reshapeBuilding(h, 'towncenter', spot[0], spot[1]); }
  g.updatePop();
  assert.strictEqual(g.players[0].popCap, 15);
  assert.strictEqual(g.players[1].popCap, 2 * S.BUILDINGS.towncenter.pop);
});
