// Qué corresponde al sistema estructural del proyecto (X e Y): los modos de diseño y los detalles de plano. Es el único
// lugar que lo decide: el selector «Diseño:», el menú de planos y los generadores lo consultan aquí.
// Albañilería confinada (NTE E.070): su modo de diseño, sus planos de muros y el cimiento corrido con sobrecimiento solo
// existen si alguna dirección se declara de albañilería.
import type { ModoDiseno, SistemaEstructural } from "../types/beamDTO";
import type { SistemaColumna } from "../types/columnaDTO";

type Sistemas = { sistema_x: SistemaEstructural; sistema_y: SistemaEstructural };

/** ¿Alguna dirección es de albañilería confinada? */
export const usaAlbanileria = (c: Sistemas): boolean => c.sistema_x === "albanileria" || c.sistema_y === "albanileria";

/** Sistema mixto: albañilería en una dirección y concreto armado (pórticos, dual o muros) en la otra. */
export const sistemaMixto = (c: Sistemas): boolean =>
  usaAlbanileria(c) && [c.sistema_x, c.sistema_y].some((s) => s !== "albanileria" && s !== "no_sismica");

/** Momentos × 1.25 en las vigas peraltadas de la dirección de albañilería: solo en el sistema mixto y si se marcó
 *  (desactivado por defecto). En albañilería pura no existe: las soleras trabajan a tracción con el muro (E.070). */
export const amplificaAlbanileria = (c: Sistemas & { amplificar_albanileria?: boolean }): boolean =>
  sistemaMixto(c) && c.amplificar_albanileria === true;

/** Diámetros sugeridos de las vigas por sistema (criterio de Luis, 2026-12-20); con dos sistemas, los de ambos. */
const DIAMETROS_SISTEMA: Record<SistemaEstructural, string[]> = {
  albanileria: ['1/2"', '5/8"'],
  no_sismica: ['1/2"', '5/8"'],
  porticos: ['1/2"', '5/8"', '3/4"'],
  muros: ['5/8"', '3/4"', '1"'],
};
const ORDEN_DIAMETROS = ['1/2"', '5/8"', '3/4"', '1"'];

export const diametrosVigaPorSistema = (c: Sistemas): { diametros_corridas: string[]; diametros_bastones: string[]; diametros_estribos: string[] } => {
  const usados = new Set([c.sistema_x, c.sistema_y].flatMap((s) => DIAMETROS_SISTEMA[s] ?? DIAMETROS_SISTEMA.porticos));
  const lista = ORDEN_DIAMETROS.filter((d) => usados.has(d));
  return { diametros_corridas: lista, diametros_bastones: [...lista], diametros_estribos: ['3/8"'] };
};

/** Sistema de las columnas en cada dirección: el del proyecto (Parámetros de diseño), uno solo para todo el edificio.
 *  Pórticos → 21.6; muros o dual I, albañilería y sin sismo → 21.4. */
const SISTEMA_COLUMNA: Record<SistemaEstructural, SistemaColumna> = { porticos: "SPE", muros: "SME", albanileria: "SME", no_sismica: "SME" };
export const sistemasColumna = (c: Sistemas): { sistema_x: SistemaColumna; sistema_y: SistemaColumna } =>
  ({ sistema_x: SISTEMA_COLUMNA[c.sistema_x] ?? "SPE", sistema_y: SISTEMA_COLUMNA[c.sistema_y] ?? "SPE" });

/** Nombre corto del sistema de una columna, para los textos. */
export const nombreSistemaColumna = (s: SistemaColumna | "" | undefined): string =>
  s === "SPE" ? "pórticos" : s === "Dual tipo II" ? "dual tipo II" : s === "Dual tipo I" ? "dual tipo I" : s === "SME" ? "muros" : "";

