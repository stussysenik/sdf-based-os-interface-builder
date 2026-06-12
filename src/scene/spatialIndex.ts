// Task 3.1 — a uniform-grid spatial index over node bounds.
//
// Why a grid and not an R-tree? The query pattern is "one rectangle (the
// viewport) against many mostly-small boxes", rebuilt only when the scene
// changes. A uniform grid answers that in O(cells touched + candidates) with
// trivial, allocation-light code and — crucially for this project — fully
// deterministic iteration order. R-trees win on wildly mixed object sizes and
// incremental updates; neither dominates here, and the grid is ~80 lines.
//
// The grid hashes each item's AABB into every cell it overlaps. Queries collect
// candidates from the cells the query rect touches, dedupe, then run an exact
// AABB test. Results always come back sorted by insertion index so downstream
// consumers (the tile builder, painter-order packing) stay deterministic.

export interface AABB {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export class SpatialGrid {
  private cellSize = 512;
  private cells = new Map<number, number[]>(); // cell key -> item indices
  private boxes: AABB[] = [];

  /** Build from scratch. Cell size adapts to the median item diagonal so tiny
   *  icons and huge frames both hash into a sane number of cells. */
  build(boxes: AABB[]) {
    this.boxes = boxes;
    this.cells.clear();
    if (boxes.length === 0) return;

    // Median extent → cell size (clamped). Sorting a copy keeps build O(n log n).
    const extents = boxes
      .map((b) => Math.max(b.maxX - b.minX, b.maxY - b.minY))
      .sort((a, b) => a - b);
    const median = extents[extents.length >> 1] || 1;
    this.cellSize = Math.min(4096, Math.max(64, median * 2));

    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      const x0 = Math.floor(b.minX / this.cellSize);
      const x1 = Math.floor(b.maxX / this.cellSize);
      const y0 = Math.floor(b.minY / this.cellSize);
      const y1 = Math.floor(b.maxY / this.cellSize);
      for (let cy = y0; cy <= y1; cy++) {
        for (let cx = x0; cx <= x1; cx++) {
          const key = hashCell(cx, cy);
          let list = this.cells.get(key);
          if (!list) {
            list = [];
            this.cells.set(key, list);
          }
          list.push(i);
        }
      }
    }
  }

  /** Indices of items whose AABB intersects `q`, ascending (insertion order). */
  query(q: AABB): number[] {
    if (this.boxes.length === 0) return [];
    const x0 = Math.floor(q.minX / this.cellSize);
    const x1 = Math.floor(q.maxX / this.cellSize);
    const y0 = Math.floor(q.minY / this.cellSize);
    const y1 = Math.floor(q.maxY / this.cellSize);

    const seen = new Set<number>();
    const out: number[] = [];
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const list = this.cells.get(hashCell(cx, cy));
        if (!list) continue;
        for (const i of list) {
          if (seen.has(i)) continue;
          seen.add(i);
          const b = this.boxes[i];
          if (b.minX <= q.maxX && b.maxX >= q.minX && b.minY <= q.maxY && b.maxY >= q.minY) {
            out.push(i);
          }
        }
      }
    }
    out.sort((a, b) => a - b);
    return out;
  }
}

/** Pack two signed cell coords into one integer key (Szudzik-style pairing
 *  after mapping to naturals — collision-free for |coord| < 2^15). */
function hashCell(cx: number, cy: number): number {
  const a = cx >= 0 ? cx * 2 : -cx * 2 - 1;
  const b = cy >= 0 ? cy * 2 : -cy * 2 - 1;
  return a >= b ? a * a + a + b : b * b + a;
}

export function aabbUnion(a: AABB, b: AABB): AABB {
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}
