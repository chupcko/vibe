import { Problem } from './problem.js';
import * as Camera from './camera.js';

export const VERSION = '0.2 (2026-10-24)';

export class Game extends HTMLElement {

  #helpDialog = null;
  #selectionView = null;
  #playView = null;
  #problems = null;
  #problem = null;
  #currentEntry = null;
  #svg = null;
  // Live orthographic camera: orbit angles, orbit target in degega
  // coordinates, and zoom as the half-height of the visible box in world
  // units. Owned here, read by Problem#draw - the SVG never stretches
  // because both axes share one scale.
  #camera = { theta: 0, phi: Math.PI / 2, target: [0, 0, 0], viewSize: Camera.DEFAULT_VIEW_SIZE };
  #panning = false;
  #panStarted = false;
  #panStartPoint = null;
  #lastPointer = null;
  #orbiting = false;
  #orbitStarted = false;
  #orbitStartPoint = null;
  #orbitRaf = null;
  #boundPointerMove = (event) => { this.#onPointerMove(event); };
  #boundPointerUp = () => { this.#onPointerUp(); };
  #lastClickIndex = null;
  #lastClickTime = 0;
  #pendingSelectTimer = null;
  static #doubleClickMillis = 400;
  static #dragThreshold = 4;
  static #nearPointClickTolerance = 16;
  #dragFromIndex = null;
  #dragStarted = false;
  #dragStartPoint = null;
  #boundDragMove = (event) => { this.#onDragMove(event); };
  #boundDragUp = (event) => { this.#onDragUp(event); };
  #dragCompletedAt = 0;
  static #suppressClickAfterDragMillis = 300;
  #viewReadout = null;
  #levelTitle = null;
  #taskText = null;
  #solvedIndicator = null;
  #debugHitAreas = false;
  #pointPickerMode = false;
  #solutionCheckbox = null;
  #debugToolbarButtons = [];
  #debugMode = false;

