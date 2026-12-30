## MODIFIED Requirements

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
