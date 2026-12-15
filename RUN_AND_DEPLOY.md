# Sita Physiotherapy Clinic: local run and deployment

## Application structure

- `index.html`, `css/`, `js/`, `images/`: public bilingual clinic website.
- `staff-login/`: separate email-code sign-in page.
- `clinic/`: protected clinic workspace and administrator staff controls.
- `functions/`: Cloudflare Pages Functions for OTP, sessions, staff authorization, and Google Sheets access.
- `migrations/`: D1 schema for the staff cache, OTP challenges, and sessions.
- `wrangler.jsonc`: Pages deployment, D1 binding, Google Sheet ID, and the configured Google Apps Script Web App URL.

The Google Sheet is the clinic staff directory. D1 stores hashed OTP challenges, per-email request limits, staff authorization cache entries, and sessions. OTP codes are never written to the Sheet or saved in browser storage. Cloudflare Pages Functions generate OTPs and ask the configured Google Apps Script Web App to send them with `MailApp`.

## No-cost starting setup

The application uses Cloudflare Pages Functions and D1 quotas. Review the current Cloudflare plan and quota details before launch because provider limits can change.

The app uses D1 only for OTP/session security state, not patient records. You can stay on free plans while usage fits the included quotas and move to paid capacity later if traffic grows.

## 1. Create the staff register in Google Drive

1. Create a new Google Sheet named `Sita_Clinic_UserManagement`.
2. Rename the first worksheet to `Users`.
3. Put these headers in row 1, in this order:

   `User_ID | Full_Name | Email | Mobile | Role | Status | Created_Date | Updated_Date`

4. Add the first administrator as row 2. Use the actual administrator email that will sign in. The role must be `admin` and status `Active`. Example:

   `SIT001 | Clinic Administrator | owner@example.com |  | admin | Active | 14-12-2026 | 14-12-2026`

   Replace the example email and dates. Do not use a shared/public link for the sheet.

## 2. Give the Cloudflare Worker access to the Sheet

1. In Google Cloud Console, create or select a project and enable the Google Sheets API.
2. Create a service account and a JSON key. The Worker uses this account only for the specific Sheet shared with it.
3. Open the JSON key locally and copy its `client_email`. Share the Google Sheet with that address as **Editor**. Do not share it publicly.
4. Copy the spreadsheet ID from its URL. It is the part between `/d/` and `/edit`.
5. In `wrangler.jsonc`, set `GOOGLE_SHEET_ID` to that ID.

Google documents direct sharing of a specific Workspace file with a service account; the service account does not need broad Google account access. Keep the downloaded JSON key private and out of Git.

## 3. Configure email OTP delivery

The configured `GOOGLE_APPS_SCRIPT_URL` is the deployed Apps Script Web App endpoint. Keep that URL unchanged unless you intentionally deploy a replacement. The Apps Script must validate the shared secret, recipient address, and six-digit code, then send through `MailApp.sendEmail()` and return JSON with `ok: true` or `success: true` only after delivery succeeds.

Set `CLINIC_SHARED_SECRET` as an encrypted Cloudflare Pages secret and in the Apps Script properties. Use the same randomly generated value in both locations. Never put it in `wrangler.jsonc`, frontend files, or source control. Cloudflare sends `{ "secret", "to", "otp" }` over HTTPS; Apps Script must not log the request body or OTP.

## 4. Configure Cloudflare Pages and D1

Open PowerShell in the repository and sign in to Wrangler:

```powershell
npx wrangler login
npx wrangler pages project create sita-physiotherapy-clinic
```

The project currently has a D1 database binding configured in `wrangler.jsonc`. If that database ID belongs to your Cloudflare account, apply the migrations:

```powershell
npx wrangler d1 migrations apply sita-clinic-auth --remote
```

If the database ID is not in your account, create a D1 database, then replace `database_id` and `database_name` in `wrangler.jsonc` before applying migrations.

