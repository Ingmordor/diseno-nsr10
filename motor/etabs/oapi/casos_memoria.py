"""
Casos de carga que muestra la memoria de cálculo (Tabla 3): carga muerta, carga viva y sismo en X e Y.

Módulo puro, sin ETABS: clasifica los casos y combinaciones de ``CargasModelo`` y arma las series
M3/V2 por estación en el formato de ``FuerzasBarra.por_combo``.
"""

from __future__ import annotations

import re
from typing import Any, Callable, Dict, Iterable, List, Optional, Sequence, Set, Tuple, Union

import numpy as np

from .modelo import CargasModelo

CAMPOS_CASO = ("M3_max", "M3_min", "V2_max", "V2_min")
NOMBRES_CM = ("CM", "DEAD", "D", "CARGA MUERTA", "MUERTA")
NOMBRES_CV = ("CV", "LIVE", "L", "CARGA VIVA", "VIVA")
PATRONES_CM = {1, 2}          # Dead, SuperDead (eLoadPatternType de ETABS)
PATRONES_CV = {3, 4, 11}      # Live, ReduceLive, RoofLive
PATRON_SISMO = 5
CASO_ESPECTRO = 4
CASO_MODAL = 3
NOMBRE_ENVOLVENTE_PROPIA = "Envolvente propia (E.060)"
# (factor CM, factor CV, factor sismo): E.060 1.4CM+1.7CV; 1.25(CM+CV)±S; 0.9CM±S
COMBINACIONES_E060 = ((1.4, 1.7, 0.0), (1.25, 1.25, 1.0), (0.9, 0.0, 1.0))
# NSR-10 B.2.4.2: 1.4D; 1.2D+1.6L; 1.2D+1.0L±E; 0.9D±E
COMBINACIONES_NSR10 = ((1.4, 0.0, 0.0), (1.2, 1.6, 0.0), (1.2, 1.0, 1.0), (0.9, 0.0, 1.0))

PATRON_OTRO = 8
_PALABRAS_CV = ("LIVE", "VIVA", "SOBRECARGA", "S/C")


def caso_gravedad(nombre: str, tipo_etabs: int) -> Optional[str]:
    """«CM» o «CV» de un patrón de carga de gravedad; None si no lo es (sismo, viento, temperatura…).

    Rige el tipo del patrón; uno de tipo «Other» se toma como carga viva si su nombre lo dice y, si no, como muerta."""
    if tipo_etabs in PATRONES_CM:
        return "CM"
    if tipo_etabs in PATRONES_CV:
        return "CV"
    if tipo_etabs != PATRON_OTRO:
        return None
    n = nombre.upper().strip()
    return "CV" if n in NOMBRES_CV or any(k in n for k in _PALABRAS_CV) else "CM"


# (M3_max, M3_min, V2_max, V2_min) de un caso alineados a las estaciones, o None si no se leyó
LectorCaso = Callable[[str], Optional[Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]]]
# (máximo, mínimo) de una fuerza de un caso alineados a las estaciones, o None si no se leyó
LectorCampo = Callable[[str], Optional[Tuple[np.ndarray, np.ndarray]]]


def _direccion_sismo(nombre: str) -> Optional[str]:
    """«SDX (Exc-Y)» → SX: rige la última X o Y del nombre sin lo que va entre paréntesis."""
    letras = re.findall(r"[XY]", re.sub(r"\(.*?\)", "", nombre).upper())
    return f"S{letras[-1]}" if letras else None


def nombres_caso(valor: Union[str, Sequence[str], None], conocidos: Iterable[str] = ()) -> List[str]:
    """Nombres de un caso asignado: una lista ya viene separada; un texto «A+B» se parte, salvo que sea un nombre del modelo."""
    if isinstance(valor, (list, tuple)):
        return [str(n) for n in valor if n]
    texto = str(valor or "").strip()
    if texto in set(conocidos):
        return [texto]
    return [n.strip() for n in re.split(r"[+,]", texto) if n.strip()]


def etiquetas_casos(casos: Dict[str, Union[str, List[str]]]) -> Dict[str, str]:
    """{"CM": "Dead + SCM", ...} para mostrar y guardar en el modelo."""
    return {k: v if isinstance(v, str) else " + ".join(v) for k, v in casos.items()}


