# -*- coding: utf-8 -*-
"""
Gestor eficiente de Modelos Auxiliares de ETABS vía OAPI (algoritmo completo de 3 modelos).

Trabaja sobre copias aisladas del archivo ``.EDB`` sin tocar ni guardar sobre el modelo
original del usuario, reutilizando una única sesión API dedicada de ETABS y las estructuras
de datos de ``motor.etabs.oapi``.

Flujo de los 3 modelos para el diseño de vigas ("Con modelos auxiliares"):
1. **Modelo Base (Original — solo lectura)**:
   - Extrae la geometría 3D completa del edificio (niveles, grillas, materiales, secciones,
     nudos, barras, muros/losas y definiciones de carga).
   - Extrae en lote las fuerzas internas de las vigas debidas a los **casos sísmicos**
     (espectrales modales ``SDX``, ``SDY``, ``CSX``, ``CSY`` o estáticos ``SX``, ``SY``),
     preservando intactos los períodos modales, masas y rigideces laterales reales.

2. **Copia 1 — Modelo Articulado para Cortante Isostático (``Vg``)**:
   - Copia aislada del ``.EDB`` base en subcarpeta dedicada.
   - Desbloquea la copia y asigna liberaciones ``M33`` (``ii[5]=True, jj[5]=True``) a las
     vigas con protección topológica automática (voladizos simples, balcones proyectantes
     con apoyos colineales, intersecciones ``MESHATINTERSECTIONS`` y nudos internos de vigas
     continuas subdivididas).
   - Desactiva todos los casos sísmicos/modales (``SetRunCaseFlag``) y corre únicamente
     los casos estáticos lineales de gravedad (Carga Muerta y Carga Viva).
   - Extrae en lote las **cortantes isostáticas ``Vg``** de las vigas para el diseño por
     capacidad a cortante (NTE E.060 §21.5.3 / ACI 318).

3. **Copia 2 — Modelo Gravitatorio Corregido de Axiales (Columnas + Muros Shell Verticales)**:
   - Copia aislada del ``.EDB`` base en subcarpeta dedicada.
   - Incrementa la rigidez axial de **columnas** según ``factor_axial_columnas`` (p. ej.
     ``100x`` sobre ``Modifiers[0] = Area``) **y** la rigidez axial vertical de **todos los
     muros shell verticales** (sin importar si son placas de concreto armado, muros de
     albañilería u otro material) según ``factor_axial_muros`` (p. ej. ``100x`` sobre el
     modificador de membrana vertical ``f22`` o ``f11`` según los ejes locales del shell),
     manteniendo intactos los modificadores de Masa y Peso propio.
   - Corre únicamente los casos estáticos lineales de gravedad (Carga Muerta y Carga Viva).
   - Extrae en lote las **fuerzas internas gravitatorias (``CM`` y ``CV``)** de las vigas,
     libres de la caída/distorsión de momentos por acortamiento axial diferencial de los
     elementos verticales (columna–muro, columna–columna y muro–muro).

4. **Combinación Híbrida de Resultados**:
   - Evalúa recursivamente el árbol de combinaciones de diseño (``U1..Un`` y ``ENVOLVENTE``)
     combinando las fuerzas de **Carga Muerta y Carga Viva de la Copia 2** con las **fuerzas
     sísmicas del Modelo Base**, e inyecta el **cortante isostático ``Vg`` de la Copia 1**
     como ``V2_servicio`` en ``ModeloEtabs`` y ``EdificioDTO``.
"""

from __future__ import annotations

import copy
import hashlib
import math
import os
import shutil
import time
from collections import Counter, defaultdict
from dataclasses import dataclass, field, replace
from typing import Any, Callable, Dict, List, Optional, Sequence, Set, Tuple

import numpy as np

from .casos_memoria import (NOMBRE_ENVOLVENTE_PROPIA, LectorCaso, casos_espectrales, sin_sismo_vacio, clasificar_casos_memoria, envolvente_de_campo,
                            etiquetas_casos, nombres_caso, series_memoria,
                            servicio_de_casos)
from .conector import ConectorEtabs
from .conversor_edificio import ConversorEdificio
from .extractor_completo import EXTRAER_FUERZAS_MUROS, ExtractorEtabsCompleto, sugerir_casos_columnas, sugerir_combos
from .modelo import (
    AreaModelo,
    BarraModelo,
    CargasModelo,
    Combinacion,
    FuerzasBarra,
    FuerzasModelo,
    MaterialModelo,
    ModeloEtabs,
    NudoModelo,
    SeccionAreaModelo,
    SeccionFrameModelo,
)
from ..schemas import ConfiguracionArmado, EdificioDTO

# Tipos de patrón de carga gravitatoria en CSI ETABS OAPI (eLoadPatternType):
# 1: Dead, 2: SuperDead, 3: Live, 4: ReduceLive, 7: Snow, 11: RoofLive
PATRONES_GRAVEDAD_OAPI = {1, 2, 3, 4, 7, 11}
CAMPOS_SEIS = ("P", "V2", "V3", "T", "M2", "M3")


def _sha256(ruta: str) -> str:
    h = hashlib.sha256()
    with open(ruta, "rb") as f:
        for bloque in iter(lambda: f.read(1 << 20), b""):
            h.update(bloque)
    return h.hexdigest()


def _ret_code(res: Any) -> int:
    """Normaliza el código de retorno de métodos COM en comtypes (int directo o último ítem de tupla)."""
    if isinstance(res, (tuple, list)):
        return int(res[-1])
    return int(res)


# ===========================================================================
# Dataclasses de Configuración y Resultados
# ===========================================================================


@dataclass
class ConfigModelosAuxiliares:
    """
    Configuración de ejecución para el algoritmo de Modelos Auxiliares de ETABS.

    Attributes:
        usar_articulado_vg: Si ``True``, crea y corre la Copia 1 (vigas articuladas M33)
            para obtener las cortantes gravitatorias isostáticas ``Vg``.
        usar_corregido_axiales: Si ``True``, crea y corre la Copia 2 para obtener ``CM`` y ``CV``
            sin caída de momentos por acortamiento axial diferencial.
        metodo_gravedad: Método a emplear en la Copia 2:
            - ``"modificadores_ea"``: Incrementa la rigidez axial (EA) en columnas y la rigidez
              de membrana vertical en muros shell multiplicándolas por los factores respectivos.
            - ``"apoyos_z"``: Asigna apoyos fijos en Z (U3=True) a todos los nudos de entrepisos
              (z > z_min + 0.5 m), anulando completamente los descensos relativos en apoyos.
        factor_axial_columnas: Factor multiplicador del área axial ``A`` (``Modifiers[0]``)
            de todas las columnas en la Copia 2 cuando ``metodo_gravedad == "modificadores_ea"``
            (por defecto ``100.0``).
        factor_axial_muros: Factor multiplicador de la rigidez axial vertical de membrana
            (``f22`` o ``f11`` según ejes locales) de todos los muros shell verticales
            (concreto, albañilería, etc.) en la Copia 2 cuando ``metodo_gravedad == "modificadores_ea"``
            (por defecto ``100.0``).
        proteger_voladizos: Protege voladizos simples, balcones proyectantes y continuidad
            interna de vigas subdivididas al asignar articulaciones ``M33``.
    """

    usar_articulado_vg: bool = False
    usar_corregido_axiales: bool = False
    metodo_gravedad: str = "modificadores_ea"  # "modificadores_ea" | "apoyos_z"
    factor_axial_columnas: float = 100.0
    factor_axial_muros: float = 100.0
    proteger_voladizos: bool = True
    combo_envolvente: Optional[str] = None
    combo_servicio: Optional[str] = None
    combo_cm: Optional[str] = None
    combo_cv: Optional[str] = None
    casos_asignados: Optional[Dict[str, List[str]]] = None   # {"CM": ["CM"], "CV": ["CV"], "SX": ["SX DISEÑO"], "SY": [...]}
    envolvente_propia: bool = False                          # envolvente E.060 armada con CM, CV y sismo en lugar de la del modelo
    directorio_temporal: Optional[str] = None
    limpiar_temporales: bool = True
    config_armado: Optional[ConfiguracionArmado] = None
    casos_columnas: Optional[Dict[str, str]] = None   # {"CM": "Dead+SCM", "CV": "Live", "SX": ..., "SY": ...}
    # Modelos auxiliares hechos por el usuario (copias del modelo base modificadas solo en lo suyo): si se indican, se
    # usan en lugar de las copias automáticas. Se abren desde una copia de trabajo (su archivo no se toca) y se analizan
    # solo con los casos de gravedad (CM y CV)
    ruta_articulado_usuario: Optional[str] = None    # vigas con M33 liberado: Vg isostático
    ruta_axial_usuario: Optional[str] = None         # corrección de la caída de momentos (EA grande o apoyos en Z)

    def __post_init__(self) -> None:
        if self.metodo_gravedad not in ("modificadores_ea", "apoyos_z"):
            raise ValueError(
                f"metodo_gravedad debe ser 'modificadores_ea' o 'apoyos_z' (recibido: {self.metodo_gravedad!r})"
            )
        if self.factor_axial_columnas <= 0.0:
            raise ValueError(f"factor_axial_columnas debe ser > 0 (recibido: {self.factor_axial_columnas})")
        if self.factor_axial_muros <= 0.0:
            raise ValueError(f"factor_axial_muros debe ser > 0 (recibido: {self.factor_axial_muros})")

    @property
    def factor_rigidez_axial_columnas(self) -> float:
        """Alias compatible con versiones previas."""
        return self.factor_axial_columnas


@dataclass
class SerieElementoCaso:
    """Fuerzas internas en estaciones ordenadas por ``(ObjSta, -ElmSta, Elm)`` para una barra y caso/combo."""

    obj_sta: np.ndarray
    elm_ids: Tuple[str, ...]
    elm_sta: np.ndarray
    max_vals: Dict[str, np.ndarray]
    min_vals: Dict[str, np.ndarray]


@dataclass
class ResumenReaccionBase:
    """Reacciones globales en la base por caso o combinación (verificación de equilibrio)."""

    fz: Dict[str, float] = field(default_factory=dict)
    fx: Dict[str, float] = field(default_factory=dict)
    fy: Dict[str, float] = field(default_factory=dict)


@dataclass
class ExtraccionFuerzasVigasTresModelos:
    """
    Contenedor explícito de las fuerzas internas de las vigas en los 3 modelos y su fusión:

    - ``articulado_vg`` (Copia 1): Fuerzas/cortantes isostáticas por Carga Muerta, Carga Viva
      y Servicio (``Vg``) para el diseño por capacidad a cortante.
    - ``gravedad_axial`` (Copia 2): Fuerzas internas por Carga Muerta y Carga Viva con columnas
      (``factor_axial_columnas``) y muros shell verticales (``factor_axial_muros``) rigidizados
      axialmente, sin caída de momentos por acortamiento axial diferencial.
    - ``sismo_base`` (Modelo Base): Fuerzas internas debidas a los casos y sub-combinaciones
      sísmicas del modelo original con rigideces laterales y períodos reales.
    - ``combinadas``: Combinaciones últimas ``U_k``, ``ENVOLVENTE`` y ``Servicio (Vg)`` ya
      combinadas para consumo directo del motor de diseño y de la interfaz.
    """

    casos_gravedad: List[str] = field(default_factory=list)
    casos_sismicos: List[str] = field(default_factory=list)
    combos_gravedad: List[str] = field(default_factory=list)
    combos_sismicos: List[str] = field(default_factory=list)
    combos_diseno: List[str] = field(default_factory=list)
    combo_envolvente: Optional[str] = None
    combo_servicio: Optional[str] = None

    # dict[viga_id][nombre_caso_o_combo] -> SerieElementoCaso
    articulado_vg: Dict[str, Dict[str, SerieElementoCaso]] = field(default_factory=dict)
    gravedad_axial: Dict[str, Dict[str, SerieElementoCaso]] = field(default_factory=dict)
    sismo_base: Dict[str, Dict[str, SerieElementoCaso]] = field(default_factory=dict)
    # Vigas a las que no se les pudo dar el Vg del modelo articulado (quedan con el del análisis)
    vigas_sin_vg_isostatico: List[str] = field(default_factory=list)
    combinadas: Dict[str, Dict[str, SerieElementoCaso]] = field(default_factory=dict)


@dataclass
class ResultadoModelosAuxiliares:
    """Resultado integral de la extracción de los 3 modelos + combinación híbrida + EdificioDTO."""

    ruta_modelo_base: str
    ruta_copia_articulado: Optional[str]
    ruta_copia_axial: Optional[str]

    modelo_base: ModeloEtabs
    modelo_integrado: ModeloEtabs
    edificio_base: EdificioDTO
    edificio_integrado: EdificioDTO

    casos_gravedad_corridos: List[str]
    casos_sismicos_extraidos: List[str]
    combos_gravedad_extraidos: List[str]
    combos_sismicos_extraidos: List[str]
    combo_cm: Optional[str]
    combo_cv: Optional[str]
    combo_servicio: Optional[str]
    combo_envolvente: Optional[str]

    # Extracción explícita de vigas de los 3 casos + combinadas
    fuerzas_vigas_tres_modelos: ExtraccionFuerzasVigasTresModelos = field(
        default_factory=ExtraccionFuerzasVigasTresModelos
    )

    # Series completas crudas por modelo (vigas + columnas): dict[barra_id][caso_o_combo] -> SerieElementoCaso
    series_base: Dict[str, Dict[str, SerieElementoCaso]] = field(default_factory=dict)
    series_articulado: Dict[str, Dict[str, SerieElementoCaso]] = field(default_factory=dict)
    series_axial: Dict[str, Dict[str, SerieElementoCaso]] = field(default_factory=dict)

    # Verificaciones físicas y métricas de rendimiento
    reacciones_base: ResumenReaccionBase = field(default_factory=ResumenReaccionBase)
    reacciones_articulado: ResumenReaccionBase = field(default_factory=ResumenReaccionBase)
    reacciones_axial: ResumenReaccionBase = field(default_factory=ResumenReaccionBase)
    desplazamientos_uz_col_base: Dict[str, float] = field(default_factory=dict)
    desplazamientos_uz_col_axial: Dict[str, float] = field(default_factory=dict)
    desplazamientos_uz_muro_base: Dict[str, float] = field(default_factory=dict)
    desplazamientos_uz_muro_axial: Dict[str, float] = field(default_factory=dict)

    estadisticas_articulado: Dict[str, Any] = field(default_factory=dict)
    estadisticas_axial: Dict[str, Any] = field(default_factory=dict)
    tiempos_s: Dict[str, float] = field(default_factory=dict)
    advertencias: List[str] = field(default_factory=list)


# ===========================================================================
# Funciones Puras Desacopladas de ETABS (Topología, Secciones y Combinación)
# ===========================================================================


def _normal_poligono_3d(poly: List[List[float]], normal_fallback: Optional[List[float]] = None) -> Tuple[float, float, float]:
    """Calcula la normal unitaria 3D de un polígono mediante el método de Newell."""
    if len(poly) >= 3:
        nx = 0.0
        ny = 0.0
        nz = 0.0
        n = len(poly)
        for i in range(n):
            j = (i + 1) % n
            nx += (poly[i][1] - poly[j][1]) * (poly[i][2] + poly[j][2])
            ny += (poly[i][2] - poly[j][2]) * (poly[i][0] + poly[j][0])
            nz += (poly[i][0] - poly[j][0]) * (poly[i][1] + poly[j][1])
        mag = math.sqrt(nx * nx + ny * ny + nz * nz)
        if mag > 1e-8:
            return (nx / mag, ny / mag, nz / mag)
    if normal_fallback and len(normal_fallback) == 3:
        mag_f = math.sqrt(sum(v * v for v in normal_fallback))
        if mag_f > 1e-8:
            return (normal_fallback[0] / mag_f, normal_fallback[1] / mag_f, normal_fallback[2] / mag_f)
    return (0.0, 0.0, 1.0)


def es_muro_shell_vertical(ar: AreaModelo) -> bool:
    """
    Determina si un elemento ``AreaModelo`` es un **muro shell vertical** estructural
    (sin importar si su material es concreto armado, albañilería confinada/armada, acero u otro).

    Criterios:
    1. No es una abertura (``not ar.es_abertura``) ni un área nula virtual (``ar.tipo != 'nulo'``)
       y tiene propiedad de área asignada.
    2. Su plano es vertical: ``ar.tipo == 'muro'`` o su vector normal 3D tiene componente
       vertical ``|nz| <= 0.25`` (~75°–90° respecto a la horizontal) con desnivel ``dz >= 0.15 m``.
    """
    if ar.es_abertura:
        return False
    if ar.tipo == "nulo":
        return False
    sec = (ar.seccion or "").strip()
    if not sec or sec.lower() == "none":
        return False

    if ar.poligono and len(ar.poligono) >= 3:
        zs = [float(p[2]) for p in ar.poligono]
        dz = max(zs) - min(zs)
        _, _, nz = _normal_poligono_3d(ar.poligono, ar.normal)
        if dz >= 0.15 and abs(nz) <= 0.25:
            return True
        if dz < 0.05 and abs(nz) > 0.75:
            # Losa horizontal aunque hubiese sido etiquetada erróneamente
            return False

    return ar.tipo == "muro"


