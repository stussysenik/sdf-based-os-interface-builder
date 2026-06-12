import type { SceneNode, SceneTree, RGBA, PathAnchor } from './types';
import type { NodeInit } from './scene/tree';
import { initialKeys } from './scene/fracIndex';

// Example interfaces, composed "inside out" entirely from SDF primitives and
// SDF text — cards, fields, buttons, toggles. They double as proof that real
// DOM-style UI is expressible as a tiny scene graph of distance functions.
//
// Post-refactor these build a SceneTree instead of a flat array. To keep the
// migration faithful (and the determinism test honest), every element is a
// direct child of the root at its original coordinates — so the flattened
// output is byte-for-byte what the old flat scene produced. Real nesting into
// frames/sections is layered on in Group 4; this is a pure structural move.

const INK: RGBA = [0.1, 0.1, 0.13, 1];
const MUTED: RGBA = [0.46, 0.47, 0.52, 1];
const WHITE: RGBA = [1, 1, 1, 1];
const TEAL: RGBA = [0.05, 0.43, 0.36, 1];
const FIELD: RGBA = [0.95, 0.95, 0.97, 1];
const BORDER: RGBA = [0.85, 0.85, 0.88, 1];
const TRACK_OFF: RGBA = [0.8, 0.81, 0.84, 1];
const NONE: RGBA = [0, 0, 0, 0];

/** Assemble a flat list of element specs into a tree under a named root. */
function sceneFrom(rootName: string, specs: NodeInit[]): SceneTree {
  const rootId = 'root';
  const orders = initialKeys(specs.length + 1);
  const root: SceneNode = {
    id: rootId,
    type: 'group',
    name: rootName,
    parent: null,
    order: orders[0],
    visible: true,
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    radius: 0,
    fill: NONE,
    stroke: NONE,
    strokeWidth: 0,
  };
  const nodes: Record<string, SceneNode> = { [rootId]: root };
  specs.forEach((spec, i) => {
    // Deterministic ids (no Date.now) so reloads and the determinism test are
    // stable — ids are document data, never read by the renderer.
    const id = `e${i}`;
    nodes[id] = {
      id,
      type: spec.type,
      name: spec.name ?? spec.type,
      parent: rootId,
      order: orders[i + 1],
      visible: true,
      x: spec.x ?? 0,
      y: spec.y ?? 0,
      w: spec.w ?? 0,
      h: spec.h ?? 0,
      radius: spec.radius ?? 0,
      fill: spec.fill ?? NONE,
      stroke: spec.stroke ?? NONE,
      strokeWidth: spec.strokeWidth ?? 0,
      text: spec.text,
      fontSize: spec.fontSize,
      path: spec.path,
      image: spec.image,
      blend: spec.blend,
      clipsContent: spec.clipsContent,
      layout: spec.layout,
    };
  });
  return { nodes, rootId };
}

function rect(
  name: string,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  fill: RGBA,
  stroke: RGBA = NONE,
  strokeWidth = 0,
): NodeInit {
  return { type: 'rect', name, x, y, w, h, radius, fill, stroke, strokeWidth };
}

function circle(name: string, x: number, y: number, d: number, fill: RGBA): NodeInit {
  return { type: 'circle', name, x, y, w: d, h: d, fill };
}

function text(content: string, x: number, y: number, fontSize: number, fill: RGBA): NodeInit {
  // Approximate box for hit-testing (Atkinson averages ~0.52em advance).
  return {
    type: 'text',
    name: `“${content.slice(0, 14)}”`,
    x,
    y,
    w: content.length * fontSize * 0.55,
    h: fontSize * 1.3,
    fill,
    text: content,
    fontSize,
  };
}

/** Centered mobile-style sign-in card. */
export function authScene(): SceneTree {
  return sceneFrom('Sign in', [
    rect('Card', 0, 0, 380, 484, 32, WHITE, BORDER, 1.5),
    circle('Avatar', 0, -162, 72, TEAL),
    text('Welcome back', -96, -118, 30, INK),
    text('Sign in to continue', -82, -76, 16, MUTED),

    text('Email', -150, -34, 14, MUTED),
    rect('Email field', 0, 4, 300, 52, 14, FIELD, BORDER, 1.5),
    text('you@example.com', -132, -8, 16, MUTED),

    text('Password', -150, 52, 14, MUTED),
    rect('Password field', 0, 90, 300, 52, 14, FIELD, BORDER, 1.5),
    text('* * * * * * * *', -132, 78, 16, MUTED),

    rect('Sign in button', 0, 168, 300, 54, 14, TEAL),
    text('Sign in', -34, 154, 18, WHITE),
    text('Forgot password?', -66, 214, 14, TEAL),
  ]);
}

