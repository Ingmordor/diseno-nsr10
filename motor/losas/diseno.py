# -*- coding: utf-8 -*-
"""Diseño de la sección de una losa (E.060): vigueta de aligerado o 1 m de losa maciza.

La vigueta trabaja como viga rectangular de ancho variable: con momento positivo comprime el ala (b = 40 cm) y con
negativo el alma (b = bw = 10 cm); el bloque de compresiones no pasa del ala con las cargas usuales (si pasa, se
calcula como T). Unidades: cm, cm², kgf/cm², tonf·m, tonf.

- Flexión (10.2): As = 0.85·f'c·b/fy·(d − √(d² − 2·Mu/(φ·0.85·f'c·b))), φ = 0.90; φMn = φ·As·fy·(d − a/2).
- Acero mínimo (10.5): M⁺ (ala en compresión) As = 0.7·√f'c/fy·bw·d (10.5.2); M⁻: el As que da φMn = 1.2·Mcr con
  Mcr = fr·Ig/yt y fr = 2·√f'c (10.5.1). No hace falta el mínimo si se coloca 4/3 del As calculado (10.5.3).
  Losa maciza: 0.0012·b·h en la cara en tracción; con el 0.0006 de la otra malla suma el 0.0018 de 9.7.2 y 10.5.4.
- Acero máximo (10.3.4): 0.75·Asb; M⁻ con el alma, M⁺ con la sección T.
- Corte (11.3.1.1 y 8.11.8): φVc = φ·1.1·0.53·√f'c·bw·d en las viguetas, φ = 0.85. Con ensanche alternado
  bw + ½ ladrillo (25 cm) y con ensanche corrido una franja maciza de 40 cm (sin el 10 % de las nervaduras).
  Losa maciza: φVc = φ·0.53·√f'c·b·d.
- Deflexiones (9.6.2): Ie de Branson con Mcr e Icr de la sección transformada (n = Es/Ec).
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Dict, Optional, Tuple

from ..core.constantes import ES_MODULO, PHI_CORTE, PHI_FLEXION
from .secciones import SeccionLosa

ANCHO_LADRILLO = 30.0        # cm, bloque de relleno entre nervios


@dataclass(frozen=True)
class Material:
    fc: float = 210.0
    fy: float = 4200.0

    @property
    def beta1(self) -> float:
        return 0.85 if self.fc <= 280 else max(0.65, 0.85 - 0.05 * (self.fc - 280) / 70)

    @property
    def Ec(self) -> float:
        return 15000 * math.sqrt(self.fc)

    @property
    def fr(self) -> float:
        return 2 * math.sqrt(self.fc)

    @property
    def n(self) -> float:
        return ES_MODULO / self.Ec


@dataclass(frozen=True)
class SeccionDiseno:
    """Sección de diseño en cm: ancho comprimido con M⁺ (bf) y con M⁻ (bw), ala hf, peralte h y efectivo d."""
    bf: float
    bw: float
    hf: float
    h: float
    d: float
    aligerada: bool

    @classmethod
    def de(cls, sec: SeccionLosa, rec_cm: float) -> "SeccionDiseno":
        h = sec.h * 100
        if sec.aligerada:
            return cls(sec.s * 100, sec.bw * 100, sec.hf * 100, h, h - rec_cm, True)
        return cls(100.0, 100.0, h, h, h - rec_cm, False)

    def b(self, positivo: bool) -> float:
        return self.bf if positivo else self.bw

    def bruta(self) -> Tuple[float, float, float]:
        """(área, centroide desde la fibra superior, Ig) en cm², cm, cm⁴."""
        a1, a2 = self.bf * self.hf, self.bw * (self.h - self.hf)
        y1, y2 = self.hf / 2, self.hf + (self.h - self.hf) / 2
        yc = (a1 * y1 + a2 * y2) / (a1 + a2)
        return a1 + a2, yc, self.bf * self.hf ** 3 / 12 + a1 * (yc - y1) ** 2 + self.bw * (self.h - self.hf) ** 3 / 12 + a2 * (y2 - yc) ** 2


def as_flexion(mu: float, sec: SeccionDiseno, mat: Material, positivo: bool) -> Optional[float]:
    """As (cm²) para Mu (tonf·m, valor absoluto); None si la sección no alcanza."""
    mu = abs(mu) * 1e5
    if mu <= 0:
        return 0.0
    b, d = sec.b(positivo), sec.d
    disc = d * d - 2 * mu / (PHI_FLEXION * 0.85 * mat.fc * b)
    if disc < 0:
        return None
    As = 0.85 * mat.fc * b / mat.fy * (d - math.sqrt(disc))
    if positivo and sec.aligerada and As * mat.fy / (0.85 * mat.fc * b) > sec.hf:
        # El bloque pasa del ala: sección T (alas + alma)
        cf = 0.85 * mat.fc * (sec.bf - sec.bw) * sec.hf
        mw = mu / PHI_FLEXION - cf * (d - sec.hf / 2)
        disc = d * d - 2 * mw / (0.85 * mat.fc * sec.bw)
        if disc < 0:
            return None
        As = (cf + 0.85 * mat.fc * sec.bw * (d - math.sqrt(disc))) / mat.fy
    return As


def phi_mn(As: float, sec: SeccionDiseno, mat: Material, positivo: bool) -> float:
    """Momento resistente de diseño (tonf·m) del acero As (cm²)."""
    if As <= 0:
        return 0.0
    b, d = sec.b(positivo), sec.d
    a = As * mat.fy / (0.85 * mat.fc * b)
    if positivo and sec.aligerada and a > sec.hf:
        cf = 0.85 * mat.fc * (sec.bf - sec.bw) * sec.hf
        a = max(0.0, As * mat.fy - cf) / (0.85 * mat.fc * sec.bw)
        return PHI_FLEXION * (cf * (d - sec.hf / 2) + 0.85 * mat.fc * sec.bw * a * (d - a / 2)) / 1e5
    return PHI_FLEXION * As * mat.fy * (d - a / 2) / 1e5


def m_cr(sec: SeccionDiseno, mat: Material, positivo: bool) -> float:
    """Momento de agrietamiento (tonf·m): fr·Ig/yt, con yt a la fibra en tracción."""
    _, yc, ig = sec.bruta()
    yt = sec.h - yc if positivo else yc
    return mat.fr * ig / yt / 1e5


CUANTIA_MACIZA = 0.0012      # de la cara en tracción


def as_minimo(sec: SeccionDiseno, mat: Material, positivo: bool, cuantia: float = CUANTIA_MACIZA) -> float:
    if not sec.aligerada:
        return cuantia * sec.bf * sec.h
    if positivo:
        return 0.7 * math.sqrt(mat.fc) / mat.fy * sec.bw * sec.d
    return as_flexion(1.2 * m_cr(sec, mat, False), sec, mat, False) or 0.0


def as_maximo(sec: SeccionDiseno, mat: Material, positivo: bool) -> float:
    """0.75·Asb: área comprimida balanceada (cb = 6000/(6000 + fy)·d) por 0.85·f'c/fy."""
    ab = mat.beta1 * 6000 / (6000 + mat.fy) * sec.d
    if positivo and sec.aligerada and ab > sec.hf:
        area = sec.bf * sec.hf + sec.bw * (ab - sec.hf)
    else:
        area = sec.b(positivo) * ab
    return 0.75 * 0.85 * mat.fc / mat.fy * area


