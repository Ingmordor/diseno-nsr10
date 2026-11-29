// Planta de la base (diseño de cimentación): solo se ve con «Diseño: Cimentación». Columnas y muros que arrancan en la
// base, ejes del proyecto sobre una cuadrícula suave, y las herramientas para modelar zapatas y vigas de cimentación,
// con captura de puntos (centro, esquinas y caras de columnas, bordes de zapatas, cruces de ejes) y líneas guía.
// La cinta inferior lleva Proponer, Verificar y Optimizar (motor de cimentación) y «Mostrar» los resultados como ETABS;
// el análisis corre solo con esos botones: si la geometría cambia, el resultado queda «Sin verificar».

import * as d3 from "d3";
import { Loader2, MousePointer2, RectangleHorizontal, Square, Trash2, Waypoints } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ajustarCursor, baseEdificio, clasificarZapata, columnasBase, lineasGuia, murosBase, piezasVigaCimentacion, poligonoCaja,
  puntosCaptura, zapataEnPunto, zapataParaColumna, type Caja, type Guia, type PuntoCaptura,
} from "../../lib/cimentacion";
import { extensionPlanta, fmt2 } from "../../lib/geometria";
import { extensionZoom, sinAutoscroll } from "../../lib/zoomSeguro";
import {
  NOMBRE_MOSTRAR, NOMBRE_TIPO_ZAPATA, resultadoVigente, useCimentacionStore, zapataEn, type AccionMotor, type HerramientaCim, type MostrarCim,
  type TipoZapata, type VigaCimentacion, type Zapata,
} from "../../store/useCimentacionStore";
import type { ResultadoCimentacion } from "../../types/cimentacionDTO";
import { CapaResultados, LeyendaResultados, RotulosResultados } from "./ResultadosBase";
import { BotonVistaAutocad, VistaPlanoMuro } from "./VistaPlanoMuro";
import { FONDO_AUTOCAD, setVistaAutocadFiel, tintaAutocad, useVistaAutocadFiel } from "../../lib/estiloAutocad";
import { planoCimentacionDe } from "../../lib/planoCimentacion";
import { useBeamStore } from "../../store/useBeamStore";

const K = 40;                      // px por metro a zoom 1 (como la planta)
const X = (x: number) => x * K;
const Y = (y: number) => -y * K;
const pts = (p: [number, number][]) => p.map(([x, y]) => `${X(x)},${Y(y)}`).join(" ");
const TOL_PX = 10;                 // radio de captura en pantalla
const MIN_LADO = 0.20;             // m

type Lado = "x0" | "x1" | "y0" | "y1";
type Arrastre =
  | { tipo: "borde"; id: string; lados: Lado[]; original: Zapata }
  | { tipo: "mover"; id: string; inicio: [number, number]; original: Zapata };

interface Cursor { x: number; y: number; punto: PuntoCaptura | null; guias: Guia[] }