/** Settings list with SDF toggle switches. */
export function settingsScene(): SceneTree {
  const specs: NodeInit[] = [
    rect('Card', 0, 0, 380, 430, 28, WHITE, BORDER, 1.5),
    text('Settings', -150, -178, 26, INK),
  ];
  const rows: Array<[string, boolean]> = [
    ['Wi-Fi', true],
    ['Notifications', true],
    ['Bluetooth', false],
    ['Dark Mode', false],
  ];
  rows.forEach(([label, on], i) => {
    const y = -104 + i * 70;
    specs.push(text(label, -150, y - 11, 18, INK));
    specs.push(rect(`${label} track`, 128, y, 56, 32, 16, on ? TEAL : TRACK_OFF));
    specs.push(circle(`${label} knob`, on ? 142 : 114, y, 24, WHITE));
    if (i < rows.length - 1) specs.push(rect('Divider', -8, y + 35, 304, 1.5, 1, BORDER));
  });
  return sceneFrom('Settings', specs);
}

/** A scene exercising the vector-path renderer (task 2.3): a star fill, a
 *  smooth bézier wave stroke, and an even-odd self-overlapping figure. */
export function vectorScene(): SceneTree {
  const specs: NodeInit[] = [rect('Card', 0, 0, 460, 420, 24, WHITE, BORDER, 1.5)];

  // Five-point star: classic nonzero fill with 10 corner anchors.
  const star: PathAnchor[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 80 : 34;
    const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    star.push({ x, y, hix: x, hiy: y, hox: x, hoy: y });
  }
  specs.push({
    type: 'path',
    name: 'Star',
    x: -110,
    y: -80,
    w: 160,
    h: 160,
    fill: TEAL,
    path: { anchors: star, closed: true, fillRule: 'nonzero' },
  });

  // A smooth wave: cubic handles, stroke only.
  const wave: PathAnchor[] = [
    { x: -180, y: 0, hix: -180, hiy: 0, hox: -120, hoy: -70 },
    { x: -60, y: 0, hix: -120, hiy: 70, hox: 0, hoy: -70 },
    { x: 60, y: 0, hix: 0, hiy: 70, hox: 120, hoy: -70 },
    { x: 180, y: 0, hix: 120, hiy: 70, hox: 180, hoy: 0 },
  ];
  specs.push({
    type: 'path',
    name: 'Wave',
    x: 0,
    y: 90,
    w: 360,
    h: 140,
    fill: NONE,
    stroke: TEAL,
    strokeWidth: 6,
    path: { anchors: wave, closed: false, fillRule: 'nonzero' },
  });

  // Self-overlapping even-odd bowtie — the fill-rule torture case.
  const bowtie: PathAnchor[] = [
    { x: -70, y: -45, hix: -70, hiy: -45, hox: -70, hoy: -45 },
    { x: 70, y: 45, hix: 70, hiy: 45, hox: 70, hoy: 45 },
    { x: 70, y: -45, hix: 70, hiy: -45, hox: 70, hoy: -45 },
    { x: -70, y: 45, hix: -70, hiy: 45, hox: -70, hoy: 45 },
  ];
  specs.push({
    type: 'path',
    name: 'Bowtie (even-odd)',
    x: 110,
    y: -80,
    w: 140,
    h: 90,
    fill: [0.78, 0.32, 0.18, 1],
    path: { anchors: bowtie, closed: true, fillRule: 'evenodd' },
  });

  // The same bowtie with `raster: true` — exercises the 2.4 CPU fallback
  // (Canvas2D-baked alpha mask, tinted, atlas-drawn) side by side with the
  // analytic version above it.
  specs.push({
    type: 'path',
    name: 'Bowtie (raster fallback)',
    x: 110,
    y: 60,
    w: 140,
    h: 90,
    fill: [0.2, 0.35, 0.6, 1],
    path: { anchors: bowtie, closed: true, fillRule: 'evenodd', raster: true },
  });

  return sceneFrom('Vector paths', specs);
}

/** Deterministic stress scene for the 3.4 benchmark: a sea of cards laid out
 *  on a grid, every value derived from the index (no randomness — the same n
 *  always builds the same document). */
export function benchScene(n: number): () => SceneTree {
  return () => {
    const specs: NodeInit[] = [];
    const cols = Math.ceil(Math.sqrt(n / 3));
    const CELL = 150;
    let i = 0;
    while (specs.length < n) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = (col - cols / 2) * CELL;
      const y = (row - cols / 2) * CELL;
      const hue = (i * 0.61803) % 1;
      const fill: RGBA = [0.35 + 0.5 * hue, 0.45, 0.75 - 0.4 * hue, 1];
      specs.push(rect(`Card ${i}`, x, y, 120, 90, 10, WHITE, BORDER, 1));
      if (specs.length < n) specs.push(circle(`Dot ${i}`, x - 38, y - 22, 22, fill));
      if (specs.length < n) specs.push(text(`Item ${i}`, x - 50, y + 8, 13, INK));
      i++;
    }
    return sceneFrom(`Benchmark ${n}`, specs);
  };
}

export const EXAMPLES: Array<{ id: string; label: string; build: () => SceneTree }> = [
  { id: 'auth', label: 'Sign in', build: authScene },
  { id: 'settings', label: 'Settings', build: settingsScene },
  { id: 'vector', label: 'Vectors', build: vectorScene },
  { id: 'bench1k', label: '1k', build: benchScene(1000) },
  { id: 'bench5k', label: '5k', build: benchScene(5000) },
  { id: 'bench10k', label: '10k', build: benchScene(10000) },
];
