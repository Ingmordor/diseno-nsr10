// Leyenda de los diámetros a la vista en una vista 3D (los colores de lib/coloresSeccion.ts: COLOR_DIAMETRO_3D), abajo a
// la izquierda, de menor a mayor. La misma en el 3D del edificio y en el de cada diseñador.
import type { Refuerzo3D } from "../../lib/armado3d";
import { COLOR_DIAMETRO_3D, diametro3D } from "../../lib/coloresSeccion";

/** Diámetros de unas barras con su color, de menor a mayor. */
export const diametrosALaVista = (barras: Pick<Refuerzo3D, "diametro" | "db">[]): [string, number][] => {
  const usados = new Set(barras.map((r) => diametro3D(r.diametro, r.db).nombre));
  return COLOR_DIAMETRO_3D.filter(([d]) => usados.has(d)).map(([d, , c]) => [d, c]);
};

export function LeyendaDiametros({ diametros }: { diametros: [string, number][] }) {
  if (!diametros.length) return null;
  return (
    <div className="absolute bottom-1.5 left-1.5 z-10 flex flex-wrap items-center gap-x-2 gap-y-[2px] rounded-[3px] border border-[var(--sb-border)] bg-[var(--sb-bg)] px-1.5 py-[3px] text-[10px] text-[var(--sb-text)] shadow-sm">
      {diametros.map(([d, c]) => (
        <span key={d} className="flex items-center gap-1">
          <span className="inline-block h-[3px] w-[14px] rounded-full" style={{ background: `#${c.toString(16).padStart(6, "0")}` }} />Ø{d}
        </span>
      ))}
    </div>
  );
}
