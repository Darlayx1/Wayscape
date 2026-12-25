import type { Vec2 } from './types';

export function vec(x: number, y: number): Vec2 {
  return { x, y };
}

export function add(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function sub(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function scale(a: Vec2, s: number): Vec2 {
  return { x: a.x * s, y: a.y * s };
}

export function dot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

export function cross(a: Vec2, b: Vec2): number {
  return a.x * b.y - a.y * b.x;
}

export function length(a: Vec2): number {
  return Math.hypot(a.x, a.y);
}

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function normalize(a: Vec2): Vec2 {
  const len = Math.hypot(a.x, a.y);
  if (len < 1e-6) return { x: 1, y: 0 };
  return { x: a.x / len, y: a.y / len };
}

/**
 * Right-hand unit normal in Y-down world coordinates.
 * Moving East (1, 0) -> South (0, 1).
 */
export function rightNormal(tangent: Vec2): Vec2 {
  return { x: -tangent.y, y: tangent.x };
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpVec(a: Vec2, b: Vec2, t: number): Vec2 {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function wrapAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function lerpAngle(a: number, b: number, t: number): number {
  const diff = wrapAngle(b - a);
  return a + diff * t;
}

/**
 * Evaluate Quadratic Bézier curve at parameter t in [0, 1].
 */
export function evalQuadBezier(p0: Vec2, p1: Vec2, p2: Vec2, t: number): Vec2 {
  const u = 1 - t;
  return {
    x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
    y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
  };
}

/**
 * Evaluate first derivative (unnormalized tangent) of Quadratic Bézier.
 */
export function evalQuadBezierDeriv(p0: Vec2, p1: Vec2, p2: Vec2, t: number): Vec2 {
  const u = 1 - t;
  return {
    x: 2 * u * (p1.x - p0.x) + 2 * t * (p2.x - p1.x),
    y: 2 * u * (p1.y - p0.y) + 2 * t * (p2.y - p1.y),
  };
}

export function evalQuadBezierTangent(p0: Vec2, p1: Vec2, p2: Vec2, t: number): Vec2 {
  const d = evalQuadBezierDeriv(p0, p1, p2, t);
  const len = Math.hypot(d.x, d.y);
  if (len < 1e-5) {
    return normalize(sub(p2, p0));
  }
  return { x: d.x / len, y: d.y / len };
}

/**
 * Split Quadratic Bézier at t using exact De Casteljau subdivision.
 */
export function splitQuadBezier(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  t: number,
): { left: [Vec2, Vec2, Vec2]; right: [Vec2, Vec2, Vec2]; point: Vec2 } {
  const q0 = lerpVec(p0, p1, t);
  const q1 = lerpVec(p1, p2, t);
  const r = lerpVec(q0, q1, t);
  return {
    left: [p0, q0, r],
    right: [r, q1, p2],
    point: r,
  };
}

/**
 * Evaluate Cubic Bézier curve at parameter t in [0, 1].
 */
export function evalCubicBezier(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const u = 1 - t;
  const uu = u * u;
  const tt = t * t;
  return {
    x: uu * u * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + tt * t * p3.x,
    y: uu * u * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + tt * t * p3.y,
  };
}

export interface PolylineSample {
  points: Vec2[];
  cumLengths: number[];
  totalLength: number;
}

/**
 * Sample an offset curve along a Quadratic Bézier with optional start/end distance trimming.
 */
export function sampleOffsetQuadBezier(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  lateralOffset: number,
  steps = 28,
): PolylineSample {
  const pts: Vec2[] = [];
  const cumLengths: number[] = [0];
  let total = 0;

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const base = evalQuadBezier(p0, p1, p2, t);
    const tang = evalQuadBezierTangent(p0, p1, p2, t);
    const norm = rightNormal(tang);
    const pt = {
      x: base.x + norm.x * lateralOffset,
      y: base.y + norm.y * lateralOffset,
    };
    if (i > 0) {
      total += dist(pts[i - 1], pt);
      cumLengths.push(total);
    }
    pts.push(pt);
  }

  return { points: pts, cumLengths, totalLength: total };
}

/**
 * Build a PolylineSample from an arbitrary array of points.
 */
export function buildPolyline(points: Vec2[]): PolylineSample {
  const cumLengths: number[] = [0];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += dist(points[i - 1], points[i]);
    cumLengths.push(total);
  }
  return { points, cumLengths, totalLength: total };
}

/**
 * Trim a polyline from startDist to endDist (from start).
 */
export function trimPolyline(
  poly: PolylineSample,
  startDist: number,
  endDist: number,
): PolylineSample {
  const s = clamp(startDist, 0, poly.totalLength);
  const e = clamp(endDist, s, poly.totalLength);
  if (e - s < 0.05) {
    const mid = samplePolylineAt(poly, (s + e) * 0.5).point;
    return buildPolyline([mid, { x: mid.x + 0.01, y: mid.y }]);
  }

  const out: Vec2[] = [samplePolylineAt(poly, s).point];
  for (let i = 1; i < poly.points.length - 1; i++) {
    const d = poly.cumLengths[i];
    if (d > s + 0.05 && d < e - 0.05) {
      out.push(poly.points[i]);
    }
  }
  out.push(samplePolylineAt(poly, e).point);
  return buildPolyline(out);
}

export function reversePolyline(poly: PolylineSample): PolylineSample {
  return buildPolyline([...poly.points].reverse());
}

/**
 * Query exact position, tangent, heading, and approximate curvature at arc-length s.
 */
export function samplePolylineAt(
  poly: PolylineSample,
  s: number,
): { point: Vec2; tangent: Vec2; angle: number } {
  const pts = poly.points;
  const lens = poly.cumLengths;
  if (pts.length < 2 || poly.totalLength < 1e-5) {
    return {
      point: pts[0] ?? { x: 0, y: 0 },
      tangent: { x: 1, y: 0 },
      angle: 0,
    };
  }

  const clamped = clamp(s, 0, poly.totalLength);

  // Binary search for segment index
  let lo = 0;
  let hi = lens.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lens[mid] <= clamped) lo = mid;
    else hi = mid - 1;
  }

  const i = lo;
  const segStart = lens[i];
  const segLen = Math.max(1e-6, lens[i + 1] - segStart);
  const frac = clamp((clamped - segStart) / segLen, 0, 1);

  const pA = pts[i];
  const pB = pts[i + 1];
  const point = lerpVec(pA, pB, frac);
  const tangent = normalize(sub(pB, pA));
  return {
    point,
    tangent,
    angle: Math.atan2(tangent.y, tangent.x),
  };
}

