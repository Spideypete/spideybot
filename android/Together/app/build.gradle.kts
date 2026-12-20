plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")\n    id("com.google.gms.google-services")
}
android {
    namespace = "com.keptrix.together"
    compileSdk = 35
    defaultConfig {
        applicationId = "com.keptrix.together"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"\n        buildConfigField("String", "TOGETHER_API_BASE", "\\"${providers.gradleProperty("TOGETHER_API_BASE").orElse("").get()}\\")"
    }
    buildFeatures { compose = true; buildConfig = true }
}
dependencies {
    implementation(platform("androidx.compose:compose-bom:2025.02.00"))\n    implementation(platform("com.google.firebase:firebase-bom:33.12.0"))\n    implementation("com.google.firebase:firebase-auth")
    implementation("androidx.activity:activity-compose:1.10.1")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    debugImplementation("androidx.compose.ui:ui-tooling")
}
