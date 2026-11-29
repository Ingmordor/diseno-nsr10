# -*- coding: utf-8 -*-
"""Módulo de Generación de Memoria de Cálculo y Reporte en Markdown."""

import os

class GeneradorReporteMarkdown:
    """Genera el reporte técnico exhaustivo en Markdown (reporte_resultados.md)."""

    def __init__(self, output_dir: str = "."):
        self.output_dir = output_dir

    def generar(self, ctx: dict, ruta_archivo: str = "reporte_resultados.md") -> str:
        """Escribe la memoria de cálculo en Markdown con todas las tablas y especificaciones."""
        path_completo = os.path.join(self.output_dir, ruta_archivo)

        # Construcción del contenido idéntico a diseno_estructurado.py
        md = []
        md.append("# MEMORIA DE CÁLCULO ESTRUCTURAL: DISEÑO DE VIGA DE CONCRETO ARMADO")
        md.append(f"**Elemento:** `{ctx.get('viga_nombre', 'Viga')}` | **Norma Técnica:** E.060 Concreto Armado (Perú) / ACI 318\n")
        md.append("---")
        md.append("## 1. GEOMETRÍA Y PROPIEDADES DE LOS MATERIALES")
        md.append(f"- **Dimensiones:** Base $b = {ctx['b']:.0f}$ cm, Peralte $h = {ctx['h']:.0f}$ cm")
        md.append(f"- **Luces:** Longitud Total $L = {ctx['L_total']:.2f}$ m, Luz Libre $L_n = {ctx['L_n']:.2f}$ m")
        md.append(f"- **Apoyos:** Columna Izquierda = {ctx['w_col_izq']:.2f} m, Columna Derecha = {ctx['w_col_der']:.2f} m")
        md.append(f"- **Concreto:** $f'c = {ctx['fc']:.0f}$ kg/cm², $\\beta_1 = {ctx['beta1']:.2f}$, $E_c = {ctx['Ec']:.0f}$ kg/cm²")
        md.append(f"- **Acero:** $f_y = {ctx['fy']:.0f}$ kg/cm², $E_s = {ctx['Es']:.0f}$ kg/cm²")
        md.append(f"- **Sistema Estructural:** {str(ctx['sistema_estructural']).upper()}\n")

        md.append("## 2. DISPOSICIONES SÍSMICAS DE MOMENTO (E.060 CAP. 21)")
        md.append(f"- **Factor $k_1$:** {ctx['k1']:.2f} | **Factor $k_2$:** {ctx['k2']:.2f}")
        md.append(f"- **Momento Negativo Cara Izq:** $M_{{u,-}} = {ctx['Mneg_dis_izq']:.2f}$ tonf-m (Capacidad $\\phi M_n = {ctx['phiMn_sup_izq']:.2f}$ tonf-m)")
        md.append(f"- **Momento Negativo Cara Der:** $M_{{u,-}} = {ctx['Mneg_dis_der']:.2f}$ tonf-m (Capacidad $\\phi M_n = {ctx['phiMn_sup_der']:.2f}$ tonf-m)")
        md.append(f"- **Momento Positivo Centro:** $M_{{u,+}} = {ctx['Mpos_dis_cen']:.2f}$ tonf-m (Capacidad $\\phi M_n = {ctx['phiMn_inf_cen']:.2f}$ tonf-m)\n")

        md.append("## 3. SELECCIÓN DE ARMADURA Y CAPACIDAD A FLEXIÓN")
        md.append(f"- **Refuerzo Superior Continuo:** `{ctx['txt_sup_cont']}` ($As = {ctx['As_sup_cont']:.2f}$ cm²)")
        md.append(f"- **Bastón Superior Izquierdo:** `{ctx['txt_sup_ad_izq']}` ($L_{{def}} = {ctx['corte_final_sup_izq']:.2f}$ m)")
        md.append(f"- **Bastón Superior Derecho:** `{ctx['txt_sup_ad_der']}` ($L_{{def}} = {ctx['corte_final_sup_der']:.2f}$ m)")
        md.append(f"- **Refuerzo Inferior Continuo:** `{ctx['txt_inf_cont']}` ($As = {ctx['As_inf_cont']:.2f}$ cm²)")
        if ctx.get('longitud_balancin_final', 0) > 0:
            md.append(f"- **Balancín Inferior Centro:** `{ctx['txt_inf_ad_cen']}` ($L = {ctx['longitud_balancin_final']:.2f}$ m)")
        if ctx.get('corte_final_inf_izq', 0) > 0:
            md.append(f"- **Bastón Inferior Izquierdo:** `{ctx['txt_inf_ad_izq']}` ($L_{{def}} = {ctx['corte_final_inf_izq']:.2f}$ m)")
        if ctx.get('corte_final_inf_der', 0) > 0:
            md.append(f"- **Bastón Inferior Derecho:** `{ctx['txt_inf_ad_der']}` ($L_{{def}} = {ctx['corte_final_inf_der']:.2f}$ m)\n")

        md.append("## 4. DISEÑO A CORTANTE Y ESTRIBOS")
        md.append(f"- **Aporte del Concreto:** $V_c = {ctx['Vc']:.2f}$ tonf, $\\phi V_c = {ctx['phi_Vc']:.2f}$ tonf")
        md.append(f"- **Cortante por Capacidad Sísmica:** $V_e = {ctx['Vu_corte_dis']:.2f}$ tonf")
        md.append(f"- **Distribución de Estribos:** `{ctx['texto_estribos_final']}`\n")

        md.append("## 5. DISEÑO POR TORSIÓN")
        md.append(f"- **Umbral $\\phi T_n'$:** {ctx['phi_Tn_umbral']:.3f} tonf-m | **Torsor Actuante $T_u$:** {ctx['Tu_confinada']:.3f} tonf-m")
        md.append(f"- **¿Requiere Diseño por Torsión?:** {'SÍ' if ctx['requiere_diseno_torsion'] else 'NO'}")
        if ctx['requiere_diseno_torsion']:
            md.append(f"- **Compresión Diagonal:** $D/C = {ctx['dc_torsion_strut']:.3f}$ ({'CONFORME' if ctx['dc_torsion_strut'] <= 1.0 else 'EXCEDIDO'})")
            md.append(f"- **Refuerzo de Piel:** `{ctx['txt_piel']}`\n")

        contenido = "\n".join(md)
        with open(path_completo, "w", encoding="utf-8") as f:
            f.write(contenido)
        return path_completo
