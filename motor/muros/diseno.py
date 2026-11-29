"""Diseño de un muro (pier) según la NTE E.060-2009, con algunos criterios del ACI 318.

- Flexocompresión: D/C biaxial con excentricidad constante sobre la superficie reducida (E.060 9.3.2.2); se informa
  también el D/C a carga axial constante y el diagrama P-M en el plano del momento resultante de cada combinación.
- Corte (11.10 y 21.9.5.3): Vu = Vua·(Mn/Mua), con 1.5 ≤ Mn/Mua ≤ R (mínimo configurable);
  Vc = αc·√f'c·Acv, Vs = ρh·fy·Acv, Vn ≤ 2.6·√f'c·Acv, Ø = 0.85; Acv = t·d con d = 0.8·lm.
- Elementos de borde (21.9.7.4): c ≥ lm / (600·k·δu/hm), δu/hm ≥ 0.005 (k = 1 E.060-2009; k = 1.5 ACI 318-19
  18.10.6.2 y propuesta de actualización de la E.060); c con εc = 0.003 (curva M-φ con Pu). Longitud de confinamiento:
  máx(c − 0.1·lm, c/2); altura: máx(lm, Mu/4Vu). Criterio por esfuerzos 21.9.7.5: σ = Pu/Ag + Mu·y/I ≥ 0.2·f'c.
- Cuantías (11.10.7 y 11.10.10): ρh ≥ 0.0025, ρv ≥ 0.0025 + 0.5(2.5 − hm/lm)(ρh − 0.0025) ≥ 0.0025; s ≤ 3t, 40 cm.
- Refuerzo transversal del borde: Ash ≥ máx(0.3(Ag/Ach − 1), 0.09)·s·bc·f'c/fyt y s ≤ mín(b/3, factor·db, so, 25)
  según E.060 21.9.7.6 y ACI 318 18.10.6.4.

Cargas: P con compresión positiva (tonf), M2 y M3 (tonf·m) y V2, V3 (tonf) en los ejes locales del pier.
"""
from __future__ import annotations

import math
import re
from dataclasses import asdict, dataclass, replace
from typing import Any, Dict, List, Optional

import numpy as np

from .curvatura import MomentoCurvatura
from .interaccion import OpcionesInteraccion, SuperficieInteraccion
from .materiales import MaterialesMuro
from .seccion import OpcionesArmado, SeccionMuro, area_barra, diam_barra

_SISMO = re.compile(r"(S[XYDE]|SIS|SDX|SDY|EQ|CS\b|\bE[XY]\b|SPEC|DIN)", re.IGNORECASE)


def columnas_zona(barras: List[Any], p: Any) -> List[float]:
    """Posiciones (cm, a lo largo del paño) de las columnas de barras de una zona de borde, ordenadas."""
    ux, uy = p.dir
    return sorted({round((q.x - p.x1) * ux + (q.y - p.y1) * uy, 1) for q in barras})


def estribos_zona(n_cols: int, n_cerrados: int) -> tuple[List[tuple[int, int]], List[int]]:
    """Regla única de detallado de la zona de borde (la misma que dibuja la app en el modo ARMADO):
    estribos cerrados (índices de columna de inicio y fin) y grapas en las demás columnas.

    1 estribo: de la primera a la última columna. 2 estribos: se traslapan en el tramo central entre dos columnas
    vecinas (ambas ramas sobre barras). Toda columna que no es rama de un estribo lleva una grapa."""
    if n_cols < 2:
        return [], []
    if n_cerrados >= 2 and n_cols >= 4:
        m = (n_cols - 1) // 2
        anillos = [(0, m + 1), (m, n_cols - 1)]
    else:
        anillos = [(0, n_cols - 1)]
    ramas = {i for a in anillos for i in a}
    return anillos, [i for i in range(n_cols) if i not in ramas]


HX_ESPESOR = 35.0   # cm: barras apoyadas a través del espesor del muro (E.060 21.6.4.2; app: piezasMuro.HX_ESPESOR)
TOL_TRASLAPE = 0.5   # cm: tolerancia constructiva del traslape entre estribos (app: piezasMuro.parametrosZona)


def tramos_estribos(n_cols: int, n: int) -> List[tuple[int, int]]:
    """n estribos cerrados encadenados de la primera a la última columna; cada uno se traslapa con el siguiente en un
    vano (comparten dos columnas de barras). Los vanos se reparten por igual."""
    vanos = n_cols + n - 2
    base, resto = divmod(vanos, n)
    out, i = [], 0
    for k in range(n):
        j = min(n_cols - 1, i + base + (1 if k < resto else 0))
        out.append((i, j))
        i = j - 1
    return out


def disposicion_estribos(cols: List[float], n_pedidos: int, largo_max: float, hx_max: float,
                         extra: float = 0.0, traslape_min: float = 0.0, n_grapas: int = 0,
                         validas: Optional[List[bool]] = None) -> tuple[List[tuple[int, int]], List[int]]:
    """Regla única del refuerzo transversal de una zona de borde (la misma dibuja la app, lib/piezasMuro.ts).

    `cols`: posiciones (cm) de las columnas de barras a lo largo de L. Devuelve los estribos cerrados (columnas de
    inicio y fin) y las columnas con grapa:
      1. Estribos cerrados encadenados de la primera a la última columna: cada uno tan largo como se pueda con
         largo ≤ largo_max (largo = cols[j] − cols[i] + extra) y el siguiente empieza lo bastante atrás para traslaparse
         ≥ traslape_min (y al menos un vano). Si se piden más estribos de los que salen, se reparten por igual.
      2. Grapas solo donde hacen falta para que la distancia entre barras apoyadas lateralmente no pase de hx_max
         (ACI 318-19 18.10.6.4(f), E.060 21.6.4.3): desde cada columna apoyada se salta a la más lejana a ≤ hx_max.
         Así toda barra queda apoyada o a menos de 15 cm libres de una apoyada (ACI 25.7.2.3).
      3. Si se piden más grapas (`n_grapas`, para Ash ⊥ L), cada una va en la columna libre que parte por la mitad el
         mayor vano entre columnas apoyadas.
    Solo llevan grapa las columnas `validas` (con barra en las dos caras).
    """
    N = len(cols)
    if N < 2:
        return [], []
    largo = lambda i, j: cols[j] - cols[i] + extra   # noqa: E731
    anillos: List[tuple[int, int]] = []
    i = 0
    while True:
        j = max([k for k in range(i + 1, N) if largo(i, k) <= largo_max + 1e-6] or [i + 1])
        anillos.append((i, j))
        if j >= N - 1:
            break
        atras = [k for k in range(i + 1, j) if cols[j] - cols[k] + extra >= traslape_min - 1e-6]
        i = max(atras) if atras else j - 1 if j - 1 > i else j
    if n_pedidos > len(anillos) and n_pedidos <= max(1, N - 2):
        anillos = tramos_estribos(N, n_pedidos)
    ok = lambda k: validas is None or validas[k]   # noqa: E731
    apoyadas = sorted({i for par in anillos for i in par})
    grapas: List[int] = []
    for a, b in zip(apoyadas, apoyadas[1:]):
        cur = a
        while cols[b] - cols[cur] > hx_max + 1e-6:
            cand = [k for k in range(cur + 1, b) if cols[k] - cols[cur] <= hx_max + 1e-6 and ok(k)]
            if not cand:
                break
            cur = max(cand)
            grapas.append(cur)
    while len(grapas) < n_grapas:
        sop = sorted(set(apoyadas) | set(grapas))
        libres = [k for k in range(N) if k not in sop and ok(k) and sop[0] < k < sop[-1]]
        if not libres:
            break
        # la que deja más lejos a su vecina apoyada más cercana (parte el mayor vano)
        vecina = lambda k: min(cols[k] - cols[max(q for q in sop if q < k)], cols[min(q for q in sop if q > k)] - cols[k])  # noqa: E731
        grapas.append(max(libres, key=lambda k: (round(vecina(k), 1), -k)))
    return anillos, sorted(grapas)


