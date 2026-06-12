## 1. Foundation — scene-graph tree refactor

- [x] 1.1 Replace the flat `Primitive[]` with a `Node` tree model (id, type, parent, children, transform, style, layout?) in `src/types.ts`
- [x] 1.2 Add tree operations: insert, reparent, reorder (fractional index), duplicate, delete, with z-order per parent
- [x] 1.3 Update the renderer to flatten the tree in z-order with inherited transforms
- [x] 1.4 Migrate the existing example scenes (sign-in, settings) to the node tree
- [x] 1.5 Add a determinism test: same scene graph + view → pixel-identical frames

## 2. Render engine — MSDF text + SDF vector paths

- [x] 2.1 Add a build-time MSDF atlas (`msdf-atlas-gen`) for the bundled font; keep the runtime single-channel generator as fallback
- [x] 2.2 Update the text fragment shader to median-of-3 MSDF reconstruction; verify sharp corners past 30× zoom
- [x] 2.3 Add an SDF vector-path renderer (per-segment analytic bézier distance) with fill + stroke
- [x] 2.4 Add raster fallback tessellation path for pathological self-intersecting fills

## 3. Enterprise-scale rendering

- [x] 3.1 Build a spatial index (grid/R-tree) over node bounds
- [x] 3.2 Implement tiled rendering: assign intersecting nodes per 16×16 tile; evaluate only those
- [x] 3.3 Add viewport culling and remove the 256-node cap
- [x] 3.4 Virtualize the layers panel; benchmark 1k/5k/10k nodes at 60fps behind a feature flag, then remove the old renderer

## 4. Page composition

- [ ] 4.1 Add frame and section node types with optional clipping
- [ ] 4.2 Add group/ungroup and reparent-on-drop in the canvas and layers panel
- [ ] 4.3 Hit-testing and selection that respects the tree and clipping

## 5. Layout system

- [ ] 5.1 Rulers + configurable grids (pixel, column) as non-exported overlays
- [ ] 5.2 Snapping + smart guides (edges, centers, spacing) during drag/resize
- [ ] 5.3 Alignment and distribution commands
- [ ] 5.4 Auto-layout containers (stack/grid) with gap/padding/align; per-child resize constraints; layout pass before render

## 6. Vector tools

- [ ] 6.1 Pen tool: place/move/convert anchors and handles; live bézier editing
- [ ] 6.2 Freehand brush + highlighter (point capture → RDP simplify → width/opacity profile; highlighter multiply blend)
- [ ] 6.3 SVG import: parse path/rect/circle/ellipse/line/polyline/polygon → SDF nodes
- [ ] 6.4 Pixel/raster image nodes (textured) participating in layout/z-order

## 7. Component states & variants

- [ ] 7.1 Component (main) + instance model with override storage and propagation
- [ ] 7.2 Named interactive states (default/hover/pressed/focused/disabled) previewable in canvas
- [ ] 7.3 Variant sets keyed by named properties; per-instance variant selection

## 8. Version history ("hypertime")

- [ ] 8.1 Persistent (structurally-shared) document data structure; immutable snapshot per commit
- [ ] 8.2 Append-only op-log + periodic snapshots persisted durably
- [ ] 8.3 Timeline UI: scrub/preview any snapshot (O(1) pointer restore); rewind to origin
- [ ] 8.4 Branching from any snapshot; history survives reload

## 9. Real-time collaboration

- [ ] 9.1 Model the node tree in Yjs (Y.Map + fractional-index ordering)
- [ ] 9.2 Sync transport (y-websocket server) + offline reconcile on reconnect
- [ ] 9.3 Presence: cursors + selection via awareness channel
- [ ] 9.4 Route all mutations (human + AI) through one transactional, undoable API

## 10. AI assistant

- [ ] 10.1 Chat panel UI; wire Vercel AI SDK / AI Gateway
- [ ] 10.2 Typed mutation tools (createNode/setLayout/setStyle/moveNode…) that edit the Yjs doc
- [ ] 10.3 Stream + apply each turn as one undoable transaction
- [ ] 10.4 Sources/citations rail (design tokens, example scenes, retrieved docs)

## 11. Dev Mode

- [ ] 11.1 Read-only inspect mode (disables canvas edits)
- [ ] 11.2 Measurements + spacing-to-neighbor overlays
- [ ] 11.3 Computed values panel + copy-as-code
- [ ] 11.4 Export selected node/frame as SVG/PNG and scene-graph JSON

## 12. Editor design system (IBM Carbon + silent luxury)

- [ ] 12.1 Map the CSS token layer onto IBM Carbon color tokens (light + dark)
- [ ] 12.2 Refine type scale, spacing, control states, and motion to the silent-luxury bar
- [ ] 12.3 Re-run Lighthouse accessibility (target 100); verify contrast, 44px targets, keyboard, focus, reduced-motion

## 13. Persistence & services

- [ ] 13.1 Document persistence store (decide DB; persist history + snapshots)
- [ ] 13.2 Resolve open questions (MSDF runtime vs build-time, sync provider, AI grounding corpus)
