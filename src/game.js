/* ============================================================
   SHADOWSTEP - a top-down stealth takedown game
   Original art, characters and level design. No external assets.
   ============================================================ */
'use strict';

/* ---------------- constants ---------------- */
var TILE = 48;                 // world units per tile
var PLAYER_R = 16;             // player body radius
var GUARD_R = 16;
var PLAYER_SPEED = 168;        // world units / second
var STRIKE_RANGE = 36;         // distance for a silent takedown
var BLINK_SPEED = 900;         // dash speed
var BLINK_TIME = 0.17;
var BLINK_FILL = 1 / 6.5;      // shadow meter per second while unseen
var VIEW_TILES = 9.6;          // tiles across the smaller screen dimension
var SAVE_KEY = 'shadowstep.save.v1';

/* ---------------- tiny helpers ---------------- */
function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
function lerp(a, b, t) { return a + (b - a) * t; }
function len(x, y) { return Math.sqrt(x * x + y * y); }
function dist(ax, ay, bx, by) { var dx = bx - ax, dy = by - ay; return Math.sqrt(dx * dx + dy * dy); }
function now() { return performance.now() / 1000; }
function easeOut(t) { return 1 - Math.pow(1 - t, 3); }
function easeInOut(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
function rand(a, b) { return a + Math.random() * (b - a); }
function pick(arr) { return arr[(Math.random() * arr.length) | 0]; }
function fmt(n) { return String(Math.round(n)); }

/* ---------------- save data (localStorage wrapped: incognito safe) ---------------- */
var save = { coins: 0, stars: {}, best: {}, skin: 0, muted: false, seen: {}, owned: {} };

function loadSave() {
  try {
    var raw = window.localStorage.getItem(SAVE_KEY);
    if (raw) {
      var o = JSON.parse(raw);
      if (o && typeof o === 'object') {
        save.coins = typeof o.coins === 'number' && isFinite(o.coins) ? Math.max(0, Math.floor(o.coins)) : 0;
        save.stars = (o.stars && typeof o.stars === 'object') ? o.stars : {};
        save.best = (o.best && typeof o.best === 'object') ? o.best : {};
        save.seen = (o.seen && typeof o.seen === 'object') ? o.seen : {};
        save.owned = (o.owned && typeof o.owned === 'object') ? o.owned : {};
        save.skin = typeof o.skin === 'number' ? o.skin : 0;
        save.muted = !!o.muted;
      }
    }
  } catch (e) { /* storage blocked: play with a fresh profile, still fully playable */ }
}
function persist() {
  try { window.localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) { /* ignore */ }
}
function unlockedCount() {
  var n = 1;
  for (var i = 1; i <= LEVELS.length; i++) { if (save.stars[i]) n = i + 1; }
  return Math.min(n, LEVELS.length);
}

/* ---------------- audio: synthesised, no files ---------------- */
var Sfx = {
  ctx: null, master: null, muted: false, ready: false,
  init: function () {
    if (this.ready) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);
      this.ready = true;
    } catch (e) { this.ready = false; }
  },
  resume: function () {
    if (!this.ready) this.init();
    if (this.ready && this.ctx.state === 'suspended') { try { this.ctx.resume(); } catch (e) { } }
  },
  setMuted: function (m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.5;
  },
  tone: function (freq, dur, type, vol, slideTo, delay) {
    if (!this.ready || this.muted) return;
    var t0 = this.ctx.currentTime + (delay || 0);
    var o = this.ctx.createOscillator();
    var g = this.ctx.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.001, vol || 0.2), t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(this.master);
    o.start(t0); o.stop(t0 + dur + 0.02);
  },
  noise: function (dur, vol, filterHz, delay) {
    if (!this.ready || this.muted) return;
    var t0 = this.ctx.currentTime + (delay || 0);
    var n = Math.floor(this.ctx.sampleRate * dur);
    var buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    var src = this.ctx.createBufferSource(); src.buffer = buf;
    var f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = filterHz || 1200;
    var g = this.ctx.createGain(); g.gain.value = vol || 0.2;
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t0);
  },
  click: function () { this.tone(520, 0.06, 'triangle', 0.12, 700); },
  step: function () { this.noise(0.05, 0.045, 900); },
  strike: function () { this.noise(0.16, 0.22, 2400); this.tone(180, 0.18, 'square', 0.14, 70); },
  spark: function () { this.tone(1400, 0.09, 'square', 0.05, 400); },
  alarm: function () { this.tone(760, 0.13, 'square', 0.16, 900); this.tone(900, 0.13, 'square', 0.14, 700, 0.14); },
  coin: function () { this.tone(980, 0.08, 'triangle', 0.14, 1320); this.tone(1480, 0.09, 'triangle', 0.1, 1600, 0.06); },
  blink: function () { this.tone(320, 0.22, 'sawtooth', 0.1, 900); this.noise(0.14, 0.12, 3000); },
  hurt: function () { this.noise(0.2, 0.24, 700); this.tone(150, 0.24, 'square', 0.16, 60); },
  win: function () { var s = [523, 659, 784, 1047]; for (var i = 0; i < s.length; i++) this.tone(s[i], 0.22, 'triangle', 0.14, null, i * 0.1); },
  lose: function () { this.tone(320, 0.3, 'sawtooth', 0.16, 90); this.tone(180, 0.4, 'square', 0.1, 60, 0.1); },
  ui: function () { this.tone(660, 0.05, 'sine', 0.1, 880); }
};

/* ---------------- Poki SDK wrapper (optional: game runs standalone) ---------------- */
var Poki = {
  sdk: null, ready: false, playing: false, adBusy: false,
  /* ads only exist on Poki itself; on any other host the game stays ad-free */
  hosted: /(^|\.)poki\.(com|dev)$/i.test(location.hostname),
  init: function (done) {
    var self = this;
    var finished = false;
    var finish = function () { if (!finished) { finished = true; done(); } };
    try {
      if (typeof PokiSDK !== 'undefined' && PokiSDK && typeof PokiSDK.init === 'function') {
        self.sdk = PokiSDK;
        var p = PokiSDK.init();
        if (p && typeof p.then === 'function') {
          p.then(function () { self.ready = true; finish(); })
            .catch(function () { self.ready = false; finish(); });
        } else { self.ready = true; finish(); }
      } else { finish(); }
    } catch (e) { finish(); }
    // never hold the player hostage to the ad SDK
    setTimeout(finish, 1800);
  },
  loadingFinished: function () {
    if (!this.ready) return;
    try { this.sdk.gameLoadingFinished(); } catch (e) { }
  },
  start: function () {
    if (!this.ready || this.playing || this.adBusy) return;
    this.playing = true;
    try { this.sdk.gameplayStart(); } catch (e) { }
  },
  stop: function () {
    if (!this.ready || !this.playing || this.adBusy) return;
    this.playing = false;
    try { this.sdk.gameplayStop(); } catch (e) { }
  },
  /* kind: 'commercial' | 'rewarded'. Resolves true when a rewarded ad was watched. */
  ad: function (kind) {
    var self = this;
    return new Promise(function (resolve) {
      if (!self.ready || self.adBusy || !self.hosted) { resolve(false); return; }
      self.adBusy = true;
      var wasMuted = Sfx.muted;
      Sfx.setMuted(true);
      var started = function () { Sfx.setMuted(true); };
      var p;
      try {
        p = (kind === 'rewarded') ? self.sdk.rewardedBreak(started) : self.sdk.commercialBreak(started);
      } catch (e) { self.adBusy = false; Sfx.setMuted(wasMuted); resolve(false); return; }
      if (!p || typeof p.then !== 'function') { self.adBusy = false; Sfx.setMuted(wasMuted); resolve(false); return; }
      p.then(function (ok) {
        self.adBusy = false; Sfx.setMuted(wasMuted); resolve(kind === 'rewarded' ? ok === true : false);
      }).catch(function () {
        self.adBusy = false; Sfx.setMuted(wasMuted); resolve(false);
      });
    });
  }
};

/* ---------------- renderer, scene, camera ---------------- */
var cv = document.getElementById('cv');
var renderer = null, scene = null, camera = null, dirLight = null, playerLight = null;
var view = { w: 1, h: 1, dpr: 1 };
var CAM_UP = 7.0, CAM_BACK = 5.15;
var camLook = null, camPos = null;
var _ray = new THREE.Raycaster();
var _plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
var _ndc = new THREE.Vector2();

function initRenderer() {
  renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  if (THREE.sRGBEncoding !== undefined) renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.86;

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05070b);
  scene.fog = new THREE.Fog(0x05070b, 15, 27);

  camera = new THREE.PerspectiveCamera(36, 1, 0.1, 90);
  camLook = new THREE.Vector3(0, 0, 0);
  camPos = new THREE.Vector3(0, CAM_UP, CAM_BACK);

  dirLight = new THREE.DirectionalLight(0xcdd8f5, 0.24);
  dirLight.position.set(5, 12, 7);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.width = 1024;
  dirLight.shadow.mapSize.height = 1024;
  dirLight.shadow.camera.near = 1;
  dirLight.shadow.camera.far = 40;
  dirLight.shadow.camera.left = -7;
  dirLight.shadow.camera.right = 7;
  dirLight.shadow.camera.top = 7;
  dirLight.shadow.camera.bottom = -7;
  dirLight.shadow.bias = -0.0009;
  scene.add(dirLight);
  scene.add(dirLight.target);

  playerLight = new THREE.PointLight(0xffc98a, 0.55, 5.2, 2);
  playerLight.position.set(0, 1.5, 0);
  scene.add(playerLight);

  scene.add(new THREE.HemisphereLight(0x27354f, 0x070a10, 0.1));
  var rim = new THREE.DirectionalLight(0x6f9cff, 0.2);
  rim.position.set(-6, 5, -8);
  scene.add(rim);
  scene.add(new THREE.AmbientLight(0x101828, 0.12));
  

  resize();
}

function resize() {
  var dpr = Math.min(window.devicePixelRatio || 1, 2);
  var w = Math.max(1, Math.round(cv.clientWidth || window.innerWidth));
  var h = Math.max(1, Math.round(cv.clientHeight || window.innerHeight));
  view.w = w; view.h = h; view.dpr = dpr;
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  /* on a tall phone screen widen the lens so the room stays readable sideways */
  camera.fov = 36 * clamp(1.35 / camera.aspect, 1, 1.65);
  camera.updateProjectionMatrix();
  updateCamera(true);
}

/* camera rig: high, slightly behind, looking down the same angle as the reference */
function updateCamera(instant) {
  var lv = game.level;
  var tx = 0, tz = 0;
  if (lv) {
    var p = game.player;
    var px = p ? p.x / TILE : lv.w / 2;
    var pz = p ? p.y / TILE : lv.h / 2;
    tx = clamp(px, 0.6, lv.w - 0.6);
    tz = clamp(pz, 0.6, lv.h - 0.6);
  }
  var wantLook = new THREE.Vector3(tx, 0, tz);
  var wantPos = new THREE.Vector3(tx, CAM_UP, tz + CAM_BACK);
  if (instant || !camLook) {
    camLook.copy(wantLook);
    camPos.copy(wantPos);
  } else {
    var k = 1 - Math.pow(0.001, Math.min(0.05, 1 / 60));
    camLook.lerp(wantLook, k);
    camPos.lerp(wantPos, k);
  }
  camera.position.copy(camPos);
  camera.lookAt(camLook);
  if (dirLight) {
    dirLight.position.set(tx + 5, 12, tz + 7);
    dirLight.target.position.set(tx, 0, tz);
    dirLight.target.updateMatrixWorld();
  }
  if (playerLight && game.player) {
    playerLight.position.set(game.player.x / TILE, 1.35, game.player.y / TILE);
  }
}

function screenToWorld(sx, sy) {
  if (!camera) return { x: 0, y: 0 };
  _ndc.x = (sx / view.w) * 2 - 1;
  _ndc.y = -(sy / view.h) * 2 + 1;
  _ray.setFromCamera(_ndc, camera);
  var hit = new THREE.Vector3();
  if (_ray.ray.intersectPlane(_plane, hit)) {
    return { x: hit.x * TILE, y: hit.z * TILE };
  }
  return { x: game.player ? game.player.x : 0, y: game.player ? game.player.y : 0 };
}

