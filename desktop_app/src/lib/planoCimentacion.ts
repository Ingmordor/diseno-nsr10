// Plano de cimentación: lo que se ve con «Mostrar: Plano» en la planta de la base y lo que se dibuja en AutoCAD,
// primitiva por primitiva (las mismas de lib/planoMuro.ts, textos y cotas a 1:50 como el detalle de zapata).
//
// - Planta: ejes con burbujas y cotas entre ejes, columnas y placas rayadas, cada zapata con una barra típica por
//   dirección y su rótulo «Ø1/2" @.20 (Inf.)» (superior en azul, «(Sup.)»), el bloque «Z-1 / H = 0.50 / NFZ = −1.50»
//   (las zapatas iguales comparten tipo) y las cotas de sus lados; vigas de cimentación con su sección.
// - Notas de concreto, solado y recubrimiento a la derecha.
// - Debajo, la elevación de cada viga de cimentación (como los planos de vigas): columnas cortadas con su nombre,
//   zapatas ocultas (discontinuas), acero superior e inferior corrido con sus ganchos, bastones con su largo, rótulos con
//   línea guía, estribos
//   en todo el largo (1@.05 desde cada cara y el resto a s) con su distribución sobre la viga, cadena de cotas arriba
//   (columnas, luz libre y total), NFZ, marca del corte y su SECCIÓN-A a la derecha.
// En metros, coordenadas globales de la planta.
import { formatoCota } from "./geometria";
import { diametroCm } from "./piezasMuro";
import type { P2 } from "./piezasTransversales";
import { FILA_COTA_PLANO, H_TEXTO, SEP_COTA_PLANO, type CotaPlano, type PlanoMuro, type TextoPlano, type TrazoPlano, type BarraPlano } from "./planoMuro";
import { gancho, posiciones, rayado } from "./planoZapata";
import { gruposTraslape, sEstribosTraslape, zonasProhibidas } from "./traslapes";
import { columnasBase, huellaMuro, murosBase, piezasVigaCimentacion, poligonoCaja, type ColumnaBase } from "./cimentacion";
import type { Edificio, OffsetApoyo, Placa } from "../types/beamDTO";
import type { BastonVigaCim, ConfiguracionCimentacion, ResultadoCimentacion, ResultadoVigaCim, ResultadoZapata } from "../types/cimentacionDTO";
import type { VigaCimentacion, Zapata } from "../store/useCimentacionStore";

const ESCALA = 2;                                   // 1:50
const HT = H_TEXTO * ESCALA;                        // altura de texto (m)
const SEP = SEP_COTA_PLANO * ESCALA, FILA = FILA_COTA_PLANO * ESCALA;
const R_BURBUJA = 0.22;
const AV_ESTRIBO = 2 * 0.71;                        // cm², estribo Ø3/8" de dos ramas
const S_MIN_ESTRIBO = 0.10, S_MAX_ESTRIBO = 0.30;   // m
const ADENTRO_BARRA = 0.22;                         // m, de la cara de la zapata a su barra típica (deja sitio al rótulo)
const PATA_GANCHO = 0.15;                           // m, gancho de la barra típica abatido en planta

export interface TipoZapata { nombre: string; ids: string[]; r: ResultadoZapata }

/** Zapatas iguales (dimensiones y armado) comparten tipo: Z-1 la mayor. */
export function tiposZapata(zapatas: Zapata[], res: ResultadoCimentacion): Map<string, TipoZapata> {
  const grupos = new Map<string, { ids: string[]; r: ResultadoZapata }>();
  zapatas.forEach((z) => {
    const r = res.zapatas[z.id];
    if (!r) return;
    const k = [r.lx, r.ly, r.h, r.flexion.x.armado_inf, r.flexion.y.armado_inf, r.flexion.x.armado_sup, r.flexion.y.armado_sup].join("|");
    const g = grupos.get(k) ?? { ids: [], r };
    g.ids.push(z.id);
    grupos.set(k, g);
  });
  const orden = [...grupos.values()].sort((a, b) => b.r.lx * b.r.ly - a.r.lx * a.r.ly || b.r.h - a.r.h);
  const porId = new Map<string, TipoZapata>();
  orden.forEach((g, i) => { const t = { nombre: `Z-${i + 1}`, ids: g.ids, r: g.r }; g.ids.forEach((id) => porId.set(id, t)); });
  return porId;
}

