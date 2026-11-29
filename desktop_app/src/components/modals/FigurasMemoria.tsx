// Figuras técnicas de la memoria de cálculo (SVG en blanco y negro, estilo de plano).
import { limitesConfinamiento } from "../../lib/norma";
import type { ReactNode } from "react";
import { distribucionEstribo } from "../../engine/capacidad";
import { seccionesEditadas } from "../../engine/secciones";
import { formatoCota, ubicarEtiqueta, type CajaTexto } from "../../lib/geometria";
import { acomodarBarras } from "../../lib/seccionDibujo";
import type { PayloadDiseno, SeccionTransversal } from "../../types/beamDTO";

const NEGRO = "#111";
const GRIS_VIGA = "#efefef", GRIS_APOYO = "#d6d6d6", GRIS_SECCION = "#e9e9e9";
const FS = 10;

function Pie({ n, children }: { n: number; children: ReactNode }) {
  return <p className="mb-4 mt-1 text-center text-[12.5px]"><b>Figura {n}.</b> {children}</p>;
}

function CotaH({ x1, x2, y, t }: { x1: number; x2: number; y: number; t: string }) {
  return (
    <g stroke={NEGRO} strokeWidth={0.6}>
      <line x1={x1} y1={y} x2={x2} y2={y} />
      {[x1, x2].map((x, i) => <g key={i}><line x1={x} y1={y - 4} x2={x} y2={y + 4} /><line x1={x - 3} y1={y + 3} x2={x + 3} y2={y - 3} strokeWidth={1} /></g>)}
      <text x={(x1 + x2) / 2} y={y - 3} fontSize={FS - 1} textAnchor="middle" stroke="none" fill={NEGRO}>{t}</text>
    </g>
  );
}

function Rotura({ x1, x2, y }: { x1: number; x2: number; y: number }) {
  const xc = (x1 + x2) / 2, d = Math.min(5, (x2 - x1) / 6);
  return <path d={`M${x1 - 5},${y} L${xc - d},${y} L${xc - d / 2},${y - 4} L${xc + d / 2},${y + 4} L${xc + d},${y} L${x2 + 5},${y}`} fill="none" stroke={NEGRO} strokeWidth={0.7} />;
}

const Achurado = ({ id }: { id: string }) => (
  <defs>
    <pattern id={id} patternUnits="userSpaceOnUse" width={5} height={5} patternTransform="rotate(45)">
      <line x1={0} y1={0} x2={0} y2={5} stroke={NEGRO} strokeWidth={0.5} />
    </pattern>
  </defs>
);

