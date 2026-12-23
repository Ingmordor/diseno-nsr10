// Estribos y grapas de las zonas de borde de un muro: la misma geometría en el visor, el plano y la memoria de cálculo.
import { DIAM_CM, tramoContinuo } from "../store/useMuroStore";
import type { PanelMuro, SeccionMuro, ZonaBordeMuro } from "../types/muroDTO";
import { estriboCerrado, grapa, type P2, type PiezaDibujo } from "./piezasTransversales";

/** Barras apoyadas a través del espesor a ≤ 35 cm (E.060 21.6.4.3; motor: diseno.HX_ESPESOR). */
export const HX_ESPESOR = 35;
export const diametroCm = (d: string): number => DIAM_CM[d] ?? 1.905;

/** Grapa del alma (criterio fijo; motor: diseno.D_GRAPA_ALMA). */
export const D_GRAPA_ALMA = '3/8"';

/** s (cm) de las grapas del alma, como los estribos de columnas (7.10.5.2): ≤ 16 db vertical, 48 de y el espesor, al
 *  múltiplo inferior de 2.5 cm (motor: diseno.s_grapas_alma). */
export const sGrapasAlma = (p: PanelMuro): number =>
  Math.floor(Math.min(16 * diametroCm(p.d_malla_v ?? '3/8"'), 48 * diametroCm(D_GRAPA_ALMA), p.t) / 2.5 + 1e-9) * 2.5;

/** Grapas del alma de cada paño (11.10.9): unen las dos barras de la malla vertical que se enfrentan a través del espesor;
 *  «alternadas», una pareja sí y otra no desde la primera (7.10.5.3); «continuas», todas. Se llaman «P1-GA{n}». */
export function piezasAlma(sec: SeccionMuro): PiezaDibujo[] {
  const out: PiezaDibujo[] = [];
  const de = diametroCm(D_GRAPA_ALMA);
  sec.paneles.forEach((p) => {
    const modo = p.grapas_alma ?? "ninguna";
    if (modo === "ninguna" || (p.cortinas ?? 2) < 2) return;
    const L = Math.hypot(p.x2 - p.x1, p.y2 - p.y1) || 1, ux = (p.x2 - p.x1) / L, uy = (p.y2 - p.y1) / L;
    const caras: Record<string, { u: number; x: number; y: number; db: number }[]> = { a: [], b: [] };
    sec.barras.forEach((b) => {
      if (b.zona !== "malla") return;
      const u = (b.x - p.x1) * ux + (b.y - p.y1) * uy, w = -(b.x - p.x1) * uy + (b.y - p.y1) * ux;
      if (u < -1 || u > L + 1 || Math.abs(w) > p.t / 2 || Math.abs(w) < 1e-6) return;
      caras[w > 0 ? "a" : "b"].push({ u, x: b.x, y: b.y, db: diametroCm(b.d) });
    });
    const pares = caras.a.map((a) => [a, caras.b.find((b) => Math.abs(b.u - a.u) < 1)] as const)
      .filter((q): q is [typeof q[0], NonNullable<typeof q[1]>] => !!q[1]).sort((q, r) => q[0].u - r[0].u);
    pares.forEach(([a, b], i) => {
      if (modo === "alternadas" && i % 2) return;
      out.push(grapa(`${p.id}-GA${i + 1}`, [a.x, a.y], a.db, [b.x, b.y], b.db, de));
    });
  });
  return out;
}

/** n estribos encadenados de la primera a la última columna, cada uno traslapado un vano con el siguiente
 *  (diseno.tramos_estribos). */
export function tramosEstribos(nCols: number, n: number): [number, number][] {
  const vanos = nCols + n - 2, base = Math.floor(vanos / n), resto = vanos % n;
  const out: [number, number][] = [];
  let i = 0;
  for (let k = 0; k < n; k++) {
    const j = Math.min(nCols - 1, i + base + (k < resto ? 1 : 0));
    out.push([i, j]);
    i = j - 1;
  }
  return out;
}

