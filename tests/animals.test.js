'use strict';
// Goats, boars and elephants walk about like deer. Boars and elephants fight back: one hunter
// dies against an elephant, a group of five brings it down.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const run = (g, seconds) => { for (let i = 0; i < seconds * 20; i++) { g.step(); g.events.length = 0; } };

// A fresh game with n villagers of player 0 standing next to the nearest animal of a kind.
function hunt(kind, n, seed = 5) {
  const g = new S.Game({ seed, ai: [false, false] });
  const home = g.entities.find((e) => e.owner === 0 && e.type === 'towncenter');
  const beast = g.map.nodes.filter((m) => m.kind === kind).sort((a, b) => Math.hypot(a.x - home.x, a.y - home.y) - Math.hypot(b.x - home.x, b.y - home.y))[0];
  assert.ok(beast, `a ${kind} on the map`);
  const men = [];
  for (let k = 0; k < n; k++) {
    const u = g.addUnit(0, 'peasant', beast.x + (k % 3 - 1) * 20, beast.y + 24 + Math.floor(k / 3) * 14);
    men.push(u);
  }
  g.cmdGather(men, beast);
  return { g, beast, men };
}

test('every kind of animal is on the map and wanders', () => {
  const g = new S.Game({ seed: 5, ai: [false, false] });
  for (const kind of ['deer', 'goat', 'boar', 'elephant']) assert.ok(g.map.nodes.some((n) => n.kind === kind), `${kind} on the map`);
  const herd = g.herd().filter((n) => n.kind !== 'deer');
  const start = new Map(herd.map((n) => [n, [n.tx, n.ty]]));
  run(g, 90);
  const moved = herd.filter((n) => n.tx !== start.get(n)[0] || n.ty !== start.get(n)[1]);
  assert.ok(moved.length >= herd.length / 2, `${moved.length} of ${herd.length} animals moved`);
});

test('hunters never go for a live boar or elephant on their own', () => {
  const g = new S.Game({ seed: 5, ai: [false, false] });
  const el = g.map.nodes.find((n) => n.kind === 'elephant');
  const u = g.addUnit(0, 'peasant', el.x, el.y + 30);
  const t = g.findGatherTarget(u, 'food', el.x, el.y, 6 * S.TILE);
  assert.ok(!t || !g.dangerous(t), 'picked something harmless');
});

test('a lone hunter is killed by an elephant', () => {
  const { g, beast, men } = hunt('elephant', 1);
  run(g, 40);
  assert.ok(men[0].dead, 'the hunter died');
  assert.ok(beast.hp > 0, 'the elephant still stands');
});

test('five hunters bring an elephant down and gather its meat', () => {
  const { g, beast, men } = hunt('elephant', 5);
  run(g, 30);
  assert.strictEqual(beast.hp, 0, 'the elephant is down');
  const alive = men.filter((u) => !u.dead).length;
  assert.ok(alive >= 4, `${alive} of 5 hunters still alive`);
  const food = g.players[0].res.food;
  run(g, 60);
  assert.ok(beast.amount < S.NODE_AMOUNT.elephant, 'its meat is being gathered');
  assert.ok(g.players[0].res.food > food, 'food came in');
});

test('one hunter can kill a boar but gets hurt', () => {
  const { g, beast, men } = hunt('boar', 1);
  run(g, 30);
  assert.strictEqual(beast.hp, 0, 'the boar is down');
  assert.ok(!men[0].dead && men[0].hp < men[0].maxHp, `hunter hurt (${men[0].hp})`);
});

test('soldiers can attack an elephant', () => {
  const g = new S.Game({ seed: 5, ai: [false, false] });
  const el = g.map.nodes.find((n) => n.kind === 'elephant');
  const men = [0, 1, 2, 3].map((k) => g.addUnit(0, 'swordsman', el.x + (k - 1.5) * 18, el.y + 26));
  assert.strictEqual(g.cmdSmart(0, men, el.x, el.y, el), 'attack');
  run(g, 30);
  assert.strictEqual(el.hp, 0, 'the elephant is down');
});

test('a hurt elephant is saved and loaded with its health', () => {
  const { g, beast } = hunt('elephant', 2);
  run(g, 4);
  const hp = beast.hp;
  assert.ok(hp < beast.maxHp);
  const g2 = S.decodeGame(JSON.parse(JSON.stringify(S.encodeGame(g))));
  const b2 = g2.map.nodes.find((n) => n.id === beast.id);
  assert.strictEqual(b2.hp, hp);
});

test('a hurt boar or elephant stands its ground instead of wandering off', () => {
  const g = new S.Game({ seed: 5, ai: [false, false] });
  const hurt = g.herd().filter((n) => n.kind === 'boar' || n.kind === 'elephant');
  assert.ok(hurt.length, 'boars or elephants on the map');
  for (const n of hurt) n.hp = n.maxHp - 1;
  const start = new Map(hurt.map((n) => [n, [n.tx, n.ty]]));
  run(g, 90);
  const moved = hurt.filter((n) => n.tx !== start.get(n)[0] || n.ty !== start.get(n)[1]);
  assert.strictEqual(moved.length, 0, `${moved.length} hurt animals walked away`);
});
