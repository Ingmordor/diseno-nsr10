// Panel «Zapata»: verificaciones de la zapata activa con los gráficos de graficosZapata.tsx (los mismos de la memoria) y
// la vista AUTOCAD, que dibuja el plano de lib/planoZapata.ts primitiva por primitiva (planta con el armado total y el
// corte A-A). Se abre con doble clic en una zapata de la planta de la base; necesita un resultado vigente (Verificar).
import * as d3 from "d3";
import { ChevronLeft, ChevronRight, FileText } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { elementosDeZapata } from "../../lib/cimentacion";
import { fmt2 } from "../../lib/geometria";
import { planoZapata } from "../../lib/planoZapata";
import { extensionZoom, sinAutoscroll } from "../../lib/zoomSeguro";
import { useBeamStore } from "../../store/useBeamStore";
import { resultadoVigente, useCimentacionStore, type ModoZapata, type Zapata } from "../../store/useCimentacionStore";
import type { ResultadoZapata } from "../../types/cimentacionDTO";
import { BotonHerramienta, Separador } from "../ui/MenuDesplegable";
import { useTamano } from "./graficosComunes";
import { Lienzo } from "./graficosMuro";
import { GraficoCorte, GraficoFlexion, GraficoPresion, GraficoPunzonamiento, type GeoZapata } from "./graficosZapata";
import { BotonVistaAutocad, VistaPlanoMuro } from "./VistaPlanoMuro";
import { FONDO_AUTOCAD, setVistaAutocadFiel, tintaAutocad, useVistaAutocadFiel } from "../../lib/estiloAutocad";

const GRUPOS: { id: ModoZapata; et: string; desc: string }[] = [
  { id: "presiones", et: "PRESIONES", desc: "Presión de contacto de servicio y última por los ejes del elemento" },
  { id: "corte", et: "CORTE", desc: "Corte en una dirección a d de la cara (E.060 11.3)" },
  { id: "punzonamiento", et: "PUNZON.", desc: "Punzonamiento a d/2 de la cara (E.060 11.12)" },
  { id: "flexion", et: "FLEXIÓN", desc: "Momentos de diseño a lo ancho y acero (E.060 15.4)" },
  { id: "cad", et: "AUTOCAD", desc: "Plano: planta con el armado total y corte A-A" },
];

/** Zapata activa con su resultado vigente y su geometría local. */
export function useZapataActiva(): { z: Zapata | null; r: ResultadoZapata | null; geo: GeoZapata | null; elementos: ReturnType<typeof elementosDeZapata> } {
  const ed = useBeamStore((s) => s.edificio);
  const offs = useBeamStore((s) => s.offsetsApoyos);
  const cim = useCimentacionStore();
  const z = cim.zapatas.find((q) => q.id === cim.zapataActiva) ?? null;
  const r = z && resultadoVigente(cim) ? cim.resultado?.zapatas[z.id] ?? null : null;
  const elementos = useMemo(() => (ed && z ? elementosDeZapata(ed, offs, z) : []), [ed, offs, z]);
  const geo = useMemo<GeoZapata | null>(() => (z ? {
    Lx: z.x1 - z.x0, Ly: z.y1 - z.y0, h: z.espesor, x0: z.x0, y0: z.y0,
    piezas: elementos.flatMap((e) => e.piezas.map((pz) => pz.map(([x, y]) => [x - z.x0, y - z.y0] as [number, number]))),
  } : null), [z, elementos]);
  return { z, r, geo, elementos };
}

