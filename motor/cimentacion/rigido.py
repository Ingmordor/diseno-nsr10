# -*- coding: utf-8 -*-
"""Zapata rígida sobre resortes Winkler que solo trabajan a compresión (base del optimizador).

La zapata se desplaza como un plano w = a + b·dx + c·dy (z arriba). Con el conjunto de resortes comprimidos fijo, el
equilibrio vertical y de momentos es un sistema 3×3; se itera hasta que el conjunto no cambie. Reproduce las fórmulas
clásicas: P/A ± Mx·y/Ix ± My·x/Iy (en las esquinas) dentro del núcleo central y el diagrama triangular de Meyerhof fuera de él, también biaxial.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Sequence, Tuple

import numpy as np

Caja = Tuple[float, float, float, float]


@dataclass
class CargaPuntual:
    x: float
    y: float
    Fz: float       # tonf, z arriba (compresión de la columna: negativo)
    Mx: float = 0.0
    My: float = 0.0


@dataclass
class ResultadoRigido:
    qmax: float
    qmin: float
    contacto: float                 # fracción del área con resortes comprimidos
    asentamiento: float             # m, máximo descenso
    volteo: bool
    q: np.ndarray = field(default_factory=lambda: np.zeros(0))            # tonf/m², por celda
    puntos: np.ndarray = field(default_factory=lambda: np.zeros((0, 2)))
    plano: Tuple[float, float, float] = (0.0, 0.0, 0.0)


def analisis_rigido(caja: Caja, cargas: Sequence[CargaPuntual], q_uniforme: float, ks: float, n: int = 40,
                    max_iter: int = 60, celdas: bool = True) -> ResultadoRigido:
    """Presiones bajo una zapata rígida rectangular; ``q_uniforme``: peso propio y relleno (tonf/m², hacia abajo). Sin
    ``celdas`` no se arma el campo de presiones (basta para el servicio)."""
    x0, y0, x1, y1 = caja
    xc, yc = (x0 + x1) / 2, (y0 + y1) / 2
    ax, ay = (x1 - x0) / n, (y1 - y0) / n
    k = ks * ax * ay
    W = -sum(c.Fz for c in cargas) + q_uniforme * (x1 - x0) * (y1 - y0)
    Mx = sum(c.Mx + (c.y - yc) * c.Fz for c in cargas)
    My = sum(c.My - (c.x - xc) * c.Fz for c in cargas)
    # Resultante fuera de la zapata (con media celda de margen): no hay equilibrio con resortes de compresión
    if W <= 0 or abs(My / W) >= (x1 - x0 - ax) / 2 or abs(Mx / W) >= (y1 - y0 - ay) / 2:
        return ResultadoRigido(0.0, 0.0, 0.0, 0.0, True)
    # Reacción R = −k·w en cada resorte comprimido: ΣR = W ; ΣR·dy = −Mx ; ΣR·dx = My
    # Contacto completo: P/A ± My·x/Iy ± Mx·y/Ix de las n × n celdas; si ninguna se levanta, no hay que iterar
    hx, hy = (x1 - x0) / 2, (y1 - y0) / 2
    I = k * n * n * (n * n - 1) / 12
    a, b, c = -W / (k * n * n), -My / (I * ax * ax), Mx / (I * ay * ay)
    lleno = a + abs(b) * (hx - ax / 2) + abs(c) * (hy - ay / 2) < 0
    if lleno and not celdas:
        borde = abs(b) * hx + abs(c) * hy
        return ResultadoRigido(-ks * (a - borde), max(0.0, -ks * (a + borde)), 1.0,
                               -(a - abs(b) * (hx - ax / 2) - abs(c) * (hy - ay / 2)), False, plano=(a, b, c))
    mx, my = np.meshgrid(x0 + ax * (np.arange(n) + 0.5) - xc, y0 + ay * (np.arange(n) + 0.5) - yc)
    dx, dy = mx.ravel(), my.ravel()
    sol = np.array([a, b, c])
    activo = sol[0] + sol[1] * dx + sol[2] * dy < 0
    for _ in range(0 if lleno else max_iter):
        if not activo.any():
            break
        u, v = dx[activo], dy[activo]
        A = k * np.array([[u.size, u.sum(), v.sum()], [u.sum(), (u * u).sum(), (u * v).sum()], [v.sum(), (u * v).sum(), (v * v).sum()]])
        try:
            sol = np.linalg.solve(A, np.array([-W, -My, Mx]))
        except np.linalg.LinAlgError:
            activo[:] = False
            break
        nuevo = (sol[0] + sol[1] * dx + sol[2] * dy) < 0
        if (nuevo == activo).all():
            break
        activo = nuevo
    else:
        activo[:] = lleno   # el contacto no se estabiliza: no hay equilibrio posible
    if not activo.any():
        return ResultadoRigido(0.0, 0.0, 0.0, 0.0, True)
    w = sol[0] + sol[1] * dx + sol[2] * dy
    q = np.where(activo, -ks * w, 0.0)
    # Máxima y mínima en las esquinas (el plano extendido; las celdas quedan a media celda del borde)
    ex, ey = np.array([-1, 1, -1, 1]) * (x1 - x0) / 2, np.array([-1, -1, 1, 1]) * (y1 - y0) / 2
    q_esq = np.maximum(0.0, -ks * (sol[0] + sol[1] * ex + sol[2] * ey))
    qmin = 0.0 if not activo.all() else float(q_esq.min())
    return ResultadoRigido(float(q_esq.max()), qmin, float(activo.mean()), float(max(0.0, -w.min())), False,
                           q, np.stack([dx + xc, dy + yc], axis=1),
                           (float(sol[0]), float(sol[1]), float(sol[2])))
