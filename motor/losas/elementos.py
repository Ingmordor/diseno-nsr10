# -*- coding: utf-8 -*-
"""Elementos finitos del entrepiso: placa delgada y barra, como el Shell-Thin y el Frame de ETABS.

GDL por nodo ``[w, sx, sy]``: w hacia arriba, sx = ∂w/∂x, sy = ∂w/∂y (pendientes). Un momento alrededor de +X trabaja
con sy y uno alrededor de +Y con −sx.

- Placa delgada DKQ (Batoz y Tahar, 1982): cuadrilátero de Kirchhoff discreto, sin deformación por corte, que es la
  formulación «thin plate» de ETABS/SAP2000. Las pendientes se interpolan con las 8 funciones serendípitas; las de los
  puntos medios se eliminan con w cúbico a lo largo de cada lado (pendiente tangencial) y pendiente normal lineal.
  Curvaturas κ = [∂sx/∂x, ∂sy/∂y, ∂sx/∂y + ∂sy/∂x]; momentos M = D·κ con M positivo = tracción inferior.
- Matriz D ortótropa en ejes locales de la losa (1 a ``angulo`` de +X): D11, D22, D12 y D33 (torsión), en tonf·m.
- Barra: viga de Timoshenko de 2 nudos (flexión con área de corte, como el Frame) más torsión de Saint-Venant, con
  brazos rígidos en sus extremos (la zona rígida de ETABS: rígida para flexión y corte; la torsión, con todo el largo).
"""
from __future__ import annotations

import math
from functools import lru_cache
from typing import Tuple

import numpy as np

_G2 = (-1 / math.sqrt(3), 1 / math.sqrt(3))
_NODOS = ((-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0))
_LADOS = ((0, 1), (1, 2), (2, 3), (3, 0))      # el punto medio k (4..7) está en el lado k − 4


def _dn8(xi: float, eta: float) -> Tuple[np.ndarray, np.ndarray]:
    """Derivadas ∂N/∂ξ y ∂N/∂η de las 8 funciones serendípitas (4 esquinas y 4 puntos medios)."""
    dx, de = np.zeros(8), np.zeros(8)
    for i, (a, b) in enumerate(_NODOS):
        dx[i] = 0.25 * a * (1 + b * eta) * (2 * a * xi + b * eta)
        de[i] = 0.25 * b * (1 + a * xi) * (a * xi + 2 * b * eta)
    dx[4], de[4] = -xi * (1 - eta), -0.5 * (1 - xi * xi)
    dx[5], de[5] = 0.5 * (1 - eta * eta), -eta * (1 + xi)
    dx[6], de[6] = -xi * (1 + eta), 0.5 * (1 - xi * xi)
    dx[7], de[7] = -0.5 * (1 - eta * eta), -eta * (1 - xi)
    return dx, de


def _pendientes_dkq(xy: np.ndarray) -> np.ndarray:
    """(16, 12): pendientes [sx1..sx8, sy1..sy8] de los 8 puntos en función de los 12 GDL del cuadrilátero."""
    H = np.zeros((16, 12))
    for i in range(4):
        H[i, 3 * i + 1] = 1.0
        H[8 + i, 3 * i + 2] = 1.0
    for k, (i, j) in enumerate(_LADOS):
        dx, dy = xy[j] - xy[i]
        L = math.hypot(dx, dy)
        c, s = dx / L, dy / L
        st = np.zeros(12)        # pendiente tangencial en el punto medio (w cúbico en el lado)
        st[3 * i], st[3 * j] = -1.5 / L, 1.5 / L
        for n in (i, j):
            st[3 * n + 1] -= 0.25 * c
            st[3 * n + 2] -= 0.25 * s
        sn = np.zeros(12)        # pendiente normal: promedio de las de los extremos
        for n in (i, j):
            sn[3 * n + 1] += -0.5 * s
            sn[3 * n + 2] += 0.5 * c
        H[4 + k] = c * st - s * sn
        H[12 + k] = s * st + c * sn
    return H


