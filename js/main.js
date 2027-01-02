'use strict';
// Menus, the game loop, and wiring between simulation, renderer and UI.

const App = {
  session: null, // { game, renderer, ui, mode: 'sp' | 'mp', net, paused }
  empire: 'aldermark',
  color: null, // banner color picked in the menu (PLAYER_COLORS), null = the empire's own
  net: null,
  lobby: null,
};

function localCommands(game, pid) {
  return {
    smart: (units, x, y, target) => game.cmdSmart(pid, units, x, y, target),
    move: (units, x, y, am, face) => game.cmdMove(units, x, y, am, face),
    turn: (units, face) => game.cmdTurn(units, face),
    stop: (units) => game.cmdStop(units),
    stance: (units, s) => game.cmdStance(units, s),
    dismount: (units) => game.cmdDismount(units),
    shelter: (units, b) => game.cmdShelter(units, b),
    leave: (b) => game.cmdLeave(b),
    haul: (units, target) => game.cmdHaul(units, target),
    place: (type, tx, ty, units) => game.cmdPlace(pid, type, tx, ty, units),
    train: (b, type, female) => game.cmdTrain(b, type, female),
    callMen: (b) => game.cmdCallMen(b),
    release: (b) => game.cmdReleaseRecruits(b),
    callStaff: (b) => game.cmdCallStaff(b),
    releaseStaff: (b) => game.cmdReleaseStaff(b),
    siegeMode: (units, mode) => game.cmdSiegeMode(units, mode),
    callCrew: (cat) => game.cmdCallCrew(cat),
    bombard: (units, x, y) => game.cmdBombard(units, x, y),
    formation: (units, f) => game.cmdFormation(units, f),
    fillSquad: (units) => game.cmdFillSquad(units),
    leaveSquad: (units) => game.cmdLeaveSquad(units),
    retrain: (units, b) => game.cmdRetrain(units, b),
    discharge: (units, b) => game.cmdDischarge(units, b),
    releaseDrill: (b) => game.cmdReleaseDrill(b),
    cancel: (b, i) => game.cmdCancel(b, i),
    research: (b, tech) => game.cmdResearch(b, tech),
    cancelResearch: (b) => game.cmdCancelResearch(b),
    replant: (farms, on) => game.cmdReplant(farms, on),
    trade: (b, res, action) => game.cmdTrade(pid, b, res, action),
    rally: (b, x, y, target) => game.cmdRally(b, x, y, target),
    del: (e) => game.cmdDelete(e),
    cheat: (text) => game.cmdCheat(pid, text),
  };
}

// ---------- menu ----------
function buildMenu() {
  const cards = $('empire-cards');
  cards.innerHTML = '';
  for (const key of PLAYABLE_EMPIRES) {
    const emp = EMPIRES[key];
    const u = UNITS[emp.unique];
    const card = document.createElement('button');
    card.className = 'empire-card';
    card.dataset.key = key;
    card.style.setProperty('--pc', emp.color);
    card.style.setProperty('--tc', emp.trim);
    card.innerHTML = `<div class="shield"></div><h3>${emp.name}</h3><div class="motto">“${emp.motto}”</div>
      <p>${emp.description}</p><div class="leader">Leader: <b>👑 ${emp.leader}</b></div>
      <ul class="good">${emp.bonuses.map((b) => `<li>${b}</li>`).join('')}</ul>
      <ul class="bad">${emp.weaknesses.map((b) => `<li>${b}</li>`).join('')}</ul>
      <div class="unique">Unique unit: <b>${u.icon} ${u.name}</b></div>`;
    card.onclick = () => selectEmpire(key);
    cards.appendChild(card);
  }
  selectEmpire(App.empire);
  try { App.color = cleanColor(localStorage.getItem('empires.color')); } catch { /* storage unavailable */ }
  $('color-picks').innerHTML = PLAYER_COLORS.map((c) =>
    `<button class="swatch" data-c="${c}" style="--sw:${c}" title="${COLOR_NAMES[c]}"></button>`).join('');
  $('color-picks').querySelectorAll('.swatch').forEach((b) => { b.onclick = () => selectColor(b.dataset.c); });
  showColor();
  try { App.leader = cleanLeaderName(localStorage.getItem('empires.leader')); } catch { /* storage unavailable */ }
  $('leader-name').maxLength = LEADER_NAME_MAX;
  $('leader-name').value = App.leader || '';
  $('leader-name').oninput = () => { selectLeaderName($('leader-name').value); renderRoster(); };
  bindSound('');
  bindSound('pause-');
  // Cheat codes (CHEAT_CODES), off unless ticked; in multiplayer the host's tick counts for everyone.
  try { App.cheats = localStorage.getItem('empires.cheats') === '1'; } catch { /* storage unavailable */ }
  $('cheats').checked = !!App.cheats;
  $('cheats').onchange = () => {
    App.cheats = $('cheats').checked;
    try { localStorage.setItem('empires.cheats', App.cheats ? '1' : '0'); } catch { /* storage unavailable */ }
    if (App.net && App.lobby && App.host) App.net.send({ t: 'cheats', on: App.cheats });
  };
  showCheats(App.cheats, false);
  showLeaderName();

  document.querySelectorAll('.tab').forEach((t) => {
    t.onclick = () => {
      document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
      $('sp-panel').classList.toggle('hidden', t.dataset.tab !== 'sp');
      $('realm-panel').classList.toggle('hidden', t.dataset.tab !== 'realm');
      $('cmp-panel').classList.toggle('hidden', t.dataset.tab !== 'cmp');
      $('mp-panel').classList.toggle('hidden', t.dataset.tab !== 'mp');
      App.tab = t.dataset.tab;
      document.querySelectorAll('.mode-note').forEach((p) => p.classList.toggle('hidden', p.dataset.for !== App.tab));
      showStartForces();
      if (App.tab === 'realm') refreshSaves();
    };
  });
  initStartForces();
  $('start-sp').onclick = startSinglePlayer;
  $('realm-new').onclick = startRealm;
  $('realm-import').onclick = () => $('realm-import-file').click();
  $('realm-import-file').onchange = (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) openSavedRealm(() => unpackSave(file), file.name);
  };
  $('realm-size').innerHTML = REALM_SIZES.map((r) => `<option value="${r.key}">${r.name}</option>`).join('');
  $('realm-size').value = 'huge';
  for (const id of ['cmp-year', 'mp-year', 'realm-year']) {
    $(id).innerHTML = YEAR_LENGTHS.map((y) => `<option value="${y.key}">${y.name}</option>`).join('');
  }
  $('realm-year').value = 'hour';
  $('mp-year').value = 'long'; // multiplayer worlds run for hours: one Council vote every 4 hours
  $('cmp-new').onclick = () => openCampaign(new World({
    empire: App.empire, colors: [App.color, null], leaders: [App.leader, null], seed: Math.floor(Math.random() * 1e6), yearLen: yearLength($('cmp-year').value), humans: [0], difficulty: $('cmp-difficulty').value,
  }), {});
  $('cmp-continue').onclick = () => { const st = loadCampaignSave(); if (st) openCampaign(new World({ state: st, humans: [0] }), {}); };
  $('cmp-over-menu').onclick = () => { $('cmp-over').classList.add('hidden'); leaveCampaign(); };
  refreshContinue();
  $('mp-create').onclick = () => mpConnect({ t: 'create', startPreset: readStartForces().preset, start: readStartForces().start, maxPop: $('max-pop').value, fog: $('fog-mode').value, resources: $('res-level').value, cheats: !!App.cheats });
  $('mp-create-world').onclick = () => mpConnect({ t: 'createWorld', year: $('mp-year').value, difficulty: $('mp-world-difficulty').value });
  $('mp-join').onclick = () => mpConnect({ t: 'join', code: $('mp-code').value });
  $('mp-start').onclick = () => App.net && App.net.send({ t: 'start' });
  $('mp-add-ai').onclick = () => App.net && App.net.send({ t: 'addAi' });
  $('mp-difficulty').onchange = (e) => App.net && App.net.send({ t: 'difficulty', difficulty: e.target.value });
  $('mp-map').innerHTML = `<option value="skirmish">Skirmish map</option>` + REALM_SIZES.map((r) => `<option value="${r.key}">Realm: ${r.name}</option>`).join('');
  $('mp-room-year').innerHTML = YEAR_LENGTHS.map((y) => `<option value="${y.key}">${y.name}</option>`).join('');
  const sendMap = () => App.net && App.net.send({ t: 'map', map: $('mp-map').value, year: $('mp-room-year').value });
  $('mp-map').onchange = sendMap;
  $('mp-room-year').onchange = sendMap;
  $('mp-leave').onclick = () => mpDisconnect();
  try { $('mp-name').value = localStorage.getItem('empires.name') || ''; } catch { /* storage unavailable */ }
  // No game server behind the page (opened as a file, on the website or in the Claude app): no multiplayer.
  if (location.protocol === 'file:') showNoServer();
  else if (inClaude()) showNoServer(true);
  else {
    fetch('info').then((r) => {
      if (r.status === 404) return showNoServer(true);
      return r.json().then((info) => { if (info.serverPassword) $('mp-server-pw-row').classList.remove('hidden'); });
    }).catch(() => {});
  }
}

