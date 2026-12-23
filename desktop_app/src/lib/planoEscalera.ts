// Detalle de un tramo de escalera, primitiva por primitiva (las de lib/planoMuro.ts) y a 1:25: lo que muestra la vista
// «Plano» del panel de escaleras y lo que se dibuja en AutoCAD (motor: cad/autocad_cimentacion_engine.py, tipo «escaleras»).
//
// - Casco: descansos (con su espesor y su sobreespesor si es partido), pasos, garganta y dado (lib/escalera.ts), con su
//   apoyo en cada extremo: cimiento corrido (muñón, cimiento ciclópeo con sus vuelos, piso y terreno, con NPT y NFC), muro
//   de albañilería, viga con su losa, dentro de un muro o invertida, losa, placa, o junta con una placa y el tabique que lo apoya.
// - Armado, barra por barra como los planos de detalle de referencia (docs/escaleras/ESCALERAS_NOTAS.md):
//   · El principal va por el fondo y el superior por la línea de los pasos. Donde el quiebre deja la cara en tracción
//     hacia adentro las barras no doblan: se cruzan y cada una se ancla en la otra cara.
//   · El descanso superior lleva su propio acero de abajo, que cruza hacia la rampa; en el inferior sigue el principal.
//   · Descanso partido: su losa va armada aparte, cerrada por las patas de sus barras, y las dos capas de la rampa entran en
//     ella. Con dado, las de la rampa bajan por él y las del descanso suben.
//   · En un apoyo las dos capas terminan con pata; en una losa entran su anclaje; en el arranque bajan al cimiento.
//   · Con bastones, el de arriba de cada extremo y el acero del descanso que cruza llegan juntos a hipotenusa / 3.5.
// - Rótulos con guía (una flecha por capa y un círculo en cada barra transversal que nombran), cotas y título debajo.
// - Dos tramos con el descanso común en un solo detalle («tramos típicos»): el que sale del descanso de otro se dibuja
//   sobre él, en sentido contrario; del descanso común dibuja solo sus barras que entran en él con su anclaje.
// Sin resultado del motor se dibuja solo el casco. En metros, subiendo hacia la derecha; `sentido` = −1 lo refleja.
// Todo acomodo de textos usa su ancho real en AutoCAD (lib/fuenteRomans.ts).
import { diamBarra } from "../engine/aceros";
import type { ConfiguracionEscaleras, Escalera, MallaEscalera, ResultadoEscalera } from "../types/escaleraDTO";
import { geoEscalera, sincronizado, superiorDe } from "./escalera";
import { anchoRomans } from "./fuenteRomans";
import { formatoCota } from "./geometria";
import { cajaDe, enFilas, lienzo, nivel, rect, roturaVertical, trasladar, type CajaPlano, type Lienzo } from "./lienzoPlano";
import { FALSO_PISO, JUNTA, pisoTerreno, roturaMuro } from "./planoAlbanileria";
import type { P2 } from "./piezasTransversales";
import { R_BARRA_MIN, lineaCotaAlineada, type CapaPlano, type CotaPlano, type PlanoMuro } from "./planoMuro";

const HILADA = 0.10, HILADAS = 3;         // ladrillo del muro de apoyo, cortado arriba y abajo del descanso
const REC_EXTREMO = 0.04;                 // m, de la punta de una barra a la cara del concreto
const CRUCE = 0.022;                      // m, entre la capa de una cara y la barra que llega cruzada desde la otra
const PATA_SUP = 0.04, PATA_INF = 0.08;   // m, x de las patas verticales en el muñón de arranque
const VUELO = 0.60, BANDA_FONDO = 0.15;   // m, piso a cada lado del arranque y terreno bajo el cimiento (como los cortes)
const LOSA_VISTA = 0.25;                  // m de losa más allá de la última barra
const JUNTA_PLACA = 0.025;                // m, junta entre el descanso y la placa
const ALTO_PLACA = 0.40;                  // m de placa sobre y bajo el descanso
const R_MARCA = 0.022;                    // m, círculo que señala una barra transversal
const GANCHOS = 0.015;                   // m, entre las patas de las dos capas en un apoyo
const SEP_ROTULO = 0.09;                  // m, paso con que un rótulo se aleja si choca
const SEP_CADENA = 0.12;                  // m, de lo más alto del detalle a la cadena de cotas (= L.SEP)

/** 0.25, 0.175: dos decimales, tres si hacen falta. */
const dec = (v: number): string => (Math.abs(v * 100 - Math.round(v * 100)) > 1e-6 ? v.toFixed(3) : v.toFixed(2));
const mas = (a: P2, b: P2, k = 1): P2 => [a[0] + k * b[0], a[1] + k * b[1]];
const largo = (a: P2, b: P2): number => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** La polilínea, cortada donde sale de [xmin, xmax] (se conserva el primer tramo que queda dentro). */
function recortarX(pts: P2[], xmin: number, xmax: number): P2[] {
  const out: P2[] = [], dentro = (q: P2) => q[0] >= xmin - 1e-9 && q[0] <= xmax + 1e-9;
  const corte = (a: P2, b: P2, x: number): P2 => [x, a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])];
  for (let i = 0; i < pts.length; i++) {
    const q = pts[i], ant = pts[i - 1];
    if (dentro(q)) {
      if (ant && !dentro(ant) && !out.length) out.push(corte(ant, q, ant[0] < xmin ? xmin : xmax));
      out.push(q);
    } else if (ant && dentro(ant)) { out.push(corte(ant, q, q[0] < xmin ? xmin : xmax)); break; }
  }
  return out;
}

/** Puntos a lo largo de a→b cada `s` m, centrados en el tramo. */
function repartir(a: P2, b: P2, s: number): P2[] {
  const len = largo(a, b);
  if (len < 0.03 || s <= 0) return [];
  const n = Math.floor(len / s + 1e-6), off = (len - n * s) / 2, u: P2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  return Array.from({ length: n + 1 }, (_, i) => mas(a, u, off + i * s));
}

const cruzan = (a: CajaPlano, b: CajaPlano): boolean => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** Línea quebrada de rotura horizontal (una placa cortada). */
function roturaH(L: Lienzo, capa: CapaPlano, x0: number, x1: number, y: number): void {
  const m = (x0 + x1) / 2, d = Math.min(0.04, (x1 - x0) / 2);
  L.linea(capa, "simbolo", [[x0 - 0.05, y], [m - d, y], [m - d / 2, y + d], [m + d / 2, y - d], [m + d, y], [x1 + 0.05, y]]);
}

/** El plano reflejado (el tramo sube hacia la izquierda): geometría y cotas en espejo, textos legibles. */
function espejar(p: PlanoMuro): PlanoMuro {
  const m = (q: P2): P2 => [-q[0], q[1]];
  const q: PlanoMuro = {
    ...p,
    trazos: p.trazos.map((t) => ({ ...t, puntos: t.puntos.map(m) })),
    barras: p.barras.map((b) => ({ ...b, c: m(b.c) })),
    textos: p.textos.map((t) => ({ ...t, p: m(t.p), alinear: t.giro || t.alinear === "centro" ? t.alinear : t.alinear === "izq" ? "der" : "izq" })),
    cotas: p.cotas.map((c): CotaPlano => (c.p1 && c.p2 ? { ...c, p1: m(c.p1), p2: m(c.p2), sep: -(c.sep ?? 0), ...(c.tp ? { tp: m(c.tp) } : {}) }
      : c.vertical ? { ...c, pos: -c.pos, ref: -c.ref } : { ...c, a: -c.b, b: -c.a })),
    achurados: p.achurados?.map((a) => ({ ...a, contornos: a.contornos.map((c) => c.map(m)) })),
  };
  return { ...q, caja: cajaDe(q, 0.3) };
}

