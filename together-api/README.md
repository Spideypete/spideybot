# Together API

Independent Node.js API service. It is deliberately separate from SpideyBot's Discord runtime and database.

## Runtime configuration

- `DATABASE_URL`: dedicated PostgreSQL connection string. Enable PostGIS on this database before applying `schema.sql`.
- `FIREBASE_SERVICE_ACCOUNT_JSON`: Firebase Admin service-account JSON, stored as a Railway secret.
- `ALLOWED_ORIGINS`: comma-separated browser origins, initially `https://spidey-bot.com`.
- `PGSSL`: set to `disable` only for a trusted local database.

Do not reuse SpideyBot's SQLite database or credentials. Do not commit secrets.

## Current endpoints

- `GET /health`
- `GET /v1/me`
- `GET /v1/circles`
- `POST /v1/location/sharing`
- `POST /v1/location/update`
- `GET /v1/circles/:circleId/locations`

All `/v1` routes require a verified Firebase ID token. Location writes require the signed-in adult's own sharing preference to be enabled. Location responses are scoped to active circle membership and sharing preferences.

This is an initial foundation, not a launch-ready safety service. Circle creation/invitations, guardian-child authorisation, SOS delivery, safe zones, retention/deletion jobs, abuse reporting, and independent security testing must be completed before real families rely on it. Never describe demo data as live location.
