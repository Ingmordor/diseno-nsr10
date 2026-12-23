// Estribos de montaje de la viga dentro de una placa de apoyo larga, como en los planos de detalle: Ø del tramo vecino,
// 1@.05 y el resto @.25 desde cada cara, con su rótulo en dos líneas «1□Ø3/8":1@.05,» / «rto@.25 c/ext.» bajo la viga,
// dentro de la placa. Solo sostienen acero que atraviesa la placa de cara a cara (corrido o unido): con el acero anclado a
// cada lado («Anclado en la placa») no hay nada que sostener y no van. En columnas nunca. El usuario puede quitarlos de
// una placa (clic en ellos) y volver a ponerlos (clic derecho en la placa). Lo dibujan la vista de la app
// (DetalladoView), su plano (planoVigaElevacion) y el motor en AutoCAD (autocad_continuo_engine), con el mismo dato.
import { formatoCota } from "./geometria";
import type { ApoyoRender, BarraDespiece, EstriboRender } from "../types/beamDTO";

/** m: una placa de apoyo más ancha lleva los estribos de la viga en su interior. */
export const ANCHO_PLACA_CON_ESTRIBOS = 0.60;
export const S1_APOYO = 0.05, S_APOYO = 0.25;
/** m: las barras que llegan a la placa extrema terminan a este recubrimiento de su cara exterior (REC_ANCLAJE_APOYO). */
const REC_EXTREMO = 0.05;

export interface EstriboApoyo {
  apoyo_idx: number;
  x_estribos: number[];
  y_inferior: number;
  y_superior: number;
  diametro: string;
  /** Las dos líneas del rótulo, sin el «1□» inicial: «Ø3/8":1@.05,» y «rto@.25 c/ext.». */
  lineas: [string, string];
}

type Tramo = Pick<BarraDespiece, "x_inicio" | "x_fin">;

/** Alguna barra atraviesa la placa de cara a cara (en la placa extrema, hasta su recubrimiento exterior). */
export function aceroPasa(ap: ApoyoRender, barras: Tramo[]): boolean {
  const tol = 0.01;
  return barras.some((b) => b.x_inicio <= ap.x_inicio + REC_EXTREMO + tol && b.x_fin >= ap.x_fin - REC_EXTREMO - tol);
}

/** Placas de apoyo que llevan estribos de montaje por su acero (encendidos o no). */
export function placasConMontaje(apoyos: ApoyoRender[], barras: Tramo[]): ApoyoRender[] {
  return apoyos.filter((ap) => ap.tipo === "placa" && ap.x_fin - ap.x_inicio > ANCHO_PLACA_CON_ESTRIBOS && aceroPasa(ap, barras));
}

/** Estribos de montaje de cada placa que los lleva y no se apagaron (`apagados`: índices de apoyo). */
export function estribosEnApoyos(apoyos: ApoyoRender[], barras: Tramo[], estribos: EstriboRender[], apagados: number[] = []): EstriboApoyo[] {
  return placasConMontaje(apoyos, barras).filter((ap) => !apagados.includes(ap.apoyo_idx)).flatMap((ap) => {
    // El estribo del tramo que llega a la placa (el de la izquierda si llegan dos)
    const vecino = estribos.find((e) => e.tramo_idx === ap.apoyo_idx - 1) ?? estribos.find((e) => e.tramo_idx === ap.apoyo_idx);
    if (!vecino) return [];
    const a = ap.x_inicio, b = ap.x_fin, m = (a + b) / 2;
    const izq: number[] = [], der: number[] = [];
    for (let x = a + S1_APOYO; x < m - 1e-6; x += S_APOYO) izq.push(x);
    for (let x = b - S1_APOYO; x > m + 1e-6; x -= S_APOYO) der.push(x);
    // Los dos del medio, si quedan muy juntos, se vuelven uno
    if (izq.length && der.length && der[der.length - 1] - izq[izq.length - 1] < S_APOYO / 2) { izq.pop(); der[der.length - 1] = m; }
    const d = vecino.diametro.replace(/[Øø"]/g, "").trim();
    return [{
      apoyo_idx: ap.apoyo_idx, x_estribos: [...izq, ...der.reverse()].map((x) => Math.round(x * 1000) / 1000),
      y_inferior: vecino.y_inferior, y_superior: vecino.y_superior, diametro: vecino.diametro,
      lineas: [`Ø${d}":1@${formatoCota(S1_APOYO)},`, `rto@${formatoCota(S_APOYO)} c/ext.`],
    }];
  });
}
