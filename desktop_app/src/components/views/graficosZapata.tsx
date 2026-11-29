// Gráficos de la zapata que comparten el panel «Zapata» y su memoria de cálculo (como graficosMuro.tsx):
// - presiones de contacto (servicio y última) por cada eje del elemento, con las flechas del suelo;
// - corte en una dirección: sección a d de la cara, área cargada y Vu frente a φVc;
// - punzonamiento: perímetro crítico a d/2 en planta (área A0 sombreada) y su elevación;
// - flexión: momentos de diseño a lo ancho, con Mu en la cara.
// Cada gráfico es un <g> de w × h dibujado con la paleta de la app o con la de la memoria (blanco y negro).
import type { ReactNode } from "react";
import { COLOR_SECCION } from "../../lib/coloresSeccion";
import { fmt2 } from "../../lib/geometria";
import type { P2 } from "../../lib/piezasTransversales";
import type { ResultadoZapata } from "../../types/cimentacionDTO";

export interface PaletaZapata {
  texto: string; tenue: string; fs: number; fuente?: string;
  concreto: string; borde: string; presion: string; rellenoPresion: string; critico: string; rellenoCritico: string;
  momento: string; rellenoMomento: string; resistente: string;
}

export const PALETA_ZAPATA_APP: PaletaZapata = {
  texto: "var(--sb-text)", tenue: "var(--sb-text-dim)", fs: 10,
  concreto: COLOR_SECCION.concreto, borde: COLOR_SECCION.borde, presion: "#c2410c", rellenoPresion: "rgba(234,138,26,0.18)",
  critico: "#dc2626", rellenoCritico: "rgba(220,38,38,0.16)", momento: "#2563eb", rellenoMomento: "rgba(37,99,235,0.14)", resistente: "var(--sb-phi)",
};

export const PALETA_ZAPATA_MEMORIA: PaletaZapata = {
  texto: "#000", tenue: "#333", fs: 11, fuente: "serif",
  concreto: "#e6e6e6", borde: "#000", presion: "#000", rellenoPresion: "#ededed",
  critico: "#000", rellenoCritico: "#cfcfcf", momento: "#000", rellenoMomento: "#e3e3e3", resistente: "#555",
};

/** Zapata en coordenadas locales (origen en su esquina inferior izquierda) con las huellas de sus elementos. */
export interface GeoZapata { Lx: number; Ly: number; h: number; x0: number; y0: number; piezas: P2[][] }

const caja = (pz: P2[]) => [Math.min(...pz.map((q) => q[0])), Math.min(...pz.map((q) => q[1])), Math.max(...pz.map((q) => q[0])), Math.max(...pz.map((q) => q[1]))];
/** Caras del primer elemento en la dirección (local). */
const caras = (g: GeoZapata, dir: "x" | "y"): [number, number] => {
  if (!g.piezas.length) return dir === "x" ? [g.Lx / 2, g.Lx / 2] : [g.Ly / 2, g.Ly / 2];
  const cs = g.piezas.map(caja);
  return dir === "x" ? [Math.min(...cs.map((c) => c[0])), Math.max(...cs.map((c) => c[2]))] : [Math.min(...cs.map((c) => c[1])), Math.max(...cs.map((c) => c[3]))];
};

function Titulo({ w, p, children, sub }: { w: number; p: PaletaZapata; children: ReactNode; sub?: ReactNode }) {
  return (
    <g fontFamily={p.fuente}>
      <text x={w / 2} y={14} fontSize={p.fs + 1} textAnchor="middle" fill={p.texto} fontWeight={600}>{children}</text>
      {sub && <text x={w / 2} y={27} fontSize={p.fs - 1} textAnchor="middle" fill={p.tenue}>{sub}</text>}
    </g>
  );
}

