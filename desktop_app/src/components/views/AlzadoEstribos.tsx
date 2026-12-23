import { useMemo, type ReactNode } from "react";
import { contextoColumna, contextoPorDefecto, type ContextoColumna, type VigaAlzado } from "../../lib/contextoColumna";
import { formatoCota } from "../../lib/geometria";
import { useBeamStore } from "../../store/useBeamStore";
import { useCimentacionStore } from "../../store/useCimentacionStore";
import type { ResultadoColumna } from "../../types/columnaDTO";
import { COLOR_SECCION } from "../../lib/coloresSeccion";

/** Pisos y vigas alrededor de la columna, leídos del modelo del edificio abierto. */
export function useContextoColumna(r: ResultadoColumna): ContextoColumna {
  const ed = useBeamStore((s) => s.edificio);
  const zapatas = useCimentacionStore((s) => s.zapatas);
  const [x0, y0, x1, y1] = r.seccion.caja;
  const dim = Math.max(x1 - x0, y1 - y0);
  return useMemo(() => contextoColumna(ed, r, dim, zapatas), [ed, r, dim, zapatas]);
}

/** Colores del alzado: los del tema en pantalla y blanco y negro en la memoria. */
export interface Paleta {
  concreto: string; bordeConcreto: string; columna: string; zonaLo: string; empalme: string; barra: string; estribo: string;
  cota: string; texto: string; guia: string;
}

export const PALETA_PANTALLA: Paleta = {
  concreto: COLOR_SECCION.concreto, bordeConcreto: "var(--sb-concrete-line)", columna: "var(--sb-bg)", zonaLo: "rgba(14,165,233,0.10)",
  // Estribos del azul del estribo de la sección (COLOR_SECCION): el alzado y la sección hablan el mismo idioma
  empalme: "rgba(234,88,12,0.13)", barra: "var(--sb-corrida)", estribo: COLOR_SECCION.estribo, cota: "var(--sb-cota)", texto: "var(--sb-text)",
  guia: "var(--sb-text-dim)",
};
export const PALETA_MEMORIA: Paleta = {
  concreto: "#ededed", bordeConcreto: "#000", columna: "#fff", zonaLo: "#f3f3f3", empalme: "#f6e7dc", barra: "#000", estribo: "#000",
  cota: "#000", texto: "#000", guia: "#555",
};

/** Como las cotas de las secciones: separación al concreto, línea auxiliar corta hacia adentro y hacia afuera, y aire entre cadenas (px). */
export const COTA_SEP = 16, AUX_ADENTRO = 7, AUX_AFUERA = 3, AIRE_TEXTO = 4, ENTRE_CADENAS = 12;
/** Separación entre la cara derecha de la columna y el texto de la separación de cada zona (px). */
export const SEP_TEXTO = 10;
/** Ancho de la columna respecto a su escala real en el alzado (visual). */
const ANCHO_VISUAL = 0.9;
/** Tramo de columna que se ve sobre y bajo los nudos (cm). El alto de la cimentación es el espesor de su zapata. */
export const TRAMO = 30;
/** Recubrimiento al extremo de las barras y largo del gancho en la cimentación y el último techo (cm). */
const REC_EXTREMO = 7, GANCHO = 25;

/** Ancho aproximado de un texto en px. */
export const anchoTexto = (t: string, fs: number) => t.length * fs * 0.56;

/** Grosor del estribo en los alzados (columnas y placas): el mismo trazo en los dos dibujos hermanos. */
export const GROSOR_ESTRIBO = 0.75;

/** Separación en cm, sin ceros de más: 7.5, 10, 12.5. */
export const cm = (v: number) => `${+v.toFixed(1)} cm`;

/** Coordenadas distintas, ordenadas (cm). */
const unicos = (v: number[]) => [...v].sort((p, q) => p - q).filter((x, i, l) => i === 0 || x - l[i - 1] > 0.5);

/** Corre hacia abajo (y de pantalla creciente) los textos que quedan a menos de `gap` del anterior, sin cruzarlos. */
export function separar(ys: number[], gap: number): number[] {
  const orden = ys.map((_, i) => i).sort((a, b) => ys[a] - ys[b]);
  const out = [...ys];
  for (let i = 1; i < orden.length; i++) {
    const a = orden[i - 1], b = orden[i];
    if (out[b] - out[a] < gap) out[b] = out[a] + gap;
  }
  return out;
}

