import * as THREE from "three";
import { TrackballControls } from "three/addons/controls/TrackballControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { stickersToFacelet, solutionToMoves, homeFaceLetter, compensationMoves } from "./bridge.js";

// ---- config ----
const MOVE_TIME_MS = 220;
const SHUFFLE_MOVE_TIME_MS = 60;
const SHUFFLE_MOVES = 25;
const DRAG_THRESHOLD = 0.12;
const COLORS = {
  posX: 0xc41e3a,
  negX: 0xff5800,
  posY: 0xffffff,
  negY: 0xffd500,
  posZ: 0x009b48,
  negZ: 0x0046ad
};

// ---- helpers ----
function showError(message) {
  const box = document.getElementById("error");
  box.hidden = false;
  box.textContent += message + "\n";
}

window.addEventListener("error", (event) => {
  showError("Error: " + event.message);
});
window.addEventListener("unhandledrejection", (event) => {
  showError("Error: " + String(event.reason));
});

function roundedAxis(vec) {
  const out = vec.clone();
  out.x = Math.round(out.x);
  out.y = Math.round(out.y);
  out.z = Math.round(out.z);
  return out;
}

function axisVector(index) {
  if (index === 0) {
    return new THREE.Vector3(1, 0, 0);
  }
  if (index === 1) {
    return new THREE.Vector3(0, 1, 0);
  }
  return new THREE.Vector3(0, 0, 1);
}

// ---- renderer and scene ----
const container = document.getElementById("scene");
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.85;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x61676e);

const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
camera.position.set(5.2, 4.2, 6.4);

const controls = new TrackballControls(camera, renderer.domElement);
controls.rotateSpeed = 2.5;
controls.staticMoving = false;
controls.dynamicDampingFactor = 0.15;
controls.minDistance = 5;
controls.maxDistance = 16;
controls.target.set(0, 0, 0);

const homeView = {
  pos: new THREE.Vector3(),
  target: new THREE.Vector3()
};

function rememberView() {
  homeView.pos.copy(camera.position);
  homeView.target.copy(controls.target);
}

function resetView() {
  camera.position.copy(homeView.pos);
  controls.target.copy(homeView.target);
  camera.up.set(0, 1, 0);
  camera.lookAt(controls.target);
  controls.update();
}

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

const ambient = new THREE.AmbientLight(0xffffff, 0.65);
scene.add(ambient);
const key = new THREE.DirectionalLight(0xffffff, 0.7);
key.position.copy(camera.position);
scene.add(key);
const fill = new THREE.DirectionalLight(0xffffff, 0.2);
fill.position.set(-6, -2, -4);
scene.add(fill);

// ---- content: cube in center ----
const cubeGroup = new THREE.Group();
scene.add(cubeGroup);

const cubies = [];
let cubeSize = 3;
let pinkMode = false;
const PINK_HEX = 0xff69b4;
const baseGeometry = new THREE.BoxGeometry(1, 1, 1);
const baseMaterial = new THREE.MeshStandardMaterial({
  color: 0x111111,
  roughness: 0.7,
  metalness: 0.05,
  envMapIntensity: 0.3
});
const stickerGeometry = new THREE.PlaneGeometry(0.9, 0.9);

function stickerMaterial(colorHex) {
  return new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.6,
    metalness: 0.0,
    envMapIntensity: 0.35
  });
}

function addSticker(group, normal, colorHex) {
  const mesh = new THREE.Mesh(stickerGeometry, stickerMaterial(pinkMode ? PINK_HEX : colorHex));
  mesh.position.copy(normal).multiplyScalar(0.503);
  mesh.lookAt(normal.clone().multiplyScalar(2));
  mesh.userData.isSticker = true;
  mesh.userData.homeNormal = normal.clone();
  mesh.userData.colorHex = colorHex;
  group.add(mesh);
  return mesh;
}

function fitCamera() {
  const dist = 4.5 + cubeSize * 1.6;
  const dir = camera.position.clone().sub(controls.target);
  if (dir.lengthSq() < 1e-6) {
    dir.set(5.2, 4.2, 6.4);
  }
  dir.normalize().multiplyScalar(dist);
  camera.position.copy(controls.target).add(dir);
  rememberView();
  controls.minDistance = 3 + cubeSize;
  controls.maxDistance = 10 + cubeSize * 3;
}

function clearCube() {
  for (const c of cubies.slice()) {
    if (c.parent) {
      c.parent.remove(c);
    }
  }
  cubies.length = 0;
}

