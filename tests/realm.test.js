'use strict';
// The Realm: one big seamless map with provinces, free towns, sieges, taxes and the World Council.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const run = (g, seconds) => { for (let i = 0; i < seconds * 20; i++) { g.step(); g.events.length = 0; } };
const realm = (opts = {}) => new S.Game({ seed: opts.seed || 3, empires: ['aldermark', 'valmont'], ai: opts.ai || [false, false],
  realm: { size: opts.size || 256, yearLen: opts.yearLen || 900 }, viewer: -1 });

test('realm maps are big, connected and split into provinces with a town each', () => {
  for (const [size, seed] of [[256, 1], [384, 2], [512, 3]]) {
    const m = S.generateRealm(seed, { size, players: 2 });
    assert.strictEqual(m.w, size);
    assert.ok(m.sites.length >= 12, `${m.sites.length} towns on ${size}`);
    assert.strictEqual(JSON.stringify(m.sites.filter((s) => s.capital >= 0).map((s) => s.capital).sort()), '[0,1]');
    const [a, b] = m.starts;
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > size * 0.2, 'capitals keep a fair distance');
    for (const s of m.sites) assert.strictEqual(m.province[s.y * m.w + s.x], s.id, `${s.name} lies in its own province`);
    const kinds = new Set(m.terrain);
    for (const t of [0, 1, 3, 4]) assert.ok(kinds.has(t), `terrain ${t} present`);
    assert.ok(m.terrain.includes(5), 'roads cross water on bridges');
  }
});

test('every player starts in a capital with villagers, a leader and a guard; free towns are garrisoned', () => {
  const g = realm();
  assert.strictEqual(g.players.length, 3);
  assert.ok(g.players[g.neutral].neutral);
  for (const pid of [0, 1]) {
    const own = g.entities.filter((e) => e.owner === pid);
    assert.strictEqual(own.filter((e) => e.type === 'peasant').length, 4);
    assert.strictEqual(own.filter((e) => e.type === 'leader').length, 1);
    assert.ok(own.filter((e) => e.entity === 'unit' && !e.def.worker && e.type !== 'leader').length >= 4, 'royal guard');
    assert.strictEqual(g.provincesOf(pid).length, 1);
  }
  const free = g.map.sites.filter((s) => s.capital < 0);
  assert.strictEqual(g.provincesOf(g.neutral).length, free.length);
  for (const s of free) {
    const tc = g.byId.get(g.siteTC[s.id]);
    assert.strictEqual(tc.owner, g.neutral);
    assert.ok(g.entities.some((e) => e.owner === g.neutral && e.entity === 'unit' && Math.hypot(e.x - tc.x, e.y - tc.y) < 6 * S.TILE), `${s.name} has a garrison`);
  }
});

test('villagers gather on the big map as in a skirmish', () => {
  const g = realm();
  const u = g.entities.find((e) => e.owner === 0 && e.type === 'peasant');
  const tree = g.findGatherTarget(u, 'wood', u.x, u.y, 20 * S.TILE);
  assert.ok(tree, 'a tree near the capital');
  g.cmdGather([u], tree);
  run(g, 90);
  assert.ok(g.players[0].res.wood > 215, `wood ${g.players[0].res.wood}`);
});

test('soldiers holding an undefended town square take the town and its province', () => {
  const g = realm();
  const site = g.map.sites.find((s) => s.capital < 0);
  const tc = g.byId.get(g.siteTC[site.id]);
  // Clear out the garrison and towers, then march in.
  for (const e of g.entities) if (e.owner === g.neutral && e.type !== 'towncenter' && Math.hypot(e.x - tc.x, e.y - tc.y) < 20 * S.TILE) g.kill(e, null);
  for (let i = 0; i < 4; i++) g.addUnit(0, 'manatarms', tc.x - 40 + i * 20, tc.y + 3 * S.TILE);
  let events = [];
  for (let i = 0; i < 20 * 30; i++) { g.step(); events.push(...g.events); g.events.length = 0; }
  assert.strictEqual(tc.owner, 0, 'the town is ours');
  assert.strictEqual(g.provinceOwner(site.id), 0);
  assert.ok(events.some((e) => e.type === 'siege'), 'siege announced');
  assert.ok(events.some((e) => e.type === 'captured' && e.owner === 0 && e.site === site.id), 'capture announced');
  assert.ok(!tc.dead, 'the Town Center survives the change of hands');
});

