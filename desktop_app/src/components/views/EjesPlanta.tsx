// Ejes, burbujas y cotas entre ejes de las plantas en React (cimentación y losas), con las mismas medidas que la planta de
// vigas, columnas y placas (PlantaView las toma de aquí): textos a escala del modelo que no bajan del mínimo en pantalla
// (lib/anotaciones). Como en PlantaView, los ejes siguen a Ver › Ejes y las cotas a Ver › Cotas de su ventana.
import type { ReactNode } from "react";
import { fmt2 } from "../../lib/geometria";
import { factorAnotacion } from "../../lib/anotaciones";
import { useBeamStore } from "../../store/useBeamStore";
import { useVistaPanel } from "../../store/vistaPanel";
import type { Edificio } from "../../types/beamDTO";

type Eje = Edificio["ejes"][number];

/** px por metro a zoom 1, el de todas las plantas. */
export const K_PLANTA = 40;
const X = (x: number) => x * K_PLANTA, Y = (y: number) => -y * K_PLANTA;

/** Medidas de todas las plantas (m): burbuja (radio, letra y separación del extremo del eje) y lo que el eje asoma fuera
 *  de lo dibujado; cotas (letra, marca y filas entre ejes y total); nombres de columnas y de vigas y muros. */
export const R_BURBUJA = 0.3, TXT_BURBUJA = 0.26, OFF_BURBUJA = 0.32, MARGEN_EJE = 1.6;
export const TXT_COTA = 0.16, MARCA_COTA = 0.09, FILA_COTA = 0.75, FILA_TOTAL = 1.15;
export const TXT_NOMBRE = 0.14, TXT_NOMBRE_VIGA = 0.15;

/** Tamaño de letra (unidades del dibujo) de un texto de `baseM` metros a zoom k: como las anotaciones de PlantaView. */
export function useTamAnotacion(): (baseM: number, k: number) => number {
  const v = useBeamStore((s) => s.visualizacion);
  return (baseM, k) => baseM * K_PLANTA * factorAnotacion(baseM * K_PLANTA, k, v);
}

type Ext = { x0: number; x1: number; y0: number; y1: number };

/**
 * Ejes con sus burbujas y, con `cotas`, la cadena de cotas entre ejes y la total, como en la planta de vigas. `e` es lo
 * que se mide (la total va de e.x0 a e.x1); `fuera`, la caja de todo lo dibujado (una zapata de borde): de ella asoman
 * los ejes y por fuera de ella van las burbujas y las filas de cotas, sin cruzar nada.
 */
export function EjesPlanta({ ejes, e, k, cotas = true, fuera }: { ejes: Eje[]; e: Ext; k: number; cotas?: boolean; fuera?: Ext }): ReactNode {
  const v = useBeamStore((s) => s.visualizacion);
  const { vis } = useVistaPanel();
  const verCotas = cotas && vis.cotas;
  if (!vis.ejes && !verCotas) return null;
  const f = (baseM: number) => factorAnotacion(baseM * K_PLANTA, k, v);
  const fb = f(TXT_BURBUJA), fc = f(TXT_COTA);
  // Lo dibujado nunca es menos que lo medido
  const d: Ext = fuera ? { x0: Math.min(e.x0, fuera.x0), x1: Math.max(e.x1, fuera.x1), y0: Math.min(e.y0, fuera.y0), y1: Math.max(e.y1, fuera.y1) } : e;
  const burbuja = (x: number, y: number, texto: string) => (
    <g key={`${x},${y}`} transform={`translate(${X(x)},${Y(y)}) scale(${fb}) translate(${-X(x)},${-Y(y)})`}>
      <circle cx={X(x)} cy={Y(y)} r={R_BURBUJA * K_PLANTA} fill="var(--sb-bg)" stroke="var(--sb-bubble)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      <text x={X(x)} y={Y(y)} dy="0.35em" textAnchor="middle" fontSize={TXT_BURBUJA * K_PLANTA} fill="var(--sb-bubble)">{texto}</text>
    </g>
  );
  const cota = (a: [number, number], b: [number, number], texto: string, vertical: boolean, clave: string) => {
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    return (
      <g key={clave} stroke="var(--sb-cota)">
        <line x1={X(a[0])} y1={Y(a[1])} x2={X(b[0])} y2={Y(b[1])} strokeWidth={0.7} vectorEffect="non-scaling-stroke" />
        {[a, b].map((p, i) => <line key={i} x1={X(p[0] - MARCA_COTA)} y1={Y(p[1] - MARCA_COTA)} x2={X(p[0] + MARCA_COTA)} y2={Y(p[1] + MARCA_COTA)}
                                     strokeWidth={0.9} vectorEffect="non-scaling-stroke" />)}
        <text stroke="none" fontSize={TXT_COTA * K_PLANTA * fc} fill="var(--sb-cota)" textAnchor="middle"
              {...(vertical ? { transform: `translate(${X(mx) - 4},${Y(my)}) rotate(-90)` } : { x: X(mx), y: Y(my) - 3 })}>{texto}</text>
      </g>
    );
  };
  const ex = ejes.filter((q) => q.orientacion === "X").sort((p, q) => p.coordenada - q.coordenada);
  const ey = ejes.filter((q) => q.orientacion === "Y").sort((p, q) => p.coordenada - q.coordenada);
  // sb-anot: el halo del fondo de los textos de PlantaView (la total puede caer sobre un eje intermedio)
  return (
    <g pointerEvents="none" className="sb-anot">
      {vis.ejes && ejes.map((ej) => {
        const [a, b]: [number, number][] = ej.orientacion === "X"
          ? [[ej.coordenada, d.y0 - MARGEN_EJE], [ej.coordenada, d.y1 + MARGEN_EJE]] : [[d.x0 - MARGEN_EJE, ej.coordenada], [d.x1 + MARGEN_EJE, ej.coordenada]];
        return (
          <g key={`${ej.orientacion}${ej.nombre}`}>
            <line x1={X(a[0])} y1={Y(a[1])} x2={X(b[0])} y2={Y(b[1])} stroke="var(--sb-grid)" strokeWidth={0.7} strokeDasharray="10 3 2 3" vectorEffect="non-scaling-stroke" />
            {ej.orientacion === "X"
              ? <>{burbuja(a[0], a[1] - OFF_BURBUJA, ej.nombre)}{burbuja(b[0], b[1] + OFF_BURBUJA, ej.nombre)}</>
              : <>{burbuja(a[0] - OFF_BURBUJA, a[1], ej.nombre)}{burbuja(b[0] + OFF_BURBUJA, b[1], ej.nombre)}</>}
          </g>
        );
      })}
      {verCotas && <>
        {ex.slice(1).map((q, i) => cota([ex[i].coordenada, d.y1 + FILA_COTA], [q.coordenada, d.y1 + FILA_COTA], fmt2(q.coordenada - ex[i].coordenada), false, `cx${i}`))}
        {ex.length > 1 && cota([e.x0, d.y1 + FILA_TOTAL], [e.x1, d.y1 + FILA_TOTAL], fmt2(e.x1 - e.x0), false, "cxt")}
        {ey.slice(1).map((q, i) => cota([d.x0 - FILA_COTA, ey[i].coordenada], [d.x0 - FILA_COTA, q.coordenada], fmt2(q.coordenada - ey[i].coordenada), true, `cy${i}`))}
        {ey.length > 1 && cota([d.x0 - FILA_TOTAL, e.y0], [d.x0 - FILA_TOTAL, e.y1], fmt2(e.y1 - e.y0), true, "cyt")}
      </>}
    </g>
  );
}
