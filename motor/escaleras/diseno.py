# -*- coding: utf-8 -*-
"""Diseño de un tramo de escalera de concreto armado (NTE E.060): losa maciza en una dirección, solo gravedad.

El tramo es una cadena, de abajo hacia arriba: descanso inferior (opcional), rampa y descanso superior (opcional), con un
apoyo en cada extremo. Se diseña 1 m de ancho. Unidades: m, tonf, tonf·m; acero en cm². El origen de x está en la cara
interior del apoyo inferior (en el primer contrapaso si no hay descanso inferior).

- Geometría: cp = H/n, cos θ = p/√(p² + cp²), rampa (n − 1)·p. Con el descanso inferior partido (``quiebre`` «partido» o
  «dado») el primer contrapaso es el sobreespesor del descanso: la rampa arranca un contrapaso más arriba, con (n − 2)·p.
- Metrado (por m² en planta): descanso γ·t; rampa γ·(cp/2 + t/cos θ), hasta un paso más allá del último contrapaso (allí
  el fondo inclinado sigue bajo el descanso); sobreespesor γ·cp; dado, su altura media; más el piso terminado y la CV.
- Combinación (9.2.1): wu = 1.4·CM + 1.7·CV.
- Análisis: viga simplemente apoyada entre los ejes de sus apoyos, con la carga de cada zona. Un extremo con junta no
  apoya: lo hace el tabique bajo el descanso, y el descanso queda en voladizo. M⁺ = α·Mmáx con α = 1.0 (apoyos simples),
  0.9 (un apoyo monolítico) ó 0.8 (los dos rígidos); M⁻ en un apoyo monolítico = M⁺/3 (losa, viga chata o en muro,
  cimiento) ó M⁺/2 (viga peraltada, placa), y en el tabique el del voladizo.
- Flexión (10.2): As = 0.85·f'c·b/fy·(d − √(d² − 2·Mu/(φ·0.85·f'c·b))), φ = 0.90; As mín = 0.0018·b·t (9.7.2 y 10.5.4);
  As máx = 0.75·Asb (10.3.4); s ≤ 3·t y 0.40 m (10.5.4).
- Elección del principal inferior, como los planos de detalle: desde Ø1/2", con una reserva sobre el As calculado
  (``holgura_inferior``); la verificación (D/C) es contra el As requerido, sin reserva.
- Inferior de los descansos con barras propias (el superior; el inferior si es partido o con dado): para el momento donde
  el principal de la rampa ya subió a la otra cara, desde el diámetro del acero superior.
- Transversal (9.7.2 y 9.7.3): 0.0018·b·t con s ≤ 3·t y 0.40 m, en cada capa (o repartido entre las dos, ``transversal``),
  sin pasar de la separación del principal.
- Corte (11.3.1.1): Vu a d de la cara (11.1.3.1), en la rampa Vu·cos θ; φVc = 0.85·0.53·√f'c·b·d, sin estribos.
- Deflexiones (9.6.2): Branson con la sección del centro (motor/losas/deflexiones.py); la rampa es 1/cos θ más larga que
  su proyección.
- Anclaje (12.2): donde el quiebre deja la cara en tracción hacia adentro, las barras se cruzan y siguen ld; si el
  descanso no lo deja caber, se avisa. En el arranque bajan lo que completa su ld, no hasta el fondo del cimiento; ld se
  desarrolla dentro del muñón de concreto armado (lo que entra al ciclópeo no cuenta): si no cabe, el muñón sube (el
  ciclópeo baja) hasta alojarlo, salvo que su altura se haya fijado a mano.
- Cimiento del arranque: σ = (R de servicio + peso propio y del relleno)/b ≤ qadm.
"""
from __future__ import annotations

import math
from dataclasses import asdict, dataclass, field
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

from ..cimentacion.armado import as_flexion, db_cm, ld_gancho, ld_recto, texto_s
from ..core.constantes import ES_MODULO, PHI_CORTE, PHI_FLEXION, TABLA_ACEROS
from ..core.normas import coef_ec, es_nsr10, phi_corte
from ..etabs.schemas import ConfiguracionEscaleras
from ..losas.deflexiones import verificar as verificar_deflexion

SEPARACIONES: Tuple[float, ...] = (0.25, 0.20, 0.175, 0.15, 0.125, 0.10)   # m, las que se colocan en obra
S_COMODA = 0.15            # m: con menos, se pasa al diámetro siguiente
PASO_LONGITUD = 0.05       # m, redondeo de anclajes y bastones
REC_EXTREMO = 0.04         # m, de la punta de una barra a la cara del concreto (= lib/planoEscalera.ts)
CRUCE = 0.022              # m, entre la capa de una cara y la barra que llega cruzada desde la otra (= planoEscalera.ts)
GAMMA_RELLENO = 1.8        # tonf/m³, sobre los vuelos del cimiento
PATA_SUP, PATA_INF = 0.04, 0.08   # m, x de las patas de cada capa en el muñón de arranque (= planoEscalera.ts)
TIPOS_APOYO = ("cimiento", "muro", "viga", "losa", "placa", "junta")
NOMBRE_APOYO = {"cimiento": "cimiento corrido", "muro": "muro de albañilería", "viga": "viga", "losa": "losa", "placa": "placa", "junta": "junta con una placa"}


