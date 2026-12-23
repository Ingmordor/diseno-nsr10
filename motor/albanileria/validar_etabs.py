# -*- coding: utf-8 -*-
"""Contraste en vivo con ETABS: abre un modelo de albañilería en una instancia propia y oculta (nunca la del usuario), lo
extrae como lo hace la app y diseña sus muros (NTE E.070).

    python -m motor.albanileria.validar_etabs <modelo.EDB> [edificio.json]

Trabaje sobre una copia del modelo: si no está analizado, se analiza. Imprime los casos asignados y, por muro del primer
piso, L, t, Pm, Pg, Ve, Me y Vm, para compararlos con una hoja de cálculo. Con ``edificio.json`` guarda el edificio
extraído (sirve de dato de prueba).
"""

from __future__ import annotations

import contextlib
import io
import json
import sys
import time
from typing import Any, Dict, List

EXE = r"C:\Program Files\Computers and Structures\ETABS 20\ETABS.exe"


def casos_del_modelo(cargas: Any) -> Dict[str, List[str]]:
    """Casos sugeridos por la app; el sismo es el severo (R = 3): una combinación «…SEV» manda sobre la sugerida."""
    from ..etabs.oapi.casos_memoria import sugerir_casos_asignados
    from ..etabs.oapi.extractor_completo import sugerir_combos
    casos = sugerir_casos_asignados(cargas, sugerir_combos(cargas)[0])
    for clave, eje in (("SX", "X"), ("SY", "Y")):
        severo = [c.nombre for c in cargas.combinaciones if c.nombre.upper().replace(" ", "") in (f"S{eje}SEV", f"SISMO{eje}SEV", f"S{eje}SEVERO")]
        if severo:
            casos[clave] = severo[:1]
    return casos


def extraer(ruta: str) -> Any:
    import comtypes.client
    from ..etabs.oapi.conversor_edificio import ConversorEdificio
    from ..etabs.oapi.extractor_completo import ExtractorEtabsCompleto
    helper = comtypes.client.CreateObject("ETABSv1.Helper")
    import comtypes.gen.ETABSv1 as E
    obj = helper.QueryInterface(E.cHelper).CreateObject(EXE)
    obj.ApplicationStart()
    try:
        with contextlib.suppress(Exception):
            obj.Hide()
        m = obj.SapModel
        if m.File.OpenFile(ruta) != 0:
            raise SystemExit(f"No se pudo abrir {ruta}")
        m.SetPresentUnits(12)
        if not m.GetModelIsLocked():
            print("Analizando el modelo…")
            m.Analyze.RunAnalysis()
        _meta, cargas = ExtractorEtabsCompleto(m).leer_casos()
        casos = casos_del_modelo(cargas)
        print("Casos:", casos)
        with contextlib.redirect_stdout(io.StringIO()):
            ex = ExtractorEtabsCompleto(m, casos_asignados=casos, envolvente_propia=True)
            modelo = ex.extraer()
        for a in ex.advertencias[:10]:
            print("  aviso:", a)
        return ConversorEdificio.convertir(modelo)
    finally:
        obj.ApplicationExit(False)


def main() -> None:
    from ..albanileria_engine import albanileria_disenar
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    t0 = time.time()
    ed = extraer(sys.argv[1])
    print(f"Extraído en {time.time() - t0:.0f} s: {len(ed.niveles)} niveles, {len(ed.placas)} paños de muro "
          f"({sum(p.material == 'albanileria' for p in ed.placas)} de albañilería), {len(ed.columnas)} columnas")
    if len(sys.argv) > 2:
        with open(sys.argv[2], "w", encoding="utf-8") as f:
            json.dump(ed.to_dict(), f, ensure_ascii=False)
    r = albanileria_disenar(ed, {})
    piso1 = r["niveles"][0] if r["niveles"] else ""
    print(f"{'Muro':8}{'L':>7}{'t':>6}{'Pm':>9}{'Pg':>9}{'Ve':>9}{'Me':>9}{'Vm':>9}  Nc")
    for q in r["muros"]:
        if q["nivel"] == piso1 and q["material"] == "albanileria":
            print(f"{q['label']:8}{q['L']:7.2f}{q['t']:6.2f}{q['Pm']:9.2f}{q['Pg']:9.2f}{q['Ve']:9.2f}{q['Me']:9.2f}{q['Vm']:9.2f}  {q['Nc']}")
    print("Cortantes de entrepiso (ETABS):", ed.info.get("cortantes_piso"))
    for f in r["resistencia"]:
        print(f"  {f['nivel']} {f['direccion']}: ΣVm = {f['suma_Vm']:.2f}, VE = {f['VE']:.2f} ({f['fuente']})")
    for a in r["avisos"][:10]:
        print("  aviso:", a)


if __name__ == "__main__":
    main()
