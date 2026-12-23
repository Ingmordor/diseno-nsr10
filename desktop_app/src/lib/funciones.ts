// Módulos y opciones del programa. Esta versión trae encendidas vigas y escaleras; el código de los demás módulos está
// completo, pero apagado: lo apagado no aparece en la app.
// Para encender un módulo: cambiar aquí su «false» por «true» y volver a compilar (npm run build en desktop_app, o
// Preparar-entorno.bat).
import type { ModoDiseno } from "../types/beamDTO";

/** Qué módulos y opciones están disponibles (vigas, siempre). */
export const FUNCIONES = {
  columnas: false,
  placas: false,
  albanileria: false,
  cimentacion: false,
  losas: false,
  escaleras: true,
  /** «Proyecto E.060 (2026)» en Parámetros de diseño (apagado: visible pero sin poder elegirse) */
  proyectoE060: true,
  modelosAuxiliares: true,
} as const satisfies Record<Exclude<ModoDiseno, "vigas"> | "proyectoE060" | "modelosAuxiliares", boolean>;

/** Vigas siempre; los demás modos según FUNCIONES. */
export const modoDisponible = (m: ModoDiseno): boolean => m === "vigas" || FUNCIONES[m];

/** Armado 3D de los módulos apagados: un proyecto guardado con él encendido se abre sin verlo. */
export const ARMADO_APAGADO: { armadoColumnas?: false; armadoPlacas?: false; armadoCimentacion?: false; armadoLosas?: false } = {
  ...(FUNCIONES.columnas || FUNCIONES.albanileria ? {} : { armadoColumnas: false }),
  ...(FUNCIONES.placas ? {} : { armadoPlacas: false }),
  ...(FUNCIONES.cimentacion ? {} : { armadoCimentacion: false }),
  ...(FUNCIONES.losas ? {} : { armadoLosas: false }),
};
