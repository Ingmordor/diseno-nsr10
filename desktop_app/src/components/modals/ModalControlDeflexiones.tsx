// Memoria «Control de deflexiones en vigas» (NTE E.060 9.6): procedimiento con los materiales del proyecto y, si hay una
// viga diseñada, el cálculo de cada uno de sus tramos.

import { useMemo, useRef } from "react";
import { nombreCasoDeflexion, recalcularCapacidad, seccionesDePayload, verificarDeflexionViga } from "../../engine/capacidad";
import { useBeamStore, vigaDe } from "../../store/useBeamStore";
import { FiguraSeccionFisurada, FiguraTramoContinuo } from "./FigurasMemoria";
import { Ec, Encabezado, Estado, H2, H3, P, TablaMem, Tex } from "./piezasMemoria";
import { VentanaModal } from "./VentanaModal";
import { BarraMemoria, useZoomMemoria } from "./VisorMemoria";

const TH = "px-3 font-semibold", ANCHO_HOJA = 700;

/** Cabecera de los momentos de servicio y las inercias efectivas de cada tramo. */
const CAB_INERCIAS = (
  <>
    <tr><th className={TH} /><th className={TH} />
      <th colSpan={4} className={`${TH} pt-1 text-center`}>Momentos (tonf·m)</th><th colSpan={4} className={`${TH} pt-1 text-center`}>Inercia efectiva (cm⁴)</th></tr>
    <tr>{["Tramo", "Ln (m)", "Ma", "Ms", "Mb", "Mcr", "Ie₁", "Ie₃", "Ie₂", "Ie"].map((c, i) =>
      <th key={c} className={`${TH} pb-1 ${i ? "text-center" : "text-left"}`}>{c}</th>)}</tr>
  </>
);

/** Cabecera de las deflexiones de cada tramo frente a su límite de la tabla 9.2. */
const CAB_DEFLEXIONES = (
  <>
    <tr><th className={TH} /><th className={TH} /><th className={TH} />
      <th colSpan={2} className={`${TH} pt-1 text-center`}>Inmediata por CV (mm)</th><th colSpan={2} className={`${TH} pt-1 text-center`}>Diferida + CV (mm)</th><th className={TH} /></tr>
    <tr>{["Tramo", "Caso", "λΔ", "Δ", "Límite", "Δ", "Límite", "Estado"].map((c, i) =>
      <th key={i} className={`${TH} pb-1 ${i > 1 ? "text-center" : "text-left"}`}>{c}</th>)}</tr>
  </>
);

