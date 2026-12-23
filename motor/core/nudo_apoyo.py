# -*- coding: utf-8 -*-
"""Módulo de Nudos de Apoyo (columnas y placas) de una viga continua."""

from __future__ import annotations

from typing import Any, Dict, Optional

from .constantes import REC_ANCLAJE_APOYO
from ..etabs.schemas import NudoApoyoDTO

MODO_GANCHO_90 = "gancho_90"
MODO_PASANTE = "pasante"
MODO_ANCLADO_LD = "anclado_ld"
MODO_ANCLADO_GANCHO = "anclado_gancho"     # placa interior: gancho a 90° dentro del muro

# Apoyos que no son elementos verticales: viga de otra dirección donde se apoya y extremo libre de un voladizo. El tramo
# que llega a uno de ellos se diseña solo por gravedad
APOYOS_GRAVEDAD = ("viga", "libre")


class NudoApoyo:
    """
    Apoyo de la viga continua (columna o placa) con su ubicación global.

    Las coordenadas globales ``x_inicio`` / ``x_fin`` (m) las asigna ``VigaContinua``
    al encadenar apoyos y tramos desde la cara exterior del primer apoyo (x=0).
    """

    def __init__(self, dto: NudoApoyoDTO, indice: int, ancla_corrida: bool = False, ancla_bastones: bool = False) -> None:
        self.indice: int = int(indice)
        self.id_apoyo: int = int(dto.id_apoyo)
        self.tipo: str = dto.tipo
        self.ancho_b: float = float(dto.ancho_b)
        self.peralte_h: float = float(dto.peralte_h)
        self.dimension_paralela: float = float(dto.dimension_paralela)
        self.es_extremo: bool = bool(dto.es_extremo)
        self.label: str = dto.label
        # Apoyo interior ancho (placa o columna ancha) donde el acero de cada tramo se ancla en vez de pasar al otro: la
        # corrida con Ld recto (de corrido si las puntas casi se tocan) y los bastones con Ld recto o gancho. Lo resuelve
        # VigaContinua con la configuración y la decisión del usuario para este apoyo
        self.ancla_corrida: bool = bool(ancla_corrida)
        self.ancla_bastones: bool = bool(ancla_bastones)
        self.x_inicio: float = 0.0
        self.x_fin: float = self.dimension_paralela

    # Geometría
    @property
    def es_placa(self) -> bool:
        return self.tipo == "placa"

    @property
    def es_libre(self) -> bool:
        """Extremo libre de un voladizo (ancho cero)."""
        return self.tipo == "libre"

    @property
    def x_centro(self) -> float:
        return 0.5 * (self.x_inicio + self.x_fin)

    @property
    def ancho(self) -> float:
        """Ancho del apoyo a lo largo del eje de la viga (m)."""
        return self.dimension_paralela

    def ubicar(self, x_inicio: float) -> float:
        """Fija la coordenada global de la cara izquierda y retorna la de la cara derecha."""
        self.x_inicio = round(float(x_inicio), 6)
        self.x_fin = round(self.x_inicio + self.dimension_paralela, 6)
        return self.x_fin

    @property
    def longitud_anclaje_disponible(self) -> float:
        """Longitud recta disponible para anclar una barra dentro del apoyo (m)."""
        return max(0.0, self.dimension_paralela - REC_ANCLAJE_APOYO)

    @property
    def anclaje_disponible_placa(self) -> float:
        """Placa interior: cada lado se ancla en su mitad del muro, con rec entre las puntas de ambos lados (m).
        Así las barras de los dos tramos no se superponen dentro del muro ni se empujan a la capa 2."""
        return max(0.0, (self.dimension_paralela - REC_ANCLAJE_APOYO) / 2.0)

    # Reglas de anclaje
    def cabe_ld(self, ld_m: float) -> bool:
        """True si una barra recta con longitud de desarrollo Ld cabe dentro del apoyo."""
        return ld_m <= self.longitud_anclaje_disponible + 1.0e-9

    def cabe_gancho(self, ldh_m: float) -> bool:
        """True si la longitud de desarrollo con gancho ldh cabe en el apoyo extremo."""
        return ldh_m <= self.longitud_anclaje_disponible + 1.0e-9

    def modo_anclaje(self, ld_m: float, ldh_m: Optional[float] = None) -> str:
        """
        Determina cómo se resuelve una barra longitudinal al llegar a este apoyo:
          - Apoyo extremo: gancho estándar a 90°.
          - Apoyo interior ancho donde se anclan los bastones: Ld recto si cabe en su mitad; si no, gancho a 90° con
            ldh (E.060 12.5) si cabe; si tampoco, la barra pasa al otro tramo y se diseña con él.
          - Resto de casos (columnas y apoyos donde el acero pasa): la barra pasa recta.
        """
        if self.es_extremo:
            return MODO_GANCHO_90
        if self.ancla_bastones:
            if ld_m <= self.anclaje_disponible_placa + 1.0e-9:
                return MODO_ANCLADO_LD
            if ldh_m is not None and ldh_m <= self.anclaje_disponible_placa + 1.0e-9:
                return MODO_ANCLADO_GANCHO
        return MODO_PASANTE

    def to_dict(self) -> Dict[str, Any]:
        return {
            "indice": self.indice,
            "id_apoyo": self.id_apoyo,
            "tipo": self.tipo,
            "label": self.label,
            "ancho_b": self.ancho_b,
            "peralte_h": self.peralte_h,
            "dimension_paralela": self.dimension_paralela,
            "es_extremo": self.es_extremo,
            "ancla_corrida": self.ancla_corrida,
            "ancla_bastones": self.ancla_bastones,
            "x_inicio": self.x_inicio,
            "x_fin": self.x_fin,
            "x_centro": self.x_centro,
        }

    def __repr__(self) -> str:
        return (f"<NudoApoyo {self.indice} {self.tipo} {self.label} w={self.dimension_paralela:.2f} m "
                f"x=[{self.x_inicio:.2f}, {self.x_fin:.2f}]{' extremo' if self.es_extremo else ''}>")
