// Gráficos del diseño de muros que comparten el visor y la memoria de cálculo:
// - plano del momento resultante ψ (curvas nominal y reducida, demanda D y capacidades a carga y excentricidad constantes);
// - diagramas P-M3 / P-M2 nominal y reducido con las demandas;
// - casos de borde: eje neutro, c límite, zona comprimida, Lc y distribución lineal de deformaciones;
// - cortante por capacidad: intersección de la curva nominal con P = Pu (Mn), Mpr y Mua; áreas de corte; Vu frente a ϕVn.
// Cada gráfico devuelve un <g> de tamaño w × h y se dibuja con la paleta de la app o con la de la memoria (blanco y negro,
// como las demás memorias). El visor lo pone en un <svg> que sigue al panel (Lienzo); la memoria, en un viewBox fijo.
import { useId, type ReactNode } from "react";
import { COLOR_SECCION, colorPieza } from "../../lib/coloresSeccion";
import { fmt2 } from "../../lib/geometria";
import { diametroCm, piezasDeZona } from "../../lib/piezasMuro";
import type { DiagramaEje, FilaCorte, FilaFlexo, PlanoBorde, ResultadoMuro, SeccionMuro } from "../../types/muroDTO";
import { Ejes2D, Leyenda, Marca, TINTA_APP, camino, escalas, rangoLibre, useTamano, type TintaEjes } from "./graficosComunes";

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
  reducido: "var(--sb-phi)", relleno: "rgba(46,157,74,0.06)", nominal: "var(--sb-text-dim)", probable: "#a855f7",
  demanda: "var(--sb-text)", cp: "#ea8a1a", ce: "#dc2626", mn: "#ea8a1a", mpr: "#a855f7",
  compresion: "#ea8a1a", traccion: "#3b82f6", eneutro: "var(--sb-text)", clim: "#a855f7", lconf: "#ea8a1a", zonaC: "#3b82f6",
  vu: "#ea8a1a", phivn: "var(--sb-phi)", area: "#3b82f6", eje2: "#16a34a", eje3: "#2563eb",
};

export const PALETA_MEMORIA_MURO: PaletaMuro = {
  texto: "#000", tenue: "#333", rejilla: "#dcdcdc", ejes: "#000", fs: 11, fuente: "serif",
  reducido: "#000", relleno: "none", nominal: "#555", nominalDash: "5 3", probable: "#555",
  demanda: "#000", cp: "#fff", ce: "#000", mn: "#fff", mpr: "#000", bordeMarca: "#000",
  compresion: "#9e9e9e", traccion: "#e3e3e3", eneutro: "#000", clim: "#000", lconf: "#8c8c8c", zonaC: "#d6d6d6",
  vu: "#6b6b6b", phivn: "#d4d4d4", area: "#6f6f6f", eje2: "#000", eje3: "#000",
};

const finito = (v: number | null | undefined): v is number => v !== null && v !== undefined && Number.isFinite(v);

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