// True on the published page inside the Claude app, where pages may only save files through Claude.
function inClaude() { return !!(window.claude && window.claude.use); }

async function downloadSave(name, blob) {
  if (inClaude()) {
    const downloads = await window.claude.use('downloads');
    if (!downloads) throw new Error('Downloading is not available here');
    // Claude only saves a few file types, so the save goes out unpacked as .json (Load from file reads it).
    const data = blob.type === 'application/gzip'
      ? await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text()
      : await blob.text();
    await downloads.save({ filename: `${name}.empires.json`, data });
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${name}.empires`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

function showNoServer(website) {
  App.noServer = true;
  if (website) {
    $('mp-offline').textContent = 'Multiplayer is not available in this version, because it needs a game server. '
      + 'To play with friends, use the Windows app. Realm, World Campaign and Skirmish all work here.';
  }
  $('mp-offline').classList.remove('hidden');
  $('mp-form').classList.add('hidden');
}

function refreshContinue() {
  const st = loadCampaignSave();
  $('cmp-continue').disabled = !st;
  $('cmp-continue').textContent = st ? `Continue Campaign (${EMPIRES[st.empires[0]].name}, ${new World({ state: st }).dateText()})` : 'Continue Campaign';
}

// ---------- world campaign ----------
// Single player: the world runs in the browser. Multiplayer (opts.net): the server runs it.
function openCampaign(world, { me = 0, net = null } = {}) {
  showScreen('campaign');
  $('cmp-over').classList.add('hidden');
  App.campaignUI = new CampaignUI(world, {
    me, net,
    onBattle: (setup) => {
      const game = new Game({ seed: setup.seed, empires: setup.empires, colors: setup.colors, leaders: setup.leaders, ai: [false, true], battle: setup.battle, difficulty: 'normal', cheats: App.cheats });
      game.battleName = setup.name;
      launch(game, 0, localCommands(game, 0), 'sp');
      App.session.campaign = true;
    },
    onQuit: () => leaveCampaign(),
  });
  App.campaignUI.resize();
  App.campaignUI.refresh();
}

function leaveCampaign() {
  const ui = App.campaignUI;
  App.campaignUI = null;
  if (ui && ui.mp) mpDisconnect();
  showScreen('menu');
}

// Back from a real-time battle to the world map.
function returnToCampaign(retreat) {
  const s = App.session;
  if (s) s.ui.unbind();
  App.session = null;
  showScreen('campaign');
  const ui = App.campaignUI;
  ui.resize();
  if (s.worldBattle) {
    // Multiplayer: the server applies the result. Leaving early hands the troops to the computer.
    if (!s.game.over && App.net) App.net.send({ t: 'leaveBattle' });
    ui.bindNet();
    ui.refresh();
    return;
  }
  const over = s.game.over;
  ui.battleOver(retreat ? null : s.game.survivors(), over ? over.winner : -1, retreat);
}

function selectEmpire(key) {
  App.empire = key;
  document.querySelectorAll('.empire-card').forEach((c) => c.classList.toggle('selected', c.dataset.key === key));
  if ($('color-picks').firstChild) showColor();
  showLeaderName();
  if (App.net && App.lobby) App.net.send({ t: 'empire', empire: key });
}

// Your banner color. Until you pick one it follows the empire you chose.
function selectColor(c) {
  App.color = cleanColor(c);
  try { localStorage.setItem('empires.color', App.color || ''); } catch { /* storage unavailable */ }
  showColor();
  if (App.net && App.lobby) App.net.send({ t: 'color', color: App.color });
}
// Your leader's name. Left empty, it is your empire's own leader (King Edric, Duchess Isolde...).
function selectLeaderName(name) {
  App.leader = cleanLeaderName(name);
  try { localStorage.setItem('empires.leader', App.leader || ''); } catch { /* storage unavailable */ }
  if (App.net && App.lobby) App.net.send({ t: 'leader', leader: App.leader });
}
// Your clan or country name: the first row of the player table, also sent to a multiplayer room.
function myTitle() { return cleanRealmName((App.local && App.local.roster[0] || {}).title); }
function setMyTitle(v) {
  App.local.roster[0] = { ...(App.local.roster[0] || {}), title: cleanRealmName(v) };
  saveLocalSetup();
  if (App.net && App.lobby) App.net.send({ t: 'title', title: myTitle() });
}
// Sound settings (Sound in js/sound.js), the same in the main menu and the pause menu.
function bindSound(pre) {
  const mode = $(pre + 'sound-mode'), vol = $(pre + 'sound-volume');
  mode.innerHTML = Object.entries(SOUND_MODES).map(([k, name]) => `<option value="${k}">${name}</option>`).join('');
  const show = () => {
    for (const p of ['', 'pause-']) { $(p + 'sound-mode').value = Sound.mode; $(p + 'sound-volume').value = Math.round(Sound.volume * 100); }
  };
  mode.onchange = () => { Sound.setMode(mode.value); show(); Sound.click(); mode.blur(); };
  vol.oninput = () => { Sound.setVolume(vol.value / 100); show(); };
  vol.onchange = () => { Sound.click(); vol.blur(); };
  show();
}

// The cheat code tick: your own choice, or the room host's (locked) in a multiplayer lobby.
function showCheats(on, locked) {
  $('cheats').checked = !!on;
  $('cheats').disabled = locked;
  $('cheats-hint').textContent = locked ? `The host has turned cheat codes ${on ? 'on' : 'off'} for this game.`
    : `In the game press Enter and type foodstock, woodstock, stonestock, goldstock or ironstock: +${CHEAT_AMOUNT} of it; devall: +${CHEAT_ALL_AMOUNT} of everything.`;
}
function showLeaderName() {
  if ($('leader-name')) $('leader-name').placeholder = EMPIRES[App.empire].leader;
  if (App.local) renderRoster();
}
function showColor() {
  const c = App.color || EMPIRES[App.empire].color;
  document.querySelectorAll('#color-picks .swatch').forEach((b) => b.classList.toggle('selected', b.dataset.c === c));
  $('color-name').textContent = COLOR_NAMES[c] || '';
  if (App.local) renderRoster();
}

function showScreen(id) {
  for (const s of ['menu', 'pause', 'end', 'campaign']) $(s).classList.toggle('hidden', s !== id);
  $('app').classList.toggle('hidden', id === 'menu' || id === 'campaign');
  if (id === 'menu') { refreshContinue(); refreshSaves(); }
}

// ---------- single player ----------
// Who plays a single player game: you, and the computer players chosen in the menu.
function localPlayers() {
  const n = cleanPlayerCount(App.local.players), r = roster();
  return {
    empires: r.map((x) => x.empire), teams: r.map((x) => x.team), colors: r.map((x) => x.color),
    leaders: r.map((x) => x.leader), titles: r.map((x) => x.title),
    ai: [false, ...Array(n - 1).fill(true)],
    ...gameSetup(n),
  };
}
// Every player of a single player game as set in the menu's player table: empire, color,
// clan or country name, leader's name and team. Your own empire, color and leader are the
// ones picked above the table (the table changes them too).
function roster() {
  const n = cleanPlayerCount(App.local.players);
  const mine = Math.max(0, PLAYABLE_EMPIRES.indexOf(App.empire));
  const quick = localTeams(n, App.local.teams);
  return Array.from({ length: n }, (_, i) => {
    const saved = App.local.roster[i] || {};
    return {
      // Unless picked, the computer players take turns with the empires, starting with one that isn't yours.
      empire: i === 0 ? App.empire : (Object.hasOwn(EMPIRES, saved.empire) && !EMPIRES[saved.empire].hidden ? saved.empire : PLAYABLE_EMPIRES[(mine + i) % PLAYABLE_EMPIRES.length]),
      color: i === 0 ? App.color : cleanColor(saved.color),
      leader: i === 0 ? App.leader : cleanLeaderName(saved.leader),
      title: cleanRealmName(saved.title),
      team: Number.isInteger(saved.team) && saved.team >= 1 && saved.team <= n ? saved.team : quick[i],
    };
  });
}
function cleanRoster(list) {
  return (Array.isArray(list) ? list : []).slice(0, MAX_PLAYERS).map((x) => (x && typeof x === 'object' ? {
    empire: typeof x.empire === 'string' ? x.empire : null, color: cleanColor(x.color), leader: cleanLeaderName(x.leader),
    title: cleanRealmName(x.title), team: Number.isInteger(x.team) ? x.team : null,
  } : {}));
}
// Two teams: you and the players beside you (the first half) against the rest. Players start
// in that order round the map, so team mates are neighbours.
function localTeams(n, mode) {
  if (mode !== 'two') return Array.from({ length: n }, (_, i) => i + 1);
  return Array.from({ length: n }, (_, i) => (i < Math.ceil(n / 2) ? 1 : 2));
}
function startSinglePlayer() {
  const game = new Game({
    seed: Math.floor(Math.random() * 1e9),
    ...localPlayers(),
    difficulty: $('difficulty').value,
    fog: $('fog-mode').value,
    resources: $('res-level').value,
    cheats: App.cheats,
  });
  launch(game, 0, localCommands(game, 0), 'sp');
}

// ---------- realm ----------
function startRealm() {
  const btn = $('realm-new');
  btn.disabled = true;
  btn.textContent = 'Shaping the land…';
  // Let the button repaint before the map is generated.
  setTimeout(() => {
    try {
      const game = new Game({
        seed: Math.floor(Math.random() * 1e9), ...localPlayers(), difficulty: $('realm-difficulty').value,
        realm: { size: realmSize($('realm-size').value), yearLen: yearLength($('realm-year').value) },
        fog: $('fog-mode').value,
        resources: $('res-level').value,
        cheats: App.cheats,
      });
      launch(game, 0, localCommands(game, 0), 'sp');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Found your Realm';
    }
  }, 30);
}

// ---------- saved realms ----------
const AUTOSAVE_EVERY = 300; // seconds of play between autosaves

function setSaveListStatus(text, bad) {
  $('realm-save-status').textContent = text;
  $('realm-save-status').classList.toggle('bad', !!bad);
}

async function refreshSaves() {
  let saves = [];
  try { saves = await SaveStore.list(); } catch (err) { setSaveListStatus(err.message, true); }
  $('realm-save-none').classList.toggle('hidden', saves.length > 0);
  const when = (t) => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const rows = saves.map((m) => {
    const emp = EMPIRES[m.empire];
    return `<tr data-id="${escapeHtml(m.id)}">
      <td><span class="dot" style="background:${emp ? emp.color : '#888'}"></span> <b>${m.auto ? '⏱ Autosave: ' : m.name ? `${escapeHtml(m.name)}: ` : ''}${escapeHtml(m.title)}</b></td>
      <td>${escapeHtml(m.date)}</td><td>${m.provinces} province${m.provinces === 1 ? '' : 's'}</td>
      <td class="when">saved ${when(m.savedAt)}</td>
      <td><button class="primary" data-act="load">Load</button></td>
      <td><button data-act="download" title="Download this save as a file (a backup, or to play on another PC)">⬇</button></td>
      <td><button data-act="delete" title="Delete this save">🗑</button></td></tr>`;
  });
  $('realm-save-list').innerHTML = rows.join('');
  $('realm-save-list').querySelectorAll('button').forEach((btn) => {
    const id = btn.closest('tr').dataset.id;
    const meta = saves.find((m) => m.id === id);
    btn.onclick = async () => {
      if (btn.dataset.act === 'load') openSavedRealm(() => SaveStore.load(id), meta.title);
      else if (btn.dataset.act === 'download') {
        try {
          const blob = await SaveStore.loadBlob(id);
          const name = `Empires ${meta.title} ${meta.date}`.replace(/[\\/:*?"<>|]/g, '');
          await downloadSave(name, blob);
        } catch (err) { if (err.code !== 'declined') setSaveListStatus(err.message, true); }
      } else if (btn.dataset.act === 'delete') {
        if (btn.dataset.sure !== '1') { btn.dataset.sure = '1'; btn.textContent = 'Delete?'; return; }
        try { await SaveStore.remove(id); } catch (err) { setSaveListStatus(err.message, true); }
        refreshSaves();
      }
    };
  });
}

async function openSavedRealm(read, name) {
  setSaveListStatus(`Loading ${name}…`);
  try {
    const game = await read();
    if (!game.realm) throw new Error('That save is not a Realm game');
    setSaveListStatus('');
    launch(game, 0, localCommands(game, 0), 'sp', { loaded: true });
  } catch (err) {
    setSaveListStatus(`Could not load ${name}: ${err.message}`, true);
  }
}

// Saving is offered in single player Realm games.
function canSave(s) { return !!s && s.mode === 'sp' && !!s.game.realm && !s.campaign; }

async function saveSession(s, auto, opts = {}) {
  if (!canSave(s) || s.saving || s.game.over) return null;
  s.saving = true;
  // Remember where the player was looking, to come back to the same spot.
  const r = s.renderer;
  s.game.cam = r.toWorld(r.canvas.width / 2, r.canvas.height / 2);
  try {
    const meta = await SaveStore.save(s.game, { auto, ...opts });
    s.autoT = AUTOSAVE_EVERY;
    s.savedTime = s.game.time;
    return meta;
  } finally { s.saving = false; }
}

// The save panel in the pause menu: save in a new slot, or overwrite one of this realm's saves.
function openSavePanel(show = true) {
  $('save-panel').classList.toggle('hidden', !show);
  $('save-game').classList.toggle('hidden', show);
  for (const id of ['resume', 'quit']) $(id).classList.toggle('hidden', show);
  if (!show) return;
  const g = App.session.game;
  $('save-name').value = g.realmDate().text;
  $('save-status').classList.add('hidden');
  refreshSaveSlots();
}

async function refreshSaveSlots() {
  const s = App.session;
  let saves = [];
  try { saves = (await SaveStore.list()).filter((m) => !m.auto && m.realm && m.realm === s.game.saveId); } catch { /* listed as empty */ }
  const when = (t) => new Date(t).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
  $('save-slots').innerHTML = saves.length ? saves.map((m) => `<tr data-id="${escapeHtml(m.id)}">
    <td><b>${escapeHtml(m.name || m.date)}</b></td><td>${escapeHtml(m.date)}</td><td class="when">${when(m.savedAt)}</td>
    <td><button data-act="over" title="Replace this save with the game as it is now">Overwrite</button></td></tr>`).join('')
    : '<tr><td class="when">This realm has no saves yet.</td></tr>';
  $('save-slots').querySelectorAll('button').forEach((btn) => {
    const id = btn.closest('tr').dataset.id;
    btn.onclick = () => {
      if (btn.dataset.sure !== '1') { btn.dataset.sure = '1'; btn.textContent = 'Overwrite?'; return; }
      const meta = saves.find((m) => m.id === id);
      saveFromPause({ slot: id, name: meta.name });
    };
  });
}

async function saveFromPause(opts) {
  const s = App.session;
  const st = $('save-status');
  $('save-new').disabled = true;
  st.classList.remove('hidden', 'bad');
  st.textContent = 'Saving…';
  try {
    const meta = await saveSession(s, false, opts);
    st.textContent = meta ? `Saved: ${meta.name || meta.title}, ${meta.date}.` : 'Nothing to save.';
  } catch (err) {
    st.textContent = `Could not save: ${err.message}`;
    st.classList.add('bad');
  } finally {
    $('save-new').disabled = false;
    refreshSaveSlots();
  }
}

// ---------- multiplayer ----------
async function mpConnect(first) {
  const name = $('mp-name').value.trim() || 'Lord';
  try { localStorage.setItem('empires.name', name); } catch { /* storage unavailable */ }
  setMpStatus('Connecting…');
  if (!App.net) {
    App.net = new NetClient();
    try { await App.net.connect(); } catch (err) { App.net = null; setMpStatus(err.message, true); return; }
    App.net.on('error', (m) => {
      if (m.serverPassword) $('mp-server-pw-row').classList.remove('hidden');
      setMpStatus(m.text, true);
    });
    App.net.on('lobby', (m) => { App.lobby = m; renderLobby(); });
    App.net.on('you', (m) => { App.slot = m.slot; App.host = m.host; renderLobby(); });
    App.net.on('start', (m) => mpStart(m));
    App.net.on('wyou', (m) => { App.worldMe = m.country; App.worldCode = m.code; });
    App.net.on('world', (m) => {
      const ui = App.campaignUI;
      if (!ui || !ui.mp) {
        openCampaign(new World({ state: m.s, humans: [] }), { me: App.worldMe, net: App.net });
        App.campaignUI.setState(m);
        App.campaignUI.toast(`World ${m.code}${m.locked ? ' (password protected)' : ''}: share this code${m.locked ? ' and the password' : ''} so friends can join. Rejoin later with the same code, name${m.locked ? ' and password' : ''}.`);
      } else ui.setState(m);
    });
    App.net.on('close', () => {
      App.net = null;
      App.lobby = null;
      if (App.campaignUI && App.campaignUI.mp) {
        App.campaignUI = null;
        if (!App.session) showScreen('menu');
      }
      if (App.session && App.session.mode === 'mp' && !App.session.game.over) {
        App.session.ui.message('Disconnected from the server.', 'warn');
        App.session.game.over = { winner: -1, reason: 'Disconnected from the server' };
      }
      renderLobby();
      setMpStatus('Disconnected.', true);
    });
  }
  App.net.send({ ...first, name, empire: App.empire, color: App.color, leader: App.leader, title: myTitle(), password: $('mp-pw').value, serverPassword: $('mp-server-pw').value });
  setMpStatus('');
}

function mpDisconnect() {
  if (App.net) { App.net.send({ t: 'leave' }); App.net.close(); }
  App.net = null;
  App.lobby = null;
  renderLobby();
}

function setMpStatus(text, bad) {
  $('mp-status').textContent = text;
  $('mp-status').classList.toggle('bad', !!bad);
}

function renderLobby() {
  const l = App.lobby;
  $('mp-form').classList.toggle('hidden', !!l || !!App.noServer);
  $('mp-lobby').classList.toggle('hidden', !l);
  showStartForces();
  if (!l) {
    showCheats(App.cheats, false);
    setStartForces($('start-preset').value, readStartForces().start, false);
    setFog($('fog-mode').value, false);
    setResourceLevel($('res-level').value, false);
    setPopLimit(App.local.maxPop, App.local.separate, false);
    return;
  }
  $('mp-room-code').textContent = l.code;
  $('mp-room-lock').classList.toggle('hidden', !l.locked);
  const colors = resolveColors(l.players.map((p) => p.empire), l.players.map((p) => p.color));
  const rows = [];
  for (let i = 0; i < l.max; i++) {
    const p = l.players[i];
    if (!p) { rows.push(`<tr class="open"><td colspan="7">Open slot: share the code or add an AI player</td></tr>`); continue; }
    const editable = i === App.slot || (App.host && p.ai);
    const color = colors[i];
    // Colors someone else already flies are left out, so no two players look alike.
    const taken = colors.filter((c, j) => j !== i);
    const colorSel = `<select class="color-sel" data-i="${i}" data-f="color" style="--sw:${color}" ${editable ? '' : 'disabled'}>${PLAYER_COLORS
      .filter((c) => c === color || !taken.includes(c))
      .map((c) => `<option value="${c}" style="background:${c}" ${c === color ? 'selected' : ''}>${COLOR_NAMES[c]}</option>`).join('')}</select>`;
    const empireSel = `<select data-i="${i}" data-f="empire" ${editable ? '' : 'disabled'}>${PLAYABLE_EMPIRES
      .map((k) => `<option value="${k}" ${k === p.empire ? 'selected' : ''}>${EMPIRES[k].name}</option>`).join('')}</select>`;
    const teamSel = `<select data-i="${i}" data-f="team" ${editable ? '' : 'disabled'}>${Array.from({ length: l.max }, (_, t) =>
      `<option value="${t + 1}" ${t + 1 === p.team ? 'selected' : ''}>Team ${t + 1}</option>`).join('')}</select>`;
    const who = `<b>${escapeHtml(p.name)}</b>${p.ai ? ' 🤖' : ''}${i === App.slot ? ' (you)' : ''}`;
    const emp = EMPIRES[p.empire] || EMPIRES[PLAYABLE_EMPIRES[0]];
    const text = (f, v, ph, title) => `<input data-i="${i}" data-f="${f}" maxlength="${LEADER_NAME_MAX}" value="${escapeHtml(v || '')}" placeholder="${escapeHtml(ph)}" title="${title}" ${editable ? '' : 'disabled'}>`;
    const titleIn = text('title', p.title, emp.name, 'Name of the clan or country (empty: the empire\'s own name)');
    const leaderIn = `👑 ${text('leader', p.leader, emp.leader, 'Name of the leader (empty: the empire\'s own leader)')}`;
    const mine = i === App.slot;
    const remove = App.host && p.ai ? `<button class="remove" data-i="${i}" title="Remove AI player">✕</button>` : '';
    rows.push(`<tr><td>${who}</td><td>${colorSel}</td><td>${titleIn}</td><td>${mine ? emp.name : empireSel}</td><td>${leaderIn}</td><td>${teamSel}</td><td>${remove}</td></tr>`);
  }
  // Keep typing in a name field while the lobby redraws for someone else's change.
  const focus = document.activeElement && document.activeElement.closest && document.activeElement.closest('#mp-players input');
  const keep = focus ? { i: focus.dataset.i, f: focus.dataset.f, v: focus.value, at: focus.selectionStart } : null;
  $('mp-players').innerHTML = `<tr class="head"><th>Player</th><th>Color</th><th>Clan or country</th><th>Empire</th><th>Leader</th><th>Team</th><th></th></tr>` + rows.join('');
  $('mp-players').querySelectorAll('input').forEach((inp) => {
    inp.onchange = () => {
      const i = +inp.dataset.i, f = inp.dataset.f, v = inp.value;
      if (i === App.slot) {
        if (f === 'leader') { $('leader-name').value = v; selectLeaderName(v); } else setMyTitle(v);
      } else App.net.send({ t: 'setAi', i, [f]: v });
    };
  });
  if (keep) {
    const inp = $('mp-players').querySelector(`input[data-i="${keep.i}"][data-f="${keep.f}"]`);
    if (inp) { inp.value = keep.v; inp.focus(); inp.setSelectionRange(keep.at, keep.at); }
  }
  $('mp-players').querySelectorAll('select').forEach((sel) => {
    sel.onchange = () => {
      const i = +sel.dataset.i, f = sel.dataset.f, v = f === 'team' ? +sel.value : sel.value;
      if (i === App.slot) {
        if (f === 'color') selectColor(v);
        else App.net.send({ t: 'team', team: v });
      } else App.net.send({ t: 'setAi', i, [f]: v });
    };
  });
  $('mp-players').querySelectorAll('.remove').forEach((b) => { b.onclick = () => App.net.send({ t: 'removeAi', i: +b.dataset.i }); });
  $('mp-difficulty').value = l.difficulty;
  $('mp-map').value = l.map || 'skirmish';
  $('mp-room-year').value = l.year || 'long';
  $('mp-map').disabled = $('mp-room-year').disabled = !App.host;
  $('mp-room-year-wrap').classList.toggle('hidden', (l.map || 'skirmish') === 'skirmish');
  setStartForces(l.startPreset || 'standard', l.start, !App.host);
  setPopLimit(l.maxPop, l.separate, !App.host);
  setFog(l.fog, !App.host);
  setResourceLevel(l.resources, !App.host);
  showCheats(l.cheats, !App.host);
  $('mp-host-tools').classList.toggle('hidden', !App.host);
  $('mp-add-ai').disabled = l.players.length >= l.max;
  $('mp-start').classList.toggle('hidden', !App.host);
  $('mp-start').disabled = l.players.length < 2;
  $('mp-wait').classList.toggle('hidden', !!App.host);
}

// ---------- starting forces ----------
// How many men, women and soldiers of each type every player starts with (START_PRESETS).
function startSoldierName(t) {
  if (t !== '@unique') return `${UNITS[t].icon} ${UNITS[t].name}`;
  return `⭐ Unique unit (${PLAYABLE_EMPIRES.map((k) => UNITS[EMPIRES[k].unique].name).join(' / ')})`;
}
function initStartForces() {
  $('start-preset').innerHTML = Object.entries(START_PRESETS).map(([k, p]) => `<option value="${k}">${p.name}</option>`).join('') +
    `<option value="custom">Custom…</option>`;
  const field = (key, label) => `<label>${label} <input type="number" min="0" max="${START_MAX_EACH}" step="1" data-k="${key}"></label>`;
  $('start-custom').innerHTML = field('men', `${VILLAGER_ICON.man} Men`) + field('women', `${VILLAGER_ICON.woman} Women`) +
    START_SOLDIERS.map((t) => field(t, startSoldierName(t))).join('') +
    `<div class="hint">Your king is always there. At most ${START_MAX_TOTAL} in all.</div>`;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem('empires.start') || 'null'); } catch { /* storage unavailable */ }
  setStartForces(saved && saved.preset ? saved.preset : 'standard', saved && saved.start, false);
  const changed = () => {
    const f = readStartForces();
    setStartForces(f.preset, f.start, false);
    try { localStorage.setItem('empires.start', JSON.stringify(f)); } catch { /* storage unavailable */ }
    if (App.net && App.lobby && App.host) App.net.send({ t: 'forces', ...f, maxPop: $('max-pop').value });
  };
  $('start-preset').onchange = () => {
    // Custom starts from what the last preset gave.
    if ($('start-preset').value === 'custom') fillStartInputs(App.startForces || { men: 2, women: 2, army: {} });
    changed();
  };
  $('start-custom').querySelectorAll('input').forEach((inp) => { inp.onchange = changed; });
  initPopLimit();
  initFog();
  initResourceLevel();
  App.tab = 'realm';
  showStartForces();
}

// ---------- population limit, and start for each player apart ----------
// App.local holds the single player choice: { maxPop, separate, per: [setup for you, for the computer] }.
// In a multiplayer lobby the host's choice (sent by the server) is shown instead.
function popOptions(selected) {
  const list = POP_LIMITS.includes(selected) ? POP_LIMITS : [...POP_LIMITS, selected].sort((a, b) => a - b);
  return list.map((n) => `<option value="${n}" ${n === selected ? 'selected' : ''}>${n}${n === MAX_POP ? ' (usual)' : n > 1000 ? ' (can get slow)' : ''}</option>`).join('');
}
function presetOptions(selected) {
  return Object.entries(START_PRESETS).map(([k, p]) => `<option value="${k}" ${k === selected ? 'selected' : ''}>${p.name}</option>`).join('') +
    `<option value="custom" ${selected === 'custom' ? 'selected' : ''}>Custom…</option>`;
}
function saveLocalSetup() {
  try { localStorage.setItem('empires.setup', JSON.stringify(App.local)); } catch { /* storage unavailable */ }
}
// The shared choice (Start with + Max population) as one player's setup.
function sharedSetup() {
  const f = readStartForces();
  return cleanPlayerSetup({ maxPop: $('max-pop').value, preset: f.preset, start: f.start });
}
function initPopLimit() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem('empires.setup') || 'null'); } catch { /* storage unavailable */ }
  saved = saved && typeof saved === 'object' ? saved : {};
  App.local = {
    maxPop: cleanMaxPop(saved.maxPop), separate: !!saved.separate,
    per: Array.isArray(saved.per) ? saved.per.slice(0, MAX_PLAYERS).map(cleanPlayerSetup) : [],
    players: cleanPlayerCount(saved.players), teams: saved.teams === 'two' ? 'two' : 'ffa',
    roster: cleanRoster(saved.roster),
  };
  initPlayerCount();
  setPopLimit(App.local.maxPop, App.local.separate, false);
  $('max-pop').onchange = () => {
    const n = cleanMaxPop($('max-pop').value);
    if (App.net && App.lobby) {
      if (App.host) App.net.send({ t: 'forces', ...readStartForces(), maxPop: n });
      return;
    }
    App.local.maxPop = n;
    saveLocalSetup();
  };
  $('setup-separate').onchange = () => {
    const on = $('setup-separate').checked;
    if (App.net && App.lobby) {
      if (App.host) App.net.send({ t: 'separate', on });
      return;
    }
    App.local.separate = on;
    // Each player starts from the shared choice.
    if (on) for (let i = 0; i < MAX_PLAYERS; i++) if (!App.local.per[i]) App.local.per[i] = sharedSetup();
    saveLocalSetup();
    setPopLimit(App.local.maxPop, on, false);
  };
}
// How many players a single player Skirmish or Realm has (you + computer players), and teams.
function initPlayerCount() {
  $('player-count').innerHTML = Array.from({ length: MAX_PLAYERS - 1 }, (_, i) => i + 2)
    .map((n) => `<option value="${n}">${n} (you + ${n - 1} computer${n > 2 ? 's' : ''})</option>`).join('');
  const show = () => {
    $('player-count').value = App.local.players;
    $('team-mode').value = App.local.teams;
    $('players-hint').textContent = App.local.players > 4 ? 'More than 4 players: the battle map is bigger.' : '';
    renderRoster();
  };
  $('player-count').onchange = () => {
    App.local.players = cleanPlayerCount($('player-count').value);
    saveLocalSetup();
    show();
    if (App.local.separate) renderSetupPlayers(false);
  };
  // A quick way to set every team number at once; the table can still change each one.
  $('team-mode').onchange = () => {
    const v = $('team-mode').value;
    if (v === 'ffa' || v === 'two') {
      App.local.teams = v;
      for (const x of App.local.roster) if (x) delete x.team;
      saveLocalSetup();
    }
    show();
  };
  show();
}
// The player table of a single player game: one row per player.
function renderRoster() {
  const table = $('player-table');
  if (!table) return;
  const r = roster(), n = r.length;
  const colors = resolveColors(r.map((x) => x.empire), r.map((x) => x.color));
  // Teams that match neither quick choice show as "Own teams".
  const teams = r.map((x) => x.team), same = (a) => a.every((t, i) => t === teams[i]);
  const mode = same(localTeams(n, 'ffa')) ? 'ffa' : same(localTeams(n, 'two')) ? 'two' : 'own';
  $('team-mode').querySelector('option[value="own"]').hidden = mode !== 'own';
  $('team-mode').value = mode;
  const rows = r.map((x, i) => {
    const color = colors[i], taken = colors.filter((c, j) => j !== i);
    const colorSel = `<select class="color-sel" data-i="${i}" data-f="color" style="--sw:${color}" title="Banner color">${PLAYER_COLORS
      .filter((c) => c === color || !taken.includes(c))
      .map((c) => `<option value="${c}" style="background:${c}" ${c === color ? 'selected' : ''}>${COLOR_NAMES[c]}</option>`).join('')}</select>`;
    const empireSel = `<select data-i="${i}" data-f="empire" title="Empire">${PLAYABLE_EMPIRES
      .map((k) => `<option value="${k}" ${k === x.empire ? 'selected' : ''}>${EMPIRES[k].name}</option>`).join('')}</select>`;
    const text = (f, v, ph, title) => `<input data-i="${i}" data-f="${f}" maxlength="${LEADER_NAME_MAX}" value="${escapeHtml(v || '')}" placeholder="${escapeHtml(ph)}" title="${title}">`;
    const teamSel = `<select data-i="${i}" data-f="team" title="Players on the same team are allies">${Array.from({ length: n }, (_, t) =>
      `<option value="${t + 1}" ${t + 1 === x.team ? 'selected' : ''}>Team ${t + 1}</option>`).join('')}</select>`;
    const who = i === 0 ? 'You' : `Computer${n > 2 ? ` ${i}` : ''} 🤖`;
    // Your empire is picked on the cards above, so your row only names it.
    const mine = i === 0;
    return `<tr><td><b>${who}</b></td><td>${colorSel}</td><td>${text('title', x.title, EMPIRES[x.empire].name, 'Name of the clan or country (empty: the empire\'s own name)')}</td>
      <td>${mine ? EMPIRES[x.empire].name : empireSel}</td><td>👑 ${text('leader', x.leader, EMPIRES[x.empire].leader, 'Name of the leader (empty: the empire\'s own leader)')}</td><td>${teamSel}</td></tr>`;
  });
  table.innerHTML = `<tr class="head"><th></th><th>Color</th><th>Clan or country</th><th>Empire</th><th>Leader</th><th>Team</th></tr>` + rows.join('');
  table.querySelectorAll('select, input').forEach((el) => {
    const set = () => {
      const i = +el.dataset.i, f = el.dataset.f, v = el.value;
      if (i === 0 && f === 'color') return selectColor(v);
      if (i === 0 && f === 'leader') { $('leader-name').value = v; selectLeaderName(v); return; }
      if (i === 0 && f === 'title') return setMyTitle(v);
      App.local.roster[i] = { ...(App.local.roster[i] || {}), [f]: f === 'team' ? +v : v };
      saveLocalSetup();
      if (el.tagName === 'SELECT') renderRoster();
    };
    if (el.tagName === 'INPUT') el.oninput = set; else el.onchange = set;
  });
}
function setPopLimit(maxPop, separate, locked) {
  maxPop = cleanMaxPop(maxPop);
  $('max-pop').innerHTML = popOptions(maxPop);
  $('max-pop').disabled = locked;
  $('setup-separate').checked = !!separate;
  $('setup-separate').disabled = locked;
  // With a setup for each player the shared choice is hidden.
  for (const el of [$('start-preset').parentElement, $('start-hint'), $('pop-row')]) el.classList.toggle('hidden', !!separate);
  if (separate) $('start-custom').classList.add('hidden');
  else $('start-custom').classList.toggle('hidden', $('start-preset').value !== 'custom');
  $('setup-players').classList.toggle('hidden', !separate);
  if (separate) renderSetupPlayers(locked);
}
// One row per player: max population, Start with, and the numbers when Custom.
function setupRows() {
  const l = App.lobby;
  if (l) return l.players.map((p, i) => ({ name: `${p.name}${p.ai ? ' 🤖' : ''}${i === App.slot ? ' (you)' : ''}`, setup: cleanPlayerSetup(p.setup) }));
  const n = cleanPlayerCount(App.local.players), teams = localTeams(n, App.local.teams);
  return Array.from({ length: n }, (_, i) => {
    const name = i === 0 ? 'You' : `Computer${n > 2 ? ` ${i}` : ''} 🤖${App.local.teams === 'two' && teams[i] === 1 ? ' (ally)' : ''}`;
    return { name, setup: App.local.per[i] || sharedSetup() };
  });
}
function renderSetupPlayers(locked) {
  const dis = locked ? 'disabled' : '';
  const rows = setupRows().map(({ name, setup }, i) => {
    let html = `<tr data-i="${i}"><td><b>${escapeHtml(name)}</b></td>
      <td><label>Max population <select data-f="maxPop" ${dis}>${popOptions(setup.maxPop)}</select></label></td>
      <td><label>Start with <select data-f="preset" ${dis}>${presetOptions(setup.preset)}</select></label></td></tr>`;
    if (setup.preset === 'custom') {
      const f = setup.start;
      const field = (key, label, v) => `<label>${label} <input type="number" min="0" max="${START_MAX_EACH}" step="1" data-k="${key}" value="${v}" ${dis}></label>`;
      html += `<tr data-i="${i}" class="custom-row"><td></td><td colspan="2"><div class="forces-grid">` +
        field('men', `${VILLAGER_ICON.man} Men`, f.men) + field('women', `${VILLAGER_ICON.woman} Women`, f.women) +
        START_SOLDIERS.map((t) => field(t, startSoldierName(t), f.army[t] || 0)).join('') + `</div></td></tr>`;
    }
    return html;
  });
  $('setup-players').innerHTML = rows.join('');
  $('setup-players').querySelectorAll('select, input').forEach((el) => {
    el.onchange = () => {
      const i = +el.closest('tr').dataset.i;
      const old = setupRows()[i].setup;
      const raw = { maxPop: old.maxPop, preset: old.preset, start: old.start };
      if (el.dataset.f) raw[el.dataset.f] = el.value;
      // Custom starts from what the last preset gave.
      if (raw.preset === 'custom' && old.preset !== 'custom') raw.start = old.start || { men: 2, women: 2, army: {} };
      if (el.dataset.k) {
        raw.start = { men: old.start.men, women: old.start.women, army: { ...old.start.army } };
        if (el.dataset.k === 'men' || el.dataset.k === 'women') raw.start[el.dataset.k] = el.value; else raw.start.army[el.dataset.k] = el.value;
      }
      const setup = cleanPlayerSetup(raw);
      if (App.net && App.lobby) { if (App.host) App.net.send({ t: 'playerSetup', i, setup }); return; }
      App.local.per[i] = setup;
      saveLocalSetup();
      // Typed numbers are already on screen; a new preset or Custom needs a new table.
      if (!el.dataset.k) renderSetupPlayers(false);
    };
  });
}
// What a new single player game gets: the same for both players, or each player's own.
function gameSetup(n) {
  if (!App.local.separate) return { start: readStartForces().start, maxPop: cleanMaxPop($('max-pop').value) };
  const per = Array.from({ length: n }, (_, i) => cleanPlayerSetup(App.local.per[i] || sharedSetup()));
  return { start: per.map((x) => x.start), maxPop: per.map((x) => x.maxPop) };
}

// Fog of war (FOG_MODES): explore, see everything, or total darkness.
function initFog() {
  $('fog-mode').innerHTML = Object.entries(FOG_MODES).map(([k, f]) => `<option value="${k}">${f.name}</option>`).join('');
  let saved = null;
  try { saved = localStorage.getItem('empires.fog'); } catch { /* storage unavailable */ }
  setFog(saved, false);
  $('fog-mode').onchange = () => {
    setFog($('fog-mode').value, false);
    try { localStorage.setItem('empires.fog', $('fog-mode').value); } catch { /* storage unavailable */ }
    if (App.net && App.lobby && App.host) App.net.send({ t: 'fog', fog: $('fog-mode').value });
  };
}
function setFog(fog, locked) {
  fog = cleanFog(fog);
  $('fog-mode').value = fog;
  $('fog-hint').textContent = FOG_MODES[fog].hint;
  $('fog-mode').disabled = locked;
}
// How rich the map is (RESOURCE_LEVELS): very low to very high.
function initResourceLevel() {
  $('res-level').innerHTML = Object.entries(RESOURCE_LEVELS).map(([k, r]) => `<option value="${k}">${r.name}</option>`).join('');
  let saved = null;
  try { saved = localStorage.getItem('empires.resources'); } catch { /* storage unavailable */ }
  setResourceLevel(saved, false);
  $('res-level').onchange = () => {
    setResourceLevel($('res-level').value, false);
    try { localStorage.setItem('empires.resources', $('res-level').value); } catch { /* storage unavailable */ }
    if (App.net && App.lobby && App.host) App.net.send({ t: 'resources', resources: $('res-level').value });
  };
}
function setResourceLevel(r, locked) {
  r = cleanResourceLevel(r);
  $('res-level').value = r;
  $('res-hint').textContent = RESOURCE_LEVELS[r].hint;
  $('res-level').disabled = locked;
}
function fillStartInputs(f) {
  $('start-custom').querySelectorAll('input').forEach((inp) => {
    const k = inp.dataset.k;
    inp.value = k === 'men' || k === 'women' ? f[k] : (f.army[k] || 0);
  });
}
// The choice in the menu: { preset, start } where start is null for the usual start.
function readStartForces() {
  const preset = $('start-preset').value;
  if (preset !== 'custom') return { preset, start: START_PRESETS[preset] ? START_PRESETS[preset].forces : null };
  const raw = { army: {} };
  $('start-custom').querySelectorAll('input').forEach((inp) => {
    const k = inp.dataset.k;
    if (k === 'men' || k === 'women') raw[k] = inp.value; else raw.army[k] = inp.value;
  });
  return { preset, start: cleanStartForces(raw) };
}
function setStartForces(preset, start, locked) {
  if (preset !== 'custom' && !START_PRESETS[preset]) preset = 'standard';
  $('start-preset').value = preset;
  const custom = preset === 'custom';
  const f = custom ? cleanStartForces(start) || { men: 2, women: 2, army: {} } : START_PRESETS[preset].forces;
  if (custom) fillStartInputs(f);
  App.startForces = f || { men: 2, women: 2, army: {} };
  $('start-custom').classList.toggle('hidden', !custom);
  $('start-hint').textContent = custom ? '' : START_PRESETS[preset].hint;
  $('start-preset').disabled = locked;
  $('start-custom').querySelectorAll('input').forEach((inp) => { inp.disabled = locked; });
}
// Realm and Skirmish use it; a multiplayer room shows the host's choice in its lobby.
// The World Campaign starts with armies on the world map instead.
function showStartForces() {
  const tab = App.tab || 'realm';
  const table = tab === 'realm' || tab === 'sp' || (tab === 'mp' && !!App.lobby);
  $('start-forces').classList.toggle('hidden', !table);
  // Your color and leader are picked in the player table; these rows are for screens without one.
  $('mine-rows').classList.toggle('hidden', table);
  // It sits above the start button: in a lobby that is inside the room.
  const before = tab === 'mp' && App.lobby ? $('mp-start') : $('realm-panel');
  if ($('start-forces').nextElementSibling !== before) before.before($('start-forces'));
  // A multiplayer room has its own player list in the lobby.
  $('players-row').classList.toggle('hidden', tab === 'mp');
}

function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`); }