def tramo_crudo(z: Any, sec: SeccionMuro) -> Optional[tuple[float, float]]:
    """Tramo pedido de una zona sobre el eje de su paño (cm), antes de recortarla en los encuentros: en una esquina llega
    a la cara exterior del cuadrado común (app: piezasMuro.tramoCrudo)."""
    p = next((q for q in sec.paneles if q.id == z.panel), None)
    if p is None:
        return None
    s0, s1 = sec.tramo_corte(p)              # concreto continuo: también el cuadrado de un encuentro cara a cara
    lb = max(15.0, min(s1 - s0, z.largo))
    if z.centro is not None:
        c = max(s0 + lb / 2, min(s1 - lb / 2, z.centro))
        return c - lb / 2, c + lb / 2
    return (s0, min(s1, s0 + lb)) if (z.extremo or 0) == 0 else (max(s0, s1 - lb), s1)


def barras_pierna(z: Any, sec: SeccionMuro) -> List[Any]:
    """Barras que abrazan los estribos de una zona: las de borde en su tramo pedido, también las del cuadrado de la
    esquina que quedó para la otra pierna del elemento en L o T (así sus estribos se traslapan en la esquina)."""
    p = next((q for q in sec.paneles if q.id == z.panel), None)
    tr = tramo_crudo(z, sec)
    if p is None or tr is None:
        return [q for q in sec.barras if q.zona == z.id]
    ux, uy = p.dir
    sz = [(q[0] - p.x1) * ux + (q[1] - p.y1) * uy for q in z.poligono] or [tr[0], tr[1]]
    a, b = min(sz), max(sz)                     # tramo recortado (lo que es suyo)
    cand = []
    for q in sec.barras:
        if q.zona in ("malla", "libre"):
            continue
        s_ = (q.x - p.x1) * ux + (q.y - p.y1) * uy
        o_ = -(q.x - p.x1) * uy + (q.y - p.y1) * ux
        if tr[0] - 0.5 <= s_ <= tr[1] + 0.5 and abs(o_) <= p.t / 2 + 0.5:
            cand.append((s_, q))
    # Del cuadrado de la esquina solo la columna más cercana: el estribo de la pierna se traslapa una columna con el de
    # la otra (con todo el cuadrado no se podría cumplir el traslape mínimo en alas delgadas)
    antes = [s_ for s_, _ in cand if s_ < a - 0.5]
    despues = [s_ for s_, _ in cand if s_ > b + 0.5]
    lo = max(antes) - 1.0 if antes else a - 0.5
    hi = min(despues) + 1.0 if despues else b + 0.5
    # y solo sus barras alineadas con las filas propias (si las caras no coinciden, el estribo cierra en sus barras)
    fila = lambda q: -(q.x - p.x1) * uy + (q.y - p.y1) * ux   # noqa: E731
    propias = [q for s_, q in cand if a - 0.5 <= s_ <= b + 0.5]
    if not propias:
        return []
    fs = [fila(q) for q in propias]
    f_min, f_max = min(fs), max(fs)

    def caras(lado: Any) -> List[Any]:
        # La columna de la esquina solo entra si tiene barra en las dos caras de la pierna
        e = [q for s_, q in cand if lo <= s_ <= hi and lado(s_) and any(abs(f - fila(q)) < 1.5 for f in fs)]
        ok = any(abs(fila(q) - f_min) < 1.5 for q in e) and any(abs(fila(q) - f_max) < 1.5 for q in e)
        return e if ok else []
    return propias + caras(lambda s_: s_ < a - 0.5) + caras(lambda s_: s_ > b + 0.5)


def columnas_con_dos_caras(barras: List[Any], p: Any, cols: List[float]) -> List[bool]:
    """Por columna de barras: si tiene barra en las dos caras del espesor (solo ahí cabe una grapa; app: piezasDeZona)."""
    ux, uy = p.dir
    pos = [((q.x - p.x1) * ux + (q.y - p.y1) * uy, -(q.x - p.x1) * uy + (q.y - p.y1) * ux) for q in barras]
    return [sum(1 for s_, _ in pos if abs(s_ - c) < 0.06) >= 2 for c in cols]


def filas_medias(barras: List[Any], p: Any, cols: List[float], filas: List[float]) -> List[set]:
    """Por columna de barras: las filas intermedias del espesor (no las caras) en que tiene barra."""
    ux, uy = p.dir
    pos = [((q.x - p.x1) * ux + (q.y - p.y1) * uy, -(q.x - p.x1) * uy + (q.y - p.y1) * ux) for q in barras]
    medias = [f for f in filas[1:-1]]
    return [{f for f in medias if any(abs(s_ - c) < 0.06 and abs(o_ - f) < 1.0 for s_, o_ in pos)} for c in cols]


def filas_zona(barras: List[Any], p: Any) -> List[float]:
    """Posiciones (cm, en el espesor del paño) de las filas de barras de una zona de borde, ordenadas."""
    ux, uy = p.dir
    return sorted({round(-(q.x - p.x1) * uy + (q.y - p.y1) * ux, 1) for q in barras})


