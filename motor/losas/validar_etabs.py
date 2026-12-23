# -*- coding: utf-8 -*-
"""Contraste del motor de losas con ETABS, en vivo (como ``motor.muros.validar_sap``).

    python -m motor.losas.validar_etabs

Abre una instancia propia de ETABS (no toca la sesión del usuario; si ya hay un ETABS abierto, no hace nada), arma un
entrepiso de 3 × 2 paños (aligerada h = 20 abajo y maciza de 20 cm arriba, vigas 25×50 y columnas 30×30), lo analiza
con todos los GDL, lee sus «Strip Forces», extrae el modelo con el extractor de la app y compara el motor de losas
franja por franja. Es el caso guardado en tests/datos/losas_etabs_e9.json (tests/test_losas_fem.py).

Lo que se verificó así sobre ETABS 20.3 y que el motor reproduce:
- Shell-Thin = placa DKQ con 2×2 puntos de Gauss; la carga uniforme va a los nudos como q·A/4 (sin momentos).
- Losa «Ribbed»: D1 = E·(I_T/s)/(1 − ν²), D2 = E·hf³/12/(1 − ν²), D33 = G·hf³/12, D12 = ν·√(D1·D2).
- Modificadores: m11, m22 y m12 multiplican D1, D2 y D33; D12 se recalcula con los valores modificados.
- Frame: Timoshenko con As = 5/6·A; la zona rígida automática trae factor 0 (no cambia la rigidez).
- Momentos por nudo: de los puntos de Gauss, extrapolados; cortantes: derivada del campo bilineal de esos momentos.
- Strip Forces: integral del campo a lo ancho de la franja, 2 mm antes y después de cada estación.
- Malla rectangular por paño: cada luz entre vigas en ⌈L / tamaño⌉ partes iguales (motor/losas/malla.py).
"""
from __future__ import annotations

import contextlib
import io
import os
import subprocess
import tempfile
import time
from typing import Any, Dict, List, Tuple


EXE = r"C:\Program Files\Computers and Structures\ETABS 20\ETABS.exe"
E_C, NU = 2173706.5, 0.2
XS, YS = [0.0, 4.3, 8.0, 11.7], [0.0, 5.2, 9.0]
FRANJAS: List[Tuple[str, Tuple[float, float], Tuple[float, float], float, str]] = [
    ("FX1", (0.5, 2.6), (11.2, 2.6), 0.2, "A"), ("FX2", (0.5, 7.1), (11.2, 7.1), 0.5, "A"), ("FY1", (2.15, 0.5), (2.15, 8.5), 0.5, "B")]


def _ok(r: Any, que: str) -> Any:
    c = r[-1] if isinstance(r, (list, tuple)) else r
    if c != 0:
        raise RuntimeError(f"ETABS devolvió {c} en {que}")
    return r


def _tabla(m: Any, nombre: str) -> List[Dict[str, Any]]:
    r = m.DatabaseTables.GetTableForDisplayArray(nombre, [], "", 0, [], 0, [])
    campos, n, datos = list(r[2]), r[3], list(r[4])
    return [dict(zip(campos, datos[i * len(campos):(i + 1) * len(campos)])) for i in range(n)]


def _editar(m: Any, nombre: str, filas: List[Dict[str, str]]) -> None:
    r = m.DatabaseTables.GetTableForEditingArray(nombre, "", 0, [], 0, [])
    campos = list(filas[0])
    _ok(m.DatabaseTables.SetTableForEditingArray(nombre, r[0], campos, len(filas), [f[c] for f in filas for c in campos]), nombre)
    m.DatabaseTables.ApplyEditedTables(True, 0, 0, 0, 0, "")


