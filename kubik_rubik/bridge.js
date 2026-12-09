// Pure mapping between cube sticker state and the Kociemba solver.
// No three.js here: callers pass plain data.
// World axes: +X right (R), -X left (L), +Y up (U), -Y down (D),
// +Z front (F), -Z back (B). Grid coordinates are integers.

const FACE_ORDER = ["U", "R", "F", "D", "L", "B"];

function faceSlot(face, px, py, pz) {
  if (face === "U") {
    return (pz + 1) * 3 + (px + 1);
  }
  if (face === "R") {
    return (1 - py) * 3 + (1 - pz);
  }
  if (face === "F") {
    return (1 - py) * 3 + (px + 1);
  }
  if (face === "D") {
    return (1 - pz) * 3 + (px + 1);
  }
  if (face === "L") {
    return (1 - py) * 3 + (pz + 1);
  }
  return (1 - py) * 3 + (1 - px);
}

export function homeFaceLetter(hx, hy, hz) {
  if (hx === 1) {
    return "R";
  }
  if (hx === -1) {
    return "L";
  }
  if (hy === 1) {
    return "U";
  }
  if (hy === -1) {
    return "D";
  }
  if (hz === 1) {
    return "F";
  }
  return "B";
}

// stickers: [{ p: [x, y, z] cubie grid position,
//              n: [x, y, z] sticker world normal (rounded ints),
//              f: home face letter ('U', 'R', 'F', 'D', 'L' or 'B') }]
// Returns the 54-char facelet string in U,R,F,D,L,B order.
export function stickersToFacelet(stickers) {
  const slots = {
    U: new Array(9),
    R: new Array(9),
    F: new Array(9),
    D: new Array(9),
    L: new Array(9),
    B: new Array(9)
  };
  for (const s of stickers) {
    const face = homeFaceLetter(s.n[0], s.n[1], s.n[2]);
    const idx = faceSlot(face, s.p[0], s.p[1], s.p[2]);
    slots[face][idx] = s.f;
  }
  let out = "";
  for (const face of FACE_ORDER) {
    for (let i = 0; i < 9; i++) {
      out += slots[face][i];
    }
  }
  return out;
}

// Solver moves use standard cube notation: clockwise looking at the face.
// Our dir is right-hand-rule positive about the +axis, so solver-clockwise
// is dir -1 on +axis faces and dir +1 on -axis faces.
const MOVE_BASE = {
  U: { axis: 1, layer: 1, dir: -1 },
  D: { axis: 1, layer: -1, dir: 1 },
  R: { axis: 0, layer: 1, dir: -1 },
  L: { axis: 0, layer: -1, dir: 1 },
  F: { axis: 2, layer: 1, dir: -1 },
  B: { axis: 2, layer: -1, dir: 1 }
};

// "U R' F2" -> [{ axis, layer, dir }], expanding '2' into two turns.
export function solutionToMoves(solution) {
  const moves = [];
  const tokens = solution.trim().split(/\s+/);
  for (const token of tokens) {
    if (!token) {
      continue;
    }
    const base = MOVE_BASE[token[0]];
    const suffix = token.slice(1);
    if (!base || (suffix !== "" && suffix !== "'" && suffix !== "2")) {
      throw new Error("Unknown move: " + token);
    }
    if (suffix === "'") {
      moves.push({ axis: base.axis, layer: base.layer, dir: -base.dir });
    } else if (suffix === "2") {
      moves.push({ axis: base.axis, layer: base.layer, dir: base.dir });
      moves.push({ axis: base.axis, layer: base.layer, dir: base.dir });
    } else {
      moves.push({ axis: base.axis, layer: base.layer, dir: base.dir });
    }
  }
  return moves;
}

// ---- whole-cube rotation compensation ----
// The solver only turns outer faces, so the centers never move. When the
// input centers are rotated, the solved cube ends up uniform but rotated.
// These helpers detect that rotation from the centers and break its inverse
// into whole-cube quarter turns (each expressed as three same-direction
// slice turns), which bring the cube back to the exact canonical state.

const CENTER_SLOTS = [4, 13, 22, 31, 40, 49];
const CENTER_DIRS = [
  [0, 1, 0], [1, 0, 0], [0, 0, 1],
  [0, -1, 0], [-1, 0, 0], [0, 0, -1]
];

