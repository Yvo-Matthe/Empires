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
  assert.deepStrictEqual([...g.researchable(mill)].sort(), ['farming', 'foraging', 'husbandry'], 'Horse Collar needs Farming');
  p.techs.farming = true;
  assert.deepStrictEqual([...g.researchable(mill)].sort(), ['foraging', 'horsecollar', 'husbandry'], 'Heavy Plough needs Horse Collar');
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

const paddockGame = () => {
  const g = new S.Game({ seed: 5, ai: [false, false] });
  const p = g.players[0];
  for (const r in p.res) p.res[r] = 2000;
  const tc = g.entities.find((e) => e.owner === 0 && e.type === 'towncenter');
  const paddock = g.addBuilding(0, 'paddock', tc.tx + 6, tc.ty, true);
  for (const t in S.UNLOCK_TECHS) p.techs[t] = true; // every horse and soldier researched
  // A Paddock breeds only with two workers inside, and horses need room in the population.
  for (const f of [true, false]) {
    const w = g.addUnit(0, 'peasant', paddock.x, paddock.y);
    w.female = f; w.inside = paddock.id; paddock.staff.push(w.id);
  }
  for (const dx of [-8, -5]) g.addBuilding(0, 'house', tc.tx + dx, tc.ty + 7, true);
  g.updatePop();
  return { g, p, tc, paddock };
};

test('horses are units bred at the paddock, and riders add their speed, hp and armour', () => {
  const { g, p, paddock } = paddockGame();
  const pop = p.pop;
  for (const h of ['lighthorse', 'mediumhorse', 'heavyhorse']) assert.ok(g.cmdTrain(paddock, h).ok);
  run(g, 70);
  const horses = g.entities.filter((e) => e.owner === 0 && e.def.horse);
  assert.strictEqual(horses.length, 3);
  assert.strictEqual(p.pop, pop + 3, 'each horse takes 1 population');
  const v = villager(g);
  g.cmdSmart(0, [v], horses[0].x, horses[0].y, horses[0]);
  run(g, 20);
  assert.ok(v.mount);
  g.updatePop();
  assert.strictEqual(p.pop, pop + 3, 'a rider and horse take 2, the same as on their own');
  const [l, m, h] = ['lighthorse', 'mediumhorse', 'heavyhorse'].map((t) => S.UNITS[t]);
  assert.ok(l.speed > m.speed && m.speed > h.speed, 'light is fastest');
  assert.ok(l.armor < m.armor && m.armor < h.armor, 'heavy has the most armour');
  const foot = g.unitDef(0, 'spearman', null), rider = g.unitDef(0, 'spearman', 'heavyhorse');
  assert.strictEqual(rider.hp, foot.hp + h.hp);
  assert.strictEqual(rider.armor, foot.armor + h.armor);
  assert.ok(rider.tags.includes('cavalry') && !rider.tags.includes('infantry'));
});

test('a villager mounts a horse, cannot build mounted, hauls, and dismounts again', () => {
  const { g, p, paddock, tc } = paddockGame();
  g.cmdTrain(paddock, 'mediumhorse');
  run(g, 23);
  const horse = g.entities.find((e) => e.type === 'mediumhorse');
  const v = villager(g);
  const footSpeed = v.def.speed;
  assert.strictEqual(g.cmdSmart(0, [v], horse.x, horse.y, horse), 'mount');
  run(g, 20);
  assert.strictEqual(v.mount, 'mediumhorse');
  assert.ok(horse.dead && !g.byId.has(horse.id), 'the horse is now ridden');
  assert.ok(v.def.speed > footSpeed);
  assert.strictEqual(v.maxHp, S.UNITS.peasant.hp + S.UNITS.mediumhorse.hp);
  // Mounted villagers do not build.
  const r = g.cmdPlace(0, 'house', tc.tx + 6, tc.ty + 6, [v]);
  assert.match(r.error, /Dismount/);
  const tree = g.findGatherTarget(v, 'wood', v.x, v.y, 40 * S.TILE, false);
  g.cmdHaul([v], tree);
  assert.strictEqual(v.order.type, 'haul', 'a rider can haul');
  g.cmdDismount([v]);
  assert.strictEqual(v.mount, null);
  assert.strictEqual(v.maxHp, S.UNITS.peasant.hp);
  const again = g.entities.find((e) => e.type === 'mediumhorse' && !e.dead);
  assert.ok(again, 'the horse stands next to the villager again');
  assert.ok(Math.hypot(again.x - v.x, again.y - v.y) < 3 * S.TILE);
});

