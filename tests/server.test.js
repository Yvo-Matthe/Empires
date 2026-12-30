'use strict';
// Starts the multiplayer server and plays the opening of a match with two socket clients.
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('child_process');
const path = require('path');
const WebSocket = require('ws');

const PORT = 18000 + Math.floor(Math.random() * 1000);

function client(port = PORT) {
  const ws = new WebSocket(`ws://localhost:${port}/ws`);
  const inbox = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    inbox.push(m);
    for (const w of waiters.splice(0)) w();
  });
  const next = async (type, pred = () => true) => {
    for (;;) {
      const i = inbox.findIndex((m) => m.t === type && pred(m));
      if (i >= 0) return inbox.splice(i, 1)[0];
      await new Promise((r) => waiters.push(r));
    }
  };
  return { ws, next, send: (m) => ws.send(JSON.stringify(m)), open: new Promise((r) => ws.on('open', r)) };
}

test('two players can create, join and play a room', async (t) => {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], { env: { ...process.env, PORT } });
  t.after(() => srv.kill());
  await new Promise((r) => srv.stdout.once('data', r));

  const a = client(), b = client();
  await Promise.all([a.open, b.open]);
  a.send({ t: 'create', name: 'Host', empire: 'aldermark' });
  const lobby = await a.next('lobby');
  assert.match(lobby.code, /^[A-Z]{4}$/);
  b.send({ t: 'join', code: lobby.code, name: 'Guest', empire: 'valmont' });
  await a.next('lobby', (m) => m.players.length === 2);
  // Only the host sets how rich the map is; everyone gets the same setting.
  b.send({ t: 'resources', resources: 'verylow' });
  a.send({ t: 'resources', resources: 'high' });
  await b.next('lobby', (m) => m.resources === 'high');
  a.send({ t: 'start' });
  const [sa, sb] = await Promise.all([a.next('start'), b.next('start')]);
  assert.strictEqual(sa.seed, sb.seed);
  assert.deepStrictEqual([sa.resources, sb.resources], ['high', 'high']);
  assert.deepStrictEqual([sa.you, sb.you], [0, 1]);

  const snap = await b.next('snap');
  const tc = snap.e.find((e) => e.t === 'towncenter' && e.o === 0);
  const enemyTc = snap.e.find((e) => e.t === 'towncenter' && e.o === 1);
  // A player may only command their own buildings.
  b.send({ t: 'cmd', c: 'train', b: tc.i, type: 'peasant' });
  a.send({ t: 'cmd', c: 'train', b: tc.i, type: 'peasant' });
  // Snapshots carry only what changed: a building missing from one has not changed.
  const after = await a.next('snap', (s) => (s.e.find((e) => e.i === tc.i) || { q: [] }).q.length > 0);
  assert.strictEqual(after.pl[0].r.food, 150);
  assert.strictEqual(after.pl[1].r.food, 200);
  assert.strictEqual((after.e.find((e) => e.i === enemyTc.i) || { q: [] }).q.length, 0);
  assert.strictEqual(after.full, false);
  assert.ok(after.e.length < snap.e.length, 'a later snapshot is smaller than the first, full one');

  // Leaving forfeits the match.
  b.ws.close();
  const end = await a.next('snap', (s) => s.over);
  assert.strictEqual(end.over.winner, 0);
  a.ws.close();
});

test('a room can be played on a realm map', async (t) => {
  const port = PORT + 7;
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], { env: { ...process.env, PORT: port } });
  t.after(() => srv.kill());
  await new Promise((r) => srv.stdout.once('data', r));
  const a = client(port), b = client(port);
  await Promise.all([a.open, b.open]);
  a.send({ t: 'create', name: 'Host', empire: 'aldermark' });
  const { code } = await a.next('lobby');
  b.send({ t: 'join', code, name: 'Guest', empire: 'valmont' });
  await a.next('lobby', (m) => m.players.length === 2);
  b.send({ t: 'map', map: 'vast', year: 'quick' }); // only the host picks the map
  a.send({ t: 'map', map: 'large', year: 'hour' });
  const l = await b.next('lobby', (m) => m.map === 'large');
  assert.strictEqual(l.year, 'hour');
  a.send({ t: 'start' });
  const [sa, sb] = await Promise.all([a.next('start'), b.next('start')]);
  assert.deepStrictEqual(sa.realm, { size: 256, yearLen: 3600 });
  assert.deepStrictEqual(sb.realm, sa.realm);
  const first = await b.next('snap');
  assert.ok(first.full);
  // Neutral towns are in the game: player 2 is the Free Lords.
  assert.strictEqual(first.pl.length, 3);
  assert.ok(first.e.filter((e) => e.t === 'towncenter' && e.o === 2).length >= 8);
  const later = await b.next('snap', (s) => !s.full);
  assert.ok(later.e.length < first.e.length / 3, `delta snapshot has ${later.e.length} of ${first.e.length} entities`);
  a.ws.close();
  b.ws.close();
});

