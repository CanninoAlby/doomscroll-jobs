## MODIFIED Requirements

### Requirement: Neutral ingestion of computer-based job posts
The system SHALL store ingested job posts for any computer-based profession neutrally in the shared pool without applying single-user or software-developer-only exclusions during ingestion, while enforcing safe URL schemes and bounded payload sizes.

#### Scenario: Non-developer desk job ingested
- **WHEN** the scraper runner submits a hiring post for design, marketing, finance, admin, operations, HR, data, or remote support
- **THEN** the system stores the post in the shared pool as eligible for per-user evaluation instead of discarding it as non-developer

#### Scenario: Ingestion rejects unauthenticated or malformed requests
- **WHEN** a client calls the ingest endpoint without a valid ingest token, with an invalid schema, with a non-HTTP(S) post `url`, or with per-post content exceeding size/count limits
- **THEN** the system rejects the invalid request (HTTP `401` or `400`), skips/strips unsafe secondary links without persisting unsafe URI schemes, and writes no invalid job posts or run records

### Requirement: Decoupled local scraper push
The system SHALL collect hiring posts neutrally in a standalone scraper runner backed by a minimal retry-safe local SQLite buffer, derive incremental cutoffs from `MAX(posted_at)` per dataset with a 12-hour overlap, and push batches over HTTPS for remote hosts.

#### Scenario: Local runner pushes batch to cloud ingest
- **WHEN** an operator runs the scraper push flow with valid cloud ingest credentials and an `https://` endpoint (or localhost for local testing)
- **THEN** the runner stores newly collected neutral posts in the local buffer, transmits pending batches and run metadata to the ingest endpoint, marks pushed posts as synced, and reports accepted, updated, and deduped counts

#### Scenario: Non-localhost plaintext HTTP remote endpoint rejected
- **WHEN** an operator runs ingest push or admin user provisioning against a non-localhost `http://` URL
- **THEN** the CLI refuses to transmit bearer tokens or passwords and exits with a clear configuration error

#### Scenario: Admin CLI avoids exposing passwords in argv
- **WHEN** an operator provisions a user via the admin CLI
- **THEN** the CLI supports interactive hidden input or environment-provided passwords and warns if a password is supplied directly via command-line argument

#### Scenario: Push failure leaves posts buffered for retry
- **WHEN** the cloud ingest endpoint is unreachable or returns a transient error during a push
- **THEN** the runner leaves unpushed posts in the local buffer and does not advance past them, allowing a subsequent push command to retry safely without losing posts

#### Scenario: Initial buffer seeds cutoffs from legacy local database without mutating it
- **WHEN** the minimal local scraper buffer is initialized for the first time and a legacy single-user `leads.sqlite` file exists on disk
- **THEN** the scraper reads per-dataset `MAX(posted_at)` values to seed incremental cutoffs without deleting, modifying, or migrating the legacy database file

#### Scenario: Enrichment stays non-destructive
- **WHEN** optional post-level enrichment fills missing roles, company name, or summary on a shared post
- **THEN** the system fills only blank enrichment fields and never hides, deletes, or marks the post excluded globally
