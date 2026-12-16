> Historical assessment only. Phase 7D supersedes all operational instructions below. Use RUN_AND_DEPLOY.md for staging.

# Phase 7C | Staff portal release assessment

**NO-GO for migration or deployment as of 16 December 2026.** The local data upgrade rehearsal passed. The live clinic is uninitialized, the password configuration is incomplete and the release has unresolved authorization, recovery and synchronization risks. This report records proposed future steps. No remote change was made.

## 1. Architecture and scope

Reviewed the staging working tree on b2fd3ac93949d042e86078eaa5f20849ce790395, including tracked changes and untracked files. The running deployment is different. Neither the branch tip alone nor the old API PDF describes this candidate. The public site stays at /, registration and sign-in at /staff-login/, and the workspace at /clinic/. Cloudflare Pages Functions handle JSON requests. Middleware resolves a signed-in D1 account, checks active membership and module grants, and routes requests to role-aware handlers. The previous Google staff directory no longer determines access. Staff status must now be managed in D1 through Super Admin. D1 holds clinical records and durable export work. Google Sheets receives patient details independently of authentication.

The existing directory and cache helpers remain in source but are outside the password login path. The old API request and verify routes return 404 through middleware. The previous OTP and membership handlers have been removed locally. The staff UI has no patient persistence in localStorage, sessionStorage or IndexedDB. Legacy browser records are not purged by the change. Browser state, downloads, screenshots and user-initiated statement sharing are separate privacy concerns.

## 2. Read-only staging evidence

| Check | Result |
| --- | --- |
| Pages project and canonical deployment | sitaphysio-stage / 187b8386 / staging / b1f15e5029e9429a41465d677b43959e89e2c417 |
| Both deployment binding and D1 metadata | DB / sita-clinic-staging-db / 07d6450f-5896-4373-83b7-92bb106df0f6 |
| Migration ledger | 0001 through 0006. None of the seven new table or trigger names exists. |
| Staff | One active admin, one matching Google Sheets registration event, last sync 2026-12-16 12:39:08 UTC, zero overrides |
| Clinics / memberships / eligible bootstrap admins | 0 / 0 / 0. Proposed ID is unused. |
| Sessions / unexpired / valid pending OTP challenges | 1 / 1 / 0 at inspection time |
| Patients / assessments / plans / therapy sessions | 0 / 0 / 0 / 0 |
| Plan items / visit items / import batches / clinical audits | 0 / 0 / 0 / 0. One staff audit event. |
| Duplicate active mobile groups | 0, with no patients |
| Database health | foreign_keys=1, foreign_key_check empty, quick_check OK |

Inspected the migration ledger, schema names, bindings, aggregates and integrity results. No patient rows, staff identities or credential values were retrieved for the report. Remote confirmation covers current metadata and data counts, not deployed execution of candidate code.

## 3. Risks and disposition

