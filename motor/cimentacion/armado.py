# -*- coding: utf-8 -*-
"""Armado de zapatas y vigas de cimentación (E.060).

- As por flexión con el bloque rectangular: As = 0.85·f'c·b/fy·(d − √(d² − 2·Mu/(φ·0.85·f'c·b))), φ = 0.90.
- As mín de zapatas = 0.0018·b·h en la cara inferior (E.060 10.5.4 → 9.7.2); malla superior: As requerido o, si
  es menor que el mínimo, 4/3·As requerido (E.060 10.5.3).
- Parrilla: s ≤ 3h y ≤ 40 cm (E.060 10.5.4), s ≥ 10 cm (vaciado); se elige el diámetro de menor acero colocado.
- Desarrollo: ld recto (E.060 12.2.2) y gancho estándar ldg (E.060 12.5.2), las mismas reglas que vigas.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import List, Optional, Sequence

from ..core.constantes import PHI_FLEXION, TABLA_ACEROS
from ..core.cortes_teoricos import CalculadorCortesTeoricos
from ..core.materiales import Materiales

S_MIN = 0.10      # m
S_MAX = 0.40      # m


@dataclass
class Parrilla:
    diametro: str
    s: float          # m
    as_colocado: float  # cm² en todo el ancho
    texto: str        # Ø5/8"@.20


def as_flexion(mu_tm: float, b_m: float, d_m: float, fc: float, fy: float) -> Optional[float]:
    """As requerido (cm²) para Mu (tonf·m) en b × d (m); None si la sección no alcanza."""
    mu = abs(mu_tm) * 1e5
    b, d = b_m * 100, d_m * 100
    disc = d * d - 2 * mu / (PHI_FLEXION * 0.85 * fc * b)
    if disc < 0:
        return None
    return 0.85 * fc * b / fy * (d - math.sqrt(disc))


def as_minimo(b_m: float, h_m: float) -> float:
    return 0.0018 * b_m * h_m * 1e4


def texto_s(s: float) -> str:
    """Espaciamiento en notación de plano: .20, .175, 1.00."""
    t = f"{s:.3f}"
    t = t[:-1] if t.endswith("0") else t          # .20, .225
    return t[1:] if t.startswith("0.") else t


def parrilla(as_req_cm2: float, ancho_m: float, h_m: float, diametros: Sequence[str], paso_s: float) -> Optional[Parrilla]:
    """Diámetro y espaciamiento uniforme que cubren ``as_req`` en ``ancho``; None si ninguno cabe."""
    s_max = min(3 * h_m, S_MAX)
    mejor: Optional[Parrilla] = None
    for dn in diametros:
        ab = TABLA_ACEROS[dn]["area"]
        s = ab * ancho_m / as_req_cm2 if as_req_cm2 > 0 else s_max
        s = math.floor(min(s, s_max) / paso_s + 1e-9) * paso_s
        if s < S_MIN - 1e-9:
            continue
        colocado = ab * ancho_m / s
        p = Parrilla(dn, round(s, 3), colocado, f'Ø{dn}@{texto_s(s)}')
        if mejor is None or colocado < mejor.as_colocado - 1e-9:
            mejor = p
    return mejor


def db_cm(diametro: str) -> float:
    return TABLA_ACEROS[diametro]["diam"]


def _calc(fc: float, fy: float) -> CalculadorCortesTeoricos:
    return CalculadorCortesTeoricos(Materiales(fc, fy), None, 1.0)  # type: ignore[arg-type]


def ld_recto(diametro: str, fc: float, fy: float) -> float:
    """m, barra inferior (ψt = 1)."""
    return _calc(fc, fy).calcular_ld_e060(db_cm(diametro)) / 100


def ld_gancho(diametro: str, fc: float, fy: float) -> float:
    """m, gancho estándar fuera de nudos sismorresistentes (E.060 12.5.2)."""
    return _calc(fc, fy).calcular_ldh_e060(db_cm(diametro), sismico=False) / 100


def barras_viga(as_req_cm2: float, b_m: float, diametros: Sequence[str]) -> str:
    """Barras corridas de una viga de cimentación: menor acero colocado, al menos 2 barras: «3Ø3/4"»."""
    mejor = None
    for dn in diametros:
        ab = TABLA_ACEROS[dn]["area"]
        n = max(2, math.ceil(as_req_cm2 / ab - 1e-9))
        if n * (db_cm(dn) + 2.5) > b_m * 100 - 2 * 6:    # no caben en una capa
            continue
        if mejor is None or n * ab < mejor[0]:
            mejor = (n * ab, f'{n}Ø{dn}')
    return mejor[1] if mejor else "—"


def diametros_parrilla(diametros: Sequence[str]) -> List[str]:
    return [d for d in diametros if d in TABLA_ACEROS]