/** Elevación del tramo con apoyos, acero, estribos y cotas; con `x`, además la abscisa analizada (línea punteada). */
export function FiguraElevacion({ p, k, x = null, n }: { p: PayloadDiseno; k: number; x?: number | null; n: number }) {
  const a = p.apoyos_render[k], b = p.apoyos_render[k + 1];
  const t = p.tramos_render[k];
  const H = t.y_tope - t.y_fondo;
  const x0 = a.x_inicio - 0.05, x1 = b.x_fin + 0.05;
  const W = 600, mx = 20;
  const sx = (W - 2 * mx) / (x1 - x0), sy = Math.min(sx * 2.5, 92 / H);
  const X = (v: number) => mx + (v - x0) * sx;
  const barras = p.barras_despiece.filter((q) => q.x_fin > x0 && q.x_inicio < x1);
  const est = p.estribos_render.find((e) => e.tramo_idx === k);
  const cotasB = barras.filter((q) => q.apoyo_idx === k || q.apoyo_idx === k + 1);
  // Cotas de bastones en filas para que no se monten sobre las de otras capas
  const filasSup = Math.max(1, ...cotasB.filter((q) => q.cara === "sup").map((q) => q.nivel_dibujo));
  const filasInf = Math.max(0, ...cotasB.filter((q) => q.cara === "inf").map((q) => q.nivel_dibujo));
  const stub = 26, yCotaApoyos = 14, yT = yCotaApoyos + 14 * filasSup + 14 + stub;
  const Y = (v: number) => yT + (t.y_tope - v) * sy, yB = Y(t.y_fondo);
  const yCotasInf = yB + stub + 12, yLeyenda = Math.max(yCotasInf + 14 * filasInf + 8, yB + stub + 28);
  return (
    <figure className="my-3">
      <svg viewBox={`0 0 ${W} ${yLeyenda + 26}`} className="w-full" fontFamily="serif">
        <Achurado id={`mem-ach-${n}`} />
        <clipPath id={`mem-clip-${n}`}><rect x={X(x0)} y={0} width={X(x1) - X(x0)} height={yLeyenda} /></clipPath>
        {[a, b].map((ap, i) => (
          <g key={i}>
            <rect x={X(ap.x_inicio)} y={yT - stub} width={(ap.x_fin - ap.x_inicio) * sx} height={yB - yT + 2 * stub} fill={GRIS_APOYO} stroke="none" />
            {ap.tipo === "placa" && <rect x={X(ap.x_inicio)} y={yT - stub} width={(ap.x_fin - ap.x_inicio) * sx} height={yB - yT + 2 * stub} fill={`url(#mem-ach-${n})`} stroke="none" />}
            {[ap.x_inicio, ap.x_fin].map((xx, j) => (
              <g key={j}>
                <line x1={X(xx)} y1={yT - stub} x2={X(xx)} y2={yT} stroke={NEGRO} strokeWidth={1} />
                <line x1={X(xx)} y1={yB} x2={X(xx)} y2={yB + stub} stroke={NEGRO} strokeWidth={1} />
              </g>
            ))}
            <Rotura x1={X(ap.x_inicio)} x2={X(ap.x_fin)} y={yT - stub} />
            <Rotura x1={X(ap.x_inicio)} x2={X(ap.x_fin)} y={yB + stub} />
          </g>
        ))}
        <rect x={X(a.x_fin)} y={yT} width={X(b.x_inicio) - X(a.x_fin)} height={yB - yT} fill={GRIS_VIGA} stroke="none" />
        <rect x={X(a.x_inicio)} y={yT} width={X(a.x_fin) - X(a.x_inicio)} height={yB - yT} fill={GRIS_VIGA} stroke="none" />
        <rect x={X(b.x_inicio)} y={yT} width={X(b.x_fin) - X(b.x_inicio)} height={yB - yT} fill={GRIS_VIGA} stroke="none" />
        <line x1={X(x0)} y1={yT} x2={X(x1)} y2={yT} stroke={NEGRO} strokeWidth={1.1} />
        <line x1={X(x0)} y1={yB} x2={X(x1)} y2={yB} stroke={NEGRO} strokeWidth={1.1} />
        {est?.x_estribos.filter((q) => q > a.x_fin && q < b.x_inicio).map((q, i) => (
          <line key={i} x1={X(q)} y1={Y(est.y_superior)} x2={X(q)} y2={Y(est.y_inferior)} stroke="#6b6b6b" strokeWidth={0.55} />
        ))}
        <g clipPath={`url(#mem-clip-${n})`}>
          {barras.map((q) => (
            <path key={q.id_barra} d={q.geometria_svg.map(([px, py], i) => `${i ? "L" : "M"}${X(px)},${Y(py)}`).join(" ")}
                  fill="none" stroke={NEGRO} strokeWidth={1.6} strokeLinejoin="round" />
          ))}
          {(() => {
            const cajas: CajaTexto[] = [];
            return barras.filter((q) => !q.tipo.startsWith("CORRIDA")).map((q) => {
              const yy = Y(q.geometria_svg[q.gancho_inicio > 0 ? 1 : 0][1]);
              const yt = q.cara === "sup" ? yy + 10 : yy - 3, texto = `${q.cantidad}ø${q.diametro}`;
              const xt = ubicarEtiqueta([[X(Math.max(q.x_inicio, a.x_fin)), X(Math.min(q.x_fin, b.x_inicio))]], yt, texto.length * (FS - 1) * 0.56 + 4, FS, cajas);
              return <text key={`t${q.id_barra}`} x={xt} y={yt} fontSize={FS - 1} textAnchor="middle" fill={NEGRO}>{texto}</text>;
            });
          })()}
        </g>
        {(["sup", "inf"] as const).map((c) => {
          const corr = barras.find((q) => q.tipo.startsWith("CORRIDA") && q.cara === c);
          return corr ? <text key={c} x={X((a.x_fin + b.x_inicio) / 2)} y={c === "sup" ? yT - 3 : yB + 10} fontSize={FS - 1} textAnchor="middle" fill={NEGRO}>{`${corr.cantidad}ø${corr.diametro}`}</text> : null;
        })}
        <CotaH x1={X(a.x_inicio)} x2={X(a.x_fin)} y={yCotaApoyos} t={formatoCota(a.x_fin - a.x_inicio)} />
        <CotaH x1={X(a.x_fin)} x2={X(b.x_inicio)} y={yCotaApoyos} t={formatoCota(t.x_fin - t.x_inicio)} />
        <CotaH x1={X(b.x_inicio)} x2={X(b.x_fin)} y={yCotaApoyos} t={formatoCota(b.x_fin - b.x_inicio)} />
        {cotasB.map((q, i) => {
          const ap = p.apoyos_render[q.apoyo_idx!];
          const yC = q.cara === "sup" ? yCotaApoyos + 14 * q.nivel_dibujo : yCotasInf + 14 * (q.nivel_dibujo - 1);
          return ap === a && q.L_der ? <CotaH key={i} x1={X(a.x_fin)} x2={X(a.x_fin + q.L_der)} y={yC} t={formatoCota(q.L_der)} />
            : ap === b && q.L_izq ? <CotaH key={i} x1={X(b.x_inicio - q.L_izq)} x2={X(b.x_inicio)} y={yC} t={formatoCota(q.L_izq)} /> : null;
        })}
        {x != null && <>
          <line x1={X(x)} y1={yT - stub} x2={X(x)} y2={yB + stub + 16} stroke={NEGRO} strokeWidth={0.9} strokeDasharray="5 3" />
          <text x={X(x) + (X(x) > W - 90 ? -4 : 4)} y={yB + stub + 24} fontSize={FS} textAnchor={X(x) > W - 90 ? "end" : "start"} fill={NEGRO} fontStyle="italic"
                stroke="#fff" strokeWidth={3} paintOrder="stroke">x = {x.toFixed(2)} m</text>
        </>}
        {est && <>
          <text x={mx} y={yLeyenda + 6} fontSize={FS} fill={NEGRO}>{`Estribos 1ø${est.diametro}: ${distribucionEstribo(est)} c/ext.`}</text>
          <text x={mx} y={yLeyenda + 18} fontSize={FS} fill={NEGRO}>{`${est.n_estribos} estribos · V(${formatoCota(t.b_cm / 100)}x${formatoCota(t.h_cm / 100)}) (${t.b_cm} × ${t.h_cm} cm)`}</text>
        </>}
      </svg>
      <Pie n={n}>{x != null ? `Elevación del Tramo ${k + 1} con el punto analizado` : `Elevación y armado del Tramo ${k + 1}`}</Pie>
    </figure>
  );
}

