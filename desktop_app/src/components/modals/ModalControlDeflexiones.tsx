// Memoria «Control de deflexiones en vigas» (NTE E.060 9.6): teoría con los materiales del proyecto y, si hay una
// viga diseñada, el cálculo de cada uno de sus tramos.

import katex from "katex";
import { Printer, Save } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { nombreCasoDeflexion, recalcularCapacidad, seccionesDePayload, verificarDeflexionViga } from "../../engine/capacidad";
import { useBeamStore, vigaDe } from "../../store/useBeamStore";
import { VentanaModal } from "./VentanaModal";

function Tex({ f }: { f: string }) {
  const html = useMemo(() => katex.renderToString(f, { throwOnError: false, displayMode: false }), [f]);
  return <span dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Fórmula centrada con su referencia a la derecha. */
const Formula = ({ children }: { children: ReactNode }) => <div className="my-4 flex items-center justify-center gap-10">{children}</div>;
const H2 = ({ children }: { children: ReactNode }) => <h2 className="mb-2 mt-5 text-[17px] font-bold leading-[1.25]">{children}</h2>;
const H3 = ({ children }: { children: ReactNode }) => <h3 className="mb-1 mt-4 text-[14px] font-bold">{children}</h3>;
const Pie = ({ children }: { children: ReactNode }) => <p className="mx-6 mb-3 mt-1 text-[12px]">{children}</p>;

const LINEA = "#000";

/** Figura 1: sección transformada fisurada. */
function FiguraSeccionFisurada() {
  const X0 = 150, X1 = 270, Y0 = 16, Y1 = 246, YN = 88, YS = 36, YI = 220;
  const cota = (x: number, y0: number, y1: number, t: string) => (
    <g>
      <line x1={x} y1={y0} x2={x} y2={y1} stroke={LINEA} strokeWidth={0.7} />
      <line x1={x - 4} y1={y0} x2={x + 4} y2={y0} stroke={LINEA} strokeWidth={0.7} />
      <line x1={x - 4} y1={y1} x2={x + 4} y2={y1} stroke={LINEA} strokeWidth={0.7} />
      <text x={x - 8} y={(y0 + y1) / 2 + 3} fontSize={10} textAnchor="end">{t}</text>
    </g>
  );
  const nota = (x: number, y: number, xt: number, yt: number, t: string) => (
    <g>
      <line x1={x} y1={y} x2={xt - 4} y2={yt} stroke={LINEA} strokeWidth={0.5} />
      <text x={xt} y={yt + 3.5} fontSize={10}>{t}</text>
    </g>
  );
  return (
    <svg viewBox="0 0 560 276" className="mx-auto block w-full max-w-[560px]" fontFamily="KaTeX_Main, serif">
      <defs>
        <pattern id="def-comp" patternUnits="userSpaceOnUse" width={5} height={5} patternTransform="rotate(45)">
          <line x1={0} y1={0} x2={0} y2={5} stroke={LINEA} strokeWidth={0.7} />
        </pattern>
      </defs>
      <rect x={X0} y={Y0} width={X1 - X0} height={YN - Y0} fill="url(#def-comp)" />
      <rect x={X0} y={Y0} width={X1 - X0} height={Y1 - Y0} fill="none" stroke={LINEA} strokeWidth={1} />
      <line x1={X0 - 16} y1={YN} x2={X1 + 18} y2={YN} stroke={LINEA} strokeWidth={0.8} strokeDasharray="5 3" />
      {[X0 + 16, X0 + 60, X1 - 16].map((x) => <circle key={x} cx={x} cy={YS} r={4.2} fill={LINEA} />)}
      {[X0 + 16, X0 + 60, X1 - 16].map((x) => <circle key={x} cx={x} cy={YI} r={5} fill={LINEA} />)}
      {cota(70, Y0, Y1, "h")}
      {cota(100, Y0, YI, "d")}
      {cota(130, Y0, YN, "c")}
      {nota(X1 - 10, YS, 300, YS, "(2n − 1) A′s a la profundidad d′")}
      {nota(X1 + 18, YN, 300, YN, "eje neutro")}
      {nota(X1 - 40, 66, 300, 124, "concreto comprimido b·c")}
      <text x={300} y={172} fontSize={10}>concreto en tracción: no se considera</text>
      {nota(X1 - 10, YI, 300, YI, "n As (acero en tracción transformado)")}
      <line x1={X0} y1={258} x2={X1} y2={258} stroke={LINEA} strokeWidth={0.7} />
      <line x1={X0} y1={254} x2={X0} y2={262} stroke={LINEA} strokeWidth={0.7} />
      <line x1={X1} y1={254} x2={X1} y2={262} stroke={LINEA} strokeWidth={0.7} />
      <text x={(X0 + X1) / 2} y={272} fontSize={10} textAnchor="middle">b</text>
    </svg>
  );
}

/** Figura 2: tramo continuo bajo carga de servicio. */
function FiguraTramoContinuo() {
  const XA = 110, XB = 450, XC = 280, TOP = 74, BOT = 96, FLECHA = 16, BASE = 196;
  const curva = (y: number) => `M${XA},${y} Q${XC},${y + 2 * FLECHA} ${XB},${y}`;
  const puntos = Array.from({ length: 41 }, (_, i) => {
    const u = i / 40;
    // M(u) con Ma = Mb = 1 (hacia arriba) y Ms = 0.6 (hacia abajo)
    return [XA + (XB - XA) * u, BASE + 28 * (-1 + 1.6 * 4 * u * (1 - u))] as const;
  });
  const linea = puntos.map(([x, y], i) => `${i ? "L" : "M"}${x},${y}`).join(" ");
  const columna = (x0: number, x1: number) => (
    <g>
      <rect x={x0} y={30} width={x1 - x0} height={106} fill="none" stroke={LINEA} strokeWidth={0.9} />
      {[30, 136].map((y) => (
        <path key={y} d={`M${x0 - 5},${y} L${(x0 + x1) / 2 - 4},${y} L${(x0 + x1) / 2 - 1},${y - 4} L${(x0 + x1) / 2 + 2},${y + 4} L${(x0 + x1) / 2 + 5},${y} L${x1 + 5},${y}`} fill="#fff" stroke={LINEA} strokeWidth={0.7} />
      ))}
    </g>
  );
  return (
    <svg viewBox="0 0 560 306" className="mx-auto block w-full max-w-[560px]" fontFamily="KaTeX_Main, serif">
      <defs>
        <marker id="def-flecha" viewBox="0 0 6 6" refX={5} refY={3} markerWidth={5} markerHeight={5} orient="auto"><path d="M0,0 L6,3 L0,6 z" fill={LINEA} /></marker>
      </defs>
      {/* Luz libre */}
      <line x1={XA} y1={14} x2={XB} y2={14} stroke={LINEA} strokeWidth={0.7} />
      <line x1={XA} y1={10} x2={XA} y2={30} stroke={LINEA} strokeWidth={0.5} />
      <line x1={XB} y1={10} x2={XB} y2={30} stroke={LINEA} strokeWidth={0.5} />
      <text x={XC} y={10} fontSize={9.5} textAnchor="middle">l (luz libre)</text>
      {/* Carga */}
      <text x={XC} y={28} fontSize={9.5} textAnchor="middle">w (servicio: CM + CV)</text>
      <line x1={XA} y1={36} x2={XB} y2={36} stroke={LINEA} strokeWidth={0.8} />
      {Array.from({ length: 15 }, (_, i) => XA + 8 + ((XB - XA - 16) * i) / 14).map((x) => (
        <line key={x} x1={x} y1={36} x2={x} y2={66} stroke={LINEA} strokeWidth={0.7} markerEnd="url(#def-flecha)" />
      ))}
      {/* Apoyos y viga deformada */}
      {columna(XA - 26, XA)}
      {columna(XB, XB + 26)}
      <path d={`M${XA - 80},78 L${XA - 26},78 M${XA - 80},92 L${XA - 26},92 M${XB + 26},78 L${XB + 80},78 M${XB + 26},92 L${XB + 80},92`} stroke={LINEA} strokeWidth={0.8} fill="none" />
      <path d={curva(TOP)} fill="none" stroke={LINEA} strokeWidth={0.9} />
      <path d={curva(BOT)} fill="none" stroke={LINEA} strokeWidth={0.9} />
      <line x1={XC} y1={TOP + FLECHA - 14} x2={XC} y2={BOT + FLECHA + 2} stroke={LINEA} strokeWidth={0.6} strokeDasharray="2 2" />
      <line x1={XC + 6} y1={TOP + 2} x2={XC + 6} y2={TOP + FLECHA} stroke={LINEA} strokeWidth={0.7} markerEnd="url(#def-flecha)" />
      <text x={XC + 11} y={TOP + 12} fontSize={9.5}>Δ</text>
      {/* Momento de servicio */}
      <line x1={XC} y1={136} x2={XC} y2={260} stroke={LINEA} strokeWidth={0.5} strokeDasharray="2 2" />
      <path d={`${linea} L${XB},${BASE} L${XA},${BASE} Z`} fill="#c8c8c8" stroke="none" />
      <path d={linea} fill="none" stroke={LINEA} strokeWidth={0.9} />
      <line x1={XA} y1={BASE} x2={XB} y2={BASE} stroke={LINEA} strokeWidth={0.7} />
      <line x1={XA} y1={BASE - 40} x2={XA} y2={BASE + 34} stroke={LINEA} strokeWidth={0.7} />
      <line x1={XB} y1={BASE - 40} x2={XB} y2={BASE + 34} stroke={LINEA} strokeWidth={0.7} />
      <text x={44} y={BASE + 3} fontSize={9.5}>M servicio</text>
      <text x={XA + 4} y={BASE - 36} fontSize={9.5}>Ma (−)</text>
      <text x={XB - 4} y={BASE - 36} fontSize={9.5} textAnchor="end">Mb (−)</text>
      <text x={XC} y={BASE + 34} fontSize={9.5} textAnchor="middle">Ms (+)</text>
      <text x={XA + 4} y={250} fontSize={9.5}>Ie₁</text>
      <text x={XC + 4} y={250} fontSize={9.5}>Ie₃</text>
      <text x={XB - 4} y={250} fontSize={9.5} textAnchor="end">Ie₂</text>
      <text x={XC} y={276} fontSize={9.5} textAnchor="middle">Ie = (Ie₁ + Ie₂ + 2 Ie₃) / 4</text>
    </svg>
  );
}

const cels = "px-1.5 py-[3px] align-top";

export function ModalControlDeflexiones() {
  const s = useBeamStore();
  const cerrar = s.cerrarModal;
  const id = s.vigaActiva;
  const p = id ? s.disenos[id] : undefined;
  const viga = vigaDe(s.edificio, id);
  const edB = id ? s.ediciones[id] : undefined, edE = id ? s.edicionesEstribos[id] : undefined;
  const sec = p?.detallado ? seccionesDePayload(p)[0] : undefined;
  const fc = sec?.fc ?? 210, fy = sec?.fy ?? 4200, Es = sec?.Es ?? 2e6;
  const Ec = 15000 * Math.sqrt(fc), n = Es / Ec, fr = 2 * Math.sqrt(fc), fFy = 0.4 + fy / 7000;
  const casos = id ? s.casosDeflexion[id] : undefined;
  const def = useMemo(() => (p?.detallado ? verificarDeflexionViga(p, recalcularCapacidad(p, edB ?? {}, edE ?? {}), casos) : null), [p, edB, edE, casos]);
  const titulo = "Control de deflexiones (E.060)";
  const barra = (
    <div className="flex h-[28px] shrink-0 items-center gap-2 border-y border-[var(--sb-border)] bg-[var(--sb-panel)] px-2 text-[10.5px] text-[var(--sb-text-dim)]">
      <button type="button" title="Exportar a PDF" onClick={() => window.print()}><Save size={13} /></button>
      <button type="button" title="Imprimir" onClick={() => window.print()}><Printer size={13} /></button>
      <span className="ml-3 text-[var(--sb-text)]">{titulo}</span>
    </div>
  );
  return (
    <VentanaModal titulo={`Memoria de cálculo: ${titulo}`} ancho={900} alto={660} onCerrar={cerrar} barra={barra} redimensionable>
      <div className="min-h-full w-fit min-w-full bg-[#e5e7eb] p-4 dark:bg-[#2a2f36]">
        <div className="sb-imprimible mx-auto select-text bg-white px-14 py-12 text-[13px] leading-[1.45] text-black shadow-md"
             style={{ width: 700, fontFamily: "KaTeX_Main, 'Times New Roman', serif" }}>
          <h1 className="mt-4 text-center text-[24px] font-normal">Control de deflexiones en vigas</h1>
          <p className="mt-1 text-center text-[15px]">Guía según la NTE E.060 Concreto Armado</p>
          <p className="mt-3 text-center text-[12.5px] italic">Norma de diseño: NTE E.060 Concreto Armado (Perú). Unidades: t·m, t, cm², kg/cm².</p>
          <p className="mt-4">Valores calculados para f′c = {fc} kg/cm² y fy = {fy} kg/cm². Unidades: kg, cm.</p>

          <H2>1. Peralte mínimo sin cálculo de deflexiones (E.060 9.6.2.1, Tabla 9.1)</H2>
          <p>En vigas que no soportan ni están ligadas a elementos que puedan dañarse por deflexiones grandes, no es necesario calcular las deflexiones si el peralte h no es menor que:</p>
          <table className="my-3 w-full border-collapse text-[12.5px]">
            <thead className="border-y-[1.5px] border-black">
              <tr>{["Elemento", "Simplemente apoyado", "Un extremo continuo", "Ambos extremos continuos", "Voladizo"].map((c) => <th key={c} className={`${cels} text-left font-bold`}>{c}</th>)}</tr>
            </thead>
            <tbody>
              <tr><td className={cels}>Vigas o losas nervadas en una dirección</td><td className={cels}>l / 16</td><td className={cels}>l / 18.5</td><td className={cels}>l / 21</td><td className={cels}>l / 8</td></tr>
              <tr className="border-b-[1.5px] border-black"><td className={cels}>Losas macizas en una dirección</td><td className={cels}>l / 20</td><td className={cels}>l / 24</td><td className={cels}>l / 28</td><td className={cels}>l / 10</td></tr>
            </tbody>
          </table>
          <Formula>
            <Tex f={`\\text{Para } f_y \\neq 4200:\\quad h_{\\text{mín}} \\times \\left(0.4 + \\frac{f_y}{7000}\\right) = h_{\\text{mín}} \\times ${fFy.toFixed(2)}`} />
            <span>(E.060 Tabla 9.1, nota)</span>
          </Formula>
          <p className="text-[12px]">l: luz del tramo en cm (de eje a eje, sin exceder la luz libre más el peralte). Si la viga soporta tabiques o elementos frágiles, o no cumple la tabla, deben calcularse las deflexiones.</p>

          <H2>2. Deflexión inmediata (E.060 9.6.2.2 a 9.6.2.4)</H2>
          <p>Se calcula con los métodos de la elasticidad, con el módulo del concreto y la inercia efectiva de la sección fisurada:</p>
          <Formula>
            <Tex f={`E_c = 15000\\sqrt{f'_c} = ${Math.round(Ec)}\\ \\text{kg/cm}^2`} /><span>(E.060 8.5.1)</span>
            <Tex f={`n = \\frac{E_s}{E_c} = \\frac{${Math.round(Es)}}{${Math.round(Ec)}} = ${n.toFixed(2)}`} />
          </Formula>
          <Formula>
            <Tex f={`f_r = 2\\sqrt{f'_c} = ${fr.toFixed(2)}\\ \\text{kg/cm}^2 \\qquad M_{cr} = \\frac{f_r\\,I_g}{y_t}`} /><span>(E.060 9.6.2.3)</span>
          </Formula>
          <Formula>
            <Tex f={"I_e = \\left(\\frac{M_{cr}}{M_a}\\right)^3 I_g + \\left[1 - \\left(\\frac{M_{cr}}{M_a}\\right)^3\\right] I_{cr} \\le I_g"} /><span>(E.060 9.6.2.3)</span>
          </Formula>
          <p>Ma: momento máximo en servicio (CM + CV) en la sección, en el estado en que se calcula la deflexión. Ig: inercia bruta (b·h³/12); yt: distancia del eje al borde en tracción (h/2).</p>

          <H3>Inercia de la sección fisurada</H3>
          <p>Sección transformada: el acero se reemplaza por n·As de concreto (en compresión, (2n − 1)·A′s), y el concreto en tracción se desprecia. La profundidad c del eje neutro sale de igualar los momentos estáticos:</p>
          <Formula><Tex f={"\\frac{b\\,c^2}{2} + (2n-1)\\,A'_s\\,(c-d') = n\\,A_s\\,(d-c)"} /></Formula>
          <Formula><Tex f={"I_{cr} = \\frac{b\\,c^3}{3} + (2n-1)\\,A'_s\\,(c-d')^2 + n\\,A_s\\,(d-c)^2"} /></Formula>
          <FiguraSeccionFisurada />
          <Pie><b>Figura 1.</b> Sección transformada fisurada: eje neutro c, acero en tracción n·As y en compresión (2n − 1)·A′s</Pie>

          <H3>Tramos continuos (E.060 9.6.2.4)</H3>
          <p>En elementos continuos Ie se toma como el promedio ponderado de los valores en las secciones críticas: Ie₁ y Ie₂ en los apoyos (momento negativo) e Ie₃ al centro de la luz (momento positivo):</p>
          <Formula>
            <span>Ambos extremos continuos: <Tex f={"I_e = \\frac{I_{e1} + I_{e2} + 2\\,I_{e3}}{4}"} /></span>
            <span>Un extremo continuo: <Tex f={"I_e = \\frac{I_{e1} + I_{e3}}{2}"} /></span>
          </Formula>
          <p>Deflexión al centro de un tramo continuo con momentos Ma y Mb en los apoyos y Ms al centro (carga uniforme):</p>
          <Formula>
            <Tex f={"\\Delta_i = \\frac{5\\,l^2}{48\\,E_c\\,I_e}\\left[M_s - 0.1\\,(M_a + M_b)\\right]"} />
            <span>simplemente apoyado: <Tex f={"\\Delta_i = \\frac{5\\,w\\,l^4}{384\\,E_c\\,I_e}"} /></span>
          </Formula>
          <FiguraTramoContinuo />
          <Pie><b>Figura 2.</b> Tramo continuo bajo carga de servicio: deflexión Δ al centro y secciones críticas para el promedio de Ie</Pie>

          <H2>3. Deflexión diferida (E.060 9.6.2.5)</H2>
          <p>La deflexión adicional por flujo plástico y retracción de las cargas sostenidas (CM y la parte de la CV que actúa en forma permanente) se obtiene multiplicando la deflexión inmediata de esas cargas por:</p>
          <Formula>
            <Tex f={"\\lambda_\\Delta = \\frac{\\xi}{1 + 50\\,\\rho'} \\qquad \\rho' = \\frac{A'_s}{b\\,d}"} />
            <span>(al centro del tramo; en voladizos, en el apoyo)</span>
          </Formula>
          <table className="my-3 w-full border-collapse text-[12.5px]">
            <thead className="border-y-[1.5px] border-black">
              <tr><th className={`${cels} text-left font-bold`}>Duración de la carga sostenida</th><th className={`${cels} text-center font-bold`}><Tex f="\xi" /></th></tr>
            </thead>
            <tbody>
              {[["5 años o más", "2.0"], ["12 meses", "1.4"], ["6 meses", "1.2"], ["3 meses", "1.0"]].map(([t, v], i) => (
                <tr key={t} className={i === 3 ? "border-b-[1.5px] border-black" : ""}><td className={cels}>{t}</td><td className={`${cels} text-center`}>{v}</td></tr>
              ))}
            </tbody>
          </table>
          <Formula><Tex f={"\\Delta_{dif} = \\lambda_\\Delta\\,\\Delta_{i,\\,sostenida}"} /></Formula>

          <H2>4. Deflexiones máximas admisibles (E.060 9.6.2.6, Tabla 9.2)</H2>
          <table className="my-3 w-full border-collapse text-[12.5px]">
            <thead className="border-y-[1.5px] border-black">
              <tr>{["Tipo de elemento", "Deflexión considerada", "Límite"].map((c) => <th key={c} className={`${cels} text-left font-bold`}>{c}</th>)}</tr>
            </thead>
            <tbody>
              <tr><td className={cels}>Techos planos que no soporten ni estén ligados a elementos no estructurales que puedan dañarse</td><td className={cels}>Inmediata por carga viva</td><td className={cels}>l / 180</td></tr>
              <tr><td className={cels}>Pisos que no soporten ni estén ligados a elementos no estructurales que puedan dañarse</td><td className={cels}>Inmediata por carga viva</td><td className={cels}>l / 360</td></tr>
              <tr><td className={cels}>Techos o pisos que soporten o estén ligados a elementos no estructurales que puedan dañarse</td><td className={cels} rowSpan={2}>Diferida por cargas sostenidas más la inmediata por carga viva adicional</td><td className={cels}>l / 480</td></tr>
              <tr className="border-b-[1.5px] border-black"><td className={cels}>Techos o pisos que soporten o estén ligados a elementos no estructurales que no puedan dañarse</td><td className={cels}>l / 240</td></tr>
            </tbody>
          </table>

          {def && viga && p && <>
            <H2>5. Cálculo de la viga {viga.label}</H2>
            <p>Con el acero colocado en cada sección, ξ = 2.0 y 30 % de la carga viva sostenida. Cada tramo se verifica con el caso de la tabla 9.2 elegido en el detallado (columna «Caso»).{def.tramos.some((t) => t.estimado) ? " El modelo no trae fuerzas por caso: los momentos de servicio se estiman de Mu (Ma ≈ Mu/1.5; 65 % CM y 35 % CV)." : ""}</p>
            <table className="my-3 w-full border-collapse text-[11.5px]">
              <thead className="border-y-[1.5px] border-black">
                <tr>{["Tramo", "Caso", "Ln (m)", "Ma / Ms / Mb (t·m)", "Mcr (t·m)", "Ie₁ / Ie₃ / Ie₂ (cm⁴)", "Ie (cm⁴)", "λΔ", "CV", "DIF", "Estado"].map((c) => <th key={c} className={`${cels} text-left font-bold`}>
                  {c === "CV" ? <>Δ<sub>CV</sub> / lím. (mm)</> : c === "DIF" ? <>Δ<sub>dif</sub> + Δ<sub>CV</sub> / lím. (mm)</> : c}</th>)}</tr>
              </thead>
              <tbody>
                {def.tramos.map((t, i) => (
                  <tr key={t.tramo_idx} className={i === def.tramos.length - 1 ? "border-b-[1.5px] border-black" : ""}>
                    <td className={cels}>{t.tramo_idx + 1}</td>
                    <td className={cels}>{nombreCasoDeflexion(t.caso)}</td>
                    <td className={cels}>{t.Ln_m.toFixed(2)}</td>
                    <td className={cels}>{t.Ma.toFixed(2)} / {t.Ms.toFixed(2)} / {t.Mb.toFixed(2)}</td>
                    <td className={cels}>{t.Mcr.toFixed(2)}</td>
                    <td className={cels}>{Math.round(t.Ie[0])} / {Math.round(t.Ie[2])} / {Math.round(t.Ie[1])}</td>
                    <td className={cels}>{Math.round(t.Ie_prom)}</td>
                    <td className={cels}>{t.lambda.toFixed(2)}</td>
                    <td className={cels}>{t.delta_cv_mm.toFixed(1)} / {t.lim_inm_mm.toFixed(1)} (L/{t.den_inm})</td>
                    <td className={cels}>{t.delta_dif_mm.toFixed(1)}{t.lim_dif_mm !== null ? ` / ${t.lim_dif_mm.toFixed(1)} (L/${t.den_dif})` : " (no aplica)"}</td>
                    <td className={cels}><b>{t.cumple ? "Cumple" : "No cumple"}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>}
        </div>
      </div>
    </VentanaModal>
  );
}
