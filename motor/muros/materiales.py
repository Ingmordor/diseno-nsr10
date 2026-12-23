"""Modelos de material de los muros, réplica de los valores por defecto de SAP2000 v24 (leídos por la API).

Leyes deducidas de las fuerzas «Conc. Comp.», «Steel Comp.» y «Steel Ten.» de 17 tablas M-φ del Section Designer
(muros rectangulares, L, T y C; validacion_sap/ y tests/datos/):

Concreto (SAP «Mander», sin confinar): ε'c = 2·f'c/Ec (SAP lo fija así por defecto), εu = 0.005. El SD integra la
Mander f = f'c·x·r/(r − 1 + x^r), x = ε/ε'c, r = Ec/(Ec − f'c/ε'c), y desde 2·ε'c una recta hasta cero en εu, sobre el
área neta (descuenta el área de las barras), como poligonal de once tramos iguales entre 0 y 2·ε'c (con ese número
coinciden la fila de compresión pura y las fuerzas del concreto de todas las tablas). La tabla «Material Stress-Strain
Data» solo muestra los puntos x = 0.1, 0.488, 0.784, 1, 1.512 y 2 de la curva. La tracción no entra en el M-φ.
Con modelo «continuo» el concreto sigue la Mander sin discretizar.

Acero (SAP «Simple», el que SAP asigna por defecto a un material de refuerzo nuevo): fu = 1.5·fy, εsh = 0.01,
εsu = 0.09. El endurecimiento es fy + (fu − fy)·√t, t = (ε − εsh)/(εsu − εsh); el SD lo integra como poligonal de
cinco tramos iguales de deformación (t = 0.2, 0.4, 0.6, 0.8 y 1), simétrica, y la barra que pasa εsu deja de aportar.
Se usan fy y f'c nominales (la tabla de SAP muestra la curva con fye = 1.1·fy, pero el M-φ no la usa).
Con modelo «continuo» el acero sigue la raíz sin discretizar.

Convención interna: kgf y cm; deformación de compresión POSITIVA en el concreto; en el acero tracción positiva.
"""
from __future__ import annotations

import math
from dataclasses import asdict, dataclass, field
from typing import Any, Dict

import numpy as np


N_TRAMOS_ENDURECIMIENTO = 5    # tramos iguales de deformación entre εsh y εsu de la poligonal del acero en el SD
N_TRAMOS_MANDER = 11           # tramos iguales entre 0 y 2·ε'c de la poligonal del concreto en el SD


@dataclass
class ConcretoMuro:
    fc: float = 280.0                  # kgf/cm²
    Ec: float | None = None            # None: 15000·√f'c (E.060 8.5.2)
    eps_c0: float | None = None        # None: 2·f'c/Ec (SAP)
    eps_u: float = 0.005               # deformación última sin confinar (SAP)
    pendiente_final: float = -0.1      # × Ec (SAP), solo informativo: SAP baja en recta hasta εu
    eps_cu_diagrama: float = 0.003     # diagrama de interacción (código)
    modelo: str = "sap"                # "sap": Mander en tramos rectos, como la integra el SD | "continuo": analítica
    nombre: str = ""

    # puntos x = ε/ε'c de la poligonal de SAP (rama ascendente y descendente de la Mander)
    X_SAP = (0.0, 0.1, 0.488, 0.784, 1.0, 1.512, 2.0)

    @property
    def ec(self) -> float:
        return float(self.Ec) if self.Ec else 15000.0 * math.sqrt(self.fc)

    @property
    def e0(self) -> float:
        return float(self.eps_c0) if self.eps_c0 else 2.0 * self.fc / self.ec

    @property
    def beta1(self) -> float:
        """β1 de E.060 10.2.7.3 (igual al ACI en kgf/cm²)."""
        if self.fc <= 280.0:
            return 0.85
        return max(0.65, 0.85 - 0.05 * (self.fc - 280.0) / 70.0)

    def _mander(self, x: np.ndarray) -> np.ndarray:
        ec, e0, fc = self.ec, self.e0, self.fc
        r = ec / (ec - fc / e0) if ec > fc / e0 * 1.0001 else 50.0
        x = np.asarray(x, dtype=float)
        return fc * x * r / (r - 1.0 + np.power(x, r))

    def puntos_sap(self) -> tuple[np.ndarray, np.ndarray]:
        """Poligonal de compresión de SAP: (ε, σ) desde 0 hasta εu. Se calcula una vez por material (el M-φ la pide
        miles de veces); los arreglos son de solo lectura."""
        return _poligonal(self, self.fc, self.ec, self.e0, self.eps_u)

    def _puntos_sap(self) -> tuple[np.ndarray, np.ndarray]:
        xs = np.linspace(0.0, 2.0, N_TRAMOS_MANDER + 1)
        e = list(xs * self.e0) + [max(self.eps_u, 2.0 * self.e0 + 1e-9)]
        f = list(self._mander(xs)) + [0.0]
        return np.array(e), np.array(f)

    def esfuerzo(self, eps: np.ndarray) -> np.ndarray:
        """σ (kgf/cm², compresión +) para ε (compresión +). Mander sin confinar como SAP2000."""
        e = np.asarray(eps, dtype=float)
        if self.modelo == "sap":
            pe, pf = self.puntos_sap()
            return np.where((e > 0.0) & (e <= pe[-1]), np.interp(e, pe, pf), 0.0)
        e0, fc = self.e0, self.fc
        x = np.clip(e, 0.0, None) / e0
        s = self._mander(x)
        r = self.ec / (self.ec - fc / e0) if self.ec > fc / e0 * 1.0001 else 50.0
        # rama recta desde 2ε'c hasta εu
        e2 = 2.0 * e0
        f2 = fc * 2.0 * r / (r - 1.0 + 2.0 ** r)
        if self.eps_u > e2:
            recta = f2 * (self.eps_u - e) / (self.eps_u - e2)
        else:
            recta = np.zeros_like(e)
        s = np.where(e <= e2, s, np.clip(recta, 0.0, None))
        return np.where(e > 0.0, s, 0.0)

    def to_dict(self) -> Dict[str, Any]:
        d = asdict(self)
        d.update(Ec=self.ec, eps_c0=self.e0, beta1=self.beta1)
        return d


