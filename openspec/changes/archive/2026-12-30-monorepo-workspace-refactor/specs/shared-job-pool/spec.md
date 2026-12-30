# Spec Delta

## MODIFIED Requirements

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
