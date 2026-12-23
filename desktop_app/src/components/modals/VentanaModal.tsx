import { Info, Minus, Square, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { IconoApp } from "../layout/TitleBar";

/** Ventanas abiertas, la última encima: Esc cierra solo la de arriba. */
const pilaVentanas: symbol[] = [];

/** ¿La tecla es para la vista de atrás? No con el foco en un campo, una lista o un texto editable, ni con una ventana
 *  modal abierta (la usan los atajos de la app y de las vistas: Ctrl+Z/Y, Supr, Retroceso y Esc). */
export function teclaParaVista(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  const tag = el?.tagName;
  if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || el?.isContentEditable) return false;
  return pilaVentanas.length === 0;
}
const ANCHO_MIN = 320, ALTO_MIN = 200, BORDE = 5;
/** Bordes y esquinas de redimensionado: lados que mueve (n, s, e, o), posición y cursor. */
const ASAS: { lados: string; clase: string; cursor: string }[] = [
  { lados: "n", clase: "left-[6px] right-[6px] top-0", cursor: "ns-resize" },
  { lados: "s", clase: "bottom-0 left-[6px] right-[6px]", cursor: "ns-resize" },
  { lados: "e", clase: "bottom-[6px] right-0 top-[6px]", cursor: "ew-resize" },
  { lados: "o", clase: "bottom-[6px] left-0 top-[6px]", cursor: "ew-resize" },
  { lados: "no", clase: "left-0 top-0", cursor: "nwse-resize" },
  { lados: "se", clase: "bottom-0 right-0", cursor: "nwse-resize" },
  { lados: "ne", clase: "right-0 top-0", cursor: "nesw-resize" },
  { lados: "so", clase: "bottom-0 left-0", cursor: "nesw-resize" },
];
interface Caja { x: number; y: number; w: number; h: number }

