"""Fachada del diseño de muros (placas) para la app: todo entra y sale como dict serializable a JSON.

- muros_del_edificio: piers del modelo (paños agrupados por nivel y etiqueta).
- seccion_muro: sección de un pier con el armado automático.
- proponer_muro: diseño inicial con las cargas (bordes, malla, estribos y grapas).
- disenar_muro: superficie P-M2-M3 (nominal = SAP «No phi», reducida E.060, probable 1.25fy), momento-curvatura y diseño E.060.
- curva_mc: momento-curvatura para una P y un ángulo.
- enviar_sap: dibuja la sección en el Section Designer de SAP2000.
Sin GUI ni CAD; ETABS y SAP2000 solo se importan al usarse.
"""
from __future__ import annotations

import math
from typing import Any, Dict, List, Optional

from .etabs.schemas import EdificioDTO
from .muros import (CargaMuro, DisenoMuro, MaterialesMuro, MomentoCurvatura, OpcionesArmado, OpcionesDisenoMuro, Panel,
                    SeccionMuro, seccion_desde_dict, seccion_desde_placas)
from .muros.diseno import armar_detallado, proponer_armado, proponer_estribos
from .muros.seccion import DIAMETROS


def _placas_pier(ed: EdificioDTO, nivel: str, label: str) -> List[Dict[str, Any]]:
    out = []
    for p in ed.placas:
        if p.label != label or getattr(p, "material", "concreto") != "concreto":
            continue
        if p.nivel not in (None, nivel):
            continue
        out.append({"id": p.id, "x1": p.x1, "y1": p.y1, "x2": p.x2, "y2": p.y2, "espesor": p.espesor})
    return out


def muros_del_edificio(ed: EdificioDTO) -> List[Dict[str, Any]]:
    """Piers por nivel: id «nivel|label», paños y espesor; los muros de albañilería no entran."""
    niveles = [n.nombre for n in ed.niveles]
    res: Dict[str, Dict[str, Any]] = {}
    for p in ed.placas:
        if getattr(p, "material", "concreto") != "concreto":
            continue
        for nv in ([p.nivel] if p.nivel else niveles):
            clave = f"{nv}|{p.label}"
            d = res.setdefault(clave, {"id": clave, "nivel": nv, "label": p.label, "paneles": 0, "largo": 0.0})
            d["paneles"] += 1
            d["largo"] += math.hypot(p.x2 - p.x1, p.y2 - p.y1)
    orden = {n: i for i, n in enumerate(niveles)}
    return sorted(res.values(), key=lambda d: (orden.get(d["nivel"], 99), d["label"]))


def _altura_sobre(ed: EdificioDTO, nivel: str) -> float:
    """hm (m): altura del edificio sobre la base del nivel (sección crítica del muro en ese nivel)."""
    zs = {n.nombre: (n.z, n.altura) for n in ed.niveles}
    if nivel not in zs:
        return 15.0
    z, h = zs[nivel]
    ztop = max(n.z for n in ed.niveles)
    return round(ztop - (z - h), 3)


def _materiales(m: Optional[Dict[str, Any]]) -> MaterialesMuro:
    m = m or {}
    return MaterialesMuro.desde(fc=float(m.get("fc", 280)), fy=float(m.get("fy", 4200)), Ec=m.get("Ec"),
                                Es=float(m.get("Es", 2.0e6)))


def seccion_muro(ed: EdificioDTO, id_muro: str, armado: Optional[Dict[str, Any]] = None,
                 angulo: Optional[float] = None, materiales: Optional[Dict[str, Any]] = None) -> SeccionMuro:
    """Sección del pier armada; `angulo` = eje local 2 del pier en ETABS (sin dato: el del paño más largo).
    El estribo de cada zona de borde es el más económico que cumple con estos materiales (proponer_estribos)."""
    nivel, label = id_muro.split("|", 1)
    placas = _placas_pier(ed, nivel, label)
    sec = seccion_desde_placas(placas, angulo=angulo, nombre=f"{label}_{nivel}")
    return proponer_estribos(armar_detallado(sec, OpcionesArmado(**(armado or {}))), _materiales(materiales))