/* ============================================================
   LEVELS
   map legend:  # wall   . floor   c crate   S start   E exit
   g: patrol guards  ->  [waypoints, fovDeg, rangeTiles, speed]
      turret guards  ->  {t:'turret', at:[x,y], a0:rad, a1:rad, sweep:radPerSec, r:tiles}
      commander      ->  {t:'commander', p:[...], f:deg, r:tiles, v:speed}
   c: data chips (bonus coins)
   ============================================================ */
var LEVELS = [
  { n: 'First Light', map: [
    '#############',
    '#...........#',
    '#..S........#',
    '#...........#',
    '#.....#.....#',
    '#...........#',
    '#........E..#',
    '#...........#',
    '#############'], s: [3, 2], e: [9, 6],
    g: [[[[2, 4], [2, 6]], 62, 4.0, 1.9]],
    c: [[9, 2], [3, 6]] },
  { n: 'Two Ways Round', map: [
    '#############',
    '#...........#',
    '#..S........#',
    '#..#.....#..#',
    '#...........#',
    '#..#.....#..#',
    '#........E..#',
    '#...........#',
    '#############'], s: [3, 2], e: [9, 6],
    g: [[[[6, 2], [6, 6]], 64, 4.2, 2.0]],
    c: [[1, 4], [11, 4]] },
  { n: 'Pillar Hall', map: [
    '#############',
    '#...........#',
    '#.S..#.#....#',
    '#....#.#....#',
    '#...........#',
    '#....#.#....#',
    '#....#.#...E#',
    '#...........#',
    '#############'], s: [2, 2], e: [11, 6],
    g: [[[[2, 4], [11, 4]], 64, 4.2, 2.0],
       [[[1, 1], [1, 7]], 60, 3.6, 2.0]],
    c: [[10, 2], [1, 6]] },
  { n: 'Crossroads', map: [
    '#############',
    '#...........#',
    '#..S........#',
    '#....###....#',
    '#...........#',
    '#....###....#',
    '#........E..#',
    '#...........#',
    '#############'], s: [3, 2], e: [9, 6],
    g: [[[[2, 4], [11, 4]], 66, 4.2, 2.0],
       [[[1, 1], [1, 7]], 62, 3.6, 2.0]],
    c: [[3, 1], [9, 1], [3, 7], [9, 7]] },
  { n: 'Vault Door', map: [
    '#############',
    '#...........#',
    '#.S.........#',
    '#...##.##...#',
    '#...........#',
    '#...##.##...#',
    '#.........E.#',
    '#...........#',
    '#############'], s: [2, 2], e: [10, 6],
    g: [[[[2, 4], [11, 4]], 66, 4.2, 2.0],
       [[[6, 2], [6, 6]], 66, 3.8, 2.0]],
    c: [[1, 1], [11, 7], [6, 7]] },
  { n: 'Split Room', map: [
    '#############',
    '#...........#',
    '#.S.#...#...#',
    '#...#.#.#...#',
    '#...........#',
    '#...#.#.#...#',
    '#...#...#..E#',
    '#...........#',
    '#############'], s: [2, 2], e: [11, 6],
    g: [[[[1, 1], [11, 1]], 66, 4.0, 2.0],
       [[[2, 7], [11, 7]], 66, 4.0, 2.0],
       [[[1, 3], [1, 5]], 62, 3.4, 2.0]],
    c: [[10, 3], [1, 5]] },
  { n: 'Long Halls', map: [
    '#############',
    '#..#.....#..#',
    '#..#.....#..#',
    '#S.#.....#..#',
    '#...........#',
    '#..#.....#.E#',
    '#..#.....#..#',
    '#..#.....#..#',
    '#############'], s: [1, 3], e: [11, 5],
    g: [[[[1, 4], [11, 4]], 68, 4.2, 2.1],
       [[[5, 1], [5, 7]], 64, 3.8, 2.1],
       [[[7, 7], [7, 1]], 64, 3.8, 2.1]],
    c: [[6, 2], [6, 6]] },
  { n: 'Courtyard', map: [
    '#############',
    '#...........#',
    '#...........#',
    '#...#####...#',
    '#...#...#...#',
    '#...#...#...#',
    '#...#...#...#',
    '#S.........E#',
    '#############'], s: [1, 7], e: [11, 7],
    g: [[[[1, 1], [11, 1]], 68, 4.2, 2.1],
       [[[2, 7], [10, 7]], 68, 4.2, 2.1],
       [[[5, 2], [7, 2]], 62, 3.4, 1.8]],
    c: [[1, 4], [11, 4]] },
  { n: 'Tight Corners', map: [
    '#############',
    '#.....#.....#',
    '#.S...#.....#',
    '#.....#.....#',
    '#...........#',
    '#.....#.....#',
    '#.....#.....#',
    '#.....#...E.#',
    '#############'], s: [2, 2], e: [10, 7],
    g: [[[[2, 5], [2, 1]], 64, 3.8, 2.0],
       [[[10, 1], [10, 5]], 64, 3.8, 2.0],
       [[[1, 4], [11, 4]], 66, 4.0, 1.9]],
    c: [[4, 2], [8, 6]] },
  { n: 'The Switchback', map: [
    '#############',
    '#...........#',
    '#.####.####.#',
    '#...........#',
    '#.####.####.#',
    '#...........#',
    '#.####.####.#',
    '#S.........E#',
    '#############'], s: [1, 7], e: [11, 7],
    g: [[[[3, 3], [9, 3]], 66, 4.0, 2.1],
       [[[3, 5], [9, 5]], 66, 4.0, 2.1],
       [[[6, 1], [6, 7]], 62, 3.6, 2.0]],
    c: [[1, 3], [11, 3]] },
  { n: 'Gallery', map: [
    '#############',
    '#S#.#.#.#.#.#',
    '#...........#',
    '#..#.#.#.#..#',
    '#...........#',
    '#..#.#.#.#..#',
    '#...........#',
    '#.#.#.#.#.#E#',
    '#############'], s: [1, 1], e: [11, 7],
    g: [[[[1, 2], [11, 2]], 68, 4.2, 2.2],
       [[[1, 6], [11, 6]], 68, 4.2, 2.2],
       [[[1, 1], [1, 7]], 60, 3.4, 2.0],
       [[[11, 7], [11, 1]], 60, 3.4, 2.0]],
    c: [[6, 2], [6, 6]] },
  { n: 'Blind Spots', map: [
    '#############',
    '#.....#.....#',
    '#...........#',
    '#.###...###.#',
    '#...........#',
    '#.###...###.#',
    '#...........#',
    '#S....#....E#',
    '#############'], s: [1, 7], e: [11, 7],
    g: [[[[1, 1], [5, 1]], 64, 3.6, 2.1],
       [[[1, 4], [11, 4]], 66, 4.0, 2.1],
       [[[6, 2], [6, 6]], 60, 3.4, 2.0],
       {'t': 'commander', 'p': [[1, 2], [11, 2]], 'f': 70, 'r': 4.8, 'v': 2.0}],
    c: [[5, 4], [7, 4]] },
  { n: 'Crossfire', map: [
    '#############',
    '#.S#.....#E.#',
    '#..#.....#..#',
    '#..#.....#..#',
    '#...........#',
    '#..#.....#..#',
    '#..#.....#..#',
    '#..#.....#..#',
    '#############'], s: [2, 1], e: [10, 1],
    g: [[[[4, 1], [4, 6]], 64, 3.8, 2.2],
       [[[8, 6], [8, 1]], 64, 3.8, 2.2],
       [[[1, 4], [1, 7]], 60, 3.4, 2.0],
       [[[11, 7], [11, 4]], 60, 3.4, 2.0]],
    c: [[6, 4], [2, 7], [10, 7]] },
  { n: 'Guard Post', map: [
    '#############',
    '#...#####...#',
    '#...#...#...#',
    '#...#...#...#',
    '#S.........E#',
    '#...#...#...#',
    '#...#...#...#',
    '#...#####...#',
    '#############'], s: [1, 4], e: [11, 4],
    g: [[[[2, 4], [10, 4]], 62, 3.4, 2.0],
       [[[1, 1], [1, 7]], 60, 3.2, 2.0],
       [[[1, 2], [3, 2]], 64, 3.0, 1.9],
       [[[1, 6], [3, 6]], 64, 3.0, 1.9]],
    c: [[1, 3], [11, 5]] },
  { n: 'The Long Way', map: [
    '#############',
    '#S..........#',
    '#.#########.#',
    '#...........#',
    '#.#########.#',
    '#..........E#',
    '#.#########.#',
    '#...........#',
    '#############'], s: [1, 1], e: [11, 5],
    g: [[[[1, 3], [11, 3]], 66, 4.0, 2.2],
       [[[11, 1], [2, 1]], 62, 3.6, 2.1],
       [[[2, 5], [11, 5]], 62, 3.6, 2.1],
       [[[1, 1], [1, 7]], 58, 3.0, 2.0],
       [[[11, 7], [11, 1]], 58, 3.0, 2.0]],
    c: [[6, 1], [6, 3], [6, 5]] },
  { n: 'Four Rooms', map: [
    '#############',
    '#.....#.....#',
    '#.S...#.....#',
    '#.....#.....#',
    '#.....#.....#',
    '#.####.####.#',
    '#...........#',
    '#........E..#',
    '#############'], s: [2, 2], e: [9, 7],
    g: [[[[1, 1], [1, 6]], 62, 3.4, 2.1],
       [[[8, 1], [11, 1]], 62, 3.2, 2.0],
       [[[8, 4], [11, 4]], 62, 3.2, 2.0],
       [[[2, 7], [11, 7]], 64, 3.6, 2.1],
       [[[1, 6], [11, 6]], 64, 3.6, 2.1]],
    c: [[9, 6], [1, 4], [9, 2]] },
  { n: 'The Cistern', map: [
    '#############',
    '#..#.....#..#',
    '#..#.....#..#',
    '#..#.....#..#',
    '#S.........E#',
    '#..#.....#..#',
    '#..#.....#..#',
    '#..#.....#..#',
    '#############'], s: [1, 4], e: [11, 4],
    g: [[[[1, 4], [11, 4]], 66, 4.0, 2.2],
       [[[1, 2], [2, 2]], 64, 3.6, 2.1],
       [[[1, 6], [2, 6]], 64, 3.6, 2.1],
       [[[11, 2], [11, 6]], 60, 3.2, 2.0],
       { t: 'commander', p: [[6, 1], [6, 7]], f: 68, r: 4.6, v: 2.1 }],
    c: [[6, 3], [6, 5]] },
  { n: 'Watchtower', map: [
    '#############',
    '#.....#.....#',
    '#.....#.....#',
    '#.###...###.#',
    '#S.........E#',
    '#.###...###.#',
    '#.....#.....#',
    '#.....#.....#',
    '#############'], s: [1, 4], e: [11, 4],
    g: [[[[1, 1], [5, 1]], 62, 3.6, 2.2],
       [[[1, 7], [5, 7]], 62, 3.6, 2.2],
       [[[1, 2], [1, 6]], 60, 3.2, 2.0],
       [[[11, 6], [11, 2]], 60, 3.2, 2.0],
       [[[2, 4], [10, 4]], 64, 3.6, 2.1]],
    c: [[3, 2], [9, 6]] },
  { n: 'The Grid', map: [
    '#############',
    '#..#.#.#.#..#',
    '#..#.#.#.#..#',
    '#S..........#',
    '#..#.#.#.#..#',
    '#..#.#.#.#..#',
    '#..........E#',
    '#..#.#.#.#..#',
    '#############'], s: [1, 3], e: [11, 6],
    g: [[[[1, 3], [11, 3]], 60, 3.4, 2.2],
       [[[1, 6], [11, 6]], 60, 3.4, 2.2],
       [[[1, 1], [1, 7]], 58, 3.0, 2.0],
       [[[11, 7], [11, 1]], 58, 3.0, 2.0],
       [[[4, 1], [4, 7]], 58, 3.0, 2.0],
       {'t': 'commander', 'p': [[2, 3], [10, 3]], 'f': 66, 'r': 4.4, 'v': 2.1}],
    c: [[6, 3], [6, 6], [3, 3]] },
  { n: 'The Last Shift', map: [
    '#############',
    '#..#.#.#.#..#',
    '#..#.#.#.#..#',
    '#S..........#',
    '#..#.#.#.#..#',
    '#..#.#.#.#..#',
    '#..........E#',
    '#..#.#.#.#..#',
    '#############'], s: [1, 3], e: [11, 6],
    g: [[[[1, 3], [11, 3]], 58, 3.2, 2.2],
       [[[1, 6], [11, 6]], 58, 3.2, 2.2],
       [[[1, 1], [1, 7]], 56, 2.8, 2.1],
       [[[11, 7], [11, 1]], 56, 2.8, 2.1],
       [[[2, 1], [2, 7]], 56, 2.8, 2.1],
       [[[10, 7], [10, 1]], 56, 2.8, 2.1],
       {'t': 'commander', 'p': [[2, 6], [10, 6]], 'f': 64, 'r': 4.2, 'v': 2.2}],
    c: [[6, 3], [6, 6], [3, 6]] }
];

