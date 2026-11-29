"""Espaciamiento de estribos, refuerzo transversal mínimo, nudo y zuncho (E.060 Cap. 21 y 7.10).

- Sistemas de muros y dual tipo I: Art. 21.4.5.
- Sistemas de pórticos y dual tipo II: Art. 21.6.4.
Medidas en cm; So y S se redondean hacia abajo al paso elegido, Lo hacia arriba a 5 cm.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

from .config import OpcionesDiseno, TipoElemento, Transversal, acero
from .estribos import ElementoTransversal
from .geometria import Rect
from .materiales import Materiales
from .secciones import Seccion


def _metros(cm: float) -> str:
    """Separación en metros para los rótulos: 7.5 cm es 0.075, 10 cm es 0.10."""
    txt = f"{cm / 100:.3f}"
    return txt[:-1] if txt.endswith("0") else txt


def _abajo(v: float, paso: float) -> float:
    r = math.floor(v / paso + 1e-9) * paso
    return r if r > 0 else math.floor(v / (paso / 2) + 1e-9) * (paso / 2)


def _arriba(v: float, paso: float) -> float:
    return math.ceil(v / paso - 1e-9) * paso


@dataclass
class Espaciamiento:
    articulo: str
    terminos_Lo: dict[str, float]
    Lo: float
    articulo_So: str
    terminos_So: dict[str, float]
    So: float
    articulo_S: str
    terminos_S: dict[str, float]
    S: float
    s_nudo: float
    tramos: list[tuple[int, float]] = field(default_factory=list)   # (cantidad, s) desde la cara
    resto: float = 0.0
    zuncho: bool = False
    diametro: str = 'Ø3/8"'
    empalme: tuple[float, float] | None = None        # tramo (cm) con estribos a So
    So_max: float | None = None                       # con estribos editados: los límites de la norma
    S_max: float | None = None

    @property
    def texto(self) -> str:
        if self.zuncho:
            return f"Zuncho {self.diametro}: @{self.So / 100:.3f} continuo, 1.5 vueltas de anclaje en cada extremo"
        if self.resto == self.So and len(self.tramos) == 1:            # confinar toda la columna
            p1 = self.tramos[0][1]
            txt = f"Estribos {self.diametro}: @{_metros(self.So)} en toda la altura"
            return txt if math.isclose(p1, self.So) else txt + f" (el 1.º a {_metros(p1)})"
        partes = [f"{n}@{_metros(s)}" for n, s in self.tramos]
        txt = f"Estribos {self.diametro}: " + ", ".join(partes + [f"Rto@{_metros(self.resto)}"])
        if self.empalme and self.resto != self.So:
            txt += f" (@{_metros(self.So)} en empalme)"
        return txt

    def posiciones(self, hn: float) -> list[float]:
        """Cotas (cm) de los estribos en la luz libre hn (m), como en el alzado:
        zonas confinadas desde ambas caras y el resto a S desde el último confinado."""
        H = hn * 100
        if self.zuncho:
            n = int(H // self.So)
            return [k * self.So for k in range(n + 1)]
        abajo, z = [], 0.0
        for n, s in self.tramos:
            for _ in range(n):
                z += s
                if z < H - z:
                    abajo.append(z)
        if self.resto == self.So and len(self.tramos) == 1:          # confinar toda la columna
            while z + self.So < H - z - self.So:
                z += self.So
                abajo.append(z)
            return abajo + [H - p for p in reversed(abajo)]
        z0 = abajo[-1] if abajo else 0.0
        e0, e1 = self.empalme if self.empalme else (math.inf, math.inf)
        centro, y = [], z0 + self.resto
        while y < H - z0 - 0.5:
            centro.append(y)
            if e0 - 1e-6 <= y < e1 - 1e-6:
                s = self.So                       # empalme confinado
            elif y < e0 < y + self.resto:
                s = e0 - y                        # un estribo justo al inicio del empalme
            else:
                s = self.resto
            y += s
        return abajo + centro + [H - p for p in reversed(abajo)]

    def posiciones_nudo(self, h_viga: float) -> list[float]:
        """Cotas (cm, medidas desde la cara inferior de la viga) de los estribos del nudo."""
        H = h_viga * 100
        out, y = [], self.s_nudo
        while y < H - 2.0:
            out.append(y)
            y += self.s_nudo
        return out

    def cantidad(self, hn: float) -> int:
        """Número de estribos (juegos) en la luz libre."""
        return len(self.posiciones(hn))

    def cantidad_nudo(self, h_viga: float) -> int:
        """Estribos del nudo superior (solo perimetrales)."""
        return 0 if self.zuncho else len(self.posiciones_nudo(h_viga))


def aplicar_edicion(e: Espaciamiento, ed: dict) -> None:
    """Estribos que eligió el usuario: {"p1": cm, "n": cantidad a So, "So": cm, "resto": cm}. Guarda los límites para verificarlos."""
    e.So_max, e.S_max = e.So, e.S
    e.So, e.S, e.resto = float(ed["So"]), float(ed["resto"]), float(ed["resto"])
    e.tramos = [(1, float(ed["p1"])), (int(ed["n"]), e.So)]


def espaciamiento(sec: Seccion, hn: float, op: OpcionesDiseno) -> Espaciamiento:
    de = acero(sec.estribo).db
    db = sec.db_min
    paso = op.paso_espaciamiento
    lo_terms = {"hn / 6": hn * 100 / 6, "max (b, h)": sec.dim_max, "S E.060": 50.0}
    Lo = _arriba(max(lo_terms.values()), 5.0)
    if op.sistema_rige.es_porticos:
        art, art_so, art_s = "21.6.4", "21.6.4.4", "21.6.4.5"
        so_terms = {"6 db": 6 * db, "min (b, h) / 3": sec.dim_min / 3, "S E.060": 10.0}
        s_terms = {"S E.060": 25.0, "10 db": 10 * db}
    else:
        art, art_so, art_s = "21.4.5", "21.4.5.3", "21.4.5.4"
        so_terms = {"8 db": 8 * db, "min (b, h) / 2": sec.dim_min / 2, "S E.060": 10.0}
        s_terms = {"S E.060": 30.0, "16 db": 16 * db, "48 de": 48 * de, "min (b, h)": sec.dim_min}
    So = _abajo(min(so_terms.values()), paso)
    s_min = min(s_terms.values())
    if op.suavizar_transicion:              # S no mayor que So + diferencia máxima
        s_min = min(s_min, So + op.diferencia_max)
    S = max(_abajo(s_min, paso), So)
    e = Espaciamiento(art, lo_terms, Lo, art_so, so_terms, So, art_s, s_terms, S,
                      op.espaciamiento_nudo(), diametro=sec.estribo)

    if op.transversal == Transversal.ESPIRAL:
        e.zuncho = True
        return e
    p1 = op.primer_estribo
    if op.confinar_toda:
        e.tramos, e.resto = [(1, p1)], So
        return e
    n_o = max(int(math.ceil((Lo - p1) / So - 1e-9)), 0)
    e.tramos = [(1, p1), (n_o, So)]
    e.resto = S
    return e


# ---------------------------------------------------------------------------
@dataclass
class VerificacionAsh:
    direccion: str
    s: float
    bc: float
    Ash1: float
    Ash2: float
    Ash: float
    exigido: bool
    rol: str = "Sección"    # rectángulo verificado: "Sección" (núcleo completo) o el brazo de la T o L que gobierna

    @property
    def requerido(self) -> float:
        return max(self.Ash1, self.Ash2)

    @property
    def estado(self) -> str:
        if self.Ash >= self.requerido - 1e-9:
            return "Cumple"
        return "No cumple" if self.exigido else "No cumple (no exigido)"


def _extension_nucleo(sec: Seccion, pieza: Rect, eje: int) -> float:
    """Largo (cm) del núcleo de la sección dentro de `pieza`, medido en X (eje 0) o Y (eje 1).

    Recorta el polígono del núcleo con el rectángulo (Sutherland-Hodgman): en una T o L la cara de la pieza que da a
    la otra no lleva recubrimiento, porque el núcleo sigue hacia el otro brazo.
    """
    poli = [(float(x), float(y)) for x, y in sec.nucleo]
    for k, lim, dentro_si_mayor in ((0, pieza.x0, True), (0, pieza.x1, False), (1, pieza.y0, True), (1, pieza.y1, False)):
        def dentro(p: tuple[float, float]) -> bool:
            return p[k] >= lim - 1e-9 if dentro_si_mayor else p[k] <= lim + 1e-9
        nuevo: list[tuple[float, float]] = []
        for i, p in enumerate(poli):
            q = poli[i - 1]
            if dentro(p) != dentro(q):
                t = (lim - q[k]) / (p[k] - q[k])
                nuevo.append((q[0] + (p[0] - q[0]) * t, q[1] + (p[1] - q[1]) * t))
            if dentro(p):
                nuevo.append(p)
        poli = nuevo
        if not poli:
            return 0.0
    vals = [p[eje] for p in poli]
    return max(vals) - min(vals)


def _ramas_con_tramo(sec: Seccion, elementos: list[ElementoTransversal], direccion: str
                     ) -> list[tuple[float, float, float, float]]:
    """Ramas paralelas a `direccion` como (posición transversal, desde, hasta, área); desde/hasta a lo largo de ella."""
    k = 0 if direccion == "X" else 1     # coordenada a lo largo de la rama
    out = []
    for e in elementos:
        if e.tipo == TipoElemento.ZUNCHO:
            continue
        v = e.vertices(sec)
        lados = [(v[0], v[1])] if e.tipo == TipoElemento.GRAPA else [(v[n], v[(n + 1) % 4]) for n in range(4)]
        for p, q in lados:
            L = float(math.hypot(q[0] - p[0], q[1] - p[1]))
            proy = abs(q[k] - p[k])
            if L < 1e-9 or proy < 1e-9:
                continue
            if e.tipo == TipoElemento.GRAPA and proy < abs(q[1 - k] - p[1 - k]):
                continue                          # grapa en la otra dirección
            out.append(((p[1 - k] + q[1 - k]) / 2, min(p[k], q[k]), max(p[k], q[k]), e.ab * proy / L))
    return out


def _ash_en_rectangulo(ramas: list[tuple[float, float, float, float]], corte_lo: float, corte_hi: float,
                       pos_lo: float, pos_hi: float) -> float:
    """Ash que cruza el corte más desfavorable del brazo: ramas cuya posición cae en [pos_lo, pos_hi] y cuyo tramo
    contiene el corte; los cortes se prueban entre las barras extremas del brazo [corte_lo, corte_hi]."""
    propias = [r for r in ramas if pos_lo - 0.5 <= r[0] <= pos_hi + 0.5 and r[2] > corte_lo and r[1] < corte_hi]
    if not propias:
        return 0.0
    a, b = corte_lo, corte_hi
    bordes = sorted({a, b, *(x for r in propias for x in r[1:3] if a < x < b)})
    # Tramos de menos de 1 cm son diferencias de redondeo entre el centro de una barra y el extremo de la rama
    cortes = [(x + y) / 2 for x, y in zip(bordes, bordes[1:]) if y - x >= 1.0] or [(a + b) / 2]
    return min(sum(r[3] for r in propias if r[1] - 1.0 <= c <= r[2] + 1.0) for c in cortes)


def ash_minimo(sec: Seccion, mat: Materiales, s: float, ash: tuple[float, float],
               op: OpcionesDiseno, elementos: list[ElementoTransversal] | None = None) -> list[VerificacionAsh]:
    """Art. 21.6.4.1. bc: dimensión del núcleo perpendicular a las ramas. Una verificación por dirección.

    Sección rectangular (o con ``ash_bc_norma=False``): bc del núcleo completo y el Ash de todas las
    ramas. T y L con ``elementos``: cada brazo completo (los brazos se traslapan en el encuentro) se verifica con su
    propio bc y las ramas que cruzan su corte más desfavorable (ACI 318 R18.7.5.4); se informa el de menor
    Ash / Ash requerido. Con la caja envolvente, la dirección corta de cada brazo exigía el bc de toda la sección.
    Ag/Ach es el de toda la sección.
    """
    nuc = sec.caja_nucleo
    k = sec.ag / sec.ach - 1
    out = []
    for i, d in enumerate("XY"):
        exigido = op.sistema_en(d).es_porticos
        brazos = sec.brazos() if op.ash_bc_norma and elementos is not None else []
        if len(brazos) > 1:
            eje = 1 if d == "X" else 0     # ramas en X: bc en Y; ramas en Y: bc en X
            ramas = _ramas_con_tramo(sec, elementos, d)
            peor: VerificacionAsh | None = None
            for n, p in enumerate(brazos, start=1):
                bc = _extension_nucleo(sec, p, eje)
                if bc <= 0:
                    continue
                # Cortes entre las barras extremas del brazo a lo largo de las ramas (fuera queda el recubrimiento)
                kk = 0 if d == "X" else 1
                en = [(b.x, b.y)[kk] for b in sec.barras if p.contiene(b.x, b.y)]
                if not en:
                    continue
                a = _ash_en_rectangulo(ramas, min(en), max(en),
                                       *((p.y0, p.y1) if d == "X" else (p.x0, p.x1)))
                v = VerificacionAsh(d, s, bc, 0.3 * s * bc * mat.fc / mat.fyh * k, 0.09 * s * bc * mat.fc / mat.fyh,
                                    a, exigido, f"Brazo {n} ({p.ancho:g}x{p.alto:g})")
                if peor is None or v.Ash / v.requerido < peor.Ash / peor.requerido:
                    peor = v
            if peor is not None:
                out.append(peor)
                continue
        if op.ash_bc_norma:
            bc = nuc.alto if d == "X" else nuc.ancho
        else:
            bc = nuc.ancho if d == "X" else nuc.alto
        a1 = 0.3 * s * bc * mat.fc / mat.fyh * k
        a2 = 0.09 * s * bc * mat.fc / mat.fyh
        out.append(VerificacionAsh(d, s, bc, a1, a2, ash[i], exigido))
    return out


@dataclass
class VerificacionNudo:
    direccion: str
    s: float
    b: float
    Av_min: float
    Av: float

    @property
    def estado(self) -> str:
        return "Cumple" if self.Av >= self.Av_min - 1e-9 else "No cumple"


def nudo(sec: Seccion, mat: Materiales, s: float, ash: tuple[float, float],
         op: OpcionesDiseno) -> list[VerificacionNudo]:
    """Art. 21.4.5.5: Av ≥ 0.2·√f'c·b·s/fy (≥ 3.5·b·s/fy, Art. 11.5.6.3)."""
    caja = sec.caja
    coef = 0.2 * math.sqrt(mat.fc)
    if op.nudo_minimo_35:
        coef = max(coef, 3.5)
    out = []
    for i, d in enumerate("XY"):
        if sec.es_circular:
            b = sec.D
        elif op.ash_bc_norma:
            b = caja.alto if d == "X" else caja.ancho
        else:
            b = caja.ancho if d == "X" else caja.alto
        out.append(VerificacionNudo(d, s, b, coef * b * s / mat.fyh, ash[i]))
    return out


