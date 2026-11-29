// Proceso principal de Electron: ventana sin marco (barra de título propia) y puente con Python (motor).
const { app, BrowserWindow, dialog, ipcMain } = require("electron");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const readline = require("readline");

const RAIZ_PROYECTO = path.resolve(__dirname, "..", "..");      // carpeta que contiene motor/
const PYTHON = process.env.STRUCTURAL_BEAM_PYTHON || "python";
const TIMEOUT_MS = 180000;
const TIMEOUT_CARGA_MS = 600000;   // cargar_modelo (análisis de las copias en ETABS) y disenar_columnas (todo el edificio)
const TIMEOUT_ARRANQUE_MS = 120000; // hasta que Python avise «listo»

/** Proceso Python persistente que atiende peticiones JSON por línea (motor.ipc_server). */
class MotorPython {
  constructor() {
    this.siguienteId = 1;
    this.pendientes = new Map();
    this.listo = null;
    this.iniciar();
  }

  iniciar() {
    const proc = spawn(PYTHON, ["-m", "motor.ipc_server"], {
      cwd: RAIZ_PROYECTO, env: { ...process.env, PYTHONIOENCODING: "utf-8" }, windowsHide: true,
    });
    this.proc = proc;
    this.stderrReciente = "";
    // El arranque termina con el evento «listo»; si Python falla antes (falta una librería, error de importación)
    // o no responde, la promesa se rechaza para que ninguna llamada quede esperando para siempre.
    let arrancado = false;
    this.listo = new Promise((resolve, reject) => {
      const tiempo = setTimeout(() => {
        reject(new Error(`El motor Python no respondió en ${TIMEOUT_ARRANQUE_MS / 1000} s.${this.detalleStderr()}`));
        proc.kill();
      }, TIMEOUT_ARRANQUE_MS);
      this.resolverListo = (msg) => { arrancado = true; clearTimeout(tiempo); resolve(msg); };
      this.rechazarListo = (err) => { clearTimeout(tiempo); reject(err); };
    });
    this.listo.catch(() => {});    // el error lo recibe quien llame; evita el aviso de promesa rechazada sin manejar
    readline.createInterface({ input: proc.stdout }).on("line", (linea) => this.recibir(linea));
    proc.stderr.on("data", (d) => {
      process.stderr.write(`[python] ${d}`);
      this.stderrReciente = (this.stderrReciente + d).slice(-2000);
    });
    const terminar = (err) => {
      if (this.proc === proc) this.proc = null;     // la siguiente llamada vuelve a lanzar Python
      if (!arrancado) this.rechazarListo(err);
      for (const { reject, timer } of this.pendientes.values()) { clearTimeout(timer); reject(err); }
      this.pendientes.clear();
    };
    proc.once("error", (err) => terminar(new Error(`No se pudo iniciar Python (${PYTHON}): ${err.message}`)));
    proc.on("exit", (code) => terminar(new Error(
      `El motor Python terminó${arrancado ? "" : " al iniciar"} (código ${code}).${this.detalleStderr()}`)));
  }

  /** Últimas líneas de stderr de Python, para que el mensaje de error diga la causa (p. ej. ModuleNotFoundError). */
  detalleStderr() {
    const lineas = this.stderrReciente.trim().split(/\r?\n/).filter(Boolean).slice(-3);
    return lineas.length ? `\n${lineas.join("\n")}` : "";
  }

