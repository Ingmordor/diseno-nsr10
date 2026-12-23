# -*- coding: utf-8 -*-
"""Exportar la cimentación al SAFE abierto (API CSI, la misma estructura que ETABS), para obtener lo mismo que la app.

Modo «completo» (en un modelo nuevo de SAFE): el mismo modelo que analiza el motor.
- Zapatas: losas tipo Footing (Shell-Thin: el DKQ del motor) con su espesor y un resorte de área ks que solo trabaja a
  compresión.
- Columnas y placas: la silueta de la columna y de cada tramo de la placa como losa Stiff con el espesor de su zapata
  (la región rígida del motor; como la modela Luis); la carga de la columna en su nudo de ETABS y la de cada nudo de la
  base de la placa en su nudo (muros discretizados), o su resultante si no hay reacciones por nudo.
- Vigas de cimentación: barras con su sección y un resorte lineal ks·b (y ks·b³/12 al giro) solo a compresión, del
  nudo de ETABS de una columna o de un nudo de una placa (un extremo del muro) a otro; los tramos dentro de una zapata pesan
  solo lo que sobresalen de ella (modificador de peso (h − h_z)/h), como en el motor.
- Peso propio en CM (SAFE lo metra con γc = 2.4; en las siluetas Stiff, que SAFE no pesa, como carga de área); relleno
  (γr·hr) en CM y s/c del piso en CV como carga de área, descontadas bajo las huellas, igual que en el motor.
- Punzonamiento: SAFE lo revisa con la sección centrada en el punto de la carga; en una columna cuyo nudo de ETABS no es
  su centro (punto de inserción) o es también de un muro no se le pide y vale el del motor.
Modo «cargas»: solo los patrones y las cargas de cada columna (en su nudo) y placa, para un modelo armado por el usuario.

Cargas: CM, CV, SX, SY (y SZ) con P, Mx y My de cada elemento en globales y con el signo del modo dominante (el sismo
espectral sin signo pierde el par de volteo). Las fuerzas horizontales no se exportan (el modelo de placa no las toma).
Combinaciones: las 14 del motor (servicio y últimas, E.060 9.2 y 15.2.5); como los resortes solo trabajan a
compresión, cada una es un caso estático no lineal (CSI: el levantamiento no admite combinaciones espectrales) y una
combinación de diseño con ese caso.
Unidades: tonf, m (eUnits Ton_m_C = 12).
"""
from __future__ import annotations

import math
from typing import Any, Dict, List, Optional, Sequence, Tuple

from .cargas import area_y_centroide, extremo_viga
from .combinaciones import Combo
from .suelo import GAMMA_CONCRETO

UNIDADES_TON_M = 12
MAT_CONCRETO, MAT_ACERO, LOSA_FOOTING, LOSA_STIFF = 2, 6, 6, 2   # eMatType y eSlabType: Stiff = 2 (no Drop = 1)
CASCARA_DELGADA = 1                             # Shell-Thin (DKQ): el mismo elemento del motor
PATRON_TIPO = {"CM": 1, "CV": 3, "SX": 5, "SY": 5, "SZ": 5}
NU_CONCRETO = 0.2
DIR_GRAVEDAD = 10                               # SetLoadUniform: dirección de la gravedad
COMPRESION = 1                                  # NonlinearOption: solo compresión
# E de la huella rígida respecto del concreto: la losa Stiff tiende al bloque rígido del motor como 1/E (banco con malla
# idéntica: momentos junto a las esquinas de la columna 0.25–0.8 % con ×10⁴, 0.03–0.08 % con ×10⁵). Pero el desequilibrio
# mínimo que SAFE alcanza en el no lineal crece igual (demo: 6·10⁻⁷ con ×10⁴, 6·10⁻⁶ con ×10⁵): ×10⁴ con 10⁻⁵.
FACTOR_RIGIDO = 1.0e4
# Control de la solución no lineal (SetSolControlParameters): pasos, subpasos fallidos, iteraciones a rigidez constante
# y Newton-Raphson (las de SAFE), tolerancia de fuerzas. Con los 10⁻⁴ de SAFE el contacto con levantamiento queda w 0.2 %
# fuera de su propia solución (banco E3); con 10⁻⁵, por encima del piso de SAFE, se acerca a la del motor.
CONTROL_NO_LINEAL = (200, 50, 10, 40, 1.0e-5, False, 0.01, 20, 0.1, 1.618)

