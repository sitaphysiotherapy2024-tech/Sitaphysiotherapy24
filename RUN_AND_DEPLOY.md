# Sita Physiotherapy Clinic staging runbook

Phase 7D is a local candidate. **NO-GO pending approval and live gates.** See [remediation and tests](PHASE_7D_REMEDIATION.md). Do not follow deployment commands in historical reports.

## Application and sign-in

Use HTTPS on sitaphysio-stage.pages.dev. The public site at / has no staff links. The following paths are private entry points in the sense that they are distributed directly. Anyone may discover a URL. Authorization runs on the server.

| Path | Use |
| --- | --- |
| /super-admin/setup/ | Available only during an eligible setup window. Requires the private invitation to submit. |
| /super-admin/login/ | Owner username and password, Show/Hide. Setup link only during an open window. |
| /doctor/login/ | Doctor or Staff. The server verifies each choice. |
| /staff-login/ | Staff only |
| /clinic/ | Authenticated workspace with assigned tabs. Expired direct visits redirect to Staff login. Use the assigned URL to re-enter. |

After setup, sign in at the Super Admin URL. In Super Admin use Add User. Enter name, email, mobile, Doctor or Staff, username or Generate Username, permitted modules and status. Choose at least one module for active access. Optional Staff login for a Doctor requires at least one Staff-eligible grant. It uses the intersection of assigned modules with the Staff ceiling. A separate Staff password is unnecessary.

Create User generates a temporary password on the server for an active account. Generate Password also offers to create the active account after confirmation. Disabled accounts have no password. Use a private, verified channel to give the intended user the URL and username and securely transfer the temporary password. The modal clears on dismissal, departure or after two minutes. No password lookup or redelivery. Never take screenshots, record HTTP bodies or store the handoff in chat, email, tickets or Sheets. If lost, issue a reset.

The temporary password expires in 24 hours. First login grants at most ten minutes to choose a different password, then requires fresh sign-in. Normal sessions last eight hours. Sign out on shared devices. Reset Password replaces a credential, Disable User removes it and Enable User issues a fresh one. Edit Permissions updates role, optional Staff access and grants. These operations revoke prior sessions. Reload the list after a version conflict. Disabled accounts with empty grants need permitted modules before enabling.

## Required bindings

| Type | Name | Purpose |
| --- | --- | --- |
| D1 | DB | sita-clinic-staging-db, 07d6450f-5896-4373-83b7-92bb106df0f6 |
| Plain variable | GOOGLE_SHEET_ID | Existing staging directory ID retained only to reject it as an export target |
| Encrypted | SESSION_SECRET | Existing independent high-entropy HMAC key |
| Encrypted | PASSWORD_PEPPER | Independent random secret held in owner vault. Both keys must be different and at least 32 characters. |
| Encrypted | GOOGLE_SERVICE_ACCOUNT_EMAIL | sita-clinic-staging@sita-clinic-staging.iam.gserviceaccount.com |
| Encrypted | GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY | Matching PKCS#8 PEM. Use the existing authorized staging key only. |
| Encrypted | PATIENT_SHEET_CLINIC_ID | 6e2effdb-33bd-4a4f-a6ec-64dfeace8061 |
| Encrypted | PATIENT_SHEET_ID | ID of the approved dedicated staging patient file, never a directory or production ID |

Phase 7C reported PASSWORD_PEPPER and the two PATIENT_ bindings missing. Recheck privately. Do not use local production values. Preserve the old GOOGLE_APPS_SCRIPT_URL and encrypted OTP_SECRET and CLINIC_SHARED_SECRET for rollback outside the candidate. ADMIN_SETUP_SECRET is unused. No remote secret removal or rotation is part of this procedure.

## Google Sheets controls

Proposed restricted file name **Sita_Clinic_Patients_Staging**. The binding selects the file by ID, so the title is descriptive. Use the exact worksheet **Patients** with A1 through K1 in this order.

```text
UUID | Patient ID | Mobile | Name | Age | Gender | Address | Start date | Created | Updated | Archived
```

