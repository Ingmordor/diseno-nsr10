// Geometría de un tramo de escalera (types/escaleraDTO.ts) y sus valores de partida. Una sola regla para el dibujo
// (lib/planoEscalera.ts), los diagramas y el motor (motor/escaleras/diseno.py usa las mismas x).
//
// Sistema del tramo, en metros, siempre subiendo hacia la derecha (el sentido se aplica al final, en espejo):
// x = 0 en la cara interior del apoyo inferior (en el primer contrapaso si no hay descanso inferior) e y = 0 en el nivel
// de arranque. La rampa va del primer contrapaso (sA) al último (sB = sA + (n − 1)·p) y el descanso superior hasta sC. Con
// el descanso inferior partido, el primer contrapaso es su sobreespesor: la rampa arranca en y = cp y mide (n − 2)·p.
import type { ApoyoEscalera, ConfiguracionEscaleras, Escalera, ParamsEscaleras, TipoApoyo } from "../types/escaleraDTO";
import type { P2 } from "./piezasTransversales";

export interface GeoEscalera {
  cp: number; tan: number; cos: number; sin: number;
  sA: number; sB: number; sC: number;
  /** Contrapasos de la rampa y nivel de donde arranca (cp con el descanso inferior partido). */
  nr: number; z0: number;
  /** El primer contrapaso es el sobreespesor del descanso inferior. */
  partido: boolean;
  /** Espesor de cada descanso y largo del sobreespesor de cada uno (0: no hay). */
  t1: number; t2: number; lp1: number; lp2: number;
  /** x del quiebre del fondo en cada descanso. */
  kL: number; kU: number;
  /** Borde del descanso inferior partido bajo la rampa (el del dado, si lo hay). */
  xD: number;
  /** Borde exterior del concreto del tramo en cada extremo. */
  xE1: number; xE2: number;
  /** Muñón de arranque: ancho y profundidad bajo el piso (0 si no hay). */
  m: number; hs: number;
  /** Nivel del fondo de la rampa en x. */
  fondo: (x: number) => number;
  /** Casco del tramo: polígono cerrado (perfil de pasos y fondo). */
  contorno: P2[];
}

/** Ancho del muñón que sube del cimiento al piso. */
export const anchoMunon = (a: ApoyoEscalera): number => (a.m && a.m > 0 ? Math.min(a.m, a.b) : a.b);

export function geoEscalera(e: Escalera): GeoEscalera {
  const cp = e.H / e.n, hip = Math.hypot(e.p, cp), cos = e.p / hip, sin = cp / hip, tan = cp / e.p;
  const partido = e.L1 > 0 && (e.quiebre === "partido" || e.quiebre === "dado"), z0 = partido ? cp : 0, nr = e.n - (partido ? 1 : 0);
  const t = e.t, H = e.H, t1 = e.t1 || t, t2 = e.t2 || t;
  const sA = e.L1, sB = sA + (nr - 1) * e.p, sC = sB + e.L2;
  const fondo = (x: number) => z0 + (x - sA) * tan - t / cos;
  const xFondo = (y: number) => sA + (y - z0 + t / cos) / tan;
  const kL = xFondo(-t1), kU = xFondo(H - t2);
  const xD = !partido ? sA : e.quiebre === "dado" ? sA + (e.b_dado || 0.25) : Math.max(sA, xFondo(0));
  const lp1 = partido ? Math.min(e.Lp1 || e.L1 / 2, e.L1) : 0, lp2 = e.partido_sup && e.L2 > 0 ? Math.min(e.Lp2 || e.L2 / 2, e.L2) : 0;
  const a = e.apoyo_inf, b = e.apoyo_sup;
  const xE1 = e.L1 > 0 && a.tipo === "muro" ? -a.b : 0;
  const xE2 = e.L2 > 0 && b.tipo === "muro" ? sC + b.b : sC;
  const hs = a.tipo === "cimiento" ? Math.max(a.h - Math.max(a.e, 0), 0) : 0, m = a.tipo === "cimiento" ? anchoMunon(a) : 0;
  // Perfil superior: descanso (con su sobreespesor), pasos y descanso
  const arriba: P2[] = [[xE1, 0]];
  if (partido) arriba.push([sA - lp1, 0], [sA - lp1, cp]);
  for (let k = 1; k <= nr; k++) { const x = sA + (k - 1) * e.p; arriba.push([x, z0 + (k - 1) * cp], [x, z0 + k * cp]); }
  // Extremo superior y fondo, de derecha a izquierda
  const abajo: P2[] = [];
  if (e.L2 > 0) {
    if (lp2) abajo.push([sC - lp2, H], [sC - lp2, H + cp], [sC, H + cp], [sC, H]);
    abajo.push([xE2, H], [xE2, H - t2], [kU, H - t2]);
  } else {
    // Llega a una viga o a una losa: hasta su cara o, si es menos peraltada que la rampa, por debajo de ella
    const yB = H - Math.max(b.h, 0.05);
    if (fondo(sB) >= yB) abajo.push([sB, fondo(sB)]);
    else abajo.push([sB, yB], [xFondo(yB), yB]);
  }
  if (partido) abajo.push([xD, fondo(xD)], [xD, -t1], [xE1, -t1]);
  else if (e.L1 > 0) abajo.push([kL, -t1], [xE1, -t1]);
  else if (a.tipo === "cimiento") {
    // Arranque: el fondo de la rampa muere en la cara del muñón (o en el piso, si el muñón es más angosto)
    if (fondo(m) >= 0) abajo.push([m, fondo(m)]); else abajo.push([xFondo(0), 0], [m, 0]);
    if (hs > 0) abajo.push([m, -hs], [0, -hs]);
  } else abajo.push([0, fondo(0)]);      // arranca de la cara de una viga o del borde de una losa
  const contorno = [...arriba, ...abajo].filter((q, i, qs) => !i || Math.hypot(q[0] - qs[i - 1][0], q[1] - qs[i - 1][1]) > 1e-9);
  return { cp, tan, cos, sin, sA, sB, sC, nr, z0, partido, t1, t2, lp1, lp2, kL, kU, xD, xE1, xE2, m, hs, fondo, contorno };
}

