import { describe, it, expect } from 'vitest';
import { emptyTree, insert, update } from './tree';
import { layoutTree, resizeContainer } from './layout';
import { align } from './align';
import { snapBox } from './snap';
import { group, ungroup, childrenOf, worldPositionOf, flatten } from './tree';
import type { SceneTree } from '../types';

/** Frame (200×100, center at origin) with three 20×20 rects. */
function stackFixture(layout: object): { tree: SceneTree; frame: string; kids: string[] } {
  let t = emptyTree();
  const f = insert(t, { type: 'frame', w: 200, h: 100, x: 0, y: 0 });
  t = f.tree;
  const kids: string[] = [];
  for (let i = 0; i < 3; i++) {
    const r = insert(t, { type: 'rect', w: 20, h: 20, x: i * 999, y: 0 }, f.id);
    t = r.tree;
    kids.push(r.id);
  }
  t = update(t, f.id, { layout: layout as never });
  return { tree: t, frame: f.id, kids };
}

describe('auto layout (task 5.4)', () => {
  it('row stack places children left-to-right with gap and padding', () => {
    const { tree: t, kids } = stackFixture({ mode: 'stack', direction: 'row', gap: 10, padding: 5 });
    const out = layoutTree(t);
    // Box origin = (-100 + 5, -50 + 5); children are center-anchored 20×20.
    expect(out.nodes[kids[0]].x).toBeCloseTo(-95 + 10);
    expect(out.nodes[kids[1]].x).toBeCloseTo(-95 + 20 + 10 + 10);
    expect(out.nodes[kids[2]].x).toBeCloseTo(-95 + 2 * 30 + 10);
    expect(out.nodes[kids[0]].y).toBeCloseTo(-45 + 10);
  });

  it('justify space-between spreads children across the main axis', () => {
    const { tree: t, kids } = stackFixture({ mode: 'stack', direction: 'row', justify: 'space-between' });
    const out = layoutTree(t);
    // First box at left edge, last box flush right: centers at ±(100-10).
    expect(out.nodes[kids[0]].x).toBeCloseTo(-90);
    expect(out.nodes[kids[2]].x).toBeCloseTo(90);
  });

  it('align center centers the cross axis; stretch resizes it', () => {
    const { tree: t, kids } = stackFixture({ mode: 'stack', direction: 'row', align: 'center' });
    const out = layoutTree(t);
    expect(out.nodes[kids[0]].y).toBeCloseTo(0);

    const { tree: t2, kids: k2 } = stackFixture({ mode: 'stack', direction: 'row', align: 'stretch', padding: 5 });
    const out2 = layoutTree(t2);
    expect(out2.nodes[k2[0]].h).toBeCloseTo(90);
  });

  it('grid mode lays children into equal tracks', () => {
    const { tree: t, kids } = stackFixture({ mode: 'grid', columns: 3, gap: 0, padding: 0 });
    const out = layoutTree(t);
    // 3 columns over 200 wide: cells ~66.7 wide, child centers in each.
    expect(out.nodes[kids[0]].x).toBeCloseTo(-100 + 200 / 6);
    expect(out.nodes[kids[1]].x).toBeCloseTo(0, 1);
    expect(out.nodes[kids[2]].x).toBeCloseTo(100 - 200 / 6);
  });

  it('is a pure pass: the source tree keeps authored positions', () => {
    const { tree: t, kids } = stackFixture({ mode: 'stack' });
    layoutTree(t);
    expect(t.nodes[kids[1]].x).toBe(999);
  });

  it('returns the same tree identity when nothing moves', () => {
    const { tree: t } = stackFixture({ mode: 'stack' });
    const once = layoutTree(t);
    const twice = layoutTree(once);
    expect(twice).toBe(once);
  });
});

describe('resize constraints (task 5.4)', () => {
  it('left/top pins keep edge distances; right pins track the far edge', () => {
    let t = emptyTree();
    const f = insert(t, { type: 'frame', w: 200, h: 100 });
    t = f.tree;
    const a = insert(t, { type: 'rect', w: 20, h: 20, x: -80, y: -30 }, f.id); // near left
    t = a.tree;
    const b = insert(t, { type: 'rect', w: 20, h: 20, x: 80, y: 30, constraints: { h: 'right', v: 'bottom' } }, f.id);
    t = b.tree;

    const out = resizeContainer(t, f.id, 300, 160);
    // left-pinned: was 20 from the left edge (-100); new left edge is -150.
    expect(out.nodes[a.id].x).toBeCloseTo(-130);
    expect(out.nodes[a.id].y).toBeCloseTo(-60);
    // right-pinned: was 20 from the right edge (+100); new right edge +150.
    expect(out.nodes[b.id].x).toBeCloseTo(130);
    expect(out.nodes[b.id].y).toBeCloseTo(60);
  });

  it('scale constraints scale position and size proportionally', () => {
    let t = emptyTree();
    const f = insert(t, { type: 'frame', w: 200, h: 100 });
    t = f.tree;
    const a = insert(t, { type: 'rect', w: 50, h: 20, x: 50, y: 0, constraints: { h: 'scale', v: 'center' } }, f.id);
    t = a.tree;
    const out = resizeContainer(t, f.id, 400, 100);
    expect(out.nodes[a.id].x).toBeCloseTo(100);
    expect(out.nodes[a.id].w).toBeCloseTo(100);
  });
});