function DibujoSeccion({ s, traccion, ox, oy, k, leyenda }: { s: SeccionTransversal; traccion: "sup" | "inf" | null; ox: number; oy: number; k: number; leyenda: boolean }) {
  const P = (x: number, y: number): [number, number] => [ox + x * k, oy + (s.h - y) * k];
  const grupos = (cara: string) => {
    const m = new Map<string, number>();
    s.varillas.filter((v) => v.cara === cara).forEach((v) => m.set(v.diametro, (m.get(v.diametro) ?? 0) + 1));
    return [...m.entries()].map(([d, n]) => `${n}ø${d}`).join(" + ");
  };
  const lleno = (cara: string) => traccion === null || cara === traccion;
  const W = s.b * k, H = s.h * k;
  // Estribo de esquinas redondeadas (como en el taller) con su gancho a 135°
  const xs = s.estribo.map((q) => P(q[0], q[1])[0]), ys = s.estribo.map((q) => P(q[0], q[1])[1]);
  const ex0 = Math.min(...xs), ex1 = Math.max(...xs), ey0 = Math.min(...ys), ey1 = Math.max(...ys);
  // Barras dentro del estribo, sin cruzar su línea, y esquinas del estribo concéntricas a ellas
  const { circulos, radioEstribo: radio } = acomodarBarras(
    s.varillas.map((v) => { const [cx, cy] = P(v.x, v.y); return { v, cx, cy, r: Math.max(2.6, v.r * k) }; }), ex0, ex1, ey0, ey1, 0.9);
  const cotaX = ox - 14, cotaY = oy + H + 8;
  return (
    <g>
      <rect x={ox} y={oy} width={W} height={H} fill={GRIS_SECCION} stroke={NEGRO} strokeWidth={1.1} />
      <rect x={ex0} y={ey0} width={ex1 - ex0} height={ey1 - ey0} rx={radio} fill="none" stroke={NEGRO} strokeWidth={0.9} />
      {s.gancho_estribo.map(([a, b], i) => <line key={i} x1={P(a[0], a[1])[0]} y1={P(a[0], a[1])[1]} x2={P(b[0], b[1])[0]} y2={P(b[0], b[1])[1]} stroke={NEGRO} strokeWidth={0.9} strokeLinecap="round" />)}
      {circulos.map(({ v, cx, cy, r }, i) => (
        <circle key={i} cx={cx} cy={cy} r={r} fill={lleno(v.cara) && v.cara !== "lateral" ? NEGRO : "#fff"} stroke={NEGRO} strokeWidth={0.6} />
      ))}
      {/* Cotas b y h con líneas de cota */}
      <line x1={ox} y1={cotaY} x2={ox + W} y2={cotaY} stroke={NEGRO} strokeWidth={0.6} />
      {[ox, ox + W].map((q) => <line key={q} x1={q - 3} y1={cotaY + 3} x2={q + 3} y2={cotaY - 3} stroke={NEGRO} strokeWidth={0.9} />)}
      <text x={ox + W / 2} y={cotaY + 12} fontSize={FS} textAnchor="middle" fill={NEGRO} fontStyle="italic">b = {Math.round(s.b * 100)} cm</text>
      <line x1={cotaX} y1={oy} x2={cotaX} y2={oy + H} stroke={NEGRO} strokeWidth={0.6} />
      {[oy, oy + H].map((q) => <line key={q} x1={cotaX - 3} y1={q + 3} x2={cotaX + 3} y2={q - 3} stroke={NEGRO} strokeWidth={0.9} />)}
      <text transform={`translate(${cotaX - 5},${oy + H / 2}) rotate(-90)`} fontSize={FS} textAnchor="middle" fill={NEGRO} fontStyle="italic">h = {Math.round(s.h * 100)} cm</text>
      {leyenda && (["sup", "inf"] as const).map((c) => grupos(c) && (
        <g key={c}>
          <circle cx={ox + W + 18} cy={c === "sup" ? oy + 8 : oy + H - 8} r={3.2} fill={lleno(c) ? NEGRO : "#fff"} stroke={NEGRO} />
          <text x={ox + W + 26} y={(c === "sup" ? oy + 8 : oy + H - 8) + 3.5} fontSize={FS} fill={NEGRO}>{grupos(c)}</text>
        </g>
      ))}
    </g>
  );
}

