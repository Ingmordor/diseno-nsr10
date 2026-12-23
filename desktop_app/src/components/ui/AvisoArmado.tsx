/** Cuántos elementos de un tipo tienen armado y el botón que diseña los que faltan (vista 3D y pórtico). */
export interface EstadoArmado { total: number; disenadas: number; fallan: number; ocupado: boolean; boton: string; disenar: () => void }

/** Qué parte del armado se ve: diseñados, no verificados (ocultos o en naranja) y el botón para diseñar lo que falta. */
/** `posicion`: clases de ubicación sobre la vista (en el pórtico va bajo el botón «Colores de AutoCAD»). */
export function AvisoArmado({ vigas, columnas, placas = null, verFallas, posicion = "left-1.5 top-1.5" }:
  { vigas: EstadoArmado | null; columnas: EstadoArmado | null; placas?: EstadoArmado | null; verFallas: boolean; posicion?: string }) {
  const fila = (nombre: string, e: EstadoArmado) => (
    <div className="flex items-center gap-1.5">
      <span>{nombre}: {e.disenadas} de {e.total} diseñadas
        {e.fallan > 0 && <span className="text-[var(--sb-label-orange)]"> · {e.fallan} no verifican{verFallas ? " (en naranja)" : " (ocultas)"}</span>}
      </span>
      {e.disenadas < e.total && (
        <button type="button" className="sb-btn h-[17px] px-1.5 text-[10px] disabled:opacity-40" disabled={e.ocupado} onClick={e.disenar}>
          {e.ocupado ? "Diseñando…" : e.boton}
        </button>
      )}
    </div>
  );
  return (
    <div className={`absolute ${posicion} z-10 flex flex-col gap-[2px] rounded-[3px] border border-[var(--sb-border)] bg-[var(--sb-bg)] px-1.5 py-1 text-[10px] text-[var(--sb-text)] shadow-sm`}>
      {vigas && fila("Vigas", vigas)}
      {columnas && fila("Columnas", columnas)}
      {placas && fila("Placas", placas)}
    </div>
  );
}
