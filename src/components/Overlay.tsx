import { useEffect, useRef } from 'react';
import type { View } from '../types';
import type { Guide, SpacingBadge, Box } from '../scene/snap';

export type GridMode = 'none' | 'pixel' | 'column';

interface Props {
  view: View;
  gridMode: GridMode;
  selection: Box[];
  guides: Guide[];
  spacing: SpacingBadge[];
  /** Dev-mode measurement overlays (task 11.2); empty outside Dev Mode. */
  measures: Array<{ from: [number, number]; to: [number, number]; label: string }>;
  accent: string;
}

const RULER = 22; // px

/**
 * Task 5.1 — rulers, grids, selection chrome, and smart guides live on a
 * Canvas2D layer ABOVE the WebGPU canvas, with pointer-events disabled. These
 * are editor furniture: they navigate and align, but they are not part of the
 * document, never exported, and never touch the deterministic render path.
 */
export function Overlay({ view, gridMode, selection, guides, spacing, measures, accent }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const parent = canvas.parentElement!;
    const rect = parent.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = rect.width;
    const cssH = rect.height;
    canvas.width = Math.max(1, Math.floor(cssW * dpr));
    canvas.height = Math.max(1, Math.floor(cssH * dpr));
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const toSx = (wx: number) => (wx - view.camX) * view.zoom + cssW / 2;
    const toSy = (wy: number) => (wy - view.camY) * view.zoom + cssH / 2;

    const style = getComputedStyle(document.documentElement);
    const muted = style.getPropertyValue('--text-muted').trim() || '#888';
    const border = style.getPropertyValue('--border').trim() || '#ccc';
    const surface = style.getPropertyValue('--surface-1').trim() || '#fff';

    // ---- grid ------------------------------------------------------------
    if (gridMode === 'pixel') {
      // Pick a world step that lands between 24 and 120 screen px: 1·10^k,
      // 2·10^k, 5·10^k — the classic ruler progression.
      let step = Math.pow(10, Math.ceil(Math.log10(24 / view.zoom)));
      for (const m of [1, 2, 5]) {
        if (step * m * view.zoom >= 24) {
          step *= m;
          break;
        }
      }
      ctx.strokeStyle = border;
      ctx.globalAlpha = 0.4;
      ctx.lineWidth = 1;
      const x0 = Math.floor((view.camX - cssW / 2 / view.zoom) / step) * step;
      const y0 = Math.floor((view.camY - cssH / 2 / view.zoom) / step) * step;
      ctx.beginPath();
      for (let wx = x0; toSx(wx) < cssW; wx += step) {
        const sx = Math.round(toSx(wx)) + 0.5;
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, cssH);
      }
      for (let wy = y0; toSy(wy) < cssH; wy += step) {
        const sy = Math.round(toSy(wy)) + 0.5;
        ctx.moveTo(0, sy);
        ctx.lineTo(cssW, sy);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    } else if (gridMode === 'column') {
      // 12-column layout grid over a 1200-unit page centered at x = 0.
      const COLS = 12;
      const PAGE = 1200;
      const GUTTER = 24;
      const colW = (PAGE - GUTTER * (COLS - 1)) / COLS;
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.07;
      for (let i = 0; i < COLS; i++) {
        const wx = -PAGE / 2 + i * (colW + GUTTER);
        ctx.fillRect(toSx(wx), 0, colW * view.zoom, cssH);
      }
      ctx.globalAlpha = 1;
    }

    // ---- selection outlines + handles -------------------------------------
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.5;
    for (const b of selection) {
      const x = toSx(b.minX);
      const y = toSy(b.minY);
      const w = (b.maxX - b.minX) * view.zoom;
      const h = (b.maxY - b.minY) * view.zoom;
      ctx.strokeRect(x, y, w, h);
    }
    if (selection.length === 1) {
      // SE resize handle for the single selection.
      const b = selection[0];
      ctx.fillStyle = surface;
      const hx = toSx(b.maxX);
      const hy = toSy(b.maxY);
      ctx.fillRect(hx - 4, hy - 4, 8, 8);
      ctx.strokeRect(hx - 4, hy - 4, 8, 8);
    }

    // ---- smart guides ------------------------------------------------------
    ctx.strokeStyle = '#e8590c';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    for (const g of guides) {
      ctx.beginPath();
      if (g.axis === 'x') {
        const sx = Math.round(toSx(g.at)) + 0.5;
        ctx.moveTo(sx, toSy(g.from));
        ctx.lineTo(sx, toSy(g.to));
      } else {
        const sy = Math.round(toSy(g.at)) + 0.5;
        ctx.moveTo(toSx(g.from), sy);
        ctx.lineTo(toSx(g.to), sy);
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.font = '11px system-ui, sans-serif';
    for (const s of spacing) {
      const label = `${Math.round(s.value)}`;
      const sx = toSx(s.x);
      const sy = toSy(s.y);
      const w = ctx.measureText(label).width + 8;
      ctx.fillStyle = '#e8590c';
      ctx.fillRect(sx - w / 2, sy - 9, w, 16);
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, sx, sy);
    }

    // ---- dev-mode measurements --------------------------------------------
    ctx.strokeStyle = '#c2255c';
    ctx.fillStyle = '#c2255c';
    for (const m of measures) {
      const x1 = toSx(m.from[0]);
      const y1 = toSy(m.from[1]);
      const x2 = toSx(m.to[0]);
      const y2 = toSy(m.to[1]);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      const label = m.label;
      const lw = ctx.measureText(label).width + 8;
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      ctx.fillRect(mx - lw / 2, my - 9, lw, 16);
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, mx, my);
      ctx.fillStyle = '#c2255c';
    }

    // ---- rulers (drawn last, on top) ---------------------------------------
    ctx.fillStyle = surface;
    ctx.globalAlpha = 0.92;
    ctx.fillRect(0, 0, cssW, RULER);
    ctx.fillRect(0, 0, RULER, cssH);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = border;
    ctx.beginPath();
    ctx.moveTo(0, RULER + 0.5);
    ctx.lineTo(cssW, RULER + 0.5);
    ctx.moveTo(RULER + 0.5, 0);
    ctx.lineTo(RULER + 0.5, cssH);
    ctx.stroke();

    let tick = Math.pow(10, Math.ceil(Math.log10(64 / view.zoom)));
    for (const m of [1, 2, 5]) {
      if (tick * m * view.zoom >= 64) {
        tick *= m;
        break;
      }
    }
    ctx.fillStyle = muted;
    ctx.strokeStyle = muted;
    ctx.font = '10px system-ui, sans-serif';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    const wx0 = Math.floor((view.camX - cssW / 2 / view.zoom) / tick) * tick;
    for (let wx = wx0; toSx(wx) < cssW; wx += tick) {
      const sx = Math.round(toSx(wx)) + 0.5;
      if (sx < RULER) continue;
      ctx.beginPath();
      ctx.moveTo(sx, RULER - 6);
      ctx.lineTo(sx, RULER);
      ctx.stroke();
      ctx.fillText(String(Math.round(wx)), sx + 3, 3);
    }
    const wy0 = Math.floor((view.camY - cssH / 2 / view.zoom) / tick) * tick;
    for (let wy = wy0; toSy(wy) < cssH; wy += tick) {
      const sy = Math.round(toSy(wy)) + 0.5;
      if (sy < RULER) continue;
      ctx.beginPath();
      ctx.moveTo(RULER - 6, sy);
      ctx.lineTo(RULER, sy);
      ctx.stroke();
      ctx.save();
      ctx.translate(3, sy + 3);
      ctx.rotate(-Math.PI / 2);
      ctx.textAlign = 'right';
      ctx.fillText(String(Math.round(wy)), 0, 0);
      ctx.restore();
    }
  });

  return <canvas ref={ref} className="overlay-canvas" aria-hidden="true" />;
}
