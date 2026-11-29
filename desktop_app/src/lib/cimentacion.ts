// Geometría de la planta de la base (cimentación): columnas y muros que arrancan en la base, ubicación automática de
// zapatas (aislada, perimetral, esquinera, combinada), vigas de cimentación cortadas en sus caras, y los puntos de
// captura y líneas guía para dibujar. Sin dependencias de la interfaz. Unidades: m.

import type { Columna, Edificio, OffsetApoyo, Placa } from "../types/beamDTO";
import { LADO_ZAPATA, type TipoZapata, type VigaCimentacion, type Zapata } from "../store/useCimentacionStore";
import { columnaFisica, deNivel, huellaColumna } from "./geometria";
import { piezasEntre } from "./modeloFisico";

type P2 = [number, number];

export interface Caja { x0: number; y0: number; x1: number; y1: number }

/** Columna que arranca en la base, en su posición física (punto de inserción de ETABS y movimiento en planta). */
export interface ColumnaBase { c: Columna; huella: P2[]; caja: Caja; cx: number; cy: number }

/** Quiebres de la tabla de Morrison (qadm kgf/cm² → ks kgf/cm³): los mismos de motor/cimentacion/suelo.py. */
const MORRISON: [number, number][] = [[0.25, 0.65], [0.50, 1.30], [2.00, 4.00], [4.00, 8.00]];

/** Módulo de balasto por defecto (kgf/cm³) para una presión admisible (kgf/cm²). */
export function ksMorrison(q: number): number {
  const v = Math.min(Math.max(q, MORRISON[0][0]), MORRISON[MORRISON.length - 1][0]);
  const i = Math.max(0, MORRISON.findIndex(([x]) => x >= v) - 1);
  const [[x0, k0], [x1, k1]] = [MORRISON[i], MORRISON[i + 1]];
  return k0 + (k1 - k0) * (v - x0) / (x1 - x0);
}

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
    return { c: c0, huella, caja: cajaDe(huella), cx: c.x, cy: c.y };
  });
}

/** Muros del primer piso (referencia en la planta de la base). */
export function murosBase(ed: Edificio): Placa[] {
  const { nivel } = baseEdificio(ed);
  return nivel ? ed.placas.filter((p) => deNivel(p, nivel)) : [];
}

/** Huella de un panel de muro (rectángulo de su eje con su espesor). */
export function huellaMuro(p: Placa): P2[] {
  const L = Math.hypot(p.x2 - p.x1, p.y2 - p.y1) || 1, nx = -(p.y2 - p.y1) / L * p.espesor / 2, ny = (p.x2 - p.x1) / L * p.espesor / 2;
  return [[p.x1 + nx, p.y1 + ny], [p.x2 + nx, p.y2 + ny], [p.x2 - nx, p.y2 - ny], [p.x1 - nx, p.y1 - ny]];
}

/** Caja de un muro. */
const cajaMuro = (p: Placa): Caja => cajaDe(huellaMuro(p));

/** Columnas y placas (todos sus paneles) que apoyan en la zapata: su centro cae dentro. */
export function elementosDeZapata(ed: Edificio, offs: Record<string, OffsetApoyo>, z: Caja): { id: string; etiqueta: string; piezas: P2[][] }[] {
  const dentro = (x: number, y: number) => x >= z.x0 - 1e-3 && x <= z.x1 + 1e-3 && y >= z.y0 - 1e-3 && y <= z.y1 + 1e-3;
  const cols = columnasBase(ed, offs).filter((q) => dentro(q.cx, q.cy)).map((q) => ({ id: q.c.id, etiqueta: q.c.label, piezas: [q.huella] }));
  const porPier = new Map<string, Placa[]>();
  murosBase(ed).forEach((p) => porPier.set(p.label, [...(porPier.get(p.label) ?? []), p]));
  const muros = [...porPier.entries()].filter(([, ps]) => ps.some((p) => dentro((p.x1 + p.x2) / 2, (p.y1 + p.y2) / 2)))
    .map(([label, ps]) => ({ id: label, etiqueta: label, piezas: ps.map(huellaMuro) }));
  return [...muros, ...cols];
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
 * Zapata de 1.0 × 1.0 m (o del tamaño de la columna, si es mayor) para una columna: centrada (aislada), al ras de su cara
 * exterior (perimetral) o de sus dos caras exteriores (esquinera), como en un límite de propiedad.
 */
export function zapataParaColumna(col: ColumnaBase, todas: ColumnaBase[], muros: Placa[]): Omit<Zapata, "id" | "espesor" | "seccion"> {
  const ext = ladosExteriores(col, todas, muros);
  const k = col.caja;
  const Lx = Math.max(LADO_ZAPATA, k.x1 - k.x0), Ly = Math.max(LADO_ZAPATA, k.y1 - k.y0);
  const enX = ext.izq !== ext.der ? 1 : 0, enY = ext.abajo !== ext.arriba ? 1 : 0;   // un solo lado exterior por dirección
  const x0 = enX && ext.izq ? k.x0 : enX && ext.der ? k.x1 - Lx : col.cx - Lx / 2;
  const y0 = enY && ext.abajo ? k.y0 : enY && ext.arriba ? k.y1 - Ly : col.cy - Ly / 2;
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

/** Piezas de una viga de cimentación, de eje a eje de sus columnas y cortada en las caras de columnas y zapatas. */
export function piezasVigaCimentacion(v: VigaCimentacion, columnas: ColumnaBase[], zapatas: Zapata[]): { poligono: P2[]; largo: number }[] {
  const a = columnas.find((q) => q.c.id === v.colA), b = columnas.find((q) => q.c.id === v.colB);
  if (!a || !b) return [];
  return piezasEntre([a.cx, a.cy], [b.cx, b.cy], v.b, [...columnas.map((q) => q.huella), ...zapatas.map(poligonoCaja)]);
}

// ---------------------------------------------------------------------------------------------------------------------
// Captura de puntos y líneas guía

export type TipoCaptura = "centro" | "esquina" | "medio" | "interseccion" | "extremo";

export interface PuntoCaptura { x: number; y: number; tipo: TipoCaptura; etiqueta: string; columna?: string }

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
    out.push({ x: p.x1, y: p.y1, tipo: "extremo", etiqueta: `Extremo de ${p.label}` }, { x: p.x2, y: p.y2, tipo: "extremo", etiqueta: `Extremo de ${p.label}` });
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
