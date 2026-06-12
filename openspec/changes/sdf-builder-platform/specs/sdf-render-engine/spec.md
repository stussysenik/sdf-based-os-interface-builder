## ADDED Requirements

### Requirement: Deterministic SDF rendering
The engine SHALL render the scene graph using signed distance fields on the GPU such that the same scene graph and view produce byte-identical output, with no use of wall-clock time or randomness in the render path.

#### Scenario: Reproducible frame
- **WHEN** the same scene graph and view are rendered twice
- **THEN** the two rendered frames are pixel-identical

#### Scenario: Shapes and text are both SDF
- **WHEN** a scene contains rectangles, circles, and text
- **THEN** all of them are rendered from distance fields with analytic (`fwidth`-based) antialiasing, and remain antialiased at any zoom level

### Requirement: Canonical scene-graph data model
The engine SHALL define the scene graph as the single source of truth, serializable to a compact JSON form that is the authoring, render, and wire format.

#### Scenario: Round-trip serialization
- **WHEN** a scene graph is serialized to JSON and deserialized
- **THEN** the resulting scene renders identically to the original

#### Scenario: Compact wire size
- **WHEN** a typical screen of ~50 elements is serialized
- **THEN** the serialized payload is on the order of kilobytes, not megabytes

### Requirement: MSDF text rendering
The engine SHALL render text using a multi-channel signed distance field so that glyph corners stay sharp at high magnification, with a single-channel runtime atlas as a fallback when an MSDF atlas is unavailable.

#### Scenario: Sharp corners under zoom
- **WHEN** text is magnified beyond 30×
- **THEN** glyph corners remain sharp (no rounded faceting) when an MSDF atlas is present

#### Scenario: Fallback path
- **WHEN** no MSDF atlas exists for a font
- **THEN** the engine generates and uses a single-channel SDF atlas at runtime without failing

### Requirement: View navigation and raster comparison
The engine SHALL support pan and zoom over a continuous range and SHALL provide a raster-simulation mode that renders through a fixed-resolution buffer for side-by-side comparison.

#### Scenario: Zoom independence
- **WHEN** the user zooms from 1× to several thousand ×
- **THEN** SDF content stays crisp while raster-sim mode visibly pixelates
