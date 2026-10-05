plugins {
    // Desde AGP 9 el soporte de Kotlin viene incorporado.
    id("com.android.library")
}

android {
    namespace = "pe.pucp.aura.algoritmo.android"
    compileSdk = 37

    defaultConfig {
        minSdk = 26
        consumerProguardFiles("consumer-rules.pro")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    // El núcleo se re-exporta: quien use el orquestador ve también sus tipos.
    api(project(":nucleo"))
    api("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("androidx.core:core-ktx:1.19.0")
}
