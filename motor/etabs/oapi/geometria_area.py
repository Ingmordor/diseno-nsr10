"""Clasificación geométrica de elementos área de ETABS. Módulo puro, sin ETABS."""

from __future__ import annotations

import math
from typing import Sequence

NZ_VERTICAL = 0.05     # |nz| menor: el plano es vertical (hasta ~3° de desplome)
NZ_HORIZONTAL = 0.995  # |nz| mayor: el plano es horizontal (hasta ~6° de pendiente)
ORIENTACION_MURO = 1   # eAreaDesignOrientation.Wall


def normal_unitaria_z(poly: Sequence[Sequence[float]]) -> float:
    """Componente vertical de la normal unitaria del polígono (Newell); -1 si el polígono está degenerado."""
    nx = ny = nz = 0.0
    for k, a in enumerate(poly):
        b = poly[(k + 1) % len(poly)]
        nx += (a[1] - b[1]) * (a[2] + b[2])
        ny += (a[2] - b[2]) * (a[0] + b[0])
        nz += (a[0] - b[0]) * (a[1] + b[1])
    largo = math.sqrt(nx * nx + ny * ny + nz * nz)
    return nz / largo if largo > 1e-9 else -1.0


def clasificar_area(poly: Sequence[Sequence[float]], orientacion: int) -> str:
    """
    "muro", "losa" o "rampa" según el plano real del área.

    Manda la geometría: ETABS reporta como Wall áreas inclinadas (tramos de escalera), que no son muros. La orientación
    de diseño solo decide si el polígono está degenerado y no define un plano.
    """
    nz = normal_unitaria_z(poly)
    if nz == -1.0:
        return "muro" if orientacion == ORIENTACION_MURO else "losa"
    if abs(nz) >= NZ_HORIZONTAL:
        return "losa"
    return "muro" if abs(nz) <= NZ_VERTICAL else "rampa"