@dataclass
class Apoyo:
    """Apoyo de un extremo. ``b``: ancho del cimiento o de la viga, espesor del muro o de la placa. ``h``: peralte de la
    viga, espesor de la losa, profundidad del fondo del cimiento bajo el piso, o espesor del tabique bajo el descanso
    (junta). ``e``: losa que sigue tras la viga (0: no hay), altura del cimiento ciclópeo bajo el arranque (0: todo de
    concreto), o distancia del tabique a la rampa (junta). ``m``: ancho del muñón de arranque (0: el del cimiento).
    ``fijo``: la altura del ciclópeo se fijó a mano (si no, el diseño la baja hasta que el muñón aloje el anclaje).
    ``muro``: la viga va dentro de un muro (solera de apoyo). ``invertida``: la viga sube sobre el descanso (su fondo al
    nivel del fondo del descanso)."""
    tipo: str = "muro"
    b: float = 0.13
    h: float = 0.0
    e: float = 0.0
    m: float = 0.0
    muro: bool = False
    invertida: bool = False
    fijo: bool = False

    @classmethod
    def from_dict(cls, d: Optional[Dict[str, Any]]) -> "Apoyo":
        d = d or {}
        tipo = str(d.get("tipo") or "muro")
        num = lambda k: float(d.get(k) or 0.0)
        return cls(tipo if tipo in TIPOS_APOYO else "muro", num("b"), num("h"), num("e"), num("m"), bool(d.get("muro")), bool(d.get("invertida")),
                   bool(d.get("fijo")))

    @property
    def munon(self) -> float:
        """Ancho del muñón que sube del cimiento al piso."""
        return min(self.m, self.b) if self.m > 0 else self.b

    @property
    def entra(self) -> float:
        """Lo que el descanso (o sus barras) entra en el apoyo."""
        return self.b if self.tipo in ("muro", "viga", "placa") else 0.0

    @property
    def corto(self) -> bool:
        """Las barras terminan dentro del apoyo, con gancho (en una losa entran lo que haga falta)."""
        return self.tipo in ("muro", "placa", "junta") or (self.tipo == "viga" and self.e <= 0)


@dataclass
class Escalera:
    id: str
    n: int = 8                 # contrapasos
    H: float = 1.40            # m, altura que sube (n·cp)
    p: float = 0.25            # m, paso
    t: float = 0.15            # m, garganta y espesor de los descansos
    L1: float = 0.0            # m, descanso inferior, de la cara de su apoyo al primer contrapaso
    L2: float = 1.20           # m, descanso superior, del último contrapaso a la cara de su apoyo
    apoyo_inf: Apoyo = field(default_factory=lambda: Apoyo("cimiento", 0.50, 0.80, 0.50))
    apoyo_sup: Apoyo = field(default_factory=Apoyo)
    cm: float = 0.10           # tonf/m², piso terminado
    cv: float = 0.20           # tonf/m², sobrecarga
    armado: Dict[str, Any] = field(default_factory=dict)   # lo fijado a mano: inf, sup, desc, temp = {d, s}; anclaje, pata (m)
    t1: float = 0.0            # m, espesor de cada descanso (0: la garganta)
    t2: float = 0.0
    quiebre: str = "losa"      # arranque en el descanso inferior: "losa" | "partido" | "dado"
    b_dado: float = 0.25       # m, ancho del dado bajo el primer contrapaso
    Lp1: float = 0.0           # m, largo del sobreespesor de cada descanso partido (0: medio descanso)
    Lp2: float = 0.0
    partido_sup: bool = False
    superior: str = ""         # acero superior de la rampa: "corrido" | "bastones" ("": el de la configuración)

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> "Escalera":
        base = cls(str(d.get("id") or "E-1"))
        num = lambda k, v: float(d[k]) if d.get(k) is not None else v
        return cls(base.id, int(d.get("n") or base.n), num("H", base.H), num("p", base.p), num("t", base.t), max(0.0, num("L1", base.L1)),
                   max(0.0, num("L2", base.L2)), Apoyo.from_dict(d.get("apoyo_inf")), Apoyo.from_dict(d.get("apoyo_sup")),
                   num("cm", base.cm), num("cv", base.cv), dict(d.get("armado") or {}), num("t1", 0.0), num("t2", 0.0),
                   str(d.get("quiebre") or "losa"), num("b_dado", base.b_dado), num("Lp1", 0.0), num("Lp2", 0.0), bool(d.get("partido_sup")), str(d.get("superior") or ""))

    # Geometría -----------------------------------------------------------------------------------------
    @property
    def cp(self) -> float:
        return self.H / self.n

    @property
    def partido(self) -> bool:
        """El primer contrapaso es el sobreespesor del descanso inferior (partido o con dado)."""
        return self.L1 > 0 and self.quiebre in ("partido", "dado")

    @property
    def z0(self) -> float:
        """Nivel de donde arranca la rampa sobre el descanso inferior."""
        return self.cp if self.partido else 0.0

    @property
    def Lr(self) -> float:
        return (self.n - (2 if self.partido else 1)) * self.p

    @property
    def cos(self) -> float:
        return self.p / math.hypot(self.p, self.cp)

    @property
    def tan(self) -> float:
        return self.cp / self.p

    @property
    def sA(self) -> float:
        return self.L1

    @property
    def sB(self) -> float:
        return self.L1 + self.Lr

    @property
    def sC(self) -> float:
        return self.sB + self.L2

    @property
    def e1(self) -> float:
        return self.t1 if self.t1 > 0 else self.t

    @property
    def e2(self) -> float:
        return self.t2 if self.t2 > 0 else self.t

    def fondo(self, x: float) -> float:
        """Nivel del fondo de la rampa en x."""
        return self.z0 + (x - self.sA) * self.tan - self.t / self.cos

    @property
    def xD(self) -> float:
        """Hasta dónde llega el descanso inferior partido bajo la rampa: el ancho del dado o donde el fondo lo alcanza."""
        if not self.partido:
            return self.sA
        return self.sA + (self.b_dado if self.quiebre == "dado" else max(0.0, (self.t / self.cos - self.z0) / self.tan))

    @property
    def kU(self) -> float:
        """x del quiebre del fondo en el descanso superior."""
        return self.sA + (self.H - self.e2 - self.z0 + self.t / self.cos) / self.tan

    def largo_partido(self) -> Tuple[float, float]:
        """Largo del sobreespesor en cada descanso (0: no hay)."""
        a = min(self.Lp1 or self.L1 / 2, self.L1) if self.partido else 0.0
        return a, (min(self.Lp2 or self.L2 / 2, self.L2) if self.partido_sup and self.L2 > 0 else 0.0)

    def ejes(self) -> Tuple[float, float]:
        """x del eje de cada apoyo (con junta, el tabique bajo el descanso)."""
        a, b = self.apoyo_inf, self.apoyo_sup
        xi = {"cimiento": a.munon / 2, "muro": -a.b / 2, "viga": -a.b / 2, "placa": -a.b / 2, "junta": self.xD - a.e - a.h / 2}.get(a.tipo, 0.0)
        xs = {"muro": self.sC + b.b / 2, "viga": self.sC + b.b / 2, "placa": self.sC + b.b / 2, "junta": self.kU + b.e + b.h / 2}.get(b.tipo, self.sC)
        return xi, xs

    def extremos(self) -> Tuple[float, float]:
        """x donde empieza y termina la carga: el eje del apoyo o, con junta, el borde libre del descanso."""
        xi, xs = self.ejes()
        return (0.0 if self.apoyo_inf.tipo == "junta" else xi), (self.sC if self.apoyo_sup.tipo == "junta" else xs)

    def caras(self) -> Tuple[float, float]:
        """x de la cara interior de cada apoyo (luz libre)."""
        a, b = self.apoyo_inf, self.apoyo_sup
        xi, xs = self.ejes()
        return (a.munon if a.tipo == "cimiento" else xi + a.h / 2 if a.tipo == "junta" else 0.0), (xs - b.h / 2 if b.tipo == "junta" else self.sC)

    def validar(self) -> Optional[str]:
        if self.n < 2:
            return "La rampa necesita al menos 2 contrapasos."
        if self.partido and self.n < 3:
            return "Con el descanso partido la rampa necesita al menos 3 contrapasos."
        if min(self.H, self.p, self.t) <= 0:
            return "Altura, paso y garganta deben ser mayores que cero."
        if self.apoyo_inf.tipo == "cimiento" and self.L1 > 0:
            return "El cimiento corrido va en el arranque de la rampa: quite el descanso inferior o cambie el apoyo."
        if self.apoyo_inf.tipo in ("muro", "placa", "junta") and self.L1 <= 0:
            return f"El apoyo inferior en {NOMBRE_APOYO[self.apoyo_inf.tipo]} necesita un descanso."
        if self.apoyo_sup.tipo == "cimiento":
            return "El cimiento corrido solo puede ser el apoyo inferior."
        if self.apoyo_sup.tipo in ("muro", "placa", "junta") and self.L2 <= 0:
            return f"El apoyo superior en {NOMBRE_APOYO[self.apoyo_sup.tipo]} necesita un descanso."
        xi, xs = self.ejes()
        if self.apoyo_inf.tipo == "junta" and xi - self.apoyo_inf.h / 2 < 0 or self.apoyo_sup.tipo == "junta" and xs + self.apoyo_sup.h / 2 > self.sC:
            return "El tabique bajo el descanso queda fuera de él: reduzca su distancia a la rampa."
        return None if xs - xi > 0.3 else "La luz entre apoyos es demasiado corta."


