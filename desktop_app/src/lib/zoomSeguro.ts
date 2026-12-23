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

/**
 * Mantiene centrada una planta cuando cambia el tamaño de su ventana (se abre otra al lado, se cierra un panel): si el
 * usuario no ha movido la vista se vuelve a encuadrar; si la movió, conserva su escala y el punto que tenía al centro.
 * `encuadrar` debe poner `movida.current = false`; el zoom del usuario (con `sourceEvent`), `true`.
 */
export function seguirCentro(svg: SVGSVGElement, movida: { current: boolean }, encuadrar: () => void,
                             desplazar: (dx: number, dy: number) => void): () => void {
  let w = svg.clientWidth, h = svg.clientHeight;
  const ro = new ResizeObserver(() => {
    const w2 = svg.clientWidth, h2 = svg.clientHeight;
    if (w2 < 10 || h2 < 10) return;
    if (!movida.current || w < 10 || h < 10) encuadrar();
    else if (w2 !== w || h2 !== h) desplazar((w2 - w) / 2, (h2 - h) / 2);
    w = w2; h = h2;
  });
  ro.observe(svg);
  return () => ro.disconnect();
}
