// Puente seguro (contextIsolation) entre la interfaz React y el proceso principal.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("structuralBeam", {
  isElectron: true,
  call: (method, params) => ipcRenderer.invoke("backend:call", method, params),
  guardarArchivo: (nombre, contenido, filtro) => ipcRenderer.invoke("archivo:guardar", nombre, contenido, filtro),
  abrirArchivo: (filtro) => ipcRenderer.invoke("archivo:abrir", filtro),
  escribirArchivo: (ruta, contenido) => ipcRenderer.invoke("archivo:escribir", ruta, contenido),
  alProgreso: (cb) => ipcRenderer.on("backend:progreso", (_e, m) => cb(m)),
  window: {
    minimize: () => ipcRenderer.send("window:minimize"),
    toggleMaximize: () => ipcRenderer.send("window:toggleMaximize"),
    close: () => ipcRenderer.send("window:close"),
  },
});