| Severity | Finding | Release action |
| --- | --- | --- |
| High | **Session crossover.** 0007 deletes current sessions once. The old and new applications use the same cookie name, HMAC secret and session table. A still-running old deployment could issue a valid session after the deletion. Once the corresponding account has a digest the new middleware has no authentication-method marker to distinguish that session. An old deployment could also accept password sessions. | Block all old endpoints and historical deployment URLs sharing the binding, drain writes and enforce a separate versioned password session namespace before opening traffic. Include rollback in the isolation plan. |
| High | **Bootstrap and recovery.** ADMIN_SETUP_SECRET is a bearer secret with no expiry or consumption record. First registration is guarded by account existence, not by proof of staff email ownership. Anyone holding the secret before registration can claim the eligible sole admin. There is no reset or administrator recovery route. | Add a short-lived, single-use, identity-bound setup mechanism. Provide a tested, audited owner recovery procedure with session revocation. Require private delivery and remove the temporary binding only under separate approval. |
| High | **Data scope.** Grants authorize shared APIs. A doctor with only a setting tracker can receive notes, pain scores, response, treatments, fees and recorder email. Invoice alone authorizes reading full assessment and plan history. No separate grant is checked for those fields. | Approve a data-level access matrix and narrow response projections or add dedicated reads. Do not represent tab isolation as field-level isolation. |
| High | **Spreadsheet identity and integrity.** The code trusts configured IDs, fixed row positions and updatedRows=1. There is no destination ACL/header check, UUID ownership check or protection against reordered rows. Existing staff sheet access proves nothing about the patient sheet. | Keep export disabled until the destination is approved and verified. Validate header and UUID ownership, fail closed on mismatches and reconcile by stable key. |
| High | **Availability.** No matching membership, missing required secrets, unknown CPU allowance, untracked release dependencies and no verified restore point. | Resolve before cutover. The local workerd PBKDF2 test passed in about 856 ms elapsed. This is not billed CPU or proof the hosting plan can run it. Check the actual plan and benchmark with synthetic data in isolation. |
| Medium | **Token handling.** The privileged staff POST returns the raw invitation once in JSON. Login sets the session cookie. A blanket guarantee of no tokens in responses is false. | If the policy prohibits invitation response bodies, change delivery before release. Allow only the required session cookie, redact request/response bodies and headers in observability, and review retention. |
| Medium | **Invitation and account lifecycle.** Registration and invitation reissue can race. Disabling retains the existing digest and username, so reactivation restores use of the old password. Audit events do not fully capture grant changes or failed sign-ins. | Ensure account ownership before reactivation. Add reset/revoke and access-change audit coverage. |
| Medium | **Rate limits and logout.** Legitimate attempts also consume limits. No global cap, and cleanup runs on each valid attempt without an expiry index. Logout lacks the Origin checks used by other writes. The frontend suppresses logout failures. | Add edge abuse controls, bounded cleanup, consistent CSRF checks and explicit logout failure handling. |
| Medium | **Retry fairness and versioning.** The first five pending rows can starve later jobs. An expired lease or delayed external write can leave an older sheet version. No scheduler, retry age alert or reconciliation. | Introduce fair retries, bounded backoff, version verification and operational alerts. |
| Low | **Configuration checks.** Static validation reads wrangler.jsonc and a production reference. It cannot validate live secrets, sheet permissions or setup expiry. Asset scanning omits the PATIENT_SHEET_CLINIC_ID name. | Extend release checks and update obsolete API documentation. |

No confirmed critical exploit was established. High findings and missing prerequisites are sufficient to stop this rollout.

## 4. Migration and compatibility

- 0001 establishes the staff directory. 0002 adds OTP challenges and staff sessions. 0003 extends challenge state, limits and staff synchronization metadata.
- 0004 creates clinics, memberships, UUID-based patients, assessments, versioned plans, sessions, treatment items, audit events and import records. Composite foreign keys enforce clinic ownership and triggers protect historical plans.
- 0005 adds the clinic-scoped patient creation idempotency index. 0006 adds request counters, staff deny overrides and access auditing.
- 0007 creates staff_accounts, password_limits and patient_exports. Four triggers enqueue writes and prevent new active normalized-phone collisions. No rewrite or drop of existing staff, membership, patient or clinical tables. Its only direct destructive statement is DELETE FROM staff_sessions, intentionally affecting all accounts. OTP challenges remain. It adds no staff, clinic, credentials or historic export backlog. It is a one-time ledger migration, not a rerunnable SQL script.
- The synthetic upgrade compared all prior table contents except staff_sessions before and after applying 0007. It included duplicate legacy numbers, current and expired sessions, an OTP challenge, a patient assessment, plan and visit items, an audit record and memberships. Both SQLite integrity and FK checks passed. Updating a mobile preserved the UUID and linked visits. A later collision was blocked.
- Existing duplicates and missing mobile values are not repaired. The trigger logic permits SQL NULLs where the API requires a valid mobile. Archive releases the mobile. An export row references its patient and may also prevent physical deletion. No hard-delete workflow exists.
- Deploying candidate code before 0007 breaks password and session queries. Leaving old code open after 0007 permits OTP issuance, former Sheets-based authorization and patient writes with new constraints. Old Google-driven administration can conflict with new credentials. Avoid mixed versions and concurrent writes.

## 5. Password and session security

See functions/_shared/password.js, auth.js, patient-api.js, functions/_middleware.js and functions/api/staff.js.

