# Together Android

Native Android app workspace for Together.

## Authentication

- Kotlin + Jetpack Compose
- Firebase Authentication with email/password registration and sign-in
- Email verification required before API account access
- Password reset and sign-out
- Firebase ID token sent to the dedicated Together API
- The API URL is supplied with Gradle property `TOGETHER_API_BASE`

## Local setup

1. Create the Together Firebase project and enable Email/Password authentication.
2. Register an Android app using application ID `com.keptrix.together`.
3. Download its `google-services.json` into `app/google-services.json`. This file is intentionally ignored by Git.
4. Add the Together API URL to `gradle.properties` as `TOGETHER_API_BASE=https://your-together-api.up.railway.app`.
5. Build from Android Studio.

Do not commit service-account JSON, signing keys, passwords, or other secrets. Firebase client configuration is not a password; the Admin service-account key belongs only in Railway secrets.

The app does not request location permission or collect location yet. Background sharing must not be enabled until the visible consent controls, Android foreground-service disclosure, revocation, retention/deletion, and security review are complete.
