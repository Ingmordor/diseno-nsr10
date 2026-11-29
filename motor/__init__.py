# -*- coding: utf-8 -*-
"""
Paquete motor: Diseño Estructurado y Automatizado de Vigas de Concreto Armado (Norma E.060 / ACI 318)
Arquitectura Orientada a Objetos (POO).

``DisenoVigaEstructural`` (tramo aislado) se importa de forma diferida porque depende de
matplotlib y de AutoCAD (win32com); así el motor analítico (``motor.core``) y el motor
continuo pueden usarse sin librerías gráficas ni CAD instaladas.
"""

from typing import Any

from .core.constantes import TABLA_ACEROS
from .core.materiales import Materiales
from .core.seccion import GeometriaSeccion
from .core.armadura import ArmaduraRefuerzo, GrupoBastones
from .core.tramo import TramoViga

__all__ = [
    'TABLA_ACEROS',
    'Materiales',
    'GeometriaSeccion',
    'ArmaduraRefuerzo',
    'GrupoBastones',
    'TramoViga',
    'DisenoVigaEstructural',
]


def __getattr__(nombre: str) -> Any:
    if nombre == 'DisenoVigaEstructural':
        from .diseno_viga import DisenoVigaEstructural
        return DisenoVigaEstructural
    raise AttributeError(f"module 'motor' has no attribute '{nombre}'")
