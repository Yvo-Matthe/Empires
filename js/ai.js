'use strict';
// A scripted opponent: grows an economy, builds an army and attacks in waves.

// How long (seconds) the computer saves up for one unlock research before other research may go first.
const UNLOCK_SAVE = 180;

// The computer's road to the University, catapults and the Castle, in order. Each think it works on
// the first step it can take now and puts the resources for it aside (see techPlan).
const TECH_PATH = [
  { build: 'blacksmith' }, { smith: true }, { tech: 'scholarship' }, { build: 'university' }, { tech: 'siegecraft' },
  { tech: 'husbandry' }, { build: 'stable' }, { build: 'siegeworkshop' }, { tech: 'catapults' },
  { tech: 'horsebreeding' }, { tech: 'warhorses' }, { unit: 'catapult' }, { tech: 'theology' }, { build: 'church' },
  { tech: 'fortifications' }, { build: 'castle' },
];
// A step it still can't pay for after this long is set aside for a while, so the others move on.
const STEP_WAIT = 300, STEP_PAUSE = 180;

class AIController {
  constructor(game, pid) {
    this.g = game;
    this.pid = pid;
    this.timer = 1 + pid * 0.37;
    this.diff = game.difficulty;
    this.waveSize = this.diff.waveStart;
    this.nextAttack = this.diff.firstAttack;
    this.alarm = null;
    this.wave = new Set();
    // Enemy players this AI has found (seen, or been attacked by), and free towns it has seen.
    // Hard knows where everyone is from the start.
    this.found = new Set();
    this.foundTowns = new Set();
    this.scoutId = 0;
    this.scoutGoals = null;
    this.nextScout = 60;
    this.rng = mulberry32(game.seed * 31 + pid);
  }

  update(dt) {
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 1;
    this.think();
  }

  onAttacked(target, attacker) {
    const home = this.home();
    if (!home) return;
    if (attacker && attacker.owner !== undefined && !this.g.players[attacker.owner].neutral) this.found.add(attacker.owner);
    // Only raise the alarm for fights near our base.
    if (dist(target.x, target.y, home.x, home.y) < 22 * TILE) this.alarm = { time: this.g.time, attacker };
  }

  home() {
    return this.g.entities.find((e) => e.owner === this.pid && e.entity === 'building' && e.type === 'towncenter') ||
      this.g.entities.find((e) => e.owner === this.pid && e.entity === 'building');
  }

  think() {
    const g = this.g, pid = this.pid, p = g.players[pid];
    if (p.defeated) return;
    const mine = g.entities.filter((e) => e.owner === pid && !e.dead);
    const units = mine.filter((e) => e.entity === 'unit');
    // Men inside a Barracks or on their way to enlist, and villagers working in a Stable or
    // Siege Workshop (or on their way there), are no longer part of the gathering workforce.
    const peasants = units.filter((u) => u.def.worker && !u.inside && !(u.order && (u.order.type === 'enlist' || u.order.type === 'staff')));
    // Soldiers crewing a catapult follow it, so they get no orders of their own.
    // Soldiers retraining (inside or on their way) rejoin the army once they come out.
    let army = units.filter((u) => !u.def.worker && !u.def.horse && u.type !== 'leader' && !u.inside && !(u.order && (u.order.type === 'crew' || u.order.type === 'drill' || u.order.type === 'discharge')));
    const leader = units.find((u) => u.type === 'leader');
    const blds = mine.filter((e) => e.entity === 'building');
    if (g.battle) { this.battleThink(army, leader); return; }
    const home = this.home();
    if (!home) return;
    const scout = this.scoutId && g.byId.get(this.scoutId);
    if (scout && !scout.dead) army = army.filter((u) => u !== scout);
    this.ctx = { p, peasants, army, blds, home, mine };
    this.discover();
    this.scout(scout);

    this.guardLeader(leader, home);
    this.techPlan();
    this.trainPeasants();
    this.ensureBuilders();
    this.staffBuildings();
    this.upgradeHouses();
    this.planBuildings();
    this.assignIdle();
    this.research();
    this.haulers();
    this.warhorses();
    this.trade();
    this.trainArmy();
    this.crewSiege();
    this.useArmy();
  }

  // Battle mode: advance on the enemy army, keeping the leader a little behind the line.
  battleThink(army, leader) {
    const g = this.g;
    const foes = g.entities.filter((e) => e.entity === 'unit' && !e.dead && g.isEnemy(this.pid, e.owner));
    if (!foes.length) return;
    const near = (from) => foes.reduce((b, e) => (dist(e.x, e.y, from.x, from.y) < dist(b.x, b.y, from.x, from.y) ? e : b));
    const idle = army.filter((u) => !u.order);
    if (idle.length) {
      const t = near(idle[0]);
      g.cmdMove(idle, t.x, t.y, true);
    }
    if (leader && (!leader.order || leader.order.type === 'move')) {
      const threat = near(leader);
      if (!army.length || dist(threat.x, threat.y, leader.x, leader.y) < 4 * TILE) {
        if (!leader.order) g.cmdAttack([leader], threat);
      } else if (this.rng() < 0.3) {
        const cx = army.reduce((s, u) => s + u.x, 0) / army.length, cy = army.reduce((s, u) => s + u.y, 0) / army.length;
        const a = Math.atan2(cy - threat.y, cx - threat.x);
        g.cmdMove([leader], cx + Math.cos(a) * 3 * TILE, cy + Math.sin(a) * 3 * TILE);
      }
    }
  }

