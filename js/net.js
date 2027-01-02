'use strict';
// Multiplayer. The server (server/index.js) runs the authoritative simulation and
// streams snapshots; clients render them and send commands back. The snapshot format
// lives here so the server and the browser share one definition.

const SNAPSHOT_MS = 100;

// ---------- server side ----------
// Snapshots only carry what changed since the last one (a realm has hundreds of quiet
// buildings and garrisons), with a full snapshot every FULL_EVERY to heal any gap.
const FULL_EVERY = 30;
function makeSnapshot(game) {
  const r2 = (v) => Math.round(v * 100) / 100;
  const cache = game.snapCache || (game.snapCache = new Map());
  game.snapCount = (game.snapCount || 0) + 1;
  const full = game.snapCount % FULL_EVERY === 1;
  const all = game.entities.map((en) => {
    const lh = game.time - en.lastHit < 3 ? r2(en.lastHit) : 0;
    if (en.entity === 'unit') {
      const o = en.order, t = o && o.target;
      return {
        i: en.id, k: 0, t: en.type, o: en.owner, x: Math.round(en.x), y: Math.round(en.y), h: Math.ceil(en.hp),
        f: en.facing, lk: en.look === undefined ? null : r2(en.look), g: en.female ? 1 : 0, mt: en.mount || 0, m: en.moving ? 1 : 0, a: en.attackAnim > 0 ? 1 : 0, w: en.working ? 1 : 0, hl: game.time - (en.healedAt ?? -99) < 0.3 ? 1 : 0, lh, in: en.inside || 0,
        c: en.carry.amount > 0 ? [en.carry.res, Math.floor(en.carry.amount)] : 0,
        r: o ? [o.type, t && t.entity === 'node' ? t.res : t && t.def && t.def.farm ? 'food' : 0] : 0,
        st: en.stance || DEFAULT_STANCE, sq: en.sgt || 0, fm: en.formation || 0, bs: en.boost || 0, sk: en.skill === undefined ? 0 : Math.round(en.skill * 100),
        cw: en.def.siege ? [en.crew.length, en.manned ? 1 : 0, en.pulled ? 1 : 0, en.mode === 'attack' ? 1 : 0,
          en.switching ? [en.switching.to === 'attack' ? 1 : 0, r2(en.switching.t)] : 0,
          r2(en.heading), en.crew, en.horse] : 0,
      };
    }
    return {
      i: en.id, k: 1, t: en.type, o: en.owner, tx: en.tx, ty: en.ty, h: Math.ceil(en.hp), lh,
      c: en.complete ? 1 : 0, p: r2(en.progress), q: en.queue.map((q) => [q.type, r2(q.progress), q.female === undefined ? 0 : q.female ? 2 : 1]),
      ry: en.rally ? [Math.round(en.rally.x), Math.round(en.rally.y)] : 0, b: en.blocked === 'room' ? 4 : en.blocked === 'staff' ? 3 : en.blocked === 'men' ? 2 : en.blocked ? 1 : 0, sf: en.staff ? en.staff.length : 0, ug: en.upgrading ? r2(en.upgrading) : 0, rc: en.recruits ? en.recruits.length : 0, dr: en.drill ? en.drill.length : 0, wk: en.worker ? 1 : 0,
      rs: en.research ? [en.research.tech, r2(en.research.progress)] : 0,
      sg: en.siege ? r2(en.siege) : 0, gs: en.guest || 0,
      fd: en.def.farm ? [Math.ceil(en.food), en.replant ? 1 : 0, en.waiting ? 1 : 0] : 0,
    };
  });
  const e = [], alive = new Set();
  for (const d of all) {
    alive.add(d.i);
    const sig = JSON.stringify(d);
    if (full || cache.get(d.i) !== sig) e.push(d);
    cache.set(d.i, sig);
  }
  const gone = [];
  for (const id of cache.keys()) if (!alive.has(id)) { gone.push(id); cache.delete(id); }
  const snap = {
    t: 'snap', time: r2(game.time), e, full, gone,
    dep: game.depleted.map((n) => n.id),
    nd: [...game.dirtyNodes].filter((n) => !n.dead).map((n) => (n.maxHp ? [n.id, Math.ceil(n.amount), Math.ceil(n.hp)] : [n.id, Math.ceil(n.amount)])),
    // Deer that stepped to another tile (every deer away from home in a full snapshot).
    dm: (full ? game.herd().filter((n) => n.hx !== undefined && (n.tx !== n.hx || n.ty !== n.hy)) : [...game.movedDeer])
      .filter((n) => !n.dead).map((n) => [n.id, n.tx, n.ty]),
    // Arrows home in on a target; catapult stones (target 0) carry their height instead.
    pr: game.projectiles.map((p) => (p.stone ? [Math.round(p.x), Math.round(p.y), 0, Math.round(p.h)] : [Math.round(p.x), Math.round(p.y), p.target.id])),
    pl: game.players.map((p) => ({
      r: Object.fromEntries(RESOURCES.map((k) => [k, Math.floor(p.res[k])])), p: p.pop, c: p.popCap, d: p.defeated, s: p.stats,
      tk: Object.keys(p.techs),
    })),
    mk: Object.fromEntries(Object.entries(game.market).map(([k, v]) => [k, r2(v)])),
    ev: game.events.filter((ev) => ev.type === 'alert' || ev.type === 'built' || ev.type === 'upgraded' || ev.type === 'defeated' || ev.type === 'researched' || ev.type === 'captured' || ev.type === 'council' || ev.type === 'siege' || ev.type === 'impact' || ev.type === 'sheltered' || ev.type === 'unsheltered' || ev.type === 'farm' || ev.type === 'cheat')
      .map((ev) => ({ ...ev, x: ev.x && Math.round(ev.x), y: ev.y && Math.round(ev.y) })),
    over: game.over,
  };
  game.depleted.length = 0;
  game.dirtyNodes.clear();
  game.movedDeer.clear();
  game.events.length = 0;
  return snap;
}

