'use strict';
// Catapults: built at the Siege Workshop, crewed by two people on foot, pulled by a heavy horse,
// switched between Move mode and Attack mode, and used by the AI.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();
const T = S.TILE;
const run = (g, seconds) => { for (let i = 0; i < seconds * 20; i++) { g.step(); g.events.length = 0; } };

function field() {
  const g = new S.Game({ seed: 3, ai: [false, false] });
  const tc = g.entities.find((e) => e.owner === 0 && e.type === 'towncenter');
  const x = tc.x + 6 * T, y = tc.y;
  g.clearArea(Math.floor(x / T), Math.floor(y / T), 6);
  const cat = g.addUnit(0, 'catapult', x, y);
  return { g, cat, x, y };
}
// Two swordsmen at the engine.
function crewUp(g, cat) {
  const crew = [g.addUnit(0, 'swordsman', cat.x - T, cat.y), g.addUnit(0, 'swordsman', cat.x - T, cat.y + T)];
  g.cmdCrew(crew, cat);
  return crew;
}
// A heavy horse in front of it.
function hitch(g, cat) {
  const h = g.addUnit(0, 'heavyhorse', cat.x + T, cat.y);
  assert.strictEqual(g.cmdHitch([h], cat), h);
  return h;
}
// Set up for shooting straight away (the switch itself is tested on its own).
function setUp(cat) { cat.mode = 'attack'; cat.switching = null; }

test('a catapult is built at a staffed Siege Workshop and takes no population', () => {
  const g = new S.Game({ seed: 3, ai: [false, false] });
  const p = g.players[0];
  p.res = { food: 5000, wood: 5000, stone: 5000, gold: 5000, iron: 5000 };
  const tc = g.entities.find((e) => e.owner === 0 && e.type === 'towncenter');
  assert.ok(!g.buildingUnlocked(0, 'siegeworkshop'), 'needs a barracks first');
  g.addBuilding(0, 'barracks', tc.tx + 8, tc.ty, true);
  assert.match(g.lockReason(0, 'siegeworkshop'), /Siegecraft/, 'and the Siegecraft research');
  p.techs.siegecraft = true;
  assert.ok(g.buildingUnlocked(0, 'siegeworkshop'));
  const ws = g.addBuilding(0, 'siegeworkshop', tc.tx - 8, tc.ty, true);
  const vs = g.entities.filter((e) => e.owner === 0 && e.type === 'peasant').slice(0, 2);
  assert.strictEqual(g.cmdStaff(vs, ws).length, 2);
  run(g, 20);
  assert.strictEqual(ws.staff.length, 2, 'two workers inside');
  g.updatePop();
  const pop = p.pop;
  assert.match(g.cmdTrain(ws, 'catapult').error, /Stone Throwing research/, 'catapults need research first');
  p.techs.catapults = true;
  assert.ok(g.cmdTrain(ws, 'catapult').ok);
  run(g, S.UNITS.catapult.time + 1);
  const cat = g.entities.find((e) => e.type === 'catapult');
  assert.ok(cat, 'catapult built');
  assert.strictEqual(cat.mode, 'move', 'it leaves packed up for travel');
  g.updatePop();
  assert.strictEqual(p.pop, pop, 'the engine itself takes no population');
});

test('a catapult needs two swordsmen and a heavy horse to move', () => {
  const { g, cat, x, y } = field();
  g.cmdMove([cat], x + 4 * T, y);
  run(g, 3);
  assert.ok(Math.abs(cat.x - x) < 1, 'nothing: it stays put');
  const crew = crewUp(g, cat);
  run(g, 3);
  assert.ok(cat.manned, 'two swordsmen man it');
  assert.ok(!cat.pulled && Math.abs(cat.x - x) < 1, 'but without a horse it cannot roll');
  const h = g.addUnit(0, 'heavyhorse', x - 3 * T, y);
  assert.strictEqual(g.cmdSmart(0, [h], cat.x, cat.y, cat), 'hitch');
  run(g, 4);
  assert.ok(cat.pulled, 'the horse is in front of it');
  run(g, 6);
  assert.ok(cat.x > x + 2 * T, 'and now it rolls');
  assert.ok(crew.every((u) => Math.hypot(u.x - cat.x, u.y - cat.y) < 2.5 * T), 'the crew walks with it');
  assert.ok(Math.hypot(h.x - cat.x, h.y - cat.y) < 2.5 * T, 'so does the horse');
  // The horse dies: it stops.
  g.kill(h, null);
  run(g, 0.2);
  g.cmdMove([cat], cat.x + 4 * T, cat.y);
  const at = cat.x;
  run(g, 3);
  assert.ok(!cat.pulled && Math.abs(cat.x - at) < 1, 'no horse, no moving');
});