def indices_modificador_axial_muro(e1_z: float, e2_z: float) -> Tuple[int, ...]:
    """
    Determina qué índices del vector de 10 modificadores ``PropArea``/``AreaObj`` de ETABS
    gobiernan la rigidez axial vertical (dirección global ``Z``) de un muro shell vertical.

    Vector ETABS Shell Modifiers (10 elementos):
        ``[0: f11, 1: f22, 2: f12, 3: m11, 4: m22, 5: m12, 6: v13, 7: v23, 8: Mass, 9: Weight]``

    - Ejes locales estándar ETABS (``Ang = 0°`` o ``180°``): eje local ``2`` es vertical
      (``|e2_z| >= 0.90`` y ``|e1_z| <= 0.20``) → modificar únicamente ``f22`` (índice ``1``).
    - Ejes locales rotados ``±90°``: eje local ``1`` es vertical (``|e1_z| >= 0.90`` y
      ``|e2_z| <= 0.20``) → modificar únicamente ``f11`` (índice ``0``).
    - Ejes locales inclinados en el plano del muro: la rigidez vertical acopla ``f11``, ``f22``
      y ``f12`` → modificar índices ``(0, 1, 2)``.
    - Índices ``8`` (Masa) y ``9`` (Peso) JAMÁS se tocan.
    """
    a1 = abs(float(e1_z))
    a2 = abs(float(e2_z))
    if a2 >= 0.90 and a1 <= 0.20:
        return (1,)
    if a1 >= 0.90 and a2 <= 0.20:
        return (0,)
    return (0, 1, 2)


def validar_ruta_modelo_usuario(ruta: str, ruta_base: str, nombre: str) -> str:
    """Ruta absoluta de un modelo auxiliar del usuario, o un error que dice qué falta: que exista, que sea un .EDB y que
    no sea el mismo archivo del modelo base."""
    ruta = os.path.abspath(os.path.expanduser(str(ruta).strip().strip('"')))
    if not os.path.isfile(ruta):
        raise FileNotFoundError(f"No se encontró el {nombre}: {ruta}")
    if os.path.splitext(ruta)[1].lower() != ".edb":
        raise ValueError(f"El {nombre} debe ser un archivo de ETABS (.EDB): {ruta}")
    if os.path.normcase(ruta) == os.path.normcase(os.path.abspath(ruta_base)):
        raise ValueError(f"El {nombre} es el mismo archivo del modelo original; indique su copia modificada.")
    return ruta


def comparar_con_base(base: List[BarraModelo], copia: List[BarraModelo]) -> Dict[str, List[str]]:
    """Vigas y columnas del modelo base que faltan en la copia del usuario (por su nombre único en ETABS) y las que
    sobran: la copia debe tener los mismos elementos para que sus fuerzas se lean barra por barra."""
    ids = lambda bs: {b.id for b in bs if b.tipo in ("viga", "columna")}  # noqa: E731
    b0, b1 = ids(base), ids(copia)
    return {"faltan": sorted(b0 - b1), "sobran": sorted(b1 - b0)}


def clasificar_articulaciones_vigas(
    barras: List[BarraModelo],
    nudos: List[NudoModelo],
    areas: List[AreaModelo],
    proteger_voladizos: bool = True,
) -> Tuple[Dict[str, Tuple[bool, bool]], Dict[str, int]]:
    """
    Clasifica topológicamente los extremos a articular ``M33`` de todas las vigas:
    retorna ``({barra_id: (liberar_i, liberar_j)}, conteos_resumen)``.
    """
    mapa_nudos: Dict[str, NudoModelo] = {nd.id: nd for nd in nudos}
    nudos_con_apoyo_vertical: Set[str] = set()
    for nd in nudos:
        if any(nd.restricciones):
            nudos_con_apoyo_vertical.add(nd.id)
    for b in barras:
        if b.tipo in ("columna", "arriostre"):
            nudos_con_apoyo_vertical.add(b.nudo_i)
            nudos_con_apoyo_vertical.add(b.nudo_j)

    muros_por_nivel: Dict[str, List[AreaModelo]] = defaultdict(list)
    for ar in areas:
        if es_muro_shell_vertical(ar):
            for nid in ar.nudos:
                nudos_con_apoyo_vertical.add(str(nid))
            if ar.x1 is not None and ar.longitud > 1e-3:
                muros_por_nivel[ar.nivel].append(ar)

    def _punto_en_segmento_2d(
        px: float, py: float, x1: float, y1: float, x2: float, y2: float,
        tol: float = 0.06, solo_interior: bool = False,
    ) -> bool:
        dx, dy = x2 - x1, y2 - y1
        L = math.hypot(dx, dy)
        if L < 1e-4:
            return False
        proy = ((px - x1) * dx + (py - y1) * dy) / L
        if solo_interior:
            if not (tol < proy < L - tol):
                return False
        else:
            if not (-tol <= proy <= L + tol):
                return False
        dist_perp = abs((px - x1) * (-dy) + (py - y1) * dx) / L
        return dist_perp <= tol

    # Nudos que descansan sobre el segmento en planta de un muro vertical (MESHATINTERSECTIONS)
    for nd in nudos:
        if nd.id in nudos_con_apoyo_vertical:
            continue
        for w in muros_por_nivel.get(nd.nivel, ()):
            if _punto_en_segmento_2d(nd.x, nd.y, float(w.x1), float(w.y1), float(w.x2), float(w.y2)):  # type: ignore[arg-type]
                nudos_con_apoyo_vertical.add(nd.id)
                break

    vigas_por_nivel: Dict[str, List[BarraModelo]] = defaultdict(list)
    vigas_por_nudo: Dict[str, List[BarraModelo]] = defaultdict(list)
    for b in barras:
        if b.tipo == "viga":
            vigas_por_nivel[b.nivel].append(b)
            vigas_por_nudo[b.nudo_i].append(b)
            vigas_por_nudo[b.nudo_j].append(b)

    nudos_zona_voladizo: Set[str] = set()
    extremos_continuidad_interna: Set[Tuple[str, str]] = set()

    def _son_colineales(b1: BarraModelo, b2: BarraModelo) -> bool:
        cx = b1.e1[1] * b2.e1[2] - b1.e1[2] * b2.e1[1]
        cy = b1.e1[2] * b2.e1[0] - b1.e1[0] * b2.e1[2]
        cz = b1.e1[0] * b2.e1[1] - b1.e1[1] * b2.e1[0]
        return math.sqrt(cx * cx + cy * cy + cz * cz) < math.sin(math.radians(3.0))

    if proteger_voladizos:
        for niv, vigas_niv in vigas_por_nivel.items():
            ady: Dict[str, Set[str]] = defaultdict(set)
            nudos_en_viga_anfitriona: Set[str] = set()

            nudos_niv: Set[str] = set()
            for b in vigas_niv:
                nudos_niv.add(b.nudo_i)
                nudos_niv.add(b.nudo_j)
                ady[b.nudo_i].add(b.nudo_j)
                ady[b.nudo_j].add(b.nudo_i)

            # Conectar nudos que descansan sobre el interior de una viga anfitriona
            for nid in nudos_niv:
                if nid in nudos_con_apoyo_vertical:
                    continue
                nd_obj = mapa_nudos.get(nid)
                if nd_obj is None:
                    continue
                for bh in vigas_niv:
                    if nid in (bh.nudo_i, bh.nudo_j):
                        continue
                    if _punto_en_segmento_2d(
                        nd_obj.x, nd_obj.y, bh.pi[0], bh.pi[1], bh.pj[0], bh.pj[1],
                        tol=0.06, solo_interior=True,
                    ):
                        nudos_en_viga_anfitriona.add(nid)
                        ady[nid].add(bh.nudo_i)
                        ady[bh.nudo_i].add(nid)
                        ady[nid].add(bh.nudo_j)
                        ady[bh.nudo_j].add(nid)

            visitados: Set[str] = set()
            for nid_semilla in nudos_niv:
                if nid_semilla in nudos_con_apoyo_vertical or nid_semilla in visitados:
                    continue
                comp: Set[str] = set()
                apoyos_borde: Set[str] = set()
                cola = [nid_semilla]
                visitados.add(nid_semilla)
                while cola:
                    actual = cola.pop()
                    comp.add(actual)
                    for vec in ady.get(actual, ()):
                        if vec in nudos_con_apoyo_vertical:
                            apoyos_borde.add(vec)
                        elif vec not in visitados:
                            visitados.add(vec)
                            cola.append(vec)

                pts_apoyo = [(mapa_nudos[s].x, mapa_nudos[s].y) for s in apoyos_borde if s in mapa_nudos]
                pts_comp = [(mapa_nudos[c].x, mapa_nudos[c].y) for c in comp if c in mapa_nudos]

                es_voladizo = False
                if len(pts_apoyo) <= 1:
                    es_voladizo = True
                else:
                    max_d2 = -1.0
                    pa, pb = pts_apoyo[0], pts_apoyo[1]
                    for i_p in range(len(pts_apoyo)):
                        for j_p in range(i_p + 1, len(pts_apoyo)):
                            d2 = (pts_apoyo[j_p][0] - pts_apoyo[i_p][0]) ** 2 + (pts_apoyo[j_p][1] - pts_apoyo[i_p][1]) ** 2
                            if d2 > max_d2:
                                max_d2 = d2
                                pa, pb = pts_apoyo[i_p], pts_apoyo[j_p]
                    L_base = math.sqrt(max(max_d2, 0.0))
                    if L_base < 0.10:
                        es_voladizo = True
                    else:
                        ux, uy = (pb[0] - pa[0]) / L_base, (pb[1] - pa[1]) / L_base
                        max_desv_apoyos = max(abs((px - pa[0]) * (-uy) + (py - pa[1]) * ux) for px, py in pts_apoyo)
                        max_desv_comp = max((abs((px - pa[0]) * (-uy) + (py - pa[1]) * ux) for px, py in pts_comp), default=0.0)
                        if max_desv_apoyos < 0.12 and max_desv_comp > 0.15:
                            es_voladizo = True

                if es_voladizo:
                    nudos_zona_voladizo.update(comp)

            for nid in nudos_niv:
                if nid in nudos_con_apoyo_vertical or nid in nudos_zona_voladizo or nid in nudos_en_viga_anfitriona:
                    continue
                lista_v = [b for b in vigas_por_nudo.get(nid, ()) if b.nivel == niv]
                if len(lista_v) == 2:
                    extremos_continuidad_interna.add((lista_v[0].id, nid))
                    extremos_continuidad_interna.add((lista_v[1].id, nid))
                elif len(lista_v) >= 3:
                    for i_a in range(len(lista_v)):
                        for i_b in range(i_a + 1, len(lista_v)):
                            if _son_colineales(lista_v[i_a], lista_v[i_b]):
                                extremos_continuidad_interna.add((lista_v[i_a].id, nid))
                                extremos_continuidad_interna.add((lista_v[i_b].id, nid))

    extremos_articulados: Dict[str, Tuple[bool, bool]] = {}
    n_vigas_total = 0
    n_voladizos_protegidos = 0
    n_subdivisiones_protegidas = 0

    for b in barras:
        if b.tipo != "viga":
            continue
        n_vigas_total += 1
        lib_i = True
        lib_j = True

        if proteger_voladizos:
            if b.nudo_i in nudos_zona_voladizo or b.nudo_j in nudos_zona_voladizo:
                lib_i = False
                lib_j = False
                n_voladizos_protegidos += 1
            else:
                if (b.id, b.nudo_i) in extremos_continuidad_interna:
                    lib_i = False
                    n_subdivisiones_protegidas += 1
                if (b.id, b.nudo_j) in extremos_continuidad_interna:
                    lib_j = False
                    n_subdivisiones_protegidas += 1

        extremos_articulados[b.id] = (lib_i, lib_j)

    conteos = {
        "vigas_totales": n_vigas_total,
        "voladizos_protegidos": n_voladizos_protegidos,
        "extremos_continuidad_interna_protegidos": len(extremos_continuidad_interna),
        "extremos_internos_sin_liberar": n_subdivisiones_protegidas,
    }
    return extremos_articulados, conteos


def clasificar_secciones_columnas(
    barras: List[BarraModelo],
    secciones_frame: List[SeccionFrameModelo],
    factor: float = 100.0,
) -> Dict[str, Any]:
    """
    Clasifica las secciones de columna exclusivamente a partir de objetos ``BarraModelo`` con
    ``b.tipo == 'columna'`` (sin depender de ``uso_concreto``) y calcula sus nuevos modificadores
    multiplicando únicamente ``Modifiers[0]`` (Área axial ``A``) por ``factor``.
    """
    columnas = [b for b in barras if b.tipo == "columna"]
    sec_columnas = {b.seccion for b in columnas}
    sec_otros = {b.seccion for b in barras if b.tipo != "columna"}

    sec_exclusivas = sorted(sec_columnas - sec_otros)
    sec_compartidas = sorted(sec_columnas & sec_otros)
    mapa_sec = {s.nombre: s for s in secciones_frame}

    nuevos_mods_exclusivas: Dict[str, List[float]] = {}
    for sec_nom in sec_exclusivas:
        sec_obj = mapa_sec.get(sec_nom)
        base = list(sec_obj.modificadores) if (sec_obj and len(sec_obj.modificadores) == 8) else [1.0] * 8
        mods = list(base)
        mods[0] = round(base[0] * factor, 6)
        nuevos_mods_exclusivas[sec_nom] = mods

    return {
        "columnas": columnas,
        "secciones_exclusivas": sec_exclusivas,
        "secciones_compartidas": sec_compartidas,
        "nuevos_mods_exclusivas": nuevos_mods_exclusivas,
    }


def clasificar_secciones_muros_verticales(
    areas: List[AreaModelo],
    secciones_area: List[SeccionAreaModelo],
    materiales: Optional[List[MaterialModelo]] = None,
    ejes_verticales_por_muro: Optional[Dict[str, Tuple[int, ...]]] = None,
    factor: float = 100.0,
) -> Dict[str, Any]:
    """
    Clasifica todos los muros shell verticales (concreto armado, albañilería u otro material)
    y determina qué secciones pueden modificarse en bloque vía ``PropArea.SetModifiers`` y qué
    objetos individuales requieren ``AreaObj.SetModifiers`` (secciones compartidas con losas/rampas
    o muros con ejes locales rotados dentro de una misma sección).

    En el vector de 10 modificadores ``[f11, f22, f12, m11, m22, m12, v13, v23, Mass, Weight]``:
    - Solo se escalan los índices axiales verticales dados por ``indices_modificador_axial_muro``
      (por defecto ``(1,)`` = ``f22`` cuando el eje local 2 del muro es vertical ``+Z``).
    - ``Mass`` (índice ``8``) y ``Weight`` (índice ``9``) permanecen intactos en ``1.0`` (o su valor original).
    """
    muros_vert = [ar for ar in areas if es_muro_shell_vertical(ar)]
    ids_muros = {ar.id for ar in muros_vert}

    sec_muros = {ar.seccion for ar in muros_vert}
    sec_no_muros = {
        ar.seccion
        for ar in areas
        if not ar.es_abertura and ar.tipo != "nulo" and ar.id not in ids_muros and ar.seccion
    }

    mapa_sec_area = {s.nombre: s for s in secciones_area}
    mapa_mat = {m.nombre: m.tipo for m in (materiales or [])}

    # Desglose informativo por tipo de material (concreto, albanileria, acero, otro)
    conteo_materiales: Counter[str] = Counter()
    muros_por_seccion: Dict[str, List[AreaModelo]] = defaultdict(list)
    indices_por_muro: Dict[str, Tuple[int, ...]] = {}

    for ar in muros_vert:
        muros_por_seccion[ar.seccion].append(ar)
        sec_obj = mapa_sec_area.get(ar.seccion)
        tipo_mat = ar.material_tipo or (mapa_mat.get(sec_obj.material, "otro") if sec_obj else "otro")
        conteo_materiales[tipo_mat] += 1
        idxs = (ejes_verticales_por_muro or {}).get(ar.id, (1,))
        indices_por_muro[ar.id] = idxs

    secciones_exclusivas_uniformes: Dict[str, Tuple[int, ...]] = {}
    secciones_por_objeto: List[str] = []

    for sec_nom in sorted(sec_muros):
        if sec_nom in sec_no_muros:
            secciones_por_objeto.append(sec_nom)
            continue
        conjuntos_idx = {indices_por_muro[ar.id] for ar in muros_por_seccion[sec_nom]}
        if len(conjuntos_idx) == 1:
            secciones_exclusivas_uniformes[sec_nom] = next(iter(conjuntos_idx))
        else:
            secciones_por_objeto.append(sec_nom)

    nuevos_mods_exclusivas: Dict[str, List[float]] = {}
    for sec_nom, idxs_ax in secciones_exclusivas_uniformes.items():
        sec_obj = mapa_sec_area.get(sec_nom)
        base = list(sec_obj.modificadores) if (sec_obj and len(sec_obj.modificadores) == 10) else [1.0] * 10
        mods = list(base)
        for idx_m in idxs_ax:
            mods[idx_m] = round(base[idx_m] * factor, 6)
        nuevos_mods_exclusivas[sec_nom] = mods

    return {
        "muros_verticales": muros_vert,
        "conteo_por_material": dict(conteo_materiales),
        "indices_por_muro": indices_por_muro,
        "secciones_exclusivas_uniformes": secciones_exclusivas_uniformes,
        "secciones_por_objeto": secciones_por_objeto,
        "nuevos_mods_exclusivas": nuevos_mods_exclusivas,
    }


