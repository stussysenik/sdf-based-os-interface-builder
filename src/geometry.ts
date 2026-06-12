import type { Primitive, View } from './types';
import { pointInPath, pathDistance } from './scene/path';

// Screen <-> world conversions. These mirror the mapping in the WGSL fragment
// shader exactly — if one changes, the other must too, or clicks won't line up
// with what you see.
//
//   world = camCenter + (screenPx - canvasCenter) / zoom
//
// zoom is pixels-per-world-unit, so dividing a pixel delta by zoom yields a
// world delta. y grows downward in both spaces.

export function screenToWorld(
  sx: number,
  sy: number,
  cssW: number,
  cssH: number,
  view: View,
): { x: number; y: number } {
  return {
    x: view.camX + (sx - cssW / 2) / view.zoom,
    y: view.camY + (sy - cssH / 2) / view.zoom,
  };
}

/** Topmost primitive containing a world point, or null. Iterates back-to-front
 *  so the visually frontmost shape wins, matching the painter's-order render.
 *  Clip-aware (task 4.3): a point outside a prim's inherited clip rect cannot
 *  hit it, exactly as those pixels were never painted. */
export function hitTest(scene: Primitive[], wx: number, wy: number): Primitive | null {
  for (let i = scene.length - 1; i >= 0; i--) {
    const p = scene[i];
    if (!p.visible) continue;
    if (p.clip) {
      if (Math.abs(wx - p.clip.x) > p.clip.hw || Math.abs(wy - p.clip.y) > p.clip.hh) continue;
    }
    if (p.kind === 'text') {
      // Text uses a top-left origin; w/h hold its approximate box.
      if (wx >= p.x && wx <= p.x + p.w && wy >= p.y && wy <= p.y + p.h) return p;
      continue;
    }
    if (p.kind === 'path' && p.segs) {
      const filled = p.fill[3] > 0 && pointInPath(p.segs, wx, wy, p.fillRule ?? 'nonzero');
      const stroked = p.strokeWidth > 0 && pathDistance(p.segs, wx, wy) <= p.strokeWidth / 2 + 1;
      if (filled || stroked) return p;
      continue;
    }
    const dx = wx - p.x;
    const dy = wy - p.y;
    if (p.kind === 'circle') {
      const r = p.w / 2;
      if (dx * dx + dy * dy <= r * r) return p;
    } else {
      // rect, image, raster-mask quads, frame backgrounds
      if (Math.abs(dx) <= p.w / 2 && Math.abs(dy) <= p.h / 2) return p;
    }
  }
  return null;
}
