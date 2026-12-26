'use strict';
// Player banner colors picked in the menu: 8 colors, never two players with the same one.
const test = require('node:test');
const assert = require('node:assert');
const { loadSim } = require('../server/sim');

const S = loadSim();

test('there are 8 colors to pick from, all different', () => {
  assert.strictEqual(S.PLAYER_COLORS.length, 8);
  assert.strictEqual(new Set(S.PLAYER_COLORS).size, 8);
  for (const c of S.PLAYER_COLORS) assert.ok(S.COLOR_NAMES[c]);
});

test('a picked color is used; others keep their empire color', () => {
  const green = S.PLAYER_COLORS[2];
  const g = new S.Game({ seed: 3, empires: ['aldermark', 'valmont'], colors: [green, null] });
  assert.strictEqual(g.players[0].color, green);
  assert.strictEqual(g.players[1].color, S.EMPIRES.valmont.color);
});

test('picking the other empire\'s color moves the opponent to a free one', () => {
  const red = S.EMPIRES.valmont.color;
  const g = new S.Game({ seed: 3, empires: ['aldermark', 'valmont'], colors: [red, null] });
  assert.strictEqual(g.players[0].color, red);
  assert.notStrictEqual(g.players[1].color, red);
  assert.ok(S.PLAYER_COLORS.includes(g.players[1].color));
});

test('two players picking the same color: the first keeps it, unknown colors are ignored', () => {
  const c = S.resolveColors(['aldermark', 'aldermark', 'valmont'], ['#e84393', '#e84393', '#123456']);
  assert.strictEqual(c[0], '#e84393');
  assert.strictEqual(new Set(c).size, 3);
  assert.strictEqual(c[2], S.EMPIRES.valmont.color);
});

test('the trim stays visible on a yellow banner', () => {
  const g = new S.Game({ seed: 3, empires: ['aldermark', 'valmont'], colors: ['#f1c40f', null] });
  assert.notStrictEqual(g.players[0].trim, S.EMPIRES.aldermark.trim);
  assert.strictEqual(g.players[1].trim, S.EMPIRES.valmont.trim);
});
