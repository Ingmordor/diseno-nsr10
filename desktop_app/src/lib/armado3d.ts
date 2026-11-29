// Refuerzo de vigas y columnas en coordenadas globales (m): una sola fuente para la vista 3D y el IFC.
//
// Vigas: barras del despiece (con las ediciones del usuario) y estribos en sus abscisas, dentro de la
// sección b×h bajo la cara superior del nivel. Columnas: barras en toda la altura del entrepiso y estribos /
// grapas en las cotas del confinamiento, más los del nudo (solo perimetrales) bajo la losa superior.

import { diamBarra } from "../engine/aceros";
import { recalcularCapacidad } from "../engine/capacidad";
import type { EdicionBarra, EdicionEstribo, Edificio, OffsetApoyo, PayloadDiseno, VigaEdificio } from "../types/beamDTO";
import type { Armado3DColumna } from "../types/columnaDTO";
import { dibujoFisico, recalculoFisico } from "./dibujoFisico";
import { puntoViga as puntoEje } from "./geometria";
import type { ColumnaBase } from "./cimentacion";
import { barrasDe, estribosVigaCim } from "./planoCimentacion";
import { gancho, posiciones } from "./planoZapata";
import type { VigaCimentacion, Zapata } from "../store/useCimentacionStore";
import type { ConfiguracionCimentacion, ResultadoCimentacion } from "../types/cimentacionDTO";
import type { SeccionMuro } from "../types/muroDTO";
import { diametroCm, piezasDeZona } from "./piezasMuro";
import { mallaHorizontal } from "./mallaHorizontalMuro";

export type P3 = [number, number, number];

export interface Refuerzo3D {
  elemento: "viga" | "columna" | "placa" | "zapata" | "vigaCim";
  idElemento: string;
  nombreElemento: string;
  nivel: string;
  tipo: "longitudinal" | "estribo";
  /** Diámetro nominal (m). */
  db: number;
  diametro: string;
  puntos: P3[];
  cerrada: boolean;
}

const cm = (v: number) => v / 100;
const dbM = (d: string) => cm(diamBarra(d.replace("Ø", "")) || 1.588);

/**
 * Refuerzo de un pórtico diseñado (barras y estribos editados incluidos), en el modelo físico cuando se da el edificio:
 * barras y estribos medidos desde las caras reales de los apoyos (`dibujoFisico`), sobre el eje real de la viga
 * (excentricidad del punto de inserción) y bajo su cara superior real.
 */
