# Together Android

Native Android application workspace for Together.

- Kotlin + Jetpack Compose
- Firebase Authentication (planned integration)
- Android fused location provider (planned integration)
- Foreground location service with a persistent notification (required before background sharing)
- FCM safety alerts (planned integration)

The first scaffold is intentionally not a functioning tracker. It does not request location permission or collect location yet. Add the verified Firebase configuration and API URL only through local/CI secrets; never commit service-account keys or signing credentials.

Build with Android Studio using the Gradle files in this folder. Before a public APK release, complete consent flows, foreground-service disclosure, battery/background behavior, data deletion, security review, and device testing.
