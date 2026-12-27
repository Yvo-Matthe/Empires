'use strict';
// Men and women villagers, and men enlisting at the Barracks to become soldiers.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const run = (g, seconds) => { for (let i = 0; i < seconds * 20; i++) g.step(); };
const tcOf = (g, pid) => g.entities.find((e) => e.owner === pid && e.type === 'towncenter');
const villagers = (g, pid, female) => g.entities.filter((e) => e.owner === pid && e.type === 'peasant' && !e.dead && !!e.female === female);
// A finished Barracks somewhere near the player's Town Center.
function barracks(g, pid = 0) {
  const tc = tcOf(g, pid);
  for (let r = 6; r < 20; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    if (g.canPlace(pid, 'barracks', tc.tx + dx, tc.ty + dy)) return g.addBuilding(pid, 'barracks', tc.tx + dx, tc.ty + dy, true);
  }
  throw new Error('no room for a barracks');
}

test('the Town Center trains a man or a woman, and a man costs more', () => {
  const g = new S.Game({ seed: 4, ai: [false, false] });
  const tc = tcOf(g, 0), p = g.players[0];
  p.res.food = 1000;
  const men = villagers(g, 0, false).length, women = villagers(g, 0, true).length;
  assert.ok(g.cmdTrain(tc, 'peasant', false).ok);
  assert.strictEqual(p.res.food, 1000 - S.MAN_COST.food);
  assert.ok(g.cmdTrain(tc, 'peasant', true).ok);
  assert.strictEqual(p.res.food, 1000 - S.MAN_COST.food - S.UNITS.peasant.cost.food);
  assert.ok(S.MAN_COST.food > S.UNITS.peasant.cost.food);
  run(g, 25);
  assert.strictEqual(villagers(g, 0, false).length, men + 1);
  assert.strictEqual(villagers(g, 0, true).length, women + 1);
  // Cancelling refunds what was paid.
  g.cmdTrain(tc, 'peasant', false);
  g.cmdCancel(tc, 0);
  assert.strictEqual(p.res.food, 1000 - S.MAN_COST.food - S.UNITS.peasant.cost.food);
});

test('a man enlists at the Barracks and comes out a soldier; women cannot', () => {
  const g = new S.Game({ seed: 4, ai: [false, false] });
  const b = barracks(g), p = g.players[0];
  p.res.gold = p.res.iron = p.res.food = 500;
  p.techs.swordsmen = true;
  const man = villagers(g, 0, false)[0], woman = villagers(g, 0, true)[0];
  assert.ok(!g.canEnlist(woman, b), 'women do not enlist');
  assert.ok(g.cmdTrain(b, 'swordsman').ok);
  run(g, 20);
  assert.strictEqual(g.entities.filter((e) => e.owner === 0 && e.type === 'swordsman').length, 0, 'no soldier without a man');
  assert.strictEqual(b.blocked, 'men');

  g.cmdSmart(0, [man, woman], b.x, b.y, b);
  assert.strictEqual(man.order.type, 'enlist');
  assert.notStrictEqual(woman.order && woman.order.type, 'enlist');
  const popBefore = p.pop;
  run(g, 40);
  assert.ok(man.dead, 'the man became the soldier');
  assert.strictEqual(g.entities.filter((e) => e.owner === 0 && e.type === 'swordsman').length, 1);
  g.updatePop();
  assert.strictEqual(p.pop, popBefore, 'the soldier takes his place in the population');
  assert.strictEqual(p.stats.lost, 0, 'enlisting is not a loss');
});

