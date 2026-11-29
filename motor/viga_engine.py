# -*- coding: utf-8 -*-
"""
Fachada / orquestador maestro del motor de vigas continuas.

Expone una única función pura de alto nivel, preparada para FastAPI o IPC (Electron):

    disenar_viga_continua(input_dto, config=None, generar_autocad=False) -> dict

Flujo: DTO (etabs/schemas) → VigaContinua → DetalladorContinuo → ExportadorJSON → [AutoCAD en vivo].
El motor analítico no importa librerías gráficas ni CAD: el generador de AutoCAD se importa de forma
diferida solo cuando ``generar_autocad=True``.
"""

from __future__ import annotations

import dataclasses
from typing import Any, Dict, List, Optional, Tuple, Union

from .core.viga_continua import VigaContinua
from .etabs.schemas import ConfiguracionArmado, VigaContinuaInputDTO
from .export.json_exporter import ExportadorJSONVigaContinua

EntradaViga = Union[VigaContinuaInputDTO, Dict[str, Any]]


def _resolver_entrada(input_dto: EntradaViga, config: Optional[Union[ConfiguracionArmado, Dict[str, Any]]]
                      ) -> VigaContinuaInputDTO:
    """Acepta un DTO o un dict JSON y aplica (sin mutar la entrada) una configuración opcional."""
    dto = VigaContinuaInputDTO.from_dict(input_dto) if isinstance(input_dto, dict) else input_dto
    if config is None:
        return dto
    cfg = ConfiguracionArmado.from_dict(config) if isinstance(config, dict) else config
    return dataclasses.replace(dto, config=cfg)


def generar_plano_autocad(payload: Dict[str, Any], punto: Optional[Tuple[float, float, float]] = None,
                          escala_secciones: float = 1.0) -> Dict[str, Any]:
    """Dibuja el plano en el AutoCAD activo. Nunca lanza excepción: retorna el estado del intento."""
    try:
        from .cad.autocad_continuo_engine import GeneradorPlanoContinuoAutoCAD
    except ImportError as exc:
        return {"generado": False, "mensaje": f"win32com/pywin32 no disponible: {exc}"}
    try:
        gen = GeneradorPlanoContinuoAutoCAD(escala_secciones=escala_secciones, estilos=payload.get("estilos_cad"))
        estado = gen.dibujar_plano_continuo(payload, punto=punto)
        if not estado.get("generado"):
            return estado
        estado["mensaje"] = "Plano dibujado en AutoCAD."
        return estado
    except Exception as exc:  # AutoCAD cerrado, sin documento, etc.
        return {"generado": False, "mensaje": f"No se pudo dibujar en AutoCAD: {exc}"}


def generar_dxf_viga(payload: Dict[str, Any], escala_secciones: float = 1.0) -> Dict[str, Any]:
    """Plano de la viga como texto .dxf (sin AutoCAD), para guardarlo en disco. Nunca lanza excepción."""
    try:
        from .cad.autocad_continuo_engine import GeneradorPlanoContinuoAutoCAD
        gen = GeneradorPlanoContinuoAutoCAD(escala_secciones=escala_secciones, estilos=payload.get("estilos_cad"))
        return {"generado": True, "contenido": gen.generar_dxf(payload).texto(), "mensaje": "Plano listo como .dxf."}
    except Exception as exc:
        return {"generado": False, "mensaje": f"No se pudo generar el DXF: {exc}"}


def generar_plano_vigas(payloads: List[Dict[str, Any]], punto: Optional[Tuple[float, float, float]] = None) -> Dict[str, Any]:
    """Varias vigas en el AutoCAD activo con un solo clic, apiladas hacia abajo. Nunca lanza excepción."""
    try:
        from .cad.autocad_continuo_engine import GeneradorPlanoContinuoAutoCAD
        gen = GeneradorPlanoContinuoAutoCAD(estilos=payloads[0].get("estilos_cad") if payloads else None)
        estado = gen.dibujar_planos_continuos(payloads, punto=punto)
        if estado.get("generado"):
            estado["mensaje"] = f"{len(payloads)} viga(s) dibujadas en AutoCAD."
        return estado
    except Exception as exc:
        return {"generado": False, "mensaje": f"No se pudo dibujar en AutoCAD: {exc}"}


