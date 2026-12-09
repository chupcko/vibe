// Cube Chase - car driving prototype inside a big box.
// Controls: W/Up for gas, S/Down/Ctrl for brake, A/D or Arrows for steering,
// Space for jump, double Space for higher jump, Enter for shop, R restarts.
// Lift rockets (unlocked by maxing every shop upgrade): four drone
// thrusters carry the car straight up while Shift is held, fuel drains
// while flying, releasing Shift drops the car. Without rockets the gas
// does nothing mid-air; hard landings after rocket flight damage the car.
// Hold C and steer to orbit the camera around the car, it slides back
// behind as soon as the car moves.

import * as THREE from 'three';

const WORLD_HALF = 450;
const WALL_LIMIT = 450;
// Gray inner box: closed 300x300 driving walls, 100 high. The only way
// out is flying over the top, then the whole arena is open for roaming.
const GRAY_HALF = 150;
const GRAY_H = 100;
const GROUND_CUBE_COUNT = 4;
const AIR_CUBE_COUNT = 2;
const HIGH_CUBE_COUNT = 2;
const CUBE_SIZE = 1.4;
const AIR_CUBE_Y = 4.5;
const HIGH_CUBE_Y = 9.0;
const GRAVITY = 24;
const JUMP_SPEED = 8.5;
const DOUBLE_JUMP_SPEED = 12;
// Middle obstacle: a striped wall across the arena and a ramp before it.
// The wall top (1.8) beats a base single jump (1.51 apex), so the ramp
// launch with speed, a double jump or a jump upgrade is needed to clear it.
const WALL_X_HALF = 15;
const WALL_Z = -10;
const WALL_THICK = 1.2;
const WALL_H = 1.8;
const RAMP_X_HALF = 7.5;
const RAMP_Z_LOW = -3;
const RAMP_Z_TOP = -7;
const RAMP_H = 1.2;
const LAUNCH_FACTOR = 0.38;
const LAUNCH_MAX = 9;
const MAX_DAMAGE = 100;
const DAMAGE_COOLDOWN = 0.8;
// Repair balance: a full cube set pays 18 points, so 10 points for a full
// repair costs roughly half a sweep: cheap enough to use, dear enough to hurt.
const REPAIR_COST = 10;
// Rocket balance: a full cube set pays 18 points, so one 8-point fuel pack
// buys about 8 seconds of flight. Rockets unlock only after Jump, Speed and
// Handling are all maxed. The outer walls are lethal, the ceiling is 900 m.
const ROCKET_MAX_SPEED = 30;
const ROCKET_REVERSE = 10;
const ROCKET_ACCEL = 30;
const FUEL_DRAIN = 12;
const FUEL_PACK = 100;
const FUEL_PRICE = 8;
const FLY_CEIL = 900;
// Drone climb: while the rockets burn, the car rises straight up.
const CLIMB_SPEED = 7;
// Slam damage only for falls after rocket flight, so normal and double
// jumps never hurt: it takes a drop from about 1.7 m to feel it.
const SLAM_MIN = 9;

let rocketFuel = 0;
let rocketsUnlocked = false;
let rocketFlying = false;
// Cheat code: typing F2, C, H, P in order grants points for shopping.
const CHEAT_CODE = ['F2', 'KeyC', 'KeyH', 'KeyP'];
const CHEAT_POINTS = 1000;
const cheatBuf = [];
const UPGRADE_MAX_LEVEL = 3;
// Upgrade balance: ground cubes pay 1 point, blue air cubes pay 2 points and
// green high cubes pay 5 points, so a full set of 8 cubes is worth 18
// points. Costs below make the first level reachable after roughly one
// sweep and a full build cost 119 points.
const UPGRADE_DEFS = {
  jump: { costs: [6, 12, 20], step: 'Jump 25 percent higher per level. Higher levels reach the green cubes.' },
  speed: { costs: [8, 15, 25], step: '15 percent more top speed and acceleration per level.' },
  handling: { costs: [5, 10, 18], step: '20 percent sharper steering response per level.' }
};

const errorBox = document.getElementById('error-box');
function showError(message) {
  errorBox.hidden = false;
  errorBox.textContent += String(message) + '\n';
}
window.addEventListener('error', (event) => {
  showError('Error: ' + (event.message || event.error));
});
window.addEventListener('unhandledrejection', (event) => {
  showError('Promise: ' + (event.reason && event.reason.message ? event.reason.message : event.reason));
});

const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0e1216);
scene.fog = new THREE.Fog(0x0e1216, 700, 2400);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 3000);
camera.position.set(0, 5, -11);

const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Lights: key directional with shadows, soft hemisphere fill.
const hemi = new THREE.HemisphereLight(0xbcd3e8, 0x20262c, 0.85);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xfff2d8, 2.1);
sun.position.set(38, 52, 24);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -180;
sun.shadow.camera.right = 180;
sun.shadow.camera.top = 180;
sun.shadow.camera.bottom = -180;
sun.shadow.camera.far = 500;
sun.shadow.bias = -0.0004;
scene.add(sun);

const fill = new THREE.DirectionalLight(0x9fb8d8, 0.45);
fill.position.set(-30, 20, -35);
scene.add(fill);

function makeGroundTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#232a31';
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = '#333d46';
  g.lineWidth = 2;
  g.strokeRect(1, 1, 254, 254);
  g.strokeStyle = '#2c343d';
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(128, 0);
  g.lineTo(128, 256);
  g.moveTo(0, 128);
  g.lineTo(256, 128);
  g.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(180, 180);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(WORLD_HALF * 2, WORLD_HALF * 2),
  new THREE.MeshStandardMaterial({
    map: makeGroundTexture(),
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.0
  })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

// Big transparent cube that contains the whole arena: 900x900x900.
const arenaHeight = 900;
const arenaGeo = new THREE.BoxGeometry(WORLD_HALF * 2, arenaHeight, WORLD_HALF * 2);
const arenaMat = new THREE.MeshBasicMaterial({
  color: 0x7fb4d8,
  transparent: true,
  opacity: 0.05,
  side: THREE.BackSide,
  depthWrite: false
});
const arena = new THREE.Mesh(arenaGeo, arenaMat);
arena.position.y = arenaHeight / 2;
scene.add(arena);

const arenaEdges = new THREE.LineSegments(
  new THREE.EdgesGeometry(arenaGeo),
  new THREE.LineBasicMaterial({ color: 0x8fb8d8 })
);
arenaEdges.position.copy(arena.position);
scene.add(arenaEdges);

// Outer walls: solid, red, lethal to touch. Their inner faces sit exactly
// on the clamp limit so what you see is what kills you.
const outerWallMat = new THREE.MeshStandardMaterial({
  color: 0x7d4a4a,
  emissive: 0x241010,
  emissiveIntensity: 0.6,
  roughness: 0.75,
  metalness: 0.1
});
const outerWallLen = WALL_LIMIT * 2 + 4;
for (const sz of [-1, 1]) {
  const wall = new THREE.Mesh(new THREE.BoxGeometry(outerWallLen, arenaHeight, 2), outerWallMat);
  wall.position.set(0, arenaHeight / 2, sz * (WALL_LIMIT + 1));
  wall.receiveShadow = true;
  scene.add(wall);
}
for (const sx of [-1, 1]) {
  const wall = new THREE.Mesh(new THREE.BoxGeometry(2, arenaHeight, outerWallLen), outerWallMat);
  wall.position.set(sx * (WALL_LIMIT + 1), arenaHeight / 2, 0);
  wall.receiveShadow = true;
  scene.add(wall);
}

