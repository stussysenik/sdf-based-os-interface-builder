// Task 2.3 — vector-path geometry on the CPU side.
//
// The storage model is cubic béziers between anchors (that's what pen tools
// edit), but the GPU evaluates QUADRATICS: the quadratic point-distance problem
// reduces to one cubic root-solve, which is fast and numerically tame in a
// shader, while true cubic distance needs a quintic (iterative, divergent at
// extreme zoom). So flatten splits each cubic into four quadratics with the
// standard midpoint construction — deterministic, and visually exact at any
// zoom the editor reaches (error shrinks as the cube of the split count).
//
// Everything here mirrors the WGSL in shaders.ts: if you change the math on
// one side, change the other, or hit-testing will disagree with pixels.

import type { PathAnchor, PathData } from '../types';

export const FLOATS_PER_SEG = 6; // p0x p0y p1x p1y p2x p2y

/** Split one cubic (p0 c1 c2 p1) into `n` quadratics, appended to `out`. */
function cubicToQuads(
  p0x: number, p0y: number,
  c1x: number, c1y: number,
  c2x: number, c2y: number,
  p1x: number, p1y: number,
  out: number[],
  n = 4,
) {
  // de Casteljau subdivision into n spans, then per-span quadratic control
  // point = intersection-free midpoint approximation: q1 = (3(c1+c2) - p0 - p1)/4
  // applied to each sub-cubic.
  let prevX = p0x;
  let prevY = p0y;
  for (let i = 1; i <= n; i++) {
    const t0 = (i - 1) / n;
    const t1 = i / n;
    // Sub-cubic control points via the blossom (polar form) of the cubic.
    const sub = subCubic(p0x, p0y, c1x, c1y, c2x, c2y, p1x, p1y, t0, t1);
    const qx = (3 * (sub[2] + sub[4]) - sub[0] - sub[6]) / 4;
    const qy = (3 * (sub[3] + sub[5]) - sub[1] - sub[7]) / 4;
    out.push(prevX, prevY, qx, qy, sub[6], sub[7]);
    prevX = sub[6];
    prevY = sub[7];
  }
}

/** The cubic restricted to [t0, t1], as its own cubic (blossom evaluation). */
function subCubic(
  p0x: number, p0y: number, c1x: number, c1y: number,
  c2x: number, c2y: number, p1x: number, p1y: number,
  t0: number, t1: number,
): number[] {
  const blossom = (u: number, v: number, w: number, a: number, b: number, c: number, d: number) => {
    // Trilinear blossom of a cubic in Bernstein form.
    const ab = a + (b - a) * u;
    const bc = b + (c - b) * u;
    const cd = c + (d - c) * u;
    const abc = ab + (bc - ab) * v;
    const bcd = bc + (cd - bc) * v;
    return abc + (bcd - abc) * w;
  };
  return [
    blossom(t0, t0, t0, p0x, c1x, c2x, p1x), blossom(t0, t0, t0, p0y, c1y, c2y, p1y),
    blossom(t0, t0, t1, p0x, c1x, c2x, p1x), blossom(t0, t0, t1, p0y, c1y, c2y, p1y),
    blossom(t0, t1, t1, p0x, c1x, c2x, p1x), blossom(t0, t1, t1, p0y, c1y, c2y, p1y),
    blossom(t1, t1, t1, p0x, c1x, c2x, p1x), blossom(t1, t1, t1, p0y, c1y, c2y, p1y),
  ];
}

/**
 * Flatten a path's anchors into world-space quadratic segments.
 * (offsetX, offsetY) is the node's world position; anchors are local to it.
 * Straight segments (both handles collapsed) become degenerate quadratics with
 * the control point at the midpoint — exactly a line to both the distance and
 * winding code.
 */
