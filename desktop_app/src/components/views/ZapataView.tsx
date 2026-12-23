// Panel «Zapata»: verificaciones de la zapata activa con los gráficos de graficosZapata.tsx (los mismos de la memoria) y
// la vista AUTOCAD, que dibuja el plano de lib/planoZapata.ts primitiva por primitiva (planta con el armado total y el
// corte A-A). Se abre con doble clic en una zapata de la planta de la base; necesita un resultado vigente (Verificar).
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { elementosDeZapata, hrZapata } from "../../lib/cimentacion";
import { fmt2 } from "../../lib/geometria";
import { planoZapata } from "../../lib/planoZapata";
import { useBeamStore } from "../../store/useBeamStore";
import { resultadoVigente, useCimentacionStore, type ModoZapata, type Zapata } from "../../store/useCimentacionStore";
import type { ResultadoZapata } from "../../types/cimentacionDTO";
import { BotonHerramienta } from "../ui/MenuDesplegable";
import { Lienzo } from "./graficosMuro";
import { GraficoCorte, GraficoFlexion, GraficoPresion, GraficoPunzonamiento, type GeoZapata } from "./graficosZapata";
import { PlanoConZoom } from "./PlanoConZoom";

const GRUPOS: { id: ModoZapata; et: string; desc: string }[] = [
  { id: "presiones", et: "PRESIONES", desc: "Presión de contacto" },
  { id: "corte", et: "CORTE", desc: "Corte a d de la cara" },
  { id: "punzonamiento", et: "PUNZON.", desc: "Punzonamiento a d/2 de la cara" },
  { id: "flexion", et: "FLEXIÓN", desc: "Flexión" },
  { id: "cad", et: "AUTOCAD", desc: "Plano de la zapata" },
];

/** Zapata activa con su resultado vigente y su geometría local. */
export function useZapataActiva(): { z: Zapata | null; r: ResultadoZapata | null; geo: GeoZapata | null; elementos: ReturnType<typeof elementosDeZapata> } {
  const ed = useBeamStore((s) => s.edificio);
  const offs = useBeamStore((s) => s.offsetsApoyos);
  const cim = useCimentacionStore();
  const z = cim.zapatas.find((q) => q.id === cim.zapataActiva) ?? null;
  const r = z && resultadoVigente(cim) ? cim.resultado?.zapatas[z.id] ?? null : null;
  const elementos = useMemo(() => (ed && z ? elementosDeZapata(ed, offs, z) : []), [ed, offs, z]);
  const hrZ = z ? hrZapata(cim, z) : 0;                                                  // relleno sobre esta zapata (fondo común)
  const geo = useMemo<GeoZapata | null>(() => (z ? {
    Lx: z.x1 - z.x0, Ly: z.y1 - z.y0, h: z.espesor, x0: z.x0, y0: z.y0, hr: hrZ,                // con el relleno: terreno y Df, como en la memoria
    piezas: elementos.flatMap((e) => e.piezas.map((pz) => pz.map(([x, y]) => [x - z.x0, y - z.y0] as [number, number]))),
    // Contorno unido de cada elemento (placas en L, T o C de una pieza), como en las plantas
    dibujo: {
      rellenos: elementos.flatMap((e) => e.dibujo.rellenos.map((pz) => pz.map(([x, y]) => [x - z.x0, y - z.y0] as [number, number]))),
      bordes: elementos.flatMap((e) => e.dibujo.bordes.map(([a, b]) => [[a[0] - z.x0, a[1] - z.y0], [b[0] - z.x0, b[1] - z.y0]] as [[number, number], [number, number]])),
    },
  } : null), [z, elementos, hrZ]);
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
  const par = (a: (w: number, h: number) => JSX.Element, b: (w: number, h: number) => JSX.Element, abajo = true) => (
    <div className={`grid h-full grid-cols-2${abajo ? " pb-[26px]" : ""}`}><Lienzo>{a}</Lienzo><Lienzo>{b}</Lienzo></div>
  );
  return (
    <div className="relative h-full w-full">
      {modo === "presiones" && (
        // Con la franja de la botonera libre abajo (como el análisis de la escalera): las últimas cotas no quedan tapadas
        <div className="grid h-full grid-rows-2 pb-[26px]">
          {par((w, h) => <GraficoPresion r={r} g={geo} dir="x" clave="servicio" w={w} h={h} />, (w, h) => <GraficoPresion r={r} g={geo} dir="y" clave="servicio" w={w} h={h} />, false)}
          {par((w, h) => <GraficoPresion r={r} g={geo} dir="x" clave="ultima" w={w} h={h} />, (w, h) => <GraficoPresion r={r} g={geo} dir="y" clave="ultima" w={w} h={h} />, false)}
        </div>
      )}
      {modo === "corte" && par((w, h) => <GraficoCorte r={r} g={geo} dir="x" w={w} h={h} />, (w, h) => <GraficoCorte r={r} g={geo} dir="y" w={w} h={h} />)}
      {modo === "punzonamiento" && <div className="h-full pb-[26px]"><Lienzo>{(w, h) => <GraficoPunzonamiento r={r} g={geo} w={w} h={h} />}</Lienzo></div>}
      {modo === "flexion" && par((w, h) => <GraficoFlexion r={r} g={geo} dir="x" w={w} h={h} />, (w, h) => <GraficoFlexion r={r} g={geo} dir="y" w={w} h={h} />)}
      {modo === "cad" && <PlanoZapataZoom z={z} r={r} elementos={elementos} hr={hrZapata(useCimentacionStore.getState(), z)} rec={config.recubrimiento} />}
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

/** Vista AUTOCAD: el plano de la zapata con zoom y paneo. */
function PlanoZapataZoom({ z, r, elementos, hr, rec }: { z: Zapata; r: ResultadoZapata; elementos: ReturnType<typeof elementosDeZapata>; hr: number; rec: number }) {
  const plano = useMemo(() => planoZapata({ z, r, elementos, hr, rec }), [z, r, elementos, hr, rec]);
  return <PlanoConZoom plano={plano} />;
}

/** Barra inferior: zapata activa (con su D/C), anterior / siguiente y dimensiones. */
export function BarraZapata() {
  const cim = useCimentacionStore(useShallow((q) => ({ zapatas: q.zapatas, zapataActiva: q.zapataActiva, setZapataActiva: q.setZapataActiva, seleccionar: q.seleccionar, resultado: q.resultado })));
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
      {/* La memoria se abre con «pdf» de la barra superior (o clic derecho en la zapata): aquí no se repite */}
      {z && <span className="ml-1 text-[10px] text-[var(--sb-text-dim)]">{fmt2(z.x1 - z.x0)} × {fmt2(z.y1 - z.y0)} × {fmt2(z.espesor)} m{r ? ` · D/C ${r.dc.toFixed(2)} · ${r.estado === "ok" ? "Cumple" : "No cumple"}` : " · sin verificar"}</span>}
    </div>
  );
}
