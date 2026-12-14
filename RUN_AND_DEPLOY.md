# Sita Physiotherapy Clinic: local run and secure staff deployment

## Project layout

- index.html: public bilingual website
- css/style.css: shared responsive styles
- js/script.js: public website behavior
- images/logo.png: clinic logo
- clinic/index.html and clinic/clinic.js: clinic staff workspace
- functions/: Cloudflare Pages server functions for authentication and staff administration
- migrations/0001_staff.sql: D1 staff allow-list schema
- wrangler.jsonc: Pages Functions and D1 configuration

The clinic page is protected twice: Cloudflare Access verifies an email one-time PIN, then a Pages Function verifies the signed Access token and confirms that the email is active in the staff database. An email code by itself does not grant clinic access.

## Run the public site locally

1. Open PowerShell in the project folder:

    cd D:\SitaPhysiotherapyClinic

2. Start a simple static preview:

    py -m http.server 8000

3. Open http://localhost:8000. Stop the server with Ctrl+C.

The public homepage can be previewed this way. The clinic route intentionally requires Cloudflare Access and a configured D1 database, so do not enter real patient data into a static local preview.

## Configure Cloudflare

This version uses Pages Functions and D1, so deploy it with Wrangler. Dashboard drag-and-drop upload does not build the Functions.

1. Install Node.js and npm if needed, then sign in:

    npx wrangler login

2. Create the Pages project:

    npx wrangler pages project create sita-physiotherapy-clinic

3. Create the staff database:

    npx wrangler d1 create sita-clinic-auth

   Copy the returned database_id into wrangler.jsonc, replacing REPLACE_WITH_D1_DATABASE_ID.

4. Create the staff table remotely:

    npx wrangler d1 execute sita-clinic-auth --remote --file migrations/0001_staff.sql

5. Create the first administrator directly in D1. Replace the example email with the clinic owner’s email:

    npx wrangler d1 execute sita-clinic-auth --remote --command "INSERT INTO staff_members (email, full_name, role, active) VALUES ('owner@example.com', 'Clinic Administrator', 'admin', 1);"

   This one-time bootstrap is required because there is no administrator yet who could add the first account. Keep the administrator email private and controlled by the clinic.

6. In Cloudflare Zero Trust, add the One-time PIN identity provider if it is not configured:
   Integrations > Identity providers > Add new identity provider > One-time PIN.

7. Add a Self-hosted Access application for the Pages hostname. Protect both paths:
   - /clinic*
   - /api/*

   The public homepage at / stays public. The API path must be protected too.

8. Set the Access policy to allow the One-time PIN login method. The Pages Function then checks every authenticated email against D1 before serving /clinic or any /api response. Unregistered addresses receive an access-denied response even if they complete the email-code screen.

9. In the Access application’s Additional settings, copy its Application Audience tag. In wrangler.jsonc, replace:
   - https://YOUR-TEAM.cloudflareaccess.com with your Cloudflare Zero Trust team domain.
   - REPLACE_WITH_ACCESS_APPLICATION_AUD with the Access application Audience tag.

10. Deploy the site and its Functions:

    npx wrangler pages deploy . --project-name sita-physiotherapy-clinic

If Access cannot attach path-specific rules to the Pages hostname in your account, use a custom domain on Cloudflare and create the same path-specific Access application for that domain. Do not enable an Access rule over the entire public-site hostname, because that would also require patients to sign in to the public homepage.

## Register staff and sign in

After the first administrator is seeded and the deployment is configured:

1. Open the deployed homepage and select Clinic staff.
2. Cloudflare asks for the staff email and emails a one-time PIN.
3. The Pages Function checks that the email is active in D1. Only then does it serve the clinic workspace.
4. Open Administrator > Manage staff access. Add the staff member’s name, email, and Doctor or Clinic staff role.
5. The staff member can now sign in with their email and a new one-time PIN.
6. Remove access from the same Administrator screen. Deactivated accounts are denied on their next request.

PINs are single-use and expire after 10 minutes. Requesting a new PIN invalidates the prior code. There is no application password to reset. The app never stores an auth password in browser storage; Cloudflare manages its Access session.

Test with one registered email and one unregistered email. The registered address should open the clinic workspace. The unregistered address must receive an access-denied response after the PIN step. Also verify that the public homepage remains open without authentication.

## Patient-record storage

The staff registry and roles are stored in Cloudflare D1. Existing patient records still use browser local storage and do not sync between staff devices. This authentication change does not create a central patient database or server backups. Add protected server-side patient storage and audit logging before using the app as a shared clinical record system.

The public enquiry form prepares a WhatsApp message for the visitor to review and send; it does not send automatically.

