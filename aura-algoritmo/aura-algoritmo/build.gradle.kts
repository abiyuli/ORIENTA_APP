// Las versiones de los plugins se declaran UNA vez aquí, y los módulos los
// aplican sin versión. Declararlas en cada módulo carga el plugin de Kotlin
// varias veces en clases distintas, que Gradle desaconseja.
plugins {
    kotlin("jvm") version "2.4.20" apply false
    kotlin("plugin.serialization") version "2.4.20" apply false
    id("com.android.library") version "9.4.0" apply false
}
