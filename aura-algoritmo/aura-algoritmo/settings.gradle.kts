pluginManagement {
    repositories {
        google {
            content {
                includeGroupByRegex("com\\.android.*")
                includeGroupByRegex("com\\.google.*")
                includeGroupByRegex("androidx.*")
            }
        }
        mavenCentral()
        gradlePluginPortal()
    }
}

// Descarga sola el JDK 21 que piden las pruebas del nucleo (jvmToolchain(21))
// si la PC no lo tiene instalado.
plugins {
    id("org.gradle.toolchains.foojay-resolver-convention") version "1.0.0"
}

dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "AuraAlgoritmo"

// Algoritmos en Kotlin puro: indoor, outdoor, mapa, ruta y navegación.
// Se prueba en la JVM, sin teléfono ni emulador:  ./gradlew :nucleo:test
include(":nucleo")

// Adaptadores de Android (sensores, GPS, voz) y el orquestador que usa el frontend.
include(":aura-android")
project(":aura-android").projectDir = file("android")
