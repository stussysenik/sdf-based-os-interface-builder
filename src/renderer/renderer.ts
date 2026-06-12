import { SCENE_WGSL, BLIT_WGSL } from './shaders';
import type { Primitive, View } from '../types';
import { loadMsdfFont, buildFallbackFont, type GpuFont } from '../text/font';
import { FLOATS_PER_PRIM, packScene } from './pack';
import type { SpatialGrid } from '../scene/spatialIndex';
import { imageAtlas, ATLAS_SIZE } from './imageAtlas';

// Layout constants that MUST stay in lockstep with the WGSL structs.
const UNIFORM_FLOATS = 12; // 48 bytes, matches struct U

const FONT_FAMILY = "'Atkinson Hyperlegible', system-ui, sans-serif";

export interface RenderOpts {
  bg: [number, number, number];
  raster: boolean;
  block: number;
}

/** Per-frame engine telemetry for the 3.4 benchmark HUD. */
export interface RenderStats {
  packMs: number;
  visiblePrims: number;
  tileEntries: number;
  textGlyphs: number;
  fontSource: 'msdf' | 'runtime';
}

/**
 * WebGPUSdfRenderer owns the device and is pure at the call site: give it
 * (scene, spatial index, view, size) and it culls, tiles, and paints. Text is
 * not special: packScene expands it into glyph prims inside the same tiled
 * pass, so z-order/clip/blend compose with shapes. All GPU buffers grow on
 * demand — there is no document size cap (task 3.3); the viewport, not the
 * document, bounds the work.
 */
export class WebGPUSdfRenderer {
  private device!: GPUDevice;
  private context!: GPUCanvasContext;
  private format!: GPUTextureFormat;

  private scenePipeline!: GPURenderPipeline;
  private blitPipeline!: GPURenderPipeline;

  private uniformBuffer!: GPUBuffer;
  private primBuffer!: GPUBuffer;
  private tileHeadBuffer!: GPUBuffer;
  private tileListBuffer!: GPUBuffer;
  private segBuffer!: GPUBuffer;
  private sceneBindGroup: GPUBindGroup | null = null;

  private imageTexture!: GPUTexture;
  private imageSampler!: GPUSampler;
  private atlasVersionUploaded = -1;

  private font!: GpuFont;
  private fontTexture!: GPUTexture;

  private nearestSampler!: GPUSampler;
  private offscreen: GPUTexture | null = null;
  private offscreenW = 0;
  private offscreenH = 0;
  private blitBindGroup: GPUBindGroup | null = null;

  private uniformData = new Float32Array(UNIFORM_FLOATS);
  private uniformU32 = new Uint32Array(this.uniformData.buffer);

  /** Telemetry from the most recent frame. */
  stats: RenderStats = { packMs: 0, visiblePrims: 0, tileEntries: 0, textGlyphs: 0, fontSource: 'runtime' };

  private constructor() {}

