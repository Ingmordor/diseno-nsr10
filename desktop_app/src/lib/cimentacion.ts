// Geometría de la planta de la base (cimentación): columnas y muros que arrancan en la base, ubicación automática de
// zapatas (aislada, perimetral, esquinera, combinada), vigas de cimentación cortadas en sus caras, y los puntos de
// captura y líneas guía para dibujar. Sin dependencias de la interfaz. Unidades: m.

import type { Columna, Edificio, OffsetApoyo, Placa, SistemaEstructural } from "../types/beamDTO";
import { LADO_ZAPATA, type ConfiguracionCimentacion, type TipoZapata } from "../types/cimentacionDTO";
import type { ResultadoAlbanileria } from "../types/albanileriaDTO";
import type { VigaCimentacion, Zapata } from "../store/useCimentacionStore";
import { columnaFisica, deNivel, huellaColumna, repartirBordes, unirMuros } from "./geometria";
import { piezasEntre } from "./modeloFisico";
import { diametroCm } from "./piezasMuro";
import { reglaMuroAlbDiseno } from "./sistemaProyecto";

type P2 = [number, number];

export interface Caja { x0: number; y0: number; x1: number; y1: number }

/** Columna que arranca en la base, en su posición física (punto de inserción de ETABS y movimiento en planta). */
/** Columna de la base: `cx, cy`, el centro de su concreto (con el punto de inserción y los movimientos de la app);
 *  `nx, ny`, su nudo de ETABS, donde el motor aplica sus fuerzas y se unen las vigas de cimentación (como SAFE). */
export interface ColumnaBase { c: Columna; huella: P2[]; caja: Caja; cx: number; cy: number; nx: number; ny: number }

/** Quiebres de la tabla de Morrison (qadm kgf/cm² → ks kgf/cm³): los mismos de motor/cimentacion/suelo.py. */
const MORRISON: [number, number][] = [[0.25, 0.65], [0.50, 1.30], [2.00, 4.00], [4.00, 8.00]];

/** Módulo de balasto por defecto (kgf/cm³) para una presión admisible (kgf/cm²). */
export function ksMorrison(q: number): number {
  const v = Math.min(Math.max(q, MORRISON[0][0]), MORRISON[MORRISON.length - 1][0]);
  const i = Math.max(0, MORRISON.findIndex(([x]) => x >= v) - 1);
  const [[x0, k0], [x1, k1]] = [MORRISON[i], MORRISON[i + 1]];
  return k0 + (k1 - k0) * (v - x0) / (x1 - x0);
}

/** Niveles de la cimentación bajo el NPT (m, positivos hacia abajo). Zapatas y cimientos corridos se fundan al mismo
 *  nivel (fondo común, NFZ = −df): el de la zapata de mayor peralte con `hr` de relleno encima; una más delgada lleva más
 *  relleno. `pb`: la base del modelo de ETABS bajo el NPT (empotrado en la cara superior de la zapata: pb = hr). `hr(h)`:
 *  relleno sobre una zapata de peralte h. Lo usan el motor (Contexto.hr), los planos, el 3D y la albañilería. */
export interface NivelesCim { df: number; hFondo: number; pb: number; hr: (h: number) => number; nfz: (h: number) => number }
export function nivelesCimentacion(cfg: Pick<ConfiguracionCimentacion, "hr" | "h_min" | "fondo_comun" | "base_modelo">, espesores: number[]): NivelesCim {
  const hFondo = espesores.length ? Math.max(...espesores) : cfg.h_min;
  const comun = cfg.fondo_comun !== false, df = cfg.hr + hFondo;
  const hr = (h: number) => (comun ? cfg.hr + Math.max(hFondo, h) - h : cfg.hr);
  return { df, hFondo, pb: cfg.base_modelo === "npt" ? 0 : cfg.hr, hr, nfz: (h) => -(hr(h) + h) };
}

/** Cotas absolutas (z del modelo, m) del fondo y la cara superior de cada zapata y viga de cimentación en el 3D y el IFC:
 *  el NPT está `pb` sobre la base del modelo y todo se funda en el NFZ (fondo común). */
