# -*- coding: utf-8 -*-
"""Exportar la cimentación al SAFE abierto (API CSI, la misma estructura que ETABS), para obtener lo mismo que la app.

Modo «completo» (en un modelo nuevo de SAFE): el mismo modelo que analiza el motor.
- Zapatas: losas tipo Footing (cáscara gruesa) con su espesor y un resorte de área ks que solo trabaja a compresión.
- Columnas y placas: su huella como Drop muy rígido y sin peso (la región rígida del motor); su carga en el centroide.
- Vigas de cimentación: barras con su sección y un resorte lineal ks·b (y ks·b³/12 al giro) solo a compresión.
- Peso propio en CM (SAFE lo metra con γc = 2.4); relleno (γr·hr) en CM y s/c del piso en CV como carga de área,
  descontadas bajo las huellas, igual que en el motor.
Modo «cargas»: solo los patrones y las cargas de cada columna y placa en su centroide, para un modelo armado por el
usuario.

Cargas: CM, CV, SX, SY (y SZ) con P, Mx y My de cada elemento en globales y con el signo del modo dominante (el sismo
espectral sin signo pierde el par de volteo). Las fuerzas horizontales no se exportan (el modelo de placa no las toma).
Combinaciones: las 14 del motor (servicio y últimas, E.060 9.2 y 15.2.5); como los resortes solo trabajan a
compresión, cada una es un caso estático no lineal (CSI: el levantamiento no admite combinaciones espectrales) y una
combinación de diseño con ese caso.
Unidades: tonf, m (eUnits Ton_m_C = 12).
"""
from __future__ import annotations

import math
from typing import Any, Dict, List, Sequence, Tuple

from .combinaciones import Combo
from .suelo import GAMMA_CONCRETO

UNIDADES_TON_M = 12
MAT_CONCRETO, LOSA_FOOTING, LOSA_DROP, CASCARA_GRUESA = 2, 6, 1, 2
PATRON_TIPO = {"CM": 1, "CV": 3, "SX": 5, "SY": 5, "SZ": 5}
COMPRESION = 1                                  # NonlinearOption: solo compresión
FACTOR_RIGIDO = 100.0                           # E de la huella rígida respecto del concreto
ESPESOR_RIGIDO = 1.0                            # m

P2 = Tuple[float, float]


class ErrorSafe(RuntimeError):
    pass


def conectar_safe() -> Any:
    """SapModel del SAFE abierto (ROT); error claro si no hay ninguno."""
    import comtypes.client
    helper = comtypes.client.CreateObject("SAFEv1.Helper")
    try:
        import comtypes.gen.SAFEv1 as S
        helper = helper.QueryInterface(S.cHelper)
    except Exception:
        pass
    try:
        obj = helper.GetObject("CSI.SAFE.API.ETABSObject")
    except Exception as e:
        raise ErrorSafe("No hay un SAFE abierto: abra SAFE (un modelo nuevo para el modelo completo) y vuelva a exportar.") from e
    if obj is None or getattr(obj, "SapModel", None) is None:
        raise ErrorSafe("No hay un SAFE abierto: abra SAFE y vuelva a exportar.")
    return obj.SapModel


def _nombre(res: Any) -> str:
    """Nombre asignado que devuelve una llamada con Name de entrada/salida (comtypes devuelve una tupla)."""
    if isinstance(res, (list, tuple)):
        for v in res:
            if isinstance(v, str):
                return v
    return str(res)


