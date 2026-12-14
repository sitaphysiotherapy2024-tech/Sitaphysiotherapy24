# Run and deploy the Sita Physiotherapy Clinic website

This project is a static website. The page is `index.html`, its styles are in `css/style.css`, its behavior is in `js/script.js`, and its clinic mark is `images/logo.png`. The `assets/` folder is available for additional static assets. It has no React build step, package installation, or server-side database.

## Run it locally on Windows

1. Open PowerShell and change to the project folder:

   ```powershell
   cd D:\SitaPhysiotherapyClinic
   ```

2. Start a local web server (Python launcher required):

   ```powershell
   py -m http.server 8000
   ```

3. Open <http://localhost:8000> in your browser. The home page should load. Stop the server with **Ctrl+C**.

If Python is not installed, you can open `index.html` directly in a browser. The local server is the more reliable way to preview links and browser storage.

## Check the main flows

- Switch between English and Hindi from the top navigation.
- Use the offer estimator. Current examples: 7-day in-clinic is ₹300/session (40% off ₹500); 7-day home visit is ₹735/session (2% off ₹750).
- Submit a sample enquiry. WhatsApp should open with the prepared message; review and send it in WhatsApp. The site does not send the message automatically. Allow pop-ups if your browser blocks the new tab.
- Open **Clinic staff**. On the first use in a browser, create a passcode of at least eight characters; then lock and unlock the workspace.

A test pass on this version confirmed JavaScript syntax, unique static element IDs, the staff gate flow, these two offer estimates, and the WhatsApp enquiry URL. These checks do not replace a browser review on your own phone and computer.

## Publish on Cloudflare Pages (manual upload)

This is the quickest option for the current static website. A Direct Upload project cannot later be converted to a Git-integrated project; if you want automatic deploys from GitHub, create a Git-integrated project from the start instead. See [Cloudflare Direct Upload documentation](https://developers.cloudflare.com/pages/get-started/direct-upload/).

1. Make a clean upload folder containing the site entry file at its top level:

   ```powershell
   cd D:\SitaPhysiotherapyClinic
   New-Item -ItemType Directory -Force .\cloudflare-upload
   Copy-Item .\index.html .\cloudflare-upload\index.html -Force
   Copy-Item .\css .\cloudflare-upload\css -Recurse -Force
   Copy-Item .\js .\cloudflare-upload\js -Recurse -Force
   Copy-Item .\images .\cloudflare-upload\images -Recurse -Force
   Copy-Item .\assets .\cloudflare-upload\assets -Recurse -Force
   ```

   You can make the folder using File Explorer instead. The folder you upload must contain `index.html` directly, plus the `css`, `js`, `images`, and `assets` folders beside it. Do not put the whole project one level deeper.

2. Sign in to the [Cloudflare dashboard](https://dash.cloudflare.com/), open **Workers & Pages**, choose **Create application**, continue to **Pages**, then choose **Drag and drop your files**.
3. Enter the project name `sita-physiotherapy-clinic` if it is available, drag the `cloudflare-upload` folder into the upload area, and select **Deploy site**. Cloudflare then uses `sita-physiotherapy-clinic.pages.dev` as the branded URL; if that name is already taken, choose an available variation such as `sita-physio-bettiah`.
4. Open the resulting `<project-name>.pages.dev` address and check the home page, language selector, offer calculator, phone link, and enquiry-to-WhatsApp flow.
5. To publish a later edit, copy the updated `index.html` and changed `css`, `js`, `images`, or `assets` files into their matching paths under `cloudflare-upload`, then create a new deployment for the existing project in the Cloudflare dashboard.

Cloudflare's dashboard labels may change. Its current upload guide lists both a folder and a ZIP as supported drag-and-drop inputs. Keep `index.html` at the root of the uploaded assets so it serves as the home page.

## Optional: deploy from GitHub for automatic updates

Choose this route before creating the Pages project if you want Cloudflare to redeploy after each push. The current folder is not a Git repository, so first create a GitHub repository and commit the project files. In Cloudflare, use **Workers & Pages → Create application → Pages → Import an existing Git repository**, authorize GitHub, and select the repository. This site has no build step; use the static-site configuration in Cloudflare's [Git integration guide](https://developers.cloudflare.com/pages/get-started/git-integration/) and ensure the deployed output includes a top-level `index.html`. Cloudflare's [static HTML guide](https://developers.cloudflare.com/pages/framework-guides/deploy-anything/) describes the no-build setup.

## Patient-record and enquiry limitations

The current clinic workspace stores data in the browser's local storage. The passcode is a local screen lock, not authentication: it does not protect records from someone who can inspect that browser or the website files. A public Cloudflare deployment does not create a shared clinic database, and a visitor's browser data is separate from the clinic's browser data. Do not enter real patient records into a publicly hosted copy. Before using this for clinic records, move the staff module behind real staff authentication and a protected backend/database.

The enquiry form prepares a WhatsApp message for the visitor to review and send. The email address was not provided, so the page uses the clinic phone number instead of inventing one. Confirm offer terms, availability, and prices with the clinic before publishing promotions.
