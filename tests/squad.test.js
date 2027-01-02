'use strict';
// Sergeants (one per soldier type) leading squads of up to 10, their boost, and formations.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const { encodeGame, decodeGame } = S;
const run = (g, seconds) => { for (let i = 0; i < seconds * 20; i++) g.step(); };
const tcOf = (g, pid) => g.entities.find((e) => e.owner === pid && e.type === 'towncenter');
// A quiet game: player 0 at its Town Center, nobody else doing anything.
function quiet() {
  const g = new S.Game({ seed: 4, ai: [false, false] });
  const tc = tcOf(g, 0);
  return { g, x: tc.x + 7 * S.TILE, y: tc.y + 7 * S.TILE };
}
const soldiers = (g, type, n, x, y, pid = 0) => Array.from({ length: n }, (_, i) => g.addUnitNear(pid, type, x + (i % 4) * 20, y + Math.floor(i / 4) * 20));

test('every soldier type has a sergeant, trained where his soldiers are', () => {
  for (const t of ['spearman', 'swordsman', 'archer', 'knight', 'paladin', 'longbowman']) {
    const k = S.SERGEANTS[t];
    assert.ok(S.UNITS[k], `sergeant for ${t}`);
    assert.strictEqual(S.UNITS[k].sergeant, t);
    assert.ok(S.UNITS[k].hp > S.UNITS[t].hp && S.UNITS[k].atk > S.UNITS[t].atk);
  }
  const g = new S.Game({ seed: 4, empires: ['aldermark', 'valmont'], ai: [false, false] });
  const where = { barracks: ['spearmansgt', 'swordsmansgt', 'knightsgt'], archeryrange: ['archersgt'] };
  for (const [b, list] of Object.entries(where)) for (const k of list) assert.ok(S.BUILDINGS[b].trains.includes(k), `${k} at ${b}`);
  const castle0 = { def: S.BUILDINGS.castle, owner: 0 }, castle1 = { def: S.BUILDINGS.castle, owner: 1 };
  assert.deepStrictEqual([...g.trainable(castle0)], ['paladin', 'paladinsgt']);
  assert.deepStrictEqual([...g.trainable(castle1)], ['longbowman', 'longbowmansgt']);
  // Empire bonuses for a soldier type also count for its sergeant.
  assert.ok(g.unitDef(0, 'knightsgt').hp > Math.round(S.UNITS.knightsgt.hp * 1.1), 'Aldermark knight hp bonus');
  assert.strictEqual(g.unitDef(1, 'archersgt').range, S.UNITS.archersgt.range + 1, 'Valmont archer range bonus');
});

test('soldiers join a sergeant (at most 10, only his kind) and move with him', () => {
  const { g, x, y } = quiet();
  const sgt = g.addUnitNear(0, 'swordsmansgt', x, y);
  const men = soldiers(g, 'swordsman', 12, x + 40, y);
  const archers = soldiers(g, 'archer', 2, x - 60, y);
  assert.strictEqual(g.cmdSmart(0, [...men, ...archers], sgt.x, sgt.y, sgt), 'squad');
  assert.strictEqual(g.squadOf(sgt).length, S.SQUAD_SIZE);
  assert.ok(archers.every((a) => !a.sgt), 'archers do not join a sword sergeant');
  assert.strictEqual(men.filter((m) => m.sgt === sgt.id).length, 10);

  // An order to the sergeant goes to his whole squad.
  const tx = x + 12 * S.TILE, ty = y;
  g.cmdMove([sgt], tx, ty);
  const squad = g.squadOf(sgt);
  assert.ok(squad.every((m) => m.order && m.order.type === 'move'));
  run(g, 25);
  for (const m of squad) assert.ok(Math.hypot(m.x - tx, m.y - ty) < 4 * S.TILE, 'squad arrived with the sergeant');

  // A fallen sergeant leaves his men free.
  g.kill(sgt, null);
  assert.ok(squad.every((m) => !m.sgt));
});

test('Fill squad takes in nearby soldiers without a sergeant; the squad closes up when idle', () => {
  const { g, x, y } = quiet();
  const sgt = g.addUnitNear(0, 'archersgt', x, y);
  const near = soldiers(g, 'archer', 5, x + 3 * S.TILE, y + 3 * S.TILE);
  soldiers(g, 'archer', 2, x + 40 * S.TILE, y); // too far
  assert.strictEqual(g.cmdFillSquad([sgt]), 5);
  run(g, 10);
  for (const m of near) assert.ok(Math.hypot(m.x - sgt.x, m.y - sgt.y) < 3 * S.TILE);
  g.cmdLeaveSquad([sgt]);
  assert.strictEqual(g.squadOf(sgt).length, 0);
  assert.ok(near.every((m) => !m.sgt));
});

