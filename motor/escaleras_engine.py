# -*- coding: utf-8 -*-
"""Fachada del diseño de escaleras (NTE E.060): recibe los tramos definidos en la app y devuelve su diseño como JSON.

No depende del modelo de ETABS: la geometría, los apoyos y las cargas (piso terminado y sobrecarga) los da el usuario.

Entrada de ``escaleras_disenar``: {config, escaleras: [{id, n, H, p, t, L1, L2, apoyo_inf: {tipo, b, h, e},
apoyo_sup: {…}, cm, cv, armado: {inf: {d, s}, sup: {d, s}, temp: {d, s}, anclaje}}]}.
Salida: {config, escaleras: {id: resultado}} (motor/escaleras/diseno.py: disenar_escalera).

Con ``uniformar`` (por defecto), todos los tramos llevan el armado longitudinal del más exigido, como en los planos de
detalle: cada resultado dice en ``uniforme`` qué tramo gobierna cada capa. Lo fijado a mano en un tramo no cambia ni gobierna.
"""
from __future__ import annotations

from typing import Any, Dict, List

from .export.json_exporter import limpiar
from .escaleras.diseno import Escalera, disenar_escalera
from .etabs.schemas import ConfiguracionEscaleras


def escaleras_config_default() -> Dict[str, Any]:
    return ConfiguracionEscaleras().to_dict()


def escaleras_disenar(p: Dict[str, Any]) -> Dict[str, Any]:
    cfg = ConfiguracionEscaleras.from_dict(p.get("config"))
    escaleras = [Escalera.from_dict(q) for q in (p.get("escaleras") or [])]
    res = {e.id: disenar_escalera(e, cfg) for e in escaleras}
    if cfg.uniformar and len(escaleras) > 1:
        comun = armado_comun(res)
        if comun:
            res = {e.id: {**disenar_escalera(e, cfg, comun), "uniforme": {k: v["gobierna"] for k, v in comun.items()}} for e in escaleras}
    return limpiar({"config": cfg.to_dict(), "escaleras": res})


def armado_comun(res: Dict[str, Dict[str, Any]]) -> Dict[str, Dict[str, Any]]:
    """Mallas longitudinales (inferior, superior y las propias de los descansos) del tramo más exigido (la de más acero entre las elegidas por el diseño)."""
    comun: Dict[str, Dict[str, Any]] = {}
    for clave, capa in (("inf", "inferior"), ("sup", "superior"), ("desc", "descanso"), ("dsup", "descanso_sup")):
        elegidas: List[Any] = [(r[capa]["malla"], idt) for idt, r in res.items() if not r.get("error") and r.get(capa) and r[capa]["malla"] and not r[capa]["malla"]["fijo"]]
        if elegidas:
            m, idt = max(elegidas, key=lambda q: (q[0]["as_col"], res[q[1]][capa]["as_req"] or 0.0))     # a igual acero, el de más demanda
            comun[clave] = {"d": m["d"], "s": m["s"], "gobierna": idt}
    return comun
