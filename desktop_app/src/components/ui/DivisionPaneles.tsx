// Divisor entre la sección y los resultados de los diseñadores de columnas y placas: se arrastra; llevado a un borde,
// ese panel se pliega a una pestaña. Doble clic en el divisor o su botón pliega los resultados; al volver a abrirlos
// toman el ancho de siempre, como al abrir el diseñador.
import { useState, type RefObject } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

export type LadoPlegado = "izq" | "der" | null;

/** `inicial`: fracción del ancho para la sección (la de siempre). */
export function useDivision(clave: string, inicial: number, raiz: RefObject<HTMLElement | null>) {
  const leer = () => { try { return Number(localStorage.getItem(clave)) || inicial; } catch { return inicial; } };
  const guardar = (d: number) => { try { localStorage.setItem(clave, String(d)); } catch { /* solo esta sesión */ } };
  const [division, setDivision] = useState(leer);
  const [plegado, setPlegado] = useState<LadoPlegado>(null);
  const abrir = () => { setPlegado(null); setDivision(inicial); guardar(inicial); };
  const arrastrar = (e: React.PointerEvent<HTMLElement>) => {
    const caja = raiz.current?.getBoundingClientRect();
    if (!caja || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const mover = (ev: PointerEvent) => {
      const x = ev.clientX - caja.left;
      if (x < 120) { setPlegado("izq"); return; }
      if (x > caja.width - 120) { setPlegado("der"); return; }
      setPlegado(null);
      setDivision(Math.min(0.8, Math.max(0.2, x / caja.width)));
    };
    const soltar = () => {
      window.removeEventListener("pointermove", mover); window.removeEventListener("pointerup", soltar);
      setDivision((d) => { guardar(d); return d; });
    };
    window.addEventListener("pointermove", mover); window.addEventListener("pointerup", soltar);
  };
  /** Pliega los resultados o, plegado un panel, vuelve a abrirlo con el ancho de siempre. */
  const alternar = () => (plegado ? abrir() : setPlegado("der"));
  return { division, plegado, abrir, arrastrar, alternar };
}

/** El divisor, con un botón para plegar los resultados. */
export function Divisor({ d }: { d: ReturnType<typeof useDivision> }) {
  return (
    <div className="relative w-[5px] shrink-0 cursor-col-resize border-x border-[var(--sb-border)] bg-[var(--sb-panel)] hover:bg-[var(--sb-select-ui)]"
         title="Arrastre para cambiar el ancho; doble clic pliega los resultados" onPointerDown={d.arrastrar} onDoubleClick={d.alternar}>
      <button type="button" title={d.plegado ? "Mostrar los dos paneles" : "Plegar resultados"} onPointerDown={(e) => e.stopPropagation()} onClick={() => d.alternar()}
              className="absolute left-1/2 top-1/2 z-10 flex h-[30px] w-[13px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[3px] border border-[var(--sb-border)] bg-[var(--sb-panel)] text-[var(--sb-text-dim)] hover:bg-[var(--sb-hover-ui)] hover:text-[var(--sb-text)]">
        {d.plegado ? <ChevronLeft size={10} /> : <ChevronRight size={10} />}
      </button>
    </div>
  );
}

/** Panel plegado: una columna delgada con su nombre; un clic lo vuelve a abrir con el ancho de siempre. */
export function PestanaPlegada({ texto, lado, onAbrir }: { texto: string; lado: "izq" | "der"; onAbrir: () => void }) {
  return (
    <button type="button" title={`Mostrar ${texto.toLowerCase()}`} onClick={onAbrir}
            className={`flex w-[20px] shrink-0 flex-col items-center gap-1 bg-[var(--sb-panel)] pt-2 text-[10px] text-[var(--sb-text-dim)] hover:bg-[var(--sb-hover-ui)] hover:text-[var(--sb-text)] ${lado === "izq" ? "border-r" : "border-l"} border-[var(--sb-border)]`}>
      {lado === "izq" ? <ChevronRight size={11} /> : <ChevronLeft size={11} />}
      <span style={{ writingMode: "vertical-rl" }}>{texto}</span>
    </button>
  );
}