function buildCube(n) {
  cubeSize = n;
  clearCube();
  const h = (n - 1) / 2;
  for (let ix = 0; ix < n; ix++) {
    for (let iy = 0; iy < n; iy++) {
      for (let iz = 0; iz < n; iz++) {
        const x = ix - h;
        const y = iy - h;
        const z = iz - h;
        if (x === 0 && y === 0 && z === 0) {
          continue;
        }
        const group = new THREE.Group();
        group.position.set(x, y, z);
        const base = new THREE.Mesh(baseGeometry, baseMaterial);
        base.userData.isBase = true;
        group.add(base);
        if (x === h) {
          addSticker(group, new THREE.Vector3(1, 0, 0), COLORS.posX);
        }
        if (x === -h) {
          addSticker(group, new THREE.Vector3(-1, 0, 0), COLORS.negX);
        }
        if (y === h) {
          addSticker(group, new THREE.Vector3(0, 1, 0), COLORS.posY);
        }
        if (y === -h) {
          addSticker(group, new THREE.Vector3(0, -1, 0), COLORS.negY);
        }
        if (z === h) {
          addSticker(group, new THREE.Vector3(0, 0, 1), COLORS.posZ);
        }
        if (z === -h) {
          addSticker(group, new THREE.Vector3(0, 0, -1), COLORS.negZ);
        }
        group.userData.home = new THREE.Vector3(x, y, z);
        cubeGroup.add(group);
        cubies.push(group);
      }
    }
  }
  fitCamera();
}

buildCube(3);

// ---- state ----
const moveQueue = [];
let activeMove = null;
let moveCount = 0;
let shuffling = false;
const pivot = new THREE.Group();
scene.add(pivot);
pivot.visible = false;

const statusEl = document.getElementById("status");
const movesEl = document.getElementById("moves");
const shuffleBtn = document.getElementById("btn-shuffle");
const solveBtn = document.getElementById("btn-solve");
const viewBtn = document.getElementById("btn-view");
viewBtn.addEventListener("click", resetView);

const bannerEl = document.getElementById("solved-banner");
let bannerTimer = null;

function hideBanner() {
  bannerEl.hidden = true;
  if (bannerTimer !== null) {
    clearTimeout(bannerTimer);
    bannerTimer = null;
  }
}

function showBanner() {
  const n = moveCount;
  bannerEl.textContent = n > 0 ? "Solved in " + n + " moves!" : "Solved!";
  bannerEl.hidden = false;
  if (bannerTimer !== null) {
    clearTimeout(bannerTimer);
  }
  bannerTimer = setTimeout(hideBanner, 1000);
}

bannerEl.addEventListener("click", hideBanner);

let ctrlHeld = false;
let savedView = null;
let peekView = null;
let shiftDown = false;

function peekBack() {
  savedView = camera.position.clone();
  peekView = controls.target.clone().multiplyScalar(2).sub(savedView);
  camera.position.copy(peekView);
  controls.update();
}

function endPeek() {
  if (savedView && peekView && camera.position.distanceTo(peekView) < 0.05) {
    camera.position.copy(savedView);
    controls.update();
  }
  savedView = null;
  peekView = null;
}

window.addEventListener("keydown", (event) => {
  if (event.key === "Control" && !event.repeat && !ctrlHeld) {
    ctrlHeld = true;
    peekBack();
  }
  if (event.key === "Shift") {
    shiftDown = true;
  }
});

window.addEventListener("keyup", (event) => {
  if (event.key === "Control" && ctrlHeld) {
    ctrlHeld = false;
    endPeek();
  }
  if (event.key === "Shift") {
    shiftDown = false;
  }
});

window.addEventListener("keydown", (event) => {
  if (event.code === "Space" && !event.repeat) {
    event.preventDefault();
    resetView();
  }
});

window.addEventListener("blur", () => {
  if (ctrlHeld) {
    ctrlHeld = false;
    endPeek();
  }
  shiftDown = false;
});

function applyStickerColors() {
  for (const cubie of cubies) {
    for (const child of cubie.children) {
      if (child.userData.isSticker) {
        child.material.color.setHex(pinkMode ? PINK_HEX : child.userData.colorHex);
      }
    }
  }
}

const pinkBtn = document.getElementById("btn-pink");
pinkBtn.addEventListener("click", () => {
  pinkMode = !pinkMode;
  pinkBtn.classList.toggle("on", pinkMode);
  applyStickerColors();
  checkSolved();
});
const resetBtn = document.getElementById("btn-reset");
const movesBtn = document.getElementById("btn-moves");
const sizeBtns = Array.from(document.querySelectorAll("#size-row button"));

