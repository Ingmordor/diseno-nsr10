// Geometría de estribos y grapas dobladas: la misma de las columnas (motor/columnas/detallado.py), en cm.
// Cada pieza es una polilínea por el eje de la barra transversal: ramas tangentes exteriores a las barras que abraza,
// doblez con diámetro interior mínimo de 4·de (E.060 7.2.2) y ganchos sísmicos de 135° con extensión de 8·de, no
// menor que 7.5 cm (E.060 21.1). Se usa en los muros, donde el armado de los bordes se edita en la app.

export type P2 = [number, number];
type Vertice = [number, number, number];          // x, y, bulge del tramo que sale de este vértice
type Pin = { c: P2; r: number };

const rad = (g: number) => (g * Math.PI) / 180;
const u = (g: number): P2 => [Math.cos(rad(g)), Math.sin(rad(g))];
/** Sentido de avance horario sobre una circunferencia en el ángulo dado. */
const tangente = (g: number): P2 => [Math.sin(rad(g)), -Math.cos(rad(g))];
const suma = (a: P2, b: P2, k = 1): P2 => [a[0] + k * b[0], a[1] + k * b[1]];
const mod360 = (v: number) => ((v % 360) + 360) % 360;
const bulgeHorario = (desde: number, hasta: number) => -Math.tan(rad(mod360(desde - hasta)) / 4);

/** Puntos del tramo p1→p2 con bulge b (b > 0 antihorario), sin incluir p2. */
function arco(p1: P2, p2: P2, b: number, paso: number): P2[] {
  if (Math.abs(b) < 1e-12) return [p1];
  const th = 4 * Math.atan(b);
  const c = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
  const r = c / (2 * Math.sin(Math.abs(th) / 2));
  const d: P2 = [(p2[0] - p1[0]) / c, (p2[1] - p1[1]) / c];
  const izq: P2 = [-d[1], d[0]];
  const lado = b > 0 ? 1 : -1;
  const k0 = lado * r * Math.cos(Math.abs(th) / 2);
  const centro: P2 = [(p1[0] + p2[0]) / 2 + izq[0] * k0, (p1[1] + p2[1]) / 2 + izq[1] * k0];
  const a1 = Math.atan2(p1[1] - centro[1], p1[0] - centro[0]);
  const k = Math.max(Math.floor(Math.abs((th * 180) / Math.PI) / paso), 2);
  return Array.from({ length: k }, (_, i) => [centro[0] + r * Math.cos(a1 + (th * i) / k), centro[1] + r * Math.sin(a1 + (th * i) / k)] as P2);
}

function discretizar(v: Vertice[], cerrada: boolean, paso = 8): P2[] {
  const pts: P2[] = [];
  const n = v.length;
  for (let i = 0; i < (cerrada ? n : n - 1); i++) {
    const [x1, y1, b] = v[i], [x2, y2] = v[(i + 1) % n];
    pts.push(...arco([x1, y1], [x2, y2], b, paso));
  }
  pts.push(cerrada ? [v[0][0], v[0][1]] : [v[n - 1][0], v[n - 1][1]]);
  return pts;
}

/** Longitud por el eje de la barra (cm). */
export function longitudPolilinea(pts: P2[]): number {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return L;
}

/** Ángulo de la normal exterior (a la izquierda del avance horario) de la tangente común. */
function normalExterior(c1: P2, r1: number, c2: P2, r2: number): number {
  const L = Math.hypot(c2[0] - c1[0], c2[1] - c1[1]);
  const d: P2 = [(c2[0] - c1[0]) / L, (c2[1] - c1[1]) / L];
  const izq: P2 = [-d[1], d[0]];
  const s = Math.max(-1, Math.min(1, (r1 - r2) / L));
  const q = Math.sqrt(1 - s * s);
  return (Math.atan2(izq[1] * q + d[1] * s, izq[0] * q + d[0] * s) * 180) / Math.PI;
}

/** Estribo cerrado: recorrido horario desde el pin 0, ganchos de 135° en el pin 0. */
function envolverCerrado(pines: Pin[], ext: number): Vertice[] {
  const n = pines.length;
  const th = pines.map((p, k) => normalExterior(p.c, p.r, pines[(k + 1) % n].c, pines[(k + 1) % n].r));
  const { c: c0, r: r0 } = pines[0];
  const v: Vertice[] = [];
  const aIni = th[0] + 135;
  const s = suma(c0, u(aIni), r0);
  v.push([...suma(s, tangente(aIni), -ext), 0]);
  v.push([...s, bulgeHorario(aIni, th[0])]);
  v.push([...suma(c0, u(th[0]), r0), 0]);
  for (let k = 1; k < n; k++) {
    const { c, r } = pines[k];
    v.push([...suma(c, u(th[k - 1]), r), bulgeHorario(th[k - 1], th[k])]);
    v.push([...suma(c, u(th[k]), r), 0]);
  }
  const aFin = th[n - 1] - 135;
  v.push([...suma(c0, u(th[n - 1]), r0), bulgeHorario(th[n - 1], aFin)]);
  const e = suma(c0, u(aFin), r0);
  v.push([...e, 0]);
  v.push([...suma(e, tangente(aFin), ext), 0]);
  return v;
}

