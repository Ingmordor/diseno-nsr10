import { createContext, useContext } from "react";
import { useMemo } from "react";
import { fielGeneral } from "../lib/estiloAutocad";
import { useBeamStore, VISIBLE_INICIAL } from "./useBeamStore";

/** Distribución de las ventanas, para guardarla en el proyecto; la llena el Escritorio. */
/** `reiniciar`: borra la distribución de ventanas; el store las vuelve a abrir en su orden (planta | 3D). */
export const escritorio: { guardar: () => unknown; restaurar: (distribucion: unknown) => void; reiniciar: () => void } = {
  guardar: () => null, restaurar: () => undefined, reiniciar: () => undefined,
};

/** Ventana de vista donde se dibuja el componente: cada una lleva su nivel, su eje y lo que muestra. */
export const VistaContext = createContext<string | null>(null);

export function useVistaPanel() {
  const id = useContext(VistaContext);
  const vista = useBeamStore((s) => s.vistas.find((v) => v.id === id));
  const visible = useBeamStore((s) => s.visible);
  const nivel = useBeamStore((s) => s.nivel);
  const eje = useBeamStore((s) => s.ejeElevacion);
  // Ventanas de proyectos anteriores: lo que no traen toma el valor inicial
  const propia = vista?.visible ?? visible;
  const vis = useMemo(() => ({ ...VISIBLE_INICIAL, ...propia }), [propia]);
  return { id, vis, nivel: vista?.nivel ?? nivel, eje: vista?.eje ?? eje, caja: vista?.caja ?? null };
}

// Plantas de losas y cimentación: el modelo y los resultados son uno solo, pero cada ventana muestra lo suyo («Mostrar»,
// capas, vista AutoCAD fiel o app). Viven en el store del módulo, en `vistas` por id de ventana.

/** Ventana de vista activa: la última que se tocó. */
export const ventanaActiva = (): string => useBeamStore.getState().vistaActiva;

/** Lo que muestra una ventana en un módulo; `fiel` null: la preferencia general de la vista AutoCAD. */
export interface VistaModulo { mostrar: string; fiel: boolean | null }

/** La ventana nueva hereda lo que muestra la activa; lo de una ventana cerrada se olvida. */
export function seguirVentanas<V>(store: { getState: () => { vistas: Record<string, V> }; setState: (p: { vistas: Record<string, V> }) => void }): void {
  useBeamStore.subscribe((s, p) => {
    if (s.vistas === p.vistas) return;
    const v = store.getState().vistas, ids = s.vistas.map((q) => q.id), base = v[p.vistaActiva];
    const nuevas = base ? ids.filter((id) => !v[id] && !p.vistas.some((q) => q.id === id)) : [];
    const cerradas = Object.keys(v).filter((id) => !ids.includes(id));
    if (!nuevas.length && !cerradas.length) return;
    store.setState({ vistas: { ...Object.fromEntries(Object.entries(v).filter(([id]) => ids.includes(id))), ...Object.fromEntries(nuevas.map((id) => [id, base])) } });
  });
}

const plantas = (): string[] => useBeamStore.getState().vistas.filter((v) => v.tipo === "planta").map((v) => v.id);

/** Otra planta sigue en «Modelo», la única vista que se edita: su herramienta y su selección siguen vivas. */
export const otraEnModelo = (vistas: Record<string, VistaModulo>, vista: string): boolean =>
  plantas().some((q) => q !== vista && (vistas[q]?.mostrar ?? "modelo") === "modelo");

/** Vista AutoCAD fiel o app en una ventana. Las demás plantas que seguían la preferencia general se quedan como están:
 *  la elegida pasa a ser la general (la que se recuerda). */
export function conFiel<V extends VistaModulo>(vistas: Record<string, V>, defecto: V, vista: string, fiel: boolean): Record<string, V> {
  const general = fielGeneral();
  const fijas = Object.fromEntries(plantas().map((q) => { const v = vistas[q] ?? defecto; return [q, { ...v, fiel: v.fiel ?? general }]; }));
  return { ...vistas, ...fijas, [vista]: { ...(vistas[vista] ?? defecto), fiel } };
}
