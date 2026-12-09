# Ideal AI Prompt: "Cube Chase" — a Three.js Driving Game

Copy everything below the line into any code-generating AI to recreate this game.

---

Build a complete playable 3D browser driving game with Three.js **0.160.0** loaded
from CDN via an import map (`https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js`).
No build step, no npm, no test hooks, no external assets besides the Three.js CDN.
Deliver exactly three files: `index.html`, `index.css`, `index.js` (game code in a
module script, styles separate, no single-file bundle).

## World

- A flat ground plane inside a transparent cube arena **900 x 900 x 900 m** centered
  at the origin (faint blue box + edge lines + fog + one directional sun with shadows).
  The ground carries dark, clearly visible grid lines every **1 m** so speed and
  direction read clearly while driving.
- A closed **gray inner box 300 x 300 m, 100 m high** around the center (4 solid walls,
  corner pillars). The only way out is flying over the top.
- **Red outer walls on all four sides** exactly on the arena boundary (±450 m), all
  four the same reddish color. Touching them wrecks the car instantly
  (100 damage = game over), on the ground and in the air.
- Ceiling: clamp flight at **900 m**.
- A striped red/white **wall 30 m wide, 1.8 m high** across the middle (at z = -10),
  with a **15 m wide wedge ramp** before it (from z = -3 up to z = -7, 1.2 m high).
  Driving off the ramp top with speed launches the car over the wall.
- A **white 4 m finish cube**, glowing, far outside the box at (250, 0). Touching it
  wins the game ("You win!" screen with final score).

## Car and controls (keyboard)

- Boxy red car with cabin, headlights, taillights, 4 spinning wheels; front wheels sit
  in steer pivots so spin and steer never fight. Yaw-first rotation order.
  Model forward is local +Z: headlights and the steered front wheels are on the +Z
  side, taillights on the -Z side, so driving forward with the chase camera behind
  always shows the red taillights, never the white headlights.
- **WASD / arrows** drive and steer (steering only works on the ground and only when
  moving), **Space** jump / double-Space higher jump, **Ctrl (both)** brake,
  **Enter** shop, **R** restart, **Shift (hold)** rocket flight, **C + steer** orbits
  the camera around the car while stationary (camera auto-returns behind once moving).
  Sanity: pressing D while driving forward turns the car to its own right.
  The start card and help line must warn that Ctrl+W closes the browser tab
  (browser-reserved): lift W before touching Ctrl, or brake with S / the touch button.
- Ground driving has strong lateral grip (turns feel crisp, no sustained sideways
  slide) and firm rolling drag with no throttle input: from top speed the car
  coasts to a near-stop within ~10 m. Top speed and acceleration are unchanged.
- No throttle or brake while airborne without rockets; momentum is kept with light drag.
- Chase camera follows position and altitude 1:1, slightly above and behind the car.
- Full multi-touch support: gas, brake, left, right, jump and fly buttons, all
  simultaneously pressable (pointerId-tracked holds), `touch-action: none`.

## Cubes and scoring (spawn only inside the gray box, never inside walls)

- **Orange ground cubes: 1 point. Blue floating cubes (4.5 m): 2 points** (too high to
  grab from the ground, jump required). **Green high cubes (9 m): 5 points** (need jump
  upgrades + double jump). Cubes bob and spin; pickup radius ~3 m in 3D.
  Collected cubes respawn as the same type elsewhere inside the box, so scoring
  never runs dry.
- **Clean wall jump: +10 points** — crossing the striped wall above its top without
  having touched it on that approach (any touch voids that approach).
- HUD: Score, Cubes, Speed (km/h), Altitude (m), Damage (x/100), Rocket fuel.

## Damage, shop, cheat

- Wall hits damage the car by `min(25, 3 + (speed - 3) * 1.2)` where speed is the
  impact speed measured before any collision slowdown, with 0.8 s cooldown,
  red flash + crash sound (Web Audio, synthesized). Every wall touch voids the
  clean-wall-jump approach immediately, even inside the damage cooldown.
  Slamming into the ground after
  rocket flight also damages (falls faster than ~9 m/s only; normal jumps never hurt).
  Fall damage is `min(25, 5 + (impact - 9) * 3)`.
  At 100 damage the run ends (game-over card with final score, restart button).
- **Shop (Enter or Esc)**: Jump +25%/level [6,12,20], Speed +15%/level [8,15,25],
  Steering +20%/level [5,10,18], Repair to zero for 10, **Rocket fuel +100 units
  for 8** (key 5, repeatable, locked until the rockets unlock). Every run starts
  with 0 fuel. Fuel display in HUD.
- **Cheat**: typing F2, C, H, P in order grants +1000 points with toast + sound.

## Rockets (endgame)

- Unlock only when Jump, Speed and Steering are all maxed: 4 drone thrusters appear on
  the car corners with downward flames while flying.
- Holding Shift climbs straight up (~7 m/s, capped at ceiling), W/S add forward/reverse
  speed (up to 30 m/s), A/D steer. Releasing Shift drops the car. Fuel drains only
  while flying (~12 units/s). Takeoff is in place (no forward kick): holding Shift
  alone with zero horizontal input, from a standstill on the ground, must lift the
  car vertically — never pin or snap the car back to the ground while rocket thrust
  is active. Verify takeoff from a standstill, not only after a jump or ramp launch.
  Pressing Shift with no fuel or before unlock shows a hint toast.

## Feel and feedback

- Every input and event shows on screen immediately: pickup blips (pitch rises with
  points), crash thud, unlock fanfare, toasts for cheat/unlock/out-of-fuel/wall bonus.
- Start card explains all rules; help line stays visible; `prefers-reduced-motion`
  disables lean/flash excesses. Page must load with zero console errors; requestAnimationFrame
  loop wrapped so one bad frame never kills the game.
