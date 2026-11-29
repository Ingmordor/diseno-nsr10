# -*- coding: utf-8 -*-
"""Cargas en la base: resultante por caso de cada columna y de cada placa (pier) del primer piso.

Fuerzas del elemento sobre la cimentación en globales, z hacia arriba: ``[Fx, Fy, Fz, Mx, My, Mz]``. ETABS entrega la
fuerza interna en la cara positiva de la sección (eje 1 hacia arriba), que es lo que el elemento aplica sobre lo que
está debajo: Fz = P (P < 0 compresión empuja hacia abajo). Ejes locales 2 y 3 en planta según el ángulo.
Se usan resultantes (no reacciones por nudo) porque el espectral por nudo pierde el signo del par de un muro.
Una placa son todos sus paneles de la base con la misma etiqueta de pier.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence, Tuple

from ..etabs.schemas import ColumnaDTO, EdificioDTO, PlacaDTO

P2 = Tuple[float, float]


@dataclass
class CargaElemento:
    id: str                       # columna: id del DTO; placa: etiqueta del pier
    tipo: str                     # "columna" | "placa"
    huella: List[P2]
    piezas: List[List[P2]]        # rectángulos que forman la huella (paneles de la placa)
    cx: float
    cy: float
    casos: Dict[str, List[float]] = field(default_factory=dict)   # caso → [Fx, Fy, Fz, Mx, My, Mz]
    etiqueta: str = ""

    def caja(self) -> Tuple[float, float, float, float]:
        xs, ys = [p[0] for p in self.huella], [p[1] for p in self.huella]
        return min(xs), min(ys), max(xs), max(ys)


def vector_global(v: Sequence[float], angulo_grados: float) -> List[float]:
    """[P, V2, V3, T, M2, M3] (ETABS) → [Fx, Fy, Fz, Mx, My, Mz] con el eje 2 a ``angulo`` de +X."""
    p, v2, v3, t, m2, m3 = (list(v) + [0.0] * 6)[:6]
    c, s = math.cos(math.radians(angulo_grados)), math.sin(math.radians(angulo_grados))
    return [v2 * c - v3 * s, v2 * s + v3 * c, p, m2 * c - m3 * s, m2 * s + m3 * c, t]


def nivel_base(ed: EdificioDTO) -> Optional[str]:
    return min(ed.niveles, key=lambda n: n.z).nombre if ed.niveles else None


def rectangulo(cx: float, cy: float, a: float, b: float, angulo: float = 0.0) -> List[P2]:
    c, s = math.cos(math.radians(angulo)), math.sin(math.radians(angulo))
    return [(cx + c * x - s * y, cy + s * x + c * y) for x, y in ((-a / 2, -b / 2), (a / 2, -b / 2), (a / 2, b / 2), (-a / 2, b / 2))]


def huella_columna(c: ColumnaDTO) -> List[P2]:
    return rectangulo(c.x + c.dx_fisico, c.y + c.dy_fisico, c.bx, c.by, c.angulo)


def huella_panel(p: PlacaDTO) -> List[P2]:
    L = math.hypot(p.x2 - p.x1, p.y2 - p.y1) or 1.0
    nx, ny = -(p.y2 - p.y1) / L * p.espesor / 2, (p.x2 - p.x1) / L * p.espesor / 2
    return [(p.x1 + nx, p.y1 + ny), (p.x2 + nx, p.y2 + ny), (p.x2 - nx, p.y2 - ny), (p.x1 - nx, p.y1 - ny)]


def area_y_centroide(pol: Sequence[P2]) -> Tuple[float, float, float]:
    n = len(pol)
    a = sx = sy = 0.0
    for i in range(n):
        (x1, y1), (x2, y2) = pol[i], pol[(i + 1) % n]
        cr = x1 * y2 - x2 * y1
        a, sx, sy = a + cr / 2, sx + (x1 + x2) * cr / 6, sy + (y1 + y2) * cr / 6
    return a, sx, sy


def centroide(piezas: Sequence[Sequence[P2]]) -> P2:
    A = sx = sy = 0.0
    for pol in piezas:
        a, x, y = area_y_centroide(pol)
        A, sx, sy = A + a, sx + x, sy + y
    return (sx / A, sy / A) if abs(A) > 1e-12 else tuple(piezas[0][0])  # type: ignore[return-value]


def cargas_base(ed: EdificioDTO, huellas: Optional[Dict[str, List[P2]]] = None) -> Dict[str, CargaElemento]:
    """Columnas y placas que arrancan en la base, con sus fuerzas por caso en globales.

    ``huellas``: posición física de las columnas que manda la app (con los desplazamientos de apoyos).
    Las placas sin fuerzas por caso se omiten (la app avisa «Reimportar de ETABS»).
    """
    base = nivel_base(ed)
    out: Dict[str, CargaElemento] = {}
    for c in ed.columnas:
        if base is None or c.nivel not in (None, base):
            continue
        hu = [tuple(p) for p in (huellas or {}).get(c.id) or huella_columna(c)]
        casos = {k: vector_global(v.get("inf") or [0.0] * 6, c.angulo) for k, v in c.fuerzas_casos.items()}
        cx, cy = centroide([hu])
        out[c.id] = CargaElemento(c.id, "columna", hu, [hu], cx, cy, casos, c.label)  # type: ignore[arg-type]
    grupos: Dict[str, List[PlacaDTO]] = {}
    for p in ed.placas:
        if p.nivel in (None, base) and p.material == "concreto":
            grupos.setdefault(p.label or p.id, []).append(p)
    for etiqueta, paneles in grupos.items():
        ref = next((p for p in paneles if p.fuerzas_casos), None)
        if ref is None:
            continue
        largo = max(paneles, key=lambda p: math.hypot(p.x2 - p.x1, p.y2 - p.y1))
        ang = ref.angulo_pier if ref.angulo_pier is not None else math.degrees(math.atan2(largo.y2 - largo.y1, largo.x2 - largo.x1))
        piezas = [huella_panel(p) for p in paneles]
        cx, cy = centroide(piezas)
        casos = {k: vector_global(v, ang) for k, v in ref.fuerzas_casos.items()}
        out[etiqueta] = CargaElemento(etiqueta, "placa", [q for pz in piezas for q in pz], piezas, cx, cy, casos, etiqueta)
    return out


def placas_sin_fuerzas(ed: EdificioDTO) -> List[str]:
    base = nivel_base(ed)
    con = {p.label for p in ed.placas if p.fuerzas_casos}
    return sorted({p.label for p in ed.placas if p.nivel in (None, base) and p.material == "concreto"} - con)


def combinar(casos: Dict[str, List[float]], factores: Dict[str, float]) -> List[float]:
    v = [0.0] * 6
    for k, f in factores.items():
        for i, x in enumerate(casos.get(k) or [0.0] * 6):
            v[i] += f * x
    return v