test('a host can fill a room with AI players and teams', async (t) => {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], { env: { ...process.env, PORT: PORT + 1 } });
  t.after(() => srv.kill());
  await new Promise((r) => srv.stdout.once('data', r));
  const a = client(PORT + 1), b = client(PORT + 1);
  await Promise.all([a.open, b.open]);
  a.send({ t: 'create', name: 'Host', empire: 'aldermark' });
  const { code } = await a.next('lobby');
  b.send({ t: 'join', code, name: 'Guest', empire: 'valmont' });
  await a.next('lobby', (m) => m.players.length === 2);
  // Guests cannot add AI players.
  b.send({ t: 'addAi' });
  a.send({ t: 'addAi' });
  a.send({ t: 'addAi' });
  let l = await a.next('lobby', (m) => m.players.length === 4);
  assert.ok(l.players[2].ai && l.players[3].ai);
  // Humans together on team 1 against two AIs on team 2.
  b.send({ t: 'team', team: 1 });
  a.send({ t: 'setAi', i: 2, team: 2, empire: 'valmont' });
  a.send({ t: 'setAi', i: 3, team: 2 });
  a.send({ t: 'difficulty', difficulty: 'hard' });
  l = await a.next('lobby', (m) => m.difficulty === 'hard' && m.players.map((p) => p.team).join() === '1,1,2,2');
  // Banner colors: the guest picks pink, the host can't take it too, and gives an AI green.
  b.send({ t: 'color', color: '#e84393' });
  await a.next('lobby', (m) => m.players[1].color === '#e84393');
  a.send({ t: 'color', color: '#e84393' });
  a.send({ t: 'setAi', i: 2, color: '#27ae60' });
  l = await a.next('lobby', (m) => m.players[2].color === '#27ae60');
  assert.strictEqual(l.players[0].color, null);
  // Clan names and leaders: each player their own, the host for the AI players; guests can't rename AIs.
  b.send({ t: 'title', title: 'Clan  <McRae>' });
  b.send({ t: 'setAi', i: 3, title: 'Not mine' });
  a.send({ t: 'setAi', i: 3, title: 'Northmen', leader: 'Jarl Ulf' });
  l = await a.next('lobby', (m) => m.players[1].title && m.players[3].leader === 'Jarl Ulf');
  assert.strictEqual(l.players[1].title, 'Clan McRae');
  assert.strictEqual(l.players[3].title, 'Northmen');
  a.send({ t: 'start' });
  const st = await b.next('start');
  assert.deepStrictEqual(st.titles, [null, 'Clan McRae', null, 'Northmen']);
  assert.deepStrictEqual(st.leaders, [null, null, null, 'Jarl Ulf']);
  assert.deepStrictEqual(st.colors, [null, '#e84393', '#27ae60', null]);
  assert.deepStrictEqual(st.teams, [1, 1, 2, 2]);
  assert.deepStrictEqual(st.ai, [false, false, true, true]);
  // The AI players are running on the server: they train peasants.
  await a.next('snap', (s) => s.e.filter((e) => e.t === 'peasant' && e.o >= 2).length > 8);
  // One human leaving does not end a team game.
  b.ws.close();
  const s = await a.next('snap', (x) => x.pl[1].d);
  assert.strictEqual(s.over, null);
  a.ws.close();
});

