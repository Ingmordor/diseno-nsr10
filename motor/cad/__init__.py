# -*- coding: utf-8 -*-
"""Módulo de Automatización CAD para AutoCAD."""

from .autocad_engine import GeneradorPlanoAutoCAD

# Alias para compatibilidad
AutoCADPlanoGenerator = GeneradorPlanoAutoCAD

__all__ = ['GeneradorPlanoAutoCAD', 'AutoCADPlanoGenerator']