@dataclass
class AceroMuro:
    fy: float = 4200.0
    fu: float | None = None            # None: 1.5·fy (SAP)
    Es: float = 2_000_000.0
    eps_sh: float = 0.01
    eps_su: float = 0.09
    pendiente_final: float = -0.1      # × Es
    modelo: str = "simple"             # "simple" (poligonal del SD) | "continuo" (raíz) | "park" | "elastoplastico"
    nombre: str = ""

    @property
    def fu_(self) -> float:
        return float(self.fu) if self.fu else 1.5 * self.fy

    @property
    def eps_y(self) -> float:
        return self.fy / self.Es

    @property
    def eps_rotura(self) -> float:
        """Rotura de la barra: εsu con la poligonal de SAP (en el M-φ del SD la barra que pasa εsu deja de aportar,
        verificado con sus fuerzas de acero); 1.2·εsu con la curva continua."""
        if self.modelo == "elastoplastico":
            return math.inf
        return self.eps_su if self.modelo == "simple" else 1.2 * self.eps_su

    def puntos_sap(self) -> tuple[np.ndarray, np.ndarray]:
        """Poligonal «Simple» con que el SD integra el acero: (ε, σ) desde 0 hasta 1.2·εsu, una vez por material."""
        return _poligonal(self, self.fy, self.fu_, self.Es, self.eps_sh, self.eps_su, self.pendiente_final)

    def _puntos_sap(self) -> tuple[np.ndarray, np.ndarray]:
        fy, fu, Es = self.fy, self.fu_, self.Es
        d = self.eps_su - self.eps_sh
        t = [k / N_TRAMOS_ENDURECIMIENTO for k in range(1, N_TRAMOS_ENDURECIMIENTO + 1)]
        e = [0.0, fy / Es, self.eps_sh] + [self.eps_sh + q * d for q in t] + [1.2 * self.eps_su]
        f = [0.0, fy, fy] + [fy + (fu - fy) * math.sqrt(q) for q in t] + [
            max(fu + self.pendiente_final * Es * 0.2 * self.eps_su, 0.0)]
        return np.array(e), np.array(f)

    def esfuerzo(self, eps: np.ndarray) -> np.ndarray:
        """σ (kgf/cm², con signo) para ε con signo (curva simétrica)."""
        e = np.asarray(eps, dtype=float)
        a = np.abs(e)
        fy, fu, Es = self.fy, self.fu_, self.Es
        ey = fy / Es
        if self.modelo == "elastoplastico":
            return np.sign(e) * np.minimum(Es * a, fy)
        if self.modelo == "simple":
            pe, pf = self.puntos_sap()
            return np.sign(e) * np.where(a <= self.eps_rotura, np.interp(a, pe, pf), 0.0)
        if self.modelo == "park":
            # Park (SAP): fy·[m(ε−εsh)+2 / (60(ε−εsh)+2) + (ε−εsh)(60−m)/(2(30r+1)²)], r = εsu − εsh
            r = self.eps_su - self.eps_sh
            m = ((fu / fy) * (30 * r + 1) ** 2 - 60 * r - 1) / (15 * r * r)
            d = np.clip(a - self.eps_sh, 0.0, None)
            endu = fy * ((m * d + 2) / (60 * d + 2) + d * (60 - m) / (2 * (30 * r + 1) ** 2))
        else:
            d = np.clip((a - self.eps_sh) / (self.eps_su - self.eps_sh), 0.0, 1.0)
            endu = fy + (fu - fy) * np.sqrt(d)
        caida = fu + self.pendiente_final * Es * (a - self.eps_su)
        s = np.where(a <= ey, Es * a, np.where(a <= self.eps_sh, fy, np.where(a <= self.eps_su, endu, caida)))
        s = np.where(a > self.eps_rotura, 0.0, np.clip(s, 0.0, None))
        return np.sign(e) * s

    def to_dict(self) -> Dict[str, Any]:
        d = asdict(self)
        d.update(fu=self.fu_, eps_y=self.eps_y)
        return d


@dataclass
class MaterialesMuro:
    concreto: ConcretoMuro = field(default_factory=ConcretoMuro)
    acero: AceroMuro = field(default_factory=AceroMuro)

    @classmethod
    def desde(cls, fc: float = 280.0, fy: float = 4200.0, Ec: float | None = None, Es: float = 2_000_000.0,
              modelo_acero: str = "simple") -> "MaterialesMuro":
        return cls(ConcretoMuro(fc=fc, Ec=Ec), AceroMuro(fy=fy, Es=Es, modelo=modelo_acero))

    def to_dict(self) -> Dict[str, Any]:
        return {"concreto": self.concreto.to_dict(), "acero": self.acero.to_dict()}


_POLIGONALES: Dict[tuple, tuple] = {}


def _poligonal(mat: Any, *clave: float) -> tuple[np.ndarray, np.ndarray]:
    """Poligonal de SAP del material, guardada por tipo y por los valores que la definen (si cambian, se rehace)."""
    k = (type(mat).__name__,) + clave
    if k not in _POLIGONALES:
        e, f = mat._puntos_sap()
        e.setflags(write=False)
        f.setflags(write=False)
        _POLIGONALES[k] = (e, f)
    return _POLIGONALES[k]