/** Figura 2: sección en la abscisa analizada con el acero colocado (● tracción, ○ compresión / piel). */
export function FiguraSeccion({ p, x, traccion, n, textoEstribo }: { p: PayloadDiseno; x: number; traccion: "sup" | "inf"; n: number; textoEstribo: string }) {
  const base = p.secciones_transversales.reduce((m, s) => (Math.abs(s.x_global - x) < Math.abs(m.x_global - x) ? s : m));
  const s = seccionesEditadas({ ...p, secciones_transversales: [{ ...base, x_global: x }] }, p.barras_despiece)[0];
  const k = Math.min(170 / s.h, 120 / s.b);
  const ox = 130, oy = 10;
  return (
    <figure className="my-3">
      <svg viewBox={`0 0 440 ${s.h * k + 40}`} className="mx-auto w-[80%]" fontFamily="serif">
        <DibujoSeccion s={s} traccion={traccion} ox={ox} oy={oy} k={k} leyenda />
        <text x={ox + s.b * k + 14} y={oy + (s.h * k) / 2 + 3} fontSize={FS} fill={NEGRO}>{textoEstribo}</text>
      </svg>
      <Pie n={n}>Sección en x = {x.toFixed(2)} m (acero colocado)</Pie>
    </figure>
  );
}

/** Figura 3: cara izquierda, centro de la luz y cara derecha del tramo, cada una con su leyenda de acero y estribo. */
export function FiguraTresSecciones({ p, k, n, estribo }: {
  p: PayloadDiseno; k: number; n: number; estribo: (posicion: "izq" | "centro" | "der") => string;
}) {
  const secs = seccionesEditadas(p, p.barras_despiece, p.estribos_render).filter((s) => s.tramo_idx === k);
  const orden = ["izq", "centro", "der"].map((pos) => secs.find((s) => s.posicion === pos)).filter(Boolean) as SeccionTransversal[];
  if (!orden.length) return null;
  const hMax = Math.max(...orden.map((s) => s.h)), bMax = Math.max(...orden.map((s) => s.b));
  const k_ = Math.min(96 / hMax, 62 / bMax);
  const titulos: Record<string, string> = { izq: "Cara izquierda", centro: "Centro de la luz", der: "Cara derecha" };
  return (
    <figure className="my-3">
      <svg viewBox={`0 0 600 ${hMax * k_ + 60}`} className="w-full" fontFamily="serif">
        {orden.map((s, i) => {
          const ox = 26 + i * 200, oy = 10;
          return (
            <g key={s.id_corte}>
              <DibujoSeccion s={s} traccion={null} ox={ox} oy={oy} k={k_} leyenda />
              <text x={ox + s.b * k_ + 18} y={oy + (s.h * k_) / 2 + 3} fontSize={FS - 1.5} fill={NEGRO}>{estribo(s.posicion)}</text>
              <text x={ox + (s.b * k_) / 2 + 40} y={oy + s.h * k_ + 34} fontSize={FS + 1} textAnchor="middle" fill={NEGRO}>{titulos[s.posicion]}</text>
            </g>
          );
        })}
      </svg>
      <Pie n={n}>Secciones de la viga: cara izquierda, centro de la luz y cara derecha (acero colocado)</Pie>
    </figure>
  );
}

