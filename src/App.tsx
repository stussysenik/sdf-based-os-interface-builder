import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Canvas } from './components/Canvas';
import { LayersPanel } from './components/LayersPanel';
import { PropertiesPanel } from './components/PropertiesPanel';
import { ThemeToggle } from './components/ThemeToggle';
import { Overlay, type GridMode } from './components/Overlay';
import { useTheme, readCssVar } from './theme';
import { EXAMPLES, authScene } from './examples';
import * as tree from './scene/tree';
import { layoutTree, resizeContainer } from './scene/layout';
import { align, type AlignOp } from './scene/align';
import { snapBox, type Box, type Guide, type SpacingBadge } from './scene/snap';
import { buildSceneIndex } from './renderer/pack';
import type { LeafKind, RGBA, SceneNode, SceneTree, View } from './types';
import { isContainer } from './types';

const START_VIEW: View = { camX: 0, camY: 0, zoom: 1.3 };
const TEAL: RGBA = [0.55, 0.85, 0.65, 1];
const INK: RGBA = [0.1, 0.1, 0.13, 1];
const WHITE: RGBA = [1, 1, 1, 1];
const BORDER: RGBA = [0.85, 0.85, 0.88, 1];
const CLEAR: RGBA = [1, 1, 1, 0];

export default function App() {
  const { theme, toggle } = useTheme();
  // The document is a tree; the LAYOUT PASS resolves auto-layout containers,
  // and the renderer consumes the flattened result of that resolved tree.
  const [scene, setScene] = useState<SceneTree>(() => authScene());
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [view, setView] = useState<View>(START_VIEW);
  const [raster, setRaster] = useState(false);
  const [block, setBlock] = useState(10);
  const [gridMode, setGridMode] = useState<GridMode>('none');
  const [error, setError] = useState<string | null>(null);
  const [canvasBg, setCanvasBg] = useState(() => readCssVar('--canvas-bg') || '#e9e6dd');
  const [stats, setStats] = useState<{ fps: number; packMs: number; visiblePrims: number; fontSource: string } | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [spacing, setSpacing] = useState<SpacingBadge[]>([]);

  const zoomId = useId();
  const blockId = useId();
  const rasterId = useId();
  const gridId = useId();

  // The SDF canvas backdrop follows the editor theme.
  useEffect(() => {
    setCanvasBg(readCssVar('--canvas-bg') || (theme === 'dark' ? '#101116' : '#e9e6dd'));
  }, [theme]);

  // scene → layout pass → flatten → spatial index: one chain of memos, each
  // recomputed only when its input identity changes.
  const laidOut = useMemo(() => layoutTree(scene), [scene]);
  const flat = useMemo(() => tree.flatten(laidOut), [laidOut]);
  const grid = useMemo(() => buildSceneIndex(flat), [flat]);

  const selected: SceneNode | null = selectedIds.length === 1 ? scene.nodes[selectedIds[0]] ?? null : null;

  /** World bbox of a node — its own prim, or the union of its subtree's. */
  const nodeWorldBox = useCallback(
    (id: string): Box | null => {
      const wanted = new Set([id, ...tree.descendantsOf(laidOut, id)]);
      let box: Box | null = null;
      for (const p of flat) {
        if (!wanted.has(p.id)) continue;
        const b: Box =
          p.kind === 'text'
            ? { minX: p.x, minY: p.y, maxX: p.x + p.w, maxY: p.y + p.h }
            : { minX: p.x - p.w / 2, minY: p.y - (p.kind === 'circle' ? p.w : p.h) / 2, maxX: p.x + p.w / 2, maxY: p.y + (p.kind === 'circle' ? p.w : p.h) / 2 };
        box = box
          ? { minX: Math.min(box.minX, b.minX), minY: Math.min(box.minY, b.minY), maxX: Math.max(box.maxX, b.maxX), maxY: Math.max(box.maxY, b.maxY) }
          : b;
      }
      // Containers with no visible prims still need a box (e.g. empty frame).
      if (!box) {
        const n = laidOut.nodes[id];
        if (!n) return null;
        const w = tree.worldPositionOf(laidOut, id);
        return { minX: w.x - n.w / 2, minY: w.y - n.h / 2, maxX: w.x + n.w / 2, maxY: w.y + n.h / 2 };
      }
      return box;
    },
    [flat, laidOut],
  );

  const selectionBoxes = useMemo(
    () => selectedIds.map(nodeWorldBox).filter((b): b is Box => b !== null),
    [selectedIds, nodeWorldBox],
  );

  // ---------------------------------------------------------------------
  // Selection semantics (task 4.3): click selects the TOP-LEVEL ancestor;
  // double-click steps one level deeper toward the clicked leaf; clicking
  // inside an already-selected container keeps (or shift-toggles) it.
  // ---------------------------------------------------------------------
  const resolvePick = useCallback(
    (leafId: string | null, mods: { shift: boolean; dbl: boolean }): string[] => {
      let next: string[];
      if (!leafId) {
        next = mods.shift ? selectedIds : [];
      } else {
        // Ancestor chain from top-level (child of root) down to the leaf.
        const chain: string[] = [];
        let cur: string | null = leafId;
        while (cur && cur !== scene.rootId) {
          chain.unshift(cur);
          cur = scene.nodes[cur]?.parent ?? null;
        }
        const selectedIdx = chain.findIndex((id) => selectedIds.includes(id));
        let target: string;
        if (mods.dbl) {
          target = selectedIdx >= 0 && selectedIdx < chain.length - 1 ? chain[selectedIdx + 1] : chain[chain.length - 1];
        } else if (selectedIdx >= 0) {
          target = chain[selectedIdx];
        } else {
          target = chain[0];
        }
        if (mods.shift) {
          next = selectedIds.includes(target) ? selectedIds.filter((i) => i !== target) : [...selectedIds, target];
        } else {
          next = [target];
        }
      }
      setSelectedIds(next);
      return next;
    },
    [scene, selectedIds],
  );

  // ---------------------------------------------------------------------
  // Dragging with snapping (task 5.2)
  // ---------------------------------------------------------------------
  const dragSnapshot = useRef<Map<string, { x: number; y: number }>>(new Map());

  /** Nodes whose parent runs auto-layout have derived positions — skip them. */
  const movable = useCallback(
    (ids: string[]) =>
      ids.filter((id) => {
        const n = scene.nodes[id];
        if (!n || !n.parent) return false;
        const parent = scene.nodes[n.parent];
        return !(parent?.layout && parent.layout.mode !== 'free');
      }),
    [scene],
  );

  const onDragStart = useCallback(
    (ids: string[]) => {
      const snap = new Map<string, { x: number; y: number }>();
      for (const id of movable(ids)) snap.set(id, tree.worldPositionOf(scene, id));
      dragSnapshot.current = snap;
    },
    [scene, movable],
  );

  const onDragMove = useCallback(
    (dx: number, dy: number) => {
      const snap = dragSnapshot.current;
      if (snap.size === 0) return;

      // Union box of the moving selection at its proposed position.
      let moving: Box | null = null;
      for (const [id] of snap) {
        const b = nodeWorldBox(id);
        if (b) {
          moving = moving
            ? { minX: Math.min(moving.minX, b.minX), minY: Math.min(moving.minY, b.minY), maxX: Math.max(moving.maxX, b.maxX), maxY: Math.max(moving.maxY, b.maxY) }
            : b;
        }
      }

      let fdx = dx;
      let fdy = dy;
      if (moving) {
        // Re-anchor the box to the snapshot, then propose the delta.
        const cur = dragSnapshot.current;
        const firstId = cur.keys().next().value as string;
        const start = cur.get(firstId)!;
        const now = tree.worldPositionOf(scene, firstId);
        const proposed: Box = {
          minX: moving.minX - (now.x - start.x) + dx,
          minY: moving.minY - (now.y - start.y) + dy,
          maxX: moving.maxX - (now.x - start.x) + dx,
          maxY: moving.maxY - (now.y - start.y) + dy,
        };
        // Candidates: visible prims not in the moving set.
        const movingSet = new Set<string>();
        for (const [id] of cur) {
          movingSet.add(id);
          for (const d of tree.descendantsOf(scene, id)) movingSet.add(d);
        }
        const candidates: Box[] = [];
        for (const p of flat) {
          if (movingSet.has(p.id)) continue;
          candidates.push(
            p.kind === 'text'
              ? { minX: p.x, minY: p.y, maxX: p.x + p.w, maxY: p.y + p.h }
              : { minX: p.x - p.w / 2, minY: p.y - (p.kind === 'circle' ? p.w : p.h) / 2, maxX: p.x + p.w / 2, maxY: p.y + (p.kind === 'circle' ? p.w : p.h) / 2 },
          );
          if (candidates.length > 400) break; // plenty for guides
        }
        const threshold = 6 / view.zoom;
        const res = snapBox(proposed, candidates, threshold);
        fdx = dx + res.dx;
        fdy = dy + res.dy;
        setGuides(res.guides);
        setSpacing(res.spacing);
      }

      setScene((s) => {
        let t = s;
        for (const [id, start] of dragSnapshot.current) {
          t = tree.setLocalFromWorld(t, id, start.x + fdx, start.y + fdy);
        }
        return t;
      });
    },
    [scene, flat, view.zoom, nodeWorldBox],
  );

  const onDragEnd = useCallback(
    (worldX: number, worldY: number) => {
      setGuides([]);
      setSpacing([]);
      const movingSet = new Set<string>();
      for (const [id] of dragSnapshot.current) {
        movingSet.add(id);
        for (const d of tree.descendantsOf(scene, id)) movingSet.add(d);
      }
      // Reparent-on-drop (task 4.2): find the front-most frame/section whose
      // box contains the cursor and isn't part of the moving selection.
      let targetFrame: string | null = null;
      for (let i = flat.length - 1; i >= 0; i--) {
        const p = flat[i];
        if (movingSet.has(p.id)) continue;
        const n = scene.nodes[p.id];
        if (!n || (n.type !== 'frame' && n.type !== 'section')) continue;
        if (Math.abs(worldX - p.x) <= p.w / 2 && Math.abs(worldY - p.y) <= p.h / 2) {
          targetFrame = p.id;
          break;
        }
      }
      // Snapshot the ids NOW: the setScene updater runs later (during the next
      // render), after dragSnapshot has been reset below — reading the ref
      // inside the updater would see an empty map and silently do nothing.
      const movedIds = [...dragSnapshot.current.keys()];
      setScene((s) => {
        let t = s;
        for (const id of movedIds) {
          const newParent = targetFrame ?? t.rootId;
          if (t.nodes[id]?.parent === newParent) continue;
          const world = tree.worldPositionOf(t, id);
          t = tree.reparent(t, id, newParent);
          t = tree.setLocalFromWorld(t, id, world.x, world.y);
        }
        return t;
      });
      dragSnapshot.current = new Map();
    },
    [scene, flat],
  );

  // ---------------------------------------------------------------------
  // Resize via the SE handle (single selection), constraint-aware.
  // ---------------------------------------------------------------------
  const resizeStart = useRef<{ id: string; w: number; h: number; x: number; y: number } | null>(null);
  const onResizeStart = useCallback(() => {
    if (selectedIds.length !== 1) return;
    const n = scene.nodes[selectedIds[0]];
    if (n) resizeStart.current = { id: n.id, w: n.w, h: n.h, x: n.x, y: n.y };
  }, [scene, selectedIds]);

  const onResizeMove = useCallback((dx: number, dy: number) => {
    const start = resizeStart.current;
    if (!start) return;
    setScene((s) => {
      const n = s.nodes[start.id];
      if (!n || n.type === 'text') return s;
      const newW = Math.max(2, start.w + dx);
      const newH = n.type === 'circle' ? newW : Math.max(2, start.h + dy);
      // Keep the top-left edge pinned (anchor is the center).
      const patch = { x: start.x + (newW - start.w) / 2, y: start.y + (newH - start.h) / 2 };
      if (isContainer(n.type)) {
        const resized = resizeContainer(s, start.id, newW, newH);
        return tree.update(resized, start.id, patch);
      }
      return tree.update(s, start.id, { ...patch, w: newW, h: newH });
    });
  }, []);

  // ---------------------------------------------------------------------
  // Editing commands (operate on the whole selection)
  // ---------------------------------------------------------------------
  const addElement = useCallback(
    (kind: LeafKind | 'frame' | 'section') => {
      const parentId = selected && isContainer(selected.type) ? selected.id : scene.rootId;
      const parentWorld = tree.worldPositionOf(scene, parentId);
      const localX = view.camX - parentWorld.x;
      const localY = view.camY - parentWorld.y;
      let init;
      if (kind === 'text') {
        init = { type: kind, name: '“Text”', x: localX, y: localY, w: 'Text'.length * 28 * 0.55, h: 28 * 1.3, fill: INK, text: 'Text', fontSize: 28 } as const;
      } else if (kind === 'circle') {
        init = { type: kind, name: 'Circle', x: localX, y: localY, w: 100, h: 100, fill: TEAL } as const;
      } else if (kind === 'frame') {
        init = { type: kind, x: localX, y: localY, w: 420, h: 320, radius: 12, fill: WHITE, stroke: BORDER, strokeWidth: 1.5, clipsContent: true } as const;
      } else if (kind === 'section') {
        init = { type: kind, x: localX, y: localY, w: 640, h: 440, radius: 0, fill: [0.5, 0.5, 0.55, 0.06] as RGBA, stroke: BORDER, strokeWidth: 1 } as const;
      } else {
        init = { type: 'rect' as const, name: 'Rectangle', x: localX, y: localY, w: 180, h: 120, radius: 16, fill: TEAL } as const;
      }
      setScene((s) => {
        const r = tree.insert(s, { stroke: CLEAR, strokeWidth: 0, ...init }, parentId);
        setSelectedIds([r.id]);
        return r.tree;
      });
    },
    [scene, selected, view.camX, view.camY],
  );

  const loadExample = useCallback((build: () => SceneTree) => {
    setScene(build());
    setSelectedIds([]);
    setView(START_VIEW);
  }, []);

  const patchSelected = useCallback(
    (patch: Partial<SceneNode>) => {
      if (selectedIds.length !== 1) return;
      setScene((s) => tree.update(s, selectedIds[0], patch));
    },
    [selectedIds],
  );

  const resizeSelectedContainer = useCallback(
    (w: number, h: number) => {
      if (selectedIds.length !== 1) return;
      setScene((s) => resizeContainer(s, selectedIds[0], w, h));
    },
    [selectedIds],
  );

  const toggleVisible = useCallback((id: string) => {
    setScene((s) => tree.toggleVisible(s, id));
  }, []);
  const deleteNodeById = useCallback((id: string) => {
    setScene((s) => tree.remove(s, id));
    setSelectedIds((cur) => cur.filter((i) => i !== id));
  }, []);
  const reparentNode = useCallback((id: string, newParent: string) => {
    setScene((s) => tree.reparent(s, id, newParent));
  }, []);

  const duplicateSelection = useCallback(() => {
    setScene((s) => {
      let t = s;
      const newIds: string[] = [];
      for (const id of selectedIds) {
        const r = tree.duplicate(t, id);
        t = r.tree;
        if (r.id !== id) newIds.push(r.id);
      }
      if (newIds.length) setSelectedIds(newIds);
      return t;
    });
  }, [selectedIds]);

  const deleteSelection = useCallback(() => {
    setScene((s) => {
      let t = s;
      for (const id of selectedIds) t = tree.remove(t, id);
      return t;
    });
    setSelectedIds([]);
  }, [selectedIds]);

  const nudgeSelection = useCallback(
    (dx: number, dy: number) => {
      setScene((s) => {
        let t = s;
        for (const id of movable(selectedIds)) {
          const n = t.nodes[id];
          if (n) t = tree.update(t, id, { x: n.x + dx, y: n.y + dy });
        }
        return t;
      });
    },
    [selectedIds, movable],
  );

  const groupSelection = useCallback(() => {
    setScene((s) => {
      const r = tree.group(s, selectedIds);
      if (r.id) setSelectedIds([r.id]);
      return r.tree;
    });
  }, [selectedIds]);

  const ungroupSelection = useCallback(() => {
    setScene((s) => {
      let t = s;
      for (const id of selectedIds) {
        if (t.nodes[id] && isContainer(t.nodes[id].type)) t = tree.ungroup(t, id);
      }
      return t;
    });
    setSelectedIds([]);
  }, [selectedIds]);

  const alignSelection = useCallback(
    (op: AlignOp) => {
      setScene((s) => align(s, selectedIds, op));
    },
    [selectedIds],
  );

  const onLayersSelect = useCallback((id: string) => setSelectedIds([id]), []);

  const zoomLabel = view.zoom >= 100 ? `${Math.round(view.zoom)}` : view.zoom.toFixed(2);
  const accent = readCssVar('--accent') || '#0f62fe';

  return (
    <div className="app">
      <a className="skip-link" href="#canvas-stage">
        Skip to canvas
      </a>

      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <h1>SDF Interface Builder</h1>
        </div>

        <div className="tools">
          <div className="toolgroup" role="group" aria-label="Add elements">
            <button type="button" onClick={() => addElement('frame')}>
              <span aria-hidden="true">⬚</span> Frame
            </button>
            <button type="button" onClick={() => addElement('section')}>
              <span aria-hidden="true">▤</span> Section
            </button>
            <button type="button" onClick={() => addElement('rect')}>
              <span aria-hidden="true">▭</span> Rect
            </button>
            <button type="button" onClick={() => addElement('circle')}>
              <span aria-hidden="true">◯</span> Circle
            </button>
            <button type="button" onClick={() => addElement('text')}>
              <span aria-hidden="true">T</span> Text
            </button>
          </div>

          <span className="divider" aria-hidden="true" />

          <div className="toolgroup" role="group" aria-label="Example interfaces">
            <span className="toolgroup-label">Examples:</span>
            {EXAMPLES.map((ex) => (
              <button type="button" key={ex.id} onClick={() => loadExample(ex.build)}>
                {ex.label}
              </button>
            ))}
          </div>

          <span className="divider" aria-hidden="true" />

          <div className="range-control">
            <label htmlFor={zoomId}>Zoom</label>
            <input
              id={zoomId}
              type="range"
              min={Math.log(0.05)}
              max={Math.log(5000)}
              step={0.001}
              value={Math.log(view.zoom)}
              aria-valuetext={`${zoomLabel} times`}
              onChange={(e) => setView((v) => ({ ...v, zoom: Math.exp(parseFloat(e.target.value)) }))}
            />
            <output className="readout" htmlFor={zoomId}>
              {zoomLabel}×
            </output>
          </div>
          <button type="button" onClick={() => setView(START_VIEW)}>
            Reset view
          </button>

          <span className="divider" aria-hidden="true" />

          <div className="toolgroup">
            <label htmlFor={gridId} className="toolgroup-label">
              Grid
            </label>
            <select id={gridId} value={gridMode} onChange={(e) => setGridMode(e.target.value as GridMode)}>
              <option value="none">None</option>
              <option value="pixel">Pixel</option>
              <option value="column">Columns</option>
            </select>
          </div>

          <span className="divider" aria-hidden="true" />

          <div className="toolgroup">
            <input id={rasterId} type="checkbox" checked={raster} onChange={(e) => setRaster(e.target.checked)} />
            <label htmlFor={rasterId} className="toolgroup-label">
              Raster sim
            </label>
            {raster && (
              <div className="range-control">
                <label htmlFor={blockId}>block</label>
                <input id={blockId} type="range" min={2} max={32} step={1} value={block} aria-valuetext={`${block} pixels`} onChange={(e) => setBlock(parseInt(e.target.value))} />
                <output className="readout" htmlFor={blockId}>
                  {block}px
                </output>
              </div>
            )}
          </div>

          <span className="divider" aria-hidden="true" />
          <ThemeToggle theme={theme} onToggle={toggle} />
        </div>
      </header>

      <div className="body">
        <aside className="sidebar left" aria-label="Layers">
          <LayersPanel
            scene={scene}
            selectedId={selectedIds[0] ?? null}
            onSelect={onLayersSelect}
            onToggleVisible={toggleVisible}
            onDelete={deleteNodeById}
            onReparent={reparentNode}
          />
        </aside>

        <main id="canvas-stage" className="stage" tabIndex={-1} aria-label="Canvas">
          {error ? (
            <div className="error-screen" role="alert">
              <h2>WebGPU unavailable</h2>
              <p>{error}</p>
              <p>Open this in a Chromium-based browser (Chrome / Edge / Arc) with WebGPU enabled.</p>
            </div>
          ) : (
            <>
              <Canvas
                scene={flat}
                grid={grid}
                view={view}
                canvasBgHex={canvasBg}
                raster={raster}
                block={block}
                selectionBoxes={selectionBoxes}
                onPick={resolvePick}
                onChangeView={setView}
                onDragStart={onDragStart}
                onDragMove={onDragMove}
                onDragEnd={onDragEnd}
                onResizeStart={onResizeStart}
                onResizeMove={onResizeMove}
                onDuplicate={duplicateSelection}
                onDelete={deleteSelection}
                onNudge={nudgeSelection}
                onGroup={groupSelection}
                onUngroup={ungroupSelection}
                onError={setError}
                onStats={setStats}
              />
              <Overlay
                view={view}
                gridMode={gridMode}
                selection={selectionBoxes}
                guides={guides}
                spacing={spacing}
                measures={[]}
                accent={accent}
              />
            </>
          )}
          {stats && (
            <output className="perf-hud" aria-label="Render performance">
              {Math.round(stats.fps)} fps · {stats.packMs.toFixed(1)} ms pack · {stats.visiblePrims} prims ·{' '}
              {stats.fontSource}
            </output>
          )}
          <p className="hint-bar">
            Scroll to zoom · space-drag to pan · drag to move · double-click to enter groups · ⌘G to group ·{' '}
            <b>Raster sim</b> shows why SDF wins.
          </p>
        </main>

        <aside className="sidebar right" aria-label="Properties">
          <PropertiesPanel
            node={selected}
            selectionCount={selectedIds.length}
            onChange={patchSelected}
            onResizeContainer={resizeSelectedContainer}
            onAlign={alignSelection}
            onGroup={groupSelection}
            onUngroup={ungroupSelection}
          />
        </aside>
      </div>
    </div>
  );
}
