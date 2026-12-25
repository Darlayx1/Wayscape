import { describe, expect, it } from 'vitest';
import {
  buildPolyline,
  closestPointOnQuadBezier,
  evalQuadBezier,
  polylineIntersection,
  sampleOffsetQuadBezier,
  samplePolylineAt,
  splitQuadBezier,
  trimPolyline,
} from '../src/core/math';

describe('Geometry & Bézier Math', () => {
  it('evaluates and splits quadratic Bézier curves accurately using De Casteljau', () => {
    const p0 = { x: 0, y: 0 };
    const p1 = { x: 50, y: -40 };
    const p2 = { x: 100, y: 0 };

    const split = splitQuadBezier(p0, p1, p2, 0.5);
    const directMid = evalQuadBezier(p0, p1, p2, 0.5);

    expect(split.point.x).toBeCloseTo(directMid.x, 5);
    expect(split.point.y).toBeCloseTo(directMid.y, 5);

    // Point at t=0.25 on original must equal point at t=0.5 on left half
    const origQuarter = evalQuadBezier(p0, p1, p2, 0.25);
    const leftHalf = evalQuadBezier(split.left[0], split.left[1], split.left[2], 0.5);
    expect(leftHalf.x).toBeCloseTo(origQuarter.x, 5);
    expect(leftHalf.y).toBeCloseTo(origQuarter.y, 5);
  });

  it('samples offset lanes and trims polylines cleanly', () => {
    const poly = sampleOffsetQuadBezier({ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }, 3.6, 20);
    expect(poly.totalLength).toBeCloseTo(100, 1);

    const mid = samplePolylineAt(poly, 50);
    expect(mid.point.x).toBeCloseTo(50, 1);
    expect(mid.point.y).toBeCloseTo(3.6, 1); // right-hand normal of East is +Y

    const trimmed = trimPolyline(poly, 10, 90);
    expect(trimmed.totalLength).toBeCloseTo(80, 1);
  });

  it('finds closest point on Bézier curve and crossing intersections accurately', () => {
    const hit = closestPointOnQuadBezier(
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 100, y: 0 },
      { x: 40, y: 12 },
    );
    expect(hit.t).toBeCloseTo(0.4, 2);
    expect(hit.distance).toBeCloseTo(12, 1);

    const a = buildPolyline([
      { x: 0, y: 50 },
      { x: 100, y: 50 },
    ]);
    const b = buildPolyline([
      { x: 50, y: 0 },
      { x: 50, y: 100 },
    ]);
    const cross = polylineIntersection(a, b);
    expect(cross).not.toBeNull();
    expect(cross!.point.x).toBeCloseTo(50, 2);
    expect(cross!.point.y).toBeCloseTo(50, 2);
  });
});
