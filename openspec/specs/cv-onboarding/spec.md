# CV Onboarding Specification

## Purpose

Enables newly authenticated users to upload a CV, review an AI-assisted profile extraction, answer a short set of guided questions tailored to computer-based work, and confirm their profile before entering the job feed.

## Requirements

### Requirement: Mandatory onboarding before first Feed access
The system SHALL guide authenticated users who have not completed onboarding to the onboarding wizard before showing the job feed.

#### Scenario: Newly registered user lands in onboarding
- **WHEN** a newly registered user signs in with no completed profile
- **THEN** the system directs the user to the CV upload and Q&A onboarding flow instead of an unconfigured Feed

#### Scenario: Returning onboarded user bypasses onboarding
- **WHEN** an authenticated user with a completed profile signs in
- **THEN** the system opens the Feed directly without repeating onboarding

### Requirement: Client-side CV text extraction and private upload
The system SHALL extract text from uploaded PDF or DOCX CVs in the user's browser, verify uploaded file signatures server-side, and store the original file privately so that only the owning user can retrieve or delete it.

#### Scenario: Valid CV uploaded during onboarding
- **WHEN** an authenticated user uploads a PDF or DOCX CV within the allowed size limit whose file signature matches its declared format
- **THEN** the browser extracts its text locally, submits the extracted text with the file for private storage, and rejects unsupported formats, spoofed file signatures, or oversized files with a clear error message

#### Scenario: Unauthorized CV download attempt
- **WHEN** a different user or unauthenticated visitor attempts to download a stored CV
- **THEN** the system denies access with HTTP `401`, `403`, or `404` and returns no file content

#### Scenario: User deletes stored CV
- **WHEN** an authenticated user clicks Delete CV
- **THEN** the system permanently removes the stored CV file while preserving or letting the user edit their structured profile fields independently

### Requirement: AI-assisted profile pre-fill with manual fallback
The system SHALL generate a structured draft profile from extracted CV text and fall back gracefully to editable manual fields when AI parsing is unavailable or rate-limited.

#### Scenario: Successful CV profile extraction
- **WHEN** extracted CV text is submitted and AI quota is available
- **THEN** the system returns structured draft values for skills, experience, education, languages, headline, links, and factual summary for user review

#### Scenario: AI quota exhausted or parsing fails
- **WHEN** the AI provider fails or the user has exhausted their daily CV-parse quota
- **THEN** the system informs the user clearly and proceeds to the editable Q&A step without discarding the uploaded CV or blocking onboarding

### Requirement: Guided preference questionnaire and factual confirmation
The system SHALL collect 4 to 6 concise preference answers covering computer-based professions and require user confirmation of extracted CV facts before saving the active profile.

#### Scenario: User completes guided questions and confirms
- **WHEN** the user selects target role families/titles, location and preferred work modes (Remote, Hybrid, WFO), seniority level, default draft language (ID, EN, or Auto), optional portfolio/CV link, and confirms the reviewed CV facts
- **THEN** the system saves the validated profile, marks onboarding as complete, triggers initial scoring, and opens the Feed

#### Scenario: User edits extracted facts before saving
- **WHEN** the user changes any AI-extracted skill, experience figure, education value, or summary during review
- **THEN** the system persists the user-edited values and never overwrites them with stale AI output