/** Valores de partida de cada tipo de apoyo. */
export const APOYO_DEFECTO: Record<TipoApoyo, ApoyoEscalera> = {
  cimiento: { tipo: "cimiento", b: 0.50, h: 0.80, e: 0.50, m: 0 },
  muro: { tipo: "muro", b: 0.13, h: 0, e: 0 },
  viga: { tipo: "viga", b: 0.25, h: 0.20, e: 0.20 },
  losa: { tipo: "losa", b: 0, h: 0.20, e: 0 },
  placa: { tipo: "placa", b: 0.25, h: 0, e: 0 },
  junta: { tipo: "junta", b: 0.25, h: 0.13, e: 0 },
};

/** Apoyos que admite un extremo: con descanso, muro, viga, losa, placa o junta; la rampa sola arranca de un cimiento, una
 *  viga o una losa y llega a una viga o a una losa. */
export function apoyosValidos(e: Pick<Escalera, "L1" | "L2">, extremo: "inf" | "sup"): TipoApoyo[] {
  if (extremo === "inf") return e.L1 > 0 ? ["muro", "viga", "losa", "placa", "junta"] : ["cimiento", "viga", "losa"];
  return e.L2 > 0 ? ["muro", "viga", "losa", "placa", "junta"] : ["viga", "losa"];
}

/** Casos de partida, los de los planos de detalle. */
export type FormaEscalera = "arranque" | "arranque_losa" | "llegada" | "descansos" | "partido" | "dado" | "rampa";
export const FORMAS: { id: FormaEscalera; nombre: string }[] = [
  { id: "arranque", nombre: "Arranque en cimiento y descanso" },
  { id: "arranque_losa", nombre: "Arranque en losa y descanso" },
  { id: "llegada", nombre: "Descanso y llegada a losa" },
  { id: "descansos", nombre: "Descanso, rampa y descanso" },
  { id: "partido", nombre: "Descanso partido sobre tabique, con junta" },
  { id: "dado", nombre: "Descanso partido con dado" },
  { id: "rampa", nombre: "Solo rampa" },
];

/** Ancho de la escalera (m) cuando el tramo no lo fija. */
export const ANCHO_ESCALERA = 1.20;

const BASE = { n: 8, H: 1.40, p: 0.25, t: 0.15, cm: 0.10, cv: 0.20, npt: 0, sentido: 1 as const, armado: {} };
const apoyo = (t: TipoApoyo, c: Partial<ApoyoEscalera> = {}): ApoyoEscalera => ({ ...APOYO_DEFECTO[t], ...c });