def _check(nombre: str, valor: float, limite: float, mayor: bool = False) -> Dict[str, Any]:
    """Fila de verificación: valor ≤ límite (o ≥ si ``mayor``)."""
    ok = valor >= limite - 1e-6 if mayor else valor <= limite + 1e-6
    return {"nombre": nombre, "valor": round(valor, 2), "limite": round(limite, 2), "cond": "≥" if mayor else "≤", "cumple": ok}


@dataclass
class CargaMuro:
    combo: str
    P: float            # tonf, compresión +
    M2: float = 0.0
    M3: float = 0.0
    V2: float = 0.0
    V3: float = 0.0
    ubicacion: str = "Bottom"
    sismica: Optional[bool] = None

    @property
    def es_sismica(self) -> bool:
        return bool(self.sismica) if self.sismica is not None else bool(_SISMO.search(self.combo))


@dataclass
class OpcionesDisenoMuro:
    hm: float = 15.0                 # m, altura total del muro sobre la sección crítica
    delta_u: float | None = None     # m, desplazamiento inelástico del tope (None: δu/hm = 0.005)
    R: float = 6.0                   # tope de Mn/Mua (E.060 21.9.5.3)
    amplificacion_min: float = 1.5   # mínimo de Mn/Mua (1.0 = sin mínimo)
    phi_corte: float = 0.85
    # Refuerzo horizontal del alma: cada paño usa su malla (d_malla_h, s_malla_h). Si se dan, estos dos valores la
    # reemplazan en TODOS los paños
    d_horizontal: Optional[str] = None
    s_horizontal: Optional[float] = None  # cm
    d_estribo: str = '3/8"'          # transversal del borde (informativo)
    rec_libre: float = 2.5
    factor_db: float = 8.0           # s ≤ factor·db (E.060: 10; ACI: 6)
    norma_diagrama: str = "E.060"
    # Factor sobre δu/hm en el límite de c de los bordes: 1.0 = E.060-2009 21.9.7.4; 1.5 = ACI 318-19 18.10.6.2(a)
    # (criterio de la propuesta de actualización de la E.060). El mínimo 0.005 se aplica antes del factor.
    factor_desplazamiento: float = 1.0


