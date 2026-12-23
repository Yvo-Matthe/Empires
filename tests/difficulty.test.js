'use strict';
// AI difficulty: Easy hardly attacks, Medium attacks enemies it has found, Hard is aggressive.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();

test('difficulty levels scale army size and attack timing', () => {
  const { easy, normal, hard } = S.DIFFICULTY;
  assert.strictEqual(normal.name, 'Medium');
  assert.ok(easy.armyCap < normal.armyCap && normal.armyCap < hard.armyCap);
  assert.ok(easy.firstAttack > normal.firstAttack && normal.firstAttack > hard.firstAttack);
  assert.ok(easy.attackEvery > normal.attackEvery && normal.attackEvery > hard.attackEvery);
  assert.ok(!easy.towns && normal.towns && hard.towns);
  // Unknown names fall back to Medium.
  assert.strictEqual(new S.Game({ seed: 1, difficulty: '__proto__' }).difficulty, normal);
});

test('easy and medium only attack enemies they have found; hard knows everyone', () => {
  for (const [d, knows] of [['easy', false], ['normal', false], ['hard', true]]) {
    const g = new S.Game({ seed: 2, ai: [false, true], difficulty: d });
    const ai = g.ais[1];
    ai.ctx = { home: ai.home(), mine: g.entities.filter((e) => e.owner === 1) };
    const tc = g.entities.find((e) => e.owner === 0 && e.type === 'towncenter');
    assert.strictEqual(ai.canTarget(tc), knows, d);
    assert.strictEqual(!!ai.attackTarget(), knows, d);
    // Being attacked reveals the attacker.
    ai.onAttacked(ai.home(), g.entities.find((e) => e.owner === 0 && e.entity === 'unit'));
    assert.ok(ai.canTarget(tc), d);
  }
});

test('a medium AI spots an enemy unit that walks into sight', () => {
  const g = new S.Game({ seed: 2, ai: [false, true], difficulty: 'normal' });
  const ai = g.ais[1];
  const home = ai.home();
  const u = g.entities.find((e) => e.owner === 0 && e.entity === 'unit');
  u.x = home.x + 3 * S.TILE; u.y = home.y;
  g.buildGrid();
  g.time = 10;
  ai.ctx = { home, mine: g.entities.filter((e) => e.owner === 1 && !e.dead) };
  ai.discover();
  assert.deepStrictEqual([...ai.found], [0]);
});

test('campaign difficulty: an easy ruler leaves the other country alone until attacked', () => {
  const run = (difficulty) => {
    const w = new S.World({ seed: 11, humans: [0], difficulty, yearLen: 900 });
    for (let i = 0; i < 1200; i++) w.tick(1);
    return w;
  };
  const easy = run('easy'), hard = run('hard');
  const mine = (w) => w.s.provinces.filter((p) => p.owner === 0).length;
  assert.strictEqual(easy.s.difficulty, 'easy');
  assert.ok(mine(easy) > mine(hard), `easy left ${mine(easy)} provinces, hard ${mine(hard)}`);
  // Older saves without a difficulty play as Medium.
  const old = new S.World({ state: { ...easy.s, difficulty: undefined }, humans: [0] });
  assert.strictEqual(old.aiLevel, S.CAMPAIGN_DIFFICULTY.normal);
});