  static async create(canvas: HTMLCanvasElement): Promise<WebGPUSdfRenderer> {
    if (!('gpu' in navigator)) throw new Error('WebGPU is not available in this browser.');
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error('No suitable GPU adapter found.');
    const device = await adapter.requestDevice();
    const context = canvas.getContext('webgpu');
    if (!context) throw new Error('Could not acquire a WebGPU canvas context.');
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: 'opaque' });

    const r = new WebGPUSdfRenderer();
    r.device = device;
    r.context = context;
    r.format = format;
    await r.init();
    return r;
  }

  private async init() {
    const { device, format } = this;

    const sceneModule = device.createShaderModule({ code: SCENE_WGSL });
    this.scenePipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: sceneModule, entryPoint: 'vsMain' },
      fragment: { module: sceneModule, entryPoint: 'fsMain', targets: [{ format }] },
      primitive: { topology: 'triangle-list' },
    });

    const blitModule = device.createShaderModule({ code: BLIT_WGSL });
    this.blitPipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: blitModule, entryPoint: 'vsBlit' },
      fragment: { module: blitModule, entryPoint: 'fsBlit', targets: [{ format }] },
      primitive: { topology: 'triangle-list' },
    });

    this.uniformBuffer = device.createBuffer({
      size: this.uniformData.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    // Storage buffers start small and double whenever a frame outgrows them.
    this.primBuffer = this.makeStorage(256 * FLOATS_PER_PRIM * 4);
    this.tileHeadBuffer = this.makeStorage(4096 * 2 * 4);
    this.tileListBuffer = this.makeStorage(16384 * 4);
    this.segBuffer = this.makeStorage(4096 * 4);

    this.nearestSampler = device.createSampler({ magFilter: 'nearest', minFilter: 'nearest' });
    this.imageSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });

    this.imageTexture = device.createTexture({
      size: { width: ATLAS_SIZE, height: ATLAS_SIZE },
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });

    // --- text setup: build-time MSDF preferred, runtime fallback otherwise ---
    this.font = (await loadMsdfFont()) ?? (await buildFallbackFont(FONT_FAMILY));
    this.stats.fontSource = this.font.source;
    this.fontTexture = device.createTexture({
      size: { width: this.font.width, height: this.font.height },
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    device.queue.writeTexture(
      { texture: this.fontTexture },
      this.font.rgba as unknown as GPUAllowSharedBufferSource,
      { bytesPerRow: this.font.width * 4, rowsPerImage: this.font.height },
      { width: this.font.width, height: this.font.height },
    );
  }

  private makeStorage(byteLength: number): GPUBuffer {
    return this.device.createBuffer({
      size: Math.max(16, byteLength),
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
  }

  /** Grow-or-keep: returns the buffer that now fits `neededBytes`. */
  private ensureStorage(buf: GPUBuffer, neededBytes: number): GPUBuffer {
    if (buf.size >= Math.max(16, neededBytes)) return buf;
    let size = buf.size;
    while (size < neededBytes) size *= 2;
    buf.destroy();
    this.sceneBindGroup = null; // must rebind after reallocation
    return this.makeStorage(size);
  }

  private uploadAtlasIfDirty() {
    if (imageAtlas.version === this.atlasVersionUploaded) return;
    this.device.queue.writeTexture(
      { texture: this.imageTexture },
      imageAtlas.data as unknown as GPUAllowSharedBufferSource,
      { bytesPerRow: ATLAS_SIZE * 4, rowsPerImage: ATLAS_SIZE },
      { width: ATLAS_SIZE, height: ATLAS_SIZE },
    );
    this.atlasVersionUploaded = imageAtlas.version;
  }

  private writeUniforms(
    resX: number,
    resY: number,
    viewWorldX: number,
    viewWorldY: number,
    view: View,
    tilesX: number,
    tilesY: number,
    bg: [number, number, number],
  ) {
    const u = this.uniformData;
    u[0] = resX;
    u[1] = resY;
    u[2] = viewWorldX;
    u[3] = viewWorldY;
    u[4] = view.camX;
    u[5] = view.camY;
    this.uniformU32[6] = tilesX;
    this.uniformU32[7] = tilesY;
    u[8] = bg[0];
    u[9] = bg[1];
    u[10] = bg[2];
    u[11] = 1;
    this.device.queue.writeBuffer(this.uniformBuffer, 0, this.uniformData);
  }

  private ensureOffscreen(w: number, h: number) {
    if (this.offscreen && this.offscreenW === w && this.offscreenH === h) return;
    this.offscreen?.destroy();
    this.offscreen = this.device.createTexture({
      size: { width: w, height: h },
      format: this.format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.offscreenW = w;
    this.offscreenH = h;
    this.blitBindGroup = this.device.createBindGroup({
      layout: this.blitPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.nearestSampler },
        { binding: 1, resource: this.offscreen.createView() },
      ],
    });
  }

  private drawContents(pass: GPURenderPassEncoder) {
    pass.setPipeline(this.scenePipeline);
    pass.setBindGroup(0, this.sceneBindGroup!);
    pass.draw(3);
  }

  render(
    scene: Primitive[],
    grid: SpatialGrid,
    view: View,
    drawW: number,
    drawH: number,
    cssW: number,
    cssH: number,
    opts: RenderOpts,
  ) {
    const resX = opts.raster ? Math.max(1, Math.floor(drawW / opts.block)) : drawW;
    const resY = opts.raster ? Math.max(1, Math.floor(drawH / opts.block)) : drawH;

    const t0 = performance.now();
    const packed = packScene(scene, grid, view, resX, resY, cssW, cssH, this.font);
    this.stats.packMs = performance.now() - t0;
    this.stats.visiblePrims = packed.primCount;
    this.stats.tileEntries = packed.tileList.length;
    this.stats.textGlyphs = packed.textGlyphs;

    // Upload (growing buffers first so the bind group sees final buffers).
    this.primBuffer = this.ensureStorage(this.primBuffer, packed.primData.byteLength);
    this.tileHeadBuffer = this.ensureStorage(this.tileHeadBuffer, packed.tileHeads.byteLength);
    this.tileListBuffer = this.ensureStorage(this.tileListBuffer, packed.tileList.byteLength);
    this.segBuffer = this.ensureStorage(this.segBuffer, packed.segData.byteLength);

    const q = this.device.queue;
    const w = (buf: GPUBuffer, data: Float32Array | Uint32Array) => {
      if (data.length) q.writeBuffer(buf, 0, data as unknown as GPUAllowSharedBufferSource);
    };
    w(this.primBuffer, packed.primData);
    w(this.tileHeadBuffer, packed.tileHeads);
    w(this.tileListBuffer, packed.tileList);
    w(this.segBuffer, packed.segData);

    this.uploadAtlasIfDirty();

    if (!this.sceneBindGroup) {
      this.sceneBindGroup = this.device.createBindGroup({
        layout: this.scenePipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.uniformBuffer } },
          { binding: 1, resource: { buffer: this.primBuffer } },
          { binding: 2, resource: { buffer: this.tileHeadBuffer } },
          { binding: 3, resource: { buffer: this.tileListBuffer } },
          { binding: 4, resource: { buffer: this.segBuffer } },
          { binding: 5, resource: this.imageSampler },
          { binding: 6, resource: this.imageTexture.createView() },
          { binding: 7, resource: this.fontTexture.createView() },
        ],
      });
    }

    const viewWorldX = cssW / view.zoom;
    const viewWorldY = cssH / view.zoom;
    const encoder = this.device.createCommandEncoder();
    const clear = { r: opts.bg[0], g: opts.bg[1], b: opts.bg[2], a: 1 };

    this.writeUniforms(resX, resY, viewWorldX, viewWorldY, view, packed.tilesX, packed.tilesY, opts.bg);

    if (opts.raster) {
      this.ensureOffscreen(resX, resY);
      const p1 = encoder.beginRenderPass({
        colorAttachments: [
          { view: this.offscreen!.createView(), clearValue: clear, loadOp: 'clear', storeOp: 'store' },
        ],
      });
      this.drawContents(p1);
      p1.end();

      const p2 = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: this.context.getCurrentTexture().createView(),
            clearValue: { r: 0, g: 0, b: 0, a: 1 },
            loadOp: 'clear',
            storeOp: 'store',
          },
        ],
      });
      p2.setPipeline(this.blitPipeline);
      p2.setBindGroup(0, this.blitBindGroup!);
      p2.draw(3);
      p2.end();
    } else {
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: this.context.getCurrentTexture().createView(),
            clearValue: clear,
            loadOp: 'clear',
            storeOp: 'store',
          },
        ],
      });
      this.drawContents(pass);
      pass.end();
    }

    this.device.queue.submit([encoder.finish()]);
  }

  destroy() {
    this.offscreen?.destroy();
    this.fontTexture?.destroy();
    this.imageTexture?.destroy();
    this.uniformBuffer?.destroy();
    this.primBuffer?.destroy();
    this.tileHeadBuffer?.destroy();
    this.tileListBuffer?.destroy();
    this.segBuffer?.destroy();
  }
}
