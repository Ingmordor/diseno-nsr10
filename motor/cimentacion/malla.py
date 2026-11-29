# -*- coding: utf-8 -*-
"""Malla de la cimentación por componente conectado.

Un componente es un grupo de zapatas que se tocan o que une una viga de cimentación, con sus columnas y placas. Cada
componente se malla con una rejilla ortogonal cuyas líneas pasan por los bordes de las zapatas, las caras de columnas
y placas, sus secciones críticas (a d y a d/2 de las caras) y los ejes de las vigas; los intervalos se subdividen hasta
el tamaño pedido. Así las secciones de diseño caen sobre líneas de malla y los cortes se integran sin interpolar.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np

P2 = Tuple[float, float]
Caja = Tuple[float, float, float, float]
TOL = 1e-6


@dataclass
class ZapataFEM:
    id: str
    caja: Caja
    h: float                 # m
    ks: float                # tonf/m³
    E: float                 # tonf/m²
    q_cm: float = 0.0        # tonf/m², peso propio (CM) en toda la zapata
    q_relleno: float = 0.0   # tonf/m², relleno (CM) fuera de las huellas
    q_cv: float = 0.0        # tonf/m², s/c del piso (CV) fuera de las huellas
    d: float = 0.0           # m, peralte efectivo (para las líneas de las secciones críticas)


@dataclass
class VigaFEM:
    id: str
    a: P2
    b: P2
    ancho: float             # m
    h: float                 # m
    ks: float
    E: float
    resorte: bool = True
    q_cm: float = 0.0        # tonf/m, peso propio


@dataclass
class RegionFEM:
    """Columna o placa: región rígida sobre su huella, cargada en su centroide."""
    id: str
    tipo: str
    piezas: List[List[P2]]
    cx: float
    cy: float
    casos: Dict[str, List[float]] = field(default_factory=dict)   # [Fx, Fy, Fz, Mx, My, Mz]

    def caja(self) -> Caja:
        xs = [p[0] for pz in self.piezas for p in pz]
        ys = [p[1] for pz in self.piezas for p in pz]
        return min(xs), min(ys), max(xs), max(ys)

    def contiene(self, x: float, y: float, tol: float = 1e-4) -> bool:
        return any(_en_poligono(x, y, pz, tol) for pz in self.piezas)


def _en_poligono(x: float, y: float, pol: Sequence[P2], tol: float) -> bool:
    """Polígono convexo (en cualquier sentido), con tolerancia en los bordes."""
    n, signo = len(pol), 0
    for i in range(n):
        (x1, y1), (x2, y2) = pol[i], pol[(i + 1) % n]
        L = math.hypot(x2 - x1, y2 - y1) or 1.0
        c = ((x2 - x1) * (y - y1) - (y2 - y1) * (x - x1)) / L
        if abs(c) <= tol:
            continue
        s = 1 if c > 0 else -1
        if signo and s != signo:
            return False
        signo = s
    return True


def _dentro(c: Caja, x: float, y: float, tol: float = TOL) -> bool:
    return c[0] - tol <= x <= c[2] + tol and c[1] - tol <= y <= c[3] + tol


@dataclass
class ComponenteFEM:
    zapatas: List[ZapataFEM]
    vigas: List[VigaFEM]
    regiones: List[RegionFEM]
    nodos: np.ndarray                   # (n, 2) incluye maestros de las regiones al final
    elems: np.ndarray                   # (m, 4) placa, nodos en sentido antihorario desde (x0, y0)
    zapata_elem: List[int]              # índice de zapata de cada elemento
    barras: List[Tuple[int, int, int]]  # (nodo i, nodo j, índice de viga)
    area_nodo: np.ndarray               # m², área tributaria de placa por nodo
    largo_viga_nodo: np.ndarray         # m, longitud tributaria de viga (solo fuera de zapatas) por nodo
    ancho_viga_nodo: np.ndarray         # m, ancho de la viga en esos nodos
    zapata_nodo: np.ndarray             # índice de zapata del nodo (−1: nodo solo de viga o maestro)
    maestro: Dict[str, int]             # región → nodo maestro
    esclavos: Dict[str, List[int]]      # región → nodos atados
    lineas_x: List[float]
    lineas_y: List[float]


def _lineas(valores: List[float], lo: float, hi: float, tam: float) -> List[float]:
    vs = sorted(v for v in valores if lo - TOL <= v <= hi + TOL)
    uni: List[float] = []
    for v in vs:
        if not uni or v - uni[-1] > 0.01:
            uni.append(v)
    out: List[float] = [uni[0]]
    for a, b in zip(uni, uni[1:]):
        n = max(1, math.ceil((b - a) / tam - 1e-9))
        out += [a + (b - a) * k / n for k in range(1, n + 1)]
    return out


class _Uniones:
    def __init__(self, n: int) -> None:
        self.p = list(range(n))

    def raiz(self, i: int) -> int:
        while self.p[i] != i:
            self.p[i] = self.p[self.p[i]]
            i = self.p[i]
        return i

    def unir(self, a: int, b: int) -> None:
        self.p[self.raiz(a)] = self.raiz(b)


def mallar(zapatas: List[ZapataFEM], vigas: List[VigaFEM], regiones: List[RegionFEM], tam: float = 0.25
           ) -> Tuple[List[ComponenteFEM], List[str]]:
    """Componentes mallados y regiones que no apoyan en ninguna zapata ni viga («sin zapata»)."""
    nz, nv = len(zapatas), len(vigas)
    u = _Uniones(nz + nv + len(regiones))
    toca = lambda a, b: a[0] <= b[2] + 1e-3 and b[0] <= a[2] + 1e-3 and a[1] <= b[3] + 1e-3 and b[1] <= a[3] + 1e-3  # noqa: E731
    for i in range(nz):
        for j in range(i + 1, nz):
            if toca(zapatas[i].caja, zapatas[j].caja):
                u.unir(i, j)
    for r_i, r in enumerate(regiones):
        for i, z in enumerate(zapatas):
            if _dentro(z.caja, r.cx, r.cy, 1e-3):
                u.unir(nz + nv + r_i, i)
    for v_i, v in enumerate(vigas):
        for r_i, r in enumerate(regiones):
            if any(r.contiene(*p, tol=1e-3) for p in (v.a, v.b)):
                u.unir(nz + v_i, nz + nv + r_i)
        for i, z in enumerate(zapatas):
            if any(_dentro(z.caja, *p) for p in (v.a, v.b)):
                u.unir(nz + v_i, i)
    grupos: Dict[int, Tuple[List[int], List[int], List[int]]] = {}
    for i in range(nz):
        grupos.setdefault(u.raiz(i), ([], [], []))[0].append(i)
    for i in range(nv):
        grupos.setdefault(u.raiz(nz + i), ([], [], []))[1].append(i)
    sueltas: List[str] = []
    for i, r in enumerate(regiones):
        g = grupos.get(u.raiz(nz + nv + i))
        if g is None:
            sueltas.append(r.id)
        else:
            g[2].append(i)
    comps = [_mallar_componente([zapatas[i] for i in zs], [vigas[i] for i in vs], [regiones[i] for i in rs], tam)
             for zs, vs, rs in grupos.values() if zs or vs]
    return comps, sueltas


def _mallar_componente(zs: List[ZapataFEM], vs: List[VigaFEM], rs: List[RegionFEM], tam: float) -> ComponenteFEM:
    xs: List[float] = []
    ys: List[float] = []
    for z in zs:
        xs += [z.caja[0], z.caja[2]]
        ys += [z.caja[1], z.caja[3]]
        tam = min(tam, max(0.10, min(z.caja[2] - z.caja[0], z.caja[3] - z.caja[1]) / 8))
    for r in rs:
        c = r.caja()
        z = next((z for z in zs if _dentro(z.caja, r.cx, r.cy, 1e-3)), None)
        offs = [0.0] + ([z.d / 2, z.d] if z and z.d > 0 else [])
        for o in offs:
            xs += [c[0] - o, c[2] + o]
            ys += [c[1] - o, c[3] + o]
        xs.append(r.cx)
        ys.append(r.cy)
    for v in vs:
        if abs(v.a[0] - v.b[0]) < 1e-6:
            xs.append(v.a[0])
        if abs(v.a[1] - v.b[1]) < 1e-6:
            ys.append(v.a[1])
    if zs:
        x0, y0 = min(z.caja[0] for z in zs), min(z.caja[1] for z in zs)
        x1, y1 = max(z.caja[2] for z in zs), max(z.caja[3] for z in zs)
        lx, ly = _lineas(xs, x0, x1, tam), _lineas(ys, y0, y1, tam)
    else:
        lx, ly = [], []
    # Celdas activas: centro dentro de alguna zapata
    id_nodo: Dict[Tuple[int, int], int] = {}
    nodos: List[P2] = []
    elems: List[List[int]] = []
    zap_elem: List[int] = []

    def nodo(i: int, j: int) -> int:
        k = id_nodo.get((i, j))
        if k is None:
            k = id_nodo[(i, j)] = len(nodos)
            nodos.append((lx[i], ly[j]))
        return k

    for i in range(len(lx) - 1):
        for j in range(len(ly) - 1):
            xc, yc = (lx[i] + lx[i + 1]) / 2, (ly[j] + ly[j + 1]) / 2
            zi = next((k for k, z in enumerate(zs) if _dentro(z.caja, xc, yc, 0.0)), -1)
            if zi < 0:
                continue
            elems.append([nodo(i, j), nodo(i + 1, j), nodo(i + 1, j + 1), nodo(i, j + 1)])
            zap_elem.append(zi)
    n_placa = len(nodos)
    # Vigas: estaciones en los cruces con la rejilla y cada `tam`; dentro de una zapata se usan los nodos de placa
    barras: List[Tuple[int, int, int]] = []
    largo_extra: Dict[int, float] = {}
    ancho_extra: Dict[int, float] = {}
    pn = np.array(nodos) if nodos else np.zeros((0, 2))
    for vi, v in enumerate(vs):
        L = math.hypot(v.b[0] - v.a[0], v.b[1] - v.a[1])
        if L < 1e-6:
            continue
        ux, uy = (v.b[0] - v.a[0]) / L, (v.b[1] - v.a[1]) / L
        ts = {0.0, 1.0}
        for gx in lx:
            if abs(ux) > 1e-9:
                ts.add((gx - v.a[0]) / (ux * L))
        for gy in ly:
            if abs(uy) > 1e-9:
                ts.add((gy - v.a[1]) / (uy * L))
        ts = sorted(t for t in ts if -TOL <= t <= 1 + TOL)
        finos: List[float] = [ts[0]]
        for a, b in zip(ts, ts[1:]):
            if (b - a) * L < 0.01:
                continue
            n = max(1, math.ceil((b - a) * L / tam - 1e-9))
            finos += [a + (b - a) * k / n for k in range(1, n + 1)]
        ids: List[int] = []
        for t in finos:
            x, y = v.a[0] + ux * L * t, v.a[1] + uy * L * t
            en_zap = any(_dentro(z.caja, x, y, 1e-6) for z in zs)
            if en_zap and len(pn):
                k = int(np.argmin((pn[:, 0] - x) ** 2 + (pn[:, 1] - y) ** 2))
            else:
                k = len(nodos)
                nodos.append((x, y))
            if not ids or ids[-1] != k:
                ids.append(k)
        for a, b in zip(ids, ids[1:]):
            barras.append((a, b, vi))
            if v.resorte:
                lab = math.hypot(nodos[b][0] - nodos[a][0], nodos[b][1] - nodos[a][1])
                for k in (a, b):
                    if k >= n_placa:
                        largo_extra[k] = largo_extra.get(k, 0.0) + lab / 2
                        ancho_extra[k] = v.ancho
    # Regiones rígidas: maestro al final, esclavos = nodos dentro de la huella (o el más cercano)
    maestro: Dict[str, int] = {}
    esclavos: Dict[str, List[int]] = {}
    for r in rs:
        dentro = [k for k, (x, y) in enumerate(nodos) if r.contiene(x, y)]
        if not dentro and nodos:
            dentro = [int(np.argmin([(x - r.cx) ** 2 + (y - r.cy) ** 2 for x, y in nodos]))]
        maestro[r.id] = len(nodos)
        nodos.append((r.cx, r.cy))
        esclavos[r.id] = dentro
    n = len(nodos)
    area = np.zeros(n)
    zap_nodo = np.full(n, -1)
    for e, zi in zip(elems, zap_elem):
        (xa, ya), (xb, yb) = nodos[e[0]], nodos[e[2]]
        for k in e:
            area[k] += abs((xb - xa) * (yb - ya)) / 4
            zap_nodo[k] = zi
    largo = np.zeros(n)
    ancho = np.zeros(n)
    for k, L in largo_extra.items():
        largo[k], ancho[k] = L, ancho_extra[k]
    return ComponenteFEM(zs, vs, rs, np.array(nodos, dtype=float), np.array(elems, dtype=int).reshape(-1, 4), zap_elem,
                         barras, area, largo, ancho, zap_nodo, maestro, esclavos, lx, ly)


def zapata_de(comp: ComponenteFEM, id_zapata: str) -> Optional[int]:
    return next((i for i, z in enumerate(comp.zapatas) if z.id == id_zapata), None)