movesBtn.addEventListener("click", () => {
  if (isBusy() || shuffling || solving) {
    return;
  }
  setMoves(0);
});

function setStatus(text) {
  statusEl.textContent = text;
}

function setMoves(count) {
  moveCount = count;
  movesEl.textContent = "Moves: " + count;
}

const BG_NORMAL = 0x61676e;
const BG_SOLVED = 0x5f8f6a;

function setBackground(solved) {
  scene.background.set(solved ? BG_SOLVED : BG_NORMAL);
  document.body.style.background = solved ? "#5f8f6a" : "#61676e";
}

function snapCubie(cubie) {
  cubie.position.set(
    Math.round(cubie.position.x * 2) / 2,
    Math.round(cubie.position.y * 2) / 2,
    Math.round(cubie.position.z * 2) / 2
  );
  const e = new THREE.Euler().setFromQuaternion(cubie.quaternion, "XYZ");
  e.x = Math.round(e.x / (Math.PI / 2)) * (Math.PI / 2);
  e.y = Math.round(e.y / (Math.PI / 2)) * (Math.PI / 2);
  e.z = Math.round(e.z / (Math.PI / 2)) * (Math.PI / 2);
  cubie.quaternion.setFromEuler(e);
  cubie.updateMatrix();
}

function startNextMove(now) {
  if (activeMove || moveQueue.length === 0) {
    return;
  }
  const move = moveQueue.shift();
  const axis = move.axis;
  const layer = move.layer;
  const selected = cubies.filter((c) => Math.abs(c.position.getComponent(axis) - layer) < 0.05);
  pivot.rotation.set(0, 0, 0);
  pivot.updateMatrixWorld(true);
  pivot.visible = true;
  for (const c of selected) {
    pivot.attach(c);
  }
  activeMove = {
    axis: axis,
    layer: layer,
    dir: move.dir,
    selected: selected,
    start: now,
    duration: move.duration
  };
  if (move.duration === 0) {
    finishActiveMove();
  }
}

function finishActiveMove() {
  if (!activeMove) {
    return;
  }
  const axisName = activeMove.axis === 0 ? "x" : activeMove.axis === 1 ? "y" : "z";
  pivot.rotation.set(0, 0, 0);
  pivot.rotation[axisName] = activeMove.dir * (Math.PI / 2);
  pivot.updateMatrixWorld(true);
  for (const c of activeMove.selected) {
    cubeGroup.attach(c);
    snapCubie(c);
  }
  pivot.visible = false;
  activeMove = null;
  if (!shuffling) {
    setMoves(moveCount + 1);
  }
  if (moveQueue.length === 0) {
    updateButtons();
    checkSolved();
    if (shuffling) {
      shuffling = false;
      updateButtons();
    }
  }
}

function enqueueMove(axis, layer, dir, duration) {
  hideBanner();
  moveQueue.push({ axis: axis, layer: layer, dir: dir, duration: duration });
}

function isBusy() {
  return activeMove !== null || moveQueue.length > 0;
}

function easeInOut(t) {
  if (t < 0.5) {
    return 2 * t * t;
  }
  return 1 - Math.pow(-2 * t + 2, 2) / 2;
}

function updateButtons() {
  const busy = isBusy() || shuffling || solving;
  shuffleBtn.disabled = busy;
  resetBtn.disabled = busy && !shuffling;
  movesBtn.disabled = busy;
  solveBtn.disabled = busy || cubeSize !== 3;
  for (const b of sizeBtns) {
    const n = parseInt(b.dataset.size, 10);
    b.classList.toggle("sel", n === cubeSize);
    b.disabled = busy || n === cubeSize;
  }
}

function checkSolved() {
  if (pinkMode) {
    setStatus("Solved");
    setBackground(true);
    return true;
  }
  const dirs = [
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(-1, 0, 0),
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(0, -1, 0),
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(0, 0, -1)
  ];
  for (const dir of dirs) {
    let want = null;
    for (const cubie of cubies) {
      for (const child of cubie.children) {
        if (!child.userData.isSticker) {
          continue;
        }
        const world = child.userData.homeNormal.clone().applyQuaternion(cubie.quaternion);
        const r = roundedAxis(world);
        if (r.equals(dir)) {
          if (want === null) {
            want = child.userData.colorHex;
          } else if (want !== child.userData.colorHex) {
            setStatus("Not solved");
            setBackground(false);
            return false;
          }
        }
      }
    }
  }
  const wasSolved = statusEl.textContent === "Solved";
  setStatus("Solved");
  setBackground(true);
  if (!wasSolved && moveCount > 0) {
    showBanner();
  }
  return true;
}

