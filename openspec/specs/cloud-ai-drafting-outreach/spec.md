# Cloud AI Drafting & Outreach Specification

## Purpose

Provides personalized DM and email drafting powered by free-tier cloud AI with per-user daily quotas, deterministic fallback, optional user-supplied API keys, and web-native human-in-the-loop outreach actions.

## Requirements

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
- **THEN** the system validates warnings (missing CV link, non-DM preferred channel, experience stretch) and blocks accidental inclusion of unverified contact facts such as phone numbers not approved by the user

### Requirement: Optional user-supplied AI API key
The system SHALL allow an authenticated user to configure an optional OpenAI-compatible API endpoint, model, and API key so they can bypass platform daily AI limits using their own provider quota.

#### Scenario: User saves BYOK AI settings
- **WHEN** a user saves a valid HTTPS API URL, model name, and API key in Settings
- **THEN** the system routes that user's AI draft and parse requests through their configured endpoint without exposing the stored key back in plaintext API responses or affecting other users

#### Scenario: Invalid BYOK endpoint rejected
- **WHEN** a user enters a non-HTTP/HTTPS URL or clears required fields while enabling BYOK
- **THEN** the system rejects the save with validation errors and retains the previous working configuration

### Requirement: Web-native human-in-the-loop outreach
The system SHALL provide copyable DM and email drafts, direct profile links, and Gmail compose links in cloud mode while hiding local-only browser pre-fill controls and never auto-sending messages.

#### Scenario: User applies via Easy Apply in cloud mode
- **WHEN** a user opens Easy Apply on a lead in the hosted web app
- **THEN** the UI shows 1-click copy for DM and email drafts, an outbound link to the original Threads/Instagram profile or Gmail compose tab, and hides the local headed-browser DM pre-fill action

#### Scenario: Outreach never auto-sends
- **WHEN** a user copies a draft or opens a profile or email compose link
- **THEN** the system never transmits any DM or email automatically and leaves final review and sending to the user
