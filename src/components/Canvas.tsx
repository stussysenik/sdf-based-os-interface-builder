import { useEffect, useRef } from 'react';
import { WebGPUSdfRenderer, type RenderStats } from '../renderer/renderer';
import type { Primitive, View } from '../types';
import type { SpatialGrid } from '../scene/spatialIndex';
import type { Box } from '../scene/snap';
import { hexToRgb } from '../color';
import { screenToWorld, hitTest } from '../geometry';

interface Props {
  scene: Primitive[];
  grid: SpatialGrid;
  view: View;
  canvasBgHex: string;
  raster: boolean;
  block: number;
  /** Bounding boxes of the current selection, world coords (drives the SE
   *  resize handle hit area; the Overlay component draws them). */
  selectionBoxes: Box[];
  /** True disables all editing interactions (Dev Mode, task 11.1). */
  readOnly?: boolean;
  /**
   * Pointer-down / double-click on the canvas. Returns the RESOLVED selection
   * (tree-aware semantics live in App) so a drag can start immediately on it.
   */
  onPick: (leafId: string | null, mods: { shift: boolean; dbl: boolean }) => string[];
  onChangeView: (v: View) => void;
  /** Snapshot the positions of the picked ids — a move is about to start. */
  onDragStart: (ids: string[]) => void;
  /** Cumulative world-space delta from drag start (App applies snapping). */
  onDragMove: (dx: number, dy: number) => void;
  /** Pointer released at world (x, y) after a real move (drop-into-frame). */
  onDragEnd: (worldX: number, worldY: number) => void;
  /** Resize the single selection by a world-space delta (SE handle). */
  onResizeStart: () => void;
  onResizeMove: (dx: number, dy: number) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onNudge: (dx: number, dy: number) => void;
  onGroup: () => void;
  onUngroup: () => void;
  onError: (msg: string) => void;
  /** Called ~2×/s with engine telemetry (fps, pack time, visible prims). */
  onStats?: (s: RenderStats & { fps: number }) => void;
}

type DragState =
  | { mode: 'pan'; startX: number; startY: number; startCam: { x: number; y: number } }
  | { mode: 'move'; ids: string[]; startWorld: { x: number; y: number }; moved: boolean }
  | { mode: 'resize'; startWorld: { x: number; y: number } }
  | null;