/** Cómo se dibuja un tramo dentro de un detalle de dos tramos. */
interface OpcionesTramo {
  /** Su descanso inferior es el de otro tramo: no se dibuja ni se acota; sus barras entran en él con su anclaje. */
  compartido?: boolean;
  /** Distancia de la cara del apoyo del descanso común a su borde exterior (donde ya acota el otro tramo). */
  ladoComun?: number;
  /** Sin título, sin la cadena de cotas de arriba (la pone el detalle) y sin espejo. */
  parte?: boolean;
  /** El paso y el contrapaso se acotan en los primeros pasos (arriba queda el otro tramo). */
  cotasAbajo?: boolean;
  /** Sin la cadena de cotas de arriba (la pone el detalle de dos tramos). */
  sinCadena?: boolean;
  /** Lo que sus rótulos no pueden pisar (el otro tramo). */
  obstaculos?: CajaPlano[];
}

/** Parte del tramo donde va una barra: la rampa (y lo que sigue de ella) o solo uno de sus descansos. */
export type ZonaBarra = "rampa" | "d1" | "d2";

/** Lo que el 3D toma del detalle (lib/escalera3d.ts), en las coordenadas del plano sin espejo: cada barra longitudinal con su
 *  separación, cada barra transversal (un punto del corte) y las placas, que el plano dibuja solo con líneas. */
export interface ModeloTramo {
  barras: { puntos: P2[]; d: string; db: number; s: number; zona: ZonaBarra }[];
  transversales: { c: P2; zona: ZonaBarra | "dado" }[];
  transversal: { d: string; db: number } | null;
  placas: [number, number, number, number][];
  casco: P2[];
}

/** Cadena de cotas de arriba de un tramo: sus x y los tramos de ella que se editan en el dibujo (descansos y apoyos). */
interface Cadena { xs: number[]; campos: { a: number; b: number; clave: string }[] }

/** Un tramo dibujado, con su cadena de cotas de arriba y lo que lleva el 3D. */
interface TramoDibujado { plano: PlanoMuro; cadena: Cadena; modelo: ModeloTramo }

