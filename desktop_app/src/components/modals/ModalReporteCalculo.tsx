import katex from "katex";
import { Copy, Maximize, Printer, Save, ZoomIn, ZoomOut } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { areaBarra, diamBarra } from "../../engine/aceros";
import { analizarSeccionDoble, beta1, nombreCasoDeflexion, phiMnExacto, recalcularCapacidad, seccionesDePayload, separacionEstribo, verificarDeflexionViga, verificarGanchos } from "../../engine/capacidad";
import { disenoTorsion, type ResultadoTorsion } from "../../engine/torsion";
import { asMin, asMinExigido, asRequerido, mcr, rhoBalanceada, rhoMax, textoNorma } from "../../lib/norma";
import { useBeamStore, vigaDe, type DestinoMemoria } from "../../store/useBeamStore";
import type { CasoMemoria, EdicionBarra, EdicionEstribo, PayloadDiseno, SistemaEstructural, TramoRender, VigaEdificio } from "../../types/beamDTO";
import { FiguraDespiece, FiguraElevacion, FiguraMomento, FiguraRequisitosSismicos, FiguraSeccion, FiguraTorsor, FiguraTresSecciones } from "./FigurasMemoria";
import { calcularBloquesTramo, NOMBRES_SISTEMA } from "./ModalDisenoFlexionCorte";
import { VentanaModal } from "./VentanaModal";
import { sistemaDeViga } from "../../lib/sistemaViga";

function Tex({ f, bloque = false }: { f: string; bloque?: boolean }) {
  const html = useMemo(() => katex.renderToString(f, { throwOnError: false, displayMode: bloque }), [f, bloque]);
  return <span dangerouslySetInnerHTML={{ __html: html }} />;
}

const interp = (xs: number[], ys: number[], x: number): number => {
  if (x <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) if (x <= xs[i]) return ys[i - 1] + ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / (xs[i] - xs[i - 1]);
  return ys[ys.length - 1];
};

const n2 = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : "—");
const n1 = (v: number) => (Number.isFinite(v) ? v.toFixed(1) : "—");
/** Estado del gancho: si no cabe es un aviso, no una falla. */
const estadoGancho = (cumple: boolean): ReactNode => (cumple ? <b>Cumple</b> : <b className="text-[#b45309]">Aviso</b>);
const estadoTexto = (t: string) => (t === "OK" ? "Cumple" : t === "NO" ? "No cumple" : t);
const COMBINACIONES = "1.4CM+1.7CV; 1.25(CM+CV)+SX; 1.25(CM+CV)-SX; 1.25(CM+CV)+SY; 1.25(CM+CV)-SY; 0.9CM+SX; 0.9CM-SX; 0.9CM+SY; 0.9CM-SY";

/** Payload con las ediciones manuales aplicadas (barras, estribos y curvas de capacidad recalculadas). */
function payloadEditado(p: PayloadDiseno, edB: Record<string, EdicionBarra>, edE: Record<number, EdicionEstribo>): PayloadDiseno {
  const rec = recalcularCapacidad(p, edB, edE);
  return { ...p, barras_despiece: rec.barras, estribos_render: rec.estribos, curvas_analiticas: rec.curvas };
}

/** Estado sobrio en negrita (blanco y negro, estilo libro). */
const Estado = ({ ok }: { ok: boolean }) => <b>{ok ? "Cumple" : "No cumple"}</b>;

