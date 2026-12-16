# Phase 7D local remediation and readiness

**NO-GO for publication.** Review the [release runbook](RUN_AND_DEPLOY.md) for explicit commands, setup and recovery, environment, handoff, Sheet headers, approvals and rollback. Staging branch only. No remote changes or browser automation.

## Architecture

The existing homepage stays public. Direct entry points are /super-admin/setup/, /super-admin/login/, /doctor/login/, /staff-login/ and /clinic/. Shared responsive login code submits same-origin JSON to POST /api/auth/{setup,admin,doctor,staff,change,logout}. GET /api/auth/setup reports only whether setup is open. No unauthenticated username lookup. The shared clinic shell consumes /api/me. Every protected request goes through Pages middleware, current D1 identity, version, membership and role checks. The patient API additionally checks the requested operation and scopes queries by clinic. Account management uses /api/staff. Portal audit shows the latest 100 events. Existing clinical and staff audit tables are preserved.

The owner retains role admin. Only a matching, sole eligible existing administrator with one active clinic link can redeem an invitation. The D1 batch conditionally inserts an account, consumes the singleton, updates the existing name and records the event. A unique normalized username, email key and guarded insertion serialize competing requests. The owner helper requires a high-entropy value from an owner-controlled password manager. Its length and alphabet checks cannot measure entropy. The temporary setup link is visible during an eligible window to anyone who visits the admin page. Possession of the private invitation and matching identity are required to complete setup.

| Module | Super Admin | Doctor | Staff |
| --- | --- | --- | --- |
| Add Patients | Full | Configurable | Configurable |
| Patients | Full | Configurable | Configurable |
| Doctor | Full | Configurable | Denied |
| Attendance | Full | Configurable | Configurable |
| InClinic | Full | Configurable | Configurable |
| HomeVisit | Full | Configurable | Configurable |
| Invoice | Full | Configurable | Denied |
| Dashboard | Full | Denied | Denied |
| Super Admin | Full | Denied | Denied |

Only the owner creates and manages users or archives patients. Add Patients enables registration and demographic updates. Patients supplies the directory and history screen. Staff can enter an address at creation but cannot retrieve or edit it. Doctor controls assessments, treatment plans and clinical fields. Attendance permits session creation and correction, with clinical fields requiring Doctor access. Tracker-only reads require the matching setting. Invoice supplies billing projections and snapshots of all completed charges, with no clinical notes. It does not record payment. Patient selectors use UUID, name, mobile-derived code, start date and active settings. A Doctor using optional Staff login gets the Staff ceiling. The UI builds tabs from server grants. Server checks remain authoritative even with modified HTML.

D1 owns demographics, assessments, diagnosis, plans, therapy and attendance history, charges, issued invoices, audit and export queue. Mobile precedes name and the SIT- preview, age, gender, starting date and address. The explicit Save Patient Details action keeps the patient UUID through edits. Indian country prefixes normalize to ten digits. A shared mobile can identify only one active patient per clinic. No suffixes, automatic merges or browser storage of patient history.

## Security disposition

Severity reflects release impact. Local tests cannot attest remote permissions, credentials, live CPU or device rendering.

| Finding | Risk | Local disposition |
| --- | --- | --- |
| SEC-01 | Critical | Isolated password_sessions, HMAC namespace and __Host-sita_portal_v2 cookie. Both transition migrations invalidate legacy rows. Old traffic must be blocked. |
| SEC-02 | High | Single-use SHA-256 digest, 30-minute D1 expiration, eligibility rechecked at claim, tested parallel attempts. |
| SEC-03 | High | Version-guarded offline owner recovery with 30-minute replacement and mandatory change. Admin-only reset for others. Test operator access before rollout. |
| SEC-04 | High | Module ceilings in middleware and API, field projections, restricted write fields, single-clinic checks, owner-only archive, billing-specific endpoint and version revocation. |
| SEC-05 | High | Conditional on exclusive writer. Header and UUID scan, duplicate rejection, moved-row lookup, blank or matching row check, reservation, RAW update, readback and final UUID scan. Missing confirmed identity blocks export. No atomic cross-service transaction. |
| SEC-06 | Release blocker | Work factor preserved. Live CPU unresolved. |
| SEC-07 | High | Random 32-byte temporary credential returned once on successful privileged issue, no retrieval API, no-store responses and timed modal. Operators must keep logs and developer tools free of HTTP bodies. |
| SEC-08 | High | Active identity, account, membership, overrides, matching roles and active clinic checked. Disable clears credential. Enable issues a replacement. Admin changes blocked and database triggers guard active owner. |
| SEC-09 | Medium | Same-origin JSON and Fetch Metadata validation on logout and other writes. Logout deletes session and expires cookie. |
| SEC-10 | High | D1 atomic five-minute counters for username (8), connecting IP (30) and global (180). Generic login failure and dummy derivation for unknown valid usernames. Monitor shared-IP throttling and global denial of service. These limits do not cap all incoming network traffic. |
| SEC-11 | Medium | Durable revisions, 60-second exclusive lease, last-attempt ordering, three due records per manual retry, exponential delay from 30 seconds to one hour. Interrupted writes reconciled by UUID. No background processing. |
| SEC-12 | High | Both staging configurations compared and D1 pinned. Authentication requires distinct keys. Export validates target separation, clinic, service identity and PEM structure independently. Live key validity and destination ACLs remain unverified. |

