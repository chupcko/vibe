import * as THREE from 'three';

const el = (id) => document.getElementById(id);
const ui = {
  score: el('score'), cubes: el('cubes'), speed: el('speed'),
  alt: el('alt'), damage: el('damage'), fuel: el('fuel'),
  toasts: el('toast-container'), flash: el('flash'),
  startCard: el('start-card'), startBtn: el('start-btn'),
  shop: el('shop'), shopScore: el('shop-score'),
  shopJump: el('shop-jump'), shopSpeed: el('shop-speed'), shopSteer: el('shop-steer'),
  shopRepair: el('shop-repair'), shopFuel: el('shop-fuel'), shopMsg: el('shop-msg'),
  over: el('gameover-card'), overScore: el('final-score-over'),
  overBtn: el('restart-btn-over'), win: el('win-card'), winScore: el('final-score-win'),
  winBtn: el('restart-btn-win')
};

const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const state = {
  started: false, over: false, won: false, shopOpen: false,
  score: 0, cubes: 0, damage: 0, fuel: 0,
  jumpLvl: 0, speedLvl: 0, steerLvl: 0,
  unlocked: false, unlockToastShown: false,
  lastDamageT: -10, elapsed: 0,
  wallTouchVoid: false, prevZ: 0,
  cheatIdx: 0, wasFlying: false,
  camOrbit: 0, vy: 0, yaw: 0, jumpsUsed: 0, onGround: true
};

const PRICES = { jump: [6, 12, 20], speed: [8, 15, 25], steer: [5, 10, 18], repair: 10, fuel: 8 };
const BASE = { maxSpeed: 22, accel: 17, reverseMax: 9, steerRate: 2.1, jumpV: 8.5, gravity: 22 };
const CEIL = 900;

function toast(msg, ms = 2600) {
  const d = document.createElement('div');
  d.className = 'toast';
  d.textContent = msg;
  ui.toasts.appendChild(d);
  setTimeout(() => { if (d.parentNode) d.parentNode.removeChild(d); }, ms);
}

function flashRed() {
  if (reducedMotion) return;
  ui.flash.style.transition = 'none';
  ui.flash.style.opacity = '1';
  requestAnimationFrame(() => {
    ui.flash.style.transition = 'opacity 0.4s';
    ui.flash.style.opacity = '0';
  });
}

let audioCtx = null;
function audio() {
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    audioCtx = new AC();
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}
function tone(freq, dur = 0.12, type = 'sine', gainV = 0.18, when = 0) {
  try {
    const ctx = audio();
    if (!ctx) return;
    const t = ctx.currentTime + when;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(gainV, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(ctx.destination);
    o.start(t); o.stop(t + dur + 0.02);
  } catch (e) { /* never break game on audio */ }
}
function pickupSound(pts) {
  const f = pts >= 1000 ? 880 : pts >= 10 ? 760 : pts >= 5 ? 660 : pts >= 2 ? 540 : 440;
  tone(f, 0.12, 'sine', 0.2, 0);
  tone(f * 1.5, 0.1, 'sine', 0.12, 0.06);
}
function crashSound() { tone(90, 0.25, 'sawtooth', 0.25, 0); tone(55, 0.3, 'square', 0.15, 0.02); }
function fanfare() { tone(523, 0.14, 'triangle', 0.2, 0); tone(659, 0.14, 'triangle', 0.2, 0.13); tone(784, 0.22, 'triangle', 0.22, 0.26); }

// --- Three.js scene ---
const container = el('game-container');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b1020);
scene.fog = new THREE.Fog(0x0b1020, 250, 1100);

const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.1, 4000);
camera.position.set(0, 6, -12);

const sun = new THREE.DirectionalLight(0xffffff, 1.15);
sun.position.set(180, 320, 120);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -500; sun.shadow.camera.right = 500;
sun.shadow.camera.top = 500; sun.shadow.camera.bottom = -500;
sun.shadow.camera.far = 1200;
scene.add(sun);
scene.add(new THREE.AmbientLight(0x8fa3ff, 0.55));

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// --- World: arena, ground, walls, ramp, finish ---
const ARENA = 450;
const BOX = 150;
const BOX_H = 100;

const groundMat = new THREE.MeshStandardMaterial({ color: 0x1a2233, roughness: 1 });
const ground = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), groundMat);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const grid = new THREE.GridHelper(900, 900, 0x55607a, 0x2c3548);
grid.position.y = 0.02;
scene.add(grid);