def generar_dxf_vigas(payloads: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Varias vigas como texto .dxf, apiladas. Nunca lanza excepción."""
    try:
        from .cad.autocad_continuo_engine import GeneradorPlanoContinuoAutoCAD
        gen = GeneradorPlanoContinuoAutoCAD(estilos=payloads[0].get("estilos_cad") if payloads else None)
        return {"generado": True, "contenido": gen.generar_dxf_varias(payloads).texto(), "mensaje": f"{len(payloads)} viga(s) listas como .dxf."}
    except Exception as exc:
        return {"generado": False, "mensaje": f"No se pudo generar el DXF: {exc}"}


def leer_estilos_autocad(nombres_capas: List[str], estilo_texto: str = "") -> Dict[str, Any]:
    """Lee del dibujo activo de AutoCAD las capas indicadas (color, tipo de línea, grosor) y el estilo de texto."""
    try:
        import win32com.client
    except ImportError as exc:
        return {"leido": False, "mensaje": f"win32com/pywin32 no disponible: {exc}", "capas": []}
    try:
        doc = win32com.client.GetActiveObject("AutoCAD.Application").ActiveDocument
    except Exception as exc:
        return {"leido": False, "mensaje": f"No hay un dibujo abierto en AutoCAD: {exc}", "capas": []}
    capas: List[Dict[str, Any]] = []
    for nombre in nombres_capas:
        try:
            lay = doc.Layers.Item(nombre)
        except Exception:
            continue
        lw = int(getattr(lay, "Lineweight", -3))
        capas.append({"nombre": nombre, "color": int(lay.Color), "linetype": str(lay.Linetype),
                      "lineweight": round(lw / 100.0, 2) if lw >= 0 else None})
    texto: Dict[str, Any] = {}
    if estilo_texto:
        try:
            st = doc.TextStyles.Item(estilo_texto)
            texto = {"fuente": str(st.fontFile), "factor_ancho": float(st.Width)}
        except Exception:
            pass
    return {"leido": True, "mensaje": f"{len(capas)} capas leídas de {doc.Name}.", "capas": capas, "texto": texto}


def disenar_viga_continua(input_dto: EntradaViga,
                          config: Optional[Union[ConfiguracionArmado, Dict[str, Any]]] = None,
                          generar_autocad: bool = False,
                          punto_insercion: Optional[Tuple[float, float, float]] = None,
                          n_puntos_curva: int = 200,
                          incluir_detallado: bool = True,
                          armado_fijo: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """
    Diseña y detalla una viga continua completa y retorna el payload JSON para el frontend.

    Args:
        input_dto: ``VigaContinuaInputDTO`` o su representación dict/JSON.
        config: configuración de armado que reemplaza a la del DTO (opcional).
        generar_autocad: si True, dibuja el plano en el AutoCAD activo (pide un clic si no hay punto).
        punto_insercion: punto (x, y, z) para omitir el clic interactivo.
        n_puntos_curva: puntos por tramo de las curvas analíticas.
        incluir_detallado: incluye el resultado completo del detallador bajo la clave 'detallado'.
        armado_fijo: {"barras": [...], "prohibidas": [...]} del lápiz mágico: barras que el usuario fijó y zonas
            donde quitó un bastón o balancín; el resto del armado se diseña alrededor.

    Returns:
        dict serializable a JSON con geometría, curvas, despiece, estribos, secciones, resumen
        normativo y el estado de la generación del plano en 'autocad'.
    """
    dto = _resolver_entrada(input_dto, config)
    viga = VigaContinua(dto)
    resultado = viga.disenar(armado_fijo)
    exportador = ExportadorJSONVigaContinua(viga, resultado, n_puntos_curva=n_puntos_curva)
    payload = exportador.exportar_a_json(incluir_detallado=incluir_detallado)
    for render, tramo in zip(payload["tramos_render"], dto.tramos):   # Tabla 3 de la memoria de cálculo
        if tramo.casos:
            render["casos"], render["x_casos"], render["caso_sismo"] = tramo.casos, tramo.x, tramo.caso_sismo
    payload["autocad"] = (generar_plano_autocad(payload, punto=punto_insercion) if generar_autocad
                          else {"generado": False, "mensaje": "Generación de plano desactivada (generar_autocad=False)."})
    return payload
