// Gráficos del diseño de muros que comparten el visor y la memoria de cálculo:
// - plano del momento resultante ψ (curvas nominal y reducida, demanda D y capacidades a carga y excentricidad constantes);
// - diagramas P-M3 / P-M2 nominal y reducido con las demandas;
// - casos de borde: eje neutro, c límite, zona comprimida, Lc y distribución lineal de deformaciones;
// - cortante por capacidad: intersección de la curva nominal con P = Pu (Mn), Mpr y Mua; áreas de corte; Vu frente a ϕVn.
// Cada gráfico devuelve un <g> de tamaño w × h y se dibuja con la paleta de la app o con la de la memoria (los mismos
// colores, con la letra de la hoja). El visor lo pone en un <svg> que sigue al panel (Lienzo); la memoria, en un viewBox fijo.
import { useId, type ReactNode } from "react";
import { COLOR_SECCION, colorPieza } from "../../lib/coloresSeccion";
import { fmt2, nombreCombo } from "../../lib/geometria";
import { diametroCm, piezasAlma, piezasDeZona } from "../../lib/piezasMuro";
import { rotuloBorde, type ParteRotulo } from "../../lib/planoMuro";
import { textoUbicacion } from "../../store/useMuroStore";
import type { DiagramaEje, FilaCorte, FilaFlexo, PlanoBorde, ResultadoMuro, SeccionMuro, ZonaBordeMuro } from "../../types/muroDTO";
import { COTA_FILA, COTA_SEP, Cota } from "./cotasSeccion";
import { Ejes2D, Leyenda, Marca, TINTA_APP, anchoTexto, camino, escalas, rangoLibre, useTamano, type ItemLeyenda, type TintaEjes, HALO } from "./graficosComunes";

export interface PaletaMuro extends TintaEjes {
  fuente?: string;
  reducido: string; relleno: string; nominal: string; nominalDash?: string; probable: string;
  demanda: string; cp: string; ce: string; mn: string; mpr: string;
  /** Borde de las marcas (en blanco y negro las distingue la forma y el relleno). */
  bordeMarca?: string;
  compresion: string; traccion: string; eneutro: string; clim: string; lconf: string; zonaC: string;
  vu: string; phivn: string; area: string; eje2: string; eje3: string;
}

export const PALETA_APP: PaletaMuro = {
  ...TINTA_APP,
  reducido: "var(--sb-phi)", relleno: "rgba(51,65,85,0.05)", nominal: "var(--sb-text-dim)", probable: "#a855f7",
  demanda: "var(--sb-text)", cp: "#ea8a1a", ce: "#dc2626", mn: "#ea8a1a", mpr: "#a855f7",
  // Zona comprimida en el tono de la compresión (antes azul, el de la tracción del diagrama de deformaciones)
  compresion: "#ea8a1a", traccion: "#3b82f6", eneutro: "var(--sb-text)", clim: "#a855f7", lconf: "#ea8a1a", zonaC: "#ea8a1a",
  vu: "#ea8a1a", phivn: "var(--sb-phi)", area: "#3b82f6", eje2: "#16a34a", eje3: "#2563eb",
};

/** Memoria a color (pedido de Luis, 2026-12-17): los colores del visor, con la letra de la hoja. La hoja (.sb-imprimible)
 *  lleva siempre las variables del tema claro, así que los var(--sb-…) se ven igual en papel. */
export const PALETA_MEMORIA_COLOR: PaletaMuro = { ...PALETA_APP, fs: 11, fuente: "serif" };

export const PALETA_MEMORIA_MURO: PaletaMuro = {
  texto: "#000", tenue: "#333", rejilla: "#dcdcdc", ejes: "#000", fs: 11, fuente: "serif",
  reducido: "#000", relleno: "none", nominal: "#555", nominalDash: "5 3", probable: "#555",
  demanda: "#000", cp: "#fff", ce: "#000", mn: "#fff", mpr: "#000", bordeMarca: "#000",
  compresion: "#9e9e9e", traccion: "#e3e3e3", eneutro: "#000", clim: "#000", lconf: "#8c8c8c", zonaC: "#d6d6d6",
  vu: "#6b6b6b", phivn: "#d4d4d4", area: "#6f6f6f", eje2: "#000", eje3: "#000",
};

const finito = (v: number | null | undefined): v is number => v !== null && v !== undefined && Number.isFinite(v);
/** Halo del color del fondo para los rótulos que cruzan curvas o líneas: el mismo grosor de los gráficos hermanos
 *  (escaleras, losas, alzados y detallado de vigas). */
/** Combinación como en toda la app («1.25(CM+CV)+SX»); en la memoria, sin la marca «(demo)». */
const combo = (t: string, simple: boolean) => nombreCombo(simple ? t.replace(/\s*\(demo\)/i, "") : t);

/** Número del paño en el orden de la sección (1, 2…), el de los botones de la elevación: sin el id interno «T1-P1». */
export const numeroPano = (sec: SeccionMuro, id: string): string => {
  const i = sec.paneles.findIndex((q) => q.id === id);
  return i < 0 ? id : String(i + 1);
};
/** «Paño 1». */
export const nombrePano = (sec: SeccionMuro, id: string): string => `Paño ${numeroPano(sec, id)}`;

const textoParte = (q: ParteRotulo) => (typeof q === "string" ? q : q.simbolo === "estribo" ? "□" : "◁");
/** Rótulo del plano de un elemento de borde (lib/planoMuro.rotuloBorde) en texto, para la app y la memoria:
 *  [«10Ø3/4" + 6Ø5/8"», «4□+1◁Ø3/8":1@.05,rto@.10 c/ext.»], con la misma cuenta de estribos y grapas que el plano. */
export const rotuloBordeTexto = (zs: ZonaBordeMuro[], sec: SeccionMuro): string[] => rotuloBorde(zs, sec).map((l) => l.map(textoParte).join(""));

