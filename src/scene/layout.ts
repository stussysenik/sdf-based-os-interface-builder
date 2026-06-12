// Task 5.4 — the auto-layout pass.
//
// Containers with `layout.mode === 'stack' | 'grid'` OWN their children's
// positions: a layout pass resolves them from (direction, gap, padding, align,
// justify) before anything renders, exactly like Figma auto-layout or CSS
// flex. The pass is a pure tree→tree function with structural sharing — only
// repositioned nodes are replaced — so it slots between editing and
// flatten() without touching either, and memoizes like any other derivation.
//
// Anchor conventions (see types.ts): rect/circle/frame/section are CENTER-
// anchored, text/path/image boxes are handled through a common "box" model
// here — we compute each child's top-left box, then convert back to its
// anchor. Layout works in the parent's LOCAL space; the box origin is the
// container's top-left corner (container is center-anchored, so that's
// (-w/2, -h/2) in local coordinates).

import type { SceneNode, SceneTree } from '../types';
import { childrenOf } from './tree';

/** Size of a node's box for layout purposes. */
function boxSize(n: SceneNode): { w: number; h: number } {
  if (n.type === 'circle') return { w: n.w, h: n.w };
  return { w: n.w, h: n.h };
}

/** Convert a top-left box position to the node's stored anchor position. */
function anchorFromBox(n: SceneNode, boxX: number, boxY: number): { x: number; y: number } {
  if (n.type === 'text') return { x: boxX, y: boxY };
  const { w, h } = boxSize(n);
  return { x: boxX + w / 2, y: boxY + h / 2 };
}

/**
 * Resolve auto-layout for the whole tree. Returns a new tree where children
 * of stack/grid containers have computed x/y (and, under `align: 'stretch'`,
 * cross-axis sizes). Free containers and leaves pass through untouched.
 */
export function layoutTree(tree: SceneTree): SceneTree {
  let nodes = tree.nodes;
  let changed = false;

  const set = (id: string, patch: Partial<SceneNode>) => {
    const cur = nodes[id];
    // Skip no-op writes so structural sharing (and React memo) survive.
    let dirty = false;
    const curAny = cur as unknown as Record<string, unknown>;
    const patchAny = patch as unknown as Record<string, unknown>;
    for (const k in patchAny) {
      if (curAny[k] !== patchAny[k]) {
        dirty = true;
        break;
      }
    }
    if (!dirty) return;
    if (!changed) {
      nodes = { ...nodes };
      changed = true;
    }
    nodes[id] = { ...cur, ...patch };
  };

  const visit = (id: string) => {
    const node = nodes[id];
    if (!node) return;
    const kids = childrenOf({ nodes, rootId: tree.rootId }, id);
    const layout = node.layout;

    if (layout && layout.mode !== 'free' && kids.length > 0) {
      const pad = layout.padding ?? 0;
      const gap = layout.gap ?? 0;
      const innerW = node.w - pad * 2;
      const innerH = node.h - pad * 2;
      // Box origin: container is center-anchored.
      const ox = -node.w / 2 + pad;
      const oy = -node.h / 2 + pad;

      if (layout.mode === 'stack') {
        const row = (layout.direction ?? 'column') === 'row';
        const align = layout.align ?? 'start';
        const justify = layout.justify ?? 'start';

        // Stretch first so sizes are final before measuring.
        if (align === 'stretch') {
          for (const kidId of kids) {
            const kid = nodes[kidId];
            if (kid.type === 'text' || kid.type === 'circle') continue;
            set(kidId, row ? { h: innerH } : { w: innerW });
          }
        }

        const sizes = kids.map((k) => boxSize(nodes[k]));
        const mainTotal = sizes.reduce((s, b) => s + (row ? b.w : b.h), 0) + gap * (kids.length - 1);
        const mainAvail = row ? innerW : innerH;

        let cursor = 0;
        let step = gap;
        if (justify === 'center') cursor = (mainAvail - mainTotal) / 2;
        else if (justify === 'end') cursor = mainAvail - mainTotal;
        else if (justify === 'space-between' && kids.length > 1) {
          step = gap + (mainAvail - mainTotal) / (kids.length - 1);
        }

        kids.forEach((kidId, i) => {
          const kid = nodes[kidId];
          const b = sizes[i];
          const crossAvail = row ? innerH : innerW;
          const crossSize = row ? b.h : b.w;
          let cross = 0;
          if (align === 'center') cross = (crossAvail - crossSize) / 2;
          else if (align === 'end') cross = crossAvail - crossSize;
          const boxX = ox + (row ? cursor : cross);
          const boxY = oy + (row ? cross : cursor);
          set(kidId, anchorFromBox(kid, boxX, boxY));
          cursor += (row ? b.w : b.h) + step;
        });
      } else {
        // grid: equal tracks, row-major. Column count from the spec (via
        // direction-agnostic heuristic when unset): near-square.
        const cols = Math.max(1, layout.columns ?? Math.ceil(Math.sqrt(kids.length)));
        const rows = Math.ceil(kids.length / cols);
        const cellW = (innerW - gap * (cols - 1)) / cols;
        const cellH = (innerH - gap * (rows - 1)) / rows;
        kids.forEach((kidId, i) => {
          const kid = nodes[kidId];
          const col = i % cols;
          const rowI = Math.floor(i / cols);
          const b = boxSize(kid);
          const boxX = ox + col * (cellW + gap) + (cellW - b.w) / 2;
          const boxY = oy + rowI * (cellH + gap) + (cellH - b.h) / 2;
          set(kidId, anchorFromBox(kid, boxX, boxY));
        });
      }
    }

    for (const kidId of kids) visit(kidId);
  };

  visit(tree.rootId);
  return changed ? { nodes, rootId: tree.rootId } : tree;
}

