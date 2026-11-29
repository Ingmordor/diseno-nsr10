import { useEffect, useState } from "react";

/**
 * Indicador de carga: anillo que gira y un texto debajo, centrado en el panel. Aparece tras `retraso` ms para no
 * parpadear cuando el cálculo es casi inmediato. `sobre` lo pone encima del contenido, con un velo.
 */
export function Cargando({ texto, retraso = 150, sobre = false }: { texto: string; retraso?: number; sobre?: boolean }) {
  const [visible, setVisible] = useState(retraso <= 0);
  useEffect(() => {
    if (retraso <= 0) return;
    const t = window.setTimeout(() => setVisible(true), retraso);
    return () => window.clearTimeout(t);
  }, [retraso]);
  if (!visible) return null;
  return (
    <div role="status" aria-live="polite"
         className={`flex flex-col items-center justify-center gap-2 text-[11px] text-[var(--sb-text-dim)] ${sobre ? "absolute inset-0 z-40" : "h-full w-full"}`}
         style={sobre ? { background: "color-mix(in srgb, var(--sb-bg) 70%, transparent)" } : undefined}>
      <svg width={26} height={26} viewBox="0 0 26 26" className="sb-girar">
        <circle cx={13} cy={13} r={10} fill="none" stroke="var(--sb-border)" strokeWidth={2.4} />
        <circle cx={13} cy={13} r={10} fill="none" stroke="var(--sb-brand)" strokeWidth={2.4} strokeLinecap="round" strokeDasharray="18 45" />
      </svg>
      <span>{texto}</span>
    </div>
  );
}
