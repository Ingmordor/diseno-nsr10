// Resultados de la cimentación en la planta de la base, como «Mostrar» de ETABS: contornos sobre la malla del motor
// (presión, asentamiento, momentos), un solo valor por zapata (o su D/C con la escala de ETABS) y los diagramas de las
// vigas de cimentación. El texto no escala con el zoom.

import type { ReactNode } from "react";
import { apoyosVigaCim, type Caja, type ColumnaBase } from "../../lib/cimentacion";
import type { Placa } from "../../types/beamDTO";
import { ESCALA_DC, colorDC } from "../../lib/colores";
import { nombreCombo } from "../../lib/geometria";
import { anchoTexto } from "./AlzadoEstribos";
import type { MostrarCim, VigaCimentacion, Zapata } from "../../store/useCimentacionStore";
import type { CamposComponente, ResultadoCimentacion, ResultadoZapata } from "../../types/cimentacionDTO";

import { CapaContornos, LeyendaContornos, nivelesContorno, promedioNodal } from "./contornos";

const ENVOLVENTE = "Envolvente";
const NOMBRE: Partial<Record<MostrarCim, string>> = { presion: "Presión del suelo", asentamiento: "Asentamiento", m11: "Momento M11", m22: "Momento M22" };

interface Props {
  r: ResultadoCimentacion;
  mostrar: MostrarCim;
  combo: string;
  zapatas: Zapata[];
  vigas: VigaCimentacion[];
  columnas: ColumnaBase[];
  /** Placas de concreto de la base: apoyos de vigas de cimentación en sus nudos. */
  placas: Placa[];
  X: (x: number) => number;
  Y: (y: number) => number;
  px: (v: number) => number;
}

const CONTINUOS: MostrarCim[] = ["presion", "asentamiento", "m11", "m22"];
export const UNIDAD: Partial<Record<MostrarCim, string>> = { presion: "kgf/cm²", asentamiento: "cm", m11: "tonf·m/m", m22: "tonf·m/m" };

/** Valor por nodo (presión, asentamiento) o por elemento (momentos) del campo pedido. */
function campo(c: CamposComponente, mostrar: MostrarCim, combo: string): { nodo?: number[]; elem?: number[] } {
  // Presión y asentamiento con el signo de SAFE: compresión del suelo y descenso negativos (lo mayor, en magenta)
  if (mostrar === "presion") {
    if (combo !== ENVOLVENTE && c.presion[combo]) return { nodo: c.presion[combo].map((v) => -v) };
    const ks = Object.values(c.presion);
    return { nodo: c.nodos.map((_, i) => -Math.max(0, ...ks.map((v) => v[i]))) };
  }
  if (mostrar === "asentamiento") return { nodo: c.asentamiento.map((v) => -v) };
  const [mx, mn] = mostrar === "m11" ? [c.m11_max, c.m11_min] : [c.m22_max, c.m22_min];
  return { elem: mx.map((v, i) => (Math.abs(v) >= Math.abs(mn[i]) ? v : mn[i])) };
}

/** Rango del campo en todos los componentes, con límites redondos. */
export function rangoCampo(r: ResultadoCimentacion, mostrar: MostrarCim, combo: string): [number, number] {
  let lo = Infinity, hi = -Infinity;
  r.componentes.forEach((c) => {
    const f = campo(c, mostrar, combo);
    (f.nodo ? f.nodo.filter((_, i) => c.placa[i]) : f.elem ?? []).forEach((v) => { lo = Math.min(lo, v); hi = Math.max(hi, v); });
  });
  if (!Number.isFinite(lo)) return [0, 1];
  if (hi - lo < 1e-9) hi = lo + 1;
  return [lo, hi];
}

