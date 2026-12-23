// Ventana flotante de edición (estribos, barras…): se dibuja sobre toda la app (no la recorta el panel donde se abrió),
// aparece junto a donde se hizo clic pero siempre entera dentro de la pantalla y se puede arrastrar a cualquier parte.
// Fondo opaco; si no cabe en alto, se desplaza por dentro.
import { useLayoutEffect, useRef, useState, type PointerEvent as PE, type ReactNode } from "react";
import { createPortal } from "react-dom";

const MARGEN = 6;
const INTERACTIVOS = "input, select, textarea, button, label, a, [role=button]";

export function VentanaFlotante({ x, y, ancho, children, className = "", centrada = false }: {
  /** Punto de apertura relativo al contenedor (el panel donde se hizo clic), en px. */
  x: number;
  y: number;
  ancho?: number;
  children: ReactNode;
  className?: string;
  /** Ventana grande (una consulta): se abre centrada en la pantalla, no junto al clic. */
  centrada?: boolean;
}) {
  const ancla = useRef<HTMLSpanElement>(null);
  const caja = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const arrastre = useRef<{ dx: number; dy: number } | null>(null);

  const dentro = (left: number, top: number) => {
    const w = caja.current?.offsetWidth ?? ancho ?? 320, h = caja.current?.offsetHeight ?? 200;
    return {
      left: Math.max(MARGEN, Math.min(left, window.innerWidth - w - MARGEN)),
      top: Math.max(MARGEN, Math.min(top, window.innerHeight - h - MARGEN)),
    };
  };

  // Junto al punto de clic, entera en la pantalla (se mide ya dibujada)
  useLayoutEffect(() => {
    const a = ancla.current?.getBoundingClientRect();
    const w = caja.current?.offsetWidth ?? ancho ?? 320, h = caja.current?.offsetHeight ?? 200;
    if (centrada) setPos(dentro((window.innerWidth - w) / 2, (window.innerHeight - h) / 2));
    else if (a) setPos(dentro(a.left, a.top));
  }, [x, y]); // eslint-disable-line react-hooks/exhaustive-deps

  const iniciar = (e: PE<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest(INTERACTIVOS) || !pos) return;
    arrastre.current = { dx: e.clientX - pos.left, dy: e.clientY - pos.top };
    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
  };
  const mover = (e: PE<HTMLDivElement>) => {
    if (arrastre.current) setPos(dentro(e.clientX - arrastre.current.dx, e.clientY - arrastre.current.dy));
  };
  const soltar = () => { arrastre.current = null; };

  return (
    <>
      <span ref={ancla} className="pointer-events-none absolute h-0 w-0" style={{ left: x, top: y }} />
      {createPortal(
        <div ref={caja}
             className={`fixed z-[70] max-h-[calc(100vh-12px)] cursor-move overflow-auto rounded-[4px] border border-[var(--sb-border-strong)] bg-[var(--sb-bg)] p-2.5 text-[11px] text-[var(--sb-text)] shadow-xl ${className}`}
             style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, width: ancho, visibility: pos ? "visible" : "hidden" }}
             title="Arrastre para mover la ventana"
             onPointerDown={iniciar} onPointerMove={mover} onPointerUp={soltar} onPointerCancel={soltar}
             onMouseDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}>
          <div className="cursor-auto">{children}</div>
        </div>,
        document.body,
      )}
    </>
  );
}