describe('align & distribute (task 5.3)', () => {
  function three(): { tree: SceneTree; ids: string[] } {
    let t = emptyTree();
    const ids: string[] = [];
    for (const [x, y, w] of [[0, 0, 20], [100, 40, 30], [200, 80, 40]] as const) {
      const r = insert(t, { type: 'rect', w, h: 20, x, y });
      t = r.tree;
      ids.push(r.id);
    }
    return { tree: t, ids };
  }

  it('align left brings all left edges to the selection min', () => {
    const { tree: t, ids } = three();
    const out = align(t, ids, 'left');
    // Selection minX = 0 - 10 = -10; each box left edge lands there.
    for (const [i, w] of [[0, 20], [1, 30], [2, 40]] as const) {
      expect(out.nodes[ids[i]].x - w / 2).toBeCloseTo(-10);
    }
  });

  it('distribute-h equalizes the gaps', () => {
    const { tree: t, ids } = three();
    const out = align(t, ids, 'distribute-h');
    const boxes = ids.map((id) => {
      const n = out.nodes[id];
      return { min: n.x - n.w / 2, max: n.x + n.w / 2 };
    });
    const gap1 = boxes[1].min - boxes[0].max;
    const gap2 = boxes[2].min - boxes[1].max;
    expect(gap1).toBeCloseTo(gap2);
  });
});

describe('snapping (task 5.2)', () => {
  it('locks onto a nearby edge within the threshold and reports a guide', () => {
    const moving = { minX: 52, minY: 0, maxX: 72, maxY: 20 };
    const cand = { minX: 50, minY: 100, maxX: 90, maxY: 140 };
    const res = snapBox(moving, [cand], 6);
    expect(res.dx).toBeCloseTo(-2); // snap left edge 52 → 50
    expect(res.guides.some((g) => g.axis === 'x' && g.at === 50)).toBe(true);
  });

  it('ignores candidates beyond the threshold', () => {
    const res = snapBox({ minX: 0, minY: 0, maxX: 10, maxY: 10 }, [{ minX: 100, minY: 100, maxX: 110, maxY: 110 }], 6);
    expect(res.dx).toBe(0);
    expect(res.dy).toBe(0);
    expect(res.guides).toEqual([]);
  });
});

describe('group / ungroup (task 4.2)', () => {
  it('group preserves world positions and ungroup restores them', () => {
    let t = emptyTree();
    const a = insert(t, { type: 'rect', w: 20, h: 20, x: 100, y: 0 });
    t = a.tree;
    const b = insert(t, { type: 'rect', w: 20, h: 20, x: 200, y: 50 });
    t = b.tree;

    const before = [worldPositionOf(t, a.id), worldPositionOf(t, b.id)];
    const g = group(t, [a.id, b.id]);
    expect(g.id).not.toBeNull();
    t = g.tree;
    expect(t.nodes[a.id].parent).toBe(g.id);
    expect(worldPositionOf(t, a.id)).toEqual(before[0]);
    expect(worldPositionOf(t, b.id)).toEqual(before[1]);
    // Flatten parity: same world coords as before grouping.
    const prims = flatten(t);
    expect(prims.find((p) => p.id === a.id)!.x).toBeCloseTo(100);

    t = ungroup(t, g.id!);
    expect(t.nodes[g.id!]).toBeUndefined();
    expect(t.nodes[a.id].parent).toBe(t.rootId);
    expect(worldPositionOf(t, a.id)).toEqual(before[0]);
    expect(childrenOf(t, t.rootId)).toHaveLength(2);
  });

  it('group refuses mixed-parent selections', () => {
    let t = emptyTree();
    const g1 = insert(t, { type: 'group' });
    t = g1.tree;
    const a = insert(t, { type: 'rect', w: 1, h: 1 }, g1.id);
    t = a.tree;
    const b = insert(t, { type: 'rect', w: 1, h: 1 });
    t = b.tree;
    expect(group(t, [a.id, b.id]).id).toBeNull();
  });
});