  // The AI keeps its leader safe behind its Town Center, and shelters inside its Town Center or
  // Castle when enemies come close or the leader is badly hurt. Once all is quiet again, out they come.
  guardLeader(leader, home) {
    if (!leader) return;
    const g = this.g;
    const danger = this.leaderInDanger(leader);
    if (danger) this.lastDanger = g.time;
    if (leader.inside) {
      const quiet = g.time - (this.lastDanger ?? -99) > 20;
      if (quiet && leader.hp >= leader.maxHp * 0.9) g.cmdLeave(g.byId.get(leader.inside));
      return;
    }
    if (danger || leader.hp < leader.maxHp * 0.4) {
      if (leader.order && leader.order.type === 'shelter') return;
      const refuge = g.nearestShelter(leader);
      if (refuge && dist(refuge.x, refuge.y, leader.x, leader.y) < 30 * TILE) { g.cmdShelter([leader], refuge); return; }
    }
    if (leader.order) return;
    const enemy = this.enemyStart();
    const a = Math.atan2(enemy.y * TILE - home.y, enemy.x * TILE - home.x) + Math.PI;
    const x = home.x + Math.cos(a) * 4 * TILE, y = home.y + Math.sin(a) * 4 * TILE;
    if (dist(leader.x, leader.y, x, y) > 3 * TILE) this.g.cmdMove([leader], x, y);
  }

  // Several armed enemies close to the leader (or to wherever the leader shelters).
  leaderInDanger(leader) {
    const g = this.g, r = 10 * TILE;
    let n = 0;
    g.forEntitiesNear(leader.x, leader.y, r, (e) => {
      if (e.entity === 'unit' && !e.dead && !e.def.worker && !e.def.horse && g.isEnemy(this.pid, e.owner) &&
          dist(e.x, e.y, leader.x, leader.y) < r) n++;
    });
    return n >= 3;
  }

  count(type, completeOnly = false) {
    return this.ctx.blds.filter((b) => b.type === type && (!completeOnly || b.complete)).length;
  }

  // Lumberjacks it takes to pay for replanting farms that are being worked.
  replantWorkers(farms) {
    const g = this.g;
    const woodPerFood = (g.replantCost(this.pid).wood || 0) / g.farmFood(this.pid);
    return farms * woodPerFood * g.gatherRate(this.pid, 'farm') / g.gatherRate(this.pid, 'tree');
  }

  trainPeasants() {
    const { peasants, blds } = this.ctx;
    const queued = blds.reduce((s, b) => s + b.queue.filter((q) => q.type === 'peasant').length, 0);
    // Extra villagers cut the wood that keeps the farms replanted.
    const extra = Math.ceil(this.replantWorkers(blds.filter((b) => b.type === 'farm' && b.complete).length));
    if (peasants.length + queued >= this.diff.workers + extra) return;
    // Saving food for an unlock research: with most of the workforce there, new men (who would only
    // enlist) wait until it is paid for.
    const food = Math.max(this.unlockFood || 0, this.hold.food || 0);
    if (food && peasants.length >= this.diff.workers * 0.8 && this.ctx.p.res.food < food + 60) return;
    // As many men as women at first; once there is a Barracks, two men for every woman,
    // because men enlist there.
    const ratio = blds.some((b) => b.def.enlist && b.complete) ? 2 : 1;
    let men = peasants.filter((u) => !u.female).length + blds.reduce((s, b) => s + b.queue.filter((q) => q.female === false).length, 0);
    let women = peasants.length - peasants.filter((u) => !u.female).length + blds.reduce((s, b) => s + b.queue.filter((q) => q.female === true).length, 0);
    for (const tc of blds) {
      if (tc.type !== 'towncenter' || !tc.complete || tc.queue.length >= 2) continue;
      const female = women * ratio < men;
      if (this.g.cmdTrain(tc, 'peasant', female).ok) { if (female) women++; else men++; }
    }
  }

  // Work on the next step of TECH_PATH: research it or (planBuildings) build it when it can be paid,
  // and until then hold its price back from everything that can wait (this.hold).
  techPlan() {
    const g = this.g, { p, blds, peasants, army } = this.ctx, t = g.time;
    this.step = null;
    this.hold = {};
    this.lack = [];
    if (t < this.diff.techStart || peasants.length < this.diff.workers * 0.5) return;
    this.waiting = this.waiting || {};
    for (const s of TECH_PATH) {
      const key = s.build || s.tech || s.unit || 'smith';
      const w = this.waiting[key] || (this.waiting[key] = { since: 0, pause: 0 });
      if (t < w.pause) continue;
      let cost, building, tech, yard;
      if (s.build) {
        if (this.count(s.build) || !g.buildingUnlocked(this.pid, s.build)) continue;
        cost = g.buildingCost(this.pid, s.build);
      } else if (s.unit) {
        yard = blds.find((b) => b.complete && g.trainable(b).includes(s.unit));
        // Only the first one is part of the road; trainArmy replaces losses.
        if (!yard || !g.unitUnlocked(this.pid, s.unit) || this.made || yard.queue.length) continue;
        cost = g.unitDef(this.pid, s.unit).cost;
      } else {
        if (s.smith && g.researchDone(this.pid, 'blacksmith') >= UNIVERSITY_NEEDS) continue;
        for (const b of blds) {
          if (!b.complete || b.research) continue;
          const open = g.researchable(b).filter((k) => (s.smith ? b.type === 'blacksmith' && k !== 'scholarship' : k === s.tech));
          // At the Blacksmith the cheapest research will do.
          const price = (k) => Object.values(g.techCost(this.pid, k)).reduce((a, v) => a + v, 0);
          if (open.length) { tech = open.sort((a, b2) => price(a) - price(b2))[0]; building = b; break; }
        }
        if (!tech) continue;
        cost = g.techCost(this.pid, tech);
      }
      if (!w.since) w.since = t;
      if (canAfford(p.res, cost)) {
        w.since = 0;
        if (tech) { g.cmdResearch(building, tech); return; }
        // Ordered here, not in trainArmy, so that a full army does not block the road. If the yard
        // can't take the order yet, carry on with the next step.
        if (yard) {
          if (g.cmdTrain(yard, s.unit).ok) { this.made = true; return; }
          continue;
        }
      } else if (t - w.since > STEP_WAIT) {
        w.since = 0;
        w.pause = t + STEP_PAUSE;
        continue;
      }
      this.step = { ...s, cost };
      this.lack = RESOURCES.filter((r) => p.res[r] < (cost[r] || 0));
      // Hold the price back, but never while under attack, and for a dear step (the Castle) only
      // once there is a guard at home.
      const attacked = this.alarm && t - this.alarm.time < 30;
      const cheap = RESOURCES.reduce((sum, r) => sum + (cost[r] || 0), 0) <= 450;
      if (!attacked && (cheap || army.length >= this.diff.guard)) this.hold = cost;
      return;
    }
  }

