import { create } from "zustand";
import { backend, modoBackend } from "../api/backend";
import { rectangulosSubseccion, seccionDeSubseccion, type SubseccionDiseno } from "../lib/subseccionMuro";
import type {
  ArmadoHorizontalMuro, BarraMuro, CargaMuro, CurvaMC, ExtraZonaMuro, MaterialesMuro, OpcionesArmadoMuro, OpcionesMuro, PanelMuro, ResultadoMuro, SeccionMuro,
  ZonaBordeMuro,
} from "../types/muroDTO";

/** Pestaña interna del panel «Muro» (las de P-M, como en columnas). */
export type PestanaMuro = "pm" | "mxmy" | "mc" | "bordes" | "cortante" | "elevacion" | "diseno" | "cargas";
/** Herramienta del editor de sección del muro. */
export type HerramientaMuro = "seleccion" | "barra" | "zona" | "malla" | "estribo" | "grapa" | "linea" | "rect";
/** Modo visual inferior del lienzo de sección. */
export type ModoLienzoMuro = "conf" | "armado" | "corte" | "franja" | "subsec" | "despiece" | "barras" | "cad";
/** Subsección de diseño a cortante resaltada en el modo CORTE. */
export type SubseccionMuro = "todas" | "2" | "3";
/** Filtro de direcciones en el modo FRANJA. */
export type FiltroFranjaMuro = "todos" | "M3" | "M2" | "0" | "180" | "90" | "270" | "biaxial";

export const DIAMETROS_MURO = ['6mm', '8mm', '3/8"', '12mm', '1/2"', '5/8"', '3/4"', '1"', '1 3/8"'];
export const AREA_BARRA: Record<string, number> = {
  '6mm': 0.28, '8mm': 0.5, '3/8"': 0.71, '12mm': 1.13, '1/2"': 1.29, '5/8"': 1.99, '3/4"': 2.84, '1"': 5.1, '1 3/8"': 10.06,
};
export const DIAM_CM: Record<string, number> = {
  '6mm': 0.60, '8mm': 0.80, '3/8"': 0.953, '12mm': 1.20, '1/2"': 1.27, '5/8"': 1.588, '3/4"': 1.905, '1"': 2.54, '1 3/8"': 3.581,
};

const OPCIONES_INICIALES: OpcionesMuro = {
  hm: 15, delta_u: null, R: 6, amplificacion_min: 1.5, d_horizontal: null, s_horizontal: null,
  d_estribo: '3/8"', norma_diagrama: "E.060", factor_desplazamiento: 1,
};
const ARMADO_INICIAL: OpcionesArmadoMuro = { d_borde: '3/4"', d_malla: '3/8"', s_malla: 20, s_borde: 15, largo_borde: null, rec_libre: 2.5, armado_h: "exterior" };

const distSegPunto = (x1: number, y1: number, x2: number, y2: number, px: number, py: number): number => {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-9) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
};

/** Recubrimiento libre de la malla del alma (cm): a la barra más cercana a la cara. */
export const REC_MALLA = 2.5;

/** Distancia (cm) de la cara del paño al centro de sus barras verticales de malla: con el acero horizontal por fuera
 *  («exterior»), la vertical va un diámetro horizontal más adentro. */
export const recMallaVertical = (p: PanelMuro, armado: ArmadoHorizontalMuro = p.armado_h ?? "exterior", dH = p.d_malla_h ?? '3/8"'): number =>
  REC_MALLA + (armado === "exterior" ? (DIAM_CM[dH] ?? 0.953) : 0) + (DIAM_CM[p.d_malla_v ?? '3/8"'] ?? 0.953) / 2;

/** Prolongación (cm) del extremo (x, y) del paño p: medio espesor del mayor paño no alineado que llega ahí. */
export const extensionPanel = (paneles: PanelMuro[], p: PanelMuro, x: number, y: number): number => {
  const lp = Math.hypot(p.x2 - p.x1, p.y2 - p.y1) || 1;
  const ux = (p.x2 - p.x1) / lp, uy = (p.y2 - p.y1) / lp;
  let ext = 0;
  for (const q of paneles) {
    if (q.id === p.id) continue;
    if (distSegPunto(q.x1, q.y1, q.x2, q.y2, x, y) < 1.0) {
      const lq = Math.hypot(q.x2 - q.x1, q.y2 - q.y1) || 1;
      const vx = (q.x2 - q.x1) / lq, vy = (q.y2 - q.y1) / lq;
      if (Math.abs(ux * vx + uy * vy) < 0.98) ext = Math.max(ext, q.t / 2);
    }
  }
  return ext;
};

/** Tramo (s0, s1) en cm sobre el eje del paño p, medido desde (x1, y1), del concreto continuo en su franja: el paño y los
 *  paños no alineados que lo tocan (motor: SeccionMuro.tramo_corte). En un encuentro cara a cara, donde los ejes no se
 *  cruzan, el cuadrado de la esquina también cuenta, aunque la prolongación del eje (extensionPanel) sea cero. */
export function tramoContinuo(paneles: PanelMuro[], p: PanelMuro): [number, number] {
  return franjaPanel(paneles, p).tramo;
}

/** Profundidad (cm) del encuentro en el extremo del paño: cuánto se meten en su franja los paños que llegan, medido desde
 *  la cara extrema del concreto continuo (en una esquina, el ancho del cuadrado común, se crucen o no los ejes). */
export function profundidadEncuentro(paneles: PanelMuro[], p: PanelMuro, extremo: 0 | 1): number {
  const [lo, hi] = franjaPanel(paneles, p).tramo, { otros } = franjaPanel(paneles, p, 1);
  const toca = otros.filter(([a, b]) => (extremo === 0 ? a <= lo + 1.5 : b >= hi - 1.5));
  if (!toca.length) return 0;
  return Math.max(0, extremo === 0 ? Math.max(...toca.map(([, b]) => b)) - 1 - lo : hi - Math.min(...toca.map(([a]) => a)) - 1);
}

/** Tramos de los paños no alineados dentro de la franja de p (sobre su eje) y el tramo continuo que forman con p. */
function franjaPanel(paneles: PanelMuro[], p: PanelMuro, holgura = 0): { tramo: [number, number]; otros: [number, number][] } {
  const L = Math.hypot(p.x2 - p.x1, p.y2 - p.y1) || 1, ux = (p.x2 - p.x1) / L, uy = (p.y2 - p.y1) / L, nx = -uy, ny = ux;
  // Con holgura, también cuentan los paños que solo tocan la franja por un costado (encuentro cara a cara)
  const h = holgura ? p.t / 2 + holgura : Math.max(p.t / 2 - 0.05, 0.1);
  const tramos: [number, number][] = [];
  for (const q of paneles) {
    if (q.id === p.id) continue;
    const lq = Math.hypot(q.x2 - q.x1, q.y2 - q.y1) || 1, vx = (q.x2 - q.x1) / lq, vy = (q.y2 - q.y1) / lq;
    if (Math.abs(ux * vx + uy * vy) >= 0.98) continue;                  // alineado: es otro tramo
    const e1 = extensionPanel(paneles, q, q.x1, q.y1) + holgura, e2 = extensionPanel(paneles, q, q.x2, q.y2) + holgura;
    const mx = -vy * (q.t / 2 + holgura), my = vx * (q.t / 2 + holgura);
    const a = [q.x1 - vx * e1, q.y1 - vy * e1], b = [q.x2 + vx * e2, q.y2 + vy * e2];
    // Rectángulo de q en coordenadas (s, o) de p, recortado a la franja |o| ≤ h (Sutherland-Hodgman)
    let poli = [[a[0] + mx, a[1] + my], [b[0] + mx, b[1] + my], [b[0] - mx, b[1] - my], [a[0] - mx, a[1] - my]]
      .map(([x, y]) => [(x - p.x1) * ux + (y - p.y1) * uy, (x - p.x1) * nx + (y - p.y1) * ny]);
    for (const [sg, lim] of [[1, h], [-1, h]] as const) {
      const dentro = (q2: number[]) => sg * q2[1] <= lim;
      const out: number[][] = [];
      poli.forEach((c, i) => {
        const d = poli[(i + 1) % poli.length], ic = dentro(c), id = dentro(d);
        if (ic) out.push(c);
        if (ic !== id) { const t = (sg * lim - c[1]) / (d[1] - c[1]); out.push([c[0] + t * (d[0] - c[0]), sg * lim]); }
      });
      poli = out;
      if (!poli.length) break;
    }
    if (poli.length) tramos.push([Math.min(...poli.map((c) => c[0])), Math.max(...poli.map((c) => c[0]))]);
  }
  let lo = -extensionPanel(paneles, p, p.x1, p.y1), hi = L + extensionPanel(paneles, p, p.x2, p.y2);
  for (let cambio = true; cambio;) {
    cambio = false;
    for (const [a, b] of tramos) {
      if (a > hi + 0.5 || b < lo - 0.5) continue;
      if (a < lo - 1e-6) { lo = a; cambio = true; }
      if (b > hi + 1e-6) { hi = b; cambio = true; }
    }
  }
  return { tramo: [lo, hi], otros: tramos.filter(([a, b]) => !(a > hi + 0.5 || b < lo - 0.5)) };
}

