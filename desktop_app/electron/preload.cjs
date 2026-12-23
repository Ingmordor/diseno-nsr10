// Puente seguro (contextIsolation) entre la interfaz React y el proceso principal.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("structuralBeam", {
  isElectron: true,
  call: (method, params) => ipcRenderer.invoke("backend:call", method, params),
  guardarArchivo: (nombre, contenido, filtro) => ipcRenderer.invoke("archivo:guardar", nombre, contenido, filtro),
  abrirArchivo: (filtro) => ipcRenderer.invoke("archivo:abrir", filtro),
  elegirArchivo: (filtro) => ipcRenderer.invoke("archivo:elegir", filtro),
  escribirArchivo: (ruta, contenido) => ipcRenderer.invoke("archivo:escribir", ruta, contenido),
  // Memorias de cálculo: PDF o Word directo a Descargas → { ruta } o { error }
  descargarPdf: (nombre, html, formato) => ipcRenderer.invoke("memoria:pdf", nombre, html, formato),
  descargarDocx: (nombre, partes) => ipcRenderer.invoke("memoria:docx", nombre, partes),
  abrirDescarga: (ruta) => ipcRenderer.invoke("memoria:abrir", ruta),
  // Ayuda › Buscar actualizaciones (electron/actualizacion.cjs): null si la búsqueda empezó, o el motivo si no
  buscarActualizacion: () => ipcRenderer.invoke("app:buscarActualizacion"),
  alProgreso: (cb) => ipcRenderer.on("backend:progreso", (_e, m) => cb(m)),
  window: {
    minimize: () => ipcRenderer.send("window:minimize"),
    toggleMaximize: () => ipcRenderer.send("window:toggleMaximize"),
    close: () => ipcRenderer.send("window:close"),
  },
});
