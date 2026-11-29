// Cotas de separación entre barras longitudinales de una sección (columnas y placas), para dibujarlas FUERA de la
// sección, arriba (fila superior de barras) y a la izquierda (columna izquierda), del lado contrario a las cotas de b y h.
// Son una ayuda de la vista (SECCIÓN, DESPIECE): no van en el plano de AutoCAD ni en su vista AUTOCAD.
//  - una cota por cada separación entre centros de barras vecinas, en cm, solo con su valor («12.3», sin «n@s»);
//  - se acota la cadena completa de la fila o la columna.

export interface BarraSep { x: number; y: number; db: number }

export interface TramoSep {
  /** Posición (cm) de las dos barras vecinas a lo largo de la fila (x) o la columna (y). */
  desde: number; hasta: number;
  /** Posición (cm) de cada una de esas barras en el otro eje: de allí salen sus líneas auxiliares. */
  otroDesde: number; otroHasta: number;
  /** Separación entre centros (cm). */
  valor: number;
  /** La separación libre no llega al mínimo de E.060 7.6.3. */
  mal: boolean;
}

const TOL_FILA = 0.6, TOL_IGUAL = 0.05, TMA = 2.54;
const requerido = (a: BarraSep, b: BarraSep) => Math.max(1.5 * Math.max(a.db, b.db), 4, 1.33 * TMA);

/** Texto de la cota: solo el valor, con un decimal («12.3»). */
export const textoSeparacion = (t: TramoSep): string => String(+t.valor.toFixed(1));

export function tramos(barras: BarraSep[], eje: "x" | "y", descendente: boolean): TramoSep[] {
  const otro = eje === "x" ? "y" : "x";
  const o = [...barras].sort((p, q) => (descendente ? q[eje] - p[eje] : p[eje] - q[eje]));
  return o.slice(0, -1).map((a, i) => {
    const b = o[i + 1];
    const v = Math.abs(b[eje] - a[eje]);
    return { desde: a[eje], hasta: b[eje], otroDesde: a[otro], otroHasta: b[otro], valor: v, mal: v - (a.db + b.db) / 2 < requerido(a, b) - 1e-6 };
  });
}

export interface SeparacionesExternas { arriba: TramoSep[]; izquierda: TramoSep[]; abajo: TramoSep[]; derecha: TramoSep[] }

const igualesTramos = (p: TramoSep[], q: TramoSep[]) => p.length === q.length && p.every((g, i) => Math.abs(g.valor - q[i].valor) < TOL_IGUAL);

/**
 * Cotas de la fila superior (de izquierda a derecha) y de la columna izquierda (de arriba abajo), que son las que siempre
 * se dibujan (las cotas de b y h van abajo y a la derecha). La fila inferior y la columna derecha solo se acotan si no
 * son el espejo de las opuestas (secciones L, T…): en una sección simétrica serían cotas repetidas.
 * `tol`: cuánto puede variar la posición de las barras de una misma fila (cm); en muros, la de bordes y malla difiere.
 * `minBarras`: barras mínimas de una fila o columna para acotarla (en muros, 3: dos barras de cara a cara no llevan cota).
 */
export function separacionesExternas(barras: BarraSep[], tol = TOL_FILA, minBarras = 2): SeparacionesExternas {
  const vacio: SeparacionesExternas = { arriba: [], izquierda: [], abajo: [], derecha: [] };
  if (barras.length < 2) return vacio;
  const yMax = Math.max(...barras.map((b) => b.y)), yMin = Math.min(...barras.map((b) => b.y));
  const xMin = Math.min(...barras.map((b) => b.x)), xMax = Math.max(...barras.map((b) => b.x));
  const fila = (y: number) => barras.filter((b) => Math.abs(b.y - y) < tol);
  const columna = (x: number) => barras.filter((b) => Math.abs(b.x - x) < tol);
  const arriba = fila(yMax).length >= minBarras ? tramos(fila(yMax), "x", false) : [];
  const izquierda = columna(xMin).length >= minBarras ? tramos(columna(xMin), "y", true) : [];
  const abajoTodo = fila(yMin).length >= minBarras && yMin < yMax - tol ? tramos(fila(yMin), "x", false) : [];
  const derechaTodo = columna(xMax).length >= minBarras && xMax > xMin + tol ? tramos(columna(xMax), "y", true) : [];
  return {
    arriba, izquierda,
    abajo: igualesTramos(abajoTodo, arriba) ? [] : abajoTodo,
    derecha: igualesTramos(derechaTodo, izquierda) ? [] : derechaTodo,
  };
}
