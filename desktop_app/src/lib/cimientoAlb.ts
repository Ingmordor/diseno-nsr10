// Cimiento corrido de un muro de albañilería del primer piso en planta: centrado bajo el muro o excéntrico (perimetral,
// en el lindero). Una sola regla para la planta del modelo, el plano de cimentación, sus cortes y el 3D.
//
// Excéntrico, como el corte «LATERAL» de Luis: el borde del cimiento en el lindero, la junta sísmica entre el lindero y
// la cara del muro, y el resto del ancho hacia adentro. El ancho es el del diseño (presión uniforme: el momento de la
// excentricidad lo toman el sobrecimiento y el piso; ver docs/albanileria/ALBANILERIA_NOTAS.md).
// En metros, coordenadas de la planta. `lado`: de qué lado del muro está el lindero, +1 hacia +Y en un muro en X y
// hacia +X en un muro en Y (−1 al revés): no depende del sentido en que se dibujó el muro.
import type { P2 } from "./piezasTransversales";
import type { MuroAlb } from "../types/albanileriaDTO";

/** Junta sísmica entre el lindero y la cara del muro (m), como sus cortes. */
export const JUNTA_LINDERO = 0.05;

/** Clave del eje de un muro: su dirección y su coordenada transversal al centímetro («X|12.35»). Los muros alineados
 *  de un mismo eje comparten cimiento corrido y se editan juntos. */
export function ejeMuro(m: Pick<MuroAlb, "direccion" | "eje">): string {
  const [x1, y1, x2, y2] = m.eje;
  return `${m.direccion}|${(m.direccion === "X" ? (y1 + y2) / 2 : (x1 + x2) / 2).toFixed(2)}`;
}

/** Normal del muro hacia +Y (muro en X) o hacia +X (muro en Y): el sentido de `lado` = +1. */
export const normalMuro = (m: Pick<MuroAlb, "direccion">): P2 => (m.direccion === "X" ? [0, 1] : [1, 0]);

/** Desplazamiento del centro del cimiento respecto del eje del muro, sobre `normalMuro` (m): 0 si va centrado. */
export function excentricidad(b: number, t: number, lado: 1 | -1 | 0 | undefined): number {
  return lado ? -lado * Math.max(b / 2 - t / 2 - JUNTA_LINDERO, 0) : 0;
}

/** Lado del lindero del cimiento de un muro (0: centrado). */
export const ladoLindero = (m: Pick<MuroAlb, "direccion" | "eje">, linderos: Record<string, 1 | -1>): 1 | -1 | 0 =>
  linderos[ejeMuro(m)] ?? 0;

/** Huella del cimiento corrido de un muro: rectángulo de ancho b, alargado `extra` en cada extremo y corrido según su
 *  lindero; `e`: su excentricidad sobre `n` (normalMuro). */
export function huellaCimiento(m: Pick<MuroAlb, "direccion" | "eje" | "t">, b: number, linderos: Record<string, 1 | -1>, extra = 0): { pz: P2[]; e: number; n: P2; lado: 1 | -1 | 0 } {
  const [x1, y1, x2, y2] = m.eje, L = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / L, uy = (y2 - y1) / L;
  const lado = ladoLindero(m, linderos), e = excentricidad(b, m.t, lado), [nx, ny] = normalMuro(m);
  const a: P2 = [x1 - ux * extra + nx * e, y1 - uy * extra + ny * e], c: P2 = [x2 + ux * extra + nx * e, y2 + uy * extra + ny * e];
  const hx = (nx * b) / 2, hy = (ny * b) / 2;
  return { pz: [[a[0] + hx, a[1] + hy], [c[0] + hx, c[1] + hy], [c[0] - hx, c[1] - hy], [a[0] - hx, a[1] - hy]], e, n: [nx, ny], lado };
}