/** Regla única del refuerzo transversal de una zona de borde (la misma verifica el motor: diseno.disposicion_estribos).
 *  1. Estribos cerrados encadenados de la primera a la última columna: cada uno tan largo como se pueda con largo ≤ largoMax
 *     (largo = cols[j] − cols[i] + extra) y el siguiente empieza lo bastante atrás para traslaparse ≥ traslapeMin.
 *  2. Grapas solo donde hacen falta para que la distancia entre barras apoyadas no pase de hxMax (ACI 318-19 18.10.6.4(f)):
 *     desde cada columna apoyada se salta a la más lejana a ≤ hxMax.
 *  3. Si se piden más grapas (nGrapas, por Ash ⊥ L), cada una va en la columna libre que parte por la mitad el mayor vano.
 *  Solo llevan grapa las columnas `validas` (con barra en las dos caras). */
export function disposicionEstribos(cols: number[], nPedidos: number, largoMax: number, hxMax: number, extra = 0, traslapeMin = 0,
  nGrapas = 0, validas?: boolean[]): { anillos: [number, number][]; grapas: number[] } {
  const N = cols.length;
  if (N < 2) return { anillos: [], grapas: [] };
  const largo = (i: number, j: number) => cols[j] - cols[i] + extra;
  let anillos: [number, number][] = [];
  for (let i = 0; ;) {
    let j = i + 1;
    for (let k = i + 1; k < N; k++) if (largo(i, k) <= largoMax + 1e-6) j = k;
    anillos.push([i, j]);
    if (j >= N - 1) break;
    let atras = -1;
    for (let k = i + 1; k < j; k++) if (cols[j] - cols[k] + extra >= traslapeMin - 1e-6) atras = k;
    i = atras >= 0 ? atras : j - 1 > i ? j - 1 : j;
  }
  if (nPedidos > anillos.length && nPedidos <= Math.max(1, N - 2)) anillos = tramosEstribos(N, nPedidos);
  const ok = (k: number) => !validas || validas[k];
  const apoyadas = [...new Set(anillos.flat())].sort((a, b) => a - b);
  const grapas: number[] = [];
  for (let q = 0; q + 1 < apoyadas.length; q++) {
    const b = apoyadas[q + 1];
    let cur = apoyadas[q];
    while (cols[b] - cols[cur] > hxMax + 1e-6) {
      let k = -1;
      for (let c = cur + 1; c < b; c++) if (cols[c] - cols[cur] <= hxMax + 1e-6 && ok(c)) k = c;
      if (k < 0) break;
      grapas.push(k);
      cur = k;
    }
  }
  while (grapas.length < nGrapas) {
    const sop = [...new Set([...apoyadas, ...grapas])].sort((a, b) => a - b);
    const libres = [...Array(N).keys()].filter((k) => !sop.includes(k) && ok(k) && k > sop[0] && k < sop[sop.length - 1]);
    if (!libres.length) break;
    // la que deja más lejos a su vecina apoyada más cercana (parte el mayor vano); a igual distancia, la primera
    const vecina = (k: number) => Math.round(Math.min(cols[k] - cols[Math.max(...sop.filter((q) => q < k))], cols[Math.min(...sop.filter((q) => q > k))] - cols[k]) * 10) / 10;
    let mejor = libres[0];
    for (const k of libres) if (vecina(k) > vecina(mejor)) mejor = k;
    grapas.push(mejor);
  }
  return { anillos, grapas: grapas.sort((a, b) => a - b) };
}