/** Svg que sigue el tamaño del panel (visor). */
export function Lienzo({ children, minimo = 60 }: { children: (w: number, h: number) => ReactNode; minimo?: number }) {
  const [ref, { w, h }] = useTamano<HTMLDivElement>();
  return (
    <div ref={ref} className="relative h-full w-full overflow-hidden">
      {w > minimo && h > minimo && <svg width={w} height={h}>{children(w, h)}</svg>}
    </div>
  );
}

function Titulo({ w, p, children, sub }: { w: number; p: PaletaMuro; children: ReactNode; sub?: ReactNode }) {
  return (
    <g fontFamily={p.fuente}>
      <text x={w / 2} y={13} fontSize={p.fs} textAnchor="middle" fill={p.texto} fontWeight={600}>{children}</text>
      {sub && <text x={w / 2} y={25} fontSize={p.fs - 1.5} textAnchor="middle" fill={p.tenue}>{sub}</text>}
    </g>
  );
}

const cerrar = (d: DiagramaEje) => ({ M: [...d.M_pos, ...[...d.M_neg].reverse()], P: [...d.P, ...[...d.P].reverse()] });

// ---------------------------------------------------------------------------
// Plano del momento resultante
// ---------------------------------------------------------------------------
/** Puntos del plano ψ de una combinación: D (demanda), Cp (carga constante) y Ce (excentricidad constante). */
export function puntosPlano(f: FilaFlexo) {
  const MR = f.MR ?? Math.hypot(f.M2, f.M3);
  const Cp = finito(f.phiMn_P) && f.phiMn_P > 0 ? { M: f.phiMn_P, P: f.P } : null;
  const Ce = f.dc > 0 && Number.isFinite(f.dc) ? { M: MR / f.dc, P: f.P / f.dc } : null;
  return { MR, Cp, Ce };
}

export function GraficoPlanoPM({ f, w, h, p = PALETA_APP, simple = false }: { f: FilaFlexo; w: number; h: number; p?: PaletaMuro; simple?: boolean }) {
  if (!f.plano) return <text x={w / 2} y={h / 2} textAnchor="middle" fontSize={p.fs} fill={p.tenue}>Sin plano: recalcule la placa.</text>;
  // Solo el diagrama de diseño (reducido), como en columnas: con él se verifica
  const R = cerrar(f.plano.reducido);
  const { MR, Cp, Ce: ceCalc } = puntosPlano(f);
  // `simple` (memoria): solo la curva de diseño, la demanda y su capacidad a carga constante; título sin subtítulo
  const Ce = simple ? null : ceCalc;
  const limM = rangoLibre([...R.M, ...R.M.map((v) => -v), MR, -MR, ...(Ce ? [Ce.M, -Ce.M] : [])])[1];
  const ejeX = [-limM, limM], ejeY = rangoLibre([...R.P, f.P, ...(Ce ? [Ce.P] : [])]);
  const e = escalas(w, h, ejeX, ejeY, { l: 46, r: 14, t: 34, b: 30 });
  const D = { x: e.X(MR), y: e.Y(f.P) };
  return (
    <g fontFamily={p.fuente}>
      <Titulo w={w} p={p} sub={simple ? undefined : `D/C a carga constante ${fmt2(f.dc_p ?? NaN)} · D/C a excentricidad constante ${fmt2(f.dc)}`}>
        Plano ψ = {fmt2(f.psi ?? 0)}° · {combo(f.combo, simple)}{f.ubicacion && !simple ? ` (${textoUbicacion(f.ubicacion)})` : ""}
      </Titulo>
      <Ejes2D e={e} xs={ejeX} ys={ejeY} etX={`Momento resultante en el plano ψ (tonf·m)`} etY="P (tonf)" t={p} />
      <path d={camino(e, R.M, R.P)} fill={p.relleno} stroke={p.reducido} strokeWidth={1.7} />
      {!simple && <line x1={e.X(0)} y1={e.Y(0)} x2={D.x} y2={D.y} stroke={p.ce === "#fff" ? p.texto : p.ce} strokeWidth={1} strokeDasharray="4 3" />}
      {Cp && <line x1={D.x} y1={D.y} x2={e.X(Cp.M)} y2={D.y} stroke={p.cp === "#fff" ? p.texto : p.cp} strokeWidth={1.4} />}
      {Ce && <Marca x={e.X(Ce.M)} y={e.Y(Ce.P)} r={3.6} forma="d" color={p.ce} borde={p.bordeMarca}><title>Ce: Pn = {fmt2(Ce.P)} · Mn = {fmt2(Ce.M)}</title></Marca>}
      {Cp && <Marca x={e.X(Cp.M)} y={e.Y(Cp.P)} r={3.2} forma="s" color={p.cp} borde={p.bordeMarca}><title>Cp: Pu = {fmt2(Cp.P)} · ϕMn = {fmt2(Cp.M)}</title></Marca>}
      <Marca x={D.x} y={D.y} r={3.4} color={p.demanda} borde={p.bordeMarca}><title>D: Pu = {fmt2(f.P)} · MR = {fmt2(MR)}</title></Marca>
      <text x={D.x + 6} y={D.y + 13} fontSize={p.fs - 1} fill={p.texto} fontWeight={600} {...HALO}>D</text>
      {/* Cada capacidad con su letra junto a su marca, por fuera de la curva: no hace falta buscarla en la leyenda */}
      {Cp && <text x={e.X(Cp.M) + (Cp.M >= 0 ? 7 : -7)} y={e.Y(Cp.P) + 4} textAnchor={Cp.M >= 0 ? "start" : "end"} fontSize={p.fs - 1} fill={p.texto} fontWeight={600} {...HALO}>Cp</text>}
      {Ce && <text x={e.X(Ce.M) + (Ce.M >= 0 ? 7 : -7)} y={e.Y(Ce.P) - 5} textAnchor={Ce.M >= 0 ? "start" : "end"} fontSize={p.fs - 1} fill={p.texto} fontWeight={600} {...HALO}>Ce</text>}
      {w >= 340 && h >= 200 && <Leyenda t={p} x={e.X(-limM) + 8} y={e.Y(ejeY[1]) + 10} items={[
        { color: p.reducido, texto: "ϕPn - ϕMn" },
        { color: p.demanda, texto: "D: demanda (Pu, MR)", punto: true, borde: p.bordeMarca },
        { color: p.cp, texto: "Cp: carga axial constante", punto: true, forma: "s", borde: p.bordeMarca },
        ...(Ce ? [{ color: p.ce, texto: "Ce: excentricidad constante", punto: true, forma: "d" as const, borde: p.bordeMarca }] : []),
      ]} />}
    </g>
  );
}

