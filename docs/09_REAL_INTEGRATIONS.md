# 09. Real integrations: Google Calendar, Gmail and the LLM

Verify scope names, quotas and behaviours against Google's current documentation before building each task. This document records the design and the facts that shape it.

## Adapter architecture
`WorkspaceAdapter` (calendar and mail) has two implementations with an identical contract test suite: `SandboxAdapter` (seeded data via our MCP servers) and `GoogleAdapter` (Google APIs, exposed to the orchestrator through our MCP servers). Nothing above the adapter knows which one is active. Switching mode needs an explicit confirmation and never mixes data between modes.

## OAuth setup
- Create a Google Cloud project, enable the Calendar and Gmail APIs, configure the consent screen as **External**, and add yourself as a test user.
- **Refresh tokens expire after 7 days while the app is in Testing.** Google documents that test-user authorisations expire seven days after consent. Options: (a) publish the app to *In production* without verification (fine for personal use; shows an unverified-app warning; capped at 100 users); (b) stay in Testing and reconnect weekly; (c) use a Workspace Internal app. Whatever you choose, handle `invalid_grant` gracefully (F4, F5).
- Request offline access and `prompt=consent` so Google returns a refresh token. There is a limit on refresh tokens per account per client, so store and reuse them.
- Flow: authorisation code with `state` and PKCE, loopback redirect `http://localhost:8000/api/auth/google/callback`. Validate `state` server-side. Add each deployed host as a redirect URI later (J8).
- **Scopes, least privilege and incremental:** start with read-only (Calendar events read, Gmail read). Ask for write scopes only when the user opts in to merging patches. Most Gmail read and compose scopes are *restricted* and Calendar scopes are *sensitive*; a public app would need Google verification, a personal self-hosted install does not. Prefer drafts-based sending (`drafts.send`) over broader send or modify scopes where the method allows it, and check each method's accepted scopes in the reference.
- Token vault: encrypt refresh tokens (Fernet or similar) with a master key from the environment or OS keyring. Never log tokens. Disconnect revokes the token at Google and deletes it locally.

## Calendar sync
- Full sync: `events.list` with `singleEvents=true` (expands recurring events) inside a configurable window; store `nextSyncToken`, which appears only on the last page.
- Incremental sync: use the `syncToken`. Sync tokens are not compatible with most request filters, so apply the time window client-side after syncing.
- A **410 Gone** response means the token is invalid: clear the local calendar cache and run a full sync.
- Handle: all-day events, `status` (confirmed, tentative, cancelled), `transparency` (opaque or transparent), attendee `responseStatus` (ignore declined), multiple calendars, read-only shared calendars, birthday and holiday calendars, working-location events.
- Writes: tag every event we create with `extendedProperties.private` (`lifelint=1`, `patch_id`, `action_id`, `linked_fact_id`). Updates and deletes use the etag precondition so concurrent edits are detected. Use `sendUpdates=none`; never notify attendees without explicit approval (policy P10). Only modify or delete events we created, unless the user explicitly approves a specific change (policy P9). Store the previous start and end for move compensation.

## Gmail sync
- Full sync: `messages.list` with a bounded query (recent window, inbox and sent, exclude promotions and social categories), then batched `messages.get` with `format=full`; store the latest `historyId`.
- Partial sync: `history.list` from the stored `startHistoryId`. History records are typically kept for at least a week but can be much shorter, and an out-of-range id returns **404**: fall back to a full sync. Therefore scans must run at least weekly (H5).
- Parse MIME carefully: multipart alternatives, charsets, inline parts, attachment metadata only (never attachment content). Convert HTML to text, strip quoted replies and signatures, drop tracking pixels.
- Skip bulk mail before any LLM call using `List-Unsubscribe`, `Precedence`, category labels and sender heuristics.
- Drafts: create with `threadId`, `In-Reply-To` and `References` so replies thread correctly. Sending is `drafts.send` and only happens from the settle queue after approval. Gmail cannot unsend, so **undo is local**: hold the draft during the settle window, then send; cancel means delete the draft. If the app was down at send time, never send late silently; ask again (E5).
- Quotas and errors: batch, backoff with jitter on 429, rate-limit 403 and 5xx, and respect per-user quota. Resumable jobs store their progress.

## LLM data handling
- Only message text that passes the filters leaves the machine, and only to the configured provider. The first-run consent screen says so (I4).
- Before any call: redact OTPs, card numbers, phone numbers, long digit sequences; skip denied senders and labels; skip bulk mail.
- Dates are resolved by deterministic code from the message's sent time and your timezone; the model returns the phrase, not the final date.
- Modes: `live` (hosted model), `local` (local model via a provider interface), `local-only heuristics` (no LLM). Cost cap per scan. Log token counts, never content.
- Stored data: extracted facts, a short source quote (at most 160 characters) and message metadata. Message bodies are encrypted at rest and purged after a retention period you set.

## Testing against reality
- Recorded-response tests with sanitised fixtures (respx) for every Google call.
- `scripts/seed_google_test_account` populates a dedicated test Google account with the sandbox week, so live tests never touch personal data.
- Live smoke tests are opt-in (`LIVE_TESTS=1`) and never run in CI by default.

## Failure modes to design for
Expired or revoked tokens; scope downgrade; clock skew; deleted or moved events between scan and merge; edited events (etag mismatch); delivery failure; partially applied patches (journal recovery); Google outage (circuit breaker); very large mailboxes (window and caps); timezone changes while travelling.