test('soldiers near a sergeant hit harder and take less damage', () => {
  const { g, x, y } = quiet();
  const enemy = g.addUnitNear(1, 'swordsman', x + 30 * S.TILE, y);
  const a = g.addUnitNear(0, 'swordsman', x, y);
  g.buildGrid();
  g.squadStep();
  const plain = g.damage(a.def, enemy, a), taken = g.damage(enemy.def, a, enemy);
  g.addUnitNear(0, 'spearmansgt', x + 30, y);
  g.buildGrid();
  g.squadStep();
  assert.ok(a.boost, 'inside the aura');
  assert.ok(g.damage(a.def, enemy, a) > plain, 'more attack');
  assert.ok(g.damage(enemy.def, a, enemy) < taken, 'more armour');
  a.x += 10 * S.TILE;
  g.buildGrid();
  g.squadStep();
  assert.ok(!a.boost, 'outside the aura');
});

test('the leader boosts nearby soldiers a little more than a sergeant; boosts do not add up', () => {
  const { g, x, y } = quiet();
  const enemy = g.addUnitNear(1, 'swordsman', x + 30 * S.TILE, y);
  const a = g.addUnitNear(0, 'swordsman', x, y);
  const sgt = g.addUnitNear(0, 'swordsmansgt', x + 30, y);
  const leader = g.entities.find((e) => e.owner === 0 && e.type === 'leader');
  leader.x = x + 10 * S.TILE; leader.y = y; // far away
  g.buildGrid(); g.squadStep();
  assert.strictEqual(a.boost, 1);
  const bySgt = g.damage(a.def, enemy, a), takenSgt = g.damage(enemy.def, a, enemy);
  leader.x = x - 40; leader.y = y; // the leader and the sergeant both close
  g.buildGrid(); g.squadStep();
  assert.strictEqual(a.boost, 2, "the leader's boost counts, not both");
  assert.ok(S.LEADER_AURA.atk > S.SERGEANT_AURA.atk && S.LEADER_AURA.armor > S.SERGEANT_AURA.armor);
  assert.ok(g.damage(a.def, enemy, a) > bySgt, 'hits harder near the leader');
  assert.ok(g.damage(enemy.def, a, enemy) < takenSgt, 'better armour near the leader');
  assert.strictEqual(sgt.boost, 2, 'the sergeant himself is inspired by the leader');
  assert.notStrictEqual(leader.boost, 2, 'the leader does not boost himself');
  // A sheltering leader inspires nobody.
  leader.inside = 1;
  g.buildGrid(); g.squadStep();
  assert.strictEqual(a.boost, 1);
});

test('square, line and square-with-commander formations', () => {
  const { g, x, y } = quiet();
  const sgt = g.addUnitNear(0, 'swordsmansgt', x, y);
  const men = soldiers(g, 'swordsman', 8, x + 20, y + 20);
  g.cmdJoinSquad(men, sgt);
  const group = [sgt, ...men];
  const tx = group.reduce((s, u) => s + u.x, 0) / group.length, ty = y + 10 * S.TILE; // marching straight south

  g.cmdFormation([sgt], 'line');
  assert.ok(group.every((u) => u.formation === 'line'));
  let spots = g.formationSpots(group, tx, ty);
  const ys = spots.map((p) => Math.round(p.y));
  assert.strictEqual(new Set(ys).size, 1, 'a line is one rank across the march');

  g.cmdFormation([sgt], 'square');
  spots = g.formationSpots(group, tx, ty);
  assert.strictEqual(new Set(spots.map((p) => Math.round(p.y))).size, 3, 'nine soldiers make a 3 x 3 square');

  g.cmdFormation([sgt], 'commander');
  spots = g.formationSpots(group, tx, ty);
  assert.deepStrictEqual([spots[0].x, spots[0].y], [tx, ty], 'the sergeant stands in the middle');
  for (const p of spots.slice(1)) assert.ok(Math.hypot(p.x - tx, p.y - ty) > 10, 'his men stand around him');
  const sx = spots.slice(1).map((p) => p.x - tx), sy = spots.slice(1).map((p) => p.y - ty);
  assert.ok(Math.min(...sx) < 0 && Math.max(...sx) > 0 && Math.min(...sy) < 0 && Math.max(...sy) > 0, 'on every side');

  // Archers take the back rank of a line, melee soldiers the front.
  const mix = [...soldiers(g, 'archer', 3, x, y), ...soldiers(g, 'spearman', 3, x, y + 40)];
  for (const u of mix) u.formation = 'line';
  const mx = mix.reduce((s, u) => s + u.x, 0) / mix.length;
  const ms = g.formationSpots(mix, mx, y + 20 * S.TILE);
  const archY = Math.max(...ms.slice(0, 3).map((p) => p.y)), spearY = Math.min(...ms.slice(3).map((p) => p.y));
  assert.ok(archY < spearY, 'marching south, the archers are behind (north of) the spearmen');
  assert.strictEqual(new Set(ms.slice(3).map((p) => Math.round(p.y))).size, 1, 'the spearmen stand in one rank');
});