test('the host sets max population and starting forces for each player apart', async (t) => {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], { env: { ...process.env, PORT: PORT + 30 } });
  t.after(() => srv.kill());
  await new Promise((r) => srv.stdout.once('data', r));
  const a = client(PORT + 30), b = client(PORT + 30);
  await Promise.all([a.open, b.open]);
  a.send({ t: 'create', name: 'Host', empire: 'aldermark', maxPop: 300 });
  const { code } = await a.next('lobby', (m) => m.maxPop === 300);
  b.send({ t: 'join', code, name: 'Guest', empire: 'valmont' });
  await a.next('lobby', (m) => m.players.length === 2);
  a.send({ t: 'addAi' });
  await a.next('lobby', (m) => m.players.length === 3);
  // Guests cannot change it.
  b.send({ t: 'separate', on: true });
  a.send({ t: 'separate', on: true });
  await a.next('lobby', (m) => m.separate && m.players.every((p) => p.setup.maxPop === 300));
  b.send({ t: 'playerSetup', i: 1, setup: { maxPop: 10 } });
  a.send({ t: 'playerSetup', i: 0, setup: { maxPop: 100, preset: 'custom', start: { men: 1, women: 2, army: {} } } });
  a.send({ t: 'playerSetup', i: 2, setup: { maxPop: 50, preset: 'village' } });
  await a.next('lobby', (m) => m.players[2].setup.maxPop === 50);
  a.send({ t: 'start' });
  const st = await b.next('start');
  assert.deepStrictEqual(st.maxPop, [100, 300, 50]);
  assert.deepStrictEqual(st.start[0], { men: 1, women: 2, army: {} });
  assert.strictEqual(st.start[1], null);
  assert.deepStrictEqual(st.start[2], { men: 6, women: 6, army: {} });
  const snap = await b.next('snap');
  assert.strictEqual(snap.e.filter((e) => e.t === 'peasant' && e.o === 0).length, 3);
  a.ws.close();
  b.ws.close();
});

function startServer(t, port, env = {}) {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], { env: { ...process.env, PORT: port, ...env } });
  t.after(() => stopServer(srv));
  return new Promise((r) => srv.stdout.once('data', () => r(srv)));
}
// Stop a test server and wait until it has exited (it may still be saving worlds).
function stopServer(srv) {
  if (!srv || srv.exitCode !== null || srv.signalCode !== null) return Promise.resolve();
  return new Promise((r) => { srv.once('exit', r); srv.kill(); });
}

