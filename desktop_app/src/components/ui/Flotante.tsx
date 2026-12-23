// Ventana flotante de un editor de sección (placas): se abre junto a lo que se edita —al lado del clic que la abrió,
// del lado que tenga sitio, sin taparlo— y se arrastra a cualquier parte de la ventana. Sin un clic reciente dentro del
// editor (p. ej. al cambiar de herramienta con el teclado), se abre en la zona libre del anfitrión.
import { createContext, useContext, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Contenedor de las ventanas flotantes (toda la ventana del editor) y la zona donde se abren (el panel libre). */
export interface Anfitrion { el: HTMLElement; zona: () => { x: number; y: number; w: number; h: number } }
export const HostFlotantes = createContext<Anfitrion | null>(null);

const MARGEN = 10;
/** Separación entre el clic y la ventana (px): la ventana queda al lado de lo que se edita, no encima. */
const SEPARACION = 18;

/** Alto supuesto de una ventana al abrirse (aún sin medir), para elegir un lado donde quepa entera. */
const ALTO_ESTIMADO = 200;

// Último clic en la app (coordenadas de pantalla) y la caja del elemento dibujado que se tocó: la ventana que se abre por
// ese clic se ubica junto a él, por fuera de su caja (sin taparlo)
let ultimoClic: { x: number; y: number; t: number; caja: DOMRect | null } | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", (e) => {
    const el = e.target instanceof SVGGraphicsElement && !(e.target instanceof SVGSVGElement) ? e.target : null;
    ultimoClic = { x: e.clientX, y: e.clientY, t: performance.now(), caja: el ? el.getBoundingClientRect() : null };
  }, true);
}
const INTERACTIVO = "input, select, textarea, button, label, a, [data-no-arrastre]";

export function Flotante({ children, className = "", ancho, lado = "izq", fila = 0, onClick }: {
  children: ReactNode; className?: string; ancho: number;
  /** Esquina inicial de la zona libre: izquierda o derecha. */
  lado?: "izq" | "der";
  /** Para que dos ventanas abiertas a la vez no se monten: la segunda baja un poco. */
  fila?: number;
  onClick?: (e: React.MouseEvent) => void;
}) {
  const host = useContext(HostFlotantes);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const arrastre = useRef<{ x0: number; y0: number; px: number; py: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  // Posición inicial: junto al clic que la abrió (a su derecha si cabe, si no a su izquierda, dentro del editor); sin clic
  // reciente dentro del editor, en la zona libre (sin anfitrión, sobre el lienzo bajo su cinta)
  const calcular = (): { x: number; y: number } => {
    const caja = host?.el.getBoundingClientRect();
    const c = ultimoClic;
    if (host && caja && c && performance.now() - c.t < 1500 && c.x >= caja.left && c.x <= caja.right && c.y >= caja.top && c.y <= caja.bottom) {
      const W = caja.width, H = caja.height, alto = ALTO_ESTIMADO;
      const cabe = (x: number, y: number) => x >= MARGEN && x + ancho <= W - MARGEN && y >= MARGEN && y + alto <= H - MARGEN;
      const enY = (y: number) => Math.min(Math.max(MARGEN, y + fila * 36), Math.max(MARGEN, H - alto - MARGEN));
      const enX = (x: number) => Math.min(Math.max(MARGEN, x), Math.max(MARGEN, W - ancho - MARGEN));
      // Por fuera de la caja del elemento tocado (si es un elemento acotado, no todo el dibujo), el primer lado donde la
      // ventana entra entera: un elemento horizontal (paño en planta) primero arriba y abajo (las cotas van abajo), uno
      // vertical primero a la derecha y a la izquierda; la ventana se alinea con el clic a lo largo del elemento
      const e = c.caja;
      if (e && e.width > 0 && e.width * e.height < 0.5 * W * H) {
        const l = e.left - caja.left, r = e.right - caja.left, t = e.top - caja.top, b = e.bottom - caja.top;
        const cx = enX(c.x - caja.left - ancho / 2), cy = c.y - caja.top - 14;
        const arriba: [number, number] = [cx, t - SEPARACION - alto], abajo: [number, number] = [cx, b + SEPARACION];
        const der: [number, number] = [r + SEPARACION, cy], izq: [number, number] = [l - SEPARACION - ancho, cy];
        const lados = e.width >= e.height ? [arriba, abajo, der, izq] : [der, izq, arriba, abajo];
        const ok = lados.find(([x, y]) => cabe(x, y));
        if (ok) return { x: ok[0], y: enY(ok[1]) };
      }
      // Sin caja útil: al lado del clic
      const cx = c.x - caja.left, cy = c.y - caja.top;
      return { x: enX(cx + SEPARACION + ancho <= W - MARGEN ? cx + SEPARACION : cx - SEPARACION - ancho), y: enY(cy - 14) };
    }
    const z = host?.zona() ?? { x: 0, y: 34, w: (ref.current?.offsetParent as HTMLElement | null)?.clientWidth ?? 0, h: 0 };
    return { x: lado === "der" && z.w ? z.x + Math.max(MARGEN, z.w - ancho - MARGEN) : z.x + MARGEN, y: z.y + MARGEN + fila * 36 };
  };
  // Se fija al abrir: un clic dentro de la ventana o en el dibujo no la mueve (solo arrastrarla)
  const fija = useRef<{ x: number; y: number } | null>(null);
  if (host && !fija.current) fija.current = calcular();
  const inicial = (): { x: number; y: number } => fija.current ?? calcular();
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as Element).closest(INTERACTIVO)) return;
    const p = pos ?? inicial();
    arrastre.current = { x0: e.clientX, y0: e.clientY, px: p.x, py: p.y };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.stopPropagation();
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const a = arrastre.current;
    if (!a) return;
    const padre = ref.current?.offsetParent as HTMLElement | null, el = ref.current;
    const maxX = padre && el ? padre.clientWidth - el.offsetWidth : Infinity, maxY = padre && el ? padre.clientHeight - 24 : Infinity;
    setPos({ x: Math.min(Math.max(0, a.px + e.clientX - a.x0), Math.max(0, maxX)), y: Math.min(Math.max(0, a.py + e.clientY - a.y0), Math.max(0, maxY)) });
  };
  const up = () => { arrastre.current = null; };

  const p = pos ?? inicial();
  const estilo: CSSProperties = { left: p.x, top: p.y, width: ancho };
  const ventana = (
    <div ref={ref} style={estilo} onPointerDown={down} onPointerMove={move} onPointerUp={up} onClick={onClick}
         className={`pointer-events-auto absolute z-20 cursor-move rounded-[4px] border border-[var(--sb-border)] bg-[var(--sb-bg)] p-2 shadow-lg ${className}`}>
      {children}
    </div>
  );
  return host ? createPortal(ventana, host.el) : ventana;
}
