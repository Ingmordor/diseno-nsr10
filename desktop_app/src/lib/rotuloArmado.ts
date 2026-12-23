// Compositor de los rótulos de armado con sus símbolos: «4□+1◁ Ø3/8": 1@.05; R@.15» (placas y columnas),
// «1□Ø3/8":1@.05,10@.10,RTO.@.20 C/EXT.» (vigas) y «1□Ø6mm: …» (albañilería). La fuente del plano (romans.shx) no
// trae □ ni ◁: se dibujan como trazos del tamaño de la letra, entre textos medidos con su ancho real (lib/fuenteRomans.ts).
// Uno solo para todos los planos; el motor tiene el mismo (motor/cad/rotulo_armado.py), con las mismas medidas.
//
// - Los textos seguidos se unen en uno solo (un «8Ø5/8" + 6Ø1/2"» es un único texto: AutoCAD lo arma sin cortes).
// - Los espacios no se escriben (AutoCAD los quita al inicio y al final de un texto): son separaciones medidas.
// - Junto a un símbolo, la separación es ANTES (texto → símbolo, cubre la inclinación de 15° de la letra) o DESPUES
//   (símbolo → texto), salvo que el texto ya traiga su espacio.
// - Un rótulo sin símbolos sale como un texto con la alineación pedida: AutoCAD lo ubica solo.
import type { P2 } from "./piezasTransversales";
import type { CapaPlano, TextoPlano, TrazoPlano } from "./planoMuro";
import { anchoRomans } from "./fuenteRomans";

export type SimboloRotulo = "estribo" | "grapa";
/** Parte de una línea de rótulo: un texto o un símbolo dibujado (□ estribo cerrado con su gancho, ◁ grapa). */
export type ParteRotulo = string | { simbolo: SimboloRotulo };
export const ESTRIBO: ParteRotulo = { simbolo: "estribo" }, GRAPA: ParteRotulo = { simbolo: "grapa" };

// Medidas en alturas de letra (h, la de las mayúsculas)
const LADO = 0.8;            // □: lado; ◁: alto
const ANCHO_GRAPA = 0.55;    // ◁: ancho
const ANTES = 0.3;           // texto → símbolo: la letra inclinada avanza ~0.27·h arriba
const DESPUES = 0.25;        // símbolo → texto
/** Holgura de la caja de un rótulo: lo que baja «/», «@» y «,» bajo la línea base y la inclinación a la derecha. */
export const BAJO_BASE = 0.3, INCLINACION = 0.15;

export type CajaRotulo = [number, number, number, number];
export interface RotuloCompuesto {
  /** Textos alineados a la izquierda en su línea base (o uno solo con la alineación pedida, si no hay símbolos). */
  textos: { texto: string; p: P2; alinear: "izq" | "centro" | "der" }[];
  simbolos: { puntos: P2[]; cerrado: boolean }[];
  ancho: number;
  /** x0, y0, x1, y1 de todo el rótulo, con lo que baja bajo la línea base y la inclinación. */
  caja: CajaRotulo;
}

type Pieza = { texto: string; x: number } | { simbolo: SimboloRotulo; x: number };

/** Une los textos seguidos. */
function normalizar(partes: ParteRotulo[]): ParteRotulo[] {
  const out: ParteRotulo[] = [];
  partes.forEach((q) => {
    const u = out[out.length - 1];
    if (typeof q === "string" && typeof u === "string") out[out.length - 1] = u + q;
    else if (q !== "") out.push(q);
  });
  return out;
}

/** Piezas de la línea desde x = 0 y su ancho total. */
function disponer(partes: ParteRotulo[], h: number): { piezas: Pieza[]; ancho: number } {
  const ps = normalizar(partes), piezas: Pieza[] = [];
  let x = 0;
  ps.forEach((q, i) => {
    if (typeof q === "string") {
      const [, ini, cuerpo, fin] = /^(\s*)(.*?)(\s*)$/.exec(q) as RegExpExecArray;
      x += anchoRomans(ini, h);
      if (cuerpo) { piezas.push({ texto: cuerpo, x }); x += anchoRomans(cuerpo, h); }
      x += anchoRomans(fin, h);
      return;
    }
    const prev = ps[i - 1], sig = ps[i + 1];
    if (prev !== undefined && !(typeof prev === "string" && /\s$/.test(prev))) x += ANTES * h;
    piezas.push({ simbolo: q.simbolo, x });
    x += (q.simbolo === "estribo" ? LADO : ANCHO_GRAPA) * h;
    if (sig !== undefined && !(typeof sig === "string" && /^\s/.test(sig))) x += DESPUES * h;
  });
  return { piezas, ancho: x };
}