test('a mounted hauler takes loads from gatherers so they work more', () => {
  const wood = (haul) => {
    const { g, p, paddock } = paddockGame();
    p.res.wood = 0;
    const vs = g.entities.filter((e) => e.owner === 0 && e.type === 'peasant');
    const tree = g.findGatherTarget(vs[1], 'wood', vs[1].x, vs[1].y, 40 * S.TILE);
    if (haul) {
      g.cmdTrain(paddock, 'lighthorse');
      run(g, 16);
      const horse = g.entities.find((e) => e.type === 'lighthorse');
      g.cmdSmart(0, [vs[0]], horse.x, horse.y, horse);
      run(g, 15);
      assert.strictEqual(vs[0].mount, 'lighthorse');
      g.cmdHaul([vs[0]], tree);
    }
    g.cmdGather(vs.slice(1, 4), tree);
    run(g, 180);
    return p.res.wood;
  };
  const alone = wood(false), hauled = wood(true);
  assert.ok(hauled > alone * 1.15, `with a hauler ${hauled} wood, without ${alone}`);
});

test('knights leave the stable on foot, tougher than a man-at-arms, and ride once given a horse', () => {
  const { g, tc } = paddockGame();
  const stable = g.addBuilding(0, 'stable', tc.tx - 6, tc.ty, true);
  g.addBuilding(0, 'house', tc.tx, tc.ty + 6, true);
  assert.ok(!g.cmdTrain(stable, 'knight').error);
  // Every soldier is trained from a man: put one inside the Stable.
  const man = g.addUnit(0, 'peasant', stable.x, stable.y);
  man.female = false;
  man.inside = stable.id;
  stable.recruits.push(man.id);
  run(g, 19);
  const k = g.entities.find((e) => e.type === 'knight');
  assert.ok(k, 'a knight was trained');
  assert.strictEqual(k.mount, null, 'no horse yet');
  assert.ok(k.def.tags.includes('infantry'));
  const maa = g.unitDef(1, 'manatarms'), kn = g.unitDef(1, 'knight');
  assert.ok(kn.hp > maa.hp && kn.atk > maa.atk && kn.armor > maa.armor);
  const h = g.addUnit(0, 'mediumhorse', k.x + 20, k.y);
  g.cmdMount([k], h);
  run(g, 3);
  assert.strictEqual(k.mount, 'mediumhorse');
  assert.ok(k.def.tags.includes('cavalry'));
  const snap = JSON.parse(JSON.stringify(S.makeSnapshot(g)));
  assert.strictEqual(snap.e.find((e) => e.i === k.id).mt, 'mediumhorse');
  g.cmdDismount([k]);
  assert.ok(g.entities.some((e) => e.type === 'mediumhorse'), 'the knight can get off and leave the horse');
});

test('only the leader starts in the saddle: paladins also leave on foot', () => {
  const g = new S.Game({ seed: 3, empires: ['aldermark', 'valmont'] });
  const p = g.addUnit(0, 'paladin', 100, 100);
  assert.strictEqual(p.mount, null);
  const leader = g.entities.find((e) => e.type === 'leader');
  assert.ok(leader.def.tags.includes('cavalry'));
});

test('a castle rally point on heavy horses puts new paladins straight in the saddle', () => {
  const { g, tc } = paddockGame();
  g.players[0].empire = S.EMPIRES.aldermark;
  g.defCache.clear();
  g.addBuilding(0, 'stable', tc.tx - 6, tc.ty, true);
  const castle = g.addBuilding(0, 'castle', tc.tx - 6, tc.ty + 6, true);
  for (let i = 0; i < 3; i++) g.addBuilding(0, 'house', tc.tx + i * 2, tc.ty + 8, true);
  const h1 = g.addUnit(0, 'heavyhorse', castle.x + 4 * S.TILE, castle.y);
  g.addUnit(0, 'heavyhorse', castle.x + 4 * S.TILE, castle.y + 20);
  g.cmdRally(castle, h1.x, h1.y, h1);
  assert.ok(!g.cmdTrain(castle, 'paladin').error);
  assert.ok(!g.cmdTrain(castle, 'paladin').error);
  // Castle soldiers come from men who walk in.
  const men = g.entities.filter((e) => e.owner === 0 && e.type === 'peasant' && !e.female).slice(0, 2);
  g.cmdSmart(0, men, castle.x, castle.y, castle);
  run(g, 90);
  const pals = g.entities.filter((e) => e.type === 'paladin' && !e.dead);
  assert.strictEqual(pals.length, 2);
  assert.strictEqual(pals.map((u) => u.mount).join(), 'heavyhorse,heavyhorse');
  assert.strictEqual(g.entities.filter((e) => e.type === 'heavyhorse' && !e.dead).length, 0);
});