const arenaBox = new THREE.Mesh(
  new THREE.BoxGeometry(900, 900, 900),
  new THREE.MeshBasicMaterial({ color: 0x3b82f6, transparent: true, opacity: 0.05, side: THREE.BackSide, depthWrite: false })
);
scene.add(arenaBox);
scene.add(new THREE.BoxHelper(arenaBox, 0x3b82f6));

const grayMat = new THREE.MeshStandardMaterial({ color: 0x8a8f98, roughness: 0.9 });
function solidWall(w, h, d, x, y, z, mat) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat || grayMat);
  m.position.set(x, y, z);
  m.castShadow = true; m.receiveShadow = true;
  scene.add(m);
  return m;
}
const WT = 2;
solidWall(300 + WT * 2, BOX_H, WT, 0, BOX_H / 2, -BOX);
solidWall(300 + WT * 2, BOX_H, WT, 0, BOX_H / 2, BOX);
solidWall(WT, BOX_H, 300, -BOX, BOX_H / 2, 0);
solidWall(WT, BOX_H, 300, BOX, BOX_H / 2, 0);
const pillarGeo = new THREE.BoxGeometry(6, BOX_H + 6, 6);
[[-BOX, -BOX], [BOX, -BOX], [-BOX, BOX], [BOX, BOX]].forEach(([px, pz]) => {
  const p = new THREE.Mesh(pillarGeo, new THREE.MeshStandardMaterial({ color: 0x6b7280, roughness: 0.9 }));
  p.position.set(px, (BOX_H + 6) / 2, pz);
  p.castShadow = true;
  scene.add(p);
});

const outerMat = new THREE.MeshStandardMaterial({ color: 0xb33333, roughness: 0.85, transparent: true, opacity: 0.85 });
const OUTER_H = 500;
solidWall(900, OUTER_H, 3, 0, OUTER_H / 2 - 50, -ARENA, outerMat);
solidWall(900, OUTER_H, 3, 0, OUTER_H / 2 - 50, ARENA, outerMat);
solidWall(3, OUTER_H, 900, -ARENA, OUTER_H / 2 - 50, 0, outerMat);
solidWall(3, OUTER_H, 900, ARENA, OUTER_H / 2 - 50, 0, outerMat);

function stripeTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 32;
  const g = c.getContext('2d');
  for (let i = 0; i < 16; i++) { g.fillStyle = (i % 2 === 0) ? '#d82626' : '#f2f2f2'; g.fillRect(i * 16, 0, 16, 32); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping; t.repeat.set(3, 1);
  return t;
}
const STRIP = { x0: -15, x1: 15, z: -10, h: 1.8, t: 0.6 };
const stripWall = new THREE.Mesh(
  new THREE.BoxGeometry(30, STRIP.h, STRIP.t),
  new THREE.MeshStandardMaterial({ map: stripeTexture(), roughness: 0.8 })
);
stripWall.position.set(0, STRIP.h / 2, STRIP.z);
stripWall.castShadow = true; stripWall.receiveShadow = true;
scene.add(stripWall);

const RAMP = { x0: -7.5, x1: 7.5, z0: -3, z1: -7, h: 1.2 };
function rampHeightAt(x, z) {
  if (x < RAMP.x0 || x > RAMP.x1 || z > RAMP.z0 || z < RAMP.z1) return 0;
  return ((RAMP.z0 - z) / (RAMP.z0 - RAMP.z1)) * RAMP.h;
}
const rampLen = Math.hypot(RAMP.z0 - RAMP.z1, RAMP.h);
const rampMesh = new THREE.Mesh(
  new THREE.BoxGeometry(15, 0.3, rampLen),
  new THREE.MeshStandardMaterial({ color: 0xd8b13a, roughness: 0.8 })
);
rampMesh.position.set(0, RAMP.h / 2 - 0.1, (RAMP.z0 + RAMP.z1) / 2);
rampMesh.rotation.x = Math.atan2(RAMP.h, RAMP.z0 - RAMP.z1);
rampMesh.castShadow = true; rampMesh.receiveShadow = true;
scene.add(rampMesh);

const finishPos = new THREE.Vector3(250, 2, 0);
const finishCube = new THREE.Mesh(
  new THREE.BoxGeometry(4, 4, 4),
  new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.9, roughness: 0.3 })
);
finishCube.position.copy(finishPos);
finishCube.castShadow = true;
scene.add(finishCube);
const finishLight = new THREE.PointLight(0xffffff, 60, 60);
finishLight.position.set(250, 6, 0);
scene.add(finishLight);

