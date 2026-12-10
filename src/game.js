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
var CAM_UP = 8.8, CAM_BACK = 6.7;
var CAM_UP_BASE = 8.8, CAM_BACK_BASE = 6.7;
var camFit = 1;
var camSpanX = 0;      /* how much of the room's long axis fits on screen in portrait */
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
  renderer.toneMappingExposure = 0.62;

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

  /* no lamp on the player: it washed him out to cream and inverted the
     silhouette. He is lit by the room like everything else */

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
  /* a small widen on tall screens, the fit below does the real work */
  camera.fov = 36 * clamp(1.35 / camera.aspect, 1, 1.35);
  camera.updateProjectionMatrix();
  fitCameraToRoom();
  updateCamera(true);
}

/* the rig: on a landscape screen the camera sits behind the room, on a portrait
   screen it turns a quarter turn so the room's long side runs up the screen */
var camPortrait = false;

function camRig(s, tx, tz) {
  var lv = game.level;
  var cx = lv ? lv.w / 2 : 0, cz = lv ? lv.h / 2 : 0;
  var px = (tx === undefined || tx === null) ? cx : tx;
  var pz = (tz === undefined || tz === null) ? cz : tz;
  var up = CAM_UP_BASE * s, back = CAM_BACK_BASE * s;
  if (camPortrait) {
    /* quarter turn: the room's long side runs up the screen and the camera
       slides along it with the player */
    return { pos: new THREE.Vector3(px - back, up, pz), look: new THREE.Vector3(px, 0, pz) };
  }
  return { pos: new THREE.Vector3(px, up, pz + back), look: new THREE.Vector3(px, 0, pz) };
}

/* pull the camera back until the whole room, walls included, fills the frame */
function fitCameraToRoom() {
  var lv = game.level;
  if (!lv || !camera) return;
  camPortrait = camera.aspect < 0.95;
  var pts = [];
  /* in portrait the room's long axis fills the screen height and the short
     axis overflows sideways, so only the long axis has to fit the frame; the
     camera slides along the short axis with the player */
  var xs = [0, lv.w];
  var zs = camPortrait ? [lv.h / 2] : [0, lv.h];
  for (var i = 0; i < xs.length; i++) {
    for (var j = 0; j < zs.length; j++) {
      pts.push([xs[i], 0, zs[j]]);
      pts.push([xs[i], 1.16, zs[j]]);
    }
  }
  var lo = 0.6, hi = 6.0, mid = 1;
  var v = new THREE.Vector3();
  var rig;
  for (var it = 0; it < 22; it++) {
    mid = (lo + hi) / 2;
    rig = camRig(mid);
    camera.position.copy(rig.pos);
    camera.lookAt(rig.look);
    camera.updateMatrixWorld();
    var fits = true;
    for (var k = 0; k < pts.length; k++) {
      v.set(pts[k][0], pts[k][1], pts[k][2]).project(camera);
      if (Math.abs(v.x) > 1.06 || Math.abs(v.y) > 1.04) fits = false;
    }
    if (fits) hi = mid; else lo = mid;
  }
  camFit = hi;
  CAM_UP = CAM_UP_BASE * camFit;
  CAM_BACK = CAM_BACK_BASE * camFit;
  camSpanX = 0;
  if (camPortrait) {
    /* how many tiles of the long axis are visible, so the follow can clamp */
    rig = camRig(camFit);
    camera.position.copy(rig.pos);
    camera.lookAt(rig.look);
    camera.updateMatrixWorld();
    var a0 = new THREE.Vector3(lv.w / 2, 0, lv.h / 2).project(camera);
    var a1 = new THREE.Vector3(lv.w / 2, 0, lv.h / 2 + 1).project(camera);
    var pxPerTile = Math.abs(a1.x - a0.x) * view.w * 0.5;
    if (pxPerTile > 0.01) camSpanX = view.w / pxPerTile;
  }
  if (scene.fog) {
    scene.fog.near = 15 * camFit;
    scene.fog.far = 27 * camFit;
  }
}

