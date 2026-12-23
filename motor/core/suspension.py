# -*- coding: utf-8 -*-
"""
Refuerzo de suspensión en la viga principal que recibe vigas secundarias en sus caras laterales (NTE E.060 11.5.8).

    ϕ·Ah·fy ≥ Vu·hs/hp,  ϕ = 0.85      →  Ah = Vu·hs / (ϕ·fy·hp)

Vu: cortante de la secundaria en la cara de encuentro; hs y hp: peraltes de la secundaria y de la principal. Si llegan
vigas por las dos caras de la principal, Ah se calcula para cada cara y se coloca el mayor (11.5.8). Ah es adicional a los
estribos de cortante y torsión de la principal y se arma con estribos cerrados de altura total, la mitad a cada lado de la
secundaria. Criterio (la Fig. 11.5.8 no fija medidas legibles): el primero a 5 cm de la cara de la secundaria y los demás
cada 5 cm hacia afuera.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Dict, List

from .constantes import TABLA_ACEROS

PHI_SUSPENSION = 0.85
S_SUSPENSION = 0.05      # m: separación de los estribos de suspensión y distancia del primero a la cara de la secundaria


@dataclass
class CargaSuspension:
    """Vigas que llegan a la principal en una misma abscisa (m, desde la cara exterior de su primer apoyo)."""

    x_inicio: float
    x_fin: float
    hs: float                                                   # cm, peralte de la secundaria (el mayor si son dos)
    Vu_caras: Dict[str, float] = field(default_factory=dict)    # tonf, por cara de la principal ("izq" | "der")
    nombres: List[str] = field(default_factory=list)


def disenar_suspension(c: CargaSuspension, hp: float, fy: float, diametro: str, tramo_idx: int,
                       y_inferior: float, y_superior: float) -> Dict[str, Any]:
    """Ah (cm²) por la cara que más pide, estribos cerrados (2 ramas de ``diametro``) a cada lado de la secundaria."""
    Vu = max(c.Vu_caras.values(), default=0.0)
    Ah = Vu * 1000.0 * c.hs / (PHI_SUSPENSION * fy * hp) if hp > 0 else 0.0
    area = 2.0 * TABLA_ACEROS[diametro]["area"]
    n_lado = max(1, int(math.ceil(math.ceil(Ah / area - 1.0e-9) / 2.0))) if Ah > 1.0e-6 else 0
    xs = ([round(c.x_inicio - S_SUSPENSION * k, 4) for k in range(n_lado, 0, -1)]
          + [round(c.x_fin + S_SUSPENSION * k, 4) for k in range(1, n_lado + 1)])
    return {
        "tramo_idx": tramo_idx, "x_inicio": round(c.x_inicio, 4), "x_fin": round(c.x_fin, 4), "nombres": c.nombres,
        "Vu": round(Vu, 3), "Vu_caras": {k: round(v, 3) for k, v in c.Vu_caras.items()}, "hs": c.hs, "hp": hp,
        "Ah": round(Ah, 3), "diametro": diametro, "n_por_lado": n_lado, "As_colocado": round(2 * n_lado * area, 3),
        "x_estribos": xs, "y_inferior": y_inferior, "y_superior": y_superior,
        "texto": f'{n_lado} + {n_lado} estribos de suspensión Ø{diametro}' if n_lado else "",
    }