export function refuerzoViga(v: VigaEdificio, p: PayloadDiseno, zTop: number,
                             ediciones: Record<string, EdicionBarra> = {}, edEst: Record<number, EdicionEstribo> = {},
                             ed?: Edificio, offs: Record<string, OffsetApoyo> = {}): Refuerzo3D[] {
  const recDis = recalcularCapacidad(p, ediciones, edEst);
  const rec = ed ? recalculoFisico(recDis, dibujoFisico(p, v, ed, offs).mapa) : recDis;
  const exc = ed ? v.excentricidad ?? 0 : 0;
  if (ed) zTop += v.dz_superior ?? 0;
  const puntoViga = (vv: VigaEdificio, s: number, n = 0) => puntoEje(vv, s, n + exc);
  const out: Refuerzo3D[] = [];
  const tramo0 = p.tramos_render[0];
  const recLibre = cm(p.viga.config?.rec_libre ?? 4);
  const dbE = dbM(rec.estribos[0]?.diametro ?? '3/8"');
  const datosTramo = (x: number) => p.tramos_render.find((t) => x >= t.x_inicio - 1e-6 && x <= t.x_fin + 1e-6) ?? tramo0;
  const base = { elemento: "viga" as const, idElemento: v.id_viga, nombreElemento: v.label, nivel: v.nivel };

  rec.barras.forEach((b) => {
    const db = dbM(b.diametro);
    const t = datosTramo((b.x_inicio + b.x_fin) / 2);
    const B = cm(t.b_cm), H = cm(t.h_cm);
    const inset = recLibre + dbE + db / 2 + (b.capa > 1 ? (b.capa - 1) * (0.025 + db) : 0);
    const z = b.cara === "sup" ? zTop - inset : zTop - H + inset;
    const n = Math.max(1, b.cantidad);
    const ancho = B - 2 * (recLibre + dbE) - db;
    for (let k = 0; k < n; k++) {
      const off = n === 1 ? 0 : -ancho / 2 + (ancho * k) / (n - 1);
      const [xa, ya] = puntoViga(v, b.x_inicio, off), [xb, yb] = puntoViga(v, b.x_fin, off);
      const pts: P3[] = [[xa, ya, z], [xb, yb, z]];
      // ganchos de anclaje: pata vertical hacia el interior de la sección, con las puntas alineadas entre capas
      const inset1 = recLibre + dbE + dbM(p.resumen_diseno.corridas[b.cara].diametro) / 2;
      const punta = (g: number) => (b.cara === "sup" ? zTop - inset1 - Math.min(g, H - 2 * inset1) : zTop - H + inset1 + Math.min(g, H - 2 * inset1));
      if (b.gancho_inicio > 0) pts.unshift([xa, ya, punta(b.gancho_inicio)]);
      if (b.gancho_fin > 0) pts.push([xb, yb, punta(b.gancho_fin)]);
      out.push({ ...base, tipo: "longitudinal", db, diametro: b.diametro, puntos: pts, cerrada: false });
    }
  });

  rec.estribos.forEach((e) => {
    const t = p.tramos_render[e.tramo_idx] ?? tramo0;
    const B = cm(t.b_cm), H = cm(t.h_cm);
    const db = dbM(e.diametro);
    const hb = B / 2 - recLibre - db / 2, z1 = zTop - recLibre - db / 2, z0 = zTop - H + recLibre + db / 2;
    e.x_estribos.forEach((x) => {
      const pt = (n: number, z: number): P3 => { const [px, py] = puntoViga(v, x, n); return [px, py, z]; };
      out.push({ ...base, tipo: "estribo", db, diametro: e.diametro, cerrada: true,
        puntos: [pt(-hb, z0), pt(hb, z0), pt(hb, z1), pt(-hb, z1)] });
      // ramas interiores (3 o 4 ramas): grapas verticales repartidas en el ancho
      for (let k = 1; k < e.n_ramas - 1; k++) {
        const n = -hb + (2 * hb * k) / (e.n_ramas - 1);
        out.push({ ...base, tipo: "estribo", db, diametro: e.diametro, cerrada: false, puntos: [pt(n, z0), pt(n, z1)] });
      }
    });
  });
  return out;
}

/** Refuerzo de una columna diseñada (secciones en cm locales → coordenadas globales). */
export function refuerzoColumna(a: Armado3DColumna, zBase: number, zTop: number, off: OffsetApoyo = { dx: 0, dy: 0 }): Refuerzo3D[] {
  const ang = ((a.angulo ?? 0) * Math.PI) / 180, ca = Math.cos(ang), sa = Math.sin(ang);
  const g = (x: number, y: number, z: number): P3 => [a.x + off.dx + cm(x * ca - y * sa), a.y + off.dy + cm(x * sa + y * ca), z];
  const base = { elemento: "columna" as const, idElemento: a.id, nombreElemento: a.label, nivel: a.nivel };
  const out: Refuerzo3D[] = a.barras.map(([x, y, db]) => ({
    ...base, tipo: "longitudinal" as const, db: cm(db), diametro: "", cerrada: false, puntos: [g(x, y, zBase), g(x, y, zTop)],
  }));
  const zLibre = zBase, zNudo = zBase + a.hn;
  const seccion = (z: number, solo?: number[]) => a.piezas.forEach((p, i) => {
    if (solo && !solo.includes(i)) return;
    out.push({ ...base, tipo: "estribo", db: cm(p.db), diametro: "", cerrada: p.cerrada, puntos: p.puntos.map(([x, y]) => g(x, y, z)) });
  });
  a.posiciones.forEach((zc) => seccion(zLibre + cm(zc)));
  a.posiciones_nudo.forEach((zc) => seccion(zNudo + cm(zc), a.perimetrales));
  return out;
}

