# -*- coding: utf-8 -*-
"""
Conversión del modelo extraído de ETABS (``ModeloEtabs``) al ``EdificioDTO`` que consumen el motor
de diseño y el frontend (planta 2D, vista 3D y detallado).

No depende de ETABS: funciona igual con el modelo recién extraído por OAPI o con un JSON guardado.

Ensamblado de pórticos (vigas continuas) por nivel:
    1. Las vigas horizontales del nivel se agrupan por línea directriz (dirección y desplazamiento) y se
       encadenan las que son contiguas. Las uniones viga-viga intermedias NO son apoyos.
    2. Apoyos = columnas cuya huella en planta corta el eje de la viga y muros (paralelos o transversales)
       que lo cortan. Los apoyos que se tocan se fusionan (p. ej. placa en L o columna + muro).
    3. Tramos entre caras de apoyos consecutivos; la envolvente M3/V2/T de cada tramo se obtiene
       interpolando las estaciones de las barras que lo componen, con la convención de ``motor``
       (x local desde la cara izquierda, M+ = tracción inferior, V = -dM/dx como en ETABS).
    4. Lo que no forma un pórtico diseñable (menos de dos apoyos, voladizos, tramos apoyados en vigas)
       se entrega como ``VigaSecundariaDTO`` para dibujarlo.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np

from ...core.materiales import FC_COMUNES, FC_POR_DEFECTO, FY_REFUERZO, normalizar_fc
from ..schemas import (
    ColumnaDTO, ConfiguracionArmado, EdificioDTO, EjeGrillaDTO, LosaDTO, NivelDTO, NudoApoyoDTO,
    PlacaDTO, TramoContinuoDTO, VigaContinuaInputDTO, VigaEdificioDTO, VigaSecundariaDTO,
)
from .modelo import AreaModelo, BarraModelo, FuerzasBarra, ModeloEtabs, SeccionFrameModelo

TOL_ANGULO = math.radians(1.0)    # vigas colineales
TOL_EJE = 0.10                    # m, desplazamiento máximo entre ejes de vigas de una misma línea
TOL_CONTIGUO = 0.05               # m, separación máxima entre barras encadenadas
TOL_APOYO = 0.03                  # m, holgura para detectar y fusionar apoyos
LN_MINIMA = 0.30                  # m, tramos más cortos se absorben en el apoyo
N_ESTACIONES = 21
CAMPOS_FUERZA = ("estaciones", "P_max", "P_min", "V2_max", "V2_min", "V3_max", "V3_min",
                 "T_max", "T_min", "M2_max", "M2_min", "M3_max", "M3_min")

Vec2 = Tuple[float, float]


@dataclass
class _Segmento:
    barra: BarraModelo
    sa: float                 # abscisa del extremo inicial sobre la línea (sa < sb)
    sb: float
    invertida: bool           # el nudo I de la barra está en sb (la barra va en -u)


@dataclass
class _Linea:
    nivel: str
    u: Vec2                   # dirección unitaria normalizada (u.x > 0, o u.x = 0 y u.y > 0)
    c: float                  # desplazamiento: n·p con n = (-u.y, u.x)
    segmentos: List[_Segmento] = field(default_factory=list)

    @property
    def n(self) -> Vec2:
        return (-self.u[1], self.u[0])

    def s(self, x: float, y: float) -> float:
        return self.u[0] * x + self.u[1] * y

    def dist(self, x: float, y: float) -> float:
        return self.n[0] * x + self.n[1] * y - self.c

    def punto(self, s: float) -> Vec2:
        return (self.u[0] * s + self.n[0] * self.c, self.u[1] * s + self.n[1] * self.c)


@dataclass
class _Apoyo:
    s_ini: float
    s_fin: float
    tipo: str                 # columna | placa
    ancho_b: float            # cm, dimensión perpendicular al eje de la viga
    labels: List[str] = field(default_factory=list)

    @property
    def dim(self) -> float:
        return self.s_fin - self.s_ini

    @property
    def label(self) -> str:
        unicos = list(dict.fromkeys(self.labels))
        return "+".join(unicos[:2]) + ("…" if len(unicos) > 2 else "")


def _fuerzas_dict(fb: Optional[FuerzasBarra]) -> Optional[Dict[str, List[float]]]:
    if fb is None or not fb.estaciones:
        return None
    return {k: list(getattr(fb, k)) for k in CAMPOS_FUERZA}


# Paños de un muro dividido en ETABS: se unen si están alineados y se tocan (tolerancias en m y grados)
_TOL_UNION_M = 0.01
_TOL_UNION_GRADOS = 0.5


def _unir_panos_muro(muros: Sequence[AreaModelo]) -> List[List[AreaModelo]]:
    """Agrupa los paños en que se dividió cada muro en un tramo continuo por muro (para dibujarlo entero).

    Se unen paños del mismo nivel, pier, sección y espesor, sobre la misma línea en planta y que se tocan o se
    superponen (los apilados en altura dentro del piso caen en el mismo tramo). Paños de piers distintos o en
    otra dirección quedan separados. El primer paño de cada tramo (en el orden de ETABS) le da id y etiqueta.
    """
    grupos: Dict[Tuple, List[int]] = {}
    for i, a in enumerate(muros):
        grupos.setdefault((a.nivel, a.pier, a.seccion, round(a.espesor, 3)), []).append(i)
    padre = list(range(len(muros)))

    def raiz(i: int) -> int:
        while padre[i] != i:
            padre[i] = padre[padre[i]]
            i = padre[i]
        return i

    cos_tol = math.cos(math.radians(_TOL_UNION_GRADOS))
    tol = _TOL_UNION_M

    def alineados(a: AreaModelo, b: AreaModelo) -> bool:
        """Misma dirección, b sobre la recta de a y sus tramos se tocan o se superponen.

        Las direcciones se normalizan con el largo real de las coordenadas: ``longitud`` viene redondeada y, en paños
        cortos, deja vectores no unitarios que fallaban la prueba de paralelismo."""
        La, Lb = math.hypot(a.x2 - a.x1, a.y2 - a.y1), math.hypot(b.x2 - b.x1, b.y2 - b.y1)
        if La < 1e-9 or Lb < 1e-9:
            return False
        ax, ay = (a.x2 - a.x1) / La, (a.y2 - a.y1) / La
        bx, by = (b.x2 - b.x1) / Lb, (b.y2 - b.y1) / Lb
        if abs(ax * bx + ay * by) < cos_tol:
            return False
        d1x, d1y, d2x, d2y = b.x1 - a.x1, b.y1 - a.y1, b.x2 - a.x1, b.y2 - a.y1
        if max(abs(-ay * d1x + ax * d1y), abs(-ay * d2x + ax * d2y)) > tol:
            return False
        t1, t2 = ax * d1x + ay * d1y, ax * d2x + ay * d2y
        return min(t1, t2) <= La + tol and 0.0 <= max(t1, t2) + tol

    for idx in grupos.values():
        # Barrido por x: solo se comparan paños cuyas cajas en planta se tocan
        caja = {i: (min(muros[i].x1, muros[i].x2), max(muros[i].x1, muros[i].x2),
                    min(muros[i].y1, muros[i].y2), max(muros[i].y1, muros[i].y2)) for i in idx}
        orden = sorted(idx, key=lambda i: caja[i][0])
        for k, i in enumerate(orden):
            x0, x1, y0, y1 = caja[i]
            for j in orden[k + 1:]:
                if caja[j][0] > x1 + tol:
                    break
                if caja[j][2] > y1 + tol or caja[j][3] < y0 - tol or raiz(i) == raiz(j):
                    continue
                if alineados(muros[i], muros[j]):
                    padre[raiz(j)] = raiz(i)
    tramos: Dict[int, List[AreaModelo]] = {}
    for i, a in enumerate(muros):
        tramos.setdefault(raiz(i), []).append(a)
    return list(tramos.values())     # en el orden de ETABS: cada tramo empieza con su primer paño


def _extremos_tramo(tramo: Sequence[AreaModelo]) -> Tuple[float, float, float, float]:
    """Extremos en planta del muro entero: los más alejados sobre la línea del paño más largo."""
    if len(tramo) == 1:
        a = tramo[0]
        return a.x1, a.y1, a.x2, a.y2   # type: ignore[return-value]
    ref = max(tramo, key=lambda a: a.longitud)
    p0 = np.array([ref.x1, ref.y1], dtype=float)
    u = np.array([ref.x2, ref.y2], dtype=float) - p0
    u = u / float(np.hypot(u[0], u[1]))
    ts = [float(u @ (np.array(p, dtype=float) - p0)) for a in tramo for p in ((a.x1, a.y1), (a.x2, a.y2))]
    q1, q2 = p0 + min(ts) * u, p0 + max(ts) * u
    return round(float(q1[0]), 4), round(float(q1[1]), 4), round(float(q2[0]), 4), round(float(q2[1]), 4)


class ConversorEdificio:
    """Traduce un ``ModeloEtabs`` a ``EdificioDTO`` (geometría por nivel, pórticos diseñables y fuerzas)."""

    def __init__(self, modelo: ModeloEtabs, config: Optional[ConfiguracionArmado] = None) -> None:
        self.m = modelo
        self.config = config if config is not None else ConfiguracionArmado()
        self.secciones: Dict[str, SeccionFrameModelo] = {s.nombre: s for s in modelo.secciones_frame}
        self.fuerzas: Dict[str, FuerzasBarra] = modelo.fuerzas.barras if modelo.fuerzas else {}
        self.advertencias: List[str] = []
        self.avisos_materiales: Dict[str, str] = {}   # uno por material (o sección sin material)

    @classmethod
    def convertir(cls, modelo: ModeloEtabs, config: Optional[ConfiguracionArmado] = None) -> EdificioDTO:
        return cls(modelo, config).ejecutar()

    # ------------------------------------------------------------------
    def ejecutar(self) -> EdificioDTO:
        niveles = [NivelDTO(nombre=n.nombre, z=n.z, altura=n.altura) for n in sorted(self.m.niveles_pisos(), key=lambda n: n.z)]
        ejes = [EjeGrillaDTO(nombre=g.nombre, orientacion=g.orientacion, coordenada=float(g.coordenada))
                for g in self.m.grillas if g.visible and g.coordenada is not None and g.orientacion in ("X", "Y")]
        columnas = self._columnas()
        placas = self._placas()
        cota = {n.nombre: n.z for n in niveles}
        losas = [LosaDTO(nivel=a.nivel, poligono=[[round(p[0], 4), round(p[1], 4)] for p in a.poligono],
                         espesor=round(a.espesor, 3), id=a.id,
                         # Descansos y tramos de escalera: cada vértice a su cota real, no a la del nivel
                         z=[round(p[2], 4) for p in a.poligono] if any(abs(p[2] - cota.get(a.nivel, p[2])) > 0.02 for p in a.poligono) else [])
                 for a in self.m.areas if a.tipo in ("losa", "rampa") and not a.es_abertura]

        vigas: List[VigaEdificioDTO] = []
        secundarias: List[VigaSecundariaDTO] = []
        nombres = {n.nombre for n in niveles}
        for nivel in niveles:
            for linea in self._lineas(nivel.nombre):
                apoyos_linea = self._apoyos(linea, min(q.sa for q in linea.segmentos), max(q.sb for q in linea.segmentos))
                for cadena in self._cadenas(linea, apoyos_linea):
                    v, sec = self._portico(linea, cadena, apoyos_linea, ejes)
                    if v is not None:
                        vigas.append(v)
                    secundarias.extend(sec)
        self._ids_unicos(vigas)
        if not self.fuerzas:
            self.advertencias.append("El modelo no tiene fuerzas internas (¿no está analizado?): las envolventes son nulas.")

        meta = self.m.meta
        info = {
            "archivo": meta.archivo, "programa": meta.version_programa or meta.programa,
            "fecha_extraccion": meta.fecha_extraccion, "analizado": meta.analizado,
            "combo_envolvente": (self.m.fuerzas.combos[0] if self.m.fuerzas and self.m.fuerzas.combos else None),
            "combo_servicio": (self.m.fuerzas.servicio[0] if self.m.fuerzas and self.m.fuerzas.servicio else None),
            "resumen": {**{k: v for k, v in self.m.resumen().items() if k != "porticos"},
                        "porticos_disenables": len(vigas), "vigas_secundarias": len(secundarias)},
            "niveles_sin_vigas": sorted(nombres - {v.nivel for v in vigas}),
            "modelos_auxiliares": dict(meta.modelos_auxiliares) if meta.modelos_auxiliares else None,
            "sismo_con_signo": dict(self.m.fuerzas.sismo_con_signo) if self.m.fuerzas else {},
            "avisos_materiales": list(self.avisos_materiales.values()),
            "advertencias": (list(self.avisos_materiales.values()) + list(meta.advertencias) + self.advertencias)[:60],
        }
        nombre = meta.nombre or (meta.archivo.replace("\\", "/").split("/")[-1].rsplit(".", 1)[0] if meta.archivo else "Modelo ETABS")
        return EdificioDTO(nombre=nombre, fuente="etabs", niveles=niveles, ejes=ejes, columnas=columnas,
                           placas=placas, losas=losas, vigas=vigas, vigas_secundarias=secundarias, info=info)

    # ------------------------------------------------------------------
    # Columnas y muros
    # ------------------------------------------------------------------
    def _dims_columna(self, b: BarraModelo) -> Tuple[float, float]:
        """(dimensión según el eje local 2, según el eje local 3) en m: t3 y t2 de la sección."""
        sec = self.secciones.get(b.seccion)
        t3 = sec.t3 if sec and sec.t3 > 0 else 0.40
        t2 = sec.t2 if sec and sec.t2 > 0 else t3
        return t3, t2

    def _forma_columna(self, b: BarraModelo) -> Tuple[str, Dict[str, float]]:
        """Forma real de la sección ("R", "C", "T" o "L") y sus dimensiones en cm, en ejes de la sección (local 2 = X).

        Las formas no soportadas (I, tubo, general) se dibujan como su rectángulo envolvente.
        """
        sec = self.secciones.get(b.seccion)
        if sec is None or sec.forma == "rectangular":
            return "R", {}
        t3, t2, tf, tw = sec.t3 * 100, sec.t2 * 100, sec.tf * 100, sec.tw * 100
        if sec.forma == "circular":
            return "C", {"D": round(t3, 2)}
        if sec.forma == "T" and tf > 0 and tw > 0:
            return "T", {"bf": round(t2, 2), "h": round(t3, 2), "tf": round(tf, 2), "bw": round(tw, 2), "giro": 90}
        if sec.forma == "L" and tf > 0 and tw > 0:
            return "L", {"bx": round(t3, 2), "by": round(t2, 2), "ty": round(tw, 2), "tx": round(tf, 2), "giro": 0}
        return "R", {}

    def _h_viga_en(self, b: BarraModelo, d2: float, d3: float) -> float:
        """Peralte (m) de la viga más alta que llega al nudo superior de la columna."""
        top = b.pi if b.pi[2] > b.pj[2] else b.pj
        radio = max(d2, d3) / 2 + 0.10
        h = 0.0
        for v in self.m.barras:
            if v.tipo != "viga" or abs(v.pi[2] - top[2]) > 0.10:
                continue
            if any(math.hypot(p[0] - top[0], p[1] - top[1]) <= radio for p in (v.pi, v.pj)):
                sec = self.secciones.get(v.seccion)
                h = max(h, sec.t3 if sec and sec.t3 > 0 else 0.0)
        return round(h, 3)

    @staticmethod
    def _desp_fisico(b: BarraModelo, t3: float, t2: float,
                     ejes_23: Optional[Tuple[Sequence[float], Sequence[float]]] = None) -> Tuple[float, float, float]:
        """
        Centro real de la sección respecto al eje analítico (global, m), solo para planos: desplazamientos de los
        extremos (promedio de I y J) más el punto de inserción. Los puntos 1-9 (CSI) se ven mirando en -1, con el eje
        local 2 hacia arriba y el 3 hacia la izquierda: abajo/arriba según 2 (t3), izquierda/derecha según 3 (t2).
        10 (centroide) y 11 (centro de corte) no corren la sección. Todo viene de GetAllFrames: no hay consultas extra.
        """
        fila = col = 0
        if 1 <= b.cardinal <= 9:
            fila = (1, 0, -1)[(b.cardinal - 1) // 3]      # abajo: el centro queda t3/2 por encima del punto
            col = (-1, 0, 1)[(b.cardinal - 1) % 3]        # izquierda (+3): el centro queda t2/2 hacia -3
        oi, oj = b.offset_i or [0.0, 0.0, 0.0], b.offset_j or [0.0, 0.0, 0.0]
        e2, e3 = ejes_23 if ejes_23 is not None else (b.e2, b.e3)
        d = [(oi[k] + oj[k]) / 2 + fila * t3 / 2 * e2[k] + col * t2 / 2 * e3[k] for k in range(3)]
        return d[0], d[1], d[2]

    @staticmethod
    def _ejes_viga(b: BarraModelo) -> Tuple[Tuple[float, float, float], Tuple[float, float, float]]:
        """
        Ejes locales 2 y 3 de una viga horizontal según ETABS: 1 de I a J, 2 = +Z girado ``angulo`` alrededor de 1 y
        3 = 1 × 2. Se calculan de los nudos (no de la matriz guardada, que en modelos extraídos antes venía traspuesta).
        """
        dx, dy = b.pj[0] - b.pi[0], b.pj[1] - b.pi[1]
        L = math.hypot(dx, dy) or 1.0
        e1 = (dx / L, dy / L, 0.0)
        e2 = (0.0, 0.0, 1.0)
        e3 = (e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0])
        a = math.radians(b.angulo)
        c, s = math.cos(a), math.sin(a)
        return (tuple(c * e2[k] + s * e3[k] for k in range(3)),  # type: ignore[return-value]
                tuple(-s * e2[k] + c * e3[k] for k in range(3)))

    def _excentricidad(self, linea: _Linea, qs: Sequence[_Segmento]) -> Tuple[float, float]:
        """(desplazamiento perpendicular del eje real en planta, cara superior respecto al nivel) en m, promedio por largo."""
        e = dz = L = 0.0
        for q in qs:
            sec = self.secciones.get(q.barra.seccion)
            t3 = sec.t3 if sec and sec.t3 > 0 else 0.50
            t2 = sec.t2 if sec and sec.t2 > 0 else 0.25
            dx, dy, dzc = self._desp_fisico(q.barra, t3, t2, self._ejes_viga(q.barra))
            w = max(q.sb - q.sa, 1e-6)
            e += w * (linea.n[0] * dx + linea.n[1] * dy)
            dz += w * (dzc + t3 / 2)      # cara superior = centro + t3/2 (eje 2 vertical en vigas)
            L += w
        return (round(e / L, 4), round(dz / L, 4)) if L > 0 else (0.0, 0.0)

    def _columnas(self) -> List[ColumnaDTO]:
        cols: List[ColumnaDTO] = []
        for b in self.m.barras:
            if b.tipo != "columna":
                continue
            d2, d3 = self._dims_columna(b)
            forma, dims = self._forma_columna(b)
            sec = self.secciones.get(b.seccion)
            fc, fy = self._materiales(sec, b.seccion)
            # Ejes 2 y 3 en planta según el ángulo, como la huella de la columna (`_apoyos` y el frontend)
            ang = math.radians(b.angulo)
            dxf, dyf, _ = self._desp_fisico(b, d2, d3, ((math.cos(ang), math.sin(ang), 0.0), (-math.sin(ang), math.cos(ang), 0.0)))
            cols.append(ColumnaDTO(id=b.id, label=b.label, x=round((b.pi[0] + b.pj[0]) / 2, 4),
                                   y=round((b.pi[1] + b.pj[1]) / 2, 4), bx=round(d2, 4), by=round(d3, 4),
                                   nivel=b.nivel, angulo=round(b.angulo, 2), seccion=b.seccion,
                                   fuerzas=_fuerzas_dict(self.fuerzas.get(b.id)), forma=forma, dims=dims,
                                   h_viga=self._h_viga_en(b, d2, d3), fc=fc, fy=fy,
                                   fuerzas_casos=(self.m.fuerzas.columnas_casos.get(b.id, {}) if self.m.fuerzas else {}),
                                   dx_fisico=round(dxf, 4), dy_fisico=round(dyf, 4)))
        return cols

    def _placas(self) -> List[PlacaDTO]:
        placas: List[PlacaDTO] = []
        tipo_material = {q.nombre: q.tipo for q in self.m.materiales}
        material_seccion = {q.nombre: tipo_material.get(q.material, "") for q in self.m.secciones_area}
        piers = self.m.fuerzas.piers if self.m.fuerzas else {}
        alturas = {n.nombre: n.altura for n in self.m.niveles}
        muros = [a for a in self.m.areas if a.tipo == "muro" and not a.es_abertura and a.x1 is not None and a.longitud > 1e-3]
        for tramo in _unir_panos_muro(muros):
            a = tramo[0]
            x1, y1, x2, y2 = _extremos_tramo(tramo)
            fp = piers.get(f"{a.nivel}|{a.pier}") if a.pier else None
            fuerzas = _fuerzas_dict(fp)
            if fuerzas is not None:   # estaciones relativas del pier → distancia desde la base del piso (m)
                fuerzas["estaciones"] = [round(s * alturas.get(a.nivel or "", 1.0), 4) for s in fuerzas["estaciones"]]
            casos_pier = (self.m.fuerzas.piers_casos.get(f"{a.nivel}|{a.pier}", {}) if self.m.fuerzas and a.pier else {})
            placas.append(PlacaDTO(id=a.id, label=a.pier or a.label, x1=x1, y1=y1, x2=x2, y2=y2,
                                   espesor=round(a.espesor, 3), nivel=a.nivel, seccion=a.seccion, fuerzas=fuerzas,
                                   fuerzas_casos=casos_pier,
                                   material="albanileria" if material_seccion.get(a.seccion) == "albanileria" else "concreto"))
        return placas

    # ------------------------------------------------------------------
    # Líneas y cadenas de vigas
    # ------------------------------------------------------------------
    def _lineas(self, nivel: str) -> List[_Linea]:
        lineas: List[_Linea] = []
        for b in self.m.barras:
            if b.tipo != "viga" or b.nivel != nivel or abs(b.pj[2] - b.pi[2]) > 0.05:
                continue
            dx, dy = b.pj[0] - b.pi[0], b.pj[1] - b.pi[1]
            L = math.hypot(dx, dy)
            if L < 1e-3:
                continue
            u = (dx / L, dy / L)
            invertida = u[0] < -1e-9 or (abs(u[0]) <= 1e-9 and u[1] < 0)
            if invertida:
                u = (-u[0], -u[1])
            linea = next((ln for ln in lineas if abs(ln.u[0] * u[1] - ln.u[1] * u[0]) < TOL_ANGULO
                          and abs(ln.dist(b.pi[0], b.pi[1])) < TOL_EJE), None)
            if linea is None:
                linea = _Linea(nivel=nivel, u=u, c=-u[1] * b.pi[0] + u[0] * b.pi[1])
                lineas.append(linea)
            si, sj = linea.s(b.pi[0], b.pi[1]), linea.s(b.pj[0], b.pj[1])
            linea.segmentos.append(_Segmento(barra=b, sa=min(si, sj), sb=max(si, sj), invertida=si > sj))
        return lineas

    @staticmethod
    def _cadenas(linea: _Linea, apoyos: Sequence[_Apoyo]) -> List[List[_Segmento]]:
        """Barras contiguas, o separadas por un apoyo (viga no modelada sobre un muro en línea)."""
        cadenas: List[List[_Segmento]] = []
        for seg in sorted(linea.segmentos, key=lambda q: q.sa):
            fin = max(q.sb for q in cadenas[-1]) if cadenas else 0.0
            if cadenas and (seg.sa <= fin + TOL_CONTIGUO or any(
                    a.s_ini - TOL_APOYO <= fin and seg.sa <= a.s_fin + TOL_APOYO for a in apoyos)):
                cadenas[-1].append(seg)
            else:
                cadenas.append([seg])
        return cadenas

    # ------------------------------------------------------------------
    # Apoyos
    # ------------------------------------------------------------------
    def _apoyos(self, linea: _Linea, s0: float, s1: float) -> List[_Apoyo]:
        u, n = linea.u, linea.n
        crudos: List[_Apoyo] = []
        columnas, muros, (wx1, wy1, wx2, wy2, wt) = self._apoyos_nivel(linea.nivel)
        for b in columnas:
            d2, d3 = self._dims_columna(b)
            a = math.radians(b.angulo)
            e2, e3 = (math.cos(a), math.sin(a)), (-math.sin(a), math.cos(a))
            par = d2 * abs(e2[0] * u[0] + e2[1] * u[1]) + d3 * abs(e3[0] * u[0] + e3[1] * u[1])
            perp = d2 * abs(e2[0] * n[0] + e2[1] * n[1]) + d3 * abs(e3[0] * n[0] + e3[1] * n[1])
            x, y = b.pj[0], b.pj[1]
            sc = linea.s(x, y)
            if abs(linea.dist(x, y)) <= perp / 2 + TOL_APOYO and s0 - par / 2 - TOL_APOYO <= sc <= s1 + par / 2 + TOL_APOYO:
                crudos.append(_Apoyo(sc - par / 2, sc + par / 2, "columna", round(perp * 100, 1), [b.label]))

        # Descarte previo (holgado) de los muros que no pueden tocar la línea entre s0 y s1: los que quedan se
        # revisan con _apoyo_muro como siempre, en el mismo orden
        if muros:
            d1 = n[0] * wx1 + n[1] * wy1 - linea.c
            d2_ = n[0] * wx2 + n[1] * wy2 - linea.c
            sa = u[0] * wx1 + u[1] * wy1
            sb = u[0] * wx2 + u[1] * wy2
            holgura = 6 * wt + 2 * TOL_APOYO + 1e-6
            cerca = (np.sign(d1) != np.sign(d2_)) | (np.minimum(np.abs(d1), np.abs(d2_)) <= wt / 2 + TOL_APOYO + 1e-9)
            cruza = (np.maximum(sa, sb) + holgura >= s0 - TOL_APOYO) & (np.minimum(sa, sb) - holgura <= s1 + TOL_APOYO)
            candidatos = [muros[k] for k in np.nonzero(cerca & cruza)[0]]
        else:
            candidatos = []
        for w in candidatos:
            ap = self._apoyo_muro(linea, w)
            if ap is not None and ap.s_fin >= s0 - TOL_APOYO and ap.s_ini <= s1 + TOL_APOYO:
                crudos.append(ap)

        fusionados: List[_Apoyo] = []
        for ap in sorted(crudos, key=lambda q: q.s_ini):
            if fusionados and ap.s_ini <= fusionados[-1].s_fin + TOL_APOYO:
                f = fusionados[-1]
                f.s_fin = max(f.s_fin, ap.s_fin)
                f.tipo = "placa" if "placa" in (f.tipo, ap.tipo) else "columna"
                f.ancho_b = max(f.ancho_b, ap.ancho_b)
                f.labels.extend(ap.labels)
            else:
                fusionados.append(_Apoyo(ap.s_ini, ap.s_fin, ap.tipo, ap.ancho_b, list(ap.labels)))
        return fusionados

    def _apoyos_nivel(self, nivel: str) -> Tuple[List[BarraModelo], List[AreaModelo], Tuple[np.ndarray, ...]]:
        """Columnas y muros del nivel (en el orden del modelo) con las coordenadas de los muros en arreglos; se arma
        una vez por nivel en vez de recorrer todo el modelo por cada línea de vigas."""
        cache = self.__dict__.setdefault("_cache_apoyos", {})
        if nivel not in cache:
            cols = [b for b in self.m.barras if b.tipo == "columna" and b.nivel == nivel]
            muros = [w for w in self.m.areas if w.tipo == "muro" and not w.es_abertura and w.nivel == nivel
                     and w.x1 is not None and w.longitud > 1e-3]
            arr = tuple(np.array([float(getattr(w, k)) for w in muros]) for k in ("x1", "y1", "x2", "y2", "espesor"))
            cache[nivel] = (cols, muros, arr)
        return cache[nivel]

    @staticmethod
    def _apoyo_muro(linea: _Linea, w: AreaModelo) -> Optional[_Apoyo]:
        x1, y1, x2, y2 = float(w.x1), float(w.y1), float(w.x2), float(w.y2)  # type: ignore[arg-type]
        Lw = math.hypot(x2 - x1, y2 - y1)
        wv = ((x2 - x1) / Lw, (y2 - y1) / Lw)
        t = w.espesor
        seno = abs(linea.n[0] * wv[0] + linea.n[1] * wv[1])   # |sen| del ángulo viga-muro
        etiqueta = w.pier or w.label
        if seno < 0.1:      # muro paralelo: la viga corre sobre él
            if abs(linea.dist(x1, y1)) > t / 2 + TOL_APOYO:
                return None
            s1_, s2_ = linea.s(x1, y1), linea.s(x2, y2)
            return _Apoyo(min(s1_, s2_), max(s1_, s2_), "placa", round(t * 100, 1), [etiqueta])
        lam = -linea.dist(x1, y1) / (linea.n[0] * wv[0] + linea.n[1] * wv[1])
        if not (-t / 2 - TOL_APOYO <= lam <= Lw + t / 2 + TOL_APOYO):
            return None
        si = linea.s(x1 + lam * wv[0], y1 + lam * wv[1])
        media = t / (2 * seno)
        return _Apoyo(si - media, si + media, "placa", round(Lw * 100, 1), [etiqueta])

    # ------------------------------------------------------------------
    # Pórtico
    # ------------------------------------------------------------------
    def _portico(self, linea: _Linea, cadena: List[_Segmento], apoyos_linea: Sequence[_Apoyo],
                 ejes: Sequence[EjeGrillaDTO]) -> Tuple[Optional[VigaEdificioDTO], List[VigaSecundariaDTO]]:
        s0 = min(q.sa for q in cadena)
        s1 = max(q.sb for q in cadena)
        apoyos = [_Apoyo(a.s_ini, a.s_fin, a.tipo, a.ancho_b, list(a.labels)) for a in apoyos_linea
                  if a.s_fin >= s0 - TOL_APOYO and a.s_ini <= s1 + TOL_APOYO]
        # Tramos demasiado cortos: los apoyos se funden
        k = 0
        while k < len(apoyos) - 1:
            if apoyos[k + 1].s_ini - apoyos[k].s_fin < LN_MINIMA:
                a, b = apoyos[k], apoyos.pop(k + 1)
                a.s_fin = max(a.s_fin, b.s_fin)
                a.tipo = "placa" if "placa" in (a.tipo, b.tipo) else "columna"
                a.ancho_b = max(a.ancho_b, b.ancho_b)
                a.labels.extend(b.labels)
            else:
                k += 1

        if len(apoyos) < 2:
            motivo = "sin apoyos" if not apoyos else "un solo apoyo"
            return None, [self._secundaria(linea, q, q.sa, q.sb, motivo) for q in cadena]

        ini, fin = apoyos[0].s_ini, apoyos[-1].s_fin
        # Nudos extremos para el modelo de barras: el extremo real de la barra de ETABS. Los extremos del pórtico (ini, fin)
        # son las caras exteriores de sus apoyos, datos de diseño y del modelo extruido. Si la barra sigue como voladizo, el nudo es el del apoyo.
        nodo_ini = s0 if s0 >= ini - TOL_CONTIGUO else (apoyos[0].s_ini + apoyos[0].s_fin) / 2
        nodo_fin = s1 if s1 <= fin + TOL_CONTIGUO else (apoyos[-1].s_ini + apoyos[-1].s_fin) / 2
        secundarias: List[VigaSecundariaDTO] = []
        for q in cadena:   # partes fuera de los apoyos extremos (voladizos o apoyadas en vigas)
            if q.sa < ini - TOL_CONTIGUO:
                sec = self._secundaria(linea, q, q.sa, min(q.sb, ini), "fuera de los apoyos extremos")
                if q.sb >= ini:
                    sec.nodos = [round(v, 4) for v in linea.punto(q.sa) + linea.punto(nodo_ini)]
                secundarias.append(sec)
            if q.sb > fin + TOL_CONTIGUO:
                sec = self._secundaria(linea, q, max(q.sa, fin), q.sb, "fuera de los apoyos extremos")
                if q.sa <= fin:
                    sec.nodos = [round(v, 4) for v in linea.punto(nodo_fin) + linea.punto(q.sb)]
                secundarias.append(sec)

        eje = self._nombre_eje(linea, ejes)
        direccion = "X" if abs(linea.u[0]) >= abs(linea.u[1]) else "Y"
        tramos: List[TramoContinuoDTO] = []
        avisos: List[str] = []
        for k in range(len(apoyos) - 1):
            tramos.append(self._tramo(k + 1, linea, cadena, apoyos[k].s_fin, apoyos[k + 1].s_ini, avisos,
                                      (apoyos[k].s_ini, apoyos[k + 1].s_fin)))
        nudos = [NudoApoyoDTO(id_apoyo=k, tipo=a.tipo, ancho_b=max(a.ancho_b, 10.0), peralte_h=round(a.dim * 100, 1),
                              dimension_paralela=round(a.dim, 4), es_extremo=k in (0, len(apoyos) - 1),
                              label=a.label or f"A{k + 1}")
                 for k, a in enumerate(apoyos)]
        b, h = tramos[0].b, tramos[0].h
        nivel = linea.nivel
        dto = VigaContinuaInputDTO(id_viga=f"{nivel}-{eje}", apoyos=nudos, tramos=tramos, config=self.config,
                                   nombre=f"VIGA Eje {eje} ({b / 100:.2f}x{h / 100:.2f}) ({nivel})", piso=nivel, eje=eje)
        p1, p2 = linea.punto(ini), linea.punto(fin)
        if avisos:
            self.advertencias.append(f"{nivel} Eje {eje}: " + "; ".join(dict.fromkeys(avisos)))
        exc, dz_sup = self._excentricidad(linea, cadena)
        viga = VigaEdificioDTO(id_viga=dto.id_viga, label=f"{nivel} Eje {eje}", nivel=nivel, eje=eje, direccion=direccion,
                               x1=round(p1[0], 4), y1=round(p1[1], 4), x2=round(p2[0], 4), y2=round(p2[1], 4),
                               b=b, h=h, viga=dto, nodos=[round(v, 4) for v in linea.punto(nodo_ini) + linea.punto(nodo_fin)],
                               excentricidad=exc, dz_superior=dz_sup)
        return viga, secundarias

    @staticmethod
    def _liberado_m3(cadena: List[_Segmento], s_cara: float, s_apoyo: float, lado: str) -> bool:
        """
        ¿La barra que llega a la cara tiene M3 liberado en su extremo dentro del apoyo? ``s_apoyo`` es el borde
        exterior del apoyo: el extremo de la barra debe quedar entre la cara y ese borde.
        """
        lo, hi = sorted((s_cara, s_apoyo))
        for q in cadena:
            s_ext = q.sa if lado == "izq" else q.sb          # extremo de la barra del lado del apoyo
            if not (lo - TOL_APOYO <= s_ext <= hi + TOL_APOYO):
                continue
            # Sin invertir, el nudo I está en sa; invertida, en sb
            en_i = (lado == "izq") != q.invertida
            lib = q.barra.liberaciones_i if en_i else q.barra.liberaciones_j
            if len(lib) == 6 and lib[5]:
                return True
        return False

    def _tramo(self, id_tramo: int, linea: _Linea, cadena: List[_Segmento], s_izq: float, s_der: float,
               avisos: List[str], bordes: Tuple[float, float] = (float("nan"), float("nan"))) -> TramoContinuoDTO:
        L_n = s_der - s_izq
        xs = np.linspace(0.0, L_n, N_ESTACIONES)
        seg_medio = self._segmento_en(cadena, (s_izq + s_der) / 2)
        sec = self.secciones.get(seg_medio.barra.seccion)
        h = round((sec.t3 if sec and sec.t3 > 0 else 0.50) * 100, 1)
        b = round((sec.t2 if sec and sec.t2 > 0 else 0.25) * 100, 1)
        fc, fy = self._materiales(sec, seg_medio.barra.seccion)

        campos = {k: np.zeros(N_ESTACIONES) for k in ("Mmax", "Mmin", "Vmax", "Vmin", "Tmax", "Tmin")}
        vserv = np.zeros(N_ESTACIONES)
        casos: Dict[str, Dict[str, np.ndarray]] = {}
        # Estaciones agrupadas por segmento: cada serie se interpola una vez para todas sus estaciones (np.interp da
        # lo mismo elemento a elemento que llamándolo por estación)
        grupos: Dict[int, Tuple[_Segmento, List[int], List[float]]] = {}
        for i, x in enumerate(xs):
            s = s_izq + x
            q = self._segmento_en(cadena, s, preferir_siguiente=i == 0)
            fb = self.fuerzas.get(q.barra.id)
            if fb is None or len(fb.estaciones) < 1:
                avisos.append(f"la barra {q.barra.id} no tiene fuerzas")
                continue
            g = grupos.setdefault(id(q), (q, [], []))
            g[1].append(i)
            g[2].append((q.sb - s) if q.invertida else (s - q.sa))
        for q, idx, ds in grupos.values():
            fb = self.fuerzas[q.barra.id]
            st, d = fb.estaciones, np.array(ds)

            def f(arr: List[float]) -> np.ndarray:
                return np.interp(d, st, arr) if arr else np.zeros(len(idx))
            campos["Mmax"][idx], campos["Mmin"][idx] = f(fb.M3_max), f(fb.M3_min)
            if q.invertida:   # V y T cambian de signo al invertir el eje local 1
                campos["Vmax"][idx], campos["Vmin"][idx] = -f(fb.V2_min), -f(fb.V2_max)
                campos["Tmax"][idx], campos["Tmin"][idx] = -f(fb.T_min), -f(fb.T_max)
            else:
                campos["Vmax"][idx], campos["Vmin"][idx] = f(fb.V2_max), f(fb.V2_min)
                campos["Tmax"][idx], campos["Tmin"][idx] = f(fb.T_max), f(fb.T_min)
            vserv[idx] = np.abs(f(fb.V2_servicio))
            for clave, serie in fb.por_combo.items():
                q_caso = casos.setdefault(clave, {c: np.zeros(N_ESTACIONES) for c in ("M_max", "M_min", "V_max", "V_min")})
                q_caso["M_max"][idx], q_caso["M_min"][idx] = f(serie["M3_max"]), f(serie["M3_min"])
                if q.invertida:
                    q_caso["V_max"][idx], q_caso["V_min"][idx] = -f(serie["V2_min"]), -f(serie["V2_max"])
                else:
                    q_caso["V_max"][idx], q_caso["V_min"][idx] = f(serie["V2_max"]), f(serie["V2_min"])
        r = lambda a: [round(float(v), 3) for v in a]  # noqa: E731
        return TramoContinuoDTO(
            id_tramo=id_tramo, L_n=round(L_n, 4), b=b, h=h, rec=self.config.rec_libre, fc=fc, fy=fy,
            x=r(xs), Mmax=r(campos["Mmax"]), Mmin=r(campos["Mmin"]), Vmax=r(campos["Vmax"]), Vmin=r(campos["Vmin"]),
            Tmax=r(campos["Tmax"]), Tmin=r(campos["Tmin"]),
            V_servicio_izq=round(float(vserv[0]), 3), V_servicio_der=round(float(vserv[-1]), 3),
            nombre=f"Tramo {id_tramo} ({seg_medio.barra.seccion})",
            casos={k: {c: r(a) for c, a in v.items()} for k, v in casos.items()},
            caso_sismo="SX" if abs(linea.u[0]) >= abs(linea.u[1]) else "SY",
            liberado_izq=not math.isnan(bordes[0]) and self._liberado_m3(cadena, s_izq, bordes[0], "izq"),
            liberado_der=not math.isnan(bordes[1]) and self._liberado_m3(cadena, s_der, bordes[1], "der"))

    @staticmethod
    def _segmento_en(cadena: List[_Segmento], s: float, preferir_siguiente: bool = False) -> _Segmento:
        dentro = [q for q in cadena if q.sa - 1e-6 <= s <= q.sb + 1e-6]
        if dentro:
            return dentro[-1] if preferir_siguiente else dentro[0]
        return min(cadena, key=lambda q: min(abs(s - q.sa), abs(s - q.sb)))

    def _materiales(self, sec: Optional[SeccionFrameModelo], nombre_seccion: str = "") -> Tuple[float, float]:
        """(f'c, fy) en kg/cm²: f'c del concreto de la sección si es un valor común (si no, 210 con aviso); fy siempre 4200."""
        mat = self.m.material(sec.material) if sec is not None and sec.material else None
        fc_leido = mat.fc if mat is not None else None
        fc, comun = normalizar_fc(fc_leido)
        if not comun:
            clave = mat.nombre if mat is not None else f"sección {sec.nombre if sec else nombre_seccion or '?'}"
            if clave not in self.avisos_materiales:
                if mat is None:
                    motivo = f"la sección {sec.nombre if sec else nombre_seccion or '?'} no tiene material de concreto"
                elif not fc_leido:
                    motivo = f"no se pudo leer el f'c del material «{mat.nombre}»"
                else:
                    motivo = f"el material «{mat.nombre}» tiene f'c = {fc_leido:g} kg/cm², que no es un valor común"
                self.avisos_materiales[clave] = (f"{motivo}; se usa f'c = {FC_POR_DEFECTO:g} kg/cm² "
                                                 f"(valores comunes: {', '.join(f'{v:g}' for v in FC_COMUNES)}).")
        return fc, FY_REFUERZO

    def _secundaria(self, linea: _Linea, q: _Segmento, sa: float, sb: float, motivo: str) -> VigaSecundariaDTO:
        sec = self.secciones.get(q.barra.seccion)
        p1, p2 = linea.punto(sa), linea.punto(sb)
        exc, dz_sup = self._excentricidad(linea, [q])
        return VigaSecundariaDTO(
            excentricidad=exc, dz_superior=dz_sup,
            id=q.barra.id if (sa, sb) == (q.sa, q.sb) else f"{q.barra.id}:{sa:.2f}", label=q.barra.label,
            nivel=linea.nivel, x1=round(p1[0], 4), y1=round(p1[1], 4), x2=round(p2[0], 4), y2=round(p2[1], 4),
            b=round((sec.t2 if sec and sec.t2 > 0 else 0.25) * 100, 1), h=round((sec.t3 if sec and sec.t3 > 0 else 0.50) * 100, 1),
            seccion=q.barra.seccion, motivo=motivo, fuerzas=_fuerzas_dict(self.fuerzas.get(q.barra.id)))

    @staticmethod
    def _nombre_eje(linea: _Linea, ejes: Sequence[EjeGrillaDTO]) -> str:
        ux, uy = linea.u
        if abs(uy) < 1e-3:      # viga en X: y = c
            orient, coord = "Y", linea.c
        elif abs(ux) < 1e-3:    # viga en Y: x = -c
            orient, coord = "X", -linea.c
        else:
            return f"{math.degrees(math.atan2(uy, ux)):.0f}° c={linea.c:.2f}"
        cand = [e for e in ejes if e.orientacion == orient and abs(e.coordenada - coord) <= TOL_EJE]
        if cand:
            return min(cand, key=lambda e: abs(e.coordenada - coord)).nombre
        return f"{'y' if orient == 'Y' else 'x'}={coord:.2f}"

    @staticmethod
    def _ids_unicos(vigas: List[VigaEdificioDTO]) -> None:
        """Varias cadenas en un mismo eje y nivel: sufijos -1, -2… en orden de abscisa."""
        grupos: Dict[str, List[VigaEdificioDTO]] = {}
        for v in vigas:
            grupos.setdefault(v.id_viga, []).append(v)
        for base, lista in grupos.items():
            if len(lista) < 2:
                continue
            lista.sort(key=lambda v: (v.x1, v.y1))
            for k, v in enumerate(lista, start=1):
                v.id_viga = v.viga.id_viga = f"{base}-{k}"
                v.label = f"{v.label}-{k}"
