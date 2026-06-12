// The scene graph is the single source of truth. Note what it ISN'T: there are
// no pixels here. A node is a handful of numbers — a center, a size, a corner
// radius, some colors. The GPU turns these parameters into crisp pixels at
// whatever resolution it's asked for, every frame. That parameter-not-pixel
// representation is the entire thesis: it's tiny to store, tiny to transmit,
// and resolution-independent to render.
//
// As of the platform refactor the scene is no longer a flat array — it is a
// TREE. A frame contains sections, a section contains groups and shapes, and so
// on. Two types express this cleanly:
//
//   • SceneNode — the authoring model. What you select, nest, and edit. It
//     carries tree links (parent + a fractional `order` key) on top of the old
//     shape parameters.
//   • Primitive — the *flattened* render item. Pure geometry in absolute world
//     coordinates, exactly what the WebGPU renderer packs into its buffers. The
//     renderer never sees the tree; `flatten()` (see scene/tree.ts) walks the
//     tree once per frame and emits these in z-order with inherited transforms.
//
// Keeping render-item and authoring-node separate means the GPU path stays a
// dumb, fast, deterministic function of a flat list, while all the structure,
// nesting, and layout logic lives in one well-tested place on the CPU.

export type RGBA = [number, number, number, number];

/** Leaf kinds draw something; container kinds only group + transform children. */
export type LeafKind = 'rect' | 'circle' | 'text' | 'path' | 'image';
export type ContainerKind = 'frame' | 'section' | 'group';
export type NodeType = LeafKind | ContainerKind;

/**
 * One anchor of a bézier path. Handles are stored as absolute local
 * coordinates (not deltas): `hi` is the incoming handle, `ho` the outgoing.
 * A corner anchor simply has both handles equal to the anchor point.
 */
export interface PathAnchor {
  x: number;
  y: number;
  hix: number;
  hiy: number;
  hox: number;
  hoy: number;
}

/**
 * Vector-path payload (type === 'path'). Anchors are LOCAL to the node's
 * (x, y); the path renders as cubic béziers between consecutive anchors
 * (closed adds the wrap-around segment). `raster: true` opts the fill into the
 * CPU raster fallback (task 2.4) for pathological self-intersecting shapes —
 * the analytic winding stays the default because it keeps the crisp SDF AA.
 */
export interface PathData {
  anchors: PathAnchor[];
  closed: boolean;
  fillRule: 'nonzero' | 'evenodd';
  raster?: boolean;
}

/** Reference into the runtime image atlas (type === 'image'). */
export interface ImageRef {
  assetId: string;
  naturalW: number;
  naturalH: number;
}

export type BlendMode = 'normal' | 'multiply';

export const CONTAINER_KINDS: ReadonlySet<NodeType> = new Set<NodeType>([
  'frame',
  'section',
  'group',
]);

export function isContainer(type: NodeType): boolean {
  return CONTAINER_KINDS.has(type);
}

/** Auto-layout intent for a container (resolved in a layout pass — Group 5). */
export interface LayoutSpec {
  mode: 'free' | 'stack' | 'grid';
  direction?: 'row' | 'column';
  gap?: number;
  padding?: number;
  align?: 'start' | 'center' | 'end' | 'stretch';
  justify?: 'start' | 'center' | 'end' | 'space-between';
  /** Grid mode only: track count (defaults to a near-square heuristic). */
  columns?: number;
}

/**
 * A node in the scene tree. Geometry is LOCAL to the parent container's origin:
 * a child at (10, 0) inside a group positioned at (100, 50) renders at world
 * (110, 50). The root's origin is world (0, 0), so a flat document (everything
 * directly under the root) keeps the exact coordinates it always had.
 *
 * Anchor conventions match the renderer: rect/circle/frame/section are
 * CENTER-anchored (x,y is the middle); text is TOP-LEFT anchored. `w` is the
 * full width (diameter for a circle); `h` the full height.
 */
export interface SceneNode {
  id: string;
  type: NodeType;
  name: string;
  /** null only for the root. */
  parent: string | null;
  /** Fractional-index key; siblings render back-to-front sorted by this. */
  order: string;
  visible: boolean;

  /** Local position relative to the parent container's origin, world units. */
  x: number;
  y: number;
  /** Full width/height in world units. Circle uses w as the diameter. */
  w: number;
  h: number;
  /** Corner radius (rect/frame/section), world units. */
  radius: number;

  /** Fill + stroke as [r,g,b,a], each 0..1. For text, fill is the ink color. */
  fill: RGBA;
  stroke: RGBA;
  /** Stroke width in world units; 0 disables the stroke band. */
  strokeWidth: number;

  /** Text content (type === 'text'). SDF-rendered. */
  text?: string;
  /** Font size in world units (type === 'text'). */
  fontSize?: number;

  /** Vector path payload (type === 'path'). */
  path?: PathData;
  /** Image-atlas reference (type === 'image'). */
  image?: ImageRef;
  /** Compositing mode; 'multiply' is what makes a highlighter look like ink. */
  blend?: BlendMode;
  /** Frames/sections only: clip children to the node's rounded rect. */
  clipsContent?: boolean;

  /** Auto-layout for containers; undefined means free positioning. */
  layout?: LayoutSpec;
  /** Resize constraints relative to the parent (used when the parent resizes). */
  constraints?: { h: 'left' | 'right' | 'center' | 'scale'; v: 'top' | 'bottom' | 'center' | 'scale' };
}

/**
 * The whole document: a flat id→node map plus the root id. Children are NOT
 * stored as arrays — they're derived by grouping on `parent` and sorting by
 * `order`. This single-source-of-truth shape (a map keyed by id, ordering via
 * fractional keys) is exactly what maps onto a Yjs `Y.Map` in Group 9, so the
 * CRDT migration is a transport swap, not a remodel.
 */
export interface SceneTree {
  nodes: Record<string, SceneNode>;
  rootId: string;
}

/**
 * A flattened render item in ABSOLUTE world coordinates — the only thing the
 * WebGPU renderer ever sees. Produced by flatten(). Carries the originating
 * node `id` so a GPU hit maps straight back to a selectable node.
 */
export interface Primitive {
  id: string;
  kind: LeafKind;
  name: string;
  /** Center (rect/circle) or top-left (text), in absolute world units. */
  x: number;
  y: number;
  w: number;
  h: number;
  radius: number;
  fill: RGBA;
  stroke: RGBA;
  strokeWidth: number;
  visible: boolean;
  text?: string;
  fontSize?: number;

  /** Path segments as world-space QUADRATIC béziers, 6 floats per segment
   *  (p0 p1 p2). Cubics are split deterministically at flatten time so the
   *  shader only ever solves the quadratic distance/winding problem. */
  segs?: Float32Array;
  fillRule?: 'nonzero' | 'evenodd';
  /** Atlas UV rect for image / raster-mask prims: [u0, v0, u1, v1]. */
  uv?: [number, number, number, number];
  /** Raster-fallback mask: sample alpha from the atlas, tint with `fill`. */
  maskTint?: boolean;
  blend?: BlendMode;
  /** Accumulated clip rect from ancestor frames, world coords (center + half
   *  extents + corner radius); undefined = unclipped. */
  clip?: { x: number; y: number; hw: number; hh: number; r: number };
}

/** The camera. camX/camY is the world point under the screen center. zoom is
 *  screen-pixels-per-world-unit, so zoom 1000 means each world unit spans 1000
 *  pixels — and the SDF stays razor sharp the whole way up. */
export interface View {
  camX: number;
  camY: number;
  zoom: number;
}