export function pathToSegments(path: PathData, offsetX: number, offsetY: number): Float32Array {
  const a = path.anchors;
  const out: number[] = [];
  const segCount = path.closed ? a.length : a.length - 1;
  for (let i = 0; i < segCount; i++) {
    const from = a[i];
    const to = a[(i + 1) % a.length];
    const p0x = from.x + offsetX, p0y = from.y + offsetY;
    const c1x = from.hox + offsetX, c1y = from.hoy + offsetY;
    const c2x = to.hix + offsetX, c2y = to.hiy + offsetY;
    const p1x = to.x + offsetX, p1y = to.y + offsetY;
    const straight =
      c1x === p0x && c1y === p0y && c2x === p1x && c2y === p1y;
    if (straight) {
      out.push(p0x, p0y, (p0x + p1x) / 2, (p0y + p1y) / 2, p1x, p1y);
    } else {
      cubicToQuads(p0x, p0y, c1x, c1y, c2x, c2y, p1x, p1y, out);
    }
  }
  return new Float32Array(out);
}

/** Tight-enough AABB over quadratic segments: control polygon hull (the curve
 *  is always inside its control polygon’s hull). */
export function segmentsBounds(segs: Float32Array): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < segs.length; i += 2) {
    const x = segs[i], y = segs[i + 1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (!isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return { minX, minY, maxX, maxY };
}

// ---------------------------------------------------------------------------
// CPU distance + winding (hit-testing twin of the shader code)
// ---------------------------------------------------------------------------

function dot(ax: number, ay: number, bx: number, by: number) {
  return ax * bx + ay * by;
}

/** Unsigned distance from (px,py) to one quadratic p0-p1-p2 (iq's method). */
export function quadBezierDistance(
  px: number, py: number,
  p0x: number, p0y: number, p1x: number, p1y: number, p2x: number, p2y: number,
): number {
  const ax = p1x - p0x, ay = p1y - p0y;
  const bx = p0x - 2 * p1x + p2x, by = p0y - 2 * p1y + p2y;
  const cx = ax * 2, cy = ay * 2;
  const dx = p0x - px, dy = p0y - py;

  const bb = dot(bx, by, bx, by);
  const ex = p2x - p0x, ey = p2y - p0y;
  // Straightness relative to the chord length (mirrors the WGSL): exactly-
  // straight segments leave |b| ~ ulp(coords), not zero, after cancellation.
  if (bb < 1e-7 * Math.max(dot(ex, ey, ex, ey), 1e-12)) {
    const t = Math.max(0, Math.min(1, dot(px - p0x, py - p0y, ex, ey) / Math.max(1e-12, dot(ex, ey, ex, ey))));
    const qx = p0x + ex * t - px, qy = p0y + ey * t - py;
    return Math.hypot(qx, qy);
  }

  const kk = 1 / bb;
  const kx = kk * dot(ax, ay, bx, by);
  const ky = (kk * (2 * dot(ax, ay, ax, ay) + dot(dx, dy, bx, by))) / 3;
  const kz = kk * dot(dx, dy, ax, ay);

  const p = ky - kx * kx;
  const q = kx * (2 * kx * kx - 3 * ky) + kz;
  const p3 = p * p * p;
  const q2 = q * q;
  let h = q2 + 4 * p3;

  const distAt = (t: number) => {
    const tt = Math.max(0, Math.min(1, t));
    const qx = dx + (cx + bx * tt) * tt;
    const qy = dy + (cy + by * tt) * tt;
    return dot(qx, qy, qx, qy);
  };

  let res: number;
  if (h >= 0) {
    h = Math.sqrt(h);
    const u = Math.cbrt((h - q) / 2);
    const v = Math.cbrt((-h - q) / 2);
    res = distAt(u + v - kx);
  } else {
    const z = Math.sqrt(-p);
    const m = Math.cos(Math.acos(q / (p * z * 2)) / 3);
    const n = Math.sin(Math.acos(q / (p * z * 2)) / 3) * Math.sqrt(3);
    res = Math.min(distAt(2 * m * z - kx), distAt(-(n + m) * z - kx));
  }
  return Math.sqrt(res);
}

/** Signed crossing count of a horizontal +x ray from (px,py) with one
 *  quadratic. Solves y(t) = py and counts directed crossings right of px. */
export function quadWinding(
  px: number, py: number,
  p0x: number, p0y: number, p1x: number, p1y: number, p2x: number, p2y: number,
): number {
  const ay = p0y - 2 * p1y + p2y;
  const by = 2 * (p1y - p0y);
  const cy = p0y - py;

  const ax = p0x - 2 * p1x + p2x;
  const bx = 2 * (p1x - p0x);

  let w = 0;
  const consider = (t: number) => {
    if (t < 0 || t >= 1) return;
    const x = (ax * t + bx) * t + p0x;
    if (x <= px) return;
    const dydt = 2 * ay * t + by;
    w += dydt > 0 ? 1 : -1;
  };

  const yScale = Math.abs(p0y - py) + Math.abs(p1y - py) + Math.abs(p2y - py);
  if (Math.abs(ay) < 1e-6 * Math.max(yScale, 1e-12)) {
    if (Math.abs(by) > 1e-12) consider(-cy / by);
  } else {
    const disc = by * by - 4 * ay * cy;
    if (disc >= 0) {
      // Citardauq pairing — no cancellation when |4·ay·cy| ≪ by².
      const s = Math.sqrt(disc);
      const q = -0.5 * (by + (by >= 0 ? s : -s));
      const t1 = q / ay;
      const t2 = Math.abs(q) < 1e-12 ? t1 : cy / q;
      consider(t1);
      if (Math.abs(t2 - t1) > 1e-12) consider(t2);
    }
  }
  return w;
}

/** Point-in-fill test over a whole segment list, honoring the fill rule. */
export function pointInPath(
  segs: Float32Array,
  px: number, py: number,
  fillRule: 'nonzero' | 'evenodd',
): boolean {
  let w = 0;
  for (let i = 0; i + FLOATS_PER_SEG <= segs.length; i += FLOATS_PER_SEG) {
    w += quadWinding(px, py, segs[i], segs[i + 1], segs[i + 2], segs[i + 3], segs[i + 4], segs[i + 5]);
  }
  return fillRule === 'evenodd' ? (w & 1) !== 0 : w !== 0;
}

/** Min unsigned distance from a point to any segment (for stroke hit-tests). */
export function pathDistance(segs: Float32Array, px: number, py: number): number {
  let d = Infinity;
  for (let i = 0; i + FLOATS_PER_SEG <= segs.length; i += FLOATS_PER_SEG) {
    d = Math.min(
      d,
      quadBezierDistance(px, py, segs[i], segs[i + 1], segs[i + 2], segs[i + 3], segs[i + 4], segs[i + 5]),
    );
  }
  return d;
}

// ---------------------------------------------------------------------------
// Construction helpers (pen / brush / SVG import build on these)
// ---------------------------------------------------------------------------

/** A corner anchor (no curvature — both handles collapsed onto the point). */
export function cornerAnchor(x: number, y: number): PathAnchor {
  return { x, y, hix: x, hiy: y, hox: x, hoy: y };
}

/** Ramer–Douglas–Peucker polyline simplification (task 6.2's first half). */
export function rdpSimplify(points: Array<{ x: number; y: number }>, epsilon: number): Array<{ x: number; y: number }> {
  if (points.length < 3) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    const a = points[s], b = points[e];
    const abx = b.x - a.x, aby = b.y - a.y;
    const len2 = abx * abx + aby * aby;
    let maxD = 0;
    let maxI = -1;
    for (let i = s + 1; i < e; i++) {
      const p = points[i];
      let d: number;
      if (len2 < 1e-12) {
        d = Math.hypot(p.x - a.x, p.y - a.y);
      } else {
        d = Math.abs(abx * (a.y - p.y) - (a.x - p.x) * aby) / Math.sqrt(len2);
      }
      if (d > maxD) {
        maxD = d;
        maxI = i;
      }
    }
    if (maxD > epsilon && maxI > 0) {
      keep[maxI] = 1;
      stack.push([s, maxI], [maxI, e]);
    }
  }
  const out: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < points.length; i++) if (keep[i]) out.push(points[i]);
  return out;
}
