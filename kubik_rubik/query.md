# КУБИК РУБИК (Kubik Rubik)

Interactive 3D Rubik's cube that runs in a browser. The page title and the
in-game heading show `КУБИК РУБИК` (Serbian Cyrillic); every other text in
the project is English.

Stack: plain HTML/CSS/JS, three.js 0.160.0 loaded from CDN through an import
map. No build step, no dependencies to install. Served as static files:

- https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js
- https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/

## Files (folder `kubik_rubik`)

- `index.html`: entry, HUD (title, buttons, status, hint, signature footer)
  and the import map. Loads `index.css` and `index.js`.
- `index.js`: everything else (scene, cube, turns, input, status).
- `index.css`: gray theme plus the size-row, pink-on and signature styles.
- `query.md`: this file.

## Run

From the folder above `kubik_rubik`:

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory .
```

Open <http://127.0.0.1:8000/kubik_rubik/> in a browser.

## Scene

- `WebGLRenderer` with antialiasing, pixel ratio capped at 2, sRGB output,
  ACES tone mapping, exposure 0.85. Scene background gray `#61676e`.
- Camera: perspective, fov 42, near 0.1, far 100, start position
  (5.2, 4.2, 6.4), target (0, 0, 0).
- Lights: ambient white 0.65; key directional white 0.7 that copies the
  camera position every frame (visible faces stay evenly lit); fill
  directional white 0.2 from (-6, -2, -4). Environment: RoomEnvironment
  through PMREMGenerator.
- Materials are `MeshStandardMaterial`. Stickers: roughness 0.6,
  metalness 0, envMapIntensity 0.35. Black plastic: roughness 0.7,
  metalness 0.05, envMapIntensity 0.3.
- Camera control: TrackballControls, rotateSpeed 2.5, free rotation with
  no poles (orbiting continues past top and bottom), damping via
  `staticMoving = false` and `dynamicDampingFactor = 0.15`, zoom with the
  wheel. `minDistance`/`maxDistance` are set per cube size (see below).
- Initial camera distance for cube size N: `4.5 + N * 1.6`, keeping the
  current view direction; `minDistance = 3 + N`, `maxDistance = 10 + N * 3`.
  The fitted view is remembered as the home view.

## Cube model

- Sizes 2 to 7, default 3. Cubie spacing is 1.0 on every axis; grid
  coordinate for index `i` in `0..N-1` is `i - (N-1)/2` (halves for even N).
- Each cubie is a Group: a black box of size 1.0 plus one sticker plane per
  outward face (size 0.9, offset 0.503 from the cubie center). The middle
  cubie of odd sizes is skipped.
- Face colors: +X red 0xc41e3a, -X orange 0xff5800, +Y white 0xffffff,
  -Y yellow 0xffd500, +Z green 0x009b48, -Z blue 0x0046ad. Each sticker
  stores its home normal and home color for solved checks and pink mode.

## Turns

- A turn rotates one layer (any of the N slices, middle included) by 90
  degrees. Moving cubies are attached to a pivot Group, the pivot rotates
  0 to `dir * PI/2` over 220 ms with ease-in-out (shuffle turns use a
  faster 60 ms), then cubies are attached back and snapped (positions to
  halves, orientations to quarter turns).
- Turns queue up and play in order; the move counter rises per completed
  turn, except shuffle turns, which leave the counter at 0 so the next
  solving attempt counts from zero. While a queue is busy, face input and
  size buttons lock.

## Input

- Pointer down raycasts against the cubies. A miss leaves orbit enabled.
  A hit disables orbit and starts a face drag.
- Dragging projects the pointer ray onto the grabbed face plane. Past a
  0.12 threshold the layer is picked as follows: rotation axis is the
  dominant component of `normal x drag`; the layer is the grabbed cubie's
  coordinate on that axis; the sign matches the drag direction (tangent
  test). One drag is one turn.
- Holding Shift while the turn triggers doubles it (two queued 90-degree
  turns, 180 degrees total, counted as two moves).
- Hovering the cube shows a pointer cursor, otherwise a grab cursor.

## Camera extras

- Reset view button and the Space key restore the remembered home view:
  camera position, target, and the upright up vector (0, 1, 0), then lookAt
  plus controls update. Space uses preventDefault so it never scrolls or
  re-triggers a focused button.
- Hold Ctrl to peek behind: the camera jumps to the mirrored position
  (`2 * target - position`). Release returns to the pre-peek view, unless
  you orbited while peeking - then the new view stays.

## HUD and status

- Buttons: Shuffle, Reset, Reset moves, Reset view, Pink mode, and size
  buttons 2-7 (the current size is disabled and highlighted; all size
  buttons lock while busy). Reset moves zeroes the counter without
  touching the cube, so a solve can be measured in moves. Status line:
  `Solved` / `Not solved` plus `Moves: N`.
- Solving the cube shows a large `Solved in N moves!` banner over the
  scene; it hides after one second or when clicked. A new turn, shuffle,
  reset, or size change hides it at once.
- Hint line explains orbit, turns, Ctrl peek, Shift double turn, Pink mode
  and Space. Footer line `© 2026 Goran "CHUPCKO" Lazić · v1`, with CHUPCKO
  linking to https://chupcko.org/.
- Shuffle queues `max(25, 3 * N * N)` random layer turns. Reset restores
  every cubie home position and orientation, zeroes moves, exits pink mode.
  Changing size rebuilds the cube solved and also exits pink mode.
- Solved check: every face uniform in its sticker colors shows Solved,
  anything else shows Not solved. Background follows status: gray `#61676e`
  unsolved, greenish `#5f8f6a` solved (both the 3D scene and the page).
- Pink mode button toggles pink for the whole cube: all stickers hot pink 0xff69b4. Pink
  always counts as solved. New cubes built while pink is on get pink
  stickers; Reset and size change leave pink mode.

## Errors

Window errors and unhandled rejections show in a small on-page box.
Resize handling keeps the canvas fitted to its container.

## Solver (size 3 only)

Solving uses Herbert Kociemba's two-phase algorithm through the vendored
`lib/cube.js` and `lib/solve.js` files (cubejs 1.3.2, MIT license, see
`lib/LICENSE`). They load as classic scripts before the module, exposing a
global `Cube` with `Cube.initSolver()` and `cube.solve()`.
`bridge.js` maps between the two worlds without any 3D dependency:

- `stickersToFacelet(items)` turns sticker states
  (`{ p: grid position, n: world normal, f: home face letter }`, all plain
  integers) into the solver's 54-char facelet string in U,R,F,D,L,B order.
- `solutionToMoves(solution)` turns the solver's answer (tokens like `U`,
  `R'`, `F2`) into `{ axis, layer, dir }` turns, expanding `2` into two
  quarter turns.
- Run `node test-bridge.mjs` inside `kubik_rubik` for the mapping checks
  (canonical facelet, all 18 single moves, invalid tokens throw).

The Solve button (enabled only for size 3 when idle) exits pink mode,
skips already-solved cubes, shows `Solving...`, initializes the solver
once (a few seconds on first use), solves the current state only (no move
history is used), and enqueues the answer move by move through the normal
turn queue, so the cube visibly solves itself. The final turn triggers
the usual solved check and green background.

Middle-slice turns move centers as well as edges, exactly like a physical
cube (verified against the library's own M move). Face turns alone can
never move a center, so the solver's answer leaves a uniform cube whose
orientation may be rotated; compensationMoves detects that rotation from
the six centers and appends whole-cube turns (three same-direction slice
turns each) that finish at the exact canonical state.
