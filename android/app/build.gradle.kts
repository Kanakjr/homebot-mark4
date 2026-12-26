import java.util.Properties

plugins { alias(libs.plugins.android); alias(libs.plugins.compose); alias(libs.plugins.serialization) }

val private = Properties().apply { rootProject.file("private.properties").takeIf { it.exists() }?.inputStream()?.use { load(it) } }
fun mine(name: String) = "\"${private.getProperty(name, "").replace("\"", "")}\""

android {
    namespace = "dev.homebot.app"
    compileSdk { version = release(37) { minorApiLevel = 2 } }
    buildToolsVersion = "37.0.0"
    defaultConfig {
        applicationId = "dev.homebot.app"
        minSdk = 33          // the talk screen is an AGSL shader
        targetSdk = 37
        versionCode = 1; versionName = "1.0"
        buildConfigField("String", "ORIGIN", mine("HOMEBOT_ORIGIN"))
        buildConfigField("String", "TEST_KEY", mine("HOMEBOT_TEST_KEY"))
        // -PoverLock: a build for testing on a locked phone. It draws this app, and nothing else, above the lock screen.
        buildConfigField("boolean", "OVER_LOCK", "${project.hasProperty("overLock")}")
        // -Ptesting: lets adb choose the page, the theme, the sample home and another server.
        buildConfigField("boolean", "TESTING", "${project.hasProperty("testing")}")
    }
    buildTypes {
        release {
            isMinifyEnabled = true; isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.getByName("debug")   // one key on this Mac, so an update keeps the app's data
        }
    }
    buildFeatures { compose = true; buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    testOptions { unitTests.isReturnDefaultValues = true }
    packaging { resources.excludes += "/META-INF/{AL2.0,LGPL2.1}" }
}
composeCompiler {
    if (project.hasProperty("reports")) { reportsDestination = layout.buildDirectory.dir("compose"); metricsDestination = layout.buildDirectory.dir("compose") }
}
dependencies {
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui); implementation(libs.compose.foundation); implementation(libs.compose.material3)
    implementation(libs.activity); implementation(libs.serialization); implementation(libs.okhttp)
    implementation(libs.coil); implementation(libs.coil.net)
    implementation(libs.camerax.camera2); implementation(libs.camerax.lifecycle); implementation(libs.camerax.view)
    implementation(libs.profileinstaller)
    testImplementation(libs.junit)
}
