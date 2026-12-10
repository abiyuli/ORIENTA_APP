"""Prueba de mapa_puntos.py con el mapa real. Uso: python prueba_mapa_puntos.py <carpeta src>"""
import sys, os, json, tempfile
sys.path.insert(0, sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src"))
import mapa_puntos as m, ocr_senaletica as ocs
src = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src")
P = m.cargar_puntos(os.path.join(src, "aura_mapas.json"))
n_alias = m.cargar_alias(P, os.path.join(src, "aura_alias_ocr.json"))
UNI = "ct_2e327e2c5709"
def ok(c, msj): print(("OK   " if c else "FALLA"), msj); assert c, msj
def nombre(r): return r[0].nombre if r else None
ok(n_alias >= 2, f"alias cargados: {n_alias}")
ok(all("PASILLO" not in ocs.normalizar(p.nombre) for p in P), "sin nodos del pasillo")
r = m.buscar_punto("Embarque Sur Expreso", P, UNI, rutas=["9", "8", "5"]); ok(r and r[0].embarque == ("SUR", 3), f"alias 'EMBARQUE SUR EXPRESO (9 8 5)' -> {nombre(r)}")
r = m.buscar_punto("Embarque Sur Expreso", P, UNI, rutas=["A"]); ok(not r or r[0].embarque != ("SUR", 3), "alias con rutas equivocadas -> no es Sur 3")
r = m.buscar_punto("Embarque Sur Expreso", P, UNI); ok(r and r[0].embarque == ("SUR", 3), "alias sin rutas leídas -> Sur 3")
r = m.buscar_punto("Embarque Sur", P, UNI, rutas=["A"]); ok(r and r[0].embarque == ("SUR", 1), f"alias 'EMBARQUE SUR A' + círculo A -> {nombre(r)}")
r = m.buscar_punto("Embarque Sur", P, UNI); ok(r is None, "'Embarque Sur' sin número ni ruta -> nada (no adivina)")
r = m.buscar_punto("Embarque Norte 2", P, UNI, rutas=["B"]); ok(r and r[0].embarque == ("NORTE", 2), "Norte 2 con ruta B -> Norte 2")
r = m.buscar_punto("Embarque Norte 2", P, UNI, rutas=["A"]); ok(r is None, "Norte 2 con ruta A (es la B) -> descartado")
r = m.buscar_punto("Embarque Norte 2", P, UNI); ok(r and r[0].embarque == ("NORTE", 2), "Norte 2 sin rutas -> Norte 2")
r = m.buscar_punto("Prohibido fumar", P, UNI); ok(r is None, "texto ajeno -> nada")
r = m.buscar_punto("", P, UNI, rutas=["5", "8", "9"]); ok(r and r[0].embarque == ("SUR", 3), "solo rutas 5 8 9 -> Sur 3 (varias puertas no son empate)")
lex, cambios = m.ampliar_lexico(ocs.cargar_lexico(os.path.join(src, "lexico_estaciones.txt")), P)
ok(any("EXPRESO" in ocs.normalizar(c) for c in cambios), f"léxico + alias: {cambios}")
corr, _, _ = ocs.corregir_con_lexico("EMBARQUE SUR EXPRESO", lex); ok(corr and "Expreso" in corr.title(), f"el OCR valida el alias: {corr!r}")
corr, _, _ = ocs.corregir_con_lexico("EMBARQUE SUR 1", lex); ok(corr == "Embarque Sur 1", f"'Embarque Sur 1' sigue igual: {corr!r}")
# ambigüedad: dos puntos distintos con el mismo nombre
d = {"centros": [{"id": "c", "nombre": "C", "zonas": [{"id": "z", "nombre": "z", "puntos": [
    {"id": "a", "nombre": "Puerta", "tipo": "referencia", "x": 0, "y": 0}, {"id": "b", "nombre": "Puerta", "tipo": "referencia", "x": 9, "y": 0}]}]}]}
f = tempfile.NamedTemporaryFile("w", suffix=".json", delete=False); json.dump(d, f); f.close()
r = m.buscar_punto("Puerta", m.cargar_puntos(f.name)); ok(r is None, "dos 'Puerta' distintas -> ambiguo, nada")
# 10/12/2026: entradas y curvas del mapa no son letreros
nombres = {p.nombre for p in m.cargar_puntos(os.path.join(src, "aura_mapas.json"))}
ok(not any(n.startswith("Curva") or n.startswith("Entrada") for n in nombres), "curvas y entradas del mapa no son letreros")
ok({"Embarque Norte 5 (8, 9)", "Salida Norte 3", "Embarque Sur 10 (B, 6, 7, 8)"} <= nombres, "embarques y salidas de la Central siguen")
print("todo bien")
