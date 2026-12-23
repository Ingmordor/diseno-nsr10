# -*- coding: utf-8 -*-
"""Albañilería confinada según la NTE E.070: fórmulas de los capítulos 7 y 8.

Unidades: m, tonf y tonf·m; resistencias en kgf/cm²; esfuerzos del muro en tonf/m²; áreas de acero y concreto en cm².

  7.1.1a  t ≥ h/20 (zonas 2 a 4) o h/25 (zona 1)
  7.1.1b  σm = Pm/(L·t) ≤ Fa = 0.2·f'm·[1 − (h/35t)²] ≤ 0.15·f'm
  7.1.2b  Σ(L·t)/Ap ≥ Z·U·S·N/56
  8.5.2   Ve ≤ 0.55·Vm
  8.5.3   Vm = 0.5·v'm·α·t·L + 0.23·Pg (sílico-calcáreas: 0.35·v'm), 1/3 ≤ α = Ve·L/Me ≤ 1
  8.5.4   ΣVm ≥ VE por entrepiso y dirección; con ΣVm ≥ 3·VE el entrepiso responde elásticamente
  8.6    Vu = Ve·(Vm1/Ve1), Mu = Me·(Vm1/Ve1), con 2 ≤ Vm1/Ve1 ≤ 3
  8.6.1   refuerzo horizontal si Vu ≥ Vm, si σm ≥ 0.05·f'm o en el primer piso de un edificio de más de 3 pisos; ρ ≥ 0.001
  8.6.3   Tabla 11 (Vc, T, C), An, Acf ≥ 15t, As = Asf + Ast ≥ 0.1·f'c·Ac/fy (4Ø8mm), estribos s1 a s4, Ts = Vm1·Lm/(2L)
  8.6.4   pisos superiores no agrietados: F = Mu/L, T = F − Pc, C = Pc + F, Ts = Vu·Lm/(2L)
"""

from __future__ import annotations

import math
from typing import Tuple

A_TONF_M2 = 10.0            # kgf/cm² → tonf/m²
PHI_COMPRESION = 0.70       # 8.6.3-a.1, estribos cerrados (zunchos: 0.75)
PHI_CORTE_FRICCION = 0.85   # 8.6.3-a.1' y a.2
PHI_TRACCION = 0.90         # 8.6.4 y soleras
DELTA_SIN_TRANSVERSAL = 0.8
DELTA_CON_TRANSVERSAL = 1.0
AS_MINIMO = 2.0             # cm², 4Ø8mm
ZONA_CONFINADA_MIN = 45.0   # cm, 8.6.3-a.3
S_MAXIMO_ZONA = 10.0        # cm, s4
S_MINIMO = 5.0              # cm
LARGO_MINIMO = 1.20         # m, art. 6.4: desde esta longitud el muro aporta a la resistencia sísmica


def espesor_minimo(h: float, zona_1: bool = False) -> float:
    """t mínimo (m) del muro portante (7.1.1a); ``h``: altura libre entre arriostres horizontales."""
    return h / (25.0 if zona_1 else 20.0)


def esfuerzo_admisible(fm: float, h: float, t: float) -> Tuple[float, float]:
    """(Fa, 0.15·f'm) en tonf/m² (7.1.1b)."""
    return 0.2 * fm * A_TONF_M2 * (1.0 - (h / (35.0 * t)) ** 2), 0.15 * fm * A_TONF_M2


def densidad_minima(Z: float, U: float, S: float, N: int) -> float:
    """Z·U·S·N/56 (7.1.2b)."""
    return Z * U * S * N / 56.0


def esbeltez(Ve: float, Me: float, L: float) -> Tuple[float, float]:
    """α = Ve·L/Me sin acotar y acotado entre 1/3 y 1 (8.5.3)."""
    bruto = Ve * L / Me if Me > 1e-9 else 1.0
    return bruto, min(max(bruto, 1.0 / 3.0), 1.0)


def vm_diseno(vm: float, fm: float) -> float:
    """v'm de diseño (kgf/cm²): no mayor que √f'm (E.070 5.1.8)."""
    return min(vm, math.sqrt(fm))


def resistencia_agrietamiento(vm: float, alfa: float, t: float, L: float, Pg: float) -> float:
    """Vm (tonf) de un muro de albañilería confinada de arcilla (8.5.3): 0.5·v'm·α·t·L + 0.23·Pg."""
    return 0.5 * vm * A_TONF_M2 * alfa * t * L + 0.23 * Pg


def corte_concreto(fc: float, t: float, L: float) -> float:
    """Aporte (tonf) de una placa de concreto a ΣVm (8.5.4b): Vc = 0.53·√f'c·t·0.8L, sin su refuerzo horizontal."""
    return 0.53 * math.sqrt(fc) * (t * 100.0) * (0.8 * L * 100.0) / 1000.0


def amplificacion(Vm1: float, Ve1: float) -> Tuple[float, float]:
    """Vm1/Ve1 sin acotar y acotado entre 2 y 3 (8.6)."""
    bruto = Vm1 / Ve1 if Ve1 > 1e-9 else 3.0
    return bruto, min(max(bruto, 2.0), 3.0)


def area_nucleo(C: float, As: float, delta: float, fc: float, fy: float) -> float:
    """An (cm²) del núcleo confinado por los estribos (8.6.3-a.1): An = As + (C/φ − As·fy)/(0.85·δ·f'c). ``C`` en tonf."""
    return max(As + (C * 1000.0 / PHI_COMPRESION - As * fy) / (0.85 * delta * fc), 0.0)


def paso_arriba(x: float, paso: float) -> float:
    return math.ceil(x / paso - 1e-9) * paso


def paso_abajo(x: float, paso: float) -> float:
    return math.floor(x / paso + 1e-9) * paso