test('a town brought down by force changes hands instead of being destroyed', () => {
  const g = realm();
  const site = g.map.sites.find((s) => s.capital < 0);
  const tc = g.byId.get(g.siteTC[site.id]);
  const knight = g.addUnit(0, 'knight', 10, 10);
  g.applyDamage(knight, tc, tc.hp + 10);
  assert.ok(!tc.dead);
  assert.strictEqual(tc.owner, 0);
  assert.ok(tc.hp > 0);
  g.cmdDelete(tc);
  assert.ok(!tc.dead, 'towns cannot be torn down');
});

test('horses can be ridden in a realm, but riderless horses cannot hold a town', () => {
  const g = realm();
  const tc = g.entities.find((e) => e.owner === 0 && e.type === 'towncenter');
  const spear = g.addUnit(0, 'spearman', tc.x, tc.y1 + 2 * S.TILE);
  const horse = g.addUnit(0, 'lighthorse', tc.x + S.TILE, tc.y1 + 2 * S.TILE);
  const foot = spear.def.speed;
  g.cmdSmart(0, [spear], horse.x, horse.y, horse);
  run(g, 10);
  assert.strictEqual(spear.mount, 'lighthorse', 'the spearman rides');
  assert.ok(spear.def.speed > foot, 'and rides faster than he walks');
  // Horses alone in an empty town square do not take it.
  const site = g.map.sites.find((s) => s.capital < 0);
  const town = g.byId.get(g.siteTC[site.id]);
  for (const e of g.entities) if (e.owner === g.neutral && e.type !== 'towncenter' && Math.hypot(e.x - town.x, e.y - town.y) < 20 * S.TILE) g.kill(e, null);
  for (let i = 0; i < 4; i++) g.addUnit(0, 'mediumhorse', town.x - 40 + i * 20, town.y + 3 * S.TILE);
  run(g, 30);
  assert.strictEqual(town.owner, g.neutral);
  // Mounted soldiers do.
  for (let i = 0; i < 3; i++) g.addUnit(0, 'knight', town.x - 30 + i * 20, town.y + 4 * S.TILE);
  run(g, 30);
  assert.strictEqual(town.owner, 0);
});

test('provinces pay taxes every minute', () => {
  const g = realm();
  const gold = g.players[0].res.gold;
  run(g, 61);
  assert.strictEqual(g.players[0].res.gold, gold + S.REALM_TAX);
});

test('the World Council elects whoever holds two thirds of the votes', () => {
  const g = realm({ yearLen: 120 });
  const v = g.councilVotes();
  // Hand player 0 enough free towns for a two-thirds majority.
  let votes = v.byPlayer[0];
  for (const s of g.map.sites) {
    if (votes >= v.need) break;
    if (s.capital >= 0) continue;
    const tc = g.byId.get(g.siteTC[s.id]);
    g.capture(tc, { owner: 0 });
    // Its garrison is gone too, or it would take the town back.
    for (const e of g.entities) if (e.owner === g.neutral && e.entity === 'unit' && Math.hypot(e.x - tc.x, e.y - tc.y) < 15 * S.TILE) g.kill(e, null);
    votes++;
  }
  assert.ok(!g.over);
  run(g, 121);
  assert.ok(g.over, 'the game is over');
  assert.strictEqual(g.over.winner, 0);
  assert.match(g.over.reason, /World Council/);
});

test('a fallen leader\'s towns go back to the Free Lords', () => {
  const g = realm();
  const site = g.map.sites.find((s) => s.capital < 0);
  g.capture(g.byId.get(g.siteTC[site.id]), { owner: 1 });
  const leader = g.byId.get(g.players[1].leaderId);
  g.applyDamage(g.addUnit(0, 'knight', 10, 10), leader, 9999);
  assert.ok(g.players[1].defeated);
  assert.strictEqual(g.provinceOwner(site.id), g.neutral);
  assert.strictEqual(g.provinceOwner(g.map.sites.find((s) => s.capital === 1).id), g.neutral, 'even the capital');
  assert.strictEqual(g.over.winner, 0, 'the Free Lords do not keep the game going');
});

