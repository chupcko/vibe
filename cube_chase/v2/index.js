import * as THREE from 'three';

const $ = (id) => document.getElementById(id);
const hudScore = $('hud-score');
const hudCubes = $('hud-cubes');
const hudSpeed = $('hud-speed');
const hudAlt = $('hud-alt');
const hudDamage = $('hud-damage');
const hudFuel = $('hud-fuel');
const toastsEl = $('toasts');
const flashEl = $('flash');
const startCard = $('start-card');
const shopCard = $('shop-card');
const shopItems = $('shop-items');
const endCard = $('end-card');
const endTitle = $('end-title');
const endText = $('end-text');

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const state = {
  started: false,
  over: false,
  won: false,
  shopOpen: false,
  score: 0,
  cubes: 0,
  damage: 0,
  fuel: 50,
  levels: { jump: 0, speed: 0, steer: 0 },
  rocketsUnlocked: false,
  wallCooldown: 0,
  wallApproachTouch: false,
  cheatIndex: 0,
};

const PRICES = { jump: [6, 12, 20], speed: [8, 15, 25], steer: [5, 10, 18] };
const REPAIR_COST = 10;
const FUEL_COST = 8;
const FUEL_AMOUNT = 100;

const car = {
  x: 0, z: 40, worldY: 0, vy: 0,
  yaw: Math.PI, speed: 0,
  airVel: new THREE.Vector3(),
  grounded: true, jumpsUsed: 0, hasFlown: false,
  steerVis: 0, wheelSpin: 0,
};

function jumpMult() { return 1 + 0.25 * state.levels.jump; }
function speedMult() { return 1 + 0.15 * state.levels.speed; }
function steerMult() { return 1 + 0.20 * state.levels.steer; }
function maxSpeed() { return 22 * speedMult(); }
function maxRocketSpeed() { return 30; }

// ---------- Audio (all synthesized, no assets) ----------
let audioCtx = null;
function ensureAudio() {
  if (!audioCtx) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    } catch (e) { audioCtx = null; }
  }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
}
function tone(freq, dur, type, vol, delay) {
  if (!audioCtx) return;
  try {
    const t0 = audioCtx.currentTime + (delay || 0);
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    gain.gain.setValueAtTime(vol || 0.15, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  } catch (e) { /* ignore */ }
}
function playPickup(points) { tone(420 + points * 90, 0.12, 'square', 0.10); tone(630 + points * 90, 0.10, 'sine', 0.08, 0.05); }
function playCrash() {
  if (!audioCtx) return;
  try {
    const t0 = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(120, t0);
    osc.frequency.exponentialRampToValueAtTime(35, t0 + 0.25);
    gain.gain.setValueAtTime(0.28, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.3);
    osc.connect(gain); gain.connect(audioCtx.destination);
    osc.start(t0); osc.stop(t0 + 0.32);
  } catch (e) { /* ignore */ }
}
function playFanfare() { tone(523, 0.14, 'triangle', 0.16); tone(659, 0.14, 'triangle', 0.16, 0.12); tone(784, 0.22, 'triangle', 0.18, 0.24); }
function playDeny() { tone(160, 0.15, 'square', 0.10); }
function playBonus() { tone(880, 0.12, 'sine', 0.14); tone(1174, 0.16, 'sine', 0.14, 0.09); }

// ---------- UI helpers ----------
function toast(msg) {
  const div = document.createElement('div');
  div.className = 'toast';
  div.textContent = msg;
  toastsEl.appendChild(div);
  while (toastsEl.children.length > 4) toastsEl.removeChild(toastsEl.firstChild);
  setTimeout(() => { if (div.parentNode) div.parentNode.removeChild(div); }, 2600);
}
function flash() {
  if (reducedMotion) return;
  flashEl.classList.add('on');
  setTimeout(() => flashEl.classList.remove('on'), 140);
}
function updateHUD() {
  hudScore.textContent = String(state.score);
  hudCubes.textContent = String(state.cubes);
  const v = car.grounded ? car.speed : car.airVel.length();
  hudSpeed.textContent = String(Math.round(Math.abs(v) * 3.6));
  hudAlt.textContent = String(Math.max(0, car.worldY).toFixed(1));
  hudDamage.textContent = String(Math.floor(state.damage));
  hudFuel.textContent = String(Math.floor(state.fuel));
}

// ---------- Three.js scene ----------
const container = $('game-container');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b1020);
scene.fog = new THREE.Fog(0x0b1020, 250, 1400);

const camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.1, 4000);
camera.position.set(0, 5, 55);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
container.appendChild(renderer.domElement);

const hemi = new THREE.HemisphereLight(0xbdd0ff, 0x20242e, 0.55);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(180, 320, 120);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -260;
sun.shadow.camera.right = 260;
sun.shadow.camera.top = 260;
sun.shadow.camera.bottom = -260;
sun.shadow.camera.near = 10;
sun.shadow.camera.far = 900;
sun.shadow.bias = -0.0004;
scene.add(sun);
scene.add(new THREE.AmbientLight(0xffffff, 0.15));

// ---------- World ----------
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(900, 900),
  new THREE.MeshStandardMaterial({ color: 0x2a2f3a, roughness: 1, metalness: 0 })
);
ground.rotation.x = -Math.PI / 2;
ground.position.y = 0;
ground.receiveShadow = true;
scene.add(ground);

const grid = new THREE.GridHelper(900, 90, 0x3a4a7a, 0x232a44);
grid.position.y = 0.02;
scene.add(grid);

const arenaBox = new THREE.Mesh(
  new THREE.BoxGeometry(900, 900, 900),
  new THREE.MeshBasicMaterial({ color: 0x4a7dd8, transparent: true, opacity: 0.045, side: THREE.BackSide, depthWrite: false })
);
arenaBox.position.set(0, 0, 0);
scene.add(arenaBox);
const arenaEdges = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(900, 900, 900)),
  new THREE.LineBasicMaterial({ color: 0x5a8de8, transparent: true, opacity: 0.5 })
);
arenaEdges.position.set(0, 0, 0);
scene.add(arenaEdges);

function solidBox(w, h, d, color, x, y, z, emissive) {
  const m = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, d),
    new THREE.MeshStandardMaterial({ color: color, roughness: 0.85, metalness: 0.05, emissive: emissive || 0x000000 })
  );
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  scene.add(m);
  return m;
}

// Gray inner box: 300x300 m, 100 m high, walls at +-150
const WALL_H = 100;
const WALL_T = 2;
solidBox(302, WALL_H, WALL_T, 0x8a8f99, 0, WALL_H / 2, -150);
solidBox(302, WALL_H, WALL_T, 0x8a8f99, 0, WALL_H / 2, 150);
solidBox(WALL_T, WALL_H, 302, 0x8a8f99, -150, WALL_H / 2, 0);
solidBox(WALL_T, WALL_H, 302, 0x8a8f99, 150, WALL_H / 2, 0);
for (const sx of [-1, 1]) {
  for (const sz of [-1, 1]) {
    solidBox(7, WALL_H, 7, 0x6f747e, sx * 150, WALL_H / 2, sz * 150);
  }
}

// Red-gray outer walls on arena boundary (+-450), tall and visible
const OUTER_H = 140;
solidBox(904, OUTER_H, 3, 0xb03a3a, 0, OUTER_H / 2, -450);
solidBox(904, OUTER_H, 3, 0xb03a3a, 0, OUTER_H / 2, 450);
solidBox(3, OUTER_H, 904, 0xb03a3a, -450, OUTER_H / 2, 0);
solidBox(3, OUTER_H, 904, 0xb03a3a, 450, OUTER_H / 2, 0);

// Striped wall: 30 m wide, 1.8 m high at z = -10
function stripeTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 32;
  const g = c.getContext('2d');
  for (let i = 0; i < 8; i++) {
    g.fillStyle = i % 2 === 0 ? '#d82626' : '#f2f2f2';
    g.fillRect(i * 16, 0, 16, 32);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.repeat.set(4, 1);
  return t;
}
const stripedWall = new THREE.Mesh(
  new THREE.BoxGeometry(30, 1.8, 0.6),
  new THREE.MeshStandardMaterial({ map: stripeTexture(), roughness: 0.7 })
);
stripedWall.position.set(0, 0.9, -10);
stripedWall.castShadow = true;
stripedWall.receiveShadow = true;
scene.add(stripedWall);

// Wedge ramp: 15 m wide from z=-3 up to z=-7, 1.2 m high
const rampLen = Math.sqrt(16 + 1.44);
const ramp = new THREE.Mesh(
  new THREE.BoxGeometry(15, 0.3, rampLen),
  new THREE.MeshStandardMaterial({ color: 0xe0a92e, roughness: 0.8 })
);
ramp.position.set(0, 0.55, -5);
ramp.rotation.x = Math.atan2(1.2, 4);
ramp.castShadow = true;
ramp.receiveShadow = true;
scene.add(ramp);

