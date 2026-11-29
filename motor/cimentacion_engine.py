# -*- coding: utf-8 -*-
"""Motor de cimentación: Proponer, Verificar y Optimizar (etapa 1).

Entrada: el edificio cargado (fuerzas por caso de columnas y placas en la base), el modelo dibujado en la app
(``ModeloCimentacionDTO``) y la ``ConfiguracionCimentacion``. Salida JSON para la planta de la base:
combinaciones, malla y campos por componente, resultado por zapata y por viga, avisos.
"""
from __future__ import annotations

import math
import re
import time
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

from .cimentacion.armado import TABLA_ACEROS, as_flexion, barras_viga, db_cm, ld_gancho
from .cimentacion.cargas import CargaElemento, cargas_base, combinar, placas_sin_fuerzas
from .cimentacion.combinaciones import Combo, combinaciones
from .cimentacion.fem import ErrorVolteo, ModeloFEM, analizar_componente
from .cimentacion.malla import ComponenteFEM, RegionFEM, VigaFEM, ZapataFEM, mallar
from .cimentacion.suelo import GAMMA_CONCRETO, ks_morrison, ks_tonf_m3, qadm_tonf_m2
from .cimentacion.verificacion import (FACTOR_SISMO_QADM, PHI_V, CortesFEM, ParamsDiseno, disenar_zapata,
                                       peralte_efectivo, resumen_zapata)
from .etabs.schemas import ConfiguracionCimentacion, EdificioDTO, ModeloCimentacionDTO, ZapataDTO

DISTORSION_LIMITE = 1 / 500        # E.050
DIST_VECINAS = 8.0                 # m


@dataclass
class Contexto:
    """Todo lo que el análisis necesita del edificio y de la configuración."""
    ed: EdificioDTO
    cfg: ConfiguracionCimentacion
    cargas: Dict[str, CargaElemento]
    combos: List[Combo]
    diam_llegada: Dict[str, str] = field(default_factory=dict)

    @property
    def E(self) -> float:
        return 15000 * math.sqrt(self.cfg.fc) * 10

    @property
    def params(self) -> ParamsDiseno:
        c = self.cfg
        return ParamsDiseno(c.fc, c.fy, c.recubrimiento / 100, tuple(c.diametros), c.paso_s, c.contacto_min_sismo)

    def qadm(self, z: Optional[ZapataDTO] = None) -> float:
        """kgf/cm²."""
        return (z.qadm if z and z.qadm else None) or self.cfg.qadm

    def ks(self, z: Optional[ZapataDTO] = None) -> float:
        """tonf/m³."""
        k = (z.ks if z and z.ks else None) or self.cfg.ks or ks_morrison(self.qadm(z))
        return ks_tonf_m3(k)

    def hr(self, z: Optional[ZapataDTO] = None) -> float:
        return z.hr if z and z.hr is not None else self.cfg.hr

    def h_minimo(self, ids: List[str]) -> float:
        """h ≥ h_min y ≥ ldg del mayor diámetro que llega + 0.10 m (E.060 12.5)."""
        ld = max((ld_gancho(self.diam_llegada.get(i, '3/4"'), self.cfg.fc, self.cfg.fy) for i in ids), default=0.0)
        return redondear(max(self.cfg.h_min, ld + 0.10), self.cfg.paso_dim)


def redondear(v: float, paso: float) -> float:
    return round(math.ceil(v / paso - 1e-6) * paso, 3)


def contexto(ed: EdificioDTO, cfg: ConfiguracionCimentacion, huellas: Optional[Dict[str, Any]] = None,
             diam_llegada: Optional[Dict[str, str]] = None) -> Contexto:
    cargas = cargas_base(ed, {k: [tuple(p) for p in v] for k, v in (huellas or {}).items()})
    casos = {k for c in cargas.values() for k in c.casos}
    return Contexto(ed, cfg, cargas, combinaciones(casos or {"CM", "CV"}), dict(diam_llegada or {}))