// ---------- client side ----------
function applySnapshot(game, s) {
  const now = performance.now();
  game.time = s.time;
  const seen = new Set();
  for (const d of s.e) {
    seen.add(d.i);
    let en = game.byId.get(d.i);
    if (!en) {
      en = d.k === 0 ? game.addUnit(d.o, d.t, d.x, d.y, d.i, d.mt || null) : game.addBuilding(d.o, d.t, d.tx, d.ty, !!d.c, d.i);
      en.nx = en.fx = d.x;
      en.ny = en.fy = d.y;
    }
    en.hp = d.h;
    en.lastHit = d.lh || -99;
    en.owner = d.o; // towns change hands
    if (d.k === 0) {
      en.fx = en.x; en.fy = en.y; en.nx = d.x; en.ny = d.y; en.t0 = now;
      if (Math.abs(en.nx - en.x) + Math.abs(en.ny - en.y) > 96) { en.x = en.fx = en.nx; en.y = en.fy = en.ny; }
      en.facing = d.f;
      en.look = d.lk === null ? undefined : d.lk;
      en.female = !!d.g;
      if ((en.mount || null) !== (d.mt || null)) game.setMount(en, d.mt || null);
      en.moving = !!d.m;
      if (d.a && !(en.attackAnim > 0)) en.attackAnim = en.def.siege ? 0.6 : 0.25;
      en.working = !!d.w;
      en.healing = !!d.hl;
      en.inside = d.in || 0;
      en.carry = d.c ? { res: d.c[0], amount: d.c[1] } : { res: null, amount: 0 };
      en.order = d.r ? { type: d.r[0], target: d.r[1] ? { res: d.r[1] } : null } : null;
      en.stance = d.st; en.sgt = d.sq || 0; en.formation = d.fm || undefined; en.boost = d.bs || 0;
      if (d.sk) en.skill = d.sk / 100;
      if (d.cw) {
        en.crew = d.cw[6]; en.horse = d.cw[7]; en.heading = d.cw[5]; en.manned = !!d.cw[1]; en.pulled = !!d.cw[2]; en.mode = d.cw[3] ? 'attack' : 'move';
        en.switching = d.cw[4] ? { to: d.cw[4][0] ? 'attack' : 'move', t: d.cw[4][1] } : null;
      }
    } else {
      if (en.type !== d.t) game.reshapeBuilding(en, d.t, d.tx, d.ty); // a House grew
      en.upgrading = d.ug || 0;
      en.complete = !!d.c;
      en.progress = d.p;
      en.queue = d.q.map(([type, progress, f]) => (f ? { type, progress, female: f === 2 } : { type, progress }));
      en.rally = d.ry ? { x: d.ry[0], y: d.ry[1] } : null;
      en.blocked = d.b === 4 ? 'room' : d.b === 3 ? 'staff' : d.b === 2 ? 'men' : !!d.b;
      en.staff = Array(d.sf || 0).fill(0); // only the count is shown
      en.recruits = Array(d.rc || 0).fill(0); // only the count is shown
      en.drill = Array(d.dr || 0).fill(0);
      en.worker = d.wk ? 1 : null;
      en.research = d.rs ? { tech: d.rs[0], progress: d.rs[1] } : null;
      en.siege = d.sg || 0;
      en.guest = d.gs || 0;
      if (d.fd) { en.food = d.fd[0]; en.replant = !!d.fd[1]; en.waiting = !!d.fd[2]; }
    }
  }
  // Squads: each sergeant's list of soldiers, from the soldiers' own sergeant ids.
  for (const en of game.entities) if (en.squad) en.squad = [];
  for (const en of game.entities) {
    const sg = en.entity === 'unit' && en.sgt && game.byId.get(en.sgt);
    if (sg && sg.squad) sg.squad.push(en.id);
  }
  if (s.full === false) for (const id of s.gone || []) { const en = game.byId.get(id); if (en) game.kill(en, null); }
  else for (const en of game.entities) if (!seen.has(en.id)) game.kill(en, null);
  game.removeDead();
  game.events.length = 0;

  if (!game.nodeById) game.nodeById = new Map(game.map.nodes.map((n) => [n.id, n]));
  for (const id of s.dep) { const n = game.nodeById.get(id); if (n && !n.dead) game.depleteNode(n); }
  for (const [id, amt, hp] of s.nd) {
    const n = game.nodeById.get(id);
    if (!n) continue;
    n.amount = amt;
    if (hp !== undefined) { // an animal being brought down
      if (hp < n.hp) n.lastHit = game.time;
      n.hp = hp;
      if (!n.maxHp) n.maxHp = ANIMALS[n.kind].hp;
    }
  }
  for (const [id, tx, ty] of s.dm || []) {
    const n = game.nodeById.get(id);
    if (!n || n.dead || (n.tx === tx && n.ty === ty)) continue;
    // A deer more than a step away (just joined, or a missed update) appears there at once.
    if (Math.max(Math.abs(n.tx - tx), Math.abs(n.ty - ty)) > 1) { n.x = (tx + 0.5) * TILE; n.y = (ty + 0.5) * TILE; }
    game.moveNode(n, tx, ty);
  }

  game.projectiles = s.pr.map(([x, y, tid, h]) => (tid === 0 ? { x, y, stone: true, h } : { x, y, target: game.byId.get(tid) })).filter((p) => p.stone || p.target);
  s.pl.forEach((p, i) => {
    const pl = game.players[i];
    pl.res = p.r; pl.pop = p.p; pl.popCap = p.c; pl.defeated = p.d; pl.stats = p.s;
    const known = Object.keys(pl.techs).length;
    pl.techs = Object.fromEntries((p.tk || []).map((t) => [t, true]));
    if ((p.tk || []).length !== known) {
      // A finished tech can change unit stats (Handcarts make villagers faster).
      for (const k of [...game.defCache.keys()]) if (k.startsWith(i + ':')) game.defCache.delete(k);
      for (const u of game.entities) if (u.entity === 'unit' && u.owner === i) u.def = game.unitDef(i, u.type, u.mount);
      game.refreshBuildingHp(i); // University research raises building health
    }
  });
  if (s.mk) game.market = s.mk;
  game.over = s.over;
  return s.ev;
}

