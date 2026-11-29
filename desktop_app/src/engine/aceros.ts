// Tabla de varillas comerciales (idéntica a motor/core/constantes.py).
export const TABLA_ACEROS: Record<string, { area: number; diam: number }> = {
  '1/4"': { area: 0.317, diam: 0.635 },
  '3/8"': { area: 0.71, diam: 0.95 },
  '1/2"': { area: 1.29, diam: 1.27 },
  '5/8"': { area: 1.99, diam: 1.588 },
  '3/4"': { area: 2.84, diam: 1.905 },
  '1"': { area: 5.1, diam: 2.54 },
  '1 3/8"': { area: 10.06, diam: 3.581 },
  "6mm": { area: 0.28, diam: 0.6 },
  "8mm": { area: 0.5, diam: 0.8 },
};

export const DIAMETROS_POPOVER = ['3/8"', '1/2"', '5/8"', '3/4"', '1"', '1 3/8"'];
export const DIAMETROS_ESTRIBO = ["6mm", "8mm", '1/4"', '3/8"', '1/2"', '5/8"'];

export const areaBarra = (d: string): number => TABLA_ACEROS[d]?.area ?? 0;
export const diamBarra = (d: string): number => TABLA_ACEROS[d]?.diam ?? 0;