test('squads and formations survive a save', () => {
  const { g, x, y } = quiet();
  const sgt = g.addUnitNear(0, 'knightsgt', x, y);
  g.cmdJoinSquad(soldiers(g, 'knight', 4, x + 20, y), sgt);
  g.cmdFormation([sgt], 'commander');
  run(g, 2);
  const g2 = decodeGame(encodeGame(g));
  const s2 = g2.byId.get(sgt.id);
  assert.strictEqual(g2.squadOf(s2).length, 4);
  assert.strictEqual(s2.formation, 'commander');
  run(g, 5); run(g2, 5);
  assert.deepStrictEqual([...g2.squadOf(s2).map((m) => Math.round(m.x))], [...g.squadOf(sgt).map((m) => Math.round(m.x))]);
});

test('the computer trains sergeants and fills their squads', () => {
  const g = new S.Game({ seed: 4, ai: [false, true] });
  const tc = tcOf(g, 1);
  const p = g.players[1];
  for (const r of S.RESOURCES) p.res[r] = 5000;
  p.techs.swordsmen = true;
  const ai = g.ais[1];
  for (let i = 0; i < 9; i++) g.addUnitNear(1, 'swordsman', tc.x + 6 * S.TILE, tc.y + 6 * S.TILE);
  // A Barracks for the AI.
  let b = null;
  for (let r = 6; r < 20 && !b; r++) for (let dy = -r; dy <= r && !b; dy++) for (let dx = -r; dx <= r && !b; dx++) {
    if (g.canPlace(1, 'barracks', tc.tx + dx, tc.ty + dy)) b = g.addBuilding(1, 'barracks', tc.tx + dx, tc.ty + dy, true);
  }
  ai.rng = () => 0.5; // pick swordsmen
  ai.think();
  assert.ok(b.queue.some((q) => q.type === 'swordsmansgt'), 'queued a sword sergeant for nine swordsmen');
  const sgt = g.addUnitNear(1, 'swordsmansgt', tc.x + 6 * S.TILE, tc.y + 6 * S.TILE);
  ai.squadT = -99;
  ai.think();
  ai.useArmy();
  assert.ok(g.squadOf(sgt).length >= 9);
});

test('a right-drag facing turns the formation, whatever way the group came from', () => {
  const { g, x, y } = quiet();
  const men = soldiers(g, 'swordsman', 6, x, y);
  for (const u of men) u.formation = 'line';
  // Walk north, but face east: the line must run north-south.
  const tx = x, ty = y - 8 * S.TILE;
  g.cmdMove(men, tx, ty, false, { x: 1, y: 0 });
  const xs = men.map((u) => Math.round(u.order.x)), ys = men.map((u) => Math.round(u.order.y));
  assert.strictEqual(new Set(xs).size, 1, 'one rank, all at the same x');
  assert.strictEqual(new Set(ys).size, 6);
  assert.ok(men.every((u) => u.fdir.x === 1 && u.fdir.y === 0));
  run(g, 20);
  assert.ok(men.every((u) => !u.order && u.facing === 1), 'they arrive and look east');
});

test('a sergeant takes 8 soldiers of his kind, each further one 8 more', () => {
  const { g, x, y } = quiet();
  Object.assign(g.players[0].res, { food: 9999, wood: 9999, gold: 9999, iron: 9999 });
  const b = { type: 'barracks', def: S.BUILDINGS.barracks, owner: 0, complete: true, queue: [], entity: 'building' };
  g.entities.push(b);
  soldiers(g, 'spearman', 7, x, y);
  assert.match(g.cmdTrain(b, 'spearmansgt').error, /Needs 8 Spearman/);
  soldiers(g, 'spearman', 1, x, y + 80);
  assert.ok(g.cmdTrain(b, 'spearmansgt').ok);
  assert.match(g.cmdTrain(b, 'spearmansgt').error, /Needs 16/, 'a queued sergeant counts');
  assert.ok(g.cmdTrain(b, 'spearman').ok, 'plain soldiers are not limited');
  assert.ok(g.cmdTrain(b, 'militiasgt').error, 'spearmen do not count for other sergeants');
  g.entities.splice(g.entities.indexOf(b), 1);
});
