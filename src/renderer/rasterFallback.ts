// Task 2.4 — the raster fallback for pathological path fills.
//
// The analytic winding in the shader is exact for any well-formed path, but a
// brutally self-intersecting fill (hundreds of crossings per scanline) costs
// per-pixel work, and degenerate geometry can flicker between fill rules. For
// those, a path node can opt into `raster: true`: the fill is rasterized ONCE
// on the CPU into an alpha mask (Canvas2D, which tessellates internally),
// stored in the shared image atlas, and drawn as a tinted textured quad. It
// loses analytic crispness under extreme zoom — which is exactly the trade
// the design doc accepts for this escape hatch.

import type { PathData } from '../types';
import { imageAtlas, type AtlasEntry } from './imageAtlas';

const MASK_MAX_PX = 256; // long-side resolution of the baked mask

/** Cheap stable hash of the path geometry so edits re-rasterize. */
function pathHash(path: PathData): string {
  let h = 5381;
  const mix = (v: number) => {
    // Quantize to avoid hash churn from float noise.
    const q = Math.round(v * 100);
    h = ((h << 5) + h + q) | 0;
  };
  for (const a of path.anchors) {
    mix(a.x); mix(a.y); mix(a.hix); mix(a.hiy); mix(a.hox); mix(a.hoy);
  }
  return `${h}:${path.closed ? 1 : 0}:${path.fillRule}`;
}

export interface RasterMask {
  entry: AtlasEntry;
  /** Mask bounds in the node's LOCAL space (the rasterized region). */
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const cache = new Map<string, RasterMask>();

/**
 * Rasterize a path's fill into the atlas (cached by node id + geometry hash).
 * Returns null where Canvas2D is unavailable (tests/SSR) — callers fall back
 * to the analytic path render.
 */
export function ensureRasterMask(nodeId: string, path: PathData): RasterMask | null {
  if (typeof document === 'undefined' || path.anchors.length < 2) return null;
  const key = `raster:${nodeId}:${pathHash(path)}`;
  const hit = cache.get(key);
  if (hit) return hit;

  // Local bounds over anchors + handles (the curve never leaves their hull).
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const a of path.anchors) {
    for (const [x, y] of [[a.x, a.y], [a.hix, a.hiy], [a.hox, a.hoy]] as const) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  const w = Math.max(1e-6, maxX - minX);
  const h = Math.max(1e-6, maxY - minY);
  const scale = MASK_MAX_PX / Math.max(w, h);
  const pxW = Math.max(2, Math.ceil(w * scale));
  const pxH = Math.max(2, Math.ceil(h * scale));

  const canvas = document.createElement('canvas');
  canvas.width = pxW;
  canvas.height = pxH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const p2d = new Path2D();
  const a0 = path.anchors[0];
  p2d.moveTo((a0.x - minX) * scale, (a0.y - minY) * scale);
  const count = path.closed ? path.anchors.length : path.anchors.length - 1;
  for (let i = 0; i < count; i++) {
    const from = path.anchors[i];
    const to = path.anchors[(i + 1) % path.anchors.length];
    p2d.bezierCurveTo(
      (from.hox - minX) * scale, (from.hoy - minY) * scale,
      (to.hix - minX) * scale, (to.hiy - minY) * scale,
      (to.x - minX) * scale, (to.y - minY) * scale,
    );
  }
  if (path.closed) p2d.closePath();
  ctx.fillStyle = '#fff';
  ctx.fill(p2d, path.fillRule);

  const img = ctx.getImageData(0, 0, pxW, pxH);
  const entry = imageAtlas.add(key, img.data, pxW, pxH);
  if (!entry) return null;
  const mask: RasterMask = { entry, minX, minY, maxX, maxY };
  cache.set(key, mask);
  return mask;
}