function dibujarTramo(e: Escalera, r: ResultadoEscalera | null, cfg: ConfiguracionEscaleras, op: OpcionesTramo = {}): TramoDibujado {
  const L = lienzo(`Escalera ${e.id}`, 1), HT = L.HT, comun = !!op.compartido;
  // Cotas de detalle que se editan en el dibujo (descansos, apoyos, cimiento, NPT): «tramo|dato». Lo que interviene en el
  // armado o en la rampa (paso, contrapaso, garganta, anclajes, patas) se cambia en el panel
  const clave = (campo: string) => `${e.id}|${campo}`;
  const editable = (campo: string, f: () => void) => {
    const n = L.p.cotas.length;
    f();
    L.p.cotas.slice(n).forEach((c) => { c.edita = { clave: clave(campo), valor: Math.abs(c.b - c.a) }; });
  };
  const textoEditable = (campo: string, valor: number) => { const t = L.p.textos[L.p.textos.length - 1]; if (t) t.edita = { clave: clave(campo), valor }; };
  const g = geoEscalera(e);
  const { cp, tan, cos, sin, sA, sB, sC, nr, z0, t1, t2, lp1, lp2, kU, xD, fondo } = g, { t, H, p } = e;
  const aI = e.apoyo_inf, aS = e.apoyo_sup, u: P2 = [cos, sin];
  const cimiento = aI.tipo === "cimiento" && e.L1 <= 0, dado = g.partido && e.quiebre === "dado", suelto = g.partido && !dado;
  const ac = e.acabado ?? 0;

  // ------------------------------------------------------------------------------------------------- armado
  const mI = r?.inferior?.malla, mS = r?.superior?.malla, mT = r?.transversal?.malla, mD = r?.descanso?.malla ?? mS;
  // Descanso de otro espesor que la garganta: su propio acero de arriba, desde el apoyo, empalmado con el de la rampa
  const mDS = r?.descanso_sup?.malla, p1 = !!(mDS && r?.descanso_sup?.inf && !comun), p2 = !!(mDS && r?.descanso_sup?.sup);
  const hay = !!r && !r.error && !!mI && !!mS && !!mD;
  const modelo: ModeloTramo = { barras: [], transversales: [], transversal: null, placas: [], casco: [] };
  const db = (q: { d: string } | null | undefined, otro: number) => (q ? diamBarra(q.d) / 100 : otro);
  const dbI = db(mI, 0.0127), dbS = db(mS, 0.0095), dbD = db(mD, 0.0095), dbT = db(mT, 0.0095), dbDS = db(mDS, dbS);
  const mS1 = p1 ? mDS : mS, dbS1 = p1 ? dbDS : dbS;      // el de arriba del descanso inferior
  const rec = cfg.recubrimiento / 100, ci = rec + dbI / 2, cs = rec + dbS / 2, cd = rec + dbD / 2;
  const LaI = r?.anclaje?.inf ?? 0.45, LaS = r?.anclaje?.sup ?? 0.35, LaD = mD?.d === mI?.d ? LaI : LaS, Lb = r?.anclaje?.baston ?? 0.6;
  // Capas de la rampa (`adentro`: hacia el interior de la losa) y la x donde cada una llega a un nivel
  const yI = (x: number) => z0 + (x - sA) * tan;                         // línea de los vértices interiores de los pasos
  const FB = (x: number, adentro = 0) => yI(x) - (t - ci - adentro) / cos;
  const FT = (x: number, adentro = 0) => yI(x) - (cs + adentro) / cos;
  const xFB = (y: number, adentro = 0) => sA + (y - z0 + (t - ci - adentro) / cos) / tan;
  const xFT = (y: number, adentro = 0) => sA + (y - z0 + (cs + adentro) / cos) / tan;
  // Extremos: las barras entran rectas en una losa (su anclaje) o terminan dentro del apoyo con su pata
  const recto = (a: typeof aI) => a.tipo === "losa" || (a.tipo === "viga" && a.e > 0);
  const entra = (a: typeof aI) => (a.tipo === "viga" || a.tipo === "muro" || a.tipo === "placa" ? a.b : 0);
  const rectoInf = recto(aI), rectoSup = recto(aS);
  const caraInf = cimiento ? 0 : -entra(aI), finSup = e.L2 > 0 ? sC : sB, caraSup = finSup + entra(aS);
  const espInf = e.L1 > 0 ? t1 : aI.tipo === "losa" ? aI.h : aI.e > 0 ? aI.e : t;      // donde corren las barras horizontales de abajo
  const xIni = (La: number) => (rectoInf ? caraInf - La : caraInf + REC_EXTREMO), xFin = (La: number) => (rectoSup ? caraSup + La : caraSup - REC_EXTREMO);
  const yBi = -espInf + (g.partido ? cd : ci), yCruce = yBi + CRUCE, yB2 = H - t2 + cd, yPata = -(r?.anclaje?.pata ?? Math.max(g.hs - 0.05, 0.30));
  const x1 = xFB(yBi), x2 = xFB(H - cs - CRUCE), x6 = xFT(H - cs);
  // Bastones: se miden desde la nariz del primer y del último paso, en perpendicular a la rampa
  const nariz = cp * sin * cos, xa = sA + nariz + Lb * cos, xb = sB + nariz - Lb * cos, bastones = superiorDe(e, cfg) === "bastones" && xb - xa > 0.10;
  let xMinBarra = 0, xMaxBarra = finSup;
  const bajoFondo: [number, number][] = [];   // tramos de x con una cota de anclaje bajo el fondo de la rampa
  const cotasAnclaje: (() => void)[] = [];
  const pisoSup = H + (lp2 ? cp : 0) + (rectoSup ? ac : 0);      // sobre el descanso superior o la losa de llegada
  const obstaculos: CajaPlano[] = [];         // lo que un rótulo no puede pisar, además de cotas y otros rótulos
  // Barras transversales de cada capa de la rampa y de cada descanso (para los círculos de los rótulos)
  let rampaArriba: P2[] = [], rampaAbajo: P2[] = [], d1Arriba: P2[] = [], d1Abajo: P2[] = [], d2Arriba: P2[] = [], d2Abajo: P2[] = [];
  if (hay) {
    const barra = (pts: P2[], d: number, m: MallaEscalera | null | undefined, zona: ZonaBarra) => {
      const q = pts.filter((a, i) => !i || largo(a, pts[i - 1]) > 1e-6);
      if (q.length < 2) return;
      L.linea("acero", "barra", q, { grosor: d });
      if (m) modelo.barras.push({ puntos: q, d: m.d, db: d, s: m.s, zona });
      xMinBarra = Math.min(xMinBarra, ...q.map((a) => a[0])); xMaxBarra = Math.max(xMaxBarra, ...q.map((a) => a[0]));
    };
    // Patas de las dos capas en un apoyo: la de abajo sube y la de arriba baja, una junto a la otra
    const pataIzq = (yB: number, yT: number, abajo: boolean): P2[] => (rectoInf ? [] : abajo ? [[xIni(0), yT - 0.012]] : [[xIni(0) + GANCHOS, yB + 0.012]]);
    const pataDer = (yB: number, yT: number, abajo: boolean): P2[] => (rectoSup ? [] : abajo ? [[xFin(0), yT - 0.012]] : [[xFin(0) - GANCHOS, yB + 0.012]]);
    const iniAbajo: P2 = [xIni(g.partido ? LaD : LaI), yBi], iniArriba: P2 = [rectoInf ? caraInf - LaS : xIni(0) + GANCHOS, -cs];
    const xTope = rectoSup ? Infinity : xFin(0);

    // ---- Principal de la rampa: desde abajo, por el fondo, y sin doblar en el quiebre de arriba hasta la otra cara
    const xc = sA + Math.max(cs + 0.07, (xD - sA) / 2), yc = yCruce + (suelto ? 0.012 : 0);      // dado: baja por su centro
    const limite = rectoInf ? -Infinity : xIni(0) + 0.03;
    const arranqueI: P2[] = cimiento ? [[PATA_INF, yPata], [PATA_INF, FB(PATA_INF)]]
      : dado ? [[xD - ci, yc], [xc, yc], [xc, FB(xc)]]
      : suelto ? [[Math.max(xFB(yc) - LaI, limite), yc], [xFB(yc), yc]]
      : comun ? [[x1 - LaI, yBi], [x1, yBi]]                     // entra en el descanso común su anclaje
      : [...pataIzq(yBi, -cs, true), iniAbajo, [x1, yBi]];
    barra(recortarX([...arranqueI, [x2, H - cs - CRUCE], [x2 + LaI, H - cs - CRUCE]], -Infinity, xTope), dbI, mI, "rampa");
    const xCruce = Math.min(x2 + LaI, xTope);
    if (xCruce - x2 > 0.05) cotasAnclaje.push(() => L.p.cotas.push({ vertical: false, a: x2, b: xCruce, pos: pisoSup + L.SEP, ref: pisoSup, texto: formatoCota(xCruce - x2), arriba: true, detalle: true }));

    // ---- Superior de la rampa: se ancla en la cara de abajo del arranque y sigue por arriba del descanso o entra en la losa
    const x5 = xFT(yCruce), xAncla = Math.max((dado ? sA + cs : x5) - LaS, limite);
    const arranqueS: P2[] = cimiento ? [[PATA_SUP, yPata], [PATA_SUP, FT(PATA_SUP)]]
      : dado ? [[Math.max(sA + cs - LaS, limite), yCruce], [sA + cs, yCruce], [sA + cs, FT(sA + cs)]]
      : [[xAncla, yCruce], [x5, yCruce]];
    const hastaApoyo: P2[] = [[rectoSup ? caraSup + LaS : xFin(0) - GANCHOS, H - cs], ...pataDer(yB2, H - cs, false)];
    const llegadaS: P2[] = [[x6, H - cs], ...(e.L2 > 0 ? (p2 ? [] : hastaApoyo) : [[Math.min(x6 + LaS, xTope), H - cs] as P2])];
    if (bastones) { barra([...arranqueS, [xa, FT(xa)]], dbS, mS, "rampa"); barra([[xb, FT(xb)], ...llegadaS], dbS, mS, "rampa"); } else barra([...arranqueS, ...llegadaS], dbS, mS, "rampa");
    if (p2) {
      // El del descanso superior baja por la rampa su empalme con el de la rampa (en la misma capa, una junto a otra)
      const ini = mas([x6, H - cs], u, -LaS);
      barra([ini, [x6, H - cs], ...hastaApoyo], dbDS, mDS, "d2");
      cotasAnclaje.push(() => L.cotaAlineada(ini, [x6, H - cs], cs + cp * cos + L.SEP));
    }
    const bajoInf = -Math.max(espInf, aI.tipo === "viga" && !comun ? aI.h : 0);      // en el descanso común no hay viga debajo
    if (!cimiento) {
      const a0 = arranqueS[0][0], a1 = arranqueS[1][0], yC = bajoInf - L.SEP - (comun ? L.FILA : 0);
      if (a1 - a0 > 0.05) cotasAnclaje.push(() => L.cota(false, a0, a1, yC, bajoInf));
      if (rectoInf && !g.partido) cotasAnclaje.push(() => L.cota(false, xIni(LaI), caraInf, yC - L.FILA, bajoInf));   // la inferior en la losa de arranque
    } else if (g.m >= 0.30) {
      const y0 = FB(PATA_INF);
      cotasAnclaje.push(() => L.cota(true, yPata, y0, PATA_INF + 0.07, PATA_INF, formatoCota(Math.round((y0 - yPata) * 100) / 100)));
    }
    if (bastones) {
      const desde = (x: number): P2 => [x, FT(x)], sep = cs + cp * cos + L.SEP;
      cotasAnclaje.push(() => L.cotaAlineada(desde(sA + nariz), desde(xa), sep), () => L.cotaAlineada(desde(xb), desde(sB + nariz), sep));
    }

    // ---- Descanso inferior
    if (e.L1 > 0) {
      if (suelto) {
        // Losa aparte, cerrada por las patas de sus barras
        const xf = xD - REC_EXTREMO;
        barra([...pataIzq(yBi, -cs, true), iniAbajo, [xf, yBi], [xf, -cs - 0.012]], dbD, mD, "d1");
        barra([...pataIzq(yBi, -cs, false), iniArriba, [xf - GANCHOS, -cs], [xf - GANCHOS, yBi + 0.012]], dbS1, mS1, "d1");
      } else if (dado) {
        // Las dos suben por la cara exterior del dado; la de abajo sigue por la capa superior de la rampa
        const xv = xD - cd, yv = FT(xv, CRUCE), fin = mas([xv, yv], u, LaD), xw = xv - 0.03;
        barra([...pataIzq(yBi, -cs, true), iniAbajo, [xv, yBi], [xv, yv], fin], dbD, mD, "d1");
        barra([...pataIzq(yBi, -cs, false), iniArriba, [xw, -cs], [xw, Math.max(-cs + 0.10, Math.min(-cs + LaS, FB(xw, CRUCE)))]], dbS1, mS1, "d1");
        cotasAnclaje.push(() => L.cotaAlineada([xv, yv], fin, -(t - cs - CRUCE + L.SEP)));
        bajoFondo.push([xv, fin[0]]);
      } else {
        // La de arriba cruza hasta el fondo de la rampa y sube por él su anclaje
        const x4 = xFB(-cs, CRUCE), fin = mas([x4, -cs], u, LaS);
        barra(comun ? [[x4 - LaS, -cs], [x4, -cs], fin] : [...pataIzq(yBi, -cs, false), iniArriba, [x4, -cs], fin], comun ? dbS : dbS1, comun ? mS : mS1, comun ? "rampa" : "d1");
        bajoFondo.push([x4, fin[0]]);
        cotasAnclaje.push(() => L.cotaAlineada([x4, -cs], fin, -(ci + CRUCE + L.SEP)));
        if (comun) cotasAnclaje.push(() => L.cota(false, x1 - LaI, x1, -t1 - L.SEP, -t1));   // la de abajo en el descanso común
      }
    }
    // ---- Descanso superior: su acero de abajo cruza hasta la capa de arriba de la rampa y baja por ella
    if (e.L2 > 0) {
      const x3 = Math.max(xFT(yB2, CRUCE), sB + 0.04), xr = xFin(LaD);
      const fin: P2 = bastones ? [xb, FT(xb, CRUCE)] : mas([x3, yB2], u, -LaD);
      if (xr > x3 + 0.05) {
        barra([...pataDer(yB2, H - cs, true), [xr, yB2], [x3, yB2], fin], dbD, mD, "d2");
        if (!bastones) {
          const otraFila = bajoFondo.some(([a, b]) => fin[0] < b + 0.05 && x3 > a - 0.05) ? L.FILA : 0;
          cotasAnclaje.push(() => L.cotaAlineada([x3, yB2], fin, t - cs - CRUCE + L.SEP + otraFila));
          bajoFondo.push([fin[0], x3]);
        }
      }
    }
    // ---- Transversal: en cada capa, por dentro de las longitudinales
    if (mT) {
      const oi = dbI / 2 + dbT / 2, od = dbD / 2 + dbT / 2, os = dbS / 2 + dbT / 2, st = mT.s, rT = Math.max(R_BARRA_MIN, dbT / 2);
      const xb0 = cimiento ? PATA_INF + 0.10 : dado ? xD + 0.03 : suelto ? xFB(0.04) : x1 + 0.03, xb1 = e.L2 > 0 ? kU - 0.03 : sB;
      const xt0 = cimiento ? PATA_SUP + 0.10 : sA + 0.05, xt1 = e.L2 > 0 ? x6 - 0.03 : sB;
      const arriba = (a: number, b: number) => repartir([a, FT(a, os)], [b, FT(b, os)], st), otros: P2[] = [];
      rampaAbajo = repartir([xb0, FB(xb0, oi)], [xb1, FB(xb1, oi)], st);
      rampaArriba = bastones ? [...arriba(xt0, xa - 0.02), ...arriba(xb + 0.02, xt1)] : arriba(xt0, xt1);
      const h1 = g.xE1 + (aI.tipo === "muro" ? 0.07 : 0.06), h2 = g.xE2 - (aS.tipo === "muro" ? 0.07 : 0.06);
      if (e.L1 > 0 && !comun) {
        const fin = suelto ? xD - 0.07 : dado ? xD - cd - od : 0, yA = yBi + (g.partido ? od : oi);
        d1Abajo = repartir([h1, yA], [fin || x1 - 0.03, yA], st);
        d1Arriba = repartir([h1, -cs - os], [suelto ? fin : sA - 0.03, -cs - os], st);
        if (dado) otros.push(...repartir([sA + cs + os, 0.03], [sA + cs + os, FT(sA + cs) - 0.03], st), ...repartir([xD - cd - od, 0.03], [xD - cd - od, fondo(xD) - 0.02], st));
      }
      if (e.L2 > 0) { d2Abajo = repartir([kU + 0.03, yB2 + od], [h2, yB2 + od], st); d2Arriba = repartir([x6 + 0.03, H - cs - os], [h2, H - cs - os], st); }
      [...rampaAbajo, ...rampaArriba, ...d1Arriba, ...d1Abajo, ...d2Arriba, ...d2Abajo, ...otros].forEach((c) => L.barra(c, rT));
      modelo.transversal = { d: mT.d, db: dbT };
      ([[rampaAbajo, "rampa"], [rampaArriba, "rampa"], [d1Arriba, "d1"], [d1Abajo, "d1"], [d2Arriba, "d2"], [d2Abajo, "d2"], [otros, "dado"]] as const)
        .forEach(([cs3, zona]) => cs3.forEach((c) => modelo.transversales.push({ c, zona })));
    }
  }

  // ------------------------------------------------------------------------------------------------- casco y apoyos
  // Con el descanso común, el casco empieza en su primer contrapaso: el descanso lo dibuja el otro tramo
  if (comun) {
    const k0 = g.contorno.findIndex((q) => q[0] > g.xE1 + 1e-6), kF = g.contorno.findIndex((q, i) => i > k0 && Math.abs(q[1] + t1) < 1e-6 && q[0] <= g.kL + 1e-6);
    L.linea("concreto", "contorno", [[sA, 0], ...g.contorno.slice(k0, kF + 1)]);
    modelo.casco = [[sA, 0], ...g.contorno.slice(k0, kF + 1)];
  } else { L.linea("concreto", "contorno", g.contorno, { cerrado: true }); modelo.casco = g.contorno; }
  // Descanso partido: el nivel de la losa bajo el sobreespesor, a trazos, y su rótulo
  const partido = (x0: number, x1p: number, yT: number, lado: 1 | -1) => {
    L.linea("concreto", "limite", [[x0, yT], [x1p, yT]], { segmentado: true });
    const w = anchoRomans("DESCANSO PARTIDO", HT), xp = lado < 0 ? x0 + 0.10 : x0 + 0.06, yTx = yT + cp + 0.50, xt = xp - 0.12;
    L.linea("rotulos", "guia", [[xp, yT + cp * 0.6], [xt, yTx - 0.03]]);
    L.texto("rotulos", "DESCANSO PARTIDO", [xt, yTx], "der");
    L.texto("rotulos", "(Sobreespesor)", [xt, yTx - 1.6 * HT], "der");
    obstaculos.push([x0, yT, x1p, yT + cp + 0.02], [xt - w - 0.03, yTx - 2 * HT, xt + 0.03, yTx + 1.3 * HT]);
  };
  if (lp1 && !comun) partido(sA - lp1, sA, 0, 1);
  if (lp2) partido(sC - lp2, sC, H, -1);

  /** Ladrillo cortado de x0 a x1m: hiladas sobre `arriba` y bajo `abajo` (sin una de las dos, solo el otro lado). */
  const ladrillo = (x0: number, x1m: number, arriba: number | null, abajo: number | null) => {
    ([[arriba, 1], [abajo, -1]] as const).forEach(([y, s]) => {
      if (y === null) return;
      for (let k = 0; k < HILADAS; k++) {
        const ya = y + s * (k * HILADA + JUNTA), yb = y + s * (k + 1) * HILADA, q = rect(x0, Math.min(ya, yb), x1m, Math.max(ya, yb));
        L.linea("albanileria", "limite", q, { cerrado: true });
        L.achurar("ladrilloCortado", [q]);
      }
      const yf = y + s * HILADAS * HILADA;
      [x0, x1m].forEach((x) => L.linea("albanileria", "limite", [[x, yf], [x, yf + s * 0.05]]));
      roturaMuro(L, x0, x1m, yf + s * 0.05);
      obstaculos.push([x0 - 0.06, Math.min(y, yf + s * 0.10), x1m + 0.06, Math.max(y, yf + s * 0.10)]);
    });
  };
  const placa = (cara: number, lado: 1 | -1, yT: number, esp: number, b: number, junta: number) => {
    const x0 = cara + lado * junta, x1p = x0 + lado * b, y0 = yT - esp - ALTO_PLACA, y1 = yT + ALTO_PLACA;
    modelo.placas.push([Math.min(x0, x1p), y0, Math.max(x0, x1p), y1]);
    L.linea("concreto", "limite", [[x1p, y0], [x1p, y1]]);
    (junta ? [[y0, y1]] : [[y0, yT - esp], [yT, y1]]).forEach(([a, b]) => L.linea("concreto", "limite", [[x0, a], [x0, b]]));
    if (junta) {                                                // tecnopor entre el descanso y la placa
      const n = Math.round(esp / 0.025);
      L.linea("rotulos", "simbolo", Array.from({ length: n + 1 }, (_, i): P2 => [i % 2 ? cara : x0, yT - esp + (esp * i) / n]));
    }
    roturaH(L, "concreto", Math.min(x0, x1p), Math.max(x0, x1p), y0); roturaH(L, "concreto", Math.min(x0, x1p), Math.max(x0, x1p), y1);
    obstaculos.push([Math.min(x0, x1p) - 0.06, y0 - 0.05, Math.max(x0, x1p) + 0.06, y1 + 0.05]);
    return x1p;
  };
  /** Un extremo en un descanso, una viga o una losa: dibuja su apoyo y devuelve su borde exterior. `lado`: hacia afuera. */
  const extremo = (a: typeof aI, cara: number, lado: 1 | -1, yT: number, esp: number, xTabique: number) => {
    const x0 = Math.min(cara, cara + lado * a.b), x1v = Math.max(cara, cara + lado * a.b);
    if (a.tipo === "muro") { ladrillo(x0, x1v, yT, yT - esp); return cara + lado * a.b; }
    if (a.tipo === "placa") return placa(cara, lado, yT, esp, a.b, 0);
    if (a.tipo === "junta") {
      ladrillo(xTabique - a.h / 2, xTabique + a.h / 2, null, yT - esp);
      const y = yT - esp - HILADAS * HILADA - 0.10;
      editable(`${lado < 0 ? "inf" : "sup"}.h`, () => L.cota(false, xTabique - a.h / 2, xTabique + a.h / 2, y - L.SEP, y));
      return placa(cara, lado, yT, esp, a.b, JUNTA_PLACA);
    }
    if (a.tipo === "viga" && a.b > 0) {
      const yV = a.invertida ? yT - esp + a.h : yT;                  // invertida: sube sobre el descanso
      const q = rect(x0, yV - a.h, x1v, yV);
      L.linea("concreto", "limite", q, { cerrado: true });
      L.achurar("vigaCortada", [q]);
      if (a.muro) ladrillo(x0, x1v, yT, yT - a.h);
      else obstaculos.push([x0, yV - a.h, x1v, yV]);
    }
    const losa = a.tipo === "losa" ? a.h : a.e;
    if (losa <= 0) return cara + lado * a.b;
    const x = cara + lado * a.b, xf = lado > 0 ? Math.max(xMaxBarra, x + 0.20) + LOSA_VISTA : Math.min(xMinBarra, x - 0.20) - LOSA_VISTA, l0 = Math.min(x, xf), l1 = Math.max(x, xf);
    [yT, yT - losa].forEach((y) => L.linea("concreto", "limite", [[l0, y], [l1, y]]));
    roturaVertical(L, xf, yT - losa, yT);
    L.achurar("losaCortada", [rect(l0, yT - losa, l1, yT)]);
    obstaculos.push([l0, yT - losa, l1, yT + ac]);
    if (ac > 0) {                                               // piso terminado, hasta el borde de la rampa
      const q = lado > 0 ? rect(sB, yT, xf, yT + ac) : rect(xf, yT, e.L1 > 0 ? sA - lp1 : 0, yT + ac);
      L.linea("concreto", "limite", q, { cerrado: true });
      L.achurar("falsoPiso", [q]);
    }
    return xf;
  };
  let xIzq = g.xE1, yBajo = Math.min(0, e.L1 > 0 ? -t1 : fondo(0));
  if (cimiento) {
    // Muñón centrado en su cimiento: el relleno y el piso llegan hasta su cara
    const b = aI.b, m = g.m, f0 = (m - b) / 2, f1 = f0 + b, nfc = -aI.h, yC = -g.hs, xI = f0 - VUELO, xF = f1 + VUELO, yF = -FALSO_PISO, yB = nfc - BANDA_FONDO;
    if (yC > nfc + 1e-6) { L.linea("concreto", "limite", rect(f0, nfc, f1, yC), { cerrado: true }); L.achurar("piedra", [rect(f0, nfc, f1, yC)]); }
    pisoTerreno(L, xI, 0, "izq");
    pisoTerreno(L, m, xF, "der");
    const yv = yC > nfc + 1e-6 ? yC : nfc;                      // sin ciclópeo, el muñón llega al fondo
    L.achurar("terreno", [yC > nfc + 1e-6 ? [[xI, yB], [xI, yF], [0, yF], [0, yv], [f0, yv], [f0, nfc], [f1, nfc], [f1, yv], [m, yv], [m, yF], [xF, yF], [xF, yB]]
      : [[xI, yB], [xI, yF], [0, yF], [0, nfc], [m, nfc], [m, yF], [xF, yF], [xF, yB]]]);
    nivel(L, xI - 0.70, 0, "NPT", e.npt);
    textoEditable("npt", e.npt);
    L.linea("rotulos", "guia", [[yC > nfc + 1e-6 ? f1 : m, nfc], [xF + 0.05, nfc]], { segmentado: true });
    nivel(L, xF + 0.10, nfc, "NFC", e.npt - aI.h);
    textoEditable("nfc", e.npt - aI.h);
    if (yC > nfc + 1e-6) {
      editable("inf.b", () => L.cota(false, f0, f1, yB - L.SEP, yB));
      if (b - m > 0.02) editable("inf.m", () => L.cota(false, 0, m, yB - L.SEP - L.FILA, yB));
    } else editable("inf.b", () => L.cota(false, 0, m, yB - L.SEP, yB));     // todo de concreto: el muñón es el cimiento
    obstaculos.push([xI - 0.80, yB, xF + 0.90, 0.02], [xI - 0.80, 0, xI, 0.16]);
    xIzq = xI - 0.75; yBajo = yB;
  } else if (comun) xIzq = -(op.ladoComun ?? 0) - L.FILA;      // el apoyo lo dibuja el otro tramo; sus cotas van más afuera
  else {
    xIzq = extremo(aI, 0, -1, 0, t1, xD - aI.e - aI.h / 2);
    if (dado) editable("b_dado", () => L.cota(false, sA, xD, -t1 - L.SEP - L.FILA, -t1));
  }
  const xDer = extremo(aS, finSup, 1, H, t2, kU + aS.e + aS.h / 2);

  // ------------------------------------------------------------------------------------------------- cotas
  cotasAnclaje.forEach((f) => f());
  // Garganta: perpendicular a la rampa en un vértice interior (el más alejado de las cotas de anclaje, cerca del medio),
  // con su texto fuera, bajo el fondo; si cae sobre una de esas cotas, más afuera que ellas
  const libre = (k: number) => { const x = sA + k * p + t * sin; return Math.min(0.25, ...bajoFondo.map(([a, b]) => (x < a ? a - x : x > b ? x - b : 0))); };
  const holgura = (k: number) => libre(k) - 0.02 * Math.abs(k - (nr - 1) / 2);
  const kG = Array.from({ length: Math.max(nr - 1, 1) }, (_, i) => i + 1).reduce((m, k) => (holgura(k) > holgura(m) + 1e-9 ? k : m), Math.max(1, Math.round(0.5 * (nr - 1))));
  const vG: P2 = [sA + kG * p, yI(sA + kG * p)], pG = mas(vG, [sin, -cos], t), wG = anchoRomans(formatoCota(t), HT);
  L.cotaAlineada(pG, vG, 0, formatoCota(t), mas(pG, [sin, -cos], (libre(kG) < 0.10 ? L.SEP + 2 * L.FILA + 0.02 : 0.05) + wG / 2));
  // Un paso y un contrapaso (con bastones, entre los dos)
  if (nr >= 3) {
    const k = Math.min(nr - 1, Math.max(2, Math.round((op.cotasAbajo ? 0.3 : bastones ? 0.5 : 0.78) * nr))), xk = sA + (k - 1) * p, yk = z0 + k * cp;
    L.p.cotas.push({ vertical: false, a: xk, b: xk + p, pos: yk + cp + 0.10, ref: yk, texto: formatoCota(p), arriba: true, detalle: true });
    L.cota(true, yk - cp, yk, xk - 0.10, xk, formatoCota(cp));
  }
  // A la izquierda: cimiento, descanso (y lo que baja la viga) y altura; a la derecha, los del extremo superior
  const xV = xIzq - L.SEP;
  if (cimiento) {
    if (aI.e > 0 && g.hs > 0) editable("inf.ciclopeo", () => L.cota(true, -aI.h, -g.hs, xV, xIzq));
    editable(aI.e > 0 && g.hs > 0 ? "inf.hs" : "inf.h", () => L.cota(true, -(g.hs || aI.h), 0, xV, xIzq));
  }
  // Espesor del descanso (o de la losa, o el peralte de la viga sin descanso) y lo que la viga baja (o sube) de él
  const espesores = (a: typeof aI, x: number, ref: number, yT: number, esp: number, ext: "inf" | "sup") => {
    const conDescanso = (ext === "inf" ? e.L1 : e.L2) > 0;
    const campo = conDescanso ? (ext === "inf" ? "t1" : "t2") : a.tipo === "viga" && a.e > 0 ? `${ext}.e` : `${ext}.h`;
    editable(campo, () => L.cota(true, yT - esp, yT, x, ref));
    if (a.tipo === "viga" && a.h > esp + 0.005) editable(`${ext}.hv`, () => L.cota(true, ...((a.invertida ? [yT, yT - esp + a.h] : [yT - a.h, yT - esp]) as [number, number]), x, ref));
  };
  const deLosa = (a: typeof aI) => (a.tipo === "losa" ? a.h : a.e > 0 ? a.e : a.h);
  if (!cimiento && !comun) espesores(aI, xV, xIzq, 0, e.L1 > 0 ? t1 : deLosa(aI), "inf");
  L.cota(true, 0, H, xV, xIzq);
  espesores(aS, xDer + L.SEP, xDer, H, e.L2 > 0 ? t2 : deLosa(aS), "sup");
  if (rectoSup && ac > 0) editable("acabado", () => L.cota(true, H, H + ac, xDer + L.SEP, xDer));
  // Arriba: apoyos, descansos y rampa
  const cadena: Cadena = {
    xs: comun ? [sA, sB, sC, caraSup] : [caraInf, 0, sA, sB, sC, caraSup],
    campos: [
      ...(comun ? [] : [{ a: caraInf, b: 0, clave: clave("inf.b") }, { a: 0, b: sA, clave: clave("L1") }]),
      { a: sB, b: sC, clave: clave("L2") }, { a: sC, b: caraSup, clave: clave("sup.b") },
    ],
  };
  if (!op.parte && !op.sinCadena) cadenaArriba(L.p, cadena, Math.max(cajaDe(L.p)[3], H + 0.42));

  // ------------------------------------------------------------------------------------------------- rótulos
  if (hay) {
    // Lo que un rótulo no puede pisar: los demás rótulos y las cotas
    const ocupado: CajaPlano[] = [...obstaculos, ...(op.obstaculos ?? []), ...L.p.cotas.map((c): CajaPlano => {
      if (c.p1 && c.p2) { const q = lineaCotaAlineada(c), xsq = [q.a[0], q.b[0], c.tp?.[0] ?? q.a[0]], ysq = [q.a[1], q.b[1], c.tp?.[1] ?? q.a[1]]; return [Math.min(...xsq) - 0.06, Math.min(...ysq) - 0.06, Math.max(...xsq) + 0.06, Math.max(...ysq) + 0.06]; }
      return c.vertical ? [c.pos - 0.05, c.a, c.pos + 0.10, c.b] : [c.a, c.pos - 0.10, c.b, c.pos + 0.10];
    })];
    /** Rótulo subrayado, corrido (dx, dy) desde lo primero que señala: una flecha a cada barra de `flechas` y un círculo
     *  en cada transversal de `marcas`, unidos entre sí, todas las guías desde el mismo extremo del texto. */
    const rotulo = (texto: string, dx: number, dy: number, flechas: P2[], marcas: P2[] = []) => {
      const o = flechas[0] ?? marcas[0];
      if (!o) return;
      const w = anchoRomans(texto, L.HA), der = dx > 0, x = o[0] + dx;   // el rótulo del acero, a la altura del acero
      let y = o[1] + dy;
      const caja = (): CajaPlano => (der ? [x - 0.02, y - 0.02, x + w + 0.02, y + 1.5 * HT] : [x - w - 0.02, y - 0.02, x + 0.02, y + 1.5 * HT]);
      for (let k = 0; k < 14 && ocupado.some((q) => cruzan(q, caja())); k++) y += Math.sign(dy) * SEP_ROTULO;
      ocupado.push(caja());
      const ancla: P2 = [x, y];
      L.linea("rotulos", "guia", [ancla, [x + (der ? w : -w), y]]);
      const lf = 0.028, af = 0.009;          // punta de flecha, como los rótulos de las mallas de placas
      flechas.forEach((q) => {
        const d = largo(q, ancla) || 1, ex = (x - q[0]) / d, ey = (y - q[1]) / d;
        L.linea("rotulos", "guia", [q, ancla]);
        L.linea("rotulos", "simbolo", [q, [q[0] + ex * lf - ey * af, q[1] + ey * lf + ex * af], [q[0] + ex * lf + ey * af, q[1] + ey * lf - ex * af]], { cerrado: true });
      });
      let desde = ancla, libreDe = 0;         // de círculo en círculo, sin entrar en ellos
      marcas.forEach((c) => {
        const d = largo(desde, c) || 1, v: P2 = [(c[0] - desde[0]) / d, (c[1] - desde[1]) / d];
        if (d > libreDe + R_MARCA) L.linea("rotulos", "guia", [mas(desde, v, libreDe), mas(c, v, -R_MARCA)]);
        L.linea("rotulos", "simbolo", Array.from({ length: 16 }, (_, i) => [c[0] + R_MARCA * Math.cos((i * Math.PI) / 8), c[1] + R_MARCA * Math.sin((i * Math.PI) / 8)] as P2), { cerrado: true });
        desde = c; libreDe = R_MARCA;
      });
      L.texto("rotulos", texto, [x, y + 0.35 * HT], der ? "izq" : "der", "acero");
    };
    const S = mS!.texto, D = mD!.texto, TT = mT?.texto ?? "", Lr = sB - sA;
    const cerca = (ps: P2[], x: number) => ps.reduce<P2 | null>((m, q) => (!m || Math.abs(q[0] - x) < Math.abs(m[0] - x) ? q : m), null);
    const par = (a: P2[], b: P2[], x: number): P2[] => { const c = cerca(a, x), q = c && cerca(b, c[0]); return c && q ? [c, q] : []; };
    // Rampa: el principal debajo; el superior y el transversal sobre los pasos, en un solo rótulo si son iguales
    const xi = sA + (bastones && cimiento ? 0.55 : cimiento ? 0.80 : 0.72) * Lr;
    rotulo(mI!.texto, 0.22, -0.30, [[xi, FB(xi)]]);
    if (bastones) {
      [sA + 0.62 * (xa - sA), xb + 0.45 * (sB - xb)].forEach((x) => rotulo(S, -0.22, cp + 0.34, [[x, FT(x)]]));
      // Transversal: junto a un bastón, lejos del piso si arranca en un cimiento
      const deUno = rampaArriba.filter((q) => (cimiento ? q[0] > xb : q[0] < xa)), xm = cimiento ? xb + 0.15 : xa - 0.10;
      rotulo(TT, 0.22, -0.30, [], par(rampaAbajo, deUno, xm));
    } else {
      const xt = sA + 0.45 * Lr, cs2 = par(rampaArriba, rampaAbajo, xt), xf = xt + 0.10;
      if (S === TT) rotulo(S, -0.28, cp + 0.32, [[xf, FT(xf)]], cs2);
      else { rotulo(S, -0.28, cp + 0.32, [[xf, FT(xf)]]); rotulo(TT, 0.22, -0.30, [], par(rampaAbajo, rampaArriba, sA + (cimiento ? 0.55 : 0.40) * Lr)); }
    }
    // Descansos: las barras que nacen en él (en el inferior sin partir, la de abajo es el principal) y las transversales
    const descanso = (x: number, yT: number, yA: number, propia: boolean, arriba: P2[], abajo: P2[], S: string) => {
      const cs2 = par(arriba, abajo, x), xf = (cs2[0]?.[0] ?? x) + 0.09, unidos = propia && D === S;
      const flechas: P2[] = [[xf, yT], ...(unidos ? [[xf + 0.05, yA] as P2] : [])];
      rotulo(S, -0.16, 0.24, flechas, S === TT ? cs2 : []);
      if (S !== TT && cs2.length) rotulo(TT, 0.10, -0.26, [], [...cs2].reverse());
      if (propia && !unidos) rotulo(D, 0.14, -0.26, [[xf + 0.12, yA]]);
    };
    const DS = mDS?.texto ?? S;
    if (e.L1 > 0 && !comun) descanso(g.partido ? (sA - lp1) * 0.45 : sA * 0.42, -cs, yBi, g.partido, d1Arriba, d1Abajo, p1 ? DS : S);
    if (e.L2 > 0) descanso((Math.max(x6, x2) + sC) / 2 + 0.05, H - cs, yB2, true, d2Arriba, d2Abajo, p2 ? DS : S);
  }

  // ------------------------------------------------------------------------------------------------- título
  if (op.parte) return { plano: L.cerrar(0.3), cadena, modelo };
  const c = cajaDe(L.p), xTit = (Math.min(caraInf, 0) + Math.max(caraSup, sC)) / 2;
  let yTit = Math.min(c[1], yBajo) - 0.32;
  const renglon = (texto: string, titulo: boolean, subrayado = false) => {
    L.p.textos.push({ capa: titulo ? "titulos" : "rotulos", texto, p: [xTit, yTit], altura: titulo ? "titulo" : "texto", alinear: "centro", ...(subrayado ? { subrayado } : {}) });
    yTit -= titulo ? 0.17 : 0.11;
  };
  renglon(`ESCALERA - ${e.nombre || e.id}`.toUpperCase(), true, true);
  if (e.nivel.trim()) renglon(e.nivel.toUpperCase(), true);
  yTit += 0.03;
  renglon(`S/C = ${Math.round(e.cv * 1000)} kgf/m²   H = ${t.toFixed(2)}`, false);
  renglon(`(PASO = ${dec(p)} m)   (CONTRAPASO = ${dec(cp)} m)`, false);
  renglon("ESC.=1/25", false);
  const plano = L.cerrar(0.3);
  return { plano: e.sentido === -1 ? espejar(plano) : plano, cadena, modelo };
}

