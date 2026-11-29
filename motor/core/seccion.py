# -*- coding: utf-8 -*-
"""Módulo de Geometría y Propiedades de la Sección Transversal de la Viga."""

class GeometriaSeccion:
    """Encapsula las dimensiones geométricas e inercias de la sección transversal."""

    def __init__(self, b: float = 30.0, h: float = 50.0,
                 rec_sup: float = 6.0, rec_inf: float = 6.0,
                 rec_libre: float = 4.0):
        self.b = float(b)                  # Base / Ancho en cm
        self.h = float(h)                  # Peralte total en cm
        self.rec_sup = float(rec_sup)      # Recubrimiento al c.g. superior en cm
        self.rec_inf = float(rec_inf)      # Recubrimiento al c.g. inferior en cm
        self.rec_libre = float(rec_libre)  # Recubrimiento libre al estribo en cm

    @property
    def d_sup(self) -> float:
        """Peralte efectivo para momento negativo (tracción superior)."""
        return self.h - self.rec_sup

    @property
    def d_inf(self) -> float:
        """Peralte efectivo para momento positivo (tracción inferior)."""
        return self.h - self.rec_inf

    @property
    def Ag(self) -> float:
        """Área bruta de la sección de concreto (cm²)."""
        return self.b * self.h

    @property
    def Ig(self) -> float:
        """Momento de inercia bruto respecto al eje neutro centroidal (cm⁴)."""
        return (self.b * (self.h ** 3)) / 12.0

    @property
    def yt(self) -> float:
        """Distancia del centroide a la fibra extrema en tracción (cm)."""
        return self.h / 2.0

    def Mcr(self, fr: float) -> float:
        """Momento de fisuración / agrietamiento Mcr = fr * Ig / yt (tonf-m)."""
        return (fr * self.Ig / self.yt) / 1.0e5

    # Propiedades para Torsión (E.060 Cap. 11.6)
    @property
    def Acp(self) -> float:
        """Área delimitada por el perímetro exterior de la sección (cm²)."""
        return self.Ag

    @property
    def pcp(self) -> float:
        """Perímetro exterior de la sección transversal de concreto (cm)."""
        return 2.0 * (self.b + self.h)

    def propiedades_torsion(self, diam_estribo_cm: float = 0.95) -> dict:
        """Calcula Aoh, ph y Ao para estribos cerrados de torsión."""
        x1 = max(0.0, self.b - 2.0 * (self.rec_libre + diam_estribo_cm / 2.0))
        y1 = max(0.0, self.h - 2.0 * (self.rec_libre + diam_estribo_cm / 2.0))
        Aoh = x1 * y1
        ph = 2.0 * (x1 + y1)
        Ao = 0.85 * Aoh
        return {
            'x1': x1,
            'y1': y1,
            'Aoh': Aoh,
            'ph': ph,
            'Ao': Ao
        }

    def to_dict(self) -> dict:
        return {
            'b': self.b,
            'h': self.h,
            'rec_sup': self.rec_sup,
            'rec_inf': self.rec_inf,
            'rec_libre': self.rec_libre,
            'd_sup': self.d_sup,
            'd_inf': self.d_inf,
            'Ag': self.Ag,
            'Ig': self.Ig
        }