/* camera rig: high, slightly behind, looking down the same angle as the reference */
function updateCamera(instant) {
  var lv = game.level;
  var tx = 0, tz = 0;
  if (lv) {
    tx = lv.w / 2;
    tz = lv.h / 2;
    if (camPortrait && camSpanX > 0) {
      var half = camSpanX / 2;
      var want = game.player ? game.player.y / TILE : tz;
      var lo = Math.min(half, lv.h / 2);
      var hi = Math.max(lv.h - half, lv.h / 2);
      tz = clamp(want, lo, hi);
      /* a guard outside the crop would be unreachable by sight: nudge toward
         the nearest one, a little, instead of zooming out */
      if (game.player && lv.guards && lv.guards.length) {
        var bestD = 1e9, gz = null;
        for (var gi = 0; gi < lv.guards.length; gi++) {
          var g = lv.guards[gi];
          if (g.down) continue;
          var d = Math.abs(g.x - game.player.x) + Math.abs(g.y - game.player.y);
          if (d < bestD) { bestD = d; gz = g.y / TILE; }
        }
        if (gz !== null && Math.abs(gz - tz) > half * 0.5) {
          tz = clamp(tz + clamp(gz - tz, -half * 0.3, half * 0.3), lo, hi);
        }
      }
    }
  }
  var rig = camRig(camFit, tx, tz);
  var wantLook = rig.look.clone();
  var wantPos = rig.pos.clone();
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
  fitCameraToRoom();
  updateCamera(true);
  hideAllScreens();
  hudEl.classList.add('on');
  hudLevel.textContent = 'LEVEL ' + (index + 1) + ' \u00b7 ' + game.level.name.toUpperCase();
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
function rugTexture() {
  var c = document.createElement('canvas');
  c.width = c.height = 256;
  var g = c.getContext('2d');
  g.fillStyle = '#2c2c31';
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = '#4e4e58';
  g.lineWidth = 24;
  g.strokeRect(12, 12, 232, 232);
  g.strokeStyle = '#141418';
  g.lineWidth = 6;
  g.strokeRect(30, 30, 196, 196);
  g.save();
  g.translate(128, 128);
  g.rotate(Math.PI / 4);
  g.strokeStyle = '#585863';
  g.lineWidth = 9;
  g.strokeRect(-44, -44, 88, 88);
  g.strokeStyle = '#38383f';
  g.lineWidth = 5;
  g.strokeRect(-22, -22, 44, 44);
  g.restore();
  for (var i = 0; i < 3600; i++) {
    var v = Math.random() < 0.5 ? 22 : 66;
    g.fillStyle = 'rgba(' + v + ',' + v + ',' + (v + 5) + ',0.22)';
    g.fillRect(Math.random() * 256, Math.random() * 256, 2, 1);
  }
  var t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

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

/* ---------------- characters (Kenney "Mini Characters", CC0) ---------------- */
var MODELS = {};
var MODEL_KINDS = ['hero'];   /* Quaternius universal-animation humanoid, CC0 */
var CHAR_H = 1.06;          // world height of a character
var MODEL_YAW = Math.PI;    // model forward is +Z; our convention is -Z

function loadModels(done) {
  if (!THREE.GLTFLoader) { done(); return; }
  var loader = new THREE.GLTFLoader();
  var left = MODEL_KINDS.length;
  function one() { if (--left === 0) done(); }
  MODEL_KINDS.forEach(function (k) {
    loader.load('models/' + k + '.glb', function (gltf) {
      MODELS[k] = gltf;
      one();
    }, undefined, function (e) {
      console.warn('model failed', k, e && e.message);
      one();
    });
  });
}

function makeCharacter(kind) {
  var g = new THREE.Group();
  var src = MODELS.hero;
  var ud = { kind: kind, mixer: null, actions: {}, current: null, lastStrike: null, lx: 0, ly: 0 };
  g.userData = ud;
  if (!src) return g;

  var model = THREE.SkeletonUtils.clone(src.scene);
  var box = new THREE.Box3().setFromObject(model);
  var h = (box.max.y - box.min.y) || 1;
  var S = CHAR_H / h;
  model.scale.setScalar(S);
  model.rotation.set(0, MODEL_YAW, 0);
  model.updateMatrixWorld(true);
  box.setFromObject(model);
  /* centre the body over the group origin so the dressing sits on it */
  model.position.set(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
  model.traverse(function (o) {
    if (o.isMesh || o.isSkinnedMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
      o.frustumCulled = false;
      if (o.material) {
        o.material = o.material.clone();
        o.material.roughness = 0.92;
        o.material.metalness = 0.0;
        o.material.flatShading = true;
        if (kind === 'assassin') {
          o.material.color.setHex(0x282d36);
        } else if (kind === 'captain') {
          o.material.color.setHex(0x8d8a76);
        } else if (kind === 'guard2') {
          o.material.color.setHex(0xa8a291);
        } else {
          o.material.color.setHex(0xbfa878);
        }
        o.material.needsUpdate = true;
      }
    }
  });
  g.add(model);
  ud.model = model;

  /* ---- silhouette dressing ----
     Head pieces ride the head bone; body pieces ride the body. The player is a
     dark silhouette with a thin cool rim so he separates from the dark floor;
     the guards are pale, bulky and squared off. Local -Z is forward. */
  var dress = new THREE.Group();
  var headDress = new THREE.Group();
  function dm(hex) {
    return new THREE.MeshStandardMaterial({ color: hex, roughness: 0.96, metalness: 0.0, flatShading: true });
  }
  function pbox(parent, w, h2, d, x, y, z, m) {
    var b = new THREE.Mesh(new THREE.BoxGeometry(w * CHAR_H, h2 * CHAR_H, d * CHAR_H), m);
    b.position.set(x * CHAR_H, y * CHAR_H, z * CHAR_H);
    b.castShadow = true; b.receiveShadow = true;
    parent.add(b);
    return b;
  }
  function dbox(w, h2, d, x, y, z, m) { return pbox(dress, w, h2, d, x, y, z, m); }
  function hbox(w, h2, d, x, y, z, m) { return pbox(headDress, w, h2, d, x, y, z, m); }

  if (kind === 'assassin') {
    var cowlM = dm(0x282d36), shM = dm(0x1d2129);
    var hood = new THREE.Mesh(new THREE.SphereGeometry(CHAR_H * 0.118, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.62), cowlM);
    hood.position.set(0, CHAR_H * 0.925, 0);
    hood.castShadow = true;
    headDress.add(hood);
    var peak = new THREE.Mesh(new THREE.ConeGeometry(CHAR_H * 0.10, CHAR_H * 0.155, 6), cowlM);
    peak.position.set(0, CHAR_H * 0.978, -CHAR_H * 0.010);
    peak.rotation.x = -0.24;
    peak.castShadow = true;
    headDress.add(peak);
    /* the face opening: a dark recess with a thin, dim slit inside it */
    hbox(0.080, 0.062, 0.022, 0, 0.912, -0.086, dm(0x07080b));
    var slit = new THREE.MeshStandardMaterial({ color: 0x2f8ea6, emissive: 0x2b8ba6, emissiveIntensity: 0.28, roughness: 0.6 });
    hbox(0.046, 0.011, 0.012, 0, 0.915, -0.097, slit);
    /* rim light: a thin cool edge on the crown and the shoulder line only */
    var rimM = new THREE.MeshStandardMaterial({ color: 0x4a8ba0, emissive: 0x3d97b0, emissiveIntensity: 0.46, roughness: 0.5 });
    var crown = new THREE.Mesh(new THREE.TorusGeometry(CHAR_H * 0.094, CHAR_H * 0.0085, 4, 14), rimM);
    crown.position.set(0, CHAR_H * 0.972, -CHAR_H * 0.005);
    crown.rotation.x = Math.PI / 2;
    headDress.add(crown);
    var cape = new THREE.Mesh(new THREE.ConeGeometry(CHAR_H * 0.155, CHAR_H * 0.36, 7, 1, true), dm(0x1a1e25));
    cape.position.y = CHAR_H * 0.66;
    cape.material.side = THREE.DoubleSide;
    cape.castShadow = true;
    dress.add(cape);
    dbox(0.13, 0.09, 0.15, -0.115, 0.795, 0, shM);
    dbox(0.13, 0.09, 0.15, 0.115, 0.795, 0, shM);
    dbox(0.150, 0.010, 0.010, -0.108, 0.845, -0.030, rimM);
    dbox(0.150, 0.010, 0.010, 0.108, 0.845, -0.030, rimM);
  } else {
    var bodyHex = (kind === 'captain') ? 0x777d5c : ((kind === 'guard2') ? 0x9d9a8b : 0xa8966e);
    var vestHex = (kind === 'captain') ? 0x5d6446 : ((kind === 'guard2') ? 0x767a72 : 0x6f7a52);
    var helmHex = (kind === 'captain') ? 0x62684a : ((kind === 'guard2') ? 0x87857a : 0x8d7b55);
    dbox(0.235, 0.26, 0.17, 0, 0.695, 0, dm(vestHex));
    dbox(0.122, 0.118, 0.150, -0.106, 0.792, 0, dm(bodyHex));
    dbox(0.122, 0.118, 0.150, 0.106, 0.792, 0, dm(bodyHex));
    var helmM = dm(helmHex);
    var helm = new THREE.Mesh(new THREE.SphereGeometry(CHAR_H * 0.088, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.58), helmM);
    helm.position.y = CHAR_H * 0.948;
    helm.castShadow = true;
    headDress.add(helm);
    /* the brim rings the whole helmet, so it still reads as a helmet from the
       steep game camera; the front lip gives the facing a clear edge */
    var brim = new THREE.Mesh(
      new THREE.CylinderGeometry(CHAR_H * 0.120, CHAR_H * 0.132, CHAR_H * 0.017, 10),
      helmM
    );
    brim.position.y = CHAR_H * 0.916;
    brim.castShadow = true;
    headDress.add(brim);
    var lip = hbox(0.150, 0.013, 0.052, 0, 0.918, -0.098, helmM);
    lip.rotation.x = 0.14;
    dbox(0.13, 0.17, 0.04, 0, 0.695, -0.095, dm(0xd6cfb4));
  }
  g.add(dress);
  ud.hoodGrp = dress;
  /* head pieces ride the head bone, so the hood and helmet point where he looks */
  if (headDress.children.length) {
    g.add(headDress);
    var headBone = model.getObjectByName('Head') || model.getObjectByName('head');
    g.updateMatrixWorld(true);
    if (headBone) headBone.attach(headDress);
    ud.headDress = headDress;
  }

  /* the pack names its clips its own way; the game asks for these names */
  var CLIP = {
    idle: 'Idle_Loop', walk: 'Walk_Loop', sprint: 'Walk_Loop',
    die: 'Death01', 'attack-melee-right': 'Punch_Jab', hit: 'Hit_Chest'
  };
  var mixer = new THREE.AnimationMixer(model);
  (src.animations || []).forEach(function (clip) {
    var a = mixer.clipAction(clip);
    actions_setup(a, clip.name);
    for (var k in CLIP) { if (CLIP[k] === clip.name) ud.actions[k] = a; }
  });
  function actions_setup(a, name) {
    if (name === 'die' || name === 'attack-melee-right' || name === 'attack-kick-right' || name === 'Death01' || name === 'Punch_Jab') {
      a.setLoop(THREE.LoopOnce, 1);
      a.clampWhenFinished = true;
    }
  }
  ud.mixer = mixer;

  /* stand him on the floor: the bind pose and the idle clip sit the rig at
     different heights, so measure the lowest foot with the idle pose applied
     and drop the model until it touches the tiles */
  if (ud.actions.idle) { ud.actions.idle.play(); mixer.update(0); }
  model.updateMatrixWorld(true);
  var loY = Infinity, _v = new THREE.Vector3();
  ['foot_l', 'foot_r', 'ball_l', 'ball_r'].forEach(function (bn) {
    var bone = model.getObjectByName(bn);
    if (bone) { bone.getWorldPosition(_v); if (_v.y < loY) loY = _v.y; }
  });
  if (isFinite(loY)) model.position.y -= loY;

  /* soft contact shadow so the model sits on the floor */
  if (!W.blobTex) W.blobTex = shadowBlobTexture();
  var blob = new THREE.Mesh(
    new THREE.PlaneGeometry(0.95, 0.95),
    new THREE.MeshBasicMaterial({ map: W.blobTex, transparent: true, depthWrite: false, opacity: 0.8 })
  );
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.014;
  blob.renderOrder = 1;
  g.add(blob);
  ud.blob = blob;
  return g;
}

function playAction(ch, name, fade) {
  var ud = ch.userData;
  if (!ud.actions || !ud.actions[name]) return;
  if (ud.current === name) return;
  var prev = ud.current ? ud.actions[ud.current] : null;
  var next = ud.actions[name];
  if (prev) prev.fadeOut(fade || 0.16);
  next.reset();
  next.fadeIn(fade || 0.16);
  next.setEffectiveWeight(1);
  next.play();
  ud.current = name; ud.locoOn = false;
}

/* Walking at full weight gives a long stride and a heavy forward pitch that
   reads as a lunge from the game camera. Blending a little idle under the
   walk shortens the stride and keeps the torso upright. */
function blendLocomotion(ch, name, walkW, idleW) {
  var ud = ch.userData;
  var next = ud.actions && ud.actions[name];
  var idl = ud.actions && ud.actions.idle;
  if (!next || !idl) { playAction(ch, name, 0.18); return; }
  if (ud.current === name && ud.locoOn) return;
  var prev = ud.current ? ud.actions[ud.current] : null;
  if (prev && prev !== next && prev !== idl) prev.fadeOut(0.18);
  idl.reset(); idl.setEffectiveWeight(idleW); idl.play();
  next.reset(); next.setEffectiveWeight(walkW); next.play();
  ud.current = name; ud.locoOn = true;
}

function dimHex(hex, k) {
  var c = new THREE.Color(hex);
  c.multiplyScalar(k);
  return c.getHex();
}
var PLAYER_OVERRIDE = null;
function playerKind() {
  return PLAYER_OVERRIDE || 'assassin';
}
function guardKind(g, i) {
  if (g.type === 'commander') return 'captain';
  return (i % 2 === 0) ? 'guard' : 'guard2';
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
  var floorTint = [0x6d788a, 0x7b786d, 0x68747f, 0x7b7264][lv.index % 4];
  var floor = new THREE.Mesh(
    new THREE.PlaneGeometry(lv.w, lv.h),
    new THREE.MeshStandardMaterial({ map: tex, color: floorTint, roughness: 0.96, metalness: 0.0 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(lv.w / 2, 0, lv.h / 2);
  floor.receiveShadow = true;
  root.add(floor);


  /* tile scan */
  /* the room stands on a dark floor that runs out past the frame, so the view
     never ends in black void and the room is not floating on a plinth */
  var ground = new THREE.Mesh(
    new THREE.PlaneGeometry(260, 260),
    new THREE.MeshStandardMaterial({ color: 0x0b0f16, roughness: 1, metalness: 0 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(lv.w / 2, -0.02, lv.h / 2);
  ground.receiveShadow = true;
  root.add(ground);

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
      new THREE.MeshStandardMaterial({ color: 0x1c1409, roughness: 0.9 }),
      crates.length
    );
    cm.castShadow = true; cm.receiveShadow = true;
    var lids = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.86, 0.06, 0.86),
      new THREE.MeshStandardMaterial({ color: 0x241a10, roughness: 0.86 }),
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

  /* ---------------- room dressing ----------------
     a room has to read as a place: a rug, a stone border where the floor
     changes, and furniture of one kind pushed up against the walls.
     Nothing is placed on a tile a guard, the player or the exit uses. */
  var kindNames = ['storeroom', 'guardroom', 'kitchen', 'study'];
  var kindSeed = 0;
  for (var kn = 0; kn < lv.name.length; kn++) kindSeed = (kindSeed * 31 + lv.name.charCodeAt(kn)) % 9973;
  var roomKind = kindSeed % 4;
  var KIND_RUG = [0x7a2e36, 0x2f4a68, 0x6a4a28, 0x4a3560];
  if (!W.rugTex) W.rugTex = rugTexture();

  var used = {};
  function useTile(x, y) { used[x + ',' + y] = 1; }
  for (var gi2 = 0; gi2 < lv.guards.length; gi2++) {
    var gp = lv.guards[gi2];
    if (gp.pts) {
      for (var pi3 = 0; pi3 < gp.pts.length; pi3++) {
        useTile(Math.floor(gp.pts[pi3].x), Math.floor(gp.pts[pi3].y));
        if (pi3 > 0) {
          var ax = Math.floor(gp.pts[pi3 - 1].x), ay = Math.floor(gp.pts[pi3 - 1].y);
          var bx = Math.floor(gp.pts[pi3].x), by = Math.floor(gp.pts[pi3].y);
          var steps = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
          for (var st = 0; st <= steps; st++) {
            useTile(Math.round(ax + (bx - ax) * st / Math.max(1, steps)), Math.round(ay + (by - ay) * st / Math.max(1, steps)));
          }
        }
      }
    } else {
      useTile(Math.floor(gp.x), Math.floor(gp.y));
    }
  }
  useTile(Math.floor(lv.start.x), Math.floor(lv.start.y));
  useTile(lv.exit.tx, lv.exit.ty);
  for (var ch2 = 0; ch2 < lv.chips.length; ch2++) useTile(Math.floor(lv.chips[ch2].x), Math.floor(lv.chips[ch2].y));

  var openFree = [];
  for (var fy = 0; fy < lv.h; fy++) {
    for (var fx = 0; fx < lv.w; fx++) {
      if (lv.tiles[fy][fx] !== 0) continue;
      openFree.push([fx, fy]);
    }
  }
  function touchesWall(c) {
    return isWall(c[0] - 1, c[1]) || isWall(c[0] + 1, c[1]) || isWall(c[0], c[1] - 1) || isWall(c[0], c[1] + 1);
  }
  function wallSide(c) {
    if (isWall(c[0], c[1] - 1)) return 0;
    if (isWall(c[0], c[1] + 1)) return 1;
    if (isWall(c[0] - 1, c[1])) return 2;
    return 3;
  }

  /* stone border one tile in from the wall: the floor changes where the room does */
  var border = openFree.filter(touchesWall);
  if (border.length) {
    var borderMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.99, 0.02, 0.99),
      new THREE.MeshStandardMaterial({ color: 0x2c333e, roughness: 0.95 }),
      border.length
    );
    borderMesh.receiveShadow = true;
    for (var bd = 0; bd < border.length; bd++) {
      dummy.position.set(border[bd][0] + 0.5, 0.004, border[bd][1] + 0.5);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      borderMesh.setMatrixAt(bd, dummy.matrix);
    }
    root.add(borderMesh);
  }

  /* rug in the open middle */
  var rugSpot = null, rugBest = -1;
  for (var of = 0; of < openFree.length; of++) {
    var oc = openFree[of];
    if (used[oc[0] + ',' + oc[1]]) continue;
    if (oc[0] < 2 || oc[1] < 2 || oc[0] > lv.w - 3 || oc[1] > lv.h - 3) continue;
    var roomy = 0;
    for (var oy = -1; oy <= 1; oy++) for (var ox = -1; ox <= 1; ox++) {
      if (!isWall(oc[0] + ox, oc[1] + oy)) roomy++;
    }
    if (roomy === 9 && rugBest < 0) { rugBest = 0; rugSpot = oc; }
  }
  if (rugSpot) {
    var rx = rugSpot[0] + 0.5, rz = rugSpot[1] + 0.5;
    var wide = 2.6, deep = 2.0;
    var rugOuter = new THREE.Mesh(
      new THREE.PlaneGeometry(wide, deep),
      new THREE.MeshStandardMaterial({ color: KIND_RUG[roomKind], roughness: 1, map: W.rugTex })
    );
    rugOuter.rotation.x = -Math.PI / 2;
    rugOuter.position.set(rx, 0.007, rz);
    rugOuter.receiveShadow = true;
    var rugInner = new THREE.Mesh(
      new THREE.PlaneGeometry(wide - 0.36, deep - 0.36),
      new THREE.MeshStandardMaterial({ color: KIND_RUG[roomKind], roughness: 1, map: W.rugTex })
    );
    rugInner.rotation.x = -Math.PI / 2;
    rugInner.position.set(rx, 0.010, rz);
    rugInner.receiveShadow = true;
    root.add(rugOuter, rugInner);
  }

  /* furniture, one kind per room, pushed against the walls */
  var matDarkWood = new THREE.MeshStandardMaterial({ color: 0x2a1c10, roughness: 0.9 });
  var matMidWood = new THREE.MeshStandardMaterial({ color: 0x30200f, roughness: 0.88 });
  var matIron = new THREE.MeshStandardMaterial({ color: 0x4a443c, roughness: 0.5, metalness: 0.55 });

  function makeTable(w, h, d) {
    var g2 = new THREE.Group();
    var top = new THREE.Mesh(new THREE.BoxGeometry(w, 0.09, d), matMidWood);
    top.position.y = h; top.castShadow = true; top.receiveShadow = true;
    g2.add(top);
    for (var lx = -1; lx <= 1; lx += 2) {
      for (var lz = -1; lz <= 1; lz += 2) {
        var leg = new THREE.Mesh(new THREE.BoxGeometry(0.07, h, 0.07), matDarkWood);
        leg.position.set(lx * (w / 2 - 0.09), h / 2, lz * (d / 2 - 0.09));
        leg.castShadow = true;
        g2.add(leg);
      }
    }
    return g2;
  }
  function makeShelf(w, h, d, withBooks) {
    var g2 = new THREE.Group();
    var back = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.05), matDarkWood);
    back.position.set(0, h / 2, -d / 2 + 0.03);
    back.castShadow = true;
    g2.add(back);
    var bookCols = [0x5d2b2b, 0x2f4152, 0x4a4a2c, 0x3c2a44];
    for (var s2 = 0; s2 < 3; s2++) {
      var shelfY = 0.16 + s2 * (h - 0.3) / 2;
      var slat = new THREE.Mesh(new THREE.BoxGeometry(w, 0.045, d), matMidWood);
      slat.position.set(0, shelfY, 0);
      slat.castShadow = true; slat.receiveShadow = true;
      g2.add(slat);
      if (!withBooks) continue;
      for (var b3 = 0; b3 < 4; b3++) {
        var bh = 0.11 + rnd() * 0.09;
        var bk = new THREE.Mesh(
          new THREE.BoxGeometry(0.055 + rnd() * 0.045, bh, 0.15 + rnd() * 0.07),
          new THREE.MeshStandardMaterial({ color: bookCols[b3 % 4], roughness: 0.85 })
        );
        bk.position.set(-w / 2 + 0.15 + b3 * (w - 0.3) / 3, shelfY + 0.03 + bh / 2, 0);
        bk.castShadow = true;
        g2.add(bk);
      }
    }
    return g2;
  }
  function makeBench(w) {
    var g2 = new THREE.Group();
    var seat = new THREE.Mesh(new THREE.BoxGeometry(w, 0.08, 0.4), matMidWood);
    seat.position.y = 0.42; seat.castShadow = true; seat.receiveShadow = true;
    g2.add(seat);
    for (var lx2 = -1; lx2 <= 1; lx2 += 2) {
      var leg2 = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.42, 0.32), matDarkWood);
      leg2.position.set(lx2 * (w / 2 - 0.1), 0.21, 0);
      leg2.castShadow = true;
      g2.add(leg2);
    }
    return g2;
  }
  function makeStack() {
    var g2 = new THREE.Group();
    var n = 2 + Math.floor(rnd() * 2);
    for (var i3 = 0; i3 < n; i3++) {
      var sz = 0.46 - i3 * 0.05;
      var bx2 = new THREE.Mesh(
        new THREE.BoxGeometry(sz, sz * 0.78, sz),
        new THREE.MeshStandardMaterial({ color: i3 % 2 ? 0x33240f : 0x2a1d10, roughness: 0.92 })
      );
      bx2.position.set((rnd() - 0.5) * 0.07, sz * 0.39 + i3 * sz * 0.78, (rnd() - 0.5) * 0.07);
      bx2.rotation.y = (rnd() - 0.5) * 0.5;
      bx2.castShadow = true; bx2.receiveShadow = true;
      g2.add(bx2);
    }
    return g2;
  }
  function makeCounter(w) {
    var g2 = new THREE.Group();
    var body = new THREE.Mesh(new THREE.BoxGeometry(w, 0.76, 0.56), matDarkWood);
    body.position.y = 0.38; body.castShadow = true; body.receiveShadow = true;
    var top2 = new THREE.Mesh(new THREE.BoxGeometry(w + 0.05, 0.07, 0.62), matMidWood);
    top2.position.y = 0.79; top2.castShadow = true;
    g2.add(body, top2);
    for (var p3 = 0; p3 < 2; p3++) {
      var pot2 = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.07, 0.13, 8), matIron);
      pot2.position.set(-w / 3 + p3 * (w * 0.62), 0.89, 0);
      pot2.castShadow = true;
      g2.add(pot2);
    }
    return g2;
  }
  function makeRack() {
    var g2 = new THREE.Group();
    var beam = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.06, 0.08), matDarkWood);
    beam.position.y = 0.94; beam.castShadow = true;
    g2.add(beam);
    for (var p4 = -1; p4 <= 1; p4 += 2) {
      var post = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.98, 0.07), matDarkWood);
      post.position.set(p4 * 0.42, 0.49, 0);
      post.castShadow = true;
      g2.add(post);
    }
    for (var sp2 = 0; sp2 < 3; sp2++) {
      var spear = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.92, 5), matMidWood);
      spear.position.set(-0.26 + sp2 * 0.26, 0.52, 0.02);
      spear.rotation.z = 0.05 * (sp2 - 1);
      g2.add(spear);
      var tip = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.1, 5), matIron);
      tip.position.set(-0.26 + sp2 * 0.26 + 0.02 * (sp2 - 1), 1.02, 0.02);
      g2.add(tip);
    }
    return g2;
  }
  function makeStrongbox() {
    var g2 = new THREE.Group();
    var box = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.42, 0.42), matDarkWood);
    box.position.y = 0.21; box.castShadow = true; box.receiveShadow = true;
    g2.add(box);
    for (var b4 = 0; b4 < 2; b4++) {
      var strap = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.06, 0.05), matIron);
      strap.position.set(0, 0.21, b4 ? 0.16 : -0.16);
      g2.add(strap);
    }
    return g2;
  }

  var furnitureSpots = openFree.filter(function (c) {
    if (!touchesWall(c)) return false;
    if (used[c[0] + ',' + c[1]]) return false;
    var clear = 0;
    for (var oy2 = -1; oy2 <= 1; oy2++) for (var ox2 = -1; ox2 <= 1; ox2++) {
      if (!used[(c[0] + ox2) + ',' + (c[1] + oy2)]) clear++;
    }
    if (clear < 9) return false;
    return rnd() < 0.55;
  }).slice(0, 4);

  for (var fsi = 0; fsi < furnitureSpots.length; fsi++) {
    var fc = furnitureSpots[fsi], sd = wallSide(fc);
    var piece = null;
    if (roomKind === 0) piece = rnd() < 0.55 ? makeStack() : makeShelf(0.86, 0.92, 0.3, false);
    else if (roomKind === 1) piece = rnd() < 0.4 ? makeBench(0.9) : (rnd() < 0.5 ? makeRack() : makeTable(0.7, 0.44, 0.55));
    else if (roomKind === 2) piece = rnd() < 0.5 ? makeCounter(0.92) : makeTable(0.66, 0.42, 0.52);
    else piece = rnd() < 0.55 ? makeShelf(0.86, 0.98, 0.3, true) : (rnd() < 0.5 ? makeTable(0.72, 0.45, 0.52) : makeStrongbox());
    var px3 = fc[0] + 0.5, pz3 = fc[1] + 0.5;
    if (sd === 0) { pz3 -= 0.34; piece.rotation.y = 0; }
    else if (sd === 1) { pz3 += 0.34; piece.rotation.y = Math.PI; }
    else if (sd === 2) { px3 -= 0.34; piece.rotation.y = Math.PI / 2; }
    else { px3 += 0.34; piece.rotation.y = -Math.PI / 2; }
    piece.position.set(px3, 0, pz3);
    root.add(piece);
  }

  /* scattered floor debris so the stone is not uniform */
  var debrisSpots = openFree.filter(function (c) { return !used[c[0] + ',' + c[1]] && rnd() < 0.22; }).slice(0, 14);
  if (debrisSpots.length) {
    var dm = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.12, 0.03, 0.06),
      new THREE.MeshStandardMaterial({ color: 0x3a2d1e, roughness: 0.95 }),
      debrisSpots.length
    );
    dm.receiveShadow = true;
    for (var di = 0; di < debrisSpots.length; di++) {
      dummy.position.set(debrisSpots[di][0] + 0.2 + rnd() * 0.6, 0.013, debrisSpots[di][1] + 0.2 + rnd() * 0.6);
      dummy.rotation.set(0, rnd() * 3.14, 0);
      dummy.scale.set(0.7 + rnd() * 0.9, 1, 0.7 + rnd() * 0.6);
      dummy.updateMatrix();
      dm.setMatrixAt(di, dummy.matrix);
    }
    dummy.scale.set(1, 1, 1);
    root.add(dm);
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
  for (var si2 = 0; si2 < interior.length && torchSpots.length < 3; si2++) {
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
    var pl = new THREE.PointLight(0xffa552, 1.5, 7.0, 2);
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
        map: W.glowTex, transparent: true, opacity: 0.3, depthWrite: false,
        blending: THREE.AdditiveBlending, toneMapped: false
      })
    );
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(px, 0.016, pz);
    root.add(pool);
    W.lampPools.push(pool);
  }

  /* wall sconces: the light has a source you can see, mounted on the wall */
  var sconceSpots = [];
  for (var ssi = 0; ssi < openNearWall.length && sconceSpots.length < 2; ssi++) {
    var cand2 = openNearWall[ssi];
    if (used[cand2[0] + ',' + cand2[1]]) continue;
    var farEnough = true;
    for (var ssj = 0; ssj < sconceSpots.length; ssj++) {
      if (Math.abs(sconceSpots[ssj][0] - cand2[0]) + Math.abs(sconceSpots[ssj][1] - cand2[1]) < 4) farEnough = false;
    }
    if (farEnough) sconceSpots.push(cand2);
  }
  for (var ss = 0; ss < sconceSpots.length; ss++) {
    var scc = sconceSpots[ss], ssd = wallSide(scc);
    var sxx = scc[0] + 0.5, szz = scc[1] + 0.5;
    if (ssd === 0) szz -= 0.46; else if (ssd === 1) szz += 0.46; else if (ssd === 2) sxx -= 0.46; else sxx += 0.46;
    var bracket = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.17), matIron);
    bracket.position.set(sxx, 0.9, szz);
    if (ssd === 2 || ssd === 3) bracket.rotation.y = Math.PI / 2;
    root.add(bracket);
    var cup3 = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.055, 0.12, 7), matIron);
    cup3.position.set(sxx, 1.0, szz);
    root.add(cup3);
    var fl3 = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.28, 7), new THREE.MeshBasicMaterial({ color: 0xffb457, toneMapped: false }));
    fl3.position.set(sxx, 1.16, szz);
    root.add(fl3);
    var fc3 = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.16, 6), new THREE.MeshBasicMaterial({ color: 0xfff2cc, toneMapped: false }));
    fc3.position.set(sxx, 1.14, szz);
    root.add(fc3);
    W.flames.push({ mesh: fl3, core: fc3, base: 1.16, seed: 9 + ss });
    var pl3 = new THREE.PointLight(0xffa552, 1.15, 6.4, 2);
    pl3.position.set(sxx, 1.16, szz);
    root.add(pl3);
    var halo3 = new THREE.Sprite(new THREE.SpriteMaterial({
      map: W.glowTex, color: 0xffb968, transparent: true, opacity: 0.62,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false
    }));
    halo3.scale.set(0.95, 0.95, 1);
    halo3.position.set(sxx, 1.18, szz);
    root.add(halo3);
    var pool3 = new THREE.Mesh(
      new THREE.PlaneGeometry(3.6, 3.6),
      new THREE.MeshBasicMaterial({
        map: W.glowTex, transparent: true, opacity: 0.2, depthWrite: false,
        blending: THREE.AdditiveBlending, toneMapped: false
      })
    );
    pool3.rotation.x = -Math.PI / 2;
    pool3.position.set(sxx, 0.016, szz);
    root.add(pool3);
    W.lampPools.push(pool3);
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
  W.player = makeCharacter(playerKind());
  root.add(W.player);
  for (var gi = 0; gi < lv.guards.length; gi++) {
    var gc = makeCharacter(guardKind(lv.guards[gi], gi));
    root.add(gc);
    W.guards.push(gc);
  }

  /* vision cones on the floor. The cone has to read as light falling on the
     tiles, not as coloured geometry: a pale cool fill that fades to nothing at
     the far edge, and a soft glow band hugging the boundary instead of a hard
     outline. Reach and angle are untouched. */
  for (var vi = 0; vi < lv.guards.length; vi++) {
    var seg = 26;
    var geo = new THREE.BufferGeometry();
    var pos = new Float32Array((seg + 2) * 3);
    var col = new Float32Array((seg + 2) * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    /* brightest at the guard's feet, black at the far edge so the fill dies out */
    col[0] = 1; col[1] = 1; col[2] = 1;
    for (var cs = 1; cs < seg + 2; cs++) { col[cs * 3] = 0; col[cs * 3 + 1] = 0; col[cs * 3 + 2] = 0; }
    var idx = [];
    for (var s = 1; s <= seg; s++) idx.push(0, s, s + 1);
    geo.setIndex(idx);
    var mat = new THREE.MeshBasicMaterial({
      color: 0xd8eeff, vertexColors: true, transparent: true, opacity: 0.38,
      depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
      blending: THREE.AdditiveBlending
    });
    var mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = 0.026;
    mesh.frustumCulled = false;
    root.add(mesh);

    /* the soft edge: a narrow ribbon along the far boundary, bright on the
       boundary line and fading inward, so there is a glow rather than an outline */
    var egeo = new THREE.BufferGeometry();
    var epos = new Float32Array((seg + 1) * 2 * 3);
    var ecol = new Float32Array((seg + 1) * 2 * 3);
    for (var es = 0; es <= seg; es++) {
      ecol[es * 6] = 1; ecol[es * 6 + 1] = 1; ecol[es * 6 + 2] = 1;
      ecol[es * 6 + 3] = 0; ecol[es * 6 + 4] = 0; ecol[es * 6 + 5] = 0;
    }
    egeo.setAttribute('position', new THREE.BufferAttribute(epos, 3));
    egeo.setAttribute('color', new THREE.BufferAttribute(ecol, 3));
    var eidx = [];
    for (var q = 0; q < seg; q++) {
      var a0 = q * 2, b0 = q * 2 + 1, a1 = (q + 1) * 2, b1 = (q + 1) * 2 + 1;
      eidx.push(a0, b0, a1, b0, b1, a1);
    }
    egeo.setIndex(eidx);
    var emat = new THREE.MeshBasicMaterial({
      color: 0xf4fcff, vertexColors: true, transparent: true, opacity: 0.92,
      depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
      blending: THREE.AdditiveBlending
    });
    var edge = new THREE.Mesh(egeo, emat);
    edge.position.y = 0.030;
    edge.frustumCulled = false;
    root.add(edge);

    W.cones.push({ fill: mesh, edge: edge });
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

function syncCharacter(ch, x, y, ang, opts) {
  opts = opts || {};
  var ud = ch.userData;
  ch.position.set(x * U, 0, y * U);
  ch.rotation.y = faceAngle(ang);
  var moved = (Math.abs(x - ud.lx) + Math.abs(y - ud.ly)) > 0.04;
  ud.lx = x; ud.ly = y;

  if (opts.down) {
    playAction(ch, 'die', 0.1);
  } else if (opts.strike && opts.strike !== ud.lastStrike) {
    ud.lastStrike = opts.strike;
    var a = ud.actions['attack-melee-right'];
    if (a) {
      var prev = ud.current ? ud.actions[ud.current] : null;
      if (prev && prev !== a) prev.fadeOut(0.08);
      a.reset();
      a.setEffectiveWeight(1);
      a.fadeIn(0.08);
      a.play();
      ud.current = 'attack-melee-right';
    }
  } else if (opts.strike) {
    /* mid-strike, let the clip run */
  } else if (moved) {
    if (opts.run) blendLocomotion(ch, 'sprint', 0.80, 0.20);
    else blendLocomotion(ch, 'walk', 0.65, 0.35);
  } else {
    playAction(ch, 'idle', 0.22);
  }
  if (ud.mixer) ud.mixer.update(1 / 60);
  if (ud.blob) {
    var sc = opts.down ? 1.25 : 1;
    ud.blob.scale.set(sc, sc, 1);
  }
}

function syncWorld(dt) {
  var lv = game.level;
  if (!lv || !W.root) return;

  /* player */
  var p = game.player;
  if (p && W.player) {
    syncCharacter(W.player, p.x, p.y, p.ang, { strike: p.strike || null, run: false });
    W.player.visible = !(p.invuln > 0 && Math.floor(p.invuln * 14) % 2 === 0);
  }

  /* guards */
  for (var i = 0; i < lv.guards.length; i++) {
    var g = lv.guards[i], ch = W.guards[i];
    if (!ch) continue;
    syncCharacter(ch, g.x, g.y, g.ang, { down: !!g.down, run: g.state === 'chase' });
  }

  /* cones */
  for (var c = 0; c < lv.guards.length; c++) {
    var gd = lv.guards[c], pair = W.cones[c];
    if (!pair) continue;
    if (gd.down) { pair.fill.visible = false; pair.edge.visible = false; continue; }
    pair.fill.visible = true; pair.edge.visible = true;
    var pos = pair.fill.geometry.attributes.position;
    var epos = pair.edge.geometry.attributes.position;
    var seg = 26, half = gd.fov / 2;
    pos.setXYZ(0, gd.x * U, 0, gd.y * U);
    /* a vision cone has to stop at the wall, not run through it: step in
       small increments, stop a little short of the first solid tile, and
       clamp the far end inside the room so nothing spills outside */
    var inset = TILE * 0.18;
    for (var r = 0; r <= seg; r++) {
      var a = gd.ang - half + (gd.fov * r / seg);
      var reach = gd.range, step = TILE * 0.2, d = 0, hit = false;
      while (d < reach) {
        var nx = d + step;
        var px = gd.x + Math.cos(a) * nx, py = gd.y + Math.sin(a) * nx;
        if (solidTile(Math.floor(px / TILE), Math.floor(py / TILE))) { hit = true; break; }
        d = nx;
      }
      if (!hit && d > reach) d = reach;
      if (d > 0) d = Math.max(0, d - inset);
      var ex = gd.x + Math.cos(a) * d, ey = gd.y + Math.sin(a) * d;
      ex = Math.min(Math.max(ex, TILE * 0.1), (lv.w - 0.1) * TILE);
      ey = Math.min(Math.max(ey, TILE * 0.1), (lv.h - 0.1) * TILE);
      pos.setXYZ(r + 1, ex * U, 0, ey * U);
      var band = Math.min(TILE * 0.05, d * 0.26);
      var bx = gd.x + Math.cos(a) * Math.max(0, d - band);
      var by = gd.y + Math.sin(a) * Math.max(0, d - band);
      epos.setXYZ(r * 2, ex * U, 0, ey * U);
      epos.setXYZ(r * 2 + 1, bx * U, 0, by * U);
    }
    pos.needsUpdate = true;
    epos.needsUpdate = true;
    var hot = gd.state === 'chase';
    pair.fill.material.color.setHex(hot ? 0xffc2b0 : (gd.alert > 0.02 ? 0xffe2c8 : 0xd8eeff));
    pair.fill.material.opacity = hot ? 0.55 : (0.38 + gd.alert * 0.08);
    pair.edge.material.color.setHex(hot ? 0xffe2d8 : 0xf4fcff);
    pair.edge.material.opacity = hot ? 1.0 : 0.92;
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

  var modelsReady = false, pokiReady = false, started = false;
  function maybeStart() {
    if (started || !modelsReady || !pokiReady) return;
    started = true;
    game.state = 'menu';
    show('scrMenu');
    Poki.loadingFinished();
  }
  loadModels(function () { modelsReady = true; maybeStart(); });
  Poki.init(function () {
    if (loadBar) loadBar.style.width = '100%';
    pokiReady = true;
    setTimeout(maybeStart, 200);
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}