/* ---------------- skins ---------------- */
var SKINS = [
  { name: 'Shade', cost: 0, body: '#38495f', hood: '#12171f', trim: '#7fc4ff', accent: '#1b2430' },
  { name: 'Ember', cost: 120, body: '#e8834a', hood: '#5a2412', trim: '#ffd3a8', accent: '#3a1408' },
  { name: 'Frost', cost: 250, body: '#8fd0ff', hood: '#1c3b5c', trim: '#e6f4ff', accent: '#0d2136' },
  { name: 'Viper', cost: 400, body: '#a7ef5c', hood: '#2c4a12', trim: '#e2ffc0', accent: '#1b2d09' },
  { name: 'Lotus', cost: 600, body: '#ff9bd6', hood: '#55203f', trim: '#ffd8ef', accent: '#341026' },
  { name: 'Onyx', cost: 900, body: '#ffd166', hood: '#1a1a22', trim: '#fff0c2', accent: '#0c0c11' }
];

/* ---------------- level compile ---------------- */
function compileLevel(index) {
  var def = LEVELS[index];
  var rows = def.map;
  var h = rows.length, w = rows[0].length;
  var tiles = [];
  for (var y = 0; y < h; y++) {
    var line = rows[y];
    var row = [];
    for (var x = 0; x < w; x++) {
      var ch = line.charAt(x);
      row.push(ch === '#' ? 1 : (ch === 'c' ? 2 : 0));
    }
    tiles.push(row);
  }
  var guards = [];
  for (var i = 0; i < def.g.length; i++) {
    var spec = def.g[i];
    if (spec && !Array.isArray(spec)) {
      if (spec.t === 'turret') {
        guards.push({
          type: 'turret', x: (spec.at[0] + 0.5) * TILE, y: (spec.at[1] + 0.5) * TILE,
          ang: spec.a0, a0: spec.a0, a1: spec.a1, sweep: spec.sweep,
          fov: 66 * Math.PI / 180, range: spec.r * TILE, speed: 0, down: false,
          alert: 0, state: 'patrol', baseAng: spec.a0
        });
      } else if (spec.t === 'commander') {
        guards.push(makePatrol(spec.p, spec.f, spec.r, spec.v, true));
      }
    } else {
      guards.push(makePatrol(spec[0], spec[1], spec[2], spec[3], false));
    }
  }
  var chips = [];
  for (var k = 0; k < (def.c || []).length; k++) {
    chips.push({ x: (def.c[k][0] + 0.5) * TILE, y: (def.c[k][1] + 0.5) * TILE, got: false, t: Math.random() * 6 });
  }
  return {
    index: index, name: def.n, w: w, h: h, tiles: tiles,
    start: { x: (def.s[0] + 0.5) * TILE, y: (def.s[1] + 0.5) * TILE },
    exit: { x: (def.e[0] + 0.5) * TILE, y: (def.e[1] + 0.5) * TILE, tx: def.e[0], ty: def.e[1] },
    guards: guards, chips: chips,
    totalGuards: guards.length, totalChips: chips.length
  };
}

function makePatrol(points, fovDeg, rangeTiles, speed, isCommander) {
  var pts = [];
  for (var i = 0; i < points.length; i++) {
    pts.push({ x: (points[i][0] + 0.5) * TILE, y: (points[i][1] + 0.5) * TILE });
  }
  var g = {
    type: isCommander ? 'commander' : 'patrol', pts: pts, wp: 0, dir: 1,
    x: pts[0].x, y: pts[0].y, ang: 0,
    fov: fovDeg * Math.PI / 180, range: rangeTiles * TILE,
    speed: speed * TILE, down: false, alert: 0, state: 'patrol',
    pauseT: 0, chaseT: 0, lastSeen: null, lookT: 0, lookDir: 1, homeAng: 0
  };
  if (pts.length > 1) {
    g.ang = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
    g.homeAng = g.ang;
  }
  return g;
}

/* ============================================================
   GAME STATE + INPUT + SIMULATION
   ============================================================ */
var game = {
  level: null, idx: 0, state: 'boot',
  player: null, t: 0, alerts: 0, takedowns: 0, chips: 0,
  particles: [], floaters: [], coinsFx: [],
  shake: 0, flash: 0, flashColor: '#fff',
  hintText: '', hintT: 0,
  stars: 0, runCoins: 0, reviveUsed: false,
  guardsDown: 0, chestOpen: 0
};

var keys = { up: false, down: false, left: false, right: false };
var pointer = { down: false, x: 0, y: 0, id: null, moved: 0 };

