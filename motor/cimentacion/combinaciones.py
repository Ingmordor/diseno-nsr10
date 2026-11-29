# -*- coding: utf-8 -*-
"""Combinaciones de la cimentación.

Servicio (presiones y asentamientos): CM + CV y CM + CV ± 0.8·S, porque el sismo de la E.030 está a nivel de
resistencia (E.030 2018 y E.060 15.2.5). Últimas (concreto): E.060 9.2.1 y 9.2.3, por dirección de sismo, la misma
tabla que columnas; con sismo vertical (SZ) cada sísmica se desdobla ±SZ.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, Iterable, List, Literal

from ..columnas.config import COMBINACIONES_E060

FACTOR_SISMO_SERVICIO = 0.8


@dataclass
class Combo:
    nombre: str
    tipo: Literal["servicio", "ultima"]
    sismica: bool
    factores: Dict[str, float] = field(default_factory=dict)

    def to_dict(self) -> Dict[str, object]:
        return {"nombre": self.nombre, "tipo": self.tipo, "sismica": self.sismica, "factores": dict(self.factores)}


def combinaciones(casos: Iterable[str]) -> List[Combo]:
    casos = set(casos)
    out: List[Combo] = [Combo("CM + CV", "servicio", False, {"CM": 1.0, "CV": 1.0})]
    sismos = [s for s in ("SX", "SY") if s in casos]
    for s in sismos:
        for sg in (1.0, -1.0):
            out.append(Combo(f"CM + CV {'+' if sg > 0 else '-'} {FACTOR_SISMO_SERVICIO:g}{s}", "servicio", True,
                             {"CM": 1.0, "CV": 1.0, s: sg * FACTOR_SISMO_SERVICIO}))
    vistos: set = set()
    for s in sismos or ["SX"]:
        for nombre, fcm, fcv, fcs in COMBINACIONES_E060:
            base = {k: v for k, v in (("CM", fcm), ("CV", fcv)) if v}
            if not fcs:
                if nombre not in vistos:
                    vistos.add(nombre)
                    out.append(Combo(nombre, "ultima", False, base))
                continue
            if s not in casos:
                continue
            nom = nombre.replace("CS", s)
            variantes = [("", {})] if "SZ" not in casos else [(" + SZ", {"SZ": 1.0}), (" - SZ", {"SZ": -1.0})]
            for suf, extra in variantes:
                out.append(Combo(nom + suf, "ultima", True, {**base, s: fcs, **extra}))
    return out
