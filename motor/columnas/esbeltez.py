"""Verificación por pandeo y magnificación de momentos, E.060 Art. 10.11 - 10.13.

Solo sistemas sin desplazamiento lateral, Cm = 1, βd = 1 y k = 1 (fijos por defecto):
EI = 0.4·Ec·Ig/(1 + βd) = 0.20·Ec·Ig, Pc = π²EI/(k·lu)², δ = Cm/(1 − Pu/0.75Pc) ≥ 1,
Mc = δ·max(|Mu|, M2,mín) con M2,mín = Pu(1.5 + 0.03h) cm.
Si k·lu/r ≤ 34 − 12·M1/M2 (≤ 40) se desprecia la esbeltez: δ = 1 y Mc = Mu.
M1/M2 > 0 en curvatura simple; sin dato se usa +1 (límite 22, lo más conservador).
"""
from __future__ import annotations

import math
from dataclasses import dataclass

from .cargas import Combinacion
from .materiales import Materiales
from .secciones import Seccion


@dataclass
class ResultadoPandeo:
    eje: str            # "X" (Mx) o "Y" (My)
    combinacion: str
    Pu: float
    Mu: float
    Ief: float          # cm4
    phiPcr: float       # 0.75·Pc (tonf)
    delta: float
    M2min: float
    Mc: float
    klu_r: float
    limite: float       # 34 − 12·M1/M2, máximo 40

    @property
    def despreciable(self) -> bool:
        return self.klu_r <= self.limite

    @property
    def cumple(self) -> bool:
        return self.Pu < self.phiPcr


def limite_esbeltez(m1_m2: float) -> float:
    return min(34.0 - 12.0 * m1_m2, 40.0)


def magnificacion(Pu: float, Mu: float, sec: Seccion, mat: Materiales, hn: float, eje: str,
                  k: float = 1.0, beta_d: float = 1.0, m1_m2: float = 1.0,
                  despreciar: bool = True) -> ResultadoPandeo:
    """Magnificación para un eje. hn en m, fuerzas en tonf y tonf·m.
    despreciar=False magnifica siempre."""
    I = sec.ix if eje == "X" else sec.iy
    h = sec.caja.alto if eje == "X" else sec.caja.ancho          # cm, en el plano de flexión
    Ief = 0.4 * I / (1 + beta_d)
    lu = k * hn * 100
    Pc = math.pi ** 2 * mat.ec * Ief / lu ** 2 / 1000             # tonf
    phiPcr = 0.75 * Pc
    klu_r = lu / math.sqrt(I / sec.ag)
    lim = limite_esbeltez(m1_m2) if despreciar else -math.inf
    M2min = Pu * (1.5 + 0.03 * h) / 100                           # tonf·m
    if klu_r <= lim:
        delta, Mc = 1.0, abs(Mu)
    else:
        delta = max(1.0 / (1 - Pu / phiPcr), 1.0) if Pu < phiPcr else math.inf
        Mc = delta * max(abs(Mu), M2min)
    return ResultadoPandeo(eje, "", Pu, Mu, Ief, phiPcr, delta, M2min, Mc, klu_r, lim)


def pandeo(sec: Seccion, mat: Materiales, combos: list[Combinacion], hn: float,
           k: float = 1.0, beta_d: float = 1.0, por_direccion: bool = False,
           m1_m2: float = 1.0, despreciar: bool = True) -> dict[str, ResultadoPandeo]:
    """Verificación con la combinación de Pu máximo.

    por_direccion=True: Mx (eje X) lo genera el sismo en Y, así que el eje X toma el Pu máximo de las combinaciones Y-Y
    y el eje Y el de las X-X (el mismo emparejamiento de flexocompresion.DIRECCION_DE_EJE); si no, el de todas.
    """
    out = {}
    for eje in ("X", "Y"):
        lista = [c for c in combos if c.direccion == {"X": "Y", "Y": "X"}[eje]] if por_direccion else combos
        cmax = max(lista, key=lambda c: c.Pu)
        Mu = cmax.Mux if eje == "X" else cmax.Muy
        r = magnificacion(cmax.Pu, Mu, sec, mat, hn, eje, k, beta_d, m1_m2, despreciar)
        r.combinacion = cmax.nombre
        out[eje] = r
    return out


def magnificar(c: Combinacion, sec: Seccion, mat: Materiales, hn: float,
               k: float = 1.0, beta_d: float = 1.0, m1_m2: float = 1.0,
               despreciar: bool = True) -> tuple[float, float]:
    """(Mcx, Mcy) con signo de la demanda para una combinación cualquiera."""
    out = []
    for eje, Mu in (("X", c.Mux), ("Y", c.Muy)):
        Mc = magnificacion(c.Pu, Mu, sec, mat, hn, eje, k, beta_d, m1_m2, despreciar).Mc
        out.append(math.copysign(Mc, Mu) if Mu else Mc)
    return out[0], out[1]