/** Cadena de cotas de apoyos, descansos y rampa, por encima de `tope`; los descansos y los apoyos se editan en el dibujo. */
function cadenaArriba(p: PlanoMuro, c: Cadena, tope: number): void {
  const xs = [...new Set(c.xs.map((q) => Math.round(q * 1000) / 1000))].sort((a, b) => a - b), y = tope + SEP_CADENA;
  xs.slice(0, -1).forEach((q, i) => {
    const b = xs[i + 1];
    if (b - q <= 0.02) return;
    const campo = c.campos.find((k) => Math.abs(k.a - q) < 2e-3 && Math.abs(k.b - b) < 2e-3);
    p.cotas.push({ vertical: false, a: q, b, pos: y, ref: tope, texto: formatoCota(b - q), arriba: true, detalle: true, ...(campo ? { edita: { clave: campo.clave, valor: b - q } } : {}) });
  });
}

/** Cajas pequeñas a lo largo de una polilínea (m): lo que un rótulo no debe cruzar. */
function cajasDeTrazo(pts: P2[], m = 0.03): CajaPlano[] {
  return pts.slice(1).flatMap((b, i) => {
    const a = pts[i], n = Math.max(1, Math.ceil(largo(a, b) / 0.08));
    return Array.from({ length: n + 1 }, (_, k): CajaPlano => { const x = a[0] + ((b[0] - a[0]) * k) / n, y = a[1] + ((b[1] - a[1]) * k) / n; return [x - m, y - m, x + m, y + m]; });
  });
}

