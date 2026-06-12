import { describe, it, expect } from 'vitest';
import { authScene, settingsScene } from '../examples';
import { keyBetween } from './fracIndex';
import {
  flatten,
  childrenOf,
  insert,
  reparent,
  reorder,
  duplicate,
  remove,
  descendantsOf,
  isAncestor,
  worldPositionOf,
} from './tree';
import { packScene, buildSceneIndex } from '../renderer/pack';

// The single contract the whole render path rests on: a given scene graph +
// view must produce identical GPU input every time. We can't run WebGPU
// headless, so we assert the next-best, fully-deterministic thing — every
// buffer handed to the GPU (prims, tile index, segment pool) is byte-identical.
// The shader downstream is a pure function of those bytes (it uses no
// derivatives — see shaders.ts), so identical bytes ⇒ identical pixels.
const TEST_VIEW = { camX: 0, camY: 0, zoom: 1.3 };
function packOf(prims: ReturnType<typeof flatten>) {
  const grid = buildSceneIndex(prims);
  const packed = packScene(prims, grid, TEST_VIEW, 1280, 800, 1280, 800);
  return {
    n: packed.primCount,
    bytes: new Uint8Array(packed.primData.buffer.slice(0)),
    tiles: new Uint8Array(packed.tileList.buffer.slice(0)),
    heads: new Uint8Array(packed.tileHeads.buffer.slice(0)),
    segs: new Uint8Array(packed.segData.buffer.slice(0)),
  };
}

describe('determinism (task 1.5)', () => {
  it('flatten of the same tree is deeply identical across calls', () => {
    const tree = authScene();
    expect(flatten(tree)).toEqual(flatten(tree));
  });

  it('two independently-built identical scenes pack byte-for-byte the same', () => {
    const a = packOf(flatten(authScene()));
    const b = packOf(flatten(authScene()));
    expect(a.n).toBe(b.n);
    expect(a.bytes).toEqual(b.bytes);
    expect(a.heads).toEqual(b.heads);
    expect(a.tiles).toEqual(b.tiles);
    expect(a.segs).toEqual(b.segs);
  });

  it('settings scene packs deterministically too', () => {
    const a = packOf(flatten(settingsScene()));
    const b = packOf(flatten(settingsScene()));
    expect(a.bytes).toEqual(b.bytes);
    expect(a.tiles).toEqual(b.tiles);
  });
});

describe('flatten (task 1.3)', () => {
  it('emits leaves in back-to-front z-order with absolute coords', () => {
    const prims = flatten(authScene());
    expect(prims[0].name).toBe('Card'); // first child drawn first (back)
    expect(prims.map((p) => p.kind)).not.toContain(undefined);
    // Flat document under root at origin ⇒ local coords are world coords.
    expect(prims[0].x).toBe(0);
    expect(prims[0].y).toBe(0);
  });

  it('inherits a container translation onto descendants', () => {
    let t = authScene();
    const g = insert(t, { type: 'group', name: 'G', x: 100, y: 50 });
    t = g.tree;
    const child = insert(t, { type: 'rect', name: 'R', x: 10, y: 5, w: 20, h: 20 }, g.id);
    t = child.tree;
    const prim = flatten(t).find((p) => p.id === child.id)!;
    expect(prim.x).toBe(110); // 100 (group) + 10 (local)
    expect(prim.y).toBe(55);
  });

  it('hides a whole subtree when an ancestor is invisible', () => {
    let t = authScene();
    const g = insert(t, { type: 'group', name: 'G' });
    t = g.tree;
    const child = insert(t, { type: 'rect', name: 'R', w: 10, h: 10 }, g.id);
    t = child.tree;
    t = { ...t, nodes: { ...t.nodes, [g.id]: { ...t.nodes[g.id], visible: false } } };
    expect(flatten(t).find((p) => p.id === child.id)).toBeUndefined();
  });
});

