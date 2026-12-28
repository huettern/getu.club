import java.util.Properties
import org.openapitools.generator.gradle.plugin.tasks.GenerateTask

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.openapi.generator)
    alias(libs.plugins.play.publisher)
    alias(libs.plugins.roborazzi)
}

// Release builds need an https getu.apiUrl, staging an https getu.stagingApiUrl (empty in gradle.properties; pass with -P).
val releaseApiUrl = providers.gradleProperty("getu.apiUrl").orNull
val isRelease = gradle.startParameter.taskNames.any { it.contains("release", ignoreCase = true) }
val isStaging = gradle.startParameter.taskNames.any { it.contains("staging", ignoreCase = true) }
val stagingApiUrl = providers.gradleProperty("getu.stagingApiUrl").orNull
if (isStaging) {
    require(!stagingApiUrl.isNullOrEmpty() && stagingApiUrl.startsWith("https://")) {
        "Staging build needs getu.stagingApiUrl=https://<host> (https only)"
    }
}
// The staging app can switch to the production server (getu.apiUrl); without the property it shows no switch.
if (isStaging) {
    require(releaseApiUrl.isNullOrEmpty() || releaseApiUrl.startsWith("https://")) { "getu.apiUrl must be https://<host> (https only)" }
}
// Feedback sealing public keys (crypto spec §9), one per server; empty: feedback leaves unsealed.
fun feedbackPk(name: String) = providers.gradleProperty(name).orNull.orEmpty().also {
    require(it.isEmpty() || it.matches(Regex("[0-9a-fA-F]{64}"))) { "$name must be 64 hex characters or empty" }
}
val releaseFeedbackPk = feedbackPk("getu.feedbackPk")
val stagingFeedbackPk = feedbackPk("getu.stagingFeedbackPk")
val shortSha = providers.exec { commandLine("git", "rev-parse", "--short", "HEAD") }.standardOutput.asText.get().trim()
if (isRelease) {
    require(!releaseApiUrl.isNullOrEmpty() && releaseApiUrl.startsWith("https://")) {
        "Release build needs getu.apiUrl=https://<host> (https only)"
    }
}

// Play wants a new, rising versionCode per upload, even for a rebuild of the same commit:
// minutes since 2026-01-01 (> 106, the last commit-count code) rise with every build.
val buildMinute = ((System.currentTimeMillis() - 1_767_225_600_000L) / 60_000).toInt()
val commitCount = providers.exec { commandLine("git", "rev-list", "--count", "HEAD") }.standardOutput.asText.get().trim().toInt()
// Push (FCM): the google-services plugin runs only when a google-services.json exists, so builds without one (release for Play, CI, a fresh checkout) keep building
// and the app skips push registration. app/google-services.json serves every build. Otherwise two files outside the repository are used: the staging one
// is copied in for `assembleStaging` and the production one for release tasks only, so debug builds never register with the production Firebase project.
val stagingFirebase = File(System.getProperty("user.home"), ".config/getu/firebase-getu-staging.json")
val prodFirebase = File(System.getProperty("user.home"), ".config/getu/firebase-getu-prod.json")
if (isStaging && stagingFirebase.exists()) stagingFirebase.copyTo(file("src/staging/google-services.json"), overwrite = true)
if (isRelease && prodFirebase.exists()) prodFirebase.copyTo(file("src/release/google-services.json"), overwrite = true)
if (file("google-services.json").exists() || (isStaging && stagingFirebase.exists()) || (isRelease && prodFirebase.exists())) apply(plugin = "com.google.gms.google-services")
val uploadProps = File(System.getProperty("user.home"), ".config/getu/upload.properties")
val playCredentials = File(System.getProperty("user.home"), ".config/getu/play-service-account.json")

