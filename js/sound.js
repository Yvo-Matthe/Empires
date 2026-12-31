'use strict';
// Game sounds. Everything is made on the fly with the Web Audio API (no sound files), and the
// units speak through the computer's own voices (speechSynthesis, which Windows provides).
// The UI calls: Sound.select(list, player), Sound.order(units, kind, target) and Sound.ambient(...).

const SOUND_MODES = { all: 'Everything', effects: 'Sounds, no voices', off: 'Off' };

// What units say. Picked at random; the same line is not said twice in a row.
const VOICE_LINES = {
  select: {
    peasant: ['Yes?', 'Ready to work.', 'What is it?', 'At your service.', 'Yes, my liege?', 'What needs doing?'],
    militia: ['Uh, ready!', 'We will do our best.', 'Pitchforks ready.', 'Yes?'],
    soldier: ['Ready for battle!', 'Your orders?', 'Awaiting orders.', 'Steel ready.', 'Yes, my liege!'],
    archer: ['Bow ready.', 'Arrows nocked.', 'Point the way.', 'Eyes on the field.'],
    knight: ['For honour!', 'My sword is yours.', 'Command me.', 'Ready to ride.'],
    sergeant: ['The men are ready!', 'Squad, attention!', 'Form up!', 'Orders, my liege?'],
    leader: ['Speak.', 'What news?', 'The realm awaits.', 'I am listening.'],
  },
  move: ['On my way.', 'Moving out.', 'As you wish.', 'Aye.', 'Right away.', 'Going.'],
  attack: ['To arms!', 'Charge!', 'For the crown!', 'Attack!', 'Have at them!'],
  attackWorker: ['I will try!', 'For our homes!', 'Take that!'],
  gather: {
    tree: ['Chopping wood.', 'To the trees.'],
    berries: ['Picking berries.', 'Gathering food.'],
    farm: ['To the fields.', 'Off to farm.'],
    deer: ['Going hunting.', 'Fresh meat tonight.'],
    goat: ['Going hunting.', 'Goat stew tonight.'],
    boar: ['A boar! Careful now.', 'Spears ready.'],
    elephant: ['An elephant? We need more hands!', 'Stay together, men!'],
    fish: ['Gone fishing.', 'To the water.'],
    stone: ['To the quarry.', 'Cutting stone.'],
    gold: ['Gold, you say?', 'To the gold mine.'],
    iron: ['Digging for iron.', 'To the mine.'],
    any: ['Off to work.', 'I will fetch it.'],
  },
  build: ['I will build it.', 'Hammer and nails!', 'Right away.', 'Building.'],
  enlist: ['I will take up arms.', 'Off to the barracks.'],
  retrain: ['Back to drill.', 'Time to practise.'],
  mount: ['Mounting up.', 'Into the saddle.'],
  crew: ['To the catapult!', 'Man the engine!'],
  staff: ['I will work in there.', 'Going inside.'],
  shelter: ['To safety.', 'Within the walls.'],
  squad: ['Joining the squad.', 'Falling in.'],
  haul: ['I will carry it.', 'Hauling.'],
  hitch: [],
};