test('a mounted villager hunts deer from the saddle but gets off the horse to gather anything else', () => {
  const { g, paddock } = paddockGame();
  g.cmdTrain(paddock, 'lighthorse');
  run(g, 16);
  const horse = g.entities.find((e) => e.type === 'lighthorse');
  const v = villager(g);
  g.cmdSmart(0, [v], horse.x, horse.y, horse);
  run(g, 15);
  assert.strictEqual(v.mount, 'lighthorse');
  const deer = g.map.nodes.filter((n) => n.kind === 'deer').sort((a, b) => Math.hypot(a.x - v.x, a.y - v.y) - Math.hypot(b.x - v.x, b.y - v.y))[0];
  g.cmdGather([v], deer);
  assert.strictEqual(v.mount, 'lighthorse', 'still riding');
  assert.strictEqual(v.order.type, 'gather');
  let most = 0;
  for (let i = 0; i < 20 * 60; i++) { g.step(); g.events.length = 0; most = Math.max(most, v.carry.amount); }
  assert.ok(most > 10, `a rider carries more meat (${most})`);
  assert.strictEqual(v.mount, 'lighthorse');
  const tree = g.findGatherTarget(v, 'wood', v.x, v.y, 40 * S.TILE, false);
  g.cmdGather([v], tree);
  assert.strictEqual(v.mount, null, 'dismounts to chop wood');
  assert.strictEqual(v.order.type, 'gather');
  assert.ok(g.entities.some((e) => e.type === 'lighthorse' && !e.dead), 'the horse waits nearby');
});

test('right-clicking a gatherer with a mounted villager hauls for it', () => {
  const { g, paddock } = paddockGame();
  g.cmdTrain(paddock, 'mediumhorse');
  run(g, 23);
  const horse = g.entities.find((e) => e.type === 'mediumhorse');
  const [rider, worker] = g.entities.filter((e) => e.owner === 0 && e.type === 'peasant');
  g.cmdSmart(0, [rider], horse.x, horse.y, horse);
  run(g, 15);
  const tree = g.findGatherTarget(worker, 'wood', worker.x, worker.y, 40 * S.TILE);
  g.cmdGather([worker], tree);
  assert.strictEqual(g.cmdSmart(0, [rider], worker.x, worker.y, worker), 'haul');
  assert.strictEqual(rider.order.type, 'haul');
  assert.strictEqual(rider.order.target, tree);
  assert.strictEqual(rider.mount, 'mediumhorse');
});

test('gatherers shoved aside by passing soldiers get back to work on their own', () => {
  // Soldiers keep marching through villagers chopping at the edge of a wood. A shove can leave
  // a villager where the straight line back to its tree runs into another tree; it used to walk
  // on the spot there forever until the player gave the order again.
  for (const seed of [2, 3, 7]) {
    const g = new S.Game({ seed, ai: [false, false] });
    const tc = g.entities.find((e) => e.owner === 0 && e.type === 'towncenter');
    const vs = [], ss = [];
    for (let i = 0; i < 12; i++) vs.push(g.addUnit(0, 'peasant', tc.x + 70, tc.y + 70));
    for (let i = 0; i < 16; i++) ss.push(g.addUnit(0, 'spearman', tc.x + 70, tc.y - 70));
    const near = (k) => g.map.nodes.filter((n) => n.kind === k).sort((a, b) => Math.hypot(a.x - tc.x, a.y - tc.y) - Math.hypot(b.x - tc.x, b.y - tc.y))[0];
    g.cmdGather(vs.slice(0, 8), near('tree'));
    g.cmdGather(vs.slice(8), near('gold'));
    const still = new Map();
    let rnd = 7;
    for (let i = 0; i < 20 * 300; i++) {
      if (i % 60 === 0) {
        const v = vs[(i / 60) % vs.length];
        rnd = (rnd * 16807) % 2147483647;
        const ox = (rnd % 200) - 100, oy = ((rnd >> 8) % 200) - 100;
        g.cmdMove(ss, v.x + ox, v.y + oy);
      }
      g.step();
      g.events.length = 0;
      for (const v of vs) {
        assert.ok(v.order, `villager ${v.id} stopped working (seed ${seed})`);
        const key = `${v.carry.amount}|${v.order.type}|${Math.round(v.x / 8)},${Math.round(v.y / 8)}`;
        const s = still.get(v.id) || { key: '', t: 0 };
        if (s.key === key) s.t++; else { s.key = key; s.t = 0; }
        still.set(v.id, s);
        assert.ok(s.t < 20 * 15, `villager ${v.id} stuck at ${Math.round(v.x)},${Math.round(v.y)} (seed ${seed})`);
      }
    }
  }
});

