'use strict';
// The leader's name typed in the main menu: used by the leader unit, the World Council and the Campaign.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();

test('leader names are trimmed, cut to length and cleaned; empty means the empire\'s own', () => {
  assert.strictEqual(S.cleanLeaderName('  Queen   Mara  '), 'Queen Mara');
  assert.strictEqual(S.cleanLeaderName('<b>Bold</b>'), 'bBold/b');
  assert.strictEqual(S.cleanLeaderName('x'.repeat(40)).length, S.LEADER_NAME_MAX);
  assert.strictEqual(S.cleanLeaderName('   '), null);
  assert.strictEqual(S.cleanLeaderName(42), null);
});

test('the leader unit carries the name picked in the menu, others keep their own', () => {
  const g = new S.Game({ seed: 3, empires: ['aldermark', 'valmont'], leaders: ['Queen Mara', null] });
  const leaderOf = (pid) => g.entities.find((e) => e.owner === pid && e.type === 'leader');
  assert.strictEqual(g.leaderName(0), 'Queen Mara');
  assert.strictEqual(leaderOf(0).def.name, 'Queen Mara');
  assert.strictEqual(g.leaderName(1), S.EMPIRES.valmont.leader);
  assert.strictEqual(leaderOf(1).def.name, S.EMPIRES.valmont.leader);
});

test('a saved game keeps the leader name; old saves fall back to the empire leader', () => {
  const g = new S.Game({ seed: 3, empires: ['aldermark', 'valmont'], leaders: ['Queen Mara', null] });
  const back = S.decodeGame(S.encodeGame(g));
  assert.strictEqual(back.leaderName(0), 'Queen Mara');
  delete back.players[0].leader;
  assert.strictEqual(back.leaderName(0), S.EMPIRES.aldermark.leader);
});

test('the World Campaign uses the name, in its log and in battles', () => {
  const w = new S.World({ empire: 'aldermark', seed: 5, leaders: ['Queen Mara', null] });
  assert.strictEqual(w.leaderOf(0), 'Queen Mara');
  assert.strictEqual(w.leaderOf(1), S.EMPIRES.valmont.leader);
  assert.ok(w.s.log.some((l) => (l.text || l).includes('Queen Mara')));
  const king = w.s.armies.find((a) => a.owner === 0 && a.leader);
  assert.strictEqual(w.armyName(king), "Queen Mara's army");
  // Saves from before leader names.
  const old = new S.World({ state: { ...w.s, leaders: undefined } });
  assert.strictEqual(old.leaderOf(0), S.EMPIRES.aldermark.leader);
});

test('each player can have a clan or country name; empty means the empire\'s own', () => {
  const g = new S.Game({ seed: 3, empires: ['aldermark', 'valmont', 'aldermark'], titles: ['  House  Ashford ', null, ''], ai: [false, true, true] });
  assert.strictEqual(g.realmName(0), 'House Ashford');
  assert.strictEqual(g.realmName(1), S.EMPIRES.valmont.name);
  assert.strictEqual(g.playerName(2), S.EMPIRES.aldermark.name);
  g.forfeit(0, 'test');
  const back = S.decodeGame(S.encodeGame(g));
  assert.strictEqual(back.realmName(0), 'House Ashford');
  assert.strictEqual(S.describeSave(g, 0).title, 'House Ashford');
});
