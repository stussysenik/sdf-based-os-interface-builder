// The CPU→GPU bridge, now a three-stage pure pipeline (tasks 3.1–3.3):
//
//   1. CULL    — query the spatial grid with the viewport's world rect; only
//                nodes that can touch the screen go any further. This is what
//                removed the old 256-primitive cap: the GPU never sees the
//                whole document, only the visible slice, and the buffers grow
//                on demand for whatever that slice needs.
//   2. PACK    — write each visible shape into the flat Prim struct layout the
//                WGSL declares, and append path segments to the segment pool.
//   3. TILE    — partition the render target into 16×16-px tiles and record,
//                per tile, which prims overlap it (a counting sort, so the
//                within-tile order is exactly painter order). The fragment
//                shader then loops over ~a handful of prims per pixel instead
//                of the whole scene: O(visible + pixels), not O(pixels × n).
//
// Everything here is pure and GPU-free so the determinism test can assert
// byte-identical buffers for identical (scene, view, size) inputs.

import type { Primitive, View } from '../types';
import { SpatialGrid, type AABB } from '../scene/spatialIndex';
import { segmentsBounds } from '../scene/path';
import { layoutText, type GlyphQuad, type GpuFont } from '../text/font';

// Layout constants that MUST stay in lockstep with the WGSL `Prim` struct.
export const FLOATS_PER_PRIM = 28; // 112 bytes per primitive
export const TILE_PX = 16;

// flags bits — mirrored in shaders.ts
export const FLAG_EVENODD = 1;
export const FLAG_MULTIPLY = 2;
export const FLAG_CLIP = 4;
export const FLAG_MASK_TINT = 8;

const KIND_CODE: Record<string, number> = { rect: 0, circle: 1, path: 2, image: 3 };
/** Glyph prims (kind 4) are minted here, not by flatten: one per character
 *  quad, IN the text node's painter-order slot. Text is not a special pass —
 *  it is more SDFs in the same tile loop, which is what makes frames able to
 *  cover text behind them, clips apply to glyphs, and blends compose. */
const KIND_GLYPH = 4;

/** World-space AABB of one primitive, stroke band and AA apron included. */
export function primAABB(p: Primitive): AABB {
  const pad = p.strokeWidth / 2 + 1; // +1 world unit of AA apron
  if (p.kind === 'text') {
    const fs = p.fontSize ?? 24;
    return { minX: p.x - fs * 0.2, minY: p.y - fs * 0.2, maxX: p.x + p.w + fs * 0.2, maxY: p.y + p.h + fs * 0.2 };
  }
  if (p.kind === 'path' && p.segs) {
    const b = segmentsBounds(p.segs);
    return { minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad };
  }
  const hw = p.w / 2 + pad;
  const hh = (p.kind === 'circle' ? p.w / 2 : p.h / 2) + pad;
  return { minX: p.x - hw, minY: p.y - hh, maxX: p.x + hw, maxY: p.y + hh };
}

/** Build (or rebuild) the scene-change-scoped spatial index. */
export function buildSceneIndex(prims: readonly Primitive[]): SpatialGrid {
  const grid = new SpatialGrid();
  grid.build(prims.map(primAABB));
  return grid;
}

export interface PackedScene {
  /** Prim structs, exactly primCount × FLOATS_PER_PRIM floats. */
  primData: Float32Array;
  primCount: number;
  /** Quadratic segment pool referenced by path prims (vec2 pairs). */
  segData: Float32Array;
  /** Per-tile (offset, count) into tileList; 2 × tilesX × tilesY u32s. */
  tileHeads: Uint32Array;
  /** Concatenated per-tile prim indices, painter order within each tile. */
  tileList: Uint32Array;
  tilesX: number;
  tilesY: number;
  /** How many of the packed prims are glyph quads (telemetry). */
  textGlyphs: number;
}

/** A pack-stage work item: either a scene prim index or one expanded glyph. */
type PackEntry =
  | number // index into prims — rect / circle / path / image
  | { q: GlyphQuad; src: Primitive; spr: number };

/** Intersect a prim AABB with its clip rect (clipping only ever shrinks). */
function clipShrink(bb: AABB, clip: NonNullable<Primitive['clip']>): AABB {
  return {
    minX: Math.max(bb.minX, clip.x - clip.hw - 1),
    minY: Math.max(bb.minY, clip.y - clip.hh - 1),
    maxX: Math.min(bb.maxX, clip.x + clip.hw + 1),
    maxY: Math.min(bb.maxY, clip.y + clip.hh + 1),
  };
}

