## Context

The prototype (in `src/`) renders an SDF scene graph with WebGPU: rect/circle primitives evaluated in one fragment pass, runtime-generated single-channel SDF text, a React 3-pane builder, pan/zoom, a raster-sim toggle, light/dark theming, and Lighthouse-100 accessibility. Two known limits drove this change: (1) the renderer loops over **every** primitive for **every** pixel — O(pixels × nodes), capped at 256 nodes — which cannot scale; (2) the scene is a **flat array**, so there is no notion of a frame, section, or group. The render engine is deterministic (same scene graph → same pixels); that invariant must be preserved because both remote rendering and CRDT collaboration depend on it.

## Goals / Non-Goals

**Goals:**
- Keep the SDF scene graph as the single source of truth and the wire format; keep rendering deterministic.
- Scale to ~10,000 nodes at 60fps on a mid laptop GPU.
- Make the scene a node tree (frames → sections → elements) with layout containers.
- Crisp text at any realistic zoom via MSDF.
- An AI surface that edits the *scene graph* (not raw code) so all other systems stay authoritative.
- Multiplayer that never corrupts the document.

**Non-Goals:**
- Shipping the spatial-OS / iPad remote-rendering transport itself (this change makes the *format* ready; the transport is a later change).
- Code export (React/HTML) — out of scope here.
- Raster/vector image fills, gradients, blend modes beyond alpha-over (later).

## Decisions

**1. Tiled rendering with a spatial index (replaces the per-pixel loop).**
Partition the viewport into 16×16-px tiles. Each frame, walk an R-tree/grid spatial index to assign visible nodes to the tiles they touch; a compute (or per-tile fragment) pass evaluates only the handful of SDFs per tile. Wall-cost becomes ~O(visible-nodes + pixels), not O(pixels × nodes). *Alternative considered:* per-node instanced quads with bounding-box scissor — simpler, but loses cheap cross-node compositing/effects and still over-draws; rejected for the scale target.

**2. Scene graph becomes a node tree.** `Node { id, type, parent, children[], transform, style, layout? }`. Frames and containers are nodes with children; leaves are shape/text. Rendering flattens the tree in z-order with inherited transforms. *Alternative:* keep flat + a separate grouping table — rejected; nesting/auto-layout need real parent/child.

**3. MSDF text.** Generate a multi-channel atlas (build-time `msdf-atlas-gen` for bundled fonts; runtime single-channel remains the fallback for arbitrary fonts). Fragment uses the median-of-3 reconstruction → sharp corners at extreme zoom. *Alternative:* higher-res single-channel atlas — cheaper but never fixes corners; rejected.

**4. Layout via constraint containers.** `layout: { mode: 'stack'|'grid'|'free', direction, gap, padding, align, justify }` plus per-child `constraints: { left|right|center|scale, top|bottom|... }`. A layout pass resolves positions before render, like Figma auto-layout. Grids/rulers/snapping are editor-side guides that quantize drag/resize.

**5. CRDT document (Yjs).** The node tree is a `Y.Map` of nodes keyed by id; children are ordered via fractional-index keys (conflict-free reordering). Presence (cursors, selection) rides the Yjs awareness channel. Sync transport: `y-websocket` server now, `y-webrtc` optional later. *Alternative:* OT — rejected; CRDT is simpler for offline + p2p.

**6. AI edits the scene graph through a tool API, not free text.** The assistant calls typed tools (`createNode`, `setLayout`, `setStyle`, `moveNode`…) that mutate the Yjs doc, so AI edits flow through the same authoritative path as human edits and are collaborative/undoable. Streaming via Vercel AI SDK; the **sources** rail lists the design-system tokens, example scenes, and retrieved docs each suggestion was grounded in. *Alternative:* AI emits a full scene-graph JSON blob — rejected; loses incrementality, undo granularity, and collaboration.

**7. Determinism guard.** No `Date.now()`/`Math.random()` in the render path; IDs and fractional indices are the only nondeterminism and live in the document, not the renderer.

**8. Vector paths as SDF.** Bézier paths are stored as control-point data and rendered via per-segment analytic distance (quadratic/cubic distance approximations) composited into the field, so strokes/fills inherit the same crisp AA. Freehand brush and highlighter strokes are captured as point streams, simplified (Ramer–Douglas–Peucker), and stored as paths with a width/opacity profile; highlighter uses a multiply-style alpha. **SVG import** parses `<path>`/`<rect>`/`<circle>`/`<polygon>` into the same path/shape nodes (SVG → SDF, not SVG → bitmap). Pixel/raster icons are supported as textured nodes for cases where vectorization is undesired. *Alternative:* tessellate paths to triangles — rejected as the default since it loses analytic AA and effect cheapness, but kept as a fallback for pathological self-intersecting fills.

**9. Universal time-travel on immutable data ("hypertime").** The document is an append-only log of operations over a persistent (structurally-shared) node tree; each commit yields an immutable snapshot id. A timeline UI scrubs to any past snapshot in O(1) by pointer-swap, and branching forks a new head from any snapshot. Yjs provides the realtime CRDT layer; a periodic snapshot + op-log provides the durable, always-rewindable history (Yjs alone is not a long-term audit log). *Alternative:* store only linear undo stack — rejected; the requirement is "always go back to the very beginning," i.e. full retained history + branches.

**10. Editor design system on IBM Carbon.** Reskin the CSS-variable token layer (already in place) onto IBM Carbon color tokens (Gray 10/100 backgrounds, Blue 60 interactive, full status palette) for both light and dark. Aesthetic target: *silent luxury* — restraint, generous spacing, precise typography, tactile controls, no decorative noise — versatile rather than experimental-minimal. Keep Atkinson Hyperlegible (or Carbon's IBM Plex with accessibility validation) and preserve WCAG AA/AAA contrast and 44px targets. *Decision:* tokens-first so theme swaps never touch component code.

**11. Dev Mode.** A non-editing inspect mode that surfaces, for the selected node, its measurements, spacing to neighbors, computed style values, and a copy-as-code panel (CSS/values; not full framework export in this change). Toggled like Figma's Dev Mode; read-only so it is safe during live collaboration.

**12. Component states & variants.** A component is a node subtree marked as a `main`; instances reference it and store overrides. Interactive states (default/hover/pressed/focused/disabled) are stored as named variant layers on a component and previewable in the canvas. Resolution happens in the layout pass before render.

## Risks / Trade-offs

- **Tiled renderer complexity** → land it behind a feature flag with the current renderer as fallback; benchmark at 1k/5k/10k nodes before removing the old path.
- **MSDF build step adds toolchain weight** → keep the runtime single-channel generator as a fallback so the app still runs with zero build assets.
- **AI mutating a CRDT doc concurrently with humans could thrash** → AI edits are batched into a single transaction per turn and are undoable as one unit.
- **CRDT memory at 10k nodes** → store only structural data in Yjs; keep transient render buffers outside the doc.
- **Scope is large for one session** → tasks are ordered so each capability is independently shippable; engine + composition first, collaboration last.

## Open Questions

- Build-time MSDF for bundled fonts only, or a WASM `msdfgen` for arbitrary user fonts at runtime?
- Sync server: self-hosted `y-websocket` vs a managed provider (Liveblocks/PartyKit)?
- AI grounding: which retrieval corpus powers "sources" (design tokens + example scenes + external docs)?
- Persistence store for documents (Postgres + blob, or a document DB)?