/** Qué plano mide cada P-M de la placa: el mismo subtítulo en el visor (MuroView) y en la memoria. */
export const SUBTITULO_PM: Record<"M3" | "M2", string> = { M3: "En el plano de la placa", M2: "Fuera del plano" };

/** Diagrama P-M3 o P-M2 nominal y reducido con las componentes de demanda (la aceptación se decide biaxialmente). */
export function GraficoPMEje({ r, eje, w, h, p = PALETA_APP }: { r: ResultadoMuro; eje: "M3" | "M2"; w: number; h: number; p?: PaletaMuro }) {
  const R = cerrar(r.superficie[eje].reducido);
  const dem = r.flexocompresion.filas;
  const limM = rangoLibre([...R.M, ...R.M.map((v) => -v), ...dem.flatMap((d) => [d[eje], -d[eje]])])[1];
  const ejeX = [-limM, limM], ejeY = rangoLibre([...R.P, ...dem.map((d) => d.P)]);
  const e = escalas(w, h, ejeX, ejeY, { l: 46, r: 14, t: 34, b: 30 });
  return (
    <g fontFamily={p.fuente}>
      {/* Mismo título que el visor: el eje y el plano que mide */}
      <Titulo w={w} p={p} sub={SUBTITULO_PM[eje]}>P-{eje}</Titulo>
      <Ejes2D e={e} xs={ejeX} ys={ejeY} etX={`${eje} (tonf·m)`} etY="P (tonf)" t={p} />
      <path d={camino(e, R.M, R.P)} fill={p.relleno} stroke={p.reducido} strokeWidth={1.6} />
      {dem.map((d, i) => <Marca key={i} x={e.X(d[eje])} y={e.Y(d.P)} r={2.4} color={d.dc > 1 ? p.ce : p.cp} borde={p.bordeMarca} />)}
      <Leyenda t={p} x={e.X(-limM) + 8} y={h - 52} items={[
        { color: p.reducido, texto: "ϕPn - ϕMn" }, { color: p.cp, texto: "Demanda", punto: true, borde: p.bordeMarca },
      ]} />
    </g>
  );
}

// ---------------------------------------------------------------------------
// Sección
// ---------------------------------------------------------------------------
export interface Encuadre { X: (x: number) => number; Y: (y: number) => number; k: number }

export function limitesSeccion(sec: SeccionMuro) {
  const pts = sec.poligonos.flat();
  const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
  return { xmin: Math.min(...xs), xmax: Math.max(...xs), ymin: Math.min(...ys), ymax: Math.max(...ys) };
}

/** Escala y centro para que la sección quepa en la caja (x0, y0, w, h) con x a la derecha (eje 2) e y hacia arriba (eje 3). */
export function encuadrar(sec: SeccionMuro, x0: number, y0: number, w: number, h: number): Encuadre {
  const L = limitesSeccion(sec);
  const k = Math.max(1e-3, Math.min(w / ((L.xmax - L.xmin) || 1), h / ((L.ymax - L.ymin) || 1)));
  const cx = x0 + w / 2 - ((L.xmin + L.xmax) / 2) * k, cy = y0 + h / 2 + ((L.ymin + L.ymax) / 2) * k;
  return { X: (x) => cx + k * x, Y: (y) => cy - k * y, k };
}

/** Concreto, zonas de borde, barras y (opcional) estribos y grapas con los colores de las secciones de la app. */
export function DibujoSeccion({ sec, en, piezas = false, zonas = true, clip }: { sec: SeccionMuro; en: Encuadre; piezas?: boolean; zonas?: boolean; clip?: string }) {
  const pt = (q: number[]) => `${en.X(q[0])},${en.Y(q[1])}`;
  return (
    <g>
      {clip && <clipPath id={clip}>{sec.poligonos.map((pg, i) => <polygon key={i} points={pg.map(pt).join(" ")} />)}</clipPath>}
      {sec.poligonos.map((pg, i) => <polygon key={i} points={pg.map(pt).join(" ")} fill={COLOR_SECCION.concreto} stroke={COLOR_SECCION.borde} strokeWidth={0.9} strokeLinejoin="round" />)}
      {zonas && sec.zonas.map((z) => <polygon key={z.id} points={z.poligono.map(pt).join(" ")} fill="rgba(60,70,90,0.13)" stroke={COLOR_SECCION.borde} strokeWidth={0.6} />)}
      {piezas && [...sec.zonas.flatMap((z) => piezasDeZona(z, sec)), ...piezasAlma(sec)].map((q) => (
        <polyline key={q.nombre} points={q.puntos.map(pt).join(" ")} fill="none" stroke={colorPieza({ tipo: q.tipo === "G" ? "G" : "E", elemento: q.principal ? "Estribo principal" : "" })}
                  strokeWidth={Math.max(0.35, q.db * en.k * 0.55)} strokeLinejoin="round" strokeLinecap="round" />
      ))}
      {sec.barras.map((b) => <circle key={b.id} cx={en.X(b.x)} cy={en.Y(b.y)} r={Math.max(0.6, (diametroCm(b.d) / 2) * en.k)} fill={COLOR_SECCION.barra} />)}
    </g>
  );
}

