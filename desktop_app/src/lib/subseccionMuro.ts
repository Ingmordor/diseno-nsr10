// Subsección de diseño de una placa compuesta (C, L, T, H…): el alma y, en cada ala, el ancho efectivo que colabora con
// ella. Por defecto, ACI 318-19 18.10.5.2: el ala efectiva se extiende desde la cara del alma la menor de la mitad de la
// distancia libre al alma vecina y el 25 % de la altura total del muro; cada ancho se puede editar. La subsección es una
// sección como cualquier otra (paños recortados, sus zonas y barras): el motor la rearma y la diseña completa (P-M,
// eje neutro, elementos de borde, cortante y armado).
import type { PanelMuro, SeccionMuro } from "../types/muroDTO";

/** Cada paño en la subsección: si entra y, en un ala, su ancho efectivo desde la cara del alma (cm; null = completo). */
export interface TramoSubseccion { incluido: boolean; ala: number | null }
export interface SubseccionDiseno {
  /** true: el diseño usa la subsección; false: la sección completa. */
  activa: boolean;
  alma: string;
  tramos: Record<string, TramoSubseccion>;
}

/** Información de cada paño respecto del alma: abscisa (cm, sobre su eje) donde la cruza y ala máxima según ACI. */
export interface AlaPanel { panel: string; esAlma: boolean; conectado: boolean; sJ: number; L: number; alaACI: number | null; motivo: string }

const largo = (p: PanelMuro) => Math.hypot(p.x2 - p.x1, p.y2 - p.y1) || 1;
const extremos = (p: PanelMuro) => [[p.x1, p.y1], [p.x2, p.y2]];
/** Distancia de un punto al eje (segmento) de un paño. */
function aEje(q: PanelMuro, x: number, y: number): number {
  const dx = q.x2 - q.x1, dy = q.y2 - q.y1, l2 = dx * dx + dy * dy;
  const t = l2 < 1e-9 ? 0 : Math.max(0, Math.min(1, ((x - q.x1) * dx + (y - q.y1) * dy) / l2));
  return Math.hypot(x - (q.x1 + t * dx), y - (q.y1 + t * dy));
}
/** Prolongación del extremo (x, y) de p: medio espesor del mayor paño no alineado que llega ahí (como el motor). */
function extension(paneles: PanelMuro[], p: PanelMuro, x: number, y: number): number {
  let ext = 0;
  for (const q of paneles) if (q.id !== p.id && aEje(q, x, y) < 1 && !paralelos(p, q)) ext = Math.max(ext, q.t / 2);
  return ext;
}
const dir = (p: PanelMuro) => { const L = largo(p); return [(p.x2 - p.x1) / L, (p.y2 - p.y1) / L]; };
const paralelos = (p: PanelMuro, q: PanelMuro) => { const [a, b] = dir(p), [c, d] = dir(q); return Math.abs(a * c + b * d) > 0.98; };

/** Abscisa (cm) sobre el eje de q del cruce con el eje de p, si se tocan (con 1 cm de tolerancia). */
function cruce(q: PanelMuro, p: PanelMuro): number | null {
  const [ux, uy] = dir(q), [vx, vy] = dir(p);
  const den = ux * vy - uy * vx;
  if (Math.abs(den) < 1e-6) return null;
  const dx = p.x1 - q.x1, dy = p.y1 - q.y1;
  const s = (dx * vy - dy * vx) / den, t = (dx * uy - dy * ux) / den;
  const Lq = largo(q), Lp = largo(p);
  return s >= -1 && s <= Lq + 1 && t >= -1 && t <= Lp + 1 ? Math.max(0, Math.min(Lq, s)) : null;
}

/** Alas de la sección respecto del alma `alma`, con el ancho efectivo del ACI para una altura total hw (cm). */
export function alasACI(sec: SeccionMuro, alma: string, hw: number): AlaPanel[] {
  const w = sec.paneles.find((p) => p.id === alma) ?? sec.paneles[0];
  return sec.paneles.map((q) => {
    const L = largo(q);
    if (q.id === w.id) return { panel: q.id, esAlma: true, conectado: true, sJ: 0, L, alaACI: null, motivo: "alma" };
    if (paralelos(q, w)) {
      const sigue = extremos(q).some(([x, y]) => extremos(w).some(([u, v]) => Math.hypot(x - u, y - v) < 1));
      return { panel: q.id, esAlma: false, conectado: sigue, sJ: 0, L, alaACI: null, motivo: sigue ? "prolonga el alma" : "otra alma (paralela)" };
    }
    const sJ = cruce(q, w);
    if (sJ === null) return { panel: q.id, esAlma: false, conectado: false, sJ: 0, L, alaACI: null, motivo: "no toca el alma" };
    // Mitad de la distancia libre a otra alma (paño paralelo al alma) que llega a esta ala
    let mitad = Infinity;
    sec.paneles.filter((o) => o.id !== w.id && o.id !== q.id && paralelos(o, w)).forEach((o) => {
      const s2 = cruce(q, o);
      if (s2 !== null) mitad = Math.min(mitad, (Math.abs(s2 - sJ) - (w.t + o.t) / 2) / 2);
    });
    const cuarto = 0.25 * hw;
    const ala = Math.max(0, Math.min(mitad, cuarto));
    return { panel: q.id, esAlma: false, conectado: true, sJ, L, alaACI: Math.round(ala * 10) / 10,
      motivo: mitad < cuarto ? `½ distancia libre al alma vecina = ${mitad.toFixed(1)} cm` : `25 % de hw = ${cuarto.toFixed(1)} cm` };
  });
}

