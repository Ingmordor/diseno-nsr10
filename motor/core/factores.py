# -*- coding: utf-8 -*-
"""Factores de reducción comunes a columnas y placas (NTE E.060 9.3.2)."""

from __future__ import annotations

import numpy as np


def phi_flexocompresion_e060(Pn: np.ndarray, Pnb: float, fc: float, Ag: float, phi_c: float, phi_b: float) -> np.ndarray:
    """
    E.060 9.3.2.2: Ø crece linealmente hasta Øb mientras ØPn baja desde P0 = mín(0.1·f'c·Ag, Øc·Pb) hasta cero (la φ
    se pierde al copiar el texto del PDF y queda «Pn»; auditoría C-07). La recta es en ØPn:
        Ø = Øb − (Øb − Øc)·ØPn/P0  →  Ø = Øb / (1 + (Øb − Øc)·Pn/P0)
    Unidades coherentes entre Pn, Pnb, fc·Ag. Columnas y placas usan esta misma función.
    """
    p0 = min(0.1 * fc * Ag, phi_c * Pnb)
    if p0 <= 0:
        return np.where(Pn > 0, phi_c, phi_b)
    return np.clip(phi_b / (1 + (phi_b - phi_c) * np.maximum(Pn, 0.0) / p0), phi_c, phi_b)
