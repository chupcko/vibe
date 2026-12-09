/* Cube Chase — game code (Three.js 0.160.0, no build step). */
/* Sections: config, helpers, audio, renderer/scene, world, car, cubes, state, input, physics, camera, UI, loop, boot. */
import * as THREE from 'three';

/* ---------- config ---------- */
const ARENA = 450;            // outer red walls at +-450
const CEIL = 900;             // flight ceiling
const INNER = 150;            // gray inner box half-size
const INNER_H = 100;          // inner wall height
const WALL_T = 2;             // inner wall thickness
const STRIPE = { x: 15, h: 1.8, z: -10, t: 0.6 };   // striped wall half-width, height, z, thickness
const RAMP = { x: 7.5, z0: -3, z1: -7, h: 1.2 };    // wedge ramp
const FINISH_POS = new THREE.Vector3(250, 2, 0);
const PICKUP_R = 3.2;
const GRAV = 22;
const FUEL_DRAIN = 12;
const CLIMB = 7;
const ROCKET_FWD_MAX = 30;
const FALL_HURT = 9.2;
const HIT_COOLDOWN = 0.8;
const JUMP_COSTS = [6, 12, 20];
const SPEED_COSTS = [8, 15, 25];
const STEER_COSTS = [5, 10, 18];

/* ---------- dom ---------- */
const $ = (id) => document.getElementById(id);
const canvas = $('scene');
const hudScore = $('hudScore'), hudCubes = $('hudCubes'), hudSpeed = $('hudSpeed');
const hudAlt = $('hudAlt'), hudDamage = $('hudDamage'), hudFuel = $('hudFuel'), hudRocket = $('hudRocket');
const toasts = $('toasts'), flash = $('flash');
const startCard = $('startCard'), shopEl = $('shop'), overCard = $('overCard'), winCard = $('winCard');
const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- tiny helpers ---------- */
function toast(msg, ms = 2600) {
  const d = document.createElement('div');
  d.className = 'toast';
  d.textContent = msg;
  toasts.appendChild(d);
  while (toasts.children.length > 4) toasts.firstChild.remove();
  setTimeout(() => d.remove(), ms);
}
function flashRed() {
  if (reduceMotion) return;
  flash.classList.add('on');
  setTimeout(() => flash.classList.remove('on'), 160);
}
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

/* ---------- audio (all synthesized, Web Audio) ---------- */
let actx = null, master = null;
function audio() {
  if (actx) {
    if (actx.state === 'suspended') actx.resume();
    return actx;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  actx = new AC();
  if (actx.state === 'suspended') actx.resume();
  master = actx.createGain();
  master.gain.value = 0.35;
  master.connect(actx.destination);
  return actx;
}
function tone(freq, dur, type = 'sine', vol = 0.5, when = 0, slide = 0) {
  if (!audio()) return;
  const t = actx.currentTime + when;
  const o = actx.createOscillator(), g = actx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + dur + 0.02);
}
function sndPickup(pts) { tone(420 + pts * 110, 0.16, 'square', 0.25); tone(630 + pts * 140, 0.2, 'sine', 0.3, 0.06); }
function sndCrash() {
  tone(90, 0.3, 'sawtooth', 0.6, 0, -50);
  tone(55, 0.35, 'sine', 0.7);
}
function sndFanfare() { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.28, 'triangle', 0.45, i * 0.12)); }
function sndCheat() { [440, 660, 880, 1320].forEach((f, i) => tone(f, 0.22, 'square', 0.25, i * 0.09)); }
function sndBuy() { tone(700, 0.12, 'triangle', 0.4); tone(1050, 0.16, 'triangle', 0.35, 0.08); }
function sndDeny() { tone(180, 0.2, 'sawtooth', 0.3); }
function sndJump() { tone(300, 0.15, 'sine', 0.3, 0, 250); }

/* ---------- renderer and scene ---------- */
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87a8cc);
scene.fog = new THREE.Fog(0x87a8cc, 250, 1500);

const camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.1, 4000);

const hemi = new THREE.HemisphereLight(0xbfd6ff, 0x6a7a5a, 0.55);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff2dd, 1.6);
sun.position.set(220, 320, 160);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -260; sun.shadow.camera.right = 260;
sun.shadow.camera.top = 260; sun.shadow.camera.bottom = -260;
sun.shadow.camera.far = 1200;
sun.shadow.bias = -0.0004;
scene.add(sun);
scene.add(new THREE.AmbientLight(0xffffff, 0.15));

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

/* ---------- world ---------- */
// Flat ground plane (900 x 900 arena footprint).
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(ARENA * 2, ARENA * 2),
  new THREE.MeshStandardMaterial({ color: 0x8fa07e, roughness: 0.95, metalness: 0 })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
// 1 m grid lines so motion and direction read clearly at speed.
{
  const grid = new THREE.GridHelper(ARENA * 2, ARENA * 2, 0x1f261c, 0x424d3e);
  grid.position.y = 0.02;
  grid.material.transparent = true;
  grid.material.opacity = 0.75;
  scene.add(grid);
}