export function ModalControlDeflexiones() {
  const s = useBeamStore();
  const cerrar = s.cerrarModal;
  const id = s.vigaActiva;
  const p = id ? s.disenos[id] : undefined;
  const viga = vigaDe(s.edificio, id);
  const edB = id ? s.ediciones[id] : undefined, edE = id ? s.edicionesEstribos[id] : undefined;
  const sec = p?.detallado ? seccionesDePayload(p)[0] : undefined;
  const fc = sec?.fc ?? 210, fy = sec?.fy ?? 4200, Es = sec?.Es ?? 2e6;
  const Ecc = sec?.Ec || 15000 * Math.sqrt(fc), n = Es / Ecc, fr = 2 * Math.sqrt(fc), fFy = 0.4 + fy / 7000;
  const casos = id ? s.casosDeflexion[id] : undefined;
  const def = useMemo(() => (p?.detallado ? verificarDeflexionViga(p, recalcularCapacidad(p, edB ?? {}, edE ?? {}), casos) : null), [p, edB, edE, casos]);
  const titulo = "Control de deflexiones (E.060)";
  const hoja = useRef<HTMLDivElement>(null);
  const zm = useZoomMemoria(ANCHO_HOJA), { zoom, visor } = zm;
  const barra = (
    <BarraMemoria hoja={hoja} nombre={`Control de deflexiones${viga ? ` ${viga.label}` : ""}`} zoom={zm}>
      <span className="text-[var(--sb-text)]">{titulo}</span>
    </BarraMemoria>
  );
  return (
    <VentanaModal titulo={`Memoria de cálculo: ${titulo}`} ancho={900} alto={660} onCerrar={cerrar} barra={barra} redimensionable>
      <div ref={visor} className="min-h-full w-fit min-w-full bg-[#e5e7eb] p-4 dark:bg-[#2a2f36]">
        <div ref={hoja} className="sb-imprimible mx-auto select-text bg-white px-14 py-12 font-serif text-[13px] leading-[1.45] text-black shadow-md" style={{ zoom, width: ANCHO_HOJA }}>
          <Encabezado elemento="Vigas de concreto armado" detalle="Control de deflexiones" />
          <P>Valores calculados para <Tex f={`f'_c = ${fc}\\ \\text{kgf/cm}^2`} /> y <Tex f={`f_y = ${fy}\\ \\text{kgf/cm}^2`} />.</P>

          <H2>1. Peralte mínimo (E.060 9.6.2.1)</H2>
          <P>No se calculan las deflexiones si la viga no soporta elementos que puedan dañarse y su peralte no es menor que:</P>
          <TablaMem cab={["Elemento", "Simplemente apoyado", "Un extremo continuo", "Ambos extremos continuos", "Voladizo"]} filas={[
            ["Vigas o losas nervadas en una dirección", "L / 16", "L / 18.5", "L / 21", "L / 8"],
            ["Losas macizas en una dirección", "L / 20", "L / 24", "L / 28", "L / 10"],
          ]} />
          {Math.abs(fy - 4200) > 1 && <Ec f={`f_y \\neq 4200:\\quad h_{\\text{mín}} \\times \\left(0.4 + \\frac{f_y}{7000}\\right) = h_{\\text{mín}} \\times ${fFy.toFixed(2)}`} ref_="E.060 Tabla 9.1" />}
          <P>L: luz del tramo, de eje a eje, sin exceder la luz libre más el peralte.</P>

          <H2>2. Deflexión inmediata (E.060 9.6.2.2 a 9.6.2.4)</H2>
          <Ec f={`E_c = ${Math.round(Ecc)}\\ \\text{kgf/cm}^2 \\qquad n = \\frac{E_s}{E_c} = \\frac{${Math.round(Es)}}{${Math.round(Ecc)}} = ${n.toFixed(2)}`} ref_="E.060 8.5.1" />
          <Ec f={`f_r = 2\\sqrt{f'_c} = ${fr.toFixed(2)}\\ \\text{kgf/cm}^2 \\qquad M_{cr} = \\frac{f_r\\,I_g}{y_t}`} />
          <Ec f={"I_e = \\left(\\frac{M_{cr}}{M_a}\\right)^3 I_g + \\left[1 - \\left(\\frac{M_{cr}}{M_a}\\right)^3\\right] I_{cr} \\le I_g"} ref_="E.060 9.6.2.3" />
          <P>M<sub>a</sub>: momento de servicio en la sección para el estado de carga que se evalúa; I<sub>g</sub> = b·h³/12; y<sub>t</sub> = h/2.</P>

          <H3>Inercia de la sección fisurada</H3>
          <P>La profundidad c del eje neutro sale de igualar los momentos estáticos de la sección transformada:</P>
          <Ec f={"\\frac{b\\,c^2}{2} + (2n-1)\\,A'_s\\,(c-d') = n\\,A_s\\,(d-c)"} />
          <Ec f={"I_{cr} = \\frac{b\\,c^3}{3} + (2n-1)\\,A'_s\\,(c-d')^2 + n\\,A_s\\,(d-c)^2"} />
          <FiguraSeccionFisurada n={1} />

          <H3>Tramos continuos (E.060 9.6.2.4)</H3>
          <P>I<sub>e</sub> es el promedio de los valores en los apoyos (I<sub>e1</sub>, I<sub>e2</sub>) y al centro de la luz (I<sub>e3</sub>):</P>
          <Ec f={"\\begin{aligned} \\text{Dos extremos continuos:}\\quad & I_e = \\frac{I_{e1} + I_{e2} + 2\\,I_{e3}}{4} \\\\[4pt] \\text{Un extremo continuo:}\\quad & I_e = \\frac{I_{e1} + 2\\,I_{e3}}{3} \\end{aligned}"} />
          <P>Deflexión al centro de la luz con carga uniforme:</P>
          <Ec f={"\\Delta_i = \\frac{5\\,L^2}{48\\,E_c\\,I_e}\\left[M_s - 0.1\\,(M_a + M_b)\\right]"} />
          <FiguraTramoContinuo n={2} />

          <H2>3. Deflexión diferida (E.060 9.6.2.5)</H2>
          <P>La deflexión inmediata de las cargas sostenidas (CM y la parte permanente de la CV) se multiplica por λ<sub>Δ</sub>:</P>
          <Ec f={"\\Delta_{dif} = \\lambda_\\Delta\\,\\Delta_{i,\\,sost} \\qquad \\lambda_\\Delta = \\frac{\\xi}{1 + 50\\,\\rho'} \\qquad \\rho' = \\frac{A'_s}{b\\,d}"}
              ref_="ρ′ al centro de la luz; en voladizos, en el apoyo" />
          <TablaMem cab={["Duración de la carga sostenida", "ξ"]} filas={[["5 años o más", "2.0"], ["12 meses", "1.4"], ["6 meses", "1.2"], ["3 meses", "1.0"]]} />

          <H2>4. Deflexiones admisibles (E.060 9.6.2.6, Tabla 9.2)</H2>
          <TablaMem cab={["Elemento", "Deflexión considerada", "Límite"]} filas={[
            ["Techos planos sin elementos no estructurales que puedan dañarse", "Inmediata por CV", "L / 180"],
            ["Pisos sin elementos no estructurales que puedan dañarse", "Inmediata por CV", "L / 360"],
            ["Techos o pisos con elementos no estructurales que pueden dañarse", "Diferida + inmediata por CV adicional", "L / 480"],
            ["Techos o pisos con elementos no estructurales que no se dañan", "Diferida + inmediata por CV adicional", "L / 240"],
          ]} />

          {def && viga && p && <>
            <H2>5. Viga {viga.label}</H2>
            <P>Con el acero colocado, ξ = 2.0 y 30 % de la carga viva sostenida.{def.tramos.some((t) => t.estimado) ? " El modelo no trae fuerzas por caso: los momentos de servicio se estiman de Mu (Ma ≈ Mu/1.5; 65 % CM y 35 % CV)." : ""}{def.tramos.some((t) => t.volado) ? " Voladizos: Ie en el empotramiento y Δ en la punta por doble integración de M/(Ec·Ie)." : ""}</P>
            <TablaMem cab={CAB_INERCIAS} filas={def.tramos.map((t) => [
              t.tramo_idx + 1, t.Ln_m.toFixed(2), t.Ma.toFixed(2), t.Ms.toFixed(2), t.Mb.toFixed(2), t.Mcr.toFixed(2),
              Math.round(t.Ie[0]), Math.round(t.Ie[2]), Math.round(t.Ie[1]), Math.round(t.Ie_prom),
            ])} />
            <TablaMem cab={CAB_DEFLEXIONES} izq={[1]} filas={def.tramos.map((t) => [
              t.tramo_idx + 1, nombreCasoDeflexion(t.caso), t.lambda.toFixed(2),
              t.delta_cv_mm.toFixed(1), `${t.lim_inm_mm.toFixed(1)} (L/${t.den_inm})`,
              t.delta_dif_mm.toFixed(1), t.lim_dif_mm !== null ? `${t.lim_dif_mm.toFixed(1)} (L/${t.den_dif})` : "no aplica",
              <Estado ok={t.cumple} />,
            ])} />
          </>}
        </div>
      </div>
    </VentanaModal>
  );
}