def region(c: CargaElemento) -> RegionFEM:
    return RegionFEM(c.id, c.tipo, [list(p) for p in c.piezas], c.cx, c.cy, c.casos)


def zapata_fem(ctx: Contexto, z: ZapataDTO, h: float) -> ZapataFEM:
    return ZapataFEM(z.id, (z.x0, z.y0, z.x1, z.y1), h, ctx.ks(z), ctx.E, q_cm=GAMMA_CONCRETO * h,
                     q_relleno=ctx.cfg.gamma_relleno * ctx.hr(z), q_cv=ctx.cfg.sc_piso, d=peralte_efectivo(h, ctx.params))


def _dentro(z: ZapataDTO, x: float, y: float) -> bool:
    return z.x0 - 1e-3 <= x <= z.x1 + 1e-3 and z.y0 - 1e-3 <= y <= z.y1 + 1e-3


# ---------------------------------------------------------------------------------------------------------------------
# Verificar

def verificar(ctx: Contexto, modelo: ModeloCimentacionDTO, campos: bool = True) -> Dict[str, Any]:
    """``campos``: malla y campos para dibujar (no hacen falta en las rondas del optimizador)."""
    t0 = time.perf_counter()
    zs = [zapata_fem(ctx, z, modelo.seccion_zapata(z.seccion).h) for z in modelo.zapatas]
    dto = {z.id: z for z in modelo.zapatas}
    vigas: List[VigaFEM] = []
    avisos: List[str] = []
    for v in modelo.vigas:
        a, b = ctx.cargas.get(v.colA), ctx.cargas.get(v.colB)
        if not a or not b:
            avisos.append(f"{v.id}: una de sus columnas no arranca en la base")
            continue
        s = modelo.seccion_viga(v.seccion)
        vigas.append(VigaFEM(v.id, (a.cx, a.cy), (b.cx, b.cy), s.b, s.h, ctx.ks(), ctx.E, v.resorte, GAMMA_CONCRETO * s.b * s.h))
    regiones = [region(c) for c in ctx.cargas.values()]
    comps, sueltas = mallar(zs, vigas, regiones, ctx.cfg.tam_malla)
    servicio = [c for c in ctx.combos if c.tipo == "servicio"]
    ultimas = [c for c in ctx.combos if c.tipo == "ultima"]
    p = ctx.params
    res_z: Dict[str, Any] = {}
    res_v: Dict[str, Any] = {}
    salida_comps: List[Dict[str, Any]] = []
    w_regiones: Dict[str, float] = {}
    for comp in comps:
        m = ModeloFEM(comp)
        cargas = {k: m.cargas_caso(k) for k in {k for c in ctx.combos for k in c.factores}}
        sols: Dict[str, Any] = {}
        volteo: Dict[str, str] = {}
        for c in ctx.combos:
            try:
                sols[c.nombre] = analizar_componente(comp, c.factores, m, cargas)
            except ErrorVolteo:
                volteo[c.nombre] = "volteo"
        reg_comp = {r.id: r for r in comp.regiones}
        for zi, z in enumerate(comp.zapatas):
            zd = dto[z.id]
            qadm = ctx.qadm(zd)
            sel = comp.zapata_nodo == zi
            serv = _servicio_zapata(z, zi, sel, servicio, sols, volteo, qadm, p.contacto_min_sismo)
            regs = [r for r in comp.regiones if z.caja[0] - 1e-3 <= r.cx <= z.caja[2] + 1e-3 and z.caja[1] - 1e-3 <= r.cy <= z.caja[3] + 1e-3]
            cortes = {c.nombre: CortesFEM(sols[c.nombre], zi, {r.id: combinar(r.casos, c.factores) for r in comp.regiones})
                      for c in ultimas if c.nombre in sols}
            dis = disenar_zapata(z, regs, cortes, comp.lineas_x, comp.lineas_y, p) if cortes else {}
            res_z[z.id] = resumen_zapata(z, zd.tipo, serv, dis, qadm, p)
            res_z[z.id]["elementos"] = [r.id for r in regs]
            res_z[z.id]["perfiles"] = _perfiles(comp, zi, z, regs, sols, res_z[z.id])
            res_z[z.id]["cargas"] = {"elementos": [r.id for r in regs], "combos": [
                {"nombre": c.nombre, "tipo": c.tipo, "valores": {r.id: _pmm(combinar(r.casos, c.factores)) for r in regs}}
                for c in ctx.combos]}
        cmcv = sols.get("CM + CV")
        if cmcv is not None:
            for rid, k in comp.maestro.items():
                w_regiones[rid] = float(cmcv.u[k, 0])
        for vi, v in enumerate(comp.vigas):
            res_v[v.id] = _resultado_viga(comp, vi, v, ultimas, servicio, sols, ctx)
        if campos:
            salida_comps.append(_campos(comp, sols, servicio, ultimas))
    _distorsion(ctx, res_z, w_regiones, modelo)
    for rid in sueltas:
        avisos.append(f"{ctx.cargas[rid].etiqueta or rid} sin zapata")
    if not (ctx.ed.info or {}).get("sismo_con_signo"):
        avisos.append("Sismo sin signo (espectral en valor absoluto): reimportar de ETABS para el signo del modo dominante")
    for et in placas_sin_fuerzas(ctx.ed):
        avisos.append(f"Placa {et} sin fuerzas por caso: reimportar de ETABS")
    return {"combinaciones": [c.to_dict() for c in ctx.combos], "componentes": salida_comps, "zapatas": res_z,
            "vigas": res_v, "avisos": avisos, "ks": ctx.ks() / 1000, "tiempo_s": round(time.perf_counter() - t0, 3)}


