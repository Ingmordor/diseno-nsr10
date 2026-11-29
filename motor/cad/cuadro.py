# -*- coding: utf-8 -*-
"""
Cuadro de elementos verticales (columnas y placas) como en los planos de estructuras:

    ┌─────────┬────┬───────────┬───────────┐
    │ 3ER.    │    │  sección  │  sección  │   ← pisos superiores arriba
    │ PISO A  │f'c │  rótulos  │  rótulos  │
    ├─────────┤    ├───────────┼───────────┤
    │ 1ER. Y  │    │  sección  │  sección  │
    │ 2DO.    │    │  rótulos  │           │
    ├─────────┼────┼───────────┼───────────┤
    │  NIVEL  │RES.│    C-1    │    C-2    │
    └─────────┴────┴───────────┴───────────┘
    CUADRO DE COLUMNAS
    ESC.=1/25

Los pisos seguidos con el mismo armado en todos sus elementos forman una sola fila, con su nombre ordinal («1ER. Y 2DO.
PISO», «3ER. PISO A AZOTEA»); el f'c va en vertical y se une en las filas seguidas que lo comparten. Todas las celdas de
datos tienen el mismo ancho y cada fila el alto de su celda más alta; las celdas sin elemento quedan vacías. El
contenido de cada celda lo dibuja quien llama, centrado en el punto que se le pasa.

También los rótulos de armado de las secciones, con la notación de los planos de detalle: «•8Ø5/8" + •4Ø1/2"» (punto
del color de su diámetro) y «2▢+1◁ Ø3/8": 1@.05; 7@.10; R@.20 c/e» (estribos cerrados y grapas por juego).
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, Hashable, List, Optional, Sequence, Tuple

from .autocad_engine import H_TXT_GEN, H_TXT_TITULO, LAY_ACERO, LAY_TEXTO_GEN, LAY_TITULOS, GeneradorPlanoAutoCAD

PAD = 0.25              # m, holgura del contenido dentro de su celda
ALTO_NIVEL = 0.35       # fila NIVEL (nombres)
ANCHO_FC = 0.36         # columna del f'c (texto vertical) y «RESISTENCIA»
ANCHO_PISOS = 0.40      # columna de los pisos (texto vertical)
ANCHO_CAR = 0.62        # ancho de un carácter ROMANS respecto de su altura

# Color de una barra por su diámetro (índice ACI): 1/2" verde, 5/8" rojo, 3/4" azul, 1" magenta (= lib/planoMuro.ts)
ACI_DIAMETRO: Dict[str, int] = {'1/2"': 3, '5/8"': 1, '3/4"': 5, '1"': 6}


def aci_diametro(d: str) -> Optional[int]:
    return ACI_DIAMETRO.get(d.replace("Ø", "").replace("%%C", "").strip())


@dataclass
class Celda:
    """Contenido de una celda: su tamaño (m) y cómo dibujarlo con su centro en (xc, yc)."""
    ancho: float
    alto: float
    dibujar: Callable[[float, float], None]
    firma: Hashable = None          # pisos seguidos con la misma firma en todas las celdas se unen en una fila


@dataclass
class FilaCuadro:
    """Una fila del cuadro: los pisos que reúne (de abajo hacia arriba), su f'c y las celdas por nombre de elemento."""
    pisos: List[str]
    fc: float
    celdas: Dict[str, Celda] = field(default_factory=dict)


def orden_natural(nombre: str) -> List[Any]:
    """C-2 antes que C-10."""
    return [int(t) if t.isdigit() else t for t in re.split(r"(\d+)", nombre)]


def ordinal(n: int) -> str:
    """1 → «1ER», 2 → «2DO», 7 → «7MO»…"""
    suf = {1: "ER", 2: "DO", 3: "ER", 4: "TO", 5: "TO", 6: "TO", 7: "MO", 8: "VO", 9: "NO", 10: "MO"}
    return f"{n}{suf[n]}" if n in suf else f"{n}°"


def texto_pisos(pisos: Sequence[str], niveles: Sequence[str] = ()) -> str:
    """Nombre de una fila. Con el orden de los niveles (de abajo hacia arriba): «1ER. PISO», «1ER. Y 2DO. PISO»,
    «1ER. AL 4TO. PISO», «3ER. PISO A AZOTEA» (hasta el último). Sin él, con los nombres: «T1», «T1 Y T2», «T1 AL T3»."""
    if all(p in niveles for p in pisos):
        i, j = niveles.index(pisos[0]) + 1, niveles.index(pisos[-1]) + 1
        if i == j:
            return f"{ordinal(i)}. PISO"
        if j == len(niveles):
            return f"{ordinal(i)}. PISO A AZOTEA"
        return f"{ordinal(i)}. {'Y' if j == i + 1 else 'AL'} {ordinal(j)}. PISO"
    if len(pisos) == 1:
        return pisos[0]
    return f"{pisos[0]} {'Y' if len(pisos) == 2 else 'AL'} {pisos[-1]}"


