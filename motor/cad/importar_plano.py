# -*- coding: utf-8 -*-
"""Plano de AutoCAD (.dxf o .dwg) para calcarlo bajo la planta de losas, como «Importar CAD» de Revit.

Se lee el espacio modelo tal como está (el plano ya va solo y en el origen): los bloques se descomponen (lo que está en la
capa «0» dentro de un bloque toma la capa de su inserción, como en AutoCAD), las curvas se convierten en polilíneas y los
textos se conservan con su altura y giro. Todo se entrega en metros y agrupado por capa, con el color y el estado
(encendida, inutilizada) de cada capa en el archivo.

Un .dwg se pasa a .dxf con el AutoCAD instalado (sobre una copia, sin tocar el original) y luego se lee igual.
"""
from __future__ import annotations

import math
import os
import shutil
import tempfile
from typing import Any, Dict, Iterable, List, Optional, Tuple

import ezdxf
from ezdxf import path as ezpath
from ezdxf.colors import aci2rgb

# Metros por unidad del dibujo según $INSUNITS
METROS_POR_UNIDAD: Dict[int, float] = {1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1.0, 14: 0.1}
UNIDADES: Dict[str, float] = {"m": 1.0, "cm": 0.01, "mm": 0.001}
TOLERANCIA_CURVA = 0.005          # m: flecha máxima al convertir arcos y curvas en tramos rectos
MAX_PUNTOS = 600_000              # un plano más pesado se corta (con aviso)
MAX_TEXTOS = 6_000
GEOMETRIA = {"LINE", "LWPOLYLINE", "POLYLINE", "ARC", "CIRCLE", "ELLIPSE", "SPLINE", "HATCH", "SOLID", "TRACE", "3DFACE"}
TEXTOS = {"TEXT", "MTEXT", "ATTRIB"}
COMPUESTOS = {"INSERT", "DIMENSION", "LEADER", "MLEADER", "MULTILEADER", "ARC_DIMENSION", "RADIAL_DIMENSION"}


def _hex(rgb: Tuple[int, int, int]) -> str:
    return "#{:02x}{:02x}{:02x}".format(*rgb)


def _dwg_a_dxf(ruta: str) -> str:
    """Copia del .dwg pasada a .dxf con el AutoCAD instalado; devuelve la ruta del .dxf temporal."""
    try:
        import win32com.client  # type: ignore
    except ImportError as exc:      # pragma: no cover - solo Windows
        raise ValueError("Para leer un .dwg se necesita AutoCAD en este equipo; guarde el plano como .dxf.") from exc
    carpeta = tempfile.mkdtemp(prefix="sd_cad_")
    copia, dxf = os.path.join(carpeta, "plano.dwg"), os.path.join(carpeta, "plano.dxf")
    shutil.copyfile(ruta, copia)
    try:
        try:
            app = win32com.client.GetActiveObject("AutoCAD.Application")
        except Exception:
            app = win32com.client.Dispatch("AutoCAD.Application")
        doc = app.Documents.Open(copia, True)
        try:
            doc.SaveAs(dxf, 61)                 # acR2013_dxf
        finally:
            doc.Close(False)
    except Exception as exc:        # pragma: no cover - depende de AutoCAD
        raise ValueError(f"AutoCAD no pudo convertir el .dwg ({exc}); guarde el plano como .dxf.") from exc
    return dxf


def _hojas(entidades: Iterable[Any], capa_padre: Optional[str] = None, nivel: int = 0) -> Iterable[Any]:
    """Entidades simples del espacio modelo, con los bloques, cotas y directrices descompuestos."""
    for e in entidades:
        tipo = e.dxftype()
        if capa_padre and e.dxf.get("layer", "0") == "0":
            e.dxf.layer = capa_padre
        if tipo in COMPUESTOS:
            if nivel > 12:
                continue
            try:
                hijos = list(e.virtual_entities())
            except Exception:
                continue
            yield from _hojas(hijos, e.dxf.get("layer", "0"), nivel + 1)
            if tipo == "INSERT":
                for a in getattr(e, "attribs", []):
                    yield a
        else:
            yield e


