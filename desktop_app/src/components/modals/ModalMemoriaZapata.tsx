// Memoria de cálculo de una zapata: mismo estilo libro que las memorias de vigas, columnas y muros (serif, KaTeX, tablas
// con filetes negros y figuras en blanco y negro). Las figuras son los gráficos del panel «Zapata» (graficosZapata.tsx)
// con la paleta de la memoria, y el detalle es el plano de lib/planoZapata.ts. Simplificada: datos, cargas, presiones,
// asentamiento, punzonamiento, corte, flexión, desarrollo y detalle, cada verificación con su cláusula.
import { Copy, Printer, Save } from "lucide-react";
import { useRef, useState } from "react";
import { fmt2 } from "../../lib/geometria";
import { planoZapata } from "../../lib/planoZapata";
import { useBeamStore } from "../../store/useBeamStore";
import { NOMBRE_TIPO_ZAPATA, useCimentacionStore } from "../../store/useCimentacionStore";
import type { ResultadoZapata } from "../../types/cimentacionDTO";
import { GraficoCorte, GraficoFlexion, GraficoPresion, GraficoPunzonamiento, PALETA_ZAPATA_MEMORIA as PZ, type GeoZapata } from "../views/graficosZapata";
import { VistaPlanoMuro } from "../views/VistaPlanoMuro";
import { useZapataActiva } from "../views/ZapataView";
import { Ec, Estado, Fig, H2, H3, P, Pie, TablaMem } from "./ModalMemoriaMuro";
import { VentanaModal } from "./VentanaModal";
import { ControlesZoom, useZoomMemoria } from "./VisorMemoria";

const n1 = (v: number) => v.toFixed(1);
const n2 = (v: number | null | undefined) => (v !== null && v !== undefined && Number.isFinite(v) ? v.toFixed(2) : "—");
const etiqueta = (id: string) => id.replace(/^[^-]*-/, "");
const ANCHO_HOJA = 700;

