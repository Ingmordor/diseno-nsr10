# -*- coding: utf-8 -*-
"""Secciones de losa: maciza y aligerada (vigueta T), con su rigidez de placa como la define ETABS.

Aligerada convencional (Perú): ala de 5 cm, nervios de 10 cm cada 40 cm y el peralte total h. ETABS modela la losa
«Ribbed» como una placa ortótropa (verificado con el programa):

    D1  = E·(I_T / s) / (1 − ν²)     en la dirección de los nervios (I_T: inercia de la sección T de un nervio)
    D2  = E·hf³ / 12 / (1 − ν²)      en la transversal (solo el ala)
    D12 = ν·√(D1·D2)                 D33 = G·hf³ / 12

y los modificadores m11, m22 y m12 multiplican a D1, D2 y D33 (D12 se recalcula con los valores modificados).
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, Tuple

GAMMA_CONCRETO = 2.4          # tonf/m³
NU = 0.2
# Peso propio del aligerado convencional con ladrillo de arcilla (tonf/m²), E.020
PESO_ALIGERADO: Dict[int, float] = {17: 0.28, 20: 0.30, 25: 0.35, 30: 0.42}


@dataclass(frozen=True)
class SeccionLosa:
    nombre: str
    tipo: str                 # "aligerada" | "maciza"
    h: float                  # m, peralte total
    hf: float = 0.05          # m, ala (aligerada)
    bw: float = 0.10          # m, nervio
    s: float = 0.40           # m, entre ejes de nervios (ancho del ala de una vigueta)

    @property
    def aligerada(self) -> bool:
        return self.tipo == "aligerada"

    @property
    def ancho(self) -> float:
        """Ancho de diseño (m): una vigueta, o 1 m de losa maciza."""
        return self.s if self.aligerada else 1.0

    def bruta(self) -> Tuple[float, float, float]:
        """(área, centroide desde la fibra superior, inercia) de la sección de diseño (m², m, m⁴)."""
        if not self.aligerada:
            return self.h, self.h / 2, self.h ** 3 / 12
        a1, a2 = self.s * self.hf, self.bw * (self.h - self.hf)
        y1, y2 = self.hf / 2, self.hf + (self.h - self.hf) / 2
        yc = (a1 * y1 + a2 * y2) / (a1 + a2)
        ig = self.s * self.hf ** 3 / 12 + a1 * (yc - y1) ** 2 + self.bw * (self.h - self.hf) ** 3 / 12 + a2 * (y2 - yc) ** 2
        return a1 + a2, yc, ig

    def rigidez(self, E: float, nu: float = NU) -> Tuple[float, float, float]:
        """(D1, D2, D33) de la placa, sin modificadores (tonf·m). E en tonf/m²."""
        G = E / (2 * (1 + nu))
        if not self.aligerada:
            D = E * self.h ** 3 / (12 * (1 - nu ** 2))
            return D, D, G * self.h ** 3 / 12
        return E * self.bruta()[2] / self.s / (1 - nu ** 2), E * self.hf ** 3 / (12 * (1 - nu ** 2)), G * self.hf ** 3 / 12

    def peso(self) -> float:
        """Peso propio (tonf/m²): maciza γ·h; aligerada, el de la tabla o concreto más ladrillo interpolado."""
        if not self.aligerada:
            return GAMMA_CONCRETO * self.h
        cm = round(self.h * 100)
        if cm in PESO_ALIGERADO and abs(self.hf - 0.05) < 1e-6 and abs(self.bw - 0.10) < 1e-6 and abs(self.s - 0.40) < 1e-6:
            return PESO_ALIGERADO[cm]
        concreto = GAMMA_CONCRETO * (self.hf + self.bw * (self.h - self.hf) / self.s)
        return round(concreto + 0.0875 * (self.h - self.hf) / 0.15 * (self.s - self.bw) / 0.30, 3)   # ladrillo ≈ 8 kg por 15 cm de alto