/** Momento del tramo: envolvente Mu con la que se diseña (relleno) y ϕMn del acero colocado (línea). */
export function FiguraMomento({ p, k, n }: { p: PayloadDiseno; k: number; n: number }) {
  const c = p.curvas_analiticas[k];
  const W = 600, x0 = 62, x1 = W - 16, alto = 74;
  const muN = c.Mu_neg.map(Math.abs), muP = c.Mu_pos.map((v) => Math.max(0, v));
  const capN = c.phiMn_sup.map(Math.abs), capP = c.phiMn_inf.map(Math.abs);
  const maxM = Math.max(1, ...muN, ...muP, ...capN, ...capP);
  const xi = c.x_global[0], xf = c.x_global[c.x_global.length - 1];
  const X = (v: number) => x0 + ((v - xi) / Math.max(1e-6, xf - xi)) * (x1 - x0);
  const yBase = alto + 14;
  const Yn = (v: number) => yBase - (v / maxM) * alto, Yp = (v: number) => yBase + (v / maxM) * alto;
  const area = (vals: number[], Y: (v: number) => number) =>
    `M${X(xi)},${yBase} ${c.x_global.map((q, i) => `L${X(q)},${Y(vals[i])}`).join(" ")} L${X(xf)},${yBase} Z`;
  const linea = (vals: number[], Y: (v: number) => number) => c.x_global.map((q, i) => `${i ? "L" : "M"}${X(q)},${Y(vals[i])}`).join(" ");
  const kN = muN.indexOf(Math.max(...muN)), kP = muP.indexOf(Math.max(...muP));
  return (
    <figure className="my-3">
      <svg viewBox={`0 0 ${W} ${2 * alto + 52}`} className="w-full" fontFamily="serif">
        <path d={area(muN, Yn)} fill="#9a9a9a" stroke={NEGRO} strokeWidth={0.6} />
        <path d={area(muP, Yp)} fill="#d4d4d4" stroke={NEGRO} strokeWidth={0.6} />
        <line x1={x0} y1={yBase} x2={x1} y2={yBase} stroke={NEGRO} strokeWidth={1} />
        <path d={linea(capN, Yn)} fill="none" stroke={NEGRO} strokeWidth={1.4} />
        <path d={linea(capP, Yp)} fill="none" stroke={NEGRO} strokeWidth={1.4} />
        {[x0, x1].map((q) => <line key={q} x1={q} y1={yBase - alto - 4} x2={q} y2={yBase + alto + 4} stroke={NEGRO} strokeWidth={0.6} />)}
        <text x={x0 - 5} y={Yn(maxM) + 4} fontSize={FS - 1} textAnchor="end" fill={NEGRO}>{maxM.toFixed(2)} t·m</text>
        <text x={x0 - 5} y={Yp(maxM)} fontSize={FS - 1} textAnchor="end" fill={NEGRO}>{maxM.toFixed(2)} t·m</text>
        {muN[kN] > 0.005 && <text x={X(c.x_global[kN]) + (kN < c.x_global.length / 2 ? 4 : -4)} y={yBase - 5} fontSize={FS - 1} textAnchor={kN < c.x_global.length / 2 ? "start" : "end"}
                                  fill={NEGRO} stroke="#fff" strokeWidth={2.5} paintOrder="stroke">Mu⁻ = {muN[kN].toFixed(2)}</text>}
        {muP[kP] > 0.005 && <text x={X(c.x_global[kP]) + (kP < c.x_global.length / 3 ? 4 : kP > (2 * c.x_global.length) / 3 ? -4 : 0)} y={yBase + 11} fontSize={FS - 1}
                                  textAnchor={kP < c.x_global.length / 3 ? "start" : kP > (2 * c.x_global.length) / 3 ? "end" : "middle"}
                                  fill={NEGRO} stroke="#fff" strokeWidth={2.5} paintOrder="stroke">Mu⁺ = {muP[kP].toFixed(2)}</text>}
        <text x={(x0 + x1) / 2} y={2 * alto + 44} fontSize={FS} textAnchor="middle" fill={NEGRO}>Tramo {k + 1} · Ln = {(xf - xi).toFixed(2)} m</text>
      </svg>
      <Pie n={n}>Momento: envolvente Mu (relleno) y resistencia ϕMn del acero colocado (línea)</Pie>
    </figure>
  );
}

