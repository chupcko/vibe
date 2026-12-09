// Orthographic camera for the 2D SVG view.
//
// A camera looking along `forward` (a unit vector in camera coordinates) at
// `target`, with a uniform pixels-per-unit scale. Uniform scale is the whole
// point: unlike the old oblique projection (worldX = x - y*dx/dy, ...),
// orbiting can never shear or stretch the picture.
//
// Coordinate mapping (degega level data <-> camera space):
//   degega [x, y, z] <-> camera [x, z, -y]
// degega y is depth, degega z is up; camera y is up, camera z is depth.

export const MIN_VIEW_SIZE = 1.0;
export const MAX_VIEW_SIZE = 12.0;
export const DEFAULT_VIEW_SIZE = 4.0;

export function toThree(point) {
  return [point[0], point[2], -point[1]];
}

export function fromThree(vector) {
  return [vector[0], -vector[2], vector[1]];
}

export function length(vector) {
  return Math.hypot(vector[0], vector[1], vector[2]);
}

export function normalize(vector) {
  const len = length(vector);
  if(len === 0) {
    return [0, 0, 0];
  }
  return [vector[0] / len, vector[1] / len, vector[2] / len];
}

export function sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

// Legacy level data stores an oblique direction [dx, dy, dz] (dy nonzero).
// It describes the same viewing ray the camera looks along, so the initial
// camera simply looks along its normalized camera-space image.
export function forwardFromLegacyDirection(direction) {
  return normalize(toThree(direction));
}

// Spherical orbit angles, derived from the camera offset (position minus
// target): theta = atan2(offset.x, offset.z), phi = acos(offset.y / r).
// The camera looks along forward = -offset / r, hence the negation below.
export function anglesFromForward(forward) {
  const ox = -forward[0];
  const oy = -forward[1];
  const oz = -forward[2];
  const r = Math.hypot(ox, oy, oz) || 1;
  let theta = Math.atan2(ox, oz);
  if(theta < 0) {
    theta = theta + 2 * Math.PI;
  }
  const clamped = Math.min(1, Math.max(-1, oy / r));
  return { theta: theta, phi: Math.acos(clamped) };
}

export function forwardFromAngles(theta, phi) {
  const ox = Math.sin(phi) * Math.sin(theta);
  const oy = Math.cos(phi);
  const oz = Math.sin(phi) * Math.cos(theta);
  return [-ox, -oy, -oz];
}

// Screen axes from the orbit angles directly: right points +x on screen,
// up points +y on screen. Both are unit vectors, perpendicular to each
// other and to forward, so distances measured along them share one scale.
//
// Right is the azimuth tangent (the direction the camera travels when theta
// grows), which is defined at every latitude INCLUDING the poles - unlike
// cross(forward, worldUp), which collapses to zero exactly overhead and
// would snap the picture to a fixed orientation there, ignoring theta.
// With this, orbiting at el 90 spins the picture instead of locking it.
export function basisFromAngles(theta, phi) {
  const forward = forwardFromAngles(theta, phi);
  const right = [Math.cos(theta), 0, -Math.sin(theta)];
  const up = cross(right, forward);
  return { forward: forward, right: right, up: up };
}

// Bounding-box center of the given points: the orbit target and the
// projection center, so the solid starts centered on screen.
export function targetFromPoints(points) {
  if(points.length === 0) {
    return [0, 0, 0];
  }
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for(const point of points) {
    minX = Math.min(minX, point[0]);
    minY = Math.min(minY, point[1]);
    minZ = Math.min(minZ, point[2]);
    maxX = Math.max(maxX, point[0]);
    maxY = Math.max(maxY, point[1]);
    maxZ = Math.max(maxZ, point[2]);
  }
  return [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2];
}

