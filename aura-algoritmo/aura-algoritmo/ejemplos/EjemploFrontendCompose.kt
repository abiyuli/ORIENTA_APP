// EJEMPLO DE INTEGRACIÓN DEL FRONTEND (Jetpack Compose)
//
// Copia de android/app/src/main/kotlin/pe/pucp/aura/mapeo/ui/NavegarScreen.kt,
// la pestaña "Navegar" de la app de mapeo. Muestra cómo un frontend consume
// AuraOrquestador sin tocar ningún algoritmo:
//
//   - elegir origen y destino entre los puntos del mapa  -> SolicitudRuta
//   - pintar la guía en vivo                              <- aura.estado
//   - reaccionar a avisos, llegada, desvíos               <- aura.eventos
//
// Depende de componentes de la app de mapeo (Paleta, Aviso, FilaKV, Lectura,
// SinZona, MapaStore, Sesion): al copiarlo a la app real, reemplazarlos por
// los propios.

package pe.pucp.aura.mapeo.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import pe.pucp.aura.algoritmo.android.AuraOrquestador
import pe.pucp.aura.algoritmo.mapa.Punto
import pe.pucp.aura.algoritmo.mapa.Zona
import pe.pucp.aura.algoritmo.navegacion.EventoAura
import pe.pucp.aura.algoritmo.navegacion.SolicitudRuta
import pe.pucp.aura.algoritmo.ruta.RutaCalculada
import pe.pucp.aura.mapeo.datos.MapaStore

/**
 * Pestaña Navegar: la navegación de la app real, sobre el mapa que se está
 * levantando.
 *
 * Es también el **ejemplo de integración del frontend**: todo lo que hace pasa
 * por [AuraOrquestador] y su contrato (SolicitudRuta → estado + eventos), sin
 * tocar ningún algoritmo directamente. El frontend definitivo puede partir de
 * aquí.
 */