test('anyone on foot crews it, two at most, and only a heavy horse pulls it', () => {
  const { g, cat, x, y } = field();
  const rider = g.addUnit(0, 'knight', x - T, y, undefined, 'mediumhorse');
  assert.strictEqual(g.cmdCrew([rider, g.addUnit(0, 'heavyhorse', x - 3 * T, y)], cat).length, 0, 'no riders or horses');
  const crew = ['spearman', 'peasant', 'archer'].map((t, i) => g.addUnit(0, t, x - 2 * T, y + i * 10));
  assert.strictEqual(g.cmdCrew(crew, cat).length, 2);
  assert.strictEqual(cat.crew.length, 2);
  const light = g.addUnit(0, 'lighthorse', x + T, y), medium = g.addUnit(0, 'mediumhorse', x + T, y + 10);
  assert.strictEqual(g.cmdHitch([light, medium], cat), null);
  const heavy = [g.addUnit(0, 'heavyhorse', x + T, y - 10), g.addUnit(0, 'heavyhorse', x + 3 * T, y - 10)];
  assert.strictEqual(g.cmdHitch(heavy, cat), heavy[0], 'the nearest heavy horse');
  assert.strictEqual(g.cmdHitch(heavy, cat), null, 'one horse is enough');
  assert.strictEqual(cat.horse, heavy[0].id);
});

test('Move mode travels but cannot shoot; Attack mode shoots but cannot move; switching takes a while', () => {
  const { g, cat, x, y } = field();
  crewUp(g, cat);
  hitch(g, cat);
  run(g, 2);
  assert.strictEqual(cat.mode, 'move');
  const tower = g.addBuilding(1, 'tower', Math.floor(x / T) + 6, Math.floor(y / T) - 1, true);
  let stones = 0;
  const fire = g.fireStone.bind(g);
  g.fireStone = (src, t) => { stones++; fire(src, t); };
  const watch = (seconds) => run(g, seconds);
  // Idle and packed up: it does not shoot at what is in range.
  watch(4);
  assert.strictEqual(stones, 0, 'packed up: no stones');
  // Told to attack, it sets up first.
  g.cmdAttack([cat], tower);
  watch(1);
  assert.ok(cat.switching && cat.switching.to === 'attack', 'setting up');
  watch(S.SIEGE_PACK_TIME - 2);
  assert.strictEqual(stones, 0, 'nothing thrown while setting up');
  watch(6);
  assert.strictEqual(cat.mode, 'attack');
  assert.ok(stones > 0, 'set up, it throws');
  // Told to move, it packs up first and only then rolls.
  g.cmdMove([cat], x - 5 * T, y);
  const at = cat.x;
  run(g, S.SIEGE_PACK_TIME - 2);
  assert.ok(cat.switching && cat.switching.to === 'move');
  assert.ok(Math.abs(cat.x - at) < 1, 'still packing');
  run(g, 8);
  assert.strictEqual(cat.mode, 'move');
  assert.ok(cat.x < at - T, 'packed, it rolls away');
  // The mode buttons.
  g.cmdSiegeMode([cat], 'attack');
  assert.ok(!cat.order, 'Attack mode stops it where it is');
  run(g, S.SIEGE_PACK_TIME / 2);
  g.cmdSiegeMode([cat], 'move');
  assert.ok(Math.abs(cat.switching.t - S.SIEGE_PACK_TIME / 2) < 0.2, 'turning back keeps the work done');
  // Without the crew nothing switches.
  const { g: g2, cat: c2 } = field();
  g2.cmdSiegeMode([c2], 'attack');
  run(g2, S.SIEGE_PACK_TIME + 2);
  assert.strictEqual(c2.mode, 'move', 'no crew to set it up');
});

test('set up in Attack mode it fires at enemies in range by itself, without chasing them', () => {
  const { g, cat, x, y } = field();
  crewUp(g, cat);
  run(g, 2);
  setUp(cat);
  const foe = g.addUnit(1, 'spearman', x + 7 * T, y);
  foe.def = { ...foe.def, sight: 0, speed: 0 };
  run(g, 3);
  assert.ok(foe.hp < foe.maxHp || foe.dead, 'it shot on its own');
  const far = g.addUnit(1, 'spearman', x + 14 * T, y);
  far.def = { ...far.def, sight: 0, speed: 0 };
  g.kill(foe, null);
  run(g, 4);
  assert.ok(Math.abs(cat.x - x) < 1, 'it stays set up');
});

