# -*- coding: utf-8 -*-
"""Modelo de ETABS con los muros divididos físicamente, para las reacciones de la base de la cimentación.

Copia el .EDB del modelo (el abierto en ETABS; el original no se toca ni se guarda) a «<nombre> - muros 0.50 m\\» junto
a él, la abre en una instancia de ETABS aparte y oculta (la ventana del usuario no cambia) y divide cada muro (área
vertical, de concreto o de albañilería) en paños de a lo más ``tam`` × ``tam``, como «Divide Shells» de ETABS: objetos
nuevos, no un mallado interno. Cada paño:

- conserva el orden de vértices del muro (los mismos ejes locales, signos y modificadores f11/f22);
- lleva su sección, pier, spandrel, modificadores, ejes locales, restricción de borde, grupos, sobrescritura de
  material, masa, resorte y cargas de área.

Los nudos nuevos del borde inferior de un muro apoyado llevan el apoyo (o el resorte) de sus esquinas, y los de un borde
con diafragma de nudo, ese diafragma. Corre solo los casos de la base (CM, CV, SX, SY y los que estos piden: modal,
condiciones iniciales) y lee la base como la importación del modelo para la cimentación: reacción de cada nudo de los
muros y sismo con el signo del modo dominante. Cada placa conserva la etiqueta de su muro original.
"""
from __future__ import annotations

import hashlib
import math
import os
import shutil
import time
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple

from .casos_memoria import CASO_MODAL, nombres_caso

P3 = Tuple[float, float, float]
ORIENTACION_MURO = 1          # eAreaDesignOrientation.Wall
CASO_TERMINADO = 4            # GetCaseStatus: Finished
SOLVER_MULTIHILO = 2          # SetSolverOption_3: Multi-threaded
TAM_DEFECTO = 0.50


# Geometría -----------------------------------------------------------------------------------------------------------

@dataclass(frozen=True)
class RejillaMuro:
    """Paños de un muro de 4 vértices: parche bilineal con u a lo largo del muro y v en altura (v = 0 abajo). ``uv``:
    (u, v) de cada vértice del muro en su orden de ETABS, que cada paño repite."""
    esquinas: Tuple[P3, P3, P3, P3]
    uv: Tuple[Tuple[int, int], ...]
    nu: int
    nv: int

    def punto(self, u: float, v: float) -> P3:
        w = [(u if a else 1 - u) * (v if b else 1 - v) for a, b in self.uv]
        return tuple(sum(wk * p[c] for wk, p in zip(w, self.esquinas)) for c in range(3))  # type: ignore[return-value]

    def panos(self) -> List[Tuple[int, int, List[P3]]]:
        """(i, j, vértices) de cada paño, j = 0 la fila de abajo."""
        return [(i, j, [self.punto((i + a) / self.nu, (j + b) / self.nv) for a, b in self.uv])
                for j in range(self.nv) for i in range(self.nu)]

    def vertices_borde(self, v: int) -> List[int]:
        """Índices (en el orden del muro) de los vértices que están en el borde v (0 abajo, 1 arriba)."""
        return [k for k, (_, b) in enumerate(self.uv) if b == v]