P2 = Tuple[float, float]


class ErrorSafe(RuntimeError):
    pass


def _modelo_abierto(sm: Any) -> bool:
    """SAFE en su pantalla de inicio (abierto a mano, sin modelo) no tiene archivo: ahí toda llamada falla en silencio."""
    try:
        return sm.GetModelFilename(True) is not None
    except Exception:
        return False


def _vacio(sm: Any) -> bool:
    try:
        return int(sm.AreaObj.Count()) == 0 and int(sm.FrameObj.Count()) == 0
    except Exception:
        return False


def _nuevo_en_blanco(sm: Any) -> None:
    if sm.InitializeNewModel(UNIDADES_TON_M) != 0 or sm.File.NewBlank() != 0:
        raise ErrorSafe("SAFE no pudo crear un modelo en blanco: cree uno (File > New Model > Blank) y vuelva a exportar.")


def conectar_safe(modo: str = "completo") -> Any:
    """SapModel de SAFE listo para exportar.

    «completo»: en el SAFE abierto si no tiene modelo (se crea en blanco) o si su modelo está vacío; si no hay SAFE abierto,
    se abre uno nuevo. Nunca se toca un modelo con elementos. «cargas»: el modelo que el usuario tiene abierto en SAFE."""
    import comtypes.client
    helper = comtypes.client.CreateObject("SAFEv1.Helper")
    try:
        import comtypes.gen.SAFEv1 as S
        helper = helper.QueryInterface(S.cHelper)
    except Exception:
        pass
    try:
        obj = helper.GetObject("CSI.SAFE.API.ETABSObject")
    except Exception:
        obj = None
    sm = getattr(obj, "SapModel", None) if obj is not None else None
    if sm is None:
        if modo != "completo":
            raise ErrorSafe("No hay un SAFE abierto: abra en SAFE el modelo que recibe las cargas y vuelva a exportar.")
        try:                                          # se abre un SAFE nuevo, visible, que queda abierto para el usuario
            obj = helper.CreateObjectProgID("CSI.SAFE.API.ETABSObject")
            if obj.ApplicationStart() != 0:
                raise RuntimeError("ApplicationStart")
        except Exception as e:
            raise ErrorSafe("No se pudo abrir SAFE: ábralo y vuelva a exportar.") from e
        sm = obj.SapModel
        _nuevo_en_blanco(sm)
        return sm
    if not _modelo_abierto(sm):
        if modo != "completo":
            raise ErrorSafe("SAFE está abierto sin modelo: abra el modelo que recibe las cargas y vuelva a exportar.")
        _nuevo_en_blanco(sm)
    elif modo == "completo" and not _vacio(sm):
        raise ErrorSafe("El SAFE abierto ya tiene un modelo con elementos: para el modelo completo cree uno nuevo en blanco "
                        "(File > New Model) o cierre SAFE (la app abre uno), y vuelva a exportar.")
    return sm


def _nombre(res: Any) -> str:
    """Nombre asignado que devuelve una llamada con Name de entrada/salida (comtypes devuelve una tupla)."""
    if isinstance(res, (list, tuple)):
        for v in res:
            if isinstance(v, str):
                return v
    return str(res)


