# Sita Physiotherapy Clinic: local run and deployment

## Project layout

- index.html: public bilingual website
- css/style.css: shared responsive styles
- js/script.js: public website behavior; clears the old local passcode key
- images/logo.png: clinic logo
- clinic/index.html: clinic staff workspace
- clinic/clinic.js: patient and clinic workspace behavior
- assets/: space for additional static files

The clinic page is separate at /clinic/. It uses Cloudflare Access email one-time PIN for deployed authorization. A local file or local server does not provide that Cloudflare protection.

## Run locally on Windows

1. Open PowerShell and enter the project folder:

    cd D:\SitaPhysiotherapyClinic

2. Start a local server:

    py -m http.server 8000

3. Visit http://localhost:8000 for the public site. Visit http://localhost:8000/clinic/ for the clinic workspace. Stop the server with Ctrl+C.

Cloudflare Access does not run on localhost. Do not enter real patient records while testing locally.

## Publish the site to Cloudflare Pages

This project has no build step. Upload the whole site tree so the clinic page, its script, shared CSS, and logo are included.

1. Prepare an upload folder:

    cd D:\SitaPhysiotherapyClinic
    New-Item -ItemType Directory -Force .\cloudflare-upload
    Copy-Item .\index.html .\cloudflare-upload\index.html -Force
    Copy-Item .\css .\cloudflare-upload\css -Recurse -Force
    Copy-Item .\js .\cloudflare-upload\js -Recurse -Force
    Copy-Item .\images .\cloudflare-upload\images -Recurse -Force
    Copy-Item .\assets .\cloudflare-upload\assets -Recurse -Force
    Copy-Item .\clinic .\cloudflare-upload\clinic -Recurse -Force

2. In the Cloudflare dashboard, open Workers & Pages, choose Create application, continue to Pages, and select Drag and drop your files.
3. Name the project sita-physiotherapy-clinic if available. Upload the contents of cloudflare-upload with index.html directly at the root, then deploy.

Cloudflare Direct Upload accepts a folder or ZIP. A Direct Upload project cannot later be converted to Git integration. See the [Cloudflare Direct Upload guide](https://developers.cloudflare.com/pages/get-started/direct-upload/).

## Enable email code authorization for clinic staff

The application no longer requests or stores a clinic passcode. Cloudflare Access sends and verifies email one-time PINs. Set up this policy in your Cloudflare account before sharing the public site.

1. In Cloudflare Zero Trust, open Integrations > Identity providers > Add new identity provider and add One-time PIN if it is not already configured.
2. Open Access > Applications and create a Self-hosted application for the Pages hostname. Add both paths /clinic and /clinic/* so the clinic page and its script require authentication while the public homepage remains open.
3. Create an Allow policy that includes only the exact email addresses for clinic staff and doctors. Do not select Everyone or all valid email login methods.
4. If you use a custom domain, add that hostname and the same clinic paths to the Access application too.
5. Test in a private browser window:
   - The public homepage opens without an Access prompt.
   - /clinic/ requests an email address and one-time code.
   - An approved email receives a code and can open the workspace.
   - An email outside the allow-list cannot open it.

Cloudflare PINs are single-use and expire after 10 minutes. Requesting a new PIN invalidates the previous one. There is no app password to reset; staff can request a fresh code. Cloudflare manages the authenticated Access session, not this app's local storage. See Cloudflare's [One-time PIN documentation](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/) and [application path documentation](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/).

Cloudflare Pages has separate controls for production, preview deployments, and custom domains. Confirm the production hostname and clinic paths are protected; securing previews alone does not protect the live site. See [Cloudflare Pages Access setup](https://developers.cloudflare.com/pages/platform/known-issues/#enable-access-on-your-pagesdev-domain).

To publish later changes, copy the updated files into their matching paths under cloudflare-upload and create a new deployment for the Pages project.

## Data storage limitation

Cloudflare Access controls who can load the clinic application, but patient records remain in the browser's local storage. Records do not sync between staff devices and are not backed up to a server. Use a protected backend/database with staff roles and audit history before relying on this as the clinic's central patient-record system.

The enquiry form prepares a WhatsApp message for the visitor to review and send. It does not submit the message automatically.