def rejilla_muro(esquinas: Sequence[P3], tam: float) -> RejillaMuro:
    """Rejilla de paños de a lo más ``tam`` (m) de un muro de 4 vértices en cualquier orden de ETABS. Los lados «en
    altura» son el par opuesto de mayor desnivel; el de abajo, el de menor cota media."""
    p = [tuple(float(c) for c in q) for q in esquinas]
    if len(p) != 4:
        raise ValueError("El muro no tiene 4 vértices")
    dz = lambda i, j: abs(p[j][2] - p[i][2])  # noqa: E731
    largo = lambda i, j: math.dist(p[i], p[j])  # noqa: E731
    zm = lambda i, j: (p[i][2] + p[j][2]) / 2  # noqa: E731
    if dz(1, 2) + dz(3, 0) >= dz(0, 1) + dz(2, 3):     # 0-1 y 2-3 a lo largo del muro
        a = 0 if zm(0, 1) <= zm(2, 3) else 1
        uv = ((0, a), (1, a), (1, 1 - a), (0, 1 - a))
        L, H = max(largo(0, 1), largo(2, 3)), max(largo(1, 2), largo(3, 0))
    else:                                               # 1-2 y 3-0 a lo largo del muro
        a = 0 if zm(1, 2) <= zm(3, 0) else 1
        uv = ((0, 1 - a), (0, a), (1, a), (1, 1 - a))
        L, H = max(largo(1, 2), largo(3, 0)), max(largo(0, 1), largo(2, 3))
    n = lambda x: max(1, math.ceil(x / tam - 1e-6))  # noqa: E731
    return RejillaMuro(tuple(p), uv, n(L), n(H))  # type: ignore[arg-type]


# División en ETABS ---------------------------------------------------------------------------------------------------

@dataclass
class ResultadoDivision:
    muros: int = 0                       # muros divididos
    panos: int = 0                       # paños creados
    nudos_apoyados: int = 0              # nudos nuevos con el apoyo de la base
    etiquetas: Dict[Tuple[str, str], str] = field(default_factory=dict)   # (piso, etiqueta del paño) → la del muro
    avisos: List[str] = field(default_factory=list)


def _nombre(r: Any) -> str:
    return next((v for v in r if isinstance(v, str) and v), "") if isinstance(r, (list, tuple)) else ""


