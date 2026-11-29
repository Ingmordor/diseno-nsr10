/**
 * Textos de anotación de la planta y la elevación (nombres, cotas, burbujas de ejes, valores de diagramas).
 * Se dibujan a escala del modelo, como en un plano; con «tamaño mínimo» no bajan de unos píxeles en pantalla al alejarse,
 * y al acercarse crecen con el dibujo.
 */

/** Opciones > Visualización. */
export interface Visualizacion {
  /** Tamaño de los textos de anotación respecto al normal (1 = 100 %). */
  escalaTexto: number;
  /** Mantener un tamaño mínimo legible en pantalla. */
  minimo: boolean;
  /** Altura mínima del texto en pantalla (px). */
  minimoPx: number;
}

export const VISUALIZACION_INICIAL: Visualizacion = { escalaTexto: 1, minimo: true, minimoPx: 7 };

/** Factor que se aplica a un texto de `base` px (escala del modelo) cuando la vista está a zoom `k`. */
export function factorAnotacion(base: number, k: number, v: Visualizacion): number {
  const deseado = base * v.escalaTexto;
  const minimo = v.minimo && k > 0 ? v.minimoPx / k : 0;
  return Math.max(deseado, minimo) / base;
}

/**
 * Ajusta las anotaciones de `raiz` al zoom `k`. Los textos sueltos cambian su tamaño de letra; los grupos con
 * `data-ancla="x,y,base"` (burbujas, valores con recuadro) se escalan enteros alrededor de su punto. Lo que está dentro de
 * `data-sin-escala` (insignias, marcas) no cambia.
 */
export function ajustarAnotaciones(raiz: Element | null, k: number, v: Visualizacion): void {
  if (!raiz) return;
  raiz.querySelectorAll<SVGTextElement>("text").forEach((t) => {
    if (t.closest("[data-sin-escala], [data-ancla]")) return;
    let base = Number(t.dataset.fs);
    if (!base) {
      base = parseFloat(t.getAttribute("font-size") ?? "");
      if (!base) return;
      t.dataset.fs = String(base);
    }
    t.setAttribute("font-size", String(base * factorAnotacion(base, k, v)));
  });
  raiz.querySelectorAll<SVGGElement>("g[data-ancla]").forEach((g) => {
    const [x, y, base] = (g.dataset.ancla ?? "").split(",").map(Number);
    if (!base) return;
    const f = factorAnotacion(base, k, v);
    if (Math.abs(f - 1) < 1e-3) g.removeAttribute("transform");
    else g.setAttribute("transform", `translate(${x},${y}) scale(${f}) translate(${-x},${-y})`);
  });
}
