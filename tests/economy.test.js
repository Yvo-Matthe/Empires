'use strict';
// The villager economy: resources, hunting, fishing, techs and the market.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const run = (g, seconds) => { for (let i = 0; i < seconds * 20; i++) { g.step(); g.events.length = 0; } };
const villager = (g, pid = 0) => g.entities.find((e) => e.owner === pid && e.type === 'peasant');

test('every base has iron, deer and the classic resources nearby', () => {
  for (const seed of [1, 2, 3, 42]) {
    const g = new S.Game({ seed, empires: ['aldermark', 'valmont', 'aldermark', 'valmont'], ai: [false, false, false, false] });
    for (const p of g.players) {
      const tc = g.entities.find((e) => e.owner === p.id && e.type === 'towncenter');
      for (const kind of ['iron', 'deer', 'gold', 'stone', 'berries', 'tree']) {
        assert.ok(g.map.nodes.some((n) => n.kind === kind && Math.hypot(n.x - tc.x, n.y - tc.y) < 16 * S.TILE), `${kind} near player ${p.id} (seed ${seed})`);
      }
      assert.strictEqual(p.res.iron, 50);
    }
  }
});

test('fish shoals sit on water next to land', () => {
  let fish = 0;
  for (const seed of [1, 2, 3, 42, 1234]) {
    const m = S.generateMap(seed);
    for (const n of m.nodes.filter((n) => n.kind === 'fish')) {
      fish++;
      assert.strictEqual(m.terrain[n.ty * S.MAP_W + n.tx], 1, 'fish are in water');
      assert.ok([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => m.terrain[(n.ty + dy) * S.MAP_W + n.tx + dx] !== 1), 'next to the shore');
    }
  }
  assert.ok(fish > 0, 'some maps have fish');
});

test('villagers mine iron and hunt deer', () => {
  for (const [kind, res] of [['iron', 'iron'], ['deer', 'food']]) {
    const g = new S.Game({ seed: 5, ai: [false, false] });
    const u = villager(g);
    const node = g.findGatherTarget(u, res, u.x, u.y, 40 * S.TILE) && g.map.nodes.filter((n) => n.kind === kind)
      .sort((a, b) => Math.hypot(a.x - u.x, a.y - u.y) - Math.hypot(b.x - u.x, b.y - u.y))[0];
    const before = g.players[0].res[res];
    g.cmdGather([u], node);
    run(g, 120);
    assert.ok(g.players[0].res[res] > before + 15, `${kind}: ${res} went from ${before} to ${g.players[0].res[res]}`);
  }
});

test('a fisher gathers from the shore and the water stays water', () => {
  let g, node;
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 42, 1234]) {
    g = new S.Game({ seed, ai: [false, false] });
    const tc = g.entities.find((e) => e.owner === 0 && e.type === 'towncenter');
    node = g.map.nodes.filter((n) => n.kind === 'fish').sort((a, b) => Math.hypot(a.x - tc.x, a.y - tc.y) - Math.hypot(b.x - tc.x, b.y - tc.y))[0];
    if (node) break;
  }
  assert.ok(node, 'a map with fish');
  node.amount = 8;
  const u = villager(g);
  g.cmdGather([u], node);
  run(g, 240);
  assert.ok(node.dead, 'the shoal was fished out');
  assert.strictEqual(g.map.block[node.ty * S.MAP_W + node.tx], 1, 'still water');
});

test('techs cost resources, speed up gathering and carry more', () => {
  const g = new S.Game({ seed: 5, ai: [false, false] });
  const p = g.players[0];
  p.res.food = p.res.wood = 1000;
  const tc = g.entities.find((e) => e.owner === 0 && e.type === 'towncenter');
  const mill = g.addBuilding(0, 'mill', tc.tx + 6, tc.ty, true);
  assert.deepStrictEqual([...g.researchable(mill)].sort(), ['foraging', 'horsecollar'], 'Heavy Plough needs Horse Collar');
  const farm = g.gatherRate(0, 'farm');
  assert.ok(g.cmdResearch(mill, 'horsecollar').ok);
  assert.strictEqual(p.res.food, 925);
  assert.ok(g.cmdResearch(mill, 'foraging').error, 'one research at a time');
  run(g, 26);
  assert.ok(p.techs.horsecollar);
  assert.ok(Math.abs(g.gatherRate(0, 'farm') - farm * 1.15) < 1e-9);
  assert.ok(g.researchable(mill).includes('heavyplough'));

  const speed = villager(g).def.speed;
  assert.ok(g.cmdResearch(tc, 'handcarts').ok);
  run(g, 41);
  assert.strictEqual(g.carryCap(0), S_CARRY + 5);
  assert.ok(Math.abs(villager(g).def.speed - speed * 1.1) < 1e-9, 'existing villagers get faster');
  assert.ok(g.cmdResearch(tc, 'handcarts').error, 'cannot research twice');

  // Cancelling refunds the full cost.
  const camp = g.addBuilding(0, 'lumbercamp', tc.tx - 6, tc.ty, true);
  const wood = p.res.wood;
  g.cmdResearch(camp, 'fellingaxes');
  g.cmdCancelResearch(camp);
  assert.strictEqual(p.res.wood, wood);
});
const S_CARRY = 10;