def agrupar_pisos(niveles: Sequence[str], celdas: Dict[str, Dict[str, Celda]], fc: Dict[str, float]) -> List[FilaCuadro]:
    """Filas del cuadro, de abajo hacia arriba: los niveles seguidos (``niveles``, de abajo hacia arriba) con las mismas
    celdas (por su firma) y el mismo f'c se unen. Cada fila dibuja las celdas de su nivel más bajo."""
    filas: List[FilaCuadro] = []
    clave_prev: Optional[Tuple[Any, ...]] = None
    for n in niveles:
        cs = celdas.get(n) or {}
        if not cs:
            continue
        clave = (fc.get(n), tuple(sorted((k, c.firma) for k, c in cs.items())))
        if filas and clave == clave_prev:
            filas[-1].pisos.append(n)
        else:
            filas.append(FilaCuadro(pisos=[n], fc=float(fc.get(n) or 0.0), celdas=dict(cs)))
        clave_prev = clave
    return filas


def dibujar_cuadro(gen: GeneradorPlanoAutoCAD, titulo: str, filas: Sequence[FilaCuadro], x0: float, y0: float,
                   niveles: Sequence[str] = ()) -> Dict[str, Any]:
    """Cuadro con su esquina superior izquierda en (x0, y0) y el título debajo, a la izquierda. ``filas`` de abajo
    hacia arriba (se dibujan con los pisos superiores arriba)."""
    nombres = sorted({k for f in filas for k in f.celdas}, key=orden_natural)
    if not nombres:
        return {"ancho": 0.0, "alto": 0.0}
    arriba_abajo = list(reversed(filas))
    ancho = max(c.ancho for f in filas for c in f.celdas.values()) + 2 * PAD
    ancho = max(ancho, max(len(n) * H_TXT_TITULO * ANCHO_CAR for n in nombres) + 2 * PAD)
    altos = [max(max(c.alto for c in f.celdas.values()) + 2 * PAD, len(texto_pisos(f.pisos, niveles)) * H_TXT_GEN * ANCHO_CAR + 2 * PAD)
             for f in arriba_abajo]
    x_fc = x0 + ANCHO_PISOS                                            # columna del f'c
    xd = x_fc + ANCHO_FC                                               # inicio de las celdas de datos
    x1 = xd + ancho * len(nombres)
    y_niv = y0 - sum(altos)                                            # borde superior de la fila NIVEL
    y1 = y_niv - ALTO_NIVEL
    capa = LAY_TEXTO_GEN

    gen.rectangulo(x0, y1, x1 - x0, y0 - y1, capa)
    gen.linea(x0, y_niv, x1, y_niv, capa)
    for j in range(len(nombres) + 1):
        gen.linea(xd + j * ancho, y0, xd + j * ancho, y1, capa)
    gen.linea(x_fc, y0, x_fc, y1, capa)
    yc = y_niv - ALTO_NIVEL / 2                                        # textos centrados (MIDDLE_CENTER)
    gen.draw_text_compact("NIVEL", x0 + ANCHO_PISOS / 2, yc, capa)
    gen.draw_text_compact("RESISTENCIA", x_fc + ANCHO_FC / 2, yc, capa, h_text=H_TXT_GEN * 0.7)
    for j, n in enumerate(nombres):
        gen.draw_text_compact(n, xd + (j + 0.5) * ancho, yc, LAY_TITULOS, h_text=H_TXT_TITULO)

    # filas: separación, pisos (vertical) y celdas; el f'c se une en las filas seguidas que lo comparten
    y = y0
    tramos_fc: List[Tuple[float, float, float]] = []                  # (f'c, y superior, y inferior)
    for f, alto in zip(arriba_abajo, altos):
        if y < y0 - 1e-9:
            gen.linea(x0, y, x_fc, y, capa)
            gen.linea(xd, y, x1, y, capa)
        gen.draw_text_compact(texto_pisos(f.pisos, niveles), x0 + ANCHO_PISOS / 2, y - alto / 2, capa, rot_deg=90.0)
        for j, n in enumerate(nombres):
            c = f.celdas.get(n)
            if c is not None:
                c.dibujar(xd + (j + 0.5) * ancho, y - alto / 2)
        if tramos_fc and abs(tramos_fc[-1][0] - f.fc) < 1e-6:
            tramos_fc[-1] = (f.fc, tramos_fc[-1][1], y - alto)
        else:
            tramos_fc.append((f.fc, y, y - alto))
        y -= alto
    for fc, ya, yb in tramos_fc:
        if ya < y0 - 1e-9:
            gen.linea(x_fc, ya, xd, ya, capa)
        gen.draw_text_compact(f"f'c = {fc:g} kgf/cm2", x_fc + ANCHO_FC / 2, (ya + yb) / 2, capa, rot_deg=90.0)

    gen.draw_text_compact(f"%%U{titulo}", x0, y1 - 0.30, LAY_TITULOS, h_text=H_TXT_TITULO, align="left")
    gen.draw_text_compact(f"ESC.=1/{int(round(gen.escala))}", x0, y1 - 0.44, LAY_TEXTO_GEN, align="left")
    return {"ancho": round(x1 - x0, 3), "alto": round(y0 - y1, 3), "filas": len(filas), "elementos": len(nombres)}