function Flecha({ x1, y1, x2, y2, color, texto, fs }: { x1: number; y1: number; x2: number; y2: number; color: string; texto: string; fs: number }) {
  const a = Math.atan2(y2 - y1, x2 - x1), L = 7;
  const p1 = [x2 - L * Math.cos(a - 0.4), y2 - L * Math.sin(a - 0.4)], p2 = [x2 - L * Math.cos(a + 0.4), y2 - L * Math.sin(a + 0.4)];
  return (
    <g>
      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth={1.5} />
      <polygon points={`${x2},${y2} ${p1.join(",")} ${p2.join(",")}`} fill={color} />
      <text x={x2 + 4 * Math.cos(a) + (Math.abs(Math.cos(a)) < 0.5 ? 4 : 0)} y={y2 + 4 * Math.sin(a) + (Math.abs(Math.cos(a)) > 0.5 ? 4 : 0)} fontSize={fs} fill={color} fontWeight={600}>{texto}</text>
    </g>
  );
}

/** Sección con sus ejes locales 2 y 3 en el centroide y sus medidas totales con las cotas del plano (.30, 2.20; la misma
 *  `Cota` de las secciones de columnas y placas). Sin título: el pie de la figura dice qué es. Márgenes: 40 px a cada lado
 *  (sección centrada, con lugar para la cota vertical), 22 px arriba para la flecha del eje 3 y 40 px abajo para la cota. */
export function SeccionEjes({ sec, w, h, p = PALETA_APP, piezas = false }: { sec: SeccionMuro; w: number; h: number; p?: PaletaMuro; piezas?: boolean }) {
  const L = limitesSeccion(sec);
  const lado = COTA_SEP + 10, arriba = 22;
  const en = encuadrar(sec, lado, arriba, w - 2 * lado, h - arriba - lado);
  const f = Math.min(60, 0.22 * Math.min(w, h));
  return (
    <g fontFamily={p.fuente}>
      <DibujoSeccion sec={sec} en={en} piezas={piezas} />
      <Flecha x1={en.X(0)} y1={en.Y(0)} x2={en.X(0) + f} y2={en.Y(0)} color={p.eje2} texto="2" fs={p.fs} />
      <Flecha x1={en.X(0)} y1={en.Y(0)} x2={en.X(0)} y2={en.Y(0) - f} color={p.eje3} texto="3" fs={p.fs} />
      <circle cx={en.X(0)} cy={en.Y(0)} r={2.2} fill={p.texto} />
      <Cota a={en.X(L.xmin)} b={en.X(L.xmax)} pos={en.Y(L.ymin) + COTA_SEP} valor={(L.xmax - L.xmin) / 100} fs={p.fs - 1} />
      <Cota vertical a={en.Y(L.ymax)} b={en.Y(L.ymin)} pos={en.X(L.xmax) + COTA_SEP} valor={(L.ymax - L.ymin) / 100} fs={p.fs - 1} />
    </g>
  );
}

// ---------------------------------------------------------------------------
// Elementos de borde
// ---------------------------------------------------------------------------
/** Nombre del caso según el lado comprimido (la sección se dibuja con el eje 2 a la derecha y el eje 3 hacia arriba). */
export const NOMBRE_CASO_BORDE: Record<number, string> = {
  0: "Derecha comprimida (+2)", 180: "Izquierda comprimida (−2)", 90: "Superior comprimida (+3)", 270: "Inferior comprimida (−3)",
};

/** Franja de la sección (cm) entre la fibra extrema comprimida y la profundidad d, para un caso θ = 0/90/180/270. */
function geometriaCaso(sec: SeccionMuro, theta: number) {
  const L = limitesSeccion(sec);
  const horizontal = theta === 0 || theta === 180;
  const s = theta === 0 || theta === 90 ? 1 : -1;
  const aExt = theta === 0 ? L.xmax : theta === 180 ? L.xmin : theta === 90 ? L.ymax : L.ymin;
  const H = horizontal ? L.xmax - L.xmin : L.ymax - L.ymin;
  /** Coordenada a lo largo del eje de compresión a una profundidad d desde la fibra extrema. */
  const a = (d: number) => aExt - s * d;
  const rect = (d0: number, d1: number) => {
    const [a0, a1] = [a(d0), a(d1)].sort((u, v) => u - v);
    return horizontal ? { x0: a0, x1: a1, y0: L.ymin - 50, y1: L.ymax + 50 } : { x0: L.xmin - 50, x1: L.xmax + 50, y0: a0, y1: a1 };
  };
  return { L, horizontal, s, aExt, H, a, rect };
}

/** Caso de borde: sección con zona comprimida c, longitud Lc, eje neutro y c límite; con `deformaciones`, además la
 *  distribución lineal de deformaciones (εcu = 0.003 en la fibra extrema, cero en el eje neutro). `subtitulo`: c, c lím
 *  y Lc bajo el título (el visor los da al pie del caso, con la falla en rojo, y no los repite). */