// --- Car (forward = local +Z) ---
const car = new THREE.Group();
car.rotation.order = 'YXZ';
scene.add(car);
const bodyMat = new THREE.MeshStandardMaterial({ color: 0xc22424, roughness: 0.5, metalness: 0.15 });
const body = new THREE.Mesh(new THREE.BoxGeometry(2, 0.7, 4), bodyMat);
body.position.y = 0.95;
body.castShadow = true;
car.add(body);
const cabin = new THREE.Mesh(
  new THREE.BoxGeometry(1.6, 0.6, 1.8),
  new THREE.MeshStandardMaterial({ color: 0x223344, roughness: 0.2, metalness: 0.4 })
);
cabin.position.set(0, 1.55, -0.3);
cabin.castShadow = true;
car.add(cabin);
function lamp(color, x, z) {
  const m = new THREE.Mesh(
    new THREE.BoxGeometry(0.35, 0.25, 0.1),
    new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.4 })
  );
  m.position.set(x, 0.95, z);
  car.add(m);
}
lamp(0xffffff, -0.6, 2.02);
lamp(0xffffff, 0.6, 2.02);
lamp(0xff2222, -0.6, -2.02);
lamp(0xff2222, 0.6, -2.02);

const wheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.35, 18);
wheelGeo.rotateZ(Math.PI / 2);
const wheelMat = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.9 });
const wheels = [];
const steers = [];
[[-1, 1.4, true], [1, 1.4, true], [-1, -1.4, false], [1, -1.4, false]].forEach(([x, z, front]) => {
  const pivot = new THREE.Group();
  pivot.position.set(x, 0.42, z);
  const w = new THREE.Mesh(wheelGeo, wheelMat);
  w.castShadow = true;
  pivot.add(w);
  car.add(pivot);
  wheels.push(w);
  steers.push({ pivot, front });
});

const flameMat = new THREE.MeshBasicMaterial({ color: 0xffa726, transparent: true, opacity: 0.9 });
const flames = [];
[[-1, 1.2], [1, 1.2], [-1, -1.2], [1, -1.2]].forEach(([x, z]) => {
  const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.7, 8), new THREE.MeshStandardMaterial({ color: 0x444c5a }));
  leg.position.set(x * 1.15, 0.6, z);
  car.add(leg);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.9, 10), flameMat.clone());
  cone.position.set(x * 1.15, 0.0, z);
  cone.rotation.x = Math.PI;
  cone.visible = false;
  car.add(cone);
  flames.push(cone);
});
function setThrustersVisible(v) { flames.forEach((f) => { f.visible = v; }); }

// --- Cubes ---
function randInsideBox(margin = 8) {
  for (let t = 0; t < 60; t++) {
    const x = (Math.random() * 2 - 1) * (BOX - margin);
    const z = (Math.random() * 2 - 1) * (BOX - margin);
    if (x > STRIP.x0 - 3 && x < STRIP.x1 + 3 && z > -14 && z < 2) continue;
    if (x > RAMP.x0 - 2 && x < RAMP.x1 + 2 && z > RAMP.z1 - 2 && z < RAMP.z0 + 2) continue;
    return { x, z };
  }
  return { x: 40, z: 40 };
}
const cubeDefs = [
  { type: 'orange', color: 0xff8c1a, y: 1, pts: 1, n: 8 },
  { type: 'blue', color: 0x2e9bff, y: 4.5, pts: 2, n: 5 },
  { type: 'green', color: 0x2eff7a, y: 9, pts: 5, n: 3 }
];
const cubes = [];
function spawnCube(def) {
  const { x, z } = randInsideBox();
  const m = new THREE.Mesh(
    new THREE.BoxGeometry(1.4, 1.4, 1.4),
    new THREE.MeshStandardMaterial({ color: def.color, emissive: def.color, emissiveIntensity: 0.55, roughness: 0.4 })
  );
  m.position.set(x, def.y, z);
  m.castShadow = true;
  scene.add(m);
  cubes.push({ mesh: m, def, baseY: def.y, phase: Math.random() * Math.PI * 2 });
}
cubeDefs.forEach((def) => { for (let i = 0; i < def.n; i++) spawnCube(def); });
function respawnCube(c) {
  const { x, z } = randInsideBox();
  c.mesh.position.set(x, c.baseY, z);
}