/* ---------------- input ---------------- */
function bindInput() {
  window.addEventListener('keydown', function (e) {
    var k = e.key;
    if (k === 'ArrowUp' || k === 'w' || k === 'W') keys.up = true;
    else if (k === 'ArrowDown' || k === 's' || k === 'S') keys.down = true;
    else if (k === 'ArrowLeft' || k === 'a' || k === 'A') keys.left = true;
    else if (k === 'ArrowRight' || k === 'd' || k === 'D') keys.right = true;
    else if (k === 'Escape' || k === 'p' || k === 'P') { if (game.state === 'playing') togglePause(); }
    else return;
    if (k.indexOf('Arrow') === 0) e.preventDefault();
    firstTouch();
  }, { passive: false });

  window.addEventListener('keyup', function (e) {
    var k = e.key;
    if (k === 'ArrowUp' || k === 'w' || k === 'W') keys.up = false;
    else if (k === 'ArrowDown' || k === 's' || k === 'S') keys.down = false;
    else if (k === 'ArrowLeft' || k === 'a' || k === 'A') keys.left = false;
    else if (k === 'ArrowRight' || k === 'd' || k === 'D') keys.right = false;
  });

  function pt(e) {
    var r = cv.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  cv.addEventListener('pointerdown', function (e) {
    var p = pt(e);
    pointer.down = true; pointer.id = e.pointerId; pointer.x = p.x; pointer.y = p.y; pointer.moved = 0;
    firstTouch();
    e.preventDefault();
  }, { passive: false });
  cv.addEventListener('pointermove', function (e) {
    if (!pointer.down || e.pointerId !== pointer.id) return;
    var p = pt(e); pointer.x = p.x; pointer.y = p.y; pointer.moved++;
    e.preventDefault();
  }, { passive: false });
  function up(e) {
    if (e.pointerId === pointer.id) { pointer.down = false; pointer.id = null; }
  }
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointercancel', up);
  cv.addEventListener('pointerleave', up);
  cv.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  window.addEventListener('blur', function () {
    keys.up = keys.down = keys.left = keys.right = false;
    pointer.down = false;
    if (game.state === 'playing' && !Poki.adBusy) togglePause();
  });
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', function () { setTimeout(resize, 120); });
}

function firstTouch() {
  Sfx.resume();
  if (game.state === 'playing') Poki.start();
}

/* ---------------- geometry helpers ---------------- */
function solidTile(tx, ty) {
  var lv = game.level;
  if (!lv) return true;
  if (tx < 0 || ty < 0 || tx >= lv.w || ty >= lv.h) return true;
  return lv.tiles[ty][tx] !== 0;
}
function blockedAt(x, y, r) {
  var x0 = Math.floor((x - r) / TILE), x1 = Math.floor((x + r) / TILE);
  var y0 = Math.floor((y - r) / TILE), y1 = Math.floor((y + r) / TILE);
  for (var ty = y0; ty <= y1; ty++) {
    for (var tx = x0; tx <= x1; tx++) {
      if (!solidTile(tx, ty)) continue;
      var cx = clamp(x, tx * TILE, tx * TILE + TILE);
      var cy = clamp(y, ty * TILE, ty * TILE + TILE);
      var dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy < r * r) return true;
    }
  }
  return false;
}
function angDiff(a, b) {
  var d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
function losClear(ax, ay, bx, by) {
  var d = dist(ax, ay, bx, by);
  var steps = Math.ceil(d / (TILE * 0.3));
  for (var i = 1; i < steps; i++) {
    var t = i / steps;
    var x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
    if (solidTile(Math.floor(x / TILE), Math.floor(y / TILE))) return false;
  }
  return true;
}

/* ---------------- level lifecycle ---------------- */
function startLevel(index, opts) {
  opts = opts || {};
  game.idx = index;
  game.level = compileLevel(index);
  game.player = {
    x: game.level.start.x, y: game.level.start.y,
    ang: -Math.PI / 2, moving: false, footT: 0, walkT: 0,
    strike: null, invuln: 0, hurtT: 0,
    hearts: 3, maxHearts: 3
  };
  game.t = 0; game.alerts = 0; game.takedowns = 0; game.chips = 0;
  game.particles = []; game.floaters = []; game.coinsFx = [];
  game.shake = 0; game.flash = 0; game.stars = 0; game.runCoins = 0;
  game.reviveUsed = false;
  game.guardsDown = 0; game.chestOpen = 0;
  game.state = 'playing';
  updateCamera(true);
  hideAllScreens();
  hudEl.classList.add('on');
  hudLevel.textContent = 'LEVEL ' + (index + 1);
  updateHud();
  if (index === 0) setHint('Drag to move · get behind a guard and punch', 3.2);
  else if (index === 1) setHint('Stay out of the red cones', 2.4);
  else if (index === 2) setHint('Punch from behind, never the front', 2.4);
  Poki.stop();
  var go = function () {
    if (game.state !== 'playing') return;
    Poki.start();
  };
  if (Poki.ready && !opts.noAd) Poki.ad('commercial').then(go);
  else go();
}

function updateHud() {
  if (!game.level) return;
  hudCoins.textContent = fmt(save.coins + game.runCoins);
  hudSentries.textContent = game.guardsDown + '/' + game.level.totalGuards;
  var left = game.level.totalGuards - game.guardsDown;
  hudSentries.parentNode.style.borderColor = left === 0 ? 'rgba(120,240,190,.45)' : 'rgba(120,160,255,.16)';
  if (game.player) drawHeartPips(game.player.hearts, game.player.maxHearts);
}

function setHint(text, dur) {
  game.hintText = text; game.hintT = dur || 2;
  hintEl.textContent = text;
  hintEl.classList.add('on');
}

/* ---------------- particles ---------------- */
function burst(x, y, n, color, speed, life, size) {
  for (var i = 0; i < n; i++) {
    var a = Math.random() * Math.PI * 2;
    var sp = rand(speed * 0.3, speed);
    game.particles.push({
      x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
      life: life * rand(0.6, 1.2), max: life, color: color,
      size: size * rand(0.6, 1.3), grav: 60
    });
  }
}
function floater(x, y, text, color) {
  game.floaters.push({ x: x, y: y, text: text, t: 0, life: 0.95, color: color || '#ffd479' });
}

/* ---------------- player ---------------- */
function playerIntent() {
  var ix = 0, iy = 0;
  if (keys.left) ix -= 1;
  if (keys.right) ix += 1;
  if (keys.up) iy -= 1;
  if (keys.down) iy += 1;
  if (ix || iy) {
    var l = Math.hypot(ix, iy);
    return { x: ix / l, y: iy / l, active: true, keyboard: true };
  }
  if (pointer.down) {
    var w = screenToWorld(pointer.x, pointer.y);
    var dx = w.x - game.player.x, dy = w.y - game.player.y;
    var d = Math.hypot(dx, dy);
    if (d > 8) return { x: dx / d, y: dy / d, active: true, keyboard: false, aimX: w.x, aimY: w.y };
  }
  return { x: 0, y: 0, active: false };
}

function updatePlayer(dt) {
  var p = game.player, lv = game.level;
  p.invuln = Math.max(0, p.invuln - dt);
  p.hurtT = Math.max(0, p.hurtT - dt * 2.2);

  if (p.strike) {
    p.strike.t += dt;
    var g = p.strike.g;
    // lunge into the guard, then the fist lands
    var k = clamp(p.strike.t / 0.12, 0, 1);
    if (!g.down && k >= 1 && !p.strike.hit) {
      p.strike.hit = true;
      g.down = true; g.downT = 0; g.alert = 0; g.state = 'down';
      g.hitAng = Math.atan2(g.y - p.y, g.x - p.x);
      game.takedowns++; game.guardsDown++;
      burst(g.x, g.y, 14, '#ffe9b0', 190, 0.5, 2.8);
      burst(g.x, g.y, 6, '#ffffff', 120, 0.35, 2);
      floater(g.x, g.y - 26, '+' + (g.type === 'commander' ? 30 : 10), g.type === 'commander' ? '#ffd479' : '#dfe9ff');
      game.shake = Math.max(game.shake, 7);
      Sfx.strike();
      updateHud();
      if (game.guardsDown >= lv.totalGuards) {
        setHint('ALL GUARDS DOWN · OPEN THE CHEST', 3);
        Sfx.win();
      }
    }
    if (p.strike.t >= 0.34) p.strike = null;
    return;
  }

  var dir = playerIntent();
  p.moving = dir.active;
  if (dir.active) {
    p.ang = Math.atan2(dir.y, dir.x);
    var sp = PLAYER_SPEED * dt;
    var mx = dir.x * sp, my = dir.y * sp;
    if (!blockedAt(p.x + mx, p.y, PLAYER_R)) p.x += mx;
    if (!blockedAt(p.x, p.y + my, PLAYER_R)) p.y += my;
    p.walkT += dt * 9;
    p.footT -= dt;
    if (p.footT <= 0) {
      p.footT = 0.26;
      Sfx.step();
      game.particles.push({
        x: p.x - dir.x * 8, y: p.y + 8, vx: rand(-14, 14), vy: rand(-18, -4),
        life: 0.35, max: 0.35, color: 'rgba(190,205,225,0.35)', size: rand(1.6, 3.2), grav: -4
      });
    }
  } else {
    p.walkT += dt * 1.2;
  }

  // chips
  for (var i = 0; i < lv.chips.length; i++) {
    var c = lv.chips[i];
    if (c.got) continue;
    if (dist(p.x, p.y, c.x, c.y) < 22) {
      c.got = true; game.chips++;
      burst(c.x, c.y, 12, '#ffd479', 150, 0.5, 2.4);
      floater(c.x, c.y - 14, '+5', '#ffd479');
      Sfx.coin();
    }
  }

  if (!p.strike) tryStrike();

  // chest
  var chest = lv.exit;
  var near = dist(p.x, p.y, chest.x, chest.y) < 30;
  if (game.guardsDown >= lv.totalGuards) {
    if (near) { if (game.chestOpen === 0) game.chestOpen = 0.0001; }
  } else if (near) {
    setHint('THE CHEST IS SEALED · ' + (lv.totalGuards - game.guardsDown) + ' GUARDS LEFT', 1.4);
  }
  if (game.chestOpen > 0) {
    var before = game.chestOpen;
    game.chestOpen += dt;
    if (before < 0.32 && game.chestOpen >= 0.32) {
      burst(chest.x, chest.y - 6, 22, '#ffd479', 220, 0.9, 3);
      Sfx.coin();
    }
    if (game.chestOpen > 0.75) winLevel();
  }
}

function tryStrike() {
  var p = game.player, lv = game.level, best = null, bestD = 1e9;
  for (var i = 0; i < lv.guards.length; i++) {
    var g = lv.guards[i];
    if (g.down || g.state === 'chase') continue;
    if (g.alert > 0.45) continue;
    var d = dist(p.x, p.y, g.x, g.y);
    if (d > STRIKE_RANGE) continue;
    var fx = Math.cos(g.ang), fy = Math.sin(g.ang);
    var ux = (p.x - g.x) / (d || 1), uy = (p.y - g.y) / (d || 1);
    if (fx * ux + fy * uy > 0.2) continue;   // he is looking at you: no silent punch
    if (d < bestD) { bestD = d; best = g; }
  }
  if (best) {
    p.strike = { g: best, t: 0, hit: false };
    p.ang = Math.atan2(best.y - p.y, best.x - p.x);
    Sfx.spark();
  }
}

function guardSees(g, px, py) {
  if (g.down) return false;
  var dx = px - g.x, dy = py - g.y;
  var d = Math.sqrt(dx * dx + dy * dy);
  if (d > g.range) return false;
  if (d < 16) return true;
  var a = Math.atan2(dy, dx);
  if (Math.abs(angDiff(a, g.ang)) > g.fov / 2) return false;
  return losClear(g.x, g.y, px, py);
}

/* ---------------- guard AI ---------------- */
function updateGuards(dt) {
  var lv = game.level, p = game.player;
  for (var i = 0; i < lv.guards.length; i++) {
    var g = lv.guards[i];
    if (g.down) { g.downT = (g.downT || 0) + dt; continue; }
    var sees = guardSees(g, p.x, p.y);

    if (sees) {
      g.alert = Math.min(1, g.alert + dt / (g.type === 'turret' ? 0.85 : 0.7));
      g.lastSeen = { x: p.x, y: p.y };
      if (g.alert >= 1 && g.state !== 'chase') {
        g.state = 'chase'; g.chaseT = 0;
        game.alerts++;
        game.flash = 0.5; game.flashColor = '#ff6b6b';
        game.shake = Math.max(game.shake, 6);
        Sfx.alarm();
        setHint('SPOTTED!', 1.2);
        alertNeighbours(g);
      }
    } else {
      g.alert = Math.max(0, g.alert - dt / 1.1);
    }

    if (g.type === 'turret') {
      if (g.state === 'chase') g.ang += angDiff(Math.atan2(p.y - g.y, p.x - g.x), g.ang) * Math.min(1, dt * 4);
      else {
        g.ang += g.sweep * dt;
        if (g.sweep > 0 && g.ang > g.a1) { g.ang = g.a1; g.sweep *= -1; }
        if (g.sweep < 0 && g.ang < g.a0) { g.ang = g.a0; g.sweep *= -1; }
      }
    } else if (g.state === 'chase') {
      var tx = g.lastSeen ? g.lastSeen.x : p.x, ty = g.lastSeen ? g.lastSeen.y : p.y;
      if (dist(g.x, g.y, tx, ty) > 6) moveGuard(g, tx, ty, g.speed * (g.type === 'commander' ? 1.5 : 1.45), dt);
      else {
        g.chaseT += dt;
        if (g.chaseT > 2.4) { g.state = 'patrol'; g.alert = 0; g.chaseT = 0; }
      }
      if (sees) g.chaseT = 0;
    } else if (g.state === 'investigate') {
      var ix = g.lastSeen ? g.lastSeen.x : g.x, iy = g.lastSeen ? g.lastSeen.y : g.y;
      if (dist(g.x, g.y, ix, iy) > 6) moveGuard(g, ix, iy, g.speed * 1.15, dt);
      g.chaseT -= dt;
      if (g.chaseT <= 0) g.state = 'patrol';
    } else {
      patrolStep(g, dt);
    }

    // body contact: costs a heart, knocks you back
    if (!p.strike && p.invuln <= 0 && dist(g.x, g.y, p.x, p.y) < PLAYER_R + GUARD_R - 4) {
      hurtPlayer(g);
      if (game.state !== 'playing') return;
    }
  }
}

function hurtPlayer(g) {
  var p = game.player;
  p.hearts--;
  p.invuln = 1.4;
  p.hurtT = 1;
  game.flash = 0.6; game.flashColor = '#ff5a5a';
  game.shake = 9;
  Sfx.hurt();
  var a = Math.atan2(p.y - g.y, p.x - g.x);
  for (var i = 0; i < 3; i++) {
    var nx = p.x + Math.cos(a) * (10 + i * 3), ny = p.y + Math.sin(a) * (10 + i * 3);
    if (!blockedAt(nx, ny, PLAYER_R)) { p.x = nx; p.y = ny; }
  }
  burst(p.x, p.y, 8, '#ff8a8a', 140, 0.4, 2.4);
  updateHud();
  if (p.hearts <= 0) { loseLevel(); return; }
  setHint('CAUGHT · ' + p.hearts + ' LEFT', 1.2);
  g.state = 'investigate'; g.chaseT = 1.2; g.alert = 0;
}

function alertNeighbours(src) {
  var lv = game.level, p = game.player;
  for (var i = 0; i < lv.guards.length; i++) {
    var g = lv.guards[i];
    if (g.down || g === src) continue;
    if (dist(g.x, g.y, src.x, src.y) < TILE * 9) {
      g.lastSeen = { x: p.x, y: p.y };
      if (g.state !== 'chase') { g.state = 'investigate'; g.chaseT = 2.6; g.alert = Math.max(g.alert, 0.5); }
    }
  }
}

function moveGuard(g, tx, ty, speed, dt) {
  var dx = tx - g.x, dy = ty - g.y;
  var d = Math.hypot(dx, dy) || 1;
  var step = speed * dt;
  if (step > d) step = d;
  var nx = g.x + dx / d * step, ny = g.y + dy / d * step;
  if (!blockedAt(nx, g.y, GUARD_R)) g.x = nx;
  if (!blockedAt(g.x, ny, GUARD_R)) g.y = ny;
  var want = Math.atan2(dy, dx);
  g.ang += angDiff(want, g.ang) * Math.min(1, dt * 6);
  g.walkT = (g.walkT || 0) + dt * 8;
}

function patrolStep(g, dt) {
  if (!g.pts || g.pts.length === 0) return;
  var target = g.pts[g.wp];
  if (g.pauseT > 0) {
    g.pauseT -= dt;
    g.ang += g.lookDir * dt * 1.1;
    var base = g.homeAng;
    if (Math.abs(angDiff(g.ang, base)) > 0.55) {
      g.ang = base + (angDiff(g.ang, base) > 0 ? 0.55 : -0.55);
      g.lookDir *= -1;
    }
    g.walkT = (g.walkT || 0) + dt * 1.2;
    return;
  }
  var d = dist(g.x, g.y, target.x, target.y);
  if (d < 3) {
    if (g.pts.length > 1) {
      g.pauseT = g.type === 'commander' ? 0.35 : rand(0.5, 0.95);
      if (g.wp === g.pts.length - 1) g.dir = -1;
      else if (g.wp === 0) g.dir = 1;
      g.wp = clamp(g.wp + g.dir, 0, g.pts.length - 1);
      var nxt = g.pts[g.wp];
      g.homeAng = Math.atan2(nxt.y - g.y, nxt.x - g.x);
      g.ang = g.homeAng;
      g.lookDir = 1;
    }
    return;
  }
  moveGuard(g, target.x, target.y, g.speed, dt);
  g.homeAng = g.ang;
}

/* ---------------- effects ---------------- */
function updateEffects(dt) {
  var i, e;
  for (i = game.particles.length - 1; i >= 0; i--) {
    e = game.particles[i];
    e.life -= dt;
    if (e.life <= 0) { game.particles.splice(i, 1); continue; }
    e.x += e.vx * dt; e.y += e.vy * dt;
    e.vy += (e.grav || 0) * dt;
    e.vx *= 0.98; e.vy *= 0.98;
  }
  for (i = game.floaters.length - 1; i >= 0; i--) {
    e = game.floaters[i];
    e.t += dt;
    e.y -= 26 * dt;
    if (e.t > e.life) game.floaters.splice(i, 1);
  }
  game.shake = Math.max(0, game.shake - dt * 26);
  game.flash = Math.max(0, game.flash - dt * 1.6);
  if (game.hintT > 0) {
    game.hintT -= dt;
    if (game.hintT <= 0) hintEl.classList.remove('on');
  }
}

/* ============================================================
   3D WORLD - three.js scene: dark room, tiled floor, torch light,
   low-poly humanoids with a walk cycle, floor vision cones
   ============================================================ */
var U = 1 / TILE;                 // 2D units -> tiles
var W = { root: null, idx: -1, cones: [], guards: [], player: null, chest: null, lid: null, chips: [], dust: null, flames: [], lampPools: [], glowTex: null, blobTex: null, pool: null };

/* ---------------- textures ---------------- */
function tileTexture() {
  var c = document.createElement('canvas');
  c.width = c.height = 256;
  var g = c.getContext('2d');
  // stone slab base
  var grad = g.createLinearGradient(0, 0, 256, 256);
  grad.addColorStop(0, '#2b313c');
  grad.addColorStop(0.5, '#252b35');
  grad.addColorStop(1, '#1e232c');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  // mottling
  for (var i = 0; i < 1600; i++) {
    var v = 26 + Math.floor(Math.random() * 26);
    g.fillStyle = 'rgba(' + v + ',' + (v + 5) + ',' + (v + 13) + ',' + (0.10 + Math.random() * 0.22) + ')';
    var s = 2 + Math.random() * 5;
    g.fillRect(Math.random() * 256, Math.random() * 256, s, s);
  }
  // cracks
  g.strokeStyle = 'rgba(14,17,23,.28)';
  g.lineWidth = 1.4;
  for (var k = 0; k < 2; k++) {
    g.beginPath();
    var cx = Math.random() * 256, cy = Math.random() * 256;
    g.moveTo(cx, cy);
    for (var seg = 0; seg < 4; seg++) {
      cx += (Math.random() - 0.5) * 60;
      cy += (Math.random() - 0.5) * 60;
      g.lineTo(cx, cy);
    }
    g.stroke();
  }
  // bevel: light top-left, dark bottom-right
  g.strokeStyle = 'rgba(196,214,238,.09)';
  g.lineWidth = 5;
  g.beginPath(); g.moveTo(4, 250); g.lineTo(4, 4); g.lineTo(250, 4); g.stroke();
  g.strokeStyle = 'rgba(6,8,12,.6)';
  g.lineWidth = 6;
  g.beginPath(); g.moveTo(252, 6); g.lineTo(252, 252); g.lineTo(6, 252); g.stroke();
  // grout
  g.strokeStyle = 'rgba(6,8,12,.95)';
  g.lineWidth = 9;
  g.strokeRect(0, 0, 256, 256);
  var t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

function glowTexture() {
  var c = document.createElement('canvas');
  c.width = c.height = 128;
  var g = c.getContext('2d');
  var rg = g.createRadialGradient(64, 64, 2, 64, 64, 62);
  rg.addColorStop(0, 'rgba(255,214,150,0.95)');
  rg.addColorStop(0.35, 'rgba(255,166,80,0.45)');
  rg.addColorStop(1, 'rgba(255,140,50,0)');
  g.fillStyle = rg;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

function shadowBlobTexture() {
  var c = document.createElement('canvas');
  c.width = c.height = 64;
  var g = c.getContext('2d');
  var rg = g.createRadialGradient(32, 32, 2, 32, 32, 30);
  rg.addColorStop(0, 'rgba(0,0,0,0.62)');
  rg.addColorStop(0.6, 'rgba(0,0,0,0.3)');
  rg.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = rg;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function rugTexture(seed) {
  var c = document.createElement('canvas');
  c.width = c.height = 128;
  var g = c.getContext('2d');
  var base = seed % 2 ? '#43242c' : '#26313f';
  var trim = seed % 2 ? '#8a6238' : '#8a7a4a';
  g.fillStyle = base; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = trim; g.lineWidth = 5; g.strokeRect(8, 8, 112, 112);
  g.strokeStyle = 'rgba(255,235,200,.10)'; g.lineWidth = 3; g.strokeRect(20, 20, 88, 88);
  g.fillStyle = trim;
  for (var i = 0; i < 5; i++) {
    for (var j = 0; j < 5; j++) {
      if ((i + j) % 2 === 0) g.fillRect(38 + i * 10, 38 + j * 10, 6, 6);
    }
  }
  var t = new THREE.CanvasTexture(c);
  return t;
}

/* ---------------- characters ---------------- */
function makeCharacter(pal) {
  var g = new THREE.Group();
  g.scale.setScalar(1.22);
  var mSkin = new THREE.MeshStandardMaterial({ color: pal.skin, roughness: 0.8, flatShading: true });
  var mBody = new THREE.MeshStandardMaterial({ color: pal.body, roughness: 0.85, flatShading: true });
  var mBody2 = new THREE.MeshStandardMaterial({ color: pal.body2, roughness: 0.9, flatShading: true });
  var mHat = new THREE.MeshStandardMaterial({ color: pal.hat, roughness: 0.7, flatShading: true });
  var mTrim = new THREE.MeshStandardMaterial({ color: pal.trim, roughness: 0.42, metalness: 0.45 });
  var mDark = new THREE.MeshStandardMaterial({ color: 0x11141a, roughness: 0.85 });
  var mEye = new THREE.MeshBasicMaterial({ color: pal.hood ? 0x9fe4ff : 0xffd8a0, toneMapped: false });

  /* legs: tapered, with boots */
  function leg(sx) {
    var pivot = new THREE.Group();
    pivot.position.set(sx * 0.1, 0.42, 0);
    var thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.072, 0.34, 6), mBody2);
    thigh.position.y = -0.17;
    thigh.castShadow = true;
    var boot = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.1, 0.2), mDark);
    boot.position.set(0, -0.37, 0.03);
    pivot.add(thigh, boot);
    return pivot;
  }
  var legL = leg(-1), legR = leg(1);
  g.add(legL, legR);

  /* hips + torso */
  var hips = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.16, 0.22), mBody2);
  hips.position.y = 0.44;
  g.add(hips);
  var torso = new THREE.Mesh(new THREE.CylinderGeometry(0.172, 0.222, 0.42, 8), mBody);
  torso.position.y = 0.7;
  torso.castShadow = true;
  g.add(torso);
  var belt = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.06, 0.25), mTrim);
  belt.position.y = 0.49;
  g.add(belt);
  var buckle = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.07, 0.02), mTrim);
  buckle.position.set(0, 0.49, -0.13);
  g.add(buckle);

  /* shoulders + arms */
  var shoulderGeo = new THREE.SphereGeometry(0.1, 8, 6);
  var shL = new THREE.Mesh(shoulderGeo, mBody2);
  shL.position.set(-0.235, 0.87, 0);
  var shR = new THREE.Mesh(shoulderGeo, mBody2);
  shR.position.set(0.235, 0.87, 0);
  g.add(shL, shR);

  function arm(sx) {
    var pivot = new THREE.Group();
    pivot.position.set(sx * 0.25, 0.85, 0);
    var armMat = pal.hood ? mHat : mBody;
    var upper = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.055, 0.26, 6), armMat);
    upper.position.y = -0.13;
    upper.castShadow = true;
    var fore = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.048, 0.22, 6), armMat);
    fore.position.y = -0.36;
    var hand = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), mSkin);
    hand.position.y = -0.48;
    pivot.add(upper, fore, hand);
    return pivot;
  }
  var armL = arm(-1), armR = arm(1);
  g.add(armL, armR);

  /* head */
  var head = new THREE.Mesh(new THREE.SphereGeometry(0.145, 14, 12), mSkin);
  head.position.y = 1.02;
  head.scale.set(1, 1.05, 0.96);
  head.castShadow = true;
  g.add(head);
  var face = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.11, 0.03), pal.hood ? mDark : mSkin);
  face.position.set(0, 1.0, -0.135);
  g.add(face);
  var eyeGeo = new THREE.BoxGeometry(0.036, 0.02, 0.02);
  var eyeL = new THREE.Mesh(eyeGeo, mEye);
  eyeL.position.set(-0.043, 1.03, -0.152);
  var eyeR = new THREE.Mesh(eyeGeo, mEye);
  eyeR.position.set(0.043, 1.03, -0.152);
  g.add(eyeL, eyeR);

  if (pal.hood) {
    /* hood: shell over the skull, peak at the back, cowl on the shoulders */
    var hood = new THREE.Mesh(new THREE.SphereGeometry(0.178, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.58), mHat);
    hood.position.y = 1.03;
    hood.rotation.x = -0.2;
    hood.castShadow = true;
    g.add(hood);
    var peak = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.22, 7), mHat);
    peak.position.set(0, 1.1, 0.13);
    peak.rotation.x = Math.PI * 0.42;
    g.add(peak);
    var cowl = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.23, 0.16, 10), mHat);
    cowl.position.y = 0.9;
    cowl.castShadow = true;
    g.add(cowl);
  } else {
    /* guard: cap with a brim, chin strap */
    var cap = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.16, 0.1, 10), mHat);
    cap.position.y = 1.13;
    cap.castShadow = true;
    g.add(cap);
    var brim = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.03, 0.13), mHat);
    brim.position.set(0, 1.1, -0.13);
    g.add(brim);
    var strap = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.02, 0.02), mDark);
    strap.position.set(0, 0.97, -0.145);
    g.add(strap);
    /* shoulder pads + chest badge */
    var padGeo = new THREE.BoxGeometry(0.13, 0.06, 0.16);
    var padL = new THREE.Mesh(padGeo, mTrim);
    padL.position.set(-0.19, 0.9, 0);
    var padR = new THREE.Mesh(padGeo, mTrim);
    padR.position.set(0.19, 0.9, 0);
    g.add(padL, padR);
    var badge = new THREE.Mesh(new THREE.SphereGeometry(0.032, 6, 5), mEye);
    badge.position.set(0.09, 0.8, -0.2);
    g.add(badge);
  }

  /* soft contact shadow so the silhouette sits on the floor */
  if (!W.blobTex) W.blobTex = shadowBlobTexture();
  var blob = new THREE.Mesh(
    new THREE.PlaneGeometry(0.85, 0.85),
    new THREE.MeshBasicMaterial({ map: W.blobTex, transparent: true, depthWrite: false, opacity: 0.85 })
  );
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.014;
  blob.renderOrder = 1;
  g.add(blob);

  g.userData = { legL: legL, legR: legR, armL: armL, armR: armR, torso: torso, head: head, blob: blob, pal: pal };
  return g;
}