class ExportadorSafe:
    def __init__(self, sm: Any) -> None:
        self.sm = sm
        self.avisos: List[str] = []
        self.n = {"zapatas": 0, "vigas": 0, "cargas": 0, "casos": 0}
        self._stiff: set = set()
        self._dim: Dict[str, P2] = {}        # nudo de la carga de una columna → su sección, para el punzonamiento
        self._puestas: set = set()           # (nudo, caso) ya cargados en esta exportación
        self._acero = ""                     # material de refuerzo de SAFE

    def _llamar(self, desc: str, fn: Any, *args: Any) -> Any:
        """La API de CSI no lanza errores: devuelve un código (0 = bien), solo o al final de la tupla. Uno distinto de 0
        se informa como aviso y se sigue con lo demás."""
        try:
            r = fn(*args)
        except Exception as e:
            self.avisos.append(f"{desc}: {e}")
            return None
        cod = r[-1] if isinstance(r, (list, tuple)) and r and isinstance(r[-1], int) else r if isinstance(r, int) else 0
        if cod != 0:
            self.avisos.append(f"{desc}: SAFE devolvió el código {cod}")
            return None
        return r

    # Definiciones ---------------------------------------------------------------------------------------------------
    def _nombres(self, lista: Any) -> List[str]:
        try:
            r = lista.GetNameList(0, [])
            return [str(n) for n in (r[1] or [])]
        except Exception:
            return []

    def patrones(self, casos: Sequence[str], peso_propio: bool) -> None:
        ya = set(self._nombres(self.sm.LoadPatterns))        # los del modelo del usuario se usan como están
        for c in casos:
            if c in ya:
                continue
            self._llamar(f"Patrón {c}", self.sm.LoadPatterns.Add, c, PATRON_TIPO.get(c, 8), 1.0 if (c == "CM" and peso_propio) else 0.0, True)

    def materiales(self, E: float, fc: float, fy: float) -> None:
        pm = self.sm.PropMaterial
        # La Stiff sin peso: SAFE no lo cuenta (demo: faltaban 4.97 t, el de las siluetas); va como carga de área en CM
        for nom, e, peso in (("CONCRETO_CIM", E, GAMMA_CONCRETO), ("RIGIDO_CIM", E * FACTOR_RIGIDO, 0.0)):
            self._llamar(f"Material {nom}", pm.SetMaterial, nom, MAT_CONCRETO)
            self._llamar(f"Material {nom}", pm.SetMPIsotropic, nom, e, NU_CONCRETO, 9.9e-6)
            self._llamar(f"Material {nom}", pm.SetWeightAndMass, nom, 1, peso)
            self.editar_tabla("Material Properties - Basic Mechanical Properties", nom, {"G12": f"{e / (2 * (1 + NU_CONCRETO)):.6g}"})
            # f'c y fy (tonf/m²) del diseño: sin ellos SAFE diseña con los de su plantilla (f'c 281, fy 4218 kgf/cm²)
            self._llamar(f"f'c de {nom}", pm.SetOConcrete_1, nom, fc * 10, False, 1.0, 2, 4, 0.002219, 0.005, -0.1)
        try:
            barras = [str(n) for n in pm.GetNameList(0, [], MAT_ACERO)[1] or []]
        except Exception:
            barras = []
        self._acero = barras[0] if barras else ""
        for nom in barras:
            self._llamar(f"fy de {nom}", pm.SetORebar_1, nom, fy * 10, 1.5 * fy * 10, 1.1 * fy * 10, 1.65 * fy * 10, 2, 1, 0.01, 0.09, -0.1, False)

    def mallar_vigas(self, tam: float) -> None:
        """Malla de las vigas cada `tam` (m), como el motor. Sin esto SAFE deja cada tramo como un solo elemento y su
        resorte lineal se concentra en los dos extremos: el suelo no empuja la viga en la luz (comprobado en el demo)."""
        tabla = "Frame Assignments - Frame Auto Mesh Options"
        dt = self.sm.DatabaseTables
        r = self._llamar("Malla de vigas (leer)", dt.GetTableForEditingArray, tabla, "", 0, [], 0, [])
        if not isinstance(r, (list, tuple)) or len(r) < 4 or not r[2]:
            self.avisos.append("Malla de vigas: SAFE no entregó la tabla")
            return
        version, campos, n, datos = r[0], list(r[1]), r[2], list(r[3])
        nc = len(campos)
        for i in range(n):
            for k, v in (("AutoMesh", "Yes"), ("MaxLength", "Yes"), ("SegLength", f"{tam:g}")):
                if k in campos:
                    datos[i * nc + campos.index(k)] = v
        self._llamar("Malla de vigas (escribir)", dt.SetTableForEditingArray, tabla, version, campos, n, datos)
        a = self._llamar("Malla de vigas (aplicar)", dt.ApplyEditedTables, True, 0, 0, 0, 0, "")
        if a is not None and (a[0] or a[1]):
            self.avisos.append(f"Malla de vigas: SAFE no aplicó el tamaño {tam:g} m")

    def editar_tabla(self, tabla: str, nombre: str, valores: Dict[str, str]) -> None:
        """Escribe campos de una fila de una tabla de SAFE. Hace falta porque SAFE 22 no usa en el análisis lo que fijan
        algunas funciones de la API (comprobado con un caso de resultado conocido): SetLineSpringProp deja la rigidez
        en 1 N/mm/mm y lineal, y SetMPIsotropic deja el G12 de la plantilla."""
        dt = self.sm.DatabaseTables
        r = self._llamar(f"{tabla} (leer)", dt.GetTableForEditingArray, tabla, "", 0, [], 0, [])
        if not isinstance(r, (list, tuple)) or len(r) < 4:
            self.avisos.append(f"{tabla}: SAFE no entregó la tabla")
            return
        version, campos, n, datos = r[0], list(r[1]), r[2], list(r[3])
        nc, clave = len(campos), campos[0]
        fila = next((i for i in range(n) if datos[i * nc] == nombre), None)
        if fila is None:
            self.avisos.append(f"{tabla}: no está «{nombre}»")
            return
        for k, v in valores.items():
            if k in campos:
                datos[fila * nc + campos.index(k)] = v
        self._llamar(f"{tabla} (escribir)", dt.SetTableForEditingArray, tabla, version, campos, n, datos)
        a = self._llamar(f"{tabla} (aplicar)", dt.ApplyEditedTables, True, 0, 0, 0, 0, "")
        if a is not None and (a[0] or a[1]):
            self.avisos.append(f"{tabla}: SAFE no aplicó «{nombre}» ({clave})")

    def malla(self, tam: float) -> None:
        """Tamaño máximo de la malla de losas (m) igual al del motor: con el de SAFE (1.25 m) la región rígida de una placa
        queda colgada de pocos nudos y la presión se dispara en sus esquinas."""
        tabla = "Analysis Options - Automatic Mesh Settings for Floors"
        dt = self.sm.DatabaseTables
        r = self._llamar("Malla (leer)", dt.GetTableForEditingArray, tabla, "", 0, [], 0, [])
        if not isinstance(r, (list, tuple)) or len(r) < 4:
            self.avisos.append("Malla: SAFE no entregó la tabla de malla de losas")
            return
        version, campos, n, datos = r[0], list(r[1]), r[2], list(r[3])
        k = campos.index("MaxMeshSize") if "MaxMeshSize" in campos else None
        if k is None or not n:
            self.avisos.append("Malla: SAFE no tiene el campo «MaxMeshSize»")
            return
        datos[k] = f"{tam:g}"
        self._llamar("Malla (escribir)", dt.SetTableForEditingArray, tabla, version, campos, n, datos)
        r = self._llamar("Malla (aplicar)", dt.ApplyEditedTables, True, 0, 0, 0, 0, "")
        if r is not None and (r[0] or r[1]):
            self.avisos.append(f"Malla: SAFE no aplicó el tamaño {tam:g} m ({r[-2]})")

    def losa_rigida(self, h: float) -> str:
        """Losa Stiff de la silueta de columnas y placas (como las modela Luis en SAFE): el espesor de su zapata; una
        propiedad por espesor. Su peso va como carga muerta (SAFE no le calcula peso propio a una losa Stiff)."""
        nom = f"STIFF-{round(h * 100):d}"
        if nom not in self._stiff:
            self._llamar(f"Losa {nom}", self.sm.PropArea.SetSlab, nom, LOSA_STIFF, CASCARA_DELGADA, "RIGIDO_CIM", h)
            self._stiff.add(nom)
        return nom

    def resorte_area(self, ks: float) -> str:
        nom = f"SUELO_{ks / 1000:.2f}"                   # ks en kgf/cm³ en el nombre
        self._llamar(f"Resorte {nom}", self.sm.PropAreaSpring.SetAreaSpringProp, nom, 0.0, 0.0, ks, COMPRESION)
        return nom

    # Objetos --------------------------------------------------------------------------------------------------------
    def area(self, pol: Sequence[P2], prop: str) -> str:
        # Siempre antihorario: SAFE orienta el eje local 3 por el orden de los vértices y, en un área horaria, el resorte
        # solo a compresión toma el asentamiento como tracción y no trabaja (placa del demo sin suelo debajo: w +4.5 %)
        pol = list(pol)
        if sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(pol, pol[1:] + pol[:1])) < 0:
            pol.reverse()
        xs, ys = [float(p[0]) for p in pol], [float(p[1]) for p in pol]
        r = self._llamar(f"Área {prop}", self.sm.AreaObj.AddByCoord, len(pol), xs, ys, [0.0] * len(pol), "", prop)
        return _nombre(r) if r is not None else ""

    def carga_area(self, nom: str, caso: str, q: float) -> None:
        if nom and abs(q) > 1e-9:
            # Dir 10 = gravedad (positivo hacia abajo); 6 es Z global (hacia arriba) y dejaba el relleno y la s/c empujando
            self._llamar(f"Carga de área {nom}", self.sm.AreaObj.SetLoadUniform, nom, caso, q, DIR_GRAVEDAD, False)

    def carga_puntual(self, x: float, y: float, casos: Dict[str, List[float]], dim: Optional[P2] = None) -> None:
        r = self._llamar("Punto de carga", self.sm.PointObj.AddCartesian, x, y, 0.0, "")
        nom = _nombre(r) if r is not None else ""
        if not nom:
            return
        for caso, v in casos.items():
            valor = [0.0, 0.0, float(v[2]), float(v[3]), float(v[4]), 0.0]        # Fz, Mx, My (z arriba)
            # Replace en la primera carga del nudo: al exportar otra vez al mismo modelo se reemplaza, no se suma. Los demás
            # elementos del mismo nudo (columna en la punta de un muro, dos muros en esquina) suman su parte
            self._llamar(f"Carga en {nom} ({caso})", self.sm.PointObj.SetLoadForce, nom, caso, valor, (nom, caso) not in self._puestas)
            self._puestas.add((nom, caso))
        if dim:
            self._dim[nom] = dim
        self.n["cargas"] += 1

    def dimensiones_cargas(self) -> None:
        """Sección de cada columna en su carga (XDim, YDim): sin ella SAFE no revisa su punzonamiento."""
        if not self._dim:
            return
        tabla = "Joint Loads Assignments - Force"
        dt = self.sm.DatabaseTables
        r = self._llamar("Sección de las columnas (leer)", dt.GetTableForEditingArray, tabla, "", 0, [], 0, [])
        if not isinstance(r, (list, tuple)) or len(r) < 4 or not r[2] or "XDim" not in list(r[1]):
            self.avisos.append("Sección de las columnas: SAFE no entregó la tabla de cargas")
            return
        version, campos, n, datos = r[0], list(r[1]), r[2], list(r[3])
        nc, ix, iy = len(campos), campos.index("XDim"), campos.index("YDim")
        for i in range(n):
            d = self._dim.get(datos[i * nc])
            if d:
                datos[i * nc + ix], datos[i * nc + iy] = f"{d[0]:g}", f"{d[1]:g}"
        self._llamar("Sección de las columnas (escribir)", dt.SetTableForEditingArray, tabla, version, campos, n, datos)
        a = self._llamar("Sección de las columnas (aplicar)", dt.ApplyEditedTables, True, 0, 0, 0, 0, "")
        if a is not None and (a[0] or a[1]):
            self.avisos.append("Sección de las columnas: SAFE no la aplicó a sus cargas")

    def viga(self, a: P2, b: P2, seccion: str, ancho: float, alto: float, ks: float, resorte: bool,
             cajas: Sequence[Tuple[float, float, float, float]] = (), alturas: Sequence[float] = (), rec: float = 0.0945) -> None:
        """Viga partida en los bordes de las zapatas: como en el motor, el resorte (ks·b y ks·b³/12 al giro) solo va en los
        tramos fuera de ellas; dentro, la viga se apoya en la zapata (su resorte de área ya es el suelo) y solo pesa lo
        que sobresale de ella, (h − h_z)/h (``alturas``: h_z de cada caja; el volumen común ya pesa como zapata). ``rec``: del
        borde al centro del acero (7.5 cm + estribo 3/8" + media barra, el del motor)."""
        self._llamar(f"Sección {seccion}", self.sm.PropFrame.SetRectangle, seccion, "CONCRETO_CIM", alto, ancho)
        # Sección tipo viga (la de SAFE por defecto es columna): la diseña como viga y le aplica su 0.1·J, como el motor
        self._llamar(f"Tipo viga {seccion}", self.sm.PropFrame.SetRebarBeam, seccion, self._acero, self._acero, rec, rec, 0.0, 0.0, 0.0, 0.0)
        pr = f"VIGA_{seccion}_{ks / 1000:.2f}"
        if resorte:
            self._llamar(f"Resorte {pr}", self.sm.PropLineSpring.SetLineSpringProp, pr, 0.0, 0.0, ks * ancho, ks * ancho ** 3 / 12, 0, COMPRESION)
            # La tabla de resortes lineales lleva la rigidez por unidad de largo en 1/1000 de la unidad presente (probado:
            # con 1.6 una viga con 16 tonf/m asienta 1.000 cm = 16/1600)
            self.editar_tabla("Spring Property Definitions - Line Springs", pr, {"VertStiff": f"{ks * ancho / 1000:.6g}",
                              "RotStiff": f"{ks * ancho ** 3 / 12 / 1000:.6g}", "NonlinOpt": "Compression Only"})
        dx, dy = b[0] - a[0], b[1] - a[1]
        ts = {0.0, 1.0}
        for x0, y0, x1, y1 in cajas:                       # cruces con los bordes de cada zapata
            for t in ([(x - a[0]) / dx for x in (x0, x1)] if abs(dx) > 1e-9 else []) + ([(y - a[1]) / dy for y in (y0, y1)] if abs(dy) > 1e-9 else []):
                if 1e-6 < t < 1 - 1e-6:
                    px, py = a[0] + dx * t, a[1] + dy * t
                    if x0 - 1e-6 <= px <= x1 + 1e-6 and y0 - 1e-6 <= py <= y1 + 1e-6:
                        ts.add(round(t, 9))
        tt = sorted(ts)
        for t0, t1 in zip(tt, tt[1:]):
            p, q = (a[0] + dx * t0, a[1] + dy * t0), (a[0] + dx * t1, a[1] + dy * t1)
            r = self._llamar(f"Viga {seccion}", self.sm.FrameObj.AddByCoord, p[0], p[1], 0.0, q[0], q[1], 0.0, "", seccion)
            nom = _nombre(r) if r is not None else ""
            mx, my = (p[0] + q[0]) / 2, (p[1] + q[1]) / 2
            zi = next((i for i, (x0, y0, x1, y1) in enumerate(cajas) if x0 - 1e-6 <= mx <= x1 + 1e-6 and y0 - 1e-6 <= my <= y1 + 1e-6), -1)
            if nom and resorte and zi < 0:
                self._llamar(f"Resorte en {nom}", self.sm.FrameObj.SetSpringAssignment, nom, pr)
            if nom and zi >= 0 and zi < len(alturas):
                # Modificadores: área, corte 2 y 3, torsión, I22, I33, masa y peso
                peso = max(0.0, alto - alturas[zi]) / alto
                self._llamar(f"Peso de {nom}", self.sm.FrameObj.SetModifiers, nom, [1.0] * 7 + [peso])
        self.n["vigas"] += 1

    # Casos y combinaciones ------------------------------------------------------------------------------------------
    def combinaciones(self, combos: Sequence[Combo], no_lineal: bool) -> None:
        ya = set(self._nombres(self.sm.RespCombo))
        for c in combos:
            casos = list(c.factores)
            if c.nombre in ya:                                 # exportada antes: se rehace con sus factores
                self._llamar(f"Combinación {c.nombre}", self.sm.RespCombo.Delete, c.nombre)
            if no_lineal:
                caso = f"NL {c.nombre}"
                snl = self.sm.LoadCases.StaticNonlinear
                self._llamar(f"Caso {caso}", snl.SetCase, caso)
                self._llamar(f"Cargas de {caso}", snl.SetLoads, caso, len(casos), ["Load"] * len(casos), casos, [float(c.factores[k]) for k in casos])
                self._llamar(f"Control de {caso}", snl.SetSolControlParameters, caso, *CONTROL_NO_LINEAL)
                self._llamar(f"Combinación {c.nombre}", self.sm.RespCombo.Add, c.nombre, 0)
                self._llamar(f"Combinación {c.nombre}", self.sm.RespCombo.SetCaseList, c.nombre, 0, caso, 1.0)
            else:
                self._llamar(f"Combinación {c.nombre}", self.sm.RespCombo.Add, c.nombre, 0)
                for k in casos:
                    self._llamar(f"Combinación {c.nombre}", self.sm.RespCombo.SetCaseList, c.nombre, 0, k, float(c.factores[k]))
            self.n["casos"] += 1


