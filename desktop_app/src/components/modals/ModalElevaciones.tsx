import { useMemo, useState } from "react";
import { useBeamStore } from "../../store/useBeamStore";
import type { Direccion } from "../../types/beamDTO";
import { VentanaModal } from "./VentanaModal";

interface FilaEje { eje: string; direccion: Direccion; porticos: number }

/** Botón elv fuera del detallado: lista de los ejes del modelo para elegir la elevación. Primero las letras y luego los números. */
export function ModalElevaciones() {
  const cerrar = useBeamStore((s) => s.cerrarModal);
  const ed = useBeamStore((s) => s.edificio);
  const actual = useBeamStore((s) => s.ejeElevacion);
  const abrir = useBeamStore((s) => s.abrirElevacionEje);
  const [sel, setSel] = useState<string | null>(actual ? `${actual.direccion}|${actual.eje}` : null);

  const filas = useMemo<FilaEje[]>(() => {
    if (!ed) return [];
    const cuenta = (eje: string, direccion: Direccion) => ed.vigas.filter((v) => v.eje === eje && v.direccion === direccion).length;
    // Un eje de orientación «Y» está a una Y constante: sus vigas corren en dirección X, y viceversa
    const deGrilla = ed.ejes.map<FilaEje>((e) => {
      const direccion: Direccion = e.orientacion === "Y" ? "X" : "Y";
      return { eje: e.nombre, direccion, porticos: cuenta(e.nombre, direccion) };
    });
    const vistos = new Set(deGrilla.map((f) => `${f.direccion}|${f.eje}`));
    const fuera = new Map<string, FilaEje>();
    ed.vigas.forEach((v) => {
      const k = `${v.direccion}|${v.eje}`;
      if (!vistos.has(k)) fuera.set(k, { eje: v.eje, direccion: v.direccion, porticos: cuenta(v.eje, v.direccion) });
    });
    const esNumero = (t: string) => /^\d/.test(t);
    return [...deGrilla, ...fuera.values()].sort((a, b) =>
      Number(esNumero(a.eje)) - Number(esNumero(b.eje)) || a.eje.localeCompare(b.eje, undefined, { numeric: true }));
  }, [ed]);

  const elegida = filas.find((f) => `${f.direccion}|${f.eje}` === sel && f.porticos > 0);
  const aceptar = (f = elegida) => {
    if (!f) return;
    abrir(f.eje, f.direccion);
    cerrar();
  };

  return (
    <VentanaModal titulo="Elevación" ancho={240} maximizable={false} minimizable={false} onCerrar={cerrar}
                  pie={<>
                    <div className="flex-1" />
                    <button type="button" className="sb-btn sb-btn-primary w-[72px]" disabled={!elegida} onClick={() => aceptar()}>Aceptar</button>
                    <button type="button" className="sb-btn w-[72px]" onClick={cerrar}>Cancelar</button>
                  </>}>
      <div className="px-3 py-2 text-[11px]">
        <div className="mb-1.5">Seleccione el eje:</div>
        <div className="sb-scroll max-h-[260px] overflow-y-auto" role="listbox" aria-label="Ejes del modelo">
          {filas.map((f) => {
            const k = `${f.direccion}|${f.eje}`;
            const activo = sel === k;
            return (
              <button key={k} type="button" role="option" aria-selected={activo} disabled={!f.porticos}
                      title={f.porticos ? undefined : "Este eje no tiene vigas"}
                      onClick={() => setSel(k)} onDoubleClick={() => aceptar(f)}
                      className={`block w-full rounded-[2px] px-2 py-[3px] text-left disabled:opacity-40 ${activo ? "bg-[var(--sb-select-ui)]" : "hover:bg-[var(--sb-hover-ui)]"}`}>
                Eje {f.eje}
              </button>
            );
          })}
        </div>
      </div>
    </VentanaModal>
  );
}
