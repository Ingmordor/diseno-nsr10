import { Minus, Moon, Square, Sun, X } from "lucide-react";
import { useBeamStore } from "../../store/useBeamStore";

export function IconoApp({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden>
      <rect x="1" y="1" width="14" height="14" rx="3" fill="#2f5d9c" stroke="#fff" strokeWidth="1" />
      <rect x="3.5" y="5.5" width="9" height="5" fill="none" stroke="#fff" strokeWidth="1.4" />
      <path d="M3.5 8h9" stroke="#fff" strokeWidth="0.9" />
    </svg>
  );
}

/** Barra de título propia (ventana sin marco) con el interruptor de tema claro/oscuro. */
export function TitleBar() {
  const tema = useBeamStore((s) => s.tema);
  const setTema = useBeamStore((s) => s.setTema);
  const ed = useBeamStore((s) => s.edificio);
  const proyecto = useBeamStore((s) => s.proyecto);
  const win = window.structuralBeam?.window;
  const oscuro = tema === "oscuro";
  return (
    <div className="drag-region flex h-[var(--sb-alto-titulo)] shrink-0 items-center bg-[var(--sb-titlebar)] pl-1.5 text-[11px] text-[var(--sb-titlebar-text)]"
         onDoubleClick={() => win?.toggleMaximize()}>
      <IconoApp />
      <span className="ml-1.5 font-semibold tracking-tight">STRUCTURAL DESIGN</span>
      <span className="ml-3 truncate text-[10px] text-[var(--sb-titlebar-dim)]">
        {proyecto.nombre ? `${proyecto.nombre}${proyecto.cambios ? " — cambios sin guardar" : ""}` : ed ? `${ed.nombre}${ed.fuente === "etabs" ? " (ETABS)" : ""} — sin guardar` : "sin guardar"}
      </span>
      <div className="flex-1" />
      <div className="no-drag mr-4 flex items-center gap-1.5">
        <Sun size={12} strokeWidth={1.6} className={oscuro ? "opacity-50" : ""} />
        <button type="button" title={oscuro ? "Tema claro" : "Tema oscuro"} onClick={() => setTema(oscuro ? "claro" : "oscuro")}
                className="relative h-[13px] w-[26px] rounded-full bg-white shadow-inner">
          <span className="absolute top-[2px] h-[9px] w-[9px] rounded-full bg-[var(--sb-titlebar)] transition-all"
                style={{ left: oscuro ? 15 : 2 }} />
        </button>
        <Moon size={12} strokeWidth={1.6} className={oscuro ? "" : "opacity-60"} />
      </div>
      <div className="no-drag flex h-full items-stretch">
        <button type="button" className="flex w-[34px] items-center justify-center hover:bg-white/15" title="Minimizar" onClick={() => win?.minimize()}>
          <Minus size={12} strokeWidth={1.4} />
        </button>
        <button type="button" className="flex w-[34px] items-center justify-center hover:bg-white/15" title="Maximizar" onClick={() => win?.toggleMaximize()}>
          <Square size={9} strokeWidth={1.6} />
        </button>
        <button type="button" className="flex w-[34px] items-center justify-center hover:bg-[#e81123] hover:text-white" title="Cerrar" onClick={() => win?.close()}>
          <X size={13} strokeWidth={1.4} />
        </button>
      </div>
    </div>
  );
}
