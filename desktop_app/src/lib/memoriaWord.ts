// Memoria de cálculo en Word (.docx), armada desde la misma hoja de la vista previa. Una copia de la hoja sin zoom se
// mide en pantalla y cada pieza pasa a Word con sus medidas, llevadas al papel con la misma escala que el PDF (la hoja de
// 700 px ocupa el ancho de la A4):
//  · títulos, párrafos y tablas: texto editable con la misma letra, tamaño, negrita, subíndices, sangrías, espacios,
//    filetes y anchos de columna; los títulos con nivel de esquema (panel de navegación de Word);
//  · ecuaciones: ecuaciones de Word (OMML) desde el MathML que KaTeX deja en la hoja, editables;
//  · figuras (SVG): imágenes PNG a 300 ppp, iguales a la vista previa.
// Lo que va junto (título y tabla, figura y su pie, filas de una tabla) no se separa entre páginas. Papel y márgenes como
// el PDF, con el número de página al pie.
import type { Papel } from "./descargaMemoria";

const PAPEL_MM = { A4: [210, 297], A3: [297, 420] } as const;
const FUENTE_MATE = "Cambria Math";
/** Propiedades de estilo que se copian a cada elemento de una figura SVG antes de pasarla a PNG. */
const ESTILO_SVG = ["fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-dasharray",
  "stroke-dashoffset", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "opacity", "font-family", "font-size",
  "font-weight", "font-style", "text-anchor", "dominant-baseline", "alignment-baseline", "baseline-shift", "letter-spacing",
  "paint-order", "vector-effect", "visibility", "display", "clip-path", "mask", "marker-start", "marker-mid", "marker-end",
  "color", "shape-rendering", "text-decoration"];

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");

