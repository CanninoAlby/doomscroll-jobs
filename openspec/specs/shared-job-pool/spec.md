# Shared Job Pool Specification

## Purpose

Maintains a shared, neutral pool of computer-based job posts populated by a decoupled scraper runner via authenticated ingestion while preserving dataset isolation and non-destructive user state across re-scrapes.

## Requirements

### Requirement: Neutral ingestion of computer-based job posts
The system SHALL store ingested job posts for any computer-based profession neutrally in the shared pool without applying single-user or software-developer-only exclusions during ingestion.

#### Scenario: Non-developer desk job ingested
- **WHEN** the scraper runner submits a hiring post for design, marketing, finance, admin, operations, HR, data, or remote support
- **THEN** the system stores the post in the shared pool as eligible for per-user evaluation instead of discarding it as non-developer

#### Scenario: Ingestion rejects unauthenticated or malformed requests
- **WHEN** a client calls the ingest endpoint without a valid ingest token or with an invalid payload schema
- **THEN** the system responds with HTTP `401` or `400` and writes no job posts or run records

### Requirement: Dataset isolation between search and accounts
The system SHALL keep `search` and `accounts` datasets isolated across ingestion runs, deduplication checks, feed queries, run histories, and KPI summaries.

#### Scenario: Duplicate post appears across different datasets
- **WHEN** the same job post URL or content hash is ingested once under `search` and once under `accounts`
- **THEN** each dataset tracks its own run history and deduplication independently without cross-contaminating feed lists or counts

#### Scenario: Dataset-scoped feed query
- **WHEN** an authenticated user queries the `search` dataset
- **THEN** the system returns only posts belonging to `search` and never mixes in `accounts`-only posts

### Requirement: Non-destructive safe merge on re-ingestion
The system SHALL update shared post metadata safely when an existing post is re-ingested without deleting rows or overwriting any user's triage status, notes, drafts, or opened timestamps.

#### Scenario: Re-ingested post already triaged by a user
- **WHEN** an already-saved post is re-ingested with updated engagement, thread parts, or media URLs
- **THEN** the system updates the shared post fields and records the updating run while preserving every user's `status`, `notes`, `dm_draft`, `email_subject_draft`, `email_body_draft`, and `opened_at`

#### Scenario: Cross-author repost deduplicated within dataset
- **WHEN** a new post in the same dataset matches an existing post's canonical URL or content fingerprint within the dedupe window
- **THEN** the system increments the run's deduped counter and merges metadata non-destructively instead of creating duplicate feed cards

### Requirement: Decoupled local scraper push
The system SHALL collect hiring posts neutrally in a standalone scraper runner backed by a minimal retry-safe local SQLite buffer, derive incremental cutoffs from `MAX(posted_at)` per dataset with a 12-hour overlap, and push batches to the cloud ingest endpoint.

#### Scenario: Local runner pushes batch to cloud ingest
- **WHEN** an operator runs the scraper push flow with valid cloud ingest credentials
- **THEN** the runner stores newly collected neutral posts in the local buffer, transmits pending batches and run metadata to the ingest endpoint, marks pushed posts as synced, and reports accepted, updated, and deduped counts

#### Scenario: Push failure leaves posts buffered for retry
- **WHEN** the cloud ingest endpoint is unreachable or returns a transient error during a push
- **THEN** the runner leaves unpushed posts in the local buffer and does not advance past them, allowing a subsequent push command to retry safely without losing posts

#### Scenario: Initial buffer seeds cutoffs from legacy local database without mutating it
- **WHEN** the minimal local scraper buffer is initialized for the first time and a legacy single-user `leads.sqlite` file exists on disk
- **THEN** the scraper reads per-dataset `MAX(posted_at)` values to seed incremental cutoffs without deleting, modifying, or migrating the legacy database file

#### Scenario: Enrichment stays non-destructive
- **WHEN** optional post-level enrichment fills missing roles, company name, or summary on a shared post
- **THEN** the system fills only blank enrichment fields and never hides, deletes, or marks the post excluded globally