@dataclass
class Malla:
    d: str
    s: float
    as_col: float       # cm²/m
    texto: str          # Ø1/2"@.25
    fijo: bool = False  # fijada a mano


def area(d: str) -> float:
    return float(TABLA_ACEROS[d]["area"])


def malla(d: str, s: float, fijo: bool = False) -> Malla:
    return Malla(d, round(s, 3), area(d) / s, f"Ø{d}@{texto_s(s)}", fijo)


def subir(v: float, paso: float = PASO_LONGITUD) -> float:
    """Redondeo constructivo: al múltiplo superior."""
    return round(math.ceil(v / paso - 1e-6) * paso, 3)


def grado_apoyo(a: Apoyo, t: float) -> int:
    """0: apoyo simple; 1: monolítico poco rígido; 2: monolítico rígido (placa o viga peraltada: h ≥ 2·t)."""
    if a.tipo in ("muro", "junta"):
        return 0
    return 2 if a.tipo == "placa" or (a.tipo == "viga" and not a.muro and a.h >= 2 * t - 1e-9) else 1


def elegir_malla(as_de: Callable[[str], Optional[float]], diametros: Sequence[str], d_min: str, s_lim: float) -> Tuple[Optional[Malla], float]:
    """Menor diámetro (desde ``d_min``) que cubre su As requerido con una separación cómoda; si ninguno, el de menor
    acero. ``as_de``: As requerido (cm²/m) con ese diámetro (cambia d), o None si la sección no alcanza.
    Devuelve la malla y su As requerido."""
    orden = sorted((d for d in diametros if d in TABLA_ACEROS and area(d) >= area(d_min) - 1e-9), key=area) or [d_min]
    opciones: List[Tuple[Malla, float]] = []
    for dn in orden:
        req = as_de(dn)
        if req is None:
            continue
        s = next((q for q in SEPARACIONES if q <= s_lim + 1e-9 and area(dn) / q >= req - 1e-9), None)
        if s is None:
            continue
        if s >= S_COMODA - 1e-9:
            return malla(dn, s), req
        opciones.append((malla(dn, s), req))
    if opciones:
        return min(opciones, key=lambda q: q[0].as_col)
    return None, as_de(orden[-1]) or 0.0


