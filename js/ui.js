'use strict';
// HUD, selection and input handling. Talks to the simulation only through `cmd`,
// so the same UI drives a local game or a networked one.

const SLOT_KEYS = 'QWERASDFZXCV';
const $ = (id) => document.getElementById(id);

class UI {
  constructor({ game, renderer, cmd, player, multiplayer = false, onPause }) {
    this.game = game;
    this.r = renderer;
    this.cmd = cmd;
    this.player = player;
    this.multiplayer = multiplayer;
    this.onPause = onPause;
    this.selection = [];
    this.hover = null;
    this.placing = null;
    this.mode = null; // 'attackMove'
    this.drag = null;
    this.mouse = { x: 0, y: 0, inside: false };
    this.mouseWorld = null;
    this.keys = new Set();
    this.groups = {};
    this.lastGroupKey = { key: null, t: 0 };
    this.lastClick = { t: 0, id: null };
    this.panelT = 0;
    this.panelSig = '';
    this.idleIndex = 0;
    this.bind();
    this.buildTopbar();
  }

  get me() { return this.game.players[this.player]; }

  // ---------- events from the game ----------
  handleEvent(ev) {
    if (ev.type === 'alert' && ev.owner === this.player) {
      this.message('⚠️ We are under attack!', 'warn');
      this.r.pings.push({ x: ev.x, y: ev.y, t: performance.now() });
    } else if (ev.type === 'upgraded' && ev.owner === this.player) {
      this.message(`${BUILDINGS[ev.btype].icon} A house has become a ${BUILDINGS[ev.btype].name}!`, 'good');
    } else if (ev.type === 'built' && ev.owner === this.player) {
      this.message(`${BUILDINGS[ev.btype].name} completed.`);
    } else if (ev.type === 'captured') {
      const name = this.game.map.sites[ev.site].name;
      if (ev.owner === this.player) this.message(`🏰 We have taken ${name}!`, 'good');
      else if (ev.prev === this.player) { this.message(`🏰 ${name} has fallen to ${this.ownerName(ev.owner)}!`, 'warn'); this.r.pings.push({ x: ev.x, y: ev.y, t: performance.now() }); }
      // Far away, out of sight: news of the fall, but not where (that would give the others away).
      else if (this.game.siteKnown && !this.game.visible[Math.floor(ev.y / TILE) * this.game.map.w + Math.floor(ev.x / TILE)]) this.message(`🏰 Somewhere in the realm, a town has been taken by ${this.ownerName(ev.owner)}.`);
      else this.message(`🏰 ${name} has been taken by ${this.ownerName(ev.owner)}.`);
    } else if (ev.type === 'siege') {
      const name = this.game.map.sites[ev.site].name;
      if (ev.owner === this.player) { this.message(`⚔️ ${name} is under siege!`, 'warn'); this.r.pings.push({ x: ev.x, y: ev.y, t: performance.now() }); }
      else if (ev.by === this.player) this.message(`⚔️ Our troops hold the square of ${name}. Keep them there to take the town.`);
    } else if (ev.type === 'council') {
      const mine = ev.votes[this.player];
      this.message(`🗳️ The World Council of ${ev.year} has met: you have ${mine} of ${ev.total} votes, ${ev.need} are needed.`, ev.winTeam === null ? '' : 'good');
    } else if (ev.type === 'cheat') {
      const what = ev.res === 'all' ? `+${ev.amount} of every resource` : `+${ev.amount} ${RES_ICON[ev.res]} ${ev.res}`;
      if (ev.owner === this.player) this.message(`🪄 Cheat code ${ev.code}: ${what}!`, 'good');
      else this.message(`🪄 ${this.ownerName(ev.owner)} used a cheat code: ${what}.`, 'warn');
    } else if (ev.type === 'impact') {
      this.r.puffs.push({ x: ev.x, y: ev.y, t: performance.now() });
    } else if (ev.type === 'farm' && ev.owner === this.player && ev.what !== 'replanted') {
      this.message(ev.what === 'died' ? '🌾 A farm has run out of food and is gone. Turn on Auto-replant on a farm to keep it going.'
        : `🌾 A farm is used up and waits for ${this.game.replantCost(this.player).wood} wood to replant.`, 'warn');
      this.r.pings.push({ x: ev.x, y: ev.y, t: performance.now() });
    } else if (ev.type === 'discharged' && ev.owner === this.player) {
      this.message(`🧑‍🌾 A ${UNITS[ev.utype] ? UNITS[ev.utype].name.toLowerCase() : 'soldier'} has laid down his arms and is a villager again.`);
    } else if (ev.type === 'sheltered' && ev.owner === this.player) {
      this.message(`👑 ${this.game.leaderName(this.player)} has taken shelter. Select the building and press C to come out.`);
    } else if (ev.type === 'unsheltered' && ev.owner === this.player && ev.forced) {
      this.message(`👑 The walls have fallen: ${this.game.leaderName(this.player)} is out in the open!`, 'warn');
      this.r.pings.push({ x: ev.x, y: ev.y, t: performance.now() });
    } else if (ev.type === 'defeated') {
      if (ev.player !== this.player) this.message(`${ev.reason || this.game.playerName(ev.player) + ' has been defeated'}!`, 'good');
    }
  }

  message(text, kind = '') {
    const el = document.createElement('div');
    el.className = 'msg ' + kind;
    el.textContent = text;
    $('messages').appendChild(el);
    setTimeout(() => el.classList.add('fade'), 3500);
    setTimeout(() => el.remove(), 4300);
    while ($('messages').children.length > 5) $('messages').firstChild.remove();
  }

