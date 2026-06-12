## ADDED Requirements

### Requirement: Tiled, spatially-indexed rendering
The system SHALL render via screen tiles, assigning only the nodes that intersect each tile using a spatial index, so cost scales with visible nodes rather than total nodes × pixels.

#### Scenario: Large document frame rate
- **WHEN** a document contains 10,000 nodes
- **THEN** pan and zoom sustain ~60fps on a mid-range laptop GPU

### Requirement: Viewport culling
The system SHALL skip nodes outside the current viewport.

#### Scenario: Off-screen nodes
- **WHEN** most nodes are scrolled off-screen
- **THEN** their per-pixel evaluation is not performed

### Requirement: UI virtualization
The layers panel and other lists SHALL virtualize rendering so only visible rows are mounted.

#### Scenario: Long layers list
- **WHEN** the document has thousands of layers
- **THEN** the layers panel scrolls smoothly with only visible rows in the DOM

### Requirement: Node budget removed
The system SHALL NOT impose the prototype's fixed 256-primitive cap; capacity SHALL be bounded by GPU memory and the spatial index, not a hard constant.

#### Scenario: Beyond 256
- **WHEN** the document exceeds 256 nodes
- **THEN** all nodes render correctly
