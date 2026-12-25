// Subsecciones de una placa compuesta (L, T, C, H…): cada paño es el alma de una subsección y los paños que llegan a él
// colaboran con su ancho de ala efectivo. Una L tiene dos (cada pierna con un tramo de la otra como ala); una T, dos (el
// alma con el ala a ambos lados, y el ala con un tramo del alma); una C, tres.
// Ala efectiva desde la cara del alma = mín(½ distancia libre al alma vecina, k·hm): k = 0.10 en la E.060 21.9.6.3 y
// 0.25 en el ACI 318-19 18.10.5.2; cada ancho se puede editar.
// Cada subsección es un análisis aparte, como una sección más dentro de la general: sus propias cargas (las del pier
// asignado a esa parte en ETABS, escritas a mano) y su propio P-M, M-φ, corte y elementos de borde, con las barras de la
// sección completa que caen en ella. No cambia el armado ni el diseño de la sección completa.
import type { CargaMuro, PanelMuro, SeccionMuro } from "../types/muroDTO";

/** Cada paño en la subsección: si entra y, en un ala, su ancho efectivo desde la cara del alma (cm; null = completo). */
export interface TramoSubseccion { incluido: boolean; ala: number | null }
/** Norma del ancho de ala efectivo y su fracción de la altura total del muro. */
export type CriterioAla = "NSR10" | "E060" | "ACI";
export const CRITERIOS_ALA: Record<CriterioAla, { k: number; nombre: string; ref: string }> = {
  NSR10: { k: 0.25, nombre: "NSR-10", ref: "NSR-10 C.21.9.5.2" },
  E060: { k: 0.10, nombre: "E.060", ref: "E.060 21.9.6.3" },
  ACI: { k: 0.25, nombre: "ACI 318", ref: "ACI 318-19 18.10.5.2" },
};
export interface SubseccionDiseno {
  id: string;
  alma: string;
  criterio: CriterioAla;
  tramos: Record<string, TramoSubseccion>;
  /** Cargas propias de la subsección (respecto de su centroide, con el eje local 2 a lo largo de su alma). */
  cargas: CargaMuro[];
}

/** Información de cada paño respecto del alma: abscisa (cm, sobre su eje) donde la cruza y ala efectiva según la E.060. */
/** tW: espesor de la pieza del alma que cruza el ala (el alma puede venir en varios paños alineados). */
export interface AlaPanel { panel: string; esAlma: boolean; conectado: boolean; sJ: number; L: number; alaNorma: number | null; motivo: string; tW?: number }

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

/** El alma y los paños alineados que la prolongan, encadenados por sus extremos: un solo muro de extremo a extremo. */
function cadenaAlma(paneles: PanelMuro[], w: PanelMuro): PanelMuro[] {
  const cad = [w];
  for (let crece = true; crece;) {
    crece = false;
    for (const p of paneles) {
      if (cad.includes(p) || !paralelos(p, w)) continue;
      if (extremos(p).some(([x, y]) => cad.some((c) => extremos(c).some(([u, v]) => Math.hypot(x - u, y - v) < 1) || aEje(c, x, y) < 1))) {
        cad.push(p);
        crece = true;
      }
    }
  }
  return cad;
}

/** Alas de la sección respecto del alma `alma`, con el ancho efectivo de la norma para una altura total hw (cm). El alma
 *  es todo el muro en su recta (los paños alineados que la prolongan); cada ala llega a cualquiera de ellos. */