def b_placa(xy: np.ndarray, xi: float, eta: float, H: np.ndarray) -> Tuple[np.ndarray, float]:
    """Matriz curvatura–desplazamiento (3, 12) en (ξ, η) y el determinante del jacobiano."""
    dn4x = np.array([0.25 * a * (1 + b * eta) for a, b in _NODOS])
    dn4e = np.array([0.25 * b * (1 + a * xi) for a, b in _NODOS])
    J = np.array([[dn4x @ xy[:, 0], dn4x @ xy[:, 1]], [dn4e @ xy[:, 0], dn4e @ xy[:, 1]]])
    det = J[0, 0] * J[1, 1] - J[0, 1] * J[1, 0]
    dx, de = _dn8(xi, eta)
    nx = (J[1, 1] * dx - J[0, 1] * de) / det
    ny = (-J[1, 0] * dx + J[0, 0] * de) / det
    B = np.vstack([nx @ H[:8], ny @ H[8:], ny @ H[:8] + nx @ H[8:]])
    return B, det


def d_placa(D11: float, D22: float, D12: float, D33: float, angulo: float = 0.0) -> np.ndarray:
    """Matriz constitutiva de flexión (3×3, tonf·m) en ejes globales; ``angulo``: eje local 1 respecto a +X (rad)."""
    D = np.array([[D11, D12, 0.0], [D12, D22, 0.0], [0.0, 0.0, D33]])
    if abs(angulo) < 1e-12:
        return D
    c, s = math.cos(angulo), math.sin(angulo)
    # κ_local = T·κ_global (curvaturas de ingeniería: el tercer término es 2·κxy)
    T = np.array([[c * c, s * s, c * s], [s * s, c * c, -c * s], [-2 * c * s, 2 * c * s, c * c - s * s]])
    return T.T @ D @ T


def k_placa(xy: np.ndarray, D: np.ndarray) -> np.ndarray:
    """Rigidez 12×12 del cuadrilátero DKQ de vértices ``xy`` (4, 2), en sentido antihorario."""
    H = _pendientes_dkq(xy)
    K = np.zeros((12, 12))
    for xi in _G2:
        for eta in _G2:
            B, det = b_placa(xy, xi, eta, H)
            K += B.T @ D @ B * det
    return K


@lru_cache(maxsize=4096)
def k_placa_rect(a: float, b: float, d: Tuple[float, ...]) -> np.ndarray:
    """Rigidez del rectángulo a × b alineado con X e Y (se repite en toda la malla); ``d``: D aplanada."""
    xy = np.array([[0.0, 0.0], [a, 0.0], [a, b], [0.0, b]])
    return k_placa(xy, np.array(d).reshape(3, 3))


@lru_cache(maxsize=4096)
def db_placa_rect(a: float, b: float, d: Tuple[float, ...]) -> np.ndarray:
    """(4, 3, 12): D·B en los 4 vértices del rectángulo a × b (momentos [M11, M22, M12] globales por nudo)."""
    xy = np.array([[0.0, 0.0], [a, 0.0], [a, b], [0.0, b]])
    H = _pendientes_dkq(xy)
    D = np.array(d).reshape(3, 3)
    return np.array([D @ b_placa(xy, xi, eta, H)[0] for xi, eta in _NODOS])


L_FLEXIBLE = 0.01      # m: lo mínimo flexible de un tramo de barra que cae entero en una zona rígida
_GAUSS4 = np.polynomial.legendre.leggauss(4)


