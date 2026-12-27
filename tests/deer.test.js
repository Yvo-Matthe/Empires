'use strict';
// Deer graze about near where their herd started, and stand still once they are hunted.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const run = (g, seconds) => { for (let i = 0; i < seconds * 20; i++) { g.step(); g.events.length = 0; } };
const deer = (g) => g.map.nodes.filter((n) => n.kind === 'deer');

test('deer wander but stay near home, and keep the map consistent', () => {
  const g = new S.Game({ seed: 5, ai: [false, false] });
  const herd = deer(g);
  const start = new Map(herd.map((n) => [n, [n.tx, n.ty]]));
  for (let k = 0; k < 6; k++) {
    run(g, 20);
    for (const n of herd) {
      assert.ok(Math.max(Math.abs(n.tx - start.get(n)[0]), Math.abs(n.ty - start.get(n)[1])) <= S.DEER.roam, 'stays within roaming distance');
      const i = n.ty * g.map.w + n.tx;
      assert.strictEqual(g.map.nodeAt[i], n, 'map slot follows the deer');
      assert.strictEqual(g.map.block[i], 2, 'blocks its own tile');
      assert.ok([0, 2].includes(g.map.terrain[i]), 'on grass or dirt');
    }
  }
  const moved = herd.filter((n) => n.tx !== start.get(n)[0] || n.ty !== start.get(n)[1]);
  assert.ok(moved.length >= herd.length / 2, `${moved.length} of ${herd.length} deer moved`);
  // Every blocked node tile still has its node; no tile is left blocked behind a deer.
  for (let i = 0; i < g.map.w * g.map.h; i++) if (g.map.block[i] === 2) assert.ok(g.map.nodeAt[i], `tile ${i} blocked by nothing`);
  // The node buckets find each deer where it is now.
  for (const n of herd) {
    let found = false;
    g.map.cells.forEach((c) => { if (c.includes(n)) found = c; });
    assert.strictEqual(found, g.map.cells[Math.floor(n.ty / 8) * g.map.cellCols + Math.floor(n.tx / 8)]);
  }
});

test('a hunter catches a wandering deer, which then stays put', () => {
  const g = new S.Game({ seed: 5, ai: [false, false] });
  run(g, 15);
  const u = g.entities.find((e) => e.owner === 0 && e.type === 'peasant');
  const node = deer(g).sort((a, b) => Math.hypot(a.x - u.x, a.y - u.y) - Math.hypot(b.x - u.x, b.y - u.y))[0];
  const before = g.players[0].res.food;
  g.cmdGather([u], node);
  run(g, 40);
  assert.ok(node.amount < S.NODE_AMOUNT.deer, 'the deer was hunted');
  const at = [node.tx, node.ty];
  run(g, 60);
  assert.deepStrictEqual([node.tx, node.ty], at, 'a shot deer does not walk away');
  assert.ok(g.players[0].res.food > before + 15, `food went from ${before} to ${g.players[0].res.food}`);
});

test('network clients see deer move', () => {
  const host = new S.Game({ seed: 5, ai: [false, false] });
  const client = new S.Game({ seed: 5, ai: [false, false] });
  S.applySnapshot(client, JSON.parse(JSON.stringify(S.makeSnapshot(host))));
  for (let k = 0; k < 300; k++) {
    host.step();
    host.events.length = 0;
    if (k % 2) S.applySnapshot(client, JSON.parse(JSON.stringify(S.makeSnapshot(host))));
  }
  S.applySnapshot(client, JSON.parse(JSON.stringify(S.makeSnapshot(host))));
  const byId = new Map(deer(client).map((n) => [n.id, n]));
  let moved = 0;
  for (const n of deer(host)) {
    const c = byId.get(n.id);
    assert.deepStrictEqual([c.tx, c.ty], [n.tx, n.ty]);
    if (n.tx !== n.hx || n.ty !== n.hy) moved++;
  }
  assert.ok(moved > 0, 'some deer moved');
});

test('a saved game keeps the deer where they are', () => {
  const g = new S.Game({ seed: 5, ai: [false, false] });
  run(g, 30);
  const g2 = S.decodeGame(JSON.parse(JSON.stringify(S.encodeGame(g))));
  for (const n of deer(g)) {
    const m = g2.map.nodes.find((x) => x.id === n.id);
    assert.deepStrictEqual([m.tx, m.ty, m.hx, m.hy], [n.tx, n.ty, n.hx, n.hy]);
    assert.strictEqual(g2.map.nodeAt[m.ty * g2.map.w + m.tx], m);
  }
  run(g2, 10);
});