// Transparent cube arena 900 x 900 x 900 (XZ centered at origin, standing on the ground).
{
  const g = new THREE.BoxGeometry(ARENA * 2, ARENA * 2, ARENA * 2);
  const m = new THREE.MeshBasicMaterial({ color: 0x3a7bd5, transparent: true, opacity: 0.045, side: THREE.BackSide, depthWrite: false });
  const box = new THREE.Mesh(g, m);
  box.position.set(0, ARENA, 0);
  scene.add(box);
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(g),
    new THREE.LineBasicMaterial({ color: 0x3a7bd5, transparent: true, opacity: 0.5 })
  );
  edges.position.copy(box.position);
  scene.add(edges);
}

// Closed gray inner box 300 x 300 m, 100 m high (4 solid walls + corner pillars).
const wallMat = new THREE.MeshStandardMaterial({ color: 0x8d8d8d, roughness: 0.85 });
const pillarMat = new THREE.MeshStandardMaterial({ color: 0x5f5f5f, roughness: 0.85 });
function solidBox(w, h, d, x, y, z, mat) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true; m.receiveShadow = true;
  scene.add(m);
  return m;
}
solidBox(INNER * 2 + WALL_T * 2, INNER_H, WALL_T, 0, INNER_H / 2, -INNER, wallMat);
solidBox(INNER * 2 + WALL_T * 2, INNER_H, WALL_T, 0, INNER_H / 2, INNER, wallMat);
solidBox(WALL_T, INNER_H, INNER * 2, -INNER, INNER_H / 2, 0, wallMat);
solidBox(WALL_T, INNER_H, INNER * 2, INNER, INNER_H / 2, 0, wallMat);
for (const sx of [-1, 1]) for (const sz of [-1, 1])
  solidBox(6, INNER_H, 6, sx * INNER, INNER_H / 2, sz * INNER, pillarMat);

// Red outer walls exactly on the arena boundary (+-450), all four the same color.
const outerMat = new THREE.MeshStandardMaterial({ color: 0xb03a2e, roughness: 0.8 });
solidBox(ARENA * 2 + 4, CEIL, 2, 0, CEIL / 2, -ARENA, outerMat);
solidBox(ARENA * 2 + 4, CEIL, 2, 0, CEIL / 2, ARENA, outerMat);
solidBox(2, CEIL, ARENA * 2 + 4, -ARENA, CEIL / 2, 0, outerMat);
solidBox(2, CEIL, ARENA * 2 + 4, ARENA, CEIL / 2, 0, outerMat);

// Striped red/white wall 30 m wide, 1.8 m high at z = -10.
function stripeTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 32;
  const g = c.getContext('2d');
  for (let i = 0; i < 16; i++) { g.fillStyle = i % 2 ? '#f2f2f2' : '#d6261c'; g.fillRect(i * 16, 0, 16, 32); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping; t.repeat.x = 3;
  return t;
}
const stripeWall = new THREE.Mesh(
  new THREE.BoxGeometry(STRIPE.x * 2, STRIPE.h, STRIPE.t),
  new THREE.MeshStandardMaterial({ map: stripeTexture(), roughness: 0.6 })
);
stripeWall.position.set(0, STRIPE.h / 2, STRIPE.z);
stripeWall.castShadow = true; stripeWall.receiveShadow = true;
scene.add(stripeWall);

// Wedge ramp 15 m wide, from z = -3 up to z = -7, 1.2 m high.
function rampHeightAt(x, z) {
  if (Math.abs(x) > RAMP.x || z > RAMP.z0 || z < RAMP.z1) return 0;
  return RAMP.h * (RAMP.z0 - z) / (RAMP.z0 - RAMP.z1);
}
{
  const hx = RAMP.x, z0 = RAMP.z0, z1 = RAMP.z1, h = RAMP.h;
  const v = [
    -hx, 0, z0, hx, 0, z0, hx, 0, z1, -hx, 0, z1,   // bottom 0-3
    -hx, 0, z0, hx, 0, z0, hx, h, z1, -hx, h, z1,   // slope 4-7
    -hx, 0, z1, hx, 0, z1, hx, h, z1, -hx, h, z1,   // back 8-11
    -hx, 0, z0, -hx, 0, z1, -hx, h, z1,             // left side
    hx, 0, z0, hx, h, z1, hx, 0, z1,                // right side
  ];
  const idx = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11, 12, 13, 14, 15, 16, 17];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const ramp = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xd8b93a, roughness: 0.7, side: THREE.DoubleSide }));
  ramp.castShadow = true; ramp.receiveShadow = true;
  scene.add(ramp);
}

// White glowing 4 m finish cube far outside the box at (250, 0).
const finish = new THREE.Mesh(
  new THREE.BoxGeometry(4, 4, 4),
  new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.9, roughness: 0.3 })
);
finish.position.copy(FINISH_POS);
finish.castShadow = true;
scene.add(finish);
const finishGlow = new THREE.Mesh(
  new THREE.BoxGeometry(5.2, 5.2, 5.2),
  new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.18, depthWrite: false })
);
finishGlow.position.copy(FINISH_POS);
scene.add(finishGlow);