export function PlantaBase() {
  const svgRef = useRef<SVGSVGElement>(null);
  const zoomRef = useRef<d3.ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const [t, setT] = useState<d3.ZoomTransform>(d3.zoomIdentity);
  const encuadrado = useRef(false);
  const ed = useBeamStore((s) => s.edificio);
  const offsets = useBeamStore((s) => s.offsetsApoyos);
  const cim = useCimentacionStore();
  const { zapatas, vigas, herramienta, seleccion, setHerramienta, seleccionar, agregarZapata, actualizarZapata, agregarViga, quitar } = cim;
  const setMensaje = useBeamStore((s) => s.setMensaje);
  const abrirZapata = useBeamStore((s) => s.abrirZapata);
  const vigente = resultadoVigente(cim);
  const res = vigente ? cim.resultado : null;
  // «Mostrar: Plano»: exactamente lo que se dibuja en AutoCAD (sin cuadrícula ni ayudas de vista)
  const fiel = useVistaAutocadFiel();
  const tinta = useMemo(() => tintaAutocad(), [fiel]);   // eslint-disable-line react-hooks/exhaustive-deps
  const planoCad = useMemo(() => (ed && res && cim.mostrar === "plano"
    ? planoCimentacionDe(ed, offsets, { zapatas, vigas, resultado: res, config: cim.config, vigente: true }) : null),
  [ed, offsets, zapatas, vigas, res, cim.mostrar, cim.config]);
  const herrRef = useRef(herramienta);
  herrRef.current = herramienta;

  const columnas = useMemo(() => (ed ? columnasBase(ed, offsets) : []), [ed, offsets]);
  const muros = useMemo(() => (ed ? murosBase(ed) : []), [ed]);
  const base = useMemo(() => (ed ? baseEdificio(ed) : { nivel: null, z: 0 }), [ed]);

  const [cursor, setCursor] = useState<Cursor | null>(null);
  const [esquina, setEsquina] = useState<[number, number] | null>(null);       // primera esquina del rectángulo
  const [colInicio, setColInicio] = useState<string | null>(null);            // primera columna de la viga
  const arrastre = useRef<Arrastre | null>(null);
  const [, refrescar] = useState(0);
  const manejadores = useRef<{ onDown: (ev: PointerEvent) => void; soltar: () => void }>({ onDown: () => undefined, soltar: () => undefined });
  const hayModelo = !!ed;

  // Clics con escuchas nativas: el contenedor de ventanas detiene el pointerdown antes de que llegue a React
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const down = (ev: PointerEvent) => manejadores.current.onDown(ev);
    const up = () => manejadores.current.soltar();
    svg.addEventListener("pointerdown", down);
    window.addEventListener("pointerup", up);
    return () => { svg.removeEventListener("pointerdown", down); window.removeEventListener("pointerup", up); };
  }, [hayModelo]);

  // Zoom y paneo: rueda siempre; botón central siempre; izquierdo solo con «Seleccionar» y sobre el fondo
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const zoom = d3.zoom<SVGSVGElement, unknown>().extent(extensionZoom).scaleExtent([0.15, 40])
      .filter((ev: Event) => {
        if (ev.type === "wheel") return true;
        const me = ev as MouseEvent;
        if (me.button === 1) return true;
        return me.button === 0 && !me.ctrlKey && herrRef.current === "seleccionar" && !(me.target as Element).closest("[data-cim]");
      })
      .on("zoom", (e) => setT(e.transform));
    zoomRef.current = zoom;
    d3.select(svg).call(zoom).on("dblclick.zoom", null);
    return sinAutoscroll(svg);
  }, [hayModelo]);

  // Encuadre inicial: todo el edificio
  const encuadrar = () => {
    const svg = svgRef.current;
    if (!svg || !ed || !zoomRef.current) return;
    const w = svg.clientWidth, h = svg.clientHeight;
    if (w < 10 || h < 10) return;
    const e = extensionPlanta(ed), m = 3.2;   // con aire para las burbujas de los ejes
    const k = Math.min(w / ((e.x1 - e.x0 + 2 * m) * K), h / ((e.y1 - e.y0 + 2 * m) * K));
    const cx = X((e.x0 + e.x1) / 2), cy = Y((e.y0 + e.y1) / 2);
    d3.select(svg).call(zoomRef.current.transform, d3.zoomIdentity.translate(w / 2 - cx * k, h / 2 - cy * k).scale(k));
    encuadrado.current = true;
  };
  useEffect(() => {
    encuadrado.current = false;
    encuadrar();
    const svg = svgRef.current;
    if (!svg) return;
    const ro = new ResizeObserver(() => { if (!encuadrado.current) encuadrar(); });
    ro.observe(svg);
    return () => ro.disconnect();
  }, [ed]); // eslint-disable-line react-hooks/exhaustive-deps

  // Teclado: Esc cancela lo que se está dibujando (o suelta la selección); Supr borra lo seleccionado
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const tag = (ev.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (ev.key === "Escape") {
        if (esquina || colInicio) { setEsquina(null); setColInicio(null); } else if (herramienta !== "seleccionar") setHerramienta("seleccionar"); else seleccionar(null);
      }
      if ((ev.key === "Delete" || ev.key === "Supr") && seleccion) quitar(seleccion);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [esquina, colInicio, herramienta, seleccion, setHerramienta, seleccionar, quitar]);

  useEffect(() => { setEsquina(null); setColInicio(null); }, [herramienta]);

  if (!ed) return <div className="absolute inset-0 flex items-center justify-center text-[var(--sb-text-dim)]">Cargando modelo…</div>;

  const k = t.k;
  const px = (v: number) => v / k;                      // tamaño constante en pantalla (en unidades del dibujo)
  const tol = TOL_PX / (k * K);                          // tolerancia de captura en m
  const aMundo = (ev: { clientX: number; clientY: number }): [number, number] => {
    const r = svgRef.current!.getBoundingClientRect();
    const [sx, sy] = t.invert([ev.clientX - r.left, ev.clientY - r.top]);
    return [sx / K, -sy / K];
  };
  const excluir = arrastre.current?.id ?? undefined;
  const capturas = puntosCaptura(ed, columnas, zapatas, excluir);
  const guias = lineasGuia(ed, columnas, zapatas, excluir);
  const columnaEn = (x: number, y: number) => columnas.find((q) => x >= q.caja.x0 && x <= q.caja.x1 && y >= q.caja.y0 && y <= q.caja.y1) ?? null;
  /** Reclasifica la zapata (columnas que recibe y, si no lo fijó el usuario, su tipo). */
  const clasificar = (z: Caja, tipoManual?: boolean, tipo?: TipoZapata) => {
    const c = clasificarZapata(z, columnas, muros);
    return { columnas: c.columnas, tipo: tipoManual && tipo ? tipo : c.tipo };
  };

  // Ajuste de un borde (o del cuerpo) de la zapata que se arrastra: a las líneas guía de su eje
  const ajustarValor = (eje: "x" | "y", v: number): { v: number; g: Guia | null } => {
    const g = guias.filter((q) => q.eje === eje && Math.abs(q.valor - v) <= tol).sort((a, b) => Math.abs(a.valor - v) - Math.abs(b.valor - v))[0] ?? null;
    return { v: g ? g.valor : v, g };
  };

  const onMove = (ev: React.PointerEvent) => {
    const [x, y] = aMundo(ev);
    const a = arrastre.current;
    if (a) {
      const z = a.original;
      const usadas: Guia[] = [];
      if (a.tipo === "borde") {
        const c: Partial<Zapata> = {};
        a.lados.forEach((l) => {
          const eje = l[0] as "x" | "y";
          const r = ajustarValor(eje, eje === "x" ? x : y);
          if (r.g) usadas.push(r.g);
          // Sin invertir la zapata: cada borde queda al menos a MIN_LADO del opuesto
          const opuesto = l === "x0" ? z.x1 : l === "x1" ? z.x0 : l === "y0" ? z.y1 : z.y0;
          c[l] = l.endsWith("0") ? Math.min(r.v, opuesto - MIN_LADO) : Math.max(r.v, opuesto + MIN_LADO);
        });
        const nueva = { ...z, ...c };
        actualizarZapata(a.id, { ...c, ...clasificar(nueva, z.tipoManual, z.tipo) });
      } else {
        let dx = x - a.inicio[0], dy = y - a.inicio[1];
        // El borde (o el centro) que quede más cerca de una línea guía se engancha a ella
        const mejor = (eje: "x" | "y", d: number, refs: number[]) => {
          let r: { d: number; g: Guia } | null = null;
          refs.forEach((ref) => { const q = ajustarValor(eje, ref + d); if (q.g && (!r || Math.abs(q.v - ref - d) < Math.abs(r.d - d))) r = { d: q.v - ref, g: q.g }; });
          return r as { d: number; g: Guia } | null;
        };
        const mx = mejor("x", dx, [z.x0, z.x1, (z.x0 + z.x1) / 2]), my = mejor("y", dy, [z.y0, z.y1, (z.y0 + z.y1) / 2]);
        if (mx) { dx = mx.d; usadas.push(mx.g); }
        if (my) { dy = my.d; usadas.push(my.g); }
        const nueva = { ...z, x0: z.x0 + dx, x1: z.x1 + dx, y0: z.y0 + dy, y1: z.y1 + dy };
        actualizarZapata(a.id, { x0: nueva.x0, x1: nueva.x1, y0: nueva.y0, y1: nueva.y1, ...clasificar(nueva, z.tipoManual, z.tipo) });
      }
      setCursor({ x, y, punto: null, guias: usadas });
      return;
    }
    if (herramienta === "seleccionar") { setCursor(null); return; }
    setCursor(ajustarCursor(x, y, capturas, guias, tol));
  };

  /**
   * Botón izquierdo presionado (escucha nativa: el contenedor de ventanas corta el pointerdown antes de React).
   * Con «Seleccionar»: pinza → estirar; zapata → mover; viga → seleccionar; fondo → soltar la selección (y paneo).
   */
  const onDown = (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    const objetivo = ev.target as Element;
    if (herramienta === "seleccionar") {
      const pinza = objetivo.closest("[data-pinza]"), zap = objetivo.closest("[data-zapata]"), vc = objetivo.closest("[data-vigacim]");
      if (pinza || zap) {
        const id = (pinza ?? zap)!.getAttribute(pinza ? "data-pinza" : "data-zapata")!.split("|");
        const z = zapatas.find((q) => q.id === id[0]);
        if (!z) return;
        ev.stopPropagation();
        svgRef.current?.setPointerCapture?.(ev.pointerId);
        arrastre.current = pinza ? { tipo: "borde", id: z.id, lados: id[1].split(",") as Lado[], original: z } : { tipo: "mover", id: z.id, inicio: aMundo(ev), original: z };
        seleccionar(z.id);
      } else if (vc) seleccionar(vc.getAttribute("data-vigacim"));
      else seleccionar(null);
      return;
    }
    // Siempre con la posición del clic (no con la del último movimiento del cursor)
    const [mx, my] = aMundo(ev);
    const c = ajustarCursor(mx, my, capturas, guias, tol);
    if (herramienta === "zapata_punto") {
      const col = c.punto?.columna ? columnas.find((q) => q.c.id === c.punto!.columna) ?? null : columnaEn(c.x, c.y);
      // Ya hay una zapata bajo esa columna: se selecciona en lugar de duplicarla
      const ya = col ? zapatas.find((z) => z.columnas.includes(col.c.id)) : null;
      if (ya) { seleccionar(ya.id); return; }
      agregarZapata(col ? zapataParaColumna(col, columnas, muros) : zapataEnPunto(c.x, c.y));
    } else if (herramienta === "zapata_rect") {
      if (!esquina) { setEsquina([c.x, c.y]); return; }
      const r: Caja = { x0: Math.min(esquina[0], c.x), y0: Math.min(esquina[1], c.y), x1: Math.max(esquina[0], c.x), y1: Math.max(esquina[1], c.y) };
      setEsquina(null);
      if (r.x1 - r.x0 < MIN_LADO || r.y1 - r.y0 < MIN_LADO) return;
      agregarZapata({ ...r, ...clasificar(r) });
    } else if (herramienta === "viga") {
      const col = c.punto?.columna ? columnas.find((q) => q.c.id === c.punto!.columna) ?? null : columnaEn(c.x, c.y);
      if (!col) return;
      if (!colInicio) { setColInicio(col.c.id); return; }
      agregarViga(colInicio, col.c.id);
      setColInicio(null);
    }
  };

  /** Proponer, Verificar u Optimizar con el motor (huellas físicas de las columnas de la base). */
  const ejecutar = async (accion: AccionMotor) => {
    if (accion === "proponer" && zapatas.length && !window.confirm("Proponer reemplaza las zapatas y vigas dibujadas. ¿Continuar?")) return;
    try {
      const huellas = Object.fromEntries(columnas.map((q) => [q.c.id, q.huella])) as Record<string, [number, number][]>;
      setMensaje(await cim.ejecutar(accion, { huellas }));
    } catch (e) {
      setMensaje(`No se pudo ${accion} la cimentación: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const soltar = () => { if (arrastre.current) { arrastre.current = null; setCursor(null); refrescar((n) => n + 1); } };
  manejadores.current = { onDown, soltar };

  // ---------------------------------------------------------------------------------------------- dibujo
  const e = extensionPlanta(ed), m = 1.6;
  const gx0 = Math.floor(e.x0) - 15, gx1 = Math.ceil(e.x1) + 15, gy0 = Math.floor(e.y0) - 15, gy1 = Math.ceil(e.y1) + 15;
  const cuadricula: ["x" | "y", number][] = [
    ...Array.from({ length: gx1 - gx0 + 1 }, (_, i) => ["x", gx0 + i] as ["x", number]),
    ...Array.from({ length: gy1 - gy0 + 1 }, (_, i) => ["y", gy0 + i] as ["y", number]),
  ];
  const sel = zapatas.find((z) => z.id === seleccion) ?? null;
  const selViga = vigas.find((v) => v.id === seleccion) ?? null;
  const colInicioBase = colInicio ? columnas.find((q) => q.c.id === colInicio) ?? null : null;

  /** Cota horizontal o vertical con texto de tamaño constante en pantalla. */
  const cota = (a: [number, number], b: [number, number], texto: string, vertical: boolean, clave: string): ReactNode => {
    const tk = px(4);
    const mx = (X(a[0]) + X(b[0])) / 2, my = (Y(a[1]) + Y(b[1])) / 2;
    return (
      <g key={clave} pointerEvents="none" stroke="var(--sb-cota)" strokeWidth={1} vectorEffect="non-scaling-stroke">
        <line x1={X(a[0])} y1={Y(a[1])} x2={X(b[0])} y2={Y(b[1])} vectorEffect="non-scaling-stroke" />
        {[a, b].map(([x, y], i) => <line key={i} x1={X(x) - tk} y1={Y(y) + tk} x2={X(x) + tk} y2={Y(y) - tk} vectorEffect="non-scaling-stroke" />)}
        <text x={vertical ? 0 : mx} y={vertical ? 0 : my - px(4)} fontSize={px(11)} fill="var(--sb-cota)" stroke="var(--sb-bg)" strokeWidth={px(3)}
              paintOrder="stroke" textAnchor="middle" transform={vertical ? `translate(${mx - px(4)},${my}) rotate(-90)` : undefined}>{texto}</text>
      </g>
    );
  };

  const pinzas = (z: Zapata): ReactNode[] => {
    const s = px(7);
    const lista: [number, number, Lado[], string][] = [
      [(z.x0 + z.x1) / 2, z.y0, ["y0"], "ns-resize"], [(z.x0 + z.x1) / 2, z.y1, ["y1"], "ns-resize"],
      [z.x0, (z.y0 + z.y1) / 2, ["x0"], "ew-resize"], [z.x1, (z.y0 + z.y1) / 2, ["x1"], "ew-resize"],
      [z.x0, z.y0, ["x0", "y0"], "nesw-resize"], [z.x1, z.y1, ["x1", "y1"], "nesw-resize"],
      [z.x1, z.y0, ["x1", "y0"], "nwse-resize"], [z.x0, z.y1, ["x0", "y1"], "nwse-resize"],
    ];
    return lista.map(([x, y, lados, cur]) => (
      <rect key={lados.join()} data-cim="" data-pinza={`${z.id}|${lados.join()}`} x={X(x) - s / 2} y={Y(y) - s / 2} width={s} height={s}
            fill="var(--sb-bg)" stroke="var(--sb-select)" strokeWidth={1.4} vectorEffect="non-scaling-stroke" style={{ cursor: cur }} />
    ));
  };

  const marcaCaptura = (p: PuntoCaptura): ReactNode => {
    const s = px(6), cx = X(p.x), cy = Y(p.y);
    const forma = p.tipo === "centro" ? <circle cx={cx} cy={cy} r={s} />
      : p.tipo === "interseccion" ? <path d={`M${cx - s},${cy - s}L${cx + s},${cy + s}M${cx - s},${cy + s}L${cx + s},${cy - s}`} />
      : p.tipo === "medio" ? <path d={`M${cx},${cy - s}L${cx + s},${cy + s}L${cx - s},${cy + s}Z`} />
      : <rect x={cx - s} y={cy - s} width={2 * s} height={2 * s} />;
    return (
      <g pointerEvents="none" fill="none" stroke="#16a34a" strokeWidth={1.6}>
        {forma}
        <text x={cx + s * 1.6} y={cy - s * 1.6} fontSize={px(10.5)} fill="#16a34a" stroke="var(--sb-bg)" strokeWidth={px(3)} paintOrder="stroke">{p.etiqueta}</text>
      </g>
    );
  };

  const cursorDibujo = cursor && herramienta !== "seleccionar" ? cursor : null;
  const guiasVisibles = cursor?.guias ?? [];

  return (
    <div className="absolute inset-0 flex flex-col bg-[var(--sb-bg)]">
      <div className="relative min-h-0 flex-1">
        {planoCad && <BotonVistaAutocad fiel={fiel} onCambiar={setVistaAutocadFiel} />}
        <svg ref={svgRef} className="h-full w-full" style={{ cursor: herramienta === "seleccionar" ? "default" : "crosshair", background: planoCad && fiel ? FONDO_AUTOCAD : undefined }}
             onPointerMove={onMove} onPointerLeave={() => { if (!arrastre.current) setCursor(null); }}
             onDoubleClick={(ev) => {
               // Por posición: al arrastrar, el svg captura el puntero y el destino del evento ya no es la zapata
               const zap = herramienta === "seleccionar" ? zapataEn(zapatas, ...aMundo(ev)) : null;
               if (zap) { cim.setZapataActiva(zap.id); abrirZapata(); return; }
               if (!(ev.target as Element).closest("[data-cim]")) { encuadrado.current = false; encuadrar(); }
             }}>
          <g transform={t.toString()}>
            {planoCad ? <VistaPlanoMuro plano={planoCad} X={(xc) => X(xc / 100)} Y={(yc) => Y(yc / 100)} k={K / 100} autocad={fiel ? tinta : undefined} /> : <>
            {/* Cuadrícula suave de 1 m, más marcada cada 5 m (trazo fino a cualquier zoom) */}
            <g pointerEvents="none" stroke="var(--sb-grid)" vectorEffect="non-scaling-stroke">
              {cuadricula.map(([eje, v]) => (
                <line key={`${eje}${v}`} vectorEffect="non-scaling-stroke" strokeWidth={v % 5 === 0 ? 0.8 : 0.5} strokeOpacity={v % 5 === 0 ? 0.35 : 0.16}
                      {...(eje === "x" ? { x1: X(v), x2: X(v), y1: Y(gy0), y2: Y(gy1) } : { y1: Y(v), y2: Y(v), x1: X(gx0), x2: X(gx1) })} />
              ))}
            </g>
            {/* Ejes del proyecto */}
            {ed.ejes.map((ej) => {
              const [a, b]: [number, number][] = ej.orientacion === "X" ? [[ej.coordenada, e.y0 - m], [ej.coordenada, e.y1 + m]] : [[e.x0 - m, ej.coordenada], [e.x1 + m, ej.coordenada]];
              const r = px(10);
              const burbuja = ([x, y]: [number, number], d: [number, number]) => {
                const cx = X(x) + d[0] * r * 1.3, cy = Y(y) - d[1] * r * 1.3;
                return (
                  <g key={`${x},${y}`}>
                    <circle cx={cx} cy={cy} r={r} fill="var(--sb-bg)" stroke="var(--sb-bubble)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                    <text x={cx} y={cy} dy="0.35em" textAnchor="middle" fontSize={px(11)} fill="var(--sb-bubble)">{ej.nombre}</text>
                  </g>
                );
              };
              return (
                <g key={`${ej.orientacion}${ej.nombre}`} pointerEvents="none">
                  <line x1={X(a[0])} y1={Y(a[1])} x2={X(b[0])} y2={Y(b[1])} stroke="var(--sb-grid)" strokeWidth={0.7} strokeDasharray="10 3 2 3" vectorEffect="non-scaling-stroke" />
                  {ej.orientacion === "X" ? <>{burbuja(a, [0, -1])}{burbuja(b, [0, 1])}</> : <>{burbuja(a, [-1, 0])}{burbuja(b, [1, 0])}</>}
                </g>
              );
            })}
            {/* Zapatas: cara superior en la base, espesor hacia abajo */}
            {zapatas.map((z) => {
              const activa = z.id === seleccion;
              return (
                <g key={z.id} data-cim="" data-zapata={z.id} style={{ cursor: herramienta === "seleccionar" ? "move" : undefined }}>
                  <polygon points={pts(poligonoCaja(z))} fill={activa ? "rgba(14,165,233,0.16)" : "rgba(120,113,108,0.16)"}
                           stroke={activa ? "var(--sb-select)" : "var(--sb-col-stroke)"} strokeWidth={activa ? 1.8 : 1.1} vectorEffect="non-scaling-stroke" />
                  <text x={X(z.x0) + px(3)} y={Y(z.y1) + px(11)} fontSize={px(10)} fill="var(--sb-text-dim)" stroke="var(--sb-bg)" strokeWidth={px(2.5)}
                        paintOrder="stroke" pointerEvents="none">
                    {z.id} · {NOMBRE_TIPO_ZAPATA[z.tipo]}
                  </text>
                  <title>{`${z.id} · zapata ${NOMBRE_TIPO_ZAPATA[z.tipo].toLowerCase()} ${fmt2(z.x1 - z.x0)} × ${fmt2(z.y1 - z.y0)} m · ${z.seccion}`}</title>
                </g>
              );
            })}
            {/* Vigas de cimentación, cortadas en las caras de columnas y zapatas */}
            {vigas.map((v) => {
              const activa = v.id === seleccion;
              return piezasVigaCimentacion(v, columnas, zapatas).map((q, i) => (
                <polygon key={`${v.id}-${i}`} data-cim="" data-vigacim={v.id} points={pts(q.poligono)} fill={activa ? "rgba(14,165,233,0.25)" : "rgba(168,162,158,0.35)"}
                         stroke={activa ? "var(--sb-select)" : "var(--sb-beam-stroke)"} strokeWidth={activa ? 1.6 : 0.9} vectorEffect="non-scaling-stroke"
                         style={{ cursor: herramienta === "seleccionar" ? "pointer" : undefined }}>
                  <title>{`${v.id} · viga de cimentación ${v.seccion}`}</title>
                </polygon>
              ));
            })}
            {/* Resultados del motor (solo si corresponden a la geometría actual) */}
            {res && cim.mostrar !== "modelo" && (
              <CapaResultados r={res} mostrar={cim.mostrar} combo={cim.comboPresion} zapatas={zapatas} vigas={vigas} columnas={columnas} X={X} Y={Y} px={px} />
            )}
            {/* Muros y columnas que arrancan en la base */}
            {muros.map((p) => {
              const L = Math.hypot(p.x2 - p.x1, p.y2 - p.y1) || 1, nx = -(p.y2 - p.y1) / L * p.espesor / 2, ny = (p.x2 - p.x1) / L * p.espesor / 2;
              return <polygon key={p.id} points={pts([[p.x1 + nx, p.y1 + ny], [p.x2 + nx, p.y2 + ny], [p.x2 - nx, p.y2 - ny], [p.x1 - nx, p.y1 - ny]])}
                              fill="var(--sb-wall-concreto-fill, rgba(220,38,38,0.08))" stroke="var(--sb-wall-concreto-stroke, #dc2626)" strokeWidth={0.9}
                              vectorEffect="non-scaling-stroke" pointerEvents="none" />;
            })}
            {columnas.map((q) => (
              <g key={q.c.id} pointerEvents="none">
                <polygon points={pts(q.huella)} fill={q.c.id === colInicio ? "rgba(14,165,233,0.45)" : "var(--sb-col-fill)"} stroke="var(--sb-col-stroke)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                <text x={X(q.caja.x1) + px(3)} y={Y(q.caja.y1) - px(2)} fontSize={px(10)} fill="var(--sb-text-dim)">{q.c.label}</text>
              </g>
            ))}
            {res && cim.mostrar !== "modelo" && <RotulosResultados r={res} mostrar={cim.mostrar} zapatas={zapatas} X={X} Y={Y} px={px} />}
            {/* Selección: pinzas y cotas */}
            {sel && (
              <g>
                {cota([sel.x0, sel.y1 + px(18) / K], [sel.x1, sel.y1 + px(18) / K], fmt2(sel.x1 - sel.x0), false, "cx")}
                {cota([sel.x1 + px(18) / K, sel.y0], [sel.x1 + px(18) / K, sel.y1], fmt2(sel.y1 - sel.y0), true, "cy")}
                {pinzas(sel)}
              </g>
            )}
            {/* Líneas guía y lo que se está dibujando */}
            {guiasVisibles.map((g, i) => (
              <line key={`g${i}`} pointerEvents="none" stroke="#16a34a" strokeWidth={0.8} strokeDasharray="6 4" vectorEffect="non-scaling-stroke"
                    {...(g.eje === "x" ? { x1: X(g.valor), x2: X(g.valor), y1: Y(e.y1 + 50), y2: Y(e.y0 - 50) } : { y1: Y(g.valor), y2: Y(g.valor), x1: X(e.x0 - 50), x2: X(e.x1 + 50) })} />
            ))}
            {esquina && cursorDibujo && (() => {
              const r: Caja = { x0: Math.min(esquina[0], cursorDibujo.x), y0: Math.min(esquina[1], cursorDibujo.y), x1: Math.max(esquina[0], cursorDibujo.x), y1: Math.max(esquina[1], cursorDibujo.y) };
              return (
                <g pointerEvents="none">
                  <polygon points={pts(poligonoCaja(r))} fill="rgba(14,165,233,0.10)" stroke="var(--sb-select)" strokeDasharray="5 3" strokeWidth={1.2} vectorEffect="non-scaling-stroke" />
                  {cota([r.x0, r.y1 + px(18) / K], [r.x1, r.y1 + px(18) / K], fmt2(r.x1 - r.x0), false, "px")}
                  {cota([r.x1 + px(18) / K, r.y0], [r.x1 + px(18) / K, r.y1], fmt2(r.y1 - r.y0), true, "py")}
                </g>
              );
            })()}
            {colInicioBase && cursorDibujo && (
              <line pointerEvents="none" x1={X(colInicioBase.cx)} y1={Y(colInicioBase.cy)} x2={X(cursorDibujo.x)} y2={Y(cursorDibujo.y)}
                    stroke="var(--sb-select)" strokeWidth={1.2} strokeOpacity={0.8} strokeDasharray="6 3" vectorEffect="non-scaling-stroke" />
            )}
            {herramienta === "zapata_punto" && cursorDibujo && (
              <polygon pointerEvents="none" points={pts(poligonoCaja((() => {
                const col = cursorDibujo.punto?.columna ? columnas.find((q) => q.c.id === cursorDibujo.punto!.columna) : columnaEn(cursorDibujo.x, cursorDibujo.y);
                return col ? zapataParaColumna(col, columnas, muros) : zapataEnPunto(cursorDibujo.x, cursorDibujo.y);
              })()))} fill="rgba(14,165,233,0.08)" stroke="var(--sb-select)" strokeDasharray="5 3" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            )}
            {cursorDibujo?.punto && marcaCaptura(cursorDibujo.punto)}
            </>}
          </g>
        </svg>
        {(sel || selViga) && (
          <PanelSeleccion zapata={sel} viga={selViga} res={res}
                          onTipo={(tipo) => sel && actualizarZapata(sel.id, { tipo, tipoManual: true })}
                          onLados={(lx, ly) => sel && actualizarZapata(sel.id, { x1: sel.x0 + lx, y1: sel.y0 + ly, ...clasificar({ ...sel, x1: sel.x0 + lx, y1: sel.y0 + ly }, sel.tipoManual, sel.tipo) })}
                          onQuitar={() => quitar((sel?.id ?? selViga?.id)!)} />
        )}
        {res && cim.mostrar !== "plano" && <LeyendaResultados r={res} mostrar={cim.mostrar} combo={cim.comboPresion} />}
        {!columnas.length && (
          <div className="pointer-events-none absolute inset-x-0 top-3 text-center text-[11px] text-[var(--sb-text-dim)]">El modelo no tiene columnas en el primer piso.</div>
        )}
      </div>
      <CintaBase herramienta={herramienta} setHerramienta={setHerramienta} z={base.z}
                 paso={esquina ? "Esquina opuesta" : colInicio ? "Otra columna" : null}
                 calculando={cim.calculando} ejecutar={(a) => void ejecutar(a)} hayResultado={!!cim.resultado} vigente={vigente}
                 mostrar={cim.mostrar} setMostrar={cim.setMostrar} combos={cim.resultado?.combinaciones.filter((c) => c.tipo === "servicio").map((c) => c.nombre) ?? []}
                 combo={cim.comboPresion} setCombo={cim.setComboPresion} sinColumnas={!columnas.length} />
    </div>
  );
}

/** Zapata o viga seleccionada: tipo, dimensiones y sección (editables) y, si hay resultado vigente, lo que gobierna. */
function PanelSeleccion({ zapata, viga, res, onTipo, onLados, onQuitar }: {
  zapata: Zapata | null; viga: VigaCimentacion | null; res: ResultadoCimentacion | null; onTipo: (t: TipoZapata) => void;
  onLados: (lx: number, ly: number) => void; onQuitar: () => void;
}) {
  const { seccionesZapata, seccionesViga, asignarSeccion } = useCimentacionStore();
  const [lx, setLx] = useState(""), [ly, setLy] = useState("");
  useEffect(() => { if (zapata) { setLx((zapata.x1 - zapata.x0).toFixed(2)); setLy((zapata.y1 - zapata.y0).toFixed(2)); } }, [zapata]);
  const aplicar = () => {
    const a = parseFloat(lx), b = parseFloat(ly);
    if (zapata && Number.isFinite(a) && Number.isFinite(b) && a >= MIN_LADO && b >= MIN_LADO) onLados(a, b);
  };
  const rz = zapata ? res?.zapatas[zapata.id] : undefined;
  const rv = viga ? res?.vigas[viga.id] : undefined;
  const dim = "text-[var(--sb-text-dim)]";
  const dc = (v: number) => <b className={v > 1 ? "text-[var(--sb-fail)]" : ""}>{v.toFixed(2)}</b>;
  const sel = (valor: string, opciones: string[], id: string) => (
    <select className="sb-input h-[19px] px-0.5 text-[11px]" value={valor} onChange={(e) => asignarSeccion(id, e.target.value)}>
      {opciones.map((n) => <option key={n}>{n}</option>)}
    </select>
  );
  return (
    <div className="absolute left-1.5 top-1.5 flex max-w-[300px] flex-col gap-1 rounded-[3px] border border-[var(--sb-border-strong)] bg-[var(--sb-bg)] p-1.5 text-[11px] shadow">
      {zapata ? (
        <>
          <div className="flex items-center gap-1.5">
            <b>{zapata.id}</b>
            <select className="sb-input h-[19px] px-0.5 text-[11px]" value={zapata.tipo} onChange={(e) => onTipo(e.target.value as TipoZapata)}>
              {(Object.keys(NOMBRE_TIPO_ZAPATA) as TipoZapata[]).map((k) => <option key={k} value={k}>{NOMBRE_TIPO_ZAPATA[k]}</option>)}
            </select>
            {sel(zapata.seccion, seccionesZapata.map((s) => s.nombre), zapata.id)}
          </div>
          <div className="flex items-center gap-1">
            <span className={dim}>X</span>
            <input className="sb-input h-[19px] w-[52px] px-1 text-[11px]" value={lx} onChange={(e) => setLx(e.target.value)} onBlur={aplicar} onKeyDown={(e) => e.key === "Enter" && aplicar()} />
            <span className={dim}>× Y</span>
            <input className="sb-input h-[19px] w-[52px] px-1 text-[11px]" value={ly} onChange={(e) => setLy(e.target.value)} onBlur={aplicar} onKeyDown={(e) => e.key === "Enter" && aplicar()} />
            <span className={dim}>m · h {fmt2(zapata.espesor)}</span>
          </div>
          {rz && (
            <div className="grid grid-cols-[auto_1fr] gap-x-2 border-t border-[var(--sb-border)] pt-1">
              <span className={dim}>Presión</span><span>{rz.presion.max.toFixed(2)} / {rz.presion.admisible.toFixed(2)} kgf/cm² · {dc(rz.presion.dc)}</span>
              <span className={dim}>Contacto</span><span>{(rz.contacto.min * 100).toFixed(0)} % ({(rz.contacto.requerido * 100).toFixed(0)} % mín.)</span>
              <span className={dim}>Asentamiento</span><span>{rz.asentamiento.max.toFixed(2)} cm</span>
              {Object.entries(rz.punzonamiento).map(([k, v]) => (
                <span key={k} className="contents"><span className={dim}>Punzonamiento</span><span>{etiquetaElemento(k)} · {dc(v.dc)}</span></span>
              ))}
              <span className={dim}>Corte X / Y</span><span>{dc(rz.corte.x.dc)} / {dc(rz.corte.y.dc)}</span>
              <span className={dim}>Acero X</span><span>{rz.flexion.x.armado_inf ?? "—"}{rz.flexion.x.armado_sup ? ` · sup. ${rz.flexion.x.armado_sup}` : ""}</span>
              <span className={dim}>Acero Y</span><span>{rz.flexion.y.armado_inf ?? "—"}{rz.flexion.y.armado_sup ? ` · sup. ${rz.flexion.y.armado_sup}` : ""}</span>
            </div>
          )}
          {rz?.fallas.map((f) => <div key={f} className="text-[var(--sb-fail)]">{f}</div>)}
        </>
      ) : viga ? (
        <>
          <div className="flex items-center gap-1.5"><b>{viga.id}</b>{sel(viga.seccion, seccionesViga.map((s) => s.nombre), viga.id)}</div>
          {rv && (
            <div className="grid grid-cols-[auto_1fr] gap-x-2 border-t border-[var(--sb-border)] pt-1">
              <span className={dim}>Mu+ / Mu−</span><span>{rv.mu_pos.toFixed(1)} / {rv.mu_neg.toFixed(1)} tonf·m</span>
              <span className={dim}>Inferior</span><span>{rv.armado_inf ?? "—"}</span>
              <span className={dim}>Superior</span><span>{rv.armado_sup ?? "—"}</span>
              <span className={dim}>Vu / φVc</span><span>{rv.vu.toFixed(1)} / {rv.phi_vc.toFixed(1)} t</span>
              {rv.av_s > 0 && <><span className={dim}>Estribos</span><span>Av/s ≥ {rv.av_s.toFixed(1)} cm²/m</span></>}
            </div>
          )}
          {rv?.fallas.map((f) => <div key={f} className="text-[var(--sb-fail)]">{f}</div>)}
        </>
      ) : null}
      <button className="sb-btn flex h-[20px] items-center justify-center gap-1 text-[11px]" onClick={onQuitar}><Trash2 size={11} /> Borrar</button>
    </div>
  );
}

/** Etiqueta de plano de una columna («T1-C3» → «C3») o placa. */
const etiquetaElemento = (id: string) => id.replace(/^[^-]*-/, "");

/** Cinta de la planta de la base: modelado, motor (Proponer, Verificar, Optimizar) y resultados a mostrar. */
function CintaBase({ herramienta, setHerramienta, z, paso, calculando, ejecutar, hayResultado, vigente, mostrar, setMostrar, combos, combo, setCombo, sinColumnas }: {
  herramienta: HerramientaCim; setHerramienta: (h: HerramientaCim) => void; z: number; paso: string | null;
  calculando: AccionMotor | null; ejecutar: (a: AccionMotor) => void; hayResultado: boolean; vigente: boolean;
  mostrar: MostrarCim; setMostrar: (m: MostrarCim) => void; combos: string[]; combo: string; setCombo: (c: string) => void; sinColumnas: boolean;
}) {
  // Herramientas solo con icono; el nombre va en el tooltip
  const boton = (h: HerramientaCim, icono: ReactNode, titulo: string) => (
    <button title={titulo} aria-label={titulo} onClick={() => setHerramienta(herramienta === h && h !== "seleccionar" ? "seleccionar" : h)}
            className={`flex h-[19px] w-[22px] items-center justify-center rounded-[2px] ${herramienta === h ? "bg-[var(--sb-brand)] text-white" : "hover:bg-[var(--sb-hover-bg,rgba(0,0,0,0.06))]"}`}>
      {icono}
    </button>
  );
  const accion = (a: AccionMotor, texto: string, titulo: string) => (
    <button title={titulo} disabled={!!calculando || sinColumnas} onClick={() => ejecutar(a)}
            className="sb-btn flex h-[19px] items-center gap-1 px-1.5 text-[10.5px] disabled:opacity-50">
      {calculando === a && <Loader2 size={11} className="animate-spin" />}{texto}
    </button>
  );
  const sep = <span className="mx-1 h-[14px] w-px bg-[var(--sb-border)]" />;
  return (
    <div className="flex min-h-[24px] shrink-0 flex-wrap items-center gap-x-[3px] whitespace-nowrap border-t border-[var(--sb-border)] bg-[var(--sb-panel)] px-1.5 text-[10.5px]">
      {boton("seleccionar", <MousePointer2 size={12} />, "Seleccionar")}
      {boton("zapata_punto", <Square size={12} />, "Zapata 1×1")}
      {boton("zapata_rect", <RectangleHorizontal size={12} />, "Zapata rectangular")}
      {boton("viga", <Waypoints size={12} />, "Viga de cimentación")}
      {sep}
      {accion("proponer", "Proponer", "Zapatas aisladas óptimas (y combinadas en las placas)")}
      {accion("verificar", "Verificar", "Analizar y verificar la geometría actual")}
      {accion("optimizar", "Optimizar", "Redimensionar conservando tipos, bordes al ras, combinadas y vigas")}
      {sep}
      <select className="sb-input h-[19px] px-0.5 text-[10.5px]" value={mostrar} disabled={!hayResultado} onChange={(e) => setMostrar(e.target.value as MostrarCim)}>
        {(Object.keys(NOMBRE_MOSTRAR) as MostrarCim[]).map((k) => <option key={k} value={k}>{NOMBRE_MOSTRAR[k]}</option>)}
      </select>
      {mostrar === "presion" && hayResultado && (
        <select className="sb-input h-[19px] px-0.5 text-[10.5px]" value={combo} onChange={(e) => setCombo(e.target.value)}>
          {["Envolvente", ...combos].map((c) => <option key={c}>{c}</option>)}
        </select>
      )}
      {hayResultado && !vigente && <span className="ml-1 text-[var(--sb-label-orange)]">Sin verificar</span>}
      {paso && <span className="ml-2 truncate text-[var(--sb-text-dim)]">{paso}</span>}
      <span className="ml-auto text-[var(--sb-text-dim)]">Base · Z = {z.toFixed(2)} m</span>
    </div>
  );
}