export function nuevaEscalera(forma: FormaEscalera, numero: number): Escalera {
  const comun = { ...BASE, id: `E-${numero}`, nombre: `TRAMO ${numero}`, nivel: "" };
  switch (forma) {
    case "arranque": return { ...comun, nivel: "1ER PISO", L1: 0, L2: 1.20, apoyo_inf: apoyo("cimiento"), apoyo_sup: apoyo("muro") };
    case "arranque_losa": return { ...comun, L1: 0, L2: 1.20, acabado: 0.05, apoyo_inf: apoyo("viga"), apoyo_sup: apoyo("muro") };
    case "llegada": return { ...comun, L1: 1.20, L2: 0, acabado: 0.05, apoyo_inf: apoyo("muro"), apoyo_sup: apoyo("viga") };
    case "descansos": return { ...comun, n: 4, H: 0.70, L1: 1.20, L2: 1.20, apoyo_inf: apoyo("muro"), apoyo_sup: apoyo("muro") };
    case "partido": return { ...comun, L1: 1.20, L2: 0, acabado: 0.05, quiebre: "partido", apoyo_inf: apoyo("junta"), apoyo_sup: apoyo("viga") };
    case "dado": return { ...comun, n: 5, H: 0.875, L1: 1.20, L2: 1.20, t2: 0.20, acabado: 0.05, quiebre: "dado", b_dado: 0.25, apoyo_inf: apoyo("muro"), apoyo_sup: apoyo("viga", { h: 0.40 }) };
    default: return { ...comun, nivel: "1ER PISO", L1: 0, L2: 0, acabado: 0.05, apoyo_inf: apoyo("cimiento"), apoyo_sup: apoyo("viga") };
  }
}

/** Escalera de dos tramos con el descanso común en una viga («tramos típicos»): sube desde la losa hasta el descanso y
 *  el segundo sale de él en sentido contrario hasta la losa de arriba. */
export function nuevoPar(numero: number): [Escalera, Escalera] {
  const losa = apoyo("losa", { h: 0.20 }), viga = apoyo("viga", { b: 0.25, h: 0.50, e: 0 });
  const a: Escalera = { ...BASE, id: `E-${numero}`, nombre: `TRAMO ${numero}`, nivel: "", L1: 0, L2: 1.20, t2: 0.20, apoyo_inf: losa, apoyo_sup: viga };
  const b: Escalera = { ...BASE, id: `E-${numero + 1}`, nombre: `TRAMO ${numero + 1}`, nivel: "", L1: 0, L2: 0, apoyo_inf: viga, apoyo_sup: { ...losa }, sobre: a.id };
  return [a, sincronizado(b, a)];
}

/** Caso de un tramo, por sus descansos, su arranque y su quiebre. */
export function formaDe(e: Pick<Escalera, "L1" | "L2" | "quiebre" | "apoyo_inf">): FormaEscalera {
  if (e.L1 <= 0) return e.L2 > 0 ? (e.apoyo_inf.tipo === "cimiento" ? "arranque" : "arranque_losa") : "rampa";
  return e.quiebre === "dado" ? "dado" : e.quiebre === "partido" ? "partido" : e.L2 > 0 ? "descansos" : "llegada";
}

/** El tramo llevado a otro caso: conserva pasos, cargas, armado y las medidas que el caso nuevo también tiene. */
export function conForma(e: Escalera, forma: FormaEscalera): Escalera {
  const b = nuevaEscalera(forma, 1), antes = formaDe(e);
  if (antes === forma) return e;
  const sirve = (a: ApoyoEscalera, extremo: "inf" | "sup") => apoyosValidos(b, extremo).includes(a.tipo);
  const propioInf = forma === "partido" || forma === "arranque" || forma === "arranque_losa" || antes === "partido";
  return {
    ...e, L1: b.L1 ? e.L1 || b.L1 : 0, L2: b.L2 ? e.L2 || b.L2 : 0, quiebre: b.quiebre ?? "losa", b_dado: e.b_dado ?? b.b_dado, acabado: e.acabado ?? b.acabado,
    t2: forma === "dado" ? e.t2 || b.t2 : e.t2,
    apoyo_inf: !propioInf && sirve(e.apoyo_inf, "inf") ? e.apoyo_inf : b.apoyo_inf, apoyo_sup: sirve(e.apoyo_sup, "sup") ? e.apoyo_sup : b.apoyo_sup,
  };
}

/** El tramo con sus apoyos corregidos a los que admite cada extremo (al quitar o poner un descanso). */
export function conApoyosValidos(e: Escalera): Escalera {
  const corrige = (a: ApoyoEscalera, extremo: "inf" | "sup"): ApoyoEscalera => {
    const v = apoyosValidos(e, extremo);
    return v.includes(a.tipo) ? a : { ...APOYO_DEFECTO[v[0]] };
  };
  return { ...e, apoyo_inf: corrige(e.apoyo_inf, "inf"), apoyo_sup: corrige(e.apoyo_sup, "sup") };
}

/** Tramos de cuyo descanso superior puede salir `e`: con descanso superior, que no salen de otro ni tienen ya uno encima. */
export const tramosBase = (e: Escalera, todos: Escalera[]): Escalera[] =>
  todos.filter((q) => q.id !== e.id && q.L2 > 0 && !q.sobre && !todos.some((o) => o.sobre === q.id && o.id !== e.id) && !todos.some((o) => o.sobre === e.id));