def dividir_muros(sm: Any, tam: float = TAM_DEFECTO) -> ResultadoDivision:
    """Divide en el SapModel abierto (desbloqueado) cada muro en paños de a lo más ``tam`` × ``tam``."""
    res = ResultadoDivision()
    A, P = sm.AreaObj, sm.PointObj
    nombres = [str(n) for n in (A.GetNameList(0, [])[1] or [])]
    for n in nombres:
        if A.GetDesignOrientation(n, 0)[0] != ORIENTACION_MURO or A.GetOpening(n, False)[0]:
            continue
        pts = [str(q) for q in A.GetPoints(n, 0, [])[1]]
        etiqueta, piso = A.GetLabelFromName(n, "", "")[:2]
        if len(pts) != 4:
            res.avisos.append(f"{etiqueta} ({piso}): muro de {len(pts)} vértices, queda sin dividir")
            continue
        rej = rejilla_muro([P.GetCoordCartesian(q, 0, 0, 0)[:3] for q in pts], tam)
        if rej.nu * rej.nv == 1:
            continue
        # Asignaciones del muro que pasan a cada paño
        prop = A.GetProperty(n, "")[0]
        pier, spandrel = A.GetPier(n, "")[0], A.GetSpandrel(n, "")[0]
        mods = list(A.GetModifiers(n, [])[0])
        ang = float(A.GetLocalAxes(n, 0, False)[0])
        borde = bool(A.GetEdgeConstraint(n, False)[0])
        grupos = [g for g in (A.GetGroupAssign(n, 0, [])[1] or []) if g.upper() != "ALL"]
        mat = A.GetMaterialOverwrite(n, "")[0]
        masa = float(A.GetMass(n, 0)[0])
        resorte = A.GetSpringAssignment(n, "")[0]
        lu = A.GetLoadUniform(n, 0, [], [], [], [], [], 0)
        cargas = list(zip(lu[2], lu[5], lu[4], lu[3])) if lu[0] else []        # patrón, valor, dirección, sistema
        # Apoyo, resorte y diafragma de las esquinas de cada borde (abajo / arriba)
        bordes: Dict[int, Dict[str, Any]] = {}
        for v in (0, 1):
            ks = rej.vertices_borde(v)
            apoyos = [tuple(bool(x) for x in P.GetRestraint(pts[k], [])[0]) for k in ks]
            muelles = [tuple(float(x) for x in (P.GetSpring(pts[k], [])[0] or ())) for k in ks]
            diafragmas = [tuple(P.GetDiaphragm(pts[k], 0, "")[:2]) for k in ks]
            bordes[v] = {"apoyo": apoyos[0] if len(set(apoyos)) == 1 and any(apoyos[0]) else None,
                         "resorte": muelles[0] if len(set(muelles)) == 1 and any(muelles[0]) else None,
                         "diafragma": diafragmas[0] if len(set(diafragmas)) == 1 and diafragmas[0][0] == 3 else None}
        apoyado = bordes[0]["apoyo"] is not None or bordes[0]["resorte"] is not None
        filas = {0: [], rej.nv - 1: []} if any(b["apoyo"] or b["resorte"] or b["diafragma"] for b in bordes.values()) else {}
        for i, j, vert in rej.panos():
            r = A.AddByCoord(4, [q[0] for q in vert], [q[1] for q in vert], [q[2] for q in vert], "", prop)
            nm = _nombre(r)
            if not nm:
                res.avisos.append(f"{etiqueta} ({piso}): ETABS no creó un paño")
                continue
            res.panos += 1
            if pier not in ("", "None"):
                A.SetPier(nm, pier)
            if spandrel not in ("", "None"):
                A.SetSpandrel(nm, spandrel)
            if any(abs(m - 1.0) > 1e-12 for m in mods):
                A.SetModifiers(nm, mods)
            if abs(ang) > 1e-9:
                A.SetLocalAxes(nm, ang)
            A.SetEdgeConstraint(nm, borde)
            for g in grupos:
                A.SetGroupAssign(nm, g, False)
            if mat not in ("", "None"):
                A.SetMaterialOverwrite(nm, mat)
            if masa > 0:
                A.SetMass(nm, masa)
            if resorte:
                A.SetSpringAssignment(nm, resorte)
            for pat, val, dire, csys in cargas:
                A.SetLoadUniform(nm, pat, float(val), int(dire), False, csys)
            if apoyado:      # las placas de la base conservan la etiqueta del muro
                et, ps = A.GetLabelFromName(nm, "", "")[:2]
                res.etiquetas[(ps, et)] = etiqueta
            if j in filas:
                filas[j].append(nm)
        A.Delete(n, 0)
        res.muros += 1
        # Nudos nuevos de los bordes: el apoyo, el resorte y el diafragma de sus esquinas
        for v, fila in ((0, filas.get(0, [])), (1, filas.get(rej.nv - 1, []))):
            b = bordes[v]
            if not (b["apoyo"] or b["resorte"] or b["diafragma"]):
                continue
            nuevos: Set[str] = set()
            for nm in fila:
                pq = [str(q) for q in A.GetPoints(nm, 0, [])[1]]
                nuevos.update(pq[k] for k in rej.vertices_borde(v))
            for q in nuevos - set(pts):
                if b["apoyo"]:
                    P.SetRestraint(q, list(b["apoyo"]))
                    res.nudos_apoyados += v == 0
                if b["resorte"]:
                    P.SetSpring(q, list(b["resorte"]))
                if b["diafragma"]:
                    P.SetDiaphragm(q, 3, b["diafragma"][1])
    return res


# Casos y análisis ----------------------------------------------------------------------------------------------------

def casos_para_correr(sm: Any, nombres: Sequence[str]) -> List[str]:
    """Casos de carga que hay que analizar para tener ``nombres`` (casos o combinaciones): los de las combinaciones,
    el modal de cada espectro y el caso de condiciones iniciales de cada uno."""
    combos = set(sm.RespCombo.GetNameList(0, [])[1] or [])
    casos = set(sm.LoadCases.GetNameList(0, [])[1] or [])
    fuera: List[str] = []
    vistos: Set[str] = set()

    def visitar(nombre: str) -> None:
        if not nombre or nombre in vistos:
            return
        vistos.add(nombre)
        if nombre in combos:
            r = sm.RespCombo.GetCaseList(nombre, 0, [], [], [])
            for k in range(int(r[0])):
                visitar(str(r[2][k]))
            return
        if nombre not in casos:
            return
        fuera.append(nombre)
        for previo in (_modal_de(sm, nombre), _inicial_de(sm, nombre)):
            visitar(previo)

    for n in nombres:
        visitar(n)
    return fuera