// --- Input (keyboard + multi-touch) ---
const keys = {};
const touchHold = { gas: new Set(), brake: new Set(), left: new Set(), right: new Set(), jump: new Set(), fly: new Set() };
const hold = { gas: false, brake: false, left: false, right: false, jump: false, fly: false, orbit: false };
function recomputeHold() {
  hold.gas = !!keys.gas || touchHold.gas.size > 0;
  hold.brake = !!keys.brake || touchHold.brake.size > 0;
  hold.left = !!keys.left || touchHold.left.size > 0;
  hold.right = !!keys.right || touchHold.right.size > 0;
  hold.jump = !!keys.jump || touchHold.jump.size > 0;
  hold.fly = !!keys.fly || touchHold.fly.size > 0;
  hold.orbit = !!keys.orbit;
}
let jumpPressedEdge = false;
function bindTouch(id, name) {
  const b = el(id);
  if (!b) return;
  const s = touchHold[name];
  b.addEventListener('pointerdown', (e) => { e.preventDefault(); b.setPointerCapture(e.pointerId); s.add(e.pointerId); if (name === 'jump') jumpPressedEdge = true; recomputeHold(); });
  const up = (e) => { s.delete(e.pointerId); recomputeHold(); };
  b.addEventListener('pointerup', up);
  b.addEventListener('pointercancel', up);
}
bindTouch('btn-gas', 'gas'); bindTouch('btn-brake', 'brake'); bindTouch('btn-left', 'left');
bindTouch('btn-right', 'right'); bindTouch('btn-jump', 'jump'); bindTouch('btn-fly', 'fly');

const CHEAT = ['F2', 'KeyC', 'KeyH', 'KeyP'];
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') e.preventDefault();
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  if (e.code === 'F2') e.preventDefault();
  if (e.code === 'KeyW' || e.code === 'ArrowUp') keys.gas = true;
  if (e.code === 'KeyS' || e.code === 'ArrowDown') keys.brake = true;
  if (e.code === 'KeyA' || e.code === 'ArrowLeft') keys.left = true;
  if (e.code === 'KeyD' || e.code === 'ArrowRight') keys.right = true;
  if (e.code === 'Space') { keys.jump = true; jumpPressedEdge = true; }
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') keys.fly = true;
  if (e.code === 'ControlLeft' || e.code === 'ControlRight') keys.ctrl = true;
  if (e.code === 'KeyC') keys.orbit = true;
  recomputeHold();
  // cheat sequence F2, C, H, P
  const want = CHEAT[state.cheatIdx];
  if (e.code === want) {
    state.cheatIdx++;
    if (state.cheatIdx === CHEAT.length) {
      state.cheatIdx = 0;
      state.score += 1000;
      toast('Cheat: +1000 points!');
      pickupSound(1000);
    }
  } else if (e.code === CHEAT[0]) state.cheatIdx = 1;
  else state.cheatIdx = (e.code === CHEAT[0]) ? 1 : 0;
  if (e.code === 'Enter') toggleShop();
  if (e.code === 'Escape') toggleShop();
  if (e.code === 'KeyR') resetRun();
  if (state.shopOpen && e.code.startsWith('Digit')) {
    const map = { Digit1: 'jump', Digit2: 'speed', Digit3: 'steer', Digit4: 'repair', Digit5: 'fuel' };
    if (map[e.code]) buy(map[e.code]);
  }
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'KeyW' || e.code === 'ArrowUp') keys.gas = false;
  if (e.code === 'KeyS' || e.code === 'ArrowDown') keys.brake = false;
  if (e.code === 'KeyA' || e.code === 'ArrowLeft') keys.left = false;
  if (e.code === 'KeyD' || e.code === 'ArrowRight') keys.right = false;
  if (e.code === 'Space') keys.jump = false;
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') keys.fly = false;
  if (e.code === 'ControlLeft' || e.code === 'ControlRight') keys.ctrl = false;
  if (e.code === 'KeyC') keys.orbit = false;
  recomputeHold();
});

