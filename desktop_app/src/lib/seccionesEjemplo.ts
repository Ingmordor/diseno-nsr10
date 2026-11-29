// Secciones de placa de ejemplo, dibujadas como lo haría el usuario (paños, elementos de borde y malla). Cada
// una define: medidas, elementos de borde, barras y sus diámetros, estribos, grapas, malla vertical y horizontal.
// En cm, con y hacia arriba; la app arma el contorno, las barras y las piezas como en cualquier sección dibujada.
import { regenerarArmadoSeccion } from "../store/useMuroStore";
import type { CargaMuro, PanelMuro, SeccionMuro, ZonaBordeMuro } from "../types/muroDTO";

interface Malla { dv: string; sv: number; dh?: string; sh?: number; cortinas?: number; armado?: "interior" | "exterior" }
const pano = (id: string, x1: number, y1: number, x2: number, y2: number, t: number, m: Malla): PanelMuro => ({
  id, x1, y1, x2, y2, t, d_malla_v: m.dv, s_malla_v: m.sv, d_malla_h: m.dh ?? '3/8"', s_malla_h: m.sh ?? 20,
  cortinas: m.cortinas ?? 2, eje_corte: "auto", armado_h: m.armado ?? "exterior",
});

interface Borde {
  panel: string; largo: number; extremo?: 0 | 1; centro?: number;
  /** Diámetros: esquinas, intermedias de la cara b (extremos) y de la cara L (a lo largo). */
  d: string; dEsq?: string; dB?: string; dL?: string;
  /** Separaciones máximas que dan el número de columnas (a lo largo) y de filas (en el espesor). */
  sL: number; sB: number; nEst?: number;
}
const borde = (id: string, t: number, b: Borde): ZonaBordeMuro => ({
  id, panel: b.panel, poligono: [], largo: b.largo, espesor: t, d: b.d, tipo: b.centro !== undefined ? "intermedio" : "extremo",
  d_esquina: b.dEsq ?? b.d, d_borde_b: b.dB ?? b.d, d_borde_L: b.dL ?? b.d, s_b: b.sB, s_L: b.sL,
  d_estribo: '3/8"', s_estribo: 10, rec_libre: 2.5, con_barras: true, n_estribos_cerrados: b.nEst ?? 1,
  extremo: b.extremo ?? 0, centro: b.centro ?? null, grapas_omitidas: [], extras: [],
});

function armar(nombre: string, paneles: PanelMuro[], bordes: [string, Borde][]): SeccionMuro {
  const t = (id: string) => paneles.find((p) => p.id === id)?.t ?? 25;
  const sec: SeccionMuro = { nombre, angulo: 0, origen: [0, 0], poligonos: [], paneles, zonas: bordes.map(([id, b]) => borde(id, t(b.panel), b)), barras: [] };
  regenerarArmadoSeccion(sec);
  return sec;
}

/** Grapa a lo largo de la fila media de una zona de dos columnas (une sus dos barras centrales). */
function grapaFilaMedia(sec: SeccionMuro, zona: string): void {
  const z = sec.zonas.find((q) => q.id === zona);
  const pan = z && sec.paneles.find((p) => p.id === z.panel);
  if (!z || !pan) return;
  const L = Math.hypot(pan.x2 - pan.x1, pan.y2 - pan.y1) || 1, nx = -(pan.y2 - pan.y1) / L, ny = (pan.x2 - pan.x1) / L;
  const medias = sec.barras.filter((b) => b.zona === zona && Math.abs((b.x - pan.x1) * nx + (b.y - pan.y1) * ny) < 1);
  if (medias.length === 2) z.extras = [{ tipo: "G", nombre: `${zona}-X1`, a: [medias[0].x, medias[0].y], b: [medias[1].x, medias[1].y] }];
}

/** Cargas de ejemplo (tonf, tonf·m) proporcionales al área y al tamaño de la sección, para ver P-M, M-φ y verificaciones. */
function cargasEjemplo(sec: SeccionMuro): CargaMuro[] {
  const Ag = sec.paneles.reduce((a, p) => a + Math.hypot(p.x2 - p.x1, p.y2 - p.y1) * p.t, 0);
  const xs = sec.paneles.flatMap((p) => [p.x1, p.x2]), ys = sec.paneles.flatMap((p) => [p.y1, p.y2]);
  const Lx = Math.max(1, (Math.max(...xs) - Math.min(...xs)) / 100), Ly = Math.max(1, (Math.max(...ys) - Math.min(...ys)) / 100);
  const P = (0.03 * 210 * Ag) / 1000;
  const r = (v: number) => Math.round(v * 100) / 100;
  const c = (combo: string, kp: number, m3: number, m2: number, v2: number, v3: number, sismica: boolean): CargaMuro =>
    ({ combo, P: r(kp * P), M3: r(m3 * P * Lx), M2: r(m2 * P * Ly), V2: r(v2 * P), V3: r(v3 * P), ubicacion: "Bottom", sismica });
  return [
    c("1.4CM+1.7CV", 1.0, 0.02, 0.02, 0.02, 0.02, false),
    c("1.25(CM+CV)+SX", 0.85, 0.45, 0.04, 0.1, 0.01, true), c("1.25(CM+CV)-SX", 0.85, -0.45, -0.04, -0.1, -0.01, true),
    c("0.9CM+SX", 0.5, 0.45, 0.04, 0.1, 0.01, true), c("0.9CM-SX", 0.5, -0.45, -0.04, -0.1, -0.01, true),
    c("1.25(CM+CV)+SY", 0.85, 0.04, 0.45, 0.01, 0.1, true), c("1.25(CM+CV)-SY", 0.85, -0.04, -0.45, -0.01, -0.1, true),
    c("0.9CM+SY", 0.5, 0.04, 0.45, 0.01, 0.1, true), c("0.9CM-SY", 0.5, -0.04, -0.45, -0.01, -0.1, true),
  ];
}