// Smoothly move units between snapshots.
function interpolate(game, dt) {
  const now = performance.now();
  for (const u of game.entities) {
    if (u.entity !== 'unit' || u.nx === undefined) continue;
    const k = Math.min(1, (now - (u.t0 || 0)) / SNAPSHOT_MS);
    u.x = u.fx + (u.nx - u.fx) * k;
    u.y = u.fy + (u.ny - u.fy) * k;
    u.anim += dt;
    if (u.attackAnim > 0) u.attackAnim -= dt;
  }
  game.animateDeer(dt);
}

class NetClient {
  constructor() {
    this.handlers = {};
  }
  connect() {
    return new Promise((resolve, reject) => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      this.ws = new WebSocket(`${proto}://${location.host}/ws`);
      this.ws.onopen = () => resolve();
      this.ws.onerror = () => reject(new Error('Could not reach the game server.'));
      this.ws.onmessage = (m) => {
        const msg = JSON.parse(m.data);
        const h = this.handlers[msg.t];
        if (h) h(msg);
      };
      this.ws.onclose = () => this.handlers.close && this.handlers.close();
    });
  }
  on(type, fn) { this.handlers[type] = fn; }
  send(obj) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj)); }
  close() { this.handlers = {}; if (this.ws) this.ws.close(); }
}