// Corner pillars on the gray box help drivers judge distance and speed.
const pillarGeo = new THREE.BoxGeometry(1.6, GRAY_H, 1.6);
const pillarMat = new THREE.MeshStandardMaterial({ color: 0x394654, roughness: 0.8, metalness: 0.1 });
for (const sx of [-1, 1]) {
  for (const sz of [-1, 1]) {
    const pillar = new THREE.Mesh(pillarGeo, pillarMat);
    pillar.position.set(sx * (GRAY_HALF - 1), GRAY_H / 2, sz * (GRAY_HALF - 1));
    pillar.castShadow = true;
    pillar.receiveShadow = true;
    scene.add(pillar);
  }
}

// Gray inner box walls: closed on all four sides, solid from the ground
// up to 100 m. The only way out is flying over the top.
const graySegs = [];
for (const s of [-1, 1]) {
  graySegs.push({ minX: -GRAY_HALF, maxX: GRAY_HALF, minZ: s * GRAY_HALF - 1, maxZ: s * GRAY_HALF + 1 });
  graySegs.push({ minX: s * GRAY_HALF - 1, maxX: s * GRAY_HALF + 1, minZ: -GRAY_HALF, maxZ: GRAY_HALF });
}
const grayWallMat = new THREE.MeshStandardMaterial({ color: 0x6b7480, roughness: 0.85, metalness: 0.05 });
for (const s of graySegs) {
  const wall = new THREE.Mesh(
    new THREE.BoxGeometry(s.maxX - s.minX, GRAY_H, s.maxZ - s.minZ),
    grayWallMat
  );
  wall.position.set((s.minX + s.maxX) / 2, GRAY_H / 2, (s.minZ + s.maxZ) / 2);
  wall.receiveShadow = true;
  scene.add(wall);
}

// Gray box collision: push the car out along the shallowest axis.
function collideGrayWalls() {
  if (carState.pos.y > GRAY_H - 0.25) {
    return false;
  }
  for (const s of graySegs) {
    if (carState.pos.x > s.minX - 1 && carState.pos.x < s.maxX + 1 &&
        carState.pos.z > s.minZ - 1 && carState.pos.z < s.maxZ + 1) {
      const pushLeft = carState.pos.x - (s.minX - 1);
      const pushRight = (s.maxX + 1) - carState.pos.x;
      const pushNear = carState.pos.z - (s.minZ - 1);
      const pushFar = (s.maxZ + 1) - carState.pos.z;
      const minPush = Math.min(pushLeft, pushRight, pushNear, pushFar);
      if (minPush === pushNear) {
        carState.pos.z = s.minZ - 1;
      } else if (minPush === pushFar) {
        carState.pos.z = s.maxZ + 1;
      } else if (minPush === pushLeft) {
        carState.pos.x = s.minX - 1;
      } else {
        carState.pos.x = s.maxX + 1;
      }
      return true;
    }
  }
  return false;
}

// Ground height under the car: ramp slope, wall top, or flat ground.
function groundHeightAt(x, z) {
  if (Math.abs(x) <= WALL_X_HALF && z >= WALL_Z - WALL_THICK / 2 && z <= WALL_Z + WALL_THICK / 2) {
    return WALL_H;
  }
  if (Math.abs(x) <= RAMP_X_HALF && z >= RAMP_Z_TOP && z <= RAMP_Z_LOW) {
    return RAMP_H * (RAMP_Z_LOW - z) / (RAMP_Z_LOW - RAMP_Z_TOP);
  }
  return 0;
}

function makeStripeTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#f2f4f6';
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#c93a2e';
  for (let i = -128; i < 256; i += 32) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i + 16, 0);
    g.lineTo(i + 16 - 128, 128);
    g.lineTo(i - 128, 128);
    g.closePath();
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// Striped wall across the middle of the arena.
const midWall = new THREE.Mesh(
  new THREE.BoxGeometry(WALL_X_HALF * 2, WALL_H, WALL_THICK),
  new THREE.MeshStandardMaterial({ map: makeStripeTexture(), roughness: 0.6, metalness: 0.05 })
);
midWall.position.set(0, WALL_H / 2, WALL_Z);
midWall.castShadow = true;
midWall.receiveShadow = true;
scene.add(midWall);
const midWallEdges = new THREE.LineSegments(
  new THREE.EdgesGeometry(midWall.geometry),
  new THREE.LineBasicMaterial({ color: 0x101418 })
);
midWallEdges.position.copy(midWall.position);
scene.add(midWallEdges);

// Wedge ramp before the wall: driving up it with speed launches the car.
const rampLen = Math.hypot(RAMP_Z_LOW - RAMP_Z_TOP, RAMP_H);
const ramp = new THREE.Mesh(
  new THREE.BoxGeometry(RAMP_X_HALF * 2, 0.3, rampLen),
  new THREE.MeshStandardMaterial({ color: 0x3d6a8a, roughness: 0.6, metalness: 0.1 })
);
ramp.position.set(0, RAMP_H / 2 - 0.15, (RAMP_Z_LOW + RAMP_Z_TOP) / 2);
ramp.rotation.x = Math.atan2(RAMP_H, RAMP_Z_LOW - RAMP_Z_TOP);
ramp.castShadow = true;
ramp.receiveShadow = true;
scene.add(ramp);

// Player car built from boxes, cylinders and emissive lights.
const car = new THREE.Group();
// Yaw-first rotation order, kept from the pitching prototype.
car.rotation.order = 'YXZ';
const carBodyMat = new THREE.MeshStandardMaterial({ color: 0xc93a2e, roughness: 0.42, metalness: 0.15 });
const carDarkMat = new THREE.MeshStandardMaterial({ color: 0x1c2a38, roughness: 0.25, metalness: 0.55 });
const tyreMat = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.9, metalness: 0.0 });

const body = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.6, 4.0), carBodyMat);
body.position.y = 0.68;
body.castShadow = true;
car.add(body);

const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.55, 1.9), carDarkMat);
cabin.position.set(0, 1.22, 0.25);
cabin.castShadow = true;
car.add(cabin);

const nose = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.34, 0.7), carBodyMat);
nose.position.set(0, 0.56, -2.15);
nose.castShadow = true;
car.add(nose);

const headMat = new THREE.MeshStandardMaterial({
  color: 0xfff2c0,
  emissive: 0xffe9a0,
  emissiveIntensity: 1.6
});
for (const sx of [-1, 1]) {
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.18, 0.12), headMat);
  lamp.position.set(sx * 0.68, 0.66, -2.51);
  car.add(lamp);
}