def _modal_de(sm: Any, caso: str) -> str:
    try:
        r = sm.LoadCases.ResponseSpectrum.GetModalCase(caso, "")
        return str(r[0]) if r and not r[-1] else ""
    except Exception:
        return ""


def _inicial_de(sm: Any, caso: str) -> str:
    try:
        r = sm.LoadCases.StaticLinear.GetInitialCase(caso, "")
        return str(r[0]) if r and not r[-1] and str(r[0]) not in ("", "None") else ""
    except Exception:
        return ""


# Orquestación --------------------------------------------------------------------------------------------------------

def _sha256(ruta: str) -> str:
    h = hashlib.sha256()
    with open(ruta, "rb") as f:
        for bloque in iter(lambda: f.read(1 << 20), b""):
            h.update(bloque)
    return h.hexdigest()


def ruta_copia(ruta_base: str, tam: float) -> str:
    """«<carpeta del modelo>\\<nombre> - muros 0.50 m\\<nombre> - muros 0.50 m.EDB»."""
    nombre = os.path.splitext(os.path.basename(ruta_base))[0]
    sufijo = f"{nombre} - muros {tam:.2f} m"
    return os.path.join(os.path.dirname(os.path.abspath(ruta_base)), sufijo, sufijo + ".EDB")


def generar_modelo_muros_discretizados(ruta_base: str, tam: float = TAM_DEFECTO,
                                       casos_columnas: Optional[Dict[str, Any]] = None,
                                       casos_asignados: Optional[Dict[str, Any]] = None) -> Tuple[Any, Dict[str, Any]]:
    """Copia, divide, analiza y lee la base. Devuelve (EdificioDTO para la cimentación, resumen)."""
    from .conector import ConectorEtabs
    from .conversor_edificio import ConversorEdificio
    from .extractor_completo import ExtractorEtabsCompleto, sugerir_casos_columnas

    if not tam or tam <= 0:
        raise ValueError("El tamaño de la división debe ser mayor que cero.")
    ruta_base = os.path.abspath(ruta_base)
    if not os.path.isfile(ruta_base):
        raise FileNotFoundError(f"No se encontró el modelo de ETABS «{ruta_base}».")
    t_inicio = time.perf_counter()
    tiempos: Dict[str, float] = {}
    huella = _sha256(ruta_base)
    copia = ruta_copia(ruta_base, tam)
    carpeta = os.path.dirname(copia)
    if os.path.isdir(carpeta):                       # la carpeta es de esta opción: se rehace entera
        shutil.rmtree(carpeta, ignore_errors=True)
    os.makedirs(carpeta, exist_ok=True)
    shutil.copy2(ruta_base, copia)

    import comtypes.client
    import comtypes.gen.ETABSv1 as E
    t0 = time.perf_counter()
    helper = comtypes.client.CreateObject("ETABSv1.Helper").QueryInterface(E.cHelper)
    etabs = helper.CreateObject(ConectorEtabs._detectar_ruta_exe())
    if etabs.ApplicationStart() != 0:
        raise RuntimeError("No se pudo iniciar ETABS para el modelo de los muros discretizados.")
    try:
        etabs.Hide()
        sm = etabs.SapModel
        tiempos["inicio"] = round(time.perf_counter() - t0, 1)
        t0 = time.perf_counter()
        if sm.File.OpenFile(copia) != 0:
            raise RuntimeError(f"ETABS no pudo abrir la copia «{copia}».")
        sm.SetPresentUnits(12)
        if sm.GetModelIsLocked():
            sm.SetModelIsLocked(False)
        tiempos["abrir"] = round(time.perf_counter() - t0, 1)

        t0 = time.perf_counter()
        div = dividir_muros(sm, tam)
        if not div.muros:
            raise RuntimeError(f"El modelo no tiene muros mayores que {tam:.2f} m para dividir.")
        tiempos["dividir"] = round(time.perf_counter() - t0, 1)

        # Casos de la base: los de la importación principal (o los sugeridos por nombre)
        _, cargas = ExtractorEtabsCompleto(sm).leer_casos()
        casos_col = {k: v for k, v in (casos_columnas or casos_asignados or sugerir_casos_columnas(cargas)).items() if v}
        if not casos_col:
            raise RuntimeError("No hay casos CM, CV, SX y SY para leer la base: asígnelos al importar el modelo.")
        combos = [c.nombre for c in cargas.combinaciones]
        # y el primer modal del modelo: con él firma el sismo la importación (_firmar_sismo), aquí igual
        modal = next((c.nombre for c in cargas.casos if c.tipo_etabs == CASO_MODAL), None)
        correr = casos_para_correr(sm, [n for v in casos_col.values() for n in nombres_caso(v, combos)] + ([modal] if modal else []))
        t0 = time.perf_counter()
        # Solver multihilo en la copia: el modelo dividido tiene muchas más ecuaciones (curso: 1 410 → 35 784) y con el
        # estándar el análisis tarda 3 veces más; el mismo sistema, los mismos resultados
        so = sm.Analyze.GetSolverOption_3(0, 0, 0, 0, 0, "")
        sm.Analyze.SetSolverOption_3(SOLVER_MULTIHILO, so[1], so[2], so[3], so[4], so[5])
        sm.File.Save(copia)
        sm.Analyze.SetRunCaseFlag("", False, True)
        for c in correr:
            sm.Analyze.SetRunCaseFlag(c, True, False)
        if sm.Analyze.RunAnalysis() != 0:
            raise RuntimeError("ETABS no pudo analizar el modelo de los muros discretizados.")
        r = sm.Analyze.GetCaseStatus(0, [], [])
        estado = dict(zip([str(x) for x in r[1]], [int(x) for x in r[2]]))
        sin_correr = [c for c in correr if estado.get(c) != CASO_TERMINADO]
        if sin_correr:
            raise RuntimeError(f"ETABS no terminó los casos {', '.join(sin_correr)} del modelo de los muros discretizados.")
        tiempos["analisis"] = round(time.perf_counter() - t0, 1)

        t0 = time.perf_counter()
        ext = ExtractorEtabsCompleto(sm, extraer_fuerzas=True, casos_columnas=casos_columnas or None,
                                     casos_asignados=casos_asignados or None, solo_base=True)
        modelo = ext.extraer()
        edificio = ConversorEdificio.convertir(modelo, reacciones_muros=True)
        for p in edificio.placas:          # cada placa con la etiqueta de su muro original
            p.label = div.etiquetas.get((p.nivel or "", p.label), p.label)
        tiempos["lectura"] = round(time.perf_counter() - t0, 1)
    finally:
        try:
            etabs.ApplicationExit(False)
        except Exception:
            pass
    if _sha256(ruta_base) != huella:                  # salvaguarda: el modelo original no se toca
        raise RuntimeError(f"El modelo original «{ruta_base}» cambió durante el proceso.")
    tiempos["total"] = round(time.perf_counter() - t_inicio, 1)
    resumen = {"ruta": copia, "tam": tam, "muros": div.muros, "panos": div.panos, "nudos_apoyados": div.nudos_apoyados,
               "casos": correr, "tiempos": tiempos, "avisos": div.avisos + [a for a in ext.advertencias if a not in div.avisos]}
    edificio.info = {**(edificio.info or {}), "muros_discretizados": {k: resumen[k] for k in ("ruta", "tam", "muros", "panos")}}
    return edificio, resumen
