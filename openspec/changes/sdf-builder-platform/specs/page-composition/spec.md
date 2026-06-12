## ADDED Requirements

### Requirement: Node-tree scene model
The system SHALL represent the scene as a tree of nodes with parent/child relationships, where frames, sections, containers, and groups are nodes that contain children, and shapes/text/paths are leaf nodes.

#### Scenario: Nesting
- **WHEN** a node is dropped inside a frame
- **THEN** it becomes a child of that frame and inherits the frame's transform

#### Scenario: Grouping
- **WHEN** multiple nodes are selected and grouped
- **THEN** a group node is created as their common parent and moving the group moves all children together

### Requirement: Frames and sections
The system SHALL provide frame and section node types that clip and bound their children and can be named and reordered.

#### Scenario: Clipping
- **WHEN** a child extends beyond a frame with clipping enabled
- **THEN** the child is visually clipped to the frame bounds

### Requirement: Z-order and tree manipulation
The system SHALL maintain explicit z-order within each parent and support reorder, reparent, duplicate, and delete operations on the tree.

#### Scenario: Reorder
- **WHEN** a layer is dragged above another in the layers panel
- **THEN** its render order changes to draw in front of that sibling
