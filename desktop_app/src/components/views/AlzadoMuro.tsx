// Elevación de una placa (muro) en su entrepiso, con el estilo del alzado de columnas (AlzadoEstribos): concreto,
// cortes del concreto que sigue, barras verticales, estribos de los elementos de borde y su zona sombreada, malla
// horizontal del alma, cadena de cotas vertical a la izquierda y cotas horizontales de la sección abajo.
import { useMemo, useState } from "react";
import { formatoCota, seccionTxt } from "../../lib/geometria";
import { gruposBorde } from "../../lib/planoMuro";
import { useBeamStore } from "../../store/useBeamStore";
import { ESPESOR_ZAPATA } from "../../store/useCimentacionStore";
import type { PanelMuro, ResultadoMuro, SeccionMuro, ZonaBordeMuro } from "../../types/muroDTO";
import {
  CadenaVertical, CorteHorizontal, CorteVertical, PALETA_PANTALLA, TRAMO, anchoCadenaVertical, anchoTexto,
  COTA_SEP as SEP_ALZADO, type Paleta,
} from "./AlzadoEstribos";
import { GROSOR_ESTRIBO } from "./AlzadoEstribos";
import { AlturaTotalMuro } from "./AlturaTotalMuro";
import { COTA_FILA, COTA_SEP, Cota } from "./cotasSeccion";
import { FS, useTamano } from "./graficosComunes";
import { rotuloBordeTexto } from "./graficosMuro";

/** Altura de entrepiso por defecto (cm) cuando no hay modelo del edificio. */
const H_DEFECTO = 300;
/** Recubrimiento al extremo de las barras en la cimentación y primer estribo sobre el piso (cm). */
const REC_EXTREMO = 7, PRIMER_ESTRIBO = 5;

/** Entrepiso de la placa: altura (cm) y si es el primer o el último nivel del edificio. */
export interface EntrepisoMuro { H: number; primero: boolean; ultimo: boolean; nivel: string; abajo: string | null }

export function useEntrepisoMuro(nivel: string): EntrepisoMuro {
  const ed = useBeamStore((s) => s.edificio);
  return useMemo(() => {
    const niveles = [...(ed?.niveles ?? [])].sort((a, b) => a.z - b.z);
    const i = niveles.findIndex((n) => n.nombre === nivel);
    if (i < 0) return { H: H_DEFECTO, primero: false, ultimo: false, nivel, abajo: null };
    return { H: Math.max(50, niveles[i].altura * 100), primero: i === 0, ultimo: i === niveles.length - 1, nivel, abajo: i > 0 ? niveles[i - 1].nombre : null };
  }, [ed, nivel]);
}

/** Paño de la placa visto de frente: tramos (cm, a lo largo del paño) del concreto, de cada zona de borde (con la separación
 *  de sus estribos) y de cada barra. */
interface VistaPano {
  s0: number; s1: number; t: number;
  zonas: { id: string; a: number; b: number; sEst: number }[];
  barras: number[];
}

function vistaPano(sec: SeccionMuro, pan: PanelMuro, r?: ResultadoMuro): VistaPano {
  const L = Math.hypot(pan.x2 - pan.x1, pan.y2 - pan.y1) || 1;
  const ux = (pan.x2 - pan.x1) / L, uy = (pan.y2 - pan.y1) / L;
  const s = (q: number[]) => (q[0] - pan.x1) * ux + (q[1] - pan.y1) * uy;
  const dist = (q: number[]) => Math.abs(-(q[0] - pan.x1) * uy + (q[1] - pan.y1) * ux);
  const enFranja = (q: number[]) => dist(q) <= pan.t / 2 + 1 && s(q) >= -pan.t - 1 && s(q) <= L + pan.t + 1;
  const bordes = sec.poligonos.flat().filter(enFranja).map(s);
  const s0 = Math.min(0, ...bordes), s1 = Math.max(L, ...bordes);
  // Zonas de borde que se ven en este paño: las suyas y las de otro paño que caen en su franja (encuentro de una T o L)
  const centro = (pg: number[][]) => [pg.reduce((m, q) => m + q[0], 0) / pg.length, pg.reduce((m, q) => m + q[1], 0) / pg.length];
  const zonas = sec.zonas.filter((z) => z.poligono.length >= 3 && (z.panel === pan.id || enFranja(centro(z.poligono)))).map((z) => {
    const ps = z.poligono.map(s);
    const tb = r?.transversal_bordes.find((q) => q.zona === z.id);
    return { id: z.id, a: Math.max(s0, Math.min(...ps)), b: Math.min(s1, Math.max(...ps)), sEst: z.s_estribo ?? tb?.s_prov ?? 12.5 };
  }).sort((p, q) => p.a - q.a);
  const pos = sec.barras.filter((q) => dist([q.x, q.y]) <= pan.t / 2 + 0.5).map((q) => s([q.x, q.y])).sort((p, q) => p - q);
  const barras = pos.filter((x, i) => i === 0 || x - pos[i - 1] > 0.5);
  return { s0, s1, t: pan.t, zonas, barras };
}

