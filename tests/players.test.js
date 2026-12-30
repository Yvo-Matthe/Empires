'use strict';
// Up to eight players, humans and computer players in any mix.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const empires = (n) => Array.from({ length: n }, (_, i) => S.PLAYABLE_EMPIRES[i % S.PLAYABLE_EMPIRES.length]);

test('up to four players keep the classic map; more get the big one', () => {
  assert.strictEqual(S.MAX_PLAYERS, 8);
  assert.strictEqual(S.generateMap(3, 4).w, S.MAP_W);
  assert.strictEqual(S.generateMap(3).w, S.MAP_W);
  for (const n of [5, 6, 7, 8]) {
    const m = S.generateMap(3, n);
    assert.strictEqual(m.w, S.BIG_MAP);
    assert.strictEqual(m.starts.length, n);
    assert.ok(S.mapConnected(m), `${n} players: every base can reach every other`);
    // No two bases crowd each other.
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      assert.ok(Math.hypot(m.starts[i].x - m.starts[j].x, m.starts[i].y - m.starts[j].y) > 55, `${n} players: bases ${i} and ${j} far enough apart`);
    }
  }
  assert.throws(() => new S.Game({ seed: 1, empires: empires(9) }));
  assert.strictEqual(S.cleanPlayerCount(12), 8);
  assert.strictEqual(S.cleanPlayerCount('x'), 2);
});

test('eight players each get a Town Center, villagers and a leader with resources nearby', () => {
  const g = new S.Game({ seed: 5, empires: empires(8), ai: [false, ...Array(7).fill(true)] });
  for (const p of g.players) {
    const tc = g.entities.find((e) => e.type === 'towncenter' && e.owner === p.id);
    assert.ok(tc, `player ${p.id} has a Town Center`);
    assert.ok(g.byId.get(p.leaderId), `player ${p.id} has a leader`);
    for (const kind of ['gold', 'stone', 'berries', 'tree']) {
      assert.ok(g.map.nodes.some((n) => n.kind === kind && Math.hypot(n.x - tc.x, n.y - tc.y) < 20 * S.TILE), `player ${p.id} has ${kind} nearby`);
    }
  }
  assert.strictEqual(new Set(g.players.map((p) => p.color)).size, 8, 'eight different colors');
});

test('eight computer players play a big map without trouble', () => {
  const g = new S.Game({ seed: 9, empires: empires(8), ai: Array(8).fill(true), teams: [1, 1, 1, 1, 2, 2, 2, 2] });
  for (let i = 0; i < 4 * 60 / S.TICK; i++) g.step(S.TICK);
  for (const p of g.players) assert.ok(p.pop > 6, `player ${p.id} grew (${p.pop})`);
  assert.ok(g.isAlly(0, 3) && g.isEnemy(0, 4));
});

test('a realm finds a capital for each of eight players', () => {
  const g = new S.Game({ seed: 3, empires: empires(8), ai: Array(8).fill(false), realm: { size: 256, yearLen: 900 } });
  assert.strictEqual(g.map.starts.length, 8);
  assert.strictEqual(g.map.sites.filter((s) => s.capital >= 0).length, 8);
});
