# Discovery Carnival Registration Portal

Student registration and printable participant passes for Sri Sai Saraswathi Vidyaniketan School's Discovery Carnival. The official school logo is a required static asset at `public/assets/school-logo.png` and is shown on registration, issued passes, and the admin portal.

## Deploy to Vercel

Import the same GitHub repository into Vercel and use the repository root. Vercel serves the static site from `public/` and discovers the Web Standard API functions in `api/`; these forward requests to the shared handlers under `server/handlers/`.

Add `ADMIN_USERNAME`, `ADMIN_PASSWORD_HASH`, and `SESSION_SECRET` to the Vercel project's production environment variables. If a dashboard password change has replaced the persisted credential and you need to force-reset it from the environment, set `ADMIN_PASSWORD_RESET_HASH` to a new scrypt hash; remove that reset variable after the first successful redeploy. Create a private Vercel Blob store and connect it to this project so `BLOB_STORE_ID` and `VERCEL_OIDC_TOKEN` are available, or select `BLOB_READ_WRITE_TOKEN` when connecting the store. This app does not require `DATABASE_URL` on Vercel; registrations and admin records are stored as private JSON blobs. Redeploy after setting these variables. If a password was changed in the dashboard and you need to force-reset it to an environment hash, set `ADMIN_PASSWORD_RESET_HASH` to the scrypt hash. It replaces the persisted credential once and revokes old sessions; remove the reset variable after the credential is updated.

The form validates fields in the browser and again in the serverless API, including age (2-18 years). Registration uses signed short-lived form tokens, same-origin checks, rate limits, a honeypot, minimum-fill timing, duplicate protection, and an audit log. The participant pass is issued after registration; public pass lookup is not enabled. Admin sessions use HttpOnly cookies, private-Blob-persisted scrypt password hashes, CSRF tokens, and rate limiting. Admins can change passwords on a separate page; the new hash is saved privately and existing sessions are invalidated.

## Local Verification

Use Node.js 22.5 or later. Install the project dependencies and run:

```sh
npm install
npm test
```

Tests use a temporary SQLite database and do not modify private Vercel Blob storage. Keep local `.env` files out of Git. A live Vercel deployment requires `SESSION_SECRET`, `ADMIN_PASSWORD_HASH`, and a connected private Vercel Blob store.