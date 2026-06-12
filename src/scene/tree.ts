// Tree operations and the flatten pass. This is the one place that understands
// the scene's shape; the renderer downstream is deliberately ignorant of it.
//
// Every mutation here is IMMUTABLE: it returns a new SceneTree with only the
// touched nodes replaced (structural sharing of everything else). That keeps
// React state updates cheap and predictable, and it is the groundwork for the
// "hypertime" history in Group 8 — an immutable snapshot per commit comes for
// free when mutations already produce fresh trees instead of editing in place.

import {
  type SceneNode,
  type SceneTree,
  type NodeType,
  type RGBA,
  type Primitive,
  isContainer,
} from '../types';
import { keyBetween } from './fracIndex';
import { pathToSegments, segmentsBounds } from './path';
import { imageAtlas } from '../renderer/imageAtlas';
import { ensureRasterMask } from '../renderer/rasterFallback';

const NO_COLOR: RGBA = [0, 0, 0, 0];

// ---------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------

let _seq = 0;
/** Document-local id. Lives in the document (so it is the *only* nondeterminism
 *  and never leaks into the render path — see design decision #7). */
export function newId(prefix = 'n'): string {
  return `${prefix}${(_seq++).toString(36)}_${Date.now().toString(36)}`;
}

/** A fresh tree with a single invisible root container at world origin. */
export function emptyTree(): SceneTree {
  const rootId = 'root';
  const root: SceneNode = {
    id: rootId,
    type: 'group',
    name: 'Page',
    parent: null,
    order: keyBetween(null, null),
    visible: true,
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    radius: 0,
    fill: NO_COLOR,
    stroke: NO_COLOR,
    strokeWidth: 0,
  };
  return { nodes: { [rootId]: root }, rootId };
}

export interface NodeInit {
  type: NodeType;
  name?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  radius?: number;
  fill?: RGBA;
  stroke?: RGBA;
  strokeWidth?: number;
  text?: string;
  fontSize?: number;
  path?: SceneNode['path'];
  image?: SceneNode['image'];
  blend?: SceneNode['blend'];
  clipsContent?: boolean;
  layout?: SceneNode['layout'];
  constraints?: SceneNode['constraints'];
}

function makeNode(init: NodeInit, parent: string, order: string, id = newId()): SceneNode {
  return {
    id,
    type: init.type,
    name: init.name ?? defaultName(init.type),
    parent,
    order,
    visible: true,
    x: init.x ?? 0,
    y: init.y ?? 0,
    w: init.w ?? 0,
    h: init.h ?? 0,
    radius: init.radius ?? 0,
    fill: init.fill ?? NO_COLOR,
    stroke: init.stroke ?? NO_COLOR,
    strokeWidth: init.strokeWidth ?? 0,
    text: init.text,
    fontSize: init.fontSize,
    path: init.path,
    image: init.image,
    blend: init.blend,
    clipsContent: init.clipsContent,
    layout: init.layout,
    constraints: init.constraints,
  };
}