- HMAC-SHA-256 with a domain prefix and PASSWORD_PEPPER precedes PBKDF2-HMAC-SHA-256, 600,000 iterations, 256-bit output and a random 32-byte salt per registration. Base64url digest and salt live in D1. The work factor matches [OWASP PBKDF2 guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html). The custom XOR comparison scans equal-length strings without content-dependent early exit. JavaScript timing is not independently certified. No KDF version field exists. Losing the pepper makes current passwords unverifiable.
- Username is trimmed, lowercased, restricted to 3–48 ASCII letters, digits, dot, underscore and hyphen, with database NOCASE uniqueness. Password length is 15–128 JavaScript UTF-16 units. Whitespace is preserved. No compromised-password screening was observed.
- Login and registration share five-minute counters, eight per normalized username and 30 per connecting IP. Subjects are HMACed. Invalid syntax is rejected before counting. Unknown users still undergo derivation. Unknown, disabled and incorrect-password cases share a generic 401. Registration uses generic 409 for invalid invitation or unavailable username. Status and message tests do not prove indistinguishable timing.
- Random 32-byte session tokens are HMACed for storage, expire after 28,800 seconds and use Path=/, Secure, HttpOnly, SameSite=Strict. No sliding refresh. Middleware checks the account digest, active staff and clinic, membership count and role, deny override and expiry. Access edits and disabling remove stored sessions. Logout targets one session. Password changes and recovery are absent.
- The shared JSON parser checks matching Origin, optional Sec-Fetch-Site, application/json, 32 KiB size and allowed fields. Logout is a separate POST-only handler without that origin guard. Authenticated responses use no-store. The sole app console output found was allowlisted diagnostic metadata. No password or digest response fields were found. Raw ordinary invitation delivery and Set-Cookie are explicit exceptions. Platform logs, proxies and third-party monitoring were not inspected.
- No public handler can choose admin. The staff API rejects edits to all current admin rows, including self-disable. There is no admin removal route. Direct database maintenance, outdated deployments and loss of the only admin credential remain outside that protection. The database has no last-admin invariant.

## 6. Access matrix

The UI filters tabs and checks switchView. Middleware independently checks the URL, method and setting. Role checks inside handlers add protection for staff administration, dashboard, archive, retry, plans and assessments. Several general patient and session handlers rely on the middleware for module checks. The tests exercise middleware with a controlled next handler and handler-level checks separately. They do not certify every live route or URL variant.

| Module | Current effective access |
| --- | --- |
| Add Patients | patientFormView permits demographic creation and individual read/edit. Patients is needed for the standard edit selector. Direct callers with an ID can edit without the Patients tab. |
| Patients | patientsView permits list, detail and per-patient visit history. The doctor role sees additional clinical and financial data. |
| Doctor | doctorView permits the patient list plus assessment and plan reads and creates. Restricted to doctor and admin. |
| Attendance | visitsView permits patient selection, both settings, visit reads, creation and corrections. Staff only send attendance fields on corrections. |
| InClinic | clinicView permits the global session list filtered to Inclinic. |
| HomeVisit | homeView permits the global session list filtered to HomeVisit. |
| Invoice | invoiceView permits patient list, detail, visits and clinical history reads for doctors. No clinical writes from this grant alone. |
| Dashboard | admin only, enforced in middleware and handler. |
| Super Admin | admin only for staff management, archive and export retries. All seven ordinary modules are included. |

The single-module middleware test covers seven grants and no grant across 19 method/path combinations each. Direct unauthorized staff management, Dashboard, archive and retry were denied in the matrix. The staff role cannot select doctor or invoice grants through the API. Staff responses omit address, fees and clinical session fields but still include operational demographics and attendance. No ordinary self-promotion path was found. The overlapping reads above mean unrestricted claims about data isolation are not justified.

## 7. Patient identity and exports

Mobile is first. Name plus 10–15 digits enables a preview. The server accepts common phone punctuation, strips non-digits and derives patientCode as SIT- followed by the remaining digits. The country prefix is retained. A number entered with and without the country prefix produces different IDs. The permanent patientId is a UUID. Mobile changes update the display ID, leave history attached to the UUID and reuse the assigned spreadsheet row. Display IDs reveal a phone number and may be reused after archive. Use the UUID for durable references.

One normalized number per active patient per clinic means a second family member sharing a number receives 409. Do not merge histories or fabricate a number. A shared-contact exception or suffix would require an explicit business decision. No rule was changed. Concurrent synthetic calls returned 201/409 for differently formatted duplicates and 201/200 for same-key retries. The idempotency check compares current values, so replay after edits can return 409. Tests use a single SQLite connection with interleaved requests, not distributed load.

