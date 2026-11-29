"""Empalmes por traslape del refuerzo longitudinal.

- Longitud de desarrollo en tracción (E.060 12.2.2, barras con separación libre ≥ db,
  recubrimiento ≥ db y estribos mínimos):
      ld = fy·ψt·ψe·λ·db / (6.6·√f'c)   db ≤ 3/4"
      ld = fy·ψt·ψe·λ·db / (5.3·√f'c)   db > 3/4"      (kgf/cm2, cm), ld ≥ 30 cm
- Longitud T de la tabla de los planos de detalle (por diámetro y f'c 175/210/280; 245 interpolado, 350 = 280): es la
  clase A de E.060 12.15 (1.0·ld redondeado). En la columna todas las barras se empalman en el mismo punto (caso A):
  Ls = 1.3·T, redondeado hacia arriba a 5 cm. Ø1" y mayores no están en la tabla (empalme mecánico): se conserva
  Ls = 1.3·ld (clase B de E.060 12.15). La tabla es la misma de desktop_app/src/lib/traslapes.ts.
- Pórticos (21.6.3.2): solo en la mitad central de la columna y con estribos a So en Ls.
  Se aplica el mismo criterio de zona a los demás sistemas.
Cotas en cm medidas desde la cara superior de la viga inferior.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

from .config import acero
from .materiales import Materiales
from .secciones import Seccion

DB_34 = 1.905      # cm

FC_TABLA = (175.0, 210.0, 280.0)
# T (cm) por f'c 175 / 210 / 280 (= TABLA_T de desktop_app/src/lib/traslapes.ts)
TABLA_TRASLAPE: dict[str, tuple[float, float, float]] = {
    "6mm": (35, 30, 30), "8mm": (45, 40, 35), '3/8"': (50, 45, 40), "12mm": (65, 60, 50), '1/2"': (65, 60, 55),
    '5/8"': (85, 75, 65), '3/4"': (100, 90, 80),
}


def longitud_traslape_tabla(diametro: str, fc: float) -> float | None:
    """T (cm) de la tabla para un diámetro («Ø5/8"» o «5/8"») y un f'c; None: no se traslapa (Ø1" y mayores)."""
    fila = TABLA_TRASLAPE.get(diametro.replace("Ø", "").strip())
    if fila is None:
        return None
    f = min(max(fc, FC_TABLA[0]), FC_TABLA[2])
    i = 0 if f <= FC_TABLA[1] else 1
    T = fila[i] + (fila[i + 1] - fila[i]) * (f - FC_TABLA[i]) / (FC_TABLA[i + 1] - FC_TABLA[i])
    return math.ceil(T / 5.0 - 1e-9) * 5.0


def longitud_desarrollo(db: float, mat: Materiales, psi_t: float = 1.0, psi_e: float = 1.0,
                        lam: float = 1.0) -> float:
    k = 6.6 if db <= DB_34 + 1e-6 else 5.3
    return max(mat.fy * psi_t * psi_e * lam * db / (k * math.sqrt(mat.fc)), 30.0)


@dataclass
class Empalme:
    diametro: str           # barra que gobierna (mayor diámetro)
    ld: float               # cm
    Ls: float               # cm (redondeado)
    zona: tuple[float, float]     # mitad central permitida
    tramo: tuple[float, float]    # ubicación del empalme (centrado)
    confinado: bool               # estribos a So en Ls
    T: float | None = None        # cm, T de la tabla (None: fuera de la tabla, Ls = 1.3·ld)

    @property
    def cabe(self) -> bool:
        return self.tramo[0] >= self.zona[0] - 1e-6 and self.tramo[1] <= self.zona[1] + 1e-6

    @property
    def texto(self) -> str:
        return f"Empalme {self.diametro}: Ls = {self.Ls / 100:.2f} m en la mitad central"


def empalme(sec: Seccion, mat: Materiales, hn: float, clase: float = 1.3,
            confinado: bool = True) -> Empalme:
    d = max({b.diametro for b in sec.barras}, key=lambda n: acero(n).db)
    ld = longitud_desarrollo(acero(d).db, mat)
    T = longitud_traslape_tabla(d, mat.fc)                      # caso A: 1.3·T; fuera de la tabla, 1.3·ld
    Ls = math.ceil(clase * (T if T is not None else ld) / 5.0 - 1e-9) * 5.0
    H = hn * 100
    zona = (H / 4, 3 * H / 4)
    tramo = (H / 2 - Ls / 2, H / 2 + Ls / 2)
    return Empalme(d, ld, Ls, zona, tramo, confinado, T)
