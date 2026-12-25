# -*- coding: utf-8 -*-
"""Módulo de Propiedades de Materiales (Concreto y Acero de Refuerzo)."""

import math
from typing import Optional, Tuple

from .constantes import ES_MODULO
from .normas import coef_ec

FC_POR_DEFECTO = 210.0    # kg/cm², solo si ETABS no devuelve el f'c del material
FY_REFUERZO = 4200.0      # kg/cm², el acero de refuerzo siempre es grado 60


def normalizar_fc(fc_leido: Optional[float]) -> Tuple[float, bool]:
    """f'c de trabajo: el del material de ETABS, a 0.1 kg/cm² (el f'c es responsabilidad de quien hace el modelo).
    Sin valor: 210 kg/cm² y False."""
    if fc_leido and fc_leido > 0:
        return round(float(fc_leido), 1), True
    return FC_POR_DEFECTO, False


class Materiales:
    """Encapsula las propiedades mecánicas del concreto y del acero de refuerzo."""

    def __init__(self, fc: float = 210.0, fy: float = 4200.0, Es: float = ES_MODULO, Ec: Optional[float] = None,
                 norma: str = "2009"):
        self.fc = float(fc)      # Resistencia a compresión f'c (kg/cm²)
        self._Ec = float(Ec) if Ec else None   # Ec del material de ETABS (kg/cm²); sin él, coef·√f'c según norma
        self.fy = float(fy)      # Esfuerzo de fluencia del acero fy (kg/cm²)
        self.Es = float(Es)      # Módulo de elasticidad del acero Es (kg/cm²)
        self.norma = norma

    @property
    def beta1(self) -> float:
        """Factor beta1 del bloque rectangular equivalente de Whitney (E.060 Art. 10.2.7)."""
        if self.fc <= 280.0:
            return 0.85
        return max(0.65, 0.85 - 0.05 * ((self.fc - 280.0) / 70.0))

    @property
    def fr(self) -> float:
        """Módulo de rotura del concreto fr = 2.0 * sqrt(f'c) (kg/cm²) (E.060 Art. 9.5.2.3)."""
        return 2.0 * math.sqrt(self.fc)

    @property
    def Ec(self) -> float:
        """Módulo de elasticidad del concreto (kg/cm²): el de ETABS; sin él, 15100·√f'c (NSR-10) o 15000·√f'c (E.060)."""
        return self._Ec if self._Ec else coef_ec(self.norma) * math.sqrt(self.fc)

    def to_dict(self) -> dict:
        return {
            'fc': self.fc,
            'fy': self.fy,
            'Es': self.Es,
            'beta1': self.beta1,
            'fr': self.fr,
            'Ec': self.Ec
        }
