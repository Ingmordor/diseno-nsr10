import type { ReactNode } from "react";
import { formatoCota } from "../../lib/geometria";
import type { MiembroPatron, PisoColumna } from "../../types/columnaDTO";
import { CadenaVertical, CorteHorizontal, CorteVertical, type Paleta } from "./AlzadoEstribos";

/** Espesor de la cimentación dibujada bajo el primer piso (m). */
const CIMIENTO = 0.6;
/** Margen superior e inferior del dibujo (px). */
const MARGEN = 10;

/** Geometría de la elevación de todos los pisos: escala vertical y ordenada de cada nivel (px). */
export interface GeometriaPisos {
  /** px por metro. */
  k: number;
  alto: number;
  /** Ordenada de una cota z (m). */
  y: (z: number) => number;
  /** Centro vertical de la altura libre de cada piso (para alinear su fila de la lista). */
  centro: (p: PisoColumna) => number;
}

/** Escala que deja al menos `minFila` px por piso (para su fila de la lista), sin pasar de `kMax` px/m. */
export function geometriaPisos(pisos: PisoColumna[], minFila = 34, kMax = 30): GeometriaPisos {
  const alturas = pisos.map((p) => p.altura).filter((a) => a > 0);
  const k = Math.min(kMax, Math.max(10, minFila / Math.max(0.5, Math.min(...(alturas.length ? alturas : [3])))));
  const zTop = Math.max(...pisos.map((p) => p.z), 0);
  const zBot = Math.min(...pisos.map((p) => p.z - p.altura), 0);
  const y = (z: number) => MARGEN + (zTop - z) * k;
  return {
    k, y, alto: y(zBot) + CIMIENTO * k + MARGEN,
    centro: (p) => (y(p.z) + (p.h_viga || 0) * k + y(p.z - p.altura)) / 2,
  };
}

/**
 * Elevación de la columna en todos los pisos, con el estilo del alzado del entrepiso (AlzadoEstribos): tramos con su
 * altura libre y su cota hn, nudos con la viga que llega (cortada a los lados), marca de cada nivel, cimentación y
 * barras. En los pisos con el armado de la columna activa las barras son las de su sección y se empalman en la mitad
 * central (Ls); las zonas Lo y los estribos se dibujan donde se conoce el confinamiento (en los nudos, punteados). A la
 * izquierda, una barra marca los pisos agrupados (punteada: los de igual armado que aún no están agrupados).
 */