/** Barras de un rótulo «3Ø3/4"» → (n, diámetro). */
export function barrasDe(texto: string | null): { n: number; d: string } | null {
  const m = texto ? /^(\d+)Ø(.+)$/.exec(texto) : null;
  return m ? { n: Number(m[1]), d: m[2] } : null;
}

/** Estribos Ø3/8" de una viga de cimentación: 1@.05 y el resto a s (Av/s requerido, d/2 y 30 cm). */
export function estribosVigaCim(rv: ResultadoVigaCim, h: number): { s: number; texto: string } {
  const d = h - 0.095;
  const sReq = rv.av_s > 1e-6 ? AV_ESTRIBO / rv.av_s : Infinity;           // m (av_s en cm²/m)
  const s = Math.max(S_MIN_ESTRIBO, Math.floor(Math.min(sReq, d / 2, S_MAX_ESTRIBO) / 0.025 + 1e-9) * 0.025);
  return { s, texto: `Ø3/8": 1@.05, R@${formatoCota(s)} c/e` };
}

interface Datos {
  ed: Edificio; zapatas: Zapata[]; vigas: VigaCimentacion[]; res: ResultadoCimentacion; columnas: ColumnaBase[];
  muros: Placa[]; huellasMuro: P2[][]; cfg: ConfiguracionCimentacion;
}

/** Plano de la cimentación actual, o null si no hay un resultado vigente (Verificar). */
export function planoCimentacionDe(ed: Edificio, offs: Record<string, OffsetApoyo>, cim: {
  zapatas: Zapata[]; vigas: VigaCimentacion[]; resultado: ResultadoCimentacion | null; config: ConfiguracionCimentacion; vigente: boolean;
}): PlanoMuro | null {
  if (!cim.vigente || !cim.resultado || !cim.zapatas.length) return null;
  const muros = murosBase(ed);
  return planoCimentacion({ ed, zapatas: cim.zapatas, vigas: cim.vigas, res: cim.resultado, columnas: columnasBase(ed, offs), muros,
    huellasMuro: muros.map(huellaMuro), cfg: cim.config });
}