test('a manned catapult wrecks buildings and splashes troops but not at its feet', () => {
  const { g, cat, x, y } = field();
  crewUp(g, cat);
  run(g, 2);
  setUp(cat);
  assert.ok(cat.manned);
  const tower = g.addBuilding(1, 'tower', Math.floor(x / T) + 6, Math.floor(y / T) - 1, true);
  g.cmdAttack([cat], tower);
  const hp = tower.hp;
  run(g, 12);
  assert.ok(hp - tower.hp >= 2 * (S.UNITS.catapult.atk + S.UNITS.catapult.bonus.building - S.BUILDINGS.tower.armor), 'big damage to a tower');

  // A packed group: one stone hits several.
  const { g: g2, cat: c2, x: x2, y: y2 } = field();
  crewUp(g2, c2);
  run(g2, 2);
  setUp(c2);
  const foes = [0, 1, 2].map((i) => g2.addUnit(1, 'spearman', x2 + 7 * T + i * 8, y2 + (i % 2) * 8));
  foes.forEach((f) => { f.def = { ...f.def }; f.def.sight = 0; f.def.speed = 0; }); // let them stand still
  g2.cmdAttack([c2], foes[0]);
  run(g2, 3);
  assert.ok(foes.filter((f) => f.hp < f.maxHp).length >= 2, 'splash hits more than one');

  // Right next to it: it cannot fire.
  const { g: g3, cat: c3, x: x3, y: y3 } = field();
  crewUp(g3, c3);
  run(g3, 2);
  setUp(c3);
  const close = g3.addUnit(1, 'spearman', x3 + T, y3);
  g3.cmdAttack([c3], close);
  run(g3, 1);
  assert.ok(!g3.projectiles.some((p) => p.stone), 'no stone at point-blank range');
});

test('moving a catapult with its crew keeps the crew and horse; release frees them', () => {
  const { g, cat, x, y } = field();
  const crew = crewUp(g, cat);
  const h = hitch(g, cat);
  run(g, 2);
  g.cmdSmart(0, [cat, h, ...crew], x + 3 * T, y, null);
  assert.ok(crew.every((u) => u.order && u.order.type === 'crew'), 'crew keeps its post');
  assert.strictEqual(h.order.type, 'hitch', 'the horse too');
  g.cmdDismount([cat]);
  assert.ok(crew.every((u) => !u.order) && cat.crew.length === 0, 'released');
  assert.ok(!h.order && !cat.horse, 'the horse is free');
  g.cmdCrew(crew, cat);
  g.cmdMove([crew[0]], x - 5 * T, y);
  assert.strictEqual(cat.crew.length, 1, 'ordering a crew member away frees its seat');
  g.kill(crew[1], null);
  run(g, 0.1);
  assert.strictEqual(cat.crew.length, 0, 'a fallen crew member leaves an empty seat');
});

test('snapshots carry crews, horse, mode and catapult stones', () => {
  const { g, cat, x, y } = field();
  crewUp(g, cat);
  hitch(g, cat);
  run(g, 2);
  const tower = g.addBuilding(1, 'tower', Math.floor(x / T) + 6, Math.floor(y / T) - 1, true);
  g.cmdAttack([cat], tower);
  run(g, 1);
  let c = S.makeSnapshot(g).e.find((d) => d.i === cat.id);
  assert.strictEqual(JSON.stringify(c.cw.slice(0, 4)), '[2,1,1,0]');
  assert.strictEqual(c.cw[4][0], 1, 'setting up for Attack mode');
  for (let i = 0; i < 400 && !g.projectiles.some((p) => p.stone); i++) g.step();
  const snap = S.makeSnapshot(g);
  c = snap.e.find((d) => d.i === cat.id);
  assert.strictEqual(c.cw[3], 1, 'in Attack mode');
  assert.ok(snap.pr.some((p) => p[2] === 0), 'a stone in flight');
});