function TablaMem({ titulo, cab, filas }: { titulo?: string; cab: ReactNode; filas: ReactNode[][] }) {
  return (
    <div className="my-3">
      {titulo && <div className="mb-1 text-[12.5px]"><b>{titulo.split(".")[0]}.</b>{titulo.slice(titulo.indexOf(".") + 1)}</div>}
      <table className="w-full border-collapse text-[12px]">
        <thead className="border-y-[1.5px] border-black">{cab}</thead>
        <tbody>{filas.map((f, i) => <tr key={i} className={i === filas.length - 1 ? "border-b-[1.5px] border-black" : ""}>{f.map((c, j) => <td key={j} className="px-1.5 py-[2px] align-top">{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

const cabSimple = (cols: string[]) => <tr>{cols.map((c) => <th key={c} className="px-1.5 py-1 text-left font-semibold">{c}</th>)}</tr>;

/** Cabecera de la tabla de flexión: SUPERIOR (M⁻) izq/der · INFERIOR (M⁺) izq/centro/der. */
const cabFlexion = (
  <>
    <tr><th className="px-1.5 font-normal" /><th className="px-1.5 font-normal" />
      <th colSpan={2} className="px-1.5 pt-1 text-center font-semibold">SUPERIOR (M⁻)</th><th colSpan={3} className="px-1.5 pt-1 text-center font-semibold">INFERIOR (M⁺)</th></tr>
    <tr>{["CONCEPTO", "UNIDAD", "Izquierda", "Derecha", "Izquierda", "Centro", "Derecha"].map((c, i) =>
      <th key={i} className={`px-1.5 pb-1 font-semibold ${i > 1 ? "text-center" : "text-left"}`}>{c}</th>)}</tr>
  </>
);
const cabCorte = (
  <>
    <tr><th className="px-1.5 font-normal" /><th className="px-1.5 font-normal" />
      <th className="px-1.5 pt-1 text-center font-semibold">SISMO IZQ. → DER.</th><th className="px-1.5 pt-1 text-center font-semibold">SISMO DER. → IZQ.</th></tr>
    <tr>{["CONCEPTO", "UNIDAD", "extremo derecho", "extremo izquierdo"].map((c, i) =>
      <th key={i} className={`px-1.5 pb-1 font-normal italic ${i > 1 ? "text-center" : "text-left"}`}>{c}</th>)}</tr>
  </>
);

/** «Cumple» y «No cumple» resaltan en las tablas de diseño. */
const celdaEstado = (c: string): ReactNode => (c === "Cumple" || c === "No cumple" ? <b>{c}</b> : c);

const FILAS_FLEXION = ["Mu", "d", "As del análisis", "As requerido", "As mín", "As máx", "As diseño (colocado)", "Corrida", "Bastón", "a = β1·c", "ϕMn sin A's", "ϕMn con A's", "ϕMn ≥ Mu"];

/** Tablas de flexión, corte y verificaciones de un tramo (reutiliza la lógica de «Diseño por flexión y corte»). */
function TablasTramo({ bloque, conA, partes = "ambas", completa = false }: {
  bloque: ReturnType<typeof calcularBloquesTramo>[number]; conA: boolean; partes?: "ambas" | "flexion" | "corte"; completa?: boolean;
}) {
  const flex = completa ? bloque.flex.tsv.map((f) => [f[0], ...f.slice(1).map(estadoTexto)])
    : bloque.flex.tsv.filter((f) => FILAS_FLEXION.includes(f[0]) && (f[0] !== (conA ? "ϕMn sin A's" : "ϕMn con A's")))
      .map((f) => [f[0] === "a = β1·c" ? "a" : f[0].replace(/ (sin|con) A's/, ""), ...f.slice(1).map(estadoTexto)]);
  return (
    <>
      {partes !== "corte" && <>
        <div className="mt-2 text-[13px] font-bold">Diseño por flexión</div>
        <TablaMem cab={cabFlexion} filas={flex.map((f) => f.map((c, j) => (j > 1 ? <span className="block text-center">{celdaEstado(c)}</span> : c)))} />
      </>}
      {partes !== "flexion" && <>
        <div className="mt-2 text-[13px] font-bold">Diseño por corte</div>
        <TablaMem cab={cabCorte} filas={bloque.tsvCorteIzq.map((f) => f.map((c, j) => (j > 1 ? <span className="block text-center">{celdaEstado(estadoTexto(c))}</span> : c)))} />
      </>}
    </>
  );
}

type Bloque = ReturnType<typeof calcularBloquesTramo>[number];

const filaVerif = (f: string[]): ReactNode[] => [f[0], f[1], f[2], f[3], f[4], <b>{estadoTexto(f[5])}</b>];
const CAB_VERIF = cabSimple(["Verificación", "E.060", "Unidad", "Requerido", "Colocado", "Estado"]);

function filasVerificacion(bloque: Bloque): ReactNode[][] {
  return [...bloque.verFlex.tsv, ...bloque.tsvVerCorte].map(filaVerif);
}

/** Valor de una serie por caso en una abscisa medida desde la cara izquierda del tramo. */
const NOMBRE_CASO: [CasoMemoria, string][] = [["CM", "Carga muerta (CM)"], ["CV", "Carga viva (CV)"], ["SX", "Sismo X (máx / mín)"], ["SY", "Sismo Y (máx / mín)"]];

function filasCasos(tr: TramoRender, xLocal: number): ReactNode[][] {
  const xs = tr.x_casos ?? [];
  return NOMBRE_CASO.flatMap(([clave, nombre]) => {
    const c = tr.casos?.[clave];
    if (!c) return [];
    const v = (ys: number[]) => interp(xs, ys, xLocal);
    const par = (hi: number[], lo: number[]) => (clave === "CM" || clave === "CV" ? n2(v(hi)) : `${n2(v(hi))} / ${n2(v(lo))}`);
    return [[nombre, <span className="block text-right">{par(c.M_max, c.M_min)}</span>, <span className="block text-right">{par(c.V_max, c.V_min)}</span>]];
  });
}

/** Tablas completas de un tramo, igual que en la ventana «Diseño por flexión y corte». */
function TramoCompleto({ bloque, conA }: { bloque: Bloque; conA: boolean }) {
  return (
    <div className="mt-4">
      <h3 className="text-[15px] font-bold">Tramo {bloque.k + 1} · {bloque.b} × {bloque.h} cm</h3>
      <TablasTramo bloque={bloque} conA={conA} completa partes="flexion" />
      <div className="mt-2 text-[13px] font-bold">Verificación de flexión</div>
      <TablaMem cab={CAB_VERIF} filas={bloque.verFlex.tsv.map(filaVerif)} />
      <TablasTramo bloque={bloque} conA={conA} partes="corte" />
      <div className="mt-2 text-[13px] font-bold">Verificación de estribos</div>
      <TablaMem cab={CAB_VERIF} filas={bloque.tsvVerCorte.map(filaVerif)} />
    </div>
  );
}

const CABECERA_FLEX = ["Cara", "Mu (tonf·m)", "As requerido (cm²)", "As máx (cm²)", "Acero colocado", "As colocado (cm²)", "ϕMn (tonf·m)", "Estado"];
const ROJO = "font-bold text-[#b91c1c]";

/** Estado de una cara: pasarse del acero máximo no «cumple» aunque ϕMn alcance. */
function EstadoFlexion({ ok, excede }: { ok: boolean; excede: boolean }) {
  if (excede) return <span className={ROJO}>No cumple: As &gt; As máx</span>;
  return <Estado ok={ok} />;
}

/** Torsión (E.060 11.6): datos para comparar con ETABS. `enPunto`: una sola columna con el valor del punto analizado. */
function SeccionTorsion({ t, Tu, TuCentro, tituloTabla, enPunto = false, nEstribo, sColocado }: {
  t: ResultadoTorsion; Tu: number; TuCentro: number; tituloTabla: string; enPunto?: boolean; nEstribo: string; sColocado: { conf: number; resto: number };
}) {
  const cm2m = (v: number) => n2(v * 100);
  const sTxt = (s: number) => (Number.isFinite(s) ? n1(s) : "—");
  return (
    <>
      <TablaMem titulo={`${tituloTabla}. Propiedades para torsión`} cab={cabSimple(["Propiedad", "Valor"])} filas={[
        ["Acp = b·h", `${n1(t.Acp)} cm²`], ["Pcp = 2(b + h)", `${n1(t.Pcp)} cm`],
        ["Aoh, área al eje del estribo", `${n1(t.Aoh)} cm²`], ["Ao = 0.85·Aoh", `${n1(t.Ao)} cm²`], ["Ph, perímetro al eje del estribo", `${n1(t.Ph)} cm`],
      ]} />
      <Tex bloque f={`\\phi T_{umbral} = \\phi\\,0.27\\sqrt{f'_c}\\,\\frac{A_{cp}^2}{P_{cp}} = ${n2(t.umbral)}\\ \\text{tonf·m} \\qquad \\phi T_{cr} = \\phi\\,1.1\\sqrt{f'_c}\\,\\frac{A_{cp}^2}{P_{cp}} = ${n2(t.phiTcr)}\\ \\text{tonf·m}`} />
      <p>{enPunto ? `Tu en el punto = ${n2(Tu)} tonf·m` : `Tu en las caras = ${n2(Tu)} tonf·m; Tu en el centro del tramo = ${n2(TuCentro)} tonf·m`}: {t.requiere ? "supera el umbral, se diseña por torsión." : "no supera el umbral, la torsión se desprecia."}</p>
      <h3 className="mt-2 text-[14px] font-bold">Resistencia máxima de la sección</h3>
      <Tex bloque f={`\\sqrt{\\left(\\frac{V_u}{b\\,d}\\right)^2 + \\left(\\frac{T_u P_h}{1.7 A_{oh}^2}\\right)^2} = ${n2(t.vCombinado)} \\;${t.dc <= 1 ? "\\le" : ">"}\\; \\phi\\left(\\frac{V_c}{b\\,d} + 2.1\\sqrt{f'_c}\\right) = ${n2(t.vMaximo)}\\ \\text{kg/cm}^2 \\quad (D/C = ${n2(t.dc)})`} />
      <TablaMem titulo={`${tituloTabla}a. Resultados de torsión y corte para comparar con ETABS`}
                cab={cabSimple(enPunto ? ["Parámetro", "Unidad", "En el punto"] : ["Parámetro", "Unidad", "Caras", "Centro"])}
                filas={[
                  ["At/s por rama", "cm²/m", cm2m(t.AtS), ...(enPunto ? [] : [cm2m(t.AtSCentro)])],
                  ["Av/s", "cm²/m", cm2m(t.AvS), ...(enPunto ? [] : [cm2m(t.AvSCentro)])],
                  [`s con ${nEstribo} (corte + torsión)`, "cm", sTxt(t.sTorsion), ...(enPunto ? [] : [sTxt(t.sTorsionCentro)])],
                  ["s máx. por torsión = mín(Ph/8, 30)", "cm", n1(t.sLimite), ...(enPunto ? [] : [n1(t.sLimite)])],
                  ["s colocado", "cm", n1(sColocado.conf), ...(enPunto ? [] : [n1(sColocado.resto)])],
                ]} />
      <TablaMem titulo={`${tituloTabla}b. Acero longitudinal por torsión`} cab={cabSimple(["Parámetro", "Valor"])} filas={[
        ["Al calculado = (At/s)·Ph", `${n2(t.AlCalc)} cm²`],
        ["Al mínimo", `${n2(t.AlMin)} cm²`],
        ["Al de diseño", `${n2(t.AlDiseno)} cm²`],
        ["Excedente de flexión ya colocado", `${n2(t.excedente)} cm²`],
        ["Al neto a colocar = Al de diseño − excedente", `${n2(t.AlNeto)} cm²`],
        ["Distribución propuesta", t.distribucion],
      ]} />
    </>
  );
}

// ---------------------------------------------------------------------------
// Modo 1 · Memoria en un punto
// ---------------------------------------------------------------------------
function MemoriaPunto({ p, viga, xIn, sistema }: { p: PayloadDiseno; viga: VigaEdificio; xIn: number | null; sistema: SistemaEstructural }) {
  const curvas = p.curvas_analiticas;
  let x = xIn;
  if (x == null) { // punto crítico: máximo Mu−
    let best = -1;
    curvas.forEach((c) => c.Mu_neg.forEach((m, i) => { if (Math.abs(m) > best) { best = Math.abs(m); x = c.x_global[i]; } }));
  }
  const xx = x ?? 0;
  const c = curvas.find((q) => xx >= q.x_global[0] - 1e-6 && xx <= q.x_global[q.x_global.length - 1] + 1e-6)
    ?? curvas.reduce((a, q) => (Math.abs(q.x_global[0] - xx) < Math.abs(a.x_global[0] - xx) ? q : a));
  const k = c.tramo_idx;
  const xc = Math.min(Math.max(xx, c.x_global[0]), c.x_global[c.x_global.length - 1]);
  const t = p.detallado!.tramos[k];
  const est = t.estribos;
  const sec = seccionesDePayload(p)[k];
  const cfg = p.viga.config;
  const barrasEn = (cara: "sup" | "inf") => p.barras_despiece.filter((b) => b.cara === cara && b.x_inicio <= xc && xc <= b.x_fin);
  const As = (cara: "sup" | "inf") => barrasEn(cara).reduce((s, b) => s + b.area, 0);
  const capas = (cara: "sup" | "inf") => Math.max(1, ...barrasEn(cara).map((b) => b.capa));
  const db = (cara: "sup" | "inf") => Math.max(0, ...barrasEn(cara).map((b) => diamBarra(b.diametro)));
  const dDe = (cara: "sup" | "inf") => (cfg.metodo_peralte_d === "practico"
    ? sec.h - (capas(cara) >= 2 ? cfg.d_practico_2capas : cfg.d_practico_1capa)
    : sec.h - sec.rec_libre - sec.db_estribo - db(cara) / 2);
  const d = dDe("sup"), dI = dDe("inf");
  const AsS = As("sup"), AsI = As("inf");
  const MuN = Math.abs(interp(c.x_global, c.Mu_neg, xc)), MuP = Math.max(0, interp(c.x_global, c.Mu_pos, xc));
  const Vu = Math.abs(interp(c.x_global, c.Vu, xc));
  const VuAna = Math.max(Math.abs(interp(c.x_global, c.Vu_max, xc)), Math.abs(interp(c.x_global, c.Vu_min, xc)));
  const phiS = phiMnExacto(AsS, d, AsI, sec.h - dI, sec, false), phiI = phiMnExacto(AsI, dI, AsS, sec.h - d, sec, false);
  const phiSc = phiMnExacto(AsS, d, AsI, sec.h - dI, sec, true), phiIc = phiMnExacto(AsI, dI, AsS, sec.h - d, sec, true);
  const aS = (AsS * sec.fy) / (0.85 * sec.fc * sec.b), aI = (AsI * sec.fy) / (0.85 * sec.fc * sec.b);
  const aci = cfg.criterios_aci !== false;
  const rb = rhoBalanceada(sec.fc, sec.fy), rmax = rhoMax(sec.fc, sec.fy, sistema), asmin = asMin(sec.fc, sec.fy, sec.b, sec.h, d, aci);
  const asminI = asMin(sec.fc, sec.fy, sec.b, sec.h, dI, aci);
  const rhoCuantia = (fmla: boolean) => (fmla ? "\\frac{0.7\\sqrt{f'_c}}{f_y}" : `\\frac{0.7\\sqrt{${sec.fc}}}{${sec.fy}}`);
  const rhoMinTex = (fmla: boolean) => {
    const otro = fmla ? "\\frac{14.06}{f_y}" : `\\frac{14.06}{${sec.fy}}`;
    return `\\max\\left(${rhoCuantia(fmla)},\\ ${otro}\\right)`;
  };
  const mcrPunto = mcr(sec.fc, sec.b, sec.h);
  const calcS = Math.max(asRequerido(MuN, sec.b, d, sec.fc, sec.fy), 0), calcI = Math.max(asRequerido(MuP, sec.b, dI, sec.fc, sec.fy), 0);
  // ACI 318: si el análisis pide menos que el mínimo basta 4/3·As; la E.060 sísmica exige siempre el mínimo
  const exigS = asMinExigido(calcS, asmin, aci), exigI = asMinExigido(calcI, asminI, aci);
  const reqS = Math.max(calcS, exigS), reqI = Math.max(calcI, exigI);
  const b1 = beta1(sec.fc);
  const colocado = (cara: "sup" | "inf") => barrasEn(cara).map((q) => `${q.cantidad}ø${q.diametro}`).join(" + ") || "-";
  const cumpleCara = (phi: number, Mu: number, As_: number, exig: number) => phi >= Mu - 1e-3 && (Mu <= 1e-3 || As_ >= exig - 1e-3);
  const filasPorCaso = filasCasos(p.tramos_render[k], xc - c.x_global[0]);
  const facesIguales = Math.abs(d - dI) < 0.05;
  const asmaxS = rmax * sec.b * d, asmaxI = rmax * sec.b * dI;
  // Con A's considerado el límite suma el aporte del acero en compresión (E.060 10.3.4), igual que en el diseño
  const limCara = (Mu: number, As_: number, d_: number, Ac: number, dc: number, base: number) =>
    (cfg.considerar_as_compresion ? analizarSeccionDoble(Mu, As_, d_, Ac, dc, sec, true, rmax).As_max : base);
  const limS = limCara(MuN, AsS, d, AsI, sec.h - dI, asmaxS), limI = limCara(MuP, AsI, dI, AsS, sec.h - d, asmaxI);
  const avisoCara = (nombre: string, As_: number, req: number, lim: number) => (As_ > lim + 1e-2
    ? [`Cara ${nombre}: el acero colocado (${n2(As_)} cm²) supera el acero máximo (${n2(lim)} cm²)${req > lim + 1e-2 ? `; incluso el requerido (${n2(req)} cm²) lo supera` : ""}. Aumente la sección o la resistencia del concreto, o considere el acero en compresión.`]
    : req > lim + 1e-2 ? [`Cara ${nombre}: el acero requerido (${n2(req)} cm²) supera el acero máximo (${n2(lim)} cm²).`] : []);
  const avisosAsMax = [...avisoCara("superior", AsS, reqS, limS), ...avisoCara("inferior", AsI, reqI, limI)];

  // Estribos en el punto
  const er = p.estribos_render[k];
  const tr = p.tramos_render[k];
  const sCm = er && tr ? separacionEstribo(er, Math.min(xc - tr.x_inicio, tr.x_fin - xc)) * 100 : 0;
  const dV = est.d_corte as number;
  const Av = er ? er.n_ramas * areaBarra(er.diametro) : 0;
  const Vc = (0.53 * Math.sqrt(sec.fc) * sec.b * dV) / 1000;
  const Vs = sCm > 0 ? Math.min(est.Vs_max ?? Infinity, (Av * sec.fy * dV) / (sCm * 1000)) : 0;
  const phiVn = 0.85 * (Vc + Vs);
  const traccion = MuN >= MuP ? "sup" : "inf";
  const AsTr = traccion === "sup" ? AsS : AsI;
  const exigTr = traccion === "sup" ? exigS : exigI;
  const phiVcPunto = 0.85 * Vc;
  const VsPunto = Math.max(0, (Vu - phiVcPunto) / 0.85);
  const avSPunto = Math.max((VsPunto * 1000) / (sec.fy * dV), Vu > phiVcPunto / 2 ? (Math.max(0.2 * Math.sqrt(sec.fc), 3.5) * sec.b) / sec.fy : 0) * 100;
  const TuPunto = c.Tu_max && c.Tu_min ? Math.max(Math.abs(interp(c.x_global, c.Tu_max, xc)), Math.abs(interp(c.x_global, c.Tu_min, xc))) : null;
  const torsionPunto = TuPunto !== null && er ? disenoTorsion({
    fc: sec.fc, fy: sec.fy, b: sec.b, h: sec.h, recLibre: sec.rec_libre, dbEst: diamBarra(er.diametro), areaEst: areaBarra(er.diametro), nRamas: er.n_ramas, d: dV,
    Tu: TuPunto, TuCentro: TuPunto, Vu, Vs: VsPunto, VsCentro: VsPunto, excedenteSup: AsS - reqS, excedenteInf: AsI - reqI,
  }) : null;

  return (
    <>
      <h1 className="text-center text-[22px]">Memoria de cálculo - {viga.label}</h1>
      <p className="text-center text-[15px]">Punto x = {xc.toFixed(2)} m · Tramo {k + 1} · NTE E.060</p>
      <p className="mt-2 text-center text-[12px] italic">{textoNorma(cfg)}</p>

      <h2 className="mt-6 text-[16px] font-bold">1. Ubicación y datos de la sección</h2>
      <TablaMem titulo="Tabla 1. Ubicación y datos de la sección" cab={cabSimple(["Dato", "Valor"])} filas={[
        ["Pórtico / nivel", `${viga.label}`], ["Tramo", `Tramo ${k + 1} (Ln = ${n2(t.L_n)} m)`],
        ["Punto analizado", `x = ${xc.toFixed(2)} m desde el inicio del pórtico (${(xc - c.x_global[0]).toFixed(2)} m desde la cara izquierda del tramo)`],
        ["Sección", `b × h = ${sec.b} × ${sec.h} cm, recubrimiento libre r = ${sec.rec_libre} cm`],
        ["Materiales", `f'c = ${sec.fc} kgf/cm², fy = ${sec.fy} kgf/cm²`],
        ["Factores ϕ (E.060 9.3.2)", "ϕ flexión = 0.90, ϕ cortante = 0.85"],
      ]} />
      <Tex bloque f={cfg.metodo_peralte_d === "practico"
        ? `d = h - ${capas("sup") >= 2 ? cfg.d_practico_2capas : cfg.d_practico_1capa} = ${sec.h} - ${capas("sup") >= 2 ? cfg.d_practico_2capas : cfg.d_practico_1capa} = ${d.toFixed(1)}\\ \\text{cm}`
        : `d = h - r - \\phi_e - \\phi_b/2 = ${d.toFixed(1)}\\ \\text{cm}`} />

      <h2 className="mt-5 text-[16px] font-bold">2. Solicitaciones en el punto</h2>
      <p>Envolvente de las combinaciones de la NTE E.060 (9.2 y 21.4) interpolada entre las estaciones del análisis vecinas:</p>
      <Tex bloque f="U = 1.4\,CM + 1.7\,CV \qquad U = 1.25\,(CM + CV) \pm S \qquad U = 0.9\,CM \pm S" />
      {sistema !== "porticos" && <Tex bloque f="U_V = 1.25\,(CM + CV) \pm 2.5\,S \qquad U_V = 0.9\,CM \pm 2.5\,S\ \text{(cortante, 21.4.3 b)}" />}
      <TablaMem titulo="Tabla 2. Solicitaciones en el punto" cab={cabSimple(["Solicitación", "Valor", "Combinación"])} filas={[
        ["Momento negativo Mu⁻ (tracción arriba)", `${n2(MuN)} tonf·m`, "ENV E.060"],
        ["Momento positivo Mu⁺ (tracción abajo)", `${n2(MuP)} tonf·m`, "ENV E.060"],
        ["Cortante Vu", `${n2(Vu)} tonf`, "ENV E.060"],
      ]} />
      {filasPorCaso.length
        ? <TablaMem titulo="Tabla 3. Solicitaciones en el punto por caso de carga" filas={filasPorCaso}
                    cab={<tr><th className="px-1.5 py-1 text-left font-semibold">Caso</th><th className="px-1.5 py-1 text-right font-semibold">M (tonf·m)</th><th className="px-1.5 py-1 text-right font-semibold">V (tonf)</th></tr>} />
        : <p className="text-[12px] italic">Tabla 3 no disponible: este modelo se guardó sin fuerzas por caso (CM, CV, sismo). Vuelva a importarlo de ETABS para verla.</p>}

      <h2 className="mt-5 text-[16px] font-bold">3. Flexión (E.060 10.2, 10.3 y 10.5)</h2>
      <h3 className="mt-2 text-[14px] font-bold">Acero mínimo</h3>
      {aci ? <>
        {facesIguales
          ? <Tex bloque f={`A_{s,min} = ${rhoMinTex(true)}\\,b_w\\,d = ${rhoMinTex(false)} \\cdot ${sec.b} \\cdot ${d.toFixed(1)} = ${n2(asmin)}\\ \\text{cm}^2`} />
          : <>
            <Tex bloque f={`A_{s,min}^{-} = ${rhoMinTex(true)}\\,b_w\\,d = ${rhoMinTex(false)} \\cdot ${sec.b} \\cdot ${d.toFixed(1)} = ${n2(asmin)}\\ \\text{cm}^2`} />
            <Tex bloque f={`A_{s,min}^{+} = ${rhoMinTex(false)} \\cdot ${sec.b} \\cdot ${dI.toFixed(1)} = ${n2(asminI)}\\ \\text{cm}^2`} />
          </>}
        <p>Criterio ACI 318: si el As del análisis es menor que el mínimo, basta el menor entre A<sub>s,min</sub> y 4/3·A<sub>s</sub> del análisis.</p>
      </> : <>
        <Tex bloque f={`M_{cr} = \\frac{f_r\\,b\\,h^2}{6} = \\frac{2\\sqrt{${sec.fc}} \\cdot ${sec.b} \\cdot ${sec.h}^2}{6} = ${n2(mcrPunto)}\\ \\text{tonf·m}`} />
        <Tex bloque f={`A_{s,min} = \\max\\left(${rhoCuantia(true)}\\,b_w\\,d,\\ A_s(\\phi M_n = 1.2\\,M_{cr})\\right) = ${n2(asmin)}\\ \\text{cm}^2${facesIguales ? "" : `\\ (\\text{arriba}),\\quad ${n2(asminI)}\\ \\text{cm}^2\\ (\\text{abajo})`}`} />
        <p>Por disposición sísmica (E.060 21.4.4.1 y 21.5.2.1) este mínimo se coloca siempre, sin aplicar 4/3·A<sub>s</sub>.</p>
      </>}
      <h3 className="mt-2 text-[14px] font-bold">Acero máximo</h3>
      <p>Con la cuantía balanceada y el límite de la norma ({sistema === "porticos" ? "pórticos: ρ ≤ 0.025" : "muros/dual: 0.75ρb"}):</p>
      <Tex bloque f={`\\rho_b = 0.85\\,\\beta_1\\,\\frac{f'_c}{f_y}\\,\\frac{6000}{6000+f_y} = 0.85(${b1})\\frac{${sec.fc}}{${sec.fy}}\\frac{6000}{${6000 + sec.fy}} = ${rb.toFixed(4)}`} />
      {facesIguales
        ? <Tex bloque f={`A_{s,max} = \\rho_{max}\\,b\\,d = ${rmax.toFixed(4)} \\cdot ${sec.b} \\cdot ${d.toFixed(1)} = ${n2(asmaxS)}\\ \\text{cm}^2`} />
        : <>
          <Tex bloque f={`A_{s,max}^{-} = \\rho_{max}\\,b\\,d = ${rmax.toFixed(4)} \\cdot ${sec.b} \\cdot ${d.toFixed(1)} = ${n2(asmaxS)}\\ \\text{cm}^2`} />
          <Tex bloque f={`A_{s,max}^{+} = ${rmax.toFixed(4)} \\cdot ${sec.b} \\cdot ${dI.toFixed(1)} = ${n2(asmaxI)}\\ \\text{cm}^2`} />
        </>}
      {cfg.considerar_as_compresion && <p className="text-[12px]">Con acero en compresión considerado, el límite aumenta a As máx + A's·f's/fy: {n2(limS)} cm² arriba y {n2(limI)} cm² abajo.</p>}
      <h3 className="mt-2 text-[14px] font-bold">Acero requerido y colocado</h3>
      <p>Área requerida para el momento último (solución cerrada de Mu = ϕ·As·fy·(d − a/2)):</p>
      <Tex bloque f={`A_s = \\frac{0.85\\,f'_c\\,b\\,d}{f_y}\\left(1 - \\sqrt{1 - \\frac{2\\,M_u}{\\phi\\,0.85\\,f'_c\\,b\\,d^2}}\\right)`} />
      <TablaMem titulo="Tabla 4. Flexión (E.060 10.2, 10.3 y 10.5)" cab={cabSimple(CABECERA_FLEX)} filas={[
        ["Superior (Mu⁻)", n2(MuN), n2(reqS), n2(limS), colocado("sup"), <span className={AsS > limS + 1e-2 ? ROJO : ""}>{n2(AsS)}</span>, n2(phiS),
          <EstadoFlexion ok={cumpleCara(phiS, MuN, AsS, exigS)} excede={AsS > limS + 1e-2} />],
        ["Inferior (Mu⁺)", n2(MuP), n2(reqI), n2(limI), colocado("inf"), <span className={AsI > limI + 1e-2 ? ROJO : ""}>{n2(AsI)}</span>, n2(phiI),
          <EstadoFlexion ok={cumpleCara(phiI, MuP, AsI, exigI)} excede={AsI > limI + 1e-2} />],
      ]} />
      {avisosAsMax.map((t) => <p key={t} className={`mt-1 border-l-[3px] border-[#b91c1c] pl-2 ${ROJO}`}>{t}</p>)}
      <p>Con el acero realmente colocado en el punto, la profundidad del bloque de compresiones y el momento resistente son:</p>
      <Tex bloque f={`a = \\frac{A_s f_y}{0.85 f'_c b} = \\frac{${n2(AsS)} \\cdot ${sec.fy}}{0.85 \\cdot ${sec.fc} \\cdot ${sec.b}} = ${n2(aS)}\\ \\text{cm}`} />
      <Tex bloque f={`\\phi M_n^- = \\phi A_s f_y \\left(d - \\frac{a}{2}\\right) = 0.90 \\cdot ${n2(AsS)} \\cdot ${sec.fy} \\left(${d.toFixed(1)} - \\frac{${n2(aS)}}{2}\\right) = ${n2(phiS)}\\ \\text{tonf·m}`} />
      <Tex bloque f={`a = \\frac{A_s f_y}{0.85 f'_c b} = \\frac{${n2(AsI)} \\cdot ${sec.fy}}{0.85 \\cdot ${sec.fc} \\cdot ${sec.b}} = ${n2(aI)}\\ \\text{cm}`} />
      <Tex bloque f={`\\phi M_n^+ = \\phi A_s f_y \\left(d - \\frac{a}{2}\\right) = 0.90 \\cdot ${n2(AsI)} \\cdot ${sec.fy} \\left(${dI.toFixed(1)} - \\frac{${n2(aI)}}{2}\\right) = ${n2(phiI)}\\ \\text{tonf·m}`} />
      <p className="text-[12px]">d es el peralte al centroide del acero en tracción (con varias capas, ponderado por el área de cada capa). La verificación final
        de ϕMn por compatibilidad de deformaciones, con el acero en compresión (E.060 10.2): ϕMn⁻ = {n2(phiSc)} tonf·m y ϕMn⁺ = {n2(phiIc)} tonf·m.</p>

      <h2 className="mt-5 text-[16px] font-bold">4. Cortante (E.060 11.3 y 11.5 y 21.4.3)</h2>
      {sistema === "porticos"
        ? <p>Cortante de diseño por capacidad: (M<sub>pr,i</sub> + M<sub>pr,d</sub>)/L<sub>n</sub> en cada sentido del sismo, más el isostático de 1.25(CM+CV) en el punto (21.5.4); nunca menor que el del análisis.</p>
        : <p>Cortante de diseño por capacidad: (M<sub>i</sub> + M<sub>d</sub>)/L<sub>n</sub> con M<sub>n</sub> de las caras en cada sentido del sismo, más el isostático
          de 1.25(CM+CV) en el punto, y no más que el de 1.25(CM+CV) ± 2.5 S y 0.9CM ± 2.5 S (21.4.3 b); nunca menor que el del análisis.</p>}
      <Tex bloque f={`V_u = ${n2(Vu)}\\ \\text{tonf} \\quad (V \\text{ del análisis} = ${n2(VuAna)}\\ \\text{tonf})`} />
      <Tex bloque f={`V_c = 0.53\\sqrt{f'_c}\\,b_w d = 0.53\\sqrt{${sec.fc}} \\cdot ${sec.b} \\cdot ${n1(dV)} = ${n2(Vc)}\\ \\text{tonf}`} />
      {er && <p>Estribos en el punto: ø{er.diametro} de {er.n_ramas} ramas espaciados a {sCm % 1 ? sCm.toFixed(1) : sCm.toFixed(0)} cm.</p>}
      <Tex bloque f={`V_s = \\frac{A_v f_y d}{s} = \\frac{${n2(Av)} \\cdot ${sec.fy} \\cdot ${n1(dV)}}{${n1(sCm)}} = ${n2(Vs)}\\ \\text{tonf} \\qquad \\phi V_n = \\phi (V_c + V_s) = ${n2(phiVn)}\\ \\text{tonf}`} />
      <Tex bloque f={`V_u = ${n2(Vu)}\\ \\text{tonf} \\;${Vu <= phiVn + 1e-3 ? "\\le" : ">"}\\; \\phi V_n = ${n2(phiVn)}\\ \\text{tonf}`} />
      <p>Para comparar con ETABS: Av/s requerido = {n2(avSPunto)} cm²/m; Av/s colocado = {sCm > 0 ? n2((Av / sCm) * 100) : "—"} cm²/m.</p>

      <h2 className="mt-5 text-[16px] font-bold">5. Torsión (E.060 11.6)</h2>
      {torsionPunto && TuPunto !== null
        ? <SeccionTorsion t={torsionPunto} Tu={TuPunto} TuCentro={TuPunto} tituloTabla="Tabla 5" enPunto nEstribo={`ø${er!.diametro}`} sColocado={{ conf: sCm, resto: sCm }} />
        : <p className="italic">No disponible: este modelo se guardó sin el torsor. Diseñe de nuevo la viga para verlo.</p>}

      <h2 className="mt-5 text-[16px] font-bold">6. Verificación del punto</h2>
      <TablaMem cab={cabSimple(["Revisión", "Demanda", "Resistencia", "Estado"])} filas={[
        ["Flexión negativa", `Mu⁻ = ${n2(MuN)} tonf·m`, `ϕMn⁻ = ${n2(phiS)} tonf·m`, <Estado ok={phiS >= MuN - 1e-3} />],
        ["Flexión positiva", `Mu⁺ = ${n2(MuP)} tonf·m`, `ϕMn⁺ = ${n2(phiI)} tonf·m`, <Estado ok={phiI >= MuP - 1e-3} />],
        ["Acero mínimo (tracción)", `${aci ? "mín(As mín, 4/3·As)" : "As mín"} = ${n2(exigTr)} cm²`, `As = ${n2(AsTr)} cm²`, <Estado ok={AsTr >= exigTr - 1e-3} />],
        ["Acero máximo, cara superior", `As = ${n2(AsS)} cm²`, `As máx = ${n2(limS)} cm²`, <Estado ok={AsS <= limS + 1e-2} />],
        ["Acero máximo, cara inferior", `As = ${n2(AsI)} cm²`, `As máx = ${n2(limI)} cm²`, <Estado ok={AsI <= limI + 1e-2} />],
        ["Cortante", `Vu = ${n2(Vu)} tonf`, `ϕVn = ${n2(phiVn)} tonf`, <Estado ok={Vu <= phiVn + 1e-3} />],
        ...(torsionPunto ? [["Torsión: resistencia máxima", `${n2(torsionPunto.vCombinado)} kg/cm²`, `${n2(torsionPunto.vMaximo)} kg/cm²`, <Estado ok={torsionPunto.dc <= 1} />]] : []),
      ]} />

      <h2 className="mt-5 text-[16px] font-bold">7. Figuras</h2>
      <FiguraElevacion p={p} k={k} x={xc} n={1} />
      <FiguraSeccion p={p} x={xc} traccion={traccion} n={2} textoEstribo={er ? `ø${er.diametro} @ ${Math.round(sCm)} cm` : ""} />
      {torsionPunto && <FiguraTorsor p={p} k={k} n={3} umbral={torsionPunto.umbral} x={xc} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Modo 2 · Memoria del tramo
// ---------------------------------------------------------------------------
function MemoriaTramo({ p, viga, k, sistema, bloque, deflexion }: {
  p: PayloadDiseno; viga: VigaEdificio; k: number; sistema: SistemaEstructural; bloque: Bloque; deflexion?: ReturnType<typeof verificarDeflexionViga>["tramos"][number];
}) {
  const t = p.detallado!.tramos[k];
  const sec = seccionesDePayload(p)[k];
  const cfg = p.viga.config;
  const apIzq = p.apoyos_render[k], apDer = p.apoyos_render[k + 1];
  const er = p.estribos_render[k];
  const d1 = cfg.d_practico_1capa, d2 = cfg.d_practico_2capas;
  const peralte = cfg.metodo_peralte_d === "practico"
    ? `d = h − ${d1} = ${(sec.h - d1).toFixed(1)} cm (dos capas: h − ${d2} = ${(sec.h - d2).toFixed(1)} cm)`
    : `d = ${n1(t.capacidades.izq.d_sup)} cm (al centroide del acero en tracción)`;
  const sTxt = (s: number) => { const cm = s * 100; return cm % 1 ? cm.toFixed(1) : cm.toFixed(0); };
  const cf = bloque.conf;
  const textoEstribos = String(t.estribos.texto ?? er?.rotulo_texto ?? "").replace("□ Ø", "ø");
  const cumpleConf = cf.sCm <= cf.sMaxConfCm + 1e-6 && cf.s1Cm <= cf.s1MaxCm + 1e-6 && cf.sncCm <= cf.dCorte / 2 + 1e-6;
  const LnTxt = n2(t.L_n);

  // Bastones del tramo: longitud desde la cara del apoyo, o total si es el bastón central
  const tramoRender = p.tramos_render[k];
  const bastones = p.barras_despiece.filter((b) => !b.tipo.startsWith("CORRIDA")).flatMap((b): ReactNode[][] => {
    const cara = b.cara === "sup" ? "sup." : "inf.";
    const txt = `${b.cantidad}ø${b.diametro}`;
    if (b.apoyo_idx === k && b.L_der) return [[`Bastón ${cara} izq.`, txt, n2(b.L_der)]];
    if (b.apoyo_idx === k + 1 && b.L_izq) return [[`Bastón ${cara} der.`, txt, n2(b.L_izq)]];
    if (b.apoyo_idx === null && b.x_inicio >= tramoRender.x_inicio - 1e-3 && b.x_fin <= tramoRender.x_fin + 1e-3) return [[`Bastón ${cara} central`, txt, n2(b.x_fin - b.x_inicio)]];
    return [];
  });
  const criterioCorte = cfg.criterio_corte === "coeficientes"
    ? "coeficientes: fracciones de la luz libre"
    : cfg.criterio_corte === "envolvente_exacta"
      ? "exacto: desde el punto de corte teórico se prolonga máx(d, 12db) y se garantiza Ld desde la sección de máximo esfuerzo (E.060 12.10.3)"
      : "crítico: el mayor entre el corte exacto, máx(d, 12db) y Ld (E.060 12.10.3), y los coeficientes de la luz libre";

  const anclajes = verificarGanchos(p, p.barras_despiece).filter((v) => v.ambito.startsWith(`Apoyo ${k} `) || v.ambito.startsWith(`Apoyo ${k + 1} `));
  const sismico = sistema !== "albanileria" && sistema !== "no_sismica";
  const curvaT = p.curvas_analiticas[k];
  const tuAbs = curvaT.Tu_max && curvaT.Tu_min ? curvaT.Tu_max.map((v, i) => Math.max(Math.abs(v), Math.abs(curvaT.Tu_min![i]))) : [0];
  const TuCaras = Math.max(tuAbs[0], tuAbs[tuAbs.length - 1]);
  const TuCentro = Math.max(...tuAbs.filter((_, i) => i >= tuAbs.length * 0.25 && i <= tuAbs.length * 0.75), 0);
  let nSec = 3;
  return (
    <>
      <h1 className="text-center text-[22px]">Memoria de cálculo - {viga.label}</h1>
      <p className="text-center text-[15px]">Tramo {k + 1} · NTE E.060</p>
      <p className="mt-2 text-center text-[12px] italic">{textoNorma(cfg)}</p>

      <h2 className="mt-6 text-[16px] font-bold">1. Datos del tramo</h2>
      <TablaMem titulo="Tabla 1. Datos del tramo" cab={cabSimple(["Dato", "Valor"])} filas={[
        ["Pórtico / nivel", `${viga.label} - ${viga.nivel}`],
        ["Tramo", `Tramo ${k + 1}, entre ${apIzq.label} (${apIzq.tipo}) y ${apDer.label} (${apDer.tipo})`],
        ["Luz libre", `Ln = ${n2(t.L_n)} m`],
        ["Sección", `b × h = ${sec.b} × ${sec.h} cm, recubrimiento r = ${sec.rec_libre.toFixed(1)} cm, estribo ø${er?.diametro ?? t.estribos.nom_est}`],
        ["Peralte efectivo", peralte],
        ["Materiales", `f'c = ${sec.fc} kgf/cm², fy = ${sec.fy} kgf/cm²`],
        ["Sistema estructural", `${NOMBRES_SISTEMA[sistema]}, dirección ${viga.direccion}`],
        ["Sección de diseño", "cara del apoyo (E.060 8.3.3)"],
        ["Combinaciones (E.060 9.2)", COMBINACIONES],
      ]} />
      <FiguraElevacion p={p} k={k} n={1} />

      <h2 className="mt-5 text-[16px] font-bold">2. Diseño por flexión del tramo</h2>
      <TablasTramo bloque={bloque} conA={cfg.considerar_as_compresion} partes="flexion" />
      <h2 className="mt-5 text-[16px] font-bold">3. Diseño por cortante del tramo</h2>
      <TablasTramo bloque={bloque} conA={cfg.considerar_as_compresion} partes="corte" />
      <p>Estribos: {textoEstribos} (L<sub>o</sub> = 2h = {n2((2 * sec.h) / 100)} m).</p>

      <h2 className="mt-5 text-[16px] font-bold">{++nSec}. Torsión (E.060 11.6)</h2>
      {bloque.torsion
        ? <SeccionTorsion t={bloque.torsion} Tu={TuCaras} TuCentro={TuCentro} tituloTabla="Tabla 2" nEstribo={`ø${er?.diametro ?? t.estribos.nom_est}`} sColocado={{ conf: cf.sCm, resto: cf.sncCm }} />
        : <p className="italic">No disponible: este modelo se guardó sin el torsor. Diseñe de nuevo la viga para verlo.</p>}

      <h2 className="mt-5 text-[16px] font-bold">{++nSec}. Confinamiento (E.060 {cf.artConf})</h2>
      {cf.vigaChata ? <p>Viga chata: el concreto resiste el cortante (ϕVc ≥ Vu) y se colocan estribos de montaje a {n1(cf.sncCm)} cm; no se define zona de confinamiento.</p> : <>
        <Tex bloque f={`L_o = 2h = 2 \\cdot ${sec.h} = ${2 * sec.h}\\ \\text{cm}`} />
        <Tex bloque f={`s \\le \\min\\left(\\frac{d}{4},\\ ${cf.multDbLong}\\,d_b,\\ ${cf.usa24de ? "24\\,d_e,\\ " : ""}${cf.topeConfCm}\\ \\text{cm}\\right) = \\min\\left(\\frac{${n1(cf.dCorte)}}{4},\\ ${cf.multDbLong} \\cdot ${n2(cf.dbLongMin)},\\ ${cf.usa24de ? `24 \\cdot ${n2(cf.dbEst)},\\ ` : ""}${cf.topeConfCm}\\right)`} />
        <Tex bloque f={`s \\le \\min(${n1(cf.d4)},\\ ${n1(cf.multDbLong * cf.dbLongMin)},\\ ${cf.usa24de ? `${n1(24 * cf.dbEst)},\\ ` : ""}${cf.topeConfCm}) = ${n1(cf.sMaxConfCm)}\\ \\text{cm}`} />
        {cf.d4Min15 && <p className="text-[12px]">En d/4 no es necesario un espaciamiento menor de 15 cm (E.060 21.4.4.4).</p>}
        <p>Primer estribo a no más de {cf.s1MaxCm} cm de la cara; fuera de la zona de confinamiento s ≤ d/2 = {n1(cf.dCorte / 2)} cm (E.060 {cf.artFuera}).</p>
        <p>Estribos adoptados: {textoEstribos} — <b>{cumpleConf ? "cumple" : "no cumple"}</b>.</p>
      </>}

      <h2 className="mt-5 text-[16px] font-bold">{++nSec}. Longitud de los bastones (E.060 12.10)</h2>
      <p>Criterio {criterioCorte}. L<sub>n</sub> = {LnTxt} m; L<sub>n</sub>/{cfg.coef_baston_sup} = {n2(t.L_n / cfg.coef_baston_sup)} m (superior), balancín inferior L<sub>n</sub>/{k === 0 ? cfg.coef_baston_inf_apoyado : cfg.coef_baston_inf_continuo} = {n2(t.L_n / (k === 0 ? cfg.coef_baston_inf_apoyado : cfg.coef_baston_inf_continuo))} m desde la cara izquierda y L<sub>n</sub>/{k === p.detallado!.tramos.length - 1 ? cfg.coef_baston_inf_apoyado : cfg.coef_baston_inf_continuo} = {n2(t.L_n / (k === p.detallado!.tramos.length - 1 ? cfg.coef_baston_inf_apoyado : cfg.coef_baston_inf_continuo))} m desde la derecha (L<sub>n</sub>/{cfg.coef_baston_inf_apoyado} en el inicio y el final de la viga).</p>
      {bastones.length ? <TablaMem cab={cabSimple(["Casilla", "Bastón", "Longitud adoptada desde la cara (m)"])} filas={bastones} />
        : <p className="italic">El tramo no lleva bastones: basta el acero corrido.</p>}

      <h2 className="mt-5 text-[16px] font-bold">{++nSec}. Deflexiones (E.060 9.6)</h2>
      {deflexion ? <>
        <p>Momentos de servicio CM + CV{deflexion.estimado ? ", estimados de Mu porque el modelo no trae fuerzas por caso" : ""}: M<sub>a</sub> = {n2(deflexion.Ma)}, M<sub>b</sub> = {n2(deflexion.Mb)} y M<sub>s</sub> = {n2(deflexion.Ms)} tonf·m; M<sub>cr</sub> = {n2(deflexion.Mcr)} tonf·m.</p>
        <p>I<sub>g</sub> = {Math.round(deflexion.Ig)} cm⁴; I<sub>e1</sub> = {Math.round(deflexion.Ie[0])}, I<sub>e2</sub> = {Math.round(deflexion.Ie[1])}, I<sub>e3</sub> = {Math.round(deflexion.Ie[2])} e I<sub>e</sub> promedio = {Math.round(deflexion.Ie_prom)} cm⁴ (E.060 9.6.2.4); λ<sub>Δ</sub> = {n2(deflexion.lambda)} con ξ = 2.0 y 30 % de la CV sostenida.</p>
        <TablaMem cab={cabSimple(["Verificación", "Límite (mm)", "Calculado (mm)", "Estado"])} filas={[
          [<>Inmediata por sobrecarga Δ<sub>CV</sub> ≤ L<sub>n</sub>/{deflexion.den_inm}</>, n1(deflexion.lim_inm_mm), n1(deflexion.delta_cv_mm), <Estado ok={deflexion.delta_cv_mm <= deflexion.lim_inm_mm + 1e-3} />],
          ...(deflexion.lim_dif_mm !== null ? [[<>Diferida activa Δ<sub>dif</sub> + Δ<sub>CV</sub> ≤ L<sub>n</sub>/{deflexion.den_dif}</>, n1(deflexion.lim_dif_mm), n1(deflexion.delta_dif_mm), <Estado ok={deflexion.delta_dif_mm <= deflexion.lim_dif_mm + 1e-3} />]] : []),
        ]} />
        <p className="text-[12px]">Caso de la tabla 9.2: {nombreCasoDeflexion(deflexion.caso).toLowerCase()}.</p>
      </> : <p className="italic">No se verifican: el tramo no tiene cargas de gravedad definidas.</p>}

      <h2 className="mt-5 text-[16px] font-bold">{++nSec}. Anclajes y empalmes (E.060 12.2, 12.5 y 12.15)</h2>
      {anclajes.length ? <TablaMem cab={cabSimple(["Apoyo", "Gancho estándar ldh (m)", "Disponible (m)", "Estado"])}
                                   filas={anclajes.map((v) => [v.ambito, n2(v.valor), n2(v.limite), estadoGancho(v.cumple)])} />
        : <p>Los apoyos del tramo son interiores: el acero pasa corrido y no requiere gancho.</p>}
      <p>Los empalmes por traslape se ubican fuera de la zona de confinamiento y son clase A o B según E.060 12.15.</p>

      {sismico && <>
        <h2 className="mt-5 text-[16px] font-bold">{++nSec}. Requisitos sísmicos de flexión (E.060 {sistema === "porticos" ? "21.5" : "21.4.4"})</h2>
        <FiguraRequisitosSismicos sistema={sistema === "porticos" ? "porticos" : "muros"} n={2} norma={cfg.norma_e060} />
      </>}

      <h2 className="mt-5 text-[16px] font-bold">{++nSec}. Verificaciones normativas del tramo</h2>
      <TablaMem cab={CAB_VERIF} filas={filasVerificacion(bloque)} />

      <h2 className="mt-5 text-[16px] font-bold">{++nSec}. Figuras</h2>
      <FiguraTresSecciones p={p} k={k} n={sismico ? 3 : 2}
                           estribo={(pos) => (er ? `ø${er.diametro} @ ${sTxt(pos === "centro" ? er.Snc : er.So)} cm` : "")} />
      <FiguraMomento p={p} k={k} n={sismico ? 4 : 3} />
      {bloque.torsion && <FiguraTorsor p={p} k={k} n={sismico ? 5 : 4} umbral={bloque.torsion.umbral} />}
      <FiguraDespiece p={p} k={k} n={(sismico ? 5 : 4) + (bloque.torsion ? 1 : 0)} />
    </>
  );
}

// ---------------------------------------------------------------------------
// Modo 3 · Resumen de todos los tramos de un pórtico
// ---------------------------------------------------------------------------
function MemoriaViga({ p, viga, sistema, bloques }: { p: PayloadDiseno; viga: VigaEdificio; sistema: SistemaEstructural; bloques: Bloque[] }) {
  const corr = p.resumen_diseno.corridas;
  return (
    <>
      <h1 className="text-center text-[22px]">Diseño por flexión y corte - {viga.label}</h1>
      <p className="text-center text-[15px]">{bloques.length} {bloques.length === 1 ? "tramo" : "tramos"} · NTE E.060</p>
      <p className="mt-2 text-center text-[12px] italic">{textoNorma(p.viga.config)}</p>
      <p className="mt-4">{sistema === "albanileria" ? "Sin responsabilidad sísmica (E.060 cap. 7, 10, 11 y 12)" : NOMBRES_SISTEMA[sistema]}. Acero corrido: {corr.sup.texto.replace(/Ø/g, "ø")} arriba, {corr.inf.texto.replace(/Ø/g, "ø")} abajo.</p>
      {p.grupo && p.grupo.length > 1 && <p className="mt-1">Diseño típico: envolvente de {p.grupo.length} pórticos.</p>}
      {bloques.map((bl) => <TramoCompleto key={bl.k} bloque={bl} conA={p.viga.config.considerar_as_compresion} />)}
    </>
  );
}

// ---------------------------------------------------------------------------
// Modo 4 · Diseño de todas las vigas
// ---------------------------------------------------------------------------
function MemoriaTodas() {
  const s = useBeamStore();
  const vigas = s.edificio?.vigas ?? [];
  const datos = useMemo(() => vigas.map((v) => {
    const p = s.disenos[v.id_viga];
    if (!p?.detallado) return { v, bloques: null };
    const edB = s.ediciones[v.id_viga] ?? {}, edE = s.edicionesEstribos[v.id_viga] ?? {};
    const rec = recalcularCapacidad(p, edB, edE);
    const sistema = sistemaDeViga(s.config, s.edificio, v);
    return { v, p, sistema, bloques: calcularBloquesTramo(p, rec, edE, Object.keys(edB).length > 0, sistema) };
  }), [vigas, s.disenos, s.ediciones, s.edicionesEstribos, s.config, s.edificio]);
  const nTramos = datos.reduce((a, d) => a + (d.bloques?.length ?? d.v.viga.tramos.length), 0);
  const faltan = datos.filter((d) => !d.bloques).length;
  return (
    <>
      <h1 className="text-center text-[22px]">Diseño paso a paso de vigas</h1>
      <p className="text-center text-[15px]">Todos los niveles · NTE E.060</p>
      <p className="mt-2 text-center text-[12px] italic">{textoNorma(s.config.armado)}</p>
      <p className="mt-4">{vigas.length} pórticos, {nTramos} tramos. Cada pórtico empieza en una página nueva.</p>
      {faltan > 0 && <p className="mt-2 italic">Generando memoria de todas las vigas ({vigas.length - faltan}/{vigas.length})…</p>}
      {datos.map((d, idx) => (
        <section key={d.v.id_viga} style={idx > 0 ? { breakBefore: "page" } : undefined} className={idx > 0 ? "mt-10 border-t border-dashed border-gray-400 pt-8" : "mt-8"}>
          <h2 className="border-b border-black pb-0.5 text-[18px] font-bold">{d.v.label}</h2>
          {!d.bloques ? <p className="mt-2 italic">Diseñando…</p> : <>
            <p className="mt-1">{d.sistema === "albanileria" ? "Sin responsabilidad sísmica (E.060 cap. 7, 10, 11 y 12)" : NOMBRES_SISTEMA[d.sistema!]}</p>
            {d.bloques.map((bl) => <TramoCompleto key={bl.k} bloque={bl} conA={d.p!.viga.config.considerar_as_compresion} />)}
          </>}
        </section>
      ))}
    </>
  );
}

/** Convierte el documento renderizado a Markdown (títulos, párrafos, tablas y fórmulas KaTeX como $…$). */
function aMarkdown(el: HTMLElement): string {
  const texto = (n: Node): string => {
    if (n.nodeType === Node.TEXT_NODE) return n.textContent ?? "";
    const e = n as HTMLElement;
    if (e.classList?.contains("katex")) return `$${e.querySelector("annotation")?.textContent ?? ""}$`;
    if (e.tagName === "svg") return "";
    return [...e.childNodes].map(texto).join("");
  };
  const out: string[] = [];
  el.querySelectorAll(":scope > *, :scope > section > *, :scope > section > div > *").forEach((n) => {
    const e = n as HTMLElement;
    if (e.tagName === "SECTION" || (e.tagName === "DIV" && e.parentElement?.tagName === "SECTION")) return;
    if (e.tagName === "H1") out.push(`# ${texto(e).trim()}`);
    else if (e.tagName === "H2") out.push(`## ${texto(e).trim()}`);
    else if (e.tagName === "H3") out.push(`### ${texto(e).trim()}`);
    else if (e.querySelector("table")) {
      const filas = [...e.querySelectorAll("tr")].map((tr) => [...tr.children].map((c) => texto(c).trim().replace(/\|/g, "/")));
      const ancho = Math.max(...filas.map((f) => f.length));
      filas.forEach((f, i) => {
        out.push(`| ${[...f, ...Array(ancho - f.length).fill("")].join(" | ")} |`);
        if (i === 0) out.push(`|${" --- |".repeat(ancho)}`);
      });
    } else if (e.tagName === "FIGURE") out.push(`*${texto(e.querySelector("p") ?? e).trim()}*`);
    else { const t = texto(e).trim(); if (t) out.push(t); }
    out.push("");
  });
  return out.join("\n");
}

const ZOOM_MIN = 0.5, ZOOM_MAX = 3, ANCHO_HOJA = 700;
const BTN_ZOOM = "flex h-[20px] w-[22px] items-center justify-center rounded-[3px] hover:bg-[var(--sb-hover-ui)] disabled:opacity-40";

export function ModalReporteCalculo() {
  const s = useBeamStore();
  const [zoom, setZoom] = useState(1.18);
  const [copiado, setCopiado] = useState(false);
  const hoja = useRef<HTMLDivElement>(null);
  const visor = useRef<HTMLDivElement>(null);
  const acotar = (z: number) => Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)) * 100) / 100;
  const ajustarAncho = useCallback(() => {
    if (visor.current) setZoom(acotar((visor.current.clientWidth - 40) / ANCHO_HOJA));
  }, []);

  // Ctrl + rueda y Ctrl + «+», «−», «0» acercan solo el documento, no toda la app
  useEffect(() => {
    const el = visor.current;
    if (!el) return;
    const rueda = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      setZoom((z) => acotar(z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
    };
    const tecla = (e: KeyboardEvent) => {
      if (!e.ctrlKey) return;
      if (e.key === "+" || e.key === "=") { e.preventDefault(); setZoom((z) => acotar(z + 0.1)); }
      else if (e.key === "-") { e.preventDefault(); setZoom((z) => acotar(z - 0.1)); }
      else if (e.key === "0") { e.preventDefault(); setZoom(1); }
    };
    el.addEventListener("wheel", rueda, { passive: false });
    window.addEventListener("keydown", tecla);
    return () => { el.removeEventListener("wheel", rueda); window.removeEventListener("keydown", tecla); };
  });
  const destino = s.memoria;
  const id = s.vigaActiva;
  const pBase = id ? s.disenos[id] : undefined;
  const viga = vigaDe(s.edificio, id);
  const sistema = sistemaDeViga(s.config, s.edificio, viga);
  const edB = id ? s.ediciones[id] : undefined, edE = id ? s.edicionesEstribos[id] : undefined;
  const p = useMemo(() => (pBase?.detallado ? payloadEditado(pBase, edB ?? {}, edE ?? {}) : undefined), [pBase, edB, edE]);
  const bloques = useMemo(() => (pBase?.detallado
    ? calcularBloquesTramo(pBase, recalcularCapacidad(pBase, edB ?? {}, edE ?? {}), edE ?? {}, Object.keys(edB ?? {}).length > 0, sistema)
    : []), [pBase, edB, edE, sistema]);

  const { disenarFaltantes } = s;
  useEffect(() => { if (destino.tipo === "todas") void disenarFaltantes(); }, [destino.tipo, disenarFaltantes]);

  const casosDef = id ? s.casosDeflexion[id] : undefined;
  const deflexiones = useMemo(() => (pBase?.detallado ? verificarDeflexionViga(pBase, recalcularCapacidad(pBase, edB ?? {}, edE ?? {}), casosDef) : null), [pBase, edB, edE, casosDef]);
  const xPunto = destino.tipo === "punto" ? destino.x : null;
  const xMostrado = useMemo(() => {
    if (!p) return 0;
    if (xPunto != null) return xPunto;
    let best = -1, xb = 0;
    p.curvas_analiticas.forEach((c) => c.Mu_neg.forEach((m, i) => { if (Math.abs(m) > best) { best = Math.abs(m); xb = c.x_global[i]; } }));
    return xb;
  }, [p, xPunto]);
  const etiqueta = destino.tipo === "todas" ? "Diseño de todas las vigas"
    : destino.tipo === "viga" ? `${viga?.label ?? ""} (todos los tramos)`
    : destino.tipo === "tramo" ? `${viga?.label ?? ""} Tramo ${destino.tramoIdx + 1}` : `${viga?.label ?? ""} x=${xMostrado.toFixed(2)}m`;
  const valor = destino.tipo === "todas" ? "todas" : destino.tipo === "viga" ? "viga" : destino.tipo === "tramo" ? `tramo:${destino.tramoIdx}` : "punto";
  const cambiar = (v: string) => {
    const d: DestinoMemoria = v === "todas" ? { tipo: "todas" } : v === "viga" ? { tipo: "viga" } : v.startsWith("tramo:") ? { tipo: "tramo", tramoIdx: Number(v.slice(6)) } : { tipo: "punto", x: xPunto };
    s.abrirModal("memoria", d);
  };

  const barra = (
    <div className="flex h-[28px] shrink-0 items-center gap-2 border-y border-[var(--sb-border)] bg-[var(--sb-panel)] px-2 text-[10.5px] text-[var(--sb-text-dim)]">
      <button type="button" title="Exportar a PDF" onClick={() => window.print()}><Save size={13} /></button>
      <button type="button" title="Imprimir" onClick={() => window.print()}><Printer size={13} /></button>
      <button type="button" title={copiado ? "¡Copiado!" : "Copiar a Markdown"} className={copiado ? "text-[var(--sb-ok)]" : ""}
              onClick={() => { if (hoja.current) { void navigator.clipboard.writeText(aMarkdown(hoja.current)); setCopiado(true); setTimeout(() => setCopiado(false), 1500); } }}>
        <Copy size={12} />
      </button>
      <select className="ml-1 h-[20px] max-w-[260px] border-none bg-transparent text-[10.5px] text-[var(--sb-text)] outline-none" value={valor} onChange={(e) => cambiar(e.target.value)}>
        {viga && p && <option value="viga">{viga.label} (todos los tramos)</option>}
        {viga && p && <option value="punto">{viga.label} x={xMostrado.toFixed(2)}m</option>}
        {viga && p && p.tramos_render.map((_, k) => <option key={k} value={`tramo:${k}`}>{viga.label} Tramo {k + 1}</option>)}
        <option value="todas">Diseño de todas las vigas</option>
      </select>
      <div className="flex-1" />
      <button type="button" className={BTN_ZOOM} title="Alejar (Ctrl + rueda o Ctrl + −)" disabled={zoom <= ZOOM_MIN} onClick={() => setZoom(acotar(zoom - 0.1))}><ZoomOut size={13} /></button>
      <button type="button" className="h-[20px] w-[42px] rounded-[3px] text-center hover:bg-[var(--sb-hover-ui)]" title="Tamaño real (Ctrl + 0)" onClick={() => setZoom(1)}>{Math.round(zoom * 100)} %</button>
      <button type="button" className={BTN_ZOOM} title="Acercar (Ctrl + rueda o Ctrl + +)" disabled={zoom >= ZOOM_MAX} onClick={() => setZoom(acotar(zoom + 0.1))}><ZoomIn size={13} /></button>
      <button type="button" className={BTN_ZOOM} title="Ajustar al ancho de la ventana" onClick={ajustarAncho}><Maximize size={12} /></button>
    </div>
  );

  const necesitaViga = destino.tipo !== "todas";
  if (necesitaViga && (!p || !viga)) {
    return (
      <VentanaModal titulo="Memoria de cálculo" ancho={420} onCerrar={s.cerrarModal}>
        <p className="px-4 py-6 text-center text-[11px] text-[var(--sb-text-dim)]">Seleccione y diseñe una viga para generar su memoria de cálculo.</p>
      </VentanaModal>
    );
  }

  return (
    <VentanaModal titulo={`Memoria de cálculo: ${etiqueta}`} ancho={900} alto={660} onCerrar={s.cerrarModal} barra={barra} redimensionable>
      <div ref={visor} className="min-h-full w-fit min-w-full bg-[#e5e7eb] p-4 dark:bg-[#2a2f36]">
        <div ref={hoja} className="sb-imprimible mx-auto select-text bg-white px-14 py-12 font-serif text-[13px] leading-[1.45] text-black shadow-md"
             style={{ zoom, width: ANCHO_HOJA }}>
          {destino.tipo === "viga" && p && viga && <MemoriaViga p={p} viga={viga} sistema={sistema} bloques={bloques} />}
          {destino.tipo === "punto" && p && viga && <MemoriaPunto p={p} viga={viga} xIn={xPunto} sistema={sistema} />}
          {destino.tipo === "tramo" && p && viga && bloques[destino.tramoIdx] &&
            <MemoriaTramo p={p} viga={viga} k={destino.tramoIdx} sistema={sistema} bloque={bloques[destino.tramoIdx]} deflexion={deflexiones?.tramos[destino.tramoIdx]} />}
          {destino.tipo === "todas" && <MemoriaTodas />}
        </div>
      </div>
    </VentanaModal>
  );
}