/**
 * Resize a container applying per-child constraints (task 5.4's second half).
 * Children of FREE containers reposition/rescale according to their
 * `constraints` ({left|right|center|scale} per axis, default left/top = pinned
 * to the leading edge, i.e. they keep their local offset from center shifted
 * by the leading edge's movement). Auto-layout containers just resize — the
 * layout pass repositions their children anyway.
 */
export function resizeContainer(tree: SceneTree, id: string, newW: number, newH: number): SceneTree {
  const node = tree.nodes[id];
  if (!node) return tree;
  const oldW = node.w || 1;
  const oldH = node.h || 1;
  const nodes: Record<string, SceneNode> = { ...tree.nodes, [id]: { ...node, w: newW, h: newH } };

  const isLayout = node.layout && node.layout.mode !== 'free';
  if (!isLayout) {
    for (const kidId of childrenOf(tree, id)) {
      const kid = tree.nodes[kidId];
      const c = kid.constraints ?? { h: 'left', v: 'top' };
      const patch: Partial<SceneNode> = {};

      // Horizontal. Local coords are relative to the container CENTER, so a
      // left-pinned child keeps its distance to the left edge: x' = x + (newW-oldW)·(anchor-0.5)
      if (c.h === 'left') patch.x = kid.x - (newW - oldW) / 2;
      else if (c.h === 'right') patch.x = kid.x + (newW - oldW) / 2;
      else if (c.h === 'scale') {
        patch.x = (kid.x / oldW) * newW;
        patch.w = (kid.w / oldW) * newW;
      }
      // center: x unchanged.

      if (c.v === 'top') patch.y = kid.y - (newH - oldH) / 2;
      else if (c.v === 'bottom') patch.y = kid.y + (newH - oldH) / 2;
      else if (c.v === 'scale') {
        patch.y = (kid.y / oldH) * newH;
        patch.h = (kid.h / oldH) * newH;
      }

      nodes[kidId] = { ...kid, ...patch };
    }
  }
  return { ...tree, nodes };
}