/** Momento torsor del tramo: envolvente Tu, umbral de torsión y, en la memoria por punto, la abscisa analizada. */
export function FiguraTorsor({ p, k, n, umbral, x }: { p: PayloadDiseno; k: number; n: number; umbral: number; x?: number }) {
  const c = p.curvas_analiticas[k];
  if (!c.Tu_max || !c.Tu_min) return null;
  const W = 600, x0 = 62, x1 = W - 16, alto = 60, yBase = alto + 12;
  const maxT = Math.max(umbral * 1.1, 0.01, ...c.Tu_max.map(Math.abs), ...c.Tu_min.map(Math.abs));
  const xi = c.x_global[0], xf = c.x_global[c.x_global.length - 1];
  const X = (v: number) => x0 + ((v - xi) / Math.max(1e-6, xf - xi)) * (x1 - x0);
  const Y = (v: number) => yBase - (v / maxT) * alto;
  const area = (vals: number[]) => `M${X(xi)},${yBase} ${c.x_global.map((q, i) => `L${X(q)},${Y(vals[i])}`).join(" ")} L${X(xf)},${yBase} Z`;
  const pico = (vals: number[], f: (a: number, b: number) => boolean) => vals.reduce((m, v, i) => (f(v, vals[m]) ? i : m), 0);
  const iMax = pico(c.Tu_max, (a, b) => a > b), iMin = pico(c.Tu_min, (a, b) => a < b);
  return (
    <figure className="my-3">
      <svg viewBox={`0 0 ${W} ${2 * alto + 42}`} className="w-full" fontFamily="serif">
        <path d={area(c.Tu_max)} fill="#c9c9c9" stroke={NEGRO} strokeWidth={0.6} />
        <path d={area(c.Tu_min)} fill="#c9c9c9" stroke={NEGRO} strokeWidth={0.6} />
        <line x1={x0} y1={yBase} x2={x1} y2={yBase} stroke={NEGRO} strokeWidth={1} />
        {[umbral, -umbral].map((u) => <line key={u} x1={x0} y1={Y(u)} x2={x1} y2={Y(u)} stroke={NEGRO} strokeWidth={0.6} strokeDasharray="5 3" />)}
        {[x0, x1].map((q) => <line key={q} x1={q} y1={yBase - alto - 4} x2={q} y2={yBase + alto + 4} stroke={NEGRO} strokeWidth={0.6} />)}
        <text x={x0 - 5} y={Y(maxT) + 4} fontSize={FS - 1} textAnchor="end" fill={NEGRO}>{maxT.toFixed(2)} t·m</text>
        <text x={x0 - 5} y={Y(-maxT)} fontSize={FS - 1} textAnchor="end" fill={NEGRO}>{(-maxT).toFixed(2)} t·m</text>
        <text x={x1 - 3} y={Y(umbral) - 3} fontSize={FS - 1.5} textAnchor="end" fill={NEGRO} stroke="#fff" strokeWidth={2.5} paintOrder="stroke">ϕTu umbral = {umbral.toFixed(2)}</text>
        <text x={X(c.x_global[iMax])} y={Y(c.Tu_max[iMax]) - 3} fontSize={FS - 1} textAnchor={iMax < c.x_global.length / 2 ? "start" : "end"} fill={NEGRO} stroke="#fff" strokeWidth={2.5} paintOrder="stroke">{c.Tu_max[iMax].toFixed(2)}</text>
        <text x={X(c.x_global[iMin])} y={Y(c.Tu_min[iMin]) + 10} fontSize={FS - 1} textAnchor={iMin < c.x_global.length / 2 ? "start" : "end"} fill={NEGRO} stroke="#fff" strokeWidth={2.5} paintOrder="stroke">{c.Tu_min[iMin].toFixed(2)}</text>
        {x != null && <line x1={X(x)} y1={yBase - alto - 4} x2={X(x)} y2={yBase + alto + 4} stroke={NEGRO} strokeWidth={0.9} strokeDasharray="2 2" />}
        <text x={(x0 + x1) / 2} y={2 * alto + 36} fontSize={FS} textAnchor="middle" fill={NEGRO}>Tramo {k + 1} · Ln = {(xf - xi).toFixed(2)} m</text>
      </svg>
      <Pie n={n}>Momento torsor: envolvente Tu y umbral de torsión (línea discontinua){x != null ? ", con el punto analizado" : ""}</Pie>
    </figure>
  );
}