def as_requerido(mu: float, sec: SeccionDiseno, mat: Material, positivo: bool, regla_4_3: bool = True,
                 cuantia: float = CUANTIA_MACIZA) -> Dict[str, Optional[float]]:
    """As calculado, mínimo, máximo y requerido. Con 4/3 (10.5.3): si As calc < As mín, basta 4/3·As calc."""
    calc = as_flexion(mu, sec, mat, positivo)
    amin, amax = as_minimo(sec, mat, positivo, cuantia), as_maximo(sec, mat, positivo)
    if calc is None:
        return {"calc": None, "min": amin, "max": amax, "req": None}
    req = calc if calc >= amin else (min(amin, 4 / 3 * calc) if regla_4_3 and sec.aligerada else amin)
    return {"calc": calc, "min": amin, "max": amax, "req": req if abs(mu) > 1e-9 else 0.0}


def phi_vc(sec: SeccionDiseno, mat: Material, ensanche: str = "sin") -> float:
    """Cortante resistente del concreto (tonf). ``ensanche``: «sin», «alternado» o «corrido» (aligerada)."""
    v = PHI_CORTE * 0.53 * math.sqrt(mat.fc) * sec.d / 1000
    if not sec.aligerada:
        return v * sec.bw
    if ensanche == "corrido":
        return v * (sec.bw + ANCHO_LADRILLO)                  # franja maciza: sin el 10 % de 8.11.8
    return 1.1 * v * (sec.bw + (ANCHO_LADRILLO / 2 if ensanche == "alternado" else 0.0))


def i_cr(As: float, As_comp: float, sec: SeccionDiseno, mat: Material, positivo: bool) -> float:
    """Inercia de la sección fisurada transformada (cm⁴). ``As``: acero en tracción (n·As); ``As_comp``: en compresión,
    a ``h − d`` de la fibra comprimida, con relación modular 2n ((2n − 1)·A's, E.060 9.6.2.3), como en vigas."""
    if As <= 0:
        return sec.bruta()[2]
    n, d, dp = mat.n, sec.d, sec.h - sec.d
    b, nc = sec.b(positivo), (2 * mat.n - 1) * As_comp

    def eje(b_: float, extra_a: float = 0.0, extra_s: float = 0.0) -> float:
        # b_/2·c² + [(2n − 1)·A's + n·As + extra_a]·c − [(2n − 1)·A's·d' + n·As·d + extra_s] = 0
        B = nc + n * As + extra_a
        C = nc * dp + n * As * d + extra_s
        return (-B + math.sqrt(B * B + 2 * b_ * C)) / b_
    c = eje(b)
    if positivo and sec.aligerada and c > sec.hf:      # eje neutro en el alma: alas como área aparte
        alas = (sec.bf - sec.bw) * sec.hf
        c = eje(sec.bw, alas, alas * sec.hf / 2)
        return (sec.bw * c ** 3 / 3 + (sec.bf - sec.bw) * sec.hf ** 3 / 12 + alas * (c - sec.hf / 2) ** 2
                + n * As * (d - c) ** 2 + nc * (c - dp) ** 2)
    return b * c ** 3 / 3 + n * As * (d - c) ** 2 + nc * (c - dp) ** 2


def i_efectiva(ma: float, As: float, As_comp: float, sec: SeccionDiseno, mat: Material, positivo: bool) -> float:
    """Ie de Branson (E.060 9.6.2.3): (Mcr/Ma)³·Ig + [1 − (Mcr/Ma)³]·Icr ≤ Ig."""
    ig = sec.bruta()[2]
    mcr = m_cr(sec, mat, positivo)
    if abs(ma) <= mcr:
        return ig
    r = (mcr / abs(ma)) ** 3
    return min(ig, r * ig + (1 - r) * i_cr(As, As_comp, sec, mat, positivo))