/** Datos de la regla para una zona: largo máximo del estribo (2 veces su ancho), hx máximo y diámetros. */
export function parametrosZona(z: ZonaBordeMuro, sec: SeccionMuro) {
  const de = diametroCm(z.d_estribo ?? '3/8"');
  const rec = z.rec_libre ?? 2.5;
  const b = z.espesor;
  const ancho = b - 2 * rec - de;
  const dbs = sec.barras.filter((q) => q.zona === z.id).map((q) => diametroCm(q.d));
  const db = dbs.length ? Math.min(...dbs) : diametroCm(z.d);
  return { de, rec, largoMax: 2 * ancho, hxMax: Math.min(35, (2 * b) / 3), extra: db + de, traslapeMin: Math.min(15, (2 * b) / 3) - 0.5 };   // 0.5 cm de tolerancia constructiva (motor: TOL_TRASLAPE)
}

/** Tramo pedido de una zona sobre el eje de su paño (cm), antes de recortarla en los encuentros: en una esquina llega
 *  hasta la cara exterior del cuadrado común (la misma regla de regenerarArmadoSeccion y del motor, tramo_crudo). */
export function tramoCrudo(z: ZonaBordeMuro, sec: SeccionMuro): { a: number; b: number } | null {
  const p = sec.paneles.find((q) => q.id === z.panel);
  if (!p) return null;
  const [s0, s1] = tramoContinuo(sec.paneles, p);
  const lb = Math.max(15, Math.min(s1 - s0, z.largo));
  if (z.centro !== undefined && z.centro !== null) {
    const c = Math.max(s0 + lb / 2, Math.min(s1 - lb / 2, z.centro));
    return { a: c - lb / 2, b: c + lb / 2 };
  }
  return (z.extremo ?? 0) === 0 ? { a: s0, b: Math.min(s1, s0 + lb) } : { a: Math.max(s0, s1 - lb), b: s1 };
}

/** Barras de la zona agrupadas en columnas a lo largo de L (de la cara sB = 0 a la cara sB = lenB). Con `extendida`, la
 *  zona abarca también el cuadrado de la esquina que quedó para la otra pierna del elemento (L o T): sus estribos
 *  abrazan esas barras y los de las dos piernas se traslapan en la esquina, como en los planos de detalle. */
export function geometriaZona(z: ZonaBordeMuro, sec: SeccionMuro, extendida = false) {
  const c0 = z.poligono[0];
  const dL = [z.poligono[1][0] - c0[0], z.poligono[1][1] - c0[1]], lenL = Math.hypot(dL[0], dL[1]) || 1;
  const dB = [z.poligono[3][0] - c0[0], z.poligono[3][1] - c0[1]], lenB = Math.hypot(dB[0], dB[1]) || 1;
  const uL = [dL[0] / lenL, dL[1] / lenL], uB = [dB[0] / lenB, dB[1] / lenB];
  const pt = (sL: number, sB: number): P2 => [c0[0] + uL[0] * sL + uB[0] * sB, c0[1] + uL[1] * sL + uB[1] * sB];
  const loc = (x: number, y: number) => ({ sL: (x - c0[0]) * uL[0] + (y - c0[1]) * uL[1], sB: (x - c0[0]) * uB[0] + (y - c0[1]) * uB[1] });
  // Barras de la zona (las zonas no se solapan: en un encuentro el cuadrado común es de una sola) o, extendida, las de
  // borde que caen en su tramo pedido
  const p = sec.paneles.find((q) => q.id === z.panel), tr = extendida ? tramoCrudo(z, sec) : null;
  let rango: [number, number] | null = null;
  if (p && tr) {
    const L = Math.hypot(p.x2 - p.x1, p.y2 - p.y1) || 1, a0 = (c0[0] - p.x1) * (p.x2 - p.x1) / L + (c0[1] - p.y1) * (p.y2 - p.y1) / L;
    rango = [tr.a - a0 - 0.5, tr.b - a0 + 0.5];
  }
  const cand = sec.barras.filter((b) => {
    if (!rango) return b.zona === z.id;
    if (b.zona === "malla" || b.zona === "libre") return false;
    const l = loc(b.x, b.y);
    return l.sL >= rango[0] && l.sL <= rango[1] && l.sB >= -0.5 && l.sB <= lenB + 0.5;
  }).map((b) => ({ ...loc(b.x, b.y), x: b.x, y: b.y, db: diametroCm(b.d) }));
  // Del cuadrado de la esquina solo la columna más cercana: el estribo se traslapa una columna con el de la otra pierna
  // (motor: barras_pierna)
  const antes = cand.filter((b) => b.sL < -0.5).map((b) => b.sL), despues = cand.filter((b) => b.sL > lenL + 0.5).map((b) => b.sL);
  const lo = antes.length ? Math.max(...antes) - 1 : -0.5, hi = despues.length ? Math.min(...despues) + 1 : lenL + 0.5;
  // y solo sus barras alineadas con las filas propias (si las caras no coinciden, el estribo cierra en sus barras)
  const propias = cand.filter((b) => b.sL >= -0.5 && b.sL <= lenL + 0.5);
  const fMin = Math.min(...propias.map((b) => b.sB)), fMax = Math.max(...propias.map((b) => b.sB));
  const alineada = (b: { sB: number }) => propias.some((f) => Math.abs(f.sB - b.sB) < 1.5);
  // La columna de la esquina solo entra si tiene barra en las dos caras de la pierna
  const extra = cand.filter((b) => b.sL >= lo && b.sL <= hi && (b.sL < -0.5 || b.sL > lenL + 0.5) && alineada(b));
  const caras = (lado: (b: { sL: number }) => boolean) => { const e = extra.filter(lado); return e.some((b) => Math.abs(b.sB - fMin) < 1.5) && e.some((b) => Math.abs(b.sB - fMax) < 1.5) ? e : []; };
  const bZ = [...propias, ...caras((b) => b.sL < 0), ...caras((b) => b.sL > lenL)];
  const claves = [...new Set(bZ.map((b) => Math.round(b.sL * 10) / 10))].sort((a, b) => a - b);
  const cols = claves.map((k) => bZ.filter((b) => Math.abs(Math.round(b.sL * 10) / 10 - k) < 1e-6).sort((a, b) => a.sB - b.sB));
  return { c0, lenL, lenB, uL, uB, pt, loc, cols, sCols: claves };
}

