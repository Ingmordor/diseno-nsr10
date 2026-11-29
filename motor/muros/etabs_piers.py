"""Lectura en vivo de las fuerzas de un pier en ETABS (Results.PierForce), solo cuando se diseña un muro.

No se usa en las pruebas: el motor recibe las cargas ya resueltas (lista de CargaMuro). Modelo base únicamente
(los modelos auxiliares quedan pendientes).
"""
from __future__ import annotations

import re
from typing import Any, Dict, List, Optional

from .diseno import CargaMuro


def combos_etabs(m: Any) -> List[str]:
    r = m.RespCombo.GetNameList(0, [])
    return list(r[1]) if r and r[0] else []


_FACTOR = re.compile(r"(^\s*U\s*\d+)|(\d\.\d+\s*\(?\s*(C[MV]|D|L)\b)", re.IGNORECASE)


def combos_diseno(nombres: List[str]) -> List[str]:
    """Combinaciones de diseño: «U1…» o con factores (1.4CM, 1.25(CM+CV), 0.9CM); sin envolventes ni servicio."""
    out = [c for c in nombres if _FACTOR.search(c) and "ENV" not in c.upper() and "SERV" not in c.upper()]
    return out or [c for c in nombres if "ENV" not in c.upper()]


def angulo_pier(m: Any, pier: str, piso: str) -> Optional[float]:
    """Ángulo del eje local 2 del pier (grados) en el piso, como lo da ETABS."""
    try:
        r = m.PierLabel.GetSectionProperties(pier, 0, [], [], [], [], [], [], [], [], [], [], [], [], [], [], [])
        for i in range(int(r[0])):
            if str(r[1][i]) == piso:
                return float(r[2][i])
    except Exception:
        return None
    return None


def fuerzas_pier(m: Any, pier: str, piso: str, combos: Optional[List[str]] = None,
                 ubicaciones: tuple = ("Bottom", "Top")) -> List[CargaMuro]:
    """Cargas del pier (tonf, tonf·m; P con compresión +) por combinación y ubicación."""
    m.SetPresentUnits(12)   # tonf, m
    combos = combos or combos_diseno(combos_etabs(m))
    res = m.Results
    res.Setup.DeselectAllCasesAndCombosForOutput()
    for c in combos:
        res.Setup.SetComboSelectedForOutput(c, True)
    r = res.PierForce(0, [], [], [], [], [], [], [], [], [], [])
    cargas: List[CargaMuro] = []
    for i in range(int(r[0])):
        if str(r[1][i]) != piso or str(r[2][i]) != pier:
            continue
        loc = str(r[4][i])
        if not any(loc.lower().startswith(u.lower()[:3]) for u in ubicaciones):
            continue
        cargas.append(CargaMuro(combo=str(r[3][i]), P=-float(r[5][i]), V2=float(r[6][i]), V3=float(r[7][i]),
                                M2=float(r[9][i]), M3=float(r[10][i]), ubicacion=loc))
    return cargas
