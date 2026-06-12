// ===========================================================================
// Runtime SDF text. We rasterize each glyph at high resolution, convert it to a
// signed distance field with an exact Euclidean Distance Transform, and pack
// the results into one atlas texture. At draw time each glyph is a quad that
// samples the field and antialiases analytically — so text stays razor-sharp at
// ANY zoom, exactly like the vector shapes. This is what makes "everything is
// SDF" literally true, text included.
// ===========================================================================

export interface Glyph {
  /** Atlas sub-rect, normalized: [x, y, w, h]. */
  uv: [number, number, number, number];
  /** Quad bounds relative to the baseline pen, in em (y up): [left, top, right, bottom]. */
  plane: [number, number, number, number];
  /** Horizontal advance, in em. */
  advance: number;
}

export interface SdfFont {
  data: Uint8Array; // single-channel (R8) distance field
  width: number;
  height: number;
  glyphs: Record<string, Glyph>;
  ascentEm: number; // baseline offset from the text box top
  lineHeightEm: number;
}

const ATLAS_FONT_PX = 48; // glyph render size before distance transform
const SPREAD_PX = 6; // distance range encoded around the edge
const ATLAS_WIDTH = 1024;
const INF = 1e20;

// --- Felzenszwalb & Huttenlocher exact distance transform (squared) ---------
function edt1d(f: Float32Array, d: Float32Array, v: Int32Array, z: Float32Array, n: number) {
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  let k = 0;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dd = q - v[k];
    d[q] = dd * dd + f[v[k]];
  }
}

function edt2d(grid: Float32Array, w: number, h: number) {
  const m = Math.max(w, h);
  const f = new Float32Array(m);
  const d = new Float32Array(m);
  const v = new Int32Array(m);
  const z = new Float32Array(m + 1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = grid[y * w + x];
    edt1d(f, d, v, z, h);
    for (let y = 0; y < h; y++) grid[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = grid[y * w + x];
    edt1d(f, d, v, z, w);
    for (let x = 0; x < w; x++) grid[y * w + x] = d[x];
  }
}

/** Build a signed distance field (0..255, 0.5 = edge) for one rasterized cell. */
function cellToSdf(alpha: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const n = w * h;
  const inside = new Float32Array(n); // seeds = inside pixels
  const outside = new Float32Array(n); // seeds = outside pixels
  for (let i = 0; i < n; i++) {
    const isInk = alpha[i * 4 + 3] > 127;
    inside[i] = isInk ? 0 : INF;
    outside[i] = isInk ? INF : 0;
  }
  edt2d(inside, w, h); // squared distance to nearest ink  (0 on ink)
  edt2d(outside, w, h); // squared distance to nearest gap  (0 off ink)
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    // signed: positive inside the glyph, negative outside.
    const signed = Math.sqrt(outside[i]) - Math.sqrt(inside[i]);
    const v = 0.5 + signed / (2 * SPREAD_PX);
    out[i] = Math.max(0, Math.min(255, Math.round(v * 255)));
  }
  return out;
}