function dimHex(hex, k) {
  var c = new THREE.Color(hex);
  c.multiplyScalar(k);
  return c.getHex();
}
function playerPalette() {
  var sk = SKINS[save.skin] || SKINS[0];
  return { skin: 0xd9a97e, body: sk.body, body2: sk.accent, hat: sk.hood, trim: dimHex(sk.trim, 0.5), hood: true };
}
function guardPalette(g) {
  if (g.type === 'commander') {
    return { skin: 0xd9a97e, body: 0x8f3640, body2: 0x55202a, hat: 0x2a1013, trim: 0xd8b25a, hood: false };
  }
  return { skin: 0xd9a97e, body: 0x4e6488, body2: 0x2b3850, hat: 0x161d29, trim: 0x8fa3bd, hood: false };
}

/* ---------------- world build ---------------- */
function disposeWorld() {
  if (!W.root) return;
  scene.remove(W.root);
  W.root.traverse(function (o) {
    if (o.geometry) o.geometry.dispose();
    if (o.material) {
      if (o.material.map) o.material.map.dispose();
      o.material.dispose();
    }
  });
  W.root = null; W.cones = []; W.guards = []; W.player = null; W.chest = null; W.lid = null; W.chips = [];
  W.flames = []; W.lampPools = [];
}

function rngFrom(seed) {
  var s = (seed + 1) * 2654435761 % 4294967296;
  return function () {
    s = (s + 0x6D2B79F5) % 4294967296;
    var t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildWorld(lv) {
  disposeWorld();
  var root = new THREE.Group();
  scene.add(root);
  W.root = root; W.idx = lv.index;
  var rnd = rngFrom(lv.index + 7);

  /* floor */
  var tex = tileTexture();
  tex.repeat.set(lv.w, lv.h);
  var floorTint = [0x9aa4b6, 0xa8a598, 0x93a0ad, 0xa89e8e][lv.index % 4];
  var floor = new THREE.Mesh(
    new THREE.PlaneGeometry(lv.w, lv.h),
    new THREE.MeshStandardMaterial({ map: tex, color: floorTint, roughness: 0.96, metalness: 0.0 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(lv.w / 2, 0, lv.h / 2);
  floor.receiveShadow = true;
  root.add(floor);

  var ground = new THREE.Mesh(
    new THREE.PlaneGeometry(90, 90),
    new THREE.MeshStandardMaterial({ color: 0x04060a, roughness: 1 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(lv.w / 2, -0.03, lv.h / 2);
  ground.receiveShadow = true;
  root.add(ground);

  /* tile scan */
  var walls = [], crates = [], corners = [], openNearWall = [];
  function isWall(x, y) {
    if (x < 0 || y < 0 || x >= lv.w || y >= lv.h) return true;
    return lv.tiles[y][x] === 1;
  }
  for (var y = 0; y < lv.h; y++) {
    for (var x = 0; x < lv.w; x++) {
      var t = lv.tiles[y][x];
      if (t === 1) walls.push([x, y]);
      else if (t === 2) crates.push([x, y]);
      else if (t === 0) {
        var wn = (isWall(x - 1, y) ? 1 : 0) + (isWall(x + 1, y) ? 1 : 0) + (isWall(x, y - 1) ? 1 : 0) + (isWall(x, y + 1) ? 1 : 0);
        if (wn >= 2) corners.push([x, y]);
        else if (wn === 1) openNearWall.push([x, y]);
      }
    }
  }
  var dummy = new THREE.Object3D();

  /* walls: dark body + lighter cap so the top edge reads */
  if (walls.length) {
    var bodyMat = new THREE.MeshStandardMaterial({ color: 0x1d232d, roughness: 0.95, metalness: 0.03 });
    var wm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1.16, 1), bodyMat, walls.length);
    wm.castShadow = true; wm.receiveShadow = true;
    var capMat = new THREE.MeshStandardMaterial({ color: 0x272e39, roughness: 0.9, metalness: 0.05 });
    var cap = new THREE.InstancedMesh(new THREE.BoxGeometry(1.02, 0.09, 1.02), capMat, walls.length);
    cap.receiveShadow = true;
    for (var i = 0; i < walls.length; i++) {
      dummy.position.set(walls[i][0] + 0.5, 0.58, walls[i][1] + 0.5);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      wm.setMatrixAt(i, dummy.matrix);
      dummy.position.set(walls[i][0] + 0.5, 1.2, walls[i][1] + 0.5);
      dummy.updateMatrix();
      cap.setMatrixAt(i, dummy.matrix);
    }
    root.add(wm, cap);
    /* a lighter band along the wall faces so the flat sides read */
    var trim = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1.0, 0.08, 1.0),
      new THREE.MeshStandardMaterial({ color: 0x2f3743, roughness: 0.9 }),
      walls.length
    );
    trim.receiveShadow = true;
    for (var wi = 0; wi < walls.length; wi++) {
      dummy.position.set(walls[wi][0] + 0.5, 0.34, walls[wi][1] + 0.5);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      trim.setMatrixAt(wi, dummy.matrix);
    }
    root.add(trim);
  }

  /* crates: wooden boxes with a lighter lid */
  if (crates.length) {
    var cm = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.82, 0.72, 0.82),
      new THREE.MeshStandardMaterial({ color: 0x2a1d10, roughness: 0.9 }),
      crates.length
    );
    cm.castShadow = true; cm.receiveShadow = true;
    var lids = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.86, 0.06, 0.86),
      new THREE.MeshStandardMaterial({ color: 0x352618, roughness: 0.86 }),
      crates.length
    );
    for (var k = 0; k < crates.length; k++) {
      var rot = (rnd() - 0.5) * 0.24;
      dummy.position.set(crates[k][0] + 0.5, 0.36, crates[k][1] + 0.5);
      dummy.rotation.set(0, rot, 0);
      dummy.updateMatrix();
      cm.setMatrixAt(k, dummy.matrix);
      dummy.position.set(crates[k][0] + 0.5, 0.73, crates[k][1] + 0.5);
      dummy.updateMatrix();
      lids.setMatrixAt(k, dummy.matrix);
    }
    root.add(cm, lids);
  }

  /* extra crates against the walls to break up the floor */
  var wallCrates = openNearWall.filter(function (c) {
    if (c[0] < 1 || c[1] < 1 || c[0] > lv.w - 2 || c[1] > lv.h - 2) return false;
    return rnd() < 0.18;
  }).slice(0, 6);
  if (wallCrates.length) {
    var wcm = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.6, 0.52, 0.6),
      new THREE.MeshStandardMaterial({ color: 0x1c1309, roughness: 0.92 }),
      wallCrates.length
    );
    wcm.castShadow = true; wcm.receiveShadow = true;
    for (var wci = 0; wci < wallCrates.length; wci++) {
      var wx = wallCrates[wci][0] + 0.5, wz = wallCrates[wci][1] + 0.5;
      if (isWall(wallCrates[wci][0] - 1, wallCrates[wci][1])) wx -= 0.24;
      else if (isWall(wallCrates[wci][0] + 1, wallCrates[wci][1])) wx += 0.24;
      else if (isWall(wallCrates[wci][0], wallCrates[wci][1] - 1)) wz -= 0.24;
      else if (isWall(wallCrates[wci][0], wallCrates[wci][1] + 1)) wz += 0.24;
      dummy.position.set(wx, 0.26, wz);
      dummy.rotation.set(0, rnd() * 1.2, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      wcm.setMatrixAt(wci, dummy.matrix);
    }
    root.add(wcm);
  }

  /* barrels and pots tucked into corners (instanced, purely decorative) */
  var cornerPick = corners.filter(function (c) {
    if (c[0] < 1 || c[1] < 1 || c[0] > lv.w - 2 || c[1] > lv.h - 2) return false;
    return rnd() < 0.5;
  });
  var barrels = [], pots = [];
  for (var cp = 0; cp < cornerPick.length; cp++) {
    if (rnd() < 0.6) barrels.push(cornerPick[cp]); else pots.push(cornerPick[cp]);
  }
  if (barrels.length) {
    var bm = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.3, 0.27, 0.66, 10),
      new THREE.MeshStandardMaterial({ color: 0x241809, roughness: 0.92 }),
      barrels.length
    );
    bm.castShadow = true; bm.receiveShadow = true;
    var band = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.315, 0.315, 0.07, 10),
      new THREE.MeshStandardMaterial({ color: 0x6b6760, roughness: 0.55, metalness: 0.45 }),
      barrels.length
    );
    for (var bi = 0; bi < barrels.length; bi++) {
      dummy.position.set(barrels[bi][0] + 0.5, 0.33, barrels[bi][1] + 0.5);
      dummy.rotation.set(0, rnd() * 3, 0);
      dummy.updateMatrix();
      bm.setMatrixAt(bi, dummy.matrix);
      dummy.position.y = 0.42;
      dummy.updateMatrix();
      band.setMatrixAt(bi, dummy.matrix);
    }
    root.add(bm, band);
  }
  if (pots.length) {
    var pm = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.24, 9, 7),
      new THREE.MeshStandardMaterial({ color: 0x231a10, roughness: 0.94 }),
      pots.length
    );
    pm.castShadow = true; pm.receiveShadow = true;
    for (var pi2 = 0; pi2 < pots.length; pi2++) {
      dummy.position.set(pots[pi2][0] + 0.5, 0.22, pots[pi2][1] + 0.5);
      dummy.rotation.set(0, rnd() * 3, 0);
      dummy.scale.set(1, 0.85 + rnd() * 0.3, 1);
      dummy.updateMatrix();
      pm.setMatrixAt(pi2, dummy.matrix);
      dummy.scale.set(1, 1, 1);
    }
    root.add(pm);
  }

  /* wall torches: flame, warm point light, light pool on the floor */
  var interior = openNearWall.filter(function (c) {
    return c[0] >= 2 && c[1] >= 2 && c[0] <= lv.w - 3 && c[1] <= lv.h - 3;
  });
  interior.sort(function (a, b) {
    var da = Math.abs(a[0] - lv.w / 2) + Math.abs(a[1] - lv.h / 2);
    var db = Math.abs(b[0] - lv.w / 2) + Math.abs(b[1] - lv.h / 2);
    return db - da;
  });
  var torchSpots = [];
  for (var si2 = 0; si2 < interior.length && torchSpots.length < 4; si2++) {
    var cand = interior[si2];
    var tooClose = false;
    for (var tj = 0; tj < torchSpots.length; tj++) {
      var dx = torchSpots[tj][0] - cand[0], dy = torchSpots[tj][1] - cand[1];
      if (dx * dx + dy * dy < 15) tooClose = true;
    }
    if (!tooClose) torchSpots.push(cand);
  }
  if (!W.glowTex) W.glowTex = glowTexture();
  for (var ti = 0; ti < torchSpots.length; ti++) {
    var tx = torchSpots[ti][0], ty = torchSpots[ti][1];
    var px = tx + 0.5, pz = ty + 0.5;   /* tile coords are already world units */
    if (isWall(tx - 1, ty)) px -= 0.34;
    else if (isWall(tx + 1, ty)) px += 0.34;
    else if (isWall(tx, ty - 1)) pz -= 0.34;
    else if (isWall(tx, ty + 1)) pz += 0.34;
    var pl = new THREE.PointLight(0xffa552, 2.8, 7.0, 2);
    pl.position.set(px, 1.25, pz);
    root.add(pl);
    var pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.07, 1.02, 7),
      new THREE.MeshStandardMaterial({ color: 0x2a2118, roughness: 0.9 })
    );
    pole.position.set(px, 0.5, pz);
    pole.castShadow = true;
    root.add(pole);
    var cup = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.06, 0.1, 7),
      new THREE.MeshStandardMaterial({ color: 0x6b6156, roughness: 0.5, metalness: 0.6 })
    );
    cup.position.set(px, 1.02, pz);
    root.add(cup);
    var flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.08, 0.3, 7),
      new THREE.MeshBasicMaterial({ color: 0xffb457, toneMapped: false })
    );
    flame.position.set(px, 1.2, pz);
    root.add(flame);
    var flameCore = new THREE.Mesh(
      new THREE.ConeGeometry(0.042, 0.18, 6),
      new THREE.MeshBasicMaterial({ color: 0xfff2cc, toneMapped: false })
    );
    flameCore.position.set(px, 1.18, pz);
    root.add(flameCore);
    W.flames.push({ mesh: flame, core: flameCore, base: 1.2, seed: ti * 1.7 });
    var halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: W.glowTex, color: 0xffb968, transparent: true, opacity: 0.6,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false
    }));
    halo.scale.set(1.05, 1.05, 1);
    halo.position.set(px, 1.22, pz);
    root.add(halo);
    var pool = new THREE.Mesh(
      new THREE.PlaneGeometry(5.0, 5.0),
      new THREE.MeshBasicMaterial({
        map: W.glowTex, transparent: true, opacity: 0.4, depthWrite: false,
        blending: THREE.AdditiveBlending, toneMapped: false
      })
    );
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(px, 0.012, pz);
    root.add(pool);
    W.lampPools.push(pool);
  }

  /* exit chest */
  var chest = new THREE.Group();
  var wood = new THREE.MeshStandardMaterial({ color: 0x6b4a28, roughness: 0.85 });
  var gold = new THREE.MeshStandardMaterial({ color: 0xd8a54a, roughness: 0.4, metalness: 0.55 });
  var base = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.3, 0.44), wood);
  base.position.y = 0.15; base.castShadow = true; base.receiveShadow = true;
  chest.add(base);
  var band1 = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.32, 0.06), gold);
  band1.position.set(0, 0.15, 0.13);
  var band2 = band1.clone(); band2.position.z = -0.13;
  chest.add(band1, band2);
  var lid = new THREE.Group();
  lid.position.set(0, 0.3, -0.22);
  var lidMesh = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.14, 0.44), wood);
  lidMesh.position.set(0, 0.07, 0.22);
  lidMesh.castShadow = true;
  lid.add(lidMesh);
  var lidBand = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.16, 0.06), gold);
  lidBand.position.set(0, 0.07, 0.22);
  lid.add(lidBand);
  chest.add(lid);
  var glow = { intensity: 0 };
  chest.position.set(lv.exit.x * U, 0, lv.exit.y * U);
  root.add(chest);
  W.chest = chest; W.lid = lid; W.chestGlow = glow; W.chestGold = gold;

  /* coins */
  var chipGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.03, 14);
  var chipMat = new THREE.MeshStandardMaterial({ color: 0xf2c14e, roughness: 0.35, metalness: 0.6, emissive: 0x3a2600 });
  for (var ci = 0; ci < lv.chips.length; ci++) {
    var chip = new THREE.Mesh(chipGeo, chipMat);
    chip.rotation.x = Math.PI / 2;
    chip.position.set(lv.chips[ci].x * U, 0.22, lv.chips[ci].y * U);
    chip.castShadow = true;
    root.add(chip);
    W.chips.push(chip);
  }

  /* characters */
  W.player = makeCharacter(playerPalette());
  root.add(W.player);
  for (var gi = 0; gi < lv.guards.length; gi++) {
    var gc = makeCharacter(guardPalette(lv.guards[gi]));
    root.add(gc);
    W.guards.push(gc);
  }

  /* vision cones on the floor: gradient from the guard's feet outward */
  for (var vi = 0; vi < lv.guards.length; vi++) {
    var seg = 26;
    var geo = new THREE.BufferGeometry();
    var pos = new Float32Array((seg + 2) * 3);
    var col = new Float32Array((seg + 2) * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    for (var cs = 0; cs < seg + 2; cs++) {
      var fade = cs === 0 ? 1 : 0.22;
      col[cs * 3] = 1; col[cs * 3 + 1] = fade * 0.62; col[cs * 3 + 2] = fade * 0.18;
    }
    var idx = [];
    for (var s = 1; s <= seg; s++) idx.push(0, s, s + 1);
    geo.setIndex(idx);
    var mat = new THREE.MeshBasicMaterial({
      color: 0xffffff, vertexColors: true, transparent: true, opacity: 0.5,
      depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
      blending: THREE.AdditiveBlending
    });
    var mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = 0.016;
    mesh.frustumCulled = false;
    root.add(mesh);
    W.cones.push(mesh);
  }

  /* dust motes for atmosphere */
  var dustGeo = new THREE.BufferGeometry();
  var dn = 140, dpos = new Float32Array(dn * 3);
  for (var d = 0; d < dn; d++) {
    dpos[d * 3] = Math.random() * lv.w;
    dpos[d * 3 + 1] = 0.2 + Math.random() * 1.4;
    dpos[d * 3 + 2] = Math.random() * lv.h;
  }
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dpos, 3));
  var dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({
    color: 0xffd9a8, size: 0.022, transparent: true, opacity: 0.45, depthWrite: false
  }));
  root.add(dust);
  W.dust = dust;

  /* particle pool for impacts */
  if (!W.pool) {
    var poolGeo = new THREE.SphereGeometry(0.035, 6, 5);
    W.pool = new THREE.InstancedMesh(poolGeo, new THREE.MeshBasicMaterial({ color: 0xffd9a0 }), 220);
    W.pool.frustumCulled = false;
    W.pool.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(W.pool);
  }
}

