// Plano de AutoCAD calcado bajo la planta de losas, como «Importar CAD» de Revit: el dibujo por capas (detrás o delante
// del modelo, en medio tono, en blanco y negro o con sus colores), el diálogo de importación (unidades, posición, colores
// y capas) y el panel del plano: visible, bloqueado, posición, encajar por puntos, consultar una capa y capas.
import { Crosshair, Lock, LockOpen, RefreshCw, Search, Trash2, X as Cerrar } from "lucide-react";
import * as d3 from "d3";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { FONDO_AUTOCAD } from "../../lib/estiloAutocad";
import { extensionZoom, sinAutoscroll } from "../../lib/zoomSeguro";
import { useTamano } from "./graficosComunes";
import type { OpcionesImportarCad } from "../../store/useLosaStore";
import type { PlanoCadAjustes, PlanoCadDatos } from "../../types/losaDTO";

/** Color de una capa: en blanco y negro, la tinta del texto; con sus colores, el del archivo (el blanco de AutoCAD,
 *  que no se vería sobre la planta clara, también como la tinta del texto). */
const colorCapa = (color: string, aj: PlanoCadAjustes) =>
  aj.colores === "byn" || /^#f[0-9a-f]f[0-9a-f]f[0-9a-f]$/i.test(color) ? "var(--sb-text)" : color;

/** Trayecto SVG de una capa en px de la planta (K px por m, y hacia arriba), sin la posición del plano: esa va en el
 *  `transform` del grupo, así mover o girar el plano no rehace los trayectos. */
function trayecto(trazos: number[][], cerrados: boolean[], K: number): string {
  const partes: string[] = [];
  trazos.forEach((t, i) => {
    let d = `M${(t[0] * K).toFixed(1)},${(-t[1] * K).toFixed(1)}`;
    for (let k = 2; k < t.length; k += 2) d += `L${(t[k] * K).toFixed(1)},${(-t[k + 1] * K).toFixed(1)}`;
    partes.push(cerrados[i] ? `${d}Z` : d);
  });
  return partes.join("");
}

/** El plano en la planta (dentro del grupo con el zoom). `resaltada`: una capa (consultar) o «*», todo el plano
 *  (seleccionado para moverlo). */
export function CapaPlanoCad({ d, aj, K, resaltada }: { d: PlanoCadDatos; aj: PlanoCadAjustes; K: number; resaltada?: string | null }) {
  const caminos = useMemo(() => d.capas.map((c) => trayecto(c.trazos, c.cerrados, K)), [d, K]);
  const ocultas = new Set(aj.ocultas);
  return (
    <g pointerEvents="none" opacity={aj.medioTono ? 0.45 : 1}
       transform={`translate(${aj.dx * K},${-aj.dy * K}) rotate(${-aj.giro}) scale(${aj.escala})`}>
      {d.capas.map((c, i) => (ocultas.has(c.nombre) ? null : (
        <path key={c.nombre} d={caminos[i]} fill="none" stroke={c.nombre === resaltada || resaltada === "*" ? "var(--sb-select)" : colorCapa(c.color, aj)}
              strokeWidth={c.nombre === resaltada ? 1.6 : 0.7} vectorEffect="non-scaling-stroke" />
      )))}
      {d.capas.filter((c) => !ocultas.has(c.nombre) && c.textos.length).map((c) => (
        <g key={`t${c.nombre}`} fill={colorCapa(c.color, aj)}>
          {c.textos.map((q, i) => (
            <text key={i} x={q.x * K} y={-q.y * K} fontSize={q.h * K * 1.3} transform={q.giro ? `rotate(${-q.giro} ${q.x * K} ${-q.y * K})` : undefined}
                  fontFamily="Arial Narrow, Arial, sans-serif">{q.t}</text>
          ))}
        </g>
      ))}
    </g>
  );
}

const caja = "absolute z-20 flex flex-col gap-1 rounded-[3px] border border-[var(--sb-border-strong)] bg-[var(--sb-bg)] p-2 text-[11px] shadow";
const dim = "text-[var(--sb-text-dim)]";

