// Memoria de cálculo de un muro (placa): mismo estilo libro que las memorias de vigas y columnas (serif, KaTeX, tablas con
// filetes negros y figuras en blanco y negro). Las figuras son los mismos gráficos del visor de muros (graficosMuro.tsx)
// dibujados con la paleta de la memoria.
import katex from "katex";
import { Copy, Printer, Save } from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { modoBackend } from "../../api/backend";
import { piezasDeZona } from "../../lib/piezasMuro";
import { longitudPolilinea } from "../../lib/piezasTransversales";
import { useBeamStore } from "../../store/useBeamStore";
import { AREA_BARRA, partirUbicacion, useMuroStore } from "../../store/useMuroStore";
import type { FilaCorte, PlanoBorde, ResultadoMuro } from "../../types/muroDTO";
import {
  CasoBorde, GraficoInterseccionCorte, GraficoPMEje, GraficoPlanoPM, NOMBRE_CASO_BORDE, PALETA_MEMORIA_MURO as PM,
  SeccionAreasCorte, SeccionEjes, puntosPlano,
} from "../views/graficosMuro";
import { VentanaModal } from "./VentanaModal";
import { ControlesZoom, useZoomMemoria } from "./VisorMemoria";

const n2 = (v: number | null | undefined) => (v !== null && v !== undefined && Number.isFinite(v) ? v.toFixed(2) : "—");
const n1 = (v: number | null | undefined) => (v !== null && v !== undefined && Number.isFinite(v) ? v.toFixed(1) : "—");
const n3 = (v: number | null | undefined) => (v !== null && v !== undefined && Number.isFinite(v) ? v.toFixed(3) : "—");
const pct = (v: number) => `${(v * 100).toFixed(3)} %`;
const KG_M = 0.785;   // kg por metro lineal y cm² de acero (7850 kg/m³)

