# Multi-User Auth Specification

## Purpose

Controls multi-user authentication, session protection, bot verification, and self-serve account deletion for the hosted application while keeping all protected data scoped strictly to its owner.

## Requirements

### Requirement: Login gate for unauthenticated visitors
The system SHALL require an authenticated session before granting access to job feeds, tracker views, profile settings, CV operations, or drafting endpoints.

#### Scenario: Unauthenticated visitor opens the app
- **WHEN** a visitor without a valid session navigates to the application root or any protected view
- **THEN** the system presents the login and signup screen without exposing any user profile, CV, or job lead state

#### Scenario: Unauthenticated API request
- **WHEN** a client sends a request without a valid session to any user-scoped API endpoint
- **THEN** the system responds with HTTP `401` and returns no protected data

### Requirement: Supported sign-in and registration methods
The system SHALL support account creation and sign-in through both email/password credentials and Google OAuth, without requiring outbound email delivery for initial account access.

#### Scenario: Successful email and password registration
- **WHEN** a new user submits a valid email, password, and bot-verification token on signup
- **THEN** the system creates the account, establishes a valid session, and routes the user to onboarding

#### Scenario: Duplicate email registration rejected
- **WHEN** a user attempts to register with an email address that already exists
- **THEN** the system rejects the registration with a clear validation error and does not overwrite the existing account

#### Scenario: Google OAuth sign-in
- **WHEN** a user completes Google OAuth sign-in
- **THEN** the system establishes a valid session for the matched or newly created account and routes onboarded users to the Feed or new users to onboarding

#### Scenario: Invalid credentials rejected
- **WHEN** a user attempts email/password sign-in with an incorrect password
- **THEN** the system rejects the attempt with HTTP `401` and does not create a session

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

### Requirement: Session isolation and sign-out
The system SHALL isolate every user-scoped read and write strictly to the authenticated session owner and revoke the session on sign-out.

#### Scenario: Cross-user resource access blocked
- **WHEN** User A requests or modifies a profile, CV, lead state, or draft belonging to User B
- **THEN** the system responds with HTTP `403` or `404` and leaves User B's data unchanged

#### Scenario: User signs out
- **WHEN** an authenticated user triggers sign-out
- **THEN** the system invalidates the active session and redirects to the login screen

### Requirement: Self-serve account deletion
The system SHALL let an authenticated user permanently delete their account, purge all personal records and stored CV files belonging to that user, and clear the browser session cookie.

#### Scenario: User confirms account deletion
- **WHEN** an authenticated user confirms permanent account deletion
- **THEN** the system deletes the user's authentication records, sessions, profile, lead states, per-user scores, AI usage counters, and stored CV file, emits cookie-clearing headers to remove the stale session cookie, and leaves shared job posts and other users unaffected

### Requirement: Persistent rate limiting on auth and token-protected routes
The system SHALL enforce persistent, IP-aware rate limits across edge isolates on credential sign-in, sign-up, and bearer-token endpoints using the trusted client IP header.

#### Scenario: Repeated failed sign-in attempts exceed threshold
- **WHEN** a single client IP sends more email sign-in attempts than the configured window allows
- **THEN** the system rejects excess requests with HTTP `429` using persistent storage shared across worker isolates rather than isolate-local memory

#### Scenario: Repeated unauthorized token attempts throttled
- **WHEN** a client IP repeatedly submits unauthorized bearer tokens to admin or ingest endpoints beyond the configured threshold
- **THEN** the system throttles excess attempts with HTTP `429` without revealing whether the endpoint secret is valid