/** Subsección por defecto: el paño más largo como alma, sus prolongaciones completas y cada ala con el ancho del ACI. */
export function subseccionACI(sec: SeccionMuro, hw: number, alma?: string, activa = false): SubseccionDiseno {
  const a = alma ?? [...sec.paneles].sort((p, q) => largo(q) - largo(p))[0]?.id ?? "";
  const tramos: Record<string, TramoSubseccion> = {};
  alasACI(sec, a, hw).forEach((x) => { tramos[x.panel] = { incluido: x.conectado, ala: x.alaACI }; });
  return { activa, alma: a, tramos };
}

/** Paño recortado a su parte en la subsección (null si no entra). */
function recorte(q: PanelMuro, info: AlaPanel, t: TramoSubseccion | undefined, tAlma: number): PanelMuro | null {
  if (!t?.incluido) return null;
  if (t.ala === null || info.esAlma) return { ...q };
  const L = info.L, [ux, uy] = dir(q);
  const a = Math.max(0, info.sJ - tAlma / 2 - t.ala), b = Math.min(L, info.sJ + tAlma / 2 + t.ala);
  if (b - a < 1) return null;
  return { ...q, x1: q.x1 + ux * a, y1: q.y1 + uy * a, x2: q.x1 + ux * b, y2: q.y1 + uy * b };
}

/** Rectángulos (cm) que ocupa cada paño recortado, con la prolongación de sus extremos en los encuentros. */
export function rectangulosSubseccion(paneles: PanelMuro[]): number[][][] {
  return paneles.map((p) => {
    const L = largo(p), [ux, uy] = dir(p), nx = -uy * p.t / 2, ny = ux * p.t / 2;
    const e1 = extension(paneles, p, p.x1, p.y1), e2 = extension(paneles, p, p.x2, p.y2);
    const a = [p.x1 - ux * e1, p.y1 - uy * e1], b = [p.x1 + ux * (L + e2), p.y1 + uy * (L + e2)];
    return [[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]];
  });
}

const dentro = (poli: number[][], x: number, y: number): boolean => {
  let r = false;
  for (let i = 0, j = poli.length - 1; i < poli.length; j = i++) {
    const [xi, yi] = poli[i], [xj, yj] = poli[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) r = !r;
  }
  return r;
};
const dentroDeAlguno = (rects: number[][][], x: number, y: number) => rects.some((r) => dentro(r, x, y));

/** Sección de la subsección: paños recortados y solo las zonas y barras que caen en ellos. El motor rearma su
 *  contorno y la recentra en su centroide. */
export function seccionDeSubseccion(sec: SeccionMuro, sub: SubseccionDiseno, hw: number): SeccionMuro {
  const info = new Map(alasACI(sec, sub.alma, hw).map((x) => [x.panel, x]));
  const tAlma = sec.paneles.find((p) => p.id === sub.alma)?.t ?? 0;
  const paneles = sec.paneles.map((q) => recorte(q, info.get(q.id)!, sub.tramos[q.id], tAlma)).filter((q): q is PanelMuro => q !== null);
  const rects = rectangulosSubseccion(paneles);
  const centro = (pg: number[][]) => [pg.reduce((m, q) => m + q[0], 0) / pg.length, pg.reduce((m, q) => m + q[1], 0) / pg.length];
  const zonas = sec.zonas.filter((z) => z.poligono.length >= 3 && paneles.some((p) => p.id === z.panel) && dentroDeAlguno(rects, centro(z.poligono)[0], centro(z.poligono)[1]));
  const barras = sec.barras.filter((b) => dentroDeAlguno(rects, b.x, b.y)).map((b, i) => ({ ...b, id: i + 1 }));
  return { ...sec, nombre: `${sec.nombre} (subsección)`, poligonos: rects, paneles, zonas: JSON.parse(JSON.stringify(zonas)), barras };
}