class Viga:
    """Viga con dos apoyos, xi y xs, y cargas repartidas por zonas (x0, x1, w) que pueden pasar de ellos (voladizos)."""

    def __init__(self, xi: float, xs: float, zonas: Sequence[Tuple[float, float, float]]) -> None:
        self.xi, self.xs, self.zonas = xi, xs, [z for z in zonas if z[1] - z[0] > 1e-9]
        L = xs - xi
        self.Rs = sum(w * (b - a) * ((a + b) / 2 - xi) for a, b, w in self.zonas) / L
        self.Ri = sum(w * (b - a) for a, b, w in self.zonas) - self.Rs

    def V(self, x: float) -> float:
        """Cortante a la derecha de x."""
        return (self.Ri if x >= self.xi else 0.0) + (self.Rs if x >= self.xs - 1e-12 and self.zonas and self.zonas[-1][1] > self.xs + 1e-9 else 0.0) \
            - sum(w * min(max(x - a, 0.0), b - a) for a, b, w in self.zonas)

    def M(self, x: float) -> float:
        m = self.Ri * max(x - self.xi, 0.0) + self.Rs * max(x - self.xs, 0.0)
        for a, b, w in self.zonas:
            c = min(max(x - a, 0.0), b - a)
            m -= w * c * (x - a - c / 2)
        return m

    def maximo(self) -> Tuple[float, float]:
        """(x, M) del momento máximo entre apoyos: donde el cortante se anula."""
        for a, b, w in self.zonas:
            a, b = max(a, self.xi), min(b, self.xs)
            if b - a <= 1e-9 or w <= 0:
                continue
            va = self.V(a)
            if va >= 0 >= va - w * (b - a):
                x = a + va / w
                return x, self.M(x)
        x = (self.xi + self.xs) / 2
        return x, self.M(x)


