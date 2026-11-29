# -*- coding: utf-8 -*-
"""Módulo de Diseño a Flexión según Norma E.060 (Capítulos 10 y 21)."""

import math
from typing import Any, Dict

from .constantes import PHI_FLEXION, EPSILON_TY, SEPARACION_CAPAS
from .materiales import Materiales
from .seccion import GeometriaSeccion

class DisenoFlexion:
    """Encapsula los algoritmos normativos de límites de acero, As requerido y capacidad phi*Mn."""

    def __init__(self, materiales: Materiales, seccion: GeometriaSeccion,
                 sistema_estructural: str = "porticos",
                 considerar_4_3: bool = True,
                 considerar_compresion: bool = False,
                 minimo_14_fy: bool = True):
        self.mat = materiales
        self.sec = seccion
        self.sistema = sistema_estructural.lower().strip()
        self.considerar_4_3 = considerar_4_3
        self.considerar_compresion = considerar_compresion
        self.minimo_14_fy = minimo_14_fy     # criterio ACI 318: As mín también ≥ 14.06·b·d/fy
        self.phi_f = PHI_FLEXION

    # Límites de cuantía (E.060 Cap. 10 y 21)
    @property
    def rho_balanceada(self) -> float:
        """Cuantía balanceada rho_b (E.060 Art. 10.3.2)."""
        return 0.85 * self.mat.beta1 * (self.mat.fc / self.mat.fy) * (6000.0 / (6000.0 + self.mat.fy))

    @property
    def rho_max(self) -> float:
        """Cuantía máxima permitida según sistema estructural."""
        if self.sistema in ("porticos", "dual2", "especial"):
            return 0.025
        return 0.75 * self.rho_balanceada

    def _as_para_momento(self, Mu_tonm: float, d_val: float) -> float:
        """As (cm²) que da ϕMn = Mu en sección simplemente reforzada; -1 si la sección no alcanza."""
        Mu_kgcm = abs(float(Mu_tonm)) * 1.0e5
        term = (d_val ** 2) - (2.0 * Mu_kgcm) / (self.phi_f * 0.85 * self.mat.fc * self.sec.b)
        if term < 0:
            return -1.0
        return (2.0 * Mu_kgcm) / (self.phi_f * self.mat.fy * (d_val + math.sqrt(term)))

    def As_min_formula(self, d_val: float) -> tuple:
        """(As mínimo por cuantía, As que da ϕMn = 1.2·Mcr), en cm²."""
        as_min_ec1 = (0.7 * math.sqrt(self.mat.fc) / self.mat.fy) * self.sec.b * d_val
        as_min_ec2 = (14.06 / self.mat.fy) * self.sec.b * d_val
        as_min_mcr = max(0.0, self._as_para_momento(1.2 * self.sec.Mcr(self.mat.fr), d_val))
        as_min_base = max(as_min_ec1, as_min_ec2) if self.minimo_14_fy else as_min_ec1
        return as_min_base, as_min_mcr

    def As_min_exigido(self, As_calc: float, d_val: float) -> float:
        """Mínimo que se exige a la sección: con 4/3 (ACI 318), el menor entre As mín y 4/3·As del análisis."""
        As_min = self.As_min(d_val)
        return min(As_min, (4.0 / 3.0) * As_calc) if self.considerar_4_3 else As_min

    def calcular_as_requerido(self, Mu_tonm: float, d_val: float, As_min_val: float) -> tuple:
        """Calcula el área de acero requerida para un momento Mu dado, aplicando As mín y regla 4/3."""
        if abs(float(Mu_tonm)) < 1.0e-5:
            return 0.0, 0.0
        As_calc = self._as_para_momento(Mu_tonm, d_val)
        if As_calc < 0:
            return -1.0, 0.0
        if self.considerar_4_3:
            as_rigente = max(As_calc, min(As_min_val, (4.0 / 3.0) * As_calc))
        else:
            as_rigente = max(As_calc, As_min_val)
        return round(as_rigente, 3), round(As_calc, 3)

    def calcular_phiMn_exacto(self, As_t: float, d_t: float, As_c: float, d_c: float) -> float:
        """
        Calcula la resistencia nominal multiplicada por phi (phi*Mn) en tonf-m.
        Considera equilibrio y compatibilidad de deformaciones si considerar_compresion es True.
        """
        if As_t <= 0.0:
            return 0.0
        if not self.considerar_compresion or As_c <= 0.0:
            a = (As_t * self.mat.fy) / (0.85 * self.mat.fc * self.sec.b)
            Mn = As_t * self.mat.fy * (d_t - a / 2.0)
            return (self.phi_f * Mn) / 1.0e5

        # Asumiendo inicialmente que As_c fluye
        a_fluye = (max(0.0, As_t - As_c) * self.mat.fy) / (0.85 * self.mat.fc * self.sec.b)
        c_fluye = a_fluye / self.mat.beta1
        eps_s_prime = 0.003 * (c_fluye - d_c) / c_fluye if c_fluye > 0.0 else 0.0

        if eps_s_prime >= EPSILON_TY:
            Mn = (As_t - As_c) * self.mat.fy * (d_t - a_fluye / 2.0) + As_c * self.mat.fy * (d_t - d_c)
        else:
            # Resolver cuadrática exacta
            A_q = 0.85 * self.mat.fc * self.mat.beta1 * self.sec.b
            B_q = 0.003 * self.mat.Es * As_c - As_t * self.mat.fy
            C_q = -0.003 * self.mat.Es * As_c * d_c
            disc_q = B_q ** 2 - 4 * A_q * C_q
            if disc_q >= 0:
                c_no_f = (-B_q + math.sqrt(disc_q)) / (2 * A_q)
                if c_no_f <= d_c:
                    a = (As_t * self.mat.fy) / (0.85 * self.mat.fc * self.sec.b)
                    Mn = As_t * self.mat.fy * (d_t - a / 2.0)
                else:
                    a_no_f = self.mat.beta1 * c_no_f
                    fs_p = min(self.mat.fy, max(0.0, 0.003 * self.mat.Es * (c_no_f - d_c) / c_no_f))
                    Mn = (0.85 * self.mat.fc * a_no_f * self.sec.b) * (d_t - a_no_f / 2.0) + As_c * fs_p * (d_t - d_c)
            else:
                a = (As_t * self.mat.fy) / (0.85 * self.mat.fc * self.sec.b)
                Mn = As_t * self.mat.fy * (d_t - a / 2.0)

        return (self.phi_f * Mn) / 1.0e5

    # Extensiones para vigas continuas
    @staticmethod
    def peralte_efectivo(h: float, metodo: str, rec_libre: float, db_estribo: float, db_long: float,
                         n_capas: int = 1, d_practico_1capa: float = 6.0,
                         d_practico_2capas: float = 8.0) -> float:
        """
        Peralte efectivo d (cm):
          - 'practico': d = h − 6 cm (1 capa) o h − 8 cm (2 capas).
          - 'automatico_exacto': d = h − rec − ϕest − ϕlong/2 (1 capa); con 2 capas el centroide
            se ubica a media separación libre entre capas: d = h − rec − ϕest − ϕlong − 2.5/2.
        """
        if metodo == "practico":
            if n_capas >= 3:
                return h - (2.0 * d_practico_2capas - d_practico_1capa)
            return h - (d_practico_2capas if n_capas >= 2 else d_practico_1capa)
        if n_capas >= 3:
            return h - rec_libre - db_estribo - 1.5 * db_long - SEPARACION_CAPAS
        if n_capas >= 2:
            return h - rec_libre - db_estribo - db_long - SEPARACION_CAPAS / 2.0
        return h - rec_libre - db_estribo - db_long / 2.0

    @property
    def rho_min(self) -> float:
        """Cuantía mínima 0.7·√f'c / fy (E.060 Art. 10.5.2)."""
        return 0.7 * math.sqrt(self.mat.fc) / self.mat.fy

    def As_min(self, d_val: float) -> float:
        """As mínimo (cm²). ACI 318: máx(0.7√f'c/fy, 14.06/fy)·b·d. E.060: máx(0.7√f'c/fy·b·d, As de 1.2·Mcr)."""
        base, mcr = self.As_min_formula(d_val)
        return base if self.minimo_14_fy else max(base, mcr)

    def As_max(self, d_val: float) -> float:
        """As máximo (cm²) según la cuantía máxima del sistema estructural."""
        return self.rho_max * self.sec.b * d_val

    def phiMn_maximo_simple(self, d_val: float) -> float:
        """ϕMn (tonf-m) de la sección simplemente reforzada con la cuantía máxima."""
        return self.calcular_phiMn_exacto(self.As_max(d_val), d_val, 0.0, 0.0)

    def disenar_seccion(self, Mu_tonm: float, d_val: float, d_comp: float = 6.0) -> Dict[str, Any]:
        """
        Diseño completo de una sección para Mu (tonf-m):
          - Simplemente reforzada si Mu <= ϕMn(ρmax).
          - Doblemente reforzada (As' en compresión) si se excede y ``considerar_compresion`` está activo.
        Retorna As de tracción, As' requerido, As mínimo y si la sección es suficiente.
        """
        As_min = self.As_min(d_val)
        Mu_abs = abs(float(Mu_tonm))
        Mu_lim = self.phiMn_maximo_simple(d_val)
        As_req, As_calc = self.calcular_as_requerido(Mu_abs, d_val, As_min)
        res: Dict[str, Any] = {
            "Mu": Mu_abs, "d": d_val, "As_min": As_min, "As_max": self.As_max(d_val),
            "phiMn_max_simple": Mu_lim, "As_req": As_req, "As_calc": As_calc,
            "As_comp_req": 0.0, "requiere_compresion": False, "suficiente": True,
        }
        if As_req >= 0.0 and As_req <= res["As_max"] + 1.0e-6:
            return res
        if not self.considerar_compresion:
            res["suficiente"] = False
            res["As_req"] = res["As_max"] if As_req < 0 else As_req
            return res
        # Acero en compresión: M2 = Mu − ϕMn(ρmax), asumiendo fluencia de As'
        M2 = (Mu_abs - Mu_lim) * 1.0e5
        As2 = M2 / (self.phi_f * self.mat.fy * (d_val - d_comp))
        res.update({"As_req": round(res["As_max"] + As2, 3), "As_comp_req": round(As2, 3),
                    "requiere_compresion": True})
        return res

    def verificar_cuantia(self, As: float, d_val: float) -> Dict[str, Any]:
        """Verifica As_min <= As <= As_max para un área instalada."""
        rho = As / (self.sec.b * d_val) if d_val > 0 else 0.0
        As_min = self.As_min(d_val)
        return {
            "As": As, "rho": rho, "rho_max": self.rho_max, "As_min": As_min,
            "cumple_min": As >= As_min - 1.0e-6, "cumple_max": rho <= self.rho_max + 1.0e-9,
        }

    @staticmethod
    def verificar_pandeo_16db(s_cm: float, db_long_cm: float) -> Dict[str, Any]:
        """Barras en compresión: el espaciamiento de estribos no debe exceder 16·db (E.060 7.10.5.2)."""
        limite = 16.0 * db_long_cm
        return {"s": s_cm, "limite": limite, "cumple": s_cm <= limite + 1.0e-9}
