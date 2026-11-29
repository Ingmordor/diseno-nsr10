// Torsión para las memorias (E.060 11.6), con las mismas fórmulas de motor/core/torsion.py y el acero colocado.

import { TABLA_ACEROS } from "./aceros";

const PHI_T = 0.85;
/** Diámetros para el acero longitudinal por torsión en las caras laterales. */
const DIAMETROS_AL = ['3/8"', '1/2"', '5/8"', '3/4"'];

export interface DatosTorsion {
  fc: number; fy: number; b: number; h: number; recLibre: number; dbEst: number; areaEst: number; nRamas: number; d: number;
  /** tonf·m: en la zona confinada (o el punto) y en el centro del tramo. */
  Tu: number; TuCentro: number;
  /** tonf */
  Vu: number; Vs: number; VsCentro: number;
  /** cm², acero colocado por encima del requerido por flexión, arriba y abajo. */
  excedenteSup: number; excedenteInf: number;
}

export interface ResultadoTorsion {
  Acp: number; Pcp: number; Aoh: number; Ao: number; Ph: number;
  umbral: number; phiTcr: number; requiere: boolean;
  /** kg/cm²: esfuerzo combinado de corte y torsión y su límite. */
  vCombinado: number; vMaximo: number; dc: number;
  /** cm²/cm, por rama. */
  AtS: number; AtSCentro: number; AvS: number; AvSCentro: number;
  /** cm² */
  AlCalc: number; AlMin: number; AlDiseno: number; excedente: number; AlNeto: number;
  /** cm separación por torsión y corte con el estribo actual, y el tope Ph/8 y 30 cm. */
  sTorsion: number; sTorsionCentro: number; sLimite: number;
  distribucion: string;
}

/** Barras por cara lateral que cubren Al/2 con el menor acero, con separación ≤ 30 cm y db ≥ s/24 (E.060 11.6.6.2). */
function distribucionAl(AlNeto: number, h: number, recLibre: number, dbEst: number): string {
  if (AlNeto <= 1e-3) return "No hace falta: el excedente de flexión lo cubre";
  const porCara = AlNeto / 2, hLibre = h - 2 * (recLibre + dbEst);
  const opciones = DIAMETROS_AL.flatMap((diam) => {
    const { area, diam: db } = TABLA_ACEROS[diam];
    const n = Math.max(1, Math.ceil(porCara / area - 1e-9), Math.ceil(hLibre / 30 - 1e-9) - 1);
    const s = hLibre / (n + 1);
    return n <= 5 && db >= Math.max(s / 24, 0.95) ? [{ diam, n, s, total: n * area }] : [];
  }).sort((p, q) => p.total - q.total || p.n - q.n);
  const m = opciones[0];
  return m ? `${m.n}ø${m.diam} por cara lateral (${m.total.toFixed(2)} cm² ≥ ${porCara.toFixed(2)} cm², cada ${m.s.toFixed(0)} cm)` : `${porCara.toFixed(2)} cm² por cara: revisar la sección`;
}

/**
 * Propiedades de la sección para torsión (cm, tonf·m): ϕTth umbral bajo el cual la torsión se desprecia (11.6.1),
 * ϕTcr de fisuración, y ϕTn que dan los estribos cerrados colocados (11.6.3.6, θ = 45°) con una rama de área `areaRama`
 * cada `s` cm.
 */
export function propiedadesTorsion(fc: number, fy: number, b: number, h: number, recLibre: number, dbEst: number) {
  const raiz = Math.sqrt(fc);
  const Acp = b * h, Pcp = 2 * (b + h);
  const c = recLibre + dbEst / 2, bo = Math.max(0, b - 2 * c), ho = Math.max(0, h - 2 * c);
  const Aoh = bo * ho, Ph = 2 * (bo + ho), Ao = 0.85 * Aoh;
  return {
    raiz, Acp, Pcp, Aoh, Ph, Ao,
    umbral: (PHI_T * 0.27 * raiz * Acp * Acp) / Pcp / 1e5,
    phiTcr: (PHI_T * 1.1 * raiz * Acp * Acp) / Pcp / 1e5,
    phiTn: (areaRama: number, s: number) => (s > 0 ? (PHI_T * 2 * Ao * areaRama * fy) / s / 1e5 : 0),
  };
}

export function disenoTorsion(q: DatosTorsion): ResultadoTorsion {
  const { fc, fy, b, d } = q;
  const { raiz, Acp, Pcp, Aoh, Ph, Ao, umbral, phiTcr } = propiedadesTorsion(fc, fy, b, q.h, q.recLibre, q.dbEst);
  const requiere = Math.max(q.Tu, q.TuCentro) > umbral;
  const vCombinado = Math.hypot((q.Vu * 1000) / (b * d), (q.Tu * 1e5 * Ph) / (1.7 * Aoh * Aoh));
  const vMaximo = PHI_T * (0.53 + 2.1) * raiz;
  const At = (T: number) => (requiere ? (T * 1e5) / (2 * PHI_T * Ao * fy) : 0);
  const AtS = At(q.Tu), AtSCentro = At(q.TuCentro);
  const Av = (Vs: number) => (Vs * 1000) / (fy * d);
  const AvS = Av(q.Vs), AvSCentro = Av(q.VsCentro);
  const sCon = (at: number, av: number) => {
    const total = (2 / q.nRamas) * av + 2 * at;
    return total > 1e-9 ? (2 * q.areaEst) / total : Infinity;
  };
  const AlCalc = AtS * Ph;
  const AlMin = requiere ? Math.max(0, (1.33 * raiz * Acp) / fy - Math.max(AtS, (1.76 * b) / fy) * Ph) : 0;
  const AlDiseno = Math.max(AlCalc, AlMin);
  const excedente = Math.max(0, q.excedenteSup) + Math.max(0, q.excedenteInf);
  const AlNeto = Math.max(0, AlDiseno - excedente);
  return {
    Acp, Pcp, Aoh, Ao, Ph, umbral, phiTcr, requiere, vCombinado, vMaximo, dc: vCombinado / vMaximo, AtS, AtSCentro, AvS, AvSCentro,
    AlCalc, AlMin, AlDiseno, excedente, AlNeto, sTorsion: sCon(AtS, AvS), sTorsionCentro: sCon(AtSCentro, AvSCentro), sLimite: Math.min(Ph / 8, 30),
    distribucion: requiere ? distribucionAl(AlNeto, q.h, q.recLibre, q.dbEst) : "No requiere: Tu no supera el umbral",
  };
}