def _flexion(L: float, EI: float, GAs: float, articulada: Tuple[bool, bool], ra: float, rb: float
             ) -> Tuple[np.ndarray, np.ndarray, float, float, float, float]:
    """Flexión de la barra en [w1, s1, w2, s2] de sus nudos (s: pendiente a lo largo): rigidez del tramo flexible
    (Timoshenko, con las rótulas condensadas en sus extremos, que es donde ETABS las pone), la matriz T que lleva los
    nudos a los extremos del tramo flexible por los brazos rígidos, los brazos, el largo flexible y φ."""
    ra, rb = max(0.0, ra), max(0.0, rb)
    if ra + rb > L - min(L, L_FLEXIBLE):
        f = (L - min(L, L_FLEXIBLE)) / (ra + rb)
        ra, rb = ra * f, rb * f
    Lf = L - ra - rb
    phi = 12 * EI / (GAs * Lf ** 2) if GAs > 0 else 0.0
    c = EI / (Lf ** 3 * (1 + phi))
    kf = c * np.array([[12, 6 * Lf, -12, 6 * Lf], [6 * Lf, (4 + phi) * Lf ** 2, -6 * Lf, (2 - phi) * Lf ** 2],
                       [-12, -6 * Lf, 12, -6 * Lf], [6 * Lf, (2 - phi) * Lf ** 2, -6 * Lf, (4 + phi) * Lf ** 2]])
    T = np.array([[1.0, ra, 0.0, 0.0], [0.0, 1.0, 0.0, 0.0], [0.0, 0.0, 1.0, -rb], [0.0, 0.0, 0.0, 1.0]])
    return kf, T, ra, rb, Lf, phi


def _carga_flexion(kf: np.ndarray, T: np.ndarray, ra: float, rb: float, Lf: float, phi: float, articulada: Tuple[bool, bool],
                   x0: float, x1: float, w0: float, w1: float) -> np.ndarray:
    """Cargas nodales en [w1, s1, w2, s2] de una carga hacia abajo que va de w0 en x0 a w1 en x1 (x desde el nudo 1): la
    parte sobre el tramo flexible, con sus fuerzas de empotramiento (funciones de forma de Timoshenko, las rótulas
    condensadas); la que cae sobre un brazo rígido, a su nudo con su momento. ``x0 == x1``: carga puntual w0."""
    L = ra + Lf + rb

    def formas(x: np.ndarray) -> np.ndarray:
        """(n, 4) δw(x) por unidad de cada GDL de los extremos del tramo flexible."""
        t = (x - ra) / Lf
        return np.column_stack([1 - 3 * t * t + 2 * t ** 3 + phi * (1 - t), Lf * (t - 2 * t * t + t ** 3 + phi / 2 * (t - t * t)),
                                3 * t * t - 2 * t ** 3 + phi * t, Lf * (-t * t + t ** 3 - phi / 2 * (t - t * t))]) / (1 + phi)

    ff, fn = np.zeros(4), np.zeros(4)            # en los extremos del tramo flexible y directo en los nudos
    if x1 - x0 < 1e-9:
        xs, ps = np.array([min(max(x0, 0.0), L)]), np.array([w0])
    else:
        xs_, ps_ = [], []
        for a, b in ((x0, min(x1, ra)), (max(x0, ra), min(x1, ra + Lf)), (max(x0, ra + Lf), x1)):
            if b - a > 1e-12:
                x = (a + b) / 2 + (b - a) / 2 * _GAUSS4[0]
                xs_.append(x)
                ps_.append((w0 + (w1 - w0) * (x - x0) / (x1 - x0)) * (b - a) / 2 * _GAUSS4[1])
        if not xs_:
            return fn
        xs, ps = np.concatenate(xs_), np.concatenate(ps_)
    en_a, en_b = xs < ra - 1e-12, xs > ra + Lf + 1e-12
    med = ~en_a & ~en_b
    if med.any():
        ff -= ps[med] @ formas(xs[med])
    fn[0] -= ps[en_a].sum()
    fn[1] -= ps[en_a] @ xs[en_a]
    fn[2] -= ps[en_b].sum()
    fn[3] += ps[en_b] @ (L - xs[en_b])
    for r, lib in zip((1, 3), articulada):          # en secuencia, como la rigidez en ``barra``
        if lib and kf[r, r] > 0:
            ff = ff - kf[:, r] * ff[r] / kf[r, r]
            kf = kf - np.outer(kf[:, r], kf[r, :]) / kf[r, r]
    return T.T @ ff + fn