export function alasEfectivas(sec: SeccionMuro, alma: string, hw: number, criterio: CriterioAla = "NSR10"): AlaPanel[] {
  const w = sec.paneles.find((p) => p.id === alma) ?? sec.paneles[0];
  const cadena = cadenaAlma(sec.paneles, w);
  return sec.paneles.map((q) => {
    const L = largo(q);
    if (q.id === w.id) return { panel: q.id, esAlma: true, conectado: true, sJ: 0, L, alaNorma: null, motivo: "alma" };
    if (paralelos(q, w)) {
      const sigue = cadena.includes(q);
      return { panel: q.id, esAlma: false, conectado: sigue, sJ: 0, L, alaNorma: null, motivo: sigue ? "prolonga el alma" : "otra alma (paralela)" };
    }
    const pieza = cadena.find((c) => cruce(q, c) !== null);
    const sJ = pieza ? cruce(q, pieza) : null;
    if (sJ === null || !pieza) return { panel: q.id, esAlma: false, conectado: false, sJ: 0, L, alaNorma: null, motivo: "no toca el alma" };
    // Mitad de la distancia libre a otra alma (paño paralelo al alma, fuera de su recta) que llega a esta ala
    let mitad = Infinity;
    sec.paneles.filter((o) => !cadena.includes(o) && o.id !== q.id && paralelos(o, w)).forEach((o) => {
      const s2 = cruce(q, o);
      if (s2 !== null) mitad = Math.min(mitad, (Math.abs(s2 - sJ) - (pieza.t + o.t) / 2) / 2);
    });
    const k = CRITERIOS_ALA[criterio].k, porAltura = k * hw;
    const ala = Math.max(0, Math.min(mitad, porAltura));
    return { panel: q.id, esAlma: false, conectado: true, sJ, L, tW: pieza.t, alaNorma: Math.round(ala * 10) / 10,
      motivo: mitad < porAltura ? `½ distancia libre al alma vecina = ${mitad.toFixed(1)} cm` : `${Math.round(k * 100)} % de hm = ${porAltura.toFixed(1)} cm` };
  });
}

/** Subsección del alma `alma` según la norma: sus prolongaciones completas y cada ala con su ancho efectivo. */
export function subseccionNorma(sec: SeccionMuro, hw: number, alma: string, criterio: CriterioAla = "NSR10", id = "S1", cargas: CargaMuro[] = []): SubseccionDiseno {
  const tramos: Record<string, TramoSubseccion> = {};
  alasEfectivas(sec, alma, hw, criterio).forEach((x) => { tramos[x.panel] = { incluido: x.conectado, ala: x.alaNorma }; });
  return { id, alma, criterio, tramos, cargas };
}

/** Las subsecciones de la sección: una por alma (cada paño, del más largo al más corto; los paños en una misma recta
 *  forman una sola alma). Una sección de un solo paño no tiene. */
export function subseccionesNorma(sec: SeccionMuro, hw: number, criterio: CriterioAla = "NSR10"): SubseccionDiseno[] {
  const almas: PanelMuro[] = [];
  [...sec.paneles].sort((p, q) => largo(q) - largo(p)).forEach((p) => {
    const sigue = almas.some((w) => paralelos(p, w) && extremos(p).some(([x, y]) => extremos(w).some(([u, v]) => Math.hypot(x - u, y - v) < 1)));
    if (!sigue) almas.push(p);
  });
  if (almas.length < 2) return [];
  return almas.map((w, i) => subseccionNorma(sec, hw, w.id, criterio, `S${i + 1}`));
}

/** Lista guardada de una placa, tolerando el formato anterior (una sola subsección con «activa»). */
export function subseccionesDe(valor: unknown): SubseccionDiseno[] {
  if (Array.isArray(valor)) return valor as SubseccionDiseno[];
  const v = valor as Partial<SubseccionDiseno> | undefined;
  return v?.alma && v.tramos ? [{ id: "S1", alma: v.alma, criterio: "NSR10", tramos: v.tramos, cargas: [] }] : [];
}

/** Paño recortado a su parte en la subsección (null si no entra). */
function recorte(q: PanelMuro, info: AlaPanel, t: TramoSubseccion | undefined, tAlma: number): PanelMuro | null {
  if (!t?.incluido) return null;
  if (t.ala === null || info.esAlma) return { ...q };
  const L = info.L, [ux, uy] = dir(q);
  const tw = info.tW ?? tAlma;
  const a = Math.max(0, info.sJ - tw / 2 - t.ala), b = Math.min(L, info.sJ + tw / 2 + t.ala);
  if (b - a < 1) return null;
  return { ...q, x1: q.x1 + ux * a, y1: q.y1 + uy * a, x2: q.x1 + ux * b, y2: q.y1 + uy * b };
}

