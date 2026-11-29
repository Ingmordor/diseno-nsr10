// Fondo de cuadrícula de las secciones transversales (columnas y muros), como un lienzo de CAD: líneas finas cada «paso»
// y otras más marcadas cada cinco. La cuadrícula está en centímetros de la sección: sigue el zoom y el desplazamiento, y
// el paso salta a un valor redondo para que las líneas no se junten ni se alejen demasiado.
import { useId } from "react";

const PASOS_CM = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500];

/**
 * `k`: píxeles por cm de la sección; `ox`, `oy`: posición en pantalla del origen (0, 0) de la sección.
 * Va primero dentro del <svg>, sin recibir eventos.
 */
export function FondoCuadricula({ w, h, k, ox, oy }: { w: number; h: number; k: number; ox: number; oy: number }) {
  const id = useId().replace(/:/g, "");
  if (!(k > 0) || w <= 0 || h <= 0) return null;
  const paso = PASOS_CM.find((p) => p * k >= 11) ?? PASOS_CM[PASOS_CM.length - 1];
  const fino = paso * k, grueso = fino * 5;
  return (
    <g pointerEvents="none">
      <defs>
        <pattern id={`cuad-f-${id}`} width={fino} height={fino} x={ox} y={oy} patternUnits="userSpaceOnUse">
          <path d={`M0 0H${fino}M0 0V${fino}`} fill="none" stroke="var(--sb-grid, var(--sb-border))" strokeOpacity={0.42} strokeWidth={0.6} />
        </pattern>
        <pattern id={`cuad-g-${id}`} width={grueso} height={grueso} x={ox} y={oy} patternUnits="userSpaceOnUse">
          <path d={`M0 0H${grueso}M0 0V${grueso}`} fill="none" stroke="var(--sb-grid, var(--sb-border))" strokeOpacity={0.85} strokeWidth={0.9} />
        </pattern>
      </defs>
      <rect x={0} y={0} width={w} height={h} fill={`url(#cuad-f-${id})`} />
      <rect x={0} y={0} width={w} height={h} fill={`url(#cuad-g-${id})`} />
    </g>
  );
}
