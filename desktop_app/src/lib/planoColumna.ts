// Plano de una columna tal como sale en el cuadro de columnas de AutoCAD (motor: cad/autocad_columna_engine.py, celda):
// la sección a escala real con su concreto, estribos, grapas y barras (cada una del color de su diámetro), las cotas de
// b y h (cotas_seccion) y, debajo, el acero «•8Ø5/8" + •4Ø1/2"» y los estribos «2▢+1◁ Ø3/8": 1@.05; …; R@.20 c/e». En metros, en el sistema de la sección (cm / 100). La vista AUTOCAD de columnas lo dibuja con
// VistaPlanoMuro, como los planos de placas y cimentación.
import { formatoCota } from "./geometria";
import { colorDiametro, H_TEXTO, type PlanoMuro, type TextoPlano, type TrazoPlano, type BarraPlano, type CotaPlano } from "./planoMuro";
import type { ResultadoColumna } from "../types/columnaDTO";

const H = H_TEXTO;
const COTA_ABAJO_CELDA = 0.24, INTERLINEA = 0.15, SEP_COTA = 0.12;
/** Ancho de un tramo de rótulo (cuadro.py, _ancho). */
const ancho = (t: string) => t.length * H * 0.8;

/** «Estribos Ø3/8": 1@0.05, 7@0.075, Rto@0.125» → [«Ø3/8"», «1@.05; 7@.075; R@.125 c/e»] (cuadro.py, texto_distribucion). */
export function textoDistribucion(texto: string): [string, string] {
  const m = /^\s*(?:Estribos|Zuncho|Espiral)?\s*(Ø[^:]+):\s*(.*)$/.exec(texto);
  if (!m) return ["", texto];
  const dist = m[2].replace(/(?<![\d.])0\./g, ".").replace(/Rto@/g, "R@").replace(/, /g, "; ").trim();
  return [m[1].trim(), `${dist} c/e`];
}

export function planoColumna(r: ResultadoColumna): PlanoMuro {
  const s = r.seccion;
  const trazos: TrazoPlano[] = [], barras: BarraPlano[] = [], textos: TextoPlano[] = [], cotas: CotaPlano[] = [];
  const m = (v: number) => v / 100;
  const [cx0, cy0, cx1, cy1] = s.caja.map(m);
  // Sección: concreto, piezas transversales y barras del color de su diámetro
  const contorno: [number, number][] = s.circular
    ? Array.from({ length: 72 }, (_, k) => [m((s.D / 2) * Math.cos((k * Math.PI) / 36)), m((s.D / 2) * Math.sin((k * Math.PI) / 36))])
    : s.contorno.map(([x, y]) => [m(x), m(y)]);
  trazos.push({ capa: "concreto", rol: "contorno", puntos: contorno, cerrado: true, segmentado: false });
  s.piezas.forEach((p) => trazos.push({ capa: "acero", rol: "estribo", puntos: p.puntos.map(([x, y]) => [m(x), m(y)]), cerrado: false, segmentado: false }));
  s.barras.forEach((b) => barras.push({ c: [m(b.x), m(b.y)], r: Math.max(0.006, m(b.db) / 2), color: colorDiametro(b.d) }));
  // Cotas de b (debajo, texto debajo) y h (a la derecha, texto a la derecha)
  if (!s.circular) {
    cotas.push({ vertical: false, a: cx0, b: cx1, pos: cy0 - SEP_COTA, ref: cy0, texto: formatoCota(cx1 - cx0) });
    cotas.push({ vertical: true, a: cy0, b: cy1, pos: cx1 + SEP_COTA, ref: cx1, texto: formatoCota(cy1 - cy0) });
  }
  // Rótulos debajo: acero, estribos y recubrimiento
  const xc = (cx0 + cx1) / 2, y = cy0 - COTA_ABAJO_CELDA - 0.10 - H / 2;
  const grupos = s.texto_acero.split("+").map((g) => g.trim()).filter(Boolean);
  const anchoAcero = grupos.reduce((a, g) => a + 1.6 * H + ancho(g), 0) + (grupos.length - 1) * ancho(" + ");
  let x = xc - anchoAcero / 2;
  grupos.forEach((g, k) => {
    if (k) {
      textos.push({ capa: "rotulos", texto: "+", p: [x + ancho(" + ") / 2, y], altura: "texto", alinear: "centro" });
      x += ancho(" + ");
    }
    const d = /^\d+\s*Ø?(.+)$/.exec(g)?.[1] ?? "";
    barras.push({ c: [x + 0.5 * H, y], r: 0.35 * H, color: colorDiametro(d) });
    textos.push({ capa: "rotulos", texto: g, p: [x + 1.6 * H, y - H / 2], altura: "texto", alinear: "izq" });
    x += 1.6 * H + ancho(g);
  });
  const nGrap = s.piezas.filter((p) => p.tipo === "G").length, nEst = s.piezas.length - nGrap;
  const [dEst, dist] = textoDistribucion(r.confinamiento.texto);
  const ye = y - INTERLINEA, yb = ye - H / 2, lado = 0.8 * H;
  const anchoEst = ancho(String(nEst)) + 1.1 * H + (nGrap ? ancho(`+${nGrap}`) + 1.1 * H : 0) + ancho(` ${dEst}: ${dist}`);
  x = xc - anchoEst / 2;
  textos.push({ capa: "rotulos", texto: String(nEst), p: [x, yb], altura: "texto", alinear: "izq" });
  x += ancho(String(nEst)) + 0.15 * H;
  trazos.push({ capa: "rotulos", rol: "simbolo", puntos: [[x, yb], [x + lado, yb], [x + lado, yb + lado], [x, yb + lado]], cerrado: true, segmentado: false });   // ▢
  x += 0.95 * H;
  if (nGrap) {
    textos.push({ capa: "rotulos", texto: `+${nGrap}`, p: [x, yb], altura: "texto", alinear: "izq" });
    x += ancho(`+${nGrap}`) + 0.15 * H;
    trazos.push({ capa: "rotulos", rol: "simbolo", puntos: [[x + lado, yb], [x, yb + lado / 2], [x + lado, yb + lado]], cerrado: false, segmentado: false });   // ◁
    x += 0.95 * H;
  }
  textos.push({ capa: "rotulos", texto: ` ${dEst}: ${dist}`, p: [x, yb], altura: "texto", alinear: "izq" });
  // Ancho de la celda del cuadro: la sección con sus cotas (0.55 a cada lado) o el rótulo más largo
  const semi = Math.max((cx1 - cx0) / 2 + 0.55, anchoAcero / 2, anchoEst / 2);
  return { nombre: `Columna ${r.label}`, trazos, barras, textos, cotas, escala: 1, caja: [xc - semi, y - INTERLINEA - 0.15, xc + semi, cy1 + 0.15] };
}