test('the AI staffs its Siege Workshop and Stable, crews and hitches catapults and throws stones', () => {
  // Units start with a little randomness; pin it so the game plays the same every run.
  // Both AIs start with a Barracks, a Siege Workshop, a Stable, twelve swordsmen and some savings, so the
  // test reaches siege play quickly. (A whole game from the start was too fragile: any change to
  // the economy moved the first catapult past the end of the test.)
  let seed = 2;
  const random = Math.random;
  Math.random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const g = new S.Game({ seed: 7, ai: [true, true], difficulty: 'hard' });
  for (const pid of [0, 1]) {
    const tc = g.entities.find((e) => e.owner === pid && e.type === 'towncenter');
    for (const type of ['barracks', 'siegeworkshop', 'stable']) {
      let placed = false;
      for (let r = 6; r < 20 && !placed; r++) for (let dy = -r; dy <= r && !placed; dy++) for (let dx = -r; dx <= r && !placed; dx++) {
        if (g.canPlace(pid, type, tc.tx + dx, tc.ty + dy)) { g.addBuilding(pid, type, tc.tx + dx, tc.ty + dy, true); placed = true; }
      }
    }
    for (let i = 0; i < 12; i++) g.addUnit(pid, 'swordsman', tc.x + (i % 4 - 2) * 20, tc.y1 + 40 + Math.floor(i / 4) * 20);
    for (const r in g.players[pid].res) g.players[pid].res[r] += 600;
    // The research for swordsmen, catapults and heavy horses is done too.
    for (const t of ['swordsmen', 'siegecraft', 'catapults', 'horsebreeding', 'warhorses']) g.players[pid].techs[t] = true;
  }
  let crewed = 0, cats = 0, stones = 0, pulled = 0;
  for (let i = 0; i < 1200 * 20 && !(cats && crewed && stones); i++) {
    g.step();
    if (g.events.some((e) => e.type === 'impact')) stones++;
    g.events.length = 0;
    if (i % 200 === 0) {
      for (const e of g.entities) if (e.type === 'catapult') { cats = Math.max(cats, 1); if (e.manned) crewed++; if (e.pulled) pulled++; }
    }
    if (g.over) break;
  }
  Math.random = random;
  assert.ok(cats > 0, 'some AI built a catapult');
  assert.ok(crewed > 0, 'and crewed it');
  assert.ok(pulled > 0, 'and put a heavy horse in front of it');
  assert.ok(stones > 0, 'and threw stones');
});

test('Call crew fetches two people and a heavy horse; crew or horse stand for the whole catapult', () => {
  const { g, cat, x, y } = field();
  // Nobody to call: the starting villagers are gone, and the leader does not count.
  for (const u of g.entities) if (u.owner === 0 && u.type === 'peasant') g.kill(u, null);
  const r0 = g.cmdCallCrew(cat);
  assert.ok(/2 more people/.test(r0.error) && /heavy horse/.test(r0.error), r0.error);
  const men = [0, 1, 2].map((i) => g.addUnit(0, 'swordsman', x - 8 * T, y + i * T));
  const h = g.addUnit(0, 'heavyhorse', x + 6 * T, y);
  assert.ok(g.cmdCallCrew(cat).ok);
  assert.strictEqual(cat.crew.length, 2);
  assert.strictEqual(cat.horse, h.id);
  assert.strictEqual(g.engineOf(h), cat);
  assert.strictEqual(g.engineOf(men.find((u) => cat.crew.includes(u.id))), cat);
  assert.strictEqual(g.teamOf(cat).length, 4);
  run(g, 10);
  assert.ok(cat.manned && cat.pulled);
  // Ordering the horse with its engine (how the game selects them) keeps the team together.
  g.cmdSmart(0, g.teamOf(cat), x + 4 * T, y + 4 * T, null);
  assert.strictEqual(cat.crew.length, 2);
  assert.strictEqual(cat.horse, h.id);
});

test('with the catapult selected, right-clicking a free unit or heavy horse attaches it', () => {
  const { g, cat, x, y } = field();
  const man = g.addUnit(0, 'swordsman', x - 2 * T, y), h = g.addUnit(0, 'heavyhorse', x + 2 * T, y);
  assert.strictEqual(g.cmdSmart(0, [cat], man.x, man.y, man), 'crew');
  assert.strictEqual(g.cmdSmart(0, [cat], h.x, h.y, h), 'hitch');
  assert.strictEqual(cat.crew.length, 1);
  assert.strictEqual(cat.horse, h.id);
  assert.ok(!cat.order, 'it did not drive off');
});