test('a Paddock or Siege Workshop produces nothing until two villagers work inside', () => {
  const g = new S.Game({ seed: 5, ai: [false, false] });
  const p = g.players[0];
  for (const r in p.res) p.res[r] = 2000;
  const tc = g.entities.find((e) => e.owner === 0 && e.type === 'towncenter');
  g.addBuilding(0, 'house', tc.tx - 6, tc.ty + 7, true);
  const paddock = g.addBuilding(0, 'paddock', tc.tx + 6, tc.ty, true);
  assert.ok(g.cmdTrain(paddock, 'lighthorse').ok);
  run(g, S.UNITS.lighthorse.time + 2);
  assert.ok(!g.entities.some((e) => e.type === 'lighthorse'), 'no workers, no horse');
  assert.strictEqual(paddock.blocked, 'staff');
  assert.strictEqual(paddock.queue[0].progress, 0);

  // One villager is not enough; men and women both work.
  const vs = g.entities.filter((e) => e.owner === 0 && e.type === 'peasant');
  const man = vs.find((v) => !v.female), woman = vs.find((v) => v.female);
  assert.strictEqual(g.cmdSmart(0, [man], paddock.x, paddock.y, paddock), 'staff');
  run(g, 25);
  assert.strictEqual(man.inside, paddock.id, 'he went inside');
  assert.strictEqual(JSON.stringify(paddock.staff), JSON.stringify([man.id]));
  run(g, 5);
  assert.strictEqual(paddock.queue[0].progress, 0, 'still waiting for a second worker');

  // Call workers fills the last seat (and only that one).
  const r = g.cmdCallStaff(paddock);
  assert.ok(r.ok && r.sent === 1, JSON.stringify(r));
  run(g, 25);
  assert.strictEqual(paddock.staff.length, 2);
  assert.ok(g.cmdCallStaff(paddock).error, 'full');
  run(g, S.UNITS.lighthorse.time + 2);
  assert.ok(g.entities.some((e) => e.type === 'lighthorse' && !e.dead), 'now the horse is bred');

  // Workers stay villagers, count as population, and come back out.
  const snap = S.makeSnapshot(g);
  assert.strictEqual(snap.e.find((d) => d.i === paddock.id).sf, 2);
  g.cmdReleaseStaff(paddock);
  assert.strictEqual(paddock.staff.length, 0);
  assert.ok(!man.inside && !woman.dead);
  g.cmdTrain(paddock, 'lighthorse');
  run(g, 3);
  assert.strictEqual(paddock.blocked, 'staff', 'without them it stops again');

  // A worker inside is thrown out alive when the building falls.
  g.cmdStaff([man], paddock);
  run(g, 25);
  assert.strictEqual(man.inside, paddock.id);
  g.kill(paddock, null);
  run(g, 0.1);
  assert.ok(!man.dead && !man.inside, 'the worker survives');

  const ws = g.addBuilding(0, 'siegeworkshop', tc.tx - 8, tc.ty - 8, true);
  assert.strictEqual(S.BUILDINGS.siegeworkshop.staff, 2);
  p.techs.catapults = true;
  assert.ok(g.cmdTrain(ws, 'catapult').ok);
  run(g, 2);
  assert.strictEqual(ws.blocked, 'staff');
});
