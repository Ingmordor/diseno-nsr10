// Descarga de las memorias de cálculo, como una descarga de Chrome: un clic, el archivo va a la carpeta Descargas con un
// nombre corto y, si ya existe, con sufijo « (1)», « (2)»… sin preguntar ni sobrescribir.
//  · PDF: la hoja de la vista previa se imprime con el mismo Chromium en una ventana oculta, al mismo ancho (700 px) y
//    escalada al ancho del papel, así que el texto corta en las mismas palabras y las figuras y tablas salen iguales.
//    Los márgenes del papel son los de la hoja (su relleno) y las tablas, figuras y ecuaciones no se parten.
//  · Word: el .docx lo arma la interfaz (lib/memoriaWord.ts); aquí solo se empaqueta (zip) y se guarda.
const { app, BrowserWindow, ipcMain, shell } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");

/** Papel en pulgadas (ancho × alto, vertical). */
const PAPEL = { A4: [210 / 25.4, 297 / 25.4], A3: [297 / 25.4, 420 / 25.4] };

/** Reglas de la hoja impresa: sin el zoom ni la sombra del visor; nada de lo que se lee junto se parte entre páginas. */
const CSS_PAPEL = `
html, body { margin: 0 !important; padding: 0 !important; height: auto !important; overflow: visible !important; background: #fff !important; }
body { user-select: text; }
.sb-imprimible { zoom: 1 !important; margin: 0 !important; box-shadow: none !important; }
.sb-imprimible table, .sb-imprimible tr, .sb-imprimible figure, .sb-imprimible svg, .sb-imprimible .katex-display,
.sb-imprimible .sb-bloque { break-inside: avoid; }
.sb-imprimible h1, .sb-imprimible h2, .sb-imprimible h3 { break-after: avoid; }
.sb-imprimible .sb-pie { break-before: avoid; }
`;

/** Número de página al pie, en la letra de la hoja (font-serif de tailwind.config.js). */
const PIE_PAGINA = `<div style="width:100%;text-align:center;font-family:'Latin Modern Roman','CMU Serif',Cambria,Georgia,serif;font-size:7.5pt;color:#6b7280">
<span class="pageNumber"></span> / <span class="totalPages"></span></div>`;

const carpetaDescargas = () => process.env.STRUCTURAL_DESCARGAS || app.getPath("downloads");

/** Nombre válido en Windows: sin \ / : * ? " < > | ni puntos o espacios al final. */
const nombreValido = (n) => String(n).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").replace(/[\s.]+$/, "").trim() || "Memoria de cálculo";

/** Escribe en Descargas «nombre.ext» o, si ya existe, «nombre (1).ext», «nombre (2).ext»…; nunca sobrescribe. */
async function guardarEnDescargas(nombre, ext, datos) {
  const base = nombreValido(nombre);
  for (let i = 0; i < 1000; i++) {
    const ruta = path.join(carpetaDescargas(), `${base}${i ? ` (${i})` : ""}.${ext}`);
    let fh;
    try { fh = await fs.promises.open(ruta, "wx"); } catch (e) { if (e.code === "EEXIST") continue; throw e; }
    try { await fh.writeFile(datos); } finally { await fh.close(); }
    return ruta;
  }
  throw new Error(`Hay demasiados archivos «${base}» en Descargas.`);
}