function doShuffle() {
  if (isBusy()) {
    return;
  }
  shuffling = true;
  hideBanner();
  setMoves(0);
  setStatus("Shuffling...");
  setBackground(false);
  updateButtons();
  let prevKey = "";
  const turns = Math.max(SHUFFLE_MOVES, cubeSize * cubeSize * 3);
  for (let i = 0; i < turns; i++) {
    const axis = Math.floor(Math.random() * 3);
    const layer = Math.floor(Math.random() * cubeSize) - (cubeSize - 1) / 2;
    let dir = Math.random() < 0.5 ? 1 : -1;
    const keyNow = axis + ":" + layer;
    if (keyNow === prevKey) {
      dir = -dir;
    }
    prevKey = keyNow;
    enqueueMove(axis, layer, dir, SHUFFLE_MOVE_TIME_MS);
  }
}

function doReset() {
  hideBanner();
  pinkMode = false;
  pinkBtn.classList.remove("on");
  applyStickerColors();
  moveQueue.length = 0;
  if (activeMove) {
    for (const c of activeMove.selected) {
      cubeGroup.attach(c);
    }
    activeMove = null;
    pivot.visible = false;
  }
  for (const cubie of cubies) {
    if (cubie.parent !== cubeGroup) {
      cubeGroup.attach(cubie);
    }
  }
  for (const cubie of cubies) {
    cubie.position.copy(cubie.userData.home);
    cubie.quaternion.identity();
    cubie.updateMatrix();
  }
  pivot.rotation.set(0, 0, 0);
  shuffling = false;
  setMoves(0);
  setStatus("Solved");
  setBackground(true);
  updateButtons();
}

shuffleBtn.addEventListener("click", doShuffle);
resetBtn.addEventListener("click", doReset);

let solverReady = false;
let solving = false;

async function doSolve() {
  if (isBusy() || solving || cubeSize !== 3) {
    return;
  }
  if (checkSolved()) {
    return;
  }
  if (pinkMode) {
    pinkMode = false;
    pinkBtn.classList.remove("on");
    applyStickerColors();
  }
  solving = true;
  setStatus("Solving...");
  updateButtons();
  try {
    await new Promise((r) => setTimeout(r, 30));
    if (!solverReady) {
      Cube.initSolver();
      solverReady = true;
    }
    const items = [];
    for (const cubie of cubies) {
      for (const child of cubie.children) {
        if (!child.userData.isSticker) {
          continue;
        }
        const w = child.userData.homeNormal.clone().applyQuaternion(cubie.quaternion);
        items.push({
          p: [Math.round(cubie.position.x), Math.round(cubie.position.y), Math.round(cubie.position.z)],
          n: [Math.round(w.x), Math.round(w.y), Math.round(w.z)],
          f: homeFaceLetter(child.userData.homeNormal.x, child.userData.homeNormal.y, child.userData.homeNormal.z)
        });
      }
    }
    const facelet = stickersToFacelet(items);
    const moves = solutionToMoves(Cube.fromString(facelet).solve());
    for (const m of moves) {
      enqueueMove(m.axis, m.layer, m.dir, MOVE_TIME_MS);
    }
    for (const m of compensationMoves(facelet)) {
      enqueueMove(m.axis, m.layer, m.dir, MOVE_TIME_MS);
    }
    if (moves.length === 0) {
      checkSolved();
    }
  } catch (err) {
    showError("Solve failed: " + (err && err.message ? err.message : String(err)));
    setStatus("Not solved");
  }
  solving = false;
  updateButtons();
}

solveBtn.addEventListener("click", doSolve);
for (const b of sizeBtns) {
  b.addEventListener("click", () => {
    if (isBusy()) {
      return;
    }
    const n = parseInt(b.dataset.size, 10);
    if (n === cubeSize) {
      return;
    }
    hideBanner();
    moveQueue.length = 0;
    pinkMode = false;
    pinkBtn.classList.remove("on");
    buildCube(n);
    setMoves(0);
    setStatus("Solved");
    setBackground(true);
    updateButtons();
    checkSolved();
  });
}

// ---- input: orbit outside cube, turn layers on cube ----
const raycaster = new THREE.Raycaster();
const pointerNdc = new THREE.Vector2();
let downOnCube = false;
let downData = null;
let dragDone = false;
let lastHoverCheck = 0;

