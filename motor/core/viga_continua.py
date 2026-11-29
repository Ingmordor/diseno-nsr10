# -*- coding: utf-8 -*-
"""Módulo contenedor del eje de viga continua (N tramos, N+1 apoyos)."""

from __future__ import annotations

from typing import Any, Dict, List, Optional

import numpy as np
import numpy.typing as npt

from .constantes import TABLA_ACEROS
from .nudo_apoyo import NudoApoyo
from .tramo_continuo import TramoContinuo
from ..etabs.schemas import ConfiguracionArmado, VigaContinuaInputDTO

ArrayF = npt.NDArray[np.float64]

COLUMNAS_MATRIZ = ("x_global", "tramo", "Mmax", "Mmin", "Vmax", "Vmin", "Tmax", "Tmin")


def recubrimiento_cg_1capa(config: ConfiguracionArmado, rec_libre: float,
                           diam_estribo: str, diam_long: str) -> float:
    """Distancia (cm) de la fibra extrema al centroide del acero en 1 capa según el método de peralte."""
    if config.metodo_peralte_d == "practico":
        return config.d_practico_1capa
    dest = TABLA_ACEROS[diam_estribo]["diam"]
    dlong = TABLA_ACEROS[diam_long]["diam"]
    return rec_libre + dest + dlong / 2.0


class VigaContinua:
    """
    Eje de viga continua. Encadena apoyos y tramos y calcula las coordenadas globales
    X_global (m) desde 0.0 en la cara exterior del primer apoyo hasta la cara exterior
    del último apoyo.
    """

    def __init__(self, dto: VigaContinuaInputDTO) -> None:
        self.dto: VigaContinuaInputDTO = dto
        self.id_viga: str = dto.id_viga
        self.nombre: str = dto.nombre
        self.config: ConfiguracionArmado = dto.config

        self.apoyos: List[NudoApoyo] = [NudoApoyo(a, k, anclaje_placas=self.config.anclaje_placas)
                                        for k, a in enumerate(dto.apoyos)]
        self.tramos: List[TramoContinuo] = []
        for k, t_dto in enumerate(dto.tramos):
            rec_cg = recubrimiento_cg_1capa(self.config, t_dto.rec, self.config.diametros_estribos[0],
                                            self.config.diametros_corridas[0])
            self.tramos.append(TramoContinuo(t_dto, k, self.apoyos[k], self.apoyos[k + 1],
                                             rec_cg_sup=rec_cg, rec_cg_inf=rec_cg))
        self._calcular_coordenadas_globales()

    def _calcular_coordenadas_globales(self) -> None:
        """Ubica apoyos y tramos de forma encadenada a lo largo del eje global X."""
        x = self.apoyos[0].ubicar(0.0)
        for k, tramo in enumerate(self.tramos):
            x = tramo.ubicar(x)
            x = self.apoyos[k + 1].ubicar(x)

    # Propiedades geométricas
    @property
    def n_tramos(self) -> int:
        return len(self.tramos)

    @property
    def n_apoyos(self) -> int:
        return len(self.apoyos)

    @property
    def longitud_total(self) -> float:
        """Longitud total de la viga entre caras exteriores de los apoyos extremos (m)."""
        return self.apoyos[-1].x_fin

    @property
    def nudos_interiores(self) -> List[NudoApoyo]:
        return [a for a in self.apoyos if not a.es_extremo]

    @property
    def altura_maxima(self) -> float:
        return max(t.h for t in self.tramos)

    def tramo_izq_de(self, apoyo: NudoApoyo) -> TramoContinuo | None:
        return self.tramos[apoyo.indice - 1] if apoyo.indice > 0 else None

    def tramo_der_de(self, apoyo: NudoApoyo) -> TramoContinuo | None:
        return self.tramos[apoyo.indice] if apoyo.indice < self.n_tramos else None

    # Matrices numéricas
    def matriz_envolventes_global(self) -> ArrayF:
        """
        Matriz (n_estaciones x 8) con columnas COLUMNAS_MATRIZ:
        [x_global, índice_tramo, Mmax, Mmin, Vmax, Vmin, Tmax, Tmin].
        """
        bloques: List[ArrayF] = []
        for t in self.tramos:
            n = t.x_local.size
            bloques.append(np.column_stack([
                t.x_estaciones_global, np.full(n, float(t.indice)),
                t.Mmax, t.Mmin, t.Vmax, t.Vmin, t.Tmax, t.Tmin,
            ]))
        return np.vstack(bloques)

    def x_global_discretizado(self, n_por_tramo: int = 50) -> ArrayF:
        """Abscisas globales discretizadas: apoyos (extremos de cara) + tramos con n puntos cada uno."""
        puntos: List[float] = [self.apoyos[0].x_inicio]
        for k, t in enumerate(self.tramos):
            puntos.extend(np.linspace(t.x_inicio_global, t.x_fin_global, n_por_tramo).tolist())
            puntos.append(self.apoyos[k + 1].x_fin)
        return np.unique(np.round(np.asarray(puntos, dtype=float), 6))

    def tabla_geometria(self) -> List[Dict[str, Any]]:
        """Tabla ordenada de segmentos (apoyo/tramo) con sus coordenadas globales."""
        filas: List[Dict[str, Any]] = []
        for k, a in enumerate(self.apoyos):
            filas.append({"elemento": "apoyo", "indice": a.indice, "tipo": a.tipo, "label": a.label,
                          "x_inicio": a.x_inicio, "x_fin": a.x_fin, "longitud": a.dimension_paralela})
            if k < self.n_tramos:
                t = self.tramos[k]
                filas.append({"elemento": "tramo", "indice": t.indice, "tipo": f"{t.b:.0f}x{t.h:.0f}",
                              "label": t.nombre, "x_inicio": t.x_inicio_global, "x_fin": t.x_fin_global,
                              "longitud": t.L_n})
        return filas

    # Diseño
    def disenar(self, armado_fijo: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        """
        Ejecuta el detallado continuo completo y retorna el resultado serializable. ``armado_fijo``: barras que el
        usuario fijó y zonas donde quitó un bastón o balancín (lápiz mágico); el resto se diseña alrededor.
        """
        from .detallador_continuo import DetalladorContinuo
        return DetalladorContinuo(self, armado_fijo).ejecutar()

    def to_dict(self) -> Dict[str, Any]:
        return {
            "id_viga": self.id_viga,
            "nombre": self.nombre,
            "longitud_total": self.longitud_total,
            "n_tramos": self.n_tramos,
            "n_apoyos": self.n_apoyos,
            "altura_maxima": self.altura_maxima,
            "apoyos": [a.to_dict() for a in self.apoyos],
            "tramos": [t.to_dict() for t in self.tramos],
        }
