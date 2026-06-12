## ADDED Requirements

### Requirement: Components and instances
The system SHALL allow marking a node subtree as a component (main) and creating instances that reference it, where edits to the main propagate to instances except where overridden.

#### Scenario: Propagation
- **WHEN** the main component's fill is changed
- **THEN** all instances without a fill override update to match

#### Scenario: Instance override
- **WHEN** an instance's text is overridden
- **THEN** that instance keeps its overridden text even when the main changes other properties

### Requirement: Interactive states
The system SHALL support named interactive states (default, hover, pressed, focused, disabled) on a component, each a variant layer that can be previewed in the canvas.

#### Scenario: Preview a state
- **WHEN** the user selects the "hover" state of a component
- **THEN** the canvas shows the hover variant's styling

### Requirement: Variants
The system SHALL support variant sets keyed by named properties (e.g., size, type) so a component can expose multiple configurations selectable per instance.

#### Scenario: Switch variant
- **WHEN** an instance's "size" property is changed from "medium" to "large"
- **THEN** the instance renders the large variant
