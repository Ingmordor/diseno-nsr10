# -*- coding: utf-8 -*-
"""
Plano de cimentación en AutoCAD (COM, en vivo) o como .dxf, con las capas y estilos del diálogo «Exportar a AutoCAD».

El plano llega ya armado como primitivas en metros (desktop_app/src/lib/planoCimentacion.ts): la planta con el armado
total de cada zapata, el cuadro de zapatas, las notas y la elevación y sección de cada viga de cimentación, a 1:50. Es
el mismo plano que la app muestra con «Mostrar: Plano» en la planta de la base. Este módulo solo lo ubica en el punto de
inserción y lo dibuja con el mismo traductor de primitivas que el cuadro de placas.
"""

from __future__ import annotations

from typing import Any, Dict, Optional, Tuple

from .autocad_muro_engine import GeneradorPlanoMurosAutoCAD, PlanoMuro

Punto = Tuple[float, float, float]


def generar_plano_cimentacion(plano: PlanoMuro, estilos: Optional[Dict[str, Any]] = None,
                              punto: Optional[Punto] = None) -> Dict[str, Any]:
    """Dibuja el plano de cimentación en el AutoCAD activo. Nunca lanza excepción: retorna el estado."""
    try:
        g = GeneradorPlanoMurosAutoCAD(estilos=estilos, placas_por_fila=1)
        estado = g.insertar_plano(lambda x, y: g._dibujar([plano], x, y), punto,
                                  "Seleccione el punto de inserción del plano de cimentación:")
        if estado.get("generado"):
            estado["mensaje"] = "Plano de cimentación dibujado en AutoCAD."
        return estado
    except Exception as exc:   # AutoCAD cerrado, sin documento, etc.
        return {"generado": False, "mensaje": f"No se pudo dibujar en AutoCAD: {exc}"}


def generar_dxf_cimentacion(plano: PlanoMuro, estilos: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Plano de cimentación como texto .dxf (sin AutoCAD), para guardarlo en disco."""
    try:
        return {"generado": True, "contenido": GeneradorPlanoMurosAutoCAD(estilos=estilos, placas_por_fila=1).generar_dxf([plano]).texto(),
                "mensaje": "Plano de cimentación listo como .dxf."}
    except Exception as exc:
        return {"generado": False, "mensaje": f"No se pudo generar el DXF: {exc}"}