def _servicio_zapata(z: ZapataFEM, zi: int, sel: np.ndarray, servicio: List[Combo], sols: Dict[str, Any],
                     volteo: Dict[str, str], qadm: float, cmin_sismo: float) -> Dict[str, Any]:
    pr = {"max": 0.0, "combo": "", "admisible": qadm, "dc": 0.0}
    ct = {"min": 1.0, "combo": "", "requerido": 1.0, "dc": 0.0}
    asen = {"max": 0.0, "distorsion": 0.0, "dc": 0.0}
    for c in servicio:
        adm = qadm * (FACTOR_SISMO_QADM if c.sismica else 1.0)
        req = cmin_sismo if c.sismica else 1.0
        if c.nombre in volteo:
            pr.update(max=math.inf, combo=c.nombre, admisible=adm, dc=math.inf)
            ct.update(min=0.0, combo=c.nombre, requerido=req, dc=math.inf)
            continue
        s = sols[c.nombre]
        q = float(s.presion[sel].max()) / 10 if sel.any() else 0.0
        if q / adm > pr["dc"]:
            pr.update(max=q, combo=c.nombre, admisible=adm, dc=q / adm)
        k = s.contacto.get(z.id, 1.0)
        levanta = max(0.0, 1.0 - k) if k < 0.999 else 0.0
        dc = levanta / max(1.0 - req, 1e-3)        # fracción del levantamiento permitido que se usa
        if dc > ct["dc"] or (dc == ct["dc"] and k < ct["min"]):
            ct.update(min=k, combo=c.nombre, requerido=req, dc=dc)
        if c.nombre == "CM + CV":
            asen["max"] = float(-s.u[sel, 0].min()) * 100 if sel.any() else 0.0
    return {"presion": pr, "contacto": ct, "asentamiento": asen}


def _pmm(v: List[float]) -> List[float]:
    """[P, Mx, My] con P > 0 en compresión, como en las memorias."""
    return [round(-v[2], 3), round(v[3], 3), round(v[4], 3)]


