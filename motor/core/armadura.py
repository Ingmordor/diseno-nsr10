# -*- coding: utf-8 -*-
"""Módulo de Refuerzo, Varillas Comerciales y Agrupamiento de Armaduras."""

import math
import re
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

from .constantes import TABLA_ACEROS

class BarraComercial:
    """Representa una varilla de refuerzo con su diámetro nominal y área."""

    def __init__(self, denominacion: str):
        self.denom = str(denominacion).strip()
        data = TABLA_ACEROS.get(self.denom, {'area': 0.0, 'diam': 0.0, 'nom': self.denom})
        self.area = float(data['area'])
        self.diam = float(data['diam'])
        self.nom = str(data['nom'])

    def __repr__(self):
        return f"<Barra {self.nom} (db={self.diam} cm, As={self.area} cm²)>"


class GrupoBastones:
    """
    Agrupa varillas por diámetro para bastones escalonados multidiámetro:
    Ordenado de mayor diámetro (más largo, base) a menor diámetro (más corto).
    """

    @staticmethod
    def desglosar_grupos(lista_barras: list) -> list:
        """
        Desglosa una lista de tuplas (cant, denom) en grupos homogéneos por diámetro.
        Retorna lista de diccionarios ordenados por diámetro descendente:
        [{'diam': '3/4"', 'cant': 2, 'db': 1.905, 'area': 6.00, 'txt': '2Ø3/4"'}, ...]
        """
        if not lista_barras:
            return []
        mapa = {}
        for item in lista_barras:
            if isinstance(item, (list, tuple)) and len(item) == 2:
                n, d = item
                if n > 0 and d in TABLA_ACEROS and TABLA_ACEROS[d]['area'] > 0:
                    mapa[d] = mapa.get(d, 0) + int(n)
        if not mapa:
            return []

        grupos = []
        for d, n in mapa.items():
            db = TABLA_ACEROS[d]['diam']
            area_unit = TABLA_ACEROS[d]['area']
            grupos.append({
                'diam': d,
                'cant': n,
                'db': db,
                'area': n * area_unit,
                'txt': f"{n}Ø{d}",
                'txt_cad': f"{n}%%C{d.replace('\"', '')}\""
            })
        # Orden descendente por diámetro
        grupos.sort(key=lambda g: g['db'], reverse=True)
        return grupos


class ArmaduraRefuerzo:
    """Clase utilitaria para formateo, cálculo de áreas y optimización de varillas."""

    @staticmethod
    def formatear_texto(lista_barras: list) -> str:
        """Formatea [(2, '5/8"'), (1, '3/4"')] a '2Ø5/8" + 1Ø3/4"'."""
        partes = []
        for item in lista_barras:
            if isinstance(item, (list, tuple)) and len(item) == 2:
                c, d = item
                if c > 0 and d in TABLA_ACEROS and TABLA_ACEROS[d]['area'] > 0:
                    partes.append(f"{c}Ø{d}")
        return " + ".join(partes) if partes else "-"

    @staticmethod
    def formatear_texto_cad(lista_barras: list) -> str:
        """Formatea [(2, '5/8"'), (1, '3/4"')] a '2%%C5/8\" + 1%%C3/4\"' para AutoCAD."""
        partes = []
        for item in lista_barras:
            if isinstance(item, (list, tuple)) and len(item) == 2:
                c, d = item
                if c > 0 and d in TABLA_ACEROS and TABLA_ACEROS[d]['area'] > 0:
                    d_clean = d.replace('"', '')
                    partes.append(f"{c}%%C{d_clean}\"")
        return " + ".join(partes) if partes else "-"

    @staticmethod
    def calcular_area(lista_barras: list) -> float:
        """Calcula el área total de acero en cm²."""
        area = 0.0
        for item in lista_barras:
            if isinstance(item, (list, tuple)) and len(item) == 2:
                c, d = item
                area += c * TABLA_ACEROS.get(d, {}).get('area', 0.0)
        return round(area, 3)

    @staticmethod
    def diametro_maximo(lista_barras: list) -> float:
        """Obtiene el diámetro máximo en cm de las barras especificadas."""
        d_max = 0.0
        for item in lista_barras:
            if isinstance(item, (list, tuple)) and len(item) == 2:
                c, d = item
                if c > 0 and d in TABLA_ACEROS:
                    d_max = max(d_max, TABLA_ACEROS[d]['diam'])
        return d_max

    @staticmethod
    def max_barras_capa(b_ancho: float, d_nom: str, rec: float = 4.0, dest: float = 0.95, s_min: float = 2.5) -> int:
        """Calcula cuántas barras de diámetro d_nom caben en una capa libre en ancho b_ancho."""
        if d_nom not in TABLA_ACEROS or TABLA_ACEROS[d_nom]['diam'] <= 0.0:
            return 2
        db = TABLA_ACEROS[d_nom]['diam']
        s = max(s_min, db, (4.0 / 3.0) * 1.905)
        ancho_util = b_ancho - 2.0 * rec - 2.0 * dest
        if ancho_util < db:
            return 1
        n = int((ancho_util + s) / (db + s))
        return max(2, n)