def alinear_vector(sta_destino: np.ndarray, sta_origen: np.ndarray, valores_origen: np.ndarray) -> np.ndarray:
    """Alinea una serie de estaciones ``sta_origen`` sobre ``sta_destino`` sin interpolar si ya coinciden."""
    if len(sta_destino) == len(sta_origen) and np.allclose(sta_destino, sta_origen, atol=1e-4):
        return valores_origen
    return np.interp(sta_destino, sta_origen, valores_origen)


def _escalar_intervalo_serie(
    serie: SerieElementoCaso,
    factor: float,
    sta_ref: np.ndarray,
    elm_ids_ref: Tuple[str, ...],
    elm_sta_ref: np.ndarray,
) -> Tuple[Dict[str, np.ndarray], Dict[str, np.ndarray]]:
    """
    Multiplica una ``SerieElementoCaso`` con ramas ``(max, min)`` por un escalar real ``factor``:
    - Si ``factor >= 0``: ``[factor * min, factor * max]``
    - Si ``factor < 0``:  ``[factor * max, factor * min]`` (invierte signos en ``-SDX``, ``-SX``, etc.).
    """
    out_max: Dict[str, np.ndarray] = {}
    out_min: Dict[str, np.ndarray] = {}
    misma_malla = (
        len(sta_ref) == len(serie.obj_sta)
        and serie.elm_ids == elm_ids_ref
        and np.allclose(sta_ref, serie.obj_sta, atol=1e-4)
    )
    for c in CAMPOS_SEIS:
        v_hi = serie.max_vals[c] if misma_malla else alinear_vector(sta_ref, serie.obj_sta, serie.max_vals[c])
        v_lo = serie.min_vals[c] if misma_malla else alinear_vector(sta_ref, serie.obj_sta, serie.min_vals[c])
        if factor >= 0.0:
            out_max[c] = factor * v_hi
            out_min[c] = factor * v_lo
        else:
            out_max[c] = factor * v_lo
            out_min[c] = factor * v_hi
    return out_max, out_min


def evaluar_arbol_combinacion_barra(
    nombre_objetivo: str,
    cargas: CargasModelo,
    casos_gravedad: Set[str],
    mapa_gravedad: Dict[str, SerieElementoCaso],
    mapa_sismo_base: Dict[str, SerieElementoCaso],
    plantilla_estaciones: SerieElementoCaso,
    memo: Optional[Dict[str, Optional[SerieElementoCaso]]] = None,
    pila: Tuple[str, ...] = (),
) -> Optional[SerieElementoCaso]:
    """
    Evalúa recursivamente cualquier ``CasoCarga`` o ``Combinacion`` (``lineal``, ``envolvente``,
    ``absoluta``, ``srss``, ``rango``) combinando:
    - Casos base gravitatorios (``nom in casos_gravedad``) desde ``mapa_gravedad`` (Copia 2 Axial 100x), y
    - Casos base sísmicos / laterales (``nom not in casos_gravedad``) desde ``mapa_sismo_base`` (Modelo Base).
    """
    if memo is None:
        memo = {}
    if nombre_objetivo in memo:
        return memo[nombre_objetivo]
    if nombre_objetivo in pila:
        return None

    mapa_combos = {cb.nombre: cb for cb in cargas.combinaciones}
    set_casos = {cs.nombre for cs in cargas.casos}

    sta_ref = plantilla_estaciones.obj_sta
    elms_ref = plantilla_estaciones.elm_ids
    esta_ref = plantilla_estaciones.elm_sta
    n_pts = len(sta_ref)

    # 1. Caso base: es un LoadCase simple
    if nombre_objetivo in set_casos and nombre_objetivo not in mapa_combos:
        fuente = mapa_gravedad if nombre_objetivo in casos_gravedad else mapa_sismo_base
        caso = fuente.get(nombre_objetivo)
        if caso is None:
            # Fallback al otro mapa si existiera
            caso = mapa_sismo_base.get(nombre_objetivo) or mapa_gravedad.get(nombre_objetivo)
        memo[nombre_objetivo] = caso
        return caso

    # 2. Caso recursivo: es una Combinacion en cargas.combinaciones
    cb = mapa_combos.get(nombre_objetivo)
    if cb is None or not cb.items:
        caso_directo = (
            mapa_gravedad.get(nombre_objetivo)
            if nombre_objetivo in casos_gravedad
            else (mapa_sismo_base.get(nombre_objetivo) or mapa_gravedad.get(nombre_objetivo))
        )
        memo[nombre_objetivo] = caso_directo
        return caso_directo

    hijos_evaluados: List[Tuple[SerieElementoCaso, float]] = []
    nueva_pila = pila + (nombre_objetivo,)
    for it in cb.items:
        if it.es_combo and it.nombre in mapa_combos:
            sub = evaluar_arbol_combinacion_barra(
                it.nombre, cargas, casos_gravedad, mapa_gravedad, mapa_sismo_base,
                plantilla_estaciones, memo, nueva_pila,
            )
        elif not it.es_combo and it.nombre in set_casos:
            fuente = mapa_gravedad if it.nombre in casos_gravedad else mapa_sismo_base
            sub = fuente.get(it.nombre) or mapa_sismo_base.get(it.nombre) or mapa_gravedad.get(it.nombre)
        else:
            sub = evaluar_arbol_combinacion_barra(
                it.nombre, cargas, casos_gravedad, mapa_gravedad, mapa_sismo_base,
                plantilla_estaciones, memo, nueva_pila,
            )
        if sub is None:
            memo[nombre_objetivo] = None
            return None
        hijos_evaluados.append((sub, float(it.factor)))

    if not hijos_evaluados:
        memo[nombre_objetivo] = None
        return None

    tipo_cb = cb.tipo.lower()

    if tipo_cb == "lineal":
        acc_max = {c: np.zeros(n_pts, dtype=np.float64) for c in CAMPOS_SEIS}
        acc_min = {c: np.zeros(n_pts, dtype=np.float64) for c in CAMPOS_SEIS}
        for sub_s, fac in hijos_evaluados:
            s_hi, s_lo = _escalar_intervalo_serie(sub_s, fac, sta_ref, elms_ref, esta_ref)
            for c in CAMPOS_SEIS:
                acc_max[c] = acc_max[c] + s_hi[c]
                acc_min[c] = acc_min[c] + s_lo[c]
        res = SerieElementoCaso(sta_ref, elms_ref, esta_ref, acc_max, acc_min)

    elif tipo_cb == "envolvente":
        s0_hi, s0_lo = _escalar_intervalo_serie(
            hijos_evaluados[0][0], hijos_evaluados[0][1], sta_ref, elms_ref, esta_ref
        )
        env_max = {c: s0_hi[c].copy() for c in CAMPOS_SEIS}
        env_min = {c: s0_lo[c].copy() for c in CAMPOS_SEIS}
        for sub_s, fac in hijos_evaluados[1:]:
            s_hi, s_lo = _escalar_intervalo_serie(sub_s, fac, sta_ref, elms_ref, esta_ref)
            for c in CAMPOS_SEIS:
                env_max[c] = np.maximum(env_max[c], s_hi[c])
                env_min[c] = np.minimum(env_min[c], s_lo[c])
        res = SerieElementoCaso(sta_ref, elms_ref, esta_ref, env_max, env_min)

    elif tipo_cb == "absoluta":
        acc_abs = {c: np.zeros(n_pts, dtype=np.float64) for c in CAMPOS_SEIS}
        for sub_s, fac in hijos_evaluados:
            s_hi, s_lo = _escalar_intervalo_serie(sub_s, abs(fac), sta_ref, elms_ref, esta_ref)
            for c in CAMPOS_SEIS:
                acc_abs[c] = acc_abs[c] + np.maximum(np.abs(s_hi[c]), np.abs(s_lo[c]))
        res = SerieElementoCaso(
            sta_ref, elms_ref, esta_ref,
            {c: acc_abs[c].copy() for c in CAMPOS_SEIS},
            {c: -acc_abs[c].copy() for c in CAMPOS_SEIS},
        )

    elif tipo_cb == "srss":
        acc_sq = {c: np.zeros(n_pts, dtype=np.float64) for c in CAMPOS_SEIS}
        for sub_s, fac in hijos_evaluados:
            s_hi, s_lo = _escalar_intervalo_serie(sub_s, abs(fac), sta_ref, elms_ref, esta_ref)
            for c in CAMPOS_SEIS:
                amp = np.maximum(np.abs(s_hi[c]), np.abs(s_lo[c]))
                acc_sq[c] = acc_sq[c] + amp * amp
        raiz = {c: np.sqrt(acc_sq[c]) for c in CAMPOS_SEIS}
        res = SerieElementoCaso(
            sta_ref, elms_ref, esta_ref,
            {c: raiz[c].copy() for c in CAMPOS_SEIS},
            {c: -raiz[c].copy() for c in CAMPOS_SEIS},
        )

    else:  # "rango" (Range Add en CSI ETABS)
        acc_max = {c: np.zeros(n_pts, dtype=np.float64) for c in CAMPOS_SEIS}
        acc_min = {c: np.zeros(n_pts, dtype=np.float64) for c in CAMPOS_SEIS}
        for sub_s, fac in hijos_evaluados:
            s_hi, s_lo = _escalar_intervalo_serie(sub_s, fac, sta_ref, elms_ref, esta_ref)
            for c in CAMPOS_SEIS:
                acc_max[c] = acc_max[c] + np.maximum(0.0, s_hi[c])
                acc_min[c] = acc_min[c] + np.minimum(0.0, s_lo[c])
        res = SerieElementoCaso(sta_ref, elms_ref, esta_ref, acc_max, acc_min)

    memo[nombre_objetivo] = res
    return res


def serie_a_fuerzas_barra(
    serie_env: SerieElementoCaso,
    serie_serv: Optional[SerieElementoCaso],
) -> FuerzasBarra:
    """Colapsa una ``SerieElementoCaso`` a estaciones únicas ``ObjSta`` (formato ``FuerzasBarra``)."""
    estaciones_unicas = np.unique(np.round(serie_env.obj_sta, 4))
    estaciones_unicas.sort()

    out: Dict[str, List[float]] = {f"{c}_{m}": [] for c in CAMPOS_SEIS for m in ("max", "min")}
    v2_serv: List[float] = []

    for s_val in estaciones_unicas:
        mask = np.abs(serie_env.obj_sta - s_val) < 0.005
        for c in CAMPOS_SEIS:
            vals_max = serie_env.max_vals[c][mask]
            vals_min = serie_env.min_vals[c][mask]
            out[f"{c}_max"].append(round(float(np.max(vals_max)), 3) if len(vals_max) else 0.0)
            out[f"{c}_min"].append(round(float(np.min(vals_min)), 3) if len(vals_min) else 0.0)

        if serie_serv is not None and len(serie_serv.obj_sta) > 0:
            mask_s = np.abs(serie_serv.obj_sta - s_val) < 0.005
            if np.any(mask_s):
                v_abs = max(
                    float(np.max(np.abs(serie_serv.max_vals["V2"][mask_s]))),
                    float(np.max(np.abs(serie_serv.min_vals["V2"][mask_s]))),
                )
                v2_serv.append(round(v_abs, 3))
            else:
                v_interp = float(np.interp(s_val, serie_serv.obj_sta, np.abs(serie_serv.max_vals["V2"])))
                v2_serv.append(round(v_interp, 3))
        else:
            v2_serv.append(0.0)

    return FuerzasBarra(
        estaciones=[round(float(x), 4) for x in estaciones_unicas],
        P_max=out["P_max"], P_min=out["P_min"],
        V2_max=out["V2_max"], V2_min=out["V2_min"],
        V3_max=out["V3_max"], V3_min=out["V3_min"],
        T_max=out["T_max"], T_min=out["T_min"],
        M2_max=out["M2_max"], M2_min=out["M2_min"],
        M3_max=out["M3_max"], M3_min=out["M3_min"],
        V2_servicio=v2_serv,
    )


def mezclar_casos_columnas(
    base: Dict[str, Dict[str, Dict[str, List[float]]]],
    gravedad_corregida: Optional[Dict[str, Dict[str, Dict[str, List[float]]]]],
) -> Dict[str, Dict[str, Dict[str, List[float]]]]:
    """Casos de servicio de las columnas: CM y CV de la copia corregida, SX y SY del modelo base; sin dato corregido queda el de base."""
    mezcla = copy.deepcopy(base)
    for id_col, casos in (gravedad_corregida or {}).items():
        for clave in ("CM", "CV"):
            if clave in casos:
                previo = mezcla.setdefault(id_col, {}).get(clave, {})
                mezcla[id_col][clave] = {**previo, **copy.deepcopy(casos[clave])}
    return mezcla


