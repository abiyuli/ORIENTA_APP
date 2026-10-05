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
