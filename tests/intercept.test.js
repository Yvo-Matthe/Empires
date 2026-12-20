'use strict';
// Armies meet, attack and join each other while they march along the roads of the world map.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const YEAR = 900; // 15 minute years
const runUntil = (w, cond, max = 600) => { for (let i = 0; i < max && !cond() && !w.s.over; i++) w.tick(1); };
// Both countries are played by people, so the computer gives no orders of its own.
const world = () => new S.World({ seed: 1, yearLen: YEAR, humans: [0, 1] });
const field = (w, units, owner, prov) => { const a = w.addArmy(owner, prov, units, false); a.general = w.newName(); return a; };

test('hostile armies marching toward each other fight where they meet on the road', () => {
  const w = world();
  const a = field(w, { spearman: 5 }, 0, 0);
  const b = field(w, { spearman: 5 }, 1, 1);
  assert.ok(w.move(0, a.id, 1).ok);
  assert.ok(w.move(1, b.id, 0).ok);
  runUntil(w, () => w.battleOf(a.id));
  const bt = w.battleOf(a.id);
  assert.ok(bt, 'a battle starts');
  assert.deepStrictEqual([...bt.field].sort(), [0, 1], 'on the road between the two provinces');
  assert.ok(a.to !== null && b.to !== null, 'both armies are still on the road');
  assert.ok(Math.abs(w.armyPos(a).x - w.armyPos(b).x) < 1, 'they stand at the same spot');
  assert.match(w.battleName(bt), /road/);
  const owner1 = w.s.provinces[1].owner;
  runUntil(w, () => !w.battle(bt.id), 60);
  assert.ok(!w.battle(bt.id), 'the battle is resolved');
  assert.strictEqual(w.s.provinces[1].owner, owner1, 'a road battle takes no province');
  const winner = [a, b].find((x) => w.army(x.id));
  assert.ok(winner, 'one army holds the road');
});

test('an army ordered to hunt a marching enemy chases it down and attacks it', () => {
  const w = world();
  const prey = field(w, { archer: 3 }, 1, 1);
  assert.ok(w.move(1, prey.id, 3).ok);
  w.tick(3); // the enemy gets a head start on the road
  const hunter = field(w, { knight: 6 }, 0, 1);
  assert.ok(w.pursue(0, hunter.id, prey.id).ok);
  assert.strictEqual(w.pace(hunter), w.pace(prey) * 1.3, 'the hunter makes a forced march');
  runUntil(w, () => w.battleOf(hunter.id) || prey.to === null);
  const bt = w.battleOf(hunter.id);
  assert.ok(bt, 'caught before the enemy reached the next province');
  assert.strictEqual(bt.attacker, hunter.id);
  assert.deepStrictEqual([...bt.field].sort(), [1, 3]);
});

test('the hunter follows its target live when the target changes course', () => {
  const w = world();
  const prey = field(w, { spearman: 2 }, 1, 6); // Greyford, far from home
  w.s.armies = w.s.armies.filter((x) => x.owner !== 2); // clear the free lords' garrisons
  assert.ok(w.move(1, prey.id, 9).ok);
  const hunter = field(w, { knight: 6 }, 0, 2); // Lancefield, linked to Greyford
  assert.ok(w.pursue(0, hunter.id, prey.id).ok);
  w.tick(4);
  assert.ok(w.move(1, prey.id, 8).ok, 'the enemy turns toward Stonebridge');
  runUntil(w, () => w.battleOf(hunter.id) || !w.army(prey.id), 900);
  const bt = w.battleOf(hunter.id);
  assert.ok(bt, 'the hunter still catches it');
  assert.strictEqual(w.army(bt.defender), prey);
});

test('troops can join a friendly army while it marches', () => {
  const w = world();
  const host = field(w, { spearman: 4 }, 0, 0);
  assert.ok(w.move(0, host.id, 2).ok);
  w.tick(2);
  const joiner = field(w, { archer: 3 }, 0, 0);
  const gold = w.s.gold[0];
  assert.ok(w.pursue(0, joiner.id, host.id).ok);
  runUntil(w, () => !w.army(joiner.id), 300);
  assert.ok(!w.army(joiner.id), 'the joining army is gone');
  assert.deepStrictEqual({ ...host.units }, { spearman: 4, archer: 3 });
  assert.ok(host.to !== null || host.prov === 2, 'the host keeps marching');
  assert.strictEqual(w.s.gold[0], gold + 150, 'the second general goes home with the fee refunded');
});

test('calling off a chase or giving a march order clears the target', () => {
  const w = world();
  const prey = field(w, { spearman: 2 }, 1, 1);
  const hunter = field(w, { knight: 3 }, 0, 0);
  assert.ok(w.pursue(0, hunter.id, prey.id).ok);
  assert.strictEqual(hunter.target, prey.id);
  w.halt(0, hunter.id);
  assert.strictEqual(hunter.target, null);
  assert.ok(w.pursue(0, hunter.id, prey.id).ok);
  w.move(0, hunter.id, 3);
  assert.strictEqual(hunter.target, null);
  assert.ok(w.pursue(1, hunter.id, prey.id).error, 'only the owner gives orders');
});

test('the computer intercepts weaker armies marching past', () => {
  const w = new S.World({ seed: 1, yearLen: YEAR, humans: [0] });
  const passer = field(w, { spearman: 2 }, 0, 12); // a small army of ours next to Valcourt
  w.s.provinces[12].owner = 0;
  assert.ok(w.move(0, passer.id, 6).ok);
  w.s.aiT = 0;
  w.tick(1);
  assert.ok(w.s.armies.some((a) => a.owner === 1 && a.target === passer.id), 'an enemy army goes after it');
});