  #log(...args) {
    if(this.#debugMode === true) {
      console.log(...args);
    }
  }

  connectedCallback() {
    if(this.childElementCount) {
      return;
    }
    this.#helpDialog = this.#buildHelpDialog();
    this.#selectionView = this.#buildSelectionView();
    this.#playView = this.#buildPlayView();
    this.append(this.#selectionView, this.#playView, this.#helpDialog);

    window.addEventListener('keydown', (event) => { this.#onKeyDown(event); });
    // The scene draws in screen pixels, so a resize changes the projection
    // frame itself - redraw to re-derive it instead of stretching.
    window.addEventListener('resize', () => {
      if(this.#problem !== null && this.#playView.hidden === false) {
        this.#redrawProblem();
      }
    });

    // Two modes, each its own full-screen view (not a dialog over the
    // other): picking a problem, and playing one. The game starts in the
    // first - nothing but the problem list (and Help) is visible until one
    // is chosen. The play view's own "Problems" button switches back to
    // this same selection view from within the second mode.
    this.requestProblems();
  }

  #buildSelectionView() {
    const view = document.createElement('div');
    view.className = 'degega-selection-view';

    const header = document.createElement('div');
    header.className = 'degega-selection-header';
    header.append(
      this.#buildButton('help', 'Help', () => { this.requestHelp(); }),
      this.#buildButton('reset-all', 'Reset all levels', () => { this.requestResetAllLevels(); })
    );

    const title = document.createElement('div');
    title.className = 'degega-selection-title';

    const heading = document.createElement('h1');
    heading.textContent = 'DeGeGa';

    const subtitle = document.createElement('p');
    subtitle.textContent = 'Descriptive Geometry Game';

    const credit = document.createElement('p');
    credit.textContent = `by Goran "CHUPCKO" Lazić — © ${new Date().getFullYear()}`;

    const version = document.createElement('p');
    version.textContent = `Version ${VERSION}`;

    title.append(heading, subtitle, credit, version);

    const list = document.createElement('ul');
    list.className = 'degega-problems-list';

    view.append(header, title, list);
    return view;
  }

  #buildPlayView() {
    const view = document.createElement('div');
    view.className = 'degega-play-view';
    view.hidden = true;

    this.#svg = this.#buildSvg();
    this.#levelTitle = this.#buildLevelTitle();
    this.#taskText = this.#buildTaskText();
    this.#viewReadout = document.createElement('div');
    this.#viewReadout.className = 'degega-view-readout';
    this.#viewReadout.hidden = true;

    view.append(this.#buildToolbar(), this.#svg, this.#levelTitle, this.#taskText, this.#viewReadout);
    return view;
  }

  // Debug-only readout (F2 mode): live azimuth/elevation/target/zoom so
  // the arrow-key orbit shows what it orbits around and with what values.
  #updateViewReadout() {
    if(this.#viewReadout === null || this.#problem === null || this.#debugMode !== true) {
      if(this.#viewReadout !== null) {
        this.#viewReadout.hidden = true;
      }
      return;
    }
    const azimuth = this.#camera.theta * 180 / Math.PI;
    const elevation = 90 - this.#camera.phi * 180 / Math.PI;
    const mirror = (this.#camera.mirrorX === true ? 'X' : '') + (this.#camera.mirrorY === true ? 'Y' : '');
    this.#viewReadout.textContent = 'view: az ' + azimuth.toFixed(1) + '° el ' + elevation.toFixed(1) +
      '° target [' + this.#camera.target.map((v) => Number(v).toFixed(3)).join(', ') + ']' +
      ' zoom ' + this.#camera.viewSize.toFixed(2) +
      (mirror === '' ? '' : ' mirror ' + mirror);
    this.#viewReadout.hidden = false;
  }

  #buildTaskText() {
    const text = document.createElement('div');
    text.className = 'degega-task-text';
    return text;
  }

  #buildLevelTitle() {
    const title = document.createElement('div');
    title.className = 'degega-level-title';
    return title;
  }

  // The same label the problem list shows, so the play view says which
  // level is open.
  #problemLabel(entry) {
    const saved = Problem.loadProgress(entry.id);
    const label = /^\d+$/.test(entry.id)
      ? `Problem ${entry.id}: ${entry.title}`
      : entry.title;
    return `${label}${saved ? ' (solved)' : ''}`;
  }

  #buildSvg() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 640 480');
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    svg.setAttribute('class', 'degega-scene');
    svg.addEventListener('click', (event) => { this.#onSvgClick(event); });
    svg.addEventListener('wheel', (event) => { this.#onWheel(event); }, { passive: false });
    svg.addEventListener('pointerdown', (event) => { this.#onPointerDown(event); });
    return svg;
  }

  // Single geometric pick shared by clicks, drags and the double-click
  // detector below: points first (they paint above lines, so they win
  // ties), then lines along their visible on-screen span. Returns the
  // element index or null. Tolerances are screen pixels - identical at any
  // zoom, aspect or camera angle, and identical to what the debug overlay
  // paints. There are no DOM hit shapes: event.target plays no role.
  #pickAt(clientX, clientY) {
    const point = this.#eventPoint(clientX, clientY);
    const pointIndex = this.#problem.findPointNear(point);
    if(pointIndex !== null) {
      return pointIndex;
    }
    return this.#problem.pickLineNear(point);
  }

  #onSvgClick(event) {
    // A completed drag already did its own thing on pointerup; the native
    // click that (usually) follows the same gesture must not also be routed
    // through the normal click logic below. Using a time window rather than
    // a one-shot flag: preventDefault() on the pointerdown can suppress that
    // trailing click outright in some browsers, which would otherwise leave
    // a one-shot "suppress the next click" flag armed forever, silently
    // eating an unrelated later click instead of the drag's own.
    if(Date.now() - this.#dragCompletedAt < Game.#suppressClickAfterDragMillis) {
      this.#log('[click] suppressed (immediately follows a drag)');
      return;
    }

    if(this.#problem === null) {
      return;
    }

    // Level-authoring mode: reports the exact 3D coordinate under the click
    // instead of playing normally, so a new problem's points can be read
    // off the console rather than solved for by hand.
    if(this.#pointPickerMode === true) {
      const picked = this.#problem.pickPointOn(this.#eventPoint(event.clientX, event.clientY));
      if(picked === null) {
        this.#log('[point-picker] no line near that click');
      } else {
        this.#log('[point-picker] element', picked.index, 't=' + picked.t.toFixed(4), 'coordinates:', JSON.stringify(picked.coordinates));
      }
      return;
    }

    // Any click supersedes whatever an earlier click deferred below - most
    // importantly a click on empty space or a different element, so a stale
    // deferred select() can never "resurrect" a selection after the player
    // has already moved on from it.
    this.#cancelPendingSelect();

    const point = this.#eventPoint(event.clientX, event.clientY);
    const index = this.#pickAt(event.clientX, event.clientY);
    this.#log('[click] picked index:', index, 'currently selected:', this.#problem.selected);

    // A double-click's second click lands on the same line again - running
    // the near-intersection check first would consume it as an intersection
    // with whatever line happens to pass nearby instead of extending the
    // line the player actually double-clicked. When this click picks the
    // same element as the previous one within the double-click window, skip
    // straight to the normal routing below, which detects the double-click.
    const isDoubleClickCandidate = index !== null &&
      index === this.#lastClickIndex &&
      Date.now() - this.#lastClickTime < Game.#doubleClickMillis;

    // Checked before the normal click routing: looks at every line's actual
    // geometric distance from the click, so it fires even where two spans
    // overlap on screen.
    if(isDoubleClickCandidate === false && this.#problem.tryIntersectNear(point)) {
      this.#lastClickIndex = null;
      this.#lastClickTime = 0;
      this.#redrawProblem();
      return;
    }

    if(index === null) {
      // Missed everything - before giving up and deselecting everything,
      // check for a point close by with a wider, more forgiving radius.
      const nearIndex = this.#problem.findPointNear(point, Game.#nearPointClickTolerance);
      if(nearIndex === null) {
        this.#problem.selected = null;
        this.#lastClickIndex = null;
        this.#redrawProblem();
        return;
      }
      this.#log('[click] activating nearby point', nearIndex);
      this.#routePointClick(nearIndex);
      return;
    }

    // Point-to-point is drag-only now (see #onPointerDown) - a click here
    // never builds one. Clicking the same pending point again deselects it;
    // clicking a *different* pending point just moves the selection there
    // (same as clicking a line or empty space would) rather than silently
    // doing nothing; nothing pending, or a line pending (parallel combo),
    // select normally. Points can't be extended, so there's no double-click
    // ambiguity to defer for.
    if(this.#problem.isPointIndex(index)) {
      this.#routePointClick(index);
      return;
    }

    const now = Date.now();

    if(this.#lastClickIndex === index && now - this.#lastClickTime < Game.#doubleClickMillis) {
      this.#log('[click] detected as double-click on index', index);
      this.#problem.extend(index);
      this.#problem.selected = null;
      this.#lastClickIndex = null;
      this.#lastClickTime = 0;
      this.#redrawProblem();
      return;
    }

    this.#lastClickIndex = index;
    this.#lastClickTime = now;

    // Select immediately: deferring the first click by the double-click
    // window made every line selection feel laggy. A genuine double-click's
    // second click still lands in the branch above and extends the line, so
    // the only cost is a brief highlight flash before the extension.
    this.#problem.select(index);
    this.#redrawProblem();
  }

  #routePointClick(index) {
    // F2 authoring aid: clicking any point copies its exact 3D coordinates
    // to the clipboard, so level coordinates can be picked off the drawing
    // instead of solved for by hand. Normal selection still runs below.
    if(this.#debugMode === true) {
      const element = this.#problem.elements[index];
      if(element !== undefined && element.type === 'point') {
        const text = JSON.stringify(element.coordinates);
        console.log('[point-copy] index', index, text);
        if(navigator.clipboard !== undefined) {
          navigator.clipboard.writeText(text).catch(() => {});
        }
      }
    }

    const currentlySelected = this.#problem.selected;

    if(currentlySelected === index) {
      this.#log('[click] deselecting point', index);
      this.#problem.selected = null;
    } else if(currentlySelected !== null && this.#problem.isPointIndex(currentlySelected)) {
      this.#log('[click] switching pending selection to', index, '(point-to-point still needs a drag)');
      this.#problem.selectOnly(index);
    } else {
      this.#log('[click] selecting point', index, '(was selected:', currentlySelected, ')');
      this.#problem.select(index);
    }

    this.#lastClickIndex = null;
    this.#redrawProblem();
  }

  #cancelPendingSelect() {
    if(this.#pendingSelectTimer !== null) {
      clearTimeout(this.#pendingSelectTimer);
      this.#pendingSelectTimer = null;
    }
  }

  // Client coordinates map 1:1 to scene pixels: draw() always sets the
  // viewBox to the element's own pixel size, so there is no letterboxing to
  // correct for - the point under the cursor is exactly where it measures.
  #eventPoint(clientX, clientY) {
    const rect = this.#svg.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  }

  #svgPixelSize() {
    const width = this.#svg.clientWidth > 0 ? this.#svg.clientWidth : 640;
    const height = this.#svg.clientHeight > 0 ? this.#svg.clientHeight : 480;
    return { width: width, height: height };
  }

  // The camera the level ships with: looks along the authored direction,
  // targets the solid's center, zooms to fit it with a margin. Space and
  // problem switching both reset to this - constructions untouched.
  #initialCamera(entry) {
    const forward = Camera.forwardFromLegacyDirection(entry.projection.direction);
    const angles = Camera.anglesFromForward(forward);
    const points = [];
    for(const element of entry.elements) {
      if(element.type === 'point' && element.tag === 'given') {
        points.push(element.coordinates);
      }
    }
    const target = Camera.targetFromPoints(points);
    const { width, height } = this.#svgPixelSize();
    const viewSize = Camera.fitViewSize(points, { theta: angles.theta, phi: angles.phi, target: target, viewSize: 1 }, width, height, 1.35);
    return { theta: angles.theta, phi: angles.phi, target: target, viewSize: viewSize, mirrorX: false, mirrorY: false };
  }

  #onWheel(event) {
    event.preventDefault();
    const zoomFactor = Math.pow(1.0018, -event.deltaY);
    this.#camera.viewSize = Camera.clampViewSize(this.#camera.viewSize / zoomFactor);
    this.#redrawProblem();
  }

  #onPointerDown(event) {
    // Some browsers otherwise start a native drag-and-drop or text-selection
    // gesture on mousedown-then-move over SVG shapes, which can swallow the
    // pointermove/pointerup this custom drag relies on.
    event.preventDefault();

    if(this.#problem !== null) {
      const picked = this.#pickAt(event.clientX, event.clientY);
      this.#log('[pointerdown] picked index:', picked);
      if(picked !== null && this.#problem.isPointIndex(picked)) {
        this.#log('[pointerdown] starting point-drag from index', picked);
        this.#startPointDrag(picked, event);
        return;
      }
    }

    // F2 orbit: holding Alt while dragging rotates the view instead of
    // panning it (scroll zooms either way). Point-drags above still win -
    // solving by dragging point to point keeps working with Alt held too.
    if(this.#debugMode === true && event.altKey === true) {
      this.#log('[pointerdown] starting orbit');
      this.#orbiting = true;
      this.#orbitStarted = false;
      this.#orbitStartPoint = { x: event.clientX, y: event.clientY };
      this.#lastPointer = { x: event.clientX, y: event.clientY };
      window.addEventListener('pointermove', this.#boundPointerMove);
      window.addEventListener('pointerup', this.#boundPointerUp);
      return;
    }

    this.#log('[pointerdown] falling back to pan');
    this.#panning = true;
    this.#panStarted = false;
    this.#panStartPoint = { x: event.clientX, y: event.clientY };
    this.#lastPointer = { x: event.clientX, y: event.clientY };
    window.addEventListener('pointermove', this.#boundPointerMove);
    window.addEventListener('pointerup', this.#boundPointerUp);
  }

  #startPointDrag(fromIndex, event) {
    this.#cancelPendingSelect();
    this.#dragFromIndex = fromIndex;
    this.#dragStarted = false;
    this.#dragStartPoint = { x: event.clientX, y: event.clientY };
    window.addEventListener('pointermove', this.#boundDragMove);
    window.addEventListener('pointerup', this.#boundDragUp);
  }

  #onDragMove(event) {
    if(this.#dragStarted === true) {
      return;
    }
    const moved = Math.hypot(event.clientX - this.#dragStartPoint.x, event.clientY - this.#dragStartPoint.y);
    if(moved < Game.#dragThreshold) {
      return;
    }

    this.#log('[drag] threshold crossed, moved', moved.toFixed(1));
    this.#dragStarted = true;

    // Only touched once a real drag is confirmed (not on every pointerdown,
    // which would also fire for a plain click) - and always starts fresh,
    // abandoning whatever was selected before (a stale point OR line) so a
    // forgotten prior selection can't sneak in an unrelated combo (e.g. a
    // surprise parallel line) the moment this drag's source point gets
    // selected below. A plain click never reaches here, so the ordinary
    // line-then-point parallel combo via click is untouched by any of this.
    this.#problem.selected = null;
    this.#problem.select(this.#dragFromIndex);
    this.#redrawProblem();
  }

  #onDragUp(event) {
    window.removeEventListener('pointermove', this.#boundDragMove);
    window.removeEventListener('pointerup', this.#boundDragUp);

    this.#log('[drag] pointerup, dragStarted:', this.#dragStarted, 'fromIndex:', this.#dragFromIndex);

    if(this.#dragStarted === true) {
      this.#dragCompletedAt = Date.now();
      const point = this.#eventPoint(event.clientX, event.clientY);
      const toIndex = this.#problem.findPointNear(point);
      this.#log('[drag] release point:', point, 'nearest point index:', toIndex);
      if(toIndex !== null && toIndex !== this.#dragFromIndex) {
        this.#problem.select(toIndex);
      } else {
        this.#log('[drag] no valid target point at release - cancelling');
        this.#problem.selected = null;
      }
      this.#redrawProblem();
    }

    this.#dragFromIndex = null;
    this.#dragStarted = false;
  }

  #onPointerMove(event) {
    // Orbit drag: same dead zone as pan (hand tremor must not rotate the
    // view under an intended click), then every move rotates by its own
    // pixel delta, redrawn at most once per animation frame.
    if(this.#orbiting === true) {
      if(this.#orbitStarted === false) {
        const moved = Math.hypot(event.clientX - this.#orbitStartPoint.x, event.clientY - this.#orbitStartPoint.y);
        if(moved < Game.#dragThreshold) {
          return;
        }
        this.#orbitStarted = true;
        this.#lastPointer = { x: event.clientX, y: event.clientY };
        return;
      }
      this.#orbitViewDirection(event.clientX - this.#lastPointer.x, event.clientY - this.#lastPointer.y);
      this.#lastPointer = { x: event.clientX, y: event.clientY };
      this.#scheduleOrbitRedraw();
      return;
    }

    if(this.#panning === false) {
      return;
    }

    // A small dead zone before an actual pan starts: without it, the tiny
    // hand tremor during an intended click already nudges the viewBox by a
    // pixel or two before the click event fires, so by the time the browser
    // hit-tests the click, whatever was under the cursor has shifted away.
    if(this.#panStarted === false) {
      const moved = Math.hypot(event.clientX - this.#panStartPoint.x, event.clientY - this.#panStartPoint.y);
      if(moved < Game.#dragThreshold) {
        return;
      }
      this.#panStarted = true;
      this.#lastPointer = { x: event.clientX, y: event.clientY };
      return;
    }

    // Pan moves the orbit target inside the camera plane, so the drawing
    // follows the cursor 1:1 in screen pixels at any zoom or aspect.
    const { height } = this.#svgPixelSize();
    const pixelsPerUnit = height / (2 * this.#camera.viewSize);
    const { right, up } = Camera.basisFromAngles(this.#camera.theta, this.#camera.phi);
    const dxPixels = event.clientX - this.#lastPointer.x;
    const dyPixels = event.clientY - this.#lastPointer.y;
    const shiftThree = [
      right[0] * (-dxPixels / pixelsPerUnit) + up[0] * (dyPixels / pixelsPerUnit),
      right[1] * (-dxPixels / pixelsPerUnit) + up[1] * (dyPixels / pixelsPerUnit),
      right[2] * (-dxPixels / pixelsPerUnit) + up[2] * (dyPixels / pixelsPerUnit),
    ];
    const shift = Camera.fromThree(shiftThree);
    this.#camera.target = [
      this.#camera.target[0] + shift[0],
      this.#camera.target[1] + shift[1],
      this.#camera.target[2] + shift[2],
    ];
    this.#lastPointer = { x: event.clientX, y: event.clientY };
    this.#redrawProblem();
  }

  #onPointerUp() {
    if(this.#orbiting === true) {
      this.#orbiting = false;
      // A real orbit ends the gesture like a drag does: the native click
      // that follows must not select/deselect through the rotated view.
      if(this.#orbitStarted === true) {
        this.#dragCompletedAt = Date.now();
      }
      this.#orbitStarted = false;
      if(this.#orbitRaf !== null) {
        cancelAnimationFrame(this.#orbitRaf);
        this.#orbitRaf = null;
        this.#redrawProblem();
      }
    }
    this.#panning = false;
    window.removeEventListener('pointermove', this.#boundPointerMove);
    window.removeEventListener('pointerup', this.#boundPointerUp);
  }

  #onKeyDown(event) {
    if(event.code === 'Space') {
      event.preventDefault();
      // Full view reset: pan/zoom/orbit back to the authored camera,
      // constructions are untouched.
      if(this.#problem !== null && this.#currentEntry !== null) {
        this.#camera = this.#initialCamera(this.#currentEntry);
        this.#redrawProblem();
      }
    } else if(event.code === 'Escape') {
      this.#cancelPendingSelect();
      if(this.#problem !== null) {
        this.#problem.selected = null;
        this.#redrawProblem();
      }
    } else if((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      this.undo();
    } else if(event.code === 'F2') {
      event.preventDefault();
      this.#toggleDebugToolbarButtons();
    } else if(this.#debugMode === true && this.#problem !== null && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.code)) {
      // View tuning (F2 mode only, not in help): orbit the solid live.
      // KeyP prints the camera for copying into level JSON.
      event.preventDefault();
      this.#nudgeViewDirection(event.code);
    } else if(this.#debugMode === true && this.#problem !== null && event.code === 'KeyP') {
      const text = JSON.stringify({ theta: this.#camera.theta, phi: this.#camera.phi, target: this.#camera.target, viewSize: this.#camera.viewSize });
      console.log('[view-tuning] ' + text);
      if(navigator.clipboard !== undefined) {
        navigator.clipboard.writeText(text).catch(() => {});
      }
    } else if(this.#debugMode === true && this.#problem !== null && (event.code === 'KeyX' || event.code === 'KeyY')) {
      // Mirror the drawing to pick the right look per level: X flips
      // left-right, Y flips up-down. Picking follows the mirrored picture
      // automatically, so coordinates can be read off either way.
      event.preventDefault();
      if(event.code === 'KeyX') {
        this.#camera.mirrorX = this.#camera.mirrorX !== true;
      } else {
        this.#camera.mirrorY = this.#camera.mirrorY !== true;
      }
      this.#log('[mirror] X:', this.#camera.mirrorX === true, 'Y:', this.#camera.mirrorY === true);
      this.#redrawProblem();
    }
  }

  // View tuning (F2 mode): orbit around the solid.
  // ArrowLeft/Right swing the azimuth around the world-up axis, ArrowUp/Down
  // move the camera higher/lower, and Alt+drag does the same continuously.
  // Angles are shown in the corner readout while debug mode is on. Unlike
  // the old oblique engine, orbiting never shears the picture, so there is
  // no swing limit and no azimuth clamp - only the poles stay off-limits.
  #nudgeViewDirection(code) {
    const step = Math.PI / 90;
    if(code === 'ArrowLeft') {
      this.#camera.theta -= step;
    } else if(code === 'ArrowRight') {
      this.#camera.theta += step;
    } else if(code === 'ArrowUp') {
      this.#camera.phi -= step;
    } else {
      this.#camera.phi += step;
    }
    this.#setViewAngles(this.#camera.theta, this.#camera.phi);
    this.#redrawProblem();
  }

  // Orbit drag: a full view width swings a sixth of a turn, a full view
  // height moves the camera by an eighth of a turn.
  #orbitViewDirection(dxPixels, dyPixels) {
    const { width, height } = this.#svgPixelSize();
    if(width <= 0 || height <= 0) {
      return;
    }
    this.#setViewAngles(
      this.#camera.theta - (dxPixels / width) * (Math.PI / 3),
      this.#camera.phi + (dyPixels / height) * (Math.PI / 4)
    );
  }

  // Polar angle stays clear of the top-down degenerate case and of grazing
  // angles. The azimuth is free: the orthographic camera draws every side
  // without shearing.
  static #minPolar = 0;
  static #maxPolar = 90 * Math.PI / 180;

  #setViewAngles(theta, phi) {
    this.#camera.theta = theta;
    this.#camera.phi = Math.min(Game.#maxPolar, Math.max(Game.#minPolar, phi));
  }

  // Orbit moves fire faster than a full hidden-line recompute can follow,
  // so angles apply immediately but the redraw waits for the next frame.
  #scheduleOrbitRedraw() {
    if(this.#orbitRaf !== null) {
      return;
    }
    this.#orbitRaf = requestAnimationFrame(() => {
      this.#orbitRaf = null;
      this.#redrawProblem();
    });
  }

  #toggleDebugToolbarButtons() {
    const nowHidden = this.#debugToolbarButtons[0].hidden === false;
    for(const button of this.#debugToolbarButtons) {
      button.hidden = nowHidden;
    }
    this.#debugMode = nowHidden === false;
    if(this.#problem !== null) {
      this.#problem.debugLogging = this.#debugMode;
      // Flags alone paint nothing - without this the goal preview would
      // linger on screen after leaving F2 (or never appear on entry).
      this.#redrawProblem();
    }
    this.#updateViewReadout();
  }

  #buildHelpDialog() {
    const dialog = document.createElement('dialog');
    dialog.className = 'degega-dialog';
    dialog.addEventListener('click', () => { dialog.close(); });

    const heading = document.createElement('h2');
    heading.textContent = 'DeGeGa';

    const subtitle = document.createElement('p');
    subtitle.textContent = 'Descriptive Geometry Game';

    const credit = document.createElement('p');
    credit.textContent = `by Goran "CHUPCKO" Lazić — © ${new Date().getFullYear()}`;

    const version = document.createElement('p');
    version.textContent = `Version ${VERSION}`;

    const howToUse = document.createElement('h3');
    howToUse.textContent = 'How to use';

    const list = document.createElement('ul');
    const instructions = [
      'Drag empty space or a line to pan, scroll to zoom, press Space to reset the view.',
      'Double-click any edge, line, or segment to extend it into a full line.',
      'Drag from one point to another → draws a segment between them.',
      'Click a line, then click a point → draws a new line through the point, parallel to the line.',
      'Click a line, then click another line → creates their real intersection point (rejected if the lines only appear to cross in the projection but are skew in space). Clicking close to where two lines visually cross does the same thing directly.',
      'Ctrl+Z (or the Undo button) undoes the last construction.',
      'Reset clears everything you\'ve drawn and starts the current problem over.'
    ];

    for(const text of instructions) {
      const item = document.createElement('li');
      item.textContent = text;
      list.append(item);
    }

    dialog.append(heading, subtitle, credit, version, document.createElement('hr'), howToUse, list);
    return dialog;
  }

  #buildToolbar() {
    const toolbar = document.createElement('header');
    toolbar.className = 'degega-toolbar';

    const debugHitButton = this.#buildButton('debug-hit', 'Debug hit areas', () => { this.toggleDebugHitAreas(); });
    const pointPickerButton = this.#buildButton('point-picker', 'Point picker', () => { this.togglePointPickerMode(); });

    // F2-only solution preview as a checkbox: checked paints the goals
    // while unsolved, unchecked (the default on every level) hides them.
    this.#solutionCheckbox = document.createElement('input');
    this.#solutionCheckbox.type = 'checkbox';
    this.#solutionCheckbox.checked = false;
    this.#solutionCheckbox.addEventListener('change', () => { this.toggleSolutionPreview(this.#solutionCheckbox.checked); });
    const solutionLabel = document.createElement('label');
    solutionLabel.className = 'degega-btn degega-btn--solution';
    solutionLabel.append(this.#solutionCheckbox, document.createTextNode(' Solution'));

    // Level-authoring tools, not meant for normal play - hidden until the
    // secret F2 toggle in #onKeyDown reveals them.
    debugHitButton.hidden = true;
    pointPickerButton.hidden = true;
    solutionLabel.hidden = true;
    this.#debugToolbarButtons = [debugHitButton, pointPickerButton, solutionLabel];

    this.#solvedIndicator = document.createElement('span');
    this.#solvedIndicator.className = 'degega-solved-indicator';
    this.#solvedIndicator.textContent = '✓ Solved';
    this.#solvedIndicator.hidden = true;

    toolbar.append(
      this.#buildButton('back', 'Back', () => { this.requestProblems(); }),
      this.#buildButton('undo', 'Undo', () => { this.undo(); }),
      this.#buildButton('reset', 'Reset', () => { this.reset(); }),
      debugHitButton,
      pointPickerButton,
      solutionLabel,
      this.#buildButton('help', 'Help', () => { this.requestHelp(); }),
      this.#solvedIndicator
    );
    return toolbar;
  }

  // The single place that redraws the problem during play - keeping the
  // "Solved" toolbar indicator in sync with every draw() call site (there
  // are many: clicks, drags, undo, reset, ...) instead of updating it by
  // hand at each one and risking missing one.
  #redrawProblem() {
    this.#problem.draw(this.#svg, this.#camera);
    this.#solvedIndicator.hidden = this.#problem.checkGoal() === false;
    // Keeps the " (solved)" suffix in sync when the level gets solved
    // mid-play, same as going back to the list would show.
    if(this.#currentEntry !== null) {
      this.#levelTitle.textContent = this.#problemLabel(this.#currentEntry);
    }
    this.#updateViewReadout();
  }

  #buildButton(name, label, onClick) {
    const button = document.createElement('button');
    button.className = `degega-btn degega-btn--${name}`;
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', onClick);
    return button;
  }

  requestHelp() {
    this.#helpDialog.showModal();
  }

  async requestProblems() {
    const list = this.#selectionView.querySelector('.degega-problems-list');
    list.innerHTML = '';

    for(const entry of await this.#loadProblems()) {
      list.append(this.#buildProblemListItem(entry));
    }

    this.#playView.hidden = true;
    this.#selectionView.hidden = false;
  }

  async #loadProblems() {
    if(!this.#problems) {
      const response = await fetch('problems.json');
      const data = await response.json();
      this.#problems = data.problems;
    }
    return this.#problems;
  }

  requestResetAllLevels() {
    const confirmed = window.confirm('Reset all saved progress for every level? This cannot be undone.');
    if(confirmed === false) {
      return;
    }
    Problem.clearAllProgress();
    this.requestProblems();
  }

  #buildProblemListItem(entry) {
    const saved = Problem.loadProgress(entry.id);
    const item = document.createElement('li');

    const button = document.createElement('button');
    button.type = 'button';
    button.className = saved ? 'degega-btn solved' : 'degega-btn';
    button.textContent = this.#problemLabel(entry);
    button.addEventListener('click', () => { this.#selectProblem(entry); });

    item.append(button);
    return item;
  }

  // Console debugging aid: document.querySelector('degega-game').problem.elements
  get problem() {
    return this.#problem;
  }

  #selectProblem(entry) {
    this.#cancelPendingSelect();
    this.#currentEntry = entry;
    this.#problem = new Problem();
    this.#problem.load(entry);
    this.#problem.debugHitAreas = this.#debugHitAreas;
    this.#problem.debugLogging = this.#debugMode;
    this.#selectionView.hidden = true;
    this.#playView.hidden = false;
    this.#levelTitle.textContent = this.#problemLabel(entry);
    this.#taskText.textContent = this.#problem.text;
    // A fresh problem starts from a fresh camera - otherwise the previous
    // problem's pan/zoom/orbit carries over into the newly loaded drawing.
    // The play view must be visible first: fitting needs the live size.
    this.#camera = this.#initialCamera(entry);
    // A fresh problem hides the solution again, and the checkbox follows.
    if(this.#solutionCheckbox !== null) {
      this.#solutionCheckbox.checked = false;
    }
    this.#redrawProblem();
  }

  toggleDebugHitAreas() {
    this.#debugHitAreas = !this.#debugHitAreas;
    if(this.#problem !== null) {
      this.#problem.debugHitAreas = this.#debugHitAreas;
      this.#redrawProblem();
    }
  }

  togglePointPickerMode() {
    this.#pointPickerMode = !this.#pointPickerMode;
    this.#log('[point-picker]', this.#pointPickerMode === true ? 'ON - click a line to read its 3D coordinates' : 'OFF');
  }

  // F2-only: preview the goal fills and overlays while unsolved. Off by
  // default on every level; the checkbox state only affects the current
  // problem and resets on every level switch.
  toggleSolutionPreview(checked) {
    if(this.#problem === null) {
      return;
    }
    this.#problem.showSolution = checked === undefined ? this.#problem.showSolution !== true : checked === true;
    if(this.#solutionCheckbox !== null) {
      this.#solutionCheckbox.checked = this.#problem.showSolution === true;
    }
    this.#log('[solution]', this.#problem.showSolution === true ? 'ON - goals preview while unsolved' : 'OFF');
    this.#redrawProblem();
  }

  undo() {
    if(this.#problem === null) {
      return;
    }
    this.#cancelPendingSelect();
    this.#problem.undo();
    this.#redrawProblem();
  }

  reset() {
    if(this.#problem === null) {
      return;
    }
    this.#cancelPendingSelect();
    this.#problem.reset();
    this.#redrawProblem();
  }

}

customElements.define('degega-game', Game);