/** Columnas de barras de un elemento de borde entre ia e ib (cm sobre el eje del paño p): fijas en las filas de cada paño
 *  no alineado que cruza ese tramo (así las barras de la esquina quedan alineadas con las de la otra pierna de la L o T) y
 *  las demás repartidas por igual a ≤ sL. Motor: SeccionMuro.columnas_borde. */
export function columnasBorde(paneles: PanelMuro[], p: PanelMuro, ia: number, ib: number, rB: number, sL: number): number[] {
  const L = Math.hypot(p.x2 - p.x1, p.y2 - p.y1) || 1, ux = (p.x2 - p.x1) / L, uy = (p.y2 - p.y1) / L;
  const fijas = [ia, ib];
  for (const q of paneles) {
    if (q.id === p.id) continue;
    const lq = Math.hypot(q.x2 - q.x1, q.y2 - q.y1) || 1, vx = (q.x2 - q.x1) / lq, vy = (q.y2 - q.y1) / lq;
    const den = ux * vy - uy * vx;
    if (Math.abs(den) < 0.17) continue;                                   // casi alineado
    for (const o of [q.t / 2 - rB, -(q.t / 2 - rB)]) {
      // Fila de q (paralela a su eje, a o del eje) cortada con el eje de p
      const qx = q.x1 - vy * o, qy = q.y1 + vx * o;
      const s = ((qx - p.x1) * vy - (qy - p.y1) * vx) / den;
      const tq = ((qx - p.x1) * uy - (qy - p.y1) * ux) / den;            // dónde corta sobre q
      const e1 = extensionPanel(paneles, q, q.x1, q.y1), e2 = extensionPanel(paneles, q, q.x2, q.y2);
      if (s > ia + 3 && s < ib - 3 && tq >= -e1 - p.t / 2 - 1 && tq <= lq + e2 + p.t / 2 + 1) fijas.push(s);
    }
  }
  const f = [...fijas].sort((x, y) => x - y).filter((x, i, l) => i === 0 || x - l[i - 1] > 3);
  if (f[f.length - 1] < ib - 1e-6) f[f.length - 1] = ib;
  const out: number[] = [f[0]];
  for (let i = 0; i + 1 < f.length; i++) {
    const n = Math.max(1, Math.ceil((f[i + 1] - f[i]) / sL - 1e-9));
    for (let k = 1; k <= n; k++) out.push(f[i] + ((f[i + 1] - f[i]) * k) / n);
  }
  return out;
}

/** Separador del piso en la ubicación de una carga cuando el patrón se verifica con las fuerzas de varios pisos:
 *  «T2 · Bottom». El motor la trata como texto, así cada par y terna conserva de qué piso viene. */
export const SEP_PISO = " · ";
/** Piso y extremo de la ubicación de una carga («T2 · Bottom» → ["T2", "Bottom"]; «Bottom» → [null, "Bottom"]). */
export function partirUbicacion(u: string): [string | null, string] {
  const i = u.indexOf(SEP_PISO);
  return i < 0 ? [null, u] : [u.slice(0, i), u.slice(i + SEP_PISO.length)];
}
/** «T2 · Inferior» / «Superior»: el extremo con su piso, si lo trae. `corto`: «Inf.» / «Sup.». */
export function textoUbicacion(u: string, corto = false): string {
  const [piso, ext] = partirUbicacion(u);
  const t = /top|sup/i.test(ext) ? (corto ? "Sup." : "Superior") : /bot|inf/i.test(ext) ? (corto ? "Inf." : "Inferior") : ext;
  return piso ? `${piso}${SEP_PISO}${t}` : t;
}
const nivelDeId = (id: string) => id.slice(0, id.indexOf("|"));
/** «Nivel» de las secciones dibujadas en la app (sin ETABS): sus ids son «DIB|nombre». */
export const NIVEL_DIBUJO = "DIB";
export const esDibujada = (id: string | null | undefined): boolean => !!id && id.startsWith(`${NIVEL_DIBUJO}|`);
/** Paño nuevo dibujado (cm): eje y espesor. */
export interface PanoNuevo { x1: number; y1: number; x2: number; y2: number; t: number }

/** Identificador de zona que no usa ninguna otra (al borrar una zona y crear otra no debe repetirse el de una existente). */
export function idZonaLibre(zonas: { id: string }[]): string {
  const usados = new Set(zonas.map((z) => z.id));
  const mayor = Math.max(0, ...zonas.map((z) => Number(/^B(\d+)$/.exec(z.id)?.[1] ?? 0)));
  for (let n = mayor + 1; ; n++) if (!usados.has(`B${n}`)) return `B${n}`;
}