# ---------------------------------------------------------------------------
@dataclass
class DisenoZuncho:
    dc: float
    Ach: float
    rho1: float         # 0.45 (Ag/Ach − 1) f'c/fyt   (Art. 10.9.3)
    rho2: float         # 0.12 f'c/fyt                (Art. 21.6.4.1, pórticos)
    Ss: float           # paso por cuantía
    smin: float
    smax: float
    S: float
    rho_col: float
    diametro: str

    @property
    def rho_req(self) -> float:
        return max(self.rho1, self.rho2)

    @property
    def estado(self) -> str:
        ok = self.rho_col >= self.rho_req - 1e-9 and self.S >= self.smin - 1e-9
        return "Cumple" if ok else "No cumple"

    @property
    def texto(self) -> str:
        return (f"Zuncho {self.diametro} @ {self.S:.1f} cm, continuo en toda la altura y anclado "
                f"con 1.5 vueltas adicionales de la barra en cada extremo.")


def zuncho(sec: Seccion, mat: Materiales, op: OpcionesDiseno) -> DisenoZuncho:
    d = acero(sec.estribo)
    dc, ach = sec.dc, sec.ach
    rho1 = 0.45 * (sec.ag / ach - 1) * mat.fc / mat.fyh
    rho2 = 0.12 * mat.fc / mat.fyh if op.sistema_rige.es_porticos else 0.0
    req = max(rho1, rho2)
    Ss = 4 * d.area / (dc * req)
    smin, smax = 2.5 + d.db, 7.5 + d.db
    S = _abajo(min(Ss, smax), op.paso_zuncho)
    return DisenoZuncho(dc, ach, rho1, rho2, Ss, smin, smax, S, 4 * d.area / (dc * S), sec.estribo)


def rho_s(sec: Seccion, s: float) -> float:
    """Cuantía volumétrica de un estribo circular o zuncho a paso s."""
    return 4 * acero(sec.estribo).area / (sec.dc * s)