function rampHeightAt(x, z) {
  if (Math.abs(x) <= 7.5 && z <= -3 && z >= -7) {
    return ((-3 - z) / 4) * 1.2;
  }
  return 0;
}

// White glowing finish cube, 4 m, at (250, 0) on the ground
const finishPos = new THREE.Vector3(250, 2, 0);
const finishCube = new THREE.Mesh(
  new THREE.BoxGeometry(4, 4, 4),
  new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.85, roughness: 0.3 })
);
finishCube.position.copy(finishPos);
finishCube.castShadow = true;
scene.add(finishCube);
const finishLight = new THREE.PointLight(0xffffff, 60, 60);
finishLight.position.set(250, 6, 0);
scene.add(finishLight);

// ---------- Car (boxy red, yaw-first, steer pivots) ----------
const carGroup = new THREE.Group();
carGroup.rotation.order = 'YXZ';
scene.add(carGroup);
const carBody = new THREE.Group();
carGroup.add(carBody);

const bodyMesh = new THREE.Mesh(
  new THREE.BoxGeometry(2.2, 0.6, 4.2),
  new THREE.MeshStandardMaterial({ color: 0xd82626, roughness: 0.5, metalness: 0.25 })
);
bodyMesh.position.y = 0.75;
bodyMesh.castShadow = true;
carBody.add(bodyMesh);

const cabin = new THREE.Mesh(
  new THREE.BoxGeometry(1.7, 0.55, 1.9),
  new THREE.MeshStandardMaterial({ color: 0x1c2440, roughness: 0.25, metalness: 0.4 })
);
cabin.position.set(0, 1.3, 0.25);
cabin.castShadow = true;
carBody.add(cabin);

function lightBox(color, x, z) {
  const m = new THREE.Mesh(
    new THREE.BoxGeometry(0.35, 0.22, 0.12),
    new THREE.MeshStandardMaterial({ color: color, emissive: color, emissiveIntensity: 1.4 })
  );
  m.position.set(x, 0.8, z);
  carBody.add(m);
}
lightBox(0xfff2b0, -0.7, 2.12);
lightBox(0xfff2b0, 0.7, 2.12);
lightBox(0xff2222, -0.7, -2.12);
lightBox(0xff2222, 0.7, -2.12);

const wheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.35, 18);
wheelGeo.rotateZ(Math.PI / 2);
const wheelMat = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.9 });
function makeWheel(x, z, steered) {
  const pivot = new THREE.Group();
  pivot.position.set(x, 0.42, z);
  const wheel = new THREE.Mesh(wheelGeo, wheelMat);
  wheel.castShadow = true;
  pivot.add(wheel);
  carGroup.add(pivot);
  return { pivot: pivot, wheel: wheel, steered: steered };
}
const wheels = [
  makeWheel(-1.05, 1.45, true),
  makeWheel(1.05, 1.45, true),
  makeWheel(-1.05, -1.45, false),
  makeWheel(1.05, -1.45, false),
];

// Drone thrusters: appear once rockets unlock, flames only while flying
const thrusterGroup = new THREE.Group();
thrusterGroup.visible = false;
carGroup.add(thrusterGroup);
const flames = [];
for (const sx of [-1, 1]) {
  for (const sz of [-1, 1]) {
    const arm = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.12, 0.9, 8),
      new THREE.MeshStandardMaterial({ color: 0x333944, roughness: 0.5, metalness: 0.6 })
    );
    arm.position.set(sx * 1.35, 1.0, sz * 1.9);
    thrusterGroup.add(arm);
    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.22, 1.4, 10),
      new THREE.MeshBasicMaterial({ color: 0x44aaff, transparent: true, opacity: 0.85 })
    );
    flame.position.set(sx * 1.35, 0.1, sz * 1.9);
    flame.rotation.x = Math.PI;
    flame.visible = false;
    thrusterGroup.add(flame);
    flames.push(flame);
  }
}

