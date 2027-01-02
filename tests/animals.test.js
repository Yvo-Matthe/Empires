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

test('a hunter must kill a deer or goat before getting any food from it', () => {
  for (const kind of ['deer', 'goat']) {
    const { g, beast, men } = hunt(kind, 1);
    assert.strictEqual(beast.hp, S.ANIMALS[kind].hp, `${kind} starts alive`);
    while (beast.hp > 0 && g.time < 60) {
      g.step(); g.events.length = 0;
      if (beast.hp > 0) {
        assert.strictEqual(beast.amount, S.NODE_AMOUNT[kind], 'no meat taken from a live animal');
        assert.strictEqual(men[0].carry.amount, 0, 'nothing carried yet');
      }
    }
    assert.strictEqual(beast.hp, 0, `the ${kind} is killed`);
    run(g, 5);
    assert.ok(beast.amount < S.NODE_AMOUNT[kind], 'its meat is gathered');
  }
});

test('an old save gives untouched deer their health, and leaves a carcass alone', () => {
  const g = new S.Game({ seed: 5, ai: [false, false] });
  const [fresh, eaten] = g.map.nodes.filter((n) => n.kind === 'deer');
  delete fresh.hp; delete fresh.maxHp; delete eaten.hp; delete eaten.maxHp;
  eaten.amount -= 20;
  const g2 = S.decodeGame(JSON.parse(JSON.stringify(S.encodeGame(g))));
  const find = (n) => g2.map.nodes.find((m) => m.id === n.id);
  assert.strictEqual(find(fresh).hp, S.ANIMALS.deer.hp);
  assert.strictEqual(find(eaten).hp, undefined);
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

// A game with a squad of player 0 soldiers a few tiles from an animal of a kind.
function armed(kind, type, n) {
  const g = new S.Game({ seed: 5, ai: [false, false] });
  const beast = g.map.nodes.find((m) => m.kind === kind);
  const men = [];
  for (let k = 0; k < n; k++) men.push(g.addUnit(0, type, beast.x + (k % 4 - 1.5) * 18, beast.y + 60 + Math.floor(k / 4) * 16));
  return { g, beast, men };
}

test('every kind of soldier brings down every kind of animal when ordered', () => {
  const soldiers = Object.keys(S.UNITS).filter((t) => !S.UNITS[t].worker && !S.UNITS[t].horse && !S.UNITS[t].siege && !S.UNITS[t].heal);
  for (const kind of ['deer', 'goat', 'boar', 'elephant']) {
    for (const type of soldiers) {
      const { g, beast, men } = armed(kind, type, 6);
      assert.strictEqual(g.cmdSmart(0, men, beast.x, beast.y, beast), 'attack', `${type} on ${kind}`);
      run(g, 80); // spearmen are slow against an elephant
      assert.strictEqual(beast.hp, 0, `${type} brought down the ${kind}`);
    }
  }
});

test('soldiers attack a deer only when ordered, and its meat can then be gathered', () => {
  const { g, beast, men } = armed('deer', 'swordsman', 2);
  run(g, 5);
  assert.strictEqual(beast.hp, beast.maxHp, 'left alone');
  g.cmdSmart(0, men, beast.x, beast.y, beast);
  run(g, 20);
  assert.strictEqual(beast.hp, 0);
  // A body on the ground is not attacked again.
  assert.strictEqual(g.cmdSmart(0, men, beast.x, beast.y, beast), 'gather');
  const u = g.addUnit(0, 'peasant', beast.x, beast.y + 24);
  g.cmdGather([u], beast);
  run(g, 15);
  assert.ok(beast.amount < S.NODE_AMOUNT.deer, 'meat gathered');
});

test("a catapult's stones hurt the animal it is told to shoot", () => {
  for (const kind of ['deer', 'elephant']) {
    const g = new S.Game({ seed: 5, ai: [false, false] });
    const beast = g.map.nodes.find((n) => n.kind === kind);
    const x = beast.x, y = beast.y + 6 * S.TILE;
    g.clearArea(Math.floor(x / S.TILE), Math.floor(y / S.TILE), 1);
    const cat = g.addUnit(0, 'catapult', x, y);
    g.cmdCrew([0, 1].map((k) => g.addUnit(0, 'swordsman', x - S.TILE, y + k * S.TILE)), cat);
    run(g, 3);
    assert.ok(cat.manned, 'crewed');
    g.cmdSmart(0, [cat], beast.x, beast.y, beast);
    run(g, 100); // setting up takes a while, and an elephant takes several stones
    assert.strictEqual(beast.hp, 0, `the ${kind} is down`);
  }
});