function MemoriaZapata({ r, g, elementos }: { r: ResultadoZapata; g: GeoZapata; elementos: { id: string; etiqueta: string; piezas: [number, number][][] }[] }) {
  const cim = useCimentacionStore();
  const z = cim.zapatas.find((q) => q.id === r.id)!;
  const c = cim.config, ks = c.ks ?? cim.resultado?.ks ?? 0;
  const fc = c.fc, fy = c.fy;
  let fig = 0, tab = 0;
  const T = (t: string) => `Tabla ${++tab}. ${t}`;
  const cargas = r.cargas;
  const filasCargas = (tipo: "servicio" | "ultima") => (cargas?.combos ?? []).filter((q) => q.tipo === tipo).flatMap((q) =>
    (cargas?.elementos ?? []).map((e) => { const v = q.valores[e]; return [q.nombre, etiqueta(e), n2(v[0]), n2(v[1]), n2(v[2])]; }));
  const pz = Object.entries(r.punzonamiento);
  const plano = planoZapata({ z, r, elementos, hr: c.hr, rec: c.recubrimiento });
  const [x0, y0, x1, y1] = plano.caja;
  const W = 600, km = W / (x1 - x0), H = (y1 - y0) * km;
  return (
    <>
      <h1 className="text-center text-[22px]">Memoria de cálculo - Zapata {r.id}</h1>
      <p className="text-center text-[15px]">{NOMBRE_TIPO_ZAPATA[z.tipo]} · {fmt2(r.lx)} × {fmt2(r.ly)} × {fmt2(r.h)} m · NTE E.060</p>

      <H2>1. Datos</H2>
      <TablaMem titulo={T("Datos de la zapata")} cab={["Parámetro", "Valor"]} der={[1]} filas={[
        ["Elementos que apoya", elementos.map((e) => e.etiqueta).join(", ") || "—"],
        ["Dimensiones B × L × h", `${fmt2(r.lx)} × ${fmt2(r.ly)} × ${fmt2(r.h)} m`],
        ["Peralte efectivo d", `${fmt2(r.d)} m`],
        ["Concreto f'c / acero fy", `${fc} / ${fy} kgf/cm²`],
        ["Recubrimiento (contra el suelo)", `${c.recubrimiento} cm`],
        ["Presión admisible qadm", `${fmt2(c.qadm)} kgf/cm²`],
        ["Módulo de balasto ks", `${fmt2(ks)} kgf/cm³${c.ks ? "" : " (Morrison)"}`],
        ["Relleno sobre la zapata hr / γr", `${fmt2(c.hr)} m / ${c.gamma_relleno} tonf/m³`],
        ["Sobrecarga del piso", `${c.sc_piso} tonf/m²`],
      ]} />

      <H2>2. Cargas y combinaciones</H2>
      <P>Fuerzas de cada elemento en la base por caso (ETABS), P con compresión positiva. El peso propio de la zapata y el relleno se suman a CM y la sobrecarga del piso a CV.</P>
      <Ec f={"\\text{Servicio: } CM + CV,\\quad CM + CV \\pm 0.8\\,S"} ref_="E.030 y E.060 15.2.5: sismo de servicio" />
      <Ec f={"\\text{Últimas: } 1.4\\,CM + 1.7\\,CV,\\quad 1.25\\,(CM + CV) \\pm S,\\quad 0.9\\,CM \\pm S"} ref_="E.060 9.2.1 y 9.2.3" />
      <TablaMem titulo={T("Combinaciones de servicio")} cab={["Combinación", "Elemento", "P (tonf)", "Mx (tonf·m)", "My (tonf·m)"]} der={[2, 3, 4]} filas={filasCargas("servicio")} />
      <TablaMem titulo={T("Combinaciones últimas")} cab={["Combinación", "Elemento", "Pu (tonf)", "Mux (tonf·m)", "Muy (tonf·m)"]} der={[2, 3, 4]} filas={filasCargas("ultima")} />

      <H2>3. Presión de contacto</H2>
      <P>Placa gruesa sobre resortes Winkler que solo trabajan a compresión: cada combinación se resuelve aparte y se retiran los resortes en tracción hasta que el contacto no cambie.</P>
      <Ec f={`q_{máx} = ${n2(r.presion.max)}\\ \\text{kgf/cm}^2 \\;${r.presion.dc <= 1 ? "\\le" : ">"}\\; ${n2(r.presion.admisible)}\\ \\text{kgf/cm}^2 \\qquad \\frac{D}{C} = ${n2(r.presion.dc)}`}
          ref_={`${r.presion.combo} · E.060 15.2.4: 1.3·qadm con sismo`} />
      <Ec f={`\\text{Contacto mínimo} = ${(r.contacto.min * 100).toFixed(0)}\\,\\% \\;\\ge\\; ${(r.contacto.requerido * 100).toFixed(0)}\\,\\%`}
          ref_={`${r.contacto.combo} · NCh433 7.2.1: 80 % con sismo; 100 % con CM + CV`} />
      <figure className="my-3">
        <Fig w={600} h={250}><GraficoPresion r={r} g={g} dir="x" clave="servicio" w={600} h={250} p={PZ} /></Fig>
        <Fig w={600} h={250}><GraficoPresion r={r} g={g} dir="y" clave="servicio" w={600} h={250} p={PZ} /></Fig>
        <Pie n={++fig}>Presión de servicio por los ejes del elemento en la combinación que gobierna (kgf/cm²).</Pie>
      </figure>

      <H2>4. Asentamiento</H2>
      <Ec f={`\\delta = \\frac{q}{k_s} \\;\\Rightarrow\\; \\delta_{máx} = ${n2(r.asentamiento.max)}\\ \\text{cm}`} ref_="Asentamiento elástico (Winkler) con CM + CV" />
      {r.asentamiento.distorsion > 0 && <Ec f={`\\beta = \\frac{\\Delta\\delta}{L} = \\frac{1}{${(1 / r.asentamiento.distorsion).toFixed(0)}} \\;${r.asentamiento.dc <= 1 ? "\\le" : ">"}\\; \\frac{1}{500}`} ref_={`Distorsión angular con ${r.asentamiento.con ?? "el elemento vecino"} · E.050`} />}

      <H2>5. Punzonamiento</H2>
      {pz.length ? pz.map(([id, v]) => (
        <div key={id}>
          <H3>{etiqueta(id)}</H3>
          <Ec f={`b_o = ${n2(v.bo)}\\ \\text{m} \\qquad V_u = P_u - q_u\\,A_0 = ${n1(v.Vu)}\\ \\text{tonf} \\qquad \\alpha_s = ${v.alfa_s}`} ref_={`${v.combo} · sección crítica a d/2 de la cara (E.060 11.12.1.2)`} />
          <Ec f={"v_c = \\min\\left[0.53\\left(1 + \\frac{2}{\\beta}\\right),\\ 0.27\\left(\\frac{\\alpha_s d}{b_o} + 2\\right),\\ 1.06\\right]\\sqrt{f'_c}"} ref_="E.060 11.12.2.1" />
          <Ec f={`v_u = \\frac{V_u}{b_o\\,d} + \\frac{\\gamma_v M_u c}{J_c} = ${n2(v.vu)}\\ \\text{kgf/cm}^2 \\qquad \\phi v_c = ${n2(v.phi_vc)}\\ \\text{kgf/cm}^2 \\qquad \\frac{D}{C} = ${n2(v.dc)}`} ref_="E.060 11.12.6: transferencia de momento · φ = 0.85" />
        </div>
      )) : <P>Placa en L o T: el punzonamiento no aplica; gobierna el corte en una dirección.</P>}
      {pz.length > 0 && (
        <figure className="my-3">
          <Fig w={600} h={300}><GraficoPunzonamiento r={r} g={g} w={600} h={300} p={PZ} /></Fig>
          <Pie n={++fig}>Perímetro crítico a d/2 de las caras (área A0 sombreada) y su elevación.</Pie>
        </figure>
      )}

      <H2>6. Corte en una dirección</H2>
      <Ec f={`\\phi V_c = \\phi\\,0.53\\sqrt{f'_c}\\,b\\,d,\\qquad \\phi = 0.85`} ref_="E.060 11.3.1.1 · sección a d de la cara (15.5.2)" />
      <TablaMem titulo={T("Corte en una dirección")} cab={["Dirección", "Combinación", "Vu (tonf)", "φVc (tonf)", "D/C", ""]} der={[2, 3, 4]} filas={(["x", "y"] as const).map((d) => {
        const v = r.corte[d];
        return [d.toUpperCase(), v.combo, n1(v.vu), n1(v.phi_vn), n2(v.dc), <Estado key={d} ok={v.dc <= 1} />];
      })} />
      <figure className="my-3">
        <Fig w={600} h={260}><GraficoCorte r={r} g={g} dir="x" w={600} h={260} p={PZ} /></Fig>
        <Fig w={600} h={260}><GraficoCorte r={r} g={g} dir="y" w={600} h={260} p={PZ} /></Fig>
        <Pie n={++fig}>Presión última, sección a d de la cara y tramo que carga el corte.</Pie>
      </figure>

      <H2>7. Flexión y armado</H2>
      <Ec f={"A_s = \\frac{0.85 f'_c b}{f_y}\\left(d - \\sqrt{d^2 - \\frac{2 M_u}{\\phi\\,0.85 f'_c b}}\\right),\\quad \\phi = 0.90 \\qquad A_{s,mín} = 0.0018\\,b\\,h"} ref_="E.060 15.4.2 (momento en la cara) y 9.7.2 / 10.5.4" />
      {(["x", "y"] as const).map((d) => {
        const f = r.flexion[d];
        return (
          <div key={d}>
            <H3>Dirección {d.toUpperCase()} (b = {fmt2(f.ancho)} m)</H3>
            <Ec f={`M_u = ${n2(f.mu_pos)}\\ \\text{tonf·m} \\qquad A_s = ${n2(f.as_inf)}\\ \\text{cm}^2 \\qquad A_{s,mín} = ${n2(f.as_min)}\\ \\text{cm}^2${f.franja > 1.0001 ? ` \\qquad \\times\\frac{2\\beta}{\\beta + 1} = ${f.franja.toFixed(3)}` : ""}`}
                ref_={`${f.combo_pos}${f.franja > 1.0001 ? " · franja central en la dirección corta (E.060 15.4.4)" : ""}`} />
            <Ec f={`\\text{Armado inferior: } ${(f.armado_inf ?? "—").replace(/"/g, "''")} \\;\\Rightarrow\\; A_s = ${n2(f.as_col_inf)}\\ \\text{cm}^2`} />
            {f.armado_sup
              ? <Ec f={`M_u^- = ${n2(f.mu_neg)}\\ \\text{tonf·m} > \\phi M_n = ${n2(f.phi_mn_simple)}\\ \\text{tonf·m} \\;\\Rightarrow\\; \\text{malla superior } ${f.armado_sup.replace(/"/g, "''")}`} ref_="E.060 22.5.1 (concreto simple) y 10.5.3" />
              : f.mu_neg < 0 && <Ec f={`M_u^- = ${n2(f.mu_neg)}\\ \\text{tonf·m} \\le \\phi M_n = 0.65 \\cdot 1.33\\sqrt{f'_c}\\,S = ${n2(f.phi_mn_simple)}\\ \\text{tonf·m}`} ref_="E.060 22.5.1: sin malla superior" />}
          </div>
        );
      })}
      <figure className="my-3">
        <Fig w={600} h={250}><GraficoFlexion r={r} g={g} dir="x" w={600} h={250} p={PZ} /></Fig>
        <Fig w={600} h={250}><GraficoFlexion r={r} g={g} dir="y" w={600} h={250} p={PZ} /></Fig>
        <Pie n={++fig}>Momentos de diseño a lo ancho de la zapata (envolvente de últimas) y Mu en la cara.</Pie>
      </figure>

      <H2>8. Longitud de desarrollo</H2>
      <TablaMem titulo={T("Anclaje de la parrilla desde la cara")} cab={["Dirección", "ld (m)", "Disponible (m)", "Extremo"]} der={[1, 2]} filas={(["x", "y"] as const).map((d) => {
        const f = r.flexion[d];
        return [d.toUpperCase(), n2(f.ld), n2(f.ld_disponible), f.gancho ? "Gancho estándar" : "Recto"];
      })} />
      <P>ld según E.060 12.2.2 con el diámetro de la parrilla; si no alcanza desde la cara hasta el borde (menos el recubrimiento), la barra termina en gancho estándar (12.5).</P>

      <H2>9. Detalle</H2>
      <figure className="my-3">
        <Fig w={W} h={H}><VistaPlanoMuro plano={plano} X={(xc) => (xc / 100 - x0) * km} Y={(yc) => H - (yc / 100 - y0) * km} k={km / 100} tinta="#000" /></Fig>
        <Pie n={++fig}>Planta con el armado total y corte A-A.</Pie>
      </figure>
      <p className="mt-4 text-center text-[12.5px]">Resultado: <Estado ok={r.estado === "ok"} /> · D/C máximo {n2(r.dc)}</p>
      {r.fallas.map((f) => <P key={f}>{f}</P>)}
    </>
  );
}