/** R₀ de la E.030 (o NSR-10 Tabla A.3) por sistema; con irregularidades se escribe R = R₀·Ia·Ip. */
const R0_SISTEMA: Record<SistemaEstructural, number> = { porticos: 8, muros: 6, albanileria: 3, no_sismica: 8 };
const R0_SISTEMA_NSR10: Record<SistemaEstructural, number> = { porticos: 7, muros: 5, albanileria: 3, no_sismica: 2.5 };
export const rAutomatico = (s: SistemaEstructural, norma?: string): number =>
  (norma === "nsr10" ? R0_SISTEMA_NSR10[s] : R0_SISTEMA[s]) ?? 5;

/** R de la dirección: el escrito en Parámetros de diseño o el R₀ de su sistema. */
export const rDireccion = (c: Sistemas & { R_x?: number | null; R_y?: number | null }, d: "X" | "Y"): number =>
  (d === "X" ? c.R_x : c.R_y) || rAutomatico(d === "X" ? c.sistema_x : c.sistema_y);

/** Dirección de un muro por su eje en planta. */
export const direccionMuro = (p: { x1: number; y1: number; x2: number; y2: number }): "X" | "Y" =>
  Math.abs(p.x2 - p.x1) >= Math.abs(p.y2 - p.y1) ? "X" : "Y";

type MuroPlanta = { x1: number; y1: number; x2: number; y2: number; material?: string };

/** ¿El muro es de albañilería para el diseño (cimentación, lindero, todo lo que no es color)? Solo si es de ese material
 *  o si su dirección está declarada de albañilería. Nunca depende de la preferencia de vista. */
export const muroDeAlbanileria = (p: MuroPlanta, c: Sistemas): boolean =>
  p.material === "albanileria" || c[direccionMuro(p) === "X" ? "sistema_x" : "sistema_y"] === "albanileria";

/** La regla de diseño lista para filtrar muros. */
export const reglaMuroAlbDiseno = (c: Sistemas) => (p: MuroPlanta): boolean => muroDeAlbanileria(p, c);

/** ¿El muro se pinta como albañilería? La regla de diseño; si ninguna dirección es de albañilería, además lo que se
 *  elija en Ver › Colores («Mostrar los muros como»). Solo para pintar: planta, elevación, 3D y achurado de los planos. */
export const muroComoAlbanileria = (p: MuroPlanta, c: Sistemas, colorArea: "albanileria" | "concreto"): boolean =>
  muroDeAlbanileria(p, c) || (!usaAlbanileria(c) && colorArea === "albanileria");

/** La regla de color lista para los dibujos y los generadores de planos. */
export const reglaMuroAlb = (c: Sistemas, colorArea: "albanileria" | "concreto") =>
  (p: MuroPlanta): boolean => muroComoAlbanileria(p, c, colorArea);

/** ¿El modo de diseño corresponde al sistema? Albañilería solo si alguna dirección lo es. */
export const modoDelSistema = (m: ModoDiseno, c: Sistemas): boolean => m !== "albanileria" || usaAlbanileria(c);

/** Detalle de plano: para todo sistema o solo con albañilería; `disponible`: ya tiene generador. */
export interface DetallePlano { id: string; nombre: string; sistema: "todos" | "albanileria"; disponible: boolean }

export const DETALLES_PLANO: DetallePlano[] = [
  { id: "planta_cimentacion", nombre: "Planta y vigas de cimentación", sistema: "todos", disponible: true },
  { id: "porticos", nombre: "Detalle de acero de pórtico", sistema: "todos", disponible: true },
  { id: "muros_albanileria", nombre: "Muros de albañilería confinada", sistema: "albanileria", disponible: true },
  { id: "cimiento_corrido", nombre: "Cimiento corrido y sobrecimiento", sistema: "albanileria", disponible: true },
  { id: "tabiques", nombre: "Detalle de tabiques", sistema: "albanileria", disponible: false },
];

/** Detalles de plano que corresponden al sistema y ya se pueden generar. */
export const detallesDelSistema = (c: Sistemas): DetallePlano[] =>
  DETALLES_PLANO.filter((d) => d.disponible && (d.sistema === "todos" || usaAlbanileria(c)));