android {
    namespace = "ch.getu.app"
    compileSdk = 37

    defaultConfig {
        // real store id comes from the internal repo (-Pgetu.applicationId=...)
        applicationId = providers.gradleProperty("getu.applicationId").orNull ?: "club.getu.app"
        minSdk = 26
        targetSdk = 37
        versionCode = buildMinute
        versionName = "0.1.$commitCount"
        buildConfigField("String", "PROD_API_URL", "\"\"")
        buildConfigField("String", "FEEDBACK_PK", "\"\"")
        buildConfigField("String", "PROD_FEEDBACK_PK", "\"\"")
    }
    signingConfigs {
        if (uploadProps.exists()) {
            create("upload") {
                val p = Properties().apply { uploadProps.inputStream().use { load(it) } }
                storeFile = file(p.getProperty("storeFile"))
                storePassword = p.getProperty("storePassword")
                keyAlias = p.getProperty("keyAlias")
                keyPassword = p.getProperty("keyPassword")
            }
        }
    }
    buildTypes {
        debug {
            resValue("string", "app_label", "GeTu.club")
            // dev stack via `adb reverse tcp:8080 tcp:8080`: the emulator network (netsimd) delays responses by up to 10 s
            buildConfigField("String", "API_URL", "\"${providers.gradleProperty("getu.devApiUrl").orNull ?: "http://localhost:8080"}\"")
        }
        // Test app for the owner's phone: installs beside the real app, talks to the test server, debug-signed so updates install over each other.
        create("staging") {
            initWith(getByName("debug"))
            applicationIdSuffix = ".staging"
            versionNameSuffix = "-$shortSha"
            resValue("string", "app_label", "GeTu Test")
            buildConfigField("String", "API_URL", "\"${stagingApiUrl ?: ""}\"")
            buildConfigField("String", "PROD_API_URL", "\"${releaseApiUrl ?: ""}\"")
            buildConfigField("String", "FEEDBACK_PK", "\"$stagingFeedbackPk\"")
            buildConfigField("String", "PROD_FEEDBACK_PK", "\"$releaseFeedbackPk\"")
            signingConfig = signingConfigs.getByName("debug")
            matchingFallbacks += listOf("debug")
        }
        release {
            resValue("string", "app_label", "GeTu.club")
            buildConfigField("String", "API_URL", "\"${releaseApiUrl ?: ""}\"")
            buildConfigField("String", "FEEDBACK_PK", "\"$releaseFeedbackPk\"")
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("upload")
        }
    }
    buildFeatures {
        compose = true
        buildConfig = true
        resValues = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    // Shared crypto vectors: the JVM tests read them as resources.
    sourceSets.getByName("test").resources.directories.add("../../../crypto/vectors/v1")
    sourceSets.getByName("test").resources.directories.add("../../../packets/getu/golden") // contest.json: the ranking cases shared with web and iOS
    testOptions {
        unitTests { isReturnDefaultValues = true; isIncludeAndroidResources = true }
    }
}

play {
    track.set("internal")
    defaultToAppBundles.set(true)
    releaseStatus.set(com.github.triplet.gradle.androidpublisher.ReleaseStatus.COMPLETED)
    if (playCredentials.exists()) serviceAccountCredentials.set(playCredentials)
}
gradle.taskGraph.whenReady {
    val names = allTasks.map { it.name }
    check(uploadProps.exists() || names.none { it.contains("Release") && !it.startsWith("generate") }) {
        "Release signing needs $uploadProps (storeFile, storePassword, keyAlias, keyPassword); store release setup is kept outside this repository."
    }
    check(playCredentials.exists() || names.none { it.startsWith("publish") }) {
        "Publishing needs the Play service account JSON at $playCredentials; store release setup is kept outside this repository."
    }
}

// The client is generated from the contract into build/, never committed.
val generateApi = tasks.register<GenerateTask>("generateApi") {
    generatorName.set("kotlin")
    library.set("jvm-retrofit2")
    inputSpec.set(rootProject.file("../../api/v2/openapi.yaml").path)
    outputDir.set(layout.buildDirectory.dir("generated/openapi").get().asFile.path)
    packageName.set("ch.getu.api")
    apiPackage.set("ch.getu.api.apis")
    modelPackage.set("ch.getu.api.models")
    generateApiTests.set(false)
    generateModelTests.set(false)
    generateApiDocumentation.set(false)
    generateModelDocumentation.set(false)
    configOptions.set(mapOf("serializationLibrary" to "kotlinx_serialization", "useCoroutines" to "true", "omitGradleWrapper" to "true"))
}
android.sourceSets.getByName("main").kotlin.directories.add(layout.buildDirectory.dir("generated/openapi/src/main/kotlin").get().asFile.path)
tasks.configureEach { if (name.startsWith("compile") && name.contains("Kotlin")) dependsOn(generateApi) }

// Files shared with the other apps, bundled as Java resources: the getu packet manifest (resource types: codes and names, logic/Packet.kt) and the common passwords (logic/Password.kt).
val packetManifest = tasks.register<Copy>("packetManifest") {
    into(layout.buildDirectory.dir("generated/packets"))
    from(rootProject.file("../../packets/getu/manifest.json")) { into("packets/getu") }
    from(rootProject.file("../api/src/data/common-passwords.txt"))
}
android.sourceSets.getByName("main").resources.directories.add(layout.buildDirectory.dir("generated/packets").get().asFile.path)
tasks.configureEach { if (name.endsWith("JavaRes") || name == "preBuild") dependsOn(packetManifest) }

dependencies {
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.navigation.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.coroutines.android)
    implementation(libs.serialization.json)
    implementation(libs.retrofit)
    implementation(libs.retrofit.scalars)
    implementation(libs.retrofit.serialization)
    implementation(libs.okhttp)
    implementation(libs.okhttp.logging)
    implementation(libs.coil.compose)
    implementation(libs.coil.okhttp)
    implementation(libs.coil.svg)
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.messaging)
    implementation(libs.ionspin.sodium)
    implementation("${libs.jna.get()}@aar") // compile-time and runtime: ionspin declares JNA runtime-scoped, and the app calls JnaLibsodiumInterface directly
    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.compose.ui.test.junit4)
    testImplementation(libs.mockwebserver)
    testImplementation(libs.roborazzi)
    testImplementation(libs.roborazzi.compose)
    testImplementation(libs.roborazzi.junit)
    testImplementation(libs.ionspin.sodium.jvm)
    testImplementation(libs.jna) // compile-time only: ionspin declares JNA runtime-scoped, and the vectors call JnaLibsodiumInterface directly
    debugImplementation(libs.compose.ui.test.manifest)
}
