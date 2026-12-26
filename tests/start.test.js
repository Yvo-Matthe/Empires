'use strict';
// Starting forces chosen in the menu: how many men, women and soldiers every player begins with.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const count = (g, pid) => {
  const c = {};
  for (const e of g.entities) {
    if (e.entity !== 'unit' || e.owner !== pid || e.dead) continue;
    const k = e.type === 'peasant' ? (e.female ? 'women' : 'men') : e.type;
    c[k] = (c[k] || 0) + 1;
  }
  return c;
};

test('every player starts with the chosen men, women and soldiers, plus the king', () => {
  const start = { men: 3, women: 5, army: { spearman: 4, knight: 2, '@unique': 3 } };
  const g = new S.Game({ seed: 3, empires: ['aldermark', 'valmont'], ai: [false, true], start });
  assert.deepStrictEqual(count(g, 0), { men: 3, women: 5, spearman: 4, knight: 2, paladin: 3, leader: 1 });
  assert.deepStrictEqual(count(g, 1), { men: 3, women: 5, spearman: 4, knight: 2, longbowman: 3, leader: 1 });
  // Nobody stands on water, rock or a building.
  for (const e of g.entities) if (e.entity === 'unit') assert.ok(S.Pathfinder.passable(g.map, Math.floor(e.x / S.TILE), Math.floor(e.y / S.TILE)));
  for (let i = 0; i < 20 * 20; i++) g.step();
  assert.ok(!g.over);
});

test('the presets: almost nothing, the usual start, and a big army', () => {
  assert.deepStrictEqual(count(new S.Game({ seed: 2, start: S.START_PRESETS.nothing.forces }), 0), { men: 1, women: 1, leader: 1 });
  assert.deepStrictEqual(count(new S.Game({ seed: 2, start: S.START_PRESETS.standard.forces }), 0), { men: 2, women: 2, leader: 1 });
  const big = count(new S.Game({ seed: 2, start: S.START_PRESETS.bigarmy.forces }), 0);
  assert.ok(big.spearman >= 10 && big.knight >= 5 && big.paladin >= 1);
  // A big start comes with houses, so there is still room to train villagers.
  const g = new S.Game({ seed: 2, start: S.START_PRESETS.bigarmy.forces });
  for (const p of g.players) assert.ok(p.popCap >= p.pop + 5, `${p.pop}/${p.popCap}`);
  // In a Realm the usual start keeps the small royal guard; a chosen start replaces it.
  const realm = { size: 256 };
  assert.strictEqual(count(new S.Game({ seed: 2, realm }), 0).spearman, 4);
  assert.strictEqual(count(new S.Game({ seed: 2, realm, start: S.START_PRESETS.village.forces }), 0).spearman, undefined);
});

test('starting forces from the network are cleaned up', () => {
  const f = S.cleanStartForces({ men: '500', women: -3, army: { knight: 99, catapult: 5, leader: 3, '@unique': 80 } });
  assert.strictEqual(f.men, 60);
  assert.strictEqual(f.women, 0);
  assert.strictEqual(f.army.catapult, undefined);
  assert.strictEqual(f.army.leader, undefined);
  assert.ok(f.men + f.women + Object.values(f.army).reduce((a, b) => a + b, 0) <= 150);
  assert.strictEqual(S.cleanStartForces(null), null);
  assert.strictEqual(S.cleanStartForces('lots'), null);
});

test('max population: 200 as usual, or chosen for everyone or for each player', () => {
  const usual = new S.Game({ seed: 4 });
  usual.updatePop();
  assert.deepStrictEqual(Array.from(usual.players, (p) => p.maxPop), [200, 200]);
  const each = new S.Game({ seed: 4, maxPop: [50, 400] });
  assert.deepStrictEqual(Array.from(each.players, (p) => p.maxPop), [50, 400]);
  // Houses still give the room, but never past the player's own limit.
  for (const p of each.players) for (let i = 0; i < 60; i++) {
    const tc = each.entities.find((e) => e.entity === 'building' && e.owner === p.id && e.type === 'towncenter');
    each.addBuilding(p.id, 'house', tc.tx + 4 + (i % 20) * 2, tc.ty + 20 + Math.floor(i / 20) * 2, true);
  }
  each.updatePop();
  assert.strictEqual(each.players[0].popCap, 50);
  assert.ok(each.players[1].popCap > 200);
  assert.strictEqual(S.cleanMaxPop('9000'), 4000);
  assert.strictEqual(S.cleanMaxPop(3), 10);
  assert.strictEqual(S.cleanMaxPop('lots'), 200);
});

test('each player can start with their own men, women and soldiers', () => {
  const g = new S.Game({ seed: 5, start: [{ men: 1, women: 2, army: {} }, { men: 6, women: 0, army: { archer: 3 } }] });
  assert.deepStrictEqual(count(g, 0), { men: 1, women: 2, leader: 1 });
  assert.deepStrictEqual(count(g, 1), { men: 6, archer: 3, leader: 1 });
  // A start bigger than the player's limit is cut down to fit (the king and his horse take 2).
  const small = new S.Game({ seed: 5, maxPop: [10, 200], start: S.START_PRESETS.bigarmy.forces });
  const c = count(small, 0);
  assert.strictEqual(Object.values(c).reduce((a, b) => a + b, 0) - 1, 8);
  assert.deepStrictEqual(count(small, 1).spearman, 12);
  const s = S.cleanPlayerSetup({ maxPop: 25, preset: 'custom', start: { men: 30, women: 30, army: {} } });
  assert.strictEqual(s.maxPop, 25);
  assert.strictEqual(s.start.men + s.start.women, 23);
});
