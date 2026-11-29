// Cotas de las secciones transversales (columnas y muros): mismo estilo en toda la app. Línea de cota separada de la
// sección, líneas auxiliares cortas hacia la sección y hacia afuera, marcas a 45° y texto sobre la línea. En píxeles.
import { formatoCota } from "../../lib/geometria";

const FS = 9;

/** Separación de la sección a la primera fila de cotas, entre filas, y lo que sale la línea auxiliar hacia la sección y hacia afuera (px). */
export const COTA_SEP = 30, COTA_FILA = 18;
const AUX_ADENTRO = 7, AUX_AFUERA = 3;

/**
 * Cota horizontal o vertical: de a a b (px) en la fila pos; valor en metros (o `texto` ya formateado). Todas las cotas
 * (medidas de la sección y separación entre barras) llevan las mismas líneas auxiliares cortas, sin llegar a la
 * sección. `adentro`: hacia qué lado está la sección (+1: hacia abajo o la derecha de la línea). `mal`: en rojo.
 */
export function Cota({ a, b, pos, vertical = false, valor = 0, texto: textoDado, indice = 0, adentro = -1, mal = false, fs = FS - 1 }: {
  a: number; b: number; pos: number; vertical?: boolean; valor?: number; texto?: string; indice?: number; adentro?: 1 | -1; mal?: boolean;
  /** Altura del texto (px); las marcas y la separación del texto se escalan con ella (cotas de separación, a escala del plano). */
  fs?: number;
}) {
  const c = mal ? "var(--sb-fail)" : "var(--sb-cota)";
  // Tramo más corto que su texto: en los tramos alternos el texto va al otro lado de la línea
  const texto = textoDado ?? formatoCota(valor);
  const e = fs / (FS - 1);
  const fuera = Math.abs(b - a) < texto.length * 0.58 * fs + 4 * e && indice % 2 === 1;
  const seg = (x1: number, y1: number, x2: number, y2: number, w = 0.7) => <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={c} strokeWidth={w} />;
  // Línea auxiliar de cada extremo: corta, hacia la sección y un poco hacia afuera
  const ini = pos + adentro * AUX_ADENTRO * e, fin = pos - adentro * AUX_AFUERA * e;
  const m = 3 * e;
  const t = { textAnchor: "middle" as const, fontSize: fs, fontWeight: mal ? 700 : 400, fill: c, stroke: "var(--sb-bg)", strokeWidth: 3 * e, strokeLinejoin: "round" as const, paintOrder: "stroke" };
  if (vertical) {
    return (
      <g pointerEvents="none">
        {seg(ini, a, fin, a)}{seg(ini, b, fin, b)}{seg(pos, a, pos, b)}
        {[a, b].map((y, i) => <g key={i}>{seg(pos - m, y + m, pos + m, y - m, 1)}</g>)}
        <text transform={`translate(${fuera ? pos + 1.25 * fs : pos - m},${(a + b) / 2}) rotate(-90)`} {...t}>{texto}</text>
      </g>
    );
  }
  return (
    <g pointerEvents="none">
      {seg(a, ini, a, fin)}{seg(b, ini, b, fin)}{seg(a, pos, b, pos)}
      {[a, b].map((x, i) => <g key={i}>{seg(x - m, pos + m, x + m, pos - m, 1)}</g>)}
      <text x={(a + b) / 2} y={fuera ? pos + 1.25 * fs : pos - m} {...t}>{texto}</text>
    </g>
  );
}

/**
 * Cota en cualquier dirección, con el mismo estilo: mide de a a b (px, puntos de la sección) y se dibuja desplazada
 * `sep` px hacia el lado `normal` (vector unitario en pantalla). El texto va sobre la línea, legible (sin quedar al revés).
 */
export function CotaAlineada({ a, b, normal, sep, texto, color = "var(--sb-cota)", negrita = false }: {
  a: [number, number]; b: [number, number]; normal: [number, number]; sep: number; texto: string; color?: string; negrita?: boolean;
}) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (L < 1) return null;
  const [nx, ny] = normal;
  const A: [number, number] = [a[0] + nx * sep, a[1] + ny * sep], B: [number, number] = [b[0] + nx * sep, b[1] + ny * sep];
  let tx = (b[0] - a[0]) / L, ty = (b[1] - a[1]) / L;
  if (tx < -1e-9 || (Math.abs(tx) < 1e-9 && ty > 0)) { tx = -tx; ty = -ty; }     // de izquierda a derecha o de abajo arriba
  // Marca a 45°: «/» como en las cotas horizontales y verticales
  const vertical = Math.abs(tx) < 1e-6;
  const mk: [number, number] = vertical ? [3, -3] : [3 * (tx + ty), 3 * (ty - tx)];
  const seg = (x1: number, y1: number, x2: number, y2: number, w = 0.7) => <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth={w} />;
  const aux = (p: [number, number]) => seg(p[0] - nx * AUX_ADENTRO, p[1] - ny * AUX_ADENTRO, p[0] + nx * AUX_AFUERA, p[1] + ny * AUX_AFUERA);
  const ang = (Math.atan2(ty, tx) * 180) / Math.PI;
  const mx = (A[0] + B[0]) / 2, my = (A[1] + B[1]) / 2;
  return (
    <g pointerEvents="none">
      {aux(A)}{aux(B)}{seg(A[0], A[1], B[0], B[1])}
      {[A, B].map((p, i) => <g key={i}>{seg(p[0] - mk[0], p[1] - mk[1], p[0] + mk[0], p[1] + mk[1], 1)}</g>)}
      <text transform={`translate(${mx},${my}) rotate(${ang})`} y={-3} textAnchor="middle" fontSize={FS - 1} fontWeight={negrita ? 600 : 400} fill={color}
            stroke="var(--sb-bg)" strokeWidth={3} strokeLinejoin="round" paintOrder="stroke">{texto}</text>
    </g>
  );
}

export { formatoCota };
