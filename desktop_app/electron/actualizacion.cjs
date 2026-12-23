// Actualización automática (solo en la versión instalada): al abrir, el programa busca en las Releases de GitHub
// (package.json › build.publish) una versión más nueva. Si la hay, pregunta antes de descargarla; la descarga se ve en
// la barra de tareas y, al terminar, se instala al reiniciar o al cerrar el programa. Sin internet o sin Release no se
// muestra nada: solo queda anotado en «actualizaciones.log», en la carpeta de datos del programa.
const { app, BrowserWindow, dialog, ipcMain } = require("electron");
const fs = require("fs");
const path = require("path");

const ESPERA_INICIAL_MS = 8000;   // deja arrancar el motor y la ventana antes de consultar GitHub

let autoUpdater = null;
let manual = false;       // la búsqueda la pidió el usuario (Ayuda › Buscar actualizaciones): responder siempre
let descargando = false;
let antesDeInstalar = () => undefined;

function anotar(nivel, ...partes) {
  try {
    const linea = `${new Date().toISOString()} [${nivel}] ${partes.map(String).join(" ")}\n`;
    fs.appendFileSync(path.join(app.getPath("userData"), "actualizaciones.log"), linea, "utf8");
  } catch { /* sin carpeta de datos: no se anota */ }
}

const ventana = () => BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null;

async function preguntar(opciones) {
  const w = ventana();
  const r = w ? await dialog.showMessageBox(w, opciones) : await dialog.showMessageBox(opciones);
  return r.response;
}

function configurar() {
  ({ autoUpdater } = require("electron-updater"));
  autoUpdater.autoDownload = false;            // se pregunta antes de bajar 140 MB
  autoUpdater.autoInstallOnAppQuit = true;     // «Después»: se instala al cerrar el programa
  autoUpdater.disableWebInstaller = true;      // instalador completo (NSIS), no el web
  autoUpdater.logger = { info: (m) => anotar("info", m), warn: (m) => anotar("aviso", m), error: (m) => anotar("error", m), debug: () => undefined };

  autoUpdater.on("update-available", async (info) => {
    manual = false;
    const r = await preguntar({
      type: "info", buttons: ["Descargar", "Ahora no"], defaultId: 0, cancelId: 1, noLink: true,
      title: "Actualización disponible",
      message: `Hay una versión nueva de STRUCTURAL DESIGN: ${info.version}`,
      detail: `Tienes la ${app.getVersion()}. La descarga sigue mientras trabajas y se instala al reiniciar el programa.`,
    });
    if (r !== 0) return;
    descargando = true;
    autoUpdater.downloadUpdate().catch((e) => { descargando = false; anotar("error", e?.message ?? e); });
  });

  autoUpdater.on("update-not-available", () => {
    if (manual) void preguntar({ type: "info", buttons: ["OK"], title: "Actualizaciones", message: `Tienes la última versión (${app.getVersion()}).` });
    manual = false;
  });

  autoUpdater.on("download-progress", (p) => ventana()?.setProgressBar(Math.max(0.01, (p.percent ?? 0) / 100)));

  autoUpdater.on("update-downloaded", async (info) => {
    descargando = false;
    ventana()?.setProgressBar(-1);
    const r = await preguntar({
      type: "info", buttons: ["Reiniciar ahora", "Al cerrar el programa"], defaultId: 0, cancelId: 1, noLink: true,
      title: "Actualización lista",
      message: `La versión ${info.version} está lista para instalarse.`,
      detail: "Guarda tu proyecto antes de reiniciar.",
    });
    if (r === 0) {
      antesDeInstalar();
      autoUpdater.quitAndInstall(true, true);   // instalación silenciosa y vuelve a abrir el programa
    }
  });

  autoUpdater.on("error", (e) => {
    descargando = false;
    ventana()?.setProgressBar(-1);
    anotar("error", e?.message ?? e);
    if (manual) void preguntar({ type: "warning", buttons: ["OK"], title: "Actualizaciones", message: "No se pudo consultar si hay una versión nueva.", detail: "Revisa tu conexión a internet e inténtalo otra vez." });
    manual = false;
  });
}

function buscar(pedidoPorUsuario) {
  if (descargando) return;
  manual = pedidoPorUsuario;
  autoUpdater.checkForUpdates().catch((e) => anotar("error", e?.message ?? e));
}

/** Activa la búsqueda al abrir y el pedido manual. `alInstalar` detiene el motor antes de cerrar para instalar. */
function registrarActualizaciones(alInstalar) {
  antesDeInstalar = alInstalar;
  ipcMain.handle("app:buscarActualizacion", async () => {
    if (!app.isPackaged) return "Las actualizaciones solo se buscan en la versión instalada.";
    if (!autoUpdater) return "No se pudo iniciar la búsqueda de actualizaciones.";
    buscar(true);
    return null;
  });
  ipcMain.handle("app:version", () => app.getVersion());
  if (!app.isPackaged) return;
  try {
    configurar();
  } catch (e) {
    anotar("error", "electron-updater no disponible:", e?.message ?? e);
    return;
  }
  setTimeout(() => buscar(false), ESPERA_INICIAL_MS);
}

module.exports = { registrarActualizaciones };
