# DeGeGa — Descriptive Geometry Game

A browser game for practicing descriptive geometry.
A solid is drawn in projection, and the player constructs the required
result (a cross-section polygon, a segment, a point) using straightedge-style
tools only: join points, draw parallels, intersect lines.

By Goran "CHUPCKO" Lazic. No backend, no build step, no dependencies.
Static files served from `www/`.

## Quick start

```sh
cd www
python3 -m http.server 8000
```

Then open `http://localhost:8000` in a browser. Serve the `www/` folder
itself (not the repo root), because `problems.json` is fetched with a
relative path.

## How to play

The Help dialog in the game lists the same rules:

- Drag empty space or a line to pan, scroll to zoom, press Space to reset
  the view. Reset restores the authored camera; constructions are kept.
- Drag from one point to another to draw a segment between them.
  Point-to-point construction is drag-only; clicking two points just moves
  the selection.
- Double-click any edge, line, or segment to extend it into a full line
  (`display: 'segment'` flips to `'both'` in place).
- Click a line, then click a point to draw a new line through the point,
  parallel to the selected line. Order matters: point-then-line is ignored.
- Click a line, then click another line to create their real 3D
  intersection point. Parallels and skew (non-coplanar) pairs are rejected
  with a log message: lines that only appear to cross in the projection do
  not count. Clicking close to where two lines visually cross creates the
  intersection directly, without two separate clicks.
- Click a point to select it; click it again to deselect. Clicking empty
  space clears the selection. Clicking a hidden solid vertex reveals it
  (undoable), and the reveal alone can satisfy a point goal sitting exactly
  on that vertex.
- Ctrl+Z (or the Undo button) undoes the last step. Undo is snapshot-based:
  one snapshot per human-caused change, so a line plus its auto-found
  crossings revert together. The Reset button clears everything drawn and
  starts the current problem over from its pristine elements.
- "Reset all levels" (selection view header) asks for confirmation, then
  wipes all saved progress.

Solved constructions turn green (`#22c55e`): solution line pieces repaint on
top and goal fills appear over section loops and plane goals. A "Solved"
badge shows in the toolbar, and the problem list marks solved levels with a
`(solved)` suffix.

## Goal checking

Checking is geometric, not provenance-based: it does not matter *how* a
line was drawn, only where it runs in 3D (tolerance `EPSILON = 0.0001`).

- Point goal: satisfied by an enabled point at the goal coordinates — a
  constructed point, or an explicitly revealed hidden vertex.
- Segment goal: satisfied when some non-goal segment's infinite line passes
  through both endpoints. The drawn piece does not need to cover the span;
  the line counts.
- Plane goal: satisfied when every edge of the goal polygon (consecutive
  vertex pairs, wrapping around) is carried by some non-goal segment's
  infinite line.

Progress syncs on every mutation: solving saves, anything unsolved deletes
the stored entry.

## Levels (`www/problems.json`)

`{ "problems": [ ... ] }`, in menu order. Currently 118 levels: 7 authored
originals (numeric ids `1`–`7`: cube, pentagonal pyramid, square pyramid and
variants) plus 111 imported levels (`Pack_1`–`Pack_11`) carrying extra fields
`pack`, `pack_index`, `global_index`, `solid`, `hints`, and
`cameraHorizontalAngle` — none of which the game code reads. 4 imports also
carry `plane` + `goal` elements.

Every element is `{ type: 'point' | 'segment' | 'plane', tag: 'given' |
'goal' | 'constructed' }`:

- `given`: authored input — solid vertices, setup points, shaded
  given-section polygons (37 levels include one). Given points carry
  `visible?`; `visible: true` paints a normal point, anything else paints
  an invisible-but-clickable `vertex-point` until revealed. Given segments
  use `display: 'segment'` (5 stored givens use `'line'`).
- `goal`: invisible marker, never drawn as itself. Only the derived green
  overlay/fill paints once solved (or unsolved in Solution-preview mode).
  Goals carry resolved `coordinates`/`aPoint`/`bPoint`/`vertices`. Segment
  goals use `display: 'segment'` (or nothing, same as `'segment'`) to paint
  just the span, `'line'` to paint the whole clipped line; checking ignores
  `display`.
- `constructed`: created only at runtime (never in level data, except inside
  saved progress). Segments record `display` (`'both'` for point-to-point
  drags, `'line'` for parallels) and `fromIndexes`; points record `enabled`
  and `fromIndexes`.

Point references mix element indexes and inline `[x, y, z]` coordinates and
are always copied (never aliased) into `aPoint`/`bPoint`/`vertices` at load.

## Project layout

`www/` is the whole game: HTML, CSS, vanilla JS modules, and level JSON.
There is no backend, no bundler, no `vendor/` directory, no import map,
and no third-party code.

```text
www/
  index.html      page shell: <degega-game> + js/main.js module (no import
                  map, no third-party code anywhere)
  problems.json   all level data (see above)
  css/style.css   page, toolbar, list, dialog, SVG classes
  js/main.js      one line: imports game.js
  js/game.js      Game element: DOM, input gestures, camera, toolbar,
                  problem list, persistence wiring (VERSION shown in UI)
  js/problem.js   Problem: geometry, rules, drawing, undo, goal checking
  js/geometry.js  dependency-free pure 3D math (parallel, coplanar,
                  line intersection, point-on-line, convex hull, occlusion)
  js/camera.js    shared orthographic camera (orbit angles, target, zoom
                  as half-height in world units, uniform pixels-per-unit
                  scale on both axes so the picture never stretches)
  tests/camera.test.mjs  node:test suite for the camera
```

`Game` owns the DOM, the live camera, and input; `Problem` owns all geometry
and rules and never touches the toolbar or the camera. `Problem#draw`
derives a pixel frame from the camera every redraw and paints three SVG
layers (lines, points, debug); points paint above lines so they win ties.
Picking is purely geometric in screen pixels (12 px points, 10 px lines,
16 px forgiveness radius) — there are no DOM hit shapes.

State per problem: `elements` plus a rebuilt `elementsView` cache, one
pending `selected` index, a snapshot `undoStack`. Persistence is
`localStorage` key `degega.progress`, mapping problem id to
`{ solved, solvedAt, elements, undoStack }` — solved states only.

Colors: given elements black; constructed segments black at 50% opacity;
constructed lines black at 25%; constructed points black at 50%;
hidden pieces dashed (`6 4`); selection pink `#d6336c` at full opacity;
solution green `#22c55e` with a translucent fill over solved areas.

## Level-authoring tools (F2)

Pressing F2 toggles authoring mode: a view readout (azimuth, elevation,
target, zoom), a Debug-hit-areas overlay painter, a Point-picker mode that
logs exact 3D coordinates of clicks for copying into new level JSON, a
Solution checkbox that previews goal fills while unsolved, and Alt+drag
orbit. Arrow keys orbit in 2-degree steps, KeyP logs and copies the camera
for pasting into level JSON, KeyX/KeyY mirror the drawing left-right and
up-down. Clicking any point in this mode also copies its coordinates to the
clipboard. These tools are hidden during normal play and reset on every
level switch.

## Tests

```sh
cd www
node --test tests/
```

## Version

`0.2 (2026-10-24)`, from `VERSION` in `www/js/game.js` (shown in the
selection view and the Help dialog).
