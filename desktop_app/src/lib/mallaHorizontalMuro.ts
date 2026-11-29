// Acero horizontal del alma de un muro en planta (vista DESPIECE): recorrido de cada barra, grifado 1:6 y anclaje dentro
// del núcleo confinado de los elementos de borde. Geometría pura en cm, en el sistema local de la sección.
//
// · «interior»: la barra va recta, sin grifado, por dentro de la malla vertical y de las barras de los bordes.
// · «exterior»: la barra va por fuera de la malla vertical y, antes de entrar al borde, se dobla con pendiente 1:6 hasta
//   quedar por dentro de las barras del borde.
// El borde puede ser del propio paño o del paño al que llega (encuentro en L, T o C, se crucen los ejes o se toquen cara
// a cara): la barra recorre todo el concreto continuo.
// En el borde la barra llega a ≤ 15 cm de la cara extrema y desarrolla fy dentro del núcleo (ACI 318-19 18.10.6.4(k)):
// recta si el núcleo da ld (E.060 12.2) y Av·fy/s del alma ≤ Ash·fyt/s del borde; si no, con gancho estándar de 90°
// (ldh, E.060 12.5.2). Un extremo sin borde confinado termina en gancho de 90°.
import { ldE060 } from "../engine/capacidad";
import { AREA_BARRA, REC_MALLA, recMallaVertical, tramoContinuo } from "../store/useMuroStore";
import type { ArmadoHorizontalMuro, PanelMuro, SeccionMuro, ZonaBordeMuro } from "../types/muroDTO";
import { diametroCm } from "./piezasMuro";
import type { P2 } from "./piezasTransversales";

/** Distancia máxima del extremo de la barra a la cara extrema del muro (cm): ACI 318-19 18.10.6.4(k). */
export const A_CARA_MAX = 15;
/** Grifado: desplazamiento transversal máximo 1 por cada 6 a lo largo de la barra. */
export const PENDIENTE_GRIFADO = 6;

export const armadoHorizontal = (p: PanelMuro): ArmadoHorizontalMuro => p.armado_h ?? "exterior";

export interface AnclajeHorizontal {
  /** recto | gancho (90°) en un borde confinado; libre: extremo sin borde (gancho de 90°); continuo: sigue en el paño alineado. */
  tipo: "recto" | "gancho" | "libre" | "continuo";
  zona?: string;
  /** Longitud exigida (ld o ldh) y la que da el núcleo confinado hasta el extremo de la barra (cm). */
  requerido: number;
  disponible: number;
  /** Distancia del extremo de la barra (o del borde exterior del gancho) a la cara extrema del muro (cm). */
  aCara: number;
  cumple: boolean;
  /** Por qué no pudo terminar recta (si lleva gancho en un borde). */
  motivo?: string;
}

export interface BarraHorizontalMuro {
  nombre: string;
  panel: string;
  d: string;
  db: number;
  armado: ArmadoHorizontalMuro;
  /** Recorrido de la barra (cm), ganchos incluidos. */
  puntos: P2[];
  /** Esquina de cada extremo (donde empieza el gancho o termina la barra recta). */
  extremos: [P2, P2];
  anclajes: [AnclajeHorizontal, AnclajeHorizontal];
}

/** Longitud de desarrollo de un gancho estándar en tracción, E.060 12.5.2 (cm). */
export const ldhE060 = (db: number, fc: number, fy: number): number => Math.max(15, 8 * db, (0.075 * fy * db) / Math.sqrt(fc));

/** Extremo del paño (0 inicio, 1 fin) en que está la zona; s: abscisa de un punto sobre el eje del paño (cm). */
const extremoZona = (z: ZonaBordeMuro, s: (q: number[]) => number, L: number): 0 | 1 => {
  if (z.extremo === 0 || z.extremo === 1) return z.extremo;
  const sc = z.poligono.reduce((a, q) => a + s(q), 0) / Math.max(1, z.poligono.length);
  return sc < L / 2 ? 0 : 1;
};

/** Punto dentro de un polígono (regla del rayo). */
function dentroPoligono(pg: number[][], q: P2): boolean {
  let d = false;
  for (let i = 0, j = pg.length - 1; i < pg.length; j = i++) {
    const [xi, yi] = pg[i], [xj, yj] = pg[j];
    if ((yi > q[1]) !== (yj > q[1]) && q[0] < ((xj - xi) * (q[1] - yi)) / (yj - yi) + xi) d = !d;
  }
  return d;
}