// --- Shop / run state ---
function maxed() { return state.jumpLvl >= 3 && state.speedLvl >= 3 && state.steerLvl >= 3; }
function checkUnlock() {
  if (maxed() && !state.unlocked) {
    state.unlocked = true;
    toast('Rockets unlocked! Hold Shift to fly (drains fuel). Buy fuel with key 5.');
    fanfare();
  }
}
function toggleShop(force) {
  const want = (typeof force === 'boolean') ? force : !state.shopOpen;
  if (!state.started) return;
  state.shopOpen = want;
  ui.shop.classList.toggle('hidden', !want);
  renderShop();
}
function renderShop() {
  ui.shopScore.textContent = String(state.score);
  const jn = ['[6]', '[12]', '[20]'][state.jumpLvl] || 'MAX';
  const sn = ['[8]', '[15]', '[25]'][state.speedLvl] || 'MAX';
  const tn = ['[5]', '[10]', '[18]'][state.steerLvl] || 'MAX';
  ui.shopJump.textContent = `level ${state.jumpLvl}/3 next ${jn}`;
  ui.shopSpeed.textContent = `level ${state.speedLvl}/3 next ${sn}`;
  ui.shopSteer.textContent = `level ${state.steerLvl}/3 next ${tn}`;
  ui.shopRepair.textContent = 'cost 10, damage to 0';
  ui.shopFuel.textContent = state.unlocked ? 'cost 8, +100 fuel (repeatable)' : 'LOCKED: max all upgrades first';
  ui.shopMsg.textContent = `Fuel: ${Math.floor(state.fuel)} | Score: ${state.score} | Damage: ${Math.floor(state.damage)}/100`;
}
function buy(kind) {
  if (!state.shopOpen) return;
  if (kind === 'jump' && state.jumpLvl < 3 && state.score >= PRICES.jump[state.jumpLvl]) {
    state.score -= PRICES.jump[state.jumpLvl]; state.jumpLvl++; toast('Jump upgraded'); pickupSound(2);
  } else if (kind === 'speed' && state.speedLvl < 3 && state.score >= PRICES.speed[state.speedLvl]) {
    state.score -= PRICES.speed[state.speedLvl]; state.speedLvl++; toast('Speed upgraded'); pickupSound(2);
  } else if (kind === 'steer' && state.steerLvl < 3 && state.score >= PRICES.steer[state.steerLvl]) {
    state.score -= PRICES.steer[state.steerLvl]; state.steerLvl++; toast('Steering upgraded'); pickupSound(2);
  } else if (kind === 'repair' && state.score >= PRICES.repair && state.damage > 0) {
    state.score -= PRICES.repair; state.damage = 0; toast('Repaired to 0');
  } else if (kind === 'fuel' && state.unlocked && state.score >= PRICES.fuel) {
    state.score -= PRICES.fuel; state.fuel += 100; toast('+100 rocket fuel'); pickupSound(5);
  } else {
    ui.shopMsg.textContent = 'Cannot buy: check score, level, or lock.';
    return;
  }
  checkUnlock();
  renderShop();
}
document.querySelectorAll('[data-buy]').forEach((b) => {
  b.addEventListener('click', () => buy(b.getAttribute('data-buy')));
});
function resetRun() {
  state.score = 0; state.cubes = 0; state.damage = 0; state.fuel = 0;
  state.jumpLvl = 0; state.speedLvl = 0; state.steerLvl = 0;
  state.unlocked = false; state.over = false; state.won = false;
  state.vy = 0; state.yaw = 0; state.jumpsUsed = 0; state.onGround = true; state.wasFlying = false;
  state.wallTouchVoid = false; state.camOrbit = 0; state.cheatIdx = 0;
  car.position.set(0, 0, 30);
  vel.set(0, 0, 0);
  ui.over.classList.add('hidden');
  ui.win.classList.add('hidden');
  cubes.forEach((c) => respawnCube(c));
  toggleShop(false);
  toast('Run restarted');
}

// --- Damage ---
function damage(amount) {
  if (state.over || state.won) return;
  state.damage = Math.min(100, state.damage + amount);
  flashRed();
  crashSound();
  if (state.damage >= 100) gameOver();
}
function wallDamage(speed) {
  const now = state.elapsed;
  const voidAlways = () => { state.wallTouchVoid = true; };
  voidAlways();
  if (now - state.lastDamageT < 0.8) return;
  state.lastDamageT = now;
  damage(Math.max(0, Math.min(25, 3 + (speed - 3) * 1.2)));
}
function gameOver() {
  state.over = true;
  ui.overScore.textContent = String(state.score);
  ui.over.classList.remove('hidden');
}
function winGame() {
  if (state.won || state.over) return;
  state.won = true;
  ui.winScore.textContent = String(state.score);
  ui.win.classList.remove('hidden');
  fanfare();
}

// --- Physics ---
const vel = new THREE.Vector3();
car.position.set(0, 0, 30);
const tmpV = new THREE.Vector3();
function jumpV() { return BASE.jumpV * (1 + 0.25 * state.jumpLvl); }
function maxSpeed() { return BASE.maxSpeed * (1 + 0.15 * state.speedLvl); }
function steerRate() { return BASE.steerRate * (1 + 0.2 * state.steerLvl); }