/** Despiece del acero que pasa por el tramo: una línea por barra con cantidad, diámetro, longitud total y ganchos. */
export function FiguraDespiece({ p, k, n }: { p: PayloadDiseno; k: number; n: number }) {
  const a = p.apoyos_render[k], b = p.apoyos_render[k + 1];
  const x0 = a.x_inicio, x1 = b.x_fin, W = 600, mx = 34;
  const X = (v: number) => mx + ((Math.min(x1, Math.max(x0, v)) - x0) / Math.max(1e-6, x1 - x0)) * (W - 2 * mx);
  const PASO = 25;
  let y = 12;
  const grupos = (["sup", "inf"] as const).map((cara) => {
    const lista = p.barras_despiece.filter((q) => q.cara === cara && q.x_fin > x0 && q.x_inicio < x1)
      .sort((q, r) => Number(!q.tipo.startsWith("CORRIDA")) - Number(!r.tipo.startsWith("CORRIDA")) || q.x_inicio - r.x_inicio);
    const filas: number[] = [];
    const filaDe = lista.map((q) => {
      let f = filas.findIndex((fin) => fin + 0.4 < q.x_inicio);
      if (f < 0) { filas.push(q.x_fin); f = filas.length - 1; } else filas[f] = q.x_fin;
      return f;
    });
    const y0 = y + 12;
    y = y0 + filas.length * PASO + 6;
    return { cara, lista, filaDe, y0 };
  });
  return (
    <figure className="my-3">
      <svg viewBox={`0 0 ${W} ${y}`} className="w-full" fontFamily="serif">
        {grupos.map(({ cara, lista, filaDe, y0 }) => (
          <g key={cara}>
            <text x={0} y={y0 - 4} fontSize={FS - 1} fontStyle="italic" fill={NEGRO}>{cara === "sup" ? "Acero superior" : "Acero inferior"}</text>
            {lista.map((q, i) => {
              const yy = y0 + filaDe[i] * PASO + 12, s = cara === "sup" ? 1 : -1;
              const ini = q.x_inicio >= x0, fin = q.x_fin <= x1;
              const xa = X(q.x_inicio), xb = X(q.x_fin);
              let d = `M${xa},${yy} L${xb},${yy}`;
              if (q.gancho_inicio > 0 && ini) d = `M${xa},${yy + s * 6} L${xa},${yy} L${xb},${yy}`;
              if (q.gancho_fin > 0 && fin) d += ` L${xb},${yy + s * 6}`;
              return (
                <g key={q.id_barra}>
                  <path d={d} fill="none" stroke={NEGRO} strokeWidth={1.4} />
                  {!ini && <text x={xa - 3} y={yy + 3} fontSize={FS - 1} textAnchor="end" fill={NEGRO}>…</text>}
                  {!fin && <text x={xb + 3} y={yy + 3} fontSize={FS - 1} fill={NEGRO}>…</text>}
                  <text x={(xa + xb) / 2} y={yy - 3} fontSize={FS - 1} textAnchor="middle" fill={NEGRO}>{`${q.cantidad}ø${q.diametro}  L = ${q.longitud_total.toFixed(2)} m`}</text>
                </g>
              );
            })}
          </g>
        ))}
      </svg>
      <Pie n={n}>Despiece del acero que pasa por el Tramo {k + 1} (longitud total de cada barra, ganchos incluidos; «…» indica que continúa en el tramo vecino)</Pie>
    </figure>
  );
}

/** Línea guía oblicua con su texto (esquema de requisitos sísmicos). */
function Guia({ x1, y1, x2, y2, lineas, anchor = "start" }: { x1: number; y1: number; x2: number; y2: number; lineas: string[]; anchor?: "start" | "end" | "middle" }) {
  return (
    <g>
      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={NEGRO} strokeWidth={0.5} />
      <circle cx={x1} cy={y1} r={1.4} fill={NEGRO} />
      {lineas.map((t, i) => (
        <text key={i} x={x2 + (anchor === "start" ? 3 : anchor === "end" ? -3 : 0)} y={y2 + 3 + i * 11} fontSize={FS - 1.5} textAnchor={anchor} fill={NEGRO}>{t}</text>
      ))}
    </g>
  );
}

