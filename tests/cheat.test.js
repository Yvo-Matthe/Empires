'use strict';
// Cheat codes typed in the chat (foodstock, woodstock, ...) and chat to everyone or to your team.
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('child_process');
const path = require('path');
const WebSocket = require('ws');
const { loadSim } = require('../server/sim');

const S = loadSim();
const PORT = 19000 + Math.floor(Math.random() * 1000);

test('cheat codes are recognised in any case, other text is not', () => {
  assert.strictEqual(S.cheatCode('goldstock'), 'goldstock');
  assert.strictEqual(S.cheatCode('  WoodStock '), 'woodstock');
  assert.strictEqual(S.cheatCode('gold stock'), null);
  assert.strictEqual(S.cheatCode('hello'), null);
  assert.deepStrictEqual(Object.values(S.CHEAT_CODES).sort(), ['all', 'food', 'gold', 'iron', 'stone', 'wood']);
  assert.strictEqual(S.cheatCode('DevAll'), 'devall');
});

test('each code gives 1000 of its resource, only when the game allows cheats', () => {
  const off = new S.Game({ seed: 4, empires: ['aldermark', 'valmont'] });
  const before = off.players[0].res.gold;
  assert.match(off.cmdCheat(0, 'goldstock').error, /off/);
  assert.strictEqual(off.players[0].res.gold, before);

  const g = new S.Game({ seed: 4, empires: ['aldermark', 'valmont'], cheats: true });
  for (const [code, res] of Object.entries(S.CHEAT_CODES)) {
    if (res === 'all') continue;
    const was = g.players[0].res[res];
    assert.ok(g.cmdCheat(0, code).ok);
    assert.strictEqual(g.players[0].res[res], was + S.CHEAT_AMOUNT);
  }
  assert.strictEqual(S.CHEAT_AMOUNT, 1000);
  // devall: 10000 of every resource.
  const had = { ...g.players[0].res };
  assert.ok(g.cmdCheat(0, 'devall').ok);
  for (const r of ['food', 'wood', 'stone', 'gold', 'iron']) assert.strictEqual(g.players[0].res[r], had[r] + 10000);
  assert.ok(g.events.some((e) => e.type === 'cheat' && e.code === 'devall' && e.res === 'all' && e.amount === 10000));
  assert.ok(g.events.some((e) => e.type === 'cheat' && e.owner === 0 && e.res === 'iron'));
  assert.ok(g.cmdCheat(0, 'nonsense').error);
  // Saved with the game.
  assert.strictEqual(S.decodeGame(S.encodeGame(g)).cheats, true);
});

function client(port) {
  const ws = new WebSocket(`ws://localhost:${port}/ws`);
  const inbox = [], waiters = [];
  ws.on('message', (raw) => { inbox.push(JSON.parse(raw)); for (const w of waiters.splice(0)) w(); });
  const next = async (type, pred = () => true) => {
    for (;;) {
      const i = inbox.findIndex((m) => m.t === type && pred(m));
      if (i >= 0) return inbox.splice(i, 1)[0];
      await new Promise((r) => waiters.push(r));
    }
  };
  return { ws, inbox, next, send: (m) => ws.send(JSON.stringify(m)), open: new Promise((r) => ws.on('open', r)) };
}

test('multiplayer: the host turns cheats on, team chat stays in the team', async (t) => {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], { env: { ...process.env, PORT } });
  t.after(() => srv.kill());
  await new Promise((r) => srv.stdout.once('data', r));
  const a = client(PORT), b = client(PORT), c = client(PORT);
  await Promise.all([a.open, b.open, c.open]);
  a.send({ t: 'create', name: 'Host', empire: 'aldermark' });
  const { code } = await a.next('lobby');
  b.send({ t: 'join', code, name: 'Ally', empire: 'valmont' });
  await a.next('lobby', (m) => m.players.length === 2);
  c.send({ t: 'join', code, name: 'Foe', empire: 'valmont' });
  await a.next('lobby', (m) => m.players.length === 3);
  b.send({ t: 'team', team: 1 });
  await a.next('lobby', (m) => m.players[1].team === 1);
  // Only the host decides.
  b.send({ t: 'cheats', on: true });
  a.send({ t: 'cheats', on: true });
  const l = await c.next('lobby', (m) => m.cheats);
  assert.strictEqual(l.cheats, true);

  a.send({ t: 'chat', text: 'attack at dawn', team: true });
  a.send({ t: 'chat', text: 'hello all' });
  const tb = await b.next('chat', (m) => m.text === 'attack at dawn');
  assert.strictEqual(tb.team, true);
  await c.next('chat', (m) => m.text === 'hello all');
  assert.ok(!c.inbox.some((m) => m.t === 'chat' && m.text === 'attack at dawn'), 'the other team does not read team chat');

  a.send({ t: 'start' });
  const st = await c.next('start');
  assert.strictEqual(st.cheats, true);
  await c.next('snap');
  c.send({ t: 'cmd', c: 'cheat', text: 'stonestock' });
  const s = await a.next('snap', (x) => x.ev.some((e) => e.type === 'cheat'));
  const ev = s.ev.find((e) => e.type === 'cheat');
  assert.deepStrictEqual([ev.owner, ev.res, ev.amount], [2, 'stone', 1000]);
  assert.ok(s.pl[2].r.stone >= 1000);
  for (const x of [a, b, c]) x.ws.close();
});
