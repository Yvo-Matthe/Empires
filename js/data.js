'use strict';
// Game balance and content. Adding a new empire only needs an entry in EMPIRES
// (plus its unique unit in UNITS if it has one).

const TILE = 32;
const MAP_W = 96;
const MAP_H = 96;
const TICK = 1 / 20; // fixed simulation step (seconds)
const MAX_POP = 200; // usual population limit; each player's own limit can be set in the menu (POP_LIMITS)
const CARRY_CAP = 10;
const RESOURCES = ['food', 'wood', 'stone', 'gold', 'iron'];
const RES_ICON = { food: '🍖', wood: '🪵', stone: '🪨', gold: '🪙', iron: '⚙️' };
const START_RES = { food: 200, wood: 200, stone: 150, gold: 100, iron: 50 };

// Gather rates in resource per second, keyed by node kind. Hunting and fishing are the
// fastest food; farms are slower and run out after FARM_FOOD food (more with farm techs).
const GATHER_RATE = { berries: 0.6, deer: 0.85, goat: 0.85, boar: 0.85, elephant: 0.85, fish: 0.6, farm: 0.45, tree: 0.5, stone: 0.4, gold: 0.45, iron: 0.38 };
const NODE_AMOUNT = { berries: 125, deer: 140, goat: 100, boar: 250, elephant: 500, fish: 200, tree: 100, stone: 350, gold: 400, iron: 350 };
// Food in a freshly planted farm. Farm techs raise it (effect.farmFood); the highest one counts.
const FARM_FOOD = 100;
// Replanting a used-up farm reuses the field, so it costs this share of a new farm.
const REPLANT_COST = 0.5;
const NODE_RES = { berries: 'food', deer: 'food', goat: 'food', boar: 'food', elephant: 'food', fish: 'food', farm: 'food', tree: 'wood', stone: 'stone', gold: 'gold', iron: 'iron' };
const NODE_NAME = { tree: 'Tree', berries: 'Berry Bush', deer: 'Deer', goat: 'Wild Goat', boar: 'Wild Boar', elephant: 'Elephant', fish: 'Fish Shoal', stone: 'Stone Deposit',
  gold: 'Gold Mine', iron: 'Iron Vein' };
const MINERALS = ['gold', 'stone', 'iron'];
// Deer graze around the spot where their herd started: a tile at a time, resting a few seconds
// in between, never more than roam tiles from home. They stand still once a hunter comes close
// and for good once they are shot.
const DEER = { speed: 0.9 * TILE, roam: 4, rest: [2.5, 8], wary: 5 * TILE };
// Every animal that walks about and is hunted for food. speed scales DEER.speed.
// An animal must be killed before it gives any food: hunting villagers strike it with spears
// (their attack + HUNT_ATK) until its hp is gone, soldiers can attack it too. Animals with
// atk strike back at the hunters next to them: a boar hurts a lone hunter, an elephant kills one,
// so it takes about 5 hunters together. Hunters never pick a live dangerous animal on their own.
const ANIMALS = {
  deer: { speed: 1, hp: 14, desc: 'Shy and harmless. One hunter is enough.' },
  goat: { speed: 0.85, hp: 10, desc: 'Harmless, a little less meat than a deer.' },
  boar: { speed: 0.8, hp: 60, atk: 4, armor: 0, cooldown: 2, reach: 0.6,
    desc: 'Fights back when hunted. Send 2 hunters, or one gets badly hurt.' },
  elephant: { speed: 0.6, hp: 300, atk: 13, armor: 1, cooldown: 2.5, reach: 0.8,
    desc: 'Huge and strong: it strikes back hard and kills a lone hunter. Bring about 5 hunters (or soldiers).' },
};
const HUNT_ATK = 3;

// Economic technologies, researched once per player at a building. effect.gather multiplies
// gather rates per node kind, effect.carry adds carrying capacity, effect.speed multiplies
// villager speed.
const TECHS = {
  handcarts: { name: 'Handcarts', icon: '🛒', at: 'towncenter', cost: { food: 100, wood: 150 }, time: 40,
    effect: { carry: 5, speed: 1.1 }, desc: 'Villagers carry 5 more and walk 10% faster.' },
  farming: { name: 'Farming', icon: '🌾', at: 'mill', cost: { wood: 75 }, time: 20,
    effect: {}, desc: 'Teaches your villagers to farm: unlocks building farms.' },
  horsecollar: { name: 'Horse Collar', icon: '🐴', at: 'mill', cost: { food: 75, wood: 75 }, time: 25, requires: 'farming',
    effect: { gather: { farm: 1.15 }, farmFood: 125 }, desc: 'Farmers work 15% faster. New farms hold 125 food.' },
  heavyplough: { name: 'Heavy Plough', icon: '🪚', at: 'mill', cost: { food: 150, wood: 125 }, time: 40, requires: 'horsecollar',
    effect: { gather: { farm: 1.15 }, farmFood: 175 }, desc: 'Farmers work another 15% faster. New farms hold 175 food.' },
  croprotation: { name: 'Crop Rotation', icon: '🌱', at: 'mill', cost: { food: 250, wood: 200 }, time: 50, requires: 'heavyplough',
    effect: { farmFood: 200 }, desc: 'New farms hold 200 food.' },
  foraging: { name: 'Hunting and Nets', icon: '🎣', at: 'mill', cost: { food: 50, wood: 100 }, time: 25,
    effect: { gather: { berries: 1.2, deer: 1.2, goat: 1.2, boar: 1.2, elephant: 1.2, fish: 1.2 } }, desc: 'Berries, hunting and fishing 20% faster.' },
  fellingaxes: { name: 'Felling Axes', icon: '🪓', at: 'lumbercamp', cost: { food: 75, wood: 50 }, time: 25,
    effect: { gather: { tree: 1.15 } }, desc: 'Lumberjacks work 15% faster.' },
  bowsaw: { name: 'Bow Saws', icon: '🪚', at: 'lumbercamp', cost: { food: 150, wood: 100 }, time: 40, requires: 'fellingaxes',
    effect: { gather: { tree: 1.15 } }, desc: 'Lumberjacks work another 15% faster.' },
  ironpicks: { name: 'Iron Picks', icon: '⛏️', at: 'miningcamp', cost: { food: 100, wood: 75 }, time: 30,
    effect: { gather: { stone: 1.15, gold: 1.15, iron: 1.15 } }, desc: 'Miners dig stone, gold and iron 15% faster.' },
  shaftmining: { name: 'Shaft Mining', icon: '🕳️', at: 'miningcamp', cost: { food: 150, wood: 150 }, time: 45, requires: 'ironpicks',
    effect: { gather: { stone: 1.15, gold: 1.15, iron: 1.15 } }, desc: 'Miners dig another 15% faster.' },
};

