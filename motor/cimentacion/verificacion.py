# -*- coding: utf-8 -*-
"""Verificaciones de zapatas (E.060) a partir de las fuerzas de sección del FEM o del modelo rígido.

Servicio (por combinación):
- Presión de contacto ≤ qadm (CM + CV) o ≤ 1.3·qadm con sismo (E.060 15.2.4); sismo de servicio 0.8·S (15.2.5).
- Área en contacto: 100 % en CM + CV; ≥ 80 % con sismo (NCh433 Of.96 Mod.2009, 7.2.1).
- Asentamiento elástico (Winkler) en CM + CV.
Últimas (E.060 9.2), φ de 9.3.2:
- Punzonamiento a d/2 de la cara (11.12.1.2): vc = mín{0.53(1 + 2/β), 0.27(αs·d/bo + 2), 1.06}·√f'c (11.12.2.1),
  αs = 40/30/20 según los lados de la sección crítica dentro de la zapata; con transferencia de momento
  vu = Vu/(bo·d) + γv·Mu·c/J, γv = 1 − 1/(1 + 2/3·√(b1/b2)) (11.12.6). En placas el término β lleva vc al valor de
  una dirección (FAQ del ACI: aplicable pero rara vez gobierna); en placas en L o T solo se verifica el corte.
- Corte en una dirección a d de la cara (11.1.3.1, 15.5): φVc = 0.85·0.53·√f'c·b·d.
- Flexión en las caras (15.4.2) y en todo el ancho entre columnas; As mín 0.0018·b·h; en zapatas rectangulares de
  una columna, la dirección corta lleva 2β/(β+1)·As para cumplir la franja central (15.4.4) con un solo espaciamiento.
  Malla superior solo cuando el momento negativo supera φMn del concreto simple, 0.65·1.33·√f'c·S (22.5.1).
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Protocol, Sequence, Tuple

import numpy as np

from .armado import as_flexion, as_minimo, ld_recto, parrilla
from .malla import RegionFEM, ZapataFEM

PHI_V = 0.85
FACTOR_SISMO_QADM = 1.3
Caja = Tuple[float, float, float, float]


@dataclass
class ParamsDiseno:
    fc: float = 210.0
    fy: float = 4200.0
    rec: float = 0.075
    diametros: Sequence[str] = ('5/8"', '3/4"', '1"')
    paso_s: float = 0.025
    contacto_min_sismo: float = 0.80


def peralte_efectivo(h: float, p: ParamsDiseno) -> float:
    """d al centro de las dos capas de la parrilla (Ø3/4" de referencia)."""
    return h - p.rec - 0.019


class Cortes(Protocol):
    def corte(self, eje: str, valor: float, rango: Tuple[float, float], lado: int) -> Tuple[float, float]: ...
    def neto_en(self, caja: Caja) -> float: ...
    def fuerza_region(self, rid: str) -> List[float]: ...


# ---------------------------------------------------------------------------------------------------------------------
# Proveedores de fuerzas de sección

class CortesFEM:
    """Cortes de una zapata en una combinación resuelta por el FEM."""

    def __init__(self, sol, zi: int, fuerzas_region: Dict[str, List[float]]) -> None:  # type: ignore[no-untyped-def]
        self.s, self.zi, self.fr = sol, zi, fuerzas_region
        c = sol.comp
        self.sel = np.where(c.zapata_nodo == zi)[0]
        self.neta = (sol.reacciones + sol.f[0::3])[self.sel]
        self.xy = c.nodos[self.sel]

    def corte(self, eje: str, valor: float, rango: Tuple[float, float], lado: int) -> Tuple[float, float]:
        return self.s.corte(eje, valor, rango, lado, self.zi)

    def neto_en(self, caja: Caja) -> float:
        return float((_peso_borde(self.xy, caja) * self.neta).sum())

    def fuerza_region(self, rid: str) -> List[float]:
        return self.fr.get(rid, [0.0] * 6)


class CortesRigido:
    """Cuerpo libre con las presiones de la zapata rígida (celdas) y las cargas de columnas y placas."""

    def __init__(self, puntos: Sequence[Tuple[float, float]], q: Sequence[float], area_celda: float, q_abajo: float,
                 regiones: Sequence[RegionFEM], fuerzas_region: Dict[str, List[float]]) -> None:
        self.xy = np.array(puntos, dtype=float)
        self.F = (np.array(q, dtype=float) - q_abajo) * area_celda
        self.reg = [(r.cx, r.cy, fuerzas_region.get(r.id, [0.0] * 6)) for r in regiones]
        self.fr = fuerzas_region

    def corte(self, eje: str, valor: float, rango: Tuple[float, float], lado: int) -> Tuple[float, float]:
        ax = 0 if eje == "x" else 1
        lado_a = (self.xy[:, ax] - valor) * lado > 0
        brazo = self.xy[lado_a, ax] - valor
        Fz = self.F[lado_a]
        reg = [(c, v) for c in self.reg for v in [c[2]] if ((c[0] if ax == 0 else c[1]) - valor) * lado > 0]
        Fz_r = sum(v[2] for _, v in reg)
        if eje == "x":
            ext = float((-brazo * Fz).sum()) + sum(-(c[0] - valor) * v[2] + v[4] for c, v in reg)
            M = lado * (-ext)
        else:
            ext = float((brazo * Fz).sum()) + sum((c[1] - valor) * v[2] + v[3] for c, v in reg)
            M = -lado * (-ext)
        return M, -(float(Fz.sum()) + Fz_r)

    def neto_en(self, caja: Caja) -> float:
        x, y = self.xy[:, 0], self.xy[:, 1]
        m = (x > caja[0]) & (x < caja[2]) & (y > caja[1]) & (y < caja[3])
        return float(self.F[m].sum())

    def fuerza_region(self, rid: str) -> List[float]:
        return self.fr.get(rid, [0.0] * 6)


def _peso_borde(xy: np.ndarray, caja: Caja, tol: float = 1e-6) -> np.ndarray:
    """Fracción del área tributaria de cada nodo dentro de la caja (½ en un borde, ¼ en una esquina)."""
    def f(v: np.ndarray, a: float, b: float) -> np.ndarray:
        dentro = (v > a + tol) & (v < b - tol)
        borde = (np.abs(v - a) <= tol) | (np.abs(v - b) <= tol)
        return np.where(dentro, 1.0, np.where(borde, 0.5, 0.0))
    return f(xy[:, 0], caja[0], caja[2]) * f(xy[:, 1], caja[1], caja[3])


# ---------------------------------------------------------------------------------------------------------------------
# Punzonamiento

@dataclass
class Perimetro:
    caja: Caja            # rectángulo crítico recortado a la zapata
    lados: Dict[str, bool]  # x0, x1, y0, y1 → el lado existe (queda dentro de la zapata)
    bo: float
    alfa_s: int


def perimetro_critico(reg: Caja, zap: Caja, d: float) -> Perimetro:
    c = (reg[0] - d / 2, reg[1] - d / 2, reg[2] + d / 2, reg[3] + d / 2)
    t = 1e-6
    lados = {"x0": c[0] > zap[0] + t, "x1": c[2] < zap[2] - t, "y0": c[1] > zap[1] + t, "y1": c[3] < zap[3] - t}
    k = (max(c[0], zap[0]), max(c[1], zap[1]), min(c[2], zap[2]), min(c[3], zap[3]))
    bo = (lados["x0"] + lados["x1"]) * (k[3] - k[1]) + (lados["y0"] + lados["y1"]) * (k[2] - k[0])
    n = sum(lados.values())
    return Perimetro(k, lados, bo, 40 if n == 4 else 30 if n == 3 else 20)


def _j_perimetro(p: Perimetro, d: float, eje: str) -> Tuple[float, float, float, float]:
    """(J, c, b1, b2) para el momento cuya variación de esfuerzo es a lo largo de ``eje`` (x: My; y: Mx)."""
    k = p.caja
    if eje == "x":
        a0, a1, b0, b1_ = k[0], k[2], k[1], k[3]
        par = [("y0", k[1]), ("y1", k[3])]      # lados paralelos a x (a lo largo de la dirección del momento)
        perp = [("x0", k[0]), ("x1", k[2])]
    else:
        a0, a1, b0, b1_ = k[1], k[3], k[0], k[2]
        par = [("x0", k[0]), ("x1", k[2])]
        perp = [("y0", k[1]), ("y1", k[3])]
    L_par, L_perp = a1 - a0, b1_ - b0
    segs: List[Tuple[str, float, float]] = []   # (tipo, posición o centro, largo)
    for nom, _ in par:
        if p.lados[nom]:
            segs.append(("par", (a0 + a1) / 2, L_par))
    for nom, pos in perp:
        if p.lados[nom]:
            segs.append(("perp", pos, L_perp))
    A = sum(L for _, _, L in segs) * d
    if A <= 0:
        return 0.0, 0.0, L_par, L_perp
    xc = sum(cen * L for _, cen, L in segs) * d / A
    J = 0.0
    for tipo, cen, L in segs:
        if tipo == "par":
            J += d * L ** 3 / 12 + L * d ** 3 / 12 + d * L * (cen - xc) ** 2
        else:
            J += d * L * (cen - xc) ** 2
    c = max(abs(a0 - xc), abs(a1 - xc))
    return J, c, L_par, L_perp


def punzonamiento(reg: RegionFEM, zap: Caja, d: float, cortes: Cortes, fc: float) -> Optional[Dict[str, float]]:
    """D/C de punzonamiento de una columna o placa recta; None en placas en L o T."""
    if reg.tipo == "placa" and len(reg.piezas) > 1:
        return None
    rc = reg.caja()
    p = perimetro_critico(rc, zap, d)
    if p.bo <= 0:
        return None
    v = cortes.fuerza_region(reg.id)
    Vu = -v[2] - cortes.neto_en(p.caja)
    a, b = rc[2] - rc[0], rc[3] - rc[1]
    beta = max(a, b) / max(1e-6, min(a, b))
    raiz = math.sqrt(fc)
    vc = min(0.53 * (1 + 2 / beta), 0.27 * (p.alfa_s * d / p.bo + 2), 1.06) * raiz * 10   # tonf/m²
    vu = max(Vu, 0.0) / (p.bo * d)
    for eje, M in (("x", v[4]), ("y", v[3])):
        J, c, b1, b2 = _j_perimetro(p, d, eje)
        if J > 0 and b1 > 0 and b2 > 0:
            gv = 1 - 1 / (1 + 2 / 3 * math.sqrt(b1 / b2))
            vu += gv * abs(M) * c / J
    return {"vu": vu / 10, "phi_vc": PHI_V * vc / 10, "dc": vu / (PHI_V * vc), "Vu": Vu, "bo": p.bo, "alfa_s": p.alfa_s,
            "caja": list(p.caja)}


# ---------------------------------------------------------------------------------------------------------------------
# Diseño de una zapata (últimas)

@dataclass
class Gobierna:
    valor: float = 0.0
    dc: float = 0.0
    combo: str = ""
    extra: Dict[str, float] = field(default_factory=dict)


def _lineas_flexion(lineas: Sequence[float], lo: float, hi: float, regiones: Sequence[Caja], ax: int,
                    caja_z: Caja) -> List[float]:
    """Líneas de la zapata fuera del interior de las huellas (las caras se incluyen)."""
    ot = 1 - ax
    out = []
    for v in lineas:
        if not (lo + 1e-6 < v < hi - 1e-6):
            continue
        dentro = any(r[ax] + 1e-6 < v < r[ax + 2] - 1e-6 and r[ot] < caja_z[ot + 2] and r[ot + 2] > caja_z[ot] for r in regiones)
        if not dentro:
            out.append(v)
    return out


def disenar_zapata(z: ZapataFEM, regiones: Sequence[RegionFEM], cortes_ultimas: Dict[str, Cortes],
                   lineas_x: Sequence[float], lineas_y: Sequence[float], p: ParamsDiseno) -> Dict[str, object]:
    """Punzonamiento, corte y flexión de una zapata con las combinaciones últimas."""
    cz = z.caja
    d = peralte_efectivo(z.h, p)
    cajas = [r.caja() for r in regiones]
    raiz = math.sqrt(p.fc)
    out: Dict[str, object] = {"d": d}
    # Punzonamiento por elemento
    punz: Dict[str, Dict[str, float]] = {}
    for r in regiones:
        mejor: Optional[Dict[str, float]] = None
        for nom, ct in cortes_ultimas.items():
            res = punzonamiento(r, cz, d, ct, p.fc)
            if res and (mejor is None or res["dc"] > mejor["dc"]):
                mejor = {**res, "combo": nom}  # type: ignore[dict-item]
        if mejor:
            punz[r.id] = mejor
    out["punzonamiento"] = punz
    # Corte en una dirección a d de las caras
    corte: Dict[str, Dict[str, object]] = {}
    for eje, ax in (("x", 0), ("y", 1)):
        ot = 1 - ax
        ancho = cz[ot + 2] - cz[ot]
        phi_vc = PHI_V * 0.53 * raiz * 10 * ancho * d
        g = Gobierna()
        for rc in cajas:
            for v, lado in ((rc[ax] - d, -1), (rc[ax + 2] + d, +1)):
                if not (cz[ax] + 1e-6 < v < cz[ax + 2] - 1e-6):
                    continue
                for nom, ct in cortes_ultimas.items():
                    _, V = ct.corte(eje, v, (cz[ot], cz[ot + 2]), lado)
                    if abs(V) / phi_vc > g.dc:
                        g = Gobierna(abs(V), abs(V) / phi_vc, nom, {"x": v})
        corte[eje] = {"vu": g.valor, "phi_vn": phi_vc, "dc": g.dc, "combo": g.combo, "seccion": g.extra.get("x")}
    out["corte"] = corte
    # Flexión: barrido de secciones
    flex: Dict[str, Dict[str, object]] = {}
    una_columna = len(regiones) == 1
    lx, ly = cz[2] - cz[0], cz[3] - cz[1]
    for eje, ax, lineas in (("x", 0, lineas_x), ("y", 1, lineas_y)):
        ot = 1 - ax
        ancho = cz[ot + 2] - cz[ot]
        pos, neg = Gobierna(), Gobierna(valor=0.0)
        diag: List[Tuple[float, float, float]] = []      # (posición, M+ máx, M− mín) por línea
        for v in _lineas_flexion(lineas, cz[ax], cz[ax + 2], cajas, ax, cz):
            mmax, mmin = -math.inf, math.inf
            for nom, ct in cortes_ultimas.items():
                M, _ = ct.corte(eje, v, (cz[ot], cz[ot + 2]), +1)
                if M > pos.valor:
                    pos = Gobierna(M, 0, nom, {"x": v})
                if M < neg.valor:
                    neg = Gobierna(M, 0, nom, {"x": v})
                mmax, mmin = max(mmax, M), min(mmin, M)
            diag.append((v, mmax, mmin))
        as_min = as_minimo(ancho, z.h)
        as_inf = as_flexion(pos.valor, ancho, d, p.fc, p.fy)
        factor = 1.0
        corto = (eje == "x" and lx < ly) or (eje == "y" and ly < lx)
        if una_columna and corto:
            beta = max(lx, ly) / min(lx, ly)
            factor = 2 * beta / (beta + 1)
        res: Dict[str, object] = {"mu_pos": pos.valor, "combo_pos": pos.combo, "seccion_pos": pos.extra.get("x"),
                                  "mu_neg": neg.valor, "combo_neg": neg.combo, "seccion_neg": neg.extra.get("x"),
                                  "as_min": as_min, "ancho": ancho, "diagrama": diag, "franja": factor}
        if as_inf is None:
            res.update({"as_inf": None, "armado_inf": None, "dc": math.inf})
        else:
            req = max(as_inf * factor, as_min)
            arm = parrilla(req, ancho, z.h, p.diametros, p.paso_s)
            res.update({"as_inf": as_inf, "as_req_inf": req, "armado_inf": arm.texto if arm else None,
                        "as_col_inf": arm.as_colocado if arm else None,
                        "dc": (as_inf * factor) / arm.as_colocado if arm else math.inf,
                        "diametro_inf": arm.diametro if arm else None, "s_inf": arm.s if arm else None})
        # Malla superior solo si el concreto simple no resiste el momento negativo (E.060 22.5.1: φ = 0.65)
        phi_mn_simple = 0.65 * 1.33 * raiz * 10 * ancho * z.h ** 2 / 6
        res["phi_mn_simple"] = phi_mn_simple
        as_sup = as_flexion(neg.valor, ancho, d, p.fc, p.fy) if -neg.valor > phi_mn_simple else 0.0
        if as_sup is None:
            res.update({"as_sup": None, "armado_sup": None, "dc": math.inf})
        elif as_sup > 1e-6:
            req = max(as_sup, min(as_min, 4 / 3 * as_sup))
            arm = parrilla(req, ancho, z.h, p.diametros, p.paso_s)
            res.update({"as_sup": as_sup, "armado_sup": arm.texto if arm else None,
                        "diametro_sup": arm.diametro if arm else None, "s_sup": arm.s if arm else None})
            if arm is None:
                res["dc"] = math.inf
        else:
            res.update({"as_sup": 0.0, "armado_sup": None})
        # Desarrollo de la parrilla inferior desde la cara (volado más corto)
        dn = res.get("diametro_inf")
        if dn:
            volados = [min(rc[ax] - cz[ax], cz[ax + 2] - rc[ax + 2]) for rc in cajas] or [0.0]
            disp = max(0.0, min(volados)) - p.rec
            ld = ld_recto(str(dn), p.fc, p.fy)
            res.update({"ld": ld, "ld_disponible": disp, "gancho": disp < ld})
        flex[eje] = res
    out["flexion"] = flex
    return out


# ---------------------------------------------------------------------------------------------------------------------
# Resumen y fallas

def resumen_zapata(z: ZapataFEM, tipo: str, servicio: Dict[str, object], diseno: Dict[str, object],
                   qadm: float, p: ParamsDiseno) -> Dict[str, object]:
    """Une servicio y diseño en el formato del resultado; D/C gobernante y fallas con su valor, límite y cláusula."""
    fallas: List[str] = []
    pr = servicio["presion"]  # type: ignore[index]
    if pr["dc"] > 1 + 1e-6:  # type: ignore[index]
        fallas.append(f"Presión {pr['max']:.2f} > {pr['admisible']:.2f} kgf/cm² en {pr['combo']} (E.060 15.2.4)")  # type: ignore[index]
    ct = servicio["contacto"]  # type: ignore[index]
    if ct["dc"] > 1 + 1e-6:  # type: ignore[index]
        fallas.append(f"Contacto {ct['min'] * 100:.0f} % < {ct['requerido'] * 100:.0f} % en {ct['combo']}"  # type: ignore[index]
                      + (" (NCh433 7.2.1)" if ct["requerido"] < 1 else " (sin levantamiento con CM + CV)"))  # type: ignore[index]
    for rid, pz in (diseno.get("punzonamiento") or {}).items():  # type: ignore[union-attr]
        if pz["dc"] > 1 + 1e-6:
            fallas.append(f"Punzonamiento {rid}: vu {pz['vu']:.2f} > φvc {pz['phi_vc']:.2f} kgf/cm² en {pz['combo']} (E.060 11.12)")
    for eje, cv in (diseno.get("corte") or {}).items():  # type: ignore[union-attr]
        if cv["dc"] > 1 + 1e-6:
            fallas.append(f"Corte {eje.upper()}: Vu {cv['vu']:.1f} > φVc {cv['phi_vn']:.1f} t en {cv['combo']} (E.060 11.3)")
    for eje, fx in (diseno.get("flexion") or {}).items():  # type: ignore[union-attr]
        if fx.get("as_inf") is None or (fx.get("mu_neg", 0) < 0 and fx.get("as_sup") is None):
            fallas.append(f"Flexión {eje.upper()}: la sección no alcanza con h = {z.h:.2f} m (E.060 10.2)")
        elif fx.get("armado_inf") is None:
            fallas.append(f"Flexión {eje.upper()}: As {fx['as_req_inf']:.1f} cm² no cabe con s ≥ 10 cm")
    dcs = [pr["dc"], ct["dc"]] + [x["dc"] for x in (diseno.get("punzonamiento") or {}).values()]  # type: ignore[index, union-attr]
    dcs += [x["dc"] for x in (diseno.get("corte") or {}).values()]  # type: ignore[union-attr]
    dcs += [min(9.99, x["dc"]) for x in (diseno.get("flexion") or {}).values()]  # type: ignore[union-attr]
    x0, y0, x1, y1 = z.caja
    return {"id": z.id, "tipo": tipo, "lx": round(x1 - x0, 3), "ly": round(y1 - y0, 3), "h": z.h, **servicio, **diseno,
            "dc": max(dcs), "estado": "falla" if fallas else "ok", "fallas": fallas}
