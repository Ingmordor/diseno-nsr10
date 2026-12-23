# -*- coding: utf-8 -*-
"""Control de deflexiones de un tramo de losa (E.060 9.6.2), con el mismo procedimiento que en vigas y presentado como
en la hoja de losas aligeradas: deflexión elástica (con Ig) por el factor Ig/Ie de cada estado de carga.

- Momentos de servicio del análisis por caso (CM y CV) en las caras de los apoyos y en el máximo positivo.
- Ie de Branson (9.6.2.3) en cada sección con su acero y el momento del estado de carga; promedio del tramo (9.6.2.4):
  ambos extremos continuos (Ie1 + Ie2 + 2·Iem)/4, un extremo continuo (Iec + 2·Iem)/3, simplemente apoyado Iem,
  voladizo Ie del apoyo. Un extremo cuenta como continuo si su momento pasa del 10 % del positivo.
- Inmediata: Δi = 5·l²/(48·Ec·Ie)·[Ms − 0.1·(Ma + Mb)]; voladizo Δi = Ma·l²/(4·Ec·Ie). La de la carga viva es la
  de CM + CV menos la de CM.
- Diferida: λΔ·(inmediata de la carga sostenida), λΔ = ξ/(1 + 50·ρ') (9.6.2.5); sostenida = CM + fracción de CV.
- Límites (Tabla 9.2) con l = ln (en el voladizo, su luz libre): inmediata de la viva ≤ l/360 (techo l/180); diferida
  más la viva ≤ l/480 si hay elementos no estructurales que pueden dañarse, l/240 si no se dañan, y sin límite si no
  hay elementos ligados.
- Tabla 9.1: peralte mínimo que exime del cálculo (informativo).
"""
from __future__ import annotations

from typing import Any, Dict, List, Optional, Sequence, Tuple

# Tabla 9.1 (E.060): L / h mínimo según los apoyos: simple, un extremo continuo, ambos continuos, voladizo
PERALTE_MINIMO = {"aligerada": {"simple": 16.0, "extremo": 18.5, "interior": 21.0, "volado": 8.0},
                  "maciza": {"simple": 20.0, "extremo": 24.0, "interior": 28.0, "volado": 10.0}}
ETAPAS = ("cm", "cmcv", "sostenida")


def limites(techo: bool, elementos: str) -> Tuple[int, Optional[int]]:
    """Divisores de l de la Tabla 9.2: inmediata por carga viva, y diferida más viva (None si no aplica)."""
    return (180 if techo else 360), {"danables": 480, "no_danables": 240}.get(elementos)


def ie_branson(ma: float, mcr: float, ig: float, icr: float) -> float:
    if ma <= mcr:
        return ig
    r = (mcr / ma) ** 3
    return min(ig, r * ig + (1 - r) * icr)


def ie_promedio(continuo: Sequence[bool], ie: Sequence[float]) -> float:
    """``ie``: apoyo izquierdo, apoyo derecho y centro."""
    if continuo[0] and continuo[1]:
        return (ie[0] + ie[1] + 2 * ie[2]) / 4
    if continuo[0] or continuo[1]:
        return (ie[0 if continuo[0] else 1] + 2 * ie[2]) / 3
    return ie[2]


def verificar(ln: float, volado: Optional[str], m_cm: Sequence[float], m_cv: Sequence[float], icr: Sequence[float], ig: float,
              mcr: Tuple[float, float], ec: float, cv_sostenida: float, lam: float, techo: bool, elementos: str,
              continuidad: Optional[Sequence[bool]] = None) -> Dict[str, Any]:
    """``m_cm`` y ``m_cv``: momentos de servicio (tonf·m, positivos) en apoyo izquierdo, apoyo derecho y centro;
    ``icr`` en las mismas secciones (cm⁴); ``mcr``: (negativo, positivo); ``volado``: «izq» o «der» (lado del apoyo) o None.
    Deflexiones en mm, ``ln`` en m. ``continuidad`` (izquierdo, derecho): por el tipo de apoyo (losas: el de borde es
    discontinuo y el interior continuo, como las tesis); sin ella, continuo si su momento pasa del 10 % del positivo."""
    l = ln * 100
    total = [m_cm[k] + m_cv[k] for k in range(3)]
    continuo = list(continuidad) if continuidad is not None else [total[0] > 0.1 * total[2], total[1] > 0.1 * total[2]]
    ka = 0 if volado == "izq" else 1
    etapas: Dict[str, Dict[str, Any]] = {}
    for etapa, f in zip(ETAPAS, (0.0, 1.0, cv_sostenida)):
        m = [m_cm[k] + f * m_cv[k] for k in range(3)]
        ie = [ie_branson(m[0], mcr[0], ig, icr[0]), ie_branson(m[1], mcr[0], ig, icr[1]), ie_branson(m[2], mcr[1], ig, icr[2])]
        if volado:
            prom, meq = ie[ka], 12 / 5 * m[ka]                     # Δ = M·l²/(4·E·I) = 5·l²/(48·E·I)·(2.4·M)
        else:
            prom = ie_promedio(continuo, ie)
            meq = max(0.0, m[2] - 0.1 * ((m[0] if continuo[0] else 0.0) + (m[1] if continuo[1] else 0.0)))
        elastica = 5 * meq * 1e5 * l * l / (48 * ec * ig) * 10
        etapas[etapa] = {"m": [round(q, 4) for q in m], "ie": [round(q) for q in ie], "ie_prom": round(prom), "meq": round(meq, 4),
                         "elastica": round(elastica, 3), "factor": round(ig / prom, 3), "delta": elastica * ig / prom}
    i_cm, i_cmcv, i_sos = (etapas[e]["delta"] for e in ETAPAS)
    i_cv = max(0.0, i_cmcv - i_cm)
    diferida = lam * i_sos
    total_dif = diferida + i_cv
    den_cv, den_dif = limites(techo, elementos)
    luz = ln * 1000                   # mm: en el volado, su luz libre (como en vigas en voladizo)
    lim_cv, lim_dif = luz / den_cv, (luz / den_dif if den_dif else None)
    for e in etapas.values():
        e["delta"] = round(e["delta"], 2)
    return {"continuo": continuo, "icr": [round(q) for q in icr], "etapas": etapas,
            "inmediata_cm": round(i_cm, 2), "inmediata_cmcv": round(i_cmcv, 2), "inmediata_cv": round(i_cv, 2),
            "sostenida": round(i_sos, 2), "lambda": round(lam, 3), "diferida": round(diferida, 2), "total": round(total_dif, 2),
            "limite_cv": round(lim_cv, 2), "denominador_cv": den_cv,
            "limite_total": round(lim_dif, 2) if lim_dif else None, "denominador_total": den_dif,
            "dc": round(max(i_cv / lim_cv, total_dif / lim_dif if lim_dif else 0.0), 3),
            "contraflecha": round(min(max(0.0, total_dif - lim_dif), i_cm + diferida), 1) if lim_dif else 0.0}