def barra(L: float, cx: float, cy: float, EI: float, GAs: float, GJ: float,
          articulada: Tuple[bool, bool] = (False, False), ra: float = 0.0, rb: float = 0.0) -> Tuple[np.ndarray, np.ndarray]:
    """Rigidez 6×6 de una barra horizontal en GDL globales [w, sx, sy] de sus dos nudos y el vector de cargas nodales
    de una carga uniforme de 1 tonf/m hacia abajo (con sus momentos de empotramiento, como el Frame).

    ``EI``: flexión en el plano vertical; ``GAs``: rigidez de corte (0 = sin deformación por corte); ``GJ``: torsión;
    ``articulada``: extremo con el momento de flexión liberado (el giro de ese extremo se condensa); ``ra``, ``rb``:
    brazos rígidos en sus extremos (m)."""
    kf, T, ra, rb, Lf, phi = _flexion(L, EI, GAs, articulada, ra, rb)
    fq = _carga_flexion(kf, T, ra, rb, Lf, phi, articulada, 0.0, L, 1.0, 1.0)
    for r, lib in zip((1, 3), articulada):
        if lib and kf[r, r] > 0:
            kf = kf - np.outer(kf[:, r], kf[r, :]) / kf[r, r]
    kl = np.zeros((6, 6))     # local [w1, s1, t1, w2, s2, t2]: s = pendiente a lo largo, t = pendiente transversal
    idx = [0, 1, 3, 4]
    kl[np.ix_(idx, idx)] = T.T @ kf @ T
    kt = GJ / L
    kl[2, 2] = kl[5, 5] = kt
    kl[2, 5] = kl[5, 2] = -kt
    fl = np.zeros(6)
    fl[idx] = fq
    R = _rotacion(cx, cy)
    return R.T @ kl @ R, R.T @ fl


def carga_barra(L: float, cx: float, cy: float, EI: float, GAs: float, articulada: Tuple[bool, bool], ra: float, rb: float,
                x0: float, x1: float, w0: float, w1: float) -> np.ndarray:
    """Cargas nodales (GDL globales de los dos nudos) de una carga parcial sobre la barra: de w0 (tonf/m hacia abajo) en
    x0 a w1 en x1, medidos desde su primer nudo; con ``x0 == x1``, una carga puntual de w0 tonf."""
    kf, T, ra, rb, Lf, phi = _flexion(L, EI, GAs, articulada, ra, rb)
    fl = np.zeros(6)
    fl[[0, 1, 3, 4]] = _carga_flexion(kf, T, ra, rb, Lf, phi, articulada, x0, x1, w0, w1)
    return _rotacion(cx, cy).T @ fl


def _rotacion(cx: float, cy: float) -> np.ndarray:
    """Local [w, s, t] (s: pendiente a lo largo, t: transversal) de los dos nudos ← global [w, sx, sy]."""
    R = np.zeros((6, 6))
    for o in (0, 3):
        R[o, o] = 1
        R[o + 1, o + 1], R[o + 1, o + 2] = cx, cy
        R[o + 2, o + 1], R[o + 2, o + 2] = -cy, cx
    return R


def empotramiento(L: float, cx: float, cy: float) -> np.ndarray:
    """Cargas nodales (GDL globales de los dos nudos) de 1 tonf/m hacia abajo en un tramo de barra empotrado: wL/2 y
    wL²/12 alrededor del eje horizontal perpendicular al tramo."""
    return _rotacion(cx, cy).T @ np.array([-L / 2, -L * L / 12, 0.0, -L / 2, L * L / 12, 0.0])


def k_barra(L: float, cx: float, cy: float, EI: float, GAs: float, GJ: float) -> np.ndarray:
    return barra(L, cx, cy, EI, GAs, GJ)[0]


# Recuperación de momentos como ETABS: en los 2×2 puntos de Gauss y extrapolados (bilineal) a los vértices
_R3 = math.sqrt(3)
EXTRAPOLA = np.array([[0.25 * (1 + a * _R3 * xc) * (1 + b * _R3 * yc) for a, b in _NODOS] for xc, yc in _NODOS])