export function Tex({ f, bloque = false }: { f: string; bloque?: boolean }) {
  const html = useMemo(() => katex.renderToString(f, { throwOnError: false, displayMode: bloque }), [f, bloque]);
  return <span dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Ecuación con su referencia normativa en gris debajo. */
export function Ec({ f, ref_ }: { f: string; ref_?: string }) {
  return (
    <div className="my-1">
      <Tex bloque f={f} />
      {ref_ && <div className="-mt-2 mb-2 text-center text-[11px] italic text-[#555]">{ref_}</div>}
    </div>
  );
}

export const Estado = ({ ok }: { ok: boolean }) => <b className="whitespace-nowrap">{ok ? "Cumple" : "No cumple"}</b>;
export const Pie = ({ n, children }: { n: number; children: ReactNode }) => <p className="mb-4 mt-1 text-center text-[12.5px]"><b>Figura {n}.</b> {children}</p>;
export const H2 = ({ children }: { children: ReactNode }) => <h2 className="mt-6 text-[16px] font-bold">{children}</h2>;
export const H3 = ({ children }: { children: ReactNode }) => <h3 className="mt-4 text-[13.5px] font-bold">{children}</h3>;
export const P = ({ children }: { children: ReactNode }) => <p className="my-1.5 text-justify text-[12.5px]">{children}</p>;

export function TablaMem({ titulo, cab, filas, der = [] }: { titulo?: string; cab: string[]; filas: ReactNode[][]; der?: number[] }) {
  return (
    <div className="my-3">
      {titulo && <div className="mb-1 text-[12.5px]"><b>{titulo.split(".")[0]}.</b>{titulo.slice(titulo.indexOf(".") + 1)}</div>}
      <table className="w-full border-collapse text-[12px]">
        <thead className="border-y-[1.5px] border-black"><tr>{cab.map((c, j) => <th key={c + j} className={`px-1.5 py-1 font-semibold ${der.includes(j) ? "text-right" : "text-left"}`}>{c}</th>)}</tr></thead>
        <tbody>{filas.map((f, i) => <tr key={i} className={i === filas.length - 1 ? "border-b-[1.5px] border-black" : ""}>{f.map((c, j) => <td key={j} className={`px-1.5 py-[2px] align-top ${der.includes(j) ? "text-right" : ""}`}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

/** Figura de ancho fijo (viewBox) que se ajusta a la hoja. */
export function Fig({ w, h, children }: { w: number; h: number; children: ReactNode }) {
  return <svg viewBox={`0 0 ${w} ${h}`} className="mx-auto block w-full" style={{ maxWidth: w }} fontFamily="serif">{children}</svg>;
}

/** «inferior» o, si el patrón se verifica con las fuerzas de varios pisos, «inferior de T2». */
const extremo = (u: string) => {
  const [piso, ext] = partirUbicacion(u);
  const t = /top/i.test(ext) ? "superior" : /bot/i.test(ext) ? "inferior" : ext;
  return piso ? `${t} de ${piso}` : t;
};
const nombreDir = (eje: string) => (eje === "2" ? "dirección 2 (V2, con M3)" : "dirección 3 (V3, con M2)");

// ---------------------------------------------------------------------------
// Cómputo de acero por metro de altura del muro
// ---------------------------------------------------------------------------
function computoAcero(r: ResultadoMuro) {
  const sec = r.seccion;
  const porD = new Map<string, { n: number; a: number }>();
  for (const b of sec.barras) {
    const q = porD.get(b.d) ?? { n: 0, a: b.area ?? AREA_BARRA[b.d] ?? 0 };
    q.n += 1;
    porD.set(b.d, q);
  }
  const longitudinal = [...porD.entries()].map(([d, q]) => ({ d, n: q.n, As: q.n * q.a, kg: q.n * q.a * KG_M }))
    .sort((a, b) => b.As / b.n - a.As / a.n);
  const horizontal = r.cuantias.filas.map((f) => {
    const p = sec.paneles.find((q) => q.id === f.panel);
    const L = p ? Math.hypot(p.x2 - p.x1, p.y2 - p.y1) : 0;
    const a = AREA_BARRA[f.d_h ?? '3/8"'] ?? 0.71, cort = f.cortinas ?? 2;
    return { panel: f.panel, texto: `${cort} × Ø${f.d_h ?? '3/8"'} @ ${n1(f.s_h)} cm`, kg: f.s_h > 0 ? (100 / f.s_h) * cort * (L / 100) * a * KG_M : 0 };
  });
  const transversal = sec.zonas.map((z) => {
    const piezas = piezasDeZona(z, sec);
    const largo = piezas.reduce((s, q) => s + longitudPolilinea(q.puntos), 0);
    const a = AREA_BARRA[z.d_estribo ?? '3/8"'] ?? 0.71, s = z.s_estribo ?? 10;
    return { zona: z.id, texto: `${piezas.length} pieza(s) Ø${z.d_estribo ?? '3/8"'} @ ${n1(s)} cm`, kg: (100 / s) * (largo / 100) * a * KG_M };
  });
  const suma = (v: { kg: number }[]) => v.reduce((s, q) => s + q.kg, 0);
  return { longitudinal, horizontal, transversal, kgL: suma(longitudinal), kgH: suma(horizontal), kgT: suma(transversal) };
}

// ---------------------------------------------------------------------------
// Memoria
// ---------------------------------------------------------------------------
function MemoriaMuro({ r, id, fuente }: { r: ResultadoMuro; id: string; fuente?: string }) {
  const [nivel, label] = id.split("|");
  // Pisos que comparten el armado de este muro (su patrón se verifica con las fuerzas de todos)
  const grupoDe = useMuroStore((q) => q.grupoDe);
  const pisosGrupo = grupoDe[id] ? Object.keys(grupoDe).filter((x) => grupoDe[x] === grupoDe[id]).map((x) => x.split("|")[0]) : [nivel];
  const sec = r.seccion, sup = r.superficie.resumen, op = r.opciones ?? {};
  const fc = Number(r.materiales.concreto.fc ?? 210), fy = Number(r.materiales.acero.fy ?? 4200), Es = Number(r.materiales.acero.Es ?? 2e6);
  const hm = Number(op.hm ?? 0), du = op.delta_u ?? null, R = Number(op.R ?? 6), ampMin = Number(op.amplificacion_min ?? 1.5);
  const phiV = Number(op.phi_corte ?? 0.85), k = Number(r.bordes.factor ?? op.factor_desplazamiento ?? 1);
  const aci = String(op.norma_diagrama ?? "E.060").startsWith("ACI");
  const phiC = aci ? 0.65 : 0.7;
  const xs = sec.poligonos.flat().map((q) => q[0]), ys = sec.poligonos.flat().map((q) => q[1]);
  const Lx = (Math.max(...xs) - Math.min(...xs)) / 100, Ly = (Math.max(...ys) - Math.min(...ys)) / 100;
  const filas = r.flexocompresion.filas;
  const gob = filas.reduce((m, f, i) => (f.dc > filas[m].dc ? i : m), 0);
  const fg = filas[gob];
  const planos = [...r.bordes.planos].sort((a, b) => [180, 0, 90, 270].indexOf(a.theta) - [180, 0, 90, 270].indexOf(b.theta));
  const eta = r.bordes.delta_hm;
  const tb = r.transversal_bordes;
  const acero = computoAcero(r);
  let fig = 0, tab = 0;
  const T = (t: string) => `Tabla ${++tab}. ${t}`;
  const cumpleBordes = r.resumen.cumple_bordes ?? true;
  return (
    <>
      <h1 className="text-center text-[22px]">Memoria de cálculo - Muro {label}</h1>
      <p className="text-center text-[15px]">Nivel {nivel} · {sec.paneles.length} paño(s) · NTE E.060</p>
      <p className="mt-2 text-center text-[12px] italic">Norma de diseño: NTE E.060 Concreto Armado (Perú), capítulo 21 (muros estructurales), con criterios del ACI 318-19.</p>

      {/* 1 ------------------------------------------------------------------------------------------------ */}
      <H2>1. Datos generales y sección resistente</H2>
      <P>Se comprueba la resistencia a flexocompresión biaxial y a cortante por capacidad del muro en su sección crítica, se identifican las zonas que requieren elementos de borde y se verifica su detallado transversal y las cuantías mínimas del alma.</P>
      <TablaMem titulo={T("Datos del muro")} cab={["Parámetro", "Valor"]} der={[1]} filas={[
        ["Pier / nivel (sección crítica)", `${label} / ${nivel}`],
        ...(pisosGrupo.length > 1 ? [["Pisos con el mismo armado (fuerzas de todos)", pisosGrupo.join(", ")]] : []),
        ["Altura del muro sobre la sección crítica hm", `${n2(hm)} m`],
        ["Dimensiones totales en los ejes 2 / 3", `${n2(Lx)} m / ${n2(Ly)} m`],
        ["Área bruta Ag", `${(sup.Ag / 1e4).toFixed(3)} m²`],
        ["Refuerzo longitudinal As", `${n2(sup.As)} cm² · ${sec.barras.length} barras · ρ = ${(sup.rho * 100).toFixed(2)} %`],
        ["Concreto f'c", `${fc} kgf/cm²`],
        ["Acero longitudinal y transversal fy / Es", `${fy} kgf/cm² / ${Es.toExponential(1)} kgf/cm²`],
        ["Desplazamiento inelástico del tope δu", du ? `${n2(du * 100)} cm` : "no dado: δu/hm = 0.005"],
        ["Factor de reducción sísmica R", n1(R)],
        ["Diagrama de interacción", aci ? "ACI 318-19 (ϕ según εt)" : "E.060 9.3.2.2"],
        ["Fuerzas", fuente === "etabs" ? "ETABS (pier, ejes locales)" : fuente === "manual" ? "editadas por el usuario" : "de ejemplo (sin ETABS)"],
      ]} />
      <figure className="my-3">
        <Fig w={560} h={360}><SeccionEjes sec={sec} w={560} h={360} p={PM} piezas /></Fig>
        <Pie n={++fig}>Geometría y refuerzo de la sección; ejes locales 2 y 3 del pier en el centroide (la sección se dibuja con el eje 2 a la derecha y el eje 3 hacia arriba).</Pie>
      </figure>

      {/* 2 ------------------------------------------------------------------------------------------------ */}
      <H2>2. Fundamentos y criterios normativos</H2>
      <P>Las cargas axiales se toman con compresión positiva (tonf) y los momentos M3 y M2 (tonf·m) en los ejes locales del pier. La superficie de interacción se obtiene por equilibrio y compatibilidad de deformaciones (εcu = 0.003, bloque de Whitney, acero elastoplástico, descontando el concreto desplazado) en 72 orientaciones del eje neutro.</P>
      <H3>2.1. Flexocompresión y reducción de resistencia</H3>
      <Ec f={"P_o = 0.85\\,f'_c\\,(A_g - A_{st}) + f_y\\,A_{st}"} ref_="E.060 10.3.6: resistencia nominal a compresión axial" />
      <Ec f={`P_{n,\\text{máx}} = 0.80\\,P_o \\qquad \\phi P_{n,\\text{máx}} = ${phiC.toFixed(2)}\\,(0.80\\,P_o)`} ref_="E.060 10.3.6.2 y 9.3.2.2" />
      {aci
        ? <Ec f={"\\phi = 0.65 + 0.25\\,\\frac{\\varepsilon_t - \\varepsilon_y}{0.003},\\qquad 0.65 \\le \\phi \\le 0.90"} ref_="ACI 318-19 21.2.2: transición según la deformación del acero extremo" />
        : <Ec f={"\\phi = 0.90 - 0.20\\,\\frac{P_n}{L_\\phi},\\qquad 0.70 \\le \\phi \\le 0.90,\\qquad L_\\phi = \\min\\!\\left(\\frac{0.1\\,f'_c A_g}{0.70},\\ P_b\\right)"} ref_="E.060 9.3.2.2: transición en flexocompresión" />}
      <Ec f={"P_d = \\phi P_n \\qquad M_d = \\phi M_n"} ref_="E.060 9.3.1: resistencia de diseño" />
      <Ec f={"M_R = \\sqrt{M_{u3}^2 + M_{u2}^2} \\qquad \\psi = \\operatorname{atan2}(M_{u2},\\ M_{u3})"} ref_="Momento resultante y su plano" />
      <Ec f={"\\left(\\frac{D}{C}\\right)_P = \\frac{M_R}{M_{d,R}(P_u)} \\qquad (P_C,\\ M_C) = t\\,(P_u,\\ M_R),\\quad \\left(\\frac{D}{C}\\right)_e = \\frac{1}{t}"} ref_="Carga axial constante (informativo) y excentricidad constante (criterio de aceptación)" />
      <P>Se interpola el contorno de la superficie reducida en el plano del momento resultante; no se reemplaza por la curva de la orientación del eje neutro más cercana. La aceptación se decide con la excentricidad constante, que es el criterio radial de ETABS.</P>

      <H3>2.2. Elementos de borde y criterio de desplazamiento</H3>
      <Ec f={"\\eta_u = \\max\\!\\left(\\frac{\\delta_u}{h_m},\\ 0.005\\right)"} ref_="E.060 21.9.7.4(a)" />
      <Ec f={k !== 1 ? `c \\ge c_{\\text{lím}} = \\frac{l_m}{600\\,(${k})\\,\\eta_u} \\;\\Rightarrow\\; \\text{confinar}` : "c \\ge c_{\\text{lím}} = \\frac{l_m}{600\\,\\eta_u} \\;\\Rightarrow\\; \\text{confinar}"}
          ref_={k !== 1 ? `Factor ${k} sobre δu/hm del ACI 318-19 18.10.6.2(a) (propuesta de actualización de la E.060); el mínimo 0.005 se aplica antes del factor` : "E.060 21.9.7.4(a), ecuación 21-6"} />
      <P>La profundidad c del eje neutro corresponde a εc = 0.003 en la fibra extrema comprimida bajo la Pu de cada combinación sísmica (curva momento-curvatura), en los cuatro sentidos de compresión de los ejes 2 y 3.</P>
      <Ec f={"l_c = \\max\\!\\left(c - 0.1\\,l_m,\\ \\frac{c}{2}\\right) \\qquad h_{conf} = \\max\\!\\left(l_m,\\ \\frac{|M_u|}{4\\,|V_u|}\\right)"} ref_="E.060 21.9.7.6(a) y 21.9.7.4(b)" />
      <Ec f={"\\sigma = \\frac{P_u}{A_g} + \\frac{M_u\\,y}{I} \\ge 0.2\\,f'_c"} ref_="E.060 21.9.7.5: criterio por esfuerzos (informativo)" />
      <P>Refuerzo transversal del borde (E.060 21.9.7.6 y ACI 318-19 18.10.6.4):</P>
      <Ec f={"A_{sh} \\ge \\max\\!\\left(0.3\\left(\\frac{A_g}{A_{ch}} - 1\\right),\\ 0.09\\right)\\frac{s\\,b_c\\,f'_c}{f_{yt}}"} ref_="Por cada dirección de la zona de borde" />
      <Ec f={`s \\le \\min\\!\\left(\\frac{b}{3},\\ ${Number(op.factor_db ?? 8)}\\,d_b,\\ s_o\\right),\\quad s_o = 10 + \\frac{35 - h_x}{3}\\ (10 \\le s_o \\le 15\\ \\text{cm}),\\quad h_x \\le \\min\\!\\left(35,\\ \\frac{2b}{3}\\right)`} ref_="Separación de estribos y apoyo lateral de las barras" />

      <H3>2.3. Cortante por capacidad y resistencia</H3>
      <Ec f={`\\chi = \\frac{M_n(P_u)}{|M_{ua}|},\\qquad V_u = \\min\\!\\left(\\max(\\chi,\\ ${ampMin}),\\ R\\right) V_{ua}`} ref_="E.060 21.9.5.3, ecuación 21-5: Mn a la Pu concurrente y del lado del signo de Mua" />
      <Ec f={"d = 0.8\\,l_w \\qquad A_{cv} = t\\,d"} ref_="E.060 11.10.4" />
      <Ec f={"V_c = \\alpha_c\\sqrt{f'_c}\\,A_{cv},\\quad \\alpha_c = \\begin{cases} 0.80 & h_m/l_w \\le 1.5\\\\ 0.53 & h_m/l_w \\ge 2.0\\\\ \\text{lineal} & \\text{entre ambos} \\end{cases}"} ref_="E.060 11.10.5 (unidades kgf y cm)" />
      <Ec f={"V_s = \\rho_h\\,f_y\\,A_{cv} \\qquad V_n = \\min\\!\\left(V_c + V_s,\\ 2.6\\sqrt{f'_c}\\,A_{cv}\\right)"} ref_="E.060 11.10.10 y 11.10.4" />
      <Ec f={`\\phi_v = ${phiV.toFixed(2)},\\qquad \\frac{D}{C} = \\frac{V_u}{\\phi_v V_n}`} ref_="E.060 9.3.2.3 y 11.1.1" />
      <P>Se informa además el momento probable Mpr, calculado con la curva de la sección con 1.25 fy y ϕ = 1 a la misma Pu (no se obtiene escalando Mn).</P>

      <H3>2.4. Cuantías mínimas del alma</H3>
      <Ec f={"\\rho_h \\ge 0.0025 \\qquad \\rho_v \\ge 0.0025 + 0.5\\left(2.5 - \\frac{h_m}{l_m}\\right)(\\rho_h - 0.0025) \\ge 0.0025 \\qquad s \\le \\min(3t,\\ 40\\ \\text{cm})"} ref_="E.060 11.10.7 y 11.10.10" />

      {/* 3 ------------------------------------------------------------------------------------------------ */}
      <H2>3. Comprobación a flexocompresión</H2>
      <Ec f={`P_o = ${n2(sup.Po)}\\ \\text{tonf} \\qquad P_{n,\\text{máx}} = ${n2(sup.Pn_max)}\\ \\text{tonf} \\qquad \\phi P_{n,\\text{máx}} = ${n2(sup.phiPn_max)}\\ \\text{tonf} \\qquad P_t = ${n2(sup.Pt)}\\ \\text{tonf}`} />
      <figure className="my-3">
        <div className="grid grid-cols-2 gap-2">
          <Fig w={330} h={300}><GraficoPMEje r={r} eje="M3" w={330} h={300} p={PM} /></Fig>
          <Fig w={330} h={300}><GraficoPMEje r={r} eje="M2" w={330} h={300} p={PM} /></Fig>
        </div>
        <Pie n={++fig}>Diagramas en los planos principales, nominal (trazos) y reducido (continuo), con las componentes de cada demanda. La aceptación se decide biaxialmente.</Pie>
      </figure>
      <TablaMem titulo={T("Demandas y relaciones demanda/capacidad (fuerzas en tonf, momentos en tonf·m)")}
                cab={["Combinación", "Extremo", "Pu", "Mu3", "Mu2", "MR", "ψ (°)", "D/C P", "D/C e", "Estado"]} der={[2, 3, 4, 5, 6, 7, 8]}
                filas={filas.map((f, i) => [i === gob ? <b>{f.combo}</b> : f.combo, extremo(f.ubicacion), n2(f.P), n2(f.M3), n2(f.M2), n2(f.MR ?? Math.hypot(f.M2, f.M3)),
                  n1(f.psi ?? 0), n3(f.dc_p), i === gob ? <b>{n3(f.dc)}</b> : n3(f.dc), <Estado ok={f.dc <= 1} />])} />
      <P>D/C máximo con excentricidad constante = <b>{n3(r.flexocompresion.dc)}</b> ({fg?.combo}, extremo {extremo(fg?.ubicacion ?? "")}): la sección <b>{r.flexocompresion.cumple ? "cumple" : "no cumple"}</b> a flexocompresión.</P>

      {fg && (() => {
        const { MR, Ce } = puntosPlano(fg);
        return (
          <>
            <H3>3.1. Desarrollo del estado crítico</H3>
            <P>Combinación {fg.combo}, extremo {extremo(fg.ubicacion)}:</P>
            <Ec f={`M_R = \\sqrt{${n2(fg.M3)}^2 + ${n2(fg.M2)}^2} = ${n2(MR)}\\ \\text{tonf·m} \\qquad \\psi = \\operatorname{atan2}(${n2(fg.M2)},\\ ${n2(fg.M3)}) = ${n2(fg.psi ?? 0)}^\\circ`} />
            <Ec f={`M_{d,R}(P_u = ${n2(fg.P)}) = ${n2(fg.phiMn_P)}\\ \\text{tonf·m} \\qquad \\left(\\frac{D}{C}\\right)_P = \\frac{${n2(MR)}}{${n2(fg.phiMn_P)}} = ${n3(fg.dc_p)}`} />
            {Ce && <Ec f={`(P_C,\\ M_C) = (${n2(Ce.P)},\\ ${n2(Ce.M)}) \\qquad t = ${n3(1 / fg.dc)} \\qquad \\left(\\frac{D}{C}\\right)_e = \\frac{1}{t} = ${n3(fg.dc)}`} />}
            <figure className="my-3">
              <Fig w={600} h={380}><GraficoPlanoPM f={fg} w={600} h={380} p={PM} /></Fig>
              <Pie n={++fig}>Plano interpolado ψ = {n2(fg.psi ?? 0)}°: intersecciones a carga axial constante (Cp, cuadrado) y a excentricidad constante (Ce, rombo).</Pie>
            </figure>
          </>
        );
      })()}

      {/* 4 ------------------------------------------------------------------------------------------------ */}
      <H2>4. Elementos de borde</H2>
      <Ec f={`\\eta_u = \\max\\!\\left(${du ? `\\frac{${n2(du * 100)}}{${n2(hm * 100)}}` : "\\text{—}"},\\ 0.005\\right) = ${eta.toFixed(4)}`} />
      {!planos.length && <P>No hay combinaciones sísmicas con momento en los ejes del muro: no se evalúan elementos de borde.</P>}
      {planos.length > 0 && (
        <TablaMem titulo={T("Casos de compresión: combinación crítica y extensión del confinamiento (c, Lc en cm)")}
                  cab={["Caso", "Combinación", "Pu", "Mu", "c", "c lím", "¿Borde?", "Lc", "Zona modelada", "h conf (m)"]} der={[2, 3, 4, 5, 7, 8, 9]}
                  filas={planos.map((pl) => [<span className="whitespace-nowrap">{pl.lado} · {pl.theta}°</span>, pl.critico.combo, n2(pl.critico.P), n2(pl.critico.M), n2(pl.critico.c), n2(pl.c_lim),
                    pl.requiere ? <b>Sí</b> : "No", pl.requiere ? n1(pl.l_conf) : "—", pl.requiere ? `${n1(pl.lb_actual)} ${pl.lb_cumple === false ? "(insuficiente)" : ""}` : "—",
                    pl.h_conf ? n2(pl.h_conf / 100) : "—"])} />
      )}
      {planos.map((pl, i) => <CasoMemoria key={pl.theta} pl={pl} i={i} r={r} k={k} eta={eta} fc={fc} n={++fig} />)}
      {planos.length > 0 && (
        <figure className="my-3">
          <div className="grid grid-cols-2 gap-1">
            {planos.map((pl) => <Fig key={pl.theta} w={330} h={250}><CasoBorde r={r} pl={pl} w={330} h={250} p={PM} deformaciones={false} /></Fig>)}
          </div>
          <Pie n={++fig}>Zonas comprimidas c (gris claro) y longitud de confinamiento Lc (gris oscuro) de los cuatro casos.</Pie>
        </figure>
      )}

      <H3>4.{planos.length + 1}. Detallado transversal de los bordes</H3>
      {tb.length ? (
        <>
          <TablaMem titulo={T("Refuerzo transversal colocado en las zonas de borde")} cab={["Zona", "b × L (cm)", "Colocado", "s máx", "hx / máx", "Ash ⊥L req. / col.", "Ash ⊥b req. / col.", "Estado"]} der={[3]}
                    filas={tb.map((z) => {
                      const c = (n: string) => z.checks.find((q) => q.nombre.startsWith(n));
                      const a = (n: string) => { const q = c(n); return q ? `${n2(q.limite)} / ${n2(q.valor)}` : "—"; };
                      return [z.zona, `${n1(z.b)} × ${n1(z.L)}`, `${z.n_estribos_cerrados} estr.${z.grapas ? ` + ${z.grapas} grapa(s)` : ""} Ø${z.estribo} @ ${n1(z.s_prov)}`,
                        n1(z.s_max), `${n1(z.hx)} / ${n1(z.hx_max)}`, a("Ash ⊥ L"), a("Ash ⊥ b"), <Estado ok={z.cumple} />];
                    })} />
          <TablaMem titulo={T("Comprobaciones del detallado por zona")} cab={["Zona", "Comprobación", "Valor", "", "Límite", "Estado"]} der={[2, 4]}
                    filas={tb.flatMap((z) => z.checks.map((q, j) => [j === 0 ? z.zona : "", q.nombre, n2(q.valor), q.cond, n2(q.limite), <Estado ok={q.cumple} />]))} />
        </>
      ) : <P>El muro no tiene zonas de borde modeladas.</P>}

      {/* 5 ------------------------------------------------------------------------------------------------ */}
      <H2>5. Cortante por capacidad</H2>
      {Object.entries(r.corte).map(([eje, c], i) => {
        const g = c.gobernante !== null && c.gobernante !== undefined ? c.filas[c.gobernante] : undefined;
        return (
          <div key={eje}>
            <H3>5.{i + 1}. Corte en la {nombreDir(eje)}</H3>
            <TablaMem titulo={T(`Paños que resisten V${eje} (hm = ${n2(hm)} m)`)} cab={["Paño", "lw (cm)", "t (cm)", "d (cm)", "hm/lw", "αc", "ρh", "Vc (tonf)", "Vs (tonf)", "ϕVn (tonf)"]} der={[1, 2, 3, 4, 5, 6, 7, 8, 9]}
                      filas={c.paneles.map((q) => [q.panel, n1(q.lw), n1(q.t), n1(q.d), n2((hm * 100) / q.lw), n3(q.alfa_c), pct(q.rho_h), n2(q.Vc), n2(q.Vs), n2(q.phiVn)])} />
            <Ec f={`V_c = \\textstyle\\sum V_{c,i} = ${n2(c.Vc)} \\qquad V_s = \\textstyle\\sum V_{s,i} = ${n2(c.Vs)} \\qquad 2.6\\sqrt{f'_c}\\,A_{cv} = ${n2(c.Vn_max)}\\ \\text{tonf}`} />
            <Ec f={`\\phi V_n = ${phiV.toFixed(2)}\\,\\min(${n2(c.Vc)} + ${n2(c.Vs)},\\ ${n2(c.Vn_max)}) = ${n2(c.phiVn)}\\ \\text{tonf}`} />
            <TablaMem titulo={T(`Amplificación por capacidad en la ${nombreDir(eje)} (tonf, tonf·m)`)} cab={["Combinación", "Extremo", "Pu", "Vua", "Mua", "Mn", "Mn/Mua", "Factor", "Vu", "D/C"]} der={[2, 3, 4, 5, 6, 7, 8, 9]}
                      filas={c.filas.map((f, j) => [j === c.gobernante ? <b>{f.combo}</b> : f.combo, extremo(f.ubicacion), n2(f.P), n2(f.Vua), n2(f.Mua), f.Mn !== null ? n2(f.Mn) : "—",
                        f.chi ? n2(f.chi) : "—", n2(f.factor), n2(f.Vu), j === c.gobernante ? <b>{n3(f.dc)}</b> : n3(f.dc)])} />
            {g && <DesarrolloCorte r={r} eje={eje} f={g} phiV={phiV} phiVn={c.phiVn} ampMin={ampMin} R={R} n={++fig} T={T} />}
          </div>
        );
      })}
      {Object.keys(r.corte).length > 0 && (
        <>
          <figure className="my-3">
            <div className="grid grid-cols-2 gap-2">
              {Object.keys(r.corte).map((eje) => <Fig key={eje} w={330} h={280}><SeccionAreasCorte r={r} eje={eje} w={330} h={280} p={PM} /></Fig>)}
            </div>
            <Pie n={++fig}>Áreas efectivas de corte adoptadas en cada dirección: Acv = Σ t·d con d = 0.8 lw.</Pie>
          </figure>
        </>
      )}

      {/* 6 ------------------------------------------------------------------------------------------------ */}
      <H2>6. Cuantías y espaciamientos del alma</H2>
      <TablaMem titulo={T("Refuerzo distribuido por paño (E.060 11.10)")} cab={["Paño", "t (cm)", "Horizontal", "ρh", "Vertical", "ρv", "ρv mín", "s máx (cm)", "Estado"]} der={[1, 3, 5, 6, 7]}
                filas={r.cuantias.filas.map((f) => f.es_borde
                  ? [f.panel, n1(f.t), <i>todo el paño es elemento de borde</i>, "—", "ver 4.5", "—", "—", "—", "No aplica"]
                  : [f.panel, n1(f.t), `${f.cortinas ?? 2} × Ø${f.d_h ?? "—"} @ ${n1(f.s_h)}`, pct(f.rho_h), `${f.cortinas ?? 2} × Ø${f.d_v ?? "—"} @ ${n1(f.s_v)}`,
                    pct(f.rho_v), pct(f.rho_v_min), n1(f.s_max), <Estado ok={f.cumple} />])} />

      {/* 7 ------------------------------------------------------------------------------------------------ */}
      <H2>7. Resumen de resultados</H2>
      <TablaMem cab={["Verificación", "Ratio / valor", "Estado"]} der={[1]} filas={[
        ["Flexocompresión biaxial (excentricidad constante)", n3(r.flexocompresion.dc), <Estado ok={r.flexocompresion.cumple} />],
        ...Object.entries(r.corte).map(([eje, c]) => [`Cortante por capacidad V${eje}`, n3(c.dc), <Estado ok={c.cumple} />]),
        ["Elementos de borde", r.resumen.requiere_bordes ? "requeridos" : "no requeridos", <Estado ok={cumpleBordes} />],
        ["Refuerzo transversal de bordes", `${tb.filter((z) => z.cumple).length} de ${tb.length} zonas`, <Estado ok={tb.every((z) => z.cumple)} />],
        ["Cuantías y espaciamientos del alma", `${r.cuantias.filas.filter((f) => f.cumple && !f.es_borde).length} de ${r.cuantias.filas.filter((f) => !f.es_borde).length} almas`, <Estado ok={r.cuantias.cumple} />],
      ]} />
      <p className="mt-2 text-[12.5px]">Resultado: el muro <b>{r.resumen.cumple ? "cumple" : "no cumple"}</b> con D/C de flexocompresión = {n2(r.resumen.dc_flexion)} y D/C de cortante = {n2(r.resumen.dc_corte)}{r.resumen.requiere_bordes ? "; requiere elementos de borde" : ""}.</p>

      <H3>7.1. Cómputo de acero por metro de altura</H3>
      <TablaMem titulo={T("Acero del muro por metro de altura (sin traslapes ni anclajes)")} cab={["Refuerzo", "Detalle", "As (cm²)", "kg/m"]} der={[2, 3]} filas={[
        ...acero.longitudinal.map((q) => ["Longitudinal", `${q.n} Ø${q.d}`, n2(q.As), n2(q.kg)]),
        ...acero.horizontal.map((q) => [`Malla horizontal ${q.panel}`, q.texto, "", n2(q.kg)]),
        ...acero.transversal.map((q) => [`Estribos y grapas ${q.zona}`, q.texto, "", n2(q.kg)]),
        [<b>Total</b>, "", <b>{n2(acero.longitudinal.reduce((s, q) => s + q.As, 0))}</b>, <b>{n2(acero.kgL + acero.kgH + acero.kgT)}</b>],
      ]} />

      {/* Anexo -------------------------------------------------------------------------------------------- */}
      <H2>Anexo A. Plano de refuerzo de la sección</H2>
      <figure className="my-3">
        <Fig w={640} h={460}><SeccionEjes sec={sec} w={640} h={460} p={PM} piezas /></Fig>
        <Pie n={++fig}>Sección {sec.nombre}: refuerzo longitudinal, zonas de borde ({sec.zonas.map((z) => {
          const t = tb.find((q) => q.zona === z.id);
          return `${z.id}: Ø${z.d_estribo ?? '3/8"'} @ ${n1(z.s_estribo ?? t?.s_prov)} cm`;
        }).join("; ")}) y mallas del alma ({r.cuantias.filas.map((f) => `${f.panel}: ${f.cortinas ?? 2} × Ø${f.d_h} @ ${n1(f.s_h)} cm`).join("; ")}).</Pie>
      </figure>
    </>
  );
}

/** Un caso de compresión de borde: números y figura con la distribución de deformaciones. */
function CasoMemoria({ pl, i, r, k, eta, fc, n }: { pl: PlanoBorde; i: number; r: ResultadoMuro; k: number; eta: number; fc: number; n: number }) {
  const c = pl.critico;
  const kTxt = k !== 1 ? `(${k})\\,` : "";
  const mv = c.V ? (100 * Math.abs(c.M)) / (4 * Math.abs(c.V)) : null;
  return (
    <div>
      <H3>4.{i + 1}. Caso {i + 1}: {NOMBRE_CASO_BORDE[pl.theta]?.toLowerCase() ?? `θ = ${pl.theta}°`}</H3>
      <P>Combinación crítica {c.combo} (extremo {extremo(c.ubicacion)}): Pu = {n2(c.P)} tonf, Mu = {n2(c.M)} tonf·m{c.V !== undefined ? `, Vu = ${n2(c.V)} tonf` : ""}; εs = {c.es.toFixed(4)} en la barra más traccionada.</P>
      <Ec f={`c_{\\text{lím}} = \\frac{${n1(pl.lm)}}{600\\,${kTxt}(${eta.toFixed(4)})} = ${n2(pl.c_lim)}\\ \\text{cm} \\qquad c = ${n2(c.c)}\\ \\text{cm} ${c.c >= pl.c_lim ? "\\ge" : "<"} c_{\\text{lím}} \\;\\Rightarrow\\; \\text{${pl.requiere ? "requiere borde" : "no requiere borde"}}`} />
      {pl.requiere && <Ec f={`l_c = \\max(${n2(c.c)} - 0.1 \\cdot ${n1(pl.lm)},\\ ${n2(c.c)}/2) = \\max(${n2(pl.c_menos_01lw)},\\ ${n2(pl.c_medio)}) = ${n2(pl.l_conf_exacto)} \\to ${n1(pl.l_conf)}\\ \\text{cm}`} />}
      {pl.requiere && pl.h_conf !== undefined && <Ec f={`h_{conf} = \\max\\!\\left(${n2(pl.lm / 100)},\\ ${mv !== null ? n2(mv / 100) : "\\text{—}"}\\right) = ${n2(pl.h_conf / 100)}\\ \\text{m}`} />}
      <Ec f={`\\sigma_{\\text{máx}} = ${n2(pl.sigma_max ?? c.sigma)}\\ \\text{kgf/cm}^2 \\;${(pl.sigma_max ?? c.sigma) >= 0.2 * fc ? "\\ge" : "<"}\\; 0.2 f'_c = ${n1(pl.sigma_lim)}\\ \\text{kgf/cm}^2`} />
      <figure className="my-3">
        <Fig w={600} h={420}><CasoBorde r={r} pl={pl} w={600} h={420} p={PM} /></Fig>
        <Pie n={n}>{NOMBRE_CASO_BORDE[pl.theta]} (θ = {pl.theta}°): eje neutro EN, c límite y distribución lineal de deformaciones con εcu = 0.003 en la fibra extrema comprimida.</Pie>
      </figure>
    </div>
  );
}

/** Desarrollo de la combinación de corte que gobierna: intersección con la curva nominal y amplificación. */
function DesarrolloCorte({ r, eje, f, phiV, phiVn, ampMin, R, n, T }: { r: ResultadoMuro; eje: string; f: FilaCorte; phiV: number; phiVn: number; ampMin: number; R: number; n: number; T: (t: string) => string }) {
  const it = f.interseccion;
  return (
    <>
      <P>Combinación que gobierna: <b>{f.combo}</b> (extremo {extremo(f.ubicacion)}), Pu = {n2(f.P)} tonf, Vua = {n2(f.Vua)} tonf, Mua = {n2(f.Mua)} tonf·m.</P>
      {it && (
        <>
          <TablaMem titulo={T("Intersección nominal a carga axial constante")} cab={["Extremo", "Pn (tonf)", "Mn (tonf·m)"]} der={[1, 2]}
                    filas={[["1", n3(it.P1), n3(it.M1)], ["2", n3(it.P2), n3(it.M2)]]} />
          <Ec f={`\\alpha_P = \\frac{P_u - P_{n1}}{P_{n2} - P_{n1}} = \\frac{${n3(f.P)} - ${n3(it.P1)}}{${n3(it.P2)} - ${n3(it.P1)}} = ${it.alfa.toFixed(4)}`} />
          <Ec f={`M_n = M_{n1} + \\alpha_P(M_{n2} - M_{n1}) = ${n3(it.M1)} + ${it.alfa.toFixed(4)}\\,(${n3(it.M2)} - ${n3(it.M1)}) = ${n3(it.M)}\\ \\text{tonf·m}`} />
        </>
      )}
      {f.Mn !== null && <Ec f={`\\chi = \\frac{${n2(f.Mn)}}{${n2(Math.abs(f.Mua))}} = ${n2(f.chi)} \\qquad \\text{factor} = \\min(\\max(${n2(f.chi)},\\ ${ampMin}),\\ ${R}) = ${n2(f.factor)}${f.Mpr ? `\\qquad M_{pr}\\,(1.25 f_y) = ${n2(f.Mpr)}\\ \\text{tonf·m}` : ""}`} />}
      <Ec f={`V_u = ${n2(f.factor)} \\times ${n2(f.Vua)} = ${n2(f.Vu)}\\ \\text{tonf} \\qquad \\frac{D}{C} = \\frac{${n2(f.Vu)}}{${n2(phiVn)}} = ${n3(f.dc)} \\;${f.dc <= 1 ? "\\le" : ">"}\\; 1 \\qquad (\\phi_v = ${phiV.toFixed(2)})`} />
      {f.Mn !== null && (
        <figure className="my-3">
          <Fig w={600} h={360}><GraficoInterseccionCorte r={r} eje={eje} f={f} w={600} h={360} p={PM} /></Fig>
          <Pie n={n}>Intersección de P = Pu con la curva nominal (Mn), momento probable con 1.25 fy (Mpr) y momento del análisis (Mua).</Pie>
        </figure>
      )}
    </>
  );
}

const ANCHO_HOJA = 700;

export function ModalMemoriaMuro() {
  const cerrar = useBeamStore((s) => s.cerrarModal);
  const ms = useMuroStore();
  const { zoom, setZoom, visor, ajustarAncho } = useZoomMemoria(ANCHO_HOJA);
  const [copiado, setCopiado] = useState(false);
  const hoja = useRef<HTMLDivElement>(null);
  const id = ms.muroActivo;
  const r = id ? ms.resultados[id] : undefined;
  if (!id || !r) {
    return (
      <VentanaModal titulo="Memoria de cálculo de muro" ancho={420} onCerrar={cerrar}>
        <p className="px-4 py-6 text-center text-[11px] text-[var(--sb-text-dim)]">Abra un muro (Diseño: Placas, clic en un muro de la planta) y calcúlelo para generar su memoria de cálculo.</p>
      </VentanaModal>
    );
  }
  const [nivel, label] = id.split("|");
  const barra = (
    <div className="flex h-[28px] shrink-0 items-center gap-2 border-y border-[var(--sb-border)] bg-[var(--sb-panel)] px-2 text-[10.5px] text-[var(--sb-text-dim)]">
      <button type="button" title="Exportar a PDF" onClick={() => window.print()}><Save size={13} /></button>
      <button type="button" title="Imprimir" onClick={() => window.print()}><Printer size={13} /></button>
      <button type="button" title={copiado ? "¡Copiado!" : "Copiar texto"} className={copiado ? "text-[var(--sb-ok)]" : ""}
              onClick={() => { if (hoja.current) { void navigator.clipboard.writeText(hoja.current.innerText); setCopiado(true); setTimeout(() => setCopiado(false), 1500); } }}>
        <Copy size={12} />
      </button>
      <span className="text-[var(--sb-text)]">Muro {label} · {nivel}</span>
      {ms.pendiente[id] && <span className="text-[var(--sb-label-orange)]">resultados desactualizados: pulse «Calcular» en el muro</span>}
      {modoBackend() !== "electron" && <span>(diseño de muros: app de escritorio)</span>}
      <div className="flex-1" />
      <ControlesZoom zoom={zoom} setZoom={setZoom} ajustarAncho={ajustarAncho} />
    </div>
  );
  return (
    <VentanaModal titulo={`Memoria de cálculo: Muro ${label} (${nivel})`} ancho={900} alto={660} onCerrar={cerrar} barra={barra} redimensionable>
      <div ref={visor} className="min-h-full w-fit min-w-full bg-[#e5e7eb] p-4 dark:bg-[#2a2f36]">
        <div ref={hoja} className="sb-imprimible mx-auto select-text bg-white px-14 py-12 font-serif text-[13px] leading-[1.45] text-black shadow-md" style={{ zoom, width: ANCHO_HOJA }}>
          <MemoriaMuro r={r} id={id} fuente={ms.fuenteCargas[id]} />
        </div>
      </div>
    </VentanaModal>
  );
}