def _perfiles(comp: ComponenteFEM, zi: int, z: ZapataFEM, regs: List[RegionFEM], sols: Dict[str, Any],
              r: Dict[str, Any]) -> Dict[str, Any]:
    """Presión de contacto por los ejes del elemento (líneas de malla por su centro): en la combinación de servicio que
    gobierna (kgf/cm²) y en la última que gobierna el punzonamiento o la flexión (tonf/m²)."""
    cx = regs[0].cx if regs else (z.caja[0] + z.caja[2]) / 2
    cy = regs[0].cy if regs else (z.caja[1] + z.caja[3]) / 2
    sel = (comp.zapata_nodo == zi) & (comp.area_nodo > 0)
    pz = r.get("punzonamiento") or {}
    ultima = next(iter(pz.values()))["combo"] if pz else (r.get("flexion") or {}).get("x", {}).get("combo_pos", "")
    out: Dict[str, Any] = {}
    for clave, combo, f in (("servicio", r["presion"]["combo"], 0.1), ("ultima", ultima, 1.0)):
        s = sols.get(combo)
        perfil: Dict[str, Any] = {"combo": combo}
        for eje, ax, v in (("x", 0, cy), ("y", 1, cx)):
            ot = 1 - ax
            linea = comp.nodos[:, ot]
            # la línea de malla más cercana al eje del elemento
            cand = np.where(sel)[0]
            if s is None or not len(cand):
                perfil[eje] = []
                continue
            v0 = linea[cand][np.argmin(np.abs(linea[cand] - v))]
            ks = cand[np.abs(linea[cand] - v0) < 1e-6]
            ks = ks[np.argsort(comp.nodos[ks, ax])]
            perfil[eje] = [[round(float(comp.nodos[k, ax] - z.caja[ax]), 4), round(float(s.presion[k]) * f, 4)] for k in ks]
        out[clave] = perfil
    return out


def _distorsion(ctx: Contexto, res_z: Dict[str, Any], w: Dict[str, float], modelo: ModeloCimentacionDTO) -> None:
    """Distorsión angular CM + CV entre columnas y placas vecinas (≤ 8 m) ≤ 1/500 (E.050)."""
    ids = list(w)
    zona = {}
    for zid, r in res_z.items():
        for e in r.get("elementos", []):
            zona[e] = zid
    for i, a in enumerate(ids):
        for b in ids[i + 1:]:
            ca, cb = ctx.cargas[a], ctx.cargas[b]
            L = math.hypot(ca.cx - cb.cx, ca.cy - cb.cy)
            if L < 1e-6 or L > DIST_VECINAS:
                continue
            dist = abs(w[a] - w[b]) / L
            for e in (a, b):
                zid = zona.get(e)
                if zid and dist > res_z[zid]["asentamiento"]["distorsion"]:
                    res_z[zid]["asentamiento"].update(distorsion=dist, dc=dist / DISTORSION_LIMITE,
                                                      con=ctx.cargas[b if e == a else a].etiqueta)
    for r in res_z.values():
        a = r["asentamiento"]
        if a["dc"] > 1 + 1e-6:
            r["fallas"].append(f"Distorsión angular 1/{1 / a['distorsion']:.0f} > 1/500 con {a.get('con', '')} (E.050)")
            r["estado"] = "falla"
        r["dc"] = max(r["dc"], a["dc"])


