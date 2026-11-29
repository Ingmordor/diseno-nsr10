# -*- coding: utf-8 -*-
"""Módulo de Modelo Estructural: Clase TramoViga y Nudos de Apoyo."""

from .materiales import Materiales
from .seccion import GeometriaSeccion
from .armadura import ArmaduraRefuerzo, GrupoBastones
from .flexion import DisenoFlexion
from .cortes_teoricos import CalculadorCortesTeoricos
from .cortante import DisenoCortante
from .torsion import DisenoTorsion

class TramoViga:
    """
    Representa un tramo completo de viga de concreto armado con sus apoyos,
    armadura instalada, capacidades resistentes, cortes teóricos y resultados.
    """

    def __init__(self, nombre: str = "Tramo 1",
                 L_total: float = 6.45, brazo_izq: float = 0.30, brazo_der: float = 0.30,
                 b: float = 30.0, h: float = 50.0,
                 fc: float = 210.0, fy: float = 4200.0, Es: float = 2000000.0,
                 w_col_izq: float = 0.50, w_col_der: float = 0.50,
                 tipo_tramo: str = "unico", sistema_estructural: str = "porticos"):
        self.nombre = nombre
        self.L_total = float(L_total)
        self.brazo_izq = float(brazo_izq)
        self.brazo_der = float(brazo_der)
        self.L_n = self.L_total - self.brazo_izq - self.brazo_der
        self.w_col_izq = float(w_col_izq)
        self.w_col_der = float(w_col_der)
        self.tipo_tramo = str(tipo_tramo).lower().strip()
        self.sistema_estructural = str(sistema_estructural).lower().strip()

        # Objetos componentes
        self.materiales = Materiales(fc=fc, fy=fy, Es=Es)
        self.seccion = GeometriaSeccion(b=b, h=h)

        # Módulos de diseño
        self.flexion = DisenoFlexion(self.materiales, self.seccion, sistema_estructural=self.sistema_estructural)
        self.cortes = CalculadorCortesTeoricos(self.materiales, self.seccion, self.L_n)
        self.cortante = DisenoCortante(self.materiales, self.seccion, self.L_n, sistema_estructural=self.sistema_estructural)
        self.torsion = DisenoTorsion(self.materiales, self.seccion)

        # Contenedores de resultados
        self.armadura = {}
        self.demandas = {}
        self.capacidades = {}
        self.cortes_res = {}
        self.cortante_res = {}
        self.torsion_res = {}

    @property
    def tiene_gancho_izq(self) -> bool:
        """Determina si el extremo izquierdo debe llevar gancho sísmico estándar a 90°."""
        return self.tipo_tramo in ("unico", "inicial", "1", "4")

    @property
    def tiene_gancho_der(self) -> bool:
        """Determina si el extremo derecho debe llevar gancho sísmico estándar a 90°."""
        return self.tipo_tramo in ("unico", "final", "3", "4")

    def to_dict(self) -> dict:
        """Serializa todos los parámetros y resultados del tramo a un diccionario plano (JSON-ready)."""
        return {
            'nombre': self.nombre,
            'L_total': self.L_total,
            'brazo_izq': self.brazo_izq,
            'brazo_der': self.brazo_der,
            'L_n': self.L_n,
            'w_col_izq': self.w_col_izq,
            'w_col_der': self.w_col_der,
            'tipo_tramo': self.tipo_tramo,
            'sistema_estructural': self.sistema_estructural,
            'materiales': self.materiales.to_dict(),
            'seccion': self.seccion.to_dict(),
            'armadura': self.armadura,
            'demandas': self.demandas,
            'capacidades': self.capacidades,
            'cortes': self.cortes_res,
            'cortante': self.cortante_res,
            'torsion': self.torsion_res
        }