/** Estribos cerrados y grapas de una zona de borde con la regla del motor (disposicionEstribos) y la geometría de columnas,
 *  menos las grapas que se quitaron y más los estribos y grapas dibujados a mano. Las grapas se llaman «B1-G{n}» con n = su
 *  columna de barras (1 = la de la cara), así que el nombre no cambia al quitar otra. Si la zona tiene fila media y sus
 *  caras quedan a más de hx máx, cada estribo lleva una grapa a lo largo («B1-L{k}») que apoya esa fila. */
export function piezasDeZona(z: ZonaBordeMuro, sec: SeccionMuro): PiezaDibujo[] {
  if (z.poligono.length !== 4) return [];
  const { lenL, lenB, pt, cols, loc } = geometriaZona(z, sec, true);
  const de = diametroCm(z.d_estribo ?? '3/8"');
  const rec = z.rec_libre ?? 2.5;
  const o = rec + de / 2 + 2 * de;                 // centro del doblez sin barra: radio 2·de desde el eje del estribo
  if (cols.length < 2) {
    const esq = [pt(o, o), pt(lenL - o, o), pt(lenL - o, lenB - o), pt(o, lenB - o)].map((c) => ({ c, db: null }));
    return [estriboCerrado(`${z.id}-E1`, esq, de, true)];
  }
  // Barra de cada cara en una columna (si la columna tiene una sola barra, la otra esquina va sin barra)
  const cara = (i: number, arriba: boolean): { c: P2; db: number | null } => {
    const col = cols[i], b = arriba ? col[col.length - 1] : col[0];
    if (col.length < 2 && (arriba ? b.sB < lenB / 2 : b.sB >= lenB / 2)) return { c: pt(b.sL, arriba ? lenB - o : o), db: null };
    return { c: [b.x, b.y], db: b.db };
  };
  const par = parametrosZona(z, sec);
  const { anillos, grapas } = disposicionEstribos(cols.map((c) => c[0].sL), z.n_estribos_cerrados ?? 1, par.largoMax, par.hxMax, par.extra, par.traslapeMin,
    z.n_grapas ?? 0, cols.map((c) => c.length >= 2));
  // Ganchos de cada estribo junto a un encuentro (L o T) en su esquina más lejana a las barras de las otras zonas, para no
  // cruzarse con las piezas de la otra pierna
  const ajenas = sec.barras.filter((q) => q.zona !== z.id && q.zona !== "malla" && q.zona !== "libre");
  const lejania = (c: P2) => ajenas.reduce((m, q) => Math.min(m, Math.hypot(q.x - c[0], q.y - c[1])), Infinity);
  const out: PiezaDibujo[] = anillos.map(([i, j], k) => {
    const esq = [cara(i, false), cara(j, false), cara(j, true), cara(i, true)];
    const d = esq.map((e) => Math.round(lejania(e.c)));
    // solo junto a un encuentro (otra zona a menos de un espesor): lejos de él se conserva la alternancia
    const gancho = Math.min(...d) < z.espesor && Math.max(...d) > Math.min(...d) ? esq[d.indexOf(Math.max(...d))].c : undefined;
    return estriboCerrado(`${z.id}-E${k + 1}`, esq, de, k === 0, k * 2, gancho);
  });
  const omitidas = new Set(z.grapas_omitidas ?? []);
  grapas.forEach((i) => {
    const col = cols[i];
    if (col.length < 2 || omitidas.has(i)) return;
    const a = col[0], b = col[col.length - 1];
    out.push(grapa(`${z.id}-G${i + 1}`, [a.x, a.y], a.db, [b.x, b.y], b.db, de));
  });
  // Fila media: con las caras a más de 35 cm (E.060), una grapa a lo largo por estribo une las barras medias de sus extremos
  const filas = [...new Set(cols.flat().map((b) => Math.round(b.sB * 10) / 10))].sort((a, b) => a - b);
  if (filas.length > 2 && filas[filas.length - 1] - filas[0] > HX_ESPESOR + 1e-6) {
    anillos.forEach(([i, j], k) => {
      cols[i].slice(1, -1).forEach((m, q) => {
        const n = cols[j].slice(1, -1).find((t) => Math.abs(t.sB - m.sB) < 1);
        if (n) out.push(grapa(`${z.id}-L${k + 1}${q ? `.${q + 1}` : ""}`, [m.x, m.y], m.db, [n.x, n.y], n.db, de));
      });
    });
  }
  // Piezas dibujadas a mano: se apoyan en las barras de la zona más cercanas a los puntos guardados
  const barrasZ = sec.barras.filter((q) => q.zona === z.id).map((q) => ({ x: q.x, y: q.y, db: diametroCm(q.d) }));
  const cerca = (x: number, y: number) => barrasZ.find((q) => Math.hypot(q.x - x, q.y - y) < 2);
  (z.extras ?? []).forEach((ex) => {
    const dEx = diametroCm(ex.d ?? z.d_estribo ?? '3/8"');
    const ba = cerca(ex.a[0], ex.a[1]), bb = cerca(ex.b[0], ex.b[1]);
    if (!ba || !bb) return;
    if (ex.tipo === "G") { out.push(grapa(ex.nombre, [ba.x, ba.y], ba.db, [bb.x, bb.y], bb.db, dEx)); return; }
    const la = loc(ba.x, ba.y), lb = loc(bb.x, bb.y);
    const esq = ([[la.sL, la.sB], [lb.sL, la.sB], [lb.sL, lb.sB], [la.sL, lb.sB]] as [number, number][]).map(([sL, sB]) => {
      const p = pt(sL, sB), q = cerca(p[0], p[1]);
      return q ? { c: [q.x, q.y] as P2, db: q.db } : { c: p, db: null };
    });
    out.push(estriboCerrado(ex.nombre, esq, dEx, false));
  });
  return out;
}
