# -*- coding: utf-8 -*-
"""
Edificio demo de 4 niveles para la planta 2D y la vista 3D del frontend.

Modelo típico: grilla 1-4 (X) / A-C (Y), columnas,
una placa P1 en el cruce B-2 y pórticos continuos en ambas direcciones en cada nivel. El pórtico
T1 Eje B es exactamente el caso de estudio VC-101 (3 tramos 5.20/6.00/4.80 m con placa de 2.20 m).

Es una fuente de modelo intercambiable: cuando se implemente la lectura de ETABS en vivo, esa fuente
deberá producir el mismo ``EdificioDTO`` (ver ``motor.etabs.fuentes``).
"""

from __future__ import annotations

import dataclasses
from typing import Dict, List, Optional, Sequence, Tuple

from .mock_generator import MockContinuousBeamGenerator, ParametrosTramoMock
from .schemas import (ColumnaDTO, ConfiguracionArmado, EdificioDTO, EjeGrillaDTO, LosaDTO, NivelDTO, PlacaDTO,
                      VigaEdificioDTO)

NIVELES: Tuple[Tuple[str, float, float], ...] = (("T1", 3.80, 3.80), ("T2", 6.65, 2.85),
                                                  ("T3", 9.50, 2.85), ("T4", 12.35, 2.85))
EJES_NUMERICOS: Tuple[Tuple[str, float], ...] = (("1", 0.00), ("2", 6.55), ("3", 13.95), ("4", 19.30))
EJES_LITERALES: Tuple[Tuple[str, float], ...] = (("A", 0.00), ("B", 5.40), ("C", 10.20))
FACTOR_SISMO_NIVEL: Dict[str, float] = {"T1": 1.00, "T2": 0.85, "T3": 0.65, "T4": 0.45}
PLACA_EN = ("2", "B")
LONGITUD_PLACA = 2.20
ESPESOR_PLACA = 0.30

Apoyo = Tuple[str, float, float]   # (tipo, dimension_paralela_m, ancho_b_cm)


