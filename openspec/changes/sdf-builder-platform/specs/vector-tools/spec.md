## ADDED Requirements

### Requirement: Pen and bézier path tool
The system SHALL provide a pen tool to create and edit bézier paths with add/remove/convert anchor points and adjustable handles, rendered as SDF paths with fill and stroke.

#### Scenario: Draw a path
- **WHEN** the user clicks to place anchor points and drags to set handles
- **THEN** a bézier path node is created and rendered crisply at any zoom

#### Scenario: Edit an anchor
- **WHEN** the user drags an existing anchor's handle
- **THEN** the curve updates live and stays antialiased

### Requirement: Freehand brush and highlighter
The system SHALL provide freehand brush and highlighter tools that capture a stroke as a width/opacity-profiled path; the highlighter SHALL composite with a translucent multiply-style blend.

#### Scenario: Brush stroke
- **WHEN** the user drags with the brush
- **THEN** a smoothed stroke path is created with the chosen width

#### Scenario: Highlighter overlap
- **WHEN** two highlighter strokes overlap
- **THEN** the overlapping region appears darker (translucent multiply), like a real highlighter

### Requirement: SVG import to SDF
The system SHALL import SVG documents, converting `path`, `rect`, `circle`, `ellipse`, `line`, `polyline`, and `polygon` into scene-graph path/shape nodes rendered as SDF (not rasterized).

#### Scenario: Import an icon
- **WHEN** the user imports an SVG icon
- **THEN** it appears as editable SDF path nodes that stay crisp at any zoom

### Requirement: Pixel/raster icon support
The system SHALL allow placing pixel/raster images as textured nodes for cases where vectorization is not desired.

#### Scenario: Place a raster image
- **WHEN** the user drops a PNG onto the canvas
- **THEN** it is placed as a raster node that participates in layout and z-order
