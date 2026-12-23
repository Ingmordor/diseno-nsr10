// Contornos de un campo sobre una malla de elementos finitos, con la apariencia de «Display > Shell Stresses/Forces» de
// ETABS, SAFE y SAP2000: 15 bandas de color discretas, de magenta (mínimo) a azul (máximo), que siguen las isolíneas
// dentro de cada elemento (valores promediados en los nudos), la malla en líneas blancas finas y la escala en una tira al
// pie de la vista con el valor de cada límite entre bandas. El rango es automático: valores redondos que encierran el
// mínimo y el máximo, con 13 intervalos iguales entre los 14 límites (las bandas de los extremos quedan para lo que
// salga del rango). Lo usan la planta de losas y la de cimentación: un solo dibujo y una sola paleta (lib/colores.ts).
import { useMemo } from "react";
import { ESCALA_CONTORNO } from "../../lib/colores";

type Punto = [number, number, number];           // x, y (en pantalla) y valor

const PASOS = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];

/** Los 14 límites entre bandas: mínimo y máximo redondos que encierran el rango, con 13 intervalos iguales. */
export function nivelesContorno(lo: number, hi: number): number[] {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return Array.from({ length: 14 }, (_, k) => k / 13);
  if (hi - lo < 1e-9) hi = lo + 1;
  const n = ESCALA_CONTORNO.length - 2;
  const base = 10 ** Math.floor(Math.log10((hi - lo) / n));
  for (const dec of [base, base * 10]) {
    for (const p of PASOS) {
      const paso = p * dec, min = Math.floor(lo / paso + 1e-9) * paso;
      if (min + n * paso >= hi - 1e-9 * paso) return Array.from({ length: n + 1 }, (_, k) => min + k * paso);
    }
  }
  return Array.from({ length: n + 1 }, (_, k) => lo + ((hi - lo) * k) / n);
}

/** Rango de un campo (solo los nudos con ``usar``, si se da). */
export function rangoCampo(v: number[], usar?: (i: number) => boolean): [number, number] {
  let lo = Infinity, hi = -Infinity;
  v.forEach((q, i) => { if (!usar || usar(i)) { lo = Math.min(lo, q); hi = Math.max(hi, q); } });
  return Number.isFinite(lo) ? [lo, hi] : [0, 1];
}

/** Valor por nudo de un campo dado por elemento: promedio de los elementos que llegan al nudo («stress averaging»). */
export function promedioNodal(nNodos: number, elems: number[][], porElem: number[]): number[] {
  const suma = new Array<number>(nNodos).fill(0), cuenta = new Array<number>(nNodos).fill(0);
  elems.forEach((e, k) => e.forEach((n) => { suma[n] += porElem[k]; cuenta[n]++; }));
  return suma.map((s, i) => (cuenta[i] ? s / cuenta[i] : 0));
}

/** Parte del polígono con valor ≥ nivel (o ≤, con ``mayor`` falso); el valor varía linealmente en sus lados. */
function recortar(pts: Punto[], nivel: number, mayor: boolean): Punto[] {
  const out: Punto[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const da = mayor ? a[2] - nivel : nivel - a[2], db = mayor ? b[2] - nivel : nivel - b[2];
    if (da >= 0) out.push(a);
    if ((da > 0 && db < 0) || (da < 0 && db > 0)) {
      const t = da / (da - db);
      out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), nivel]);
    }
  }
  return out;
}

/** Banda de un valor: 0 por debajo del primer límite y la última desde el último. */
const banda = (v: number, niveles: number[]): number => {
  const n = niveles.length - 1;
  return Math.min(n + 1, Math.max(0, Math.floor(((v - niveles[0]) / (niveles[n] - niveles[0])) * n + 1e-9) + 1));
};

