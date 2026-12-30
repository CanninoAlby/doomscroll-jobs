# Spec Delta

## MODIFIED Requirements

### Requirement: Web-native human-in-the-loop outreach
The system SHALL provide copyable DM and email drafts, direct profile links, and Gmail compose links as the sole outreach flow in the web app and SHALL never auto-send messages.

#### Scenario: User applies via Easy Apply in cloud mode
- **WHEN** a user opens Easy Apply on a lead in the web app
- **THEN** the UI shows 1-click copy for DM and email drafts and outbound links to the original Threads/Instagram profile or Gmail compose tab, with no local headed-browser automation controls

#### Scenario: Outreach never auto-sends
- **WHEN** a user copies a draft or opens a profile or email compose link
- **THEN** the system never transmits any DM or email automatically and leaves final review and sending to the user
