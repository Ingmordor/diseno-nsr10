// Descarga de una memoria de cálculo directo a la carpeta Descargas, como en Chrome: un clic, nombre corto
// («Memoria de cálculo - Zapata Z-1.pdf») y sufijo « (1)» si ya existe (electron/memoria.cjs). El PDF es la misma hoja
// de la vista previa impresa por Chromium; el Word se arma desde esa hoja (lib/memoriaWord.ts).
import { memoriaWord } from "./memoriaWord";

/** Papel de la memoria: A4 vertical salvo la de los muros de albañilería de un piso (A3 horizontal). */
export interface Papel { papel: "A4" | "A3"; horizontal: boolean }
export const A4_VERTICAL: Papel = { papel: "A4", horizontal: false };
export const A3_HORIZONTAL: Papel = { papel: "A3", horizontal: true };

const html = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Documento con solo la hoja (sin el zoom ni la sombra del visor) y las hojas de estilo de la app con rutas absolutas,
 *  para abrirlo desde otra carpeta en la ventana oculta que imprime. */
export function documentoHoja(hoja: HTMLElement, titulo: string): string {
  const raiz = location.protocol.startsWith("http") ? location.origin : "";
  const estilos = [...document.querySelectorAll<HTMLLinkElement | HTMLStyleElement>('link[rel="stylesheet"], style')].map((n) =>
    n instanceof HTMLLinkElement ? `<link rel="stylesheet" href="${n.href}">`
      : `<style>${(n.textContent ?? "").replace(/url\((['"]?)\/(?!\/)/g, `url($1${raiz}/`)}</style>`).join("\n");
  const c = hoja.cloneNode(true) as HTMLElement;
  c.style.removeProperty("zoom");
  c.classList.remove("shadow-md");
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${html(titulo)}</title>\n${estilos}\n</head><body>${c.outerHTML}</body></html>`;
}

export type FormatoDescarga = "pdf" | "docx";

/** Descarga la hoja como PDF o Word con el nombre «Memoria de cálculo - {nombre}». */
export async function descargarMemoria(formato: FormatoDescarga, hoja: HTMLElement, nombre: string, papel: Papel): Promise<{ ruta?: string; error?: string }> {
  const p = window.structuralBeam;
  const archivo = `Memoria de cálculo - ${nombre}`;
  if (!p?.descargarPdf || !p.descargarDocx) return { error: "La descarga solo está disponible en la app de escritorio." };
  if (formato === "pdf") return p.descargarPdf(archivo, documentoHoja(hoja, archivo), papel);
  return p.descargarDocx(archivo, await memoriaWord(hoja, papel, archivo));
}

/** Abre un archivo recién descargado con su programa (visor de PDF, Word). */
export function abrirDescarga(ruta: string): void {
  void window.structuralBeam?.abrirDescarga?.(ruta);
}
