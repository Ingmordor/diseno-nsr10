"""Refuerzo transversal de la sección: estribos, grapas, rombos y zunchos.

Cada elemento se declara con dos barras (numeración de la sección):
- Estribo: barras i, j en esquinas opuestas.
- Grapa: une las barras i y j.
- Rombo: i y j son vértices consecutivos; los otros dos se obtienen por simetría.
- Zuncho: estribo circular o espiral.

El área de cada rama se acredita a la dirección a la que es paralela; una grapa se
asigna entera al eje al que más se aproxima y los lados de un rombo reparten su
área por proyección entre las dos direcciones.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

import numpy as np

from .config import Rectangulo, TipoElemento, acero
from .geometria import Rect
from .secciones import RectCorte, Seccion


@dataclass
class ElementoTransversal:
    tipo: TipoElemento
    i: int
    j: int
    diametro: str = 'Ø3/8"'
    rectangulo: Rectangulo = Rectangulo.AUTO    # solo T y L
    nombre: str = ""
    esquina_gancho: int | None = None           # 0 sup-izq, 1 sup-der, 2 inf-der, 3 inf-izq (None: automática)
    voltear: bool = False                       # invierte el lado de los ganchos

    def __post_init__(self):
        self.tipo = TipoElemento(self.tipo)
        self.rectangulo = Rectangulo(self.rectangulo)
        if not self.nombre:
            self.nombre = self.tipo.value

    @property
    def ab(self) -> float:
        return acero(self.diametro).area

    def vertices(self, sec: Seccion) -> np.ndarray:
        """Vértices (centros de barra) que definen la geometría del elemento."""
        a, b = sec.barra(self.i), sec.barra(self.j)
        A, B = np.array([a.x, a.y]), np.array([b.x, b.y])
        if self.tipo == TipoElemento.ESTRIBO:
            return np.array([[A[0], A[1]], [B[0], A[1]], [B[0], B[1]], [A[0], B[1]]])
        if self.tipo == TipoElemento.ROMBO:
            # una barra en cara superior/inferior (A) y otra en cara lateral (B);
            # los otros vértices se reflejan respecto del centro del rectángulo envolvente
            c = sec.caja
            cx, cy, hx, hy = (c.x0 + c.x1) / 2, (c.y0 + c.y1) / 2, c.ancho / 2, c.alto / 2

            def en_cara_horizontal(p):
                return abs(p[1] - cy) / hy >= abs(p[0] - cx) / hx
            if en_cara_horizontal(B) and not en_cara_horizontal(A):
                A, B = B, A
            return np.array([A, B, [A[0], 2 * cy - A[1]], [2 * cx - B[0], B[1]]])
        if self.tipo == TipoElemento.ZUNCHO:
            return np.array([[b.x, b.y] for b in sec.barras])
        return np.array([A, B])

    def ramas(self, sec: Seccion) -> list[tuple[str, float | None, float]]:
        """Ramas como (dirección a la que es paralela, posición transversal, área).

        La posición es la y de una rama en X o la x de una rama en Y; con ella se
        decide a qué rectángulo resistente aporta (None: zuncho, aporta a todo).
        """
        ab = self.ab
        if self.tipo == TipoElemento.ZUNCHO:
            return [("X", None, 2 * ab), ("Y", None, 2 * ab)]
        v = self.vertices(sec)
        if self.tipo == TipoElemento.ESTRIBO:
            (xa, ya), (xb, yb) = v[0], v[2]
            return [("X", ya, ab), ("X", yb, ab), ("Y", xa, ab), ("Y", xb, ab)]
        if self.tipo == TipoElemento.GRAPA:
            dx, dy = abs(v[1, 0] - v[0, 0]), abs(v[1, 1] - v[0, 1])
            if dx >= dy:
                return [("X", (v[0, 1] + v[1, 1]) / 2, ab)]
            return [("Y", (v[0, 0] + v[1, 0]) / 2, ab)]
        out = []
        for k in range(4):                       # rombo: cada lado se proyecta
            p, q = v[k], v[(k + 1) % 4]
            L = float(np.hypot(*(q - p)))
            out += [("X", (p[1] + q[1]) / 2, ab * abs(q[0] - p[0]) / L),
                    ("Y", (p[0] + q[0]) / 2, ab * abs(q[1] - p[1]) / L)]
        return out

    def ash(self, sec: Seccion) -> tuple[float, float]:
        """(Ash en X, Ash en Y): suma de ramas paralelas a cada eje."""
        r = self.ramas(sec)
        return sum(a for d, _, a in r if d == "X"), sum(a for d, _, a in r if d == "Y")


def elementos_principales(sec: Seccion, diametro: str | None = None) -> list[ElementoTransversal]:
    """Estribo(s) perimetral(es) por defecto: uno por rectángulo de la sección."""
    d = diametro or sec.estribo
    if sec.es_circular:
        return [ElementoTransversal(TipoElemento.ZUNCHO, 1, len(sec.barras), d, nombre="Estribo principal")]
    pts = sec.puntos_estribo_principal()
    pares = [(pts[k], pts[k + 1]) for k in range(0, len(pts), 2)]
    out = []
    for n, (p, q) in enumerate(pares, start=1):
        a, b = sec.barra_cercana(*p), sec.barra_cercana(*q)
        nombre = "Estribo principal" if len(pares) == 1 else f"Estribo principal {n}"
        out.append(ElementoTransversal(TipoElemento.ESTRIBO, a.numero, b.numero, d, nombre=nombre))
    return out


def ash_total(sec: Seccion, elementos: list[ElementoTransversal]) -> tuple[float, float]:
    ax = sum(e.ash(sec)[0] for e in elementos)
    ay = sum(e.ash(sec)[1] for e in elementos)
    return ax, ay


def av_por_rectangulo(sec: Seccion, elementos: list[ElementoTransversal], direccion: str) -> list[float]:
    """Área de ramas paralelas a la dirección, repartida entre los rectángulos resistentes.

    Rama por rama: una rama en X aporta al principal si su y cae
    dentro de la franja del rectángulo principal en X; igual para Y con x. Un elemento
    con rectangulo PRINCIPAL/SECUNDARIO fuerza todas sus ramas a ese rectángulo.
    """
    rects = sec.rects_corte(direccion)
    av = [0.0] * len(rects)
    if len(rects) == 1:
        av[0] = sum(e.ash(sec)[0 if direccion == "X" else 1] for e in elementos)
        return av
    pieza = rects[0].piezas[0]
    lo, hi = (pieza.y0, pieza.y1) if direccion == "X" else (pieza.x0, pieza.x1)
    for e in elementos:
        for d, pos, a in e.ramas(sec):
            if d != direccion:
                continue
            if e.rectangulo == Rectangulo.PRINCIPAL:
                k = 0
            elif e.rectangulo == Rectangulo.SECUNDARIO:
                k = 1
            else:
                k = 0 if pos is None or lo - 0.5 <= pos <= hi + 0.5 else 1
            av[k] += a
    return av
