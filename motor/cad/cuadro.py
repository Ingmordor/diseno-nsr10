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

También los rótulos de armado de las secciones, con la notación de los planos de detalle: «8Ø5/8" + 4Ø1/2"» y
«2□+1◁Ø3/8":1@.05,7@.10,rto@.20 c/ext.» (estribos cerrados y grapas por juego), armados con rotulo_armado.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, Hashable, List, Optional, Sequence, Tuple

from .autocad_engine import (H_TXT_ACERO, H_TXT_GEN, H_TXT_TITULO, LAY_ACERO, LAY_CUADRO, LAY_TEXTO_GEN, LAY_TITULOS,
                             GeneradorPlanoAutoCAD, formatear_cota)
from .fuente import ancho_romans
from .rotulo_armado import Parte, ancho_rotulo, dibujar_rotulo, partes_estribos

PAD = 0.25              # m, holgura del contenido dentro de su celda
ALTO_NIVEL = 0.35       # fila NIVEL (nombres)
ANCHO_FC = 0.36         # columna del f'c (texto vertical) y «RESISTENCIA»
ANCHO_PISOS = 0.40      # columna de los pisos (texto vertical)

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
    ancho = max(ancho, max(ancho_romans(n, H_TXT_TITULO) for n in nombres) + 2 * PAD)
    altos = [max(max(c.alto for c in f.celdas.values()) + 2 * PAD, ancho_romans(texto_pisos(f.pisos, niveles), H_TXT_GEN) + 2 * PAD)
             for f in arriba_abajo]
    x_fc = x0 + ANCHO_PISOS                                            # columna del f'c
    xd = x_fc + ANCHO_FC                                               # inicio de las celdas de datos
    x1 = xd + ancho * len(nombres)
    y_niv = y0 - sum(altos)                                            # borde superior de la fila NIVEL
    y1 = y_niv - ALTO_NIVEL
    capa = LAY_CUADRO                                                  # marco, divisiones y títulos de fila: amarillo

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
        gen.draw_text_compact(f"f'c = {fc:g} kgf/cm²", x_fc + ANCHO_FC / 2, (ya + yb) / 2, capa, rot_deg=90.0)

    gen.draw_text_compact(f"%%U{titulo}", x0, y1 - 0.30, LAY_TITULOS, h_text=H_TXT_TITULO, align="left")
    gen.draw_text_compact(f"ESC.=1/{int(round(gen.escala))}", x0, y1 - 0.44, LAY_TEXTO_GEN, align="left")
    return {"ancho": round(x1 - x0, 3), "alto": round(y0 - y1, 3), "filas": len(filas), "elementos": len(nombres)}


# ----------------------------------------------------------------------------------------------- rótulos de armado
# Con el compositor común (rotulo_armado, el mismo de la app: lib/rotuloArmado.ts): el acero es un solo texto y los
# estribos llevan □ y ◁ del tamaño de la letra, con los textos medidos con su ancho real.
def ancho_rotulo_acero(texto_acero: str, h: float = H_TXT_ACERO, factor: float = 1.0) -> float:
    return ancho_rotulo([texto_acero], h, factor)


def rotulo_acero(gen: GeneradorPlanoAutoCAD, texto_acero: str, xc: float, y: float, h: float = H_TXT_ACERO) -> None:
    """«8Ø5/8" + 4Ø1/2"» centrado en (xc, y): un solo texto."""
    dibujar_rotulo(gen, [texto_acero], xc, y - h / 2, LAY_TEXTO_GEN, h, "centro")


_ZUNCHO = re.compile(r"^\s*(?:Zuncho|Espiral)\b")


def _notacion_cotas(t: str) -> str:
    """Cada medida en metros con la notación del plano: 0.050 → .05, 0.075 → .075."""
    return re.sub(r"\d*\.\d+", lambda q: formatear_cota(float(q.group())), t)


def texto_distribucion(texto: str) -> Tuple[str, str]:
    """Distribución de estribos del motor (columnas/confinamiento.py, Espaciamiento.texto) con la notación del plano;
    la misma regla que textoDistribucion de la app (lib/planoColumna.ts), fijada por tests/test_rotulo_estribos_columna.py:

    «Estribos Ø3/8": 1@0.05, 7@0.075, Rto@0.125»            → («Ø3/8"», «1@.05,7@.075,rto@.125 c/ext.»)
    «Estribos Ø3/8": @0.10 en toda la altura (el 1.º a 0.05)» → («Ø3/8"», «1@.05,rto@.10 c/ext.»)
    «Estribos Ø3/8": @0.10 en toda la altura»                 → («Ø3/8"», «1@.10,rto@.10 c/ext.»): el 1.º también a S
    «… Rto@0.25 (@0.10 en empalme)»                         → («Ø3/8"», «1@.05,8@.10,rto@.25 c/ext. (@.10 en empalme)»)
    «Zuncho Ø3/8": @0.050 continuo, …»                      → («Ø3/8"», «@.05»): paso continuo, sin «c/ext.»"""
    m = re.match(r"^\s*(?:Estribos|Zuncho|Espiral)?\s*(Ø[^:]+):\s*(.*)$", texto)
    if not m:
        return "", texto
    d, cuerpo = m.group(1).strip(), m.group(2).strip()
    if _ZUNCHO.match(texto):
        p = re.search(r"@\s*(\d*\.\d+)", cuerpo)
        return d, f"@{formatear_cota(float(p.group(1)))}" if p else cuerpo
    nota = re.search(r"\s*\((@[^)]*en empalme)\)\s*$", cuerpo)       # va después de «c/ext.»
    if nota:
        cuerpo = cuerpo[:nota.start()]
    toda = re.match(r"^@\s*(\d*\.\d+)\s+en toda la altura(?:\s*\(el 1\.º a (\d*\.\d+)\))?", cuerpo)
    if toda:                                          # confinada en toda la altura: el 1.º siempre escrito
        cuerpo = f"1@{toda.group(2) or toda.group(1)},rto@{toda.group(1)}"
    dist = re.sub(r"\s*,\s*", ",", re.sub(r"Rto\.?@", "rto@", _notacion_cotas(cuerpo), flags=re.I))
    return d, f"{dist} c/ext." + (f" ({_notacion_cotas(nota.group(1))})" if nota else "")


def partes_rotulo_estribos(n_est: int, n_grap: int, texto: str) -> List[Parte]:
    """«2□+1◁Ø3/8":1@.05,7@.10,rto@.20 c/ext.»: estribos cerrados (□) y grapas (◁) por juego y su distribución. El
    zuncho, sin juego: «Zuncho Ø3/8"@.05»."""
    d, dist = texto_distribucion(texto)
    if _ZUNCHO.match(texto):
        return [f"Zuncho {d}{dist}"]
    return partes_estribos(n_est, n_grap, f"{d}:{dist}" if d else dist)


def ancho_rotulo_estribos(n_est: int, n_grap: int, texto: str, h: float = H_TXT_ACERO, factor: float = 1.0) -> float:
    return ancho_rotulo(partes_rotulo_estribos(n_est, n_grap, texto), h, factor)


def rotulo_estribos(gen: GeneradorPlanoAutoCAD, n_est: int, n_grap: int, texto: str, xc: float, y: float, h: float = H_TXT_ACERO) -> None:
    """«2□+1◁Ø3/8":1@.05,7@.10,rto@.20 c/ext.» centrado en (xc, y)."""
    dibujar_rotulo(gen, partes_rotulo_estribos(n_est, n_grap, texto), xc, y - h / 2, LAY_TEXTO_GEN, h, "centro")
