// Extremos de viguetas simplemente apoyados (edge release de ETABS): la misma regla que `bordes_liberados` del motor
// (motor/losas_engine.py). Un borde de aligerado que cruza sus viguetas, sobre una viga o un muro y sin losa que continúe
// al otro lado, se libera. Continúan una maciza y un aligerado del mismo sentido; un aligerado del otro sentido no. Un
// paño que no apoya en sus dos extremos (volado) queda empotrado.
import type { PanoLosa, SeccionLosa } from "../types/losaDTO";

type P2 = [number, number] | number[];
/** Línea de apoyo: eje de una viga o un muro y su ancho (m). */
export interface LineaApoyoLosa { a: P2; b: P2; ancho: number }

const HOLGURA_VECINO = 0.35;     // m: entre bordes de paños vecinos dibujados a la cara de una viga

/** Largo del borde a-b que acompaña al segmento c-d paralelo a menos de `tol` de él (m). */
function comun(a: P2, b: P2, c: P2, d: P2, tol: number): number {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (L < 1e-9) return 0;
  const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
  if (Math.max(...[c, d].map((q) => Math.abs((q[0] - a[0]) * uy - (q[1] - a[1]) * ux))) > tol) return 0;
  const [s0, s1] = [c, d].map((q) => (q[0] - a[0]) * ux + (q[1] - a[1]) * uy).sort((x, y) => x - y);
  return Math.max(0, Math.min(L, s1) - Math.max(0, s0));
}

/** Bordes que la regla deja simplemente apoyados, por paño. */
export function bordesLiberados(panos: PanoLosa[], tipo: (p: PanoLosa) => SeccionLosa["tipo"] | undefined, apoyos: LineaApoyoLosa[]): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const p of panos) {
    if (tipo(p) !== "aligerada") continue;
    const n = p.poligono.length, rx = p.direccion !== "Y", extremos: [number, boolean][] = [];
    for (let k = 0; k < n; k++) {
      const a = p.poligono[k], b = p.poligono[(k + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 1e-6 || Math.abs(rx ? b[0] - a[0] : b[1] - a[1]) / L > 0.7071) continue;     // paralelo a las viguetas
      let sigue = 0, apoya = 0;
      for (const q of panos) {
        if (q === p || (tipo(q) !== "maciza" && q.direccion !== p.direccion)) continue;
        q.poligono.forEach((c, j) => { sigue += comun(a, b, c, q.poligono[(j + 1) % q.poligono.length], HOLGURA_VECINO); });
      }
      for (const ap of apoyos) apoya += comun(a, b, ap.a, ap.b, ap.ancho / 2 + 0.05);
      if (sigue >= 0.5 * L) extremos.push([k, false]);
      else if (apoya >= 0.5 * L) extremos.push([k, true]);
    }
    if (extremos.length >= 2) out.set(p.id, extremos.filter(([, libre]) => libre).map(([k]) => k));
  }
  return out;
}

/** Bordes liberados de un paño: los de la regla (si está activa) y los marcados a mano, menos los dejados continuos. */
export function liberadosPano(p: PanoLosa, auto: Map<string, number[]>): number[] {
  return [...new Set([...(auto.get(p.id) ?? []), ...p.liberados])].filter((k) => !(p.continuos ?? []).includes(k)).sort((a, b) => a - b);
}
