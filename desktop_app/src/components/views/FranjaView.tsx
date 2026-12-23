// Panel «Franja»: verificaciones de la franja de losa activa con los gráficos de graficosLosa.tsx (los mismos de la
// memoria): momentos y cortantes a la cara del apoyo, deflexiones y la elevación con su armado. Se abre con doble clic
// en una franja de la planta de losas; necesita un resultado vigente (Diseñar).
import { useBeamStore } from "../../store/useBeamStore";
import { ChevronLeft, ChevronRight, RotateCcw } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { fmt2 } from "../../lib/geometria";
import { resultadoVigente, useLosaStore, type ModoFranja } from "../../store/useLosaStore";
import type { ResultadoFranja, ResultadoLosas, TramoFranja } from "../../types/losaDTO";
import { BotonHerramienta, Separador } from "../ui/MenuDesplegable";
import { GraficoDetalle, type BarraEditable } from "./graficosLosa";
import { Lienzo } from "./graficosMuro";

const GRUPOS: { id: ModoFranja; et: string; desc: string }[] = [
  { id: "armado", et: "DETALLE", desc: "Armado, momentos y cortantes" },
  { id: "tablas", et: "TABLAS", desc: "Flexión, corte y deflexiones" },
];

export const NOMBRE_TRAMO: Record<TramoFranja["tipo"], string> = {
  interior: "interior", extremo_izq: "extremo", extremo_der: "extremo", simple: "simple", volado_izq: "volado", volado_der: "volado",
};
export const NOMBRE_SECCION = { izq: "Apoyo izq.", centro: "Centro", der: "Apoyo der." } as const;
export const n2 = (v: number | null | undefined) => (v !== null && v !== undefined && Number.isFinite(v) ? v.toFixed(2) : "—");

/** Franja activa con el resultado vigente de su nivel. */
export function useFranjaActiva(): { f: ResultadoFranja | null; r: ResultadoLosas | null; nivel: string | null } {
  const st = useLosaStore(useShallow((q) => ({ franjaActiva: q.franjaActiva, niveles: q.niveles, secciones: q.secciones, config: q.config, resultados: q.resultados })));
  const nivel = st.franjaActiva?.nivel ?? null;
  useBeamStore((q) => `${q.config.sistema_x}|${q.config.sistema_y}`);          // el sistema entra en la firma del resultado
  const r = nivel ? resultadoVigente(nivel, st) : null;
  return { f: r?.franjas.find((q) => q.id === st.franjaActiva?.id) ?? null, r, nivel };
}

/** Tabla ajustada a su contenido y centrada, con el título encima, como las de columnas (Th/Td de ColumnaView: no se
 *  importan para no traer three.js a la franja). `izq`: columnas de texto, a la izquierda; los números, a la derecha. */
