import type { Edificio } from "../types/beamDTO";
import { ESPESOR_ZAPATA, zapataEn, type Zapata } from "../store/useCimentacionStore";

/** Viga que llega a un nudo de la columna, vista en el plano del alzado. */
export interface VigaAlzado { izq: boolean; der: boolean; h: number; perpendicular: boolean }

/**
 * Lo que rodea a la columna en su plano de alzado (eje local x de la sección): qué hay debajo y encima, y hacia
 * qué lado salen las vigas de cada nudo. Alturas en cm.
 */
export interface ContextoColumna {
  /** Primer piso: debajo está la cimentación. */
  cimentacion: boolean;
  /** Espesor de la cimentación bajo la columna (cm): el de su zapata, o el fijo de las zapatas si no tiene una dibujada. */
  espesorCimiento: number;
  /** La columna tiene una zapata dibujada en la planta de la base. */
  conZapata: boolean;
  /** Último piso: no sigue columna encima del nudo superior. */
  ultimo: boolean;
  /** Vigas del nudo superior (nivel de la columna) y del inferior (nivel de abajo); null en la cimentación. */
  sup: VigaAlzado;
  inf: VigaAlzado | null;
  /** Caras de la columna de arriba respecto a las de esta, en el plano del alzado (cm, + hacia adentro): cambio de sección. */
  cambioSup?: { izq: number; der: number } | null;
}

/** Sin modelo del edificio: columna intermedia con vigas a ambos lados. */
export function contextoPorDefecto(hViga: number): ContextoColumna {
  const v = { izq: true, der: true, h: hViga, perpendicular: false };
  return { cimentacion: false, espesorCimiento: ESPESOR_ZAPATA * 100, conZapata: false, ultimo: false, sup: v, inf: { ...v } };
}

/** Centro físico (m) y semiancho (cm) de la huella de una columna a lo largo de u (rectángulo bx × by en sus ejes 2 y 3). */
function huellaEn(q: { x: number; y: number; bx: number; by: number; angulo?: number; dx_fisico?: number; dy_fisico?: number }, u: [number, number]) {
  const a = ((q.angulo ?? 0) * Math.PI) / 180, c2 = Math.abs(Math.cos(a) * u[0] + Math.sin(a) * u[1]), c3 = Math.abs(-Math.sin(a) * u[0] + Math.cos(a) * u[1]);
  return { centro: ((q.x + (q.dx_fisico ?? 0)) * u[0] + (q.y + (q.dy_fisico ?? 0)) * u[1]) * 100, semi: (c2 * q.bx + c3 * q.by) * 50 };
}

const cerca = (ax: number, ay: number, bx: number, by: number, tol: number) => Math.hypot(ax - bx, ay - by) <= tol;

/**
 * Vigas de un nivel que llegan a la columna: un tramo que pasa por ella cuenta a ambos lados, y uno que termina en
 * ella cuenta hacia donde sigue. u: dirección del plano del alzado en planta.
 */
function vigasEn(ed: Edificio, nivel: string, x: number, y: number, u: [number, number], radio: number): VigaAlzado | null {
  const todas = [
    ...ed.vigas.filter((v) => v.nivel === nivel).map((v) => ({ p: v.nodos ?? [v.x1, v.y1, v.x2, v.y2], h: v.h })),
    ...(ed.vigas_secundarias ?? []).filter((v) => v.nivel === nivel).map((v) => ({ p: v.nodos ?? [v.x1, v.y1, v.x2, v.y2], h: v.h })),
  ];
  const r: VigaAlzado = { izq: false, der: false, h: 0, perpendicular: false };
  let alguna = false;
  todas.forEach(({ p: [x1, y1, x2, y2], h }) => {
    const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy);
    if (L < 1e-6) return;
    const t = ((x - x1) * dx + (y - y1) * dy) / (L * L);
    const px = x1 + t * dx, py = y1 + t * dy;
    if (t * L < -radio || (1 - t) * L < -radio || !cerca(px, py, x, y, radio)) return;
    alguna = true;
    r.h = Math.max(r.h, h);                           // peralte de las vigas en cm
    const a = (dx * u[0] + dy * u[1]) / L;           // coseno con el plano del alzado
    if (Math.abs(a) < 0.7) { r.perpendicular = true; return; }
    const signo = Math.sign(a);                       // hacia +u el tramo avanza con t creciente si a > 0
    if (t * L > radio) { if (signo > 0) r.izq = true; else r.der = true; }        // hay viga antes de la columna
    if ((1 - t) * L > radio) { if (signo > 0) r.der = true; else r.izq = true; }  // y después
  });
  return alguna ? r : null;
}