function setNdc(event) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
}

function pickCube(event) {
  setNdc(event);
  raycaster.setFromCamera(pointerNdc, camera);
  const hits = raycaster.intersectObjects(cubies, true);
  if (hits.length === 0) {
    return null;
  }
  const hit = hits[0];
  let node = hit.object;
  while (node && !cubies.includes(node)) {
    node = node.parent;
  }
  if (!node) {
    return null;
  }
  const worldNormal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
  const normal = roundedAxis(worldNormal);
  return {
    cubie: node,
    point: hit.point.clone(),
    normal: normal,
    cubiePos: node.position.clone()
  };
}

function decideTurn(event) {
  setNdc(event);
  raycaster.setFromCamera(pointerNdc, camera);
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(downData.normal, downData.point);
  const current = new THREE.Vector3();
  if (raycaster.ray.intersectPlane(plane, current) === null) {
    return;
  }
  const delta = current.clone().sub(downData.point);
  if (delta.length() < DRAG_THRESHOLD) {
    return;
  }
  const axisVec = new THREE.Vector3().crossVectors(downData.normal, delta);
  const ax = Math.abs(axisVec.x);
  const ay = Math.abs(axisVec.y);
  const az = Math.abs(axisVec.z);
  let axis = 0;
  if (ay > ax && ay >= az) {
    axis = 1;
  } else if (az > ax && az > ay) {
    axis = 2;
  }
  const axisDir = axisVector(axis);
  const layer = Math.round(downData.cubiePos.getComponent(axis) * 2) / 2;
  const radial = downData.point.clone().sub(axisDir.clone().multiplyScalar(downData.point.dot(axisDir)));
  const tangent = new THREE.Vector3().crossVectors(axisDir, radial);
  const dir = tangent.dot(delta) >= 0 ? 1 : -1;
  enqueueMove(axis, layer, dir, MOVE_TIME_MS);
  if (shiftDown) {
    enqueueMove(axis, layer, dir, MOVE_TIME_MS);
  }
  updateButtons();
  dragDone = true;
}

renderer.domElement.addEventListener("pointerdown", (event) => {
  if (event.pointerType === "mouse" && event.button !== 0) {
    return;
  }
  if (isBusy()) {
    downOnCube = false;
    return;
  }
  const picked = pickCube(event);
  if (picked) {
    downOnCube = true;
    dragDone = false;
    downData = picked;
    controls.enabled = false;
    try {
      renderer.domElement.setPointerCapture(event.pointerId);
    } catch (err) {
      showError("Pointer capture failed: " + String(err));
    }
  } else {
    downOnCube = false;
    downData = null;
  }
});

renderer.domElement.addEventListener("pointermove", (event) => {
  if (downOnCube && downData && !dragDone) {
    decideTurn(event);
    return;
  }
  if (downOnCube) {
    return;
  }
  const now = performance.now();
  if (now - lastHoverCheck < 80) {
    return;
  }
  lastHoverCheck = now;
  if (isBusy()) {
    renderer.domElement.style.cursor = "default";
    return;
  }
  const picked = pickCube(event);
  if (picked) {
    renderer.domElement.style.cursor = "pointer";
  } else {
    renderer.domElement.style.cursor = "grab";
  }
});

function endDrag(event) {
  if (downOnCube) {
    downOnCube = false;
    downData = null;
    dragDone = false;
    controls.enabled = true;
  }
}

renderer.domElement.addEventListener("pointerup", endDrag);
renderer.domElement.addEventListener("pointercancel", endDrag);

// ---- resize, main loop, boot ----
function resize() {
  const w = container.clientWidth || window.innerWidth;
  const h = container.clientHeight || window.innerHeight - 140;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}

window.addEventListener("resize", resize);

function animate(now) {
  requestAnimationFrame(animate);
  startNextMove(now);
  if (activeMove) {
    const t = Math.min(1, Math.max(0, (now - activeMove.start) / activeMove.duration));
    const e = easeInOut(t);
    const axisName = activeMove.axis === 0 ? "x" : activeMove.axis === 1 ? "y" : "z";
    pivot.rotation.set(0, 0, 0);
    pivot.rotation[axisName] = activeMove.dir * e * (Math.PI / 2);
    if (t >= 1) {
      finishActiveMove();
    }
  }
  controls.update();
  key.position.copy(camera.position);
  renderer.render(scene, camera);
}

resize();
setMoves(0);
setStatus("Solved");
updateButtons();
checkSolved();
requestAnimationFrame(animate);


