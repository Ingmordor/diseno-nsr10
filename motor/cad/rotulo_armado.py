# -*- coding: utf-8 -*-
"""Compositor de los rótulos de armado con sus símbolos dibujados, el mismo de la app (desktop_app/src/lib/rotuloArmado.ts).

«4□+1◁ Ø3/8": 1@.05; R@.15» (columnas), «1□Ø3/8":1@.05,10@.10,RTO.@.20 C/EXT.» (vigas). romans.shx no trae □ ni ◁:
se dibujan como trazos del tamaño de la letra, entre textos medidos con su ancho real (fuente.ancho_romans).

- Los textos seguidos se unen en uno solo («8Ø5/8" + 6Ø1/2"» es un único texto: AutoCAD lo arma sin cortes).
- Los espacios no se escriben (``draw_text_compact`` los quita): son separaciones medidas.
- Junto a un símbolo, la separación es ANTES (texto → símbolo, cubre la inclinación de 15° de la letra) o DESPUES
  (símbolo → texto), salvo que el texto ya traiga su espacio.
- Un rótulo sin símbolos sale como un texto con la alineación pedida: AutoCAD lo ubica solo.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, List, Literal, Sequence, Tuple, Union

from .fuente import ancho_romans

Simbolo = Literal["estribo", "grapa"]
Alinear = Literal["izq", "centro", "der"]
P2 = Tuple[float, float]


@dataclass(frozen=True)
class SimboloRotulo:
    simbolo: Simbolo


Parte = Union[str, SimboloRotulo]
ESTRIBO, GRAPA = SimboloRotulo("estribo"), SimboloRotulo("grapa")

# Medidas en alturas de letra (h, la de las mayúsculas): las mismas de la app
LADO = 0.8              # □: lado; ◁: alto
ANCHO_GRAPA = 0.55      # ◁: ancho
ANTES = 0.3             # texto → símbolo: la letra inclinada avanza ~0.27·h arriba
DESPUES = 0.25          # símbolo → texto
BAJO_BASE, INCLINACION = 0.3, 0.15   # holgura de la caja: bajo la línea base y por la inclinación


@dataclass
class RotuloCompuesto:
    textos: List[Tuple[str, P2, Alinear]] = field(default_factory=list)   # (texto, punto, alineación); línea base salvo «centro»
    simbolos: List[Tuple[List[P2], bool]] = field(default_factory=list)   # (puntos, cerrado)
    ancho: float = 0.0
    caja: Tuple[float, float, float, float] = (0.0, 0.0, 0.0, 0.0)


def _normalizar(partes: Sequence[Parte]) -> List[Parte]:
    out: List[Parte] = []
    for q in partes:
        if isinstance(q, str) and out and isinstance(out[-1], str):
            out[-1] = out[-1] + q
        elif q != "":
            out.append(q)
    return out


def _disponer(partes: Sequence[Parte], h: float, factor: float = 1.0) -> Tuple[List[Tuple[Any, float]], float]:
    """Piezas (texto o símbolo, x desde 0) y ancho total."""
    ps, piezas, x = _normalizar(partes), [], 0.0
    for i, q in enumerate(ps):
        if isinstance(q, str):
            ini, cuerpo, fin = re.match(r"^(\s*)(.*?)(\s*)$", q, re.S).groups()   # type: ignore[union-attr]
            x += ancho_romans(ini, h, factor)
            if cuerpo:
                piezas.append((cuerpo, x))
                x += ancho_romans(cuerpo, h, factor)
            x += ancho_romans(fin, h, factor)
            continue
        prev = ps[i - 1] if i else None
        sig = ps[i + 1] if i + 1 < len(ps) else None
        if prev is not None and not (isinstance(prev, str) and prev[-1:].isspace()):
            x += ANTES * h
        piezas.append((q, x))
        x += (LADO if q.simbolo == "estribo" else ANCHO_GRAPA) * h
        if sig is not None and not (isinstance(sig, str) and sig[:1].isspace()):
            x += DESPUES * h
    return piezas, x


def ancho_rotulo(partes: Sequence[Parte], h: float, factor: float = 1.0) -> float:
    """Ancho del rótulo de altura de letra ``h`` (con el factor de ancho del estilo de texto)."""
    return _disponer(partes, h, factor)[1]


def _trazos_simbolo(s: Simbolo, a: float, y: float, h: float) -> List[Tuple[List[P2], bool]]:
    lado = LADO * h
    if s == "estribo":
        return [([(a, y), (a + lado, y), (a + lado, y + lado), (a, y + lado)], True),
                ([(a + 0.2 * lado, y + lado), (a + 0.6 * lado, y + 0.6 * lado)], False)]   # gancho a 135°
    g = ANCHO_GRAPA * h
    return [([(a + g, y), (a, y + lado / 2), (a + g, y + lado)], False)]


def componer_rotulo(partes: Sequence[Parte], x: float, y: float, h: float, alinear: Alinear = "izq",
                    factor: float = 1.0) -> RotuloCompuesto:
    """El rótulo con su línea base en ``y``; ``x`` es su borde izquierdo, su centro o su borde derecho."""
    piezas, ancho = _disponer(partes, h, factor)
    x0 = x - ancho / 2 if alinear == "centro" else x - ancho if alinear == "der" else x
    r = RotuloCompuesto(ancho=ancho, caja=(x0, y - BAJO_BASE * h, x0 + ancho + INCLINACION * h, y + h))
    if (len(piezas) == 1 and isinstance(piezas[0][0], str) and piezas[0][1] < 1e-9
            and abs(ancho_romans(piezas[0][0], h, factor) - ancho) < 1e-9):
        t = piezas[0][0]
        r.textos.append((t, (x, y + h / 2) if alinear == "centro" else (x, y), alinear))
        return r
    for q, xq in piezas:
        if isinstance(q, str):
            r.textos.append((q, (x0 + xq, y), "izq"))
        else:
            r.simbolos.extend(_trazos_simbolo(q.simbolo, x0 + xq, y, h))
    return r


def dibujar_rotulo(gen: Any, partes: Sequence[Parte], x: float, y: float, capa: str, h: float,
                   alinear: Alinear = "izq") -> RotuloCompuesto:
    """Dibuja el rótulo con un ``GeneradorPlanoAutoCAD``: mide con la altura y el factor de ancho reales del estilo
    (los del diálogo «Exportar a AutoCAD») y escribe cada texto con la altura nominal ``h`` (la que el generador mapea)."""
    h_real = float(getattr(gen, "alturas", {}).get(h, h))
    r = componer_rotulo(partes, x, y, h_real, alinear, float(getattr(gen, "factor_ancho", 1.0) or 1.0))
    for t, (px, py), al in r.textos:
        gen.draw_text_compact(t, px, py, capa, h_text=h, align={"izq": "left", "centro": "center", "der": "right"}[al])
    for pts, cerrado in r.simbolos:
        q = pts + [pts[0]] if cerrado else pts
        for (x1, y1), (x2, y2) in zip(q[:-1], q[1:]):
            gen.linea(x1, y1, x2, y2, capa, lt="Continuous")
    return r


def partes_estribos(n_estribos: int, n_grapas: int, resto: str) -> List[Parte]:
    """«3□+2◁» y lo que sigue: estribos cerrados y grapas de un juego (sin grapas, solo «3□»)."""
    return [str(n_estribos), ESTRIBO, *([f"+{n_grapas}", GRAPA] if n_grapas else []), resto]