/** Color CSS → «RRGGBB» de Word; null si es transparente. */
function hex(c: string): string | null {
  const m = c.match(/rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[, /]+([\d.]+))?/);
  if (!m || (m[4] !== undefined && parseFloat(m[4]) < 0.05)) return null;
  return [m[1], m[2], m[3]].map((v) => Math.round(parseFloat(v)).toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** Primera letra de una lista CSS que está instalada (la que el navegador usa de verdad): la de la hoja es
 *  «Latin Modern Roman», «CMU Serif», Cambria, Georgia…; se compara el ancho de un texto con la letra genérica. */
const instaladas = new Map<string, boolean>();
function fuenteUsada(lista: string): string | null {
  const g = document.createElement("canvas").getContext("2d")!;
  const ancho = (f: string) => { g.font = `40px ${f}`; return g.measureText("mmmmmmmmmmlli 0123456789 ÁÉÍ").width; };
  for (const f of lista.split(",").map((x) => x.trim().replace(/^["']|["']$/g, ""))) {
    if (/^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-\w+)$/.test(f)) continue;
    if (!instaladas.has(f)) instaladas.set(f, ["monospace", "serif", "sans-serif"].some((gen) => ancho(`"${f}", ${gen}`) !== ancho(gen)));
    if (instaladas.get(f)) return f;
  }
  return null;
}

/** Caja de un elemento en px de la hoja. */
interface Caja { izq: number; der: number; sup: number; inf: number }
const caja = (r: DOMRect): Caja => ({ izq: r.left, der: r.right, sup: r.top, inf: r.bottom });
const px = (v: string) => parseFloat(v) || 0;

/** Marco de un flujo de bloques (la hoja o una celda): sus bordes de contenido y el pie del último bloque escrito. */
interface Marco { izq: number; der: number; y: number; xml: string[]; previo: "p" | "tbl" | null }

class Conversor {
  private estilos = new Map<Element, CSSStyleDeclaration>();
  readonly imagenes: { ruta: string; datos: Uint8Array }[] = [];
  private png = new Map<Element, { id: string; w: number; h: number }>();
  private n = 0;

  /** Letra de la hoja (la de los párrafos), predeterminada del documento. */
  readonly fuente: string;
  constructor(private raiz: HTMLElement, private s: number) {
    this.fuente = fuenteUsada(getComputedStyle(raiz).fontFamily) ?? "Cambria";
  }

  // ---- unidades: px de la hoja → papel ----
  tw = (v: number) => Math.round(v * this.s * 15);                 // twips (1 px = 0.75 pt = 15 twips)
  emu = (v: number) => Math.round(v * this.s * 9525);
  mp = (v: number) => Math.max(2, Math.round(v * this.s * 1.5));   // medios puntos (tamaño de letra)
  oct = (v: number) => Math.max(2, Math.round(v * this.s * 6));    // octavos de punto (filetes)

  cs(el: Element): CSSStyleDeclaration {
    let c = this.estilos.get(el);
    if (!c) { c = getComputedStyle(el); this.estilos.set(el, c); }
    return c;
  }

  // ---- figuras SVG → PNG ----
  async rasterizar(): Promise<void> {
    // Solo figuras: no los trazos de KaTeX (radicales, llaves), que van dentro de la ecuación de Word
    const svgs = [...this.raiz.querySelectorAll("svg")].filter((g) => !g.parentElement?.closest("svg") && !g.closest(".katex"));
    for (const g of svgs) {
      const r = g.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const datos = await this.svgPng(g, r);
      const k = ++this.n, ruta = `media/figura${k}.png`;
      this.imagenes.push({ ruta, datos });
      this.png.set(g, { id: `rIdFig${k}`, w: r.width, h: r.height });
    }
  }

  private async svgPng(g: SVGSVGElement, r: DOMRect): Promise<Uint8Array> {
    const copia = g.cloneNode(true) as SVGSVGElement;
    const orig = [g, ...g.querySelectorAll("*")], dest = [copia, ...copia.querySelectorAll("*")];
    orig.forEach((o, i) => {
      const c = getComputedStyle(o);
      // url("file:///…#patron") → url(#patron): las referencias quedan dentro del mismo SVG
      dest[i].setAttribute("style", ESTILO_SVG.map((p) => `${p}:${c.getPropertyValue(p)}`).join(";").replace(/url\("?[^#")]*#([^")]+)"?\)/g, "url(#$1)"));
    });
    copia.setAttribute("width", String(r.width));
    copia.setAttribute("height", String(r.height));
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(copia)], { type: "image/svg+xml" }));
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const k = Math.min(4000 / r.width, Math.max(2, (this.s * 300) / 96));   // ≈ 300 ppp en el papel
      const lienzo = document.createElement("canvas");
      lienzo.width = Math.round(r.width * k);
      lienzo.height = Math.round(r.height * k);
      const g2 = lienzo.getContext("2d")!;
      g2.fillStyle = "#fff";
      g2.fillRect(0, 0, lienzo.width, lienzo.height);
      g2.drawImage(img, 0, 0, lienzo.width, lienzo.height);
      const b = await new Promise<Blob>((ok, mal) => lienzo.toBlob((x) => (x ? ok(x) : mal(new Error("No se pudo convertir una figura."))), "image/png"));
      return new Uint8Array(await b.arrayBuffer());
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  private dibujo(g: Element): string {
    const p = this.png.get(g);
    if (!p) return "";
    const id = ++this.n, cx = this.emu(p.w), cy = this.emu(p.h);
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Figura ${id}"/>`
      + `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>`
      + `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">`
      + `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="figura${id}.png"/><pic:cNvPicPr/></pic:nvPicPr>`
      + `<pic:blipFill><a:blip r:embed="${p.id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
      + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>`
      + `</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  }

  // ---- clasificación ----
  private esBloque(n: Node): boolean {
    if (!(n instanceof Element)) return false;
    if (n.classList.contains("katex-display")) return true;
    const d = this.cs(n).display;
    if (d === "none") return false;
    // Un elemento en línea que envuelve una ecuación en bloque (el <span> de <Tex bloque>) es un bloque
    if (d.startsWith("inline") && !n.classList.contains("katex")) return !!n.querySelector(".katex-display");
    return d !== "contents";
  }
  private oculto = (n: Node) => n instanceof Element && (this.cs(n).display === "none" || this.cs(n).visibility === "hidden");
  private conBloques = (el: Element): boolean => [...el.childNodes].some((c) => this.esBloque(c) || (c instanceof Element && this.cs(c).display === "contents" && this.conBloques(c)));

  // ---- flujo de bloques ----
  bloques(el: Element, m: Marco): void {
    let linea: Node[] = [];
    const vaciar = () => {
      if (linea.some((n) => n.nodeType !== Node.TEXT_NODE || (n.textContent ?? "").trim())) this.parrafo(linea, el, m, null);
      linea = [];
    };
    for (const n of el.childNodes) {
      if (this.oculto(n)) continue;
      if (n instanceof Element && this.cs(n).display === "contents" && this.conBloques(n)) { vaciar(); this.bloques(n, m); continue; }
      if (!this.esBloque(n)) { linea.push(n); continue; }
      vaciar();
      this.bloque(n as Element, m);
    }
    vaciar();
  }

  private bloque(el: Element, m: Marco): void {
    if (el instanceof SVGSVGElement) return this.figura(el, m);
    if (el.classList.contains("katex-display")) return this.parrafo([el], el, m, el.getBoundingClientRect(), true);
    if (el instanceof HTMLTableElement) return this.tabla(el, m);
    if (!this.conBloques(el)) return this.parrafo([...el.childNodes], el, m, null);
    // Hijos lado a lado (figuras en fila o en rejilla): una tabla sin filetes, una celda por hijo
    const hijos = [...el.children].filter((h) => !this.oculto(h) && h.getBoundingClientRect().height > 0);
    if (hijos.length > 1 && /flex|grid/.test(this.cs(el).display)) {
      const filas = this.porFilas(hijos);
      if (filas.some((f) => f.length > 1)) { for (const f of filas) { if (f.length > 1) this.fila(f, m); else this.bloque(f[0], m); } return; }
    }
    this.bloques(el, m);
  }

  /** Hijos agrupados por filas (los que se solapan en altura), cada fila de izquierda a derecha. */
  private porFilas(hijos: Element[]): Element[][] {
    const r = new Map(hijos.map((h) => [h, h.getBoundingClientRect()] as const));
    const filas: { inf: number; hijos: Element[] }[] = [];
    for (const h of [...hijos].sort((a, b) => r.get(a)!.top - r.get(b)!.top)) {
      const f = filas.find((q) => r.get(h)!.top < q.inf - 1);
      if (f) { f.hijos.push(h); f.inf = Math.max(f.inf, r.get(h)!.bottom); } else filas.push({ inf: r.get(h)!.bottom, hijos: [h] });
    }
    return filas.map((f) => f.hijos.sort((a, b) => r.get(a)!.left - r.get(b)!.left));
  }

  /** Separación vertical antes de un bloque que empieza en `sup` (px), y el bloque anterior si era tabla. */
  private antes(m: Marco, sup: number, inf: number): number {
    const a = Math.max(0, sup - m.y);
    m.y = Math.max(m.y, inf);
    return a;
  }

  /** Párrafo vacío de la altura dada: separa dos tablas (Word las uniría) o da el espacio antes de una tabla. */
  private separador(m: Marco, alto: number): void {
    const h = Math.max(20, this.tw(alto));
    m.xml.push(`<w:p><w:pPr><w:keepNext/><w:spacing w:before="0" w:after="0" w:line="${h}" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/></w:rPr></w:pPr></w:p>`);
    m.previo = "p";
  }

  private sangrias(m: Marco, b: Caja): string {
    const i = Math.max(0, this.tw(b.izq - m.izq)), d = Math.max(0, this.tw(m.der - b.der));
    return i || d ? `<w:ind w:left="${i}" w:right="${d}"/>` : "";
  }

  private parrafo(nodos: Node[], cont: Element, m: Marco, rect: DOMRect | null, mate = false): void {
    const entero = mate || nodos.length === cont.childNodes.length;
    let r = rect;
    if (!r) {
      if (entero) r = cont.getBoundingClientRect();
      else { const rg = document.createRange(); rg.setStartBefore(nodos[0]); rg.setEndAfter(nodos[nodos.length - 1]); r = rg.getBoundingClientRect(); }
    }
    const c = this.cs(cont);
    const b: Caja = entero
      ? { izq: r.left + px(c.paddingLeft) + px(c.borderLeftWidth), der: r.right - px(c.paddingRight) - px(c.borderRightWidth), sup: r.top, inf: r.bottom }
      : caja(r);
    const antes = this.antes(m, r.top, r.bottom);
    const tam = px(c.fontSize), lh = c.lineHeight === "normal" ? tam * 1.2 : px(c.lineHeight);
    const jc = mate ? "center" : ({ center: "center", right: "right", end: "right", justify: "both" } as Record<string, string>)[c.textAlign] ?? "left";
    const tag = cont.tagName;
    const nivel = tag === "H1" ? 0 : tag === "H2" ? 1 : tag === "H3" ? 2 : -1;
    // Va con lo que sigue: títulos, títulos de tabla y ecuaciones con su referencia
    const sigue = nivel >= 0 || mate || this.vaConSiguiente(cont);
    const contenido = mate ? this.ecuacionBloque(cont) : this.corridas(nodos, cont);
    m.xml.push(`<w:p><w:pPr>${sigue ? "<w:keepNext/>" : ""}<w:spacing w:before="${this.tw(antes)}" w:after="0" w:line="${Math.max(20, this.tw(lh))}" w:lineRule="atLeast"/>`
      + `${this.sangrias(m, b)}<w:jc w:val="${jc}"/>${nivel >= 0 ? `<w:outlineLvl w:val="${nivel}"/>` : ""}</w:pPr>${contenido}</w:p>`);
    m.previo = "p";
  }

  /** Título de una tabla (su hermano siguiente es la tabla) o párrafo previo a una figura. */
  private vaConSiguiente(el: Element): boolean {
    const sig = el.nextElementSibling;
    return !!sig && (sig instanceof HTMLTableElement || sig instanceof SVGSVGElement);
  }

  private figura(g: SVGSVGElement, m: Marco): void {
    const r = g.getBoundingClientRect();
    const antes = this.antes(m, r.top, r.bottom);
    m.xml.push(`<w:p><w:pPr><w:keepNext/><w:spacing w:before="${this.tw(antes)}" w:after="0" w:line="240" w:lineRule="auto"/>${this.sangrias(m, caja(r))}<w:jc w:val="left"/></w:pPr>${this.dibujo(g)}</w:p>`);
    m.previo = "p";
  }

  // ---- texto ----
  private rPr(el: Element): string {
    let base = el, va = "";
    for (let a: Element | null = el; a && a !== this.raiz; a = a.parentElement) {
      if (a.tagName === "SUB" || a.tagName === "SUP") { va = a.tagName === "SUB" ? "subscript" : "superscript"; base = a.parentElement ?? a; }
    }
    const c = this.cs(el), tam = px(this.cs(base).fontSize);
    const usada = fuenteUsada(c.fontFamily), fuente = usada && usada !== this.fuente ? usada : null;
    const color = hex(c.color);
    return `<w:rPr>${fuente ? `<w:rFonts w:ascii="${fuente}" w:hAnsi="${fuente}"/>` : ""}${parseInt(c.fontWeight) >= 600 ? "<w:b/>" : ""}${c.fontStyle === "italic" ? "<w:i/>" : ""}`
      + `${color && color !== "000000" ? `<w:color w:val="${color}"/>` : ""}<w:sz w:val="${this.mp(tam)}"/><w:szCs w:val="${this.mp(tam)}"/>`
      + `${c.textDecorationLine.includes("underline") ? '<w:u w:val="single"/>' : ""}${va ? `<w:vertAlign w:val="${va}"/>` : ""}</w:rPr>`;
  }

  private corridas(nodos: Node[], cont: Element): string {
    type Pieza = { t: string; rpr: string; fija: boolean } | { x: string };
    const piezas: Pieza[] = [];
    const recorrer = (n: Node) => {
      if (n.nodeType === Node.TEXT_NODE) {
        const el = n.parentElement ?? cont;
        piezas.push({ t: n.textContent ?? "", rpr: this.rPr(el), fija: /nowrap|pre/.test(this.cs(el).whiteSpace) });
        return;
      }
      if (!(n instanceof Element) || this.oculto(n)) return;
      if (n.classList.contains("katex")) { piezas.push({ x: this.ecuacion(n) }); return; }
      if (n instanceof SVGSVGElement) { piezas.push({ x: this.dibujo(n) }); return; }
      if (n.tagName === "BR") { piezas.push({ x: "<w:r><w:br/></w:r>" }); return; }
      n.childNodes.forEach(recorrer);
    };
    nodos.forEach(recorrer);
    // Espacios como en el navegador: seguidos se cuentan uno; ninguno al empezar ni al terminar el párrafo
    let espacio = true;
    for (const p of piezas) {
      if (!("t" in p)) { espacio = false; continue; }
      let t = p.t.replace(/[ \t\n\r\f]+/g, " ");
      if (espacio) t = t.replace(/^ /, "");
      if (t) espacio = t.endsWith(" ");
      p.t = p.fija ? t.replace(/ /g, "\u00a0") : t;
    }
    for (let i = piezas.length - 1; i >= 0; i--) {
      const p = piezas[i];
      if (!("t" in p)) break;
      p.t = p.t.replace(/[ \u00a0]$/, "");
      if (p.t) break;
    }
    let xml = "";
    // Una ecuación sola en su párrafo Word la toma como ecuación en bloque (centrada y en tamaño de bloque): un espacio
    // de ancho cero la deja en línea, como en la hoja
    if (piezas.some((p) => "x" in p && p.x.startsWith("<m:oMath>")) && !piezas.some((p) => "t" in p && p.t.trim()))
      piezas.push({ t: "\u200b", rpr: "", fija: false });
    for (let i = 0; i < piezas.length; i++) {
      const p = piezas[i];
      if (!("t" in p)) { xml += p.x; continue; }
      let t = p.t;
      while (i + 1 < piezas.length) { const q = piezas[i + 1]; if (!("t" in q) || q.rpr !== p.rpr) break; t += q.t; i++; }
      if (t) xml += `<w:r>${p.rpr}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
    }
    return xml;
  }

  // ---- ecuaciones: MathML de KaTeX → OMML ----
  private ecuacionBloque(disp: Element): string {
    const k = disp.querySelector(".katex");
    return k ? `<m:oMathPara><m:oMathParaPr><m:jc m:val="center"/></m:oMathParaPr>${this.ecuacion(k)}</m:oMathPara>` : "";
  }

  private ecuacion(k: Element): string {
    const mml = k.querySelector("math");
    if (!mml) return "";
    // Cambria Math es más ancha que la letra de KaTeX: algo menor, para el mismo largo de línea
    const tam = this.mp(px(this.cs(k).fontSize) * 0.9);
    return `<m:oMath>${new Omml(tam).nodo(mml)}</m:oMath>`;
  }

  // ---- tablas ----
  private tabla(t: HTMLTableElement, m: Marco): void {
    const rt = t.getBoundingClientRect();
    const antes = Math.max(0, rt.top - m.y);
    if (m.previo === "tbl" || antes > 1) this.separador(m, antes);
    m.y = rt.bottom;
    const filas = [...t.rows];
    const celdas = filas.flatMap((f) => [...f.cells]);
    const rc = new Map(celdas.map((c) => [c, c.getBoundingClientRect()] as const));
    // Columnas de la rejilla: todos los bordes de celda
    const xs: number[] = [];
    for (const r of rc.values()) for (const x of [r.left, r.right]) if (!xs.some((v) => Math.abs(v - x) < 0.75)) xs.push(x);
    xs.sort((a, b) => a - b);
    const col = (x: number) => xs.reduce((k, v, i) => (Math.abs(v - x) < Math.abs(xs[k] - x) ? i : k), 0);
    // Word mide el texto algo más ancho que el navegador y parte una palabra que no cabe: cada columna pide el ancho de
    // su contenido (el de su palabra más larga si ya va en varios renglones) más un 5 %; lo que falta sale del ancho
    // libre de la hoja y, si no alcanza, de las columnas que tienen espacio de sobra
    const w0 = xs.slice(1).map((x, i) => x - xs[i]);
    const pide = w0.map(() => 0);
    for (const c of celdas) {
      const r = rc.get(c)!, g0 = col(r.left), g1 = col(r.right);
      if (g1 - g0 !== 1) continue;
      const cc = this.cs(c), rg = document.createRange();
      rg.selectNodeContents(c);
      const rr = rg.getBoundingClientRect(), lh = cc.lineHeight === "normal" ? px(cc.fontSize) * 1.2 : px(cc.lineHeight);
      const ancho = rr.height < lh * 1.6 || c.querySelector(".katex") ? rr.width : this.palabraMayor(c);
      pide[g0] = Math.max(pide[g0], ancho * 1.05 + 1.5 + px(cc.paddingLeft) + px(cc.paddingRight));
    }
    const falta = w0.map((w, j) => Math.max(0, pide[j] - w)), sobra = w0.map((w, j) => Math.max(0, w - pide[j]));
    const total = falta.reduce((a, b) => a + b, 0), libre = Math.max(0, m.der - m.izq - rt.width), hay = sobra.reduce((a, b) => a + b, 0);
    const cede = Math.min(Math.max(0, total - libre), hay);
    const k = total > 0 ? Math.min(1, (libre + cede) / total) : 0;
    const anchos = w0.map((w, j) => this.tw(w + falta[j] * k - (hay > 0 ? (cede * sobra[j]) / hay : 0)));
    const grupo = (f: HTMLTableRowElement) => f.parentElement as HTMLTableSectionElement;
    const borde = (el: Element, lado: "Top" | "Bottom" | "Left" | "Right") => {
      const c = this.cs(el), w = px(c.getPropertyValue(`border-${lado.toLowerCase()}-width`));
      return w > 0.1 && c.getPropertyValue(`border-${lado.toLowerCase()}-style`) !== "none" ? { w, color: hex(c.getPropertyValue(`border-${lado.toLowerCase()}-color`)) ?? "000000" } : null;
    };
    const mayor = (...b: ({ w: number; color: string } | null)[]) => b.reduce((a, x) => (x && (!a || x.w > a.w) ? x : a), null as { w: number; color: string } | null);
    const lado = (nombre: string, b: { w: number; color: string } | null) =>
      b ? `<w:${nombre} w:val="single" w:sz="${this.oct(b.w)}" w:space="0" w:color="${b.color}"/>` : `<w:${nombre} w:val="nil"/>`;
    const izq = rt.left - m.izq, der = m.der - rt.right;
    const filasXml = filas.map((f, i) => {
      const rf = f.getBoundingClientRect();
      const cubren = celdas.filter((c) => { const r = rc.get(c)!; return r.top <= rf.top + 0.5 && r.bottom >= rf.bottom - 0.5 && r.width > 0; })
        .sort((a, b) => rc.get(a)!.left - rc.get(b)!.left);
      let j = 0, xml = "";
      for (const c of cubren) {
        const r = rc.get(c)!, g0 = col(r.left), g1 = col(r.right);
        if (g0 > j) xml += this.celdaVacia(anchos, j, g0);
        const propia = c.parentElement === f, ultima = filas.indexOf(c.parentElement as HTMLTableRowElement) + c.rowSpan - 1 === i || c.rowSpan <= 1;
        const fp = c.parentElement as HTMLTableRowElement, g = grupo(fp), gi = [...g.rows];
        const top = propia ? mayor(borde(c, "Top"), borde(fp, "Top"), gi[0] === fp ? borde(g, "Top") : null) : null;
        const ff = filas[Math.min(filas.length - 1, filas.indexOf(fp) + Math.max(1, c.rowSpan) - 1)], gf = grupo(ff);
        const bot = ultima ? mayor(borde(c, "Bottom"), borde(ff, "Bottom"), gf.rows[gf.rows.length - 1] === ff ? borde(gf, "Bottom") : null) : null;
        const cc = this.cs(c), fondo = hex(cc.backgroundColor);
        const va = cc.verticalAlign === "middle" ? "center" : cc.verticalAlign === "bottom" ? "bottom" : "top";
        let cuerpo = "";
        if (propia) {
          const mc: Marco = { izq: r.left + px(cc.paddingLeft) + px(cc.borderLeftWidth), der: r.right - px(cc.paddingRight), y: r.top + px(cc.paddingTop), xml: [], previo: null };
          this.bloques(c, mc);
          cuerpo = mc.xml.join("");
          if (mc.previo === "tbl" || !cuerpo) cuerpo += `<w:p><w:pPr><w:spacing w:before="0" w:after="0"/><w:rPr><w:sz w:val="${this.mp(px(cc.fontSize))}"/></w:rPr></w:pPr></w:p>`;
          // Filas de una tabla juntas: cada párrafo va con el siguiente, salvo en la última fila
          if (i < filas.length - 1) cuerpo = cuerpo.replace(/<w:pPr>(?!<w:keepNext\/>)/g, "<w:pPr><w:keepNext/>");
        } else cuerpo = "<w:p/>";
        xml += `<w:tc><w:tcPr><w:tcW w:w="${anchos.slice(g0, g1).reduce((a, b) => a + b, 0)}" w:type="dxa"/>${g1 - g0 > 1 ? `<w:gridSpan w:val="${g1 - g0}"/>` : ""}`
          + `${c.rowSpan > 1 || !propia ? `<w:vMerge${propia ? ' w:val="restart"' : ""}/>` : ""}`
          + `<w:tcBorders>${lado("top", top)}${lado("left", borde(c, "Left"))}${lado("bottom", bot)}${lado("right", borde(c, "Right"))}</w:tcBorders>`
          + `${fondo && fondo !== "FFFFFF" ? `<w:shd w:val="clear" w:color="auto" w:fill="${fondo}"/>` : ""}`
          + `<w:tcMar><w:top w:w="${this.tw(px(cc.paddingTop))}" w:type="dxa"/><w:left w:w="${this.tw(px(cc.paddingLeft))}" w:type="dxa"/>`
          + `<w:bottom w:w="${this.tw(px(cc.paddingBottom))}" w:type="dxa"/><w:right w:w="${this.tw(px(cc.paddingRight))}" w:type="dxa"/></w:tcMar>`
          + `<w:vAlign w:val="${va}"/></w:tcPr>${cuerpo}</w:tc>`;
        j = g1;
      }
      if (j < xs.length - 1) xml += this.celdaVacia(anchos, j, xs.length - 1);
      const cab = grupo(f).tagName === "THEAD";
      return `<w:tr><w:trPr><w:cantSplit/>${cab ? "<w:tblHeader/>" : ""}</w:trPr>${xml}</w:tr>`;
    });
    const centrada = Math.abs(izq - der) < 2;
    m.xml.push(`<w:tbl><w:tblPr><w:tblW w:w="${anchos.reduce((a, b) => a + b, 0)}" w:type="dxa"/>${centrada ? '<w:jc w:val="center"/>' : `<w:tblInd w:w="${this.tw(izq)}" w:type="dxa"/>`}`
      + `<w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders>`
      + `<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar><w:tblLook w:val="0000"/></w:tblPr>`
      + `<w:tblGrid>${anchos.map((a) => `<w:gridCol w:w="${a}"/>`).join("")}</w:tblGrid>${filasXml.join("")}</w:tbl>`);
    m.previo = "tbl";
  }

  /** Ancho (px) de la palabra más larga de una celda, en su letra. */
  private palabraMayor(c: Element): number {
    const cc = this.cs(c), g = document.createElement("canvas").getContext("2d")!;
    g.font = `${cc.fontStyle} ${cc.fontWeight} ${cc.fontSize} ${cc.fontFamily}`;
    return Math.max(0, ...(c.textContent ?? "").split(/\s+/).map((w) => g.measureText(w).width));
  }

  private celdaVacia(anchos: number[], g0: number, g1: number): string {
    return `<w:tc><w:tcPr><w:tcW w:w="${anchos.slice(g0, g1).reduce((a, b) => a + b, 0)}" w:type="dxa"/>${g1 - g0 > 1 ? `<w:gridSpan w:val="${g1 - g0}"/>` : ""}</w:tcPr><w:p/></w:tc>`;
  }

  /** Hijos lado a lado: tabla de una fila sin filetes; el espacio entre ellos, margen de la celda. */
  private fila(hijos: Element[], m: Marco): void {
    const r = hijos.map((h) => h.getBoundingClientRect());
    const sup = Math.min(...r.map((x) => x.top)), inf = Math.max(...r.map((x) => x.bottom));
    const antes = Math.max(0, sup - m.y);
    if (m.previo === "tbl" || antes > 1) this.separador(m, antes);
    m.y = inf;
    const celdas = hijos.map((h, i) => {
      const hueco = i === 0 ? 0 : r[i].left - r[i - 1].right;
      const mc: Marco = { izq: r[i].left, der: r[i].right, y: sup, xml: [], previo: null };
      this.bloque(h, mc);
      let cuerpo = mc.xml.join("");
      if (mc.previo === "tbl" || !cuerpo) cuerpo += "<w:p/>";
      return { ancho: this.tw(r[i].width + hueco), xml: `<w:tc><w:tcPr><w:tcW w:w="${this.tw(r[i].width + hueco)}" w:type="dxa"/><w:tcMar><w:left w:w="${this.tw(hueco)}" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tcMar></w:tcPr>${cuerpo}</w:tc>` };
    });
    m.xml.push(`<w:tbl><w:tblPr><w:tblW w:w="${celdas.reduce((a, c) => a + c.ancho, 0)}" w:type="dxa"/><w:tblInd w:w="${this.tw(r[0].left - m.izq)}" w:type="dxa"/>`
      + `<w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders>`
      + `<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar><w:tblLook w:val="0000"/></w:tblPr>`
      + `<w:tblGrid>${celdas.map((c) => `<w:gridCol w:w="${c.ancho}"/>`).join("")}</w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr>${celdas.map((c) => c.xml).join("")}</w:tr></w:tbl>`);
    m.previo = "tbl";
  }
}

/** MathML (el que KaTeX deja en `.katex-mathml`) → OMML de Word. */
class Omml {
  constructor(private tam: number) {}

  private r(t: string, o: { sty?: "p" | "b" | "bi"; nor?: boolean; b?: boolean } = {}): string {
    if (!t) return "";
    // m:nor (texto normal) y m:sty se excluyen en OMML
    const mrpr = o.nor ? "<m:rPr><m:nor/></m:rPr>" : o.sty ? `<m:rPr><m:sty m:val="${o.sty}"/></m:rPr>` : "";
    return `<m:r>${mrpr}<w:rPr><w:rFonts w:ascii="${FUENTE_MATE}" w:hAnsi="${FUENTE_MATE}"/>${o.b ? "<w:b/>" : ""}<w:sz w:val="${this.tam}"/><w:szCs w:val="${this.tam}"/></w:rPr><m:t xml:space="preserve">${esc(t)}</m:t></m:r>`;
  }

  private hijos(e: Element): string { return [...e.children].map((h) => this.nodo(h)).join(""); }
  private arg(e: Element, i: number): string { const h = e.children[i]; return h ? this.nodo(h) : ""; }

  private espacio(ancho: string | null): string {
    const em = parseFloat(ancho ?? "0") || 0;
    if (em <= 0.05) return "";
    const t = em >= 1.9 ? "\u2003\u2003" : em >= 0.9 ? "\u2003" : em >= 0.4 ? "\u2002" : em >= 0.25 ? "\u2005" : "\u2009";
    return this.r(t, { sty: "p" });
  }

  /** Fila con delimitadores \left … \right (mo fence) → m:d, que crece con su contenido. */
  private fila(e: Element): string {
    const h = [...e.children];
    const cerco = (x?: Element) => x?.localName === "mo" && x.getAttribute("fence") === "true";
    if (h.length >= 2 && cerco(h[0])) {
      const fin = cerco(h[h.length - 1]) ? h[h.length - 1] : null;
      const dentro = h.slice(1, fin ? -1 : undefined).map((x) => this.nodo(x)).join("");
      return `<m:d><m:dPr><m:begChr m:val="${esc(h[0].textContent ?? "")}"/><m:endChr m:val="${esc(fin?.textContent ?? "")}"/></m:dPr><m:e>${dentro}</m:e></m:d>`;
    }
    return h.map((x) => this.nodo(x)).join("");
  }

  nodo(e: Element): string {
    const t = (e.textContent ?? "").replace(/[\u2061-\u2064]/g, "");
    const variante = e.getAttribute("mathvariant");
    switch (e.localName) {
      case "math": case "mrow": case "mstyle": case "mpadded": case "menclose": return this.fila(e);
      case "semantics": return e.children[0] ? this.nodo(e.children[0]) : "";
      case "annotation": case "annotation-xml": case "mphantom": return "";
      case "mi": {
        const recta = variante === "normal" || [...t].length > 1;
        const negra = variante?.includes("bold");
        return this.r(t, { sty: negra ? (recta ? "b" : "bi") : recta ? "p" : undefined });
      }
      case "mn": return this.r(t, { sty: variante?.includes("bold") ? "b" : "p" });
      case "mo": return this.r(t, { sty: "p" });
      case "mtext": case "ms": return this.r(t, { nor: true, b: !!variante?.includes("bold") });
      case "mspace": return this.espacio(e.getAttribute("width"));
      case "msub": return `<m:sSub><m:e>${this.arg(e, 0)}</m:e><m:sub>${this.arg(e, 1)}</m:sub></m:sSub>`;
      case "msup": return `<m:sSup><m:e>${this.arg(e, 0)}</m:e><m:sup>${this.arg(e, 1)}</m:sup></m:sSup>`;
      case "msubsup": return `<m:sSubSup><m:e>${this.arg(e, 0)}</m:e><m:sub>${this.arg(e, 1)}</m:sub><m:sup>${this.arg(e, 2)}</m:sup></m:sSubSup>`;
      case "mfrac": {
        const sin = /^0(\.0*)?(px|em|pt)?$/.test(e.getAttribute("linethickness") ?? "");
        return `<m:f>${sin ? '<m:fPr><m:type m:val="noBar"/></m:fPr>' : ""}<m:num>${this.arg(e, 0)}</m:num><m:den>${this.arg(e, 1)}</m:den></m:f>`;
      }
      case "msqrt": return `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${this.fila(e)}</m:e></m:rad>`;
      case "mroot": return `<m:rad><m:deg>${this.arg(e, 1)}</m:deg><m:e>${this.arg(e, 0)}</m:e></m:rad>`;
      case "mover": {
        const marca = e.children[1]?.textContent ?? "";
        if (e.getAttribute("accent") === "true" && [...marca].length === 1) return `<m:acc><m:accPr><m:chr m:val="${esc(marca)}"/></m:accPr><m:e>${this.arg(e, 0)}</m:e></m:acc>`;
        return `<m:limUpp><m:e>${this.arg(e, 0)}</m:e><m:lim>${this.arg(e, 1)}</m:lim></m:limUpp>`;
      }
      case "munder": return `<m:limLow><m:e>${this.arg(e, 0)}</m:e><m:lim>${this.arg(e, 1)}</m:lim></m:limLow>`;
      case "munderover": {
        const base = e.children[0]?.textContent ?? "";
        if (/^[∑∏∐∫∬∭∮⋃⋂]$/.test(base)) return `<m:nary><m:naryPr><m:chr m:val="${esc(base)}"/></m:naryPr><m:sub>${this.arg(e, 1)}</m:sub><m:sup>${this.arg(e, 2)}</m:sup><m:e/></m:nary>`;
        return `<m:limUpp><m:e><m:limLow><m:e>${this.arg(e, 0)}</m:e><m:lim>${this.arg(e, 1)}</m:lim></m:limLow></m:e><m:lim>${this.arg(e, 2)}</m:lim></m:limUpp>`;
      }
      case "mtable": {
        const filas = [...e.children].filter((f) => f.localName === "mtr" || f.localName === "mlabeledtr");
        const n = Math.max(1, ...filas.map((f) => f.children.length));
        const al = (e.getAttribute("columnalign") ?? "center").split(/\s+/);
        const jc = (k: number) => ({ left: "left", right: "right" } as Record<string, string>)[al[Math.min(k, al.length - 1)]] ?? "center";
        const cols = Array.from({ length: n }, (_, k) => `<m:mc><m:mcPr><m:count m:val="1"/><m:mcJc m:val="${jc(k)}"/></m:mcPr></m:mc>`).join("");
        const cuerpo = filas.map((f) => `<m:mr>${Array.from({ length: n }, (_, k) => `<m:e>${f.children[k] ? this.fila(f.children[k]) : ""}</m:e>`).join("")}</m:mr>`).join("");
        return `<m:m><m:mPr><m:mcs>${cols}</m:mcs></m:mPr>${cuerpo}</m:m>`;
      }
      case "mtd": case "mtr": return this.fila(e);
      default: return this.hijos(e);
    }
  }
}

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
  + 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** Campo de Word (PAGE, NUMPAGES) en la letra del pie. */
const campo = (c: string, rpr: string) => `<w:r>${rpr}<w:fldChar w:fldCharType="begin"/></w:r><w:r>${rpr}<w:instrText xml:space="preserve"> ${c} </w:instrText></w:r>`
  + `<w:r>${rpr}<w:fldChar w:fldCharType="separate"/></w:r><w:r>${rpr}<w:t>1</w:t></w:r><w:r>${rpr}<w:fldChar w:fldCharType="end"/></w:r>`;

/** Partes del .docx de la hoja (rutas del zip → contenido). */
export async function memoriaWord(hoja: HTMLElement, papel: Papel, titulo: string): Promise<Record<string, string | Uint8Array>> {
  // Copia sin zoom, fuera de la vista: se mide en px de la hoja
  const copia = hoja.cloneNode(true) as HTMLElement;
  copia.style.removeProperty("zoom");
  Object.assign(copia.style, { position: "fixed", left: "-40000px", top: "0px", margin: "0px" });
  document.body.appendChild(copia);
  try {
    await document.fonts.ready;
    const r = copia.getBoundingClientRect(), c = getComputedStyle(copia);
    const [a, b] = PAPEL_MM[papel.papel];
    const anchoPapel = papel.horizontal ? b : a, altoPapel = papel.horizontal ? a : b;
    const s = (anchoPapel / 25.4) * 96 / r.width;
    const cv = new Conversor(copia, s);
    await cv.rasterizar();
    const m: Marco = { izq: r.left + px(c.paddingLeft), der: r.right - px(c.paddingRight), y: r.top + px(c.paddingTop), xml: [], previo: null };
    cv.bloques(copia, m);
    if (m.previo !== "p") m.xml.push("<w:p/>");
    const mi = cv.tw(px(c.paddingLeft)), md = cv.tw(px(c.paddingRight)), ms = cv.tw(px(c.paddingTop)), mf = cv.tw(px(c.paddingBottom));
    const twPapel = (mm: number) => Math.round((mm / 25.4) * 1440);
    const sect = `<w:sectPr><w:footerReference w:type="default" r:id="rIdPie"/><w:pgSz w:w="${twPapel(anchoPapel)}" w:h="${twPapel(altoPapel)}"${papel.horizontal ? ' w:orient="landscape"' : ""}/>`
      + `<w:pgMar w:top="${ms}" w:right="${md}" w:bottom="${mf}" w:left="${mi}" w:header="0" w:footer="${Math.round(mf * 0.4)}" w:gutter="0"/></w:sectPr>`;
    const rpPie = `<w:rPr><w:color w:val="6B7280"/><w:sz w:val="15"/><w:szCs w:val="15"/></w:rPr>`;
    const relsImg = cv.imagenes.map((x, i) => `<Relationship Id="rIdFig${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${x.ruta}"/>`).join("");
    const partes: Record<string, string | Uint8Array> = {
      "[Content_Types].xml": `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`
        + `<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>`
        + `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>`
        + `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>`
        + `<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>`
        + `<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>`
        + `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>`
        + `<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`,
      "_rels/.rels": `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
        + `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>`
        + `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>`
        + `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`,
      "docProps/core.xml": `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">`
        + `<dc:title>${esc(titulo)}</dc:title></cp:coreProperties>`,
      "docProps/app.xml": `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>STRUCTURAL DESIGN</Application></Properties>`,
      "word/_rels/document.xml.rels": `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
        + `<Relationship Id="rIdEstilos" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
        + `<Relationship Id="rIdAjustes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>`
        + `<Relationship Id="rIdPie" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>${relsImg}</Relationships>`,
      "word/styles.xml": `${XML}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${cv.fuente}" w:hAnsi="${cv.fuente}" w:eastAsia="${cv.fuente}" w:cs="${cv.fuente}"/>`
        + `<w:kern w:val="2"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="es-PE"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
        + `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>`
        + `<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/>`
        + `<w:left w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>`,
      "word/settings.xml": `${XML}<w:settings ${NS}><w:defaultTabStop w:val="708"/><w:characterSpacingControl w:val="doNotCompress"/>`
        + `<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat>`
        + `<m:mathPr><m:mathFont m:val="${FUENTE_MATE}"/><m:dispDef/><m:lMargin m:val="0"/><m:rMargin m:val="0"/><m:defJc m:val="centerGroup"/><m:wrapIndent m:val="1440"/>`
        + `<m:intLim m:val="subSup"/><m:naryLim m:val="undOvr"/></m:mathPr></w:settings>`,
      "word/footer1.xml": `${XML}<w:ftr ${NS}><w:p><w:pPr><w:jc w:val="center"/></w:pPr>${campo("PAGE", rpPie)}<w:r>${rpPie}<w:t xml:space="preserve"> / </w:t></w:r>${campo("NUMPAGES", rpPie)}</w:p></w:ftr>`,
      "word/document.xml": `${XML}<w:document ${NS}><w:body>${m.xml.join("")}${sect}</w:body></w:document>`,
    };
    for (const x of cv.imagenes) partes[`word/${x.ruta}`] = x.datos;
    return partes;
  } finally {
    copia.remove();
  }
}