class MockEdificioGenerator:
    """Genera el ``EdificioDTO`` demo; cada pórtico es un ``VigaContinuaInputDTO`` listo para diseñar."""

    def __init__(self, config: Optional[ConfiguracionArmado] = None, n_estaciones: int = 21) -> None:
        self.config = config if config is not None else ConfiguracionArmado()
        self.gen = MockContinuousBeamGenerator(n_estaciones=n_estaciones, config=self.config)

    # Geometría
    @staticmethod
    def dimensiones_columna(eje_num: str) -> Tuple[float, float]:
        """(bx, by) en m de la columna en el eje numérico dado."""
        return (0.60, 0.50) if eje_num == "3" else (0.50, 0.50)

    @staticmethod
    def area_tributaria(x: float, y: float) -> float:
        """Área tributaria (m²) de un apoyo en el cruce de ejes (x, y): mitad de las luces adyacentes."""
        def mitades(c: float, ejes: Tuple[Tuple[str, float], ...]) -> float:
            cs = [v for _, v in ejes]
            i = cs.index(c)
            return ((cs[i] - cs[i - 1]) / 2.0 if i > 0 else 0.0) + ((cs[i + 1] - cs[i]) / 2.0 if i < len(cs) - 1 else 0.0)
        return mitades(x, EJES_NUMERICOS) * mitades(y, EJES_LITERALES)

    @staticmethod
    def fuerzas_axiales(area: float, nivel: str, peso_propio_tm: float, factor_sismo: float) -> Dict[str, List[float]]:
        """Envolvente de P (tonf, compresión negativa) en la base y el tope del entrepiso, acumulada desde la azotea."""
        nombres = [n for n, _, _ in NIVELES]
        i = nombres.index(nivel)
        alturas = [a for _, _, a in NIVELES]
        pisos_encima = len(nombres) - i
        pg_tope = 1.15 * area * pisos_encima + sum(peso_propio_tm * alturas[j] for j in range(i + 1, len(nombres)))
        pg_base = pg_tope + peso_propio_tm * alturas[i]
        ps = factor_sismo * 0.6 * area * pisos_encima ** 1.4   # axial sísmica por volteo, crece hacia la base
        p = [pg_base, pg_tope]
        return {"estaciones": [0.0, alturas[i]],
                "P_max": [round(-0.75 * q + ps, 3) for q in p], "P_min": [round(-1.25 * q - ps, 3) for q in p]}

    @staticmethod
    def fuerzas_por_caso(area: float, nivel: str, peso_propio_tm: float, factor_sismo: float) -> Dict[str, Dict[str, List[float]]]:
        """Fuerzas de servicio por caso (CM, CV, SX, SY) en la base y el tope del entrepiso, convención de ETABS:
        [P, V2, V3, T, M2, M3] con P < 0 en compresión, eje local 2 ‖ X (SX genera M3 y V2; SY, M2 y V3)."""
        nombres = [n for n, _, _ in NIVELES]
        alturas = {n: a for n, _, a in NIVELES}
        i = nombres.index(nivel)
        h = alturas[nivel]
        pisos_encima = len(nombres) - i
        pp_tope = sum(peso_propio_tm * alturas[n] for n in nombres[i + 1:])
        cm = [-(0.80 * area * pisos_encima + pp_tope + peso_propio_tm * h), -(0.80 * area * pisos_encima + pp_tope)]
        cv = [-0.25 * area * pisos_encima] * 2
        ps = factor_sismo * 0.35 * area * pisos_encima ** 1.4
        fs = FACTOR_SISMO_NIVEL[nivel]
        vs = 4.2 * fs * (1.0 + 0.3 * (1 - factor_sismo))            # cortante sísmico de la columna (tonf)
        m_inf, m_sup = 0.62 * vs * h, -0.42 * vs * h                  # punto de inflexión sobre la mitad
        mg = 0.12 * area                                              # desbalance de gravedad (tonf·m)

        def fila(p: float, v2: float, v3: float, m2: float, m3: float) -> List[float]:
            return [round(p, 3), round(v2, 3), round(v3, 3), 0.0, round(m2, 3), round(m3, 3)]
        return {
            "CM": {"inf": fila(cm[0], 0.3 * mg / h, -0.2 * mg / h, -0.4 * mg, 0.5 * mg),
                   "sup": fila(cm[1], 0.3 * mg / h, -0.2 * mg / h, 0.8 * mg, -1.0 * mg)},
            "CV": {"inf": fila(cv[0], 0.1 * mg / h, -0.06 * mg / h, -0.12 * mg, 0.15 * mg),
                   "sup": fila(cv[1], 0.1 * mg / h, -0.06 * mg / h, 0.24 * mg, -0.3 * mg)},
            "SX": {"inf": fila(-ps, vs, 0.0, 0.0, m_inf), "sup": fila(-ps, vs, 0.0, 0.0, m_sup)},
            "SY": {"inf": fila(-0.8 * ps, 0.0, 0.85 * vs, 0.85 * m_inf, 0.0),
                   "sup": fila(-0.8 * ps, 0.0, 0.85 * vs, 0.85 * m_sup, 0.0)},
        }

    @staticmethod
    def forma_columna(num: str, let: str, bx: float, by: float) -> Tuple[str, Dict[str, float]]:
        """Esquinas en L y bordes en T (alas hacia el interior), interiores rectangulares; dims en cm como el motor
        de columnas: giro horario desde la posición base (L: alas abajo e izquierda; T: ala arriba)."""
        x_ext = {EJES_NUMERICOS[0][0]: "min", EJES_NUMERICOS[-1][0]: "max"}.get(num)
        y_ext = {EJES_LITERALES[0][0]: "min", EJES_LITERALES[-1][0]: "max"}.get(let)
        e = 25.0
        if x_ext and y_ext:
            giro = {("min", "min"): 0, ("max", "min"): 270, ("min", "max"): 90, ("max", "max"): 180}[(x_ext, y_ext)]
            return "L", {"bx": bx * 100, "by": by * 100, "tx": e, "ty": e, "giro": giro}
        if y_ext:
            return "T", {"bf": bx * 100, "h": by * 100, "tf": e, "bw": e, "giro": 180 if y_ext == "min" else 0}
        if x_ext:
            return "T", {"bf": by * 100, "h": bx * 100, "tf": e, "bw": e, "giro": 270 if x_ext == "min" else 90}
        return "R", {}

    def columnas(self) -> List[ColumnaDTO]:
        cols: List[ColumnaDTO] = []
        for nivel, _, _ in NIVELES:
            k = 1
            for num, x in EJES_NUMERICOS:
                for let, y in EJES_LITERALES:
                    if (num, let) == PLACA_EN:
                        continue
                    bx, by = self.dimensiones_columna(num)
                    borde = num in (EJES_NUMERICOS[0][0], EJES_NUMERICOS[-1][0]) or let in (EJES_LITERALES[0][0], EJES_LITERALES[-1][0])
                    forma, dims = self.forma_columna(num, let, bx, by)
                    area, peso, fs = self.area_tributaria(x, y), 2.4 * bx * by, 1.0 if borde else 0.35
                    casos = self.fuerzas_por_caso(area, nivel, peso, fs)
                    # Sismo con signo (modo dominante): el volteo comprime un lado y tracciona el otro
                    sx = -1.0 if x < (EJES_NUMERICOS[0][1] + EJES_NUMERICOS[-1][1]) / 2 else 1.0
                    sy = -1.0 if y < (EJES_LITERALES[0][1] + EJES_LITERALES[-1][1]) / 2 else 1.0
                    for ext in ("inf", "sup"):
                        casos["SX"][ext][0] *= sx
                        casos["SY"][ext][0] *= sy
                    cols.append(ColumnaDTO(id=f"{nivel}-C{k}", label=f"C{k}", x=x, y=y, bx=bx, by=by, nivel=nivel,
                                           seccion=f"{forma if forma != 'R' else 'C'}{bx * 100:g}X{by * 100:g}",
                                           fuerzas=self.fuerzas_axiales(area, nivel, peso, fs),
                                           forma=forma, dims=dims, fc=280.0, fy=4200.0, h_viga=0.60,
                                           fuerzas_casos=casos))
                    k += 1
        return cols

    def placas(self) -> List[PlacaDTO]:
        x = dict(EJES_NUMERICOS)[PLACA_EN[0]]
        y = dict(EJES_LITERALES)[PLACA_EN[1]]
        area = self.area_tributaria(x, y)
        peso = 2.4 * LONGITUD_PLACA * ESPESOR_PLACA
        return [PlacaDTO(id=f"{nivel}-P1", label="P1", x1=x - LONGITUD_PLACA / 2, y1=y, x2=x + LONGITUD_PLACA / 2, y2=y,
                         espesor=ESPESOR_PLACA, nivel=nivel, fuerzas=self.fuerzas_axiales(area, nivel, peso, 1.6),
                         fuerzas_casos=self.fuerzas_placa_por_caso(area, nivel, peso), angulo_pier=0.0)
                for nivel, _, _ in NIVELES]

    @staticmethod
    def fuerzas_placa_por_caso(area: float, nivel: str, peso_propio_tm: float) -> Dict[str, List[float]]:
        """Fuerzas del pier por caso en la base del entrepiso, convención de ETABS: [P, V2, V3, T, M2, M3] con el eje 2
        a lo largo del muro (‖ X): SX genera V2 y M3 (en su plano); SY, V3 y M2 (fuera del plano, pequeño)."""
        nombres = [n for n, _, _ in NIVELES]
        alturas = {n: a for n, _, a in NIVELES}
        i = nombres.index(nivel)
        pisos = len(nombres) - i
        h_sobre = sum(alturas[n] for n in nombres[i:])                 # altura del muro desde esta base
        cm = -(0.80 * area * pisos + peso_propio_tm * h_sobre)
        cv = -0.25 * area * pisos
        v = 9.0 * FACTOR_SISMO_NIVEL[nivel] * pisos ** 0.5                  # cortante sísmico que toma la placa
        r = lambda q: round(q, 3)                                          # noqa: E731
        return {"CM": [r(cm), 0.0, 0.0, 0.0, r(-0.6), r(1.2)], "CV": [r(cv), 0.0, 0.0, 0.0, r(-0.2), r(0.4)],
                "SX": [r(0.12 * cm), r(v), 0.0, 0.0, 0.0, r(0.55 * v * h_sobre)],
                "SY": [r(0.05 * cm), 0.0, r(0.25 * v), 0.0, r(0.4 * 0.25 * v * h_sobre), 0.0]}

    def apoyos_en_linea(self, direccion: str, eje: str) -> List[Tuple[float, Apoyo]]:
        """[(coordenada del eje transversal, (tipo, dim_paralela, ancho_b)), ...] a lo largo de un pórtico."""
        res: List[Tuple[float, Apoyo]] = []
        if direccion == "X":
            for num, x in EJES_NUMERICOS:
                if (num, eje) == PLACA_EN:
                    res.append((x, ("placa", LONGITUD_PLACA, ESPESOR_PLACA * 100.0)))
                else:
                    bx, by = self.dimensiones_columna(num)
                    res.append((x, ("columna", bx, by * 100.0)))
        else:
            for let, y in EJES_LITERALES:
                if (eje, let) == PLACA_EN:
                    res.append((y, ("placa", ESPESOR_PLACA, LONGITUD_PLACA * 100.0)))
                else:
                    bx, by = self.dimensiones_columna(eje)
                    res.append((y, ("columna", by, bx * 100.0)))
        return res

    @staticmethod
    def luces_libres(apoyos: Sequence[Tuple[float, Apoyo]]) -> List[float]:
        return [round((c2 - c1) - a1[1] / 2.0 - a2[1] / 2.0, 3)
                for (c1, a1), (c2, a2) in zip(apoyos[:-1], apoyos[1:])]

    # Cargas
    def parametros(self, direccion: str, eje: str, nivel: str, luces: Sequence[float]) -> List[ParametrosTramoMock]:
        fs = FACTOR_SISMO_NIVEL[nivel]
        n = len(luces)
        if direccion == "X":
            b, h = 30.0, 60.0
            wu = 6.5 if eje == "B" else 4.5
            ms = (11.0 if eje == "B" else 8.0) * fs
        else:
            b, h = 25.0, 50.0
            wu = 4.0 if eje in ("2", "3") else 3.0
            ms = 6.0 * fs
        if nivel == NIVELES[-1][0]:
            wu *= 0.8   # azotea: menor sobrecarga
        params: List[ParametrosTramoMock] = []
        for k, L in enumerate(luces):
            coef_i = 16.0 if k == 0 else 10.5
            coef_j = 16.0 if k == n - 1 else 10.5
            params.append(ParametrosTramoMock(
                L_n=L, b=b, h=h, wu=wu, Mg_i=wu * L ** 2 / coef_i, Mg_j=wu * L ** 2 / coef_j,
                Ms_i=ms * (1.1 if k == 0 else 1.0), Ms_j=ms, T_i=0.30, T_j=0.25))
        return params

    # Ensamble
    def viga(self, direccion: str, eje: str, coord_eje: float, nivel: str) -> VigaEdificioDTO:
        apoyos = self.apoyos_en_linea(direccion, eje)
        luces = self.luces_libres(apoyos)
        id_viga = f"{nivel}-{eje}"
        label = f"{nivel} Eje {eje}"
        if (direccion, eje, nivel) == ("X", "B", "T1"):
            dto = self.gen.caso_estudio_3_tramos()
        else:
            dto = self.gen.construir_viga(id_viga, [a for _, a in apoyos],
                                          self.parametros(direccion, eje, nivel, luces))
        b, h = dto.tramos[0].b, dto.tramos[0].h
        dto = dataclasses.replace(dto, id_viga=id_viga, piso=nivel, eje=eje,
                                  nombre=f"VIGA Eje {eje} ({b / 100:.2f}x{h / 100:.2f}) ({nivel})")
        ini = apoyos[0][0] - apoyos[0][1][1] / 2.0
        fin = apoyos[-1][0] + apoyos[-1][1][1] / 2.0
        if direccion == "X":
            x1, y1, x2, y2 = ini, coord_eje, fin, coord_eje
        else:
            x1, y1, x2, y2 = coord_eje, ini, coord_eje, fin
        return VigaEdificioDTO(id_viga=id_viga, label=label, nivel=nivel, eje=eje, direccion=direccion,
                               x1=round(x1, 4), y1=round(y1, 4), x2=round(x2, 4), y2=round(y2, 4), b=b, h=h, viga=dto)

    def generar(self) -> EdificioDTO:
        # La losa llega al eje de las vigas de borde, como un elemento área en ETABS
        x0, x1 = EJES_NUMERICOS[0][1], EJES_NUMERICOS[-1][1]
        y0, y1 = EJES_LITERALES[0][1], EJES_LITERALES[-1][1]
        vigas: List[VigaEdificioDTO] = []
        for nivel, _, _ in NIVELES:
            for let, y in EJES_LITERALES:
                vigas.append(self.viga("X", let, y, nivel))
            for num, x in EJES_NUMERICOS:
                vigas.append(self.viga("Y", num, x, nivel))
        return EdificioDTO(
            nombre="Edificio demo 4 niveles", fuente="demo",
            niveles=[NivelDTO(nombre=n, z=z, altura=a) for n, z, a in NIVELES],
            ejes=[EjeGrillaDTO(nombre=n, orientacion="X", coordenada=c) for n, c in EJES_NUMERICOS] +
                 [EjeGrillaDTO(nombre=n, orientacion="Y", coordenada=c) for n, c in EJES_LITERALES],
            columnas=self.columnas(), placas=self.placas(),
            losas=[LosaDTO(nivel=n, poligono=[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) for n, _, _ in NIVELES],
            vigas=vigas, info={"sismo_con_signo": {"SX": 1, "SY": 2}},
        )
