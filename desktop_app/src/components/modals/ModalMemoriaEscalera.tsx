// Memoria de cálculo de un tramo de escalera: mismo estilo libro que las demás memorias (piezasMemoria.tsx). La figura del
// análisis es el gráfico del panel «Escalera» (graficosEscalera.tsx) con la paleta de la memoria y el detalle es el plano
// de lib/planoEscalera.ts. Orden: datos, metrado, análisis, flexión, acero transversal, corte, deflexiones, anclajes,
// cimiento del arranque, resumen y detalle.
import { useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import { fmt2, formatoCota, seccionTxt } from "../../lib/geometria";
import { geoEscalera, superiorDe } from "../../lib/escalera";
import { planoEscalera, type ContextoEscaleras } from "../../lib/planoEscalera";
import { useBeamStore } from "../../store/useBeamStore";
import { escaleraActiva, resultadoVigente, useEscaleraStore } from "../../store/useEscaleraStore";
import type { ApoyoEscalera, ConfiguracionEscaleras, Escalera, ResultadoEscalera } from "../../types/escaleraDTO";
import { altoAnalisisEscalera, GraficoAnalisisEscalera } from "../views/graficosEscalera";
import { PALETA_ZAPATA_MEMORIA } from "../views/graficosZapata";
import { VistaPlanoMuro } from "../views/VistaPlanoMuro";
import { Ec, Encabezado, Estado, Fig, H2, P, Pie, TablaMem, TablaParametros, texArmado, TexT } from "./piezasMemoria";
import { VentanaModal } from "./VentanaModal";
import { BarraMemoria, useZoomMemoria } from "./VisorMemoria";

const n2 = (v: number | null | undefined) => (v !== null && v !== undefined && Number.isFinite(v) ? v.toFixed(2) : "—");
const n3 = (v: number) => v.toFixed(3);
/** Medida en m: dos decimales, tres si hacen falta (1.20, 1.325). */
const med = (v: number) => (Math.abs(v * 100 - Math.round(v * 100)) > 1e-6 ? v.toFixed(3) : v.toFixed(2));
const ANCHO_HOJA = 700, ANCHO_FIG = 600, ALTO_DETALLE = 520;

/** Apoyo con la notación del plano en todos los casos: «viga .25x.50, con losa de .20», «cimiento corrido de .60, fondo a 1.00». */
const describir = (a: ApoyoEscalera): string =>
  (a.tipo === "cimiento" ? `Cimiento corrido de ${formatoCota(a.b)}, fondo a ${formatoCota(a.h)}`
    : a.tipo === "muro" ? `Muro de albañilería de ${formatoCota(a.b)}`
      : a.tipo === "viga" ? `Viga ${seccionTxt(a.b, a.h)}${a.e > 0 ? `, con losa de ${formatoCota(a.e)}` : a.muro ? ", dentro de un muro" : ""}`
        : a.tipo === "losa" ? `Losa de ${formatoCota(a.h)}`
          : a.tipo === "placa" ? `Placa de ${formatoCota(a.b)}` : `Tabique de ${formatoCota(a.h)} bajo el descanso, aislado de la placa`);
const GRADO = ["simple", "monolítico", "monolítico rígido"];

function MemoriaEscalera({ e, r, cfg, nombres, ctx }: { e: Escalera; r: ResultadoEscalera; cfg: ConfiguracionEscaleras; nombres: Record<string, string>; ctx: ContextoEscaleras }) {
  let fig = 0, tab = 0;
  const gobiernaDesc = r.uniforme?.desc && r.uniforme.desc !== e.id && r.descanso?.malla && !r.descanso.malla.fijo ? nombres[r.uniforme.desc] ?? r.uniforme.desc : null;
  const T = (t: string) => `Tabla ${++tab}. ${t}`;
  const g = r.geometria, a = r.analisis, c = r.cargas, rampa = c.find((q) => q.clave === "rampa") ?? c[0], geo = geoEscalera(e), d = r.deflexion, inf = r.inferior, sup = r.superior, tr = r.transversal;
  const plano = planoEscalera(e, r, cfg, ctx);
  const [x0, y0, x1, y1] = plano.caja;
  const km = Math.min(ANCHO_FIG / (x1 - x0), ALTO_DETALLE / (y1 - y0)), W = (x1 - x0) * km, H = (y1 - y0) * km;
  const mNeg = Math.max(a.Mneg_i, a.Mneg_s);
  const altoAnalisis = altoAnalisisEscalera(e, r, ANCHO_FIG);
  // Con el armado uniforme, el tramo que gobierna el acero inferior (si es otro)
  const gobierna = r.uniforme?.inf && r.uniforme.inf !== e.id && !inf.malla?.fijo ? nombres[r.uniforme.inf] ?? r.uniforme.inf : null;
  const fraccion = (gr: number) => (gr === 2 ? "\\tfrac{1}{2}" : "\\tfrac{1}{3}");
  const capa = (nombre: string, q: typeof inf) => [nombre, n2(q.mu), n2(q.d * 100), n2(q.as_calc), n2(q.as_min), n2(q.as_req), q.malla?.texto ?? "—", n2(q.malla?.as_col), n2(q.phi_mn), n2(q.dc), <Estado key={nombre} ok={q.dc <= 1 + 1e-9} />];
  const superior = superiorDe(e, cfg), junta = e.apoyo_inf.tipo === "junta" || e.apoyo_sup.tipo === "junta";
  const resumen: [string, number][] = [["Flexión, acero inferior", inf.dc], ["Flexión, acero superior", sup.dc], ...(r.descanso_sup ? [["Flexión, superior del descanso", r.descanso_sup.dc] as [string, number]] : []), ...(r.descanso ? [["Flexión, descanso", r.descanso.dc] as [string, number]] : []), ["Acero transversal", tr.dc], ["Corte", r.corte.dc], ...(d ? [["Deflexiones", d.dc] as [string, number]] : []), ...(r.cimiento ? [["Cimiento", r.cimiento.dc] as [string, number]] : [])];
  return (
    <>
      <Encabezado elemento="Escaleras" detalle={[`Escalera ${e.nombre || e.id}`, e.nivel, `t = ${formatoCota(e.t)}`].filter(Boolean).join(" · ")} />

      <H2>1. Datos</H2>
      <TablaParametros titulo={T("Geometría, apoyos y materiales")} filas={[
        ["n", `${e.n}`, "Contrapasos"],
        ["c_p", `${med(g.cp)} m`, "Contrapaso"],
        ["p", `${med(e.p)} m`, "Paso"],
        ["t", `${med(e.t)} m`, "Garganta"],
        ["\\theta", `${g.theta.toFixed(1)}°`, "Inclinación de la rampa"],
        ...(e.L1 > 0 ? [["L_1", `${med(e.L1)} m`, `Descanso inferior de ${med(geo.t1)} m${geo.partido ? `, partido${e.quiebre === "dado" ? ` con dado de ${med(geo.xD - geo.sA)} m` : ""}` : ""}`] as [string, string, string]] : []),
        ...(e.L2 > 0 ? [["L_2", `${med(e.L2)} m`, `Descanso superior de ${med(geo.t2)} m${geo.lp2 ? ", partido" : ""}`] as [string, string, string]] : []),
        ["f'_c", `${cfg.fc} kgf/cm²`, "Resistencia a la compresión del concreto"],
        ["f_y", `${cfg.fy} kgf/cm²`, "Fluencia del acero"],
        ["r", `${cfg.recubrimiento} cm`, "Recubrimiento libre"],
      ]} />
      <P>Apoyo inferior {GRADO[a.grado_i]}: {describir(e.apoyo_inf).toLowerCase()}. Apoyo superior {GRADO[a.grado_s]}: {describir(e.apoyo_sup).toLowerCase()}.</P>

      <H2>2. Metrado de cargas</H2>
      {/* Sin descanso, no hay su peso propio */}
      {(e.L1 > 0 || e.L2 > 0) && <Ec f={`w_{pp} = \\gamma_c\\,t = ${n2(cfg.gamma * (e.L2 > 0 ? geo.t2 : geo.t1))}\\ \\text{tonf/m}^2 \\ \\text{(descanso)}`} />}
      <Ec f={`w_{pp} = \\gamma_c\\left(\\frac{c_p}{2} + \\frac{t}{\\cos\\theta}\\right) = ${n2(rampa.pp)}\\ \\text{tonf/m}^2 \\ \\text{(rampa)}`} ref_={<>Por metro cuadrado en planta{c.some((q) => q.clave.startsWith("partido")) && <>; el descanso partido suma su sobreespesor, <TexT f={"\\gamma_c\\,c_p"} /></>}</>} />
      <TablaMem titulo={T("Cargas por metro de ancho (tonf/m)")} cab={["Carga", ...c.map((q) => q.nombre)]} filas={[
        ["Peso propio", ...c.map((q) => n2(q.pp))],
        ["Piso terminado", ...c.map(() => n2(e.cm))],
        ["CM", ...c.map((q) => n2(q.cm))],
        ["CV", ...c.map((q) => n2(q.cv))],
        [<TexT key="wu" f={(cfg.norma_e060 ?? "nsr10") === "nsr10" ? "w_u = \\max(1.4\\,CM,\\ 1.2\\,CM + 1.6\\,CV)" : "w_u = 1.4\\,CM + 1.7\\,CV"} />, ...c.map((q) => n2(q.wu))],
      ]} />

      <H2>3. Análisis</H2>
      <P>Losa en una dirección, simplemente apoyada entre los ejes de sus apoyos (<TexT f={`L = ${n2(a.L)}\\ \\text{m}`} />), con la carga de cada zona en proyección horizontal ({(cfg.norma_e060 ?? "nsr10") === "nsr10" ? "NSR-10 B.2.4.2" : "E.060 9.2.1"}).{junta ? " El descanso aislado de la placa vuela desde el tabique que lo apoya." : ""}</P>
      <figure className="my-3">
        <Fig w={ANCHO_FIG} h={altoAnalisis}><GraficoAnalisisEscalera e={e} r={r} w={ANCHO_FIG} h={altoAnalisis} p={PALETA_ZAPATA_MEMORIA} /></Fig>
        <Pie n={++fig}>Cargas últimas, momentos y cortantes.</Pie>
      </figure>
      <Ec f={`M^+ = \\alpha\\,M_{\\text{máx}} = ${n2(a.Mpos)}\\ \\text{tonf·m/m} \\qquad \\alpha = ${a.alfa.toFixed(1)}`} ref_={<><TexT f={"\\alpha"} />: 1.0 apoyos simples · 0.9 un apoyo monolítico · 0.8 dos monolíticos rígidos</>} />
      {mNeg > 0 && <Ec f={[a.Mneg_i > 0 ? `M^-_{inf} = ${fraccion(a.grado_i)}\\,M^+ = ${n2(a.Mneg_i)}` : "", a.Mneg_s > 0 ? `M^-_{sup} = ${fraccion(a.grado_s)}\\,M^+ = ${n2(a.Mneg_s)}` : ""].filter(Boolean).join(" \\qquad ") + "\\ \\text{tonf·m/m}"} ref_={<>Apoyo monolítico: <TexT f="M^+/3" />; viga peraltada o placa: <TexT f="M^+/2" />{junta ? "; sobre el tabique, el del voladizo" : ""}</>} />}

      <H2>4. Diseño por flexión</H2>
      <Ec f={"A_s = \\frac{0.85 f'_c b}{f_y}\\left(d - \\sqrt{d^2 - \\frac{2 M_u}{\\phi\\,0.85 f'_c b}}\\right),\\quad \\phi = 0.90"} ref_={(cfg.norma_e060 ?? "nsr10") === "nsr10" ? "NSR-10 C.10.2" : "E.060 10.2"} />
      <Ec f={(cfg.norma_e060 ?? "nsr10") === "nsr10" ? "A_{s,mín} = 0.0018\\,b\\,t \\qquad s \\le 3t,\\ 45\\ \\text{cm}" : "A_{s,mín} = 0.0018\\,b\\,t \\qquad s \\le 3t,\\ 40\\ \\text{cm}"} ref_={(cfg.norma_e060 ?? "nsr10") === "nsr10" ? "NSR-10 C.7.12 y C.10.5.4" : "E.060 9.7.2 y 10.5.4"} />
      <TablaMem titulo={T("Acero longitudinal (b = 1.00 m)")} compacta cab={["Acero", "Mu (tonf·m)", "d (cm)", "As cálc.", "As mín", "As req.", "Armado", "As col.", "ϕMn (tonf·m)", "D/C", ""]}
                filas={[capa("Inferior", inf), capa("Superior", sup), ...(r.descanso_sup ? [capa("Superior del descanso", r.descanso_sup)] : []), ...(r.descanso ? [capa("Inferior del descanso", r.descanso)] : [])]} />
      <P>Áreas en cm²/m. {inf.holgura > 1 ? `El inferior se elige con ${Math.round((inf.holgura - 1) * 100)} % de reserva sobre el As calculado. ` : ""}{gobierna ? `Todos los tramos llevan el mismo armado: gobierna ${gobierna}. ` : ""}{gobiernaDesc ? `El del descanso lo gobierna ${gobiernaDesc}. ` : ""}{r.descanso ? "El inferior del descanso se diseña donde el principal de la rampa ya cruzó a la otra cara. " : ""}El acero superior es corrido{superior === "bastones" && <> en los descansos y, en la rampa, bastones de {n2(r.anclaje.baston)} m desde cada extremo (<TexT f={"\\text{hipotenusa}/3.5"} />)</>}.</P>

      <H2>5. Acero transversal</H2>
      <Ec f={`A_{s,t} = ${tr.repartido ? "\\tfrac{1}{2}\\," : ""}0.0018\\,b\\,t = ${n2(tr.as_req)}\\ \\text{cm}^2/\\text{m} \\;\\Rightarrow\\; ${texArmado(tr.malla?.texto)} \\quad (A_s = ${n2(tr.malla?.as_col)}\\ \\text{cm}^2/\\text{m}) \\qquad s \\le ${n2(tr.s_max)}\\ \\text{m}`} ref_={`E.060 9.7.2 y 9.7.3 · ${tr.repartido ? "repartido entre las dos capas" : "en cada capa"}, con la separación del principal`} />

      <H2>6. Verificación por corte</H2>
      <Ec f={`\\phi V_c = \\phi\\,0.53\\sqrt{f'_c}\\,b\\,d,\\qquad \\phi = ${(cfg.norma_e060 ?? "nsr10") === "nsr10" ? "0.75" : "0.85"}`} ref_={<>{(cfg.norma_e060 ?? "nsr10") === "nsr10" ? "NSR-10 C.11.2.1.1 / C.9.3.2.3" : "E.060 11.3.1.1"} · sección a d de la cara; en la rampa, <TexT f={"V_u\\cos\\theta"} /></>} />
      <TablaMem titulo={T("Corte a d de la cara de cada apoyo")} cab={["Apoyo", "d (cm)", "Vu (tonf)", "ϕVc (tonf)", "D/C", ""]} filas={([["Inferior", r.corte.inf], ["Superior", r.corte.sup]] as const).map(([nombre, s]) =>
        [nombre, n2((s.d ?? r.corte.d) * 100), n2(s.vu), n2(s.phi_vc ?? r.corte.phi_vc), n2(s.dc), <Estado key={nombre} ok={s.dc <= 1 + 1e-9} />])} />

      <H2>7. Garganta y deflexiones</H2>
      <Ec f={`t = ${n2(r.peralte.t)}\\ \\text{m} \\;${r.peralte.cumple ? "\\ge" : "<"}\\; \\frac{L_n}{${r.peralte.relacion}} = ${n3(r.peralte.t_min)}\\ \\text{m}`} />
      {d && <>
        <Ec f={`I_e = \\left(\\frac{M_{cr}}{M_a}\\right)^3 I_g + \\left[1 - \\left(\\frac{M_{cr}}{M_a}\\right)^3\\right] I_{cr}`} />
        <Ec f={`M_{cr} = ${n2(d.mcr)}\\ \\text{tonf·m} \\qquad I_g = ${d.ig.toFixed(0)}\\ \\text{cm}^4 \\qquad I_{cr} = ${d.icr.toFixed(0)}\\ \\text{cm}^4`} ref_="E.060 9.6.2.3 y 9.6.2.4" />
        <TablaMem titulo={T("Deflexiones")} cab={["Deflexión", "Valor (mm)", "Límite (mm)", ""]} filas={[
          ["Inmediata por CM", n2(d.inmediata_cm), "—", ""],
          ["Inmediata por CV", n2(d.inmediata_cv), <TexT key="lv" f={`L/${d.denominador_cv} = ${n2(d.limite_cv)}`} />, <Estado key="v" ok={d.inmediata_cv <= d.limite_cv} />],
          [<>Diferida más la inmediata por CV, <TexT f={`\\lambda_\\Delta = ${n2(d.lambda)}`} /></>, n2(d.total), <TexT key="lt" f={`L/${d.denominador_total} = ${n2(d.limite_total)}`} />, <Estado key="t" ok={d.total <= d.limite_total} />],
        ]} />
        <P>Con los momentos de servicio de diseño, 30 % de la carga viva sostenida y sin elementos que puedan dañarse ({(cfg.norma_e060 ?? "nsr10") === "nsr10" ? "NSR-10 Tabla C.9.5(b)" : "E.060 Tabla 9.2"}).</P>
      </>}

      <H2>8. Anclajes</H2>
      <P>Donde el quiebre deja la cara en tracción hacia adentro, las barras se cruzan: cada una sigue recta hasta la otra cara y se ancla.</P>
      <TablaMem titulo={T("Longitud de anclaje")} cab={["Acero", "Ø", <TexT key="ld" f="l_d" despues=" (m)" />, "Anclaje (m)", "Cabe (m)"]} filas={[
        ["Inferior", `Ø${inf.malla?.d ?? "—"}`, n2(r.anclaje.ld_inf), n2(r.anclaje.inf), n2(r.anclaje.disponible_sup)],
        ["Superior", `Ø${sup.malla?.d ?? "—"}`, n2(r.anclaje.ld_sup), n2(r.anclaje.sup), n2(r.anclaje.disponible_inf)],
      ]} />
      {r.anclaje.pata !== undefined && <P>En el arranque las dos capas bajan {n2(r.anclaje.pata)} m bajo el piso; la inferior dobla a {n2(r.anclaje.doblez)} m y le quedan {n2(Math.min(r.anclaje.pata, r.anclaje.munon ?? r.anclaje.pata) - (r.anclaje.doblez ?? 0))} m en el muñón.</P>}

      {r.cimiento && <>
        <H2>9. Cimiento del arranque</H2>
        <Ec f={`\\sigma = \\frac{R + W}{b} = ${n2(r.cimiento.sigma * 10)}\\ \\text{tonf/m}^2 = ${n2(r.cimiento.sigma)}\\ \\text{kgf/cm}^2 \\;${r.cimiento.dc <= 1 ? "\\le" : ">"}\\; q_{\\text{adm}} = ${n2(r.cimiento.qadm)}\\ \\text{kgf/cm}^2`} ref_={<><TexT f="R" />: reacción con CM + CV; <TexT f="W" />: peso del cimiento, el muñón y el relleno, por metro</>} />
      </>}

      <H2>{r.cimiento ? 10 : 9}. Resumen</H2>
      <TablaMem cab={["Verificación", "D/C", "Estado"]} filas={resumen.map(([n, v]) => [n, n2(Math.min(v, 99)), <Estado key={n} ok={v <= 1 + 1e-9} />])} />
      {r.fallas.map((f) => <P key={f}>{f}</P>)}

      <H2>{r.cimiento ? 11 : 10}. Detalle</H2>
      <figure className="my-3">
        <Fig w={W} h={H}><VistaPlanoMuro plano={plano} X={(xc) => (xc / 100 - x0) * km} Y={(yc) => H - (yc / 100 - y0) * km} k={km / 100} /></Fig>
        <Pie n={++fig}>Armado de {e.nombre || e.id}.</Pie>
      </figure>
    </>
  );
}

export function ModalMemoriaEscalera() {
  const cerrar = useBeamStore((s) => s.cerrarModal);
  const st = useEscaleraStore(useShallow((q) => ({ escaleras: q.escaleras, config: q.config, resultado: q.resultado, firma: q.firma, activa: q.activa, setActiva: q.setActiva })));
  const { e, r } = escaleraActiva(st);
  const res = resultadoVigente(st)?.escaleras ?? {};
  const zm = useZoomMemoria(ANCHO_HOJA), { zoom, visor } = zm;
  const hoja = useRef<HTMLDivElement>(null);
  if (!e || !r || r.error) {
    return (
      <VentanaModal titulo="Memoria de cálculo" ancho={420} onCerrar={cerrar}>
        <p className="px-4 py-6 text-center text-[11px] text-[var(--sb-text-dim)]">{r?.error ?? "Defina un tramo en «Diseño: Escaleras»."}</p>
      </VentanaModal>
    );
  }
  const barra = (
    <BarraMemoria hoja={hoja} nombre={`Escalera ${e.nombre || e.id}`} zoom={zm}>
      <select className="sb-input h-[19px] text-[10.5px]" title="Tramo de la memoria" value={e.id} onChange={(ev) => st.setActiva(ev.target.value)}>
        {st.escaleras.filter((q) => res[q.id] && !res[q.id].error).map((q) => <option key={q.id} value={q.id}>{q.nombre || q.id} · D/C {fmt2(Math.min(res[q.id].dc, 9.99))}{res[q.id].cumple ? "" : " ✕"}</option>)}
      </select>
    </BarraMemoria>
  );
  return (
    <VentanaModal titulo="Memoria de cálculo" ancho={900} alto={660} onCerrar={cerrar} barra={barra} redimensionable>
      <div ref={visor} className="min-h-full w-fit min-w-full bg-[#e5e7eb] p-4 dark:bg-[#2a2f36]">
        <div ref={hoja} className="sb-imprimible mx-auto select-text bg-white px-14 py-12 font-serif text-[13px] leading-[1.45] text-black shadow-md" style={{ zoom, width: ANCHO_HOJA }}>
          <MemoriaEscalera e={e} r={r} cfg={st.config} nombres={Object.fromEntries(st.escaleras.map((q) => [q.id, q.nombre || q.id]))} ctx={{ escaleras: st.escaleras, resultados: res }} />
        </div>
      </div>
    </VentanaModal>
  );
}