/** Elevación de la zapata en una dirección: escala horizontal común a todos los gráficos de elevación. */
function elevacion(g: GeoZapata, dir: "x" | "y", w: number, h: number) {
  const L = dir === "x" ? g.Lx : g.Ly;
  const ml = 56, mr = 56;
  const k = (w - ml - mr) / L;
  const hz = Math.min(42, Math.max(18, g.h * k));                   // alto dibujado de la zapata (px), legible
  const yTop = Math.min(Math.max(70, h * 0.32), h - hz - 112), yBot = yTop + hz;
  return { L, k, X: (s: number) => ml + s * k, yTop, yBot, hz };
}

function Cuerpo({ g, dir, e, p }: { g: GeoZapata; dir: "x" | "y"; e: ReturnType<typeof elevacion>; p: PaletaZapata }) {
  const [a, b] = caras(g, dir);
  return (
    <g>
      <rect x={e.X(0)} y={e.yTop} width={e.X(e.L) - e.X(0)} height={e.yBot - e.yTop} fill={p.concreto} stroke={p.borde} strokeWidth={1} />
      {a < b && <rect x={e.X(a)} y={e.yTop - 38} width={e.X(b) - e.X(a)} height={38} fill={p.concreto} stroke={p.borde} strokeWidth={1} />}
    </g>
  );
}

/** Cota horizontal simple (marcas oblicuas), texto arriba. */
function CotaH({ x1, x2, y, texto, p }: { x1: number; x2: number; y: number; texto: string; p: PaletaZapata }) {
  return (
    <g stroke={p.tenue} strokeWidth={0.8} fontFamily={p.fuente}>
      <line x1={x1} y1={y} x2={x2} y2={y} />
      {[x1, x2].map((x) => <line key={x} x1={x - 3} y1={y + 3} x2={x + 3} y2={y - 3} />)}
      <text x={(x1 + x2) / 2} y={y - 3} fontSize={p.fs - 1} textAnchor="middle" fill={p.tenue} stroke="none">{texto}</text>
    </g>
  );
}

/** Diagrama de presión bajo la zapata con flechas del suelo; devuelve también la escala para sombrear tramos. */
function DiagramaPresion({ perfil, e, p, unidad, sombra }: { perfil: [number, number][]; e: ReturnType<typeof elevacion>; p: PaletaZapata; unidad: string; sombra?: [number, number] }) {
  const qmax = Math.max(1e-9, ...perfil.map((q) => q[1]));
  const kq = 58 / qmax;
  const Y = (q: number) => e.yBot + 8 + q * kq;
  const pts = perfil.map(([s, q]) => `${e.X(s)},${Y(q)}`);
  const poli = `${e.X(perfil[0][0])},${e.yBot + 8} ${pts.join(" ")} ${e.X(perfil[perfil.length - 1][0])},${e.yBot + 8}`;
  const nFl = Math.max(6, Math.round((e.X(e.L) - e.X(0)) / 14));
  const flechas = Array.from({ length: nFl + 1 }, (_, i) => (e.L * i) / nFl);
  const qEn = (s: number) => {
    const j = perfil.findIndex((q) => q[0] >= s);
    if (j <= 0) return perfil[Math.max(0, j)][1];
    const [s0, q0] = perfil[j - 1], [s1, q1] = perfil[j];
    return q0 + ((q1 - q0) * (s - s0)) / Math.max(1e-9, s1 - s0);
  };
  const ext = [perfil[0], perfil[perfil.length - 1]];
  const imax = perfil.reduce((m, q, i) => (q[1] > perfil[m][1] ? i : m), 0);
  return (
    <g fontFamily={p.fuente}>
      <polygon points={poli} fill={p.rellenoPresion} stroke={p.presion} strokeWidth={1} />
      {sombra && (() => {
        const tramo = perfil.filter(([s]) => s >= sombra[0] - 1e-6 && s <= sombra[1] + 1e-6);
        const a = Math.max(sombra[0], perfil[0][0]), b = Math.min(sombra[1], perfil[perfil.length - 1][0]);
        const pp = [[a, qEn(a)], ...tramo, [b, qEn(b)]].map(([s, q]) => `${e.X(s)},${Y(q)}`);
        return <polygon points={`${e.X(a)},${e.yBot + 8} ${pp.join(" ")} ${e.X(b)},${e.yBot + 8}`} fill={p.rellenoCritico} stroke="none" />;
      })()}
      {flechas.map((s) => { const q = qEn(s); return q > qmax * 0.02 ? (
        <g key={s} stroke={p.presion} strokeWidth={0.7}>
          <line x1={e.X(s)} y1={Y(q)} x2={e.X(s)} y2={e.yBot + 1} />
          <path d={`M${e.X(s) - 2.2},${e.yBot + 5} L${e.X(s)},${e.yBot + 1} L${e.X(s) + 2.2},${e.yBot + 5}`} fill="none" />
        </g>) : null; })}
      {ext.map(([s, q], i) => (
        <text key={i} x={e.X(s) + (i ? 4 : -4)} y={Y(q) + 4} fontSize={p.fs - 1} textAnchor={i ? "start" : "end"} fill={p.texto}>{fmt2(q)}</text>
      ))}
      {imax > 0 && imax < perfil.length - 1 && <text x={e.X(perfil[imax][0])} y={Y(perfil[imax][1]) + 12} fontSize={p.fs - 1} textAnchor="middle" fill={p.texto}>{fmt2(perfil[imax][1])}</text>}
      <text x={e.X(e.L) + 4} y={e.yBot + 10} fontSize={p.fs - 2} fill={p.tenue}>{unidad}</text>
    </g>
  );
}

