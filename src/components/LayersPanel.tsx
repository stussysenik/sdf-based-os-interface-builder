import { useMemo, useRef, useState } from 'react';
import type { NodeType, SceneTree } from '../types';
import { childrenOf } from '../scene/tree';
import { isContainer } from '../types';

interface Props {
  scene: SceneTree;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onToggleVisible: (id: string) => void;
  onDelete: (id: string) => void;
  onReparent?: (id: string, newParent: string) => void;
}

const icon = (t: NodeType): string => {
  switch (t) {
    case 'rect':
      return '▭';
    case 'circle':
      return '◯';
    case 'text':
      return 'T';
    case 'path':
      return '✎';
    case 'image':
      return '▦';
    case 'frame':
      return '⬚';
    case 'section':
      return '▤';
    case 'group':
      return '❏';
  }
};

const ROW_H = 34; // px — keep in sync with .layer-row height in index.css
const OVERSCAN = 8;

interface FlatRow {
  id: string;
  depth: number;
  hasKids: boolean;
}

/**
 * Task 3.4 — the layers panel is VIRTUALIZED: the tree is flattened to a row
 * list (front-most first, collapse-aware) and only the rows inside the scroll
 * window are mounted. A 10k-node document costs ~30 DOM rows, not 10k. Spacer
 * divs above and below keep the scrollbar honest.
 *
 * Reparent-on-drop (task 4.2): rows are draggable; dropping one onto a
 * container row moves it inside (cycle-safe — tree.reparent refuses).
 */
export function LayersPanel({ scene, selectedId, onSelect, onToggleVisible, onDelete, onReparent }: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(600);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const dragId = useRef<string | null>(null);

  const rows = useMemo(() => {
    const out: FlatRow[] = [];
    const walk = (id: string, depth: number) => {
      const kids = childrenOf(scene, id).slice().reverse(); // front-first
      for (const childId of kids) {
        const node = scene.nodes[childId];
        if (!node) continue;
        const childKids = isContainer(node.type) ? childrenOf(scene, childId) : [];
        out.push({ id: childId, depth, hasKids: childKids.length > 0 });
        if (childKids.length > 0 && !collapsed.has(childId)) walk(childId, depth + 1);
      }
    };
    walk(scene.rootId, 0);
    return out;
  }, [scene, collapsed]);

  const first = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((scrollTop + viewH) / ROW_H) + OVERSCAN);
  const slice = rows.slice(first, last);

  const toggleCollapse = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <section className="panel" aria-labelledby="layers-heading">
      <div className="panel-head">
        <span className="tick" aria-hidden="true" />
        <h2 id="layers-heading">Layers</h2>
        <span className="panel-meta">{rows.length}</span>
      </div>
      {rows.length === 0 ? (
        <p className="empty">No layers yet — add a shape or text.</p>
      ) : (
        <div
          ref={scrollRef}
          className="layer-scroll"
          onScroll={(e) => {
            setScrollTop(e.currentTarget.scrollTop);
            setViewH(e.currentTarget.clientHeight);
          }}
        >
          <ul
            className="layer-list"
            role="tree"
            aria-label="Scene tree"
            style={{ height: rows.length * ROW_H, position: 'relative' }}
          >
            {slice.map((row, i) => {
              const node = scene.nodes[row.id];
              if (!node) return null;
              const selected = row.id === selectedId;
              const isCollapsed = collapsed.has(row.id);
              const canDrop = isContainer(node.type);
              return (
                <li
                  key={row.id}
                  role="treeitem"
                  aria-selected={selected}
                  aria-level={row.depth + 1}
                  aria-expanded={row.hasKids ? !isCollapsed : undefined}
                  className="layer-tree-item"
                  style={{ position: 'absolute', top: (first + i) * ROW_H, left: 0, right: 0, height: ROW_H }}
                >
                  <div
                    className={`layer-row${selected ? ' selected' : ''}${dropTarget === row.id ? ' drop-target' : ''}`}
                    draggable
                    onDragStart={(e) => {
                      dragId.current = row.id;
                      e.dataTransfer.effectAllowed = 'move';
                    }}
                    onDragOver={(e) => {
                      if (canDrop && dragId.current && dragId.current !== row.id) {
                        e.preventDefault();
                        setDropTarget(row.id);
                      }
                    }}
                    onDragLeave={() => setDropTarget((t) => (t === row.id ? null : t))}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (canDrop && dragId.current && onReparent) onReparent(dragId.current, row.id);
                      dragId.current = null;
                      setDropTarget(null);
                    }}
                  >
                    {row.hasKids ? (
                      <button
                        type="button"
                        className="icon-btn caret"
                        aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${node.name}`}
                        style={{ marginLeft: row.depth * 14 }}
                        onClick={() => toggleCollapse(row.id)}
                      >
                        <span aria-hidden="true">{isCollapsed ? '▸' : '▾'}</span>
                      </button>
                    ) : (
                      <span className="caret-spacer" style={{ marginLeft: row.depth * 14 }} aria-hidden="true" />
                    )}
                    <button
                      type="button"
                      className="layer-select"
                      aria-current={selected ? 'true' : undefined}
                      onClick={() => onSelect(row.id)}
                    >
                      <span className="layer-icon" aria-hidden="true">
                        {icon(node.type)}
                      </span>
                      <span className="layer-name">{node.name}</span>
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-pressed={!node.visible}
                      aria-label={`${node.visible ? 'Hide' : 'Show'} ${node.name}`}
                      onClick={() => onToggleVisible(row.id)}
                    >
                      <span aria-hidden="true">{node.visible ? '◉' : '○'}</span>
                    </button>
                    <button
                      type="button"
                      className="icon-btn danger"
                      aria-label={`Delete ${node.name}`}
                      onClick={() => onDelete(row.id)}
                    >
                      <span aria-hidden="true">✕</span>
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