function update(dt) {
  state.elapsed += dt;
  const ctrlBrake = !!keys.ctrl;
  const thrustWant = hold.fly && state.unlocked && state.fuel > 0;
  if (hold.fly && state.started && !state.over && !state.won && !state.shopOpen) {
    if (state.elapsed - (state.lastFlyToast || -10) > 2.5) {
      if (!state.unlocked) { toast('Rockets locked: max Jump, Speed and Steering first.'); state.lastFlyToast = state.elapsed; }
      else if (state.fuel <= 0) { toast('Out of fuel! Buy fuel in shop (key 5).'); state.lastFlyToast = state.elapsed; }
    }
  }
  const thrusting = thrustWant && state.started && !state.over && !state.won && !state.shopOpen;
  if (thrusting) {
    state.fuel = Math.max(0, state.fuel - 12 * dt);
    state.wasFlying = true;
  }
  setThrustersVisible(state.unlocked && thrusting);

  const gh = rampHeightAt(car.position.x, car.position.z);
  state.onGround = car.position.y <= gh + 0.02 && state.vy <= 0.01;

  const fwd = new THREE.Vector3(Math.sin(state.yaw), 0, Math.cos(state.yaw));
  const right = new THREE.Vector3(fwd.z, 0, -fwd.x);
  const hVel = new THREE.Vector3(vel.x, 0, vel.z);
  let fSpeed = hVel.dot(fwd);

  if (state.started && !state.over && !state.won && !state.shopOpen) {
    if (thrusting) {
      // Vertical takeoff in place: never snap back to ground while thrusting.
      state.vy = 7;
      state.onGround = false;
      const ax = (hold.gas ? 22 : 0) + (hold.brake ? -14 : 0);
      fSpeed = clamp(fSpeed + ax * dt, -12, 30);
      if (hold.left) state.yaw += steerRate() * dt;
      if (hold.right) state.yaw -= steerRate() * dt;
      // Rebuild horizontal velocity from heading (rockets redirect freely).
      vel.x = fwd.x * fSpeed;
      vel.z = fwd.z * fSpeed;
      if (!hold.gas && !hold.brake) { vel.x *= (1 - 0.25 * dt); vel.z *= (1 - 0.25 * dt); }
    } else if (state.onGround) {
      const driving = hold.gas || hold.brake;
      if (hold.gas) fSpeed += BASE.accel * (1 + 0.1 * state.speedLvl) * dt;
      if (hold.brake && !ctrlBrake) fSpeed -= BASE.accel * 0.8 * dt;
      if (ctrlBrake) {
        const s0 = Math.sign(fSpeed);
        fSpeed -= s0 * 34 * dt;
        if (Math.sign(fSpeed) !== s0) fSpeed = 0;
      }
      const ms = maxSpeed();
      fSpeed = clamp(fSpeed, -BASE.reverseMax, ms);
      if (!driving && !ctrlBrake) {
        const s = Math.sign(fSpeed);
        fSpeed -= s * 24 * dt;
        if (Math.sign(fSpeed) !== s) fSpeed = 0;
      }
      // Strong lateral grip: kill sideways slide, keep forward.
      const lat = hVel.dot(right);
      const latDamped = lat * Math.exp(-9 * dt);
      const moving = Math.abs(fSpeed) > 0.4;
      // C + steer orbits camera while stationary; auto-returns once moving.
      // Forward is local +Z, so the car's own right is local -X: D decreases
      // yaw when driving forward (and appears as screen-right on the chase cam).
      if (hold.orbit && !moving) {
        if (hold.left) state.camOrbit += 1.8 * dt;
        if (hold.right) state.camOrbit -= 1.8 * dt;
      } else {
        state.camOrbit *= Math.exp(-3 * dt);
        if (moving) {
          const dir = fSpeed >= 0 ? 1 : -1;
          if (hold.right) state.yaw -= steerRate() * dt * dir;
          if (hold.left) state.yaw += steerRate() * dt * dir;
        }
      }
      const nf = new THREE.Vector3(Math.sin(state.yaw), 0, Math.cos(state.yaw));
      const nr = new THREE.Vector3(nf.z, 0, -nf.x);
      vel.x = nf.x * fSpeed + nr.x * latDamped;
      vel.z = nf.z * fSpeed + nr.z * latDamped;
      // Jump
      if (jumpPressedEdge) {
        state.vy = jumpV();
        state.jumpsUsed = 1;
        state.onGround = false;
        tone(300, 0.12, 'square', 0.1);
      }
      // Ramp launch: climbing slope gives vertical speed.
      const nGh = rampHeightAt(car.position.x + vel.x * dt, car.position.z + vel.z * dt);
      if (nGh > gh && fSpeed > 3) state.vy = Math.max(state.vy, fSpeed * 0.3);
    } else {
      // Airborne without rockets: no throttle/brake, light drag, no steering.
      vel.x *= (1 - 0.12 * dt);
      vel.z *= (1 - 0.12 * dt);
      state.vy -= BASE.gravity * dt;
      if (jumpPressedEdge && state.jumpsUsed === 1) {
        state.vy = jumpV() * 1.2;
        state.jumpsUsed = 2;
        tone(380, 0.14, 'square', 0.12);
      }
    }
  } else if (!state.started) {
    state.vy = 0;
    vel.set(0, 0, 0);
  }
  jumpPressedEdge = false;

  const preSpeed = Math.hypot(vel.x, vel.z);
  car.position.x += vel.x * dt;
  car.position.z += vel.z * dt;
  car.position.y += state.vy * dt;

  // Ceiling
  if (car.position.y > CEIL) { car.position.y = CEIL; state.vy = Math.min(state.vy, 0); }

  // Collisions: gray inner box (4 walls, 100m high). Push the car to the side
  // it came from and scrub velocity; impact speed was captured before.
  const cx = car.position.x, cz = car.position.z, cy = car.position.y;
  const R = 1.6;
  if (cy < BOX_H) {
    const inX = Math.abs(cx) < BOX + R;
    const inZ = Math.abs(cz) < BOX + R;
    if (inX && Math.abs(cz + BOX) < R + WT / 2) {
      car.position.z = cz < -BOX ? -BOX - R - WT / 2 : -BOX + R + WT / 2;
      wallDamage(preSpeed); vel.z *= -0.25;
    } else if (inX && Math.abs(cz - BOX) < R + WT / 2) {
      car.position.z = cz < BOX ? BOX - R - WT / 2 : BOX + R + WT / 2;
      wallDamage(preSpeed); vel.z *= -0.25;
    } else if (inZ && Math.abs(cx + BOX) < R + WT / 2) {
      car.position.x = cx < -BOX ? -BOX - R - WT / 2 : -BOX + R + WT / 2;
      wallDamage(preSpeed); vel.x *= -0.25;
    } else if (inZ && Math.abs(cx - BOX) < R + WT / 2) {
      car.position.x = cx < BOX ? BOX - R - WT / 2 : BOX + R + WT / 2;
      wallDamage(preSpeed); vel.x *= -0.25;
    }
  }

  // Striped wall: touch voids approach; clean crossing above top scores.
  // Scoring and pickups only count during an active run (never behind the
  // start card, on end screens, or while the shop is open).
  const active = state.started && !state.over && !state.won && !state.shopOpen;
  const inStripX = car.position.x > STRIP.x0 - 1 && car.position.x < STRIP.x1 + 1;
  const nearStrip = Math.abs(car.position.z - STRIP.z) < 2.2;
  const carBottom = car.position.y;
  const carTop = car.position.y + 1.8;
  if (inStripX && nearStrip && carBottom < STRIP.h && carTop > 0) {
    state.wallTouchVoid = true;
    wallDamage(preSpeed);
    // push out along z
    car.position.z = state.prevZ < STRIP.z ? STRIP.z - 2.2 : STRIP.z + 2.2;
    vel.z *= -0.25; vel.x *= 0.6;
    state.vy = Math.min(state.vy, 0);
  }
  const crossed = (state.prevZ - STRIP.z) * (car.position.z - STRIP.z) < 0;
  if (active && crossed && inStripX && carBottom >= STRIP.h + 0.05) {
    if (!state.wallTouchVoid) {
      state.score += 10;
      toast('Clean wall jump! +10');
      pickupSound(10);
    }
    state.wallTouchVoid = false;
  }
  if (Math.abs(car.position.z - STRIP.z) > 12 || !inStripX) state.wallTouchVoid = false;
  state.prevZ = car.position.z;

  // Outer red walls: instant wreck on ground and in air.
  if (active && (Math.abs(car.position.x) >= ARENA - 1 || Math.abs(car.position.z) >= ARENA - 1)) {
    state.damage = 100;
    flashRed(); crashSound();
    gameOver();
    toast('Outer wall: instant wreck!');
  }

  // Landing / ground
  const gHere = rampHeightAt(car.position.x, car.position.z);
  if (car.position.y <= gHere) {
    const impact = -state.vy;
    car.position.y = gHere;
    if (state.wasFlying && impact > 9) {
      damage(Math.min(25, 5 + (impact - 9) * 3));
      toast(`Hard landing! -${Math.floor(Math.min(25, 5 + (impact - 9) * 3))} damage`);
    }
    state.vy = 0; state.jumpsUsed = 0; state.wasFlying = false;
    state.onGround = true;
  } else if (!thrusting) {
    state.onGround = false;
  }

  // Cubes pickup (~3m in 3D)
  if (active) {
    tmpV.set(car.position.x, car.position.y + 1, car.position.z);
    for (const c of cubes) {
      if (tmpV.distanceTo(c.mesh.position) < 3) {
        state.score += c.def.pts;
        state.cubes++;
        pickupSound(c.def.pts);
        respawnCube(c);
      }
    }
    // Finish cube
    if (tmpV.distanceTo(finishCube.position) < 4.5) {
      winGame();
      toast('You win!');
    }
  }
}

