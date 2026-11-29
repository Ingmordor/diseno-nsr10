# -*- coding: utf-8 -*-
"""FEM de la cimentación (como SAFE): placa gruesa, vigas, regiones rígidas y resortes solo a compresión.

GDL por nodo ``[w, ψx, ψy]``: w hacia arriba, ψx ≈ ∂w/∂x, ψy ≈ ∂w/∂y (giros de la normal). Un momento Mx (alrededor
de +X) trabaja con ψy y uno My (alrededor de +Y) con −ψx.

- Placa: Mindlin MITC4 rectangular (Bathe-Dvorkin): flexión con 2×2 puntos de Gauss y corte transversal interpolado
  desde los puntos medios de los lados, sin bloqueo por corte en zapatas delgadas ni gruesas. k = 5/6, ν = 0.2.
- Viga de cimentación: Timoshenko de 2 nudos en el plano (w y giro de flexión) más torsión de Saint-Venant.
- Columnas y placas: región rígida, los nodos de su huella atados a un nudo maestro (matriz de transformación T).
- Resortes Winkler ks·área tributaria (placa) y ks·b·longitud tributaria (viga fuera de las zapatas). Cada
  combinación se resuelve aparte: los resortes en tracción se retiran y se vuelve a resolver hasta que el conjunto
  comprimido no cambie (no lineal: no hay superposición entre combinaciones).
- Momentos: positivo = tracción inferior (convención del proyecto).
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Dict, List, Optional, Tuple

import numpy as np
import scipy.sparse as sp
import scipy.sparse.linalg as spla

from .malla import ComponenteFEM

NU = 0.2
K_CORTE = 5.0 / 6.0
MAX_ITER = 40


class ErrorVolteo(RuntimeError):
    """La zapata (o el grupo) pierde todo el contacto: no hay equilibrio con resortes de compresión."""


_G = (-1 / math.sqrt(3), 1 / math.sqrt(3))
_XI = ((-1, -1), (1, -1), (1, 1), (-1, 1))


@lru_cache(maxsize=256)
def k_placa(a: float, b: float, h: float, E: float) -> np.ndarray:
    """Rigidez 12×12 de un elemento MITC4 rectangular a × b (x, y)."""
    D = E * h ** 3 / (12 * (1 - NU ** 2))
    Db = D * np.array([[1, NU, 0], [NU, 1, 0], [0, 0, (1 - NU) / 2]])
    Ds = K_CORTE * E / (2 * (1 + NU)) * h
    K = np.zeros((12, 12))
    for xi in _G:
        for eta in _G:
            Bb, Bs = b_flexion(a, b, xi, eta), b_corte(a, b, xi, eta)
            K += (Bb.T @ Db @ Bb + Ds * Bs.T @ Bs) * a * b / 4
    return K


def b_flexion(a: float, b: float, xi: float, eta: float) -> np.ndarray:
    """κ = [∂ψx/∂x, ∂ψy/∂y, ∂ψx/∂y + ∂ψy/∂x]."""
    B = np.zeros((3, 12))
    for i, (xa, ya) in enumerate(_XI):
        nx = xa * (1 + eta * ya) / 4 * 2 / a
        ny = ya * (1 + xi * xa) / 4 * 2 / b
        B[0, 3 * i + 1], B[1, 3 * i + 2] = nx, ny
        B[2, 3 * i + 1], B[2, 3 * i + 2] = ny, nx
    return B


def b_corte(a: float, b: float, xi: float, eta: float) -> np.ndarray:
    """γ = [∂w/∂x − ψx, ∂w/∂y − ψy] interpolado desde los puntos medios de los lados (MITC4)."""
    def fila_x(n1: int, n2: int) -> np.ndarray:   # lado de n1 a n2 a lo largo de x
        r = np.zeros(12)
        r[3 * n1], r[3 * n2] = -1 / a, 1 / a
        r[3 * n1 + 1] = r[3 * n2 + 1] = -0.5
        return r

    def fila_y(n1: int, n2: int) -> np.ndarray:
        r = np.zeros(12)
        r[3 * n1], r[3 * n2] = -1 / b, 1 / b
        r[3 * n1 + 2] = r[3 * n2 + 2] = -0.5
        return r
    gx = (1 - eta) / 2 * fila_x(0, 1) + (1 + eta) / 2 * fila_x(3, 2)
    gy = (1 - xi) / 2 * fila_y(0, 3) + (1 + xi) / 2 * fila_y(1, 2)
    return np.vstack([gx, gy])


def k_viga(L: float, cx: float, cy: float, b: float, h: float, E: float) -> np.ndarray:
    """Rigidez 6×6 de una viga Timoshenko con torsión, en GDL globales [w, ψx, ψy] de sus dos nudos."""
    G = E / (2 * (1 + NU))
    I, A = b * h ** 3 / 12, b * h
    lado, corto = max(b, h), min(b, h)
    J = lado * corto ** 3 * (1 / 3 - 0.21 * corto / lado * (1 - corto ** 4 / (12 * lado ** 4)))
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

    @property
    def presion(self) -> np.ndarray:
        """Presión de contacto por nodo de placa (tonf/m²); en nodos de viga, por el ancho de la viga."""
        c = self.comp
        out = np.zeros(len(c.nodos))
        m = c.area_nodo > 0
        out[m] = self.reacciones[m] / c.area_nodo[m]
        mv = (~m) & (c.largo_viga_nodo > 0)
        out[mv] = self.reacciones[mv] / (c.largo_viga_nodo[mv] * c.ancho_viga_nodo[mv])
        return out

    def corte(self, eje: str, valor: float, rango: Tuple[float, float], lado: int,
              zapata: Optional[int] = None) -> Tuple[float, float]:
        if self._fe is None:
            self._fe = self._modelo.fuerzas_elementos(self.u)
        return self._modelo.corte(self.u, eje, valor, rango, lado, zapata, self.reacciones + self.f[0::3], self._fe)

    def momentos_elementos(self) -> np.ndarray:
        return self._modelo.momentos_elementos(self.u)


class ModeloFEM:
    """Rigidez ensamblada de un componente, cargas por caso y solución con contacto."""

    def __init__(self, comp: ComponenteFEM) -> None:
        self.c = comp
        n = len(comp.nodos)
        self.n = n
        filas: List[np.ndarray] = []
        cols: List[np.ndarray] = []
        vals: List[np.ndarray] = []
        self.ke_placa: List[np.ndarray] = []
        self.dofs_placa: List[np.ndarray] = []
        for e, zi in zip(comp.elems, comp.zapata_elem):
            z = comp.zapatas[zi]
            (xa, ya), (xb, yb) = comp.nodos[e[0]], comp.nodos[e[2]]
            K = k_placa(round(xb - xa, 9), round(yb - ya, 9), z.h, z.E)
            d = (3 * e[:, None] + np.arange(3)).ravel()
            self.ke_placa.append(K)
            self.dofs_placa.append(d)
            filas.append(np.repeat(d, 12))
            cols.append(np.tile(d, 12))
            vals.append(K.ravel())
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
        self.K = sp.coo_matrix((np.concatenate(vals) if vals else np.zeros(0),
                                (np.concatenate(filas) if filas else np.zeros(0, int),
                                 np.concatenate(cols) if cols else np.zeros(0, int))), shape=(nd, nd)).tocsr()
        # Resortes: rigidez por nodo
        ks_nodo = np.zeros(n)
        for e, zi in zip(comp.elems, comp.zapata_elem):
            ks_nodo[e] = comp.zapatas[zi].ks
        for i, j, vi in comp.barras:
            for k in (i, j):
                if comp.largo_viga_nodo[k] > 0:
                    ks_nodo[k] = comp.vigas[vi].ks
        self.k_resorte = ks_nodo * (comp.area_nodo + comp.largo_viga_nodo * comp.ancho_viga_nodo)
        self.con_resorte = self.k_resorte > 0
        # Giro alrededor del eje de la viga fuera de las zapatas: el suelo bajo su ancho lo resiste (ks·b³/12 por m)
        self.k_giro: Dict[int, np.ndarray] = {}
        for i, j, vi in comp.barras:
            (xa, ya), (xb, yb) = comp.nodos[i], comp.nodos[j]
            L = math.hypot(xb - xa, yb - ya)
            cx, cy = (xb - xa) / L, (yb - ya) / L
            for k in (i, j):
                if comp.largo_viga_nodo[k] > 0:
                    kt = comp.vigas[vi].ks * comp.ancho_viga_nodo[k] ** 3 / 12 * L / 2
                    self.k_giro[k] = self.k_giro.get(k, np.zeros((2, 2))) + kt * np.array([[cy * cy, -cx * cy], [-cx * cy, cx * cx]])
        self.T = self._transformacion()
        self.KT = (self.T.T @ self.K @ self.T).tocsc()
        self._lu: Dict[bytes, object] = {}

    def _transformacion(self) -> sp.csr_matrix:
        c = self.c
        esclavo: Dict[int, int] = {}
        for rid, ks in c.esclavos.items():
            for k in ks:
                esclavo[k] = c.maestro[rid]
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
    def cargas_caso(self, caso: str) -> np.ndarray:
        """Vector de cargas de un caso: fuerzas de columnas y placas en su maestro; pesos y s/c en CM y CV."""
        c = self.c
        f = np.zeros(3 * self.n)
        for r in c.regiones:
            v = r.casos.get(caso)
            if not v:
                continue
            m = c.maestro[r.id]
            f[3 * m] += v[2]
            f[3 * m + 1] += -v[4]
            f[3 * m + 2] += v[3]
        if caso in ("CM", "CV"):
            bajo_huella = np.zeros(self.n, dtype=bool)
            for ks in c.esclavos.values():
                bajo_huella[ks] = True
            for k in range(self.n):
                if c.area_nodo[k] > 0 and c.zapata_nodo[k] >= 0:
                    z = c.zapatas[c.zapata_nodo[k]]
                    q = (z.q_cm + (0.0 if bajo_huella[k] else z.q_relleno)) if caso == "CM" else (0.0 if bajo_huella[k] else z.q_cv)
                    f[3 * k] -= q * c.area_nodo[k]
            if caso == "CM":
                for i, j, vi in c.barras:
                    L = float(np.hypot(*(c.nodos[j] - c.nodos[i])))
                    for k in (i, j):
                        if c.zapata_nodo[k] < 0:   # el tramo sobre la zapata ya pesa como placa
                            f[3 * k] -= c.vigas[vi].q_cm * L / 2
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
                    lu = spla.splu(Kr)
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
        if hasattr(self, "_KP"):
            return
        c = self.c
        self._KP = np.array(self.ke_placa).reshape(-1, 12, 12)
        self._DP = np.array(self.dofs_placa, dtype=int).reshape(-1, 12)
        self._CP = c.nodos[c.elems].mean(axis=1) if len(c.elems) else np.zeros((0, 2))
        self._ZP = np.array(c.zapata_elem, dtype=int)
        self._EP = c.elems
        self._KV = np.array(self.ke_viga).reshape(-1, 6, 6)
        self._DV = np.array(self.dofs_viga, dtype=int).reshape(-1, 6)
        b = np.array([(i, j) for i, j, _ in c.barras], dtype=int).reshape(-1, 2)
        self._EV = b
        self._CV = (c.nodos[b[:, 0]] + c.nodos[b[:, 1]]) / 2 if len(b) else np.zeros((0, 2))

    def fuerzas_elementos(self, u: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
        """Fuerzas nodales K·u de cada elemento de placa (m, 12) y de viga (nb, 6)."""
        self._arreglos()
        uf = u.ravel()
        fp = np.einsum("mij,mj->mi", self._KP, uf[self._DP]) if len(self._DP) else np.zeros((0, 12))
        fv = np.einsum("mij,mj->mi", self._KV, uf[self._DV]) if len(self._DV) else np.zeros((0, 6))
        return fp, fv

    def corte(self, u: np.ndarray, eje: str, valor: float, rango: Tuple[float, float], lado: int,
              zapata: Optional[int] = None, externas: Optional[np.ndarray] = None,
              fe: Optional[Tuple[np.ndarray, np.ndarray]] = None) -> Tuple[float, float]:
        """(M, V) de la sección en la línea ``eje = valor`` (x o y), a lo ancho de ``rango``, por las fuerzas nodales
        de los elementos del lado ``lado`` (±1), como los cortes de SAFE. M positivo = tracción inferior; V = fuerza
        vertical que el resto ejerce sobre ese lado. ``externas``: fuerza vertical externa por nodo (resortes + cargas);
        la mitad de la de los nodos de la línea pertenece a cada lado."""
        self._arreglos()
        c = self.c
        ax, ot = (0, 1) if eje == "x" else (1, 0)
        tol = 1e-6
        en_linea = (np.abs(c.nodos[:, ax] - valor) < tol) & (c.nodos[:, ot] >= rango[0] - tol) & (c.nodos[:, ot] <= rango[1] + tol)
        idx = np.where(en_linea)[0]
        if not len(idx):
            return 0.0, 0.0
        fp, fv = fe if fe is not None else self.fuerzas_elementos(u)
        F = np.zeros(3 * self.n)
        if len(self._EP):
            m = ((self._CP[:, ax] - valor) * lado > 0) & (self._CP[:, ot] >= rango[0] - tol) & (self._CP[:, ot] <= rango[1] + tol)                 & en_linea[self._EP].any(axis=1)
            if zapata is not None:
                m &= self._ZP == zapata
            np.add.at(F, self._DP[m].ravel(), fp[m].ravel())
        if len(self._EV):
            m = ((self._CV[:, ax] - valor) * lado > 0) & (self._CV[:, ot] >= rango[0] - tol) & (self._CV[:, ot] <= rango[1] + tol)                 & en_linea[self._EV].any(axis=1)
            np.add.at(F, self._DV[m].ravel(), fv[m].ravel())
        V = float(F[3 * idx].sum()) - (0.5 * float(externas[idx].sum()) if externas is not None else 0.0)
        if eje == "x":
            M = lado * float(-F[3 * idx + 1].sum())
        else:
            M = -lado * float(F[3 * idx + 2].sum())
        return M, V

    def momentos_elementos(self, u: np.ndarray) -> np.ndarray:
        """[Mx, My, Mxy] en el centro de cada elemento (tonf·m/m)."""
        self._arreglos()
        c = self.c
        if not len(c.elems):
            return np.zeros((0, 3))
        if not hasattr(self, "_DBC"):
            self._DBC = np.array([_db_bc(round(c.nodos[e[2], 0] - c.nodos[e[0], 0], 9), round(c.nodos[e[2], 1] - c.nodos[e[0], 1], 9),
                                         c.zapatas[zi].h, c.zapatas[zi].E) for e, zi in zip(c.elems, c.zapata_elem)])
        return np.einsum("mij,mj->mi", self._DBC, u.ravel()[self._DP])


@lru_cache(maxsize=256)
def _db_bc(a: float, b: float, h: float, E: float) -> np.ndarray:
    D = E * h ** 3 / (12 * (1 - NU ** 2))
    return D * np.array([[1, NU, 0], [NU, 1, 0], [0, 0, (1 - NU) / 2]]) @ b_flexion(a, b, 0.0, 0.0)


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
    return SolucionFEM(comp, u, reac, act, contacto, it, f, m)
