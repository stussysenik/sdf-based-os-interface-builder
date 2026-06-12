import { describe, it, expect } from 'vitest';
import { SpatialGrid } from '../scene/spatialIndex';
import { packScene, buildSceneIndex, primAABB, TILE_PX, FLOATS_PER_PRIM } from './pack';
import {
  pathToSegments,
  pointInPath,
  pathDistance,
  quadBezierDistance,
  cornerAnchor,
  rdpSimplify,
} from '../scene/path';
import type { Primitive, View, PathData } from '../types';

const VIEW: View = { camX: 0, camY: 0, zoom: 1 };

function rectPrim(id: string, x: number, y: number, w = 10, h = 10): Primitive {
  return {
    id,
    kind: 'rect',
    name: id,
    x,
    y,
    w,
    h,
    radius: 0,
    fill: [1, 0, 0, 1],
    stroke: [0, 0, 0, 0],
    strokeWidth: 0,
    visible: true,
  };
}

describe('spatial index (task 3.1)', () => {
  it('finds exactly the boxes intersecting a query rect', () => {
    const grid = new SpatialGrid();
    grid.build([
      { minX: 0, minY: 0, maxX: 10, maxY: 10 },
      { minX: 100, minY: 100, maxX: 110, maxY: 110 },
      { minX: -50, minY: -50, maxX: -40, maxY: -40 },
      { minX: 5, minY: 5, maxX: 200, maxY: 6 }, // wide sliver spanning cells
    ]);
    expect(grid.query({ minX: -5, minY: -5, maxX: 12, maxY: 12 })).toEqual([0, 3]);
    expect(grid.query({ minX: 99, minY: 99, maxX: 101, maxY: 101 })).toEqual([1]);
    expect(grid.query({ minX: 500, minY: 500, maxX: 600, maxY: 600 })).toEqual([]);
    // results are deduped and sorted even when boxes span many cells
    expect(grid.query({ minX: -100, minY: -100, maxX: 300, maxY: 300 })).toEqual([0, 1, 2, 3]);
  });

  it('handles negative coordinates without hash collisions', () => {
    const grid = new SpatialGrid();
    grid.build([
      { minX: -1000, minY: -1000, maxX: -990, maxY: -990 },
      { minX: 990, minY: 990, maxX: 1000, maxY: 1000 },
    ]);
    expect(grid.query({ minX: -1001, minY: -1001, maxX: -989, maxY: -989 })).toEqual([0]);
    expect(grid.query({ minX: 0, minY: 0, maxX: 1, maxY: 1 })).toEqual([]);
  });
});

describe('viewport culling (task 3.3)', () => {
  it('packs only primitives that can touch the viewport', () => {
    const prims = [
      rectPrim('in', 0, 0),
      rectPrim('out', 10_000, 10_000),
      rectPrim('edge', 405, 0, 10, 10), // viewport half-width at zoom 1, 800css = 400 (+pad)
    ];
    const grid = buildSceneIndex(prims);
    const packed = packScene(prims, grid, VIEW, 800, 600, 800, 600);
    expect(packed.primCount).toBe(2); // 'in' and 'edge' (its AABB overlaps the apron)
  });

  it('has no document-size cap: 5000 prims in view all pack', () => {
    const prims: Primitive[] = [];
    for (let i = 0; i < 5000; i++) {
      prims.push(rectPrim(`p${i}`, (i % 100) * 7 - 350, Math.floor(i / 100) * 7 - 175, 6, 6));
    }
    const grid = buildSceneIndex(prims);
    const packed = packScene(prims, grid, VIEW, 800, 600, 800, 600);
    expect(packed.primCount).toBe(5000);
    expect(packed.primData.length).toBe(5000 * FLOATS_PER_PRIM);
  });
});

describe('tiled assignment (task 3.2)', () => {
  it('assigns prims to exactly the tiles their screen AABB covers', () => {
    // One 10×10 rect at world origin; zoom 1, 800×600 css, 800×600 px target.
    // Screen center = (400, 300); AABB spans 394..406 × 294..306 px (1px apron)
    // → tiles x 24..25, y 18..19 (16px tiles).
    const prims = [rectPrim('c', 0, 0)];
    const grid = buildSceneIndex(prims);
    const packed = packScene(prims, grid, VIEW, 800, 600, 800, 600);
    const hit: Array<[number, number]> = [];
    for (let ty = 0; ty < packed.tilesY; ty++) {
      for (let tx = 0; tx < packed.tilesX; tx++) {
        const count = packed.tileHeads[(ty * packed.tilesX + tx) * 2 + 1];
        if (count > 0) hit.push([tx, ty]);
      }
    }
    expect(hit).toEqual([
      [24, 18],
      [25, 18],
      [24, 19],
      [25, 19],
    ]);
  });

  it('keeps painter order within a tile', () => {
    const prims = [rectPrim('back', 0, 0, 100, 100), rectPrim('front', 2, 2, 100, 100)];
    const grid = buildSceneIndex(prims);
    const packed = packScene(prims, grid, VIEW, 800, 600, 800, 600);
    // Find any tile containing both and assert index 0 precedes index 1.
    for (let t = 0; t < packed.tilesX * packed.tilesY; t++) {
      const off = packed.tileHeads[t * 2];
      const count = packed.tileHeads[t * 2 + 1];
      if (count === 2) {
        expect(packed.tileList[off]).toBe(0);
        expect(packed.tileList[off + 1]).toBe(1);
        return;
      }
    }
    throw new Error('expected at least one tile containing both prims');
  });

  it('tile grid covers the render target', () => {
    const prims = [rectPrim('a', 0, 0)];
    const grid = buildSceneIndex(prims);
    const packed = packScene(prims, grid, VIEW, 801, 601, 801, 601);
    expect(packed.tilesX).toBe(Math.ceil(801 / TILE_PX));
    expect(packed.tilesY).toBe(Math.ceil(601 / TILE_PX));
  });
});