function mpStart(m) {
  const game = new Game({ seed: m.seed, empires: m.empires, ai: m.ai, teams: m.teams, difficulty: m.difficulty, viewer: m.you, battle: m.battle, realm: m.realm, start: m.start, maxPop: m.maxPop, fog: m.fog, resources: m.resources, colors: m.colors, leaders: m.leaders, titles: m.titles, cheats: m.cheats });
  game.ais = game.players.map(() => null); // the server plays the AI players
  game.battleName = m.battleName;
  $('cmp-battle').classList.add('hidden');
  game.players.forEach((p, i) => { p.name = m.names[i]; });
  const net = App.net;
  launch(game, m.you, netCommands(net, game, m.you), 'mp');
  App.session.worldBattle = !!m.world;
  const ui = App.session.ui;
  net.on('snap', (s) => { for (const ev of applySnapshot(game, s)) ui.handleEvent(ev); });
  net.on('notice', (n) => ui.message(n.text + '.', 'warn'));
  net.on('chat', (c) => ui.message(`${c.team ? '[Team] ' : ''}${c.from}: ${c.text}`, 'chat'));
  net.on('lobby', (l) => { App.lobby = l; });
  const allies = game.players.filter((p) => p.id !== m.you && game.isAlly(p.id, m.you)).map((p) => p.name);
  if (m.world) return;
  ui.message(`Battle begins! You lead the ${EMPIRES[m.empires[m.you]].name}${allies.length ? `, allied with ${allies.join(', ')}` : ''}. Press Enter to chat.`);
}

