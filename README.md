# Discovery Carnival Registration Portal

Student registration and printable participant passes for Sri Sai Saraswathi Vidyaniketan School's Discovery Carnival. The official school logo is a required static asset at `public/assets/school-logo.png` and is shown on registration, issued passes, and the admin portal.

## Deploy to Netlify

1. Push this folder to a Git provider and import the repository in Netlify. `netlify.toml` configures `public` as the publish directory and `netlify/functions` as the serverless functions directory.
2. Run `npm run hash-password` in an interactive terminal and enter your chosen admin password when prompted. Input is hidden and the password is never printed. Add the generated `ADMIN_USERNAME`, `ADMIN_PASSWORD_HASH`, and `SESSION_SECRET` values to Netlify's site environment variables. `ADMIN_PASSWORD_HASH` bootstraps the initial admin credential; never put the plain password in `.env` or source control.
3. Configure a persistent database. For production, set `DATABASE_URL` to a managed PostgreSQL connection string (Neon or Supabase, for example). The app initializes its schema on first connection; `db/schema.sql` is also provided for manual setup. If `DATABASE_URL` is omitted on Netlify, registrations use persistent Netlify Blobs instead. PostgreSQL is recommended because its unique constraint protects against simultaneous duplicate registrations.
4. Optionally set `ALLOWED_ORIGIN` to the exact deployed origin, such as `https://your-site.netlify.app`, with no trailing slash. Leave it unset when you need Netlify deploy-preview origins to work.
5. Deploy, then open `/admin.html` and sign in with the generated credentials. The authenticated dashboard checks the active database connection and schema and provides registration, check-in, export, and audit-log controls.

## Deploy to Vercel

Import the same GitHub repository into Vercel and use the repository root. Vercel serves the static site from `public/` and discovers the Web Standard API functions in `api/`; these forward requests to the shared handlers under `netlify/functions/`.

Add `ADMIN_USERNAME`, `ADMIN_PASSWORD_HASH`, and `SESSION_SECRET` to the Vercel project's production environment variables. Create a private Vercel Blob store and connect it to this project so `BLOB_STORE_ID` and `VERCEL_OIDC_TOKEN` are available, or select `BLOB_READ_WRITE_TOKEN` when connecting the store. This app does not require `DATABASE_URL` on Vercel; registrations and admin records are stored as private JSON blobs. Redeploy after setting these variables.

The form validates fields in the browser and again in the serverless function, including age (2-18 years). Registration uses signed short-lived form tokens, same-origin checks, rate limits, a honeypot, minimum-fill timing, duplicate protection, and an audit log. The participant pass is issued after registration; public pass lookup is not enabled. Admin sessions use HttpOnly cookies, database-persisted scrypt password hashes, CSRF tokens, and rate limiting. Admins can change passwords on a separate page; the new hash is saved in the active database and all existing sessions are invalidated. Environment variables cannot be changed by a Netlify function, so password updates are deliberately stored in the database rather than written back to `.env`.

## Local Verification

Use Node.js 22.5 or later. Install the project dependencies, then run:

```sh
npm test
npm run check-db
```

`npm run check-db` checks the configured PostgreSQL/Netlify Blobs backend or the local SQLite database. Local SQLite is only for development; on Netlify use managed PostgreSQL or Netlify Blobs. To run the site and serverless functions locally, install the Netlify CLI with `npm install --global netlify-cli` and run `npm run dev`. Copy `.env.example` to `.env`, replace the auth placeholders with generated values, and optionally set `DATABASE_URL`; `.env` and other environment files are ignored by Git. Netlify publishes only `public/`; deploy through Git or the Netlify CLI rather than uploading the repository root as static files. The `SESSION_SECRET` error means this configuration is missing or invalid, not that the database is down.