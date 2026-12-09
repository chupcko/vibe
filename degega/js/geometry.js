export const EPSILON = 0.0001;

export function sub3(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function length3(a) {
  return Math.sqrt(dot3(a, a));
}

export function areParallel3(lineA, lineB) {
  const n = cross3(lineA.dir, lineB.dir);
  let scale = length3(lineA.dir) * length3(lineB.dir);
  if(scale === 0) {
    scale = 1;
  }
  return length3(n) <= EPSILON * scale;
}

export function areCoplanar(lineA, lineB) {
  const n = cross3(lineA.dir, lineB.dir);
  const diff = sub3(lineB.point, lineA.point);
  let scale = length3(lineA.dir) * length3(lineB.dir) * length3(diff);
  if(scale === 0) {
    scale = 1;
  }
  return Math.abs(dot3(diff, n)) <= EPSILON * scale;
}

export function intersectLines3d(lineA, lineB) {
  const n = cross3(lineA.dir, lineB.dir);
  const n2 = cross3(lineB.dir, n);
  const denom = dot3(lineA.dir, n2);
  if(Math.abs(denom) < 0.000000001) {
    return null;
  }
  const diff = sub3(lineB.point, lineA.point);
  const t = dot3(diff, n2) / denom;
  return [
    lineA.point[0] + t * lineA.dir[0],
    lineA.point[1] + t * lineA.dir[1],
    lineA.point[2] + t * lineA.dir[2],
  ];
}

export function pointOnLine3d(line, point) {
  const w = sub3(point, line.point);
  const dirLength = length3(line.dir);
  if(dirLength === 0) {
    return length3(w) <= EPSILON;
  }
  // Perpendicular distance from point to the line = |w x dir| / |dir|.
  // Scaling the tolerance by |w| itself (as an earlier version did) makes it
  // collapse toward zero for a point that's almost exactly AT line.point -
  // exactly the case where a constructed point coincides (up to floating
  // error) with one of the line's own endpoints, which happens whenever two
  // independent constructions arrive at "the same" real-world point.
  const distance = length3(cross3(w, line.dir)) / dirLength;
  return distance <= EPSILON;
}

// Is `point` strictly between `a` and `b` on the segment joining them (not
// AT either endpoint)? Used to filter a convex hull's input points down to
// only its true extremes - a point placed exactly on an existing edge (to
// mark where a cutting plane meets it, say) can never itself be a hull
// vertex, and including it anyway only bloats buildConvexHullTriangles's
// triangle count with redundant coplanar faces.
export function isPointBetween(a, b, point) {
  const ab = sub3(b, a);
  const abLength = length3(ab);
  if(abLength <= EPSILON) {
    return false;
  }

  const ap = sub3(point, a);
  const perpendicularDistance = length3(cross3(ap, ab)) / abLength;
  if(perpendicularDistance > EPSILON) {
    return false;
  }

  const t = dot3(ap, ab) / (abLength * abLength);
  return t > EPSILON && t < 1 - EPSILON;
}

export function pointsEqual3(a, b) {
  if(Math.abs(a[0] - b[0]) > EPSILON) {
    return false;
  }
  if(Math.abs(a[1] - b[1]) > EPSILON) {
    return false;
  }
  if(Math.abs(a[2] - b[2]) > EPSILON) {
    return false;
  }
  return true;
}

export function normalize3(a) {
  const len = length3(a);
  if(len === 0) {
    return [0, 0, 0];
  }
  return [a[0] / len, a[1] / len, a[2] / len];
}

const HULL_EPSILON = 0.000001;

// Every problem's solid is convex, so a brute-force hull (any triple of
// points whose plane leaves the rest of the point set strictly on one side
// is a hull face) is enough - no need for a real quickhull implementation
// given how few vertices are involved.
export function buildConvexHullTriangles(points) {
  const triangles = [];

  for(let i = 0; i < points.length; i = i + 1) {
    for(let j = i + 1; j < points.length; j = j + 1) {
      for(let k = j + 1; k < points.length; k = k + 1) {
        const a = points[i];
        const b = points[j];
        const c = points[k];
        const normal = cross3(sub3(b, a), sub3(c, a));
        if(dot3(normal, normal) < HULL_EPSILON) {
          continue;
        }

        let positiveCount = 0;
        let negativeCount = 0;
        for(let m = 0; m < points.length; m = m + 1) {
          if(m === i || m === j || m === k) {
            continue;
          }
          const distance = dot3(normal, sub3(points[m], a));
          if(distance > HULL_EPSILON) {
            positiveCount = positiveCount + 1;
          } else if(distance < -HULL_EPSILON) {
            negativeCount = negativeCount + 1;
          }
        }

        if(positiveCount > 0 && negativeCount > 0) {
          continue;
        }
        if(positiveCount === 0 && negativeCount === 0) {
          continue;
        }

        // Orient outward: if some other point sits on the normal's positive
        // side, the normal currently points into the solid, not out of it.
        const outwardNormal = positiveCount > 0 ? [-normal[0], -normal[1], -normal[2]] : normal;
        triangles.push({ a, b, c, normal: outwardNormal });
      }
    }
  }

  return triangles;
}

// Moller-Trumbore ray/triangle intersection. `direction` must be a unit
// vector for the returned t to be an actual distance along the ray.
function rayIntersectsTriangleDistance(origin, direction, a, b, c) {
  const edge1 = sub3(b, a);
  const edge2 = sub3(c, a);
  const pvec = cross3(direction, edge2);
  const det = dot3(edge1, pvec);
  if(Math.abs(det) < EPSILON) {
    return null;
  }

  const invDet = 1 / det;
  const tvec = sub3(origin, a);
  const u = dot3(tvec, pvec) * invDet;
  if(u < 0 || u > 1) {
    return null;
  }

  const qvec = cross3(tvec, edge1);
  const v = dot3(direction, qvec) * invDet;
  if(v < 0 || u + v > 1) {
    return null;
  }

  const t = dot3(edge2, qvec) * invDet;
  if(t <= 0) {
    return null;
  }

  return t;
}

const OCCLUSION_RAY_DISTANCE = 100;
const OCCLUSION_EPSILON = 0.001;

// Parallel (not perspective) occlusion test: is `point` hidden behind the
// hull when viewed along `direction`? The viewer is on the -direction side
// (matching the oblique projection's own convention, see #project below and
// PROJECT_NOTES.md's projection-direction derivation), so a hit closer than
// `point` along the ray means something else of the solid is in front of it.
export function isPointOccludedAlongDirection(triangles, point, direction) {
  const unit = normalize3(direction);
  const origin = [
    point[0] - unit[0] * OCCLUSION_RAY_DISTANCE,
    point[1] - unit[1] * OCCLUSION_RAY_DISTANCE,
    point[2] - unit[2] * OCCLUSION_RAY_DISTANCE,
  ];

  for(const triangle of triangles) {
    const t = rayIntersectsTriangleDistance(origin, unit, triangle.a, triangle.b, triangle.c);
    if(t !== null && t < OCCLUSION_RAY_DISTANCE - OCCLUSION_EPSILON) {
      return true;
    }
  }

  return false;
}

// How far from `point`, in real 3D distance along `direction`, to search
// for where a line enters/exits being occluded from `viewDirection`. Every
// problem's solid here is a handful of units across, so this comfortably
// covers any realistic construction, including one extended well beyond
// the solid itself.
const OCCLUSION_RANGE_SEARCH_DISTANCE = 8;
const OCCLUSION_RANGE_SAMPLE_STEP = 0.05;
const OCCLUSION_RANGE_BISECT_ITERATIONS = 20;

// Where a full (both-directions) 3D line through `point` in `direction` is
// hidden from `viewDirection`, as t values in `direction`'s own units (t=0
// is `point`, t=1 is `point + direction`). Returns null if no part of the
// searched range is occluded.
//
// This is NOT the same question as "where does the line pass through the
// solid's volume" (an earlier version of this used exactly that - half-space
// clipping against the hull - as a proxy, since for a line lying on or near
// the view direction the two coincide). They generally do NOT coincide: a
// point can be well outside the solid's volume yet still be in its "shadow"
// along the view direction, and a line running at an angle to that direction
// (the common case) exits the volume well before it stops being occluded.
// Sampling isPointOccludedAlongDirection directly - the one test already
// proven correct - along the line and refining the transition(s) by bisection
// is slower than a closed-form clip, but it's asking the actual question
// instead of a proxy for it. Convexity guarantees at most one contiguous
// hidden run for any straight line, so at most one enter and one exit.
export function findOccludedRangeAlongDirection(triangles, point, direction, viewDirection) {
  const dirLength = length3(direction);
  if(dirLength < EPSILON) {
    return null;
  }
  const unit = [direction[0] / dirLength, direction[1] / dirLength, direction[2] / dirLength];

  function pointAtDistance(distance) {
    return [
      point[0] + unit[0] * distance,
      point[1] + unit[1] * distance,
      point[2] + unit[2] * distance,
    ];
  }

  function occludedAtDistance(distance) {
    return isPointOccludedAlongDirection(triangles, pointAtDistance(distance), viewDirection);
  }

  function bisect(loDistance, hiDistance, loOccluded) {
    let lo = loDistance;
    let hi = hiDistance;
    for(let i = 0; i < OCCLUSION_RANGE_BISECT_ITERATIONS; i = i + 1) {
      const mid = (lo + hi) / 2;
      if(occludedAtDistance(mid) === loOccluded) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return (lo + hi) / 2;
  }

  // The search window must cover the solid even when the line's own
  // start point is far away from it (long helper lines built through
  // distant intersections). Center the window on the hull's bounding box
  // as seen along the line; always keep at least the near +/-8 window.
  let boxMin = [Infinity, Infinity, Infinity];
  let boxMax = [-Infinity, -Infinity, -Infinity];
  for(const triangle of triangles) {
    for(const vertex of [triangle.a, triangle.b, triangle.c]) {
      for(let i = 0; i < 3; i = i + 1) {
        if(vertex[i] < boxMin[i]) {
          boxMin[i] = vertex[i];
        }
        if(vertex[i] > boxMax[i]) {
          boxMax[i] = vertex[i];
        }
      }
    }
  }
  const boxCenter = [
    (boxMin[0] + boxMax[0]) / 2,
    (boxMin[1] + boxMax[1]) / 2,
    (boxMin[2] + boxMax[2]) / 2,
  ];
  const boxDiagonal = Math.hypot(boxMax[0] - boxMin[0], boxMax[1] - boxMin[1], boxMax[2] - boxMin[2]);
  const centerDistance = (boxCenter[0] - point[0]) * unit[0] + (boxCenter[1] - point[1]) * unit[1] + (boxCenter[2] - point[2]) * unit[2];
  const windowRadius = boxDiagonal / 2 + OCCLUSION_RANGE_SEARCH_DISTANCE;
  let windowStart = Math.min(-OCCLUSION_RANGE_SEARCH_DISTANCE, centerDistance - windowRadius);
  let windowEnd = Math.max(OCCLUSION_RANGE_SEARCH_DISTANCE, centerDistance + windowRadius);
  const maxSamples = 640;
  const sampleStep = Math.max(OCCLUSION_RANGE_SAMPLE_STEP, (windowEnd - windowStart) / maxSamples);

  let enterDistance = null;
  let exitDistance = null;
  let previous = occludedAtDistance(windowStart);

  for(let d = windowStart + sampleStep; d <= windowEnd; d = d + sampleStep) {
    const current = occludedAtDistance(d);
    if(current !== previous) {
      if(current === true) {
        enterDistance = bisect(d - sampleStep, d, false);
      } else {
        exitDistance = bisect(d - sampleStep, d, true);
      }
    }
    previous = current;
  }

  if(enterDistance === null && exitDistance === null) {
    // No transitions across the whole searched range: either the line is
    // fully visible (nothing occludes it) or fully occluded (it never
    // emerges from the shadow within the range) - sampling the middle
    // tells those apart. Without this, a line hidden along the entire
    // range was reported as "not occluded at all" and drawn fully visible.
    if(occludedAtDistance(0) === false) {
      return null;
    }
    return {
      enter: windowStart / dirLength,
      exit: windowEnd / dirLength,
    };
  }

  if(enterDistance === null) {
    // Occluded from the very start of the range - the hidden run began
    // off-range, so clamp it to the searched edge.
    enterDistance = windowStart;
  }
  if(exitDistance === null) {
    // Still occluded at the end of the range - the hidden run continues
    // past it, so clamp it to the searched edge.
    exitDistance = windowEnd;
  }

  return { enter: enterDistance / dirLength, exit: exitDistance / dirLength };
}

// Parametrizes (px,py) along the line (x1,y1)->(x2,y2): t=0 at the first
// point, t=1 at the second, extrapolated for a point beyond either end.
export function paramOf2DPoint(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSq = dx * dx + dy * dy;
  if(lengthSq === 0) {
    return 0;
  }
  return ((px - x1) * dx + (py - y1) * dy) / lengthSq;
}

// Shortest distance from (px,py) to the finite 2D segment (x1,y1)-(x2,y2),
// used for the "clicked near where two lines cross" pick - unlike
// distancePointToLine2d, a click beyond either endpoint (on the extension)
// does NOT count as near.
export function distancePointToSegment2d(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSq = dx * dx + dy * dy;
  if(lengthSq === 0) {
    return Math.hypot(px - x1, py - y1);
  }
  let t = ((px - x1) * dx + (py - y1) * dy) / lengthSq;
  if(t < 0) {
    t = 0;
  } else if(t > 1) {
    t = 1;
  }
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

// Perpendicular distance from (px,py) to the infinite 2D line through
// (x1,y1)-(x2,y2), used for the "clicked near where two lines cross" pick.
export function distancePointToLine2d(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSq = dx * dx + dy * dy;
  if(lengthSq === 0) {
    return Math.hypot(px - x1, py - y1);
  }
  const cross = dx * (py - y1) - dy * (px - x1);
  return Math.abs(cross) / Math.sqrt(lengthSq);
}

export function clipToView(x1, y1, x2, y2, box) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  let tmin = -Infinity;
  let tmax = Infinity;

  if(dx !== 0) {
    let t1 = (box.xmin - x1) / dx;
    let t2 = (box.xmax - x1) / dx;
    if(t1 > t2) {
      const swap = t1;
      t1 = t2;
      t2 = swap;
    }
    if(t1 > tmin) {
      tmin = t1;
    }
    if(t2 < tmax) {
      tmax = t2;
    }
  } else if(x1 < box.xmin || x1 > box.xmax) {
    return null;
  }

  if(dy !== 0) {
    let t1 = (box.ymin - y1) / dy;
    let t2 = (box.ymax - y1) / dy;
    if(t1 > t2) {
      const swap = t1;
      t1 = t2;
      t2 = swap;
    }
    if(t1 > tmin) {
      tmin = t1;
    }
    if(t2 < tmax) {
      tmax = t2;
    }
  } else if(y1 < box.ymin || y1 > box.ymax) {
    return null;
  }

  if(tmin > tmax) {
    return null;
  }

  return {
    x1: x1 + tmin * dx,
    y1: y1 + tmin * dy,
    x2: x1 + tmax * dx,
    y2: y1 + tmax * dy,
  };
}