/** Barras horizontales del alma de cada paño: una por cara (doble malla) o una al centro (malla simple). */
export function mallaHorizontal(sec: SeccionMuro, fc: number, fy: number): BarraHorizontalMuro[] {
  const out: BarraHorizontalMuro[] = [];
  for (const p of sec.paneles) {
    const L = Math.hypot(p.x2 - p.x1, p.y2 - p.y1);
    if (L < 1e-6) continue;
    const ux = (p.x2 - p.x1) / L, uy = (p.y2 - p.y1) / L, nx = -uy, ny = ux;
    const sDe = (q: number[]) => (q[0] - p.x1) * ux + (q[1] - p.y1) * uy;
    const oDe = (q: number[]) => (q[0] - p.x1) * nx + (q[1] - p.y1) * ny;
    const xy = (s: number, o: number): P2 => [p.x1 + ux * s + nx * o, p.y1 + uy * s + ny * o];
    // Caras extremas del concreto continuo: en un encuentro cara a cara también cuenta el paño al que llega
    const [caraIni, caraFin] = tramoContinuo(sec.paneles, p);
    // Un paño que es todo elemento de borde (un talón o un ala corta) no tiene alma: no lleva acero horizontal de alma,
    // sus estribos y grapas son su refuerzo transversal
    const cubiertos = sec.zonas.filter((z) => z.poligono.length >= 3).flatMap((z) => {
      const oo = z.poligono.map(oDe);
      if (Math.max(...oo) <= -p.t / 2 + 0.5 || Math.min(...oo) >= p.t / 2 - 0.5) return [];
      const ss = z.poligono.map(sDe);
      return [[Math.min(...ss), Math.max(...ss)] as [number, number]];
    }).sort((a, b) => a[0] - b[0]);
    let libre = 0, cur = caraIni;
    for (const [a, b] of cubiertos) { if (a > cur) libre += Math.min(a, caraFin) - cur; cur = Math.max(cur, b); }
    if (caraFin > cur) libre += caraFin - cur;
    if (libre < 15) continue;
    const d = p.d_malla_h ?? '3/8"', dh = diametroCm(d), dv = diametroCm(p.d_malla_v ?? '3/8"');
    const doble = (p.cortinas ?? 2) >= 2;
    const armado = armadoHorizontal(p);
    const ld = ldE060(dh, true, fc, fy), ldh = ldhE060(dh, fc, fy);
    const avWeb = ((doble ? 2 : 1) * (AREA_BARRA[d] ?? 0.71)) / Math.max(1, p.s_malla_h ?? 20);

    // Extremo que sigue en otro paño alineado: la barra continúa, no se ancla
    const continuo = ([[p.x1, p.y1], [p.x2, p.y2]] as const).map(([x, y]) => sec.paneles.some((q) => {
      if (q === p) return false;
      const lq = Math.hypot(q.x2 - q.x1, q.y2 - q.y1) || 1;
      const alineado = Math.abs(ux * (q.x2 - q.x1) / lq + uy * (q.y2 - q.y1) / lq) >= 0.98;
      return alineado && (Math.hypot(q.x1 - x, q.y1 - y) < 1 || Math.hypot(q.x2 - x, q.y2 - y) < 1);
    }));
    // Elemento de borde en cada extremo: tramo [a, b] sobre el eje del paño. Si el extremo llega a un ala (encuentro en
    // L, T o C), el borde suele ser del paño que llega: la barra se ancla igual en él, con el mismo grifado 1:6
    const zonas = ([0, 1] as const).map((ext) => {
      const propia = sec.zonas.find((q) => q.panel === p.id && q.poligono.length >= 3 && (q.centro === undefined || q.centro === null) && extremoZona(q, sDe, L) === ext);
      const punta = xy(ext === 0 ? caraIni + 1 : caraFin - 1, 0);
      const z = propia ?? (continuo[ext] ? undefined
        : sec.zonas.find((q) => q.panel !== p.id && q.poligono.length >= 3 && dentroPoligono(q.poligono, punta)));
      if (!z) return null;
      const ss = z.poligono.map(sDe);
      return { z, a: Math.max(caraIni, Math.min(...ss)), b: Math.min(caraFin, Math.max(...ss)) };
    });
    // Elementos de borde intermedios: la barra los atraviesa (por dentro de sus barras)
    const intermedias = sec.zonas.filter((q) => q.panel === p.id && q.poligono.length >= 3 && q.centro !== undefined && q.centro !== null)
      .map((z) => { const ss = z.poligono.map(sDe); return { z, a: Math.min(...ss), b: Math.max(...ss) }; }).sort((u, v) => u.a - v.a);

    // Distancia al eje del paño de la barra en el alma: tangente a la malla vertical por dentro o por fuera
    const oVert = p.t / 2 - recMallaVertical(p);
    const mAlma = !doble ? (dv + dh) / 2 : armado === "exterior" ? oVert + dv / 2 + dh / 2 : oVert - dv / 2 - dh / 2;

    for (const sg of doble ? [1, -1] : [1]) {
      /** Distancia al eje con la que la barra pasa por dentro de las barras del borde de esta cara (tangente a ellas). */
      const mNucleo = (z: ZonaBordeMuro): number => {
        if (!doble) return mAlma;
        // Solo las barras dentro del espesor del paño (en un ala que llega, las demás quedan lejos de esta barra)
        const bz = sec.barras.filter((b) => b.zona === z.id).map((b) => ({ o: sg * oDe([b.x, b.y]), r: diametroCm(b.d) / 2 }))
          .filter((b) => b.o > 0.5 && b.o <= p.t / 2 + 0.5);
        if (!bz.length) {
          return p.t / 2 - (z.rec_libre ?? 2.5) - diametroCm(z.d_estribo ?? '3/8"') - diametroCm(z.d_esquina || z.d) - dh / 2;
        }
        const fila = Math.max(...bz.map((b) => b.o));
        return Math.min(...bz.filter((b) => b.o > fila - 1).map((b) => b.o - b.r)) - dh / 2;
      };
      const mZona = zonas.map((zr) => (zr ? Math.min(mAlma, mNucleo(zr.z)) : mAlma));
      const mInter = intermedias.map((zr) => Math.min(mAlma, mNucleo(zr.z)));
      // Por dentro (o alma corta entre dos bordes): una sola barra recta, por dentro de la vertical y de los bordes
      const mRecta = Math.min(...mZona, ...mInter);
      const mExt = (k: 0 | 1) => (armado === "interior" ? mRecta : mZona[k]);

      // Extremo k: hasta dónde llega la barra (u, desde la cara extrema) y cómo se ancla
      const fin = (k: 0 | 1): { u: number; gancho: boolean; anclaje: AnclajeHorizontal } => {
        const zr = zonas[k];
        if (!zr) {
          if (continuo[k]) return { u: 0, gancho: false, anclaje: { tipo: "continuo", requerido: 0, disponible: 0, aCara: 0, cumple: true } };
          const u = REC_MALLA + dh / 2;
          return { u, gancho: true, anclaje: { tipo: "libre", requerido: 0, disponible: 0, aCara: u - dh / 2, cumple: true } };
        }
        const z = zr.z, rz = z.rec_libre ?? 2.5, dEst = z.d_estribo ?? '3/8"';
        const uNucleo = zr.b - zr.a - rz;                    // el núcleo empieza en la cara exterior del estribo del lado del alma
        const uGancho = rz + diametroCm(dEst) + dh / 2;      // contra el estribo del extremo, abrazando sus barras
        const uRecta = Math.max(uGancho, Math.min(A_CARA_MAX, uNucleo - ld));
        const ashPar = (2 * (AREA_BARRA[dEst] ?? 0.71)) / Math.max(1, z.s_estribo ?? 12.5);
        const cabeLd = uNucleo - uRecta >= ld - 1e-6, cuantiaOk = avWeb <= ashPar + 1e-9;
        if (cabeLd && cuantiaOk) {
          return { u: uRecta, gancho: false, anclaje: { tipo: "recto", zona: z.id, requerido: ld, disponible: uNucleo - uRecta, aCara: uRecta, cumple: true } };
        }
        const disp = uNucleo - (uGancho - dh / 2);
        return {
          u: uGancho, gancho: true,
          anclaje: {
            tipo: "gancho", zona: z.id, requerido: ldh, disponible: disp, aCara: uGancho - dh / 2, cumple: disp >= ldh - 1e-6,
            motivo: !cabeLd ? `el núcleo no da ld = ${ld.toFixed(1)} cm` : "Av·fy/s del alma > Ash·fyt/s del borde",
          },
        };
      };
      const f0 = fin(0), f1 = fin(1);
      const sIni = caraIni + f0.u, sFin = caraFin - f1.u;

      // Recorrido en (s, m): m = distancia al eje del paño hacia la cara sg
      const tramo: [number, number][] = [[sIni, mExt(0)]];
      const z0 = zonas[0], z1 = zonas[1];
      if (armado === "exterior" && (z0 || z1 || intermedias.length)) {
        // Grifado 1:6 que termina en la cara del borde; si el alma es corta, los dos se reparten lo que hay
        const a = z0 ? z0.b : sIni, b = z1 ? z1.a : sFin;
        let g0 = z0 ? PENDIENTE_GRIFADO * Math.max(0, mAlma - mZona[0]) : 0;
        let g1 = z1 ? PENDIENTE_GRIFADO * Math.max(0, mAlma - mZona[1]) : 0;
        if (b - a <= 1e-6) {
          tramo[0][1] = mRecta;
          tramo.push([sFin, mRecta]);
        } else {
          if (g0 + g1 > b - a) { const f = (b - a) / (g0 + g1); g0 *= f; g1 *= f; }
          if (g0 > 1e-3) tramo.push([a, mZona[0]], [a + g0, mAlma]);
          // Bordes intermedios: entra con grifado 1:6, los cruza por dentro de sus barras y sale igual
          intermedias.forEach((zr, i) => {
            const g = PENDIENTE_GRIFADO * Math.max(0, mAlma - mInter[i]);
            if (g < 1e-3) return;
            tramo.push([zr.a - g, mAlma], [zr.a, mInter[i]], [zr.b, mInter[i]], [zr.b + g, mAlma]);
          });
          if (g1 > 1e-3) tramo.push([b - g1, mAlma], [b, mZona[1]]);
          tramo.push([sFin, mExt(1)]);
        }
      } else {
        tramo.push([sFin, mExt(1)]);
      }

      // Ganchos de 90° hacia el interior del muro (12 db; la cola se recorta para no juntarse con la de la otra cara)
      const cola = (m: number) => (doble ? Math.max(0, Math.min(12 * dh, m - 2 * dh)) : Math.min(12 * dh, m + oVert));
      const pts: [number, number][] = [...tramo];
      if (f0.gancho) { const c = cola(pts[0][1]); if (c > 0.3) pts.unshift([pts[0][0], pts[0][1] - c]); }
      if (f1.gancho) { const u = pts[pts.length - 1], c = cola(u[1]); if (c > 0.3) pts.push([u[0], u[1] - c]); }
      const aXY = (q: [number, number]) => xy(q[0], sg * q[1]);
      const limpios = pts.filter((q, i) => i === 0 || Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]) > 1e-3);
      out.push({
        nombre: `${p.id}-H${doble ? (sg > 0 ? 1 : 2) : 1}`, panel: p.id, d, db: dh, armado,
        puntos: limpios.map(aXY),
        extremos: [aXY(tramo[0]), aXY(tramo[tramo.length - 1])],
        anclajes: [f0.anclaje, f1.anclaje],
      });
    }
  }
  return out;
}

/** Texto de un anclaje para la ayuda emergente y el resumen. */
export function textoAnclaje(a: AnclajeHorizontal): string {
  const cm = (v: number) => `${v.toFixed(1)} cm`;
  if (a.tipo === "continuo") return "continúa en el paño alineado";
  if (a.tipo === "libre") return `extremo sin borde confinado: gancho de 90° a ${cm(a.aCara)} de la cara`;
  const base = a.tipo === "recto"
    ? `${a.zona} · recta: ld = ${cm(a.requerido)} ≤ ${cm(a.disponible)} en el núcleo`
    : `${a.zona} · gancho 90°: ldh = ${cm(a.requerido)} ${a.cumple ? "≤" : ">"} ${cm(a.disponible)} en el núcleo`;
  return `${base}; termina a ${cm(a.aCara)} de la cara${a.motivo ? ` (${a.motivo})` : ""}`;
}
