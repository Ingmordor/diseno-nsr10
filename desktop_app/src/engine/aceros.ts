// Tabla de varillas comerciales (idéntica a motor/core/constantes.py).
export const TABLA_ACEROS: Record<string, { area: number; diam: number }> = {
  '1/4"': { area: 0.317, diam: 0.635 },
  '3/8"': { area: 0.71, diam: 0.95 },
  '1/2"': { area: 1.29, diam: 1.27 },
  '5/8"': { area: 1.99, diam: 1.588 },
  '3/4"': { area: 2.84, diam: 1.905 },
  '7/8"': { area: 3.87, diam: 2.222 },
  '1"': { area: 5.1, diam: 2.54 },
  '1 3/8"': { area: 10.06, diam: 3.581 },
  "6mm": { area: 0.28, diam: 0.6 },
  "8mm": { area: 0.5, diam: 0.8 },
};

export const DIAMETROS_POPOVER = ['3/8"', '1/2"', '5/8"', '3/4"', '7/8"', '1"'];
export const DIAMETROS_ESTRIBO = ["6mm", "8mm", '1/4"', '3/8"', '1/2"', '5/8"'];

const ETIQUETAS_NSR10: Record<string, string> = {
  '1/4"': "#2",
  '3/8"': "#3",
  '1/2"': "#4",
  '5/8"': "#5",
  '3/4"': "#6",
  '7/8"': "#7",
  '1"': "#8",
  '1 3/8"': "#11",
};

/** Etiqueta comercial de una barra según la norma: en NSR-10 muestra #3, #4, #5, #6, #7, #8. */
export const etiquetaBarra = (d: string, norma?: string): string =>
  norma === "nsr10" ? (ETIQUETAS_NSR10[d] ?? d) : d;

export const areaBarra = (d: string): number => TABLA_ACEROS[d]?.area ?? 0;
export const diamBarra = (d: string): number => TABLA_ACEROS[d]?.diam ?? 0;