D1 saves the patient and its audit in a batch. Insert and update triggers create or mark one pending job per patient in that same database transaction. Google synchronization is attempted after commit. A failure normally returns sheetSync=pending. A database failure during cleanup or a client timeout may still obscure success. Reuse the same creation key when appropriate. The UI offers manual retry. Authentication does not call Sheets.

The worker claims a 60-second lease and sends a RAW PUT to Patients!A{sheet_row+1}:K{sheet_row+1}. A successful single-row response clears the job only when the lease and patient updated_at still match. A mocked concurrent retry produced just one additional write. This avoids appending duplicates under normal conditions. It cannot guarantee correctness after external reordering, out-of-band edits, restoring an older D1 mapping or a late write after lease expiry. See [Google values.update](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/update).

### Patient spreadsheet configuration

- Suggested spreadsheet title **Sita_Clinic_Patients_Staging**. No spreadsheet title is required by code. Only its ID and exact **Patients** worksheet name matter. Never reuse the staff directory as the patient destination.
- Use one restricted staging-only spreadsheet for the one approved clinic. Reuse the existing staging service account after independently checking its identity. It needs Editor access to the dedicated file and the Sheets API enabled with the spreadsheets scope. Grant no public or link access. Restrict other editors and verify inherited sharing. The current encrypted binding does not establish the principal or target ACL. No Google object or permission was inspected live or changed.
- Reserve row 1 and set A–K exactly as below. Do not rearrange physical rows. Ensure sufficient row capacity, use filter views and protect structural changes. The application does not read the headers. Confirm an empty destination before first use.
- Patient fields include the internal UUID, mobile-derived code, mobile, name, age, gender, address, starting date and three timestamps. Confirm approval for all 11, particularly address and technical identifiers. No diagnosis, assessment, treatment, notes, session list, payment data or staff credentials are serialized. Archive updates the Archived cell and retains the remaining data. There is no spreadsheet erase or retention process. Existing rows are only queued on subsequent updates.

| A | B | C | D | E | F | G | H | I | J | K |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| UUID | Patient ID | Mobile | Name | Age | Gender | Address | Start date | Created | Updated | Archived |

## 8. Staging configuration

The two staging Wrangler files are byte-identical. The production reference uses a different project, D1 and directory ID. Only staging is in scope. Remote deployment and project binding inventories agree. Encrypted presence does not verify value, entropy or correctness.

| Binding | Type and current status | Intended use |
| --- | --- | --- |
| DB | D1, verified | sita-clinic-staging-db, ID 07d6450f-5896-4373-83b7-92bb106df0f6 |
| GOOGLE_SHEET_ID | Plain variable, present, matches staging config | Prior staff directory ID. Retain as the export exclusion guard. |
| SESSION_SECRET | Encrypted, present | HMAC for sessions, limits and invitations. Keep protected for rollback. |
| PASSWORD_PEPPER | Encrypted, missing | Required for password registration and login. Independent high-entropy value. |
| ADMIN_SETUP_SECRET | Encrypted, missing | Temporary first registration bearer. Current check is length at least 32 characters, no time limit. |
| PATIENT_SHEET_ID | Encrypted, missing | Dedicated spreadsheet ID for staging. |
| PATIENT_SHEET_CLINIC_ID | Encrypted, missing | Actual D1 clinic_id. Not the database ID. |
| GOOGLE_SERVICE_ACCOUNT_EMAIL | Encrypted, present | Reuse only after verifying the intended staging principal. |
| GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY | Encrypted, present | Matching PKCS#8 key for Google token exchange. |
| GOOGLE_APPS_SCRIPT_URL | Plain variable, still live | Legacy OTP delivery, absent from candidate staging files. Preserve rollback configuration. |
| CLINIC_SHARED_SECRET, OTP_SECRET | Encrypted, present | Obsolete for candidate. No deletion or rotation authorized. |

Use independent random secrets, at least 32 random bytes encoded as text for the setup secret and pepper. Do not put secrets into source or client variables. Do not use the production .dev.vars for staging. The validator accepts only GOOGLE_SHEET_ID as a plain staging variable. Package build:staging builds the allowlisted dist and validates static staging settings. It does not check migrations, CPU plan, secrets or Google ACL. Pages Git integration may deploy on push, so do not push before cutover authorization.

