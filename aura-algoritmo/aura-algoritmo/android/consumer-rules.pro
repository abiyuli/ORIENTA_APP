# El contrato con el frontend se serializa con kotlinx.serialization: si la app
# minifica, hay que conservar los serializadores generados.
-keep,includedescriptorclasses class pe.pucp.aura.algoritmo.**$$serializer { *; }
-keepclassmembers class pe.pucp.aura.algoritmo.** {
    *** Companion;
}
-keepclasseswithmembers class pe.pucp.aura.algoritmo.** {
    kotlinx.serialization.KSerializer serializer(...);
}