/** PDF de la hoja: `html` es el documento con la hoja y las hojas de estilo de la app. */
async function pdfDeHoja(html, { papel = "A4", horizontal = false } = {}) {
  const tmp = path.join(os.tmpdir(), `structural-memoria-${process.pid}-${Date.now()}.html`);
  await fs.promises.writeFile(tmp, html.replace("</head>", `<style>${CSS_PAPEL}</style></head>`), "utf8");
  const win = new BrowserWindow({ show: false, width: 1200, height: 1600, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  try {
    await win.loadFile(tmp);
    // Ancho y relleno de la hoja (px); el relleno de arriba y abajo pasa a ser el margen de cada página. Si algo sobresale
    // de la hoja, el ancho es el de todo el contenido: Chromium no lo corta ni lo corre al imprimir
    const { ancho, margen } = await win.webContents.executeJavaScript(`(async () => {
      await document.fonts.ready;
      const h = document.querySelector(".sb-imprimible"), cs = getComputedStyle(h);
      const r = { ancho: Math.max(h.offsetWidth, h.scrollWidth), margen: parseFloat(cs.paddingTop) || 0 };
      h.style.paddingTop = h.style.paddingBottom = "0px";
      await document.fonts.ready;
      return r;
    })()`);
    const [w, h] = PAPEL[papel] ?? PAPEL.A4;
    const escala = Math.min(2, Math.max(0.1, ((horizontal ? h : w) * 96) / ancho));
    const m = (margen * escala) / 96;
    return await win.webContents.printToPDF({
      pageSize: papel, landscape: horizontal, scale: escala, printBackground: true,
      margins: { top: m, bottom: m, left: 0, right: 0 },
      displayHeaderFooter: true, headerTemplate: "<span></span>", footerTemplate: PIE_PAGINA,
    });
  } finally {
    win.destroy();
    fs.promises.unlink(tmp).catch(() => {});
  }
}

// ---- zip del .docx (deflate de Node) ----
const TABLA_CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = TABLA_CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

/** Zip con las partes dadas ({ "word/document.xml": texto o bytes }), en ese orden. */
function zip(partes) {
  const locales = [], centrales = [];
  let off = 0;
  for (const [nombre, contenido] of Object.entries(partes)) {
    const n = Buffer.from(nombre, "utf8"), datos = Buffer.from(contenido);
    const comp = zlib.deflateRawSync(datos), crc = crc32(datos);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(0x0800, 6); l.writeUInt16LE(8, 8);
    l.writeUInt16LE(0, 10); l.writeUInt16LE(0x21, 12); l.writeUInt32LE(crc, 14); l.writeUInt32LE(comp.length, 18);
    l.writeUInt32LE(datos.length, 22); l.writeUInt16LE(n.length, 26); l.writeUInt16LE(0, 28);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(8, 10); c.writeUInt16LE(0, 12); c.writeUInt16LE(0x21, 14); c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(datos.length, 24); c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(off, 42);
    locales.push(l, n, comp);
    centrales.push(c, n);
    off += 30 + n.length + comp.length;
  }
  const tam = centrales.reduce((s, b) => s + b.length, 0), k = Object.keys(partes).length;
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(k, 8); fin.writeUInt16LE(k, 10); fin.writeUInt32LE(tam, 12); fin.writeUInt32LE(off, 16);
  return Buffer.concat([...locales, ...centrales, fin]);
}

/** Canales de las memorias. Responden { ruta } o { error } (el mensaje llega limpio a la barra de la memoria). */
function registrarMemorias() {
  const responder = (f) => async (...a) => { try { return { ruta: await f(...a) }; } catch (e) { return { error: e?.message || String(e) }; } };
  ipcMain.handle("memoria:pdf", responder(async (_e, nombre, html, formato) => guardarEnDescargas(nombre, "pdf", await pdfDeHoja(html, formato))));
  ipcMain.handle("memoria:docx", responder(async (_e, nombre, partes) => guardarEnDescargas(nombre, "docx", zip(partes))));
  // Abre una memoria recién descargada (solo archivos .pdf o .docx de Descargas)
  ipcMain.handle("memoria:abrir", async (_e, ruta) => {
    const r = path.resolve(String(ruta));
    if (path.dirname(r) !== path.resolve(carpetaDescargas()) || !/\.(pdf|docx)$/i.test(r)) return "Ruta no permitida.";
    return shell.openPath(r);
  });
}

module.exports = { registrarMemorias, pdfDeHoja, zip };
