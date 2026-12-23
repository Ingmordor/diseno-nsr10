// Modelo 3D de una escalera (vista «3D» de su diseñador): el detalle del plano (lib/planoEscalera.ts) extruido a lo
// ancho. X a lo largo del tramo (la x del plano, en espejo si sube hacia la izquierda), Y a lo ancho, Z vertical (la y del
// plano: 0 en el piso de arranque). Concreto, apoyos y piso son los mismos polígonos que dibuja el plano; el acero, sus
// mismas barras: cada longitudinal repetida a su separación a lo ancho y cada punto del corte, una transversal de lado a
// lado. Con dos tramos y el descanso común, el segundo va al lado del primero, en sentido contrario, y el descanso, su
// viga y su acero cubren los dos anchos.
import type { ConfiguracionEscaleras, Escalera, ResultadoEscalera } from "../types/escaleraDTO";
import type { Refuerzo3D } from "./armado3d";
import { ANCHO_ESCALERA, geoEscalera, sincronizado } from "./escalera";
import type { P2 } from "./piezasTransversales";
import { tramoParaModelo, tramoSiguiente, type ContextoEscaleras, type ModeloTramo } from "./planoEscalera";
import type { PlanoMuro } from "./planoMuro";

/** Qué es cada sólido: su color y su material en la vista realista. */
export type TipoSolido = "casco" | "viga" | "losa" | "placa" | "ladrillo" | "ciclopeo" | "piso";

/** Un perfil en el plano XZ (m) extruido a lo ancho, de y0 a y1. */
export interface Solido3D { tipo: TipoSolido; contorno: P2[]; y0: number; y1: number }

export interface Modelo3DEscalera { solidos: Solido3D[]; barras: Refuerzo3D[] }

/** Achurados del plano que son sólidos (el terreno y el afirmado no se levantan). */
const ACHURADO_SOLIDO: Record<string, TipoSolido> = {
  vigaCortada: "viga", losaCortada: "losa", ladrilloCortado: "ladrillo", piedra: "ciclopeo", falsoPiso: "piso",
};
/** Las barras que vienen del otro tramo en el descanso común se corren a lo ancho, como en un traslape. */
const LADO_TRASLAPE = 0.025;

/** Posiciones a lo ancho (m) de barras cada `s` entre y0 e y1, con su recubrimiento, centradas. */
function aLoAncho(y0: number, y1: number, s: number, cubre: number): number[] {
  const a = y0 + cubre, b = y1 - cubre, L = b - a;
  if (L <= 0 || s <= 0) return [(y0 + y1) / 2];
  const n = Math.floor(L / s + 1e-6), off = (L - n * s) / 2;
  return Array.from({ length: n + 1 }, (_, i) => a + off + i * s);
}

/** La polilínea, desde donde cruza x = x0 hacia las x mayores (la parte que queda en el descanso común). */
function desdeX(pts: P2[], x0: number): P2[] {
  const out: P2[] = [];
  pts.forEach((q, i) => {
    const ant = pts[i - 1];
    if (ant && (ant[0] - x0) * (q[0] - x0) < 0) out.push([x0, ant[1] + ((q[1] - ant[1]) * (x0 - ant[0])) / (q[0] - ant[0])]);
    if (q[0] >= x0 - 1e-9) out.push(q);
  });
  return out;
}

const largoPolilinea = (pts: P2[]): number => pts.slice(1).reduce((t, q, i) => t + Math.hypot(q[0] - pts[i][0], q[1] - pts[i][1]), 0);

/** Lo de un tramo dibujado, llevado al modelo con `T` (del plano al plano XZ) sobre el ancho [y0, y1]. `todoAncho`: lo
 *  que está entero en el descanso común va sobre [0, yT]. */