export function CasoBorde({ r, pl, w, h, p = PALETA_APP, deformaciones = true, piezas = false, subtitulo = true, titulo = true }: {
  r: ResultadoMuro; pl: PlanoBorde; w: number; h: number; p?: PaletaMuro; deformaciones?: boolean; piezas?: boolean; subtitulo?: boolean;
  /** Sin título en la memoria: el H3 del caso ya dice cuál es */
  titulo?: boolean;
}) {
  const id = useId().replace(/:/g, "");
  const sec = r.seccion, c = pl.critico.c, g = geometriaCaso(sec, pl.theta);
  const lc = pl.requiere ? (pl.l_conf_exacto ?? pl.l_conf) : 0;
  const fsC = p.fs - 1, cm = (v: number) => `${+v.toFixed(1)} cm`;
  // Cotas medidas desde la fibra extrema comprimida (Lc, c y c lím), de la más corta (junto a la sección) a la más larga:
  // así se lee cuánto falta para c lím sin buscar los valores en el texto
  const cotas = [
    ...(lc > 0 ? [{ d: Math.min(lc, g.H), t: `Lc = ${cm(lc)}`, clave: "lc" }] : []),
    ...(c > 0 ? [{ d: Math.min(c, g.H), t: `c = ${cm(c)}`, clave: "c" }] : []),
    ...(pl.c_lim < g.H ? [{ d: pl.c_lim, t: `c lím = ${cm(pl.c_lim)}`, clave: "clim" }] : []),
  ].sort((a, b) => a.d - b.d);
  // Alto del diagrama de deformaciones: crece con la caja (hasta 80 px bajo una placa larga) para no dejarla vacía
  const top = !titulo ? 8 : subtitulo ? 34 : 24, A = deformaciones ? Math.min(g.horizontal ? 80 : 46, 0.14 * (g.horizontal ? h : w)) : 0, gap = deformaciones ? 22 : 0;
  // Banda de las cotas (de la cara de la sección al texto de la más alejada) y lo que va bajo o junto a la sección
  const bandaCotas = cotas.length ? 14 + (cotas.length - 1) * COTA_FILA + fsC + 4 : 6;
  const pie = deformaciones ? gap + 2 * A + 24 : 22;
  const dx = (g.L.xmax - g.L.xmin) || 1, dy = (g.L.ymax - g.L.ymin) || 1;
  // Sección a escala, del tamaño que permite la caja, y todo el bloque (cotas, sección y deformaciones) centrado en ella
  let en: Encuadre;
  if (g.horizontal) {
    const k = Math.max(1e-3, Math.min((w - 48) / dx, (h - top - bandaCotas - pie - 6) / dy));
    const hs = dy * k, libre = Math.max(0, h - top - (bandaCotas + hs + pie));
    en = encuadrar(sec, 24, top + libre / 2 + bandaCotas, w - 48, hs);
  } else {
    const derecha = deformaciones ? gap + 2 * A + 64 : 22;
    const k = Math.max(1e-3, Math.min((w - 24 - bandaCotas - derecha) / dx, (h - top - 30) / dy));
    const ws = dx * k, libre = Math.max(0, w - (bandaCotas + ws + derecha));
    const hs = dy * k;
    en = encuadrar(sec, libre / 2 + bandaCotas, top + 12 + Math.max(0, (h - top - 30 - hs) / 2), ws, hs);
  }
  const franja = (d0: number, d1: number, fill: string, op: number) => {
    const q = g.rect(d0, d1);
    return <rect x={en.X(q.x0)} y={en.Y(q.y1)} width={(q.x1 - q.x0) * en.k} height={(q.y1 - q.y0) * en.k} fill={fill} fillOpacity={op} clipPath={`url(#${id})`} />;
  };
  // Posición de cada cota: filas hacia afuera de la cara superior (casos ±2) o izquierda (casos ±3)
  const posCota = (i: number) => (g.horizontal ? en.Y(g.L.ymax) - 14 - i * COTA_FILA : en.X(g.L.xmin) - 14 - i * COTA_FILA);
  const filaDe = (clave: string) => cotas.findIndex((q) => q.clave === clave);
  // Las líneas del eje neutro y de c límite nacen en su cota, cruzan la sección y llegan al diagrama de deformaciones
  const finLinea = g.horizontal ? en.Y(g.L.ymin) + (deformaciones ? gap + 2 * A + 4 : 10) : en.X(g.L.xmax) + (deformaciones ? gap + 2 * A + 12 : 10);
  const linea = (d: number, color: string, et: string, dash: string, ancho: number, clave: string) => {
    const v = g.a(d), fila = filaDe(clave), ini = fila >= 0 ? posCota(fila) + 3 : (g.horizontal ? en.Y(g.L.ymax) : en.X(g.L.xmin)) - 6;
    const [x1, y1, x2, y2] = g.horizontal ? [en.X(v), ini, en.X(v), finLinea] : [ini, en.Y(v), finLinea, en.Y(v)];
    return (
      <g>
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth={ancho} strokeDasharray={dash} />
        {et && <text x={g.horizontal ? x2 : x2 + 3} y={g.horizontal ? y2 + 10 : y2 + 3} fontSize={p.fs - 2} fill={color} textAnchor={g.horizontal ? "middle" : "start"} {...HALO}>{et}</text>}
      </g>
    );
  };
  // Deformaciones: de εcu = 0.003 en la fibra extrema a εs en la barra más traccionada, la misma del panel M-φ (y del
  // «Steel Strain» de SAP); esa barra está a dt = c·(1 + εs/0.003)
  const es = pl.critico.es, dt = Math.min(c * (1 + es / 0.003), g.H), eFar = -es;
  const esc = A / Math.max(0.003, Math.abs(eFar));
  // Rellenos suaves con el contorno nítido, como los diagramas de vigas y losas
  const triangulo = (pts: string, color: string) => <polygon points={pts} fill={color} fillOpacity={0.28} stroke={color} strokeWidth={1.1} strokeLinejoin="round" />;
  let def: ReactNode = null;
  if (deformaciones && c > 0) {
    const dN = Math.min(c, g.H);
    if (g.horizontal) {
      const y0 = en.Y(g.L.ymin) + gap + A;
      const X = (d: number) => en.X(g.a(d));
      const comp = `${X(0)},${y0} ${X(0)},${y0 - 0.003 * esc} ${X(dN)},${y0}`;
      const trac = es > 0 ? `${X(c)},${y0} ${X(dt)},${y0} ${X(dt)},${y0 - eFar * esc}` : "";
      def = (
        <g fontSize={p.fs - 2} fill={p.texto}>
          {/* Guía de la barra más traccionada, desde la sección hasta su deformación */}
          {trac && <line x1={X(dt)} x2={X(dt)} y1={en.Y(g.L.ymin)} y2={y0} stroke={p.traccion} strokeWidth={0.7} strokeDasharray="2 2" />}
          {triangulo(comp, p.compresion)}
          {trac && triangulo(trac, p.traccion)}
          <line x1={X(0)} x2={X(g.H)} y1={y0} y2={y0} stroke={p.texto} strokeWidth={0.9} />
          <text x={X(0)} y={y0 - 0.003 * esc - 4} textAnchor={g.s > 0 ? "end" : "start"} {...HALO}>εcu = 0.003</text>
          {trac && <text x={X(dt)} y={y0 - eFar * esc + 12} textAnchor={g.s > 0 ? "start" : "end"} {...HALO}>εs = {es.toFixed(5)}</text>}
        </g>
      );
    } else {
      const x0 = en.X(g.L.xmax) + gap + A + 6;
      const Y = (d: number) => en.Y(g.a(d));
      const comp = `${x0},${Y(0)} ${x0 + 0.003 * esc},${Y(0)} ${x0},${Y(dN)}`;
      const trac = es > 0 ? `${x0},${Y(c)} ${x0},${Y(dt)} ${x0 + eFar * esc},${Y(dt)}` : "";
      def = (
        <g fontSize={p.fs - 2} fill={p.texto}>
          {trac && <line x1={en.X(g.L.xmax)} x2={x0} y1={Y(dt)} y2={Y(dt)} stroke={p.traccion} strokeWidth={0.7} strokeDasharray="2 2" />}
          {triangulo(comp, p.compresion)}
          {trac && triangulo(trac, p.traccion)}
          <line x1={x0} x2={x0} y1={Y(0)} y2={Y(g.H)} stroke={p.texto} strokeWidth={0.9} />
          <text x={x0 + 0.003 * esc + 3} y={Y(0) + (g.s > 0 ? -4 : 11)} {...HALO}>εcu = 0.003</text>
          {trac && <text x={x0 + eFar * esc} y={Y(dt) + (g.s > 0 ? 12 : -5)} textAnchor="middle" {...HALO}>εs = {es.toFixed(5)}</text>}
        </g>
      );
    }
  }
  const lineaExt = g.horizontal ? en.X(g.aExt) : en.Y(g.aExt);
  return (
    <g fontFamily={p.fuente}>
      <defs>
        {/* Lc rayado, como el confinamiento de los planos; la zona comprimida, un tinte suave debajo */}
        <pattern id={`${id}-lc`} width={5} height={5} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1={0} y1={0} x2={0} y2={5} stroke={p.lconf} strokeWidth={1.1} />
        </pattern>
      </defs>
      {titulo && (
        <Titulo w={w} p={p} sub={subtitulo ? `c = ${fmt2(c)} cm · c lím = ${fmt2(pl.c_lim)} cm · ${pl.requiere ? `requiere borde, Lc = ${fmt2(lc)} cm` : "no requiere borde"}` : undefined}>
          {NOMBRE_CASO_BORDE[pl.theta] ?? `θ = ${pl.theta}°`} · θ = {pl.theta}°
        </Titulo>
      )}
      <DibujoSeccion sec={sec} en={en} clip={id} piezas={piezas} />
      {franja(0, Math.min(c, g.H), p.zonaC, 0.2)}
      {lc > 0 && franja(0, Math.min(lc, g.H), `url(#${id}-lc)`, 0.9)}
      {/* Contorno y barras encima de los tintes y del rayado: la sección no pierde su borde ni el acero */}
      {sec.poligonos.map((pg, i) => <polygon key={i} points={pg.map((q) => `${en.X(q[0])},${en.Y(q[1])}`).join(" ")} fill="none" stroke={COLOR_SECCION.borde} strokeWidth={0.9} strokeLinejoin="round" />)}
      {sec.barras.map((b) => <circle key={b.id} cx={en.X(b.x)} cy={en.Y(b.y)} r={Math.max(0.6, (diametroCm(b.d) / 2) * en.k)} fill={COLOR_SECCION.barra} />)}
      {pl.c_lim < g.H && linea(pl.c_lim, p.clim, "", "3 3", 1, "clim")}
      {c > 0 && linea(Math.min(c, g.H), p.eneutro, "EN", "6 3", 1.3, "c")}
      {cotas.map((q, i) => {
        const b = g.horizontal ? en.X(g.a(q.d)) : en.Y(g.a(q.d));
        const [a0, b0] = [lineaExt, b].sort((u, v) => u - v);
        // Tramo más corto que su texto: el texto sale por el extremo de la fibra comprimida (ahí no pasan las líneas del
        // eje neutro ni de c lím, y cada cota va en su fila); si no hay sitio, por el otro extremo
        const largo = anchoTexto(q.t, fsC) + 4;
        if (largo <= b0 - a0 - 4) return <Cota key={q.clave} a={a0} b={b0} pos={posCota(i)} vertical={!g.horizontal} adentro={1} texto={q.t} fs={fsC} />;
        const s = b > lineaExt ? -1 : 1, lim = g.horizontal ? [2, w - 2] : [top, h - 2];
        const porExt = lineaExt + s * (4 + largo), cabeExt = porExt >= lim[0] && porExt <= lim[1];
        const centro = cabeExt ? lineaExt + s * (4 + largo / 2) : b - s * (4 + largo / 2);
        const e = fsC / 8, m = 3 * e, pos = posCota(i);
        const t = { textAnchor: "middle" as const, fontSize: fsC, fill: "var(--sb-cota)", stroke: "var(--sb-bg)", strokeWidth: 3 * e, strokeLinejoin: "round" as const, paintOrder: "stroke" };
        return (
          <g key={q.clave}>
            <Cota a={a0} b={b0} pos={pos} vertical={!g.horizontal} adentro={1} texto="" fs={fsC} />
            {/* Prolongación fina de la línea de cota hasta su texto, para que se lea de qué tramo es */}
            {g.horizontal
              ? <line x1={cabeExt ? lineaExt : b} x2={centro - (s * largo) / 2 * (cabeExt ? -1 : 1)} y1={pos} y2={pos} stroke="var(--sb-cota)" strokeWidth={0.5} />
              : <line y1={cabeExt ? lineaExt : b} y2={centro - (s * largo) / 2 * (cabeExt ? -1 : 1)} x1={pos} x2={pos} stroke="var(--sb-cota)" strokeWidth={0.5} />}
            {g.horizontal
              ? <text x={centro} y={pos - m} {...t}>{q.t}</text>
              : <text transform={`translate(${pos - m},${centro}) rotate(-90)`} {...t}>{q.t}</text>}
          </g>
        );
      })}
      {def}
    </g>
  );
}

