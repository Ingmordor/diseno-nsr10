# -*- coding: utf-8 -*-
"""Signo del sismo espectral por el modo dominante (para la cimentación).

La combinación modal (CQC/SRSS) entrega cada fuerza en valor absoluto: se pierde el par de volteo entre columnas y la
relación entre el signo de P y el de M de un mismo elemento. Cada fuerza conserva su magnitud espectral y toma el signo
que tiene en el modo con mayor masa participativa en la dirección del sismo. Como el modo es el mismo para todos los
elementos, los signos relativos (compresión en un lado, tracción en el otro) quedan correctos; el signo global no
importa porque las combinaciones usan ±S.

CSI recomienda llevar a SAFE el sismo como caso estático con signo: los casos no lineales (levantamiento) no se pueden
armar con combinaciones espectrales (CSI Knowledge Base, «Import response-spectrum load case from ETABS into SAFE»).
"""
from __future__ import annotations

from typing import Dict, List, Optional, Sequence, Tuple


def firmar(espectral: Sequence[float], modal: Sequence[float], tol: float = 1e-9) -> List[float]:
    """Magnitud espectral con el signo del modo dominante, componente a componente (sin dato modal: positivo)."""
    return [abs(float(e)) * (-1.0 if float(m) < -tol else 1.0) for e, m in zip(espectral, modal)]


def modos_dominantes(filas: Sequence[Tuple[int, float, float]]) -> Dict[str, Optional[int]]:
    """(número de modo, UX, UY) → modo de mayor masa participativa en X y en Y."""
    if not filas:
        return {"SX": None, "SY": None}
    mx = max(filas, key=lambda f: f[1])
    my = max(filas, key=lambda f: f[2])
    return {"SX": int(mx[0]), "SY": int(my[0])}
