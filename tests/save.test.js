'use strict';
// Saving and loading a Realm game: the loaded game carries on exactly like the original.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const run = (g, seconds) => { for (let i = 0; i < seconds * 20; i++) { g.step(); g.events.length = 0; } };
// Math.random drives small things (animation phases, scan timers); give both games the same sequence.
function withRandom(seed, fn) {
  const real = Math.random;
  let s = seed;
  Math.random = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  try { return fn(); } finally { Math.random = real; }
}
const summary = (g) => JSON.stringify({
  time: g.time, nextId: g.nextId, res: g.players.map((p) => p.res), techs: g.players.map((p) => p.techs),
  units: g.entities.map((e) => [e.id, e.type, e.owner, Math.round(e.x * 100), Math.round(e.y * 100), Math.round(e.hp * 100), e.order && e.order.type]),
  nodes: g.map.nodes.length, owners: g.map.sites.map((s) => g.provinceOwner(s.id)), market: g.market,
});

test('a saved realm loads back as the same game and plays on identically', () => {
  const g = new S.Game({ seed: 5, empires: ['aldermark', 'valmont'], ai: [true, true], difficulty: 'hard',
    realm: { size: 256, yearLen: 900 }, viewer: 0 });
  withRandom(11, () => run(g, 180));
  const text = JSON.stringify(S.encodeGame(g));
  const copy = S.decodeGame(JSON.parse(text));
  assert.ok(copy instanceof S.Game);
  assert.strictEqual(summary(copy), summary(g), 'same state right after loading');
  // Links survive: the AI points at the loaded game, entities are findable by id, data tables are shared.
  assert.strictEqual(copy.ais[1].g, copy);
  for (const e of copy.entities) assert.strictEqual(copy.byId.get(e.id), e);
  const tc = copy.entities.find((e) => e.type === 'towncenter');
  assert.strictEqual(tc.def, S.BUILDINGS.towncenter);
  assert.strictEqual(copy.players[0].empire, S.EMPIRES.aldermark);
  withRandom(77, () => run(g, 120));
  withRandom(77, () => run(copy, 120));
  assert.strictEqual(summary(copy), summary(g), 'same state two minutes later');
});

test('a loaded realm keeps its calendar, provinces and fog of war', () => {
  const g = new S.Game({ seed: 3, empires: ['valmont', 'aldermark'], ai: [false, true], realm: { size: 256, yearLen: 900 } });
  run(g, 30);
  const site = g.map.sites.find((s) => s.capital < 0);
  g.capture(g.byId.get(g.siteTC[site.id]), { owner: 0 });
  g.computeVision();
  const copy = S.decodeGame(JSON.parse(JSON.stringify(S.encodeGame(g))));
  assert.strictEqual(copy.realmDate().text, g.realmDate().text);
  assert.strictEqual(copy.provincesOf(0).length, 2);
  assert.ok(Buffer.from(copy.explored).equals(Buffer.from(g.explored)), 'same explored land');
  assert.strictEqual(copy.realm.yearLen, 900);
  const d = S.describeSave(copy, 0);
  assert.match(d.title, /\(Kingdom|\(Duchy|\(/);
  assert.strictEqual(d.provinces, 2);
});

test('broken or foreign files are refused', () => {
  assert.throws(() => S.decodeGame({ hello: 1 }), /not an Empires save/);
  assert.throws(() => S.decodeGame({ version: 99, table: [] }), /newer version/);
});