// Military technologies at the Blacksmith. effect.unit raises soldier stats: its keys are a unit
// type (its sergeant counts too) or a class: 'melee' (soldiers who fight hand to hand, the leader
// too), 'ranged' (archers) or 'horse' (horses, and the horse under a rider). Per class it adds
// atk, armor and range, and multiplies speed. A tech with empire is only for that empire; an
// empire can also pay less for some (mods.techCost) or miss one (mods.noTech).
const BLACKSMITH_TECHS = {
  // Melee attack
  forging: { name: 'Forging', icon: '🔨', cost: { food: 100, iron: 50 }, time: 30,
    effect: { unit: { melee: { atk: 1 } } }, desc: 'Swords, spears and lances: +1 attack for melee soldiers.' },
  ironcasting: { name: 'Iron Casting', icon: '⚒️', cost: { food: 200, iron: 100 }, time: 45, requires: 'forging',
    effect: { unit: { melee: { atk: 1 } } }, desc: 'Another +1 attack for melee soldiers.' },
  blastfurnace: { name: 'Blast Furnace', icon: '🔥', cost: { food: 300, gold: 100, iron: 150 }, time: 60, requires: 'ironcasting',
    effect: { unit: { melee: { atk: 2 } } }, desc: 'Another +2 attack for melee soldiers.' },
  // Melee armour
  scalemail: { name: 'Scale Mail', icon: '🪖', cost: { food: 100, iron: 50 }, time: 30,
    effect: { unit: { melee: { armor: 1 } } }, desc: '+1 armour for melee soldiers.' },
  chainmail: { name: 'Chain Mail', icon: '⛓️', cost: { food: 200, iron: 100 }, time: 45, requires: 'scalemail',
    effect: { unit: { melee: { armor: 1 } } }, desc: 'Another +1 armour for melee soldiers.' },
  platemail: { name: 'Plate Mail', icon: '🛡️', cost: { food: 300, gold: 100, iron: 150 }, time: 60, requires: 'chainmail',
    effect: { unit: { melee: { armor: 1 } } }, desc: 'Another +1 armour for melee soldiers.' },
  // Archers
  fletching: { name: 'Fletching', icon: '🪶', cost: { food: 100, wood: 50, gold: 25 }, time: 30,
    effect: { unit: { ranged: { atk: 1 } } }, desc: 'Better arrows: +1 attack for archers.' },
  bodkin: { name: 'Bodkin Arrows', icon: '🏹', cost: { food: 200, wood: 100, gold: 75 }, time: 45, requires: 'fletching',
    effect: { unit: { ranged: { atk: 1, range: 1 } } }, desc: 'Armour-piercing heads: another +1 attack and +1 range for archers.' },
  paddedjacket: { name: 'Padded Jackets', icon: '🧥', cost: { food: 100, wood: 50 }, time: 30,
    effect: { unit: { ranged: { armor: 1 } } }, desc: '+1 armour for archers.' },
  leathercoat: { name: 'Leather Coats', icon: '🥋', cost: { food: 200, gold: 75 }, time: 45, requires: 'paddedjacket',
    effect: { unit: { ranged: { armor: 1 } } }, desc: 'Another +1 armour for archers.' },
  // Horses
  horseshoes: { name: 'Horseshoes', icon: '🧲', cost: { food: 100, iron: 50 }, time: 30,
    effect: { unit: { horse: { speed: 1.1 } } }, desc: 'Horses and riders move 10% faster.' },
  barding: { name: 'Leather Barding', icon: '🐎', cost: { food: 150, gold: 50 }, time: 40,
    effect: { unit: { horse: { armor: 1 } } }, desc: '+1 armour for horses (the rider gets it too).' },
  platebarding: { name: 'Plate Barding', icon: '🏇', cost: { food: 250, gold: 100, iron: 100 }, time: 55, requires: 'barding',
    effect: { unit: { horse: { armor: 2 } } }, desc: 'Another +2 armour for horses (the rider gets it too).' },
  // Each empire's own
  knightlyorders: { name: 'Lance and Crest', icon: '⚜️', cost: { food: 200, gold: 150, iron: 100 }, time: 50, empire: 'aldermark', requires: 'forging',
    effect: { unit: { knight: { atk: 2, armor: 1 }, paladin: { atk: 2, armor: 1 } } }, desc: 'Aldermark only. Knights and Royal Paladins: +2 attack and +1 armour.' },
  yewbows: { name: 'Yew Longbows', icon: '🌳', cost: { wood: 200, gold: 150 }, time: 50, empire: 'valmont', requires: 'fletching',
    effect: { unit: { archer: { range: 1, atk: 1 }, longbowman: { range: 1, atk: 1 } } }, desc: 'Valmont only. Archers and Longbowmen: +1 range and +1 attack.' },
};
for (const k in BLACKSMITH_TECHS) TECHS[k] = { ...BLACKSMITH_TECHS[k], at: 'blacksmith' };

// Learned research at the University (it needs a Blacksmith and the Scholarship research there,
// which opens after UNIVERSITY_NEEDS researches at the Blacksmith). effect.building raises your buildings: hp multiplies, armor adds. effect.defense
// strengthens buildings that shoot (towers, Castles, Town Centers): atk and range add.
// effect.buildSpeed makes villagers build faster. effect.unit works as at the Blacksmith; its
// key 'all' means every unit, villagers too.
const UNIVERSITY_NEEDS = 2;
const UNIVERSITY_TECHS = {
  masonry: { name: 'Masonry', icon: '🧱', cost: { food: 150, stone: 100 }, time: 40,
    effect: { building: { hp: 1.1, armor: 1 } }, desc: 'All your buildings get +10% health and +1 armour.' },
  architecture: { name: 'Architecture', icon: '📐', cost: { food: 300, wood: 150, stone: 200 }, time: 60, requires: 'masonry',
    effect: { building: { hp: 1.1, armor: 1 } }, desc: 'Another +10% health and +1 armour for all your buildings.' },
  treadmillcrane: { name: 'Treadmill Crane', icon: '🏗️', cost: { food: 200, wood: 150 }, time: 40,
    effect: { buildSpeed: 1.2 }, desc: 'Villagers build 20% faster.' },
  arrowslits: { name: 'Arrow Slits', icon: '🎯', cost: { food: 200, wood: 100 }, time: 40,
    effect: { defense: { atk: 2 } }, desc: 'Towers, Castles and Town Centers shoot +2 attack arrows.' },
  ballistics: { name: 'Ballistics', icon: '🧮', cost: { food: 250, wood: 100, gold: 100 }, time: 50, requires: 'arrowslits',
    effect: { defense: { range: 1 } }, desc: 'Towers, Castles and Town Centers shoot +1 tile farther.' },
  siegeengineers: { name: 'Siege Engineers', icon: '⚙️', cost: { food: 250, wood: 200, gold: 100 }, time: 50,
    effect: { unit: { catapult: { atk: 4, range: 1 } } }, desc: 'Catapults hit +4 harder and shoot +1 tile farther.' },
  cartography: { name: 'Cartography', icon: '🗺️', cost: { food: 150, gold: 75 }, time: 35,
    effect: { unit: { all: { sight: 1 } } }, desc: 'All your units see +1 tile farther.' },
};
for (const k in UNIVERSITY_TECHS) TECHS[k] = { ...UNIVERSITY_TECHS[k], at: 'university' };