// ---------- session ----------
function launch(game, player, cmd, mode, { loaded = false } = {}) {
  if (App.session) App.session.ui.unbind();
  showScreen(null);
  $('app').classList.remove('hidden');
  const canvas = $('view');
  const renderer = new Renderer(canvas, game);
  const ui = new UI({ game, renderer, cmd, player, multiplayer: mode === 'mp', onPause: () => togglePause() });
  App.session = { game, renderer, ui, mode, paused: false, acc: 0, last: performance.now(), miniT: 0, ended: false, autoT: AUTOSAVE_EVERY };
  resize();
  const mine = game.entities.filter((e) => e.owner === player && !e.dead);
  const tc = mine.find((e) => e.type === 'towncenter');
  if (loaded && game.cam) renderer.centerOn(game.cam.x, game.cam.y);
  else if (tc) renderer.centerOn(tc.x, tc.y + 40);
  else renderer.centerOn(mine.reduce((t, e) => t + e.x, 0) / mine.length + 200, mine.reduce((t, e) => t + e.y, 0) / mine.length - 150);
  ui.select(game.entities.filter((e) => e.owner === player && e.entity === 'unit'), { quiet: true });
  $('chat').classList.add('hidden');
  if (game.cheats) ui.message('🪄 Cheat codes are on in this game. Press Enter to type one.');
  if (loaded) ui.message(`Welcome back! The ${game.players[player].empire.name} carries on in ${game.realmDate().text}.`);
  else if (game.battle) ui.message(`${game.battleName}! Lead your army and keep ${game.leaderName(player)} alive.`);
  else if (game.realm) {
    const cap = game.map.sites.find((s) => s.capital === player);
    ui.message(`Long live the ${game.players[player].empire.name}! ${cap.name} is your capital. Take the towns of the Free Lords and win the World Council, or slay the enemy leader.`);
  } else if (mode === 'sp') ui.message(`Long live the ${game.players[player].empire.name}! Keep ${game.leaderName(player)} alive and defeat the enemy leader.`);
}

