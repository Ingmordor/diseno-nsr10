# -*- coding: utf-8 -*-
"""Franjas de diseño (design strips): momento y cortante integrados a lo ancho de la franja, como «Strip Forces» de ETABS.

ETABS no suma fuerzas nodales: integra el campo de momentos de cada elemento (bilineal entre los valores de sus
vértices, extrapolados de los puntos de Gauss) a lo largo del corte, y el cortante como la derivada de ese campo,

    M3 = ∫ M11 dy        V2 = ∫ V13 dy,   V13 = −(∂M11/∂x + ∂M12/∂y)

(franja en X; en Y con M22 y V23). En cada estación da dos valores, 2 mm antes y 2 mm después (``DELTA``), porque el
campo es discontinuo entre elementos; sus estaciones dividen cada tramo de la franja (entre vigas y cruces con otras
franjas) en partes iguales ≤ el tamaño de malla. Contrastado con las 398 filas de dos modelos de ETABS 20.3
(tests/test_losas_fem.py). Los elementos son rectángulos de cualquier tamaño (malla local por paño): en cada sección,
cada fila de elementos aporta el del intervalo [s0, s1) que la contiene. Convención: M positivo = tracción inferior,
V = −dM/ds.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import List, Optional, Sequence, Tuple

import numpy as np

from .malla import MallaLosa

DELTA = 0.002        # m: «Before» y «After» de cada estación de ETABS


@dataclass
class Franja:
    id: str
    direccion: str        # "X" | "Y": a lo largo de qué eje corre
    c: float              # coordenada transversal de su eje (y si corre en X)
    ancho: float          # m, total
    s0: float             # inicio y fin a lo largo de su eje
    s1: float
    banda: Optional[Tuple[float, float]] = None      # paño que representa (coordenadas transversales), si es automática
    carga: str = ""                                   # la vigueta bajo un tabique (franjas_cargas): deflexión con l/480
    nervios: int = 1                                  # 2: doble vigueta, bajo un tabique paralelo a las viguetas


def _banda(malla: MallaLosa, en_x: bool, c: float, ancho: float) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Elementos que la franja corta a lo ancho: (índices, [s0, s1] a lo largo, [t0, t1] transversal recortado a la franja)."""
    cj = malla.caja
    a, t = (cj[:, [0, 2]], cj[:, [1, 3]]) if en_x else (cj[:, [1, 3]], cj[:, [0, 2]])
    lo, hi = c - ancho / 2, c + ancho / 2
    e = np.nonzero((np.minimum(t[:, 1], hi) - np.maximum(t[:, 0], lo)) > 1e-12)[0]
    return e, a[e], t[e]


def cortes(malla: MallaLosa, M: np.ndarray, direccion: str, c: float, ancho: float, ss: Sequence[float]
           ) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """(M3, V2, ancho cortado) en las secciones ``ss`` de una franja. ``M``: momentos por vértice (..., m, 4, 3); M3 y V2
    conservan las dimensiones iniciales (casos) con las secciones al final."""
    en_x = direccion.upper() == "X"
    ss = np.atleast_1d(np.asarray(ss, dtype=float))
    forma = M.shape[:-3]
    Mr = M.reshape((-1,) + M.shape[-3:])
    E, ra, rt = _banda(malla, en_x, c, ancho)
    lo, hi = c - ancho / 2, c + ancho / 2
    # Cada sección, en el elemento de cada fila que la contiene (s0 ≤ s < s1)
    k, q = np.nonzero((ra[None, :, 0] <= ss[:, None]) & (ss[:, None] < ra[None, :, 1]))
    e = E[q]
    a = ra[q, 1] - ra[q, 0]
    b = rt[q, 1] - rt[q, 0]
    t = (ss[k] - ra[q, 0]) / a
    y0, y1 = np.maximum(rt[q, 0], lo), np.minimum(rt[q, 1], hi)
    rm = ((y0 + y1) / 2 - rt[q, 0]) / b
    w = y1 - y0
    # Vértices: 0 (x0, y0), 1 (x1, y0), 2 (x1, y1), 3 (x0, y1). En X el corte va de 0-1 (abajo) a 3-2 (arriba); en Y,
    # de 0-3 (izquierda) a 1-2 (derecha). ``cm``: componente del momento de flexión de la franja
    (p0, p1, q0, q1), cm = ((0, 1, 3, 2), 0) if en_x else ((0, 3, 1, 2), 1)
    Me = Mr[:, e]
    m_inf = Me[:, :, p0, cm] * (1 - t) + Me[:, :, p1, cm] * t
    m_sup = Me[:, :, q0, cm] * (1 - t) + Me[:, :, q1, cm] * t
    d_inf = (Me[:, :, p1, cm] - Me[:, :, p0, cm]) / a              # ∂M/∂s en los dos bordes del corte
    d_sup = (Me[:, :, q1, cm] - Me[:, :, q0, cm]) / a
    d12 = ((Me[:, :, q0, 2] - Me[:, :, p0, 2]) * (1 - t) + (Me[:, :, q1, 2] - Me[:, :, p1, 2]) * t) / b
    Mt, Vt = np.zeros((len(Mr), len(ss))), np.zeros((len(Mr), len(ss)))
    np.add.at(Mt, (slice(None), k), (m_inf + (m_sup - m_inf) * rm) * w)
    np.add.at(Vt, (slice(None), k), -(d_inf + (d_sup - d_inf) * rm + d12) * w)
    return Mt.reshape(forma + (len(ss),)), Vt.reshape(forma + (len(ss),)), np.bincount(k, w, len(ss))


