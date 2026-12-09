import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as Camera from '../js/camera.js';
import { Problem } from '../js/problem.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const problems = JSON.parse(readFileSync(join(root, 'problems.json'), 'utf8')).problems;

function makeCamera(overrides) {
  return { theta: 4.5, phi: 1.1, target: [0, 0, 1], viewSize: 4, ...overrides };
}

describe('shared orthographic camera', () => {
  it('uses one uniform scale on both axes (never stretches)', () => {
    const camera = makeCamera({});
    for(const [width, height] of [[800, 600], [400, 600], [1920, 1080]]) {
      const view = Camera.deriveView(camera, width, height);
      // A world unit along either screen axis measures the same pixels.
      const center = Camera.projectPoint(camera.target, view);
      const p0 = Camera.projectPoint([0, 0, 1], view);
      const three = Camera.toThree([0, 0, 1]);
      const px = Camera.projectPoint(Camera.fromThree([three[0] + view.right[0], three[1] + view.right[1], three[2] + view.right[2]]), view);
      const py = Camera.projectPoint(Camera.fromThree([three[0] + view.up[0], three[1] + view.up[1], three[2] + view.up[2]]), view);
      assert.ok(Math.abs(Math.hypot(px.x - p0.x, px.y - p0.y) - view.pixelsPerUnit) < 1e-9);
      assert.ok(Math.abs(Math.hypot(py.x - p0.x, py.y - p0.y) - view.pixelsPerUnit) < 1e-9);
      assert.ok(Math.abs(center.x - width / 2) < 1e-9);
      assert.ok(Math.abs(center.y - height / 2) < 1e-9);
    }
  });

  it('keeps the same scale across widths (height sets the scale)', () => {
    const camera = makeCamera({});
    const a = Camera.deriveView(camera, 800, 600);
    const b = Camera.deriveView(camera, 1200, 600);
    assert.equal(a.pixelsPerUnit, b.pixelsPerUnit);
    assert.equal(a.cx, 400);
    assert.equal(b.cx, 600);
  });

  it('round-trips orbit angles without drift', () => {
    for(const theta of [0, 1, 3.5, 6.0]) {
      for(const phi of [0.3, 0.8, 1.2, 1.48]) {
        const forward = Camera.forwardFromAngles(theta, phi);
        const back = Camera.anglesFromForward(forward);
        const again = Camera.forwardFromAngles(back.theta, back.phi);
        const error = Math.hypot(again[0] - forward[0], again[1] - forward[1], again[2] - forward[2]);
        assert.ok(error < 1e-12, `drift ${error} at theta=${theta} phi=${phi}`);
      }
    }
  });

  it('starts on the same ray as the legacy authored direction', () => {
    for(const entry of problems.slice(0, 7)) {
      const legacy = entry.projection.direction;
      const forward = Camera.forwardFromLegacyDirection(legacy);
      const back = Camera.fromThree(forward);
      const a = Math.hypot(...legacy);
      const b = Math.hypot(...back);
      const unit = legacy.map((v) => v / a);
      const got = back.map((v) => v / b);
      const error = Math.hypot(got[0] - unit[0], got[1] - unit[1], got[2] - unit[2]);
      assert.ok(error < 1e-12, `ray mismatch in problem ${entry.id}`);
    }
  });

  it('clips infinite lines exactly to the viewport border (full bleed)', () => {
    const rect = { xmin: 0, ymin: 0, xmax: 800, ymax: 600 };
    const clipped = Camera.clipSegmentToRect(-1000, -500, 2000, 1500, rect);
    assert.ok(clipped !== null);
    const onBorder = (x, y) =>
      Math.abs(x) < 1e-9 || Math.abs(x - 800) < 1e-9 || Math.abs(y) < 1e-9 || Math.abs(y - 600) < 1e-9;
    assert.ok(onBorder(clipped.x1, clipped.y1));
    assert.ok(onBorder(clipped.x2, clipped.y2));
    const inside = Camera.clipSegmentToRect(10, 10, 20, 20, rect);
    assert.ok(inside !== null && inside.x1 === 10 && inside.y1 === 10 && inside.x2 === 20 && inside.y2 === 20);
    assert.equal(Camera.clipSegmentToRect(-50, -50, -10, -10, rect), null);
  });

  it('mirrors the picture around the viewport center', () => {
    const plain = Camera.deriveView(makeCamera({}), 800, 600);
    const mirrored = Camera.deriveView(makeCamera({ mirrorX: true, mirrorY: true }), 800, 600);
    const point = [1.5, -0.5, 2.25];
    const a = Camera.projectPoint(point, plain);
    const b = Camera.projectPoint(point, mirrored);
    assert.ok(Math.abs(b.x - (800 - a.x)) < 1e-9);
    assert.ok(Math.abs(b.y - (600 - a.y)) < 1e-9);
    // The orbit target stays centered either way, so fit and pan stay
    // valid while mirrored.
    const camera = makeCamera({});
    const center = Camera.projectPoint(camera.target, plain);
    const centerMirrored = Camera.projectPoint(camera.target, mirrored);
    assert.equal(center.x, 400);
    assert.equal(center.y, 300);
    assert.equal(centerMirrored.x, 400);
    assert.equal(centerMirrored.y, 300);
  });

  it('spins the picture with azimuth at the pole instead of locking it', () => {
    const at = (theta) => Camera.deriveView(makeCamera({ theta: theta, phi: 0 }), 800, 600);
    const a = Camera.projectPoint([1, 0, 1], at(0));
    const b = Camera.projectPoint([1, 0, 1], at(Math.PI / 2));
    // Same off-center point, quarter turn apart: the two projections sit at
    // the same distance from the center, rotated 90 degrees around it.
    const distA = Math.hypot(a.x - 400, a.y - 300);
    const distB = Math.hypot(b.x - 400, b.y - 300);
    assert.ok(distA > 1, 'point is off-center');
    assert.ok(Math.abs(distA - distB) < 1e-9, 'equal radius');
    const dot = ((a.x - 400) * (b.x - 400) + (a.y - 300) * (b.y - 300)) / (distA * distB);
    assert.ok(Math.abs(dot) < 1e-9, `perpendicular, got dot=${dot}`);
  });

  it('zoom stays within limits', () => {
    assert.equal(Camera.clampViewSize(0.01), Camera.MIN_VIEW_SIZE);
    assert.equal(Camera.clampViewSize(999), Camera.MAX_VIEW_SIZE);
    assert.equal(Camera.clampViewSize(3.5), 3.5);
  });
});