test('the market moves prices and lets them recover', () => {
  const g = new S.Game({ seed: 5, ai: [false, false] });
  const p = g.players[0];
  const tc = g.entities.find((e) => e.owner === 0 && e.type === 'towncenter');
  const market = g.addBuilding(0, 'market', tc.tx + 6, tc.ty + 6, true);
  p.res.gold = 1000; p.res.wood = 300;
  const price = g.market.iron;
  assert.ok(g.cmdTrade(0, market, 'iron', 'buy').ok);
  assert.strictEqual(p.res.iron, 150);
  assert.strictEqual(p.res.gold, 1000 - price);
  assert.ok(g.market.iron > price, 'buying raises the price');
  const gold = p.res.gold, sell = g.sellPrice('wood');
  assert.ok(g.cmdTrade(0, market, 'wood', 'sell').ok);
  assert.strictEqual(p.res.gold, gold + sell);
  assert.ok(g.market.wood < S.MARKET.base.wood, 'selling lowers the price');
  assert.ok(g.cmdTrade(0, market, 'gold', 'buy').error, 'gold is the currency, not a good');
  assert.ok(g.cmdTrade(0, market, '__proto__', 'buy').error);
  assert.ok(g.cmdTrade(1, market, 'wood', 'sell').error, 'only the owner trades at a market');
  run(g, 60);
  assert.strictEqual(g.market.wood, S.MARKET.base.wood);
  assert.strictEqual(g.market.iron, S.MARKET.base.iron);
});

test('snapshots carry techs, research and market prices', () => {
  const g = new S.Game({ seed: 5, ai: [false, false] });
  const tc = g.entities.find((e) => e.owner === 0 && e.type === 'towncenter');
  g.players[0].techs.fellingaxes = true;
  g.players[0].res.wood = 1000;
  g.cmdResearch(tc, 'handcarts');
  g.market.food = 140;
  const snap = JSON.parse(JSON.stringify(S.makeSnapshot(g)));
  assert.deepStrictEqual(snap.pl[0].tk, ['fellingaxes']);
  assert.strictEqual(snap.e.find((e) => e.i === tc.id).rs[0], 'handcarts');
  assert.strictEqual(snap.mk.food, 140);
});

test('a paddock breeds three kinds of horse and cavalry needs the right one', () => {
  const g = new S.Game({ seed: 5, ai: [false, false] });
  const p = g.players[0];
  p.res.food = p.res.gold = p.res.iron = 2000;
  const tc = g.entities.find((e) => e.owner === 0 && e.type === 'towncenter');
  const paddock = g.addBuilding(0, 'paddock', tc.tx + 6, tc.ty, true);
  const stable = g.addBuilding(0, 'stable', tc.tx - 6, tc.ty, true);
  g.addBuilding(0, 'house', tc.tx, tc.ty + 6, true);
  assert.match(g.cmdTrain(stable, 'knight').error, /medium horse/);
  for (const h of ['lighthorse', 'mediumhorse', 'heavyhorse']) assert.ok(g.cmdBreed(paddock, h).ok);
  assert.strictEqual(p.res.food, 2000 - 40 - 60 - 80);
  g.cmdCancelBreed(paddock, 2);
  assert.strictEqual(p.res.food, 2000 - 40 - 60, 'cancelling refunds');
  run(g, 40);
  assert.strictEqual(p.res.lighthorse, 1);
  assert.strictEqual(p.res.mediumhorse, 1);
  assert.strictEqual(p.res.heavyhorse, 0);
  assert.ok(g.cmdTrain(stable, 'knight').ok);
  assert.strictEqual(p.res.mediumhorse, 0, 'the knight takes its horse');
  assert.match(g.cmdTrain(stable, 'lancer').error, /heavy horse/);
  // Light horses are fastest, heavy horses carry the most armour.
  const [l, m, h] = ['lightcav', 'knight', 'lancer'].map((t) => S.UNITS[t]);
  assert.ok(l.speed > m.speed && m.speed > h.speed);
  assert.ok(l.armor < m.armor && m.armor < h.armor);
});

test('snapshots carry horses and the breeding queue', () => {
  const g = new S.Game({ seed: 5, ai: [false, false] });
  const tc = g.entities.find((e) => e.owner === 0 && e.type === 'towncenter');
  const paddock = g.addBuilding(0, 'paddock', tc.tx + 6, tc.ty, true);
  g.players[0].res.heavyhorse = 2;
  g.cmdBreed(paddock, 'lighthorse');
  const snap = JSON.parse(JSON.stringify(S.makeSnapshot(g)));
  assert.strictEqual(snap.pl[0].r.heavyhorse, 2);
  assert.strictEqual(snap.e.find((e) => e.i === paddock.id).bq[0][0], 'lighthorse');
});
