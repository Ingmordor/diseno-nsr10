// Torsión para las memorias (E.060 11.6), con las mismas fórmulas de motor/core/torsion.py y el acero colocado.

import { TABLA_ACEROS } from "./aceros";

const PHI_T_E060 = 0.85;
const PHI_T_NSR10 = 0.75;
const phiT = (norma?: string) => (norma === "nsr10" ? PHI_T_NSR10 : PHI_T_E060);
/** Diámetros para el acero longitudinal por torsión en las caras laterales. */
const DIAMETROS_AL = ['3/8"', '1/2"', '5/8"', '3/4"'];

export interface DatosTorsion {
  fc: number; fy: number; b: number; h: number; recLibre: number; dbEst: number; areaEst: number; nRamas: number; d: number;
  /** tonf·m: en la zona confinada (o el punto) y en el centro del tramo. */
  Tu: number; TuCentro: number;
  /** tonf */
  Vu: number; Vs: number; VsCentro: number;
  /** cm²: As colocado − As requerido por flexión, arriba y abajo, en la cara izquierda, el centro y la cara derecha. */
  excedentes: { sup: number; inf: number }[];
  /** E.060 11.6.2.2: torsión de compatibilidad, Tu ≤ ϕTcr (ver `torsionCompatibilidad`). */
  compatibilidad?: boolean;
  /** cm: mayor separación de estribos (db ≥ 0.042·s) y diámetro de las barras longitudinales de las esquinas. */
  sEstribo?: number; dbLong?: number;
  /** Norma de diseño ("nsr10" usa ϕt = 0.75; E.060 usa 0.85). */
  norma?: string;
}

export interface ResultadoTorsion {
  Acp: number; Pcp: number; Aoh: number; Ao: number; Ph: number;
  umbral: number; phiTcr: number; requiere: boolean;
  /** kg/cm²: esfuerzo combinado de corte y torsión y su límite. */
  vCombinado: number; vMaximo: number; dc: number;
  /** cm²/cm, por rama (de diseño: 0 si la torsión se desprecia). */
  AtS: number; AtSCentro: number; AvS: number; AvSCentro: number;
  /** cm²/cm, por rama, con el Tu actuante aunque no supere el umbral (lo que pediría la torsión). */
  AtSCalc: number; AtSCalcCentro: number;
  /** cm² */
  AlCalc: number; AlMin: number; AlDiseno: number; excedente: number; AlNeto: number;
  /** Excedente de flexión (cm²) de cada sección: izquierda, centro y derecha; `excedente` es el menor. */
  excedentes: number[];
  /** cm separación por torsión y corte con el estribo actual, y el tope Ph/8 y 30 cm. */
  sTorsion: number; sTorsionCentro: number; sLimite: number;
  /** s (cm) del área mínima de estribos cerrados (11.6.5.2): 2·Ab·fy/(máx(0.2√f'c, 3.5)·bw). */
  sMinimo: number;
  distribucion: string;
  /** Tu de diseño (tonf·m): los de entrada o, con torsión de compatibilidad, mín(Tu, ϕTcr). */
  TuDiseno: number; TuCentroDiseno: number; compatibilidad: boolean;
}

/** Barras por cara lateral que cubren Al/2 con el menor acero, con separación ≤ 30 cm entre las barras superior e inferior y
 *  db ≥ máx(3/8", 0.042·s del estribo) (E.060 11.6.6.2), como DetalladorContinuo._refuerzo_piel. */
function distribucionAl(AlNeto: number, h: number, recLibre: number, dbEst: number, sEstribo: number, dbLong: number): string {
  const porCara = AlNeto / 2, hLibre = h - 2 * (recLibre + dbEst) - dbLong;
  const nSep = Math.max(0, Math.ceil(hLibre / 30 - 1e-9) - 1), dbMin = Math.max(0.95, 0.042 * sEstribo);
  const opciones = DIAMETROS_AL.flatMap((diam) => {
    const { area, diam: db } = TABLA_ACEROS[diam];
    const n = Math.max(nSep, porCara > 1e-3 ? Math.ceil(porCara / area - 1e-9) : 0);
    return n <= 6 && db >= dbMin - 1e-6 ? [{ diam, n, s: hLibre / (n + 1), total: n * area }] : [];
  }).sort((p, q) => p.total - q.total || p.n - q.n);
  const m = opciones[0];
  if (!m) return `${porCara.toFixed(2)} cm² por cara: revisar la sección`;
  if (m.n === 0) return "No hace falta: el excedente de flexión lo cubre";
  return `${m.n}Ø${m.diam} por cara lateral (${m.total.toFixed(2)} cm² ≥ ${porCara.toFixed(2)} cm², cada ${m.s.toFixed(0)} cm)`;
}