def seccion_libre(paneles: List[Dict[str, Any]], armado: Optional[Dict[str, Any]] = None,
                  materiales: Optional[Dict[str, Any]] = None, nombre: str = "") -> SeccionMuro:
    """Sección dibujada en la app (sin ETABS): paños en cm ({id, x1, y1, x2, y2, t}) con armado automático, como un pier
    importado: zonas de borde en los extremos y encuentros, malla entre ellas y el estribo más económico que cumple."""
    if not paneles:
        raise ValueError("La sección no tiene paños: dibuje al menos uno.")
    ps = [Panel(str(q["id"]), float(q["x1"]), float(q["y1"]), float(q["x2"]), float(q["y2"]), float(q["t"])) for q in paneles]
    if any(math.hypot(q.x2 - q.x1, q.y2 - q.y1) < 1.0 or q.t <= 0 for q in ps):
        raise ValueError("Cada paño necesita largo y espesor mayores que cero.")
    sec = SeccionMuro(ps, nombre=nombre)
    return proponer_estribos(armar_detallado(sec, OpcionesArmado(**(armado or {}))), _materiales(materiales))


def proponer_muro(seccion: Dict[str, Any], materiales: Dict[str, Any], cargas: List[Dict[str, Any]],
                  opciones: Optional[Dict[str, Any]] = None, armado: Optional[Dict[str, Any]] = None) -> SeccionMuro:
    """Diseño inicial con las cargas (diseno.proponer_armado) sobre los paños de la sección: bordes, malla, estribos y
    grapas. Descarta el armado anterior."""
    sec = seccion_desde_dict(seccion)
    op = OpcionesDisenoMuro(**{k: v for k, v in (opciones or {}).items() if k in OpcionesDisenoMuro.__dataclass_fields__})
    arm = OpcionesArmado(**{k: v for k, v in (armado or {}).items() if k in OpcionesArmado.__dataclass_fields__})
    return proponer_armado(sec, _materiales(materiales), cargas_desde_dicts(cargas), op, arm)


def geometria_seccion(seccion: Dict[str, Any]) -> Dict[str, Any]:
    """Rearma el contorno de una sección editada (unión de sus paños) y la recentra en su centroide, conservando sus
    zonas y barras (desplazadas igual): para seguir dibujando paños sobre una sección ya armada."""
    return seccion_desde_dict(seccion).to_dict()


def cargas_desde_dicts(cargas: List[Dict[str, Any]]) -> List[CargaMuro]:
    out = []
    for c in cargas:
        out.append(CargaMuro(combo=str(c.get("combo", "")), P=float(c.get("P", 0.0)), M2=float(c.get("M2", 0.0)),
                             M3=float(c.get("M3", 0.0)), V2=float(c.get("V2", 0.0)), V3=float(c.get("V3", 0.0)),
                             ubicacion=str(c.get("ubicacion", "Bottom")), sismica=c.get("sismica")))
    return out


def cargas_demo(ed: EdificioDTO, id_muro: str, sec: SeccionMuro) -> List[Dict[str, Any]]:
    """Sin ETABS: cargas de ejemplo a partir de la envolvente axial del pier (marcadas como «demo»)."""
    nivel, label = id_muro.split("|", 1)
    pl = next((p for p in ed.placas if p.label == label and p.nivel in (None, nivel) and p.fuerzas), None)
    Pmax = Pmin = 0.0
    if pl and pl.fuerzas:
        Pmax = -min(pl.fuerzas.get("P_min", [0.0]))      # compresión +
        Pmin = -max(pl.fuerzas.get("P_max", [0.0]))
    Pg = max(Pmax, 0.05 * 280 * sec.area / 1000)
    xmin, _, xmax, _ = sec.limites()
    M = 0.25 * Pg * (xmax - xmin) / 100.0
    H = max((n.z for n in ed.niveles), default=10.0)
    V = M / max(0.6 * H, 1.0)          # brazo de corte: 0.6 de la altura total
    return [
        {"combo": "1.4CM+1.7CV (demo)", "P": round(Pg, 2), "M3": round(0.05 * M, 2), "V2": round(0.05 * V, 2), "sismica": False},
        {"combo": "1.25(CM+CV)+SX (demo)", "P": round(0.85 * Pg, 2), "M3": round(M, 2), "V2": round(V, 2), "sismica": True},
        {"combo": "1.25(CM+CV)-SX (demo)", "P": round(0.85 * Pg, 2), "M3": round(-M, 2), "V2": round(-V, 2), "sismica": True},
        {"combo": "0.9CM+SX (demo)", "P": round(max(0.55 * Pg, Pmin), 2), "M3": round(M, 2), "V2": round(V, 2), "sismica": True},
        {"combo": "0.9CM-SX (demo)", "P": round(max(0.55 * Pg, Pmin), 2), "M3": round(-M, 2), "V2": round(-V, 2), "sismica": True},
    ]