/** Las cuatro secciones de ejemplo, armadas y con cargas de ejemplo. */
export function seccionesEjemplo(): { seccion: SeccionMuro; cargas: CargaMuro[] }[] {
  const d1 = '1"';
  // PL-01: C de 2.60 × 4.80 con alas de 0.30 × 0.90 a la izquierda (12Ø1" con 4 grapas) y esquinas en L a la derecha
  // (dos estribos que comparten barras); alma derecha de 0.25 con su malla a ≈ .146
  const pl01 = armar("PL-01", [
    pano("T", 15, 465, 244, 465, 30, { dv: '3/8"', sv: 15, sh: 15 }),
    pano("B", 15, 15, 244, 15, 30, { dv: '3/8"', sv: 15, sh: 15 }),
    pano("AS", 15, 390, 15, 465, 30, { dv: '3/8"', sv: 15, sh: 15 }),
    pano("AI", 15, 15, 15, 90, 30, { dv: '3/8"', sv: 15, sh: 15 }),
    pano("D", 247.5, 0, 247.5, 480, 25, { dv: '3/8"', sv: 15, sh: 15 }),
  ], [
    ["B1", { panel: "AS", extremo: 1, largo: 90, d: d1, sL: 17.5, sB: 25 }],
    ["B2", { panel: "AI", extremo: 0, largo: 90, d: d1, sL: 17.5, sB: 25 }],
    ["B3", { panel: "T", extremo: 1, largo: 34, d: d1, sL: 25, sB: 25 }],
    ["B4", { panel: "D", extremo: 1, largo: 50, d: d1, sL: 20.5, sB: 20 }],
    ["B5", { panel: "B", extremo: 1, largo: 34, d: d1, sL: 25, sB: 25 }],
    ["B6", { panel: "D", extremo: 0, largo: 50, d: d1, sL: 20.5, sB: 20 }],
  ]);
  // PL-02: L de 3.35 × 4.15: ala inferior de 0.35 con bordes de 0.40 (8Ø1") y alma de 0.25 con un borde intermedio y
  // otro en su extremo (6Ø1"); malla Ø5/8" ≈ .23 en el ala y Ø3/8" en el alma
  const pl02 = armar("PL-02", [
    pano("P1", 0, 17.5, 322.5, 17.5, 35, { dv: '5/8"', sv: 25 }),
    pano("P2", 322.5, 17.5, 322.5, 415, 25, { dv: '3/8"', sv: 25 }),
  ], [
    ["B1", { panel: "P1", extremo: 0, largo: 40, d: d1, sL: 16, sB: 15 }],
    ["B2", { panel: "P1", extremo: 1, largo: 40, d: d1, sL: 16, sB: 15 }],
    ["B3", { panel: "P2", centro: 217.5, largo: 40, d: d1, sL: 16, sB: 20 }],
    ["B4", { panel: "P2", extremo: 1, largo: 40, d: d1, sL: 16, sB: 20 }],
  ]);
  // PL-03: muro izquierdo de 0.25 × 2.26 (bordes de 0.40 y 0.70), diafragma superior de 0.10 con malla simple, muro
  // derecho de 0.25 y ala inferior derecha de 1.55 × 0.35 (bordes de 0.35 y 0.25)
  const pl03 = armar("PL-03", [
    pano("I", 12.5, 0, 12.5, 221, 25, { dv: '3/8"', sv: 25 }),
    pano("S", 12.5, 221, 207.5, 221, 10, { dv: '3/8"', sv: 25, sh: 25, cortinas: 1 }),
    pano("D", 207.5, 17.5, 207.5, 221, 25, { dv: '3/8"', sv: 25 }),
    pano("A", 185, 17.5, 340, 17.5, 35, { dv: '5/8"', sv: 25 }),
  ], [
    ["B1", { panel: "I", extremo: 1, largo: 40, d: d1, sL: 16, sB: 20 }],
    ["B2", { panel: "I", extremo: 0, largo: 70, d: d1, dEsq: '3/4"', dL: d1, sL: 15.5, sB: 20 }],
    ["B3", { panel: "D", extremo: 1, largo: 25, d: d1, sL: 20, sB: 20 }],
    ["B4", { panel: "A", extremo: 0, largo: 35, d: d1, dB: '5/8"', sL: 15, sB: 15 }],
    ["B5", { panel: "A", extremo: 1, largo: 25, d: d1, sL: 20, sB: 15 }],
  ]);
  grapaFilaMedia(pl03, "B5");
  // PL-04: L de 1.50 × 2.10 (ala de 0.30, alma de 0.40) con el acero horizontal por fuera y grifado 1:6
  const ext = { armado: "exterior" as const };
  const pl04 = armar("PL-04", [
    pano("P1", 0, 15, 130, 15, 30, { dv: '3/8"', sv: 12.5, ...ext }),
    pano("P2", 130, 15, 130, 210, 40, { dv: '3/8"', sv: 17.5, ...ext }),
  ], [
    ["B1", { panel: "P1", extremo: 0, largo: 40, d: '3/4"', sL: 35, sB: 25 }],
    ["B2", { panel: "P1", extremo: 1, largo: 40, d: '3/4"', sL: 35, sB: 25 }],
    ["B3", { panel: "P2", extremo: 0, largo: 40, d: '3/4"', sL: 35, sB: 35 }],
    ["B4", { panel: "P2", extremo: 1, largo: 50, d: '3/4"', sL: 21, sB: 35 }],
  ]);
  return [pl01, pl02, pl03, pl04].map((seccion) => ({ seccion, cargas: cargasEjemplo(seccion) }));
}