Passwords use 15–128 Unicode code points, HMAC-SHA-256 pepper preprocessing, independent 32-byte salts and 256-bit PBKDF2-HMAC-SHA256 output with 600,000 iterations. Verification uses a fixed-length XOR loop. Usernames are trimmed lowercase ASCII letters, digits, dot, underscore or hyphen, 3–48 characters. Eight-hour cookies are Secure, HttpOnly, SameSite Strict and host-only. Temporary sessions cannot access clinic modules. Secret tokens are excluded from JSON except the deliberate newly generated temporary password handoff. Sessions travel only in cookies. Google diagnostics use allowlisted reasons.

Local workerd accepted a single derivation in about 842 ms elapsed. Password replacement performs two derivations. [Cloudflare Free CPU limits](https://developers.cloudflare.com/workers/platform/limits/) list 10 ms per invocation and [Pages Functions](https://developers.cloudflare.com/pages/functions/pricing/) use Workers allowances. This timing is wall time on another machine. Treat the cost as a serious feasibility risk. Obtain live CPU measurements before approval. Do not weaken the [password work factor](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) or buy services.

[Google Sheets range updates](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/update) have no cell-value precondition. A manual sort between read and write or an arbitrarily delayed external completion can violate assumptions. Restrict editing, pause writers for maintenance, test with synthetic data and reconcile anomalies before retry. Full-column scans also need representative size and quota validation. No diagnosis, history, passwords or staff details are mapped. Formula-leading strings receive a literal prefix.

## Database and removal inventory

The last Phase 7C observation was staging deployment 187b8386 at b1f15e5029e9429a41465d677b43959e89e2c417, DB 07d6450f-5896-4373-83b7-92bb106df0f6, migrations 0001–0006, one active administrator, no clinic, membership or patients. This is historical evidence. Reconfirm before changes.

- 0001–0007 unchanged in 7D. Pending 0007 clears staff_sessions and introduces login, rate limit and export structures. The legacy application can still mint sessions until access is blocked.
- 0008 adds password session, owner grant, version revocation, portal audit, invoices, export coordination and mobile uniqueness. It clears legacy sessions and old unused invitation fields, normalizes supported prefixes and aborts on conflicting active numbers. No identity merging. The seed links Sita Physiotherapy Clinic - Staging, 6e2effdb-33bd-4a4f-a6ec-64dfeace8061, without inserting staff. Check results because a guarded seed may affect zero rows.
- 0009 requires separate destructive approval. Drops otp_email_request_limits, otp_request_limits, otp_challenges, auth_request_limits and staff_sessions. Their explicit indexes are idx_otp_email_request_limits_time, idx_otp_request_limits_last_requested, idx_otp_challenges_status_expiry, idx_auth_request_limits_window, idx_staff_sessions_email and idx_staff_sessions_expiry. Table-owned autoindexes disappear with the tables. Drops staff_members.last_synced_at and sync_lease_until. No separate OTP triggers identified. Retains password_limits, password_sessions, staff_access_overrides, clinical and access audits. Old staff synchronization and OTP builds are incompatible after cleanup.
- The inherited worktree already removed functions/_shared/apps-script.js, functions/_shared/otp.js, functions/api/auth/request.js, functions/api/auth/verify.js, functions/api/staff/membership.js, tests/auth-hardening.test.js and tests/helpers/fake-d1.js. 7D removed the staff cache and interim generic login and registration handlers. Legacy /api/auth/request, /api/auth/verify, /api/auth/login and /api/auth/register return 404. Staff Google lookup and Apps Script delivery are absent. Historical migrations, the previous assessment, transition tests and untouched production configuration retain historical references.

## Verification

47 Node tests passed with no skips. Tests exercise the owner flow, account creation, primary and secondary roles, wrong roles, revocation, reset, recovery, rate limits, logout, origin validation, session expiry, restricted fields, billing and clinical operations. The local in-memory SQLite rehearsal applied 0001–0006, populated synthetic identities, legacy sessions, challenge, memberships, duplicate mobile fixtures, patients, assessments, plans, treatments, visits and audit. It verified preservation through 0007, corrected a synthetic mobile while retaining the UUID and history and applied 0008 and 0009. Business table snapshots matched, staff counts held, foreign_key_check was empty and integrity_check returned ok. The staging seed was exercised twice. No remote migration or D1 rehearsal was performed.

The mocked Google transport tested a committed PUT followed by a simulated HTTP 503, concurrent retries, no duplicate PUT, moved and missing rows, duplicate UUIDs and formula protection. Live Sheets access was not exercised. Staging configuration, staging build, allowlisted assets (20), Functions bundle (16 expected entries), Node syntax and whitespace checks are required at release.

### Manual acceptance before opening

- On Android, tablet and Windows test narrow and wide layouts, keyboard focus, password visibility, forms, tables, modal dismissal, navigation and public language toggle. Confirm no staff link on the homepage.
- Verify setup closed, open, expired, second browser racing, consumed and closed again. Test the login redirect and independently verify admin membership.
- Create Doctor and Staff, check generated and custom usernames, disabled creation, private handoff, mandatory change, timed expiry, wrong portals, explicit secondary access, edit, reset, revoke, re-enable, logout and back navigation.
- Test each grant alone and combined. Verify direct requests, restricted fields, cross-clinic access, archived records, write rejection and session expiry. Verify audit history and no credentials in logs.
- Use synthetic patient details to check mobile formats, duplicate and shared numbers, edits, history, attendance, trackers, charges, invoice snapshot and archive. Check that storage contains no patient data.
- Check pending saves with Sheets disconnected, unaffected authentication, delayed retry, header mismatch, duplicates and moved rows in an authorized isolated test fixture. Inspect the exact demographic projection.
- Rehearse incident recovery, confirm staging deployment SHA and CPU per operation, check all backup and rollback gates. No automated browser testing was run.

## Source inventory relative to the local Phase 7C baseline

Generated dist and ignored Wrangler working files are excluded. The branch also has inherited uncommitted changes, including the public homepage, 0007 and staging configuration.

### Added

- `PHASE_7D_REMEDIATION.md`
- `clinic/admin.js`
- `doctor/login/index.html`
- `functions/_shared/config.js`
- `functions/_shared/mobile.js`
- `functions/api/auth/[action].js`
- `functions/api/patients/[id]/invoices.js`
- `migrations/0008_access_control.sql`
- `migrations/0009_retire_legacy_auth.sql`
- `scripts/initialize-staging.sql`
- `scripts/owner-access.js`
- `scripts/prepare-staging-migrations.js`
- `super-admin/login/index.html`
- `super-admin/setup/index.html`

### Modified

- `PHASE_7C_READINESS.md`
- `RUN_AND_DEPLOY.md`
- `_headers`
- `clinic/clinic-api.js`
- `clinic/clinic.js`
- `clinic/index.html`
- `css/style.css`
- `functions/_middleware.js`
- `functions/_shared/auth.js`
- `functions/_shared/diagnostics.js`
- `functions/_shared/google-sheet.js`
- `functions/_shared/modules.js`
- `functions/_shared/password.js`
- `functions/_shared/patient-api.js`
- `functions/_shared/patient-export.js`
- `functions/api/auth/logout.js`
- `functions/api/patient-sync.js`
- `functions/api/patients.js`
- `functions/api/patients/[id]/sessions.js`
- `functions/api/sessions.js`
- `functions/api/sessions/[id].js`
- `functions/api/staff.js`
- `js/script.js`
- `scripts/build-assets.js`
- `scripts/validate-assets.js`
- `scripts/validate-staging-config.js`
- `staff-login/index.html`
- `staff-login/login.js`
- `tests/auth.test.js`
- `tests/clinic-reporting.test.js`
- `tests/google-sheet-diagnostics.test.js`
- `tests/helpers/patient-d1.js`
- `tests/patient-api.test.js`
- `tests/patient-export.test.js`
- `tests/patient-schema.test.js`
- `tests/security-headers.test.js`

### Removed

- `functions/_shared/staff-cache.js`
- `functions/api/auth/login.js`
- `functions/api/auth/register.js`