/** Valor del rótulo de una zapata para lo que se muestra. */
function valorZapata(z: ResultadoZapata, mostrar: MostrarCim): { v: number; dc: boolean } | null {
  switch (mostrar) {
    case "presion": return { v: z.presion.max, dc: false };
    case "asentamiento": return { v: z.asentamiento.max, dc: false };
    case "m11": return { v: Math.max(z.flexion.x.mu_pos, -z.flexion.x.mu_neg), dc: false };
    case "m22": return { v: Math.max(z.flexion.y.mu_pos, -z.flexion.y.mu_neg), dc: false };
    case "punzonamiento": { const v = Object.values(z.punzonamiento); return v.length ? { v: Math.max(...v.map((p) => p.dc)), dc: true } : null; }
    case "corte": return { v: Math.max(z.corte.x.dc, z.corte.y.dc), dc: true };
    case "dc": return { v: z.dc, dc: true };
    default: return null;
  }
}

/** Contornos, colores de D/C y diagramas de vigas: debajo de columnas y muros. */
export function CapaResultados({ r, mostrar, combo, zapatas, vigas, columnas, placas, X, Y, px }: Props) {
  const out: ReactNode[] = [];
  if (CONTINUOS.includes(mostrar)) {
    const [lo, hi] = rangoCampo(r, mostrar, combo);
    r.componentes.forEach((c, ci) => {
      const f = campo(c, mostrar, combo);
      const v = f.nodo ?? promedioNodal(c.nodos.length, c.elems, f.elem ?? []);
      out.push(<CapaContornos key={`c${ci}`} nodos={c.nodos} elems={c.elems} v={v} niveles={nivelesContorno(lo, hi)} X={X} Y={Y} />);
    });
  } else if (mostrar !== "armado") {
    zapatas.forEach((z) => {
      const rz = r.zapatas[z.id];
      const v = rz ? valorZapata(rz, mostrar) : null;
      if (!v) return;
      out.push(<rect key={`d${z.id}`} x={X(z.x0)} y={Y(z.y1)} width={X(z.x1) - X(z.x0)} height={Y(z.y0) - Y(z.y1)} fill={colorDC(v.v)}
                     fillOpacity={0.55} pointerEvents="none" />);
    });
  }
  // Vigas: D/C en los modos de verificación; diagrama M o V en los de momento y corte
  vigas.forEach((v) => {
    const rv = r.vigas[v.id];
    const ab = apoyosVigaCim(v, columnas, placas);
    if (!rv || !ab) return;
    const [a, b] = ab;
    const L = Math.hypot(b.cx - a.cx, b.cy - a.cy) || 1, ux = (b.cx - a.cx) / L, uy = (b.cy - a.cy) / L;
    const diagrama = mostrar === "m11" || mostrar === "m22" ? [rv.M_max, rv.M_min] : mostrar === "corte" ? [rv.V, rv.V.map((x) => -x)] : null;
    if (diagrama) {
      const vmax = Math.max(1e-6, ...diagrama.flat().map(Math.abs));
      const esc = px(36) / vmax;        // 36 px para el valor máximo
      diagrama.forEach((serie, si) => {
        const p = rv.estaciones.map((s, i) => [X(a.cx + ux * s) - uy * serie[i] * esc, Y(a.cy + uy * s) - ux * serie[i] * esc]);
        const d = `M${X(a.cx)},${Y(a.cy)}L${p.map((q) => q.join(",")).join("L")}L${X(b.cx)},${Y(b.cy)}Z`;
        // Los colores de los diagramas de la planta de vigas (PlantaView): momento y cortante, positivo y negativo
        const [fill, stroke] = mostrar === "corte" ? (si ? ["var(--sb-mneg-fill)", "var(--sb-mneg-stroke)"] : ["var(--sb-mpos-fill)", "var(--sb-mpos-stroke)"])
          : si ? ["var(--sb-mom-neg-fill)", "var(--sb-mom-neg)"] : ["var(--sb-mom-pos-fill)", "var(--sb-mom-pos)"];
        out.push(<path key={`vd${v.id}${si}`} d={d} fill={fill} stroke={stroke} strokeWidth={0.8} vectorEffect="non-scaling-stroke" pointerEvents="none" />);
      });
    } else if (mostrar !== "armado" && mostrar !== "presion" && mostrar !== "asentamiento") {
      out.push(<line key={`vl${v.id}`} x1={X(a.cx)} y1={Y(a.cy)} x2={X(b.cx)} y2={Y(b.cy)} stroke={colorDC(rv.dc)} strokeWidth={px(6)} strokeOpacity={0.6} pointerEvents="none" />);
    }
  });
  return <g>{out}</g>;
}