def corte(malla: MallaLosa, M: np.ndarray, direccion: str, c: float, ancho: float, s: float) -> Tuple[np.ndarray, np.ndarray, float]:
    """(M3, V2, ancho cortado) de la sección ``s`` de una franja (``cortes`` con una sola sección)."""
    Mt, Vt, w = cortes(malla, M, direccion, c, ancho, [s])
    return Mt[..., 0], Vt[..., 0], float(w[0])


def lineas(malla: MallaLosa, direccion: str, c: float, ancho: float) -> np.ndarray:
    """Líneas de la malla que cruzan la franja (bordes de los elementos que corta), a lo largo de ella."""
    _, ra, _ = _banda(malla, direccion.upper() == "X", c, ancho)
    v = np.unique(np.round(ra.ravel(), 9))
    return v[np.concatenate([[True], np.diff(v) > 1e-9])] if len(v) else v


def punto_etabs(malla: MallaLosa, direccion: str, c: float, ancho: float, s: float, lado: str) -> float:
    """Donde ETABS evalúa la estación ``s`` de su tabla «Strip Forces» (lado «Before» o «After»; la tabla la da redondeada
    al mm): 2 mm antes o después; si la estación cae en una línea de la malla y ninguna línea corre a lo largo de la franja
    estrictamente dentro de su ancho, Before = s − 1 mm y After = s, los dos en el elemento anterior."""
    _, ra, rt = _banda(malla, direccion.upper() == "X", c, ancho)
    lo, hi = c - ancho / 2, c + ancho / 2
    d = np.abs(ra - s)
    if len(d) and d.min() < 6e-4:
        s = float(ra.ravel()[np.argmin(d)])
        cruza = (ra[:, 0] <= s + 1e-9) & (ra[:, 1] >= s - 1e-9)
        if not ((rt[cruza] > lo + 1e-6) & (rt[cruza] < hi - 1e-6)).any():
            if not (np.abs(ra[:, 1] - s) < 1e-9).any():          # inicio de la losa: el primer elemento
                return s + 1e-9
            return s - 0.001 if lado == "Before" else s - 1e-9
    return s - DELTA if lado == "Before" else s + DELTA


def estaciones(malla: MallaLosa, f: Franja, extra: Sequence[float] = ()) -> List[float]:
    """Secciones donde se evalúa la franja: 2 mm a cada lado de cada línea de la malla y los puntos pedidos."""
    la = lineas(malla, f.direccion, f.c, f.ancho)
    out: List[float] = []
    for i in range(len(la) - 1):
        a, b = max(la[i], f.s0), min(la[i + 1], f.s1)
        if b - a <= 2 * DELTA:
            continue
        out += [a + DELTA, b - DELTA]
        out += [x for x in extra if a + DELTA < x < b - DELTA]
    return sorted(out)


def diagrama(malla: MallaLosa, M: np.ndarray, f: Franja, extra: Sequence[float] = ()) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """(s, M3, V2, ancho) a lo largo de la franja; M3 y V2 con las dimensiones de casos de ``M`` delante de s."""
    ss = np.array(estaciones(malla, f, extra))
    Mt, Vt, w = cortes(malla, M, f.direccion, f.c, f.ancho, ss)
    return ss, Mt, Vt, w