// Unlock research: some soldiers, horses, buildings and siege engines are not there from the start.
// A unit with requiresTech (UNITS.x.requiresTech, its sergeant too) can be queued only once that tech
// is done; a building with requiresTech can be placed only then. effect.unlocks lists what a tech
// opens up (for its description and the AI).
const UNLOCK_TECHS = {
  // afterResearches: offered only once that many researches are done at the same building.
  scholarship: { name: 'Scholarship', icon: '📜', at: 'blacksmith', afterResearches: UNIVERSITY_NEEDS, cost: { food: 100, gold: 75 }, time: 30,
    effect: { unlocks: ['university'] }, desc: 'Your smiths take up letters and numbers: unlocks building a University.' },
  swordsmen: { name: 'Sword Drill', icon: '🤺', at: 'barracks', cost: { food: 50, gold: 75, iron: 50 }, time: 35,
    effect: { unlocks: ['swordsman'] }, desc: 'Drill with sword and mail: the Barracks can train Swordsmen (and their Sword Sergeant).' },
  siegecraft: { name: 'Siegecraft', icon: '🪵', at: 'university', cost: { wood: 150, gold: 75, iron: 50 }, time: 40,
    effect: { unlocks: ['siegeworkshop'] }, desc: 'Your villagers learn to build a Siege Workshop.' },
  catapults: { name: 'Stone Throwing', icon: '⚙️', at: 'siegeworkshop', cost: { wood: 200, gold: 150 }, time: 45,
    effect: { unlocks: ['catapult'] }, desc: 'Ropes, winches and counterweights: the Siege Workshop can build catapults.' },
  chivalry: { name: 'Chivalry', icon: '🗡️', at: 'barracks', cost: { food: 100, gold: 150, iron: 50 }, time: 45, requires: 'swordsmen',
    effect: { unlocks: ['knight'] }, desc: 'Knightly orders: the Barracks can train Knights (and Knight Sergeants).' },
  fortifications: { name: 'Fortifications', icon: '🏰', at: 'university', cost: { food: 100, stone: 200, gold: 150 }, time: 60,
    effect: { unlocks: ['castle'] }, desc: 'Your masons learn to raise great keeps: unlocks building a Castle (it also needs a Stable).' },
  theology: { name: 'Theology', icon: '📖', at: 'university', cost: { food: 100, gold: 100 }, time: 40,
    effect: { unlocks: ['church'] }, desc: 'Your scholars learn the healing arts of the clergy: unlocks building a Church (it also needs a Blacksmith), which trains Priests.' },
  husbandry: { name: 'Animal Husbandry', icon: '🐴', at: 'mill', cost: { food: 75, wood: 100 }, time: 30,
    effect: { unlocks: ['stable'] }, desc: 'Your villagers learn to keep horses: unlocks building a Stable (light horses).' },
  horsebreeding: { name: 'Horse Breeding', icon: '🐎', at: 'stable', cost: { food: 100, gold: 75 }, time: 35,
    effect: { unlocks: ['mediumhorse'] }, desc: 'The Stable can breed Medium Horses.' },
  warhorses: { name: 'Warhorses', icon: '🏇', at: 'stable', cost: { food: 150, gold: 100, iron: 75 }, time: 50, requires: 'horsebreeding',
    effect: { unlocks: ['heavyhorse'] }, desc: 'The Stable can breed Heavy Horses: warhorses for knights, and the only horse that pulls a catapult.' },
};
for (const k in UNLOCK_TECHS) TECHS[k] = UNLOCK_TECHS[k];

// Units waiting in one building's training queue, and how many Shift+click adds at once.
const QUEUE_MAX = 10;
const QUEUE_SHIFT = 5;

// The market trades in lots of 100. Prices are in gold per lot, shared by every player:
// buying pushes a price up, selling pushes it down, and prices drift back over time.
const MARKET = {
  lot: 100, sellRate: 0.75, buyStep: 6, sellStep: 4, min: 25, max: 400, drift: 0.5,
  base: { food: 100, wood: 100, stone: 130, iron: 120 },
};

// Global pace of every unit (villagers, soldiers, horses, riders, siege). Yvo asked for
// a little slower movement; 0.85 keeps the gaps between units the same.
const UNIT_SPEED = 0.85;

// range is in tiles, measured edge to edge. speed in px/s (before UNIT_SPEED). bonus is extra damage vs a tag.
// No emoji shows a wooden club, so the militia's icon is drawn here (it sits wherever an emoji would).
const CLUB_ICON = '<svg class="svg-icon" viewBox="0 0 32 32" aria-hidden="true">' +
  '<path d="M2 26 12 15C12 7 17 1 24 2s8 8 6 13-9 7-13 6L7 31Z" fill="#b57b42" stroke="#2e1b0d" stroke-width="1.8" stroke-linejoin="round"/>' +
  '<path d="M13.5 12 21 20.5" stroke="#cfd6dc" stroke-width="3.2"/>' +
  '<path d="M5 24l5 5M8 21l5 5" stroke="#2e1b0d" stroke-width="1.6"/>' +
  '<g fill="#eef2f5" stroke="#2e1b0d" stroke-width="0.8"><circle cx="20" cy="7" r="2"/><circle cx="26" cy="8" r="2"/><circle cx="24" cy="14" r="2"/></g></svg>';