def verificar_transversal(z: Any, sec: SeccionMuro, mat: MaterialesMuro, factor_db: float = 8.0,
                          d_estribo: str = '3/8"', rec_libre: float = 2.5, rho_h: float = 0.0) -> Dict[str, Any]:
    """Verifica el refuerzo transversal COLOCADO en cada zona de borde (E.060 21.9.7.6, ACI 318 18.10.6.4).

    Lo colocado sigue disposicion_estribos (estribos encadenados de largo ≤ 2 veces su ancho y grapas donde hacen
    falta para hx) y, si la zona tiene una fila media de barras y sus caras quedan a más de 35 cm, una grapa a lo largo
    por estribo que apoya esa fila. Con s = s_estribo:
      - Ash ⊥ L (ramas paralelas a b: 2 por estribo + grapas) ≥ k·s·bc_L
      - Ash ⊥ b (ramas paralelas a L: 2 + grapas a lo largo)   ≥ k·s·bc_b,   k = máx(0.3(Ag/Ach − 1), 0.09)·f'c/fy
      - s ≤ mín(b/3, factor·db, so), so = 10 + (35 − hx)/3 entre 10 y 15 cm
      - hx ≤ mín(35, 2b/3); largo del estribo ≤ 2 veces su ancho; traslape ≥ mín(15, 2b/3)
      - corte: en el núcleo del borde los estribos hacen de refuerzo horizontal, Av ∥ L / s ≥ ρh·b con ρh la cuantía
        horizontal que exige el corte del paño (``rho_h``, E.060 11.10.10.1, ACI 318 R18.10.6.4)
    """
    fc, fy = mat.concreto.fc, mat.acero.fy
    p = next((q for q in sec.paneles if q.id == z.panel), None)
    b_zona = barras_pierna(z, sec)
    db = min((diam_barra(q.d) for q in b_zona), default=diam_barra(z.d))
    d_est = z.d_estribo or d_estribo
    de, Ab_est = diam_barra(d_est), area_barra(d_est)
    b = z.espesor
    # Largo real de la zona (recortada en los encuentros): su extensión a lo largo del paño
    if p is not None and len(z.poligono) >= 3:
        ux_, uy_ = p.dir
        ss_ = [(q[0] - p.x1) * ux_ + (q[1] - p.y1) * uy_ for q in z.poligono]
        L = max(ss_) - min(ss_)
    else:
        L = z.largo
    r = z.rec_libre or rec_libre
    bc_b, bc_L = max(b - 2 * r, 1.0), max(L - 2 * r, 1.0)
    Ag, Ach = b * L, max(bc_b * bc_L, 1e-6)
    k = max(0.3 * (Ag / Ach - 1.0), 0.09) * fc / fy
    s = float(z.s_estribo)
    hx_max = min(35.0, 2.0 * b / 3.0)
    ancho = bc_b - de
    cols = columnas_zona(b_zona, p) if p else []
    validas = columnas_con_dos_caras(b_zona, p, cols) if p else []
    # Traslape mínimo de estribos: mín(15, 2b/3) con 0.5 cm de tolerancia constructiva
    tras_min = min(15.0, 2.0 * b / 3.0) - TOL_TRASLAPE
    anillos, grapas = disposicion_estribos(cols, z.n_estribos_cerrados, 2.0 * ancho, hx_max, db + de, tras_min,
                                           int(getattr(z, "n_grapas", 0) or 0), validas)
    grapas = [i for i in grapas if i not in set(getattr(z, "grapas_omitidas", None) or [])]   # grapas quitadas a mano
    apoyadas = sorted({i for par in anillos for i in par} | set(grapas))
    hx = max((cols[j] - cols[i] for i, j in zip(apoyadas, apoyadas[1:])), default=bc_L)
    # En el espesor (E.060 21.6.4.2): las caras apoyadas por las ramas de los estribos a ≤ 35 cm; solo si quedan más
    # lejos, una grapa a lo largo por estribo une las barras medias de sus dos columnas extremas (app: piezasDeZona).
    # Así el armado va en las caras y no hay armado interior en espesores habituales
    filas = filas_zona(b_zona, p) if p else []
    n_gl = 0
    hx_b = 0.0
    if len(filas) >= 2:
        hx_b = filas[-1] - filas[0]
        if len(filas) > 2 and hx_b > HX_ESPESOR + 1e-6:
            medias = filas_medias(b_zona, p, cols, filas)
            n_gl = sum(1 for i, j in anillos if medias[i] & medias[j])
            if n_gl == len(anillos):
                hx_b = float(np.max(np.diff(filas)))
    hx_o = max(hx, hx_b)
    s_o = max(10.0, min(15.0, 10.0 + (35.0 - hx_o) / 3.0))
    s_max = min(b / 3.0, factor_db * db, s_o)
    ramas_b = 2 * len(anillos) + len(grapas)          # paralelas a b: resisten ⊥ a L
    ramas_L = 2 + (1 if n_gl == len(anillos) and n_gl else 0)   # paralelas a L en cualquier corte: resisten ⊥ a b
    area_b, area_L = ramas_b * Ab_est, ramas_L * Ab_est
    # Piezas dibujadas a mano: un estribo suma 2 ramas en cada dirección; una grapa, 1 rama a lo largo de la recta
    # que une sus dos barras (paralela a b si las barras están a distinta profundidad, paralela a L si no)
    n_extra_E = n_extra_G = 0
    if p is not None:
        ux, uy = p.dir
        for ex in getattr(z, "extras", None) or []:
            a_e = ex.get("a") or [0.0, 0.0]
            b_e = ex.get("b") or [0.0, 0.0]
            Ab_e = area_barra(ex.get("d") or d_est)
            if ex.get("tipo") == "E":
                n_extra_E += 1
                ramas_b += 2
                ramas_L += 2
                area_b += 2 * Ab_e
                area_L += 2 * Ab_e
            else:
                n_extra_G += 1
                dx, dy = b_e[0] - a_e[0], b_e[1] - a_e[1]
                d_L = abs(dx * ux + dy * uy)
                d_b = abs(-dx * uy + dy * ux)
                if d_b >= d_L:
                    ramas_b += 1
                    area_b += Ab_e
                else:
                    ramas_L += 1
                    area_L += Ab_e
    Ash_b, Ash_L = k * s * bc_L, k * s * bc_b
    # Largo del estribo más largo (entre ramas extremas, al eje del estribo) frente a su ancho
    largo = max((cols[j] - cols[i] for i, j in anillos), default=bc_L) + db + de
    traslapes = [cols[a[1]] - cols[c[0]] + db + de for a, c in zip(anillos, anillos[1:])]
    traslape = min(traslapes) if traslapes else None
    traslape_min = tras_min
    # Peso por metro de altura (kg/m): estribos (perímetro), grapas (ancho) y grapas a lo largo, con 12·de de ganchos
    largo_barra = (sum(2 * (cols[j] - cols[i] + db + de + ancho) for i, j in anillos) + len(grapas) * ancho
                   + n_gl * (largo - db - de) + 12 * de * (len(anillos) + len(grapas) + n_gl))
    kg_m = largo_barra / 100.0 * Ab_est * 0.785 * 100.0 / s
    checks = [
        _check("s ≤ b/3", s, b / 3.0),
        _check(f"s ≤ {factor_db:g}·db", s, factor_db * db),
        _check("s ≤ so", s, s_o),
        _check("hx", hx, hx_max),
        _check("hx en el espesor", hx_b, HX_ESPESOR),
        _check("Ash ⊥ L (cm²)", area_b, Ash_b, mayor=True),
        _check("Ash ⊥ b (cm²)", area_L, Ash_L, mayor=True),
        _check("largo / ancho del estribo", largo / max(ancho, 1.0), 2.0),
    ]
    if traslape is not None:
        checks.append(_check("traslape de estribos", traslape, traslape_min, mayor=True))
    if rho_h > 0:
        checks.append(_check("Av ∥ L / s corte (cm²/m)", 100.0 * area_L / s, 100.0 * rho_h * b, mayor=True))
    return {
        "zona": z.id, "b": b, "L": round(L, 1), "estribo": d_est, "s_prov": round(s, 1),
        "s": max(5.0, math.floor(s_max / 2.5) * 2.5), "s_max": round(s_max, 1), "s_b3": round(b / 3.0, 1),
        "s_o": round(s_o, 1), "hx": round(hx, 1), "hx_max": round(hx_max, 1),
        "ramas_b": ramas_b, "ramas_L": ramas_L, "Ash_b": round(Ash_b, 2), "Ash_L": round(Ash_L, 2),
        "n_estribos_cerrados": len(anillos), "grapas": len(grapas) + n_gl, "grapas_L": n_gl,
        "estribos_extra": n_extra_E, "grapas_extra": n_extra_G,
        "l_pata": round(largo, 1), "l_pata_max": round(2.0 * ancho, 1), "rho_h": round(rho_h, 5), "kg_m": round(kg_m, 2),
        "checks": checks, "cumple": all(c["cumple"] for c in checks),
    }


def proponer_estribos(sec: SeccionMuro, mat: MaterialesMuro, factor_db: float = 8.0,
                      rho_h: Optional[Dict[str, float]] = None) -> SeccionMuro:
    """Estribos y grapas de cada zona de borde: de lo que cumple verificar_transversal (estribo Ø3/8" o Ø1/2",
    s = 15, 12.5, 10 o 7.5 cm y grapas añadidas por Ash ⊥ L), lo más liviano en kg por metro de altura; a igual peso, la
    mayor s. Con barras mayores que Ø1", estribo Ø1/2" (E.060 7.10.5.1). `rho_h`: cuantía horizontal que exige el corte
    en cada paño (DisenoMuro.rho_h_requerido). Si nada cumple, s = 5 cm y, si aún falla, lo más cercano; la verificación
    lo informa."""
    rho_h = rho_h or {}
    for z in sec.zonas:
        r = rho_h.get(z.panel, 0.0)
        db_max = max((diam_barra(q.d) for q in barras_pierna(z, sec)), default=diam_barra(z.d))
        ds = ('3/8"', '1/2"') if db_max <= 2.6 else ('1/2"',)
        z.n_estribos_cerrados, z.grapas_omitidas = 1, []

        def buscar(separaciones: tuple) -> Optional[tuple]:
            mejor = None
            for d in ds:
                for s_ in separaciones:
                    for g in range(0, 13):
                        z.d_estribo, z.s_estribo, z.n_grapas = d, s_, g
                        v = verificar_transversal(z, sec, mat, factor_db, rho_h=r)
                        if v["grapas"] - v["grapas_L"] < g:
                            break                      # ya no caben más grapas
                        if v["cumple"]:
                            clave = (v["kg_m"], -s_)
                            if mejor is None or clave < mejor[0]:
                                mejor = (clave, d, s_, g)
                            break                      # con más grapas solo pesa más
            return mejor
        mejor = buscar((15.0, 12.5, 10.0, 7.5)) or buscar((5.0,))
        if mejor:
            _, z.d_estribo, z.s_estribo, z.n_grapas = mejor
        else:
            z.d_estribo, z.n_grapas = ds[-1], 12
            z.s_estribo = max(5.0, math.floor(verificar_transversal(z, sec, mat, factor_db, rho_h=r)["s_max"] / 2.5) * 2.5)
            z.n_grapas = verificar_transversal(z, sec, mat, factor_db, rho_h=r)["grapas"]
    return sec


