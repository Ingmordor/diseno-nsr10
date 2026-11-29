# -*- coding: utf-8 -*-
"""
GENERADOR DE PLANOS DE VIGAS CONTINUAS EN AUTOCAD EN VIVO (win32com)
====================================================================
Extiende ``GeneradorPlanoAutoCAD`` (mismas capas normalizadas, estilo ROMANS, cotas nativas con
ticks a 45° y primitivas COM) para dibujar la viga continua multi-tramo completa:

  - Un único punto de inserción interactivo (GetPoint) = fondo de la viga en la cara exterior del
    primer apoyo (x = 0, y = 0 del payload).
  - Elevación corrida de todos los vanos con muñones de columnas y placas intermedias.
  - Acero corrido continuo, bastones pasantes sobre apoyos interiores, bastones extremos con gancho,
    balancines y bastones inferiores, con sus rótulos.
  - Estribos en elevación (HIDDEN) con rótulo de distribución por tramo.
  - Cotas horizontales encadenadas: caras de apoyos / luces libres, ejes, total y longitudes de bastones.
  - Cortes transversales típicos a la derecha. Sin marcas de corte, nombres de apoyos, guías de rótulos ni traslapes:
    eso es de la app, no del plano.

Toda la geometría proviene del payload de ``ExportadorJSONVigaContinua`` (única fuente de verdad),
por lo que el plano y el frontend muestran exactamente lo mismo.
"""

from __future__ import annotations

import re

from typing import Any, Dict, List, Optional, Sequence, Tuple

from .autocad_engine import (H_TXT_GEN, H_TXT_TITULO, LAY_ACERO, LAY_CONCRETO, LAY_COTAS, LAY_EJE, LAY_TEXTO_GEN, LAY_TITULOS,
                             GeneradorPlanoAutoCAD, formatear_cota, safe_com)
from .cuadro import aci_diametro
from .dxf_documento import DocumentoDXF
from .rotulos import Caja, LineaBarra, RotuloBarra, ubicar_rotulos_barras

Punto = Tuple[float, float, float]
ALA_SECCION, LOSA_SECCION = 0.25, 0.20   # m, alas y losa representativas en los cortes (las mismas de la vista)
# Solo en el plano: los elementos verticales (columnas/placas) se acortan para que sus límites queden cerca de las
# cotas de bastones (la vista de la app no cambia). Las cotas horizontales y las secciones se corren igual.
RECORTE_APOYO_SUP, RECORTE_APOYO_INF = 0.14, 0.16   # m


LARGO_APOYO_CORTAR = 1.0     # m: una placa de apoyo más larga se dibuja acortada, con línea de corte
ANCHO_APOYO_CORTADO = 0.80   # m dibujados de un apoyo acortado
SEP_SECCIONES_DERECHA = 0.45 # m de la elevación a la primera sección y entre secciones


def titulo_viga(nombre: str, niveles: Sequence[str] = ()) -> str:
    """«VIGA Eje B (0.30x0.60) (T1)» → «VIGA-B (.30x.60) - TECHO 1° PISO (EJE B)» (con el orden de los niveles, de abajo
    hacia arriba; sin él, «- T1»), como los títulos de los planos de detalle."""
    m = re.match(r"^\s*VIGA\s+(?:Eje\s+)?(\S+)\s*\((\d*\.?\d+)x(\d*\.?\d+)\)\s*\((.+)\)\s*$", nombre or "", re.IGNORECASE)
    if not m:
        return f"%%U{nombre}"
    eje, b, h, nivel = m.groups()
    piso = f"TECHO {list(niveles).index(nivel) + 1}%%d PISO" if nivel in niveles else nivel
    return f"%%UVIGA-{eje} ({formatear_cota(float(b))}x{formatear_cota(float(h))}) - {piso} (EJE {eje})"