/** Presión de contacto (servicio o última) por el eje del elemento en una dirección. */
export function GraficoPresion({ r, g, dir, clave, w, h, p = PALETA_ZAPATA_APP }: {
  r: ResultadoZapata; g: GeoZapata; dir: "x" | "y"; clave: "servicio" | "ultima"; w: number; h: number; p?: PaletaZapata;
}) {
  const pf = r.perfiles?.[clave];
  const perfil = (pf?.[dir] ?? []) as [number, number][];
  const e = elevacion(g, dir, w, h);
  const serv = clave === "servicio";
  return (
    <g>
      <Titulo w={w} p={p} sub={pf?.combo}>{serv ? "Presión de servicio" : "Presión última"} en {dir.toUpperCase()}</Titulo>
      <Cuerpo g={g} dir={dir} e={e} p={p} />
      {perfil.length > 1 && <DiagramaPresion perfil={perfil} e={e} p={p} unidad={serv ? "kgf/cm²" : "tonf/m²"} />}
      <CotaH x1={e.X(0)} x2={e.X(e.L)} y={e.yBot + 96} texto={fmt2(e.L)} p={p} />
    </g>
  );
}

/** Corte en una dirección: sección a d de la cara, área cargada más allá y Vu frente a φVc. */
export function GraficoCorte({ r, g, dir, w, h, p = PALETA_ZAPATA_APP }: {
  r: ResultadoZapata; g: GeoZapata; dir: "x" | "y"; w: number; h: number; p?: PaletaZapata;
}) {
  const c = r.corte[dir];
  const perfil = (r.perfiles?.ultima?.[dir] ?? []) as [number, number][];
  const e = elevacion(g, dir, w, h);
  const origen = dir === "x" ? g.x0 : g.y0;
  const sec = c.seccion !== null && c.seccion !== undefined ? c.seccion - origen : null;
  const [a, b] = caras(g, dir);
  const derecha = sec !== null && sec > (a + b) / 2;
  const sombra: [number, number] | undefined = sec === null ? undefined : derecha ? [sec, e.L] : [0, sec];
  return (
    <g fontFamily={p.fuente}>
      <Titulo w={w} p={p} sub={c.combo}>Corte en una dirección · {dir.toUpperCase()}</Titulo>
      <Cuerpo g={g} dir={dir} e={e} p={p} />
      {perfil.length > 1 && <DiagramaPresion perfil={perfil} e={e} p={p} unidad="tonf/m²" sombra={sombra} />}
      {sec !== null && (
        <g>
          <line x1={e.X(sec)} y1={e.yTop - 46} x2={e.X(sec)} y2={e.yBot + 74} stroke={p.critico} strokeWidth={1} strokeDasharray="5 3" />
          <CotaH x1={e.X(derecha ? b : sec)} x2={e.X(derecha ? sec : a)} y={e.yTop - 50} texto={`d = ${fmt2(r.d)}`} p={p} />
        </g>
      )}
      <text x={w / 2} y={e.yBot + 100} fontSize={p.fs} textAnchor="middle" fill={p.texto}>
        Vu = {c.vu.toFixed(1)} t · φVc = {c.phi_vn.toFixed(1)} t · D/C = {c.dc.toFixed(2)}
      </text>
    </g>
  );
}