## 9. Proposed initialization, for separate approval only

Preconditions are the exact verified staging identity, zero clinics and memberships, one verified active synchronized administrator, no deny overrides and no existing password enrollment. Recheck under a maintenance window. Stop on drift. The proposed ID is unused and carries forward the previous initialization proposal. No administrator is inserted into staff_members.

After the approved migration, submit these statements together using a transactional D1 batch. Confirm one change in each on first run. A no-op is not evidence of success. This was rehearsed only in memory, including a repeat and a no-admin case.

```sql
INSERT INTO clinics (clinic_id, name, created_at)
SELECT '6e2effdb-33bd-4a4f-a6ec-64dfeace8061', 'Sita Physiotherapy Clinic - Staging', CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM clinics)
  AND NOT EXISTS (SELECT 1 FROM clinic_staff)
  AND (SELECT count(*) FROM staff_members WHERE active=1 AND role='admin')=1
  AND NOT EXISTS (SELECT 1 FROM staff_access_overrides);

INSERT INTO clinic_staff (clinic_id,email,role,active,created_at,updated_at)
SELECT c.clinic_id,m.email,m.role,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP
FROM clinics c CROSS JOIN staff_members m
WHERE c.clinic_id='6e2effdb-33bd-4a4f-a6ec-64dfeace8061'
  AND c.name='Sita Physiotherapy Clinic - Staging' AND c.archived_at IS NULL
  AND m.role='admin' AND m.active=1
  AND (SELECT count(*) FROM clinics)=1
  AND (SELECT count(*) FROM staff_members WHERE active=1 AND role='admin')=1
  AND NOT EXISTS (SELECT 1 FROM staff_access_overrides)
  AND NOT EXISTS (SELECT 1 FROM clinic_staff);
```

Verify exactly one clinic and one active matching admin membership, zero overrides and an empty foreign_key_check. Set PATIENT_SHEET_CLINIC_ID to the confirmed clinic ID, proposed above as 6e2effdb-33bd-4a4f-a6ec-64dfeace8061. Never use this SQL against a changed or populated clinic environment without fresh review.

The current bootstrap UI is /staff-login/ → Register with an invitation. The approved owner enters the private setup value, chooses a unique username and a 15–128 character password, then signs in. The SQL guard requires exactly one active administrator, one active membership with matching role in an unarchived clinic, no override, no account row for this administrator and no enrolled admin anywhere. It creates one password account without creating staff. Verify /api/me, Dashboard and Super Admin, then retire the temporary binding through a separately authorized action and verify it cannot be reused. Do not open registration publicly during setup.

Ordinary staff invitations use 32 random bytes, HMAC storage, 24-hour expiry, and an atomic update requiring an unused account. A successful redemption clears the stored invitation. The setup secret has no such expiry. Expiry and recovery should be fixed before rollout. See [OWASP token guidance](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html).

## 10. Proposed release sequence and rollback

All remote changes in this section are deferred. Each approval must cover its actual scope. The release requires a new review after remediation.

1. Fix or explicitly disposition the release risks. Define field-level permissions, account recovery, invitation delivery, expiring bootstrap, session separation, sheet integrity checks, eligible CPU plan and export operations. Review the complete candidate including the untracked migration, modules, password code, auth handlers, patient export helper, retry handler and test. Capture the reviewed revision after separate commit approval. Run all checks on that exact candidate. Do not let a Git push start an early deployment.
2. Confirm sitaphysio-stage canonical deployment, branch, custom domains, old preview access, D1 name, ID and DB binding. Verify synthetic-only test scope, secret binding names and Google destination permissions. Authorize and provision missing configuration separately. Keep legacy settings available for rollback. Plan credential isolation from any surviving deployment.
3. Restrict traffic on all staging URLs with D1 access, including historical aliases. Drain in-flight requests, block OTP issuance and freeze writes. Recheck counts, admin identity, pending codes and sessions, foreign keys and migration ledger. Capture the current Pages deployment ID, approved bindings inventory and a D1 Time Travel bookmark. Verify the bookmark is available and in retention. Test recovery in isolation before relying on it. Do not export sensitive data to this workspace. No backup or restore was performed during this review.
4. Only after database authorization, use the staging config to list migrations and verify only the reviewed 0007 is pending. Apply only that migration. The following are operator commands for the future maintenance window.