export interface CotasCim3D { npt: number; zapata: (z: Pick<Zapata, "espesor">) => [number, number]; viga: (v: Pick<VigaCimentacion, "h">) => [number, number] }
export function cotasCim3D(cim: { config: ConfiguracionCimentacion; zapatas: Zapata[] }, ed: Edificio): CotasCim3D {
  const n = nivelesCimentacion(cim.config, cim.zapatas.map((q) => q.espesor)), npt = baseEdificio(ed).z + n.pb;
  return {
    npt,
    zapata: (z) => [npt + n.nfz(z.espesor), npt + n.nfz(z.espesor) + z.espesor],
    viga: (v) => [npt - n.df, npt - n.df + v.h],
  };
}

/** Apoyo de un elemento vertical del primer piso (z del modelo, m): `cara`, la cara superior de lo que lo recibe (zapata,
 *  viga de cimentación o cimiento corrido), donde arranca su concreto en el 3D; `anclaje`, la cota de la pata de sus
 *  barras (sobre la parrilla); `ciclopeo`: cimiento corrido, con solo dos estribos de montaje (lib/armado3d.ts:
 *  estribosApoyo). */
export interface ApoyoBase { cara: number; anclaje: number; ciclopeo?: boolean }

type CimBase = { config: ConfiguracionCimentacion; zapatas: Zapata[]; vigas?: VigaCimentacion[] };

/** Apoyo de cada columna (id) y de cada placa de concreto (etiqueta del pier) del primer piso: su zapata (la que el
 *  motor le asignó o la que contiene su centro) o, una columna sin zapata, la viga de cimentación más peraltada que
 *  llega a ella. Lo usan el 3D extruido, su armado y el IFC: todo elemento vertical llega a su apoyo. */
export function apoyosBase(cim: CimBase, ed: Edificio, offs: Record<string, OffsetApoyo>): { columnas: Record<string, ApoyoBase>; placas: Record<string, ApoyoBase> } {
  const out: { columnas: Record<string, ApoyoBase>; placas: Record<string, ApoyoBase> } = { columnas: {}, placas: {} };
  const vigas = cim.vigas ?? [];
  if (!cim.zapatas.length && !vigas.length) return out;
  const cotas = cotasCim3D(cim, ed), rc = cim.config.recubrimiento / 100;
  const apoyo = ([fondo, cara]: [number, number]): ApoyoBase => ({ cara, anclaje: fondo + rc + 0.04 });   // recubrimiento y las dos capas de la parrilla
  const enZapata = (x: number, y: number) => cim.zapatas.find((z) => x >= z.x0 - 1e-3 && x <= z.x1 + 1e-3 && y >= z.y0 - 1e-3 && y <= z.y1 + 1e-3);
  columnasBase(ed, offs).forEach((q) => {
    const z = cim.zapatas.find((k) => k.columnas.includes(q.c.id)) ?? enZapata(q.cx, q.cy);
    const vs = vigas.filter((v) => (v.colA === q.c.id && !v.nudoA) || (v.colB === q.c.id && !v.nudoB));
    if (z) out.columnas[q.c.id] = apoyo(cotas.zapata(z));
    else if (vs.length) out.columnas[q.c.id] = apoyo(cotas.viga(vs.reduce((a, b) => (b.h > a.h ? b : a))));
  });
  const piers = new Map<string, Placa[]>();
  placasBase(ed).forEach((p) => piers.set(p.label, [...(piers.get(p.label) ?? []), p]));
  piers.forEach((ps, label) => {
    const z = cim.zapatas.find((k) => k.placas?.includes(label)) ?? ps.map((p) => enZapata((p.x1 + p.x2) / 2, (p.y1 + p.y2) / 2)).find(Boolean);
    if (z) out.placas[label] = apoyo(cotas.zapata(z));
  });
  return out;
}

/** Relleno (m) sobre una zapata del modelo de cimentación: el de su fondo común. */
export const hrZapata = (cim: { config: ConfiguracionCimentacion; zapatas: Zapata[] }, z: Pick<Zapata, "espesor">): number =>
  nivelesCimentacion(cim.config, cim.zapatas.map((q) => q.espesor)).hr(z.espesor);

/** Nivel más bajo del edificio y la cota de la base (pie de las columnas del primer piso). */
export function baseEdificio(ed: Edificio): { nivel: string | null; z: number } {
  const n = [...ed.niveles].sort((a, b) => a.z - b.z)[0];
  return n ? { nivel: n.nombre, z: n.z - n.altura } : { nivel: null, z: 0 };
}

