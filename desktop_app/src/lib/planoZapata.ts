// Plano de una zapata: lo que muestra la vista AUTOCAD del panel «Zapata» y lo que dibujará el generador de AutoCAD,
// primitiva por primitiva (mismas primitivas, capas y alturas de texto que lib/planoMuro.ts). En metros, con el origen en
// la esquina inferior izquierda de la zapata.
//
// Planta con el armado total: cada barra de la parrilla inferior en X e Y (la superior, si la hay, a trazos), las huellas
// de columnas y placas, el armado de cada dirección sobre una de sus barras y las cotas (parciales a las caras y total)
// abajo y a la derecha. Debajo, el corte A-A por el eje del elemento: zapata, columna hasta sobre el piso, N.P.T.,
// parrilla con ganchos solo si ld no alcanza, barras de la otra dirección cortadas, barras de la columna con su pata y
// cotas de h, del relleno y de Df, solado (e = .10, C:H 1:12) y nivel de fondo NFZ. Sin ayudas de vista.
import { pataGancho90 } from "../engine/capacidad";
import { formatoCota } from "./geometria";
import { encadenar } from "./lienzoPlano";
import { diametroCm } from "./piezasMuro";
import type { P2 } from "./piezasTransversales";
import {
  FILA_COTA_PLANO, H_ACERO, H_COTA, SEP_COTA_PLANO, type BarraPlano, type CotaPlano, type PlanoMuro, type TextoPlano, type TrazoPlano,
} from "./planoMuro";
import { NOMBRE_TIPO_ZAPATA } from "../types/cimentacionDTO";
import type { Zapata } from "../store/useCimentacionStore";
import type { ResultadoZapata } from "../types/cimentacionDTO";

/** `dibujo`: contorno unido de una placa en L, T o C (lib/cimentacion.DibujoElemento); sin él, cada pieza por separado. */
export interface ElementoEnZapata { id: string; etiqueta: string; piezas: P2[][]; dibujo?: { rellenos: P2[][]; bordes: [P2, P2][] } }

export interface DatosPlanoZapata {
  z: Zapata;
  r: ResultadoZapata;
  elementos: ElementoEnZapata[];
  /** Relleno sobre la zapata (m) y recubrimiento contra el suelo (cm). */
  hr: number;
  rec: number;
  /** Diámetro de las barras de la columna que se anclan (texto, p. ej. 3/4"); sin él, el de su anclaje en el diseño. */
  dCol?: string;
}

/** Textos y cotas al doble que en las secciones de muro: el detalle de zapata se imprime a 1:50. */
const ESCALA = 2;
const SEP_COTA = SEP_COTA_PLANO * ESCALA, FILA_COTA = FILA_COTA_PLANO * ESCALA;
const REC_COL = 0.06;          // m, eje de la barra de la columna a su cara (4 cm + estribo + db/2)
const ALTO_COLUMNA = 0.40;     // m, columna dibujada sobre el N.P.T.
const SEP_VISTAS = 0.55 * 2;       // m, de las cotas de la planta al título «PLANTA» y de ahí al corte
const SOLADO = 0.10;           // m, solado de concreto pobre bajo la zapata