/* ---------- car (forward is local +Z; taillights face the chase camera) ---------- */
const car = new THREE.Group();
car.rotation.order = 'YXZ';
const carBody = new THREE.Group();
car.add(carBody);
scene.add(car);
{
  const red = new THREE.MeshStandardMaterial({ color: 0xc22a1e, roughness: 0.4, metalness: 0.1 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.7, 4.2), red);
  body.position.y = 0.75;
  body.castShadow = true;
  carBody.add(body);
  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(1.8, 0.6, 2.0),
    new THREE.MeshStandardMaterial({ color: 0x223a4d, roughness: 0.2, metalness: 0.3 })
  );
  cabin.position.set(0, 1.4, -0.3);
  cabin.castShadow = true;
  carBody.add(cabin);
  const hlMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 1.4 });
  const tlMat = new THREE.MeshStandardMaterial({ color: 0xff2222, emissive: 0xff2222, emissiveIntensity: 1.2 });
  for (const sx of [-0.7, 0.7]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.25, 0.12), hlMat);
    hl.position.set(sx, 0.85, 2.12);   // +Z front: headlights
    carBody.add(hl);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.25, 0.12), tlMat);
    tl.position.set(sx, 0.85, -2.12);  // -Z rear: taillights face chase camera
    carBody.add(tl);
  }
}
const wheelGeo = new THREE.CylinderGeometry(0.45, 0.45, 0.4, 18);
const wheelMat = new THREE.MeshStandardMaterial({ color: 0x161616, roughness: 0.9 });
const wheels = [];
const steerPivots = [];
function addWheel(x, z, steered) {
  const pivot = new THREE.Group();   // steer pivot (rotation.y only)
  pivot.position.set(x, 0.45, z);
  const spin = new THREE.Group();    // spin group (rotation.x only, never fights steer)
  const w = new THREE.Mesh(wheelGeo, wheelMat);
  w.rotation.z = Math.PI / 2;
  w.castShadow = true;
  spin.add(w);
  pivot.add(spin);
  car.add(pivot);
  wheels.push(spin);
  if (steered) steerPivots.push(pivot);
  return pivot;
}
addWheel(-1.15, 1.45, true); addWheel(1.15, 1.45, true);   // front (+Z) steered
addWheel(-1.15, -1.45, false); addWheel(1.15, -1.45, false);
// 4 drone thrusters on the car corners (hidden until rocket unlock).
const thrusters = new THREE.Group();
const flames = [];
{
  const armMat = new THREE.MeshStandardMaterial({ color: 0x333944, roughness: 0.5, metalness: 0.5 });
  const flameMat = new THREE.MeshBasicMaterial({ color: 0xffa62b, transparent: true, opacity: 0.9 });
  for (const sx of [-1.35, 1.35]) for (const sz of [-1.85, 1.85]) {
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.5, 10), armMat);
    arm.position.set(sx, 1.15, sz);
    thrusters.add(arm);
    const fl = new THREE.Mesh(new THREE.ConeGeometry(0.22, 1.1, 10), flameMat.clone());
    fl.rotation.x = Math.PI;
    fl.position.set(sx, 0.45, sz);
    fl.visible = false;
    thrusters.add(fl);
    flames.push(fl);
  }
}
thrusters.visible = false;
car.add(thrusters);

/* ---------- cubes (spawn only inside the gray box, never inside walls) ---------- */
const cubes = [];
function clearOfWalls(x, z) {
  if (Math.abs(x) > INNER - 8 || Math.abs(z) > INNER - 8) return false;
  if (Math.abs(x) < STRIPE.x + 2 && z > STRIPE.z - 3 && z < RAMP.z0 + 2) return false;
  if (Math.hypot(x, z - 30) < 6) return false;   // start pad
  return true;
}
function scatterPos() {
  for (let i = 0; i < 60; i++) {
    const x = (Math.random() * 2 - 1) * (INNER - 10);
    const z = (Math.random() * 2 - 1) * (INNER - 10);
    if (clearOfWalls(x, z)) return { x, z };
  }
  return { x: 40, z: 60 };
}
function makeCube(type) {
  const defs = {
    orange: { color: 0xff8c1a, y: 0.9, pts: 1 },
    blue: { color: 0x2e86ff, y: 4.5, pts: 2 },
    green: { color: 0x2ecc71, y: 9.0, pts: 5 },
  };
  const d = defs[type];
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 1.5, 1.5),
    new THREE.MeshStandardMaterial({ color: d.color, emissive: d.color, emissiveIntensity: 0.35, roughness: 0.5 })
  );
  mesh.castShadow = true;
  const p = scatterPos();
  mesh.position.set(p.x, d.y, p.z);
  scene.add(mesh);
  const c = { type, mesh, baseY: d.y, pts: d.pts, phase: Math.random() * Math.PI * 2 };
  cubes.push(c);
  return c;
}
function spawnAllCubes() {
  for (const c of cubes) scene.remove(c.mesh);
  cubes.length = 0;
  for (let i = 0; i < 12; i++) makeCube('orange');
  for (let i = 0; i < 8; i++) makeCube('blue');
  for (let i = 0; i < 6; i++) makeCube('green');
}
function respawnCube(c) {
  const p = scatterPos();
  c.mesh.position.set(p.x, c.baseY, p.z);
  c.mesh.visible = true;
}

