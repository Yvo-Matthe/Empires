'use strict';
// Fighting skill: 100% after training, fading without fighting, back to 100% by retraining.
// Soldiers can also go back into their building and come out as men villagers (discharge).
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const run = (g, seconds) => { for (let i = 0; i < seconds * 20; i++) g.step(); };
const tcOf = (g, pid) => g.entities.find((e) => e.owner === pid && e.type === 'towncenter');
function place(g, type, pid = 0) {
  const tc = tcOf(g, pid);
  for (let r = 6; r < 20; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    if (g.canPlace(pid, type, tc.tx + dx, tc.ty + dy)) return g.addBuilding(pid, type, tc.tx + dx, tc.ty + dy, true);
  }
  throw new Error('no room');
}
const soldierNear = (g, b, type = 'militia') => g.addUnit(0, type, b.x, b.y1 + 2 * S.TILE);

test('a new soldier has 100% skill and the leader has none', () => {
  const g = new S.Game({ seed: 4, ai: [false, false] });
  const b = place(g, 'barracks');
  const u = soldierNear(g, b);
  assert.strictEqual(u.skill, 1);
  const leader = g.entities.find((e) => e.type === 'leader' && e.owner === 0);
  assert.strictEqual(leader.skill, undefined);
  const man = g.entities.find((e) => e.type === 'peasant' && e.owner === 0);
  assert.strictEqual(man.skill, undefined);
});

test('skill fades after a long time without fighting, and fighting keeps it', () => {
  const g = new S.Game({ seed: 4, ai: [false, false] });
  const b = place(g, 'barracks');
  const idle = soldierNear(g, b);
  run(g, S.SKILL.grace - 5);
  assert.strictEqual(idle.skill, 1, 'no fading during the grace time');
  run(g, 125);
  assert.ok(idle.skill < 1 && idle.skill > 0.99, `fading slowly: ${idle.skill}`);
  // A blow counts as fighting: the fading stops.
  const enemy = g.addUnit(1, 'militia', 10, 10);
  const before = idle.skill;
  g.applyDamage(enemy, idle, 1);
  run(g, 60);
  assert.strictEqual(idle.skill, before);
  // Hits harder with full skill.
  const fresh = soldierNear(g, b);
  assert.ok(g.damage(fresh.def, enemy, fresh) > g.damage(idle.def, enemy, idle));
  // Never below the minimum.
  idle.skill = S.SKILL.min + 0.0005;
  idle.fought = -1e6;
  run(g, 60);
  assert.strictEqual(idle.skill, S.SKILL.min);
});

test('retraining in the building that trains his kind brings him back to 100%', () => {
  const g = new S.Game({ seed: 4, ai: [false, false] });
  const b = place(g, 'barracks'), range = place(g, 'archeryrange');
  const u = soldierNear(g, b);
  u.skill = 0.6;
  assert.ok(!g.canRetrainAt(u, range), 'militia do not retrain at the Archery Range');
  assert.strictEqual(g.cmdSmart(0, [u], b.x, b.y, b), 'retrain');
  for (let i = 0; i < 200 && !u.inside; i++) g.step();
  assert.strictEqual(u.inside, b.id);
  assert.deepStrictEqual([...b.drill], [u.id]);
  run(g, g.retrainTime({ ...u, skill: 0.6 }) + 2);
  assert.strictEqual(u.inside, 0);
  assert.strictEqual(u.skill, 1);
  assert.strictEqual(b.drill.length, 0);
});

test('discharge: the soldier comes back out as a man villager', () => {
  const g = new S.Game({ seed: 4, ai: [false, false] });
  const b = place(g, 'barracks'), p = g.players[0];
  const u = soldierNear(g, b);
  const men = () => g.entities.filter((e) => e.owner === 0 && e.type === 'peasant' && !e.dead && !e.female).length;
  const before = men();
  g.updatePop();
  const pop = p.pop;
  assert.strictEqual(g.cmdDischarge([u]).length, 1);
  run(g, 15);
  assert.ok(u.dead);
  assert.strictEqual(men(), before + 1);
  g.updatePop();
  assert.strictEqual(p.pop, pop);
  assert.strictEqual(p.stats.lost, 0, 'discharge is not a loss');
});

test('a mounted knight leaves his horse outside to retrain', () => {
  const g = new S.Game({ seed: 4, ai: [false, false] });
  const b = place(g, 'barracks');
  const k = soldierNear(g, b, 'knight');
  g.setMount(k, 'lighthorse');
  k.skill = 0.7;
  g.cmdRetrain([k]);
  run(g, 10);
  assert.strictEqual(k.inside, b.id);
  assert.strictEqual(k.mount, null);
  assert.strictEqual(g.entities.filter((e) => e.type === 'lighthorse' && !e.dead).length, 1);
});

test('retraining survives save and load', () => {
  const g = new S.Game({ seed: 4, ai: [false, false] });
  const b = place(g, 'barracks');
  const u = soldierNear(g, b);
  u.skill = 0.5;
  g.cmdRetrain([u]);
  run(g, 8);
  assert.strictEqual(u.inside, b.id);
  const g2 = S.decodeGame(S.encodeGame(g));
  const u2 = g2.byId.get(u.id);
  run(g2, 40);
  assert.strictEqual(u2.skill, 1);
  assert.strictEqual(u2.inside, 0);
});