const tailMat = new THREE.MeshStandardMaterial({
  color: 0x7a1010,
  emissive: 0xff2a2a,
  emissiveIntensity: 1.0
});
for (const sx of [-1, 1]) {
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.12), tailMat);
  lamp.position.set(sx * 0.68, 0.72, 2.01);
  car.add(lamp);
}

// Lift rockets: four drone thrusters on the car corners blowing down.
// The nozzles stay hidden until every shop upgrade is maxed; the flames
// burn while flying.
const nozzleMat = new THREE.MeshStandardMaterial({ color: 0x3a3f45, roughness: 0.4, metalness: 0.7 });
const flameMat = new THREE.MeshBasicMaterial({ color: 0xff9a2a });
const rocketNozzles = [];
const rocketFlames = [];
for (const sx of [-1, 1]) {
  for (const sz of [-1, 1]) {
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 0.35, 12), nozzleMat);
    nozzle.position.set(sx * 1.0, 0.5, sz * 1.6);
    nozzle.visible = false;
    car.add(nozzle);
    rocketNozzles.push(nozzle);
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.8, 10), flameMat);
    flame.rotation.x = Math.PI;
    flame.position.set(sx * 1.0, 0.0, sz * 1.6);
    flame.visible = false;
    car.add(flame);
    rocketFlames.push(flame);
  }
}

const wheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.36, 20);
wheelGeo.rotateZ(Math.PI / 2);
const wheels = [];
const frontPivots = [];
// Front axle (steered) sits on the nose side, -Z, which is the travel
// direction at heading 0. Each front wheel spins inside its own steer
// pivot so spinning and steering never fight on one Euler.
const wheelPositions = [
  [-1.08, 0.42, -1.35, true],
  [1.08, 0.42, -1.35, true],
  [-1.08, 0.42, 1.35, false],
  [1.08, 0.42, 1.35, false]
];
for (const [x, y, z, steered] of wheelPositions) {
  if (steered) {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, z);
    const wheel = new THREE.Mesh(wheelGeo, tyreMat);
    wheel.castShadow = true;
    pivot.add(wheel);
    car.add(pivot);
    wheels.push(wheel);
    frontPivots.push(pivot);
  } else {
    const wheel = new THREE.Mesh(wheelGeo, tyreMat);
    wheel.position.set(x, y, z);
    wheel.castShadow = true;
    car.add(wheel);
    wheels.push(wheel);
  }
}
scene.add(car);

// Target cubes: orange ground cubes worth 1 point, blue air cubes worth
// 2 points, green high cubes worth 5 points.
const cubeGeo = new THREE.BoxGeometry(CUBE_SIZE, CUBE_SIZE, CUBE_SIZE);
const cubeMat = new THREE.MeshStandardMaterial({
  color: 0xffb020,
  emissive: 0xff8c00,
  emissiveIntensity: 0.75,
  roughness: 0.32,
  metalness: 0.05
});
const airCubeMat = new THREE.MeshStandardMaterial({
  color: 0x35c4ff,
  emissive: 0x1a8cff,
  emissiveIntensity: 0.85,
  roughness: 0.3,
  metalness: 0.05
});
const highCubeMat = new THREE.MeshStandardMaterial({
  color: 0x2ae06a,
  emissive: 0x0da844,
  emissiveIntensity: 0.9,
  roughness: 0.28,
  metalness: 0.1
});
const cubeEdgeMat = new THREE.LineBasicMaterial({ color: 0x5a3400 });
// White finish cube far outside the box: touching it wins the game.
const FINISH_X = 250;
const FINISH_Z = 0;
const finishCube = new THREE.Mesh(
  new THREE.BoxGeometry(4, 4, 4),
  new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xffffff,
    emissiveIntensity: 0.55,
    roughness: 0.3,
    metalness: 0.0
  })
);
finishCube.position.set(FINISH_X, 2, FINISH_Z);
finishCube.castShadow = true;
scene.add(finishCube);
const finishEdges = new THREE.LineSegments(
  new THREE.EdgesGeometry(finishCube.geometry),
  new THREE.LineBasicMaterial({ color: 0x666666 })
);
finishEdges.position.copy(finishCube.position);
scene.add(finishEdges);
const airCubeEdgeMat = new THREE.LineBasicMaterial({ color: 0x0b3a55 });
const highCubeEdgeMat = new THREE.LineBasicMaterial({ color: 0x0a4a24 });
const targets = [];

function randomArenaPos(minDistFromCar) {
  for (let tries = 0; tries < 40; tries++) {
    const x = (Math.random() * 2 - 1) * (GRAY_HALF - 4);
    const z = (Math.random() * 2 - 1) * (GRAY_HALF - 4);
    const dx = x - carState.pos.x;
    const dz = z - carState.pos.z;
    if (Math.hypot(dx, dz) >= minDistFromCar) {
      return { x, z };
    }
  }
  return { x: 20, z: 20 };
}

function cubeBaseMat(kind) {
  if (kind === 'air') {
    return airCubeMat;
  }
  if (kind === 'high') {
    return highCubeMat;
  }
  return cubeMat;
}

function cubePoints(kind) {
  if (kind === 'high') {
    return 5;
  }
  if (kind === 'air') {
    return 2;
  }
  return 1;
}

function cubeEdge(kind) {
  if (kind === 'air') {
    return airCubeEdgeMat;
  }
  if (kind === 'high') {
    return highCubeEdgeMat;
  }
  return cubeEdgeMat;
}

function cubeHomeY(kind) {
  if (kind === 'air') {
    return AIR_CUBE_Y;
  }
  if (kind === 'high') {
    return HIGH_CUBE_Y;
  }
  return CUBE_SIZE / 2 + 0.35;
}

function placeTarget(mesh, kind) {
  const p = randomArenaPos(14);
  // Keep cubes out of the wall and off the ramp so every cube stays
  // reachable and visible.
  const inWall = Math.abs(p.x) < WALL_X_HALF + 2.5 && p.z > WALL_Z - 3 && p.z < WALL_Z + 3;
  const onRamp = Math.abs(p.x) < RAMP_X_HALF + 1.5 && p.z > RAMP_Z_TOP - 1.5 && p.z < RAMP_Z_LOW + 1.5;
  const inGray = (Math.abs(Math.abs(p.x) - GRAY_HALF) < 2.5 && Math.abs(p.z) < GRAY_HALF + 1) ||
    (Math.abs(Math.abs(p.z) - GRAY_HALF) < 2.5 && Math.abs(p.x) < GRAY_HALF + 1);
  if (inGray) {
    p.x = (p.x >= 0 ? 1 : -1) * (GRAY_HALF + 5 + Math.random() * 10);
  }
  if (inWall || onRamp) {
    p.x = (p.x >= 0 ? 1 : -1) * (WALL_X_HALF + 4 + Math.random() * 10);
  }
  mesh.position.set(p.x, cubeHomeY(kind), p.z);
  mesh.rotation.set(0.3, Math.random() * Math.PI, 0.15);
  mesh.castShadow = true;
}

function spawnTarget(existing, kind) {
  const mesh = existing || new THREE.Mesh(cubeGeo, cubeBaseMat(kind).clone());
  mesh.userData.kind = kind;
  mesh.userData.points = cubePoints(kind);
  placeTarget(mesh, kind);
  if (!existing) {
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(cubeGeo), cubeEdge(kind));
    mesh.add(edges);
    scene.add(mesh);
    targets.push(mesh);
  }
  return mesh;
}