/* ---------- game state ---------- */
const S = {
  mode: 'start',   // start | play | over | win
  pos: new THREE.Vector3(0, 0, 30),
  vel: new THREE.Vector3(),
  vy: 0,
  yaw: Math.PI,
  grounded: true,
  jumpCount: 0,
  airRocket: false,
  score: 0, cubesGot: 0, damage: 0, fuel: 0,
  jumpLvl: 0, speedLvl: 0, steerLvl: 0,
  unlocked: false,
  shopOpen: false,
  lastHit: -9, lastShiftHint: 0, lastFuelToast: 0,
  touchedApproach: false,
  orbit: 0,
  time: 0,
};
const jumpMul = () => Math.pow(1.25, S.jumpLvl);
const speedMul = () => Math.pow(1.15, S.speedLvl);
const steerMul = () => Math.pow(1.2, S.steerLvl);
const hSpeed = () => Math.hypot(S.vel.x, S.vel.z);

/* ---------- input (keyboard + multi-touch) ---------- */
const keys = { gas: false, back: false, left: false, right: false, brake: false, fly: false, cam: false };
let jumpQueued = false;
const cheat = { idx: 0, last: 0 };
function pressCheat(code) {
  const seq = ['F2', 'KeyC', 'KeyH', 'KeyP'];
  const now = performance.now() / 1000;
  if (now - cheat.last > 2.5) cheat.idx = 0;
  cheat.last = now;
  if (code === seq[cheat.idx]) {
    cheat.idx++;
    if (cheat.idx === seq.length) {
      cheat.idx = 0;
      S.score += 1000;
      toast('Cheat: +1000 points!');
      sndCheat();
    }
  } else cheat.idx = code === 'F2' ? 1 : 0;
}
function dismissStart() {
  if (S.mode !== 'start') return;
  S.mode = 'play';
  startCard.classList.add('hidden');
  audio();
}
window.addEventListener('keydown', (e) => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  audio();
  pressCheat(e.code);
  switch (e.code) {
    case 'KeyW': case 'ArrowUp': keys.gas = true; dismissStart(); break;
    case 'KeyS': case 'ArrowDown': keys.back = true; dismissStart(); break;
    case 'KeyA': case 'ArrowLeft': keys.left = true; dismissStart(); break;
    case 'KeyD': case 'ArrowRight': keys.right = true; dismissStart(); break;
    case 'ControlLeft': case 'ControlRight': keys.brake = true; break;
    case 'ShiftLeft': case 'ShiftRight': keys.fly = true; break;
    case 'KeyC': keys.cam = true; break;
    case 'Space': jumpQueued = true; dismissStart(); break;
    case 'Enter':
      if (S.mode === 'start') dismissStart();
      else if (S.mode === 'play') toggleShop();
      else restart();
      break;
    case 'KeyR': restart(); break;
    case 'Escape': if (S.shopOpen) toggleShop(); break;
    default: break;
  }
  if (S.shopOpen) {
    if (e.code === 'Digit1') buy('jump');
    else if (e.code === 'Digit2') buy('speed');
    else if (e.code === 'Digit3') buy('steer');
    else if (e.code === 'Digit4') buy('repair');
    else if (e.code === 'Digit5') buy('fuel');
  }
});
window.addEventListener('keyup', (e) => {
  switch (e.code) {
    case 'KeyW': case 'ArrowUp': keys.gas = false; break;
    case 'KeyS': case 'ArrowDown': keys.back = false; break;
    case 'KeyA': case 'ArrowLeft': keys.left = false; break;
    case 'KeyD': case 'ArrowRight': keys.right = false; break;
    case 'ControlLeft': case 'ControlRight': keys.brake = false; break;
    case 'ShiftLeft': case 'ShiftRight': keys.fly = false; break;
    case 'KeyC': keys.cam = false; break;
    default: break;
  }
});
// Multi-touch buttons, all simultaneously pressable via pointerId-tracked holds.
const holds = { gas: new Set(), back: new Set(), left: new Set(), right: new Set(), brake: new Set(), fly: new Set() };
function inGas() { return keys.gas || touchActive('gas'); }
function inBack() { return keys.back || touchActive('back'); }
function inLeft() { return keys.left || touchActive('left'); }
function inRight() { return keys.right || touchActive('right'); }
function inBrake() { return keys.brake || touchActive('brake'); }
function inFly() { return keys.fly || touchActive('fly'); }
document.querySelectorAll('#touch button').forEach((b) => {
  const k = b.dataset.hold;
  const down = (e) => {
    e.preventDefault();
    audio();
    dismissStart();
    b.classList.add('held');
    b.setPointerCapture && b.setPointerCapture(e.pointerId);
    if (k === 'jump') { jumpQueued = true; return; }
    if (holds[k]) { holds[k].add(e.pointerId); applyHolds(); }
  };
  const up = (e) => {
    e.preventDefault();
    b.classList.remove('held');
    if (holds[k]) { holds[k].delete(e.pointerId); applyHolds(); }
  };
  b.addEventListener('pointerdown', down);
  b.addEventListener('pointerup', up);
  b.addEventListener('pointercancel', up);
  b.addEventListener('lostpointercapture', up);
});
function applyHolds() { /* effective input merges keys + holds via inGas()/... */ }
function touchActive(k) { return !!(holds[k] && holds[k].size > 0); }

