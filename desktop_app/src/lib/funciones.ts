// Funciones en desarrollo: muros de concreto armado (placas), albañilería, cimentación y modelos auxiliares de ETABS.
// Vienen apagadas. Para encenderlas, crear el archivo desktop_app/.env.local con la línea
//     VITE_FUNCIONES_EN_DESARROLLO=1
// y volver a compilar (npm run build) o abrir con npm run electron:dev. Ese archivo es local: no se sube al repositorio.
import type { ModoDiseno } from "../types/beamDTO";

export const EN_DESARROLLO = import.meta.env.VITE_FUNCIONES_EN_DESARROLLO === "1";

/** Qué funciones en desarrollo están disponibles. */
export const FUNCIONES = {
  placas: EN_DESARROLLO,
  albanileria: EN_DESARROLLO,
  cimentacion: EN_DESARROLLO,
  modelosAuxiliares: EN_DESARROLLO,
} as const;

/** Vigas y columnas siempre; los demás modos solo con las funciones en desarrollo encendidas. */
export const modoDisponible = (m: ModoDiseno): boolean => m === "vigas" || m === "columnas" || FUNCIONES[m];