class DisenoMuro:
    def __init__(self, sec: SeccionMuro, mat: MaterialesMuro, cargas: List[CargaMuro],
                 op: OpcionesDisenoMuro | None = None) -> None:
        self.sec, self.mat, self.cargas = sec, mat, cargas
        self.op = op or OpcionesDisenoMuro()
        self.sup = SuperficieInteraccion(sec, mat, OpcionesInteraccion(norma=self.op.norma_diagrama))
        self.mc = MomentoCurvatura(sec, mat)

    # ---------------------------------------------------------- geometría
    def _paneles_dir(self, eje: str) -> List[Any]:
        """Paños paralelos al eje local (2 → x, 3 → y), respetando p.eje_corte si fue asignado manualmente."""
        out = []
        for p in self.sec.paneles:
            ec = getattr(p, "eje_corte", "auto")
            if ec == "ninguno":
                continue
            if ec in ("2", "3"):
                if ec == eje:
                    out.append(p)
                continue
            ux, uy = p.dir
            if (eje == "2" and abs(ux) > 0.9) or (eje == "3" and abs(uy) > 0.9):
                out.append(p)
        return out

    def _lm(self, eje: str) -> float:
        xmin, ymin, xmax, ymax = self.sec.limites()
        return (xmax - xmin) if eje == "2" else (ymax - ymin)

    def _malla_h_panel(self, p: Any) -> tuple[str, float, int]:
        """(diámetro, espaciamiento, cortinas) del refuerzo horizontal en el paño p: el suyo, salvo que las opciones
        fijen uno para todos los paños."""
        return self.op.d_horizontal or p.d_malla_h, float(self.op.s_horizontal or p.s_malla_h), int(p.cortinas)

    # ------------------------------------------------------------- flexión
    def flexocompresion(self) -> Dict[str, Any]:
        filas = []
        for c in self.cargas:
            dc = self.sup.dc(c.P, c.M2, c.M3, "reducido")
            # Método radial (como ETABS): la capacidad está en el mismo rayo de la demanda, a 1/dc de ella
            cap = (lambda v: round(v / dc, 3)) if 0.0 < dc < math.inf else (lambda v: None)
            # Carga axial constante: capacidad en la dirección del momento resultante a la misma Pu
            dc_p, md = self.sup.dc_carga_constante(c.P, c.M2, c.M3, "reducido")
            psi = self.sup.angulo_momento(c.M2, c.M3)
            filas.append({"combo": c.combo, "ubicacion": c.ubicacion, "P": c.P, "M2": c.M2, "M3": c.M3,
                          "dc": round(dc, 3), "phiPn": cap(c.P), "phiM2": cap(c.M2), "phiM3": cap(c.M3),
                          "psi": round(psi, 2), "MR": round(math.hypot(c.M2, c.M3), 3),
                          "dc_p": round(dc_p, 3), "phiMn_P": round(md, 3),
                          "plano": {"nominal": self.sup.diagrama_plano(psi, "nominal"),
                                    "reducido": self.sup.diagrama_plano(psi, "reducido")}})
        dc_max = max((f["dc"] for f in filas), default=0.0)
        return {"filas": filas, "dc": dc_max, "cumple": dc_max <= 1.0}

    # --------------------------------------------------------------- corte
    def corte(self) -> Dict[str, Any]:
        fc, fy = self.mat.concreto.fc, self.mat.acero.fy
        hm = self.op.hm * 100.0
        out: Dict[str, Any] = {}
        for eje, comp_v, comp_m in (("2", "V2", "M3"), ("3", "V3", "M2")):
            pans = self._paneles_dir(eje)
            if not pans:
                continue
            lm = self._lm(eje)
            filas_p = []
            Vc = Vs = Vmax = 0.0
            for p in pans:
                d_h, s_h, cort_h = self._malla_h_panel(p)
                Ab = area_barra(d_h)
                # Longitud resistente: todo el concreto continuo en la dirección del paño, encuentros incluidos
                s_ini, s_fin = self.sec.tramo_corte(p)
                lw = max(s_fin - s_ini, p.largo)
                d = 0.8 * lw
                acv = p.t * d
                r = hm / lw if lw > 0 else 99.0
                ac = 0.80 if r <= 1.5 else (0.53 if r >= 2.0 else 0.80 - 0.54 * (r - 1.5))
                rho_h = cort_h * Ab / (p.t * s_h) if (p.t * s_h) > 0 else 0.0
                vc_p = ac * math.sqrt(fc) * acv
                vs_p = rho_h * fy * acv
                vmax_p = 2.6 * math.sqrt(fc) * acv
                vn_p = min(vc_p + vs_p, vmax_p)
                phivn_p = self.op.phi_corte * vn_p / 1000.0
                Vc += vc_p
                Vs += vs_p
                Vmax += vmax_p
                filas_p.append({
                    "panel": p.id, "lw": round(lw, 1), "t": p.t, "d": round(d, 1), "alfa_c": round(ac, 3),
                    "s_ini": round(s_ini, 2), "s_fin": round(s_fin, 2),
                    "rho_h": round(rho_h, 5), "Vc": round(vc_p / 1000.0, 2), "Vs": round(vs_p / 1000.0, 2),
                    "phiVn": round(phivn_p, 2),
                })
            Vn = min(Vc + Vs, Vmax)
            phiVn = self.op.phi_corte * Vn / 1000.0
            filas = []
            for c in self.cargas:
                Vua = abs(getattr(c, comp_v))
                Mua = getattr(c, comp_m)
                fac = 1.0
                Mn = None
                inter = prob = None
                if c.es_sismica and abs(Mua) > 1e-6:
                    m2, m3 = (0.0, Mua) if comp_m == "M3" else (Mua, 0.0)
                    psi = self.sup.angulo_momento(m2, m3)
                    # Mn en la curva nominal del eje, a la Pu de la combinación y del lado del signo de Mua
                    inter = self.sup.interseccion(c.P, psi, "nominal")
                    Mn = inter["M"] if inter else self.sup.momento_capacidad(c.P, m2, m3, "nominal")
                    prob = self.sup.interseccion(c.P, psi, "probable")
                    fac = min(max(Mn / abs(Mua), self.op.amplificacion_min), self.op.R)
                Vu = Vua * fac
                filas.append({"combo": c.combo, "ubicacion": c.ubicacion, "P": c.P, "Vua": round(Vua, 3),
                              "Mua": round(Mua, 3), "Mn": round(Mn, 2) if Mn is not None else None,
                              "chi": round(Mn / abs(Mua), 3) if Mn is not None else None,
                              "interseccion": inter, "Mpr": prob["M"] if prob else None, "factor": round(fac, 3),
                              "Vu": round(Vu, 3), "dc": round(Vu / phiVn, 3) if phiVn > 0 else math.inf})
            dc = max((f["dc"] for f in filas), default=0.0)
            gob = max(range(len(filas)), key=lambda i: filas[i]["dc"]) if filas else None
            out[eje] = {"lm": round(lm, 1), "paneles": filas_p, "gobernante": gob, "Vc": round(Vc / 1000, 2), "Vs": round(Vs / 1000, 2),
                        "Vn_max": round(Vmax / 1000, 2), "phiVn": round(phiVn, 2), "filas": filas, "dc": dc,
                        "cumple": dc <= 1.0}
        return out

    # ------------------------------------------------------------- bordes
    def _lb_actual_en_direccion(self, theta: float) -> float:
        """Longitud actual de zona de borde (cm) en el extremo comprimido para el ángulo theta."""
        th = math.radians(theta)
        ux, uy = math.cos(th), math.sin(th)
        best = 0.0
        pts = [pt for pg in self.sec.poligonos for pt in pg]
        if not pts:
            return 0.0
        ext = max(pt[0] * ux + pt[1] * uy for pt in pts)
        for z in self.sec.zonas:
            if not z.poligono:
                continue
            zext = max(pt[0] * ux + pt[1] * uy for pt in z.poligono)
            if abs(zext - ext) <= max(z.espesor, 5.0):
                best = max(best, z.largo)
        return round(best, 1)

    def bordes(self) -> Dict[str, Any]:
        fc = self.mat.concreto.fc
        du = self.op.delta_u
        rel = max((du / self.op.hm) if du else 0.005, 0.005)
        k = self.op.factor_desplazamiento
        I33, I22 = self.sec.inercias()
        xmin, ymin, xmax, ymax = self.sec.limites()
        out: Dict[str, Any] = {"delta_hm": round(rel, 5), "factor": k, "planos": [], "biaxial": []}
        for eje, comp, thetas in (("2", "M3", (0.0, 180.0)), ("3", "M2", (90.0, 270.0))):
            if not self._paneles_dir(eje):
                continue
            lm = self._lm(eje)
            c_lim = lm / (600.0 * k * rel)
            comp_v = "V2" if eje == "2" else "V3"
            for th in thetas:
                signo = 1 if th in (0.0, 90.0) else -1
                peor = None
                sigma_max = None      # criterio por esfuerzos (21.9.7.5): el mayor de todas las combinaciones
                for c in self.cargas:
                    M = getattr(c, comp)
                    if not c.es_sismica or M * signo <= 0:
                        continue
                    r = self.mc.eje_neutro(c.P, th)
                    if r is None:
                        continue
                    I = I33 if eje == "2" else I22
                    y = (xmax if th == 0 else -xmin) if eje == "2" else (ymax if th == 90 else -ymin)
                    sigma = c.P * 1000 / self.sec.area + abs(M) * 1e5 * y / max(I, 1e-6)
                    fila = {"combo": c.combo, "ubicacion": c.ubicacion, "P": c.P, "M": M, "V": getattr(c, comp_v),
                            "c": round(r["c"], 2), "es": round(r["es"], 5), "sigma": round(sigma, 2)}
                    if peor is None or fila["c"] > peor["c"]:
                        peor = fila
                    sigma_max = sigma if sigma_max is None else max(sigma_max, sigma)
                if peor is None:
                    # Ninguna combinación sísmica flexiona hacia este lado: c (εc = 0.003) solo depende de Pu y de la
                    # dirección, así que se informa con la de mayor Pu (sísmica si hay), marcada «sin momento»
                    cand = [c for c in self.cargas if c.es_sismica] or list(self.cargas)
                    cr = max(cand, key=lambda c: c.P) if cand else None
                    r = self.mc.eje_neutro(cr.P, th) if cr else None
                    if cr is None or r is None:
                        continue
                    I = I33 if eje == "2" else I22
                    y = (xmax if th == 0 else -xmin) if eje == "2" else (ymax if th == 90 else -ymin)
                    sigma = cr.P * 1000 / self.sec.area
                    peor = {"combo": cr.combo, "ubicacion": cr.ubicacion, "P": cr.P, "M": 0.0, "V": getattr(cr, comp_v),
                            "c": round(r["c"], 2), "es": round(r["es"], 5), "sigma": round(sigma, 2), "sin_momento": True}
                    sigma_max = sigma
                c = peor["c"]
                req = c >= c_lim
                c_medio = c / 2.0
                c_01lw = max(c - 0.1 * lm, 0.0)
                lconf = max(c_01lw, c_medio)
                lb_act = self._lb_actual_en_direccion(th)
                # Altura del borde (21.9.7.4 b): máx(lm, Mu/4Vu) con la combinación crítica
                v_cr = abs(peor["V"])
                h_conf = max(lm, 100.0 * abs(peor["M"]) / (4.0 * v_cr)) if v_cr > 1e-6 else lm
                out["planos"].append({
                    "eje": eje, "theta": th, "lado": ("+2" if th == 0 else "−2") if eje == "2" else ("+3" if th == 90 else "−3"),
                    "lm": round(lm, 1), "c_lim": round(c_lim, 2), "c_lim_e060": round(lm / (600.0 * rel), 2),
                    "critico": peor, "requiere": req, "h_conf": round(h_conf, 1),
                    "l_conf": round(math.ceil(lconf / 5) * 5, 1) if req else 0.0,
                    "l_conf_exacto": round(lconf, 1),
                    "c_medio": round(c_medio, 1),
                    "c_menos_01lw": round(c_01lw, 1),
                    "lb_actual": lb_act, "lb_cumple": (not req) or lb_act >= lconf - 0.5,
                    "sigma_max": round(sigma_max, 2),
                    "sigma_requiere": sigma_max >= 0.2 * fc, "sigma_lim": round(0.2 * fc, 1)})
        # Evaluación biaxial por combinación sísmica (ángulo real del vector momento M3, M2)
        pts = [pt for pg in self.sec.poligonos for pt in pg]
        for c in self.cargas:
            if not c.es_sismica or (abs(c.M3) < 1e-6 and abs(c.M2) < 1e-6):
                continue
            th_b = math.degrees(math.atan2(c.M2, c.M3)) % 360.0
            rad = math.radians(th_b)
            ux, uy = math.cos(rad), math.sin(rad)
            projs = [pt[0] * ux + pt[1] * uy for pt in pts] if pts else [0.0]
            lw_b = (max(projs) - min(projs)) if projs else 100.0
            clim_b = lw_b / (600.0 * k * rel)
            rb = self.mc.eje_neutro(c.P, th_b)
            if rb is None:
                continue
            cb = round(rb["c"], 2)
            req_b = cb >= clim_b
            lconf_b = max(cb - 0.1 * lw_b, cb / 2.0)
            out["biaxial"].append({
                "combo": c.combo, "ubicacion": c.ubicacion, "P": c.P, "M2": c.M2, "M3": c.M3,
                "theta": round(th_b, 1), "lm": round(lw_b, 1), "c": cb, "c_lim": round(clim_b, 2),
                "requiere": req_b, "l_conf": round(lconf_b, 1) if req_b else 0.0,
            })
        return out

    # ------------------------------------------------------------ cuantías
    def cuantias(self) -> Dict[str, Any]:
        hm = self.op.hm * 100.0
        filas = []
        for p in self.sec.paneles:
            d_h, s_h, cort_h = self._malla_h_panel(p)
            Ab = area_barra(d_h)
            rho_h = cort_h * Ab / (p.t * s_h) if (p.t * s_h) > 0 else 0.0
            # malla vertical: barras «malla» dentro del paño
            ux, uy = p.dir
            As = 0.0
            sabs = []
            for b in self.sec.barras:
                if b.zona != "malla":
                    continue
                rx, ry = b.x - p.x1, b.y - p.y1
                s = rx * ux + ry * uy
                o = -rx * uy + ry * ux
                if -1 <= s <= p.largo + 1 and abs(o) <= p.t / 2:
                    As += b.area
                    sabs.append(s)
            # ρv = Av/(t·s) con la separación real de la malla (11.10.10): contar barras entre las zonas la subestima,
            # porque la malla no lleva barra junto a las zonas de borde
            pos = sorted(set(round(s, 1) for s in sabs))
            sv = float(np.median(np.diff(pos))) if len(pos) > 1 else float(p.s_malla_v)
            rho_v = cort_h * area_barra(p.d_malla_v) / (p.t * sv) if As > 0 and sv > 0 else 0.0
            r = hm / p.largo if p.largo else 99.0
            # 11.10.10.3: no necesita ser mayor que el refuerzo horizontal (pesa en muros bajos, hm/lm < 0.5)
            rho_v_min = max(0.0025, min(0.0025 + 0.5 * (2.5 - r) * (rho_h - 0.0025), rho_h))
            s_max = min(3 * p.t, 40.0)
            # Un paño que es todo elemento de borde no tiene alma: sus cuantías son las del borde (transversal_bordes)
            alma = self.sec.largo_alma(p)
            es_borde = alma < 15.0
            cumple_h = es_borde or (rho_h >= 0.0025 - 1e-9 and s_h <= s_max + 0.5)
            cumple_v = es_borde or (rho_v >= rho_v_min - 1e-6 and (sv <= s_max + 0.5 or sv == 0.0))
            filas.append({"panel": p.id, "t": p.t, "es_borde": es_borde, "largo_alma": round(alma, 1),
                          "rho_h": round(rho_h, 5), "rho_v": round(rho_v, 5),
                          "rho_v_min": round(rho_v_min, 5), "s_v": round(sv, 1), "s_h": round(s_h, 1),
                          "d_h": d_h, "d_v": getattr(p, "d_malla_v", '3/8"'), "cortinas": cort_h,
                          "s_max": s_max, "cumple_h": cumple_h, "cumple_v": cumple_v,
                          "cumple": cumple_h and cumple_v})
        return {"filas": filas, "cumple": all(f["cumple"] for f in filas)}

    def rho_h_requerido(self, cor: Optional[Dict[str, Any]] = None) -> Dict[str, float]:
        """Cuantía horizontal que exige el corte en cada paño: ρh = máx(0.0025, (Vu/Ø − Vc)/(fy·Acv)) con el Vu
        amplificado más desfavorable de su dirección (E.060 11.10.10.1)."""
        cor = cor if cor is not None else self.corte()
        fy, out = self.mat.acero.fy, {}
        for eje, r in cor.items():
            vu = max((f["Vu"] for f in r["filas"]), default=0.0)
            acv = sum(q["t"] * q["d"] for q in r["paneles"])
            # Vs útil hasta Vn máx = 2.6√f'c·Acv: más acero no sube la resistencia (falla el concreto, D/C > 1)
            vs = min(max(0.0, vu * 1000.0 / self.op.phi_corte - r["Vc"] * 1000.0), r["Vn_max"] * 1000.0 - r["Vc"] * 1000.0)
            rho = max(0.0025, vs / (fy * acv)) if acv > 0 else 0.0025
            for q in r["paneles"]:
                out[q["panel"]] = max(out.get(q["panel"], 0.0), rho)
        return out

    def transversal_bordes(self, rho_h: Optional[Dict[str, float]] = None) -> List[Dict[str, Any]]:
        """Refuerzo transversal colocado en cada zona de borde (ver verificar_transversal)."""
        rho_h = rho_h if rho_h is not None else self.rho_h_requerido()
        return [verificar_transversal(z, self.sec, self.mat, self.op.factor_db, self.op.d_estribo, self.op.rec_libre,
                                      rho_h.get(z.panel, 0.0))
                for z in self.sec.zonas]

    def disenar(self) -> Dict[str, Any]:
        flex = self.flexocompresion()
        cor = self.corte()
        bor = self.bordes()
        cua = self.cuantias()
        dc_corte = max((v["dc"] for v in cor.values()), default=0.0)
        tb = self.transversal_bordes(self.rho_h_requerido(cor))
        requiere = any(p["requiere"] for p in bor["planos"])
        # Bordes: si se requieren, la zona modelada debe ser tan larga como la exigida y su transversal debe cumplir
        cumple_bordes = (not requiere) or (all(p["lb_cumple"] for p in bor["planos"]) and all(t["cumple"] for t in tb))
        return {
            "flexocompresion": flex, "corte": cor, "bordes": bor, "cuantias": cua, "transversal_bordes": tb,
            "resumen": {"dc_flexion": flex["dc"], "dc_corte": dc_corte, "requiere_bordes": requiere,
                        "cumple_bordes": cumple_bordes,
                        "cumple": flex["cumple"] and dc_corte <= 1.0 and cua["cumple"] and cumple_bordes},
            "opciones": asdict(self.op),
        }