/* ---------------- per-frame sync ---------------- */
function faceAngle(a) {
  // local -Z should point along (cos a, sin a)
  return Math.atan2(-Math.cos(a), -Math.sin(a));
}

function syncCharacter(ch, x, y, ang, walk, opts) {
  opts = opts || {};
  var ud = ch.userData;
  ch.position.set(x * U, 0, y * U);
  ch.rotation.y = faceAngle(ang);
  var s = Math.sin(walk), c = Math.cos(walk);
  ud.legL.rotation.x = s * 0.62;
  ud.legR.rotation.x = -s * 0.62;
  ud.armL.rotation.x = -s * 0.5;
  ud.armR.rotation.x = s * 0.5 + (opts.punch ? -opts.punch * 2.2 : 0);
  ud.armL.rotation.z = 0.06;
  ud.armR.rotation.z = -0.06;
  ch.position.y = Math.abs(c) * 0.014;
  if (ud.blob) {
    ud.blob.position.y = 0.014 - Math.abs(c) * 0.014;
    var bs = 1 - Math.abs(c) * 0.05;
    ud.blob.scale.set(bs, bs, 1);
  }
  if (opts.lean) ch.rotation.x = opts.lean;
  else ch.rotation.x = 0;
}

function syncWorld(dt) {
  var lv = game.level;
  if (!lv || !W.root) return;

  /* player */
  var p = game.player;
  if (p && W.player) {
    var punch = 0;
    if (p.strike) {
      var k = clamp(p.strike.t / 0.16, 0, 1);
      punch = k < 0.5 ? easeOut(k / 0.5) : 1 - (k - 0.5) / 0.5;
    }
    syncCharacter(W.player, p.x, p.y, p.ang, p.moving ? p.walkT : 0, { punch: punch });
    W.player.visible = !(p.invuln > 0 && Math.floor(p.invuln * 14) % 2 === 0);
    if (p.hurtT > 0) W.player.position.y += p.hurtT * 0.02;
  }

  /* guards */
  for (var i = 0; i < lv.guards.length; i++) {
    var g = lv.guards[i], ch = W.guards[i];
    if (!ch) continue;
    if (g.down) {
      var settle = Math.min(1, (g.downT || 0) * 3.2);
      ch.position.set(g.x * U, 0.13 * settle, g.y * U);
      ch.rotation.set(0, faceAngle(g.ang), 0);
      ch.rotation.z = Math.PI * 0.5 * settle;
      ch.rotation.x = 0.1 * settle;
      ch.userData.legL.rotation.x = 0.35;
      ch.userData.legR.rotation.x = -0.25;
      ch.userData.armL.rotation.x = 0.9;
      ch.userData.armR.rotation.x = -0.7;
      if (ch.userData.blob) ch.userData.blob.rotation.z = -Math.PI * 0.5 * settle;
    } else {
      syncCharacter(ch, g.x, g.y, g.ang, g.walkT || 0, {});
    }
  }

  /* cones */
  for (var c = 0; c < lv.guards.length; c++) {
    var gd = lv.guards[c], mesh = W.cones[c];
    if (!mesh) continue;
    if (gd.down) { mesh.visible = false; continue; }
    mesh.visible = true;
    var pos = mesh.geometry.attributes.position;
    var seg = 26, half = gd.fov / 2;
    pos.setXYZ(0, gd.x * U, 0, gd.y * U);
    for (var r = 0; r <= seg; r++) {
      var a = gd.ang - half + (gd.fov * r / seg);
      var reach = gd.range, step = TILE * 0.45, d = 0;
      while (d < reach) {
        d += step;
        var px = gd.x + Math.cos(a) * d, py = gd.y + Math.sin(a) * d;
        if (solidTile(Math.floor(px / TILE), Math.floor(py / TILE))) { d -= step * 0.55; break; }
      }
      if (d > reach) d = reach;
      pos.setXYZ(r + 1, (gd.x + Math.cos(a) * d) * U, 0, (gd.y + Math.sin(a) * d) * U);
    }
    pos.needsUpdate = true;
    var hot = gd.state === 'chase';
    mesh.material.color.setHex(hot ? 0xff2a1a : (gd.alert > 0.02 ? 0xff4a18 : 0xff5f1e));
    mesh.material.opacity = hot ? 0.55 : (0.4 + gd.alert * 0.2);
  }

  /* chest */
  if (W.chest) {
    var ready = game.guardsDown >= lv.totalGuards;
    var open = clamp(game.chestOpen / 0.6, 0, 1);
    W.lid.rotation.x = -open * 1.5;
    if (W.chestGlow) {
      var target = ready ? 0.55 + Math.sin(game.t * 3.2) * 0.12 : 0.0;
      W.chestGlow.intensity += (target - W.chestGlow.intensity) * 0.1;
      W.chestGold.emissive.setRGB(W.chestGlow.intensity, W.chestGlow.intensity * 0.72, W.chestGlow.intensity * 0.2);
    }
    W.chest.position.y = ready ? Math.sin(game.t * 2.2) * 0.01 : 0;
  }

  /* coins */
  for (var ci = 0; ci < W.chips.length; ci++) {
    var chp = W.chips[ci];
    var src = lv.chips[ci];
    chp.visible = !src.got;
    if (!src.got) {
      chp.rotation.z += dt * 2.4;
      chp.position.y = 0.22 + Math.sin(game.t * 2.6 + ci) * 0.04;
    }
  }

  /* torch flicker */
  for (var f = 0; f < (W.flames ? W.flames.length : 0); f++) {
    var fl = W.flames[f];
    var n = Math.sin(game.t * 9.1 + fl.seed) * 0.5 + Math.sin(game.t * 13.7 + fl.seed * 2) * 0.5;
    fl.mesh.scale.set(1 + n * 0.12, 1 + n * 0.22, 1 + n * 0.12);
    fl.core.scale.set(1 - n * 0.1, 1 + n * 0.18, 1 - n * 0.1);
    fl.mesh.position.y = fl.base + n * 0.012;
    fl.core.position.y = fl.base - 0.02 + n * 0.01;
  }
  for (var lp = 0; lp < (W.lampPools ? W.lampPools.length : 0); lp++) {
    W.lampPools[lp].material.opacity = 0.46 + Math.sin(game.t * 8.3 + lp) * 0.05;
  }

  /* dust drift */
  if (W.dust) W.dust.rotation.y += dt * 0.02;

  /* particles */
  if (W.pool) {
    var n = Math.min(game.particles.length, 220);
    var dm = new THREE.Object3D();
    for (var pi = 0; pi < n; pi++) {
      var e = game.particles[pi];
      dm.position.set(e.x * U, 0.16 + (1 - e.life / e.max) * 0.5, e.y * U);
      var sc = Math.max(0.3, (e.size / 3) * (e.life / e.max));
      dm.scale.set(sc, sc, sc);
      dm.rotation.set(0, 0, 0);
      dm.updateMatrix();
      W.pool.setMatrixAt(pi, dm.matrix);
    }
    W.pool.count = n;
    W.pool.instanceMatrix.needsUpdate = true;
  }
}