const UNITS = {
  peasant: {
    name: 'Villager', icon: '🧑‍🌾', hp: 40, atk: 3, armor: 0, range: 0.4, cooldown: 1.5, speed: 56,
    sight: 6, cost: { food: 50 }, time: 10, tags: ['civilian'], worker: true,
    desc: 'Men and women of your realm. They gather resources and construct buildings. Men can enlist as soldiers.',
  },
  // Every player has exactly one leader. It cannot be trained: if it dies, that player is out.
  leader: {
    name: 'Leader', icon: '👑', hp: 320, atk: 14, armor: 3, range: 0.4, cooldown: 1.6, speed: 72,
    sight: 9, cost: {}, time: 0, tags: ['cavalry', 'leader'], bonus: { infantry: 3 }, regen: 1.5,
    desc: 'You, in the field, on an elite heavy horse. Strong, and slowly heals out of combat, but if your leader falls, your reign ends. Your soldiers within 5 tiles fight harder: +30% attack and +2 armour (more than a sergeant gives).',
  },
  spearman: {
    name: 'Spearman', icon: '🔱', hp: 55, atk: 4, armor: 0, range: 0.5, cooldown: 1.8, speed: 54,
    sight: 6, cost: { wood: 25 }, time: 12, tags: ['infantry'], bonus: { cavalry: 12 },
    desc: 'Cheap infantry. Deals heavy bonus damage to cavalry. Trained from a man who enlists at the Barracks.',
  },
  // Militia: the cheapest soldier, quick to train and there from the start. Swordsmen are stronger
  // but need the Sword Drill research at the Barracks first.
  militia: {
    name: 'Militia', icon: CLUB_ICON, hp: 45, atk: 5, armor: 0, range: 0.4, cooldown: 1.7, speed: 56,
    sight: 6, cost: { wood: 15, gold: 5 }, time: 8, tags: ['infantry'], bonus: { civilian: 2 },
    desc: 'Farmhands with axes and clubs. Cheap and quick to train, but no match for real soldiers. Trained from a man who enlists at the Barracks.',
  },
  swordsman: {
    name: 'Swordsman', icon: '⚔️', hp: 75, atk: 10, armor: 2, range: 0.4, cooldown: 1.8, speed: 52,
    sight: 6, cost: { gold: 10, iron: 20 }, time: 14, tags: ['infantry'], bonus: { civilian: 3 }, requiresTech: 'swordsmen',
    desc: 'Armoured swordsman. Solid all-round infantry. Trained from a man who enlists at the Barracks.',
  },
  archer: {
    name: 'Archer', icon: '🏹', hp: 35, atk: 5, armor: 0, range: 5, cooldown: 2, speed: 56,
    sight: 7, cost: { wood: 25, gold: 35 }, time: 14, tags: ['ranged'], bonus: { infantry: 2 },
    projectile: true, desc: 'Ranged unit. Strong against infantry, weak against cavalry. Trained from a man who enlists at the Archery Range.',
  },
  // Knights leave the Barracks on foot. Mounted cavalry is a knight who gets a horse from the Stable
  // (right-click the horse). Only the leader starts in the saddle.
  knight: {
    name: 'Knight', icon: '🗡️', hp: 95, atk: 11, armor: 3, range: 0.4, cooldown: 1.8, speed: 50,
    sight: 7, cost: { gold: 50, iron: 35 }, time: 18, tags: ['infantry'], bonus: { ranged: 4, infantry: 2 }, requiresTech: 'chivalry',
    desc: 'A knight in full plate who leaves the Barracks on foot, tougher than a Swordsman. Give him a horse from the Stable and he becomes cavalry that runs down archers.',
  },
  // Priests never fight. They heal wounded people and horses of their side (not catapults or
  // buildings): heal.rate hp a second, from heal.range tiles away.
  priest: {
    name: 'Priest', icon: '✝️', hp: 35, atk: 0, armor: 0, range: 0.4, cooldown: 2, speed: 52,
    sight: 7, cost: { gold: 60 }, time: 20, tags: ['infantry'], heal: { rate: 3, range: 4 },
    desc: 'A healer who never fights. Heals your wounded people and horses, and your allies\', 3 hp a second from 4 tiles away: by himself when he stands idle, or right-click the wounded one with him. Trained from a man who enlists at the Church.',
  },
  // Horses are units of their own, bred at the Stable. Each horse takes 1 population, with or
  // without a rider (a rider on a horse takes 2). Any villager or soldier can mount one
  // (right-click the horse) and dismount again. A rider adds the horse's hp and armour and
  // moves at its speed. Mounted villagers cannot gather or build, but they haul resources.
  lighthorse: {
    name: 'Light Horse', icon: '🐎', hp: 40, atk: 0, armor: 0, range: 0.4, cooldown: 99, speed: 112, sight: 5,
    cost: { food: 50 }, time: 15, tags: ['horse'], horse: true, haul: 30,
    desc: 'Fast, but no armour. A mounted villager hauls 30.',
  },
  mediumhorse: {
    name: 'Medium Horse', icon: '🐎', hp: 50, atk: 0, armor: 1, range: 0.4, cooldown: 99, speed: 92, sight: 5,
    cost: { food: 70, gold: 15 }, time: 22, tags: ['horse'], horse: true, haul: 50, requiresTech: 'horsebreeding',
    desc: 'Slower, with some armour. A mounted villager hauls 50.',
  },
  heavyhorse: {
    name: 'Heavy Horse', icon: '🐎', hp: 70, atk: 0, armor: 3, range: 0.4, cooldown: 99, speed: 74, sight: 5,
    cost: { food: 90, gold: 30, iron: 15 }, time: 30, tags: ['horse'], horse: true, haul: 70, requiresTech: 'warhorses',
    desc: 'Slowest, in heavy barding. A mounted villager hauls 70. The only horse strong enough to pull a catapult.',
  },
  // Siege engines are built at the Siege Workshop. A catapult shoots only while two people on
  // foot crew it (any unit: right-click it with them), and it moves only while a heavy horse
  // pulls it as well (right-click it with a riderless heavy horse). It has two modes: Move mode
  // (packed up, can travel, cannot shoot) and Battle mode (set up, can shoot, cannot move).
  // Switching takes SIEGE_PACK_TIME seconds and needs the crew. Its stones land where the target
  // stood when they were thrown and hurt everything close by. It cannot hit units standing right
  // next to it (minRange, in tiles), and takes no population (its crew and horse do).
  catapult: {
    name: 'Catapult', icon: '☄️', hp: 160, atk: 22, armor: 2, range: 10, minRange: 3, cooldown: 5, speed: 30,
    sight: 6, cost: { wood: 180, gold: 90 }, time: 30, tags: ['siege'], bonus: { building: 80, siege: 20 },
    siege: true, crew: 2, splash: 1, projectile: true, requiresTech: 'catapults',
    desc: 'Hurls stones over walls. Two units on foot (any kind) must crew it to shoot, and a heavy horse must pull it to move. Switch between Move mode and Battle mode: setting up or packing takes a while. Wrecks buildings and packed troops, but cannot hit enemies right next to it.',
  },
  // Unique units, trained at the Castle by their empire only.
  paladin: {
    name: 'Royal Paladin', icon: '🛡️', hp: 100, atk: 13, armor: 3, range: 0.4, cooldown: 1.7, speed: 52,
    sight: 7, cost: { food: 20, gold: 80, iron: 30 }, time: 24, tags: ['infantry'], bonus: { ranged: 5, infantry: 2 },
    unique: true, desc: 'Aldermark unique unit. Elite holy knight in gilded plate. Leaves the Castle on foot: give him a heavy horse from the Stable.',
  },
  longbowman: {
    name: 'Longbowman', icon: '🎯', hp: 40, atk: 6, armor: 1, range: 7, cooldown: 2, speed: 54,
    sight: 8, cost: { wood: 35, gold: 30 }, time: 16, tags: ['ranged'], bonus: { infantry: 3 },
    projectile: true, unique: true, desc: 'Valmont unique unit. Outranges every other archer.',
  },
};

// Sergeants: one for every kind of soldier (SERGEANTS: soldier type -> its sergeant). A sergeant is
// tougher than his men and is trained the same way (a man enlists where that soldier is trained).
// He leads a squad of up to SQUAD_SIZE soldiers of his own kind: orders given to him go to his whole
// squad, and when he stands still they fall in around him in their formation. Every soldier of his
// side within SERGEANT_AURA.radius tiles of him (his squad or not) hits harder and has more armour.
const SQUAD_SIZE = 10;
// Sergeants are limited: one for every SERGEANT_PER soldiers of their kind, so armies stay mostly
// plain soldiers. Sergeants you have stay if their soldiers die.
const SERGEANT_PER = 8;
const SERGEANT_AURA = { radius: 4, atk: 0.2, armor: 1 };
// The leader (king or queen) inspires soldiers even more, a little further out. Boosts don't add up:
// a soldier near both the leader and a sergeant gets the leader's boost.
const LEADER_AURA = { radius: 5, atk: 0.3, armor: 2 };
// u.boost is 0 (none), 1 (a sergeant's) or 2 (the leader's).
const AURAS = [null, SERGEANT_AURA, LEADER_AURA];
const SERGEANTS = {};
for (const [t, name, men] of [['spearman', 'Spear Sergeant', 'spearmen'], ['militia', 'Militia Sergeant', 'militia'], ['swordsman', 'Sword Sergeant', 'swordsmen'],
  ['archer', 'Archer Sergeant', 'archers'], ['knight', 'Knight Sergeant', 'knights'], ['paladin', 'Paladin Sergeant', 'royal paladins'],
  ['longbowman', 'Longbow Sergeant', 'longbowmen']]) {
  const b = UNITS[t], k = t + 'sgt';
  const cost = { ...b.cost, gold: (b.cost.gold || 0) + 40 };
  UNITS[k] = {
    ...b, name, rank: true, hp: Math.round(b.hp * 1.35), atk: b.atk + 2, armor: b.armor + 1, sight: b.sight + 2, cost, time: b.time + 10,
    sergeant: t,
    desc: `Leads a squad of up to ${SQUAD_SIZE} ${men}: orders you give him go to his whole squad, and they keep formation around him. ` +
      `Every soldier of yours within ${SERGEANT_AURA.radius} tiles of him gets +${Math.round(SERGEANT_AURA.atk * 100)}% attack and +${SERGEANT_AURA.armor} armour. Right-click him with soldiers of his kind to add them, or press Fill squad. ` +
      `You can have one for every ${SERGEANT_PER} ${men}.`,
  };
  SERGEANTS[t] = k;
}

