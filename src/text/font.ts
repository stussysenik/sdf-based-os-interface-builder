// Tasks 2.1/2.2 — one font interface, two atlas sources.
//
// PREFERRED: the build-time MSDF atlas (`npm run fonts:msdf`, msdfgen under the
// hood) fetched from /msdf/atkinson.{json,png}. Multi-channel fields preserve
// corner information that a single channel mathematically cannot: each channel
// carries the distance to a different subset of edges, and median(r,g,b)
// reconstructs the true field — sharp corners at 30×, 300×, any zoom.
//
// FALLBACK: the runtime single-channel generator (sdfFont.ts) still works with
// zero build assets or for arbitrary user fonts. Its field is replicated into
// RGB, so median(r,g,b) collapses to the single channel and the SAME shader
// renders both — the fallback costs one branch at load time, not a pipeline.

import { buildSdfFont } from './sdfFont';

export interface GpuGlyph {
  /** Atlas UV rect: [u0, v0, u1, v1]. */
  uv: [number, number, number, number];
  /** Quad corners relative to the pen at LINE TOP, in em, y growing down:
   *  [left, top, right, bottom]. */
  plane: [number, number, number, number];
  /** Horizontal advance, em. */
  advance: number;
}

export interface GpuFont {
  /** RGBA atlas texels (MSDF channels, or single-channel replicated). */
  rgba: Uint8Array;
  width: number;
  height: number;
  glyphs: Record<string, GpuGlyph>;
  lineHeightEm: number;
  /** Distance-field range in atlas pixels (drives screen-px-range AA). */
  distanceRangePx: number;
  /** Em size in atlas pixels. */
  atlasFontPx: number;
  /** Kerning pairs, "ab" → em adjustment. */
  kernings: Record<string, number>;
  source: 'msdf' | 'runtime';
}

interface BmChar {
  id: number;
  char: string;
  width: number;
  height: number;
  xoffset: number;
  yoffset: number;
  xadvance: number;
  x: number;
  y: number;
}

/** Load the build-time MSDF atlas; null if the assets aren't there. */
export async function loadMsdfFont(base = ''): Promise<GpuFont | null> {
  try {
    const [metaRes, imgRes] = await Promise.all([
      fetch(`${base}/msdf/atkinson.json`),
      fetch(`${base}/msdf/atkinson.png`),
    ]);
    if (!metaRes.ok || !imgRes.ok) return null;
    const meta = await metaRes.json();
    const blob = await imgRes.blob();
    const bmp = await createImageBitmap(blob, {
      premultiplyAlpha: 'none',
      colorSpaceConversion: 'none',
    });
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bmp, 0, 0);
    const rgba = new Uint8Array(ctx.getImageData(0, 0, bmp.width, bmp.height).data.buffer);

    const fontPx: number = meta.info.size;
    const scaleW: number = meta.common.scaleW;
    const scaleH: number = meta.common.scaleH;

    const glyphs: Record<string, GpuGlyph> = {};
    for (const c of meta.chars as BmChar[]) {
      glyphs[c.char] = {
        uv: [c.x / scaleW, c.y / scaleH, (c.x + c.width) / scaleW, (c.y + c.height) / scaleH],
        plane: [
          c.xoffset / fontPx,
          c.yoffset / fontPx,
          (c.xoffset + c.width) / fontPx,
          (c.yoffset + c.height) / fontPx,
        ],
        advance: c.xadvance / fontPx,
      };
    }

    const kernings: Record<string, number> = {};
    for (const k of meta.kernings ?? []) {
      kernings[String.fromCharCode(k.first) + String.fromCharCode(k.second)] = k.amount / fontPx;
    }

    return {
      rgba,
      width: bmp.width,
      height: bmp.height,
      glyphs,
      lineHeightEm: meta.common.lineHeight / fontPx,
      distanceRangePx: meta.distanceField?.distanceRange ?? 6,
      atlasFontPx: fontPx,
      kernings,
      source: 'msdf',
    };
  } catch {
    return null;
  }
}

/** Wrap the runtime single-channel generator in the GpuFont interface. */
export async function buildFallbackFont(fontFamily: string): Promise<GpuFont> {
  const f = await buildSdfFont(fontFamily);
  // Replicate R into RGB so median-of-3 reproduces the single channel.
  const rgba = new Uint8Array(f.width * f.height * 4);
  for (let i = 0; i < f.data.length; i++) {
    const v = f.data[i];
    rgba[i * 4] = v;
    rgba[i * 4 + 1] = v;
    rgba[i * 4 + 2] = v;
    rgba[i * 4 + 3] = 255;
  }
  const glyphs: Record<string, GpuGlyph> = {};
  for (const ch in f.glyphs) {
    const g = f.glyphs[ch];
    // Source planes are baseline-relative with y UP; convert to line-top, y down.
    glyphs[ch] = {
      uv: [g.uv[0], g.uv[1], g.uv[0] + g.uv[2], g.uv[1] + g.uv[3]],
      plane: [g.plane[0], f.ascentEm - g.plane[1], g.plane[2], f.ascentEm - g.plane[3]],
      advance: g.advance,
    };
  }
  return {
    rgba,
    width: f.width,
    height: f.height,
    glyphs,
    lineHeightEm: f.lineHeightEm,
    distanceRangePx: 12, // 2 × SPREAD_PX in sdfFont.ts
    atlasFontPx: 48, // ATLAS_FONT_PX in sdfFont.ts
    kernings: {},
    source: 'runtime',
  };
}

export interface GlyphQuad {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

/** Lay out a string from its box's top-left, kerning-aware. fontSize = em. */
export function layoutText(
  font: GpuFont,
  text: string,
  x: number,
  y: number,
  fontSize: number,
): GlyphQuad[] {
  const quads: GlyphQuad[] = [];
  let penX = x;
  let lineTop = y;
  let prev = '';
  for (const ch of text) {
    if (ch === '\n') {
      penX = x;
      lineTop += font.lineHeightEm * fontSize;
      prev = '';
      continue;
    }
    const g = font.glyphs[ch] ?? font.glyphs['?'];
    if (!g) continue;
    penX += (font.kernings[prev + ch] ?? 0) * fontSize;
    if (g.uv[2] > g.uv[0]) {
      quads.push({
        x0: penX + g.plane[0] * fontSize,
        y0: lineTop + g.plane[1] * fontSize,
        x1: penX + g.plane[2] * fontSize,
        y1: lineTop + g.plane[3] * fontSize,
        u0: g.uv[0],
        v0: g.uv[1],
        u1: g.uv[2],
        v1: g.uv[3],
      });
    }
    penX += g.advance * fontSize;
    prev = ch;
  }
  return quads;
}

/** Width of a single line in world units (em-scaled, kerning-aware). */
export function measureText(font: GpuFont, text: string, fontSize: number): number {
  let w = 0;
  let prev = '';
  for (const ch of text) {
    const g = font.glyphs[ch] ?? font.glyphs['?'];
    if (!g) continue;
    w += ((font.kernings[prev + ch] ?? 0) + g.advance) * fontSize;
    prev = ch;
  }
  return w;
}