@lru_cache(maxsize=4096)
def momentos_rect(a: float, b: float, d: Tuple[float, ...]) -> np.ndarray:
    """(4, 3, 12): [Mxx, Myy, Mxy] en los 4 vértices del rectángulo a × b en función de sus 12 GDL."""
    xy = np.array([[0.0, 0.0], [a, 0.0], [a, b], [0.0, b]])
    H = _pendientes_dkq(xy)
    D = np.array(d).reshape(3, 3)
    g = 1 / _R3
    en_gauss = np.array([D @ b_placa(xy, xi * g, eta * g, H)[0] for xi, eta in _NODOS])
    return np.einsum("ng,gcd->ncd", EXTRAPOLA, en_gauss)


@lru_cache(maxsize=1024)
def k_membrana(L: float, H: float, t: float, E: float, nu: float) -> np.ndarray:
    """Rigidez 12×12 [u, v, θ] por nudo de la membrana del Shell de ETABS en un rectángulo L × H (nudos antihorarios desde
    (0, 0)), igual término a término a la de ETABS 20.3: Q4 con los giros de taladro de Allman (desplazamiento normal en
    el medio de cada lado l/8·(θj − θi)) sin su deformación media; un modo interno (1 − ξ²)(1 − η²) en u y en v, 2×2
    puntos, condensado; penalidad γ = 0.4·G entre θ y la rotación ½(∂v/∂x − ∂u/∂y) en el centro, y 5e-5·G·t·A en el
    modo de reloj de arena de θ."""
    C = E / (1 - nu * nu) * np.array([[1, nu, 0], [nu, 1, 0], [0, 0, (1 - nu) / 2]])
    G, A = E / (2 * (1 + nu)), L * H
    xy = np.array([[0.0, 0.0], [L, 0.0], [L, H], [0.0, H]])
    Pu, Pv = np.zeros((4, 14)), np.zeros((4, 14))      # Δu, Δv del medio de cada lado en función de los θ
    for k, (i, j) in enumerate(_LADOS):
        dx, dy = xy[j] - xy[i]
        Pu[k, [3 * i + 2, 3 * j + 2]] = -dy / 8, dy / 8
        Pv[k, [3 * i + 2, 3 * j + 2]] = dx / 8, -dx / 8

    def gradientes(xi: float, eta: float) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
        """Filas ∂u/∂x, ∂v/∂y, ∂u/∂y, ∂v/∂x: Q4 + interno, de Allman y θ bilineal."""
        q, a = np.zeros((4, 14)), np.zeros((4, 14))
        th = np.zeros(14)
        for n, (p, r) in enumerate(_NODOS):
            nx, ny = 0.5 * p * (1 + r * eta) / L, 0.5 * r * (1 + p * xi) / H
            q[0, 3 * n], q[2, 3 * n], q[1, 3 * n + 1], q[3, 3 * n + 1] = nx, ny, ny, nx
            th[3 * n + 2] = 0.25 * (1 + p * xi) * (1 + r * eta)
        bx, by = -4 * xi * (1 - eta * eta) / L, -4 * eta * (1 - xi * xi) / H
        q[0, 12], q[2, 12], q[1, 13], q[3, 13] = bx, by, by, bx
        mx = 2 / L * np.array([-xi * (1 - eta), 0.5 * (1 - eta * eta), -xi * (1 + eta), -0.5 * (1 - eta * eta)])
        my = 2 / H * np.array([-0.5 * (1 - xi * xi), -eta * (1 + xi), 0.5 * (1 - xi * xi), -eta * (1 - xi)])
        a[0], a[2], a[1], a[3] = mx @ Pu, my @ Pu, my @ Pv, mx @ Pv
        return q, a, th

    puntos = [gradientes(xi, eta) for xi in _G2 for eta in _G2]
    media = sum(a for _, a, _ in puntos) / 4
    K = np.zeros((14, 14))
    for q, a, _ in puntos:
        g = q + a - media
        B = np.vstack([g[0], g[1], g[2] + g[3]])
        K += B.T @ C @ B * (t * A / 4)
    q, a, th = gradientes(0.0, 0.0)
    w = 0.5 * (q[3] + a[3] - q[2] - a[2]) - th
    K += 0.4 * G * t * A * np.outer(w, w)
    K = K[:12, :12] - K[:12, 12:] @ np.linalg.solve(K[12:, 12:], K[12:, :12])
    h = np.zeros(12)
    h[2::3] = 1.0, -1.0, 1.0, -1.0
    return K + 5e-5 * G * t * A * np.outer(h, h)


