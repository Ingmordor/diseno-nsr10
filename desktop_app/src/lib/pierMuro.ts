// Un muro de sección L, T, C o H llega de ETABS en paños rectangulares con el mismo Pier label. Para seleccionarlo,
// resaltarlo y diseñarlo es UN elemento: todos los paños del mismo pier y nivel comparten una clave de selección.
import type { Placa } from "../types/beamDTO";

const clavePieza = (p: Placa) => `${p.nivel ?? ""}|${p.label}|${p.material ?? "concreto"}`;

/** id de paño → «placa:<id del primer paño de su pier>» (la clave con que se selecciona y resalta el pier entero). */
export function clavesPier(placas: Placa[]): Map<string, string> {
  const primero = new Map<string, string>();
  const out = new Map<string, string>();
  for (const p of placas) {
    const k = clavePieza(p);
    if (!primero.has(k)) primero.set(k, p.id);
    out.set(p.id, `placa:${primero.get(k)}`);
  }
  return out;
}

/** Clave de selección del pier al que pertenece el paño `id` (si no se encuentra, la del propio paño). */
export function clavePierDe(placas: Placa[], id: string): string {
  return clavesPier(placas).get(id) ?? `placa:${id}`;
}
