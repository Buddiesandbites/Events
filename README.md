# Events by Buddies & Bites

## What is in this project

- `public/`: the customer store. It works on the web and installs as an app on Android and iPhone (manifest, icons and offline shell included).
- `windows-admin/`: the admin app for Windows (Electron). The admin screens live in `windows-admin/app/`.
- `src/worker.js`, `schema.sql`, `wrangler.toml`: the Cloudflare API and D1 database.
- `.github/workflows/`: publishes the store to GitHub Pages and builds the Windows installer.

## Put the store online (GitHub Pages preview)

1. Upload this folder to a GitHub repository (keep the hidden `.github` folder).
2. Settings, Pages, Source: GitHub Actions. Each push to `main` publishes the `public` folder.

## Build the Windows admin installer

1. In the repository open the Actions tab, choose Build Windows admin app, then Run workflow.
2. When it finishes, open the run and download the artifact Buddies-Admin-Windows-installer. It contains the `.exe` installer.
3. Run the installer on a Windows PC. Windows may show "Windows protected your PC" because the installer is unsigned: choose More info, then Run anyway.
4. To publish a release instead, push a tag such as `admin-v1.0.0`; the installer is attached to the release.

To run it without installing: `cd windows-admin`, `npm install`, `npm start`.

## Deploy the Cloudflare backend

1. `npx wrangler login`
2. `npx wrangler d1 create buddies-bites-db` and copy the `database_id` into `wrangler.toml`
3. `npx wrangler d1 execute buddies-bites-db --remote --file=schema.sql`
4. `npx wrangler secret put ADMIN_TOKEN` (a long random value; never put it in a file)
5. `npx wrangler deploy`

## Current limits

- The store and the Windows admin keep their data on their own device and do not call the API yet, so the admin cannot see orders placed in the store. Connecting both to the database is the next step.
- The admin sign-in is a demo PIN (1234) until the database is connected.
- The store installs from the browser. Listing it in the Google Play Store or Apple App Store is a separate step.
