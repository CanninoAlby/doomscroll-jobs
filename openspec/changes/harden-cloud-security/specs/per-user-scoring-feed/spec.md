## MODIFIED Requirements

### Requirement: Isolated Feed, Table, and bulk triage per user
The system SHALL scope Feed cards, Table rows, filters, batch dismiss, undo/restore, and opened indicators strictly to the authenticated user within the selected dataset (`search` or `accounts`), and SHALL protect non-`new` triage states during bulk dismiss.

#### Scenario: User A dismisses a post
- **WHEN** User A dismisses a lead in Feed or via Batch Dismiss
- **THEN** the lead moves to `dismissed` for User A only and remains `new` for User B

#### Scenario: Bulk dismiss rejects invalid IDs and preserves pinned or applied leads
- **WHEN** a user submits explicit IDs to bulk dismiss that include non-integers, non-existent posts, or leads already marked `pinned` or `applied`
- **THEN** the system ignores or rejects invalid IDs and leaves `pinned` and `applied` statuses untouched

#### Scenario: Batch dismiss supports undo
- **WHEN** a user dismisses a batch of `new` leads below a chosen score threshold and triggers Undo
- **THEN** the system restores those leads back to `new` for that user without touching other users' state or saved notes/drafts

## ADDED Requirements

### Requirement: Bounded stats aggregation and field length limits
The system SHALL compute dataset KPI summaries within bounded serverless CPU usage and enforce maximum lengths on mutable user notes and draft fields.

#### Scenario: Dataset stats remain dataset-isolated and CPU-bounded
- **WHEN** an authenticated user requests KPI statistics for `search` or `accounts` as the shared post pool grows
- **THEN** the system aggregates totals, status counts, and averages without loading unbounded full post payloads into worker memory while preserving dataset isolation

#### Scenario: Oversized notes or draft edits rejected or capped
- **WHEN** a client submits `notes`, DM drafts, or email subject/body fields exceeding defined length limits
- **THEN** the system responds with HTTP `400` instead of persisting unbounded text in user storage