/** El tramo `b` que sale del descanso superior de `a`: ese descanso es su descanso inferior (largo, espesor y apoyo), arranca
 *  en la losa (sin partir) y sube en sentido contrario. */
export const sincronizado = (b: Escalera, a: Escalera): Escalera =>
  ({ ...b, L1: a.L2, t1: a.t2 || 0, apoyo_inf: { ...a.apoyo_sup }, quiebre: "losa", sentido: (a.sentido === -1 ? 1 : -1) as 1 | -1, npt: a.npt + a.H });

/** Todos los tramos con los que salen de otro al día con su descanso; un enlace roto (el otro ya no sirve) se quita. */
export function sincronizar(todos: Escalera[]): Escalera[] {
  return todos.map((q) => {
    if (!q.sobre) return q;
    const a = todos.find((o) => o.id === q.sobre);
    if (!a || a.L2 <= 0 || a.sobre) { const { sobre: _s, ...resto } = q; return resto; }
    const s = sincronizado(q, a);
    return JSON.stringify(s) === JSON.stringify(q) ? q : s;
  });
}

/** El tramo con un dato de detalle cambiado desde su cota en el dibujo (lib/planoEscalera.ts: «tramo|dato»): `delta` es lo
 *  que cambió la medida (m). Cada cota cambia solo lo que mide y las demás de su cadena quedan como estaban, como al editar
 *  una cota en AutoCAD (más ciclópeo: el muñón queda y el fondo baja). Null si el dato no se edita en el dibujo. */
export function cambioPorCota(e: Escalera, campo: string, delta: number): Partial<Escalera> | null {
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  if (campo.includes(".")) {
    const [ext, dato] = campo.split("."), k = ext === "inf" ? "apoyo_inf" : "apoyo_sup", a = e[k], cim = a.tipo === "cimiento";
    const con = (c: Partial<ApoyoEscalera>): Partial<Escalera> => ({ [k]: { ...a, ...c } });
    switch (dato) {
      case "b": { const b = r3(Math.max(0.05, a.b + delta)); return con(cim ? { b, m: a.m ? Math.min(a.m, b) : 0 } : { b }); }
      case "m": { const m = r3(Math.max(0.10, anchoMunon(a) + delta)); return con({ m: m >= a.b - 1e-6 ? 0 : m }); }
      case "h": { const h = r3(Math.max(0.05, a.h + delta)); return con(cim ? { h, e: Math.min(a.e, h) } : { h }); }
      case "hs": return con({ h: r3(Math.max(a.e + 0.05, a.h + delta)), fijo: true });            // el muñón: el ciclópeo queda
      case "ciclopeo": { const c = r3(Math.max(0, a.e + delta)); return con({ e: c, h: r3(a.h + c - a.e), fijo: true }); }   // el muñón queda
      case "hv": return con({ h: r3(Math.max(0.10, a.h + delta)) });                              // lo que la viga baja del descanso
      case "e": return con({ e: r3(Math.max(0, a.e + delta)) });
      default: return null;
    }
  }
  switch (campo) {
    case "L1": return { L1: r3(Math.max(0.30, e.L1 + delta)) };
    case "L2": return { L2: r3(Math.max(0.30, e.L2 + delta)) };
    case "t1": return { t1: r3(Math.max(0.08, (e.t1 || e.t) + delta)) };
    case "t2": return { t2: r3(Math.max(0.08, (e.t2 || e.t) + delta)) };
    case "b_dado": return { b_dado: r3(Math.max(0.15, (e.b_dado || 0.25) + delta)) };
    case "acabado": return { acabado: r3(Math.max(0, (e.acabado ?? 0) + delta)) };
    case "npt": return { npt: r3(e.npt + delta) };
    case "nfc": { const a = e.apoyo_inf, h = r3(Math.max(0.20, a.h - delta)); return { apoyo_inf: { ...a, h, e: Math.min(a.e, h) } }; }
    default: return null;
  }
}

/** Acero superior de la rampa: el del tramo o, sin él, el de la configuración. */
export const superiorDe = (e: Escalera, cfg: ConfiguracionEscaleras): "corrido" | "bastones" => e.superior ?? cfg.superior;

/** Lo que recibe el motor. */
export function paramsEscaleras(escaleras: Escalera[], config: ConfiguracionEscaleras): ParamsEscaleras {
  return { config, escaleras: escaleras.map(({ nombre: _n, nivel: _v, npt: _t, sentido: _s, acabado: _a, ancho: _w, ...q }) => q) };
}