  // ---------- input ----------
  bind() {
    const cv = this.r.canvas;
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    cv.addEventListener('mousedown', (e) => this.onDown(e));
    window.addEventListener('mouseup', (e) => this.onUp(e));
    cv.addEventListener('mousemove', (e) => this.onMove(e));
    cv.addEventListener('mouseenter', (e) => { this.mouse.x = e.offsetX; this.mouse.y = e.offsetY; this.mouse.inside = true; });
    cv.addEventListener('mouseleave', () => { this.mouse.inside = false; });
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.r.zoomAt(e.offsetX, e.offsetY, e.deltaY < 0 ? 1.15 : 1 / 1.15);
    }, { passive: false });
    this.keyDown = (e) => this.onKey(e);
    this.keyUp = (e) => this.keys.delete(e.key);
    window.addEventListener('keydown', this.keyDown);
    window.addEventListener('keyup', this.keyUp);

    const mm = $('minimap');
    const miniTo = (e) => {
      const rect = mm.getBoundingClientRect();
      const w = this.r.miniToWorld((e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height);
      return { x: clamp(w.x, 0, this.game.map.w * TILE - 1), y: clamp(w.y, 0, this.game.map.h * TILE - 1) };
    };
    mm.oncontextmenu = (e) => e.preventDefault();
    mm.onmousedown = (e) => {
      const w = miniTo(e);
      if (e.button === 2) { this.commandAt(w.x, w.y, null, e.shiftKey); return; }
      this.r.centerOn(w.x, w.y);
      this.miniDrag = true;
    };
    mm.onmousemove = (e) => { if (this.miniDrag) { const w = miniTo(e); this.r.centerOn(w.x, w.y); } };
    window.addEventListener('mouseup', () => { this.miniDrag = false; });
  }

  unbind() {
    window.removeEventListener('keydown', this.keyDown);
    window.removeEventListener('keyup', this.keyUp);
  }

  onMove(e) {
    this.mouse.x = e.offsetX;
    this.mouse.y = e.offsetY;
    this.mouse.inside = true;
    this.mouseWorld = this.r.toWorld(e.offsetX, e.offsetY);
    if (this.rdrag) {
      const d = this.rdrag;
      d.ex = this.mouseWorld.x; d.ey = this.mouseWorld.y;
      if (Math.hypot(e.offsetX - d.sx, e.offsetY - d.sy) > 12) d.active = true;
    }
    if (this.drag) {
      this.drag.ex = e.offsetX;
      this.drag.ey = e.offsetY;
      if (Math.abs(this.drag.ex - this.drag.sx) + Math.abs(this.drag.ey - this.drag.sy) > 6) this.drag.active = true;
    }
  }

  onDown(e) {
    const w = this.r.toWorld(e.offsetX, e.offsetY);
    if (e.button === 2) {
      if (this.placing || this.mode) { this.placing = null; this.mode = null; return; }
      // With units selected, wait for the release: a right-drag sets where the group faces.
      if (this.myUnits().length) {
        const target = this.pick(w.x, w.y);
        // A drag that starts on one of the selected units turns them where they stand.
        this.rdrag = { x: w.x, y: w.y, sx: e.offsetX, sy: e.offsetY, ex: w.x, ey: w.y, active: false, target, turn: this.myUnits().includes(target), shift: e.shiftKey };
        return;
      }
      this.commandAt(w.x, w.y, this.pick(w.x, w.y), e.shiftKey);
      return;
    }
    if (e.button !== 0) return;
    if (this.placing) { this.tryPlace(e.shiftKey); return; }
    if (this.mode === 'haul') {
      const t = this.pick(w.x, w.y);
      const res = t && (t.entity === 'node' || (t.entity === 'building' && t.def.farm && t.owner === this.player)) ? t
        : t && t.entity === 'unit' && t.owner === this.player && t.order && t.order.type === 'gather' ? t.order.target : null;
      if (res) {
        this.cmd.haul(this.myUnits().filter((u) => u.def.worker && u.mount), res);
        this.r.markers.push({ x: res.x, y: res.y, t: performance.now(), color: '#ffe680' });
      } else this.message('Click a resource or one of your gatherers to haul for.', 'warn');
      this.mode = null;
      return;
    }
    if (this.mode === 'bombard') {
      const units = this.myUnits();
      const r = this.cmd.bombard(units, w.x, w.y);
      if (r && r.error) this.message(r.error + '.', 'warn');
      else {
        if (typeof Sound !== 'undefined') Sound.order(units, 'attack', null);
        this.r.markers.push({ x: w.x, y: w.y, t: performance.now(), color: '#ff5a5a' });
      }
      if (!e.shiftKey) this.mode = null;
      return;
    }
    if (this.mode === 'attackMove') {
      const units = this.myUnits();
      const t = this.pick(w.x, w.y);
      if (t && (t.entity === 'node' ? this.game.alive(t) : this.game.isEnemy(this.player, t.owner))) this.cmd.smart(units, w.x, w.y, t);
      else this.cmd.move(units, w.x, w.y, true);
      if (typeof Sound !== 'undefined') Sound.order(units, 'attack', t);
      this.r.markers.push({ x: w.x, y: w.y, t: performance.now(), color: '#ff5a5a' });
      if (!e.shiftKey) this.mode = null;
      return;
    }
    this.drag = { sx: e.offsetX, sy: e.offsetY, ex: e.offsetX, ey: e.offsetY, active: false, shift: e.shiftKey, ctrl: e.ctrlKey };
  }

  onUp(e) {
    if (e.button === 2 && this.rdrag) {
      const d = this.rdrag;
      this.rdrag = null;
      const units = this.myUnits();
      if (!units.length) return;
      if (!d.active) { this.commandAt(d.x, d.y, d.target, d.shift); return; }
      const face = { x: d.ex - d.x, y: d.ey - d.y };
      if (d.turn) {
        this.cmd.turn(units, face);
        if (typeof Sound !== 'undefined') Sound.order(units, 'move');
        return;
      }
      // Dragged from the ground: go to where the drag began, in formation, facing the way it was drawn.
      this.cmd.move(units, d.x, d.y, false, face);
      if (typeof Sound !== 'undefined') Sound.order(units, 'move');
      this.r.markers.push({ x: d.x, y: d.y, t: performance.now(), color: '#7CFC6A' });
      return;
    }
    if (e.button !== 0 || !this.drag) return;
    const d = this.drag;
    this.drag = null;
    if (d.active) {
      // The box is drawn on the screen: test where each unit shows on screen.
      const x0 = Math.min(d.sx, d.ex), x1 = Math.max(d.sx, d.ex), y0 = Math.min(d.sy, d.ey), y1 = Math.max(d.sy, d.ey);
      const z = this.r.cam.zoom;
      const inBox = this.game.entities.filter((u) => {
        if (u.entity !== 'unit' || u.owner !== this.player || u.inside) return false;
        const q = this.r.toScreen(u.x, u.y), rr = u.radius * z;
        return q.x + rr >= x0 && q.x - rr <= x1 && q.y + 6 * z >= y0 && q.y - 14 * z <= y1;
      });
      // Prefer soldiers over peasants when both are boxed.
      const army = inBox.filter((u) => !u.def.worker);
      const pick = this.withSquads(army.length && !d.shift ? army : inBox);
      this.select(d.shift ? [...new Set([...this.selection, ...pick])] : pick);
      return;
    }
    const w = this.r.toWorld(d.sx, d.sy);
    const t = this.pick(w.x, w.y);
    const now = performance.now();
    if (t && t.owner === this.player && t.entity === 'unit' && now - this.lastClick.t < 350 && this.lastClick.id === t.id) {
      // Double click: everything of that type on screen.
      const same = this.game.entities.filter((u) => u.owner === this.player && u.type === t.type && !u.inside && this.onScreen(u));
      this.select(this.withSquads(same));
    } else if (!t) {
      if (!d.shift) this.select([]);
    } else if (d.shift && t.owner === this.player && t.entity === 'unit') {
      this.select(this.selection.includes(t) ? this.selection.filter((s) => s !== t) : [...new Set([...this.selection, ...this.withSquads([t])])]);
    } else this.select(t.owner === this.player && t.entity === 'unit' ? this.withSquads([t]) : [t]);
    this.lastClick = { t: now, id: t && t.id };
  }

  onScreen(e) { return this.r.onScreen(e.x, e.y); }

  // The units of a group that are not crewing (or pulling) a catapult picked with them.
  handsFree(units) {
    return units.filter((u) => { const c = !u.def.siege && this.game.engineOf(u); return !c || !units.includes(c); });
  }

  // Would right-clicking this with the current selection be an attack?
  attacks(t) {
    const units = this.myUnits();
    if (!t || !units.length) return false;
    if (t.entity === 'node') return this.game.alive(t) && units.every((u) => !u.def.worker && !u.def.horse);
    return this.game.isEnemy(this.player, t.owner);
  }

  // Entity under a world point: units first, then buildings, then resources. Things stand up
  // in the tilted view, so this looks at where they show on the screen.
  pick(x, y) {
    const g = this.game, r = this.r, z = r.cam.zoom, m = r.toScreen(x, y);
    // Far out, troops are small dots: grab them from a little further away.
    let best = null, bestD = 1;
    for (const e of g.entities) {
      if (e.entity !== 'unit' || e.inside || (e.owner !== this.player && !g.isVisible(e))) continue;
      const q = r.toScreen(e.x, e.y);
      // A catapult is much bigger than a man, so more of the screen counts as a click on it.
      const reach = e.def.siege ? Math.max(38 * z, 14) : Math.max(16 * z, 7);
      const d = Math.hypot(q.x - m.x, q.y - (e.def.siege ? 14 : 8) * z - m.y) / reach;
      if (d < bestD) { bestD = d; best = e; }
    }
    if (best) return best;
    // Animals: anywhere on the body as drawn, which stands above the tile under their feet.
    bestD = 1;
    for (const e of g.herd()) {
      if (e.dead || !g.explored[Math.floor(e.y / TILE) * g.map.w + Math.floor(e.x / TILE)]) continue;
      const q = r.toScreen(e.x, e.y), big = e.kind === 'elephant';
      const d = Math.hypot((q.x - m.x) / Math.max(big ? 24 * z : 13 * z, 7), (q.y - (big ? 5 : 0) * z - m.y) / Math.max(big ? 18 * z : 11 * z, 7));
      if (d < bestD) { bestD = d; best = e; }
    }
    if (best) return best;
    // Buildings: what is drawn of them on screen, the nearest (front-most) one first. Farms
    // lie flat, so anything standing covers them.
    let bb = null, bbDepth = -Infinity;
    for (const e of g.entities) {
      if (e.entity !== 'building') continue;
      const i = Math.floor(e.y / TILE) * g.map.w + Math.floor(e.x / TILE);
      if (!g.explored[i] && e.owner !== this.player) continue;
      if (!r.buildingHit(e, m)) continue;
      const dep = e.def.walkable ? -Number.MAX_VALUE : r.depthOf(e.x, e.y);
      if (dep > bbDepth) { bbDepth = dep; bb = e; }
    }
    if (bb) return bb;
    const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
    if (tx < 0 || ty < 0 || tx >= this.game.map.w || ty >= this.game.map.h) return null;
    const i = ty * this.game.map.w + tx;
    if (g.explored[i] && g.map.nodeAt[i]) return g.map.nodeAt[i];
    // A tree's crown stands over the tiles behind it: try the tiles just in front too.
    for (const [ox, oy] of [[1, 1], [1, 0], [0, 1]]) {
      const j = (ty + oy) * this.game.map.w + tx + ox;
      if (tx + ox < this.game.map.w && ty + oy < this.game.map.h && g.explored[j] && g.map.nodeAt[j] && g.map.nodeAt[j].kind === 'tree') return g.map.nodeAt[j];
    }
    return null;
  }

  // Clicking a catapult, its horse or its crew selects all of them; clicking one soldier of
  // a squad selects the whole squad with its sergeant.
  withSquads(list) {
    const g = this.game;
    for (const u of list.slice()) {
      const cat = u.owner === this.player && g.engineOf(u);
      if (cat) list = [...new Set([cat, ...list, ...g.teamOf(cat)])];
    }
    const sgts = list.map((u) => (u.def && u.def.sergeant ? u : u.sgt && g.byId.get(u.sgt))).filter((s) => s && !s.dead && s.owner === this.player);
    if (!sgts.length) return list;
    return [...new Set([...sgts, ...list, ...g.withSquads(sgts)])];
  }

  // Where the selected units will stand while the right button is being dragged (null otherwise).
  facingPreview() {
    const d = this.rdrag;
    if (!d || !d.active) return null;
    const units = this.game.withoutCrew(this.game.withSquads(this.myUnits()));
    if (!units.length) return null;
    const fx = d.ex - d.x, fy = d.ey - d.y, l = Math.hypot(fx, fy) || 1;
    const spots = d.turn ? units : this.game.formationSpots(units, d.x, d.y, undefined, { x: fx / l, y: fy / l }, true);
    return { from: d, to: { x: d.ex, y: d.ey }, spots };
  }

  myUnits() { return this.selection.filter((e) => e.entity === 'unit' && e.owner === this.player && !e.dead); }

  commandAt(x, y, target, shift) {
    const units = this.myUnits();
    const g = this.game;
    if (units.length) {
      if (target && target.entity === 'building' && target.owner === this.player && target.def.enlist && target.complete &&
          units.some((u) => u.def.worker) && !units.some((u) => u.def.worker && !u.female)) {
        this.message('Only men can enlist as soldiers.', 'warn');
      }
      const kind = this.cmd.smart(units, x, y, target);
      if (typeof Sound !== 'undefined') Sound.order(units, kind || 'move', target);
      const color = kind === 'attack' || (target && target.entity !== 'node' && g.isEnemy(this.player, target.owner)) ? '#ff5a5a' : target ? '#ffe680' : '#7CFC6A';
      this.r.markers.push({ x: target ? target.x : x, y: target ? target.y : y, t: performance.now(), color });
      return kind;
    }
    const blds = this.selection.filter((e) => e.entity === 'building' && e.owner === this.player && e.def.trains);
    for (const b of blds) this.cmd.rally(b, x, y, target && (target.entity === 'node' || target.owner === this.player) ? target : null);
    if (blds.length) this.r.markers.push({ x, y, t: performance.now(), color: g.players[this.player].color });
    return null;
  }

  // A new pick (not the same units again) is heard: units answer, buildings play their sound.
  select(list, { quiet = false } = {}) {
    const before = this.selection;
    this.selection = list.filter((e) => e && !e.dead).slice(0, 60);
    const fresh = this.selection.length !== before.length || this.selection.some((e) => !before.includes(e));
    if (!quiet && fresh && typeof Sound !== 'undefined') Sound.select(this.selection, this.player);
    this.placing = null;
    this.mode = null;
    this.panelSig = '';
  }

  startPlacing(type) {
    const g = this.game;
    if (!g.buildingUnlocked(this.player, type)) { this.message(`${g.lockReason(this.player, type)}.`, 'warn'); return; }
    if (!canAfford(this.me.res, g.buildingCost(this.player, type))) { this.message('Not enough resources.', 'warn'); return; }
    this.placing = type;
    this.mode = null;
  }

  tryPlace(keep) {
    const pt = this.placeTile;
    if (!pt) return;
    if (!pt.ok) { this.message('Cannot build there.', 'warn'); return; }
    const builders = this.handsFree(this.myUnits()).filter((u) => u.def.worker);
    const r = this.cmd.place(this.placing, pt.tx, pt.ty, builders);
    if (r && r.error) { this.message(r.error + '.', 'warn'); this.placing = null; return; }
    if (!keep || !canAfford(this.me.res, this.game.buildingCost(this.player, this.placing))) this.placing = null;
  }

  onKey(e) {
    if (document.activeElement && document.activeElement.tagName === 'INPUT') {
      const inChat = document.activeElement.id === 'chat-input';
      if (e.key === 'Enter' && inChat) this.sendChat();
      // Tab switches the chat between everyone and your own team.
      if (e.key === 'Tab' && inChat && this.multiplayer) { e.preventDefault(); $('chat-to').value = $('chat-to').value === 'team' ? 'all' : 'team'; }
      if (e.key === 'Escape') { document.activeElement.blur(); if (inChat) this.closeChat(); }
      return;
    }
    const k = e.key;
    this.keys.add(k);
    // Enter opens the chat: talk to the others, or type a cheat code (single player too).
    if (k === 'Enter') { this.openChat(); e.preventDefault(); return; }
    if (k === 'Escape') { if (this.placing || this.mode) { this.placing = null; this.mode = null; } else this.select([]); return; }
    if ((k === 'p' || k === 'P' || k === 'F10') && this.onPause) { e.preventDefault(); this.onPause(); return; }
    if (k === 'Delete') { for (const s of this.selection) if (s.owner === this.player) this.cmd.del(s); this.select([]); return; }
    if (k === 'h' || k === 'H') {
      const tc = this.game.entities.find((b) => b.owner === this.player && b.type === 'towncenter');
      if (tc) { this.select([tc]); this.r.centerOn(tc.x, tc.y); }
      return;
    }
    if (k === '.' || k === ',') { this.nextIdle(); return; }
    if (k === '[' || k === ']') { this.r.turn(k === ']' ? 1 : -1); return; }
    if (k === 'm' || k === 'M') { this.toggleOverview(); return; }
    if (k === 'g' || k === 'G') { this.cycleStance(); return; }
    if (k === 'l' || k === 'L') {
      const ld = this.game.entities.find((u) => u.owner === this.player && u.type === 'leader');
      // A sheltering leader: select the building they are in.
      const at = ld && ld.inside ? this.game.byId.get(ld.inside) : ld;
      if (at) { this.select([at]); this.r.centerOn(at.x, at.y); }
      return;
    }
    if (/^[0-9]$/.test(k)) {
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); this.groups[k] = this.selection.slice(); this.message(`Group ${k} set.`); return; }
      const grp = (this.groups[k] || []).filter((x) => !x.dead && !x.inside && this.game.byId.get(x.id) === x);
      if (!grp.length) return;
      const now = performance.now();
      if (this.lastGroupKey.key === k && now - this.lastGroupKey.t < 400) {
        const cx = grp.reduce((s, u) => s + u.x, 0) / grp.length, cy = grp.reduce((s, u) => s + u.y, 0) / grp.length;
        this.r.centerOn(cx, cy);
      }
      this.lastGroupKey = { key: k, t: now };
      this.select(grp);
      return;
    }
    const slot = SLOT_KEYS.indexOf(k.toUpperCase());
    if (slot >= 0 && !e.ctrlKey && !e.metaKey) {
      const c = this.commands()[slot];
      if (c && !c.disabled) c.action(e.shiftKey);
    }
  }

  // ---------- attack modes ----------
  stanceUnits() { return this.selection.filter((u) => u.entity === 'unit' && u.owner === this.player && !u.dead); }
  // The mode all the selected units are in, or null when they differ.
  commonStance(units) {
    const s = units.length && this.game.stanceOf(units[0]);
    return units.every((u) => this.game.stanceOf(u) === s) ? s : null;
  }
  setStance(stance) {
    const units = this.stanceUnits();
    if (!units.length) return;
    this.cmd.stance(units, stance);
    this.updateStances();
  }
  // G steps Evasive, Cautious, Aggressive. A mixed group goes to Cautious first.
  cycleStance() {
    const keys = Object.keys(STANCES), now = this.commonStance(this.stanceUnits());
    this.setStance(now ? keys[(keys.indexOf(now) + 1) % keys.length] : DEFAULT_STANCE);
  }
  updateStances() {
    const bar = $('stances'), units = this.stanceUnits();
    bar.classList.toggle('hidden', !units.length);
    if (!units.length) return;
    // Built once, so a click is never lost to the panel being redrawn under it.
    // (again for each new game, so the buttons belong to it)
    if (bar.ui !== this) {
      bar.ui = this;
      bar.innerHTML = '<span>Attack mode (G)</span>';
      for (const [key, st] of Object.entries(STANCES)) {
        const btn = document.createElement('button');
        btn.dataset.stance = key;
        btn.textContent = `${st.icon} ${st.name}`;
        btn.title = st.desc;
        btn.onclick = () => { this.setStance(key); btn.blur(); };
        bar.appendChild(btn);
      }
    }
    const now = this.commonStance(units);
    for (const btn of bar.querySelectorAll('button')) btn.classList.toggle('current', btn.dataset.stance === now);
  }

  // Jump between the view from above (the whole realm) and the close-up view.
  toggleOverview() {
    const cam = this.r.cam;
    const at = this.mouse.inside && this.mouseWorld ? this.mouseWorld : this.r.toWorld(this.r.canvas.width / 2, this.r.canvas.height / 2);
    if (cam.zoom >= OVERVIEW_ZOOM) {
      this.closeZoom = cam.zoom;
      const c = this.r.toWorld(this.r.canvas.width / 2, this.r.canvas.height / 2);
      cam.zoom = this.r.minZoom;
      this.r.centerOn(c.x, c.y);
    } else {
      cam.zoom = this.closeZoom || 1;
      this.r.centerOn(at.x, at.y);
    }
  }

  nextIdle() {
    const idle = this.game.entities.filter((u) => u.owner === this.player && u.entity === 'unit' && u.def.worker && !u.order && !u.inside);
    if (!idle.length) { this.message('No idle villagers.'); return; }
    const u = idle[this.idleIndex++ % idle.length];
    this.select([u]);
    this.r.centerOn(u.x, u.y);
  }

  openChat() {
    $('chat-to').classList.toggle('hidden', !this.multiplayer);
    $('chat-input').placeholder = this.multiplayer ? 'Say something… (Enter to send, Tab: everyone / team)'
      : this.game.cheats ? 'Type a cheat code… (Enter)' : 'Type a message… (Enter)';
    $('chat').classList.remove('hidden');
    $('chat-input').focus();
  }

  closeChat() {
    $('chat-input').value = '';
    $('chat-input').blur();
    $('chat').classList.add('hidden');
  }

  sendChat() {
    const text = $('chat-input').value.trim();
    const team = this.multiplayer && $('chat-to').value === 'team';
    this.closeChat();
    if (!text) return;
    // A cheat code is never sent as chat: the game checks it, and tells everyone when it works.
    if (cheatCode(text)) {
      const r = this.cmd.cheat ? this.cmd.cheat(text) : { error: 'Cheat codes are off in this game' };
      if (r && r.error) this.message(`${r.error}.`, 'warn');
      return;
    }
    if (this.multiplayer && this.cmd.chat) this.cmd.chat(text, team);
    else this.message(`${this.game.leaderName(this.player)}: ${text}`, 'chat');
  }

  // ---------- per-frame ----------
  update(dt) {
    const g = this.game;
    this.selection = this.selection.filter((e) => !e.dead && !e.inside && (e.entity === 'node' ? e.amount > 0 : g.byId.get(e.id) === e));
    if (this.hover && (this.hover.dead || (this.hover.entity !== 'node' && g.byId.get(this.hover.id) !== this.hover))) this.hover = null;
    // Camera: arrows / WASD-free edge scrolling.
    const sp = 900 * dt / this.r.cam.zoom;
    let dx = 0, dy = 0;
    if (this.keys.has('ArrowLeft')) dx -= sp;
    if (this.keys.has('ArrowRight')) dx += sp;
    if (this.keys.has('ArrowUp')) dy -= sp;
    if (this.keys.has('ArrowDown')) dy += sp;
    if (this.mouse.inside && !this.drag) {
      const m = 12, W = this.r.canvas.width, H = this.r.canvas.height;
      if (this.mouse.x < m) dx -= sp;
      if (this.mouse.x > W - m) dx += sp;
      if (this.mouse.y < m) dy -= sp;
      if (this.mouse.y > H - m) dy += sp;
    }
    if (dx || dy) { this.r.cam.x += dx; this.r.cam.y += dy; this.r.clampCam(); }
    if (typeof Sound !== 'undefined') Sound.ambient(dt, g, this.r);
    if (this.mouse.inside) {
      this.mouseWorld = this.r.toWorld(this.mouse.x, this.mouse.y);
      this.hover = this.placing ? null : this.pick(this.mouseWorld.x, this.mouseWorld.y);
    }
    this.r.canvas.style.cursor = this.mode === 'attackMove' || this.mode === 'haul' || this.mode === 'bombard' ? 'crosshair' :
      this.attacks(this.hover) ? 'crosshair' : 'default';

    this.panelT -= dt;
    if (this.panelT <= 0) {
      this.panelT = 0.2;
      this.updateTopbar();
      this.updatePanel();
    }
  }

  // ---------- HUD ----------
  buildTopbar() {
    const p = this.me;
    $('topbar').innerHTML = `
      <div class="empire" style="--pc:${p.color}"><span class="crest"></span>${escapeHtml(this.game.realmName(this.player))}</div>
      ${this.game.battle ? `<div class="res">⚔️ <b>${this.game.battleName || 'Battle'}</b></div><div class="res" id="battle-count"></div>` :
    `${RESOURCES.map((r) => `<div class="res" id="restip-${r}" title="${r}">${RES_ICON[r]} <b id="res-${r}">0</b><small id="vil-${r}">0</small></div>`).join('')}
      <div class="res" title="Population">👥 <b id="res-pop">0</b></div>
      <button class="res idle-btn" id="idle-btn" title="Idle villagers (.)">💤 <b id="res-idle">0</b></button>`}
      ${this.game.realm ? `<div class="res" id="res-prov" title="Provinces you hold">🏰 <b>0</b></div><div class="res where" id="where"></div>` : ''}
      <div class="clock" id="clock">00:00</div>
      <button id="turn-btn" title="Turn the view a quarter turn ([ and ])">⟳ Turn view</button>
      <button id="menu-btn" title="Menu (P)">☰</button>`;
    $('menu-btn').onclick = () => this.onPause && this.onPause();
    $('turn-btn').onclick = () => this.r.turn(1);
    if ($('idle-btn')) $('idle-btn').onclick = () => this.nextIdle();
  }

  // How many villagers work each resource, and how many stand idle.
  workforce() {
    const out = { idle: 0 };
    for (const r of RESOURCES) out[r] = 0;
    for (const u of this.game.entities) {
      if (u.owner !== this.player || u.entity !== 'unit' || !u.def.worker || u.inside) continue; // workers inside a building are busy
      const o = u.order;
      if (!o) out.idle++;
      else if (o.type === 'gather' || o.type === 'return' || o.type === 'haul') {
        const r = o.type !== 'return' && o.target ? (o.target.res || 'food') : u.carry.res;
        if (r) out[r]++;
      }
    }
    return out;
  }

  updateTopbar() {
    const p = this.me;
    if (this.game.battle) {
      const count = (pid) => this.game.entities.filter((e) => e.owner === pid && !e.dead).length;
      $('battle-count').innerHTML = this.game.players.map((pl) => `<span style="color:${pl.color}">${count(pl.id)}</span>`).join(' vs ');
    } else {
      const wf = this.workforce();
      for (const r of RESOURCES) {
        $('res-' + r).textContent = Math.floor(p.res[r]);
        $('vil-' + r).textContent = wf[r];
        $('restip-' + r).title = `${r[0].toUpperCase() + r.slice(1)}: ${wf[r]} villager${wf[r] === 1 ? '' : 's'} gathering`;
      }
      $('res-idle').textContent = wf.idle;
      $('idle-btn').classList.toggle('alert', wf.idle > 0);
      const popEl = $('res-pop');
      popEl.textContent = `${p.pop}/${p.popCap}`;
      popEl.classList.toggle('capped', p.pop >= p.popCap);
    }
    const t = Math.floor(this.game.time);
    const clock = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
    if (this.game.realm) {
      const g = this.game, v = g.councilVotes(), held = g.provincesOf(this.player).length, left = Math.ceil(g.untilCouncil());
      $('res-prov').innerHTML = `🏰 <b>${held}</b><small>${v.byPlayer[this.player]}/${v.need}🗳️</small>`;
      $('res-prov').title = `You hold ${held} of ${g.map.sites.length} provinces (+${held * REALM_TAX} gold in taxes every minute). ` +
        `They give you ${v.byPlayer[this.player]} Council votes; ${v.need} of ${v.total} elect you World Leader.`;
      const site = this.mouseWorld && g.siteAt(this.mouseWorld.x, this.mouseWorld.y);
      $('where').textContent = site ? `📍 ${site.name}` : '';
      const holder = site && g.knownOwner(site.id);
      $('where').style.color = site ? g.players[holder < 0 ? g.neutral : holder].color : '';
      $('where').title = site ? `Province of ${site.name}, ${holder < 0 ? 'not explored yet' : `held by ${this.ownerName(holder)}`}` : '';
      $('clock').textContent = `${g.realmDate().text} · ${clock}`;
      $('clock').title = `The World Council meets in ${Math.floor(left / 60)}m ${left % 60}s.`;
    } else $('clock').textContent = clock;
  }

  ownerName(pid) {
    const p = this.game.players[pid];
    return pid === this.player ? 'you' : this.game.playerName(pid);
  }

  commands() {
    const g = this.game, sel = this.selection;
    const out = [];
    const mine = sel.filter((e) => e.owner === this.player);
    if (!mine.length) return out;
    const units = mine.filter((e) => e.entity === 'unit');
    if (units.length) {
      // People crewing a selected catapult keep their post: their own orders are not offered.
      const hands = this.handsFree(units);
      if (hands.some((u) => u.def.worker)) {
        const page = this.buildPage || 'economy';
        for (const type of BUILD_MENU[page]) {
          const def = BUILDINGS[type];
          const cost = g.buildingCost(this.player, type);
          const locked = !g.buildingUnlocked(this.player, type);
          out.push({
            icon: def.icon, name: def.name, cost, desc: def.desc + (locked ? ` ${g.lockReason(this.player, type)}.` : ''),
            disabled: locked, poor: !canAfford(this.me.res, cost), action: () => this.startPlacing(type),
          });
        }
        const other = page === 'economy' ? 'military' : 'economy';
        out[9] = {
          icon: other === 'military' ? '🛡️' : '🌾', name: other === 'military' ? 'Military buildings' : 'Economic buildings',
          desc: 'Show the other page of buildings.', action: () => { this.buildPage = other; this.updatePanel(); },
        };
      } else if (units.some((u) => !u.def.horse)) {
        out.push({ icon: '⚔️', name: 'Attack-move', desc: 'Move and fight anything on the way.', action: () => { this.mode = 'attackMove'; this.placing = null; } });
      }
      const soldiers = hands.filter((u) => g.isSoldier(u));
      if (soldiers.length && !hands.some((u) => u.def.worker)) {
        // Formations on A S D: the one this group marches in now is marked.
        const now = g.groupFormation(soldiers);
        Object.entries(FORMATIONS).forEach(([key, f], i) => {
          out[4 + i] = {
            icon: f.icon, name: `${f.name} formation${key === now ? ' (current)' : ''}`, label: key === now ? '✓' : '',
            desc: `${f.desc} The soldiers form up now and keep this formation every time you move them.`,
            action: () => this.cmd.formation(soldiers, key),
          };
        });
        const trained = soldiers.filter((u) => g.hasSkill(u));
        const sworn = soldiers.filter((u) => g.canDischarge(u));
        if (sworn.length && !units.some((u) => u.def.siege)) {
          const low = trained.filter((u) => g.skillOf(u) < 1);
          if (trained.length) out[1] = {
            icon: '🎓', name: 'Retrain', disabled: !low.length,
            desc: `The soldiers walk into the nearest building that trains their kind (or right-click one) and come out with 100% fighting skill. It takes longer the more they forgot, and costs nothing. Skill fades after ${Math.round(SKILL.grace / 60)} minutes without fighting.`,
            action: () => { if (!this.cmd.retrain(low).length) this.message('There is no finished building of yours that trains them.', 'warn'); },
          };
          out[2] = {
            icon: '🧑‍🌾', name: 'Discharge',
            desc: 'The soldiers walk into the nearest building that trains their kind, lay down their arms and come back out as men villagers. Their gear is not paid back.',
            action: () => { if (!this.cmd.discharge(sworn).length) this.message('There is no finished building of yours that trains them.', 'warn'); },
          };
        }
        const sgts = soldiers.filter((u) => u.def.sergeant);
        if (sgts.length) {
          out[3] = {
            icon: '📯', name: 'Fill squad', disabled: sgts.every((s) => g.squadOf(s).length >= SQUAD_SIZE),
            desc: `Each sergeant calls the nearest soldiers of his kind who have no sergeant yet, up to ${SQUAD_SIZE}. You can also right-click a sergeant with soldiers.`,
            action: () => this.cmd.fillSquad(sgts),
          };
        }
        const inSquad = soldiers.filter((u) => (u.def.sergeant && g.squadOf(u).length) || u.sgt);
        if (inSquad.length) {
          out[7] = {
            icon: '🏳️', name: sgts.length ? 'Disband squad' : 'Leave squad',
            desc: 'Soldiers leave their squad and take orders on their own again. The sergeant still boosts soldiers around him.',
            action: () => {
              // Only the sergeants selected let their squads go: otherwise every selected soldier leaves.
              this.cmd.leaveSquad(sgts.length ? sgts : inSquad);
              this.select(this.selection.slice());
            },
          };
        }
      }
      const leader = units.find((u) => u.type === 'leader');
      if (leader && !hands.some((u) => u.def.worker)) {
        out[9] = {
          icon: '🏰', name: 'Take shelter', desc: 'Your leader rides into the nearest Town Center or Castle (or right-click one). Inside, nobody can reach them, they heal fast and the building shoots more arrows. If the building falls, they are thrown out.',
          action: () => {
            const b = g.nearestShelter(leader);
            if (b) this.cmd.shelter([leader], b);
            else this.message('You have no finished Town Center or Castle with room for your leader.', 'warn');
          },
        };
      }
      const riders = units.filter((u) => u.mount);
      if (riders.some((u) => u.def.worker)) {
        out[8] = {
          icon: '📦', name: 'Haul', desc: 'Click a resource (or one of your gatherers): the rider waits there, takes the gatherers\' loads and rides them to a drop-off. Right-clicking a gatherer does the same. Riders hunt animals from the saddle, but get off the horse to gather anything else.',
          action: () => { this.mode = 'haul'; this.placing = null; },
        };
      }
      // A catapult shows its own buttons; so do its crew and horse.
      const cats = [...new Set(units.map((u) => g.engineOf(u)).filter(Boolean))];
      if (cats.length) {
        const packing = cats.some((c) => c.switching && c.switching.to === 'move'), setting = cats.some((c) => c.switching && c.switching.to === 'attack');
        // ✓ marks the mode they are in; pressing it again does nothing.
        const inMode = (m) => cats.every((c) => c.mode === m && !c.switching);
        out[1] = {
          icon: '🐎', label: inMode('move') ? 'Move ✓' : packing ? 'Move…' : 'Move', name: packing ? 'Move mode (packing up...)' : inMode('move') ? 'Move mode (current)' : 'Move mode',
          desc: `The crew packs the catapult up for travel (${SIEGE_PACK_TIME} seconds). In Move mode a heavy horse can pull it, but it cannot shoot. Ordering it to move does this by itself.`,
          action: () => this.cmd.siegeMode(cats, 'move'),
        };
        out[2] = {
          icon: '🎯', label: inMode('attack') ? 'Battle ✓' : setting ? 'Battle…' : 'Battle', name: setting ? 'Battle mode (setting up...)' : inMode('attack') ? 'Battle mode (current)' : 'Battle mode',
          desc: `The crew sets the catapult up where it stands (${SIEGE_PACK_TIME} seconds). In Battle mode it shoots at anything in range, but cannot move. Ordering it to attack does this by itself once in range.`,
          action: () => this.cmd.siegeMode(cats, 'attack'),
        };
        out[8] = {
          icon: '☄️', label: 'Ground', name: 'Attack ground',
          desc: 'Then click a spot: the catapult rolls into range, sets up and keeps throwing stones there until you give another order. The stones hurt enemies near where they land.',
          action: () => { this.mode = 'bombard'; this.placing = null; },
        };
        if (cats.some((c) => c.crew.length < c.def.crew || !c.horse)) {
          out[3] = {
            icon: '📯', label: 'Crew', name: 'Call crew and horse',
            desc: 'Two of your nearest free people (soldiers before villagers) and a heavy horse come to the catapult. You can also right-click the catapult with them, or right-click them with the catapult selected.',
            action: () => {
              for (const c of cats) { const r = this.cmd.callCrew(c); if (r && r.error) this.message(r.error + '.', 'warn'); }
            },
          };
        }
      }
      const crews = cats.filter((c) => c.crew.length || c.horse);
      if (crews.length && !riders.length) {
        out[10] = {
          icon: '🔓', name: 'Release crew', desc: 'The crew and the horse leave the catapult. Without two people it cannot shoot, and without a heavy horse it cannot move.',
          action: () => this.cmd.dismount(crews),
        };
      }
      if (riders.length) {
        out[10] = {
          icon: '🦶', name: 'Dismount', desc: 'Get off the horse. It waits here and anyone can ride it again (right-click it). Villagers must dismount to gather or build.',
          action: () => this.cmd.dismount(riders),
        };
      }
      out[SLOT_KEYS.length - 1] = { icon: '✋', name: 'Stop', desc: 'Stop current orders.', action: () => this.cmd.stop(units) };
      return out;
    }
    const b = mine[0];
    if (b.entity !== 'building' || !b.complete) return out;
    if (b.def.farm) {
      // Every farm keeps its own switch; with several farms selected, all of them follow the first.
      const farms = mine.filter((x) => x.entity === 'building' && x.def.farm), on = !b.replant;
      const cost = g.replantCost(this.player);
      out[0] = {
        icon: b.replant ? '🔁' : '⏹️', name: b.replant ? 'Auto-replant: ON (click to turn off)' : 'Auto-replant: OFF (click to turn on)', cost,
        desc: `When ${farms.length > 1 ? 'these farms run' : 'this farm runs'} out of food, replant automatically for ${cost.wood} wood. Off: the farm is gone when its food runs out. Each farm has its own switch.`,
        action: () => this.cmd.replant(farms, on),
      };
    }
    // Queue in whichever selected building of this type is least busy.
    const leastBusy = () => mine.filter((x) => x.type === b.type && x.complete).sort((x, y) => x.queue.length - y.queue.length)[0];
    // Shift+click queues several at once; stop at the first one that can't be queued.
    const trainMany = (type, female, shift) => {
      let done = 0, err = null;
      for (let i = 0; i < (shift ? QUEUE_SHIFT : 1); i++) {
        const r = this.cmd.train(leastBusy(), type, female);
        if (r && r.error) { err = r.error; break; }
        done++;
      }
      if (err) this.message(done ? `Queued ${done}. ${err}.` : err + '.', 'warn');
    };
    for (const type of g.trainable(b)) {
      const def = g.unitDef(this.player, type);
      if (def.worker) {
        // Choose a man or a woman. A man costs more because he can enlist at the Barracks.
        for (const female of [false, true]) {
          const cost = g.queueCost(this.player, { type, female });
          out.push({
            icon: VILLAGER_ICON[female ? 'woman' : 'man'], label: female ? 'Woman' : 'Man', name: female ? 'Villager (woman)' : 'Villager (man)', cost,
            desc: female ? 'Gathers resources and constructs buildings.'
              : 'Gathers resources and constructs buildings. Costs more than a woman because he can enlist and become a soldier: every soldier is trained from a man.',
            poor: !canAfford(this.me.res, cost), action: (shift) => trainMany(type, female, shift),
          });
        }
        continue;
      }
      // A locked unit shows greyed out with the research it needs; its sergeant stays hidden until then.
      const lock = g.unitLockReason(this.player, type);
      if (lock && def.sergeant) continue;
      const limit = lock ? '' : g.sergeantLimitReason(this.player, type);
      out.push({
        icon: unitIcon(def), name: def.name, cost: def.cost, desc: def.desc + ` (HP ${def.hp}, attack ${def.atk}, armor ${def.armor}${def.range > 1 ? `, range ${def.range}` : ''})` + (lock || limit ? ` ${lock || limit}.` : ''),
        disabled: !!(lock || limit), limit, poor: !canAfford(this.me.res, def.cost), action: (shift) => trainMany(type, undefined, shift),
      });
    }
    for (const tech of g.researchable(b)) {
      const def = TECHS[tech], cost = g.techCost(b.owner, tech);
      out.push({
        icon: def.icon, name: def.name, cost, desc: `${def.desc} Research takes ${def.time} seconds.`,
        disabled: !!b.research, poor: !canAfford(this.me.res, cost), action: () => {
          const r = this.cmd.research(b, tech);
          if (r && r.error) this.message(r.error + '.', 'warn');
        },
      });
    }
    if (b.def.enlist) {
      out[8] = {
        icon: '📯', name: 'Call men', desc: 'Send your nearest men (idle ones first) to fill the soldiers waiting in the queue. You can also right-click this building with male villagers.',
        action: () => {
          const r = this.cmd.callMen(b);
          if (r && r.error) this.message(r.error + '.', 'warn');
        },
      };
      if (b.recruits && b.recruits.length) {
        out[9] = {
          icon: '🚪', name: 'Send recruits out', desc: 'The men waiting inside come back out as villagers.',
          action: () => this.cmd.release(b),
        };
      }
    }
    if (b.def.upgrade) {
      const up = b.def.upgrade, next = BUILDINGS[up.to];
      out[8] = {
        icon: next.icon, name: `Upgrade to ${next.name}`, desc: `Send your nearest villagers (idle ones first, women before men) inside. When ${up.workers} villagers are in, it becomes a ${next.name} after ${up.time} seconds and the ${up.workers} villagers are used up. You can also right-click it with villagers.`,
        action: () => {
          const r = this.cmd.callStaff(b);
          if (r && r.error) this.message(r.error + '.', 'warn');
        },
      };
      if (b.staff && b.staff.length) {
        out[9] = {
          icon: '🚪', name: 'Send villagers out', desc: 'The villagers inside come back out and the upgrade stops.',
          action: () => this.cmd.releaseStaff(b),
        };
      }
    }
    if (b.def.staff) {
      out[8] = {
        icon: '📯', name: 'Call workers', desc: `Send your nearest villagers (idle ones first, women before men) to work inside. It needs ${b.def.staff} workers to produce anything. You can also right-click it with villagers.`,
        action: () => {
          const r = this.cmd.callStaff(b);
          if (r && r.error) this.message(r.error + '.', 'warn');
        },
      };
      if (b.staff && b.staff.length) {
        out[9] = {
          icon: '🚪', name: 'Send workers out', desc: 'The workers come back out as villagers. Production stops until they return.',
          action: () => this.cmd.releaseStaff(b),
        };
      }
    }
    if (b.drill && b.drill.length && !b.guest) {
      out[10] = {
        icon: '🚪', name: 'Send soldiers out', desc: 'The soldiers retraining inside come out now, with the fighting skill they have.',
        action: () => this.cmd.releaseDrill(b),
      };
    }
    if (b.guest) {
      out[10] = {
        icon: '🚪', name: 'Leave shelter', desc: 'Your leader comes out of the building.',
        action: () => { const ld = g.byId.get(b.guest); this.cmd.leave(b); if (ld) this.select([ld]); },
      };
    }
    if (b.def.market) {
      const trade = (res, action) => {
        const r = this.cmd.trade(b, res, action);
        if (r && r.error) this.message(r.error + '.', 'warn');
      };
      const goods = Object.keys(MARKET.base);
      goods.forEach((res, i) => {
        const buy = Math.round(g.market[res]);
        out[i] = {
          icon: RES_ICON[res], label: 'Buy', name: `Buy ${MARKET.lot} ${res} for ${buy} gold`, cost: { gold: buy },
          desc: 'Each purchase raises the price for everyone.', poor: this.me.res.gold < buy, action: () => trade(res, 'buy'),
        };
        out[4 + i] = {
          icon: RES_ICON[res], label: 'Sell', name: `Sell ${MARKET.lot} ${res} for ${g.sellPrice(res)} gold`, cost: { [res]: MARKET.lot },
          desc: 'Each sale lowers the price for everyone.', poor: this.me.res[res] < MARKET.lot, action: () => trade(res, 'sell'),
        };
      });
    }
    return out;
  }

  updatePanel() {
    const sel = this.selection;
    const cmds = this.commands();
    // Command grid
    const sig = sel.map((e) => e.id).join(',') + '|' + cmds.map((c) => c && (c.name + c.poor + c.disabled + (c.limit || ''))).join(',');
    if (sig !== this.panelSig) {
      this.panelSig = sig;
      const grid = $('commands');
      grid.innerHTML = '';
      for (let i = 0; i < SLOT_KEYS.length; i++) {
        const c = cmds[i];
        const btn = document.createElement('button');
        btn.className = 'cmd';
        if (c) {
          btn.innerHTML = `<span class="icon">${c.icon}</span><span class="key">${SLOT_KEYS[i]}</span>${c.label ? `<span class="lbl">${c.label}</span>` : ''}`;
          btn.classList.toggle('poor', !!c.poor);
          btn.disabled = !!c.disabled;
          btn.onclick = (e) => c.action(e.shiftKey);
          btn.onmouseenter = () => this.showTip(btn, c, SLOT_KEYS[i]);
          btn.onmouseleave = () => this.hideTip();
        } else btn.classList.add('empty');
        grid.appendChild(btn);
      }
    }
    this.updateInfo();
    this.updateStances();
  }

  showTip(el, c, key) {
    const tip = $('tooltip');
    tip.innerHTML = `<b>${c.name}</b> <span class="k">[${key}]</span>` +
      (c.cost ? `<div class="cost">${RESOURCES.filter((r) => c.cost[r]).map((r) => `<span class="${this.me.res[r] < c.cost[r] ? 'short' : ''}">${RES_ICON[r]} ${c.cost[r]}</span>`).join(' ')}</div>` : '') +
      `<div>${c.desc}</div>`;
    const r = el.getBoundingClientRect();
    tip.style.left = Math.min(window.innerWidth - 270, r.left) + 'px';
    tip.style.bottom = window.innerHeight - r.top + 8 + 'px';
    tip.classList.remove('hidden');
  }
  hideTip() { $('tooltip').classList.add('hidden'); }

  updateInfo() {
    const g = this.game, sel = this.selection, info = $('info');
    if (!sel.length) {
      const p = this.me;
      if (g.realm) {
        const v = g.councilVotes(), left = Math.ceil(g.untilCouncil());
        const rows = g.players.filter((pl) => !pl.neutral).map((pl) => `<li><span style="color:${pl.color}">${pl.id === this.player ? 'You' : escapeHtml(g.playerName(pl.id))}</span>: ${g.provincesOf(pl.id).length} provinces, ${v.byPlayer[pl.id]} votes</li>`).join('');
        info.innerHTML = `<div class="title">${escapeHtml(g.realmName(this.player))}</div>
          <div class="status">🗳️ The World Council meets in ${Math.floor(left / 60)}m ${left % 60}s. ${v.need} of ${v.total} votes elect a World Leader.</div>
          <ul class="bonuses">${rows}<li>Free Lords: ${g.provincesOf(g.neutral).length} provinces</li></ul>
          <div class="desc">Take a town by holding its square with soldiers once its defenders are gone. Every province pays ${REALM_TAX} gold a minute and votes for its holder. Press M for the view of the whole realm.</div>`;
        return;
      }
      info.innerHTML = `<div class="title">${escapeHtml(g.realmName(this.player))}${p.title ? ` <span class="hint">(${p.empire.name})</span>` : ''}</div><div class="motto">“${p.empire.motto}”</div>
        <ul class="bonuses">${p.empire.bonuses.map((b) => `<li>${b}</li>`).join('')}${p.empire.weaknesses.map((b) => `<li class="weak">${b}</li>`).join('')}</ul>`;
      return;
    }
    if (sel.length > 1) {
      const groups = {};
      for (const e of sel) (groups[e.type] = groups[e.type] || []).push(e);
      info.innerHTML = `<div class="title">${sel.length} selected</div><div class="multi">${Object.entries(groups).map(([t, list]) =>
        `<button class="unit-chip" data-type="${t}">${unitIcon(UNITS[t] || BUILDINGS[t])}<b>${list.length}</b></button>`).join('')}</div>`;
      info.querySelectorAll('.unit-chip').forEach((b) => { b.onclick = () => this.select(groups[b.dataset.type]); });
      return;
    }
    const e = sel[0];
    if (e.entity === 'node') {
      const a = ANIMALS[e.kind];
      let html = `<div class="title">${NODE_NAME[e.kind]}</div>`;
      // An animal still to be brought down shows its health; its meat comes once it is down.
      if (e.hp > 0) html += `<div class="hpbar"><i style="width:${Math.round((e.hp / e.maxHp) * 100)}%"></i><span>${Math.ceil(e.hp)} / ${e.maxHp}</span></div>
        <div class="stats">⚔️ ${a.atk} &nbsp; 🛡️ ${a.armor || 0}</div>`;
      html += `<div>${RES_ICON[e.res]} ${Math.ceil(e.amount)} ${e.res}${e.hp > 0 ? ' once brought down' : ' remaining'}</div>`;
      if (a && (e.hp > 0 || e.maxHp === undefined)) html += `<div class="status">${a.desc}</div>`;
      info.innerHTML = html;
      return;
    }
    const owner = g.players[e.owner];
    const hpPct = Math.round((e.hp / e.maxHp) * 100);
    const title = e.def.worker ? `${e.def.name} (${e.female ? 'woman' : 'man'})` : e.site !== undefined ? `${e.def.name} of ${g.map.sites[e.site].name}` : e.def.name;
    let html = `<div class="title">${e.def.worker ? VILLAGER_ICON[e.female ? 'woman' : 'man'] : unitIcon(e.def)} ${title}${e.owner !== this.player ? ` <span class="enemy" style="color:${owner.color}">(${escapeHtml(this.game.playerName(e.owner))})</span>` : ''}</div>
      <div class="hpbar"><i style="width:${hpPct}%"></i><span>${Math.ceil(e.hp)} / ${e.maxHp}</span></div>`;
    if (e.entity === 'building' && e.complete && !e.def.farm) {
      const atk = e.def.attack && g.buildingAttack(e);
      html += `<div class="stats">${atk ? `⚔️ ${atk.atk} &nbsp; 🎯 ${atk.range} &nbsp; ` : ''}🛡️ ${g.buildingArmor(e)}</div>`;
    }
    if (e.entity === 'unit') {
      html += `<div class="stats">${e.def.heal ? `💚 ${e.def.heal.rate}/s &nbsp; 🎯 ${e.def.heal.range}` : `⚔️ ${e.def.atk}`} &nbsp; 🛡️ ${e.def.armor}${e.def.range > 1 ? ` &nbsp; 🎯 ${e.def.range}` : ''} &nbsp; 👁️ ${e.def.sight}</div>`;
      if (g.hasSkill(e) && e.owner === this.player) {
        const sk = Math.round(g.skillOf(e) * 100);
        html += sk >= 100 ? `<div class="status">🎓 Fighting skill: 100%</div>`
          : `<div class="${sk < 75 ? 'warn' : 'status'}">🎓 Fighting skill: ${sk}% (attack ${sk}%). Press Retrain (W) or right-click a building that trains his kind.</div>`;
        if (e.order && e.order.type === 'drill') html += `<div class="status">🎓 Going to retrain</div>`;
        if (e.order && e.order.type === 'discharge') html += `<div class="status">🧑‍🌾 Going to lay down his arms</div>`;
      }
      if (e.def.heal && e.owner === this.player) html += `<div class="status">${e.order && e.order.type === 'heal' ? '💚 Healing' : 'Right-click one of your wounded to heal him.'}</div>`;
      if (e.def.sergeant) {
        const n = g.squadOf(e).length;
        html += `<div class="status">🚩 Squad: ${n} / ${SQUAD_SIZE} ${escapeHtml(UNITS[e.def.sergeant].name.toLowerCase())}${e.owner === this.player && n < SQUAD_SIZE ? ' · right-click him with more, or press Fill squad (R)' : ''}</div>`;
      } else if (e.sgt && g.byId.get(e.sgt)) html += `<div class="status">🚩 In the squad of a ${escapeHtml(g.byId.get(e.sgt).def.name)}</div>`;
      if (e.boost) html += `<div class="status">💪 Near ${e.boost === 2 ? 'your leader' : 'a sergeant'}: ${e.def.heal ? '' : `+${Math.round(AURAS[e.boost].atk * 100)}% attack, `}+${AURAS[e.boost].armor} armour</div>`;
      if (e.type === 'leader' && e.owner === this.player) html += `<div class="status">👑 Soldiers within ${LEADER_AURA.radius} tiles: +${Math.round(LEADER_AURA.atk * 100)}% attack, +${LEADER_AURA.armor} armour</div>`;
      if (g.isSoldier(e) && e.owner === this.player) html += `<div class="status">Formation: ${FORMATIONS[e.formation || 'square'].name}</div>`;
      if (e.mount) html += `<div class="status">🐎 Riding a ${UNITS[e.mount].name.toLowerCase()}${e.def.worker ? ` · hauls up to ${UNITS[e.mount].haul}` : ''}</div>`;
      if (e.type === 'leader' && e.owner === this.player && e.order && e.order.type === 'shelter') html += `<div class="status">🏰 Riding to take shelter</div>`;
      if (e.def.horse && e.owner === this.player) {
        html += e.order && e.order.type === 'hitch' ? `<div class="status">🐎 Pulling a catapult</div>`
          : `<div class="status">No rider. Right-click it with a villager or soldier to mount.${e.type === SIEGE_HORSE ? ' Or select it and right-click a catapult to pull it.' : ''}</div>`;
      }
      if (e.def.siege && e.owner === this.player) {
        const n = e.crew ? e.crew.length : 0;
        html += e.manned ? `<div class="status">👷 Crew ${n} / ${e.def.crew}: ready</div>`
          : `<div class="warn">👷 Crew ${n} / ${e.def.crew}: ${n < e.def.crew ? 'press Call crew, or right-click it with any units on foot' : 'the crew is on its way'}. It cannot shoot or change mode until then.</div>`;
        html += e.pulled ? `<div class="status">🐎 A heavy horse pulls it</div>`
          : `<div class="warn">🐎 No heavy horse: it cannot move. Press Call crew, or right-click the catapult with a heavy horse from the Stable.</div>`;
        if (e.order && e.order.type === 'bombard') html += `<div class="status">☄️ Attacking the ground</div>`;
        if (e.switching) html += `<div class="warn">⏳ ${e.switching.to === 'attack' ? 'Setting up for Battle mode' : 'Packing up for Move mode'}: ${Math.ceil(e.switching.t)} s</div>`;
        else html += e.mode === 'attack' ? `<div class="status">🎯 Battle mode: shoots, cannot move</div>` : `<div class="status">🐎 Move mode: can travel, cannot shoot</div>`;
      }
      if (e.order && e.order.type === 'crew' && e.owner === this.player) html += `<div class="status">👷 Crewing a catapult</div>`;
      if (e.def.worker && e.owner === this.player) {
        const o = e.order;
        const what = !o ? 'Idle' : o.type === 'build' ? (o.target && o.target.entity === 'building' && o.target.complete ? 'Repairing' : 'Building') : o.type === 'gather' ? `Gathering ${o.target && o.target.res ? o.target.res : 'food'}` :
          o.type === 'return' ? 'Returning resources' : o.type === 'haul' ? `Hauling ${o.target && o.target.res ? o.target.res : 'food'} for the gatherers` :
          o.type === 'bombard' ? 'Bombarding' : o.type === 'mount' ? 'Going to mount a horse' : o.type === 'staff' ? (o.target && o.target.def ? `Going to work at the ${o.target.def.name}` : 'Going to work') : o.type === 'enlist' ? (o.target && o.target.def ? `Going to enlist at the ${o.target.def.name}` : 'Going to enlist') : 'Moving';
        html += `<div class="status">${what}${e.carry.amount > 0 ? ` · carrying ${Math.floor(e.carry.amount)} ${e.carry.res}` : ''}</div>`;
      }
      html += `<div class="desc">${e.def.desc}</div>`;
    } else {
      if (!e.complete) html += `<div class="status">Under construction: ${Math.floor(e.progress * 100)}%</div>`;
      else if (e.owner === this.player) {
        if (e.hp < e.maxHp) {
          const rc = g.repairCost(e, e.maxHp - e.hp);
          html += `<div class="status">🔨 Repair to full: ${RESOURCES.filter((r) => rc[r]).map((r) => `<span class="${this.me.res[r] < rc[r] ? 'short' : ''}">${RES_ICON[r]} ${Math.ceil(rc[r])}</span>`).join(' ')} · right-click it with villagers</div>`;
        }
        if (e.queue.length) {
          html += `<div class="queue">${e.queue.map((q, i) => `<button class="q" data-i="${i}" title="Click to cancel">${q.female !== undefined ? VILLAGER_ICON[q.female ? 'woman' : 'man'] : unitIcon(UNITS[q.type])}${i === 0 ? `<i style="width:${Math.floor(q.progress * 100)}%"></i>` : ''}</button>`).join('')}</div>`;
          if (e.blocked === 'staff') html += `<div class="warn">Needs ${e.def.staff} workers inside: right-click it with villagers, or press Call workers.</div>`;
          else if (e.blocked === 'men') html += `<div class="warn">Waiting for a man: right-click this building with a male villager, or press Call men.</div>`;
          else if (e.blocked) html += `<div class="warn">Need more houses!</div>`;
        } else if (e.def.trains) html += `<div class="status">Right-click to set a rally point.${e.type === 'castle' || e.type === 'barracks' ? ' Right-click one of your horses and new soldiers ride it straight away.' : ''}</div>`;
        if (e.research) {
          const t = TECHS[e.research.tech];
          html += `<div class="queue"><button class="rq" title="Click to cancel">${t.icon}<i style="width:${Math.floor(e.research.progress * 100)}%"></i></button> Researching ${t.name}</div>`;
        }
        const done = Object.keys(TECHS).filter((t) => TECHS[t].at === e.type && this.me.techs[t]);
        if (done.length) html += `<div class="status">Researched: ${done.map((t) => TECHS[t].name).join(', ')}</div>`;
        const uni = TECHS[BUILDINGS.university.requiresTech];
        if (e.type === uni.at && !this.me.techs[BUILDINGS.university.requiresTech] && done.length < uni.afterResearches) {
          html += `<div class="status">📜 ${uni.name}: ${done.length} of ${uni.afterResearches} researches done here to open it.</div>`;
        }
        if (e.def.market) html += `<div class="status">Market prices (gold per ${MARKET.lot}): ${Object.keys(MARKET.base).map((r) => `${RES_ICON[r]} ${Math.round(g.market[r])}`).join(' ')}</div>`;
        if (e.def.shelter) html += e.guest ? `<div class="status">👑 ${escapeHtml(this.game.leaderName(this.player))} shelters here: out of reach, healing fast, +${SHELTER_ARROWS} arrows. Press C to come out.</div>`
          : `<div class="status">Right-click it with your leader to take shelter.</div>`;
        if (e.def.staff) {
          const n = e.staff ? e.staff.length : 0;
          html += n >= e.def.staff ? `<div class="status">👷 Workers ${n} / ${e.def.staff}: at work</div>`
            : `<div class="warn">👷 Workers ${n} / ${e.def.staff}: it produces nothing until ${e.def.staff} villagers work inside. Right-click it with villagers or press Call workers.</div>`;
        }
        if (e.def.upgrade) {
          const up = e.def.upgrade, next = BUILDINGS[up.to], n = e.staff ? e.staff.length : 0;
          if (e.blocked === 'room') html += `<div class="warn">No room for a ${next.name}: it needs ${next.size}x${next.size} free tiles around this ${e.def.name}.</div>`;
          else if (n >= up.workers) html += `<div class="queue"><button class="q" disabled>${next.icon}<i style="width:${Math.floor((e.upgrading || 0) * 100)}%"></i></button> Becoming a ${next.name}</div>`;
          else html += `<div class="status">🧑 Villagers inside: ${n} / ${up.workers}. With ${up.workers} it becomes a ${next.name} (the villagers are used up). Right-click it with villagers or press Upgrade.</div>`;
        }
        if (e.def.enlist) {
          const n = e.recruits ? e.recruits.length : 0;
          html += `<div class="status">🧑 Men waiting to enlist: ${n}. Each queued soldier is trained from one of them.</div>`;
          if (e.drill && e.drill.length) html += `<div class="status">🎓 Soldiers retraining inside: ${e.drill.length}</div>`;
        }
        if (e.def.pop) html += `<div class="status">Supports ${e.def.pop} population.</div>`;
        if (e.def.dropoff) html += `<div class="status">Accepts ${e.def.dropoff.map((r) => RES_ICON[r]).join(' ')}</div>`;
        if (e.def.farm) {
          html += `<div class="status">🌾 Food left: ${Math.ceil(e.food || 0)} · ${e.worker ? 'Being farmed' : 'Needs a farmer'}</div>`;
          html += e.waiting ? `<div class="warn">Used up: waiting for ${g.replantCost(this.player).wood} wood to replant.</div>`
            : `<div class="status">🔁 Auto-replant is ${e.replant ? 'ON: it replants itself when the food runs out' : 'OFF: the farm is gone when the food runs out'}.</div>`;
        }
      }
      if (e.site !== undefined) {
        html += `<div class="status">${g.map.sites[e.site].capital === e.owner && e.owner === this.player ? 'Your capital. ' : ''}Holds the province of ${g.map.sites[e.site].name}. Hold the town square with ${SIEGE_MIN} soldiers and no defenders for ${SIEGE_TIME} seconds, or bring the Town Center down, to take it.</div>`;
        if (e.siege > 0) html += `<div class="warn">Under siege: ${Math.floor(e.siege * 100)}%</div>`;
      }
      html += `<div class="desc">${e.def.desc}</div>`;
    }
    info.innerHTML = html;
    info.querySelectorAll('.q').forEach((b) => { b.onclick = () => this.cmd.cancel(e, +b.dataset.i); });
    info.querySelectorAll('.rq').forEach((b) => { b.onclick = () => this.cmd.cancelResearch(e); });
  }

  drawMinimap() {
    const mm = $('minimap');
    this.r.drawMinimap(mm.getContext('2d'), mm.width, this.player);
  }
}