  // Can this be paid without touching what is put aside for the next step?
  canSpare(cost, extra = {}) {
    return RESOURCES.every((r) => !cost[r] || this.ctx.p.res[r] - cost[r] >= (this.hold[r] || 0) + (extra[r] || 0));
  }

  // Every foundation should have someone working on it.
  ensureBuilders() {
    const { peasants, blds } = this.ctx;
    for (const b of blds) {
      if (b.complete && b.hp >= b.maxHp * 0.6) continue;
      // Repairs cost resources; don't tie villagers up waiting for what we don't have.
      if (b.complete && !canAfford(this.ctx.p.res, this.g.repairCost(b, b.maxHp * 0.1))) continue;
      const working = peasants.filter((u) => u.order && u.order.type === 'build' && u.order.target === b).length;
      const want = b.complete ? 1 : b.size >= 3 ? 2 : 1;
      if (working >= want) continue;
      const helpers = this.pickWorkers(want - working, b.x, b.y);
      this.g.cmdBuild(helpers, b);
    }
  }

  pickWorkers(n, x, y) {
    const { peasants } = this.ctx;
    const score = (u) => {
      const busy = !u.order ? 0 : u.order.type === 'build' ? 1e6 : u.carry.amount > 6 ? 5000 : 1000;
      return busy + dist(u.x, u.y, x, y);
    };
    return peasants.slice().sort((a, b) => score(a) - score(b)).slice(0, n).filter((u) => score(u) < 1e6);
  }

  planBuildings() {
    const g = this.g, { p, peasants, blds, home } = this.ctx;
    const building = blds.filter((b) => !b.complete).length;
    this.saveFor = null;
    if (building >= 2) return;
    const n = peasants.length, t = g.time;
    const want = [];
    const houseBuilding = blds.some((b) => b.type === 'house' && !b.complete);
    if (p.popCap - p.pop <= 4 && p.popCap < (p.maxPop || MAX_POP) && !houseBuilding) want.push('house');
    if (n >= 5 && !this.count('lumbercamp')) want.push('lumbercamp');
    // The Mill also unlocks farms, so build one even with no wild food nearby.
    if (n >= 7 && !this.count('mill') && (n >= 8 || this.nearest('food', home, 14))) want.push('mill');
    if (n >= 8 && !this.count('miningcamp')) want.push('miningcamp');
    if (n >= 10 && !this.count('barracks')) want.push('barracks');
    if (this.needFarm()) want.push('farm');
    if (n >= 13 && !this.count('archeryrange')) want.push('archeryrange');
    if (n >= 16 && t > 480 && !this.count('blacksmith')) want.push('blacksmith');
    if (n >= 12 && this.count('miningcamp') < 2) want.push('miningcamp');
    if (t > 540 && this.count('miningcamp') < 3) want.push('miningcamp');
    if ((t > 660 || this.lack.includes('gold')) && !this.count('market')) want.push('market');
    // The Stable breeds horses: for hauling, for knights and to pull catapults.
    if ((n >= 16 || t > 600 || this.count('siegeworkshop')) && !this.count('stable')) want.push('stable');
    if (t > 600 && this.count('tower') < 2) want.push('tower');
    if (t > 720 && this.count('barracks') < 2 && p.res.wood > 350) want.push('barracks');
    if (t > 900 && this.count('lumbercamp') < 2) want.push('lumbercamp');
    // Hard opponents build a second and third set of production buildings to field bigger armies.
    if (this.diff.armyCap >= 80) {
      if (t > 420 && this.count('barracks') < 2) want.push('barracks');
      if (t > 600 && this.count('archeryrange') < 2) want.push('archeryrange');
      if (t > 900 && this.count('barracks') < 3 && p.res.wood > 250) want.push('barracks');
    }

    // The building TECH_PATH is waiting for goes right after the essentials.
    if (this.step && this.step.build) {
      const at = want.findIndex((k) => k !== 'house' && k !== 'farm');
      want.splice(at < 0 ? want.length : at, 0, this.step.build);
    }

    for (const type of want) {
      if (!g.buildingUnlocked(this.pid, type)) continue;
      const planned = this.step && this.step.build === type;
      const essential = planned || type === 'house' || type === 'farm' || BUILDINGS[type].dropoff;
      if (!essential && !this.canSpare(g.buildingCost(this.pid, type))) continue;
      if (!canAfford(p.res, g.buildingCost(this.pid, type))) {
        if (type === 'house' || type === 'farm') return; // save up for essentials
        // Hold back army training until the first building we can't afford is paid for,
        // or a big army would eat every last bit of wood.
        if (!this.saveFor) this.saveFor = g.buildingCost(this.pid, type);
        continue;
      }
      const spot = this.findSpot(type);
      if (!spot) continue;
      const builders = this.pickWorkers(type === 'house' || type === 'farm' ? 1 : 2, spot[0] * TILE, spot[1] * TILE);
      if (!builders.length) return;
      const r = g.cmdPlace(this.pid, type, spot[0], spot[1], builders);
      if (r.building) return;
    }
  }

  needFarm() {
    const { peasants, blds, home } = this.ctx;
    if (peasants.length < 8) return false;
    const farms = blds.filter((b) => b.type === 'farm').length;
    let berries = false;
    forNodesNear(this.g.map, home.x, home.y, 14 * TILE, (n) => { if (n.kind === 'berries' && dist(n.x, n.y, home.x, home.y) < 14 * TILE) berries = true; });
    const target = Math.round(peasants.length * (berries ? 0.15 : 0.4));
    return farms < target;
  }

  nearest(res, from, maxTiles) {
    let best = null, bestD = maxTiles * TILE;
    forNodesNear(this.g.map, from.x, from.y, maxTiles * TILE, (n) => {
      if (n.res !== res) return;
      const d = dist(n.x, n.y, from.x, from.y);
      if (d < bestD) { bestD = d; best = n; }
    });
    return best;
  }

