## ADDED Requirements

### Requirement: Natural-language scene editing
The system SHALL provide a chat interface that turns natural-language requests into scene-graph edits applied through the same authoritative mutation API used by human edits (typed tools, not free-form JSON dumps).

#### Scenario: Generate UI
- **WHEN** the user types "add a pricing card with three tiers"
- **THEN** the assistant creates the corresponding nodes in the scene graph and they appear on the canvas

#### Scenario: Edit existing
- **WHEN** the user types "make the primary button larger and teal"
- **THEN** the assistant modifies the relevant node's properties

### Requirement: Streaming and undoable application
The system SHALL stream the assistant's changes and apply each turn as a single undoable, collaboration-safe transaction.

#### Scenario: Undo an AI turn
- **WHEN** the user undoes after an assistant turn
- **THEN** all changes from that turn are reverted as one unit

### Requirement: Sources and citations
The system SHALL display a sources rail showing what each suggestion was grounded in (design tokens, example scenes, retrieved docs).

#### Scenario: Show grounding
- **WHEN** the assistant proposes a change
- **THEN** the sources rail lists the references used for that proposal