def leer_plano_cad(ruta: str, unidades: str = "auto") -> Dict[str, Any]:
    """Plano en metros: {archivo, unidades, capas: [{nombre, color, encendida, trazos: [[x, y, x, y…], …],
    cerrados: [bool], textos: [{t, x, y, h, giro}]}], caja, avisos}."""
    if not os.path.isfile(ruta):
        raise ValueError(f"No existe el archivo «{ruta}».")
    ext = os.path.splitext(ruta)[1].lower()
    if ext not in (".dxf", ".dwg"):
        raise ValueError("El plano debe ser .dxf o .dwg.")
    leer = _dwg_a_dxf(ruta) if ext == ".dwg" else ruta
    try:
        doc = ezdxf.readfile(leer)
    except IOError as exc:
        raise ValueError(f"No se pudo abrir el plano: {exc}") from exc
    except ezdxf.DXFStructureError as exc:
        raise ValueError(f"El .dxf está dañado: {exc}") from exc

    avisos: List[str] = []
    ins = int(doc.header.get("$INSUNITS", 0) or 0)
    if unidades in UNIDADES:
        k, und = UNIDADES[unidades], unidades
    elif ins in METROS_POR_UNIDAD:
        k = METROS_POR_UNIDAD[ins]
        und = {0.001: "mm", 0.01: "cm", 1.0: "m"}.get(k, f"{k:g} m")
    else:
        k, und = 0.0, ""                # se decide por el tamaño del dibujo

    capas_doc = {c.dxf.name: c for c in doc.layers}
    capas: Dict[str, Dict[str, Any]] = {}

    def capa(nombre: str) -> Dict[str, Any]:
        if nombre not in capas:
            c = capas_doc.get(nombre)
            color = "#ffffff"
            encendida = True
            if c is not None:
                rgb = c.rgb
                color = _hex(rgb) if rgb else _hex(aci2rgb(abs(c.color) or 7))
                encendida = c.is_on() and not c.is_frozen()
            capas[nombre] = {"nombre": nombre, "color": color, "aci": abs(c.color) if c is not None else 7,
                             "encendida": encendida, "trazos": [], "cerrados": [], "textos": []}
        return capas[nombre]

    trazos_crudos: List[Tuple[str, List[Tuple[float, float]], bool]] = []
    textos_crudos: List[Tuple[str, str, float, float, float, float]] = []
    puntos = 0
    # La tolerancia de curvas se fija en metros: sin unidades conocidas se usa la de cm (la más común) y se reajusta
    dist = TOLERANCIA_CURVA / (k or 0.01)
    for e in _hojas(doc.modelspace()):
        tipo = e.dxftype()
        nombre = e.dxf.get("layer", "0")
        if tipo in TEXTOS:
            if len(textos_crudos) >= MAX_TEXTOS:
                continue
            try:
                t = e.plain_text() if tipo == "MTEXT" else e.plain_text()
            except Exception:
                t = str(e.dxf.get("text", ""))
            t = " ".join(str(t).split())
            if not t:
                continue
            p = e.dxf.get("insert", (0, 0, 0))
            h = float(e.dxf.get("char_height" if tipo == "MTEXT" else "height", 0.0) or 0.0)
            giro = float(e.dxf.get("rotation", 0.0) or 0.0)
            if tipo == "MTEXT" and e.dxf.hasattr("text_direction"):
                d = e.dxf.text_direction
                giro = math.degrees(math.atan2(d[1], d[0]))
            textos_crudos.append((nombre, t, float(p[0]), float(p[1]), h, giro))
            continue
        if tipo not in GEOMETRIA or puntos > MAX_PUNTOS:
            continue
        try:
            if tipo == "HATCH":
                caminos = list(ezpath.from_hatch(e))
            else:
                caminos = [ezpath.make_path(e)]
        except Exception:
            continue
        for c in caminos:
            try:
                pts = [(float(v.x), float(v.y)) for v in c.flattening(dist)]
            except Exception:
                continue
            if len(pts) < 2:
                continue
            cerrado = len(pts) > 2 and math.hypot(pts[0][0] - pts[-1][0], pts[0][1] - pts[-1][1]) < 1e-9
            if cerrado:
                pts = pts[:-1]
            trazos_crudos.append((nombre, pts, cerrado))
            puntos += len(pts)
    if puntos > MAX_PUNTOS:
        avisos.append(f"El plano es muy pesado: se leyeron los primeros {MAX_PUNTOS:,} puntos. Deje solo la planta en el archivo.")
    if not trazos_crudos and not textos_crudos:
        raise ValueError("El espacio modelo del plano está vacío.")

    xs = [x for _, pts, _ in trazos_crudos for x, _ in pts] or [t[2] for t in textos_crudos]
    ys = [y for _, pts, _ in trazos_crudos for _, y in pts] or [t[3] for t in textos_crudos]
    if not k:
        # Sin unidades en el archivo: por el tamaño, un edificio mide decenas de metros
        ancho = max(max(xs) - min(xs), max(ys) - min(ys))
        k, und = (0.001, "mm") if ancho > 2000 else (0.01, "cm") if ancho > 200 else (1.0, "m")
        avisos.append(f"El archivo no declara sus unidades: se tomaron {und} por el tamaño del dibujo.")

    r = lambda v: round(v * k, 4)
    for nombre, pts, cerrado in trazos_crudos:
        q = capa(nombre)
        q["trazos"].append([c for x, y in pts for c in (r(x), r(y))])
        q["cerrados"].append(cerrado)
    for nombre, t, x, y, h, giro in textos_crudos:
        capa(nombre)["textos"].append({"t": t, "x": r(x), "y": r(y), "h": round(max(h, 1e-6) * k, 4), "giro": round(giro, 3)})
    lista = sorted(capas.values(), key=lambda c: c["nombre"].lower())
    return {"archivo": os.path.basename(ruta), "ruta": ruta, "unidades": und,
            "caja": [r(min(xs)), r(min(ys)), r(max(xs)), r(max(ys))], "capas": lista, "avisos": avisos,
            "puntos": puntos, "textos": len(textos_crudos)}