class SelectorVarillas:
    """
    Selección automática de varillas comerciales para acero corrido y bastones,
    respetando las listas de diámetros permitidos y el espaciamiento libre por capa.
    """

    def __init__(self, b_cm: float, rec_libre: float = 4.0, d_estribo_cm: float = 0.95,
                 max_barras_por_grupo: int = 6) -> None:
        self.b = float(b_cm)
        self.rec = float(rec_libre)
        self.dest = float(d_estribo_cm)
        self.max_por_grupo = int(max_barras_por_grupo)

    def max_barras_capa(self, d_nom: str) -> int:
        return ArmaduraRefuerzo.max_barras_capa(self.b, d_nom, self.rec, self.dest)

    @staticmethod
    def _ordenar_por_area(diametros: Sequence[str]) -> List[str]:
        validos = [d for d in diametros if d in TABLA_ACEROS and TABLA_ACEROS[d]['area'] > 0]
        return sorted(validos, key=lambda d: TABLA_ACEROS[d]['area'])

    @staticmethod
    def separacion_max_fisuras(fy: float, cc_cm: float) -> float:
        """Separación máxima entre centros de las barras de la cara en tracción (cm), ACI 318 24.3.2:
        s ≤ 380·(280/fs) − 2.5·cc ≤ 300·(280/fs) (mm, MPa), con fs = 2/3·fy y cc el recubrimiento libre de la barra."""
        r = 280.0 / ((2.0 / 3.0) * fy * 0.0980665)
        return min(38.0 * r - 2.5 * cc_cm, 30.0 * r)

    def seleccionar_corrida_optima(self, As_req: float, diametros: Sequence[str], s_max_cm: float) -> Dict[str, Any]:
        """
        Acero corrido que cubre As_req con la menor cantidad de barras y, a igual cantidad, la menor área: n ≥ 2 (E.060
        21.4.4.1 y 21.5.2.1) y las barras a no más de ``s_max_cm`` entre centros (control de fisuras: una viga ancha
        lleva 3 o 4 corridas aunque 2 alcancen). Pocas barras gruesas dejan sitio en la capa a los bastones. Si
        ninguna combinación de una capa cubre, la de mayor área (los bastones completan).
        """
        orden = self._ordenar_por_area(diametros)
        if not orden:
            raise ValueError("No hay diámetros válidos para el acero corrido.")
        candidatos: List[Tuple[int, str]] = []
        for d in orden:
            area, db = TABLA_ACEROS[d]['area'], TABLA_ACEROS[d]['diam']
            n_capa = self.max_barras_capa(d)
            n_sep = 1 + math.ceil(max(0.0, self.b - 2.0 * (self.rec + self.dest) - db) / s_max_cm - 1.0e-9)
            n = max(2, min(n_sep, n_capa), math.ceil(As_req / area - 1.0e-9))
            candidatos.append((min(n, n_capa), d))
        area = lambda c: c[0] * TABLA_ACEROS[c[1]]['area']
        cubren = [c for c in candidatos if area(c) >= As_req - 1.0e-6]
        if cubren:
            n, elegido = min(cubren, key=lambda c: (c[0], area(c)))
        else:
            n, elegido = max(candidatos, key=area)
        return self.seleccionar_corrida(As_req, n, [elegido])

    def seleccionar_corrida(self, As_req: float, n_barras: int, diametros: Sequence[str]) -> Dict[str, Any]:
        """
        Acero corrido: n_barras fijas por la regla de ancho; se toma el menor diámetro permitido
        que cubre As_req. Si ninguno alcanza se adopta el mayor (los bastones cubren la diferencia).
        """
        orden = self._ordenar_por_area(diametros)
        if not orden:
            raise ValueError("No hay diámetros válidos para el acero corrido.")
        elegido = orden[-1]
        for d in orden:
            if n_barras * TABLA_ACEROS[d]['area'] >= As_req - 1.0e-6:
                elegido = d
                break
        area = n_barras * TABLA_ACEROS[elegido]['area']
        return {
            'barras': [(n_barras, elegido)], 'diametro': elegido, 'cantidad': n_barras,
            'area': round(area, 3), 'db': TABLA_ACEROS[elegido]['diam'],
            'cubre_requerido': area >= As_req - 1.0e-6, 'As_req': As_req,
            'texto': f"{n_barras}Ø{elegido}",
        }

    def _capas(self, n_existentes: int, combinacion: Sequence[Tuple[int, str]], partir: bool = True) -> Optional[int]:
        """Número de capas necesario para alojar las barras existentes + la combinación (None si no cabe).
        ``partir``: un diámetro único puede repartirse entre las dos capas (bastones: el detallador lo divide en dos
        escalones); con dos diámetros, o sin partir (balancines), cada uno va entero en una capa, del mayor al menor,
        como lo asigna el detallador."""
        d_mayor = max((d for _, d in combinacion), key=lambda d: TABLA_ACEROS[d]['diam'])
        n_capa = self.max_barras_capa(d_mayor)
        n_total = n_existentes + sum(n for n, _ in combinacion)
        if n_total <= n_capa:
            return 1
        if partir and len(combinacion) == 1:
            return 2 if n_total - n_capa <= n_capa else None
        libres, capa2 = n_capa - n_existentes, 0
        for n, _ in sorted(combinacion, key=lambda item: TABLA_ACEROS[item[1]]['diam'], reverse=True):
            if n <= libres:
                libres -= n
            else:
                capa2 += n
        return 2 if capa2 <= n_capa else None

    def seleccionar_adicional(self, As_req: float, diametros: Sequence[str], n_existentes: int = 2,
                              max_diametros: int = 2, tope: Optional[Callable[[int, float], float]] = None,
                              partir: bool = True) -> Optional[Dict[str, Any]]:
        """
        Combinación óptima de bastones (1 o 2 diámetros) que cubre As_req (cm²).
        Prioridad: que no pase el As máximo de la sección (``tope(capas, db)``: As adicional máximo con esas capas y
        la barra más gruesa, que fijan d; E.060 10.3.4) → menor número de capas → menor área (menor exceso) → menos barras.
        Retorna None si As_req <= 0.
        """
        if As_req <= 1.0e-6:
            return None
        orden = self._ordenar_por_area(diametros)
        candidatos: List[List[Tuple[int, str]]] = []
        for d in orden:
            for n in range(1, self.max_por_grupo + 1):
                candidatos.append([(n, d)])
        if max_diametros >= 2:
            for i, d1 in enumerate(orden):
                for d2 in orden[i + 1:]:
                    for n1 in range(1, 4):
                        for n2 in range(1, 4):
                            candidatos.append([(n2, d2), (n1, d1)])

        mejor: Optional[Tuple[Tuple[bool, int, float, int], List[Tuple[int, str]], int]] = None
        for comb in candidatos:
            area = sum(n * TABLA_ACEROS[d]['area'] for n, d in comb)
            if area < As_req - 1.0e-6:
                continue
            capas = self._capas(n_existentes, comb, partir)
            if capas is None:
                continue
            excede = tope is not None and area > tope(capas, max(TABLA_ACEROS[d]['diam'] for _, d in comb)) + 1.0e-6
            clave = (excede, capas, round(area, 2), sum(n for n, _ in comb))
            if mejor is None or clave < mejor[0]:
                mejor = (clave, comb, capas)

        if mejor is None:
            d_max = orden[-1]
            n_capa = self.max_barras_capa(d_max)
            n = max(1, 2 * n_capa - n_existentes) if partir else n_capa
            comb = [(n, d_max)]
            capas = 2
            cubre = False
        else:
            _, comb, capas = mejor
            cubre = True
        comb = sorted(comb, key=lambda item: TABLA_ACEROS[item[1]]['diam'], reverse=True)
        area = sum(n * TABLA_ACEROS[d]['area'] for n, d in comb)
        return {
            'barras': comb, 'area': round(area, 3), 'capas': capas, 'cubre_requerido': cubre,
            'As_req': As_req, 'texto': ArmaduraRefuerzo.formatear_texto(comb),
            'n_barras': sum(n for n, _ in comb),
        }
