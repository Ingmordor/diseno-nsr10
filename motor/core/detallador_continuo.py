# -*- coding: utf-8 -*-
"""
Motor de Detallado Continuo (E.060 / criterios ACI 318).

Implementa, para una ``VigaContinua`` completa:
  1. Acero corrido superior e inferior a lo largo de toda la viga (ganchos a 90° solo en los
     extremos de la viga; anclaje recto Ld en placas interiores si la configuración lo indica).
  2. Bastones superiores pasantes en nudos interiores (1 o 2 escalones) y bastones extremos con gancho.
  3. Refuerzo inferior: balancines centrales (vanos dominados por gravedad) y bastones inferiores en
     apoyos (sismo / inversión de momentos, E.060 Cap. 21).
  4. Estribos por capacidad sismorresistente (Ve, Lo = 2h, So, Snc) con verificación de torsión.
  5. Verificaciones normativas con estado de aprobación.

El resultado es un diccionario 100% serializable a JSON.
"""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass, field
from typing import TYPE_CHECKING, Any, Dict, List, Optional, Sequence, Tuple

import numpy as np

from .armadura import ArmaduraRefuerzo, GrupoBastones, SelectorVarillas
from .constantes import DX_GANCHO_CONCENTRICO, HOLGURA_PATAS, LONGITUD_COMERCIAL_BARRA, PHI_CORTE, REC_ANCLAJE_APOYO, TABLA_ACEROS
from .cortante import DisenoCortante
from .cortes_teoricos import CalculadorCortesTeoricos
from .flexion import DisenoFlexion
from .nudo_apoyo import MODO_ANCLADO_LD, MODO_GANCHO_90, MODO_PASANTE, NudoApoyo
from .torsion import DisenoTorsion
from .tramo_continuo import TramoContinuo

if TYPE_CHECKING:
    from .viga_continua import VigaContinua

TOL_AS = 1.0e-3       # cm²
TOL_M = 1.0e-3        # tonf-m
redondear_arriba = CalculadorCortesTeoricos.redondear_multiplo_05


def redondear_abajo(x_m: float) -> float:
    return CalculadorCortesTeoricos.redondear_multiplo_05(x_m, hacia_arriba=False)


def pata_gancho_90(db_cm: float) -> float:
    """Pata del gancho estándar a 90°, medida por fuera (m): 12 db de extensión después del doblez (E.060 7.1.2) más el
    radio interior del doblez y la barra: D = 6 db hasta Ø1" y 8 db de Ø1 1/8" a Ø1 3/8" (E.060 7.2.1) → 16 db o 17 db."""
    D = 6.0 if db_cm <= 2.54 + 1e-6 else 8.0
    return (12.0 + D / 2.0 + 1.0) * db_cm / 100.0


def orden_gancho(tipo: str, x_inicio: float, x_fin: float) -> Tuple[bool, float]:
    """Orden de los ganchos de un apoyo, de la cara exterior al interior: corrida y luego el bastón más largo."""
    return not tipo.startswith("CORRIDA"), -(x_fin - x_inicio)


@dataclass
class BarraDetallada:
    """Barra física de refuerzo longitudinal con su geometría global (m)."""

    id_barra: str
    tipo: str
    cara: str                       # 'sup' | 'inf'
    diametro: str
    cantidad: int
    capa: int
    x_inicio: float                 # abscisa global del inicio del tramo recto
    x_fin: float                    # abscisa global del fin del tramo recto
    longitud_total: float           # longitud de corte (incluye ganchos), múltiplo de 0.05 m
    gancho_inicio: float = 0.0      # longitud vertical del gancho a 90° en el inicio (m)
    gancho_fin: float = 0.0
    anclaje_inicio: str = "recto"   # 'gancho_90' | 'anclado_ld' | 'recto'
    anclaje_fin: str = "recto"
    escalon: int = 1
    apoyo_idx: Optional[int] = None
    tramo_idx: Optional[int] = None
    L_izq: Optional[float] = None
    L_der: Optional[float] = None
    notas: List[str] = field(default_factory=list)
    # Fijada por el usuario (lápiz mágico): no se mueve de capa ni se cambia; el resto se diseña alrededor
    fija: bool = False

    @property
    def rotulo(self) -> str:
        return f"{self.cantidad}Ø{self.diametro} L={self.longitud_total:.2f}m"

    @property
    def area(self) -> float:
        return self.cantidad * TABLA_ACEROS[self.diametro]["area"]

    def to_dict(self) -> Dict[str, Any]:
        d = asdict(self)
        d["rotulo_texto"] = self.rotulo
        d["area"] = round(self.area, 3)
        return d


@dataclass
class DatosTramo:
    """Objetos de cálculo asociados a un tramo."""

    tramo: TramoContinuo
    flex: DisenoFlexion
    calc: CalculadorCortesTeoricos
    selector: SelectorVarillas
    curvas: Dict[str, Any]
    db_estribo: float