// Car state: pos.y is the jump height above the ground, heading 0 faces -Z.
const carState = {
  pos: new THREE.Vector3(0, 0, 0),
  heading: 0,
  speed: 0,
  steer: 0,
  vy: 0,
  grounded: true,
  canDoubleJump: false,
  lastWallHit: -10,
  rocketSpeed: 0,
  fellFromRocket: false
};
// A wall jump pays only when the wall was never touched on that approach.
let touchedWall = false;

for (let i = 0; i < GROUND_CUBE_COUNT; i++) {
  spawnTarget(null, 'ground');
}
for (let i = 0; i < AIR_CUBE_COUNT; i++) {
  spawnTarget(null, 'air');
}
for (let i = 0; i < HIGH_CUBE_COUNT; i++) {
  spawnTarget(null, 'high');
}

// Keyboard and touch input.
const input = { up: false, down: false, left: false, right: false, rocket: false, orbit: false };

function setKey(code, down) {
  if (code === 'KeyW' || code === 'ArrowUp') {
    input.up = down;
  } else if (code === 'KeyS' || code === 'ArrowDown' || code === 'ControlLeft' || code === 'ControlRight') {
    input.down = down;
  } else if (code === 'KeyA' || code === 'ArrowLeft') {
    input.left = down;
  } else if (code === 'KeyD' || code === 'ArrowRight') {
    input.right = down;
  } else if (code === 'ShiftLeft' || code === 'ShiftRight') {
    input.rocket = down;
  } else if (code === 'KeyC') {
    input.orbit = down;
  }
}

function jumpMult() {
  return 1 + 0.25 * upgrades.jump;
}

function speedMult() {
  return 1 + 0.15 * upgrades.speed;
}

function handlingMult() {
  return 1 + 0.2 * upgrades.handling;
}

function tryJump() {
  if (gameOver || shopOpen || rocketFlying) {
    return;
  }
  if (carState.grounded) {
    carState.vy = JUMP_SPEED * jumpMult();
    carState.grounded = false;
    carState.canDoubleJump = true;
  } else if (carState.canDoubleJump) {
    carState.vy = DOUBLE_JUMP_SPEED * jumpMult();
    carState.canDoubleJump = false;
  }
}

window.addEventListener('keydown', (event) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ControlLeft', 'ControlRight', 'F2', 'ShiftLeft', 'ShiftRight'].includes(event.code)) {
    event.preventDefault();
  }
  if (!event.repeat) {
    cheatBuf.push(event.code);
    if (cheatBuf.length > CHEAT_CODE.length) {
      cheatBuf.shift();
    }
    if (cheatBuf.length === CHEAT_CODE.length && cheatBuf.every((code, i) => code === CHEAT_CODE[i])) {
      cheatBuf.length = 0;
      activateCheat();
    }
  }
  if (event.code === 'Space') {
    if (!event.repeat) {
      hideStartCard();
      ensureAudio();
      tryJump();
    }
    return;
  }
  if (event.code === 'KeyR') {
    event.preventDefault();
    fullReset();
    return;
  }
  if (event.code === 'Enter') {
    hideStartCard();
    ensureAudio();
    if (!gameOver) {
      toggleShop();
    }
    return;
  }
  if (event.code === 'Escape') {
    if (shopOpen) {
      toggleShop();
    }
    return;
  }
  if (shopOpen && ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'].includes(event.code)) {
    if (!event.repeat) {
      if (event.code === 'Digit1') {
        buyUpgrade('jump');
      } else if (event.code === 'Digit2') {
        buyUpgrade('speed');
      } else if (event.code === 'Digit3') {
        buyUpgrade('handling');
      } else if (event.code === 'Digit4') {
        buyRepair();
      } else {
        buyFuel();
      }
    }
    return;
  }
  if (shopOpen || gameOver) {
    return;
  }
  if (!event.repeat && (event.code === 'ShiftLeft' || event.code === 'ShiftRight')) {
    if (!rocketsUnlocked) {
      flyHint('Rockets locked: max out Jump, Speed and Steering in the shop.');
    } else if (rocketFuel <= 0 && !rocketFlying) {
      flyHint('No fuel: buy rocket fuel in the shop (press 5).');
    }
  }
  setKey(event.code, true);
  hideStartCard();
});
window.addEventListener('keyup', (event) => {
  setKey(event.code, false);
});

// Touch buttons support multi-touch: every finger is tracked by pointerId,
// so gas and steering (or jump) can be held at the same time. A control
// stays active until every finger pressing it is released.
const touchHolds = { up: new Set(), down: new Set(), left: new Set(), right: new Set(), rocket: new Set() };

function bindTouch(id, name) {
  const el = document.getElementById(id);
  const holds = touchHolds[name];
  const on = (event) => {
    event.preventDefault();
    try {
      el.setPointerCapture(event.pointerId);
    } catch (err) {
      // Pointer capture is best effort.
    }
    holds.add(event.pointerId);
    input[name] = true;
    hideStartCard();
    ensureAudio();
  };
  const off = (event) => {
    event.preventDefault();
    holds.delete(event.pointerId);
    if (holds.size === 0) {
      input[name] = false;
    }
  };
  el.addEventListener('pointerdown', on);
  el.addEventListener('pointerup', off);
  el.addEventListener('pointercancel', off);
  el.addEventListener('pointerleave', off);
  el.addEventListener('lostpointercapture', off);
  el.addEventListener('contextmenu', (event) => {
    event.preventDefault();
  });
}
bindTouch('t-up', 'up');
bindTouch('t-down', 'down');
bindTouch('t-left', 'left');
bindTouch('t-right', 'right');
bindTouch('t-rocket', 'rocket');

const jumpBtn = document.getElementById('t-jump');
if (jumpBtn) {
  jumpBtn.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    hideStartCard();
    ensureAudio();
    tryJump();
  });
}

function resetCar() {
  carState.pos.set(0, 0, 8);
  carState.heading = 0;
  carState.speed = 0;
  carState.steer = 0;
  carState.vy = 0;
  carState.grounded = true;
  carState.canDoubleJump = false;
  carState.lastWallHit = -10;
}
resetCar();

// HUD, shop and game over state.
const scoreEl = document.getElementById('score');
const cubesEl = document.getElementById('cubes');
const speedEl = document.getElementById('speed');
const altEl = document.getElementById('alt');
const damageEl = document.getElementById('damage');
const fuelEl = document.getElementById('fuel');
const startCard = document.getElementById('start-card');
const startBtn = document.getElementById('start-btn');
const damageFlash = document.getElementById('damage-flash');
const shopCard = document.getElementById('shop-card');
const shopScoreEl = document.getElementById('shop-score');
const gameoverCard = document.getElementById('gameover-card');
const gameoverTitle = document.getElementById('gameover-title');
const gameoverText = document.getElementById('gameover-text');
const finalScoreEl = document.getElementById('final-score');
const restartBtn = document.getElementById('restart-btn');
const shopBtn = document.getElementById('shop-btn');
let score = 0;
let damage = 0;
let started = false;
let gameOver = false;
let shopOpen = false;
let elapsed = 0;
let flashLevel = 0;
const upgrades = { jump: 0, speed: 0, handling: 0 };

