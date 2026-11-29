# -*- coding: utf-8 -*-
"""
Serializador JSON headless de la viga continua para el frontend (React + D3.js + Three.js)
y para el generador de planos de AutoCAD.

El payload contiene TODA la geometría ya resuelta, de modo que el consumidor no realiza
cálculos geométricos. Convenciones de coordenadas (m):
  - x: global, 0.0 en la cara exterior del primer apoyo.
  - y: hacia arriba, 0.0 en el fondo de la viga de mayor peralte; y = H (altura máxima) en la cara superior.
  - Las curvas analíticas usan signo: negativo = tracción superior (Mu_neg, phiMn_sup).
  - Las secciones transversales usan coordenadas locales (m) con origen en la esquina inferior izquierda.
"""

from __future__ import annotations

import json
import math
import os
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

from ..core.constantes import DX_GANCHO_CONCENTRICO, HOLGURA_PATAS, PHI_CORTE, SEPARACION_CAPAS, TABLA_ACEROS
from ..core.cortes_teoricos import CalculadorCortesTeoricos
from ..core.flexion import DisenoFlexion
from ..core.tramo_continuo import TramoContinuo
from ..core.viga_continua import VigaContinua

VERSION_PAYLOAD = "1.0.0"
SEPARACION_NIVEL_DIBUJO = 0.035   # m, desfase visual entre paquetes superpuestos en elevación
CLAVES_PAYLOAD = (
    "version", "viga", "geometria_global", "apoyos_render", "tramos_render", "cotas", "curvas_analiticas",
    "barras_despiece", "estribos_render", "secciones_transversales", "resumen_diseno",
)
TIPOS_BARRA_SUPERIOR = ("CORRIDA_SUPERIOR", "BASTON_PASANTE_SUPERIOR", "BASTON_EXTREMO_SUPERIOR",
                        "BASTON_ANCLADO_SUPERIOR")


def _r(x: float, n: int = 4) -> float:
    return round(float(x), n)