@lru_cache(maxsize=1024)
def k_muro(L: float, H: float, t: float, E: float, nu: float, mod_placa: float = 1.0, arriba: bool = False,
           unidas: Tuple[bool, bool] = (False, False)) -> np.ndarray:
    """Rigidez de un muro (un Shell-Thin de L × H: membrana de ``k_membrana`` y placa DKQ) en sus dos nudos a nivel de la
    losa, GDL [w, θt, θn] de cada uno: θt, pendiente a lo largo del muro (su giro de taladro) y θn, la normal (su giro de
    placa alrededor del eje del muro). Con solo UZ, RX y RY activos, los desplazamientos horizontales y el giro alrededor
    de la vertical son nulos en todos sus nudos. Abajo (``arriba`` falso): base empotrada, 6×6. Arriba: extremo superior
    fijo salvo UZ, 8×8 con el UZ de sus nudos de arriba al final (sobre a y sobre b), que comparte con los muros vecinos.

    ``unidas``: esquinas con la atadura de borde activa (nudos de la losa sobre el muro) o con una barra (viga, columna):
    ETABS agrega en cada una un resorte E·t·H³/(32·L) entre su giro de taladro y el giro de la cuerda del borde,
    (w_b − w_a)/L (deducido de sus resultados; no está en el manual)."""
    Km = k_membrana(L, H, t, E, nu)
    D = mod_placa * E * t ** 3 / (12 * (1 - nu * nu))
    Kp = k_placa(np.array([[0.0, 0.0], [L, 0.0], [L, H], [0.0, H]]), np.array([[D, nu * D, 0.0], [nu * D, D, 0.0], [0.0, 0.0, D * (1 - nu) / 2]]))
    if arriba:      # nudos 1 y 2 en la losa; v de 4 (sobre a) y 3 (sobre b) libres
        iv, ip, im = [1, 2, 4, 5, 10, 7], [2, 5], [0, 1, 3, 4, 6, 7]
    else:           # nudos 4 (s = 0) y 3 (s = L) en la losa
        iv, ip, im = [10, 11, 7, 8], [11, 8], [0, 1, 3, 4]
    K = np.zeros((8, 8) if arriba else (6, 6))
    K[np.ix_(im, im)] = Km[np.ix_(iv, iv)]
    K[np.ix_([2, 5], [2, 5])] = Kp[np.ix_(ip, ip)]
    k = E * t * H ** 3 / (32 * L ** 3)
    for p, unida in zip(([1.0, L, 0.0, -1.0, 0.0, 0.0], [1.0, 0.0, 0.0, -1.0, L, 0.0]), unidas):
        if unida:
            K[:6, :6] += k * np.outer(p, p)
    return K


def k_muro_global(L: float, H: float, t: float, E: float, nu: float, mod_placa: float, arriba: bool, cx: float, cy: float,
                  unidas: Tuple[bool, bool] = (False, False)) -> np.ndarray:
    """``k_muro`` en los GDL globales [w, sx, sy] de sus dos nudos (cx, cy: dirección del muro, de a hacia b)."""
    R = np.eye(8 if arriba else 6)
    R[:6, :6] = _rotacion(cx, cy)
    return R.T @ k_muro(L, H, t, E, nu, mod_placa, arriba, unidas) @ R


def j_rectangulo(b: float, h: float) -> float:
    """Constante de torsión de un rectángulo b × h (m⁴), la fórmula de las secciones de ETABS."""
    a, c = max(b, h), min(b, h)
    return a * c ** 3 * (1 / 3 - 0.21 * c / a * (1 - c ** 4 / (12 * a ** 4)))