function hideStartCard() {
  if (!started) {
    started = true;
    startCard.style.display = 'none';
  }
  ensureAudio();
}
startBtn.addEventListener('click', () => {
  hideStartCard();
});

function updateDamageHud() {
  damageEl.textContent = Math.floor(damage) + ' / ' + MAX_DAMAGE;
  if (damage >= 60) {
    damageEl.classList.add('danger');
  } else {
    damageEl.classList.remove('danger');
  }
}

let lastFuelShown = '';
function updateFuelHud() {
  const text = rocketsUnlocked ? Math.floor(rocketFuel) + ' units' : 'locked';
  if (text !== lastFuelShown) {
    lastFuelShown = text;
    fuelEl.textContent = text;
  }
}

function levelPips(level) {
  let pips = '';
  for (let i = 0; i < UPGRADE_MAX_LEVEL; i++) {
    pips += i < level ? '●' : '○';
  }
  return pips + ' ' + level + '/' + UPGRADE_MAX_LEVEL;
}

function renderShop() {
  shopScoreEl.textContent = String(score);
  const rows = [
    ['jump', 'shop-jump-level', 'buy-jump'],
    ['speed', 'shop-speed-level', 'buy-speed'],
    ['handling', 'shop-handling-level', 'buy-handling']
  ];
  for (const [name, levelId, btnId] of rows) {
    const levelEl = document.getElementById(levelId);
    const btn = document.getElementById(btnId);
    const level = upgrades[name];
    const costs = UPGRADE_DEFS[name].costs;
    levelEl.textContent = levelPips(level);
    if (level >= UPGRADE_MAX_LEVEL) {
      btn.textContent = 'Max';
      btn.disabled = true;
    } else {
      const cost = costs[level];
      btn.textContent = 'Buy (' + cost + ')';
      btn.disabled = score < cost;
    }
  }
  const repairLevelEl = document.getElementById('shop-repair-level');
  const repairBtn = document.getElementById('buy-repair');
  repairLevelEl.textContent = 'Damage now: ' + Math.floor(damage) + ' / ' + MAX_DAMAGE;
  if (damage <= 0) {
    repairBtn.textContent = 'No damage';
    repairBtn.disabled = true;
  } else {
    repairBtn.textContent = 'Repair (' + REPAIR_COST + ')';
    repairBtn.disabled = score < REPAIR_COST;
  }
  const fuelLevelEl = document.getElementById('shop-fuel-level');
  const fuelBtn = document.getElementById('buy-fuel');
  if (!rocketsUnlocked) {
    fuelLevelEl.textContent = 'Locked: max out Jump, Speed and Steering.';
    fuelBtn.textContent = 'Locked';
    fuelBtn.disabled = true;
  } else {
    fuelLevelEl.textContent = 'Fuel now: ' + Math.floor(rocketFuel) + ' units. Drains while flying.';
    fuelBtn.textContent = 'Fuel +' + FUEL_PACK + ' (' + FUEL_PRICE + ')';
    fuelBtn.disabled = score < FUEL_PRICE;
  }
}

function toggleShop() {
  shopOpen = !shopOpen;
  shopCard.hidden = !shopOpen;
  if (shopOpen) {
    renderShop();
  }
}

function buyUpgrade(name) {
  if (!shopOpen || gameOver) {
    return;
  }
  const level = upgrades[name];
  if (level >= UPGRADE_MAX_LEVEL) {
    return;
  }
  const cost = UPGRADE_DEFS[name].costs[level];
  if (score < cost) {
    return;
  }
  score -= cost;
  upgrades[name] = level + 1;
  scoreEl.textContent = String(score);
  playPickup(2);
  renderShop();
  checkRocketUnlock();
}

function checkRocketUnlock() {
  if (rocketsUnlocked) {
    return;
  }
  if (upgrades.jump < UPGRADE_MAX_LEVEL || upgrades.speed < UPGRADE_MAX_LEVEL || upgrades.handling < UPGRADE_MAX_LEVEL) {
    return;
  }
  rocketsUnlocked = true;
  updateRocketVisuals();
  updateFuelHud();
  playPickup(5);
  showToast('Lift rockets unlocked: hold Shift to rise like a drone.');
  if (shopOpen) {
    renderShop();
  }
}

function buyFuel() {
  if (!shopOpen || gameOver || !rocketsUnlocked) {
    return;
  }
  if (score < FUEL_PRICE) {
    return;
  }
  score -= FUEL_PRICE;
  rocketFuel += FUEL_PACK;
  scoreEl.textContent = String(score);
  updateFuelHud();
  playPickup(1);
  renderShop();
}

function buyRepair() {
  if (!shopOpen || gameOver) {
    return;
  }
  if (damage <= 0) {
    return;
  }
  if (score < REPAIR_COST) {
    return;
  }
  score -= REPAIR_COST;
  damage = 0;
  scoreEl.textContent = String(score);
  updateDamageHud();
  playPickup(1);
  renderShop();
}

let toastTimer = null;

function showToast(message) {
  const toast = document.getElementById('cheat-toast');
  toast.textContent = message;
  toast.hidden = false;
  if (toastTimer !== null) {
    clearTimeout(toastTimer);
  }
  toastTimer = setTimeout(() => {
    toast.hidden = true;
    toastTimer = null;
  }, 2500);
}

let lastFlyHint = -10;

function flyHint(message) {
  if (elapsed - lastFlyHint < 3) {
    return;
  }
  lastFlyHint = elapsed;
  showToast(message);
}

function activateCheat() {
  ensureAudio();
  score += CHEAT_POINTS;
  scoreEl.textContent = String(score);
  if (shopOpen) {
    renderShop();
  }
  if (gameOver) {
    finalScoreEl.textContent = String(score);
  }
  playPickup(5);
  showToast('Cheat mode: +1000 points');
}

document.getElementById('buy-jump').addEventListener('click', () => buyUpgrade('jump'));
document.getElementById('buy-speed').addEventListener('click', () => buyUpgrade('speed'));
document.getElementById('buy-handling').addEventListener('click', () => buyUpgrade('handling'));
document.getElementById('buy-repair').addEventListener('click', () => buyRepair());
document.getElementById('buy-fuel').addEventListener('click', () => buyFuel());
document.getElementById('shop-close').addEventListener('click', () => toggleShop());
shopBtn.addEventListener('click', () => {
  hideStartCard();
  ensureAudio();
  if (!gameOver) {
    toggleShop();
  }
});

function triggerGameOver() {
  gameOver = true;
  carState.speed = 0;
  carState.rocketSpeed = 0;
  rocketFlying = false;
  for (const flame of rocketFlames) {
    flame.visible = false;
  }
  if (shopOpen) {
    toggleShop();
  }
  finalScoreEl.textContent = String(score);
  gameoverCard.hidden = false;
}