function Tabla({ titulo, cab, filas, izq = [0] }: { titulo: string; cab: string[]; filas: ReactNode[][]; izq?: number[] }) {
  const lado = (i: number) => (izq.includes(i) ? "text-left" : "text-right");
  return (
    <div className="mx-auto w-max">
      <div className="px-1.5 pb-1 font-semibold">{titulo}</div>
      <table className="border-collapse">
        <thead>
          <tr>{cab.map((c, i) => <th key={i} className={`whitespace-nowrap border-b border-[var(--sb-border-strong)] px-1.5 py-[2px] font-normal text-[var(--sb-text-dim)] ${lado(i)}`}>{c}</th>)}</tr>
        </thead>
        <tbody>
          {filas.map((f, k) => (
            <tr key={k}>{f.map((c, i) => <td key={i} className={`whitespace-nowrap border-b border-[var(--sb-border)] px-1.5 py-[2px] ${lado(i)}`}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const dc = (v: number) => <b className={v > 1 ? "text-[var(--sb-fail)]" : ""}>{v >= 99 ? "—" : v.toFixed(2)}</b>;

/** Al pulsar una barra: los armados posibles, su corte (los dos largos), quitar el bastón y volver al propuesto. */
function MenuArmado({ f, b, x, y, onElegir, onLargos }: {
  f: ResultadoFranja; b: BarraEditable; x: number; y: number; onElegir: (t: string | null | undefined) => void; onLargos: (clave: string, l: [number, number]) => void;
}) {
  const [grupo, indice] = b.clave.split(":") as ["sup" | "inf" | "bast" | "supc", string | undefined];
  const fijo = b.fijo || (grupo === "sup" && f.superior[Number(indice)]?.fijo);
  const quitable = grupo === "bast" || (grupo === "sup" && f.tipo === "maciza");
  const actual = grupo === "sup" && f.tipo === "aligerada" ? f.superior[Number(indice)]?.texto ?? b.texto : b.texto;      // las dos barras del apoyo
  // Corte: largos desde la cara del apoyo (bastón superior) o distancias a las caras del tramo (bastón inferior)
  const tramo = grupo === "bast" ? f.tramos[Number(indice)] : undefined;
  const corte: { clave: string; et: [string, string]; v: [number, number] } | null = b.x0 === undefined || b.corrido ? null
    : grupo === "sup" ? { clave: `sup:${indice}:${b.orden ?? 0}`, et: ["Izq.", "Der."], v: [b.largo_izq ?? 0, b.largo_der ?? 0] }
    : tramo ? { clave: b.clave, et: ["De la cara izq.", "De la cara der."], v: [b.x0 - tramo.a, tramo.b - (b.x1 ?? tramo.b)] } : null;
  const [v, setV] = useState<[string, string]>(corte ? [corte.v[0].toFixed(2), corte.v[1].toFixed(2)] : ["", ""]);
  const aplicar = () => { const n = v.map((q) => parseFloat(q)) as [number, number]; if (corte && n.every(Number.isFinite) && (n[0] !== corte.v[0] || n[1] !== corte.v[1])) onLargos(corte.clave, n); };
  const item = "block w-full whitespace-nowrap px-2 py-[2px] text-left hover:bg-[var(--sb-hover-ui)]";
  return (
    <>
      <div className="absolute inset-0 z-20" onClick={() => onElegir(undefined)} />
      <div className="absolute z-30 max-h-[80%] overflow-auto rounded-[4px] border border-[var(--sb-border-strong)] bg-[var(--sb-bg)] py-[2px] text-[10.5px] shadow-md" style={{ left: x, top: y }}>
        {f.opciones[grupo].map((o) => <button key={o} type="button" className={`${item} ${o === actual ? "font-semibold text-[var(--sb-brand)]" : ""}`} onClick={() => onElegir(o)}>{o}</button>)}
        {quitable && b.texto !== "+" && <button type="button" className={item} onClick={() => onElegir("")}>Sin bastón</button>}
        {corte && (
          <div className="flex items-center gap-1 border-t border-[var(--sb-border)] px-2 py-1">
            {([0, 1] as const).map((k) => (
              <label key={k} className="flex items-center gap-1 text-[var(--sb-text-dim)]">{corte.et[k]}
                <input className="sb-input h-[18px] w-[44px] text-right text-[10.5px]" value={v[k]} onChange={(e) => setV(k === 0 ? [e.target.value, v[1]] : [v[0], e.target.value])}
                       onKeyDown={(e) => { if (e.key === "Enter") aplicar(); }} onBlur={aplicar} />
              </label>
            ))}
            <span className="text-[var(--sb-text-dim)]">m</span>
          </div>
        )}
        {fijo && <button type="button" className={`${item} border-t border-[var(--sb-border)] text-[var(--sb-text-dim)]`} onClick={() => onElegir(null)}>Propuesto</button>}
      </div>
    </>
  );
}

export function FranjaView() {
  const { f, r, nivel } = useFranjaActiva();
  const modo = useLosaStore((s) => s.modoFranja);
  const setModo = useLosaStore((s) => s.setModoFranja);
  const fijarArmado = useLosaStore((s) => s.fijarArmado);
  const fijarLargo = useLosaStore((s) => s.fijarLargo);
  const caja = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ b: BarraEditable; x: number; y: number } | null>(null);
  const abrirMenu = (b: BarraEditable, e: { clientX: number; clientY: number }) => {
    const r = caja.current?.getBoundingClientRect();
    if (r) setMenu({ b, x: Math.min(e.clientX - r.left, r.width - 230), y: Math.min(e.clientY - r.top + 6, r.height - 190) });
  };
  if (!f) return <div className="flex h-full items-center justify-center text-[11px] text-[var(--sb-text-dim)]">Diseñe las losas del nivel y haga doble clic en una franja.</div>;
  // Ensanche, su largo, ladrillos y ϕVc final solo si algún extremo de la franja lo lleva: si no, serían columnas de «—»
  const conEnsanche = f.tramos.some((t) => Object.values(t.corte).some((q) => q && q.ensanche !== "sin"));
  return (
    <div ref={caja} className="relative h-full w-full">
      {/* Con aire a los lados, como el detallado de vigas: el ancho no pasa de una proporción del alto */}
      {modo === "armado" && (
        <div className="mx-auto h-full max-w-full" style={{ aspectRatio: "2" }}>
          <Lienzo>{(w, h) => <GraficoDetalle f={f} w={w} h={h} temperatura={r?.temperatura?.texto} onBarra={abrirMenu} />}</Lienzo>
        </div>
      )}
      {menu && modo === "armado" && (
        <MenuArmado key={`${menu.b.clave}${menu.b.orden ?? ""}`} f={f} {...menu}
                    onElegir={(t) => { setMenu(null); if (t !== undefined && nivel) void fijarArmado(nivel, f.id, menu.b.clave, t); }}
                    onLargos={(clave, l) => {
                      setMenu(null);
                      if (!nivel) return;
                      // La que cruza un tramo corto: su largo derecho es el del apoyo donde termina
                      const fin = menu.b.apoyo_fin, g = menu.b.orden ?? 0;
                      if (fin === undefined || !clave.startsWith("sup:")) { void fijarLargo(nivel, f.id, clave, l); return; }
                      void fijarLargo(nivel, f.id, clave, [l[0], null]).then(() => fijarLargo(nivel, f.id, `sup:${fin}:${g}`, [null, l[1]]));
                    }} />
      )}
      {modo === "tablas" && (
        <div className="sb-scroll flex h-full flex-col gap-3 overflow-auto px-2 pb-8 pt-1.5 text-[10.5px]">
        <Tabla titulo="Flexión" izq={[0, 1, 7]} cab={["Tramo", "Sección", "Mu (tonf·m)", "As calc", "As mín", "As máx", "As req", "Acero", "As col (cm²)", "ϕMn", "D/C"]}
               filas={f.tramos.flatMap((t) => (["izq", "centro", "der"] as const).filter((k) => t.flexion[k]).map((k) => {
                 const q = t.flexion[k]!;
                 return [`${t.k + 1} · ${NOMBRE_TRAMO[t.tipo]}`, NOMBRE_SECCION[k], n2(q.mu), n2(q.as_calc), n2(q.as_min), n2(q.as_max), n2(q.as_req), q.barras, n2(q.as_col), n2(q.phi_mn), dc(q.dc)];
               }))} />
        <Tabla titulo="Corte" izq={conEnsanche ? [0, 1, 4] : [0, 1]} cab={["Tramo", "Extremo", "Vu (tonf)", "ϕVc", ...(conEnsanche ? ["Ensanche", "Largo (m)", "Ladrillos", "ϕVc final"] : []), "D/C"]}
               filas={f.tramos.flatMap((t) => (["izq", "der"] as const).filter((k) => t.corte[k]).map((k) => {
                 const q = t.corte[k]!;
                 const ensanche = conEnsanche ? [q.ensanche === "sin" ? "—" : q.ensanche, q.largo ? n2(q.largo) : "—", q.largo ? q.ladrillos : "—", n2(q.phi_vc_final)] : [];
                 return [`${t.k + 1} · ${NOMBRE_TRAMO[t.tipo]}`, k === "izq" ? "Izquierdo" : "Derecho", n2(q.vu), n2(q.phi_vc), ...ensanche, dc(q.dc)];
               }))} />
        <Tabla titulo="Deflexión" cab={["Tramo", "Ln (m)", "Ma", "Mb", "Ms (tonf·m)", "Ie (cm⁴)", "Δi CM", "Δi CM+CV", "Δi CV", `L/${f.tramos[0]?.deflexion.denominador_cv ?? 360}`, "λΔ", "Δ dif. + Δi CV (mm)", "Límite", "D/C", "h ≥ (m)"]}
               filas={f.tramos.map((t) => {
                 const d = t.deflexion, e = d.etapas.cmcv;
                 return [`${t.k + 1} · ${NOMBRE_TRAMO[t.tipo]}`, n2(t.ln), n2(e.m[0]), n2(e.m[1]), n2(e.m[2]), e.ie_prom, n2(d.inmediata_cm), n2(d.inmediata_cmcv), n2(d.inmediata_cv), n2(d.limite_cv),
                   n2(d.lambda), n2(d.total), d.limite_total === null ? "—" : `L/${d.denominador_total} = ${n2(d.limite_total)}`, dc(d.dc), `${n2(d.h_min)} (L/${d.relacion_h})`];
               })} />
        </div>
      )}
      {/* Botonera de vistas, como en muros y zapatas */}
      <div className="absolute bottom-1 right-1.5 z-10 flex items-center gap-[2px] rounded-[4px] border border-[var(--sb-border)] bg-[var(--sb-bg)] p-[2px] text-[9px] shadow-sm">
        {GRUPOS.map((g) => (
          <button key={g.id} type="button" title={g.desc} onClick={() => setModo(g.id)}
                  className={`rounded-[2px] px-1.5 py-[2px] font-semibold tracking-tight transition-colors ${modo === g.id ? "bg-[var(--sb-brand)] text-white" : "text-[var(--sb-text-dim)] hover:bg-[var(--sb-hover-ui)] hover:text-[var(--sb-text)]"}`}>
            {g.et}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Barra inferior: franja activa (con su D/C), anterior / siguiente y volver al propuesto. La memoria va en «pdf» de la
 *  barra superior, como en los demás módulos. */
export function BarraFranja() {
  const { f, r, nivel } = useFranjaActiva();
  const setFranjaActiva = useLosaStore((s) => s.setFranjaActiva);
  const liberarArmado = useLosaStore((s) => s.liberarArmado);
  const editada = useLosaStore((s) => !!(nivel && f && s.niveles[nivel]?.armado?.[f.id]));
  const ids = r?.franjas.map((q) => q.id) ?? [];
  const elegir = (id: string) => { if (nivel) setFranjaActiva({ nivel, id }); };
  const mover = (d: 1 | -1) => { const sig = ids[(ids.indexOf(f?.id ?? "") + d + ids.length) % ids.length]; if (sig) elegir(sig); };
  return (
    <div className="flex min-h-[24px] shrink-0 flex-wrap items-center gap-x-[2px] whitespace-nowrap border-t border-[var(--sb-border)] bg-[var(--sb-panel)] px-1.5 text-[10.5px]">
      <select className="sb-input h-[18px] w-[150px] shrink-0 text-[10.5px]" value={f?.id ?? ""} onChange={(e) => elegir(e.target.value)}>
        {r?.franjas.map((q) => <option key={q.id} value={q.id}>{q.id}   {q.estado === "ok" ? "OK" : "✕"} {q.dc.toFixed(2)}</option>)}
      </select>
      <BotonHerramienta titulo="Franja anterior" onClick={() => mover(-1)}><ChevronLeft size={12} /></BotonHerramienta>
      <BotonHerramienta titulo="Franja siguiente" onClick={() => mover(1)}><ChevronRight size={12} /></BotonHerramienta>
      <Separador />
      <BotonHerramienta titulo="Volver al armado propuesto" onClick={() => { if (nivel && f) void liberarArmado(nivel, f.id); }} deshabilitado={!editada}><RotateCcw size={12} /></BotonHerramienta>
      {f && (
        <span className="ml-1 text-[10px] text-[var(--sb-text-dim)]">
          {nivel} · {f.tipo} · {f.direccion === "X" ? "en X" : "en Y"} · {f.tramos.length} tramo{f.tramos.length === 1 ? "" : "s"} · {fmt2(f.s1 - f.s0)} m · D/C {f.dc.toFixed(2)} · {f.estado === "ok" ? "Cumple" : "No cumple"}
        </span>
      )}
      {f?.fallas[0] && <span className="ml-2 truncate text-[10px] text-[var(--sb-fail)]" title={f.fallas.join("\n")}>{f.fallas[0]}</span>}
    </div>
  );
}
