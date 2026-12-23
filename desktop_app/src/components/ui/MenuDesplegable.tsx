import { Check } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

export type ItemMenu =
  | { tipo?: "accion"; etiqueta: string; atajo?: string; accion: () => void; deshabilitado?: boolean; marcado?: boolean }
  | { tipo: "separador" };

/** Barra de menús clásica: clic abre, pasar el mouse cambia de menú mientras hay uno abierto. */
export function BarraMenus({ menus }: { menus: { titulo: string; items: ItemMenu[] }[] }) {
  const [abierto, setAbierto] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const cerrar = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setAbierto(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setAbierto(null); };
    // En captura: las vistas (zoom de planta, órbita 3D) detienen la propagación de sus clics
    window.addEventListener("pointerdown", cerrar, true);
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("pointerdown", cerrar, true); window.removeEventListener("keydown", esc); };
  }, []);
  return (
    <div ref={ref} className="flex h-full items-center">
      {menus.map((m, i) => (
        <div key={m.titulo} className="relative h-full">
          <button type="button"
                  className={`h-full px-[7px] text-[11px] ${abierto === i ? "bg-[var(--sb-select-ui)]" : "hover:bg-[var(--sb-hover-ui)]"}`}
                  onMouseDown={(e) => { e.preventDefault(); setAbierto(abierto === i ? null : i); }}
                  onMouseEnter={() => { if (abierto !== null) setAbierto(i); }}>
            {m.titulo}
          </button>
          {abierto === i && (
            <ListaMenu items={m.items} onElegir={() => setAbierto(null)} className="left-0 top-full" />
          )}
        </div>
      ))}
    </div>
  );
}

export function ListaMenu({ items, onElegir, className = "" }: { items: ItemMenu[]; onElegir: () => void; className?: string }) {
  return (
    <div className={`absolute z-50 min-w-[230px] rounded-[4px] border border-[var(--sb-border-strong)] bg-[var(--sb-bg)] py-1 shadow-lg ${className}`}>
      {items.map((it, k) =>
        it.tipo === "separador" ? (
          <div key={k} className="my-1 h-px bg-[var(--sb-border)]" />
        ) : (
          <button key={k} type="button" disabled={it.deshabilitado}
                  className="flex h-[var(--sb-alto-opcion-menu)] w-full items-center gap-2 px-2 text-left text-[11px] hover:bg-[var(--sb-hover-ui)] disabled:opacity-40"
                  onClick={() => { onElegir(); it.accion(); }}>
            <span className="w-3">{it.marcado ? <Check size={11} /> : null}</span>
            <span className="flex-1 whitespace-nowrap pr-2">{it.etiqueta}</span>
            {it.atajo && <span className="text-[10px] text-[var(--sb-text-dim)]">{it.atajo}</span>}
          </button>
        ),
      )}
    </div>
  );
}

export function Separador() {
  return <span className="mx-[3px] text-[11px] leading-none text-[var(--sb-text-dim)]">⋮</span>;
}

export function BotonHerramienta({ children, titulo, onClick, activo = false, deshabilitado = false, marco = false }: {
  children: ReactNode; titulo: string; onClick?: () => void; activo?: boolean; deshabilitado?: boolean; marco?: boolean;
}) {
  return (
    <button type="button" title={titulo} disabled={deshabilitado} onClick={onClick}
            className={`flex h-[18px] min-w-[18px] items-center justify-center rounded-[3px] px-[3px] text-[10.5px] leading-none
              disabled:opacity-35 ${activo || marco ? "border border-[var(--sb-border-strong)]" : "border border-transparent"}
              ${activo ? "bg-[var(--sb-select-ui)]" : "hover:bg-[var(--sb-hover-ui)]"}`}>
      {children}
    </button>
  );
}