function togglePause() {
  const s = App.session;
  if (!s || s.ended) return;
  const showing = !$('pause').classList.contains('hidden');
  if (showing) { $('pause').classList.add('hidden'); s.paused = false; return; }
  s.paused = s.mode === 'sp';
  $('pause-title').textContent = s.mode === 'sp' ? 'Paused' : 'Menu';
  openSavePanel(false);
  $('save-game').classList.toggle('hidden', !canSave(s));
  $('quit').textContent = s.campaign ? 'Retreat (auto-resolve the battle)'
    : s.worldBattle ? 'Leave the battle (the computer commands your troops)' : 'Quit to Main Menu';
  $('pause').classList.remove('hidden');
}

function quitToMenu() {
  const s = App.session;
  // Leaving a Realm game keeps it in the autosave slot.
  if (canSave(s) && !s.game.over && s.savedTime !== s.game.time) saveSession(s, true).then(() => refreshSaves()).catch(() => {});
  if (s && (s.campaign || s.worldBattle) && App.campaignUI) { $('pause').classList.add('hidden'); returnToCampaign(!s.ended); return; }
  if (s) s.ui.unbind();
  App.session = null;
  if (App.net) mpDisconnect();
  showScreen('menu');
}

function showEnd() {
  const s = App.session;
  s.ended = true;
  const g = s.game, me = s.ui.player, over = g.over;
  const won = over.team != null ? g.players[me].team === over.team : over.winner === me;
  $('end-title').textContent = won ? 'Victory!' : over.winner === -1 ? 'Game Over' : 'Defeat';
  $('end-title').className = won ? 'win' : 'lose';
  $('end-reason').textContent = over.reason || (won ? 'Your enemies are vanquished. Your empire reigns supreme.' : 'Your reign has ended.');
  const t = Math.floor(over.time || g.time);
  const players = g.players.filter((p) => !p.neutral);
  $('end-stats').innerHTML = `<tr><th></th>${players.map((p) => `<th style="color:${p.color}">${escapeHtml(g.playerName(p.id))}</th>`).join('')}</tr>` +
    [['Units trained', 'trained'], ['Enemies killed', 'killed'], ['Units/buildings lost', 'lost'], ['Resources gathered', 'gathered'], ['Buildings built', 'built']]
      .map(([label, k]) => `<tr><td>${label}</td>${players.map((p) => `<td>${Math.floor(p.stats[k])}</td>`).join('')}</tr>`).join('') +
    `<tr><td>Game time</td><td colspan="${players.length}">${Math.floor(t / 60)}m ${t % 60}s</td></tr>`;
  $('end-menu').textContent = s.campaign || s.worldBattle ? 'Return to World Map' : 'Main Menu';
  $('end').classList.remove('hidden');
}