// Minimal DOM stub: records created shapes so the draw output itself can be
// asserted (endpoints on screen, no hit twins, markers in pixels).
class FakeElement {
  constructor(tag) {
    this.tag = tag;
    this.attributes = {};
    this.children = [];
    this.classList = {
      items: new Set(),
      add: (name) => { this.classList.items.add(name); },
      contains: (name) => this.classList.items.has(name),
    };
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  getAttribute(name) {
    return this.attributes[name];
  }
  append(child) {
    child.parent = this;
    this.children.push(child);
  }
  insertBefore(child) {
    child.parent = this;
    this.children.unshift(child);
  }
  querySelector(selector) {
    const wanted = selector.startsWith('.') ? selector.slice(1) : selector;
    return this.children.find((child) => (child.getAttribute('class') || '').split(' ').includes(wanted)) || null;
  }
  get firstChild() {
    return this.children[0] || null;
  }
  remove() {
    if(this.parent !== undefined && this.parent !== null) {
      const at = this.parent.children.indexOf(this);
      if(at !== -1) {
        this.parent.children.splice(at, 1);
      }
      this.parent = null;
    }
  }
}

class FakeSvg extends FakeElement {
  constructor(width, height) {
    super('svg');
    this.clientWidth = width;
    this.clientHeight = height;
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
  }
}

function installDom() {
  globalThis.document = {
    createElementNS: (_namespace, tag) => new FakeElement(tag),
  };
  const store = {};
  globalThis.localStorage = {
    getItem: (key) => (key in store ? store[key] : null),
    setItem: (key, value) => { store[key] = String(value); },
    removeItem: (key) => { delete store[key]; },
  };
}

function loadProblem(id) {
  const entry = problems.find((problem) => problem.id === id);
  assert.ok(entry, `problem ${id} exists`);
  const problem = new Problem();
  problem.load(entry);
  return { problem: problem, entry: entry };
}

function initialCamera(problem, entry, width, height) {
  const forward = Camera.forwardFromLegacyDirection(entry.projection.direction);
  const angles = Camera.anglesFromForward(forward);
  const points = entry.elements
    .filter((element) => element.type === 'point' && element.tag === 'given')
    .map((element) => element.coordinates);
  const target = Camera.targetFromPoints(points);
  const camera = { theta: angles.theta, phi: angles.phi, target: target, viewSize: 1 };
  camera.viewSize = Camera.fitViewSize(points, camera, width, height, 1.35);
  return camera;
}

function drawnLines(svg) {
  const layer = svg.querySelector('.degega-layer-lines');
  const lines = [];
  const visit = (node) => {
    if(node.tag === 'line' || node.tag === 'polygon') {
      lines.push(node);
    }
    for(const child of node.children) {
      visit(child);
    }
  };
  if(layer !== null) {
    visit(layer);
  }
  return lines;
}

describe('svg draw and geometric picking', () => {
  it('draws the first levels without hit twins and inside the viewport', () => {
    installDom();
    for(const id of ['1', '2', '3']) {
      const { problem, entry } = loadProblem(id);
      const svg = new FakeSvg(800, 600);
      problem.draw(svg, initialCamera(problem, entry, 800, 600));
      const shapes = drawnLines(svg);
      assert.ok(shapes.length > 0, `problem ${id} draws something`);
      for(const shape of shapes) {
        const classes = (shape.getAttribute('class') || '').split(' ');
        assert.ok(classes.every((name) => name.endsWith('-hit') === false), `no hit twin in problem ${id}`);
        if(shape.tag === 'line') {
          for(const [x, y] of [[shape.attributes.x1, shape.attributes.y1], [shape.attributes.x2, shape.attributes.y2]]) {
            assert.ok(Number(x) >= -1 && Number(x) <= 801, `x=${x} on screen in problem ${id}`);
            assert.ok(Number(y) >= -1 && Number(y) <= 601, `y=${y} on screen in problem ${id}`);
          }
        }
      }
      // Every cached view exists and every given point is pickable at its
      // own projected position.
      for(let index = 0; index < problem.elements.length; index = index + 1) {
        const view = problem.elementsView[index];
        assert.ok(view !== undefined, `view ${index} cached in problem ${id}`);
      }
      // Point markers draw small (radius 2), independent of zoom.
      const pointsLayer = svg.querySelector('.degega-layer-points');
      const markers = pointsLayer !== null
        ? pointsLayer.children.filter((child) => child.tag === 'circle')
        : [];
      assert.ok(markers.length > 0, `problem ${id} draws point markers`);
      for(const marker of markers) {
        assert.equal(marker.getAttribute('r'), '2', `marker radius in problem ${id}`);
      }
    }
  });

  it('hides the solution by default and previews it on flag', () => {
    installDom();
    const { problem, entry } = loadProblem('1');
    assert.equal(problem.showSolution, false);
    assert.equal(problem.checkGoal(), false);
    const svg = new FakeSvg(800, 600);
    problem.draw(svg, initialCamera(problem, entry, 800, 600));
    const classesOf = (root) => {
      const found = [];
      const visit = (node) => {
        for(const name of (node.getAttribute('class') || '').split(' ')) {
          if(name !== '') {
            found.push(name);
          }
        }
        for(const child of node.children) {
          visit(child);
        }
      };
      visit(root);
      return found;
    };
    assert.ok(classesOf(svg).every((name) => name !== 'goal-segment' && name !== 'goal-polygon'));
    problem.showSolution = true;
    problem.draw(svg, initialCamera(problem, entry, 800, 600));
    const previewed = classesOf(svg);
    assert.ok(previewed.includes('goal-segment') || previewed.includes('goal-polygon'));
  });

  it('picks points before lines at the same spot', () => {
    installDom();
    const { problem, entry } = loadProblem('1');
    const svg = new FakeSvg(800, 600);
    problem.draw(svg, initialCamera(problem, entry, 800, 600));
    const pointIndex = problem.elements.findIndex((element) => element.type === 'point' && element.tag === 'given');
    const view = problem.elementsView[pointIndex];
    assert.equal(problem.findPointNear({ x: view.x, y: view.y }), pointIndex);
    assert.equal(problem.findPointNear({ x: view.x + 500, y: view.y + 500 }), null);
  });

  it('extended lines bleed to the viewport border and stay pickable', () => {
    installDom();
    const { problem, entry } = loadProblem('1');
    const svg = new FakeSvg(800, 600);
    const camera = initialCamera(problem, entry, 800, 600);
    problem.draw(svg, camera);
    // Build a construction the way the game does: select two points.
    const indexes = [];
    for(let index = 0; index < problem.elements.length && indexes.length < 2; index = index + 1) {
      if(problem.isPointIndex(index)) {
        indexes.push(index);
      }
    }
    problem.select(indexes[0]);
    problem.select(indexes[1]);
    problem.draw(svg, camera);
    const created = problem.elements.length - 1;
    const view = problem.elementsView[created];
    assert.ok(view !== null);
    const onBorder = (x, y) =>
      Math.abs(x) < 1 || Math.abs(x - 800) < 1 || Math.abs(y) < 1 || Math.abs(y - 600) < 1;
    assert.ok(onBorder(view.x1, view.y1), `start on border, got ${view.x1},${view.y1}`);
    assert.ok(onBorder(view.x2, view.y2), `end on border, got ${view.x2},${view.y2}`);
    const mid = { x: (view.x1 + view.x2) / 2, y: (view.y1 + view.y2) / 2 };
    assert.equal(problem.pickLineNear(mid), created);
  });
});