// ---------- Cubes ----------
const cubes = [];
const CUBE_TYPES = {
  orange: { color: 0xff8800, y: 0.8, pts: 1, count: 24 },
  blue: { color: 0x3399ff, y: 4.5, pts: 2, count: 12 },
  green: { color: 0x33dd66, y: 9.0, pts: 5, count: 8 },
};
function freeSpot() {
  for (let tries = 0; tries < 60; tries++) {
    const x = -140 + Math.random() * 280;
    const z = -140 + Math.random() * 280;
    if (Math.abs(x) < 17 && z > -13 && z < -7) continue;
    if (Math.abs(x) < 10 && z > -9 && z < -1) continue;
    const dx = x - car.x;
    const dz = z - car.z;
    if (dx * dx + dz * dz < 100) continue;
    return { x: x, z: z };
  }
  return { x: -130 + Math.random() * 260, z: 20 + Math.random() * 120 };
}
function spawnCube(kind) {
  const def = CUBE_TYPES[kind];
  const spot = freeSpot();
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(1.2, 1.2, 1.2),
    new THREE.MeshStandardMaterial({ color: def.color, emissive: def.color, emissiveIntensity: 0.55, roughness: 0.4 })
  );
  mesh.position.set(spot.x, def.y, spot.z);
  mesh.castShadow = true;
  scene.add(mesh);
  cubes.push({ mesh: mesh, kind: kind, pts: def.pts, baseY: def.y, phase: Math.random() * Math.PI * 2 });
}
function spawnAllCubes() {
  for (const c of cubes) scene.remove(c.mesh);
  cubes.length = 0;
  for (const kind of Object.keys(CUBE_TYPES)) {
    for (let i = 0; i < CUBE_TYPES[kind].count; i++) spawnCube(kind);
  }
}
spawnAllCubes();

// ---------- Input (keyboard + multi-touch) ----------
const keys = {};
const touchHold = { gas: false, brake: false, left: false, right: false, fly: false };
let camOrbit = 0;

function forwardVec() {
  return new THREE.Vector3(Math.sin(car.yaw), 0, Math.cos(car.yaw));
}
function rocketActive() {
  const shift = keys['ShiftLeft'] || keys['ShiftRight'] || touchHold.fly;
  return Boolean(shift && state.rocketsUnlocked && state.fuel > 0 && state.started && !state.over && !state.won && !state.shopOpen);
}

function doJump() {
  if (!state.started || state.over || state.won || state.shopOpen) return;
  ensureAudio();
  if (car.grounded) {
    car.vy = 8 * jumpMult();
    car.grounded = false;
    car.jumpsUsed = 1;
    car.airVel.copy(forwardVec().multiplyScalar(car.speed));
    tone(300, 0.12, 'square', 0.08);
  } else if (car.jumpsUsed === 1) {
    car.vy = 10 * jumpMult();
    car.jumpsUsed = 2;
    tone(380, 0.14, 'square', 0.09);
  }
}

const CHEAT_SEQ = ['F2', 'KeyC', 'KeyH', 'KeyP'];
window.addEventListener('keydown', (e) => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (e.code === 'F2') e.preventDefault();
  keys[e.code] = true;

  // Cheat: F2, C, H, P in order
  if (e.code === CHEAT_SEQ[state.cheatIndex]) {
    state.cheatIndex++;
    if (state.cheatIndex === CHEAT_SEQ.length) {
      state.cheatIndex = 0;
      state.score += 1000;
      toast('Cheat +1000 points');
      playBonus();
      updateHUD();
    }
  } else if (!e.repeat) {
    state.cheatIndex = e.code === CHEAT_SEQ[0] ? 1 : 0;
  }

  if (e.repeat) return;
  ensureAudio();
  if (e.code === 'Space') doJump();
  if (e.code === 'Enter' && state.started && !state.over && !state.won) toggleShop();
  if (e.code === 'KeyR') restart();
  if (state.shopOpen) {
    if (e.code === 'Digit1') buy('jump');
    if (e.code === 'Digit2') buy('speed');
    if (e.code === 'Digit3') buy('steer');
    if (e.code === 'Digit4') buyRepair();
    if (e.code === 'Digit5') buyFuel();
  }
  // Hint when pressing Shift without unlock or fuel
  if ((e.code === 'ShiftLeft' || e.code === 'ShiftRight') && state.started && !state.over && !state.won) {
    if (!state.rocketsUnlocked) { toast('Rockets unlock when Jump, Speed, Steering are maxed'); playDeny(); }
    else if (state.fuel <= 0) { toast('Out of fuel - buy fuel in shop (Enter, key 5)'); playDeny(); }
  }
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });
window.addEventListener('blur', () => { for (const k of Object.keys(keys)) keys[k] = false; });

function bindHold(id, name, onDown) {
  const el = $(id);
  const ids = new Set();
  const update = () => { touchHold[name] = ids.size > 0; el.classList.toggle('active', ids.size > 0); };
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    ensureAudio();
    try { el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    ids.add(e.pointerId);
    update();
    if (onDown) onDown();
  });
  const release = (e) => { ids.delete(e.pointerId); update(); };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
}
bindHold('t-gas', 'gas');
bindHold('t-brake', 'brake');
bindHold('t-left', 'left');
bindHold('t-right', 'right');
bindHold('t-fly', 'fly');
bindHold('t-jump', 'jump', doJump);