DIAMETROS_BORDE = ('5/8"', '3/4"', '1"', '1 3/8"')


def cadena_cierra(z: Any, sec: SeccionMuro) -> bool:
    """Si los estribos de la zona se pueden encadenar con su geometría de columnas (largo ≤ 2·ancho y traslape
    ≥ mín(15, 2b/3)), con el estribo de la zona. Solo depende de la geometría, no del material."""
    v = verificar_transversal(z, sec, MaterialesMuro.desde(fc=210, fy=4200))
    return all(c["cumple"] for c in v["checks"] if c["nombre"] in ("largo / ancho del estribo", "traslape de estribos"))


def armar_detallado(sec: SeccionMuro, arm: Optional[OpcionesArmado] = None) -> SeccionMuro:
    """Armado automático (SeccionMuro.armar) en el que todos los estribos se pueden encadenar: en un borde cuyas
    columnas fijas (las filas de un paño que lo cruza, en un encuentro L o T) no dejan cerrar la cadena con estribos de
    largo ≤ 2·ancho traslapados ≥ mín(15, 2b/3), sus demás columnas se juntan (12.5, 10 y 7.5 cm) hasta que cierre."""
    arm = arm or OpcionesArmado()
    s_z: Dict[str, float] = {}
    for _ in range(4):
        sec.armar(arm, s_z)
        cambio = False
        for z in sec.zonas:
            if cadena_cierra(z, sec):
                continue
            nuevo = next((x for x in (12.5, 10.0, 7.5) if x < z.s_L - 0.05), None)
            if nuevo is not None:
                s_z[z.id], cambio = nuevo, True
        if not cambio:
            break
    return sec