export function planoCimentacion({ ed, zapatas, vigas, res, columnas, huellasMuro, cfg }: Datos): PlanoMuro {
  const trazos: TrazoPlano[] = [], barras: BarraPlano[] = [], textos: TextoPlano[] = [], cotas: CotaPlano[] = [];
  const linea = (capa: TrazoPlano["capa"], rol: TrazoPlano["rol"], puntos: P2[], segmentado = false, grosor?: number, cerrado = false) =>
    trazos.push({ capa, rol, puntos, cerrado, segmentado, grosor });
  const texto = (capa: TextoPlano["capa"], t: string, p: P2, alinear: TextoPlano["alinear"] = "centro", altura: TextoPlano["altura"] = "texto", giro?: number) =>
    textos.push({ capa, texto: t, p, altura, alinear, ...(giro ? { giro } : {}) });
  const rc = cfg.recubrimiento / 100;
  const tipos = tiposZapata(zapatas, res);

  // ------------------------------------------------------------------------------------------- planta
  const huellas = [...columnas.map((q) => q.huella), ...huellasMuro];
  const xsTodo = [...zapatas.flatMap((z) => [z.x0, z.x1]), ...huellas.flat().map((q) => q[0]), ...ed.ejes.filter((e) => e.orientacion === "X").map((e) => e.coordenada)];
  const ysTodo = [...zapatas.flatMap((z) => [z.y0, z.y1]), ...huellas.flat().map((q) => q[1]), ...ed.ejes.filter((e) => e.orientacion === "Y").map((e) => e.coordenada)];
  const X0 = Math.min(...xsTodo), X1 = Math.max(...xsTodo), Y0 = Math.min(...ysTodo), Y1 = Math.max(...ysTodo);
  const ext = 1.0;                                           // ejes más allá de la planta
  // Ejes con burbujas
  const burbuja = (c: P2, nombre: string) => {
    linea("rotulos", "guia", Array.from({ length: 24 }, (_, k) => [c[0] + R_BURBUJA * Math.cos((k * Math.PI) / 12), c[1] + R_BURBUJA * Math.sin((k * Math.PI) / 12)] as P2), false, undefined, true);
    texto("rotulos", nombre, c);
  };
  ed.ejes.forEach((e) => {
    if (e.orientacion === "X") {
      linea("rotulos", "guia", [[e.coordenada, Y0 - ext], [e.coordenada, Y1 + ext]], true);
      burbuja([e.coordenada, Y1 + ext + R_BURBUJA], e.nombre);
    } else {
      linea("rotulos", "guia", [[X0 - ext, e.coordenada], [X1 + ext, e.coordenada]], true);
      burbuja([X0 - ext - R_BURBUJA, e.coordenada], e.nombre);
    }
  });
  // Cotas entre ejes: abajo (X) y a la derecha (Y), parciales y total
  const ejesX = ed.ejes.filter((e) => e.orientacion === "X").map((e) => e.coordenada).sort((a, b) => a - b);
  const ejesY = ed.ejes.filter((e) => e.orientacion === "Y").map((e) => e.coordenada).sort((a, b) => a - b);
  const yC = Y0 - ext - SEP, xC = X1 + ext + SEP;
  ejesX.slice(0, -1).forEach((x, i) => cotas.push({ vertical: false, a: x, b: ejesX[i + 1], pos: yC, ref: Y0 - ext, texto: formatoCota(ejesX[i + 1] - x) }));
  if (ejesX.length > 2) cotas.push({ vertical: false, a: ejesX[0], b: ejesX[ejesX.length - 1], pos: yC - FILA, ref: Y0 - ext, texto: formatoCota(ejesX[ejesX.length - 1] - ejesX[0]) });
  ejesY.slice(0, -1).forEach((y, i) => cotas.push({ vertical: true, a: y, b: ejesY[i + 1], pos: xC, ref: X1 + ext, texto: formatoCota(ejesY[i + 1] - y) }));
  if (ejesY.length > 2) cotas.push({ vertical: true, a: ejesY[0], b: ejesY[ejesY.length - 1], pos: xC + FILA, ref: X1 + ext, texto: formatoCota(ejesY[ejesY.length - 1] - ejesY[0]) });
  // Zapatas: una barra típica por dirección con sus ganchos y su rótulo (inferior en rojo, superior en azul), el bloque
  // «Z-1 / H = 0.50 / NFZ = −1.50» y las cotas de sus lados, como los planos de cimentación
  zapatas.forEach((z) => {
    linea("concreto", "contorno", poligonoCaja(z), false, undefined, true);
    const r = res.zapatas[z.id];
    if (!r) return;
    const fx = r.flexion.x, fy = r.flexion.y;
    const malla = (d: string | null | undefined, s: number | null | undefined, enX: boolean, sup: boolean) => {
      if (!d || !s) return;
      const color = sup ? "azul" : "rojo", db = diametroCm(d) / 100, rot = `Ø${d.replace(/^Ø/, "")} @${formatoCota(s)} (${sup ? "Sup." : "Inf."})`;
      if (enX) {                                             // barra paralela a X, cerca del borde superior (inf.) o inferior (sup.)
        const y = sup ? z.y0 + ADENTRO_BARRA : z.y1 - ADENTRO_BARRA, g = sup ? PATA_GANCHO : -PATA_GANCHO;
        trazos.push({ capa: "acero", rol: "barra", puntos: [[z.x0 + rc, y + g], [z.x0 + rc, y], [z.x1 - rc, y], [z.x1 - rc, y + g]], cerrado: false, segmentado: false, grosor: db, color });
        textos.push({ capa: "rotulos", texto: rot, p: [(z.x0 + z.x1) / 2, sup ? y - 1.2 * HT : y + 0.6 * HT], altura: "texto", alinear: "centro", color });
      } else {                                               // barra paralela a Y, cerca del borde derecho (inf.) o izquierdo (sup.)
        const x = sup ? z.x0 + ADENTRO_BARRA : z.x1 - ADENTRO_BARRA, g = sup ? PATA_GANCHO : -PATA_GANCHO;
        trazos.push({ capa: "acero", rol: "barra", puntos: [[x + g, z.y0 + rc], [x, z.y0 + rc], [x, z.y1 - rc], [x + g, z.y1 - rc]], cerrado: false, segmentado: false, grosor: db, color });
        textos.push({ capa: "rotulos", texto: rot, p: [sup ? x + 0.6 * HT : x - 0.6 * HT, (z.y0 + z.y1) / 2], altura: "texto", alinear: "centro", giro: 90, color });
      }
    };
    malla(fx.diametro_inf, fx.s_inf, true, false);
    malla(fy.diametro_inf, fy.s_inf, false, false);
    malla(fx.diametro_sup, fx.s_sup, true, true);
    malla(fy.diametro_sup, fy.s_sup, false, true);
    // Bloque del tipo, de arriba abajo, sobre la esquina superior izquierda
    [tipos.get(z.id)?.nombre ?? z.id, `H = ${r.h.toFixed(2)}`, `NFZ = ${(-(cfg.hr + r.h)).toFixed(2)}`].forEach((s, k) =>
      texto("rotulos", s, [z.x0, z.y1 + 0.6 * HT + (2 - k) * 1.5 * HT], "izq"));
    cotas.push({ vertical: false, a: z.x0, b: z.x1, pos: z.y0 - SEP, ref: z.y0, texto: formatoCota(z.x1 - z.x0) });
    cotas.push({ vertical: true, a: z.y0, b: z.y1, pos: z.x0 - SEP, ref: z.x0, texto: formatoCota(z.y1 - z.y0) });
  });
  // Vigas de cimentación cortadas en las caras de columnas y zapatas, con su nombre y sección
  vigas.forEach((v) => {
    const piezas = piezasVigaCimentacion(v, columnas, zapatas);
    piezas.forEach((q) => linea("concreto", "contorno", q.poligono, false, undefined, true));
    const larga = piezas.reduce((m, q) => (q.largo > (m?.largo ?? 0) ? q : m), piezas[0]);
    if (!larga) return;
    const xs = larga.poligono.map((q) => q[0]), ys = larga.poligono.map((q) => q[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const horizontal = Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys);
    const t = `${v.id} (${formatoCota(v.b)}x${formatoCota(v.h)})`;
    if (horizontal) texto("rotulos", t, [cx, Math.max(...ys) + 0.6 * HT]);
    else texto("rotulos", t, [Math.min(...xs) - 0.6 * HT, cy], "centro", "texto", 90);
  });
  // Columnas y placas rayadas
  huellas.forEach((pz) => {
    linea("concreto", "limite", pz, false, undefined, true);
    rayado(pz).forEach((s) => linea("concreto", "simbolo", s));
  });
  const yTitPlanta = yC - FILA - 0.55;
  texto("titulos", "PLANTA DE CIMENTACIÓN", [(X0 + X1) / 2, yTitPlanta], "centro", "titulo");
  texto("titulos", "ESC.=1/50", [(X0 + X1) / 2, yTitPlanta - 0.28]);

  // ------------------------------------------------------------------------------------------- notas
  const xT = X1 + ext + SEP + 2 * FILA + 1.0, yT = Y1 + ext;
  const notas = [`Concreto f'c = ${cfg.fc} kgf/cm²; acero fy = ${cfg.fy} kgf/cm²`, `Recubrimiento: ${formatoCota(rc)} (concreto contra el suelo)`,
    "Solado e=.10 (C:H 1:12) bajo zapatas y vigas de cimentación", `Presión admisible: ${cfg.qadm.toFixed(2)} kgf/cm²`, "NFZ: nivel de fondo de zapata desde el N.P.T."];
  const wT = Math.max(...notas.map((n) => (n.length + 3) * HT * 0.62));
  texto("titulos", "NOTAS", [xT, yT], "izq");
  notas.forEach((n, i) => texto("rotulos", `${i + 1}. ${n}`, [xT, yT - (i + 1) * 0.22], "izq"));

  // ------------------------------------------------------------------------------------------- vigas de cimentación
  let yV = yTitPlanta - 2.6;                                  // cara superior de la siguiente viga
  let nCorte = 0;
  vigas.forEach((v) => {
    const rv = res.vigas[v.id];
    const a = columnas.find((q) => q.c.id === v.colA), b = columnas.find((q) => q.c.id === v.colB);
    if (!rv || !a || !b) return;
    const L = Math.hypot(b.cx - a.cx, b.cy - a.cy) || 1, ux = (b.cx - a.cx) / L, uy = (b.cy - a.cy) / L;
    const proy = (pz: P2[]) => { const s = pz.map((q) => (q[0] - a.cx) * ux + (q[1] - a.cy) * uy); return [Math.min(...s), Math.max(...s)] as const; };
    const [a0, a1] = proy(a.huella), [b0, b1] = proy(b.huella);
    const x = (s: number) => X0 + (s - a0);                   // la elevación empieza bajo la planta, a la izquierda
    const hb = v.h, yTop = yV, yBot = yTop - hb;
    // Zapatas bajo cada extremo
    const zapDe = (q: ColumnaBase) => zapatas.find((z) => q.cx >= z.x0 - 1e-3 && q.cx <= z.x1 + 1e-3 && q.cy >= z.y0 - 1e-3 && q.cy <= z.y1 + 1e-3);
    [a, b].forEach((q) => {
      const z = zapDe(q);
      if (!z) return;
      const [s0, s1] = proy(poligonoCaja(z));
      linea("concreto", "limite", [[x(s0), yTop - z.espesor], [x(s1), yTop - z.espesor], [x(s1), yTop], [x(s0), yTop]], true, undefined, true);
    });
    linea("concreto", "contorno", [[x(a0), yBot], [x(b1), yBot], [x(b1), yTop], [x(a0), yTop]], false, undefined, true);
    // Columnas sobre la viga, cortadas, con su nombre
    [[a0, a1, a], [b0, b1, b]].forEach(([s0, s1, q]) => {
      const c0 = x(s0 as number), c1 = x(s1 as number), yc = yTop + 0.6, m = (c0 + c1) / 2, d = 0.04;
      linea("concreto", "limite", [[c0, yTop], [c0, yc]]);
      linea("concreto", "limite", [[c1, yTop], [c1, yc]]);
      linea("concreto", "simbolo", [[c0 - 0.05, yc], [m - d, yc], [m - d / 2, yc + d], [m + d / 2, yc - d], [m + d, yc], [c1 + 0.05, yc]]);
      texto("rotulos", (q as ColumnaBase).c.label, [m, yTop + 0.3], "centro", "texto", 90);
    });
    // Acero superior e inferior corrido con ganchos en las caras exteriores
    const sup = barrasDe(rv.armado_sup), inf = barrasDe(rv.armado_inf);
    const dS = sup ? diametroCm(sup.d) / 100 : 0.019, dI = inf ? diametroCm(inf.d) / 100 : 0.019;
    const yS = yTop - rc - 0.0095 - dS / 2, yI = yBot + rc + 0.0095 + dI / 2;
    const xi = x(a0) + rc, xf = x(b1) - rc;
    // Barras corridas con sus ganchos, continuas como en el plano de vigas: el traslape no se dibuja; si alguna pasa de 9 m,
    // el rótulo de estribos lleva su separación en el traslape (lib/traslapes.ts, tipo «cimentacion»)
    const apoyos = [{ x_inicio: x(a0), x_fin: x(a1) }, { x_inicio: x(b0), x_fin: x(b1) }];
    let conTraslape = false;
    const barraCim = (cara: "sup" | "inf", y: number, db: number, br: { n: number; d: string } | null) => {
      const g = cara === "sup" ? -gancho(db) : gancho(db);
      linea("acero", "barra", [[xi, y + g], [xi, y], [xf, y], [xf, y + g]], false, db);
      if (br && gruposTraslape({ x_inicio: xi, x_fin: xf, longitud_total: xf - xi + 2 * gancho(db), gancho_inicio: gancho(db), gancho_fin: gancho(db),
        diametro: br.d, cantidad: br.n }, zonasProhibidas(apoyos, hb, cara, "cimentacion"), cfg.fc).grupos.length) conTraslape = true;
    };
    barraCim("sup", yS, dS, sup);
    barraCim("inf", yI, dI, inf);
    // Bastones (motor: armado_cara) con su rótulo y la cota de su largo: en la capa del corrido se dibujan 2 cm hacia
    // adentro para que se distingan; en la segunda capa, 4.5 cm
    const bastones = (lista: BastonVigaCim[] | undefined, cara: "sup" | "inf", y0: number) => (lista ?? []).forEach((bq) => {
      const db = diametroCm(bq.d) / 100, haciaDentro = cara === "inf" ? 1 : -1;
      const y = y0 + haciaDentro * (bq.capa === 2 ? 0.045 : 0.02), xa = Math.max(xi, x(bq.x0)), xb = Math.min(xf, x(bq.x1));
      linea("acero", "barra", [[xa, y], [xb, y]], false, db);
      const xt = (xa + xb) / 2, yt = cara === "inf" ? yBot - 2.4 * HT : yTop + 1.4 * HT;
      linea("rotulos", "guia", [[xt, y], [xt, cara === "inf" ? yt + 0.9 * HT : yt - 0.2 * HT]]);
      texto("rotulos", bq.texto, [xt + 0.05, yt], "izq");
      cotas.push({ vertical: false, a: xa, b: xb, pos: cara === "inf" ? yBot - 3.6 * HT : yTop + 0.6 + SEP + 2 * FILA, ref: y, texto: formatoCota(xb - xa) });
    });
    bastones(rv.bastones_inf, "inf", yI);
    bastones(rv.bastones_sup, "sup", yS);
    const xm = (x(a1) + x(b0)) / 2;
    // Rótulos del acero corrido con su línea guía a la barra (a un cuarto de la luz, el centro queda para el corte)
    const xr = x(a1) + (x(b0) - x(a1)) * 0.3;
    linea("rotulos", "guia", [[xr, yS], [xr, yTop + 0.35 * HT]]);
    texto("rotulos", rv.armado_sup ?? "—", [xr + 0.05, yTop + 0.5 * HT], "izq");
    linea("rotulos", "guia", [[xr, yI], [xr, yBot - 0.35 * HT]]);
    texto("rotulos", rv.armado_inf ?? "—", [xr + 0.05, yBot - 1.1 * HT], "izq");
    // Estribos en la luz libre: 1@.05 y el resto a s
    const est = estribosVigaCim(rv, hb);
    const sT = sEstribosTraslape("cimentacion", hb - 0.095);
    const sTramo = conTraslape ? Math.min(est.s, sT) : est.s;
    const rotEst = est.texto;
    // Estribos en todo el largo: en la luz, 1@.05 desde cada cara y el resto a s, simétricos; bajo las columnas, a s
    const posEst: number[] = [];
    const ia = x(a1) + 0.05, ib = x(b0) - 0.05;
    if (ib > ia) {
      const n = Math.max(1, Math.ceil((ib - ia) / sTramo - 1e-6));
      for (let k = 0; k <= n; k++) posEst.push(ia + ((ib - ia) * k) / n);
    }
    for (let q = x(a1) - est.s; q >= x(a0) + rc + 0.02; q -= est.s) posEst.push(q);
    for (let q = x(b0) + est.s; q <= x(b1) - rc - 0.02; q += est.s) posEst.push(q);
    posEst.forEach((q) => linea("acero", "estribo", [[q, yBot + rc], [q, yTop - rc]], false, 0.0095));
    // Rótulo de estribos con su símbolo (□) delante, sobre la viga entre las columnas
    const yE = yTop + 2.2 * HT, wTxt = rotEst.length * HT * 0.62, x0e = xm - wTxt / 2;
    linea("rotulos", "simbolo", [[x0e - 0.12, yE], [x0e - 0.04, yE], [x0e - 0.04, yE + 0.7 * HT], [x0e - 0.12, yE + 0.7 * HT]], false, undefined, true);
    texto("rotulos", rotEst, [x0e, yE], "izq");
    // NFZ del fondo de la viga
    const xN = x(b1) + 0.25;
    linea("rotulos", "guia", [[xN - 0.05, yBot], [xN + 0.70, yBot]]);
    linea("rotulos", "guia", [[xN + 0.15, yBot], [xN + 0.10, yBot + 0.06], [xN + 0.20, yBot + 0.06]], false, undefined, true);
    texto("rotulos", `NFZ=${formatoCota(-(cfg.hr + hb))}`, [xN + 0.25, yBot + 0.08], "izq");
    // Marca del corte: línea de corte y flechas hacia la sección, con su letra
    const letra = String.fromCharCode(65 + (nCorte++ % 26));
    const xk = x(a1) + (x(b0) - x(a1)) * 0.7;                // lejos del rótulo de estribos (centro) y de los de barras
    linea("rotulos", "guia", [[xk, yBot - 0.25], [xk, yTop + 0.25]], true);
    [yTop + 0.25, yBot - 0.25].forEach((yk) => {
      linea("rotulos", "guia", [[xk, yk], [xk + 0.12, yk]]);
      linea("rotulos", "simbolo", [[xk + 0.12, yk + 0.03], [xk + 0.18, yk], [xk + 0.12, yk - 0.03]], false, undefined, true);
    });
    texto("rotulos", `-${letra}`, [xk + 0.05, yTop + 0.33], "izq");
    // Cadena de cotas arriba, sobre las columnas: anchos de columna y luz libre, y el total
    const yCa = yTop + 0.6 + SEP;
    [[a0, a1], [a1, b0], [b0, b1]].forEach(([s0, s1]) => cotas.push({ vertical: false, a: x(s0), b: x(s1), pos: yCa, ref: yTop + 0.6, texto: formatoCota(s1 - s0) }));
    cotas.push({ vertical: false, a: x(a0), b: x(b1), pos: yCa + FILA, ref: yTop + 0.6, texto: formatoCota(b1 - a0) });
    const yCv = yBot - 0.35 - (rv.bastones_inf?.length ? 0.35 : 0);
    texto("titulos", `${v.id} (${formatoCota(v.b)}x${formatoCota(hb)})`, [(x(a0) + x(b1)) / 2, yCv - 0.45], "centro", "titulo");
    texto("rotulos", "ESC.=1/50", [(x(a0) + x(b1)) / 2, yCv - 0.72]);
    // Sección transversal a la derecha
    const xs0 = xN + 1.6, bb = v.b;
    linea("concreto", "contorno", [[xs0, yBot], [xs0 + bb, yBot], [xs0 + bb, yTop], [xs0, yTop]], false, undefined, true);
    linea("acero", "estribo", [[xs0 + rc, yBot + rc], [xs0 + bb - rc, yBot + rc], [xs0 + bb - rc, yTop - rc], [xs0 + rc, yTop - rc]], false, 0.0095, true);
    const fila3 = (n: number, y: number, db: number) => {
      const xs = n > 1 ? posiciones(xs0 + rc + 0.0095 + db / 2, xs0 + bb - rc - 0.0095 - db / 2, (bb - 2 * rc) / (n - 1) + 1e-6) : [xs0 + bb / 2];
      xs.slice(0, n).forEach((xb) => barras.push({ c: [xb, y], r: Math.max(0.006, db / 2) }));
    };
    if (sup) fila3(sup.n, yS, dS);
    if (inf) fila3(inf.n, yI, dI);
    // Bastones que pasan por el corte: en la segunda capa (o junto al corrido)
    const sCorte = a0 + (xk - x(a0));
    ([[rv.bastones_inf, yI, 1], [rv.bastones_sup, yS, -1]] as const).forEach(([lista, y0, dir]) => (lista ?? [])
      .filter((bq) => bq.x0 <= sCorte && sCorte <= bq.x1)
      .forEach((bq) => fila3(bq.n, y0 + dir * (bq.capa === 2 ? 0.045 : 0), diametroCm(bq.d) / 100)));
    cotas.push({ vertical: false, a: xs0, b: xs0 + bb, pos: yBot - SEP, ref: yBot, texto: formatoCota(bb) });
    cotas.push({ vertical: true, a: yBot, b: yTop, pos: xs0 + bb + SEP, ref: xs0 + bb, texto: formatoCota(hb) });
    texto("titulos", `SECCIÓN-${letra}`, [xs0 + bb / 2, yBot - SEP - 0.75], "centro", "titulo");
    yV = yCv - 2.4 - hb;
  });

  const xMax = Math.max(xT + wT, X1 + ext + SEP + 2 * FILA) + 0.5;
  return { nombre: "Cimentación", trazos, barras, textos, cotas, escala: ESCALA, caja: [X0 - ext - 2 * R_BURBUJA - 0.6, yV + 0.6, xMax, Y1 + ext + 2 * R_BURBUJA + 0.6] };
}