def _es_sismico(nombre: str, cargas: CargasModelo, pila: Tuple[str, ...] = ()) -> bool:
    """Caso sísmico, o combinación compuesta solo de casos sísmicos («SX DISEÑO»)."""
    if nombre in pila:
        return False
    for cb in cargas.combinaciones:
        if cb.nombre == nombre:
            return all(_es_sismico(it.nombre, cargas, pila + (nombre,)) for it in cb.items)
    patrones = {p.nombre: p.tipo_etabs for p in cargas.patrones}
    caso = next((c for c in cargas.casos if c.nombre == nombre), None)
    return caso is not None and (caso.tipo_etabs == CASO_ESPECTRO or patrones.get(nombre) == PATRON_SISMO)


def casos_espectrales(cargas: CargasModelo) -> Set[str]:
    """Casos de espectro de respuesta y combinaciones hechas solo de ellos (p. ej. «SXSEV» = 1.12·SXDIN, el espectral
    escalado al 80 o 90 % del estático, o la envolvente de las excentricidades): ETABS entrega solo valores absolutos y
    hay que firmarlos."""
    esp = {c.nombre for c in cargas.casos if c.tipo_etabs == CASO_ESPECTRO}
    combos = {c.nombre: c for c in cargas.combinaciones}
    cambio = True
    while cambio:                     # combinaciones de combinaciones espectrales
        cambio = False
        for c in combos.values():
            if c.nombre not in esp and c.tipo in ("lineal", "envolvente", "srss", "absoluta") and c.items and all(i.nombre in esp for i in c.items):
                esp.add(c.nombre)
                cambio = True
    return esp


def clasificar_casos_memoria(cargas: CargasModelo, combo_env: Optional[str],
                             asignados: Optional[Dict[str, List[str]]] = None) -> Dict[str, List[str]]:
    """
    {"CM": [...], "CV": [...], "SX": [...], "SY": [...]}.

    Lo que el usuario asignó manda; una clave asignada vacía queda sin ese caso. Lo demás se deduce:
    CM y CV: la combinación o caso con ese nombre, o bien los casos estáticos de sus patrones (se suman).
    SX y SY: lo sísmico que compone la envolvente de diseño, o bien los espectros del modelo (se envuelven).
    """
    combos = {c.nombre: c for c in cargas.combinaciones}
    casos = {c.nombre: c for c in cargas.casos}
    patrones = {p.nombre: p.tipo_etabs for p in cargas.patrones}

    def gravedad(candidatos: Sequence[str], tipos: Set[int]) -> List[str]:
        # Un caso con ese nombre no basta: «Carga Muerta» suele ir aparte de «Peso Propio» y CM es la suma
        for nombre in combos:
            if nombre.strip().upper() in candidatos:
                return [nombre]
        por_patron = [c.nombre for c in cargas.casos
                      if c.tipo_etabs == 1 and not c.nombre.startswith("~") and patrones.get(c.nombre) in tipos]
        return por_patron or [n for n in casos if n.strip().upper() in candidatos]

    # SZ (sismo vertical) solo si se asignó al importar, como en columnas, placas y cimentación
    res: Dict[str, List[str]] = {"CM": gravedad(NOMBRES_CM, PATRONES_CM), "CV": gravedad(NOMBRES_CV, PATRONES_CV),
                                 "SX": [], "SY": [], "SZ": []}

    def recorrer(nombre: str, pila: Tuple[str, ...] = ()) -> None:
        if nombre in pila:
            return
        if _es_sismico(nombre, cargas):
            d = _direccion_sismo(nombre)
            if d and nombre not in res[d]:
                res[d].append(nombre)
        elif nombre in combos:
            for it in combos[nombre].items:
                recorrer(it.nombre, pila + (nombre,))

    if combo_env:
        recorrer(combo_env)
    if not res["SX"] and not res["SY"]:
        for c in cargas.casos:
            d = _direccion_sismo(c.nombre)
            if d and not c.nombre.startswith("~") and _es_sismico(c.nombre, cargas):
                res[d].append(c.nombre)
    res.update({k: nombres_caso(v) for k, v in (asignados or {}).items() if k in res})
    return {k: v for k, v in res.items() if v}


