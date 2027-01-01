# Together API

Independent Node.js API service, separate from SpideyBot's Discord runtime and database.

## Railway runtime variables

- `DATABASE_URL`: dedicated Together PostgreSQL connection string. Apply `schema.sql` to this database.
- `FIREBASE_SERVICE_ACCOUNT_JSON`: complete Firebase Admin service-account JSON, stored only as a Railway secret.
- `FIREBASE_WEB_CONFIG`: public Firebase web app config JSON containing `apiKey`, `authDomain`, `projectId`, and `appId`.
- `ALLOWED_ORIGINS`: comma-separated browser origins, including `https://spidey-bot.com`.
- `PGSSL`: set to `disable` only for a trusted local database.

Do not reuse SpideyBot's database or credentials. Never commit service-account keys.

## Account endpoints

- `GET /public-config`: returns only the public Firebase web configuration.
- `GET /v1/me`: creates/synchronises the signed-in account record.
- `PATCH /v1/me`: sets the profile display name.

The website account page at `/keptrixtogether/account.html` supports email/password registration, email verification, sign-in, password reset and sign-out. Set `window.TOGETHER_API_BASE` in `public/keptrixtogether/config.js` to the dedicated API's public Railway URL.

All `/v1` routes require a verified Firebase ID token and a verified email address. Location writes require the signed-in adult's own sharing preference to be enabled. Location responses are scoped to active circle membership and sharing preferences.

## Firebase setup required before testing

1. Create a dedicated Firebase project for Together (do not reuse SpideyBot credentials).
2. Enable **Authentication → Email/Password** and add `spidey-bot.com` as an authorised domain.
3. Register a Firebase Web app and copy its public config into Railway's `FIREBASE_WEB_CONFIG` variable.
4. Create a Firebase service account and store its complete JSON in Railway's `FIREBASE_SERVICE_ACCOUNT_JSON` secret.
5. Set `DATABASE_URL` to Together's dedicated PostgreSQL database and apply `schema.sql`.
6. Set `ALLOWED_ORIGINS=https://spidey-bot.com` and configure `window.TOGETHER_API_BASE` in `public/keptrixtogether/config.js`.
7. Deploy the API, verify `/health` reports database/authentication configured, then test registration, verification, sign-in and password reset.

The API service must be deployed separately from the SpideyBot Discord service. Do not point it at SpideyBot's database.

This is an initial authentication implementation, not a launch-ready safety service. Circle creation/invitations, guardian-child authorisation, SOS delivery, safe zones, retention/deletion jobs, abuse reporting, and independent security testing must be completed before real families rely on it. Never describe demo data as live location.