def exportar(ctx: Any, modelo: Any, sm: Any, modo: str = "completo") -> Dict[str, Any]:
    """Exporta al SapModel de SAFE. ``ctx``: Contexto del motor (cargas, combinaciones, configuración)."""
    ex = ExportadorSafe(sm)
    ex._llamar("Unidades", sm.SetPresentUnits, UNIDADES_TON_M)
    casos = sorted({k for c in ctx.cargas.values() for k in c.casos} | {"CM", "CV"}, key=lambda k: ["CM", "CV", "SX", "SY", "SZ"].index(k) if k in ("CM", "CV", "SX", "SY", "SZ") else 9)
    completo = modo == "completo"
    ex.patrones(casos, peso_propio=completo)
    if completo:
        ex.malla(ctx.cfg.tam_malla)
        ex.materiales(ctx.E, ctx.cfg.fc, ctx.cfg.fy)
        secciones = {s.nombre: s.h for s in modelo.secciones_zapata}
        ctx.h_fondo = max((secciones.get(z.seccion, modelo.seccion_zapata(z.seccion).h) for z in modelo.zapatas), default=0.0)
        for s, h in secciones.items():
            ex._llamar(f"Sección {s}", sm.PropArea.SetSlab, s, LOSA_FOOTING, CASCARA_DELGADA, "CONCRETO_CIM", h)
        dentro = lambda z, c: z.x0 - 1e-3 <= c.cx <= z.x1 + 1e-3 and z.y0 - 1e-3 <= c.cy <= z.y1 + 1e-3  # noqa: E731
        for z in modelo.zapatas:
            nom = ex.area([(z.x0, z.y0), (z.x1, z.y0), (z.x1, z.y1), (z.x0, z.y1)], z.seccion)
            if not nom:
                continue
            suelo = ex.resorte_area(ctx.ks(z))
            ex._llamar(f"Resorte en {nom}", sm.AreaObj.SetSpringAssignment, nom, suelo)
            h = secciones.get(z.seccion, modelo.seccion_zapata(z.seccion).h)
            ex.carga_area(nom, "CM", ctx.q_relleno(z, h))
            ex.carga_area(nom, "CV", ctx.cfg.sc_piso)
            ex.n["zapatas"] += 1
            for c in (c for c in ctx.cargas.values() if dentro(z, c)):
                for pz in c.piezas:        # la silueta de la columna o de cada tramo de la placa, con el espesor de la zapata
                    hn = ex.area(pz, ex.losa_rigida(h))
                    # Donde se superpone, SAFE toma las propiedades del área Stiff: sin su propio resorte, bajo la columna
                    # o la placa no habría suelo (la presión se iba a los lados). Lleva el mismo de la zapata, como el motor
                    if hn:
                        ex._llamar(f"Resorte en {hn}", sm.AreaObj.SetSpringAssignment, hn, suelo)
                    # SAFE suma en la silueta la carga de área de la zapata: bajo la huella el peso del concreto (la Stiff
                    # no tiene peso propio) y ni relleno ni s/c (comprobado: reacción = la del motor)
                    ex.carga_area(hn, "CM", GAMMA_CONCRETO * h - ctx.q_relleno(z, h))
                    ex.carga_area(hn, "CV", -ctx.cfg.sc_piso)
        for v in modelo.vigas:
            a, b = extremo_viga(ctx.cargas, v.colA, v.nudoA), extremo_viga(ctx.cargas, v.colB, v.nudoB)
            if a and b:
                s = modelo.seccion_viga(v.seccion)
                ex.viga(a, b, s.nombre, s.b, s.h, ctx.ks(), v.resorte, [(z.x0, z.y0, z.x1, z.y1) for z in modelo.zapatas],
                        [secciones.get(z.seccion, modelo.seccion_zapata(z.seccion).h) for z in modelo.zapatas])
    if completo and modelo.vigas:
        ex.mallar_vigas(ctx.cfg.tam_malla)
    de_muros = {(round(x, 3), round(y, 3)) for c in ctx.cargas.values() for x, y, _ in c.nudos}
    for c in ctx.cargas.values():
        if c.nudos:                                    # placa: la reacción de cada nudo de su base en su nudo
            for x, y, casos in c.nudos:
                ex.carga_puntual(x, y, casos)
            ex.n["cargas"] -= len(c.nudos) - 1
        elif c.casos:
            # Un solo punto, el nudo de ETABS (el mismo de la viga). Con la sección en la carga, SAFE revisa el punzonamiento
            # con la columna centrada en ese punto y toda su carga: solo se le da si ahí está su centro, es un rectángulo
            # recto y el nudo es solo suyo
            k = c.caja()
            centrada = (round(c.cx, 3), round(c.cy, 3)) not in de_muros and abs(c.cx - (k[0] + k[2]) / 2) < 1e-3 and abs(c.cy - (k[1] + k[3]) / 2) < 1e-3
            recta = abs(area_y_centroide(c.huella)[0]) > 0.999 * (k[2] - k[0]) * (k[3] - k[1])
            ex.carga_puntual(c.cx, c.cy, c.casos, (k[2] - k[0], k[3] - k[1]) if completo and c.tipo == "columna" and centrada and recta else None)
    ex.dimensiones_cargas()
    ex.combinaciones(ctx.combos, no_lineal=completo)
    if completo:
        # Como lo modela Luis: todos los nudos sin desplazamiento en planta ni giro alrededor de z (UX, UY, RZ). El modelo
        # de placa no toma fuerzas horizontales y, sin esto, los casos no lineales no convergen (residuo ~1e11)
        ex._llamar("Restricción UX, UY, RZ", sm.PointObj.SetRestraint, "All", [True, True, False, False, False, True], 1)
    ex._llamar("Vista", sm.View.RefreshView, 0, False)
    n = ex.n
    sin_signo = [k for k in ("SX", "SY") if k in casos and k not in (getattr(ctx, "sismo_con_signo", None) or {})]
    if sin_signo:
        ex.avisos.insert(0, f"{', '.join(sin_signo)} sin el signo del modo dominante (valor absoluto de ETABS): reimporte de ETABS "
                            "antes de usar estas cargas en SAFE.")
    faltan = (completo and modelo.zapatas and not n["zapatas"]) or (ctx.cargas and not n["cargas"])
    if faltan:
        return {"exportado": False, "mensaje": "SAFE no recibió el modelo: " + (ex.avisos[0] if ex.avisos else "ninguna llamada respondió."),
                "avisos": ex.avisos[:20], **n}
    msg = (f"SAFE: {n['zapatas']} zapatas, {n['vigas']} vigas, " if completo else "SAFE: ") + \
          f"cargas de {n['cargas']} columnas y placas y {n['casos']} combinaciones" + \
          (" (casos no lineales: resortes solo a compresión)." if completo else ".")
    return {"exportado": True, "mensaje": msg + (f" {len(ex.avisos)} aviso(s)." if ex.avisos else ""), "avisos": ex.avisos[:20], **n}