/**
 * Contexto de la columna `label` del nivel `nivel` en (x, y) m, con su ángulo en planta y el tamaño de su sección (cm).
 * En el primer piso, la zapata dibujada bajo la columna (planta de la base) fija el espesor de la cimentación.
 */
export function contextoColumna(ed: Edificio | null, c: { label: string; nivel: string; x: number; y: number; angulo: number; h_viga: number },
                                dimension: number, zapatas: Zapata[] = []): ContextoColumna {
  if (!ed || !ed.niveles.length) return contextoPorDefecto(c.h_viga * 100);
  const niveles = [...ed.niveles].sort((a, b) => a.z - b.z);
  const i = niveles.findIndex((n) => n.nombre === c.nivel);
  if (i < 0) return contextoPorDefecto(c.h_viga * 100);
  const radio = dimension / 200 + 0.15;
  const hayColumna = (nivel: string) => ed.columnas.some((q) => (q.nivel == null || q.nivel === nivel) && cerca(q.x, q.y, c.x, c.y, radio));
  const a = (c.angulo * Math.PI) / 180, u: [number, number] = [Math.cos(a), Math.sin(a)];
  const sup = vigasEn(ed, c.nivel, c.x, c.y, u, radio) ?? { izq: false, der: false, h: 0, perpendicular: false };
  if (sup.h <= 0) sup.h = c.h_viga * 100;
  const abajo = i > 0 ? niveles[i - 1] : null;
  let inf: VigaAlzado | null = null;
  if (abajo) {
    inf = vigasEn(ed, abajo.nombre, c.x, c.y, u, radio) ?? { izq: false, der: false, h: 0, perpendicular: false };
    if (inf.h <= 0) {
      // Sin viga: la losa del nivel de abajo, o el mismo peralte de arriba
      const losa = ed.losas.find((l) => l.nivel === abajo.nombre);
      inf.h = losa ? losa.espesor * 100 : sup.h;
    }
  }
  const arriba = i < niveles.length - 1 ? niveles[i + 1] : null;
  // Zapata bajo la columna: en su eje analítico o en su posición física (punto de inserción de ETABS)
  const col = ed.columnas.find((q) => q.label === c.label && (q.nivel == null || q.nivel === c.nivel) && cerca(q.x, q.y, c.x, c.y, radio));
  const zap = !abajo ? zapataEn(zapatas, c.x, c.y) ?? (col ? zapataEn(zapatas, col.x + (col.dx_fisico ?? 0), col.y + (col.dy_fisico ?? 0)) : null) : null;
  // Cambio de sección: la columna de arriba, en el mismo lugar, con otras caras en el plano del alzado
  const encima = arriba ? ed.columnas.find((q) => q.nivel === arriba.nombre && cerca(q.x, q.y, c.x, c.y, radio)) : undefined;
  let cambioSup: ContextoColumna["cambioSup"] = null;
  if (col && encima) {
    const h0 = huellaEn(col, u), h1 = huellaEn(encima, u);
    const izq = (h1.centro - h1.semi) - (h0.centro - h0.semi), der = (h0.centro + h0.semi) - (h1.centro + h1.semi);
    if (Math.abs(izq) >= 0.5 || Math.abs(der) >= 0.5) cambioSup = { izq, der };
  }
  return {
    cimentacion: !abajo, espesorCimiento: (zap?.espesor ?? ESPESOR_ZAPATA) * 100, conZapata: !!zap,
    ultimo: !arriba || !hayColumna(arriba.nombre), sup, inf, cambioSup,
  };
}
