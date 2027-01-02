'use strict';
// Right-drag facing: units end up (or stay) turned the way the arrow points.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const run = (g, seconds) => { for (let i = 0; i < seconds * 20; i++) g.step(); };
function quiet() {
  const g = new S.Game({ seed: 4, ai: [false, false] });
  const tc = g.entities.find((e) => e.owner === 0 && e.type === 'towncenter');
  return { g, x: tc.x + 7 * S.TILE, y: tc.y + 7 * S.TILE };
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} is not ${b}`);

test('a move with a facing leaves the units looking that way, until the next order', () => {
  const { g, x, y } = quiet();
  const units = [0, 1, 2].map((i) => g.addUnitNear(0, 'swordsman', x + i * 20, y));
  g.cmdMove(units, x + 3 * S.TILE, y + 2 * S.TILE, false, { x: 0, y: -10 });
  run(g, 15);
  for (const u of units) { assert.strictEqual(u.order, null); near(u.look, -Math.PI / 2); }
  g.cmdMove(units, x, y);
  for (const u of units) assert.strictEqual(u.look, undefined);
});

test('turning in place does not move anyone', () => {
  const { g, x, y } = quiet();
  const u = g.addUnitNear(0, 'swordsman', x, y);
  const at = [u.x, u.y];
  g.cmdTurn([u], { x: -5, y: 5 });
  run(g, 2);
  assert.deepStrictEqual([u.x, u.y], at);
  near(u.look, (3 * Math.PI) / 4);
  assert.strictEqual(u.facing, -1);
});

test('a manned catapult swings round to face the arrow', () => {
  const { g, x, y } = quiet();
  const cat = g.addUnitNear(0, 'catapult', x, y);
  const crew = [0, 1].map((i) => g.addUnitNear(0, 'swordsman', x + 20 + i * 10, y + 20));
  g.cmdCrew(crew, cat);
  run(g, 10);
  assert.ok(cat.manned);
  g.cmdTurn([cat], { x: 0, y: 1 });
  run(g, 10);
  near(cat.heading, Math.PI / 2);
});

test('the facing reaches other players in a multiplayer snapshot', () => {
  const { g, x, y } = quiet();
  const u = g.addUnitNear(0, 'swordsman', x, y);
  g.cmdTurn([u], { x: 1, y: 0 });
  const other = new S.Game({ seed: 4, ai: [false, false] });
  S.applySnapshot(other, S.makeSnapshot(g));
  assert.strictEqual(other.byId.get(u.id).look, 0);
});