/**
 * Alzado de un paño de la placa en su entrepiso: abajo, la cimentación (primer piso) o el muro del piso de abajo, cortado;
 * arriba, el muro que sigue, cortado (si no es el último piso). Elementos de borde sombreados con sus estribos, barras
 * verticales, malla horizontal del alma; altura a la izquierda, longitudes abajo y el armado de cada parte arriba.
 */
export function AlzadoMuro({ sec, pan, r, w, h, p, fs, ep }: {
  sec: SeccionMuro; pan: PanelMuro; r?: ResultadoMuro; w: number; h: number; p: Paleta; fs: number; ep: EntrepisoMuro;
}) {
  const v = useMemo(() => vistaPano(sec, pan, r), [sec, pan, r]);
  const H = ep.H, CIMIENTO = ESPESOR_ZAPATA * 100;
  const zMin = ep.primero ? -CIMIENTO : -TRAMO, zMax = H + (ep.ultimo ? 0 : TRAMO);
  const cadena: [number, number, string][] = [[0, H, `h = ${formatoCota(H / 100)}`]];

  // Rótulos del armado sobre el muro: cada elemento de borde con el rótulo de su plano (una L o T es un solo elemento:
  // lib/planoMuro.rotuloBorde, con sus estribos y grapas) y el alma (malla)
  const dV = pan.d_malla_v ?? '3/8"', sV = pan.s_malla_v ?? 20, dH = pan.d_malla_h ?? '3/8"', sH = pan.s_malla_h ?? 20;
  const elementos = useMemo(() => {
    const grupos = gruposBorde(sec), out = new Map<ZonaBordeMuro[], { a: number; b: number }>();
    v.zonas.forEach((z) => {
      const g = grupos.find((q) => q.some((w) => w.id === z.id));
      const t = g && out.get(g);
      if (g) out.set(g, t ? { a: Math.min(t.a, z.a), b: Math.max(t.b, z.b) } : { a: z.a, b: z.b });
    });
    return [...out].map(([g, t]) => ({ ...t, lineas: rotuloBordeTexto(g, sec) }));
  }, [sec, v]);
  const rotulos = [
    ...elementos,
    { a: v.zonas.filter((z) => z.b <= (v.s0 + v.s1) / 2).reduce((m, z) => Math.max(m, z.b), v.s0),
      b: v.zonas.filter((z) => z.a >= (v.s0 + v.s1) / 2).reduce((m, z) => Math.min(m, z.a), v.s1),
      lineas: [`Malla (${(pan.cortinas ?? 2) === 2 ? "2 capas" : "1 capa"})`, `V: Ø${dV}@${formatoCota(sV / 100)} · H: Ø${dH}@${formatoCota(sH / 100)}`] },
  ];

  // Escala única (alzado a escala real): márgenes para la cadena vertical, las cotas de abajo y los rótulos de arriba
  const mIzq = SEP_ALZADO + anchoCadenaVertical(cadena, fs) + 10, mDer = 16;
  const mInf = COTA_SEP + COTA_FILA + 16, altoFila = fs * 2.5;
  // Rótulos: cada uno pegado a su parte y del lado que no corre junto a otra (el borde izquierdo termina en el borde de su
  // zona y crece hacia afuera; el derecho empieza en la suya; la malla, centrada en el alma), dentro del dibujo; si se
  // toca con otro de su fila, sube una fila. Se reparte con la escala; si salen más filas de las previstas, la escala se
  // rehace con ese margen arriba (en un panel angosto no se cortan las de arriba)
  const repartir = (mSup: number) => {
    const k = Math.max(0.02, Math.min((w - mIzq - mDer) / (v.s1 - v.s0 + (ep.primero ? 60 : 0)), (h - mSup - mInf) / (zMax - zMin)));
    const anchoDib = (v.s1 - v.s0) * k;
    const xl = mIzq + Math.max(0, (w - mIzq - mDer - anchoDib) / 2), xr = xl + anchoDib;
    const X = (s: number) => xl + (s - v.s0) * k;
    const medio = (X(v.s0) + X(v.s1)) / 2;
    const cajasRot = rotulos.map((q, i) => {
      const ancho = Math.max(...q.lineas.map((t) => anchoTexto(t, fs))) + 4, c = (X(q.a) + X(q.b)) / 2;
      const malla = i === rotulos.length - 1, lado = malla ? 0 : c < medio ? -1 : 1;
      let x0 = lado === 0 ? c - ancho / 2 : lado < 0 ? X(q.b) - ancho : X(q.a);
      x0 = Math.max(2, Math.min(w - 2 - ancho, x0));
      return { x0, x1: x0 + ancho, c, lado };
    });
    const filas: { x0: number; x1: number }[][] = [];
    const filaRot = cajasRot.map((q) => {
      let f = 0;
      while (filas[f]?.some((o) => q.x0 < o.x1 + 8 && q.x1 > o.x0 - 8)) f++;
      (filas[f] ??= []).push(q);
      return f;
    });
    return { k, anchoDib, xl, xr, X, medio, cajasRot, filaRot, nFilas: Math.max(1, filas.length) };
  };
  const mSup0 = 2 * fs * 1.25 * 2 + 14;
  let rep = repartir(mSup0);
  if (rep.nFilas > 2) rep = repartir(rep.nFilas * altoFila + 20);
  const { k, anchoDib, xl, xr, X, medio, cajasRot, filaRot, nFilas } = rep;
  // Rótulo de borde más ancho que su mitad (panel angosto): se alinea a su lado y lleva guía, para leer de qué borde es
  const ambiguo = cajasRot.map((q) => q.lado !== 0 && q.x0 < medio && q.x1 > medio);
  // Aire entre el muro y la primera fila para el codo de esas guías
  const codo = ambiguo.some(Boolean) ? 6 : 0;
  // Bloque (rótulos, alzado y cotas) centrado en el alto del panel: sin vacío arriba en un panel alto
  const usado = nFilas * altoFila + 10 + codo + (zMax - zMin) * k + mInf;
  const yInf = h - mInf - Math.max(0, (h - usado) / 2), Y = (z: number) => yInf - (z - zMin) * k;
  const borde = (x1: number, y1: number, x2: number, y2: number) => <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={p.bordeConcreto} strokeWidth={0.9} />;
  const vuelo = Math.min(30 * k, 26);

  // Estribos de los bordes y malla horizontal del alma, en toda la altura libre
  const niveles = (s: number) => { const out: number[] = []; for (let z = PRIMER_ESTRIBO; z < H - 1 && s > 0; z += s) out.push(z); return out; };
  const almas: [number, number][] = [];
  let ini = v.s0;
  v.zonas.forEach((z) => { if (z.a - ini > 1) almas.push([ini, z.a]); ini = Math.max(ini, z.b); });
  if (v.s1 - ini > 1) almas.push([ini, v.s1]);
  const rec = Math.min(4, v.t / 6);

  const yRot = (f: number) => Y(zMax) - 8 - codo - f * altoFila;

  const cortes = [v.s0, ...v.zonas.flatMap((z) => [z.a, z.b]), v.s1].sort((a, b) => a - b).filter((x, i, l) => i === 0 || x - l[i - 1] > 0.5);
  const yCota = Y(zMin) + COTA_SEP;

  return (
    <g fontSize={fs}>
      {/* Abajo: cimentación (primer piso) o el muro del piso de abajo, cortado */}
      {ep.primero ? (
        <g>
          <rect x={xl - vuelo} y={Y(0)} width={anchoDib + 2 * vuelo} height={CIMIENTO * k} fill={p.concreto} />
          {borde(xl - vuelo, Y(0), xl, Y(0))}{borde(xr, Y(0), xr + vuelo, Y(0))}
          <CorteVertical x={xl - vuelo} ya={Y(0)} yb={Y(-CIMIENTO)} p={p} />
          <CorteVertical x={xr + vuelo} ya={Y(0)} yb={Y(-CIMIENTO)} p={p} />
          <CorteHorizontal y={Y(-CIMIENTO)} xa={xl - vuelo} xb={xr + vuelo} p={p} />
        </g>
      ) : (
        <g>
          <rect x={xl} y={Y(0)} width={anchoDib} height={TRAMO * k} fill={p.concreto} />
          {borde(xl, Y(0), xl, Y(-TRAMO))}{borde(xr, Y(0), xr, Y(-TRAMO))}
          <CorteHorizontal y={Y(-TRAMO)} xa={xl} xb={xr} p={p} />
        </g>
      )}
      {!ep.ultimo && (
        <g>
          <rect x={xl} y={Y(zMax)} width={anchoDib} height={TRAMO * k} fill={p.concreto} />
          {borde(xl, Y(H), xl, Y(zMax))}{borde(xr, Y(H), xr, Y(zMax))}
          <CorteHorizontal y={Y(zMax)} xa={xl} xb={xr} p={p} />
        </g>
      )}
      {/* Entrepiso: muro, elementos de borde sombreados */}
      <rect x={xl} y={Y(H)} width={anchoDib} height={H * k} fill={p.columna} />
      {v.zonas.map((z) => <rect key={z.id} x={X(z.a)} y={Y(H)} width={(z.b - z.a) * k} height={H * k} fill={p.zonaLo} />)}
      {borde(xl, Y(0), xl, Y(H))}{borde(xr, Y(0), xr, Y(H))}
      {ep.ultimo && borde(xl, Y(H), xr, Y(H))}
      {/* Niveles: línea guía y nombre */}
      {[[0, ep.primero ? "" : ep.abajo ?? ""], [H, ep.nivel]].map(([z, t]) => (
        <g key={String(z)}>
          <line x1={xl - 10} x2={xr + 10} y1={Y(Number(z))} y2={Y(Number(z))} stroke={p.guia} strokeWidth={0.5} strokeDasharray="6 3" />
          {t && <text x={xr + 12} y={Y(Number(z)) + fs * 0.35} fill={p.guia} fontSize={fs * 0.92}>{t}</text>}
        </g>
      ))}
      {/* Estribos de los elementos de borde y malla horizontal del alma */}
      {v.zonas.map((z) => niveles(z.sEst).map((zz) => (
        <line key={`${z.id}-${zz}`} x1={X(z.a + rec)} x2={X(z.b - rec)} y1={Y(zz)} y2={Y(zz)} stroke={p.estribo} strokeWidth={GROSOR_ESTRIBO} />
      )))}
      {almas.map(([a, b]) => niveles(sH).map((zz) => (
        <line key={`m${a}-${zz}`} x1={X(a)} x2={X(b)} y1={Y(zz)} y2={Y(zz)} stroke={p.barra} strokeWidth={0.6} opacity={0.75} />
      )))}
      {/* Barras verticales: una por posición a lo largo del paño */}
      <g stroke={p.barra} strokeWidth={1.3} strokeLinecap="round">
        {v.barras.map((s) => <line key={s} x1={X(s)} x2={X(s)} y1={Y(ep.primero ? -CIMIENTO + REC_EXTREMO : zMin + 1)} y2={Y(ep.ultimo ? H - REC_EXTREMO : zMax - 1)} />)}
      </g>
      {/* Armado de cada parte, sobre el muro */}
      {rotulos.map((q, i) => {
        const cj = cajasRot[i], f = filaRot[i], y = yRot(f), xt = (cj.x0 + cj.x1) / 2;
        // Guía fina hasta su parte cuando el rótulo subió de fila y la guía no cruza otro rótulo
        const libre = !ambiguo[i] && f > 0 && cajasRot.every((o, j) => filaRot[j] >= f || cj.c < o.x0 - 3 || cj.c > o.x1 + 3);
        // Rótulo ambiguo: alineado a su lado y con guía en codo por fuera del muro (sube por su costado sin cruzar las
        // filas de abajo); si no hay costado libre, sin guía
        const xo = cj.lado < 0 ? xl - 9 : xr + 9, yCodo = Y(zMax) - 5;
        const codoLibre = ambiguo[i] && xo >= cj.x0 + 1 && xo <= cj.x1 - 1
          && cajasRot.every((o, j) => filaRot[j] >= f || xo < o.x0 - 3 || xo > o.x1 + 3);
        const ancla = ambiguo[i] ? (cj.lado < 0 ? "start" : "end") : "middle";
        const xTxt = ambiguo[i] ? (cj.lado < 0 ? cj.x0 + 2 : cj.x1 - 2) : xt;
        return (
          <g key={i} textAnchor={ancla}>
            {libre && <line x1={cj.c} x2={cj.c} y1={y + 3} y2={Y(zMax) - 2} stroke={p.guia} strokeWidth={0.5} />}
            {codoLibre && <polyline points={`${cj.c},${Y(zMax) - 1} ${cj.c},${yCodo} ${xo},${yCodo} ${xo},${y + 3}`} fill="none" stroke={p.guia} strokeWidth={0.5} />}
            <text x={xTxt} y={y - fs * 1.15} fill={p.texto} fontWeight={600}>{q.lineas[0]}</text>
            <text x={xTxt} y={y} fill={p.guia}>{q.lineas[1]}</text>
          </g>
        );
      })}
      {/* Cotas: altura libre a la izquierda; longitudes de bordes y alma abajo, con el estilo de las secciones */}
      <CadenaVertical q={cadena} xp={xl - SEP_ALZADO - (ep.primero ? vuelo : 0)} Y={Y} p={p} fs={fs} />
      {cortes.length > 2 && cortes.slice(0, -1).map((s, i) => <Cota key={`h${i}`} a={X(s)} b={X(cortes[i + 1])} pos={yCota} valor={(cortes[i + 1] - s) / 100} indice={i} />)}
      <Cota a={xl} b={xr} pos={yCota + (cortes.length > 2 ? COTA_FILA : 0)} valor={(v.s1 - v.s0) / 100} />
    </g>
  );
}

