import { useMemo, useState } from "react";
import { seccionDeSecundaria, seccionDeViga, useBeamStore } from "../../store/useBeamStore";
import { VentanaModal } from "./VentanaModal";

interface FilaSeccion { nombre: string; b: number; h: number; vigas: number; niveles: number }

/** Quita del modelo las secciones que son artificios de ETABS (p. ej. «HILO» o brazos rígidos). */
export function ModalSeccionesVigas() {
  const cerrar = useBeamStore((s) => s.cerrarModal);
  const ed = useBeamStore((s) => s.edificioOriginal);
  const excluidasIni = useBeamStore((s) => s.seccionesExcluidas);
  const aplicar = useBeamStore((s) => s.aplicarSeccionesExcluidas);
  const [excluidas, setExcluidas] = useState<Set<string>>(() => new Set(excluidasIni));

  const filas = useMemo<FilaSeccion[]>(() => {
    if (!ed) return [];
    const m = new Map<string, { b: number; h: number; vigas: number; niveles: Set<string> }>();
    const sumar = (nombre: string, b: number, h: number, nivel: string) => {
      const f = m.get(nombre) ?? { b, h, vigas: 0, niveles: new Set<string>() };
      f.vigas += 1;
      f.niveles.add(nivel);
      m.set(nombre, f);
    };
    ed.vigas.forEach((v) => sumar(seccionDeViga(v), v.b, v.h, v.nivel));
    (ed.vigas_secundarias ?? []).forEach((s) => sumar(seccionDeSecundaria(s), s.b, s.h, s.nivel));
    return [...m.entries()].map(([nombre, f]) => ({ nombre, b: f.b, h: f.h, vigas: f.vigas, niveles: f.niveles.size }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre));
  }, [ed]);

  const alternar = (n: string) => setExcluidas((prev) => {
    const s = new Set(prev);
    if (s.has(n)) s.delete(n); else s.add(n);
    return s;
  });
  const dim = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

  return (
    <VentanaModal titulo="Secciones de vigas" ancho={460} maximizable={false} minimizable={false} onCerrar={cerrar}
                  pie={<>
                    <button type="button" className="sb-btn" onClick={() => setExcluidas(new Set())}>Todas</button>
                    <button type="button" className="sb-btn" onClick={() => setExcluidas(new Set(filas.map((f) => f.nombre)))}>Ninguna</button>
                    <div className="flex-1" />
                    <button type="button" className="sb-btn sb-btn-primary w-[80px]" onClick={() => aplicar([...excluidas])}>Aceptar</button>
                    <button type="button" className="sb-btn w-[80px]" onClick={cerrar}>Cancelar</button>
                  </>}>
      <div className="px-3 py-2 text-[11px]">
        <p className="mb-2 text-[var(--sb-text-dim)]">
          Desmarque las secciones que son artificios del modelo de ETABS (p. ej. «HILO» o brazos rígidos): se quitan del modelo.
          No forman pórticos, no sirven de apoyo a otras vigas y no se dibujan en planta, 3D, elevación ni plano.
        </p>
        <div className="sb-scroll max-h-[300px] overflow-y-auto rounded-[3px] border border-[var(--sb-border)]">
          {filas.map((f, i) => (
            <label key={f.nombre} className={`flex cursor-pointer items-center gap-2 px-2 py-[5px] ${i % 2 ? "bg-[var(--sb-panel)]" : ""}`}>
              <input type="checkbox" className="sb-check" checked={!excluidas.has(f.nombre)} onChange={() => alternar(f.nombre)} />
              <span className="flex-1 font-semibold">{f.nombre}</span>
              <span className="w-[80px] text-[var(--sb-text-dim)]">{dim(f.b)}×{dim(f.h)} cm</span>
              <span className="w-[120px] text-right text-[var(--sb-text-dim)]">{f.vigas} vigas · {f.niveles} {f.niveles === 1 ? "nivel" : "niveles"}</span>
            </label>
          ))}
          {!filas.length && <p className="px-2 py-3 text-[var(--sb-text-dim)]">No hay un modelo cargado.</p>}
        </div>
      </div>
    </VentanaModal>
  );
}