def letras_secciones(secciones: List[Dict[str, Any]]) -> Dict[Any, str]:
    """Letra de cada corte: los cortes iguales (sección y armado) comparten letra (A, B, C…)."""
    claves: Dict[tuple, str] = {}
    out: Dict[Any, str] = {}
    for s in secciones:
        k = (round(float(s["b"]), 3), round(float(s["h"]), 3), s.get("texto_superior"), s.get("texto_inferior"), s.get("texto_piel"))
        if k not in claves:
            n = len(claves)
            claves[k] = chr(65 + n) if n < 26 else f"A{n - 25}"
        out[s["id_corte"]] = claves[k]
    return out


def _sin_longitud(rotulo: str) -> str:
    """Rótulo del bastón sin su longitud (``1%%C5/8" L=2.40m`` → ``1%%C5/8"``): el plano no la lleva en texto."""
    return re.sub(r"\s*L\s*=\s*[\d.,]+\s*m", "", rotulo).strip()


class GeneradorPlanoContinuoAutoCAD(GeneradorPlanoAutoCAD):
    """Dibuja en AutoCAD (vía COM) la viga continua completa a partir del payload JSON."""

    def __init__(self, escala: float = 25.0, escala_secciones: float = 1.0,
                 separacion_secciones: float = 0.08, estilos: Optional[Dict[str, Any]] = None) -> None:
        super().__init__(escala=escala, estilos=estilos)
        self.escala_secciones = float(escala_secciones)
        self.separacion_secciones = float(separacion_secciones)
        self.ox = 0.0
        self.oy = 0.0
        self.acortes: List[Tuple[float, float]] = []        # apoyos largos (a, b) que se dibujan con ANCHO_APOYO_CORTADO

    # Transformación payload → modelo: los apoyos de más de LARGO_APOYO_CORTAR se dibujan acortados (su cota no cambia)
    def X(self, x: float) -> float:
        x = float(x)
        d = 0.0
        for a, b in self.acortes:
            if x >= b:
                d += (b - a) - ANCHO_APOYO_CORTADO
            elif x > a:
                d += (x - a) * (1.0 - ANCHO_APOYO_CORTADO / (b - a))
        return self.ox + x - d

    def Y(self, y: float) -> float:
        return self.oy + float(y)

    def polilinea(self, puntos: Sequence[Sequence[float]], capa: str) -> None:
        """Dibuja una polilínea abierta como segmentos de línea (coordenadas del payload)."""
        for (x1, y1), (x2, y2) in zip(puntos[:-1], puntos[1:]):
            self.linea(self.X(x1), self.Y(y1), self.X(x2), self.Y(y2), capa)

    # Elevación
    def dibujar_apoyos(self, payload: Dict[str, Any]) -> None:
        """Muñones de columnas/placas abajo de la viga y, si el apoyo sigue al nivel superior, arriba, con líneas de rotura."""
        H = payload["geometria_global"]["altura_maxima"]
        tramos = payload["tramos_render"]
        for ap in payload["apoyos_render"]:
            x0, x1 = ap["x_inicio"], ap["x_fin"]
            vecinos = [t for t in tramos if abs(t["x_fin"] - x0) < 1e-6 or abs(t["x_inicio"] - x1) < 1e-6]
            y_fondo = min(t["y_fondo"] for t in vecinos) if vecinos else 0.0
            sigue = ap.get("continua_arriba", True)
            y_sup = ap["y_tope"] if sigue else H
            for x, es_cara_ext in ((x0, ap["apoyo_idx"] == 0), (x1, ap["apoyo_idx"] == len(payload["apoyos_render"]) - 1)):
                if es_cara_ext:
                    self.linea(self.X(x), self.Y(ap["y_base"]), self.X(x), self.Y(y_sup), LAY_CONCRETO)
                else:
                    self.linea(self.X(x), self.Y(ap["y_base"]), self.X(x), self.Y(y_fondo), LAY_CONCRETO)
                    if sigue:
                        self.linea(self.X(x), self.Y(H), self.X(x), self.Y(y_sup), LAY_CONCRETO)
            w = self.X(x1) - self.X(x0)                  # dibujado (apoyo largo acortado)
            self.linea_rotura_columna(self.X(x0), self.Y(ap["y_base"]), w)
            if sigue:
                self.linea_rotura_columna(self.X(x0), self.Y(y_sup), w)

    def dibujar_concreto_viga(self, payload: Dict[str, Any]) -> None:
        H = payload["geometria_global"]["altura_maxima"]
        L = payload["geometria_global"]["largo_total"]
        self.linea(self.X(0.0), self.Y(H), self.X(L), self.Y(H), LAY_CONCRETO)
        for t in payload["tramos_render"]:
            self.linea(self.X(t["x_inicio"]), self.Y(t["y_fondo"]), self.X(t["x_fin"]), self.Y(t["y_fondo"]), LAY_CONCRETO)

    def dibujar_vigas_cruzadas(self, payload: Dict[str, Any]) -> None:
        """Vigas perpendiculares cortadas por el plano: contorno con achurado, en T si hay losa."""
        H = payload["geometria_global"]["altura_maxima"]
        for c in payload.get("vigas_cruzadas") or []:
            self.achurado_cerrado([(self.X(x), self.Y(H - prof)) for x, prof in c["contorno"]])

    def dibujar_eje_viga(self, payload: Dict[str, Any]) -> None:
        """Eje a media altura de cada tramo, interrumpido por las vigas que cruzan."""
        H = payload["geometria_global"]["altura_maxima"]
        cruces = sorted((min(x for x, _ in c["contorno"]), max(x for x, _ in c["contorno"]))
                        for c in payload.get("vigas_cruzadas") or [])
        for t in payload["tramos_render"]:
            y = 0.5 * (H + t["y_fondo"])
            x = t["x_inicio"]
            for x0, x1 in cruces:
                if x1 <= t["x_inicio"] or x0 >= t["x_fin"]:
                    continue
                if x0 > x:
                    self.linea(self.X(x), self.Y(y), self.X(x0), self.Y(y), LAY_EJE, lt_scale=0.40)
                x = max(x, x1)
            if x < t["x_fin"]:
                self.linea(self.X(x), self.Y(y), self.X(t["x_fin"]), self.Y(y), LAY_EJE, lt_scale=0.40)

    def dibujar_barras(self, payload: Dict[str, Any]) -> None:
        """
        Acero longitudinal (polilíneas con ganchos) y sus rótulos, sin guías ni flechas: las corridas llevan su rótulo
        en cada tramo, fuera de la viga; cada bastón, pegado a su propia barra sobre el tramo libre. Los traslapes son
        cálculo de la app: en el plano cada barra va continua, sin piezas ni cota de traslape.
        """
        H = payload["geometria_global"]["altura_maxima"]
        y_fondo = payload["geometria_global"]["y_fondo_min"]
        ocupadas: List[Caja] = []
        lineas: List[LineaBarra] = []
        bastones: List[Tuple[RotuloBarra, str]] = []
        h = H_TXT_GEN
        for b in payload["barras_despiece"]:
            self.polilinea(b["geometria_svg"], LAY_ACERO)
            es_sup = b["cara"] == "sup"
            y_barra = float(b["geometria_svg"][1 if b.get("gancho_inicio", 0) > 0 else 0][1])
            lineas.append(LineaBarra(b["id_barra"], b["x_inicio"], b["x_fin"], y_barra))
            etiqueta = f"{b['cantidad']}%%C{b['diametro']}"
            ancho = (len(etiqueta) - 2) * h * 0.62 + 0.02                 # "%%C" ocupa un carácter (Ø)
            if b["tipo"].startswith("CORRIDA"):
                for t in payload["tramos_render"]:
                    if b["x_inicio"] <= t["x_inicio"] and b["x_fin"] >= t["x_fin"]:
                        xc = 0.5 * (t["x_inicio"] + t["x_fin"])
                        y_t = H + 0.08 if es_sup else y_fondo - 0.08 - h
                        self.draw_text_compact(etiqueta, self.X(xc), self.Y(y_t))
                        ocupadas.append((xc - ancho / 2, y_t - h / 2, xc + ancho / 2, y_t + h / 2))
                continue
            ap = payload["apoyos_render"][b["apoyo_idx"]] if b.get("apoyo_idx") is not None else None
            if ap is not None:                                            # sobre el tramo y no sobre el apoyo
                rangos = [(a0, a1) for a0, a1 in ((ap["x_fin"], b["x_fin"]), (b["x_inicio"], ap["x_inicio"])) if a1 - a0 > 0.05]
            else:
                rangos = [(b["x_inicio"], b["x_fin"])]
            bastones.append((RotuloBarra(b["id_barra"], tuple(rangos or [(b["x_inicio"], b["x_fin"])]), y_barra, es_sup, ancho, h), etiqueta))
        ubicados = ubicar_rotulos_barras([r for r, _ in bastones], lineas, ocupadas)
        for r, etiqueta in bastones:
            u = ubicados.get(r.id)
            if u is None:
                continue
            self.draw_text_compact(etiqueta, self.X(u.x), self.Y(u.y))

    def dibujar_estribos(self, payload: Dict[str, Any]) -> None:
        y_fondo = payload["geometria_global"]["y_fondo_min"]
        # El rótulo queda debajo de todas las filas de cotas inferiores
        filas_inf = max((c["fila"] for c in payload["cotas"]["bastones"] if c["cara"] == "inf"), default=0)
        for e in payload["estribos_render"]:
            for x in e["x_estribos"]:
                self.linea_estribo(self.X(x), self.Y(e["y_inferior"]), self.Y(e["y_superior"]))
            t = payload["tramos_render"][e["tramo_idx"]]
            xc = 0.5 * (t["x_inicio"] + t["x_fin"])
            s_conf = e["So"] if e["n_confinados"] > 0 else e["Snc"]
            self.dibujar_rotulo_estribos(self.X(xc), self.Y(y_fondo - 0.32 - 0.12 * filas_inf), e["diametro"], e["n_confinados"],
                                         s_conf, e["Snc"], s1=e["s1"], n_estribos=1,
                                         n_trans=e.get("n_transicion", 0), s_trans=e.get("S_transicion", 0.0))

    def dibujar_cotas(self, payload: Dict[str, Any]) -> None:
        """Cadenas de cotas nativas con ticks a 45°."""
        H = payload["geometria_global"]["altura_maxima"]
        y_fondo = payload["geometria_global"]["y_fondo_min"]
        ap0 = payload["apoyos_render"][0]
        y_base, y_tope = ap0["y_base"], ap0["y_tope"]
        cot = payload["cotas"]
        # Una sola fila arriba, como los planos de detalle: ancho de cada apoyo y luz libre de cada tramo
        for c in cot["caras"]:
            self.cota_lineal_cad(self.X(c["x1"]), self.Y(y_tope), self.X(c["x2"]), self.Y(y_tope),
                                 self.Y(y_tope + 0.20), texto_override=formatear_cota(c["valor"]))
        del y_base
        # Cadenas de bastones desde la cara del apoyo, con una línea de referencia hasta el extremo de cada barra
        for c in cot["bastones"]:
            if c["cara"] == "sup":
                y_c = H + 0.30 + 0.12 * c["fila"]
                self.cota_lineal_cad(self.X(c["x1"]), self.Y(H), self.X(c["x2"]), self.Y(H), self.Y(y_c),
                                     texto_override=formatear_cota(c["valor"]))
            else:
                y_c = y_fondo - 0.30 - 0.12 * c["fila"]
                self.cota_lineal_cad(self.X(c["x1"]), self.Y(y_fondo), self.X(c["x2"]), self.Y(y_fondo), self.Y(y_c),
                                     texto_override=formatear_cota(c["valor"]), text_below=True)
            self.linea(self.X(c["x_ref"]), self.Y(c["y_ref"]), self.X(c["x_ref"]), self.Y(y_c), LAY_COTAS, lt="HIDDEN", lt_scale=0.15)

    # Secciones transversales
    def dibujar_secciones(self, payload: Dict[str, Any], x_desde: float, x_rango: Optional[Tuple[float, float]] = None) -> float:
        """Las secciones distintas en fila a la derecha de la elevación (desde ``x_desde``, en el modelo), con su cara
        superior a la altura de la de la viga y la losa que llega a ella; ``x_rango``: solo los cortes de ese tramo.
        Devuelve el borde derecho de la última."""
        e = self.escala_secciones
        H = payload["geometria_global"]["altura_maxima"]
        letras = letras_secciones(payload["secciones_transversales"])
        vistas: set = set()
        x_izq = x_desde
        for s in payload["secciones_transversales"]:
            letra = letras[s["id_corte"]]
            if letra in vistas or (x_rango and not x_rango[0] <= float(s["x_global"]) <= x_rango[1]):
                continue                                  # sección repetida (o de otro tramo): solo su marca de corte
            vistas.add(letra)
            x_org_m = x_izq + (ALA_SECCION + 0.10) * e    # modelo: el alma, con el ala izquierda y la cota de h a su izquierda
            y_org_m = self.Y(H) - s["h"] * e

            def P(px: float, py: float, x0: float = x_org_m, y0: float = y_org_m) -> Tuple[float, float]:
                return x0 + px * e, y0 + py * e

            b_s, h_s = s["b"], s["h"]
            losa = LOSA_SECCION if h_s > LOSA_SECCION else 0.0
            contorno = ([(0.0, 0.0), (b_s, 0.0), (b_s, h_s - losa), (b_s + ALA_SECCION, h_s - losa), (b_s + ALA_SECCION, h_s),
                         (-ALA_SECCION, h_s), (-ALA_SECCION, h_s - losa), (0.0, h_s - losa)] if losa else s["contorno"])
            self.polilinea_cerrada([P(x, y) for x, y in contorno], LAY_CONCRETO)
            if losa:                                       # el alma continúa dentro de la losa
                for x in (0.0, b_s):
                    (a, b), (c, d) = P(x, h_s), P(x, h_s - losa)
                    self.linea(a, b, c, d, LAY_CONCRETO, lt="HIDDEN", lt_scale=0.15)
            # Estribo redondeado, con sus esquinas concéntricas a las barras de esquina
            xs_e, ys_e = [q[0] for q in s["estribo"]], [q[1] for q in s["estribo"]]
            ex0, ex1, ey0, ey1 = min(xs_e), max(xs_e), min(ys_e), max(ys_e)
            barras = [v for v in s["varillas"] if v.get("cara") != "lateral"]
            r = max(0.005, min((v["x"] for v in barras), default=ex0 + 0.01) - ex0)
            self.polilinea_cerrada([P(ex0 + r, ey0), P(ex1 - r, ey0), P(ex1, ey0 + r), P(ex1, ey1 - r),
                                    P(ex1 - r, ey1), P(ex0 + r, ey1), P(ex0, ey1 - r), P(ex0, ey0 + r)],
                                   LAY_ACERO, arcos=(1, 3, 5, 7))
            for seg in s["gancho_estribo"]:
                (a, b), (c, d) = P(*seg[0]), P(*seg[1])
                self.linea(a, b, c, d, LAY_ACERO)
            for v in s["varillas"]:                        # del color de su diámetro, como los planos de detalle
                cx, cy = P(v["x"], v["y"])
                self.color_forzado = aci_diametro(str(v.get("diametro") or ""))
                self.circulo_cad(cx, cy, max(0.006, v["r"] * e), LAY_ACERO)
            self.color_forzado = None
            xa, ya = P(0.0, 0.0)
            xb, yb = P(b_s, h_s)
            # Cotas medidas sobre la geometría real (sin escala), con el mismo estilo que las secciones de columnas
            self.cotas_seccion(xa, ya, xb - xa, yb - ya, P(b_s + ALA_SECCION, 0.0)[0] + 0.12)
            xc = 0.5 * (xa + xb)
            self.draw_text_compact(f"%%USECCIÓN-{letra}", xc, ya - 0.25, lay=LAY_TITULOS, h_text=H_TXT_GEN * 1.4)
            x_izq = P(b_s + ALA_SECCION, 0.0)[0] + 0.30 + SEP_SECCIONES_DERECHA
        return x_izq - SEP_SECCIONES_DERECHA

    def linea_rotura_vertical(self, x: float, y0: float, y1: float) -> None:
        """Línea de corte vertical con su quiebre al medio, como la rotura de las columnas."""
        ym, d = (y0 + y1) / 2.0, 0.04
        pts = [(x, y0), (x, ym - d), (x - d, ym - d / 2), (x + d, ym + d / 2), (x, ym + d), (x, y1)]
        for (a, b), (c, e) in zip(pts[:-1], pts[1:]):
            self.linea(a, b, c, e, LAY_CONCRETO)

    # API principal
    def dibujar_plano_continuo(self, payload: Dict[str, Any], punto: Optional[Punto] = None,
                               conectar: bool = True) -> Dict[str, Any]:
        """
        Plano completo de la viga continua.

        Con ``conectar=True`` (AutoCAD en vivo) pide el clic, arma el plano en un DXF en memoria con origen en ese punto y
        lo importa de una sola vez (``insertar_plano``). Con ``conectar=False`` dibuja en el documento ya inyectado
        (``usar_documento``) en ``punto``.
        """
        if conectar:
            estado = self.insertar_plano(lambda x, y: self._dibujar(payload, x, y), punto,
                                         "Seleccione el punto de inserción de la viga continua (fondo, cara exterior):")
            return estado if estado.get("generado") else {**estado, "entidades_creadas": 0}
        if punto is None:
            punto = self.pedir_punto("Seleccione el punto de inserción de la viga continua (fondo, cara exterior):")
        if punto is None:   # Esc en AutoCAD: no se dibuja en el origen (0, 0, 0) sobre lo que haya en el dibujo
            return {"generado": False, "cancelado": True, "entidades_creadas": 0, "mensaje": "Operación cancelada por el usuario."}
        return self._dibujar(payload, float(punto[0]), float(punto[1]))

    def dibujar_planos_continuos(self, payloads: Sequence[Dict[str, Any]], punto: Optional[Punto] = None,
                                 separacion: float = 1.2) -> Dict[str, Any]:
        """
        Varias vigas (todos los ejes) en una sola acción: un solo clic, un solo DXF en memoria y una sola importación.
        Las vigas van en filas hacia abajo desde el punto (las cortas lado a lado), con ``separacion`` metros libres.
        """
        def dibujar(x: float, y: float) -> Dict[str, Any]:
            return self._dibujar_varias(payloads, x, y, separacion)
        estado = self.insertar_plano(dibujar, punto, f"Seleccione el punto de inserción de las {len(payloads)} vigas (esquina superior izquierda):")
        return estado if estado.get("generado") else {**estado, "vigas": 0}

    def _medidas_dibujo(self, pl: Dict[str, Any]) -> Tuple[float, float, float]:
        """(ancho, alto sobre el origen, alto bajo el origen) del dibujo de una viga, en m del modelo."""
        pl = self._recortar_apoyos(pl)
        aps = pl["apoyos_render"]
        self.acortes = self.acortes_de(pl)
        ox, self.ox = self.ox, 0.0
        largo = self.X(pl["geometria_global"]["largo_total"])
        self.ox = ox
        n_sec = len(set(letras_secciones(pl["secciones_transversales"]).values()))
        b_sec = max((s["b"] for s in pl["secciones_transversales"]), default=0.3) * self.escala_secciones
        ancho = largo + SEP_SECCIONES_DERECHA + n_sec * (b_sec + 2 * ALA_SECCION * self.escala_secciones + 0.40 + SEP_SECCIONES_DERECHA)
        arriba = max(float(a["y_tope"]) for a in aps) + 0.45
        abajo = -(self.y_titulo(pl) - 0.30)
        return ancho, arriba, abajo

    def _dibujar_varias(self, payloads: Sequence[Dict[str, Any]], x: float, y: float, separacion: float) -> Dict[str, Any]:
        """Vigas en filas hacia abajo, con ``separacion`` libre entre filas: las cortas van lado a lado mientras quepan
        en el ancho de la más larga, separadas por una línea vertical, como los planos de detalle."""
        medidas = [self._medidas_dibujo(pl) for pl in payloads]
        ancho_max = max((m[0] for m in medidas), default=0.0)
        filas: List[List[int]] = []
        for k, (w, _, _) in enumerate(medidas):
            if filas and sum(medidas[i][0] + separacion for i in filas[-1]) + w <= ancho_max + 1e-6:
                filas[-1].append(k)
            else:
                filas.append([k])
        n, yi = 0, y
        for fila in filas:
            arriba = max(medidas[k][1] for k in fila)
            abajo = max(medidas[k][2] for k in fila)
            xi = x
            for j, k in enumerate(fila):
                if j:                                       # línea que separa las vigas de una fila
                    self.linea(xi - separacion / 2, yi, xi - separacion / 2, yi - arriba - abajo, LAY_TEXTO_GEN)
                n += int(self._dibujar(payloads[k], xi, yi - arriba)["entidades_creadas"])
                xi += medidas[k][0] + separacion
            yi -= arriba + abajo + separacion
        return {"generado": True, "vigas": len(payloads), "filas": len(filas), "entidades_dibujadas": n}

    def generar_dxf_varias(self, payloads: Sequence[Dict[str, Any]], separacion: float = 1.2) -> DocumentoDXF:
        dxf = self.nuevo_dxf()
        self._dibujar_varias(payloads, 0.0, 0.0, separacion)
        return dxf

    def generar_dxf(self, payload: Dict[str, Any]) -> DocumentoDXF:
        """Plano completo en un DXF en memoria, con origen en el fondo de la cara exterior del primer apoyo."""
        dxf = self.nuevo_dxf()
        self._dibujar(payload, 0.0, 0.0)
        return dxf

    @staticmethod
    def _recortar_apoyos(payload: Dict[str, Any]) -> Dict[str, Any]:
        """Copia del payload con los elementos verticales más bajos: tope menos RECORTE_APOYO_SUP y base más
        RECORTE_APOYO_INF. Quedan siempre fuera de la viga (tope sobre H, base bajo el fondo)."""
        H = payload["geometria_global"]["altura_maxima"]
        y_fondo = payload["geometria_global"]["y_fondo_min"]
        apoyos = []
        for ap in payload["apoyos_render"]:
            ap = dict(ap)
            ap["y_tope"] = round(max(ap["y_tope"] - RECORTE_APOYO_SUP, H + 0.20), 4)
            ap["y_base"] = round(min(ap["y_base"] + RECORTE_APOYO_INF, y_fondo - 0.20), 4)
            apoyos.append(ap)
        return {**payload, "apoyos_render": apoyos}

    def _dibujar(self, payload: Dict[str, Any], ox: float, oy: float) -> Dict[str, Any]:
        """Dibuja todo el plano en el documento actual con el origen del payload en (ox, oy)."""
        payload = self._recortar_apoyos(payload)
        self.ox, self.oy = ox, oy
        self.acortes = self.acortes_de(payload)
        n0 = int(safe_com(lambda: self.ms.Count, 0) or 0)
        n_msp = len(self.doc.msp) if hasattr(self.doc, "msp") else 0
        tramo = payload.get("tramo_plano")             # solo ese tramo: entre los centros de sus apoyos
        aps = payload["apoyos_render"]
        corte = (float(aps[tramo]["eje_x"]), float(aps[tramo + 1]["eje_x"])) if tramo is not None and 0 <= tramo < len(aps) - 1 else None
        x_tit = corte[0] if corte else 0.0

        gg = payload["geometria_global"]
        self.dibujar_apoyos(payload)
        self.dibujar_concreto_viga(payload)
        self.dibujar_vigas_cruzadas(payload)
        self.dibujar_eje_viga(payload)
        self.dibujar_barras(payload)
        self.dibujar_estribos(payload)
        self.dibujar_cotas(payload)
        for a, b in self.acortes:                          # apoyo largo acortado: línea de corte a su centro
            ap = next(q for q in payload["apoyos_render"] if abs(float(q["x_inicio"]) - a) < 1e-9)
            self.linea_rotura_vertical(self.X((a + b) / 2), self.Y(ap["y_base"]), self.Y(ap["y_tope"]))
        if corte and hasattr(self.doc, "recortar_x"):
            self.doc.recortar_x(self.X(corte[0]), self.X(corte[1]), n_msp)   # el título y las secciones van después
            for xc in corte:                                # línea de corte en cada borde
                self.linea_rotura_vertical(self.X(xc), self.Y(gg["y_fondo_min"] - 0.15), self.Y(gg["altura_maxima"] + 0.15))
        # Secciones a la derecha y título abajo a la izquierda, bajo los rótulos de estribos y los apoyos
        x_fin = self.X(corte[1] if corte else gg["largo_total"])
        borde = self.dibujar_secciones(payload, x_fin + SEP_SECCIONES_DERECHA, corte)
        y_tit = self.y_titulo(payload)
        self.draw_text_compact(titulo_viga(payload["viga"]["nombre"], payload.get("niveles_edificio") or ())
                               + (f" - TRAMO {tramo + 1}" if corte else ""), self.X(x_tit), self.Y(y_tit),
                               lay=LAY_TITULOS, h_text=H_TXT_TITULO, align="left")
        self.draw_text_compact(f"ESC.=1/{int(round(self.escala))}", self.X(x_tit), self.Y(y_tit - 0.14), lay=LAY_TEXTO_GEN, align="left")
        safe_com(lambda: self.doc.Regen(1))

        n1 = int(safe_com(lambda: self.ms.Count, 0) or 0)
        return {"generado": True, "punto_insercion": [self.ox, self.oy], "entidades_creadas": n1 - n0,
                "largo_total": gg["largo_total"], "n_secciones": len(payload["secciones_transversales"]),
                "ancho_dibujo": round(borde - self.ox, 3)}

    @staticmethod
    def acortes_de(payload: Dict[str, Any]) -> List[Tuple[float, float]]:
        """Apoyos (placas) de más de LARGO_APOYO_CORTAR: se dibujan acortados, con línea de corte."""
        return [(float(a["x_inicio"]), float(a["x_fin"])) for a in payload["apoyos_render"]
                if float(a["x_fin"]) - float(a["x_inicio"]) > LARGO_APOYO_CORTAR]

    @staticmethod
    def y_titulo(payload: Dict[str, Any]) -> float:
        """Línea base del título (payload): bajo los rótulos de estribos y bajo la base de los apoyos."""
        y_fondo = payload["geometria_global"]["y_fondo_min"]
        filas_inf = max((c["fila"] for c in payload["cotas"]["bastones"] if c["cara"] == "inf"), default=0)
        y_base = min(float(a["y_base"]) for a in payload["apoyos_render"])
        return min(y_fondo - 0.32 - 0.12 * filas_inf, y_base) - 0.30


def dibujar_plano_continuo(payload: Dict[str, Any], punto: Optional[Punto] = None,
                           escala_secciones: float = 1.0) -> Dict[str, Any]:
    """Atajo: conecta con AutoCAD activo, pide el punto (si no se da) y dibuja el plano continuo."""
    gen = GeneradorPlanoContinuoAutoCAD(escala_secciones=escala_secciones)
    return gen.dibujar_plano_continuo(payload, punto=punto)
