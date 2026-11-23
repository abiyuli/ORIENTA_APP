// T7 — Escritor del registro de campo, para el módulo Expo AuraNativo.
//
// Copiar este archivo junto a AuraNativoModule.kt (mismo paquete: cambia la
// línea `package` por la del módulo). Kotlin/JVM puro, sin dependencias.
//
// AuraOrquestador.registrador se llama en el hilo de sensores ~50 veces por
// segundo y con el cerrojo de la navegación tomado: ahí NO se puede escribir a
// disco. Este escritor solo encola la línea y la escribe en su propio hilo.
package expo.modules.auranativo

import java.io.File
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

class EscritorRegistro(
    val archivo: File,
    /** Líneas en espera como máximo (~400 s de muestras a 50 Hz). Si se llena, se descartan y se cuentan. */
    capacidad: Int = 20_000,
) {
    private val cola = LinkedBlockingQueue<String>(capacidad)
    private val fin = String(charArrayOf('\u0000')) // centinela: se compara por identidad
    private val hilo = Thread(::bucle, "aura-registro").apply { isDaemon = true }

    private val _descartadas = AtomicInteger()
    private val _escritas = AtomicLong()

    /** Líneas que no entraron en la cola (el disco no daba abasto). */
    val descartadas: Int get() = _descartadas.get()
    val escritas: Long get() = _escritas.get()

    @Volatile var error: Throwable? = null
        private set

    @Volatile private var cerrado = false

    fun iniciar(): EscritorRegistro {
        archivo.parentFile?.mkdirs()
        hilo.start()
        return this
    }

    /** No bloquea: apto para el hilo de sensores. */
    fun agregar(linea: String) {
        if (cerrado || !cola.offer(linea)) _descartadas.incrementAndGet()
    }

    /** Termina de escribir lo pendiente y cierra el archivo. Devuelve el archivo. */
    fun cerrar(esperaMs: Long = 5_000): File {
        if (!cerrado) {
            cerrado = true
            cola.offer(fin, esperaMs, TimeUnit.MILLISECONDS)
            hilo.join(esperaMs)
        }
        return archivo
    }

    private fun bucle() {
        try {
            archivo.bufferedWriter(Charsets.UTF_8).use { w ->
                while (true) {
                    val linea = cola.take()
                    if (linea === fin) break
                    w.write(linea)
                    w.newLine()
                    _escritas.incrementAndGet()
                    if (cola.isEmpty()) w.flush() // si la app se cae, se pierde poco
                }
            }
        } catch (t: Throwable) {
            error = t
        }
    }
}