// Clearing the striped wall above its top pays 10 points, once per crossing.
function awardWallJump() {
  if (gameOver || shopOpen) {
    return;
  }
  score += 10;
  scoreEl.textContent = String(score);
  playPickup(3);
  showToast('Wall cleared +10 points');
  if (shopOpen) {
    renderShop();
  }
}

function winGame() {
  if (gameOver) {
    return;
  }
  ensureAudio();
  playPickup(5);
  gameOver = true;
  carState.speed = 0;
  carState.rocketSpeed = 0;
  rocketFlying = false;
  for (const flame of rocketFlames) {
    flame.visible = false;
  }
  if (shopOpen) {
    toggleShop();
  }
  gameoverTitle.textContent = 'You win!';
  gameoverText.textContent = 'You touched the white cube outside the box.';
  finalScoreEl.textContent = String(score);
  gameoverCard.hidden = false;
}

function fullReset() {
  score = 0;
  damage = 0;
  gameOver = false;
  upgrades.jump = 0;
  upgrades.speed = 0;
  upgrades.handling = 0;
  rocketsUnlocked = false;
  rocketFlying = false;
  rocketFuel = 0;
  carState.rocketSpeed = 0;
  carState.fellFromRocket = false;
  touchedWall = false;
  camOrbit = 0;
  carState.lastWallHit = -10;
  flashLevel = 0;
  damageFlash.hidden = true;
  damageFlash.style.opacity = '0';
  gameoverTitle.textContent = 'Game over';
  gameoverText.textContent = 'The car is wrecked.';
  gameoverCard.hidden = true;
  if (shopOpen) {
    toggleShop();
  }
  scoreEl.textContent = '0';
  updateDamageHud();
  updateRocketVisuals();
  updateFuelHud();
  resetCar();
  for (const mesh of targets) {
    placeTarget(mesh, mesh.userData.kind);
  }
  renderShop();
}
restartBtn.addEventListener('click', () => {
  fullReset();
});

// Small synthesized pickup sound, created on first gesture.
let audioCtx = null;
function ensureAudio() {
  if (audioCtx) {
    return;
  }
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) {
      audioCtx = new Ctx();
    }
  } catch (err) {
    audioCtx = null;
  }
}

function playPickup(points) {
  if (!audioCtx) {
    return;
  }
  let base = 620;
  if (points >= 5) {
    base = 1020;
  } else if (points >= 2) {
    base = 820;
  }
  try {
    const t = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(base, t);
    osc.frequency.exponentialRampToValueAtTime(base + 360, t + 0.1);
    gain.gain.setValueAtTime(0.12, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + 0.18);
  } catch (err) {
    // Audio is best effort for the prototype.
  }
}

function playCrash() {
  if (!audioCtx || gameOver) {
    return;
  }
  try {
    const t = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(55, t + 0.22);
    gain.gain.setValueAtTime(0.2, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + 0.26);
  } catch (err) {
    // Audio is best effort for the prototype.
  }
}

function applyWallDamage(impactSpeed) {
  if (gameOver || impactSpeed <= 3) {
    return;
  }
  if (elapsed - carState.lastWallHit < DAMAGE_COOLDOWN) {
    return;
  }
  carState.lastWallHit = elapsed;
  const hit = Math.min(25, 3 + (impactSpeed - 3) * 1.2);
  damage = Math.min(MAX_DAMAGE, damage + hit);
  updateDamageHud();
  flashLevel = reducedMotion ? 0.25 : 0.5;
  damageFlash.hidden = false;
  damageFlash.style.opacity = String(flashLevel);
  playCrash();
  if (damage >= MAX_DAMAGE) {
    triggerGameOver();
  }
}

// The outer walls are lethal: any touch wrecks the car on the spot.
function crushCar() {
  if (gameOver) {
    return;
  }
  damage = MAX_DAMAGE;
  updateDamageHud();
  flashLevel = reducedMotion ? 0.25 : 0.5;
  damageFlash.hidden = false;
  damageFlash.style.opacity = String(flashLevel);
  playCrash();
  triggerGameOver();
}

// Striped mid wall pushback: out along the shallowest axis, so the car
// always bounces back to the side it came from, on the ground and in flight.
function pushOutOfMidWall() {
  const pushLeft = carState.pos.x - (-WALL_X_HALF - 1);
  const pushRight = (WALL_X_HALF + 1) - carState.pos.x;
  const pushNear = carState.pos.z - (WALL_Z - WALL_THICK / 2 - 1);
  const pushFar = (WALL_Z + WALL_THICK / 2 + 1) - carState.pos.z;
  const minPush = Math.min(pushLeft, pushRight, pushNear, pushFar);
  if (minPush === pushNear) {
    carState.pos.z = WALL_Z - WALL_THICK / 2 - 1;
  } else if (minPush === pushFar) {
    carState.pos.z = WALL_Z + WALL_THICK / 2 + 1;
  } else if (minPush === pushLeft) {
    carState.pos.x = -WALL_X_HALF - 1;
  } else {
    carState.pos.x = WALL_X_HALF + 1;
  }
}

function updateRocketVisuals() {
  for (const nozzle of rocketNozzles) {
    nozzle.visible = rocketsUnlocked;
  }
}

function startRocketFlight() {
  rocketFlying = true;
  carState.grounded = false;
  carState.vy = 0;
  // Take off in place: no forward kick, the car rises straight up while
  // Shift is held. A small lift keeps a ground takeoff from landing instantly.
  carState.rocketSpeed = Math.max(carState.speed, 0);
  carState.speed = 0;
  carState.fellFromRocket = false;
  const groundY = groundHeightAt(carState.pos.x, carState.pos.z);
  if (carState.pos.y <= groundY + 0.1) {
    carState.pos.y = groundY + 0.5;
  }
}

function landRocket(touchdown) {
  const mult = speedMult();
  rocketFlying = false;
  carState.speed = Math.max(-8 * mult, Math.min(22 * mult, carState.rocketSpeed));
  carState.rocketSpeed = 0;
  carState.vy = 0;
  for (const flame of rocketFlames) {
    flame.visible = false;
  }
  if (touchdown) {
    carState.pos.y = groundHeightAt(carState.pos.x, carState.pos.z);
    carState.grounded = true;
    carState.fellFromRocket = false;
  } else {
    // Dropped out of flight mid-air: fall back to the ground. The landing
    // hurts if the fall is fast; jumps never set this flag.
    carState.grounded = false;
    carState.canDoubleJump = false;
    carState.fellFromRocket = true;
  }
}

