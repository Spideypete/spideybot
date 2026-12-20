# Together API

Independent Node.js API service. It is deliberately separate from SpideyBot's Discord runtime and database.

## Runtime configuration

- `DATABASE_URL`: dedicated PostgreSQL connection string. Apply `schema.sql` to the dedicated PostgreSQL database.
- `FIREBASE_SERVICE_ACCOUNT_JSON`: Firebase Admin service-account JSON, stored as a Railway secret.\n- `FIREBASE_WEB_CONFIG`: Firebase web app config JSON (`apiKey`, `authDomain`, `projectId`, `appId`). This is public client config, not a service-account key.\n- `ALLOWED_ORIGINS`: include the exact Together website origin (for example `https://spidey-bot.com`).
- `ALLOWED_ORIGINS`: comma-separated browser origins, initially `https://spidey-bot.com`.
- `PGSSL`: set to `disable` only for a trusted local database.

Do not reuse SpideyBot's SQLite database or credentials. Do not commit secrets.

## Current endpoints

- `GET /health`
- `GET /public-config` (returns only the public Firebase web configuration)\n- `GET /v1/me` (creates/synchronises the signed-in account record)\n- `PATCH /v1/me` (sets the profile display name)
- `GET /v1/circles`
- `POST /v1/location/sharing`
- `POST /v1/location/update`
- `GET /v1/circles/:circleId/locations`

The website account page at `/keptrixtogether/account.html` supports email/password registration, email verification, sign-in, password reset and sign-out. The website client config is `public/keptrixtogether/config.js`; set `window.TOGETHER_API_BASE` to the dedicated Together API's public Railway URL.\n\nAll `/v1` routes require a verified Firebase ID token and a verified email address. Location writes require the signed-in adult's own sharing preference to be enabled. Location responses are scoped to active circle membership and sharing preferences.

This is an initial foundation, not a launch-ready safety service. Circle creation/invitations, guardian-child authorisation, SOS delivery, safe zones, retention/deletion jobs, abuse reporting, and independent security testing must be completed before real families rely on it. Never describe demo data as live location.
\n\n## Firebase setup required before testing\n\n1. Create a dedicated Firebase project for Together (do not reuse SpideyBot credentials).\n2. Enable **Authentication → Email/Password** and configure the authorised domain `spidey-bot.com`.\n3. Register a Firebase Web app and copy its public config into Railway's `FIREBASE_WEB_CONFIG` variable.\n4. Create a Firebase service account and store its complete JSON in Railway's `FIREBASE_SERVICE_ACCOUNT_JSON` secret. Never put this JSON in GitHub or the website.\n5. Set `DATABASE_URL` to Together's dedicated PostgreSQL database and apply `schema.sql`.\n6. Set `ALLOWED_ORIGINS=https://spidey-bot.com` and configure `window.TOGETHER_API_BASE` in `public/keptrixtogether/config.js`.\n7. Deploy the API, verify `/health` reports database/authentication configured, then test registration, verification, sign-in and password reset.\n\nThe API service must be deployed separately from the SpideyBot Discord service. Do not point it at SpideyBot's database.\n