class ExportadorSafe:
    def __init__(self, sm: Any) -> None:
        self.sm = sm
        self.avisos: List[str] = []
        self.n = {"zapatas": 0, "vigas": 0, "cargas": 0, "casos": 0}

    def _llamar(self, desc: str, fn: Any, *args: Any) -> Any:
        try:
            return fn(*args)
        except Exception as e:                          # se sigue con lo demás y se informa
            self.avisos.append(f"{desc}: {e}")
            return None

    # Definiciones ---------------------------------------------------------------------------------------------------
    def patrones(self, casos: Sequence[str], peso_propio: bool) -> None:
        for c in casos:
            self._llamar(f"Patrón {c}", self.sm.LoadPatterns.Add, c, PATRON_TIPO.get(c, 8), 1.0 if (c == "CM" and peso_propio) else 0.0, True)

    def materiales(self, E: float) -> None:
        pm = self.sm.PropMaterial
        for nom, e, peso in (("CONCRETO_CIM", E, GAMMA_CONCRETO), ("RIGIDO_CIM", E * FACTOR_RIGIDO, 0.0)):
            self._llamar(f"Material {nom}", pm.SetMaterial, nom, MAT_CONCRETO)
            self._llamar(f"Material {nom}", pm.SetMPIsotropic, nom, e, 0.2, 9.9e-6)
            self._llamar(f"Material {nom}", pm.SetWeightAndMass, nom, 1, peso)
        self._llamar("Losa rígida", self.sm.PropArea.SetSlab, "RIGIDO_CIM", LOSA_DROP, CASCARA_GRUESA, "RIGIDO_CIM", ESPESOR_RIGIDO)

    def resorte_area(self, ks: float) -> str:
        nom = f"SUELO_{ks / 1000:.2f}"                   # ks en kgf/cm³ en el nombre
        self._llamar(f"Resorte {nom}", self.sm.PropAreaSpring.SetAreaSpringProp, nom, 0.0, 0.0, ks, COMPRESION)
        return nom

    # Objetos --------------------------------------------------------------------------------------------------------
    def area(self, pol: Sequence[P2], prop: str) -> str:
        xs, ys = [float(p[0]) for p in pol], [float(p[1]) for p in pol]
        r = self._llamar(f"Área {prop}", self.sm.AreaObj.AddByCoord, len(pol), xs, ys, [0.0] * len(pol), "", prop)
        return _nombre(r) if r is not None else ""

    def carga_area(self, nom: str, caso: str, q: float) -> None:
        if nom and abs(q) > 1e-9:
            self._llamar(f"Carga de área {nom}", self.sm.AreaObj.SetLoadUniform, nom, caso, q, 6, False)   # 6: gravedad

    def carga_puntual(self, x: float, y: float, casos: Dict[str, List[float]]) -> None:
        r = self._llamar("Punto de carga", self.sm.PointObj.AddCartesian, x, y, 0.0, "")
        nom = _nombre(r) if r is not None else ""
        if not nom:
            return
        for caso, v in casos.items():
            valor = [0.0, 0.0, float(v[2]), float(v[3]), float(v[4]), 0.0]        # Fz, Mx, My (z arriba)
            self._llamar(f"Carga en {nom} ({caso})", self.sm.PointObj.SetLoadForce, nom, caso, valor, False)
        self.n["cargas"] += 1

    def viga(self, a: P2, b: P2, seccion: str, ancho: float, alto: float, ks: float, resorte: bool) -> None:
        self._llamar(f"Sección {seccion}", self.sm.PropFrame.SetRectangle, seccion, "CONCRETO_CIM", alto, ancho)
        r = self._llamar(f"Viga {seccion}", self.sm.FrameObj.AddByCoord, a[0], a[1], 0.0, b[0], b[1], 0.0, "", seccion)
        nom = _nombre(r) if r is not None else ""
        if nom and resorte:
            pr = f"VIGA_{seccion}_{ks / 1000:.2f}"
            self._llamar(f"Resorte {pr}", self.sm.PropLineSpring.SetLineSpringProp, pr, 0.0, 0.0, ks * ancho, ks * ancho ** 3 / 12, 0, COMPRESION)
            self._llamar(f"Resorte en {nom}", self.sm.FrameObj.SetSpringAssignment, nom, pr)
        self.n["vigas"] += 1

    # Casos y combinaciones ------------------------------------------------------------------------------------------
    def combinaciones(self, combos: Sequence[Combo], no_lineal: bool) -> None:
        for c in combos:
            casos = list(c.factores)
            if no_lineal:
                caso = f"NL {c.nombre}"
                snl = self.sm.LoadCases.StaticNonlinear
                self._llamar(f"Caso {caso}", snl.SetCase, caso)
                self._llamar(f"Cargas de {caso}", snl.SetLoads, caso, len(casos), ["Load"] * len(casos), casos, [float(c.factores[k]) for k in casos])
                self._llamar(f"Combinación {c.nombre}", self.sm.RespCombo.Add, c.nombre, 0)
                self._llamar(f"Combinación {c.nombre}", self.sm.RespCombo.SetCaseList, c.nombre, 0, caso, 1.0)
            else:
                self._llamar(f"Combinación {c.nombre}", self.sm.RespCombo.Add, c.nombre, 0)
                for k in casos:
                    self._llamar(f"Combinación {c.nombre}", self.sm.RespCombo.SetCaseList, c.nombre, 0, k, float(c.factores[k]))
            self.n["casos"] += 1


