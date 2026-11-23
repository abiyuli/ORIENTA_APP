#!/usr/bin/env python3
"""
probar_poner_anchos.py — pruebas de poner_anchos.py con un mapa pequeño inventado
(no es la Estación Central: solo sirve para probar las reglas).

Uso:
    python datos/mapas-interiores/probar_poner_anchos.py      (o con -v)

Solo usa la biblioteca estándar de Python (unittest).
"""

import copy
import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

AQUI = Path(__file__).resolve().parent
SCRIPT = AQUI / "poner_anchos.py"
PLANTILLA = AQUI / "anchos_central_PLANTILLA.json"

# Se carga por ruta (y no con import) para que funcione desde cualquier carpeta.
_spec = importlib.util.spec_from_file_location("poner_anchos", SCRIPT)
poner_anchos = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(poner_anchos)


def punto(pid, nombre, x, y, z=0.0, nivel=0):
    return {"id": pid, "nombre": nombre, "tipo": "referencia", "x": x, "y": y, "z": z, "nivel": nivel,
            "createdAt": 0}


def conexion(cid, a, b):
    return {"id": cid, "puntoAId": a, "puntoBId": b, "distancia": 1.0, "createdAt": 0}


def mapa_de_prueba():
    """Acceso, hall, dos andenes paralelos y una escalera a un piso de arriba."""
    zona = {
        "id": "zn_prueba",
        "nombre": "Zona de prueba",
        "basadoEn": "zn_gr_prueba",  # clave que el modelo Kotlin no conoce: no se debe perder
        "puntos": [
            punto("p_acceso", "Acceso", 0, -15),
            punto("p_hall", "Hall", 0, 0),
            punto("p_n1", "Andén norte 1", 10, 4),
            punto("p_n2", "Andén norte 2", 20, 4),
            punto("p_s1", "Andén sur 1", 10, -4),
            punto("p_esc_pie", "Pie de la escalera", 0, 5),
            punto("p_esc_top", "Tope de la escalera", 0, 9, z=4.2, nivel=1),
            punto("p_rampa", "Rampa", 3, 5, z=1.5, nivel=0),
        ],
        "conexiones": [
            conexion("c1", "p_acceso", "p_hall"),
            conexion("c2", "p_hall", "p_n1"),
            conexion("c3", "p_n1", "p_n2"),
            conexion("c4", "p_hall", "p_s1"),
            conexion("c5", "p_esc_pie", "p_esc_top"),   # otro nivel: portal
            conexion("c6", "p_hall", "p_esc_pie"),
            conexion("c7", "p_esc_pie", "p_rampa"),     # mismo nivel pero 1.5 m de desnivel: portal
        ],
    }
    otra = {"id": "zn_otra", "nombre": "Otra", "puntos": [punto("q1", "Q1", 0, 0), punto("q2", "Q2", 1, 0)],
            "conexiones": [conexion("d1", "q1", "q2")]}
    return {"generado": "prueba", "proyecto": "ORIENTA",
            "centros": [{"id": "ct_prueba", "nombre": "Prueba", "zonas": [zona, otra]}]}


def anchos(m, cid):
    for c in m["centros"]:
        for z in c["zonas"]:
            for cx in z["conexiones"]:
                if cx["id"] == cid:
                    return cx.get("ancho")
    raise KeyError(cid)