function updateRocketFlight(dt) {
  rocketFuel = Math.max(0, rocketFuel - FUEL_DRAIN * dt);
  updateFuelHud();
  if (!input.rocket || rocketFuel <= 0) {
    if (rocketFuel <= 0 && input.rocket) {
      showToast('Out of fuel: buy rocket fuel in the shop (press 5).');
    }
    landRocket(false);
    return;
  }

  const steerRate = handlingMult();
  const speedFactor = Math.min(1, Math.abs(carState.rocketSpeed) / 8);
  const targetSteer = (input.left ? 1 : 0) - (input.right ? 1 : 0);
  carState.steer += (targetSteer - carState.steer) * Math.min(1, dt * 10 * steerRate);

  if (input.up) {
    carState.rocketSpeed += ROCKET_ACCEL * dt;
  } else if (input.down) {
    carState.rocketSpeed -= ROCKET_ACCEL * dt;
  }
  carState.rocketSpeed = Math.max(-ROCKET_REVERSE, Math.min(ROCKET_MAX_SPEED, carState.rocketSpeed));
  if (Math.abs(carState.rocketSpeed) > 0.1) {
    const dir = carState.rocketSpeed >= 0 ? 1 : -1;
    carState.heading += carState.steer * 2.1 * steerRate * speedFactor * dt * dir;
  }

  const fx = -Math.sin(carState.heading);
  const fz = -Math.cos(carState.heading);
  const prevFlightZ = carState.pos.z;
  carState.pos.x += fx * carState.rocketSpeed * dt;
  carState.pos.z += fz * carState.rocketSpeed * dt;
  if (Math.abs(carState.pos.z - WALL_Z) > 6) {
    touchedWall = false;
  }
  if (!touchedWall && (prevFlightZ - WALL_Z) * (carState.pos.z - WALL_Z) < 0 &&
      Math.abs(carState.pos.x) <= WALL_X_HALF + 1 && carState.pos.y >= WALL_H - 0.25) {
    awardWallJump();
  }
  // Drone lift: holding Shift climbs straight up, releasing it drops.
  carState.pos.y += CLIMB_SPEED * dt;
  if (carState.pos.y > FLY_CEIL) {
    carState.pos.y = FLY_CEIL;
  }

  // Flying above the mid wall passes over it; below the top it blocks.
  const inMidX = carState.pos.x > -WALL_X_HALF - 1 && carState.pos.x < WALL_X_HALF + 1;
  const inMidZ = carState.pos.z > WALL_Z - WALL_THICK / 2 - 1 && carState.pos.z < WALL_Z + WALL_THICK / 2 + 1;
  if (inMidX && inMidZ && carState.pos.y < WALL_H - 0.25) {
    landRocket(false);
    pushOutOfMidWall();
    touchedWall = true;
    applyWallDamage(Math.abs(carState.speed));
    return;
  }

  // Gray box walls block flight below 300 m; above, the car passes over.
  if (collideGrayWalls()) {
    landRocket(false);
    applyWallDamage(Math.abs(carState.speed));
    return;
  }

  // Outer walls are solid in flight too: touching one wrecks the car.
  let hitOuter = false;
  if (carState.pos.x > WALL_LIMIT) {
    carState.pos.x = WALL_LIMIT;
    hitOuter = true;
  } else if (carState.pos.x < -WALL_LIMIT) {
    carState.pos.x = -WALL_LIMIT;
    hitOuter = true;
  }
  if (carState.pos.z > WALL_LIMIT) {
    carState.pos.z = WALL_LIMIT;
    hitOuter = true;
  } else if (carState.pos.z < -WALL_LIMIT) {
    carState.pos.z = -WALL_LIMIT;
    hitOuter = true;
  }
  if (hitOuter) {
    crushCar();
    return;
  }

  const groundY = groundHeightAt(carState.pos.x, carState.pos.z);
  if (carState.pos.y <= groundY) {
    landRocket(true);
    return;
  }

  car.position.copy(carState.pos);
  car.rotation.y = carState.heading;
  car.rotation.x = 0;
  car.rotation.z = 0;
  for (const flame of rocketFlames) {
    flame.visible = true;
    flame.scale.set(1, 0.8 + Math.random() * 0.5, 1);
  }
  for (const wheel of wheels) {
    wheel.rotation.x -= (carState.rocketSpeed / 0.42) * dt;
  }
  for (const pivot of frontPivots) {
    pivot.rotation.y = carState.steer * 0.42;
  }
}

function updateCar(dt) {
  if (!rocketFlying && rocketsUnlocked && input.rocket && rocketFuel > 0) {
    startRocketFlight();
  }
  if (rocketFlying) {
    updateRocketFlight(dt);
    return;
  }
  const mult = speedMult();
  const maxForward = 22 * mult;
  const maxReverse = 8 * mult;
  const accel = 14 * mult;
  const brakeForce = 26;
  const drag = 1.6;

  if (!carState.grounded && !rocketFlying) {
    // Airborne without rockets: the gas and brake do nothing, the car
    // keeps its momentum with a light air drag.
    if (carState.speed > 0) {
      carState.speed = Math.max(0, carState.speed - drag * dt);
    } else {
      carState.speed = Math.min(0, carState.speed + drag * dt);
    }
  } else if (input.up) {
    carState.speed += accel * dt;
  } else if (input.down) {
    if (carState.speed > 0.5) {
      carState.speed -= brakeForce * dt;
    } else {
      carState.speed -= accel * 0.7 * dt;
    }
  } else {
    if (carState.speed > 0) {
      carState.speed = Math.max(0, carState.speed - drag * dt * 3);
    } else {
      carState.speed = Math.min(0, carState.speed + drag * dt * 3);
    }
  }
  carState.speed = Math.max(-maxReverse, Math.min(maxForward, carState.speed));

  const steerRate = handlingMult();
  const speedFactor = Math.min(1, Math.abs(carState.speed) / 8);
  const targetSteer = (input.left ? 1 : 0) - (input.right ? 1 : 0);
  carState.steer += (targetSteer - carState.steer) * Math.min(1, dt * 10 * steerRate);

  // No steering while airborne: the heading only changes after landing.
  if (carState.grounded && Math.abs(carState.speed) > 0.1) {
    const dir = carState.speed >= 0 ? 1 : -1;
    carState.heading += carState.steer * 2.1 * steerRate * speedFactor * dt * dir;
  }

  const fx = -Math.sin(carState.heading);
  const fz = -Math.cos(carState.heading);
  const prevZ = carState.pos.z;
  carState.pos.x += fx * carState.speed * dt;
  carState.pos.z += fz * carState.speed * dt;

  // Striped mid wall: hitting its side below the top damages the car and
  // stops it; flying above the top passes over it.
  const impactSpeed = Math.abs(carState.speed);
  const inMidX = carState.pos.x > -WALL_X_HALF - 1 && carState.pos.x < WALL_X_HALF + 1;
  const inMidZ = carState.pos.z > WALL_Z - WALL_THICK / 2 - 1 && carState.pos.z < WALL_Z + WALL_THICK / 2 + 1;
  if (inMidX && inMidZ && carState.pos.y < WALL_H - 0.25) {
    pushOutOfMidWall();
    touchedWall = true;
    carState.speed *= 0.4;
    applyWallDamage(impactSpeed);
  }
  if (Math.abs(carState.pos.z - WALL_Z) > 6) {
    touchedWall = false;
  }
  if (!touchedWall && (prevZ - WALL_Z) * (carState.pos.z - WALL_Z) < 0 &&
      Math.abs(carState.pos.x) <= WALL_X_HALF + 1 && carState.pos.y >= WALL_H - 0.25) {
    awardWallJump();
  }

  if (collideGrayWalls()) {
    const graySpeed = Math.abs(carState.speed);
    carState.speed *= 0.4;
    applyWallDamage(graySpeed);
  }

  let hitWall = false;
  if (carState.pos.x > WALL_LIMIT) {
    carState.pos.x = WALL_LIMIT;
    carState.speed *= 0.6;
    hitWall = true;
  } else if (carState.pos.x < -WALL_LIMIT) {
    carState.pos.x = -WALL_LIMIT;
    carState.speed *= 0.6;
    hitWall = true;
  }
  if (carState.pos.z > WALL_LIMIT) {
    carState.pos.z = WALL_LIMIT;
    carState.speed *= 0.6;
    hitWall = true;
  } else if (carState.pos.z < -WALL_LIMIT) {
    carState.pos.z = -WALL_LIMIT;
    carState.speed *= 0.6;
    hitWall = true;
  }
  if (hitWall) {
    crushCar();
  }

  if (carState.grounded) {
    const groundY = groundHeightAt(carState.pos.x, carState.pos.z);
    const crossedRampTop = prevZ >= RAMP_Z_TOP && carState.pos.z < RAMP_Z_TOP
      && Math.abs(carState.pos.x) <= RAMP_X_HALF + 0.5 && Math.abs(carState.speed) > 2;
    if (crossedRampTop) {
      // Drove off the top of the ramp: launch upward, faster run-up
      // means a higher and longer flight over the wall.
      carState.grounded = false;
      carState.vy = Math.min(LAUNCH_MAX, Math.abs(carState.speed) * LAUNCH_FACTOR);
      carState.canDoubleJump = true;
    } else if (groundY < carState.pos.y - 0.35) {
      // Drove off a high edge (wall top): fall, do not snap down.
      carState.grounded = false;
      carState.vy = 0;
      carState.canDoubleJump = true;
    } else {
      carState.pos.y = groundY;
      carState.vy = 0;
    }
  } else {
    carState.vy -= GRAVITY * dt;
    carState.pos.y += carState.vy * dt;
    const groundY = groundHeightAt(carState.pos.x, carState.pos.z);
    if (carState.pos.y <= groundY) {
      const fallSpeed = -carState.vy;
      carState.pos.y = groundY;
      carState.vy = 0;
      carState.grounded = true;
      carState.canDoubleJump = false;
      // Slamming into the ground after rocket flight damages the car.
      // Plain jumps never set the flag, so they never hurt.
      if (carState.fellFromRocket && fallSpeed > SLAM_MIN) {
        applyWallDamage(3 + (fallSpeed - SLAM_MIN));
      }
      carState.fellFromRocket = false;
    }
  }

  car.position.copy(carState.pos);
  car.rotation.y = carState.heading;
  const lean = reducedMotion ? 0 : carState.steer * Math.min(1, Math.abs(carState.speed) / 20) * 0.06;
  car.rotation.z = lean;
  car.rotation.x = reducedMotion ? 0 : Math.max(-0.03, Math.min(0.03, -carState.speed * 0.0006));

  for (const wheel of wheels) {
    wheel.rotation.x -= (carState.speed / 0.42) * dt;
  }
  for (const pivot of frontPivots) {
    pivot.rotation.y = carState.steer * 0.42;
  }
}

