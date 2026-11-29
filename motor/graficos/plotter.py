# -*- coding: utf-8 -*-
"""Módulo de Generación de Figuras Técnicas Estructurales de Alta Resolución (Matplotlib)."""

import os
import math
import numpy as np
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import matplotlib.patches as patches

class GeneradorFigurasMatplotlib:
    """Genera las 11 figuras estructurales técnicas con resolución de 300 DPI."""

    def __init__(self, output_dir: str = "."):
        self.output_dir = output_dir
        os.makedirs(self.output_dir, exist_ok=True)

    def ruta_salida(self, nombre_archivo: str) -> str:
        return os.path.join(self.output_dir, nombre_archivo)

    def generar_todas(self, ctx: dict):
        """Genera las figuras de la 1 a la 11 utilizando los datos del contexto de diseño."""
        ruta_salida = self.ruta_salida

        # Desempaquetar variables del contexto
        globals_dict = dict(ctx)
        globals_dict['ruta_salida'] = self.ruta_salida
        globals_dict['plt'] = plt
        globals_dict['patches'] = patches
        globals_dict['np'] = np
        globals_dict['math'] = math
        globals_dict['os'] = os

        # Ejecutar en el contexto completo
        exec(self._codigo_figuras, globals_dict)

    _codigo_figuras = r'''
print("  PASO 10: GENERANDO LAS 10 FIGURAS TÉCNICAS ESTRUCTURALES")
print("=" * 80)

x_suave = np.linspace(0, L_n, 400)
Mmax_s = np.interp(x_suave, x_local, Mmax)
Mmin_s = np.interp(x_suave, x_local, Mmin)
Vmax_s = np.interp(x_suave, x_local, Vmax)
Vmin_s = np.interp(x_suave, x_local, Vmin)

# Curvas de diseño en todo el vano según requisitos sísmicos E.060 (Cap. 21)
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

# Ancho de columna para alzado y despiece
w_col_izq = float(ancho_columna_izq_custom) if (ancho_columna_izq_custom is not None) else (round(2.0 * brazo_izq, 2) if brazo_izq > 0 else 0.50)
w_col_der = float(ancho_columna_der_custom) if (ancho_columna_der_custom is not None) else (round(2.0 * brazo_der, 2) if brazo_der > 0 else 0.50)
w_col = w_col_izq
tiene_piel_torsion = bool(requiere_diseno_torsion and As_piel_col > 0)
Lo_m = float(Lo_cm) / 100.0 if 'Lo_cm' in locals() else 2.0 * (h / 100.0)

def dibujar_cota_profesional(ax, x1, x2, y, texto, pos='arriba', offset=0.22, witness_dy=0.35):
    """Dibuja una cota de estilo arquitectónico/estructural con ticks a 45° y líneas de referencia."""
    ax.plot([x1, x2], [y, y], color='#1e293b', lw=0.9, zorder=6)
    # Líneas de referencia / extensión
    ax.plot([x1, x1], [y - witness_dy*0.6, y + witness_dy*0.6], color='#475569', lw=0.8, zorder=6)
    ax.plot([x2, x2], [y - witness_dy*0.6, y + witness_dy*0.6], color='#475569', lw=0.8, zorder=6)
    # Ticks a 45° elegantes (ancho uniforme por escala para superposición exacta en cotas continuas)
    tk_y = witness_dy * 0.35
    tk_x = 0.026 if witness_dy < 0.8 else 0.65
    ax.plot([x1 - tk_x, x1 + tk_x], [y - tk_y, y + tk_y], color='#0f172a', lw=1.3, zorder=7)
    ax.plot([x2 - tk_x, x2 + tk_x], [y - tk_y, y + tk_y], color='#0f172a', lw=1.3, zorder=7)
    
    y_txt = (y + offset) if pos == 'arriba' else (y - offset)
    va_txt = 'bottom' if pos == 'arriba' else 'top'
    ax.text((x1 + x2) / 2.0, y_txt, texto, ha='center', va=va_txt,
            fontsize=7.4, fontweight='bold', color='#0f172a', zorder=8)

def dibujar_cota_v(ax, x, y1, y2, texto, pos='izq', offset=1.8, witness_dx=1.8):
    """Cota vertical con ticks a 45°."""
    ax.plot([x, x], [y1, y2], color='#1e293b', lw=0.9, zorder=6)
    ax.plot([x - witness_dx*0.6, x + witness_dx*0.6], [y1, y1], color='#475569', lw=0.8, zorder=6)
    ax.plot([x - witness_dx*0.6, x + witness_dx*0.6], [y2, y2], color='#475569', lw=0.8, zorder=6)
    tk_x = witness_dx * 0.35
    tk_y = (y2 - y1) * 0.015 if (y2 - y1) > 0 else 0.5
    ax.plot([x - tk_x, x + tk_x], [y1 - tk_y, y1 + tk_y], color='#0f172a', lw=1.3, zorder=7)
    ax.plot([x - tk_x, x + tk_x], [y2 - tk_y, y2 + tk_y], color='#0f172a', lw=1.3, zorder=7)
    
    x_txt = (x - offset) if pos == 'izq' else (x + offset)
    ha_txt = 'right' if pos == 'izq' else 'left'
    ax.text(x_txt, (y1 + y2) / 2.0, texto, ha=ha_txt, va='center',
            fontsize=7.4, fontweight='bold', color='#0f172a', rotation=90, zorder=8)

def dibujar_linea_corte_col(ax, x_c, y_c, w, h_z=1.0):
    dx_b = 0.04
    xs = [x_c - w/2.0, x_c - dx_b, x_c - dx_b/2.0, x_c + dx_b/2.0, x_c + dx_b, x_c + w/2.0]
    ys = [y_c, y_c, y_c + h_z, y_c - h_z, y_c, y_c]
    ax.plot(xs, ys, color='#334155', lw=1.1, zorder=4)

# --- FIGURA 1: Momentos Flectores de Análisis ETABS ---
fig1, ax1 = plt.subplots(figsize=(9.8, 4.0))
ax1.fill_between(x_suave, Mmax_s, 0, where=(Mmax_s >= 0), color='#1d4ed8', alpha=0.15)
ax1.fill_between(x_suave, Mmin_s, 0, where=(Mmin_s <= 0), color='#b91c1c', alpha=0.15)
ax1.plot(x_suave, Mmax_s, color='#1d4ed8', lw=2.0)
ax1.plot(x_local, Mmax, 'o', color='#1d4ed8', markersize=3.2)
ax1.plot(x_suave, Mmin_s, color='#b91c1c', lw=2.0)
ax1.plot(x_local, Mmin, 'o', color='#b91c1c', markersize=3.2)
ax1.axhline(0, color='black', lw=1.2)
ax1.axvline(0, color='#64748b', ls='--', lw=1.0)
ax1.axvline(L_n, color='#64748b', ls='--', lw=1.0)

mask_c1 = (x_suave >= 0.25 * L_n) & (x_suave <= 0.75 * L_n)
idx_cen_mmin = np.argmax(Mmin_s[mask_c1]) if np.any(mask_c1) else len(x_suave) // 2
x_cen_mmin = x_suave[mask_c1][idx_cen_mmin] if np.any(mask_c1) else L_n / 2.0
val_cen_mmin = Mmin_s[mask_c1][idx_cen_mmin] if np.any(mask_c1) else Mmin_s[len(Mmin_s)//2]

ax1.text(0.06, Mmin_s[0] - 0.55, f"{Mmin_s[0]:.2f}", color='#b91c1c', fontweight='bold', fontsize=8.0, ha='left', va='bottom')
ax1.text(x_cen_mmin, val_cen_mmin - 0.55, f"{val_cen_mmin:.2f}", color='#b91c1c', fontweight='bold', fontsize=8.0, ha='center', va='bottom')
ax1.text(L_n - 0.06, Mmin_s[-1] - 0.55, f"{Mmin_s[-1]:.2f}", color='#b91c1c', fontweight='bold', fontsize=8.0, ha='right', va='bottom')

idx_cen_mmax = np.argmax(Mmax_s[mask_c1]) if np.any(mask_c1) else len(x_suave) // 2
x_cen_mmax = x_suave[mask_c1][idx_cen_mmax] if np.any(mask_c1) else L_n / 2.0
val_cen_mmax = Mmax_s[mask_c1][idx_cen_mmax] if np.any(mask_c1) else Mmax_s[len(Mmax_s)//2]

ax1.text(0.06, Mmax_s[0] + 0.55, f"{Mmax_s[0]:.2f}", color='#1d4ed8', fontweight='bold', fontsize=8.0, ha='left', va='top')
ax1.text(x_cen_mmax, val_cen_mmax + 0.55, f"+{val_cen_mmax:.2f}", color='#1d4ed8', fontweight='bold', fontsize=8.0, ha='center', va='top')
ax1.text(L_n - 0.06, Mmax_s[-1] + 0.55, f"{Mmax_s[-1]:.2f}", color='#1d4ed8', fontweight='bold', fontsize=8.0, ha='right', va='top')

ax1.set_title("Figura 1 – Momentos Flectores", fontsize=9.5, fontweight='bold', pad=10)
ax1.set_xlabel("x (m)", fontsize=8.5)
ax1.set_ylabel("Momento (tonf-m)", fontsize=8.5)
ax1.grid(True, ls=':', alpha=0.6)
ax1.set_xlim(0, L_n)

y_lim_top = min(np.min(Mmin_s), -Mneg_dis_izq, -Mneg_dis_der) - 2.8
y_lim_bot = max(np.max(Mmax_s), Mpos_dis_cen) + 2.8
ax1.set_ylim(y_lim_bot, y_lim_top)
fig1.tight_layout()
fig1.savefig(ruta_salida('01_momentos_etabs.png'), dpi=300, bbox_inches='tight')
plt.close(fig1)
print("   [+] Figura 1 guardada: 01_momentos_etabs.png")

# --- FIGURA 2: Momentos Mínimos por Sismo ---
fig2, ax2 = plt.subplots(figsize=(9.8, 4.0))
ax2.fill_between(x_suave, M_diseno_neg_sup, 0, color='#b91c1c', alpha=0.15)
ax2.fill_between(x_suave, M_diseno_pos_inf, 0, color='#1d4ed8', alpha=0.15)
ax2.plot(x_suave, M_diseno_neg_sup, color='#b91c1c', lw=2.2)
ax2.plot(x_suave, M_diseno_pos_inf, color='#1d4ed8', lw=2.2)
ax2.plot(x_suave, Mmin_s, color='#94a3b8', lw=1.0, ls=':')
ax2.plot(x_suave, Mmax_s, color='#94a3b8', lw=1.0, ls=':')
ax2.axhline(0, color='black', lw=1.2)
ax2.axvline(0, color='#64748b', ls='--', lw=1.0)
ax2.axvline(L_n, color='#64748b', ls='--', lw=1.0)

ax2.text(0.06, -Mneg_dis_izq - 0.55, f"-{Mneg_dis_izq:.2f}", color='#b91c1c', fontweight='bold', fontsize=8.0, ha='left', va='bottom')
ax2.text(L_n / 2.0, -Mneg_dis_cen - 0.55, f"-{Mneg_dis_cen:.2f}", color='#b91c1c', fontweight='bold', fontsize=8.0, ha='center', va='bottom')
ax2.text(L_n - 0.06, -Mneg_dis_der - 0.55, f"-{Mneg_dis_der:.2f}", color='#b91c1c', fontweight='bold', fontsize=8.0, ha='right', va='bottom')

ax2.text(0.06, Mpos_dis_izq + 0.55, f"+{Mpos_dis_izq:.2f}", color='#1d4ed8', fontweight='bold', fontsize=8.0, ha='left', va='top')
ax2.text(L_n / 2.0, Mpos_dis_cen + 0.55, f"+{Mpos_dis_cen:.2f}", color='#1d4ed8', fontweight='bold', fontsize=8.0, ha='center', va='top')
ax2.text(L_n - 0.06, Mpos_dis_der + 0.55, f"+{Mpos_dis_der:.2f}", color='#1d4ed8', fontweight='bold', fontsize=8.0, ha='right', va='top')

ax2.set_title("Figura 2 – Momentos de Diseño", fontsize=9.5, fontweight='bold', pad=10)
ax2.set_xlabel("x (m)", fontsize=8.5)
ax2.set_ylabel("Momento (tonf-m)", fontsize=8.5)
ax2.grid(True, ls=':', alpha=0.6)
ax2.set_xlim(0, L_n)

y_f2_top = min(np.min(M_diseno_neg_sup), -Mneg_dis_izq, -Mneg_dis_der, -Mneg_dis_cen) - 2.8
y_f2_bot = max(np.max(M_diseno_pos_inf), Mpos_dis_izq, Mpos_dis_der, Mpos_dis_cen) + 2.8
ax2.set_ylim(y_f2_bot, y_f2_top)
fig2.tight_layout()
fig2.savefig(ruta_salida('02_momentos_minimos_sismo.png'), dpi=300, bbox_inches='tight')
plt.close(fig2)
print("   [+] Figura 2 guardada: 02_momentos_minimos_sismo.png")

# --- FIGURA 3: Demanda de Acero Longitudinal Requerido ---

# --- FIGURA 3: Demanda de Acero Longitudinal Requerido ---
fig3, ax3 = plt.subplots(figsize=(9.8, 4.0))
As_req_sup_x = np.array([calcular_as_requerido(abs(M_diseno_neg_sup[i]), d_sup, As_min_sup)[0] for i in range(len(x_suave))])
As_req_inf_x = np.array([calcular_as_requerido(M_diseno_pos_inf[i], d_inf, As_min_inf)[0] for i in range(len(x_suave))])

ax3.fill_between(x_suave, As_req_sup_x, 0, color='#b91c1c', alpha=0.15)
ax3.fill_between(x_suave, -As_req_inf_x, 0, color='#1d4ed8', alpha=0.15)
ax3.plot(x_suave, As_req_sup_x, color='#b91c1c', lw=2.2)
ax3.plot(x_suave, -As_req_inf_x, color='#1d4ed8', lw=2.2)

ax3.axhline(As_min_sup, color='#334155', ls='--', lw=1.3)
ax3.axhline(-As_min_inf, color='#475569', ls='--', lw=1.3)
ax3.axhline(0, color='black', lw=1.2)
ax3.axvline(0, color='#64748b', ls='--', lw=1.0)
ax3.axvline(L_n, color='#64748b', ls='--', lw=1.0)

ax3.text(0.08, As_req_izq_sup + 0.45, f"{As_req_izq_sup:.2f} cm²", color='#b91c1c', fontweight='bold', fontsize=8.0)
ax3.text(L_n / 2.0, As_req_cen_sup + 0.45, f"{As_req_cen_sup:.2f} cm²", color='#b91c1c', fontweight='bold', fontsize=8.0, ha='center')
ax3.text(L_n - 0.08, As_req_der_sup + 0.45, f"{As_req_der_sup:.2f} cm²", color='#b91c1c', fontweight='bold', fontsize=8.0, ha='right')

ax3.text(0.08, -As_req_izq_inf - 0.45, f"{As_req_izq_inf:.2f} cm²", color='#1d4ed8', fontweight='bold', fontsize=8.0, va='top')
ax3.text(L_n / 2.0, -As_req_cen_inf - 0.45, f"{As_req_cen_inf:.2f} cm²", color='#1d4ed8', fontweight='bold', fontsize=8.0, ha='center', va='top')
ax3.text(L_n - 0.08, -As_req_der_inf - 0.45, f"{As_req_der_inf:.2f} cm²", color='#1d4ed8', fontweight='bold', fontsize=8.0, ha='right', va='top')

ax3.text(0.22 * L_n, As_min_sup + 0.15, f"{As_min_sup:.2f} cm²", color='#334155', fontweight='bold', fontsize=7.5, va='bottom')
ax3.text(0.22 * L_n, -As_min_inf - 0.20, f"{As_min_inf:.2f} cm²", color='#334155', fontweight='bold', fontsize=7.5, va='top')

ax3.set_title("Figura 3 – Acero Longitudinal Requerido", fontsize=9.5, fontweight='bold', pad=10)
ax3.set_xlabel("x (m)", fontsize=8.5)
ax3.set_ylabel("Área de Acero (cm²)", fontsize=8.5)
ax3.grid(True, ls=':', alpha=0.6)
ax3.set_xlim(0, L_n)

y_max_f3 = max(np.max(As_req_sup_x), As_req_izq_sup, As_req_der_sup, As_min_sup) * 1.30 + 1.5
y_min_f3 = -max(np.max(As_req_inf_x), As_req_cen_inf, As_min_inf) * 1.30 - 1.5
ax3.set_ylim(y_min_f3, y_max_f3)
fig3.tight_layout()
fig3.savefig(ruta_salida('03_acero_requerido.png'), dpi=300, bbox_inches='tight')
plt.close(fig3)
print("   [+] Figura 3 guardada: 03_acero_requerido.png")

# --- FIGURA 4: Demanda Envolvente vs Capacidad Resistente a Flexión ---
fig4, ax4 = plt.subplots(figsize=(9.8, 4.0))

phiMn_cap_sup_x = np.full_like(x_suave, phiMn_cont_sup)
phiMn_cap_inf_x = np.full_like(x_suave, phiMn_cont_inf)

# 1. Bastones superiores izquierdos (1 o 2 escalones)
if grupos_sup_izq:
    cap_izq_s = np.full_like(x_suave, phiMn_cont_sup)
    for g in grupos_sup_izq:
        if g['corte_final'] > 0:
            L_ds_k = g['Ld_cm'] / 100.0
            d_phi_k = g['phiMn_acum'] - g['phiMn_base']
            dev_k = np.clip((g['corte_final'] - x_suave) / max(L_ds_k, 1e-4), 0.0, 1.0)
            cap_izq_s += d_phi_k * dev_k
    phiMn_cap_sup_x = np.maximum(phiMn_cap_sup_x, cap_izq_s)

# 2. Bastones superiores derechos (1 o 2 escalones)
if grupos_sup_der:
    cap_der_s = np.full_like(x_suave, phiMn_cont_sup)
    for g in grupos_sup_der:
        if g['corte_final'] > 0:
            L_ds_k = g['Ld_cm'] / 100.0
            d_phi_k = g['phiMn_acum'] - g['phiMn_base']
            x_ini_k = L_n - g['corte_final']
            dev_k = np.clip((x_suave - x_ini_k) / max(L_ds_k, 1e-4), 0.0, 1.0)
            cap_der_s += d_phi_k * dev_k
    phiMn_cap_sup_x = np.maximum(phiMn_cap_sup_x, cap_der_s)

# 3. Balancín inferior centro y bastones inferiores en apoyos (1 o 2 escalones)
if As_inf_ad_cen > 0 and longitud_balancin_final > 0:
    L_di = Ld_inf_cen / 100.0
    delta_phi_inf = phiMn_inf_cen - phiMn_cont_inf
    x_bal_ini = corte_final_bal_izq
    x_bal_fin = L_n - corte_final_bal_der
    dev_bal_izq = np.clip((x_suave - x_bal_ini) / max(L_di, 1e-4), 0.0, 1.0)
    dev_bal_der = np.clip((x_bal_fin - x_suave) / max(L_di, 1e-4), 0.0, 1.0)
    factor_bal = np.minimum(dev_bal_izq, dev_bal_der)
    mask_bal = (x_suave >= x_bal_ini) & (x_suave <= x_bal_fin)
    phiMn_cap_inf_x[mask_bal] = phiMn_cont_inf + delta_phi_inf * factor_bal[mask_bal]

if grupos_inf_izq:
    cap_izq_i = np.full_like(x_suave, phiMn_cont_inf)
    for g in grupos_inf_izq:
        if g['corte_final'] > 0:
            L_di_k = g['Ld_cm'] / 100.0
            d_phi_k = g['phiMn_acum'] - g['phiMn_base']
            dev_k = np.clip((g['corte_final'] - x_suave) / max(L_di_k, 1e-4), 0.0, 1.0)
            cap_izq_i += d_phi_k * dev_k
    phiMn_cap_inf_x = np.maximum(phiMn_cap_inf_x, cap_izq_i)

if grupos_inf_der:
    cap_der_i = np.full_like(x_suave, phiMn_cont_inf)
    for g in grupos_inf_der:
        if g['corte_final'] > 0:
            L_di_k = g['Ld_cm'] / 100.0
            d_phi_k = g['phiMn_acum'] - g['phiMn_base']
            x_ini_k = L_n - g['corte_final']
            dev_k = np.clip((x_suave - x_ini_k) / max(L_di_k, 1e-4), 0.0, 1.0)
            cap_der_i += d_phi_k * dev_k
    phiMn_cap_inf_x = np.maximum(phiMn_cap_inf_x, cap_der_i)

# Relleno sólido limpio de demanda desde y=0 (colores idénticos a Figuras 1, 2 y 3)
ax4.fill_between(x_suave, abs(M_diseno_neg_sup), 0, color='#b91c1c', alpha=0.15)
ax4.fill_between(x_suave, -abs(M_diseno_pos_inf), 0, color='#1d4ed8', alpha=0.15)

# Curvas de Demanda Mu (colores idénticos a Figuras 1, 2 y 3)
ax4.plot(x_suave, abs(M_diseno_neg_sup), color='#b91c1c', lw=2.2)
ax4.plot(x_suave, -abs(M_diseno_pos_inf), color='#1d4ed8', lw=2.2)

# Envolventes de Capacidad Escalonadas phiMn con pendientes Ld (trazado más fino y elegante)
ax4.plot(x_suave, phiMn_cap_sup_x, color='#7f1d1d', ls='--', lw=1.15)
ax4.plot(x_suave, -phiMn_cap_inf_x, color='#1e3a8a', ls='--', lw=1.15)

ax4.axhline(0, color='black', lw=1.2)
ax4.axvline(0, color='#64748b', ls='--', lw=1.0)
ax4.axvline(L_n, color='#64748b', ls='--', lw=1.0)

# Valores numéricos puros de capacidad phiMn con fondo blanco protector
ax4.text(0.08, phiMn_sup_izq + 0.8, f"{phiMn_sup_izq:.2f}", color='#991b1b', fontweight='bold', fontsize=8.0, ha='left', va='bottom')
ax4.text(L_n / 2.0, phiMn_cont_sup + 0.8, f"{phiMn_cont_sup:.2f}", color='#991b1b', fontweight='bold', fontsize=8.0, ha='center', va='bottom')
ax4.text(L_n - 0.08, phiMn_sup_der + 0.8, f"{phiMn_sup_der:.2f}", color='#991b1b', fontweight='bold', fontsize=8.0, ha='right', va='bottom')

ax4.text(0.08, -phiMn_inf_izq - 0.8, f"{phiMn_inf_izq:.2f}", color='#1e40af', fontweight='bold', fontsize=8.0, ha='left', va='top')
ax4.text(L_n / 2.0, -phiMn_inf_cen - 0.8, f"{phiMn_inf_cen:.2f}", color='#1e40af', fontweight='bold', fontsize=8.0, ha='center', va='top')
ax4.text(L_n - 0.08, -phiMn_inf_der - 0.8, f"{phiMn_inf_der:.2f}", color='#1e40af', fontweight='bold', fontsize=8.0, ha='right', va='top')

ax4.set_title("Figura 4 – Demanda vs. Capacidad a Flexión", fontsize=9.5, fontweight='bold', pad=10)
ax4.set_xlabel("x (m)", fontsize=8.5)
ax4.set_ylabel("Momento Flector (tonf-m)", fontsize=8.5)
ax4.grid(True, ls=':', alpha=0.6)
ax4.set_xlim(0, L_n)

y_max_f4 = max(np.max(phiMn_cap_sup_x), np.max(abs(M_diseno_neg_sup))) * 1.25 + 2.0
y_min_f4 = -max(np.max(phiMn_cap_inf_x), np.max(abs(M_diseno_pos_inf))) * 1.25 - 2.0
ax4.set_ylim(y_min_f4, y_max_f4)
fig4.tight_layout()
fig4.savefig(ruta_salida('04_demanda_capacidad_flexion.png'), dpi=300, bbox_inches='tight')
plt.close(fig4)
print("   [+] Figura 4 guardada: 04_demanda_capacidad_flexion.png")

# --- FIGURA 5: Fuerza Cortante de Análisis ---
fig5, ax5 = plt.subplots(figsize=(9.8, 4.4))
ax5.fill_between(x_suave, Vmax_s, 0, color='#059669', alpha=0.15)
ax5.fill_between(x_suave, Vmin_s, 0, color='#2563eb', alpha=0.15)
ax5.plot(x_suave, Vmax_s, color='#059669', lw=2.2, label='Vmax')
ax5.plot(x_suave, Vmin_s, color='#2563eb', lw=2.2, label='Vmin')
ax5.axhline(phi_Vc, color='#d97706', ls='--', lw=1.3, label=r'$\pm\phi V_c$')
ax5.axhline(-phi_Vc, color='#d97706', ls='--', lw=1.3)
ax5.axhline(0, color='black', lw=1.2)
ax5.axvline(0, color='#64748b', ls='--', lw=1.0)
ax5.axvline(L_n, color='#64748b', ls='--', lw=1.0)

d_m = d_corte / 100.0
Vu_d_izq = abs(np.interp(d_m, x_suave, Vmin_s))
Vu_d_der = abs(np.interp(L_n - d_m, x_suave, Vmax_s))

ax5.plot([d_m], [-Vu_d_izq], 'ro', markersize=6.0)
ax5.text(d_m + 0.10, -Vu_d_izq, rf"$V_{{u(d)}} = {Vu_d_izq:.2f}$", color='red', fontweight='bold', fontsize=8.2, va='center')

ax5.plot([L_n - d_m], [Vu_d_der], 'ro', markersize=6.0)
ax5.text(L_n - d_m - 0.10, Vu_d_der, rf"$V_{{u(d)}} = {Vu_d_der:.2f}$", color='red', fontweight='bold', fontsize=8.2, ha='right', va='center')

ax5.set_title("Figura 5 – Fuerzas Cortantes", fontsize=9.5, fontweight='bold', pad=10)
ax5.set_xlabel("x (m)", fontsize=8.5)
ax5.set_ylabel("Fuerza Cortante (tonf)", fontsize=8.5)
ax5.legend(loc='upper center', bbox_to_anchor=(0.5, -0.16), ncol=3, fontsize=8.0, frameon=False)
ax5.grid(True, ls=':', alpha=0.6)
ax5.set_xlim(0, L_n)

y_lim_v = max(np.max(np.abs(Vmax_s)), np.max(np.abs(Vmin_s)), phi_Vc) * 1.25 + 2.0
ax5.set_ylim(-y_lim_v, y_lim_v)
fig5.savefig(ruta_salida('05_cortante_analisis.png'), dpi=300, bbox_inches='tight')
plt.close(fig5)
print("   [+] Figura 5 guardada: 05_cortante_analisis.png")

Vs_conf = (Av_est * fy * d_corte) / (So_t * 1000.0)
phi_Vn_conf = phi_v * (Vc + Vs_conf)
Vs_nc = (Av_est * fy * d_corte) / (Snc_t * 1000.0)
phi_Vn_noconf = phi_v * (Vc + Vs_nc)

# --- FIGURA 6: Cortante por Capacidad vs Resistencia phi*Vn ---
fig6, ax6 = plt.subplots(figsize=(9.8, 4.4))

x_cap_V = [0, Lo_m, Lo_m, L_n - Lo_m, L_n - Lo_m, L_n]
y_cap_V_pos = [phi_Vn_conf, phi_Vn_conf, phi_Vn_noconf, phi_Vn_noconf, phi_Vn_conf, phi_Vn_conf]
y_cap_V_neg = [-y for y in y_cap_V_pos]

ax6.fill_between(x_cap_V, y_cap_V_pos, y_cap_V_neg, color='#047857', alpha=0.08)
ax6.plot(x_cap_V, y_cap_V_pos, color='#047857', lw=1.7, label=r'$\pm\phi V_n$')
ax6.plot(x_cap_V, y_cap_V_neg, color='#047857', lw=1.7)

ax6.axhline(phi_Vc, color='#d97706', ls=':', lw=1.6, label=r'$\pm\phi V_c$')
ax6.axhline(-phi_Vc, color='#d97706', ls=':', lw=1.6)

ax6.plot([0, L_n], [Vei, -Ved], color='#b45309', lw=1.8, ls='-.', label=r'$V_e$')
ax6.plot([0, L_n], [-Vei, Ved], color='#b45309', lw=1.8, ls='-.')

ax6.plot(x_suave, Vmax_s, color='#475569', lw=1.2, ls='--', label=r'$V_u$')
ax6.plot(x_suave, Vmin_s, color='#475569', lw=1.2, ls='--')

ax6.axhline(0, color='black', lw=1.2)
ax6.axvline(0, color='#64748b', ls='--', lw=1.0)
ax6.axvline(L_n, color='#64748b', ls='--', lw=1.0)

# Valores numéricos puros de phi_Vn sin símbolos ni unidades
ax6.text(Lo_m / 2.0, phi_Vn_conf + 1.2, f"{phi_Vn_conf:.2f}", color='#047857', fontweight='bold', fontsize=7.8, ha='center')
ax6.text(L_n / 2.0, phi_Vn_noconf + 1.2, f"{phi_Vn_noconf:.2f}", color='#047857', fontweight='bold', fontsize=7.8, ha='center')
ax6.text(L_n - Lo_m / 2.0, phi_Vn_conf + 1.2, f"{phi_Vn_conf:.2f}", color='#047857', fontweight='bold', fontsize=7.8, ha='center')

ax6.text(Lo_m / 2.0, -phi_Vn_conf - 1.2, f"{-phi_Vn_conf:.2f}", color='#047857', fontweight='bold', fontsize=7.8, ha='center', va='top')
ax6.text(L_n / 2.0, -phi_Vn_noconf - 1.2, f"{-phi_Vn_noconf:.2f}", color='#047857', fontweight='bold', fontsize=7.8, ha='center', va='top')
ax6.text(L_n - Lo_m / 2.0, -phi_Vn_conf - 1.2, f"{-phi_Vn_conf:.2f}", color='#047857', fontweight='bold', fontsize=7.8, ha='center', va='top')

ax6.set_title("Figura 6 – Cortante de Diseño y Capacidad", fontsize=9.5, fontweight='bold', pad=10)
ax6.set_xlabel("x (m)", fontsize=8.5)
ax6.set_ylabel("Fuerza Cortante (tonf)", fontsize=8.5)
ax6.legend(loc='upper center', bbox_to_anchor=(0.5, -0.16), ncol=4, fontsize=8.0, frameon=False)
ax6.grid(True, ls=':', alpha=0.6)
ax6.set_xlim(0, L_n)

y_lim_f6 = max(phi_Vn_conf, Vei, Ved, np.max(np.abs(Vmax_s))) * 1.22 + 2.0
ax6.set_ylim(-y_lim_f6, y_lim_f6)
fig6.savefig(ruta_salida('06_cortante_capacidad.png'), dpi=300, bbox_inches='tight')
plt.close(fig6)
print("   [+] Figura 6 guardada: 06_cortante_capacidad.png")

# --- FIGURA 7: Detalle Constructivo de Armadura a Flexión (Estándar Estructural Profesional) ---
fig7 = plt.figure(figsize=(13.0, 5.50))
gs7 = fig7.add_gridspec(2, 3, height_ratios=[0.80, 1.0], hspace=0.32, wspace=0.30)

ax7_elev = fig7.add_subplot(gs7[0, :])
ax_sec1 = fig7.add_subplot(gs7[1, 0])
ax_sec2 = fig7.add_subplot(gs7[1, 1])
ax_sec3 = fig7.add_subplot(gs7[1, 2])

# Subgráfico Superior: Alzado Longitudinal (escala vertical y estilo de cotas 100% idénticos a Figura 9)
h_vis = 1.50
col_h_ext = 0.58

# Tramo de viga coloreado con concreto limpio y columnas rectangulares a los extremos
ax7_elev.add_patch(patches.Rectangle((0, 0), L_n, h_vis, fill=True, color='#e2e8f0', ec='#1e293b', lw=1.5, zorder=1))
ax7_elev.add_patch(patches.Rectangle((-w_col_izq, -col_h_ext), w_col_izq, h_vis + 2*col_h_ext, fill=True, color='#f1f5f9', ec='#334155', lw=1.3, zorder=0))
ax7_elev.add_patch(patches.Rectangle((L_n, -col_h_ext), w_col_der, h_vis + 2*col_h_ext, fill=True, color='#f1f5f9', ec='#334155', lw=1.3, zorder=0))

# Disposición vertical de barras idéntica a Figura 9
y_csup7 = 1.38   # Barra continua superior
dy_bar7 = 0.11   # Separación vertical entre filas de bastones en elevación
y_bast7 = y_csup7 - dy_bar7
y_cinf7 = 0.12   # Barra continua inferior
y_bal7  = y_cinf7 + dy_bar7

# Condición de anclaje en extremos según tipo_tramo_viga (idéntico al plano AutoCAD)
tt_viga = str(tipo_tramo_viga).lower().strip()
if tt_viga in ('1', 'inicial'):
    gancho_izq_fig, gancho_der_fig = True, False
elif tt_viga in ('2', 'central', 'intermedio', 'interior'):
    gancho_izq_fig, gancho_der_fig = False, False
elif tt_viga in ('3', 'final'):
    gancho_izq_fig, gancho_der_fig = False, True
else:
    gancho_izq_fig, gancho_der_fig = True, True

x_anch_izq7 = (-w_col_izq + 0.05) if gancho_izq_fig else (-w_col_izq)
x_anch_der7 = (L_n + w_col_der - 0.05) if gancho_der_fig else (L_n + w_col_der)

# Separación horizontal reducida en 45% (0.08 * 0.55 = 0.044 m) y puntas de gancho alineadas
dx_hk7 = 0.044
y_tip_sup7 = y_csup7 - 0.52
y_tip_inf7 = y_cinf7 + 0.45

def dibujar_bastones_apoyo_elev(ax, grupos, lado, es_superior, y_cota_ext, witness_dy, dibujar_guias=False):
    """Dibuja 1 o 2 escalones de bastones en apoyos con ganchos a 90° concéntricos y cotas encadenadas."""
    activos = [g for g in grupos if g['corte_final'] > 0]
    if not activos:
        return
    col_bar = '#dc2626' if es_superior else '#2563eb'
    col_txt = '#b91c1c' if es_superior else '#1d4ed8'
    tiene_gancho = gancho_izq_fig if lado == 'izq' else gancho_der_fig
    x_anch_base = x_anch_izq7 if lado == 'izq' else x_anch_der7
    y_tip = y_tip_sup7 if es_superior else y_tip_inf7

    for k, g in enumerate(activos):
        L_fin = g['corte_final']
        y_b = (y_csup7 - (k + 1) * dy_bar7) if es_superior else (y_cinf7 + (k + 1) * dy_bar7)
        if tiene_gancho:
            x_anch_k = (x_anch_base + (k + 1) * dx_hk7) if lado == 'izq' else (x_anch_base - (k + 1) * dx_hk7)
        else:
            x_anch_k = x_anch_base

        if lado == 'izq':
            x_fin = L_fin
            xs_b = [x_anch_k, x_anch_k, x_fin] if tiene_gancho else [x_anch_k, x_fin]
            ys_b = [y_tip, y_b, y_b] if tiene_gancho else [y_b, y_b]
        else:
            x_fin = L_n - L_fin
            xs_b = [x_fin, x_anch_k, x_anch_k] if tiene_gancho else [x_fin, x_anch_k]
            ys_b = [y_b, y_b, y_tip] if tiene_gancho else [y_b, y_b]

        ax.plot(xs_b, ys_b, color=col_bar, lw=2.0, solid_capstyle='round', zorder=3)
        if dibujar_guias:
            ax.axvline(x_fin, color='#64748b', ls=':', lw=1.1, alpha=0.7)

    pos_cota = 'arriba' if es_superior else 'abajo'
    va_txt = 'top' if es_superior else 'bottom'

    if len(activos) == 1:
        g0 = activos[0]
        L1 = g0['corte_final']
        y_b0 = (y_csup7 - dy_bar7) if es_superior else (y_cinf7 + dy_bar7)
        y_t0 = (y_b0 - 0.08) if es_superior else (y_b0 + 0.08)
        if lado == 'izq':
            ax.text(L1 / 2.0, y_t0, g0['txt'], ha='center', va=va_txt,
                    fontsize=7.4, fontweight='bold', color=col_txt, zorder=5)
            dibujar_cota_profesional(ax, 0, L1, y_cota_ext,
                                     f"{L1:.2f} m", pos=pos_cota, offset=0.08, witness_dy=witness_dy)
        else:
            ax.text(L_n - L1 / 2.0, y_t0, g0['txt'], ha='center', va=va_txt,
                    fontsize=7.4, fontweight='bold', color=col_txt, zorder=5)
            dibujar_cota_profesional(ax, L_n - L1, L_n, y_cota_ext,
                                     f"{L1:.2f} m", pos=pos_cota, offset=0.08, witness_dy=witness_dy)
    else:
        g0, g1 = activos[0], activos[1]
        L1, L2 = g0['corte_final'], g1['corte_final']
        dL = max(0.0, L1 - L2)
        y_b0 = (y_csup7 - dy_bar7) if es_superior else (y_cinf7 + dy_bar7)
        y_b1 = (y_csup7 - 2.0 * dy_bar7) if es_superior else (y_cinf7 + 2.0 * dy_bar7)
        y_t0 = (y_b0 - 0.065) if es_superior else (y_b0 + 0.065)
        y_t1 = (y_b1 - 0.065) if es_superior else (y_b1 + 0.065)

        if lado == 'izq':
            x_txt_0 = L2 + dL / 2.0
            x_txt_1 = min(L2 / 2.0, max(0.22, x_txt_0 - 0.42))
            ax.text(x_txt_1, y_t1, g1['txt'], ha='center', va=va_txt,
                    fontsize=7.1, fontweight='bold', color=col_txt, zorder=5)
            ax.text(x_txt_0, y_t0, g0['txt'], ha='center', va=va_txt,
                    fontsize=7.1, fontweight='bold', color=col_txt, zorder=5)
            dibujar_cota_profesional(ax, 0, L2, y_cota_ext,
                                     f"{L2:.2f} m", pos=pos_cota, offset=0.08, witness_dy=witness_dy)
            if dL > 0.02:
                dibujar_cota_profesional(ax, L2, L1, y_cota_ext,
                                         f"{dL:.2f} m", pos=pos_cota, offset=0.08, witness_dy=witness_dy)
        else:
            x_txt_0 = L_n - (L2 + dL / 2.0)
            x_txt_1 = L_n - min(L2 / 2.0, max(0.22, (L2 + dL / 2.0) - 0.42))
            ax.text(x_txt_1, y_t1, g1['txt'], ha='center', va=va_txt,
                    fontsize=7.1, fontweight='bold', color=col_txt, zorder=5)
            ax.text(x_txt_0, y_t0, g0['txt'], ha='center', va=va_txt,
                    fontsize=7.1, fontweight='bold', color=col_txt, zorder=5)
            if dL > 0.02:
                dibujar_cota_profesional(ax, L_n - L1, L_n - L2, y_cota_ext,
                                         f"{dL:.2f} m", pos=pos_cota, offset=0.08, witness_dy=witness_dy)
            dibujar_cota_profesional(ax, L_n - L2, L_n, y_cota_ext,
                                     f"{L2:.2f} m", pos=pos_cota, offset=0.08, witness_dy=witness_dy)

# 1 y 2. Bastones Superiores Izquierdo y Derecho (1 o 2 escalones)
dibujar_bastones_apoyo_elev(ax7_elev, grupos_sup_izq, 'izq', True, h_vis + 0.35, 0.20, dibujar_guias=False)
dibujar_bastones_apoyo_elev(ax7_elev, grupos_sup_der, 'der', True, h_vis + 0.35, 0.20, dibujar_guias=False)

# 3. Acero Continuo Superior (mismo grosor que bastón = 2.0)
xs_csup7 = ([x_anch_izq7, x_anch_izq7] if gancho_izq_fig else [x_anch_izq7]) + \
           ([x_anch_der7, x_anch_der7] if gancho_der_fig else [x_anch_der7])
ys_csup7 = ([y_tip_sup7, y_csup7] if gancho_izq_fig else [y_csup7]) + \
           ([y_csup7, y_tip_sup7] if gancho_der_fig else [y_csup7])
ax7_elev.plot(xs_csup7, ys_csup7, color='#0f172a', lw=2.0, solid_capstyle='round', zorder=4)
ax7_elev.text(L_n / 2.0, h_vis + 0.06, f"{txt_sup_cont}",
              ha='center', va='bottom', fontsize=8.2, fontweight='bold', color='#0f172a', zorder=5)

# 4. Balancín Inferior Centro y Bastones Inferiores en Apoyos (color azul de momento positivo)
tiene_balancin_f7 = (As_inf_ad_cen > 0 and longitud_balancin_final > 0)
tiene_baston_inf_f7 = (As_inf_ad_izq > 0 and corte_final_inf_izq > 0) or (As_inf_ad_der > 0 and corte_final_inf_der > 0)
tiene_adic_inf_f7 = tiene_balancin_f7 or tiene_baston_inf_f7

if tiene_balancin_f7:
    x_bal_ini = corte_final_bal_izq
    x_bal_fin = L_n - corte_final_bal_der
    ax7_elev.plot([x_bal_ini, x_bal_fin], [y_bal7, y_bal7],
                  color='#2563eb', lw=2.0, solid_capstyle='round', zorder=3)
    ax7_elev.text((x_bal_ini + x_bal_fin) / 2.0, y_bal7 + 0.08, f"{txt_inf_ad_cen}",
                  ha='center', va='bottom', fontsize=7.4, fontweight='bold', color='#1d4ed8', zorder=5)
    
    # Cotas inferiores fraccionadas bajo la viga con patas cortas consistentes con Fig 9
    y_cota_bal = -0.40
    if x_bal_ini > 0.15:
        dibujar_cota_profesional(ax7_elev, 0, x_bal_ini, y_cota_bal,
                                 f"{x_bal_ini:.2f} m", pos='abajo', offset=0.08, witness_dy=0.18)
    dibujar_cota_profesional(ax7_elev, x_bal_ini, x_bal_fin, y_cota_bal,
                             f"{longitud_balancin_final:.2f} m", pos='abajo', offset=0.08, witness_dy=0.18)
    if (L_n - x_bal_fin) > 0.15:
        dibujar_cota_profesional(ax7_elev, x_bal_fin, L_n, y_cota_bal,
                                 f"{L_n - x_bal_fin:.2f} m", pos='abajo', offset=0.08, witness_dy=0.18)

dibujar_bastones_apoyo_elev(ax7_elev, grupos_inf_izq, 'izq', False, -0.40, 0.18, dibujar_guias=False)
dibujar_bastones_apoyo_elev(ax7_elev, grupos_inf_der, 'der', False, -0.40, 0.18, dibujar_guias=False)

# 5. Acero Continuo Inferior (mismo grosor que bastón = 2.0)
xs_cinf7 = ([x_anch_izq7, x_anch_izq7] if gancho_izq_fig else [x_anch_izq7]) + \
           ([x_anch_der7, x_anch_der7] if gancho_der_fig else [x_anch_der7])
ys_cinf7 = ([y_tip_inf7, y_cinf7] if gancho_izq_fig else [y_cinf7]) + \
           ([y_cinf7, y_tip_inf7] if gancho_der_fig else [y_cinf7])
ax7_elev.plot(xs_cinf7, ys_cinf7, color='#0f172a', lw=2.0, solid_capstyle='round', zorder=4)
ax7_elev.text(L_n / 2.0, -0.20, f"{txt_inf_cont}",
              ha='center', va='center', fontsize=8.2, fontweight='bold', color='#0f172a', zorder=5)

# Fila inferior de cotas (columna izq - luz libre - columna der) con espaciado limpio y patas cortas
y_cota_span = -1.06 if tiene_adic_inf_f7 else -0.74
dibujar_cota_profesional(ax7_elev, -w_col_izq, 0, y_cota_span, f"{w_col_izq:.2f} m", pos='abajo', offset=0.08, witness_dy=0.20)
dibujar_cota_profesional(ax7_elev, 0, L_n, y_cota_span, f"{L_n:.2f} m", pos='abajo', offset=0.08, witness_dy=0.20)
dibujar_cota_profesional(ax7_elev, L_n, L_n + w_col_der, y_cota_span, f"{w_col_der:.2f} m", pos='abajo', offset=0.08, witness_dy=0.20)

ax7_elev.set_xlim(-w_col_izq - 0.25, L_n + w_col_der + 0.25)
ax7_elev.set_ylim(-1.38 if tiene_adic_inf_f7 else -1.04, 2.35)
ax7_elev.set_title("Figura 7 – Detalle de Refuerzo Longitudinal",
                   fontsize=10.0, fontweight='bold', pad=10)
ax7_elev.axis('off')

# Subgráficos Inferiores: Cortes Transversales 1-1, 2-2, 3-3 (varillas apoyadas directamente en la cara interna del estribo)
def dibujar_corte_transversal_profesional(ax, titulo, txt_sup, txt_inf, cant_sup, cant_inf, tiene_piel=True):
    ax.set_aspect('equal')
    # Cuerpo de concreto con fondo limpio y contorno oscuro
    ax.add_patch(patches.Rectangle((0, 0), b, h, fill=True, color='#f8fafc', ec='#1e293b', lw=1.5))
    
    # Cotas exteriores limpias sin prefijos 'b =' ni 'h ='
    dibujar_cota_profesional(ax, 0, b, -5.5, f"{b:.0f} cm", pos='abajo', offset=1.6, witness_dy=1.8)
    dibujar_cota_v(ax, -5.5, 0, h, f"{h:.0f} cm", pos='izq', offset=1.8, witness_dx=1.8)
    
    # Estribo cerrado con recubrimiento libre limpio y esquinas redondeadas concéntricas a las barras
    rec_clear = 3.5  # cm
    r_bar = 1.22     # cm radio visual de barra longitudinal
    r_piel = 0.85    # cm radio visual de barra de piel
    pad_est = 0.42   # espesor visual de línea para que el borde de las barras apoye exactamente sin montar el estribo
    
    xs1, xs2 = rec_clear, b - rec_clear
    ys1, ys2 = rec_clear, h - rec_clear
    
    rect_est = patches.FancyBboxPatch(
        (xs1, ys1), xs2 - xs1, ys2 - ys1,
        boxstyle=f"round,pad=0.0,rounding_size={r_bar + pad_est:.2f}",
        fill=False, edgecolor='#047857', lw=2.0, zorder=3
    )
    ax.add_patch(rect_est)
    
    # Varillas longitudinales apoyadas exactamente contra la cara interna y esquinas del estribo
    xc_left = xs1 + pad_est + r_bar
    xc_right = xs2 - pad_est - r_bar
    yc_top = ys2 - pad_est - r_bar
    yc_bot = ys1 + pad_est + r_bar
    
    # Ganchos sísmicos a 135° en la esquina superior izquierda (por detrás de la barra esquina)
    L_hk = 3.6
    ax.plot([xc_left - 0.5, xc_left - 0.5 + L_hk], [yc_top - 0.9, yc_top - 0.9 - L_hk],
            color='#047857', lw=1.7, solid_capstyle='round', zorder=2)
    ax.plot([xc_left + 0.9, xc_left + 0.9 + L_hk], [yc_top + 0.5, yc_top + 0.5 - L_hk],
            color='#047857', lw=1.7, solid_capstyle='round', zorder=2)
    
    # Varillas superiores (rojo compatible con momento negativo superior)
    xs_sup = np.linspace(xc_left, xc_right, cant_sup)
    for x in xs_sup:
        ax.add_patch(patches.Circle((x, yc_top), r_bar, color='#dc2626', ec='#0f172a', lw=0.75, zorder=5))
        
    # Varillas inferiores (azul compatible con momento positivo inferior)
    xs_inf = np.linspace(xc_left, xc_right, cant_inf)
    for x in xs_inf:
        ax.add_patch(patches.Circle((x, yc_bot), r_bar, color='#2563eb', ec='#0f172a', lw=0.75, zorder=5))
        
    # Armadura de piel por torsión apoyada directamente en las ramas verticales del estribo
    if tiene_piel and txt_piel != "-":
        ys_piel = np.linspace(yc_bot + 8.5, yc_top - 8.5, 3)
        x_piel_izq = xs1 + pad_est + r_piel
        x_piel_der = xs2 - pad_est - r_piel
        for yp in ys_piel:
            ax.add_patch(patches.Circle((x_piel_izq, yp), r_piel, color='#047857', ec='#0f172a', lw=0.65, zorder=5))
            ax.add_patch(patches.Circle((x_piel_der, yp), r_piel, color='#047857', ec='#0f172a', lw=0.65, zorder=5))
    
    # Anotaciones con flechas directas (SIN flecha de estribo)
    ax.annotate(f"{txt_sup}",
                xy=(xs_sup[-1], yc_top), xytext=(b + 3.8, yc_top),
                ha='left', va='center', fontsize=7.8, fontweight='bold', color='#b91c1c',
                arrowprops=dict(arrowstyle='->', color='#b91c1c', lw=1.0))
    
    if tiene_piel and txt_piel != "-":
        ax.annotate(f"{txt_piel}/cara",
                    xy=(xs2 - pad_est - r_piel, ys_piel[1]), xytext=(b + 3.8, ys_piel[1]),
                    ha='left', va='center', fontsize=7.4, fontweight='bold', color='#047857',
                    arrowprops=dict(arrowstyle='->', color='#047857', lw=1.0))
        
    ax.annotate(f"{txt_inf}",
                xy=(xs_inf[-1], yc_bot), xytext=(b + 3.8, yc_bot),
                ha='left', va='center', fontsize=7.8, fontweight='bold', color='#1d4ed8',
                arrowprops=dict(arrowstyle='->', color='#1d4ed8', lw=1.0))
    
    # Titulo perfectamente centrado respecto al ancho b de la seccion
    ax.text(b / 2.0, h + 4.2, titulo, ha='center', va='bottom', fontsize=9.0, fontweight='bold', color='#0f172a')
    ax.set_xlim(-9.0, b + 28.0)
    ax.set_ylim(-9.0, h + 8.5)
    ax.axis('off')

txt_c1_sup = f"{txt_sup_cont} + {txt_sup_ad_izq}" if (As_sup_ad_izq > 0 and corte_final_sup_izq > 0) else txt_sup_cont
txt_c1_inf = f"{txt_inf_cont} + {txt_inf_ad_izq}" if (As_inf_ad_izq > 0 and corte_final_inf_izq > 0) else txt_inf_cont

txt_c2_sup = txt_sup_cont
txt_c2_inf = f"{txt_inf_cont} + {txt_inf_ad_cen}" if (As_inf_ad_cen > 0 and longitud_balancin_final > 0) else txt_inf_cont

txt_c3_sup = f"{txt_sup_cont} + {txt_sup_ad_der}" if (As_sup_ad_der > 0 and corte_final_sup_der > 0) else txt_sup_cont
txt_c3_inf = f"{txt_inf_cont} + {txt_inf_ad_der}" if (As_inf_ad_der > 0 and corte_final_inf_der > 0) else txt_inf_cont

cant_c1_sup = sum(c for c, d in ARMADURA_INSTALADA_CONFIG['sup_cont']) + (sum(
    c for c, d in ARMADURA_INSTALADA_CONFIG['sup_adic_izq']) if (As_sup_ad_izq > 0 and corte_final_sup_izq > 0) else 0)
cant_c1_inf = sum(c for c, d in ARMADURA_INSTALADA_CONFIG['inf_cont']) + (sum(
    c for c, d in ARMADURA_INSTALADA_CONFIG['inf_adic_izq']) if (As_inf_ad_izq > 0 and corte_final_inf_izq > 0) else 0)

cant_c2_sup = sum(c for c, d in ARMADURA_INSTALADA_CONFIG['sup_cont'])
cant_c2_inf = sum(c for c, d in ARMADURA_INSTALADA_CONFIG['inf_cont']) + (sum(
    c for c, d in ARMADURA_INSTALADA_CONFIG['inf_adic_cen']) if (As_inf_ad_cen > 0 and longitud_balancin_final > 0) else 0)

cant_c3_sup = sum(c for c, d in ARMADURA_INSTALADA_CONFIG['sup_cont']) + (sum(
    c for c, d in ARMADURA_INSTALADA_CONFIG['sup_adic_der']) if (As_sup_ad_der > 0 and corte_final_sup_der > 0) else 0)
cant_c3_inf = sum(c for c, d in ARMADURA_INSTALADA_CONFIG['inf_cont']) + (sum(
    c for c, d in ARMADURA_INSTALADA_CONFIG['inf_adic_der']) if (As_inf_ad_der > 0 and corte_final_inf_der > 0) else 0)

dibujar_corte_transversal_profesional(ax_sec1, "Corte 1-1",
                                      txt_c1_sup, txt_c1_inf, max(2, cant_c1_sup), max(2, cant_c1_inf))
dibujar_corte_transversal_profesional(ax_sec2, "Corte 2-2",
                                      txt_sup_cont, txt_c2_inf, max(2, cant_c2_sup), max(2, cant_c2_inf))
dibujar_corte_transversal_profesional(ax_sec3, "Corte 3-3",
                                      txt_c3_sup, txt_c3_inf, max(2, cant_c3_sup), max(2, cant_c3_inf))

fig7.savefig(ruta_salida('07_detalle_flexion.png'), dpi=300, bbox_inches='tight')
plt.close(fig7)
print("   [+] Figura 7 guardada: 07_detalle_flexion.png")

# --- FIGURA 8: Detalle de Refuerzo a Corte y Torsión (Consistente en escala y estilo de cotas con Fig 7 y Fig 9) ---
fig8, ax_elev_corte = plt.subplots(figsize=(12.5, 2.70))

# Alzado con escala vertical idéntica a Figuras 7 y 9 y columnas rectangulares limpias
h_vis8 = 1.50
col_ext8 = 0.58
ax_elev_corte.add_patch(patches.Rectangle((0, 0), L_n, h_vis8, fill=True, color='#e2e8f0', ec='#1e293b', lw=1.5, zorder=2))
ax_elev_corte.add_patch(patches.Rectangle((-w_col_izq, -col_ext8), w_col_izq, h_vis8 + 2*col_ext8, fill=True, color='#f1f5f9', ec='#334155', lw=1.3, zorder=1))
ax_elev_corte.add_patch(patches.Rectangle((L_n, -col_ext8), w_col_der, h_vis8 + 2*col_ext8, fill=True, color='#f1f5f9', ec='#334155', lw=1.3, zorder=1))

# Barras guía longitudinales
rec_elev8 = 0.12
y_sup_bar8 = h_vis8 - rec_elev8
y_inf_bar8 = rec_elev8
ax_elev_corte.plot([0, L_n], [y_sup_bar8, y_sup_bar8], color='#94a3b8', lw=1.2, zorder=3)
ax_elev_corte.plot([0, L_n], [y_inf_bar8, y_inf_bar8], color='#94a3b8', lw=1.2, zorder=3)

# Distribución uniforme de estribos
xs_estribos_izq = [0.05]
while True:
    sig = xs_estribos_izq[-1] + So_t / 100.0
    if sig <= Lo_m + 1e-4:
        xs_estribos_izq.append(sig)
    else:
        break

xs_estribos_der = [L_n - 0.05]
while True:
    sig = xs_estribos_der[-1] - So_t / 100.0
    if sig >= (L_n - Lo_m) - 1e-4:
        xs_estribos_der.append(sig)
    else:
        break
xs_estribos_der.reverse()

x_fin_conf_izq = xs_estribos_izq[-1]
x_ini_conf_der = xs_estribos_der[0]
dist_cen_est = x_ini_conf_der - x_fin_conf_izq
n_esp_cen = max(1, int(round(dist_cen_est / (Snc_t / 100.0))))
s_cen_real = dist_cen_est / n_esp_cen
xs_estribos_cen = [x_fin_conf_izq + (i + 1) * s_cen_real for i in range(n_esp_cen - 1)]

# Dibujar todos los estribos en elevación con línea entrecortada verde (consistente con el plano estructural)
for xe in xs_estribos_izq:
    ax_elev_corte.plot([xe, xe], [y_inf_bar8, y_sup_bar8], color='#047857', ls='--', lw=1.4, zorder=4)
for xe in xs_estribos_cen:
    ax_elev_corte.plot([xe, xe], [y_inf_bar8, y_sup_bar8], color='#047857', ls='--', lw=1.3, zorder=4)
for xe in xs_estribos_der:
    ax_elev_corte.plot([xe, xe], [y_inf_bar8, y_sup_bar8], color='#047857', ls='--', lw=1.4, zorder=4)

# Cotas superiores con el mismo estilo exacto de Figuras 7 y 9
y_cota_est_sup = h_vis8 + 0.32
if Lo_m > 0.05:
    dibujar_cota_profesional(ax_elev_corte, 0, Lo_m, y_cota_est_sup,
                             f"2h = {Lo_m:.2f} m", pos='arriba', offset=0.08, witness_dy=0.20)
    dibujar_cota_profesional(ax_elev_corte, Lo_m, L_n - Lo_m, y_cota_est_sup,
                             f"{L_n - 2*Lo_m:.2f} m", pos='arriba', offset=0.08, witness_dy=0.20)
    dibujar_cota_profesional(ax_elev_corte, L_n - Lo_m, L_n, y_cota_est_sup,
                             f"2h = {Lo_m:.2f} m", pos='arriba', offset=0.08, witness_dy=0.20)
else:
    dibujar_cota_profesional(ax_elev_corte, 0, L_n, y_cota_est_sup,
                             f"{L_n:.2f} m", pos='arriba', offset=0.08, witness_dy=0.20)

# Cota inferior de luz libre y texto de estribos centrado verticalmente entre el borde inferior de la viga y la cota
y_cota_span8 = -0.74
nom_est_clean = nom_est.replace('Ø', '').strip()
if n_est_conf_t > 0:
    txt_resumen_est = f"Estribos Ø {nom_est_clean}: 1 @ 0.05, {n_est_conf_t} @ {So_t/100:.2f}, Rto @ {Snc_t/100:.2f} c/ext."
else:
    txt_resumen_est = f"Estribos Ø {nom_est_clean}: 1 @ 0.05, Rto @ {Snc_t/100:.2f} c/ext."
ax_elev_corte.text(L_n / 2.0, 0.50 * y_cota_span8, txt_resumen_est, ha='center', va='center',
                   fontsize=8.4, fontweight='bold', color='#047857')

dibujar_cota_profesional(ax_elev_corte, 0, L_n, y_cota_span8, f"{L_n:.2f} m", pos='abajo', offset=0.08, witness_dy=0.20)

ax_elev_corte.set_xlim(-w_col_izq - 0.25, L_n + w_col_der + 0.25)
ax_elev_corte.set_ylim(y_cota_span8 - 0.32, h_vis8 + 0.75)
ax_elev_corte.set_title("Figura 8 – Distribución de Estribos",
                        fontsize=10.0, fontweight='bold', pad=10)
ax_elev_corte.axis('off')

fig8.tight_layout()
fig8.savefig(ruta_salida('08_distribucion_estribos.png'), dpi=300, bbox_inches='tight')
plt.close(fig8)
print("   [+] Figura 8 guardada: 08_distribucion_estribos.png")

# --- FIGURA 9: Cortes Teóricos y Despiece Físico de Barras ---
fig9, (ax9_top, ax9_bot) = plt.subplots(2, 1, sharex=True, figsize=(12.5, 6.2),
                                        gridspec_kw={'height_ratios': [1.35, 1.0], 'hspace': 0.10})

# Subplot Superior: Diagrama de Momentos vs Capacidad Continua (colores consistentes con Figuras 1, 2, 3 y 4)
ax9_top.fill_between(x_suave, abs(M_diseno_neg_sup), 0, color='#b91c1c', alpha=0.15)
ax9_top.fill_between(x_suave, -abs(M_diseno_pos_inf), 0, color='#1d4ed8', alpha=0.15)
ax9_top.plot(x_suave, abs(M_diseno_neg_sup), color='#b91c1c', lw=2.0)
ax9_top.plot(x_suave, -abs(M_diseno_pos_inf), color='#1d4ed8', lw=2.0)

# Líneas horizontales entrecortadas más delgadas y elegantes (lw=1.15 igual que Fig 4)
ax9_top.axhline(phiMn_cont_sup, color='#7f1d1d', ls='--', lw=1.15)
ax9_top.axhline(-phiMn_cont_inf, color='#1e3a8a', ls='--', lw=1.15)

# Excedente a flexión con rayado sutil
mask_exc_sup = abs(M_diseno_neg_sup) > phiMn_cont_sup
ax9_top.fill_between(x_suave, abs(M_diseno_neg_sup), phiMn_cont_sup, where=mask_exc_sup,
                     color='#b91c1c', alpha=0.25, hatch='///')

mask_exc_inf = abs(M_diseno_pos_inf) > phiMn_cont_inf
ax9_top.fill_between(x_suave, -abs(M_diseno_pos_inf), -phiMn_cont_inf, where=mask_exc_inf,
                     color='#1d4ed8', alpha=0.25, hatch='\\')

# Puntos de corte teórico y final para 1 o 2 escalones de bastones (superiores e inferiores)
def dibujar_puntos_corte_f9_top(ax, grupos, lado, es_superior):
    activos = [g for g in grupos if g['corte_final'] > 0]
    if not activos:
        return
    col_m = '#b91c1c' if es_superior else '#1d4ed8'
    col_l = '#7f1d1d' if es_superior else '#1e3a8a'
    sgn = 1.0 if es_superior else -1.0

    L_max_apoyo = activos[0]['corte_final']
    for k, g in enumerate(activos):
        y_cap = sgn * g['phiMn_base']
        x_teo = g['x_pos_teo']
        x_fin = g['x_corte_final']
        L_fin = g['corte_final']

        # Si es el segundo escalón (k >= 1), trazar el escalón intermedio de capacidad (Acero Continuo + Bastón 1)
        if k >= 1:
            if lado == 'izq':
                ax.plot([0.0, L_max_apoyo], [y_cap, y_cap], color=col_l, ls='--', lw=1.10, zorder=5)
            else:
                ax.plot([L_n - L_max_apoyo, L_n], [y_cap, y_cap], color=col_l, ls='--', lw=1.10, zorder=5)

        if (lado == 'izq' and x_teo > 0.01) or (lado == 'der' and x_teo < L_n - 0.01):
            ax.plot([x_teo], [y_cap], marker='o', markersize=4.5,
                    markerfacecolor=col_m, markeredgecolor='#0f172a', markeredgewidth=0.85, zorder=7)
            dx_t = 0.06 if lado == 'izq' else -0.06
            ha_t = 'left' if lado == 'izq' else 'right'
            dy_t = 1.15 if es_superior else -1.15
            va_t = 'bottom' if es_superior else 'top'
            ax.text(x_teo + dx_t, y_cap + dy_t, f"{x_teo:.2f} m",
                    color=col_m, fontweight='bold', fontsize=7.0, ha=ha_t, va=va_t, zorder=8,
                    bbox=dict(boxstyle='round,pad=0.04', facecolor='white', edgecolor='none', alpha=0.75))

        ax.plot([x_fin], [y_cap], marker='s', markersize=4.4,
                markerfacecolor='#1e293b', markeredgecolor='white', markeredgewidth=0.8, zorder=7)
        dx_f = 0.06 if lado == 'izq' else -0.06
        ha_f = 'left' if lado == 'izq' else 'right'
        if len(activos) > 1 and k >= 1:
            dy_f = 1.15 if es_superior else -1.15
            va_f = 'bottom' if es_superior else 'top'
        else:
            dy_f = -1.20 if es_superior else 1.20
            va_f = 'top' if es_superior else 'bottom'
        ax.text(x_fin + dx_f, y_cap + dy_f, f"{L_fin:.2f} m",
                color='#0f172a', fontweight='bold', fontsize=7.0, ha=ha_f, va=va_f, zorder=8,
                bbox=dict(boxstyle='round,pad=0.04', facecolor='white', edgecolor='none', alpha=0.75))
        ax.axvline(x_fin, color='#64748b', ls=':', lw=1.1, alpha=0.7)

dibujar_puntos_corte_f9_top(ax9_top, grupos_sup_izq, 'izq', True)
dibujar_puntos_corte_f9_top(ax9_top, grupos_sup_der, 'der', True)
dibujar_puntos_corte_f9_top(ax9_top, grupos_inf_izq, 'izq', False)
dibujar_puntos_corte_f9_top(ax9_top, grupos_inf_der, 'der', False)

if As_inf_ad_cen > 0 and longitud_balancin_final > 0:
    if x_pos_teo_bal_izq > 0:
        ax9_top.plot([x_pos_teo_bal_izq], [-phiMn_cont_inf], marker='o', markersize=4.6,
                     markerfacecolor='#1d4ed8', markeredgecolor='#0f172a', markeredgewidth=0.85, zorder=7)
        ax9_top.text(x_pos_teo_bal_izq, -phiMn_cont_inf - 1.4, f"{x_pos_teo_bal_izq:.2f} m",
                     color='#1d4ed8', fontweight='bold', fontsize=7.2, ha='center', va='top')
    if x_pos_teo_bal_der < L_n:
        ax9_top.plot([x_pos_teo_bal_der], [-phiMn_cont_inf], marker='o', markersize=4.6,
                     markerfacecolor='#1d4ed8', markeredgecolor='#0f172a', markeredgewidth=0.85, zorder=7)
        ax9_top.text(x_pos_teo_bal_der, -phiMn_cont_inf - 1.4, f"{x_pos_teo_bal_der:.2f} m",
                     color='#1d4ed8', fontweight='bold', fontsize=7.2, ha='center', va='top')
    
    ax9_top.plot([corte_final_bal_izq], [-phiMn_cont_inf], marker='s', markersize=4.5,
                 markerfacecolor='#1e293b', markeredgecolor='white', markeredgewidth=0.8, zorder=7)
    ax9_top.text(corte_final_bal_izq - 0.07, -phiMn_cont_inf - 1.4, f"{corte_final_bal_izq:.2f} m",
                 color='#0f172a', fontweight='bold', fontsize=7.2, ha='right', va='top')
    ax9_top.axvline(corte_final_bal_izq, color='#64748b', ls=':', lw=1.1, alpha=0.7)

    x_fin_bal_der = L_n - corte_final_bal_der
    ax9_top.plot([x_fin_bal_der], [-phiMn_cont_inf], marker='s', markersize=4.5,
                 markerfacecolor='#1e293b', markeredgecolor='white', markeredgewidth=0.8, zorder=7)
    ax9_top.text(x_fin_bal_der + 0.07, -phiMn_cont_inf - 1.4, f"{corte_final_bal_der:.2f} m",
                 color='#0f172a', fontweight='bold', fontsize=7.2, ha='left', va='top')
    ax9_top.axvline(x_fin_bal_der, color='#64748b', ls=':', lw=1.1, alpha=0.7)

ax9_top.axhline(0, color='black', lw=1.1)

# Limites exactos compartidos para garantizar continuidad vertical
x_min_f9 = -w_col_izq - 0.25
x_max_f9 = L_n + w_col_der + 0.25
ax9_top.set_xlim(x_min_f9, x_max_f9)

y_max_f9 = max(np.max(abs(M_diseno_neg_sup)), phiMn_cont_sup) * 1.30 + 1.5
y_min_f9 = -max(np.max(abs(M_diseno_pos_inf)), phiMn_cont_inf) * 1.30 - 1.5
ax9_top.set_ylim(y_min_f9, y_max_f9)

ax9_top.set_ylabel("Momento (tonf-m)", fontsize=8.5)
ax9_top.set_title("Figura 9 – Despiece y Puntos de Corte",
                  fontsize=10.0, fontweight='bold', pad=10)
ax9_top.grid(True, ls=':', alpha=0.6)

# Subplot Inferior: Despiece con Viga Representada y Columnas Rectangulares (Consistente al 100% con Figura 7)
h_vis9 = 1.50
col_ext9 = 0.58

tiene_adic_inf_f9 = (As_inf_ad_cen > 0 and longitud_balancin_final > 0) or (As_inf_ad_izq > 0 and corte_final_inf_izq > 0) or (As_inf_ad_der > 0 and corte_final_inf_der > 0)
ax9_bot.set_xlim(x_min_f9, x_max_f9)
ax9_bot.set_ylim(-1.23 if tiene_adic_inf_f9 else -0.93, 2.40)
ax9_bot.axis('off')  # Sin marco negro, sin números en X, sin grillas

# Cuerpo físico de la viga estilizada con concreto limpio y columnas rectangulares a los extremos (sin símbolo de continuidad)
ax9_bot.add_patch(patches.Rectangle((0, 0), L_n, h_vis9,
                                    fill=True, color='#e2e8f0', ec='#1e293b', lw=1.5, zorder=1))

ax9_bot.add_patch(patches.Rectangle((-w_col_izq, -col_ext9), w_col_izq, h_vis9 + 2*col_ext9,
                                    fill=True, color='#f1f5f9', ec='#334155', lw=1.3, zorder=0))
ax9_bot.add_patch(patches.Rectangle((L_n, -col_ext9), w_col_der, h_vis9 + 2*col_ext9,
                                    fill=True, color='#f1f5f9', ec='#334155', lw=1.3, zorder=0))

# Disposición vertical de barras armonizada con Fig 7 (próxima a los bordes superior e inferior)
y_csup9 = 1.38   # Barra continua superior
y_bal9  = y_bal7 # Balancín inferior adicional
y_cinf9 = 0.12   # Barra continua inferior

# 1 y 2. Bastones superiores izquierdo y derecho (1 o 2 escalones con ganchos a 90° concéntricos)
dibujar_bastones_apoyo_elev(ax9_bot, grupos_sup_izq, 'izq', True, h_vis9 + 0.35, 0.20, dibujar_guias=True)
dibujar_bastones_apoyo_elev(ax9_bot, grupos_sup_der, 'der', True, h_vis9 + 0.35, 0.20, dibujar_guias=True)

# 3. Acero continuo superior (mismo grosor que bastón = 2.0)
xs_csup9 = ([x_anch_izq7, x_anch_izq7] if gancho_izq_fig else [x_anch_izq7]) + \
           ([x_anch_der7, x_anch_der7] if gancho_der_fig else [x_anch_der7])
ys_csup9 = ([y_tip_sup7, y_csup9] if gancho_izq_fig else [y_csup9]) + \
           ([y_csup9, y_tip_sup7] if gancho_der_fig else [y_csup9])
ax9_bot.plot(xs_csup9, ys_csup9,
             color='#0f172a', lw=2.0, solid_capstyle='round', zorder=4)
# Rótulo encima del borde de la viga en el vano (idéntico a Fig 7)
ax9_bot.text(L_n / 2.0, h_vis9 + 0.06, f"{txt_sup_cont}",
             ha='center', va='bottom', fontsize=8.2, fontweight='bold', color='#0f172a', zorder=5)

# 4. Balancín inferior centro y bastones inferiores en apoyos (color azul de momento positivo)
if As_inf_ad_cen > 0 and longitud_balancin_final > 0:
    x_bal_ini = corte_final_bal_izq
    x_bal_fin = L_n - corte_final_bal_der
    ax9_bot.plot([x_bal_ini, x_bal_fin], [y_bal9, y_bal9],
                 color='#2563eb', lw=2.0, solid_capstyle='round', zorder=3)
    # Texto encima de la barra adicional dentro de la viga (idéntico a Fig 7)
    ax9_bot.text((x_bal_ini + x_bal_fin) / 2.0, y_bal9 + 0.08, f"{txt_inf_ad_cen}",
                 ha='center', va='bottom', fontsize=7.4, fontweight='bold', color='#1d4ed8', zorder=5)
    dibujar_cota_profesional(ax9_bot, x_bal_ini, x_bal_fin, -0.40,
                             f"{longitud_balancin_final:.2f} m", pos='abajo', offset=0.08, witness_dy=0.18)
    ax9_bot.axvline(x_bal_ini, color='#64748b', ls=':', lw=1.1, alpha=0.7)
    ax9_bot.axvline(x_bal_fin, color='#64748b', ls=':', lw=1.1, alpha=0.7)

dibujar_bastones_apoyo_elev(ax9_bot, grupos_inf_izq, 'izq', False, -0.40, 0.18, dibujar_guias=True)
dibujar_bastones_apoyo_elev(ax9_bot, grupos_inf_der, 'der', False, -0.40, 0.18, dibujar_guias=True)

# 5. Acero continuo inferior (mismo grosor que bastón = 2.0)
xs_cinf9 = ([x_anch_izq7, x_anch_izq7] if gancho_izq_fig else [x_anch_izq7]) + \
           ([x_anch_der7, x_anch_der7] if gancho_der_fig else [x_anch_der7])
ys_cinf9 = ([y_tip_inf7, y_cinf9] if gancho_izq_fig else [y_cinf9]) + \
           ([y_cinf9, y_tip_inf7] if gancho_der_fig else [y_cinf9])
ax9_bot.plot(xs_cinf9, ys_cinf9,
             color='#0f172a', lw=2.0, solid_capstyle='round', zorder=4)
# Rótulo centrado verticalmente en el espaciamiento H bajo la viga (idéntico a Fig 7)
ax9_bot.text(L_n / 2.0, -0.20, f"{txt_inf_cont}",
             ha='center', va='center', fontsize=8.2, fontweight='bold', color='#0f172a', zorder=5)

y_cota_span9 = -0.90 if tiene_adic_inf_f9 else -0.60
dibujar_cota_profesional(ax9_bot, 0, L_n, y_cota_span9, f"{L_n:.2f} m", pos='abajo', offset=0.08, witness_dy=0.20)

# fig9.tight_layout()
fig9.savefig(ruta_salida('09_cortes_teoricos.png'), dpi=300, bbox_inches='tight')
plt.close(fig9)
print("   [+] Figura 9 guardada: 09_cortes_teoricos.png")

# --- FIGURA 10: Envolvente de Torsión Tu y Esfuerzos Combinados ---
fig10, (ax10a, ax10b) = plt.subplots(1, 2, figsize=(12.0, 4.4), gridspec_kw={'width_ratios': [1.3, 1.0]})
# Subgráfico A: Diagrama de Torsión Tu(x)
ax10a.fill_between(x_local_T, Tmax, 0, color='#7c3aed', alpha=0.15, hatch='//')
ax10a.fill_between(x_local_T, Tmin, 0, color='#4c1d95', alpha=0.15, hatch='\\\\')
ax10a.plot(x_local_T, Tmax, color='#7c3aed', lw=2.0, label='Tu')
ax10a.plot(x_local_T, Tmin, color='#4c1d95', lw=2.0)
ax10a.axhline(phi_Tn_umbral, color='#f59e0b', ls='--', lw=1.3, label=r'$\pm\phi T_{th}$')
ax10a.axhline(-phi_Tn_umbral, color='#f59e0b', ls='--', lw=1.3)
ax10a.axhline(phi_Tcr, color='#dc2626', ls=':', lw=1.3, label=r'$\pm\phi T_{cr}$')
ax10a.axhline(-phi_Tcr, color='#dc2626', ls=':', lw=1.3)
ax10a.axhline(0, color='black', lw=1.0)
ax10a.axvline(0, color='#64748b', ls='--', lw=1.0)
ax10a.axvline(L_n, color='#64748b', ls='--', lw=1.0)

if salto_x > 0:
    ax10a.axvline(salto_x, color='#dc2626', ls='-.', lw=1.1)

# Valores numéricos de referencia con padding blanco
x_ref_th = 0.60 * L_n
ax10a.text(x_ref_th, phi_Tcr + 0.12, f"{phi_Tcr:.3f}", color='#dc2626', fontweight='bold', fontsize=7.5, ha='center', va='bottom')
ax10a.text(x_ref_th, -phi_Tcr - 0.12, f"{-phi_Tcr:.3f}", color='#dc2626', fontweight='bold', fontsize=7.5, ha='center', va='top')
ax10a.text(x_ref_th, phi_Tn_umbral - 0.08, f"{phi_Tn_umbral:.3f}", color='#d97706', fontweight='bold', fontsize=7.5, ha='center', va='top')
ax10a.text(x_ref_th, -phi_Tn_umbral + 0.08, f"{-phi_Tn_umbral:.3f}", color='#d97706', fontweight='bold', fontsize=7.5, ha='center', va='bottom')

if abs(Tmax[0] - Tmin[0]) < 0.005:
    ax10a.text(0.08 * L_n, Tmin[0] - 0.12 if Tmin[0] <= 0 else Tmin[0] + 0.12,
               f"{Tmin[0]:.3f}", color='#6d28d9', fontweight='bold', fontsize=7.5,
               ha='center', va='top' if Tmin[0] <= 0 else 'bottom')
else:
    ax10a.text(0.08 * L_n, Tmax[0] + 0.10, f"{Tmax[0]:.3f}", color='#7c3aed', fontweight='bold', fontsize=7.5, ha='center', va='bottom')
    ax10a.text(0.08 * L_n, Tmin[0] - 0.10, f"{Tmin[0]:.3f}", color='#4c1d95', fontweight='bold', fontsize=7.5, ha='center', va='top')

if abs(Tmax[-1] - Tmin[-1]) < 0.005:
    ax10a.text(0.92 * L_n, Tmin[-1] - 0.12 if Tmin[-1] <= 0 else Tmin[-1] + 0.12,
               f"{Tmin[-1]:.3f}", color='#6d28d9', fontweight='bold', fontsize=7.5,
               ha='right', va='top' if Tmin[-1] <= 0 else 'bottom')
else:
    ax10a.text(0.92 * L_n, Tmax[-1] + 0.10, f"{Tmax[-1]:.3f}", color='#7c3aed', fontweight='bold', fontsize=7.5, ha='right', va='bottom')
    ax10a.text(0.92 * L_n, Tmin[-1] - 0.10, f"{Tmin[-1]:.3f}", color='#4c1d95', fontweight='bold', fontsize=7.5, ha='right', va='top')

ax10a.set_title("Figura 10a – Momento Torsor", fontsize=9.5, fontweight='bold')
ax10a.set_xlabel("x (m)", fontsize=8.0)
ax10a.set_ylabel("Torsor (tonf-m)", fontsize=8.0)
ax10a.legend(loc='lower left', fontsize=7.8, frameon=False)
ax10a.grid(True, ls=':', alpha=0.6)
ax10a.set_xlim(0, L_n)
max_lim_T = max(phi_Tcr, np.max(np.abs(Tmax)), np.max(np.abs(Tmin))) * 1.30
ax10a.set_ylim(-max_lim_T, max_lim_T)

# Subgráfico B: Verificación de Bielas a Compresión Diagonal
labels_bar = ['Esfuerzo vu', 'Límite \u03c6vn']
valores_bar = [vu_comb, phi_vn_max]
colores_bar = ['#ef4444' if vu_comb > phi_vn_max else '#10b981', '#10b981']

barras = ax10b.bar(labels_bar, valores_bar, color=colores_bar, width=0.42, edgecolor='#0f172a', lw=1.2)
ax10b.set_ylabel("Esfuerzo (kgf/cm²)", fontsize=8.5)
ax10b.set_title("Figura 10b – Compresión Diagonal", fontsize=9.5, fontweight='bold')
ax10b.set_ylim(0, max(vu_comb, phi_vn_max) * 1.25)
ax10b.grid(True, ls=':', alpha=0.5, axis='y')

for bar in barras:
    yval = bar.get_height()
    ax10b.text(bar.get_x() + bar.get_width() / 2.0, yval + max(vu_comb, phi_vn_max) * 0.025,
               f"{yval:.2f} kg/cm²", ha='center', va='bottom', fontsize=8.0, fontweight='bold')

color_dc = '#dc2626' if dc_torsion_strut > 1.0 else '#059669'
ax10b.text(0.5, max(vu_comb, phi_vn_max) * 1.06, f"Ratio D/C = {dc_torsion_strut:.3f}",
           ha='center', va='bottom', fontsize=9.0, fontweight='bold', color=color_dc)

fig10.tight_layout()
fig10.savefig(ruta_salida('10_diseno_torsion.png'), dpi=300, bbox_inches='tight')
plt.close(fig10)
print("   [+] Figura 10 guardada: 10_diseno_torsion.png")

# --- FIGURA 11: Réplica Exacta del Plano Estructural AutoCAD con Paleta Consistente Matplotlib ---
fig11, ax11 = plt.subplots(figsize=(13.5, 7.2))
ax11.set_aspect('equal')

L_cad = float(L_n)
b_cad = float(b) / 100.0
h_cad = float(h) / 100.0
c_izq_cad = float(w_col_izq)
c_der_cad = float(w_col_der)
rec_cad = float(rec_libre) / 100.0

x0_cad = c_izq_cad
y_bot_beam_cad = 0.0
y_top_cad = y_bot_beam_cad + h_cad
h_col_stub_cad = 0.25
y_top_col_cad = y_top_cad + h_col_stub_cad
y_bot_col_cad = y_bot_beam_cad - h_col_stub_cad

def formatear_cota_mpl(val):
    v = round(float(val), 2)
    s = f"{v:.2f}"
    return s[1:] if s.startswith("0.") else s

def linea_rotura_col_mpl(ax, x_s, y, w):
    dx = w * 0.12
    h_z = 0.035
    xc = x_s + w / 2.0
    xs = [x_s - 0.02, xc - dx, xc - dx / 2.0, xc + dx / 2.0, xc + dx, x_s + w + 0.02]
    ys = [y, y, y + h_z, y - h_z, y, y]
    ax.plot(xs, ys, color='#334155', lw=1.15, zorder=4)

def cota_lineal_mpl(ax, x1, y1, x2, y2, y_cota, texto_override=None, rot_deg=0.0, text_below=False):
    pata_in = 0.035
    pata_out = 0.025
    tk = 0.022
    if rot_deg == 0.0:
        if x2 < x1:
            x1, x2 = x2, x1
        dist = abs(x2 - x1)
        y_ref = (y1 + y2) / 2.0
        is_above = (y_cota >= y_ref)
        str_texto = str(texto_override) if texto_override is not None else formatear_cota_mpl(dist)
        ax.plot([x1, x2], [y_cota, y_cota], color='#1e293b', lw=0.90, zorder=6)
        y_p_start = y_cota - pata_in if is_above else y_cota + pata_in
        y_p_end   = y_cota + pata_out if is_above else y_cota - pata_out
        ax.plot([x1, x1], [y_p_start, y_p_end], color='#475569', lw=0.85, zorder=6)
        ax.plot([x2, x2], [y_p_start, y_p_end], color='#475569', lw=0.85, zorder=6)
        ax.plot([x1 - tk, x1 + tk], [y_cota - tk, y_cota + tk], color='#0f172a', lw=1.25, zorder=7)
        ax.plot([x2 - tk, x2 + tk], [y_cota - tk, y_cota + tk], color='#0f172a', lw=1.25, zorder=7)
        if text_below or not is_above:
            ax.text((x1 + x2) / 2.0, y_cota - 0.022, str_texto, ha='center', va='top',
                    fontsize=7.4, fontweight='bold', color='#0f172a', zorder=8)
        else:
            ax.text((x1 + x2) / 2.0, y_cota + 0.022, str_texto, ha='center', va='bottom',
                    fontsize=7.4, fontweight='bold', color='#0f172a', zorder=8)
    else:
        if y2 < y1:
            y1, y2 = y2, y1
        dist = abs(y2 - y1)
        x_ref = (x1 + x2) / 2.0
        x_cota = y_cota
        is_right = (x_cota >= x_ref)
        str_texto = str(texto_override) if texto_override is not None else formatear_cota_mpl(dist)
        ax.plot([x_cota, x_cota], [y1, y2], color='#1e293b', lw=0.90, zorder=6)
        x_p_start = x_cota - pata_in if is_right else x_cota + pata_in
        x_p_end   = x_cota + pata_out if is_right else x_cota - pata_out
        ax.plot([x_p_start, x_p_end], [y1, y1], color='#475569', lw=0.85, zorder=6)
        ax.plot([x_p_start, x_p_end], [y2, y2], color='#475569', lw=0.85, zorder=6)
        ax.plot([x_cota - tk, x_cota + tk], [y1 - tk, y1 + tk], color='#0f172a', lw=1.25, zorder=7)
        ax.plot([x_cota - tk, x_cota + tk], [y2 - tk, y2 + tk], color='#0f172a', lw=1.25, zorder=7)
        if is_right:
            ax.text(x_cota + 0.024, (y1 + y2) / 2.0, str_texto, ha='left', va='center',
                    fontsize=7.4, fontweight='bold', color='#0f172a', rotation=90, zorder=8)
        else:
            ax.text(x_cota - 0.024, (y1 + y2) / 2.0, str_texto, ha='right', va='center',
                    fontsize=7.4, fontweight='bold', color='#0f172a', rotation=90, zorder=8)

# 1. Relleno y Contorno de Concreto en Alzado (idéntico en geometría al plano AutoCAD y en color a Fig 7/8/9)
ax11.add_patch(patches.Rectangle((x0_cad, y_bot_beam_cad), L_cad, h_cad,
                                 fill=True, color='#e2e8f0', ec='none', zorder=1))
ax11.add_patch(patches.Rectangle((x0_cad - c_izq_cad, y_bot_col_cad), c_izq_cad, y_top_col_cad - y_bot_col_cad,
                                 fill=True, color='#f1f5f9', ec='none', zorder=0))
ax11.add_patch(patches.Rectangle((x0_cad + L_cad, y_bot_col_cad), c_der_cad, y_top_col_cad - y_bot_col_cad,
                                 fill=True, color='#f1f5f9', ec='none', zorder=0))

# Líneas de contorno de viga y columnas según condición de tramo (igual a generador_planos_autocad.py)
ax11.plot([x0_cad, x0_cad + L_cad], [y_top_cad, y_top_cad], color='#1e293b', lw=1.5, zorder=2)
ax11.plot([x0_cad, x0_cad + L_cad], [y_bot_beam_cad, y_bot_beam_cad], color='#1e293b', lw=1.5, zorder=2)

# Columna Izquierda: contorno vertical exterior continuo y muñones interiores arriba y abajo
ax11.plot([x0_cad - c_izq_cad, x0_cad - c_izq_cad], [y_bot_col_cad, y_top_col_cad], color='#334155', lw=1.35, zorder=2)
ax11.plot([x0_cad, x0_cad], [y_top_cad, y_top_col_cad], color='#334155', lw=1.35, zorder=2)
ax11.plot([x0_cad, x0_cad], [y_bot_beam_cad, y_bot_col_cad], color='#334155', lw=1.35, zorder=2)
linea_rotura_col_mpl(ax11, x0_cad - c_izq_cad, y_top_col_cad, c_izq_cad)
linea_rotura_col_mpl(ax11, x0_cad - c_izq_cad, y_bot_col_cad, c_izq_cad)

# Columna Derecha: contorno vertical exterior continuo y muñones interiores arriba y abajo
ax11.plot([x0_cad + L_cad + c_der_cad, x0_cad + L_cad + c_der_cad], [y_bot_col_cad, y_top_col_cad], color='#334155', lw=1.35, zorder=2)
ax11.plot([x0_cad + L_cad, x0_cad + L_cad], [y_top_cad, y_top_col_cad], color='#334155', lw=1.35, zorder=2)
ax11.plot([x0_cad + L_cad, x0_cad + L_cad], [y_bot_beam_cad, y_bot_col_cad], color='#334155', lw=1.35, zorder=2)
linea_rotura_col_mpl(ax11, x0_cad + L_cad, y_top_col_cad, c_der_cad)
linea_rotura_col_mpl(ax11, x0_cad + L_cad, y_bot_col_cad, c_der_cad)

# 2. Acero Continuo y Ganchos Sísmicos (exactamente como dibujar_alzado en generador_planos_autocad.py)
x_sup_start_cad = (x0_cad - c_izq_cad + rec_cad) if gancho_izq_fig else (x0_cad - c_izq_cad)
x_sup_end_cad   = (x0_cad + L_cad + c_der_cad - rec_cad) if gancho_der_fig else (x0_cad + L_cad + c_der_cad)
h_gancho_sup_cad = 0.20
h_gancho_inf_cad = 0.15

xs_sup_cad = ([x_sup_start_cad, x_sup_start_cad] if gancho_izq_fig else [x_sup_start_cad]) + \
             ([x_sup_end_cad, x_sup_end_cad] if gancho_der_fig else [x_sup_end_cad])
ys_sup_cad = ([y_top_cad - rec_cad - h_gancho_sup_cad, y_top_cad - rec_cad] if gancho_izq_fig else [y_top_cad - rec_cad]) + \
             ([y_top_cad - rec_cad, y_top_cad - rec_cad - h_gancho_sup_cad] if gancho_der_fig else [y_top_cad - rec_cad])
ax11.plot(xs_sup_cad, ys_sup_cad, color='#0f172a', lw=1.9, solid_capstyle='round', zorder=4)

xs_inf_cad = ([x_sup_start_cad, x_sup_start_cad] if gancho_izq_fig else [x_sup_start_cad]) + \
             ([x_sup_end_cad, x_sup_end_cad] if gancho_der_fig else [x_sup_end_cad])
ys_inf_cad = ([y_bot_beam_cad + rec_cad + h_gancho_inf_cad, y_bot_beam_cad + rec_cad] if gancho_izq_fig else [y_bot_beam_cad + rec_cad]) + \
             ([y_bot_beam_cad + rec_cad, y_bot_beam_cad + rec_cad + h_gancho_inf_cad] if gancho_der_fig else [y_bot_beam_cad + rec_cad])
ax11.plot(xs_inf_cad, ys_inf_cad, color='#0f172a', lw=1.9, solid_capstyle='round', zorder=4)

# 3. Bastones y Balancines (con gancho vertical concéntrico desplazado 45% menos en apoyos exteriores)
off_bar_cad = 0.026
dx_hk_cad = 0.022  # 45% menor que 0.040 m
y_tip_sup_cad = y_top_cad - rec_cad - h_gancho_sup_cad
y_tip_inf_cad = y_bot_beam_cad + rec_cad + h_gancho_inf_cad

b_sup_izq_cad = float(corte_final_sup_izq) if (As_sup_ad_izq > 0 and corte_final_sup_izq > 0) else 0.0
b_sup_der_cad = float(corte_final_sup_der) if (As_sup_ad_der > 0 and corte_final_sup_der > 0) else 0.0
b_inf_cent_cad = float(longitud_balancin_final) if (As_inf_ad_cen > 0 and longitud_balancin_final > 0) else 0.0
b_inf_izq_cad = float(corte_final_inf_izq) if ('corte_final_inf_izq' in locals() and corte_final_inf_izq > 0) else 0.0
b_inf_der_cad = float(corte_final_inf_der) if ('corte_final_inf_der' in locals() and corte_final_inf_der > 0) else 0.0
c_bal_izq_cad = float(corte_final_bal_izq)
c_bal_der_cad = float(corte_final_bal_der)

def dibujar_bastones_apoyo_cad_mpl(ax, grupos, lado, es_superior):
    activos = [g for g in grupos if g['corte_final'] > 0]
    if not activos:
        return
    col_bar = '#dc2626' if es_superior else '#2563eb'
    tiene_gancho = gancho_izq_fig if lado == 'izq' else gancho_der_fig
    x_anch_base = x_sup_start_cad if lado == 'izq' else x_sup_end_cad
    y_tip = y_tip_sup_cad if es_superior else y_tip_inf_cad

    for k, g in enumerate(activos):
        L_fin = g['corte_final']
        y_b = (y_top_cad - rec_cad - (k + 1) * off_bar_cad) if es_superior else (y_bot_beam_cad + rec_cad + (k + 1) * off_bar_cad)
        if tiene_gancho:
            x_anch_k = (x_anch_base + (k + 1) * dx_hk_cad) if lado == 'izq' else (x_anch_base - (k + 1) * dx_hk_cad)
        else:
            x_anch_k = x_anch_base

        if lado == 'izq':
            x_fin = x0_cad + L_fin
            xs_b = [x_anch_k, x_anch_k, x_fin] if tiene_gancho else [x_anch_k, x_fin]
            ys_b = [y_tip, y_b, y_b] if tiene_gancho else [y_b, y_b]
        else:
            x_fin = x0_cad + L_cad - L_fin
            xs_b = [x_fin, x_anch_k, x_anch_k] if tiene_gancho else [x_fin, x_anch_k]
            ys_b = [y_b, y_b, y_tip] if tiene_gancho else [y_b, y_b]

        ax.plot(xs_b, ys_b, color=col_bar, lw=1.9, solid_capstyle='round', zorder=3)

dibujar_bastones_apoyo_cad_mpl(ax11, grupos_sup_izq, 'izq', True)
dibujar_bastones_apoyo_cad_mpl(ax11, grupos_sup_der, 'der', True)

if b_inf_cent_cad > 0:
    if c_bal_izq_cad > 0 or c_bal_der_cad > 0:
        x_bal_start_cad = x0_cad + c_bal_izq_cad
        x_bal_end_cad   = x0_cad + L_cad - c_bal_der_cad
    else:
        x_bal_start_cad = x0_cad + (L_cad / 2.0) - (b_inf_cent_cad / 2.0)
        x_bal_end_cad   = x0_cad + (L_cad / 2.0) + (b_inf_cent_cad / 2.0)
    ax11.plot([x_bal_start_cad, x_bal_end_cad],
              [y_bot_beam_cad + rec_cad + off_bar_cad, y_bot_beam_cad + rec_cad + off_bar_cad],
              color='#2563eb', lw=1.9, solid_capstyle='round', zorder=3)
else:
    x_bal_start_cad = x0_cad
    x_bal_end_cad   = x0_cad + L_cad

dibujar_bastones_apoyo_cad_mpl(ax11, grupos_inf_izq, 'izq', False)
dibujar_bastones_apoyo_cad_mpl(ax11, grupos_inf_der, 'der', False)

# 4. Estribos en Alzado (Línea Segmentada / Entrecortada exacta a generador_planos_autocad.py)
s1_cad = 0.05
s_conf_cad = So_t / 100.0
cant_conf_cad = int(n_est_conf_t)
s_resto_cad = Snc_t / 100.0

xs_est_cad = []
if cant_conf_cad > 0:
    x_e = x0_cad + s1_cad
    xs_est_cad.append(x_e)
    for _ in range(cant_conf_cad):
        x_e += s_conf_cad
        if x_e < x0_cad + L_cad - s1_cad:
            xs_est_cad.append(x_e)
    limite_izq_cad = x_e
else:
    limite_izq_cad = x0_cad

if cant_conf_cad > 0:
    x_e = x0_cad + L_cad - s1_cad
    xs_est_cad.append(x_e)
    for _ in range(cant_conf_cad):
        x_e -= s_conf_cad
        if x_e > limite_izq_cad:
            xs_est_cad.append(x_e)
    limite_der_cad = x_e
else:
    limite_der_cad = x0_cad + L_cad

x_mid_cad = (limite_izq_cad + limite_der_cad) / 2.0
x_e = limite_izq_cad + s_resto_cad
while x_e <= x_mid_cad + 0.001:
    xs_est_cad.append(x_e)
    x_e += s_resto_cad

x_e = limite_der_cad - s_resto_cad
while x_e > x_mid_cad - 0.001:
    xs_est_cad.append(x_e)
    x_e -= s_resto_cad

for xe_c in xs_est_cad:
    ax11.plot([xe_c, xe_c], [y_bot_beam_cad + rec_cad, y_top_cad - rec_cad],
              color='#047857', ls='--', lw=1.15, zorder=2.5)

# 5. Rotulación de Acero y Cotas Encadenadas en Alzado (ubicaciones exactas de generador_planos_autocad.py)
ax11.text(x0_cad + L_cad / 2.0, y_top_cad + 0.070, f"{txt_sup_cont}",
          ha='center', va='center', fontsize=7.8, fontweight='bold', color='#0f172a', zorder=5)
ax11.text(x0_cad + L_cad / 2.0, y_bot_beam_cad - 0.070, f"{txt_inf_cont}",
          ha='center', va='center', fontsize=7.8, fontweight='bold', color='#0f172a', zorder=5)

if b_inf_cent_cad > 0 and txt_inf_ad_cen not in ('-', 'None', ''):
    ax11.text(x0_cad + L_cad / 2.0, y_bot_beam_cad + rec_cad + off_bar_cad + 0.032, f"{txt_inf_ad_cen}",
              ha='center', va='bottom', fontsize=7.2, fontweight='bold', color='#1d4ed8', zorder=5,
              bbox=dict(boxstyle='round,pad=0.06', facecolor='#e2e8f0', edgecolor='none', alpha=0.90))

def rotular_y_acotar_bastones_cad_mpl(ax, grupos, lado, es_superior, y_dim):
    activos = [g for g in grupos if g['corte_final'] > 0]
    if not activos:
        return
    col_txt = '#b91c1c' if es_superior else '#1d4ed8'
    va_t = 'top' if es_superior else 'bottom'
    y_ref = y_top_cad if es_superior else y_bot_beam_cad

    if len(activos) == 1:
        g0 = activos[0]
        L1 = g0['corte_final']
        y_b0 = (y_top_cad - rec_cad - off_bar_cad - 0.035) if es_superior else (y_bot_beam_cad + rec_cad + off_bar_cad + 0.030)
        if lado == 'izq':
            ax.text(x0_cad + L1 / 2.0, y_b0, g0['txt'], ha='center', va=va_t,
                    fontsize=7.2, fontweight='bold', color=col_txt, zorder=5,
                    bbox=dict(boxstyle='round,pad=0.05', facecolor='#e2e8f0', edgecolor='none', alpha=0.90))
            cota_lineal_mpl(ax, x0_cad, y_ref, x0_cad + L1, y_ref, y_dim)
        else:
            ax.text(x0_cad + L_cad - L1 / 2.0, y_b0, g0['txt'], ha='center', va=va_t,
                    fontsize=7.2, fontweight='bold', color=col_txt, zorder=5,
                    bbox=dict(boxstyle='round,pad=0.05', facecolor='#e2e8f0', edgecolor='none', alpha=0.90))
            cota_lineal_mpl(ax, x0_cad + L_cad - L1, y_ref, x0_cad + L_cad, y_ref, y_dim)
    else:
        g0, g1 = activos[0], activos[1]
        L1, L2 = g0['corte_final'], g1['corte_final']
        dL = max(0.0, L1 - L2)
        y_b0 = (y_top_cad - rec_cad - off_bar_cad - 0.025) if es_superior else (y_bot_beam_cad + rec_cad + off_bar_cad + 0.022)
        y_b1 = (y_top_cad - rec_cad - 2.0 * off_bar_cad - 0.028) if es_superior else (y_bot_beam_cad + rec_cad + 2.0 * off_bar_cad + 0.025)
        if lado == 'izq':
            x_t0 = x0_cad + L2 + dL / 2.0
            x_t1 = x0_cad + min(L2 / 2.0, max(0.22, (L2 + dL / 2.0) - 0.42))
            ax.text(x_t1, y_b1, g1['txt'], ha='center', va=va_t,
                    fontsize=6.9, fontweight='bold', color=col_txt, zorder=5,
                    bbox=dict(boxstyle='round,pad=0.04', facecolor='#e2e8f0', edgecolor='none', alpha=0.90))
            ax.text(x_t0, y_b0, g0['txt'], ha='center', va=va_t,
                    fontsize=6.9, fontweight='bold', color=col_txt, zorder=5,
                    bbox=dict(boxstyle='round,pad=0.04', facecolor='#e2e8f0', edgecolor='none', alpha=0.90))
            cota_lineal_mpl(ax, x0_cad, y_ref, x0_cad + L2, y_ref, y_dim)
            if dL > 0.02:
                cota_lineal_mpl(ax, x0_cad + L2, y_ref, x0_cad + L1, y_ref, y_dim)
        else:
            x_t0 = x0_cad + L_cad - (L2 + dL / 2.0)
            x_t1 = x0_cad + L_cad - min(L2 / 2.0, max(0.22, (L2 + dL / 2.0) - 0.42))
            ax.text(x_t1, y_b1, g1['txt'], ha='center', va=va_t,
                    fontsize=6.9, fontweight='bold', color=col_txt, zorder=5,
                    bbox=dict(boxstyle='round,pad=0.04', facecolor='#e2e8f0', edgecolor='none', alpha=0.90))
            ax.text(x_t0, y_b0, g0['txt'], ha='center', va=va_t,
                    fontsize=6.9, fontweight='bold', color=col_txt, zorder=5,
                    bbox=dict(boxstyle='round,pad=0.04', facecolor='#e2e8f0', edgecolor='none', alpha=0.90))
            if dL > 0.02:
                cota_lineal_mpl(ax, x0_cad + L_cad - L1, y_ref, x0_cad + L_cad - L2, y_ref, y_dim)
            cota_lineal_mpl(ax, x0_cad + L_cad - L2, y_ref, x0_cad + L_cad, y_ref, y_dim)

# 6. Cotas Superiores de Bastones
y_dim_sup_cad = y_top_cad + 0.22
rotular_y_acotar_bastones_cad_mpl(ax11, grupos_sup_izq, 'izq', True, y_dim_sup_cad)
rotular_y_acotar_bastones_cad_mpl(ax11, grupos_sup_der, 'der', True, y_dim_sup_cad)

# Cotas Inferiores de Refuerzo Adicional (Balancín central o bastones inferiores)
has_adic_inf_cad = (b_inf_cent_cad > 0) or (b_inf_izq_cad > 0) or (b_inf_der_cad > 0)
if has_adic_inf_cad:
    y_dim_inf_cad = y_bot_beam_cad - 0.20
    if b_inf_cent_cad > 0:
        if (x_bal_start_cad - x0_cad) > 0.15:
            cota_lineal_mpl(ax11, x0_cad, y_bot_beam_cad, x_bal_start_cad, y_bot_beam_cad, y_dim_inf_cad)
        cota_lineal_mpl(ax11, x_bal_start_cad, y_bot_beam_cad, x_bal_end_cad, y_bot_beam_cad, y_dim_inf_cad)
        if (x0_cad + L_cad - x_bal_end_cad) > 0.15:
            cota_lineal_mpl(ax11, x_bal_end_cad, y_bot_beam_cad, x0_cad + L_cad, y_bot_beam_cad, y_dim_inf_cad)
    rotular_y_acotar_bastones_cad_mpl(ax11, grupos_inf_izq, 'izq', False, y_dim_inf_cad)
    rotular_y_acotar_bastones_cad_mpl(ax11, grupos_inf_der, 'der', False, y_dim_inf_cad)
    y_cota_bottom_cad = y_dim_inf_cad - 0.28
else:
    y_cota_bottom_cad = y_bot_col_cad - 0.18

# 7. Cotas Inferiores Continuas Alineadas + Rótulo de Estribos con Ícono
y_rotulo_est_cad = y_cota_bottom_cad + 0.095

# Rótulo de estribos con ícono cuadrado de estribo y gancho sísmico interno
d_est_clean = str(nom_est).replace('Ø', '').replace('ø', '').replace('"', '').strip()
str_s1_cad = formatear_cota_mpl(s1_cad)
str_sc_cad = formatear_cota_mpl(s_conf_cad)
str_sr_cad = formatear_cota_mpl(s_resto_cad)
if cant_conf_cad > 0:
    str_det_est = f'Ø{d_est_clean}":1@{str_s1_cad},{cant_conf_cad}@{str_sc_cad},RTO.@{str_sr_cad} C/EXT.'
else:
    str_det_est = f'Ø{d_est_clean}":1@{str_s1_cad},RTO.@{str_sr_cad} C/EXT.'

# Ensamble centrado: "1" + [icono estribo] + detalle en color verde estribo
x_cen_est = x0_cad + L_cad / 2.0
s_ic = 0.055
x_ic_box = x_cen_est - 0.68
ax11.text(x_ic_box - 0.03, y_rotulo_est_cad, "1", ha='right', va='center',
          fontsize=7.6, fontweight='bold', color='#047857', zorder=6)
ax11.add_patch(patches.Rectangle((x_ic_box, y_rotulo_est_cad - s_ic/2.0), s_ic, s_ic,
                                 fill=False, edgecolor='#047857', lw=1.25, zorder=6))
ax11.plot([x_ic_box + s_ic*0.20, x_ic_box + s_ic*0.65],
          [y_rotulo_est_cad + s_ic/2.0, y_rotulo_est_cad + s_ic*0.05],
          color='#047857', lw=1.1, zorder=6)
ax11.text(x_ic_box + s_ic + 0.03, y_rotulo_est_cad, str_det_est, ha='left', va='center',
          fontsize=7.6, fontweight='bold', color='#047857', zorder=6)

# Línea continua inferior de cotas (Columna Izq - Luz Libre - Columna Der) con números debajo (text_below=True)
cota_lineal_mpl(ax11, x0_cad - c_izq_cad, y_bot_beam_cad, x0_cad, y_bot_beam_cad, y_cota_bottom_cad, text_below=True)
cota_lineal_mpl(ax11, x0_cad, y_bot_beam_cad, x0_cad + L_cad, y_bot_beam_cad, y_cota_bottom_cad, text_below=True)
cota_lineal_mpl(ax11, x0_cad + L_cad, y_bot_beam_cad, x0_cad + L_cad + c_der_cad, y_bot_beam_cad, y_cota_bottom_cad, text_below=True)

# Cota vertical izquierda de peralte de viga
cota_lineal_mpl(ax11, x0_cad - c_izq_cad, y_bot_beam_cad, x0_cad - c_izq_cad, y_top_cad, x0_cad - c_izq_cad - 0.14, rot_deg=90.0)

# 8. Título de Viga Alineado a la Izquierda y Subrayado (idéntico al plano AutoCAD)
nombre_clean_cad = viga_nombre.split('(')[0].strip()
if nombre_clean_cad.endswith("-"):
    nombre_clean_cad = nombre_clean_cad[:-1].strip()
b_cm_cad = int(round(b))
h_cm_cad = int(round(h))
if not (nombre_clean_cad.upper().startswith("VIGA") or nombre_clean_cad.upper().startswith("VS")):
    texto_titulo_cad = f"VIGA {nombre_clean_cad} (.{b_cm_cad:02d}x.{h_cm_cad:02d})"
else:
    texto_titulo_cad = f"{nombre_clean_cad} (.{b_cm_cad:02d}x.{h_cm_cad:02d})"

y_tit_viga_cad = y_cota_bottom_cad - 0.32
x_tit_viga_cad = x0_cad - c_izq_cad
ax11.text(x_tit_viga_cad, y_tit_viga_cad, texto_titulo_cad,
          ha='left', va='bottom', fontsize=9.2, fontweight='bold', color='#0f172a', zorder=6)
# Subrayado proporcional exacto al ancho del título
w_sub_cad = len(texto_titulo_cad) * 0.052
ax11.plot([x_tit_viga_cad, x_tit_viga_cad + w_sub_cad],
          [y_tit_viga_cad - 0.018, y_tit_viga_cad - 0.018],
          color='#0f172a', lw=1.35, zorder=6)

# 9. Cortes Transversales Bajo el Alzado (geometría y posiciones exactas de generador_planos_autocad.py)
y_top_secc_cad = y_tit_viga_cad - 0.40
pto_secc_y_cad = y_top_secc_cad - h_cad

sep_min_cortes_cad = 1.45
sep_cortes_cad = max(sep_min_cortes_cad, (L_cad - b_cad) / 2.0)
x_mid_alzado_cad = x0_cad + (L_cad / 2.0)
x_s2_cad = x_mid_alzado_cad - (b_cad / 2.0)
x_s1_cad = x_s2_cad - sep_cortes_cad
x_s3_cad = x_s2_cad + sep_cortes_cad

def dibujar_seccion_plano_mpl(ax, x_pos, y_pos, cant_sup_s, cant_inf_s, txt_sup_s, txt_inf_s, tiene_piel_s=True):
    # 1. Contorno y relleno de concreto
    ax.add_patch(patches.Rectangle((x_pos, y_pos), b_cad, h_cad,
                                   fill=True, color='#f8fafc', ec='#1e293b', lw=1.5, zorder=1))
    # 2. Estribo perimetral CONTINUO (nunca segmentado) con barras apoyadas en su cara interna
    rec_s = 0.035
    r_bar_s = 0.0122
    r_piel_s = 0.0085
    pad_est_s = 0.0042

    xs1_s, xs2_s = x_pos + rec_s, x_pos + b_cad - rec_s
    ys1_s, ys2_s = y_pos + rec_s, y_pos + h_cad - rec_s

    rect_est_s = patches.FancyBboxPatch(
        (xs1_s, ys1_s), xs2_s - xs1_s, ys2_s - ys1_s,
        boxstyle=f"round,pad=0.0,rounding_size={r_bar_s + pad_est_s:.4f}",
        fill=False, edgecolor='#047857', lw=1.85, zorder=3
    )
    ax.add_patch(rect_est_s)

    xc_l_s = xs1_s + pad_est_s + r_bar_s
    xc_r_s = xs2_s - pad_est_s - r_bar_s
    yc_t_s = ys2_s - pad_est_s - r_bar_s
    yc_b_s = ys1_s + pad_est_s + r_bar_s

    # Ganchos sísmicos a 135° en esquina superior izquierda (continuos)
    L_hk_s = 0.038
    ax.plot([xc_l_s - 0.005, xc_l_s - 0.005 + L_hk_s], [yc_t_s - 0.009, yc_t_s - 0.009 - L_hk_s],
            color='#047857', lw=1.5, solid_capstyle='round', zorder=2)
    ax.plot([xc_l_s + 0.009, xc_l_s + 0.009 + L_hk_s], [yc_t_s + 0.005, yc_t_s + 0.005 - L_hk_s],
            color='#047857', lw=1.5, solid_capstyle='round', zorder=2)

    # 3. Barras longitudinales apoyadas exactamente contra el estribo
    for xi_s in np.linspace(xc_l_s, xc_r_s, max(2, cant_sup_s)):
        ax.add_patch(patches.Circle((xi_s, yc_t_s), r_bar_s, color='#dc2626', ec='#0f172a', lw=0.65, zorder=5))
    for xi_s in np.linspace(xc_l_s, xc_r_s, max(2, cant_inf_s)):
        ax.add_patch(patches.Circle((xi_s, yc_b_s), r_bar_s, color='#2563eb', ec='#0f172a', lw=0.65, zorder=5))

    if tiene_piel_s and txt_piel != "-":
        for yp_s in np.linspace(yc_b_s + 0.085, yc_t_s - 0.085, 3):
            ax.add_patch(patches.Circle((xs1_s + pad_est_s + r_piel_s, yp_s), r_piel_s,
                                        color='#047857', ec='#0f172a', lw=0.55, zorder=5))
            ax.add_patch(patches.Circle((xs2_s - pad_est_s - r_piel_s, yp_s), r_piel_s,
                                        color='#047857', ec='#0f172a', lw=0.55, zorder=5))

    # 4. Rotulación de acero arriba y abajo de la sección (idéntica a generador_planos_autocad.py)
    if txt_sup_s and txt_sup_s not in ('-', 'None'):
        ax.text(x_pos + b_cad / 2.0, y_pos + h_cad + 0.055, txt_sup_s,
                ha='center', va='bottom', fontsize=7.4, fontweight='bold', color='#b91c1c', zorder=6)
    if txt_inf_s and txt_inf_s not in ('-', 'None'):
        ax.text(x_pos + b_cad / 2.0, y_pos - 0.055, txt_inf_s,
                ha='center', va='top', fontsize=7.4, fontweight='bold', color='#1d4ed8', zorder=6)

    # 5. Cotas exteriores (ancho b abajo y peralte h a la izquierda, sin textos CORTE 1-1)
    cota_lineal_mpl(ax, x_pos, y_pos, x_pos + b_cad, y_pos, y_pos - 0.16, text_below=True)
    cota_lineal_mpl(ax, x_pos, y_pos, x_pos, y_pos + h_cad, x_pos - 0.13, rot_deg=90.0)

dibujar_seccion_plano_mpl(ax11, x_s1_cad, pto_secc_y_cad, cant_c1_sup, cant_c1_inf, txt_c1_sup, txt_c1_inf, tiene_piel_torsion)
dibujar_seccion_plano_mpl(ax11, x_s2_cad, pto_secc_y_cad, cant_c2_sup, cant_c2_inf, txt_sup_cont, txt_c2_inf, tiene_piel_torsion)
dibujar_seccion_plano_mpl(ax11, x_s3_cad, pto_secc_y_cad, cant_c3_sup, cant_c3_inf, txt_c3_sup, txt_c3_inf, tiene_piel_torsion)

ax11.set_xlim(-0.35, x0_cad + L_cad + c_der_cad + 0.25)
ax11.set_ylim(pto_secc_y_cad - 0.28, y_dim_sup_cad + 0.18)
ax11.set_title("Figura 11 – Plano Estructural de Armado de Viga",
               fontsize=10.5, fontweight='bold', pad=10, color='#0f172a')
ax11.axis('off')

fig11.tight_layout()
fig11.savefig(ruta_salida('11_plano_viga.png'), dpi=300, bbox_inches='tight')
plt.close(fig11)
print("   [+] Figura 11 guardada: 11_plano_viga.png")



'''