// ---------- Damage, shop, restart ----------
function applyDamage(amount, reason) {
  if (state.over || state.won || !state.started) return;
  state.damage = Math.min(100, state.damage + amount);
  flash();
  playCrash();
  updateHUD();
  if (state.damage >= 100) gameOver(reason || 'Wrecked');
}

function wallDamage(speedVal) {
  const dmg = Math.min(25, 3 + (Math.abs(speedVal) - 3) * 1.2);
  return Math.max(0, dmg);
}

function gameOver(reason) {
  state.over = true;
  endTitle.textContent = 'Game Over';
  endText.textContent = reason + '. Final score: ' + state.score;
  endCard.classList.remove('hidden');
  shopCard.classList.add('hidden');
  state.shopOpen = false;
  playCrash();
}

function winGame() {
  state.won = true;
  endTitle.textContent = 'You win!';
  endText.textContent = 'Finish cube reached. Final score: ' + state.score;
  endCard.classList.remove('hidden');
  playFanfare();
}

function checkRocketUnlock() {
  if (!state.rocketsUnlocked && state.levels.jump >= 3 && state.levels.speed >= 3 && state.levels.steer >= 3) {
    state.rocketsUnlocked = true;
    thrusterGroup.visible = true;
    toast('Rocket flight unlocked - hold Shift to fly');
    playFanfare();
  }
}

function buy(kind) {
  const lvl = state.levels[kind];
  if (lvl >= 3) { toast(kind + ' already maxed'); playDeny(); return; }
  const cost = PRICES[kind][lvl];
  if (state.score < cost) { toast('Need ' + cost + ' points for ' + kind); playDeny(); return; }
  state.score -= cost;
  state.levels[kind]++;
  toast(kind + ' level ' + state.levels[kind] + ' purchased');
  tone(500 + state.levels[kind] * 120, 0.12, 'triangle', 0.14);
  checkRocketUnlock();
  renderShop();
  updateHUD();
}
function buyRepair() {
  if (state.damage <= 0) { toast('No damage to repair'); playDeny(); return; }
  if (state.score < REPAIR_COST) { toast('Need ' + REPAIR_COST + ' points for repair'); playDeny(); return; }
  state.score -= REPAIR_COST;
  state.damage = 0;
  toast('Repaired to zero');
  tone(600, 0.12, 'triangle', 0.14);
  renderShop();
  updateHUD();
}
function buyFuel() {
  if (state.score < FUEL_COST) { toast('Need ' + FUEL_COST + ' points for fuel'); playDeny(); return; }
  state.score -= FUEL_COST;
  state.fuel += FUEL_AMOUNT;
  toast('+' + FUEL_AMOUNT + ' rocket fuel');
  tone(700, 0.12, 'triangle', 0.14);
  renderShop();
  updateHUD();
}

function renderShop() {
  const rows = [
    { key: '1', name: 'Jump +' + (state.levels.jump >= 3 ? 'MAX' : '25%'), lvl: state.levels.jump, cost: state.levels.jump >= 3 ? '-' : PRICES.jump[state.levels.jump] },
    { key: '2', name: 'Speed +' + (state.levels.speed >= 3 ? 'MAX' : '15%'), lvl: state.levels.speed, cost: state.levels.speed >= 3 ? '-' : PRICES.speed[state.levels.speed] },
    { key: '3', name: 'Steering +' + (state.levels.steer >= 3 ? 'MAX' : '20%'), lvl: state.levels.steer, cost: state.levels.steer >= 3 ? '-' : PRICES.steer[state.levels.steer] },
    { key: '4', name: 'Repair damage to zero', lvl: '-', cost: REPAIR_COST },
    { key: '5', name: 'Rocket fuel +100 (repeatable)', lvl: '-', cost: FUEL_COST },
  ];
  shopItems.innerHTML = '';
  for (const r of rows) {
    const div = document.createElement('div');
    div.className = 'shop-row';
    div.textContent = '[' + r.key + '] ' + r.name + ' | level: ' + r.lvl + ' | cost: ' + r.cost;
    shopItems.appendChild(div);
  }
}

function toggleShop() {
  state.shopOpen = !state.shopOpen;
  shopCard.classList.toggle('hidden', !state.shopOpen);
  if (state.shopOpen) { renderShop(); tone(440, 0.1, 'sine', 0.1); }
}