const extremos = (pz: P2[]) => {
  const xs = pz.map((q) => q[0]), ys = pz.map((q) => q[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as const;
};
const unicos = (vs: number[]) => [...vs].sort((a, b) => a - b).filter((v, i, a) => !i || v - a[i - 1] > 0.005);
/** Posiciones de barras en [a, b] con separación ≤ s (repartidas por igual). */
export function posiciones(a: number, b: number, s: number): number[] {
  const n = Math.max(1, Math.ceil((b - a) / s - 1e-6));
  return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
}
/** Gancho estándar a 90°: 12 db, al menos 0.15 m (E.060 7.1.2). */
/** Pata del gancho (m) de una barra de db (m): la del gancho estándar a 90° (16 db), no menos de 15 cm. */
export const gancho = (db: number) => Math.max(0.15, pataGancho90(db * 100));

export function planoZapata({ z, r, elementos, hr, rec, dCol }: DatosPlanoZapata): PlanoMuro {
  const trazos: TrazoPlano[] = [], barras: BarraPlano[] = [], textos: TextoPlano[] = [], cotas: CotaPlano[] = [];
  const Lx = z.x1 - z.x0, Ly = z.y1 - z.y0, h = z.espesor, rc = rec / 100;
  const loc = (q: P2): P2 => [q[0] - z.x0, q[1] - z.y0];
  const piezas = elementos.flatMap((e) => e.piezas.map((pz) => pz.map(loc)));
  const fx = r.flexion.x, fy = r.flexion.y;
  const dbx = fx.diametro_inf ? diametroCm(fx.diametro_inf) / 100 : 0.016, dby = fy.diametro_inf ? diametroCm(fy.diametro_inf) / 100 : 0.016;
  const linea = (capa: TrazoPlano["capa"], rol: TrazoPlano["rol"], puntos: P2[], segmentado = false, grosor?: number, cerrado = false) =>
    trazos.push({ capa, rol, puntos, cerrado, segmentado, grosor });

  // ------------------------------------------------------------------------------------------------- planta
  // Como la planta de cimentación: zapata en magenta, columnas y placas en amarillo
  linea("zapatas", "contorno", [[0, 0], [Lx, 0], [Lx, Ly], [0, Ly]], false, undefined, true);
  // Cada elemento con su contorno: una placa en L, T o C es una sola polilínea cerrada, sin los rectángulos de sus paños
  elementos.forEach((e) => {
    if (!e.dibujo) { e.piezas.forEach((pz) => linea("columnas_planta", "limite", pz.map(loc), false, undefined, true)); return; }
    encadenar(e.dibujo.bordes.map(([a, b]) => [loc(a), loc(b)] as [P2, P2])).forEach((c) => linea("columnas_planta", "limite", c.puntos, false, undefined, c.cerrado));
  });
  // Parrilla inferior: barras en X (a lo largo de X, repartidas en Y) y en Y; la superior a trazos
  const ysX = fx.s_inf ? posiciones(rc, Ly - rc, fx.s_inf) : [];
  const xsY = fy.s_inf ? posiciones(rc, Lx - rc, fy.s_inf) : [];
  ysX.forEach((y) => linea("acero", "barra", [[rc, y], [Lx - rc, y]], false, dbx));
  xsY.forEach((x) => linea("acero", "barra", [[x, rc], [x, Ly - rc]], false, dby));
  if (fx.diametro_sup && fx.s_sup) posiciones(rc, Ly - rc, fx.s_sup).forEach((y) => linea("acero", "barra", [[rc, y], [Lx - rc, y]], true, diametroCm(fx.diametro_sup!) / 100));
  if (fy.diametro_sup && fy.s_sup) posiciones(rc, Lx - rc, fy.s_sup).forEach((x) => linea("acero", "barra", [[x, rc], [x, Ly - rc]], true, diametroCm(fy.diametro_sup!) / 100));
  // Armado de cada dirección sobre una barra de la cuarta parte (fuera de la columna)
  const sup = (f: typeof fx) => (f.armado_sup ? ` (sup. ${f.armado_sup})` : "");
  if (ysX.length) {
    const y = ysX[Math.max(0, Math.round((ysX.length - 1) / 4))];
    textos.push({ capa: "rotulos", texto: `${fx.armado_inf}${sup(fx)}`, p: [Lx / 2, y + 0.6 * H_ACERO * ESCALA], altura: "acero", alinear: "centro" });
  }
  if (xsY.length) {
    const x = xsY[Math.max(0, Math.round((xsY.length - 1) / 4))];
    textos.push({ capa: "rotulos", texto: `${fy.armado_inf}${sup(fy)}`, p: [x - 0.6 * H_ACERO * ESCALA, Ly / 2], altura: "acero", alinear: "centro", giro: 90 });
  }
  // Corte A-A por el eje del primer elemento
  const yA = piezas.length ? (extremos(piezas[0])[1] + extremos(piezas[0])[3]) / 2 : Ly / 2;
  [[-0.35, -0.08], [Lx + 0.08, Lx + 0.35]].forEach(([a, b], i) => {
    linea("rotulos", "guia", [[a, yA], [b, yA]], false, 0.012);
    textos.push({ capa: "rotulos", texto: "A", p: [i ? b + 0.08 : a - 0.08, yA], altura: "texto", alinear: "centro" });
  });
  // Cotas: parciales a las caras de los elementos y total, abajo y a la derecha
  const cx = unicos([0, Lx, ...piezas.flatMap((pz) => [extremos(pz)[0], extremos(pz)[2]])].filter((v) => v >= -1e-6 && v <= Lx + 1e-6));
  const cy = unicos([0, Ly, ...piezas.flatMap((pz) => [extremos(pz)[1], extremos(pz)[3]])].filter((v) => v >= -1e-6 && v <= Ly + 1e-6));
  const yC = -SEP_COTA, xC = Lx + SEP_COTA;
  const filaX = cx.length > 2 ? 1 : 0, filaY = cy.length > 2 ? 1 : 0;
  if (filaX) cx.slice(0, -1).forEach((x, i) => cotas.push({ vertical: false, a: x, b: cx[i + 1], pos: yC, ref: 0, texto: formatoCota(cx[i + 1] - x), detalle: true }));
  cotas.push({ vertical: false, a: 0, b: Lx, pos: yC - filaX * FILA_COTA, ref: 0, texto: formatoCota(Lx), detalle: true });
  if (filaY) cy.slice(0, -1).forEach((y, i) => cotas.push({ vertical: true, a: y, b: cy[i + 1], pos: xC, ref: Lx, texto: formatoCota(cy[i + 1] - y), detalle: true }));
  cotas.push({ vertical: true, a: 0, b: Ly, pos: xC + filaY * FILA_COTA, ref: Lx, texto: formatoCota(Ly), detalle: true });
  const yPlanta = yC - filaX * FILA_COTA - SEP_VISTAS / 2;
  textos.push({ capa: "titulos", texto: "PLANTA", p: [Lx / 2, yPlanta], altura: "titulo", alinear: "centro" });
  textos.push({ capa: "titulos", texto: `${z.id} - ZAPATA ${NOMBRE_TIPO_ZAPATA[z.tipo].toUpperCase()}`, p: [Lx / 2, Ly + 0.40], altura: "titulo", alinear: "centro" });

  // ------------------------------------------------------------------------------------------------- corte A-A
  const yT = yPlanta - SEP_VISTAS - hr - ALTO_COLUMNA;    // cara superior de la zapata
  const yB = yT - h;
  linea("concreto", "contorno", [[0, yB], [Lx, yB], [Lx, yT], [0, yT]], false, undefined, true);
  const col = piezas.length ? extremos(piezas[0]) : null;
  const yNPT = yT + hr, yCol = yNPT + ALTO_COLUMNA;
  if (col) {
    const [a, , c] = col;
    linea("concreto", "limite", [[a, yT], [a, yCol]]);
    linea("concreto", "limite", [[c, yT], [c, yCol]]);
    // corte de la columna: línea quebrada
    const m = (a + c) / 2, d = 0.04;
    linea("concreto", "simbolo", [[a - 0.05, yCol], [m - d, yCol], [m - d / 2, yCol + d], [m + d / 2, yCol - d], [m + d, yCol], [c + 0.05, yCol]]);
  }
  // N.P.T. a ambos lados de la columna
  const tramosNPT: [number, number][] = col ? [[-0.35, col[0]], [col[2], Lx + 0.35]] : [[-0.35, Lx + 0.35]];
  tramosNPT.forEach(([a, b]) => linea("rotulos", "guia", [[a, yNPT], [b, yNPT]], true));
  textos.push({ capa: "rotulos", texto: "N.P.T.", p: [-0.35, yNPT + 0.05], altura: "texto", alinear: "izq" });
  // Parrilla inferior: barras en X a lo largo, con ganchos si ld no alcanza; barras en Y cortadas
  const yBx = yB + rc + dbx / 2, yBy = yB + rc + dbx + dby / 2;
  const gx = fx.gancho ? gancho(dbx) : 0;
  linea("acero", "barra", gx ? [[rc, yBx + gx], [rc, yBx], [Lx - rc, yBx], [Lx - rc, yBx + gx]] : [[rc, yBx], [Lx - rc, yBx]], false, dbx);
  xsY.forEach((x) => barras.push({ c: [x, yBy], r: Math.max(0.006, dby / 2) }));
  if (fx.diametro_sup && fx.s_sup) {
    const db = diametroCm(fx.diametro_sup) / 100;
    linea("acero", "barra", [[rc, yT - rc - db / 2], [Lx - rc, yT - rc - db / 2]], false, db);
  }
  // Barras de la columna con su pata sobre la parrilla
  if (col) {
    // El diámetro real de la columna del corte (el de su anclaje en la memoria)
    const dc = dCol ?? r.anclaje_columna?.[elementos.find((e) => e.piezas.length)?.id ?? ""]?.diametro ?? Object.values(r.anclaje_columna ?? {})[0]?.diametro ?? '3/4"';
    const dbc = diametroCm(dc) / 100, yApoyo = yBy + dby / 2 + dbc / 2, pata = gancho(dbc);
    [[col[0] + REC_COL, -1], [col[2] - REC_COL, 1]].forEach(([x, s]) =>
      linea("acero", "barra", [[x, yCol - 0.02], [x, yApoyo], [x + s * pata, yApoyo]], false, dbc));
  }
  // Solado bajo la zapata y nivel de fondo NFZ (desde el N.P.T.)
  const ySol = yB - SOLADO;
  linea("concreto", "limite", [[-SOLADO, ySol], [Lx + SOLADO, ySol], [Lx + SOLADO, yB], [-SOLADO, yB]], false, undefined, true);
  const xR = Lx + SEP_COTA + 2 * FILA_COTA + 0.10;
  textos.push({ capa: "rotulos", texto: "SOLADO e=.10 (C:H 1:12)", p: [xR, ySol + 0.02], altura: "texto", alinear: "izq" });
  linea("rotulos", "guia", [[-0.75, yB], [-0.05, yB]]);
  linea("rotulos", "guia", [[-0.40, yB], [-0.45, yB + 0.06], [-0.35, yB + 0.06]], false, undefined, true);
  textos.push({ capa: "rotulos", texto: `NFZ=${formatoCota(-(hr + h))}`, p: [-0.75, yB + 0.10], altura: "texto", alinear: "izq" });
  // Cotas del corte: ancho abajo; h y relleno a la derecha, Df total
  cotas.push({ vertical: false, a: 0, b: Lx, pos: ySol - SEP_COTA, ref: ySol, texto: formatoCota(Lx), detalle: true });
  cotas.push({ vertical: true, a: yB, b: yT, pos: Lx + SEP_COTA, ref: Lx, texto: formatoCota(h), detalle: true });
  if (hr > 0.005) {
    cotas.push({ vertical: true, a: yT, b: yNPT, pos: Lx + SEP_COTA, ref: Lx, texto: formatoCota(hr), detalle: true });
    cotas.push({ vertical: true, a: yB, b: yNPT, pos: Lx + SEP_COTA + FILA_COTA, ref: Lx, texto: formatoCota(hr + h), detalle: true });
  }
  const yTitulo = ySol - SEP_COTA - SEP_VISTAS / 2;
  textos.push({ capa: "titulos", texto: "CORTE A-A", p: [Lx / 2, yTitulo], altura: "titulo", alinear: "centro" });

  const xMax = Lx + SEP_COTA + 2 * FILA_COTA + 2 * H_COTA * ESCALA;
  return { nombre: z.id, trazos, barras, textos, cotas, escala: ESCALA, caja: [-0.8, yTitulo - 0.3, Math.max(xMax + 1.4, Lx + 0.6), Ly + 0.6] };
}
