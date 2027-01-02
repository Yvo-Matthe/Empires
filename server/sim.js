'use strict';
// Loads the browser game scripts into a Node vm context so the simulation can run
// on the server (multiplayer) and in tests, from the very same source files.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SIM_FILES = ['util.js', 'data.js', 'map.js', 'realm.js', 'pathfinding.js', 'game.js', 'ai.js', 'net.js', 'campaign.js', 'save.js'];

function loadSim() {
  const ctx = vm.createContext({ console, Math, Date, performance });
  for (const f of SIM_FILES) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8');
    vm.runInContext(src, ctx, { filename: f });
  }
  // Script-level const/class declarations are not properties of the context, so collect them.
  return vm.runInContext(`({ Game, Pathfinder, generateMap, generateRealm, REALM_SIZES, REALM_TAX, realmSize, mapConnected, makeSnapshot, applySnapshot, EMPIRES, UNITS, BUILDINGS,
    DIFFICULTY, CAMPAIGN_DIFFICULTY, UNIT_SPEED, TECHS, MARKET, QUEUE_MAX, QUEUE_SHIFT, RESOURCES, NODE_RES, DEER, ANIMALS, HUNT_ATK, NODE_AMOUNT, TILE, MAP_W, MAP_H, TICK, START_POS, MAX_PLAYERS, PLAYABLE_EMPIRES, World, PROVINCES, armySize, yearLength,
    YEAR_LENGTHS, VOTES_TO_WIN, TOTAL_VOTES, SHELTER_ARROWS, SHELTER_HEAL, REPAIR_RATE, REPAIR_COST, MAN_COST, SIEGE_HORSE, SIEGE_PACK_TIME, SKILL, RETRAIN_TIME, RETRAIN_MIN,
    START_PRESETS, cleanStartForces, SERGEANTS, SQUAD_SIZE, SERGEANT_PER, SERGEANT_AURA, LEADER_AURA, AURAS, FORMATIONS, FOG_MODES, cleanFog, RESOURCE_LEVELS, cleanResourceLevel, encodeGame, decodeGame, describeSave,
    POP_LIMITS, MAX_POP_LIMIT, cleanMaxPop, cleanPlayerSetup, UNIVERSITY_NEEDS, PLAYER_COLORS, COLOR_NAMES, cleanColor, resolveColors, LEADER_NAME_MAX, cleanLeaderName, CHEAT_CODES, CHEAT_AMOUNT, CHEAT_ALL_AMOUNT, cheatCode, UNLOCK_TECHS, renameOld, cleanPlayerCount, cleanRealmName, STANCES, DEFAULT_STANCE, mapLayout, mapSizeFor, BIG_MAP })`, ctx);
}

module.exports = { loadSim };
