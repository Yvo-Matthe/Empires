'use strict';
// Map resources chosen before the game: very low to very high scales every node on the map.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const total = (g, kind) => g.map.nodes.filter((n) => n.kind === kind).reduce((s, n) => s + n.amount, 0);

test('medium is the usual amount and the default', () => {
  const g = new S.Game({ seed: 4 });
  assert.strictEqual(g.resources, 'medium');
  for (const n of g.map.nodes) assert.strictEqual(n.amount, S.NODE_AMOUNT[n.kind]);
  assert.strictEqual(new S.Game({ seed: 4, resources: 'nonsense' }).resources, 'medium');
});

test('every level scales every kind of resource on the map', () => {
  const base = new S.Game({ seed: 4 });
  for (const [key, lvl] of Object.entries(S.RESOURCE_LEVELS)) {
    const g = new S.Game({ seed: 4, resources: key });
    assert.strictEqual(g.map.nodes.length, base.map.nodes.length, 'same map, same nodes');
    for (const kind of Object.keys(S.NODE_AMOUNT)) {
      const want = total(base, kind) * lvl.scale;
      assert.ok(Math.abs(total(g, kind) - want) <= g.map.nodes.length, `${key} ${kind}`);
    }
  }
  const poor = new S.Game({ seed: 4, resources: 'verylow' }), rich = new S.Game({ seed: 4, resources: 'veryhigh' });
  assert.ok(total(rich, 'gold') >= total(poor, 'gold') * 15);
});

test('a realm map is scaled too', () => {
  const base = new S.Game({ seed: 9, realm: { size: 256 } });
  const rich = new S.Game({ seed: 9, realm: { size: 256 }, resources: 'high' });
  assert.strictEqual(total(rich, 'tree'), total(base, 'tree') * 2);
});

test('deer on a poor map still graze until hunted', () => {
  const g = new S.Game({ seed: 4, resources: 'verylow' });
  const deer = g.map.nodes.filter((n) => n.kind === 'deer');
  const start = deer.map((n) => `${n.tx},${n.ty}`).join();
  for (let i = 0; i < 20 * 60; i++) g.step();
  assert.notStrictEqual(deer.map((n) => `${n.tx},${n.ty}`).join(), start, 'some deer moved');
});

test('the AI plays a very poor map without trouble, and the setting survives a save', () => {
  const g = new S.Game({ seed: 5, ai: [true, true], resources: 'verylow' });
  for (let i = 0; i < 20 * 120; i++) g.step();
  const back = S.decodeGame(S.encodeGame(g));
  assert.strictEqual(back.resources, 'verylow');
  const n = back.map.nodes.find((x) => x.kind === 'gold' && x.amount > 0);
  assert.ok(n.full === Math.round(S.NODE_AMOUNT.gold * 0.25));
});