def metrado(e: Escalera, cfg: ConfiguracionEscaleras) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Cargas de cada parte del tramo (tonf/m²) y las zonas en que actúan, de izquierda a derecha."""
    g, x0, x1 = cfg.gamma, *e.extremos()
    lp1, lp2 = e.largo_partido()
    distintos = e.L1 > 0 and e.L2 > 0 and abs(e.e1 - e.e2) > 1e-9
    partes: List[Tuple[str, str, float, float, float]] = []           # clave, nombre, desde, hasta, peso propio
    descanso = lambda inf: ("descanso" if not distintos else "descanso_inf" if inf else "descanso_sup",
                            "Descanso" if not distintos else f"Descanso {'inferior' if inf else 'superior'}")
    fin_rampa = min(e.sB + e.p, x1) if e.L2 > 0 else x1
    if e.sA > x0:
        partes.append((*descanso(True), x0, e.sA - lp1, g * e.e1))
        partes.append(("partido_inf", "Descanso partido", e.sA - lp1, e.sA, g * (e.e1 + e.cp)))
    ini_rampa = max(e.sA, x0)
    if e.quiebre == "dado" and e.partido:      # bajo el primer paso, hasta el fondo del descanso
        fin = min(e.xD, x1)
        partes.append(("dado", "Dado", e.sA, fin, g * (e.e1 + e.z0 + e.cp / 2 + e.tan * (fin - e.sA) / 2)))
        ini_rampa = fin
    partes.append(("rampa", "Rampa", ini_rampa, fin_rampa, g * (e.cp / 2 + e.t / e.cos)))
    if x1 > fin_rampa:
        corte = max(fin_rampa, min(e.sC, x1) - lp2)
        partes.append((*descanso(False), fin_rampa, corte, g * e.e2))
        partes.append(("partido_sup", "Descanso partido", corte, x1, g * (e.e2 + e.cp)) if lp2 else (*descanso(False), corte, x1, g * e.e2))
    cargas: Dict[str, Dict[str, Any]] = {}
    zonas: List[Dict[str, Any]] = []
    nsr = es_nsr10(getattr(cfg, "norma_e060", "nsr10"))
    for clave, nombre, a, b, pp in partes:
        if b - a <= 1e-9:
            continue
        cm_t = pp + e.cm
        wu = max(1.4 * cm_t, 1.2 * cm_t + 1.6 * e.cv) if nsr else (1.4 * cm_t + 1.7 * e.cv)
        c = cargas.setdefault(clave, {"clave": clave, "nombre": nombre, "pp": pp, "cm": cm_t, "cv": e.cv,
                                      "wu": wu, "ws": cm_t + e.cv})
        zonas.append({"x0": a, "x1": b, "tipo": clave, "wu": c["wu"], "ws": c["ws"]})
    return list(cargas.values()), zonas


def disenar_escalera(e: Escalera, cfg: ConfiguracionEscaleras, impuesto: Optional[Dict[str, Dict[str, Any]]] = None) -> Dict[str, Any]:
    """Diseño completo de un tramo: metrado, análisis, acero, corte, peralte, anclajes y cimiento. Serializable.
    ``impuesto``: mallas {inf, sup} del tramo más exigido, cuando todos llevan el mismo armado (lo fijado a mano manda)."""
    error = e.validar()
    if error:
        return {"id": e.id, "error": error, "cumple": False, "dc": 99.0, "fallas": [error]}
    fc, fy, t, cos = cfg.fc, cfg.fy, e.t, e.cos
    norma = getattr(cfg, "norma_e060", "nsr10")
    nsr = es_nsr10(norma)
    phi_v = phi_corte(norma)
    etq_norma = "NSR-10" if nsr else "E.060"
    theta = math.acos(cos)
    hip = math.hypot(e.Lr, e.H)
    xi, xs = e.ejes()
    ci, cs_ = e.caras()
    L, Ln = xs - xi, cs_ - ci

    # Metrado y análisis -------------------------------------------------------------------------------
    cargas, zonas = metrado(e, cfg)
    viga = lambda w: Viga(xi, xs, [(z["x0"], z["x1"], w(z)) for z in zonas])
    vu, vs, v_cm = viga(lambda z: z["wu"]), viga(lambda z: z["ws"]), viga(lambda z: z["ws"] - e.cv)
    x_max, m_max = vu.maximo()
    gi, gs = grado_apoyo(e.apoyo_inf, t), grado_apoyo(e.apoyo_sup, t)
    # M⁺ de la viga simplemente apoyada, reducido por la continuidad de sus apoyos (criterio fijo, con equilibrio: M⁺ más
    # el promedio de los M⁻ cubre Mmáx en todos los casos)
    alfa = 1.0 if gi == gs == 0 else 0.8 if gi == gs == 2 else 0.9
    m_pos = alfa * max(m_max, 0.0)
    fraccion = {0: 0.0, 1: 1 / 3, 2: 0.5}
    m_vol_i, m_vol_s = max(-vu.M(xi), 0.0), max(-vu.M(xs), 0.0)                      # voladizo sobre el tabique (junta)
    m_neg_i, m_neg_s = max(fraccion[gi] * m_pos, m_vol_i), max(fraccion[gs] * m_pos, m_vol_s)
    m_neg = max(m_neg_i, m_neg_s)
    x_ini, x_fin = e.extremos()
    xs_d = sorted({*(x_ini + (x_fin - x_ini) * k / 60 for k in range(61)), *(z["x0"] for z in zonas), xi - 1e-9, xi, xs - 1e-9, xs, x_max, x_fin})
    xs_d = [x for x in xs_d if x_ini <= x <= x_fin]
    analisis = {"xi": xi, "xs": xs, "x_ini": x_ini, "x_fin": x_fin, "L": L, "Ln": Ln, "Ri_u": vu.Ri, "Rs_u": vu.Rs, "Ri_s": vs.Ri, "Rs_s": vs.Rs, "Mmax": m_max, "x_Mmax": x_max,
                "alfa": alfa, "Mpos": m_pos, "Mneg_i": m_neg_i, "Mneg_s": m_neg_s, "Mvol_i": m_vol_i, "Mvol_s": m_vol_s, "grado_i": gi, "grado_s": gs,
                "x": xs_d, "V": [vu.V(x) for x in xs_d], "M": [vu.M(x) for x in xs_d]}

    # Flexión ------------------------------------------------------------------------------------------
    fallas: List[str] = []
    if min(vu.Ri, vu.Rs) < 0:
        fallas.append("El voladizo del descanso levanta el otro apoyo: acerque el tabique a la junta.")
    b_cm, t_cm = 100.0, t * 100
    as_min = 0.0018 * b_cm * t_cm
    s_norma = min(3 * t, 0.45 if nsr else 0.40)
    s_lim = min(cfg.s_max, s_norma)
    beta1 = 0.85 if fc <= 280 else max(0.65, 0.85 - 0.05 * (fc - 280) / 70)
    rho_b = 0.85 * beta1 * fc / fy * 6000 / (6000 + fy)
    rho_max_esc = 0.85 * beta1 * (fc / fy) * (0.003 / (0.003 + 0.004)) if nsr else (0.75 * rho_b)

    def capa(nombre: str, mu: float, d_min: str, clausula_min: str, holgura: float = 1.0, esp: float = t) -> Dict[str, Any]:
        """Una capa longitudinal: As requerido, malla (la fijada a mano, la del tramo más exigido o la elegida, esta con
        su reserva sobre el As calculado) y su resistencia."""
        as_min, s_norma = 0.0018 * b_cm * esp * 100, min(3 * esp, 0.45 if nsr else 0.40)
        d_de = lambda dn: esp - (cfg.recubrimiento + db_cm(dn) / 2) / 100                  # m
        con = lambda dn, k: (lambda a: None if a is None else max(k * a, as_min))(as_flexion(mu, 1.0, d_de(dn), fc, fy))
        req_de = lambda dn: con(dn, 1.0)
        clave = {"inferior": "inf", "superior": "sup", "superior del descanso": "dsup"}.get(nombre, "desc")
        fijo, comun = e.armado.get(clave) or {}, (impuesto or {}).get(clave) or {}
        if fijo.get("d") in TABLA_ACEROS and float(fijo.get("s") or 0) > 0:
            m: Optional[Malla] = malla(str(fijo["d"]), float(fijo["s"]), True)
        elif comun.get("d") in TABLA_ACEROS and float(comun.get("s") or 0) > 0:
            m = malla(str(comun["d"]), float(comun["s"]))
        else:
            m, _ = elegir_malla(lambda dn: con(dn, max(holgura, 1.0)), cfg.diametros, d_min, s_lim)
        req = req_de(m.d) if m else req_de(d_min)
        dn = m.d if m else d_min
        d = d_de(dn)
        as_calc = as_flexion(mu, 1.0, d, fc, fy)
        as_max = rho_max_esc * b_cm * d * 100
        r: Dict[str, Any] = {"mu": mu, "d": d, "as_calc": as_calc, "as_min": as_min, "as_req": req, "as_max": as_max, "s_max": s_norma,
                             "holgura": max(holgura, 1.0)}
        if m is None or req is None:
            fallas.append(f"Acero {nombre}: el espesor t = {esp:.2f} m no alcanza para Mu = {mu:.2f} tonf·m/m ({etq_norma} {'C.10.3.5' if nsr else '10.3.4'}).")
            return {**r, "malla": None, "phi_mn": 0.0, "dc": 99.0}
        a = m.as_col * fy / (0.85 * fc * b_cm)
        phi_mn = PHI_FLEXION * m.as_col * fy * (d * 100 - a / 2) / 1e5
        dc = max(mu / phi_mn if phi_mn > 0 else 99.0, req / m.as_col)
        if m.as_col < req - 1e-6:
            fallas.append(f"Acero {nombre} {m.texto}: As = {m.as_col:.2f} < {req:.2f} cm²/m requerido ({etq_norma} {'C.10.2' if nsr and (as_calc or 0) > as_min else ('10.2' if (as_calc or 0) > as_min else clausula_min)}).")
        if m.as_col > as_max + 1e-6:
            fallas.append(f"Acero {nombre} {m.texto}: As = {m.as_col:.2f} > As,máx = {as_max:.2f} cm²/m ({etq_norma} {'C.10.3.5' if nsr else '10.3.4'}).")
            dc = max(dc, m.as_col / as_max)
        if m.s > s_norma + 1e-9:
            fallas.append(f"Acero {nombre} {m.texto}: s = {m.s:.2f} > {s_norma:.2f} m ({etq_norma} {'C.10.5.4' if nsr else '10.5.4'}).")
            dc = max(dc, m.s / s_norma)
        return {**r, "malla": asdict(m), "phi_mn": phi_mn, "dc": dc}

    inf = capa("inferior", m_pos, cfg.d_inferior, "10.5.4", cfg.holgura_inferior)
    # Superior: la rampa con la garganta, para el M⁻ de los apoyos a los que llega. Un descanso de otro espesor lleva su
    # propia malla superior, con su espesor (10.2, 9.7.2), empalmada con la de la rampa (como los planos de referencia)
    esp_i, esp_s = (e.e1 if e.L1 > 0 else t), (e.e2 if e.L2 > 0 else t)
    propio_i, propio_s = e.L1 > 0 and abs(esp_i - t) > 1e-9, e.L2 > 0 and abs(esp_s - t) > 1e-9
    pide_sup = lambda q: max(as_flexion(q[0], 1.0, q[1] - 0.025, fc, fy) or 99.0 * (q[0] > 1e-9), 0.0018 * b_cm * q[1] * 100)
    sup = capa("superior", max([m for m, propio in ((m_neg_i, propio_i), (m_neg_s, propio_s)) if not propio], default=0.0), cfg.d_superior, "10.5.4")
    desc_sup: Optional[Dict[str, Any]] = None
    gruesos = [(m, esp) for m, esp, propio in ((m_neg_i, esp_i, propio_i), (m_neg_s, esp_s, propio_s)) if propio]
    if gruesos:
        mu_ds, esp_ds = max(gruesos, key=pide_sup)
        desc_sup = {**capa("superior del descanso", mu_ds, cfg.d_superior, "10.5.4", esp=esp_ds), "esp": esp_ds, "inf": propio_i, "sup": propio_s}
    # Inferior propio de un descanso: donde el principal de la rampa ya no está abajo (cruzó hacia la otra cara)
    c_de = lambda q, dn: (cfg.recubrimiento + db_cm((q["malla"] or {}).get("d", dn)) / 2) / 100
    c_i, c_s = c_de(inf, cfg.d_inferior), c_de(sup, cfg.d_superior)
    x2 = e.sA + (e.H - e.z0 - c_s - CRUCE + (t - c_i) / cos) / e.tan                        # el principal llega a la cara de arriba
    propios: List[Tuple[float, float]] = []                                               # (momento, espesor)
    if e.L2 > 0:
        propios.append((alfa * max(vu.M(min(max(x2, xi), xs)), 0.0), e.e2))
    if e.partido:
        propios.append((alfa * max(vu.M(max(min(e.sA, xs), xi)), 0.0), e.e1))
    desc: Optional[Dict[str, Any]] = None
    if propios:
        # Manda el descanso que pide más acero (por momento o por su mínimo, si es más grueso)
        pide_as = lambda q: max(as_flexion(q[0], 1.0, q[1] - 0.025, fc, fy) or 99.0 * (q[0] > 1e-9), 0.0018 * b_cm * q[1] * 100)
        mu_d, esp_d = max(propios, key=pide_as)
        desc = capa("inferior del descanso", mu_d, cfg.d_superior, "10.5.4", esp=esp_d)

    # Transversal --------------------------------------------------------------------------------------
    fijo_t = e.armado.get("temp") or {}
    if fijo_t.get("d") in TABLA_ACEROS and float(fijo_t.get("s") or 0) > 0:
        mt: Optional[Malla] = malla(str(fijo_t["d"]), float(fijo_t["s"]), True)
    else:
        mt = None
    # 0.0018·b·t en cada capa, o el total repartido entre las dos (la norma pide el total: 9.7.2)
    repartido = cfg.transversal == "repartido"
    as_t = as_min / 2 if repartido else as_min
    if not (fijo_t.get("d") in TABLA_ACEROS and float(fijo_t.get("s") or 0) > 0):   # malla pareja: la separación del principal, o menor
        mt, _ = elegir_malla(lambda _d: as_t, cfg.diametros, cfg.d_transversal, min(s_lim, (inf["malla"] or {}).get("s", s_lim)))
    if mt is None or mt.as_col < as_t - 1e-6 or mt.s > s_norma + 1e-9:
        cubre = f"0.0018·b·t = {as_min:.2f} cm²/m{' entre las dos capas' if repartido else ' en cada capa'}"
        fallas.append(f"Acero transversal{f' {mt.texto}' if mt else ''}: no cubre {cubre} con s ≤ {s_norma:.2f} m (E.060 9.7.2 y 9.7.3).")
    temp = {"as_req": as_t, "as_total": as_min, "repartido": repartido, "s_max": s_norma, "malla": asdict(mt) if mt else None, "dc": as_t / mt.as_col if mt else 99.0}

    # Corte --------------------------------------------------------------------------------------------
    # Corte a d de cada cara, con el d de la sección que llega a ella (descanso o garganta: 11.3.1.1)
    d = inf["d"]
    d_cara = lambda esp: d + esp - t

    def seccion_corte(cara: float, esp: float, signo: float) -> Dict[str, Any]:
        dd = d_cara(esp)
        x = min(max(cara + signo * dd, xi), xs)
        en_rampa = e.sA < x < e.sB
        v = abs(vu.V(x)) * (cos if en_rampa else 1.0)
        phi_vc = phi_v * 0.53 * math.sqrt(fc) * b_cm * dd * 100 / 1000
        return {"x": x, "d": dd, "phi_vc": phi_vc, "vu": v, "en_rampa": en_rampa, "dc": v / phi_vc}

    c_inf, c_sup = seccion_corte(ci, esp_i, 1.0), seccion_corte(cs_, esp_s, -1.0)
    peor = max((c_inf, c_sup), key=lambda q: q["dc"])
    corte = {"d": peor["d"], "phi_vc": peor["phi_vc"], "inf": c_inf, "sup": c_sup, "dc": peor["dc"]}
    if corte["dc"] > 1 + 1e-9:
        fallas.append(f"Corte: Vu = {peor['vu']:.2f} > φVc = {peor['phi_vc']:.2f} tonf/m ({etq_norma} {'C.11.3.1.1' if nsr else '11.3.1.1'}).")

    # Peralte ------------------------------------------------------------------------------------------
    voladizo = max(xi - x_ini, x_fin - xs, 0.0)                                           # Tabla 9.1: voladizo, L/10
    t_min = Ln / cfg.relacion_peralte
    if voladizo / 10 > min(e.e1 if xi > x_ini else e.e2, 9.0):
        fallas.append(f"Voladizo del descanso: {voladizo:.2f} m > 10·t (E.060 Tabla 9.1).")
    # Predimensionamiento: no decide; con una garganta menor rige la deflexión calculada (E.060 9.6.2.1)
    peralte = {"t": t, "t_min": t_min, "relacion": cfg.relacion_peralte, "dc": t_min / t, "cumple": t >= t_min - 1e-9}

    # Deflexiones en servicio, con los mismos momentos de diseño (α·Mmáx al centro y su fracción en los apoyos) -----------
    deflexion: Optional[Dict[str, Any]] = None
    if inf["malla"] and sup["malla"] and (desc_sup is None or desc_sup["malla"]) and m_max > 0:
        ec, ig = coef_ec(norma) * math.sqrt(fc), b_cm * t_cm ** 3 / 12

        def inercia(q: Dict[str, Any]) -> float:
            """Inercia de la sección agrietada transformada (cm⁴)."""
            d_cm, n_as = q["d"] * 100, ES_MODULO / ec * q["malla"]["as_col"]
            c = (-n_as + math.sqrt(n_as ** 2 + 2 * b_cm * n_as * d_cm)) / b_cm
            return b_cm * c ** 3 / 3 + n_as * (d_cm - c) ** 2

        mcr = 2 * math.sqrt(fc) * ig / (t_cm / 2) / 1e5
        lam = 2.0 / (1 + 50 * (sup["malla"]["as_col"] if (e.superior or cfg.superior) == "corrido" else 0.0) / (b_cm * inf["d"] * 100))
        m_cm, m_s = alfa * max(v_cm.M(x_max), 0.0), alfa * max(vs.M(x_max), 0.0)
        partes = (fraccion[gi], fraccion[gs], 1.0)
        q = verificar_deflexion(L, None, [k * m_cm for k in partes], [k * max(m_s - m_cm, 0.0) for k in partes], [inercia(desc_sup if propio_i and desc_sup else sup), inercia(desc_sup if propio_s and desc_sup else sup), inercia(inf)],
                                ig, (mcr, mcr), ec * cos, 0.30, lam, False, "no_danables")
        deflexion = {"ec": ec, "ig": ig, "icr": inercia(inf), "mcr": mcr, "m_cm": m_cm, "m_s": m_s, "ie_cm": q["etapas"]["cm"]["ie_prom"], "ie_s": q["etapas"]["cmcv"]["ie_prom"],
                     **{k: q[k] for k in ("inmediata_cm", "inmediata_cv", "lambda", "diferida", "total", "limite_cv", "denominador_cv", "limite_total", "denominador_total", "dc")}}
        if deflexion["dc"] > 1:
            fallas.append(f"Deflexión: {q['total']:.1f} mm (viva {q['inmediata_cv']:.1f}) > L/{q['denominador_total']} = {q['limite_total']:.1f} mm (E.060 Tabla 9.2).")

    # Anclajes -----------------------------------------------------------------------------------------
    d_inf, d_sup = (inf["malla"] or {}).get("d", cfg.d_inferior), (sup["malla"] or {}).get("d", cfg.d_superior)
    ld_i, ld_s = ld_recto(d_inf, fc, fy), ld_recto(d_sup, fc, fy)
    a_fijo = float(e.armado.get("anclaje") or 0)
    anclaje = {"ld_inf": ld_i, "ld_sup": ld_s, "inf": a_fijo or subir(ld_i), "sup": a_fijo or subir(ld_s), "fijo": a_fijo > 0,
               "ldg_inf": ld_gancho(d_inf, fc, fy), "ldg_sup": ld_gancho(d_sup, fc, fy),
               "baston": max(subir(hip / 3.5), a_fijo or subir(ld_s)), "hipotenusa": hip}
    if a_fijo and a_fijo < max(ld_i, ld_s) - 1e-9:
        fallas.append(f"Anclaje: {a_fijo:.2f} m < ld = {max(ld_i, ld_s):.2f} m (E.060 12.2).")
    # ¿Cabe el anclaje recto después del cruce? En un descanso que termina en un apoyo corto, la barra que llega cruzada sigue
    # hasta REC_EXTREMO de la cara exterior; en una losa entra lo que haga falta
    anclaje["disponible_sup"] = anclaje["disponible_inf"] = None
    if e.L2 > 0 and e.apoyo_sup.corto:
        cabe = e.sC + e.apoyo_sup.entra - REC_EXTREMO - x2
        anclaje["disponible_sup"] = cabe
        if cabe < anclaje["inf"] - 1e-6:
            fallas.append(f"Anclaje: en el descanso superior caben {max(cabe, 0):.2f} m < {anclaje['inf']:.2f} m del acero inferior (E.060 12.2).")
    if e.L1 > 0 and e.apoyo_inf.corto:
        # Donde la superior llega a la cara de abajo: por la rampa o, con dado, por su cara
        x5 = e.sA + c_s if e.partido and e.quiebre == "dado" else e.sA + (-e.z0 - e.e1 + c_i + CRUCE + c_s / cos) / e.tan
        cabe = x5 + e.apoyo_inf.entra - REC_EXTREMO
        anclaje["disponible_inf"] = cabe
        if cabe < anclaje["sup"] - 1e-6:
            fallas.append(f"Anclaje: en el descanso inferior caben {max(cabe, 0):.2f} m < {anclaje['sup']:.2f} m del acero superior (E.060 12.2).")
    if e.apoyo_inf.tipo == "cimiento":
        # Patas del arranque: las dos hasta la misma profundidad, la que completa el ld de cada una
        a, fijo_p = e.apoyo_inf, float(e.armado.get("pata") or 0)
        doblez = max(0.0, -(PATA_INF * e.tan - (t - c_i) / cos))                           # bajo el piso, donde dobla la inferior
        pide, cabe = max(doblez + anclaje["inf"], anclaje["sup"]), a.h - 0.05             # su anclaje, no el fondo del cimiento
        anclaje["pata"], anclaje["doblez"] = round(min(fijo_p or subir(pide), cabe), 3), doblez
        # ld se desarrolla en el muñón de concreto armado; lo que entra al ciclópeo no cuenta. Si no cabe, el muñón sube
        # (el ciclópeo baja) hasta alojarlo, salvo que la altura del ciclópeo se haya fijado a mano
        h_cic = min(max(a.e, 0.0), a.h)
        if h_cic > 0 and not a.fijo and a.h - h_cic < subir(pide) - 1e-6:
            h_cic = round(max(0.0, a.h - subir(pide)), 3)
        anclaje["ciclopeo"] = h_cic
        anclaje["munon"] = munon = a.h - h_cic if h_cic > 0 else cabe                     # hasta dónde cuenta la pata
        util_i, util_s = min(anclaje["pata"], munon) - doblez, min(anclaje["pata"], munon)
        if util_i < ld_i - 0.005:
            fallas.append(f"Anclaje en el cimiento: la pata inferior desarrolla {util_i:.2f} m en el muñón < ld = {ld_i:.2f} m (E.060 12.2).")
        elif util_s < ld_s - 0.005:
            fallas.append(f"Anclaje en el cimiento: la pata superior desarrolla {util_s:.2f} m en el muñón < ld = {ld_s:.2f} m (E.060 12.2).")

    # Cimiento del arranque ----------------------------------------------------------------------------
    cimiento: Optional[Dict[str, Any]] = None
    if e.apoyo_inf.tipo == "cimiento":
        a = e.apoyo_inf
        h_cic = anclaje.get("ciclopeo", min(max(a.e, 0.0), a.h))
        hs = a.h - h_cic                                                       # muñón y, sobre los vuelos, relleno
        peso = cfg.gamma_ciclopeo * h_cic * a.b + cfg.gamma * hs * a.munon + GAMMA_RELLENO * hs * (a.b - a.munon)
        sigma = (vs.Ri + peso) / a.b / 10                                      # kgf/cm²
        cimiento = {"R": vs.Ri, "peso": peso, "b": a.b, "sigma": sigma, "qadm": cfg.qadm, "dc": sigma / cfg.qadm}
        if sigma > cfg.qadm + 1e-9:
            fallas.append(f"Cimiento: σ = {sigma:.2f} > qadm = {cfg.qadm:.2f} kgf/cm².")

    dc = max(inf["dc"], sup["dc"], desc["dc"] if desc else 0.0, desc_sup["dc"] if desc_sup else 0.0, temp["dc"], corte["dc"], deflexion["dc"] if deflexion else 0.0, cimiento["dc"] if cimiento else 0.0)
    return {
        "id": e.id, "cumple": not fallas, "dc": dc, "fallas": fallas,
        "geometria": {"cp": e.cp, "Lr": e.Lr, "theta": math.degrees(theta), "cos": cos, "hipotenusa": hip, "sA": e.sA, "sB": e.sB, "sC": e.sC},
        "cargas": cargas, "zonas": zonas, "analisis": analisis, "inferior": inf, "superior": sup, "descanso": desc, "descanso_sup": desc_sup, "transversal": temp,
        "corte": corte, "peralte": peralte, "deflexion": deflexion, "anclaje": anclaje, "cimiento": cimiento,
    }
