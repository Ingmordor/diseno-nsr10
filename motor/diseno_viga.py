# -*- coding: utf-8 -*-
"""
Módulo Orquestador Principal POO: DisenoVigaEstructural
Ejecuta el flujo completo de diseño analítico, cortes teóricos, generación de figuras,
memoria de cálculo en Markdown y exportación a AutoCAD.
"""

import os
import sys
import json
import math
import numpy as np

from .core.constantes import TABLA_ACEROS, PHI_FLEXION, PHI_CORTE, PHI_TORSION, ES_MODULO
from .core.materiales import Materiales
from .core.seccion import GeometriaSeccion
from .core.armadura import ArmaduraRefuerzo, GrupoBastones
from .core.flexion import DisenoFlexion
from .core.cortes_teoricos import CalculadorCortesTeoricos
from .core.cortante import DisenoCortante
from .core.torsion import DisenoTorsion
from .core.tramo import TramoViga
from .etabs.extractor import EtabsExtractor, DATOS_RESPALDO_DEFAULT
from .graficos.plotter import GeneradorFigurasMatplotlib
from .reportes.generador_reporte import GeneradorReporteMarkdown
from .cad.autocad_engine import GeneradorPlanoAutoCAD as AutoCADPlanoGenerator

class DisenoVigaEstructural:
    """Clase Maestra que encapsula el diseño estructurado completo de vigas de concreto armado."""

    def __init__(self, override_cfg: dict = None, output_dir: str = None):
        self.output_dir = output_dir if output_dir is not None else os.environ.get("OUTPUT_DIR", ".")
        os.makedirs(self.output_dir, exist_ok=True)

        self._override_cfg = override_cfg or {}
        if not self._override_cfg and os.environ.get("CONFIG_OVERRIDE_JSON") and os.path.exists(os.environ["CONFIG_OVERRIDE_JSON"]):
            try:
                with open(os.environ["CONFIG_OVERRIDE_JSON"], "r", encoding="utf-8") as f_ov:
                    self._override_cfg = json.load(f_ov)
            except Exception as e:
                print(f"   [!] Error cargando override JSON: {e}")

        # Configuración general
        self.sistema_estructural = self._override_cfg.get("sistema_estructural", os.environ.get("SISTEMA_ESTRUCTURAL", "porticos"))
        self.tipo_viga = self._override_cfg.get("tipo_viga", os.environ.get("TIPO_VIGA", "auto"))
        self.modo_seleccion_armadura = self._override_cfg.get("modo_seleccion_armadura", os.environ.get("MODO_SELECCION_ARMADURA", "auto"))
        self.diam_min_long_opt = '5/8"'
        self.tipo_tramo_viga = self._override_cfg.get("tipo_tramo_viga", os.environ.get("TIPO_TRAMO_VIGA", "unico"))
        self.generar_plano_autocad = self._override_cfg.get("generar_plano_autocad", os.environ.get("GENERAR_PLANO_AUTOCAD", "0") in ("1", "true", "True"))

        ancho_izq = self._override_cfg.get("ancho_columna_izq_custom", float(os.environ["ANCHO_COL_IZQ"]) if "ANCHO_COL_IZQ" in os.environ else 0.50)
        ancho_der = self._override_cfg.get("ancho_columna_der_custom", float(os.environ["ANCHO_COL_DER"]) if "ANCHO_COL_DER" in os.environ else 0.50)
        self.ancho_columna_izq_custom = ancho_izq
        self.ancho_columna_der_custom = ancho_der

        self.factor_servicio_vg = 1.25
        self.considerar_4_3_as_sismo = True
        self.considerar_compresion_phiMn = False
        self.reducir_torsion_compatibilidad = False
        self.descontar_excedente_flexion_torsion = False

        # Configuración base manual
        self.armadura_manual = {
            'sup_cont': [(4, '3/4"')],
            'sup_adic_izq': [(1, '5/8"')],
            'sup_adic_cen': [],
            'sup_adic_der': [(1, '5/8"')],
            'inf_cont': [(2, '3/4"')],
            'inf_adic_izq': [],
            'inf_adic_cen': [(1, '5/8"')],
            'inf_adic_der': [],
            'estribo_tipo': '3/8"',
            'estribo_ramas': 2,
            'piel_barras': [(3, '1/2"')]
        }
        if 'ARMADURA_MANUAL_CONFIG' in self._override_cfg:
            for k, v in self._override_cfg['ARMADURA_MANUAL_CONFIG'].items():
                if isinstance(v, list):
                    self.armadura_manual[k] = [tuple(item) if isinstance(item, list) else item for item in v]
                else:
                    self.armadura_manual[k] = v

    def ruta_salida(self, nombre_archivo: str) -> str:
        return os.path.join(self.output_dir, nombre_archivo)

    def ejecutar(self) -> dict:
        """Ejecuta todos los pasos del diseño estructurado y retorna el contexto completo."""
        # 1. Extracción de datos (ETABS / Respaldo)
        extractor = EtabsExtractor(modo="auto", override_datos=self._override_cfg.get('DATOS_RESPALDO'))
        datos = extractor.extraer()
        viga_nombre = datos['nombre_viga']
        b = float(datos['b'])
        h = float(datos['h'])
        r_sup_cg = float(datos['rec_sup'])
        r_inf_cg = float(datos['rec_inf'])
        fc = float(datos['fc'])
        fy = float(datos['fy'])
        Es = float(datos['Es'])
        L_total = float(datos['L_total'])
        brazo_izq = float(datos['brazo_izq'])
        brazo_der = float(datos['brazo_der'])
        L_n = float(datos['Ln'])

        # Envolventes discretas de ETABS
        x_est = np.array(datos['x_est'], dtype=float)
        x_local = x_est - brazo_izq
        Mmax = np.array(datos['Mmax'], dtype=float)
        Mmin = np.array(datos['Mmin'], dtype=float)
        Vmax = np.array(datos['Vmax'], dtype=float)
        Vmin = np.array(datos['Vmin'], dtype=float)

        x_est_T = np.array(datos['x_est_T'], dtype=float)
        x_local_T = x_est_T - brazo_izq
        Tmax = np.array(datos['Tmax'], dtype=float)
        Tmin = np.array(datos['Tmin'], dtype=float)

        Vu_izq_etabs = float(datos['Vu_izq'])
        Vu_der_etabs = float(datos['Vu_der'])
        Vs_izq = float(datos['Vs_izq'])
        Vs_der = float(datos['Vs_der'])
        Tu_izq_etabs = float(datos['Tu_izq'])
        Tu_der_etabs = float(datos['Tu_der'])

        # 2. Modelos POO
        materiales = Materiales(fc=fc, fy=fy, Es=Es)
        seccion = GeometriaSeccion(b=b, h=h, rec_sup=r_sup_cg, rec_inf=r_inf_cg)
        d_sup = seccion.d_sup
        d_inf = seccion.d_inf
        d_corte = min(d_sup, d_inf)

        # 3. Disposiciones sísmicas E.060 Cap. 21
        x_suave = np.linspace(0.0, L_n, 300)
        Mmax_s = np.interp(x_suave, x_local, Mmax)
        Mmin_s = np.interp(x_suave, x_local, Mmin)
        Vmax_s = np.interp(x_suave, x_local, Vmax)
        Vmin_s = np.interp(x_suave, x_local, Vmin)

        Mu_izq_neg = abs(Mmin_s[0])
        Mu_der_neg = abs(Mmin_s[-1])
        Mu_cen_neg = abs(np.min(Mmin_s[(x_suave >= 0.25 * L_n) & (x_suave <= 0.75 * L_n)]))
        Mu_izq_pos = Mmax_s[0]
        Mu_der_pos = Mmax_s[-1]
        Mu_cen_pos = np.max(Mmax_s[(x_suave >= 0.25 * L_n) & (x_suave <= 0.75 * L_n)])

        Mmax_extremos = max(Mu_izq_neg, Mu_der_neg, Mu_izq_pos, Mu_der_pos)

        if self.sistema_estructural == "porticos":
            k1, k2, f_prob = 0.50, 0.25, 1.25
        elif self.sistema_estructural == "muros":
            k1, k2, f_prob = 1.0 / 3.0, 0.25, 1.00
        else:
            k1, k2, f_prob = 0.0, 0.0, 1.00

        Mneg_dis_izq = max(Mu_izq_neg, k2 * Mmax_extremos)
        Mneg_dis_cen = max(Mu_cen_neg, k2 * Mmax_extremos)
        Mneg_dis_der = max(Mu_der_neg, k2 * Mmax_extremos)

        Mpos_dis_izq = max(Mu_izq_pos, k1 * Mu_izq_neg, k2 * Mmax_extremos)
        Mpos_dis_cen = max(Mu_cen_pos, k2 * Mmax_extremos)
        Mpos_dis_der = max(Mu_der_pos, k1 * Mu_der_neg, k2 * Mmax_extremos)

        Mmax_diseno = np.array(Mmax, dtype=float).copy()
        Mmax_diseno[0] = max(Mmax_diseno[0], Mpos_dis_izq)
        Mmax_diseno[-1] = max(Mmax_diseno[-1], Mpos_dis_der)

        Mmin_diseno = np.array(Mmin, dtype=float).copy()
        Mmin_diseno[0] = min(Mmin_diseno[0], -Mneg_dis_izq)
        Mmin_diseno[-1] = min(Mmin_diseno[-1], -Mneg_dis_der)

        Mmax_dis_s = np.interp(x_suave, x_local, Mmax_diseno)
        Mmin_dis_s = np.interp(x_suave, x_local, Mmin_diseno)

        M_diseno_neg_sup = np.minimum(Mmin_dis_s, -k2 * Mmax_extremos)
        M_diseno_pos_inf = np.maximum(Mmax_dis_s, k2 * Mmax_extremos)

        # 4. Límites de acero y As requerido
        flexion = DisenoFlexion(materiales, seccion, sistema_estructural=self.sistema_estructural,
                                considerar_4_3=self.considerar_4_3_as_sismo,
                                considerar_compresion=self.considerar_compresion_phiMn)

        as_min_base_sup, as_min_mcr_sup = flexion.As_min_formula(d_sup)
        as_min_sup = max(as_min_base_sup, as_min_mcr_sup)

        as_min_base_inf, as_min_mcr_inf = flexion.As_min_formula(d_inf)
        as_min_inf = max(as_min_base_inf, as_min_mcr_inf)

        As_req_izq_sup, _ = flexion.calcular_as_requerido(Mneg_dis_izq, d_sup, as_min_sup)
        As_req_cen_sup, _ = flexion.calcular_as_requerido(Mneg_dis_cen, d_sup, as_min_sup)
        As_req_der_sup, _ = flexion.calcular_as_requerido(Mneg_dis_der, d_sup, as_min_sup)

        As_req_izq_inf, _ = flexion.calcular_as_requerido(Mpos_dis_izq, d_inf, as_min_inf)
        As_req_cen_inf, _ = flexion.calcular_as_requerido(Mpos_dis_cen, d_inf, as_min_inf)
        As_req_der_inf, _ = flexion.calcular_as_requerido(Mpos_dis_der, d_inf, as_min_inf)

        # 5. Armadura instalada
        arm_cfg = {k: list(v) if isinstance(v, list) else v for k, v in self.armadura_manual.items()}

        def ordenar_lista(lista_b):
            validos = []
            for item in lista_b:
                if isinstance(item, (list, tuple)) and len(item) >= 2:
                    c, nom = int(item[0]), str(item[1])
                    if c > 0 and nom in TABLA_ACEROS and nom != '-':
                        validos.append((c, nom))
            validos.sort(key=lambda x: TABLA_ACEROS[x[1]]['diam'], reverse=True)
            return validos

        for _k in ('sup_adic_izq', 'sup_adic_cen', 'sup_adic_der', 'inf_adic_izq', 'inf_adic_cen', 'inf_adic_der'):
            if _k in arm_cfg:
                arm_cfg[_k] = ordenar_lista(arm_cfg[_k])

        def calc_bars(lista_b):
            area, db_max = 0.0, 0.0
            txts = []
            for c, nom in lista_b:
                if c > 0 and nom in TABLA_ACEROS and nom != '-':
                    area += c * TABLA_ACEROS[nom]['area']
                    db_max = max(db_max, TABLA_ACEROS[nom]['diam'])
                    txts.append(f"{c}Ø{nom}")
            return area, db_max, (" + ".join(txts) if txts else "-")

        As_sup_cont, db_max_sup_c, txt_sup_cont = calc_bars(arm_cfg['sup_cont'])
        As_sup_ad_izq, db_max_sup_ai, txt_sup_ad_izq = calc_bars(arm_cfg['sup_adic_izq'])
        As_sup_ad_cen, db_max_sup_ac, txt_sup_ad_cen = calc_bars(arm_cfg['sup_adic_cen'])
        As_sup_ad_der, db_max_sup_ad, txt_sup_ad_der = calc_bars(arm_cfg['sup_adic_der'])

        As_col_sup_izq = As_sup_cont + As_sup_ad_izq
        As_col_sup_cen = As_sup_cont + As_sup_ad_cen
        As_col_sup_der = As_sup_cont + As_sup_ad_der

        As_inf_cont, db_max_inf_c, txt_inf_cont = calc_bars(arm_cfg['inf_cont'])
        As_inf_ad_izq, db_max_inf_ai, txt_inf_ad_izq = calc_bars(arm_cfg['inf_adic_izq'])
        As_inf_ad_cen, db_max_inf_ac, txt_inf_ad_cen = calc_bars(arm_cfg['inf_adic_cen'])
        As_inf_ad_der, db_max_inf_ad, txt_inf_ad_der = calc_bars(arm_cfg['inf_adic_der'])

        As_col_inf_izq = As_inf_cont + As_inf_ad_izq
        As_col_inf_cen = As_inf_cont + As_inf_ad_cen
        As_col_inf_der = As_inf_cont + As_inf_ad_der

        db_max_sup_izq = max(db_max_sup_c, db_max_sup_ai)
        db_max_sup_cen = max(db_max_sup_c, db_max_sup_ac)
        db_max_sup_der = max(db_max_sup_c, db_max_sup_ad)

        db_max_inf_izq = max(db_max_inf_c, db_max_inf_ai)
        db_max_inf_cen = max(db_max_inf_c, db_max_inf_ac)
        db_max_inf_der = max(db_max_inf_c, db_max_inf_ad)

        # 6. Capacidades phi*Mn
        phiMn_cont_sup = flexion.calcular_phiMn_exacto(As_sup_cont, d_sup, As_inf_cont, r_inf_cg)
        phiMn_cont_inf = flexion.calcular_phiMn_exacto(As_inf_cont, d_inf, As_sup_cont, r_sup_cg)

        phiMn_sup_izq = flexion.calcular_phiMn_exacto(As_col_sup_izq, d_sup, As_col_inf_izq, r_inf_cg)
        phiMn_sup_cen = flexion.calcular_phiMn_exacto(As_col_sup_cen, d_sup, As_col_inf_cen, r_inf_cg)
        phiMn_sup_der = flexion.calcular_phiMn_exacto(As_col_sup_der, d_sup, As_col_inf_der, r_inf_cg)

        phiMn_inf_izq = flexion.calcular_phiMn_exacto(As_col_inf_izq, d_inf, As_col_sup_izq, r_sup_cg)
        phiMn_inf_cen = flexion.calcular_phiMn_exacto(As_col_inf_cen, d_inf, As_col_sup_cen, r_sup_cg)
        phiMn_inf_der = flexion.calcular_phiMn_exacto(As_col_inf_der, d_inf, As_col_sup_der, r_sup_cg)

        # 7. Cortes teóricos y escalonamiento
        calc_cortes = CalculadorCortesTeoricos(materiales, seccion, L_n)
        y_dis_sup = np.abs(M_diseno_neg_sup)
        y_dis_inf = np.abs(M_diseno_pos_inf)

        grupos_sup_izq = calc_cortes.calcular_cortes_escalonados_apoyo(
            arm_cfg['sup_adic_izq'], 'izq', True, x_suave, y_dis_sup,
            As_sup_cont, db_max_sup_c, phiMn_cont_sup, d_sup, As_col_inf_izq, r_inf_cg,
            Mneg_dis_izq, flexion.calcular_phiMn_exacto,
            override_l1=self._override_cfg.get("long_baston_sup_izq"),
            override_l2=self._override_cfg.get("long_baston_sup_izq_2")
        )
        corte_final_sup_izq = grupos_sup_izq[0]['corte_final'] if grupos_sup_izq else 0.0
        corte_teorico_sup_izq = grupos_sup_izq[0]['corte_teorico'] if grupos_sup_izq else 0.0
        x_pos_teo_sup_izq = grupos_sup_izq[0]['x_pos_teo'] if grupos_sup_izq else 0.0

        grupos_sup_der = calc_cortes.calcular_cortes_escalonados_apoyo(
            arm_cfg['sup_adic_der'], 'der', True, x_suave, y_dis_sup,
            As_sup_cont, db_max_sup_c, phiMn_cont_sup, d_sup, As_col_inf_der, r_inf_cg,
            Mneg_dis_der, flexion.calcular_phiMn_exacto,
            override_l1=self._override_cfg.get("long_baston_sup_der"),
            override_l2=self._override_cfg.get("long_baston_sup_der_2")
        )
        corte_final_sup_der = grupos_sup_der[0]['corte_final'] if grupos_sup_der else 0.0
        corte_teorico_sup_der = grupos_sup_der[0]['corte_teorico'] if grupos_sup_der else 0.0
        x_pos_teo_sup_der = grupos_sup_der[0]['x_pos_teo'] if grupos_sup_der else L_n

        # Balancín inferior central
        cruces_inf = calc_cortes.interseccion_curva_capacidad(x_suave, y_dis_inf, phiMn_cont_inf)
        corte_teorico_bal_izq, corte_teorico_bal_der = 0.0, 0.0
        x_pos_teo_bal_izq, x_pos_teo_bal_der = 0.0, L_n
        corte_final_bal_izq, corte_final_bal_der = 0.0, 0.0
        le_inf_cen = max(d_inf, 12.0 * db_max_inf_cen)
        Ld_inf_cen = calc_cortes.calcular_ld(db_max_inf_cen, es_superior=False)

        if As_inf_ad_cen > 0:
            x1_b = 0.0 if Mpos_dis_izq > phiMn_cont_inf else (cruces_inf[0] if cruces_inf else 0.0)
            x2_b = L_n if Mpos_dis_der > phiMn_cont_inf else (cruces_inf[-1] if cruces_inf else L_n)
            x_pos_teo_bal_izq = round(x1_b, 2)
            x_pos_teo_bal_der = round(x2_b, 2)
            corte_teorico_bal_izq = round(x1_b, 2)
            corte_teorico_bal_der = round(L_n - x2_b, 2)
            if x2_b > x1_b:
                ci = max(0.0, x1_b - le_inf_cen / 100.0)
                cd = max(0.0, (L_n - x2_b) - le_inf_cen / 100.0)
                Ld_bal = Ld_inf_cen / 100.0
                falta = Ld_bal - (L_n - ci - cd)
                if falta > 0.0:
                    ci = max(0.0, ci - falta / 2.0)
                    cd = max(0.0, cd - falta / 2.0)
                corte_final_bal_izq = calc_cortes.redondear_multiplo_05(ci, hacia_arriba=False)
                corte_final_bal_der = calc_cortes.redondear_multiplo_05(cd, hacia_arriba=False)

        if As_inf_ad_cen > 0 and (corte_final_bal_izq > 0 or corte_final_bal_der > 0 or Mpos_dis_cen > phiMn_cont_inf):
            longitud_balancin_final = max(0.0, L_n - corte_final_bal_izq - corte_final_bal_der)
        else:
            longitud_balancin_final = 0.0

        grupos_inf_izq = calc_cortes.calcular_cortes_escalonados_apoyo(
            arm_cfg['inf_adic_izq'], 'izq', False, x_suave, y_dis_inf,
            As_inf_cont, db_max_inf_c, phiMn_cont_inf, d_inf, As_col_sup_izq, r_sup_cg,
            Mpos_dis_izq, flexion.calcular_phiMn_exacto,
            override_l1=self._override_cfg.get("long_baston_inf_izq"),
            override_l2=self._override_cfg.get("long_baston_inf_izq_2")
        )
        corte_final_inf_izq = grupos_inf_izq[0]['corte_final'] if grupos_inf_izq else 0.0
        corte_teorico_inf_izq = grupos_inf_izq[0]['corte_teorico'] if grupos_inf_izq else 0.0
        x_pos_teo_inf_izq = grupos_inf_izq[0]['x_pos_teo'] if grupos_inf_izq else 0.0

        grupos_inf_der = calc_cortes.calcular_cortes_escalonados_apoyo(
            arm_cfg['inf_adic_der'], 'der', False, x_suave, y_dis_inf,
            As_inf_cont, db_max_inf_c, phiMn_cont_inf, d_inf, As_col_sup_der, r_sup_cg,
            Mpos_dis_der, flexion.calcular_phiMn_exacto,
            override_l1=self._override_cfg.get("long_baston_inf_der"),
            override_l2=self._override_cfg.get("long_baston_inf_der_2")
        )
        corte_final_inf_der = grupos_inf_der[0]['corte_final'] if grupos_inf_der else 0.0
        corte_teorico_inf_der = grupos_inf_der[0]['corte_teorico'] if grupos_inf_der else 0.0
        x_pos_teo_inf_der = grupos_inf_der[0]['x_pos_teo'] if grupos_inf_der else L_n

        # 8. Cortante por capacidad
        cortante = DisenoCortante(materiales, seccion, L_n, sistema_estructural=self.sistema_estructural,
                                  factor_servicio_vg=self.factor_servicio_vg)
        res_v = cortante.calcular_cortante_capacidad(phiMn_sup_izq, phiMn_inf_der, phiMn_inf_izq, phiMn_sup_der,
                                                     Vs_izq, Vs_der, Vu_izq_etabs, Vu_der_etabs)
        Vc = res_v['Vc']
        phi_Vc = res_v['phi_Vc']
        Vu_corte_dis = res_v['Vu_max']
        Vs_req = res_v['Vs_req']

        nom_est = arm_cfg['estribo_tipo']
        n_ramas = arm_cfg['estribo_ramas']
        db_todos = [TABLA_ACEROS[d]['diam'] for k in arm_cfg if isinstance(arm_cfg[k], list) for c, d in arm_cfg[k] if c > 0 and d in TABLA_ACEROS and d != '-']
        db_min_long = min(db_todos) if db_todos else 1.588

        res_est = cortante.espaciamientos_normativos(nom_est, n_ramas, Vs_req, db_min_long, d_corte)
        So_adop = res_est['So_adop']
        Snc_adop = res_est['Snc_adop']
        n_est_conf = res_est['cant_conf']
        Lo_cm = res_est['Lo_cm']
        texto_estribos_corte = res_est['texto_distribucion']

        # 9. Torsión
        torsion = DisenoTorsion(materiales, seccion,
                                reducir_compatibilidad=self.reducir_torsion_compatibilidad,
                                descontar_excedente_flexion=self.descontar_excedente_flexion_torsion)
        res_t = torsion.evaluar_torsion(Tu_izq_etabs, Tu_der_etabs, x_local_T, Tmax, Tmin, L_n,
                                        Vu_corte_dis, Vs_req, Vc, d_corte,
                                        nom_est, n_ramas, Lo_cm, So_adop, Snc_adop, n_est_conf,
                                        [[(As_col_sup_izq, As_req_izq_sup), (As_col_inf_izq, As_req_izq_inf)],
                                         [(As_col_sup_cen, As_req_cen_sup), (As_col_inf_cen, As_req_cen_inf)],
                                         [(As_col_sup_der, As_req_der_sup), (As_col_inf_der, As_req_der_inf)]],
                                        arm_cfg.get('piel_barras'))
        So_t = res_t['So_t']
        Snc_t = res_t['Snc_t']
        n_est_conf_t = res_t['n_est_conf_t']
        texto_estribos_final = res_t['texto_estribos_final']
        requiere_diseno_torsion = res_t['requiere_diseno']
        As_piel_col = res_t['As_piel_col']
        txt_piel = res_t['txt_piel']
        phi_Tn_umbral = res_t['phi_Tn_umbral']
        phi_Tcr = res_t['phi_Tcr']
        Tu_confinada = res_t['Tu_confinada']
        Tu_no_conf = res_t['Tu_no_conf']
        dc_torsion_strut = res_t['dc_strut']

        w_col_izq = float(self.ancho_columna_izq_custom) if (self.ancho_columna_izq_custom is not None) else 0.50
        w_col_der = float(self.ancho_columna_der_custom) if (self.ancho_columna_der_custom is not None) else 0.50

        # Contexto completo de diseño
        ctx = {
            'viga_nombre': viga_nombre,
            'b': b, 'h': h, 'rec_sup': r_sup_cg, 'rec_inf': r_inf_cg, 'rec_libre': seccion.rec_libre,
            'fc': fc, 'fy': fy, 'Es': Es, 'beta1': materiales.beta1, 'Ec': materiales.Ec, 'fr': materiales.fr,
            'L_total': L_total, 'brazo_izq': brazo_izq, 'brazo_der': brazo_der, 'L_n': L_n,
            'w_col_izq': w_col_izq, 'w_col_der': w_col_der, 'tipo_tramo': self.tipo_tramo_viga,
            'sistema_estructural': self.sistema_estructural,
            'k1': k1, 'k2': k2, 'f_prob': f_prob,
            'x_local': x_local, 'Mmax': Mmax, 'Mmin': Mmin, 'Vmax': Vmax, 'Vmin': Vmin,
            'x_local_T': x_local_T, 'Tmax': Tmax, 'Tmin': Tmin,
            'x_suave': x_suave, 'M_diseno_neg_sup': M_diseno_neg_sup, 'M_diseno_pos_inf': M_diseno_pos_inf,
            'Mneg_dis_izq': Mneg_dis_izq, 'Mneg_dis_cen': Mneg_dis_cen, 'Mneg_dis_der': Mneg_dis_der,
            'Mpos_dis_izq': Mpos_dis_izq, 'Mpos_dis_cen': Mpos_dis_cen, 'Mpos_dis_der': Mpos_dis_der,
            'd_sup': d_sup, 'd_inf': d_inf, 'd_corte': d_corte,
            'As_sup_cont': As_sup_cont, 'As_sup_ad_izq': As_sup_ad_izq, 'As_sup_ad_cen': As_sup_ad_cen, 'As_sup_ad_der': As_sup_ad_der,
            'As_col_sup_izq': As_col_sup_izq, 'As_col_sup_cen': As_col_sup_cen, 'As_col_sup_der': As_col_sup_der,
            'As_inf_cont': As_inf_cont, 'As_inf_ad_izq': As_inf_ad_izq, 'As_inf_ad_cen': As_inf_ad_cen, 'As_inf_ad_der': As_inf_ad_der,
            'As_col_inf_izq': As_col_inf_izq, 'As_col_inf_cen': As_col_inf_cen, 'As_col_inf_der': As_col_inf_der,
            'txt_sup_cont': txt_sup_cont, 'txt_sup_ad_izq': txt_sup_ad_izq, 'txt_sup_ad_cen': txt_sup_ad_cen, 'txt_sup_ad_der': txt_sup_ad_der,
            'txt_inf_cont': txt_inf_cont, 'txt_inf_ad_izq': txt_inf_ad_izq, 'txt_inf_ad_cen': txt_inf_ad_cen, 'txt_inf_ad_der': txt_inf_ad_der,
            'grupos_sup_izq': grupos_sup_izq, 'grupos_sup_der': grupos_sup_der,
            'grupos_inf_izq': grupos_inf_izq, 'grupos_inf_der': grupos_inf_der,
            'corte_final_sup_izq': corte_final_sup_izq, 'corte_teorico_sup_izq': corte_teorico_sup_izq, 'x_pos_teo_sup_izq': x_pos_teo_sup_izq,
            'corte_final_sup_der': corte_final_sup_der, 'corte_teorico_sup_der': corte_teorico_sup_der, 'x_pos_teo_sup_der': x_pos_teo_sup_der,
            'corte_final_bal_izq': corte_final_bal_izq, 'corte_final_bal_der': corte_final_bal_der, 'longitud_balancin_final': longitud_balancin_final,
            'corte_teorico_bal_izq': corte_teorico_bal_izq, 'corte_teorico_bal_der': corte_teorico_bal_der,
            'x_pos_teo_bal_izq': x_pos_teo_bal_izq, 'x_pos_teo_bal_der': x_pos_teo_bal_der,
            'corte_final_inf_izq': corte_final_inf_izq, 'corte_teorico_inf_izq': corte_teorico_inf_izq, 'x_pos_teo_inf_izq': x_pos_teo_inf_izq,
            'corte_final_inf_der': corte_final_inf_der, 'corte_teorico_inf_der': corte_teorico_inf_der, 'x_pos_teo_inf_der': x_pos_teo_inf_der,
            'phiMn_cont_sup': phiMn_cont_sup, 'phiMn_cont_inf': phiMn_cont_inf,
            'phiMn_sup_izq': phiMn_sup_izq, 'phiMn_sup_cen': phiMn_sup_cen, 'phiMn_sup_der': phiMn_sup_der,
            'phiMn_inf_izq': phiMn_inf_izq, 'phiMn_inf_cen': phiMn_inf_cen, 'phiMn_inf_der': phiMn_inf_der,
            'nom_est': nom_est, 'n_ramas': n_ramas, 'So_t': So_t, 'Snc_t': Snc_t, 'n_est_conf_t': n_est_conf_t, 'Lo_m': Lo_cm / 100.0,
            'texto_estribos_final': texto_estribos_final,
            'Vc': Vc, 'phi_Vc': phi_Vc, 'Vu_corte_dis': Vu_corte_dis, 'Vs_req': Vs_req,
            'Vei': res_v['Vei'], 'Ved': res_v['Ved'], 'Vg_izq': self.factor_servicio_vg * Vs_izq, 'Vg_der': self.factor_servicio_vg * Vs_der,
            'V1_cap': res_v['V1_cap'], 'V2_cap': res_v['V2_cap'],
            'Tu_confinada': Tu_confinada, 'Tu_no_conf': Tu_no_conf, 'phi_Tn_umbral': phi_Tn_umbral, 'phi_Tcr': phi_Tcr,
            'requiere_diseno_torsion': requiere_diseno_torsion, 'dc_torsion_strut': dc_torsion_strut,
            'txt_piel': txt_piel, 'tiene_piel_torsion': bool(requiere_diseno_torsion and As_piel_col > 0),
            's1': 0.05,
            'r_sup_cg': r_sup_cg, 'r_inf_cg': r_inf_cg,
            'Mmax_extremos': Mmax_extremos,
            'ancho_columna_izq_custom': self.ancho_columna_izq_custom,
            'ancho_columna_der_custom': self.ancho_columna_der_custom,
            'As_piel_col': As_piel_col,
            'Lo_cm': Lo_cm,
            'As_min_sup': as_min_sup,
            'As_min_inf': as_min_inf,
            'As_req_izq_sup': As_req_izq_sup, 'As_req_cen_sup': As_req_cen_sup, 'As_req_der_sup': As_req_der_sup,
            'As_req_izq_inf': As_req_izq_inf, 'As_req_cen_inf': As_req_cen_inf, 'As_req_der_inf': As_req_der_inf,
            'calcular_as_requerido': flexion.calcular_as_requerido,
            'Av_est': res_est['Av_est'],
            'Ld_inf_cen': Ld_inf_cen,
            'salto_x': float(datos.get('salto_x', 4.95)),
            'phi_v': PHI_CORTE,
            'phi_vn_max': res_t['phi_vn_max'],
            'vu_comb': res_t['vu_comb'],
            'tipo_tramo_viga': self.tipo_tramo_viga,
            'ARMADURA_INSTALADA_CONFIG': arm_cfg
        }

        # 10. Generar 11 figuras Matplotlib
        plotter = GeneradorFigurasMatplotlib(output_dir=self.output_dir)
        plotter.generar_todas(ctx)

        # 11. Generar reporte Markdown
        rep = GeneradorReporteMarkdown(output_dir=self.output_dir)
        rep.generar(ctx)

        # 12. AutoCAD
        if self.generar_plano_autocad:
            print("\n   [+] Enviando geometría y armadura a AutoCAD en vivo...")
            cad_gen = AutoCADPlanoGenerator(escala=25.0)
            if cad_gen.conectar():
                pto_ins = cad_gen.pedir_punto("Seleccione punto de inserción para el plano en AutoCAD: ")
                if pto_ins:
                    cad_gen.dibujar_plano_completo(pto_ins,
                                                  geom={'b': b/100, 'h': h/100, 'L_n': L_n, 'c_izq': w_col_izq, 'c_der': w_col_der, 'rec_libre': seccion.rec_libre/100},
                                                  armadura=ctx,
                                                  estribos={'nom_est': nom_est, 'n_ramas': n_ramas, 's1': 0.05, 's_conf': So_t/100, 'cant_conf': n_est_conf_t, 's_resto': Snc_t/100},
                                                  tipo_tramo=self.tipo_tramo_viga)

        return ctx
