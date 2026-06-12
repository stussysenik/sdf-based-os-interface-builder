## ADDED Requirements

### Requirement: Inspect mode
The system SHALL provide a read-only Dev Mode that, for a selected node, displays its size, position, and spacing/distance to neighboring nodes.

#### Scenario: Measure spacing
- **WHEN** Dev Mode is active and a node is selected while hovering a sibling
- **THEN** the pixel distance between them is displayed

#### Scenario: Read-only safety
- **WHEN** Dev Mode is active
- **THEN** canvas edits are disabled so inspection is safe during live collaboration

### Requirement: Computed values and copy-as-code
The system SHALL show computed style values (fill, stroke, radius, font, color tokens) for the selected node and allow copying them as code (CSS/values).

#### Scenario: Copy values
- **WHEN** the user clicks copy on a node's fill in Dev Mode
- **THEN** the corresponding color value is copied to the clipboard

### Requirement: Export
The system SHALL export the selected node or frame (e.g., as SVG and/or PNG at a chosen scale) and SHALL export the scene-graph JSON.

#### Scenario: Export a frame
- **WHEN** the user exports a frame as SVG
- **THEN** a vector file matching the rendered output is produced