/** Bandas de color del campo ``v`` (por nudo) sobre la malla: un trazo por color. */
export function CapaContornos({ nodos, elems, v, niveles, X, Y }: {
  nodos: number[][]; elems: number[][]; v: number[]; niveles: number[]; X: (x: number) => number; Y: (y: number) => number;
}) {
  const trazos = useMemo(() => {
    const d: string[][] = ESCALA_CONTORNO.map(() => []);
    const agregar = (k: number, pts: Punto[]) => { if (pts.length >= 3) d[k].push(`M${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("L")}Z`); };
    elems.forEach((e) => {
      const pts: Punto[] = e.map((n) => [X(nodos[n][0]), Y(nodos[n][1]), v[n]]);
      const ks = pts.map((p) => banda(p[2], niveles)), k0 = Math.min(...ks), k1 = Math.max(...ks);
      if (k0 === k1) { agregar(k0, pts); return; }
      // Triángulos con el centro del elemento: dentro de cada uno el campo es lineal y las isolíneas son rectas
      const c: Punto = [0, 1, 2].map((q) => pts.reduce((s, p) => s + p[q], 0) / pts.length) as Punto;
      pts.forEach((p, i) => {
        const tri: Punto[] = [p, pts[(i + 1) % pts.length], c];
        for (let k = k0; k <= k1; k++) {
          let pol = k > k0 ? recortar(tri, niveles[k - 1], true) : tri;
          if (k < k1) pol = recortar(pol, niveles[k], false);
          agregar(k, pol);
        }
      });
    });
    const malla = elems.map((e) => `M${e.map((n) => `${X(nodos[n][0]).toFixed(1)},${Y(nodos[n][1]).toFixed(1)}`).join("L")}Z`).join("");
    return { bandas: d.map((q) => q.join("")), malla };
  }, [nodos, elems, v, niveles, X, Y]);
  return (
    <g pointerEvents="none">
      {trazos.bandas.map((d, k) => (d ? <path key={k} d={d} fill={ESCALA_CONTORNO[k]} stroke={ESCALA_CONTORNO[k]} strokeWidth={0.6} vectorEffect="non-scaling-stroke" /> : null))}
      <path d={trazos.malla} fill="none" stroke="#fff" strokeOpacity={0.55} strokeWidth={0.5} vectorEffect="non-scaling-stroke" />
    </g>
  );
}

/** Exponente común de la escala (múltiplo de 3), como el «E-3» que ETABS pone al final de la tira. */
const exponente = (niveles: number[]): number => {
  const m = Math.max(...niveles.map(Math.abs));
  return m > 0 && (m < 0.1 || m >= 10000) ? 3 * Math.floor(Math.log10(m) / 3) : 0;
};

/** Escala al pie de la vista, como en ETABS y SAFE: título con el caso y las unidades, y la tira de 15 colores a todo
 *  el ancho con el valor de cada límite escrito sobre ella. */
export function LeyendaContornos({ titulo, niveles }: { titulo: string; niveles: number[] }) {
  const e = exponente(niveles), paso = Math.abs(niveles[1] - niveles[0]) / 10 ** e;
  const dec = paso >= 10 ? 0 : paso >= 1 ? (Number.isInteger(Math.round(paso * 1e6) / 1e6) ? 0 : 1) : paso >= 0.1 ? 2 : 3;
  const n = ESCALA_CONTORNO.length;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-[var(--sb-bg)] text-[10px]">
      <div className="px-2 py-[1px] text-[var(--sb-text-dim)]">{titulo}</div>
      <div className="relative flex h-[16px]">
        {ESCALA_CONTORNO.map((c) => <div key={c} className="flex-1" style={{ background: c }} />)}
        {niveles.map((q, k) => {
          const t = (q / 10 ** e).toFixed(dec);
          return <span key={k} className="absolute top-[1px] -translate-x-1/2 whitespace-nowrap font-medium tabular-nums text-black" style={{ left: `${(100 * (k + 1)) / n}%` }}>{Number(t) === 0 ? "0" : t}</span>;
        })}
        {e !== 0 && <span className="absolute right-1 top-[1px] font-medium text-white">E{e > 0 ? "+" : ""}{e}</span>}
      </div>
    </div>
  );
}
