# -*- coding: utf-8 -*-
"""
Integración con CSI ETABS vía OAPI (COM ETABSv1).

    ConectorEtabs           conexión a la instancia abierta (o a un .EDB) y unidades Tonf-m-°C
    ExtractorEtabsCompleto  geometría analítica + extruida, cargas y fuerzas internas → ModeloEtabs
    ConversorEdificio       ModeloEtabs → EdificioDTO (pórticos diseñables, columnas, muros, losas)

Solo ``conector`` y ``extractor_completo`` necesitan ETABS; ``modelo`` y ``conversor_edificio`` funcionan
con un JSON guardado (pruebas sin ETABS).
"""

from .conversor_edificio import ConversorEdificio
from .modelo import ModeloEtabs

__all__ = ["ConversorEdificio", "ModeloEtabs"]