def modelo_etabs(m: Any, carpeta: str) -> List[Dict[str, Any]]:
    """Arma y analiza el entrepiso; devuelve las filas de «Strip Forces» (casos Dead y Q)."""
    _ok(m.InitializeNewModel(12), "iniciar")
    _ok(m.File.NewGridOnly(1, 3.0, 3.0, 2, 2, 4.0, 4.0), "grilla")
    _ok(m.PropMaterial.SetMaterial("CONC", 2), "material")
    _ok(m.PropMaterial.SetMPIsotropic("CONC", E_C, NU, 1e-5), "material")
    _ok(m.PropMaterial.SetWeightAndMass("CONC", 1, 2.4), "peso")
    _ok(m.LoadPatterns.Add("Q", 8, 0.0, True), "patrón")
    _editar(m, "Analysis Options - Automatic Mesh Settings for Floors", [{"MeshOpt": "Rectangular", "Localized": "Yes", "MergeJoints": "Yes", "MaxMeshSize": "0.5"}])
    _ok(m.PropArea.SetSlab("LOSA", 3, 1, "CONC", 0.05), "losa")
    _ok(m.PropArea.SetSlabRibbed("LOSA", 0.20, 0.05, 0.10, 0.10, 0.40, 1), "nervada")
    _ok(m.PropArea.SetModifiers("LOSA", [1, 1, 1, 0.2, 0.01, 0.01, 1, 1, 0.001, 0.001]), "modificadores")
    _ok(m.PropArea.SetSlab("MACIZA", 0, 1, "CONC", 0.20), "maciza")
    _ok(m.PropArea.SetModifiers("MACIZA", [1, 1, 1, 0.2, 0.2, 0.2, 1, 1, 1, 1]), "modificadores")
    _ok(m.PropFrame.SetRectangle("COL", "CONC", 0.30, 0.30), "columna")
    _ok(m.PropFrame.SetRectangle("VIG", "CONC", 0.50, 0.25), "viga")
    _ok(m.PropFrame.SetModifiers("VIG", [1, 1, 1, 0.001, 0.5, 0.5, 1, 1]), "modificadores")
    for i in range(3):
        for j in range(2):
            x0, x1, y0, y1 = XS[i], XS[i + 1], YS[j], YS[j + 1]
            _ok(m.AreaObj.AddByCoord(4, [x0, x1, x1, x0], [y0, y0, y1, y1], [3.0] * 4, "", "LOSA" if j == 0 else "MACIZA", f"A{i}_{j}"), "área")
            _ok(m.AreaObj.SetLoadUniform(f"A{i}_{j}", "Q", 0.7 if j == 0 else 0.3, 10, True, "Global", 0), "carga")
    for k, (x, y) in enumerate((x, y) for x in XS for y in YS):
        _ok(m.FrameObj.AddByCoord(x, y, 0, x, y, 3, "", "COL", f"C{k}"), "columna")
    for k, (y, i) in enumerate((y, i) for y in YS for i in range(3)):
        _ok(m.FrameObj.AddByCoord(XS[i], y, 3, XS[i + 1], y, 3, "", "VIG", f"VX{k}"), "viga")
    for k, (x, j) in enumerate((x, j) for x in XS for j in range(2)):
        _ok(m.FrameObj.AddByCoord(x, YS[j], 3, x, YS[j + 1], 3, "", "VIG", f"VY{k}"), "viga")
    p = m.PointObj.GetAllPoints(0, [], [], [], [])
    for nom, z in zip(p[1], p[4]):
        if abs(z) < 1e-6:
            _ok(m.PointObj.SetRestraint(nom, [True] * 6), "apoyo")
    filas = []
    for nom, a, b, w, capa in FRANJAS:
        pa = m.PointObj.AddCartesian(a[0], a[1], 3.0, "", nom + "a")[0]
        pb = m.PointObj.AddCartesian(b[0], b[1], 3.0, "", nom + "b")[0]
        filas.append({"Name": nom, "Story": "Story1", "NumSegs": "1", "StartPoint": pa, "EndPoint": pb, "WStartLeft": str(w), "WStartRight": str(w),
                      "WEndLeft": str(w), "WEndRight": str(w), "AutoWiden": "No", "Layer": capa, "GUID": ""})
    _editar(m, "Strip Object Connectivity", filas)
    _ok(m.Analyze.SetActiveDOF([True] * 6), "GDL")
    _ok(m.Analyze.SetRunCaseFlag("", False, True), "casos")
    for c in ("Dead", "Q"):
        _ok(m.Analyze.SetRunCaseFlag(c, True, False), "casos")
    _ok(m.File.Save(os.path.join(carpeta, "losas.EDB")), "guardar")
    _ok(m.Analyze.RunAnalysis(), "análisis")
    _ok(m.Results.Setup.DeselectAllCasesAndCombosForOutput(), "salida")
    for c in ("Dead", "Q"):
        _ok(m.Results.Setup.SetCaseSelectedForOutput(c), "salida")
    return _tabla(m, "Strip Forces")


