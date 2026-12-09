import * as Geometry from './geometry.js';
import * as Camera from './camera.js';

export class Problem {

  static #storageKey = 'degega.progress';
  static #svgNamespace = 'http://www.w3.org/2000/svg';
  // Marker and picking sizes are screen pixels. The scene draws directly in
  // pixel coordinates (viewBox matches the element size), so these never
  // scale with zoom and never stretch with aspect - one concept for what
  // the player sees and what the player can click.
  static #pointRadius = 2;
  static #pointStrokeWidth = 1.5;
  static #pointPickRadius = 12;
  static #linePickRadius = 10;
  static #nearLineClickTolerance = 10;
  static #nearPointClickTolerance = 16;
  static #pickLineTolerance = 40;

  id = null;
  text = '';
  // Authored view the level ships with (kept for the Space reset only).
  // Live camera state (orbit angles, target, zoom) is owned by Game, not
  // here: draw(svg, camera) derives the frame from it every redraw.
  originalDirection = null;
  originalScale = null;
  elements = [];
  elementsView = [];
  selected = null;
  debugHitAreas = false;
  debugLogging = false;
  // F2-only solution preview, off by default: when true, goal fills and
  // goal overlays paint even while unsolved. Fresh Problem, fresh default -
  // switching levels always hides the solution again.
  showSolution = false;
  // Last derived camera frame (Camera.deriveView output) - the single
  // source every draw-time lookup and every pick-time lookup reads.
  view = null;
  #undoStack = [];
  #originalData = null;
  #hullTriangles = [];