/** Lo que un tramo ya dibujado ocupa: casco, acero y textos. */
function ocupacion(p: PlanoMuro): CajaPlano[] {
  const trazos = p.trazos.filter((t) => t.capa === "concreto" || t.capa === "acero").flatMap((t) => cajasDeTrazo(t.puntos));
  const textos = p.textos.map((t): CajaPlano => { const w = anchoRomans(t.texto, 0.045); return t.alinear === "der" ? [t.p[0] - w, t.p[1] - 0.01, t.p[0], t.p[1] + 0.06] : [t.p[0], t.p[1] - 0.01, t.p[0] + w, t.p[1] + 0.06]; });
  return [...trazos, ...textos];
}

/** El plano llevado a otro sistema: x' = x0 + s·x, y' = y + y0 (s = −1: en espejo, con los textos legibles). */
function mover(p: PlanoMuro, x0: number, y0: number, s: 1 | -1): PlanoMuro {
  return trasladar(s === -1 ? espejar(p) : p, x0, y0);
}

/** Un tramo para el 3D: su detalle sin espejo, sin título ni cadena de cotas, y lo que el 3D necesita de él. */
export function tramoParaModelo(e: Escalera, r: ResultadoEscalera | null, cfg: ConfiguracionEscaleras, compartido = false): { plano: PlanoMuro; modelo: ModeloTramo } {
  const t = dibujarTramo({ ...e, sentido: 1 }, r, cfg, { parte: true, compartido });
  return { plano: t.plano, modelo: t.modelo };
}

