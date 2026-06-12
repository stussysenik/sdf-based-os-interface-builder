## ADDED Requirements

### Requirement: Rulers and grids
The system SHALL provide rulers along the canvas edges and configurable grids (pixel grid, column/layout grids) that can be shown or hidden.

#### Scenario: Toggle grid
- **WHEN** the user enables a column grid on a frame
- **THEN** the grid renders as an overlay and does not appear in exported/rendered output

### Requirement: Snapping and smart guides
The system SHALL snap node positions and sizes to the grid, to other nodes' edges/centers, and to spacing, surfacing smart guides during drag and resize.

#### Scenario: Edge snap
- **WHEN** a node is dragged near another node's edge
- **THEN** a smart guide appears and the node snaps to alignment within a small threshold

### Requirement: Alignment and distribution
The system SHALL align (left/center/right/top/middle/bottom) and distribute (horizontal/vertical spacing) selected nodes.

#### Scenario: Distribute
- **WHEN** three or more nodes are selected and "distribute horizontally" is invoked
- **THEN** the gaps between them become equal

### Requirement: Constraint and auto-layout containers
The system SHALL support auto-layout containers (stack and grid) with direction, gap, padding, and alignment, plus per-child resize constraints (pin, center, scale).

#### Scenario: Auto-layout reflow
- **WHEN** a child is added to a stack container
- **THEN** siblings reflow to maintain the configured gap and padding without manual repositioning

#### Scenario: Constraint on resize
- **WHEN** a frame is resized and a child is pinned right
- **THEN** the child maintains its distance from the right edge
