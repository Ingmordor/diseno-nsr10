# -*- coding: utf-8 -*-
"""
Ubicación de los rótulos de bastones (cantidad y diámetro) sobre el alzado de la viga, sin dependencias de CAD.

Es la misma regla de la vista «Armado longitudinal» de la app, en metros (y hacia arriba): cada rótulo va pegado a SU
barra, sobre el tramo libre (no sobre el apoyo), bajo la barra si es de la cara superior y sobre ella si es de la
inferior. Si ahí chocaría con otro rótulo o taparía la línea de otra barra, se prueba a otras posiciones a lo largo de
la barra, al otro lado y alejándose por niveles; si se aleja, lleva una guía fina hasta su barra.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List, Optional, Sequence, Tuple

Caja = Tuple[float, float, float, float]          # x0, y0, x1, y1
GAP = 0.012                                       # m entre la barra y el rótulo pegado a ella
PASO_NIVEL = 0.052                                # m entre niveles cuando el rótulo se aleja de su barra
FRACCIONES = (0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9)


@dataclass(frozen=True)
class RotuloBarra:
    id: str
    rangos: Tuple[Tuple[float, float], ...]       # tramos libres de la barra donde puede ir el texto
    y_barra: float
    abajo: bool                                   # preferencia: bajo la barra (cara superior) o sobre ella (inferior)
    ancho: float
    alto: float


@dataclass(frozen=True)
class LineaBarra:
    id: str
    x0: float
    x1: float
    y: float


@dataclass(frozen=True)
class UbicacionRotulo:
    x: float                                      # centro del texto
    y: float                                      # centro del texto
    guia: Optional[Tuple[float, float, float, float]]   # (x, y1, x, y2) hasta la barra, si se alejó


def ubicar_rotulos_barras(rotulos: Sequence[RotuloBarra], lineas: Sequence[LineaBarra],
                          ocupadas: List[Caja]) -> Dict[str, UbicacionRotulo]:
    """Posición de cada rótulo. ``ocupadas`` (cajas ya usadas, p. ej. los rótulos de las corridas) se amplía."""
    res: Dict[str, UbicacionRotulo] = {}

    def libre(r: RotuloBarra) -> float:
        return sum(max(0.0, b - a) for a, b in r.rangos)

    for r in sorted(rotulos, key=libre):                              # primero los de menos espacio (bastones cortos)
        mejor: Optional[Tuple[float, UbicacionRotulo, Caja]] = None
        rangos = r.rangos or ((0.0, 0.0),)
        for lado, castigo in ((-1 if r.abajo else 1, 0.0), (1 if r.abajo else -1, 40.0)):   # -1: bajo la barra
            for nivel in range(3):
                y_ini = (r.y_barra - GAP - r.alto - nivel * PASO_NIVEL if lado < 0 else r.y_barra + GAP + nivel * PASO_NIVEL)
                for a, b in rangos:
                    for f in FRACCIONES:
                        x = (min(b - r.ancho / 2, max(a + r.ancho / 2, a + (b - a) * f)) if b - a > r.ancho else (a + b) / 2)
                        caja: Caja = (x - r.ancho / 2 - 0.004, y_ini - 0.004, x + r.ancho / 2 + 0.004, y_ini + r.alto + 0.004)
                        choques = sum(1 for x0, y0, x1, y1 in ocupadas if x0 < caja[2] and caja[0] < x1 and y0 < caja[3] and caja[1] < y1)
                        cruces = sum(1 for ln in lineas if ln.id != r.id and caja[1] < ln.y < caja[3] and ln.x0 < caja[2] and caja[0] < ln.x1)
                        costo = choques * 1000 + cruces * 300 + castigo + nivel * 60 + abs(f - 0.5) * 10
                        if mejor is None or costo < mejor[0]:
                            guia = None if nivel == 0 else (x, r.y_barra, x, y_ini + r.alto if lado < 0 else y_ini)
                            mejor = (costo, UbicacionRotulo(x, y_ini + r.alto / 2, guia), caja)
                        if costo < 1:
                            break
                    if mejor and mejor[0] < 1:
                        break
                if mejor and mejor[0] < 1:
                    break
            if mejor and mejor[0] < 1:
                break
        if mejor:
            ocupadas.append(mejor[2])
            res[r.id] = mejor[1]
    return res
