# -*- coding: utf-8 -*-
"""FEM de la cimentación (como SAFE): placa delgada, vigas, regiones rígidas y resortes solo a compresión.

GDL por nodo ``[w, ψx, ψy]``: w hacia arriba, ψx ≈ ∂w/∂x, ψy ≈ ∂w/∂y (giros de la normal). Un momento Mx (alrededor
de +X) trabaja con ψy y uno My (alrededor de +Y) con −ψx.

- Placa: delgada DKQ (Batoz y Tahar, 1982), la «Shell-Thin» de SAFE (idéntica término a término, medida con su API):
  pendientes con las 8 funciones serendípitas, las de medio lado eliminadas con w cúbico a lo largo del lado (Kirchhoff
  discreto) y pendiente normal lineal; 2×2 puntos de Gauss, ν = 0.2. Momentos en los puntos de Gauss extrapolados
  bilinealmente a las esquinas, como SAFE.
- Viga de cimentación: Timoshenko de 2 nudos en el plano (w y giro de flexión) más torsión de Saint-Venant con 0.1·J,
  como SAFE: «SAFE automatically applies an internal torsional stiffness modifier of 0.1 to beams».
- Columnas y placas: región rígida, los nodos de su huella atados a un nudo maestro (matriz de transformación T). Una
  placa con las reacciones de los nudos de su base (muros discretizados) las recibe cada una en su nudo, dentro de la
  región (como la silueta Stiff de SAFE con las cargas de ETABS en sus nudos).
- Resortes Winkler como SAFE: ks·a·b/4 de cada elemento de placa en sus esquinas y ks·b·L/2 en los dos extremos de
  cada barra de viga fuera de las zapatas (también en el nodo de placa del borde). Cada combinación se resuelve aparte:
  los resortes en tracción se retiran y se vuelve a resolver hasta que el conjunto comprimido no cambie (no lineal: no
  hay superposición entre combinaciones).
- Cargas de área por elemento (peso propio; relleno y s/c del piso en la parte fuera de las huellas) y peso de la viga
  por barra (sobre una zapata, solo lo que sobresale de ella).
- Momentos: positivo = tracción inferior (convención del proyecto).
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from functools import cached_property
from typing import Dict, List, Optional, Tuple, Union

import numpy as np
import scipy.sparse as sp
import scipy.sparse.linalg as spla

from .malla import ComponenteFEM, RegionFEM

NU = 0.2
K_CORTE = 5.0 / 6.0
FACTOR_TORSION_VIGA = 0.1               # de SAFE para toda viga (ayuda: Frame Property Modifiers; medido: GJ 10623 → 1062 t·m²)
MAX_ITER = 40
Num = Union[float, np.ndarray]          # de un elemento o de todos a la vez


class ErrorVolteo(RuntimeError):
    """La zapata (o el grupo) pierde todo el contacto: no hay equilibrio con resortes de compresión."""


_G = (-1 / math.sqrt(3), 1 / math.sqrt(3))
_XI = ((-1, -1), (1, -1), (1, 1), (-1, 1))
_LADOS = ((0, 1), (1, 2), (2, 3), (3, 0))      # el medio de lado k (pendientes 4..7) está en el lado k


def _db(h: Num, E: Num) -> np.ndarray:
    """Matriz D de flexión isótropa (…, 3, 3), tonf·m."""
    h, E = np.asarray(h, dtype=float), np.asarray(E, dtype=float)
    return (E * h ** 3 / (12 * (1 - NU ** 2)))[..., None, None] * np.array([[1, NU, 0], [NU, 1, 0], [0, 0, (1 - NU) / 2]])


def _partes_pendientes() -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """H = H₀ + Hₐ/a + H_b/b: pendientes [sx, sy] de las 4 esquinas y los 4 medios de lado (16) en función de los 12 GDL.
    En el medio de cada lado: la tangencial de w cúbico a lo largo del lado, 3/(2L)·(wj − wi) − (tj + ti)/4, y la normal,
    la media de las de sus extremos."""
    xy = ((0, 0), (1, 0), (1, 1), (0, 1))
    H0, Ha, Hb = np.zeros((16, 12)), np.zeros((16, 12)), np.zeros((16, 12))
    for i in range(4):
        H0[i, 3 * i + 1] = H0[8 + i, 3 * i + 2] = 1.0
    for k, (i, j) in enumerate(_LADOS):
        c, s = xy[j][0] - xy[i][0], xy[j][1] - xy[i][1]          # dirección del lado: ±x (largo a) o ±y (largo b)
        w, st, sn = np.zeros(12), np.zeros(12), np.zeros(12)
        w[3 * i], w[3 * j] = -1.5, 1.5
        for n in (i, j):
            st[3 * n + 1], st[3 * n + 2] = -0.25 * c, -0.25 * s
            sn[3 * n + 1], sn[3 * n + 2] = -0.5 * s, 0.5 * c
        H0[4 + k], H0[12 + k] = c * st - s * sn, s * st + c * sn
        HL = Ha if c else Hb
        HL[4 + k], HL[12 + k] = c * w, s * w
    return H0, Ha, Hb


_H0, _HA, _HB = _partes_pendientes()


def b_flexion(a: Num, b: Num, xi: float, eta: float) -> np.ndarray:
    """κ = [∂sx/∂x, ∂sy/∂y, ∂sx/∂y + ∂sy/∂x] (…, 3, 12) en (ξ, η) de uno o varios elementos a × b: derivadas de las 8
    funciones serendípitas."""
    dx, de = np.zeros(8), np.zeros(8)
    for n, (p, q) in enumerate(_XI):
        dx[n] = 0.25 * p * (1 + q * eta) * (2 * p * xi + q * eta)
        de[n] = 0.25 * q * (1 + p * xi) * (p * xi + 2 * q * eta)
    dx[4:] = -xi * (1 - eta), 0.5 * (1 - eta * eta), -xi * (1 + eta), -0.5 * (1 - eta * eta)
    de[4:] = -0.5 * (1 - xi * xi), -eta * (1 + xi), 0.5 * (1 - xi * xi), -eta * (1 - xi)
    ra, rb = (1.0 / np.asarray(v, dtype=float)[..., None] for v in (a, b))
    def por(d: np.ndarray, f: slice) -> np.ndarray:              # d·H con H = H₀ + Hₐ/a + H_b/b
        return d @ _H0[f] + (d @ _HA[f]) * ra + (d @ _HB[f]) * rb
    x, y = slice(0, 8), slice(8, 16)
    return np.stack([2 * ra * por(dx, x), 2 * rb * por(de, y), 2 * rb * por(de, x) + 2 * ra * por(dx, y)], axis=-2)


def k_placa(a: Num, b: Num, h: Num, E: Num) -> np.ndarray:
    """Rigidez (…, 12, 12) del elemento DKQ rectangular a × b (x, y), 2×2 puntos de Gauss."""
    Db = _db(h, E)
    K = sum(np.swapaxes(B, -1, -2) @ Db @ B for B in (b_flexion(a, b, xi, eta) for xi in _G for eta in _G))
    return K * (np.asarray(a, dtype=float) * np.asarray(b, dtype=float) / 4)[..., None, None]


def k_viga(L: float, cx: float, cy: float, b: float, h: float, E: float) -> np.ndarray:
    """Rigidez 6×6 de una viga Timoshenko con torsión, en GDL globales [w, ψx, ψy] de sus dos nudos."""
    G = E / (2 * (1 + NU))
    I, A = b * h ** 3 / 12, b * h
    lado, corto = max(b, h), min(b, h)
    J = FACTOR_TORSION_VIGA * lado * corto ** 3 * (1 / 3 - 0.21 * corto / lado * (1 - corto ** 4 / (12 * lado ** 4)))
    phi = 12 * E * I / (K_CORTE * G * A * L ** 2)
    c = E * I / (L ** 3 * (1 + phi))
    kf = c * np.array([[12, 6 * L, -12, 6 * L], [6 * L, (4 + phi) * L ** 2, -6 * L, (2 - phi) * L ** 2],
                       [-12, -6 * L, 12, -6 * L], [6 * L, (2 - phi) * L ** 2, -6 * L, (4 + phi) * L ** 2]])
    kl = np.zeros((6, 6))     # local [w1, s1, t1, w2, s2, t2]: s = pendiente a lo largo, t = pendiente transversal
    idx = [0, 1, 3, 4]
    kl[np.ix_(idx, idx)] = kf
    kt = G * J / L
    kl[2, 2] = kl[5, 5] = kt
    kl[2, 5] = kl[5, 2] = -kt
    R = np.zeros((6, 6))
    for o in (0, 3):
        R[o, o] = 1
        R[o + 1, o + 1], R[o + 1, o + 2] = cx, cy
        R[o + 2, o + 1], R[o + 2, o + 2] = -cy, cx
    return R.T @ kl @ R


@dataclass
class SolucionFEM:
    comp: ComponenteFEM
    u: np.ndarray                     # (n, 3)
    reacciones: np.ndarray            # (n,) tonf, hacia arriba
    activos: np.ndarray               # (n,) bool, resortes comprimidos
    contacto: Dict[str, float]        # zapata → fracción del área en contacto
    iteraciones: int
    f: np.ndarray = field(repr=False, default=None)  # type: ignore[assignment]
    _modelo: "ModeloFEM" = field(repr=False, default=None)  # type: ignore[assignment]
    _fe: Optional[Tuple[np.ndarray, np.ndarray]] = field(repr=False, default=None)
    # región → (nodos, Fz) de su carga vertical en la combinación: en su maestro o en los nudos de su base
    fz_regiones: Dict[str, Tuple[np.ndarray, np.ndarray]] = field(repr=False, default_factory=dict)

    @cached_property
    def externa(self) -> np.ndarray:
        """Fuerza vertical externa por nodo (hacia arriba): reacción del suelo y todas las cargas."""
        return self.reacciones + self.f[0::3]

    @cached_property
    def neta(self) -> np.ndarray:
        """Fuerza vertical externa por nodo sin las de columnas y placas (esas son la carga del elemento): reacción del
        suelo, pesos, relleno y s/c."""
        out = self.externa.copy()
        for nodos, fz in self.fz_regiones.values():
            np.subtract.at(out, nodos, fz)
        return out

    @cached_property
    def presion(self) -> np.ndarray:
        """Presión de contacto por nodo de placa (tonf/m²): la parte de la reacción de su resorte de área entre su área
        tributaria (en el borde de una zapata con viga, sin el resorte de la viga); en nodos de viga, por su ancho."""
        c, m = self.comp, self._modelo
        out = np.zeros(len(c.nodos))
        pl = (c.area_nodo > 0) & (m.k_resorte > 0)
        out[pl] = self.reacciones[pl] * m.k_area[pl] / m.k_resorte[pl] / c.area_nodo[pl]
        mv = (c.area_nodo <= 0) & (c.area_viga_nodo > 0)
        out[mv] = self.reacciones[mv] / c.area_viga_nodo[mv]
        return out

    def corte(self, eje: str, valor: float, rango: Tuple[float, float], lado: int,
              zapata: Optional[int] = None) -> Tuple[float, float]:
        if self._fe is None:
            self._fe = self._modelo.fuerzas_elementos(self.u)
        return self._modelo.corte(self.u, eje, valor, rango, lado, zapata, (self.neta, self.reacciones), self._fe)

    def momentos_elementos(self) -> np.ndarray:
        return self._modelo.momentos_elementos(self.u)

    def momentos_nodales(self) -> np.ndarray:
        return self._modelo.momentos_nodales(self.u)


class ModeloFEM:
    """Rigidez ensamblada de un componente, cargas por caso y solución con contacto."""

    def __init__(self, comp: ComponenteFEM) -> None:
        self.c = comp
        n = len(comp.nodos)
        self.n = n
        el = comp.elems
        self._DP = (3 * el[:, :, None] + np.arange(3)).reshape(-1, 12)            # GDL de cada elemento de placa
        lados = comp.nodos[el[:, 2]] - comp.nodos[el[:, 0]]
        zi = np.array(comp.zapata_elem, dtype=int)
        self._dim = (lados[:, 0], lados[:, 1], *(np.array([v(z) for z in comp.zapatas], dtype=float)[zi] for v in (lambda z: z.h, lambda z: z.E)))
        self._KP = k_placa(*self._dim)
        filas: List[np.ndarray] = [np.repeat(self._DP, 12, axis=1).ravel()]
        cols: List[np.ndarray] = [np.tile(self._DP, (1, 12)).ravel()]
        vals: List[np.ndarray] = [self._KP.ravel()]
        self.ke_viga: List[np.ndarray] = []
        self.dofs_viga: List[np.ndarray] = []
        for i, j, vi in comp.barras:
            v = comp.vigas[vi]
            (xa, ya), (xb, yb) = comp.nodos[i], comp.nodos[j]
            L = math.hypot(xb - xa, yb - ya)
            K = k_viga(L, (xb - xa) / L, (yb - ya) / L, v.ancho, v.h, v.E)
            d = np.array([3 * i, 3 * i + 1, 3 * i + 2, 3 * j, 3 * j + 1, 3 * j + 2])
            self.ke_viga.append(K)
            self.dofs_viga.append(d)
            filas.append(np.repeat(d, 6))
            cols.append(np.tile(d, 6))
            vals.append(K.ravel())
        nd = 3 * n
        self.K = sp.coo_matrix((np.concatenate(vals), (np.concatenate(filas), np.concatenate(cols))), shape=(nd, nd)).tocsr()
        # Resortes de área como SAFE: ks·a·b/4 de cada elemento en sus 4 esquinas (un nodo entre zapatas de distinto ks suma
        # el de cada una)
        self.area_elem = np.abs(np.prod(lados, axis=1))
        ks_e = np.array([comp.zapatas[zi].ks for zi in comp.zapata_elem], dtype=float)
        self.k_area = np.zeros(n)
        np.add.at(self.k_area, el.ravel(), np.repeat(ks_e * self.area_elem / 4, 4))
        # Resorte lineal de la viga por barra fuera de las zapatas: ks·b·L/2 en sus dos extremos y, al giro alrededor de su
        # eje, ks·b³/12·L/2 (el suelo bajo su ancho)
        self.k_linea = np.zeros(n)
        self.k_giro: Dict[int, np.ndarray] = {}
        for (i, j, vi), zb in zip(comp.barras, comp.zapata_barra):
            v = comp.vigas[vi]
            if zb >= 0 or not v.resorte:
                continue
            (xa, ya), (xb, yb) = comp.nodos[i], comp.nodos[j]
            L = math.hypot(xb - xa, yb - ya)
            cx, cy = (xb - xa) / L, (yb - ya) / L
            kt = v.ks * v.ancho ** 3 / 12 * L / 2
            for k in (i, j):
                self.k_linea[k] += v.ks * v.ancho * L / 2
                self.k_giro[k] = self.k_giro.get(k, np.zeros((2, 2))) + kt * np.array([[cy * cy, -cx * cy], [-cx * cy, cx * cx]])
        self.k_resorte = self.k_area + self.k_linea
        self.con_resorte = self.k_resorte > 0
        self.T = self._transformacion()
        self.KT = (self.T.T @ self.K @ self.T).tocsc()
        self._lu: Dict[bytes, object] = {}
        self._f_reg: Dict[str, np.ndarray] = {}

    def _transformacion(self) -> sp.csr_matrix:
        c = self.c
        esclavo: Dict[int, int] = {}
        self.region_nodo = np.full(self.n, -1)          # región a la que está atado cada nodo (−1: libre)
        for ri, (rid, ks) in enumerate(c.esclavos.items()):
            for k in ks:
                esclavo[k] = c.maestro[rid]
            self.region_nodo[ks] = ri
        libres = [k for k in range(self.n) if k not in esclavo]
        col = {k: i for i, k in enumerate(libres)}
        f: List[int] = []
        cc: List[int] = []
        v: List[float] = []
        for k in range(self.n):
            if k in esclavo:
                m = esclavo[k]
                dx, dy = c.nodos[k] - c.nodos[m]
                b = 3 * col[m]
                f += [3 * k, 3 * k, 3 * k, 3 * k + 1, 3 * k + 2]
                cc += [b, b + 1, b + 2, b + 1, b + 2]
                v += [1.0, dx, dy, 1.0, 1.0]
            else:
                b = 3 * col[k]
                f += [3 * k, 3 * k + 1, 3 * k + 2]
                cc += [b, b + 1, b + 2]
                v += [1.0, 1.0, 1.0]
        self.libres = libres
        return sp.csr_matrix((v, (f, cc)), shape=(3 * self.n, 3 * len(libres)))

    # Cargas ----------------------------------------------------------------------------------------------------------
    def _puntos_region(self, r: RegionFEM) -> List[Tuple[int, Dict[str, List[float]]]]:
        """Dónde se aplica la carga de una región: en su maestro o, en una placa con las reacciones de los nudos de su
        base, cada una en su nudo."""
        return self.c.puntos_nodo.get(r.id) or [(self.c.maestro[r.id], r.casos)]

    def cargas_regiones(self, caso: str) -> np.ndarray:
        """Fuerzas de columnas y placas de un caso, en sus puntos de aplicación."""
        cache = self._f_reg
        if caso not in cache:
            f = np.zeros(3 * self.n)
            for r in self.c.regiones:
                for m, casos in self._puntos_region(r):
                    v = casos.get(caso)
                    if not v:
                        continue
                    f[3 * m] += v[2]
                    f[3 * m + 1] += -v[4]
                    f[3 * m + 2] += v[3]
            cache[caso] = f
        return cache[caso]

    def fz_regiones(self, factores: Dict[str, float]) -> Dict[str, Tuple[np.ndarray, np.ndarray]]:
        """Carga vertical de cada columna o placa en una combinación: (nodos, Fz) en sus puntos de aplicación."""
        out: Dict[str, Tuple[np.ndarray, np.ndarray]] = {}
        for r in self.c.regiones:
            puntos = self._puntos_region(r)
            fz = [sum(k * (casos.get(caso) or [0.0] * 3)[2] for caso, k in factores.items()) for _, casos in puntos]
            out[r.id] = (np.array([m for m, _ in puntos], dtype=int), np.array(fz, dtype=float))
        return out

    def cargas_caso(self, caso: str) -> np.ndarray:
        """Vector de cargas de un caso: fuerzas de columnas y placas; pesos y s/c en CM y CV."""
        c = self.c
        f = self.cargas_regiones(caso).copy()
        if caso in ("CM", "CV") and len(c.elems):
            # Por elemento, q·a·b/4 en sus 4 esquinas: peso propio en toda la zapata; relleno y s/c del piso solo en la
            # parte de cada elemento fuera de las huellas de columnas y placas
            zi = np.array(c.zapata_elem, dtype=int)
            q_z = lambda a: np.array([getattr(z, a) for z in c.zapatas], dtype=float)[zi]  # noqa: E731
            libre = 1.0 - c.fraccion_huella
            q = q_z("q_cm") + q_z("q_relleno") * libre if caso == "CM" else q_z("q_cv") * libre
            np.add.at(f, 3 * c.elems.ravel(), -np.repeat(q * self.area_elem / 4, 4))
        if caso == "CM":
            # Viga por barra, q·L/2 en sus dos extremos: fuera de las zapatas γ·b·h; sobre una zapata solo el exceso
            # γ·b·(h − h_z) (el volumen común ya pesa como placa)
            for (i, j, vi), zb in zip(c.barras, c.zapata_barra):
                v = c.vigas[vi]
                q_v = v.q_cm if zb < 0 else v.q_cm * max(0.0, v.h - c.zapatas[zb].h) / v.h
                L = float(np.hypot(*(c.nodos[j] - c.nodos[i])))
                f[3 * i] -= q_v * L / 2
                f[3 * j] -= q_v * L / 2
        return f

    # Solución ---------------------------------------------------------------------------------------------------------
    def resolver(self, f: np.ndarray) -> Tuple[np.ndarray, np.ndarray, int]:
        activo = self.con_resorte.copy()
        fr = self.T.T @ f
        for it in range(1, MAX_ITER + 1):
            if not activo.any():
                raise ErrorVolteo("pierde todo el contacto")
            clave = np.packbits(activo).tobytes()
            lu = self._lu.get(clave)
            if lu is None:
                Kr = (self.KT + (self.T.T @ self._k_resortes(activo) @ self.T)).tocsc()
                try:
                    # Simétrica y definida positiva: orden de grado mínimo de K + Kᵀ sin pivoteo (la mitad que COLAMD)
                    lu = spla.splu(Kr, permc_spec="MMD_AT_PLUS_A", diag_pivot_thresh=0.0, options={"SymmetricMode": True})
                except RuntimeError as e:
                    raise ErrorVolteo(str(e)) from e
                if len(self._lu) > 64:
                    self._lu.clear()
                self._lu[clave] = lu
            ur = lu.solve(fr)  # type: ignore[attr-defined]
            if not np.all(np.isfinite(ur)):
                raise ErrorVolteo("sistema singular")
            u = (self.T @ ur).reshape(-1, 3)
            nuevo = self.con_resorte & (u[:, 0] < 0)
            if (nuevo == activo).all():
                reac = np.where(activo, -self.k_resorte * u[:, 0], 0.0)
                if abs(reac.sum() + f[0::3].sum()) > 1e-6 * max(1.0, abs(f[0::3]).sum()):
                    raise ErrorVolteo("sin equilibrio")
                return u, reac, it
            activo = nuevo
        raise ErrorVolteo("el contacto no converge")

    def _k_resortes(self, activo: np.ndarray) -> sp.csr_matrix:
        f: List[int] = list(3 * np.arange(self.n))
        c: List[int] = list(f)
        v: List[float] = list(np.where(activo, self.k_resorte, 0.0))
        for k, kg in self.k_giro.items():
            if activo[k]:
                for a in range(2):
                    for b in range(2):
                        f.append(3 * k + 1 + a)
                        c.append(3 * k + 1 + b)
                        v.append(float(kg[a, b]))
        return sp.csr_matrix((v, (f, c)), shape=(3 * self.n, 3 * self.n))

    # Fuerzas internas ------------------------------------------------------------------------------------------------
    def _arreglos(self) -> None:
        """Rigideces y GDL de elementos apilados, centros y zapata: para cortes vectorizados."""
        if hasattr(self, "_CP"):
            return
        c = self.c
        self._CP = c.nodos[c.elems].mean(axis=1) if len(c.elems) else np.zeros((0, 2))
        self._ZP = np.array(c.zapata_elem, dtype=int)
        self._EP = c.elems
        self._KV = np.array(self.ke_viga).reshape(-1, 6, 6)
        self._DV = np.array(self.dofs_viga, dtype=int).reshape(-1, 6)
        b = np.array([(i, j) for i, j, _ in c.barras], dtype=int).reshape(-1, 2)
        self._EV = b
        self._CV = (c.nodos[b[:, 0]] + c.nodos[b[:, 1]]) / 2 if len(b) else np.zeros((0, 2))
        # Barras sobre el terreno (fuera de las zapatas): longitud, suma en cada nodo y parte de su resorte
        self._LV = np.hypot(*(c.nodos[b[:, 1]] - c.nodos[b[:, 0]]).T) * (np.array(c.zapata_barra, dtype=int) < 0) if len(b) else np.zeros(0)
        self._LN = np.zeros(self.n)
        np.add.at(self._LN, b.ravel(), np.repeat(self._LV, 2))
        self._frac_linea = np.divide(self.k_linea, self.k_resorte, out=np.zeros(self.n), where=self.k_resorte > 0)
        self._cortes: Dict[tuple, object] = {}
        # Extensión (x, y) de los nodos atados de cada región: qué lado de un corte toca su huella
        nr = len(c.esclavos)
        self._RMIN, self._RMAX = np.full((nr, 2), np.inf), np.full((nr, 2), -np.inf)
        k = np.where(self.region_nodo >= 0)[0]
        np.minimum.at(self._RMIN, self.region_nodo[k], c.nodos[k])
        np.maximum.at(self._RMAX, self.region_nodo[k], c.nodos[k])

    def fuerzas_elementos(self, u: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
        """Fuerzas nodales K·u de cada elemento de placa (m, 12) y de viga (nb, 6)."""
        self._arreglos()
        uf = u.ravel()
        fp = np.einsum("mij,mj->mi", self._KP, uf[self._DP]) if len(self._DP) else np.zeros((0, 12))
        fv = np.einsum("mij,mj->mi", self._KV, uf[self._DV]) if len(self._DV) else np.zeros((0, 6))
        return fp, fv

    def corte(self, u: np.ndarray, eje: str, valor: float, rango: Tuple[float, float], lado: int,
              zapata: Optional[int] = None, externas: Optional[Tuple[np.ndarray, np.ndarray]] = None,
              fe: Optional[Tuple[np.ndarray, np.ndarray]] = None) -> Tuple[float, float]:
        """(M, V) de la sección en la línea ``eje = valor`` (x o y), a lo ancho de ``rango``, por las fuerzas nodales
        de los elementos del lado ``lado`` (±1), como los cortes de SAFE. M positivo = tracción inferior; V = fuerza
        vertical que el resto ejerce sobre ese lado. ``externas``: fuerza vertical externa por nodo sin la de columnas y
        placas (resortes + cargas de área) y reacción de los resortes; la de los nodos de la línea se reparte según el área
        tributaria de cada lado: en el borde de la zapata V = 0 y con malla despareja V es el del cuerpo libre.

        En la cara de una región rígida (columna o placa) la carga entra a los nodos de la línea por la restricción, no
        por un elemento, y los elementos bajo la huella no se deforman: el lado de la región no da la sección. En esos
        nodos se toma el cuerpo libre del otro lado (el volado), como SAFE antes o después de la zona rígida: el mismo M
        y la fuerza opuesta."""
        g = self._geometria_corte(eje, valor, rango, lado, zapata)
        if g is None:
            return 0.0, 0.0
        idx, s_ext, s_viga, (ip, wpv, wpm), (iv, wvv, wvm) = g
        fp, fv = fe if fe is not None else self.fuerzas_elementos(u)
        fp, fv = fp.ravel()[ip], fv.ravel()[iv]
        V = float(fp @ wpv + fv @ wvv) + (float(externas[0][idx] @ s_ext + externas[1][idx] @ s_viga) if externas is not None else 0.0)
        return float(fp @ wpm + fv @ wvm), V

    def _geometria_corte(self, eje: str, valor: float, rango: Tuple[float, float], lado: int, zapata: Optional[int]
                         ) -> Optional[Tuple[np.ndarray, np.ndarray, np.ndarray, Tuple[np.ndarray, ...], Tuple[np.ndarray, ...]]]:
        """Qué fuerzas nodales de qué elementos suman V y M en un corte, con su signo (no depende de la solución: se
        guarda por línea). V = Σ Fw − parte·externas y M = −lado·Σ Fψ en los nodos de la línea con los elementos de ``lado``;
        en los atados a una región que solo se extiende hacia ``lado``, con los del otro lado y signo opuesto."""
        self._arreglos()
        clave = (eje, round(valor, 9), round(rango[0], 9), round(rango[1], 9), lado, zapata)
        if clave in self._cortes:
            return self._cortes[clave]
        c = self.c
        ax, ot = (0, 1) if eje == "x" else (1, 0)
        tol = 1e-6
        en_linea = (np.abs(c.nodos[:, ax] - valor) < tol) & (c.nodos[:, ot] >= rango[0] - tol) & (c.nodos[:, ot] <= rango[1] + tol)
        en_linea[list(c.maestro.values())] = False       # el maestro no tiene elementos: su carga llega por la restricción
        idx = np.where(en_linea)[0]
        g = None
        if len(idx):
            r = self.region_nodo[idx]
            con = r >= 0
            cambia = np.zeros(len(idx), dtype=bool)
            mas, menos = self._RMAX[r[con], ax] > valor + tol, self._RMIN[r[con], ax] < valor - tol
            cambia[con] = (mas & ~menos) if lado > 0 else (menos & ~mas)
            placas: List[Tuple[np.ndarray, np.ndarray, np.ndarray]] = []
            vigas: List[Tuple[np.ndarray, np.ndarray, np.ndarray]] = []
            s_ext, s_viga = np.zeros(len(idx)), np.zeros(len(idx))
            for lado_e, de, sv, sm in ((lado, ~cambia, 1.0, -float(lado)), (-lado, cambia, -1.0, float(lado))):
                nodos = idx[de]
                if not len(nodos):
                    continue
                en = np.zeros(self.n, dtype=bool)
                en[nodos] = True
                area, barra = self._parte_lado(ax, valor, lado_e, zapata)
                s_ext[de], s_viga[de] = -sv * area[nodos], -sv * (barra - area)[nodos] * self._frac_linea[nodos]
                for C, EN, Z, out in ((self._CP, self._EP, self._ZP, placas), (self._CV, self._EV, None, vigas)):
                    m = ((C[:, ax] - valor) * lado_e > 0) & (C[:, ot] >= rango[0] - tol) & (C[:, ot] <= rango[1] + tol) & en[EN].any(axis=1)
                    if Z is not None and zapata is not None:
                        m &= Z == zapata
                    e = np.where(m)[0]
                    j = np.arange(3 * EN.shape[1])
                    sel = en[EN[e][:, j // 3]]
                    wv, wm = sv * (sel & (j % 3 == 0)), sm * (sel & (j % 3 == 1 + ax))
                    k = (wv != 0) | (wm != 0)
                    out.append(((e[:, None] * len(j) + j)[k], wv[k], wm[k]))
            junta = lambda ps: tuple(np.concatenate([p[i] for p in ps]) if ps else np.zeros(0, int if i == 0 else float)  # noqa: E731
                                     for i in range(3))
            g = (idx, s_ext, s_viga, junta(placas), junta(vigas))
        self._cortes[clave] = g
        return g

    def _parte_lado(self, ax: int, valor: float, lado: int, zapata: Optional[int]) -> Tuple[np.ndarray, np.ndarray]:
        """Parte de la carga de cada nodo que cae en ``lado`` de la línea: por el área de sus elementos de placa y, en sus
        barras sobre el terreno, por su longitud (la mitad de una barra que corre por la línea)."""
        c = self.c
        A, L = np.zeros(self.n), np.zeros(self.n)
        e = (self._CP[:, ax] - valor) * lado > 0
        if zapata is not None:
            e &= self._ZP == zapata
        np.add.at(A, self._EP[e].ravel(), np.repeat(self.area_elem[e] / 4, 4))
        d = (self._CV[:, ax] - valor) * lado
        np.add.at(L, self._EV.ravel(), np.repeat(self._LV * np.where(np.abs(d) < 1e-9, 0.5, d > 0), 2))
        placa = np.zeros(self.n)
        np.add.at(placa, self._EP.ravel(), np.repeat(self.area_elem / 4, 4))
        barra = np.divide(L, self._LN, out=np.full(self.n, 0.5), where=self._LN > 0)
        return np.where(placa > 0, A / np.where(placa > 0, placa, 1.0), barra), barra

    def momentos_elementos(self, u: np.ndarray) -> np.ndarray:
        """[Mx, My, Mxy] en el centro de cada elemento (tonf·m/m): la media de sus cuatro puntos de Gauss."""
        return self.momentos_nodales(u).mean(axis=1)

    def momentos_nodales(self, u: np.ndarray) -> np.ndarray:
        """[Mx, My, Mxy] en las 4 esquinas de cada elemento, en el orden de sus nodos: (m, 4, 3) tonf·m/m."""
        if not hasattr(self, "_DBN"):
            self._DBN = _db_esquinas(*self._dim)
        return np.einsum("mkij,mj->mki", self._DBN, u.ravel()[self._DP])


def _db_esquinas(a: Num, b: Num, h: Num, E: Num) -> np.ndarray:
    """D·B en las 4 esquinas en el orden de los nodos del elemento, extrapolado bilinealmente desde los 2×2 puntos de
    Gauss como SAFE (la esquina está en ±√3 de las coordenadas de esos puntos): (…, 4, 3, 12). Su media es el centro."""
    Db, r = _db(h, E), math.sqrt(3.0)
    gauss = [(xi, eta, Db @ b_flexion(a, b, xi, eta)) for xi in _G for eta in _G]
    return np.stack([sum((1 + r * p * np.sign(xi)) * (1 + r * q * np.sign(eta)) / 4 * M for xi, eta, M in gauss)
                     for p, q in _XI], axis=-3)


def analizar_componente(comp: ComponenteFEM, factores: Dict[str, float], modelo: Optional[ModeloFEM] = None,
                        cargas: Optional[Dict[str, np.ndarray]] = None) -> SolucionFEM:
    """Solución de una combinación (``factores``: caso → factor)."""
    m = modelo or ModeloFEM(comp)
    f = np.zeros(3 * m.n)
    for caso, k in factores.items():
        fc = cargas[caso] if cargas and caso in cargas else m.cargas_caso(caso)
        f += k * fc
    u, reac, it = m.resolver(f)
    contacto: Dict[str, float] = {}
    act = reac > 0
    for zi, z in enumerate(comp.zapatas):
        sel = comp.zapata_nodo == zi
        A = comp.area_nodo[sel].sum()
        contacto[z.id] = float(comp.area_nodo[sel & act].sum() / A) if A > 0 else 0.0
    return SolucionFEM(comp, u, reac, act, contacto, it, f, m, fz_regiones=m.fz_regiones(factores))
