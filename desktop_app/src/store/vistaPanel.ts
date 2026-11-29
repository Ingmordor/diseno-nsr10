import { createContext, useContext } from "react";
import { useMemo } from "react";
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