// --- HUD + camera ---
function updateHUD() {
  ui.score.textContent = String(state.score);
  ui.cubes.textContent = String(state.cubes);
  const kmh = Math.hypot(vel.x, vel.z) * 3.6;
  ui.speed.textContent = String(Math.round(kmh));
  ui.alt.textContent = car.position.y.toFixed(1);
  ui.damage.textContent = String(Math.floor(state.damage));
  ui.fuel.textContent = String(Math.floor(state.fuel));
}
function updateCamera(dt) {
  const fwd = new THREE.Vector3(Math.sin(state.yaw), 0, Math.cos(state.yaw));
  const orbit = state.camOrbit;
  const ca = Math.cos(orbit), sa = Math.sin(orbit);
  const bx = fwd.x * ca - fwd.z * sa;
  const bz = fwd.x * sa + fwd.z * ca;
  const want = new THREE.Vector3(
    car.position.x - bx * 8.5,
    car.position.y + 4.2,
    car.position.z - bz * 8.5
  );
  camera.position.lerp(want, 1 - Math.exp(-6 * dt));
  tmpV.set(car.position.x + bx * 6, car.position.y + 1.6, car.position.z + bz * 6);
  camera.lookAt(tmpV);
}

// --- Main loop (one bad frame never kills the game) ---
let lastT = performance.now();
function frame() {
  let dt = 0;
  try {
    const now = performance.now();
    dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;
    update(dt);
    // Car visuals
    car.rotation.y = state.yaw;
    if (!reducedMotion) {
      const fSpeed = vel.x * Math.sin(state.yaw) + vel.z * Math.cos(state.yaw);
      car.rotation.x = clamp(-fSpeed * 0.004, -0.06, 0.06);
    }
    const spin = Math.hypot(vel.x, vel.z) * dt * 2.2;
    wheels.forEach((w) => { w.rotation.x += spin; });
    const steerVis = (hold.left ? 1 : 0) - (hold.right ? 1 : 0);
    steers.forEach((s) => { if (s.front) s.pivot.rotation.y = steerVis * 0.42; });
    flames.forEach((f, i) => {
      if (f.visible) f.scale.set(1, 0.8 + 0.4 * Math.abs(Math.sin(state.elapsed * 22 + i)), 1);
    });
    // Cubes bob + spin
    for (const c of cubes) {
      c.mesh.rotation.y += dt * 1.4;
      c.mesh.position.y = c.baseY + Math.sin(state.elapsed * 2 + c.phase) * 0.35;
    }
    finishCube.rotation.y += dt * 0.9;
    finishCube.position.y = finishPos.y + Math.sin(state.elapsed * 1.6) * 0.3;
    updateCamera(dt);
    updateHUD();
    renderer.render(scene, camera);
  } catch (err) {
    try { console.error(err); } catch (e) { /* ignore */ }
    lastT = performance.now();
  } finally {
    requestAnimationFrame(frame);
  }
}
state.prevZ = 30;
ui.startBtn.addEventListener('click', () => {
  audio();
  state.started = true;
  ui.startCard.classList.add('hidden');
  toast('Collect cubes, jump the striped wall, escape over the gray walls, touch the white cube!');
});
ui.overBtn.addEventListener('click', resetRun);
ui.winBtn.addEventListener('click', resetRun);
requestAnimationFrame(frame);