// Same interface as the local commands in main.js, but sent to the server by id.
function netCommands(net, game, pid) {
  const ids = (list) => list.map((e) => e.id);
  const send = (c, extra) => net.send({ t: 'cmd', c, ...extra });
  return {
    smart(units, x, y, target) {
      send('smart', { u: ids(units), x, y, tg: target ? target.id : null });
      return target ? (target.entity === 'node' ? 'gather' : game.isEnemy(pid, target.owner) ? 'attack' : target.def && target.def.sergeant && target.owner === pid ? 'squad' : target.def && target.def.horse ? 'mount' : target.def && target.def.siege ? 'crew' : target.def && (target.def.staff || (target.def.upgrade && target.hp >= target.maxHp && game.upgradeSpot(target))) && target.complete ? 'staff' : target.def && target.def.enlist ? 'enlist' : target.entity === 'unit' ? 'haul' : 'build') : 'move';
    },
    move(units, x, y, attackMove, face) { send('move', { u: ids(units), x, y, am: !!attackMove, ...(face ? { fx: face.x, fy: face.y } : {}) }); },
    turn(units, face) { send('turn', { u: ids(units), fx: face.x, fy: face.y }); },
    stop(units) { send('stop', { u: ids(units) }); },
    stance(units, s) { for (const u of units) u.stance = s; send('stance', { u: ids(units), s }); },
    dismount(units) { send('dismount', { u: ids(units) }); },
    shelter(units, b) { send('shelter', { u: ids(units), b: b.id }); },
    leave(b) { send('leave', { b: b.id }); },
    haul(units, target) { send('haul', { u: ids(units), tg: target.id }); },
    place(type, tx, ty, units) {
      const p = game.players[pid];
      if (!game.buildingUnlocked(pid, type)) return { error: game.lockReason(pid, type) };
      if (!canAfford(p.res, game.buildingCost(pid, type))) return { error: 'Not enough resources' };
      if (!game.canPlace(pid, type, tx, ty)) return { error: 'Cannot build there' };
      pay(p.res, game.buildingCost(pid, type)); // optimistic, corrected by the next snapshot
      send('place', { type, tx, ty, u: ids(units) });
      return { ok: true };
    },
    train(b, type, female) {
      const p = game.players[pid], q = { type, progress: 0 };
      if (UNITS[type].worker && female !== undefined) q.female = !!female;
      const cost = game.queueCost(pid, q);
      if (!canAfford(p.res, cost)) return { error: 'Not enough resources' };
      if (b.queue.length >= QUEUE_MAX) return { error: 'Queue is full' };
      pay(p.res, cost);
      b.queue.push(q);
      send('train', { b: b.id, type, female: q.female === undefined ? null : q.female });
      return { ok: true };
    },
    callMen(b) {
      if (game.menWanted(b) <= 0) return { error: b.queue.length ? 'Enough men are already there or on their way' : 'Queue a soldier first' };
      send('callMen', { b: b.id });
      return { ok: true };
    },
    release(b) { send('release', { b: b.id }); },
    callStaff(b) { send('callStaff', { b: b.id }); return { ok: true }; },
    releaseStaff(b) { send('releaseStaff', { b: b.id }); },
    bombard(units, x, y) { send('bombard', { u: ids(units), x, y }); return { ok: true }; },
    callCrew(cat) { send('callCrew', { id: cat.id }); return { ok: true }; },
    siegeMode(units, mode) { send('siegeMode', { u: ids(units), mode }); },
    formation(units, f) { send('formation', { u: ids(units), f }); },
    fillSquad(units) { send('fillSquad', { u: ids(units) }); },
    leaveSquad(units) { send('leaveSquad', { u: ids(units) }); },
    // Sent only for soldiers who have somewhere to go; the server picks the same building.
    retrain(units, b) { const ok = units.filter((u) => (b && game.canRetrainAt(u, b)) || game.nearestYard(u)); if (ok.length) send('retrain', { u: ids(ok), b: b ? b.id : null }); return ok; },
    discharge(units, b) { const ok = units.filter((u) => (b && game.canRetrainAt(u, b)) || game.nearestYard(u)); if (ok.length) send('discharge', { u: ids(ok), b: b ? b.id : null }); return ok; },
    releaseDrill(b) { send('releaseDrill', { b: b.id }); },
    cancel(b, i) { send('cancel', { b: b.id, i }); },
    research(b, tech) {
      const p = game.players[pid], cost = game.techCost(pid, tech);
      if (!canAfford(p.res, cost)) return { error: 'Not enough resources' };
      if (b.research) return { error: 'Already researching' };
      pay(p.res, cost);
      b.research = { tech, progress: 0 };
      send('research', { b: b.id, tech });
      return { ok: true };
    },
    cancelResearch(b) { send('cancelResearch', { b: b.id }); },
    replant(farms, on) { for (const f of farms) f.replant = !!on; send('replant', { u: ids(farms), on: on ? 1 : 0 }); },
    trade(b, res, action) {
      const p = game.players[pid];
      if (action === 'buy' && p.res.gold < Math.round(game.market[res])) return { error: 'Not enough gold' };
      if (action === 'sell' && p.res[res] < MARKET.lot) return { error: `You need ${MARKET.lot} ${res} to sell` };
      send('trade', { b: b.id, res, a: action });
      return { ok: true };
    },
    rally(b, x, y, target) { b.rally = { x, y }; send('rally', { b: b.id, x, y, tg: target ? target.id : null }); },
    del(e) { send('delete', { id: e.id }); },
    chat(text, team) { net.send({ t: 'chat', text, team: !!team }); },
    cheat(text) { send('cheat', { text: String(text) }); return { ok: true }; },
  };
}