/* ---------- physics step ---------- */
const _f = new THREE.Vector3();
function supportAt(x, z) {
  let s = 0;
  const r = rampHeightAt(x, z);
  if (r > s) s = r;
  if (Math.abs(x) < STRIPE.x && Math.abs(z - STRIPE.z) < STRIPE.t / 2) s = Math.max(s, STRIPE.h);
  if (Math.abs(x) <= INNER + WALL_T && Math.abs(Math.abs(z) - INNER) <= WALL_T / 2 + 0.5) s = Math.max(s, INNER_H);
  if (Math.abs(z) <= INNER && Math.abs(Math.abs(x) - INNER) <= WALL_T / 2 + 0.5) s = Math.max(s, INNER_H);
  return s;
}
function step(dt) {
  S.time += dt;
  const t = S.time;
  // Ambient animation always runs (menus show a live world).
  for (const c of cubes) {
    c.mesh.position.y = c.baseY + Math.sin(t * 2 + c.phase) * 0.3;
    c.mesh.rotation.y += dt * 1.6;
  }
  finish.rotation.y += dt * 0.8;
  finishGlow.rotation.y -= dt * 0.4;
  if (S.mode !== 'play' || S.shopOpen) return false;

  const gas = inGas(), back = inBack(), left = inLeft(), right = inRight();
  const brake = inBrake();
  const steer = (right ? 1 : 0) - (left ? 1 : 0);
  const wantFly = inFly();

  // Rocket thrust state. Takeoff works in place from a standstill on the ground.
  let thrust = false;
  if (wantFly) {
    if (!S.unlocked) {
      if (t - S.lastShiftHint > 2) { S.lastShiftHint = t; toast('Rockets locked: max Jump, Speed and Steering first (shop: Enter).'); }
    } else if (S.fuel <= 0) {
      if (t - S.lastShiftHint > 2) { S.lastShiftHint = t; toast('No fuel — buy fuel in the shop (Enter, key 5).'); sndDeny(); }
    } else thrust = true;
  }
  if (thrust) {
    S.fuel = Math.max(0, S.fuel - FUEL_DRAIN * dt);
    S.airRocket = true;
    if (S.fuel <= 0 && t - S.lastFuelToast > 2) { S.lastFuelToast = t; toast('Out of fuel!'); sndDeny(); }
  }

  // Jump / double jump (grounded single, one double per airtime).
  if (jumpQueued) {
    jumpQueued = false;
    if (S.grounded) {
      S.vy = 8 * jumpMul(); S.grounded = false; S.jumpCount = 1; S.airRocket = false; sndJump();
    } else if (S.jumpCount === 1) {
      S.vy = 10.5 * jumpMul(); S.jumpCount = 2; sndJump();
    }
  }

  _f.set(Math.sin(S.yaw), 0, Math.cos(S.yaw));

  if (S.grounded) {
    if (thrust) {
      // Vertical liftoff in place: no forward kick, never snap back to ground.
      S.grounded = false;
      S.vy = CLIMB;
    } else {
      const acc = 18 * speedMul();
      if (gas) { S.vel.x += _f.x * acc * dt; S.vel.z += _f.z * acc * dt; }
      if (back) { S.vel.x -= _f.x * acc * 0.65 * dt; S.vel.z -= _f.z * acc * 0.65 * dt; }
      if (brake) S.vel.multiplyScalar(Math.max(0, 1 - 4 * dt));
      // Lateral grip: bleed off sideways slide so turns feel crisp, not floaty.
      {
        const fs = S.vel.x * _f.x + S.vel.z * _f.z;
        const lx = S.vel.x - _f.x * fs, lz = S.vel.z - _f.z * fs;
        const grip = Math.max(0, 1 - 8 * dt);
        S.vel.x = _f.x * fs + lx * grip;
        S.vel.z = _f.z * fs + lz * grip;
      }
      // Rolling drag: light under power, firm when coasting so the car stops
      // soon after releasing gas instead of rolling on forever.
      S.vel.multiplyScalar(Math.max(0, 1 - ((gas || back) ? 0.6 : 2.2) * dt));
      const maxF = 22 * speedMul();
      const hs = hSpeed();
      if (hs > maxF) S.vel.multiplyScalar(maxF / hs);
      // Steering only on the ground and only when moving.
      if (steer !== 0 && hs > 0.5) {
        const fwd = S.vel.x * _f.x + S.vel.z * _f.z >= 0 ? 1 : -1;
        S.yaw -= steer * 2.2 * steerMul() * clamp(hs / 6, 0, 1) * fwd * dt;
      }
    }
  } else if (thrust) {
    // Rocket flight: climb, W/S forward/reverse up to 30 m/s, A/D steer.
    S.vy += (CLIMB - S.vy) * Math.min(1, 5 * dt);
    const racc = 20 * dt;
    if (gas) { S.vel.x += _f.x * racc; S.vel.z += _f.z * racc; }
    if (back) { S.vel.x -= _f.x * racc; S.vel.z -= _f.z * racc; }
    const hs = hSpeed();
    if (hs > ROCKET_FWD_MAX) S.vel.multiplyScalar(ROCKET_FWD_MAX / hs);
    if (steer !== 0) S.yaw -= steer * 1.8 * steerMul() * dt;
    S.vel.multiplyScalar(Math.max(0, 1 - 0.1 * dt));
  } else {
    // Airborne without rockets: no throttle or brake, momentum with light drag.
    S.vy -= GRAV * dt;
    S.vel.multiplyScalar(Math.max(0, 1 - 0.15 * dt));
  }

  // Integrate.
  const wasRamp = rampHeightAt(S.pos.x, S.pos.z) > 0.05;
  const prevZ = S.pos.z;
  let nx = S.pos.x + S.vel.x * dt;
  let nz = S.pos.z + S.vel.z * dt;
  let ny = S.pos.y + S.vy * dt;
  const wasGrounded = S.grounded;

  // Red outer walls (±450): instant wreck, on the ground and in the air.
  if (Math.abs(nx) > ARENA - 1.5 || Math.abs(nz) > ARENA - 1.5) {
    S.pos.x = clamp(nx, -ARENA + 1.5, ARENA - 1.5);
    S.pos.z = clamp(nz, -ARENA + 1.5, ARENA - 1.5);
    S.damage = 100;
    flashRed(); sndCrash();
    toast('Outer wall — instant wreck!');
    gameOver();
    return false;
  }

  // Striped wall: solid below its top, passable above it.
  // Both the current and the integrated height must be below the top, so a
  // ramp launch that climbs over the wall within one frame is never stopped.
  if (S.pos.y < STRIPE.h - 0.05 && ny < STRIPE.h - 0.05) {
    const inX = Math.abs(nx) < STRIPE.x + 1.0;
    const crossed = inX && Math.abs(nz - STRIPE.z) < STRIPE.t / 2 + 1.0;
    if (crossed) {
      nz = prevZ;           // stop at the wall
      wallHit(hSpeed());
      S.vel.multiplyScalar(0.2);
      S.vy = Math.min(S.vy, 0);
    }
  }
  // Clean wall jump: crossing above the top without touching on this approach.
  if ((prevZ - STRIPE.z) * (nz - STRIPE.z) < 0 && ny > STRIPE.h + 0.1 && Math.abs(nx) < STRIPE.x + 1) {
    if (!S.touchedApproach) {
      S.score += 10;
      toast('Clean wall jump! +10');
      tone(880, 0.25, 'triangle', 0.4); tone(1320, 0.3, 'triangle', 0.35, 0.1);
    }
  }
  if (Math.abs(nx) > STRIPE.x + 5 || nz > STRIPE.z + 18 || nz < STRIPE.z - 14) S.touchedApproach = false;

  // Gray inner box walls (solid below the top so rockets can fly over).
  if (S.pos.y < INNER_H - 0.5) {
    const R = WALL_T / 2 + 1.2;
    const hitZ = Math.abs(nx) < INNER + WALL_T && Math.abs(Math.abs(nz) - INNER) < R;
    const hitX = Math.abs(nz) < INNER + WALL_T && Math.abs(Math.abs(nx) - INNER) < R;
    if (hitZ || hitX) {
      // Damage uses the pre-impact speed (velocity is zeroed below).
      const impact = hSpeed();
      // Push out along the smaller penetration axis.
      let px = Infinity, pz = Infinity;
      if (hitX) px = R - Math.abs(Math.abs(nx) - INNER);
      if (hitZ) pz = R - Math.abs(Math.abs(nz) - INNER);
      if (px < pz) {
        nx = (nx > 0 ? 1 : -1) * (INNER + R);
        S.vel.x = 0;
      } else {
        nz = (nz > 0 ? 1 : -1) * (INNER + R);
        S.vel.z = 0;
      }
      wallHit(impact);
    }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const dx = nx - sx * INNER, dz = nz - sz * INNER;
      if (Math.abs(dx) < 3 + 1.2 && Math.abs(dz) < 3 + 1.2) {
        const impact = hSpeed();
        if (Math.abs(dx) > Math.abs(dz)) nx = sx * INNER + (dx > 0 ? 4.2 : -4.2);
        else nz = sz * INNER + (dz > 0 ? 4.2 : -4.2);
        S.vel.multiplyScalar(0.4);
        wallHit(impact);
      }
    }
  }

  // Ramp launch: driving off the ramp top with speed throws the car upward.
  const nowRamp = rampHeightAt(nx, nz) > 0.05;
  if (wasGrounded && wasRamp && !nowRamp && S.vel.z < -2) {
    S.vy = Math.max(S.vy, hSpeed() * 0.35 + 2);
    S.grounded = false;
    S.jumpCount = 1;
  }

  // Landing / ground support (ground, ramp, striped wall top, inner wall tops).
  const sup = supportAt(nx, nz);
  if (ny <= sup) {
    if (!wasGrounded) {
      const impact = -S.vy;
      // Only rocket-flight slams hurt; normal jumps never hurt.
      if (S.airRocket && impact > FALL_HURT) hurt(Math.min(25, 5 + (impact - FALL_HURT) * 3));
      S.jumpCount = 0; S.airRocket = false;
    }
    ny = sup; S.vy = 0; S.grounded = true;
  } else if (ny > sup + 0.02) {
    if (wasGrounded && !thrust && S.vy <= 0 && S.pos.y - sup < 0.6) { ny = sup; S.vy = 0; S.grounded = true; }
    else if (wasGrounded && !thrust && S.vy <= 0 && sup < S.pos.y - 0.01) S.grounded = false;
  }
  if (ny > CEIL) { ny = CEIL; S.vy = Math.min(S.vy, 0); }

  S.pos.set(nx, ny, nz);

  // Pickups (3D distance ~3 m).
  const cx = S.pos.x, cy = S.pos.y + 1.0, cz = S.pos.z;
  for (const c of cubes) {
    const dx = c.mesh.position.x - cx, dy = c.mesh.position.y - cy, dz = c.mesh.position.z - cz;
    if (dx * dx + dy * dy + dz * dz < PICKUP_R * PICKUP_R) {
      S.score += c.pts; S.cubesGot++;
      sndPickup(c.pts);
      respawnCube(c);
    }
  }
  // Finish cube: touching it wins the game.
  {
    const dx = finish.position.x - cx, dy = finish.position.y - cy, dz = finish.position.z - cz;
    if (dx * dx + dy * dy + dz * dz < 4.5 * 4.5) winGame();
  }

  updateCarVisual(dt, thrust, steer);
  updateCamera(dt);
  updateHUD();
  return true;
}

