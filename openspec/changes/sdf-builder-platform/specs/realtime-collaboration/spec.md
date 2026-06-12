## ADDED Requirements

### Requirement: CRDT scene-graph sync
The system SHALL synchronize the scene graph across clients using a CRDT so concurrent edits merge without conflicts or document corruption.

#### Scenario: Concurrent edits
- **WHEN** two users edit different nodes at the same time
- **THEN** both edits are preserved and converge to the same document on all clients

#### Scenario: Concurrent reorder
- **WHEN** two users reorder layers simultaneously
- **THEN** ordering converges deterministically without lost nodes

### Requirement: Presence
The system SHALL show other users' cursors and current selection in real time.

#### Scenario: See a collaborator
- **WHEN** another user moves their cursor or selects a node
- **THEN** their cursor and selection are visible to others with identity

### Requirement: Offline tolerance
The system SHALL allow editing while disconnected and reconcile changes on reconnect without data loss.

#### Scenario: Reconnect merge
- **WHEN** a user edits offline and then reconnects
- **THEN** their changes merge with others' edits made in the meantime