class ExportadorJSONVigaContinua:
    """Construye el payload geométrico y analítico de una viga continua ya detallada."""

    def __init__(self, viga: VigaContinua, resultado: Dict[str, Any], n_puntos_curva: int = 200,
                 alto_columna_abajo: float = 0.60, alto_columna_arriba: float = 0.60) -> None:
        self.viga = viga
        self.res = resultado
        self.cfg = viga.config
        self.n_puntos = int(n_puntos_curva)
        self.col_abajo = float(alto_columna_abajo)
        self.col_arriba = float(alto_columna_arriba)
        self.H = viga.altura_maxima / 100.0
        self.barras: List[Dict[str, Any]] = [dict(b) for b in resultado["barras"]]
        self._niveles = self._niveles_dibujo()
        self._puntas: Dict[Tuple[str, str], float] = {}
        self._anidar_ganchos()

    # Utilidades geométricas
    def y_fondo(self, t: TramoContinuo) -> float:
        """Cota y (m) del fondo de un tramo (las vigas se alinean por la cara superior)."""
        return self.H - t.h / 100.0

    def tramo_en(self, x: float) -> TramoContinuo:
        """Tramo más cercano a la abscisa global x."""
        for t in self.viga.tramos:
            if t.x_inicio_global - 1e-9 <= x <= t.x_fin_global + 1e-9:
                return t
        return min(self.viga.tramos, key=lambda t: min(abs(x - t.x_inicio_global), abs(x - t.x_fin_global)))

    def _db_estribo(self, t: TramoContinuo) -> float:
        nom = self.res["tramos"][t.indice]["estribos"]["nom_est"]
        return TABLA_ACEROS[nom]["diam"]

    def recubrimiento_capa(self, t: TramoContinuo, db_cm: float, capa: int, db_capa1_cm: Optional[float] = None) -> float:
        """
        Distancia (m) de la fibra extrema al eje de una barra en la capa 1, 2 o 3 (geometría real), igual que
        ``engine/secciones.ts``: sobre la capa 1 (diámetro de la corrida) cada capa suma la separación libre y, desde la
        tercera, el diámetro de la capa anterior (se toma el de la propia barra).
        """
        rec = t.seccion.rec_libre + self._db_estribo(t)
        if capa <= 1:
            return (rec + db_cm / 2.0) / 100.0
        db1 = db_capa1_cm if db_capa1_cm is not None else db_cm
        return (rec + db1 + (capa - 1) * SEPARACION_CAPAS + (capa - 2) * db_cm + db_cm / 2.0) / 100.0

    def y_barra(self, barra: Dict[str, Any]) -> float:
        """Cota y real (m) del eje del paquete de barras en elevación."""
        t = self.tramo_en(0.5 * (barra["x_inicio"] + barra["x_fin"]))
        db = TABLA_ACEROS[barra["diametro"]]["diam"]
        corr = self.res["corridas"][barra["cara"]]
        rec = self.recubrimiento_capa(t, db, barra["capa"], corr["db"])
        return self.H - rec if barra["cara"] == "sup" else self.y_fondo(t) + rec

    def _niveles_dibujo(self) -> Dict[str, int]:
        """Apila visualmente (por cara) los paquetes que se superponen en x: corrida en nivel 0."""
        niveles: Dict[str, int] = {}
        for cara in ("sup", "inf"):
            ocupados: Dict[int, List[Tuple[float, float]]] = {}
            otras = [b for b in self.barras if b["cara"] == cara]
            otras.sort(key=lambda b: (not b["tipo"].startswith("CORRIDA"), -(b["x_fin"] - b["x_inicio"])))
            for b in otras:
                if b["tipo"].startswith("CORRIDA"):
                    niveles[b["id_barra"]] = 0
                    continue
                nivel = 1
                while any(not (b["x_fin"] <= a or b["x_inicio"] >= c) for a, c in ocupados.get(nivel, [])):
                    nivel += 1
                ocupados.setdefault(nivel, []).append((b["x_inicio"], b["x_fin"]))
                niveles[b["id_barra"]] = nivel
        return niveles

    def _anidar_ganchos(self) -> None:
        """
        Ganchos concéntricos en los apoyos extremos: la corrida va por fuera y cada bastón hacia el interior
        (dx_gancho), con la misma longitud de pata y las puntas alineadas. Una sola fuente para plano, 3D e IFC.
        """
        for extremo, clave, sentido in (("inicio", "gancho_inicio", 1.0), ("fin", "gancho_fin", -1.0)):
            desfase = 0
            for cara in ("sup", "inf"):
                signo = -1.0 if cara == "sup" else 1.0
                # Del nivel de dibujo más externo al más interno, para que las barras no se crucen en el apoyo
                grupo = sorted((b for b in self.barras if b["cara"] == cara and b[clave] > 0.0),
                               key=lambda b: self._niveles[b["id_barra"]])
                if not grupo:
                    continue
                pata = max(b[clave] for b in grupo)
                punta = self.y_barra(grupo[0]) + signo * pata
                self._puntas[(cara, extremo)] = punta
                # Si la pata inferior alcanza a la superior, va hacia el interior de todas ellas para no chocar
                if cara == "inf" and ("sup", extremo) in self._puntas and punta >= self._puntas[("sup", extremo)] - HOLGURA_PATAS:
                    desfase = sum(1 for b in self.barras if b["cara"] == "sup" and b[clave] > 0.0)
                for k, b in enumerate(grupo, start=desfase):
                    b["x_" + extremo] = _r(b["x_" + extremo] + sentido * k * DX_GANCHO_CONCENTRICO)
                    b[clave] = pata
                    b["longitud_total"] = CalculadorCortesTeoricos.redondear_multiplo_05(
                        b["x_fin"] - b["x_inicio"] + b["gancho_inicio"] + b["gancho_fin"])
                    b["rotulo_texto"] = f"{b['cantidad']}Ø{b['diametro']} L={b['longitud_total']:.2f}m"

    def geometria_barra(self, barra: Dict[str, Any]) -> List[List[float]]:
        """Polilínea absoluta de dibujo [[x, y], ...] incluyendo los dobleces de ganchos a 90°."""
        signo = -1.0 if barra["cara"] == "sup" else 1.0
        y = self.y_barra(barra) + signo * SEPARACION_NIVEL_DIBUJO * self._niveles[barra["id_barra"]]
        x0, x1 = barra["x_inicio"], barra["x_fin"]
        puntos: List[List[float]] = []
        if barra["gancho_inicio"] > 0.0:
            puntos.append([_r(x0), _r(self._puntas[(barra["cara"], "inicio")])])
        puntos.extend([[_r(x0), _r(y)], [_r(x1), _r(y)]])
        if barra["gancho_fin"] > 0.0:
            puntos.append([_r(x1), _r(self._puntas[(barra["cara"], "fin")])])
        return puntos

    def apoyos_cruzados(self, barra: Dict[str, Any]) -> List[int]:
        return [a.indice for a in self.viga.apoyos
                if barra["x_inicio"] <= a.x_inicio + 1e-6 and barra["x_fin"] >= a.x_fin - 1e-6]

    # Bloques del payload
    def geometria_global(self) -> Dict[str, Any]:
        v = self.viga
        return {
            "largo_total": _r(v.longitud_total), "cantidad_tramos": v.n_tramos, "cantidad_apoyos": v.n_apoyos,
            "altura_maxima": _r(self.H), "y_cara_superior": _r(self.H), "y_fondo_min": _r(min(self.y_fondo(t) for t in v.tramos)),
            "ejes": [{"apoyo_idx": a.indice, "label": a.label, "x": _r(a.x_centro)} for a in v.apoyos],
            "unidades": {"longitud": "m", "seccion": "cm", "momento": "tonf-m", "cortante": "tonf", "area": "cm2"},
        }

    def apoyos_render(self) -> List[Dict[str, Any]]:
        y_base = min(self.y_fondo(t) for t in self.viga.tramos) - self.col_abajo
        y_tope = self.H + self.col_arriba
        return [{
            "apoyo_idx": a.indice, "x_inicio": _r(a.x_inicio), "x_fin": _r(a.x_fin), "y_base": _r(y_base),
            "y_tope": _r(y_tope), "tipo": a.tipo, "label": a.label, "ancho": _r(a.dimension_paralela),
            "ancho_b_cm": a.ancho_b, "eje_x": _r(a.x_centro), "es_extremo": a.es_extremo,
            "rect": [_r(a.x_inicio), _r(y_base), _r(a.x_fin), _r(y_tope)],
        } for a in self.viga.apoyos]

    def tramos_render(self) -> List[Dict[str, Any]]:
        salida: List[Dict[str, Any]] = []
        for t in self.viga.tramos:
            yb = self.y_fondo(t)
            salida.append({
                "tramo_idx": t.indice, "nombre": t.nombre, "seccion": f"{t.b:.0f}x{t.h:.0f}",
                "b_cm": t.b, "h_cm": t.h, "x_inicio": _r(t.x_inicio_global), "x_fin": _r(t.x_fin_global),
                "y_fondo": _r(yb), "y_tope": _r(self.H),
                "contorno": [[_r(t.x_inicio_global), _r(yb)], [_r(t.x_fin_global), _r(yb)],
                             [_r(t.x_fin_global), _r(self.H)], [_r(t.x_inicio_global), _r(self.H)]],
                "cota_luz_libre": {"x1": _r(t.x_inicio_global), "x2": _r(t.x_fin_global), "valor": _r(t.L_n, 3),
                                   "texto": f"{t.L_n:.2f}"},
                "cota_peralte": {"y1": _r(yb), "y2": _r(self.H), "x": _r(t.x_inicio_global), "texto": f"{t.h / 100:.2f}"},
                "refuerzo_inferior": self.res["tramos"][t.indice]["refuerzo_inferior"],
            })
        return salida

    def cotas(self) -> Dict[str, List[Dict[str, Any]]]:
        """Cadenas de cotas horizontales listas para dibujar (caras de apoyos, ejes y total)."""
        cadena: List[Dict[str, Any]] = []
        for fila in self.viga.tabla_geometria():
            cadena.append({"x1": _r(fila["x_inicio"]), "x2": _r(fila["x_fin"]),
                           "valor": _r(fila["longitud"], 3), "texto": f"{fila['longitud']:.2f}",
                           "elemento": fila["elemento"]})
        ejes = [{"x1": _r(a.x_centro), "x2": _r(b.x_centro), "valor": _r(b.x_centro - a.x_centro, 3),
                 "texto": f"{b.x_centro - a.x_centro:.2f}"} for a, b in zip(self.viga.apoyos[:-1], self.viga.apoyos[1:])]
        L = self.viga.longitud_total
        return {"caras": cadena, "ejes": ejes, "bastones": self.cadenas_bastones(),
                "total": [{"x1": 0.0, "x2": _r(L), "valor": _r(L, 3), "texto": f"{L:.2f}"}]}

    def cadenas_bastones(self) -> List[Dict[str, Any]]:
        """
        Por cara y por cara de apoyo, una sola cadena que sale del apoyo y mide cada corte como incremento, con su fila
        para que las cadenas no se pisen. Debe coincidir con ``cadenasBastones`` de engine/bastones.ts.
        """
        salida: List[Dict[str, Any]] = []
        for cara in ("sup", "inf"):
            cortes: Dict[Tuple[int, int], List[Tuple[float, Dict[str, Any]]]] = {}
            for b in self.barras:
                if b["cara"] != cara or b["tipo"].startswith("CORRIDA"):
                    continue
                if b["apoyo_idx"] is not None:
                    if b["L_izq"]:
                        cortes.setdefault((b["apoyo_idx"], -1), []).append((b["L_izq"], b))
                    if b["L_der"]:
                        cortes.setdefault((b["apoyo_idx"], 1), []).append((b["L_der"], b))
                    continue
                xm = 0.5 * (b["x_inicio"] + b["x_fin"])
                t = next((q for q in self.viga.tramos if q.x_inicio_global <= xm <= q.x_fin_global), None)
                if t is None:
                    continue
                d0, d1 = b["x_inicio"] - t.x_inicio_global, t.x_fin_global - b["x_fin"]
                # Bastón central: se ubica desde la cara más cercana
                if d0 <= d1:
                    clave = (t.indice, 1)
                    puntos = ([d0] if d0 > 0.005 else []) + [b["x_fin"] - t.x_inicio_global]
                else:
                    clave = (t.indice + 1, -1)
                    puntos = ([d1] if d1 > 0.005 else []) + [t.x_fin_global - b["x_inicio"]]
                cortes.setdefault(clave, []).extend((d, b) for d in puntos)
            cadenas = []
            for (i, lado), lista in cortes.items():
                ap = self.viga.apoyos[i]
                cara0 = ap.x_fin if lado > 0 else ap.x_inicio
                orden = sorted(lista, key=lambda q: q[0])
                unicos = [q for n, q in enumerate(orden) if n == 0 or q[0] - orden[n - 1][0] > 0.005]
                extremo = cara0 + lado * unicos[-1][0]
                cadenas.append((min(cara0, extremo), max(cara0, extremo), cara0, lado, unicos))
            filas: List[float] = []
            for ini, fin, cara0, lado, unicos in sorted(cadenas, key=lambda q: q[0]):
                fila = next((n for n, f in enumerate(filas) if f <= ini - 0.05), len(filas))
                if fila == len(filas):
                    filas.append(fin)
                else:
                    filas[fila] = fin
                previo = 0.0
                for d, b in unicos:
                    xa, xb, valor = cara0 + lado * previo, cara0 + lado * d, round(d - previo, 2)
                    salida.append({"x1": _r(min(xa, xb)), "x2": _r(max(xa, xb)), "valor": valor, "texto": f"{valor:.2f}",
                                   "cara": cara, "id_barra": b["id_barra"], "fila": fila, "x_ref": _r(xb), "y_ref": _r(self.y_barra(b))})
                    previo = d
        return salida

    def _as_en_x(self, x: float, cara: str) -> Tuple[float, int, float]:
        """(As, n_capas, db máximo) de las barras de una cara presentes en la abscisa global x."""
        As, capas, db = 0.0, 1, 0.0
        for b in self.barras:
            if b["cara"] == cara and b["x_inicio"] - 1e-9 <= x <= b["x_fin"] + 1e-9:
                As += b["area"]
                capas = max(capas, b["capa"])
                db = max(db, TABLA_ACEROS[b["diametro"]]["diam"])
        return As, capas, db

    def curvas_analiticas(self) -> List[Dict[str, Any]]:
        """Por tramo, n puntos de {x_global, Mu_neg, Mu_pos, phiMn_sup, phiMn_inf, Vu, phiVn}."""
        cfg = self.cfg
        salida: List[Dict[str, Any]] = []
        for t in self.viga.tramos:
            est = self.res["tramos"][t.indice]["estribos"]
            curvas = t.curvas_diseno(cfg.sistema_estructural, cfg.factor_sismo, n_puntos=self.n_puntos)
            x_loc = curvas["x"]
            flex = DisenoFlexion(t.materiales, t.seccion, sistema_estructural=cfg.sistema_flexion,
                                 considerar_compresion=cfg.considerar_as_compresion)
            db_est = self._db_estribo(t)
            Av = est["n_ramas"] * TABLA_ACEROS[est["nom_est"]]["area"]
            xs_est = np.asarray(est["x_estribos_local"], dtype=float)
            phi_sup, phi_inf, phi_vn = [], [], []
            for xl in x_loc:
                xg = t.x_inicio_global + xl
                As_s, cap_s, db_s = self._as_en_x(xg, "sup")
                As_i, cap_i, db_i = self._as_en_x(xg, "inf")
                d_s = DisenoFlexion.peralte_efectivo(t.h, cfg.metodo_peralte_d, t.seccion.rec_libre, db_est, db_s,
                                                     cap_s, cfg.d_practico_1capa, cfg.d_practico_2capas)
                d_i = DisenoFlexion.peralte_efectivo(t.h, cfg.metodo_peralte_d, t.seccion.rec_libre, db_est, db_i,
                                                     cap_i, cfg.d_practico_1capa, cfg.d_practico_2capas)
                phi_sup.append(-flex.calcular_phiMn_exacto(As_s, d_s, As_i, t.h - d_i))
                phi_inf.append(flex.calcular_phiMn_exacto(As_i, d_i, As_s, t.h - d_s))
                if est["viga_chata"] or xs_est.size < 2:
                    Vs = 0.0
                else:
                    k = int(np.clip(np.searchsorted(xs_est, xl), 1, xs_est.size - 1))
                    s_cm = max(1.0, (xs_est[k] - xs_est[k - 1]) * 100.0)
                    Vs = min(est["Vs_max"], Av * t.materiales.fy * est["d_corte"] / s_cm / 1000.0)
                # Toda la zona de estribos cerrados: Lo y hasta el último estribo a So (sin saltos en ϕVn al pasar 2h)
                fin_conf = max(est["Lo"], 0.05 + est["n_conf"] * est["So"]) if est["Lo"] > 0.0 else 0.0
                en_conf = est["Lo"] > 0.0 and (xl <= fin_conf or xl >= t.L_n - fin_conf)
                phi_vn.append(PHI_CORTE * ((est.get("Vc_conf", est["Vc"]) if en_conf else est["Vc"]) + Vs))
            Vmax = t.interpolar(x_loc, "Vmax")
            Vmin = t.interpolar(x_loc, "Vmin")
            salida.append({
                "tramo_idx": t.indice, "n_puntos": int(x_loc.size),
                "x_global": [_r(t.x_inicio_global + x) for x in x_loc],
                "Mu_neg": [_r(-m, 3) for m in curvas["Mneg_dis"]],
                "Mu_pos": [_r(m, 3) for m in curvas["Mpos_dis"]],
                "Mu_max_envolvente": [_r(m, 3) for m in curvas["Mmax_s"]],
                "Mu_min_envolvente": [_r(m, 3) for m in curvas["Mmin_s"]],
                "phiMn_sup": [_r(m, 3) for m in phi_sup],
                "phiMn_inf": [_r(m, 3) for m in phi_inf],
                "Vu": [_r(max(abs(a), abs(b)), 3) for a, b in zip(Vmax, Vmin)],
                "Vu_max": [_r(v, 3) for v in Vmax], "Vu_min": [_r(v, 3) for v in Vmin],
                "Tu_max": [_r(v, 3) for v in t.interpolar(x_loc, "Tmax")],
                "Tu_min": [_r(v, 3) for v in t.interpolar(x_loc, "Tmin")],
                "phiVn": [_r(v, 3) for v in phi_vn],
                "Ve_izq": _r(est["Ve_izq"], 3), "Ve_der": _r(est["Ve_der"], 3), "Vu_diseno": _r(est["Vu_diseno"], 3),
            })
        return salida

    def barras_despiece(self) -> List[Dict[str, Any]]:
        salida: List[Dict[str, Any]] = []
        for b in self.barras:
            cruzados = self.apoyos_cruzados(b)
            salida.append({
                "id_barra": b["id_barra"], "tipo": b["tipo"], "cara": b["cara"], "diametro": b["diametro"],
                "cantidad": b["cantidad"], "capa": b["capa"], "escalon": b["escalon"],
                "nivel_dibujo": self._niveles[b["id_barra"]],
                "geometria_svg": self.geometria_barra(b), "y_real": _r(self.y_barra(b)),
                "x_inicio": b["x_inicio"], "x_fin": b["x_fin"],
                "longitud_total": b["longitud_total"], "rotulo_texto": b["rotulo_texto"],
                "rotulo_cad": b["rotulo_texto"].replace("Ø", "%%C"),
                "cruce_apoyo_idx": b["apoyo_idx"] if b["apoyo_idx"] in cruzados else (cruzados[0] if len(cruzados) == 1 else None),
                "apoyos_cruzados": cruzados, "apoyo_idx": b["apoyo_idx"], "tramo_idx": b["tramo_idx"],
                "L_izq": b["L_izq"], "L_der": b["L_der"], "gancho_inicio": b["gancho_inicio"],
                "gancho_fin": b["gancho_fin"], "anclaje_inicio": b["anclaje_inicio"], "anclaje_fin": b["anclaje_fin"],
                "area": b["area"], "notas": b["notas"],
                # Barra que el usuario fijó (lápiz mágico): el resto del armado se diseñó alrededor de ella
                "fija": bool(b.get("fija", False)),
            })
        return salida

    def estribos_render(self) -> List[Dict[str, Any]]:
        salida: List[Dict[str, Any]] = []
        for t in self.viga.tramos:
            est = self.res["tramos"][t.indice]["estribos"]
            rec = t.seccion.rec_libre / 100.0
            Lo = est["Lo"]
            salida.append({
                "tramo_idx": t.indice, "x_estribos": est["x_estribos_global"], "n_estribos": est["n_estribos"],
                "y_inferior": _r(self.y_fondo(t) + rec), "y_superior": _r(self.H - rec),
                "diametro": est["nom_est"], "n_ramas": est["n_ramas"], "s1": 0.05, "So": est["So"],
                "n_confinados": est["n_conf"], "Snc": est["Snc"], "Lo": Lo,
                "n_transicion": est.get("n_trans", 0), "S_transicion": est.get("S_trans", 0.0),
                "zonas_confinamiento": [[_r(t.x_inicio_global), _r(t.x_inicio_global + Lo)],
                                        [_r(t.x_fin_global - Lo), _r(t.x_fin_global)]] if Lo > 0 else [],
                "rotulo_texto": est["texto"], "viga_chata": est["viga_chata"],
            })
        return salida

    @staticmethod
    def _posiciones_capa(n: int, x_a: float, x_b: float) -> List[float]:
        if n <= 1:
            return [0.5 * (x_a + x_b)]
        return [x_a + (x_b - x_a) * k / (n - 1) for k in range(n)]

    def _barras_en_seccion(self, t: TramoContinuo, xg: float, cara: str) -> List[Dict[str, Any]]:
        """Coordenadas locales de las varillas de una cara en la abscisa global xg."""
        b_m, h_m = t.b / 100.0, t.h / 100.0
        rec_lat = (t.seccion.rec_libre + self._db_estribo(t)) / 100.0
        presentes = [b for b in self.barras if b["cara"] == cara and b["x_inicio"] - 1e-9 <= xg <= b["x_fin"] + 1e-9]
        corr = self.res["corridas"][cara]
        varillas: List[Dict[str, Any]] = []
        for capa in (1, 2, 3):          # la tercera solo si el usuario la pone (no recomendable)
            paquetes = [b for b in presentes if b["capa"] == capa]
            if not paquetes:
                continue
            paquetes.sort(key=lambda b: not b["tipo"].startswith("CORRIDA"))
            lista: List[Tuple[Dict[str, Any], str]] = [(b, b["diametro"]) for b in paquetes for _ in range(b["cantidad"])]
            n = len(lista)
            db_max = max(TABLA_ACEROS[d]["diam"] for _, d in lista) / 100.0
            xs = self._posiciones_capa(n, rec_lat + db_max / 2.0, b_m - rec_lat - db_max / 2.0)
            n_corr = sum(1 for b, _ in lista if b["tipo"].startswith("CORRIDA"))
            idx_corr = sorted(set(int(round(v)) for v in np.linspace(0, n - 1, n_corr))) if n_corr else []
            idx_otros = [i for i in range(n) if i not in idx_corr]
            asignacion = idx_corr + idx_otros
            for (b, diam), i in zip(lista, asignacion):
                db = TABLA_ACEROS[diam]["diam"]
                rec = self.recubrimiento_capa(t, db, capa, corr["db"])
                y = h_m - rec if cara == "sup" else rec
                varillas.append({"x": _r(xs[i]), "y": _r(y), "r": _r(db / 200.0, 5), "diametro": diam,
                                 "id_barra": b["id_barra"], "tipo": b["tipo"], "capa": capa, "cara": cara})
        return varillas

    def secciones_transversales(self) -> List[Dict[str, Any]]:
        """Tres cortes por tramo (izquierda, centro, derecha) con varillas y estribo cerrado."""
        salida: List[Dict[str, Any]] = []
        contador = 1
        for t in self.viga.tramos:
            tr = self.res["tramos"][t.indice]
            est = tr["estribos"]
            b_m, h_m = t.b / 100.0, t.h / 100.0
            o = (t.seccion.rec_libre + self._db_estribo(t) / 2.0) / 100.0
            x_lado = min(0.30, t.L_n / 8.0)
            cortes = (("izq", x_lado), ("centro", tr["balancin"]["x_Mu_max"] if tr["balancin"]["requiere"] else t.L_n / 2.0),
                      ("der", t.L_n - x_lado))
            piel = est.get("refuerzo_piel") or {}
            for pos, xl in cortes:
                xg = t.x_inicio_global + xl
                varillas = self._barras_en_seccion(t, xg, "sup") + self._barras_en_seccion(t, xg, "inf")
                if piel.get("requerido") and piel.get("barras_por_cara"):
                    n_p = int(piel["barras_por_cara"])
                    db_p = TABLA_ACEROS[piel["diametro"]]["diam"] / 100.0
                    ys = [h_m * (k + 1) / (n_p + 1) for k in range(n_p)]
                    for xp in (o + self._db_estribo(t) / 200.0 + db_p / 2.0, b_m - o - self._db_estribo(t) / 200.0 - db_p / 2.0):
                        for yp in ys:
                            varillas.append({"x": _r(xp), "y": _r(yp), "r": _r(db_p / 2.0, 5), "diametro": piel["diametro"],
                                             "id_barra": f"PIEL_TRAMO_{t.indice + 1}", "tipo": "PIEL", "capa": 0,
                                             "cara": "lateral"})
                cuenta: Dict[str, str] = {}
                for cara in ("sup", "inf"):
                    agrup: Dict[str, int] = {}
                    for v in varillas:
                        if v["cara"] == cara:
                            agrup[v["diametro"]] = agrup.get(v["diametro"], 0) + 1
                    cuenta[cara] = " + ".join(f"{n}Ø{d}" for d, n in sorted(agrup.items(), key=lambda it: -TABLA_ACEROS[it[0]]["diam"]))
                salida.append({
                    "id_corte": contador, "label": f"CORTE {contador}-{contador}", "tramo_idx": t.indice,
                    "posicion": pos, "x_local": _r(xl), "x_global": _r(xg), "b": _r(b_m), "h": _r(h_m),
                    "contorno": [[0.0, 0.0], [_r(b_m), 0.0], [_r(b_m), _r(h_m)], [0.0, _r(h_m)]],
                    "estribo": [[_r(o), _r(o)], [_r(b_m - o), _r(o)], [_r(b_m - o), _r(h_m - o)], [_r(o), _r(h_m - o)], [_r(o), _r(o)]],
                    "gancho_estribo": [[[_r(o), _r(h_m - o)], [_r(o + 0.06 * math.cos(math.radians(45))), _r(h_m - o - 0.06 * math.sin(math.radians(45)))]],
                                       [[_r(o), _r(h_m - o)], [_r(o + 0.06 * math.sin(math.radians(45))), _r(h_m - o - 0.06 * math.cos(math.radians(45)))]]],
                    "varillas": varillas, "texto_superior": cuenta["sup"], "texto_inferior": cuenta["inf"],
                    "texto_estribo": est["texto"], "texto_piel": piel.get("texto", "No requerido"),
                })
                contador += 1
        return salida

    def resumen_diseno(self) -> Dict[str, Any]:
        r = self.res
        return {
            "corridas": {c: {k: r["corridas"][c][k] for k in ("texto", "diametro", "cantidad", "area", "As_req")}
                         for c in ("sup", "inf")},
            "bastones_superiores": [{
                "apoyo_idx": n["apoyo_idx"], "label": n["label"], "tipo_apoyo": n["tipo_apoyo"], "modo": n["modo"],
                "piezas": [{"seleccion": p["seleccion"], "n_escalones": p["n_escalones"], "L_izq": p["L_izq"],
                            "L_der": p["L_der"], "L_total": p["L_total"], "barras": p["barras"]} for p in n["piezas"]],
            } for n in r["nudos"]["superior"]],
            "bastones_inferiores": [{
                "apoyo_idx": n["apoyo_idx"], "label": n["label"], "modo": n["modo"],
                "piezas": [{"seleccion": p["seleccion"], "L_izq": p["L_izq"], "L_der": p["L_der"], "L_total": p["L_total"]}
                           for p in n["piezas"]],
            } for n in r["nudos"]["inferior"]],
            "balancines": [{k: t["balancin"].get(k) for k in ("tramo_idx", "requiere", "dominado_por", "rotulo",
                                                               "Mu_centro", "phiMn_corrida")} for t in r["tramos"]],
            "estribos": [{k: t["estribos"][k] for k in ("tramo_idx", "texto", "Ve_izq", "Ve_der", "Vu_diseno",
                                                         "Vs_req", "n_estribos")} for t in r["tramos"]],
            "verificaciones": r["verificaciones"], "resumen_verificaciones": r["resumen_verificaciones"],
            "advertencias": r["advertencias"], "aprobado": r["aprobado"],
        }

    # API pública
    def exportar_a_json(self, incluir_detallado: bool = True) -> Dict[str, Any]:
        """Payload completo listo para el frontend (y para el motor de AutoCAD)."""
        payload: Dict[str, Any] = {
            "version": VERSION_PAYLOAD,
            "viga": {"id_viga": self.viga.id_viga, "nombre": self.viga.nombre, "config": self.cfg.to_dict()},
            "geometria_global": self.geometria_global(),
            "apoyos_render": self.apoyos_render(),
            "tramos_render": self.tramos_render(),
            "cotas": self.cotas(),
            "curvas_analiticas": self.curvas_analiticas(),
            "barras_despiece": self.barras_despiece(),
            "estribos_render": self.estribos_render(),
            "secciones_transversales": self.secciones_transversales(),
            "resumen_diseno": self.resumen_diseno(),
        }
        if incluir_detallado:
            payload["detallado"] = self.res
        return payload

    @staticmethod
    def guardar(payload: Dict[str, Any], ruta: str) -> str:
        """Escribe el payload en disco (UTF-8, indentado) y retorna la ruta absoluta."""
        ruta_abs = os.path.abspath(ruta)
        os.makedirs(os.path.dirname(ruta_abs) or ".", exist_ok=True)
        with open(ruta_abs, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=2)
        return ruta_abs

    @staticmethod
    def validar_estructura(payload: Dict[str, Any], n_puntos: Optional[int] = None) -> List[str]:
        """Valida claves, cantidades y que todas las coordenadas sean numéricas y finitas. Retorna errores."""
        errores: List[str] = []
        for k in CLAVES_PAYLOAD:
            if k not in payload:
                errores.append(f"Falta la clave '{k}'.")
        if errores:
            return errores
        gg = payload["geometria_global"]
        if len(payload["apoyos_render"]) != gg["cantidad_apoyos"]:
            errores.append("apoyos_render no coincide con cantidad_apoyos.")
        if len(payload["tramos_render"]) != gg["cantidad_tramos"]:
            errores.append("tramos_render no coincide con cantidad_tramos.")
        claves_curva = ("x_global", "Mu_neg", "Mu_pos", "phiMn_sup", "phiMn_inf", "Vu", "phiVn")
        for c in payload["curvas_analiticas"]:
            n = n_puntos or c["n_puntos"]
            for k in claves_curva:
                if len(c.get(k, [])) != n:
                    errores.append(f"Curva tramo {c['tramo_idx']}: '{k}' no tiene {n} puntos.")
        claves_barra = ("id_barra", "tipo", "diametro", "cantidad", "capa", "geometria_svg", "longitud_total",
                        "rotulo_texto", "cruce_apoyo_idx")
        ids = set()
        for b in payload["barras_despiece"]:
            for k in claves_barra:
                if k not in b:
                    errores.append(f"Barra {b.get('id_barra')}: falta '{k}'.")
            if b.get("id_barra") in ids:
                errores.append(f"id_barra duplicado: {b.get('id_barra')}.")
            ids.add(b.get("id_barra"))
            if len(b.get("geometria_svg", [])) < 2:
                errores.append(f"Barra {b.get('id_barra')}: geometría con menos de 2 puntos.")
        if len(payload["secciones_transversales"]) != 3 * gg["cantidad_tramos"]:
            errores.append("Se esperaban 3 secciones transversales por tramo.")

        def recorrer(obj: Any, ruta: str) -> None:
            if isinstance(obj, dict):
                for k, v in obj.items():
                    recorrer(v, f"{ruta}.{k}")
            elif isinstance(obj, list):
                for i, v in enumerate(obj):
                    recorrer(v, f"{ruta}[{i}]")
            elif isinstance(obj, float) and not math.isfinite(obj):
                errores.append(f"Valor no finito en {ruta}.")

        recorrer({k: payload[k] for k in CLAVES_PAYLOAD}, "payload")
        return errores