/** Pestaña «Elevación» de placas: alzado del paño elegido (por defecto, el más largo) en su entrepiso y, al lado, la placa
 *  en toda la altura del edificio con sus pares y ternas por piso y la altura de la sección crítica. */
export function ElevacionMuro({ sec, r, nivel, label }: { sec: SeccionMuro; r?: ResultadoMuro; nivel: string; label: string }) {
  const [ref, { w, h }] = useTamano<HTMLDivElement>();
  const ep = useEntrepisoMuro(nivel);
  const largo = (q: PanelMuro) => Math.hypot(q.x2 - q.x1, q.y2 - q.y1);
  const [panelId, setPanelId] = useState<string | null>(null);
  const pan = sec.paneles.find((q) => q.id === panelId) ?? [...sec.paneles].sort((a, b) => largo(b) - largo(a))[0];
  if (!pan) return <div className="p-3 text-[11px] text-[var(--sb-text-dim)]">La sección no tiene paños.</div>;
  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-[var(--sb-border)] bg-[var(--sb-panel)] px-2 py-[3px] text-[10px]">
        <b>Elevación del paño</b>
        {/* Paños numerados en su orden (sin identificadores internos), con su espesor y largo en la ayuda: .25x3.20 */}
        {sec.paneles.length > 1 && sec.paneles.map((q, i) => (
          <button key={q.id} type="button" title={seccionTxt(q.t / 100, largo(q) / 100)} onClick={() => setPanelId(q.id)}
                  className={`rounded-[3px] border px-1.5 ${q.id === pan.id ? "border-[var(--sb-select)] text-[var(--sb-select)]" : "border-[var(--sb-border)] text-[var(--sb-text-dim)] hover:bg-[var(--sb-hover-ui)]"}`}>{i + 1}</button>
        ))}
        <span className="ml-2 text-[var(--sb-text-dim)]">{ep.nivel} · h = {formatoCota(ep.H / 100)}</span>
      </div>
      <div className="flex min-h-0 flex-1">
        <div ref={ref} className="min-h-0 min-w-0 flex-1">
          {w > 0 && h > 0 && (
            <svg width={w} height={h}>
              <AlzadoMuro sec={sec} pan={pan} r={r} w={w} h={h} p={PALETA_PANTALLA} fs={FS - 1} ep={ep} />
            </svg>
          )}
        </div>
        <div className="sb-scroll w-[58%] min-w-[380px] overflow-auto border-l border-[var(--sb-border)] p-2 text-[10.5px]">
          <AlturaTotalMuro label={label} nivelActivo={nivel} secActiva={sec} />
        </div>
      </div>
    </div>
  );
}