// ---------------------------------------------------------------------------
// Cortante por capacidad
// ---------------------------------------------------------------------------
/** Curva nominal completa del eje (las dos ramas, con signo) con P = Pu, y Mn (intersección), Mpr (curva probable 1.25 fy)
 *  y Mua del lado del signo de Mua. `simple` (memoria), como en GraficoPlanoPM: título sin el extremo en inglés de ETABS
 *  (la memoria lo escribe «inferior» en su texto) ni el subtítulo de valores, que las fórmulas de encima ya dan. */
export function GraficoInterseccionCorte({ r, eje, f, w, h, p = PALETA_APP, simple = false }: {
  r: ResultadoMuro; eje: string; f: FilaCorte; w: number; h: number; p?: PaletaMuro; simple?: boolean;
}) {
  const comp = eje === "2" ? "M3" : "M2";
  const nom = r.superficie[comp].nominal, prob = r.superficie[comp].probable;
  const sg = f.Mua < 0 ? -1 : 1;
  // Curva cerrada: rama positiva de P máx a P mín y vuelta por la negativa
  const cerrada = (d: DiagramaEje) => ({ M: [...d.M_pos, ...[...d.M_neg].reverse()], P: [...d.P, ...[...d.P].reverse()] });
  const Pu = f.P ?? r.cargas.find((c) => c.combo === f.combo)?.P ?? 0;
  const cN = cerrada(nom), cP = prob ? cerrada(prob) : null;
  const lim = rangoLibre([...cN.M, ...(cP?.M ?? []), f.Mua].flatMap((v) => [v, -v]))[1];
  const ejeX = [-lim, lim], ejeY = rangoLibre([...nom.P, ...(prob?.P ?? []), Pu]);
  // En la memoria (ancha) la leyenda va abajo, en tres columnas: dentro del gráfico tapaba las curvas. Los ejes se arman
  // con 24 px menos de alto para que su título («M3 (tonf·m)») quede bajo sus números y no junto a la leyenda
  const leyendaAbajo = simple && w >= 380;
  const e = escalas(w, leyendaAbajo ? h - 24 : h, ejeX, ejeY, { l: 46, r: 14, t: simple ? 22 : 34, b: 30 });
  const linea = (M: number[], P: number[]) => M.map((m, i) => `${i ? "L" : "M"}${e.X(m)},${e.Y(P[i])}`).join(" ") + "Z";
  const tinta = (c: string) => (c === "#fff" ? p.texto : c);
  // Rótulo de Mn por dentro de la curva, junto a su punto y del lado de P = Pu hacia el que la curva se abre (arriba si Pu
  // está bajo el punto más ancho de esa rama): así no cruza las curvas
  const ancho = cN.M.reduce((a, m, i) => (sg * m > a.m ? { m: sg * m, P: cN.P[i] } : a), { m: -Infinity, P: 0 });
  const arriba = Pu <= ancho.P;
  const fsRot = p.fs - 1.5;
  const xRot = e.X(sg * (f.Mn ?? f.Mpr ?? 0)) - sg * 8, anclaRot = sg > 0 ? "end" : "start";
  const yRot = (fila: number) => e.Y(Pu) + (arriba ? -5 - 11 * fila : 12 + 11 * fila);
  const itemsLeyenda: ItemLeyenda[] = [
    { color: p.reducido, texto: "Curva nominal (fy, ϕ = 1)" }, ...(prob ? [{ color: p.probable, texto: "Curva probable (1.25 fy)", dash: "5 3" }] : []),
    { color: p.texto, texto: "P = Pu", dash: "6 3" }, { color: p.mn, texto: "Mn: intersección", punto: true, borde: p.bordeMarca },
    { color: p.mpr, texto: "Mpr a la misma Pu", punto: true, forma: "d", borde: p.bordeMarca }, { color: p.demanda, texto: "Mua", punto: true, forma: "x" },
  ];
  // Rótulo de Mpr junto a su rombo, por fuera de la curva probable y del lado contrario al de Mn (ahí la curva se cierra
  // hacia dentro y no lo cruza), si cabe antes del borde sin pisar la leyenda del visor; si no, apilado bajo el de Mn
  const txtMpr = `Mpr = ${fmt2(f.Mpr ?? NaN)}`, anchoMpr = 0.55 * fsRot * txtMpr.length;
  const xMpr = e.X(sg * (f.Mpr ?? 0)) + sg * 6, yMpr = e.Y(Pu) + (arriba ? 12 : -5);
  const x0Mpr = sg > 0 ? xMpr : xMpr - anchoMpr;
  const leyendaDentro = !leyendaAbajo && w >= 380 && h >= 240;
  const pisaLeyenda = leyendaDentro && x0Mpr + anchoMpr > w - 172 && yMpr > 32 && yMpr - fsRot < 44 + 11 * itemsLeyenda.length;
  const mprFuera = finito(f.Mpr) && Math.abs(e.X(sg * lim) - xMpr) >= anchoMpr && !pisaLeyenda;
  const rotMpr: { x: number; y: number; ancla: "start" | "end" } = mprFuera
    ? { x: xMpr, y: yMpr, ancla: sg > 0 ? "start" : "end" } : { x: xRot, y: yRot(f.Mn !== null ? 1 : 0), ancla: anclaRot };
  // Rótulo de Mua centrado sobre su cruz, del lado de P = Pu contrario al de Mn; si ahí toca el de Mpr, del lado de Mn
  const txtMua = `Mua = ${fmt2(Math.abs(f.Mua))}`, anchoMua = 0.55 * fsRot * txtMua.length, xMua = e.X(f.Mua);
  const x0RotMpr = rotMpr.ancla === "start" ? rotMpr.x : rotMpr.x - anchoMpr;
  const tocaMpr = finito(f.Mpr) && Math.abs(rotMpr.y - (e.Y(Pu) + (arriba ? 13 : -6))) < fsRot
    && xMua + anchoMua / 2 > x0RotMpr - 4 && xMua - anchoMua / 2 < x0RotMpr + anchoMpr + 4;
  const yMua = e.Y(Pu) + ((arriba !== tocaMpr) ? 13 : -6);
  return (
    <g fontFamily={p.fuente}>
      <Titulo w={w} p={p} sub={simple ? undefined : f.Mn !== null ? `Mn = ${fmt2(f.Mn)} · Mua = ${fmt2(Math.abs(f.Mua))} · Mn/Mua = ${fmt2(f.chi ?? NaN)} · factor = ${fmt2(f.factor)}` : "Combinación sin sismo: Vu = Vua"}>
        V{eje} · {combo(f.combo, simple)}{f.ubicacion && !simple ? ` (${textoUbicacion(f.ubicacion)})` : ""} · Pu = {fmt2(Pu)} tonf
      </Titulo>
      <Ejes2D e={e} xs={ejeX} ys={ejeY} etX={`${comp} (tonf·m)`} etY="P (tonf)" t={p} />
      {cP && <path d={linea(cP.M, cP.P)} fill="none" stroke={p.probable} strokeWidth={1} strokeDasharray="5 3" />}
      <path d={linea(cN.M, cN.P)} fill="none" stroke={p.reducido} strokeWidth={1.7} />
      <line x1={e.X(-lim)} x2={e.X(lim)} y1={e.Y(Pu)} y2={e.Y(Pu)} stroke={p.texto} strokeWidth={0.9} strokeDasharray="6 3" />
      <Marca x={e.X(f.Mua)} y={e.Y(Pu)} r={3.5} forma="x" color={p.demanda} />
      <text x={xMua} y={yMua} fontSize={fsRot} fill={p.texto} textAnchor="middle" {...HALO}>{txtMua}</text>
      {f.Mn !== null && <>
        <Marca x={e.X(sg * f.Mn)} y={e.Y(Pu)} r={3.6} color={p.mn} borde={p.bordeMarca} />
        <text x={xRot} y={yRot(0)} fontSize={fsRot} fill={tinta(p.mn)} textAnchor={anclaRot} {...HALO}>Mn = {fmt2(f.Mn)}</text>
      </>}
      {finito(f.Mpr) && <>
        <Marca x={e.X(sg * f.Mpr)} y={e.Y(Pu)} r={3.6} forma="d" color={p.mpr} borde={p.bordeMarca} />
        <text x={rotMpr.x} y={rotMpr.y} fontSize={fsRot} fill={tinta(p.mpr)} textAnchor={rotMpr.ancla} {...HALO}>{txtMpr}</text>
      </>}
      {leyendaAbajo
        ? [0, 2, 4].map((k, j) => <Leyenda key={k} t={p} x={w / 2 - 179 + [0, 150, 270][j]} y={h - 17} items={itemsLeyenda.slice(k, k + 2)} />)
        : w >= 380 && h >= 240 && <Leyenda t={p} x={w - 168} y={44} items={itemsLeyenda} />}
    </g>
  );
}

