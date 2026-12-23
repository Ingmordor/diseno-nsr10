# -*- coding: utf-8 -*-
"""
Hojas de cimentación y de pórticos en AutoCAD (COM, en vivo) o como .dxf, con las capas y estilos del diálogo
«Exportar a AutoCAD».

La hoja llega ya armada en la app como una lista de planos de primitivas en metros, cada uno con su escala y ya ubicado
(desktop_app/src/lib/planoCimentacion.ts: la planta a 1:50 y el detalle de cada viga de cimentación a 1:25;
lib/planoPortico.ts: la elevación de un pórtico a 1:25), con sus achurados. Es lo mismo que muestra la app. Este módulo
solo la desplaza al punto de inserción (la esquina superior izquierda de la hoja) y la dibuja con el traductor de
primitivas del cuadro de placas, en un DXF en memoria que AutoCAD importa de una vez.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Sequence, Tuple, Union

from .autocad_muro_engine import GeneradorPlanoMurosAutoCAD, PlanoMuro

Punto = Tuple[float, float, float]

NOMBRES = {"cimentacion": "Plano de cimentación", "portico": "Detalle de pórtico", "losas": "Plano de losas",
           "albanileria": "Plano de albañilería", "escaleras": "Detalle de escaleras"}


def _lista(planos: Union[PlanoMuro, Sequence[PlanoMuro]]) -> List[PlanoMuro]:
    return [planos] if isinstance(planos, dict) else list(planos)   # type: ignore[list-item]


def dibujar_hoja(g: GeneradorPlanoMurosAutoCAD, planos: Sequence[PlanoMuro], x: float, y: float) -> Dict[str, Any]:
    """Los planos ya ubicados, con la esquina superior izquierda de la hoja en (x, y); cada uno a su escala."""
    if not planos:
        return {"generado": True, "planos": 0}
    x0 = min(float(p["caja"][0]) for p in planos)
    y1 = max(float(p["caja"][3]) for p in planos)
    for p in planos:
        g.dibujar_placa(p, x - x0, y - y1)
    return {"generado": True, "planos": len(planos)}


def generar_plano_cimentacion(planos: Union[PlanoMuro, Sequence[PlanoMuro]], estilos: Optional[Dict[str, Any]] = None,
                              punto: Optional[Punto] = None, tipo: str = "cimentacion") -> Dict[str, Any]:
    """Dibuja la hoja en el AutoCAD activo. Nunca lanza excepción: retorna el estado."""
    nombre = NOMBRES.get(tipo, NOMBRES["cimentacion"])
    try:
        lista = _lista(planos)
        g = GeneradorPlanoMurosAutoCAD(estilos=estilos, placas_por_fila=1)
        estado = g.insertar_plano(lambda x, y: dibujar_hoja(g, lista, x, y), punto,
                                  f"Seleccione el punto de inserción ({nombre.lower()}):")
        if estado.get("generado"):
            estado["mensaje"] = f"{nombre} dibujado en AutoCAD."
        return estado
    except Exception as exc:   # AutoCAD cerrado, sin documento, etc.
        return {"generado": False, "mensaje": f"No se pudo dibujar en AutoCAD: {exc}"}


def generar_dxf_cimentacion(planos: Union[PlanoMuro, Sequence[PlanoMuro]], estilos: Optional[Dict[str, Any]] = None,
                            tipo: str = "cimentacion") -> Dict[str, Any]:
    """La hoja como texto .dxf (sin AutoCAD), con la esquina superior izquierda en (0, 0)."""
    nombre = NOMBRES.get(tipo, NOMBRES["cimentacion"])
    try:
        g = GeneradorPlanoMurosAutoCAD(estilos=estilos, placas_por_fila=1)
        dxf = g.nuevo_dxf()
        dibujar_hoja(g, _lista(planos), 0.0, 0.0)
        return {"generado": True, "contenido": dxf.texto(), "mensaje": f"{nombre} listo como .dxf."}
    except Exception as exc:
        return {"generado": False, "mensaje": f"No se pudo generar el DXF: {exc}"}
