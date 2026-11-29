"""Momento-curvatura de la sección del muro para una carga axial (como «Show Moment Curvature Curve» de SAP2000).

- Fibras de concreto (poligonal Mander sin confinar de SAP) y barras puntuales (poligonal «Simple» de SAP);
  secciones planas; sin descontar el concreto desplazado por las barras (así lo hace el SD, verificado).
- Control por curvatura: para cada φ se busca la deformación del centroide que equilibra P. Como SAP, la fibra
  extrema puede pasar εu (ese concreto ya no aporta); se marcan la falla del concreto (εc = εu, «Phi-Conc») y la
  del acero (primera barra en εsu, «Phi-Steel»). La curva termina con la rotura (1.2·εsu).
- Punto especial εc = 0.003 en la fibra extrema comprimida: su eje neutro c = 0.003/φ es el que se compara con el
  límite de la E.060 21.9.7.4 (c ≥ lm / (600·δu/hm)) para decidir elementos de borde.

Ángulo θ como en SAP (θ = 0 → +M3, comprime +2; θ = 90 → +M2, comprime +3). P con COMPRESIÓN POSITIVA (tonf).
Salida: φ en 1/m, M en tonf·m, c en cm.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from scipy.optimize import brentq

from .materiales import MaterialesMuro
from .seccion import SeccionMuro

KG_T = 1e-3
KGCM_TM = 1e-5


@dataclass
class PuntoMC:
    phi: float          # 1/cm
    M: float            # kgf·cm (momento en la dirección del ángulo, + si comprime la fibra extrema)
    M2: float
    M3: float
    c: float            # cm
    ec: float           # deformación de la fibra extrema comprimida
    es: float           # deformación de la barra más traccionada (tracción +)
    eps0: float         # deformación en el centroide (compresión +)


@dataclass
class ResultadoMC:
    P: float                        # tonf (comp +)
    theta: float
    puntos: List[PuntoMC] = field(default_factory=list)
    fin: str = ""
    punto_003: Optional[PuntoMC] = None
    fluencia: Optional[PuntoMC] = None
    falla_concreto: Optional[PuntoMC] = None     # fibra extrema en εu (Phi-Conc de SAP)
    falla_acero: Optional[PuntoMC] = None        # primera barra en rotura (Phi-Steel de SAP)

    def to_dict(self) -> Dict[str, Any]:
        def pt(p: Optional[PuntoMC]) -> Optional[Dict[str, float]]:
            if p is None:
                return None
            return {"phi": round(p.phi * 100.0, 7), "M": round(p.M * KGCM_TM, 3), "M2": round(p.M2 * KGCM_TM, 3),
                    "M3": round(p.M3 * KGCM_TM, 3), "c": round(p.c, 2), "ec": round(p.ec, 6),
                    "es": round(p.es, 6)}
        mmax = max(self.puntos, key=lambda p: p.M) if self.puntos else None
        return {"P": self.P, "theta": self.theta, "fin": self.fin,
                "puntos": [pt(p) for p in self.puntos], "punto_003": pt(self.punto_003),
                "fluencia": pt(self.fluencia), "maximo": pt(mmax),
                "falla_concreto": pt(self.falla_concreto), "falla_acero": pt(self.falla_acero)}


class MomentoCurvatura:
    def __init__(self, sec: SeccionMuro, mat: MaterialesMuro, h_fibra: float | None = None,
                 descontar_desplazado: bool = False) -> None:
        self.sec, self.mat = sec, mat
        self.fx, self.fy_, self.fa = sec.fibras(h_fibra)
        self.bx, self.by, self.bA = sec.arrays_barras()
        self.desc = descontar_desplazado

    def _fuerzas(self, u: np.ndarray, eps0: float, phi: float) -> Tuple[float, float, float, np.ndarray]:
        pc = self.fx * u[0] + self.fy_ * u[1]
        ec = eps0 + phi * pc
        sc = self.mat.concreto.esfuerzo(ec)
        Fc = sc * self.fa
        pb = self.bx * u[0] + self.by * u[1]
        eb = eps0 + phi * pb
        sb = self.mat.acero.esfuerzo(eb)            # curva simétrica: compresión + con ε de compresión +
        if self.desc:
            sb = sb - self.mat.concreto.esfuerzo(eb)
        Fb = sb * self.bA
        N = float(Fc.sum() + Fb.sum())
        M3 = float(Fc @ self.fx + Fb @ self.bx)
        M2 = float(Fc @ self.fy_ + Fb @ self.by)
        return N, M2, M3, eb

    def _equilibrio(self, u: np.ndarray, phi: float, P: float, ext: float, prev: float | None,
                    ec_max: float = 0.25) -> Optional[float]:
        """ε0 tal que N = P (kgf), como SAP: la fibra extrema puede pasar εu (ese concreto ya no aporta).

        N(ε0) no es monótona (el concreto cae a cero pasado εu): se toman los cambios de signo en una malla y se
        elige la raíz más cercana a la del paso anterior (continuidad de la curva). None si no hay equilibrio.
        """
        f = lambda e0: self._fuerzas(u, e0, phi)[0] - P   # noqa: E731
        lo, hi = -0.12 - phi * ext, ec_max - phi * ext
        if prev is not None:
            # primero cerca del paso anterior (rápido); si no, toda la malla
            for d in (2e-3, 1e-2):
                a, b = prev - d, min(prev + d, hi)
                fa, fb = f(a), f(b)
                if fa < 0 <= fb:
                    return brentq(f, a, b, xtol=1e-13)
        grid = np.linspace(lo, hi, 241)
        vals = np.array([f(g) for g in grid])
        idx = np.nonzero((vals[:-1] < 0) & (vals[1:] >= 0))[0]
        if not len(idx):
            return None
        ref = prev if prev is not None else 0.0
        k = min(idx, key=lambda i: abs(grid[i] - ref))
        return brentq(f, grid[k], grid[k + 1], xtol=1e-13)

    def _punto(self, u: np.ndarray, phi: float, e0: float, ext: float, th: float) -> PuntoMC:
        N, M2, M3, eb = self._fuerzas(u, e0, phi)
        ec = e0 + phi * ext
        c = ec / phi if phi > 0 else math.inf
        es = float((-eb).max()) if len(eb) else 0.0
        M = M3 * math.cos(th) + M2 * math.sin(th)
        return PuntoMC(phi, M, M2, M3, c, ec, es, e0)

    def curva(self, P_tonf: float, theta_deg: float = 0.0, n: int = 80) -> ResultadoMC:
        th = math.radians(theta_deg)
        u = np.array([math.cos(th), math.sin(th)])
        verts = np.array(self.sec.geom.exterior.coords) if hasattr(self.sec.geom, "exterior") else np.vstack(
            [np.array(g.exterior.coords) for g in self.sec.geom.geoms])
        proj = verts @ u
        ext, h = float(proj.max()), float(proj.max() - proj.min())
        P = P_tonf / KG_T
        res = ResultadoMC(P_tonf, theta_deg)
        eu = self.mat.concreto.eps_u
        rot = self.mat.acero.eps_rotura
        phi_max = 2.6 * min(1.2 * self.mat.acero.eps_su, 0.12) / h
        fis = np.concatenate([np.geomspace(1e-4 / h, 0.004 / h, n // 3, endpoint=False),
                              np.geomspace(0.004 / h, phi_max, n - n // 3)])
        e0 = self._equilibrio(u, 0.0, P, ext, None)
        if e0 is None:
            res.fin = "La sección no resiste la carga axial."
            return res
        res.puntos.append(PuntoMC(0.0, 0.0, 0.0, 0.0, math.inf, e0, -e0, e0))
        prev = e0
        for phi in fis:
            e0 = self._equilibrio(u, float(phi), P, ext, prev)
            if e0 is None:
                res.fin = "Sin equilibrio para la carga axial."
                break
            p = self._punto(u, float(phi), e0, ext, th)
            mmax = max((q.M for q in res.puntos), default=0.0)
            if mmax > 0 and (p.M <= 0.2 * mmax):
                # sección agotada (concreto aplastado y equilibrio solo con acero): SAP sigue en valor absoluto,
                # sin uso para el diseño
                res.fin = "Sección agotada (M < 20 % del máximo)."
                break
            res.puntos.append(p)
            prev = e0
            if p.es > rot:
                # SAP sigue la curva tras la primera rotura (rama posfalla con equilibrios múltiples, sin uso en
                # diseño): aquí termina en ese punto, que es el «Phi-Steel» de SAP
                res.fin = "Rotura de la primera barra (εsu)."
                break
        else:
            res.fin = "Curvatura máxima."
        res.punto_003 = self.punto_deformacion(P_tonf, theta_deg, 0.003, res)
        res.falla_concreto = self.punto_deformacion(P_tonf, theta_deg, eu, res)
        res.falla_acero = self._punto_acero(u, P, ext, th, res, self.mat.acero.eps_su)
        res.fluencia = self._fluencia(u, P, ext, th, res)
        return res

    def punto_deformacion(self, P_tonf: float, theta_deg: float, ec_obj: float,
                          res: ResultadoMC | None = None) -> Optional[PuntoMC]:
        """Punto exacto de la curva donde la fibra extrema llega a εc = ec_obj (bisección en φ)."""
        th = math.radians(theta_deg)
        u = np.array([math.cos(th), math.sin(th)])
        verts = np.array(self.sec.geom.exterior.coords) if hasattr(self.sec.geom, "exterior") else np.vstack(
            [np.array(g.exterior.coords) for g in self.sec.geom.geoms])
        ext = float((verts @ u).max())
        P = P_tonf / KG_T
        pts = (res.puntos if res else self.curva(P_tonf, theta_deg).puntos)
        lo = hi = None
        for a, b in zip(pts[:-1], pts[1:]):
            if a.ec <= ec_obj <= b.ec:
                lo, hi = a, b
                break
        if lo is None or hi is None:
            return None
        plo, phi_hi = lo.phi, hi.phi
        prev = lo.eps0
        for _ in range(60):
            mid = 0.5 * (plo + phi_hi)
            e0 = self._equilibrio(u, mid, P, ext, prev)
            if e0 is None:
                phi_hi = mid
                continue
            if e0 + mid * ext < ec_obj:
                plo, prev = mid, e0
            else:
                phi_hi = mid
        phi = 0.5 * (plo + phi_hi)
        e0 = self._equilibrio(u, phi, P, ext, prev)
        return self._punto(u, phi, e0, ext, th) if e0 is not None else None

    def _fluencia(self, u: np.ndarray, P: float, ext: float, th: float, res: ResultadoMC) -> Optional[PuntoMC]:
        return self._punto_acero(u, P, ext, th, res, self.mat.acero.eps_y)

    def _punto_acero(self, u: np.ndarray, P: float, ext: float, th: float, res: ResultadoMC,
                     ey: float) -> Optional[PuntoMC]:
        """Primer punto de la curva en que la barra más traccionada llega a la deformación ey."""
        pts = res.puntos
        for a, b in zip(pts[:-1], pts[1:]):
            if a.es <= ey <= b.es:
                plo, phi_hi, prev = a.phi, b.phi, a.eps0
                for _ in range(50):
                    mid = 0.5 * (plo + phi_hi)
                    e0 = self._equilibrio(u, mid, P, ext, prev)
                    if e0 is None:
                        phi_hi = mid
                        continue
                    p = self._punto(u, mid, e0, ext, th)
                    if p.es < ey:
                        plo, prev = mid, e0
                    else:
                        phi_hi = mid
                e0 = self._equilibrio(u, plo, P, ext, prev)
                return self._punto(u, plo, e0, ext, th) if e0 is not None else None
        return None

    def eje_neutro(self, P_tonf: float, theta_deg: float, ec: float = 0.003) -> Optional[Dict[str, float]]:
        """Eje neutro con εc fijo en la fibra extrema (el punto εc = 0.003 de la curva M-φ), resuelto directo en c.

        Es el criterio de la E.060 21.9.7.4: c tal que N(c) = Pu con εc = 0.003.
        Devuelve c (cm), M (tonf·m), φ (1/m) y εs de la barra más traccionada; None si P no se equilibra.
        """
        th = math.radians(theta_deg)
        u = np.array([math.cos(th), math.sin(th)])
        verts = np.array(self.sec.geom.exterior.coords) if hasattr(self.sec.geom, "exterior") else np.vstack(
            [np.array(g.exterior.coords) for g in self.sec.geom.geoms])
        proj = verts @ u
        ext, h = float(proj.max()), float(proj.max() - proj.min())
        P = P_tonf / KG_T

        def N(c: float) -> float:
            phi = ec / c
            return self._fuerzas(u, ec - phi * ext, phi)[0] - P

        # N(c) crece con c, salvo con c muy chico (barras rotas): se toma el cambio de signo de mayor c
        cs = np.geomspace(1e-3 * h, 1e3 * h, 121)
        vals = np.array([N(c) for c in cs])
        idx = np.nonzero((vals[:-1] < 0) & (vals[1:] >= 0))[0]
        if not len(idx):
            return None
        k = int(idx[-1])
        c = brentq(N, cs[k], cs[k + 1], xtol=1e-9, rtol=1e-12)
        phi = ec / c
        p = self._punto(u, phi, ec - phi * ext, ext, th)
        return {"c": p.c, "M": p.M * KGCM_TM, "phi": phi * 100.0, "es": p.es}