describe('path math (task 2.3)', () => {
  const square: PathData = {
    anchors: [cornerAnchor(0, 0), cornerAnchor(100, 0), cornerAnchor(100, 100), cornerAnchor(0, 100)],
    closed: true,
    fillRule: 'nonzero',
  };

  it('flattens straight closed paths into degenerate quadratics', () => {
    const segs = pathToSegments(square, 0, 0);
    expect(segs.length).toBe(4 * 6);
  });

  it('point-in-path agrees with geometry for a square', () => {
    const segs = pathToSegments(square, 0, 0);
    expect(pointInPath(segs, 50, 50, 'nonzero')).toBe(true);
    expect(pointInPath(segs, 150, 50, 'nonzero')).toBe(false);
    expect(pointInPath(segs, -1, 50, 'nonzero')).toBe(false);
  });

  it('even-odd differs from nonzero on a self-overlapping path', () => {
    // Two overlapping squares drawn in the same direction: nonzero fills the
    // overlap (winding 2), even-odd leaves a hole (winding 2 is even).
    const overlapping: PathData = {
      anchors: [
        cornerAnchor(0, 0), cornerAnchor(60, 0), cornerAnchor(60, 60), cornerAnchor(0, 60),
        cornerAnchor(0, 0), cornerAnchor(40, 20), cornerAnchor(100, 20), cornerAnchor(100, 80), cornerAnchor(40, 80), cornerAnchor(40, 20),
      ],
      closed: true,
      fillRule: 'nonzero',
    };
    const segs = pathToSegments(overlapping, 0, 0);
    const inOverlap = { x: 50, y: 40 };
    expect(pointInPath(segs, inOverlap.x, inOverlap.y, 'nonzero')).toBe(true);
    expect(pointInPath(segs, inOverlap.x, inOverlap.y, 'evenodd')).toBe(false);
  });

  it('distance to a straight segment matches the analytic value', () => {
    // Degenerate quadratic = the segment (0,0)-(100,0); point at (50, 30).
    expect(quadBezierDistance(50, 30, 0, 0, 50, 0, 100, 0)).toBeCloseTo(30, 5);
    // Beyond the endpoint, distance is to the endpoint.
    expect(quadBezierDistance(110, 0, 0, 0, 50, 0, 100, 0)).toBeCloseTo(10, 5);
  });

  it('distance to a curve is within the control-polygon bound', () => {
    // Quadratic from (0,0) to (100,0) with control (50,100) passes through (50,50).
    const d = quadBezierDistance(50, 0, 0, 0, 50, 100, 100, 0);
    expect(d).toBeGreaterThan(0);
    expect(d).toBeLessThanOrEqual(50);
    expect(quadBezierDistance(50, 50, 0, 0, 50, 100, 100, 0)).toBeCloseTo(0, 4);
  });

  it('pathDistance returns the min across segments', () => {
    const segs = pathToSegments(square, 0, 0);
    expect(pathDistance(segs, 50, -10)).toBeCloseTo(10, 5);
    expect(pathDistance(segs, 50, 50)).toBeCloseTo(50, 5);
  });

  it('rdpSimplify keeps endpoints and drops collinear interior points', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 1, y: 0.01 },
      { x: 2, y: -0.01 },
      { x: 3, y: 0 },
      { x: 3, y: 50 }, // a real corner
      { x: 3, y: 100 },
    ];
    const out = rdpSimplify(pts, 0.5);
    expect(out[0]).toEqual(pts[0]);
    expect(out[out.length - 1]).toEqual(pts[pts.length - 1]);
    expect(out.length).toBeLessThan(pts.length);
    expect(out).toContainEqual({ x: 3, y: 0 });
  });
});

describe('prim AABBs', () => {
  it('include the stroke band and AA apron', () => {
    const p = rectPrim('s', 0, 0, 10, 10);
    p.strokeWidth = 4;
    const bb = primAABB(p);
    expect(bb.maxX).toBeCloseTo(5 + 2 + 1, 6);
  });
});
