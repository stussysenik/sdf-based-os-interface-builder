## Why

A working WebGPU prototype proves the core bet: an interface described as an **SDF scene graph** is simultaneously the authoring format, the render format, and the wire format — compact, resolution-independent, and GPU-native. That makes it the right substrate for spatial-OS and low-latency remote rendering (ship a few KB of scene graph, not framebuffers). But the prototype is a shape-and-text compositor. To become a precision instrument for someone's whole artistic and technical expression — a tool with Figma-class fidelity that teams like Airbnb or Uber could design in — it needs page composition, a real layout system, a full vector toolkit, component states, a Dev Mode, universal time-travel history, enterprise-scale performance, an AI authoring surface, and multiplayer. This change specifies that platform, treating the existing deterministic SDF engine as the immutable foundation everything builds on.

## What Changes

- Formalize the existing **SDF render engine + scene graph** as a deterministic foundation; extend it with **MSDF text** (sharp corners at extreme zoom) and **SDF vector-path rendering** (béziers as distance fields).
- Add **page/section composition**: frames, sections, containers, and true parent/child nesting (groups). **BREAKING**: replaces the flat primitive list with a node tree.
- Add a **layout system**: rulers, configurable grids, snapping, smart guides, alignment/distribution, and constraint-based auto-layout.
- Add **vector tools** — the designer's best friends: a pen/bézier path tool, freehand brush and highlighter strokes, **SVG import compiled to SDF**, and pixel/raster icon support — all unified in the scene graph.
- Add **component states & variants**: interactive states (default/hover/pressed/focused/disabled), reusable components with instances and overrides.
- Add a **Dev Mode** (Figma-style): inspect measurements, computed style values, distances, and copy-as-code / export for handoff.
- Add **universal version history ("hypertime")**: every edit retained on an immutable, persistent timeline the user can scrub back to the very first version, with branching — built on functional/immutable data provisioning.
- Add **enterprise-scale rendering**: tiled GPU rasterization with a spatial index, viewport culling, and UI virtualization for 10,000+ nodes at 60fps. **BREAKING**: replaces the per-pixel-per-primitive loop.
- Add an **AI assistant**: a v0-style chat that generates and edits the scene graph from natural language, with a **sources/citations** rail.
- Add **real-time collaboration**: CRDT-backed sync, presence, and conflict-free concurrent edits.
- Add an **editor design system**: retheme on the **IBM Carbon** color palette with a polished, silent-luxury, versatile (not experimental-minimal) aesthetic, preserving the existing WCAG accessibility.

## Capabilities

### New Capabilities
- `sdf-render-engine`: Deterministic WebGPU rendering of the SDF scene graph — shapes, MSDF text, and SDF vector paths; the canonical data model; view navigation; raster-sim comparison. The idempotent core.
- `page-composition`: Node-tree scene model — frames, sections, containers, groups, nesting, z-order.
- `layout-system`: Rulers, grids, snapping, smart guides, alignment/distribution, constraint/auto-layout containers.
- `vector-tools`: Pen/bézier paths, freehand brush + highlighter, SVG→SDF import, and pixel/raster icons.
- `component-states`: Interactive states, components, variants, instances, and overrides.
- `dev-mode`: Inspect/handoff mode — measurements, computed values, copy-as-code, export.
- `version-history`: Universal immutable time-travel history with scrubbing and branching.
- `scale-performance`: Tiled + spatially-indexed rendering, culling, and UI virtualization for thousands of nodes.
- `ai-assistant`: Natural-language scene-graph authoring with streaming edits and a sources/citations panel.
- `realtime-collaboration`: CRDT multiplayer editing with presence and offline-tolerant sync.
- `editor-design-system`: IBM Carbon-based theming, silent-luxury polish, light/dark, and accessibility.

### Modified Capabilities
<!-- None — no specs exist in openspec/specs yet; everything is specified fresh as new capabilities. -->

## Impact

- **Existing prototype code** (`src/renderer`, `src/types.ts`, `src/text`, `src/App.tsx`, components, `src/index.css`): the scene model becomes a tree; the renderer is rebuilt around tiling; text moves to MSDF; the theme is reskinned on Carbon tokens. Pan/zoom/builder UI, raster-sim, and accessibility carry forward.
- **New dependencies**: CRDT lib (Yjs) + sync transport; MSDF generation (`msdf-atlas-gen` at build time, runtime single-channel fallback); an SVG path parser; an AI model gateway (Vercel AI Gateway / AI SDK); IBM Carbon color tokens.
- **Architecture**: introduces a persisted, immutable document/history store, a sync server, and an AI backend — moving from a single-page client to client + services. Render-engine determinism (same scene graph → same pixels) is a hard invariant for history, collaboration, and remote rendering.