/** Renombra las zonas que repiten el identificador de otra (proyectos guardados con el defecto anterior). */
function desduplicarZonas(sec: SeccionMuro): void {
  const vistos = new Set<string>();
  sec.zonas.forEach((z) => {
    if (vistos.has(z.id)) {
      const viejo = z.id;
      z.id = idZonaLibre([...sec.zonas.filter((q) => q !== z), ...[...vistos].map((id) => ({ id }))]);
      // Sus barras llevan el identificador viejo: las que caen dentro de esta zona pasan al nuevo
      sec.barras.forEach((b) => { if (b.zona === viejo && z.poligono.length && dentro(z.poligono, b.x, b.y)) b.zona = z.id; });
    }
    vistos.add(z.id);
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

/** Posiciones (cm) de la malla vertical en un tramo libre [u, v] del alma: la primera y la última a una separación `s`
 *  del borde (elemento de borde o cara del paño vecino) y las demás repartidas por igual, sin pasar de `s`. */
export function posicionesMalla(u: number, v: number, s: number): number[] {
  const L = v - u;
  if (L <= s + 1e-6) return [];
  if (L < 2 * s - 1e-6) return [u + L / 2];
  const n = Math.ceil((L - 2 * s) / s - 1e-9);
  return n <= 0 ? [u + s] : Array.from({ length: n + 1 }, (_, k) => u + s + ((L - 2 * s) * k) / n);
}

/** Tramos del alma de un paño entre sus elementos de borde (cm sobre su eje): en un encuentro sin borde, el alma empieza
 *  en la cara del paño que llega. Cada tramo con sus posiciones de malla vertical. */
export function tramosMalla(sec: SeccionMuro, p: PanelMuro, ocupados?: [number, number][]): { u: number; v: number; pos: number[] }[] {
  const L = Math.hypot(p.x2 - p.x1, p.y2 - p.y1) || 1;
  const ux = (p.x2 - p.x1) / L, uy = (p.y2 - p.y1) / L;
  const e1 = extensionPanel(sec.paneles, p, p.x1, p.y1), e2 = extensionPanel(sec.paneles, p, p.x2, p.y2);
  const occ = (ocupados ?? sec.zonas.filter((z) => z.panel === p.id && z.poligono.length >= 3).map((z) => {
    const ss = z.poligono.map((q) => (q[0] - p.x1) * ux + (q[1] - p.y1) * uy);
    return [Math.min(...ss), Math.max(...ss)] as [number, number];
  })).concat(sec.zonas.filter((z) => z.panel !== p.id && z.poligono.length >= 3).flatMap((z) => {
    // El cuadrado de una esquina que quedó para la zona de otro paño tampoco es alma: sin malla
    const oo = z.poligono.map((q) => -(q[0] - p.x1) * uy + (q[1] - p.y1) * ux);
    if (Math.max(...oo) <= -p.t / 2 + 0.5 || Math.min(...oo) >= p.t / 2 - 0.5) return [];
    const ss = z.poligono.map((q) => (q[0] - p.x1) * ux + (q[1] - p.y1) * uy);
    return [[Math.min(...ss), Math.max(...ss)] as [number, number]];
  })).sort((a, b) => a[0] - b[0]);
  const s = Math.max(5, p.s_malla_v ?? 20);
  const out: { u: number; v: number; pos: number[] }[] = [];
  let cur = e1;
  const fin = L - e2;
  for (const [a, b] of occ) {
    if (a > cur + 1e-6) out.push({ u: cur, v: Math.min(a, fin), pos: [] });
    cur = Math.max(cur, b);
  }
  if (fin > cur + 1e-6) out.push({ u: cur, v: fin, pos: [] });
  return out.filter((t) => t.v - t.u > 1e-6).map((t) => ({ ...t, pos: posicionesMalla(t.u, t.v, s) }));
}

/** Zonas de borde sin solaparse (la misma regla del motor, SeccionMuro.recortar_zonas): en un encuentro el cuadrado
 *  común queda para la zona del paño más grueso (a igual espesor, la más larga) y la otra empieza en su cara. */
export function recortarZonas(rangos: { z: ZonaBordeMuro; p: PanelMuro; a: number; b: number }[]): Map<string, { a: number; b: number }> {
  const orden = rangos.map((_, k) => k).sort((i, j) => (rangos[j].p.t - rangos[i].p.t) || ((rangos[j].b - rangos[j].a) - (rangos[i].b - rangos[i].a)) || i - j);
  const hechos: number[][][] = [];
  const out = new Map<string, { a: number; b: number }>();
  for (const k of orden) {
    const { z, p } = rangos[k];
    let { a, b } = rangos[k];
    const L = Math.hypot(p.x2 - p.x1, p.y2 - p.y1) || 1, ux = (p.x2 - p.x1) / L, uy = (p.y2 - p.y1) / L, nx = -uy, ny = ux;
    for (const poly of hechos) {
      const ss = poly.map(([x, y]) => (x - p.x1) * ux + (y - p.y1) * uy), oo = poly.map(([x, y]) => (x - p.x1) * nx + (y - p.y1) * ny);
      if (Math.max(...oo) <= -p.t / 2 + 0.5 || Math.min(...oo) >= p.t / 2 - 0.5) continue;
      const qa = Math.min(...ss), qb = Math.max(...ss);
      if (qb <= a + 0.5 || qa >= b - 0.5) continue;
      if (qa <= a + 0.5) a = Math.max(a, qb);
      else if (qb >= b - 0.5) b = Math.min(b, qa);
      else if (qa - a >= b - qb) b = qa;
      else a = qb;
    }
    out.set(z.id, { a, b });
    if (b - a >= 5) hechos.push(([[a, -p.t / 2], [b, -p.t / 2], [b, p.t / 2], [a, p.t / 2]] as [number, number][]).map(([u, o]) => [p.x1 + ux * u + nx * o, p.y1 + uy * u + ny * o]));
  }
  return out;
}

/** Regenera geométricamente los polígonos de zonas y las barras de borde y malla a partir de los parámetros de cada ZonaBorde y Panel. */
export function regenerarArmadoSeccion(sec: SeccionMuro): void {
  desduplicarZonas(sec);
  const libres = sec.barras.filter((b) => b.zona === "libre");
  const candidatos: { x: number; y: number; d: string; zona: string }[] = [];

  // 1) Tramo de cada zona sobre el eje de su paño, con su largo pedido (en un encuentro, medido desde el extremo del eje
  //    prolongado: incluye el cuadrado común)
  const crudos: { z: ZonaBordeMuro; p: PanelMuro; a: number; b: number }[] = [];
  for (const p of sec.paneles) {
    const L = Math.hypot(p.x2 - p.x1, p.y2 - p.y1) || 1;
    const ux = (p.x2 - p.x1) / L, uy = (p.y2 - p.y1) / L;
    const [s0, s1] = tramoContinuo(sec.paneles, p);
    sec.zonas.filter((z) => z.panel === p.id).forEach((z, idx) => {
      let extremo = z.extremo;
      if (extremo === undefined) {
        if (z.poligono?.length) {
          const cx = z.poligono.reduce((a, q) => a + q[0], 0) / z.poligono.length;
          const cy = z.poligono.reduce((a, q) => a + q[1], 0) / z.poligono.length;
          extremo = (cx - p.x1) * ux + (cy - p.y1) * uy < L / 2 ? 0 : 1;
        } else {
          extremo = idx === 0 ? 0 : 1;
        }
        z.extremo = extremo;
      }
      const lb = Math.max(15, Math.min(s1 - s0, z.largo));
      let a = extremo === 0 ? s0 : Math.max(s0, s1 - lb);
      let b = extremo === 0 ? Math.min(s1, s0 + lb) : s1;
      // Elemento de borde intermedio: centrado en su abscisa, dentro del paño
      if (z.centro !== undefined && z.centro !== null) {
        const c = Math.max(s0 + lb / 2, Math.min(s1 - lb / 2, z.centro));
        z.centro = Math.round(c * 10) / 10;
        a = c - lb / 2; b = c + lb / 2;
      }
      z.largo = Math.round((b - a) * 10) / 10;
      crudos.push({ z, p, a, b });
    });
  }
  // 2) Sin solapes: en un encuentro el cuadrado común es de una sola zona (motor: SeccionMuro.recortar_zonas); una zona
  //    que queda dentro de otra se retira
  const tramos = recortarZonas(crudos);
  sec.zonas = sec.zonas.filter((z) => { const t = tramos.get(z.id); return !!t && t.b - t.a >= 5; });
  // Polígonos de todas las zonas antes de las barras: la malla de cada paño descuenta también las zonas de los otros
  crudos.forEach(({ z, p }) => {
    const t = tramos.get(z.id);
    if (!t || !sec.zonas.includes(z)) return;
    const L = Math.hypot(p.x2 - p.x1, p.y2 - p.y1) || 1, ux = (p.x2 - p.x1) / L, uy = (p.y2 - p.y1) / L, e = (z.espesor || p.t) / 2;
    z.poligono = ([[t.a, -e], [t.b, -e], [t.b, e], [t.a, e]] as [number, number][]).map(([u, o]) => [
      Math.round((p.x1 + ux * u - uy * o) * 1000) / 1000, Math.round((p.y1 + uy * u + ux * o) * 1000) / 1000]);
  });

  for (const p of sec.paneles) {
    const L = Math.hypot(p.x2 - p.x1, p.y2 - p.y1) || 1;
    const ux = (p.x2 - p.x1) / L, uy = (p.y2 - p.y1) / L;
    const nx = -uy, ny = ux;

    const zonasP = sec.zonas.filter((z) => z.panel === p.id);
    const ocupados: [number, number][] = [];

    zonasP.forEach((z) => {
      // Tramo ya recortado en los encuentros (paso 2): la zona no se monta sobre otra
      const tr = tramos.get(z.id);
      if (!tr) return;
      const { a, b } = tr;
      const t = z.espesor || p.t;
      z.espesor = t;
      ocupados.push([a, b]);

      const esq: [number, number][] = [[a, -t / 2], [b, -t / 2], [b, t / 2], [a, t / 2]];
      z.poligono = esq.map(([s, o]) => [
        Math.round((p.x1 + ux * s + nx * o) * 1000) / 1000,
        Math.round((p.y1 + uy * s + ny * o) * 1000) / 1000,
      ]);

      if (z.con_barras === false) return;

      const rec = z.rec_libre ?? 2.5;
      const dEst = DIAM_CM[z.d_estribo ?? '3/8"'] ?? 0.953;
      const dEsq = z.d_esquina || z.d || '3/4"';
      const dCaraB = z.d_borde_b || z.d || '3/4"';
      const dCaraL = z.d_borde_L || z.d || '3/4"';
      const sB = Math.max(5, z.s_b ?? 15);
      const sL = Math.max(5, z.s_L ?? 15);
      const rB = rec + dEst + (DIAM_CM[dEsq] ?? 1.905) / 2;

      const oMax = Math.max(0, t / 2 - rB);
      const nB = oMax > 0 ? Math.max(1, Math.ceil((2 * oMax) / sB - 1e-9)) : 1;
      const filas: number[] = [];
      for (let j = 0; j <= nB; j++) {
        filas.push(-oMax + (2 * oMax * j) / nB);
      }

      const ia = a + rB, ib = Math.max(a + rB, b - rB);
      const columnas = columnasBorde(sec.paneles, p, ia, ib, rB, sL);
      const nL = columnas.length - 1;
      // Filas intermedias solo en las columnas extremas, salvo que las caras queden a más de hx máx = mín(35, 2t/3):
      // entonces en todas, para que cada estribo lleve su grapa a lo largo (motor: SeccionMuro.armar)
      const mediasTodas = 2 * oMax > 35 + 1e-6;   // caras a más de 35 cm (E.060 21.6.4.2)
      for (let k = 0; k <= nL; k++) {
        const s = columnas[k];
        for (let j = 0; j < filas.length; j++) {
          const esExtL = k === 0 || k === nL;
          const esExtB = j === 0 || j === filas.length - 1;
          if (!esExtL && !esExtB && !mediasTodas) continue;
          const diam = esExtL && esExtB ? dEsq : esExtL ? dCaraB : dCaraL;
          const o = filas[j];
          candidatos.push({
            x: p.x1 + ux * s + nx * o,
            y: p.y1 + uy * s + ny * o,
            d: diam,
            zona: z.id,
          });
        }
      }
    });

    // Barras de malla vertical en cada tramo del alma entre elementos de borde
    const dMalla = p.d_malla_v ?? '3/8"';
    const cortinas = p.cortinas ?? 2;
    const rM = recMallaVertical(p);
    const filasM = cortinas >= 2 ? [-(p.t / 2 - rM), p.t / 2 - rM] : [0];
    for (const tramo of tramosMalla(sec, p, ocupados)) {
      for (const s of tramo.pos) {
        for (const o of filasM) {
          candidatos.push({
            x: p.x1 + ux * s + nx * o,
            y: p.y1 + uy * s + ny * o,
            d: dMalla,
            zona: "malla",
          });
        }
      }
    }
  }

  // Deduplicar encuentros conservando la barra de mayor área
  candidatos.sort((a, b) => (AREA_BARRA[b.d] ?? 0) - (AREA_BARRA[a.d] ?? 0));
  const unicos: typeof candidatos = [];
  for (const pt of candidatos) {
    if (unicos.every((q) => Math.hypot(pt.x - q.x, pt.y - q.y) > 3.5)) {
      unicos.push(pt);
    }
  }
  unicos.sort((a, b) => (Math.round(a.x * 10) - Math.round(b.x * 10)) || (Math.round(a.y * 10) - Math.round(b.y * 10)));
  const todas: BarraMuro[] = [
    ...unicos.map((u, i) => ({ id: i + 1, x: Math.round(u.x * 1000) / 1000, y: Math.round(u.y * 1000) / 1000, d: u.d, area: AREA_BARRA[u.d], zona: u.zona })),
    ...libres.map((b, i) => ({ ...b, id: unicos.length + i + 1, area: AREA_BARRA[b.d] })),
  ];
  sec.barras = todas;
  if (sec.propiedades) {
    const As = todas.reduce((acc, b) => acc + (AREA_BARRA[b.d] ?? 0), 0);
    sec.propiedades.As = Math.round(As * 100) / 100;
    sec.propiedades.rho = sec.propiedades.Ag > 0 ? Math.round((As / sec.propiedades.Ag) * 1e5) / 1e5 : 0;
  }
}

/** Lleva las barras verticales de malla del paño p de la fila a rAntes de la cara a la fila a rDespues (cm), sin
 *  regenerar el resto: así no se pierden los diámetros cambiados a mano. Solo mueve las que están en su fila. */
function desplazarMallaVertical(sec: SeccionMuro, p: PanelMuro, rAntes: number, rDespues: number): void {
  if ((p.cortinas ?? 2) < 2 || Math.abs(rAntes - rDespues) < 1e-6) return;
  const L = Math.hypot(p.x2 - p.x1, p.y2 - p.y1) || 1;
  const ux = (p.x2 - p.x1) / L, uy = (p.y2 - p.y1) / L, nx = -uy, ny = ux;
  const s0 = -extensionPanel(sec.paneles, p, p.x1, p.y1), s1 = L + extensionPanel(sec.paneles, p, p.x2, p.y2);
  const fila = p.t / 2 - rAntes;
  sec.barras.forEach((b) => {
    if (b.zona !== "malla") return;
    const s = (b.x - p.x1) * ux + (b.y - p.y1) * uy, o = (b.x - p.x1) * nx + (b.y - p.y1) * ny;
    if (s < s0 - 0.5 || s > s1 + 0.5 || Math.abs(Math.abs(o) - fila) > 0.6) return;
    const d = Math.sign(o) * (rAntes - rDespues);
    b.x = Math.round((b.x + nx * d) * 1000) / 1000;
    b.y = Math.round((b.y + ny * d) * 1000) / 1000;
  });
}

/** Retira los estribos y grapas dibujados a mano cuyas barras ya no existen; devuelve cuántos retiró. */
export function podarExtras(sec: SeccionMuro): number {
  let retiradas = 0;
  for (const z of sec.zonas) {
    if (!z.extras?.length) continue;
    const hay = (q: [number, number]) => sec.barras.some((b) => b.zona === z.id && Math.hypot(b.x - q[0], b.y - q[1]) < 2);
    const antes = z.extras.length;
    z.extras = z.extras.filter((e) => hay(e.a) && hay(e.b));
    retiradas += antes - z.extras.length;
  }
  return retiradas;
}

interface EstadoMuro {
  muroActivo: string | null;
  secciones: Record<string, SeccionMuro>;
  cargas: Record<string, CargaMuro[]>;
  fuenteCargas: Record<string, "demo" | "etabs" | "manual">;
  opciones: Record<string, OpcionesMuro>;
  resultados: Record<string, ResultadoMuro>;
  pendiente: Record<string, boolean>;
  errores: Record<string, string>;
  historial: Record<string, SeccionMuro[]>;
  materiales: MaterialesMuro;
  armado: OpcionesArmadoMuro;
  mc: { P: number; theta: number } | null;
  /** Pisos de una placa que comparten armado: id de cada piso → id del piso patrón (el patrón se incluye). Como los pisos
   *  típicos de columnas: el patrón se verifica con las fuerzas de todos y su sección es la de todos. */
  grupoDe: Record<string, string>;
  /** Subsección de diseño de cada placa compuesta (alma y alas efectivas, ACI 318-19 18.10.5.2); la del patrón vale
   *  para su grupo. Sin entrada o inactiva: se diseña la sección completa. */
  subsecciones: Record<string, SubseccionDiseno>;
  pestana: PestanaMuro;
  herramienta: HerramientaMuro;
  modoLienzo: ModoLienzoMuro;
  filtroFranja: FiltroFranjaMuro;
  /** Subsección de diseño a cortante que se resalta en el modo CORTE: todas, la del eje 2 (V2) o la del eje 3 (V3). */
  subseccion: SubseccionMuro;
  tipoFranja: "c" | "lconf";
  dBarraNueva: string;
  barraSel: number[];
  zonaSel: string | null;
  panelSel: string | null;
  verificarZona: boolean;
  ocupado: boolean;
  mensaje: string | null;

  seleccionar: (id: string) => Promise<void>;
  /** Espesor (cm) de los paños que se dibujan. */
  espesorNuevo: number;
  setEspesorNuevo: (t: number) => void;
  /** Sección nueva dibujada en la app (un paño de partida de 2.00 m) y la deja activa; devuelve su id. */
  nuevaSeccion: () => Promise<string>;
  /** Agrega una sección dibujada completa (de un archivo o de los ejemplos): arma su contorno y la deja en la lista;
   *  `activar`: la abre. Devuelve su id. */
  agregarSeccionDibujada: (sec: SeccionMuro, cargas?: CargaMuro[], opciones?: Partial<OpcionesMuro>, activar?: boolean) => Promise<string>;
  /** Agrega un paño a la sección activa: rearma el contorno (unión) y el armado de bordes y malla. */
  agregarPanel: (p: PanoNuevo) => Promise<[number, number]>;
  /** Quita un paño y sus zonas de borde de la sección activa. */
  quitarPanel: (idPanel: string) => Promise<void>;
  /** Cambia el espesor de un paño (rearma el contorno). */
  espesorPanel: (idPanel: string, t: number) => Promise<void>;
  calcular: () => Promise<void>;
  /** Diseña los pisos de una placa que aún no tienen resultado (sección con armado automático y las cargas de la fuente de
   *  la placa activa), sin cambiar la placa activa. Para la elevación de la altura total. Devuelve un resumen. */
  disenarPisos: (ids: string[]) => Promise<string>;
  /** Arma y diseña todas las placas del modelo con sus cargas (las que aún no tienen sección): para el plano y el 3D. */
  disenarTodas: () => Promise<string>;
  /** Pisos (ids) que comparten el armado de la placa activa, que pasa a ser su patrón; solo ella: armado propio. Copia la
   *  sección del patrón a los demás y la verifica con las fuerzas de todos. Devuelve un resumen. */
  agruparPisos: (ids: string[]) => Promise<string>;
  /** Pisos que comparten el armado de `id` (él incluido); [id] si tiene armado propio. */
  pisosDelGrupo: (id: string) => string[];
  /** Subsección de la placa activa (y de su grupo); deja el diseño pendiente. */
  setSubseccionDiseno: (sub: SubseccionDiseno) => void;
  setPestana: (p: PestanaMuro) => void;
  setHerramienta: (h: HerramientaMuro) => void;
  setModoLienzo: (m: ModoLienzoMuro) => void;
  setFiltroFranja: (f: FiltroFranjaMuro) => void;
  setSubseccion: (s: SubseccionMuro) => void;
  setTipoFranja: (t: "c" | "lconf") => void;
  setDBarraNueva: (d: string) => void;
  seleccionarBarras: (ids: number[]) => void;
  seleccionarZona: (id: string | null, verificar?: boolean) => void;
  seleccionarPanel: (id: string | null) => void;
  setVerificarZona: (v: boolean) => void;
  editarZona: (idZona: string, cambios: Partial<ZonaBordeMuro>, regenerar?: boolean) => void;
  eliminarZona: (idZona: string) => void;
  agregarZonaEnPanel: (idPanel: string, extremo: 0 | 1) => void;
  /** Elemento de borde intermedio centrado en la abscisa `s` (cm sobre el eje del paño, desde su inicio). */
  /** `anchoNudo`: en una T, el espesor del paño que llega; el borde lo abarca y sigue un largo normal a cada lado. */
  agregarZonaIntermedia: (idPanel: string, s: number, anchoNudo?: number) => void;
  agregarPieza: (idZona: string, extra: Omit<ExtraZonaMuro, "nombre">) => void;
  quitarPieza: (idZona: string, nombre: string) => void;
  restaurarGrapas: (idZona: string) => void;
  editarPanelMalla: (idPanel: string, cambios: Partial<PanelMuro>, regenerar?: boolean) => void;
  /** Acero horizontal del alma por dentro o por fuera de la vertical: en un paño o (sin idPanel) en todos y en el armado
   *  automático. Solo corre la malla vertical lo que cambia su recubrimiento. */
  setArmadoHorizontal: (armado: ArmadoHorizontalMuro, idPanel?: string) => void;
  rotarEjesAnalisis: (angulo: number) => Promise<void>;
  cambiarDiametro: (ids: number[], d: string) => void;
  quitarBarras: (ids: number[]) => void;
  agregarBarra: (x: number, y: number) => void;
  moverBarra: (id: number, x: number, y: number) => void;
  deshacer: () => void;
  armadoAutomatico: (op?: Partial<OpcionesArmadoMuro>) => Promise<void>;
  setMateriales: (m: Partial<MaterialesMuro>) => void;
  setOpciones: (o: Partial<OpcionesMuro>) => void;
  setCargas: (c: CargaMuro[]) => void;
  leerEtabs: () => Promise<void>;
  curvaMC: (P: number, theta: number) => Promise<CurvaMC | null>;
  enviarSap: () => Promise<string>;
}

const clonar = (s: SeccionMuro): SeccionMuro => JSON.parse(JSON.stringify(s)) as SeccionMuro;

export const useMuroStore = create<EstadoMuro>((set, get) => {
  /** Pisos que comparten el armado de `id` (él incluido); [id] si tiene armado propio. */
  const grupo = (id: string): string[] => {
    const g = get().grupoDe, p = g[id];
    return p ? Object.keys(g).filter((x) => g[x] === p) : [id];
  };
  const patronDe = (id: string) => get().grupoDe[id] ?? id;
  /** La sección `sec` para `id` y una copia para cada piso que comparte su armado. */
  const enGrupo = (id: string, sec: SeccionMuro): Record<string, SeccionMuro> =>
    Object.fromEntries(grupo(id).map((x) => [x, x === id ? sec : clonar(sec)]));
  const marcar = (ids: string[], v: boolean) => Object.fromEntries(ids.map((x) => [x, v]));

  /** Sección con armado automático y cargas de un piso que aún no está en la sesión (ETABS si su patrón las usa). */
  /** Diseño inicial con las cargas (motor: proponer_muro): bordes por flexocompresión, malla por corte, estribos y grapas.
   *  Sin cargas o si el motor no puede, queda la sección como vino. */
  const propuesta = async (id: string, sec: SeccionMuro, cargas: CargaMuro[]): Promise<SeccionMuro> => {
    if (!cargas.length) return sec;
    try {
      const op = { ...(get().opciones[id] ?? OPCIONES_INICIALES), d_horizontal: null, s_horizontal: null };
      return (await backend.muroProponer(sec, get().materiales, cargas, op, get().armado)).seccion;
    } catch {
      return sec;
    }
  };

  const cargarPiso = async (id: string, etabs: boolean): Promise<void> => {
    const r = await backend.muroSeccion(id, get().armado, null, get().materiales);
    let sec = r.seccion, cargas = r.cargas_demo, fuente: "demo" | "etabs" = "demo";
    if (etabs) {
      const c = await backend.muroCargasEtabs(id);
      if (c.cargas.length) {
        cargas = c.cargas; fuente = "etabs";
        if (c.angulo != null && Math.abs(c.angulo - sec.angulo) > 0.5) sec = (await backend.muroSeccion(id, get().armado, c.angulo, get().materiales)).seccion;
      }
    }
    set((s) => ({
      cargas: { ...s.cargas, [id]: cargas }, fuenteCargas: { ...s.fuenteCargas, [id]: fuente },
      opciones: { ...s.opciones, [id]: s.opciones[id] ?? { ...OPCIONES_INICIALES, hm: r.hm } },
    }));
    // Sección nueva: el armado sale de las cargas (el cortante del sismo fija la malla y los estribos)
    if (!get().secciones[id]) {
      const prop = await propuesta(id, sec, cargas);
      set((s) => ({ secciones: { ...s.secciones, [id]: s.secciones[id] ?? prop } }));
    }
  };

  /**
   * Diseña el piso `id`. Si comparte armado, diseña su patrón con las fuerzas de todos los pisos del grupo (cada carga con
   * su piso en la ubicación) y el resultado vale para todos: así el P-M del patrón engloba los pares y ternas de todas
   * sus alturas. Lanza el error del motor.
   */
  /** Cargas con que se diseña `id`: las suyas o, si comparte armado, las de todos los pisos del grupo («T2 · Bottom»). */
  const cargasDiseno = (id: string): CargaMuro[] => {
    const ids = grupo(id), s = get();
    return ids.length > 1
      ? ids.flatMap((x) => (s.cargas[x] ?? []).map((c) => ({ ...c, ubicacion: `${nivelDeId(x)}${SEP_PISO}${c.ubicacion ?? "Bottom"}` })))
      : (s.cargas[id] ?? []);
  };

  const disenarId = async (id: string, mc?: { P: number; theta: number }): Promise<ResultadoMuro> => {
    const ids = grupo(id), patron = patronDe(id);
    const etabs = get().fuenteCargas[patron] === "etabs";
    for (const x of ids) if (!get().secciones[x] || !get().cargas[x]) await cargarPiso(x, etabs);
    const s = get();
    const sec = s.secciones[patron];
    // Con subsección activa, el motor diseña solo el alma y sus alas efectivas
    const sub = s.subsecciones[patron];
    const hw = (s.opciones[patron]?.hm ?? OPCIONES_INICIALES.hm) * 100;
    const secDiseno = sub?.activa ? seccionDeSubseccion(sec, sub, hw) : sec;
    // Los pisos del grupo llevan la sección del patrón
    if (ids.length > 1) set((st) => ({ secciones: { ...st.secciones, ...Object.fromEntries(ids.filter((x) => x !== patron).map((x) => [x, clonar(sec)])) } }));
    const cargas = cargasDiseno(id);
    // La malla horizontal es la de cada paño: no se manda la anulación global (proyectos anteriores la traían)
    const r = await backend.disenarMuro(secDiseno, s.materiales, cargas, { ...(s.opciones[patron] ?? OPCIONES_INICIALES), d_horizontal: null, s_horizontal: null }, mc);
    set((st) => ({
      resultados: { ...st.resultados, ...Object.fromEntries(ids.map((x) => [x, r])) }, pendiente: { ...st.pendiente, ...marcar(ids, false) },
      errores: { ...st.errores, ...Object.fromEntries(ids.map((x) => [x, ""])) },
    }));
    return r;
  };

  /** Contorno de la sección (unión de sus paños) recentrado en su centroide: con el motor; sin él, los rectángulos. */
  const rehacerGeometria = async (sec: SeccionMuro): Promise<SeccionMuro> => {
    if (modoBackend() === "electron") {
      const r = await backend.muroGeometria(sec);
      regenerarArmadoSeccion(r.seccion);
      return r.seccion;
    }
    sec.poligonos = rectangulosSubseccion(sec.paneles);
    regenerarArmadoSeccion(sec);
    return sec;
  };
  /** Cambia la geometría (paños) de la sección activa y rearma contorno, zonas y malla; con historial y pendiente. */
  /** Devuelve cuánto se corrió la sección al recentrarla (cm), para seguir dibujando desde el mismo punto. */
  const editarGeometria = async (f: (s: SeccionMuro) => void): Promise<[number, number]> => {
    const id = get().muroActivo;
    const sec = id ? get().secciones[id] : undefined;
    if (!id || !sec) return [0, 0];
    const nueva = clonar(sec);
    f(nueva);
    if (!nueva.paneles.length) { set({ mensaje: "La sección necesita al menos un paño." }); return [0, 0]; }
    const ref = nueva.paneles[0], antes = [ref.x1, ref.y1];
    set({ ocupado: true });
    try {
      const lista = await rehacerGeometria(nueva);
      lista.barras.forEach((b, i) => { b.id = i + 1; b.area = AREA_BARRA[b.d]; });
      set((s) => ({
        secciones: { ...s.secciones, ...enGrupo(id, lista) }, pendiente: { ...s.pendiente, ...marcar(grupo(id), true) },
        historial: { ...s.historial, [id]: [...(s.historial[id] ?? []), sec].slice(-50) }, ocupado: false,
      }));
      const despues = lista.paneles.find((q) => q.id === ref.id);
      return despues ? [despues.x1 - antes[0], despues.y1 - antes[1]] : [0, 0];
    } catch (e) {
      set({ ocupado: false, mensaje: e instanceof Error ? e.message : String(e) });
      return [0, 0];
    }
  };

  /** Cambia la sección activa guardando la anterior en el historial; deja el diseño como pendiente. */
  const editar = (f: (s: SeccionMuro) => void) => {
    const id = get().muroActivo;
    const sec = id ? get().secciones[id] : undefined;
    if (!id || !sec) return;
    const nueva = clonar(sec);
    f(nueva);
    // Una pieza dibujada a mano se retira sola si desaparece la barra donde se apoyaba
    const retiradas = podarExtras(nueva);
    if (retiradas) set({ mensaje: `Se retiraron ${retiradas} estribo(s) o grapa(s) porque ya no existe una barra donde se apoyaban.` });
    nueva.barras.forEach((b, i) => { b.id = i + 1; b.area = AREA_BARRA[b.d]; });
    if (nueva.propiedades) {
      const As = nueva.barras.reduce((acc, b) => acc + (AREA_BARRA[b.d] ?? 0), 0);
      nueva.propiedades.As = Math.round(As * 100) / 100;
      nueva.propiedades.rho = nueva.propiedades.Ag > 0 ? Math.round((As / nueva.propiedades.Ag) * 1e5) / 1e5 : 0;
    }
    // Los pisos que comparten el armado reciben la misma sección
    set((s) => ({
      secciones: { ...s.secciones, ...enGrupo(id, nueva) }, pendiente: { ...s.pendiente, ...marcar(grupo(id), true) },
      historial: { ...s.historial, [id]: [...(s.historial[id] ?? []), sec].slice(-50) },
    }));
  };

  return {
    muroActivo: null, secciones: {}, cargas: {}, fuenteCargas: {}, opciones: {}, resultados: {}, pendiente: {}, errores: {},
    historial: {}, materiales: { fc: 210, fy: 4200 }, armado: ARMADO_INICIAL, mc: null, grupoDe: {}, subsecciones: {}, pestana: "pm",
    herramienta: "seleccion", modoLienzo: "conf",
    filtroFranja: "todos", subseccion: "todas", tipoFranja: "c", dBarraNueva: '5/8"', barraSel: [], zonaSel: null, panelSel: null,
    verificarZona: false, ocupado: false, mensaje: null,

    espesorNuevo: 25,
    setEspesorNuevo: (espesorNuevo) => set({ espesorNuevo: Math.max(5, espesorNuevo) }),

    nuevaSeccion: async () => {
      const usados = new Set(Object.keys(get().secciones));
      let n = 1;
      while (usados.has(`${NIVEL_DIBUJO}|S${n}`)) n++;
      const id = `${NIVEL_DIBUJO}|S${n}`, t = get().espesorNuevo;
      let sec: SeccionMuro = {
        nombre: `S${n}`, angulo: 0, origen: [0, 0], poligonos: [], zonas: [], barras: [],
        paneles: [{ id: "P1", x1: -100, y1: 0, x2: 100, y2: 0, t, d_malla_v: '3/8"', s_malla_v: 20, d_malla_h: '3/8"', s_malla_h: 20, cortinas: 2, eje_corte: "auto", armado_h: get().armado.armado_h ?? "exterior" }],
      };
      set({ ocupado: true });
      try {
        if (modoBackend() === "electron") {
          sec = (await backend.muroSeccionLibre(sec.paneles.map((p) => ({ id: p.id, x1: p.x1, y1: p.y1, x2: p.x2, y2: p.y2, t: p.t })), get().armado, get().materiales, sec.nombre)).seccion;
        } else {
          sec = await rehacerGeometria(sec);
        }
      } catch (e) {
        set({ ocupado: false, mensaje: e instanceof Error ? e.message : String(e) });
        return "";
      }
      set((s) => ({
        muroActivo: id, secciones: { ...s.secciones, [id]: sec }, cargas: { ...s.cargas, [id]: [] }, fuenteCargas: { ...s.fuenteCargas, [id]: "manual" },
        opciones: { ...s.opciones, [id]: { ...OPCIONES_INICIALES } }, pendiente: { ...s.pendiente, [id]: true }, errores: { ...s.errores, [id]: "" },
        ocupado: false, herramienta: "linea", modoLienzo: "conf", barraSel: [], zonaSel: null, panelSel: null, mc: null,
        mensaje: `Sección ${sec.nombre}: dibuje sus paños con líneas o rectángulos; luego defina bordes, alma y armado. Las cargas se ingresan en la pestaña Cargas.`,
      }));
      return id;
    },

    agregarSeccionDibujada: async (secIn, cargas = [], opciones = {}, activar = true) => {
      const base = (secIn.nombre || "S").replace(/[|]/g, "-");
      const usados = new Set(Object.keys(get().secciones));
      let id = `${NIVEL_DIBUJO}|${base}`;
      for (let k = 2; usados.has(id); k++) id = `${NIVEL_DIBUJO}|${base}-${k}`;
      const sec = await rehacerGeometria({ ...clonar(secIn), nombre: id.slice(NIVEL_DIBUJO.length + 1) });
      sec.barras.forEach((b, i) => { b.id = i + 1; b.area = AREA_BARRA[b.d]; });
      set((s) => ({
        secciones: { ...s.secciones, [id]: sec }, cargas: { ...s.cargas, [id]: cargas }, fuenteCargas: { ...s.fuenteCargas, [id]: "manual" },
        opciones: { ...s.opciones, [id]: { ...OPCIONES_INICIALES, ...opciones } }, pendiente: { ...s.pendiente, [id]: true },
        errores: { ...s.errores, [id]: "" },
        ...(activar ? { muroActivo: id, barraSel: [], zonaSel: null, panelSel: null, mc: null, herramienta: "seleccion" as HerramientaMuro } : {}),
      }));
      return id;
    },

    agregarPanel: async (q) => {
      if (Math.hypot(q.x2 - q.x1, q.y2 - q.y1) < 5) return [0, 0];
      return editarGeometria((s) => {
        const usados = new Set(s.paneles.map((p) => p.id));
        let n = s.paneles.length + 1;
        while (usados.has(`P${n}`)) n++;
        const base = s.paneles[s.paneles.length - 1];
        s.paneles.push({
          id: `P${n}`, x1: q.x1, y1: q.y1, x2: q.x2, y2: q.y2, t: q.t,
          d_malla_v: base?.d_malla_v ?? '3/8"', s_malla_v: base?.s_malla_v ?? 20, d_malla_h: base?.d_malla_h ?? '3/8"', s_malla_h: base?.s_malla_h ?? 20,
          cortinas: base?.cortinas ?? 2, eje_corte: "auto", armado_h: base?.armado_h ?? "exterior",
        });
      });
    },
    quitarPanel: async (idPanel) => {
      await editarGeometria((s) => {
        s.paneles = s.paneles.filter((p) => p.id !== idPanel);
        const zonas = new Set(s.zonas.filter((z) => z.panel === idPanel).map((z) => z.id));
        s.zonas = s.zonas.filter((z) => !zonas.has(z.id));
        s.barras = s.barras.filter((b) => !zonas.has(b.zona));
      });
      set({ panelSel: null });
    },
    espesorPanel: async (idPanel, t) => {
      await editarGeometria((s) => {
        const p = s.paneles.find((q) => q.id === idPanel);
        if (p) p.t = Math.max(5, t);
        s.zonas.filter((z) => z.panel === idPanel).forEach((z) => { z.espesor = Math.max(5, t); });
      });
    },

    seleccionar: async (id) => {
      set({ muroActivo: id, barraSel: [], zonaSel: null, panelSel: null, verificarZona: false, mc: null });
      if (modoBackend() !== "electron") {
        set((s) => ({ errores: { ...s.errores, [id]: "El diseño de muros requiere la app de escritorio (motor Python)." } }));
        return;
      }
      if (get().secciones[id]) {
        if (!get().resultados[id]) await get().calcular();
        return;
      }
      set({ ocupado: true });
      try {
        const r = await backend.muroSeccion(id, get().armado, null, get().materiales);
        set((s) => ({
          cargas: { ...s.cargas, [id]: r.cargas_demo },
          fuenteCargas: { ...s.fuenteCargas, [id]: "demo" }, opciones: { ...s.opciones, [id]: { ...OPCIONES_INICIALES, hm: r.hm } },
          errores: { ...s.errores, [id]: "" },
        }));
        // Armado inicial con las cargas: bordes, malla por corte, estribos y grapas (no solo los mínimos)
        const sec = await propuesta(id, r.seccion, r.cargas_demo);
        set((s) => ({ secciones: { ...s.secciones, [id]: sec } }));
      } catch (e) {
        set((s) => ({ ocupado: false, errores: { ...s.errores, [id]: e instanceof Error ? e.message : String(e) } }));
        return;
      }
      set({ ocupado: false });
      await get().calcular();
    },

    disenarPisos: async (ids) => {
      if (modoBackend() !== "electron") return "El diseño de muros requiere la app de escritorio (motor Python).";
      let hechos = 0;
      const fallas: string[] = [];
      set({ ocupado: true });
      for (const id of ids) {
        if (get().resultados[id] && !get().pendiente[id]) continue;      // también los que ya diseñó su patrón
        try {
          await disenarId(id);
          hechos++;
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          fallas.push(`${id.replace("|", " ")}: ${msg}`);
          set((s) => ({ errores: { ...s.errores, [id]: msg } }));
        }
      }
      set({ ocupado: false });
      return fallas.length ? `${hechos} diseño(s) hechos; sin diseñar: ${fallas.join("; ")}` : hechos ? `${hechos} diseño(s) hechos.` : "Todos los pisos ya estaban diseñados.";
    },

    disenarTodas: async () => {
      if (modoBackend() !== "electron") return "El diseño de muros requiere la app de escritorio (motor Python).";
      const lista = await backend.murosLista();
      set({ ocupado: true });
      try {
        for (const p of lista) if (!get().secciones[p.id]) await cargarPiso(p.id, get().fuenteCargas[p.id] === "etabs");
      } finally {
        set({ ocupado: false });
      }
      return get().disenarPisos(lista.map((p) => p.id));
    },

    pisosDelGrupo: (id) => grupo(id),

    setSubseccionDiseno: (sub) => set((s) => {
      const id = s.muroActivo;
      if (!id) return {};
      const ids = grupo(id);
      return {
        subsecciones: { ...s.subsecciones, ...Object.fromEntries(ids.map((x) => [x, sub])) },
        pendiente: { ...s.pendiente, ...marcar(ids, true) },
      };
    }),

    agruparPisos: async (marcados) => {
      const A = get().muroActivo;
      if (!A || !get().secciones[A]) return "";
      const lista = [...new Set([A, ...marcados])];
      // Se deshacen los grupos de la placa activa y de los pisos marcados; los que quedan fuera llevan armado propio
      const g = { ...get().grupoDe };
      const afectados = new Set([patronDe(A), ...lista.map(patronDe), ...lista]);
      const antes = Object.keys(g).filter((x) => afectados.has(g[x]) || lista.includes(x));
      antes.forEach((x) => { delete g[x]; });
      if (lista.length > 1) lista.forEach((x) => { g[x] = A; });
      const sueltos = antes.filter((x) => !lista.includes(x));
      set((s) => {
        const resultados = { ...s.resultados };
        sueltos.forEach((x) => { delete resultados[x]; });
        return { grupoDe: g, resultados, pendiente: { ...s.pendiente, ...marcar([...sueltos, ...lista], true) } };
      });
      if (modoBackend() !== "electron") return "Pisos agrupados: el diseño requiere la app de escritorio (motor Python).";
      set({ ocupado: true });
      try {
        const r = await disenarId(A, get().mc ?? undefined);
        set({ ocupado: false, mc: { P: r.momento_curvatura.P, theta: r.momento_curvatura.theta } });
        const nv = (ids: string[]) => ids.map(nivelDeId).join(", ");
        return lista.length > 1
          ? `${nv(lista)}: mismo armado que ${nivelDeId(A)} (patrón), verificado con las fuerzas de los ${lista.length} pisos · D/C ${r.resumen.dc_flexion.toFixed(2)}.`
          : `${nivelDeId(A)}: armado propio.${sueltos.length ? ` ${nv(sueltos)} también quedan con armado propio (sin recalcular).` : ""}`;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        set((s) => ({ ocupado: false, errores: { ...s.errores, [A]: msg } }));
        return msg;
      }
    },

    calcular: async () => {
      const { muroActivo: id, secciones, mc } = get();
      if (!id || !secciones[id]) return;
      set({ ocupado: true });
      try {
        const r = await disenarId(id, mc ?? undefined);
        set({ ocupado: false, mc: { P: r.momento_curvatura.P, theta: r.momento_curvatura.theta } });
      } catch (e) {
        set((s) => ({ ocupado: false, errores: { ...s.errores, [id]: e instanceof Error ? e.message : String(e) } }));
      }
    },

    setPestana: (pestana) => set({ pestana }),
    setHerramienta: (herramienta) => set({ herramienta, ...(herramienta !== "seleccion" ? { zonaSel: null, panelSel: null } : {}) }),
    setModoLienzo: (modoLienzo) => set({ modoLienzo, verificarZona: modoLienzo === "armado" }),
    setFiltroFranja: (filtroFranja) => set({ filtroFranja }),
    setSubseccion: (subseccion) => set({ subseccion }),
    setTipoFranja: (tipoFranja) => set({ tipoFranja }),
    setDBarraNueva: (dBarraNueva) => set({ dBarraNueva }),
    seleccionarBarras: (barraSel) => set({ barraSel, ...(barraSel.length ? { zonaSel: null, panelSel: null } : {}) }),
    seleccionarZona: (zonaSel, verificar) => set((s) => ({
      zonaSel, panelSel: null, barraSel: [],
      verificarZona: verificar !== undefined ? verificar : s.modoLienzo === "armado" ? true : s.verificarZona,
    })),
    seleccionarPanel: (panelSel) => set({ panelSel, zonaSel: null, barraSel: [] }),
    setVerificarZona: (verificarZona) => set({ verificarZona }),

    editarZona: (idZona, cambios, regenerar = true) => editar((s) => {
      const z = s.zonas.find((q) => q.id === idZona);
      if (!z) return;
      Object.assign(z, cambios);
      if (cambios.d && !cambios.d_esquina && !cambios.d_borde_b && !cambios.d_borde_L) {
        z.d_esquina = cambios.d;
        z.d_borde_b = cambios.d;
        z.d_borde_L = cambios.d;
      }
      if (regenerar) regenerarArmadoSeccion(s);
    }),

    eliminarZona: (idZona) => {
      editar((s) => {
        s.zonas = s.zonas.filter((z) => z.id !== idZona);
        regenerarArmadoSeccion(s);
      });
      set({ zonaSel: null, verificarZona: false });
    },

    agregarZonaEnPanel: (idPanel, extremo) => {
      let nuevoId = "";
      editar((s) => {
        const p = s.paneles.find((q) => q.id === idPanel);
        if (!p) return;
        const existente = s.zonas.find((z) => z.panel === idPanel && z.extremo === extremo && (z.centro === undefined || z.centro === null));
        if (existente) {
          nuevoId = existente.id;
          return;
        }
        nuevoId = idZonaLibre(s.zonas);
        // En un encuentro el largo se mide desde la cara del paño que llega (como el armado automático del motor)
        const lb = Math.max(25, Math.ceil((p.t + 10) / 5) * 5) + profundidadEncuentro(s.paneles, p, extremo);
        s.zonas.push({
          id: nuevoId, panel: p.id, poligono: [], largo: lb, espesor: p.t,
          d: '3/4"', tipo: "extremo", d_esquina: '3/4"', d_borde_b: '3/4"', d_borde_L: '3/4"',
          s_b: 15, s_L: 15, d_estribo: '3/8"', s_estribo: 12.5, rec_libre: 2.5,
          con_barras: true, n_estribos_cerrados: lb <= 60 ? 1 : 2, extremo,
        });
        regenerarArmadoSeccion(s);
      });
      if (nuevoId) set({ zonaSel: nuevoId, panelSel: null, herramienta: "seleccion" });
    },

    agregarZonaIntermedia: (idPanel, sCen, anchoNudo = 0) => {
      let nuevoId = "";
      editar((s) => {
        const p = s.paneles.find((q) => q.id === idPanel);
        if (!p) return;
        const L = Math.hypot(p.x2 - p.x1, p.y2 - p.y1);
        const base = Math.max(25, Math.ceil((p.t + 10) / 5) * 5);
        const lb = anchoNudo ? anchoNudo + 2 * base : base;
        nuevoId = idZonaLibre(s.zonas);
        s.zonas.push({
          id: nuevoId, panel: p.id, poligono: [], largo: lb, espesor: p.t,
          d: '3/4"', tipo: "intermedio", d_esquina: '3/4"', d_borde_b: '3/4"', d_borde_L: '3/4"',
          s_b: 15, s_L: 15, d_estribo: '3/8"', s_estribo: 12.5, rec_libre: 2.5,
          con_barras: true, n_estribos_cerrados: 1, extremo: sCen < L / 2 ? 0 : 1, centro: Math.round(sCen / 5) * 5,
        });
        regenerarArmadoSeccion(s);
      });
      if (nuevoId) set({ zonaSel: nuevoId, panelSel: null, herramienta: "seleccion" });
    },

    agregarPieza: (idZona, extra) => editar((s) => {
      const z = s.zonas.find((q) => q.id === idZona);
      if (!z) return;
      const usados = new Set((z.extras ?? []).map((e) => e.nombre));
      let n = 1;
      while (usados.has(`${z.id}-X${n}`)) n++;
      z.extras = [...(z.extras ?? []), { ...extra, nombre: `${z.id}-X${n}` }];
    }),

    /** Quita un estribo o grapa dibujado a mano, o una grapa de la regla automática (se recuerda su columna de barras). */
    quitarPieza: (idZona, nombre) => editar((s) => {
      const z = s.zonas.find((q) => q.id === idZona);
      if (!z) return;
      if (z.extras?.some((e) => e.nombre === nombre)) { z.extras = z.extras.filter((e) => e.nombre !== nombre); return; }
      const m = new RegExp(`^${z.id}-G(\\d+)$`).exec(nombre);
      if (m) z.grapas_omitidas = [...new Set([...(z.grapas_omitidas ?? []), Number(m[1]) - 1])].sort((a, b) => a - b);
    }),

    restaurarGrapas: (idZona) => editar((s) => {
      const z = s.zonas.find((q) => q.id === idZona);
      if (z) z.grapas_omitidas = [];
    }),

    editarPanelMalla: (idPanel, cambios, regenerar = true) => {
      editar((s) => {
        const p = s.paneles.find((q) => q.id === idPanel);
        if (!p) return;
        const rAntes = recMallaVertical(p);
        Object.assign(p, cambios);
        if (regenerar) regenerarArmadoSeccion(s);
        // Con la horizontal por fuera, su diámetro decide dónde va la vertical
        else desplazarMallaVertical(s, p, rAntes, recMallaVertical(p));
      });
    },

    setArmadoHorizontal: (armado, idPanel) => {
      const id = get().muroActivo;
      const sec = id ? get().secciones[id] : undefined;
      if (!idPanel) set((s) => ({ armado: { ...s.armado, armado_h: armado } }));
      if (!sec || sec.paneles.every((p) => (idPanel && p.id !== idPanel) || (p.armado_h ?? "exterior") === armado)) return;
      editar((s) => s.paneles.forEach((p) => {
        if (idPanel && p.id !== idPanel) return;
        desplazarMallaVertical(s, p, recMallaVertical(p), recMallaVertical(p, armado));
        p.armado_h = armado;
      }));
    },

    rotarEjesAnalisis: async (angulo) => {
      const id = get().muroActivo;
      if (!id) return;
      set({ ocupado: true });
      try {
        const r = await backend.muroSeccion(id, get().armado, angulo, get().materiales);
        const previa = get().secciones[id];
        set((s) => ({
          secciones: { ...s.secciones, ...enGrupo(id, r.seccion) }, ocupado: false, barraSel: [], zonaSel: null, panelSel: null,
          historial: previa ? { ...s.historial, [id]: [...(s.historial[id] ?? []), previa] } : s.historial,
        }));
        await get().calcular();
      } catch (e) {
        set({ ocupado: false, mensaje: e instanceof Error ? e.message : String(e) });
      }
    },

    cambiarDiametro: (ids, d) => editar((s) => s.barras.forEach((b: BarraMuro) => { if (ids.includes(b.id)) b.d = d; })),
    quitarBarras: (ids) => { editar((s) => { s.barras = s.barras.filter((b) => !ids.includes(b.id)); }); set({ barraSel: [] }); },
    agregarBarra: (x, y) => editar((s) => { s.barras.push({ id: 0, x, y, d: get().dBarraNueva, zona: "libre" }); }),
    moverBarra: (id, x, y) => editar((s) => { const b = s.barras.find((q) => q.id === id); if (b) { b.x = x; b.y = y; } }),
    deshacer: () => {
      const id = get().muroActivo;
      const h = id ? get().historial[id] : undefined;
      if (!id || !h?.length) return;
      set((s) => ({
        secciones: { ...s.secciones, ...enGrupo(id, h[h.length - 1]) }, historial: { ...s.historial, [id]: h.slice(0, -1) },
        pendiente: { ...s.pendiente, ...marcar(grupo(id), true) }, barraSel: [], zonaSel: null, panelSel: null,
      }));
    },

    armadoAutomatico: async (op) => {
      const id = get().muroActivo;
      if (!id) return;
      const armado = { ...get().armado, ...(op ?? {}) };
      set({ armado, ocupado: true });
      try {
        // Con cargas: diseño inicial (bordes, malla, estribos y grapas) sobre sus paños. Sin cargas: armado automático
        // de los paños de la sección dibujada o del pier de ETABS
        const previa = get().secciones[id];
        const cargas = cargasDiseno(id), patron = patronDe(id);
        const r = previa && cargas.length
          ? await backend.muroProponer(previa, get().materiales, cargas, { ...(get().opciones[patron] ?? OPCIONES_INICIALES), d_horizontal: null, s_horizontal: null }, armado)
          : esDibujada(id) && previa
          ? await backend.muroSeccionLibre(previa.paneles.map((p) => ({ id: p.id, x1: p.x1, y1: p.y1, x2: p.x2, y2: p.y2, t: p.t })), armado, get().materiales, previa.nombre)
          : await backend.muroSeccion(id, armado, null, get().materiales);
        set((s) => ({
          secciones: { ...s.secciones, ...enGrupo(id, r.seccion) }, ocupado: false, barraSel: [], zonaSel: null, panelSel: null,
          historial: previa ? { ...s.historial, [id]: [...(s.historial[id] ?? []), previa] } : s.historial,
        }));
        await get().calcular();
      } catch (e) {
        set({ ocupado: false, mensaje: e instanceof Error ? e.message : String(e) });
      }
    },

    setMateriales: (m) => set((s) => ({ materiales: { ...s.materiales, ...m }, pendiente: s.muroActivo ? { ...s.pendiente, ...marcar(grupo(s.muroActivo), true) } : s.pendiente })),
    // Las opciones del diseño son las del patrón: se cambian en todos los pisos del grupo
    setOpciones: (o) => set((s) => {
      const id = s.muroActivo;
      if (!id) return {};
      const ids = grupo(id);
      return {
        opciones: { ...s.opciones, ...Object.fromEntries(ids.map((x) => [x, { ...(s.opciones[x] ?? OPCIONES_INICIALES), ...o }])) },
        pendiente: { ...s.pendiente, ...marcar(ids, true) },
      };
    }),
    // Las cargas son las de cada piso; si comparte armado, el grupo queda pendiente
    setCargas: (c) => set((s) => {
      const id = s.muroActivo;
      if (!id) return {};
      return { cargas: { ...s.cargas, [id]: c }, fuenteCargas: { ...s.fuenteCargas, [id]: "manual" }, pendiente: { ...s.pendiente, ...marcar(grupo(id), true) } };
    }),

    leerEtabs: async () => {
      const id = get().muroActivo;
      if (!id) return;
      set({ ocupado: true });
      try {
        const r = await backend.muroCargasEtabs(id);
        if (!r.cargas.length) throw new Error("ETABS no devolvió fuerzas para este pier (¿modelo analizado y pier asignado?).");
        const sec = get().secciones[id];
        const giro = r.angulo != null && sec ? (((r.angulo - sec.angulo) % 360) + 360) % 360 : 0;
        if (sec && r.angulo != null && Math.min(giro, 360 - giro) > 0.5) {
          const nueva = await backend.muroSeccion(id, get().armado, r.angulo, get().materiales);
          set((s) => ({ secciones: { ...s.secciones, ...enGrupo(id, nueva.seccion) }, historial: { ...s.historial, [id]: [...(s.historial[id] ?? []), sec] } }));
        }
        // Los demás pisos del grupo también se verifican con sus fuerzas de ETABS
        const otros: Record<string, CargaMuro[]> = {};
        for (const x of grupo(id).filter((q) => q !== id)) {
          const c = await backend.muroCargasEtabs(x);
          if (c.cargas.length) otros[x] = c.cargas;
        }
        const leidos = [id, ...Object.keys(otros)];
        set((s) => ({
          cargas: { ...s.cargas, ...otros, [id]: r.cargas }, fuenteCargas: { ...s.fuenteCargas, ...Object.fromEntries(leidos.map((x) => [x, "etabs" as const])) },
          ocupado: false,
          mensaje: `${r.cargas.length} fuerzas leídas de ETABS${leidos.length > 1 ? ` (y las de ${leidos.length - 1} piso(s) del grupo)` : ""}${r.angulo != null ? ` · eje 2 del pier a ${r.angulo}°` : ""}.`,
        }));
        await get().calcular();
      } catch (e) {
        set({ ocupado: false, mensaje: e instanceof Error ? e.message : String(e) });
      }
    },

    curvaMC: async (P, theta) => {
      const { muroActivo: id, secciones, materiales } = get();
      if (!id || !secciones[id]) return null;
      set({ ocupado: true, mc: { P, theta } });
      try {
        const c = await backend.muroCurvaMC(secciones[id], materiales, P, theta);
        set((s) => {
          const r = s.resultados[id];
          return { ocupado: false, resultados: r ? { ...s.resultados, ...Object.fromEntries(grupo(id).map((x) => [x, { ...r, momento_curvatura: c }])) } : s.resultados };
        });
        return c;
      } catch (e) {
        set({ ocupado: false, mensaje: e instanceof Error ? e.message : String(e) });
        return null;
      }
    },

    enviarSap: async () => {
      const { muroActivo: id, secciones, materiales } = get();
      if (!id || !secciones[id]) return "Sin sección.";
      set({ ocupado: true });
      try {
        const nombre = esDibujada(id) ? secciones[id].nombre : id.replace("|", "_");
        const r = await backend.muroEnviarSap(secciones[id], materiales, nombre);
        set({ ocupado: false });
        return `Sección «${r.seccion}» en SAP2000 (${r.modelo}): ${r.barras} barras${r.fallas ? `, ${r.fallas} no se pudieron crear` : ""}.`;
      } catch (e) {
        set({ ocupado: false });
        return `SAP2000: ${e instanceof Error ? e.message : String(e)}`;
      }
    },
  };
});