function restart() {
  state.score = 0;
  state.cubes = 0;
  state.damage = 0;
  state.fuel = 50;
  state.levels = { jump: 0, speed: 0, steer: 0 };
  state.rocketsUnlocked = false;
  state.over = false;
  state.won = false;
  state.shopOpen = false;
  state.wallCooldown = 0;
  state.wallApproachTouch = false;
  thrusterGroup.visible = false;
  car.x = 0; car.z = 40; car.worldY = 0; car.vy = 0;
  car.yaw = Math.PI; car.speed = 0;
  car.airVel.set(0, 0, 0);
  car.grounded = true; car.jumpsUsed = 0; car.hasFlown = false;
  camOrbit = 0;
  spawnAllCubes();
  endCard.classList.add('hidden');
  shopCard.classList.add('hidden');
  updateHUD();
  toast('Restarted');
}

// ---------- Collisions ----------
const CAR_R = 1.3;
function collideCircleBox(px, pz, box) {
  const cx = Math.max(box.minX, Math.min(px, box.maxX));
  const cz = Math.max(box.minZ, Math.min(pz, box.maxZ));
  const dx = px - cx;
  const dz = pz - cz;
  return (dx * dx + dz * dz) < CAR_R * CAR_R;
}
function innerWallBoxes() {
  return [
    { minX: -151, maxX: 151, minZ: -151, maxZ: -149, h: WALL_H },
    { minX: -151, maxX: 151, minZ: 149, maxZ: 151, h: WALL_H },
    { minX: -151, maxX: -149, minZ: -151, maxZ: 151, h: WALL_H },
    { minX: 149, maxX: 151, minZ: -151, maxZ: 151, h: WALL_H },
  ];
}
function hitInnerWalls(speedVal) {
  if (car.worldY >= WALL_H) return false;
  const boxes = innerWallBoxes();
  for (const b of boxes) {
    if (collideCircleBox(car.x, car.z, b)) {
      if (state.wallCooldown <= 0) {
        applyDamage(wallDamage(speedVal), 'Wall crash');
        state.wallCooldown = 0.8;
      }
      return true;
    }
  }
  return false;
}
function pushOutOfInnerWalls() {
  // Push along smallest penetration in x/z
  const candidates = [
    { z: -150, axis: 'z' }, { z: 150, axis: 'z' },
    { x: -150, axis: 'x' }, { x: 150, axis: 'x' },
  ];
  let best = null;
  let bestD = Infinity;
  for (const c of candidates) {
    let d;
    if (c.axis === 'z') d = Math.abs(car.z - c.z);
    else d = Math.abs(car.x - c.x);
    if (d < bestD) { bestD = d; best = c; }
  }
  if (!best) return;
  if (best.axis === 'z') car.z = best.z + (car.z > best.z ? WALL_T : -WALL_T);
  else car.x = best.x + (car.x > best.x ? WALL_T : -WALL_T);
}

// ---------- Physics step ----------
const GRAV = 25;
const clock = new THREE.Clock();

