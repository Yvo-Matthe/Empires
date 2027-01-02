'use strict';
// The Church and its Priests: healers who never fight.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const run = (g, seconds) => { for (let i = 0; i < seconds * 20; i++) { g.step(); g.events.length = 0; } };
const tcOf = (g, pid) => g.entities.find((e) => e.owner === pid && e.type === 'towncenter');
function place(g, pid, type) {
  const tc = tcOf(g, pid);
  for (let r = 6; r < 24; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    if (g.canPlace(pid, type, tc.tx + dx, tc.ty + dy)) return g.addBuilding(pid, type, tc.tx + dx, tc.ty + dy, true);
  }
  return null;
}
function setup() {
  const g = new S.Game({ seed: 4, ai: [false, false] });
  for (const r in g.players[0].res) g.players[0].res[r] = 5000;
  const tc = tcOf(g, 0);
  const add = (type, dx, dy, pid = 0) => g.addUnit(pid, type, tc.x + dx * S.TILE, tc.y + dy * S.TILE);
  return { g, add };
}

test('the Church needs a Blacksmith and Theology, and turns a man into a Priest', () => {
  const { g, add } = setup();
  assert.match(g.lockReason(0, 'church'), /Requires Blacksmith and Theology research/);
  place(g, 0, 'blacksmith');
  assert.match(g.lockReason(0, 'church'), /Requires Theology research at the University/);
  const uni = place(g, 0, 'university');
  assert.ok(g.cmdResearch(uni, 'theology').ok);
  run(g, 41);
  assert.strictEqual(g.lockReason(0, 'church'), '');
  const church = place(g, 0, 'church');
  assert.deepStrictEqual([...g.trainable(church)], ['priest']);
  assert.ok(g.cmdTrain(church, 'priest').ok);
  const man = add('peasant', 0, 5);
  man.female = false;
  g.cmdEnlist([man], church);
  run(g, 60);
  assert.ok(g.entities.some((e) => e.type === 'priest' && e.owner === 0), 'a priest came out');
});

test('an idle priest heals the wounded, but not himself, enemies or catapults', () => {
  const { g, add } = setup();
  const priest = add('priest', 0, 5), hurt = add('spearman', 3, 5), foe = add('spearman', -3, 5, 1), cat = add('catapult', 0, 8);
  foe.stance = hurt.stance = 'evasive';
  priest.hp = 20; hurt.hp = 20; cat.hp = 50; foe.hp = 20;
  assert.ok(!g.canHeal(priest, foe) && !g.canHeal(priest, cat) && !g.canHeal(priest, priest));
  run(g, 5);
  assert.ok(hurt.hp > 30, `healed to ${hurt.hp}`);
  assert.strictEqual(priest.hp, 20);
  assert.ok(cat.hp <= 50);
  run(g, 20);
  assert.strictEqual(hurt.hp, hurt.maxHp);
});

test('a priest can be told whom to heal, and never attacks', () => {
  const { g, add } = setup();
  const priest = add('priest', 0, 5), far = add('peasant', 12, 5);
  far.hp = 5;
  assert.strictEqual(g.cmdSmart(0, [priest], far.x, far.y, far), 'heal');
  run(g, 25);
  assert.strictEqual(far.hp, far.maxHp);
  const foe = add('peasant', 14, 5, 1);
  foe.stance = 'evasive';
  priest.stance = 'aggressive';
  g.cmdAttack([priest], foe);
  assert.strictEqual(priest.order.type, 'attackMove');
  run(g, 15);
  assert.strictEqual(foe.hp, foe.maxHp, 'no blow struck');
});

test('a marching priest stops to heal, then marches on; he can be discharged', () => {
  const { g, add } = setup();
  const priest = add('priest', 0, 5), hurt = add('spearman', 5, 6);
  hurt.hp = 40;
  const goal = { x: priest.x + 14 * S.TILE, y: priest.y };
  g.cmdMove([priest], goal.x, goal.y, true);
  run(g, 40);
  assert.strictEqual(hurt.hp, hurt.maxHp);
  assert.ok(Math.hypot(priest.x - goal.x, priest.y - goal.y) < 2 * S.TILE, 'arrived');
  place(g, 0, 'church');
  assert.strictEqual(g.cmdRetrain([priest]).length, 0, 'no fighting skill to retrain');
  assert.strictEqual(g.cmdDischarge([priest]).length, 1);
});