export function ModalMemoriaZapata() {
  const cerrar = useBeamStore((s) => s.cerrarModal);
  const { z, r, geo, elementos } = useZapataActiva();
  // Otras zapatas calculadas, para cambiar de memoria (de mayor a menor D/C)
  const zapatas = useCimentacionStore((c) => c.zapatas);
  const resultados = useCimentacionStore((c) => c.resultado?.zapatas);
  const setZapataActiva = useCimentacionStore((c) => c.setZapataActiva);
  const lista = zapatas.filter((q) => resultados?.[q.id]).sort((a, b) => resultados![b.id].dc - resultados![a.id].dc);
  const { zoom, setZoom, visor, ajustarAncho } = useZoomMemoria(ANCHO_HOJA);
  const [copiado, setCopiado] = useState(false);
  const hoja = useRef<HTMLDivElement>(null);
  if (!z || !r || !geo) {
    return (
      <VentanaModal titulo="Memoria de cálculo de zapata" ancho={420} onCerrar={cerrar}>
        <p className="px-4 py-6 text-center text-[11px] text-[var(--sb-text-dim)]">Verifique la cimentación y abra una zapata (doble clic en la planta de la base).</p>
      </VentanaModal>
    );
  }
  const barra = (
    <div className="flex h-[28px] shrink-0 items-center gap-2 border-y border-[var(--sb-border)] bg-[var(--sb-panel)] px-2 text-[10.5px] text-[var(--sb-text-dim)]">
      <button type="button" title="Exportar a PDF" onClick={() => window.print()}><Save size={13} /></button>
      <button type="button" title="Imprimir" onClick={() => window.print()}><Printer size={13} /></button>
      <button type="button" title={copiado ? "¡Copiado!" : "Copiar texto"} className={copiado ? "text-[var(--sb-ok)]" : ""}
              onClick={() => { if (hoja.current) { void navigator.clipboard.writeText(hoja.current.innerText); setCopiado(true); setTimeout(() => setCopiado(false), 1500); } }}>
        <Copy size={12} />
      </button>
      <select className="sb-input h-[19px] text-[10.5px]" title="Zapata de la memoria" value={z.id} onChange={(e) => setZapataActiva(e.target.value)}>
        {lista.map((q) => <option key={q.id} value={q.id}>{q.id} · D/C {fmt2(resultados![q.id].dc)}{resultados![q.id].estado === "ok" ? "" : " ✕"}</option>)}
      </select>
      <div className="flex-1" />
      <ControlesZoom zoom={zoom} setZoom={setZoom} ajustarAncho={ajustarAncho} />
    </div>
  );
  return (
    <VentanaModal titulo={`Memoria de cálculo: Zapata ${z.id}`} ancho={900} alto={660} onCerrar={cerrar} barra={barra} redimensionable>
      <div ref={visor} className="min-h-full w-fit min-w-full bg-[#e5e7eb] p-4 dark:bg-[#2a2f36]">
        <div ref={hoja} className="sb-imprimible mx-auto select-text bg-white px-14 py-12 font-serif text-[13px] leading-[1.45] text-black shadow-md" style={{ zoom, width: ANCHO_HOJA }}>
          <MemoriaZapata r={r} g={geo} elementos={elementos} />
        </div>
      </div>
    </VentanaModal>
  );
}