// A unit's icon as HTML: a sergeant shows his soldiers' icon with a gold star above it on the right.
function unitIcon(def) {
  return def.rank ? `<span class="ranked">${def.icon}<span class="star">★</span></span>` : def.icon;
}

// Formations for soldiers. Each soldier remembers his formation; a group takes the formation of its
// commander (a sergeant or the leader) or else of its first soldier. In 'commander' the commander
// stands in the middle of the square with his men all around him.
const FORMATIONS = {
  square: { name: 'Square', icon: '⬛', desc: 'A block of rows and columns, melee soldiers in front and archers behind them.' },
  line: { name: 'Line', icon: '➖', desc: 'One long line across the way you march (two or more ranks for big groups), archers in the back rank.' },
  commander: { name: 'Square with commander', icon: '🔲', desc: 'A square with the commander in the middle (a sergeant, or your leader) and his men all around him. Without one, the toughest soldier takes the middle.' },
};

// You choose a man or a woman at the Town Center. Both work the same, but a man costs more
// (MAN_COST, instead of the villager cost above) because he can enlist: every soldier comes from
// a man. Send him to a building marked enlist (Barracks, Archery Range, Stable, Castle; right-click
// it) and he trains into one of the soldiers it lists, so a soldier's own cost is just his gear.
const MAN_COST = { food: 60 };
const VILLAGER_ICON = { man: '👨‍🌾', woman: '👩‍🌾' };

// Which horse pulls a siege engine, and how many seconds it takes to switch
// between Move mode and Battle mode.
const SIEGE_HORSE = 'heavyhorse';
const SIEGE_PACK_TIME = 10;
const SIEGE_TURN = 2.5; // radians a second an engine swings round to aim

// Fighting skill (Yvo's rule, like Fate of the Dragon): a soldier leaves training at 100%. When he
// has not fought or trained for SKILL.grace seconds he slowly forgets: he loses SKILL.perMinute every
// minute after that (1% every 2 minutes), down to SKILL.min. His attack is multiplied by his skill.
// Taking or dealing a blow counts as fighting and stops the fading. Send him back into a building that trains his kind
// (Retrain, or right-click it) and he comes out at 100% again: this takes RETRAIN_TIME times his
// training time for every 100% he lost (at least RETRAIN_MIN seconds) and costs nothing.
// A soldier can also go back into such a building to lay down his arms (Discharge): he comes out
// as a man villager again. His gear is not paid back.
const SKILL = { grace: 600, perMinute: 0.005, min: 0.5 };
const RETRAIN_TIME = 2;
const RETRAIN_MIN = 5;
// A leader sheltering in a Town Center or Castle (BUILDINGS.x.shelter) cannot be reached, heals
// SHELTER_HEAL times faster, and the building shoots SHELTER_ARROWS more arrows.
const SHELTER_HEAL = 4;
// Villagers repair a damaged building REPAIR_RATE hp per second each. Repairing is paid in the
// building's own resources (wood for a House, stone and gold for a Castle): bringing it from
// 0 back to full health costs REPAIR_COST times what the building cost.
const REPAIR_RATE = 15;
const REPAIR_COST = 0.5;
const SHELTER_ARROWS = 2;

