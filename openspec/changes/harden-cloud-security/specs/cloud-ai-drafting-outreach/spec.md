## MODIFIED Requirements

### Requirement: Daily per-user AI quota with deterministic fallback
The system SHALL enforce daily per-user usage limits on platform-managed AI operations (CV parsing and DM/email draft rewriting) and fall back to deterministic templates when quota is exhausted or AI fails.

#### Scenario: User generates DM draft within daily quota
- **WHEN** an authenticated user requests an AI-rewritten DM or email draft while under their daily quota
- **THEN** the system generates a factual draft grounded in that user's confirmed profile, preserves required URLs and email addresses, increments the user's daily usage counter, and saves the draft strictly to that user's lead state

#### Scenario: Daily quota exhausted or AI unavailable
- **WHEN** a user reaches their daily platform AI limit or the AI provider returns an error
- **THEN** the system responds gracefully with a clear quota or fallback notice and returns a deterministic template draft using the user's confirmed profile fields

#### Scenario: Draft leak prevention
- **WHEN** an AI-generated draft is returned for display or saving
- **THEN** the system validates warnings (missing CV link, non-DM preferred channel, experience stretch), blocks unapproved phone numbers across Indonesian and common international formats, and rejects drafts that introduce unexpected URLs absent from the source post, base draft, or user profile

### Requirement: Optional user-supplied AI API key
The system SHALL allow an authenticated user to configure an optional OpenAI-compatible API endpoint, model, and API key using a public HTTPS endpoint, encrypted at rest with a dedicated key bound to the owning user.

#### Scenario: User saves BYOK AI settings
- **WHEN** a user saves a valid public HTTPS API URL, model name, and API key in Settings
- **THEN** the system encrypts the key using a dedicated encryption secret (never falling back to the session-signing secret) bound to that user's identity, stores a versioned ciphertext format, routes that user's AI requests with redirects disabled, a strict timeout, and a response size cap, and never returns the key in plaintext

#### Scenario: Invalid BYOK endpoint rejected
- **WHEN** a user submits an `http://` URL, embedded credentials, an IP literal, a loopback/local/reserved hostname, or clears required fields while enabling BYOK
- **THEN** the system rejects the save with validation errors, blocks outbound requests to that target, and retains the previous working configuration

#### Scenario: Encryption secret missing on server
- **WHEN** a user attempts to save or decrypt a BYOK API key while the dedicated encryption secret is not configured
- **THEN** the system fails closed with HTTP `503` instead of falling back to the authentication signing secret
