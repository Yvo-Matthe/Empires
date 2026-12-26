'use strict';
// Militia, and the research that unlocks men-at-arms, knights, horses, the Paddock, the Siege Workshop,
// catapults and the Castle.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const run = (g, seconds) => { for (let i = 0; i < seconds * 20; i++) { g.step(); g.events.length = 0; } };
const tcOf = (g, pid) => g.entities.find((e) => e.owner === pid && e.type === 'towncenter');
function place(g, pid, type) {
  const tc = tcOf(g, pid);
  for (let r = 6; r < 24; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    if (g.canPlace(pid, type, tc.tx + dx, tc.ty + dy)) return g.addBuilding(pid, type, tc.tx + dx, tc.ty + dy, true);
  }
  return null;
}

test('militia is cheaper and quicker than a man-at-arms, who hits harder', () => {
  const m = S.UNITS.militia, a = S.UNITS.manatarms;
  const total = (c) => Object.values(c).reduce((s, v) => s + v, 0);
  assert.ok(total(m.cost) < total(a.cost), 'cheaper');
  assert.ok(m.time < a.time, 'quicker to train');
  assert.ok(a.atk > m.atk && a.atk >= 10, 'men-at-arms hit harder than before (8)');
  assert.ok(!m.requiresTech, 'militia are there from the start');
  assert.strictEqual(S.UNITS.militiasgt.sergeant, 'militia', 'militia have a captain to lead them');
});

test('men-at-arms need the Men-at-Arms research at the Barracks; militia do not', () => {
  const g = new S.Game({ seed: 4, ai: [false, false] });
  const p = g.players[0];
  for (const r in p.res) p.res[r] = 2000;
  const b = place(g, 0, 'barracks');
  assert.ok(g.trainable(b).includes('militia'));
  assert.ok(g.cmdTrain(b, 'militia').ok, 'militia right away');
  for (const t of ['manatarms', 'manatarmssgt']) {
    assert.match(g.cmdTrain(b, t).error, /Men-at-Arms research at the Barracks/);
  }
  assert.ok(g.researchable(b).includes('menatarms'));
  assert.ok(g.cmdResearch(b, 'menatarms').ok);
  run(g, S.TECHS.menatarms.time + 1);
  assert.ok(p.techs.menatarms);
  assert.ok(g.cmdTrain(b, 'manatarms').ok, 'now men-at-arms');
});

test('knights, medium and heavy horses and catapults are locked until researched', () => {
  const g = new S.Game({ seed: 4, ai: [false, false] });
  const p = g.players[0];
  for (const [unit, tech, at] of [['knight', 'chivalry', 'stable'], ['knightsgt', 'chivalry', 'stable'], ['mediumhorse', 'horsebreeding', 'paddock'],
    ['heavyhorse', 'warhorses', 'paddock'], ['catapult', 'catapults', 'siegeworkshop']]) {
    assert.strictEqual(S.TECHS[tech].at, at);
    assert.ok(!g.unitUnlocked(0, unit), unit + ' locked');
    assert.match(g.unitLockReason(0, unit), new RegExp(S.TECHS[tech].name));
    p.techs[tech] = true;
    assert.ok(g.unitUnlocked(0, unit), unit + ' unlocked');
    delete p.techs[tech];
  }
  assert.ok(g.unitUnlocked(0, 'lighthorse'), 'light horses need no research');
  assert.strictEqual(S.TECHS.warhorses.requires, 'horsebreeding', 'heavy horses come after medium ones');
});

test('the Paddock, Siege Workshop and Castle need research before they can be built', () => {
  const g = new S.Game({ seed: 4, ai: [false, false] });
  const p = g.players[0];
  place(g, 0, 'mill');
  assert.strictEqual(g.lockReason(0, 'paddock'), 'Requires Animal Husbandry research at the Mill');
  p.techs.husbandry = true;
  assert.ok(g.buildingUnlocked(0, 'paddock'));
  assert.strictEqual(g.lockReason(0, 'siegeworkshop'), 'Requires Barracks and Siegecraft research there');
  assert.strictEqual(g.lockReason(0, 'castle'), 'Requires Stable and Fortifications research at the Town Center');
  place(g, 0, 'barracks');
  place(g, 0, 'stable');
  assert.strictEqual(g.lockReason(0, 'castle'), 'Requires Fortifications research at the Town Center');
  assert.ok(g.researchable(tcOf(g, 0)).includes('fortifications'));
  p.techs.siegecraft = p.techs.fortifications = true;
  assert.ok(g.buildingUnlocked(0, 'siegeworkshop') && g.buildingUnlocked(0, 'castle'));
});

test('the computer researches what it needs: men-at-arms, then knights and their horses', () => {
  const g = new S.Game({ seed: 4, ai: [false, true], difficulty: 'hard' });
  const p = g.players[1], ai = g.ais[1];
  for (const r of S.RESOURCES) p.res[r] = 3000;
  for (const t of ['mill', 'barracks', 'stable']) place(g, 1, t);
  for (let i = 0; i < 10; i++) g.addUnitNear(1, 'peasant', tcOf(g, 1).x, tcOf(g, 1).y + 4 * S.TILE);
  const done = (t) => p.techs[t] || g.entities.some((e) => e.owner === 1 && e.research && e.research.tech === t);
  for (let i = 0; i < 20 && !(done('menatarms') && done('chivalry')); i++) { ai.think(); run(g, 1); }
  assert.ok(done('menatarms'), 'Men-at-Arms researched');
  assert.ok(done('chivalry'), 'Chivalry researched');
  // Knights waiting for horses make it research Horse Breeding at its Paddock.
  run(g, 60);
  p.techs.husbandry = true;
  place(g, 1, 'paddock');
  // (Two knights: a Hard computer sends one soldier off to scout.)
  for (let i = 0; i < 2; i++) g.addUnitNear(1, 'knight', tcOf(g, 1).x, tcOf(g, 1).y + 5 * S.TILE);
  for (let i = 0; i < 20 && !done('horsebreeding'); i++) { ai.think(); run(g, 1); }
  assert.ok(done('horsebreeding'), 'Horse Breeding researched');
});
