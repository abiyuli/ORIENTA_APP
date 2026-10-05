package pe.pucp.aura.algoritmo.mapa

/**
 * Convierte los mapas grabados con la versión anterior del APK de mapeo.
 *
 * Aquella versión tenía el compás espejado: su rumbo era exactamente
 * `270° − rumbo real`, a cualquier inclinación del teléfono (comprobado
 * numéricamente para 0°–80°). Como el rumbo fusionado seguía al compás, cada
 * paso se proyectaba así:
 *
 *   x_viejo = Σ L·sen(270° − ψ) = −Σ L·cos ψ = −y_real
 *   y_viejo = Σ L·cos(270° − ψ) = −Σ L·sen ψ = −x_real
 *
 * es decir, el mapa es el reflejo del real sobre la recta y = −x. La
 * corrección es `x' = −y, y' = −x`. Es una isometría: las distancias de las
 * conexiones no cambian y la altura tampoco.
 *
 * **Sólo aplica a zonas mapeadas con la fuente de rumbo "Pipeline del
 * proyecto"** (la predeterminada). Las mapeadas con "Referencia de Android" ya
 * estaban bien y NO deben convertirse. Para comprobarlo: dibujar la zona (pestaña
 * Rutas) y compararla con el plano de la estación — si sale como en un espejo,
 * hay que convertirla.
 *
 * Aplicarla dos veces deja el mapa como estaba, así que un error se deshace
 * repitiéndola.
 */
object CorreccionEspejo {

    fun corregirZona(zona: Zona): Zona = zona.copy(
        puntos = zona.puntos.map { p -> p.copy(x = limpio(-p.y), y = limpio(-p.x)) },
    )

    /**
     * @param zonas ids de las zonas a convertir; null convierte todas.
     */
    fun corregirMapa(mapa: Mapa, zonas: Set<String>? = null): Mapa = mapa.copy(
        centros = mapa.centros.map { c ->
            c.copy(zonas = c.zonas.map { z -> if (zonas == null || z.id in zonas) corregirZona(z) else z })
        },
    )

    /** Evita escribir −0.0 en el JSON. */
    private fun limpio(v: Double) = if (v == 0.0) 0.0 else v
}