# ----------------------------------------------------------------------------------------------- rótulos de armado
def _ancho(texto: str, h: float) -> float:
    """Ancho de un tramo de rótulo: más holgado que ANCHO_CAR, porque los tramos se encadenan uno tras otro."""
    return len(texto.replace("%%C", "Ø")) * h * 0.80


def ancho_rotulo_acero(texto_acero: str, h: float = H_TXT_GEN) -> float:
    grupos = [g.strip() for g in texto_acero.split("+") if g.strip()]
    return sum(1.6 * h + _ancho(g, h) for g in grupos) + (len(grupos) - 1) * _ancho(" + ", h)


def rotulo_acero(gen: GeneradorPlanoAutoCAD, texto_acero: str, xc: float, y: float, h: float = H_TXT_GEN) -> None:
    """«•8Ø5/8" + •4Ø1/2"» centrado en (xc, y): cada grupo con un punto del color de su diámetro delante."""
    grupos = [g.strip() for g in texto_acero.split("+") if g.strip()]
    x = xc - ancho_rotulo_acero(texto_acero, h) / 2
    for k, g in enumerate(grupos):
        if k:
            gen.draw_text_compact("+", x + _ancho(" + ", h) / 2, y, LAY_TEXTO_GEN, h_text=h)
            x += _ancho(" + ", h)
        m = re.match(r"^\d+\s*Ø?(.+)$", g)
        gen.color_forzado = aci_diametro(m.group(1)) if m else None
        gen.circulo_cad(x + 0.5 * h, y, 0.35 * h, LAY_ACERO)
        gen.color_forzado = None
        gen.draw_text_compact(g, x + 1.6 * h, y - h / 2, LAY_TEXTO_GEN, h_text=h, align="left")
        x += 1.6 * h + _ancho(g, h)


def texto_distribucion(texto: str) -> Tuple[str, str]:
    """«Estribos Ø3/8": 1@0.05, 7@0.075, Rto@0.125» → («Ø3/8"», «1@.05; 7@.075; R@.125 c/e»)."""
    m = re.match(r"^\s*(?:Estribos|Zuncho|Espiral)?\s*(Ø[^:]+):\s*(.*)$", texto)
    if not m:
        return "", texto
    dist = re.sub(r"(?<![\d.])0\.", ".", m.group(2)).replace("Rto@", "R@").replace(", ", "; ").strip()
    return m.group(1).strip(), f"{dist} c/e"


def ancho_rotulo_estribos(n_est: int, n_grap: int, texto: str, h: float = H_TXT_GEN) -> float:
    d, dist = texto_distribucion(texto)
    w = _ancho(str(n_est), h) + 1.1 * h
    if n_grap:
        w += _ancho(f"+{n_grap}", h) + 1.1 * h
    return w + _ancho(f" {d}: {dist}", h)


def rotulo_estribos(gen: GeneradorPlanoAutoCAD, n_est: int, n_grap: int, texto: str, xc: float, y: float, h: float = H_TXT_GEN) -> None:
    """«2▢+1◁ Ø3/8": 1@.05; 7@.10; R@.20 c/e» centrado en (xc, y): estribos cerrados (▢) y grapas (◁) por juego."""
    d, dist = texto_distribucion(texto)
    x, yb, s = xc - ancho_rotulo_estribos(n_est, n_grap, texto, h) / 2, y - h / 2, 0.8 * h
    gen.draw_text_compact(str(n_est), x, yb, LAY_TEXTO_GEN, h_text=h, align="left")
    x += _ancho(str(n_est), h) + 0.15 * h
    gen.rectangulo(x, yb, s, s, LAY_TEXTO_GEN)                         # ▢ estribo cerrado
    x += 0.95 * h
    if n_grap:
        gen.draw_text_compact(f"+{n_grap}", x, yb, LAY_TEXTO_GEN, h_text=h, align="left")
        x += _ancho(f"+{n_grap}", h) + 0.15 * h
        for (a, b), (c, e) in (((x + s, yb), (x, yb + s / 2)), ((x, yb + s / 2), (x + s, yb + s))):   # ◁ grapa
            gen.linea(a, b, c, e, LAY_TEXTO_GEN)
        x += 0.95 * h
    gen.draw_text_compact(f" {d}: {dist}", x, yb, LAY_TEXTO_GEN, h_text=h, align="left")