export function GraficoPlanoPM({ f, w, h, p = PALETA_APP }: { f: FilaFlexo; w: number; h: number; p?: PaletaMuro }) {
  if (!f.plano) return <text x={w / 2} y={h / 2} textAnchor="middle" fontSize={p.fs} fill={p.tenue}>Sin plano: recalcule el muro.</text>;
  const N = cerrar(f.plano.nominal), R = cerrar(f.plano.reducido);
  const { MR, Cp, Ce } = puntosPlano(f);
  const limM = rangoLibre([...N.M, ...N.M.map((v) => -v), MR, -MR])[1];
  const ejeX = [-limM, limM], ejeY = rangoLibre([...N.P, f.P]);
  const e = escalas(w, h, ejeX, ejeY, { l: 46, r: 14, t: 34, b: 30 });
  const D = { x: e.X(MR), y: e.Y(f.P) };
  return (
    <g fontFamily={p.fuente}>
      <Titulo w={w} p={p} sub={`D/C a carga constante ${fmt2(f.dc_p ?? NaN)} · D/C a excentricidad constante ${fmt2(f.dc)}`}>
        Plano ψ = {fmt2(f.psi ?? 0)}° · {f.combo}{f.ubicacion ? ` (${f.ubicacion})` : ""}
      </Titulo>
      <Ejes2D e={e} xs={ejeX} ys={ejeY} etX={`Momento resultante en el plano ψ (tonf·m)`} etY="P (tonf)" t={p} />
      <path d={camino(e, N.M, N.P)} fill="none" stroke={p.nominal} strokeWidth={1.2} strokeDasharray={p.nominalDash} />
      <path d={camino(e, R.M, R.P)} fill={p.relleno} stroke={p.reducido} strokeWidth={1.7} />
      <line x1={e.X(0)} y1={e.Y(0)} x2={D.x} y2={D.y} stroke={p.ce === "#fff" ? p.texto : p.ce} strokeWidth={1} strokeDasharray="4 3" />
      {Cp && <line x1={D.x} y1={D.y} x2={e.X(Cp.M)} y2={D.y} stroke={p.cp === "#fff" ? p.texto : p.cp} strokeWidth={1.4} />}
      {Ce && <Marca x={e.X(Ce.M)} y={e.Y(Ce.P)} r={3.6} forma="d" color={p.ce} borde={p.bordeMarca}><title>Ce: Pn = {fmt2(Ce.P)} · Mn = {fmt2(Ce.M)}</title></Marca>}
      {Cp && <Marca x={e.X(Cp.M)} y={e.Y(Cp.P)} r={3.2} forma="s" color={p.cp} borde={p.bordeMarca}><title>Cp: Pu = {fmt2(Cp.P)} · ϕMn = {fmt2(Cp.M)}</title></Marca>}
      <Marca x={D.x} y={D.y} r={3.4} color={p.demanda} borde={p.bordeMarca}><title>D: Pu = {fmt2(f.P)} · MR = {fmt2(MR)}</title></Marca>
      <text x={D.x + 6} y={D.y + 13} fontSize={p.fs - 1} fill={p.texto} fontWeight={600}>D</text>
      {w >= 340 && h >= 200 && <Leyenda t={p} x={e.X(-limM) + 8} y={e.Y(ejeY[1]) + 10} items={[
        { color: p.nominal, texto: "Nominal Pn - Mn", dash: p.nominalDash },
        { color: p.reducido, texto: "Reducido ϕPn - ϕMn" },
        { color: p.demanda, texto: "D: demanda (Pu, MR)", punto: true, borde: p.bordeMarca },
        { color: p.cp, texto: "Cp: carga axial constante", punto: true, forma: "s", borde: p.bordeMarca },
        { color: p.ce, texto: "Ce: excentricidad constante", punto: true, forma: "d", borde: p.bordeMarca },
      ]} />}
    </g>
  );
}