const BUILDINGS = {
  towncenter: {
    name: 'Town Center', icon: '🏛️', size: 4, hp: 2400, armor: 3, cost: { wood: 275, stone: 100 }, time: 80,
    pop: 10, sight: 8, trains: ['peasant'], dropoff: ['food', 'wood', 'stone', 'gold', 'iron'],
    attack: { atk: 5, range: 6, cooldown: 2, arrows: 1 }, shelter: true,
    desc: 'Heart of your empire. Trains villagers and accepts every resource. Your leader can take shelter inside.',
  },
  house: { name: 'House', icon: '🏠', size: 2, hp: 500, armor: 1, cost: { wood: 30 }, time: 15, pop: 5, sight: 3,
    upgrade: { to: 'bighouse', workers: 5, time: 15 },
    desc: 'Supports 5 population. Send 5 villagers (men or women) inside and it becomes a Big House: the 5 villagers are used up.' },
  bighouse: { name: 'Big House', icon: '🏘️', size: 2, hp: 900, armor: 2, cost: { wood: 30 }, time: 15, pop: 10, sight: 4,
    upgrade: { to: 'towncenter', workers: 10, time: 40 },
    desc: 'An upgraded House that supports 10 population. Send 10 more villagers inside and it becomes a Town Center: the 10 villagers are used up. The Town Center needs room for its 4x4 tiles around the house.' },
  farm: { name: 'Farm', icon: '🌾', size: 3, hp: 300, armor: 0, cost: { wood: 60 }, time: 12, sight: 2, farm: true, requires: 'mill', requiresTech: 'farming',
    walkable: true, desc: 'Needs a Mill and the Farming research. Worked by one villager. Holds 100 food (more with farm upgrades at the Mill), then it is used up. Turn on Auto-replant to replant it for half its wood cost when it runs out.' },
  mill: { name: 'Mill', icon: '🌀', size: 2, hp: 600, armor: 1, cost: { wood: 100 }, time: 20, sight: 4,
    dropoff: ['food'], desc: 'Food drop-off point for berries, hunters, fishers and farms. Researches food upgrades.' },
  lumbercamp: { name: 'Lumber Camp', icon: '🪓', size: 2, hp: 600, armor: 1, cost: { wood: 100 }, time: 20, sight: 4,
    dropoff: ['wood'], desc: 'Wood drop-off point. Build it next to a forest. Researches wood upgrades.' },
  miningcamp: { name: 'Mining Camp', icon: '⛏️', size: 2, hp: 600, armor: 1, cost: { wood: 100 }, time: 20, sight: 4,
    dropoff: ['stone', 'gold', 'iron'], desc: 'Stone, gold and iron drop-off point. Researches mining upgrades.' },
  market: { name: 'Market', icon: '⚖️', size: 3, hp: 1400, armor: 2, cost: { wood: 175 }, time: 40, sight: 5, market: true,
    requires: 'mill', desc: 'Buy and sell food, wood, stone and iron for gold. Prices move with every trade.' },
  barracks: { name: 'Barracks', icon: '⚔️', size: 3, hp: 1200, armor: 2, cost: { wood: 175 }, time: 35, sight: 5,
    trains: ['militia', 'spearman', 'swordsman', 'knight', 'militiasgt', 'spearmansgt', 'swordsmansgt', 'knightsgt'], enlist: true,
    desc: 'Turns men into militia, spearmen and (after research here) swordsmen and knights. Knights come out on foot: mount them on horses from the Stable to make cavalry. Queue a soldier (you pay only his gear), then right-click the Barracks with a male villager: he goes in and comes out a soldier.' },
  archeryrange: { name: 'Archery Range', icon: '🏹', size: 3, hp: 1200, armor: 2, cost: { wood: 175, gold: 25 },
    time: 35, sight: 5, trains: ['archer', 'archersgt'], requires: 'barracks', enlist: true,
    desc: 'Turns men into archers. Queue an archer (you pay only his bow), then right-click it with a male villager or press Call men.' },
  stable: { name: 'Stable', icon: '🐎', size: 3, hp: 1200, armor: 2, cost: { wood: 175, stone: 50 }, time: 35, sight: 5,
    trains: ['lighthorse', 'mediumhorse', 'heavyhorse'], requires: 'mill', requiresTech: 'husbandry', staff: 2,
    desc: 'Needs a Mill and the Animal Husbandry research there. Breeds light horses, and medium and heavy horses after research here. Needs two villagers (men or women) working inside: right-click it with them or press Call workers. Each horse takes 1 population. Right-click a horse with a villager or soldier to mount it.' },
  siegeworkshop: { name: 'Siege Workshop', icon: '🛠️', size: 3, hp: 1200, armor: 2, cost: { wood: 200, iron: 50 }, time: 40,
    sight: 5, trains: ['catapult'], requires: 'barracks', requiresTech: 'siegecraft', staff: 2,
    desc: 'Needs a Barracks, and the Siegecraft research at the University. Builds catapults after the Stone Throwing research here. Needs two villagers (men or women) working inside: right-click it with them or press Call workers. A catapult needs two units on foot to shoot and a heavy horse to move.' },
  blacksmith: { name: 'Blacksmith', icon: '⚒️', size: 3, hp: 1200, armor: 2, cost: { wood: 150 }, time: 35, sight: 5, requires: 'barracks',
    desc: 'Forge of your realm. Researches better weapons and armour for melee soldiers, better arrows and armour for archers, and horseshoes and barding for horses. Every empire has its own research here and pays more or less for some.' },
  university: { name: 'University', icon: '🎓', size: 3, hp: 1500, armor: 2, cost: { wood: 200, stone: 50 }, time: 45, sight: 5,
    requires: 'blacksmith', requiresTech: 'scholarship',
    desc: 'House of learning. Researches stronger buildings, faster building, better tower and castle arrows, Siegecraft (for the Siege Workshop), Fortifications (for the Castle), siege engineering and maps.' },
  church: { name: 'Church', icon: '⛪', size: 3, hp: 1200, armor: 2, cost: { wood: 150, stone: 100 }, time: 40, sight: 6,
    trains: ['priest'], requires: 'blacksmith', requiresTech: 'theology', enlist: true,
    desc: 'Needs a Blacksmith and the Theology research at the University. Turns men into Priests, who heal your wounded: queue one, then send in a male villager.' },
  tower: { name: 'Watch Tower', icon: '🗼', size: 2, hp: 900, armor: 3, cost: { wood: 25, stone: 125 }, time: 40,
    sight: 9, attack: { atk: 6, range: 7, cooldown: 2, arrows: 1 }, desc: 'Defensive tower that shoots arrows.' },
  castle: {
    name: 'Castle', icon: '🏰', size: 4, hp: 4200, armor: 5, cost: { stone: 400, gold: 100 }, time: 120, pop: 10,
    sight: 10, trains: ['@unique', '@uniquesgt'], requires: 'stable', requiresTech: 'fortifications', attack: { atk: 7, range: 8, cooldown: 1.6, arrows: 3 }, shelter: true, enlist: true,
    desc: 'Mighty fortress. Needs a Stable and the Fortifications research at the University. Turns men into your empire\'s unique unit: queue one, then send in a male villager. Your leader can take shelter inside.',
  },
};

// Attack modes: how a unit behaves around enemies when nothing else was ordered. Every new
// unit is Cautious. Orders from the player are always carried out, whatever the mode.
const STANCES = {
  evasive: { name: 'Evasive', icon: '🕊️', desc: 'Never picks a fight. Backs away from enemies and attacks, and carries on with its orders.' },
  cautious: { name: 'Cautious', icon: '🛡️', desc: 'Fights enemies that come close or strike it, without chasing them far. Villagers keep working.' },
  aggressive: { name: 'Aggressive', icon: '⚔️', desc: 'Seeks out any enemy it sees and keeps after it. Villagers fight too.' },
};
const DEFAULT_STANCE = 'cautious';
// Distances in tiles.
const CAUTIOUS_ENGAGE = 4; // a cautious soldier goes for enemies this close (archers: anything in range)
const CAUTIOUS_CHASE = 5; // and follows them this far from where he stood
const AGGRESSIVE_REACH = 2; // an aggressive one looks this far beyond his sight
const AGGRESSIVE_CHASE = 14; // and follows this much further than his sight
const EVADE_RANGE = 4; // an idle evasive unit moves off when an armed enemy gets this close
const EVADE_STEP = 5;

// A House or Big House (BUILDINGS.x.upgrade) grows into the next building once `workers`
// villagers have gone inside; they are used up when it is done, `time` seconds later.

// The villager build menu has two pages (grid slots Q W E R / A S D F / Z X C V; X flips
// the page and V is Stop).
const BUILD_MENU = {
  economy: ['house', 'farm', 'mill', 'lumbercamp', 'miningcamp', 'market', 'blacksmith', 'university', 'church'],
  military: ['barracks', 'archeryrange', 'stable', 'siegeworkshop', 'tower', 'castle'],
};

