"""Verificaciones del armado longitudinal.

- Separación libre entre barras (E.060 7.6.3): ≥ 1.5·db, ≥ 4 cm y ≥ 1.33·tamaño máximo del agregado.
- Soporte lateral (E.060 7.10.5.3): toda barra de esquina y barras alternas apoyadas en la
  esquina de un estribo (≤ 135°) o en una grapa; ninguna barra sin apoyo a más de 15 cm
  libres de una barra apoyada. En sección circular el zuncho/estribo circular apoya a todas.
  Criterio del proyecto: también vale el cruce de dos estribos en la esquina entrante de T y L.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

from .config import TipoElemento
from .estribos import ElementoTransversal
from .secciones import Barra, Seccion


@dataclass
class VerificacionSeparacion:
    s_libre_min: float          # cm, menor separación libre entre barras vecinas
    requerido: float            # cm
    barras: tuple[int, int]     # par más cercano

    @property
    def cumple(self) -> bool:
        return self.s_libre_min >= self.requerido - 1e-6


@dataclass
class VerificacionSoporte:
    apoyadas: list[int]
    esquinas_sin_apoyo: list[int]
    lejanas: list[tuple[int, float]] = field(default_factory=list)   # (barra, distancia libre a una apoyada)
    limite: float = 15.0
    max_libre: float = 0.0      # cm, mayor distancia libre de una barra sin apoyo a una apoyada

    @property
    def cumple(self) -> bool:
        return not self.esquinas_sin_apoyo and not self.lejanas

    @property
    def sin_apoyo(self) -> list[int]:
        """Barras que incumplen: esquinas sin apoyo y barras demasiado lejos de una apoyada."""
        return sorted({*self.esquinas_sin_apoyo, *(n for n, _ in self.lejanas)})

    @property
    def ratio(self) -> float | None:
        """Distancia libre / límite. None si falta apoyo en una esquina: ahí la distancia no es lo que se exige."""
        return None if self.esquinas_sin_apoyo else self.max_libre / self.limite


def _libre(a: Barra, b: Barra) -> float:
    return math.hypot(a.x - b.x, a.y - b.y) - a.db / 2 - b.db / 2


def separacion(sec: Seccion, tma: float = 2.54) -> VerificacionSeparacion:
    """tma: tamaño máximo nominal del agregado (cm)."""
    mejor, par, req = math.inf, (0, 0), 0.0
    for i, a in enumerate(sec.barras):
        for b in sec.barras[i + 1:]:
            s = _libre(a, b)
            if s < mejor:
                mejor, par = s, (a.numero, b.numero)
                req = max(1.5 * max(a.db, b.db), 4.0, 1.33 * tma)
    return VerificacionSeparacion(mejor, req, par)


def _dist_segmento(x: float, y: float, a: tuple[float, float], b: tuple[float, float]) -> float:
    vx, vy = b[0] - a[0], b[1] - a[1]
    t = max(0.0, min(1.0, ((x - a[0]) * vx + (y - a[1]) * vy) / (vx * vx + vy * vy or 1.0)))
    return math.hypot(x - a[0] - t * vx, y - a[1] - t * vy)


def _en_cruce_de_estribos(b: Barra, estribos: list[list[tuple[float, float]]], tol: float = 1.0) -> bool:
    """La barra está donde se cruzan ramas no paralelas de dos estribos distintos."""
    ramas = []          # (índice del estribo, dirección unitaria) de las ramas que pasan por la barra
    for k, v in enumerate(estribos):
        for p, q in zip(v, v[1:] + v[:1]):
            L = math.hypot(q[0] - p[0], q[1] - p[1])
            if L > 1e-6 and _dist_segmento(b.x, b.y, p, q) < tol:
                ramas.append((k, (q[0] - p[0]) / L, (q[1] - p[1]) / L))
    return any(k1 != k2 and abs(ux * vy - uy * vx) > 0.5
               for i, (k1, ux, uy) in enumerate(ramas) for k2, vx, vy in ramas[i + 1:])


def barras_apoyadas(sec: Seccion, elementos: list[ElementoTransversal], tol: float = 3.0) -> set[int]:
    out: set[int] = set()
    estribos: list[list[tuple[float, float]]] = []
    for e in elementos:
        if e.tipo == TipoElemento.ZUNCHO:
            return {b.numero for b in sec.barras}
        if e.tipo == TipoElemento.GRAPA:
            out |= {e.i, e.j}
            continue
        vertices = [(float(x), float(y)) for x, y in e.vertices(sec)]
        if e.tipo == TipoElemento.ESTRIBO:
            estribos.append(vertices)
        for x, y in vertices:
            b = sec.barra_cercana(x, y)
            if math.hypot(b.x - x, b.y - y) < tol:
                out.add(b.numero)
    # Criterio del proyecto: el cruce de dos estribos sujeta la barra de esquina entrante de T y L
    out |= {b.numero for b in sec.barras if _en_cruce_de_estribos(b, estribos)}
    return out


def soporte_lateral(sec: Seccion, elementos: list[ElementoTransversal], limite: float = 15.0
                    ) -> VerificacionSoporte:
    ap = barras_apoyadas(sec, elementos)
    esquinas = [b.numero for b in sec.barras if b.grupo in ("Esquinas", "Intersección")
                and b.numero not in ap]
    lejanas = []
    max_libre = 0.0
    apoyadas = [b for b in sec.barras if b.numero in ap]
    for b in sec.barras:
        if b.numero in ap:
            continue
        d = min((_libre(b, a) for a in apoyadas), default=math.inf)
        max_libre = max(max_libre, d)
        if d > limite + 1e-6:
            lejanas.append((b.numero, d))
    return VerificacionSoporte(sorted(ap), esquinas, lejanas, limite, max_libre)
