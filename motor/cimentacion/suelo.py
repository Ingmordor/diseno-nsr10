# -*- coding: utf-8 -*-
"""Suelo: módulo de balasto por la tabla de Morrison.

Tabla de Morrison (qadm kgf/cm² → ks kgf/cm³), de uso común en Perú cuando no hay ensayo de placa. Es lineal por
tramos: 0.25–0.50 (+2.6 por kgf/cm²), 0.50–2.00 (+1.8) y 2.00–4.00 (+2.0); se guardan solo sus quiebres, que
reproducen la tabla completa de paso 0.05. Fuera del rango se toma el extremo.
"""
from __future__ import annotations

import numpy as np

QUIEBRES_MORRISON = ((0.25, 0.65), (0.50, 1.30), (2.00, 4.00), (4.00, 8.00))
GAMMA_CONCRETO = 2.4      # tonf/m³


def ks_morrison(qadm_kgcm2: float) -> float:
    """ks en kgf/cm³ para una presión admisible en kgf/cm²."""
    q, k = zip(*QUIEBRES_MORRISON)
    return float(np.interp(qadm_kgcm2, q, k))


def ks_tonf_m3(ks_kgcm3: float) -> float:
    return ks_kgcm3 * 1000.0


def qadm_tonf_m2(qadm_kgcm2: float) -> float:
    return qadm_kgcm2 * 10.0