@Composable
fun NavegarScreen(store: MapaStore, aura: AuraOrquestador, sesion: Sesion) {
    val mapa by store.mapa.collectAsState()
    val estado by aura.estado.collectAsState()
    val eventos = remember { mutableStateListOf<EventoAura>() }

    val centroId = sesion.centroId
    val zonaId = sesion.zonaId
    val zona = if (centroId != null && zonaId != null) {
        mapa.centros.firstOrNull { it.id == centroId }?.zonas?.firstOrNull { it.id == zonaId }
    } else null

    // --- El mapa del modo mapeo es el que se navega.
    LaunchedEffect(mapa) { aura.cargarMapa(mapa) }
    LaunchedEffect(centroId, zonaId, mapa) {
        if (centroId != null && zonaId != null) aura.seleccionarZona(centroId, zonaId)
    }
    LaunchedEffect(Unit) {
        aura.eventos.collect { e ->
            eventos.add(0, e)
            while (eventos.size > 8) eventos.removeAt(eventos.lastIndex)
        }
    }
    DisposableEffect(zona?.id) {
        if (zona != null) aura.iniciarSensores()
        onDispose { aura.detenerSensores() }
    }

    if (zona == null || centroId == null || zonaId == null) {
        SinZona("La navegación calcula rutas entre los puntos de una zona ya mapeada.")
        return
    }
    if (zona.conexiones.isEmpty()) {
        SinZona("Esta zona todavía no tiene conexiones: ve a Mapeo y une los puntos.")
        return
    }

    var origen by remember(zona.id) { mutableStateOf<Punto?>(zona.puntos.firstOrNull { it.tipo.name == "ORIGEN" }) }
    var destino by remember(zona.id) { mutableStateOf<Punto?>(null) }

    val interior = estado.interior
    val ruta = interior.ruta

    LazyColumn(Modifier.fillMaxWidth().padding(16.dp)) {

        // ---------- Selección (plantilla) ----------
        item {
            Text("Navegar", fontWeight = FontWeight.Bold, fontSize = 18.sp)
            SelectorPunto("Estoy en", origen, zona.puntos) { origen = it }
            SelectorPunto("Quiero ir a", destino, zona.puntos) { destino = it }

            val d = destino
            Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(
                    onClick = { aura.solicitarRuta(SolicitudRuta(centroId, zonaId, origen?.id, d!!.id, navegar = false)) },
                    enabled = d != null && origen != null,
                    modifier = Modifier.weight(1f),
                ) { Text("Vista previa") }
                Button(
                    onClick = { aura.solicitarRuta(SolicitudRuta(centroId, zonaId, origen?.id, d!!.id, navegar = true)) },
                    enabled = d != null && origen != null,
                    modifier = Modifier.weight(1f),
                ) { Text("Guiarme") }
            }
            OutlinedButton(
                onClick = { aura.solicitarRuta(SolicitudRuta(centroId, zonaId, null, d!!.id, navegar = true)) },
                enabled = d != null && interior.inercial.posicionFijada,
                modifier = Modifier.fillMaxWidth(),
            ) { Text("Guiarme desde donde estoy") }

            interior.error?.let { Aviso(TipoAviso.ERROR, "Sin ruta", it) }
            if (!estado.sensoresActivos) {
                Button(onClick = { aura.iniciarSensores() }, modifier = Modifier.fillMaxWidth()) {
                    Text("Activar sensores")
                }
            }
        }

        // ---------- Guía en vivo ----------
        if (ruta != null) {
            item {
                Card(
                    Modifier.fillMaxWidth().padding(top = 16.dp),
                    colors = CardDefaults.cardColors(containerColor = Paleta.acento.copy(alpha = 0.10f)),
                ) {
                    Column(Modifier.padding(12.dp)) {
                        when {
                            interior.llegada -> Text("Has llegado a ${ruta.destino.nombre}.", fontWeight = FontWeight.Bold, fontSize = 18.sp)
                            interior.navegando -> {
                                Text(
                                    interior.siguienteIndicacion?.texto ?: "Sigue la ruta.",
                                    fontWeight = FontWeight.Bold, fontSize = 18.sp,
                                )
                                interior.distanciaASiguienteM?.let {
                                    Text(String.format("en %.0f m", it), color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                            }
                            else -> Text("Vista previa: ${String.format("%.0f m", ruta.distanciaTotalM)}, ~${(ruta.tiempoEstimadoS / 60).toInt() + 1} min", fontWeight = FontWeight.Medium)
                        }
                        if (interior.navegando) {
                            val progreso = if (ruta.distanciaTotalM > 0) (interior.progresoM / ruta.distanciaTotalM).toFloat() else 0f
                            LinearProgressIndicator(progress = { progreso.coerceIn(0f, 1f) }, modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp))
                            FilaKV("Faltan", String.format("%.0f m", interior.restanteM ?: 0.0))
                            FilaKV("Error lateral", String.format("%.1f m", interior.errorLateralM ?: 0.0),
                                if (interior.desviado) Paleta.mal else MaterialTheme.colorScheme.onSurface)
                            if (interior.desviosAcumulados > 0) FilaKV("Desvíos", "${interior.desviosAcumulados}", Paleta.acento2)
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(onClick = { aura.repetirIndicacion() }) { Text("Repetir") }
                            interior.puntoCercano?.let { p ->
                                OutlinedButton(onClick = { aura.confirmarPosicion(p.id) }) { Text("Estoy en ${p.nombre}") }
                            }
                        }
                        if (interior.navegando) {
                            OutlinedButton(onClick = { aura.cancelarNavegacion() }) { Text("Terminar guía") }
                        }
                    }
                }
            }

            item {
                MapaRuta(zona, ruta, interior.inercial.x, interior.inercial.y, interior.inercial.posicionFijada)
            }

            item { Text("Indicaciones", fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 16.dp)) }
            items(ruta.indicaciones) { ind ->
                val esSiguiente = ind.orden == interior.siguienteIndicacion?.orden && interior.navegando
                Text(
                    "${ind.orden + 1}. ${ind.texto}",
                    fontSize = 13.sp,
                    fontWeight = if (esSiguiente) FontWeight.Bold else FontWeight.Normal,
                    color = if (esSiguiente) Paleta.acento else MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.padding(vertical = 2.dp),
                )
            }
        }

        // ---------- Sensores ----------
        item {
            val i = interior.inercial
            Text("Posición", fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 16.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Lectura("X", String.format("%.1f", i.x), "m", modifier = Modifier.weight(1f))
                Lectura("Y", String.format("%.1f", i.y), "m", modifier = Modifier.weight(1f))
                Lectura("Z", String.format("%.1f", i.z), "m", modifier = Modifier.weight(1f))
            }
            FilaKV("Piso", "${i.nivel}")
            FilaKV("Rumbo", String.format("%.0f°", i.rumbo))
            FilaKV("Referencia de Android", String.format("%.0f°", i.rumboSistema))
            FilaKV("Pasos", "${i.pasos}")
            FilaKV("Factor de zancada aprendido", String.format("%.2f", i.factorZancada))
            FilaKV("Compás", if (i.campoPerturbado) "perturbado — manda el giroscopio" else "fiable",
                if (i.campoPerturbado) Paleta.acento2 else Paleta.bien)
        }

        // ---------- Eventos ----------
        if (eventos.isNotEmpty()) {
            item { Text("Últimos eventos", fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 16.dp)) }
            items(eventos) { e ->
                Text(
                    "• ${e::class.simpleName}: ${e.texto}",
                    fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

@Composable
private fun SelectorPunto(etiqueta: String, elegido: Punto?, puntos: List<Punto>, alElegir: (Punto) -> Unit) {
    var abierto by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(etiqueta, modifier = Modifier.padding(top = 12.dp))
        Column {
            OutlinedButton(onClick = { abierto = true }) { Text(elegido?.nombre ?: "Elegir…") }
            DropdownMenu(expanded = abierto, onDismissRequest = { abierto = false }) {
                puntos.forEach { p ->
                    DropdownMenuItem(
                        text = { Text("${p.nombre}  ·  piso ${p.nivel}") },
                        onClick = { alElegir(p); abierto = false },
                    )
                }
            }
        }
    }
}

/** Grafo de la zona, la ruta resaltada y la posición del usuario. */
@Composable
private fun MapaRuta(zona: Zona, ruta: RutaCalculada, x: Double, y: Double, conPosicion: Boolean) {
    val colorArista = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.35f)
    val colorNodo = MaterialTheme.colorScheme.onSurfaceVariant
    val colorRuta = Paleta.acento
    val colorUsuario = Paleta.acento2

    Canvas(Modifier.fillMaxWidth().height(280.dp).padding(top = 12.dp)) {
        val xs = zona.puntos.map { it.x } + ruta.puntos.map { it.x } + (if (conPosicion) listOf(x) else emptyList())
        val ys = zona.puntos.map { it.y } + ruta.puntos.map { it.y } + (if (conPosicion) listOf(y) else emptyList())
        if (xs.isEmpty()) return@Canvas
        val margen = 24f
        val minX = xs.min()
        val minY = ys.min()
        val escala = minOf(
            (size.width - 2 * margen) / (xs.max() - minX).coerceAtLeast(1.0),
            (size.height - 2 * margen) / (ys.max() - minY).coerceAtLeast(1.0),
        ).toFloat()
        // Y crece hacia el norte; la pantalla crece hacia abajo.
        fun pos(px: Double, py: Double) = Offset(
            margen + ((px - minX) * escala).toFloat(),
            size.height - margen - ((py - minY) * escala).toFloat(),
        )

        zona.conexiones.forEach { c ->
            val a = zona.punto(c.puntoAId) ?: return@forEach
            val b = zona.punto(c.puntoBId) ?: return@forEach
            drawLine(colorArista, pos(a.x, a.y), pos(b.x, b.y), strokeWidth = 3f)
        }
        ruta.tramos.forEach { t ->
            val a = ruta.puntos[t.desde]
            val b = ruta.puntos[t.hacia]
            drawLine(colorRuta, pos(a.x, a.y), pos(b.x, b.y), strokeWidth = 7f)
        }
        zona.puntos.forEach { p -> drawCircle(colorNodo, 7f, pos(p.x, p.y)) }
        drawCircle(colorRuta, 12f, pos(ruta.destino.x, ruta.destino.y))
        if (conPosicion) drawCircle(colorUsuario, 11f, pos(x, y))
    }
}