  // Search rings of tiles around an anchor for a valid footprint with a one-tile margin.
  findSpot(type) {
    const g = this.g, { home } = this.ctx;
    const size = BUILDINGS[type].size;
    let anchor = home, minR = 3, maxR = 22; // a grown base needs room further out
    const near = { lumbercamp: 'wood', mill: 'food', miningcamp: ['gold', 'iron', 'stone'][this.count('miningcamp') % 3] }[type];
    if (near) {
      const n = this.nearest(near, home, 24);
      if (n) { anchor = n; minR = 1; maxR = 5; } else if (type !== 'mill') return null;
    } else if (type === 'farm') {
      anchor = this.ctx.blds.find((b) => b.type === 'mill' && b.complete) || home;
      minR = 2; maxR = 16;
    } else if (type === 'tower') {
      const enemy = this.enemyStart();
      const a = Math.atan2(enemy.y * TILE - home.y, enemy.x * TILE - home.x) + (this.rng() - 0.5) * 1.6;
      anchor = { x: home.x + Math.cos(a) * 8 * TILE, y: home.y + Math.sin(a) * 8 * TILE };
      minR = 0; maxR = 5;
    }
    const ax = Math.floor(anchor.x / TILE), ay = Math.floor(anchor.y / TILE);
    for (let r = minR; r <= maxR; r++) {
      const cands = [];
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        cands.push([ax + dx - Math.floor(size / 2), ay + dy - Math.floor(size / 2)]);
      }
      for (let i = cands.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [cands[i], cands[j]] = [cands[j], cands[i]]; }
      for (const [tx, ty] of cands) if (this.spotOk(type, tx, ty)) return [tx, ty];
    }
    return null;
  }

  spotOk(type, tx, ty) {
    const g = this.g, size = BUILDINGS[type].size;
    if (!g.canPlace(this.pid, type, tx, ty)) return false;
    // Leave a walkable ring so the base does not wall itself in.
    for (let y = ty - 1; y <= ty + size; y++) for (let x = tx - 1; x <= tx + size; x++) {
      if (x < 0 || y < 0 || x >= this.g.map.w || y >= this.g.map.h) return false;
      const i = y * this.g.map.w + x;
      if (g.occupied[i] || (type !== 'lumbercamp' && type !== 'miningcamp' && type !== 'mill' && g.map.block[i] === B_NODE)) return false;
    }
    return true;
  }

  assignIdle() {
    const g = this.g, { peasants, home } = this.ctx;
    const t = g.time;
    const ratio = t < 300 ? { food: 0.5, wood: 0.4, gold: 0.1, stone: 0, iron: 0 }
      : t < 700 ? { food: 0.38, wood: 0.3, gold: 0.16, stone: 0.06, iron: 0.1 }
        : { food: 0.36, wood: 0.25, gold: 0.17, stone: 0.1, iron: 0.12 };
    for (const r of this.lack) ratio[r] += 0.12;
    const have = { food: 0, wood: 0, gold: 0, stone: 0, iron: 0 };
    const idle = [];
    for (const u of peasants) {
      const o = u.order;
      if (!o && u.mount) {
        // Riders haul wood for the lumberjacks.
        const t = g.findGatherTarget(u, 'wood', u.x, u.y, 26 * TILE, false);
        if (t) g.cmdHaul([u], t);
        continue;
      }
      if (!o) { idle.push(u); continue; }
      if (o.type === 'gather' && o.target) have[o.target.entity === 'node' ? o.target.res : 'food']++;
      else if (o.type === 'return' && u.carry.res) have[u.carry.res]++;
    }
    // Used-up farms are replanted for wood: add enough lumberjacks to pay for that.
    const farmers = peasants.filter((u) => u.order && u.order.type === 'gather' && u.order.target && u.order.target.entity === 'building').length;
    if (farmers && peasants.length) ratio.wood += this.replantWorkers(farmers) / peasants.length;
    // Move a villager off a resource that piles up onto one that runs short.
    if (!idle.length && t > 120) {
      const rich = RESOURCES.filter((r) => this.ctx.p.res[r] > 500 && have[r] > 2).sort((a, b) => this.ctx.p.res[b] - this.ctx.p.res[a])[0];
      const poor = ['wood', 'food', 'gold'].filter((r) => this.ctx.p.res[r] < 150).sort((a, b) => this.ctx.p.res[a] - this.ctx.p.res[b])[0];
      if (rich && poor && rich !== poor) {
        const u = peasants.find((v) => v.order && v.order.type === 'gather' && v.order.target && (v.order.target.res || 'food') === rich);
        const target = u && g.findGatherTarget(u, poor, home.x, home.y, 26 * TILE);
        if (target) { g.cmdGather([u], target); have[rich]--; have[poor]++; }
      }
    }
    // Send one villager a turn from a resource we have plenty of to one the next step lacks.
    const short = this.lack.find((r) => have[r] < peasants.length * ratio[r]);
    if (short && !idle.length) {
      const plenty = (r) => this.ctx.p.res[r] - (this.step.cost[r] || 0);
      const from = RESOURCES.filter((r) => !this.lack.includes(r) && have[r] > 2 && plenty(r) > 150).sort((a, b) => plenty(b) - plenty(a))[0];
      const u = from && peasants.find((v) => v.order && v.order.type === 'gather' && v.order.target && (v.order.target.res || 'food') === from);
      const target = u && this.findResource(u, short, home);
      if (target) g.cmdGather([u], target);
    }
    for (const u of idle) {
      const order = RESOURCES.slice().sort((a, b) => (have[a] - ratio[a] * peasants.length) - (have[b] - ratio[b] * peasants.length));
      for (const res of order) {
        const target = this.findResource(u, res, home);
        if (target) {
          g.cmdGather([u], target);
          have[res]++;
          break;
        }
      }
    }
  }

  // Mines near home run out in long games: look much farther for stone, gold and iron.
  findResource(u, res, home) {
    const near = this.g.findGatherTarget(u, res, home.x, home.y, 26 * TILE);
    if (near || res === 'food' || res === 'wood') return near;
    return this.g.findGatherTarget(u, res, home.x, home.y, 55 * TILE);
  }

  // Research economic techs once the basics are covered.
  research() {
    const g = this.g, { p, blds, peasants } = this.ctx;
    // Farming unlocks farms: research it as soon as there is a Mill, ahead of everything else.
    const mill = blds.find((b) => b.type === 'mill' && b.complete && !b.research);
    if (mill && g.researchable(mill).includes('farming')) { g.cmdResearch(mill, 'farming'); return; }
    if (peasants.length < 10) return;
    // Research that unlocks soldiers, horses and buildings comes next, each once it is wanted.
    if (this.unlockResearch()) return;
    for (const b of blds) {
      if (!b.complete || b.research) continue;
      for (const tech of g.researchable(b)) {
        if (UNLOCK_TECHS[tech]) continue;
        // Blacksmith research waits until there is an army worth arming.
        if ((b.type === 'blacksmith' || b.type === 'university') && this.ctx.army.length < 6) break;
        // At the University, Siegecraft (for catapults) comes first.
        if (b.type === TECHS.siegecraft.at && !p.techs.siegecraft) break;
        if (tech === 'scholarship') continue;
        const cost = g.techCost(this.pid, tech);
        // Bigger farms mean fewer replants, so those come first and need no spare food or wood.
        const spare = TECHS[tech].effect.farmFood ? 0 : 120;
        if (this.canSpare(cost, { food: spare, wood: spare })) { g.cmdResearch(b, tech); return; }
      }
    }
  }

  // Start the unlock research (UNLOCK_TECHS) that is wanted by now. True when one was started or is
  // being saved for (then no other research starts).
  unlockResearch() {
    if (!this.unlockSince) this.unlockSince = {};
    this.unlockFood = 0;
    const g = this.g, { p, blds, army } = this.ctx, t = g.time;
    const has = (type) => this.count(type) > 0;
    const want = {
      swordsmen: true,
      chivalry: true,
      husbandry: t > 540 || has('siegeworkshop') || army.some((u) => u.type === 'knight' || u.type === 'paladin'),
      horsebreeding: army.some((u) => u.type === 'knight' || u.type === 'paladin' || u.type === 'knightsgt'),
      warhorses: army.some((u) => u.type === 'paladin'),
    };
    for (const b of blds) {
      if (!b.complete || b.research) continue;
      for (const tech of g.researchable(b)) {
        if (!(UNLOCK_TECHS[tech] && want[tech])) continue;
        const cost = g.techCost(this.pid, tech);
        if (this.canSpare(cost, { food: 30, wood: 30 }) && g.cmdResearch(b, tech).ok) return true;
        // Save up for it for a while: hold back army training (unless a building is already being
        // saved for) and other research. After UNLOCK_SAVE seconds other research may go first, so a
        // research it can't pay for (short of food, say) does not hold up everything else.
        const since = this.unlockSince[tech] === undefined ? (this.unlockSince[tech] = g.time) : this.unlockSince[tech];
        if (g.time - since > UNLOCK_SAVE) continue;
        if (!this.saveFor) this.saveFor = cost;
        this.unlockFood = cost.food || 0;
        return true;
      }
    }
    return false;
  }

  // Two villagers on light horses haul wood for the lumberjacks.
  haulers() {
    const g = this.g, { p, blds, peasants } = this.ctx;
    const stable = blds.find((b) => b.type === 'stable' && b.complete);
    if (!stable) return;
    const horses = g.entities.filter((e) => e.owner === this.pid && !e.dead && e.type === 'lighthorse');
    const riding = peasants.filter((u) => u.mount);
    const queued = stable.queue.length;
    if (horses.length + riding.length + queued < 2 && p.res.food > 150 + (this.hold.food || 0)) g.cmdTrain(stable, 'lighthorse');
    for (const h of horses) {
      if (peasants.some((u) => u.order && u.order.type === 'mount' && u.order.target === h)) continue;
      const rider = peasants.filter((u) => !u.mount && u.order && u.order.type === 'gather' && u.order.target && u.order.target.res === 'wood' && u.carry.amount < 3)
        .sort((a, b) => dist(a.x, a.y, h.x, h.y) - dist(b.x, b.y, h.x, h.y))[0];
      if (rider) g.cmdMount([rider], h);
    }
  }

  // Knights and paladins leave their buildings on foot: breed warhorses and put them in the saddle.
  warhorses() {
    const g = this.g, { p, army, blds } = this.ctx;
    const stable = blds.find((b) => b.type === 'stable' && b.complete);
    if (!stable) return;
    // Only knights that are not fighting walk off to fetch a horse.
    const knights = army.filter((u) => (u.type === 'knight' || u.type === 'paladin') && !u.mount &&
      (!u.order || u.order.type === 'move' || u.order.type === 'attackMove' || u.order.type === 'mount'));
    // Heavy horses pulling a catapult, or wanted for one, are not for riding.
    const catNeedsHorse = army.some((u) => u.def.siege && !u.horse);
    const horses = g.entities.filter((e) => e.owner === this.pid && !e.dead && (e.type === 'mediumhorse' || (e.type === 'heavyhorse' && !catNeedsHorse)) &&
      !(e.order && e.order.type === 'hitch'));
    const free = horses.filter((h) => !army.some((u) => u.order && u.order.type === 'mount' && u.order.target === h));
    const queued = stable.queue.filter((q) => q.type !== 'lighthorse').length;
    if (knights.length > free.length + queued && stable.queue.length < 2) {
      let type = knights.some((u) => u.type === 'paladin') && g.unitUnlocked(this.pid, 'heavyhorse') ? 'heavyhorse' : 'mediumhorse';
      const cost = g.unitDef(this.pid, type).cost;
      // Until Horse Breeding is done the knights stay on foot.
      if (g.unitUnlocked(this.pid, type) && this.canSpare(cost)) g.cmdTrain(stable, type);
    }
    for (const h of free) {
      const riders = knights.filter((u) => !(u.order && u.order.type === 'mount'));
      // Heavy horses go to paladins first.
      const pick = riders.filter((u) => h.type !== 'heavyhorse' || u.type === 'paladin');
      if (pick.length || riders.length) g.cmdMount(pick.length ? pick : riders, h);
    }
  }

  // Sell what piles up, buy what is badly short.
  trade() {
    const g = this.g, { p, blds } = this.ctx;
    const market = blds.find((b) => b.def.market && b.complete);
    if (!market) return;
    // Trade what the next step does not need for what it lacks.
    if (this.lack.includes('gold')) {
      const r = Object.keys(MARKET.base).filter((k) => p.res[k] - (this.step.cost[k] || 0) > 250)
        .sort((a, b) => p.res[b] - p.res[a])[0];
      if (r) { g.cmdTrade(this.pid, market, r, 'sell'); return; }
    } else if (this.lack.length) {
      const r = this.lack.find((k) => MARKET.base[k] && p.res.gold - g.market[k] >= (this.step.cost.gold || 0) + 150);
      if (r) { g.cmdTrade(this.pid, market, r, 'buy'); return; }
    }
    for (const r of Object.keys(MARKET.base)) {
      // Sell piles, and sooner when gold runs dry (mines near home run out in long games).
      if (p.res[r] > (p.res.gold < 150 ? 500 : 1000)) { g.cmdTrade(this.pid, market, r, 'sell'); return; }
    }
    for (const r of Object.keys(MARKET.base)) {
      if (p.res[r] < 60 && p.res.gold > 400 + g.market[r]) { g.cmdTrade(this.pid, market, r, 'buy'); return; }
    }
  }

  trainArmy() {
    const g = this.g, { p, blds, army } = this.ctx;
    // Keep a reserve for houses and new peasants.
    const k = this.diff.reserve;
    const reserve = { food: 60 * k, wood: 40 * k, stone: 0, gold: 0, iron: 0 };
    if (this.saveFor && army.length >= 5) for (const r in this.saveFor) reserve[r] += this.saveFor[r];
    for (const r in this.hold) if (!this.saveFor || !this.saveFor[r]) reserve[r] += this.hold[r];
    const foes = g.entities.filter((e) => e.entity === 'unit' && g.isEnemy(this.pid, e.owner));
    const enemyCav = foes.filter((e) => e.def.tags.includes('cavalry')).length;
    const enemyArch = foes.filter((e) => e.def.tags.includes('ranged')).length;
    const queued = blds.reduce((s, b) => s + (b.type === 'towncenter' ? 0 : b.queue.length), 0);
    if (army.length + queued >= this.diff.armyCap) return;
    for (const b of blds) {
      if (!b.complete || !b.def.trains || b.type === 'towncenter' || b.type === 'stable' || b.queue.length >= 2) continue;
      if (b.type === 'siegeworkshop') {
        // A catapult for every eight soldiers or so, at most three.
        const cats = army.filter((u) => u.def.siege).length + blds.reduce((s, x) => s + x.queue.filter((q) => UNITS[q.type].siege).length, 0);
        if (cats >= Math.max(1, Math.min(3, Math.floor(army.length / 8)))) continue;
      }
      const options = g.trainable(b);
      let type = options[0];
      if (b.type === 'church') {
        // A priest for every ten soldiers or so, at most four.
        const priests = army.filter((u) => u.def.heal).length + blds.reduce((s, x) => s + x.queue.filter((q) => UNITS[q.type].heal).length, 0);
        if (priests >= Math.max(1, Math.min(4, Math.floor(army.length / 10)))) continue;
      }
      if (b.type === 'barracks') {
        // Militia until Swordsmen are researched (and now and then after, they are cheap and quick).
        const sword = g.unitUnlocked(this.pid, 'swordsman') && this.rng() < 0.8 ? 'swordsman' : 'militia';
        type = enemyCav > 3 && this.rng() < 0.6 ? 'spearman' : this.rng() < 0.65 ? sword : 'spearman';
        // Knights after Chivalry: about one in three, more against many archers.
        if (g.unitUnlocked(this.pid, 'knight') && this.rng() < (enemyArch > 3 ? 0.45 : 0.3)) type = 'knight';
      }
      if (!options.includes(type) || !g.unitUnlocked(this.pid, type)) continue;
      // A sergeant for every SERGEANT_PER soldiers of a kind: he leads them and boosts those around him.
      const sgt = SERGEANTS[type];
      if (sgt && options.includes(sgt)) {
        const count = (t) => army.filter((u) => u.type === t).length + blds.reduce((s, x) => s + x.queue.filter((q) => q.type === t).length, 0);
        if (count(type) >= SERGEANT_PER * (count(sgt) + 1) && !g.sergeantLimitReason(this.pid, sgt)) type = sgt;
      }
      const cost = g.unitDef(this.pid, type).cost;
      let ok = true;
      for (const k in cost) if (p.res[k] - cost[k] < reserve[k]) ok = false;
      if (ok) g.cmdTrain(b, type);
    }
    this.enlistMen();
    this.retrainArmy();
  }

  // Idle soldiers who have forgotten a good part of their training go back to retrain,
  // a few at a time, when a building that trains them is close by.
  retrainArmy() {
    const g = this.g, { army } = this.ctx;
    const rusty = army.filter((u) => !u.order && g.hasSkill(u) && g.skillOf(u) < 0.75).slice(0, 4);
    for (const u of rusty) {
      const b = g.nearestYard(u);
      if (b && dist(u.x, u.y, b.x, b.y) < 30 * TILE) g.cmdRetrain([u], b);
    }
  }

  // Barracks soldiers are trained from men: send men to every Barracks with soldiers waiting.
  // Idle men go first, then those on the resource the AI has most of; builders stay at work.
  // The AI keeps most of its workforce: it only enlists men above 80% of its villager target.
  enlistMen() {
    const g = this.g, { p, blds, peasants } = this.ctx;
    let spare = peasants.length - Math.max(8, Math.round(this.diff.workers * 0.8));
    for (const b of blds) {
      if (spare <= 0) return;
      if (!b.complete || !b.def.enlist) continue;
      const n = Math.min(spare, g.menWanted(b));
      if (n <= 0) continue;
      const res = (u) => (u.order && u.order.target ? (u.order.target.entity === 'node' ? u.order.target.res : 'food') : null);
      const score = (u) => (!u.order ? -1e9 : u.order.type === 'build' ? 1e9 : -(p.res[res(u)] || 0)) + dist(u.x, u.y, b.x, b.y) / TILE;
      const men = peasants.filter((u) => g.canEnlist(u, b)).sort((x, y) => score(x) - score(y)).slice(0, n);
      g.cmdEnlist(men, b);
      for (const u of men) peasants.splice(peasants.indexOf(u), 1);
      spare -= men.length;
    }
  }

  // The Stable and Siege Workshop need two workers inside: send women first (men can enlist),
  // idle ones before those gathering what the AI has most of. Builders stay at work.
  staffBuildings() {
    const g = this.g, { p, blds, peasants } = this.ctx;
    for (const b of blds) {
      if (!b.complete || !b.def.staff || peasants.length < 6) continue;
      const n = g.staffWanted(b);
      if (n <= 0) continue;
      const res = (u) => (u.order && u.order.target ? (u.order.target.entity === 'node' ? u.order.target.res : 'food') : null);
      const score = (u) => (!u.order ? -1e9 : u.order.type === 'build' ? 1e9 : -(p.res[res(u)] || 0)) + (u.female ? 0 : 40) + dist(u.x, u.y, b.x, b.y) / TILE;
      const hands = peasants.filter((u) => g.canStaff(u, b)).sort((x, y) => score(x) - score(y)).slice(0, n);
      g.cmdStaff(hands, b);
      for (const u of hands) peasants.splice(peasants.indexOf(u), 1);
    }
  }

  // A full workforce with food to spare grows a second Town Center out of a House: 5 villagers
  // make it a Big House, 10 more a Town Center (they are used up; the Town Center trains more).
  upgradeHouses() {
    const g = this.g, { p, blds, peasants, home } = this.ctx;
    if (blds.filter((b) => b.type === 'towncenter').length >= 2 || peasants.length < this.diff.workers || p.res.food < 500) return;
    const ok = (b) => b.complete && b.def.upgrade && b.hp >= b.maxHp && g.upgradeSpot(b);
    const b = blds.find((e) => ok(e) && e.staff.length) || blds.find((e) => ok(e) && e.type === 'bighouse') ||
      blds.filter((e) => ok(e) && g.upgradeSpot({ ...e, def: BUILDINGS.bighouse }))
        .sort((x, y) => dist(x.x, x.y, home.x, home.y) - dist(y.x, y.y, home.x, home.y))[0];
    if (!b) return;
    const n = g.staffWanted(b);
    if (n <= 0) return;
    const score = (u) => (!u.order ? -1e9 : u.order.type === 'build' ? 1e9 : 0) + (u.female ? 0 : 40) + dist(u.x, u.y, b.x, b.y) / TILE;
    const hands = peasants.filter((u) => g.canStaff(u, b)).sort((x, y) => score(x) - score(y)).slice(0, n);
    g.cmdStaff(hands, b);
    for (const u of hands) peasants.splice(peasants.indexOf(u), 1);
  }

  // Every catapult needs two soldiers to shoot (take the nearest ones not out fighting) and
  // a heavy horse to move (breed one at the Stable if none is free).
  crewSiege() {
    const g = this.g, { p, army, blds } = this.ctx;
    const cats = army.filter((u) => u.def.siege);
    if (!cats.length) return;
    const free = g.entities.filter((e) => e.owner === this.pid && !e.dead && g.canHitch(e) && !(e.order && (e.order.type === 'hitch' || e.order.type === 'mount')) &&
      !g.entities.some((u) => u.entity === 'unit' && !u.dead && u.order && u.order.type === 'mount' && u.order.target === e));
    let lacking = 0;
    for (const cat of cats) {
      g.pruneCrew(cat);
      if (cat.crew.length < cat.def.crew) {
        const cands = army.filter((u) => g.canCrew(u) && !u.def.sergeant && !u.def.heal && !this.wave.has(u.id) && (!u.order || u.order.type === 'move') &&
          dist(u.x, u.y, cat.x, cat.y) < 30 * TILE);
        g.cmdCrew(cands, cat);
      }
      if (!cat.horse) {
        const h = g.cmdHitch(free, cat);
        if (h) free.splice(free.indexOf(h), 1); else lacking++;
      }
    }
    const stable = blds.find((b) => b.type === 'stable' && b.complete);
    if (!lacking || !stable) return;
    const queued = stable.queue.filter((q) => q.type === SIEGE_HORSE).length;
    const cost = g.unitDef(this.pid, SIEGE_HORSE).cost;
    if (queued < lacking && stable.queue.length < 3 && RESOURCES.every((r) => p.res[r] >= (cost[r] || 0))) g.cmdTrain(stable, SIEGE_HORSE);
  }

  useArmy() {
    const g = this.g, { home } = this.ctx;
    // Sergeants with room in their squads take in soldiers who have none.
    if (g.time - (this.squadT || 0) > 5) {
      this.squadT = g.time;
      g.cmdFillSquad(this.ctx.army.filter((u) => u.def.sergeant && !this.wave.has(u.id) && g.squadOf(u).length < SQUAD_SIZE));
    }
    // A catapult without its crew and its horse cannot go anywhere yet.
    const army = this.ctx.army.filter((u) => (!u.def.siege || (u.manned && u.pulled)) && !(u.order && u.order.type === 'crew'));
    for (const id of this.wave) if (!g.byId.has(id)) this.wave.delete(id);

    // Defend the base.
    if (this.alarm && g.time - this.alarm.time < 8 && !this.alarm.attacker.dead) {
      const a = this.alarm.attacker;
      for (const u of army) {
        if (this.wave.has(u.id) || u.def.heal) continue;
        if (!u.order || u.order.type === 'move') g.cmdAttack([u], a);
      }
    }

    // Launch an attack wave.
    const free = army.filter((u) => !this.wave.has(u.id));
    if (g.time >= this.nextAttack && free.length >= this.waveSize) {
      const target = this.attackTarget();
      if (target) {
        g.cmdMove(free, target.x, target.y, true);
        free.forEach((u) => this.wave.add(u.id));
        this.waveSize = Math.min(this.diff.waveMax, this.waveSize + this.diff.waveGrow);
        this.nextAttack = g.time + this.diff.attackEvery;
      }
    }

    // Wave members that have finished their orders push on to the next target.
    const idleWave = army.filter((u) => this.wave.has(u.id) && !u.order);
    if (idleWave.length) {
      const target = this.attackTarget(idleWave[0]);
      if (target) g.cmdMove(idleWave, target.x, target.y, true);
      else for (const u of idleWave) this.wave.delete(u.id); // nothing left in reach: go home
    }

    // Everyone else gathers at a rally point in front of the base.
    const enemy = this.enemyStart();
    const a = Math.atan2(enemy.y * TILE - home.y, enemy.x * TILE - home.x);
    const rx = home.x + Math.cos(a) * 6 * TILE, ry = home.y + Math.sin(a) * 6 * TILE;
    const loiter = army.filter((u) => !this.wave.has(u.id) && !u.order && dist(u.x, u.y, rx, ry) > 4 * TILE);
    if (loiter.length) g.cmdMove(loiter, rx, ry);
  }

  // Start position of the nearest player still in the fight against us.
  enemyStart() {
    const g = this.g, starts = g.map.starts, me = starts[this.pid];
    // In a Realm the others start at random, unknown towns: only the ones found count, and
    // until then the AI faces the middle of the map.
    const blind = g.realm && !this.diff.omniscient;
    const foes = g.players.filter((p) => g.isEnemy(this.pid, p.id) && !p.defeated && !p.neutral && (!blind || this.found.has(p.id))).map((p) => starts[p.id]);
    if (!foes.length) return blind ? { x: g.map.w / 2, y: g.map.h / 2 } : starts[(this.pid + 1) % starts.length];
    return foes.sort((a, b) => dist(a.x, a.y, me.x, me.y) - dist(b.x, b.y, me.x, me.y))[0];
  }

  // Whom this AI may attack: on Hard everyone; on Easy and Medium only enemies it has found.
  // Free Lords towns (Realm) are taken on Medium and Hard; Medium only goes for towns it has seen.
  canTarget(e) {
    const g = this.g;
    if (e.dead || e.entity !== 'building' || e.owner === undefined || !g.isEnemy(this.pid, e.owner)) return false;
    if (g.players[e.owner].neutral) return this.diff.towns && e.site !== undefined && (this.diff.omniscient || this.foundTowns.has(e.id));
    return this.diff.omniscient || this.found.has(e.owner);
  }

  attackTarget(from) {
    const g = this.g;
    const origin = from || this.ctx.home;
    let best = null, bestD = Infinity;
    for (const e of g.entities) {
      if (!this.canTarget(e)) continue;
      const d = dist(e.x, e.y, origin.x, origin.y) + (e.type === 'tower' || e.type === 'castle' ? 15 * TILE : 0);
      if (d < bestD) { bestD = d; best = e; }
    }
    return best;
  }

  // Note every enemy within sight of our units and buildings.
  discover() {
    if (this.diff.omniscient) return;
    const g = this.g;
    if (Math.floor(g.time) % 2) return; // every other second is plenty
    for (const m of this.ctx.mine) {
      const r = (m.def.sight || 7) * TILE;
      g.forEntitiesNear(m.x, m.y, r, (e) => {
        if (e.dead || e.owner === undefined || e.owner === this.pid || !g.isEnemy(this.pid, e.owner)) return;
        if (dist(e.x, e.y, m.x, m.y) > r + (e.size || 0) * TILE / 2) return;
        if (!g.players[e.owner].neutral) this.found.add(e.owner);
        else if (e.site !== undefined) this.foundTowns.add(e.id);
      });
    }
  }

  // Medium and Hard send one soldier out to explore: first toward the other start positions
  // (nearest first), then the free towns, then random open ground. A scout that gets stuck moves on
  // to its next goal; a lost scout is replaced after a while.
  scout(current) {
    if (!this.diff.scout) return;
    const g = this.g, { army, home } = this.ctx;
    if (!current || current.dead) {
      this.scoutId = 0;
      const pool = army.filter((u) => !this.wave.has(u.id));
      if (g.time < this.nextScout || !pool.length) return;
      const fast = pool.sort((a, b) => b.def.speed - a.def.speed)[0];
      this.scoutId = fast.id;
      this.ctx.army = army.filter((u) => u !== fast);
      this.nextScout = g.time + 150;
      current = fast;
      this.scoutGoals = null;
      this.scoutSeen = null;
    }
    // Stuck (blocked path or unreachable spot) for 20 s: give up on this goal.
    const was = this.scoutSeen;
    if (current.order && was && dist(was.x, was.y, current.x, current.y) < TILE) {
      if (g.time - was.t > 20) current.order = null;
    } else this.scoutSeen = { x: current.x, y: current.y, t: g.time };
    if (current.order) return;
    if (!this.scoutGoals || !this.scoutGoals.length) {
      const byDist = (a, b) => dist(b.x, b.y, home.x, home.y) - dist(a.x, a.y, home.x, home.y);
      const goals = [];
      for (let i = 0; i < 6; i++) {
        const tx = Math.floor((0.08 + this.rng() * 0.84) * g.map.w), ty = Math.floor((0.08 + this.rng() * 0.84) * g.map.h);
        if (Pathfinder.passable(g.map, tx, ty)) goals.push({ x: (tx + 0.5) * TILE, y: (ty + 0.5) * TILE });
      }
      if (!this.scoutGoals) {
        // The stack pops from the end: start positions first, then towns, then the random spots.
        // In a Realm players start at random towns nobody knows, so the scout simply tries every
        // town, nearest first; the others' capitals are among them.
        const towns = (g.map.sites || []).filter((s) => (g.realm ? s.capital !== this.pid : s.capital < 0)).map((s) => ({ x: (s.x + 0.5) * TILE, y: (s.y + 0.5) * TILE + 4 * TILE }));
        const starts = g.realm ? [] : g.map.starts.filter((s, i) => i !== this.pid).map((s) => ({ x: (s.x + 0.5) * TILE, y: (s.y + 0.5) * TILE }));
        goals.push(...towns.sort(byDist), ...starts.sort(byDist));
      }
      this.scoutGoals = goals;
    }
    const goal = this.scoutGoals.pop();
    if (goal) g.cmdMove([current], goal.x, goal.y);
  }


}