/**
 * Find closest point on a Quadratic Bézier curve to target point (coarse + Newton/golden refinement).
 */
export function closestPointOnQuadBezier(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  target: Vec2,
  samples = 32,
): { t: number; point: Vec2; distance: number } {
  let bestT = 0;
  let bestDistSq = Infinity;

  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const pt = evalQuadBezier(p0, p1, p2, t);
    const dx = pt.x - target.x;
    const dy = pt.y - target.y;
    const dSq = dx * dx + dy * dy;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestT = t;
    }
  }

  // Local refinement
  let step = 1 / samples;
  for (let iter = 0; iter < 6; iter++) {
    const candidates = [clamp(bestT - step, 0, 1), clamp(bestT + step, 0, 1)];
    for (const ct of candidates) {
      const pt = evalQuadBezier(p0, p1, p2, ct);
      const dSq = (pt.x - target.x) ** 2 + (pt.y - target.y) ** 2;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestT = ct;
      }
    }
    step *= 0.5;
  }

  const point = evalQuadBezier(p0, p1, p2, bestT);
  return { t: bestT, point, distance: Math.sqrt(bestDistSq) };
}

/**
 * Compute intersection of two 2D line segments AB and CD. Returns { tA, tB, point } or null.
 */
export function segmentIntersection(
  a: Vec2,
  b: Vec2,
  c: Vec2,
  d: Vec2,
): { tA: number; tB: number; point: Vec2 } | null {
  const r = sub(b, a);
  const s = sub(d, c);
  const denom = cross(r, s);
  if (Math.abs(denom) < 1e-6) return null;

  const qp = sub(c, a);
  const tA = cross(qp, s) / denom;
  const tB = cross(qp, r) / denom;
  if (tA > 0.02 && tA < 0.98 && tB > 0.02 && tB < 0.98) {
    return {
      tA,
      tB,
      point: { x: a.x + tA * r.x, y: a.y + tA * r.y },
    };
  }
  return null;
}

/**
 * Find first crossing between two polylines (for intersection conflict detection).
 */
export function polylineIntersection(
  polyA: PolylineSample,
  polyB: PolylineSample,
): { distA: number; distB: number; point: Vec2 } | null {
  for (let i = 0; i < polyA.points.length - 1; i++) {
    const a1 = polyA.points[i];
    const a2 = polyA.points[i + 1];
    for (let j = 0; j < polyB.points.length - 1; j++) {
      const b1 = polyB.points[j];
      const b2 = polyB.points[j + 1];
      const hit = segmentIntersection(a1, a2, b1, b2);
      if (hit) {
        const distA =
          polyA.cumLengths[i] + hit.tA * (polyA.cumLengths[i + 1] - polyA.cumLengths[i]);
        const distB =
          polyB.cumLengths[j] + hit.tB * (polyB.cumLengths[j + 1] - polyB.cumLengths[j]);
        return { distA, distB, point: hit.point };
      }
    }
  }
  return null;
}

/**
 * Estimate maximum curvature along a polyline to compute comfortable cornering speed.
 */
export function estimateMaxCurvature(poly: PolylineSample): number {
  if (poly.points.length < 3) return 0;
  let maxK = 0;
  for (let i = 1; i < poly.points.length - 1; i++) {
    const pPrev = poly.points[i - 1];
    const pCurr = poly.points[i];
    const pNext = poly.points[i + 1];
    const v1 = sub(pCurr, pPrev);
    const v2 = sub(pNext, pCurr);
    const l1 = length(v1);
    const l2 = length(v2);
    if (l1 < 0.1 || l2 < 0.1) continue;
    const angle = Math.abs(
      wrapAngle(Math.atan2(v2.y, v2.x) - Math.atan2(v1.y, v1.x)),
    );
    const avgLen = (l1 + l2) * 0.5;
    const k = angle / Math.max(0.2, avgLen);
    if (k > maxK) maxK = k;
  }
  return maxK;
}

export function createId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const time = Date.now().toString(36).slice(-4);
  return `${prefix}_${time}${rand}`;
}