/** Rectángulos (cm) que ocupa cada paño recortado, con la prolongación de sus extremos en los encuentros. La prolongación
 *  se mide con los paños de la sección completa (`todos`): el alma llega a la cara exterior del ala perpendicular,
 *  de extremo a extremo, aunque esa ala no entre o entre recortada. */
export function rectangulosSubseccion(paneles: PanelMuro[], todos: PanelMuro[] = paneles): number[][][] {
  return paneles.map((p) => {
    const L = largo(p), [ux, uy] = dir(p), nx = -uy * p.t / 2, ny = ux * p.t / 2;
    const e1 = extension(todos, p, p.x1, p.y1), e2 = extension(todos, p, p.x2, p.y2);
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
 *  contorno y la recentra en su centroide. Con `girar`, queda en sus propios ejes locales: el 2 a lo largo de su alma
 *  (como el pier de esa parte en ETABS), que es como se analiza; sin girar, sobre la sección completa, para dibujarla. */
export function seccionDeSubseccion(sec: SeccionMuro, sub: SubseccionDiseno, hw: number, girar = false): SeccionMuro {
  const s = recortada(sec, sub, hw);
  const w = sec.paneles.find((p) => p.id === sub.alma);
  if (!girar || !w) return s;
  const [c, n] = dir(w);
  if (Math.abs(n) < 1e-9 && c > 0) return s;
  const g = (x: number, y: number): [number, number] => [x * c + y * n, -x * n + y * c];
  return {
    ...s, angulo: s.angulo + (Math.atan2(n, c) * 180) / Math.PI,
    paneles: s.paneles.map((p) => { const [x1, y1] = g(p.x1, p.y1), [x2, y2] = g(p.x2, p.y2); return { ...p, x1, y1, x2, y2 }; }),
    poligonos: s.poligonos.map((pg) => pg.map(([x, y]) => g(x, y))),
    zonas: s.zonas.map((z) => ({ ...z, poligono: z.poligono.map(([x, y]) => g(x, y)),
      ...(z.extras ? { extras: z.extras.map((e) => ({ ...e, a: g(e.a[0], e.a[1]), b: g(e.b[0], e.b[1]) })) } : {}) })),
    barras: s.barras.map((b) => { const [x, y] = g(b.x, b.y); return { ...b, x, y }; }),
  };
}

function recortada(sec: SeccionMuro, sub: SubseccionDiseno, hw: number): SeccionMuro {
  const info = new Map(alasEfectivas(sec, sub.alma, hw, sub.criterio).map((x) => [x.panel, x]));
  const tAlma = sec.paneles.find((p) => p.id === sub.alma)?.t ?? 0;
  const paneles = sec.paneles.map((q) => recorte(q, info.get(q.id)!, sub.tramos[q.id], tAlma)).filter((q): q is PanelMuro => q !== null);
  const rects = rectangulosSubseccion(paneles, sec.paneles);
  const centro = (pg: number[][]) => [pg.reduce((m, q) => m + q[0], 0) / pg.length, pg.reduce((m, q) => m + q[1], 0) / pg.length];
  const zonas = sec.zonas.filter((z) => z.poligono.length >= 3 && paneles.some((p) => p.id === z.panel) && dentroDeAlguno(rects, centro(z.poligono)[0], centro(z.poligono)[1]));
  const barras = sec.barras.filter((b) => dentroDeAlguno(rects, b.x, b.y)).map((b, i) => ({ ...b, id: i + 1 }));
  return { ...sec, nombre: `${sec.nombre}_${sub.id}`, poligonos: rects, paneles, zonas: JSON.parse(JSON.stringify(zonas)), barras };
}
