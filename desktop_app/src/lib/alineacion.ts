// Alineación de columnas al moverlas en planta: líneas de referencia de los demás elementos y ajuste a la más cercana.

import type { Edificio, OffsetApoyo } from "../types/beamDTO";
import { columnaFisica, deNivel, ejeFisico, huellaColumna } from "./geometria";

export interface LineaGuia {
  eje: "x" | "y";
  valor: number;
  etiqueta: string;
}

export interface CajaColumna { x0: number; xc: number; x1: number; y0: number; yc: number; y1: number }

export interface ResultadoAlineacion {
  dx: number;
  dy: number;
  guias: LineaGuia[];
}

const TOL_ORTOGONAL = 1e-3;

/** Caja envolvente en planta de una columna (`xc`, `yc`: su eje). */
export function cajaColumna(c: Edificio["columnas"][number]): CajaColumna {
  const h = huellaColumna(c), xs = h.map((p) => p[0]), ys = h.map((p) => p[1]);
  return { x0: Math.min(...xs), xc: c.x, x1: Math.max(...xs), y0: Math.min(...ys), yc: c.y, y1: Math.max(...ys) };
}

/** Ejes de grilla y, de los elementos del nivel, sus caras y ejes. Las vigas y muros inclinados no aportan líneas. */
export function lineasDeAlineacion(ed: Edificio, nivel: string, idColumna: string, offs: Record<string, OffsetApoyo>): LineaGuia[] {
  const lineas: LineaGuia[] = ed.ejes.map((e) => ({ eje: e.orientacion === "X" ? "x" : "y", valor: e.coordenada, etiqueta: `Eje ${e.nombre}` }));
  /** Elemento recto: su eje y sus dos caras, si es paralelo a X o a Y. */
  const recto = (x1: number, y1: number, x2: number, y2: number, ancho: number, nombre: string) => {
    const eje = Math.abs(x2 - x1) < TOL_ORTOGONAL ? "x" : Math.abs(y2 - y1) < TOL_ORTOGONAL ? "y" : null;
    if (!eje) return;
    const c = eje === "x" ? x1 : y1;
    lineas.push({ eje, valor: c, etiqueta: `Eje ${nombre}` }, { eje, valor: c - ancho / 2, etiqueta: `Cara ${nombre}` }, { eje, valor: c + ancho / 2, etiqueta: `Cara ${nombre}` });
  };
  ed.vigas.filter((v) => v.nivel === nivel).forEach((v) => recto(...ejeFisico(v.x1, v.y1, v.x2, v.y2, v.excentricidad), v.b / 100, `V-${v.eje}`));
  (ed.vigas_secundarias ?? []).filter((s) => s.nivel === nivel).forEach((s) => recto(...ejeFisico(s.x1, s.y1, s.x2, s.y2, s.excentricidad), s.b / 100, s.label));
  ed.placas.filter((p) => deNivel(p, nivel)).forEach((p) => recto(p.x1, p.y1, p.x2, p.y2, p.espesor, p.label));
  ed.columnas.filter((c) => c.id !== idColumna && deNivel(c, nivel)).forEach((c) => {
    const o = offs[c.id] ?? { dx: 0, dy: 0 };
    const k = cajaColumna(columnaFisica(c, o));
    lineas.push({ eje: "x", valor: k.xc, etiqueta: `Eje ${c.label}` }, { eje: "x", valor: k.x0, etiqueta: `Cara ${c.label}` }, { eje: "x", valor: k.x1, etiqueta: `Cara ${c.label}` },
      { eje: "y", valor: k.yc, etiqueta: `Eje ${c.label}` }, { eje: "y", valor: k.y0, etiqueta: `Cara ${c.label}` }, { eje: "y", valor: k.y1, etiqueta: `Cara ${c.label}` });
  });
  return lineas;
}

/**
 * Ajusta el desplazamiento (dx, dy) para que una cara o el eje de la columna coincida con la línea más cercana dentro
 * de `tol` (m). Cada dirección se alinea por separado; a igual distancia gana la que coincida con el eje de la columna.
 */
export function alinear(caja: CajaColumna, dx: number, dy: number, lineas: LineaGuia[], tol: number): ResultadoAlineacion {
  const ajustar = (eje: "x" | "y", d: number, refs: [number, string][]) => {
    let mejor: { d: number; dist: number; guia: LineaGuia } | null = null;
    lineas.filter((l) => l.eje === eje).forEach((l) => refs.forEach(([ref, parte]) => {
      const dist = Math.abs(ref + d - l.valor);
      if (dist <= tol && (!mejor || dist < mejor.dist - 1e-9)) {
        mejor = { d: l.valor - ref, dist, guia: { ...l, etiqueta: `${parte} → ${l.etiqueta}` } };
      }
    }));
    return mejor as { d: number; dist: number; guia: LineaGuia } | null;
  };
  const ax = ajustar("x", dx, [[caja.xc, "Eje"], [caja.x0, "Cara"], [caja.x1, "Cara"]]);
  const ay = ajustar("y", dy, [[caja.yc, "Eje"], [caja.y0, "Cara"], [caja.y1, "Cara"]]);
  return { dx: ax ? ax.d : dx, dy: ay ? ay.d : dy, guias: [ax?.guia, ay?.guia].filter(Boolean) as LineaGuia[] };
}