/** Figura 4: requisitos sísmicos de flexión y estribos (E.060 21.4.4 / 21.5), esquema acotado con líneas guía. */
export function FiguraRequisitosSismicos({ sistema, n, norma = "2009" }: { sistema: "porticos" | "muros" | "albanileria"; n: number; norma?: "2009" | "2019" }) {
  const lim = limitesConfinamiento(sistema, norma);
  const porticos = sistema === "porticos";
  const artCorr = porticos ? "21.5.2.1" : "21.4.4.1";
  const artCap = porticos ? "21.5.2.2" : "21.4.4.3";
  const artConf = norma === "2019" ? "E.060 2019" : porticos ? "21.5.3.2" : "21.4.4.4";
  const artFuera = norma === "2019" ? "E.060 2019" : porticos ? "21.5.3.4" : "21.4.4.5";
  const W = 600, xa0 = 30, xa1 = 70, xb0 = 530, xb1 = 570;   // apoyos izquierdo y derecho
  const yT = 110, yB = 150, zona = 95;                       // viga y ancho de la zona 2h (px)
  const estribos: number[] = [];
  for (let x = xa1 + 6; x <= xa1 + zona; x += 9) estribos.push(x, xb0 - (x - xa1));
  for (let x = xa1 + zona + 18; x < xb0 - zona - 6; x += 22) estribos.push(x);
  return (
    <figure className="my-3">
      <svg viewBox={`0 0 ${W} 240`} className="w-full" fontFamily="serif">
        <text x={6} y={14} fontSize={FS - 1} fill={NEGRO}>{porticos ? "Pórticos (E.060 21.5)" : "Muros o dual tipo I (E.060 21.4)"}</text>
        {/* Apoyos con roturas */}
        {[[xa0, xa1], [xb0, xb1]].map(([x0, x1], i) => (
          <g key={i}>
            <rect x={x0} y={yT - 50} width={x1 - x0} height={yB - yT + 100} fill="#eee" stroke="none" />
            <line x1={x0} y1={yT - 50} x2={x0} y2={yB + 50} stroke={NEGRO} strokeWidth={0.8} />
            <line x1={x1} y1={yT - 50} x2={x1} y2={yT} stroke={NEGRO} strokeWidth={0.8} />
            <line x1={x1} y1={yB} x2={x1} y2={yB + 50} stroke={NEGRO} strokeWidth={0.8} />
            <Rotura x1={x0} x2={x1} y={yT - 50} />
            <Rotura x1={x0} x2={x1} y={yB + 50} />
          </g>
        ))}
        {/* Zonas de confinamiento 2h sombreadas */}
        <rect x={xa1} y={yT} width={zona} height={yB - yT} fill="#ddd" />
        <rect x={xb0 - zona} y={yT} width={zona} height={yB - yT} fill="#ddd" />
        <line x1={xa1} y1={yT} x2={xb0} y2={yT} stroke={NEGRO} strokeWidth={0.9} />
        <line x1={xa1} y1={yB} x2={xb0} y2={yB} stroke={NEGRO} strokeWidth={0.9} />
        <CotaH x1={xa1} x2={xa1 + zona} y={yT - 12} t="2h" />
        <CotaH x1={xb0 - zona} x2={xb0} y={yT - 12} t="2h" />
        {/* Estribos */}
        {estribos.map((x, i) => <line key={i} x1={x} y1={yT + 3} x2={x} y2={yB - 3} stroke={NEGRO} strokeWidth={0.6} />)}
        {/* Acero corrido arriba/abajo y bastones superiores en los extremos */}
        <line x1={xa0 + 6} y1={yT + 5} x2={xb1 - 6} y2={yT + 5} stroke={NEGRO} strokeWidth={1.4} />
        <line x1={xa0 + 6} y1={yB - 5} x2={xb1 - 6} y2={yB - 5} stroke={NEGRO} strokeWidth={1.4} />
        <line x1={xa0 + 6} y1={yT + 9} x2={xa1 + zona + 30} y2={yT + 9} stroke={NEGRO} strokeWidth={1.4} />
        <line x1={xb0 - zona - 30} y1={yT + 9} x2={xb1 - 6} y2={yT + 9} stroke={NEGRO} strokeWidth={1.4} />
        {/* Líneas guía */}
        <Guia x1={xa1 + 30} y1={yT + 5} x2={110} y2={36} lineas={[`≥ 2 barras corridas arriba y abajo (${artCorr})`]} />
        <Guia x1={xa1 + 2} y1={yB - 5} x2={150} y2={60} lineas={[`en la cara: ϕMn⁺ ≥ ${porticos ? "1/2" : "1/3"} Mu⁻ de esa cara (${artCap})`]} />
        <Guia x1={(xa1 + xb0) / 2 + 40} y1={yT + 5} x2={380} y2={36} lineas={[`en toda sección ≥ 1/4 ϕMn máx (${artCap})`]} />
        <Guia x1={xa1 + 6} y1={yB - 2} x2={60} y2={214} lineas={[`1er estribo ≤ 5 cm (${artConf})`]} />
        <Guia x1={xa1 + 50} y1={yB - 2} x2={200} y2={214}
              lineas={[`s ≤ min(d/4${lim.d4Min15 ? " (≥ 15 cm)" : ""}, ${lim.multDb} db, ${lim.usa24de ? "24 de, " : ""}${lim.topeCm} cm)`]} />
        <Guia x1={(xa1 + xb0) / 2 + 60} y1={yB - 2} x2={420} y2={206} lineas={[`s ≤ d/2 (${artFuera})`, "empalmes clase A o B (12.15)"]} />
      </svg>
      <Pie n={n}>Requisitos sísmicos de flexión y estribos (E.060 {porticos ? "21.5" : "21.4.4"})</Pie>
    </figure>
  );
}