test('a multiplayer world: co-op rulers, a rival, real-time battles and rejoining after a restart', async (t) => {
  const fs = require('fs');
  const os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'empires-worlds-'));
  const env = { WORLD_DIR: dir, WORLD_SPEED: 20, MATCH_SPEED: 10 };
  const port = PORT + 2;
  const srv = await startServer(t, port, env);
  const a = client(port), b = client(port), c = client(port);
  await Promise.all([a.open, b.open, c.open]);

  a.send({ t: 'createWorld', name: 'Anna', empire: 'aldermark', year: 'quick' });
  const you = await a.next('wyou');
  assert.strictEqual(you.country, 0);
  const { code } = await a.next('world');
  // Picking the same empire joins that country (co-op); the other empire is the rival.
  b.send({ t: 'join', code, name: 'Bram', empire: 'aldermark' });
  c.send({ t: 'join', code, name: 'Cleo', empire: 'valmont' });
  assert.strictEqual((await b.next('wyou')).country, 0);
  assert.strictEqual((await c.next('wyou')).country, 1);
  await a.next('world', (m) => m.players.length === 3 && m.players.every((p) => p.online));

  // Co-op rulers share the treasury and the armies; the rival cannot command them.
  a.send({ t: 'wcmd', c: 'recruit', prov: 0, type: 'spearman' });
  await b.next('world', (m) => m.s.armies.some((x) => x.owner === 0 && x.general && x.units.spearman === 7));
  let w = (await a.next('world'));
  const lead = w.s.armies.find((x) => x.owner === 0 && x.general);
  c.send({ t: 'wcmd', c: 'move', army: lead.id, to: 5 });
  assert.match((await c.next('notice')).text, /not your army/);
  b.send({ t: 'wcmd', c: 'move', army: lead.id, to: 5 });
  w = await a.next('world', (m) => m.s.battles.length > 0, 20000);
  const battle = w.s.battles[0];
  assert.strictEqual(battle.prov, 5);

  // Anna chooses to fight: both rulers of Aldermark are pulled into the same real-time battle.
  a.send({ t: 'wcmd', c: 'decide', battle: battle.id, fight: true });
  const [sa, sb] = await Promise.all([a.next('start'), b.next('start')]);
  assert.ok(sa.world && sa.battle);
  assert.strictEqual(sa.you, 0);
  assert.strictEqual(sb.you, 0);
  assert.deepStrictEqual(sa.ai, [false, true]);
  await a.next('snap');
  // Both leave the battle: the computer finishes it for them and the world takes the result.
  a.send({ t: 'leaveBattle' });
  b.send({ t: 'leaveBattle' });
  w = await c.next('world', (m) => m.s.battles.length === 0 && m.s.provinces[5].owner === 0, 60000);
  assert.ok(w.s.armies.find((x) => x.id === lead.id).general, 'the general survived');

  // Cleo drops out and comes back to the same country.
  c.ws.close();
  await a.next('world', (m) => m.players.some((p) => p.name === 'Cleo' && !p.online));
  const c2 = client(port);
  await c2.open;
  c2.send({ t: 'join', code, name: 'cleo', empire: 'aldermark' });
  assert.strictEqual((await c2.next('wyou')).country, 1);

  // The world is saved to disk and survives a server restart.
  const date = (await c2.next('world')).s.time;
  for (const x of [a, b, c2]) x.ws.close();
  await new Promise((r) => setTimeout(r, 300));
  await stopServer(srv);
  const srv2 = await startServer(t, port + 1, env);
  const d = client(port + 1);
  await d.open;
  d.send({ t: 'join', code, name: 'Anna', empire: 'valmont' });
  assert.strictEqual((await d.next('wyou')).country, 0);
  const back = await d.next('world');
  assert.ok(back.s.time >= date - 1);
  assert.strictEqual(back.s.provinces[5].owner, 0);
  d.ws.close();
  // The server saves the world when a player leaves: stop it before removing its folder.
  await stopServer(srv2);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test('passwords: locked rooms and worlds, rejoining, a server password and guess limits', async (t) => {
  const fs = require('fs');
  const os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'empires-worlds-'));
  const servers = [];
  // Stop the servers first: they save worlds when players leave.
  t.after(async () => {
    await Promise.all(servers.map(stopServer));
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const port = PORT + 10;
  servers.push(await startServer(t, port, { WORLD_DIR: dir, EMPIRES_PASSWORD: 'castle' }));
  const info = await (await fetch(`http://localhost:${port}/info`)).json();
  assert.strictEqual(info.serverPassword, true);
  const sp = 'castle';

  const a = client(port), b = client(port), c = client(port);
  await Promise.all([a.open, b.open, c.open]);

  // No server password, no entry.
  a.send({ t: 'create', name: 'Host', empire: 'aldermark' });
  const e0 = await a.next('error');
  assert.ok(e0.serverPassword);
  assert.match(e0.text, /needs a password/);

  // A locked battle room.
  a.send({ t: 'create', name: 'Host', empire: 'aldermark', password: 'moat', serverPassword: sp });
  const lobby = await a.next('lobby');
  assert.strictEqual(lobby.locked, true);
  b.send({ t: 'join', code: lobby.code, name: 'Guest', empire: 'valmont', serverPassword: sp });
  assert.match((await b.next('error')).text, /needs a password/);
  b.send({ t: 'join', code: lobby.code, name: 'Guest', empire: 'valmont', password: 'wall', serverPassword: sp });
  assert.match((await b.next('error')).text, /Wrong password/);
  b.send({ t: 'join', code: lobby.code, name: 'Guest', empire: 'valmont', password: 'moat', serverPassword: sp });
  await a.next('lobby', (l) => l.players.length === 2);

  // A locked world: the password is needed to join and to rejoin, also after a restart.
  c.send({ t: 'createWorld', name: 'Anna', empire: 'aldermark', year: 'quick', password: 'keep', serverPassword: sp });
  const w = await c.next('world');
  assert.strictEqual(w.locked, true);
  c.ws.close();
  await new Promise((r) => setTimeout(r, 200));
  const saved = fs.readFileSync(path.join(dir, `${w.code}.json`), 'utf8');
  assert.ok(!saved.includes('"keep"'), 'the world password is not saved in plain text');

  const d = client(port);
  await d.open;
  d.send({ t: 'join', code: w.code, name: 'Anna', empire: 'aldermark', serverPassword: sp });
  assert.match((await d.next('error')).text, /needs a password/);
  d.send({ t: 'join', code: w.code, name: 'Anna', empire: 'aldermark', password: 'keep', serverPassword: sp });
  assert.strictEqual((await d.next('wyou')).country, 0);
  d.ws.close();
  await new Promise((r) => setTimeout(r, 200));

  servers.push(await startServer(t, port + 1, { WORLD_DIR: dir }));
  const e = client(port + 1);
  await e.open;
  e.send({ t: 'join', code: w.code, name: 'Anna', empire: 'aldermark', password: 'nope' });
  assert.match((await e.next('error')).text, /Wrong password/);
  e.send({ t: 'join', code: w.code, name: 'Anna', empire: 'aldermark', password: 'keep' });
  assert.strictEqual((await e.next('wyou')).country, 0);

  // Guessing codes or passwords gets an address locked out for a minute.
  const g = client(port + 1);
  await g.open;
  for (let i = 0; i < 5; i++) g.send({ t: 'join', code: 'ZZZZ', name: 'Spy' });
  for (let i = 0; i < 5; i++) await g.next('error');
  g.send({ t: 'join', code: w.code, name: 'Spy', password: 'keep' });
  assert.match((await g.next('error')).text, /Too many/);
  for (const x of [a, b, e, g]) x.ws.close();
});
