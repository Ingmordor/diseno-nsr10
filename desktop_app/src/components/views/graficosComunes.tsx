// Gráficos comunes de columnas y muros: ejes, diagrama P-M de diseño, contornos por combinación y superficie 3D.
// Un solo componente por tipo de gráfico, para que columnas y muros se vean y se usen igual.
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { fmt2 } from "../../lib/geometria";
import { useBeamStore } from "../../store/useBeamStore";

export const FS = 9;

/** Tamaño del contenedor (los SVG se dibujan en píxeles para que el texto no escale con la sección). */
export function useTamano<T extends HTMLElement>(): [React.RefObject<T>, { w: number; h: number }] {
  const ref = useRef<T>(null);
  const [t, setT] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setT({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, t];
}

export interface Ejes { X: (v: number) => number; Y: (v: number) => number; w: number; h: number }

export function escalas(w: number, h: number, xs: number[], ys: number[], m = { l: 46, r: 14, t: 22, b: 30 }): Ejes {
  const xmin = Math.min(0, ...xs), xmax = Math.max(0, ...xs), ymin = Math.min(0, ...ys), ymax = Math.max(0, ...ys);
  const dx = (xmax - xmin) || 1, dy = (ymax - ymin) || 1;
  return { X: (v) => m.l + ((v - xmin) / dx) * (w - m.l - m.r), Y: (v) => h - m.b - ((v - ymin) / dy) * (h - m.t - m.b), w, h };
}

export function marcas(min: number, max: number, n = 5): number[] {
  const paso = Math.pow(10, Math.floor(Math.log10(Math.max(1e-9, (max - min) / n))));
  const p = [1, 2, 5, 10].map((f) => f * paso).find((q) => (max - min) / q <= n + 1) ?? paso * 10;
  const out: number[] = [];
  for (let v = Math.ceil(min / p) * p; v <= max + 1e-9; v += p) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

/** Límites de un eje con aire: 12 % más allá de los datos y hasta un valor redondo, sin pegarse al máximo. */
export function rangoLibre(vals: number[]): [number, number] {
  const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals), aire = 0.12 * ((hi - lo) || 1);
  const q = [lo < 0 ? lo - aire : 0, hi > 0 ? hi + aire : 0] as const;
  const m = marcas(q[0], q[1]), paso = (m.length > 1 ? m[1] - m[0] : (q[1] - q[0]) || 1) / 2;   // media marca: sin holgura excesiva
  return [Math.floor(q[0] / paso - 1e-9) * paso, Math.ceil(q[1] / paso + 1e-9) * paso];
}

/** Colores de ejes y leyendas: los de la app (por defecto) o los de la memoria de cálculo (blanco y negro). */
export interface TintaEjes { texto: string; tenue: string; rejilla: string; ejes: string; fs: number }
export const TINTA_APP: TintaEjes = { texto: "var(--sb-text)", tenue: "var(--sb-text-dim)", rejilla: "var(--sb-border)", ejes: "var(--sb-concrete-line)", fs: FS };

export function Ejes2D({ e, xs, ys, etX, etY, t = TINTA_APP }: { e: Ejes; xs: number[]; ys: number[]; etX: string; etY: string; t?: TintaEjes }) {
  const mx = marcas(Math.min(0, ...xs), Math.max(0, ...xs)), my = marcas(Math.min(0, ...ys), Math.max(0, ...ys));
  return (
    <g fontSize={t.fs - 2} fill={t.tenue}>
      {mx.map((v) => <g key={`x${v}`}><line x1={e.X(v)} x2={e.X(v)} y1={e.Y(Math.min(0, ...ys))} y2={e.Y(Math.max(0, ...ys))} stroke={t.rejilla} strokeWidth={0.5} /><text x={e.X(v)} y={e.Y(Math.min(0, ...ys)) + 11} textAnchor="middle">{v}</text></g>)}
      {my.map((v) => <g key={`y${v}`}><line y1={e.Y(v)} y2={e.Y(v)} x1={e.X(Math.min(0, ...xs))} x2={e.X(Math.max(0, ...xs))} stroke={t.rejilla} strokeWidth={0.5} /><text x={40} y={e.Y(v) + 3} textAnchor="end">{v}</text></g>)}
      <line x1={e.X(0)} x2={e.X(0)} y1={e.Y(Math.min(0, ...ys))} y2={e.Y(Math.max(0, ...ys))} stroke={t.ejes} strokeWidth={0.8} />
      <line y1={e.Y(0)} y2={e.Y(0)} x1={e.X(Math.min(0, ...xs))} x2={e.X(Math.max(0, ...xs))} stroke={t.ejes} strokeWidth={0.8} />
      <text x={e.w - 14} y={e.h - 6} textAnchor="end" fill={t.texto}>{etX}</text>
      <text x={8} y={12} fill={t.texto}>{etY}</text>
    </g>
  );
}

export const camino = (e: Ejes, M: number[], P: number[]) => M.map((m, i) => `${i ? "L" : "M"}${e.X(m)},${e.Y(P[i])}`).join(" ") + "Z";

export interface ItemLeyenda { color: string; texto: string; dash?: string; punto?: boolean; forma?: "o" | "s" | "d" | "x"; borde?: string }

/** Marca de un punto: círculo, cuadrado, rombo o aspa (las formas distinguen los puntos cuando se imprime en blanco y negro). */
export function Marca({ x, y, r = 3, forma = "o", color, borde, children }: { x: number; y: number; r?: number; forma?: ItemLeyenda["forma"]; color: string; borde?: string; children?: React.ReactNode }) {
  const st = { fill: color, stroke: borde ?? "none", strokeWidth: borde ? 0.9 : 0 };
  if (forma === "s") return <rect x={x - r} y={y - r} width={2 * r} height={2 * r} {...st}>{children}</rect>;
  if (forma === "d") return <rect x={x - r} y={y - r} width={2 * r} height={2 * r} transform={`rotate(45 ${x} ${y})`} {...st}>{children}</rect>;
  if (forma === "x") return <path d={`M${x - r},${y - r}L${x + r},${y + r}M${x - r},${y + r}L${x + r},${y - r}`} stroke={color} strokeWidth={1.4}>{children}</path>;
  return <circle cx={x} cy={y} r={r} {...st}>{children}</circle>;
}

export function Leyenda({ items, x, y, t = TINTA_APP }: { items: ItemLeyenda[]; x: number; y: number; t?: TintaEjes }) {
  return (
    <g fontSize={t.fs - 2} fill={t.texto}>
      {items.map((it, i) => (
        <g key={it.texto} transform={`translate(${x},${y + i * 11})`}>
          {it.punto ? <Marca x={5} y={-3} r={2.6} forma={it.forma} color={it.color} borde={it.borde} /> : <line x1={0} y1={-3} x2={11} y2={-3} stroke={it.color} strokeWidth={1.4} strokeDasharray={it.dash} />}
          <text x={15} y={0}>{it.texto}</text>
        </g>
      ))}
    </g>
  );
}

// ---------------------------------------------------------------------------
// Diagrama P-M de diseño
// ---------------------------------------------------------------------------
export interface PuntoPM { clave: string; M: number; P: number; dc: number; texto: string }

/** Diagrama de interacción de diseño (ϕPn - ϕMn, curva cerrada) con los pares Pu - Mu de las combinaciones. */
export function DiagramaPMDiseno({ M, P, puntos, titulo, subtitulo, etM, alerta = false }: {
  M: number[]; P: number[]; puntos: PuntoPM[]; titulo: string; subtitulo?: string; etM: string; alerta?: boolean;
}) {
  const [ref, { w, h }] = useTamano<HTMLDivElement>();
  const [tip, setTip] = useState<string | null>(null);
  const xs = [...M, ...puntos.map((d) => d.M)], ys = [...P, ...puntos.map((d) => d.P)];
  // Ejes libres: M centrado en cero y con aire a los lados, y P con aire arriba y abajo
  const limM = rangoLibre(xs.flatMap((v) => [v, -v]))[1];
  const ejeX = [-limM, limM], ejeY = rangoLibre(ys);
  const e = escalas(w, h, ejeX, ejeY, { l: 46, r: 14, t: subtitulo ? 34 : 22, b: 30 });
  return (
    <div ref={ref} className="relative h-full w-full">
      {w > 0 && (
        <svg width={w} height={h}>
          <text x={w / 2} y={13} fontSize={FS + 1} textAnchor="middle" fill="var(--sb-text)" fontWeight={600}>{titulo}</text>
          {subtitulo && <text x={w / 2} y={25} fontSize={FS} textAnchor="middle" fill="var(--sb-text-dim)">{subtitulo}</text>}
          <Ejes2D e={e} xs={ejeX} ys={ejeY} etX="" etY="P (tonf)" />
          <path d={camino(e, M, P)} fill="rgba(46,157,74,0.06)" stroke="var(--sb-phi)" strokeWidth={1.7} />
          {puntos.map((d) => (
            <circle key={d.clave} cx={e.X(d.M)} cy={e.Y(d.P)} r={3.1}
                    fill={d.dc > 1 ? "var(--sb-fail)" : "var(--sb-ok)"} stroke="var(--sb-bg)" strokeWidth={0.8}
                    onMouseEnter={() => setTip(d.texto)} onMouseLeave={() => setTip(null)} />
          ))}
          {alerta && puntos.filter((d) => d.dc > 1).map((d) => (
            <circle key={d.clave} cx={e.X(d.M)} cy={e.Y(d.P)} r={9} fill="rgba(220, 38, 38, 0.1)" stroke="#dc2626" strokeWidth={1.6} strokeDasharray="4 2" pointerEvents="none">
              <animate attributeName="stroke-opacity" values="1;0.25;1" dur="1.2s" repeatCount="indefinite" />
            </circle>
          ))}
          <text x={w / 2} y={h - 6} fontSize={FS - 1} textAnchor="middle" fill="var(--sb-text)">{etM}</text>
        </svg>
      )}
      {tip && <div className="pointer-events-none absolute left-12 top-5 rounded-[3px] border border-[var(--sb-border)] bg-[var(--sb-bg)] px-1.5 py-0.5 text-[10px] shadow-sm">{tip}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Contornos de momentos a la Pu de cada combinación
// ---------------------------------------------------------------------------
/** Un color por combinación (se repiten pasado el décimo). */
export const COLORES_COMBO = ["#2e9d4a", "#2563eb", "#d97706", "#7c3aed", "#0891b2", "#db2777", "#65a30d", "#b45309", "#4f46e5", "#0d9488"];

/** Contorno ϕMn1 - ϕMn2 de una combinación a su Pu (puntos [M1, M2]) y su demanda (Mx = M1, My = M2). */
export interface ContornoCombinacion { etiqueta: string; P: number; Mx: number; My: number; dc: number; puntos: number[][] }

/** Texto más grande en los ejes del contorno (marcas y rótulos legibles a cualquier tamaño). */
const TINTA_CONTORNO: TintaEjes = { ...TINTA_APP, fs: FS + 3 };

/** Contorno ϕMn1 - ϕMn2 de una combinación a su Pu, con su demanda. La escala es la de todos los contornos, para que
 *  no salte al pasar de uno a otro. */
export function ContornoCombinacionSvg({ contornos, c, titulo, etX, etY, nombreX, nombreY }: {
  contornos: ContornoCombinacion[]; c: ContornoCombinacion; titulo: string; etX: string; etY: string; nombreX: string; nombreY: string;
}) {
  const [ref, { w, h }] = useTamano<HTMLDivElement>();
  const lim = useMemo(() => rangoLibre([1, ...contornos.flatMap((q) => q.puntos.flatMap(([a, b]) => [a, -a, b, -b])),
    ...contornos.flatMap((d) => [d.Mx, -d.Mx, d.My, -d.My])])[1], [contornos]);
  const arriba = 26, abajo = 34;
  const lado = Math.min(w - 76, h - arriba - abajo);
  const cy = (arriba + h - abajo) / 2;
  const e: Ejes = { X: (v) => w / 2 + 6 + (v / lim) * (lado / 2), Y: (v) => cy - (v / lim) * (lado / 2), w, h };
  const mal = c.dc > 1;
  return (
    <div ref={ref} className="h-full w-full">
      {w > 0 && lado > 40 && (
        <svg width={w} height={h}>
          <text x={w / 2} y={15} fontSize={FS + 2} textAnchor="middle" fill="var(--sb-text)" fontWeight={600}>{titulo}</text>
          <Ejes2D e={e} xs={[-lim, lim]} ys={[-lim, lim]} etX={etX} etY={etY} t={TINTA_CONTORNO} />
          {c.puntos.length > 2 && (
            <path d={`${camino(e, c.puntos.map((q) => q[0]), c.puntos.map((q) => q[1]))} Z`} fill="rgba(46,157,74,0.08)" stroke="var(--sb-phi)" strokeWidth={1.8}>
              <title>ϕMn a Pu = {fmt2(c.P)} tonf</title>
            </path>
          )}
          <circle cx={e.X(c.Mx)} cy={e.Y(c.My)} r={4.2} fill={mal ? "var(--sb-fail)" : "var(--sb-ok)"} stroke="#000" strokeWidth={1}>
            <title>{c.etiqueta}: Pu = {fmt2(c.P)} · {nombreX} = {fmt2(c.Mx)} · {nombreY} = {fmt2(c.My)} · D/C = {fmt2(c.dc)}</title>
          </circle>
        </svg>
      )}
    </div>
  );
}

/** Superficie 3D a la izquierda y, a la derecha, el contorno de una combinación con su punto; debajo del contorno se
 *  elige cuál ver (por defecto el que gobierna). La superficie dibuja el mismo contorno a su Pu. */
export function InteraccionBiaxial({ superficie, puntos, contornos, gobernante, etX, etY, nombreX, nombreY }: {
  superficie: { Mx: number[][]; My: number[][]; P: number[][] }; puntos: PuntoSuperficie[];
  contornos: ContornoCombinacion[]; gobernante: string; etX: string; etY: string; nombreX: string; nombreY: string;
}) {
  const [ref, { w }] = useTamano<HTMLDivElement>();
  const [elegida, setElegida] = useState<string | null>(null);
  const i = Math.max(0, contornos.findIndex((c) => c.etiqueta === (elegida ?? gobernante)));
  const c = contornos[i];
  const apilado = w > 0 && w < 560;
  const titulo = `P-${nombreX.toUpperCase()}-${nombreY.toUpperCase()}`;
  const mover = (d: number) => setElegida(contornos[(i + d + contornos.length) % contornos.length].etiqueta);
  return (
    <div ref={ref} className={`flex h-full w-full ${apilado ? "flex-col" : ""}`}>
      <div className="min-h-0 min-w-0 flex-1">
        <SuperficieInteraccion Mx={superficie.Mx} My={superficie.My} P={superficie.P} puntos={puntos} ejeX={nombreX} ejeY={nombreY} contorno={c} />
      </div>
      <div className={`flex min-h-0 min-w-0 flex-1 flex-col border-[var(--sb-border)] ${apilado ? "border-t" : "border-l"}`}>
        <div className="min-h-0 flex-1">
          {c ? <ContornoCombinacionSvg contornos={contornos} c={c} titulo={titulo} etX={etX} etY={etY} nombreX={nombreX} nombreY={nombreY} />
             : <div className="flex h-full items-center justify-center text-[11px] text-[var(--sb-text-dim)]">Sin combinaciones.</div>}
        </div>
        {c && (
          <div className="flex shrink-0 items-center gap-1 border-t border-[var(--sb-border)] bg-[var(--sb-panel)] px-2 py-1 text-[10.5px]">
            <button type="button" className="sb-btn px-1.5" title="Anterior" onClick={() => mover(-1)}>‹</button>
            <select className="sb-input min-w-0 flex-1" value={c.etiqueta} onChange={(ev) => setElegida(ev.target.value)}>
              {contornos.map((q) => (
                <option key={q.etiqueta} value={q.etiqueta}>
                  {q.etiqueta} · Pu = {fmt2(q.P)} · D/C {fmt2(q.dc)}{q.etiqueta === gobernante ? " (gobierna)" : ""}
                </option>
              ))}
            </select>
            <button type="button" className="sb-btn px-1.5" title="Siguiente" onClick={() => mover(1)}>›</button>
            <span className={`ml-1 shrink-0 font-semibold ${c.dc > 1 ? "text-[var(--sb-fail)]" : "text-[var(--sb-ok)]"}`}>D/C {fmt2(c.dc)}</span>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Superficie de interacción 3D
// ---------------------------------------------------------------------------
export interface PuntoSuperficie { Mx: number; My: number; P: number; dc: number }

/** Libera geometrías, materiales y texturas de un grupo (memoria de la GPU) antes de reemplazarlo. */
function liberar(g: THREE.Object3D) {
  g.traverse((o) => {
    if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
    if (o instanceof THREE.Sprite) { o.material.map?.dispose(); o.material.dispose(); }
  });
}

/**
 * Superficie de interacción ϕPn-ϕMn1-ϕMn2 (Three.js) con los puntos de demanda. Malla por filas: cada fila es una
 * curva (un ángulo) y cada columna un mismo índice de punto en todas las curvas.
 */
export function SuperficieInteraccion({ Mx, My, P, puntos, ejeX, ejeY, contorno }: {
  Mx: number[][]; My: number[][]; P: number[][]; puntos: PuntoSuperficie[]; ejeX: string; ejeY: string;
  /** Contorno a resaltar (el de InteraccionBiaxial): se dibuja a su Pu con su punto de demanda. */
  contorno?: ContornoCombinacion;
}) {
  const host = useRef<HTMLDivElement>(null);
  const tema = useBeamStore((s) => s.tema);
  // Motor gráfico único mientras la vista está abierta: al cambiar de columna o muro solo se reemplaza el contenido
  const motor = useRef<{ escena: THREE.Scene; contenido: THREE.Group; resaltado: THREE.Group; renderer: THREE.WebGLRenderer; pedir: () => void } | null>(null);
  // Escala común de la superficie, sus puntos y el contorno: M en [-1, 1] (plano XY), P en altura hasta 1.4
  const escala = useMemo(() => ({
    m: Math.max(1e-6, ...Mx.flat().map(Math.abs), ...My.flat().map(Math.abs)), p: Math.max(1e-6, ...P.flat().map(Math.abs)),
  }), [Mx, My, P]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    el.appendChild(renderer.domElement);
    const escena = new THREE.Scene();
    const camara = new THREE.PerspectiveCamera(40, 1, 0.01, 100);
    camara.up.set(0, 0, 1);   // antes de crear los controles: de eso depende que el giro sea alrededor del eje P
    const ctrl = new OrbitControls(camara, renderer.domElement);
    // Igual que la Vista 3D: izquierdo o derecho gira, central desplaza, rueda acerca hacia el cursor
    ctrl.enableDamping = true;
    ctrl.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
    ctrl.zoomToCursor = true;
    ctrl.minDistance = 0.5;
    ctrl.maxDistance = 12;
    escena.add(new THREE.AmbientLight(0xffffff, 0.75));
    const luz = new THREE.DirectionalLight(0xffffff, 0.6);
    luz.position.set(2, -3, 4);
    escena.add(luz);
    const contenido = new THREE.Group(), resaltado = new THREE.Group();
    escena.add(contenido, resaltado);
    // Dibujo bajo demanda: un fotograma al mover la cámara o cambiar los datos, y los que pida la inercia del giro
    let pendiente = false, vivo = true;
    const dibujar = () => {
      pendiente = false;
      if (!vivo) return;
      const moviendo = ctrl.update();
      renderer.render(escena, camara);
      if (moviendo) pedir();
    };
    const pedir = () => { if (!pendiente) { pendiente = true; requestAnimationFrame(dibujar); } };
    ctrl.addEventListener("change", pedir);
    const vistaInicial = () => {
      // Encuadre con los tres ejes completos y sus rótulos (P llega a ~1.75 sobre el origen)
      camara.position.set(2.9, -2.9, 2.5);
      ctrl.target.set(0, 0, 0.5);
      ctrl.update();
      pedir();
    };
    vistaInicial();
    renderer.domElement.addEventListener("dblclick", vistaInicial);
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth, h = el.clientHeight;
      renderer.setSize(w, h);
      camara.aspect = w / Math.max(1, h);
      camara.updateProjectionMatrix();
      pedir();
    });
    ro.observe(el);
    motor.current = { escena, contenido, resaltado, renderer, pedir };
    return () => {
      vivo = false;
      motor.current = null;
      ro.disconnect();
      renderer.domElement.removeEventListener("dblclick", vistaInicial);
      ctrl.removeEventListener("change", pedir);
      ctrl.dispose();
      liberar(contenido);
      liberar(resaltado);
      renderer.dispose();
      el.removeChild(renderer.domElement);
    };
  }, []);

  // Contenido: superficie, puntos de demanda, ejes y rótulos; se rehace al cambiar los datos o el tema
  useEffect(() => {
    const m = motor.current;
    if (!m) return;
    const oscuro = tema === "oscuro";
    m.renderer.setClearColor(oscuro ? 0x15191e : 0xffffff);
    liberar(m.contenido);
    m.contenido.clear();
    const v = (mx: number, my: number, p: number) => new THREE.Vector3(mx / escala.m, my / escala.m, (p / escala.p) * 1.4);
    const filas = P.length, cols = P[0]?.length ?? 0;
    const pos: number[] = [], idx: number[] = [];
    for (let i = 0; i < filas; i++) for (let j = 0; j < cols; j++) { const q = v(Mx[i][j], My[i][j], P[i][j]); pos.push(q.x, q.y, q.z); }
    for (let i = 0; i < filas - 1; i++) for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j, b = a + cols;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    // Color por carga axial, sea cual sea el tamaño de la superficie: de rojo (mayor P, arriba) a azul (menor P, abajo)
    // pasando por naranja, amarillo, verde y celeste; la escala se ajusta al rango de P de cada superficie
    const zs = pos.filter((_, k) => k % 3 === 2);
    const zMin = Math.min(...zs), zMax = Math.max(...zs), color = new THREE.Color(), colores: number[] = [];
    zs.forEach((z) => {
      const t = zMax > zMin ? (z - zMin) / (zMax - zMin) : 0.5;
      color.setHSL(((1 - t) * 240) / 360, 1, 0.5);
      colores.push(color.r, color.g, color.b);
    });
    geo.setAttribute("color", new THREE.Float32BufferAttribute(colores, 3));
    m.contenido.add(new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.82, side: THREE.DoubleSide, depthWrite: false })));
    m.contenido.add(new THREE.LineSegments(new THREE.WireframeGeometry(geo), new THREE.LineBasicMaterial({ color: oscuro ? 0xffffff : 0x1f2937, transparent: true, opacity: 0.16 })));
    // Puntos de demanda con borde negro (una esfera mayor vista por dentro), como en el contorno
    const geoPunto = new THREE.SphereGeometry(0.022, 12, 8), geoBorde = new THREE.SphereGeometry(0.03, 12, 8);
    puntos.forEach((d) => {
      const q = v(d.Mx, d.My, d.P);
      const esf = new THREE.Mesh(geoPunto.clone(), new THREE.MeshBasicMaterial({ color: d.dc > 1 ? 0xdc2626 : 0x2e9d4a }));
      const borde = new THREE.Mesh(geoBorde.clone(), new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.BackSide }));
      esf.position.copy(q);
      borde.position.copy(q);
      m.contenido.add(esf, borde);
    });
    geoPunto.dispose();
    geoBorde.dispose();
    // Ejes con flecha: M del eje X rojo, M del eje Y verde y P azul (los mismos colores de sus rótulos); todos salen de la
    // superficie: M pasa de |M| máx = 1 y P de la compresión máxima
    const largoP = Math.max(zMax, 0) + 0.22;
    ([[new THREE.Vector3(1, 0, 0), 0xdc2626, 1.18], [new THREE.Vector3(0, 1, 0), 0x16a34a, 1.18], [new THREE.Vector3(0, 0, 1), 0x2563eb, largoP]] as const)
      .forEach(([dir, c, largo]) => {
        const flecha = new THREE.ArrowHelper(dir, new THREE.Vector3(0, 0, 0), largo, c, 0.1, 0.05);
        // Se ven a través de la superficie translúcida, como los ejes de los programas de análisis
        flecha.traverse((q) => { const mat = (q as THREE.Mesh).material as THREE.Material | undefined; if (mat) { mat.depthTest = false; mat.transparent = true; } q.renderOrder = 5; });
        m.contenido.add(flecha);
      });
    // Rótulos de los ejes, siempre de frente a la cámara
    const rotuloEje = (texto: string, x: number, y: number, z: number, color: string) => {
      const lienzo = document.createElement("canvas");
      lienzo.width = 128;
      lienzo.height = 64;
      const c2d = lienzo.getContext("2d")!;
      c2d.font = "bold 40px sans-serif";
      c2d.fillStyle = color;
      c2d.textAlign = "center";
      c2d.textBaseline = "middle";
      c2d.fillText(texto, 64, 32);
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(lienzo), depthTest: false }));
      sp.position.set(x, y, z);
      sp.scale.set(0.24, 0.12, 1);
      m.contenido.add(sp);
    };
    rotuloEje(ejeX, 1.28, 0, 0, "#dc2626");
    rotuloEje(ejeY, 0, 1.28, 0, "#16a34a");
    rotuloEje("P", 0, 0, largoP + 0.12, "#2563eb");
    m.pedir();
  }, [Mx, My, P, puntos, ejeX, ejeY, tema, escala]);

  // Contorno elegido: una línea gruesa a su Pu (visible a través de la superficie) y su punto de demanda más grande
  useEffect(() => {
    const m = motor.current;
    if (!m) return;
    liberar(m.resaltado);
    m.resaltado.clear();
    if (contorno && contorno.puntos.length > 2) {
      const z = (contorno.P / escala.p) * 1.4;
      const curva = new THREE.CatmullRomCurve3(contorno.puntos.map(([a, b]) => new THREE.Vector3(a / escala.m, b / escala.m, z)), true, "centripetal");
      const tubo = new THREE.Mesh(new THREE.TubeGeometry(curva, Math.max(48, contorno.puntos.length * 3), 0.009, 6, true),
        new THREE.MeshBasicMaterial({ color: 0x111111, depthTest: false, transparent: true }));
      tubo.renderOrder = 6;
      m.resaltado.add(tubo);
    }
    if (contorno) {
      const q = new THREE.Vector3(contorno.Mx / escala.m, contorno.My / escala.m, (contorno.P / escala.p) * 1.4);
      const esf = new THREE.Mesh(new THREE.SphereGeometry(0.04, 16, 12), new THREE.MeshBasicMaterial({ color: contorno.dc > 1 ? 0xdc2626 : 0x2e9d4a, depthTest: false, transparent: true }));
      const borde = new THREE.Mesh(new THREE.SphereGeometry(0.052, 16, 12), new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.BackSide, depthTest: false, transparent: true }));
      esf.position.copy(q);
      borde.position.copy(q);
      borde.renderOrder = 7;
      esf.renderOrder = 8;
      m.resaltado.add(borde, esf);
    }
    m.pedir();
  }, [contorno, escala]);
  return (
    <div className="relative h-full w-full">
      <div ref={host} className="absolute inset-0" />
    </div>
  );
}