function step(dt) {
  state.wallCooldown = Math.max(0, state.wallCooldown - dt);

  const fwdDown = (keys['KeyW'] || keys['ArrowUp'] || touchHold.gas) ? 1 : 0;
  const backDown = (keys['KeyS'] || keys['ArrowDown']) ? 1 : 0;
  const leftDown = (keys['KeyA'] || keys['ArrowLeft'] || touchHold.left) ? 1 : 0;
  const rightDown = (keys['KeyD'] || keys['ArrowRight'] || touchHold.right) ? 1 : 0;
  const brakeDown = keys['ControlLeft'] || keys['ControlRight'] || touchHold.brake;
  const camKey = keys['KeyC'];
  const steerInput = (leftDown ? 1 : 0) - (rightDown ? 1 : 0);
  const flying = rocketActive();

  for (const f of flames) f.visible = flying;

  const groundY = rampHeightAt(car.x, car.z);
  const prevZ = car.z;
  const fwd = forwardVec();

  if (flying) {
    car.hasFlown = true;
    car.grounded = false;
    car.vy = 7;
    state.fuel = Math.max(0, state.fuel - 12 * dt);
    if (state.fuel <= 0) toast('Out of fuel - buy fuel in shop (Enter, key 5)');
    // Horizontal rocket control up to 30 m/s
    const target = (fwdDown ? 1 : 0) * maxRocketSpeed() + (backDown ? -1 : 0) * 10;
    const cur = car.airVel.dot(fwd);
    const next = cur + Math.max(-30 * dt, Math.min(30 * dt, target - cur));
    const side = car.airVel.clone().addScaledVector(fwd, -cur);
    car.airVel.copy(side.addScaledVector(fwd, next));
    if (Math.abs(car.speed) < maxRocketSpeed()) car.speed = next;
    car.yaw += steerInput * 1.6 * steerMult() * dt;
    car.x += car.airVel.x * dt;
    car.z += car.airVel.z * dt;
    car.worldY = Math.min(900, car.worldY + car.vy * dt);
  } else if (car.grounded) {
    car.vy = 0;
    const wasGroundedY = car.worldY;
    car.worldY = groundY;
    const cKey = Boolean(camKey);
    const stationary = Math.abs(car.speed) < 0.6;
    if (cKey && stationary) {
      camOrbit += steerInput * 2.2 * dt;
    } else {
      camOrbit += (0 - camOrbit) * Math.min(1, 3 * dt);
      if (Math.abs(camOrbit) < 0.01) camOrbit = 0;
      if (!cKey && Math.abs(car.speed) > 0.5) {
        car.yaw += steerInput * 1.9 * steerMult() * dt * Math.sign(car.speed);
        car.steerVis = steerInput;
      }
    }
    if (!brakeDown) {
      if (fwdDown) car.speed = Math.min(maxSpeed(), car.speed + 18 * dt);
      else if (backDown) car.speed = Math.max(-10, car.speed - 14 * dt);
      else car.speed += (0 - car.speed) * Math.min(1, 1.6 * dt);
    } else {
      car.speed += (0 - car.speed) * Math.min(1, 6 * dt);
    }
    car.x += Math.sin(car.yaw) * car.speed * dt;
    car.z += Math.cos(car.yaw) * car.speed * dt;
    const newGround = rampHeightAt(car.x, car.z);
    if (newGround < wasGroundedY - 0.05 && Math.abs(car.speed) > 4) {
      // Drove off ramp top: launch
      car.grounded = false;
      car.vy = Math.max(4, Math.abs(car.speed) * 0.4);
      car.airVel.copy(forwardVec().multiplyScalar(car.speed));
      car.jumpsUsed = 1;
      car.worldY = wasGroundedY;
    } else {
      car.worldY = newGround;
    }
  } else {
    // Airborne without rockets: momentum with light drag, no throttle/brake/steer
    car.vy -= GRAV * dt;
    car.worldY += car.vy * dt;
    car.airVel.multiplyScalar(1 - 0.12 * dt);
    car.x += car.airVel.x * dt;
    car.z += car.airVel.z * dt;
    const gy = rampHeightAt(car.x, car.z);
    if (car.worldY <= gy && car.vy <= 0) {
      const impact = -car.vy;
      car.worldY = gy;
      car.vy = 0;
      car.grounded = true;
      car.jumpsUsed = 0;
      const f2 = forwardVec();
      car.speed = car.airVel.dot(f2);
      if (car.hasFlown && impact > 9) {
        applyDamage(Math.min(25, (impact - 9) * 3), 'Hard landing');
      }
      car.hasFlown = false;
    }
    if (car.worldY > 900) { car.worldY = 900; car.vy = Math.min(0, car.vy); }
  }

  // Striped wall collision + clean crossing bonus
  const carBottom = car.worldY;
  const nearWall = Math.abs(car.x) <= 15 + CAR_R && Math.abs(car.z + 10) < 0.3 + CAR_R;
  if (nearWall && carBottom < 1.8 && !state.over && !state.won) {
    state.wallApproachTouch = true;
    if (state.wallCooldown <= 0) {
      const sp = car.grounded ? car.speed : car.airVel.length();
      applyDamage(wallDamage(sp), 'Striped wall crash');
      state.wallCooldown = 0.8;
    }
    if (car.grounded) {
      car.z = prevZ;
      car.speed *= -0.2;
    } else {
      car.z = prevZ;
      car.airVel.multiplyScalar(0.4);
    }
  }
  const crossed = (prevZ + 10) * (car.z + 10) < 0 && Math.abs(car.x) < 15.5;
  if (crossed && carBottom > 1.8 && !state.wallApproachTouch && state.started && !state.over && !state.won) {
    state.score += 10;
    toast('Clean wall jump +10');
    playBonus();
  }
  if (crossed || Math.abs(car.z + 10) > 8) state.wallApproachTouch = false;

  // Inner gray walls: solid both sides below 100 m
  if (hitInnerWalls(car.grounded ? car.speed : car.airVel.length())) {
    if (car.grounded) {
      pushOutOfInnerWalls();
      car.speed *= -0.3;
    } else {
      pushOutOfInnerWalls();
      car.airVel.multiplyScalar(0.3);
    }
  }

  // Outer red-gray walls: instant wreck in air and on ground
  if (Math.abs(car.x) > 447.5 || Math.abs(car.z) > 447.5) {
    if (!state.over && !state.won) {
      state.damage = 100;
      updateHUD();
      gameOver('Outer wall hit');
    }
  }

  // Pickups (~3 m 3D radius)
  if (state.started && !state.over && !state.won) {
    const cx = car.x;
    const cy = car.worldY + 1;
    const cz = car.z;
    for (let i = cubes.length - 1; i >= 0; i--) {
      const c = cubes[i];
      const dx = c.mesh.position.x - cx;
      const dy = c.mesh.position.y - cy;
      const dz = c.mesh.position.z - cz;
      if (dx * dx + dy * dy + dz * dz < 9) {
        state.score += c.pts;
        state.cubes++;
        playPickup(c.pts);
        scene.remove(c.mesh);
        cubes.splice(i, 1);
        spawnCube(c.kind);
        updateHUD();
      }
    }
    // Finish cube touch wins
    {
      const dx = finishPos.x - cx;
      const dy = finishPos.y - cy;
      const dz = finishPos.z - cz;
      if (dx * dx + dy * dy + dz * dz < 20) winGame();
    }
  }

  // Car visuals
  carGroup.position.set(car.x, car.worldY, car.z);
  carGroup.rotation.y = car.yaw;
  const spinRate = car.grounded ? car.speed : car.airVel.length();
  car.wheelSpin += spinRate * 2.2 * dt;
  for (const w of wheels) {
    w.wheel.rotation.x = car.wheelSpin;
    if (w.steered) w.pivot.rotation.y = (car.steerVis || steerInput) * 0.45;
  }
  if (!reducedMotion) {
    const lean = car.grounded ? (car.steerVis || steerInput) * Math.min(1, Math.abs(car.speed) / 12) * 0.07 : 0;
    carBody.rotation.z = -lean;
    carBody.rotation.x = 0;
  }
  car.steerVis += ((car.grounded ? steerInput : 0) - car.steerVis) * Math.min(1, 10 * dt);

  // Chase camera follows position and altitude 1:1
  const camDist = 9.5;
  const ang = car.yaw + camOrbit;
  const tx = car.x - Math.sin(ang) * camDist;
  const tz = car.z - Math.cos(ang) * camDist;
  const ty = car.worldY + 4.4;
  const k = Math.min(1, 7 * dt);
  camera.position.x += (tx - camera.position.x) * k;
  camera.position.y += (ty - camera.position.y) * k;
  camera.position.z += (tz - camera.position.z) * k;
  camera.lookAt(car.x, car.worldY + 1.6, car.z);

  updateHUD();
}

