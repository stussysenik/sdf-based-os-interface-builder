// Task 5.2 — snapping + smart guides, as pure geometry.
//
// During a drag/resize the canvas proposes a moving box; this module compares
// its edges and centers against every candidate box near the viewport and
// returns the (dx, dy) correction that locks onto the closest alignment
// within the threshold, plus the guide lines and spacing badges to draw.
// Pure function ⇒ unit-testable without a canvas, and the same code serves
// drag, resize, and (later) pen-anchor placement.

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface Guide {
  axis: 'x' | 'y';
  /** World coordinate of the guide line (x for vertical, y for horizontal). */
  at: number;
  /** Extent of the line along the other axis. */
  from: number;
  to: number;
}

export interface SpacingBadge {
  /** Midpoint of the measured gap, world coords. */
  x: number;
  y: number;
  value: number;
}

export interface SnapResult {
  dx: number;
  dy: number;
  guides: Guide[];
  spacing: SpacingBadge[];
}

function xStops(b: Box): number[] {
  return [b.minX, (b.minX + b.maxX) / 2, b.maxX];
}
function yStops(b: Box): number[] {
  return [b.minY, (b.minY + b.maxY) / 2, b.maxY];
}

/**
 * Find the best snap for `moving` against `candidates` within `threshold`
 * world units. Edges and centers on both axes; the nearest hit per axis wins.
 */
export function snapBox(moving: Box, candidates: Box[], threshold: number): SnapResult {
  let bestDx = Infinity;
  let bestDy = Infinity;
  let bestXCand: { at: number; cand: Box } | null = null;
  let bestYCand: { at: number; cand: Box } | null = null;

  const mx = xStops(moving);
  const my = yStops(moving);

  for (const cand of candidates) {
    for (const cs of xStops(cand)) {
      for (const ms of mx) {
        const d = cs - ms;
        if (Math.abs(d) <= threshold && Math.abs(d) < Math.abs(bestDx)) {
          bestDx = d;
          bestXCand = { at: cs, cand };
        }
      }
    }
    for (const cs of yStops(cand)) {
      for (const ms of my) {
        const d = cs - ms;
        if (Math.abs(d) <= threshold && Math.abs(d) < Math.abs(bestDy)) {
          bestDy = d;
          bestYCand = { at: cs, cand };
        }
      }
    }
  }

  const dx = isFinite(bestDx) ? bestDx : 0;
  const dy = isFinite(bestDy) ? bestDy : 0;

  const guides: Guide[] = [];
  const spacing: SpacingBadge[] = [];
  const snapped: Box = {
    minX: moving.minX + dx,
    maxX: moving.maxX + dx,
    minY: moving.minY + dy,
    maxY: moving.maxY + dy,
  };

  if (bestXCand) {
    guides.push({
      axis: 'x',
      at: bestXCand.at,
      from: Math.min(snapped.minY, bestXCand.cand.minY),
      to: Math.max(snapped.maxY, bestXCand.cand.maxY),
    });
    // Spacing badge: the gap between the snapped box and its alignment partner
    // along Y (only when they don't overlap vertically).
    const gapTop = bestXCand.cand.minY - snapped.maxY;
    const gapBottom = snapped.minY - bestXCand.cand.maxY;
    const gap = Math.max(gapTop, gapBottom);
    if (gap > 0.5) {
      const yMid = gapTop > 0 ? (snapped.maxY + bestXCand.cand.minY) / 2 : (bestXCand.cand.maxY + snapped.minY) / 2;
      spacing.push({ x: bestXCand.at, y: yMid, value: gap });
    }
  }
  if (bestYCand) {
    guides.push({
      axis: 'y',
      at: bestYCand.at,
      from: Math.min(snapped.minX, bestYCand.cand.minX),
      to: Math.max(snapped.maxX, bestYCand.cand.maxX),
    });
    const gapLeft = bestYCand.cand.minX - snapped.maxX;
    const gapRight = snapped.minX - bestYCand.cand.maxX;
    const gap = Math.max(gapLeft, gapRight);
    if (gap > 0.5) {
      const xMid = gapLeft > 0 ? (snapped.maxX + bestYCand.cand.minX) / 2 : (bestYCand.cand.maxX + snapped.minX) / 2;
      spacing.push({ x: xMid, y: bestYCand.at, value: gap });
    }
  }

  return { dx, dy, guides, spacing };
}
