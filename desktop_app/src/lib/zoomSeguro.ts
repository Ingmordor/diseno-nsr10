// Extensión del zoom de d3 sin leer width.baseVal: con la pestaña oculta el «100 %» del SVG no se resuelve y d3 lanza
// «Could not resolve relative length». Medida del cuadro en pantalla, 1 px como mínimo mientras no se ve.

/**
 * Arrastre con el botón izquierdo o con la rueda presionada (botón central) para desplazar la vista, como en CAD;
 * la rueda acerca y aleja. Ctrl + arrastre queda libre para otras acciones.
 */
export function filtroPaneo(ev: Event): boolean {
  if (ev.type === "wheel") return true;
  const me = ev as MouseEvent;
  return !me.ctrlKey && (me.button === 0 || me.button === 1);
}

/** Sin el desplazamiento automático del navegador al presionar la rueda, que se come el paneo. */
export function sinAutoscroll(el: Element): () => void {
  const parar = (ev: Event) => { if ((ev as MouseEvent).button === 1) ev.preventDefault(); };
  el.addEventListener("mousedown", parar);
  el.addEventListener("auxclick", parar);
  return () => { el.removeEventListener("mousedown", parar); el.removeEventListener("auxclick", parar); };
}

export function extensionZoom(this: SVGSVGElement): [[number, number], [number, number]] {
  return [[0, 0], [Math.max(1, this.clientWidth), Math.max(1, this.clientHeight)]];
}