export function AlzadoPisos({ pisos, geo, p, fs, cx, marcados, iguales, confinamiento, activo, onPiso, colorGrupo = "var(--sb-phi)", barras, empalme }: {
  pisos: PisoColumna[]; geo: GeometriaPisos; p: Paleta; fs: number;
  /** Eje de la columna (px): deje ANCHO_IZQ_PISOS a su izquierda y ANCHO_DER_PISOS a su derecha. */
  cx: number;
  marcados: Set<string>; iguales: Set<string>;
  confinamiento: Map<string, Pick<MiembroPatron, "Lo" | "So" | "resto" | "zuncho">>;
  activo: string;
  onPiso?: (pi: PisoColumna) => void;
  /** Color de la barra de los pisos agrupados (negro en la memoria). */
  colorGrupo?: string;
  /** Posición de las barras en el ancho de la sección de la columna activa (0 a 1): se ven en los pisos de su armado. */
  barras?: number[];
  /** Largo del empalme (cm), centrado en la altura libre de cada piso de su armado. */
  empalme?: number | null;
}) {
  const { k, y } = geo;
  const act = pisos.find((q) => q.activo);
  const dimAct = Math.max(act?.bx ?? 50, act?.by ?? 50, 1);
  const vuelo = 30;
  const ancho = (q: PisoColumna) => Math.max(14, Math.min(36, 24 * Math.max(q.bx, q.by) / dimAct));
  const borde = (x1: number, y1: number, x2: number, y2: number, grosor = 0.9): ReactNode =>
    <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={p.bordeConcreto} strokeWidth={grosor} />;
  const conColumna = pisos.filter((q) => q.id);
  const primero = conColumna[0];
  const xa = cx - vuelo, xb = cx + vuelo;
  const xCota = xa - 20;
  const fr = barras?.length ? barras : [0.12, 0.88];
  // Pisos con el armado de la columna activa: sus barras y su empalme
  const propio = (q: PisoColumna) => q.nivel === activo || marcados.has(q.nivel) || iguales.has(q.nivel);
  // Marca de nivel: triángulo con la punta en la cara superior de la losa y la cota a la derecha
  const nivel = (yy: number, texto: string) => (
    <g>
      <path d={`M${xb + 4},${yy - 5} L${xb + 12},${yy - 5} L${xb + 8},${yy} Z`} fill="none" stroke={p.guia} strokeWidth={0.7} />
      <text x={xb + 15} y={yy - 1} fill={p.guia} fontSize={fs - 1}>{texto}</text>
    </g>
  );
  return (
    <g fontSize={fs}>
      {/* Cimentación bajo el primer piso con columna */}
      {primero && (() => {
        const y0 = y(primero.z - primero.altura), y1 = y0 + CIMIENTO * k, w = ancho(primero);
        return (
          <g>
            <rect x={xa} y={y0} width={xb - xa} height={y1 - y0} fill={p.concreto} />
            {borde(xa, y0, cx - w / 2, y0)}{borde(cx + w / 2, y0, xb, y0)}
            <CorteVertical x={xa} ya={y0} yb={y1} p={p} /><CorteVertical x={xb} ya={y0} yb={y1} p={p} />
            <CorteHorizontal y={y1} xa={xa} xb={xb} p={p} />
            {nivel(y0, (primero.z - primero.altura).toFixed(2))}
          </g>
        );
      })()}
      {pisos.map((q, i) => {
        const yT = y(q.z), yB = y(q.z - q.altura), yN = yT + (q.h_viga || 0) * k;
        const w = ancho(q), xl = cx - w / 2, xr = cx + w / 2;
        const arriba = pisos[i + 1]?.id ? ancho(pisos[i + 1]) : 0;
        const abajo = i > 0 && !!pisos[i - 1]?.id;
        const conf = confinamiento.get(q.nivel);
        const esActivo = q.nivel === activo;
        const xe1 = xl + 2, xe2 = xr - 2;
        const lineas: ReactNode[] = [];
        if (q.id && conf && !conf.zuncho) {
          const Lo = (conf.Lo / 100) * k, pasoO = Math.max(2.5, (conf.So / 100) * k), pasoR = Math.max(4, (conf.resto / 100) * k);
          for (let yy = yB - 1.5; yy > yN; ) {
            lineas.push(<line key={yy} x1={xe1} x2={xe2} y1={yy} y2={yy} stroke={p.estribo} strokeWidth={0.5} />);
            yy -= yy > yB - Lo || yy < yN + Lo ? pasoO : pasoR;
          }
          // en el nudo, punteados (dentro de la viga)
          for (let yy = yN - pasoO; yy > yT + 1; yy -= pasoO)
            lineas.push(<line key={`n${yy}`} x1={xe1} x2={xe2} y1={yy} y2={yy} stroke={p.estribo} strokeWidth={0.5} strokeDasharray="2 1.5" />);
        }
        // Barras: de la cimentación o del nudo de abajo al nudo de arriba; en los pisos del armado, empalmadas a la mitad
        const mitad = (yN + yB) / 2, dEmp = ((empalme ?? 0) / 200) * k;
        const conEmpalme = !!empalme && propio(q) && 2 * dEmp < (yB - yN) * 0.9;
        const xsBarra = (propio(q) ? fr : [0.12, 0.88]).map((f) => xl + 2.5 + f * (w - 5));
        const yIni = abajo ? yB : yB + CIMIENTO * k - 3;
        return (
          <g key={q.nivel} style={onPiso && q.id ? { cursor: "pointer" } : undefined} onClick={onPiso && q.id ? () => onPiso(q) : undefined}>
            {/* Nudo: losa y viga del nivel, cortadas a los lados */}
            <rect x={xa} y={yT} width={xb - xa} height={yN - yT} fill={p.concreto} />
            {arriba ? <>{borde(xa, yT, cx - arriba / 2, yT)}{borde(cx + arriba / 2, yT, xb, yT)}</> : borde(xa, yT, xb, yT)}
            {q.id ? <>{borde(xa, yN, xl, yN)}{borde(xr, yN, xb, yN)}</> : borde(xa, yN, xb, yN)}
            <CorteVertical x={xa} ya={yT} yb={yN} p={p} /><CorteVertical x={xb} ya={yT} yb={yN} p={p} />
            {nivel(yT, `+${q.z.toFixed(2)}`)}
            {q.id ? (
              <g opacity={q.elegible ? 1 : 0.55}>
                <rect x={xl} y={yN} width={w} height={yB - yN} fill={p.columna} />
                {conf && !conf.zuncho && <>
                  <rect x={xl} y={yB - Math.min((conf.Lo / 100) * k, (yB - yN) / 2)} width={w} height={Math.min((conf.Lo / 100) * k, (yB - yN) / 2)} fill={p.zonaLo} />
                  <rect x={xl} y={yN} width={w} height={Math.min((conf.Lo / 100) * k, (yB - yN) / 2)} fill={p.zonaLo} />
                </>}
                {conEmpalme && <rect x={xl} y={mitad - dEmp} width={w} height={2 * dEmp} fill={p.empalme} />}
                {lineas}
                {borde(xl, yN, xl, yB, esActivo ? 1.8 : 0.9)}{borde(xr, yN, xr, yB, esActivo ? 1.8 : 0.9)}
                {xsBarra.map((xx) => {
                  // la barra del piso de abajo llega al final del empalme; la de este piso nace al inicio, corrida hacia adentro
                  const xs = xx + (xx < cx ? 1.6 : -1.6);
                  return (
                    <g key={xx} stroke={p.barra} strokeWidth={propio(q) ? 1.1 : 0.7} opacity={propio(q) ? 1 : 0.55}>
                      {conEmpalme
                        ? <><line x1={xx} x2={xx} y1={yIni} y2={mitad - dEmp} /><line x1={xs} x2={xs} y1={mitad + dEmp} y2={yT + 1} /></>
                        : <line x1={xx} x2={xx} y1={yIni} y2={yT + 1} />}
                    </g>
                  );
                })}
              </g>
            ) : (
              <rect x={cx - 8} y={yN} width={16} height={yB - yN} fill="none" stroke={p.guia} strokeWidth={0.6} strokeDasharray="3 2" opacity={0.6} />
            )}
            {/* Altura libre */}
            {q.id && <CadenaVertical q={[[q.z - q.altura, q.z - (q.h_viga || 0), `hn = ${formatoCota(q.altura - (q.h_viga || 0))}`]]} xp={xCota} Y={y} p={p} fs={fs - 1} />}
            {/* Pisos que comparten el armado (sólida) y de igual armado sin agrupar (punteada) */}
            {(marcados.has(q.nivel) || iguales.has(q.nivel)) && (
              <line x1={xa - 7} x2={xa - 7} y1={yT + 1} y2={yB - 1} stroke={colorGrupo} strokeWidth={3}
                    strokeDasharray={marcados.has(q.nivel) ? undefined : "3 2"} />
            )}
            {esActivo && <path d={`M${xa - 15},${mitad - 4} L${xa - 11},${mitad} L${xa - 15},${mitad + 4} Z`} fill={p.texto} />}
          </g>
        );
      })}
    </g>
  );
}

/** Espacio que ocupa la elevación de los pisos a cada lado del eje de la columna (px, con fs ≈ 8): a la izquierda el
 *  vuelo de la viga, la marca del grupo y la cota hn; a la derecha el vuelo y la marca de nivel. */
export const ANCHO_IZQ_PISOS = 96, ANCHO_DER_PISOS = 80;