/* ---------------- entry point used by the main loop ---------------- */
function render() {
  if (!renderer) return;
  var lv = game.level;
  if (lv && W.idx !== lv.index) buildWorld(lv);
  if (!lv) {
    renderer.render(scene, camera);
    return;
  }
  updateCamera(false);
  syncWorld(1 / 60);
  renderer.render(scene, camera);
}

/* ---------------- shop thumbnails (2D, UI only) ---------------- */
function drawHero(c, x, y, r, ang, sk, t, flip, extra) {
  c.save();
  c.translate(x, y);
  // body
  c.fillStyle = sk.body;
  c.beginPath();
  c.moveTo(0, r * 0.95);
  c.lineTo(-r * 0.72, r * 0.15);
  c.quadraticCurveTo(-r * 0.85, -r * 0.5, 0, -r * 0.62);
  c.quadraticCurveTo(r * 0.85, -r * 0.5, r * 0.72, r * 0.15);
  c.closePath();
  c.fill();
  // hood
  c.fillStyle = sk.hood;
  c.beginPath();
  c.arc(0, -r * 0.62, r * 0.58, Math.PI * 0.92, Math.PI * 2.08);
  c.closePath();
  c.fill();
  c.beginPath();
  c.moveTo(0, -r * 1.32);
  c.lineTo(r * 0.3, -r * 0.7);
  c.lineTo(-r * 0.3, -r * 0.7);
  c.closePath();
  c.fill();
  // face
  c.fillStyle = '#d9a97e';
  c.beginPath();
  c.ellipse(0, -r * 0.5, r * 0.26, r * 0.2, 0, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = 'rgba(30,26,22,.85)';
  c.beginPath(); c.arc(-r * 0.1, -r * 0.53, r * 0.045, 0, Math.PI * 2); c.fill();
  c.beginPath(); c.arc(r * 0.1, -r * 0.53, r * 0.045, 0, Math.PI * 2); c.fill();
  // sash
  c.strokeStyle = sk.trim;
  c.lineWidth = Math.max(2, r * 0.13);
  c.beginPath();
  c.moveTo(-r * 0.5, -r * 0.05);
  c.lineTo(r * 0.5, r * 0.2);
  c.stroke();
  c.restore();
}

/* ---------------- hud hearts ---------------- */
var HEART_SVG = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M12 21s-8-5.1-8-10.4A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 8 3.6C20 15.9 12 21 12 21z' fill='%23ff4d5e' stroke='%23a01a2a' stroke-width='1.6'/%3E%3C/svg%3E\")";
function drawHeartPips(n, max) {
  var el = document.getElementById('hudHearts');
  if (!el) return;
  if (el.children.length !== max) {
    el.innerHTML = '';
    for (var i = 0; i < max; i++) {
      var d = document.createElement('i');
      d.style.backgroundImage = HEART_SVG;
      el.appendChild(d);
    }
  }
  for (var k = 0; k < max; k++) {
    el.children[k].classList.toggle('off', k >= n);
  }
}

/* ============================================================
   UI FLOW + MAIN LOOP + BOOT
   ============================================================ */
var hudEl = document.getElementById('hud');
var hudLevel = document.getElementById('hudLevel');
var hudCoins = document.getElementById('hudCoins');
var hintEl = document.getElementById('hint');
var loadBar = document.getElementById('loadBar');
var btnSound = document.getElementById('btnSound');

var screens = ['scrLoading', 'scrMenu', 'scrLevels', 'scrShop', 'scrPause', 'scrWin', 'scrLose'];
var paused = false;

function show(id) {
  for (var i = 0; i < screens.length; i++) {
    var el = document.getElementById(screens[i]);
    if (el) el.classList.toggle('on', screens[i] === id);
  }
}
function hideAllScreens() {
  for (var i = 0; i < screens.length; i++) {
    var el = document.getElementById(screens[i]);
    if (el) el.classList.remove('on');
  }
}
function $(id) { return document.getElementById(id); }
function on(id, fn) {
  var el = $(id);
  if (!el) return;
  el.addEventListener('click', function (e) {
    e.preventDefault();
    Sfx.resume(); Sfx.ui();
    fn(e);
  });
}

/* ---------------- star icons ---------------- */
function starSvg(filled) {
  return '<svg viewBox="0 0 24 24"><path d="M12 2.6l2.9 6 6.6.9-4.8 4.6 1.2 6.5-5.9-3.2-5.9 3.2 1.2-6.5L2.5 9.5l6.6-.9z" fill="' +
    (filled ? '#ffd479' : 'rgba(255,255,255,.10)') + '" stroke="' +
    (filled ? '#b5811f' : 'rgba(255,255,255,.18)') + '" stroke-width="1.4"/></svg>';
}

/* ---------------- level select ---------------- */
function buildLevelGrid() {
  var grid = $('levelGrid');
  grid.innerHTML = '';
  var open = unlockedCount();
  for (var i = 0; i < LEVELS.length; i++) {
    (function (idx) {
      var n = idx + 1;
      var d = document.createElement('div');
      var st = save.stars[n] || 0;
      d.className = 'lv' + (st ? ' done' : (n > open ? ' lock' : ''));
      d.innerHTML = '<span>' + n + '</span>';
      if (st) {
        var dots = document.createElement('div');
        dots.className = 'st';
        dots.innerHTML = '<i class="f"></i>'.repeat(st) + '<i></i>'.repeat(3 - st);
        d.appendChild(dots);
      }
      if (n <= open) {
        d.addEventListener('click', function () { Sfx.ui(); startLevel(idx); });
      }
      grid.appendChild(d);
    })(i);
  }
}

/* ---------------- shop ---------------- */
function buildShop() {
  var g = $('shopGrid');
  g.innerHTML = '';
  for (var i = 0; i < SKINS.length; i++) {
    (function (idx) {
      var sk = SKINS[idx];
      var owned = idx === 0 || save.skin === idx || (save.owned && save.owned[idx]);
      var d = document.createElement('div');
      d.className = 'skin' + (save.skin === idx ? ' on' : '') + (owned ? ' owned' : ' locked');
      var c = document.createElement('canvas');
      c.width = 128; c.height = 128;
      var cc = c.getContext('2d');
      cc.scale(2, 2);
      drawHero(cc, 32, 32, 15, 0, sk, 0.6, false, null);
      d.appendChild(c);
      var nm = document.createElement('div'); nm.className = 'nm'; nm.textContent = sk.name; d.appendChild(nm);
      var cost = document.createElement('div'); cost.className = 'cost';
      cost.textContent = owned ? (save.skin === idx ? 'Equipped' : 'Equip') : (sk.cost + ' coins');
      d.appendChild(cost);
      d.addEventListener('click', function () { buyOrEquip(idx); });
      g.appendChild(d);
    })(i);
  }
}

function buyOrEquip(idx) {
  var sk = SKINS[idx];
  var owned = idx === 0 || (save.owned && save.owned[idx]);
  if (!owned) {
    if (save.coins < sk.cost) {
      sk_flash_insufficient();
      return;
    }
    save.coins -= sk.cost;
    if (!save.owned) save.owned = {};
    save.owned[idx] = true;
    Sfx.coin();
  } else {
    Sfx.ui();
  }
  save.skin = idx;
  persist();
  updateHud();
  buildShop();
}
function sk_flash_insufficient() {
  Sfx.lose();
  var g = $('shopGrid');
  g.style.transition = 'none';
  g.style.transform = 'translateX(4px)';
  setTimeout(function () { g.style.transform = 'translateX(-4px)'; }, 60);
  setTimeout(function () { g.style.transform = 'translateX(0)'; }, 120);
}

/* ---------------- win / lose ---------------- */
function winLevel() {
  if (game.state !== 'playing') return;
  game.state = 'win';
  Poki.stop();
  var lv = game.level;
  var stars = game.alerts === 0 ? 3 : (game.alerts <= 1 ? 2 : 1);
  game.stars = stars;
  var coins = 40 + 5 * game.chips + (stars === 3 ? 25 : 0);
  for (var i = 0; i < lv.guards.length; i++) coins += lv.guards[i].type === 'commander' ? 30 : 10;
  game.runCoins += coins;
  save.coins += coins;
  var n = lv.index + 1;
  if (!save.stars[n] || save.stars[n] < stars) save.stars[n] = stars;
  save.best[n] = Math.min(save.best[n] || 999, Math.round(game.t));
  persist();
  updateHud();

  var st = '';
  for (var s = 0; s < 3; s++) st += starSvg(s < stars);
  $('winStars').innerHTML = st;
  $('winTitle').textContent = stars === 3 ? 'Perfect run' : 'Level complete';
  $('winBlurb').textContent = stars === 3
    ? 'Nobody saw you. Not one alarm.'
    : (stars === 2 ? 'One close call, but the chest is yours.' : 'You made it out, alarms and all.');
  $('winCoins').textContent = '+' + coins;
  $('winDown').textContent = game.takedowns + ' / ' + lv.totalGuards;
  var next = lv.index + 1;
  var btnNext = $('btnNext');
  if (next >= LEVELS.length) {
    btnNext.textContent = 'Levels';
    btnNext.dataset.done = '1';
  } else {
    btnNext.textContent = 'Next level';
    btnNext.dataset.done = '';
  }
  var btnDouble = $('btnDouble');
  btnDouble.disabled = false;
  btnDouble.dataset.coins = String(coins);
  btnDouble.style.display = (Poki.ready && Poki.hosted) ? 'inline-flex' : 'none';
  show('scrWin');
  hudEl.classList.remove('on');
  Sfx.win();
  burst(lv.exit.x, lv.exit.y, 26, '#7dffc4', 220, 0.9, 3);
}

function loseLevel() {
  if (game.state !== 'playing') return;
  game.state = 'lose';
  Poki.stop();
  game.flash = 0.7; game.flashColor = '#ff5a5a';
  game.shake = 10;
  Sfx.lose();
  var btnRevive = $('btnRevive');
  btnRevive.style.display = (Poki.ready && Poki.hosted && !game.reviveUsed) ? 'inline-flex' : 'none';
  $('loseBlurb').textContent = game.alerts > 0
    ? 'A guard spotted you and closed in. Try a quieter route.'
    : 'You walked straight into a guard. Stay behind them.';
  show('scrLose');
  hudEl.classList.remove('on');
}

function revive() {
  if (game.state !== 'lose' || game.reviveUsed) return;
  var btn = $('btnRevive');
  btn.disabled = true;
  Poki.ad('rewarded').then(function (ok) {
    btn.disabled = false;
    if (!ok) return;
    game.reviveUsed = true;
    var lv = game.level, p = game.player;
    for (var i = 0; i < lv.guards.length; i++) {
      var g = lv.guards[i];
      if (g.down) continue;
      g.alert = 0; g.state = 'patrol'; g.chaseT = 0; g.pauseT = 0;
      g.lastSeen = null;
      if (g.pts && g.pts.length) { g.wp = 0; g.x = g.pts[0].x; g.y = g.pts[0].y; }
    }
    p.x = lv.start.x; p.y = lv.start.y; p.strike = null; p.hearts = p.maxHearts; p.invuln = 1.6;
    game.state = 'playing';
    game.flash = 0; game.alerts = game.alerts;
    hideAllScreens();
    hudEl.classList.add('on');
    updateHud();
    setHint('SECOND CHANCE', 1.6);
    Poki.start();
  });
}

/* ---------------- pause ---------------- */
function togglePause() {
  if (game.state !== 'playing') return;
  paused = true;
  Poki.stop();
  show('scrPause');
  hudEl.classList.remove('on');
}

function resumeGame() {
  hideAllScreens();
  hudEl.classList.add('on');
  paused = false;
  var go = function () { if (game.state === 'playing') Poki.start(); };
  if (Poki.ready) Poki.ad('commercial').then(go); else go();
}

/* ---------------- menu wiring ---------------- */
function goMenu() {
  game.state = 'menu';
  paused = false;
  game.level = null;
  game.player = null;
  Poki.stop();
  hudEl.classList.remove('on');
  buildLevelGrid();
  show('scrMenu');
  updateMenuBlurb();
}

function updateMenuBlurb() {
  var open = unlockedCount();
  var totalStars = 0;
  for (var k in save.stars) if (save.stars[k]) totalStars += save.stars[k];
  var el = $('menuBlurb');
  if (el) {
    el.textContent = 'Level ' + open + ' of ' + LEVELS.length + ' unlocked · ' + totalStars + ' stars · ' +
      save.coins + ' coins. Stay out of the light, take sentries down one at a time, and reach the exit unseen.';
  }
}

function wireUI() {
  on('btnPlay', function () {
    var idx = Math.min(unlockedCount(), LEVELS.length) - 1;
    startLevel(idx);
  });
  on('btnLevels', function () { buildLevelGrid(); show('scrLevels'); });
  on('btnLevelsBack', function () { show('scrMenu'); });
  on('btnShop', function () { buildShop(); show('scrShop'); });
  on('btnShopBack', function () { updateMenuBlurb(); show('scrMenu'); });
  on('btnSound', function () {
    save.muted = !save.muted;
    Sfx.setMuted(save.muted);
    persist();
    btnSound.textContent = 'Sound: ' + (save.muted ? 'off' : 'on');
  });
  on('btnPause', function () { togglePause(); });
  on('btnResume', function () { resumeGame(); });
  on('btnRestart', function () { paused = false; startLevel(game.idx); });
  on('btnQuit', function () { goMenu(); });
  on('btnNext', function () {
    var nxt = game.idx + 1;
    if (nxt >= LEVELS.length) { goMenu(); return; }
    startLevel(nxt);
  });
  on('btnReplay', function () { startLevel(game.idx, { noAd: false }); });
  on('btnWinMenu', function () { goMenu(); });
  on('btnRetry', function () { startLevel(game.idx); });
  on('btnRevive', function () { revive(); });
  on('btnLoseMenu', function () { goMenu(); });
  on('btnDouble', function () {
    var btn = $('btnDouble');
    var coins = parseInt(btn.dataset.coins || '0', 10) || 0;
    btn.disabled = true;
    Poki.ad('rewarded').then(function (ok) {
      if (!ok) { btn.disabled = false; return; }
      save.coins += coins;
      game.runCoins += coins;
      persist();
      updateHud();
      btn.textContent = 'Doubled! +' + coins;
      btn.style.display = 'none';
      $('winCoins').textContent = '+' + (coins * 2);
      Sfx.coin();
    });
  });
}

/* ---------------- main loop ---------------- */
var lastTs = 0;
function frame(ts) {
  if (!lastTs) lastTs = ts;
  var dt = (ts - lastTs) / 1000;
  lastTs = ts;
  if (dt > 0.05) dt = 0.05;
  if (dt < 0) dt = 0;
  game.t += dt;

  if (game.state === 'playing' && !paused && !Poki.adBusy) {
    updatePlayer(dt);
    if (game.state === 'playing') updateGuards(dt);
  }
  updateEffects(dt);
  render();
  requestAnimationFrame(frame);
}

/* ---------------- boot ---------------- */
function boot() {
  loadSave();
  Sfx.muted = save.muted;
  btnSound.textContent = 'Sound: ' + (save.muted ? 'off' : 'on');
  initRenderer();
  bindInput();
  wireUI();
  buildLevelGrid();
  buildShop();
  updateMenuBlurb();
  requestAnimationFrame(frame);

  Poki.init(function () {
    if (loadBar) loadBar.style.width = '100%';
    setTimeout(function () {
      game.state = 'menu';
      show('scrMenu');
      Poki.loadingFinished();
    }, 260);
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}