/**
 * Propiedades de la sección para torsión (cm, tonf·m): ϕTth umbral bajo el cual la torsión se desprecia (11.6.1),
 * ϕTcr de fisuración, y ϕTn que dan los estribos cerrados colocados (11.6.3.6, θ = 45°) con una rama de área `areaRama`
 * cada `s` cm.
 */
export function propiedadesTorsion(fc: number, fy: number, b: number, h: number, recLibre: number, dbEst: number, norma?: string) {
  const PHI_T = phiT(norma);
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
  const PHI_T = phiT(q.norma);
  const { fc, fy, b, d } = q;
  const { raiz, Acp, Pcp, Aoh, Ph, Ao, umbral, phiTcr } = propiedadesTorsion(fc, fy, b, q.h, q.recLibre, q.dbEst, q.norma);
  const compatibilidad = !!q.compatibilidad;
  const Tu = compatibilidad ? Math.min(q.Tu, phiTcr) : q.Tu, TuCentro = compatibilidad ? Math.min(q.TuCentro, phiTcr) : q.TuCentro;
  const requiere = Math.max(Tu, TuCentro) > umbral;
  const vCombinado = Math.hypot((q.Vu * 1000) / (b * d), (Tu * 1e5 * Ph) / (1.7 * Aoh * Aoh));
  const vMaximo = PHI_T * (0.53 + 2.1) * raiz;
  const AtCalc = (T: number) => (T * 1e5) / (2 * PHI_T * Ao * fy);
  const At = (T: number) => (requiere ? AtCalc(T) : 0);
  const AtS = At(Tu), AtSCentro = At(TuCentro);
  const Av = (Vs: number) => (Vs * 1000) / (fy * d);
  const AvS = Av(q.Vs), AvSCentro = Av(q.VsCentro);
  const sCon = (at: number, av: number) => {
    const total = (2 / q.nRamas) * av + 2 * at;
    return total > 1e-9 ? (2 * q.areaEst) / total : Infinity;
  };
  const AlCalc = AtS * Ph;
  const AlMin = requiere ? Math.max(0, (1.33 * raiz * Acp) / fy - Math.max(AtS, (1.76 * b) / fy) * Ph) : 0;
  const AlDiseno = Math.max(AlCalc, AlMin);
  // Cada sección aprovecha solo lo que le sobra a ella (11.6.3.8) y la piel va corrida: manda la que menos tiene
  const excedentes = q.excedentes.map((e) => Math.max(0, e.sup || 0) + Math.max(0, e.inf || 0));
  const excedente = excedentes.length ? Math.min(...excedentes) : 0;
  const AlNeto = Math.max(0, AlDiseno - excedente);
  return {
    Acp, Pcp, Aoh, Ao, Ph, umbral, phiTcr, requiere, vCombinado, vMaximo, dc: vCombinado / vMaximo, AtS, AtSCentro, AvS, AvSCentro,
    AtSCalc: AtCalc(Tu), AtSCalcCentro: AtCalc(TuCentro),
    AlCalc, AlMin, AlDiseno, excedente, excedentes, AlNeto, sTorsion: sCon(AtS, AvS), sTorsionCentro: sCon(AtSCentro, AvSCentro), sLimite: Math.min(Ph / 8, 30),
    sMinimo: (2 * q.areaEst * fy) / (Math.max(0.2 * raiz, 3.5) * b),
    distribucion: requiere ? distribucionAl(AlNeto, q.h, q.recLibre, q.dbEst, q.sEstribo ?? 0, q.dbLong ?? 1.59) : "No requiere: Tu no supera el umbral",
    TuDiseno: Tu, TuCentroDiseno: TuCentro, compatibilidad,
  };
}

/** Torsión de compatibilidad en el tramo k (la de defecto), salvo que esté marcado de equilibrio: como
 *  DetalladorContinuo._torsion_compatibilidad del motor. */
export function torsionCompatibilidad(cfg: { torsion_por_defecto?: string; tramos_torsion_equilibrio?: number[]; tramos_torsion_compatibilidad?: number[] }, k: number): boolean {
  if ((cfg.tramos_torsion_equilibrio ?? []).includes(k)) return false;
  return (cfg.torsion_por_defecto ?? "compatibilidad") === "compatibilidad" || (cfg.tramos_torsion_compatibilidad ?? []).includes(k);
}