def combinar_fuerzas_tres_modelos(
    barras: List[BarraModelo],
    cargas: CargasModelo,
    fuerzas_base: Optional[FuerzasModelo],
    series_base: Dict[str, Dict[str, SerieElementoCaso]],
    series_art: Dict[str, Dict[str, SerieElementoCaso]],
    series_ax: Dict[str, Dict[str, SerieElementoCaso]],
    casos_gravedad: List[str],
    casos_sismicos: List[str],
    combos_gravedad: List[str],
    combos_sismicos: List[str],
    combos_diseno: List[str],
    combo_env: Optional[str],
    combo_serv: Optional[str],
    pesos_gravedad_por_combo: Dict[str, Dict[str, float]],
    config: ConfigModelosAuxiliares,
    casos_memoria: Optional[Dict[str, List[str]]] = None,
    columnas_casos_axial: Optional[Dict[str, Dict[str, Dict[str, List[float]]]]] = None,
) -> Tuple[FuerzasModelo, ExtraccionFuerzasVigasTresModelos]:
    """
    Combina de forma pura (sin depender de ETABS) las fuerzas de los 3 modelos:

    1. **Copia 1 (Articulado ``Vg``)**: extrae ``V2_servicio`` isostático en vigas para diseño
       por capacidad a cortante.
    2. **Copia 2 (Axial Columnas + Muros Shell Verticales)**: provee las fuerzas internas de
       Carga Muerta y Carga Viva libres de acortamiento axial diferencial.
    3. **Modelo Base**: provee las fuerzas internas sísmicas del modelo original.

    Retorna ``(FuerzasModelo, ExtraccionFuerzasVigasTresModelos)``.
    """
    set_grav = set(casos_gravedad)
    set_casos_sismicos_y_combos = set(casos_sismicos) | set(combos_sismicos)
    set_casos_grav_y_combos = set(casos_gravedad) | set(combos_gravedad)

    fm = FuerzasModelo()
    if combo_env:
        fm.combos.append(combo_env)
    if combo_serv:
        fm.servicio.append(combo_serv)
    elif config.usar_articulado_vg:
        fm.servicio.append("SERVICIO_ISOSTATICO_AUTO")
    elif config.casos_asignados:
        fm.servicio.append("CM+CV")

    if fuerzas_base and fuerzas_base.piers:
        fm.piers = copy.deepcopy(fuerzas_base.piers)
    if fuerzas_base:
        fm.casos_columnas = dict(fuerzas_base.casos_columnas)
        fm.columnas_casos = mezclar_casos_columnas(fuerzas_base.columnas_casos, columnas_casos_axial)
        fm.piers_casos = copy.deepcopy(fuerzas_base.piers_casos)
        fm.muros_reacciones = copy.deepcopy(fuerzas_base.muros_reacciones)
        fm.columnas_reacciones = copy.deepcopy(fuerzas_base.columnas_reacciones)
        if columnas_casos_axial:
            fm.columnas_casos_base = {b: copy.deepcopy(fuerzas_base.columnas_casos[b]) for b in fm.columnas_reacciones if b in fuerzas_base.columnas_casos}
        fm.sismo_con_signo = dict(fuerzas_base.sismo_con_signo)

    detalle_vigas = ExtraccionFuerzasVigasTresModelos(
        casos_gravedad=list(casos_gravedad),
        casos_sismicos=list(casos_sismicos),
        combos_gravedad=list(combos_gravedad),
        combos_sismicos=list(combos_sismicos),
        combos_diseno=list(combos_diseno),
        combo_envolvente=combo_env,
        combo_servicio=combo_serv,
    )

    # Identificar patrones ReduceLive por si hay que sintetizar servicio sin duplicar sobrecarga
    patrones_reduce = {p.nombre for p in cargas.patrones if p.tipo_etabs == 4}
    patrones_live = {p.nombre for p in cargas.patrones if p.tipo_etabs == 3}

    for b in barras:
        if b.tipo not in ("viga", "columna"):
            continue
        mapa_base = series_base.get(b.id, {})
        mapa_art = series_art.get(b.id, {})
        mapa_ax = series_ax.get(b.id, {})

        s_env_base = mapa_base.get(combo_env) if combo_env else None
        if s_env_base is None:
            continue
        # Con apoyos fijos en Z las columnas casi no reciben axial por gravedad: se quedan con el modelo base
        corregir = config.usar_corregido_axiales and not (b.tipo == "columna" and config.metodo_gravedad == "apoyos_z")

        # ------------------------------------------------------------------
        # A. Poblar vistas explícitas de los 3 modelos para cada viga
        # ------------------------------------------------------------------
        if b.tipo == "viga":
            if config.usar_articulado_vg and mapa_art:
                detalle_vigas.articulado_vg[b.id] = {
                    k: v for k, v in mapa_art.items() if k in set_casos_grav_y_combos
                }
            if config.usar_corregido_axiales and mapa_ax:
                detalle_vigas.gravedad_axial[b.id] = {
                    k: v for k, v in mapa_ax.items() if k in set_casos_grav_y_combos
                }
            detalle_vigas.sismo_base[b.id] = {
                k: v for k, v in mapa_base.items() if k in set_casos_sismicos_y_combos
            }

        # ------------------------------------------------------------------
        # B. Cortante de Servicio (Vg)
        # ------------------------------------------------------------------
        s_serv_final: Optional[SerieElementoCaso] = mapa_base.get(combo_serv) if combo_serv else None

        if b.tipo == "viga" and config.usar_articulado_vg:
            vg_isostatico = False
            if combo_serv and combo_serv in mapa_art:
                s_serv_final = mapa_art[combo_serv]
                vg_isostatico = True
            elif combo_serv:
                s_serv_final = evaluar_arbol_combinacion_barra(
                    combo_serv, cargas, set_grav, mapa_art, mapa_base, s_env_base
                )
                vg_isostatico = s_serv_final is not None
            elif casos_gravedad:
                # Sintetizar 1.0*CM + 1.0*CV directamente de los casos gravitatorios articulados: con los casos que el
                # usuario asignó a CM y CV al importar, solo esos (no otro caso estático de gravedad del modelo)
                acc_hi = {c: np.zeros_like(s_env_base.obj_sta) for c in CAMPOS_SEIS}
                acc_lo = {c: np.zeros_like(s_env_base.obj_sta) for c in CAMPOS_SEIS}
                sumados = 0
                asig = config.casos_asignados or {}
                cm_cv = set((asig.get("CM") or []) + (asig.get("CV") or []))
                for cg in casos_gravedad:
                    if cm_cv and cg not in cm_cv:
                        continue
                    if not cm_cv and cg in patrones_reduce and patrones_live:
                        continue
                    sg = mapa_art.get(cg)
                    if sg is None:
                        continue
                    sumados += 1
                    for c in CAMPOS_SEIS:
                        v = alinear_vector(s_env_base.obj_sta, sg.obj_sta, sg.max_vals[c])
                        acc_hi[c] = acc_hi[c] + v
                        acc_lo[c] = acc_lo[c] + v
                if sumados > 0:
                    s_serv_final = SerieElementoCaso(
                        s_env_base.obj_sta, s_env_base.elm_ids, s_env_base.elm_sta, acc_hi, acc_lo
                    )
                    vg_isostatico = True
            if not vg_isostatico:
                detalle_vigas.vigas_sin_vg_isostatico.append(b.id)
        elif corregir and combo_serv:
            s_serv_ax = mapa_ax.get(combo_serv)
            if s_serv_ax is None:
                s_serv_ax = evaluar_arbol_combinacion_barra(
                    combo_serv, cargas, set_grav, mapa_ax, mapa_base, s_env_base
                )
            if s_serv_ax is not None:
                s_serv_final = s_serv_ax

        # ------------------------------------------------------------------
        # C. Combinación de (Gravedad Copia 2) + (Sismo Modelo Base)
        # ------------------------------------------------------------------
        s_env_final = s_env_base
        combos_combinados_barra: Dict[str, SerieElementoCaso] = {}

        if corregir and combo_env:
            memo_barra: Dict[str, Optional[SerieElementoCaso]] = {}

            # 1) Intento primario directo: evaluar el árbol combinando Gravedad (Copia 2) + Sismo (Modelo Base)
            for uk in combos_diseno:
                s_uk_comb = evaluar_arbol_combinacion_barra(
                    uk, cargas, set_grav, mapa_ax, mapa_base, s_env_base, memo_barra
                )
                if s_uk_comb is not None:
                    combos_combinados_barra[uk] = s_uk_comb

            s_env_directa = evaluar_arbol_combinacion_barra(
                combo_env, cargas, set_grav, mapa_ax, mapa_base, s_env_base, memo_barra
            )

            if s_env_directa is not None:
                s_env_final = s_env_directa
                combos_combinados_barra[combo_env] = s_env_directa
            elif combos_diseno:
                # 2) Respaldo delta-superposición si algún caso especial no lineal no estuvo en mapa_sismo_base
                series_uk_corr: List[SerieElementoCaso] = []
                for uk in combos_diseno:
                    s_uk_base = mapa_base.get(uk)
                    if s_uk_base is None:
                        continue
                    pesos_g = pesos_gravedad_por_combo.get(uk, {})
                    max_corr = {c: s_uk_base.max_vals[c].copy() for c in CAMPOS_SEIS}
                    min_corr = {c: s_uk_base.min_vals[c].copy() for c in CAMPOS_SEIS}
                    for caso_g, factor_g in pesos_g.items():
                        if abs(factor_g) < 1e-9:
                            continue
                        sg_b = mapa_base.get(caso_g)
                        sg_a = mapa_ax.get(caso_g)
                        if sg_b is None or sg_a is None:
                            continue
                        for c in CAMPOS_SEIS:
                            vb = alinear_vector(s_uk_base.obj_sta, sg_b.obj_sta, sg_b.max_vals[c])
                            va = alinear_vector(s_uk_base.obj_sta, sg_a.obj_sta, sg_a.max_vals[c])
                            delta = factor_g * (va - vb)
                            max_corr[c] = max_corr[c] + delta
                            min_corr[c] = min_corr[c] + delta
                    s_corr = SerieElementoCaso(
                        s_uk_base.obj_sta, s_uk_base.elm_ids, s_uk_base.elm_sta, max_corr, min_corr
                    )
                    combos_combinados_barra[uk] = s_corr
                    series_uk_corr.append(s_corr)

                if series_uk_corr:
                    ref = series_uk_corr[0]
                    env_max = {c: ref.max_vals[c].copy() for c in CAMPOS_SEIS}
                    env_min = {c: ref.min_vals[c].copy() for c in CAMPOS_SEIS}
                    for suk in series_uk_corr[1:]:
                        for c in CAMPOS_SEIS:
                            v_hi = alinear_vector(ref.obj_sta, suk.obj_sta, suk.max_vals[c])
                            v_lo = alinear_vector(ref.obj_sta, suk.obj_sta, suk.min_vals[c])
                            env_max[c] = np.maximum(env_max[c], v_hi)
                            env_min[c] = np.minimum(env_min[c], v_lo)
                    s_env_final = SerieElementoCaso(ref.obj_sta, ref.elm_ids, ref.elm_sta, env_max, env_min)
                    combos_combinados_barra[combo_env] = s_env_final
        else:
            if combo_env:
                combos_combinados_barra[combo_env] = s_env_final

        if s_serv_final is not None:
            clave_serv = combo_serv or "SERVICIO_ISOSTATICO_AUTO"
            combos_combinados_barra[clave_serv] = s_serv_final

        if b.tipo == "viga":
            detalle_vigas.combinadas[b.id] = combos_combinados_barra

        fm.barras[b.id] = serie_a_fuerzas_barra(s_env_final, s_serv_final)
        if b.tipo == "viga" and casos_memoria:
            est = np.asarray(fm.barras[b.id].estaciones)
            mapa_grav = mapa_ax if config.usar_corregido_axiales and mapa_ax else mapa_base
            fm.barras[b.id].por_combo = series_memoria(
                len(est), casos_memoria, _lector_series(mapa_grav, est), _lector_series(mapa_base, est),
                casos_espectrales(cargas),
            )
            vg = servicio_de_casos(fm.barras[b.id].por_combo) if s_serv_final is None else None
            if vg:
                fm.barras[b.id].V2_servicio = vg

    return fm, detalle_vigas


def serie_envolvente_propia(
    mapa_gravedad: Dict[str, SerieElementoCaso],
    mapa_sismo: Dict[str, SerieElementoCaso],
    casos: Dict[str, List[str]],
) -> Optional[SerieElementoCaso]:
    """Envolvente E.060 de una barra: CM y CV de ``mapa_gravedad``, sismo de ``mapa_sismo``. None si no hay CM."""
    ref = next((mapa_gravedad[n] for n in casos.get("CM", []) if n in mapa_gravedad), None)
    if ref is None:
        return None
    max_vals: Dict[str, np.ndarray] = {}
    min_vals: Dict[str, np.ndarray] = {}
    for campo in CAMPOS_SEIS:
        def lector(mapa: Dict[str, SerieElementoCaso]) -> Callable[[str], Optional[Tuple[np.ndarray, np.ndarray]]]:
            def leer(nombre: str) -> Optional[Tuple[np.ndarray, np.ndarray]]:
                s = mapa.get(nombre)
                if s is None:
                    return None
                return (alinear_vector(ref.obj_sta, s.obj_sta, s.max_vals[campo]),
                        alinear_vector(ref.obj_sta, s.obj_sta, s.min_vals[campo]))
            return leer
        env = envolvente_de_campo(casos, lector(mapa_gravedad), lector(mapa_sismo))
        if env is None:
            return None
        max_vals[campo], min_vals[campo] = env
    return SerieElementoCaso(ref.obj_sta, ref.elm_ids, ref.elm_sta, max_vals, min_vals)


def _lector_series(mapa: Dict[str, SerieElementoCaso], estaciones: np.ndarray) -> LectorCaso:
    """Lector de casos sobre las series de un modelo, colapsadas a las estaciones ``FuerzasBarra``."""
    def leer(nombre: str) -> Optional[Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]]:
        s = mapa.get(nombre)
        if s is None:
            return None
        filas = [np.abs(s.obj_sta - e) < 0.005 for e in estaciones]
        if not all(f.any() for f in filas):
            return None
        return (np.array([s.max_vals["M3"][f].max() for f in filas]), np.array([s.min_vals["M3"][f].min() for f in filas]),
                np.array([s.max_vals["V2"][f].max() for f in filas]), np.array([s.min_vals["V2"][f].min() for f in filas]))
    return leer


# ===========================================================================
# Orquestador Principal OAPI (GestorModelosAuxiliaresEtabs)
# ===========================================================================