def _limpiar(obj: Any) -> Any:
    """Convierte recursivamente tipos numpy a tipos nativos JSON."""
    if isinstance(obj, dict):
        return {str(k): _limpiar(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_limpiar(v) for v in obj]
    if isinstance(obj, np.ndarray):
        return [_limpiar(v) for v in obj.tolist()]
    if isinstance(obj, (np.floating,)):
        return float(obj)
    if isinstance(obj, (np.integer,)):
        return int(obj)
    if isinstance(obj, (np.bool_,)):
        return bool(obj)
    if isinstance(obj, float) and not math.isfinite(obj):
        return None
    return obj


class DetalladorContinuo:
    """Motor de detallado de armaduras de la viga continua completa."""

    def __init__(self, viga: "VigaContinua", armado_fijo: Optional[Dict[str, Any]] = None) -> None:
        self.viga = viga
        self.cfg = viga.config
        self.sistema = self.cfg.sistema_flexion
        self.advertencias: List[str] = []
        self.barras: List[BarraDetallada] = []
        # Lápiz mágico: barras que el usuario fijó y zonas donde quitó un bastón o balancín (ahí no se coloca otro)
        self.fijas: List[BarraDetallada] = []
        self.corrida_fija: Dict[str, Tuple[int, str]] = {}
        self.sin_baston: set = set()       # (cara, apoyo_idx)
        self.sin_balancin: set = set()     # tramo_idx
        self._cargar_armado_fijo(armado_fijo or {})
        self.verificaciones: List[Dict[str, Any]] = []
        self.datos: List[DatosTramo] = []
        self.corridas: Dict[str, Dict[str, Any]] = {}
        self.nudos: Dict[str, List[Dict[str, Any]]] = {"sup": [], "inf": []}
        self.balancines: List[Dict[str, Any]] = []
        self.estribos: List[Dict[str, Any]] = []
        self.caras: List[Dict[str, Any]] = []

    def _cargar_armado_fijo(self, a: Dict[str, Any]) -> None:
        """Barras fijas del usuario (la corrida de una cara fija su diámetro y cantidad) y zonas sin bastón o balancín."""
        for d in a.get("barras", []):
            cara = str(d["cara"])
            if str(d["tipo"]).startswith("CORRIDA"):
                self.corrida_fija[cara] = (int(d["cantidad"]), str(d["diametro"]))
                continue
            x0, x1 = float(d["x_inicio"]), float(d["x_fin"])
            g0, g1 = float(d.get("gancho_inicio", 0.0)), float(d.get("gancho_fin", 0.0))
            # El dibujo anida los ganchos exteriores (los corre hacia adentro y alarga la pata): se vuelven a la
            # posición de diseño para que cada pasada del lápiz no los desplace otra vez
            db = TABLA_ACEROS[str(d["diametro"])]["diam"]
            a0, an = self.viga.apoyos[0], self.viga.apoyos[-1]
            if g0 > 0.0 and x0 < a0.x_fin + 1.0e-6:
                x0, g0 = a0.x_inicio + REC_ANCLAJE_APOYO, self._gancho(cara, db)
            if g1 > 0.0 and x1 > an.x_inicio - 1.0e-6:
                x1, g1 = an.x_fin - REC_ANCLAJE_APOYO, self._gancho(cara, db)
            idb = str(d["id_barra"])
            self.fijas.append(BarraDetallada(
                id_barra=idb if idb.startswith("FIJA_") else f"FIJA_{idb}", tipo=str(d["tipo"]), cara=cara,
                diametro=str(d["diametro"]), cantidad=int(d["cantidad"]), capa=int(d.get("capa", 1)),
                x_inicio=x0, x_fin=x1, longitud_total=redondear_arriba(x1 - x0 + g0 + g1), gancho_inicio=g0, gancho_fin=g1,
                anclaje_inicio=str(d.get("anclaje_inicio", "recto")), anclaje_fin=str(d.get("anclaje_fin", "recto")),
                apoyo_idx=d.get("apoyo_idx"), tramo_idx=d.get("tramo_idx"), L_izq=d.get("L_izq"), L_der=d.get("L_der"),
                notas=["Fijada por el usuario."], fija=True))
        for z in a.get("prohibidas", []):
            if z.get("apoyo_idx") is not None:
                self.sin_baston.add((str(z["cara"]), int(z["apoyo_idx"])))
            elif z.get("tramo_idx") is not None:
                self.sin_balancin.add(int(z["tramo_idx"]))

    def _as_fijas(self, cara: str, x: float, hacia: int = 0) -> float:
        """As (cm²) de las barras fijas de una cara en x; hacia = +1/−1 exige que sigan hacia la derecha/izquierda."""
        bs = [b for b in self.fijas if b.cara == cara and b.x_inicio <= x + 1.0e-6 and b.x_fin >= x - 1.0e-6]
        if hacia > 0:
            bs = [b for b in bs if b.x_fin > x + 0.01]
        elif hacia < 0:
            bs = [b for b in bs if b.x_inicio < x - 0.01]
        return sum(b.area for b in bs)

    def _as_fijas_cara(self, apoyo_idx: int, lado_nudo: str, cara: str) -> float:
        """As de las barras fijas que cruzan la cara del apoyo hacia el tramo de ese lado."""
        a = self.viga.apoyos[apoyo_idx]
        return self._as_fijas(cara, a.x_fin, +1) if lado_nudo == "der" else self._as_fijas(cara, a.x_inicio, -1)

    def _n_fijas_cara(self, apoyo_idx: int, lado_nudo: str, cara: str) -> int:
        """Número de barras fijas que cruzan la cara del apoyo hacia el tramo de ese lado."""
        a = self.viga.apoyos[apoyo_idx]
        x, hacia = (a.x_fin, +1) if lado_nudo == "der" else (a.x_inicio, -1)
        bs = [b for b in self.fijas if b.cara == cara and b.x_inicio <= x + 1.0e-6 and b.x_fin >= x - 1.0e-6
              and (b.x_fin > x + 0.01 if hacia > 0 else b.x_inicio < x - 0.01)]
        return sum(b.cantidad for b in bs)

    # Utilidades
    def _peralte(self, dt: DatosTramo, n_capas: int, db_long: float) -> float:
        t = dt.tramo
        return DisenoFlexion.peralte_efectivo(
            t.h, self.cfg.metodo_peralte_d, t.seccion.rec_libre, dt.db_estribo, db_long, n_capas,
            self.cfg.d_practico_1capa, self.cfg.d_practico_2capas)

    def _d_corrida(self, dt: DatosTramo, cara: str) -> float:
        return self._peralte(dt, 1, self.corridas[cara]["db"])

    def _es_barra_superior_ld(self, dt: DatosTramo, cara: str) -> bool:
        """ψt = 1.3 si la barra es superior con más de 30 cm de concreto fresco debajo."""
        return cara == "sup" and dt.tramo.h > 30.0 + self.cfg.d_practico_1capa

    def _gancho(self, cara: str, db_cm: float) -> float:
        h_cfg = self.cfg.h_gancho_sup if cara == "sup" else self.cfg.h_gancho_inf
        # Sin redondear antes al cm: la pata nunca baja de la del gancho estándar
        return round(math.ceil(max(h_cfg, pata_gancho_90(db_cm)) / 0.05 - 1.0e-6) * 0.05, 2)

    def _verif(self, ambito: str, descripcion: str, valor: float, limite: float, cumple: bool,
               norma: str = "", aviso: bool = False) -> None:
        """``aviso``: si no cumple se informa, pero no cuenta como falla de la viga."""
        self.verificaciones.append({
            "ambito": ambito, "descripcion": descripcion, "valor": round(float(valor), 3),
            "limite": round(float(limite), 3), "cumple": bool(cumple), "norma": norma, "aviso": aviso,
        })

    # 1. Preparación
    def _preparar(self) -> None:
        cfg = self.cfg
        nom_est0 = cfg.diametros_estribos[0]
        db_est0 = TABLA_ACEROS[nom_est0]["diam"]
        for t in self.viga.tramos:
            flex = DisenoFlexion(t.materiales, t.seccion, sistema_estructural=self.sistema,
                                 considerar_4_3=cfg.criterios_aci,   # la E.060 sísmica no admite 4/3 (21.4.4.1 y 21.5.2.1)
                                 considerar_compresion=cfg.considerar_as_compresion,
                                 minimo_14_fy=cfg.criterios_aci)
            calc = CalculadorCortesTeoricos(t.materiales, t.seccion, t.L_n)
            selector = SelectorVarillas(t.b, t.seccion.rec_libre, db_est0)
            curvas = t.curvas_diseno(cfg.sistema_estructural, cfg.factor_sismo)
            self.datos.append(DatosTramo(t, flex, calc, selector, curvas, db_est0))

    # 2. Acero corrido
    def _seleccionar_corridas(self) -> None:
        cfg = self.cfg
        dt_crit = max(self.datos, key=lambda dt: max(dt.curvas["Mneg_izq"], dt.curvas["Mneg_der"]))
        n_barras = cfg.n_barras_corridas(dt_crit.tramo.b)
        db_ref = TABLA_ACEROS[sorted(cfg.diametros_corridas, key=lambda d: TABLA_ACEROS[d]["area"])[0]]["diam"]

        req = {"sup": 0.0, "inf": 0.0}
        for dt in self.datos:
            d1 = self._peralte(dt, 1, db_ref)
            c = dt.curvas
            for cara, M in (("sup", c["Mneg_cen"]), ("inf", c["k2"] * c["Mmax_caras"])):
                As_calc = max(0.0, dt.flex.disenar_seccion(M, d1)["As_calc"])
                req[cara] = max(req[cara], As_calc, dt.flex.As_min_exigido(As_calc, d1))

        # Donde el usuario quitó un bastón o un balancín no se pone otro: lo que falte ahí lo cubre la corrida
        for cara, i in self.sin_baston:
            a = self.viga.apoyos[i]
            for t, lado, x, hacia in ((self.viga.tramo_izq_de(a), "der", a.x_inicio, -1), (self.viga.tramo_der_de(a), "izq", a.x_fin, +1)):
                if t is None:
                    continue
                dt = self.datos[t.indice]
                M = dt.curvas[("Mneg_" if cara == "sup" else "Mpos_") + lado]
                As = dt.flex.disenar_seccion(M, self._peralte(dt, 1, db_ref))["As_req"] - self._as_fijas(cara, x, hacia)
                req[cara] = max(req[cara], As)
        for k in self.sin_balancin:
            dt = self.datos[k]
            x = dt.tramo.x_inicio_global + float(dt.curvas["x_Mpos_cen"])
            As = dt.flex.disenar_seccion(dt.curvas["Mpos_cen"], self._peralte(dt, 1, db_ref))["As_req"] - self._as_fijas("inf", x)
            req["inf"] = max(req["inf"], As)

        for cara in ("sup", "inf"):
            if cara in self.corrida_fija:     # la del usuario, tal cual
                n, diam = self.corrida_fija[cara]
                area = n * TABLA_ACEROS[diam]["area"]
                sel = {"barras": [(n, diam)], "diametro": diam, "cantidad": n, "area": round(area, 3),
                       "db": TABLA_ACEROS[diam]["diam"], "cubre_requerido": area >= req[cara] - 1.0e-6, "As_req": req[cara],
                       "texto": f"{n}Ø{diam}", "fija": True}
            else:
                sel = dt_crit.selector.seleccionar_corrida(req[cara], n_barras, cfg.diametros_corridas)
                # Si el usuario quitó un bastón o balancín, la corrida puede llevar más barras para cubrir esa zona
                hay_prohibidas = any(c == cara for c, _ in self.sin_baston) or (cara == "inf" and self.sin_balancin)
                n = n_barras
                while hay_prohibidas and not sel["cubre_requerido"] and n < n_barras + 3:
                    n += 1
                    sel = dt_crit.selector.seleccionar_corrida(req[cara], n, cfg.diametros_corridas)
                # Se eligió con el peralte de la barra más delgada; con la elegida (d algo menor) se revisa la regla k2 de
                # la verificación (ϕMn ≥ k2·Mu máx en las caras) y, si queda corta, se vuelve a elegir
                for dt in self.datos:
                    objetivo = dt.curvas["k2"] * max(abs(dt.curvas[f"{s}_{l}"]) for s in ("Mneg", "Mpos") for l in ("izq", "der"))
                    d_sel = self._peralte(dt, 1, sel["db"])
                    if objetivo > 0 and dt.flex.calcular_phiMn_exacto(sel["area"], d_sel, 0.0, dt.tramo.h - d_sel) < objetivo - TOL_M:
                        req[cara] = max(req[cara], dt.flex.disenar_seccion(objetivo, d_sel)["As_req"])
                        sel = dt_crit.selector.seleccionar_corrida(req[cara], n, cfg.diametros_corridas)
                        # Si con esa cantidad y los diámetros permitidos no alcanza, una barra más
                        while not sel["cubre_requerido"] and n < n_barras + 2:
                            n += 1
                            sel = dt_crit.selector.seleccionar_corrida(req[cara], n, cfg.diametros_corridas)
            sel["cara"] = cara
            self.corridas[cara] = sel
            if not sel["cubre_requerido"]:
                self.advertencias.append(f"Corrida {cara}: {sel['texto']} no cubre As_req={req[cara]:.2f} cm² "
                                         f"con los diámetros permitidos.")

        for dt in self.datos:
            d_sup = self._d_corrida(dt, "sup")
            d_inf = self._d_corrida(dt, "inf")
            dt.tramo.configurar_peralte(dt.tramo.h - d_sup, dt.tramo.h - d_inf)

        for cara in ("sup", "inf"):
            self.corridas[cara]["phiMn_por_tramo"] = [self._phiMn(dt, cara, self.corridas[cara]["area"], 1,
                                                                  self.corridas[cara]["db"])
                                                      for dt in self.datos]
            self.corridas[cara]["barras_fisicas"] = self._barras_corridas(cara)
            if cara in self.corrida_fija:
                for b in self.barras:
                    if b.cara == cara and b.tipo.startswith("CORRIDA"):
                        b.fija = True

    def _phiMn(self, dt: DatosTramo, cara: str, As_t: float, n_capas: int, db_long: float,
               As_c: Optional[float] = None) -> float:
        """ϕMn (tonf-m) de la cara indicada con As_t en tracción; compresión = corrida opuesta por defecto."""
        otra = "inf" if cara == "sup" else "sup"
        d = self._peralte(dt, n_capas, db_long)
        As_comp = self.corridas[otra]["area"] if As_c is None else As_c
        d_c = dt.tramo.h - self._d_corrida(dt, otra)
        return dt.flex.calcular_phiMn_exacto(As_t, d, As_comp, d_c)

    def _barras_corridas(self, cara: str) -> List[Dict[str, Any]]:
        """Genera los segmentos físicos de la corrida (cortada solo en placas 'anclado_ld')."""
        sel = self.corridas[cara]
        apoyos = self.viga.apoyos
        es_sup_ld = any(self._es_barra_superior_ld(dt, cara) for dt in self.datos)
        ld_m = redondear_arriba(self.datos[0].calc.calcular_ld_e060(sel["db"], es_sup_ld) / 100.0)
        cortes = [a.indice for a in self.viga.nudos_interiores if a.modo_anclaje(ld_m) == MODO_ANCLADO_LD]
        limites = [0] + cortes + [len(apoyos) - 1]
        gancho = self._gancho(cara, sel["db"])
        tipo = "CORRIDA_SUPERIOR" if cara == "sup" else "CORRIDA_INFERIOR"
        resumen: List[Dict[str, Any]] = []

        for k, (ia, ib) in enumerate(zip(limites[:-1], limites[1:])):
            a, b = apoyos[ia], apoyos[ib]
            ini_ext, fin_ext = ia == 0, ib == len(apoyos) - 1
            x_ini = a.x_inicio + REC_ANCLAJE_APOYO if ini_ext else a.x_fin - ld_m
            x_fin = b.x_fin - REC_ANCLAJE_APOYO if fin_ext else b.x_inicio + ld_m
            g_i = gancho if ini_ext else 0.0
            g_f = gancho if fin_ext else 0.0
            L_tot = redondear_arriba(x_fin - x_ini + g_i + g_f)
            barra = BarraDetallada(
                id_barra=f"CORRIDA_{cara.upper()}_SEG_{k + 1}", tipo=tipo, cara=cara,
                diametro=sel["diametro"], cantidad=sel["cantidad"], capa=1,
                x_inicio=round(x_ini, 4), x_fin=round(x_fin, 4), longitud_total=L_tot,
                gancho_inicio=g_i, gancho_fin=g_f,
                anclaje_inicio=MODO_GANCHO_90 if ini_ext else MODO_ANCLADO_LD,
                anclaje_fin=MODO_GANCHO_90 if fin_ext else MODO_ANCLADO_LD)
            emp = self._empalmes(L_tot, sel["db"], cara)
            if emp["n_empalmes"] > 0:
                barra.notas.append(f"Requiere {emp['n_empalmes']} empalme(s) por traslapo de "
                                   f"{emp['L_empalme']:.2f} m ({emp['zona']}).")
            self.barras.append(barra)
            resumen.append({"id_barra": barra.id_barra, "x_inicio": barra.x_inicio, "x_fin": barra.x_fin,
                            "longitud_total": L_tot, "gancho": gancho, "empalmes": emp,
                            "apoyo_inicio": ia, "apoyo_fin": ib})
        return resumen

    def _empalmes(self, L_total: float, db_cm: float, cara: str) -> Dict[str, Any]:
        """Empalmes por traslapo clase B requeridos por longitud comercial de 9 m."""
        es_sup = cara == "sup" and any(self._es_barra_superior_ld(dt, cara) for dt in self.datos)
        L_emp = redondear_arriba(self.datos[0].calc.longitud_empalme(db_cm, es_sup) / 100.0)
        if L_total <= LONGITUD_COMERCIAL_BARRA:
            n = 0
        else:
            n = int(math.ceil((L_total - L_emp) / (LONGITUD_COMERCIAL_BARRA - L_emp))) - 1
        zona = ("tercio central de los vanos" if cara == "sup"
                else "fuera de los nudos y de 2h desde las caras (E.060 21.5.2.3)")
        return {"n_empalmes": max(0, n), "L_empalme": L_emp, "zona": zona}

    # 3. Bastones en nudos (superiores e inferiores)
    def _lados_nudo(self, apoyo: NudoApoyo) -> List[Tuple[str, DatosTramo, str]]:
        """[(lado_del_nudo, datos_tramo, lado_en_el_tramo), ...]"""
        lados: List[Tuple[str, DatosTramo, str]] = []
        t_izq = self.viga.tramo_izq_de(apoyo)
        t_der = self.viga.tramo_der_de(apoyo)
        if t_izq is not None:
            lados.append(("izq", self.datos[t_izq.indice], "der"))
        if t_der is not None:
            lados.append(("der", self.datos[t_der.indice], "izq"))
        return lados

    def _momento_cara(self, dt: DatosTramo, lado_tramo: str, cara: str) -> float:
        """
        Momento de diseño en la cara, del diagrama amplificado del capítulo 21: en la cara inferior ya incluye
        M+ ≥ k1·M- de esa misma cara (``curvas_diseno``; no en un extremo liberado). El acero sigue al diagrama: no se
        sube por la resistencia negativa colocada, que suele exceder la demanda.
        """
        return float(dt.curvas[("Mneg_" if cara == "sup" else "Mpos_") + lado_tramo])

    def _as_requerido_lado(self, dt: DatosTramo, lado_tramo: str, cara: str, n_capas: int,
                           db_long: float) -> Dict[str, Any]:
        M = self._momento_cara(dt, lado_tramo, cara)
        d = self._peralte(dt, n_capas, db_long)
        otra = "inf" if cara == "sup" else "sup"
        ds = dt.flex.disenar_seccion(M, d, d_comp=dt.tramo.h - self._d_corrida(dt, otra))
        ds["n_capas"] = n_capas
        return ds

    def _seleccionar_para_lados(self, lados: Sequence[Tuple[str, DatosTramo, str]], cara: str, apoyo_idx: Optional[int] = None
                                ) -> Tuple[Optional[Dict[str, Any]], Dict[str, Dict[str, Any]]]:
        """
        Selecciona bastones que cubren la máxima demanda de los lados dados (con iteración de capas). Las barras fijas
        del usuario que cruzan cada cara ya aportan su As: los bastones cubren solo lo que falte.
        """
        corr = self.corridas[cara]
        fijas = {ln: (self._as_fijas_cara(apoyo_idx, ln, cara) if apoyo_idx is not None else 0.0) for ln, _, _ in lados}
        # Las barras fijas ocupan sitio en la capa: cuentan junto a la corrida para decidir si hace falta otra capa
        n_base = corr["cantidad"] + (max(self._n_fijas_cara(apoyo_idx, ln, cara) for ln, _, _ in lados)
                                     if apoyo_idx is not None else 0)
        req = {ln: self._as_requerido_lado(dt, lt, cara, 1, corr["db"]) for ln, dt, lt in lados}
        As_adic = max(r["As_req"] - fijas[ln] for ln, r in req.items()) - corr["area"]
        if As_adic <= TOL_AS:
            return None, req
        dt_gob = max(lados, key=lambda item: req[item[0]]["As_req"])[1]
        sel = dt_gob.selector.seleccionar_adicional(As_adic, self.cfg.diametros_bastones, n_base,
                                                    max_diametros=self.cfg.max_escalones)
        if sel is not None and sel["capas"] >= 2:
            db_max = max(corr["db"], ArmaduraRefuerzo.diametro_maximo(sel["barras"]))
            req = {ln: self._as_requerido_lado(dt, lt, cara, 2, db_max) for ln, dt, lt in lados}
            As_adic = max(r["As_req"] - fijas[ln] for ln, r in req.items()) - corr["area"]
            sel = dt_gob.selector.seleccionar_adicional(As_adic, self.cfg.diametros_bastones, n_base,
                                                        max_diametros=self.cfg.max_escalones)
        if sel is not None and not sel["cubre_requerido"]:
            self.advertencias.append(f"Bastones {cara}: no se encontró combinación que cubra "
                                     f"As_adic={As_adic:.2f} cm² en 2 capas.")
        return sel, req

    def _longitud_grupo_lado(self, dt: DatosTramo, lado_tramo: str, cara: str, As_base: float,
                             n_capas: int, db_cm: float, db_long_max: float, es_escalon_1: bool,
                             As_total: float) -> Dict[str, Any]:
        """Corte teórico y longitud normativa (desde la cara) de un escalón en un lado del nudo."""
        cfg = self.cfg
        c = dt.curvas
        t = dt.tramo
        demanda = c["Mneg_dis"] if cara == "sup" else c["Mpos_dis"]
        cap_base = self._phiMn(dt, cara, As_base, n_capas if As_base > self.corridas[cara]["area"] else 1,
                               db_long_max)
        x_teo = dt.calc.corte_teorico_desde_cara(c["x"], demanda, cap_base, lado_tramo, t.L_n)
        d_ef = self._peralte(dt, n_capas, db_long_max)
        ld = dt.calc.calcular_ld_e060(db_cm, self._es_barra_superior_ld(dt, cara))
        coef = cfg.coef_baston_sup if cara == "sup" else 0.0
        res = dt.calc.longitud_baston(x_teo, d_ef, db_cm, ld, coef, cfg.criterio_corte,
                                      aplicar_coeficiente=(cara == "sup" and es_escalon_1))
        res.update({"phiMn_base": cap_base, "Ld_cm": ld, "d": d_ef, "notas": []})

        # E.060 12.12.3: si la corrida no alcanza 1/3 del As negativo total, el escalón largo
        # debe prolongarse más allá del punto de inflexión max(d, 12db, Ln/16).
        if cara == "sup" and es_escalon_1 and self.corridas["sup"]["area"] < As_total / 3.0 - TOL_AS:
            x_inf = c["x_inflexion_" + lado_tramo]
            x_inf = t.L_n if x_inf is None else x_inf
            L_inf = x_inf + max(d_ef / 100.0, 12.0 * db_cm / 100.0, t.L_n / 16.0)
            if L_inf > res["L_requerida"]:
                res["L_requerida"] = L_inf
                res["L_final"] = redondear_arriba(L_inf)
                res["gobierna"] = "inflexion_E060_12.12.3"

        # Regla «Anclar»: cerca de la cara opuesta se lleva al apoyo y se ancla (0 = nunca, salvo que la barra lo alcance)
        dist = cfg.distancia_minima_extender_gancho
        if res["L_final"] >= t.L_n or (dist > 0.0 and res["L_final"] >= t.L_n - dist):
            res["L_final"] = t.L_n
            res["notas"].append(f"Corte a menos de {dist:.2f} m de la cara opuesta: "
                                "se lleva la barra hasta el apoyo adyacente y se ancla.")
        return res

    def _grupos_escalones(self, sel: Dict[str, Any]) -> List[List[Dict[str, Any]]]:
        """Alternativas de escalonamiento: grupos por diámetro y, si aplica, división de un diámetro único."""
        grupos = GrupoBastones.desglosar_grupos(sel["barras"])
        alternativas = [grupos]
        if self.cfg.max_escalones >= 2 and len(grupos) == 1 and grupos[0]["cant"] >= 3:
            g = grupos[0]
            n1 = g["cant"] - g["cant"] // 2
            n2 = g["cant"] // 2
            area_u = TABLA_ACEROS[g["diam"]]["area"]
            alternativas.append([
                {**g, "cant": n1, "area": n1 * area_u, "txt": f"{n1}Ø{g['diam']}"},
                {**g, "cant": n2, "area": n2 * area_u, "txt": f"{n2}Ø{g['diam']}"},
            ])
        return alternativas

    def _evaluar_escalones(self, grupos: List[Dict[str, Any]], lados: Sequence[Tuple[str, DatosTramo, str]],
                           cara: str, capas: int) -> Tuple[List[Dict[str, Any]], int]:
        """Calcula longitudes por grupo y lado; colapsa a 1 escalón si el ahorro es insuficiente."""
        corr = self.corridas[cara]
        db_long_max = max([corr["db"]] + [g["db"] for g in grupos])
        As_total = corr["area"] + sum(g["area"] for g in grupos)
        As_acum = corr["area"]
        for k, g in enumerate(grupos):
            g["lados"] = {}
            for ln, dt, lt in lados:
                g["lados"][ln] = self._longitud_grupo_lado(dt, lt, cara, As_acum, capas, g["db"], db_long_max,
                                                           k == 0, As_total)
            As_acum += g["area"]

        if len(grupos) == 1:
            return grupos, 1
        ahorro = max(grupos[0]["lados"][ln]["L_final"] - grupos[1]["lados"][ln]["L_final"] for ln, _, _ in lados)
        if ahorro < self.cfg.ahorro_minimo_escalon - 1.0e-9:
            for ln, _, _ in lados:
                L0 = max(g["lados"][ln]["L_final"] for g in grupos)
                for g in grupos:
                    g["lados"][ln]["L_final"] = L0
            return grupos, 1
        return grupos, 2

    def _asignar_capas(self, grupos: List[Dict[str, Any]], dt: DatosTramo, cara: str) -> int:
        """Asigna capa 1 o 2 a cada grupo; retorna el número de capas resultante."""
        corr = self.corridas[cara]
        d_mayor = max([corr["diametro"]] + [g["diam"] for g in grupos], key=lambda d: TABLA_ACEROS[d]["diam"])
        libres = dt.selector.max_barras_capa(d_mayor) - corr["cantidad"]
        capas = 1
        for g in grupos:
            if g["cant"] <= libres:
                g["capa"] = 1
                libres -= g["cant"]
            else:
                g["capa"] = 2
                capas = 2
        return capas

    def _disenar_nudo(self, apoyo: NudoApoyo, cara: str) -> Dict[str, Any]:
        """Diseña los bastones de una cara ('sup' | 'inf') en un apoyo (extremo o interior)."""
        corr = self.corridas[cara]
        lados = self._lados_nudo(apoyo)
        sel, req = self._seleccionar_para_lados(lados, cara, apoyo.indice)
        if (cara, apoyo.indice) in self.sin_baston:     # el usuario lo quitó: no se pone otro aquí
            sel = None
        res: Dict[str, Any] = {
            "apoyo_idx": apoyo.indice, "label": apoyo.label, "tipo_apoyo": apoyo.tipo, "cara": cara,
            "es_extremo": apoyo.es_extremo, "As_corrida": corr["area"],
            "lados": {ln: {"Mu": req[ln]["Mu"], "As_req": req[ln]["As_req"], "d": req[ln]["d"],
                           "suficiente": req[ln]["suficiente"]} for ln in req},
            "requiere": sel is not None, "modo": MODO_GANCHO_90 if apoyo.es_extremo else MODO_PASANTE,
            "piezas": [],
        }
        if sel is None:
            return res

        db_sel = ArmaduraRefuerzo.diametro_maximo(sel["barras"])
        dt0 = lados[0][1]
        ld_ref = redondear_arriba(dt0.calc.calcular_ld_e060(db_sel, self._es_barra_superior_ld(dt0, cara)) / 100.0)
        modo = apoyo.modo_anclaje(ld_ref)
        res["modo"] = modo

        if modo == MODO_ANCLADO_LD:
            # Placa interior: bastones independientes a cada lado, anclados con Ld dentro del muro.
            for lado in lados:
                sel_l, _ = self._seleccionar_para_lados([lado], cara, apoyo.indice)
                if sel_l is not None:
                    res["piezas"].append(self._construir_pieza(apoyo, [lado], sel_l, cara, modo))
        else:
            res["piezas"].append(self._construir_pieza(apoyo, lados, sel, cara, modo))
        return res

    def _construir_pieza(self, apoyo: NudoApoyo, lados: Sequence[Tuple[str, DatosTramo, str]],
                         sel: Dict[str, Any], cara: str, modo: str) -> Dict[str, Any]:
        """Escalonamiento, capas y barras físicas de un paquete de bastones en un apoyo."""
        mejor: Optional[Tuple[float, List[Dict[str, Any]], int, int]] = None
        for alternativa in self._grupos_escalones(sel):
            grupos = [dict(g) for g in alternativa]
            capas = self._asignar_capas(grupos, lados[0][1], cara)
            grupos, n_esc = self._evaluar_escalones(grupos, lados, cara, capas)
            peso = sum(g["area"] * sum(g["lados"][ln]["L_final"] for ln, _, _ in lados) for g in grupos)
            es_division = len(alternativa) == 2 and alternativa[0]["diam"] == alternativa[1]["diam"]
            if es_division and n_esc == 1:
                continue
            if mejor is None or peso < mejor[0] - 1.0e-6:
                mejor = (peso, grupos, n_esc, capas)
        assert mejor is not None
        _, grupos, n_esc, capas = mejor

        es_extremo = apoyo.es_extremo
        tipo = {("sup", True): "BASTON_EXTREMO_SUPERIOR", ("sup", False): "BASTON_PASANTE_SUPERIOR",
                ("inf", True): "BASTON_INFERIOR", ("inf", False): "BASTON_PASANTE_INFERIOR"}[(cara, es_extremo)]
        if modo == MODO_ANCLADO_LD:
            tipo = "BASTON_ANCLADO_SUPERIOR" if cara == "sup" else "BASTON_ANCLADO_INFERIOR"
        sufijo_lado = f"_{lados[0][0].upper()}" if modo == MODO_ANCLADO_LD else ""

        barras: List[BarraDetallada] = []
        for k, g in enumerate(grupos):
            esc = k + 1 if n_esc == 2 else 1
            L_izq = g["lados"]["izq"]["L_final"] if "izq" in g["lados"] else None
            L_der = g["lados"]["der"]["L_final"] if "der" in g["lados"] else None
            notas: List[str] = []
            for ln in g["lados"]:
                notas.extend(g["lados"][ln]["notas"])
            g_ini = g_fin = 0.0
            anc_ini = anc_fin = "recto"
            if es_extremo:
                gancho = self._gancho(cara, g["db"])
                if apoyo.indice == 0:
                    x_ini, x_fin = apoyo.x_inicio + REC_ANCLAJE_APOYO, apoyo.x_fin + (L_der or 0.0)
                    g_ini, anc_ini = gancho, MODO_GANCHO_90
                else:
                    x_ini, x_fin = apoyo.x_inicio - (L_izq or 0.0), apoyo.x_fin - REC_ANCLAJE_APOYO
                    g_fin, anc_fin = gancho, MODO_GANCHO_90
            elif modo == MODO_ANCLADO_LD:
                ld = redondear_arriba(g["lados"][lados[0][0]]["Ld_cm"] / 100.0)
                if lados[0][0] == "izq":
                    x_ini, x_fin = apoyo.x_inicio - (L_izq or 0.0), apoyo.x_inicio + ld
                    anc_fin = MODO_ANCLADO_LD
                else:
                    x_ini, x_fin = apoyo.x_fin - ld, apoyo.x_fin + (L_der or 0.0)
                    anc_ini = MODO_ANCLADO_LD
            else:
                x_ini, x_fin = apoyo.x_inicio - (L_izq or 0.0), apoyo.x_fin + (L_der or 0.0)
            # El escalón que llega a la cara del apoyo vecino se ancla allí
            for ln, dt, _ in lados:
                if g["lados"][ln]["L_final"] < dt.tramo.L_n - 1.0e-9:
                    continue
                ld = redondear_arriba(g["lados"][ln]["Ld_cm"] / 100.0)
                if ln == "izq":
                    x_ini, anc_ini, g_ini = self._anclar_en_apoyo(dt.tramo.apoyo_izq, "izq", g["db"], cara, ld)
                else:
                    x_fin, anc_fin, g_fin = self._anclar_en_apoyo(dt.tramo.apoyo_der, "der", g["db"], cara, ld)
            L_tot = redondear_arriba((x_fin - x_ini) + g_ini + g_fin)
            barra = BarraDetallada(
                id_barra=f"BASTON_{cara.upper()}_APOYO_{apoyo.indice}{sufijo_lado}_ESC_{esc}" +
                         (f"_G{k + 1}" if n_esc == 1 and len(grupos) > 1 else ""),
                tipo=tipo, cara=cara, diametro=g["diam"], cantidad=int(g["cant"]), capa=int(g["capa"]),
                x_inicio=round(x_ini, 4), x_fin=round(x_fin, 4), longitud_total=L_tot,
                gancho_inicio=g_ini, gancho_fin=g_fin, anclaje_inicio=anc_ini, anclaje_fin=anc_fin,
                escalon=esc, apoyo_idx=apoyo.indice, L_izq=L_izq, L_der=L_der, notas=notas)
            barras.append(barra)
            self.barras.append(barra)

        return {
            "modo": modo, "lados": [ln for ln, _, _ in lados], "seleccion": sel["texto"],
            "As_adicional": sel["area"], "As_adicional_req": sel["As_req"], "capas": capas,
            "n_escalones": n_esc,
            "escalones": [{
                "escalon": (k + 1 if n_esc == 2 else 1), "diametro": g["diam"], "cantidad": g["cant"],
                "capa": g["capa"], "texto": g["txt"],
                "lados": {ln: dict(info) for ln, info in g["lados"].items()},
            } for k, g in enumerate(grupos)],
            "barras": [b.id_barra for b in barras],
            "L_izq": barras[0].L_izq, "L_der": barras[0].L_der, "L_total": barras[0].longitud_total,
        }

    # 4. Balancines centrales
    def _disenar_balancin(self, dt: DatosTramo) -> Dict[str, Any]:
        cfg = self.cfg
        t = dt.tramo
        c = dt.curvas
        corr = self.corridas["inf"]
        # Las barras fijas del usuario que cruzan el centro también resisten
        As_f = self._as_fijas("inf", t.x_inicio_global + float(c["x_Mpos_cen"]))
        cap = self._phiMn(dt, "inf", corr["area"] + As_f, 1, corr["db"]) if As_f > 0 else corr["phiMn_por_tramo"][t.indice]
        M_cen = c["Mpos_cen"]
        M_cara = max(self._momento_cara(dt, "izq", "inf"), self._momento_cara(dt, "der", "inf"))
        dominado = "gravedad" if M_cen >= M_cara else "sismo"
        res: Dict[str, Any] = {
            "tramo_idx": t.indice, "nombre": t.nombre, "Mu_centro": M_cen, "x_Mu_max": c["x_Mpos_cen"],
            "Mu_pos_caras": M_cara, "phiMn_corrida": cap, "dominado_por": dominado,
            # Donde el usuario lo quitó no se pone otro: lo cubre la corrida (o queda la falla a la vista)
            "requiere": M_cen > cap + TOL_M and t.indice not in self.sin_balancin,
        }
        if not res["requiere"]:
            return res

        d1 = self._peralte(dt, 1, corr["db"])
        ds = dt.flex.disenar_seccion(M_cen, d1, d_comp=t.h - self._d_corrida(dt, "sup"))
        sel = dt.selector.seleccionar_adicional(ds["As_req"] - corr["area"] - As_f, cfg.diametros_bastones,
                                                corr["cantidad"], max_diametros=1)
        if sel is None or not ds["suficiente"]:
            res.update({"requiere": False, "seccion_insuficiente": True})
            self.advertencias.append(f"{t.nombre}: sección insuficiente para Mu+={M_cen:.2f} t-m en el vano "
                                     f"(ρ > ρmax); no se detalla balancín. Aumentar sección o f'c.")
            return res
        n_capas = sel["capas"]
        if n_capas >= 2:
            d2 = self._peralte(dt, 2, max(corr["db"], ArmaduraRefuerzo.diametro_maximo(sel["barras"])))
            ds = dt.flex.disenar_seccion(M_cen, d2, d_comp=t.h - self._d_corrida(dt, "sup"))
            sel = dt.selector.seleccionar_adicional(max(TOL_AS * 2, ds["As_req"] - corr["area"] - As_f),
                                                    cfg.diametros_bastones, corr["cantidad"], max_diametros=1) or sel
        n, diam = sel["barras"][0]
        db = TABLA_ACEROS[diam]["diam"]
        d_ef = self._peralte(dt, sel["capas"], max(corr["db"], db))

        x_max = c["x_Mpos_cen"]
        cruces = dt.calc.interseccion_curva_capacidad(c["x"], c["Mpos_dis"], cap)
        x_a = max([xc for xc in cruces if xc < x_max], default=0.0)
        x_b = min([xc for xc in cruces if xc > x_max], default=t.L_n)
        le = max(d_ef, 12.0 * db) / 100.0
        ini_env, fin_env = max(0.0, x_a - le), min(t.L_n, x_b + le)
        # Ln/7 en el extremo donde empieza o termina la viga (apoyo extremo); Ln/5 en los extremos continuos
        coef_izq = cfg.coef_baston_inf_apoyado if self.viga.tramo_izq_de(t.apoyo_izq) is None else cfg.coef_baston_inf_continuo
        coef_der = cfg.coef_baston_inf_apoyado if self.viga.tramo_der_de(t.apoyo_der) is None else cfg.coef_baston_inf_continuo
        ini_coef, fin_coef = t.L_n / coef_izq, t.L_n - t.L_n / coef_der
        if cfg.criterio_corte == "envolvente_exacta":
            x_ini, x_fin = ini_env, fin_env
        elif cfg.criterio_corte == "coeficientes":
            x_ini, x_fin = ini_coef, fin_coef
        else:
            x_ini, x_fin = min(ini_env, ini_coef), max(fin_env, fin_coef)
        ld = dt.calc.calcular_ld_e060(db, False) / 100.0
        x_ini = max(0.0, min(x_ini, x_max - ld))
        x_fin = min(t.L_n, max(x_fin, x_max + ld))

        c_izq = redondear_abajo(x_ini)
        c_der = redondear_abajo(t.L_n - x_fin)
        notas: List[str] = []
        anc_ini = anc_fin = "recto"
        g_ini = g_fin = 0.0
        x_ini_g = t.x_inicio_global + c_izq
        x_fin_g = t.x_fin_global - c_der
        ld_m = redondear_arriba(ld)
        if c_izq <= 0.0 or c_izq < cfg.distancia_minima_extender_gancho:
            c_izq = 0.0
            x_ini_g, anc_ini, g_ini = self._extender_a_apoyo(t.apoyo_izq, "izq", db, ld_m, notas)
        if c_der <= 0.0 or c_der < cfg.distancia_minima_extender_gancho:
            c_der = 0.0
            x_fin_g, anc_fin, g_fin = self._extender_a_apoyo(t.apoyo_der, "der", db, ld_m, notas)
        L_tot = redondear_arriba(x_fin_g - x_ini_g + g_ini + g_fin)

        barra = BarraDetallada(
            id_barra=f"BALANCIN_TRAMO_{t.indice + 1}", tipo="BALANCIN_CENTRAL", cara="inf", diametro=diam,
            cantidad=int(n), capa=1 if sel["capas"] == 1 else 2, x_inicio=round(x_ini_g, 4),
            x_fin=round(x_fin_g, 4), longitud_total=L_tot, gancho_inicio=g_ini, gancho_fin=g_fin,
            anclaje_inicio=anc_ini, anclaje_fin=anc_fin, tramo_idx=t.indice, notas=notas)
        self.barras.append(barra)
        res.update({
            "As_req": ds["As_req"], "As_adicional": sel["area"], "seleccion": sel["texto"], "capas": sel["capas"],
            "diametro": diam, "cantidad": int(n),
            "x_corte_teorico_izq": x_a, "x_corte_teorico_der": x_b, "le": le, "Ld_m": ld,
            "c_izq": c_izq, "c_der": c_der, "longitud_total": L_tot, "barra": barra.id_barra,
            "rotulo": barra.rotulo, "d": d_ef,
        })
        return res

    def _extender_a_apoyo(self, apoyo: NudoApoyo, lado_tramo: str, db: float, ld_m: float,
                          notas: List[str]) -> Tuple[float, str, float]:
        """Lleva una barra inferior hasta el apoyo y la ancla."""
        notas.append(f"Corte a menos de {self.cfg.distancia_minima_extender_gancho:.2f} m de la cara: "
                     f"se lleva la barra al apoyo {apoyo.label} y se ancla.")
        return self._anclar_en_apoyo(apoyo, lado_tramo, db, "inf", ld_m)

    def _anclar_en_apoyo(self, apoyo: NudoApoyo, lado_tramo: str, db: float, cara: str,
                         ld_m: float) -> Tuple[float, str, float]:
        """
        Extremo de una barra que llega a un apoyo (a la izquierda del tramo si ``lado_tramo`` es 'izq'):
        gancho en columna extrema, Ld recto en placa si cabe, o pasa el apoyo interior.
        """
        modo = apoyo.modo_anclaje(ld_m)
        if modo == MODO_GANCHO_90:
            x = apoyo.x_inicio + REC_ANCLAJE_APOYO if lado_tramo == "izq" else apoyo.x_fin - REC_ANCLAJE_APOYO
            return x, modo, self._gancho(cara, db)
        if modo == MODO_ANCLADO_LD:
            return (apoyo.x_fin - ld_m if lado_tramo == "izq" else apoyo.x_inicio + ld_m), modo, 0.0
        # Pasa el apoyo interior y, si su ancho no alcanza, sigue al otro lado hasta completar Ld desde la cara
        if lado_tramo == "izq":
            vecino = self.viga.tramo_izq_de(apoyo)
            x = min(apoyo.x_inicio, apoyo.x_fin - ld_m)
            return (max(x, vecino.x_inicio_global) if vecino is not None else x), modo, 0.0
        vecino = self.viga.tramo_der_de(apoyo)
        x = max(apoyo.x_fin, apoyo.x_inicio + ld_m)
        return (min(x, vecino.x_fin_global) if vecino is not None else x), modo, 0.0

    def _igualar_patas(self) -> None:
        """Las barras con gancho en un extremo de la viga comparten la pata; longitudes y empalmes con la pata final."""
        for clave in ("gancho_inicio", "gancho_fin"):
            for cara in ("sup", "inf"):
                grupo = [b for b in self.barras if b.cara == cara and getattr(b, clave) > 0.0]
                pata = max((getattr(b, clave) for b in grupo), default=0.0)
                for b in grupo:
                    setattr(b, clave, pata)
                    b.longitud_total = redondear_arriba(b.x_fin - b.x_inicio + b.gancho_inicio + b.gancho_fin)
        por_id = {b.id_barra: b for b in self.barras}
        for cara in ("sup", "inf"):
            db = self.corridas[cara]["db"]
            for r in self.corridas[cara]["barras_fisicas"]:
                b = por_id[r["id_barra"]]
                r["longitud_total"] = b.longitud_total
                r["gancho"] = max(b.gancho_inicio, b.gancho_fin)
                r["empalmes"] = self._empalmes(b.longitud_total, db, cara)
                b.notas = [n for n in b.notas if not n.startswith("Requiere ")]
                if r["empalmes"]["n_empalmes"] > 0:
                    b.notas.append(f"Requiere {r['empalmes']['n_empalmes']} empalme(s) por traslapo de "
                                   f"{r['empalmes']['L_empalme']:.2f} m ({r['empalmes']['zona']}).")
            for nudo in self.nudos[cara]:
                for pieza in nudo["piezas"]:
                    pieza["L_total"] = por_id[pieza["barras"][0]].longitud_total
        for bal in self.balancines:
            if bal.get("barra"):
                b = por_id[bal["barra"]]
                bal["longitud_total"], bal["rotulo"] = b.longitud_total, b.rotulo

    def _reacomodar_capas(self) -> None:
        """
        Los bastones de cada apoyo y los balancines se ubican cada uno por su cuenta; donde se superponen pueden no
        caber juntos en la capa 1 (E.060 7.6). En cada sección donde la capa 1 se llena, la barra más corta que no es
        corrida pasa a la capa 2, hasta que quepa. Luego se actualizan las capas de nudos y balancines, que fijan d.
        """
        def tramo_en(x: float) -> DatosTramo:   # el de x, o el más cercano si x cae dentro de un apoyo
            return min(self.datos, key=lambda dt: max(0.0, dt.tramo.x_inicio_global - x, x - dt.tramo.x_fin_global))

        for cara in ("sup", "inf"):
            # En los tramos y también dentro de los apoyos, donde se cruzan las barras de ambos lados
            puntos = [x for dt in self.datos for x in (dt.tramo.x_inicio_global + 0.005,
                                                      0.5 * (dt.tramo.x_inicio_global + dt.tramo.x_fin_global),
                                                      dt.tramo.x_fin_global - 0.005)]
            puntos += [x for b in self.barras if b.cara == cara for x in (b.x_inicio + 0.005, b.x_fin - 0.005)]
            for _ in range(len(self.barras)):
                peor: Optional[Tuple[int, List[BarraDetallada]]] = None
                for x in puntos:
                    bs = [b for b in self.barras if b.cara == cara and b.capa == 1 and b.x_inicio <= x <= b.x_fin]
                    if not bs:
                        continue
                    d_mayor = max((b.diametro for b in bs), key=lambda d: TABLA_ACEROS[d]["diam"])
                    exceso = sum(b.cantidad for b in bs) - tramo_en(x).selector.max_barras_capa(d_mayor)
                    movibles = [b for b in bs if not b.tipo.startswith("CORRIDA") and not b.fija]
                    if exceso > 0 and movibles and (peor is None or exceso > peor[0]):
                        peor = (exceso, movibles)
                if peor is None:
                    break
                min(peor[1], key=lambda b: b.x_fin - b.x_inicio).capa = 2
        # Las capas de nudos y balancines siguen a sus barras (definen d en las capacidades)
        por_id = {b.id_barra: b for b in self.barras}
        for cara in ("sup", "inf"):
            for nudo in self.nudos[cara]:
                for pieza in nudo["piezas"]:
                    for esc, idb in zip(pieza["escalones"], pieza["barras"]):
                        esc["capa"] = por_id[idb].capa
                    pieza["capas"] = max([1] + [e["capa"] for e in pieza["escalones"]])
        for bal in self.balancines:
            if bal.get("barra"):
                bal["capas"] = por_id[bal["barra"]].capa

    # 5. Capacidades instaladas en caras
    def _barras_en_cara(self, apoyo_idx: int, lado_nudo: str, cara: str) -> List[BarraDetallada]:
        """Barras que cruzan la cara del apoyo y siguen dentro del tramo de ese lado (corridas, bastones y balancines)."""
        apoyo = self.viga.apoyos[apoyo_idx]
        if lado_nudo == "der":     # tramo a la derecha del apoyo: cara en x_fin
            x = apoyo.x_fin
            return [b for b in self.barras if b.cara == cara and b.x_inicio <= x + 1.0e-6 and b.x_fin > x + 0.01]
        x = apoyo.x_inicio
        return [b for b in self.barras if b.cara == cara and b.x_fin >= x - 1.0e-6 and b.x_inicio < x - 0.01]

    def _as_instalado_cara(self, apoyo_idx: int, lado_nudo: str, cara: str) -> Tuple[float, int, float]:
        """(As instalado, n_capas, db máximo) en la cara de un apoyo vista desde el lado indicado: todo lo que la cruza."""
        bs = self._barras_en_cara(apoyo_idx, lado_nudo, cara)
        if not bs:
            corr = self.corridas[cara]
            return corr["area"], 1, corr["db"]
        return (sum(b.area for b in bs), max(b.capa for b in bs), max(TABLA_ACEROS[b.diametro]["diam"] for b in bs))

    def _completar_balancines(self) -> None:
        """
        Si al pasar barras a la capa 2 (menor d) el centro del vano ya no cubre el diagrama, el balancín suma barras de
        su mismo diámetro hasta cubrirlo (como máximo 4 más).
        """
        por_id = {b.id_barra: b for b in self.barras}
        for bal, dt in zip(self.balancines, self.datos):
            b = por_id.get(bal.get("barra", ""))
            if b is None:
                continue
            t = dt.tramo
            x = t.x_inicio_global + float(bal["x_Mu_max"])
            for _ in range(4):
                if self._phiMn_en(dt, x, "inf") >= float(bal["Mu_centro"]) - TOL_M:
                    break
                b.cantidad += 1
            if b.cantidad != bal["cantidad"]:
                bal.update({"cantidad": b.cantidad, "As_adicional": b.area, "rotulo": b.rotulo,
                            "seleccion": f"{b.cantidad}Ø{b.diametro}", "capas": b.capa})

    def _phiMn_en(self, dt: DatosTramo, x: float, cara: str) -> float:
        """ϕMn (tonf-m) en la abscisa global x con las barras que la cruzan en esa cara, con su capa (fija d)."""
        bs = [b for b in self.barras if b.cara == cara and b.x_inicio <= x <= b.x_fin]
        if not bs:
            return 0.0
        return self._phiMn(dt, cara, sum(b.area for b in bs), max(b.capa for b in bs),
                           max(TABLA_ACEROS[b.diametro]["diam"] for b in bs))

    def _quitar_bastones_cubiertos(self) -> None:
        """
        Manda el diagrama: un paquete de bastones inferiores del apoyo sobra si, sin él, las barras que quedan (corrida y
        balancín que llega a la cara por la regla «Anclar») siguen cubriendo el diagrama de diseño en todo su largo.
        Se prueba con las capas ya asignadas; si en algún punto no alcanza, el paquete se repone.
        """
        for nudo in self.nudos["inf"]:
            quedan = []
            for pieza in nudo["piezas"]:
                ids = set(pieza["barras"])
                propias = [b for b in self.barras if b.id_barra in ids]
                self.barras = [b for b in self.barras if b.id_barra not in ids]
                cubierta = bool(propias)
                for dt in self.datos:
                    t, c = dt.tramo, dt.curvas
                    # Dentro del tramo, sin la cara justa: ahí empiezan las barras del tramo vecino, que no entran a este
                    x0 = max(t.x_inicio_global + 0.005, min(b.x_inicio for b in propias))
                    x1 = min(t.x_fin_global - 0.005, max(b.x_fin for b in propias))
                    if x1 <= x0:
                        continue
                    for xg in np.linspace(x0, x1, 25):
                        Mu = float(np.interp(xg - t.x_inicio_global, c["x"], c["Mpos_dis"]))
                        if self._phiMn_en(dt, float(xg), "inf") < Mu - TOL_M:
                            cubierta = False
                            break
                    if not cubierta:
                        break
                if cubierta:
                    nudo["nota"] = "Bastones inferiores innecesarios: las barras que llegan a la cara ya cubren el diagrama."
                else:
                    self.barras.extend(propias)
                    quedan.append(pieza)
            if len(quedan) != len(nudo["piezas"]):
                nudo["piezas"], nudo["requiere"] = quedan, bool(quedan)

    def _capacidades_caras(self) -> None:
        for dt in self.datos:
            t = dt.tramo
            info: Dict[str, Any] = {"tramo_idx": t.indice}
            for lado_tramo, apoyo, lado_nudo in (("izq", t.apoyo_izq, "der"), ("der", t.apoyo_der, "izq")):
                As_s, cap_s, db_s = self._as_instalado_cara(apoyo.indice, lado_nudo, "sup")
                As_i, cap_i, db_i = self._as_instalado_cara(apoyo.indice, lado_nudo, "inf")
                d_s = self._peralte(dt, cap_s, db_s)
                d_i = self._peralte(dt, cap_i, db_i)
                info[lado_tramo] = {
                    "As_sup": As_s, "As_inf": As_i, "d_sup": d_s, "d_inf": d_i,
                    "phiMn_sup": dt.flex.calcular_phiMn_exacto(As_s, d_s, As_i, t.h - d_i),
                    "phiMn_inf": dt.flex.calcular_phiMn_exacto(As_i, d_i, As_s, t.h - d_s),
                    "Mu_neg": dt.curvas["Mneg_" + lado_tramo], "Mu_pos": dt.curvas["Mpos_" + lado_tramo],
                }
            # Centro: todas las barras inferiores que cruzan el punto de Mu+ máximo (corrida, balancín y bastones que llegan)
            x_cen = t.x_inicio_global + float(dt.curvas["x_Mpos_cen"])
            bs_cen = [b for b in self.barras if b.cara == "inf" and b.x_inicio <= x_cen <= b.x_fin]
            As_cen = sum(b.area for b in bs_cen) if bs_cen else self.corridas["inf"]["area"]
            capas_cen = max([1] + [b.capa for b in bs_cen])
            db_cen = max([self.corridas["inf"]["db"]] + [TABLA_ACEROS[b.diametro]["diam"] for b in bs_cen])
            d_cen = self._peralte(dt, capas_cen, db_cen)
            info["centro"] = {
                "As_inf": As_cen, "d_inf": d_cen, "Mu_pos": dt.curvas["Mpos_cen"],
                "phiMn_inf": dt.flex.calcular_phiMn_exacto(As_cen, d_cen, self.corridas["sup"]["area"],
                                                           t.h - self._d_corrida(dt, "sup")),
            }
            self.caras.append(info)

    def _requiere_compresion(self, dt: DatosTramo, caras: Dict[str, Any]) -> Tuple[bool, bool]:
        """(en alguna cara, al centro): el acero colocado en tracción, sin A', no resiste el Mu de diseño."""
        if not self.cfg.considerar_as_compresion:
            return False, False
        h = dt.tramo.h
        sin_comp = lambda As, d: dt.flex.calcular_phiMn_exacto(As, d, 0.0, h - d)  # noqa: E731
        en_cara = any(abs(caras[l]["Mu_neg"]) > sin_comp(caras[l]["As_sup"], caras[l]["d_sup"]) + 1.0e-3 or
                      abs(caras[l]["Mu_pos"]) > sin_comp(caras[l]["As_inf"], caras[l]["d_inf"]) + 1.0e-3 for l in ("izq", "der"))
        c = caras["centro"]
        return en_cara, abs(c["Mu_pos"]) > sin_comp(c["As_inf"], c["d_inf"]) + 1.0e-3

    # 6. Estribos por capacidad
    def _disenar_estribos(self, dt: DatosTramo) -> Dict[str, Any]:
        cfg = self.cfg
        t = dt.tramo
        caras = self.caras[t.indice]
        sistema_v = self.sistema
        # Cortante del análisis en la cara, como el diagrama que se dibuja (E.060 11.1.3 permitiría tomarlo a d de la
        # cara; aquí manda el diagrama, del lado de la seguridad); el de capacidad también se toma en la cara
        d_corte = min(t.seccion.d_sup, t.seccion.d_inf)
        Vu_izq = t.cortante_cara("izq", 0.0)
        Vu_der = t.cortante_cara("der", 0.0)
        lado_gob = "izq" if Vu_izq >= Vu_der else "der"
        Mu_crit = float(np.interp(d_corte / 100.0 if lado_gob == "izq" else t.L_n - d_corte / 100.0,
                                  dt.curvas["x"], dt.curvas["Mneg_dis"]))
        cortante = DisenoCortante(t.materiales, t.seccion, t.L_n, sistema_estructural=sistema_v,
                                  factor_servicio_vg=cfg.factor_servicio_vg, formula_vc=cfg.formula_vc,
                                  norma_e060=cfg.norma_e060, criterios_aci=cfg.criterios_aci,
                                  vc_cero_confinamiento=cfg.vc_cero_confinamiento)
        res_v = cortante.calcular_cortante_capacidad(
            caras["izq"]["phiMn_sup"], caras["der"]["phiMn_inf"], caras["izq"]["phiMn_inf"], caras["der"]["phiMn_sup"],
            t.V_servicio_izq, t.V_servicio_der, Vu_izq, Vu_der,
            Mu_critico=Mu_crit if cfg.formula_vc == "detallada" else None,
            As_traccion=caras[lado_gob]["As_sup"] if cfg.formula_vc == "detallada" else None,
            momentos_probables=(cortante.momento_probable(caras["izq"]["As_sup"], caras["izq"]["d_sup"]),
                                cortante.momento_probable(caras["der"]["As_inf"], caras["der"]["d_inf"]),
                                cortante.momento_probable(caras["izq"]["As_inf"], caras["izq"]["d_inf"]),
                                cortante.momento_probable(caras["der"]["As_sup"], caras["der"]["d_sup"]))
            if cfg.criterios_aci else None,
            V25_izq=self._v_sismo_25(t, "izq", 0.0), V25_der=self._v_sismo_25(t, "der", 0.0))
        # El «resto» se separa con el cortante del centro; lo que pida más entre él y el confinamiento va en una transición
        Vu_centro = self._vu_diseno_en(t, res_v, 0.5 * t.L_n)

        db_long_min = min(TABLA_ACEROS[b.diametro]["diam"] for b in self.barras
                          if b.x_inicio < t.x_fin_global and b.x_fin > t.x_inicio_global)
        res: Dict[str, Any] = {
            "tramo_idx": t.indice, "nombre": t.nombre, "Vu_izq_analisis": Vu_izq, "Vu_der_analisis": Vu_der,
            "Ve_izq": res_v["Vei"], "Ve_der": res_v["Ved"], "Vu_diseno": res_v["Vu_max"], "Vc": res_v["Vc"],
            # Para dibujar Ve exacto: (Mi + Md)/Ln de cada sentido del sismo y la gravedad amplificada en cada cara
            "V1_cap": res_v["V1_cap"], "V2_cap": res_v["V2_cap"],
            "Vg_izq": self._v_gravedad(t, "izq", 0.0), "Vg_der": self._v_gravedad(t, "der", 0.0),
            "Vc_conf": res_v["Vc_conf"], "phi_Vc": res_v["phi_Vc"], "Vs_req": res_v["Vs_req"], "Vs_max": res_v["Vs_max"],
            "formula_vc": cfg.formula_vc, "d_corte": d_corte, "viga_chata": False,
        }

        if cfg.viga_chata_sin_vc_estribos and DisenoCortante.es_viga_chata(t.h, cfg.h_max_viga_chata):
            chata = cortante.verificar_viga_chata(res_v["Vu_max"], d_corte, cfg.s_estribo_montaje)
            nom_est = cfg.diametros_estribos[0]
            pos = DisenoCortante.posiciones_estribos(t.L_n, 0.05, 0.0, 0, cfg.s_estribo_montaje)
            res.update({"viga_chata": True, "cumple_cortante": chata["cumple"], "nom_est": nom_est,
                        "n_ramas": cfg.n_ramas_estribo, "Lo": 0.0, "So": 0.0, "Snc": cfg.s_estribo_montaje,
                        "n_conf": 0, "texto": chata["texto_distribucion"], "torsion": None})
        else:
            orden = sorted(cfg.diametros_estribos, key=lambda d: TABLA_ACEROS[d]["area"])
            db_long_max = max(TABLA_ACEROS[b.diametro]["diam"] for b in self.barras
                              if b.x_inicio < t.x_fin_global and b.x_fin > t.x_inicio_global)
            db_est_min = DisenoCortante.db_estribo_minimo(self.sistema, db_long_max)
            orden = [n for n in orden if TABLA_ACEROS[n]["diam"] >= db_est_min - 1.0e-6] or orden[-1:]
            nom_est = orden[-1]
            res_est: Dict[str, Any] = {}
            # E.060 7.11.1: si el acero colocado en tracción no basta sin A', las barras en compresión se arriostran con
            # s ≤ 16 db, 48 de, b (en la cara, el confinamiento; al centro, también el resto), como la verificación
            req_cara, req_centro = self._requiere_compresion(dt, caras)
            db_comp = min(self.corridas["sup"]["db"], self.corridas["inf"]["db"])
            # El cortante del sismo manda: si ni con el mayor diámetro la separación llega a 7.5 cm, se prueban 3 y 4 ramas
            # (un estribo y una grapa, o dos estribos) antes de dejar la viga sin cumplir
            n_ramas = cfg.n_ramas_estribo
            for nr in [cfg.n_ramas_estribo] + [k for k in (3, 4) if k > cfg.n_ramas_estribo]:
                for nom in orden:
                    lim711 = min(16.0 * db_comp, 48.0 * TABLA_ACEROS[nom]["diam"], t.b) if (req_cara or req_centro) else None
                    res_est = cortante.espaciamientos_normativos(nom, nr, res_v["Vs_req"],
                                                                 db_long_min, d_corte, res_v["Vu_max"], Vu_centro, res_v["Vc"],
                                                                 s_max_extra=lim711)
                    nom_est, n_ramas = nom, nr
                    if res_est["So_calc"] >= 7.5 - 1.0e-9:
                        break
                if res_est["So_calc"] >= 7.5 - 1.0e-9:
                    break
            Tu_izq, Tu_der = t.torsion_cara("izq"), t.torsion_cara("der")
            torsion = DisenoTorsion(t.materiales, t.seccion)
            res_t = torsion.evaluar_torsion(
                Tu_izq, Tu_der, t.x_local, t.Tmax, t.Tmin, t.L_n, res_v["Vu_max"], res_v["Vs_req"], res_v["Vc"],
                d_corte, nom_est, n_ramas, res_est["Lo_cm"], res_est["So_adop"], res_est["Snc_adop"],
                res_est["cant_conf"], caras["izq"]["As_sup"], self._as_flexion(t, "Mneg_izq", caras["izq"]["d_sup"]),
                caras["der"]["As_sup"], self._as_flexion(t, "Mneg_der", caras["der"]["d_sup"]),
                caras["centro"]["As_inf"], self._as_flexion(t, "Mpos_cen", caras["izq"]["d_inf"]), None)
            So, Snc, n_conf = res_t["So_t"], res_t["Snc_t"], int(res_t["n_est_conf_t"])
            Lo = res_est["Lo_cm"] / 100.0
            n_conf0 = n_conf
            n_conf, S_trans, n_trans, Vu_resto, phiVn_resto = self._zona_transicion(
                t, res_v, cortante, nom_est, db_long_min, d_corte, So, n_conf0, Snc, n_ramas)
            # Ningún punto fuera del confinamiento sin resistir su cortante: el resto se junta de 2.5 en 2.5 cm
            while phiVn_resto < Vu_resto - 1.0e-6 and Snc - 2.5 >= So - 1.0e-9:
                Snc -= 2.5
                n_conf, S_trans, n_trans, Vu_resto, phiVn_resto = self._zona_transicion(
                    t, res_v, cortante, nom_est, db_long_min, d_corte, So, n_conf0, Snc, n_ramas)
            pos = DisenoCortante.posiciones_estribos(t.L_n, 0.05, So / 100.0, n_conf, Snc / 100.0, S_trans / 100.0, n_trans)
            trans = f"{n_trans}@{S_trans / 100:.3f}, " if n_trans > 0 else ""
            rto = f"{Snc / 100:.3f}".rstrip("0")    # 0.175, no 0.17; 0.25, no 0.250
            texto = (f"□ Ø{nom_est}: 1@0.05, {n_conf}@{So / 100:.3f}, {trans}Rto@{rto} c/ext"
                     if n_conf > 0 else f"□ Ø{nom_est}: 1@0.05, {trans}Rto@{rto} c/ext")
            piel = self._refuerzo_piel(t, res_t)
            res.update({
                "cumple_cortante": res_v["Vs_req"] <= res_v["Vs_max"] + 1.0e-9, "nom_est": nom_est,
                "n_ramas": n_ramas, "Lo": Lo, "So": So / 100.0, "Snc": Snc / 100.0, "n_conf": n_conf,
                "So_limite": res_est["So_limite"] / 100.0, "So_calc": res_est["So_calc"] / 100.0, "texto": texto,
                "torsion": {k: res_t[k] for k in ("requiere_diseno", "Tu_confinada", "Tu_no_conf", "phi_Tn_umbral",
                                                  "phi_Tcr", "dc_strut", "Al_dis", "As_piel_cara_req")},
                "refuerzo_piel": piel, "Vu_resto": Vu_resto, "db_est_min": db_est_min, "phiVn_resto": phiVn_resto,
                "n_trans": n_trans, "S_trans": S_trans / 100.0,
            })
            if cfg.considerar_as_compresion and cfg.verificar_pandeo_estribos_16db:
                res["pandeo_16db"] = DisenoFlexion.verificar_pandeo_16db(So, db_long_min)

        res["x_estribos_local"] = pos
        res["x_estribos_global"] = [round(t.x_inicio_global + x, 4) for x in pos]
        res["n_estribos"] = len(pos)
        return res

    def _zona_transicion(self, t: TramoContinuo, res_v: Dict[str, Any], cortante: DisenoCortante, nom_est: str,
                         db_long: float, d: float, So: float, n_conf: int, Snc: float,
                         n_ramas: Optional[int] = None) -> Tuple[int, float, int, float, float]:
        """
        Estribos entre el confinamiento y el resto, si este no alcanza para el cortante de esa zona. La separación sale del
        cortante donde termina el confinamiento; si resulta igual a So, se alarga el confinamiento en vez de agregar un
        grupo. Retorna (n_conf, S_trans en cm, n_trans) y el punto más exigido fuera del confinamiento (Vu, ϕVn).
        """
        Vc, n_ramas = res_v["Vc"], n_ramas or self.cfg.n_ramas_estribo
        Av = n_ramas * TABLA_ACEROS[nom_est]["area"]
        phi_vn = lambda s: PHI_CORTE * (Vc + min(res_v["Vs_max"], Av * t.materiales.fy * d / s / 1000.0))  # noqa: E731
        s_pide = lambda x: cortante.separacion_por_corte(self._vu_diseno_en(t, res_v, x), Vc, nom_est, n_ramas, db_long, d)  # noqa: E731

        x0 = 0.05 + n_conf * So / 100.0
        puntos = [float(x) for x in np.arange(x0, 0.5 * t.L_n + 1.0e-9, 0.05)]
        fuera = [x for x in puntos if s_pide(x) < Snc - 1.0e-6]
        S_trans, n_trans = 0.0, 0
        if fuera:
            S = math.floor(s_pide(x0) / 2.5 + 1.0e-9) * 2.5
            S = min(S, Snc - 2.5)
            if S <= So + 1.0e-9:
                n_conf += int(math.ceil((fuera[-1] - x0) / (So / 100.0) - 1.0e-9))
            else:
                S_trans, n_trans = S, int(math.ceil((fuera[-1] - x0) / (S / 100.0) - 1.0e-9))
        x_conf, x_trans = 0.05 + n_conf * So / 100.0, x0 + n_trans * S_trans / 100.0
        peor_vu, peor_phi = 0.0, math.inf
        for x in puntos or [x0]:
            if x < x_conf - 1.0e-9:
                continue
            phi = phi_vn(S_trans if x <= x_trans + 1.0e-9 and n_trans else Snc)
            vu = self._vu_diseno_en(t, res_v, x)
            if vu - phi > peor_vu - peor_phi:
                peor_vu, peor_phi = vu, phi
        return n_conf, S_trans, n_trans, peor_vu, (peor_phi if math.isfinite(peor_phi) else phi_vn(Snc))

    def _v_gravedad(self, t: TramoContinuo, lado: str, x: float) -> float:
        """Cortante isostático amplificado (tonf) a x (m) de la cara indicada, lineal hasta el centro de la luz."""
        Vs = t.V_servicio_izq if lado == "izq" else t.V_servicio_der
        return self.cfg.factor_servicio_vg * abs(Vs) * max(0.0, 1.0 - 2.0 * x / t.L_n)

    def _v_sismo_25(self, t: TramoContinuo, lado: str, x: float) -> float:
        """Cortante con el sismo × 2.5 (tonf) a x (m) de la cara; sin fuerzas por caso, gravedad + 2.5·(semiamplitud de la envolvente)."""
        por_casos = t.cortante_sismo_25(lado, x)
        if por_casos is not None:
            return por_casos
        xl = np.array([x if lado == "izq" else t.L_n - x])
        amp = abs(float(t.interpolar(xl, "Vmax")[0]) - float(t.interpolar(xl, "Vmin")[0])) / 2.0
        return self._v_gravedad(t, lado, x) + 2.5 * amp

    def _vu_diseno_en(self, t: TramoContinuo, res_v: Dict[str, Any], x: float) -> float:
        """Mayor cortante de diseño (tonf) a x (m) de las caras: el mismo criterio de la cara con Ve lineal."""
        v1, v2 = res_v["V1_cap"], res_v["V2_cap"]
        salida = 0.0
        for lado, signos in (("izq", (v1, -v2)), ("der", (-v1, v2))):
            vg = self._v_gravedad(t, lado, x)
            ve = max(abs(vg + c) for c in signos)
            analisis = t.cortante_cara(lado, x)
            if self.sistema == "muros":
                v = max(analisis, min(ve, self._v_sismo_25(t, lado, x)))
            elif self.sistema == "porticos":
                v = max(analisis, ve)
            else:
                v = analisis
            salida = max(salida, v)
        return salida

    @staticmethod
    def _refuerzo_piel(t: TramoContinuo, res_t: Dict[str, Any]) -> Dict[str, Any]:
        """Refuerzo de piel por torsión en vigas con h > 45 cm (barras por cara lateral)."""
        if not (res_t["requiere_diseno"] and t.h > 45.0):
            return {"requerido": False, "texto": "No requerido"}
        As_cara = res_t["As_piel_cara_req"]
        for diam in ('3/8"', '1/2"', '5/8"'):
            n = max(1, int(math.ceil(As_cara / TABLA_ACEROS[diam]["area"] - 1.0e-9)))
            if n <= 3:
                return {"requerido": True, "As_cara_req": As_cara, "barras_por_cara": n, "diametro": diam,
                        "texto": f"{n}Ø{diam} por cara"}
        return {"requerido": True, "As_cara_req": As_cara, "texto": f"Requerido {As_cara:.2f} cm²/cara"}

    # 7. Verificaciones normativas
    def _verificar(self) -> None:
        cfg = self.cfg
        for dt in self.datos:
            t = dt.tramo
            amb = t.nombre
            caras = self.caras[t.indice]
            k1, k2 = dt.curvas["k1"], dt.curvas["k2"]
            for lado in ("izq", "der"):
                f = caras[lado]
                self._verif(amb, f"ϕMn- ≥ Mu- cara {lado}", f["phiMn_sup"], f["Mu_neg"],
                            f["phiMn_sup"] >= f["Mu_neg"] - TOL_M, "E.060 9.3 / 10.3")
                self._verif(amb, f"ϕMn+ ≥ Mu+ cara {lado}", f["phiMn_inf"], f["Mu_pos"],
                            f["phiMn_inf"] >= f["Mu_pos"] - TOL_M, "E.060 9.3 / 21.4.3")
                # Con los momentos de esa misma cara, como el diagrama amplificado (no con la resistencia negativa colocada)
                if k1 > 0 and not t.liberado[lado]:
                    self._verif(amb, f"ϕMn+ ≥ {k1:.2f}·Mu- cara {lado}", f["phiMn_inf"], k1 * f["Mu_neg"],
                                f["phiMn_inf"] >= k1 * f["Mu_neg"] - TOL_M, "E.060 21.4.3")
                As_max = dt.flex.As_max(f["d_sup"])
                self._verif(amb, f"ρ ≤ ρmax (As sup) cara {lado}", f["As_sup"], As_max,
                            f["As_sup"] <= As_max + TOL_AS, "E.060 10.3.4 / 21.5.2.1")
            cen = caras["centro"]
            self._verif(amb, "ϕMn+ ≥ Mu+ centro de vano", cen["phiMn_inf"], cen["Mu_pos"],
                        cen["phiMn_inf"] >= cen["Mu_pos"] - TOL_M, "E.060 9.3")
            # Decisión del usuario: manda el diagrama (como k1). La corrida ≥ k2 del mayor Mu de diseño en las caras, no de
            # la resistencia colocada (que sube al redondear las barras y pediría más acero que el diagrama)
            Mu_max_caras = max(abs(caras[l][k]) for l in ("izq", "der") for k in ("Mu_neg", "Mu_pos"))
            for cara in ("sup", "inf"):
                phi_c = self.corridas[cara]["phiMn_por_tramo"][t.indice]
                if k2 > 0:      # requisito sísmico (cap. 21): no aplica a vigas solo por gravedad
                    self._verif(amb, f"ϕMn corrida {cara} ≥ {k2:.2f}·Mu máx caras", phi_c, k2 * Mu_max_caras,
                                phi_c >= k2 * Mu_max_caras - TOL_M, "E.060 21.4.3")
                # E.060 sísmica (21.4.4.1 y 21.5.2.1): siempre el mínimo; con ACI 318 rige 4/3·As en cada sección.
                # Sin responsabilidad sísmica rige el mínimo por sección del cap. 10, no el de la corrida
                if not cfg.criterios_aci and self.sistema != "no_sismica":
                    As_min = dt.flex.As_min(self._d_corrida(dt, cara))
                    self._verif(amb, f"As corrida {cara} ≥ As mín", self.corridas[cara]["area"], As_min,
                                self.corridas[cara]["area"] >= As_min - TOL_AS, "E.060 10.5")
            est = self.estribos[t.indice]
            self._verif(amb, "Vs requerido ≤ Vs máx (sección suficiente)" if not est["viga_chata"]
                        else "ϕVc ≥ Vu (viga chata)", est["Vs_req"] if not est["viga_chata"] else est["phi_Vc"],
                        est["Vs_max"] if not est["viga_chata"] else est["Vu_diseno"], est["cumple_cortante"],
                        "E.060 11.5.7.9")
            if not est["viga_chata"]:
                self._verif(amb, "Diámetro del estribo ≥ mínimo según la barra", TABLA_ACEROS[est["nom_est"]]["diam"], est["db_est_min"],
                            TABLA_ACEROS[est["nom_est"]]["diam"] >= est["db_est_min"] - 1.0e-6, "E.060 21.4.4.4 / 21.5.3.2")
                self._verif(amb, "ϕVn ≥ Vu fuera del confinamiento", est["phiVn_resto"], est["Vu_resto"],
                            est["phiVn_resto"] >= est["Vu_resto"] - 1.0e-3, "E.060 11.5")
            tor = est.get("torsion")
            if tor and tor["requiere_diseno"]:
                self._verif(amb, "Torsión: compresión diagonal (D/C ≤ 1)", tor["dc_strut"], 1.0,
                            tor["dc_strut"] <= 1.0, "E.060 11.6.3.1")
            if "pandeo_16db" in est:
                p = est["pandeo_16db"]
                self._verif(amb, "Estribos s ≤ 16·db (barras en compresión)", p["s"], p["limite"], p["cumple"],
                            "E.060 7.10.5.2")

        for cara in ("sup", "inf"):
            for nudo in self.nudos[cara]:
                amb = f"Apoyo {nudo['apoyo_idx']} ({nudo['label']})"
                for ln, lado in nudo["lados"].items():
                    self._verif(amb, f"Sección suficiente {cara} lado {ln} (ρ ≤ ρmax)", lado["As_req"],
                                lado["As_req"], lado["suficiente"], "E.060 10.3.4")
                for pieza in nudo["piezas"]:
                    # Tercera capa: aviso (no recomendable), como en la app; más de tres, falla
                    self._verif(amb, f"Bastones {cara} caben en ≤ 2 capas", pieza["capas"], 2, pieza["capas"] <= 2,
                                "E.060 7.6", aviso=pieza["capas"] == 3)

        # Las barras presentes en las caras y al centro de cada tramo deben caber en su capa
        for dt in self.datos:
            t = dt.tramo
            for cara in ("sup", "inf"):
                for capa in (1, 2, 3):
                    peor, limite = 0, 0
                    for x in (t.x_inicio_global + 0.005, 0.5 * (t.x_inicio_global + t.x_fin_global), t.x_fin_global - 0.005):
                        bs = [b for b in self.barras if b.cara == cara and b.capa == capa and b.x_inicio <= x <= b.x_fin]
                        if bs:
                            cant = sum(b.cantidad for b in bs)
                            lim = dt.selector.max_barras_capa(max((b.diametro for b in bs), key=lambda d: TABLA_ACEROS[d]["diam"]))
                            if not peor or cant - lim > peor - limite:
                                peor, limite = cant, lim
                    if peor > limite:
                        self._verif(t.nombre, f"Barras {cara}. caben en la capa {capa}", peor, limite, False, "E.060 7.6")

        for apoyo, clave in ((self.viga.apoyos[0], "gancho_inicio"), (self.viga.apoyos[-1], "gancho_fin")):
            # Ganchos concéntricos: cada barra hacia el interior dispone de dx_gancho menos que la exterior
            ldh, disponible = 0.0, apoyo.longitud_anclaje_disponible
            dt = self.datos[0 if clave == "gancho_inicio" else -1]
            pata = {c: max((getattr(b, clave) for b in self.barras if b.cara == c), default=0.0) for c in ("sup", "inf")}
            # Igual que json_exporter._anidar_ganchos: de eje a eje de las corridas, menos la holgura entre puntas
            libre = (dt.tramo.h - 2.0 * (dt.tramo.seccion.rec_libre + dt.db_estribo)
                     - 0.5 * (self.corridas["sup"]["db"] + self.corridas["inf"]["db"])) / 100.0 - HOLGURA_PATAS
            # Si las patas superior e inferior se alcanzan, las inferiores van hacia el interior de las superiores
            desfase = sum(1 for b in self.barras if b.cara == "sup" and getattr(b, clave) > 0.0) if pata["sup"] + pata["inf"] >= libre else 0
            for cara in ("sup", "inf"):
                con_gancho = [b for b in self.barras if b.cara == cara and getattr(b, clave) > 0.0]
                for k, b in enumerate(sorted(con_gancho, key=lambda q: orden_gancho(q.tipo, q.x_inicio, q.x_fin)),
                                      start=desfase if cara == "inf" else 0):
                    ldh_b = self.datos[0].calc.calcular_ldh_e060(TABLA_ACEROS[b.diametro]["diam"], sismico=True) / 100.0
                    disp_b = apoyo.longitud_anclaje_disponible - k * DX_GANCHO_CONCENTRICO
                    if ldh_b - disp_b > ldh - disponible:
                        ldh, disponible = ldh_b, disp_b
            self._verif(f"Apoyo {apoyo.indice} ({apoyo.label})", "Gancho 90°: ldh ≤ ancho de apoyo − rec",
                        ldh, disponible, ldh <= disponible + 1.0e-9, "E.060 21.5.4", aviso=True)

        for k in range(self.viga.n_tramos):
            t = self.viga.tramos[k]
            L_der_j = self._long_baston_hacia(k, "der")
            L_izq_j1 = self._long_baston_hacia(k, "izq")
            if L_der_j + L_izq_j1 >= t.L_n - cfg.distancia_minima_extender_gancho and L_der_j > 0 and L_izq_j1 > 0:
                self.advertencias.append(f"{t.nombre}: los bastones superiores de ambos apoyos se traslapan "
                                         f"({L_der_j:.2f} + {L_izq_j1:.2f} m ≥ Ln={t.L_n:.2f} m); evaluar corrida adicional.")

    def _as_flexion(self, t: TramoContinuo, clave: str, d: float) -> float:
        """As (cm²) que pide la flexión para el momento `clave` de las curvas de diseño del tramo."""
        dt = self.datos[t.indice]
        return max(0.0, dt.flex.disenar_seccion(dt.curvas[clave], d)["As_calc"])

    def _long_baston_hacia(self, idx_tramo: int, desde: str) -> float:
        """Longitud del escalón más largo de bastones superiores que entra al tramo desde su apoyo izq o der."""
        t = self.viga.tramos[idx_tramo]
        apoyo, lado_nudo = (t.apoyo_izq, "der") if desde == "der" else (t.apoyo_der, "izq")
        L = 0.0
        for pieza in self.nudos["sup"][apoyo.indice]["piezas"]:
            if lado_nudo in pieza["lados"]:
                L = max(L, max(e["lados"][lado_nudo]["L_final"] for e in pieza["escalones"]))
        return L

    # Orquestación
    def ejecutar(self) -> Dict[str, Any]:
        """Ejecuta el detallado continuo completo y retorna el resultado serializable a JSON."""
        self._preparar()
        self._seleccionar_corridas()
        for cara in ("sup", "inf"):
            self.nudos[cara] = [self._disenar_nudo(a, cara) for a in self.viga.apoyos]
        self.balancines = [self._disenar_balancin(dt) for dt in self.datos]
        self._igualar_patas()
        self.barras.extend(self.fijas)     # las del usuario, tal cual (sus ganchos no se igualan)
        self._reacomodar_capas()
        self._completar_balancines()
        self._quitar_bastones_cubiertos()
        self._capacidades_caras()
        self.estribos = [self._disenar_estribos(dt) for dt in self.datos]
        self._verificar()

        tramos_res: List[Dict[str, Any]] = []
        for dt in self.datos:
            t = dt.tramo
            bal = self.balancines[t.indice]
            inf_izq = self.nudos["inf"][t.apoyo_izq.indice]
            inf_der = self.nudos["inf"][t.apoyo_der.indice]
            con_bastones = any("der" in p["lados"] for p in inf_izq["piezas"]) or \
                any("izq" in p["lados"] for p in inf_der["piezas"])
            if bal["requiere"] and con_bastones:
                tipo_inf = "BALANCIN_Y_BASTONES_APOYO"
            elif bal["requiere"]:
                tipo_inf = "BALANCIN_CENTRAL"
            elif con_bastones:
                tipo_inf = "BASTONES_INFERIORES_APOYO"
            else:
                tipo_inf = "SOLO_CORRIDA"
            tramos_res.append({
                **t.to_dict(), "curvas": {k: v for k, v in dt.curvas.items() if not isinstance(v, np.ndarray)},
                "capacidades": self.caras[t.indice], "balancin": bal, "estribos": self.estribos[t.indice],
                "refuerzo_inferior": tipo_inf,
            })

        aprobado = all(v["cumple"] or v["aviso"] for v in self.verificaciones)
        resultado = {
            "viga": self.viga.to_dict(),
            "config": self.cfg.to_dict(),
            "corridas": {cara: {k: v for k, v in self.corridas[cara].items()} for cara in ("sup", "inf")},
            "nudos": {"superior": self.nudos["sup"], "inferior": self.nudos["inf"]},
            "tramos": tramos_res,
            "barras": [b.to_dict() for b in self.barras],
            "verificaciones": self.verificaciones,
            "resumen_verificaciones": {
                "total": len(self.verificaciones),
                "cumplen": sum(1 for v in self.verificaciones if v["cumple"]),
                "fallan": sum(1 for v in self.verificaciones if not v["cumple"] and not v["aviso"]),
                "avisos": sum(1 for v in self.verificaciones if not v["cumple"] and v["aviso"]),
            },
            "advertencias": self.advertencias,
            "aprobado": aprobado,
        }
        return _limpiar(resultado)