/** Todo el refuerzo diseñado del edificio, filtrado por tipo de elemento. */
export function refuerzoEdificio(
  ed: Edificio, opciones: { vigas: boolean; columnas: boolean },
  disenos: Record<string, PayloadDiseno>, ediciones: Record<string, Record<string, EdicionBarra>>,
  edicionesEstribos: Record<string, Record<number, EdicionEstribo>>,
  columnas: Record<string, Armado3DColumna>, offsets: Record<string, OffsetApoyo> = {},
): Refuerzo3D[] {
  const out: Refuerzo3D[] = [];
  const nivel = (n: string) => ed.niveles.find((q) => q.nombre === n);
  if (opciones.vigas) {
    ed.vigas.forEach((v) => {
      const p = disenos[v.id_viga];
      const nv = nivel(v.nivel);
      if (p && nv) out.push(...refuerzoViga(v, p, nv.z, ediciones[v.id_viga], edicionesEstribos[v.id_viga], ed, offsets));
    });
  }
  if (opciones.columnas) {
    Object.values(columnas).forEach((a) => {
      const nv = nivel(a.nivel);
      if (!nv) return;
      // Columna en su posición física: punto de inserción de ETABS más el movimiento en planta
      const c = ed.columnas.find((q) => q.id === a.id);
      const mov = offsets[a.id] ?? { dx: 0, dy: 0 };
      out.push(...refuerzoColumna(a, nv.z - nv.altura, nv.z, { dx: mov.dx + (c?.dx_fisico ?? 0), dy: mov.dy + (c?.dy_fisico ?? 0) }));
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Placas: las mismas piezas que su plano (lib/planoMuro.ts), repetidas en la altura del entrepiso

/**
 * Refuerzo de una placa en su entrepiso (de zBase a zTop, m): barras verticales en toda la altura, estribos y grapas de
 * cada elemento de borde (piezasDeZona) a su separación, y el acero horizontal de cada paño con sus ganchos y grifado
 * (mallaHorizontal) a la suya. La sección está en cm locales, centrada en `origen` (m) y girada `angulo` (eje 2).
 */
export function refuerzoPlaca(id: string, label: string, nivel: string, sec: SeccionMuro, zBase: number, zTop: number,
                              fc = 210, fy = 4200): Refuerzo3D[] {
  const a = (sec.angulo * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  const [ox, oy] = sec.origen;
  const g = (x: number, y: number, z: number): P3 => [ox + cm(x * ca - y * sa), oy + cm(x * sa + y * ca), z];
  const base = { elemento: "placa" as const, idElemento: id, nombreElemento: label, nivel };
  const out: Refuerzo3D[] = sec.barras.map((b) => ({
    ...base, tipo: "longitudinal" as const, db: cm(diametroCm(b.d)), diametro: b.d, cerrada: false, puntos: [g(b.x, b.y, zBase), g(b.x, b.y, zTop)],
  }));
  // Alturas a una separación s (m), de 5 cm sobre la base a 5 cm bajo el techo
  const alturas = (s: number) => { const zs: number[] = []; for (let z = zBase + 0.05; z <= zTop - 0.05 + 1e-6; z += Math.max(0.05, s)) zs.push(z); return zs; };
  sec.zonas.forEach((zona) => {
    const piezas = piezasDeZona(zona, sec);
    const d = zona.d_estribo ?? '3/8"';
    alturas(cm(zona.s_estribo ?? 10)).forEach((z) => piezas.forEach((p) => out.push({
      ...base, tipo: "estribo", db: cm(diametroCm(d)), diametro: d, cerrada: false, puntos: p.puntos.map(([x, y]) => g(x, y, z)),
    })));
  });
  mallaHorizontal(sec, fc, fy).forEach((b) => {
    const p = sec.paneles.find((q) => q.id === b.panel);
    alturas(cm(p?.s_malla_h ?? 20)).forEach((z) => out.push({
      ...base, tipo: "estribo", db: cm(b.db), diametro: b.d, cerrada: false, puntos: b.puntos.map(([x, y]) => g(x, y, z)),
    }));
  });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Cimentación: la misma parrilla y las mismas barras que el plano (lib/planoZapata.ts, lib/planoCimentacion.ts)

/** Parrilla de cada zapata y acero de cada viga de cimentación, con la cara superior en `zTop` (base del edificio). */
export function refuerzoCimentacion(
  zapatas: Zapata[], vigas: VigaCimentacion[], res: ResultadoCimentacion, cfg: ConfiguracionCimentacion, zTop: number,
  columnas: ColumnaBase[], nivel: string,
): Refuerzo3D[] {
  const out: Refuerzo3D[] = [];
  const rc = cfg.recubrimiento / 100;
  const barra = (elemento: Refuerzo3D["elemento"], id: string, d: string, puntos: P3[], tipo: Refuerzo3D["tipo"] = "longitudinal", cerrada = false) =>
    out.push({ elemento, idElemento: id, nombreElemento: id, nivel, tipo, db: dbM(d), diametro: `Ø${d}`, puntos, cerrada });
  zapatas.forEach((z) => {
    const r = res.zapatas[z.id];
    if (!r) return;
    const fx = r.flexion.x, fy = r.flexion.y;
    const zB = zTop - z.espesor;
    const capa = (f: typeof fx, eje: "x" | "y", zc: number, sup: boolean) => {
      const d = sup ? f.diametro_sup : f.diametro_inf, s = sup ? f.s_sup : f.s_inf;
      if (!d || !s) return;
      const g = !sup && f.gancho ? gancho(dbM(d)) * (sup ? -1 : 1) : 0;
      const [a0, a1, b0, b1] = eje === "x" ? [z.x0 + rc, z.x1 - rc, z.y0 + rc, z.y1 - rc] : [z.y0 + rc, z.y1 - rc, z.x0 + rc, z.x1 - rc];
      posiciones(b0, b1, s).forEach((t) => {
        const p = (u: number, w: number): P3 => (eje === "x" ? [u, t, w] : [t, u, w]);
        barra("zapata", z.id, d, g ? [p(a0, zc + g), p(a0, zc), p(a1, zc), p(a1, zc + g)] : [p(a0, zc), p(a1, zc)]);
      });
    };
    const dbx = fx.diametro_inf ? dbM(fx.diametro_inf) : 0.016, dby = fy.diametro_inf ? dbM(fy.diametro_inf) : 0.016;
    capa(fx, "x", zB + rc + dbx / 2, false);
    capa(fy, "y", zB + rc + dbx + dby / 2, false);
    if (fx.diametro_sup) capa(fx, "x", zTop - rc - dbM(fx.diametro_sup) / 2, true);
    if (fy.diametro_sup) capa(fy, "y", zTop - rc - dbM(fy.diametro_sup) / 2 - (fx.diametro_sup ? dbM(fx.diametro_sup) : 0), true);
  });
  vigas.forEach((v) => {
    const rv = res.vigas[v.id];
    const a = columnas.find((q) => q.c.id === v.colA), b = columnas.find((q) => q.c.id === v.colB);
    if (!rv || !a || !b) return;
    const L = Math.hypot(b.cx - a.cx, b.cy - a.cy) || 1, ux = (b.cx - a.cx) / L, uy = (b.cy - a.cy) / L, nx = -uy, ny = ux;
    const proy = (pz: [number, number][]) => { const s = pz.map((q) => (q[0] - a.cx) * ux + (q[1] - a.cy) * uy); return [Math.min(...s), Math.max(...s)]; };
    const s0 = proy(a.huella)[0] + rc, s1 = proy(b.huella)[1] - rc;
    const P = (s: number, t: number, zz: number): P3 => [a.cx + ux * s + nx * t, a.cy + uy * s + ny * t, zz];
    const fila = (txt: string | null, superior: boolean) => {
      const q = barrasDe(txt);
      if (!q) return;
      const db = dbM(q.d), zc = superior ? zTop - rc - 0.0095 - db / 2 : zTop - v.h + rc + 0.0095 + db / 2, g = gancho(db) * (superior ? -1 : 1);
      const t0 = v.b / 2 - rc - 0.0095 - db / 2;
      const ts = q.n > 1 ? Array.from({ length: q.n }, (_, i) => -t0 + (2 * t0 * i) / (q.n - 1)) : [0];
      ts.forEach((t) => barra("vigaCim", v.id, q.d, [P(s0, t, zc + g), P(s0, t, zc), P(s1, t, zc), P(s1, t, zc + g)]));
    };
    fila(rv.armado_sup, true);
    fila(rv.armado_inf, false);
    const est = estribosVigaCim(rv, v.h), w = v.b / 2 - rc, zi = zTop - v.h + rc, zs = zTop - rc;
    const [la, lb] = [proy(a.huella)[1], proy(b.huella)[0]];
    for (let s = la + 0.05; s <= lb - 0.05 + 1e-6; s += est.s) barra("vigaCim", v.id, '3/8"', [P(s, -w, zi), P(s, w, zi), P(s, w, zs), P(s, -w, zs)], "estribo", true);
  });
  return out;
}