def armado_cara(est: List[float], M: List[float], b: float, d: float, h: float, fc: float, fy: float, as_min: float,
                diametros: List[str], L: float) -> Tuple[Optional[str], List[Dict[str, Any]]]:
    """Acero de una cara de la viga de cimentación: corrido y bastones (como en los planos de vigas).

    - Corrido: ≥ As mín y ≥ 1/3 del As máximo, en el menor acero colocado (barras_viga), en toda la viga.
    - Bastones, del mismo diámetro del corrido: donde el As requerido por la envolvente pasa al del corrido; cada zona se
      prolonga máx(d, 12·db) a cada lado (E.060 12.10.3), sin salir de la viga, y se redondea a 5 cm. Su cantidad es la
      que falta en la sección más exigida de la zona; si no caben junto al corrido van en una segunda capa (capa 2), y si
      tampoco caben allí el corrido crece hasta cubrir todo.
    Devuelve el texto del corrido («2Ø5/8"») y los bastones [{x0, x1, n, d, texto, capa}] (m, desde la columna A)."""
    req = [as_flexion(m, b, d, fc, fy) if abs(m) > 1e-9 else 0.0 for m in M]
    if any(r is None for r in req):
        return None, []
    a_max = max([0.0] + req)
    corr = barras_viga(max(as_min, a_max / 3.0), b, diametros)
    m = __import__("re").match(r"(\d+)Ø(.+)", corr)
    if not m:
        return corr, []
    n_c, dn = int(m.group(1)), m.group(2)
    ab = TABLA_ACEROS[dn]["area"]
    as_c = n_c * ab
    cabe = int((b * 100 - 2 * 6) // (db_cm(dn) + 2.5))           # barras que caben en una capa
    zonas: List[List[int]] = []
    for k, r in enumerate(req):
        if r > as_c + 1e-6:
            if zonas and zonas[-1][-1] == k - 1:
                zonas[-1].append(k)
            else:
                zonas.append([k])
    ext = max(d, 12 * db_cm(dn) / 100)
    out: List[Dict[str, Any]] = []
    for z in zonas:
        n_b = math.ceil((max(req[k] for k in z) - as_c) / ab - 1e-9)
        if n_b > cabe:                                           # ni en una segunda capa: el corrido cubre todo
            return barras_viga(max(as_min, a_max), b, diametros), []
        capa = 1 if n_c + n_b <= cabe else 2
        x0 = max(0.0, math.floor((est[z[0]] - ext) / 0.05) * 0.05)
        x1 = min(L, math.ceil((est[z[-1]] + ext) / 0.05) * 0.05)
        if out and x0 <= out[-1]["x1"] + 1e-6:                   # zonas que se tocan: un solo bastón
            out[-1]["x1"] = x1
            out[-1]["n"] = max(out[-1]["n"], n_b)
            out[-1]["texto"] = f'{out[-1]["n"]}Ø{dn}'
            out[-1]["capa"] = max(out[-1]["capa"], capa)
            continue
        out.append({"x0": round(x0, 3), "x1": round(x1, 3), "n": n_b, "d": dn, "texto": f"{n_b}Ø{dn}", "capa": capa})
    return corr, out


def _resultado_viga(comp: ComponenteFEM, vi: int, v: VigaFEM, ultimas: List[Combo], servicio: List[Combo],
                    sols: Dict[str, Any], ctx: Contexto) -> Dict[str, Any]:
    """Diagramas M y V (envolvente de últimas) a lo largo del eje, presión en servicio y armado."""
    barras = [(k, i, j) for k, (i, j, b) in enumerate(comp.barras) if b == vi]
    L = math.hypot(v.b[0] - v.a[0], v.b[1] - v.a[1])
    ux, uy = (v.b[0] - v.a[0]) / L, (v.b[1] - v.a[1]) / L
    s_of = lambda n: (comp.nodos[n, 0] - v.a[0]) * ux + (comp.nodos[n, 1] - v.a[1]) * uy  # noqa: E731
    est: List[float] = []
    Mmax: List[float] = []
    Mmin: List[float] = []
    Vab: List[float] = []
    q_serv: List[float] = []
    for k, i, j in barras:
        si, sj = s_of(i), s_of(j)
        mi = [math.inf, -math.inf]
        mj = [math.inf, -math.inf]
        vmax = 0.0
        for c in ultimas:
            s = sols.get(c.nombre)
            if s is None:
                continue
            m = s._modelo
            uf = s.u.ravel()
            F = m.ke_viga[k] @ uf[m.dofs_viga[k]]
            sgn = 1.0 if sj >= si else -1.0
            cx, cy = ux * sgn, uy * sgn
            m1, m2 = cx * F[1] + cy * F[2], cx * F[4] + cy * F[5]
            Mi, Mj = -m1, m2
            if sgn < 0:
                Mi, Mj = Mj, Mi
            mi = [min(mi[0], Mi), max(mi[1], Mi)]
            mj = [min(mj[0], Mj), max(mj[1], Mj)]
            vmax = max(vmax, abs(F[0]))
        if not math.isfinite(mi[0]):
            continue
        a, b = sorted((si, sj))
        est += [a, b]
        Mmin += [mi[0], mj[0]]
        Mmax += [mi[1], mj[1]]
        Vab += [vmax, vmax]
        sv = sols.get("CM + CV")
        q_serv += [float(sv.presion[i]) / 10 if sv else 0.0, float(sv.presion[j]) / 10 if sv else 0.0]
    orden = np.argsort(est, kind="stable")
    est = [round(est[k], 4) for k in orden]
    Mmax, Mmin, Vab, q_serv = ([lst[k] for k in orden] for lst in (Mmax, Mmin, Vab, q_serv))
    d = v.h - 0.075 - 0.0095 - 0.01
    fc, fy = ctx.cfg.fc, ctx.cfg.fy
    mpos, mneg = max([0.0] + Mmax), min([0.0] + Mmin)
    as_min = max(0.7 * math.sqrt(fc) / fy, 14 / fy) * v.ancho * d * 1e4
    a_inf, a_sup = as_flexion(mpos, v.ancho, d, fc, fy), as_flexion(mneg, v.ancho, d, fc, fy)
    vmax = max([0.0] + Vab)
    phi_vc = PHI_V * 0.53 * math.sqrt(fc) * 10 * v.ancho * d
    fallas = []
    if a_inf is None or a_sup is None:
        fallas.append(f"Flexión: la sección {v.ancho * 100:.0f}×{v.h * 100:.0f} no alcanza (E.060 10.2)")
    if vmax > 2.6 * math.sqrt(fc) * 10 * v.ancho * d * PHI_V + phi_vc:
        fallas.append(f"Corte: Vu {vmax:.1f} t excede φVn máx (E.060 11.5.7.9)")
    av_s = max(0.0, (vmax / PHI_V - 0.53 * math.sqrt(fc) * 10 * v.ancho * d)) / (fy * 10 * d) * 1e4   # cm²/m
    # Corrido y bastones de cada cara: inferior con la envolvente positiva, superior con la negativa
    diam = list(ctx.cfg.diametros)
    inf, b_inf = armado_cara(est, [max(0.0, q) for q in Mmax], v.ancho, d, v.h, fc, fy, as_min, diam, L) if a_inf is not None else (None, [])
    sup, b_sup = armado_cara(est, [min(0.0, q) for q in Mmin], v.ancho, d, v.h, fc, fy, as_min, diam, L) if a_sup is not None else (None, [])
    return {"id": v.id, "estaciones": est, "M_max": Mmax, "M_min": Mmin, "V": Vab, "q_servicio": q_serv,
            "mu_pos": mpos, "mu_neg": mneg, "vu": vmax, "phi_vc": phi_vc,
            "armado_inf": inf, "armado_sup": sup, "bastones_inf": b_inf, "bastones_sup": b_sup,
            "av_s": av_s, "estado": "falla" if fallas else "ok", "fallas": fallas,
            "dc": max(vmax / phi_vc if phi_vc else 0, 0.0) if not fallas else math.inf}


def _campos(comp: ComponenteFEM, sols: Dict[str, Any], servicio: List[Combo], ultimas: List[Combo]) -> Dict[str, Any]:
    """Malla y campos para dibujar: presión por combinación de servicio, asentamiento CM + CV y envolvente M."""
    n = len(comp.nodos) - len(comp.maestro)
    placa = comp.area_nodo[:n] > 0
    pres: Dict[str, List[float]] = {}
    for c in servicio:
        s = sols.get(c.nombre)
        if s is not None:
            pres[c.nombre] = [round(float(x) / 10, 4) for x in s.presion[:n]]
    s = sols.get("CM + CV")
    w = [round(-float(x) * 100, 4) for x in s.u[:n, 0]] if s is not None else []
    mx_max = np.full(len(comp.elems), -np.inf)
    mx_min = np.full(len(comp.elems), np.inf)
    my_max, my_min = mx_max.copy(), mx_min.copy()
    for c in ultimas:
        s = sols.get(c.nombre)
        if s is None or not len(comp.elems):
            continue
        me = s.momentos_elementos()
        mx_max, mx_min = np.maximum(mx_max, me[:, 0]), np.minimum(mx_min, me[:, 0])
        my_max, my_min = np.maximum(my_max, me[:, 1]), np.minimum(my_min, me[:, 1])
    lim = lambda a: [round(float(x), 3) if math.isfinite(x) else 0.0 for x in a]  # noqa: E731
    return {"zapatas": [z.id for z in comp.zapatas], "nodos": [[round(float(x), 4), round(float(y), 4)] for x, y in comp.nodos[:n]],
            "placa": placa.tolist(), "elems": comp.elems.tolist(), "zapata_elem": [comp.zapatas[i].id for i in comp.zapata_elem],
            "presion": pres, "asentamiento": w, "m11_max": lim(mx_max), "m11_min": lim(mx_min),
            "m22_max": lim(my_max), "m22_min": lim(my_min)}


# ---------------------------------------------------------------------------------------------------------------------
# Entradas del servidor IPC

def limpiar(x: Any) -> Any:
    """JSON válido para el navegador: D/C infinito (volteo, sección insuficiente) → 99; NaN → None."""
    if isinstance(x, float):
        return x if math.isfinite(x) else (None if math.isnan(x) else math.copysign(99.0, x))
    if isinstance(x, dict):
        return {k: limpiar(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [limpiar(v) for v in x]
    if isinstance(x, (np.floating, np.integer)):
        return limpiar(float(x))
    return x


def entrada(ed: EdificioDTO, p: Dict[str, Any]) -> Tuple[Contexto, ModeloCimentacionDTO]:
    cfg = ConfiguracionCimentacion.from_dict(p.get("config"))
    return contexto(ed, cfg, p.get("huellas"), p.get("diametros_llegada")), ModeloCimentacionDTO.from_dict(p.get("modelo"))


def cimentacion_verificar(ed: EdificioDTO, p: Dict[str, Any]) -> Dict[str, Any]:
    ctx, modelo = entrada(ed, p)
    return limpiar(verificar(ctx, modelo))


def cimentacion_proponer(ed: EdificioDTO, p: Dict[str, Any]) -> Dict[str, Any]:
    from .cimentacion.optimizacion import proponer
    ctx, modelo = entrada(ed, p)
    nuevo = proponer(ctx, modelo)
    return limpiar({"modelo": nuevo.to_dict(), "resultado": verificar(ctx, nuevo)})


def cimentacion_optimizar(ed: EdificioDTO, p: Dict[str, Any]) -> Dict[str, Any]:
    from .cimentacion.optimizacion import optimizar
    ctx, modelo = entrada(ed, p)
    nuevo = optimizar(ctx, modelo)
    return limpiar({"modelo": nuevo.to_dict(), "resultado": verificar(ctx, nuevo)})


def cimentacion_exportar_safe(ed: EdificioDTO, p: Dict[str, Any], sm: Any = None) -> Dict[str, Any]:
    """Cimentación al SAFE abierto: ``modo`` «completo» (modelo nuevo) o «cargas» (solo patrones, cargas y combinaciones)."""
    from .cimentacion.safe import ErrorSafe, conectar_safe, exportar
    ctx, modelo = entrada(ed, p)
    try:
        return limpiar(exportar(ctx, modelo, sm or conectar_safe(), str(p.get("modo") or "completo")))
    except ErrorSafe as e:
        return {"exportado": False, "mensaje": str(e)}
