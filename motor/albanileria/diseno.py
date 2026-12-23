# -*- coding: utf-8 -*-
"""Diseño de muros de albañilería confinada, sus columnas de confinamiento y sus vigas soleras (NTE E.070, cap. 7 y 8).

Flujo: por muro y entrepiso, cargas verticales (7.1.1), fisuración con el sismo moderado (8.5.2 y 8.5.3), fuerzas del sismo
severo con el factor Vm1/Ve1 del primer piso (8.6), refuerzo horizontal (8.6.1) y agrietamiento de los pisos superiores
(8.6.2); luego los confinamientos del primer piso y de los pisos agrietados (8.6.3) o de los no agrietados (8.6.4). Las
fórmulas están en ``norma.py``. Todo sale como dict serializable a JSON.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Sequence, Tuple

from ..core.constantes import TABLA_ACEROS
from ..etabs.schemas import ConfiguracionAlbanileria
from . import norma as N

Barras = List[Tuple[int, str]]


@dataclass
class ColumnaConfinamiento:
    s: float                     # m, abscisa de su centro sobre el muro
    extrema: bool
    transversal: bool = False    # confinada por un muro transversal (δ = 1)
    Pt: float = 0.0              # tonf, carga tributaria del muro transversal (8.3.6)
    clave: str = ""              # columna física en planta: la comparten los muros que llegan a ella
    nombre: str = ""             # etiqueta del modelo, si está modelada
    b: float = 0.0               # cm, ancho (⊥ al muro) de la columna modelada; 0: el espesor del muro
    D: float = 0.0               # cm, peralte (∥ al muro) de la columna modelada; 0: se dimensiona
    area: float = 0.0            # cm², área de una columna modelada en L o T (0: rectangular, b × D)
    id_modelo: str = ""          # id de la columna del modelo en este entrepiso
    # De concreto armado (forma pórtico): sección del modelo y acero de su diseño a flexocompresión (``pm``: As en cm²,
    # texto del armado y de los estribos), que se verifica contra 8.6.3. ``concreto_auto``: lo que dice la regla automática.
    concreto: bool = False
    concreto_auto: bool = False
    pm: Optional[Dict[str, Any]] = None


@dataclass
class MuroAlbanileria:
    id: str                      # «nivel|label»
    label: str
    nivel: str
    direccion: str               # "X" | "Y"
    piso: int                    # 1 = el más bajo del edificio
    L: float                     # m, longitud total (con sus columnas)
    t: float                     # m, espesor efectivo
    h: float                     # m, altura libre entre arriostres horizontales (7.1.1)
    hp: float                    # m, altura del entrepiso (Tabla 11)
    Pm: float = 0.0              # tonf, CM + CV
    Pg: float = 0.0              # tonf, CM + 0.25·CV
    Ve: float = 0.0              # tonf, sismo moderado
    Me: float = 0.0              # tonf·m
    material: str = "albanileria"   # "albanileria" | "concreto" (placa: solo aporta a ΣVm y a la densidad)
    fc: float = 210.0            # kgf/cm², si es de concreto
    columnas: List[ColumnaConfinamiento] = field(default_factory=list)
    Lm: float = 0.0              # m, paño mayor (0: de las columnas)
    eje: Tuple[float, float, float, float] = (0.0, 0.0, 0.0, 0.0)   # x1, y1, x2, y2 en planta
    solera: Tuple[float, float] = (0.0, 0.0)   # cm, b × h de la viga del modelo que va sobre el muro (0: t × h_solera)
    avisos: List[str] = field(default_factory=list)


# ---------------------------------------------------------------- acero
def area(d: str) -> float:
    return TABLA_ACEROS[d]["area"]


def texto_barras(barras: Barras) -> str:
    return "+".join(f"{n}Ø{d}" for n, d in barras)


def area_barras(barras: Barras) -> float:
    return sum(n * area(d) for n, d in barras)


def barras_maximas(D: float) -> int:
    """Barras que caben en una columna o solera de peralte ``D`` (cm) y ancho de muro: 4, 6 u 8."""
    return 4 if D < 25 - 1e-9 else 6 if D < 40 - 1e-9 else 8


def elegir_barras(As: float, n_max: int, diametros: Sequence[str]) -> Dict[str, Any]:
    """Armado con el menor acero ≥ ``As``: n barras iguales o 4 en las esquinas más (n − 4) del diámetro anterior."""
    ds = [d for d in diametros if d in TABLA_ACEROS]
    ops: List[Tuple[float, int, int, Barras]] = []
    for n in range(4, max(n_max, 4) + 1, 2):
        for i, d in enumerate(ds):
            ops.append((n * area(d), n, 0, [(n, d)]))
            if n > 4 and i > 0:
                ops.append((4 * area(d) + (n - 4) * area(ds[i - 1]), n, 1, [(4, d), (n - 4, ds[i - 1])]))
    validas = [o for o in ops if o[0] >= As - 1e-6]
    a, _n, _mix, barras = min(validas, key=lambda o: (round(o[0], 3), o[1], o[2])) if validas else max(ops, key=lambda o: o[0])
    return {"barras": [[n, d] for n, d in barras], "texto": texto_barras(barras), "As": round(a, 3), "cumple": bool(validas)}


def refuerzo_horizontal(t: float, cfg: ConfiguracionAlbanileria) -> Dict[str, Any]:
    """Refuerzo horizontal con ρ = As/(s·t) ≥ 0.001 (8.6.1c) cada número entero de hiladas.

    Dos varillas por junta en aparejo de cabeza (t ≥ 20 cm), una en soga; el menor diámetro que deja al menos 2 hiladas.
    """
    n = 2 if t >= 0.20 - 1e-9 else 1
    ops = []
    for d in ('6mm', '8mm', '3/8"'):
        s_max = n * area(d) / (0.001 * t * 100.0) / 100.0          # m
        hiladas = min(int(s_max / cfg.hilada + 1e-9), 3)
        if hiladas >= 1:
            ops.append((hiladas < 2, area(d), d, hiladas))
    _corto, _a, d, hiladas = min(ops)
    s = hiladas * cfg.hilada
    return {"n": n, "d": d, "hiladas": hiladas, "s": round(s, 3), "rho": n * area(d) / (s * 100.0 * t * 100.0),
            "texto": f"{n}Ø{d} @ {hiladas} hilada{'s' if hiladas > 1 else ''}"}


def texto_s(cm: float) -> str:
    """Espaciamiento en notación de plano: 5 cm → «.05», 7.5 cm → «.075»."""
    return f"{cm / 100:.3f}".rstrip("0")[1:] if cm % 1 else f".{int(round(cm)):02d}"


def estribos_columna(b: float, D: float, Ac: float, An: float, cfg: ConfiguracionAlbanileria, minimos: bool = False) -> Dict[str, Any]:
    """Estribos de la zona confinada (8.6.3-a.3): s = mín(s1, s2, s3, s4), en 45 cm o 1.5·d; el resto a 25 cm.

    ``minimos``: columna de un muro no agrietado de un piso superior (8.6.4e): 1 @ 5, 4 @ 10, resto @ 25 cm.
    """
    r = cfg.recubrimiento
    tn = min(b, D) - 2 * r
    zona = N.paso_arriba(max(N.ZONA_CONFINADA_MIN, 1.5 * D), 5.0)
    s3 = max(D / 4.0, N.S_MINIMO)
    res: Dict[str, Any] = {}
    for d in cfg.estribos:
        Av = 2 * area(d)
        s1 = Av * cfg.fy / (0.3 * tn * cfg.fc * (Ac / An - 1.0)) if An > 0 and Ac > An else math.inf
        s2 = Av * cfg.fy / (0.12 * tn * cfg.fc)
        s = N.S_MAXIMO_ZONA if minimos else min(s1, s2, s3, N.S_MAXIMO_ZONA)
        res = {"d": d, "Av": Av, "tn": tn, "s1": s1, "s2": s2, "s3": s3, "s4": N.S_MAXIMO_ZONA, "s_calculo": s, "zona": zona}
        if s >= N.S_MINIMO - 1e-9:
            break
    s = max(N.paso_abajo(res["s_calculo"], 2.5), N.S_MINIMO)
    if s <= N.S_MINIMO + 1e-9:
        n, tramo = int(round(zona / s)), f"{int(round(zona / s))}@{texto_s(s)}"
    else:
        n = math.ceil((zona - 5.0) / s - 1e-9)
        tramo = f"1@.05, {n}@{texto_s(s)}"
    return {**res, "s": s, "n": n, "cumple": res["s_calculo"] >= N.S_MINIMO - 1e-9,
            "texto": f"Ø{res['d']}: {tramo}, rto@.25 c/ext."}


# ---------------------------------------------------------------- muro
def verificar_muro(m: MuroAlbanileria, cfg: ConfiguracionAlbanileria) -> Dict[str, Any]:
    """Cargas verticales y fisuración de un muro en su entrepiso (7.1.1, 8.5.2 y 8.5.3)."""
    r: Dict[str, Any] = {"id": m.id, "label": m.label, "nivel": m.nivel, "direccion": m.direccion, "piso": m.piso,
                         "L": m.L, "t": m.t, "h": m.h, "hp": m.hp, "material": m.material, "eje": list(m.eje),
                         "Pm": m.Pm, "Pg": m.Pg, "Ve": m.Ve, "Me": m.Me,
                         "VE": m.Ve / cfg.factor_moderado, "ME": m.Me / cfg.factor_moderado, "avisos": list(m.avisos)}
    if m.material == "concreto":
        return {**r, "fc": m.fc, "Vm": N.corte_concreto(m.fc, m.t, m.L)}
    Fa, limite = N.esfuerzo_admisible(cfg.fm, m.h, m.t)
    sigma = m.Pm / (m.L * m.t)
    bruto, alfa = N.esbeltez(m.Ve, m.Me, m.L)
    vm = N.vm_diseno(cfg.vm, cfg.fm)
    Vm = N.resistencia_agrietamiento(vm, alfa, m.t, m.L, m.Pg)
    t_min = N.espesor_minimo(m.h, cfg.zona_1)
    return {**r, "fm": cfg.fm, "vm": vm, "sigma_m": sigma, "Fa": Fa, "sigma_limite": limite,
            "cumple_axial": sigma <= min(Fa, limite) + 1e-9, "t_min": t_min, "cumple_espesor": m.t >= t_min - 1e-9,
            "alfa_bruto": bruto, "alfa": alfa, "Vm": Vm, "Vm_055": 0.55 * Vm,
            "cumple_fisuracion": m.Ve <= 0.55 * Vm + 1e-9, "exceso_fisuracion": max(m.Ve / (0.55 * Vm) - 1.0, 0.0) if Vm > 0 else 0.0}


def pano_mayor(m: MuroAlbanileria) -> Tuple[int, float]:
    """(Nc, Lm): número de columnas y longitud del paño mayor o 0.5·L, lo que sea mayor (Tabla 11)."""
    Nc = max(len(m.columnas), 2)
    if m.Lm > 0:
        return Nc, m.Lm
    if Nc == 2:
        return 2, m.L
    xs = sorted(c.s for c in m.columnas)
    return Nc, max(max(b - a for a, b in zip(xs, xs[1:])), 0.5 * m.L)


def disenar_columna(c: ColumnaConfinamiento, m: MuroAlbanileria, r: Dict[str, Any], Nc: int, Lm: float,
                    cfg: ConfiguracionAlbanileria) -> Dict[str, Any]:
    """Columna de confinamiento: fuerzas de la Tabla 11, sección, refuerzo vertical y estribos (8.6.3 o 8.6.4)."""
    agrietado = r["diseno"] == "agrietado"
    Vm, Mu, L, h = r["Vm"], r["Mu"], m.L, m.hp
    # Pc sin el muro transversal para la tracción y con él para la compresión: la carga tributaria (8.3.6) solo se cuenta
    # donde es desfavorable
    Pc = m.Pg / Nc
    delta = N.DELTA_CON_TRANSVERSAL if c.transversal else N.DELTA_SIN_TRANSVERSAL
    if agrietado:
        if c.extrema:
            Vc, T, C = 1.5 * Vm * Lm / (L * (Nc + 1)), r["F"] - Pc, Pc + c.Pt + r["F"]
        else:
            Vc, T, C = Vm * Lm / (L * (Nc + 1)), Vm * h / L - Pc, Pc + c.Pt - 0.5 * Vm * h / L
        phi_t = N.PHI_CORTE_FRICCION
    else:
        Vc, phi_t = 0.0, N.PHI_TRACCION
        T, C = (r["F"] - Pc, Pc + c.Pt + r["F"]) if c.extrema else (0.0, Pc + c.Pt)
    fc, fy, rec = cfg.fc, cfg.fy, cfg.recubrimiento
    b = c.b or m.t * 100.0
    Asf = Vc * 1000.0 / (fy * cfg.mu * N.PHI_CORTE_FRICCION)
    Ast = max(T, 0.0) * 1000.0 / (fy * phi_t)
    Acf = Vc * 1000.0 / (0.2 * fc * N.PHI_CORTE_FRICCION)
    A15 = 15.0 * m.t * 100.0
    # Una columna del modelo parte de su peralte y crece si el diseño lo pide; la de concreto armado queda con la del
    # modelo (es la de su diseño a flexocompresión) y su acero es el de ese diseño
    fija = c.concreto and c.D > 0
    D = c.D if fija else max(c.D, cfg.peralte_minimo, N.paso_arriba(max(Acf, A15) / b, cfg.paso_peralte) if not c.D else 0.0)
    while True:
        Ac = b * D
        As_min = max(0.1 * fc * Ac / fy, N.AS_MINIMO)
        As_req = max(Asf + Ast, As_min)
        arm = armado_pm(c.pm, As_req) if c.concreto and c.pm else elegir_barras(As_req, barras_maximas(D), cfg.diametros)
        An = N.area_nucleo(C, arm["As"], delta, fc, fy)
        nucleo = max(b - 2 * rec, 0.0) * max(D - 2 * rec, 0.0)
        cumple = nucleo >= An - 1e-6 and Ac >= max(Acf, A15) - 1e-6 and arm["cumple"]
        if cumple or D >= 120 or fija:
            break
        D = N.paso_arriba(D + 0.01, cfg.paso_peralte)
    est = estribos_columna(b, D, Ac, nucleo, cfg, minimos=not agrietado)      # 8.6.4e: estribos mínimos
    if c.concreto and c.pm and c.pm.get("estribos"):
        est = {**est, "texto": str(c.pm["estribos"]), "cumple": True}         # los de su diseño a flexocompresión (E.060 21)
    return {"clave": c.clave, "nombre": c.nombre, "s": c.s, "extrema": c.extrema, "transversal": c.transversal, "modelada": bool(c.D), "D_modelo": c.D, "area_modelo": c.area,
            "id_modelo": c.id_modelo, "concreto": c.concreto, "concreto_auto": c.concreto_auto, "pm": bool(c.concreto and c.pm),
            "Pc": Pc, "Pt": c.Pt, "Vc": Vc, "T": T, "C": C, "delta": delta, "mu": cfg.mu, "phi_t": phi_t,
            "Asf": Asf, "Ast": Ast, "As_min": As_min, "As_req": As_req, "armado": arm, "As": arm["As"],
            "An": An, "Acf": Acf, "A15": A15, "b": b, "D": D, "Ac": Ac, "nucleo": nucleo, "estribos": est,
            "cumple": bool(cumple and est["cumple"])}


def armado_pm(pm: Dict[str, Any], As_req: float) -> Dict[str, Any]:
    """Armado de una columna de concreto armado: el de su diseño a flexocompresión, que debe llegar al de 8.6.3."""
    As = float(pm.get("As") or 0.0)
    return {"barras": [], "texto": str(pm.get("texto") or ""), "As": round(As, 3), "cumple": As >= As_req - 1e-6}


def disenar_solera(m: MuroAlbanileria, r: Dict[str, Any], Lm: float, cfg: ConfiguracionAlbanileria) -> Dict[str, Any]:
    """Viga solera a tracción (8.6.3b y 8.6.4d): Ts = V·Lm/(2L), con V = Vm1 en muros agrietados y Vu en los demás. Si el
    modelo tiene una viga sobre el muro, esa viga es su solera: su sección es la del modelo."""
    V = r["Vm"] if r["diseno"] == "agrietado" else r["Vu"]
    Ts = V * Lm / (2.0 * m.L)
    b, h = m.solera if m.solera[0] > 0 else (m.t * 100.0, cfg.h_solera)
    Acs = b * h
    As_calc = Ts * 1000.0 / (N.PHI_TRACCION * cfg.fy)
    As_min = max(0.1 * cfg.fc * Acs / cfg.fy, N.AS_MINIMO)
    arm = elegir_barras(max(As_calc, As_min), 6 if b >= 20 else 4, cfg.diametros)
    return {"Ts": Ts, "b": b, "h": h, "Acs": Acs, "modelada": m.solera[0] > 0, "As_calculo": As_calc, "As_min": As_min, "As_req": max(As_calc, As_min),
            "armado": arm, "As": arm["As"], "cumple": arm["cumple"],
            "estribos": {"d": cfg.estribos[0], "texto": f"Ø{cfg.estribos[0]}: 1@.05, 4@.10, rto@.25 c/ext."}}


def cimiento_corrido(m: MuroAlbanileria, cfg: ConfiguracionAlbanileria, qadm: float, hr: float,
                     q_vuelo: float = 0.0) -> Dict[str, Any]:
    """Cimiento corrido de concreto ciclópeo y sobrecimiento bajo un muro del primer piso.

    Ancho por presión admisible con la carga de servicio por metro (Pm/L), el sobrecimiento, lo que hay sobre los vuelos
    del cimiento (``q_vuelo``, tonf/m²: relleno, piso y sobrecarga, el mismo metrado de las zapatas) en b − t y el peso
    propio: b ≥ (Pm/L + γ·t·hs − t·q_vuelo)/(qadm − γ·hc − q_vuelo). ``qadm`` en kgf/cm²; ``hr``: profundidad (m).
    """
    hs = cfg.bajo_npt + cfg.sobre_npt
    hc = max(hr - cfg.bajo_npt, 0.40)
    w0 = m.Pm / m.L + cfg.gamma_ciclopeo * m.t * hs               # tonf/m del muro y el sobrecimiento
    q = qadm * N.A_TONF_M2
    neta = q - cfg.gamma_ciclopeo * hc - q_vuelo
    b = max(cfg.ancho_minimo_cimiento, N.paso_arriba((w0 - m.t * q_vuelo) / neta, cfg.paso_cimiento)) if neta > 0 else math.inf
    w = w0 + max(b - m.t, 0.0) * q_vuelo if math.isfinite(b) else w0
    sigma = w / b + cfg.gamma_ciclopeo * hc
    return {"b": b, "h": hc, "w": w, "q_vuelo": q_vuelo, "sigma": sigma, "qadm": q, "cumple": sigma <= q + 1e-9, "nfc": -(cfg.bajo_npt + hc),
            "sobrecimiento": {"b": m.t, "h": hs, "sobre_npt": cfg.sobre_npt, "armado": cfg.sobrecimiento_armado}}


def disenar_muros(muros: Sequence[MuroAlbanileria], cfg: ConfiguracionAlbanileria, n_pisos: int,
                  qadm: float = 2.0, hr: float = 1.0, q_vuelo: float = 0.0) -> List[Dict[str, Any]]:
    """Diseña todos los muros; los de un mismo ``label`` son el mismo muro en altura: el más bajo da Vm1/Ve1."""
    res = {m.id: verificar_muro(m, cfg) for m in muros}
    primero: Dict[str, MuroAlbanileria] = {}
    for m in muros:
        if m.material == "albanileria" and (m.label not in primero or m.piso < primero[m.label].piso):
            primero[m.label] = m
    salida: List[Dict[str, Any]] = []
    for m in muros:
        r = res[m.id]
        if m.material != "albanileria":
            salida.append(r)
            continue
        m1 = primero[m.label]
        bruto, factor = N.amplificacion(res[m1.id]["Vm"], m1.Ve)
        es_primero = m1.id == m.id
        Vu, Mu = m.Ve * factor, m.Me * factor
        agrietado = Vu >= r["Vm"] - 1e-9
        limite_005 = 0.05 * cfg.fm * N.A_TONF_M2
        por_axial = r["sigma_m"] >= limite_005 - 1e-9
        por_pisos = n_pisos > 3 and m.piso == 1
        requiere = agrietado or por_axial or por_pisos
        diseno = "agrietado" if es_primero or agrietado else "no_agrietado"      # 8.6.3 o 8.6.4
        Nc, Lm = pano_mayor(m)
        M = max(Mu - 0.5 * r["Vm"] * m.hp, 0.0) if diseno == "agrietado" else Mu
        r.update({"factor_bruto": bruto, "factor": factor, "Vu": Vu, "Mu": Mu, "sigma_005": limite_005,
                  "agrietado": agrietado, "por_axial": por_axial, "por_pisos": por_pisos, "primer_piso": es_primero,
                  "refuerzo_horizontal": {"requerido": requiere, **refuerzo_horizontal(m.t, cfg)},
                  "diseno": diseno, "Nc": Nc, "Lm": Lm, "M": M, "F": M / m.L})
        cols = m.columnas or [ColumnaConfinamiento(0.0, True), ColumnaConfinamiento(m.L, True)]
        r["columnas"] = [disenar_columna(c, m, r, Nc, Lm, cfg) for c in cols]
        r["solera"] = disenar_solera(m, r, Lm, cfg)
        r["cimiento"] = cimiento_corrido(m, cfg, qadm, hr, q_vuelo) if m.piso == 1 else None
        r["cumple"] = bool(r["cumple_axial"] and r["cumple_espesor"] and r["cumple_fisuracion"]
                           and all(c["cumple"] for c in r["columnas"]) and r["solera"]["cumple"])
        salida.append(r)
    return salida
