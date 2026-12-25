# -*- coding: utf-8 -*-
"""Parámetros normativos centralizados para NTE E.060 (2009/2019) y NSR-10 (Colombia)."""

from __future__ import annotations

from typing import Tuple

NORMA_E060_2009 = "2009"
NORMA_E060_2019 = "2019"
NORMA_NSR10 = "nsr10"

NORMAS_VALIDAS = (NORMA_E060_2009, NORMA_E060_2019, NORMA_NSR10)

# (factor CM, factor CV, factor sismo)
COMBINACIONES_E060: Tuple[Tuple[float, float, float], ...] = (
    (1.4, 1.7, 0.0),
    (1.25, 1.25, 1.0),
    (0.9, 0.0, 1.0),
)

# NSR-10 B.2.4.2 (básicas de concreto armado sin F, T, H, W, Lr/G/Le):
# B.2.4-1: 1.4D
# B.2.4-2: 1.2D + 1.6L
# B.2.4-5: 1.2D + 1.0L ± 1.0E
# B.2.4-7: 0.9D ± 1.0E
COMBINACIONES_NSR10: Tuple[Tuple[float, float, float], ...] = (
    (1.4, 0.0, 0.0),
    (1.2, 1.6, 0.0),
    (1.2, 1.0, 1.0),
    (0.9, 0.0, 1.0),
)

ETIQUETAS_BARRA_NSR10 = {
    '1/4"': '#2',
    '3/8"': '#3',
    '1/2"': '#4',
    '5/8"': '#5',
    '3/4"': '#6',
    '7/8"': '#7',
    '1"': '#8',
    '1 3/8"': '#11',
    'Ø1/4"': '#2',
    'Ø3/8"': '#3',
    'Ø1/2"': '#4',
    'Ø5/8"': '#5',
    'Ø3/4"': '#6',
    'Ø7/8"': '#7',
    'Ø1"': '#8',
    'Ø1 3/8"': '#11',
}


def es_nsr10(norma: str | None) -> bool:
    """True si el identificador de norma corresponde a NSR-10."""
    return bool(norma) and str(norma).lower().replace("-", "").replace(" ", "").startswith("nsr10")


def phi_corte(norma: str | None = None) -> float:
    """Factor de reducción de resistencia al cortante: 0.75 (NSR-10 C.9.3.2.3) / 0.85 (E.060)."""
    return 0.75 if es_nsr10(norma) else 0.85


def phi_torsion(norma: str | None = None) -> float:
    """Factor de reducción de resistencia a la torsión: 0.75 (NSR-10 C.9.3.2.3) / 0.85 (E.060)."""
    return 0.75 if es_nsr10(norma) else 0.85


def coef_ec(norma: str | None = None) -> float:
    """Coeficiente de Ec = coef·√f'c en kgf/cm²: 15100 (NSR-10 C.8.5.1, eq. 4700 MPa) / 15000 (E.060)."""
    return 15100.0 if es_nsr10(norma) else 15000.0


def longitud_comercial(norma: str | None = None) -> float:
    """Longitud comercial estándar de varilla (m): 12.0 (Colombia/NSR-10) / 9.0 (Perú/E.060)."""
    return 12.0 if es_nsr10(norma) else 9.0


def factor_sismo_intermedio(norma: str | None = None) -> float:
    """Factor de amplificación sísmica para capacidad en sistema intermedio/muros: 2.0 (NSR-10 DMO C.21.3.3) / 2.5 (E.060)."""
    return 2.0 if es_nsr10(norma) else 2.5


def combinaciones_norma(norma: str | None = None) -> Tuple[Tuple[float, float, float], ...]:
    """Tuplas (fCM, fCV, fS) de combinaciones básicas de diseño."""
    return COMBINACIONES_NSR10 if es_nsr10(norma) else COMBINACIONES_E060


def etiqueta_barra(nom: str, norma: str | None = None) -> str:
    """Devuelve la designación comercial de barra según la norma (#3..#8 en NSR-10)."""
    if es_nsr10(norma):
        return ETIQUETAS_BARRA_NSR10.get(nom, nom)
    return nom


def nombre_norma(norma: str | None = None) -> str:
    """Nombre corto legible de la norma para reportes y mensajes."""
    if es_nsr10(norma):
        return "NSR-10"
    if norma == NORMA_E060_2019:
        return "E.060 (2019)"
    return "E.060"