/** Importar un plano: archivo y las opciones de Revit que aplican (unidades, posición, colores, capas). */
export function DialogoImportarCad({ onImportar, onCerrar, elegir }: {
  onImportar: (ruta: string, op: Omit<OpcionesImportarCad, "centro">) => Promise<void>; onCerrar: () => void; elegir: () => Promise<string | null>;
}) {
  const [ruta, setRuta] = useState("");
  const [op, setOp] = useState<Omit<OpcionesImportarCad, "centro">>({ unidades: "auto", centrar: false, colores: "byn", soloEncendidas: true });
  const [leyendo, setLeyendo] = useState(false);
  const fila = "grid grid-cols-[86px_1fr] items-center gap-1.5";
  return (
    <div className={`${caja} left-1/2 top-8 w-[380px] -translate-x-1/2`}>
      <div className="flex items-center"><b>Importar plano de referencia</b><button className="ml-auto" title="Cerrar" onClick={onCerrar}><Cerrar size={12} /></button></div>
      <div className={fila}>
        <span className={dim}>Archivo</span>
        <div className="flex gap-1">
          <input className="sb-input h-[20px] min-w-0 flex-1 px-1" value={ruta} placeholder=".dxf o .dwg" onChange={(e) => setRuta(e.target.value)} />
          <button className="sb-btn h-[20px] px-1.5" onClick={() => void elegir().then((r) => r && setRuta(r))}>Examinar…</button>
        </div>
        <span className={dim}>Unidades</span>
        <select className="sb-input h-[20px]" value={op.unidades} onChange={(e) => setOp({ ...op, unidades: e.target.value as OpcionesImportarCad["unidades"] })}>
          <option value="auto">Detectar</option><option value="m">Metros</option><option value="cm">Centímetros</option><option value="mm">Milímetros</option>
        </select>
        <span className={dim}>Posición</span>
        <select className="sb-input h-[20px]" value={op.centrar ? "centro" : "origen"} onChange={(e) => setOp({ ...op, centrar: e.target.value === "centro" })}>
          <option value="origen">Origen con origen</option><option value="centro">Centro con centro</option>
        </select>
        <span className={dim}>Colores</span>
        <select className="sb-input h-[20px]" value={op.colores} onChange={(e) => setOp({ ...op, colores: e.target.value as PlanoCadAjustes["colores"] })}>
          <option value="byn">Blanco y negro</option><option value="originales">Conservar</option>
        </select>
        <span className={dim}>Capas</span>
        <select className="sb-input h-[20px]" value={op.soloEncendidas ? "visibles" : "todas"} onChange={(e) => setOp({ ...op, soloEncendidas: e.target.value === "visibles" })}>
          <option value="visibles">Las encendidas en el archivo</option><option value="todas">Todas</option>
        </select>
      </div>
      <div className="mt-1 flex justify-end gap-1.5">
        <button className="sb-btn h-[21px] px-3" onClick={onCerrar}>Cancelar</button>
        <button className="sb-btn sb-btn-primary h-[21px] px-3 disabled:opacity-50" disabled={!ruta.trim() || leyendo}
                onClick={() => { setLeyendo(true); void onImportar(ruta.trim(), op).finally(() => setLeyendo(false)); }}>{leyendo ? "Leyendo…" : "Importar"}</button>
      </div>
    </div>
  );
}

/** Panel del plano importado: lo que Revit ofrece sobre una importación (ocultar, fijar, dibujo detrás o delante, medio
 *  tono, consultar y ocultar capas) y la posición, con el encaje por puntos. */
