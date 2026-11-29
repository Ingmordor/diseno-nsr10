# -*- coding: utf-8 -*-
"""
Generador de datos simulados (Mock ETABS) de vigas continuas multi-tramo.

Las envolventes se construyen analíticamente a partir de:
  - Gravedad última (1.4CM + 1.7CV): parábola w·x·(L−x)/2 con momentos negativos de continuidad.
  - Sismo: diagrama lineal antisimétrico (−Ms_i en la cara izquierda a +Ms_j en la derecha) en ambos sentidos.
  - Combinaciones E.060 aproximadas respecto a la gravedad última:
        U1 = Mg ;  U2,3 = 0.80·Mg ± Ms  (1.25(CM+CV) ± S) ;  U4,5 = 0.45·Mg ± Ms  (0.9CM ± S)
  - Cortantes congruentes: V = −dM/dx (convención ETABS), con salto natural de signo en los apoyos.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np
import numpy.typing as npt

from .schemas import ConfiguracionArmado, NudoApoyoDTO, TramoContinuoDTO, VigaContinuaInputDTO

ArrayF = npt.NDArray[np.float64]

FACTORES_COMBINACION: Tuple[Tuple[float, float], ...] = (
    (1.00, 0.0), (0.80, 1.0), (0.80, -1.0), (0.45, 1.0), (0.45, -1.0),
)
FACTOR_SERVICIO = 1.55  # relación aproximada entre carga última y de servicio (CM+CV)


@dataclass
class ParametrosTramoMock:
    """Parámetros analíticos de un tramo simulado."""

    L_n: float          # m
    b: float            # cm
    h: float            # cm
    wu: float           # tonf/m, carga gravitacional última
    Mg_i: float         # tonf-m, |M-| gravitacional último en cara izquierda
    Mg_j: float         # tonf-m, |M-| gravitacional último en cara derecha
    Ms_i: float         # tonf-m, |M| sísmico en cara izquierda
    Ms_j: float         # tonf-m, |M| sísmico en cara derecha
    T_i: float = 0.30   # tonf-m, torsor en cara izquierda
    T_j: float = 0.30   # tonf-m, torsor en cara derecha


class MockContinuousBeamGenerator:
    """Construye instancias completas de ``VigaContinuaInputDTO`` con envolventes realistas."""

    def __init__(self, n_estaciones: int = 21, fc: float = 210.0, fy: float = 4200.0,
                 rec: float = 4.0, config: Optional[ConfiguracionArmado] = None) -> None:
        if n_estaciones < 5:
            raise ValueError("n_estaciones debe ser >= 5.")
        self.n_estaciones = int(n_estaciones)
        self.fc = float(fc)
        self.fy = float(fy)
        self.rec = float(rec)
        self.config = config if config is not None else ConfiguracionArmado()

    # Envolventes analíticas
    @staticmethod
    def momento_gravedad(x: ArrayF, p: ParametrosTramoMock) -> ArrayF:
        L = p.L_n
        return p.wu * x * (L - x) / 2.0 - p.Mg_i * (1.0 - x / L) - p.Mg_j * x / L

    @staticmethod
    def cortante_gravedad(x: ArrayF, p: ParametrosTramoMock) -> ArrayF:
        """V = −dMg/dx (convención ETABS)."""
        L = p.L_n
        return -(p.wu * (L / 2.0 - x) + (p.Mg_i - p.Mg_j) / L)

    @staticmethod
    def momento_sismo(x: ArrayF, p: ParametrosTramoMock) -> ArrayF:
        L = p.L_n
        return -p.Ms_i + (p.Ms_i + p.Ms_j) * x / L

    def envolventes(self, p: ParametrosTramoMock) -> dict:
        """Calcula las envolventes discretas (Mmax, Mmin, Vmax, Vmin, Tmax, Tmin) del tramo."""
        x = np.linspace(0.0, p.L_n, self.n_estaciones)
        Mg = self.momento_gravedad(x, p)
        Vg = self.cortante_gravedad(x, p)
        Ms = self.momento_sismo(x, p)
        Vs = np.full_like(x, -(p.Ms_i + p.Ms_j) / p.L_n)

        M_combos = np.array([fg * Mg + fs * Ms for fg, fs in FACTORES_COMBINACION])
        V_combos = np.array([fg * Vg + fs * Vs for fg, fs in FACTORES_COMBINACION])

        T_lin = p.T_i + (p.T_j - p.T_i) * x / p.L_n
        return {
            "x": np.round(x, 4),
            "Mmax": np.round(M_combos.max(axis=0), 3),
            "Mmin": np.round(M_combos.min(axis=0), 3),
            "Vmax": np.round(V_combos.max(axis=0), 3),
            "Vmin": np.round(V_combos.min(axis=0), 3),
            "Tmax": np.round(T_lin, 3),
            "Tmin": np.round(-0.35 * T_lin, 3),
            "V_servicio_izq": round(abs(float(Vg[0])) / FACTOR_SERVICIO, 3),
            "V_servicio_der": round(abs(float(Vg[-1])) / FACTOR_SERVICIO, 3),
        }

    def construir_tramo(self, id_tramo: int, p: ParametrosTramoMock) -> TramoContinuoDTO:
        env = self.envolventes(p)
        return TramoContinuoDTO(
            id_tramo=id_tramo, L_n=p.L_n, b=p.b, h=p.h, rec=self.rec, fc=self.fc, fy=self.fy,
            x=env["x"].tolist(), Mmax=env["Mmax"].tolist(), Mmin=env["Mmin"].tolist(),
            Vmax=env["Vmax"].tolist(), Vmin=env["Vmin"].tolist(),
            Tmax=env["Tmax"].tolist(), Tmin=env["Tmin"].tolist(),
            V_servicio_izq=env["V_servicio_izq"], V_servicio_der=env["V_servicio_der"],
            casos=self.casos_memoria(p),
        )

    def casos_memoria(self, p: ParametrosTramoMock) -> Dict[str, Dict[str, List[float]]]:
        """Solicitaciones por caso del modelo demo: gravedad de servicio repartida 70/30 entre CM y CV; sismo Y = 25 % del X."""
        x = np.linspace(0.0, p.L_n, self.n_estaciones)
        Mg, Vg = self.momento_gravedad(x, p) / FACTOR_SERVICIO, self.cortante_gravedad(x, p) / FACTOR_SERVICIO
        Ms, Vs = self.momento_sismo(x, p), np.full_like(x, (p.Ms_i + p.Ms_j) / p.L_n)
        fijo = lambda M, V: {"M_max": np.round(M, 3).tolist(), "M_min": np.round(M, 3).tolist(),  # noqa: E731
                             "V_max": np.round(V, 3).tolist(), "V_min": np.round(V, 3).tolist()}
        sismo = lambda f: {"M_max": np.round(f * np.abs(Ms), 3).tolist(), "M_min": np.round(-f * np.abs(Ms), 3).tolist(),  # noqa: E731
                           "V_max": np.round(f * Vs, 3).tolist(), "V_min": np.round(-f * Vs, 3).tolist()}
        return {"CM": fijo(0.7 * Mg, 0.7 * Vg), "CV": fijo(0.3 * Mg, 0.3 * Vg), "SX": sismo(1.0), "SY": sismo(0.25)}

    @staticmethod
    def construir_apoyo(id_apoyo: int, tipo: str, dimension_paralela: float, ancho_b: float,
                        es_extremo: bool) -> NudoApoyoDTO:
        return NudoApoyoDTO(id_apoyo=id_apoyo, tipo=tipo, ancho_b=ancho_b,
                            peralte_h=round(dimension_paralela * 100.0, 1),
                            dimension_paralela=dimension_paralela, es_extremo=es_extremo)

    def construir_viga(self, id_viga: str, apoyos: Sequence[Tuple[str, float, float]],
                       parametros: Sequence[ParametrosTramoMock], nombre: str = "") -> VigaContinuaInputDTO:
        """
        Ensambla la viga a partir de apoyos [(tipo, dimension_paralela_m, ancho_b_cm), ...]
        y parámetros por tramo.
        """
        n_ap = len(apoyos)
        apoyos_dto = [self.construir_apoyo(k, tipo, dim, b_ap, k in (0, n_ap - 1))
                      for k, (tipo, dim, b_ap) in enumerate(apoyos)]
        tramos_dto = [self.construir_tramo(k + 1, p) for k, p in enumerate(parametros)]
        return VigaContinuaInputDTO(id_viga=id_viga, nombre=nombre or id_viga,
                                    apoyos=apoyos_dto, tramos=tramos_dto, config=self.config)

    # Casos
    def caso_estudio_3_tramos(self) -> VigaContinuaInputDTO:
        """
        Caso de estudio de la SPEC: 3 tramos (L1=5.20, L2=6.00, L3=4.80 m, luces libres) sobre
        4 apoyos (Columna 0.50, Placa 2.20, Columna 0.60, Columna 0.50 m). Sección 30x60 cm.
        """
        apoyos = [("columna", 0.50, 50.0), ("placa", 2.20, 30.0), ("columna", 0.60, 50.0), ("columna", 0.50, 50.0)]
        parametros = [
            ParametrosTramoMock(L_n=5.20, b=30.0, h=60.0, wu=6.5, Mg_i=8.0, Mg_j=16.0, Ms_i=11.0, Ms_j=12.0,
                                T_i=0.35, T_j=0.45),
            ParametrosTramoMock(L_n=6.00, b=30.0, h=60.0, wu=7.0, Mg_i=17.0, Mg_j=17.0, Ms_i=11.0, Ms_j=9.0,
                                T_i=1.20, T_j=0.50),
            ParametrosTramoMock(L_n=4.80, b=30.0, h=60.0, wu=5.5, Mg_i=13.0, Mg_j=7.0, Ms_i=10.0, Ms_j=9.0,
                                T_i=0.40, T_j=0.30),
        ]
        return self.construir_viga("VC-101", apoyos, parametros, nombre="VC-101 (Eje B, Piso 1) 30x60")

    def generar(self, n_tramos: int = 3, semilla: int = 0,
                seccion: Optional[Tuple[float, float]] = None) -> VigaContinuaInputDTO:
        """
        Genera una viga continua aleatoria reproducible de 2 a 4 tramos con al menos una placa interior.
        Momentos negativos en nudos entre −15 y −25 tonf-m y positivos en extremos entre +6 y +12 tonf-m.
        """
        if n_tramos not in (2, 3, 4):
            raise ValueError("n_tramos debe ser 2, 3 o 4.")
        rng = np.random.default_rng(semilla)
        secciones: List[Tuple[float, float]] = [(25.0, 50.0), (30.0, 55.0), (30.0, 60.0)]
        b, h = seccion if seccion is not None else secciones[int(rng.integers(0, len(secciones)))]

        idx_placa = int(rng.integers(1, n_tramos))
        apoyos: List[Tuple[str, float, float]] = []
        for k in range(n_tramos + 1):
            if k == idx_placa:
                apoyos.append(("placa", round(float(rng.uniform(2.0, 3.0)) / 0.05) * 0.05, 25.0))
            else:
                apoyos.append(("columna", float(rng.choice([0.50, 0.60])), 50.0))

        parametros: List[ParametrosTramoMock] = []
        for _ in range(n_tramos):
            L = round(float(rng.uniform(4.5, 6.5)) / 0.05) * 0.05
            caras: List[Tuple[float, float]] = []
            for _lado in range(2):
                M_neg = float(rng.uniform(15.0, 25.0))   # |0.80·Mg + Ms|
                M_pos = float(rng.uniform(6.0, 12.0))    # −0.45·Mg + Ms
                Mg = max(1.0, (M_neg - M_pos) / 1.25)
                caras.append((Mg, 0.45 * Mg + M_pos))
            M_centro = float(rng.uniform(6.0, 14.0))
            wu = 8.0 * (0.5 * (caras[0][0] + caras[1][0]) + M_centro) / L ** 2
            parametros.append(ParametrosTramoMock(
                L_n=L, b=b, h=h, wu=round(wu, 3), Mg_i=caras[0][0], Mg_j=caras[1][0],
                Ms_i=caras[0][1], Ms_j=caras[1][1],
                T_i=float(rng.uniform(0.1, 1.2)), T_j=float(rng.uniform(0.1, 1.2))))
        return self.construir_viga(f"VC-MOCK-{n_tramos}T-S{semilla}", apoyos, parametros)
