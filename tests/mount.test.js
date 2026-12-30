'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();

test('a rider gives up on a walled-in horse without searching for it every tick', () => {
  const g = new S.Game({ seed: 5, ai: [false, false] });
  const u = g.entities.find((e) => e.entity === 'unit' && e.owner === 0 && e.type === 'peasant');
  const h = g.addUnit(0, 'lighthorse', u.x + 40 * S.TILE, u.y);
  const hx = Math.floor(h.x / S.TILE), hy = Math.floor(h.y / S.TILE);
  for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
    if (Math.max(Math.abs(x), Math.abs(y)) === 2) g.map.block[(hy + y) * g.map.w + hx + x] = 1;
  }
  let searches = 0;
  const find = g.pathToEntity;
  g.pathToEntity = function (a, b) { if (a === u) searches++; return find.call(this, a, b); };
  g.cmdMount([u], h);
  for (let i = 0; i < 20 * 90 && u.order; i++) g.step();
  assert.strictEqual(u.order, null, 'gave up');
  assert.ok(searches <= 16, `${searches} path searches`);
});
