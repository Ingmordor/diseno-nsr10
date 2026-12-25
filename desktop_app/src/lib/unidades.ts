// Capa de conversión de unidades: el motor y el estado interno siempre guardan en MKS
// (tonf, tonf·m, kgf/cm², tonf/m², tonf/m³, cm, m). Esta capa convierte para visualización y entrada.

export type SistemaUnidades = "SI" | "MKS";

/** Aceleración estándar de la gravedad (m/s²): 1 tonf = 9.80665 kN; 1 kgf/cm² = 0.0980665 MPa. */
export const G = 9.80665;

export const aFuerza = (tonf: number, u: SistemaUnidades): number => (u === "SI" ? tonf * G : tonf);
export const deFuerza = (v: number, u: SistemaUnidades): number => (u === "SI" ? v / G : v);

export const aMomento = (tonfm: number, u: SistemaUnidades): number => (u === "SI" ? tonfm * G : tonfm);
export const deMomento = (v: number, u: SistemaUnidades): number => (u === "SI" ? v / G : v);

export const aEsfuerzo = (kgfcm2: number, u: SistemaUnidades): number => (u === "SI" ? (kgfcm2 * G) / 100 : kgfcm2);
export const deEsfuerzo = (v: number, u: SistemaUnidades): number => (u === "SI" ? (v * 100) / G : v);

export const aCargaSup = (tonfm2: number, u: SistemaUnidades): number => (u === "SI" ? tonfm2 * G : tonfm2);
export const deCargaSup = (v: number, u: SistemaUnidades): number => (u === "SI" ? v / G : v);

export const aPesoEsp = (tonfm3: number, u: SistemaUnidades): number => (u === "SI" ? tonfm3 * G : tonfm3);
export const dePesoEsp = (v: number, u: SistemaUnidades): number => (u === "SI" ? v / G : v);

export const aDim = (cm: number, u: SistemaUnidades): number => (u === "SI" ? cm * 10 : cm);
export const deDim = (v: number, u: SistemaUnidades): number => (u === "SI" ? v / 10 : v);

export const uFuerza = (u: SistemaUnidades): string => (u === "SI" ? "kN" : "tonf");
export const uMomento = (u: SistemaUnidades): string => (u === "SI" ? "kN·m" : "tonf·m");
export const uEsfuerzo = (u: SistemaUnidades): string => (u === "SI" ? "MPa" : "kgf/cm²");
export const uCargaSup = (u: SistemaUnidades): string => (u === "SI" ? "kN/m²" : "tonf/m²");
export const uPesoEsp = (u: SistemaUnidades): string => (u === "SI" ? "kN/m³" : "tonf/m³");
export const uDim = (u: SistemaUnidades): string => (u === "SI" ? "mm" : "cm");

/** Formatea un esfuerzo (kgf/cm² interno) con 1 decimal en MPa o 0 decimales en kgf/cm². */
export const fmtEsfuerzo = (kgfcm2: number, u: SistemaUnidades): string =>
  u === "SI" ? `${aEsfuerzo(kgfcm2, u).toFixed(1)} MPa` : `${kgfcm2.toFixed(0)} kgf/cm²`;