def exportar(ctx: Any, modelo: Any, sm: Any, modo: str = "completo") -> Dict[str, Any]:
    """Exporta al SapModel de SAFE. ``ctx``: Contexto del motor (cargas, combinaciones, configuración)."""
    ex = ExportadorSafe(sm)
    ex._llamar("Unidades", sm.SetPresentUnits, UNIDADES_TON_M)
    casos = sorted({k for c in ctx.cargas.values() for k in c.casos} | {"CM", "CV"}, key=lambda k: ["CM", "CV", "SX", "SY", "SZ"].index(k) if k in ("CM", "CV", "SX", "SY", "SZ") else 9)
    completo = modo == "completo"
    ex.patrones(casos, peso_propio=completo)
    if completo:
        ex.materiales(ctx.E)
        secciones = {s.nombre: s.h for s in modelo.secciones_zapata}
        for s, h in secciones.items():
            ex._llamar(f"Sección {s}", sm.PropArea.SetSlab, s, LOSA_FOOTING, CASCARA_GRUESA, "CONCRETO_CIM", h)
        dentro = lambda z, c: z.x0 - 1e-3 <= c.cx <= z.x1 + 1e-3 and z.y0 - 1e-3 <= c.cy <= z.y1 + 1e-3  # noqa: E731
        for z in modelo.zapatas:
            nom = ex.area([(z.x0, z.y0), (z.x1, z.y0), (z.x1, z.y1), (z.x0, z.y1)], z.seccion)
            if not nom:
                continue
            ex._llamar(f"Resorte en {nom}", sm.AreaObj.SetSpringAssignment, nom, ex.resorte_area(ctx.ks(z)))
            ex.carga_area(nom, "CM", ctx.cfg.gamma_relleno * ctx.hr(z))
            ex.carga_area(nom, "CV", ctx.cfg.sc_piso)
            ex.n["zapatas"] += 1
            h = secciones.get(z.seccion, modelo.seccion_zapata(z.seccion).h)
            for c in (c for c in ctx.cargas.values() if dentro(z, c)):
                for pz in c.piezas:
                    hn = ex.area(pz, "RIGIDO_CIM")
                    # bajo la huella: el peso de la zapata (la huella rígida no pesa) sin relleno ni s/c
                    ex.carga_area(hn, "CM", GAMMA_CONCRETO * h - ctx.cfg.gamma_relleno * ctx.hr(z))
                    ex.carga_area(hn, "CV", -ctx.cfg.sc_piso)
        for v in modelo.vigas:
            a, b = ctx.cargas.get(v.colA), ctx.cargas.get(v.colB)
            if a and b:
                s = modelo.seccion_viga(v.seccion)
                ex.viga((a.cx, a.cy), (b.cx, b.cy), s.nombre, s.b, s.h, ctx.ks(), v.resorte)
    for c in ctx.cargas.values():
        if c.casos:
            ex.carga_puntual(c.cx, c.cy, c.casos)
    ex.combinaciones(ctx.combos, no_lineal=completo)
    ex._llamar("Vista", sm.View.RefreshView, 0, False)
    n = ex.n
    msg = (f"SAFE: {n['zapatas']} zapatas, {n['vigas']} vigas, " if completo else "SAFE: ") + \
          f"cargas de {n['cargas']} columnas y placas y {n['casos']} combinaciones" + \
          (" (casos no lineales: resortes solo a compresión)." if completo else ".")
    return {"exportado": True, "mensaje": msg + (f" {len(ex.avisos)} aviso(s)." if ex.avisos else ""), "avisos": ex.avisos[:20], **n}