Set these as Cloudflare Pages secrets. Wrangler prompts for each value; never commit these values or paste them into source files:

```powershell
npx wrangler pages secret put GOOGLE_SERVICE_ACCOUNT_EMAIL --project-name sita-physiotherapy-clinic
npx wrangler pages secret put GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY --project-name sita-physiotherapy-clinic
npx wrangler pages secret put CLINIC_SHARED_SECRET --project-name sita-physiotherapy-clinic
npx wrangler pages secret put OTP_SECRET --project-name sita-physiotherapy-clinic
npx wrangler pages secret put SESSION_SECRET --project-name sita-physiotherapy-clinic
```

Use a cryptographically random value of at least 32 bytes for each of `CLINIC_SHARED_SECRET`, `OTP_SECRET`, and `SESSION_SECRET`; use different values. The private key value is the PEM `private_key` field from the Google service-account JSON, including its BEGIN/END lines. Do not put any of these secrets in `wrangler.jsonc`.

The existing Cloudflare Access application for `/clinic*` or `/api/*` must be removed or its path rules disabled, because this application now performs its own email OTP flow. Keep the public homepage outside any sign-in rule.

Deploy the site and its Functions:

```powershell
npx wrangler pages deploy . --project-name sita-physiotherapy-clinic
```

## 5. Sign in and register clinic users

1. Open the public homepage and choose **Clinic staff** or **Clinic staff sign in**. Both lead to `/staff-login/`.
2. Enter the administrator email from the `Users` sheet. The Worker checks that the account is active, emails a six-digit code, and accepts at most five verification attempts. Codes expire after 10 minutes; requests are limited to one per email per minute.
3. After signing in, use **Administrator → Manage staff access** to add doctors and clinic staff. The app writes their role and status to the `Users` sheet.
4. Deactivate an account from the same administrator screen. D1 sessions are invalidated and future OTP requests are refused.
5. Verify that an unregistered email receives no code and cannot open `/clinic/`.

Only an administrator can add or deactivate staff through the app. Protect the Sheet itself with Google Drive sharing permissions; people with direct Sheet edit access can change its contents outside the app.

## Staff directory synchronization

Google Sheets remains the source of truth for account status and role. D1 caches each staff entry and synchronizes it at sign-in and at most once every five minutes during authenticated activity, using a D1 lease to avoid duplicate Sheets reads. If Sheets is unavailable, cached authorization is tolerated for up to ten minutes from the last successful sync; after that, protected requests fail closed. A direct Sheet deactivation or role change is therefore applied within the synchronization window rather than being ignored indefinitely. Admin changes through the clinic workspace update both the Sheet and D1 immediately.

## Local preview and authentication testing

To preview only the public homepage without Cloudflare services:

```powershell
py -m http.server 8000
```

Open `http://localhost:8000`. This static preview does not run Functions, Google Sheets access, OTP, or the protected clinic page. To exercise authentication locally:

1. Create an ignored `.dev.vars` file in the repository root. Include `GOOGLE_APPS_SCRIPT_URL` (copy the existing configured URL without changing it), `CLINIC_SHARED_SECRET`, `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`, `OTP_SECRET`, and `SESSION_SECRET`. Use test credentials and keep the file out of Git.
2. Ensure `GOOGLE_SHEET_ID` points to a non-production test Sheet if using real Google services.
3. Apply additive migrations only to Wrangler's local D1: `npx wrangler d1 migrations apply sita-clinic-auth --local`.
4. Start Pages Functions locally with `npx wrangler pages dev .` and open the local staff sign-in page.

Do not use production patient data or production D1 for local tests. The automated test suite can run with `node --experimental-default-type=module --test tests/*.test.js` and does not require provider credentials.

## Current patient-data limitation

Patient and visit records remain in browser local storage, so they do not synchronize between staff devices. The staff sign-in and directory are server-authorized, but this change does not move clinical records to protected server storage or add backups/audit history. Do not treat local browser storage as a shared clinic record system.