/**
 * Alzado de la columna en su entrepiso: nudo inferior (viga del piso de abajo o cimentación), altura libre, nudo superior
 * y los tramos de columna que siguen, cortados. Las vigas salen solo hacia los lados donde llegan en el modelo.
 * Cotas a la izquierda y la separación de cada zona a la derecha, con su línea guía.
 */
export function AlzadoEstribos({ r, w, h, p, fs, ctx, resalte, onEstribos }: {
  r: ResultadoColumna; w: number; h: number; p: Paleta; fs: number;
  /** Lo que rodea a la columna (pisos y vigas); sin él, columna intermedia con vigas a ambos lados. */
  ctx?: ContextoColumna;
  /** Zona a señalar por una alerta. */
  resalte?: "conf" | "centro" | "nudo" | null;
  /** Clic sobre los estribos: abre su edición. */
  onEstribos?: () => void;
}) {
  const c = r.confinamiento;
  const [x0, , x1] = r.seccion.caja;
  const ancho = x1 - x0, H = r.hn * 100, Hn = r.h_viga * 100, Lo = c.Lo;
  const cx = ctx ?? contextoPorDefecto(Hn);
  const inf = cx.cimentacion ? null : cx.inf;
  const hInf = inf ? Math.max(10, inf.h) : 0;
  const emp = c.empalme;
  const CIMIENTO = cx.espesorCimiento;   // cm: espesor de la zapata bajo la columna (planta de la base)

  // Alturas (cm, z = 0 en la cara superior del nudo inferior)
  const zMin = cx.cimentacion ? -CIMIENTO : -hInf - TRAMO;
  const zMax = H + Hn + (cx.ultimo ? 0 : TRAMO);
  const ySup = 8, yInf = h - 8;
  const k = Math.max(0.02, (yInf - ySup) / (zMax - zMin));
  const Y = (z: number) => yInf - (z - zMin) * k;

  // Cadenas de cotas junto a la cara de la columna: 1) zonas, 2) altura libre, 3) empalme; el peralte del nudo, en el
  // extremo de la viga (o junto a la columna si la viga no sale hacia la izquierda)
  const centro = H - 2 * Lo > 1;
  const cotaNudo: [number, number, string] = [H, H + Hn, formatoCota(Hn / 100)];
  const nudoAparte = cx.sup.izq;
  const cadena1: [number, number, string][] = [
    ...(c.zuncho ? [] : [
      [0, Lo, `Lo = ${formatoCota(Lo / 100)}`] as [number, number, string],
      ...(centro ? [[Lo, H - Lo, formatoCota((H - 2 * Lo) / 100)] as [number, number, string]] : []),
      [H - Lo, H, `Lo = ${formatoCota(Lo / 100)}`] as [number, number, string],
    ]),
    ...(nudoAparte ? [] : [cotaNudo]),
  ];
  const cadena2: [number, number, string][] = [[0, H, `hn = ${formatoCota(H / 100)}`]];
  const cadena3: [number, number, string][] = emp ? [[emp[0], emp[1], `Ls = ${formatoCota((emp[1] - emp[0]) / 100)}`]] : [];
  const anchoCadena = (q: [number, number, string][]) => anchoCadenaVertical(q, fs);

  // Separación de cada zona: [z0, z1, texto]; sin cantidades, el consolidado va abajo
  const so = cm(c.So), sr = cm(c.resto), sn = cm(c.s_nudo);
  const nudoInf = inf && !c.zuncho ? c.posiciones_nudo.map((z) => -z).filter((z) => z > -hInf + 2) : [];
  const zonas: [number, number, string][] = [];
  if (c.zuncho) zonas.push([0, H, `Zuncho @${formatoCota(c.So / 100)}`]);   // como el rótulo: «Zuncho Ø3/8"@.05»
  else {
    if (c.posiciones_nudo.length > 0) zonas.push([H, H + Hn, `S = ${sn}`]);
    if (!centro || (c.resto === c.So && c.tramos.length <= 1)) zonas.push([0, H, `So = ${so}`]);
    else {
      zonas.push([H - Lo, H, `So = ${so}`]);
      if (emp && emp[0] > Lo && emp[1] < H - Lo && c.resto !== c.So) {
        const libres = [[Lo, emp[0]], [emp[1], H - Lo]].filter(([a, b]) => b - a >= c.resto);
        if (libres.length) {
          const [a, b] = libres.reduce((m, q) => (q[1] - q[0] > m[1] - m[0] ? q : m));
          zonas.push([a, b, `S = ${sr}`]);
        }
        zonas.push([emp[0], emp[1], `So = ${so} (empalme)`]);
      } else zonas.push([Lo, H - Lo, `S = ${sr}`]);
      zonas.push([0, Lo, `So = ${so}`]);
    }
    if (nudoInf.length) zonas.push([-hInf, 0, `S = ${sn}`]);
  }
  const anchoZonas = Math.max(...zonas.map(([, , t]) => anchoTexto(t, fs)));

  // Ancho de cada lado: la columna va a la escala de la altura, angostada al 90 %. Las cadenas van bajo la viga, junto
  // a la columna; la separación de cada zona, a la derecha de la columna
  const cadenas = COTA_SEP + anchoCadena(cadena1) + ENTRE_CADENAS + anchoCadena(cadena2) + (cadena3.length ? ENTRE_CADENAS + anchoCadena(cadena3) : 0) + 4;
  const textos = SEP_TEXTO + anchoZonas + 6;
  const disp = Math.max(60, w - cadenas - textos);
  const b = Math.max(14, Math.min(ANCHO_VISUAL * ancho * k, disp / 2.6));
  let vuelo = Math.max(16, 0.85 * Math.max(1.5 * b, 72));
  const anchoNudo = nudoAparte ? COTA_SEP + anchoCadena([cotaNudo]) + 4 : 0;
  const lados = () => ({ izq: Math.max(cadenas, nudoAparte ? vuelo + anchoNudo : 0), der: Math.max(vuelo, textos) + 4 });
  const sobra = w - (lados().izq + lados().der + b);
  if (sobra < 0) vuelo = Math.max(16, vuelo + sobra / 2);
  const { izq, der } = lados();
  const libre = Math.max(0, w - (izq + der + b));
  const xl = libre / 2 + izq, xr = xl + b, xm = (xl + xr) / 2;
  const xCad1 = xl - COTA_SEP;
  const xCad2 = xCad1 - anchoCadena(cadena1) - ENTRE_CADENAS;
  const xCad3 = xCad2 - anchoCadena(cadena2) - ENTRE_CADENAS;
  const xNudo = xl - vuelo - COTA_SEP;
  const xTexto = xr + SEP_TEXTO;

  const seg = (x1p: number, y1p: number, x2p: number, y2p: number, grosor = 0.7, color = p.cota): ReactNode =>
    <line x1={x1p} y1={y1p} x2={x2p} y2={y2p} stroke={color} strokeWidth={grosor} />;
  const borde = (x1p: number, y1p: number, x2p: number, y2p: number) => seg(x1p, y1p, x2p, y2p, 0.9, p.bordeConcreto);

  const cadena = (q: [number, number, string][], xp: number) => <CadenaVertical key={`c${xp}`} q={q} xp={xp} Y={Y} p={p} fs={fs} />;

  // Cortes del concreto que sigue: vertical en los extremos de las vigas y horizontal en los tramos de columna
  const corteV = (x: number, ya: number, yb: number) => <CorteVertical x={x} ya={ya} yb={yb} p={p} />;
  const corteH = (y: number, xa: number, xb: number) => <CorteHorizontal y={y} xa={xa} xb={xb} p={p} />;

  /** Nudo entre zA y zB con las vigas que llegan a cada lado; arriba/abajo: si se cierra con la cara de la viga. */
  const nudo = (zA: number, zB: number, v: VigaAlzado | null, clave: string, cerrarArriba: boolean, cerrarAbajo: boolean) => {
    const ia = v?.izq ? xl - vuelo : xl, da = v?.der ? xr + vuelo : xr;
    const ya = Y(zB), yb = Y(zA);
    return (
      <g key={clave}>
        <rect x={ia} y={ya} width={da - ia} height={yb - ya} fill={p.concreto} />
        {cerrarArriba ? borde(ia, ya, da, ya) : <>{ia < xl && borde(ia, ya, xl, ya)}{da > xr && borde(xr, ya, da, ya)}</>}
        {cerrarAbajo ? borde(ia, yb, da, yb) : <>{ia < xl && borde(ia, yb, xl, yb)}{da > xr && borde(xr, yb, da, yb)}</>}
        {ia < xl ? corteV(ia, ya, yb) : borde(xl, ya, xl, yb)}
        {da > xr ? corteV(da, ya, yb) : borde(xr, ya, xr, yb)}
      </g>
    );
  };

  /** Tramo de columna cortado que sigue sobre o bajo un nudo; dl, dr: caras corridas hacia adentro (px), por cambio de sección. */
  const tramo = (zA: number, zB: number, corteArriba: boolean, dl = 0, dr = 0) => (
    <g>
      <rect x={xl + dl} y={Y(zB)} width={b - dl - dr} height={(zB - zA) * k} fill={p.concreto} />
      {borde(xl + dl, Y(zA), xl + dl, Y(zB))}{borde(xr - dr, Y(zA), xr - dr, Y(zB))}
      {corteH(corteArriba ? Y(zB) : Y(zA), xl + dl, xr - dr)}
    </g>
  );

  // Barras vistas en el alzado: una por posición en el ancho de la sección
  const posX = unicos(r.seccion.barras.map((q) => q.x)).map((x) => xl + ((x - x0) / ancho) * b);
  const xe1 = xl + Math.min(5, b * 0.08), xe2 = xr - Math.min(5, b * 0.08);
  const zBarraInf = cx.cimentacion ? -CIMIENTO + REC_EXTREMO : zMin + 1;
  const zBarraSup = cx.ultimo ? H + Hn - REC_EXTREMO : zMax - 1;
  // Gancho a escala, sin que los de cada cara se toquen en el techo ni salgan de la cimentación
  const ganchoCim = Math.min(GANCHO * k * 1.5, vuelo * 0.5), ganchoTecho = Math.min(GANCHO * k, b * 0.22);
  const desplazo = Math.max(2.2, b * 0.035);
  // Cambio de sección arriba (E.060 7.8): cada barra se corre hasta la cara nueva (cm, + hacia la derecha). Si se corre
  // menos de 7.5 cm se dobla con pendiente 1:6 y termina de doblarse en la cara superior del nudo; si no, termina con
  // gancho en el nudo y lleva una espiga (7.8.1.5): ld bajo la cara superior del nudo y, sobre ella, el empalme normal
  // de la columna (Ls); en pórticos y dual II el empalme solo va en la mitad central (21.6.3.2), así que la espiga sigue
  // hasta allí: sale del tramo dibujado
  const cambio = !cx.ultimo && cx.cambioSup ? cx.cambioSup : null;
  const kx = b / ancho, zTope = H + Hn;
  const [xbMin, xbMax] = [Math.min(...posX), Math.max(...posX)];
  const corrimiento = (x: number) => {
    if (!cambio) return 0;
    const t = xbMax > xbMin ? (x - xbMin) / (xbMax - xbMin) : 0.5;
    return cambio.izq * (1 - t) - cambio.der * t;
  };
  const dbMax = Math.max(...r.seccion.barras.map((q) => q.db));
  const ld = (r.fy * dbMax) / ((dbMax <= 1.905 + 1e-6 ? 8.2 : 6.6) * Math.sqrt(r.fc));     // 12.2.2 (cm)
  const porticos = [r.sistema?.X, r.sistema?.Y].some((q) => q === "SPE" || q === "Dual tipo II");
  const lsEspiga = r.empalme?.Ls ? r.empalme.Ls : 1.3 * ld;                                // el empalme normal de la columna
  const rotulos16: { x: number; y: number; hacia: number }[] = [];
  const barras = posX.map((x) => {
    const hacia = x < xm ? -1 : 1;                 // gancho de la cimentación hacia afuera; el del techo, hacia adentro
    const e = corrimiento(x);
    const adentro = e * hacia < -0.5;               // la cara de arriba entra: la barra se corre hacia el centro
    const espiga = adentro && Math.abs(e) >= 7.5;
    const tramos: [number, number, number][] = emp ? [[x, zBarraInf, emp[1]], [x - hacia * desplazo, emp[0], zBarraSup]] : [[x, zBarraInf, zBarraSup]];
    const [xs, za, zb] = tramos[tramos.length - 1];
    let ultimo: ReactNode;
    if (espiga) {
      const zFin = zTope - REC_EXTREMO;
      ultimo = <>
        <line x1={xs} x2={xs} y1={Y(za)} y2={Y(zFin)} /><line x1={xs} x2={xs - hacia * ganchoTecho} y1={Y(zFin)} y2={Y(zFin)} />
        <line x1={xs + e * kx} x2={xs + e * kx} y1={Y(Math.max(za, zTope - ld))} y2={Y(Math.min(zb, porticos ? Infinity : zTope + lsEspiga))} />
      </>;
    } else if (adentro) {
      const zq = Math.max(za, zTope - 6 * Math.abs(e));
      if (rotulos16.every((q) => q.hacia !== hacia)) rotulos16.push({ x: xs + (e * kx) / 2, y: Y((zq + zTope) / 2), hacia });
      ultimo = <polyline points={`${xs},${Y(za)} ${xs},${Y(zq)} ${xs + e * kx},${Y(zTope)} ${xs + e * kx},${Y(zb)}`} />;
    } else ultimo = <line x1={xs} x2={xs} y1={Y(za)} y2={Y(zb)} />;
    return (
      <g key={`b${x}`} stroke={p.barra} strokeWidth={1.3} fill="none" strokeLinecap="round" strokeLinejoin="round">
        {tramos.slice(0, -1).map(([xb, a, zb2]) => <line key={a} x1={xb} x2={xb} y1={Y(a)} y2={Y(zb2)} />)}
        {ultimo}
        {cx.cimentacion && <line x1={x} x2={x + hacia * ganchoCim} y1={Y(zBarraInf)} y2={Y(zBarraInf)} />}
        {cx.ultimo && <line x1={xs} x2={xs - hacia * ganchoTecho} y1={Y(zBarraSup)} y2={Y(zBarraSup)} />}
      </g>
    );
  });

  // Estribos de los tramos cortados: a So, tenues, como continuación
  const continuos: number[] = [];
  if (!c.zuncho && c.So > 0) {
    if (!cx.ultimo) for (let z = H + Hn + c.So; z < zMax - 2; z += c.So) continuos.push(z);
    if (!cx.cimentacion) for (let z = -hInf - c.So; z > zMin + 2; z -= c.So) continuos.push(z);
  }

  // Separación de cada zona: a la derecha de la columna, a la altura del centro de la zona (sin líneas guía)
  const ysTexto = separar(zonas.map(([a, zb]) => Y((a + zb) / 2) + fs * 0.35), fs * 1.4);

  // Espesor del cimiento: centrado en el vuelo derecho, entre la cara de la columna y el corte, con aire a cada lado.
  // Si no cabe en una línea va en dos (nombre / e = …) y, si aún no cabe, con letra algo menor.
  let rotuloCimiento: ReactNode = null;
  if (cx.cimentacion) {
    const AIRE = 7, libre = Math.max(0, vuelo - 2 * AIRE);
    const nombre = cx.conZapata ? "Zapata" : "Cimiento", esp = `e = ${formatoCota(CIMIENTO / 100)}`;
    const una = `${nombre} ${esp}`;
    let fc = fs * 0.92;
    const lineas = anchoTexto(una, fc) <= libre ? [una] : [nombre, esp];
    const ancho = Math.max(...lineas.map((t) => anchoTexto(t, fc)));
    if (ancho > libre) fc = Math.max(fs * 0.75, (fc * libre) / ancho);
    const paso = fc * 1.15, y0 = Y(-CIMIENTO / 2) + fc * 0.35 - ((lineas.length - 1) * paso) / 2;
    rotuloCimiento = (
      <text x={xr + vuelo / 2} y={y0} textAnchor="middle" fill={p.texto} fontSize={fc}
            stroke={p.concreto} strokeWidth={2.6} strokeLinejoin="round" paintOrder="stroke">
        {lineas.map((t, i) => <tspan key={t} x={xr + vuelo / 2} dy={i ? paso : 0}>{t}</tspan>)}
      </text>
    );
  }

  return (
    <g fontSize={fs}>
      {/* Abajo: cimentación, o el nudo del piso de abajo con su tramo de columna */}
      {cx.cimentacion ? (
        <g>
          <rect x={xl - vuelo} y={Y(0)} width={b + 2 * vuelo} height={CIMIENTO * k} fill={p.concreto} />
          {borde(xl - vuelo, Y(0), xl, Y(0))}{borde(xr, Y(0), xr + vuelo, Y(0))}
          {corteV(xl - vuelo, Y(0), Y(-CIMIENTO))}{corteV(xr + vuelo, Y(0), Y(-CIMIENTO))}
          {corteH(Y(-CIMIENTO), xl - vuelo, xr + vuelo)}
          {/* Espesor de la zapata (planta de la base; 0.75 m fijo mientras no haya diseño) */}
          {rotuloCimiento}
        </g>
      ) : (
        <>
          {tramo(zMin, -hInf, false)}
          {nudo(-hInf, 0, inf, "ninf", false, false)}
        </>
      )}
      {/* Nudo superior, y la columna que sigue si no es el último piso */}
      {nudo(H, H + Hn, cx.sup, "nsup", cx.ultimo, false)}
      {!cx.ultimo && tramo(H + Hn, zMax, true, Math.max(-b * 0.3, (cambio?.izq ?? 0) * kx), Math.max(-b * 0.3, (cambio?.der ?? 0) * kx))}
      {/* Altura libre: zonas de confinamiento y empalme */}
      <rect x={xl} y={Y(H)} width={b} height={H * k} fill={p.columna} />
      {!c.zuncho && [[0, Lo], [H - Lo, H]].map(([a, zb]) => <rect key={a} x={xl} y={Y(zb)} width={b} height={(zb - a) * k} fill={p.zonaLo} />)}
      {emp && <rect x={xl} y={Y(emp[1])} width={b} height={(emp[1] - emp[0]) * k} fill={p.empalme} />}
      {borde(xl, Y(0), xl, Y(H))}{borde(xr, Y(0), xr, Y(H))}
      {/* Estribos: libres sólidos; en los nudos, punteados (dentro de la viga); en los tramos que siguen, tenues */}
      {c.posiciones.map((z) => <line key={z} x1={xe1} x2={xe2} y1={Y(z)} y2={Y(z)} stroke={p.estribo} strokeWidth={GROSOR_ESTRIBO} />)}
      {c.posiciones_nudo.map((z) => <line key={`n${z}`} x1={xe1} x2={xe2} y1={Y(H + z)} y2={Y(H + z)} stroke={p.estribo} strokeWidth={0.7} strokeDasharray="3 2" />)}
      {nudoInf.map((z) => <line key={`ni${z}`} x1={xe1} x2={xe2} y1={Y(z)} y2={Y(z)} stroke={p.estribo} strokeWidth={0.7} strokeDasharray="3 2" />)}
      {continuos.map((z) => <line key={`t${z}`} x1={xe1} x2={xe2} y1={Y(z)} y2={Y(z)} stroke={p.estribo} strokeWidth={0.6} opacity={0.4} />)}
      {barras}
      {rotulos16.map((q) => (
        <text key={`p${q.hacia}`} x={q.x - q.hacia * 4} y={q.y + fs * 0.35} textAnchor={q.hacia < 0 ? "start" : "end"} fontSize={fs * 0.9} fill={p.texto}
              stroke={p.concreto} strokeWidth={2.6} strokeLinejoin="round" paintOrder="stroke">1:6</text>
      ))}
      {/* Separación de cada zona; sobre la viga, con un halo del color del fondo */}
      {zonas.map(([a, zb, t], i) => {
        // Sobre la viga del nudo, halo del concreto (no una caja blanca sobre el gris)
        const sobreViga = (a >= H && cx.sup.der) || (zb <= 0 && !!inf?.der);
        return <text key={`z${a}`} x={xTexto} y={ysTexto[i]} fontSize={fs} fill={p.texto} stroke={sobreViga ? p.concreto : p.columna} strokeWidth={2.6} strokeLinejoin="round" paintOrder="stroke">{t}</text>;
      })}
      {/* Cotas: zonas, altura libre y empalme junto a la columna; el peralte del nudo en el extremo de la viga */}
      {cadena(cadena1, xCad1)}
      {cadena(cadena2, xCad2)}
      {cadena3.length > 0 && cadena(cadena3, xCad3)}
      {nudoAparte && cadena([cotaNudo], xNudo)}
      {onEstribos && !c.zuncho && (
        <rect x={xl} y={Y(H + Hn)} width={xTexto + anchoZonas + 8 - xl} height={(H + Hn) * k} fill="transparent" style={{ cursor: "pointer" }} onClick={onEstribos}>
          <title>Clic para editar los estribos</title>
        </rect>
      )}
      {resalte && (
        <g fill="rgba(220, 38, 38, 0.08)" stroke="#dc2626" strokeWidth={1.6} strokeDasharray="5 3" pointerEvents="none">
          {(resalte === "conf" ? [[0, Lo], [H - Lo, H]] : resalte === "centro" ? [[Lo, H - Lo]] : [[H, H + Hn]]).map(([a, zb]) => (
            <rect key={a} x={xl - 3} y={Y(zb)} width={b + 6} height={(zb - a) * k} rx={4}>
              <animate attributeName="stroke-opacity" values="1;0.25;1" dur="1.2s" repeatCount="indefinite" />
            </rect>
          ))}
        </g>
      )}
    </g>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Piezas del estilo de los alzados (columnas y placas): cadenas de cotas verticales y cortes del concreto que sigue
// ---------------------------------------------------------------------------------------------------------------------

/** Cadena vertical: línea de cota, auxiliares cortas, marcas a 45° y texto horizontal a la izquierda. q: [z0, z1, texto]. */
export function CadenaVertical({ q, xp, Y, p, fs }: { q: [number, number, string][]; xp: number; Y: (z: number) => number; p: Paleta; fs: number }) {
  const seg = (x1p: number, y1p: number, x2p: number, y2p: number, grosor = 0.7) => <line x1={x1p} y1={y1p} x2={x2p} y2={y2p} stroke={p.cota} strokeWidth={grosor} />;
  return (
    <g>
      {q.map(([a, zb, t]) => {
        const ya = Y(a), yb = Y(zb);
        return (
          <g key={`${xp}-${a}`}>
            {seg(xp, ya, xp, yb)}
            <text x={xp - AIRE_TEXTO} y={(ya + yb) / 2 + fs * 0.35} textAnchor="end" fontSize={fs} fill={p.cota}>{t}</text>
          </g>
        );
      })}
      {[...new Set(q.flatMap(([a, zb]) => [a, zb]))].map((z) => (
        <g key={`m${xp}-${z}`}>{seg(xp - AUX_AFUERA, Y(z), xp + AUX_ADENTRO, Y(z))}{seg(xp - 3, Y(z) + 3, xp + 3, Y(z) - 3, 1)}</g>
      ))}
    </g>
  );
}

/** Ancho (px) que ocupa una cadena vertical con sus textos. */
export const anchoCadenaVertical = (q: [number, number, string][], fs: number) => Math.max(0, ...q.map(([, , t]) => anchoTexto(t, fs))) + AIRE_TEXTO;

/** Corte vertical del concreto que sigue (extremo de una viga o de un muro). */
export function CorteVertical({ x, ya, yb, p }: { x: number; ya: number; yb: number; p: Paleta }) {
  const m = (ya + yb) / 2, a = Math.min(5, Math.abs(yb - ya) / 4);
  return <path d={`M${x},${ya} L${x},${m - a} L${x - 4},${m - a * 0.4} L${x + 4},${m + a * 0.4} L${x},${m + a} L${x},${yb}`} fill="none" stroke={p.bordeConcreto} strokeWidth={0.7} />;
}

/** Corte horizontal del concreto que sigue (tramo de columna o de muro sobre o bajo el entrepiso). */
export function CorteHorizontal({ y, xa, xb, p }: { y: number; xa: number; xb: number; p: Paleta }) {
  const m = (xa + xb) / 2;
  return <path d={`M${xa},${y} L${m - 5},${y} L${m - 2},${y - 4} L${m + 2},${y + 4} L${m + 5},${y} L${xb},${y}`} fill="none" stroke={p.bordeConcreto} strokeWidth={0.7} />;
}