export function ZapataView() {
  const { z, r, geo, elementos } = useZapataActiva();
  const modo = useCimentacionStore((s) => s.modoZapata);
  const setModo = useCimentacionStore((s) => s.setModoZapata);
  const config = useCimentacionStore((s) => s.config);
  const aviso = (t: string) => <div className="flex h-full items-center justify-center text-[11px] text-[var(--sb-text-dim)]">{t}</div>;
  if (!z) return aviso("Doble clic en una zapata de la planta de la base.");
  if (!r || !geo) return aviso("Sin verificar: use Verificar en la planta de la base.");
  const par = (a: (w: number, h: number) => JSX.Element, b: (w: number, h: number) => JSX.Element) => (
    <div className="grid h-full grid-cols-2"><Lienzo>{a}</Lienzo><Lienzo>{b}</Lienzo></div>
  );
  return (
    <div className="relative h-full w-full">
      {modo === "presiones" && (
        <div className="grid h-full grid-rows-2">
          {par((w, h) => <GraficoPresion r={r} g={geo} dir="x" clave="servicio" w={w} h={h} />, (w, h) => <GraficoPresion r={r} g={geo} dir="y" clave="servicio" w={w} h={h} />)}
          {par((w, h) => <GraficoPresion r={r} g={geo} dir="x" clave="ultima" w={w} h={h} />, (w, h) => <GraficoPresion r={r} g={geo} dir="y" clave="ultima" w={w} h={h} />)}
        </div>
      )}
      {modo === "corte" && par((w, h) => <GraficoCorte r={r} g={geo} dir="x" w={w} h={h} />, (w, h) => <GraficoCorte r={r} g={geo} dir="y" w={w} h={h} />)}
      {modo === "punzonamiento" && <Lienzo>{(w, h) => <GraficoPunzonamiento r={r} g={geo} w={w} h={h} />}</Lienzo>}
      {modo === "flexion" && par((w, h) => <GraficoFlexion r={r} g={geo} dir="x" w={w} h={h} />, (w, h) => <GraficoFlexion r={r} g={geo} dir="y" w={w} h={h} />)}
      {modo === "cad" && <PlanoZapataZoom z={z} r={r} elementos={elementos} hr={config.hr} rec={config.recubrimiento} />}
      {/* Botonera de vistas, como en muros */}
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

/** Vista AUTOCAD con zoom y paneo; doble clic en el fondo vuelve a encuadrar. */
function PlanoZapataZoom({ z, r, elementos, hr, rec }: { z: Zapata; r: ResultadoZapata; elementos: ReturnType<typeof elementosDeZapata>; hr: number; rec: number }) {
  const [ref, { w, h }] = useTamano<HTMLDivElement>();
  const svgRef = useRef<SVGSVGElement>(null);
  const [t, setT] = useState<d3.ZoomTransform>(d3.zoomIdentity);
  const zoomRef = useRef<d3.ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const plano = useMemo(() => planoZapata({ z, r, elementos, hr, rec }), [z, r, elementos, hr, rec]);
  const fiel = useVistaAutocadFiel();
  const tinta = useMemo(() => tintaAutocad(), [fiel]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const zoom = d3.zoom<SVGSVGElement, unknown>().extent(extensionZoom).scaleExtent([0.3, 30]).on("zoom", (e) => setT(e.transform));
    zoomRef.current = zoom;
    d3.select(svg).call(zoom).on("dblclick.zoom", () => d3.select(svg).call(zoom.transform, d3.zoomIdentity));
    return sinAutoscroll(svg);
  }, [w > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const [x0, y0, x1, y1] = plano.caja;
  const km = w > 0 && h > 0 ? Math.min(w / (x1 - x0), h / (y1 - y0)) * 0.94 : 1;   // px por metro
  const ox = (w - (x1 - x0) * km) / 2 - x0 * km, oy = (h + (y1 - y0) * km) / 2 + y0 * km;
  return (
    <div ref={ref} className="absolute inset-0 bg-[var(--sb-bg)]">
      <BotonVistaAutocad fiel={fiel} onCambiar={setVistaAutocadFiel} />
      {w > 0 && (
        <svg ref={svgRef} width={w} height={h} style={{ background: fiel ? FONDO_AUTOCAD : undefined }}>
          <g transform={t.toString()}>
            <VistaPlanoMuro plano={plano} X={(xc) => ox + (xc / 100) * km} Y={(yc) => oy - (yc / 100) * km} k={km / 100} autocad={fiel ? tinta : undefined} />
          </g>
        </svg>
      )}
    </div>
  );
}

/** Barra inferior: zapata activa (con su D/C), anterior / siguiente, dimensiones y memoria. */
export function BarraZapata() {
  const cim = useCimentacionStore(useShallow((q) => ({ zapatas: q.zapatas, zapataActiva: q.zapataActiva, setZapataActiva: q.setZapataActiva, seleccionar: q.seleccionar, resultado: q.resultado })));
  const abrirModal = useBeamStore((s) => s.abrirModal);
  const { z, r } = useZapataActiva();
  const ids = cim.zapatas.map((q) => q.id);
  const mover = (d: 1 | -1) => {
    const i = ids.indexOf(cim.zapataActiva ?? "");
    const sig = ids[(i + d + ids.length) % ids.length];
    if (sig) { cim.setZapataActiva(sig); cim.seleccionar(sig); }
  };
  const estado = (id: string) => { const q = cim.resultado?.zapatas[id]; return q ? `   ${q.estado === "ok" ? "OK" : "✕"} ${q.dc.toFixed(2)}` : ""; };
  return (
    <div className="flex min-h-[24px] shrink-0 flex-wrap items-center gap-x-[2px] whitespace-nowrap border-t border-[var(--sb-border)] bg-[var(--sb-panel)] px-1.5 text-[10.5px]">
      <select className="sb-input h-[18px] w-[150px] shrink-0 text-[10.5px]" value={cim.zapataActiva ?? ""}
              onChange={(e) => { cim.setZapataActiva(e.target.value); cim.seleccionar(e.target.value); }}>
        {ids.map((id) => <option key={id} value={id}>{id}{estado(id)}</option>)}
      </select>
      <BotonHerramienta titulo="Zapata anterior" onClick={() => mover(-1)}><ChevronLeft size={12} /></BotonHerramienta>
      <BotonHerramienta titulo="Zapata siguiente" onClick={() => mover(1)}><ChevronRight size={12} /></BotonHerramienta>
      <Separador />
      <BotonHerramienta titulo="Memoria de cálculo de la zapata" onClick={() => abrirModal("memoria_zapata")} deshabilitado={!r}><FileText size={12} /></BotonHerramienta>
      {z && <span className="ml-1 text-[10px] text-[var(--sb-text-dim)]">{fmt2(z.x1 - z.x0)} × {fmt2(z.y1 - z.y0)} × {fmt2(z.espesor)} m{r ? ` · D/C ${r.dc.toFixed(2)} · ${r.estado === "ok" ? "Cumple" : "No cumple"}` : " · sin verificar"}</span>}
    </div>
  );
}