function resize() {
  const c = $('view');
  c.width = c.clientWidth;
  c.height = c.clientHeight;
  if (App.session) App.session.renderer.clampCam();
  if (App.campaignUI) App.campaignUI.resize();
}

function frame(now) {
  requestAnimationFrame(frame);
  const s = App.session;
  const fdt = Math.min(0.1, (now - (App.lastFrame || now)) / 1000);
  App.lastFrame = now;
  if (!s) {
    if (App.campaignUI && !$('campaign').classList.contains('hidden')) { App.campaignUI.update(fdt); App.campaignUI.draw(); }
    return;
  }
  const dt = Math.min(0.1, (now - s.last) / 1000);
  s.last = now;
  const g = s.game;
  if (s.mode === 'sp') {
    if (!s.paused && !g.over) {
      s.acc += dt;
      let steps = 0;
      while (s.acc >= TICK && steps < 5) { g.step(); s.acc -= TICK; steps++; }
      if (steps === 5) s.acc = 0;
      for (const ev of g.events) s.ui.handleEvent(ev);
      g.events.length = 0;
      if (canSave(s)) {
        s.autoT -= dt;
        if (s.autoT <= 0 && !s.saving) {
          s.autoT = AUTOSAVE_EVERY;
          saveSession(s, true).then(() => s.ui.message('Autosaved.')).catch((err) => s.ui.message(`Autosave failed: ${err.message}`, 'warn'));
        }
      }
    }
  } else {
    interpolate(g, dt);
    g.visionT -= dt;
    if (g.visionT <= 0) { g.visionT = 0.25; g.computeVision(); }
  }
  if (!s.paused) s.ui.update(dt);
  s.renderer.render(s.ui);
  s.miniT -= dt;
  if (s.miniT <= 0) { s.miniT = 0.25; s.ui.drawMinimap(); }
  if (g.over && !s.ended) showEnd();
}

window.addEventListener('resize', resize);
window.addEventListener('load', () => {
  buildMenu();
  $('resume').onclick = () => togglePause();
  $('save-game').onclick = () => openSavePanel(true);
  $('save-close').onclick = () => openSavePanel(false);
  $('save-new').onclick = () => saveFromPause({ name: $('save-name').value });
  $('save-name').onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') $('save-new').click(); };
  $('quit').onclick = () => quitToMenu();
  $('end-menu').onclick = () => quitToMenu();
  showScreen('menu');
  requestAnimationFrame(frame);
});