const EMPIRES = {
  aldermark: {
    name: 'Kingdom of Aldermark',
    motto: 'By crown and lance',
    color: '#2f6fd6',
    trim: '#f2c94c',
    unique: 'paladin',
    description: 'A proud highland kingdom of knightly orders and golden wheat fields.',
    leader: 'King Edric',
    bonuses: [
      'Chivalric Orders: Knights and Royal Paladins have +20% HP',
      'Royal Granaries: farmers gather 15% faster',
      'Crown Masons: Castles are built 25% faster',
      'Royal Armourers: melee weapon and armour research at the Blacksmith costs 20% less',
      'Lance and Crest: own Blacksmith research, knights and paladins +2 attack, +1 armour',
      'Royal Engineers: Treadmill Crane and Siege Engineers at the University cost 20% less',
    ],
    weaknesses: [
      'Poor Bowyers: Archers cost 25% more',
      'Heavy Plate: Spearmen and Swordsmen move 10% slower',
      'No Bodkins: cannot research Bodkin Arrows; archer research costs 20% more',
    ],
    mods: {
      unitHp: { knight: 1.2, paladin: 1.2 },
      gather: { farm: 1.15 },
      buildTime: { castle: 0.75 },
      unitCost: { archer: 1.25 },
      unitSpeed: { spearman: 0.9, swordsman: 0.9 },
      techCost: { forging: 0.8, ironcasting: 0.8, blastfurnace: 0.8, scalemail: 0.8, chainmail: 0.8, platemail: 0.8,
        fletching: 1.2, paddedjacket: 1.2, leathercoat: 1.2, treadmillcrane: 0.8, siegeengineers: 0.8 },
      noTech: ['bodkin'],
    },
  },
  valmont: {
    name: 'Duchy of Valmont',
    motto: 'The forest remembers',
    color: '#c0392b',
    trim: '#ecf0f1',
    unique: 'longbowman',
    description: 'A wooded duchy famed for its bowmen and patient stonework.',
    leader: 'Duchess Isolde',
    bonuses: [
      'Forest Wardens: lumberjacks gather 15% faster',
      'Patient Stone: Towers and Castles cost 20% less stone',
      'Yeomanry: archers have +1 range',
      'Fletchers\' Guild: archer research at the Blacksmith costs 20% less',
      'Yew Longbows: own Blacksmith research, archers and longbowmen +1 range, +1 attack',
      'Stonewrights: Masonry, Architecture, Arrow Slits and Ballistics at the University cost 20% less',
    ],
    weaknesses: [
      'Few Horses: horses cost 25% more',
      'Stony Soil: farmers gather 10% slower',
      'No Plate Barding: cannot research Plate Barding; Blast Furnace costs 20% more',
    ],
    mods: {
      gather: { tree: 1.15, farm: 0.9 },
      buildCost: { tower: { stone: 0.8 }, castle: { stone: 0.8 } },
      unitRange: { archer: 1 },
      unitCost: { lighthorse: 1.25, mediumhorse: 1.25, heavyhorse: 1.25 },
      techCost: { fletching: 0.8, bodkin: 0.8, paddedjacket: 0.8, leathercoat: 0.8, blastfurnace: 1.2,
        masonry: 0.8, architecture: 0.8, arrowslits: 0.8, ballistics: 0.8 },
      noTech: ['platebarding'],
    },
  },
};

// The 8 banner colors a player can pick in the menu. Every player in a game has a different one.
const PLAYER_COLORS = ['#2f6fd6', '#c0392b', '#27ae60', '#f1c40f', '#8e44ad', '#16a085', '#e67e22', '#e84393'];
const COLOR_NAMES = { '#2f6fd6': 'Blue', '#c0392b': 'Red', '#27ae60': 'Green', '#f1c40f': 'Yellow',
  '#8e44ad': 'Purple', '#16a085': 'Teal', '#e67e22': 'Orange', '#e84393': 'Pink' };

// The leader's name typed in the menu: trimmed, at most LEADER_NAME_MAX letters, no control
// characters. An empty name gives null: the empire's own leader (King Edric, Duchess Isolde...).
const LEADER_NAME_MAX = 24;
// The name of a player's clan or country, typed in the menu (same rules). Empty: the empire's name.
function cleanRealmName(s) { return cleanLeaderName(s); }
function cleanLeaderName(s) {
  if (typeof s !== 'string') return null;
  const n = s.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, LEADER_NAME_MAX).trim();
  return n || null;
}

// Cheat codes, typed in the chat (Enter) when "Enable cheat codes" is ticked in the menu
// (in multiplayer the host decides for the whole room). Each gives CHEAT_AMOUNT of one resource;
// devall ('all') gives CHEAT_ALL_AMOUNT of every resource.
const CHEAT_CODES = { foodstock: 'food', woodstock: 'wood', stonestock: 'stone', goldstock: 'gold', ironstock: 'iron', devall: 'all' };
const CHEAT_AMOUNT = 1000;
const CHEAT_ALL_AMOUNT = 10000;
// The resource a chat line asks for, or null when it is no cheat code (any case, spaces trimmed).
function cheatCode(text) {
  const k = typeof text === 'string' ? text.trim().toLowerCase() : '';
  return Object.hasOwn(CHEAT_CODES, k) ? k : null;
}

// A picked color, or null for "the empire's own color".
function cleanColor(c) { return PLAYER_COLORS.includes(c) ? c : null; }

function pickColor(preferred, used) {
  const c = used.includes(preferred) ? PLAYER_COLORS.find((x) => !used.includes(x)) : preferred;
  used.push(c);
  return c;
}

// Each player's banner color. chosen[i] is the color player i picked (or null): picked colors are
// kept first (the first to pick a color gets it), then everyone else gets their empire's color, or
// the next free one when that is taken.
function resolveColors(empires, chosen = []) {
  const used = [];
  const out = empires.map((_, i) => {
    const c = cleanColor(chosen[i]);
    if (!c || used.includes(c)) return null;
    used.push(c);
    return c;
  });
  return out.map((c, i) => c || pickColor(EMPIRES[empires[i]].color, used));
}

// The empire's trim (flag stripes, shield bands), or a dark one when it would vanish on the banner color.
function trimFor(color, trim) {
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [a, b] = [rgb(color), rgb(trim)];
  const dist = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  return dist < 90 ? '#2b2116' : trim;
}

// Independent lords holding neutral provinces on the world map. Not playable.
EMPIRES.rebels = {
  name: 'Free Lords', motto: 'No crown above us', color: '#8a8f94', trim: '#3d3d3d', unique: 'spearman',
  leader: 'Rebel Captain', hidden: true, description: 'Independent lords holding the borderlands.',
  bonuses: [], weaknesses: [], mods: {},
};
const PLAYABLE_EMPIRES = Object.keys(EMPIRES).filter((k) => !EMPIRES[k].hidden);
// Players in a single player Skirmish or Realm (you + computer players), 2 to 8 (MAX_PLAYERS in map.js).
const PLAYER_COUNT_DEFAULT = 2;
function cleanPlayerCount(n) {
  n = Math.round(Number(n));
  return Number.isFinite(n) ? Math.min(8, Math.max(2, n)) : PLAYER_COUNT_DEFAULT;
}

// How the computer plays. Easy hardly ever attacks: a small raid now and then, and only on enemies it has
// found (seen, or been hit by). Medium scouts, attacks enemies once it finds them and takes the odd free
// town. Hard knows where everyone is, builds a bigger army, attacks early and often, and takes towns.
//   gather: gathering speed, workers: villager target, armyCap: most soldiers it keeps,
//   firstAttack / attackEvery: seconds, waveStart / waveGrow / waveMax: soldiers per attack wave,
//   scout: sends a soldier to explore, omniscient: always knows where enemies are,
//   towns: attacks Free Lords towns (Realm), reserve: resources kept back from army training.
const DIFFICULTY = {
  easy: {
    name: 'Easy', gather: 0.8, workers: 16, armyCap: 10, firstAttack: 1200, attackEvery: 540,
    waveStart: 3, waveGrow: 1, waveMax: 5, scout: false, omniscient: false, towns: false, reserve: 2,
    techStart: 900, guard: 4,
  },
  normal: {
    name: 'Medium', gather: 1.0, workers: 24, armyCap: 40, firstAttack: 480, attackEvery: 180,
    waveStart: 7, waveGrow: 3, waveMax: 20, scout: true, omniscient: false, towns: true, reserve: 1,
    techStart: 420, guard: 8,
  },
  hard: {
    name: 'Hard', gather: 1.25, workers: 34, armyCap: 90, firstAttack: 270, attackEvery: 80,
    waveStart: 10, waveGrow: 4, waveMax: 40, scout: true, omniscient: true, towns: true, reserve: 0.5,
    techStart: 300, guard: 12,
  },
};
// The computer rulers of the World Campaign: how big an edge an army wants before it attacks
// (power ratio), whether it goes after the other country at all, and how much gold it spends on troops.
const CAMPAIGN_DIFFICULTY = {
  easy: { name: 'Easy', edge: 2.5, attackCountry: false, reserve: 400 },
  normal: { name: 'Medium', edge: 1.3, attackCountry: true, reserve: 120 },
  hard: { name: 'Hard', edge: 1.1, attackCountry: true, reserve: 40 },
};