def sugerir_casos_asignados(cargas: CargasModelo, combo_env: Optional[str]) -> Dict[str, List[str]]:
    """
    Asignación inicial de la tabla de casos. En sismo prefiere la combinación de diseño de esa dirección
    («SX DISEÑO»: el espectro ya escalado) sobre los casos sueltos.
    """
    res = clasificar_casos_memoria(cargas, combo_env)
    puros = [c.nombre for c in cargas.combinaciones if c.items and _es_sismico(c.nombre, cargas)]
    for clave in ("SX", "SY"):
        propios = [n for n in puros if _direccion_sismo(n) == clave]
        de_diseno = next((n for n in propios if "DIS" in n.upper()), None)
        en_envolvente = [n for n in res.get(clave, []) if n in propios]
        elegido = [de_diseno] if de_diseno else en_envolvente or propios[:1]
        if elegido:
            res[clave] = elegido
    return {k: res.get(k, []) for k in ("CM", "CV", "SX", "SY")}


def servicio_de_casos(por_combo: Dict[str, Dict[str, List[float]]]) -> Optional[List[float]]:
    """|V| de servicio CM + CV en cada estación; None si falta alguno de los dos."""
    cm, cv = por_combo.get("CM"), por_combo.get("CV")
    if not cm or not cv:
        return None
    return [round(abs(a + b), 3) for a, b in zip(cm["V2_max"], cv["V2_max"])]


def series_memoria(n: int, clasificados: Dict[str, List[str]], lector_gravedad: LectorCaso, lector_sismo: LectorCaso,
                   espectrales: Set[str]) -> Dict[str, Dict[str, List[float]]]:
    """Series de cada clave en `n` estaciones: CM y CV se suman; SX y SY se envuelven."""
    salida: Dict[str, Dict[str, List[float]]] = {}
    for clave, nombres in clasificados.items():
        lector = lector_gravedad if clave in ("CM", "CV") else lector_sismo
        acum: Optional[List[np.ndarray]] = None
        for nombre in nombres:
            leido = lector(nombre)
            if leido is None:
                continue
            vals = list(leido)
            if nombre in espectrales:
                vals = [np.abs(vals[0]), -np.abs(vals[0]), np.abs(vals[2]), -np.abs(vals[2])]
            if acum is None:
                acum = vals
            elif clave in ("CM", "CV"):
                acum = [a + v for a, v in zip(acum, vals)]
            else:
                acum = [np.maximum(acum[0], vals[0]), np.minimum(acum[1], vals[1]),
                        np.maximum(acum[2], vals[2]), np.minimum(acum[3], vals[3])]
        if acum is not None and all(len(a) == n for a in acum):
            salida[clave] = {c: [round(float(v), 3) for v in a] for c, a in zip(CAMPOS_CASO, acum)}
    return salida


def envolvente_de_campo(clasificados: Dict[str, List[str]], leer_gravedad: LectorCampo,
                        leer_sismo: LectorCampo,
                        combinaciones: Tuple[Tuple[float, float, float], ...] = COMBINACIONES_NSR10) -> Optional[Tuple[np.ndarray, np.ndarray]]:
    """
    (máximo, mínimo) de una fuerza con las combinaciones E.060, armadas con CM, CV y el sismo de cada dirección
    por separado. CM y CV suman sus nombres; el sismo vale ± su mayor valor absoluto. Con sismo vertical asignado (SZ),
    cada combinación con sismo lo suma y lo resta, como columnas (cargas.combinaciones). None si no hay CM.
    """
    def sumar(clave: str) -> Optional[Tuple[np.ndarray, np.ndarray]]:
        leidos = [v for v in (leer_gravedad(n) for n in clasificados.get(clave, [])) if v is not None]
        return (sum(v[0] for v in leidos), sum(v[1] for v in leidos)) if leidos else None

    cm, cv = sumar("CM"), sumar("CV")
    if cm is None:
        return None
    if cv is None:
        cv = (np.zeros_like(cm[0]), np.zeros_like(cm[0]))
    sismos: List[np.ndarray] = []
    for clave in ("SX", "SY"):
        leidos = [v for v in (leer_sismo(n) for n in clasificados.get(clave, [])) if v is not None]
        if leidos:
            sismos.append(np.max([np.maximum(np.abs(hi), np.abs(lo)) for hi, lo in leidos], axis=0))
    verticales = [v for v in (leer_sismo(n) for n in clasificados.get("SZ", [])) if v is not None]
    sz = np.max([np.maximum(np.abs(hi), np.abs(lo)) for hi, lo in verticales], axis=0) if verticales else 0.0
    altos, bajos = [], []
    for f_cm, f_cv, f_s in combinaciones:
        for s in (sismos if f_s and sismos else [np.zeros_like(cm[0])]):
            s = f_s * s + (sz if f_s else 0.0)
            altos.append(f_cm * cm[0] + f_cv * cv[0] + s)
            bajos.append(f_cm * cm[1] + f_cv * cv[1] - s)
    return np.max(altos, axis=0), np.min(bajos, axis=0)