test('a group order across the realm is path-found once and everyone arrives', () => {
  const g = realm();
  const cap = g.map.sites.find((s) => s.capital === 0);
  const far = g.map.sites.filter((s) => s.capital < 0).sort((a, b) => Math.hypot(b.x - cap.x, b.y - cap.y) - Math.hypot(a.x - cap.x, a.y - cap.y))[0];
  const tx = far.x * S.TILE, ty = (far.y + 12) * S.TILE;
  g.players[g.neutral].team = g.players[0].team; // the towns on the way let us pass
  const army = g.entities.filter((e) => e.owner === 0 && e.entity === 'unit' && !e.def.worker && e.type !== 'leader');
  const t0 = Date.now();
  g.cmdMove(army, tx, ty);
  assert.ok(Date.now() - t0 < 1000, 'ordering a march is quick');
  run(g, 400);
  for (const u of army) assert.ok(Math.hypot(u.x - tx, u.y - ty) < 6 * S.TILE, `${u.type} arrived (${Math.round(Math.hypot(u.x - tx, u.y - ty) / S.TILE)} tiles off)`);
});

test('two computer rulers run a realm without errors and expand', () => {
  const g = realm({ ai: [true, true], seed: 5 });
  const t0 = Date.now();
  run(g, 25 * 60);
  const ms = Date.now() - t0;
  // A speed guard, not a benchmark: the same code takes 50-65 s on GitHub's Windows
  // runners from run to run, so 60 s failed releases at random. 90 s still catches a
  // real slowdown, like builders re-searching paths every tick.
  assert.ok(ms < 90000, `25 minutes simulated in ${ms} ms`);
  for (const pid of [0, 1]) assert.ok(g.players[pid].pop > 25 || g.players[pid].defeated, `player ${pid} grew (${g.players[pid].pop})`);
  assert.ok(g.provincesOf(0).length + g.provincesOf(1).length > 2, 'someone took a free town');
});

test('players start at random towns, not always the farthest pair', () => {
  const pairs = new Set();
  let farthest = 0;
  for (let seed = 1; seed <= 8; seed++) {
    const m = S.generateRealm(seed, { size: 256, players: 2 });
    const [a, b] = m.starts;
    pairs.add(`${a.x},${a.y}`);
    const gap = Math.hypot(a.x - b.x, a.y - b.y);
    let max = 0;
    for (const s of m.sites) for (const t of m.sites) max = Math.max(max, Math.hypot(s.x - t.x, s.y - t.y));
    if (gap > max - 1) farthest++;
  }
  assert.ok(pairs.size >= 6, 'start towns differ between maps');
  assert.ok(farthest < 8, 'not always the two farthest towns');
});

test('the other players stay hidden until you find them; then their towns show who holds them', () => {
  const g = new S.Game({ seed: 3, empires: ['aldermark', 'valmont'], ai: [false, false], realm: { size: 256, yearLen: 900 } });
  assert.strictEqual(g.viewer, 0);
  const mine = g.map.sites.find((s) => s.capital === 0), theirs = g.map.sites.find((s) => s.capital === 1);
  assert.strictEqual(g.knownOwner(mine.id), 0, 'you know your own capital');
  assert.strictEqual(g.knownOwner(theirs.id), -1, 'the enemy capital looks like any unexplored town');
  const tc = g.byId.get(g.siteTC[theirs.id]);
  assert.ok(!g.explored[Math.floor(tc.y / 32) * g.map.w + Math.floor(tc.x / 32)] || g.fog !== 'explore', 'the enemy town is unexplored');
  // A scout reaches their capital.
  g.addUnit(0, 'spearman', (theirs.x + 0.5) * 32, (theirs.y + 6.5) * 32);
  g.computeVision();
  assert.strictEqual(g.knownOwner(theirs.id), 1, 'found: their capital shows its holder');
  // It is remembered after the scout dies, and survives a save.
  for (const e of g.entities) if (e.type === 'spearman' && e.owner === 0 && Math.hypot(e.x / 32 - theirs.x, e.y / 32 - theirs.y) < 10) e.dead = true;
  g.entities = g.entities.filter((e) => !e.dead);
  g.computeVision();
  assert.strictEqual(g.knownOwner(theirs.id), 1);
  const copy = S.decodeGame(JSON.parse(JSON.stringify(S.encodeGame(g))));
  assert.strictEqual(copy.knownOwner(theirs.id), 1, 'kept in a save');
  assert.strictEqual(copy.knownOwner(g.map.sites.find((s) => s.capital < 0 && copy.knownOwner(s.id) === -1).id), -1);
});

test('with everything visible, every player is shown from the start', () => {
  const g = new S.Game({ seed: 3, empires: ['aldermark', 'valmont'], ai: [false, false], realm: { size: 256, yearLen: 900 }, fog: 'reveal' });
  const theirs = g.map.sites.find((s) => s.capital === 1);
  assert.strictEqual(g.knownOwner(theirs.id), 1);
});