class GestorModelosAuxiliaresEtabs:
    """
    Orquesta la creación, modificación, corrida rápida y combinación de los 3 modelos en ETABS:
    Modelo Base (sismo) + Copia 1 (Articulado ``Vg``) + Copia 2 (Axial Columnas y Muros Shell).

    Emplea una sesión API dedicada de ETABS (``CreateObject``) para jamás interferir con la
    ventana interactiva del usuario ni tocar el archivo ``.EDB`` original.
    """

    def __init__(
        self,
        ruta_edb_base: Optional[str] = None,
        config: Optional[ConfigModelosAuxiliares] = None,
        ruta_exe: Optional[str] = None,
    ) -> None:
        self.config = config or ConfigModelosAuxiliares()
        self.ruta_exe = ruta_exe or ConectorEtabs._detectar_ruta_exe()
        self.ruta_edb_base = os.path.abspath(ruta_edb_base) if ruta_edb_base else None
        self.advertencias: List[str] = []

    # ------------------------------------------------------------------
    # Punto de entrada principal
    # ------------------------------------------------------------------

    def ejecutar(self) -> ResultadoModelosAuxiliares:
        t_global = time.perf_counter()
        tiempos: Dict[str, float] = {}

        ruta_base = self.ruta_edb_base or ConectorEtabs.detectar_modelo_abierto_en_windows()
        if not ruta_base or not os.path.exists(ruta_base):
            raise FileNotFoundError(
                f"No se encontró el archivo .EDB base: {ruta_base!r}. "
                "Especifique ruta_edb_base o mantenga el modelo abierto en ETABS."
            )
        ruta_base = os.path.abspath(ruta_base)
        # Modelos auxiliares del usuario: antes de abrir ETABS, que existan, sean .EDB y no sean el modelo original
        ruta_art_usr = (validar_ruta_modelo_usuario(self.config.ruta_articulado_usuario, ruta_base, "modelo articulado")
                        if self.config.usar_articulado_vg and self.config.ruta_articulado_usuario else None)
        ruta_ax_usr = (validar_ruta_modelo_usuario(self.config.ruta_axial_usuario, ruta_base, "modelo corregido de axiales")
                       if self.config.usar_corregido_axiales and self.config.ruta_axial_usuario else None)
        hash_inicial = _sha256(ruta_base)
        nombre_limpio =os.path.splitext(os.path.basename(ruta_base))[0].replace(" ", "_")

        dir_trabajo = self.config.directorio_temporal or os.path.join(
            os.path.expanduser("~"), ".structural_beam", "modelos_auxiliares"
        )
        os.makedirs(dir_trabajo, exist_ok=True)

        etabs_obj = None
        sap = None
        ruta_art: Optional[str] = None
        ruta_ax: Optional[str] = None

        try:
            # 1. Iniciar una única instancia aislada de ETABS para los 3 modelos
            t0 = time.perf_counter()
            etabs_obj, sap = self._iniciar_instancia_aislada()
            tiempos["inicio_etabs_api"] = round(time.perf_counter() - t0, 3)

            # 2. MODELO BASE (SOLO LECTURA: jamás se desbloquea ni se guarda)
            t0 = time.perf_counter()
            self._abrir_modelo(sap, ruta_base)
            if not bool(sap.GetModelIsLocked()):
                raise RuntimeError(
                    f"El modelo base '{ruta_base}' no está analizado. "
                    "Analícelo en ETABS antes de ejecutar los modelos auxiliares."
                )

            ext_base = ExtractorEtabsCompleto(sap, extraer_fuerzas=False)
            modelo_base = ext_base.extraer()
            # Leer ejes locales verticales de los muros shell mientras el modelo base está abierto
            ejes_vert_muros = self._leer_ejes_verticales_muros(sap, modelo_base.areas)
            tiempos["extraccion_geometria_base"] = round(time.perf_counter() - t0, 3)

            # Clasificar casos gravitatorios, casos sísmicos y combinaciones
            cargas = modelo_base.cargas
            combo_env_sug, combo_serv_sug = sugerir_combos(cargas)
            combo_env = self.config.combo_envolvente or combo_env_sug
            # Sismo asignado a una combinación vacía en ETABS: se cambia por la de diseño y se avisa
            self.config.casos_asignados = sin_sismo_vacio(self.config.casos_asignados, cargas, combo_env, self.advertencias)
            self.config.casos_columnas = sin_sismo_vacio(self.config.casos_columnas, cargas, combo_env, [])
            # Envolvente propia: se arma aquí con CM, CV y sismo; en ETABS no hay nada que leer con ese nombre
            env_deduccion = combo_env
            propia = self.config.envolvente_propia
            if propia:
                previos = clasificar_casos_memoria(cargas, env_deduccion, self.config.casos_asignados)
                if previos.get("CM") and previos.get("CV"):
                    combo_env = NOMBRE_ENVOLVENTE_PROPIA
                else:
                    propia = False
                    self.advertencias.append("Envolvente propia sin CM o CV asignadas: se usó la envolvente del modelo.")
            env_etabs = None if propia else combo_env
            # Con CM y CV asignados, sin combinación de servicio elegida: Vg = CM + CV
            asignados = self.config.casos_asignados or {}
            combo_serv = self.config.combo_servicio or (None if asignados else combo_serv_sug)
            cm_asig, cv_asig = nombres_caso(asignados.get("CM")), nombres_caso(asignados.get("CV"))
            combo_cm = self.config.combo_cm or (cm_asig[0] if len(cm_asig) == 1 else None) or self._buscar_nombre(
                cargas, ("CM", "DEAD", "CARGA MUERTA", "PESO PROPIO")
            )
            combo_cv = self.config.combo_cv or (cv_asig[0] if len(cv_asig) == 1 else None) or self._buscar_nombre(
                cargas, ("CV", "LIVE", "CARGA VIVA")
            )

            # Casos de servicio de las columnas; los de gravedad deben correr también en las copias
            casos_col = {k: v for k, v in (self.config.casos_columnas or asignados or sugerir_casos_columnas(cargas)).items() if v}
            casos_col_grav = {k: v for k, v in casos_col.items() if k in ("CM", "CV")}
            nombres_combos = [cb.nombre for cb in cargas.combinaciones]
            nombres_col_grav = [n for v in casos_col_grav.values() for n in nombres_caso(v, nombres_combos)]

            casos_gravedad = self._resolver_casos_estaticos_gravedad(
                sap, cargas, [combo_cm, combo_cv, combo_serv, *cm_asig, *cv_asig, *nombres_col_grav]
            )
            combos_diseno = self._combos_constituyentes_envolvente(cargas, combo_env)
            casos_sismicos, combos_sismicos = self._resolver_casos_y_combos_sismicos(
                cargas, env_etabs, set(casos_gravedad)
            )
            pesos_gravedad_por_combo = self._expandir_pesos_gravedad(
                cargas, combos_diseno, set(casos_gravedad)
            )
            combos_puros_gravedad = [
                cb_nom for cb_nom in combos_diseno
                if self._es_combo_solo_gravedad(cargas, cb_nom, set(casos_gravedad))
            ]
            combos_gravedad = list(dict.fromkeys(
                [x for x in (combo_cm, combo_cv, combo_serv) if x] + combos_puros_gravedad
            ))

            # CM, CV y sismo por separado para la Tabla 3 de la memoria de cálculo
            casos_mem = clasificar_casos_memoria(cargas, env_deduccion, self.config.casos_asignados)
            nombres_mem = [n for lista in casos_mem.values() for n in lista]

            # Selección completa a leer en lote del Modelo Base (sismo + referencia base)
            seleccion_base = list(dict.fromkeys(
                [x for x in [env_etabs, combo_serv, combo_cm, combo_cv] if x]
                + casos_sismicos
                + combos_sismicos
                + casos_gravedad
                + combos_diseno
                + nombres_mem
            ))

            t0 = time.perf_counter()
            grupo_all = self._obtener_grupo_all(sap)
            ids_barras_interes = {b.id for b in modelo_base.barras if b.tipo in ("viga", "columna")}
            series_base = self._extraer_fuerzas_lote(
                sap, cargas, seleccion_base, ids_barras_interes, grupo_all
            )
            if propia:
                self._agregar_envolvente_propia(modelo_base.barras, series_base, {}, casos_mem)
            reac_base = self._extraer_reacciones_base(
                sap, cargas, [x for x in (combo_cm, combo_cv, combo_serv) if x]
            )
            nudos_tope_col = self._nudos_tope_columnas(modelo_base.barras)
            nudos_tope_muro = self._nudos_tope_muros(modelo_base.areas, modelo_base.nudos)
            uz_col_base, uz_muro_base = self._extraer_uz_nudos_multiple(
                sap, cargas, combo_serv or combo_cm, (nudos_tope_col, nudos_tope_muro), grupo_all
            )

            modelo_base.fuerzas = self._construir_fuerzas_modelo(
                sap=sap,
                barras=modelo_base.barras,
                series_por_barra=series_base,
                combo_env=combo_env,
                combo_serv=combo_serv,
                incluir_piers=EXTRAER_FUERZAS_MUROS,   # sin fuerzas de muros mientras no se diseñen muros
                casos_propios=casos_mem if propia else None,
                nombres_combos=[cb.nombre for cb in cargas.combinaciones],
            )
            # Columnas: la lectura en lote no separa sus extremos por caso; se usa la misma del extractor
            columnas = [b for b in modelo_base.barras if b.tipo == "columna"]
            combos_nombres = [cb.nombre for cb in cargas.combinaciones]
            ext_columnas = ExtractorEtabsCompleto(sap, extraer_fuerzas=False)
            if casos_col:
                modelo_base.fuerzas.casos_columnas = etiquetas_casos(casos_col)
                modelo_base.fuerzas.columnas_casos = ext_columnas._extraer_casos_columnas(columnas, casos_col, combos_nombres)
                # Placas (y albañilería): fuerza de cada pier por caso, como en la importación directa
                modelo_base.fuerzas.piers_casos = ext_columnas._extraer_casos_piers(casos_col, combos_nombres)
                (modelo_base.fuerzas.desplazamiento_tope_piers,
                 modelo_base.fuerzas.factores_sismo) = ext_columnas._desplazamientos_tope_piers(
                    modelo_base.areas, {n.id: n for n in modelo_base.nudos}, casos_col, combos_nombres, cargas)
                self.advertencias.extend(a for a in ext_columnas.advertencias if a not in self.advertencias)
                # Cimentación, como en la importación directa: columnas y muros por las reacciones de sus nudos y sismo
                # espectral con el signo del modo dominante (en el modelo base, el que se analizó con el sismo)
                nudos_muro = ext_columnas._nudos_base_muros(modelo_base.areas, {n.id: n for n in modelo_base.nudos})
                if nudos_muro:
                    modelo_base.fuerzas.muros_reacciones = ext_columnas._extraer_reacciones(nudos_muro, casos_col, combos_nombres)
                modelo_base.fuerzas.columnas_reacciones = ext_columnas._extraer_reacciones(
                    ext_columnas._nudos_base_columnas(columnas), casos_col, combos_nombres)
                ext_columnas._firmar_sismo(modelo_base.fuerzas, columnas, casos_col, combos_nombres, cargas)
            modelo_base.meta.combos_diseno = [combo_env] if combo_env else []
            modelo_base.meta.servicio = [combo_serv] if combo_serv else []
            tiempos["extraccion_fuerzas_base_lote"] = round(time.perf_counter() - t0, 3)

            # ------------------------------------------------------------------
            # 3. COPIA 1: Modelo Articulado para Cortante Isostático (Vg)
            # ------------------------------------------------------------------
            series_art: Dict[str, Dict[str, SerieElementoCaso]] = {}
            reac_art = ResumenReaccionBase()
            stats_art: Dict[str, Any] = {}

            if self.config.usar_articulado_vg:
                t_art_total = time.perf_counter()
                carpeta_art = os.path.join(dir_trabajo, "articulado_vg")
                t0 = time.perf_counter()
                if ruta_art_usr:
                    # Modelo del usuario: se usa tal cual (sus liberaciones), desde una copia de trabajo
                    ruta_art, modelo_art = self._abrir_copia_usuario(
                        sap, ruta_art_usr, carpeta_art, f"{nombre_limpio}_ARTICULADO_USUARIO.EDB", modelo_base,
                        casos_gravedad, "modelo articulado")
                    extremos = {b.id: (bool(b.liberaciones_i[5]), bool(b.liberaciones_j[5]))
                                for b in modelo_art.barras if b.tipo == "viga" and len(b.liberaciones_i) == 6 and len(b.liberaciones_j) == 6}
                    n_lib = sum(1 for li, lj in extremos.values() if li or lj)
                    if not n_lib:
                        raise ValueError("El modelo articulado indicado no tiene vigas con M33 liberado en sus extremos.")
                    # Vigas que el programa articularía y que en su modelo siguen continuas en algún extremo
                    esperados, _ = clasificar_articulaciones_vigas(
                        barras=modelo_base.barras, nudos=modelo_base.nudos, areas=modelo_base.areas,
                        proteger_voladizos=self.config.proteger_voladizos)
                    sin_liberar = sorted(i for i, (ei, ej) in esperados.items() if i in extremos
                                         and ((ei and not extremos[i][0]) or (ej and not extremos[i][1])))
                    if sin_liberar:
                        self.advertencias.append(
                            f"Modelo articulado: {len(sin_liberar)} vigas tienen un extremo sin M33 liberado donde se "
                            f"esperaba articulación ({', '.join(sin_liberar[:6])}); su Vg no es isostático en ese extremo.")
                    stats_art = {"origen": "usuario", "ruta": ruta_art_usr, "vigas_articuladas": n_lib,
                                 "extremos_articulados": extremos, "vigas_sin_liberar": sin_liberar}
                else:
                    ruta_art = self._preparar_copia_aislada(
                        ruta_base, carpeta_art, f"{nombre_limpio}_ARTICULADO_VG.EDB"
                    )
                    self._abrir_modelo(sap, ruta_art)
                    self._desbloquear_modelo(sap)
                    stats_art = self._articular_vigas_m33(
                        sap=sap,
                        barras=modelo_base.barras,
                        nudos=modelo_base.nudos,
                        areas=modelo_base.areas,
                        proteger_voladizos=self.config.proteger_voladizos,
                    )
                self._configurar_solo_casos(sap, casos_gravedad)
                ret_save = _ret_code(sap.File.Save(ruta_art))
                if ret_save != 0:
                    raise RuntimeError(f"Error guardando copia articulada '{ruta_art}' (ret={ret_save})")
                tiempos["articulado_preparacion"] = round(time.perf_counter() - t0, 3)

                t0 = time.perf_counter()
                ret_run = _ret_code(sap.Analyze.RunAnalysis())
                if ret_run != 0:
                    raise RuntimeError(f"Error al correr análisis del modelo articulado (ret={ret_run})")
                tiempos["articulado_analisis"] = round(time.perf_counter() - t0, 3)

                t0 = time.perf_counter()
                seleccion_art = list(dict.fromkeys(
                    [x for x in (combo_cm, combo_cv, combo_serv) if x] + casos_gravedad
                ))
                ids_vigas = {b.id for b in modelo_base.barras if b.tipo == "viga"}
                series_art = self._extraer_fuerzas_lote(sap, cargas, seleccion_art, ids_vigas, grupo_all)
                reac_art = self._extraer_reacciones_base(
                    sap, cargas, [x for x in (combo_cm, combo_cv, combo_serv) if x]
                )
                self._verificar_equilibrio_fz("Articulado M33", reac_base, reac_art)
                stats_art["verificacion_m3_extremos_max_tonfm"] = self._verificar_m3_nulo_en_articulaciones(
                    modelo_base.barras, series_art, combo_serv or combo_cm, stats_art.get("extremos_articulados", {})
                )
                tiempos["articulado_extraccion_lote"] = round(time.perf_counter() - t0, 3)
                tiempos["articulado_total"] = round(time.perf_counter() - t_art_total, 3)

            # ------------------------------------------------------------------
            # 4. COPIA 2: Modelo Corregido de Axiales (Columnas + Muros Shell Verticales)
            # ------------------------------------------------------------------
            series_ax: Dict[str, Dict[str, SerieElementoCaso]] = {}
            reac_ax = ResumenReaccionBase()
            uz_col_ax: Dict[str, float] = {}
            uz_muro_ax: Dict[str, float] = {}
            stats_ax: Dict[str, Any] = {}
            columnas_casos_ax: Dict[str, Dict[str, Dict[str, List[float]]]] = {}

            if self.config.usar_corregido_axiales:
                t_ax_total = time.perf_counter()
                carpeta_ax = os.path.join(dir_trabajo, "axial_corregido")
                t0 = time.perf_counter()
                if ruta_ax_usr:
                    # Modelo del usuario: se usa tal cual, desde una copia de trabajo. Su método se reconoce por sus
                    # apoyos: nudos restringidos sobre la base → apoyos en Z (las columnas siguen con el modelo base)
                    ruta_ax, modelo_ax = self._abrir_copia_usuario(
                        sap, ruta_ax_usr, carpeta_ax, f"{nombre_limpio}_AXIAL_USUARIO.EDB", modelo_base,
                        casos_gravedad, "modelo corregido de axiales")
                    z_base = min((nd.z for nd in modelo_ax.nudos), default=0.0)
                    apoyos_altos = sum(1 for nd in modelo_ax.nudos if len(nd.restricciones) > 2 and nd.restricciones[2] and nd.z > z_base + 0.5)
                    self.config.metodo_gravedad = "apoyos_z" if apoyos_altos else "modificadores_ea"
                    stats_ax = {"origen": "usuario", "ruta": ruta_ax_usr, "metodo_gravedad": self.config.metodo_gravedad,
                                "nudos_con_apoyo_sobre_la_base": apoyos_altos}
                else:
                    ruta_ax = self._preparar_copia_aislada(
                        ruta_base, carpeta_ax, f"{nombre_limpio}_AXIAL_CORREGIDO.EDB"
                    )
                    self._abrir_modelo(sap, ruta_ax)
                    self._desbloquear_modelo(sap)

                if not ruta_ax_usr and self.config.metodo_gravedad == "apoyos_z":
                    stats_apoyos = self._aplicar_apoyos_z_entrepisos(
                        sap=sap,
                        nudos=modelo_base.nudos,
                    )
                    stats_ax = {
                        "metodo_gravedad": "apoyos_z",
                        "factor_axial_columnas": 1.0,
                        "factor_axial_muros": 1.0,
                        "apoyos_z": stats_apoyos,
                        "nudos_modificados": stats_apoyos["nudos_modificados"],
                    }
                elif not ruta_ax_usr:
                    stats_col_ax = self._incrementar_rigidez_axial_columnas(
                        sap=sap,
                        barras=modelo_base.barras,
                        secciones_frame=modelo_base.secciones_frame,
                        factor=self.config.factor_axial_columnas,
                    )
                    stats_muro_ax = self._incrementar_rigidez_axial_muros_verticales(
                        sap=sap,
                        areas=modelo_base.areas,
                        secciones_area=modelo_base.secciones_area,
                        materiales=modelo_base.materiales,
                        ejes_verticales_por_muro=ejes_vert_muros,
                        factor=self.config.factor_axial_muros,
                    )
                    stats_ax = {
                        "metodo_gravedad": "modificadores_ea",
                        "factor_axial_columnas": self.config.factor_axial_columnas,
                        "factor_axial_muros": self.config.factor_axial_muros,
                        "columnas": stats_col_ax,
                        "muros_verticales": stats_muro_ax,
                        # Alias planos para lectura directa
                        "secciones_exclusivas_columnas": stats_col_ax["secciones_exclusivas_modificadas"],
                        "secciones_exclusivas_muros": stats_muro_ax["secciones_exclusivas_modificadas"],
                    }

                self._configurar_solo_casos(sap, casos_gravedad)
                ret_save = _ret_code(sap.File.Save(ruta_ax))
                if ret_save != 0:
                    raise RuntimeError(f"Error guardando copia axial corregida '{ruta_ax}' (ret={ret_save})")
                tiempos["axial_preparacion"] = round(time.perf_counter() - t0, 3)

                t0 = time.perf_counter()
                ret_run = _ret_code(sap.Analyze.RunAnalysis())
                if ret_run != 0:
                    raise RuntimeError(f"Error al correr análisis del modelo axial corregido (ret={ret_run})")
                tiempos["axial_analisis"] = round(time.perf_counter() - t0, 3)

                t0 = time.perf_counter()
                seleccion_ax = list(dict.fromkeys(
                    combos_gravedad + casos_gravedad + casos_mem.get("CM", []) + casos_mem.get("CV", [])
                ))
                series_ax = self._extraer_fuerzas_lote(
                    sap, cargas, seleccion_ax, ids_barras_interes, grupo_all
                )
                reac_ax = self._extraer_reacciones_base(
                    sap, cargas, [x for x in (combo_cm, combo_cv, combo_serv) if x]
                )
                if self.config.metodo_gravedad == "modificadores_ea":
                    self._verificar_equilibrio_fz("Axial Corregido (Columnas+Muros)", reac_base, reac_ax)
                    if casos_col_grav:
                        columnas_casos_ax = ext_columnas._extraer_casos_columnas(columnas, casos_col_grav, combos_nombres)
                else:
                    self.advertencias.append(
                        "Método «Apoyos fijos en Z»: las columnas usan las fuerzas del modelo base, "
                        "porque con este método casi no reciben axial por gravedad."
                    )
                    self.advertencias.append(
                        "Modelo gravitatorio con apoyos fijos en Z en entrepisos: reacciones verticales "
                        "absorbidas a nivel de entrepiso para anular asentamiento relativo de vigas."
                    )
                uz_col_ax, uz_muro_ax = self._extraer_uz_nudos_multiple(
                    sap, cargas, combo_serv or combo_cm, (nudos_tope_col, nudos_tope_muro), grupo_all
                )
                stats_ax["error_max_superposicion_u1_tonfm"] = self._validar_superposicion_gravedad_pura(
                    cargas=cargas,
                    casos_gravedad=set(casos_gravedad),
                    series_base=series_base,
                    series_ax=series_ax,
                    combos_puros=combos_puros_gravedad,
                )
                stats_ax["error_max_motor_combinacion_vs_etabs_base_tonfm"] = self._validar_motor_combinacion_contra_etabs_base(
                    barras=modelo_base.barras,
                    cargas=cargas,
                    casos_gravedad=set(casos_gravedad),
                    series_base=series_base,
                    combo_env=combo_env,
                )
                tiempos["axial_extraccion_lote"] = round(time.perf_counter() - t0, 3)
                tiempos["axial_total"] = round(time.perf_counter() - t_ax_total, 3)

            # ------------------------------------------------------------------
            # 5. Combinación de los 3 Modelos y Conversión a EdificioDTO (motor)
            # ------------------------------------------------------------------
            t0 = time.perf_counter()
            if propia and self.config.usar_corregido_axiales:
                self._agregar_envolvente_propia(modelo_base.barras, series_base, series_ax, casos_mem)
            fuerzas_integradas, fuerzas_vigas_3 = combinar_fuerzas_tres_modelos(
                barras=modelo_base.barras,
                cargas=cargas,
                fuerzas_base=modelo_base.fuerzas,
                series_base=series_base,
                series_art=series_art,
                series_ax=series_ax,
                casos_gravedad=casos_gravedad,
                casos_sismicos=casos_sismicos,
                combos_gravedad=combos_gravedad,
                combos_sismicos=combos_sismicos,
                combos_diseno=combos_diseno,
                combo_env=combo_env,
                combo_serv=combo_serv,
                pesos_gravedad_por_combo=pesos_gravedad_por_combo,
                config=self.config,
                casos_memoria=casos_mem,
                columnas_casos_axial=columnas_casos_ax,
            )
            self.advertencias.extend(ext_columnas.advertencias)
            if self.config.usar_articulado_vg and fuerzas_vigas_3.vigas_sin_vg_isostatico:
                sin = fuerzas_vigas_3.vigas_sin_vg_isostatico
                self.advertencias.append(
                    f"Modelo articulado: {len(sin)} viga(s) sin cortante isostático de gravedad (CM + CV); el cortante por "
                    f"capacidad usa el del modelo original en ellas: {', '.join(sin[:8])}{'…' if len(sin) > 8 else ''}.")

            meta_integrado = copy.deepcopy(modelo_base.meta)
            meta_integrado.advertencias.extend(self.advertencias)
            meta_integrado.modelos_auxiliares = {
                "articulado_vg": self.config.usar_articulado_vg,
                "corregido_axiales": self.config.usar_corregido_axiales,
                "metodo_gravedad": self.config.metodo_gravedad,
                # Origen de CM y CV de las columnas ("corregido": copia con gravedad corregida; "base": modelo original)
                "fuerzas_columnas": "corregido" if columnas_casos_ax else "base",
                "factor_axial_columnas": self.config.factor_axial_columnas if self.config.metodo_gravedad == "modificadores_ea" else 1.0,
                "factor_axial_muros": self.config.factor_axial_muros if self.config.metodo_gravedad == "modificadores_ea" else 1.0,
                "casos_gravedad_corridos": casos_gravedad,
                "casos_sismicos_base": casos_sismicos,
                "vigas_articuladas": stats_art.get("vigas_articuladas", 0),
                "vigas_totales": stats_art.get("vigas_totales", 0),
                "columnas_modificadas": stats_ax.get("columnas", {}).get("columnas_totales", 0),
                "muros_verticales_modificados": stats_ax.get("muros_verticales", {}).get("muros_verticales_totales", 0),
                "nudos_apoyo_z_modificados": stats_ax.get("apoyos_z", {}).get("nudos_modificados", 0),
                "tiempo_total_s": round(time.perf_counter() - t_global, 1),
            }
            modelo_integrado = replace(
                modelo_base,
                meta=meta_integrado,
                fuerzas=fuerzas_integradas,
            )

            edificio_base = ConversorEdificio.convertir(modelo_base, self.config.config_armado)
            edificio_integrado = ConversorEdificio.convertir(modelo_integrado, self.config.config_armado)
            tiempos["integracion_y_conversion_dto"] = round(time.perf_counter() - t0, 3)

        finally:
            t_close = time.perf_counter()
            if etabs_obj is not None:
                try:
                    etabs_obj.ApplicationExit(False)
                except Exception:
                    pass
            tiempos["cierre_etabs_api"] = round(time.perf_counter() - t_close, 3)

            if self.config.limpiar_temporales:
                for ruta_tmp in (ruta_art, ruta_ax):
                    if ruta_tmp and os.path.exists(os.path.dirname(ruta_tmp)):
                        shutil.rmtree(os.path.dirname(ruta_tmp), ignore_errors=True)
                ruta_art, ruta_ax = None, None

        tiempos["total_pipeline"] = round(time.perf_counter() - t_global, 3)
        if _sha256(ruta_base) != hash_inicial:   # el .EDB del usuario solo se abre en lectura: nunca debe cambiar
            raise RuntimeError(f"El archivo original '{ruta_base}' cambió durante los modelos auxiliares (SHA-256 distinto).")

        return ResultadoModelosAuxiliares(
            ruta_modelo_base=ruta_base,
            ruta_copia_articulado=ruta_art,
            ruta_copia_axial=ruta_ax,
            modelo_base=modelo_base,
            modelo_integrado=modelo_integrado,
            edificio_base=edificio_base,
            edificio_integrado=edificio_integrado,
            casos_gravedad_corridos=casos_gravedad,
            casos_sismicos_extraidos=casos_sismicos,
            combos_gravedad_extraidos=combos_gravedad,
            combos_sismicos_extraidos=combos_sismicos,
            combo_cm=combo_cm,
            combo_cv=combo_cv,
            combo_servicio=combo_serv,
            combo_envolvente=combo_env,
            fuerzas_vigas_tres_modelos=fuerzas_vigas_3,
            series_base=series_base,
            series_articulado=series_art,
            series_axial=series_ax,
            reacciones_base=reac_base,
            reacciones_articulado=reac_art,
            reacciones_axial=reac_ax,
            desplazamientos_uz_col_base=uz_col_base,
            desplazamientos_uz_col_axial=uz_col_ax,
            desplazamientos_uz_muro_base=uz_muro_base,
            desplazamientos_uz_muro_axial=uz_muro_ax,
            estadisticas_articulado=stats_art,
            estadisticas_axial=stats_ax,
            tiempos_s=tiempos,
            advertencias=list(self.advertencias),
        )

    # ------------------------------------------------------------------
    # Gestión de sesión API y archivos .EDB aislados
    # ------------------------------------------------------------------

    def _iniciar_instancia_aislada(self) -> Tuple[Any, Any]:
        """Crea un proceso API independiente de ETABS para no alterar la sesión GUI del usuario."""
        if not os.path.exists(self.ruta_exe):
            raise FileNotFoundError(f"Ejecutable de ETABS no encontrado en '{self.ruta_exe}'")
        import comtypes.client
        import comtypes.gen.ETABSv1 as E

        helper = comtypes.client.CreateObject("ETABSv1.Helper").QueryInterface(E.cHelper)
        etabs_obj = helper.CreateObject(self.ruta_exe)
        ret = _ret_code(etabs_obj.ApplicationStart())
        if ret != 0:
            raise RuntimeError(f"Error al iniciar ApplicationStart() en ETABS (ret={ret})")
        return etabs_obj, etabs_obj.SapModel

    @staticmethod
    def _abrir_modelo(sap: Any, ruta_edb: str) -> None:
        ret = _ret_code(sap.File.OpenFile(ruta_edb))
        if ret != 0:
            raise RuntimeError(f"Error al abrir '{ruta_edb}' en ETABS OAPI (ret={ret})")
        sap.SetPresentUnits(12)  # 12 = Tonf, m, °C

    @staticmethod
    def _desbloquear_modelo(sap: Any) -> None:
        if bool(sap.GetModelIsLocked()):
            ret = _ret_code(sap.SetModelIsLocked(False))
            if ret != 0:
                raise RuntimeError(f"No se pudo desbloquear la copia auxiliar en ETABS (ret={ret})")

    def _abrir_copia_usuario(self, sap: Any, ruta_usuario: str, carpeta: str, nombre_edb: str, modelo_base: Any,
                             casos_gravedad: List[str], nombre: str) -> Tuple[str, Any]:
        """
        Abre un modelo auxiliar hecho por el usuario desde una copia de trabajo (su archivo no se toca) y comprueba que
        sea una copia del modelo base: las mismas vigas y columnas (nombres únicos de ETABS, con los que se leen sus
        fuerzas barra por barra) y los casos de gravedad que se van a correr. Devuelve (ruta de la copia, su geometría).
        """
        ruta = self._preparar_copia_aislada(ruta_usuario, carpeta, nombre_edb)
        try:
            self._abrir_modelo(sap, ruta)
        except RuntimeError as exc:
            raise RuntimeError(f"ETABS no pudo abrir el {nombre} ({ruta_usuario}): {exc}. Verifique que se guardó con esta "
                               "versión de ETABS o una anterior.") from exc
        self._desbloquear_modelo(sap)
        modelo_u = ExtractorEtabsCompleto(sap, extraer_fuerzas=False).extraer()
        dif = comparar_con_base(modelo_base.barras, modelo_u.barras)
        n_base = sum(1 for b in modelo_base.barras if b.tipo in ("viga", "columna"))
        if n_base and len(dif["faltan"]) >= n_base:
            raise ValueError(f"El {nombre} no tiene las vigas ni las columnas del modelo original (sus nombres únicos no "
                             "coinciden): debe ser una copia de este modelo, modificada solo en lo suyo.")
        if dif["faltan"] or dif["sobran"]:
            self.advertencias.append(
                f"El {nombre} no coincide del todo con el modelo original: faltan {len(dif['faltan'])} y sobran "
                f"{len(dif['sobran'])} vigas o columnas ({', '.join((dif['faltan'] + dif['sobran'])[:6])}); en ellas se "
                "usan las fuerzas del modelo original.")
        casos_u = {c.nombre for c in modelo_u.cargas.casos}
        faltan = [c for c in casos_gravedad if c not in casos_u]
        if faltan:
            raise ValueError(f"El {nombre} no tiene los casos de carga {', '.join(faltan)} del modelo original.")
        return ruta, modelo_u

    @staticmethod
    def _preparar_copia_aislada(ruta_origen: str, carpeta_destino: str, nombre_edb: str) -> str:
        """Limpia la subcarpeta dedicada y copia únicamente el .EDB (evita arrastrar gigabytes de .Y$$)."""
        if os.path.exists(carpeta_destino):
            shutil.rmtree(carpeta_destino, ignore_errors=True)
        os.makedirs(carpeta_destino, exist_ok=True)
        ruta_destino = os.path.join(carpeta_destino, nombre_edb)
        shutil.copy2(ruta_origen, ruta_destino)
        return ruta_destino

    # ------------------------------------------------------------------
    # Modificaciones estructurales vía OAPI
    # ------------------------------------------------------------------

    @staticmethod
    def _leer_ejes_verticales_muros(sap: Any, areas: List[AreaModelo]) -> Dict[str, Tuple[int, ...]]:
        """
        Consulta la matriz de transformación local->global de cada muro shell vertical en ETABS
        para identificar con exactitud cuál eje local de membrana (``f22`` o ``f11``) es vertical.
        """
        resultado: Dict[str, Tuple[int, ...]] = {}
        for ar in areas:
            if not es_muro_shell_vertical(ar):
                continue
            idxs: Tuple[int, ...] = (1,)  # En ETABS por defecto (Ang=0°), eje local 2 es +Z (f22)
            try:
                tm = sap.AreaObj.GetTransformationMatrix(ar.id, [], True)
                if tm and tm[0] and len(tm[0]) == 9:
                    mat = tm[0]
                    # Columnas 0 y 1 de la matriz 3x3 por filas: componente Z global en mat[6] y mat[7]
                    idxs = indices_modificador_axial_muro(float(mat[6]), float(mat[7]))
            except Exception:
                pass
            resultado[ar.id] = idxs
        return resultado

    def _articular_vigas_m33(
        self,
        sap: Any,
        barras: List[BarraModelo],
        nudos: List[NudoModelo],
        areas: List[AreaModelo],
        proteger_voladizos: bool = True,
    ) -> Dict[str, Any]:
        """Articula todas las vigas con liberaciones ``M33`` usando ``clasificar_articulaciones_vigas``."""
        extremos_articulados, conteos = clasificar_articulaciones_vigas(
            barras=barras,
            nudos=nudos,
            areas=areas,
            proteger_voladizos=proteger_voladizos,
        )
        ceros = [0.0, 0.0, 0.0, 0.0, 0.0, 0.0]
        n_vigas_articuladas = 0

        for b in barras:
            if b.tipo != "viga":
                continue
            lib_i, lib_j = extremos_articulados.get(b.id, (False, False))
            if not lib_i and not lib_j:
                continue

            ii = list(b.liberaciones_i) if len(b.liberaciones_i) == 6 else [False] * 6
            jj = list(b.liberaciones_j) if len(b.liberaciones_j) == 6 else [False] * 6
            ii[3] = False
            jj[3] = False
            ii[5] = bool(lib_i)
            jj[5] = bool(lib_j)

            ret = _ret_code(sap.FrameObj.SetReleases(b.id, ii, jj, ceros, ceros))
            if ret != 0:
                self.advertencias.append(f"FrameObj.SetReleases falló en viga {b.id} (ret={ret})")
            else:
                n_vigas_articuladas += 1

        return {
            **conteos,
            "vigas_articuladas": n_vigas_articuladas,
            "extremos_articulados": extremos_articulados,
        }

    def _incrementar_rigidez_axial_columnas(
        self,
        sap: Any,
        barras: List[BarraModelo],
        secciones_frame: List[SeccionFrameModelo],
        factor: float = 100.0,
    ) -> Dict[str, Any]:
        """
        Incrementa ``factor`` veces el modificador de área axial ``A`` (índice ``0``) de las columnas.
        Preserva Masa (índice ``6``) y Peso propio (índice ``7``).
        """
        plan = clasificar_secciones_columnas(barras, secciones_frame, factor=factor)
        columnas: List[BarraModelo] = plan["columnas"]
        sec_exclusivas: List[str] = plan["secciones_exclusivas"]
        sec_compartidas: List[str] = plan["secciones_compartidas"]
        mapa_sec = {s.nombre: s for s in secciones_frame}

        secciones_modificadas: Dict[str, List[float]] = {}
        barras_modificadas = 0

        if abs(factor - 1.0) <= 1e-6 or not columnas:
            return {
                "columnas_totales": len(columnas),
                "factor_aplicado": factor,
                "secciones_exclusivas_modificadas": secciones_modificadas,
                "secciones_compartidas": sec_compartidas,
                "columnas_individuales_modificadas": barras_modificadas,
            }

        for sec_nom in sec_exclusivas:
            sec_obj = mapa_sec.get(sec_nom)
            mods_base = list(sec_obj.modificadores) if (sec_obj and len(sec_obj.modificadores) == 8) else [1.0] * 8
            try:
                m_leido = sap.PropFrame.GetModifiers(sec_nom, [])
                if m_leido and m_leido[0] and len(m_leido[0]) == 8:
                    mods_base = [float(v) for v in m_leido[0]]
            except Exception:
                pass
            mods_nuevos = list(mods_base)
            mods_nuevos[0] = round(mods_base[0] * factor, 6)
            ret = _ret_code(sap.PropFrame.SetModifiers(sec_nom, mods_nuevos))
            if ret != 0:
                raise RuntimeError(f"PropFrame.SetModifiers falló en sección de columna '{sec_nom}' (ret={ret})")
            secciones_modificadas[sec_nom] = mods_nuevos

        if sec_compartidas:
            set_comp = set(sec_compartidas)
            for col in columnas:
                if col.seccion not in set_comp:
                    continue
                mods_obj = [1.0] * 8
                try:
                    m_obj = sap.FrameObj.GetModifiers(col.id, [])
                    if m_obj and m_obj[0] and len(m_obj[0]) == 8:
                        mods_obj = [float(v) for v in m_obj[0]]
                except Exception:
                    pass
                mods_obj[0] = round(mods_obj[0] * factor, 6)
                ret = _ret_code(sap.FrameObj.SetModifiers(col.id, mods_obj))
                if ret != 0:
                    raise RuntimeError(f"FrameObj.SetModifiers falló en columna '{col.id}' (ret={ret})")
                barras_modificadas += 1

        return {
            "columnas_totales": len(columnas),
            "factor_aplicado": factor,
            "secciones_exclusivas_modificadas": secciones_modificadas,
            "secciones_compartidas": sec_compartidas,
            "columnas_individuales_modificadas": barras_modificadas,
        }

    def _incrementar_rigidez_axial_muros_verticales(
        self,
        sap: Any,
        areas: List[AreaModelo],
        secciones_area: List[SeccionAreaModelo],
        materiales: List[MaterialModelo],
        ejes_verticales_por_muro: Dict[str, Tuple[int, ...]],
        factor: float = 100.0,
    ) -> Dict[str, Any]:
        """
        Incrementa ``factor`` veces la rigidez axial vertical de membrana de TODOS los muros shell
        verticales (concreto armado, albañilería confinada/armada, acero u otro material).

        - Si una sección de muro es exclusiva de muros verticales y todos sus muros tienen el mismo
          eje vertical local (p. ej. ``f22`` = índice ``1``), se modifica en 1 sola llamada COM con
          ``PropArea.SetModifiers(sec_nom, mods_nuevos)``.
        - Si una sección está compartida con losas/rampas o tiene muros con ejes locales rotados,
          se modifica individualmente en cada objeto muro vía ``AreaObj.SetModifiers(ar.id, mods_obj, 0)``.
        - Los índices ``8`` (Masa) y ``9`` (Peso propio) jamás se alteran.
        """
        plan = clasificar_secciones_muros_verticales(
            areas=areas,
            secciones_area=secciones_area,
            materiales=materiales,
            ejes_verticales_por_muro=ejes_verticales_por_muro,
            factor=factor,
        )
        muros_vert: List[AreaModelo] = plan["muros_verticales"]
        sec_exclusivas_map: Dict[str, Tuple[int, ...]] = plan["secciones_exclusivas_uniformes"]
        sec_por_objeto: List[str] = plan["secciones_por_objeto"]
        indices_por_muro: Dict[str, Tuple[int, ...]] = plan["indices_por_muro"]
        mapa_sec_area = {s.nombre: s for s in secciones_area}

        secciones_modificadas: Dict[str, List[float]] = {}
        objetos_modificados = 0

        if abs(factor - 1.0) <= 1e-6 or not muros_vert:
            return {
                "muros_verticales_totales": len(muros_vert),
                "factor_aplicado": factor,
                "conteo_por_material": plan["conteo_por_material"],
                "secciones_exclusivas_modificadas": secciones_modificadas,
                "secciones_modificadas_por_objeto": sec_por_objeto,
                "muros_individuales_modificados": objetos_modificados,
            }

        for sec_nom, idxs_ax in sec_exclusivas_map.items():
            sec_obj = mapa_sec_area.get(sec_nom)
            mods_base = list(sec_obj.modificadores) if (sec_obj and len(sec_obj.modificadores) == 10) else [1.0] * 10
            try:
                m_leido = sap.PropArea.GetModifiers(sec_nom, [])
                if m_leido and m_leido[0] and len(m_leido[0]) == 10:
                    mods_base = [float(v) for v in m_leido[0]]
            except Exception:
                pass
            mods_nuevos = list(mods_base)
            for idx_m in idxs_ax:
                mods_nuevos[idx_m] = round(mods_base[idx_m] * factor, 6)
            ret = _ret_code(sap.PropArea.SetModifiers(sec_nom, mods_nuevos))
            if ret != 0:
                raise RuntimeError(f"PropArea.SetModifiers falló en sección de muro '{sec_nom}' (ret={ret})")
            secciones_modificadas[sec_nom] = mods_nuevos

        if sec_por_objeto:
            set_por_obj = set(sec_por_objeto)
            for ar in muros_vert:
                if ar.seccion not in set_por_obj:
                    continue
                mods_obj = [1.0] * 10
                try:
                    m_obj = sap.AreaObj.GetModifiers(ar.id, [])
                    if m_obj and m_obj[0] and len(m_obj[0]) == 10:
                        mods_obj = [float(v) for v in m_obj[0]]
                except Exception:
                    pass
                for idx_m in indices_por_muro.get(ar.id, (1,)):
                    mods_obj[idx_m] = round(mods_obj[idx_m] * factor, 6)
                ret = _ret_code(sap.AreaObj.SetModifiers(ar.id, mods_obj, 0))
                if ret != 0:
                    raise RuntimeError(f"AreaObj.SetModifiers falló en muro shell '{ar.id}' (ret={ret})")
                objetos_modificados += 1

        return {
            "muros_verticales_totales": len(muros_vert),
            "factor_aplicado": factor,
            "conteo_por_material": plan["conteo_por_material"],
            "secciones_exclusivas_modificadas": secciones_modificadas,
            "secciones_modificadas_por_objeto": sec_por_objeto,
            "muros_individuales_modificados": objetos_modificados,
        }

    def _aplicar_apoyos_z_entrepisos(
        self,
        sap: Any,
        nudos: List[NudoModelo],
        cota_tolerancia_base: float = 0.5,
    ) -> Dict[str, Any]:
        """
        Asigna restricción de apoyo móvil en el eje Z (U3 = True) a todos los nudos de entrepiso
        (con cota Z > z_min + cota_tolerancia_base).
        Los desplazamientos horizontales U1, U2 y rotaciones R1, R2, R3 se mantienen libres,
        anulando completamente el descenso elástico y el acortamiento axial diferencial en los
        apoyos de vigas bajo cargas de gravedad.
        """
        if not nudos:
            return {"total_nudos": 0, "nudos_modificados": 0, "z_min": 0.0}

        zs = [float(n.z) for n in nudos]
        z_min = min(zs)
        umbral_z = z_min + cota_tolerancia_base

        modificados = 0
        nudos_entrepiso = [n for n in nudos if float(n.z) > umbral_z]

        for nudo in nudos_entrepiso:
            restr = [False, False, True, False, False, False]
            try:
                r_actual = sap.PointObj.GetRestraint(nudo.id, [])
                if r_actual and r_actual[0] and len(r_actual[0]) == 6:
                    restr = [bool(v) for v in r_actual[0]]
                    restr[2] = True  # Asegura U3 = True
            except Exception:
                pass
            ret = _ret_code(sap.PointObj.SetRestraint(nudo.id, restr))
            if ret != 0:
                raise RuntimeError(f"PointObj.SetRestraint falló en el nudo '{nudo.id}' (ret={ret})")
            modificados += 1

        return {
            "total_nudos": len(nudos),
            "z_min": z_min,
            "umbral_z": umbral_z,
            "nudos_modificados": modificados,
        }

    # ------------------------------------------------------------------
    # Clasificación y optimización de casos de análisis (SetRunCaseFlag)
    # ------------------------------------------------------------------

    def _resolver_casos_estaticos_gravedad(
        self,
        sap: Any,
        cargas: CargasModelo,
        nombres_objetivo: List[Optional[str]],
    ) -> List[str]:
        """Determina los LoadCases estáticos lineales de gravedad (omitiendo Modal, Espectro, etc.)."""
        patrones_grav = {p.nombre for p in cargas.patrones if p.tipo_etabs in PATRONES_GRAVEDAD_OAPI}
        casos_estaticos = {c.nombre for c in cargas.casos if c.tipo_etabs == 1}
        mapa_combos = {cb.nombre: cb for cb in cargas.combinaciones}

        requeridos: Set[str] = set()
        visitados: Set[str] = set()

        def visitar(nombre: str) -> None:
            if not nombre or nombre in visitados:
                return
            visitados.add(nombre)
            if nombre in casos_estaticos:
                requeridos.add(nombre)
                return
            cb = mapa_combos.get(nombre)
            if cb is not None:
                for it in cb.items:
                    if it.es_combo or it.nombre in mapa_combos:
                        visitar(it.nombre)
                    elif it.nombre in casos_estaticos:
                        requeridos.add(it.nombre)

        for nom in nombres_objetivo:
            if nom:
                visitar(nom)

        for nom_caso in casos_estaticos:
            if nom_caso.startswith("~"):
                continue
            try:
                lds = sap.LoadCases.StaticLinear.GetLoads(nom_caso, 0, [], [], [])
                if lds and lds[0] > 0:
                    pats = [str(p) for p in lds[2]]
                    if pats and all(p in patrones_grav for p in pats):
                        requeridos.add(nom_caso)
            except Exception:
                if nom_caso in patrones_grav:
                    requeridos.add(nom_caso)

        ordenados = [c.nombre for c in cargas.casos if c.nombre in requeridos]
        if not ordenados:
            raise RuntimeError("No se encontraron casos de carga estáticos lineales de gravedad en el modelo.")
        return ordenados

    @staticmethod
    def _resolver_casos_y_combos_sismicos(
        cargas: CargasModelo,
        combo_env: Optional[str],
        casos_gravedad: Set[str],
    ) -> Tuple[List[str], List[str]]:
        """
        Identifica todos los casos sísmicos/laterales (LoadCase simples no gravitatorios) y
        sub-combinaciones sísmicas puras referenciados en la envolvente de diseño (p. ej.
        ``SDX (Exc-Y)``, ``SDY (Exc-X)``, ``CSX``, ``CSY``).
        """
        mapa_combos = {cb.nombre: cb for cb in cargas.combinaciones}
        set_casos = {cs.nombre for cs in cargas.casos}

        casos_sis_set: Set[str] = set()
        combos_sis_set: Set[str] = set()

        def contiene_solo_sismo(nom: str, pila: Tuple[str, ...] = ()) -> bool:
            if nom in pila:
                return False
            if nom in set_casos and nom not in mapa_combos:
                return nom not in casos_gravedad
            cb = mapa_combos.get(nom)
            if cb is None or not cb.items:
                return False
            return all(contiene_solo_sismo(it.nombre, pila + (nom,)) for it in cb.items)

        def rastrear(nom: str, pila: Tuple[str, ...] = ()) -> None:
            if not nom or nom in pila:
                return
            if nom in set_casos and nom not in mapa_combos:
                if nom not in casos_gravedad:
                    casos_sis_set.add(nom)
                return
            cb = mapa_combos.get(nom)
            if cb is None:
                return
            if nom != combo_env and contiene_solo_sismo(nom):
                combos_sis_set.add(nom)
            for it in cb.items:
                if not it.es_combo and it.nombre in set_casos:
                    if it.nombre not in casos_gravedad:
                        casos_sis_set.add(it.nombre)
                else:
                    rastrear(it.nombre, pila + (nom,))

        if combo_env:
            rastrear(combo_env)

        # Incluir también casos espectrales analizados (tipo_etabs == 4) o patrones Quake (5) si no hubiera combo_env
        if not casos_sis_set:
            patrones_sis = {p.nombre for p in cargas.patrones if p.tipo_etabs == 5}
            for cs in cargas.casos:
                if cs.nombre.startswith("~") or cs.nombre in casos_gravedad:
                    continue
                if cs.estado == 4 and (cs.tipo_etabs == 4 or cs.nombre in patrones_sis):
                    casos_sis_set.add(cs.nombre)

        casos_ordenados = [c.nombre for c in cargas.casos if c.nombre in casos_sis_set]
        combos_ordenados = [c.nombre for c in cargas.combinaciones if c.nombre in combos_sis_set]
        return casos_ordenados, combos_ordenados

    @staticmethod
    def _configurar_solo_casos(sap: Any, casos_a_correr: List[str]) -> None:
        """Desactiva TODOS los casos del modelo y activa únicamente ``casos_a_correr``."""
        sap.Analyze.SetRunCaseFlag("", False, True)
        for nom_caso in casos_a_correr:
            ret = _ret_code(sap.Analyze.SetRunCaseFlag(nom_caso, True, False))
            if ret != 0:
                raise RuntimeError(f"SetRunCaseFlag falló para el caso '{nom_caso}' (ret={ret})")

    # ------------------------------------------------------------------
    # Extracción vectorizada en lote (1 llamada COM por modelo)
    # ------------------------------------------------------------------

    @staticmethod
    def _obtener_grupo_all(sap: Any) -> str:
        try:
            grps = sap.GroupDef.GetNameList(0, [])
            if grps and grps[0] > 0:
                nombres = [str(g) for g in grps[1]]
                for cand in ("All", "ALL", "Todo", "TODOS"):
                    if cand in nombres:
                        return cand
                return nombres[0]
        except Exception:
            pass
        return "All"

    def _extraer_fuerzas_lote(
        self,
        sap: Any,
        cargas: CargasModelo,
        nombres_salida: List[str],
        ids_barras: Set[str],
        grupo_all: str,
    ) -> Dict[str, Dict[str, SerieElementoCaso]]:
        """Extrae ``FrameForce`` para todas las barras en 1 sola llamada COM (``ItemTypeElm=2``)."""
        resultado: Dict[str, Dict[str, SerieElementoCaso]] = defaultdict(dict)
        if not nombres_salida:
            return resultado

        set_combos = {c.nombre for c in cargas.combinaciones}
        set_casos = {c.nombre for c in cargas.casos}

        sap.Results.Setup.DeselectAllCasesAndCombosForOutput()
        seleccionados = 0
        for nom in nombres_salida:
            if nom in set_combos:
                if _ret_code(sap.Results.Setup.SetComboSelectedForOutput(nom)) == 0:
                    seleccionados += 1
            elif nom in set_casos:
                if _ret_code(sap.Results.Setup.SetCaseSelectedForOutput(nom)) == 0:
                    seleccionados += 1

        if seleccionados == 0:
            return resultado

        try:
            ff = sap.Results.FrameForce(grupo_all, 2, 0, [], [], [], [], [], [], [], [], [], [], [], [], [])
            if ff and ff[-1] == 0 and ff[0] > 0:
                self._acumular_respuesta_frame_force(ff, ids_barras, resultado)
            else:
                for bid in sorted(ids_barras):
                    ff_i = sap.Results.FrameForce(bid, 0, 0, [], [], [], [], [], [], [], [], [], [], [], [], [])
                    if ff_i and ff_i[-1] == 0 and ff_i[0] > 0:
                        self._acumular_respuesta_frame_force(ff_i, ids_barras, resultado)
        finally:
            try:
                sap.Results.Setup.DeselectAllCasesAndCombosForOutput()
            except Exception:
                pass

        return resultado

    @staticmethod
    def _acumular_respuesta_frame_force(
        ff: Any,
        ids_barras: Set[str],
        destino: Dict[str, Dict[str, SerieElementoCaso]],
    ) -> None:
        """Agrupa de forma vectorizada la tupla devuelta por ``Results.FrameForce``."""
        n = int(ff[0])
        if n <= 0:
            return

        objs = ff[1]
        obj_stas = np.asarray(ff[2], dtype=np.float64)
        elms = ff[3]
        elm_stas = np.asarray(ff[4], dtype=np.float64)
        load_cases = ff[5]

        arrays_fuerza = {
            "P": np.asarray(ff[8], dtype=np.float64),
            "V2": np.asarray(ff[9], dtype=np.float64),
            "V3": np.asarray(ff[10], dtype=np.float64),
            "T": np.asarray(ff[11], dtype=np.float64),
            "M2": np.asarray(ff[12], dtype=np.float64),
            "M3": np.asarray(ff[13], dtype=np.float64),
        }

        grupos_idx: Dict[Tuple[str, str], List[int]] = defaultdict(list)
        for i in range(n):
            oid = str(objs[i])
            if oid in ids_barras:
                grupos_idx[(oid, str(load_cases[i]))].append(i)

        for (oid, lcase), idxs in grupos_idx.items():
            arr_idx = np.asarray(idxs, dtype=np.int64)
            sub_osta = obj_stas[arr_idx]
            sub_esta = elm_stas[arr_idx]
            sub_elms = [str(elms[k]) for k in idxs]

            claves_estacion: Dict[Tuple[str, float, float], List[int]] = defaultdict(list)
            orden_claves: List[Tuple[str, float, float]] = []
            for pos_local in range(len(idxs)):
                clave = (sub_elms[pos_local], round(float(sub_esta[pos_local]), 5), round(float(sub_osta[pos_local]), 5))
                if clave not in claves_estacion:
                    orden_claves.append(clave)
                claves_estacion[clave].append(pos_local)

            orden_claves.sort(key=lambda k: (k[2], -k[1], k[0]))
            m_est = len(orden_claves)

            out_osta = np.empty(m_est, dtype=np.float64)
            out_esta = np.empty(m_est, dtype=np.float64)
            out_elms: List[str] = []
            max_dict = {c: np.empty(m_est, dtype=np.float64) for c in CAMPOS_SEIS}
            min_dict = {c: np.empty(m_est, dtype=np.float64) for c in CAMPOS_SEIS}

            for j, clave in enumerate(orden_claves):
                pos_list = claves_estacion[clave]
                out_elms.append(clave[0])
                out_esta[j] = clave[1]
                out_osta[j] = clave[2]
                if len(pos_list) == 1:
                    p0 = arr_idx[pos_list[0]]
                    for c in CAMPOS_SEIS:
                        val = arrays_fuerza[c][p0]
                        max_dict[c][j] = val
                        min_dict[c][j] = val
                else:
                    p_abs = arr_idx[pos_list]
                    for c in CAMPOS_SEIS:
                        vals = arrays_fuerza[c][p_abs]
                        max_dict[c][j] = float(np.max(vals))
                        min_dict[c][j] = float(np.min(vals))

            destino[oid][lcase] = SerieElementoCaso(
                obj_sta=out_osta,
                elm_ids=tuple(out_elms),
                elm_sta=out_esta,
                max_vals=max_dict,
                min_vals=min_dict,
            )

    # ------------------------------------------------------------------
    # Reacciones en la base y desplazamientos verticales (columnas y muros)
    # ------------------------------------------------------------------

    def _extraer_reacciones_base(
        self,
        sap: Any,
        cargas: CargasModelo,
        nombres: List[str],
    ) -> ResumenReaccionBase:
        resumen = ResumenReaccionBase()
        if not nombres:
            return resumen
        set_combos = {c.nombre for c in cargas.combinaciones}
        set_casos = {c.nombre for c in cargas.casos}

        sap.Results.Setup.DeselectAllCasesAndCombosForOutput()
        for nom in nombres:
            if nom in set_combos:
                sap.Results.Setup.SetComboSelectedForOutput(nom)
            elif nom in set_casos:
                sap.Results.Setup.SetCaseSelectedForOutput(nom)

        try:
            br = sap.Results.BaseReact(0, [], [], [], [], [], [], [], [], [], 0.0, 0.0, 0.0)
            if br and br[-1] == 0 and br[0] > 0:
                for i in range(int(br[0])):
                    lc = str(br[1][i])
                    resumen.fx[lc] = round(float(br[4][i]), 4)
                    resumen.fy[lc] = round(float(br[5][i]), 4)
                    resumen.fz[lc] = round(float(br[6][i]), 4)
        except Exception as e:
            self.advertencias.append(f"No se pudieron extraer reacciones en la base: {e}")
        finally:
            try:
                sap.Results.Setup.DeselectAllCasesAndCombosForOutput()
            except Exception:
                pass
        return resumen

    def _verificar_equilibrio_fz(
        self,
        etiqueta_modelo: str,
        reac_base: ResumenReaccionBase,
        reac_aux: ResumenReaccionBase,
    ) -> None:
        for lc, fz_b in reac_base.fz.items():
            fz_a = reac_aux.fz.get(lc)
            if fz_a is None or abs(fz_b) < 1e-6:
                continue
            err_rel = abs(fz_a - fz_b) / abs(fz_b)
            if err_rel > 0.01:
                self.advertencias.append(
                    f"Diferencia de reacción vertical Fz > 1% en '{etiqueta_modelo}' ({lc}): "
                    f"Base={fz_b:.3f} tonf vs Auxiliar={fz_a:.3f} tonf ({err_rel * 100:.2f}%)."
                )

    @staticmethod
    def _nudos_tope_columnas(barras: List[BarraModelo]) -> Set[str]:
        nudos_col: Set[str] = set()
        for b in barras:
            if b.tipo == "columna":
                nudos_col.add(b.nudo_j if b.pj[2] >= b.pi[2] else b.nudo_i)
        return nudos_col

    @staticmethod
    def _nudos_tope_muros(areas: List[AreaModelo], nudos: List[NudoModelo]) -> Set[str]:
        mapa_nudos = {nd.id: nd for nd in nudos}
        nudos_muro: Set[str] = set()
        for ar in areas:
            if not es_muro_shell_vertical(ar):
                continue
            pts_nudos = [mapa_nudos[str(nid)] for nid in ar.nudos if str(nid) in mapa_nudos]
            if not pts_nudos:
                continue
            z_max = max(nd.z for nd in pts_nudos)
            for nd in pts_nudos:
                if abs(nd.z - z_max) < 0.05 and not any(nd.restricciones):
                    nudos_muro.add(nd.id)
        return nudos_muro

    def _extraer_uz_nudos_multiple(
        self,
        sap: Any,
        cargas: CargasModelo,
        nombre_caso_o_combo: Optional[str],
        conjuntos_nudos: Tuple[Set[str], Set[str]],
        grupo_all: str,
    ) -> Tuple[Dict[str, float], Dict[str, float]]:
        ids_a, ids_b = conjuntos_nudos
        uz_a: Dict[str, float] = {}
        uz_b: Dict[str, float] = {}
        if not nombre_caso_o_combo or (not ids_a and not ids_b):
            return uz_a, uz_b

        set_combos = {c.nombre for c in cargas.combinaciones}
        sap.Results.Setup.DeselectAllCasesAndCombosForOutput()
        if nombre_caso_o_combo in set_combos:
            sap.Results.Setup.SetComboSelectedForOutput(nombre_caso_o_combo)
        else:
            sap.Results.Setup.SetCaseSelectedForOutput(nombre_caso_o_combo)

        try:
            jd = sap.Results.JointDispl(grupo_all, 2, 0, [], [], [], [], [], [], [], [], [], [], [])
            if jd and jd[-1] == 0 and jd[0] > 0:
                objs = jd[1]
                u3s = jd[8]
                for i in range(int(jd[0])):
                    nid = str(objs[i])
                    if nid in ids_a:
                        uz_a[nid] = float(u3s[i])
                    if nid in ids_b:
                        uz_b[nid] = float(u3s[i])
        except Exception as e:
            self.advertencias.append(f"No se pudieron leer desplazamientos Uz de columnas/muros: {e}")
        finally:
            try:
                sap.Results.Setup.DeselectAllCasesAndCombosForOutput()
            except Exception:
                pass
        return uz_a, uz_b

    # ------------------------------------------------------------------
    # Utilidades de combinaciones y verificación matemática
    # ------------------------------------------------------------------

    @staticmethod
    def _buscar_nombre(cargas: CargasModelo, candidatos: Tuple[str, ...]) -> Optional[str]:
        todos = [c.nombre for c in cargas.combinaciones] + [c.nombre for c in cargas.casos]
        for cand in candidatos:
            for nom in todos:
                if nom.strip().upper() == cand.upper():
                    return nom
        return None

    @staticmethod
    def _combos_constituyentes_envolvente(cargas: CargasModelo, combo_env: Optional[str]) -> List[str]:
        """Devuelve las combinaciones constituyentes directas de la envolvente de diseño."""
        if not combo_env:
            return []
        mapa_combos = {c.nombre: c for c in cargas.combinaciones}
        cb_env = mapa_combos.get(combo_env)
        if cb_env is None:
            return []
        if cb_env.tipo != "envolvente":
            return [cb_env.nombre]

        lineales: List[str] = []

        def recolectar(nom: str) -> None:
            c = mapa_combos.get(nom)
            if c is None:
                return
            if c.tipo == "envolvente":
                for it in c.items:
                    recolectar(it.nombre)
            elif nom not in lineales:
                lineales.append(nom)

        recolectar(combo_env)
        return lineales

    @staticmethod
    def _expandir_pesos_gravedad(
        cargas: CargasModelo,
        combos_lineales: List[str],
        casos_gravedad: Set[str],
    ) -> Dict[str, Dict[str, float]]:
        """Expande cada combinación lineal hasta sus ``LoadCase`` simples de gravedad."""
        mapa_combos = {c.nombre: c for c in cargas.combinaciones}
        resultado: Dict[str, Dict[str, float]] = {}

        for cb_nom in combos_lineales:
            pesos: Dict[str, float] = defaultdict(float)

            def expandir(nombre_actual: str, factor_acum: float, pila: Tuple[str, ...]) -> None:
                if nombre_actual in pila:
                    return
                if nombre_actual in casos_gravedad:
                    pesos[nombre_actual] += factor_acum
                    return
                sub = mapa_combos.get(nombre_actual)
                if sub is not None and sub.tipo == "lineal":
                    for it in sub.items:
                        expandir(it.nombre, factor_acum * it.factor, pila + (nombre_actual,))

            expandir(cb_nom, 1.0, ())
            resultado[cb_nom] = dict(pesos)

        return resultado

    @staticmethod
    def _es_combo_solo_gravedad(cargas: CargasModelo, nombre_combo: str, casos_gravedad: Set[str]) -> bool:
        mapa_combos = {c.nombre: c for c in cargas.combinaciones}

        def verificar(nom: str, pila: Tuple[str, ...]) -> bool:
            if nom in pila:
                return True
            if nom in casos_gravedad:
                return True
            sub = mapa_combos.get(nom)
            if sub is None or sub.tipo != "lineal" or not sub.items:
                return False
            return all(verificar(it.nombre, pila + (nom,)) for it in sub.items)

        return verificar(nombre_combo, ())

    @staticmethod
    def _agregar_envolvente_propia(
        barras: List[BarraModelo],
        series_base: Dict[str, Dict[str, SerieElementoCaso]],
        series_gravedad: Dict[str, Dict[str, SerieElementoCaso]],
        casos: Dict[str, List[str]],
    ) -> None:
        """Agrega a ``series_base`` la envolvente propia de cada barra, con la gravedad de ``series_gravedad`` si la tiene."""
        for b in barras:
            mapa_base = series_base.get(b.id)
            if b.tipo not in ("viga", "columna") or not mapa_base:
                continue
            mapa_grav = series_gravedad.get(b.id) or mapa_base
            if not all(n in mapa_grav for n in casos.get("CM", []) + casos.get("CV", [])):
                mapa_grav = mapa_base
            serie = serie_envolvente_propia(mapa_grav, mapa_base, casos)
            if serie is not None:
                mapa_base[NOMBRE_ENVOLVENTE_PROPIA] = serie

    def _construir_fuerzas_modelo(
        self,
        sap: Any,
        barras: List[BarraModelo],
        series_por_barra: Dict[str, Dict[str, SerieElementoCaso]],
        combo_env: Optional[str],
        combo_serv: Optional[str],
        incluir_piers: bool = True,
        casos_propios: Optional[Dict[str, List[str]]] = None,
        nombres_combos: Sequence[str] = (),
    ) -> FuerzasModelo:
        fm = FuerzasModelo()
        if combo_env:
            fm.combos.append(combo_env)
        if combo_serv:
            fm.servicio.append(combo_serv)

        for b in barras:
            if b.tipo not in ("viga", "columna"):
                continue
            mapa_b = series_por_barra.get(b.id, {})
            s_env = mapa_b.get(combo_env) if combo_env else None
            if s_env is None:
                continue
            s_serv = mapa_b.get(combo_serv) if combo_serv else None
            fm.barras[b.id] = serie_a_fuerzas_barra(s_env, s_serv)

        if incluir_piers and combo_env:
            try:
                sap.Results.Setup.DeselectAllCasesAndCombosForOutput()
                if casos_propios:
                    for nombre in {n for lista in casos_propios.values() for n in lista}:
                        if nombre in nombres_combos:
                            sap.Results.Setup.SetComboSelectedForOutput(nombre)
                        else:
                            sap.Results.Setup.SetCaseSelectedForOutput(nombre)
                else:
                    sap.Results.Setup.SetComboSelectedForOutput(combo_env)
                ext_tmp = ExtractorEtabsCompleto(sap, extraer_fuerzas=False)
                fm.piers = ext_tmp._extraer_fuerzas_piers(None if casos_propios else combo_env, casos_propios)
            except Exception:
                pass
            finally:
                try:
                    sap.Results.Setup.DeselectAllCasesAndCombosForOutput()
                except Exception:
                    pass

        return fm

    @staticmethod
    def _verificar_m3_nulo_en_articulaciones(
        barras: List[BarraModelo],
        series_art: Dict[str, Dict[str, SerieElementoCaso]],
        combo_ref: Optional[str],
        extremos_articulados: Dict[str, Tuple[bool, bool]],
    ) -> float:
        """Devuelve el máximo ``|M3|`` en los extremos liberados de todas las vigas (debe ser ~0.000)."""
        if not combo_ref:
            return 0.0
        max_err = 0.0
        for b in barras:
            if b.tipo != "viga":
                continue
            lib_i, lib_j = extremos_articulados.get(b.id, (False, False))
            s = series_art.get(b.id, {}).get(combo_ref)
            if s is None or len(s.obj_sta) == 0:
                continue
            if lib_i:
                max_err = max(max_err, abs(float(s.max_vals["M3"][0])))
            if lib_j:
                max_err = max(max_err, abs(float(s.max_vals["M3"][-1])))
        return round(max_err, 6)

    @staticmethod
    def _validar_superposicion_gravedad_pura(
        cargas: CargasModelo,
        casos_gravedad: Set[str],
        series_base: Dict[str, Dict[str, SerieElementoCaso]],
        series_ax: Dict[str, Dict[str, SerieElementoCaso]],
        combos_puros: List[str],
    ) -> float:
        """
        Compara la combinación pura de gravedad evaluada por ``evaluar_arbol_combinacion_barra``
        (p. ej. ``U1 = 1.4CM+1.7CV``) contra el valor directo calculado por ETABS en la Copia 2.
        """
        max_diff = 0.0
        for uk in combos_puros:
            for bid, mapa_ax in series_ax.items():
                s_uk_etabs = mapa_ax.get(uk)
                if s_uk_etabs is None:
                    continue
                s_calc = evaluar_arbol_combinacion_barra(
                    uk, cargas, casos_gravedad, mapa_ax, series_base.get(bid, {}), s_uk_etabs
                )
                if s_calc is None:
                    continue
                m3_etabs = alinear_vector(s_calc.obj_sta, s_uk_etabs.obj_sta, s_uk_etabs.max_vals["M3"])
                if len(s_calc.max_vals["M3"]):
                    max_diff = max(max_diff, float(np.max(np.abs(s_calc.max_vals["M3"] - m3_etabs))))
        return round(max_diff, 6)

    @staticmethod
    def _validar_motor_combinacion_contra_etabs_base(
        barras: List[BarraModelo],
        cargas: CargasModelo,
        casos_gravedad: Set[str],
        series_base: Dict[str, Dict[str, SerieElementoCaso]],
        combo_env: Optional[str],
    ) -> float:
        """
        Verifica que nuestro motor ``evaluar_arbol_combinacion_barra`` (alimentado con Gravedad Base
        + Sismo Base) reproduzca exactamente la ``ENVOLVENTE`` completa (incluyendo sismo espectral
        ``+SDX/-SDX``, ``+SDY/-SDY``) calculada internamente por ETABS en todas las vigas.
        """
        if not combo_env:
            return 0.0
        max_diff = 0.0
        for b in barras:
            if b.tipo != "viga":
                continue
            mapa_b = series_base.get(b.id, {})
            s_env_etabs = mapa_b.get(combo_env)
            if s_env_etabs is None:
                continue
            s_env_calc = evaluar_arbol_combinacion_barra(
                combo_env, cargas, casos_gravedad, mapa_b, mapa_b, s_env_etabs
            )
            if s_env_calc is None:
                continue
            for c in ("M3", "V2", "T"):
                d_hi = float(np.max(np.abs(s_env_calc.max_vals[c] - s_env_etabs.max_vals[c])))
                d_lo = float(np.max(np.abs(s_env_calc.min_vals[c] - s_env_etabs.min_vals[c])))
                max_diff = max(max_diff, d_hi, d_lo)
        return round(max_diff, 6)