/** Grapa con ganchos de 135° en ambos extremos. */
function envolverGrapa(a: P2, ra: number, b: P2, rb: number, ext: number): Vertice[] {
  const tn = normalExterior(a, ra, b, rb);
  const aIni = tn + 135;
  const s = suma(a, u(aIni), ra);
  const e = suma(b, u(tn - 135), rb);
  return [
    [...suma(s, tangente(aIni), -ext), 0], [...s, bulgeHorario(aIni, tn)], [...suma(a, u(tn), ra), 0],
    [...suma(b, u(tn), rb), bulgeHorario(tn, tn - 135)], [...e, 0], [...suma(e, tangente(tn - 135), ext), 0],
  ];
}

/** Radio de doblez ≥ 4·de/2 (interior) sin mover las ramas: el centro se corre hacia adentro por la bisectriz. */
function aplicarMandril(pines: Pin[], de: number, mandril = 4): Pin[] {
  const rMin = (mandril * de) / 2 + de / 2;
  const n = pines.length;
  return pines.map(({ c, r }, k) => {
    if (r >= rMin) return { c, r };
    const pa = pines[(k - 1 + n) % n].c, pb = pines[(k + 1) % n].c;
    const la = Math.hypot(pa[0] - c[0], pa[1] - c[1]), lb = Math.hypot(pb[0] - c[0], pb[1] - c[1]);
    const a: P2 = [(pa[0] - c[0]) / la, (pa[1] - c[1]) / la], b: P2 = [(pb[0] - c[0]) / lb, (pb[1] - c[1]) / lb];
    const bis: P2 = [a[0] + b[0], a[1] + b[1]], nb = Math.hypot(bis[0], bis[1]);
    if (nb < 1e-9) return { c, r: rMin };
    const medio = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1]))) / 2;
    return { c: suma(c, [bis[0] / nb, bis[1] / nb], (rMin - r) / Math.sin(medio)), r: rMin };
  });
}

/** Orden horario (área con signo negativa en ejes con y hacia arriba). */
function horario(p: P2[]): P2[] {
  let area = 0;
  p.forEach(([x, y], i) => { const [x2, y2] = p[(i + 1) % p.length]; area += x * y2 - x2 * y; });
  return area < 0 ? p : [...p].reverse();
}

export interface PiezaDibujo {
  nombre: string;
  /** E estribo cerrado, G grapa. */
  tipo: "E" | "G";
  /** Estribo principal (perimetral): azul; los demás estribos verdes y las grapas naranjas, como en columnas. */
  principal: boolean;
  /** Diámetro de la barra transversal (cm). */
  db: number;
  puntos: P2[];
}

export const extensionGancho = (de: number) => Math.max(8 * de, 7.5);

/** Estribo cerrado sobre cuatro esquinas (centro de barra y su diámetro; sin barra: radio de doblez 2·de). */
export function estriboCerrado(nombre: string, esquinas: { c: P2; db: number | null }[], de: number, principal: boolean, giro = 0,
  /** Esquina (una de `esquinas`) donde van los ganchos de 135°; manda sobre `giro`. */
  gancho?: P2): PiezaDibujo {
  const orden = horario(esquinas.map((e) => e.c));
  if (gancho) giro = Math.max(0, orden.indexOf(gancho));
  const radio = (c: P2) => {
    const e = esquinas.find((q) => q.c === c)!;
    return e.db !== null ? e.db / 2 + de / 2 : 2 * de;
  };
  let pines: Pin[] = orden.map((c) => ({ c, r: radio(c) }));
  pines = [...pines.slice(giro % 4), ...pines.slice(0, giro % 4)];
  pines = aplicarMandril(pines, de);
  return { nombre, tipo: "E", principal, db: de, puntos: discretizar(envolverCerrado(pines, extensionGancho(de)), false) };
}

/** Grapa entre dos barras (centro y diámetro de cada una). */
export function grapa(nombre: string, a: P2, dba: number, b: P2, dbb: number, de: number): PiezaDibujo {
  const v = envolverGrapa(a, dba / 2 + de / 2, b, dbb / 2 + de / 2, extensionGancho(de));
  return { nombre, tipo: "G", principal: false, db: de, puntos: discretizar(v, false) };
}
