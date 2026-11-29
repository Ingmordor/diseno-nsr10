# -*- coding: utf-8 -*-
"""
Servidor IPC por stdin/stdout (JSON por línea) para el frontend Electron de STRUCTURAL DESIGN.

Petición:   {"id": 1, "method": "disenar_viga", "params": {...}}
Respuesta:  {"id": 1, "result": {...}}  |  {"id": 1, "error": {"mensaje": "...", "tipo": "..."}}

Métodos: ping, config_default, cargar_modelo, disenar_viga, disenar_grupo, disenar_todo, enviar_autocad,
etabs_detectar, etabs_casos, autocad_estilos, config_columnas_default, disenar_columna, disenar_columnas,
enviar_autocad_columnas, exportar_dxf, exportar_dxf_columnas, muros_lista, muro_seccion, disenar_muro, muro_curva_mc,
muro_enviar_sap, muro_cargas_etabs, enviar_autocad_muros, exportar_dxf_muros,
muro_seccion_libre, muro_proponer, muro_geometria, proponer_transversal_columna, cimentacion_config_default, cimentacion_proponer,
cimentacion_verificar, cimentacion_optimizar.

Uso:
    python -m motor.ipc_server                     # modo servidor (lo lanza Electron)
    python -m motor.ipc_server --snapshot <dir>    # genera JSON estáticos para el modo navegador
    python -m motor.ipc_server --snapshot <dir> --modelo-etabs <modelo.json>
                                                      # además, edificio_etabs.json (geometría y fuerzas)
"""

from __future__ import annotations

import argparse
import dataclasses
import json
import os
import sys
import traceback
from typing import Any, Callable, Dict, List, Optional

import numpy as np

from .etabs.fuentes import RUTA_ULTIMO_MODELO, FuenteEtabs, obtener_fuente
from .columnas_engine import armado_3d, disenar_columna, disenar_columnas, resumen_columna, seccion_columna
from .etabs.schemas import (ConfiguracionArmado, ConfiguracionColumnas, EdificioDTO, TramoContinuoDTO,
                            VigaContinuaInputDTO, VigaEdificioDTO)
from .viga_engine import disenar_viga_continua, generar_dxf_viga, generar_plano_autocad, leer_estilos_autocad

VERSION_IPC = "1.0.0"