/* ---------- car visuals, chase camera, HUD ---------- */
function updateCarVisual(dt, thrust, steer) {
  car.position.copy(S.pos);
  car.rotation.y = S.yaw;
  const hs = hSpeed();
  for (const w of wheels) w.rotation.x += hs * dt / 0.45;
  for (const p of steerPivots) p.rotation.y = -steer * 0.45;
  if (!reduceMotion) {
    carBody.rotation.z = -steer * clamp(hs / 20, 0, 1) * 0.08;
    carBody.rotation.x = clamp(-S.vy * 0.008, -0.1, 0.12);
  }
  for (const f of flames) {
    f.visible = thrust;
    if (thrust) f.scale.set(1, 0.8 + Math.random() * 0.5, 1);
  }
}
const _camPos = new THREE.Vector3(), _look = new THREE.Vector3();
function updateCamera(dt) {
  // C + steer orbits while stationary; auto-returns behind once moving.
  const steer = (inRight() ? 1 : 0) - (inLeft() ? 1 : 0);
  if (keys.cam && hSpeed() < 0.5) S.orbit += steer * 2.0 * dt;
  if (hSpeed() > 1.5) S.orbit *= Math.max(0, 1 - 3 * dt);
  const ang = S.yaw + S.orbit;
  _camPos.set(
    S.pos.x - Math.sin(ang) * 9.5,
    S.pos.y + 4.2,
    S.pos.z - Math.cos(ang) * 9.5
  );
  camera.position.copy(_camPos);
  _look.set(
    S.pos.x + Math.sin(S.yaw) * 4,
    S.pos.y + 1.8,
    S.pos.z + Math.cos(S.yaw) * 4
  );
  camera.lookAt(_look);
}
function updateHUD() {
  hudScore.textContent = S.score;
  hudCubes.textContent = S.cubesGot;
  hudSpeed.textContent = `${Math.round(hSpeed() * 3.6)} km/h`;
  hudAlt.textContent = `${Math.max(0, S.pos.y).toFixed(1)} m`;
  hudDamage.textContent = `${Math.round(S.damage)}/100`;
  hudFuel.textContent = Math.floor(S.fuel);
  hudRocket.textContent = S.unlocked ? 'READY' : 'LOCKED';
  if (S.shopOpen) $('shopScore').textContent = S.score;
}