type Caja4 = [number, number, number, number];

/** Centro (y del dibujo, hacia abajo) más cercano a `y` de un texto girado de largo `w` en la franja x0..x1, entre lo y hi,
 *  sin tocar las cajas (con `aire`); null si no hay sitio. */
function centroLibre(y: number, w: number, [x0, x1]: [number, number], lo: number, hi: number, cajas: Caja4[], aire: number): number | null {
  const a = lo + w / 2, b = hi - w / 2;
  if (a > b) return null;
  const prohibido = cajas.filter((c) => c[0] < x1 && c[2] > x0).map(([, c1, , c3]) => [c1 - w / 2 - aire, c3 + w / 2 + aire]);
  const libres = [Math.min(b, Math.max(a, y)), ...prohibido.flat()].filter((v) => v >= a - 1e-9 && v <= b + 1e-9 && !prohibido.some(([p, q]) => v > p + 1e-9 && v < q - 1e-9));
  return libres.length ? libres.reduce((m, v) => (Math.abs(v - y) < Math.abs(m - y) ? v : m)) : null;
}

/**
 * Rótulos: un solo valor por zapata, en su mitad inferior para no taparse con la columna. En «Armado», el acero en X
 * abajo y el de Y girado junto al borde derecho, a la altura libre más cercana a su centro: sin cruzarse entre ellos ni
 * con los nombres (`evitar`, m); si dentro no hay sitio, por fuera de ese borde.
 */
