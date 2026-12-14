# Sita Physiotherapy Clinic: local run and deployment

## Application structure

- `index.html`, `css/`, `js/`, `images/`: public bilingual clinic website.
- `staff-login/`: separate email-code sign-in page.
- `clinic/`: protected clinic workspace and administrator staff controls.
- `functions/`: Cloudflare Pages Functions for OTP, sessions, staff authorization, and Google Sheets access.
- `migrations/`: D1 schema for the staff cache, OTP challenges, and sessions.
- `wrangler.jsonc`: Pages deployment, D1 binding, Google Sheet ID, and sender address.

The Google Sheet is the clinic staff directory. D1 stores short-lived hashed OTP challenges and sessions, and mirrors authorized staff for fast checks on every protected page/API request. OTP codes are never written to the Sheet or saved in browser storage. OTP email is sent through Resend.

## No-cost starting setup

You do not need to buy a Cloudflare Workers subscription just to start with this design. Cloudflare currently includes Workers Free, D1 Free, and Pages Functions within daily quotas. D1 Free includes up to 5 million rows read per day, 100,000 rows written per day, and 5 GB total database storage. If a free daily limit is reached, D1 requests fail until the quota resets; Cloudflare does not automatically upgrade the account. Resend Free currently includes 3,000 emails per month with a 100-email daily limit. Check the providers’ pricing pages before launch because plan limits can change.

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

## 3. Configure email OTP

1. Create a Resend account and verify a sender domain you control.
2. Set `OTP_FROM_EMAIL` in `wrangler.jsonc` to a sender on that verified domain, for example `Sita Clinic <signin@yourdomain.in>`.
3. Keep the Resend API key private. The Worker sends codes using Resend’s email API.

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
npx wrangler pages secret put RESEND_API_KEY --project-name sita-physiotherapy-clinic
npx wrangler pages secret put OTP_SECRET --project-name sita-physiotherapy-clinic
npx wrangler pages secret put SESSION_SECRET --project-name sita-physiotherapy-clinic
```

Use a cryptographically random value of at least 32 bytes for each of `OTP_SECRET` and `SESSION_SECRET`; use different values. The private key value is the PEM `private_key` field from the Google service-account JSON, including its BEGIN/END lines.

The existing Cloudflare Access application for `/clinic*` or `/api/*` must be removed or its path rules disabled, because this application now performs its own email OTP flow. Keep the public homepage outside any sign-in rule.

Deploy the site and its Functions:

```powershell
npx wrangler pages deploy . --project-name sita-physiotherapy-clinic
```

## 5. Sign in and register clinic users

1. Open the public homepage and choose **Clinic staff** or **Clinic staff sign in**. Both lead to `/staff-login/`.
2. Enter the administrator email from the `Users` sheet. The Worker checks that the account is active, emails a six-digit code, and accepts at most five verification attempts. Codes expire after 10 minutes; requests are limited to one per email per minute.
3. After signing in, use **Administrator → Manage staff access** to add doctors and clinic staff. The app writes their role and status to the `Users` sheet.
4. Deactivate an account from the same administrator screen. Its D1 access is disabled and future OTP requests are refused.
5. Verify that an unregistered email receives no code and cannot open `/clinic/`.

Only an administrator can add or deactivate staff through the app. Protect the Sheet itself with Google Drive sharing permissions; people with direct Sheet edit access can change its contents outside the app.

## Local preview

To preview only the public homepage without Cloudflare services:

```powershell
py -m http.server 8000
```

Open `http://localhost:8000`. This static preview does not run Functions, Google Sheets access, OTP, or the protected clinic page. To exercise those locally, configure Wrangler’s local D1 and `.dev.vars` with test credentials, then use `npx wrangler pages dev .`.

## Current patient-data limitation

Patient and visit records remain in browser local storage, so they do not synchronize between staff devices. The staff sign-in and directory are server-authorized, but this change does not move clinical records to protected server storage or add backups/audit history. Do not treat local browser storage as a shared clinic record system.
