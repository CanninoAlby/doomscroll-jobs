## MODIFIED Requirements

### Requirement: Bot verification on public auth forms
The system SHALL verify a bot-challenge token server-side on public signup and login submissions before creating accounts or issuing sessions, and SHALL fail closed when running in production HTTPS or public-signup mode without bot verification configured.

#### Scenario: Missing or invalid bot-verification token
- **WHEN** a public signup or login request arrives without a valid verification token
- **THEN** the system rejects the request with HTTP `403` and performs no account creation or session issuance

#### Scenario: Production deployment missing bot-verification secret
- **WHEN** an email sign-in or sign-up request reaches a production HTTPS or public-signup deployment where the bot-verification secret is absent
- **THEN** the system rejects the request instead of silently bypassing verification, unless explicitly running in local non-HTTPS development

#### Scenario: Human-in-the-loop verification failure
- **WHEN** the verification provider rejects a token or requires manual interaction
- **THEN** the UI prompts the user to complete the challenge manually and never attempts to bypass it

### Requirement: Self-serve account deletion
The system SHALL let an authenticated user permanently delete their account, purge all personal records and stored CV files belonging to that user, and clear the browser session cookie.

#### Scenario: User confirms account deletion
- **WHEN** an authenticated user confirms permanent account deletion
- **THEN** the system deletes the user's authentication records, sessions, profile, lead states, per-user scores, AI usage counters, and stored CV file, emits cookie-clearing headers to remove the stale session cookie, and leaves shared job posts and other users unaffected

## ADDED Requirements

### Requirement: Persistent rate limiting on auth and token-protected routes
The system SHALL enforce persistent, IP-aware rate limits across edge isolates on credential sign-in, sign-up, and bearer-token endpoints using the trusted client IP header.

#### Scenario: Repeated failed sign-in attempts exceed threshold
- **WHEN** a single client IP sends more email sign-in attempts than the configured window allows
- **THEN** the system rejects excess requests with HTTP `429` using persistent storage shared across worker isolates rather than isolate-local memory

#### Scenario: Repeated unauthorized token attempts throttled
- **WHEN** a client IP repeatedly submits unauthorized bearer tokens to admin or ingest endpoints beyond the configured threshold
- **THEN** the system throttles excess attempts with HTTP `429` without revealing whether the endpoint secret is valid
