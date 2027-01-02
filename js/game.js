'use strict';
// The simulation. No DOM access here, so it also runs headless (see tests/).

const INTERACT = 18; // px, edge distance at which peasants gather/build/drop off
const GRID_CELL = 8; // tiles per side of an entity bucket
const CREW_REACH = 3 * TILE; // how close a crew member must stand for a siege engine to work

class Game {
  constructor({ seed = 1, empires = ['aldermark', 'valmont'], difficulty = 'normal', ai = [false, true], teams, viewer, battle, realm, start, maxPop, fog, resources, colors, leaders, titles, cheats } = {}) {
    if (empires.length < 2 || empires.length > MAX_PLAYERS) throw new Error(`A game needs 2-${MAX_PLAYERS} players`);
    // Players on the same team are allies; by default everyone fights alone.
    teams = teams || empires.map((_, i) => i + 1);
    this.seed = seed;
    // Realm mode (realm.js): one big seamless map with provinces, free towns and a yearly
    // World Council. realm = { size (tiles), yearLen (seconds) }.
    this.realm = realm ? { size: realm.size || 384, yearLen: realm.yearLen || 3600 } : null;
    this.map = this.realm ? generateRealm(seed, { size: this.realm.size, players: empires.length }) : generateMap(seed, empires.length);
    // How rich the map is (RESOURCE_LEVELS): every node holds its usual amount times the scale.
    // node.full remembers what a node held at the start.
    this.resources = cleanResourceLevel(resources);
    const richness = RESOURCE_LEVELS[this.resources].scale;
    for (const n of this.map.nodes) n.amount = n.full = Math.max(1, Math.round(n.amount * richness));
    // Battle mode (from the world map): armies only, no economy. battle = { armies: [{ units: {type: n}, leader }] }
    this.battle = battle || null;
    // Population limit chosen in the menu: one number for everyone, or one per player.
    const limitOf = (id) => cleanMaxPop(Array.isArray(maxPop) ? maxPop[id] : maxPop);
    // Starting forces chosen in the menu (see START_PRESETS): the same for everyone, or an
    // array with one entry per player. null is the usual start. Never more than the player's limit.
    const startOf = (id) => (battle ? null : cleanStartForces(Array.isArray(start) ? start[id] : start, limitOf(id) - 2));
    this.time = 0;
    this.nextId = 1;
    this.entities = [];
    this.byId = new Map();
    this.projectiles = [];
    this.events = [];
    this.depleted = [];
    this.over = null; // { winner }
    this.difficulty = Object.hasOwn(DIFFICULTY, difficulty) ? DIFFICULTY[difficulty] : DIFFICULTY.normal;
    this.occupied = new Int32Array(this.map.w * this.map.h); // building id per tile (incl. walkable farms)
    this.visible = new Uint8Array(this.map.w * this.map.h);
    this.explored = new Uint8Array(this.map.w * this.map.h);
    this.visionT = 0;
    this.lastAlert = {};
    this.dirtyNodes = new Set(); // nodes whose amount changed (for network sync)
    this.movedDeer = new Set(); // deer that stepped to another tile (for network sync)
    // Whose eyes the fog of war uses: the first human by default, -1 for no fog.
    this.viewer = viewer !== undefined ? viewer : ai.indexOf(false);
    // Fog of war mode chosen in the menu (FOG_MODES): explore, reveal or dark.
    this.fog = cleanFog(fog);
    // Cheat codes allowed in this game (menu option; the host's choice in multiplayer).
    this.cheats = !!cheats;
    this.defCache = new Map();
    this.pathCache = new Map(); // recent long paths, shared by nearby units
    this.market = { ...MARKET.base }; // gold per lot, shared by everyone

    // Banner colors picked in the menu (colors[i], or null for the empire's own); never two the same.
    const banner = resolveColors(empires, colors || []);
    this.players = empires.map((key, id) => ({
      id, empireKey: key, empire: EMPIRES[key], trim: trimFor(banner[id], EMPIRES[key].trim), team: teams[id],
      color: banner[id],
      // The leader's name picked in the menu, or the empire's own leader.
      leader: cleanLeaderName((leaders || [])[id]) || EMPIRES[key].leader,
      // The clan or country name picked in the menu (null: the empire's own name).
      title: cleanRealmName((titles || [])[id]),
      res: { ...START_RES }, techs: {},
      pop: 0, popCap: 0, maxPop: limitOf(id), start: startOf(id), defeated: false, ai: ai[id],
      stats: { trained: 0, killed: 0, lost: 0, gathered: 0, built: 0 },
    }));
    // The Free Lords hold every town nobody has taken yet. They only defend themselves.
    if (this.realm) {
      this.neutral = this.players.length;
      this.players.push({
        id: this.neutral, empireKey: 'rebels', empire: EMPIRES.rebels, trim: EMPIRES.rebels.trim, team: -1, color: EMPIRES.rebels.color,
        res: Object.fromEntries(RESOURCES.map((r) => [r, 0])), techs: {}, pop: 0, popCap: 0, defeated: false, ai: false, neutral: true,
        name: EMPIRES.rebels.name, stats: { trained: 0, killed: 0, lost: 0, gathered: 0, built: 0 },
      });
    }
    this.cellCols = Math.ceil(this.map.w / GRID_CELL);
    this.grid = Array.from({ length: this.cellCols * Math.ceil(this.map.h / GRID_CELL) }, () => []);

    if (battle) this.setupBattle(battle);
    else for (const p of this.players) {
      if (p.neutral) continue;
      const s = this.map.starts[p.id];
      const tc = this.addBuilding(p.id, 'towncenter', s.x - 2, s.y - 2, true);
      const toCenter = Math.atan2(this.map.h * TILE / 2 - tc.y, this.map.w * TILE / 2 - tc.x);
      if (p.start) this.addStartForces(p, tc, toCenter);
      else {
        // Two men and two women to work the land, and the leader: the player in the game.
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * Math.PI * 2 + (p.id ? Math.PI : 0);
          this.addUnit(p.id, 'peasant', tc.x + Math.cos(a) * 3 * TILE, tc.y + Math.sin(a) * 3 * TILE);
        }
      }
      p.leaderId = this.addUnit(p.id, 'leader', tc.x + Math.cos(toCenter) * 4 * TILE, tc.y + Math.sin(toCenter) * 4 * TILE).id;
      if (this.realm && !p.start) this.addGroup(p.id, ROYAL_GUARD_REALM, tc.x + Math.cos(toCenter) * 6 * TILE, tc.y + Math.sin(toCenter) * 6 * TILE);
    }
    if (this.realm) this.setupRealm();
    this.ais = this.players.map((p) => (p.ai ? new AIController(this, p.id) : null));
    this.updatePop();
    this.computeVision();
  }

  // Armies face each other across the middle of the map.
  setupBattle(battle) {
    const c = this.map.w / 2;
    const spots = [[c - 14, c + 14], [c + 13, c - 13]];
    for (const p of this.players) {
      p.res = Object.fromEntries(RESOURCES.map((r) => [r, 0]));
      const [sx, sy] = spots[p.id];
      this.clearArea(sx, sy, 8);
      const army = battle.armies[p.id];
      const types = Object.entries(army.units).flatMap(([t, n]) => Array(n).fill(t));
      // Ranged units in the back rows, the leader behind them.
      types.sort((a, b) => (UNITS[a].range > 1) - (UNITS[b].range > 1));
      const facing = Math.atan2(c - sy, c - sx), back = facing + Math.PI, side = facing + Math.PI / 2;
      const cols = Math.max(4, Math.ceil(Math.sqrt(types.length * 2)));
      types.forEach((t, i) => {
        const row = Math.floor(i / cols), col = i % cols - (cols - 1) / 2;
        const x = (sx + 0.5) * TILE + Math.cos(side) * col * 24 + Math.cos(back) * row * 26;
        const y = (sy + 0.5) * TILE + Math.sin(side) * col * 24 + Math.sin(back) * row * 26;
        this.addUnit(p.id, t, x, y);
      });
      if (army.leader) {
        const rows = Math.ceil(types.length / cols) + 1;
        p.leaderId = this.addUnit(p.id, 'leader', (sx + 0.5) * TILE + Math.cos(back) * rows * 26, (sy + 0.5) * TILE + Math.sin(back) * rows * 26).id;
      }
    }
    for (const e of this.entities) e.facing = e.x < this.map.w * TILE / 2 ? 1 : -1;
  }

  // ---------- realm ----------
  setupRealm() {
    const map = this.map;
    this.siteTC = map.sites.map(() => 0);
    this.taxT = REALM_TAX_PERIOD;
    this.councils = [];
    for (const s of map.sites) {
      let tc;
      if (s.capital >= 0) tc = this.entities.find((e) => e.type === 'towncenter' && e.owner === s.capital);
      else {
        const pid = this.neutral;
        tc = this.addBuilding(pid, 'towncenter', s.x - 2, s.y - 2, true);
        // A few houses and watch towers make a town; the garrison stands in the square.
        const spots = [[-6, -1], [4, -1], [-1, -6], [-1, 4]];
        for (let k = 0; k < FREE_TOWERS[s.tier]; k++) {
          const [dx, dy] = spots[k];
          if (this.canPlace(pid, 'tower', s.x + dx, s.y + dy)) this.addBuilding(pid, 'tower', s.x + dx, s.y + dy, true);
        }
        for (const [dx, dy] of [[4, 4], [-6, 4]]) if (this.canPlace(pid, 'house', s.x + dx, s.y + dy)) this.addBuilding(pid, 'house', s.x + dx, s.y + dy, true);
        this.addGroup(pid, FREE_GARRISON[s.tier], tc.x, tc.y + 3.5 * TILE);
      }
      tc.site = s.id;
      this.siteTC[s.id] = tc.id;
    }
    // Who the viewer believes holds each town (-1: never seen it, so it looks like any other town).
    // Players start at random places, so the others' capitals stay hidden until someone finds them.
    this.siteKnown = map.sites.map((s) => (this.viewerAlly(s.capital) ? s.capital : -1));
  }
  // Is this player the viewer or the viewer's ally?
  viewerAlly(pid) { return pid >= 0 && this.viewer >= 0 && this.players[pid] && !this.players[pid].neutral && this.isAlly(pid, this.viewer); }
  // Who the viewer knows to hold a town: the real holder once the town has been seen, -1 before.
  // With no fog (or no viewer, on the server) everything is known.
  knownOwner(site) {
    const o = this.provinceOwner(site);
    if (!this.siteKnown || this.viewer < 0 || this.fog === 'reveal' || this.viewerAlly(o)) return o;
    return this.siteKnown[site];
  }

  // Place a block of troops around a point.
  addGroup(pid, units, x, y) {
    const types = Object.entries(units).flatMap(([t, n]) => Array(n).fill(t));
    const cols = Math.max(3, Math.ceil(Math.sqrt(types.length)));
    return types.map((t, i) => this.addUnitNear(pid, t, x + (i % cols - (cols - 1) / 2) * 22, y + Math.floor(i / cols) * 22));
  }
  // A unit at a point, or on the nearest free tile when the point is water, rock or a building.
  addUnitNear(pid, type, px, py) {
    const tx = Math.floor(px / TILE), ty = Math.floor(py / TILE);
    if (Pathfinder.passable(this.map, tx, ty)) return this.addUnit(pid, type, px, py);
    const f = this.freeTileNear({ tx, ty, size: 1 }, px, py);
    return f ? this.addUnit(pid, type, (f[0] + 0.5) * TILE, (f[1] + 0.5) * TILE) : null;
  }

  // The starting forces chosen in the menu: men and women in rings around the Town Center,
  // soldiers in a block between it and the middle of the map.
  addStartForces(p, tc, toCenter) {
    const { men, women, army } = p.start;
    // A big start comes with houses enough for everyone (and room for 5 more), so the
    // Town Center can still train villagers.
    const people = men + women + Object.values(army).reduce((a, n) => a + n, 0) + 2; // + the leader and their horse
    let houses = Math.ceil((people + 5 - (tc.def.pop || 0)) / BUILDINGS.house.pop);
    for (let r = 4; r < 14 && houses > 0; r++) {
      for (let dy = -r; dy <= r && houses > 0; dy += 3) for (let dx = -r; dx <= r && houses > 0; dx += 3) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        // Keep the way between the Town Center and the middle of the map open for the soldiers.
        if (Math.cos(Math.atan2(dy, dx) - toCenter) > 0.6) continue;
        const hx = tc.tx + 1 + dx, hy = tc.ty + 1 + dy;
        if (this.canPlace(-2, 'house', hx, hy)) { this.addBuilding(p.id, 'house', hx, hy, true); houses--; }
      }
    }
    // Men and women side by side: man, woman, man, woman, then whoever is left.
    const folk = [];
    for (let i = 0; i < Math.max(men, women); i++) {
      if (i < men) folk.push(false);
      if (i < women) folk.push(true);
    }
    let ring = 0, inRing = 0;
    for (const female of folk) {
      const per = 8 + ring * 6;
      const a = (inRing / per) * Math.PI * 2 + (p.id ? Math.PI : 0);
      const r = (3 + ring) * TILE;
      const u = this.addUnitNear(p.id, 'peasant', tc.x + Math.cos(a) * r, tc.y + Math.sin(a) * r);
      if (u) u.female = female;
      if (++inRing >= per) { ring++; inRing = 0; }
    }
    const units = {};
    for (const [t, n] of Object.entries(army)) {
      const type = t === '@unique' ? p.empire.unique : t;
      units[type] = (units[type] || 0) + n;
    }
    this.addGroup(p.id, units, tc.x + Math.cos(toCenter) * 6 * TILE, tc.y + Math.sin(toCenter) * 6 * TILE);
  }

  // Who holds each province: the owner of its town's Town Center.
  provinceOwner(site) {
    const tc = this.byId.get(this.siteTC[site]);
    return tc && !tc.dead ? tc.owner : this.neutral;
  }
  provincesOf(pid) { return this.map.sites.filter((s) => this.provinceOwner(s.id) === pid); }
  siteAt(x, y) {
    const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
    if (!this.map.province || tx < 0 || ty < 0 || tx >= this.map.w || ty >= this.map.h) return null;
    const id = this.map.province[ty * this.map.w + tx];
    return id === 255 ? null : this.map.sites[id];
  }
  // Calendar: a game year lasts realm.yearLen seconds and ends with a World Council vote.
  realmDate(t = this.time) {
    const y = this.realm.yearLen, m = Math.floor(((t % y) / y) * 12);
    return { year: REALM_START_YEAR + Math.floor(t / y), month: m, text: `${REALM_MONTHS[m]} ${REALM_START_YEAR + Math.floor(t / y)}` };
  }
  untilCouncil() { return this.realm.yearLen - (this.time % this.realm.yearLen); }
  // Votes if the Council met now: each province votes for its holder, a capital province has 3 votes.
  councilVotes() {
    const byTeam = new Map();
    let total = 0;
    for (const s of this.map.sites) {
      const w = s.capital >= 0 ? REALM_CAPITAL_VOTES : 1;
      total += w;
      const o = this.provinceOwner(s.id);
      if (o === this.neutral || this.players[o].defeated) continue;
      const team = this.players[o].team;
      byTeam.set(team, (byTeam.get(team) || 0) + w);
    }
    const byPlayer = this.players.map((p) => (p.neutral ? 0 : this.map.sites.reduce((n, s) => n + (this.provinceOwner(s.id) === p.id ? (s.capital >= 0 ? REALM_CAPITAL_VOTES : 1) : 0), 0)));
    return { byTeam, byPlayer, total, need: Math.ceil((total * 2) / 3) };
  }
  holdCouncil() {
    const v = this.councilVotes();
    const year = this.realmDate(this.time - 1).year;
    let winTeam = null;
    for (const [team, n] of v.byTeam) if (n >= v.need) winTeam = team;
    this.councils.push({ year, votes: v.byPlayer });
    this.events.push({ type: 'council', year, votes: v.byPlayer, need: v.need, total: v.total, winTeam });
    if (winTeam !== null && !this.over) {
      const winner = this.players.find((p) => p.team === winTeam && !p.defeated);
      this.over = { winner: winner.id, team: winTeam, time: this.time,
        reason: `The World Council of ${year} elects ${this.leaderName(winner.id)} of ${this.playerName(winner.id)} World Leader (${v.byTeam.get(winTeam)} of ${v.total} votes)` };
    }
  }
  realmStep(dt) {
    this.taxT -= dt;
    if (this.taxT <= 0) {
      this.taxT += REALM_TAX_PERIOD;
      for (const p of this.players) {
        if (p.neutral || p.defeated) continue;
        const n = this.provincesOf(p.id).length;
        p.res.gold += n * REALM_TAX;
        p.taxed = n * REALM_TAX;
      }
    }
    if (Math.floor(this.time / this.realm.yearLen) !== Math.floor((this.time - dt) / this.realm.yearLen)) this.holdCouncil();
    if (Math.floor(this.time) !== Math.floor(this.time - dt)) for (const id of this.siteTC) { const b = this.byId.get(id); if (b && !b.dead) this.siegeStep(b, 1); }
  }

  // Soldiers holding a town's square with no defenders in sight take the town.
  siegeStep(b, dt) {
    const count = new Map();
    let defended = false;
    this.forEntitiesNear(b.x, b.y, (SIEGE_RANGE + 2) * TILE, (e) => {
      if (e.entity !== 'unit' || e.dead || e.def.worker || e.def.horse || e.def.siege || dist(e.x, e.y, b.x, b.y) > (SIEGE_RANGE + 2) * TILE) return; // riderless horses neither hold nor defend a town
      if (!this.isEnemy(e.owner, b.owner)) { defended = true; return; }
      if (dist(e.x, e.y, b.x, b.y) <= SIEGE_RANGE * TILE) count.set(e.owner, (count.get(e.owner) || 0) + 1);
    });
    let best = -1, n = 0;
    for (const [pid, k] of count) if (k > n) { n = k; best = pid; }
    if (!defended && n >= SIEGE_MIN) {
      if (!b.siege) this.events.push({ type: 'siege', site: b.site, owner: b.owner, by: best, x: b.x, y: b.y });
      b.siege = (b.siege || 0) + dt / SIEGE_TIME;
      b.lastHit = this.time;
      if (b.siege >= 1) { b.siege = 0; this.capture(b, { owner: best }); }
    } else if (b.siege) b.siege = Math.max(0, b.siege - dt / SIEGE_TIME);
  }

  // A town's Town Center is never destroyed: whoever brings it down takes the town and its province.
  capture(b, attacker) {
    const prev = b.owner;
    const to = attacker && attacker.owner !== undefined && attacker.owner !== prev ? attacker.owner : this.neutral;
    for (const q of b.queue) if (q.progress === 0) refund(this.players[prev].res, this.queueCost(prev, q));
    b.queue = [];
    this.ejectRecruits(b);
    b.research = null;
    b.rally = null;
    b.owner = to;
    b.hp = Math.round(b.maxHp * 0.3);
    b.complete = true;
    b.progress = 1;
    b.siege = 0;
    this.ejectGuest(b);
    if (to !== this.neutral) this.players[to].stats.built++;
    if (this.siteKnown && (this.viewerAlly(prev) || this.viewerAlly(to))) this.siteKnown[b.site] = to;
    this.events.push({ type: 'captured', site: b.site, owner: to, prev, x: b.x, y: b.y });
  }

  // Remove trees, rocks and water around a tile so armies have room to deploy.
  clearArea(cx, cy, r) {
    for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
      if (x < 1 || y < 1 || x >= this.map.w - 1 || y >= this.map.h - 1 || Math.hypot(x - cx, y - cy) > r) continue;
      const i = y * this.map.w + x;
      const n = this.map.nodeAt[i];
      if (n) { this.map.nodeAt[i] = null; n.dead = true; }
      this.map.terrain[i] = T_GRASS;
      this.map.block[i] = B_FREE;
    }
    this.map.nodes = this.map.nodes.filter((n) => !n.dead);
    indexNodes(this.map);
  }

  // Surviving troops per player once a battle is over.
  survivors() {
    return this.players.map((p) => {
      const units = {};
      let leader = false;
      for (const u of this.entities) {
        if (u.owner !== p.id || u.dead || u.entity !== 'unit') continue;
        if (u.def.horse) continue; // riderless horses stay behind
        if (u.type === 'leader') leader = true;
        else units[u.type] = (units[u.type] || 0) + 1;
      }
      return { units, leader };
    });
  }

  // Hand a player over to the computer (a battle player who left) or back to a human.
  setAi(pid, on) {
    this.players[pid].ai = !!on;
    this.ais[pid] = on ? new AIController(this, pid) : null;
  }

  isEnemy(a, b) { return a !== b && this.players[a].team !== this.players[b].team; }
  isAlly(a, b) { return a === b || this.players[a].team === this.players[b].team; }

  // ---------- stats with empire modifiers ----------
  // Stats of a unit type, optionally riding a horse (by default the horse it is trained on).
  unitDef(pid, type, mount = null) {
    const key = pid + ':' + type + ':' + (mount || '');
    let d = this.defCache.get(key);
    if (!d) {
      const mods = this.players[pid].empire.mods;
      d = { ...UNITS[type], type, mount };
      // A sergeant gets the same empire bonuses and weaknesses as his soldiers.
      const mod = (m) => (m || {})[type] || (m || {})[UNITS[type].sergeant] || 0;
      d.speed *= mod(mods.unitSpeed) || 1;
      if (d.worker) d.speed *= this.techEffect(pid, 'speed');
      // Blacksmith research: soldiers and horses by class, plus an empire's own research by unit type.
      const own = this.unitTech(pid, type);
      d.atk += own.atk; d.armor += own.armor; d.range += own.range; d.speed *= own.speed; d.sight += own.sight;
      if (mount) {
        // The rider adds the horse's hp and armour and moves at the horse's pace.
        const h = UNITS[mount], ht = this.unitTech(pid, mount);
        d.hp += h.hp;
        d.armor += h.armor + ht.armor;
        d.speed = h.speed * ht.speed * 0.93;
        d.sight += 1;
        d.tags = [...d.tags.filter((t) => t !== 'infantry'), 'cavalry'];
      }
      d.speed *= UNIT_SPEED;
      d.hp = Math.round(d.hp * (mod(mods.unitHp) || 1));
      d.range += mod(mods.unitRange);
      const cm = mod(mods.unitCost) || 1;
      d.cost = Object.fromEntries(Object.entries(d.cost).map(([k, v]) => [k, Math.round(v * cm)]));
      if (type === 'leader') d.name = this.leaderName(pid);
      this.defCache.set(key, d);
    }
    return d;
  }
  // The name of a player's leader (older saves have none stored: the empire's own leader).
  leaderName(pid) { const p = this.players[pid]; return p.leader || p.empire.leader; }
  // A player's clan or country name: picked in the menu, else the empire's own.
  realmName(pid) { const p = this.players[pid]; return p.title || p.empire.name; }
  // How a player is named to others: the clan name, or the multiplayer name, or the empire.
  playerName(pid) { const p = this.players[pid]; return p.title || p.name || p.empire.name; }
  buildingCost(pid, type) {
    const mods = (this.players[pid].empire.mods.buildCost || {})[type] || {};
    const cost = {};
    for (const k in BUILDINGS[type].cost) cost[k] = Math.round(BUILDINGS[type].cost[k] * (mods[k] || 1));
    return cost;
  }
  // What repairing `hp` health of building b costs its owner (fractions allowed).
  repairCost(b, hp) {
    const full = this.buildingCost(b.owner, b.type), cost = {};
    for (const k in full) cost[k] = (full[k] * REPAIR_COST * hp) / b.maxHp;
    return cost;
  }
  buildTime(pid, type) {
    return BUILDINGS[type].time * ((this.players[pid].empire.mods.buildTime || {})[type] || 1);
  }
  gatherRate(pid, kind) {
    const p = this.players[pid];
    let r = GATHER_RATE[kind] * ((p.empire.mods.gather || {})[kind] || 1) * (p.ai ? this.difficulty.gather : 1);
    for (const t in p.techs) r *= ((TECHS[t].effect.gather || {})[kind] || 1);
    return r;
  }
  carryCap(pid) { return CARRY_CAP + this.techEffect(pid, 'carry'); }
  // Food a newly planted (or replanted) farm holds: the best farm tech, or FARM_FOOD.
  farmFood(pid) {
    let v = FARM_FOOD;
    for (const t in this.players[pid].techs) v = Math.max(v, TECHS[t].effect.farmFood || 0);
    return v;
  }
  // Combined effect of a player's finished techs: speed multiplies, carry adds.
  techEffect(pid, key) {
    let v = key === 'carry' ? 0 : 1;
    for (const t in this.players[pid].techs) {
      const e = TECHS[t].effect[key];
      if (e) v = key === 'carry' ? v + e : v * e;
    }
    return v;
  }
  // Which Blacksmith class a unit type belongs to: 'melee', 'ranged', 'horse' or null (villagers, siege).
  unitClass(type) {
    const d = UNITS[type];
    if (!d || d.worker || d.siege || d.heal) return null;
    if (d.horse) return 'horse';
    return d.projectile ? 'ranged' : 'melee';
  }
  // What a player's Blacksmith research adds to a unit type: atk, armor and range add, speed multiplies.
  unitTech(pid, type) {
    const out = { atk: 0, armor: 0, range: 0, speed: 1, sight: 0 };
    const keys = [type, UNITS[type] && UNITS[type].sergeant, this.unitClass(type), 'all'].filter(Boolean);
    for (const t in this.players[pid].techs) {
      const u = TECHS[t].effect.unit;
      if (!u) continue;
      for (const k of keys) {
        const e = u[k];
        if (!e) continue;
        out.atk += e.atk || 0; out.armor += e.armor || 0; out.range += e.range || 0; out.speed *= e.speed || 1; out.sight += e.sight || 0;
      }
    }
    return out;
  }
  // What a player's University research adds to buildings: hp multiplies, armor/atk/range add,
  // buildSpeed multiplies.
  buildingTech(pid) {
    const out = { hp: 1, armor: 0, atk: 0, range: 0, buildSpeed: 1 };
    const p = this.players[pid];
    if (!p) return out;
    for (const t in p.techs) {
      const e = TECHS[t].effect;
      if (e.building) { out.hp *= e.building.hp || 1; out.armor += e.building.armor || 0; }
      if (e.defense) { out.atk += e.defense.atk || 0; out.range += e.defense.range || 0; }
      if (e.buildSpeed) out.buildSpeed *= e.buildSpeed;
    }
    return out;
  }
  buildingMaxHp(pid, type) { return Math.round(BUILDINGS[type].hp * this.buildingTech(pid).hp); }
  buildingArmor(b) { return (b.def.armor || 0) + this.buildingTech(b.owner).armor; }
  // A shooting building's attack with the owner's University research.
  buildingAttack(b) {
    const a = b.def.attack, bt = this.buildingTech(b.owner);
    return bt.atk || bt.range ? { ...a, atk: a.atk + bt.atk, range: a.range + bt.range } : a;
  }
  // Give a player's buildings their (new) health limit, keeping each one's share of health.
  refreshBuildingHp(pid) {
    for (const b of this.entities) {
      if (b.entity !== 'building' || b.owner !== pid || b.dead) continue;
      const max = this.buildingMaxHp(pid, b.type);
      if (max === b.maxHp) continue;
      b.hp = Math.max(1, (b.hp * max) / b.maxHp);
      b.maxHp = max;
    }
  }
  // A tech's cost for this player's empire (some empires pay less or more for some research).
  techCost(pid, tech) {
    const m = (this.players[pid].empire.mods.techCost || {})[tech] || 1;
    return Object.fromEntries(Object.entries(TECHS[tech].cost).map(([k, v]) => [k, Math.round(v * m)]));
  }
  // Whether this player's empire can ever research a tech (own techs, and ones an empire lacks).
  techAllowed(pid, tech) {
    const p = this.players[pid], def = TECHS[tech];
    return (!def.empire || p.empireKey === def.empire) && !(p.empire.mods.noTech || []).includes(tech);
  }
  // Techs a building can research right now (not done, not under way, prerequisites met).
  researchable(b) {
    const p = this.players[b.owner];
    return Object.keys(TECHS).filter((t) => TECHS[t].at === b.type && !p.techs[t] && this.techAllowed(b.owner, t) && (!TECHS[t].requires || p.techs[TECHS[t].requires]) &&
      (!TECHS[t].afterResearches || this.researchDone(b.owner, b.type) >= TECHS[t].afterResearches) &&
      !this.entities.some((e) => e.entity === 'building' && e.owner === b.owner && !e.dead && e.research && e.research.tech === t));
  }
  trainable(b) {
    if (!b.def.trains) return [];
    const unique = this.players[b.owner].empire.unique;
    return b.def.trains.map((t) => (t === '@unique' ? unique : t === '@uniquesgt' ? SERGEANTS[unique] : t)).filter((t) => UNITS[t]);
  }
  // Why a player can't train this unit yet ('' when they can): some units need research first.
  unitLockReason(pid, type) {
    const tech = UNITS[type] && UNITS[type].requiresTech;
    if (!tech || this.players[pid].techs[tech]) return '';
    // Name the research that comes first too, while it is still missing.
    const before = TECHS[tech].requires;
    const first = before && !this.players[pid].techs[before] ? `${TECHS[before].name} and then ` : '';
    return `Requires ${first}${TECHS[tech].name} research at the ${BUILDINGS[TECHS[tech].at].name}`;
  }
  unitUnlocked(pid, type) { return !this.unitLockReason(pid, type); }
  // Why a player can't train another sergeant of this type yet ('' when they can, or when type is
  // no sergeant): it takes SERGEANT_PER living soldiers of his kind for each one, queued ones too.
  sergeantLimitReason(pid, type) {
    const kind = UNITS[type] && UNITS[type].sergeant;
    if (!kind) return '';
    let men = 0, sergeants = 0;
    for (const e of this.entities) {
      if (e.owner !== pid || e.dead) continue;
      if (e.entity === 'unit') { if (e.type === kind) men++; else if (e.type === type) sergeants++; }
      else if (e.entity === 'building') sergeants += e.queue.filter((q) => q.type === type).length;
    }
    const need = SERGEANT_PER * (sergeants + 1);
    return men >= need ? '' : `Needs ${need} ${UNITS[kind].name} soldiers for ${sergeants ? `${sergeants + 1} sergeants` : 'a sergeant'}`;
  }
  // A man costs more than a woman: he can enlist at the Barracks.
  manCost(pid) {
    const cm = (this.players[pid].empire.mods.unitCost || {}).peasant || 1;
    return Object.fromEntries(Object.entries(MAN_COST).map(([k, v]) => [k, Math.round(v * cm)]));
  }
  // What one queued unit cost its owner (refunds use this too).
  queueCost(pid, q) {
    return UNITS[q.type].worker && q.female === false ? this.manCost(pid) : this.unitDef(pid, q.type).cost;
  }
  hasBuilding(pid, type) {
    return this.entities.some((e) => e.entity === 'building' && e.owner === pid && e.type === type && e.complete && !e.dead);
  }
  buildingUnlocked(pid, type) { return !this.lockReason(pid, type); }
  // Why a player can't build this yet ('' when they can): a building first, then a research.
  lockReason(pid, type) {
    const def = BUILDINGS[type];
    const tech = def.requiresTech && !this.players[pid].techs[def.requiresTech] && TECHS[def.requiresTech];
    // A research that itself waits for other researches says how many are done.
    const n = tech && tech.afterResearches;
    const done = n ? this.researchDone(pid, tech.at) : 0;
    const wait = n && done < n ? ` (opens after ${n} researches there, ${done} of ${n} done)` : '';
    if (def.requires && !this.hasBuilding(pid, def.requires)) return `Requires ${BUILDINGS[def.requires].name}` +
      (tech ? ` and ${tech.name} research ${tech.at === def.requires ? 'there' : `at the ${BUILDINGS[tech.at].name}`}${wait}` : '');
    if (tech) return `Requires ${tech.name} research at the ${BUILDINGS[tech.at].name}${wait}`;
    return '';
  }
  // How many researches a player has finished at one kind of building.
  researchDone(pid, at) {
    const techs = this.players[pid].techs;
    return Object.keys(techs).filter((t) => techs[t] && TECHS[t].at === at).length;
  }

  // ---------- entity creation ----------
  addUnit(pid, type, x, y, id = this.nextId++, mount = null) {
    const def = this.unitDef(pid, type, mount);
    const u = {
      id, entity: 'unit', type, def, mount, owner: pid, x, y, hp: def.hp, maxHp: def.hp,
      radius: def.siege ? 16 : def.tags.includes('cavalry') || def.horse ? 10 : 7, order: null, path: [], finalPoint: null,
      carry: { res: null, amount: 0 }, cooldown: 0, scanT: Math.random() * 0.5, repathT: 0,
      facing: 1, moving: false, anim: Math.random() * 10, lastHit: -99, attackAnim: 0, stance: DEFAULT_STANCE,
    };
    // The workforce is men and women in turn.
    if (def.worker) { const p = this.players[pid]; u.female = (p.workers = (p.workers || 0) + 1) % 2 === 0; }
    if (def.siege) { u.crew = []; u.manned = false; u.horse = 0; u.pulled = false; u.mode = 'move'; u.switching = null; u.heading = 0; }
    if (def.sergeant) u.squad = [];
    u.sgt = 0; // the sergeant whose squad this soldier is in
    if (this.hasSkill(u)) { u.skill = 1; u.fought = this.time; } // fresh from training: 100%
    this.entities.push(u);
    this.byId.set(u.id, u);
    return u;
  }

  addBuilding(pid, type, tx, ty, complete = false, id = this.nextId++) {
    const def = BUILDINGS[type];
    const b = {
      id, entity: 'building', type, def, owner: pid, tx, ty, size: def.size,
      x: (tx + def.size / 2) * TILE, y: (ty + def.size / 2) * TILE,
      x0: tx * TILE, y0: ty * TILE, x1: (tx + def.size) * TILE, y1: (ty + def.size) * TILE,
      maxHp: this.buildingMaxHp(pid, type), hp: 0, complete, progress: complete ? 1 : 0,
      queue: [], research: null, rally: null, cooldown: 0, worker: null, lastHit: -99, blocked: false, guest: 0, recruits: [], staff: [], drill: [],
    };
    b.hp = complete ? b.maxHp : Math.max(1, b.maxHp * 0.1);
    for (let y = ty; y < ty + def.size; y++) for (let x = tx; x < tx + def.size; x++) {
      const i = y * this.map.w + x;
      this.occupied[i] = b.id;
      if (!def.walkable) this.map.block[i] = B_BUILDING;
    }
    // Each farm has its own Auto-replant switch. AI players always replant.
    if (def.farm) { b.food = this.farmFood(pid); b.replant = !!(this.players[pid] && this.players[pid].ai); }
    this.entities.push(b);
    this.byId.set(b.id, b);
    if (!def.walkable) this.ejectUnits(b);
    return b;
  }

  // Push units standing on a new foundation to the nearest free tile.
  ejectUnits(b) {
    for (const u of this.entities) {
      if (u.entity !== 'unit') continue;
      if (u.x < b.x0 || u.x >= b.x1 || u.y < b.y0 || u.y >= b.y1) continue;
      const t = this.freeTileNear(b, u.x, u.y);
      if (t) { u.x = (t[0] + 0.5) * TILE; u.y = (t[1] + 0.5) * TILE; u.path = []; }
    }
  }

  // Nearest passable tile on the rings around a building, preferring proximity to (px, py).
  freeTileNear(b, px, py) {
    let best = null, bestD = Infinity;
    for (let ring = 0; ring < 6 && !best; ring++) {
      const x0 = b.tx - 1 - ring, y0 = b.ty - 1 - ring, x1 = b.tx + b.size + ring, y1 = b.ty + b.size + ring;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        if (x !== x0 && x !== x1 && y !== y0 && y !== y1) continue;
        if (!Pathfinder.passable(this.map, x, y)) continue;
        const d = dist((x + 0.5) * TILE, (y + 0.5) * TILE, px, py);
        if (d < bestD) { bestD = d; best = [x, y]; }
      }
    }
    return best;
  }

  canPlace(pid, type, tx, ty) {
    const size = BUILDINGS[type].size;
    if (tx < 1 || ty < 1 || tx + size > this.map.w - 1 || ty + size > this.map.h - 1) return false;
    for (let y = ty; y < ty + size; y++) for (let x = tx; x < tx + size; x++) {
      const i = y * this.map.w + x;
      if (this.map.block[i] !== B_FREE || this.occupied[i]) return false;
      if (pid === this.viewer && !this.explored[i]) return false;
    }
    // Keep away from enemy units on the footprint.
    for (const u of this.entities) {
      if (u.entity === 'unit' && u.owner !== pid && u.x >= tx * TILE && u.x < (tx + size) * TILE &&
          u.y >= ty * TILE && u.y < (ty + size) * TILE) return false;
    }
    return true;
  }

  // ---------- player commands (used by the UI and by the AI) ----------
  cmdPlace(pid, type, tx, ty, builders) {
    const p = this.players[pid];
    const cost = this.buildingCost(pid, type);
    if (!this.buildingUnlocked(pid, type)) return { error: this.lockReason(pid, type) };
    if (!canAfford(p.res, cost)) return { error: 'Not enough resources' };
    if (!this.canPlace(pid, type, tx, ty)) return { error: 'Cannot build there' };
    if (builders.length && builders.every((u) => u.mount)) return { error: 'Dismount to build' };
    pay(p.res, cost);
    const b = this.addBuilding(pid, type, tx, ty, false);
    this.cmdBuild(builders, b);
    return { building: b };
  }

  // Riders must dismount to build.
  cmdBuild(units, b) {
    for (const u of units) if (u.def.worker && !u.mount) this.setOrder(u, { type: 'build', target: b });
  }

  // Mounted villagers hunt from the saddle; for anything else they get off the horse first.
  cmdGather(units, target) {
    for (const u of units) {
      if (!u.def.worker) continue;
      if (u.mount && !this.huntable(target)) this.cmdDismount([u]);
      this.setOrder(u, { type: 'gather', target });
    }
  }
  huntable(t) { return !!t && t.entity === 'node' && !!ANIMALS[t.kind]; }
  // An animal not yet killed: its meat can only be taken once it is.
  alive(t) { return !!t && t.entity === 'node' && t.hp > 0; }
  // A live animal that strikes back: hunters only go for it when told to.
  dangerous(n) { return n.hp > 0 && !!ANIMALS[n.kind] && !!ANIMALS[n.kind].atk; }

  // Mounted villagers wait at a resource and carry the gatherers' loads to a drop-off.
  cmdHaul(units, target) {
    if (!target || (target.entity !== 'node' && !(target.entity === 'building' && target.def.farm))) return;
    for (const u of units) if (u.def.worker && u.mount) this.setOrder(u, { type: 'haul', target });
  }

  canMount(u) { return u.entity === 'unit' && !u.dead && !u.mount && !u.def.horse && !u.def.siege && u.type !== 'leader'; }

  // ---------- siege engines, their crews and horses ----------
  // Any two people on foot (soldiers, villagers, even the leader) crew a catapult: without them it
  // cannot shoot or switch modes.
  // A riderless heavy horse pulls it: without one it cannot move. Riders must dismount first.
  canCrew(u) { return u.entity === 'unit' && !u.dead && !u.mount && !u.def.horse && !u.def.siege; }
  isCrewOf(u, cat) { return !!u && !u.dead && u.order && u.order.type === 'crew' && u.order.target === cat; }
  canHitch(h) { return !!h && h.entity === 'unit' && !h.dead && h.type === SIEGE_HORSE; }
  isHitchedTo(h, cat) { return !!h && !h.dead && h.order && h.order.type === 'hitch' && h.order.target === cat; }

  // Send the nearest free people to the empty seats of a siege engine.
  cmdCrew(units, cat) {
    if (!cat || cat.dead || !cat.def.siege) return [];
    this.pruneCrew(cat);
    const free = cat.def.crew - cat.crew.length;
    const picked = units.filter((u) => this.canCrew(u) && u.owner === cat.owner && !cat.crew.includes(u.id))
      // The leader only takes a seat that nobody else in the group can.
      .sort((a, b) => (a.type === 'leader') - (b.type === 'leader') || dist(a.x, a.y, cat.x, cat.y) - dist(b.x, b.y, cat.x, cat.y))
      .slice(0, Math.max(0, free));
    for (const u of picked) {
      this.setOrder(u, { type: 'crew', target: cat });
      cat.crew.push(u.id);
    }
    return picked;
  }
  // Put the nearest heavy horse in front of a siege engine that has none.
  cmdHitch(units, cat) {
    if (!cat || cat.dead || !cat.def.siege) return null;
    this.pruneCrew(cat);
    if (cat.horse) return null;
    const h = units.filter((u) => this.canHitch(u) && u.owner === cat.owner)
      .sort((a, b) => dist(a.x, a.y, cat.x, cat.y) - dist(b.x, b.y, cat.x, cat.y))[0];
    if (!h) return null;
    this.setOrder(h, { type: 'hitch', target: cat });
    cat.horse = h.id;
    return h;
  }
  pruneCrew(cat) {
    cat.crew = cat.crew.filter((id) => this.isCrewOf(this.byId.get(id), cat));
    if (cat.horse && !this.isHitchedTo(this.byId.get(cat.horse), cat)) cat.horse = 0;
  }
  leaveCrew(u) {
    const cat = u.order && u.order.target;
    if (!cat || !cat.crew) return;
    if (u.order.type === 'hitch') { if (cat.horse === u.id) cat.horse = 0; } else cat.crew = cat.crew.filter((id) => id !== u.id);
  }
  // Ordering a siege engine together with its own crew moves the engine; the crew follows it.
  withoutCrew(units) {
    return units.filter((u) => !(u.order && (u.order.type === 'crew' || u.order.type === 'hitch') && units.includes(u.order.target)));
  }

  // The engine a unit belongs to (itself, or the one it crews or pulls), or null.
  engineOf(u) {
    if (!u || u.entity !== 'unit' || u.dead) return null;
    if (u.def.siege) return u;
    // A client of a server game knows the ids but not the orders.
    return this.entities.find((c) => c.entity === 'unit' && c.def.siege && !c.dead && c.owner === u.owner &&
      (c.horse === u.id || c.crew.includes(u.id))) || null;
  }
  // The engine with its horse and crew: they are picked and ordered as one.
  teamOf(cat) { return [cat, ...[cat.horse, ...cat.crew].map((id) => this.byId.get(id)).filter((u) => u && !u.dead)]; }

  // Where crew member i stands: behind the engine, one on each side, going by the way it
  // points (cat.heading). The horse (i < 0) walks in front, and steps aside, out of the line
  // of fire, once the engine is set up to shoot (or is setting up). If trees or a wall are in
  // the way, somewhere else beside it instead.
  crewSeat(cat, i) {
    const side = i === 0 ? -1 : 1, fx = Math.cos(cat.heading), fy = Math.sin(cat.heading);
    const aim = i < 0 && (cat.switching ? cat.switching.to : cat.mode) === 'attack';
    // [along the engine, to its side] in pixels.
    const spots = aim ? [[26, 48], [26, -48], [0, 52], [0, -52], [-36, 48], [-36, -48]]
      : i < 0 ? [[46, 0], [38, 22], [38, -22], [0, 32], [0, -32]]
      : [[-18, side * 25], [0, side * 28], [18, side * 25], [-18, -side * 25], [0, -side * 28]];
    for (const [along, across] of spots) {
      const x = cat.x + fx * along - fy * across, y = cat.y + fy * along + fx * across;
      if (Pathfinder.passable(this.map, Math.floor(x / TILE), Math.floor(y / TILE))) return { x, y };
    }
    return { x: cat.x, y: cat.y };
  }

  // Swing an engine round towards an angle, a little at a time.
  turnEngine(cat, a, dt) {
    const d = Math.atan2(Math.sin(a - cat.heading), Math.cos(a - cat.heading));
    const step = SIEGE_TURN * dt;
    cat.heading += Math.abs(d) <= step ? d : Math.sign(d) * step;
  }

  // Fill the empty places of an engine with the nearest free people and heavy horse: idle soldiers
  // first, then other soldiers, then villagers. The leader is never called.
  cmdCallCrew(cat) {
    if (!cat || cat.dead || !cat.def.siege) return { error: 'Select a catapult' };
    this.pruneCrew(cat);
    const need = cat.def.crew - cat.crew.length;
    if (need <= 0 && cat.horse) return { error: 'Its crew and horse are already there' };
    const free = (u) => u.entity === 'unit' && !u.dead && !u.inside && u.owner === cat.owner &&
      !(u.order && ['crew', 'hitch', 'mount', 'drill', 'discharge', 'enlist', 'staff', 'shelter'].includes(u.order.type));
    const horses = this.entities.filter((u) => free(u) && this.canHitch(u));
    const people = this.entities.filter((u) => free(u) && this.canCrew(u) && u.type !== 'leader');
    const rank = (u) => (u.def.worker || u.def.heal ? 2 : 0) + (u.order || u.def.sergeant ? 1 : 0);
    const crew = [];
    for (let r = 0; r < 4 && crew.length < need; r++) crew.push(...this.cmdCrew(people.filter((u) => rank(u) === r), cat));
    const horse = cat.horse ? null : this.cmdHitch(horses, cat);
    const lack = [];
    if (crew.length < need) lack.push(`${need - crew.length} more ${need - crew.length > 1 ? 'people' : 'person'} on foot`);
    if (!cat.horse) lack.push('a free heavy horse from the Stable');
    if (lack.length) return { error: `The catapult still needs ${lack.join(' and ')}` };
    return { ok: true, sent: crew.length + (horse ? 1 : 0) };
  }

  // A crew member or the horse keeps its place at the engine (order 'crew' or 'hitch').
  doCrew(u, o, dt) {
    const cat = o.target, horse = o.type === 'hitch';
    if (!cat || cat.dead || cat.owner !== u.owner || (horse ? cat.horse !== u.id : !cat.crew.includes(u.id))) { this.setOrder(u, null); return; }
    const seat = this.crewSeat(cat, horse ? -1 : cat.crew.indexOf(u.id));
    const d = dist(u.x, u.y, seat.x, seat.y);
    // Once at the engine they keep step with it: straight to their place, quick enough to
    // swing round with it.
    if (dist(u.x, u.y, cat.x, cat.y) <= CREW_REACH) {
      u.path = [];
      if (d > 0.5) {
        const step = Math.min(d, Math.max(u.def.speed, 70) * dt);
        u.x += ((seat.x - u.x) / d) * step;
        u.y += ((seat.y - u.y) / d) * step;
        u.moving = d > 2 || cat.moving;
      }
      u.working = !u.moving && (cat.moving || cat.attackAnim > 0 || !!cat.switching);
      u.facing = cat.facing;
      // They look the way the engine points.
      u.heading = cat.heading;
      return;
    }
    u.repathT -= dt;
    if (!u.path.length || u.repathT <= 0) {
      u.repathT = 1;
      this.pathToEntity(u, cat);
      if (!u.path.length) { if (++u.stuck > 10) this.setOrder(u, null); return; }
    }
    if (this.follow(u, dt)) u.repathT = 0;
  }

  // An engine shoots (and switches modes) only while its full crew stands next to it, and
  // moves only while its horse is there too.
  updateCrew(cat) {
    this.pruneCrew(cat);
    let near = 0;
    for (const id of cat.crew) { const c = this.byId.get(id); if (dist(c.x, c.y, cat.x, cat.y) <= CREW_REACH) near++; }
    cat.manned = near >= cat.def.crew;
    const h = cat.horse && this.byId.get(cat.horse);
    cat.pulled = !!h && dist(h.x, h.y, cat.x, cat.y) <= CREW_REACH;
  }

  // Start packing up (mode 'move') or setting up (mode 'attack'). Turning back halfway keeps
  // the work done so far.
  siegeMode(cat, mode) {
    if (!cat || cat.dead || !cat.def.siege) return;
    if (cat.switching) {
      if (cat.switching.to !== mode) cat.switching = { to: mode, t: SIEGE_PACK_TIME - cat.switching.t };
      return;
    }
    if (cat.mode !== mode) cat.switching = { to: mode, t: SIEGE_PACK_TIME };
  }
  // Attack ground: the engines bombard the chosen spot until told otherwise. Picking the
  // crew or horse counts as picking their catapult.
  cmdBombard(units, x, y) {
    const cats = [...new Set(units.map((u) => this.engineOf(u)).filter(Boolean))];
    x = clamp(x, 0, this.map.w * TILE - 1); y = clamp(y, 0, this.map.h * TILE - 1);
    const can = cats.filter((c) => dist(c.x, c.y, x, y) >= (c.def.minRange || 0) * TILE);
    for (const c of can) this.setOrder(c, { type: 'bombard', x, y });
    if (cats.length && !can.length) return { error: 'Too close: a catapult cannot hit right next to itself' };
    return { ok: true };
  }
  doBombard(u, o, dt) {
    const d = dist(u.x, u.y, o.x, o.y);
    if (d < (u.def.minRange || 0) * TILE) { u.order = null; return; }
    if (d <= u.def.range * TILE) {
      u.path = [];
      u.facing = o.x < u.x ? -1 : 1;
      this.turnEngine(u, Math.atan2(o.y - u.y, o.x - u.x), dt);
      if (u.mode !== 'attack') { this.siegeMode(u, 'attack'); return; }
      if (u.cooldown <= 0) {
        u.cooldown = u.def.cooldown;
        u.attackAnim = 0.6;
        this.fireStone(u, o);
      }
      return;
    }
    // Too far: roll closer (it packs up first if it is set up).
    if (!u.path.length) {
      const tx = Math.floor(o.x / TILE), ty = Math.floor(o.y / TILE);
      this.pathTo(u, { x0: tx, y0: ty, x1: tx, y1: ty }, Math.max(1, Math.floor(u.def.range) - 2));
      if (!u.path.length && ++u.stuck > 6) { u.order = null; return; }
    }
    this.follow(u, dt);
  }
  // Mode buttons: set up where it stands, or pack up and wait for orders.
  cmdSiegeMode(units, mode) {
    for (const u of units) {
      if (!u.def || !u.def.siege || u.dead) continue;
      // Battle mode stops it where it is (a catapult bombarding a spot carries on);
      // Move mode also ends a bombardment.
      const ground = u.order && u.order.type === 'bombard';
      if (u.order && (mode === 'attack' ? !ground : ground)) this.setOrder(u, null);
      this.siegeMode(u, mode);
    }
  }
  // Can this siege engine roll right now? If not, it starts packing up when it was told to go.
  siegeRolls(u) {
    if (u.mode === 'move' && !u.switching) return u.pulled;
    if (u.order && !u.order.auto) this.siegeMode(u, 'move');
    return false;
  }

  // ---------- shelter ----------
  // A leader can take shelter in their own Town Center or Castle: out of reach and healing fast,
  // while the building shoots more arrows. If the building falls or is taken, the leader is thrown out.
  canShelter(u, b) {
    return !!u && !!b && u.entity === 'unit' && !u.dead && u.type === 'leader' && !u.inside &&
      b.entity === 'building' && !b.dead && b.owner === u.owner && b.complete && !!b.def.shelter && !b.guest;
  }

  cmdShelter(units, b) {
    for (const u of units) if (this.canShelter(u, b)) this.setOrder(u, { type: 'shelter', target: b });
  }

  // Send the leader sheltering in a building back out.
  cmdLeave(b) { if (b && b.guest) this.ejectGuest(b, false); }

  // Nearest of the player's buildings a leader could shelter in.
  nearestShelter(u) {
    let best = null, bestD = Infinity;
    for (const b of this.entities) {
      if (b.entity !== 'building' || b.owner !== u.owner || !b.complete || b.dead || !b.def.shelter || b.guest) continue;
      const d = dist(b.x, b.y, u.x, u.y);
      if (d < bestD) { bestD = d; best = b; }
    }
    return best;
  }

  doShelter(u, o, dt) {
    const b = o.target;
    if (!this.canShelter(u, b)) { u.order = null; return; }
    if (!this.walkInto(u, b, dt)) return;
    u.inside = b.id;
    b.guest = u.id;
    u.x = b.x; u.y = b.y;
    u.path = [];
    u.order = null;
    this.releaseFarm(u);
    this.events.push({ type: 'sheltered', id: u.id, building: b.id, owner: u.owner });
  }

  // Walk up to building b; true once at its door. Gives up (order cleared) when there is no way.
  walkInto(u, b, dt) {
    if (this.edgeDist(u, b) <= INTERACT) return true;
    u.repathT -= dt;
    // Close by: straight at the door, unless something is in the way (then take the path).
    if (this.edgeDist(u, b) < 1.5 * TILE && this.stepToward(u, b.x, b.y, dt)) return false;
    if (!u.path.length && u.repathT <= 0) {
      u.repathT = 0.8;
      this.pathToEntity(u, b);
      if (!u.path.length && ++u.stuck > 6) { u.order = null; return false; }
    }
    this.follow(u, dt);
    return false;
  }

  // ---------- workers in a Stable or Siege Workshop, villagers upgrading a House ----------
  // These buildings (BUILDINGS.x.staff) only produce while that many villagers, men or women,
  // work inside. The workers stay villagers: they count as population and can be sent out again.
  // A House or Big House (BUILDINGS.x.upgrade) takes villagers the same way, but once all its
  // seats are full it grows into the next building and the villagers inside are used up.
  seats(b) { return b.def.staff || (b.def.upgrade ? b.def.upgrade.workers : 0); }
  canStaff(u, b) {
    return !!u && !!b && u.entity === 'unit' && !u.dead && !!u.def.worker && !u.mount && !u.inside &&
      b.entity === 'building' && !b.dead && b.owner === u.owner && b.complete && this.seats(b) > 0;
  }
  // Seats still free in b, less the villagers on their way.
  staffWanted(b) {
    const seats = this.seats(b);
    if (!seats) return 0;
    this.pruneStaff(b);
    const coming = this.entities.filter((u) => u.entity === 'unit' && !u.dead && u.order && u.order.type === 'staff' && u.order.target === b).length;
    return seats - b.staff.length - coming;
  }
  pruneStaff(b) { b.staff = b.staff.filter((id) => { const u = this.byId.get(id); return u && !u.dead && u.inside === b.id; }); }

  // Send the nearest of these villagers to the free seats of b.
  cmdStaff(units, b) {
    const n = this.staffWanted(b);
    if (n <= 0) return [];
    const picked = units.filter((u) => this.canStaff(u, b) && !(u.order && u.order.type === 'staff'))
      .sort((x, y) => dist(x.x, x.y, b.x, b.y) - dist(y.x, y.y, b.x, b.y)).slice(0, n);
    for (const u of picked) this.setOrder(u, { type: 'staff', target: b });
    return picked;
  }

  // Call workers: the nearest villagers, idle ones first, women before men (men can enlist).
  cmdCallStaff(b) {
    if (!b || !this.seats(b)) return { error: 'This building needs no workers' };
    if (b.def.upgrade && !this.upgradeSpot(b)) return { error: `There is no room for a ${BUILDINGS[b.def.upgrade.to].name} here` };
    if (this.staffWanted(b) <= 0) return { error: b.def.upgrade ? 'Enough villagers are already there or on their way' : 'Enough workers are already there or on their way' };
    const pool = this.entities.filter((u) => this.canStaff(u, b) && !(u.order && ['staff', 'enlist', 'crew'].includes(u.order.type)))
      .sort((x, y) => (x.order ? 1 : 0) - (y.order ? 1 : 0) || (x.female ? 0 : 1) - (y.female ? 0 : 1) || dist(x.x, x.y, b.x, b.y) - dist(y.x, y.y, b.x, b.y));
    if (!pool.length) return { error: 'You have no villagers on foot to send' };
    const sent = this.cmdStaff(pool, b);
    return { ok: true, sent: sent.length };
  }

  doStaff(u, o, dt) {
    const b = o.target;
    if (!this.canStaff(u, b)) { u.order = null; return; }
    if (!this.walkInto(u, b, dt)) return;
    this.pruneStaff(b);
    if (b.staff.length >= this.seats(b)) { this.setOrder(u, null); return; } // somebody else was quicker
    u.inside = b.id;
    b.staff.push(u.id);
    u.x = b.x; u.y = b.y;
    u.path = [];
    u.order = null;
    this.releaseFarm(u);
    this.events.push({ type: 'staffed', id: u.id, building: b.id, owner: u.owner });
  }

  // The workers in b come back out (button, or the building falls or is taken).
  cmdReleaseStaff(b) { if (b && b.staff && b.staff.length) this.ejectStaff(b); }
  ejectStaff(b) {
    const ids = b.staff || [];
    b.staff = [];
    for (const id of ids) {
      const u = this.byId.get(id);
      if (u && !u.dead && u.inside === b.id) { u.inside = 0; this.putOutside(b, u); }
    }
  }

  // Where the upgraded building of b would stand: [tx, ty], or null when there is no room. A
  // bigger building grows around the old one, centred if it can, else shifted to a side.
  upgradeSpot(b) {
    const up = b.def.upgrade && BUILDINGS[b.def.upgrade.to];
    if (!up) return null;
    const grow = up.size - b.size;
    if (grow <= 0) return [b.tx, b.ty];
    const offs = [];
    for (let oy = -grow; oy <= 0; oy++) for (let ox = -grow; ox <= 0; ox++) offs.push([ox, oy]);
    offs.sort((p, q) => Math.abs(p[0] + grow / 2) + Math.abs(p[1] + grow / 2) - Math.abs(q[0] + grow / 2) - Math.abs(q[1] + grow / 2));
    for (const [ox, oy] of offs) {
      const tx = b.tx + ox, ty = b.ty + oy;
      if (tx < 1 || ty < 1 || tx + up.size > this.map.w - 1 || ty + up.size > this.map.h - 1) continue;
      let ok = true;
      for (let y = ty; y < ty + up.size && ok; y++) for (let x = tx; x < tx + up.size && ok; x++) {
        const i = y * this.map.w + x;
        if (this.occupied[i] !== b.id && (this.map.block[i] !== B_FREE || this.occupied[i])) ok = false;
      }
      if (ok) return [tx, ty];
    }
    return null;
  }

  // All the villagers are inside: the House grows (after BUILDINGS.x.upgrade.time seconds).
  updateUpgrade(b, dt) {
    const up = b.def.upgrade;
    this.pruneStaff(b);
    if (b.staff.length < up.workers) { b.blocked = false; return; }
    const spot = this.upgradeSpot(b);
    if (!spot) { b.blocked = 'room'; return; }
    b.blocked = false;
    b.upgrading = (b.upgrading || 0) + dt / up.time;
    if (b.upgrading < 1) return;
    // The villagers inside are used up by the upgrade: not a loss.
    for (const id of b.staff) { const u = this.byId.get(id); if (u) { u.dead = true; u.hp = 0; } }
    b.staff = [];
    b.upgrading = 0;
    this.reshapeBuilding(b, up.to, spot[0], spot[1]);
    this.events.push({ type: 'upgraded', owner: b.owner, btype: b.type, id: b.id, x: b.x, y: b.y });
  }

  // Turn building b into another type in place (also used by multiplayer clients).
  reshapeBuilding(b, type, tx, ty) {
    const def = BUILDINGS[type];
    for (let y = b.ty; y < b.ty + b.size; y++) for (let x = b.tx; x < b.tx + b.size; x++) {
      const i = y * this.map.w + x;
      if (this.occupied[i] === b.id) { this.occupied[i] = 0; if (!b.def.walkable) this.map.block[i] = B_FREE; }
    }
    const frac = b.maxHp ? b.hp / b.maxHp : 1;
    Object.assign(b, {
      type, def, tx, ty, size: def.size,
      x: (tx + def.size / 2) * TILE, y: (ty + def.size / 2) * TILE,
      x0: tx * TILE, y0: ty * TILE, x1: (tx + def.size) * TILE, y1: (ty + def.size) * TILE,
      maxHp: this.buildingMaxHp(b.owner, type), hp: 0,
    });
    b.hp = Math.max(1, b.maxHp * frac);
    for (let y = ty; y < ty + def.size; y++) for (let x = tx; x < tx + def.size; x++) {
      const i = y * this.map.w + x;
      this.occupied[i] = b.id;
      if (!def.walkable) this.map.block[i] = B_BUILDING;
    }
    if (this.pathCache) this.pathCache.clear();
    if (!def.walkable) this.ejectUnits(b);
  }

  // ---------- fighting skill, retraining and discharge ----------
  // Every trained soldier (not the leader) has a fighting skill, 100% when he leaves training,
  // fading when he does not fight for a long time (SKILL in data.js).
  hasSkill(u) { return u.entity === 'unit' && !u.def.heal && !u.def.worker && !u.def.horse && !u.def.siege && u.type !== 'leader'; }
  skillOf(u) { return u.skill === undefined ? 1 : u.skill; }
  skillStep(dt) {
    for (const u of this.entities) {
      if (u.entity !== 'unit' || u.dead || u.skill === undefined || u.inside) continue;
      if (u.fought === undefined) u.fought = this.time;
      if (u.skill > SKILL.min && this.time - u.fought > SKILL.grace) u.skill = Math.max(SKILL.min, u.skill - SKILL.perMinute * dt / 60);
    }
  }
  // A soldier retrains or lays down his arms in his own finished building that trains his kind.
  canRetrainAt(u, b) { return this.hasSkill(u) && this.isOwnYard(u, b); }
  // Who can lay down his arms: soldiers, and priests their calling.
  canDischarge(u) { return this.hasSkill(u) || (u.entity === 'unit' && !!u.def.heal); }
  isOwnYard(u, b) {
    return !!u && !!b && u.entity === 'unit' && !u.dead && !u.inside &&
      b.entity === 'building' && !b.dead && b.owner === u.owner && b.complete && !!b.def.enlist && this.trainable(b).includes(u.type);
  }
  nearestYard(u) {
    let best = null, bestD = Infinity;
    for (const b of this.entities) {
      if (b.entity !== 'building' || !this.isOwnYard(u, b)) continue;
      const d = dist(b.x, b.y, u.x, u.y);
      if (d < bestD) { bestD = d; best = b; }
    }
    return best;
  }
  // Seconds a soldier needs inside to get back to 100%.
  retrainTime(u) {
    return Math.max(RETRAIN_MIN, this.unitDef(u.owner, u.type).time * RETRAIN_TIME * (1 - this.skillOf(u)));
  }
  // Send soldiers to retrain at b, or (b left out, or not one of theirs) at their nearest building.
  cmdRetrain(units, b) { return this.sendToYard(units, b, 'drill'); }
  cmdDischarge(units, b) { return this.sendToYard(units, b, 'discharge'); }
  sendToYard(units, b, type) {
    const sent = [];
    for (const u of units) {
      if (!u || u.dead || !(type === 'discharge' ? this.canDischarge(u) : this.hasSkill(u)) || u.inside) continue;
      const yard = b && this.isOwnYard(u, b) ? b : this.nearestYard(u);
      if (!yard) continue;
      this.setOrder(u, { type, target: yard });
      sent.push(u);
    }
    return sent;
  }
  // At the door a rider leaves his horse outside (it waits there).
  enterYard(u, o, dt) {
    if (!this.isOwnYard(u, o.target)) { u.order = null; return false; }
    if (!this.walkInto(u, o.target, dt)) return false;
    if (u.mount) this.cmdDismount([u]);
    return true;
  }
  doDrill(u, o, dt) {
    const b = o.target;
    if (!this.enterYard(u, o, dt)) return;
    if (!b.drill) b.drill = [];
    u.inside = b.id;
    b.drill.push(u.id);
    u.drillT = this.retrainTime(u);
    u.x = b.x; u.y = b.y;
    u.path = [];
    u.order = null;
    this.events.push({ type: 'drilling', id: u.id, building: b.id, owner: u.owner });
  }
  drillStep(u, b, dt) {
    u.drillT = (u.drillT || 0) - dt;
    if (u.drillT > 0) return;
    u.skill = 1;
    u.fought = this.time;
    u.drillT = 0;
    b.drill = b.drill.filter((id) => id !== u.id);
    u.inside = 0;
    this.putOutside(b, u);
    this.events.push({ type: 'retrained', id: u.id, building: b.id, owner: u.owner, utype: u.type });
  }
  // Soldiers retraining in b come out now, with the skill they had.
  cmdReleaseDrill(b) {
    if (!b || !b.drill) return;
    const ids = b.drill;
    b.drill = [];
    for (const id of ids) {
      const u = this.byId.get(id);
      if (u && !u.dead && u.inside === b.id) { u.inside = 0; u.drillT = 0; this.putOutside(b, u); }
    }
  }
  // The soldier walks in and a man villager walks out; his gear is not paid back.
  doDischarge(u, o, dt) {
    const b = o.target;
    if (!this.enterYard(u, o, dt)) return;
    if (u.def.sergeant) this.cmdLeaveSquad([u]); else if (u.sgt) this.leaveSquad(u);
    u.dead = true; // he becomes a villager again; not a loss
    u.hp = 0;
    const m = this.addUnit(u.owner, 'peasant', b.x, b.y);
    m.female = false;
    this.putOutside(b, m);
    this.events.push({ type: 'discharged', id: u.id, man: m.id, building: b.id, owner: u.owner, utype: u.type });
  }

  // ---------- enlisting ----------
  // Barracks soldiers are men who enlist: a male villager walks into the Barracks and waits
  // inside as a recruit until a queued soldier is trained from him. He then stops being a
  // villager, so the soldier takes his place in the population.
  canEnlist(u, b) {
    return !!u && !!b && u.entity === 'unit' && !u.dead && !!u.def.worker && !u.female && !u.mount && !u.inside &&
      b.entity === 'building' && !b.dead && b.owner === u.owner && b.complete && !!b.def.enlist;
  }

  cmdEnlist(units, b) {
    const men = units.filter((u) => this.canEnlist(u, b));
    for (const u of men) this.setOrder(u, { type: 'enlist', target: b });
    return men;
  }

  doEnlist(u, o, dt) {
    const b = o.target;
    if (!this.canEnlist(u, b)) { u.order = null; return; }
    if (!this.walkInto(u, b, dt)) return;
    u.inside = b.id;
    b.recruits.push(u.id);
    u.x = b.x; u.y = b.y;
    u.path = [];
    u.order = null;
    u.carry = { res: null, amount: 0 };
    this.releaseFarm(u);
    this.events.push({ type: 'enlisted', id: u.id, building: b.id, owner: u.owner });
  }

  // Soldiers queued at b that still wait for a man, less the men inside or on their way.
  menWanted(b) {
    if (!b.def.enlist) return 0;
    const waiting = b.queue.filter((q) => !q.man).length;
    const coming = this.entities.filter((u) => u.entity === 'unit' && !u.dead && u.order && u.order.type === 'enlist' && u.order.target === b).length;
    return waiting - b.recruits.length - coming;
  }

  // Send the nearest men (idle ones first) to fill the soldiers waiting at b.
  cmdCallMen(b) {
    const n = this.menWanted(b);
    if (n <= 0) return { error: b.queue.length ? 'Enough men are already there or on their way' : 'Queue a soldier first' };
    const men = this.entities.filter((u) => this.canEnlist(u, b) && !(u.order && (u.order.type === 'enlist' || u.order.type === 'crew')))
      .sort((x, y) => (x.order ? 1 : 0) - (y.order ? 1 : 0) || dist(x.x, x.y, b.x, b.y) - dist(y.x, y.y, b.x, b.y));
    if (!men.length) return { error: 'You have no men on foot to send' };
    this.cmdEnlist(men.slice(0, n), b);
    return { ok: true, sent: Math.min(n, men.length) };
  }

  // The men waiting in b come back out as villagers.
  cmdReleaseRecruits(b) { if (b && b.recruits && b.recruits.length) this.ejectRecruits(b); }

  ejectRecruits(b) {
    this.ejectStaff(b);
    const ids = b.recruits || [];
    b.recruits = [];
    for (const id of ids) {
      const u = this.byId.get(id);
      if (u && !u.dead && u.inside === b.id) { u.inside = 0; this.putOutside(b, u); }
    }
  }

  // Place a unit on open ground next to building b, with no orders.
  putOutside(b, u) {
    const t = this.freeTileNear(b, b.x, b.y1 + TILE);
    if (t) { u.x = (t[0] + 0.5) * TILE; u.y = (t[1] + 0.5) * TILE; } else { u.x = b.x; u.y = b.y1 + u.radius; }
    this.setOrder(u, null);
  }

  // Take the first man waiting in b for the soldier at the front of its queue.
  takeRecruit(b) {
    while (b.recruits.length) {
      const u = this.byId.get(b.recruits.shift());
      if (!u || u.dead || u.inside !== b.id) continue;
      u.dead = true; // he becomes the soldier; not a loss
      u.hp = 0;
      return true;
    }
    return false;
  }

  // Put the leader sheltering in b back on open ground next to it.
  ejectGuest(b, forced = true) {
    const u = b.guest && this.byId.get(b.guest);
    b.guest = 0;
    if (!u || u.inside !== b.id) return;
    u.inside = 0;
    this.putOutside(b, u);
    this.events.push({ type: 'unsheltered', id: u.id, building: b.id, owner: u.owner, forced, x: u.x, y: u.y });
  }


  // Send the nearest unit that can ride to each horse; anyone left over just walks there.
  cmdMount(units, horse) {
    const riders = units.filter((u) => this.canMount(u)).sort((a, b) => dist(a.x, a.y, horse.x, horse.y) - dist(b.x, b.y, horse.x, horse.y));
    if (riders.length) this.setOrder(riders[0], { type: 'mount', target: horse });
    return riders[0] || null;
  }

  cmdDismount(units) {
    for (const u of units) {
      if (u.dead || u.entity !== 'unit') continue;
      // The same button releases a siege crew: from the engine, or one crew member.
      if (u.def.siege) {
        for (const id of u.crew) { const c = this.byId.get(id); if (this.isCrewOf(c, u)) this.setOrder(c, null); }
        const h = u.horse && this.byId.get(u.horse);
        if (this.isHitchedTo(h, u)) this.setOrder(h, null);
        u.crew = []; u.horse = 0;
        continue;
      }
      if (u.order && (u.order.type === 'crew' || u.order.type === 'hitch')) { this.setOrder(u, null); continue; }
      if (!u.mount) continue;
      const ratio = u.hp / u.maxHp, mount = u.mount;
      const t = this.freeTileNear({ tx: Math.floor(u.x / TILE), ty: Math.floor(u.y / TILE), size: 1 }, u.x + TILE, u.y);
      const [hx, hy] = t ? [(t[0] + 0.5) * TILE, (t[1] + 0.5) * TILE] : [u.x + 12, u.y];
      const h = this.addUnit(u.owner, mount, hx, hy, this.nextId++, null);
      h.hp = Math.max(1, h.maxHp * ratio);
      this.setMount(u, null);
      this.setOrder(u, null);
    }
  }

  // Change what a unit rides, keeping its share of health.
  setMount(u, mount, hp) {
    const ratio = u.hp / u.maxHp;
    u.mount = mount;
    u.def = this.unitDef(u.owner, u.type, mount);
    u.maxHp = u.def.hp;
    u.hp = Math.max(1, Math.min(u.maxHp, hp !== undefined ? hp : ratio * u.maxHp));
    u.radius = u.def.tags.includes('cavalry') ? 10 : 7;
  }

  doMount(u, o, dt) {
    const h = o.target;
    if (!h || h.dead || h.owner !== u.owner || !h.def.horse || !this.canMount(u)) { u.order = null; return; }
    if (this.edgeDist(u, h) <= INTERACT) {
      // Rider and horse become one unit: their health adds up.
      const hp = u.hp + h.hp * (this.unitDef(u.owner, u.type, h.type).hp - this.unitDef(u.owner, u.type, null).hp) / h.maxHp;
      h.dead = true; // the horse is not lost, it is ridden
      this.events.push({ type: 'mounted', id: h.id, owner: u.owner });
      this.setMount(u, h.type, hp);
      u.order = null;
      return;
    }
    u.repathT -= dt;
    if (this.edgeDist(u, h) < 1.5 * TILE && this.closeIn(u, h, dt)) return;
    if (u.repathT <= 0) {
      u.repathT = 0.8;
      this.pathToEntity(u, h);
      // A horse no path leads to (walled in by trees or buildings) is searched for only now
      // and then and soon given up: each failed search covers a huge stretch of the map.
      const end = u.path[u.path.length - 1];
      const tx = Math.floor(h.x / TILE), ty = Math.floor(h.y / TILE);
      if (end && Math.max(Math.abs(end[0] - tx), Math.abs(end[1] - ty)) > 1) {
        u.repathT = 4;
        if (++u.stuck > 6) { u.order = null; return; }
      } else if (end) u.stuck = 0;
      if (!u.path.length) {
        // Already next to the horse's tile: walk straight up to it.
        if (this.edgeDist(u, h) < 3 * TILE && this.stepToward(u, h.x, h.y, dt)) return;
        if (++u.stuck > 6) u.order = null;
        return;
      }
    }
    this.follow(u, dt);
  }

  // A mounted villager waits by a resource, takes the loads of villagers gathering there and
  // rides them to a drop-off, so the gatherers never have to walk.
  haulCap(u) { return u.mount ? UNITS[u.mount].haul : 0; }
  doHaul(u, o, dt) {
    let t = o.target;
    const res = t ? (t.entity === 'node' ? t.res : 'food') : u.carry.res;
    if (!u.mount) { this.setOrder(u, t ? { type: 'gather', target: t } : null); return; }
    if (!t || t.dead || (t.entity === 'node' && t.amount <= 0)) {
      t = o.target = res ? this.findGatherTarget(u, res, t ? t.x : u.x, t ? t.y : u.y, 14 * TILE, false) : null;
      u.path = [];
      if (!t) { if (u.carry.amount > 0) this.setOrder(u, { type: 'return', next: null, haul: true }); else u.order = null; return; }
    }
    if (u.carry.amount > 0 && u.carry.res !== res) u.carry.amount = 0;
    const cap = this.haulCap(u);
    o.wait = (o.wait || 0) + dt;
    if (u.carry.amount >= cap - 0.01 || (u.carry.amount > 0 && o.wait > 25)) {
      this.setOrder(u, { type: 'return', next: t, haul: true });
      return;
    }
    if (dist(u.x, u.y, t.x, t.y) > 2.5 * TILE) {
      if (!u.path.length) {
        this.pathToEntity(u, t);
        if (!u.path.length) {
          if (dist(u.x, u.y, t.x, t.y) < 4 * TILE && this.stepToward(u, t.x, t.y, dt)) return;
          if (++u.stuck > 6) u.order = null;
          return;
        }
      }
      this.follow(u, dt);
      return;
    }
    u.path = [];
    // Take over loads from villagers on foot working this resource nearby.
    for (const v of this.entities) {
      if (v === u || v.dead || v.entity !== 'unit' || v.owner !== u.owner || !v.def.worker || v.mount) continue;
      if (v.carry.res !== res || v.carry.amount < 2 || dist(u.x, u.y, v.x, v.y) > 4 * TILE) continue;
      if (!v.order || (v.order.type !== 'gather' && v.order.type !== 'return')) continue;
      const amt = Math.min(v.carry.amount, cap - u.carry.amount);
      if (amt <= 0) break;
      v.carry.amount -= amt;
      u.carry.res = res;
      u.carry.amount += amt;
      o.wait = 0;
      if (v.order.type === 'return' && v.carry.amount <= 0) this.afterDropoff(v, v.order);
    }
  }

  cmdAttack(units, target) {
    for (const u of this.withoutCrew(this.withSquads(units))) {
      // Priests do not fight: they march there and heal on the way.
      if (u.def.heal) this.setOrder(u, { type: 'attackMove', x: target.x, y: target.y });
      else if (!u.def.horse) this.setOrder(u, { type: 'attack', target });
    }
  }

  cmdStop(units) {
    for (const u of this.withoutCrew(this.withSquads(units))) this.setOrder(u, null);
  }

  // facing (optional, {x, y}): the way the group should face once there, e.g. from a right-drag.
  cmdMove(units, x, y, attackMove = false, facing = null) {
    units = this.withoutCrew(this.withSquads(units));
    const n = units.length;
    if (!n) return;
    const cx = units.reduce((s, u) => s + u.x, 0) / n, cy = units.reduce((s, u) => s + u.y, 0) / n;
    // A long march: find the way once for the whole group, and let everyone fall in behind.
    let shared = null;
    if (n > 1 && dist(cx, cy, x, y) > 24 * TILE) {
      const guide = units.reduce((b, u) => (dist(u.x, u.y, cx, cy) < dist(b.x, b.y, cx, cy) ? u : b));
      let tx = clamp(Math.floor(x / TILE), 0, this.map.w - 1), ty = clamp(Math.floor(y / TILE), 0, this.map.h - 1);
      if (!Pathfinder.passable(this.map, tx, ty)) [tx, ty] = this.nearestFree(tx, ty, 5) || [tx, ty];
      const gx = Math.floor(guide.x / TILE), gy = Math.floor(guide.y / TILE);
      const path = Pathfinder.find(this.map, gx, gy, { x0: tx, y0: ty, x1: tx, y1: ty }, Pathfinder.passable(this.map, tx, ty) ? 0 : 1);
      if (path.length) shared = { from: [gx, gy], path };
    }
    const fl = facing ? Math.hypot(facing.x, facing.y) : 0;
    const face = fl > 0 ? { x: facing.x / fl, y: facing.y / fl } : null;
    const spots = this.formationSpots(units, x, y, undefined, face);
    units.forEach((u, i) => {
      const px = clamp(spots[i].x, 4, this.map.w * TILE - 4), py = clamp(spots[i].y, 4, this.map.h * TILE - 4);
      const o = { type: attackMove ? 'attackMove' : 'move', x: px, y: py };
      // Turn to the chosen direction on arrival (a world angle).
      if (face) o.face = Math.atan2(face.y, face.x);
      this.setOrder(u, o, shared);
    });
  }

  // Turn where they stand to face a direction ({x, y}), e.g. a right-drag that starts on one of them.
  cmdTurn(units, facing) {
    if (!facing || !(Math.hypot(facing.x, facing.y) > 0)) return;
    const a = Math.atan2(facing.y, facing.x);
    for (const u of this.withoutCrew(this.withSquads(units))) {
      if (u.inside) continue;
      this.setOrder(u, null);
      this.turnUnit(u, a);
    }
  }
  // u.look is the world angle a unit was told to face; it holds until the next order. u.facing
  // (left or right) follows it for anything that only needs the side.
  turnUnit(u, a) {
    u.look = a;
    if (Math.abs(Math.cos(a)) > 0.2) u.facing = Math.cos(a) < 0 ? -1 : 1;
  }

  // ---------- formations and squads ----------
  // The formation a group marches in: its commander's, else its first soldier's, else a square.
  groupFormation(units) {
    const c = this.commanderOf(units);
    const f = (c && c.formation) || (units.find((u) => u.formation) || {}).formation;
    return FORMATIONS[f] ? f : 'square';
  }
  // Who leads a group: the leader, else the sergeant with the biggest squad.
  commanderOf(units) {
    return units.find((u) => u.type === 'leader') ||
      units.filter((u) => u.def.sergeant).sort((a, b) => b.squad.length - a.squad.length)[0] || null;
  }
  isSoldier(u) { return u.entity === 'unit' && !u.def.worker && !u.def.horse && !u.def.siege; }

  // Where each unit of a group stands once it reaches (x, y), facing the way it marched.
  // Returns one spot per unit, in the order of units. Melee soldiers take the front ranks and
  // archers the back ones; each takes the free spot closest to where he stands in the group now.
  // keep: only look (a preview), don't change where the units face.
  formationSpots(units, x, y, formation = this.groupFormation(units), facing = null, keep = false) {
    const n = units.length;
    if (n === 1) return [{ x, y }];
    const cx = units.reduce((s, u) => s + u.x, 0) / n, cy = units.reduce((s, u) => s + u.y, 0) / n;
    // Facing: the way the group marches, or (for a short step) the way it faced before.
    let fx = x - cx, fy = y - cy, fl = Math.hypot(fx, fy);
    if (facing) { fx = facing.x; fy = facing.y; fl = 1; } else if (fl < 2 * TILE) {
      const c = this.commanderOf(units) || units[0];
      fx = c.fdir ? c.fdir.x : 0; fy = c.fdir ? c.fdir.y : 1; fl = 1;
    }
    fx /= fl; fy /= fl;
    const rx = -fy, ry = fx; // to the right of the way it faces
    const gap = Math.max(...units.map((u) => u.radius)) * 2 + 16;
    // Front spots go to melee soldiers (and anyone else), back spots to archers.
    const rank = (u) => (u.def.tags.includes('ranged') || u.def.heal ? 1 : 0);
    // Spots as (side, back) in rows of tiles; row 0 is the front.
    const local = [];
    let commander = null;
    if (formation === 'commander') {
      const soldiers = units.filter((u) => this.isSoldier(u));
      commander = this.commanderOf(units) || soldiers.sort((a, b) => b.maxHp - a.maxHp)[0] || units[0];
      // Rings of a square grid around the middle, nearest first, front before back.
      const cells = [];
      for (let k = 1; cells.length < n - 1; k++) {
        const ring = [];
        for (let j = -k; j <= k; j++) for (let i = -k; i <= k; i++) if (Math.max(Math.abs(i), Math.abs(j)) === k) ring.push([i, j]);
        ring.sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]) || a[1] - b[1] || Math.abs(a[0]) - Math.abs(b[0]));
        cells.push(...ring);
      }
      for (let i = 0; i < n - 1; i++) local.push(cells[i]);
    } else if (formation === 'line') {
      // One rank of melee soldiers (more if there are over 16), and the archers in a rank behind them.
      const back = units.filter((u) => rank(u) === 1).length;
      const rows = [];
      for (const k of [n - back, back]) {
        if (!k) continue;
        const per = Math.ceil(k / Math.ceil(k / 16));
        for (let left = k; left > 0; left -= per) rows.push(Math.min(per, left));
      }
      rows.forEach((inRow, r) => { for (let c = 0; c < inRow; c++) local.push([c - (inRow - 1) / 2, r - (rows.length - 1) / 2]); });
    } else {
      const cols = Math.ceil(Math.sqrt(n));
      const rows = Math.ceil(n / cols);
      for (let r = 0; r < rows; r++) {
        const inRow = Math.min(cols, n - r * cols);
        for (let c = 0; c < inRow; c++) local.push([c - (inRow - 1) / 2, r - (rows - 1) / 2]);
      }
    }
    const world = ([side, back]) => ({ x: x + (rx * side - fx * back) * gap, y: y + (ry * side - fy * back) * gap });
    const out = new Array(n);
    const rest = units.map((u, i) => i).filter((i) => units[i] !== commander);
    if (commander) out[units.indexOf(commander)] = { x, y };
    rest.sort((a, b) => rank(units[a]) - rank(units[b]));
    const order = local.map((l, i) => i).sort((a, b) => local[a][1] - local[b][1] || Math.abs(local[a][0]) - Math.abs(local[b][0]));
    const free = new Set(order);
    let at = 0;
    for (let g = 0; g < rest.length;) {
      // Units of one kind (melee, ranged, other) share the next run of spots.
      let h = g;
      while (h < rest.length && rank(units[rest[h]]) === rank(units[rest[g]])) h++;
      const spots = order.slice(at, at + (h - g));
      at += h - g;
      for (const i of spots) free.delete(i);
      const left = spots.slice();
      for (const ui of rest.slice(g, h)) {
        const u = units[ui], ox = u.x - cx, oy = u.y - cy;
        let best = 0, bd = Infinity;
        left.forEach((si, k) => {
          const w = world(local[si]);
          const d = (w.x - x - ox) ** 2 + (w.y - y - oy) ** 2;
          if (d < bd) { bd = d; best = k; }
        });
        out[ui] = world(local[left[best]]);
        left.splice(best, 1);
      }
      g = h;
    }
    if (!keep) for (const u of units) u.fdir = { x: fx, y: fy };
    return out;
  }

  // Set the formation of soldiers (and the squads of any sergeants among them), and form up where they stand.
  cmdFormation(units, formation) {
    if (!FORMATIONS[formation]) return;
    units = this.withoutCrew(this.withSquads(units)).filter((u) => !u.dead && this.isSoldier(u));
    for (const u of units) u.formation = formation;
    const idle = units.filter((u) => !u.order || u.order.type === 'move');
    if (!idle.length) return;
    // A group on the move forms up where it was going; otherwise where it stands. With a
    // commander, he decides: around his spot (or where he is heading).
    const n = idle.length, c = this.commanderOf(idle);
    const going = c ? (c.order ? c : null) : idle.find((u) => u.order);
    const at = going ? { x: going.order.x, y: going.order.y } : c || { x: idle.reduce((s, u) => s + u.x, 0) / n, y: idle.reduce((s, u) => s + u.y, 0) / n };
    const spots = this.formationSpots(idle, at.x, at.y, formation, going ? null : (c || idle[0]).fdir || { x: 0, y: 1 });
    idle.forEach((u, i) => this.setOrder(u, { type: 'move', x: clamp(spots[i].x, 4, this.map.w * TILE - 4), y: clamp(spots[i].y, 4, this.map.h * TILE - 4) }));
  }

  // The units plus every living member of the squads of the sergeants among them.
  withSquads(units) {
    if (!units.some((u) => u.def && u.def.sergeant && u.squad && u.squad.length)) return units;
    const out = units.slice(), have = new Set(units);
    for (const s of units) {
      if (!s.def.sergeant || !s.squad) continue;
      for (const id of s.squad) { const m = this.byId.get(id); if (m && !m.dead && !have.has(m)) { have.add(m); out.push(m); } }
    }
    return out;
  }
  squadOf(s) { return (s.squad || []).map((id) => this.byId.get(id)).filter((m) => m && !m.dead); }
  canJoin(u, s) {
    return u !== s && u.entity === 'unit' && !u.dead && !u.inside && u.owner === s.owner && s.def.sergeant === u.type && u.sgt !== s.id;
  }
  // Soldiers of the sergeant's kind join his squad while it has room. Returns those who joined.
  joinSquad(units, s) {
    if (!s || s.dead || !s.def.sergeant) return [];
    s.squad = this.squadOf(s).map((m) => m.id);
    const joined = [];
    for (const u of units) {
      if (s.squad.length >= SQUAD_SIZE) break;
      if (!this.canJoin(u, s)) continue;
      this.leaveSquad(u);
      u.sgt = s.id;
      u.formation = s.formation || u.formation;
      s.squad.push(u.id);
      joined.push(u);
    }
    if (joined.length) this.events.push({ type: 'squad', id: s.id, owner: s.owner, n: s.squad.length });
    return joined;
  }
  leaveSquad(u) {
    const s = u.sgt && this.byId.get(u.sgt);
    if (s && s.squad) s.squad = s.squad.filter((id) => id !== u.id);
    u.sgt = 0;
  }
  // Right-click a sergeant with soldiers: those of his kind join him and fall in around him.
  cmdJoinSquad(units, s) {
    const joined = this.joinSquad(units, s);
    if (joined.length) this.regroup(s);
    return joined;
  }
  // Each sergeant takes in the nearest soldiers of his kind who have no sergeant yet.
  cmdFillSquad(sergeants) {
    let n = 0;
    for (const s of sergeants) {
      if (s.dead || !s.def.sergeant) continue;
      const room = SQUAD_SIZE - this.squadOf(s).length;
      if (room <= 0) continue;
      const near = this.entities.filter((u) => u.entity === 'unit' && u.type === s.def.sergeant && !u.sgt && this.canJoin(u, s) &&
        (!u.order || u.order.type === 'move' || u.order.auto) && dist(u.x, u.y, s.x, s.y) < 20 * TILE)
        .sort((a, b) => dist(a.x, a.y, s.x, s.y) - dist(b.x, b.y, s.x, s.y)).slice(0, room);
      const joined = this.joinSquad(near, s);
      n += joined.length;
      if (joined.length) this.regroup(s);
    }
    return n;
  }
  // Sergeants let their squads go; soldiers leave their squads.
  cmdLeaveSquad(units) {
    for (const u of units) {
      if (u.def.sergeant) { for (const m of this.squadOf(u)) m.sgt = 0; u.squad = []; } else if (u.sgt) this.leaveSquad(u);
    }
  }
  // The squad's idle soldiers fall in around their sergeant in their formation.
  regroup(s) {
    if (s.order && s.order.type !== 'move') return;
    const members = this.squadOf(s).filter((m) => !m.inside && (!m.order || m.order.type === 'move'));
    if (!members.length) return;
    const at = s.order ? { x: s.order.x, y: s.order.y } : { x: s.x, y: s.y };
    const group = [s, ...members];
    const f = s.formation || 'square';
    const spots = this.formationSpots(group, at.x, at.y, f, s.order ? null : s.fdir || { x: 0, y: 1 });
    // The sergeant stays on his course; his men take the spots around him.
    const off = { x: at.x - spots[0].x, y: at.y - spots[0].y };
    members.forEach((m, i) => {
      const px = clamp(spots[i + 1].x + off.x, 4, this.map.w * TILE - 4), py = clamp(spots[i + 1].y + off.y, 4, this.map.h * TILE - 4);
      if (!m.order && dist(m.x, m.y, px, py) < 0.6 * TILE) return;
      this.setOrder(m, { type: 'move', x: px, y: py });
    });
  }
  // Every half second: who stands in a sergeant's or the leader's aura (the stronger one counts),
  // and idle squads that have drifted apart close up.
  squadStep() {
    this.skillStep(0.5);
    for (const e of this.entities) if (e.entity === 'unit') e.boost = 0;
    for (const s of this.entities) {
      const level = s.entity !== 'unit' || s.dead || s.inside ? 0 : s.type === 'leader' ? 2 : s.def.sergeant ? 1 : 0;
      if (!level) continue;
      const r = AURAS[level].radius * TILE;
      this.forEntitiesNear(s.x, s.y, r, (u) => {
        if (u !== s && u.entity === 'unit' && u.owner === s.owner && this.isSoldier(u) && dist(u.x, u.y, s.x, s.y) <= r) u.boost = Math.max(u.boost || 0, level);
      });
    }
    for (const s of this.entities) {
      if (s.entity !== 'unit' || s.dead || !s.def.sergeant || s.inside || !s.squad.length) continue;
      s.squad = this.squadOf(s).map((m) => m.id);
      if (s.order || this.time - (s.regroupT || 0) < 2) continue;
      // Fall in again once the fighting is over and someone is out of place.
      const members = this.squadOf(s);
      if (members.some((m) => m.order && m.order.type !== 'move')) continue;
      if (members.some((m) => !m.order && dist(m.x, m.y, s.x, s.y) > 3 * TILE)) { s.regroupT = this.time; this.regroup(s); }
    }
  }

  // Right-click style command: figure out what the player meant.
  cmdSmart(pid, units, x, y, target) {
    units = this.withoutCrew(this.withSquads(units.filter((u) => u.entity === 'unit' && u.owner === pid && !u.dead)));
    if (!units.length) return null;
    // Right-click your own sergeant with soldiers of his kind: they join his squad.
    if (target && target.entity === 'unit' && target.owner === pid && target.def.sergeant && !units.includes(target) &&
        units.some((u) => this.canJoin(u, target))) {
      const joined = this.cmdJoinSquad(units, target);
      const rest = units.filter((u) => !joined.includes(u));
      if (rest.length) this.cmdMove(rest, x, y);
      if (joined.length) return 'squad';
    }
    // Right-clicking a catapult's horse or crew is the same as right-clicking the catapult.
    if (target && target.entity === 'unit' && target.owner === pid && !target.def.siege) target = this.engineOf(target) || target;
    // With a catapult selected, right-click a free person or heavy horse to attach it.
    if (target && target.entity === 'unit' && target.owner === pid && !units.includes(target)) {
      const cat = units.find((u) => u.def.siege);
      if (cat && (this.canCrew(target) || this.canHitch(target))) {
        const got = this.canHitch(target) ? this.cmdHitch([target], cat) : this.cmdCrew([target], cat)[0];
        if (got) return this.canHitch(target) ? 'hitch' : 'crew';
      }
    }
    if (target && target.entity !== 'node' && this.isEnemy(pid, target.owner)) {
      this.cmdAttack(units, target);
      return 'attack';
    }
    // Right-click your own or an ally's wounded with priests: they heal him, the others go on.
    if (target && target.entity === 'unit') {
      const priests = units.filter((u) => this.canHeal(u, target));
      if (priests.length) {
        this.cmdHeal(priests, target);
        units = units.filter((u) => !priests.includes(u));
        if (!units.length) return 'heal';
      }
    }
    // Right-click your own Town Center or Castle with the leader to take shelter there.
    if (target && target.entity === 'building' && target.owner === pid) {
      const leaders = units.filter((u) => this.canShelter(u, target));
      if (leaders.length) {
        this.cmdShelter(leaders, target);
        units = units.filter((u) => !leaders.includes(u));
        if (!units.length) return 'shelter';
      }
    }
    // Right-click your own riderless horse to mount it.
    if (target && target.entity === 'unit' && target.owner === pid && target.def.horse && units.some((u) => this.canMount(u))) {
      const rider = this.cmdMount(units, target);
      const rest = units.filter((u) => u !== rider);
      if (rest.length) this.cmdMove(rest, x, y);
      return 'mount';
    }
    // Right-click your own siege engine with people on foot to crew it, or with a heavy horse to pull it.
    if (target && target.entity === 'unit' && target.owner === pid && target.def.siege && units.some((u) => this.canCrew(u) || this.canHitch(u))) {
      const crew = this.cmdCrew(units, target);
      const h = this.cmdHitch(units, target);
      if (h) crew.push(h);
      const team = this.teamOf(target);
      const rest = units.filter((u) => !crew.includes(u) && !team.includes(u));
      if (rest.length) this.cmdMove(rest, x, y);
      return h && crew.length === 1 ? 'hitch' : 'crew';
    }
    // Right-click your own Stable or Siege Workshop with villagers to work there, or your own
    // undamaged House or Big House to go in and upgrade it (a damaged one is repaired first).
    if (target && target.entity === 'building' && target.owner === pid && target.complete &&
        (target.def.staff || (target.def.upgrade && target.hp >= target.maxHp && this.upgradeSpot(target)))) {
      const hands = this.cmdStaff(units, target);
      units = units.filter((u) => !hands.includes(u));
      if (!units.length) return 'staff';
    }
    // Right-click a building that trains their kind with soldiers who have lost fighting skill:
    // they go in and retrain. The others go on as usual.
    if (target && target.entity === 'building' && target.owner === pid && target.def.enlist && target.complete) {
      const sent = this.cmdRetrain(units.filter((u) => this.canRetrainAt(u, target) && u.skill < 1), target);
      units = units.filter((u) => !sent.includes(u));
      if (!units.length) return 'retrain';
    }
    // Right-click your own Barracks with men to enlist them; women go on as usual.
    if (target && target.entity === 'building' && target.owner === pid && target.def.enlist && target.complete) {
      const men = this.cmdEnlist(units, target);
      units = units.filter((u) => !men.includes(u));
      if (!units.length) return 'enlist';
    }
    const workers = units.filter((u) => u.def.worker), others = units.filter((u) => !u.def.worker);
    // Right-click one of your gatherers with a mounted villager to haul for them.
    if (target && target.entity === 'unit' && target.owner === pid && target.def.worker && !target.mount &&
        target.order && target.order.type === 'gather' && workers.some((u) => u.mount)) {
      this.cmdHaul(workers.filter((u) => u.mount), target.order.target);
      const rest = units.filter((u) => !(u.def.worker && u.mount));
      if (rest.length) this.cmdMove(rest, x, y);
      return 'haul';
    }
    let kind = 'move';
    if (target && target.entity === 'node') {
      this.cmdGather(workers, target);
      // Soldiers attack an animal that is still standing.
      const attacked = others.length > 0 && this.alive(target);
      if (attacked) this.cmdAttack(others, target);
      else if (others.length) this.cmdMove(others, x, y);
      return workers.length || !attacked ? 'gather' : 'attack';
    }
    if (target && target.entity === 'building' && target.owner === pid && workers.length) {
      if (!target.complete || target.hp < target.maxHp) {
        this.cmdBuild(workers, target);
        kind = 'build';
      } else if (target.def.farm) {
        this.cmdGather([workers[0]], target);
        if (workers.length > 1) this.cmdMove(workers.slice(1), x, y);
        kind = 'gather';
      } else if (target.def.dropoff) {
        for (const u of workers) {
          if (u.carry.amount > 0 && target.def.dropoff.includes(u.carry.res)) this.setOrder(u, { type: 'return', dropoff: target, next: u.lastNode });
          else this.cmdMove([u], x, y);
        }
        kind = 'return';
      } else this.cmdMove(workers, x, y);
      if (others.length) this.cmdMove(others, x, y);
      return kind;
    }
    this.cmdMove(units, x, y);
    return 'move';
  }

  // Villagers are trained as a man (female false) or a woman (true, also when left out).
  cmdTrain(b, type, female) {
    const p = this.players[b.owner];
    if (!b.complete || !this.trainable(b).includes(type)) return { error: 'Cannot train that here' };
    if (!this.unitUnlocked(b.owner, type)) return { error: this.unitLockReason(b.owner, type) };
    const limit = this.sergeantLimitReason(b.owner, type);
    if (limit) return { error: limit };
    if (b.queue.length >= QUEUE_MAX) return { error: 'Queue is full' };
    const q = { type, progress: 0 };
    if (UNITS[type].worker) q.female = female === undefined || female === null ? true : !!female;
    const cost = this.queueCost(b.owner, q);
    if (!canAfford(p.res, cost)) return { error: 'Not enough resources' };
    pay(p.res, cost);
    b.queue.push(q);
    return { ok: true };
  }

  // After loading an old save: a building no longer trains what is in its queue (knights moved
  // from the Stable to the Barracks), so those are cancelled and paid back, and men waiting to
  // enlist where nobody enlists any more come back out.
  fixOldQueues() {
    for (const b of this.entities) {
      if (b.entity !== 'building' || b.dead) continue;
      const ok = this.trainable(b);
      for (let i = b.queue.length - 1; i >= 0; i--) if (!ok.includes(b.queue[i].type)) this.cmdCancel(b, i);
      if (!b.def.enlist && b.recruits && b.recruits.length) this.ejectRecruits(b);
    }
  }

  cmdCancel(b, index) {
    const q = b.queue[index];
    if (!q) return;
    refund(this.players[b.owner].res, this.queueCost(b.owner, q));
    b.queue.splice(index, 1);
    // A man already training as a soldier comes back out as a villager.
    if (q.man) { const m = this.addUnit(b.owner, 'peasant', b.x, b.y); m.female = false; this.putOutside(b, m); }
  }

  cmdResearch(b, tech) {
    const p = this.players[b.owner], def = Object.prototype.hasOwnProperty.call(TECHS, tech) && TECHS[tech];
    if (!def || !b.complete || b.research || !this.researchable(b).includes(tech)) return { error: 'Cannot research that now' };
    const cost = this.techCost(b.owner, tech);
    if (!canAfford(p.res, cost)) return { error: 'Not enough resources' };
    pay(p.res, cost);
    b.research = { tech, progress: 0 };
    return { ok: true };
  }

  cmdCancelResearch(b) {
    if (!b.research) return;
    refund(this.players[b.owner].res, this.techCost(b.owner, b.research.tech));
    b.research = null;
  }

  // Buy or sell one lot of a resource for gold at a market the player owns.
  cmdTrade(pid, b, res, action) {
    const p = this.players[pid], m = this.market;
    if (!b || b.dead || b.owner !== pid || !b.def.market || !b.complete) return { error: 'You need a finished Market' };
    if (!Object.prototype.hasOwnProperty.call(MARKET.base, res)) return { error: 'The market does not trade that' };
    if (action === 'buy') {
      const price = Math.round(m[res]);
      if (p.res.gold < price) return { error: 'Not enough gold' };
      p.res.gold -= price;
      p.res[res] += MARKET.lot;
      m[res] = Math.min(MARKET.max, m[res] + MARKET.buyStep);
    } else if (action === 'sell') {
      if (p.res[res] < MARKET.lot) return { error: `You need ${MARKET.lot} ${res} to sell` };
      p.res[res] -= MARKET.lot;
      p.res.gold += this.sellPrice(res);
      m[res] = Math.max(MARKET.min, m[res] - MARKET.sellStep);
    } else return { error: 'Unknown trade' };
    return { ok: true };
  }
  sellPrice(res) { return Math.round(this.market[res] * MARKET.sellRate); }

  cmdRally(b, x, y, target) {
    b.rally = { x, y, target: target || null };
  }

  // A cheat code typed in the chat (CHEAT_CODES): only when this game allows cheats.
  // Everyone hears about it (event 'cheat'), so nobody cheats in secret.
  cmdCheat(pid, text) {
    const code = cheatCode(text), p = this.players[pid];
    if (!code || !p || p.neutral || p.defeated) return { error: 'That is not a cheat code' };
    if (!this.cheats) return { error: 'Cheat codes are off in this game' };
    const res = CHEAT_CODES[code], amount = res === 'all' ? CHEAT_ALL_AMOUNT : CHEAT_AMOUNT;
    for (const r of res === 'all' ? RESOURCES : [res]) p.res[r] += amount;
    this.events.push({ type: 'cheat', owner: pid, code, res, amount });
    return { ok: true, res, amount };
  }

  cmdDelete(e) {
    if (e.type === 'leader') return; // a leader cannot abdicate
    if (e.site !== undefined) return; // towns are taken, never torn down
    if (e.entity === 'building' && !e.complete) refund(this.players[e.owner].res, this.buildingCost(e.owner, e.type), e.progress < 0.01 ? 1 : 0.5);
    this.kill(e, null);
  }

  setOrder(u, order, shared) {
    this.releaseFarm(u);
    if (u.order && (u.order.type === 'crew' || u.order.type === 'hitch') && u.order !== order) this.leaveCrew(u);
    u.order = order;
    u.look = undefined;
    u.path = [];
    u.finalPoint = null;
    u.stuck = 0;
    u.repathT = 0;
    if (!order) return;
    if (order.type === 'move' || order.type === 'attackMove') {
      let tx = Math.floor(order.x / TILE), ty = Math.floor(order.y / TILE);
      let free = Pathfinder.passable(this.map, tx, ty);
      // Sent onto a building or into a wood: aim for the nearest open ground instead, so the
      // search has somewhere to end (on a big map a search with no end is slow).
      let moved = false;
      if (!free) { const t = this.nearestFree(tx, ty, 5); if (t) { [tx, ty] = t; free = moved = true; } }
      // Soldiers near each other heading to the same far place share one search.
      const ux0 = Math.floor(u.x / TILE), uy0 = Math.floor(u.y / TILE);
      const far = Math.max(Math.abs(tx - ux0), Math.abs(ty - uy0)) > 40;
      const key = far && `${tx},${ty}|${ux0 >> 3},${uy0 >> 3}`;
      if (!shared && far) {
        const c = this.pathCache.get(key);
        if (c && this.time - c.t < 5) shared = c.shared;
      }
      if (shared) {
        // Walk to where the group's guide stood, follow the shared road, then step to our own spot.
        const [gx, gy] = shared.from;
        const ux = Math.floor(u.x / TILE), uy = Math.floor(u.y / TILE);
        const lead = ux === gx && uy === gy ? [] : Pathfinder.find(this.map, ux, uy, { x0: gx, y0: gy, x1: gx, y1: gy }, 0, 800);
        u.path = lead.concat(shared.path);
        const [ex, ey] = shared.path[shared.path.length - 1];
        if (free && (ex !== tx || ey !== ty)) {
          if (Pathfinder.lineClear(this.map, ex, ey, tx, ty)) u.path.push([tx, ty]);
          else u.path = u.path.concat(Pathfinder.find(this.map, ex, ey, { x0: tx, y0: ty, x1: tx, y1: ty }, 0, 800));
        }
      } else {
        this.pathTo(u, { x0: tx, y0: ty, x1: tx, y1: ty }, free ? 0 : 1);
        if (far && u.path.length) {
          if (this.pathCache.size > 300) this.pathCache.clear();
          this.pathCache.set(key, { t: this.time, shared: { from: [ux0, uy0], path: u.path.slice() } });
        }
      }
      if (free) u.finalPoint = moved ? { x: (tx + 0.5) * TILE, y: (ty + 0.5) * TILE } : { x: order.x, y: order.y };
    }
  }

  // ---------- movement ----------
  nearestFree(tx, ty, maxR) {
    for (let r = 1; r <= maxR; r++) {
      let best = null, bd = Infinity;
      for (let y = ty - r; y <= ty + r; y++) for (let x = tx - r; x <= tx + r; x++) {
        if (Math.max(Math.abs(x - tx), Math.abs(y - ty)) !== r || !Pathfinder.passable(this.map, x, y)) continue;
        const d = Math.hypot(x - tx, y - ty);
        if (d < bd) { bd = d; best = [x, y]; }
      }
      if (best) return best;
    }
    return null;
  }
  pathTo(u, rect, reach) {
    const tx = clamp(Math.floor(u.x / TILE), 0, this.map.w - 1), ty = clamp(Math.floor(u.y / TILE), 0, this.map.h - 1);
    u.path = Pathfinder.find(this.map, tx, ty, rect, reach);
    u.finalPoint = null;
  }
  rectOf(e) {
    if (e.entity === 'building') return { x0: e.tx, y0: e.ty, x1: e.tx + e.size - 1, y1: e.ty + e.size - 1 };
    if (e.entity === 'node') return { x0: e.tx, y0: e.ty, x1: e.tx, y1: e.ty };
    const tx = Math.floor(e.x / TILE), ty = Math.floor(e.y / TILE);
    return { x0: tx, y0: ty, x1: tx, y1: ty };
  }
  pathToEntity(u, e) {
    const walk = e.entity === 'building' && e.def.walkable;
    this.pathTo(u, this.rectOf(e), walk ? 0 : 1);
  }

  // Move along the current path. Returns true once the path is exhausted.
  follow(u, dt) {
    if (!u.path.length) { u.moving = false; return true; }
    if (u.def.siege && !this.siegeRolls(u)) { u.moving = false; return false; }
    const [tx, ty] = u.path[0];
    let px = (tx + 0.5) * TILE, py = (ty + 0.5) * TILE;
    if (u.path.length === 1 && u.finalPoint) { px = u.finalPoint.x; py = u.finalPoint.y; }
    const t = this.map.terrain[Math.floor(u.y / TILE) * this.map.w + Math.floor(u.x / TILE)];
    const dx = px - u.x, dy = py - u.y, d = Math.hypot(dx, dy), step = u.def.speed * dt * (t === T_ROAD || t === T_BRIDGE ? ROAD_SPEED : 1);
    const nx = d <= step ? px : u.x + (dx / d) * step, ny = d <= step ? py : u.y + (dy / d) * step;
    const free = (x, y) => Pathfinder.passable(this.map, Math.floor(x / TILE), Math.floor(y / TILE));
    if (!free(nx, ny) && free(u.x, u.y)) {
      // Shoved off the line by another unit, so the straight way to the next point now runs
      // into a tree or rock. Step back to the middle of our own tile, where the straight lines
      // of a path are known to be clear, and find the way to the end of the path from there.
      const [ex, ey] = u.path[u.path.length - 1];
      const fin = u.finalPoint, cx = Math.floor(u.x / TILE), cy = Math.floor(u.y / TILE);
      this.pathTo(u, { x0: ex, y0: ey, x1: ex, y1: ey }, 0);
      u.finalPoint = fin;
      if (!u.path.length && (cx !== ex || cy !== ey)) { u.moving = false; return true; } // no way on: let the order decide
      u.path.unshift([cx, cy]);
      u.moving = true;
      return false;
    }
    // A waypoint on the way counts as passed close to its middle: when several units of a group
    // crowd onto the same waypoint they push each other off it, and none would ever reach it.
    if (d <= step || (u.path.length > 1 && d < TILE * 0.5 && u.crowdT > 0.5)) { u.path.shift(); u.crowdT = 0; }
    else if (d < TILE * 0.5) u.crowdT = (u.crowdT || 0) + dt;
    u.x = nx; u.y = ny;
    if (Math.abs(dx) > 0.5) u.facing = dx < 0 ? -1 : 1;
    u.moving = true;
    return false;
  }

  // Straight-line step toward a point, used for the last few pixels of a chase. When a tree or
  // rock is in the way the unit slides along it instead. Returns false if it could not move at all.
  stepToward(u, x, y, dt) {
    const dx = x - u.x, dy = y - u.y, d = Math.hypot(dx, dy);
    if (d < 1) return true;
    if (u.def.siege && !this.siegeRolls(u)) return false;
    const step = Math.min(d, u.def.speed * dt);
    const free = (px, py) => Pathfinder.passable(this.map, Math.floor(px / TILE), Math.floor(py / TILE));
    const sx = Math.sign(dx) * Math.min(Math.abs(dx), step), sy = Math.sign(dy) * Math.min(Math.abs(dy), step);
    const tries = [[(dx / d) * step, (dy / d) * step], Math.abs(dx) > Math.abs(dy) ? [sx, 0] : [0, sy], Math.abs(dx) > Math.abs(dy) ? [0, sy] : [sx, 0]];
    for (const [mx, my] of tries) {
      if (Math.abs(mx) + Math.abs(my) < 0.01 || !free(u.x + mx, u.y + my)) continue;
      u.x += mx; u.y += my;
      u.facing = dx < 0 ? -1 : 1;
      u.moving = true;
      return true;
    }
    return false;
  }

  // Walk the last stretch up to something close by. Straight at it when the way is clear;
  // when a tree or rock blocks the straight line (often after another unit shoved us aside),
  // take a path round it, or settle in the middle of our own tile, which is close enough to
  // work from. Returns false when none of that helps, so the caller can count it as stuck.
  closeIn(u, e, dt) {
    if (this.stepToward(u, e.x, e.y, dt)) return true;
    this.pathToEntity(u, e);
    if (!u.path.length) {
      const tx = Math.floor(u.x / TILE), ty = Math.floor(u.y / TILE), r = this.rectOf(e);
      const near = Math.max(r.x0 - tx, 0, tx - r.x1, r.y0 - ty, 0, ty - r.y1) <= 1;
      const cx = (tx + 0.5) * TILE, cy = (ty + 0.5) * TILE;
      if (near && Pathfinder.passable(this.map, tx, ty) && dist(u.x, u.y, cx, cy) > 1) u.path = [[tx, ty]];
    }
    if (!u.path.length) return false;
    this.follow(u, dt);
    return true;
  }

  edgeDist(u, e) {
    if (e.entity === 'unit') return dist(u.x, u.y, e.x, e.y) - u.radius - e.radius;
    let x0, y0, x1, y1;
    if (e.entity === 'building') ({ x0, y0, x1, y1 } = e);
    else { x0 = e.tx * TILE; y0 = e.ty * TILE; x1 = x0 + TILE; y1 = y0 + TILE; }
    const dx = Math.max(x0 - u.x, 0, u.x - x1), dy = Math.max(y0 - u.y, 0, u.y - y1);
    return Math.hypot(dx, dy) - u.radius;
  }

  // ---------- main step ----------
  step(dt = TICK) {
    if (this.over) return;
    this.time += dt;
    // Market prices slowly return to normal.
    for (const r in this.market) {
      const base = MARKET.base[r], d = MARKET.drift * dt;
      this.market[r] = this.market[r] > base ? Math.max(base, this.market[r] - d) : Math.min(base, this.market[r] + d);
    }
    this.updatePop();
    this.buildGrid();
    if (this.realm) this.realmStep(dt);
    for (const ai of this.ais) if (ai) ai.update(dt);
    for (const e of this.entities) {
      if (e.dead) continue;
      if (e.entity === 'unit') this.updateUnit(e, dt);
      else this.updateBuilding(e, dt);
    }
    this.squadT = (this.squadT || 0) - dt;
    if (this.squadT <= 0) { this.squadT = 0.5; this.squadStep(); }
    this.separate();
    this.updateProjectiles(dt);
    this.wanderStep(dt);
    this.animalsFight(dt);
    this.animateDeer(dt);
    this.removeDead();
    this.visionT -= dt;
    if (this.visionT <= 0) { this.visionT = 0.25; this.computeVision(); }
    if (Math.floor(this.time) !== Math.floor(this.time - dt)) this.checkVictory();
  }

  // Entities bucketed by area, so finding what is nearby stays cheap on a big map.
  buildGrid() {
    for (const c of this.grid) c.length = 0;
    const cols = this.cellCols, rows = this.grid.length / cols, cs = GRID_CELL * TILE;
    for (const e of this.entities) {
      if (e.dead || e.inside) continue; // a sheltered leader is out of reach
      const cx = clamp(Math.floor(e.x / cs), 0, cols - 1), cy = clamp(Math.floor(e.y / cs), 0, rows - 1);
      this.grid[cy * cols + cx].push(e);
    }
  }
  // Calls fn for every entity whose centre lies within r pixels (square) of (x, y).
  forEntitiesNear(x, y, r, fn) {
    const cols = this.cellCols, rows = this.grid.length / cols, cs = GRID_CELL * TILE;
    const c0 = Math.max(0, Math.floor((x - r) / cs)), c1 = Math.min(cols - 1, Math.floor((x + r) / cs));
    const r0 = Math.max(0, Math.floor((y - r) / cs)), r1 = Math.min(rows - 1, Math.floor((y + r) / cs));
    for (let cy = r0; cy <= r1; cy++) for (let cx = c0; cx <= c1; cx++) for (const e of this.grid[cy * cols + cx]) fn(e);
  }

  updatePop() {
    for (const p of this.players) { p.pop = 0; p.popCap = 0; }
    for (const e of this.entities) {
      if (e.dead) continue;
      const p = this.players[e.owner];
      // A horse takes 1 population, ridden or not; a siege engine takes none (its crew does).
      if (e.entity === 'unit') { if (!e.def.siege) p.pop += e.mount ? 2 : 1; } else {
        if (e.complete && e.def.pop) p.popCap += e.def.pop;
        if (e.queue.length && e.queue[0].progress > 0 && !UNITS[e.queue[0].type].siege) p.pop++;
      }
    }
    for (const p of this.players) p.popCap = Math.min(p.maxPop || MAX_POP, p.popCap);
  }

  updateUnit(u, dt) {
    u.anim += dt;
    if (u.cooldown > 0) u.cooldown -= dt;
    if (u.attackAnim > 0) u.attackAnim -= dt;
    u.moving = false;
    u.working = false;
    if (u.def.siege) {
      this.updateCrew(u);
      // It points the way it rolls.
      const last = u.last || (u.last = { x: u.x, y: u.y });
      if (dist(u.x, u.y, last.x, last.y) > 2) { this.turnEngine(u, Math.atan2(u.y - last.y, u.x - last.x), dt * 6); last.x = u.x; last.y = u.y; }
      if (!u.manned) return; // keeps its orders and waits for a crew
      if (u.switching) {
        // The crew packs it up or sets it up; meanwhile it neither moves nor shoots.
        u.switching.t -= dt;
        if (u.switching.t <= 0) {
          u.mode = u.switching.to;
          u.switching = null;
          this.events.push({ type: 'siegeMode', id: u.id, owner: u.owner, mode: u.mode });
        }
        return;
      }
      // Told to face somewhere: it swings round, and its crew with it.
      if (!u.order && u.look !== undefined) this.turnEngine(u, u.look, dt);
    }
    if (u.inside) {
      const b = this.byId.get(u.inside);
      const drilling = !!b && !!b.drill && b.drill.includes(u.id);
      const recruit = b && ((b.recruits && b.recruits.includes(u.id)) || (b.staff && b.staff.includes(u.id)) || drilling);
      if (!b || b.dead || b.owner !== u.owner || (b.guest !== u.id && !recruit)) {
        if (b && b.guest === u.id) this.ejectGuest(b);
        else {
          if (b && recruit) { b.recruits = b.recruits.filter((id) => id !== u.id); b.staff = (b.staff || []).filter((id) => id !== u.id); b.drill = (b.drill || []).filter((id) => id !== u.id); }
          u.inside = 0;
          if (b) this.putOutside(b, u); else this.setOrder(u, null);
        }
        return;
      }
      u.x = b.x; u.y = b.y;
      if (drilling) { this.drillStep(u, b, dt); return; }
      if (u.hp < u.maxHp) u.hp = Math.min(u.maxHp, u.hp + (u.def.regen || 1) * SHELTER_HEAL * dt);
      return;
    }
    if (u.def.regen && u.hp < u.maxHp && this.time - u.lastHit > 6) u.hp = Math.min(u.maxHp, u.hp + u.def.regen * dt);
    const o = u.order;
    if (!o) return this.idle(u, dt);
    switch (o.type) {
      case 'move':
        if (this.follow(u, dt)) {
          // Back to work after getting out of harm's way.
          if (o.resume) this.setOrder(u, o.resume); else u.order = null;
          if (o.face !== undefined && !o.resume) this.turnUnit(u, o.face);
        }
        break;
      case 'attackMove': {
        u.scanT -= dt;
        if (u.def.heal) {
          // A priest stops to heal the wounded he passes, then marches on.
          if (u.scanT <= 0) {
            u.scanT = 0.4;
            const t = this.findWounded(u);
            if (t) { this.setOrder(u, { type: 'heal', target: t, resume: o }); break; }
          }
        } else if (u.scanT <= 0 && this.stanceOf(u) !== 'evasive') {
          u.scanT = 0.4;
          const t = this.findEnemy(u, (this.stanceOf(u) === 'aggressive' ? this.engageRadius(u) : Math.max(u.def.sight, u.def.siege ? u.def.range : 0)) * TILE);
          if (t) { const resume = o; this.setOrder(u, { type: 'attack', target: t, resume }); break; }
        }
        if (this.follow(u, dt)) u.order = null;
        break;
      }
      case 'attack': this.doAttack(u, o, dt); break;
      case 'heal': this.doHeal(u, o, dt); break;
      case 'bombard': this.doBombard(u, o, dt); break;
      case 'gather': this.doGather(u, o, dt); break;
      case 'return': this.doReturn(u, o, dt); break;
      case 'build': this.doBuild(u, o, dt); break;
      case 'mount': this.doMount(u, o, dt); break;
      case 'haul': this.doHaul(u, o, dt); break;
      case 'crew': case 'hitch': this.doCrew(u, o, dt); break;
      case 'staff': this.doStaff(u, o, dt); break;
      case 'shelter': this.doShelter(u, o, dt); break;
      case 'enlist': this.doEnlist(u, o, dt); break;
      case 'drill': this.doDrill(u, o, dt); break;
      case 'discharge': this.doDischarge(u, o, dt); break;
    }
  }

  idle(u, dt) {
    u.scanT -= dt;
    if (u.scanT > 0) return;
    u.scanT = 0.5;
    const stance = this.stanceOf(u);
    if (stance === 'evasive') {
      const threat = this.findThreat(u, EVADE_RANGE * TILE);
      if (threat) { this.flee(u, threat); return; }
      if (!u.def.heal) return;
    }
    if (u.def.heal) {
      const t = this.findWounded(u);
      if (t) this.setOrder(u, { type: 'heal', target: t });
      return;
    }
    if (u.def.horse || (u.def.worker && stance !== 'aggressive')) return;
    if (u.def.siege && u.mode !== 'attack') return; // packed up: it waits for orders
    const t = this.findEnemy(u, this.engageRadius(u) * TILE);
    if (t) this.setOrder(u, { type: 'attack', target: t, auto: this.chaseFrom(u) });
  }

  // ---------- attack modes ----------
  stanceOf(u) { return u.stance || DEFAULT_STANCE; }
  // How far off (in tiles) a unit goes for an enemy it was not told to attack.
  engageRadius(u) {
    if (u.def.siege) return Math.max(u.def.sight, u.def.range);
    if (this.stanceOf(u) === 'aggressive') return Math.max(u.def.sight, u.def.range) + AGGRESSIVE_REACH;
    return Math.min(u.def.sight, Math.max(CAUTIOUS_ENGAGE, u.def.range + 0.5));
  }
  // Where a fight the unit started by itself began, and how far from there it may follow.
  chaseFrom(u) {
    const tiles = this.stanceOf(u) === 'aggressive' ? u.def.sight + AGGRESSIVE_CHASE : CAUTIOUS_CHASE;
    return { x: u.x, y: u.y, leash: tiles * TILE };
  }
  // The nearest armed enemy unit within radius (pixels).
  findThreat(u, radius) {
    let best = null, bd = radius;
    this.forEntitiesNear(u.x, u.y, radius + TILE, (e) => {
      if (e.dead || e.entity !== 'unit' || e.def.horse || !this.isEnemy(u.owner, e.owner)) return;
      if (e.def.worker && !(e.order && e.order.type === 'attack')) return;
      const d = this.edgeDist(u, e);
      if (d <= bd) { bd = d; best = e; }
    });
    return best;
  }
  // Step away from a danger, straight back or off to a side, then take up \"resume\" again.
  flee(u, from, resume = null) {
    if (u.def.siege) return;
    const away = Math.atan2(u.y - from.y, u.x - from.x);
    for (const turn of [0, 0.8, -0.8, 1.6, -1.6]) {
      const x = clamp(u.x + Math.cos(away + turn) * EVADE_STEP * TILE, 4, this.map.w * TILE - 4);
      const y = clamp(u.y + Math.sin(away + turn) * EVADE_STEP * TILE, 4, this.map.h * TILE - 4);
      if (!Pathfinder.passable(this.map, Math.floor(x / TILE), Math.floor(y / TILE)) || dist(x, y, u.x, u.y) < 2 * TILE) continue;
      this.setOrder(u, { type: 'move', x, y, resume });
      return;
    }
  }
  // What a unit does when an enemy strikes it, going by its attack mode.
  struck(u, attacker) {
    if (u.def.siege || u.inside || attacker.dead || attacker.x === undefined) return;
    const o = u.order, working = !!o && (o.type === 'gather' || o.type === 'return' || o.type === 'build' || o.type === 'haul' || o.type === 'heal');
    const stance = this.stanceOf(u);
    if (stance === 'evasive') {
      if (!o || working) this.flee(u, attacker, o);
      return;
    }
    if (u.def.horse || u.def.heal || attacker.entity !== 'unit') return;
    const free = !o || (o.type === 'move' && this.players[u.owner].ai);
    // Villagers carry on working unless they are told to be aggressive.
    if (u.def.worker ? stance !== 'aggressive' || !(free || working) : !free) return;
    const auto = this.chaseFrom(u);
    // Go after whoever is doing the hurting, even from a little further off, but no more than that.
    if (stance === 'cautious') auto.leash = Math.max(auto.leash, Math.min(this.edgeDist(u, attacker) + 2 * TILE, (u.def.sight + 4) * TILE));
    this.setOrder(u, { type: 'attack', target: attacker, auto, resume: u.def.worker && working ? o : undefined });
  }
  cmdStance(units, stance) {
    if (!Object.hasOwn(STANCES, stance)) return;
    for (const u of this.withSquads(units)) {
      u.stance = stance;
      u.scanT = 0;
      const o = u.order;
      if (!o || o.type !== 'attack' || !(o.auto || o.resume)) continue;
      // Break off, or rein in, a fight the unit had picked for itself.
      if (stance === 'evasive') this.setOrder(u, o.resume || null);
      else if (o.auto) o.auto.leash = this.chaseFrom(u).leash;
    }
  }

  // ---------- healing ----------
  // Priests heal wounded people and horses of their own side and their allies', never themselves.
  canHeal(u, t) {
    return !!u && !!u.def.heal && !!t && t !== u && t.entity === 'unit' && !t.dead && !t.inside && !t.def.siege &&
      t.hp < t.maxHp && this.isAlly(u.owner, t.owner);
  }
  cmdHeal(units, target) {
    for (const u of this.withoutCrew(units)) if (this.canHeal(u, target)) this.setOrder(u, { type: 'heal', target });
  }
  // The closest wounded one a priest can see (one nobody is healing yet counts as closer).
  findWounded(u) {
    let best = null, bestScore = Infinity;
    const radius = u.def.sight * TILE;
    this.forEntitiesNear(u.x, u.y, radius + TILE, (e) => {
      if (!this.canHeal(u, e)) return;
      const d = this.edgeDist(u, e);
      if (d > radius) return;
      const score = d + (this.time - (e.healedAt ?? -99) < 0.2 ? 3 * TILE : 0);
      if (score < bestScore) { bestScore = score; best = e; }
    });
    return best;
  }
  doHeal(u, o, dt) {
    const t = o.target;
    if (!this.canHeal(u, t)) {
      if (o.resume) this.setOrder(u, o.resume); else { u.order = null; u.scanT = 0; }
      return;
    }
    if (this.edgeDist(u, t) <= u.def.heal.range * TILE) {
      u.path = [];
      u.stuck = 0;
      u.working = true;
      u.facing = t.x < u.x ? -1 : 1;
      t.hp = Math.min(t.maxHp, t.hp + u.def.heal.rate * dt);
      t.healedAt = this.time;
      return;
    }
    u.repathT -= dt;
    if (!u.path.length || u.repathT <= 0) {
      u.repathT = 0.8;
      this.pathToEntity(u, t);
      if (!u.path.length && (u.stuck = (u.stuck || 0) + 1) > 6) { u.order = null; return; }
    }
    this.follow(u, dt);
  }

  // Nearest enemy unit (preferring armed ones) or building within radius.
  findEnemy(u, radius, includeBuildings = true) {
    let best = null, bestScore = Infinity;
    this.forEntitiesNear(u.x, u.y, radius + 3 * TILE, (e) => {
      if (e.dead || !this.isEnemy(u.owner, e.owner)) return;
      if (e.entity === 'building' && !includeBuildings) return;
      const d = this.edgeDist(u, e);
      if (d > radius || this.tooClose(u, e, d)) return;
      let score = d;
      if (e.entity === 'building') score += 6 * TILE;
      else if (e.def.worker) score += 2 * TILE;
      if (score < bestScore) { bestScore = score; best = e; }
    });
    return best;
  }

  doAttack(u, o, dt) {
    const t = o.target;
    if (!t || t.dead || t.inside || (t.owner !== undefined && !this.isEnemy(u.owner, t.owner)) || (t.entity === 'node' && !(t.hp > 0))) {
      if (o.resume) { this.setOrder(u, o.resume); return; }
      // Look for the next enemy nearby before giving up.
      const stance = this.stanceOf(u);
      const radius = stance === 'aggressive' || o.auto ? this.engageRadius(u) : stance === 'evasive' ? 0 : u.def.sight;
      const next = radius && this.findEnemy(u, radius * TILE);
      if (next && (!u.def.worker || stance === 'aggressive')) {
        o.target = next; u.path = [];
        // What he goes for next was not ordered, so he does not follow it to the ends of the earth.
        if (!o.auto) o.auto = this.chaseFrom(u);
        return;
      }
      if (o.auto) { this.setOrder(u, { type: 'move', x: o.auto.x, y: o.auto.y }); return; }
      u.order = null;
      return;
    }
    // Auto-acquired targets are not chased forever.
    if (o.auto && dist(u.x, u.y, o.auto.x, o.auto.y) > (o.auto.leash || (u.def.sight + 4) * TILE)) {
      this.setOrder(u, o.resume || { type: 'move', x: o.auto.x, y: o.auto.y });
      return;
    }
    const range = u.def.range * TILE + 4;
    const d = this.edgeDist(u, t);
    // A grazing animal stops once its attacker comes near.
    if (t.entity === 'node' && d < Math.max(range, DEER.wary)) t.heldUntil = this.time + 2;
    if (this.tooClose(u, t, d)) {
      // A catapult cannot hit what stands at its feet: pick something further off, or wait.
      const next = this.findEnemy(u, u.def.range * TILE);
      if (next) { o.target = next; u.path = []; } else u.order = null;
      return;
    }
    if (d <= range) {
      u.path = [];
      u.facing = t.x < u.x ? -1 : 1;
      // A siege engine turns to its target and sets up before it shoots.
      if (u.def.siege) this.turnEngine(u, Math.atan2(t.y - u.y, t.x - u.x), dt);
      if (u.def.siege && u.mode !== 'attack') { this.siegeMode(u, 'attack'); return; }
      if (u.cooldown <= 0) {
        u.cooldown = u.def.cooldown;
        u.attackAnim = u.def.siege ? 0.6 : 0.25;
        if (u.def.splash) this.fireStone(u, t);
        else if (u.def.projectile) this.fireArrow(u, t, this.damage(u.def, t, u), u.owner);
        else this.applyDamage(u, t, this.damage(u.def, t, u));
      }
      return;
    }
    // A set-up engine does not pack up to chase what it spotted by itself.
    if (u.def.siege && u.mode === 'attack' && o.auto) { u.order = null; return; }
    u.repathT -= dt;
    if (t.entity === 'unit' && d < 1.5 * TILE && this.stepToward(u, t.x, t.y, dt)) return;
    // Chasing a unit far away: keep the long path instead of searching again every moment.
    if (!u.path.length || (t.entity === 'unit' && u.repathT <= 0 && d < 24 * TILE)) {
      u.repathT = 0.8;
      this.pathToEntity(u, t);
      if (!u.path.length) {
        u.stuck = (u.stuck || 0) + 1;
        if (u.stuck > 6) { u.order = null; return; }
      }
    }
    this.follow(u, dt);
  }

  // attacker (optional) is the unit striking: near a sergeant it hits harder, and a target
  // near one of its own sergeants has more armour.
  damage(def, target, attacker = null) {
    let dmg = def.atk;
    const tags = target.entity === 'unit' ? target.def.tags : target.entity === 'node' ? ['animal'] : ['building'];
    if (def.bonus) for (const tag of tags) dmg += def.bonus[tag] || 0;
    // A soldier who has not fought for a long time has forgotten some of his training.
    if (attacker && attacker.skill !== undefined) dmg *= attacker.skill;
    // Not rounded, so a small boost still counts on a weak blow (health is shown rounded up).
    if (attacker && attacker.boost) dmg += Math.max(1, dmg * AURAS[attacker.boost].atk);
    const armor = target.entity === 'building' ? this.buildingArmor(target) : target.entity === 'node' ? ANIMALS[target.kind].armor || 0 : target.def.armor || 0;
    return Math.max(1, dmg - armor - (target.boost ? AURAS[target.boost].armor : 0));
  }

  fireArrow(src, target, dmg, owner) {
    this.projectiles.push({ x: src.x, y: src.y - 10, sx: src.x, sy: src.y - 10, target, dmg, owner, src: src.id, t: 0 });
  }

  tooClose(u, e, d) { return !!u.def.minRange && e.entity === 'unit' && d < u.def.minRange * TILE; }

  // A stone flies in an arc to where the target was and hurts everything it lands among.
  fireStone(src, target) {
    const d = dist(src.x, src.y, target.x, target.y);
    this.projectiles.push({ stone: true, x: src.x, y: src.y - 8, sx: src.x, sy: src.y - 8, tx: target.x, ty: target.y, def: src.def,
      owner: src.owner, src: src.id, t: 0, dur: 0.4 + d / 260, arc: Math.min(90, 20 + d * 0.25), h: 0 });
  }
  stoneLands(p) {
    const attacker = this.byId.get(p.src) || { owner: p.owner, entity: 'projectile' };
    const r = p.def.splash * TILE;
    const hit = [];
    this.forEntitiesNear(p.tx, p.ty, r + 4 * TILE, (e) => {
      if (e.dead || !this.isEnemy(p.owner, e.owner)) return;
      if (e.entity === 'building') {
        if (p.tx >= e.x0 - 4 && p.tx <= e.x1 + 4 && p.ty >= e.y0 - 4 && p.ty <= e.y1 + 4) hit.push([e, 1]);
        return;
      }
      const d = dist(e.x, e.y, p.tx, p.ty) - e.radius;
      if (d <= 4) hit.push([e, 1]); else if (d <= r) hit.push([e, 0.5]);
    });
    for (const n of this.herd()) {
      if (n.dead || !this.alive(n)) continue;
      const d = dist(n.x, n.y, p.tx, p.ty) - (n.kind === 'elephant' ? 15 : 8);
      if (d <= r) hit.push([n, d <= 4 ? 1 : 0.5]);
    }
    for (const [e, k] of hit) this.applyDamage(attacker, e, Math.max(1, Math.round(this.damage(p.def, e) * k)));
    this.events.push({ type: 'impact', x: p.tx, y: p.ty });
  }

  updateProjectiles(dt) {
    for (const p of this.projectiles) {
      if (p.stone) {
        p.t += dt;
        const k = Math.min(1, p.t / p.dur);
        p.x = p.sx + (p.tx - p.sx) * k;
        p.y = p.sy + (p.ty - p.sy) * k;
        p.h = Math.sin(k * Math.PI) * p.arc;
        if (k >= 1) { p.done = true; this.stoneLands(p); }
        continue;
      }
      const t = p.target;
      if (t.dead || t.inside) { p.done = true; continue; }
      const dx = t.x - p.x, dy = t.y - 6 - p.y, d = Math.hypot(dx, dy), step = 380 * dt;
      p.t += dt;
      if (d <= step + 4) {
        p.done = true;
        this.applyDamage(this.byId.get(p.src) || { owner: p.owner, entity: 'projectile' }, t, p.dmg);
      } else { p.x += (dx / d) * step; p.y += (dy / d) * step; }
    }
    this.projectiles = this.projectiles.filter((p) => !p.done);
  }

  applyDamage(attacker, target, amount) {
    if (target.dead) return;
    if (target.entity === 'node') { this.hurtAnimal(target, amount, attacker); return; }
    if (attacker && attacker.owner !== undefined && !this.isEnemy(attacker.owner, target.owner)) return; // e.g. an arrow at a town just taken
    target.hp -= amount;
    target.lastHit = this.time;
    // Taking or dealing a blow keeps a soldier's fighting skill from fading.
    if (target.entity === 'unit') target.fought = this.time;
    if (attacker && attacker.entity === 'unit') attacker.fought = this.time;
    const owner = this.players[target.owner];
    if (target.hp <= 0 && target.site !== undefined) { this.capture(target, attacker); return; }
    if (!owner.ai && !owner.neutral && this.time - (this.lastAlert[owner.id] ?? -99) > 15) {
      this.lastAlert[owner.id] = this.time;
      this.events.push({ type: 'alert', owner: owner.id, x: target.x, y: target.y });
    }
    if (target.hp <= 0) { this.kill(target, attacker); return; }
    if (target.entity === 'unit' && attacker && attacker.owner !== undefined) this.struck(target, attacker);
    const ai = this.ais[target.owner];
    if (ai && attacker && attacker.entity === 'unit') ai.onAttacked(target, attacker);
  }

  kill(e, killer) {
    if (e.dead) return;
    e.dead = true;
    e.hp = 0;
    const p = this.players[e.owner];
    if (e.entity === 'unit') {
      p.stats.lost++;
      this.releaseFarm(e);
      // A fallen sergeant's men carry on without him; a fallen soldier leaves a gap in the squad.
      if (e.def.sergeant) this.cmdLeaveSquad([e]); else if (e.sgt) this.leaveSquad(e);
    } else {
      for (let y = e.ty; y < e.ty + e.size; y++) for (let x = e.tx; x < e.tx + e.size; x++) {
        const i = y * this.map.w + x;
        this.occupied[i] = 0;
        if (this.map.block[i] === B_BUILDING) this.map.block[i] = B_FREE;
      }
      for (const q of e.queue) if (q.progress === 0 && !killer) refund(p.res, this.queueCost(e.owner, q));
      this.ejectRecruits(e);
      e.queue = [];
      if (e.research && !killer) refund(p.res, this.techCost(e.owner, e.research.tech));
      e.research = null;
      if (e.guest) this.ejectGuest(e);
    }
    if (killer && killer.owner !== undefined && killer.owner !== e.owner) this.players[killer.owner].stats.killed++;
    this.events.push({ type: 'death', id: e.id, owner: e.owner });
    if (e.type === 'leader' && !p.defeated && killer !== null) this.forfeit(e.owner, `${e.def.name} has fallen in battle`);
  }

  removeDead() {
    if (!this.entities.some((e) => e.dead)) return;
    for (const e of this.entities) if (e.dead) this.byId.delete(e.id);
    this.entities = this.entities.filter((e) => !e.dead);
  }

  // Soft collision between units.
  separate() {
    // A catapult, its horse and its crew stand close and do not shove each other.
    const engine = (u) => (u.def.siege ? u.id : u.order && (u.order.type === 'crew' || u.order.type === 'hitch') ? u.order.target.id : 0);
    const sameEngine = (u, v) => { const a = engine(u); return !!a && a === engine(v); };
    const units = this.entities.filter((e) => e.entity === 'unit' && !e.inside);
    // One-tile cells: two units can only touch if they are at most (16 + 16) * 0.85 px apart,
    // less than a tile, so the 3x3 cells around a unit hold everyone it can touch.
    const cell = TILE, cols = this.map.w;
    const grid = new Map();
    for (const u of units) {
      const k = Math.floor(u.y / cell) * cols + Math.floor(u.x / cell);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(u);
    }
    for (const u of units) {
      const gx = Math.floor(u.x / cell), gy = Math.floor(u.y / cell);
      for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
        const list = grid.get((gy + oy) * cols + gx + ox);
        if (!list) continue;
        for (const v of list) {
          if (v.id <= u.id || sameEngine(u, v)) continue;
          const dx = v.x - u.x, dy = v.y - u.y, d = Math.hypot(dx, dy) || 0.01;
          const min = (u.radius + v.radius) * 0.85;
          if (d >= min) continue;
          const push = Math.min(2, (min - d) * 0.5);
          const nx = dx / d, ny = dy / d;
          // Busy workers are pushed less so they keep their spot at a resource; a working
          // gatherer barely moves when someone walks past.
          const wu = u.moving ? 1 : u.working ? 0.2 : 0.5, wv = v.moving ? 1 : v.working ? 0.2 : 0.5;
          this.nudge(u, -nx * push * wu, -ny * push * wu);
          this.nudge(v, nx * push * wv, ny * push * wv);
        }
      }
    }
  }
  nudge(u, dx, dy) {
    const nx = u.x + dx, ny = u.y + dy;
    const ok = Pathfinder.passable(this.map, Math.floor(nx / TILE), Math.floor(ny / TILE));
    const inside = !Pathfinder.passable(this.map, Math.floor(u.x / TILE), Math.floor(u.y / TILE));
    if (ok || inside) { u.x = clamp(nx, 2, this.map.w * TILE - 2); u.y = clamp(ny, 2, this.map.h * TILE - 2); }
  }

  // ---------- economy ----------
  releaseFarm(u) {
    const o = u.order;
    if (o && o.type === 'gather' && o.target && o.target.entity === 'building' && o.target.worker === u.id) o.target.worker = null;
  }

  validGatherTarget(u, t) {
    if (!t || t.dead) return false;
    if (t.entity === 'node') return t.amount > 0;
    if (t.entity === 'building' && t.def.farm && t.owner === u.owner && t.complete) {
      if (!(t.food > 0) && !t.replant) return false;
      if (t.worker === null || t.worker === u.id) return true;
      const w = this.byId.get(t.worker);
      return !w || w.dead || !w.order || w.order.target !== t;
    }
    return false;
  }

  // A farm has given all its food. With Auto-replant on it is replanted for replantCost
  // (or waits until there is enough wood); otherwise the farm is gone.
  farmEmpty(b) {
    if (b.dead || b.food > 0) return;
    if (b.replant) {
      const cost = this.replantCost(b.owner), p = this.players[b.owner];
      if (canAfford(p.res, cost)) {
        pay(p.res, cost);
        b.food = this.farmFood(b.owner);
        b.waiting = false;
        this.events.push({ type: 'farm', owner: b.owner, what: 'replanted', x: b.x, y: b.y });
      } else if (!b.waiting) {
        b.waiting = true;
        this.events.push({ type: 'farm', owner: b.owner, what: 'waiting', x: b.x, y: b.y });
      }
      return;
    }
    this.events.push({ type: 'farm', owner: b.owner, what: 'died', x: b.x, y: b.y });
    this.kill(b, null);
  }

  replantCost(pid) {
    const cost = {}, full = this.buildingCost(pid, 'farm');
    for (const k in full) cost[k] = Math.round(full[k] * REPLANT_COST);
    return cost;
  }

  // Turn Auto-replant on or off for each of these farms.
  cmdReplant(farms, on) {
    for (const b of farms) {
      if (!b || b.dead || !b.def.farm) continue;
      b.replant = !!on;
      if (b.complete && !(b.food > 0)) this.farmEmpty(b);
    }
  }

  nodeKind(t) { return t.entity === 'node' ? t.kind : 'farm'; }

  // Nearest gatherable thing for a resource type.
  // A mounted villager only looks for deer to hunt, unless it is hauling.
  findGatherTarget(u, res, x = u.x, y = u.y, maxDist = 14 * TILE, huntOnly = !!u.mount) {
    let best = null, bestD = maxDist;
    forNodesNear(this.map, x, y, maxDist, (n) => {
      if (n.res !== res || n.amount <= 0 || n.badUntil > this.time || (huntOnly && !ANIMALS[n.kind]) || this.dangerous(n)) return;
      const d = Math.abs(n.x - x) + Math.abs(n.y - y);
      if (d < bestD) { bestD = d; best = n; }
    });
    if (res === 'food' && !huntOnly) {
      for (const b of this.entities) {
        if (b.entity !== 'building' || !b.def.farm || b.owner !== u.owner || !this.validGatherTarget(u, b)) continue;
        if (b.worker !== null && b.worker !== u.id) continue;
        const d = Math.abs(b.x - x) + Math.abs(b.y - y);
        if (d < bestD) { bestD = d; best = b; }
      }
    }
    return best;
  }

  findDropoff(owner, res, x, y) {
    let best = null, bestD = Infinity;
    for (const b of this.entities) {
      if (b.entity !== 'building' || b.owner !== owner || !b.complete || b.dead || !b.def.dropoff || !b.def.dropoff.includes(res)) continue;
      const d = dist(b.x, b.y, x, y);
      if (d < bestD) { bestD = d; best = b; }
    }
    return best;
  }

  doGather(u, o, dt) {
    // Riders only hunt; any other resource means getting off the horse.
    if (u.mount && o.target && !this.huntable(o.target) && this.validGatherTarget(u, o.target)) { this.cmdDismount([u]); u.order = o; }
    let t = o.target;
    if (!this.validGatherTarget(u, t)) {
      const res = t ? (t.entity === 'node' ? t.res : 'food') : u.carry.res;
      const px = t ? t.x : u.x, py = t ? t.y : u.y;
      this.releaseFarm(u);
      t = res ? this.findGatherTarget(u, res, px, py) : null;
      if (!t) {
        if (u.carry.amount > 0) this.setOrder(u, { type: 'return', next: null });
        else u.order = null;
        return;
      }
      o.target = t;
      u.path = [];
      u.stuck = 0;
    }
    const res = t.entity === 'node' ? t.res : 'food';
    if (u.carry.amount > 0 && u.carry.res !== res) { u.carry.amount = 0; }
    if (u.carry.amount >= (u.mount ? this.haulCap(u) : this.carryCap(u.owner))) {
      u.lastNode = t;
      this.releaseFarm(u);
      this.setOrder(u, { type: 'return', next: t });
      return;
    }
    const reach = t.entity === 'building' ? (u.x >= t.x0 && u.x < t.x1 && u.y >= t.y0 && u.y < t.y1) : this.edgeDist(u, t) <= INTERACT;
    if (reach) {
      u.path = [];
      if (t.entity === 'building') t.worker = u.id;
      u.facing = t.x < u.x ? -1 : 1;
      // Still alive: spear it first, the meat comes after.
      if (this.alive(t)) {
        u.working = false;
        if (u.cooldown <= 0) {
          u.cooldown = u.def.cooldown;
          u.attackAnim = 0.25;
          this.hurtAnimal(t, Math.max(1, u.def.atk + HUNT_ATK - (ANIMALS[t.kind].armor || 0)), u);
        }
        return;
      }
      u.carry.res = res;
      const amt = Math.min(this.gatherRate(u.owner, this.nodeKind(t)) * dt, t.entity === 'node' ? t.amount : t.food);
      u.carry.amount += amt;
      u.working = amt > 0; // a used-up farm waiting for wood to replant has nothing to give yet
      if (t.entity === 'node') {
        if (ANIMALS[t.kind]) t.heldUntil = this.time + 2;
        t.amount -= amt;
        this.dirtyNodes.add(t);
        if (t.amount <= 0.0001) this.depleteNode(t);
      } else {
        t.food -= amt;
        if (t.food <= 0.0001) { t.food = 0; this.farmEmpty(t); }
      }
      return;
    }
    u.working = false;
    // A deer stops grazing once a hunter comes near, so the hunter can catch up with it.
    if (t.entity === 'node' && ANIMALS[t.kind] && this.edgeDist(u, t) < DEER.wary) t.heldUntil = this.time + 2;
    if (!u.path.length) {
      if (t.entity === 'node' && this.edgeDist(u, t) < 1.5 * TILE && this.closeIn(u, t, dt)) return;
      this.pathToEntity(u, t);
      if (t.entity === 'building') { u.finalPoint = { x: t.x, y: t.y }; }
      if (!u.path.length) {
        u.stuck = (u.stuck || 0) + 1;
        if (u.stuck > 3) {
          // Nobody can reach this one for a while: try a different node of the same type.
          if (t.entity === 'node') t.badUntil = this.time + 90;
          const other = this.findGatherTarget(u, res, u.x, u.y);
          if (other && other !== t && u.stuck < 8) { o.target = other; return; }
          u.order = null;
        }
        return;
      }
    }
    this.follow(u, dt);
  }

  depleteNode(n) {
    n.amount = 0;
    n.dead = true;
    const i = n.ty * this.map.w + n.tx;
    if (this.map.block[i] === B_NODE) this.map.block[i] = B_FREE; // fish leave water behind
    this.map.nodeAt[i] = null;
    this.map.nodes = this.map.nodes.filter((m) => m !== n);
    unindexNode(this.map, n);
    this.depleted.push(n);
  }

  // ---------- wandering animals ----------
  // The animals still on the map (deer, goats, boars, elephants; dead ones drop out as they are used up).
  herd() {
    if (!this.deer) this.deer = this.map.nodes.filter((n) => ANIMALS[n.kind] && !n.dead);
    return this.deer;
  }

  // A hunter's spear, a soldier's blow or an arrow hits an animal. A strong one turns on whoever
  // hurts it; once its health is gone, the body can be gathered like a shot deer.
  hurtAnimal(n, amount, attacker) {
    if (!(n.hp > 0)) return;
    n.hp = Math.max(0, n.hp - amount);
    n.lastHit = this.time;
    n.heldUntil = this.time + 2;
    if (attacker && attacker.entity === 'unit') { n.foe = attacker.id; attacker.fought = this.time; }
    this.dirtyNodes.add(n);
    if (n.hp <= 0) this.events.push({ type: 'slain', kind: n.kind, x: n.x, y: n.y });
  }

  // Boars and elephants strike back at the hunters and soldiers next to them, one blow at a
  // time, at someone picked by chance (so a group shares the blows).
  animalsFight(dt) {
    for (const n of this.herd()) {
      const a = ANIMALS[n.kind];
      if (!a.atk || !(n.hp > 0) || n.dead) continue;
      if (n.strikeAnim > 0) n.strikeAnim -= dt;
      if (n.cd > 0) { n.cd -= dt; continue; }
      if (!(this.time - n.lastHit < 6)) continue; // left alone for a while: it calms down
      const reach = a.reach * TILE + 4, foes = [];
      this.forEntitiesNear(n.x, n.y, reach + 2 * TILE, (e) => {
        if (e.entity !== 'unit' || e.dead || e.inside) return;
        if (this.edgeDist(e, n) > reach) return;
        if ((e.order && e.order.target === n) || e.id === n.foe) foes.push(e);
      });
      if (!foes.length) continue;
      if (!this.animalRng) this.animalRng = mulberry32((this.map.seed | 0) ^ 0xe1e);
      foes.sort((p, q) => p.id - q.id); // the same pick on every machine
      const t = foes[Math.floor(this.animalRng() * foes.length)];
      n.cd = a.cooldown;
      n.strikeAnim = 0.4;
      n.facing = t.x < n.x ? -1 : 1;
      this.applyDamage(n, t, Math.max(1, a.atk - (t.def.armor || 0) - (t.boost ? AURAS[t.boost].armor : 0)));
    }
  }

  // A grazing deer may step onto open grass or dirt that nothing else stands on.
  deerCanStand(tx, ty) {
    const m = this.map;
    if (tx < 1 || ty < 1 || tx >= m.w - 1 || ty >= m.h - 1) return false;
    const i = ty * m.w + tx, t = m.terrain[i];
    if ((t !== T_GRASS && t !== T_DIRT) || m.block[i] !== B_FREE || m.nodeAt[i] || this.occupied[i]) return false;
    let unit = false;
    this.forEntitiesNear((tx + 0.5) * TILE, (ty + 0.5) * TILE, TILE, (e) => {
      if (!unit && e.entity === 'unit' && Math.floor(e.x / TILE) === tx && Math.floor(e.y / TILE) === ty) unit = true;
    });
    return !unit;
  }

  // Move a node to another tile: its blocking, its map slot and its bucket go with it.
  // Its drawn position (x, y) follows on its own (animateDeer).
  moveNode(n, tx, ty) {
    const m = this.map, i = n.ty * m.w + n.tx, j = ty * m.w + tx;
    if (m.nodeAt[i] === n) m.nodeAt[i] = null;
    if (m.block[i] === B_NODE) m.block[i] = B_FREE;
    unindexNode(m, n);
    n.tx = tx; n.ty = ty;
    m.nodeAt[j] = n;
    m.block[j] = B_NODE;
    m.cells[Math.floor(ty / NODE_CELL) * m.cellCols + Math.floor(tx / NODE_CELL)].push(n);
  }

  wanderStep(dt) {
    if (!this.deerRng) this.deerRng = mulberry32((this.map.seed | 0) ^ 0x5eed);
    const rng = this.deerRng, list = this.herd();
    let gone = false;
    for (const n of list) {
      if (n.dead) { gone = true; continue; }
      if (n.hx === undefined) { n.hx = n.tx; n.hy = n.ty; n.restT = rng() * DEER.rest[1]; }
      // Shot (some meat taken), hurt, or a hunter close by: it stays put.
      if (n.amount < (n.full || NODE_AMOUNT[n.kind]) || n.hp < n.maxHp || n.heldUntil > this.time) continue;
      if (n.x !== (n.tx + 0.5) * TILE || n.y !== (n.ty + 0.5) * TILE) continue; // still walking
      n.restT -= dt;
      if (n.restT > 0) continue;
      n.restT = DEER.rest[0] + rng() * (DEER.rest[1] - DEER.rest[0]);
      const far = Math.max(Math.abs(n.tx - n.hx), Math.abs(n.ty - n.hy)) >= DEER.roam;
      for (let k = 0; k < 3; k++) {
        const d = Math.floor(rng() * 8), dx = [1, 1, 0, -1, -1, -1, 0, 1][d], dy = [0, 1, 1, 1, 0, -1, -1, -1][d];
        const tx = n.tx + dx, ty = n.ty + dy;
        // Far from home, only steps that lead back count.
        if (far && Math.max(Math.abs(tx - n.hx), Math.abs(ty - n.hy)) >= Math.max(Math.abs(n.tx - n.hx), Math.abs(n.ty - n.hy))) continue;
        if (Math.max(Math.abs(tx - n.hx), Math.abs(ty - n.hy)) > DEER.roam) continue;
        if (!this.deerCanStand(tx, ty)) continue;
        this.moveNode(n, tx, ty);
        this.movedDeer.add(n);
        break;
      }
    }
    if (gone) this.deer = list.filter((n) => !n.dead);
  }

  // Walk each deer's drawn position toward the middle of its tile (also run by network clients).
  animateDeer(dt) {
    for (const n of this.herd()) {
      const step = DEER.speed * ANIMALS[n.kind].speed * dt;
      const px = (n.tx + 0.5) * TILE, py = (n.ty + 0.5) * TILE, dx = px - n.x, dy = py - n.y;
      if (!dx && !dy) { n.walking = false; continue; }
      const d = Math.hypot(dx, dy);
      if (d <= step) { n.x = px; n.y = py; } else { n.x += (dx / d) * step; n.y += (dy / d) * step; }
      if (Math.abs(dx) > 0.5) n.facing = dx < 0 ? -1 : 1;
      n.walking = true;
      n.walkAnim = (n.walkAnim || 0) + dt;
    }
  }

  doReturn(u, o, dt) {
    if (!u.carry.amount) { this.afterDropoff(u, o); return; }
    let d = o.dropoff;
    if (!d || d.dead) {
      d = o.dropoff = this.findDropoff(u.owner, u.carry.res, u.x, u.y);
      u.path = [];
      if (!d) { u.order = null; return; }
    }
    if (this.edgeDist(u, d) <= INTERACT) {
      const p = this.players[u.owner];
      p.res[u.carry.res] += u.carry.amount;
      p.stats.gathered += u.carry.amount;
      u.carry.amount = 0;
      this.afterDropoff(u, o);
      return;
    }
    if (!u.path.length) {
      if (this.edgeDist(u, d) < 1.5 * TILE && this.closeIn(u, d, dt)) return;
      this.pathToEntity(u, d);
      if (!u.path.length) {
        u.stuck = (u.stuck || 0) + 1;
        if (u.stuck > 5) { o.dropoff = null; u.order = null; }
        return;
      }
    }
    this.follow(u, dt);
  }

  afterDropoff(u, o) {
    if (u.mount && o.haul) {
      const next = o.next && !o.next.dead && (o.next.entity !== 'node' || o.next.amount > 0) ? o.next : null;
      if (next) this.setOrder(u, { type: 'haul', target: next });
      else u.order = null;
      return;
    }
    const next = o.next && this.validGatherTarget(u, o.next) ? o.next : this.findGatherTarget(u, u.carry.res || (o.next && o.next.res) || 'food', o.next ? o.next.x : u.x, o.next ? o.next.y : u.y);
    if (next) this.setOrder(u, { type: 'gather', target: next });
    else u.order = null;
  }

  doBuild(u, o, dt) {
    if (u.mount) { u.order = null; return; }
    const b = o.target;
    if (!b || b.dead || (b.complete && b.hp >= b.maxHp)) {
      if (b && !b.dead && b.complete) this.afterBuild(u, b);
      else u.order = null;
      return;
    }
    if (this.edgeDist(u, b) <= INTERACT || (b.def.walkable && u.x >= b.x0 && u.x < b.x1 && u.y >= b.y0 && u.y < b.y1)) {
      u.path = [];
      u.working = true;
      u.facing = b.x < u.x ? -1 : 1;
      if (!b.complete) {
        const t = this.buildTime(b.owner, b.type) / this.buildingTech(b.owner).buildSpeed;
        b.progress += dt / t;
        b.hp = Math.min(b.maxHp, b.hp + (b.maxHp * 0.9 * dt) / t);
        if (b.progress >= 1) {
          b.progress = 1;
          b.complete = true;
          this.players[b.owner].stats.built++;
          this.events.push({ type: 'built', owner: b.owner, btype: b.type });
        }
      } else {
        // Repairing: pay for each bit of health; with too little in the stockpile, wait for it.
        const heal = Math.min(b.maxHp - b.hp, REPAIR_RATE * dt);
        const cost = this.repairCost(b, heal), res = this.players[b.owner].res;
        if (!canAfford(res, cost)) { u.working = false; return; }
        pay(res, cost);
        b.hp += heal;
      }
      return;
    }
    u.working = false;
    u.repathT -= dt;
    if (!u.path.length) {
      if (this.edgeDist(u, b) < 1.5 * TILE && this.closeIn(u, b, dt)) return;
      // A failed search is costly, so after one wait a moment before trying again.
      if (u.repathT > 0) return;
      this.pathToEntity(u, b);
      if (!u.path.length) {
        u.repathT = 0.8;
        u.stuck = (u.stuck || 0) + 1;
        if (u.stuck > 5) u.order = null;
        return;
      }
    }
    this.follow(u, dt);
  }

  // What a peasant does after finishing a building.
  afterBuild(u, b) {
    let want = { farm: 'food', mill: 'food', lumbercamp: 'wood' }[b.type];
    if (b.type === 'miningcamp') {
      // Mine whatever lies closest to the new camp.
      let bestD = Infinity;
      forNodesNear(this.map, b.x, b.y, 10 * TILE, (n) => {
        const d = dist(n.x, n.y, b.x, b.y);
        if (MINERALS.includes(n.res) && d < bestD) { bestD = d; want = n.res; }
      });
    }
    if (b.type === 'farm' && this.validGatherTarget(u, b)) { this.setOrder(u, { type: 'gather', target: b }); return; }
    // Help with another nearby foundation first.
    const other = this.entities.find((e) => e.entity === 'building' && e.owner === u.owner && !e.complete && !e.dead && dist(e.x, e.y, u.x, u.y) < 8 * TILE);
    if (other) { this.setOrder(u, { type: 'build', target: other }); return; }
    if (want) {
      const t = this.findGatherTarget(u, want, b.x, b.y, 10 * TILE);
      if (t) { this.setOrder(u, { type: 'gather', target: t }); return; }
    }
    u.order = null;
  }

  // ---------- buildings ----------
  updateBuilding(b, dt) {
    if (!b.complete) return;
    if (b.def.upgrade) this.updateUpgrade(b, dt);
    if (b.def.farm && b.waiting) this.farmEmpty(b);
    if (b.research) {
      const r = b.research;
      r.progress += dt / TECHS[r.tech].time;
      if (r.progress >= 1) {
        b.research = null;
        this.finishTech(b.owner, r.tech);
      }
    }
    if (b.queue.length) {
      const q = b.queue[0];
      const p = this.players[b.owner];
      const horse = UNITS[q.type].siege; // no population of its own
      let go = true;
      if (b.def.staff) {
        // A Stable or Siege Workshop works only with its workers inside.
        this.pruneStaff(b);
        if (b.staff.length < b.def.staff) go = false;
      }
      if (!go) b.blocked = 'staff';
      else if (q.progress === 0 && b.def.enlist) {
        // A barracks soldier is trained from a man waiting inside; he already counts as population.
        go = this.takeRecruit(b);
        if (go) q.man = true;
        b.blocked = go ? false : 'men';
      } else if (q.progress === 0 && !horse && p.pop >= p.popCap) { go = false; b.blocked = true; }
      if (go) {
        if (q.progress === 0 && !horse && !q.man) p.pop++;
        b.blocked = false;
        q.progress += dt / this.unitDef(b.owner, q.type).time;
        if (q.progress >= 1) {
          b.queue.shift();
          this.spawnFrom(b, q.type, q);
        }
      }
    }
    const atk = b.def.attack && this.buildingAttack(b);
    if (atk) {
      b.cooldown -= dt;
      if (b.cooldown <= 0) {
        b.cooldown = 0.4;
        let best = null, bestD = atk.range * TILE;
        this.forEntitiesNear(b.x, b.y, (atk.range + b.size / 2 + 1) * TILE, (e) => {
          if (e.entity !== 'unit' || e.dead || !this.isEnemy(b.owner, e.owner)) return;
          const dx = Math.max(b.x0 - e.x, 0, e.x - b.x1), dy = Math.max(b.y0 - e.y, 0, e.y - b.y1);
          const d = Math.hypot(dx, dy);
          if (d < bestD) { bestD = d; best = e; }
        });
        if (best) {
          b.cooldown = atk.cooldown;
          const dmg = Math.max(1, atk.atk - (best.def.armor || 0));
          const arrows = atk.arrows + (b.guest ? SHELTER_ARROWS : 0);
          for (let i = 0; i < arrows; i++) {
            this.fireArrow({ x: b.x + (i - (arrows - 1) / 2) * 16, y: b.y - b.size * 6, id: b.id }, best, dmg, b.owner);
          }
        }
      }
    }
  }

  finishTech(pid, tech) {
    this.players[pid].techs[tech] = true;
    // Speed techs change unit stats: rebuild this player's cached definitions.
    for (const k of [...this.defCache.keys()]) if (k.startsWith(pid + ':')) this.defCache.delete(k);
    for (const u of this.entities) if (u.entity === 'unit' && u.owner === pid) u.def = this.unitDef(pid, u.type, u.mount);
    this.refreshBuildingHp(pid);
    this.events.push({ type: 'researched', owner: pid, tech });
  }

  // A free horse of the building's owner at its rally point, if any.
  rallyHorse(b) {
    const rt = b.rally.target;
    const free = (h) => !h.dead && h.def.horse && h.owner === b.owner &&
      !this.entities.some((e) => e.entity === 'unit' && !e.dead && e.order && e.order.type === 'mount' && e.order.target === h);
    if (rt && free(rt)) return rt;
    if (!rt.def || !rt.def.horse) return null;
    let best = null, bd = 4 * TILE;
    for (const e of this.entities) {
      if (e.entity !== 'unit' || !e.def.horse || !free(e)) continue;
      const d = dist(e.x, e.y, b.rally.x, b.rally.y);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  spawnFrom(b, type, q = null) {
    const p = this.players[b.owner];
    const rx = b.rally ? b.rally.x : b.x - TILE, ry = b.rally ? b.rally.y : b.y1 + TILE;
    const t = this.freeTileNear(b, rx, ry) || [b.tx - 1, b.ty + b.size];
    const u = this.addUnit(b.owner, type, (t[0] + 0.5) * TILE, (t[1] + 0.5) * TILE);
    if (u.def.worker && q && q.female !== undefined) u.female = q.female;
    p.stats.trained++;
    // A rally point on a horse puts the new soldier straight in the saddle: the next one takes
    // the next free horse waiting there.
    const horse = b.rally && b.rally.target && b.rally.target.entity === 'unit' && !u.def.worker && this.canMount(u) && this.rallyHorse(b);
    if (horse) this.setOrder(u, { type: 'mount', target: horse });
    else if (b.rally) {
      const rt = b.rally.target;
      if (rt && !rt.dead && u.def.worker && (rt.entity === 'node' || (rt.entity === 'building' && rt.owner === b.owner))) {
        this.cmdSmart(b.owner, [u], b.rally.x, b.rally.y, rt);
      } else this.setOrder(u, { type: 'move', x: b.rally.x, y: b.rally.y });
    }
    this.events.push({ type: 'trained', owner: u.owner, utype: u.type });
    return u;
  }

  // ---------- vision & victory ----------
  computeVision() {
    this.visionVersion = (this.visionVersion || 0) + 1;
    const human = this.viewer;
    if (human < 0 || this.fog === 'reveal') { this.visible.fill(1); this.explored.fill(1); return; }
    this.visible.fill(0);
    // In total darkness nothing is remembered: only what is in sight right now counts as known.
    if (this.fog === 'dark') this.explored.fill(0);
    for (const e of this.entities) {
      if (e.dead || !this.isAlly(e.owner, human)) continue;
      const r = e.def.sight + (e.entity === 'building' ? e.size / 2 : 0);
      const cx = e.x / TILE, cy = e.y / TILE;
      const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(this.map.w - 1, Math.ceil(cx - 1 + r));
      const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(this.map.h - 1, Math.ceil(cy - 1 + r));
      const r2 = r * r;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
        if (dx * dx + dy * dy <= r2) { const i = y * this.map.w + x; this.visible[i] = 1; this.explored[i] = 1; }
      }
    }
    // A town in sight shows who holds it, and is remembered that way.
    // A town of ours that fell is news too, seen or not.
    if (this.siteKnown) for (const s of this.map.sites) {
      if (this.visible[s.y * this.map.w + s.x] || this.viewerAlly(this.siteKnown[s.id])) this.siteKnown[s.id] = this.provinceOwner(s.id);
    }
  }

  isVisible(e) {
    if (e.inside) return false;
    const i = Math.floor(e.y / TILE) * this.map.w + Math.floor(e.x / TILE);
    return this.visible[i] === 1;
  }

  // A player is out when their leader dies (see kill) or nothing of theirs is left standing.
  checkVictory() {
    for (const p of this.players) {
      if (p.defeated || p.neutral) continue;
      if (!this.entities.some((e) => e.owner === p.id && !e.dead)) this.forfeit(p.id, `${this.realmName(p.id)} has been wiped out`);
    }
    this.checkTeams();
  }

  // The game ends once every surviving player is on one team.
  checkTeams(reason) {
    if (this.over) return;
    const left = this.players.filter((p) => !p.defeated && !p.neutral);
    if (new Set(left.map((p) => p.team)).size <= 1) {
      this.over = { winner: left.length ? left[0].id : -1, team: left.length ? left[0].team : null, time: this.time, reason };
    }
  }

  forfeit(pid, reason) {
    const p = this.players[pid];
    if (p.defeated) return;
    p.defeated = true;
    p.defeatReason = reason;
    // A fallen realm crumbles: everything it still owns is gone, and its towns go back to the Free Lords.
    for (const e of this.entities) {
      if (e.owner !== pid || e.dead) continue;
      if (e.site !== undefined) this.capture(e, null);
      else this.kill(e, null);
    }
    this.events.push({ type: 'defeated', player: pid, reason });
    this.checkTeams(reason);
  }
}
