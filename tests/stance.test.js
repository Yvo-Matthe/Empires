'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const T = S.TILE;

// A bare patch of ground with nothing on it but what the test puts there.
function arena() {
  const g = new S.Game({ seed: 3, ai: [false, false], start: { men: 0, women: 0 } });
  for (const e of g.entities) if (e.entity === 'unit') { e.dead = true; g.byId.delete(e.id); }
  g.removeDead();
  for (const n of g.map.nodes) n.dead = true;
  g.map.block.fill(0);
  g.occupied.fill(0);
  g.checkVictory = () => {};
  return g;
}
const at = (g, pid, type, tx, ty) => g.addUnit(pid, type, (tx + 0.5) * T, (ty + 0.5) * T);
const run = (g, seconds) => { for (let t = 0; t < seconds; t += S.TICK) g.step(); };
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) / T;
const MID = 48;

test('every new unit is cautious', () => {
  const g = arena();
  for (const type of ['peasant', 'swordsman', 'archer', 'leader', 'lighthorse', 'catapult']) assert.equal(at(g, 0, type, MID, MID).stance, 'cautious', type);
});

test('how far a soldier goes for an enemy depends on his mode', () => {
  for (const [stance, attacks] of [['evasive', false], ['cautious', false], ['aggressive', true]]) {
    const g = arena();
    const me = at(g, 0, 'swordsman', MID, MID);
    at(g, 1, 'peasant', MID + 6, MID); // in sight, not close
    g.cmdStance([me], stance);
    run(g, 1.2);
    assert.equal(!!me.order && me.order.type === 'attack', attacks, stance);
  }
  const g = arena();
  const me = at(g, 0, 'swordsman', MID, MID);
  at(g, 1, 'peasant', MID + 3, MID);
  run(g, 1.2);
  assert.equal(me.order && me.order.type, 'attack', 'cautious attacks what is close');
});

test('a cautious soldier gives up a chase sooner than an aggressive one', () => {
  const far = {};
  for (const stance of ['cautious', 'aggressive']) {
    const g = arena();
    const me = at(g, 0, 'swordsman', MID - 20, MID), prey = at(g, 1, 'peasant', MID - 17, MID);
    prey.maxHp = prey.hp = 100000;
    g.cmdStance([me], stance);
    run(g, 1);
    g.cmdMove([prey], (MID + 20) * T, (MID + 0.5) * T);
    const from = me.x;
    far[stance] = 0;
    for (let t = 0; t < 25; t += S.TICK) { g.step(); far[stance] = Math.max(far[stance], (me.x - from) / T); }
  }
  assert.ok(far.cautious < 7, `cautious went ${far.cautious}`);
  assert.ok(far.aggressive > far.cautious + 5, `aggressive went ${far.aggressive}`);
});

test('an evasive unit backs away and does not strike back', () => {
  const g = arena();
  const me = at(g, 0, 'swordsman', MID, MID), foe = at(g, 1, 'swordsman', MID + 2, MID);
  g.cmdStance([me], 'evasive');
  g.cmdStance([foe], 'evasive');
  g.cmdStance([foe], 'cautious');
  g.cmdStop([foe]);
  const before = gap(me, foe), hp = foe.hp;
  foe.def = { ...foe.def, speed: 0 };
  run(g, 3);
  assert.ok(gap(me, foe) > before + 2);
  assert.equal(foe.hp, hp);
});

test('an evasive unit still walks where it is sent, past enemies', () => {
  const g = arena();
  const me = at(g, 0, 'swordsman', MID - 8, MID);
  at(g, 1, 'peasant', MID, MID + 1);
  g.cmdStance([me], 'evasive');
  g.cmdMove([me], (MID + 8.5) * T, (MID + 0.5) * T, true);
  run(g, 12);
  assert.ok(Math.abs(me.x / T - (MID + 8.5)) < 1.5, `ended at ${me.x / T}`);
});

test('villagers: cautious keeps working, evasive flees and returns, aggressive fights', () => {
  for (const stance of ['cautious', 'evasive', 'aggressive']) {
    const g = arena();
    const v = at(g, 0, 'peasant', MID, MID);
    const site = g.addBuilding(0, 'house', MID + 1, MID);
    g.cmdStance([v], stance);
    g.cmdBuild([v], site);
    const foe = at(g, 1, 'peasant', MID - 1, MID);
    g.applyDamage(foe, v, 1);
    if (stance === 'cautious') assert.equal(v.order.type, 'build');
    if (stance === 'aggressive') { assert.equal(v.order.type, 'attack'); assert.equal(v.order.resume.type, 'build'); }
    if (stance === 'evasive') { assert.equal(v.order.type, 'move'); assert.equal(v.order.resume.type, 'build'); }
    g.kill(foe, v);
    run(g, 6);
    assert.ok(site.progress > 0, `${stance} went back to building`);
  }
});

test('switching to evasive breaks off a fight the soldier picked himself', () => {
  const g = arena();
  const me = at(g, 0, 'swordsman', MID, MID);
  at(g, 1, 'peasant', MID + 3, MID);
  run(g, 1.2);
  assert.equal(me.order.type, 'attack');
  g.cmdStance([me], 'evasive');
  assert.equal(me.order, null);
});

test('the mode survives a save and reaches multiplayer clients', () => {
  const g = arena();
  const me = at(g, 0, 'swordsman', MID, MID);
  g.cmdStance([me], 'aggressive');
  delete g.checkVictory; // the arena's stand-in is a function, which cannot be saved
  assert.equal(S.decodeGame(S.encodeGame(g)).byId.get(me.id).stance, 'aggressive');
  assert.equal(S.makeSnapshot(g).e.find((d) => d.i === me.id).st, 'aggressive');
});
