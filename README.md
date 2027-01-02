# Empires: Age of Crowns

A medieval strategy game for the PC, played in the browser: real-time battles and base building
in the spirit of Age of Empires, plus a real-time world map campaign in the spirit of Medieval:
Total War, alone or with friends. Every player has a **leader**; if the leader dies, that player is out.

![The Realm seen from above: Aldermark (blue) has taken two free towns, Valmont (red) one](docs/realm-map.png)

![Zoomed in on the same Realm: the capital's economy at work](docs/realm-town.png)

![An Aldermark town fourteen minutes into a match](docs/screenshot.png)

![The world map campaign](docs/world-map.png)

## Play

**On Windows, the easy way:** download `Empires-<version>.zip` from the [latest release](https://github.com/Yvo-Matthe/Empires/releases/latest), right-click it, choose **Extract All...** and double-click `Empires.exe`. Nothing else
needs installing. It opens the game in its own window and runs the game server inside, so single
player, the world campaign and hosting multiplayer all just work. The first time, Windows may show
"Windows protected your PC" (the program isn't signed): press **More info** > **Run anyway**. When it
asks about the firewall, allow private networks so friends can join.

- **Host:** press **Multiplayer > Show My Address for Friends** in the menu bar and send a friend
  the address (for example `192.168.1.20:8080`), then create a room or world as usual.
- **Join:** press **Multiplayer > Join a Friend's PC...** and type the host's address. Friends can
  also just open that address in a web browser.
- **Saves and settings** (saved Realms, the World Campaign, your menu choices and multiplayer
  worlds) are kept in an `Empires Data` folder next to `Empires.exe`, so keep the .exe in its own
  folder (for example `C:\Users\<you>\Games\Empires`). Move or back up that folder and your saves go
  with it. Saves from older versions (in `%APPDATA%\Empires`) are copied over the first time; the old
  copy is left where it was. If Windows won't let the game write next to the .exe (for example in
  Program Files), it keeps using `%APPDATA%\Empires`.

Build the .exe yourself with `npm install` and `npm run dist` (it lands in `dist/`; this works on
Windows and on Linux), Every change merged into `main` builds a new .exe on GitHub and publishes it as a new release (`v0.1.<n>`; the **Windows .exe** workflow in the Actions tab). `npm run desktop`
opens the app without packaging it.

**On the website:** open <https://yvo-matthe.github.io/Empires/> on a PC with a mouse and keyboard.
Realm, World Campaign and Skirmish work there. Multiplayer does not, because a website like this has no
game server. Saves stay in that browser; to move a saved Realm between the website and the Windows app,
download the save file in one and use **Load from file...** in the other. The site is GitHub Pages
serving the `main` branch (Settings > Pages > Deploy from a branch > `main`, `/ (root)`), so it updates
by itself after every merge.

**Inside the Claude app:** the game is also a Claude artifact, <https://claude.ai/artifact/MnV9RGK7VxdXxy9GLS8TXG>
(private to its owner unless shared). It is a copy, so it has to be updated after changes: ask Claude to.
Like the website it has no multiplayer. A downloaded save comes out as `.empires.json`.

**Single player** needs nothing installed: open `index.html` in Chrome, Edge or Firefox.

**Computer opponents** come in three levels, picked when you start a game or world:

- **Easy** hardly ever attacks: a small raid now and then, and only on an enemy it has found (seen, or been
  attacked by). It does not take Free Lords towns; in the World Campaign it leaves your country alone until you attack it.
- **Medium** sends a scout out, attacks enemies (players or other AIs) once it finds them, and takes the odd free town.
- **Hard** knows where everyone is, builds more barracks and a much bigger army, attacks early and often, and
  takes towns aggressively. In the World Campaign it attacks with only a small edge and spends more on troops.

**Multiplayer** (and single player) through the game server:

```sh
npm install
npm start            # serves http://localhost:8080
```

1. Both players open the game (`http://localhost:8080` on the host PC, `http://<host-ip>:8080`
   from another PC on the same network).
2. Choose an empire, open the **Multiplayer** tab and press **Create Room**.
3. Other players enter the four-letter room code and press **Join Room**.
4. The host can press **Add AI Player** to fill seats with computer opponents or allies and set
   their difficulty, and pick the map: the skirmish map or a Realm (with its year length). Everyone picks an empire and a team: players on the same team are allies
   and share vision. Up to 4 players, humans and AI in any mix (1v1, 2v2, 1v1v1v1, two friends
   against the computer, ...).
5. The host presses **Start Battle**. A player who leaves forfeits; their team fights on.

**Multiplayer world campaign** (co-op or versus):

1. Choose an empire, open the **Multiplayer** tab, pick how long a game year lasts (4 hours by
   default) and press **Create World**. The top bar shows the world code.
2. Friends enter the code and press **Join**. The empire you picked decides your side: pick the
   same empire as a friend to rule that country together (shared treasury and armies), or the
   other empire to fight each other. A country with nobody online is ruled by the computer.
3. When a battle starts, anyone on either side can choose to fight it in real time; everyone
   online on those sides joins the battle. Otherwise it is auto-resolved after 30 seconds.
4. Leave whenever you like and come back later with the same code and name. The world clock
   only runs while someone is playing, and worlds are saved in `data/worlds/` on the server, so
   they survive a restart.

To play over the internet, forward port 8080 on the host's router or deploy the server
to any Node host (set `PORT` if needed). The server runs the authoritative simulation,
so a player can only command their own units.

**Keeping strangers out.** Knowing a four-letter code is not much protection, so there are two locks:

- **Room and world passwords.** Type a password before you press **Create Battle Room** or
  **Create World**. Players then need the code *and* the password to join, and to rejoin a world
  later. The lobby shows 🔒 when a room is locked. Leave it empty for an open room.
- **Server password.** Start the server with a password and nobody can create or join anything
  without it (the menu then shows a **Server password** field):

  ```sh
  EMPIRES_PASSWORD=your-secret npm start
  ```

Passwords are stored only as salted hashes. After 5 wrong passwords or room codes within a minute,
that address has to wait a minute before trying again. Worlds created before this change stay
open (they have no password). If you play over the internet, put the server behind HTTPS (for
example a reverse proxy) so passwords are not sent in plain text.

## Modes

- **Realm:** one huge, seamless map where everything happens live, with no separate battle screens.
  Pick a size (256, 384 or 512 tiles a side; a skirmish map is 96) and how long a game year lasts.
  Coasts, lakes, rivers, mountain ranges and forests are generated for every game, the land is split
  into about 20 to 25 provinces, and roads link every town, crossing rivers on bridges and mountains
  by passes (troops march 35% faster on roads). You start in your capital with villagers, your leader
  and a small guard, and build your economy exactly as in a skirmish. Every other town belongs to the
  **Free Lords**, guarded by towers and a garrison that grows stronger the further it lies from the
  capitals. Take a town by killing its defenders and holding its square with at least 3 soldiers for
  20 seconds (or by bringing its Town Center down): the town, its Town Center and its province become
  yours. Every province pays 20 gold a minute and votes in the **World Council** at the end of each
  year (a capital's province has 3 votes): two thirds of the votes make you World Leader. Killing the
  enemy leader also wins, and a fallen ruler's towns go back to the Free Lords. Zoom out with the mouse
  wheel, or press `M`, to see the whole realm from above, with provinces in their holder's colour, and
  give orders from there. Realms can also be played in multiplayer battle rooms (the host picks the map).
  **Saving:** in a single player Realm, open the Menu (`P`) and choose **Save Game**. The game also
  autosaves every 5 minutes and when you quit. Your saves are listed under **Saved Realms** on the
  Realm tab: load, download (a backup file, or to play on another PC) or delete them, or load a
  downloaded save with **Load from file**. Save Game lets you name a save and keep it in a new slot,
  or overwrite one of the realm's earlier saves, so a realm can have as many saves as you like. There
  is one shared autosave.
- **World Campaign:** rule a country on a real-time world map. The calendar runs (pause it or
  speed it up in single player); your provinces pay gold every month. Recruit troops, then
  right-click any province to march an army there along the roads. Right-click another army, even
  one on the march, to hunt it down (enemy) or catch up and join it (yours): the chasing army makes
  a forced march (30% faster) and follows its target live as it changes course. Hostile armies that
  meet on a road fight right there, on open ground. When armies meet you choose to
  fight the battle in real time or auto-resolve it. Your king starts in your capital with a royal
  guard, behind the capital's walls. If your king falls, your reign ends; slay the enemy king and
  you win. Progress is saved in the browser.
- **City hall:** every province has one. Hire **generals** there (only an army led by a general
  or the king can march; a split-off army needs its own general) and **governors** to manage a
  province (+50% gold and 2 more recruits a month). Generals can fall in battle; governors flee
  when their province is taken.
- **World Council:** at the end of every game year the provinces vote for a World Leader. Your
  provinces vote for you (capitals have 3 votes, other provinces 1, 19 in all). The five free
  provinces in the middle vote for the country they favor most: send envoys with gifts to win
  them over, or conquer them (which makes the other free lords trust you less). A two-thirds
  majority, 13 votes, elects you World Leader and wins the game, so you also have to take land
  from your rival. A year lasts 15 minutes, 1 hour or 4 hours of real time.
- **Skirmish:** a full real-time game (economy, buildings, army) against the computer.
- **Multiplayer:** the same with friends and AI players, up to 4 players in teams (see above).

## Empires

| Empire | Leader | Strengths | Weaknesses | Unique unit |
| --- | --- | --- | --- | --- |
| **Kingdom of Aldermark** (blue) | King Edric | Knights and Paladins +20% HP · farmers +15% · Castles built 25% faster | Archers cost 25% more · Spearmen and Swordsmen 10% slower | **Royal Paladin**: elite heavy cavalry |
| **Duchy of Valmont** (red) | Duchess Isolde | Lumberjacks +15% · Towers and Castles cost 20% less stone · archers +1 range | Knights cost 25% more · farmers 10% slower | **Longbowman**: very long range archer |

New empires are a single entry in `EMPIRES` in [`js/data.js`](js/data.js) (plus a unit in `UNITS`
if it has a unique unit).

## How to play

- **Start:** a Town Center, two men and two women villagers, and your leader.
- **Economy:** five resources. Villagers gather **food** (berry bushes, hunting deer, fishing
  shoals from the shore, and farms, which never run out; an animal must be killed before it gives
  any food), **wood** (trees), **stone**, **gold** and
  **iron** (iron veins pay for armoured troops: Swordsmen, Knights and Paladins), and carry it to
  a Town Center or a Mill / Lumber Camp / Mining Camp. Houses raise your population cap; send 5 villagers into a House to make it a Big House, then 10 more to make it a new Town Center. The top bar
  shows how many villagers work each resource, and the 💤 button jumps to idle villagers.
- **Economic upgrades:** Handcarts (Town Center: carry more, walk faster), Horse Collar and Heavy
  Plough (Mill: farms), Hunting and Nets (Mill: berries, deer, fish), Felling Axes and Bow Saws
  (Lumber Camp), Iron Picks and Shaft Mining (Mining Camp: stone, gold, iron).
- **Market:** buy and sell food, wood, stone and iron for gold in lots of 100. Prices are shared by
  every player: buying raises them, selling lowers them, and they drift back over time.
- **Workers:** the Stable and the Siege Workshop only produce while **two villagers** (men or
  women) work inside. Right-click the building with villagers or press **Call workers** (`Z`);
  **Send workers out** (`X`) brings them back. Workers still count as population.
- **Horses:** the Stable (needs a Mill and the Animal Husbandry research there) breeds light horses,
  and medium and heavy horses after research at the Stable. They are units of their own that
  stand on the map. Right-click a horse with a villager or soldier to mount it, and press
  **Dismount** (`C`) to get off. A rider adds the horse's hp and armour and moves at its speed:
  **light** horses are fastest with no armour, **medium** ones slower with some armour, **heavy**
  ones slowest but heavily barded. Mounted villagers **hunt deer** from the saddle (carrying
  30 / 50 / 70 meat a trip) and can **haul**: press **Haul** (`Z`) and click a resource, or
  right-click one of your gatherers, and the rider waits there, takes the gatherers' loads and rides
  them to a drop-off, so they keep working. Ordering a rider to gather anything else (or to build)
  makes it get off the horse first; the horse waits where it was left. Knights and Royal Paladins
  leave their building on foot: give them a horse from the Stable to make cavalry. Every horse takes
  **1 population**, so a rider on a horse takes 2.
- **Repair:** every building has health and is destroyed at 0. Right-click a damaged building with
  villagers to repair it (15 hp per second each). Repairs are paid in the building's own resources
  (wood for a House, stone and gold for a Castle): a full repair from nothing costs half of what the
  building cost. Short on them, the villagers wait until you have them. Selecting a damaged building
  shows what a full repair costs.
- **Build menu:** villagers have an economy page and a military page; `X` flips between them.
- **Army:** Barracks (Militia and Spearman; Swordsman after the Sword Drill research there, then Knight after
  the Chivalry research, which needs Sword Drill first), Archery Range (Archer) and the
  Castle (your empire's unique unit). Spearmen counter cavalry, cavalry counters archers,
  archers counter infantry. Watch Towers, Town Centers and Castles shoot arrows.
- **Priests:** the **Church** (needs a Blacksmith and the **Theology** research at the University)
  turns men into Priests. A Priest never fights: he heals your wounded people and horses (and your
  allies'), 3 hp a second from 4 tiles away. Standing idle he looks after anyone wounded in sight;
  right-click a wounded unit with him to send him there. He does not heal catapults or buildings
  (villagers repair those).
- **Catapults:** a Siege Workshop (needs a Barracks) builds catapults. A catapult only shoots while
  **two units** on foot (any kind) crew it, and only moves while a **heavy horse** pulls it as well:
  press **Call crew** (`R`) on the catapult, or right-click it with them and a riderless
  heavy horse. Clicking the catapult, its horse or its crew selects all of them. It has two modes:
  **Move mode** (`W`, packed up: can travel, cannot shoot) and **Battle mode** (`E`, set up: shoots
  at anything in range, cannot move). **Ground** (`Z`, then click a spot) makes it bombard that spot:
  it rolls into range, sets up and keeps throwing there until told otherwise. Switching takes 10 seconds and needs the crew; ordering it to
  move packs it up by itself, and ordering it to attack sets it up once it is in range. Move or
  attack with the catapult and its crew and horse follow; **Release crew** (`C`) frees them, and
  ordering a crew member elsewhere frees their seat. Stones fly 10 tiles in an arc and land where the target
  stood, hurting every enemy close by; they wreck buildings but cannot hit enemies within 3 tiles.
  The engine takes no population of its own. The computer staffs its workshops, builds, crews and
  hitches catapults and uses them too.
- **Attacking animals:** right-click any animal (or attack-move click it) with soldiers, archers,
  knights or a catapult and they bring it down. They only do so when ordered. The meat stays where it
  fell for villagers to gather.
- **Attack modes:** every unit is in one of three modes, set with the buttons beside the unit panel
  or with `G`; new units are **Cautious**. **Evasive** units never pick a fight: they back away from
  enemies and attacks and carry on with their orders. **Cautious** soldiers fight enemies that come
  close or strike them, without chasing them far; villagers keep working. **Aggressive** units go
  after any enemy they see and keep at it, villagers too. Your own move and attack orders are
  carried out in every mode.
- **Victory:** kill the enemy leader (or destroy everything they have). When a leader dies, that
  player's realm crumbles. In team games the last team standing wins.

### Controls

| Input | Action |
| --- | --- |
| Left click / drag | Select (double-click selects all of a type on screen) |
| Right click | Move, gather, build/repair, attack, or set a rally point |
| Right drag (draw an arrow) | From the ground: march there and face the arrow · from a selected unit: turn where you stand |
| Arrow keys, screen edges, minimap | Scroll · mouse wheel zooms |
| `Q W E R` / `A S D F` / `Z X C V` | Command buttons (build menu, train units) |
| `Shift` while placing | Place several buildings |
| `Shift` + train button | Queue 5 units at once (a building's queue holds up to 10) |
| `H` / `L` / `.` | Select Town Center / leader / next idle villager |
| `G` | Attack mode of the selected units: Evasive, Cautious, Aggressive |
| `M` | Realm: switch between the view of the whole realm and the close-up view |
| `Ctrl+1-9`, `1-9` | Assign / select control group (double-tap to jump) |
| `Del`, `Esc`, `P` | Delete selection, cancel, pause / menu |
| `Enter` | Chat (multiplayer) |

## Development

Plain JavaScript and Canvas, no build step. The simulation (`js/game.js`, `js/ai.js`, …) has no
DOM access, so the server and the tests load the same files with Node's `vm` module
(`server/sim.js`).

```sh
npm test   # maps, realms, empires, leaders, economy (resources, techs, market), AI games, world rules, multiplayer rooms and worlds
```

| File | Purpose |
| --- | --- |
| `js/data.js` | Resources, units, buildings, economic techs, market, empires, balance |
| `js/map.js` | Procedural skirmish map with 4-fold symmetry (4 start positions) |
| `js/realm.js` | Realm maps: coasts, rivers, mountains, provinces, towns and roads |
| `js/pathfinding.js` | A* on the tile grid |
| `js/game.js` | Simulation and player commands |
| `js/ai.js` | Computer opponent (base building and battle mode) |
| `js/campaign.js` | World map rules: calendar, provinces, marching armies, World Council, auto-resolve, computer rulers |
| `js/campaign-ui.js` | World map screen |
| `js/render.js` | Procedural canvas art (terrain drawn in cached chunks, plus an overview for far zoom), fog of war, minimap |
| `js/ui.js` | HUD, selection, input |
| `js/net.js` | Multiplayer snapshots and client |
| `server/index.js` | Static file server, multiplayer battle rooms and multiplayer worlds |
