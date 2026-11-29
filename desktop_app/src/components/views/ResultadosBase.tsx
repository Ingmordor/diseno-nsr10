// Resultados de la cimentación en la planta de la base, como «Mostrar» de ETABS: contornos sobre la malla del motor
// (presión, asentamiento, momentos), un solo valor por zapata (o su D/C con la escala de ETABS) y los diagramas de las
// vigas de cimentación. El texto no escala con el zoom.

import type { ReactNode } from "react";
import type { ColumnaBase } from "../../lib/cimentacion";
import { ESCALA_CONTORNO, ESCALA_DC, colorContorno, colorDC } from "../../lib/colores";
import type { MostrarCim, VigaCimentacion, Zapata } from "../../store/useCimentacionStore";
import type { CamposComponente, ResultadoCimentacion, ResultadoZapata } from "../../types/cimentacionDTO";

const ENVOLVENTE = "Envolvente";

interface Props {
  r: ResultadoCimentacion;
  mostrar: MostrarCim;
  combo: string;
  zapatas: Zapata[];
  vigas: VigaCimentacion[];
  columnas: ColumnaBase[];
  X: (x: number) => number;
  Y: (y: number) => number;
  px: (v: number) => number;
}

const CONTINUOS: MostrarCim[] = ["presion", "asentamiento", "m11", "m22"];
export const UNIDAD: Partial<Record<MostrarCim, string>> = { presion: "kgf/cm²", asentamiento: "cm", m11: "tonf·m/m", m22: "tonf·m/m" };

/** Valor por nodo (presión, asentamiento) o por elemento (momentos) del campo pedido. */
function campo(c: CamposComponente, mostrar: MostrarCim, combo: string): { nodo?: number[]; elem?: number[] } {
  if (mostrar === "presion") {
    if (combo !== ENVOLVENTE && c.presion[combo]) return { nodo: c.presion[combo] };
    const ks = Object.values(c.presion);
    return { nodo: c.nodos.map((_, i) => Math.max(0, ...ks.map((v) => v[i]))) };
  }
  if (mostrar === "asentamiento") return { nodo: c.asentamiento };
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
export function CapaResultados({ r, mostrar, combo, zapatas, vigas, columnas, X, Y, px }: Props) {
  const out: ReactNode[] = [];
  if (CONTINUOS.includes(mostrar)) {
    const [lo, hi] = rangoCampo(r, mostrar, combo);
    r.componentes.forEach((c, ci) => {
      const f = campo(c, mostrar, combo);
      c.elems.forEach((e, k) => {
        const v = f.elem ? f.elem[k] : e.reduce((s, n) => s + (f.nodo as number[])[n], 0) / 4;
        const pts = e.map((n) => `${X(c.nodos[n][0])},${Y(c.nodos[n][1])}`).join(" ");
        const col = colorContorno((v - lo) / (hi - lo));
        out.push(<polygon key={`c${ci}-${k}`} points={pts} fill={col} stroke={col} strokeWidth={0.5} vectorEffect="non-scaling-stroke" pointerEvents="none" />);
      });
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
    const a = columnas.find((q) => q.c.id === v.colA), b = columnas.find((q) => q.c.id === v.colB);
    if (!rv || !a || !b) return;
    const L = Math.hypot(b.cx - a.cx, b.cy - a.cy) || 1, ux = (b.cx - a.cx) / L, uy = (b.cy - a.cy) / L;
    const diagrama = mostrar === "m11" || mostrar === "m22" ? [rv.M_max, rv.M_min] : mostrar === "corte" ? [rv.V, rv.V.map((x) => -x)] : null;
    if (diagrama) {
      const vmax = Math.max(1e-6, ...diagrama.flat().map(Math.abs));
      const esc = px(36) / vmax;        // 36 px para el valor máximo
      diagrama.forEach((serie, si) => {
        const p = rv.estaciones.map((s, i) => [X(a.cx + ux * s) - uy * serie[i] * esc, Y(a.cy + uy * s) - ux * serie[i] * esc]);
        const d = `M${X(a.cx)},${Y(a.cy)}L${p.map((q) => q.join(",")).join("L")}L${X(b.cx)},${Y(b.cy)}Z`;
        out.push(<path key={`vd${v.id}${si}`} d={d} fill={si ? "rgba(220,38,38,0.25)" : "rgba(37,99,235,0.25)"} stroke={si ? "var(--sb-fail)" : "#2563eb"}
                       strokeWidth={0.8} vectorEffect="non-scaling-stroke" pointerEvents="none" />);
      });
    } else if (mostrar !== "armado" && mostrar !== "presion" && mostrar !== "asentamiento") {
      out.push(<line key={`vl${v.id}`} x1={X(a.cx)} y1={Y(a.cy)} x2={X(b.cx)} y2={Y(b.cy)} stroke={colorDC(rv.dc)} strokeWidth={px(6)} strokeOpacity={0.6} pointerEvents="none" />);
    }
  });
  return <g>{out}</g>;
}

/** Rótulos: un solo valor por zapata, en su mitad inferior para no taparse con la columna (armado: X e Y). */
export function RotulosResultados({ r, mostrar, zapatas, X, Y, px }: Pick<Props, "r" | "mostrar" | "zapatas" | "X" | "Y" | "px">) {
  const out: ReactNode[] = [];
  zapatas.forEach((z) => {
    const rz = r.zapatas[z.id];
    if (!rz) return;
    const cx = X((z.x0 + z.x1) / 2), cy = Y((z.y0 + z.y1) / 2), yr = Y(z.y0 + (z.y1 - z.y0) / 4);
    const fs = px(11);
    const halo = { stroke: "var(--sb-bg)", strokeWidth: px(3), paintOrder: "stroke" as const };
    if (mostrar === "armado") {
      out.push(
        <g key={`t${z.id}`} pointerEvents="none" fontSize={fs} fill="var(--sb-text)" textAnchor="middle" {...halo}>
          <text x={cx} y={Y(z.y0) - px(4)}>{rz.flexion.x.armado_inf ?? "—"}</text>
          <text transform={`translate(${X(z.x1) - px(4)},${cy}) rotate(-90)`}>{rz.flexion.y.armado_inf ?? "—"}</text>
          {(rz.flexion.x.armado_sup || rz.flexion.y.armado_sup) && <text x={cx} y={yr + fs * 0.35} fill="var(--sb-text-dim)">sup. {rz.flexion.x.armado_sup ?? "—"} / {rz.flexion.y.armado_sup ?? "—"}</text>}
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
    return (
      <div className={caja}>
        <div className="mb-0.5 text-[var(--sb-text-dim)]">{UNIDAD[mostrar]}{mostrar === "presion" ? ` · ${combo}` : mostrar === "asentamiento" ? " · CM + CV" : " · envolvente"}</div>
        <div className="flex items-center gap-1">
          <span>{lo.toFixed(2)}</span>
          <div className="flex h-[8px] w-[120px]">{ESCALA_CONTORNO.map((c) => <div key={c} className="flex-1" style={{ background: c }} />)}</div>
          <span>{hi.toFixed(2)}</span>
        </div>
      </div>
    );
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
