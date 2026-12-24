'use strict';
// The leader taking shelter in a Town Center or Castle.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const run = (g, seconds) => { for (let i = 0; i < seconds * 20; i++) g.step(); };
const leaderOf = (g, pid) => g.entities.find((e) => e.owner === pid && e.type === 'leader');
const tcOf = (g, pid) => g.entities.find((e) => e.owner === pid && e.type === 'towncenter');

test('the leader rides into the Town Center, is out of reach, heals, and comes out again', () => {
  const g = new S.Game({ seed: 4, ai: [false, false] });
  const ld = leaderOf(g, 0), tc = tcOf(g, 0);
  assert.strictEqual(g.cmdSmart(0, [ld], tc.x, tc.y, tc), 'shelter');
  run(g, 10);
  assert.strictEqual(ld.inside, tc.id);
  assert.strictEqual(tc.guest, ld.id);
  assert.ok(g.events.some((e) => e.type === 'sheltered'));

  // Enemies next to the building cannot find or hit the leader.
  const foe = g.addUnit(1, 'manatarms', tc.x, tc.y1 + 20);
  assert.ok(g.findEnemy(foe, 10 * S.TILE) !== ld);
  g.cmdAttack([foe], ld);
  ld.hp = 100;
  run(g, 1);
  assert.notStrictEqual(foe.order && foe.order.target, ld);
  assert.ok(ld.hp > 100 + S.UNITS.leader.regen * 0.9, 'heals fast inside');

  g.cmdLeave(tc);
  assert.ok(!ld.inside && !tc.guest);
  assert.ok(ld.x < tc.x0 || ld.x > tc.x1 || ld.y < tc.y0 || ld.y > tc.y1, 'stands outside the walls');
});

test('only your own finished Town Center or Castle takes your leader, one at a time', () => {
  const g = new S.Game({ seed: 4, ai: [false, false] });
  const ld = leaderOf(g, 0);
  assert.ok(!g.canShelter(ld, tcOf(g, 1)), 'not an enemy building');
  const house = g.addBuilding(0, 'house', 5, 5, true);
  assert.ok(!g.canShelter(ld, house), 'not a house');
  const tc = tcOf(g, 0);
  tc.complete = false;
  assert.ok(!g.canShelter(ld, tc), 'not a foundation');
  tc.complete = true;
  assert.ok(g.canShelter(ld, tc));
  assert.ok(!g.canShelter(g.entities.find((e) => e.owner === 0 && e.type === 'peasant'), tc), 'villagers do not shelter');
});

test('the building shoots more arrows with the leader inside', () => {
  const g = new S.Game({ seed: 4, ai: [false, false] });
  const ld = leaderOf(g, 0), tc = tcOf(g, 0);
  g.cmdShelter([ld], tc);
  run(g, 10);
  assert.strictEqual(ld.inside, tc.id);
  g.addUnit(1, 'spearman', tc.x, tc.y1 + 3 * S.TILE);
  g.projectiles.length = 0;
  for (let i = 0; i < 20 && !g.projectiles.length; i++) g.step();
  assert.strictEqual(g.projectiles.length, S.BUILDINGS.towncenter.attack.arrows + S.SHELTER_ARROWS);
});

test('when the building falls the leader is thrown out alive', () => {
  const g = new S.Game({ seed: 4, ai: [false, false] });
  const ld = leaderOf(g, 0), tc = tcOf(g, 0);
  g.cmdShelter([ld], tc);
  run(g, 10);
  const foe = g.addUnit(1, 'manatarms', tc.x, tc.y1 + 20);
  g.applyDamage(foe, tc, tc.hp + 1);
  assert.ok(tc.dead);
  assert.ok(!ld.dead && !ld.inside);
  assert.ok(!g.players[0].defeated);
  assert.ok(g.events.some((e) => e.type === 'unsheltered' && e.forced));
  run(g, 1);
  assert.ok(g.findEnemy(foe, 20 * S.TILE), 'can be hunted again');
});

test('the snapshot carries who shelters where', () => {
  const g = new S.Game({ seed: 4, ai: [false, false] });
  const ld = leaderOf(g, 0), tc = tcOf(g, 0);
  g.cmdShelter([ld], tc);
  run(g, 10);
  const snap = S.makeSnapshot(g);
  assert.strictEqual(snap.e.find((d) => d.i === ld.id).in, tc.id);
  assert.strictEqual(snap.e.find((d) => d.i === tc.id).gs, ld.id);
});

test('an AI leader shelters when enemies close in, and comes out once it is quiet', () => {
  const g = new S.Game({ seed: 4, ai: [false, true] });
  const ld = leaderOf(g, 1);
  const raiders = [];
  for (let i = 0; i < 5; i++) raiders.push(g.addUnit(0, 'manatarms', ld.x + 40 + i * 10, ld.y + 30));
  g.cmdStop(raiders);
  for (const r of raiders) r.def = { ...r.def, atk: 0 }; // they only stand there
  let inside = false;
  for (let i = 0; i < 20 * 20 && !inside; i++) { g.step(); inside = !!ld.inside; }
  assert.ok(inside, 'the AI leader took shelter');
  for (const r of raiders) g.kill(r, null);
  run(g, 40);
  assert.ok(!ld.inside && !ld.dead, 'the AI leader came back out');
});