```powershell
npx wrangler d1 migrations list sita-clinic-staging-db --remote --config wrangler.staging.jsonc
npx wrangler d1 time-travel info sita-clinic-staging-db --config wrangler.staging.jsonc
npx wrangler d1 migrations apply sita-clinic-staging-db --remote --config wrangler.staging.jsonc
```

5. Before reopening access, confirm 0007 appears once, all three tables and four triggers exist, former sessions are zero, business counts are unchanged and integrity checks pass. Apply the separately approved staging clinic batch above and verify membership. Stop if counts differ.
6. With separate deployment approval, deploy the exact reviewed staging revision through the configured Pages workflow. Verify the canonical commit, D1 and secret bindings and ensure old code cannot issue or reuse sessions. Keep maintenance restrictions in place. Bootstrap the owner, verify the temporary credential is retired and exercise the recovery procedure.
7. Owner manual acceptance uses synthetic fixtures only. Check public navigation, signed-out redirects, retired OTP routes, login failure and expiration, cookie settings, role changes and session invalidation, each tab and corresponding direct API denial, shared number conflicts, one-row create/edit/archive, outage and retry, and exact allowed spreadsheet fields. Verify login works while Sheets is unavailable. Check CPU use, 401/403/429/503 rates, export backlog and audit completeness without logging credentials or patient details.
8. Open staging only after acceptance. If a gate fails, keep traffic restricted. Disable export writes first. Preserve failure evidence and compare post-window writes. Prefer a forward fix when new data exists. A Pages rollback alone does not undo D1, session trust or Google writes. Restore a prior Pages revision only with a compatible authorization model and separately approved configuration.
9. For a database rollback with explicit owner approval, freeze traffic, retain the post-change recovery point, reconcile new writes and restore the verified pre-change bookmark through D1 Time Travel. A restore can lose later records and resurrect old sessions or pending OTPs. Invalidate those under authorization before access resumes. Compare ledger, row counts, integrity, role and membership state to the baseline. Reconcile the separate spreadsheet by UUID before restarting export. Never drop clinical tables as a rollback shortcut.

References: [D1 Time Travel and plan retention](https://developers.cloudflare.com/d1/reference/time-travel/), [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/), [D1 CLI](https://developers.cloudflare.com/d1/cli-commands/), [Pages rollback scope](https://developers.cloudflare.com/pages/configuration/rollbacks/), [Workers CPU limits](https://developers.cloudflare.com/workers/platform/limits/), [Pages Functions pricing](https://developers.cloudflare.com/pages/functions/pricing/).

## 11. QA record and changes

| Check | Result |
| --- | --- |
| npm test | 49 passed, 0 failed, 0 skipped, 0 cancelled |
| npm run validate:staging | Passed |
| npm run build:staging | Passed |
| npm run validate:assets | Passed, 15 allowlisted assets and 16 required function files |
| git diff --check | Passed for tracked changes |
| node --check | 43 source, script and test files passed |
| Local synthetic SQL and workerd | Populated upgrade, repeated clinic seed and PBKDF2 primitive passed. No cloud performance claim. |

The previous tests included non-OTP checks for protected-page redirects, expiry, no-store headers, staff administration, revocation and stale directory handling. OTP delivery, redirect protection for Apps Script and Sheet refresh tests apply only to the old model. The replacement suite retains staff deactivation and role checks. This assessment added seven tests and strengthened the patient export test.

- tests/auth.test.js adds five tests for origin and input checks, expiry, no-store, account restrictions, protected redirects, admin protection, single-use and expiring invitations, salts, normalized usernames, generic failures and the middleware matrix.
- tests/patient-schema.test.js adds the populated 0006 to 0007 rehearsal.
- tests/patient-export.test.js adds concurrent registration and strengthens retry, payload, mobile edit and row reuse checks.
- PHASE_7C_READINESS.md is this report. Build output was regenerated. No runtime, migration, business policy or production configuration was changed in this phase.

Remaining coverage gaps include actual D1 migration execution, real deployment CPU limits, operational recovery, timing analysis, end-to-end ACL verification, reordered sheet rows, expired leases, legacy deployment coexistence, audit completeness and human acceptance. No browser automation, remote write, secret change, Google operation, commit, push or deployment was performed.