/** Paños que resisten el corte en una dirección: Acv = Σ t·d con d = 0.8 lw. */
export function SeccionAreasCorte({ r, eje, w, h, p = PALETA_APP }: { r: ResultadoMuro; eje: string; w: number; h: number; p?: PaletaMuro }) {
  const sec = r.seccion, ce = r.corte[eje];
  const ids = new Set(ce?.paneles.map((q) => q.panel) ?? []);
  const Acv = (ce?.paneles ?? []).reduce((s, q) => s + q.t * q.d, 0) / 1e4;
  const en = encuadrar(sec, 20, 34, w - 40, h - 46);
  return (
    <g fontFamily={p.fuente}>
      <Titulo w={w} p={p} sub={ce ? `${ce.paneles.length > 1 ? "Paños" : "Paño"} ${ce.paneles.map((q) => numeroPano(sec, q.panel)).join(", ")} · d = 0.8 lw` : "sin paños en esta dirección"}>Corte V{eje} · Acv = {Acv.toFixed(3)} m²</Titulo>
      <DibujoSeccion sec={sec} en={en} />
      {sec.paneles.filter((q) => ids.has(q.id)).map((q) => {
        const L = Math.hypot(q.x2 - q.x1, q.y2 - q.y1) || 1, nx = -(q.y2 - q.y1) / L * q.t / 2, ny = (q.x2 - q.x1) / L * q.t / 2;
        const pts = [[q.x1 + nx, q.y1 + ny], [q.x2 + nx, q.y2 + ny], [q.x2 - nx, q.y2 - ny], [q.x1 - nx, q.y1 - ny]];
        return <polygon key={q.id} points={pts.map((c) => `${en.X(c[0])},${en.Y(c[1])}`).join(" ")} fill={p.area} fillOpacity={0.45} stroke={p.area} strokeWidth={0.8} />;
      })}
    </g>
  );
}