  #log(...args) {
    if(this.debugLogging === true) {
      console.log(...args);
    }
  }

  load(data) {
    this.#originalData = data;
    this.id = data.id;
    this.text = data.text;
    // Authored view, copied so later code can never corrupt data.projection.
    this.originalDirection = [data.projection.direction[0], data.projection.direction[1], data.projection.direction[2]];
    this.originalScale = data.projection.scale;

    const saved = Problem.loadProgress(data.id);
    if(saved !== null) {
      let undoStack = [];
      if(saved.undoStack !== undefined) {
        undoStack = saved.undoStack;
      }
      this.#applyElements(saved.elements, undoStack);
    } else {
      this.#applyElements(data.elements, []);
    }
  }

  isPointIndex(index) {
    const element = this.elements[index];
    return element !== undefined && element.type === 'point' && element.tag !== 'goal';
  }

  select(index) {
    const element = this.elements[index];

    // A disabled point (a solid vertex not yet clicked, or a point the
    // auto-intersect cascade found on its own) is revealed the moment it's
    // clicked at all - whether or not this click goes on to complete a
    // combo - and that reveal is itself an undoable human step.
    if(element.type === 'point' && element.enabled !== true) {
      this.#pushUndoSnapshot();
      element.enabled = true;
    }

    if(this.selected === index) {
      this.selected = null;
    } else if(this.selected === null) {
      this.selected = index;
    } else {
      this.#tryCombo(this.selected, index);
      this.selected = null;
    }

    // Revealing an already-existing point can, by itself, satisfy a point
    // goal (see #addIntersectionPoint) without ever pushing a new element -
    // #pushElement's own #syncProgress() call wouldn't fire for that case,
    // so check again here on every select(), not just on element creation.
    this.#syncProgress();
  }

  // Enables and selects `index` without ever combining it with whatever was
  // selected before - used when switching from one pending point to another
  // via click (point-to-point construction is drag-only, so that click
  // shouldn't silently build a segment; it should just move the pending
  // selection instead, the same as clicking a line or empty space would).
  selectOnly(index) {
    const element = this.elements[index];
    if(element.type === 'point' && element.enabled !== true) {
      this.#pushUndoSnapshot();
      element.enabled = true;
    }
    this.selected = index;
    this.#syncProgress();
  }

  // Clicking close to where two lines visually cross creates their
  // intersection directly, instead of needing 2 separate select() clicks.
  // Goes through #tryCombo like any other combo, so undo removes it exactly
  // like a normal intersection point. All tolerances are screen pixels:
  // picking behaves the same at any zoom or aspect ratio.
  tryIntersectNear(point) {
    // A click near an existing point should always resolve to that point
    // (points are checked before lines everywhere) - without this, clicking
    // a real solid vertex would spuriously "intersect" the 2+ given edges
    // that legitimately meet there too.
    const pointTolerance = Problem.#pointPickRadius;
    for(let index = 0; index < this.elements.length; index = index + 1) {
      if(this.elements[index].type === 'point' && this.elements[index].tag !== 'goal') {
        const view = this.elementsView[index];
        if(view !== null && Math.hypot(point.x - view.x, point.y - view.y) <= pointTolerance) {
          this.#log('[intersect-near] skipped: click is within', pointTolerance.toFixed(2), 'of existing point index', index, view);
          return false;
        }
      }
    }

    const tolerance = Problem.#nearLineClickTolerance;
    const candidates = [];

    for(let index = 0; index < this.elements.length; index = index + 1) {
      const element = this.elements[index];
      if(element.type !== 'segment' || element.tag === 'goal') {
        continue;
      }
      const view = this.elementsView[index];
      if(view === null) {
        continue;
      }
      const distance = Camera.distancePointToSegment2d(point.x, point.y, view.x1, view.y1, view.x2, view.y2);
      if(distance <= tolerance) {
        candidates.push({ index: index, distance: distance });
      }
    }

    if(candidates.length < 2) {
      if(candidates.length === 1) {
        this.#log('[intersect-near] only one line within tolerance (index', candidates[0].index, ') - need a second');
      }
      return false;
    }

    candidates.sort((a, b) => a.distance - b.distance);
    this.#log('[intersect-near] trying', candidates[0].index, 'and', candidates[1].index, 'of', candidates.length, 'candidates within tolerance');
    const before = this.elements.length;
    this.selected = null;
    this.#tryCombo(candidates[0].index, candidates[1].index);

    const created = this.elements.length > before;
    if(created) {
      this.selected = this.elements.length - 1;
    }
    return created;
  }

  // Used by the point-to-point drag gesture to resolve where the drag was
  // released to (default tolerance, the visible marker plus a few pixels),
  // and by the "clicked near a point" fallback in game.js with a wider
  // radius, since that one only runs after geometric picking missed.
  findPointNear(point, toleranceRadius) {
    const tolerance = toleranceRadius !== undefined ? toleranceRadius : Problem.#pointPickRadius;
    let best = null;
    let bestDistance = Infinity;

    for(let index = 0; index < this.elements.length; index = index + 1) {
      if(this.isPointIndex(index) === false) {
        continue;
      }
      const view = this.elementsView[index];
      if(view === null) {
        continue;
      }
      const distance = Math.hypot(point.x - view.x, point.y - view.y);
      if(distance <= tolerance && distance < bestDistance) {
        best = index;
        bestDistance = distance;
      }
    }

    return best;
  }

  // The one geometric pick for lines: nearest non-goal segment whose
  // finite on-screen span passes within the line tolerance. Extended
  // (line/both display) elements count along their visible clipped span,
  // which is what the player actually sees. Points always win ties -
  // callers check findPointNear first.
  pickLineNear(point, tolerance) {
    const limit = tolerance !== undefined ? tolerance : Problem.#linePickRadius;
    let best = null;
    let bestDistance = Infinity;

    for(let index = 0; index < this.elements.length; index = index + 1) {
      const element = this.elements[index];
      if(element.type !== 'segment' || element.tag === 'goal') {
        continue;
      }
      const view = this.elementsView[index];
      if(view === null) {
        continue;
      }
      const distance = Camera.distancePointToSegment2d(point.x, point.y, view.x1, view.y1, view.x2, view.y2);
      if(distance <= limit && distance < bestDistance) {
        best = index;
        bestDistance = distance;
      }
    }

    return best;
  }

  // Level-authoring helper: given a 2D click, finds the nearest line
  // (given or constructed) and returns the exact 3D point on that line
  // whose projection is closest to the click - i.e. "walk a point along
  // this edge and read off its real 3D coordinates", for copying into a
  // new problem's JSON instead of solving for them by hand.
  pickPointOn(point) {
    const tolerance = Problem.#pickLineTolerance;
    let best = null;
    let bestDistance = Infinity;

    for(let index = 0; index < this.elements.length; index = index + 1) {
      const element = this.elements[index];
      if(element.type !== 'segment' || element.tag === 'goal') {
        continue;
      }
      const view = this.elementsView[index];
      if(view === null) {
        continue;
      }
      const distance = Camera.distancePointToLine2d(point.x, point.y, view.x1, view.y1, view.x2, view.y2);
      if(distance <= tolerance && distance < bestDistance) {
        best = index;
        bestDistance = distance;
      }
    }

    if(best === null) {
      return null;
    }

    const element = this.elements[best];
    const view = this.elementsView[best];
    const t = Camera.paramOf2DPoint(point.x, point.y, view.ax, view.ay, view.bx, view.by);
    const coordinates = [
      element.aPoint[0] + t * (element.bPoint[0] - element.aPoint[0]),
      element.aPoint[1] + t * (element.bPoint[1] - element.aPoint[1]),
      element.aPoint[2] + t * (element.bPoint[2] - element.aPoint[2]),
    ];

    return { index: best, t: t, coordinates: coordinates };
  }

  // Undo is a stack of full `elements` snapshots taken right before each
  // human-caused change (enabling a vertex, adding a construction, extending
  // a segment into a line) - simpler and more robust than tracking a typed
  // command per action, at the cost of a bit more memory (elements arrays
  // here are always tiny, so that's a non-issue).
  #pushUndoSnapshot() {
    this.#undoStack.push(structuredClone(this.elements));
  }

  undo() {
    if(this.#undoStack.length > 0) {
      this.elements = this.#undoStack.pop();
      // Views are projection caches - the next draw() rebuilds them from
      // the restored elements. Nulls keep the array length in sync so no
      // stale cache entry can be read as another element's position.
      this.elementsView = this.elements.map(() => null);
    }
    this.selected = null;
    this.#syncProgress();
  }

  reset() {
    this.#applyElements(this.#originalData.elements, []);
    this.#syncProgress();
  }

  #applyElements(elements, undoStack) {
    this.elements = structuredClone(elements);
    this.#undoStack = structuredClone(undoStack);
    this.selected = null;

    // Fresh problem data never has `enabled` (only ever-authored `visible`);
    // resumed saved progress already has it from whatever state it was saved
    // in, and must NOT be reset back to the original `visible` default.
    for(const element of this.elements) {
      if(element.type === 'point' && element.tag === 'given' && element.enabled === undefined) {
        element.enabled = element.visible === true;
      }
    }

    this.#resolveElementPoints();
    this.#autoIntersectAll();
    this.#buildHull();
    // Projection caches stay empty until the first draw(svg, camera):
    // only the live camera knows the element size, so only draw() can
    // project. draw() runs synchronously right after load().
    this.elementsView = this.elements.map(() => null);
  }

  // The solid's own vertices never change after load (only constructed
  // elements are added by the player), so the hull that hidden-line testing
  // occludes against is fixed for the whole session - built once here.
  #buildHull() {
    const candidates = [];
    for(const element of this.elements) {
      if(element.type === 'point' && element.tag === 'given') {
        candidates.push(element.coordinates);
      }
    }

    // A given point some problems place exactly on an existing edge (to
    // mark where a cutting plane meets it) can never itself be a hull
    // vertex - excluding it keeps buildConvexHullTriangles's triangle count
    // (and every later per-point occlusion test's cost, which loops over
    // all of them) down to the solid's own actual corners.
    const hullPoints = candidates.filter((point, index) => this.#isBetweenOtherPoints(point, candidates, index) === false);
    this.#hullTriangles = Geometry.buildConvexHullTriangles(hullPoints);
  }

  #isBetweenOtherPoints(point, points, selfIndex) {
    for(let i = 0; i < points.length; i = i + 1) {
      if(i === selfIndex) {
        continue;
      }
      for(let j = i + 1; j < points.length; j = j + 1) {
        if(j === selfIndex) {
          continue;
        }
        if(Geometry.isPointBetween(points[i], points[j], point)) {
          return true;
        }
      }
    }
    return false;
  }

  // Unlike the hull, segments themselves keep changing (the player adds
  // constructed ones), so this re-runs on every draw() rather than once.
  //
  // `hiddenRange` (every segment gets one, given or constructed - it's what
  // a double-click's extended portion of a given edge needs too, once that
  // portion runs past the edge's own two endpoints) is genuinely "where is
  // this line occluded from the view direction" (see
  // findOccludedRangeAlongDirection) - NOT "where does it pass through the
  // solid's volume", which is a different question whenever the line isn't
  // running parallel to the view direction (the common case): a point well
  // outside the solid can still be in its shadow, so a line at an angle to
  // the view direction keeps being hidden well past where it exits the
  // solid's own volume.
  //
  // Given edges additionally keep the simple whole-edge `hidden` boolean -
  // a straight edge of a convex solid is provably all-hidden or all-visible
  // from a fixed view direction, never partly either (see the
  // buildConvexHullTriangles comment history), so there's no need to run
  // the (much more expensive) range search just to get a single boolean.
  // Unlike the hull, segments themselves keep changing (the player adds
  // constructed ones), so this re-runs on every draw() rather than once.
  // viewDirection is the camera looking direction in degega coordinates
  // (Camera.fromThree(view.forward)) - the same ray the old oblique
  // direction described, so the occlusion math is unchanged.
  //
  // `hiddenRange` (every segment gets one, given or constructed - it's what
  // a double-click's extended portion of a given edge needs too, once that
  // portion runs past the edge's own two endpoints) is genuinely "where is
  // this line occluded from the view direction" (see
  // findOccludedRangeAlongDirection) - NOT "where does it pass through the
  // solid's volume", which is a different question whenever the line isn't
  // running parallel to the view direction (the common case): a point well
  // outside the solid can still be in its shadow, so a line at an angle to
  // the view direction keeps being hidden well past where it exits the
  // solid's own volume.
  //
  // Given edges additionally keep the simple whole-edge `hidden` boolean -
  // a straight edge of a convex solid is provably all-hidden or all-visible
  // from a fixed view direction, never partly either (see the
  // buildConvexHullTriangles comment history), so there's no need to run
  // the (much more expensive) range search just to get a single boolean.
  #computeHiddenSegments(viewDirection) {
    for(const element of this.elements) {
      if(element.type !== 'segment') {
        continue;
      }

      const direction = Geometry.sub3(element.bPoint, element.aPoint);
      element.hiddenRange = Geometry.findOccludedRangeAlongDirection(
        this.#hullTriangles, element.aPoint, direction, viewDirection
      );

      if(element.tag === 'given') {
        const midpoint = [
          (element.aPoint[0] + element.bPoint[0]) / 2,
          (element.aPoint[1] + element.bPoint[1]) / 2,
          (element.aPoint[2] + element.bPoint[2]) / 2,
        ];
        element.hidden = Geometry.isPointOccludedAlongDirection(this.#hullTriangles, midpoint, viewDirection);
      }
    }
  }

  extend(index) {
    const element = this.elements[index];
    if(element.type === 'segment' && element.display === 'segment') {
      this.#pushUndoSnapshot();
      element.display = 'both';
      this.#syncProgress();
    }
  }

  // draw() calls this on every redraw (selecting, deselecting, panning
  // markers, ...), not just when a new element was actually added - logging
  // on every one of those would repeat the same "missing" lines constantly.
  // Only logging when elements.length has changed since the last log still
  // covers every real change (add, undo) without the noise in between.
  #lastGoalLogElementCount = -1;

  checkGoal() {
    const goalElements = this.elements.filter((element) => element.tag === 'goal');
    if(goalElements.length === 0) {
      return false;
    }

    const shouldLog = this.elements.length !== this.#lastGoalLogElementCount;
    let allSatisfied = true;

    for(const goal of goalElements) {
      if(this.#isGoalSatisfied(goal, shouldLog) === false) {
        allSatisfied = false;
      }
    }

    if(shouldLog) {
      this.#lastGoalLogElementCount = this.elements.length;
    }

    return allSatisfied;
  }

  #isGoalSatisfied(goal, shouldLog) {
    if(goal.type === 'point') {
      const satisfied = this.#anyConstructedPointMatches(goal.coordinates);
      if(satisfied === false && shouldLog) {
        this.#log('[goal] missing point at', goal.coordinates);
      }
      return satisfied;
    }

    // A plane goal is satisfied only once every one of its edges (each
    // consecutive pair of vertices, wrapping around) has been drawn as its
    // own line - there's no other way to check "the player filled in this
    // whole cross-section" than checking it edge by edge.
    if(goal.type === 'plane') {
      let allEdgesSatisfied = true;
      for(let i = 0; i < goal.vertices.length; i = i + 1) {
        const a = goal.vertices[i];
        const b = goal.vertices[(i + 1) % goal.vertices.length];
        if(this.#anyLinePasses(a, b) === false) {
          allEdgesSatisfied = false;
          if(shouldLog) {
            this.#log('[goal] missing plane edge from', a, 'to', b);
          }
        }
      }
      return allEdgesSatisfied;
    }

    const satisfied = this.#anyLinePasses(goal.aPoint, goal.bPoint);
    if(satisfied === false && shouldLog) {
      this.#log('[goal] missing segment from', goal.aPoint, 'to', goal.bPoint);
    }
    return satisfied;
  }

  #syncProgress() {
    if(this.checkGoal()) {
      this.#log('[goal] problem solved, saving progress');
      this.saveProgress();
    } else {
      Problem.clearProgress(this.id);
    }
  }

  // enabled !== true excludes a point the auto-intersect cascade found on
  // its own but the player never actually clicked - same rule as anywhere
  // else in the game: an auto-found point only counts once it's revealed.
  // A revealed given vertex counts too: a goal point sitting exactly on a
  // hidden solid vertex (level 3.2) can never grow a second, constructed
  // point next to it (#findPointIndexAt always finds the given one first),
  // so the player's explicit reveal IS the construction there. Still
  // requires visible !== true: a point authored visible needed no action,
  // and must not satisfy anything on its own.
  #anyConstructedPointMatches(target) {
    for(const element of this.elements) {
      if(element.type !== 'point' || element.enabled !== true) {
        continue;
      }
      if(element.tag === 'constructed') {
        if(Geometry.pointsEqual3(element.coordinates, target)) {
          return true;
        }
      } else if(element.tag === 'given' && element.visible !== true) {
        if(Geometry.pointsEqual3(element.coordinates, target)) {
          return true;
        }
      }
    }
    return false;
  }

  #anyLinePasses(pointA, pointB) {
    for(const element of this.elements) {
      if(element.type === 'segment' && element.tag !== 'goal') {
        const line = { point: element.aPoint, dir: Geometry.sub3(element.bPoint, element.aPoint) };
        if(Geometry.pointOnLine3d(line, pointA) && Geometry.pointOnLine3d(line, pointB)) {
          return true;
        }
      }
    }
    return false;
  }

  // Whether a constructed element matches a goal (segment or plane edge).
  isSolutionElement(element) {
    return this.#isSolution(element);
  }

  // The goal's own spans (not just whether one matches), so only those
  // spans paint green - same match rule as #isSolutionSegment, but
  // returning where each goal edge sits in the element's own t-space
  // (0=aPoint, 1=bPoint, extrapolated beyond).
  solutionRanges(element) {
    return this.#solutionRanges(element);
  }

  #isSolutionPoint(element) {
    for(const goal of this.elements) {
      if(goal.tag !== 'goal') {
        continue;
      }
      if(goal.type === 'point') {
        if(Geometry.pointsEqual3(element.coordinates, goal.coordinates)) {
          return true;
        }
      } else if(goal.type === 'segment') {
        if(goal.aPoint !== undefined && Geometry.pointsEqual3(element.coordinates, goal.aPoint)) {
          return true;
        }
        if(goal.bPoint !== undefined && Geometry.pointsEqual3(element.coordinates, goal.bPoint)) {
          return true;
        }
      } else if(goal.type === 'plane' && goal.vertices !== undefined) {
        for(const vertex of goal.vertices) {
          if(Geometry.pointsEqual3(element.coordinates, vertex)) {
            return true;
          }
        }
      }
    }
    return false;
  }

  // A construction counts as "solution" when its infinite line carries a
  // goal edge - so a plane goal's implied edges (consecutive vertex pairs,
  // wrapping around) are checked the same way a plain segment goal's own
  // two points are. Only the goal's own span is painted green though (see
  // #solutionRanges): the rest of the line stays gray.
  #isSolutionSegment(element) {
    const line = { point: element.aPoint, dir: Geometry.sub3(element.bPoint, element.aPoint) };
    for(const goal of this.elements) {
      if(goal.tag !== 'goal') {
        continue;
      }
      if(goal.type === 'segment') {
        if(Geometry.pointOnLine3d(line, goal.aPoint) && Geometry.pointOnLine3d(line, goal.bPoint)) {
          return true;
        }
      } else if(goal.type === 'plane') {
        for(let i = 0; i < goal.vertices.length; i = i + 1) {
          const a = goal.vertices[i];
          const b = goal.vertices[(i + 1) % goal.vertices.length];
          if(Geometry.pointOnLine3d(line, a) && Geometry.pointOnLine3d(line, b)) {
            return true;
          }
        }
      }
    }
    return false;
  }

  #isSolution(element) {
    if(element.type === 'point') {
      return this.#isSolutionPoint(element);
    }
    if(element.type === 'segment') {
      return this.#isSolutionSegment(element);
    }
    return false;
  }

  #tryCombo(indexA, indexB) {
    const a = this.elements[indexA];
    const b = this.elements[indexB];

    this.#log('[combo] selected', indexA, a.type, 'and', indexB, b.type);

    // Line+line skips the generic already-constructed-from-this-exact-pair
    // check below: #addIntersectionPoint does its own (more general, by
    // actual location rather than by which two indexes were clicked) check,
    // and enables the point it finds instead of just silently bailing out.
    if(a.type === 'segment' && b.type === 'segment') {
      this.#addIntersectionPoint(indexA, indexB);
      return;
    }

    if(this.#alreadyConstructed(indexA, indexB)) {
      this.#log('[combo] already constructed from', indexA, indexB, '- skipping');
      return;
    }

    if(a.type === 'point' && b.type === 'point') {
      this.#addSegment(indexA, indexB, 'both');
    } else if(a.type === 'segment' && b.type === 'point') {
      this.#addParallelLine(indexB, indexA);
    } else if(a.type === 'point' && b.type === 'segment') {
      this.#log('[combo] a parallel line needs the line selected first, then the point - ignoring point-then-line order');
    }
  }

  #matchesFromIndexes(element, indexA, indexB) {
    if(element.fromIndexes === undefined) {
      return false;
    }
    const from = element.fromIndexes;
    if(from[0] === indexA && from[1] === indexB) {
      return true;
    }
    if(from[0] === indexB && from[1] === indexA) {
      return true;
    }
    return false;
  }

  #alreadyConstructed(indexA, indexB) {
    for(const element of this.elements) {
      if(element.tag === 'constructed') {
        if(this.#matchesFromIndexes(element, indexA, indexB)) {
          return true;
        }
      }
    }
    return false;
  }

  #addIntersectionPoint(indexA, indexB) {
    const a = this.elements[indexA];
    const b = this.elements[indexB];

    const lineA = { point: a.aPoint, dir: Geometry.sub3(a.bPoint, a.aPoint) };
    const lineB = { point: b.aPoint, dir: Geometry.sub3(b.bPoint, b.aPoint) };

    if(Geometry.areParallel3(lineA, lineB)) {
      this.#log('[intersect] rejected: lines are parallel, no unique intersection');
      return;
    }

    if(Geometry.areCoplanar(lineA, lineB) === false) {
      this.#log('[intersect] rejected: lines are skew (apparent intersection only in the projection)');
      return;
    }

    const point3d = Geometry.intersectLines3d(lineA, lineB);
    if(point3d === null) {
      this.#log('[intersect] rejected: could not compute intersection');
      return;
    }

    const existingIndex = this.#findPointIndexAt(point3d);
    if(existingIndex !== null) {
      const existing = this.elements[existingIndex];
      if(existing.enabled !== true) {
        this.#log('[intersect] point already exists at', point3d, '- enabling it');
        this.#pushUndoSnapshot();
        existing.enabled = true;
        // No new element was pushed here, so #pushElement's own
        // #syncProgress() call never fires - this enable can, by itself,
        // satisfy a point goal (tryIntersectNear calls #tryCombo directly,
        // bypassing select()'s own sync call too), so sync explicitly.
        this.#syncProgress();
      } else {
        this.#log('[intersect] point already exists at', point3d, '- already enabled');
      }
      return;
    }

    this.#log('[intersect] created intersection point at', point3d);

    const element = {
      type: 'point',
      tag: 'constructed',
      coordinates: point3d,
      enabled: true,
      fromIndexes: [indexA, indexB],
    };

    this.#pushElement(element);
  }

  #addParallelLine(pointIndex, lineIndex) {
    const point = this.elements[pointIndex];
    const line = this.elements[lineIndex];

    const directionX = line.bPoint[0] - line.aPoint[0];
    const directionY = line.bPoint[1] - line.aPoint[1];
    const directionZ = line.bPoint[2] - line.aPoint[2];

    const secondPoint = [
      point.coordinates[0] + directionX,
      point.coordinates[1] + directionY,
      point.coordinates[2] + directionZ,
    ];

    const element = {
      type: 'segment',
      tag: 'constructed',
      points: [pointIndex, secondPoint],
      display: 'line',
      fromIndexes: [pointIndex, lineIndex],
    };

    element.aPoint = this.#resolvePoint(pointIndex);
    element.bPoint = this.#resolvePoint(secondPoint);

    this.#log('[combo] created parallel line through', pointIndex, 'parallel to', lineIndex);
    this.#pushElement(element);
  }

  #addSegment(indexA, indexB, display) {
    const element = {
      type: 'segment',
      tag: 'constructed',
      points: [indexA, indexB],
      display: display,
      fromIndexes: [indexA, indexB],
    };

    element.aPoint = this.#resolvePoint(indexA);
    element.bPoint = this.#resolvePoint(indexB);

    this.#log('[combo] created segment from', indexA, 'to', indexB, 'display', display);

    this.#pushElement(element);
  }

  // Views are derived from the live camera frame at draw() time, so a
  // newly pushed element only gets its projected view when a frame is
  // current (always true during play - load() draws synchronously right
  // after). A null view simply means "not projected yet"; draw() fills it.
  #viewFor(element) {
    if(this.view === null) {
      return null;
    }
    if(element.type === 'point') {
      return this.#buildPointView(element, this.view);
    }
    if(element.type === 'segment') {
      return this.#buildSegmentView(element, this.view);
    }
    if(element.type === 'plane') {
      return this.#buildPlaneView(element, this.view);
    }
    return null;
  }

  #pushElement(element) {
    this.#pushUndoSnapshot();
    this.elements.push(element);
    this.elementsView.push(this.#viewFor(element));

    if(element.type === 'segment') {
      this.#autoIntersectNewLine(this.elements.length - 1);
    }

    this.#syncProgress();
  }

  // Every new line immediately intersects against every other line already
  // on the drawing (not just the one the player explicitly picked) - this
  // one #pushElement call already took the single undo snapshot above, so
  // the whole cascade (the line plus everything it spawns) undoes as one
  // human step, not one step per point.
  #autoIntersectNewLine(newIndex) {
    const upperBound = this.elements.length;

    for(let index = 0; index < upperBound; index = index + 1) {
      if(index === newIndex) {
        continue;
      }
      this.#maybeAddCrossingPoint(newIndex, index);
    }
  }

  // Points at every real 3D crossing of the starting lines exist from the
  // start (unmarked, disabled) - the game logic is "all points are already
  // added", revealing them is the player's job. Same pairwise rule as the
  // new-line cascade, just run over the whole loaded set instead of one
  // newcomer (points pushed here get their views from #buildElementsView
  // below, which rebuilds the full array from scratch).
  #autoIntersectAll() {
    const upperBound = this.elements.length;

    for(let first = 0; first < upperBound; first = first + 1) {
      for(let second = first + 1; second < upperBound; second = second + 1) {
        this.#maybeAddCrossingPoint(first, second);
      }
    }
  }

  // One pairwise check shared by both cascades: two non-goal segments whose
  // infinite lines truly cross in 3D (not parallel, not skew, not already a
  // point) spawn the crossing as a disabled constructed point.
  #maybeAddCrossingPoint(indexA, indexB) {
    const a = this.elements[indexA];
    const b = this.elements[indexB];
    if(a.type !== 'segment' || b.type !== 'segment' || a.tag === 'goal' || b.tag === 'goal') {
      return;
    }

    const lineA = { point: a.aPoint, dir: Geometry.sub3(a.bPoint, a.aPoint) };
    const lineB = { point: b.aPoint, dir: Geometry.sub3(b.bPoint, b.aPoint) };
    if(Geometry.areParallel3(lineA, lineB)) {
      return;
    }
    if(Geometry.areCoplanar(lineA, lineB) === false) {
      return;
    }

    const point3d = Geometry.intersectLines3d(lineA, lineB);
    if(point3d === null || this.#pointExistsAt(point3d)) {
      return;
    }

    this.#log('[auto-intersect] line', indexA, 'crosses line', indexB, 'at', point3d);
    const point = {
      type: 'point',
      tag: 'constructed',
      coordinates: point3d,
      enabled: false,
      fromIndexes: [indexA, indexB],
    };
    this.elements.push(point);
    this.elementsView.push(this.#viewFor(point));
  }

  #pointExistsAt(coordinates) {
    return this.#findPointIndexAt(coordinates) !== null;
  }

  // A 'goal' point never counts as "already existing" here - it's an
  // invisible target marker that happens to sit exactly where the correct
  // answer does, not a real point on the drawing. Matching it by coordinate
  // would "find" it instead of creating the actual constructed point the
  // player earned, and checkGoal() (which only counts tag:'constructed'
  // points) would then never see a match.
  #findPointIndexAt(coordinates) {
    for(let index = 0; index < this.elements.length; index = index + 1) {
      const element = this.elements[index];
      if(element.type === 'point' && element.tag !== 'goal' && Geometry.pointsEqual3(element.coordinates, coordinates)) {
        return index;
      }
    }
    return null;
  }

  // No-op kept for API compatibility: markers now draw directly in screen
  // pixels, so they are a constant screen size by construction - pan and
  // zoom need no marker fix-up pass, only a redraw.
  refreshMarkers() {
  }

  // Full redraw for one camera state. The svg draws in raw screen pixels:
  // viewBox is reset to the element's own pixel size, so one unit right or
  // down on any drawn shape is one screen pixel right or down - no
  // letterboxing, no aspect correction, nothing that could stretch.
  draw(svg, camera) {
    const width = svg.clientWidth > 0 ? svg.clientWidth : 640;
    const height = svg.clientHeight > 0 ? svg.clientHeight : 480;
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    this.view = Camera.deriveView(camera, width, height);
    this.#buildElementsView();
    this.#computeHiddenSegments(Camera.fromThree(this.view.forward));
    this.#ensureLayers(svg);

    while(this.#linesLayer(svg).firstChild) {
      this.#linesLayer(svg).firstChild.remove();
    }
    while(this.#pointsLayer(svg).firstChild) {
      this.#pointsLayer(svg).firstChild.remove();
    }
    while(this.#debugLayer(svg).firstChild) {
      this.#debugLayer(svg).firstChild.remove();
    }

    const solved = this.checkGoal();

    for(let index = 0; index < this.elements.length; index = index + 1) {
      const element = this.elements[index];
      if(element.tag !== 'given' && element.tag !== 'goal') {
        if(solved === false || this.#isSolution(element) === false) {
          this.#drawElement(svg, index, solved);
        }
      }
    }

    for(let index = 0; index < this.elements.length; index = index + 1) {
      const element = this.elements[index];
      if(element.tag === 'given') {
        if(solved === false || this.#isSolution(element) === false) {
          this.#drawElement(svg, index, solved);
        }
      }
    }

    // The whole matching construction turns solid green once it satisfies a
    // goal - not just the goal's own two points - so it's drawn here, on
    // top of everything drawn so far, instead of in its normal place above.
    if(solved === true) {
      for(let index = 0; index < this.elements.length; index = index + 1) {
        const element = this.elements[index];
        if(element.tag !== 'goal' && this.#isSolution(element) === true) {
          this.#drawElement(svg, index, solved);
        }
      }
    }

    // The goal fills mark the answer: players see them once solved (like the
    // app). The F2 solution flag previews them unsolved, so framing can be
    // checked without solving first. Solution-line highlights stay
    // solved-only either way.
    if(solved === true || this.showSolution === true) {
      for(const element of this.elements) {
        if(element.tag === 'goal' && element.type === 'plane') {
          this.#drawGoalPolygon(svg, element);
        }
      }
      for(const loop of this.#solutionSectionLoops()) {
        this.#drawPolygon(svg, loop.map((vertex) => Camera.projectPoint(vertex, this.view)), 'goal-polygon');
      }
    }
    // Goal elements themselves draw full green once solved (flag preview
    // included, same as the fills): a line goal draws whole, a segment goal
    // only its span - the display field on the goal says which.
    if(solved === true || this.showSolution === true) {
      for(let index = 0; index < this.elements.length; index = index + 1) {
        const element = this.elements[index];
        if(element.tag === 'goal' && element.type === 'segment') {
          this.#drawGoalSegment(svg, index);
        }
      }
    }

    if(this.debugHitAreas === true) {
      this.#drawDebugHitAreas(svg);
    }
  }

  #drawGoalPolygon(svg, element) {
    const points = element.vertices.map((vertex) => Camera.projectPoint(vertex, this.view));
    this.#drawPolygon(svg, points, 'goal-polygon');
  }
  // Goal strokes: no hit area, no selection - the answer overlay only.
  // Missing display means a plain segment goal (segment span only).
  // Line goals clip to the live viewport, so they always bleed exactly to
  // the window edges like every other extended line.
  #drawGoalSegment(svg, index) {
    const element = this.elements[index];
    const view = this.elementsView[index];
    if(view === null || view === undefined) {
      return;
    }
    const layer = this.#linesLayer(svg);
    const display = element.display === undefined ? 'segment' : element.display;
    if(display === 'segment' || display === 'both') {
      for(const piece of this.#splitByHiddenRange(0, 1, element)) {
        const line = this.#makeLine(
          view.ax + piece.start * (view.bx - view.ax), view.ay + piece.start * (view.by - view.ay),
          view.ax + piece.end * (view.bx - view.ax), view.ay + piece.end * (view.by - view.ay),
          'goal-segment', index
        );
        if(piece.hidden === true) {
          line.classList.add('hidden');
        }
        layer.append(line);
      }
    }
    if(display === 'line' || display === 'both') {
      const range = this.#visibleTRange(view);
      if(range !== null) {
        for(const piece of this.#splitByHiddenRange(range.tStart, range.tEnd, element)) {
          const line = this.#makeLine(
            view.ax + piece.start * (view.bx - view.ax), view.ay + piece.start * (view.by - view.ay),
            view.ax + piece.end * (view.bx - view.ax), view.ay + piece.end * (view.by - view.ay),
            'goal-segment', index
          );
          if(piece.hidden === true) {
            line.classList.add('hidden');
          }
          layer.append(line);
        }
      }
    }
  }
  // Section levels carry the answer as segment goals forming a closed loop
  // (like the app, which fills the solved section). Chain the goal segments
  // by matching endpoints; each closed loop of 3+ points becomes a fill.
  // Edges are already drawn green as solution lines - only the fill is new.
  #solutionSectionLoops() {
    const loops = [];
    const unused = this.elements.filter((element) => element.tag === 'goal' && element.type === 'segment' && element.aPoint !== undefined && element.bPoint !== undefined);
    const keyOf = (point) => point.map((v) => v.toFixed(6)).join(',');
    while(unused.length > 0) {
      const first = unused.shift();
      const loop = [first.aPoint, first.bPoint];
      let closed = false;
      const limit = unused.length + 1;
      for(let guard = 0; guard < limit; guard = guard + 1) {
        const endKey = keyOf(loop[loop.length - 1]);
        if(endKey === keyOf(loop[0]) && loop.length > 2) {
          closed = true;
          break;
        }
        const next = unused.findIndex((element) => keyOf(element.aPoint) === endKey || keyOf(element.bPoint) === endKey);
        if(next === -1) {
          break;
        }
        const element = unused.splice(next, 1)[0];
        if(keyOf(element.aPoint) === endKey) {
          loop.push(element.bPoint);
        } else {
          loop.push(element.aPoint);
        }
      }
      if(closed === true) {
        loop.pop();
      }
      if(closed === true && loop.length >= 3) {
        loops.push(loop);
      }
    }
    return loops;
  }

  // `points` are already-projected 2D screen coordinates ({x,y}), same as
  // any other element's cached elementsView entry - callers project their
  // own 3D vertices first (#drawGoalPolygon does this live every draw() call
  // since goal vertices are cheap to re-project; #drawPlane instead reuses
  // its element's cached elementsView, like #drawSegment/#drawPoint do).
  #drawPolygon(svg, points, className) {
    if(points.length < 3) {
      return;
    }

    const polygon = document.createElementNS(Problem.#svgNamespace, 'polygon');
    polygon.setAttribute('points', points.map((point) => `${point.x},${point.y}`).join(' '));
    polygon.setAttribute('class', className);

    const layer = this.#linesLayer(svg);
    layer.insertBefore(polygon, layer.firstChild);
  }

  #ensureLayers(svg) {
    if(this.#linesLayer(svg) === null) {
      const lines = document.createElementNS(Problem.#svgNamespace, 'g');
      lines.setAttribute('class', 'degega-layer-lines');
      svg.append(lines);
    }
    if(this.#pointsLayer(svg) === null) {
      const points = document.createElementNS(Problem.#svgNamespace, 'g');
      points.setAttribute('class', 'degega-layer-points');
      svg.append(points);
    }
    if(this.#debugLayer(svg) === null) {
      const debug = document.createElementNS(Problem.#svgNamespace, 'g');
      debug.setAttribute('class', 'degega-layer-debug');
      svg.append(debug);
    }
  }

  #linesLayer(svg) {
    return svg.querySelector('.degega-layer-lines');
  }

  #pointsLayer(svg) {
    return svg.querySelector('.degega-layer-points');
  }

  #debugLayer(svg) {
    return svg.querySelector('.degega-layer-debug');
  }

  // Shows the true pick shapes: a circle of the point tolerance around
  // every point, the visible span of every segment. What is painted here is
  // exactly what tryIntersectNear/findPointNear/pickLineNear measure.
  #drawDebugHitAreas(svg) {
    const layer = this.#debugLayer(svg);

    for(let index = 0; index < this.elements.length; index = index + 1) {
      const element = this.elements[index];
      if(element.tag === 'goal') {
        continue;
      }
      const view = this.elementsView[index];
      if(view === null || view === undefined) {
        continue;
      }

      if(element.type === 'point') {
        const circle = document.createElementNS(Problem.#svgNamespace, 'circle');
        circle.setAttribute('cx', view.x);
        circle.setAttribute('cy', view.y);
        circle.setAttribute('r', Problem.#pointPickRadius);
        circle.setAttribute('class', 'debug-hit-area-point');
        circle.setAttribute('data-index', index);
        layer.append(circle);
        continue;
      }

      if(element.type === 'segment') {
        this.#appendDebugLine(layer, view.x1, view.y1, view.x2, view.y2);
      }
    }
  }

  #appendDebugLine(layer, x1, y1, x2, y2) {
    const line = document.createElementNS(Problem.#svgNamespace, 'line');
    line.setAttribute('x1', x1);
    line.setAttribute('y1', y1);
    line.setAttribute('x2', x2);
    line.setAttribute('y2', y2);
    line.setAttribute('class', 'debug-hit-area-line');
    layer.append(line);
  }

  #drawElement(svg, index, solved) {
    const element = this.elements[index];
    if(element.type === 'point') {
      this.#drawPoint(svg, index, solved);
    } else if(element.type === 'segment') {
      this.#drawSegment(svg, index, solved);
    } else if(element.type === 'plane') {
      this.#drawPlane(svg, index);
    }
  }

  #drawPlane(svg, index) {
    const element = this.elements[index];
    const view = this.elementsView[index];
    this.#drawPolygon(svg, view.points, this.#planeClassName(element));
  }

  #planeClassName(element) {
    if(element.tag === 'given') {
      return 'given-plane-polygon';
    }
    return 'construction-plane-polygon';
  }

  // One visible circle, drawn directly in screen pixels - no invisible
  // hit twin, no zoom-compensating transform. Clicks never go through the
  // DOM: game.js asks findPointNear/pickLineNear geometrically, so the
  // painted marker and the clickable area are the same thing by design.
  #drawPoint(svg, index, solved) {
    const element = this.elements[index];
    const view = this.elementsView[index];
    if(view === null || view === undefined) {
      return;
    }
    const layer = this.#pointsLayer(svg);

    const circle = document.createElementNS(Problem.#svgNamespace, 'circle');
    circle.setAttribute('cx', view.x);
    circle.setAttribute('cy', view.y);
    circle.setAttribute('r', Problem.#pointRadius);
    circle.setAttribute('stroke-width', Problem.#pointStrokeWidth);
    circle.setAttribute('data-index', index);
    circle.setAttribute('class', this.#pointClassName(element));

    // Only revealed points go green: a goal corner the player never
    // uncovered stays undiscovered (invisible), only the goal itself -
    // its spans and fill - is painted.
    if(solved && element.enabled === true && this.#isSolutionPoint(element)) {
      circle.classList.add('solution');
    }

    if(index === this.selected) {
      circle.classList.add('selected');
    }

    layer.append(circle);
  }

  #pointClassName(element) {
    if(element.enabled !== true) {
      return 'vertex-point';
    }
    if(element.tag === 'given') {
      return 'given-point';
    }
    return 'construction-point';
  }

  // Where the element's infinite line is visible on screen right now, in
  // element t-space (0 = aPoint, 1 = bPoint, extrapolated). The viewport is
  // the clip box - recomputed from the live camera every draw - so extended
  // lines always reach exactly the window edges at any zoom or aspect.
  #visibleTRange(view) {
    const rect = { xmin: 0, ymin: 0, xmax: this.view.width, ymax: this.view.height };
    const dx = view.bx - view.ax;
    const dy = view.by - view.ay;
    const length = Math.hypot(dx, dy);
    if(length === 0) {
      return null;
    }
    const reach = 2 * (this.view.width + this.view.height);
    const ux = dx / length;
    const uy = dy / length;
    const clipped = Camera.clipSegmentToRect(
      view.ax - ux * reach, view.ay - uy * reach,
      view.ax + ux * reach, view.ay + uy * reach,
      rect
    );
    if(clipped === null) {
      return null;
    }
    return {
      tStart: Camera.paramOf2DPoint(clipped.x1, clipped.y1, view.ax, view.ay, view.bx, view.by),
      tEnd: Camera.paramOf2DPoint(clipped.x2, clipped.y2, view.ax, view.ay, view.bx, view.by),
    };
  }

  #drawSegment(svg, index, solved) {
    const element = this.elements[index];
    const view = this.elementsView[index];
    if(view === null || view === undefined) {
      return;
    }
    const layer = this.#linesLayer(svg);

    if(element.display === 'segment' || element.display === 'both') {
      const coreClassName = this.#segmentClassName(element);
      this.#drawLineShape(layer, view.ax, view.ay, view.bx, view.by, 0, 1, coreClassName, index, element, solved);
    }

    if(element.display === 'line' || element.display === 'both') {
      const range = this.#visibleTRange(view);
      if(range !== null) {
        this.#drawLineShape(layer, view.ax, view.ay, view.bx, view.by, range.tStart, range.tEnd, 'construction-line', index, element, solved);
      }
    }
  }

  // ax,ay,bx,by is always the element's own full aPoint->bPoint screen line;
  // tStart/tEnd (0=aPoint, 1=bPoint, extrapolated beyond either end for the
  // extended-line rendering) is just which portion of it to actually draw
  // this time. Splitting by element.hiddenRange here - rather than drawing
  // the whole [tStart,tEnd] span in one piece - is what lets a line that
  // passes through the solid and back out show solid/dashed/solid instead
  // of being one dashed (or one solid) piece end to end. No invisible hit
  // twin: picking measures the same cached span geometrically.
  #drawLineShape(layer, x1, y1, x2, y2, tStart, tEnd, className, index, element, solved) {
    const dx = x2 - x1;
    const dy = y2 - y1;

    for(const piece of this.#splitByHiddenRange(tStart, tEnd, element)) {
      for(const span of this.#greenSubSpans(piece, element, solved)) {
        const line = this.#makeLine(
          x1 + span.start * dx, y1 + span.start * dy,
          x1 + span.end * dx, y1 + span.end * dy,
          className, index
        );

        if(piece.hidden === true) {
          line.classList.add('hidden');
        }

        // Only the goal's own span goes green - every other part of the
        // line (extensions included) stays gray.
        if(span.green === true) {
          line.classList.add('solution');
        }

        if(index === this.selected) {
          line.classList.add('selected');
        }

        layer.append(line);
      }
    }
  }

  // Green sub-spans of one hidden-split piece: the goal edges lying on this
  // element's line, in element t-space (0=aPoint, 1=bPoint, extrapolated
  // beyond either end). Anything outside those spans keeps its normal color.
  #greenSubSpans(piece, element, solved) {
    const plain = [{ start: piece.start, end: piece.end, green: false }];
    if(solved !== true || element.type !== 'segment') {
      return plain;
    }
    const ranges = this.#solutionRanges(element);
    if(ranges.length === 0) {
      return plain;
    }
    const cuts = [piece.start, piece.end];
    for(const range of ranges) {
      if(range[0] > piece.start && range[0] < piece.end) {
        cuts.push(range[0]);
      }
      if(range[1] > piece.start && range[1] < piece.end) {
        cuts.push(range[1]);
      }
    }
    cuts.sort((a, b) => a - b);
    const epsilon = 1e-9;
    const spans = [];
    for(let i = 0; i + 1 < cuts.length; i = i + 1) {
      if(cuts[i + 1] - cuts[i] < epsilon) {
        continue;
      }
      const mid = (cuts[i] + cuts[i + 1]) / 2;
      const green = ranges.some((range) => mid >= range[0] - epsilon && mid <= range[1] + epsilon);
      spans.push({ start: cuts[i], end: cuts[i + 1], green: green });
    }
    return spans.length > 0 ? spans : plain;
  }

  // Goal edges carried by this element's infinite line, as [t0,t1] pairs in
  // the element's own t-space. Same match rule as #isSolutionSegment, but
  // returning where the goal sits instead of just whether one matches.
  #solutionRanges(element) {
    if(element.aPoint === undefined || element.bPoint === undefined) {
      return [];
    }
    const dir = Geometry.sub3(element.bPoint, element.aPoint);
    const len2 = dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2];
    if(len2 === 0) {
      return [];
    }
    const project = (p) => ((p[0] - element.aPoint[0]) * dir[0] + (p[1] - element.aPoint[1]) * dir[1] + (p[2] - element.aPoint[2]) * dir[2]) / len2;
    const line = { point: element.aPoint, dir: dir };
    const ranges = [];
    const consider = (a, b) => {
      if(a === undefined || b === undefined) {
        return;
      }
      if(Geometry.pointOnLine3d(line, a) && Geometry.pointOnLine3d(line, b)) {
        const t0 = project(a);
        const t1 = project(b);
        ranges.push([Math.min(t0, t1), Math.max(t0, t1)]);
      }
    };
    for(const goal of this.elements) {
      if(goal.tag !== 'goal') {
        continue;
      }
      if(goal.type === 'segment') {
        consider(goal.aPoint, goal.bPoint);
      } else if(goal.type === 'plane' && goal.vertices !== undefined) {
        for(let i = 0; i < goal.vertices.length; i = i + 1) {
          consider(goal.vertices[i], goal.vertices[(i + 1) % goal.vertices.length]);
        }
      }
    }
    return ranges;
  }

  // A given edge's own [0,1] span always uses the already-proven whole-edge
  // hidden/visible boolean (a straight edge of a convex solid is provably
  // all-hidden or all-visible, never partly either - see #computeHiddenSegments).
  // Once double-click "extend" draws past either endpoint though, that
  // portion needs its own answer - the same hiddenRange (occluded-from-view)
  // test a constructed line's extension uses.
  #splitByHiddenRange(tStart, tEnd, element) {
    if(element.tag !== 'given') {
      return this.#splitByOccludedRange(tStart, tEnd, element.hiddenRange);
    }

    const pieces = [];
    if(tStart < 0) {
      pieces.push(...this.#splitByOccludedRange(tStart, Math.min(tEnd, 0), element.hiddenRange));
    }
    if(tEnd > 0 && tStart < 1) {
      pieces.push({ start: Math.max(tStart, 0), end: Math.min(tEnd, 1), hidden: element.hidden === true });
    }
    if(tEnd > 1) {
      pieces.push(...this.#splitByOccludedRange(Math.max(tStart, 1), tEnd, element.hiddenRange));
    }
    return pieces;
  }

  #splitByOccludedRange(tStart, tEnd, hiddenRange) {
    if(hiddenRange === null || hiddenRange === undefined) {
      return [{ start: tStart, end: tEnd, hidden: false }];
    }

    const hiddenStart = Math.max(tStart, Math.min(hiddenRange.enter, hiddenRange.exit));
    const hiddenEnd = Math.min(tEnd, Math.max(hiddenRange.enter, hiddenRange.exit));

    if(hiddenStart >= hiddenEnd) {
      return [{ start: tStart, end: tEnd, hidden: false }];
    }

    const pieces = [];
    if(hiddenStart > tStart) {
      pieces.push({ start: tStart, end: hiddenStart, hidden: false });
    }
    pieces.push({ start: hiddenStart, end: hiddenEnd, hidden: true });
    if(hiddenEnd < tEnd) {
      pieces.push({ start: hiddenEnd, end: tEnd, hidden: false });
    }
    return pieces;
  }

  #segmentClassName(element) {
    if(element.tag === 'given') {
      return 'given-edge';
    }
    return 'construction-segment';
  }

  #makeLine(x1, y1, x2, y2, className, index) {
    const line = document.createElementNS(Problem.#svgNamespace, 'line');
    line.setAttribute('x1', x1);
    line.setAttribute('y1', y1);
    line.setAttribute('x2', x2);
    line.setAttribute('y2', y2);
    line.setAttribute('class', className);
    line.setAttribute('data-index', index);
    return line;
  }

  // Every draw() rebuilds all views from scratch for the current camera
  // frame - the single source every draw-time and pick-time lookup reads.
  // A segment view carries both the finite a->b projection (ax..by, the
  // element t-space reference for hidden splits and goal ranges) and the
  // actually visible span (x1..y2, clipped to the viewport for extended
  // lines) that picking measures.
  #buildElementsView() {
    this.elementsView = [];

    for(const element of this.elements) {
      if(element.type === 'point') {
        this.elementsView.push(this.#buildPointView(element, this.view));
      } else if(element.type === 'segment') {
        this.elementsView.push(this.#buildSegmentView(element, this.view));
      } else if(element.type === 'plane') {
        this.elementsView.push(this.#buildPlaneView(element, this.view));
      } else {
        this.elementsView.push(null);
      }
    }
  }

  #buildPointView(element, view) {
    const projected = Camera.projectPoint(element.coordinates, view);
    return { x: projected.x, y: projected.y };
  }

  #buildPlaneView(element, view) {
    return { points: element.vertices.map((vertex) => Camera.projectPoint(vertex, view)) };
  }

  #buildSegmentView(element, view) {
    const projectedA = Camera.projectPoint(element.aPoint, view);
    const projectedB = Camera.projectPoint(element.bPoint, view);
    const span = { ax: projectedA.x, ay: projectedA.y, bx: projectedB.x, by: projectedB.y };

    if(element.display === 'line' || element.display === 'both') {
      const rect = { xmin: 0, ymin: 0, xmax: view.width, ymax: view.height };
      const dx = projectedB.x - projectedA.x;
      const dy = projectedB.y - projectedA.y;
      const length = Math.hypot(dx, dy);
      if(length === 0) {
        return null;
      }
      const reach = 2 * (view.width + view.height);
      const clipped = Camera.clipSegmentToRect(
        projectedA.x - (dx / length) * reach, projectedA.y - (dy / length) * reach,
        projectedA.x + (dx / length) * reach, projectedA.y + (dy / length) * reach,
        rect
      );
      if(clipped === null) {
        return null;
      }
      span.x1 = clipped.x1;
      span.y1 = clipped.y1;
      span.x2 = clipped.x2;
      span.y2 = clipped.y2;
    } else {
      span.x1 = span.ax;
      span.y1 = span.ay;
      span.x2 = span.bx;
      span.y2 = span.by;
    }

    return span;
  }

  #resolveElementPoints() {
    for(const element of this.elements) {
      if(element.type === 'segment') {
        element.aPoint = this.#resolvePoint(element.points[0]);
        element.bPoint = this.#resolvePoint(element.points[1]);
      } else if(element.type === 'plane') {
        element.vertices = element.points.map((ref) => this.#resolvePoint(ref));
      }
    }
  }

  // Always returns a fresh copy, never a live reference into another
  // element: aPoint/bPoint/vertices must not alias a point's `coordinates`
  // (or an inline array stored in `points`), so a later mutation on one side
  // can never silently move the other.
  #resolvePoint(ref) {
    if(typeof ref === 'number') {
      const coordinates = this.elements[ref].coordinates;
      return [coordinates[0], coordinates[1], coordinates[2]];
    }
    return [ref[0], ref[1], ref[2]];
  }

  saveProgress() {
    const progress = Problem.#readProgress();

    progress[this.id] = {
      solved: true,
      solvedAt: new Date().toISOString(),
      elements: this.elements,
      undoStack: this.#undoStack,
    };

    Problem.#writeProgress(progress);
  }

  static loadProgress(id) {
    const progress = Problem.#readProgress();
    if(progress[id] !== undefined) {
      return progress[id];
    }
    return null;
  }

  static clearProgress(id) {
    const progress = Problem.#readProgress();
    delete progress[id];
    Problem.#writeProgress(progress);
  }

  static clearAllProgress() {
    Problem.#writeProgress({});
  }

  static #readProgress() {
    const raw = localStorage.getItem(Problem.#storageKey);
    if(raw === null) {
      return {};
    }
    return JSON.parse(raw);
  }

  static #writeProgress(progress) {
    localStorage.setItem(Problem.#storageKey, JSON.stringify(progress));
  }

}