const cajaDe = (pts: P2[]): Caja => ({
  x0: Math.min(...pts.map((p) => p[0])), y0: Math.min(...pts.map((p) => p[1])),
  x1: Math.max(...pts.map((p) => p[0])), y1: Math.max(...pts.map((p) => p[1])),
});

/** Columnas del primer piso en su posición física. */
export function columnasBase(ed: Edificio, offs: Record<string, OffsetApoyo> = {}): ColumnaBase[] {
  const { nivel } = baseEdificio(ed);
  if (!nivel) return [];
  return ed.columnas.filter((c) => deNivel(c, nivel)).map((c0) => {
    const c = columnaFisica(c0, offs[c0.id]);
    const huella = huellaColumna(c);
    return { c: c0, huella, caja: cajaDe(huella), cx: c.x, cy: c.y, nx: c0.x, ny: c0.y };
  });
}

/** Barra más gruesa de un armado de columna («4Ø3/4" + 4Ø5/8"» → '3/4"'): la que fija el anclaje en la zapata. */
export function diametroMayor(texto: string | undefined): string | null {
  const ds = [...(texto ?? "").matchAll(/Ø\s*([\d/ ]+")/g)].map((m) => m[1].trim());
  return ds.length ? ds.reduce((a, b) => (diametroCm(b) > diametroCm(a) ? b : a)) : null;
}

/** Muros del primer piso (referencia en la planta de la base). */
export function murosBase(ed: Edificio): Placa[] {
  const { nivel } = baseEdificio(ed);
  return nivel ? ed.placas.filter((p) => deNivel(p, nivel)) : [];
}

/** Placas de concreto del primer piso: las que apoyan en zapatas (un muro de albañilería va sobre su cimiento corrido). */
export const placasBase = (ed: Edificio): Placa[] => murosBase(ed).filter((p) => p.material !== "albanileria");

/** Huella de un panel de muro (rectángulo de su eje con su espesor). */
export function huellaMuro(p: Placa): P2[] {
  const L = Math.hypot(p.x2 - p.x1, p.y2 - p.y1) || 1, nx = -(p.y2 - p.y1) / L * p.espesor / 2, ny = (p.x2 - p.x1) / L * p.espesor / 2;
  return [[p.x1 + nx, p.y1 + ny], [p.x2 + nx, p.y2 + ny], [p.x2 - nx, p.y2 - ny], [p.x1 - nx, p.y1 - ny]];
}

/** Caja de un muro. */
const cajaMuro = (p: Placa): Caja => cajaDe(huellaMuro(p));

/** Dibujo en planta de un elemento sobre la zapata: rellenos que no se solapan y sus bordes a la vista. Una placa en L, T
 *  o C es un solo contorno (geometria.unirMuros), como en las demás plantas; sus paños siguen en `piezas` para el cálculo. */
export interface DibujoElemento { rellenos: P2[][]; bordes: [P2, P2][] }

/** Bordes de un polígono (sus lados, cerrando el último con el primero). */
export const ladosPoligono = (pz: P2[]): [P2, P2][] => pz.map((a, i) => [a, pz[(i + 1) % pz.length]] as [P2, P2]);

/** Columnas y placas (todos sus paneles) que apoyan en la zapata: su centro cae dentro. */
export function elementosDeZapata(ed: Edificio, offs: Record<string, OffsetApoyo>, z: Caja): { id: string; etiqueta: string; piezas: P2[][]; dibujo: DibujoElemento }[] {
  const dentro = (x: number, y: number) => x >= z.x0 - 1e-3 && x <= z.x1 + 1e-3 && y >= z.y0 - 1e-3 && y <= z.y1 + 1e-3;
  const cols = columnasBase(ed, offs).filter((q) => dentro(q.cx, q.cy))
    .map((q) => ({ id: q.c.id, etiqueta: q.c.label, piezas: [q.huella], dibujo: { rellenos: [q.huella], bordes: ladosPoligono(q.huella) } }));
  const porPier = new Map<string, Placa[]>();
  placasBase(ed).forEach((p) => porPier.set(p.label, [...(porPier.get(p.label) ?? []), p]));
  const muros = [...porPier.entries()].filter(([, ps]) => ps.some((p) => dentro((p.x1 + p.x2) / 2, (p.y1 + p.y2) / 2)))
    .map(([label, ps]) => ({ id: label, etiqueta: label, piezas: ps.map(huellaMuro), ps }));
  // Todos los muros de la zapata unidos a la vez: los paños de una placa en L, T o C, y placas distintas que se encuentran,
  // son un solo contorno, como en la planta de cimentación; cada borde a la vista, al muro de su paño
  const todos = muros.flatMap((m) => m.ps), u = unirMuros(todos), bordes = repartirBordes(u.bordes, todos);
  const dibujos = muros.map(({ id, etiqueta, piezas, ps }) => ({ id, etiqueta, piezas, dibujo: {
    rellenos: ps.flatMap((p) => (u.contornos.has(p.id) ? [u.contornos.get(p.id)!] : [huellaMuro(p)])),
    bordes: ps.flatMap((p) => bordes.get(p) ?? []),
  } }));
  return [...dibujos, ...cols];
}

export interface Exterior { izq: boolean; der: boolean; abajo: boolean; arriba: boolean }

/**
 * Lados de la columna que dan al exterior del edificio: no hay ninguna otra columna ni muro de la base más allá en esa
 * dirección, dentro de la franja de la columna (con 30 cm de holgura). Sirve para plantas en L o irregulares.
 */
export function ladosExteriores(col: ColumnaBase, todas: ColumnaBase[], muros: Placa[]): Exterior {
  const otros: Caja[] = [...todas.filter((q) => q.c.id !== col.c.id).map((q) => q.caja), ...muros.map(cajaMuro)];
  const k = col.caja, h = 0.30;
  const enFranjaY = (o: Caja) => o.y1 > k.y0 - h && o.y0 < k.y1 + h;
  const enFranjaX = (o: Caja) => o.x1 > k.x0 - h && o.x0 < k.x1 + h;
  return {
    izq: !otros.some((o) => enFranjaY(o) && o.x0 < k.x0 - 0.05),
    der: !otros.some((o) => enFranjaY(o) && o.x1 > k.x1 + 0.05),
    abajo: !otros.some((o) => enFranjaX(o) && o.y0 < k.y0 - 0.05),
    arriba: !otros.some((o) => enFranjaX(o) && o.y1 > k.y1 + 0.05),
  };
}

/**
 * Zapata de 1.0 × 1.0 m (o la que cubra la columna, si es mayor) para una columna: centrada en su nudo de ETABS, donde
 * llega la carga, con al menos 10 cm de volado (aislada, como Proponer), al ras de su cara exterior (perimetral) o de sus dos caras exteriores
 * (esquinera), como en un límite de propiedad.
 */
export function zapataParaColumna(col: ColumnaBase, todas: ColumnaBase[], muros: Placa[]): Omit<Zapata, "id" | "espesor" | "seccion"> {
  const ext = ladosExteriores(col, todas, muros);
  const k = col.caja;
  const enX = ext.izq !== ext.der ? 1 : 0, enY = ext.abajo !== ext.arriba ? 1 : 0;   // un solo lado exterior por dirección
  const Lx = Math.max(LADO_ZAPATA, enX ? k.x1 - k.x0 : 2 * (Math.max(col.nx - k.x0, k.x1 - col.nx) + 0.1));
  const Ly = Math.max(LADO_ZAPATA, enY ? k.y1 - k.y0 : 2 * (Math.max(col.ny - k.y0, k.y1 - col.ny) + 0.1));
  const x0 = enX && ext.izq ? k.x0 : enX && ext.der ? k.x1 - Lx : col.nx - Lx / 2;
  const y0 = enY && ext.abajo ? k.y0 : enY && ext.arriba ? k.y1 - Ly : col.ny - Ly / 2;
  const n = enX + enY;
  return { tipo: n === 2 ? "esquinera" : n === 1 ? "perimetral" : "aislada", x0, y0, x1: x0 + Lx, y1: y0 + Ly, columnas: [col.c.id] };
}

/** Zapata de 1.0 × 1.0 m centrada en un punto sin columna. */
export const zapataEnPunto = (x: number, y: number): Omit<Zapata, "id" | "espesor" | "seccion"> =>
  ({ tipo: "aislada", x0: x - LADO_ZAPATA / 2, y0: y - LADO_ZAPATA / 2, x1: x + LADO_ZAPATA / 2, y1: y + LADO_ZAPATA / 2, columnas: [] });

/** Columnas cuyo centro cae dentro de la zapata y tipo que le corresponde por cómo las recibe; una placa nunca tiene
 * zapata aislada: la que la recibe es combinada. */
export function clasificarZapata(z: Caja, columnas: ColumnaBase[], muros: Placa[] = []): { tipo: TipoZapata; columnas: string[] } {
  const dentro = columnas.filter((q) => q.cx >= z.x0 - 1e-3 && q.cx <= z.x1 + 1e-3 && q.cy >= z.y0 - 1e-3 && q.cy <= z.y1 + 1e-3);
  const conMuro = muros.some((p) => { const x = (p.x1 + p.x2) / 2, y = (p.y1 + p.y2) / 2; return x >= z.x0 && x <= z.x1 && y >= z.y0 && y <= z.y1; });
  if (dentro.length >= 2 || conMuro) return { tipo: "combinada", columnas: dentro.map((q) => q.c.id) };
  if (!dentro.length) return { tipo: "aislada", columnas: [] };
  const k = dentro[0].caja, t = 0.02;
  const ras = { x: Math.abs(z.x0 - k.x0) < t || Math.abs(z.x1 - k.x1) < t, y: Math.abs(z.y0 - k.y0) < t || Math.abs(z.y1 - k.y1) < t };
  const n = Number(ras.x) + Number(ras.y);
  return { tipo: n === 2 ? "esquinera" : n === 1 ? "perimetral" : "aislada", columnas: [dentro[0].c.id] };
}

export const poligonoCaja = (z: Caja): P2[] => [[z.x0, z.y0], [z.x1, z.y0], [z.x1, z.y1], [z.x0, z.y1]];

/** Apoyo de una viga de cimentación: el nudo de ETABS de una columna o un nudo de una placa (un punto de su eje, como en
 *  SAFE). `huella`: lo que recibe a la viga (la columna, o el tramo del muro de largo igual a su espesor junto al nudo);
 *  `clave`: el mismo apoyo en varias vigas. */
export interface ApoyoVigaCim { id: string; etiqueta: string; cx: number; cy: number; huella: P2[]; clave: string; placa: boolean }

/** Paneles de una placa en el punto (x, y) con su abscisa sobre el eje: dentro de su huella con 2 cm de tolerancia (como
 *  el motor, cargas.extremo_viga). */
function panelEn(paneles: Placa[], x: number, y: number): { p: Placa; s: number; L: number; u: P2 } | null {
  for (const p of paneles) {
    const L = Math.hypot(p.x2 - p.x1, p.y2 - p.y1);
    if (L < 1e-6) continue;
    const u: P2 = [(p.x2 - p.x1) / L, (p.y2 - p.y1) / L], s = (x - p.x1) * u[0] + (y - p.y1) * u[1];
    if (Math.abs(-(x - p.x1) * u[1] + (y - p.y1) * u[0]) <= p.espesor / 2 + 0.02 && s >= -0.02 && s <= L + 0.02) return { p, s, L, u };
  }
  return null;
}

/** Tramo del muro junto al nudo (x, y): de largo igual a su espesor, hacia adentro en un extremo; null fuera del muro. */
export function huellaNudoPlaca(paneles: Placa[], x: number, y: number): P2[] | null {
  const k = panelEn(paneles, x, y);
  if (!k) return null;
  const { p, L, u } = k, t = Math.min(p.espesor, L), s0 = Math.min(Math.max(k.s - t / 2, 0), L - t);
  return huellaMuro({ ...p, x1: p.x1 + u[0] * s0, y1: p.y1 + u[1] * s0, x2: p.x1 + u[0] * (s0 + t), y2: p.y1 + u[1] * (s0 + t) });
}

/** Nudo de placa bajo el punto (x, y): la etiqueta del pier y el punto de su eje (la proyección), o null. */
export function nudoPlacaEn(placas: Placa[], x: number, y: number): { id: string; nudo: P2 } | null {
  const k = panelEn(placas, x, y);
  if (!k) return null;
  const s = Math.min(Math.max(k.s, 0), k.L), r = (v: number) => Math.round(v * 1000) / 1000;
  return { id: k.p.label, nudo: [r(k.p.x1 + k.u[0] * s), r(k.p.y1 + k.u[1] * s)] };
}

/** Los dos apoyos de una viga de cimentación, o null si alguno no arranca en la base o su nudo ya no cae en la placa
 *  (`placas`: las de concreto de la base, placasBase). */
export function apoyosVigaCim(v: Pick<VigaCimentacion, "colA" | "colB" | "nudoA" | "nudoB">, columnas: ColumnaBase[], placas: Placa[]): [ApoyoVigaCim, ApoyoVigaCim] | null {
  const apoyo = (id: string, nudo?: P2): ApoyoVigaCim | null => {
    if (!nudo) {
      const q = columnas.find((c) => c.c.id === id);
      return q ? { id, etiqueta: q.c.label, cx: q.nx, cy: q.ny, huella: q.huella, clave: id, placa: false } : null;   // su nudo
    }
    const h = huellaNudoPlaca(placas.filter((p) => p.label === id), nudo[0], nudo[1]);
    return h ? { id, etiqueta: id, cx: nudo[0], cy: nudo[1], huella: h, clave: `${id}@${nudo[0].toFixed(3)},${nudo[1].toFixed(3)}`, placa: true } : null;
  };
  const a = apoyo(v.colA, v.nudoA), b = apoyo(v.colB, v.nudoB);
  return a && b ? [a, b] : null;
}

/** Piezas de una viga de cimentación, de apoyo a apoyo (nudo de ETABS de la columna o nudo de placa: su eje analítico,
 *  como en SAFE) y cortada en las caras de columnas, placas y zapatas. */
export function piezasVigaCimentacion(v: VigaCimentacion, columnas: ColumnaBase[], zapatas: Zapata[], placas: Placa[] = []): { poligono: P2[]; largo: number }[] {
  const ab = apoyosVigaCim(v, columnas, placas);
  if (!ab) return [];
  const [a, b] = ab;
  return piezasEntre([a.cx, a.cy], [b.cx, b.cy], v.b, [...columnas.map((q) => q.huella), ...placas.map(huellaMuro), ...zapatas.map(poligonoCaja)]);
}

// ---------------------------------------------------------------------------------------------------------------------
// Captura de puntos y líneas guía

export type TipoCaptura = "centro" | "esquina" | "medio" | "interseccion" | "extremo";

/** `columna`: el centro de esa columna; `placa`: un nudo de esa placa (etiqueta del pier), apoyo de viga de cimentación. */
export interface PuntoCaptura { x: number; y: number; tipo: TipoCaptura; etiqueta: string; columna?: string; placa?: string }

export interface Guia { eje: "x" | "y"; valor: number; etiqueta: string }

/** Puntos a los que se engancha el cursor: columnas (centro, esquinas y caras), zapatas, muros y cruces de ejes. */
export function puntosCaptura(ed: Edificio, columnas: ColumnaBase[], zapatas: Zapata[], excluir?: string): PuntoCaptura[] {
  const out: PuntoCaptura[] = [];
  columnas.forEach((q) => {
    const k = q.caja, n = q.c.label;
    out.push({ x: q.cx, y: q.cy, tipo: "centro", etiqueta: `Centro de ${n}`, columna: q.c.id });
    poligonoCaja(k).forEach(([x, y]) => out.push({ x, y, tipo: "esquina", etiqueta: `Esquina de ${n}` }));
    [[(k.x0 + k.x1) / 2, k.y0], [(k.x0 + k.x1) / 2, k.y1], [k.x0, (k.y0 + k.y1) / 2], [k.x1, (k.y0 + k.y1) / 2]]
      .forEach(([x, y]) => out.push({ x, y, tipo: "medio", etiqueta: `Cara de ${n}` }));
  });
  zapatas.filter((z) => z.id !== excluir).forEach((z) => {
    poligonoCaja(z).forEach(([x, y]) => out.push({ x, y, tipo: "esquina", etiqueta: `Esquina de ${z.id}` }));
    [[(z.x0 + z.x1) / 2, z.y0], [(z.x0 + z.x1) / 2, z.y1], [z.x0, (z.y0 + z.y1) / 2], [z.x1, (z.y0 + z.y1) / 2]]
      .forEach(([x, y]) => out.push({ x, y, tipo: "medio", etiqueta: `Borde de ${z.id}` }));
  });
  murosBase(ed).forEach((p) => {
    const placa = p.material !== "albanileria" ? p.label : undefined;
    out.push({ x: p.x1, y: p.y1, tipo: "extremo", etiqueta: `Extremo de ${p.label}`, placa }, { x: p.x2, y: p.y2, tipo: "extremo", etiqueta: `Extremo de ${p.label}`, placa });
  });
  const ex = ed.ejes.filter((e) => e.orientacion === "X"), ey = ed.ejes.filter((e) => e.orientacion === "Y");
  ex.forEach((a) => ey.forEach((b) => out.push({ x: a.coordenada, y: b.coordenada, tipo: "interseccion", etiqueta: `Ejes ${a.nombre}-${b.nombre}` })));
  return out;
}

/** Líneas de alineación: ejes de la grilla, caras y ejes de columnas, y bordes de las demás zapatas. */
export function lineasGuia(ed: Edificio, columnas: ColumnaBase[], zapatas: Zapata[], excluir?: string): Guia[] {
  const out: Guia[] = ed.ejes.map((e) => ({ eje: e.orientacion === "X" ? "x" : "y", valor: e.coordenada, etiqueta: `Eje ${e.nombre}` }));
  columnas.forEach((q) => {
    const k = q.caja, n = q.c.label;
    out.push({ eje: "x", valor: k.x0, etiqueta: `Cara de ${n}` }, { eje: "x", valor: k.x1, etiqueta: `Cara de ${n}` }, { eje: "x", valor: q.cx, etiqueta: `Eje de ${n}` },
      { eje: "y", valor: k.y0, etiqueta: `Cara de ${n}` }, { eje: "y", valor: k.y1, etiqueta: `Cara de ${n}` }, { eje: "y", valor: q.cy, etiqueta: `Eje de ${n}` });
  });
  zapatas.filter((z) => z.id !== excluir).forEach((z) => {
    out.push({ eje: "x", valor: z.x0, etiqueta: `Borde de ${z.id}` }, { eje: "x", valor: z.x1, etiqueta: `Borde de ${z.id}` },
      { eje: "y", valor: z.y0, etiqueta: `Borde de ${z.id}` }, { eje: "y", valor: z.y1, etiqueta: `Borde de ${z.id}` });
  });
  return out;
}

/**
 * Ajuste del cursor: primero un punto de captura a menos de `tol` (m); si no, cada coordenada a la línea guía más
 * cercana a menos de `tol`. Devuelve el punto ajustado, el punto capturado y las guías usadas.
 */
export function ajustarCursor(x: number, y: number, puntos: PuntoCaptura[], guias: Guia[], tol: number):
  { x: number; y: number; punto: PuntoCaptura | null; guias: Guia[] } {
  let mejor: PuntoCaptura | null = null, dMin = tol;
  // A igual distancia, el centro de columna gana a esquinas y caras
  const prioridad: Record<TipoCaptura, number> = { centro: 0, interseccion: 1, esquina: 2, extremo: 2, medio: 3 };
  puntos.forEach((p) => {
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < dMin - 1e-9 || (mejor && Math.abs(d - dMin) < 1e-9 && prioridad[p.tipo] < prioridad[mejor.tipo])) { mejor = p; dMin = d; }
  });
  if (mejor) { const m = mejor as PuntoCaptura; return { x: m.x, y: m.y, punto: m, guias: [] }; }
  const cerca = (eje: "x" | "y", v: number) => guias.filter((g) => g.eje === eje && Math.abs(g.valor - v) <= tol)
    .sort((a, b) => Math.abs(a.valor - v) - Math.abs(b.valor - v))[0] ?? null;
  const gx = cerca("x", x), gy = cerca("y", y);
  return { x: gx ? gx.valor : x, y: gy ? gy.valor : y, punto: null, guias: [gx, gy].filter(Boolean) as Guia[] };
}

// ---------------------------------------------------------------------------------------------------------------------
// Columnetas de albañilería: van sobre el cimiento corrido, sin zapata aislada

/** Columneta: sección moderada (lado ≤ 35 cm y área ≤ 0.10 m²: 25×25, 25×30, 30×30, 35×25). */
export const LADO_COLUMNETA = 0.35, AREA_COLUMNETA = 0.10;

const distSegmento = (px: number, py: number, x1: number, y1: number, x2: number, y2: number): { d: number; t: number; L: number } => {
  const L = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / L, uy = (y2 - y1) / L, t = (px - x1) * ux + (py - y1) * uy;
  return { d: Math.abs(-(px - x1) * uy + (py - y1) * ux), t, L };
};

/** Columnetas de los muros de albañilería del primer piso que van sobre el cimiento corrido (E.070: confinan el muro y
 *  se diseñan con él, no a flexocompresión). Muro de albañilería: el de ese material o el de una dirección declarada de
 *  albañilería (lib/sistemaProyecto.ts: muroDeAlbanileria), nunca el color de la vista; sin ninguno, no hay columnetas.
 *  Una columneta del eje de un muro es de confinamiento si su sección es
 *  moderada y no trabaja en un pórtico de concreto: en el sistema mixto, no le llegan vigas peraltadas (h > hChata) de la
 *  dirección de concreto. Con el cimiento diseñado, lleva zapata si el cimiento no la soporta: σ del cimiento con el muro
 *  más Ps / (b·(D + 2·hc)) (su carga repartida a 45° en el cimiento) mayor que qadm. `conZapata`: las que por eso la llevan. */
export function columnetasSinZapata(
  ed: Edificio, offs: Record<string, OffsetApoyo>, sistemas: { sistema_x: SistemaEstructural; sistema_y: SistemaEstructural },
  hChata: number, alb: ResultadoAlbanileria | null, qadm: number,
): { ids: string[]; conZapata: string[] } {
  const muros = murosBase(ed).filter(reglaMuroAlbDiseno(sistemas));
  if (!muros.length) return { ids: [], conZapata: [] };
  const rc = (s: string) => s !== "albanileria" && s !== "no_sismica";
  const dirConcreto = [...(rc(sistemas.sistema_x) ? ["X"] : []), ...(rc(sistemas.sistema_y) ? ["Y"] : [])];
  const mixto = dirConcreto.length > 0 && (sistemas.sistema_x === "albanileria" || sistemas.sistema_y === "albanileria");
  const peraltadas = mixto ? ed.vigas.filter((v) => dirConcreto.includes(v.direccion) && v.viga.tramos.some((t) => t.h > hChata + 1e-9)) : [];
  const murosAlb = alb?.muros.filter((m) => m.piso === 1 && m.material === "albanileria" && m.cimiento) ?? [];
  const ids: string[] = [], conZapata: string[] = [];
  columnasBase(ed, offs).forEach((q) => {
    const { bx, by } = q.c, r = Math.max(bx, by) / 2;
    if (Math.max(bx, by) > LADO_COLUMNETA + 1e-6 || bx * by > AREA_COLUMNETA + 1e-6) return;
    const enMuro = muros.some((p) => { const s = distSegmento(q.cx, q.cy, p.x1, p.y1, p.x2, p.y2); return s.d <= p.espesor / 2 + r + 0.05 && s.t >= -r - 0.05 && s.t <= s.L + r + 0.05; });
    if (!enMuro) return;
    const enPortico = peraltadas.some((v) => { const s = distSegmento(q.cx, q.cy, v.x1, v.y1, v.x2, v.y2); return s.d <= r + 0.05 && s.t >= -r - 0.05 && s.t <= s.L + r + 0.05; });
    if (enPortico) return;
    // Con el cimiento diseñado: ¿soporta también la columneta?
    const cims = murosAlb.filter((m) => { const s = distSegmento(q.cx, q.cy, ...m.eje); return s.d <= m.t / 2 + r + 0.05 && s.t >= -r - 0.05 && s.t <= s.L + r + 0.05; });
    const fc = q.c.fuerzas_casos, Ps = -((fc?.CM?.inf?.[0] ?? 0) + (fc?.CV?.inf?.[0] ?? 0));
    if (cims.length && Ps > 0) {
      const sigma = Math.min(...cims.map((m) => m.cimiento!.sigma + Ps / (m.cimiento!.b * (Math.max(bx, by) + 2 * m.cimiento!.h))));
      if (sigma > qadm * 10 + 1e-6) { conZapata.push(q.c.id); return; }
    }
    ids.push(q.c.id);
  });
  return { ids, conZapata };
}