/**
 * Cull, pack, and tile one frame. `resX/resY` are the render-target pixels;
 * `cssW/cssH` the canvas CSS size (the world↔NDC map matches the shader).
 * Pass the scene's `SpatialGrid` (rebuild it on scene change, reuse across
 * frames). Output arrays are freshly sized to the frame — determinism over
 * micro-allocation; at 10k nodes packing still measures in microseconds.
 */
export function packScene(
  prims: readonly Primitive[],
  grid: SpatialGrid,
  view: View,
  resX: number,
  resY: number,
  cssW: number,
  cssH: number,
  font?: GpuFont,
): PackedScene {
  // --- 1. cull -------------------------------------------------------------
  const halfW = cssW / 2 / view.zoom;
  const halfH = cssH / 2 / view.zoom;
  const viewRect: AABB = {
    minX: view.camX - halfW,
    minY: view.camY - halfH,
    maxX: view.camX + halfW,
    maxY: view.camY + halfH,
  };
  const candidates = grid.query(viewRect);

  const tilesX = Math.max(1, Math.ceil(resX / TILE_PX));
  const tilesY = Math.max(1, Math.ceil(resY / TILE_PX));

  // --- 2. pack -------------------------------------------------------------
  // Text expands INLINE here: each character becomes a kind-4 glyph prim at
  // the text node's painter-order slot, so a frame drawn after a text node
  // covers it like any other shape — no privileged always-on-top text pass.
  const entries: PackEntry[] = [];
  let segFloats = 0;
  let textGlyphs = 0;
  for (const i of candidates) {
    const p = prims[i];
    if (!p.visible) continue;
    if (p.kind === 'text') {
      if (!font || !p.text) continue;
      const fs = p.fontSize ?? 24;
      // World-units of distance-field range per em — the shader rescales this
      // to screen pixels per frame (spr = sprFactor · pxPerWorld).
      const spr = (fs * font.distanceRangePx) / font.atlasFontPx;
      for (const q of layoutText(font, p.text, p.x, p.y, fs)) {
        entries.push({ q, src: p, spr });
        textGlyphs++;
      }
      continue;
    }
    entries.push(i);
    if (p.kind === 'path' && p.segs) segFloats += p.segs.length;
  }

  const primCount = entries.length;
  const primData = new Float32Array(primCount * FLOATS_PER_PRIM);
  const primU32 = new Uint32Array(primData.buffer);
  const segData = new Float32Array(segFloats);
  // Screen-space tile span per packed prim: x0,y0,x1,y1 (inclusive tiles).
  const span = new Int32Array(primCount * 4);

  const worldToPxX = (wx: number) => (((wx - view.camX) * view.zoom) / cssW + 0.5) * resX;
  const worldToPxY = (wy: number) => (((wy - view.camY) * view.zoom) / cssH + 0.5) * resY;

  let segCursor = 0; // in floats
  for (let n = 0; n < primCount; n++) {
    const e = entries[n];
    const o = n * FLOATS_PER_PRIM;
    let bb: AABB;

    if (typeof e === 'number') {
      const p = prims[e];

      primData[o + 0] = p.fill[0];
      primData[o + 1] = p.fill[1];
      primData[o + 2] = p.fill[2];
      primData[o + 3] = p.fill[3];
      primData[o + 4] = p.stroke[0];
      primData[o + 5] = p.stroke[1];
      primData[o + 6] = p.stroke[2];
      primData[o + 7] = p.stroke[3];
      primData[o + 8] = p.x;
      primData[o + 9] = p.y;
      primData[o + 10] = p.w / 2;
      primData[o + 11] = p.kind === 'circle' ? p.w / 2 : p.h / 2;

      let flags = 0;
      if (p.fillRule === 'evenodd') flags |= FLAG_EVENODD;
      if (p.blend === 'multiply') flags |= FLAG_MULTIPLY;
      if (p.maskTint) flags |= FLAG_MASK_TINT;
      if (p.clip) {
        flags |= FLAG_CLIP;
        primData[o + 12] = p.clip.x;
        primData[o + 13] = p.clip.y;
        primData[o + 14] = p.clip.hw;
        primData[o + 15] = p.clip.hh;
        primData[o + 26] = p.clip.r;
      }
      if (p.uv) {
        primData[o + 16] = p.uv[0];
        primData[o + 17] = p.uv[1];
        primData[o + 18] = p.uv[2];
        primData[o + 19] = p.uv[3];
      }
      primData[o + 20] = p.radius;
      primData[o + 21] = p.strokeWidth;
      primU32[o + 22] = KIND_CODE[p.kind] ?? 0;
      primU32[o + 23] = flags;

      if (p.kind === 'path' && p.segs) {
        primU32[o + 24] = segCursor / 2; // offset in vec2 units
        primU32[o + 25] = p.segs.length / 6; // segment count
        segData.set(p.segs, segCursor);
        segCursor += p.segs.length;
      }

      // Tile span from the world AABB (clip-aware: clipping only shrinks).
      bb = primAABB(p);
      if (p.clip) bb = clipShrink(bb, p.clip);
    } else {
      // Glyph quad: a box prim whose ink coverage comes from the font atlas.
      const { q, src, spr } = e;
      primData[o + 0] = src.fill[0];
      primData[o + 1] = src.fill[1];
      primData[o + 2] = src.fill[2];
      primData[o + 3] = src.fill[3];
      // stroke stays zero — glyph contours come from the field, not a band.
      primData[o + 8] = (q.x0 + q.x1) / 2;
      primData[o + 9] = (q.y0 + q.y1) / 2;
      primData[o + 10] = (q.x1 - q.x0) / 2;
      primData[o + 11] = (q.y1 - q.y0) / 2;

      let flags = 0;
      if (src.blend === 'multiply') flags |= FLAG_MULTIPLY;
      if (src.clip) {
        flags |= FLAG_CLIP;
        primData[o + 12] = src.clip.x;
        primData[o + 13] = src.clip.y;
        primData[o + 14] = src.clip.hw;
        primData[o + 15] = src.clip.hh;
        primData[o + 26] = src.clip.r;
      }
      primData[o + 16] = q.u0;
      primData[o + 17] = q.v0;
      primData[o + 18] = q.u1;
      primData[o + 19] = q.v1;
      primU32[o + 22] = KIND_GLYPH;
      primU32[o + 23] = flags;
      primData[o + 27] = spr; // glyphSpr in the WGSL struct

      bb = { minX: q.x0 - 1, minY: q.y0 - 1, maxX: q.x1 + 1, maxY: q.y1 + 1 };
      if (src.clip) bb = clipShrink(bb, src.clip);
    }

    const x0 = Math.max(0, Math.floor(worldToPxX(bb.minX) / TILE_PX));
    const y0 = Math.max(0, Math.floor(worldToPxY(bb.minY) / TILE_PX));
    const x1 = Math.min(tilesX - 1, Math.floor(worldToPxX(bb.maxX) / TILE_PX));
    const y1 = Math.min(tilesY - 1, Math.floor(worldToPxY(bb.maxY) / TILE_PX));
    span[n * 4] = x0;
    span[n * 4 + 1] = y0;
    span[n * 4 + 2] = x1;
    span[n * 4 + 3] = y1;
  }

  // --- 3. tile (counting sort keeps painter order within each tile) ---------
  const tileCount = tilesX * tilesY;
  const counts = new Uint32Array(tileCount);
  for (let n = 0; n < primCount; n++) {
    const x0 = span[n * 4], y0 = span[n * 4 + 1], x1 = span[n * 4 + 2], y1 = span[n * 4 + 3];
    if (x1 < x0 || y1 < y0) continue;
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) counts[ty * tilesX + tx]++;
    }
  }
  const tileHeads = new Uint32Array(tileCount * 2);
  let offset = 0;
  for (let t = 0; t < tileCount; t++) {
    tileHeads[t * 2] = offset;
    tileHeads[t * 2 + 1] = counts[t];
    offset += counts[t];
  }
  const tileList = new Uint32Array(offset);
  const cursors = new Uint32Array(tileCount); // next write slot per tile
  for (let n = 0; n < primCount; n++) {
    const x0 = span[n * 4], y0 = span[n * 4 + 1], x1 = span[n * 4 + 2], y1 = span[n * 4 + 3];
    if (x1 < x0 || y1 < y0) continue;
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        const t = ty * tilesX + tx;
        tileList[tileHeads[t * 2] + cursors[t]++] = n;
      }
    }
  }

  return { primData, primCount, segData, tileHeads, tileList, tilesX, tilesY, textGlyphs };
}