/** Ancho del rótulo de altura de letra h. */
export const anchoRotulo = (partes: ParteRotulo[], h: number): number => disponer(partes, h).ancho;

/** Trazos de un símbolo con su esquina inferior izquierda en (a, y). */
function trazosSimbolo(s: SimboloRotulo, a: number, y: number, h: number): { puntos: P2[]; cerrado: boolean }[] {
  const l = LADO * h;
  if (s === "estribo") return [
    { puntos: [[a, y], [a + l, y], [a + l, y + l], [a, y + l]], cerrado: true },
    { puntos: [[a + 0.2 * l, y + l], [a + 0.6 * l, y + 0.6 * l]], cerrado: false },   // gancho a 135°
  ];
  const g = ANCHO_GRAPA * h;
  return [{ puntos: [[a + g, y], [a, y + l / 2], [a + g, y + l]], cerrado: false }];
}

/** El rótulo con su línea base en y: x es su borde izquierdo, su centro o su borde derecho según `alinear`. */
export function componerRotulo(partes: ParteRotulo[], x: number, y: number, h: number, alinear: "izq" | "centro" | "der" = "izq"): RotuloCompuesto {
  const { piezas, ancho } = disponer(partes, h);
  const x0 = alinear === "centro" ? x - ancho / 2 : alinear === "der" ? x - ancho : x;
  const caja: CajaRotulo = [x0, y - BAJO_BASE * h, x0 + ancho + INCLINACION * h, y + h];
  const textos: RotuloCompuesto["textos"] = [], simbolos: RotuloCompuesto["simbolos"] = [];
  const unico = piezas.length === 1 && "texto" in piezas[0] && piezas[0].x < 1e-9 && Math.abs(anchoRomans(piezas[0].texto, h) - ancho) < 1e-9;
  if (unico) {
    const t = (piezas[0] as { texto: string }).texto;
    textos.push(alinear === "centro" ? { texto: t, p: [x, y + h / 2], alinear } : { texto: t, p: [x, y], alinear });
    return { textos, simbolos, ancho, caja };
  }
  piezas.forEach((q) => {
    if ("texto" in q) textos.push({ texto: q.texto, p: [x0 + q.x, y], alinear: "izq" });
    else simbolos.push(...trazosSimbolo(q.simbolo, x0 + q.x, y, h));
  });
  return { textos, simbolos, ancho, caja };
}

/** Escribe el rótulo en un plano de primitivas (textos en la altura «acero», que a la escala del plano debe medir h;
 *  símbolos en la capa del texto). Devuelve el rótulo compuesto (su caja, para acomodar lo demás). */
export function rotuloEnPlano(pl: { textos: TextoPlano[]; trazos: TrazoPlano[] }, partes: ParteRotulo[], x: number, y: number, h: number,
  alinear: "izq" | "centro" | "der" = "izq", capa: CapaPlano = "rotulos"): RotuloCompuesto {
  const r = componerRotulo(partes, x, y, h, alinear);
  r.textos.forEach((t) => pl.textos.push({ capa, texto: t.texto, p: t.p, altura: "acero", alinear: t.alinear }));
  r.simbolos.forEach((s) => pl.trazos.push({ capa, rol: "simbolo", puntos: s.puntos, cerrado: s.cerrado, segmentado: false }));
  return r;
}

/** El mismo rótulo como un solo texto para las vistas de pantalla y las memorias: «1□Ø3/8":1@.05,8@.10,rto@.25 c/ext.»,
 *  «3□+1◁Ø3/8":1@.05,…». Cada vista decide si va en una o dos líneas; el formato es el del plano. */
export const textoRotuloEstribos = (nEstribos: number, nGrapas: number, resto: string): string =>
  `${nEstribos}□${nGrapas ? `+${nGrapas}◁` : ""}${resto}`;

/** «3□+2◁» y lo que sigue: estribos cerrados y grapas de un juego (sin grapas, solo «3□»). */
export const partesEstribos = (nEstribos: number, nGrapas: number, resto: string): ParteRotulo[] =>
  [`${nEstribos}`, ESTRIBO, ...(nGrapas ? [`+${nGrapas}`, GRAPA] : []), resto];