/** Generate the SDF atlas for printable ASCII. Awaits the web font first. */
export async function buildSdfFont(fontFamily: string): Promise<SdfFont> {
  const fontSpec = `${ATLAS_FONT_PX}px ${fontFamily}`;
  try {
    await document.fonts.load(fontSpec, 'AaBbGg0123456789');
    await document.fonts.ready;
  } catch {
    /* fall back to whatever the browser substitutes */
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.font = fontSpec;
  ctx.textBaseline = 'alphabetic';

  // Font-wide vertical metrics (for baseline placement).
  const fm = ctx.measureText('Hg');
  const fbAsc = fm.fontBoundingBoxAscent || ATLAS_FONT_PX * 0.8;
  const fbDesc = fm.fontBoundingBoxDescent || ATLAS_FONT_PX * 0.2;

  type Pending = {
    ch: string;
    cellW: number;
    cellH: number;
    abl: number;
    aba: number;
    abd: number;
    advance: number;
  };
  const pending: Pending[] = [];

  for (let code = 32; code <= 126; code++) {
    const ch = String.fromCharCode(code);
    const m = ctx.measureText(ch);
    const abl = m.actualBoundingBoxLeft || 0;
    const abr = m.actualBoundingBoxRight || 0;
    const aba = m.actualBoundingBoxAscent || 0;
    const abd = m.actualBoundingBoxDescent || 0;
    const tightW = Math.ceil(abl + abr);
    const tightH = Math.ceil(aba + abd);
    pending.push({
      ch,
      cellW: tightW > 0 ? tightW + 2 * SPREAD_PX : 0,
      cellH: tightH > 0 ? tightH + 2 * SPREAD_PX : 0,
      abl,
      aba,
      abd,
      advance: m.width,
    });
  }

  // Shelf-pack to find atlas height.
  let penX = 0;
  let penY = 0;
  let rowH = 0;
  const PAD = 1;
  const placed: Record<string, { x: number; y: number; w: number; h: number }> = {};
  for (const p of pending) {
    if (p.cellW === 0) continue;
    if (penX + p.cellW + PAD > ATLAS_WIDTH) {
      penX = 0;
      penY += rowH + PAD;
      rowH = 0;
    }
    placed[p.ch] = { x: penX, y: penY, w: p.cellW, h: p.cellH };
    penX += p.cellW + PAD;
    rowH = Math.max(rowH, p.cellH);
  }
  const atlasHeight = penY + rowH + PAD;
  const data = new Uint8Array(ATLAS_WIDTH * atlasHeight);
  const glyphs: Record<string, Glyph> = {};

  for (const p of pending) {
    const advanceEm = p.advance / ATLAS_FONT_PX;
    const slot = placed[p.ch];
    if (!slot) {
      // zero-ink glyph (space): advance only, no quad.
      glyphs[p.ch] = { uv: [0, 0, 0, 0], plane: [0, 0, 0, 0], advance: advanceEm };
      continue;
    }
    // Rasterize the glyph into its own cell.
    canvas.width = slot.w;
    canvas.height = slot.h;
    ctx.font = fontSpec;
    ctx.textBaseline = 'alphabetic';
    ctx.clearRect(0, 0, slot.w, slot.h);
    ctx.fillStyle = '#fff';
    ctx.fillText(p.ch, SPREAD_PX + p.abl, SPREAD_PX + p.aba);
    const img = ctx.getImageData(0, 0, slot.w, slot.h).data;
    const sdf = cellToSdf(img, slot.w, slot.h);

    // Blit cell SDF into the atlas.
    for (let y = 0; y < slot.h; y++) {
      const dst = (slot.y + y) * ATLAS_WIDTH + slot.x;
      data.set(sdf.subarray(y * slot.w, y * slot.w + slot.w), dst);
    }

    glyphs[p.ch] = {
      uv: [slot.x / ATLAS_WIDTH, slot.y / atlasHeight, slot.w / ATLAS_WIDTH, slot.h / atlasHeight],
      plane: [
        -(SPREAD_PX + p.abl) / ATLAS_FONT_PX, // left
        (SPREAD_PX + p.aba) / ATLAS_FONT_PX, // top (above baseline, +)
        (slot.w - SPREAD_PX - p.abl) / ATLAS_FONT_PX, // right
        -(slot.h - SPREAD_PX - p.aba) / ATLAS_FONT_PX, // bottom (below baseline, -)
      ],
      advance: advanceEm,
    };
  }

  return {
    data,
    width: ATLAS_WIDTH,
    height: atlasHeight,
    glyphs,
    ascentEm: fbAsc / ATLAS_FONT_PX,
    lineHeightEm: (fbAsc + fbDesc) / ATLAS_FONT_PX,
  };
}

/**
 * Lay a string out into glyph quads. Returns world-space quads (two triangles
 * each) ready to upload. (x, y) is the top-left of the text box; fontSize is in
 * world units (== em height).
 */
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

export function layoutText(
  font: SdfFont,
  text: string,
  x: number,
  y: number,
  fontSize: number,
): GlyphQuad[] {
  const quads: GlyphQuad[] = [];
  const baseline = y + font.ascentEm * fontSize;
  let penX = x;
  let lineY = baseline;
  for (const ch of text) {
    if (ch === '\n') {
      penX = x;
      lineY += font.lineHeightEm * fontSize;
      continue;
    }
    const g = font.glyphs[ch] ?? font.glyphs['?'];
    if (!g) continue;
    if (g.uv[2] > 0) {
      quads.push({
        x0: penX + g.plane[0] * fontSize,
        y0: lineY - g.plane[1] * fontSize, // plane top is +above baseline; world y grows down
        x1: penX + g.plane[2] * fontSize,
        y1: lineY - g.plane[3] * fontSize,
        u0: g.uv[0],
        v0: g.uv[1],
        u1: g.uv[0] + g.uv[2],
        v1: g.uv[1] + g.uv[3],
      });
    }
    penX += g.advance * fontSize;
  }
  return quads;
}

/** Measure the rendered width of a single line, in world units. */
export function measureText(font: SdfFont, text: string, fontSize: number): number {
  let w = 0;
  for (const ch of text) {
    const g = font.glyphs[ch] ?? font.glyphs['?'];
    if (g) w += g.advance * fontSize;
  }
  return w;
}
