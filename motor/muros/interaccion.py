"""Superficie de interacción P-M2-M3 del muro.

Curva nominal = «Design-Code Curve» del Section Designer de SAP2000 con la opción «No phi»:
- εcu = 0.003 en la fibra extrema, bloque rectangular 0.85·f'c en a = β1·c (Whitney);
- acero elasto-plástico (fy, Es), se descuenta el concreto desplazado por las barras dentro del bloque;
- concreto sin tracción; momentos respecto del centroide bruto.
Ángulos como en SAP: θ se mide desde el eje −3 hacia +2 (antihorario visto desde +1); en θ = 0 la fibra comprimida
es la +2 y el momento es +M3; en θ = 90 la comprimida es la +3 y el momento es +M2 (verificado con el SD de SAP v24).
Con F de compresión positiva: M3 = Σ F·x2 y M2 = Σ F·x3.
Aquí P se informa con COMPRESIÓN POSITIVA (como la E.060); SAP la da con tracción positiva.

Curva reducida (diseño): E.060-2009 9.3.2.2 (Ø = 0.70 → 0.90 cuando φPn baja de min(0.1 f'c Ag, φPb) a 0;
Pn,máx = 0.80·Po) o ACI 318-19 (Ø por εt). Unidades: tonf y tonf·m.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import shapely

from .materiales import MaterialesMuro
from .seccion import SeccionMuro

KG_T = 1e-3
KGCM_TM = 1e-5


@dataclass
class OpcionesInteraccion:
    n_angulos: int = 24              # como SAP (una curva cada 15°)
    norma: str = "E.060"             # "E.060" | "ACI 318-19"
    phi_c: float = 0.70              # E.060 estribos (ACI: 0.65)
    phi_b: float = 0.90
    alfa_pmax: float = 0.80          # Pn,máx = alfa·Po en la curva reducida
    recortar_nominal: bool = True    # SAP «No phi» recorta la nominal en 0.80·Po (verificado en SAP v24)
    descontar_desplazado: bool = True


@dataclass
class CurvaPM:
    theta: float                 # grados (convención SAP)
    c: np.ndarray                # cm
    et: np.ndarray               # deformación de la barra más traccionada (tracción +)
    Pn: np.ndarray               # tonf, compresión +
    M2: np.ndarray               # tonf·m
    M3: np.ndarray
    phi: np.ndarray
    Pu: np.ndarray
    Mu2: np.ndarray
    Mu3: np.ndarray

    def to_dict(self) -> Dict[str, Any]:
        r = lambda a: [round(float(v), 3) for v in a]   # noqa: E731
        return {"theta": self.theta, "c": r(np.where(np.isfinite(self.c), self.c, -1)), "Pn": r(self.Pn),
                "M2": r(self.M2), "M3": r(self.M3), "phi": r(self.phi), "Pu": r(self.Pu),
                "Mu2": r(self.Mu2), "Mu3": r(self.Mu3)}


class SuperficieInteraccion:
    def __init__(self, sec: SeccionMuro, mat: MaterialesMuro, op: OpcionesInteraccion | None = None) -> None:
        self.sec, self.mat = sec, mat
        self.op = op or OpcionesInteraccion()
        if self.op.norma.startswith("ACI") and self.op.phi_c == 0.70:
            self.op.phi_c = 0.65
        self.bx, self.by, self.As = sec.arrays_barras()
        self.Ag = sec.area
        self.Ast = float(self.As.sum())
        fc, fy = mat.concreto.fc, mat.acero.fy
        self.P0 = 0.85 * fc * (self.Ag - self.Ast) + fy * self.Ast
        self.T0 = -fy * self.Ast
        self.Pn_max = self.op.alfa_pmax * self.P0
        coords = []
        polys = list(sec.geom.geoms) if hasattr(sec.geom, "geoms") else [sec.geom]
        for pg in polys:
            coords.extend(pg.exterior.coords)
        self._vert = np.array(coords)
        self._curvas: Optional[List[CurvaPM]] = None

    # ---------------------------------------------------------------- núcleo
    def _semiplanos(self, u: np.ndarray, lim: np.ndarray) -> np.ndarray:
        """Polígonos {p : p·u ≥ lim} (grandes) para recortar la sección."""
        R = 1e5
        v = np.array([-u[1], u[0]])
        p0 = lim[:, None] * u[None, :]
        pts = np.stack([p0 + R * v, p0 - R * v, p0 - R * v + R * u, p0 + R * v + R * u], axis=1)
        return shapely.polygons(pts)

    def _bloques(self, u: np.ndarray, a: np.ndarray, ext: float) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
        inter = shapely.intersection(self.sec.geom, self._semiplanos(u, ext - a))
        A = shapely.area(inter)
        cen = shapely.centroid(inter)
        cx = np.where(A > 0, np.nan_to_num(shapely.get_x(cen)), 0.0)
        cy = np.where(A > 0, np.nan_to_num(shapely.get_y(cen)), 0.0)
        return A, cx, cy

    def estados(self, theta_deg: float, cs: np.ndarray, fy: float | None = None):
        """P (kgf, comp +), M2, M3 (kgf·cm) y εt para profundidades c del eje neutro a un ángulo θ."""
        th = math.radians(theta_deg)
        u = np.array([math.cos(th), math.sin(th)])
        fc, Es = self.mat.concreto.fc, self.mat.acero.Es
        fy = self.mat.acero.fy if fy is None else fy
        ecu, b1 = self.mat.concreto.eps_cu_diagrama, self.mat.concreto.beta1
        proj = self._vert @ u
        ext, h = float(proj.max()), float(proj.max() - proj.min())
        a = np.minimum(b1 * cs, h)
        Ac, cx, cy = self._bloques(u, a, ext)
        Cc = 0.85 * fc * Ac
        d = ext - (self.bx * u[0] + self.by * u[1])
        c = cs[:, None]
        eps = ecu * (c - d) / c                           # compresión +
        fs = np.clip(Es * eps, -fy, fy)
        if self.op.descontar_desplazado:
            fs = fs - np.where(d[None, :] < a[:, None], 0.85 * fc, 0.0)
        F = self.As * fs                                  # compresión +
        P = Cc + F.sum(axis=1)
        M3 = Cc * cx + F @ self.bx                         # −Σ(−F)·x
        M2 = Cc * cy + F @ self.by
        et = (-eps).max(axis=1) if len(self.As) else np.zeros(len(cs))
        return P, M2, M3, et, ext

    def _profundidades(self, theta_deg: float) -> np.ndarray:
        th = math.radians(theta_deg)
        u = np.array([math.cos(th), math.sin(th)])
        proj = self._vert @ u
        ext, h = float(proj.max()), float(proj.max() - proj.min())
        dt = float((ext - (self.bx * u[0] + self.by * u[1])).max()) if len(self.As) else h
        ey, ecu = self.mat.acero.eps_y, self.mat.concreto.eps_cu_diagrama
        et = np.concatenate([np.linspace(-0.0029, 0.0, 20, endpoint=False), np.linspace(0.0, ey, 15, endpoint=False),
                             np.linspace(ey, ey + 0.003, 12, endpoint=False), np.geomspace(ey + 0.003, 0.1, 20)])
        c = ecu * dt / (ecu + et)
        extra = np.array([h / self.mat.concreto.beta1, 1.5 * h, 3 * h, 10 * h, 1e-2 * dt])
        return np.unique(np.concatenate([c, extra]))[::-1]

    def _phi(self, Pn: np.ndarray, et: np.ndarray, Pnb: float) -> np.ndarray:
        pc, pb = self.op.phi_c, self.op.phi_b
        if self.op.norma.startswith("ACI"):
            ey = self.mat.acero.eps_y
            return np.clip(pc + (pb - pc) * (et - ey) / 0.003, pc, pb)
        pt = min(0.1 * self.mat.concreto.fc * self.Ag / pc, Pnb)
        if pt <= 0:
            return np.where(Pn > 0, pc, pb)
        return np.clip(pb - (pb - pc) * Pn / pt, pc, pb)

    def curva(self, theta_deg: float, factor_fy: float = 1.0) -> CurvaPM:
        cs = self._profundidades(theta_deg)
        fy = self.mat.acero.fy * factor_fy
        fc = self.mat.concreto.fc
        P, M2, M3, et, ext = self.estados(theta_deg, cs, fy=fy)
        sx, sy = float((self.As * self.bx).sum()), float((self.As * self.by).sum())
        k0 = fy - 0.85 * fc if self.op.descontar_desplazado else fy
        P0 = 0.85 * fc * (self.Ag - self.Ast) + fy * self.Ast
        T0 = -fy * self.Ast
        # compresión pura (c → ∞) y tracción pura
        P = np.concatenate([[P0], P, [T0]])
        M3 = np.concatenate([[k0 * sx], M3, [-fy * sx]])
        M2 = np.concatenate([[k0 * sy], M2, [-fy * sy]])
        et = np.concatenate([[-self.mat.concreto.eps_cu_diagrama], et, [1.0]])
        c = np.concatenate([[np.inf], cs, [0.0]])
        # Pb: barra extrema en fluencia
        th = math.radians(theta_deg)
        u = np.array([math.cos(th), math.sin(th)])
        dt = float((ext - (self.bx * u[0] + self.by * u[1])).max()) if len(self.As) else 1.0
        ecu = self.mat.concreto.eps_cu_diagrama
        cb = ecu * dt / (ecu + self.mat.acero.eps_y * factor_fy)
        Pnb = float(self.estados(theta_deg, np.array([cb]), fy=fy)[0][0])
        phi = self._phi(P, et, Pnb)
        phi[-1] = self.op.phi_b
        pmax = self.op.alfa_pmax * P0
        Pu = np.minimum(phi * P, self.op.phi_c * pmax)
        Pn = np.minimum(P, pmax) if self.op.recortar_nominal else P
        return CurvaPM(theta_deg, c, et, Pn * KG_T, M2 * KGCM_TM, M3 * KGCM_TM, phi,
                       Pu * KG_T, phi * M2 * KGCM_TM, phi * M3 * KGCM_TM)

    @property
    def curvas(self) -> List[CurvaPM]:
        if self._curvas is None:
            n = self.op.n_angulos
            self._curvas = [self.curva(360.0 * k / n) for k in range(n)]
        return self._curvas

    def curvas_finas(self, n: int = 72) -> List[CurvaPM]:
        if not hasattr(self, "_finas") or len(self._finas) != n:
            self._finas = [self.curva(360.0 * k / n) for k in range(n)]
        return self._finas

    def curvas_probables(self, n: int = 72) -> List[CurvaPM]:
        if not hasattr(self, "_probables") or len(self._probables) != n:
            self._probables = [self.curva(360.0 * k / n, factor_fy=1.25) for k in range(n)]
        return self._probables

    # ------------------------------------------------------- contornos y D/C
    def contorno(self, P: float, tipo: str = "reducido", n: int = 72) -> np.ndarray:
        """Polígono (M2, M3) de la superficie al nivel P (tonf, comp +)."""
        pts = []
        cvs = self.curvas_probables(n) if tipo == "probable" else self.curvas_finas(n)
        for cv in cvs:
            Ps, a2, a3 = (cv.Pu, cv.Mu2, cv.Mu3) if tipo == "reducido" else (cv.Pn, cv.M2, cv.M3)
            # Ps decrece de compresión a tracción
            if P > Ps.max() or P < Ps.min():
                pts.append((0.0, 0.0))
                continue
            i = int(np.nonzero(Ps <= P)[0][0])
            if i == 0:
                pts.append((float(a2[0]), float(a3[0])))
                continue
            t = (Ps[i - 1] - P) / (Ps[i - 1] - Ps[i]) if Ps[i - 1] != Ps[i] else 0.0
            pts.append((float(a2[i - 1] + t * (a2[i] - a2[i - 1])), float(a3[i - 1] + t * (a3[i] - a3[i - 1]))))
        return np.array(pts)

    @staticmethod
    def _rayo(poly: np.ndarray, dx: float, dy: float) -> float:
        """Distancia desde el origen hasta el borde del polígono en la dirección (dx, dy) unitaria."""
        poly = np.asarray(poly, dtype=float)
        if poly.ndim != 2 or len(poly) < 2:
            return 0.0
        x1, y1 = poly[:, 0], poly[:, 1]
        q = np.roll(poly, -1, axis=0)
        ex, ey = q[:, 0] - x1, q[:, 1] - y1
        den = dx * ey - dy * ex
        ok = np.abs(den) >= 1e-14
        den = np.where(ok, den, 1.0)
        t = (x1 * ey - y1 * ex) / den
        s = (x1 * dy - y1 * dx) / den
        m = ok & (t > 0) & (s >= -1e-9) & (s <= 1 + 1e-9)
        return float(t[m].max()) if m.any() else 0.0

    # ------------------------------------------------- planos de momento
    @staticmethod
    def _rayos(cont: np.ndarray, dx: float, dy: float) -> np.ndarray:
        """_rayo de varios polígonos a la vez: cont con forma (niveles, vértices, 2)."""
        x1, y1 = cont[:, :, 0], cont[:, :, 1]
        q = np.roll(cont, -1, axis=1)
        ex, ey = q[:, :, 0] - x1, q[:, :, 1] - y1
        den = dx * ey - dy * ex
        ok = np.abs(den) >= 1e-14
        den = np.where(ok, den, 1.0)
        t = (x1 * ey - y1 * ex) / den
        s = (x1 * dy - y1 * dx) / den
        m = ok & (t > 0) & (s >= -1e-9) & (s <= 1 + 1e-9)
        return np.where(m, t, 0.0).max(axis=1)

    @staticmethod
    def _recta(cont: np.ndarray, dx: float, dy: float) -> Tuple[np.ndarray, np.ndarray]:
        """Cortes de la recta por el origen en la dirección (dx, dy) con el contorno de cada nivel: el mayor y el menor
        parámetro t (M = t). Cerca de la tracción pura el contorno se encoge hacia el centro plástico del acero, que en
        una sección asimétrica (L, T, C) no es el origen: la recta lo corta en dos puntos del mismo lado o no lo corta
        (NaN). Un rayo desde el origen daría ahí M = 0, un escalón que no existe."""
        x1, y1 = cont[:, :, 0], cont[:, :, 1]
        q = np.roll(cont, -1, axis=1)
        ex, ey = q[:, :, 0] - x1, q[:, :, 1] - y1
        den = dx * ey - dy * ex
        ok = np.abs(den) >= 1e-14
        den = np.where(ok, den, 1.0)
        t = (x1 * ey - y1 * ex) / den
        s = (x1 * dy - y1 * dx) / den
        m = ok & (s >= -1e-9) & (s <= 1 + 1e-9)
        hay = m.any(axis=1)
        tmax = np.where(hay, np.where(m, t, -np.inf).max(axis=1), np.nan)
        tmin = np.where(hay, np.where(m, t, np.inf).min(axis=1), np.nan)
        return tmax, tmin

    def _cortes(self, tipo: str, n: int = 80) -> Tuple[np.ndarray, np.ndarray]:
        """Niveles de P (de compresión a tracción) y contorno (M2, M3) de la superficie en cada uno; se calculan una vez."""
        cache: Dict[Tuple[str, int], Tuple[np.ndarray, np.ndarray]] = self.__dict__.setdefault("_cache_cortes", {})
        if (tipo, n) not in cache:
            cvs = self.curvas_probables() if tipo == "probable" else self.curvas_finas()
            serie = (lambda cv: cv.Pu) if tipo == "reducido" else (lambda cv: cv.Pn)
            Pmax = max(float(serie(cv).max()) for cv in cvs)
            Pmin = min(float(serie(cv).min()) for cv in cvs)
            Ps = np.linspace(Pmax, Pmin, n)
            cache[(tipo, n)] = (Ps, np.stack([self.contorno(float(p), tipo) for p in Ps]))
        return cache[(tipo, n)]

    @staticmethod
    def direccion(psi_deg: float) -> Tuple[float, float]:
        """Componentes (M2, M3) del vector unitario de momento a un ángulo ψ medido desde +M3 hacia +M2."""
        r = math.radians(psi_deg)
        return math.sin(r), math.cos(r)

    @staticmethod
    def angulo_momento(M2: float, M3: float) -> float:
        """ψ = atan2(M2, M3) en grados [0, 360): ángulo del momento resultante desde +M3 hacia +M2."""
        if math.hypot(M2, M3) < 1e-9:
            return 0.0
        return math.degrees(math.atan2(M2, M3)) % 360.0

    def _plano(self, psi_deg: float, tipo: str, n: int = 80) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
        Ps, cont = self._cortes(tipo, n)
        dx, dy = self.direccion(psi_deg)
        mpos, mneg = self._recta(cont, dx, dy)
        vale = np.isfinite(mpos) & np.isfinite(mneg)
        return Ps[vale], mpos[vale], mneg[vale]

    def diagrama_plano(self, psi_deg: float, tipo: str = "nominal", n: int = 80) -> Dict[str, List[float]]:
        """Diagrama P-M en el plano del momento resultante ψ: rama + (dirección ψ) y rama − (ψ + 180°)."""
        Ps, mpos, mneg = self._plano(psi_deg, tipo, n)
        r = lambda a: [round(float(v), 3) for v in a]   # noqa: E731
        return {"P": r(Ps), "M_pos": r(mpos), "M_neg": r(mneg)}

    def interseccion(self, P: float, psi_deg: float, tipo: str = "nominal", n: int = 80) -> Optional[Dict[str, float]]:
        """Momento de la curva del plano ψ a la carga P, interpolado entre los dos niveles que la encierran
        (P1 ≤ P ≤ P2): Mn = M1 + α(M2 − M1), α = (P − P1)/(P2 − P1). None si P queda fuera de la curva."""
        Ps, mpos, _ = self._plano(psi_deg, tipo, n)
        if P > Ps[0] + 1e-9 or P < Ps[-1] - 1e-9:
            return None
        i = max(1, int(np.nonzero(Ps <= P)[0][0]))
        P2, M2_, P1, M1 = float(Ps[i - 1]), float(mpos[i - 1]), float(Ps[i]), float(mpos[i])
        a = (P - P1) / (P2 - P1) if P2 != P1 else 0.0
        return {"P1": round(P1, 3), "M1": round(M1, 3), "P2": round(P2, 3), "M2": round(M2_, 3),
                "alfa": round(a, 6), "M": round(M1 + a * (M2_ - M1), 3)}

    def momento_capacidad(self, P: float, M2: float, M3: float, tipo: str = "reducido") -> float:
        """Momento resistente (tonf·m) a P en la dirección del vector (M2, M3)."""
        m = math.hypot(M2, M3)
        dx, dy = (M2 / m, M3 / m) if m > 1e-9 else (0.0, 1.0)
        return self._rayo(self.contorno(P, tipo), dx, dy)

    def dc_carga_constante(self, P: float, M2: float, M3: float, tipo: str = "reducido") -> Tuple[float, float]:
        """(D/C)_P = M_R / M_d,R(Pu): demanda frente a la capacidad a la MISMA carga axial, en la dirección del momento.
        Devuelve (D/C, M_d,R). Sin momento o con P fuera de la superficie: (D/C con excentricidad constante, 0)."""
        m = math.hypot(M2, M3)
        cap = self.momento_capacidad(P, M2, M3, tipo) if m > 1e-9 else 0.0
        if cap <= 1e-9:
            return self.dc(P, M2, M3, tipo), 0.0
        return m / cap, cap

    def dc(self, P: float, M2: float, M3: float, tipo: str = "reducido") -> float:
        """D/C con excentricidad constante: el rayo (P, M2, M3)·s que toca la superficie."""
        m = math.hypot(M2, M3)
        cvs = self.curvas_finas()
        Pmax = max(float((cv.Pu if tipo == "reducido" else cv.Pn).max()) for cv in cvs)
        Pmin = min(float((cv.Pu if tipo == "reducido" else cv.Pn).min()) for cv in cvs)
        if m < 1e-9:
            return P / Pmax if P > 0 else (P / Pmin if Pmin < 0 else math.inf)

        def exceso(s: float) -> float:
            return s * m - self.momento_capacidad(s * P, M2, M3, tipo)

        lo, hi = 0.0, 1.0
        while exceso(hi) < 0 and hi < 1e4:
            lo, hi = hi, hi * 2
            if not (Pmin <= hi * P <= Pmax):
                break
        for _ in range(50):
            mid = 0.5 * (lo + hi)
            if Pmin <= mid * P <= Pmax and exceso(mid) < 0:
                lo = mid
            else:
                hi = mid
        s = 0.5 * (lo + hi)
        return 1.0 / s if s > 0 else math.inf

    def diagrama_eje(self, eje: str, tipo: str = "nominal", n: int = 80) -> Dict[str, List[float]]:
        """Diagrama P-M3 o P-M2 con el momento sobre el eje (sin componente en el otro): ramas + y −."""
        return self.diagrama_plano(0.0 if eje == "M3" else 90.0, tipo, n)

    def resumen(self) -> Dict[str, float]:
        return {"Po": round(self.P0 * KG_T, 2), "Pn_max": round(self.Pn_max * KG_T, 2),
                "phiPn_max": round(self.op.phi_c * self.Pn_max * KG_T, 2), "Pt": round(self.T0 * KG_T, 2),
                "Ag": round(self.Ag, 1), "As": round(self.Ast, 2),
                "rho": round(self.Ast / self.Ag, 5) if self.Ag else 0.0}

    def tabla_sap(self) -> List[Dict[str, Any]]:
        """Curvas como el «Copy All» del Section Designer (P con tracción +, tonf, tonf·m)."""
        out = []
        for cv in self.curvas:
            out.append({"theta": cv.theta, "P": [round(-float(p), 3) for p in cv.Pn],
                        "M2": [round(float(v), 3) for v in cv.M2], "M3": [round(float(v), 3) for v in cv.M3]})
        return out