export function Canvas(props: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<WebGPUSdfRenderer | null>(null);
  const dragRef = useRef<DragState>(null);
  const spaceRef = useRef(false);
  const sizeRef = useRef({ cssW: 1, cssH: 1, drawW: 1, drawH: 1 });

  // Mirror props so the render loop / native listeners read fresh values.
  const p = useRef(props);
  p.current = props;
  const liveView = useRef(props.view);
  liveView.current = props.view;

  const commitView = (v: View) => {
    liveView.current = v;
    p.current.onChangeView(v);
  };

  useEffect(() => {
    const canvas = canvasRef.current!;
    let raf = 0;
    let disposed = false;
    WebGPUSdfRenderer.create(canvas)
      .then((r) => {
        if (disposed) {
          r.destroy();
          return;
        }
        rendererRef.current = r;
        let frames = 0;
        let lastReport = performance.now();
        const loop = () => {
          const { cssW, cssH, drawW, drawH } = sizeRef.current;
          r.render(p.current.scene, p.current.grid, p.current.view, drawW, drawH, cssW, cssH, {
            bg: hexToRgb(p.current.canvasBgHex),
            raster: p.current.raster,
            block: p.current.block,
          });
          frames++;
          const now = performance.now();
          if (now - lastReport >= 500) {
            p.current.onStats?.({ ...r.stats, fps: (frames * 1000) / (now - lastReport) });
            frames = 0;
            lastReport = now;
          }
          raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);
      })
      .catch((e) => p.current.onError(String(e?.message ?? e)));
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      rendererRef.current?.destroy();
      rendererRef.current = null;
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ro = new ResizeObserver(() => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const drawW = Math.max(1, Math.floor(rect.width * dpr));
      const drawH = Math.max(1, Math.floor(rect.height * dpr));
      canvas.width = drawW;
      canvas.height = drawH;
      sizeRef.current = { cssW: rect.width, cssH: rect.height, drawW, drawH };
    });
    ro.observe(canvas);
    return () => ro.disconnect();
  }, []);

  // Wheel = zoom anchored at the cursor.
  useEffect(() => {
    const canvas = canvasRef.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const { cssW, cssH } = sizeRef.current;
      const view = liveView.current;
      const before = screenToWorld(sx, sy, cssW, cssH, view);
      const factor = Math.exp(-e.deltaY * 0.0015);
      const zoom = Math.max(0.02, Math.min(8000, view.zoom * factor));
      commitView({ camX: before.x - (sx - cssW / 2) / zoom, camY: before.y - (sy - cssH / 2) / zoom, zoom });
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);

  // Space toggles a pan cursor (held).
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && document.activeElement?.tagName !== 'INPUT') spaceRef.current = true;
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') spaceRef.current = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  const localXY = (e: React.PointerEvent | React.MouseEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { sx: e.clientX - rect.left, sy: e.clientY - rect.top };
  };

  /** Is the cursor over the SE resize handle of a single selection? */
  const overResizeHandle = (sx: number, sy: number): boolean => {
    const boxes = p.current.selectionBoxes;
    if (boxes.length !== 1) return false;
    const { cssW, cssH } = sizeRef.current;
    const view = liveView.current;
    const hx = (boxes[0].maxX - view.camX) * view.zoom + cssW / 2;
    const hy = (boxes[0].maxY - view.camY) * view.zoom + cssH / 2;
    return Math.abs(sx - hx) <= 7 && Math.abs(sy - hy) <= 7;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    canvasRef.current!.focus();
    canvasRef.current!.setPointerCapture(e.pointerId);
    const { sx, sy } = localXY(e);
    const { cssW, cssH } = sizeRef.current;
    const view = liveView.current;
    if (spaceRef.current || e.button === 1) {
      dragRef.current = { mode: 'pan', startX: sx, startY: sy, startCam: { x: view.camX, y: view.camY } };
      return;
    }
    const world = screenToWorld(sx, sy, cssW, cssH, view);
    if (!p.current.readOnly && overResizeHandle(sx, sy)) {
      p.current.onResizeStart();
      dragRef.current = { mode: 'resize', startWorld: world };
      return;
    }
    const hit = hitTest(p.current.scene, world.x, world.y);
    const ids = p.current.onPick(hit ? hit.id : null, { shift: e.shiftKey, dbl: false });
    if (hit && ids.length > 0 && !p.current.readOnly) {
      p.current.onDragStart(ids);
      dragRef.current = { mode: 'move', ids, startWorld: world, moved: false };
    }
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const { sx, sy } = localXY(e);
    const { cssW, cssH } = sizeRef.current;
    const world = screenToWorld(sx, sy, cssW, cssH, liveView.current);
    const hit = hitTest(p.current.scene, world.x, world.y);
    if (hit) p.current.onPick(hit.id, { shift: false, dbl: true });
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    const { sx, sy } = localXY(e);
    const { cssW, cssH } = sizeRef.current;
    const view = liveView.current;
    if (drag.mode === 'pan') {
      commitView({ ...view, camX: drag.startCam.x - (sx - drag.startX) / view.zoom, camY: drag.startCam.y - (sy - drag.startY) / view.zoom });
      return;
    }
    const world = screenToWorld(sx, sy, cssW, cssH, view);
    const dx = world.x - drag.startWorld.x;
    const dy = world.y - drag.startWorld.y;
    if (drag.mode === 'move') {
      drag.moved = true;
      p.current.onDragMove(dx, dy);
    } else {
      p.current.onResizeMove(dx, dy);
    }
  };

  const endDrag = (e: React.PointerEvent) => {
    if (canvasRef.current!.hasPointerCapture(e.pointerId)) canvasRef.current!.releasePointerCapture(e.pointerId);
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag?.mode === 'move' && drag.moved) {
      const { sx, sy } = localXY(e);
      const { cssW, cssH } = sizeRef.current;
      const world = screenToWorld(sx, sy, cssW, cssH, liveView.current);
      p.current.onDragEnd(world.x, world.y);
    }
  };

  // Full keyboard operability: arrows nudge, +/- zoom, ⌘D/⌘G/⌘⇧G/Delete edit.
  const onKeyDown = (e: React.KeyboardEvent) => {
    const view = liveView.current;
    if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      commitView({ ...view, zoom: Math.min(8000, view.zoom * 1.2) });
      return;
    }
    if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      commitView({ ...view, zoom: Math.max(0.02, view.zoom / 1.2) });
      return;
    }
    if (p.current.readOnly) return;
    if ((e.metaKey || e.ctrlKey) && (e.key === 'd' || e.key === 'D')) {
      e.preventDefault();
      p.current.onDuplicate();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && (e.key === 'g' || e.key === 'G')) {
      e.preventDefault();
      if (e.shiftKey) p.current.onUngroup();
      else p.current.onGroup();
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      p.current.onDelete();
      return;
    }
    const step = e.shiftKey ? 10 : 1;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const d = moves[e.key];
    if (d) {
      e.preventDefault();
      p.current.onNudge(d[0], d[1]);
    }
  };

  return (
    <canvas
      ref={canvasRef}
      className="sdf-canvas"
      tabIndex={0}
      role="application"
      aria-label="Design canvas, rendered with signed distance fields. Use the Layers and Properties panels to add and edit elements. Scroll or press plus and minus to zoom; arrow keys move the selected layer; hold space and drag to pan; command G groups the selection."
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
    />
  );
}