def _json(o: Any) -> Any:
    """Convierte numpy (bool, float, arrays) y tuplas a tipos JSON."""
    import numpy as np
    if isinstance(o, dict):
        return {k: _json(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_json(v) for v in o]
    if isinstance(o, np.ndarray):
        return [_json(v) for v in o.tolist()]
    if isinstance(o, np.bool_):
        return bool(o)
    if isinstance(o, np.integer):
        return int(o)
    if isinstance(o, (float, np.floating)):
        f = float(o)
        return f if math.isfinite(f) else None
    return o


def disenar_muro(seccion: Dict[str, Any] | SeccionMuro, materiales: Dict[str, Any], cargas: List[Dict[str, Any]],
                 opciones: Optional[Dict[str, Any]] = None, mc: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Diseño completo. `mc`: {"P": tonf, "theta": grados} para la curva momento-curvatura mostrada."""
    sec = seccion if isinstance(seccion, SeccionMuro) else seccion_desde_dict(seccion)
    mat = _materiales(materiales)
    op = OpcionesDisenoMuro(**{k: v for k, v in (opciones or {}).items() if k in OpcionesDisenoMuro.__dataclass_fields__})
    cs = cargas_desde_dicts(cargas)
    dis = DisenoMuro(sec, mat, cs, op)
    res = dis.disenar()
    sup = dis.sup
    superficie = {
        "resumen": sup.resumen(),
        "curvas": [c.to_dict() for c in sup.curvas],
        "M3": {
            "nominal": sup.diagrama_eje("M3", "nominal"),
            "reducido": sup.diagrama_eje("M3", "reducido"),
            "probable": sup.diagrama_eje("M3", "probable"),
        },
        "M2": {
            "nominal": sup.diagrama_eje("M2", "nominal"),
            "reducido": sup.diagrama_eje("M2", "reducido"),
            "probable": sup.diagrama_eje("M2", "probable"),
        },
    }
    # curva M-φ: la pedida o la de la combinación sísmica con mayor P
    if mc is None:
        sis = [c for c in cs if c.es_sismica] or cs
        cr = max(sis, key=lambda c: c.P) if sis else None
        th = 0.0 if (cr is None or cr.M3 >= 0) else 180.0
        mc = {"P": cr.P if cr else 0.0, "theta": th}
    curva = dis.mc.curva(float(mc.get("P", 0.0)), float(mc.get("theta", 0.0))).to_dict()
    return _json({"seccion": sec.to_dict(), "materiales": mat.to_dict(), "superficie": superficie,
                  "momento_curvatura": curva, "cargas": cargas, **res})


def curva_mc(seccion: Dict[str, Any], materiales: Dict[str, Any], P: float, theta: float) -> Dict[str, Any]:
    sec = seccion_desde_dict(seccion)
    mat = _materiales(materiales)
    return _json(MomentoCurvatura(sec, mat).curva(P, theta).to_dict())


def enviar_sap(seccion: Dict[str, Any], materiales: Dict[str, Any], nombre: str = "") -> Dict[str, Any]:
    from .muros.sap2000 import enviar_seccion
    sec = seccion_desde_dict(seccion)
    mat = _materiales(materiales)
    return _json(enviar_seccion(sec, mat, nombre or sec.nombre))


def cargas_etabs(id_muro: str, combos: Optional[List[str]] = None) -> Dict[str, Any]:
    """Fuerzas del pier leídas en vivo de ETABS (modelo base)."""
    from .etabs.oapi.conector import ConectorEtabs
    from .muros.etabs_piers import angulo_pier, combos_etabs, fuerzas_pier
    nivel, label = id_muro.split("|", 1)
    con = ConectorEtabs()
    m = con.conectar(intentar_abrir_si_falla=False)
    try:
        cs = fuerzas_pier(m, label, nivel, combos)
        return {"cargas": [c.__dict__ for c in cs], "angulo": angulo_pier(m, label, nivel),
                "combos": combos_etabs(m)}
    finally:
        con.desconectar()


def diametros() -> List[str]:
    return list(DIAMETROS)