class PonerAnchosTest(unittest.TestCase):

    def aplicar(self, cfg, mapa=None):
        reportes = []
        m = mapa if mapa is not None else mapa_de_prueba()
        poner_anchos.poner_anchos(m, cfg, reporte=reportes.append)
        return m, reportes

    def test_par_de_puntos_en_cualquier_orden(self):
        m, _ = self.aplicar({"zona": "zn_prueba", "conexiones": {"p_hall|p_acceso": 3.0, " p_n2 | p_n1 ": 4.25}})
        self.assertEqual(anchos(m, "c1"), 3.0)
        self.assertEqual(anchos(m, "c3"), 4.25)
        self.assertIsNone(anchos(m, "c2"))

    def test_por_nombre_exige_el_texto_en_los_dos_puntos(self):
        m, _ = self.aplicar({"zona": "zn_prueba", "por_nombre": {"andén NORTE": 4.0}})
        self.assertEqual(anchos(m, "c3"), 4.0)      # Andén norte 1 – Andén norte 2
        self.assertIsNone(anchos(m, "c2"))           # Hall – Andén norte 1: solo uno lo tiene

    def test_prioridad_par_nombre_defecto(self):
        cfg = {"zona": "zn_prueba", "por_defecto": 2.5,
               "conexiones": {"p_n1|p_n2": 5.0}, "por_nombre": {"Andén": 4.0, "Hall": 12.0}}
        m, reportes = self.aplicar(cfg)
        self.assertEqual(anchos(m, "c3"), 5.0)       # el par manda sobre el nombre
        self.assertEqual(anchos(m, "c1"), 2.5)       # sin par ni nombre en ambos: por defecto
        self.assertEqual(anchos(m, "c2"), 2.5)
        self.assertEqual(anchos(m, "c4"), 2.5)
        self.assertEqual(anchos(m, "c6"), 2.5)
        self.assertIn("5 conexiones con ancho, 0 sin ancho", reportes[0])
        self.assertIn("2 escaleras/ascensores", reportes[0])

    def test_escaleras_y_desniveles_no_llevan_ancho(self):
        m, _ = self.aplicar({"zona": "zn_prueba", "por_defecto": 3.0,
                             "conexiones": {"p_esc_pie|p_esc_top": 2.0}})
        self.assertIsNone(anchos(m, "c5"))
        self.assertIsNone(anchos(m, "c7"))

    def test_sin_defecto_quedan_sin_ancho_y_se_reporta(self):
        m, reportes = self.aplicar({"zona": "zn_prueba", "conexiones": {"p_hall|p_acceso": 3}})
        self.assertIn("1 conexiones con ancho, 4 sin ancho", reportes[0])
        self.assertNotIn("ancho", json.dumps(m["centros"][0]["zonas"][1]))

    def test_redondeo_a_dos_decimales(self):
        m, _ = self.aplicar({"zona": "zn_prueba", "conexiones": {"p_hall|p_acceso": 3.14159}})
        self.assertEqual(anchos(m, "c1"), 3.14)

    def test_fuera_de_rango_detiene_sin_escribir(self):
        for w in (0.5, 40.5):
            with self.subTest(ancho=w), self.assertRaises(SystemExit):
                self.aplicar({"zona": "zn_prueba", "conexiones": {"p_hall|p_acceso": w}})

    def test_zona_inexistente_detiene(self):
        with self.assertRaises(SystemExit):
            self.aplicar({"zona": "zn_no_existe", "por_defecto": 3.0})

    def test_no_toca_otras_zonas_ni_otras_claves(self):
        original = mapa_de_prueba()
        m, _ = self.aplicar({"zona": "zn_prueba", "por_defecto": 3.0}, copy.deepcopy(original))
        self.assertEqual(m["centros"][0]["zonas"][1], original["centros"][0]["zonas"][1])
        self.assertEqual(m["centros"][0]["zonas"][0]["basadoEn"], "zn_gr_prueba")
        self.assertEqual(m["centros"][0]["zonas"][0]["puntos"], original["centros"][0]["zonas"][0]["puntos"])
        for cx_m, cx_o in zip(m["centros"][0]["zonas"][0]["conexiones"], original["centros"][0]["zonas"][0]["conexiones"]):
            sin_ancho = {k: v for k, v in cx_m.items() if k != "ancho"}
            self.assertEqual(sin_ancho, cx_o)

    def test_linea_de_comandos_con_salida_aparte(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            entrada, cfg, salida = d / "mapa.json", d / "anchos.json", d / "mapa_con_anchos.json"
            texto_original = json.dumps(mapa_de_prueba(), ensure_ascii=False, indent=2) + "\n"
            entrada.write_text(texto_original, encoding="utf-8")
            cfg.write_text(json.dumps({"_instrucciones": ["se ignora"], "zona": "zn_prueba",
                                       "por_nombre": {"Andén norte": 4.0}}), encoding="utf-8")
            r = subprocess.run([sys.executable, str(SCRIPT), str(entrada), str(cfg), "-o", str(salida)],
                               capture_output=True, text=True, encoding="utf-8")
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn("escrito:", r.stdout)
            self.assertEqual(entrada.read_text(encoding="utf-8"), texto_original)  # el original no cambia
            self.assertEqual(anchos(json.loads(salida.read_text(encoding="utf-8")), "c3"), 4.0)

    def test_ayuda(self):
        r = subprocess.run([sys.executable, str(SCRIPT), "--help"], capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("anchos.json", r.stdout)


class PlantillaCentralTest(unittest.TestCase):

    def setUp(self):
        self.cfg = json.loads(PLANTILLA.read_text(encoding="utf-8"))

    def test_tiene_el_formato_de_poner_anchos(self):
        for clave in ("zona", "por_defecto", "conexiones", "por_nombre", "_instrucciones"):
            self.assertIn(clave, self.cfg)
        self.assertIsInstance(self.cfg["conexiones"], dict)
        self.assertIsInstance(self.cfg["por_nombre"], dict)

    def test_no_trae_medidas_inventadas(self):
        self.assertEqual(self.cfg["conexiones"], {})
        self.assertEqual(self.cfg["por_nombre"], {})
        self.assertIsNone(self.cfg["por_defecto"])

    def test_aplicarla_sin_completar_falla(self):
        with self.assertRaises(SystemExit):
            poner_anchos.poner_anchos(mapa_de_prueba(), self.cfg, reporte=lambda _: None)


if __name__ == "__main__":
    unittest.main()