/** Contexto para un detalle de dos tramos: todos los tramos y sus diseños. */
export interface ContextoEscaleras { escaleras: Escalera[]; resultados: Record<string, ResultadoEscalera> | null }

/** Tramo que sale del descanso superior de `e` (el segundo del detalle), si lo hay. */
export const tramoSiguiente = (e: Escalera, todos: Escalera[]): Escalera | null => todos.find((q) => q.sobre === e.id && q.id !== e.id) ?? null;

/** Detalle de un tramo; si comparte el descanso con otro, el de los dos, sea cual sea el pedido. */
export function planoEscalera(e: Escalera, r: ResultadoEscalera | null, cfg: ConfiguracionEscaleras, ctx?: ContextoEscaleras): PlanoMuro {
  const todos = ctx?.escaleras ?? [], res = (q: Escalera) => (q.id === e.id ? r : ctx?.resultados?.[q.id] ?? null);
  const base = e.sobre ? todos.find((q) => q.id === e.sobre && !q.sobre) ?? null : null;
  const a = base ?? e, b = base ? e : tramoSiguiente(e, todos);
  if (!b || a.L2 <= 0) return dibujarTramo(e, r, cfg).plano;
  // Los dos en el sistema del primero (subiendo hacia la derecha): el segundo, en espejo, arranca en la cara del apoyo del
  // descanso común (x = sC) a la altura del descanso (y = H). El segundo se dibuja primero y el primero evita sus rótulos
  const bb = { ...sincronizado(b, a), sentido: 1 as const }, aa = { ...a, sentido: 1 as const };
  const ga = geoEscalera(aa), xC = ga.sC, lado = a.apoyo_sup.tipo === "viga" || a.apoyo_sup.tipo === "muro" || a.apoyo_sup.tipo === "placa" ? a.apoyo_sup.b : 0;
  const deA = cajasDeTrazo(ga.contorno.map(([x, y]): P2 => [xC - x, y - a.H]));
  const tb = dibujarTramo(bb, res(b), cfg, { compartido: true, ladoComun: lado + SEP_CADENA, parte: true, obstaculos: deA });
  const pb = mover(tb.plano, xC, a.H, -1);
  const ta = dibujarTramo(aa, res(a), cfg, { obstaculos: ocupacion(pb), sinCadena: true, cotasAbajo: true });
  const pa = ta.plano;
  const junto: PlanoMuro = {
    ...pa, nombre: `Escaleras ${a.id} y ${b.id}`,
    trazos: [...pa.trazos, ...pb.trazos], barras: [...pa.barras, ...pb.barras], textos: [...pa.textos, ...pb.textos],
    cotas: [...pa.cotas, ...pb.cotas], achurados: [...(pa.achurados ?? []), ...(pb.achurados ?? [])],
  };
  cadenaArriba(junto, { xs: [...ta.cadena.xs, ...tb.cadena.xs.map((x) => xC - x)], campos: [...ta.cadena.campos, ...tb.cadena.campos.map((k) => ({ ...k, a: xC - k.b, b: xC - k.a }))] }, cajaDe(junto)[3]);
  const plano = { ...junto, caja: cajaDe(junto, 0.3) };
  return a.sentido === -1 ? espejar(plano) : plano;
}


/** Hoja con el detalle de cada tramo, en filas (para AutoCAD). */
export function hojaEscaleras(escaleras: Escalera[], resultados: Record<string, ResultadoEscalera> | null, cfg: ConfiguracionEscaleras): PlanoMuro[] {
  // Un tramo que sale del descanso de otro va en el detalle de ese otro
  const propios = escaleras.filter((e) => !(e.sobre && escaleras.some((q) => q.id === e.sobre && !q.sobre)));
  return enFilas(propios.map((e) => planoEscalera(e, resultados?.[e.id] ?? null, cfg, { escaleras, resultados })), 16, 0.6);
}
