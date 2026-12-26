buildscript { dependencies { classpath(libs.kotlin.gradle) } }  // a newer Kotlin than the one the Android plugin brings
plugins {
    alias(libs.plugins.android) apply false
    alias(libs.plugins.compose) apply false
    alias(libs.plugins.serialization) apply false
}