// ---------- Main loop (one bad frame never kills the game) ----------
let elapsed = 0;
function animate() {
  elapsed += 0.016;
  for (const c of cubes) {
    c.mesh.position.y = c.baseY + Math.sin(elapsed * 2 + c.phase) * 0.4;
    c.mesh.rotation.y += 0.02;
    c.mesh.rotation.x += 0.005;
  }
  finishCube.rotation.y += 0.01;
  const s = 1 + Math.sin(elapsed * 3) * 0.05;
  finishCube.scale.set(s, s, s);
}

function frame() {
  try {
    const dt = Math.min(clock.getDelta(), 0.05);
    animate();
    if (state.started && !state.shopOpen && !state.over && !state.won) step(dt);
    else if (!state.started) {
      carGroup.position.set(car.x, car.worldY, car.z);
      carGroup.rotation.y = car.yaw;
      camera.position.set(car.x - Math.sin(car.yaw) * 9.5, car.worldY + 4.4, car.z - Math.cos(car.yaw) * 9.5);
      camera.lookAt(car.x, car.worldY + 1.6, car.z);
    }
    renderer.render(scene, camera);
  } catch (err) {
    try { console.error(err); } catch (ignored) { /* ignore */ }
  } finally {
    requestAnimationFrame(frame);
  }
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

$('start-btn').addEventListener('click', () => {
  ensureAudio();
  state.started = true;
  startCard.classList.add('hidden');
  toast('Collect cubes, jump the striped wall, escape over the gray box');
  playFanfare();
});
$('restart-btn').addEventListener('click', () => {
  ensureAudio();
  restart();
});

updateHUD();
requestAnimationFrame(frame);