/** Diagrama P-M3 o P-M2 nominal y reducido con las componentes de demanda (la aceptación se decide biaxialmente). */
export function GraficoPMEje({ r, eje, w, h, p = PALETA_APP }: { r: ResultadoMuro; eje: "M3" | "M2"; w: number; h: number; p?: PaletaMuro }) {
  const N = cerrar(r.superficie[eje].nominal), R = cerrar(r.superficie[eje].reducido);
  const dem = r.flexocompresion.filas;
  const limM = rangoLibre([...N.M, ...N.M.map((v) => -v), ...dem.flatMap((d) => [d[eje], -d[eje]])])[1];
  const ejeX = [-limM, limM], ejeY = rangoLibre([...N.P, ...dem.map((d) => d.P)]);
  const e = escalas(w, h, ejeX, ejeY, { l: 46, r: 14, t: 22, b: 30 });
  return (
    <g fontFamily={p.fuente}>
      <Titulo w={w} p={p}>Eje neutro θ = {eje === "M3" ? "0° / 180°" : "90° / 270°"} · P - {eje}</Titulo>
      <Ejes2D e={e} xs={ejeX} ys={ejeY} etX={`${eje} (tonf·m)`} etY="P (tonf)" t={p} />
      <path d={camino(e, N.M, N.P)} fill="none" stroke={p.nominal} strokeWidth={1.1} strokeDasharray={p.nominalDash} />
      <path d={camino(e, R.M, R.P)} fill={p.relleno} stroke={p.reducido} strokeWidth={1.6} />
      {dem.map((d, i) => <Marca key={i} x={e.X(d[eje])} y={e.Y(d.P)} r={2.4} color={d.dc > 1 ? p.ce : p.cp} borde={p.bordeMarca} />)}
      <Leyenda t={p} x={e.X(-limM) + 8} y={h - 52} items={[
        { color: p.nominal, texto: "Nominal", dash: p.nominalDash }, { color: p.reducido, texto: "Reducido" },
        { color: p.cp, texto: "Componentes de demanda", punto: true, borde: p.bordeMarca },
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
      {piezas && sec.zonas.flatMap((z) => piezasDeZona(z, sec)).map((q) => (
        <polyline key={q.nombre} points={q.puntos.map(pt).join(" ")} fill="none" stroke={colorPieza({ tipo: q.tipo === "G" ? "G" : "E", elemento: q.principal ? "Estribo principal" : "" })}
                  strokeWidth={Math.max(0.8, q.db * en.k * 0.55)} strokeLinejoin="round" strokeLinecap="round" />
      ))}
      {sec.barras.map((b) => <circle key={b.id} cx={en.X(b.x)} cy={en.Y(b.y)} r={Math.max(1.3, (diametroCm(b.d) / 2) * en.k)} fill={COLOR_SECCION.barra} />)}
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

/** Sección con sus ejes locales 2 y 3 en el centroide y sus dimensiones totales. */
export function SeccionEjes({ sec, w, h, p = PALETA_APP, piezas = false }: { sec: SeccionMuro; w: number; h: number; p?: PaletaMuro; piezas?: boolean }) {
  const L = limitesSeccion(sec);
  const en = encuadrar(sec, 30, 26, w - 60, h - 56);
  const f = Math.min(60, 0.22 * Math.min(w, h));
  return (
    <g fontFamily={p.fuente}>
      <Titulo w={w} p={p}>{sec.nombre} · sección y ejes locales</Titulo>
      <DibujoSeccion sec={sec} en={en} piezas={piezas} />
      <Flecha x1={en.X(0)} y1={en.Y(0)} x2={en.X(0) + f} y2={en.Y(0)} color={p.eje2} texto="2" fs={p.fs} />
      <Flecha x1={en.X(0)} y1={en.Y(0)} x2={en.X(0)} y2={en.Y(0) - f} color={p.eje3} texto="3" fs={p.fs} />
      <circle cx={en.X(0)} cy={en.Y(0)} r={2.2} fill={p.texto} />
      <g fontSize={p.fs - 1.5} fill={p.texto}>
        <line x1={en.X(L.xmin)} x2={en.X(L.xmax)} y1={en.Y(L.ymin) + 14} y2={en.Y(L.ymin) + 14} stroke={p.tenue} strokeWidth={0.6} />
        <text x={(en.X(L.xmin) + en.X(L.xmax)) / 2} y={en.Y(L.ymin) + 25} textAnchor="middle">{fmt2((L.xmax - L.xmin) / 100)} m</text>
        <line x1={en.X(L.xmax) + 14} x2={en.X(L.xmax) + 14} y1={en.Y(L.ymin)} y2={en.Y(L.ymax)} stroke={p.tenue} strokeWidth={0.6} />
        <text transform={`translate(${en.X(L.xmax) + 24},${(en.Y(L.ymin) + en.Y(L.ymax)) / 2}) rotate(-90)`} textAnchor="middle">{fmt2((L.ymax - L.ymin) / 100)} m</text>
      </g>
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
 *  distribución lineal de deformaciones (εcu = 0.003 en la fibra extrema, cero en el eje neutro). */
export function CasoBorde({ r, pl, w, h, p = PALETA_APP, deformaciones = true, piezas = false }: {
  r: ResultadoMuro; pl: PlanoBorde; w: number; h: number; p?: PaletaMuro; deformaciones?: boolean; piezas?: boolean;
}) {
  const id = useId().replace(/:/g, "");
  const sec = r.seccion, c = pl.critico.c, g = geometriaCaso(sec, pl.theta);
  const lc = pl.requiere ? (pl.l_conf_exacto ?? pl.l_conf) : 0;
  const top = 34, A = deformaciones ? Math.min(46, 0.14 * (g.horizontal ? h : w)) : 0, gap = deformaciones ? 22 : 0;
  // Caja de la sección y franja de deformaciones alineada con el eje de compresión (con lugar para los rótulos)
  const caja = g.horizontal
    ? { x0: 24, y0: top + 6, w: w - 48, h: h - top - 28 - (deformaciones ? 2 * A + gap + 8 : 0) }
    : { x0: 24, y0: top + 12, w: w - 60 - (deformaciones ? 2 * A + gap + 60 : 0), h: h - top - 30 };
  const en = encuadrar(sec, caja.x0, caja.y0, caja.w, Math.max(20, caja.h));
  const franja = (d0: number, d1: number, color: string, op: number) => {
    const q = g.rect(d0, d1);
    return <rect x={en.X(q.x0)} y={en.Y(q.y1)} width={(q.x1 - q.x0) * en.k} height={(q.y1 - q.y0) * en.k} fill={color} fillOpacity={op} clipPath={`url(#${id})`} />;
  };
  // Las líneas del eje neutro y de c límite cruzan la sección y bajan (o siguen) hasta el diagrama de deformaciones
  const finLinea = g.horizontal ? en.Y(g.L.ymin) + (deformaciones ? gap + 2 * A + 4 : 10) : en.X(g.L.xmax) + (deformaciones ? gap + 2 * A + 12 : 10);
  const linea = (d: number, color: string, et: string, dash: string, dy: number) => {
    const v = g.a(d);
    const [x1, y1, x2, y2] = g.horizontal
      ? [en.X(v), en.Y(g.L.ymax) - 6, en.X(v), finLinea]
      : [en.X(g.L.xmin) - 6, en.Y(v), finLinea, en.Y(v)];
    return (
      <g>
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth={1.2} strokeDasharray={dash} />
        <text x={g.horizontal ? x2 : x2 + 3} y={g.horizontal ? y2 + 10 + dy : y2 + 3 + dy} fontSize={p.fs - 2} fill={color} textAnchor={g.horizontal ? "middle" : "start"}>{et}</text>
      </g>
    );
  };
  // Deformaciones: ε(d) = 0.003 (c − d)/c, d = profundidad desde la fibra extrema comprimida
  const eFar = (0.003 * (c - g.H)) / Math.max(c, 1e-6);
  const esc = A / Math.max(0.003, Math.abs(eFar));
  let def: ReactNode = null;
  if (deformaciones && c > 0) {
    const dN = Math.min(c, g.H);
    if (g.horizontal) {
      const y0 = en.Y(g.L.ymin) + gap + A;
      const X = (d: number) => en.X(g.a(d));
      const comp = `${X(0)},${y0} ${X(0)},${y0 - 0.003 * esc} ${X(dN)},${y0}`;
      const trac = c < g.H ? `${X(c)},${y0} ${X(g.H)},${y0} ${X(g.H)},${y0 - eFar * esc}` : "";
      def = (
        <g fontSize={p.fs - 2} fill={p.texto}>
          <polygon points={comp} fill={p.compresion} fillOpacity={0.75} stroke={p.compresion} strokeWidth={0.6} />
          {trac && <polygon points={trac} fill={p.traccion} fillOpacity={0.6} stroke={p.traccion} strokeWidth={0.6} />}
          <line x1={X(0)} x2={X(g.H)} y1={y0} y2={y0} stroke={p.texto} strokeWidth={0.8} />
          <text x={X(0)} y={y0 - 0.003 * esc - 3} textAnchor={g.s > 0 ? "end" : "start"}>εcu = 0.003</text>
          {trac && <text x={X(g.H)} y={y0 - eFar * esc + 11} textAnchor={g.s > 0 ? "start" : "end"}>ε = {Math.abs(eFar).toFixed(4)}</text>}
        </g>
      );
    } else {
      const x0 = en.X(g.L.xmax) + gap + A + 6;
      const Y = (d: number) => en.Y(g.a(d));
      const comp = `${x0},${Y(0)} ${x0 + 0.003 * esc},${Y(0)} ${x0},${Y(dN)}`;
      const trac = c < g.H ? `${x0},${Y(c)} ${x0},${Y(g.H)} ${x0 + eFar * esc},${Y(g.H)}` : "";
      def = (
        <g fontSize={p.fs - 2} fill={p.texto}>
          <polygon points={comp} fill={p.compresion} fillOpacity={0.75} stroke={p.compresion} strokeWidth={0.6} />
          {trac && <polygon points={trac} fill={p.traccion} fillOpacity={0.6} stroke={p.traccion} strokeWidth={0.6} />}
          <line x1={x0} x2={x0} y1={Y(0)} y2={Y(g.H)} stroke={p.texto} strokeWidth={0.8} />
          <text x={x0 + 0.003 * esc + 2} y={Y(0) + (g.s > 0 ? -3 : 10)}>εcu = 0.003</text>
          {trac && <text x={x0 + eFar * esc} y={Y(g.H) + (g.s > 0 ? 11 : -4)} textAnchor="middle">ε = {Math.abs(eFar).toFixed(4)}</text>}
        </g>
      );
    }
  }
  return (
    <g fontFamily={p.fuente}>
      <Titulo w={w} p={p} sub={`c = ${fmt2(c)} cm · c lím = ${fmt2(pl.c_lim)} cm · ${pl.requiere ? `requiere borde, Lc = ${fmt2(lc)} cm` : "no requiere borde"}`}>
        {NOMBRE_CASO_BORDE[pl.theta] ?? `θ = ${pl.theta}°`} · θ = {pl.theta}°
      </Titulo>
      <DibujoSeccion sec={sec} en={en} clip={id} piezas={piezas} />
      {franja(0, Math.min(c, g.H), p.zonaC, 0.38)}
      {lc > 0 && franja(0, Math.min(lc, g.H), p.lconf, 0.55)}
      {linea(Math.min(c, g.H), p.eneutro, "EN · ε = 0", "6 3", 0)}
      {pl.c_lim < g.H && linea(pl.c_lim, p.clim, "c lím", "3 3", Math.abs(pl.c_lim - c) * en.k < 40 ? (g.horizontal ? 10 : 11) : 0)}
      {def}
    </g>
  );
}

// ---------------------------------------------------------------------------
// Cortante por capacidad
// ---------------------------------------------------------------------------
/** Curva nominal completa del eje (las dos ramas, con signo) con P = Pu, y Mn (intersección), Mpr (curva probable 1.25 fy)
 *  y Mua del lado del signo de Mua. */
export function GraficoInterseccionCorte({ r, eje, f, w, h, p = PALETA_APP }: { r: ResultadoMuro; eje: string; f: FilaCorte; w: number; h: number; p?: PaletaMuro }) {
  const comp = eje === "2" ? "M3" : "M2";
  const nom = r.superficie[comp].nominal, prob = r.superficie[comp].probable;
  const sg = f.Mua < 0 ? -1 : 1;
  // Curva cerrada: rama positiva de P máx a P mín y vuelta por la negativa
  const cerrada = (d: DiagramaEje) => ({ M: [...d.M_pos, ...[...d.M_neg].reverse()], P: [...d.P, ...[...d.P].reverse()] });
  const Pu = f.P ?? r.cargas.find((c) => c.combo === f.combo)?.P ?? 0;
  const cN = cerrada(nom), cP = prob ? cerrada(prob) : null;
  const lim = rangoLibre([...cN.M, ...(cP?.M ?? []), f.Mua].flatMap((v) => [v, -v]))[1];
  const ejeX = [-lim, lim], ejeY = rangoLibre([...nom.P, ...(prob?.P ?? []), Pu]);
  const e = escalas(w, h, ejeX, ejeY, { l: 46, r: 14, t: 34, b: 30 });
  const linea = (M: number[], P: number[]) => M.map((m, i) => `${i ? "L" : "M"}${e.X(m)},${e.Y(P[i])}`).join(" ") + "Z";
  const tinta = (c: string) => (c === "#fff" ? p.texto : c);
  return (
    <g fontFamily={p.fuente}>
      <Titulo w={w} p={p} sub={f.Mn !== null ? `Mn = ${fmt2(f.Mn)} · Mua = ${fmt2(Math.abs(f.Mua))} · Mn/Mua = ${fmt2(f.chi ?? NaN)} · factor = ${fmt2(f.factor)}` : "Combinación sin sismo: Vu = Vua"}>
        V{eje} · {f.combo}{f.ubicacion ? ` (${f.ubicacion})` : ""} · Pu = {fmt2(Pu)} tonf
      </Titulo>
      <Ejes2D e={e} xs={ejeX} ys={ejeY} etX={`${comp} (tonf·m)`} etY="P (tonf)" t={p} />
      {cP && <path d={linea(cP.M, cP.P)} fill="none" stroke={p.probable} strokeWidth={1} strokeDasharray="5 3" />}
      <path d={linea(cN.M, cN.P)} fill="none" stroke={p.reducido} strokeWidth={1.7} />
      <line x1={e.X(-lim)} x2={e.X(lim)} y1={e.Y(Pu)} y2={e.Y(Pu)} stroke={p.texto} strokeWidth={0.9} strokeDasharray="6 3" />
      <Marca x={e.X(f.Mua)} y={e.Y(Pu)} r={3.5} forma="x" color={p.demanda} />
      {f.Mn !== null && <>
        <Marca x={e.X(sg * f.Mn)} y={e.Y(Pu)} r={3.6} color={p.mn} borde={p.bordeMarca} />
        <text x={e.X(sg * f.Mn)} y={e.Y(Pu) - 7} fontSize={p.fs - 1.5} fill={tinta(p.mn)} textAnchor="middle">Mn = {fmt2(f.Mn)}</text>
      </>}
      {finito(f.Mpr) && <>
        <Marca x={e.X(sg * f.Mpr)} y={e.Y(Pu)} r={3.6} forma="d" color={p.mpr} borde={p.bordeMarca} />
        <text x={e.X(sg * f.Mpr)} y={e.Y(Pu) + 15} fontSize={p.fs - 1.5} fill={tinta(p.mpr)} textAnchor="middle">Mpr = {fmt2(f.Mpr)}</text>
      </>}
      {w >= 380 && h >= 240 && <Leyenda t={p} x={w - 168} y={44} items={[
        { color: p.reducido, texto: "Curva nominal (fy, ϕ = 1)" }, ...(prob ? [{ color: p.probable, texto: "Curva probable (1.25 fy)", dash: "5 3" }] : []),
        { color: p.texto, texto: "P = Pu", dash: "6 3" }, { color: p.mn, texto: "Mn: intersección", punto: true, borde: p.bordeMarca },
        { color: p.mpr, texto: "Mpr a la misma Pu", punto: true, forma: "d", borde: p.bordeMarca }, { color: p.demanda, texto: "Mua", punto: true, forma: "x" },
      ]} />}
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
      <Titulo w={w} p={p} sub={ce ? `${ce.paneles.map((q) => q.panel).join(", ")} · d = 0.8 lw` : "sin paños en esta dirección"}>Corte V{eje} · Acv = {Acv.toFixed(4)} m²</Titulo>
      <DibujoSeccion sec={sec} en={en} />
      {sec.paneles.filter((q) => ids.has(q.id)).map((q) => {
        const L = Math.hypot(q.x2 - q.x1, q.y2 - q.y1) || 1, nx = -(q.y2 - q.y1) / L * q.t / 2, ny = (q.x2 - q.x1) / L * q.t / 2;
        const pts = [[q.x1 + nx, q.y1 + ny], [q.x2 + nx, q.y2 + ny], [q.x2 - nx, q.y2 - ny], [q.x1 - nx, q.y1 - ny]];
        return <polygon key={q.id} points={pts.map((c) => `${en.X(c[0])},${en.Y(c[1])}`).join(" ")} fill={p.area} fillOpacity={0.45} stroke={p.area} strokeWidth={0.8} />;
      })}
    </g>
  );
}