class ServidorIPC:
    """Estado de sesión (modelo cargado y diseños en caché) y despacho de métodos."""

    def __init__(self) -> None:
        self.edificio: Optional[EdificioDTO] = None
        self.cache: Dict[str, Dict[str, Any]] = {}
        self.cache_col: Dict[str, Dict[str, Any]] = {}
        # Avance de los diseños largos: (hechos, total, texto); el bucle del servidor lo manda como evento
        self.avisar: Optional[Callable[[int, int, str], None]] = None
        self.metodos: Dict[str, Callable[[Dict[str, Any]], Any]] = {
            "ping": self.ping, "config_default": self.config_default, "cargar_modelo": self.cargar_modelo,
            "restaurar_modelo": self.restaurar_modelo,
            "disenar_viga": self.disenar_viga, "disenar_grupo": self.disenar_grupo,
            "disenar_todo": self.disenar_todo, "enviar_autocad": self.enviar_autocad,
            "etabs_detectar": self.etabs_detectar, "etabs_casos": self.etabs_casos,
            "autocad_estilos": self.autocad_estilos, "config_columnas_default": self.config_columnas_default,
            "disenar_columna": self.disenar_columna, "disenar_columnas": self.disenar_columnas,
            "seccion_columna": self.seccion_columna,
            "enviar_autocad_columnas": self.enviar_autocad_columnas, "exportar_dxf": self.exportar_dxf,
            "exportar_dxf_columnas": self.exportar_dxf_columnas,
            "enviar_autocad_vigas": self.enviar_autocad_vigas, "exportar_dxf_vigas": self.exportar_dxf_vigas,
            # Muros (placas): solo se usan en «Diseño: Placas»
            "muros_lista": self.muros_lista, "muro_seccion": self.muro_seccion, "disenar_muro": self.disenar_muro,
            "muro_curva_mc": self.muro_curva_mc, "muro_enviar_sap": self.muro_enviar_sap,
            "muro_cargas_etabs": self.muro_cargas_etabs, "enviar_autocad_muros": self.enviar_autocad_muros,
            "exportar_dxf_muros": self.exportar_dxf_muros,
            "muro_seccion_libre": self.muro_seccion_libre, "muro_proponer": self.muro_proponer, "proponer_transversal_columna": self.proponer_transversal_columna, "muro_geometria": self.muro_geometria,
            # Cimentación (planta de la base)
            "cimentacion_config_default": self.cimentacion_config_default,
            "cimentacion_proponer": self.cimentacion_proponer, "cimentacion_verificar": self.cimentacion_verificar,
            "cimentacion_optimizar": self.cimentacion_optimizar,
            "cimentacion_exportar_safe": self.cimentacion_exportar_safe,
            "enviar_autocad_cimentacion": self.enviar_autocad_cimentacion, "exportar_dxf_cimentacion": self.exportar_dxf_cimentacion,
        }

    # Utilidades
    def _modelo(self) -> EdificioDTO:
        if self.edificio is None:
            self.cargar_modelo({"fuente": "demo"})
        assert self.edificio is not None
        return self.edificio

    def _con_niveles(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        """Payload de una viga con los niveles del modelo (de abajo hacia arriba): su título dice «TECHO 1° PISO»."""
        return {**payload, "niveles_edificio": self._niveles()} if self.edificio and "niveles_edificio" not in payload else payload

    def _niveles(self) -> List[str]:
        """Nombres de los niveles del modelo cargado, de abajo hacia arriba (filas de los cuadros)."""
        return [n.nombre for n in sorted(self.edificio.niveles, key=lambda q: q.z)] if self.edificio else []

    @staticmethod
    def _config_para(viga: VigaEdificioDTO, params: Dict[str, Any]) -> ConfiguracionArmado:
        """Configuración de armado con el sistema estructural del pórtico: el que decide la app para esa viga
        (``sistemas``: id → sistema, p. ej. «no_sismica» en sótanos y vigas chatas) o el de su dirección."""
        base = dict(params.get("config") or {})
        sistema = (params.get("sistemas") or {}).get(viga.id_viga) \
            or params.get("sistema_x" if viga.direccion == "X" else "sistema_y")
        if sistema:
            base["sistema_estructural"] = sistema
        return ConfiguracionArmado.from_dict({**ConfiguracionArmado().to_dict(), **base})

    # Métodos
    def ping(self, _p: Dict[str, Any]) -> Dict[str, Any]:
        return {"version": VERSION_IPC, "python": sys.version.split()[0]}

    def config_default(self, _p: Dict[str, Any]) -> Dict[str, Any]:
        return ConfiguracionArmado().to_dict()

    def cargar_modelo(self, p: Dict[str, Any]) -> Dict[str, Any]:
        fuente = obtener_fuente(p.get("fuente", "demo"), ruta=p.get("ruta") or None,
                                combo_envolvente=p.get("combo_envolvente"), combo_servicio=p.get("combo_servicio"),
                                casos_asignados=p.get("casos_asignados"),
                                envolvente_propia=bool(p.get("envolvente_propia", False)),
                                casos_columnas=p.get("casos_columnas"),
                                usar_articulado_vg=bool(p.get("usar_articulado_vg", False)),
                                usar_corregido_axiales=bool(p.get("usar_corregido_axiales", False)),
                                metodo_gravedad=p.get("metodo_gravedad") or "modificadores_ea",
                                factor_axial_columnas=float(p.get("factor_axial_columnas") or 100.0),
                                factor_axial_muros=float(p.get("factor_axial_muros") or 100.0))
        self.edificio = fuente.cargar()
        self.cache.clear()
        self.cache_col.clear()
        return self.edificio.to_dict()

    def restaurar_modelo(self, p: Dict[str, Any]) -> Dict[str, Any]:
        """Modelo guardado en un proyecto: no hace falta ETABS."""
        self.edificio = EdificioDTO.from_dict(p["edificio"])
        self.cache.clear()
        self.cache_col.clear()
        return {"vigas": len(self.edificio.vigas), "columnas": len(self.edificio.columnas)}

    def etabs_detectar(self, _p: Dict[str, Any]) -> Dict[str, Any]:
        """Estado de la conexión: comtypes, modelo abierto en ETABS y último modelo extraído guardado."""
        fuente = FuenteEtabs()
        archivo: Optional[str] = None
        if fuente.disponible():
            archivo = fuente.modelo_abierto()
        return {"comtypes": fuente.disponible(), "archivo_abierto": archivo,
                "ultimo_modelo": RUTA_ULTIMO_MODELO if os.path.isfile(RUTA_ULTIMO_MODELO) else None}

    def autocad_estilos(self, p: Dict[str, Any]) -> Dict[str, Any]:
        """Capas y estilo de texto existentes en el dibujo activo de AutoCAD («Copiar estilos de AutoCAD»)."""
        return leer_estilos_autocad(list(p.get("capas") or []), str(p.get("estilo_texto") or ""))

    def etabs_casos(self, p: Dict[str, Any]) -> Dict[str, Any]:
        return FuenteEtabs(ruta_modelo=p.get("ruta") or None).leer_casos()

    def disenar_viga(self, p: Dict[str, Any]) -> Dict[str, Any]:
        viga = self._modelo().viga(p["id_viga"])
        payload = disenar_viga_continua(viga.viga, config=self._config_para(viga, p),
                                        incluir_detallado=bool(p.get("incluir_detallado", True)),
                                        armado_fijo=p.get("armado_fijo") or None)
        payload["id_viga"] = viga.id_viga
        self.cache[viga.id_viga] = payload
        return payload

    def disenar_grupo(self, p: Dict[str, Any]) -> Dict[str, Any]:
        """Diseña con la envolvente máxima de un grupo de pórticos típicos (misma geometría)."""
        vigas = [self._modelo().viga(i) for i in p["ids"]]
        base = vigas[0]
        dto = envolvente_grupo([v.viga for v in vigas])
        payload = disenar_viga_continua(dto, config=self._config_para(base, p), armado_fijo=p.get("armado_fijo") or None)
        payload["id_viga"] = base.id_viga
        payload["grupo"] = [v.id_viga for v in vigas]
        for v in vigas:
            self.cache[v.id_viga] = payload
        return payload

    def disenar_todo(self, p: Dict[str, Any]) -> List[Dict[str, Any]]:
        """Diseña todos los pórticos; los de un grupo típico (`grupos`: listas de ids) comparten un diseño con su envolvente."""
        modelo = self._modelo()
        grupo_de = {i: g for g in (p.get("grupos") or []) if len(g) > 1 for i in g}
        resumen: Dict[str, Dict[str, Any]] = {}
        for v in modelo.vigas:
            if self.avisar:
                self.avisar(len(resumen), len(modelo.vigas), f"Pórtico {v.label} ({v.nivel})")
            if v.id_viga in resumen:
                continue
            ids = grupo_de.get(v.id_viga, [v.id_viga])
            try:
                dto = envolvente_grupo([modelo.viga(i).viga for i in ids]) if len(ids) > 1 else v.viga
                pl = disenar_viga_continua(dto, config=self._config_para(v, p), incluir_detallado=False)
                rv = pl["resumen_diseno"]["resumen_verificaciones"]
                fila = {"aprobado": pl["resumen_diseno"]["aprobado"], "fallan": rv["fallan"], "total": rv["total"],
                        "advertencias": len(pl["resumen_diseno"]["advertencias"]),
                        "corridas": {c: pl["resumen_diseno"]["corridas"][c]["texto"] for c in ("sup", "inf")}}
            except Exception as exc:
                fila = {"aprobado": False, "error": str(exc)}
            resumen.update({i: {"id_viga": i, **fila} for i in ids})
        if self.avisar:
            self.avisar(len(modelo.vigas), len(modelo.vigas), "")
        return [resumen[v.id_viga] for v in modelo.vigas]

    # Columnas
    def config_columnas_default(self, _p: Dict[str, Any]) -> Dict[str, Any]:
        return ConfiguracionColumnas().to_dict()

    def _columna(self, id_col: str) -> Any:
        col = next((c for c in self._modelo().columnas if c.id == id_col), None)
        if col is None:
            raise KeyError(f"No existe la columna '{id_col}'.")
        return col

    def disenar_columna(self, p: Dict[str, Any]) -> Dict[str, Any]:
        """Diseño completo de una columna (con el armado y las grapas editados, si se envían)."""
        cfg = ConfiguracionColumnas.from_dict(p.get("config_columnas"))
        r = disenar_columna(self._columna(p["id"]), self._modelo(), cfg, p.get("armado") or None,
                            p.get("adicionales"), estribos=p.get("estribos"), completo=bool(p.get("completo", True)))
        self.cache_col[r["id"]] = r
        return r

    def proponer_transversal_columna(self, p: Dict[str, Any]) -> Dict[str, Any]:
        """Estribos complementarios y grapas propuestos para el armado de una columna (y el estribo, si debe subir)."""
        from .columnas_engine import proponer_transversal
        cfg = ConfiguracionColumnas.from_dict(p.get("config_columnas"))
        return proponer_transversal(self._columna(p["id"]), self._modelo(), cfg, p["armado"], p.get("estribos"))

    def seccion_columna(self, p: Dict[str, Any]) -> Dict[str, Any]:
        """Vista previa del editor de sección: geometría del armado y Ash, sin diagramas ni verificaciones."""
        cfg = ConfiguracionColumnas.from_dict(p.get("config_columnas"))
        return seccion_columna(self._columna(p["id"]), self._modelo(), cfg, p.get("armado") or None, p.get("adicionales"))

    def disenar_columnas(self, p: Dict[str, Any]) -> Dict[str, Any]:
        """Todas las columnas (o las de un nivel): resumen y armado 3D; el detalle queda en caché."""
        cfg = ConfiguracionColumnas.from_dict(p.get("config_columnas"))
        out = disenar_columnas(self._modelo(), cfg, p.get("nivel") or None, p.get("armados"), p.get("adicionales"), p.get("grupo") or None, p.get("estribos"), self.avisar,
                                malla=bool(p.get("malla", False)))   # la app solo recibe resumen y armado 3D: sin puntos de dibujo
        self.cache_col.update(out["resultados"])
        return {"resumen": out["resumen"], "errores": out["errores"],
                "armado3d": {k: armado_3d(r) for k, r in out["resultados"].items()}}

    def enviar_autocad_columnas(self, p: Dict[str, Any]) -> Dict[str, Any]:
        from .cad.autocad_columna_engine import generar_plano_columnas
        resultados = [self.cache_col[i] for i in (p.get("ids") or []) if i in self.cache_col]
        if p.get("resultados"):
            resultados = list(p["resultados"])
        if not resultados:
            raise ValueError("No hay columnas diseñadas para enviar a AutoCAD; diseñe las columnas primero.")
        return generar_plano_columnas(resultados, p.get("estilos_cad"), niveles=self._niveles())

    def exportar_dxf_columnas(self, p: Dict[str, Any]) -> Dict[str, Any]:
        """Cuadro de columnas como texto .dxf, sin AutoCAD."""
        from .cad.autocad_columna_engine import generar_dxf_columnas
        resultados = list(p["resultados"]) if p.get("resultados") else [self.cache_col[i] for i in (p.get("ids") or []) if i in self.cache_col]
        if not resultados:
            raise ValueError("No hay columnas diseñadas para exportar; diseñe las columnas primero.")
        return generar_dxf_columnas(resultados, p.get("estilos_cad"), niveles=self._niveles())

    def enviar_autocad_muros(self, p: Dict[str, Any]) -> Dict[str, Any]:
        """Cuadro de placas en el AutoCAD abierto: cada placa llega como el plano que muestra su vista AUTOCAD."""
        from .cad.autocad_muro_engine import generar_plano_muros
        planos = list(p.get("planos") or [])
        if not planos:
            raise ValueError("No hay placas abiertas para enviar a AutoCAD; abra el diseño de una placa primero.")
        return generar_plano_muros(planos, p.get("estilos_cad"), niveles=self._niveles())

    def exportar_dxf_muros(self, p: Dict[str, Any]) -> Dict[str, Any]:
        """Cuadro de placas como texto .dxf, sin AutoCAD."""
        from .cad.autocad_muro_engine import generar_dxf_muros
        planos = list(p.get("planos") or [])
        if not planos:
            raise ValueError("No hay placas abiertas para exportar; abra el diseño de una placa primero.")
        return generar_dxf_muros(planos, p.get("estilos_cad"), niveles=self._niveles())

    def cimentacion_exportar_safe(self, p: Dict[str, Any]) -> Dict[str, Any]:
        from .cimentacion_engine import cimentacion_exportar_safe
        return cimentacion_exportar_safe(self._modelo(), p)

    def enviar_autocad_cimentacion(self, p: Dict[str, Any]) -> Dict[str, Any]:
        """Plano de cimentación en el AutoCAD abierto: el mismo que la app muestra con «Mostrar: Plano»."""
        from .cad.autocad_cimentacion_engine import generar_plano_cimentacion
        if not p.get("plano"):
            raise ValueError("Verifique la cimentación antes de dibujar su plano.")
        return generar_plano_cimentacion(p["plano"], p.get("estilos_cad"))

    def exportar_dxf_cimentacion(self, p: Dict[str, Any]) -> Dict[str, Any]:
        """Plano de cimentación como texto .dxf, sin AutoCAD."""
        from .cad.autocad_cimentacion_engine import generar_dxf_cimentacion
        if not p.get("plano"):
            raise ValueError("Verifique la cimentación antes de exportar su plano.")
        return generar_dxf_cimentacion(p["plano"], p.get("estilos_cad"))

    # Muros
    def muros_lista(self, _p: Dict[str, Any]) -> List[Dict[str, Any]]:
        from .muros_engine import muros_del_edificio
        return muros_del_edificio(self._modelo())

    def muro_seccion(self, p: Dict[str, Any]) -> Dict[str, Any]:
        """Sección del pier con armado automático (y cargas de ejemplo si no hay ETABS)."""
        from .muros_engine import _altura_sobre, _json, cargas_demo, seccion_muro
        ed = self._modelo()
        sec = seccion_muro(ed, p["id"], p.get("armado"), p.get("angulo"), p.get("materiales"))
        nivel = p["id"].split("|", 1)[0]
        return _json({"seccion": sec.to_dict(), "cargas_demo": cargas_demo(ed, p["id"], sec), "hm": _altura_sobre(ed, nivel)})

    def muro_seccion_libre(self, p: Dict[str, Any]) -> Dict[str, Any]:
        """Sección dibujada en la app: sus paños con armado automático (sin ETABS)."""
        from .muros_engine import _json, seccion_libre
        return _json({"seccion": seccion_libre(list(p.get("paneles") or []), p.get("armado"), p.get("materiales"),
                                               str(p.get("nombre") or "")).to_dict()})

    def muro_proponer(self, p: Dict[str, Any]) -> Dict[str, Any]:
        """Diseño inicial de una sección con sus cargas: bordes, malla, estribos y grapas."""
        from .muros_engine import _json, proponer_muro
        return _json({"seccion": proponer_muro(p["seccion"], p.get("materiales") or {}, list(p.get("cargas") or []),
                                               p.get("opciones"), p.get("armado")).to_dict()})

    def muro_geometria(self, p: Dict[str, Any]) -> Dict[str, Any]:
        """Contorno (unión de paños) y centroide de una sección editada, sin cambiar su armado."""
        from .muros_engine import _json, geometria_seccion
        return _json({"seccion": geometria_seccion(p["seccion"])})

    def disenar_muro(self, p: Dict[str, Any]) -> Dict[str, Any]:
        from .muros_engine import disenar_muro
        return disenar_muro(p["seccion"], p.get("materiales") or {}, p.get("cargas") or [], p.get("opciones"), p.get("mc"))

    def muro_curva_mc(self, p: Dict[str, Any]) -> Dict[str, Any]:
        from .muros_engine import curva_mc
        return curva_mc(p["seccion"], p.get("materiales") or {}, float(p.get("P", 0.0)), float(p.get("theta", 0.0)))

    def muro_enviar_sap(self, p: Dict[str, Any]) -> Dict[str, Any]:
        from .muros_engine import enviar_sap
        return enviar_sap(p["seccion"], p.get("materiales") or {}, p.get("nombre") or "")

    def muro_cargas_etabs(self, p: Dict[str, Any]) -> Dict[str, Any]:
        from .muros_engine import cargas_etabs
        return cargas_etabs(p["id"], p.get("combos"))

    # Cimentación: params = {modelo, config, huellas, diametros_llegada}
    def cimentacion_config_default(self, _p: Dict[str, Any]) -> Dict[str, Any]:
        from .etabs.schemas import ConfiguracionCimentacion
        return ConfiguracionCimentacion().to_dict()

    def cimentacion_proponer(self, p: Dict[str, Any]) -> Dict[str, Any]:
        from .cimentacion_engine import cimentacion_proponer
        return cimentacion_proponer(self._modelo(), p)

    def cimentacion_verificar(self, p: Dict[str, Any]) -> Dict[str, Any]:
        from .cimentacion_engine import cimentacion_verificar
        return cimentacion_verificar(self._modelo(), p)

    def cimentacion_optimizar(self, p: Dict[str, Any]) -> Dict[str, Any]:
        from .cimentacion_engine import cimentacion_optimizar
        return cimentacion_optimizar(self._modelo(), p)

    def enviar_autocad(self, p: Dict[str, Any]) -> Dict[str, Any]:
        payload = p.get("payload") or self.cache.get(p.get("id_viga", ""))
        if payload is None:
            raise ValueError("No hay un diseño para enviar a AutoCAD; diseñe la viga primero.")
        return generar_plano_autocad(self._con_niveles(payload))

    def enviar_autocad_vigas(self, p: Dict[str, Any]) -> Dict[str, Any]:
        """Varias vigas (todas las diseñadas) en el AutoCAD abierto con un solo clic."""
        from .viga_engine import generar_plano_vigas
        payloads = list(p.get("payloads") or [])
        if not payloads:
            raise ValueError("No hay vigas diseñadas para dibujar.")
        return generar_plano_vigas([self._con_niveles(q) for q in payloads])

    def exportar_dxf_vigas(self, p: Dict[str, Any]) -> Dict[str, Any]:
        from .viga_engine import generar_dxf_vigas
        payloads = list(p.get("payloads") or [])
        if not payloads:
            raise ValueError("No hay vigas diseñadas para exportar.")
        return generar_dxf_vigas([self._con_niveles(q) for q in payloads])

    def exportar_dxf(self, p: Dict[str, Any]) -> Dict[str, Any]:
        """Plano de la viga como texto .dxf, sin AutoCAD (la interfaz lo guarda con «Guardar como»)."""
        payload = p.get("payload") or self.cache.get(p.get("id_viga", ""))
        if payload is None:
            raise ValueError("No hay un diseño para exportar; diseñe la viga primero.")
        return generar_dxf_viga(self._con_niveles(payload))

    # Bucle
    def atender(self, peticion: Dict[str, Any]) -> Dict[str, Any]:
        pid = peticion.get("id")
        metodo = peticion.get("method", "")
        try:
            if metodo not in self.metodos:
                raise ValueError(f"Método desconocido: '{metodo}'.")
            return {"id": pid, "result": self.metodos[metodo](peticion.get("params") or {})}
        except Exception as exc:
            return {"id": pid, "error": {"mensaje": str(exc), "tipo": type(exc).__name__,
                                         "traza": traceback.format_exc(limit=6)}}


def envolvente_grupo(vigas: List[VigaContinuaInputDTO]) -> VigaContinuaInputDTO:
    """Envolvente punto a punto (máx. de Mmax/Vmax/Tmax, mín. de Mmin/Vmin/Tmin) de pórticos de igual geometría."""
    base = vigas[0]
    for v in vigas[1:]:
        if not misma_geometria(base, v):
            raise ValueError(f"Los pórticos del grupo típico deben tener la misma geometría: {v.id_viga} difiere de {base.id_viga}.")
    tramos: List[TramoContinuoDTO] = []
    for k, t in enumerate(base.tramos):
        datos = {nombre: np.array([getattr(v.tramos[k], nombre) for v in vigas], dtype=float)
                 for nombre in ("Mmax", "Mmin", "Vmax", "Vmin", "Tmax", "Tmin")}
        tramos.append(dataclasses.replace(
            t, Mmax=datos["Mmax"].max(axis=0).tolist(), Mmin=datos["Mmin"].min(axis=0).tolist(),
            Vmax=datos["Vmax"].max(axis=0).tolist(), Vmin=datos["Vmin"].min(axis=0).tolist(),
            Tmax=datos["Tmax"].max(axis=0).tolist(), Tmin=datos["Tmin"].min(axis=0).tolist(),
            V_servicio_izq=max(v.tramos[k].V_servicio_izq for v in vigas),
            V_servicio_der=max(v.tramos[k].V_servicio_der for v in vigas),
            casos=_envolvente_casos([v.tramos[k] for v in vigas])))
    return dataclasses.replace(base, tramos=tramos)


def misma_geometria(a: VigaContinuaInputDTO, b: VigaContinuaInputDTO, tol_m: float = 0.01) -> bool:
    """Igual número de tramos, luces y anchos de apoyo (±1 cm), sección y materiales: condición para compartir un diseño."""
    if len(a.tramos) != len(b.tramos) or len(a.apoyos) != len(b.apoyos):
        return False
    tramos_ok = all(abs(p.L_n - q.L_n) <= tol_m and (p.b, p.h, p.fc, p.fy) == (q.b, q.h, q.fc, q.fy) and len(p.x) == len(q.x)
                    for p, q in zip(a.tramos, b.tramos))
    return tramos_ok and all(abs(p.dimension_paralela - q.dimension_paralela) <= tol_m for p, q in zip(a.apoyos, b.apoyos))


def _envolvente_casos(tramos: List[TramoContinuoDTO]) -> Dict[str, Dict[str, List[float]]]:
    """Solicitación de cada caso en cada estación: la de mayor valor absoluto entre los pórticos que la tienen."""
    salida: Dict[str, Dict[str, List[float]]] = {}
    for clave in {c for t in tramos for c in t.casos}:
        series = [t.casos[clave] for t in tramos if clave in t.casos]
        salida[clave] = {}
        for campo in series[0]:
            m = np.array([s[campo] for s in series], dtype=float)
            salida[clave][campo] = np.take_along_axis(m, np.abs(m).argmax(axis=0)[None, :], axis=0)[0].tolist()
    return salida


def servir() -> None:
    """Bucle principal: una petición JSON por línea en stdin, una respuesta por línea en stdout."""
    salida = sys.stdout
    sys.stdout = sys.stderr   # cualquier print del motor no debe corromper el canal IPC
    if hasattr(salida, "reconfigure"):
        salida.reconfigure(encoding="utf-8")
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8")
    servidor = ServidorIPC()

    def avisar(hecho: int, total: int, texto: str) -> None:
        salida.write(json.dumps({"id": None, "evento": "progreso", "hecho": hecho, "total": total, "texto": texto}, ensure_ascii=False) + "\n")
        salida.flush()

    servidor.avisar = avisar
    salida.write(json.dumps({"id": None, "evento": "listo", "version": VERSION_IPC}) + "\n")
    salida.flush()
    for linea in sys.stdin:
        linea = linea.lstrip("﻿").strip()
        if not linea:
            continue
        try:
            peticion = json.loads(linea)
        except json.JSONDecodeError as exc:
            respuesta: Dict[str, Any] = {"id": None, "error": {"mensaje": f"JSON inválido: {exc}", "tipo": "JSONDecodeError"}}
        else:
            respuesta = servidor.atender(peticion)
        salida.write(json.dumps(respuesta, ensure_ascii=False) + "\n")
        salida.flush()


def generar_snapshot(directorio: str) -> Dict[str, int]:
    """Escribe edificio.json, config_default.json y diseno/<id>.json para el modo navegador (sin Python)."""
    servidor = ServidorIPC()
    os.makedirs(os.path.join(directorio, "diseno"), exist_ok=True)
    edificio = servidor.cargar_modelo({"fuente": "demo"})
    with open(os.path.join(directorio, "edificio.json"), "w", encoding="utf-8") as f:
        json.dump(edificio, f, ensure_ascii=False)
    with open(os.path.join(directorio, "config_default.json"), "w", encoding="utf-8") as f:
        json.dump(servidor.config_default({}), f, ensure_ascii=False, indent=2)
    for v in edificio["vigas"]:
        payload = servidor.disenar_viga({"id_viga": v["id_viga"]})
        with open(os.path.join(directorio, "diseno", f"{v['id_viga']}.json"), "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False)
    # Columnas: resumen + armado 3D de todas y el detalle de cada una
    os.makedirs(os.path.join(directorio, "columnas"), exist_ok=True)
    with open(os.path.join(directorio, "config_columnas_default.json"), "w", encoding="utf-8") as f:
        json.dump(servidor.config_columnas_default({}), f, ensure_ascii=False, indent=2)
    todas = servidor.disenar_columnas({"malla": True})   # los JSON por columna sí llevan la superficie
    with open(os.path.join(directorio, "columnas", "_todas.json"), "w", encoding="utf-8") as f:
        json.dump(todas, f, ensure_ascii=False)
    for id_col, r in servidor.cache_col.items():
        with open(os.path.join(directorio, "columnas", f"{id_col}.json"), "w", encoding="utf-8") as f:
            json.dump(r, f, ensure_ascii=False)
    return {"vigas": len(edificio["vigas"]), "columnas": len(servidor.cache_col)}


def generar_snapshot_etabs(ruta_modelo: str, directorio: str) -> Dict[str, int]:
    """edificio_etabs.json a partir de un ModeloEtabs guardado (el modo navegador solo muestra geometría y fuerzas)."""
    edificio = ServidorIPC().cargar_modelo({"fuente": "etabs_json", "ruta": ruta_modelo})
    os.makedirs(directorio, exist_ok=True)
    with open(os.path.join(directorio, "edificio_etabs.json"), "w", encoding="utf-8") as f:
        json.dump(edificio, f, ensure_ascii=False)
    return {"vigas": len(edificio["vigas"])}


def main() -> None:
    parser = argparse.ArgumentParser(description="Servidor IPC de STRUCTURAL DESIGN (motor).")
    parser.add_argument("--snapshot", help="Genera JSON estáticos del edificio demo en este directorio y termina.")
    parser.add_argument("--modelo-etabs", help="Con --snapshot: ModeloEtabs (.json) para generar edificio_etabs.json.")
    args = parser.parse_args()
    if args.snapshot:
        if args.modelo_etabs:
            info = generar_snapshot_etabs(args.modelo_etabs, args.snapshot)
            print(f"edificio_etabs.json generado en {os.path.abspath(args.snapshot)}: {info['vigas']} pórticos.")
            return
        info = generar_snapshot(args.snapshot)
        print(f"Snapshot generado en {os.path.abspath(args.snapshot)}: {info['vigas']} pórticos, "
              f"{info['columnas']} columnas.")
        return
    servir()


if __name__ == "__main__":
    main()