/** Punzonamiento: planta con el perímetro crítico (A0 sombreada) y elevación con la sección a d/2. */
export function GraficoPunzonamiento({ r, g, w, h, p = PALETA_ZAPATA_APP }: {
  r: ResultadoZapata; g: GeoZapata; w: number; h: number; p?: PaletaZapata;
}) {
  const entrada = Object.entries(r.punzonamiento)[0];
  const k = Math.min((w * 0.55 - 40) / g.Lx, (h - 90) / g.Ly);
  const ox = 30, oy = 40 + g.Ly * k;
  const X = (x: number) => ox + x * k, Y = (y: number) => oy - y * k;
  const pol = (pz: P2[]) => pz.map((q) => `${X(q[0])},${Y(q[1])}`).join(" ");
  const pz = entrada?.[1];
  const cc = pz ? [pz.caja[0] - g.x0, pz.caja[1] - g.y0, pz.caja[2] - g.x0, pz.caja[3] - g.y0] : null;
  // Elevación a la derecha
  const e = { x0: X(g.Lx) + 40, x1: w - 20 };
  const ke = (e.x1 - e.x0) / g.Lx;
  const XE = (s: number) => e.x0 + s * ke;
  const yT = 70 + 38, hz = Math.min(42, Math.max(18, g.h * ke)), yB = yT + hz;
  const [a, b] = caras(g, "x");
  return (
    <g fontFamily={p.fuente}>
      <Titulo w={w} p={p} sub={pz?.combo}>Punzonamiento{entrada ? ` · ${entrada[0].replace(/^[^-]*-/, "")}` : ""}</Titulo>
      <rect x={X(0)} y={Y(g.Ly)} width={g.Lx * k} height={g.Ly * k} fill={p.concreto} stroke={p.borde} strokeWidth={1} />
      {cc && <rect x={X(cc[0])} y={Y(cc[3])} width={(cc[2] - cc[0]) * k} height={(cc[3] - cc[1]) * k} fill={p.rellenoCritico} stroke={p.critico} strokeWidth={1} strokeDasharray="5 3" />}
      {g.piezas.map((q, i) => <polygon key={i} points={pol(q)} fill={p.borde} fillOpacity={0.55} stroke={p.borde} strokeWidth={1} />)}
      {cc && <>
        <CotaH x1={X(cc[0])} x2={X(cc[2])} y={Y(cc[1]) + 14} texto={fmt2(cc[2] - cc[0])} p={p} />
        <text x={X(g.Lx / 2)} y={Y(0) + 34} fontSize={p.fs - 1} textAnchor="middle" fill={p.texto}>bo = {fmt2(pz!.bo)} m · αs = {pz!.alfa_s}</text>
      </>}
      {/* Elevación: sección crítica a d/2 de las caras */}
      <rect x={XE(0)} y={yT} width={g.Lx * ke} height={hz} fill={p.concreto} stroke={p.borde} strokeWidth={1} />
      {a < b && <rect x={XE(a)} y={yT - 38} width={(b - a) * ke} height={38} fill={p.concreto} stroke={p.borde} strokeWidth={1} />}
      {cc && <rect x={XE(cc[0])} y={yT} width={(cc[2] - cc[0]) * ke} height={hz} fill={p.rellenoCritico} stroke={p.critico} strokeWidth={1} strokeDasharray="5 3" />}
      {pz && <>
        <g stroke={p.critico} strokeWidth={1.2}>
          <line x1={XE(a) - 8} y1={yT - 30} x2={XE(a) - 8} y2={yB + 18} /><path d={`M${XE(a) - 11},${yB + 12} L${XE(a) - 8},${yB + 18} L${XE(a) - 5},${yB + 12}`} fill="none" />
        </g>
        <text x={XE(g.Lx / 2)} y={yB + 36} fontSize={p.fs} textAnchor="middle" fill={p.texto}>Vu = {pz.Vu.toFixed(1)} t</text>
        <text x={XE(g.Lx / 2)} y={yB + 52} fontSize={p.fs} textAnchor="middle" fill={p.texto}>vu = {fmt2(pz.vu)} · φvc = {fmt2(pz.phi_vc)} kgf/cm²</text>
        <text x={XE(g.Lx / 2)} y={yB + 68} fontSize={p.fs} textAnchor="middle" fontWeight={600} fill={pz.dc > 1 ? p.critico : p.texto}>D/C = {pz.dc.toFixed(2)}</text>
      </>}
      {!pz && <text x={w / 2} y={h / 2} fontSize={p.fs} textAnchor="middle" fill={p.tenue}>Placa en L o T: solo corte en una dirección</text>}
    </g>
  );
}