describe('tree operations (task 1.2)', () => {
  it('insert appends front-most under a parent', () => {
    const t0 = authScene();
    const { tree, id } = insert(t0, { type: 'circle', w: 10, h: 10 });
    const kids = childrenOf(tree, tree.rootId);
    expect(kids[kids.length - 1]).toBe(id); // last = front
    expect(t0.nodes[id]).toBeUndefined(); // original tree untouched (immutable)
  });

  it('reorder changes only the moved node order key', () => {
    const t = authScene();
    const kids = childrenOf(t, t.rootId);
    const [a, b, c] = kids;
    const moved = reorder(t, c, a, b); // put c between a and b
    const after = childrenOf(moved, moved.rootId);
    expect(after.indexOf(c)).toBe(1);
    // every other node kept its exact order key
    for (const id of kids) {
      if (id !== c) expect(moved.nodes[id].order).toBe(t.nodes[id].order);
    }
  });

  it('reparent moves a subtree and blocks cycles', () => {
    let t = authScene();
    const g1 = insert(t, { type: 'group', name: 'G1' });
    t = g1.tree;
    const g2 = insert(t, { type: 'group', name: 'G2' }, g1.id);
    t = g2.tree;
    // legal: move a leaf into g2
    const leaf = childrenOf(t, t.rootId)[0];
    t = reparent(t, leaf, g2.id);
    expect(t.nodes[leaf].parent).toBe(g2.id);
    // illegal: move g1 into its own descendant g2 — no-op
    const before = t.nodes[g1.id].parent;
    t = reparent(t, g1.id, g2.id);
    expect(t.nodes[g1.id].parent).toBe(before);
    expect(isAncestor(t, g1.id, g2.id)).toBe(true);
  });

  it('duplicate deep-copies a subtree with fresh ids', () => {
    let t = authScene();
    const g = insert(t, { type: 'group', name: 'G' });
    t = g.tree;
    t = insert(t, { type: 'rect', w: 1, h: 1 }, g.id).tree;
    const before = Object.keys(t.nodes).length;
    const dup = duplicate(t, g.id);
    expect(Object.keys(dup.tree.nodes).length).toBe(before + 2); // group + its child
    expect(dup.id).not.toBe(g.id);
    expect(descendantsOf(dup.tree, dup.id).length).toBe(1);
  });

  it('remove deletes the node and its whole subtree', () => {
    let t = authScene();
    const g = insert(t, { type: 'group', name: 'G' });
    t = g.tree;
    t = insert(t, { type: 'rect', w: 1, h: 1 }, g.id).tree;
    const removed = remove(t, g.id);
    expect(removed.nodes[g.id]).toBeUndefined();
    expect(childrenOf(removed, g.id).length).toBe(0);
  });

  it('root is never removable', () => {
    const t = authScene();
    expect(remove(t, t.rootId).nodes[t.rootId]).toBeDefined();
  });

  it('worldPositionOf accumulates ancestor offsets', () => {
    let t = authScene();
    const g = insert(t, { type: 'group', x: 100, y: 200 });
    t = g.tree;
    const c = insert(t, { type: 'rect', x: 5, y: 7, w: 1, h: 1 }, g.id);
    t = c.tree;
    expect(worldPositionOf(t, c.id)).toEqual({ x: 105, y: 207 });
  });
});

describe('fractional indexing', () => {
  it('always mints a key strictly between its bounds', () => {
    const a = keyBetween(null, null);
    const b = keyBetween(a, null);
    expect(b > a).toBe(true);
    const mid = keyBetween(a, b);
    expect(mid > a && mid < b).toBe(true);
    // repeated midpoint insertion stays ordered
    let lo = a;
    for (let i = 0; i < 50; i++) {
      const k = keyBetween(lo, b);
      expect(k > lo && k < b).toBe(true);
      lo = k;
    }
  });

  it('prepend and append work at the ends', () => {
    const a = keyBetween(null, null);
    expect(keyBetween(null, a) < a).toBe(true);
    expect(keyBetween(a, null) > a).toBe(true);
  });
});