def proponer_armado(sec: SeccionMuro, mat: MaterialesMuro, cargas: List[CargaMuro],
                    op: OpcionesDisenoMuro | None = None, arm: Optional[OpcionesArmado] = None) -> SeccionMuro:
    """Diseño inicial de la sección con sus cargas (todo se edita después):
      1. Flexocompresión: de los bordes con Ø5/8" a Ø1 3/8" y largo base, +15, +30 o +45 cm, el de menor As que cumple
         (D/C ≤ 1); si ninguno cumple, el de mayor As y el diseño lo informa.
      2. Si se requieren elementos de borde, su largo llega a la longitud de confinamiento (21.9.7.4).
      3. Malla horizontal de cada paño con la cuantía que exige el corte (ρh ≥ 0.25 %, s ≤ 3t, 40 cm); la vertical se
         cierra si no da ρv mín (11.10.10.3).
      4. Estribos y grapas de cada borde: lo más liviano que cumple confinamiento, hx y corte (proponer_estribos).
    """
    op = op or OpcionesDisenoMuro()
    arm = arm or OpcionesArmado()
    base = max(arm.largo_de(p.t) for p in sec.paneles)
    l_min, s_malla = arm.largo_borde or base, arm.s_malla

    def armado(d: str, largo: float) -> OpcionesArmado:
        return replace(arm, d_borde=d, largo_borde=largo, s_malla=s_malla)

    flexion: Dict[tuple, bool] = {}
    orden = list(cargas)      # la combinación que falló primero se revisa primero

    def cumple(d: str, largo: float) -> bool:
        # con el mismo Ø, un borde más largo (más barras) también cumple
        if any(ok and k[0] == d and k[2] == s_malla and k[1] <= largo for k, ok in flexion.items()):
            return True
        if (d, largo, s_malla) not in flexion:
            armar_detallado(sec, armado(d, largo))
            sup = SuperficieInteraccion(sec, mat, OpcionesInteraccion(norma=op.norma_diagrama))
            mala = next((c for c in orden if sup.dc(c.P, c.M2, c.M3, "reducido") > 1.0), None)
            if mala is not None:
                orden.remove(mala)
                orden.insert(0, mala)
            flexion[(d, largo, s_malla)] = mala is None
        return flexion[(d, largo, s_malla)]

    for _ in range(6):        # el largo de confinamiento y la malla vertical dependen del armado anterior
        cand = []
        for d in DIAMETROS_BORDE:
            for extra in (0.0, 15.0, 30.0, 45.0):
                sec.armar(armado(d, l_min + extra))      # As aproximado (sin juntar columnas): solo para ordenar
                cand.append((sum(q.area for q in sec.barras), d, l_min + extra))
        cand.sort()
        # bisección sobre As: el D/C baja al crecer el acero
        lo, hi, elegido = 0, len(cand) - 1, cand[-1]
        while lo <= hi:
            m = (lo + hi) // 2
            if cumple(cand[m][1], cand[m][2]):
                elegido, hi = cand[m], m - 1
            else:
                lo = m + 1
        armar_detallado(sec, armado(elegido[1], elegido[2]))
        dis = DisenoMuro(sec, mat, cargas, op)
        faltan = [q["l_conf"] for q in dis.bordes()["planos"] if not q["lb_cumple"]]
        if faltan:
            l_min = max(l_min, math.ceil(max(faltan) / 5.0) * 5.0)
            continue
        rho = poner_malla_h(dis)
        if all(f["cumple_v"] for f in dis.cuantias()["filas"]) or s_malla <= 10.0:
            break
        s_malla = max(10.0, s_malla - 2.5)
    else:
        rho = poner_malla_h(DisenoMuro(sec, mat, cargas, op))
    return proponer_estribos(sec, mat, op.factor_db, rho)


def poner_malla_h(dis: DisenoMuro) -> Dict[str, float]:
    """Malla horizontal de cada paño con la cuantía que exige el corte; devuelve esas cuantías."""
    rho = dis.rho_h_requerido()
    for p in dis.sec.paneles:
        p.d_malla_h, p.s_malla_h = malla_horizontal(rho.get(p.id, 0.0025), p.t, int(p.cortinas))
    return rho


def malla_horizontal(rho: float, t: float, cortinas: int) -> tuple[str, float]:
    """Diámetro y separación (múltiplo de 2.5 cm, 10 cm ≤ s ≤ mín(3t, 40)) que dan la cuantía ρ: Ø3/8", luego Ø1/2" y
    Ø5/8"."""
    s_max = min(3.0 * t, 40.0)
    for d in ('3/8"', '1/2"', '5/8"'):
        s = math.floor(max(cortinas, 1) * area_barra(d) / (rho * t) / 2.5 + 1e-9) * 2.5
        if s >= 10.0:
            return d, min(s, s_max)
    return '5/8"', 10.0