// Starting forces: who stands by the Town Center when a Realm, Skirmish or multiplayer room
// begins, besides the leader (always there). Every player, the computer too, starts the same.
// army counts soldiers by type; '@unique' is each empire's own unique unit. A preset with
// forces null keeps the game's usual start (2 men, 2 women, and in a Realm a small royal guard).
const START_SOLDIERS = ['militia', 'spearman', 'swordsman', 'archer', 'knight', '@unique'];
const START_MAX_EACH = 60; // most men, women or soldiers of one type
const START_MAX_TOTAL = 150; // most men + women + soldiers together (and never above the player's population limit)
const START_PRESETS = {
  nothing: { name: 'Almost nothing', hint: 'Only your king, one man and one woman.', forces: { men: 1, women: 1, army: {} } },
  standard: { name: 'Standard', hint: '2 men and 2 women. In a Realm also 4 spearmen and 2 archers.', forces: null },
  village: { name: 'Big village', hint: '6 men and 6 women, no soldiers.', forces: { men: 6, women: 6, army: {} } },
  warband: { name: 'Small army', hint: '4 men, 4 women, 6 spearmen, 4 swordsmen and 4 archers.',
    forces: { men: 4, women: 4, army: { spearman: 6, swordsman: 4, archer: 4 } } },
  bigarmy: { name: 'Big army', hint: '8 men, 8 women, 12 spearmen, 10 swordsmen, 10 archers, 6 knights and 4 unique units.',
    forces: { men: 8, women: 8, army: { spearman: 12, swordsman: 10, archer: 10, knight: 6, '@unique': 4 } } },
};

// Fog of war chosen before the game starts. 'explore' is the classic fog: black until your
// people have seen it, then remembered (dimmed) ground. 'reveal' shows the whole map and every
// unit all game. 'dark' remembers nothing: you only ever see what your people see right now.
const FOG_MODES = {
  explore: { name: 'Explore (see part of the map)', hint: 'The map is dark until your people explore it. Explored ground stays on your map.' },
  reveal: { name: 'Everything visible', hint: 'You see the whole map and every army, all game long.' },
  dark: { name: 'Total darkness', hint: 'You see nothing but what your people see right now. Nothing is remembered.' },
};
function cleanFog(f) { return Object.hasOwn(FOG_MODES, f) ? f : 'explore'; }

// How rich the map is, chosen before the game starts. Every resource on the map (trees, berry
// bushes, deer, fish, stone, gold and iron) holds this many times its usual amount.
const RESOURCE_LEVELS = {
  verylow: { name: 'Very low', scale: 0.25, hint: 'Almost nothing to gather: every tree, mine, bush, deer and shoal holds a quarter of the usual.' },
  low: { name: 'Low', scale: 0.5, hint: 'Every resource on the map holds half the usual amount.' },
  medium: { name: 'Medium', scale: 1, hint: 'The usual amount of every resource.' },
  high: { name: 'High', scale: 2, hint: 'Every resource on the map holds twice the usual amount.' },
  veryhigh: { name: 'Very high', scale: 4, hint: 'A very rich land: every resource on the map holds four times the usual amount.' },
};
function cleanResourceLevel(r) { return Object.hasOwn(RESOURCE_LEVELS, r) ? r : 'medium'; }

// Population limit chosen before the game starts, for everyone or for each player apart.
// Houses, Town Centers and Castles still give the room; this is the most they can give.
const POP_LIMITS = [10, 25, 50, 75, 100, 150, 200, 250, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 4000];
const MIN_POP_LIMIT = 10;
const MAX_POP_LIMIT = 4000;
function cleanMaxPop(n) {
  const v = Math.floor(Number(n));
  return Number.isFinite(v) && v > 0 ? Math.min(MAX_POP_LIMIT, Math.max(MIN_POP_LIMIT, v)) : MAX_POP;
}

// One player's setup from the menu: population limit and starting forces (null = the usual start).
// Starting forces never fill more than the player's own limit (the king and his horse take 2).
function cleanPlayerSetup(s) {
  s = s && typeof s === 'object' ? s : {};
  const maxPop = cleanMaxPop(s.maxPop);
  let preset = s.preset === 'custom' || Object.hasOwn(START_PRESETS, s.preset) ? s.preset : 'standard';
  const start = preset === 'custom' ? cleanStartForces(s.start, maxPop - 2) || { men: 2, women: 2, army: {} }
    : cleanStartForces(START_PRESETS[preset].forces, maxPop - 2);
  return { maxPop, preset, start };
}

// Turns any input (from the menu or the network) into valid starting forces, or null for the usual start.
// limit: most people in all (never more than START_MAX_TOTAL).
// Names that changed: old saves (Realm saves, World Campaign, multiplayer worlds, menu settings) are
// converted when they are opened. Men-at-Arms became Swordsmen; the Paddock became part of the Stable.
const RENAMED = { manatarms: 'swordsman', manatarmssgt: 'swordsmansgt', menatarms: 'swordsmen', paddock: 'stable' };
// A copy of v with every old name changed: string values (also dotted paths like 'UNITS.manatarms')
// and object keys. Anything else is copied as it is.
function renameOld(v) {
  if (typeof v === 'string') {
    if (RENAMED[v]) return RENAMED[v];
    return v.includes('.') && v.length < 200 ? v.split('.').map((s) => RENAMED[s] || s).join('.') : v;
  }
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(renameOld);
  const out = {};
  for (const k of Object.keys(v)) out[RENAMED[k] || k] = renameOld(v[k]);
  return out;
}

function cleanStartForces(f, limit = START_MAX_TOTAL) {
  if (!f || typeof f !== 'object') return null;
  f = renameOld(f);
  let left = Math.max(0, Math.min(START_MAX_TOTAL, Math.floor(Number(limit)) || 0));
  const take = (v) => { const n = Math.min(left, START_MAX_EACH, Math.max(0, Math.floor(Number(v)) || 0)); left -= n; return n; };
  const out = { men: take(f.men), women: take(f.women), army: {} };
  const army = f.army && typeof f.army === 'object' ? f.army : {};
  for (const t of START_SOLDIERS) { const n = take(army[t]); if (n) out.army[t] = n; }
  return out;
}