test('horse and crew keep their places in front of and behind it, whichever way it rolls', () => {
  for (const [dx, dy] of [[1, 1], [-1, 1], [-1, -1], [1, 0]]) {
    const { g, cat, x, y } = field();
    g.clearArea(Math.floor(x / T), Math.floor(y / T), 9);
    const crew = crewUp(g, cat);
    const h = hitch(g, cat);
    run(g, 3);
    g.cmdMove([cat], x + dx * 5 * T, y + dy * 5 * T);
    run(g, 6);
    const way = Math.atan2(dy, dx);
    const ahead = (u) => (u.x - cat.x) * Math.cos(cat.heading) + (u.y - cat.y) * Math.sin(cat.heading);
    assert.ok(Math.abs(Math.atan2(Math.sin(cat.heading - way), Math.cos(cat.heading - way))) < 0.5, `points the way it goes (${dx},${dy}): ${cat.heading}`);
    assert.ok(ahead(h) > 35, `horse in front (${dx},${dy}): ${ahead(h)}`);
    assert.ok(crew.every((u) => ahead(u) < 0), 'crew behind');
  }
});

test('attack ground: rolls into range, sets up and keeps throwing stones at the spot', () => {
  const { g, cat, x, y } = field();
  g.clearArea(Math.floor(x / T) + 8, Math.floor(y / T), 12);
  crewUp(g, cat);
  hitch(g, cat);
  run(g, 2);
  let stones = [];
  const fire = g.fireStone.bind(g);
  g.fireStone = (src, t) => { stones.push([t.x, t.y]); fire(src, t); };
  assert.ok(g.cmdBombard([cat], x + T, y).error, 'too close');
  const tx = x + 14 * T, ty = y;
  assert.ok(g.cmdBombard(g.teamOf(cat), tx, ty).ok, 'ordered through the whole team');
  assert.strictEqual(cat.crew.length, 2, 'the team stays together');
  run(g, 40);
  assert.strictEqual(cat.mode, 'attack');
  assert.ok(Math.hypot(cat.x - tx, cat.y - ty) <= cat.def.range * T + 1, 'rolled into range');
  assert.ok(stones.length >= 3, 'keeps throwing: ' + stones.length);
  assert.ok(stones.every(([a, b]) => a === tx && b === ty));
  // Enemies standing on the spot get hurt.
  const foe = g.addUnit(1, 'spearman', tx, ty);
  foe.def = { ...foe.def, sight: 0, speed: 0 };
  run(g, 8);
  assert.ok(foe.dead || foe.hp < foe.maxHp);
  g.cmdStop([cat]);
  const n = stones.length;
  run(g, 10);
  assert.ok(!cat.order || cat.order.type !== 'bombard');
  g.cmdBombard([cat], tx, ty);
  g.cmdSiegeMode([cat], 'move');
  assert.ok(!cat.order, 'Move mode ends the bombardment');
  assert.ok(n > 0);
});

test('the horse steps aside for Attack mode and goes back in front for Move mode', () => {
  const { g, cat } = field();
  crewUp(g, cat);
  const h = hitch(g, cat);
  // How far the horse stands ahead of the engine and off to its side, in pixels.
  const place = () => {
    const dx = h.x - cat.x, dy = h.y - cat.y, fx = Math.cos(cat.heading), fy = Math.sin(cat.heading);
    return { along: dx * fx + dy * fy, across: Math.abs(dy * fx - dx * fy) };
  };
  run(g, 3);
  assert.ok(place().across < 3 && place().along > 40, 'in front');
  g.siegeMode(cat, 'attack');
  run(g, S.SIEGE_PACK_TIME + 1);
  assert.ok(place().across > 40, 'out of the way');
  assert.ok(cat.pulled, 'still hitched');
  g.siegeMode(cat, 'move');
  run(g, S.SIEGE_PACK_TIME + 1);
  assert.ok(place().across < 3 && place().along > 40, 'in front again');
});

test('villagers crew it and shoot; Call crew takes soldiers first and never the leader', () => {
  const { g, cat, x, y } = field();
  const leader = g.entities.find((e) => e.owner === 0 && e.type === 'leader');
  leader.x = cat.x - T; leader.y = cat.y;
  const villagers = [0, 1].map((i) => g.addUnit(0, 'peasant', x - 2 * T, y + i * T));
  const soldier = g.addUnit(0, 'spearman', x - 8 * T, y);
  g.cmdCallCrew(cat);
  assert.strictEqual(cat.crew.length, 2);
  assert.ok(cat.crew.includes(soldier.id) && !cat.crew.includes(leader.id));
  g.cmdDismount([cat]);
  g.cmdCrew(villagers, cat);
  run(g, 4);
  assert.ok(cat.manned, 'two villagers man it');
});
