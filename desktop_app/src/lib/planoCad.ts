// Plano de AutoCAD calcado bajo la planta de losas: paso de sus coordenadas (las del archivo, en m) a las de la planta
// con su traslación, giro y escala, encaje por pares de puntos y un índice espacial para capturar sus vértices al dibujar
// y saber a qué capa pertenece una línea (consultar, mover).
import type { PlanoCadAjustes, PlanoCadDatos } from "../types/losaDTO";

export type P2 = [number, number];

export const AJUSTES_CAD_INICIALES: Omit<PlanoCadAjustes, "ruta" | "archivo" | "unidades" | "ocultas"> = {
  dx: 0, dy: 0, giro: 0, escala: 1, bloqueado: false, fondo: true, medioTono: true, colores: "byn",
};

/** Del plano (m del archivo) a la planta. */
export function aPlanta(a: Pick<PlanoCadAjustes, "dx" | "dy" | "giro" | "escala">, [x, y]: P2): P2 {
  const t = (a.giro * Math.PI) / 180, c = Math.cos(t) * a.escala, s = Math.sin(t) * a.escala;
  return [a.dx + c * x - s * y, a.dy + s * x + c * y];
}

/** De la planta al plano. */
export function aPlano(a: Pick<PlanoCadAjustes, "dx" | "dy" | "giro" | "escala">, [x, y]: P2): P2 {
  const t = (a.giro * Math.PI) / 180, c = Math.cos(t) / a.escala, s = Math.sin(t) / a.escala, u = x - a.dx, v = y - a.dy;
  return [c * u + s * v, -s * u + c * v];
}

/** Mueve el plano para que su punto `de` (ya en la planta) caiga en `a`. */
export const trasladar = (aj: PlanoCadAjustes, de: P2, a: P2): PlanoCadAjustes => ({ ...aj, dx: aj.dx + a[0] - de[0], dy: aj.dy + a[1] - de[1] });

/** Gira el plano alrededor de `pivote` para que la dirección pivote→`de` coincida con pivote→`a`. Devuelve también la
 *  razón de distancias (|a| / |de|): si no es 1, el plano no está en la misma escala que el modelo. */
export function girar(aj: PlanoCadAjustes, pivote: P2, de: P2, a: P2): { aj: PlanoCadAjustes; razon: number } {
  const d = Math.atan2(a[1] - pivote[1], a[0] - pivote[0]) - Math.atan2(de[1] - pivote[1], de[0] - pivote[0]);
  const c = Math.cos(d), s = Math.sin(d), u = aj.dx - pivote[0], v = aj.dy - pivote[1];
  let giro = aj.giro + (d * 180) / Math.PI;
  giro = ((giro % 360) + 540) % 360 - 180;
  const razon = Math.hypot(a[0] - pivote[0], a[1] - pivote[1]) / (Math.hypot(de[0] - pivote[0], de[1] - pivote[1]) || 1);
  return { aj: { ...aj, dx: pivote[0] + c * u - s * v, dy: pivote[1] + s * u + c * v, giro: Math.round(giro * 1e6) / 1e6 }, razon };
}

const CELDA = 1.0;              // m del plano
const clave = (i: number, j: number) => i * 1_000_003 + j;

/** Índice de las capas visibles, construido la primera vez que se consulta (mover el plano no lo reconstruye: se
 *  consulta en coordenadas del plano). */
export interface IndiceCad {
  /** Vértice del plano más cercano a `p` (planta) a menos de `tol` (m de la planta). */
  vertice(p: P2, tol: number): P2 | null;
  /** Capa de la línea más cercana a `p` a menos de `tol`. */
  capaEn(p: P2, tol: number): string | null;
}

export function indiceCad(d: PlanoCadDatos, aj: PlanoCadAjustes): IndiceCad {
  let vert: Map<number, number[]> | null = null;                     // celda → [x, y, …]
  let segs: Map<number, [number, number, number, number, number][]> | null = null;   // celda → [x1, y1, x2, y2, capa]
  const ocultas = new Set(aj.ocultas);
  const capas = d.capas.filter((c) => !ocultas.has(c.nombre));
  const construir = () => {
    vert = new Map();
    segs = new Map();
    capas.forEach((c, ic) => c.trazos.forEach((t, it) => {
      const n = t.length / 2, cerrado = c.cerrados[it];
      for (let k = 0; k < n; k++) {
        const x = t[2 * k], y = t[2 * k + 1], kv = clave(Math.floor(x / CELDA), Math.floor(y / CELDA));
        (vert!.get(kv) ?? vert!.set(kv, []).get(kv)!).push(x, y);
        if (k === n - 1 && !cerrado) break;
        const x2 = t[(2 * k + 2) % t.length], y2 = t[(2 * k + 3) % t.length];
        const i0 = Math.floor(Math.min(x, x2) / CELDA), i1 = Math.floor(Math.max(x, x2) / CELDA);
        const j0 = Math.floor(Math.min(y, y2) / CELDA), j1 = Math.floor(Math.max(y, y2) / CELDA);
        if ((i1 - i0 + 1) * (j1 - j0 + 1) > 400) continue;           // tramos enormes (marcos): no se consultan
        for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
          const ks = clave(i, j);
          (segs!.get(ks) ?? segs!.set(ks, []).get(ks)!).push([x, y, x2, y2, ic]);
        }
      }
    }));
  };
  const celdas = (q: P2, r: number) => {
    const out: number[] = [];
    for (let i = Math.floor((q[0] - r) / CELDA); i <= Math.floor((q[0] + r) / CELDA); i++)
      for (let j = Math.floor((q[1] - r) / CELDA); j <= Math.floor((q[1] + r) / CELDA); j++) out.push(clave(i, j));
    return out;
  };
  return {
    vertice(p, tol) {
      if (!vert) construir();
      const q = aPlano(aj, p), r = tol / aj.escala;
      let mejor: P2 | null = null, dm = r;
      celdas(q, r).forEach((k) => {
        const v = vert!.get(k);
        if (v) for (let i = 0; i < v.length; i += 2) {
          const dd = Math.hypot(v[i] - q[0], v[i + 1] - q[1]);
          if (dd <= dm) { dm = dd; mejor = [v[i], v[i + 1]]; }
        }
      });
      return mejor ? aPlanta(aj, mejor) : null;
    },
    capaEn(p, tol) {
      if (!segs) construir();
      const q = aPlano(aj, p), r = tol / aj.escala;
      let mejor: number | null = null, dm = r;
      celdas(q, r).forEach((k) => (segs!.get(k) ?? []).forEach(([x1, y1, x2, y2, ic]) => {
        const ux = x2 - x1, uy = y2 - y1, L2 = ux * ux + uy * uy;
        const t = L2 ? Math.max(0, Math.min(1, ((q[0] - x1) * ux + (q[1] - y1) * uy) / L2)) : 0;
        const dd = Math.hypot(x1 + t * ux - q[0], y1 + t * uy - q[1]);
        if (dd <= dm) { dm = dd; mejor = ic; }
      }));
      return mejor === null ? null : capas[mejor].nombre;
    },
  };
}
