import { Minus, Moon, Square, Sun, X } from "lucide-react";
import { useBeamStore } from "../../store/useBeamStore";

export function IconoApp({ size = 16 }: { size?: number }) {
  return (
    <img src="./icono.png" width={size} height={size} alt="" aria-hidden className="shrink-0 rounded-[2px] object-contain" />
  );
}

/** Barra de título propia (ventana sin marco) con el interruptor de tema claro/oscuro. */
export function TitleBar() {
  const tema = useBeamStore((s) => s.tema);
  const setTema = useBeamStore((s) => s.setTema);
  const unidades = useBeamStore((s) => s.unidades);
  const setUnidades = useBeamStore((s) => s.setUnidades);
  const ed = useBeamStore((s) => s.edificio);
  const proyecto = useBeamStore((s) => s.proyecto);
  const win = window.structuralBeam?.window;
  const oscuro = tema === "oscuro";
  return (
    <div className="drag-region flex h-[var(--sb-alto-titulo)] shrink-0 items-center bg-[var(--sb-titlebar)] pl-1.5 text-[11px] text-[var(--sb-titlebar-text)]"
         onDoubleClick={() => win?.toggleMaximize()}>
      <IconoApp size={16} />
      <span className="ml-1.5 font-semibold tracking-tight">STRUCTURAL DESIGN</span>
      <span className="ml-3 truncate text-[10px] text-[var(--sb-titlebar-dim)]">
        {proyecto.nombre ? `${proyecto.nombre}${proyecto.cambios ? " — cambios sin guardar" : ""}` : ed ? `${ed.nombre}${ed.fuente === "etabs" ? " (ETABS)" : ""} — sin guardar` : "sin guardar"}
      </span>
      <div className="flex-1" />
      <div className="no-drag mr-3 flex items-center gap-1">
        <button type="button"
                title={unidades === "SI" ? "Unidades: Sistema Internacional (kN, kN·m, MPa). Clic para cambiar a MKS (tonf, kgf/cm²)." : "Unidades: MKS (tonf, tonf·m, kgf/cm²). Clic para cambiar a SI (kN, MPa)."}
                onClick={() => setUnidades(unidades === "SI" ? "MKS" : "SI")}
                className="rounded border border-white/30 bg-white/10 px-1.5 py-[1px] text-[9.5px] font-semibold tracking-tight hover:bg-white/20">
          {unidades === "SI" ? "SI (kN, MPa)" : "MKS (tonf, kg/cm²)"}
        </button>
      </div>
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
