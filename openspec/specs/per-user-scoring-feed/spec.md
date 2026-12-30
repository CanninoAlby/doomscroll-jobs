# Per-User Scoring & Feed Specification

## Purpose

Evaluates shared computer-based job posts individually against each user's confirmed profile and target role family, powering isolated swipeable Feed and Table views plus a cross-dataset Tracker that preserves pinned and applied leads.

## Requirements

### Requirement: Per-user scoring across computer-based professions
The system SHALL compute `pinScore`, `cvScore`, score breakdowns, `excluded`, `excludeReason`, and `passed` strictly per user based on that user's target role families, skills, location/work-mode preferences, experience, education, and languages.

#### Scenario: Two users receive distinct scores for the same post
- **WHEN** a marketing specialist and a backend engineer view the same digital marketing hiring post
- **THEN** the marketing specialist receives a high fit score and non-excluded result while the backend engineer receives a low score or role-mismatch exclusion without altering the shared post

#### Scenario: Multi-role post isolates per-role fit
- **WHEN** a single post advertises two or more roles across different families (for example, UI/UX Designer and Finance Staff)
- **THEN** the detail view displays an isolated fit estimate per role so skills from unrelated roles do not bleed together

### Requirement: Bounded incremental scoring on profile or feed access
The system SHALL calculate and persist per-user scores incrementally in bounded chunks so that profile updates and feed browsing stay reliable within free serverless CPU limits.

#### Scenario: User updates profile and triggers rescore
- **WHEN** a user saves edited profile preferences or clicks Rescore
- **THEN** the system re-evaluates their leads in bounded batches without deleting any rows or overwriting their `status`, `notes`, or drafts, and reports progress until scoring catches up

#### Scenario: Unscored new posts appear for an active user
- **WHEN** new posts arrive in the shared pool after a user's last scoring pass
- **THEN** the system scores the missing subset lazily or incrementally for that user on demand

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

### Requirement: Bounded stats aggregation and field length limits
The system SHALL compute dataset KPI summaries within bounded serverless CPU usage and enforce maximum lengths on mutable user notes and draft fields.

#### Scenario: Dataset stats remain dataset-isolated and CPU-bounded
- **WHEN** an authenticated user requests KPI statistics for `search` or `accounts` as the shared post pool grows
- **THEN** the system aggregates totals, status counts, and averages without loading unbounded full post payloads into worker memory while preserving dataset isolation

#### Scenario: Oversized notes or draft edits rejected or capped
- **WHEN** a client submits `notes`, DM drafts, or email subject/body fields exceeding defined length limits
- **THEN** the system responds with HTTP `400` instead of persisting unbounded text in user storage

### Requirement: Cross-dataset Tracker retains pinned and applied leads
The system SHALL merge `search` and `accounts` datasets only in the Tracker view and SHALL always retain the user's `pinned` and `applied` leads even if a later rescore marks them `excluded`.

#### Scenario: Pinned lead becomes excluded after profile change
- **WHEN** a user updates their profile so that an already `pinned` or `applied` post is now marked `excluded` for them
- **THEN** the post remains visible in the user's Tracker under Pinned or Applied while still excluded from default Feed results
