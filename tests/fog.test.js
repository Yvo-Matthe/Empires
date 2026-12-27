'use strict';
// Fog of war chosen before the game: explore (classic), everything visible, or total darkness.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const sum = (a) => a.reduce((n, v) => n + v, 0);
const enemyKing = (g) => g.entities.find((e) => e.type === 'leader' && e.owner === 1);

test('explore: only the land around your people is known at the start', () => {
  const g = new S.Game({ seed: 4 });
  assert.strictEqual(g.fog, 'explore');
  const n = g.map.w * g.map.h;
  assert.ok(sum(g.visible) > 0 && sum(g.visible) < n / 4);
  assert.ok(!g.isVisible(enemyKing(g)));
});

test('everything visible: the whole map and the enemy king are seen', () => {
  const g = new S.Game({ seed: 4, fog: 'reveal' });
  const n = g.map.w * g.map.h;
  for (let i = 0; i < 40; i++) g.step();
  g.computeVision();
  assert.strictEqual(sum(g.visible), n);
  assert.strictEqual(sum(g.explored), n);
  assert.ok(g.isVisible(enemyKing(g)));
});

test('total darkness: ground you walked away from is forgotten again', () => {
  const g = new S.Game({ seed: 4, fog: 'dark' });
  const mine = g.entities.filter((e) => e.owner === 0);
  const seen = sum(g.explored);
  assert.strictEqual(seen, sum(g.visible));
  // Remember a tile in sight, then take everybody away from it.
  const i = g.visible.indexOf(1);
  for (const e of mine) e.dead = true;
  g.computeVision();
  assert.strictEqual(g.explored[i], 0);
  assert.strictEqual(sum(g.explored), 0);

  // The classic fog keeps it.
  const c = new S.Game({ seed: 4 });
  const j = c.visible.indexOf(1);
  for (const e of c.entities) if (e.owner === 0) e.dead = true;
  c.computeVision();
  assert.strictEqual(c.explored[j], 1);
});

test('an unknown fog setting falls back to explore', () => {
  assert.strictEqual(new S.Game({ seed: 1, fog: 'bogus' }).fog, 'explore');
  assert.strictEqual(S.cleanFog(undefined), 'explore');
});
