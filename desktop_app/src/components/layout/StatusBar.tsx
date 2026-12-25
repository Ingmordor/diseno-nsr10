import { useBeamStore } from "../../store/useBeamStore";

export function StatusBar() {
  const mensaje = useBeamStore((s) => s.mensaje);
  const ocupado = useBeamStore((s) => s.ocupado);
  const progreso = useBeamStore((s) => s.progreso);
  const unidades = useBeamStore((s) => s.unidades);
  const norma = useBeamStore((s) => s.config.armado.norma_e060);
  const etqNorma = norma === "nsr10" ? "NSR-10" : norma === "2019" ? "E.060 (2026)" : "E.060 (2009)";
  return (
    <footer className="flex h-[var(--sb-alto-estado)] shrink-0 items-center gap-2 border-t border-[var(--sb-border)] bg-[var(--sb-app)] px-1.5 text-[10px] text-[var(--sb-text-dim)]">
      {ocupado && <span className="sb-pulso h-2 w-2 rounded-full bg-[var(--sb-brand)]" />}
      {progreso && (
        <span className="flex shrink-0 items-center gap-1.5" title={progreso.texto}>
          <span className="h-[7px] w-[140px] overflow-hidden rounded-full bg-[var(--sb-border)]">
            <span className="block h-full rounded-full bg-[var(--sb-brand)] transition-[width] duration-150" style={{ width: `${(100 * progreso.hecho) / Math.max(1, progreso.total)}%` }} />
          </span>
          <span className="tabular-nums">{progreso.hecho} de {progreso.total}</span>
          <span className="max-w-[200px] truncate text-[var(--sb-text-dim)]">{progreso.texto}</span>
        </span>
      )}
      <span className="min-w-0 flex-1 truncate">{mensaje}</span>
      <span className="shrink-0 font-semibold text-[var(--sb-text)]">{etqNorma}</span>
      <span className="shrink-0 border-l border-[var(--sb-border)] pl-2">{unidades === "SI" ? "SI · kN, kN·m, MPa" : "MKS · tonf, tonf·m, kgf/cm²"}</span>
    </footer>
  );
}