def comparar(modelo: Any, filas: List[Dict[str, Any]]) -> Dict[str, Dict[str, float]]:
    """Mayor diferencia de M3 y V2 (CM del motor frente a Dead + Q de ETABS) por franja, y sus máximos."""
    from ..etabs.oapi.conversor_edificio import ConversorEdificio
    from ..losas_engine import analizar, contexto, losas_iniciales
    from .franjas import corte, punto_etabs
    ed = ConversorEdificio.convertir(modelo)
    an = analizar(contexto(ed, {"modelo": losas_iniciales(ed, {"nivel": "Story1"}), "config": {}}))
    suma: Dict[Tuple[str, float, str], List[float]] = {}
    for r in filas:
        v = suma.setdefault((r["StripObject"], float(r["Station"]), r["Location"]), [0.0, 0.0])
        v[0] += float(r["M3"])
        v[1] += float(r["V2"])
    out: Dict[str, Dict[str, float]] = {}
    for fid, a, b, w, _ in FRANJAS:
        en_x = abs(b[1] - a[1]) < 1e-9
        d, c, s0, s1 = ("X", a[1], a[0], b[0]) if en_x else ("Y", a[0], a[1], b[1])
        r = {"dM": 0.0, "dV": 0.0, "M": 0.0, "V": 0.0}
        for (f, s, lado), (m3, v2) in suma.items():
            x = s0 + s
            if f != fid or abs(x - s0) < 1e-6 or abs(x - s1) < 1e-6:
                continue
            Mm, Vm, _ = corte(an.malla, an.M[0], d, c, 2 * w, punto_etabs(an.malla, d, c, 2 * w, x, lado))
            r = {"dM": max(r["dM"], abs(float(Mm) - m3)), "dV": max(r["dV"], abs(float(Vm) - v2)), "M": max(r["M"], abs(m3)), "V": max(r["V"], abs(v2))}
        out[fid] = r
    return out


def main() -> None:
    import comtypes.client
    from ..etabs.oapi.extractor_completo import ExtractorEtabsCompleto
    vivos = subprocess.run(["powershell", "-NoProfile", "-Command", "(Get-Process ETABS -ErrorAction SilentlyContinue).Id"], capture_output=True, text=True).stdout.split()
    if vivos:
        raise SystemExit("Hay un ETABS abierto: ciérrelo para correr la validación en una instancia propia.")
    helper = comtypes.client.CreateObject("ETABSv1.Helper")
    import comtypes.gen.ETABSv1 as E
    obj = helper.QueryInterface(E.cHelper).CreateObject(EXE)
    obj.ApplicationStart()
    try:
        with tempfile.TemporaryDirectory() as carpeta:
            t0 = time.time()
            filas = modelo_etabs(obj.SapModel, carpeta)
            with contextlib.redirect_stdout(io.StringIO()):
                modelo = ExtractorEtabsCompleto(obj.SapModel, extraer_fuerzas=False).extraer()
            print(f"ETABS: {len(filas)} filas de Strip Forces en {time.time() - t0:.0f} s")
            for fid, r in comparar(modelo, filas).items():
                print(f"{fid}: M3 máx {r['M']:.4f} tonf·m, diferencia {r['dM']:.4f} ({100 * r['dM'] / r['M']:.2f} %) · "
                      f"V2 máx {r['V']:.4f} tonf, diferencia {r['dV']:.4f} ({100 * r['dV'] / r['V']:.2f} %)")
    finally:
        obj.ApplicationExit(False)


if __name__ == "__main__":
    main()