def lector_campo(stas: np.ndarray, casos: Sequence[str], valores: np.ndarray, estaciones: np.ndarray,
                 cache: Optional[Dict[str, Any]] = None) -> LectorCampo:
    """Lector de una fuerza sobre las filas de ``Results.FrameForce`` de una barra.

    ``cache``: diccionario compartido entre los lectores de las fuerzas de una misma barra (mismas filas, otros
    valores): las filas de cada caso por estación se buscan una sola vez."""
    cache = {} if cache is None else cache
    if ("base",) not in cache:
        cache[("base",)] = (np.array(casos), [np.abs(stas - s) < 0.005 for s in estaciones])
    nombres, en_estacion = cache[("base",)]

    def leer(nombre: str) -> Optional[Tuple[np.ndarray, np.ndarray]]:
        if ("caso", nombre) not in cache:
            del_caso = nombres == nombre
            filas = [del_caso & e for e in en_estacion]
            cache[("caso", nombre)] = filas if all(f.any() for f in filas) else None
        filas = cache[("caso", nombre)]
        if filas is None:
            return None
        return np.array([valores[f].max() for f in filas]), np.array([valores[f].min() for f in filas])
    return leer


def lector_filas(stas: np.ndarray, casos: Sequence[str], m3: np.ndarray, v2: np.ndarray, estaciones: np.ndarray) -> LectorCaso:
    """Lector sobre las filas de ``Results.FrameForce`` de una barra."""
    nombres = np.array(casos)

    def leer(nombre: str) -> Optional[Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]]:
        del_caso = nombres == nombre
        if not del_caso.any():
            return None
        filas = [del_caso & (np.abs(stas - s) < 0.005) for s in estaciones]
        if not all(f.any() for f in filas):
            return None
        return (np.array([m3[f].max() for f in filas]), np.array([m3[f].min() for f in filas]),
                np.array([v2[f].max() for f in filas]), np.array([v2[f].min() for f in filas]))
    return leer


def sin_sismo_vacio(asignados: Optional[Dict[str, Any]], cargas: CargasModelo, combo_env: Optional[str],
                    advertencias: List[str]) -> Optional[Dict[str, Any]]:
    """SX y SY asignados a una combinación sin casos en ETABS (p. ej. «SX DISEÑO» creada y dejada vacía) dan sismo cero
    en columnas, memorias y cimentación sin ningún error de ETABS: se reemplazan por la combinación de diseño sugerida
    de esa dirección (o se quitan) y se avisa. Acepta {clave: [nombres]} o {clave: "nombre"}."""
    if not asignados:
        return asignados
    vacias = {c.nombre for c in cargas.combinaciones if not c.items}
    sugeridos: Optional[Dict[str, List[str]]] = None
    out = dict(asignados)
    for clave in ("SX", "SY"):
        v = out.get(clave)
        nombres = [v] if isinstance(v, str) else list(v or [])
        if not any(n in vacias for n in nombres):
            continue
        quedan = [n for n in nombres if n not in vacias]
        if not quedan:
            if sugeridos is None:
                sugeridos = sugerir_casos_asignados(cargas, combo_env)
            quedan = [n for n in sugeridos.get(clave, []) if n not in vacias]
        malas = ", ".join(f"«{n}»" for n in nombres if n in vacias)
        cambio = f"se usó {', '.join(f'«{n}»' for n in quedan)}" if quedan else "queda sin sismo"
        advertencias.append(f"{clave}: la combinación {malas} no tiene casos en ETABS; {cambio}.")
        out[clave] = (quedan[0] if quedan else "") if isinstance(v, str) else quedan
    return out
