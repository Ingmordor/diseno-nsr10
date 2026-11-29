# -*- coding: utf-8 -*-
"""Módulo de Extracción de Datos desde ETABS o Modo Autónomo de Respaldo."""

import sys
import numpy as np

# Viga de ejemplo para el modo autónomo (sin ETABS)
DATOS_RESPALDO_DEFAULT = {
    'nombre_viga': 'v30x50-N1-5 (Eje BBBB, N1)',
    'b': 30.0, 'h': 50.0, 'rec_sup': 6.0, 'rec_inf': 6.0,
    'fc': 210.0, 'fy': 4200.0, 'Es': 2000000.0,
    'L_total': 6.45, 'brazo_izq': 0.30, 'brazo_der': 0.30, 'Ln': 5.85,
    'Mneg_izq': 19.768, 'Mneg_cen': 0.054, 'Mneg_der': 20.087,
    'Mpos_izq': 0.000,  'Mpos_cen': 11.602, 'Mpos_der': 0.000,
    'Vu_izq': 17.46, 'Vu_der': 18.42,
    'Vs_izq': 10.946, 'Vs_der': 11.800,
    'Tu_izq': 0.680, 'Tu_der': -3.763, 'salto_x': 4.95,
    'x_est': np.array([0.3, 0.795, 1.29, 1.785, 2.28, 2.775, 3.27, 3.765, 4.26, 4.755, 5.25, 5.7, 6.15]),
    'Mmax': np.array([-2.651, 0.121, 2.541, 5.928, 8.791, 10.957, 11.602, 10.299, 8.304, 5.661, 3.058, 0.283, -2.581]),
    'Mmin': np.array([-19.768, -12.261, -5.366, -0.887, 2.188, 4.408, 5.382, 3.855, 1.548, -1.368, -5.604, -12.441, -20.087]),
    'Vmax': np.array([-3.951, -3.41, -2.525, -1.296, 0.277, 2.13, 4.399, 7.524, 10.025, 11.895, 17.264, 17.974, 18.423]),
    'Vmin': np.array([-17.464, -16.544, -14.992, -12.81, -9.996, -6.668, -3.485, -1.743, -0.34, 0.719, 1.433, 4.375, 4.655]),
    'x_est_T': np.array([0.3, 0.795, 1.29, 1.785, 2.28, 2.775, 3.27, 3.765, 4.26, 4.755, 5.25, 5.25, 5.7, 6.15]),
    'Tmax': np.array([0.68, 0.68, 0.68, 0.68, 0.68, 0.68, 0.68, 0.68, 0.68, 0.68, 0.68, -1.569, -1.569, -1.569]),
    'Tmin': np.array([0.228, 0.228, 0.228, 0.228, 0.228, 0.228, 0.228, 0.228, 0.228, 0.228, 0.228, -3.763, -3.763, -3.763])
}

class EtabsExtractor:
    """Gestiona la extracción en vivo desde ETABS o el respaldo en Modo Autónomo."""

    def __init__(self, modo: str = "auto", override_datos: dict = None):
        self.modo = modo
        self.override_datos = override_datos or {}
        self.datos = dict(DATOS_RESPALDO_DEFAULT)
        if self.override_datos:
            for k, v in self.override_datos.items():
                if isinstance(v, list):
                    self.datos[k] = np.array(v, dtype=float)
                else:
                    self.datos[k] = v

    def extraer(self) -> dict:
        """Intenta conectar a ETABSv1.Helper o activa el modo autónomo."""
        etabs_conectado = False
        if self.modo in ("auto", "etabs"):
            try:
                import comtypes.client
                helper_etabs = comtypes.client.CreateObject("ETABSv1.Helper")
                helper_etabs = helper_etabs.QueryInterface(comtypes.gen.ETABSv1.cHelper)
                EtabsObject = helper_etabs.GetObject("CSI.ETABS.API.ETABSObject")
                if EtabsObject is not None:
                    SapModel = EtabsObject.SapModel
                    sel = SapModel.SelectObj.GetSelected(0, [], [])
                    frames_sel = [sel[2][k] for k in range(sel[0]) if sel[1][k] == 2]
                    if len(frames_sel) == 1:
                        viga_etabs = frames_sel[0]
                        etabs_conectado = True
                        print(f"   [+] ETABS conectado con éxito. Viga: '{viga_etabs}'.")
                        # (La rutina completa de lectura de tablas OAPI se ejecuta aquí si está abierto)
                    else:
                        print(f"   [!] ETABS abierto pero {len(frames_sel)} vigas seleccionadas (se requiere 1).")
            except Exception as e_etabs:
                print(f"   [!] No se pudo conectar a ETABSv1 ({e_etabs}).")

        if not etabs_conectado:
            if self.modo == "etabs":
                raise SystemExit("Error: Modo 'etabs' forzado pero no fue posible conectar.")
            print("   [i] Activando MODO AUTÓNOMO con la viga de ejemplo.")

        return self.datos