/** Ventana de diálogo estilo Windows 11 (modales de la app): arrastrable, maximizable y, si se pide, redimensionable por bordes y esquinas. */
export function VentanaModal({ titulo, ancho, alto, children, pie, onCerrar, maximizable = true, minimizable = true, barra, redimensionable = false }: {
  titulo: string; ancho: number; alto?: number; children: ReactNode; pie?: ReactNode; onCerrar: () => void;
  maximizable?: boolean; minimizable?: boolean; barra?: ReactNode; redimensionable?: boolean;
}) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [caja, setCaja] = useState<Caja | null>(null);
  const [max, setMax] = useState(false);
  const arr = useRef<{ dx: number; dy: number } | null>(null);
  const ajuste = useRef<{ lados: string; cx: number; cy: number; inicio: Caja } | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const id = Symbol();
    pilaVentanas.push(id);
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && pilaVentanas[pilaVentanas.length - 1] === id) { e.stopImmediatePropagation(); onCerrar(); } };
    window.addEventListener("keydown", esc);
    return () => { pilaVentanas.splice(pilaVentanas.indexOf(id), 1); window.removeEventListener("keydown", esc); };
  }, [onCerrar]);

  useEffect(() => {
    const mover = (e: MouseEvent) => {
      if (arr.current) {
        const x = e.clientX - arr.current.dx, y = Math.max(0, e.clientY - arr.current.dy);
        setPos({ x, y });
        setCaja((c) => (c ? { ...c, x, y } : c));
      }
      const a = ajuste.current;
      if (!a) return;
      const dx = e.clientX - a.cx, dy = e.clientY - a.cy;
      let { x, y, w, h } = a.inicio;
      if (a.lados.includes("e")) w = Math.min(window.innerWidth - x, Math.max(ANCHO_MIN, w + dx));
      if (a.lados.includes("s")) h = Math.min(window.innerHeight - y, Math.max(ALTO_MIN, h + dy));
      if (a.lados.includes("o")) { const d = Math.min(w - ANCHO_MIN, Math.max(-x, dx)); x += d; w -= d; }
      if (a.lados.includes("n")) { const d = Math.min(h - ALTO_MIN, Math.max(-y, dy)); y += d; h -= d; }
      setCaja({ x, y, w, h });
    };
    const soltar = () => { arr.current = null; ajuste.current = null; document.body.style.cursor = ""; };
    window.addEventListener("mousemove", mover);
    window.addEventListener("mouseup", soltar);
    return () => { window.removeEventListener("mousemove", mover); window.removeEventListener("mouseup", soltar); };
  }, []);

  const estilo = max ? { left: 0, top: 0, width: "100%", height: "100%" }
    : caja ? { left: caja.x, top: caja.y, width: caja.w, height: caja.h }
    : pos ? { left: pos.x, top: pos.y, width: ancho, height: alto }
    // Centrada en toda la ventana, a lo alto y a lo ancho, con 8 px de aire: nunca más abajo ni cortada
    : { left: `calc(50% - ${ancho / 2}px)`, top: "50%", transform: "translateY(-50%)", width: ancho, height: alto, maxHeight: "calc(100% - 16px)" };

  return (
    <div className="fixed inset-0 z-40">
      <div ref={ref} style={estilo}
           className="absolute flex max-h-full flex-col overflow-hidden rounded-[6px] border border-[var(--sb-border-strong)] bg-[var(--sb-bg)] text-[var(--sb-text)] shadow-[0_8px_32px_rgba(0,0,0,0.28)]">
        {redimensionable && !max && ASAS.map((a) => (
          <div key={a.lados} data-asa={a.lados} className={`absolute z-20 ${a.clase}`}
               style={{ cursor: a.cursor, ...(a.lados.length === 2 ? { width: BORDE + 5, height: BORDE + 5 } : "ns".includes(a.lados) ? { height: BORDE } : { width: BORDE }) }}
               onMouseDown={(e) => {
                 e.preventDefault();
                 const r = ref.current!.getBoundingClientRect();
                 ajuste.current = { lados: a.lados, cx: e.clientX, cy: e.clientY, inicio: { x: r.left, y: r.top, w: r.width, h: r.height } };
                 document.body.style.cursor = a.cursor;
               }} />
        ))}
        <div className="flex h-[30px] shrink-0 items-center pl-2.5"
             onMouseDown={(e) => {
               if (max || (e.target as HTMLElement).closest("button")) return;
               const r = ref.current!.getBoundingClientRect();
               arr.current = { dx: e.clientX - r.left, dy: e.clientY - r.top };
             }}
             onDoubleClick={() => maximizable && setMax(!max)}>
          <IconoApp size={13} />
          <span className="ml-2 flex-1 truncate text-[11px]">{titulo}</span>
          {minimizable && <button type="button" className="flex h-full w-[38px] items-center justify-center hover:bg-[var(--sb-hover-ui)]" title="Minimizar" onClick={onCerrar}><Minus size={12} strokeWidth={1.3} /></button>}
          {maximizable && <button type="button" className="flex h-full w-[38px] items-center justify-center hover:bg-[var(--sb-hover-ui)]" title={max ? "Restaurar" : "Maximizar"} onClick={() => setMax(!max)}><Square size={10} strokeWidth={1.4} /></button>}
          <button type="button" className="flex h-full w-[42px] items-center justify-center hover:bg-[#e81123] hover:text-white" title="Cerrar" onClick={onCerrar}><X size={14} strokeWidth={1.3} /></button>
        </div>
        {barra}
        <div className="sb-scroll min-h-0 flex-1 overflow-auto">{children}</div>
        {pie && <div className="flex shrink-0 items-center gap-2 px-3 pb-3 pt-2">{pie}</div>}
      </div>
    </div>
  );
}

export function Seccion({ titulo, children, className = "" }: { titulo: string; children: ReactNode; className?: string }) {
  return (
    <div className={`mb-3 ${className}`}>
      <div className="mb-1.5 text-[11px] font-semibold">{titulo}</div>
      {children}
    </div>
  );
}

export function InfoTip({ texto }: { texto: string }) {
  return (
    <span title={texto} className="inline-flex cursor-help text-[var(--sb-text-dim)]"><Info size={12} /></span>
  );
}