/* ---------- main loop (one bad frame never kills the game) ---------- */
const clock = new THREE.Clock();
function frame() {
  let dt = 0;
  try {
    dt = Math.min(clock.getDelta(), 0.05);
    const ran = step(dt);
    if (!ran) {
      // Keep visuals fresh even when physics pauses (menus / shop).
      car.position.copy(S.pos);
      car.rotation.y = S.yaw;
      updateCamera(dt);
      updateHUD();
    }
    renderer.render(scene, camera);
  } catch (err) {
    console.error(err);
  } finally {
    requestAnimationFrame(frame);
  }
}

/* ---------- boot ---------- */
spawnAllCubes();
car.position.copy(S.pos);
car.rotation.y = S.yaw;
updateCamera(0);
updateHUD();
requestAnimationFrame(frame);

/* ---------- damage, shop, restart ---------- */
function hurt(amount) {
  if (S.mode !== 'play') return;
  S.damage = Math.min(100, S.damage + amount);
  flashRed();
  sndCrash();
  if (S.damage >= 100) gameOver();
}
function wallHit(impactSpeed) {
  // Any touch voids the clean-wall approach, even inside the damage cooldown.
  S.touchedApproach = true;
  const now = S.time;
  if (now - S.lastHit < HIT_COOLDOWN) return;
  S.lastHit = now;
  const spd = impactSpeed === undefined ? hSpeed() : impactSpeed;
  hurt(Math.min(25, 3 + Math.max(0, spd - 3) * 1.2));
  toast(`Wall hit! Damage ${Math.round(S.damage)}/100`);
}
function gameOver() {
  S.mode = 'over';
  S.damage = 100;
  $('overScore').textContent = S.score;
  overCard.classList.remove('hidden');
}
function winGame() {
  if (S.mode !== 'play') return;
  S.mode = 'win';
  $('winScore').textContent = S.score;
  winCard.classList.remove('hidden');
  sndFanfare();
}
function restart() {
  S.mode = 'play';
  S.pos.set(0, 0, 30); S.vel.set(0, 0, 0); S.vy = 0; S.yaw = Math.PI;
  S.grounded = true; S.jumpCount = 0; S.airRocket = false;
  S.score = 0; S.cubesGot = 0; S.damage = 0; S.fuel = 0;
  S.jumpLvl = 0; S.speedLvl = 0; S.steerLvl = 0;
  S.unlocked = false; S.shopOpen = false;
  S.lastHit = -9; S.touchedApproach = false; S.orbit = 0;
  thrusters.visible = false;
  startCard.classList.add('hidden');
  shopEl.classList.add('hidden');
  overCard.classList.add('hidden');
  winCard.classList.add('hidden');
  spawnAllCubes();
  toast('Fresh run — good luck!');
}
function buy(kind) {
  const costs = { jump: JUMP_COSTS, speed: SPEED_COSTS, steer: STEER_COSTS };
  if (kind === 'repair') {
    if (S.score < 10) { sndDeny(); return; }
    S.score -= 10; S.damage = 0; sndBuy(); toast('Repaired to zero.');
  } else if (kind === 'fuel') {
    if (!S.unlocked) { sndDeny(); toast('Rocket fuel unlocks with the rockets: max Jump, Speed and Steering first.'); return; }
    if (S.score < 8) { sndDeny(); return; }
    S.score -= 8; S.fuel += 100; sndBuy(); toast('+100 rocket fuel.');
  } else {
    const lvl = kind === 'jump' ? S.jumpLvl : kind === 'speed' ? S.speedLvl : S.steerLvl;
    if (lvl >= 3) { sndDeny(); return; }
    const cost = costs[kind][lvl];
    if (S.score < cost) { sndDeny(); toast('Not enough points.'); return; }
    S.score -= cost;
    if (kind === 'jump') S.jumpLvl++;
    else if (kind === 'speed') S.speedLvl++;
    else S.steerLvl++;
    sndBuy();
    toast(`${kind} upgraded to level ${lvl + 1}.`);
    checkUnlock();
  }
  renderShop();
}
function checkUnlock() {
  if (!S.unlocked && S.jumpLvl >= 3 && S.speedLvl >= 3 && S.steerLvl >= 3) {
    S.unlocked = true;
    thrusters.visible = true;
    sndFanfare();
    toast('Rockets unlocked! Hold Shift to fly (watch fuel).');
  }
}
function toggleShop() {
  S.shopOpen = !S.shopOpen;
  shopEl.classList.toggle('hidden', !S.shopOpen);
  if (S.shopOpen) { renderShop(); sndBuy(); }
}
function renderShop() {
  const pips = (l) => '●'.repeat(l) + '○'.repeat(3 - l);
  $('lvJump').textContent = pips(S.jumpLvl);
  $('lvSpeed').textContent = pips(S.speedLvl);
  $('lvSteer').textContent = pips(S.steerLvl);
  $('costJump').textContent = S.jumpLvl >= 3 ? 'MAX' : `${JUMP_COSTS[S.jumpLvl]} pts`;
  $('costSpeed').textContent = S.speedLvl >= 3 ? 'MAX' : `${SPEED_COSTS[S.speedLvl]} pts`;
  $('costSteer').textContent = S.steerLvl >= 3 ? 'MAX' : `${STEER_COSTS[S.steerLvl]} pts`;
  $('costFuel').textContent = S.unlocked ? '8 pts (repeatable)' : 'LOCKED until rockets';
  $('shopScore').textContent = S.score;
}
$('shopClose').addEventListener('click', toggleShop);
$('startBtn').addEventListener('click', dismissStart);
$('retryBtn').addEventListener('click', restart);
$('winRetryBtn').addEventListener('click', restart);
$('shopList').addEventListener('click', (e) => {
  const li = e.target.closest('li[data-buy]');
  if (!li) return;
  const map = { 1: 'jump', 2: 'speed', 3: 'steer', 4: 'repair', 5: 'fuel' };
  buy(map[li.dataset.buy]);
});