These are separate cells. Owner approval of this field set, destination and access list is required before binding. Keep general access Restricted, grant the service account Editor on this dedicated file, and limit human access to the owner and approved viewers. Verify Sheets API access in sita-clinic-staging. Do not share with other staff by default. No scripts, second writer, manual sorting, row changes, filters that reorder the range, formulas or manual corrections during operation. Use adequate preallocated rows, plain cells and a separate view for analysis. Stop export before any repair. Never copy real patient data into staging.

D1 commits first. Pending rows survive errors. Open Super Admin → Patient Spreadsheet Synchronization to inspect status and retry up to three due jobs per request. Retry after the displayed delay until drained. There is no background scheduler. Investigate HEADER, DUPLICATE, INVALID_UUID, MOBILE and ROW_CHANGED before retry. For UNCONFIRMED check the UUID and destination privately before any manual action. Never append on timeout. D1 edits enqueue new revisions. Archive writes an Archived timestamp. No hard delete or historical bulk export is performed. Existing pre-0007 patients require a separately approved backfill if wanted.

## Release checklist for a future approved window

All commands below are operator instructions. Each remote action requires prior authorization. Run PowerShell from D:/SitaPhysiotherapyClinic on staging. Do not use a generic migrations apply against the root configuration during rollout. It includes destructive cleanup.

1. Review the exact diff, resolve live CPU feasibility with a separately authorized isolated synthetic benchmark on the same Free plan, and obtain approval for the change set, bindings, maintenance, database writes and deployment. Confirm only staging Git integration can publish the candidate. Keep automated publication paused until the database is ready. No production bindings or preview traffic to this D1.
2. Run local checks and generate the restricted migration package.

```powershell
git branch --show-current
npm.cmd test
npm.cmd run validate:staging
npm.cmd run build:staging
npm.cmd run validate:assets
git diff --check
$cfg = node scripts/prepare-staging-migrations.js
if ($LASTEXITCODE -ne 0 -or !$cfg) { throw "Package failed" }
$wrangler = ".\node_modules\.bin\wrangler.cmd"
$db = "sita-clinic-staging-db"
Get-ChildItem (Join-Path (Split-Path $cfg) migrations)
& $wrangler pages deployment list --project-name sitaphysio-stage
& $wrangler d1 info $db --config $cfg
& $wrangler d1 migrations list $db --remote --config $cfg
```

