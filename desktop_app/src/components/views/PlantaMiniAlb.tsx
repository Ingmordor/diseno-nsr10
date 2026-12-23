// Planta sencilla del entrepiso del panel «Albañilería»: ejes tenues (los de todas las plantas), columnas en gris sin
// nombres y los muros: los de la dirección elegida en naranja, los de la otra en naranja tenue, las placas en gris y el
// muro activo resaltado. Clic en un muro lo abre; el selector cambia de nivel (y con él todo el panel). Rueda: zoom;
// arrastre: paneo; doble clic: encuadrar.
import { useMemo, useRef, useState } from "react";
import { columnaFisica, deNivel, huellaColumna } from "../../lib/geometria";
import { useBeamStore } from "../../store/useBeamStore";
import type { MuroAlb, ResultadoAlbanileria } from "../../types/albanileriaDTO";
import { useTamano } from "./graficosComunes";

const MARGEN = 18;

export function PlantaMiniAlb({ r, muro, alElegir }: { r: ResultadoAlbanileria; muro: MuroAlb; alElegir: (id: string) => void }) {
  const ed = useBeamStore((s) => s.edificio), offs = useBeamStore((s) => s.offsetsApoyos);
  const [caja, { w, h }] = useTamano<HTMLDivElement>();
  const [vista, setVista] = useState({ k: 1, dx: 0, dy: 0 });
  const arrastre = useRef<{ x: number; y: number; dx: number; dy: number } | null>(null);
  const muros = useMemo(() => r.muros.filter((m) => m.nivel === muro.nivel), [r, muro.nivel]);
  const columnas = useMemo(() => (ed ? ed.columnas.filter((c) => deNivel(c, muro.nivel)).map((c) => huellaColumna(columnaFisica(c, offs[c.id]))) : []), [ed, offs, muro.nivel]);
  const niveles = useMemo(() => [...new Set(r.muros.filter((m) => m.material === "albanileria").map((m) => m.nivel))], [r]);
  // Encuadre: todos los muros del nivel con sus columnas
  const ext = useMemo(() => {
    const xs = [...muros.flatMap((m) => [m.eje[0], m.eje[2]]), ...columnas.flat().map((q) => q[0])];
    const ys = [...muros.flatMap((m) => [m.eje[1], m.eje[3]]), ...columnas.flat().map((q) => q[1])];
    return xs.length ? { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) } : { x0: 0, x1: 1, y0: 0, y1: 1 };
  }, [muros, columnas]);
  const k0 = Math.min((w - 2 * MARGEN) / Math.max(ext.x1 - ext.x0, 1), (h - 2 * MARGEN - 22) / Math.max(ext.y1 - ext.y0, 1));
  const k = k0 * vista.k;
  const X = (x: number) => w / 2 + (x - (ext.x0 + ext.x1) / 2) * k + vista.dx;
  const Y = (y: number) => (h + 22) / 2 - (y - (ext.y0 + ext.y1) / 2) * k + vista.dy;
  const pts = (p: number[][]) => p.map((q) => `${X(q[0])},${Y(q[1])}`).join(" ");
  const banda = (m: MuroAlb): number[][] => {
    const [x1, y1, x2, y2] = m.eje, L = Math.hypot(x2 - x1, y2 - y1) || 1, nx = (-(y2 - y1) / L) * m.t / 2, ny = ((x2 - x1) / L) * m.t / 2;
    return [[x1 + nx, y1 + ny], [x2 + nx, y2 + ny], [x2 - nx, y2 - ny], [x1 - nx, y1 - ny]];
  };
  // Otro nivel: el muro de la misma etiqueta, o el primero de la dirección elegida
  const aNivel = (n: string) => {
    const ms = r.muros.filter((m) => m.nivel === n && m.material === "albanileria");
    const sig = ms.find((m) => m.label === muro.label) ?? ms.find((m) => m.direccion === muro.direccion) ?? ms[0];
    if (sig) alElegir(sig.id);
  };
  return (
    <div ref={caja} className="relative h-full w-full select-none overflow-hidden bg-[var(--sb-bg)]"
         onWheel={(e) => { const f = e.deltaY < 0 ? 1.2 : 1 / 1.2; setVista((v) => ({ ...v, k: Math.max(0.5, Math.min(12, v.k * f)) })); }}
         onPointerDown={(e) => { arrastre.current = { x: e.clientX, y: e.clientY, dx: vista.dx, dy: vista.dy }; }}
         onPointerMove={(e) => { const a = arrastre.current; if (a && e.buttons) setVista((v) => ({ ...v, dx: a.dx + e.clientX - a.x, dy: a.dy + e.clientY - a.y })); }}
         onPointerUp={() => { arrastre.current = null; }}
         onDoubleClick={() => setVista({ k: 1, dx: 0, dy: 0 })}>
      {w > 0 && ed && (
        <svg width={w} height={h}>
          {/* Ejes, tenues */}
          {ed.ejes.map((e) => e.orientacion === "X"
            ? <line key={`x${e.nombre}`} x1={X(e.coordenada)} y1={Y(ext.y0) + 10} x2={X(e.coordenada)} y2={Y(ext.y1) - 10} stroke="var(--sb-grid)" strokeWidth={0.7} strokeDasharray="10 3 2 3" />
            : <line key={`y${e.nombre}`} x1={X(ext.x0) - 10} y1={Y(e.coordenada)} x2={X(ext.x1) + 10} y2={Y(e.coordenada)} stroke="var(--sb-grid)" strokeWidth={0.7} strokeDasharray="10 3 2 3" />)}
          {/* Muros: las placas en gris, los de la otra dirección en naranja tenue, los de esta en naranja; el activo, marcado y encima */}
          {[...muros].sort((a, b) => Number(a.id === muro.id) - Number(b.id === muro.id)).map((m) => {
            const activo = m.id === muro.id, alb = m.material === "albanileria", propio = alb && m.direccion === muro.direccion;
            return (
              <polygon key={m.id} points={pts(banda(m))} style={{ cursor: alb ? "pointer" : undefined }}
                       fill={activo ? "var(--sb-brand)" : alb ? "var(--sb-wall-alb)" : "var(--sb-wall-conc)"} fillOpacity={activo ? 1 : propio ? 0.9 : 0.35}
                       stroke={activo ? "var(--sb-brand)" : alb ? "var(--sb-wall-alb-stroke)" : "var(--sb-wall-conc-stroke)"} strokeOpacity={activo || propio ? 1 : 0.4} strokeWidth={activo ? 2.5 : 0.8}
                       onClick={alb ? (e) => { e.stopPropagation(); alElegir(m.id); } : undefined}>
                {alb && <title>{m.label}</title>}
              </polygon>
            );
          })}
          {columnas.map((c, i) => <polygon key={i} points={pts(c)} fill="var(--sb-col-fill)" fillOpacity={0.7} stroke="var(--sb-col-stroke)" strokeWidth={0.6} pointerEvents="none" />)}
        </svg>
      )}
      <select className="sb-input absolute left-1.5 top-1.5 h-[18px] text-[10.5px]" value={muro.nivel} title="Nivel que se diseña y se muestra"
              onPointerDown={(e) => e.stopPropagation()} onChange={(e) => aNivel(e.target.value)}>
        {niveles.map((n) => <option key={n} value={n}>{n}</option>)}
      </select>
    </div>
  );
}