function matKey(m) {
  return m[0].join(",") + ";" + m[1].join(",") + ";" + m[2].join(",");
}

function matMul(a, b) {
  const out = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      out[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
    }
  }
  return out;
}

function matDet(m) {
  return m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
    - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
    + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
}

function isRotation(m) {
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      if (!Number.isInteger(m[i][j]) || Math.abs(m[i][j]) > 1) {
        return false;
      }
    }
  }
  for (let i = 0; i < 3; i++) {
    let rowSum = 0;
    let colSum = 0;
    for (let j = 0; j < 3; j++) {
      rowSum += Math.abs(m[i][j]);
      colSum += Math.abs(m[j][i]);
    }
    if (rowSum !== 1 || colSum !== 1) {
      return false;
    }
  }
  return matDet(m) === 1;
}

// Rotation taking each home direction to the position of the cubie with
// that home face (read off the six centers), or null when the centers
// do not form a rotation.
export function detectRotation(facelet) {
  const at = {};
  for (let i = 0; i < 6; i++) {
    at[facelet[CENTER_SLOTS[i]]] = CENTER_DIRS[i];
  }
  for (const f of FACE_ORDER) {
    if (!at[f]) {
      return null;
    }
  }
  const cols = [at.R, at.U, at.F];
  const m = [
    [cols[0][0], cols[1][0], cols[2][0]],
    [cols[0][1], cols[1][1], cols[2][1]],
    [cols[0][2], cols[1][2], cols[2][2]]
  ];
  if (!isRotation(m)) {
    return null;
  }
  return m;
}

const QUARTER_TURNS = [
  { axis: 0, dir: 1, mat: [[1, 0, 0], [0, 0, -1], [0, 1, 0]] },
  { axis: 0, dir: -1, mat: [[1, 0, 0], [0, 0, 1], [0, -1, 0]] },
  { axis: 1, dir: 1, mat: [[0, 0, 1], [0, 1, 0], [-1, 0, 0]] },
  { axis: 1, dir: -1, mat: [[0, 0, -1], [0, 1, 0], [1, 0, 0]] },
  { axis: 2, dir: 1, mat: [[0, -1, 0], [1, 0, 0], [0, 0, 1]] },
  { axis: 2, dir: -1, mat: [[0, 1, 0], [-1, 0, 0], [0, 0, 1]] }
];

// Shortest whole-cube quarter-turn path from identity to target,
// or null when unreachable (cannot happen for rotations).
export function rotationToWholeTurns(target) {
  const ident = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const start = matKey(ident);
  const goal = matKey(target);
  if (start === goal) {
    return [];
  }
  const prev = {};
  prev[start] = null;
  const queue = [ident];
  while (queue.length > 0) {
    const cur = queue.shift();
    for (const t of QUARTER_TURNS) {
      const next = matMul(t.mat, cur);
      const key = matKey(next);
      if (prev[key] !== undefined) {
        continue;
      }
      prev[key] = { from: matKey(cur), turn: t };
      if (key === goal) {
        const path = [];
        let k = key;
        while (prev[k] !== null) {
          path.unshift({ axis: prev[k].turn.axis, dir: prev[k].turn.dir });
          k = prev[k].from;
        }
        return path;
      }
      queue.push(next);
    }
  }
  return null;
}

export function wholeTurnToSlices(axis, dir) {
  return [
    { axis: axis, layer: -1, dir: dir },
    { axis: axis, layer: 0, dir: dir },
    { axis: axis, layer: 1, dir: dir }
  ];
}

// Slice turns that undo the input's center rotation. Empty when the
// centers are already standard or do not form a rotation.
export function compensationMoves(facelet) {
  const r = detectRotation(facelet);
  if (!r) {
    return [];
  }
  const inv = [
    [r[0][0], r[1][0], r[2][0]],
    [r[0][1], r[1][1], r[2][1]],
    [r[0][2], r[1][2], r[2][2]]
  ];
  const turns = rotationToWholeTurns(inv);
  if (!turns) {
    return [];
  }
  const moves = [];
  for (const t of turns) {
    moves.push(...wholeTurnToSlices(t.axis, t.dir));
  }
  return moves;
}