3. Verify UUID, branch, aliases and active commit. Expect exactly 0007 and 0008 pending in the restricted package. Confirm one eligible active admin, no overrides and either no clinics/memberships or the exact target linkage. Compare aggregate counts across all business and audit tables. Check mobile collisions without outputting numbers. Stop on drift, malformed legacy mobiles, foreign key errors or unexpected pending files. Block staff traffic and writes including cached deployments, drain requests, record the current deployment, bindings and a [D1 recovery bookmark](https://developers.cloudflare.com/d1/reference/time-travel/). Export an access-controlled backup to encrypted storage outside the repository. Verify its integrity and isolated restoration before proceeding. Do not expose records or session material.

```powershell
& $wrangler d1 execute $db --remote --config $cfg --command "SELECT count(*) FROM staff_members WHERE active=1 AND role='admin'; SELECT count(*) FROM staff_access_overrides; SELECT count(*) FROM clinics; SELECT count(*) FROM clinic_staff; SELECT count(*) FROM patients; PRAGMA foreign_key_check;"
& $wrangler d1 execute $db --remote --config $cfg --command "SELECT count(*) FROM (SELECT clinic_id,substr(phone_normalized,-10) FROM patients WHERE archived_at IS NULL AND phone_normalized IS NOT NULL GROUP BY 1,2 HAVING count(*)>1);"
& $wrangler d1 time-travel info $db --config $cfg
if (!$env:SITA_ENCRYPTED_BACKUP_FILE) { throw "Specify a new private backup path" }
if (Test-Path -LiteralPath $env:SITA_ENCRYPTED_BACKUP_FILE) { throw "Choose a new backup file" }
& $wrangler d1 export $db --remote --config $cfg --output $env:SITA_ENCRYPTED_BACKUP_FILE
```

4. Under maintenance, confirm the migration prompt contains only 0007 and 0008. Stop on any error and inspect before proceeding. Apply the reviewed idempotent seed, then require exactly one matching link and zero integrity violations. Compare counts again.

```powershell
& $wrangler d1 migrations apply $db --remote --config $cfg
& $wrangler d1 execute $db --remote --config $cfg --file scripts/initialize-staging.sql
& $wrangler d1 execute $db --remote --config $cfg --command "SELECT count(*) FROM clinic_staff c JOIN clinics k USING(clinic_id) JOIN staff_members m USING(email) WHERE c.active=1 AND m.active=1 AND c.role=m.role AND m.role='admin' AND k.archived_at IS NULL AND k.name='Sita Physiotherapy Clinic - Staging' AND k.clinic_id='6e2effdb-33bd-4a4f-a6ec-64dfeace8061'; SELECT count(*) FROM password_sessions; PRAGMA foreign_key_check; PRAGMA integrity_check;"
```

5. Confirm approved staging bindings privately in Pages. After separate commit, push and deployment approval publish only the reviewed staging SHA through the sitaphysio-stage Git integration with npm run build:staging and dist. Verify the served SHA, Functions routes, no access from historical aliases and no accepted old sessions. Remain in maintenance.
6. Issue the owner invitation as below. Test owner enrollment and recovery, role boundaries, patient save and retry using synthetic records only. Inspect real invocation CPU and failed requests for setup, login, create, reset and change. Stop on quota errors. Reopen only on owner acceptance.
7. After an observation period, new verified backup, legacy deployment retirement and **separate destructive approval**, inspect pending migrations again with wrangler.staging.jsonc. Only if 0009 is the sole pending file use the following during another freeze.

```powershell
& $wrangler d1 migrations list $db --remote --config wrangler.staging.jsonc
& $wrangler d1 migrations apply $db --remote --config wrangler.staging.jsonc
& $wrangler d1 execute $db --remote --config wrangler.staging.jsonc --command "PRAGMA foreign_key_check; PRAGMA integrity_check;"
```

Repeat all count, access and session checks before opening. Do not delete rollback secrets.

## Owner enrollment and recovery

Use a private terminal, secure the ignored secrets directory with owner-only OS permissions and exclude it from sync and backups. Windows file modes alone cannot ensure private ACLs. Verify the existing administrator identity independently. Generate a fresh uniformly random 43-character base64url value in the owner's password manager. Never put it on a command line. The offline helper reads hidden input and refuses to overwrite an existing file.

```powershell
node scripts/owner-access.js issue
& $wrangler d1 execute $db --remote --config $cfg --file secrets/issue.sql
```

Only execute freshly generated SQL after approval, within five minutes for issuance. Stop if generation fails. Require one setup_issued audit event for this operation. An outstanding invitation must expire before replacement. Within 30 minutes open /super-admin/setup/ and provide full name, matching existing email, mobile, username, password twice and private invitation. The owner redirects to /super-admin/login/. Verify owner_registered, one account, one matching membership and closed setup. Remove local digest files securely after authorized use. No additional admin registration.

For owner recovery require independent proof of ownership and authorized Cloudflare D1 and vault access. Under maintenance obtain the single current version with the following query. Supply a fresh private 43-character temporary password and existing pepper at the hidden prompts. Replace VERSION with that positive integer.

```powershell
& $wrangler d1 execute $db --remote --config $cfg --command "SELECT version FROM staff_accounts JOIN staff_members USING(email) WHERE role='admin' AND active=1;"
node scripts/owner-access.js recover VERSION
& $wrangler d1 execute $db --remote --config $cfg --file secrets/recover.sql
```

Require a version increment, previous sessions revoked and an owner_recovery event. Use the Super Admin page within 30 minutes and change immediately. If the pepper is lost, stop for a separate credential recovery plan. No public bypass.

## Rollback

Freeze all traffic and export retries. Preserve a second recovery point and account for every new write, including queued jobs and externally completed rows. Prefer a forward fix. A Pages rollback alone cannot restore removed schema or safely restore authentication. With explicit restore approval, reconcile post-bookmark writes, restore the matching D1 point and previous staging build and bindings in isolation, invalidate all restored sessions, invitations and legacy challenges before reopening, and rerun integrity, identity and access checks. Reconcile the spreadsheet by UUID separately. D1 recovery does not reverse external writes. Never restore over newer records without a reviewed reconciliation plan.
