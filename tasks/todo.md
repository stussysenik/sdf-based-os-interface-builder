# sdf-builder-platform — Groups 2–13 execution plan

## Context

Groups 2–13 of `openspec/changes/sdf-builder-platform` (43 tasks). Group 1 (tree
refactor) landed earlier. Strategy: engine first (tiles + paths + MSDF), then
composition/layout, tools, components, history, collaboration, AI, Dev Mode,
theme, persistence. Verify with `tsc -b`, `vitest`, and the running app after
each group; tick boxes in `openspec/.../tasks.md` as the canonical tracker.

```mermaid
flowchart TD
    A[Engine: 3.1-3.3 tiled renderer + culling] --> B[2.3/2.4 SDF vector paths + raster fallback]
    B --> C[2.1/2.2 MSDF text]
    C --> D[3.4 virtualized layers + benchmark]
    D --> E[4.x frames/clipping/group/hit-test]
    E --> F[5.x rulers/snap/align/auto-layout]
    F --> G[6.x pen/brush/SVG import/images]
    G --> H[7.x components + variants]
    H --> I[8.x hypertime history]
    I --> J[9.x Yjs collaboration]
    J --> K[10.x AI assistant]
    K --> L[11.x Dev Mode + export]
    L --> M[12.x Carbon theme + a11y]
    M --> N[13.x persistence + decisions]
```

## Key technical decisions (made during implementation)

- **MSDF (2.1)**: `msdf-bmfont-xml` (wraps msdfgen) generates `public/msdf/atkinson.{json,png}`
  at build time from the now-bundled Atkinson TTF; `npm run fonts:msdf` regenerates.
  Runtime single-channel generator stays as fallback by replicating R→RGB so the
  median-of-3 shader handles both.
- **No `fwidth`**: with per-tile loops the old derivative trick hits WGSL uniformity
  limits. Since the camera is pure translate+uniform-scale, `aa = worldPerPixel`
  exactly (|∇d| = 1 for SDFs). Deterministic and uniformity-safe.
- **Tiling (3.2)**: CPU assigns visible prims (spatial-grid culled) to 16×16-px
  tiles each frame; fragment loops only its tile's list. Buffers grow on demand
  (cap removed).
- **Paths (2.3)**: cubic anchors stored on the node; flatten emits world-space
  quadratics (deterministic cubic→quad split); analytic quadratic distance +
  nonzero/even-odd winding in-shader. Raster fallback (2.4) = Path2D → alpha mask
  in the shared image atlas, tinted by fill.
- **Persistence (13.1)**: IndexedDB locally (op-log + snapshots); server DB is a
  later change.

## Checklist

- [ ] Group 3 core (3.1 spatial index, 3.2 tiles, 3.3 culling/cap)
- [ ] Group 2 (2.1 MSDF atlas, 2.2 shader, 2.3 paths, 2.4 raster fallback)
- [ ] 3.4 virtualized layers + 1k/5k/10k benchmark
- [ ] Group 4 composition
- [ ] Group 5 layout
- [ ] Group 6 vector tools
- [ ] Group 7 components
- [ ] Group 8 hypertime
- [ ] Group 9 Yjs collab
- [ ] Group 10 AI assistant
- [ ] Group 11 Dev Mode
- [ ] Group 12 Carbon theme
- [ ] Group 13 persistence + open questions

## Review

(filled in at the end)