function defaultName(type: NodeType): string {
  switch (type) {
    case 'rect':
      return 'Rectangle';
    case 'circle':
      return 'Circle';
    case 'text':
      return 'Text';
    case 'path':
      return 'Path';
    case 'image':
      return 'Image';
    case 'frame':
      return 'Frame';
    case 'section':
      return 'Section';
    case 'group':
      return 'Group';
  }
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

/** Child ids of `parentId`, sorted back-to-front (render order). */
export function childrenOf(tree: SceneTree, parentId: string): string[] {
  const kids: SceneNode[] = [];
  for (const id in tree.nodes) {
    const n = tree.nodes[id];
    if (n.parent === parentId) kids.push(n);
  }
  kids.sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
  return kids.map((n) => n.id);
}

/** All descendant ids of `id` (excludes `id` itself), in tree order. */
export function descendantsOf(tree: SceneTree, id: string): string[] {
  const out: string[] = [];
  for (const childId of childrenOf(tree, id)) {
    out.push(childId);
    out.push(...descendantsOf(tree, childId));
  }
  return out;
}

/** True if `maybeAncestor` is `id` or sits above it — used to block illegal
 *  reparents (you cannot drop a node into its own subtree). */
export function isAncestor(tree: SceneTree, maybeAncestor: string, id: string): boolean {
  let cur: string | null = id;
  while (cur) {
    if (cur === maybeAncestor) return true;
    cur = tree.nodes[cur]?.parent ?? null;
  }
  return false;
}

/** The order key to append after the current last child of `parentId`. */
function appendKey(tree: SceneTree, parentId: string): string {
  const kids = childrenOf(tree, parentId);
  const lastOrder = kids.length ? tree.nodes[kids[kids.length - 1]].order : null;
  return keyBetween(lastOrder, null);
}

// ---------------------------------------------------------------------------
// Mutations (all return a fresh tree)
// ---------------------------------------------------------------------------

/** Insert a new node as the front-most (top) child of `parentId`. */
export function insert(
  tree: SceneTree,
  init: NodeInit,
  parentId: string = tree.rootId,
): { tree: SceneTree; id: string } {
  const order = appendKey(tree, parentId);
  const node = makeNode(init, parentId, order);
  return {
    tree: { ...tree, nodes: { ...tree.nodes, [node.id]: node } },
    id: node.id,
  };
}

/** Patch arbitrary fields of one node. */
export function update(tree: SceneTree, id: string, patch: Partial<SceneNode>): SceneTree {
  const node = tree.nodes[id];
  if (!node) return tree;
  return { ...tree, nodes: { ...tree.nodes, [id]: { ...node, ...patch } } };
}

/** Move `id` under `newParent`. No-op (returns same tree) if it would create a
 *  cycle. By default it lands front-most among the new siblings. */
export function reparent(tree: SceneTree, id: string, newParent: string): SceneTree {
  if (id === tree.rootId) return tree;
  if (isAncestor(tree, id, newParent)) return tree; // cycle guard
  const node = tree.nodes[id];
  if (!node || !tree.nodes[newParent]) return tree;
  const order = appendKey(tree, newParent);
  return update(tree, id, { parent: newParent, order });
}

/**
 * Reorder `id` to sit between the siblings `beforeId` and `afterId` (either may
 * be null for an end). Only the moved node's `order` changes — that's the whole
 * point of fractional indexing. Pass siblings in back-to-front order:
 * `before` is the lower neighbor, `after` the higher one.
 */
export function reorder(
  tree: SceneTree,
  id: string,
  beforeId: string | null,
  afterId: string | null,
): SceneTree {
  const lo = beforeId ? tree.nodes[beforeId]?.order ?? null : null;
  const hi = afterId ? tree.nodes[afterId]?.order ?? null : null;
  return update(tree, id, { order: keyBetween(lo, hi) });
}

/** Bring `id` to the front (top) of its siblings. */
export function bringToFront(tree: SceneTree, id: string): SceneTree {
  const node = tree.nodes[id];
  if (!node || node.parent === null) return tree;
  return update(tree, id, { order: appendKey(tree, node.parent) });
}

/**
 * Deep-duplicate the subtree rooted at `id` (new ids throughout), placing the
 * copy just in front of the original among its siblings.
 */
export function duplicate(tree: SceneTree, id: string): { tree: SceneTree; id: string } {
  const src = tree.nodes[id];
  if (!src || src.parent === null) return { tree, id };

  const nodes = { ...tree.nodes };
  const idMap = new Map<string, string>();

  // Clone the source first so we can place it right after the original.
  const cloneId = newId();
  idMap.set(id, cloneId);
  nodes[cloneId] = { ...src, id: cloneId, order: appendKey(tree, src.parent) };

  // Then clone descendants, rewiring parent links to the cloned ancestors.
  for (const descId of descendantsOf(tree, id)) {
    const node = tree.nodes[descId];
    const copyId = newId();
    idMap.set(descId, copyId);
    nodes[copyId] = {
      ...node,
      id: copyId,
      parent: idMap.get(node.parent!) ?? node.parent,
    };
  }
  return { tree: { ...tree, nodes }, id: cloneId };
}

/** Delete `id` and its whole subtree. Root is never deletable. */
export function remove(tree: SceneTree, id: string): SceneTree {
  if (id === tree.rootId) return tree;
  if (!tree.nodes[id]) return tree;
  const doomed = new Set([id, ...descendantsOf(tree, id)]);
  const nodes: Record<string, SceneNode> = {};
  for (const nid in tree.nodes) {
    if (!doomed.has(nid)) nodes[nid] = tree.nodes[nid];
  }
  return { ...tree, nodes };
}

/**
 * Wrap `ids` (siblings under one parent) in a fresh group positioned at the
 * selection's bounding-box center, preserving every node's world position
 * (task 4.2). Returns the unchanged tree if ids span different parents.
 */
export function group(tree: SceneTree, ids: string[]): { tree: SceneTree; id: string | null } {
  const members = ids.map((i) => tree.nodes[i]).filter(Boolean);
  if (members.length < 1) return { tree, id: null };
  const parent = members[0].parent;
  if (parent === null || members.some((m) => m.parent !== parent)) return { tree, id: null };

  // Selection bbox center in the parent's local space (boxes by anchor kind).
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const m of members) {
    const topLeft = m.type === 'text' ? { x: m.x, y: m.y } : { x: m.x - m.w / 2, y: m.y - m.h / 2 };
    minX = Math.min(minX, topLeft.x);
    minY = Math.min(minY, topLeft.y);
    maxX = Math.max(maxX, topLeft.x + m.w);
    maxY = Math.max(maxY, topLeft.y + (m.type === 'circle' ? m.w : m.h));
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  // The group takes the z-slot of the front-most member.
  const orders = members.map((m) => m.order).sort();
  const g = makeNode({ type: 'group', x: cx, y: cy, w: maxX - minX, h: maxY - minY }, parent, orders[orders.length - 1]);

  const nodes = { ...tree.nodes, [g.id]: g };
  for (const m of members) {
    nodes[m.id] = { ...m, parent: g.id, x: m.x - cx, y: m.y - cy };
  }
  return { tree: { ...tree, nodes }, id: g.id };
}

/** Dissolve a container: its children move up to its parent, keeping their
 *  world positions; the container node is deleted. */
export function ungroup(tree: SceneTree, id: string): SceneTree {
  const node = tree.nodes[id];
  if (!node || !isContainer(node.type) || node.parent === null) return tree;
  const kids = childrenOf(tree, id);
  // Children take the container's z-slot: distinct keys minted between the
  // container's order and its next sibling's (or the end).
  const siblings = childrenOf(tree, node.parent);
  const next = siblings[siblings.indexOf(id) + 1];
  const hi = next ? tree.nodes[next].order : null;
  const nodes = { ...tree.nodes };
  let lo = node.order;
  for (const kidId of kids) {
    const kid = nodes[kidId];
    const order = keyBetween(lo, hi);
    lo = order;
    nodes[kidId] = { ...kid, parent: node.parent, x: kid.x + node.x, y: kid.y + node.y, order };
  }
  delete nodes[id];
  return { ...tree, nodes };
}

/** Toggle a node's visibility. */
export function toggleVisible(tree: SceneTree, id: string): SceneTree {
  const node = tree.nodes[id];
  if (!node) return tree;
  return update(tree, id, { visible: !node.visible });
}

/** World position of a node = sum of its own and all ancestors' local offsets
 *  (pure-translation transform). The origin its children are laid against. */
export function worldPositionOf(tree: SceneTree, id: string): { x: number; y: number } {
  let x = 0;
  let y = 0;
  let cur: string | null = id;
  while (cur) {
    const n: SceneNode | undefined = tree.nodes[cur];
    if (!n) break;
    x += n.x;
    y += n.y;
    cur = n.parent;
  }
  return { x, y };
}

/** Move `id` so it lands at absolute world (worldX, worldY), converting to the
 *  local coordinates of its parent. The canvas drags in world space; nodes
 *  store local — this bridges the two without the caller knowing the depth. */
export function setLocalFromWorld(tree: SceneTree, id: string, worldX: number, worldY: number): SceneTree {
  const node = tree.nodes[id];
  if (!node) return tree;
  const parentWorld = node.parent ? worldPositionOf(tree, node.parent) : { x: 0, y: 0 };
  return update(tree, id, { x: worldX - parentWorld.x, y: worldY - parentWorld.y });
}

// ---------------------------------------------------------------------------
// Flatten — the render pass entry point (task 1.3)
// ---------------------------------------------------------------------------

/** The clip rect a frame imposes on its children, in world coordinates. */
export type ClipRect = { x: number; y: number; hw: number; hh: number; r: number };

/** Intersect two clip rects; the result clips at least as hard as either. */
function intersectClip(a: ClipRect | undefined, b: ClipRect): ClipRect {
  if (!a) return b;
  const minX = Math.max(a.x - a.hw, b.x - b.hw);
  const maxX = Math.min(a.x + a.hw, b.x + b.hw);
  const minY = Math.max(a.y - a.hh, b.y - b.hh);
  const maxY = Math.min(a.y + a.hh, b.y + b.hh);
  return {
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2,
    hw: Math.max(0, (maxX - minX) / 2),
    hh: Math.max(0, (maxY - minY) / 2),
    // Corner radius does not compose exactly under intersection; the inner
    // (smaller) radius is the visually-correct approximation in practice.
    r: Math.min(a.r, b.r),
  };
}

/**
 * Walk the tree depth-first in z-order and emit leaf Primitives in ABSOLUTE
 * world coordinates. "Inherited transform" today is a translation: a child's
 * world position is its local position plus its container's world origin, where
 * a container's origin is its own world position. (Rotation/scale are future
 * work; keeping it pure translation now means a flat document flattens to the
 * exact coordinates it had before the refactor — the basis for the determinism
 * test.) Containers with a hidden ancestor contribute nothing; a hidden leaf is
 * skipped. The output order is the painter's order the renderer expects.
 *
 * Composition extensions (Group 4 / Group 2):
 *   • frame/section emit their own background rect (fill/stroke) BEFORE their
 *     children, so a frame is a card you can see, not just an origin;
 *   • a frame with `clipsContent` pushes its world rect onto the clip stack —
 *     every descendant prim carries the accumulated intersection;
 *   • path leaves flatten their anchors to world-space quadratics here (or to
 *     a baked raster mask when the node opted into the 2.4 fallback);
 *   • image leaves resolve their atlas UVs here.
 */
export function flatten(tree: SceneTree): Primitive[] {
  const out: Primitive[] = [];

  const base = (node: SceneNode, worldX: number, worldY: number, clip?: ClipRect): Primitive => ({
    id: node.id,
    kind: node.type as Primitive['kind'],
    name: node.name,
    x: worldX,
    y: worldY,
    w: node.w,
    h: node.h,
    radius: node.radius,
    fill: node.fill,
    stroke: node.stroke,
    strokeWidth: node.strokeWidth,
    visible: true,
    text: node.text,
    fontSize: node.fontSize,
    blend: node.blend,
    clip,
  });

  const walk = (
    id: string,
    originX: number,
    originY: number,
    parentVisible: boolean,
    clip: ClipRect | undefined,
  ) => {
    const node = tree.nodes[id];
    if (!node) return;
    const visible = parentVisible && node.visible;

    const worldX = originX + node.x;
    const worldY = originY + node.y;

    if (!isContainer(node.type)) {
      if (!visible) return;
      const prim = base(node, worldX, worldY, clip);

      if (node.type === 'path' && node.path) {
        if (node.path.raster) {
          const mask = ensureRasterMask(node.id, node.path);
          if (mask) {
            // Render the baked fill as a tinted textured quad. Stroke (if any)
            // still draws analytically via a second, path-kind prim.
            out.push({
              ...prim,
              kind: 'image',
              x: worldX + (mask.minX + mask.maxX) / 2,
              y: worldY + (mask.minY + mask.maxY) / 2,
              w: mask.maxX - mask.minX,
              h: mask.maxY - mask.minY,
              radius: 0,
              uv: mask.entry.uv,
              maskTint: true,
              strokeWidth: 0,
            });
            if (node.strokeWidth > 0 && node.stroke[3] > 0) {
              const segs = pathToSegments(node.path, worldX, worldY);
              out.push({ ...prim, segs, fill: [0, 0, 0, 0], fillRule: node.path.fillRule });
            }
            return;
          }
          // No Canvas2D (tests) — fall through to the analytic render.
        }
        const segs = pathToSegments(node.path, worldX, worldY);
        const b = segmentsBounds(segs);
        out.push({
          ...prim,
          segs,
          fillRule: node.path.fillRule,
          x: (b.minX + b.maxX) / 2,
          y: (b.minY + b.maxY) / 2,
          w: b.maxX - b.minX,
          h: b.maxY - b.minY,
        });
        return;
      }

      if (node.type === 'image' && node.image) {
        const entry = imageAtlas.get(node.image.assetId);
        out.push({ ...prim, uv: entry?.uv ?? [0, 0, 0, 0] });
        return;
      }

      out.push(prim);
      return; // leaves have no children
    }

    // Containers. Frames/sections paint their own background first (z-below
    // their children), and optionally clip their subtree.
    let childClip = clip;
    if (node.type === 'frame' || node.type === 'section') {
      if (visible && (node.fill[3] > 0 || (node.strokeWidth > 0 && node.stroke[3] > 0))) {
        out.push({ ...base(node, worldX, worldY, clip), kind: 'rect' });
      }
      if (node.clipsContent) {
        childClip = intersectClip(clip, {
          x: worldX,
          y: worldY,
          hw: node.w / 2,
          hh: node.h / 2,
          r: node.radius,
        });
        if (childClip.hw === 0 || childClip.hh === 0) return; // fully clipped away
      }
    }

    for (const childId of childrenOf(tree, id)) {
      walk(childId, worldX, worldY, visible, childClip);
    }
  };

  const root = tree.nodes[tree.rootId];
  if (root) {
    // The root itself is an origin at its own position; its visibility gates all.
    for (const childId of childrenOf(tree, tree.rootId)) {
      walk(childId, root.x, root.y, root.visible, undefined);
    }
  }
  return out;
}