  recibir(linea) {
    let msg;
    try { msg = JSON.parse(linea); } catch { return; }
    if (msg.evento === "listo") { this.resolverListo(msg); return; }
    if (msg.evento === "progreso") { BrowserWindow.getAllWindows().forEach((w) => w.webContents.send("backend:progreso", msg)); return; }
    const p = this.pendientes.get(msg.id);
    if (!p) return;
    this.pendientes.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.error) p.reject(new Error(msg.error.mensaje)); else p.resolve(msg.result);
  }

  async llamar(method, params) {
    if (!this.proc) this.iniciar();
    await this.listo;
    if (!this.proc) throw new Error("El motor Python no está en ejecución; vuelva a intentar.");
    const id = this.siguienteId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendientes.delete(id);
        reject(new Error(`Tiempo de espera agotado en '${method}'.`));
      }, method === "cargar_modelo" || method === "disenar_columnas" || method === "disenar_todo" ? TIMEOUT_CARGA_MS : TIMEOUT_MS);
      this.pendientes.set(id, { resolve, reject, timer });
      this.proc.stdin.write(JSON.stringify({ id, method, params: params || {} }) + "\n");
    });
  }

  detener() {
    if (this.proc) this.proc.kill();
  }
}

let motor = null;

function crearVentana() {
  const win = new BrowserWindow({
    width: 1600, height: 950, minWidth: 1100, minHeight: 700, frame: false, backgroundColor: "#ffffff",
    title: "STRUCTURAL DESIGN",
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false },
  });
  if (process.env.VITE_DEV_SERVER_URL) win.loadURL(process.env.VITE_DEV_SERVER_URL);
  else win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
}

/** Autoprueba sin ventana: STRUCTURAL_BEAM_SELFTEST=1 electron . */
async function autoprueba() {
  try {
    const ping = await motor.llamar("ping");
    const ed = await motor.llamar("cargar_modelo", { fuente: "demo" });
    const t0 = Date.now();
    const pl = await motor.llamar("disenar_viga", { id_viga: "T1-B" });
    const todo = await motor.llamar("disenar_todo", {});
    console.log(JSON.stringify({
      ok: true, python: ping.python, porticos: ed.vigas.length, viga: pl.viga.nombre,
      aprobado: pl.resumen_diseno.aprobado, ms_viga: Date.now() - t0,
      aprobados: todo.filter((r) => r.aprobado).length, total: todo.length,
    }));
  } catch (err) {
    console.log(JSON.stringify({ ok: false, error: String(err) }));
    process.exitCode = 1;
  }
  motor.detener();
  app.quit();
}

app.whenReady().then(() => {
  motor = new MotorPython();
  if (process.env.STRUCTURAL_BEAM_SELFTEST) { void autoprueba(); return; }
  ipcMain.handle("backend:call", (_e, method, params) => motor.llamar(method, params));
  // Exportaciones de texto (IFC): diálogo nativo «Guardar como»
  ipcMain.handle("archivo:guardar", async (e, nombre, contenido, filtro) => {
    const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), {
      defaultPath: nombre, filters: [{ name: filtro.nombre, extensions: filtro.extensiones }],
    });
    if (r.canceled || !r.filePath) return null;
    await fs.promises.writeFile(r.filePath, contenido, "utf8");
    return r.filePath;
  });
  // Proyecto: abrir con diálogo y guardar sobre el mismo archivo
  ipcMain.handle("archivo:abrir", async (e, filtro) => {
    const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
      properties: ["openFile"], filters: [{ name: filtro.nombre, extensions: filtro.extensiones }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    return { ruta: r.filePaths[0], contenido: await fs.promises.readFile(r.filePaths[0], "utf8") };
  });
  ipcMain.handle("archivo:escribir", async (_e, ruta, contenido) => {
    if (!/\.sdproj$/i.test(ruta)) throw new Error("Solo se escriben archivos de proyecto (.sdproj).");
    await fs.promises.writeFile(ruta, contenido, "utf8");
    return ruta;
  });
  ipcMain.on("window:minimize", (e) => BrowserWindow.fromWebContents(e.sender)?.minimize());
  ipcMain.on("window:toggleMaximize", (e) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (w) (w.isMaximized() ? w.unmaximize() : w.maximize());
  });
  ipcMain.on("window:close", (e) => BrowserWindow.fromWebContents(e.sender)?.close());
  crearVentana();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) crearVentana(); });
});

app.on("window-all-closed", () => {
  if (motor) motor.detener();
  if (process.platform !== "darwin") app.quit();
});