test('Call men sends men to fill the queue, and recruits can be sent back out', () => {
  const g = new S.Game({ seed: 4, ai: [false, false] });
  const b = barracks(g), p = g.players[0];
  p.res.wood = 500;
  assert.ok(g.cmdCallMen(b).error, 'nothing queued yet');
  g.cmdTrain(b, 'spearman');
  g.cmdTrain(b, 'spearman');
  assert.ok(g.cmdCallMen(b).ok);
  assert.strictEqual(g.entities.filter((u) => u.order && u.order.type === 'enlist').length, 2);
  assert.ok(g.cmdCallMen(b).error, 'enough men already on their way');
  run(g, 70);
  assert.strictEqual(g.entities.filter((e) => e.owner === 0 && e.type === 'spearman').length, 2);

  // A man waiting inside with nothing queued can be sent back out.
  const man = g.addUnit(0, 'peasant', b.x, b.y1 + 2 * S.TILE);
  man.female = false;
  g.cmdEnlist([man], b);
  run(g, 30);
  assert.strictEqual(man.inside, b.id);
  g.cmdReleaseRecruits(b);
  assert.ok(!man.inside && !b.recruits.length);
  assert.ok(man.y > b.y1 || man.y < b.y0 || man.x < b.x0 || man.x > b.x1, 'he stands outside');

  // If the Barracks falls, the men inside get out alive.
  g.cmdEnlist([man], b);
  run(g, 30);
  g.kill(b, null);
  assert.ok(!man.dead && !man.inside);
});

test('the AI raises Barracks soldiers from its own men', () => {
  const g = new S.Game({ seed: 3, ai: [true, true], difficulty: 'normal' });
  let raised = 0;
  const spawn = g.spawnFrom.bind(g);
  g.spawnFrom = (b, type, q) => { if (b.owner === 1 && b.type === 'barracks') raised++; return spawn(b, type, q); };
  run(g, 900);
  assert.ok(raised >= 3, `AI trained ${raised} barracks soldiers`);
  const women = villagers(g, 1, true).length, men = villagers(g, 1, false).length;
  assert.ok(men + women >= 8, 'AI keeps a workforce');
});

test('every soldier building trains from men: Archery Range and Castle too', () => {
  const g = new S.Game({ seed: 4, ai: [false, false] });
  const p = g.players[0];
  for (const r in p.res) p.res[r] = 2000;
  for (const t in S.UNLOCK_TECHS) p.techs[t] = true;
  const tc = tcOf(g, 0);
  for (const type of ['archeryrange', 'castle']) {
    let b = null;
    for (let r = 6; r < 24 && !b; r++) for (let dy = -r; dy <= r && !b; dy++) for (let dx = -r; dx <= r && !b; dx++) {
      if (g.canPlace(0, type, tc.tx + dx, tc.ty + dy)) b = g.addBuilding(0, type, tc.tx + dx, tc.ty + dy, true);
    }
    assert.ok(S.BUILDINGS[type].enlist, type + ' takes men');
    const unit = g.trainable(b)[0];
    assert.ok(g.cmdTrain(b, unit).ok);
    run(g, 30);
    assert.strictEqual(b.blocked, 'men', type + ' waits for a man');
    const man = g.addUnit(0, 'peasant', b.x, b.y1 + 2 * S.TILE);
    man.female = false;
    g.cmdSmart(0, [man], b.x, b.y, b);
    run(g, 45);
    assert.ok(man.dead, 'the man became a ' + unit);
    assert.strictEqual(g.entities.filter((e) => e.owner === 0 && e.type === unit).length, 1);
  }
  // Horses and catapults are not men.
  assert.ok(!S.BUILDINGS.stable.enlist && !S.BUILDINGS.siegeworkshop.enlist);
  assert.ok(S.BUILDINGS.barracks.trains.includes('knight'), 'knights come from the Barracks');
});

test('a building queues up to QUEUE_MAX units, then says the queue is full', () => {
  const g = new S.Game({ seed: 4, ai: [false, false] });
  const tc = tcOf(g, 0);
  g.players[0].res.food = 100000;
  for (let i = 0; i < S.QUEUE_MAX; i++) assert.ok(g.cmdTrain(tc, 'peasant', true).ok, `unit ${i + 1} queues`);
  assert.strictEqual(S.QUEUE_MAX, 10);
  assert.strictEqual(tc.queue.length, 10);
  assert.strictEqual(g.cmdTrain(tc, 'peasant', true).error, 'Queue is full');
});