export function RotulosResultados({ r, mostrar, zapatas, X, Y, px, evitar = [] }: Pick<Props, "r" | "mostrar" | "zapatas" | "X" | "Y" | "px"> & { evitar?: Caja[] }) {
  const out: ReactNode[] = [];
  const nombres = evitar.map((c): Caja4 => [X(c.x0), Y(c.y1), X(c.x1), Y(c.y0)]);
  zapatas.forEach((z) => {
    const rz = r.zapatas[z.id];
    if (!rz) return;
    const cx = X((z.x0 + z.x1) / 2), cy = Y((z.y0 + z.y1) / 2), yr = Y(z.y0 + (z.y1 - z.y0) / 4);
    const fs = px(11);
    // El halo de las anotaciones de las plantas (sb-anot): 2.5 px, de esquinas redondas para que no asome en punta
    const halo = { stroke: "var(--sb-bg)", strokeWidth: px(2.5), strokeLinejoin: "round" as const, paintOrder: "stroke" as const };
    if (mostrar === "armado") {
      const tx = rz.flexion.x.armado_inf ?? "—", ty = rz.flexion.y.armado_inf ?? "—";
      const sup = rz.flexion.x.armado_sup || rz.flexion.y.armado_sup ? `sup. ${rz.flexion.x.armado_sup ?? "—"} / ${rz.flexion.y.armado_sup ?? "—"}` : null;
      // Cajas (unidades del dibujo, y hacia abajo): el de X junto al borde inferior y el superior sobre él si no cabe más arriba
      const yx = Y(z.y0) - px(4), ySup = Math.min(yr + fs * 0.35, yx - 1.4 * fs);
      const caja = (x: number, y: number, t: string): Caja4 => [x - anchoTexto(t, fs) / 2, y - 0.8 * fs, x + anchoTexto(t, fs) / 2, y + 0.25 * fs];
      // El de Y: su línea base a px(4) del borde, con las letras hacia adentro. Sin sitio dentro, por fuera de ese borde y
      // de lo que asome de los de abajo (en una zapata más angosta que ellos), sin tapar un nombre ni otra zapata; si
      // tampoco, dentro sin cruzarse con los de abajo (los nombres van encima) y, al final, afuera a media altura
      const abajo = [caja(cx, yx, tx), ...(sup ? [caja(cx, ySup, sup)] : [])], lo = Y(z.y1) + px(4), hi = Y(z.y0) - px(4);
      const xy = X(z.x1) - px(4), wy = anchoTexto(ty, fs), xf = Math.max(X(z.x1), ...abajo.map((c) => c[2])) + px(4) + 0.8 * fs;
      const dentro: [number, number] = [xy - 0.8 * fs, xy + 0.25 * fs], afuera: [number, number] = [xf - 0.8 * fs, xf + 0.25 * fs];
      const otras = zapatas.filter((o) => o !== z).map((o): Caja4 => [X(o.x0), Y(o.y1), X(o.x1), Y(o.y0)]);
      const yIn = centroLibre(cy, wy, dentro, lo, hi, [...abajo, ...nombres], px(3));
      const yOut = yIn === null ? centroLibre(cy, wy, afuera, Y(z.y1) - wy / 2, Y(z.y0) + wy / 2, [...abajo, ...nombres, ...otras], px(3)) : null;
      const yIn2 = yIn === null && yOut === null ? centroLibre(cy, wy, dentro, lo, hi, abajo, px(3)) : null;
      const [xt, yt] = yIn !== null ? [xy, yIn] : yOut !== null ? [xf, yOut] : yIn2 !== null ? [xy, yIn2] : [xf, cy];
      out.push(
        <g key={`t${z.id}`} pointerEvents="none" fontSize={fs} fill="var(--sb-text)" textAnchor="middle" {...halo}>
          <text x={cx} y={yx}>{tx}</text>
          <text transform={`translate(${xt},${yt}) rotate(-90)`}>{ty}</text>
          {sup && <text x={cx} y={ySup} fill="var(--sb-text-dim)">{sup}</text>}
        </g>);
      return;
    }
    const v = valorZapata(rz, mostrar);
    if (!v) return;
    out.push(<text key={`t${z.id}`} x={cx} y={yr + fs * 0.35} fontSize={fs} fontWeight={600} textAnchor="middle" pointerEvents="none"
                   fill={v.dc && v.v > 1 ? "var(--sb-fail)" : "var(--sb-text)"} {...halo}>{v.v.toFixed(2)}</text>);
  });
  return <g>{out}</g>;
}

/** Leyenda compacta (opaca) de lo que se muestra. */
export function LeyendaResultados({ r, mostrar, combo }: { r: ResultadoCimentacion; mostrar: MostrarCim; combo: string }) {
  const caja = "pointer-events-none absolute bottom-1.5 right-1.5 rounded-[3px] border border-[var(--sb-border-strong)] bg-[var(--sb-bg)] px-1.5 py-1 text-[10px] shadow";
  if (CONTINUOS.includes(mostrar)) {
    const [lo, hi] = rangoCampo(r, mostrar, combo);
    const caso = mostrar === "presion" ? combo : mostrar === "asentamiento" ? "CM+CV" : "Envolvente";
    return <LeyendaContornos titulo={`${NOMBRE[mostrar]} (${nombreCombo(caso)}) [${UNIDAD[mostrar]}]`} niveles={nivelesContorno(lo, hi)} />;
  }
  if (mostrar === "armado" || mostrar === "modelo") return null;
  const tramos = ESCALA_DC.map((t, i) => [i ? ESCALA_DC[i - 1].hasta : 0, t.hasta, t.color] as const);
  return (
    <div className={`${caja} flex items-center gap-1.5`}>
      {tramos.map(([a, b, c]) => (
        <span key={c} className="flex items-center gap-0.5"><span className="inline-block h-[8px] w-[12px]" style={{ background: c }} />{Number.isFinite(b) ? `${a.toFixed(1)}–${b.toFixed(1)}` : `> ${a.toFixed(1)}`}</span>
      ))}
    </div>
  );
}