const Sound = {
  ctx: null,
  master: null,
  mode: 'all',
  volume: 0.7,
  lastLine: {},
  lastSpeak: 0,
  lastAmbient: 0,
  lastStep: 0,
  ambientT: 0,
  voices: [],
  seen: new WeakMap(), // where each horse was at the last look, to hear if it moves

  init() {
    try {
      const m = localStorage.getItem('empires.sound');
      if (SOUND_MODES[m]) this.mode = m;
      const v = parseFloat(localStorage.getItem('empires.volume'));
      if (v >= 0 && v <= 1) this.volume = v;
    } catch { /* storage unavailable */ }
    if (typeof speechSynthesis !== 'undefined') {
      const load = () => { this.voices = speechSynthesis.getVoices(); };
      load();
      speechSynthesis.onvoiceschanged = load;
    }
  },

  setMode(m) {
    if (!SOUND_MODES[m]) return;
    this.mode = m;
    if (m !== 'all' && typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
    try { localStorage.setItem('empires.sound', m); } catch { /* storage unavailable */ }
  },

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master) this.master.gain.value = this.volume;
    try { localStorage.setItem('empires.volume', String(this.volume)); } catch { /* storage unavailable */ }
  },

  // The audio context can only start after a click, so it is made on first use.
  audio() {
    if (this.mode === 'off' || typeof AudioContext === 'undefined') return null;
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noiseBuf = this.ctx.createBuffer(1, len, len);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended' && this.ctx.resume) this.ctx.resume().catch(() => {});
    return this.ctx;
  },

  // ---------- building blocks ----------
  // An output for one sound: its loudness and where it sits left to right (-1..1).
  out(vol = 1, pan = 0) {
    const ctx = this.ctx, g = ctx.createGain();
    g.gain.value = vol;
    if (pan && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      g.connect(p); p.connect(this.master);
    } else g.connect(this.master);
    return g;
  },

  // A tone with a quick attack and a decay; freq may slide to `to`.
  tone(dest, { freq, to, type = 'sine', at = 0, dur = 0.2, vol = 0.3, attack = 0.005, vib = 0, vibRate = 6 }) {
    const ctx = this.ctx, t = ctx.currentTime + at;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    if (vib) {
      const l = ctx.createOscillator(), lg = ctx.createGain();
      l.frequency.value = vibRate; lg.gain.value = vib;
      l.connect(lg); lg.connect(o.frequency);
      l.start(t); l.stop(t + dur + 0.05);
    }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest);
    o.start(t); o.stop(t + dur + 0.05);
    return o;
  },

  // A burst of filtered noise (thumps, rustles, breath).
  noise(dest, { at = 0, dur = 0.15, vol = 0.3, filter = 'lowpass', freq = 800, to, q = 1, attack = 0.004 }) {
    const ctx = this.ctx, t = ctx.currentTime + at;
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = this.noiseBuf;
    s.loop = true;
    f.type = filter; f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    if (to) f.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(dest);
    s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05);
  },

  // A struck metal or bell: a few out-of-tune partials that ring out.
  ring(dest, { freq, at = 0, dur = 1.2, vol = 0.2, partials = [1, 2.76, 5.4, 8.93] }) {
    partials.forEach((p, i) => this.tone(dest, { freq: freq * p, at, dur: dur / (1 + i * 0.6), vol: vol / (1 + i), attack: 0.002 }));
  },

  // ---------- sounds ----------
  neigh(vol = 1, pan = 0) {
    if (!this.audio()) return;
    const d = this.out(1.6 * vol, pan), bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 1400; bp.Q.value = 1.2;
    bp.connect(d);
    const base = 0.9 + Math.random() * 0.25;
    // A rising cry, then a shaking fall: the whinny.
    this.tone(bp, { freq: 520 * base, to: 1250 * base, type: 'sawtooth', dur: 0.35, vol: 0.35, attack: 0.05, vib: 40, vibRate: 18 });
    this.tone(bp, { freq: 1250 * base, to: 420 * base, type: 'sawtooth', at: 0.32, dur: 0.85, vol: 0.32, attack: 0.02, vib: 110, vibRate: 22 });
    this.noise(d, { at: 0.05, dur: 0.9, vol: 0.06, filter: 'bandpass', freq: 2200, q: 0.8 });
    this.snort(0.6 * vol, pan, 1.2);
  },

  snort(vol = 1, pan = 0, at = 0) {
    if (!this.audio()) return;
    const d = this.out(vol, pan);
    this.noise(d, { at, dur: 0.12, vol: 0.4, freq: 900, to: 400, q: 2 });
    this.noise(d, { at: at + 0.16, dur: 0.22, vol: 0.3, freq: 700, to: 250, q: 2 });
  },

  hoof(vol = 1, pan = 0, at = 0) {
    if (!this.audio()) return;
    const d = this.out(vol, pan);
    this.noise(d, { at, dur: 0.05, vol: 0.35, filter: 'bandpass', freq: 1200, q: 3 });
    this.tone(d, { freq: 260, to: 140, at, dur: 0.07, vol: 0.2 });
  },

  // A deer's short bleat, sometimes doubled.
  deer(vol = 1, pan = 0) {
    if (!this.audio()) return;
    const d = this.out(1.8 * vol, pan), bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 1100; bp.Q.value = 1.5;
    bp.connect(d);
    const f = 620 + Math.random() * 180, n = Math.random() < 0.4 ? 2 : 1;
    for (let i = 0; i < n; i++) {
      this.tone(bp, { freq: f, to: f * 0.62, type: 'sawtooth', at: i * 0.4, dur: 0.36, vol: 0.4, attack: 0.02, vib: 30, vibRate: 28 });
    }
  },

  // A goat's quick, shaky bleat.
  goat(vol = 1, pan = 0) {
    if (!this.audio()) return;
    const d = this.out(1.5 * vol, pan), bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 1300; bp.Q.value = 1.4;
    bp.connect(d);
    const f = 760 + Math.random() * 160;
    this.tone(bp, { freq: f, to: f * 0.8, type: 'sawtooth', dur: 0.5, vol: 0.35, attack: 0.02, vib: 70, vibRate: 34 });
  },

  // A boar's low grunts.
  grunt(vol = 1, pan = 0) {
    if (!this.audio()) return;
    const d = this.out(1.6 * vol, pan);
    const n = 2 + Math.floor(Math.random() * 2);
    for (let i = 0; i < n; i++) {
      this.tone(d, { freq: 120 + Math.random() * 30, to: 80, type: 'sawtooth', at: i * 0.22, dur: 0.16, vol: 0.3, attack: 0.01, vib: 25, vibRate: 40 });
      this.noise(d, { at: i * 0.22, dur: 0.14, vol: 0.1, filter: 'lowpass', freq: 500 });
    }
  },

  // An elephant's trumpet: a loud brassy blast that rises and breaks.
  trumpet(vol = 1, pan = 0) {
    if (!this.audio()) return;
    const d = this.out(1.7 * vol, pan), bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.9;
    bp.connect(d);
    const f = 330 + Math.random() * 60;
    this.tone(bp, { freq: f, to: f * 1.9, type: 'sawtooth', dur: 0.5, vol: 0.4, attack: 0.04, vib: 25, vibRate: 12 });
    this.tone(bp, { freq: f * 1.9, to: f * 1.4, type: 'sawtooth', at: 0.45, dur: 0.7, vol: 0.38, attack: 0.01, vib: 60, vibRate: 20 });
    this.tone(bp, { freq: f * 2.85, to: f * 2.1, type: 'square', at: 0.45, dur: 0.6, vol: 0.08 });
  },

  // Light steps of a grazing animal: two quiet, low taps.
  rustle(vol = 1, pan = 0) {
    if (!this.audio()) return;
    const d = this.out(vol, pan);
    for (let i = 0; i < 2; i++) this.tone(d, { freq: 150, to: 90, at: i * 0.18 + Math.random() * 0.04, dur: 0.06, vol: 0.05, attack: 0.008 });
  },

  thump(d, at = 0, vol = 0.5) {
    this.noise(d, { at, dur: 0.1, vol, freq: 400, q: 1 });
    this.tone(d, { freq: 160, to: 90, at, dur: 0.12, vol: vol * 0.6 });
  },

  // Each kind of building has its own sound when you click it.
  building(type, vol = 1) {
    if (!this.audio()) return;
    const d = this.out(vol);
    switch (type) {
      case 'towncenter':
        this.ring(d, { freq: 330, dur: 2.2, vol: 0.25 });
        this.ring(d, { freq: 330, at: 0.7, dur: 2.2, vol: 0.18 });
        break;
      case 'house': case 'bighouse':
        this.thump(d, 0, 0.5); this.thump(d, 0.18, 0.45); this.thump(d, 0.36, 0.4);
        break;
      case 'farm':
        for (let i = 0; i < 3; i++) this.noise(d, { at: i * 0.25, dur: 0.35, vol: 0.3, filter: 'bandpass', freq: 3000, q: 0.6, attack: 0.12 });
        break;
      case 'mill':
        this.tone(d, { freq: 110, to: 140, type: 'sawtooth', dur: 0.6, vol: 0.2, attack: 0.1, vib: 12, vibRate: 30 });
        this.tone(d, { freq: 140, to: 100, type: 'sawtooth', at: 0.55, dur: 0.6, vol: 0.16, attack: 0.1, vib: 12, vibRate: 30 });
        break;
      case 'lumbercamp':
        this.thump(d, 0, 0.6); this.noise(d, { dur: 0.05, vol: 0.3, filter: 'highpass', freq: 3000 });
        this.thump(d, 0.4, 0.6); this.noise(d, { at: 0.4, dur: 0.05, vol: 0.3, filter: 'highpass', freq: 3000 });
        break;
      case 'miningcamp':
        this.ring(d, { freq: 1500, dur: 0.25, vol: 0.12 });
        this.ring(d, { freq: 1350, at: 0.3, dur: 0.25, vol: 0.12 });
        this.noise(d, { dur: 0.08, vol: 0.2, filter: 'bandpass', freq: 2500 });
        break;
      case 'market':
        for (let i = 0; i < 7; i++) this.ring(d, { freq: 2500 + Math.random() * 2000, at: i * 0.06 + Math.random() * 0.04, dur: 0.3, vol: 0.12, partials: [1, 2.3] });
        break;
      case 'barracks':
        this.ring(d, { freq: 900, dur: 0.6, vol: 0.15, partials: [1, 2.4, 3.9, 6.1] });
        this.noise(d, { dur: 0.1, vol: 0.25, filter: 'highpass', freq: 2000 });
        this.ring(d, { freq: 1050, at: 0.22, dur: 0.6, vol: 0.13, partials: [1, 2.4, 3.9, 6.1] });
        this.noise(d, { at: 0.22, dur: 0.1, vol: 0.2, filter: 'highpass', freq: 2000 });
        break;
      case 'archeryrange':
        this.tone(d, { freq: 190, to: 170, type: 'triangle', dur: 0.4, vol: 0.3 });
        this.noise(d, { at: 0.03, dur: 0.35, vol: 0.12, filter: 'bandpass', freq: 3000, to: 900, q: 2 });
        this.thump(d, 0.5, 0.35);
        break;
      case 'stable':
        this.neigh(0.8);
        break;
      case 'siegeworkshop':
        this.thump(d, 0, 0.55); this.thump(d, 0.25, 0.55); this.thump(d, 0.5, 0.55);
        this.tone(d, { freq: 90, to: 120, type: 'sawtooth', at: 0.7, dur: 0.5, vol: 0.06, attack: 0.1, vib: 10, vibRate: 25 });
        break;
      case 'blacksmith':
        for (let i = 0; i < 3; i++) this.ring(d, { freq: 1180, at: i * 0.28, dur: 0.7, vol: 0.13, partials: [1, 2.5, 4.2] });
        this.noise(d, { at: 0.9, dur: 0.5, vol: 0.06, filter: 'highpass', freq: 4000, attack: 0.02 });
        break;
      case 'university':
        [523, 659, 784, 1047].forEach((f, i) => this.tone(d, { freq: f, at: i * 0.12, dur: 0.9, vol: 0.12, type: 'triangle' }));
        break;
      case 'tower':
        this.ring(d, { freq: 660, dur: 1.2, vol: 0.15 });
        break;
      case 'castle':
        [392, 523, 659, 784].forEach((f, i) => this.tone(d, { freq: f, at: i * 0.16, dur: i === 3 ? 0.7 : 0.18, vol: 0.25, type: 'sawtooth', attack: 0.02 }));
        break;
      default:
        this.thump(d, 0, 0.4);
    }
  },

  click() {
    if (!this.audio()) return;
    const d = this.out(0.5);
    this.tone(d, { freq: 520, to: 400, type: 'triangle', dur: 0.06, vol: 0.12 });
  },

  creak(vol = 1) {
    if (!this.audio()) return;
    const d = this.out(vol);
    this.tone(d, { freq: 80, to: 110, type: 'sawtooth', dur: 0.5, vol: 0.12, attack: 0.08, vib: 15, vibRate: 35 });
    this.thump(d, 0.45, 0.4);
  },

  // ---------- voices ----------
  pick(key, list) {
    if (!list || !list.length) return null;
    let line = list[Math.floor(Math.random() * list.length)];
    if (list.length > 1 && line === this.lastLine[key]) line = list[(list.indexOf(line) + 1) % list.length];
    this.lastLine[key] = line;
    return line;
  },

  // Who is talking: decides the words for a selection and how the voice sounds.
  role(u) {
    const d = u.def || {};
    if (u.type === 'leader') return 'leader';
    if (d.sergeant) return 'sergeant';
    if (d.worker) return 'peasant';
    if (u.type === 'militia') return 'militia';
    if (u.type === 'knight' || u.type === 'paladin') return 'knight';
    if (d.range > 1.5) return 'archer';
    return 'soldier';
  },

  pickVoice(female) {
    const en = this.voices.filter((v) => /^en/i.test(v.lang));
    const list = en.length ? en : this.voices;
    if (!list.length) return null;
    const fem = /female|zira|hazel|susan|samantha|karen|moira|tessa|victoria|fiona|serena|catherine|libby|sonia|jenny|aria|emma|eva|linda|heera|kate/i;
    const match = list.filter((v) => fem.test(v.name) === female);
    return (match.length ? match : list)[0];
  },

  say(text, u) {
    if (!text || this.mode !== 'all' || typeof speechSynthesis === 'undefined' || typeof SpeechSynthesisUtterance === 'undefined') return;
    const now = performance.now();
    // Clicking fast: the new line cuts the old one off, but not more than a few times a second.
    if (now - this.lastSpeak < 250) return;
    this.lastSpeak = now;
    speechSynthesis.cancel();
    const role = this.role(u), female = !!u.female;
    const s = new SpeechSynthesisUtterance(text);
    const v = this.pickVoice(female);
    if (v) s.voice = v;
    s.pitch = female ? 1.35 : role === 'leader' ? 0.6 : role === 'sergeant' || role === 'knight' ? 0.75 : role === 'militia' ? 1.15 : role === 'peasant' ? 1.0 : 0.85;
    s.rate = role === 'leader' ? 0.92 : role === 'sergeant' ? 1.1 : 1.05;
    s.volume = this.volume;
    speechSynthesis.speak(s);
  },

  // The one who answers for a group: the leader first, then a sergeant, a soldier, a villager.
  speaker(units) {
    const rank = (u) => (u.type === 'leader' ? 0 : u.def.sergeant ? 1 : !u.def.worker && !u.def.horse && !u.def.siege ? 2 : u.def.worker ? 3 : 4);
    return units.slice().sort((a, b) => rank(a) - rank(b))[0];
  },

  // ---------- what the UI calls ----------
  // A new selection: a unit speaks (a horse neighs), a building plays its own sound.
  select(list, player) {
    if (this.mode === 'off' || !list.length) return;
    const units = list.filter((e) => e.entity === 'unit');
    if (units.length) {
      const mine = units.filter((u) => u.owner === player);
      if (!mine.length) { this.click(); return; }
      const u = this.speaker(mine);
      if (u.def.horse) { this.neigh(); return; }
      if (u.def.siege) { this.creak(); return; }
      if (u.mount) this.snort(0.8);
      this.say(this.pick('sel-' + this.role(u), VOICE_LINES.select[this.role(u)]), u);
      if (this.mode !== 'all') this.click();
      return;
    }
    const b = list.find((e) => e.entity === 'building');
    if (b) this.building(b.type, b.owner === player ? 1 : 0.5);
    else this.click();
  },

  // An order was given (kind as returned by cmd.smart, or 'move' / 'attack').
  order(units, kind, target) {
    if (this.mode === 'off' || !units.length) return;
    const u = this.speaker(units);
    if (units.some((x) => x.def.horse || x.mount)) this.snort(0.7);
    if (u.def.horse || u.def.siege) { if (u.def.siege) this.creak(0.7); return; }
    let lines = VOICE_LINES[kind] || VOICE_LINES.move;
    if (kind === 'attack' && u.def.worker) lines = VOICE_LINES.attackWorker;
    if (kind === 'gather') {
      const what = target && (target.entity === 'node' ? target.kind : target.def && target.def.farm ? 'farm' : null);
      lines = VOICE_LINES.gather[what] || VOICE_LINES.gather.any;
    }
    this.say(this.pick(kind, lines), u);
  },

  // Called every frame: animals walking on screen now and then make a sound.
  ambient(dt, game, renderer) {
    if (this.mode === 'off' || !this.ctx) return;
    this.ambientT -= dt;
    if (this.ambientT > 0) return;
    this.ambientT = 0.5;
    const c = renderer.cam, W = renderer.canvas.width / c.zoom, H = renderer.canvas.height / c.zoom;
    const mid = renderer.toWorld(renderer.canvas.width / 2, renderer.canvas.height / 2), cx = mid.x, cy = mid.y;
    const near = (e) => renderer.onScreen(e.x, e.y);
    const tileSeen = (e) => {
      const i = Math.floor(e.y / TILE) * game.map.w + Math.floor(e.x / TILE);
      return game.visible ? !!game.visible[i] : true;
    };
    const where = (e) => ({ pan: clamp((renderer.toScreen(e.x, e.y).x / renderer.canvas.width - 0.5) * 1.6, -0.8, 0.8), vol: Math.max(0.25, 1 - Math.hypot(e.x - cx, e.y - cy) / Math.max(W, H)) * Math.min(1, c.zoom + 0.2) });
    const now = performance.now();
    // Grazing animals: a few soft steps while walking, now and then a call.
    for (const n of game.herd ? game.herd() : []) {
      if (n.dead || !near(n) || !tileSeen(n)) continue;
      const p = where(n);
      // One step sound at most every 10 s, however big the herd.
      if (n.walking && now - this.lastStep > 10000 && Math.random() < 0.05) {
        this.lastStep = now;
        this.rustle(0.6 * p.vol, p.pan);
      }
      // A hunted boar or elephant cries out far more often.
      const angry = n.hp > 0 && game.time - n.lastHit < 6;
      if (now - this.lastAmbient > (angry ? 1500 : 4000) && Math.random() < (angry ? 0.5 : n.walking ? 0.05 : 0.015)) {
        this.lastAmbient = now;
        if (n.kind === 'elephant') this.trumpet(p.vol, p.pan);
        else if (n.kind === 'boar') this.grunt(p.vol, p.pan);
        else if (n.kind === 'goat') this.goat(p.vol, p.pan);
        else this.deer(p.vol, p.pan);
      }
    }
    // Horses on the move: hoofbeats, and a snort or a neigh once in a while.
    let hooves = 0;
    for (const e of game.entities) {
      if (e.entity !== 'unit' || e.dead || e.inside || !(e.def.horse || e.mount) || !near(e) || !tileSeen(e)) continue;
      const last = this.seen.get(e), p = where(e), moving = !!last && Math.hypot(e.x - last.x, e.y - last.y) > 3;
      this.seen.set(e, { x: e.x, y: e.y });
      if (moving && hooves < 3 && Math.random() < 0.5) {
        hooves++;
        for (let i = 0; i < 4; i++) this.hoof(0.35 * p.vol, p.pan, i * 0.12 + Math.random() * 0.02);
      }
      if (now - this.lastAmbient > 4000 && Math.random() < 0.01) {
        this.lastAmbient = now;
        if (Math.random() < 0.3) this.neigh(0.5 * p.vol, p.pan); else this.snort(0.6 * p.vol, p.pan);
      }
    }
  },
};

if (typeof window !== 'undefined') Sound.init();