export function PanelPlanoCad({ d, aj, visible, setVisible, ajustar, herramienta = "seleccionar", setHerramienta, recargar, quitar, onCerrar }: {
  d: PlanoCadDatos | null; aj: PlanoCadAjustes; visible: boolean; setVisible: (v: boolean) => void; ajustar: (c: Partial<PlanoCadAjustes>) => void;
  /** Sin herramientas (encajar, consultar): el plano se ubica solo con su posición. */
  herramienta?: string; setHerramienta?: (h: "seleccionar" | "cad_encajar" | "cad_consultar") => void; recargar: () => void; quitar: () => void; onCerrar: () => void;
}) {
  const ocultas = new Set(aj.ocultas);
  const num = (nombre: string, v: number, f: (x: number) => void, dec = 3) => (
    <input key={`${nombre}${v}`} className="sb-input h-[19px] w-[58px] px-1 text-right" defaultValue={Number(v.toFixed(dec))} disabled={aj.bloqueado}
           onBlur={(e) => { const x = parseFloat(e.target.value); if (Number.isFinite(x) && x !== v) f(x); }} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
  );
  const icono = (activo: boolean, titulo: string, hijo: ReactNode, f: () => void, deshabilitado = false) => (
    <button title={titulo} aria-label={titulo} disabled={deshabilitado} onClick={f}
            className={`flex h-[20px] items-center gap-1 rounded-[2px] border border-[var(--sb-border)] px-1.5 disabled:opacity-40 ${activo ? "bg-[var(--sb-brand)] text-white" : "hover:bg-[var(--sb-hover-ui)]"}`}>{hijo}</button>
  );
  return (
    <div className={`${caja} right-1.5 top-1.5 w-[268px]`}>
      <div className="flex items-center gap-1">
        <b className="truncate" title={aj.ruta}>{aj.archivo}</b>
        <span className={dim}>{d ? d.unidades : "sin leer"}</span>
        <button className="ml-auto" title="Cerrar" onClick={onCerrar}><Cerrar size={12} /></button>
      </div>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <label className="flex items-center gap-1"><input type="checkbox" className="sb-check" checked={visible} onChange={(e) => setVisible(e.target.checked)} />Visible</label>
        <label className="flex items-center gap-1"><input type="checkbox" className="sb-check" checked={aj.medioTono} onChange={(e) => ajustar({ medioTono: e.target.checked })} />Medio tono</label>
        <select className="sb-input h-[19px]" value={aj.fondo ? "fondo" : "frente"} onChange={(e) => ajustar({ fondo: e.target.value === "fondo" })}>
          <option value="fondo">Detrás</option><option value="frente">Delante</option>
        </select>
        <select className="sb-input h-[19px]" value={aj.colores} onChange={(e) => ajustar({ colores: e.target.value as PlanoCadAjustes["colores"] })}>
          <option value="byn">Blanco y negro</option><option value="originales">Sus colores</option>
        </select>
      </div>
      <div className="grid grid-cols-[auto_auto_auto_auto] items-center gap-x-1.5 gap-y-1">
        <span className={dim}>X (m)</span>{num("dx", aj.dx, (x) => ajustar({ dx: x }))}
        <span className={dim}>Y (m)</span>{num("dy", aj.dy, (y) => ajustar({ dy: y }))}
        <span className={dim}>Giro (°)</span>{num("giro", aj.giro, (g) => ajustar({ giro: g }), 4)}
        <span className={dim}>Escala</span>{num("escala", aj.escala, (s) => s > 0 && ajustar({ escala: s }), 5)}
      </div>
      <div className="flex flex-wrap gap-1">
        {icono(aj.bloqueado, aj.bloqueado ? "Bloqueado: no se mueve ni se encaja (clic para desbloquear)" : "Bloquear en su posición",
          <>{aj.bloqueado ? <Lock size={11} /> : <LockOpen size={11} />}{aj.bloqueado ? "Bloqueado" : "Bloquear"}</>, () => ajustar({ bloqueado: !aj.bloqueado }))}
        {setHerramienta && icono(herramienta === "cad_encajar", "Encajar: un punto del plano y su punto en el modelo (mueve); un segundo par (gira)",
          <><Crosshair size={11} />Encajar</>, () => setHerramienta(herramienta === "cad_encajar" ? "seleccionar" : "cad_encajar"), aj.bloqueado || !d || !visible)}
        {setHerramienta && icono(herramienta === "cad_consultar", "Consultar: clic en una línea del plano para ver y ocultar su capa",
          <><Search size={11} />Consultar</>, () => setHerramienta(herramienta === "cad_consultar" ? "seleccionar" : "cad_consultar"), !d || !visible)}
        {icono(false, "Volver a leer el archivo (si cambió en AutoCAD)", <RefreshCw size={11} />, recargar)}
        {icono(false, "Quitar el plano del nivel", <Trash2 size={11} />, quitar)}
      </div>
      {d && (
        <>
          <div className="mt-0.5 flex items-center gap-1.5">
            <span className={dim}>Capas</span>
            <button className="ml-auto text-[var(--sb-brand)]" onClick={() => ajustar({ ocultas: [] })}>Todas</button>
            <button className="text-[var(--sb-brand)]" onClick={() => ajustar({ ocultas: d.capas.map((c) => c.nombre) })}>Ninguna</button>
          </div>
          <div className="sb-scroll max-h-[210px] overflow-y-auto border border-[var(--sb-border)]">
            {d.capas.map((c) => (
              <label key={c.nombre} className="flex items-center gap-1.5 px-1 py-[1px] hover:bg-[var(--sb-hover-ui)]">
                <input type="checkbox" className="sb-check" checked={!ocultas.has(c.nombre)}
                       onChange={(e) => ajustar({ ocultas: e.target.checked ? aj.ocultas.filter((n) => n !== c.nombre) : [...aj.ocultas, c.nombre] })} />
                <span className="h-[9px] w-[9px] shrink-0 border border-[var(--sb-border-strong)]" style={{ background: c.color }} />
                <span className="truncate" title={c.nombre}>{c.nombre}</span>
                <span className={`ml-auto ${dim}`}>{c.trazos.length + c.textos.length}</span>
              </label>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** Lector de un plano de AutoCAD al lado de un detalle: con sus colores sobre el fondo de AutoCAD, zoom con la rueda, arrastre
 *  para mover, doble clic para encuadrar y sus capas. No edita nada. Sin plano, solo ofrece importarlo. */
export function LectorPlanoCad({ d, aj, leyendo, importar, ajustar, quitar, onCerrar }: {
  d: PlanoCadDatos | null; aj: PlanoCadAjustes | null; leyendo: boolean; importar?: () => void; ajustar: (c: Partial<PlanoCadAjustes>) => void;
  quitar: () => void; onCerrar: () => void;
}) {
  const [ref, { w, h }] = useTamano<HTMLDivElement>();
  const svgRef = useRef<SVGSVGElement>(null), grupo = useRef<SVGGElement>(null);
  const encuadrar = useRef<() => void>(() => undefined);
  const [capas, setCapas] = useState(false);
  const hay = !!d && w > 0 && h > 0;
  const K = 100;                                     // px por m del trayecto; el encuadre lo lleva a la ventana
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || !d || !hay) return;
    const [x0, y0, x1, y1] = d.caja, k = 0.94 * Math.min(w / (Math.max(x1 - x0, 0.1) * K), h / (Math.max(y1 - y0, 0.1) * K));
    const inicio = d3.zoomIdentity.translate(w / 2 - ((x0 + x1) / 2) * K * k, h / 2 + ((y0 + y1) / 2) * K * k).scale(k);
    // El zoom mueve el grupo sin volver a dibujar el plano: un DXF de arquitectura trae cientos de miles de puntos
    const zoom = d3.zoom<SVGSVGElement, unknown>().extent(extensionZoom).scaleExtent([k * 0.3, k * 400]).on("zoom", (ev) => grupo.current?.setAttribute("transform", ev.transform.toString()));
    const sel = d3.select(svg);
    encuadrar.current = () => sel.call(zoom.transform, inicio);
    sel.call(zoom).on("dblclick.zoom", () => encuadrar.current());
    encuadrar.current();
    return sinAutoscroll(svg);
  }, [d, hay]); // eslint-disable-line react-hooks/exhaustive-deps
  const quieto = useMemo(() => (aj ? { ...aj, dx: 0, dy: 0, giro: 0, escala: 1 } : null), [aj]);
  const ocultas = new Set(aj?.ocultas ?? []);
  const boton = "flex h-[18px] items-center gap-1 rounded-[3px] px-1.5 hover:bg-[var(--sb-hover-ui)] disabled:opacity-40";
  return (
    <div className="flex h-full w-full flex-col text-[10.5px]">
      <div className="flex h-[22px] shrink-0 items-center gap-1 border-b border-[var(--sb-border)] bg-[var(--sb-panel)] px-1.5">
        <b className="min-w-0 truncate" title={aj?.ruta}>{aj?.archivo ?? "Plano de referencia"}</b>
        <div className="flex-1" />
        {aj && <>
          <button type="button" className={`${boton} ${capas ? "bg-[var(--sb-select-ui)]" : ""}`} disabled={!d} onClick={() => setCapas(!capas)}>Capas</button>
          <button type="button" className={boton} disabled={!d} onClick={() => encuadrar.current()}>Encuadrar</button>
          <button type="button" className={boton} title="Abrir otro plano" disabled={!importar || leyendo} onClick={importar}>Abrir…</button>
          <button type="button" className={boton} title="Quitar el plano" onClick={quitar}><Trash2 size={11} /></button>
        </>}
        <button type="button" className={boton} title="Cerrar el plano" onClick={onCerrar}><Cerrar size={12} /></button>
      </div>
      <div ref={ref} className="relative min-h-0 flex-1 overflow-hidden" style={{ background: aj ? FONDO_AUTOCAD : undefined }}>
        {hay && quieto && (
          // El blanco de AutoCAD se dibuja con la tinta del texto: aquí, sobre fondo oscuro, es blanco
          <svg ref={svgRef} width={w} height={h} style={{ "--sb-text": "#fff", cursor: "grab" } as CSSProperties}>
            <g ref={grupo}><CapaPlanoCad d={d} aj={quieto} K={K} /></g>
          </svg>
        )}
        {!hay && (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center text-[11px] text-[var(--sb-text-dim)]">
            {leyendo ? "Leyendo el plano…" : <button type="button" className="sb-btn sb-btn-primary h-[24px] px-3" disabled={!importar} onClick={importar}>Importar plano de referencia…</button>}
            {!leyendo && <span>{importar ? ".dxf o .dwg" : "Disponible en la app de escritorio"}</span>}
          </div>
        )}
        {capas && d && aj && (
          <div className={`${caja} right-1.5 top-1.5 w-[210px]`}>
            <div className="flex items-center gap-1.5">
              <button type="button" className="text-[var(--sb-brand)]" onClick={() => ajustar({ ocultas: [] })}>Todas</button>
              <button type="button" className="text-[var(--sb-brand)]" onClick={() => ajustar({ ocultas: d.capas.map((c) => c.nombre) })}>Ninguna</button>
              <button type="button" className="ml-auto" title="Cerrar" onClick={() => setCapas(false)}><Cerrar size={12} /></button>
            </div>
            <div className="sb-scroll max-h-[260px] overflow-y-auto border border-[var(--sb-border)]">
              {d.capas.map((c) => (
                <label key={c.nombre} className="flex items-center gap-1.5 px-1 py-[1px] hover:bg-[var(--sb-hover-ui)]">
                  <input type="checkbox" className="sb-check" checked={!ocultas.has(c.nombre)}
                         onChange={(e) => ajustar({ ocultas: e.target.checked ? aj.ocultas.filter((n) => n !== c.nombre) : [...aj.ocultas, c.nombre] })} />
                  <span className="h-[9px] w-[9px] shrink-0 border border-[var(--sb-border-strong)]" style={{ background: c.color }} />
                  <span className="truncate" title={c.nombre}>{c.nombre}</span>
                </label>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
