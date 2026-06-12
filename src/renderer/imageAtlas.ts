// A single shared CPU-side RGBA atlas for everything textured: imported
// raster images (task 6.4) and raster-fallback path masks (task 2.4). The
// renderer uploads it to one GPU texture when `version` changes; prims carry
// UV rects into it. Shelf packing keeps it simple — design assets are few and
// small compared to the 2048² budget.

export const ATLAS_SIZE = 2048;

export interface AtlasEntry {
  uv: [number, number, number, number]; // u0 v0 u1 v1
  w: number;
  h: number;
}

class ImageAtlas {
  readonly data = new Uint8Array(ATLAS_SIZE * ATLAS_SIZE * 4);
  /** Bumped on every write; the renderer re-uploads when it changes. */
  version = 0;
  private entries = new Map<string, AtlasEntry>();
  private penX = 0;
  private penY = 0;
  private rowH = 0;

  has(id: string): boolean {
    return this.entries.has(id);
  }

  get(id: string): AtlasEntry | undefined {
    return this.entries.get(id);
  }

  /** Copy RGBA pixels into the atlas under `id`. Returns null when full. */
  add(id: string, rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): AtlasEntry | null {
    const existing = this.entries.get(id);
    if (existing) return existing;
    const PAD = 2;
    if (this.penX + w + PAD > ATLAS_SIZE) {
      this.penX = 0;
      this.penY += this.rowH + PAD;
      this.rowH = 0;
    }
    if (this.penY + h + PAD > ATLAS_SIZE || w > ATLAS_SIZE) return null;
    const x = this.penX;
    const y = this.penY;
    for (let row = 0; row < h; row++) {
      const src = row * w * 4;
      const dst = ((y + row) * ATLAS_SIZE + x) * 4;
      this.data.set(rgba.subarray(src, src + w * 4), dst);
    }
    this.penX += w + PAD;
    this.rowH = Math.max(this.rowH, h);
    const entry: AtlasEntry = {
      uv: [x / ATLAS_SIZE, y / ATLAS_SIZE, (x + w) / ATLAS_SIZE, (y + h) / ATLAS_SIZE],
      w,
      h,
    };
    this.entries.set(id, entry);
    this.version++;
    return entry;
  }

  /** Drop everything (e.g. when loading a fresh document). */
  clear() {
    this.entries.clear();
    this.data.fill(0);
    this.penX = 0;
    this.penY = 0;
    this.rowH = 0;
    this.version++;
  }
}

/** One atlas per app — flatten resolves UVs from it, the renderer uploads it. */
export const imageAtlas = new ImageAtlas();
