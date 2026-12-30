# Web Security Headers Specification

## Purpose

Hardens browser rendering, external navigation safety, and runtime telemetry privacy for the hosted web application across static assets and API responses.

## ADDED Requirements

### Requirement: Security headers on SPA and API responses
The system SHALL emit defensive HTTP security headers on both static web responses and API responses to reduce clickjacking, MIME-sniffing, referrer leakage, and script-injection risk.

#### Scenario: Static application HTML requested
- **WHEN** a browser fetches the application shell or static HTML route
- **THEN** the response includes `Content-Security-Policy` (restricting `frame-ancestors 'none'`, `object-src 'none'`, and `base-uri 'self'`, while allowing browser PDF worker execution and configured bot-verification scripts), `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, and `Permissions-Policy`

#### Scenario: API endpoint requested
- **WHEN** any client calls an API endpoint
- **THEN** the response includes `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Strict-Transport-Security`, in addition to `Cache-Control: no-store` on JSON responses

### Requirement: Safe external URL navigation in the UI
The system SHALL validate every external link and window-open target rendered from job posts so that only `http:` and `https:` URLs are navigable, and SHALL open external tabs with `noopener noreferrer`.

#### Scenario: Post contains unsafe URI scheme
- **WHEN** a lead record contains a non-HTTP(S) URI in its thread URL, extracted links, or media URLs
- **THEN** the UI does not render it as an active link or pass it to `window.open`

#### Scenario: Valid external link opened
- **WHEN** a user opens a valid `http:` or `https:` thread, extracted link, or poster URL in a new tab
- **THEN** the anchor or window-open call isolates the new browsing context with `noopener` and `noreferrer`

### Requirement: Observability query-string redaction
The system SHALL redact URL query strings in persisted runtime logs and traces so search terms and authentication callback parameters are not retained verbatim.

#### Scenario: Request carries query parameters
- **WHEN** a request with query parameters (such as search filters or OAuth callback parameters) hits the hosted worker
- **THEN** persisted observability records do not store raw query-string values