function updateTargets(time, dt) {
  const carCenterY = carState.pos.y + 1.0;
  for (const mesh of targets) {
    mesh.rotation.y += dt * 1.2;
    if (mesh.userData.kind === 'ground') {
      mesh.position.y = CUBE_SIZE / 2 + 0.35 + Math.sin(time * 2.2 + mesh.position.x) * 0.15;
    } else {
      mesh.position.y = cubeHomeY(mesh.userData.kind) + Math.sin(time * 2.2 + mesh.position.x) * 0.25;
    }
  }

  for (const mesh of targets) {
    const dx = mesh.position.x - carState.pos.x;
    const dy = mesh.position.y - carCenterY;
    const dz = mesh.position.z - carState.pos.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist < 3.0) {
      score += mesh.userData.points;
      scoreEl.textContent = String(score);
      playPickup(mesh.userData.points);
      placeTarget(mesh, mesh.userData.kind);
    }
  }
  cubesEl.textContent = String(targets.length);
  const kmh = Math.abs(rocketFlying ? carState.rocketSpeed : carState.speed) * 3.6;
  speedEl.textContent = Math.round(kmh) + ' km/h';
  altEl.textContent = Math.round(carState.pos.y) + ' m';
  finishCube.rotation.y += dt * 0.8;
  finishEdges.rotation.y += dt * 0.8;
  const fdx = FINISH_X - carState.pos.x;
  const fdy = 2 - (carState.pos.y + 1.0);
  const fdz = FINISH_Z - carState.pos.z;
  if (Math.sqrt(fdx * fdx + fdy * fdy + fdz * fdz) < 4.5) {
    winGame();
  }
}

const camPos = new THREE.Vector3(0, 5, 12);
// Free orbit offset: hold C and steer to look around the car. As soon as
// the car moves, the offset eases back and the camera sits behind again.
let camOrbit = 0;
function updateCamera(dt) {
  const effSpeed = rocketFlying ? carState.rocketSpeed : carState.speed;
  if (Math.abs(effSpeed) > 1) {
    camOrbit += (0 - camOrbit) * Math.min(1, 6 * dt);
  } else if (input.orbit && !shopOpen && !gameOver) {
    if (input.left) {
      camOrbit += 1.8 * dt;
    }
    if (input.right) {
      camOrbit -= 1.8 * dt;
    }
  }
  const camAngle = carState.heading + camOrbit;
  const cfx = -Math.sin(camAngle);
  const cfz = -Math.cos(camAngle);
  const fx = -Math.sin(carState.heading);
  const fz = -Math.cos(carState.heading);
  const desired = new THREE.Vector3(
    carState.pos.x - cfx * 9.5,
    (reducedMotion ? 7.5 : 4.4) + carState.pos.y,
    carState.pos.z - cfz * 9.5
  );
  const look = new THREE.Vector3(
    carState.pos.x + fx * 6,
    1.0 + carState.pos.y,
    carState.pos.z + fz * 6
  );
  const k = reducedMotion ? 2.5 : (rocketFlying ? 8 : 5.0);
  camPos.lerp(desired, Math.min(1, k * dt));
  camera.position.copy(camPos);
  camera.lookAt(look);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

let lastTime = performance.now();
function frame(now) {
  let dt = (now - lastTime) / 1000;
  lastTime = now;
  if (dt > 0.05) {
    dt = 0.05;
  }
  try {
    if (!shopOpen && !gameOver) {
      elapsed += dt;
      updateCar(dt);
      updateTargets(now / 1000, dt);
      updateCamera(dt);
    }
    if (flashLevel > 0) {
      flashLevel = Math.max(0, flashLevel - dt * 1.2);
      if (flashLevel <= 0) {
        damageFlash.hidden = true;
        damageFlash.style.opacity = '0';
      } else {
        damageFlash.style.opacity = String(flashLevel);
      }
    }
    renderer.render(scene, camera);
  } catch (err) {
    showError('Frame: ' + (err && err.message ? err.message : err));
  } finally {
    requestAnimationFrame(frame);
  }
}
updateDamageHud();
requestAnimationFrame(frame);