// A derived per-frame view: everything draw() and picking need.
// viewSize is the half-height of the visible box in world units;
// pixelsPerUnit is
// identical on both axes, which is what keeps the picture unstretched.
export function deriveView(camera, width, height) {
  const basis = basisFromAngles(camera.theta, camera.phi);
  const targetThree = toThree(camera.target);
  const pixelsPerUnit = height / (2 * camera.viewSize);
  return {
    forward: basis.forward,
    right: basis.right,
    up: basis.up,
    targetThree: targetThree,
    pixelsPerUnit: pixelsPerUnit,
    cx: width / 2,
    cy: height / 2,
    width: width,
    height: height,
    mirrorX: camera.mirrorX === true,
    mirrorY: camera.mirrorY === true,
  };
}

export function projectPoint(point, view) {
  const rel = sub(toThree(point), view.targetThree);
  const dx = dot(rel, view.right) * view.pixelsPerUnit;
  const dy = dot(rel, view.up) * view.pixelsPerUnit;
  return {
    x: view.mirrorX === true ? view.cx - dx : view.cx + dx,
    y: view.mirrorY === true ? view.cy + dy : view.cy - dy,
  };
}

// viewSize that fits every point inside width x height with a margin
// factor, for the current aspect ratio. Never exceeds the zoom limits.
export function fitViewSize(points, camera, width, height, margin) {
  const safeWidth = width > 0 ? width : 640;
  const safeHeight = height > 0 ? height : 480;
  const view = deriveView({ ...camera, viewSize: 1 }, safeWidth, safeHeight);
  let halfW = 0;
  let halfH = 0;
  for(const point of points) {
    const projected = projectPoint(point, view);
    halfW = Math.max(halfW, Math.abs(projected.x - view.cx));
    halfH = Math.max(halfH, Math.abs(projected.y - view.cy));
  }
  const needed = Math.max(halfH, halfW * (safeHeight / safeWidth)) * margin;
  return Math.min(MAX_VIEW_SIZE, Math.max(MIN_VIEW_SIZE, needed));
}

export function clampViewSize(viewSize) {
  return Math.min(MAX_VIEW_SIZE, Math.max(MIN_VIEW_SIZE, viewSize));
}

// Liang-Barsky clip of the segment (x1,y1)-(x2,y2) to a pixel rect.
// Used for infinite lines: the caller passes two far-apart points on the
// line and gets back endpoints exactly on the viewport border (full bleed),
// or null when the line misses the viewport entirely.
export function clipSegmentToRect(x1, y1, x2, y2, rect) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0;
  let t1 = 1;
  const edges = [
    [-dx, x1 - rect.xmin],
    [dx, rect.xmax - x1],
    [-dy, y1 - rect.ymin],
    [dy, rect.ymax - y1],
  ];
  for(const [p, q] of edges) {
    if(Math.abs(p) < 1e-12) {
      if(q < 0) {
        return null;
      }
    } else {
      const r = q / p;
      if(p < 0) {
        if(r > t1) {
          return null;
        }
        if(r > t0) {
          t0 = r;
        }
      } else {
        if(r < t0) {
          return null;
        }
        if(r < t1) {
          t1 = r;
        }
      }
    }
  }
  if(t0 > t1) {
    return null;
  }
  return {
    x1: x1 + t0 * dx,
    y1: y1 + t0 * dy,
    x2: x1 + t1 * dx,
    y2: y1 + t1 * dy,
  };
}

// Pixel-space 2D helpers for the unified picking (single tolerance in
// screen pixels, independent of zoom and aspect).
export function distancePointToSegment2d(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSq = dx * dx + dy * dy;
  if(lengthSq === 0) {
    return Math.hypot(px - x1, py - y1);
  }
  let t = ((px - x1) * dx + (py - y1) * dy) / lengthSq;
  t = Math.min(1, Math.max(0, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function distancePointToLine2d(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSq = dx * dx + dy * dy;
  if(lengthSq === 0) {
    return Math.hypot(px - x1, py - y1);
  }
  return Math.abs(dx * (py - y1) - dy * (px - x1)) / Math.sqrt(lengthSq);
}

export function paramOf2DPoint(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSq = dx * dx + dy * dy;
  if(lengthSq === 0) {
    return 0;
  }
  return ((px - x1) * dx + (py - y1) * dy) / lengthSq;
}
