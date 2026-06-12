## ADDED Requirements

### Requirement: Universal retained history
The system SHALL retain every committed edit on an immutable, append-only timeline such that the user can navigate back to any prior version, including the very first.

#### Scenario: Rewind to origin
- **WHEN** the user scrubs the timeline to the earliest snapshot
- **THEN** the canvas shows the document's initial state exactly

#### Scenario: History survives reload
- **WHEN** the document is closed and reopened
- **THEN** the full history remains available

### Requirement: Timeline scrubbing
The system SHALL provide a timeline UI to scrub through versions, with each commit yielding an immutable snapshot restored by reference (no destructive replay).

#### Scenario: Scrub and preview
- **WHEN** the user drags the timeline to a past commit
- **THEN** the canvas previews that snapshot without mutating later history

### Requirement: Branching
The system SHALL allow forking a new branch from any past snapshot so alternative directions can be explored without losing the original line.

#### Scenario: Branch from a snapshot
- **WHEN** the user creates a branch from an earlier version and edits it
- **THEN** a new head is created and the original branch is unchanged

### Requirement: Immutable/persistent data model
The system SHALL implement the document as a persistent (structurally-shared) data structure so snapshots share unchanged subtrees and time-travel is O(1) by pointer.

#### Scenario: Memory efficiency
- **WHEN** many small edits are committed
- **THEN** snapshots reuse unchanged subtrees rather than copying the whole document
