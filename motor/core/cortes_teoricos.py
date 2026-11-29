# -*- coding: utf-8 -*-
"""Longitudes de desarrollo y cortes teóricos del refuerzo."""

import math
from typing import Any, Dict

import numpy as np
import numpy.typing as npt

from .constantes import FACTOR_EMPALME_CLASE_B
from .materiales import Materiales
from .seccion import GeometriaSeccion
from .armadura import GrupoBastones

class CalculadorCortesTeoricos:
    """Cortes teóricos del refuerzo: raíces del diagrama, extensiones y longitudes de desarrollo según E.060."""

    def __init__(self, materiales: Materiales, seccion: GeometriaSeccion, L_n: float):
        self.mat = materiales
        self.sec = seccion
        self.L_n = float(L_n)

    def calcular_ld(self, db_cm: float, es_superior: bool = False) -> float:
        """Longitud de desarrollo a tracción (cm). Igual que ``calcular_ld_e060`` (E.060 Art. 12.2.2: C = 6.6 / 5.3)."""
        return self.calcular_ld_e060(db_cm, es_superior)

    def calcular_ldh(self, db_cm: float) -> float:
        """Gancho estándar a 90° en nudo sismorresistente (cm). Igual que ``calcular_ldh_e060(db, sismico=True)``."""
        return self.calcular_ldh_e060(db_cm, sismico=True)

    def extension_le(self, db_cm: float, d_ef: float) -> float:
        """Extensión normativa le = max(d, 12*db) en cm."""
        return max(d_ef, 12.0 * db_cm)

    @staticmethod
    def redondear_multiplo_05(x_m: float, hacia_arriba: bool = True) -> float:
        """Redondeo a múltiplos de 0.05 m, sin pasar antes por el centímetro: 1.3018 m hacia arriba es 1.35 m."""
        p = 0.05
        x = float(x_m)
        if hacia_arriba:
            res = round(-math.floor(-x / p + 0.000001) * p, 2)
        else:
            res = round(math.floor(x / p + 0.000001) * p, 2)
        return max(0.0, res)

    @staticmethod
    def raices_parabola(mi: float, mc: float, md: float, cap: float) -> list:
        """Cálculo analítico de raíces parabólicas en el intervalo t in [0, 1]."""
        a = 2.0 * mi - 4.0 * mc + 2.0 * md
        b = -3.0 * mi + 4.0 * mc - md
        c = mi - cap
        r = []
        if abs(a) < 1.0e-9:
            if abs(b) > 1.0e-9:
                t1 = -c / b
                if 0.0 <= t1 <= 1.0:
                    r.append(t1)
        else:
            disc = b * b - 4.0 * a * c
            if disc >= 0:
                t1 = (-b - math.sqrt(disc)) / (2.0 * a)
                t2 = (-b + math.sqrt(disc)) / (2.0 * a)
                if t1 > t2:
                    t1, t2 = t2, t1
                if 0.0 <= t1 <= 1.0:
                    r.append(t1)
                if 0.0 <= t2 <= 1.0 and abs(t2 - t1) > 1.0e-9:
                    r.append(t2)
        return sorted(r)

    @staticmethod
    def interseccion_curva_capacidad(x_arr, y_curva, y_cap: float) -> list:
        """Calcula intersecciones continuas exactas x donde y_curva(x) = y_cap."""
        cruces = []
        diff = np.array(y_curva, dtype=float) - float(y_cap)
        idx_cross = np.where(np.diff(np.sign(diff)))[0]
        for idx in idx_cross:
            x1, x2 = x_arr[idx], x_arr[idx + 1]
            y1, y2 = y_curva[idx], y_curva[idx + 1]
            if abs(y2 - y1) > 1e-9:
                x_cruce = x1 + (y_cap - y1) * (x2 - x1) / (y2 - y1)
                cruces.append(float(x_cruce))
            else:
                cruces.append(float(x1))
        return sorted(cruces)

    def calcular_cortes_escalonados_apoyo(self, lista_barras_adic: list, lado: str, es_superior: bool,
                                          x_suave, y_curva_demanda,
                                          As_cont: float, db_cont: float, phiMn_cont: float,
                                          d_ef: float, As_comp: float, r_comp_cg: float,
                                          M_dis_cara: float, fn_phiMn,
                                          override_l1=None, override_l2=None) -> list:
        """
        Calcula cortes teóricos y longitudes finales para 1 o 2 escalones de bastones en apoyo:
          - Escalón 0 (mayor diámetro): corta cuando demanda cae bajo phiMn_cont.
          - Escalón 1 (menor diámetro): corta cuando demanda cae bajo phiMn(As_cont + As_baston_0).
        """
        grupos = GrupoBastones.desglosar_grupos(lista_barras_adic)
        if not grupos:
            return []

        n_grp = len(grupos)
        for k, g in enumerate(grupos):
            if k == 0:
                As_base = As_cont
                phiMn_base = phiMn_cont
            else:
                As_base = As_cont + sum(grupos[j]['area'] for j in range(k))
                phiMn_base = grupos[k - 1]['phiMn_acum']

            As_acum = As_base + g['area']
            phiMn_acum = fn_phiMn(As_acum, d_ef, As_comp, r_comp_cg)

            db_k = max(db_cont, g['db']) if n_grp == 1 else g['db']
            le_k = self.extension_le(db_k, d_ef)
            Ld_k = self.calcular_ld(db_k, es_superior=es_superior)

            cruces_k = self.interseccion_curva_capacidad(x_suave, y_curva_demanda, phiMn_base)
            if lado == 'izq':
                cruces_lado = [c for c in cruces_k if c <= self.L_n / 2.0]
                if M_dis_cara > phiMn_base:
                    x_pos_teo = cruces_lado[0] if cruces_lado else (cruces_k[0] if cruces_k else 0.0)
                else:
                    x_pos_teo = 0.0
                dist_teo_exact = x_pos_teo
                corte_teo = round(x_pos_teo, 2)
            else:
                cruces_lado = [c for c in cruces_k if c >= self.L_n / 2.0]
                if M_dis_cara > phiMn_base:
                    x_pos_teo = cruces_lado[-1] if cruces_lado else (cruces_k[-1] if cruces_k else self.L_n)
                else:
                    x_pos_teo = self.L_n
                dist_teo_exact = self.L_n - x_pos_teo
                corte_teo = round(dist_teo_exact, 2)

            L_baston = max(dist_teo_exact + le_k / 100.0, Ld_k / 100.0)
            corte_final = self.redondear_multiplo_05(L_baston, hacia_arriba=True)

            if k == 0 and override_l1 is not None:
                corte_final = float(override_l1)
                corte_teo = corte_final
                x_pos_teo = corte_final if lado == 'izq' else (self.L_n - corte_final)
            elif k == 1 and override_l2 is not None:
                corte_final = float(override_l2)
                corte_teo = corte_final
                x_pos_teo = corte_final if lado == 'izq' else (self.L_n - corte_final)

            g['phiMn_base'] = phiMn_base
            g['phiMn_acum'] = phiMn_acum
            g['le_cm'] = le_k
            g['Ld_cm'] = Ld_k
            g['x_pos_teo'] = x_pos_teo
            g['corte_teorico'] = corte_teo
            g['corte_final'] = corte_final
            g['x_corte_final'] = corte_final if lado == 'izq' else (self.L_n - corte_final)

        if len(grupos) >= 2 and grupos[1]['corte_final'] > 0:
            if grupos[0]['corte_final'] <= grupos[1]['corte_final']:
                grupos[0]['corte_final'] = round(grupos[1]['corte_final'] + 0.15, 2)
                grupos[0]['x_corte_final'] = grupos[0]['corte_final'] if lado == 'izq' else (self.L_n - grupos[0]['corte_final'])

        return grupos

    # Extensiones para vigas continuas (longitudes E.060 Cap. 12 en kgf/cm²)
    def calcular_ld_e060(self, db_cm: float, es_superior: bool = False,
                         psi_e: float = 1.0, lam: float = 1.0) -> float:
        """
        E.060 Art. 12.2.2: ld = ψt·ψe·fy·db / (C·λ·√f'c), C = 6.6 (db <= 3/4") ó 5.3 (db > 3/4"),
        ψt = 1.3 para barras superiores. Mínimo 30 cm.
        """
        if db_cm <= 0.0:
            return 0.0
        C_ld = 6.6 if db_cm <= 1.905 + 1.0e-6 else 5.3
        psi_t = 1.3 if es_superior else 1.0
        ld = psi_t * psi_e * self.mat.fy * db_cm / (C_ld * lam * math.sqrt(self.mat.fc))
        return max(30.0, ld)

    def calcular_ldh_e060(self, db_cm: float, sismico: bool = True) -> float:
        """
        Longitud de desarrollo de gancho estándar a 90° en tracción (cm):
          - Nudos sismorresistentes (E.060 21.5.4): ldh = fy·db / (17.2·√f'c) >= 8db, 15 cm.
          - Caso general (E.060 12.5.2): ldh = 0.075·fy·db / √f'c >= 8db, 15 cm.
        """
        if db_cm <= 0.0:
            return 0.0
        if sismico:
            ldh = self.mat.fy * db_cm / (17.2 * math.sqrt(self.mat.fc))
        else:
            ldh = 0.075 * self.mat.fy * db_cm / math.sqrt(self.mat.fc)
        return max(15.0, 8.0 * db_cm, ldh)

    def longitud_empalme(self, db_cm: float, es_superior: bool = False) -> float:
        """Empalme por traslapo en tracción clase B = 1.3·ld (E.060 12.15.1), en cm."""
        return FACTOR_EMPALME_CLASE_B * self.calcular_ld_e060(db_cm, es_superior)

    @staticmethod
    def corte_teorico_desde_cara(x: npt.NDArray[np.float64], demanda: npt.NDArray[np.float64],
                                 capacidad: float, lado: str, L_n: float) -> float:
        """
        Distancia (m) medida desde la cara del apoyo ('izq' en x=0, 'der' en x=L_n) hasta el punto
        donde la demanda cae por debajo de la capacidad. 0.0 si la capacidad cubre la cara;
        L_n si la demanda supera la capacidad en todo el tramo.
        """
        xs = np.asarray(x, dtype=float)
        ys = np.asarray(demanda, dtype=float)
        if lado == "der":
            xs = L_n - xs[::-1]
            ys = ys[::-1]
        if ys[0] <= capacidad:
            return 0.0
        idx = np.where(ys <= capacidad)[0]
        if idx.size == 0:
            return float(L_n)
        k = int(idx[0])
        x1, x2, y1, y2 = xs[k - 1], xs[k], ys[k - 1], ys[k]
        if abs(y2 - y1) < 1.0e-12:
            return float(x2)
        return float(x1 + (capacidad - y1) * (x2 - x1) / (y2 - y1))

    def longitud_baston(self, x_teo: float, d_ef: float, db_cm: float, ld_cm: float,
                        coef_Ln: float, criterio: str, aplicar_coeficiente: bool = True) -> Dict[str, Any]:
        """
        Longitud de un bastón medida desde la cara del apoyo (m):
            L = max(x_teo + max(d, 12db), 12db, Ld, Ln/coef)
        (E.060 12.10.3: la barra se prolonga d ó 12db más allá del corte teórico).
        criterio: 'envolvente_exacta' (sin coeficiente), 'coeficientes' (Ln/coef y Ld),
        'critico' (máximo de ambos). Redondeo al múltiplo superior de 0.05 m.
        """
        le = max(d_ef, 12.0 * db_cm) / 100.0
        terminos = {
            "x_teo_mas_le": x_teo + le if x_teo > 0.0 else le,
            "doce_db": 12.0 * db_cm / 100.0,
            "Ld": ld_cm / 100.0,
            "coef_Ln": (self.L_n / coef_Ln) if (aplicar_coeficiente and coef_Ln > 0) else 0.0,
        }
        if criterio == "envolvente_exacta":
            usados = ("x_teo_mas_le", "doce_db", "Ld")
        elif criterio == "coeficientes":
            usados = ("coef_Ln", "Ld")
        else:
            usados = ("x_teo_mas_le", "doce_db", "Ld", "coef_Ln")
        gobierna = max(usados, key=lambda k: terminos[k])
        L_req = terminos[gobierna]
        return {
            "x_teo": x_teo, "le": le, "terminos": terminos, "gobierna": gobierna,
            "L_requerida": L_req, "L_final": self.redondear_multiplo_05(L_req, hacia_arriba=True),
        }
