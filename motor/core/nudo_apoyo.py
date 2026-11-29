# -*- coding: utf-8 -*-
"""Módulo de Nudos de Apoyo (columnas y placas) de una viga continua."""

from __future__ import annotations

from typing import Any, Dict

from .constantes import REC_ANCLAJE_APOYO
from ..etabs.schemas import NudoApoyoDTO

MODO_GANCHO_90 = "gancho_90"
MODO_PASANTE = "pasante"
MODO_ANCLADO_LD = "anclado_ld"


class NudoApoyo:
    """
    Apoyo de la viga continua (columna o placa) con su ubicación global.

    Las coordenadas globales ``x_inicio`` / ``x_fin`` (m) las asigna ``VigaContinua``
    al encadenar apoyos y tramos desde la cara exterior del primer apoyo (x=0).
    """

    def __init__(self, dto: NudoApoyoDTO, indice: int, anclaje_placas: str = "corrido") -> None:
        self.indice: int = int(indice)
        self.id_apoyo: int = int(dto.id_apoyo)
        self.tipo: str = dto.tipo
        self.ancho_b: float = float(dto.ancho_b)
        self.peralte_h: float = float(dto.peralte_h)
        self.dimension_paralela: float = float(dto.dimension_paralela)
        self.es_extremo: bool = bool(dto.es_extremo)
        self.label: str = dto.label
        self.anclaje_placas: str = anclaje_placas
        self.x_inicio: float = 0.0
        self.x_fin: float = self.dimension_paralela

    # Geometría
    @property
    def es_placa(self) -> bool:
        return self.tipo == "placa"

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

    # Reglas de anclaje
    def cabe_ld(self, ld_m: float) -> bool:
        """True si una barra recta con longitud de desarrollo Ld cabe dentro del apoyo."""
        return ld_m <= self.longitud_anclaje_disponible + 1.0e-9

    def cabe_gancho(self, ldh_m: float) -> bool:
        """True si la longitud de desarrollo con gancho ldh cabe en el apoyo extremo."""
        return ldh_m <= self.longitud_anclaje_disponible + 1.0e-9

    def modo_anclaje(self, ld_m: float) -> str:
        """
        Determina cómo se resuelve una barra longitudinal al llegar a este apoyo:
          - Apoyo extremo: gancho estándar a 90°.
          - Placa interior con config 'anclado_ld' y Ld que cabe: anclaje recto Ld dentro del muro.
          - Resto de casos (columnas, placas 'corrido' o Ld que no cabe): la barra pasa recta.
        """
        if self.es_extremo:
            return MODO_GANCHO_90
        if self.es_placa and self.anclaje_placas == "anclado_ld" and self.cabe_ld(ld_m):
            return MODO_ANCLADO_LD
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
            "x_inicio": self.x_inicio,
            "x_fin": self.x_fin,
            "x_centro": self.x_centro,
        }

    def __repr__(self) -> str:
        return (f"<NudoApoyo {self.indice} {self.tipo} {self.label} w={self.dimension_paralela:.2f} m "
                f"x=[{self.x_inicio:.2f}, {self.x_fin:.2f}]{' extremo' if self.es_extremo else ''}>")