/** Momentos de diseño a lo ancho de la zapata (envolvente de últimas) con Mu en la cara. */
export function GraficoFlexion({ r, g, dir, w, h, p = PALETA_ZAPATA_APP }: {
  r: ResultadoZapata; g: GeoZapata; dir: "x" | "y"; w: number; h: number; p?: PaletaZapata;
}) {
  const f = r.flexion[dir];
  const origen = dir === "x" ? g.x0 : g.y0;
  const e = elevacion(g, dir, w, h);
  const pts = f.diagrama.map(([s, mx, mn]) => [s - origen, mx, mn] as const);
  const mmax = Math.max(1e-9, ...pts.flatMap(([, a, b]) => [Math.abs(a), Math.abs(b)]));
  const yM = e.yBot + 40, km = 54 / mmax;
  // Positivo (tracción inferior) hacia abajo, como en los diagramas de vigas
  const curva = (i: 1 | 2) => pts.map((q) => `${e.X(q[0])},${yM + q[i] * km}`).join(" ");
  const sPos = f.seccion_pos !== null ? f.seccion_pos - origen : null;
  return (
    <g fontFamily={p.fuente}>
      <Titulo w={w} p={p} sub={f.combo_pos}>Flexión en {dir.toUpperCase()} · acero {dir === "x" ? "paralelo a X" : "paralelo a Y"}</Titulo>
      <Cuerpo g={g} dir={dir} e={e} p={p} />
      <line x1={e.X(0)} y1={yM} x2={e.X(e.L)} y2={yM} stroke={p.tenue} strokeWidth={0.7} />
      {pts.length > 1 && <>
        <polygon points={`${e.X(pts[0][0])},${yM} ${curva(1)} ${e.X(pts[pts.length - 1][0])},${yM}`} fill={p.rellenoMomento} stroke={p.momento} strokeWidth={1} />
        {pts.some((q) => q[2] < -1e-6) && <polyline points={curva(2)} fill="none" stroke={p.momento} strokeWidth={1} strokeDasharray="4 3" />}
      </>}
      {sPos !== null && <>
        <line x1={e.X(sPos)} y1={e.yTop - 44} x2={e.X(sPos)} y2={yM + f.mu_pos * km + 4} stroke={p.critico} strokeWidth={1} strokeDasharray="5 3" />
        <text x={e.X(sPos) + 4} y={yM + f.mu_pos * km + 14} fontSize={p.fs} fill={p.texto}>Mu = {f.mu_pos.toFixed(1)} t·m</text>
      </>}
      <text x={w / 2} y={yM + 86} fontSize={p.fs} textAnchor="middle" fill={p.texto}>
        As = {fmt2(Math.max(f.as_inf ?? 0, f.as_min))} cm² (mín. {fmt2(f.as_min)}) · {f.armado_inf ?? "—"}{f.armado_sup ? ` · sup. ${f.armado_sup}` : ""}
      </text>
    </g>
  );
}
