// Task 5.3 — alignment and distribution, pure tree transforms.
//
// Operands are sibling-agnostic: each node is aligned in WORLD space against
// the selection's combined bounds, then written back through its parent's
// origin (setLocalFromWorld). Distribution sorts by current position and
// equalizes the gaps — the Figma behavior, not equal centers.

import type { SceneTree } from '../types';
import { setLocalFromWorld, worldPositionOf } from './tree';

export type AlignOp =
  | 'left'
  | 'center-h'
  | 'right'
  | 'top'
  | 'center-v'
  | 'bottom'
  | 'distribute-h'
  | 'distribute-v';

interface WorldBox {
  id: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** Anchor offset: anchor − boxMin (re-applied after the box moves). */
  ax: number;
  ay: number;
}

function worldBoxOf(tree: SceneTree, id: string): WorldBox | null {
  const n = tree.nodes[id];
  if (!n) return null;
  const w = worldPositionOf(tree, id);
  if (n.type === 'text') {
    return { id, minX: w.x, minY: w.y, maxX: w.x + n.w, maxY: w.y + n.h, ax: 0, ay: 0 };
  }
  const hw = n.w / 2;
  const hh = (n.type === 'circle' ? n.w : n.h) / 2;
  return { id, minX: w.x - hw, minY: w.y - hh, maxX: w.x + hw, maxY: w.y + hh, ax: hw, ay: hh };
}

/** Apply an alignment/distribution op to `ids` (2+ nodes). */
export function align(tree: SceneTree, ids: string[], op: AlignOp): SceneTree {
  const boxes = ids.map((id) => worldBoxOf(tree, id)).filter((b): b is WorldBox => b !== null);
  if (boxes.length < 2) return tree;

  const minX = Math.min(...boxes.map((b) => b.minX));
  const maxX = Math.max(...boxes.map((b) => b.maxX));
  const minY = Math.min(...boxes.map((b) => b.minY));
  const maxY = Math.max(...boxes.map((b) => b.maxY));

  let t = tree;
  const moveTo = (b: WorldBox, boxX: number, boxY: number) => {
    t = setLocalFromWorld(t, b.id, boxX + b.ax, boxY + b.ay);
  };

  switch (op) {
    case 'left':
      for (const b of boxes) moveTo(b, minX, b.minY);
      break;
    case 'right':
      for (const b of boxes) moveTo(b, maxX - (b.maxX - b.minX), b.minY);
      break;
    case 'center-h': {
      const c = (minX + maxX) / 2;
      for (const b of boxes) moveTo(b, c - (b.maxX - b.minX) / 2, b.minY);
      break;
    }
    case 'top':
      for (const b of boxes) moveTo(b, b.minX, minY);
      break;
    case 'bottom':
      for (const b of boxes) moveTo(b, b.minX, maxY - (b.maxY - b.minY));
      break;
    case 'center-v': {
      const c = (minY + maxY) / 2;
      for (const b of boxes) moveTo(b, b.minX, c - (b.maxY - b.minY) / 2);
      break;
    }
    case 'distribute-h': {
      const sorted = boxes.slice().sort((a, b) => a.minX - b.minX);
      const total = sorted.reduce((s, b) => s + (b.maxX - b.minX), 0);
      const gap = (maxX - minX - total) / (sorted.length - 1);
      let cursor = minX;
      for (const b of sorted) {
        moveTo(b, cursor, b.minY);
        cursor += b.maxX - b.minX + gap;
      }
      break;
    }
    case 'distribute-v': {
      const sorted = boxes.slice().sort((a, b) => a.minY - b.minY);
      const total = sorted.reduce((s, b) => s + (b.maxY - b.minY), 0);
      const gap = (maxY - minY - total) / (sorted.length - 1);
      let cursor = minY;
      for (const b of sorted) {
        moveTo(b, b.minX, cursor);
        cursor += b.maxY - b.minY + gap;
      }
      break;
    }
  }
  return t;
}