function agregarTramo(m: Modelo3DEscalera, e: Escalera, plano: PlanoMuro, modelo: ModeloTramo, T: (q: P2) => P2, y0: number, y1: number,
  cfg: ConfiguracionEscaleras, enComun: (xs: number[]) => boolean, yT: number): void {
  const rango = (xs: number[]): [number, number] => (enComun(xs) ? [0, yT] : [y0, y1]);
  const solido = (tipo: TipoSolido, pts: P2[]) => {
    if (pts.length < 3) return;
    const [a, b] = rango(pts.map((q) => q[0]));
    m.solidos.push({ tipo, contorno: pts.map(T), y0: a, y1: b });
  };
  solido("casco", modelo.casco);
  (plano.achurados ?? []).forEach((a) => { const tipo = ACHURADO_SOLIDO[a.tipo]; if (tipo) a.contornos.forEach((c) => solido(tipo, c)); });
  modelo.placas.forEach(([x0, z0, x1, z1]) => solido("placa", [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]));
  const rec = cfg.recubrimiento / 100, base = { elemento: "escalera" as const, idElemento: e.id, nombreElemento: e.nombre || e.id, nivel: e.nivel, tipo: "longitudinal" as const, cerrada: false };
  modelo.barras.forEach((b) => {
    const [a, c] = rango(b.puntos.map((q) => q[0])), pts = b.puntos.map(T);
    aLoAncho(a, c, b.s, rec + b.db / 2).forEach((y) => m.barras.push({ ...base, db: b.db, diametro: b.d, puntos: pts.map(([x, z]) => [x, y, z]) }));
  });
  const tr = modelo.transversal;
  if (tr) modelo.transversales.forEach(({ c }) => {
    const [a, b] = rango([c[0]]), [x, z] = T(c);
    m.barras.push({ ...base, db: tr.db, diametro: tr.d, puntos: [[x, a + rec, z], [x, b - rec, z]] });
  });
}

/** Modelo 3D del tramo `e`; si comparte el descanso con otro, el de los dos (como su detalle). */
export function escalera3D(e: Escalera, r: ResultadoEscalera | null, cfg: ConfiguracionEscaleras, ctx?: ContextoEscaleras): Modelo3DEscalera {
  const todos = ctx?.escaleras ?? [], res = (q: Escalera) => (q.id === e.id ? r : ctx?.resultados?.[q.id] ?? null);
  const base = e.sobre ? todos.find((q) => q.id === e.sobre && !q.sobre) ?? null : null;
  const a = base ?? e, sig = base ? e : tramoSiguiente(e, todos), b = sig && a.L2 > 0 ? sig : null;
  const s = a.sentido === -1 ? -1 : 1, ga = geoEscalera({ ...a, sentido: 1 });
  const Wa = a.ancho ?? ANCHO_ESCALERA, Wb = b ? b.ancho ?? ANCHO_ESCALERA : 0, Wt = Wa + Wb;
  const m: Modelo3DEscalera = { solidos: [], barras: [] };
  // Lo que está entero en el descanso común (del arranque del descanso a la viga y más allá) va sobre los dos anchos
  const enComun = (xs: number[]) => !!b && Math.min(...xs) >= ga.sB - 1e-6;
  const ta = tramoParaModelo(a, res(a), cfg);
  agregarTramo(m, a, ta.plano, ta.modelo, ([x, z]) => [s * x, z], 0, Wa, cfg, enComun, Wt);
  if (!b) return m;
  // El segundo, al lado: en espejo desde la cara del apoyo del descanso común y subiendo desde él
  const bb = sincronizado(b, a), tb = tramoParaModelo(bb, res(b), cfg, true);
  agregarTramo(m, b, tb.plano, tb.modelo, ([x, z]) => [s * (ga.sC - x), z + a.H], Wa, Wt, cfg, () => false, Wt);
  // Del primero, lo que cruza al descanso común sigue en él sobre el ancho del segundo (corrido como en un traslape), desde
  // donde el fondo de la rampa llega al del descanso: antes iría fuera del concreto
  const rec = cfg.recubrimiento / 100, T = ([x, z]: P2): P2 => [s * x, z];
  ta.modelo.barras.forEach((q) => {
    if (enComun(q.puntos.map((p) => p[0]))) return;
    const parte = desdeX(q.puntos, ga.kU);
    if (largoPolilinea(parte) < 0.05) return;
    aLoAncho(Wa, Wt, q.s, rec + q.db / 2).forEach((y) => m.barras.push({
      elemento: "escalera", idElemento: a.id, nombreElemento: a.nombre || a.id, nivel: a.nivel, tipo: "longitudinal", cerrada: false,
      db: q.db, diametro: q.d, puntos: parte.map(T).map(([x, z]) => [x, y + LADO_TRASLAPE, z]),
    }));
  });
  m.solidos.push({ tipo: "casco", contorno: ([[ga.sB, a.H - ga.t2], [ga.sC, a.H - ga.t2], [ga.sC, a.H], [ga.sB, a.H]] as P2[]).map(T), y0: Wa, y1: Wt });
  return m;
}
