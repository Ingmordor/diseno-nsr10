// Proceso principal de Electron: ventana sin marco (barra de título propia) y puente con Python (motor).
const { app, BrowserWindow, dialog, ipcMain } = require("electron");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const readline = require("readline");
const { registrarMemorias } = require("./memoria.cjs");
const { registrarActualizaciones } = require("./actualizacion.cjs");

// Instalado: el motor y su Python portátil van en resources/backend
// (scripts/empaquetar.py); en desarrollo, el Python del sistema y la carpeta del proyecto.
const RAIZ_PROYECTO = app.isPackaged ? path.join(process.resourcesPath, "backend") : path.resolve(__dirname, "..", "..");
// En desarrollo, el entorno del proyecto (.venv, lo crea Preparar-entorno.bat) si existe; si no, el Python del sistema
const VENV = path.join(RAIZ_PROYECTO, ".venv", "Scripts", "python.exe");
const PYTHON = process.env.STRUCTURAL_BEAM_PYTHON
  || (app.isPackaged ? path.join(RAIZ_PROYECTO, "python", "python.exe") : fs.existsSync(VENV) ? VENV : "python");
const TIMEOUT_MS = 180000;
const TIMEOUT_CARGA_MS = 600000;   // cargar_modelo (análisis de las copias en ETABS) y disenar_columnas (todo el edificio)
const TIMEOUT_ARRANQUE_MS = 120000; // hasta que Python avise «listo»
// Sin plazo: los que cambian el modelo del motor (si la app dejara de esperarlos, el motor quedaría con otro modelo que la
// app) y los envíos a AutoCAD (esperan el clic del usuario en el punto de inserción)
const SIN_PLAZO = new Set(["cargar_modelo", "restaurar_modelo", "cimentacion_importar_etabs", "restaurar_modelo_cimentacion"]);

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
      for (const { reject, timer, terminar: fin } of this.pendientes.values()) { clearTimeout(timer); reject(err); fin(); }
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
    p.terminar();
    if (msg.error) p.reject(Object.assign(new Error(msg.error.mensaje), { tipo: msg.error.tipo, traza: msg.error.traza }));
    else p.resolve(msg.result);
  }

  /** Python atiende una petición a la vez: se envían en orden y el plazo de cada una corre desde que empieza, no desde
   *  que se encoló. Si una vence, la app recibe el error pero la siguiente no se envía hasta que Python termine la vencida
   *  (sigue trabajando): así no vencen en cadena ni se mezclan. */
  llamar(method, params) {
    const turno = (this.cola || Promise.resolve()).then(() => this.enviar(method, params));
    this.cola = turno.then((t) => t.fin, () => undefined);
    return turno.then((t) => t.respuesta);
  }

  async enviar(method, params) {
    if (!this.proc) this.iniciar();
    await this.listo;
    if (!this.proc) throw new Error("El motor Python no está en ejecución; vuelva a intentar.");
    const id = this.siguienteId++;
    let terminar = () => {};
    const fin = new Promise((r) => { terminar = r; });
    const respuesta = new Promise((resolve, reject) => {
      const plazo = method.startsWith("enviar_autocad") || SIN_PLAZO.has(method) ? null
        : method === "disenar_columnas" || method === "disenar_todo" ? TIMEOUT_CARGA_MS : TIMEOUT_MS;
      // Al vencer solo se avisa: la petición sigue registrada hasta que Python responda (entonces termina su turno)
      const timer = plazo === null ? null : setTimeout(() => {
        reject(new Error(`Tiempo de espera agotado en '${method}': el motor sigue trabajando y la siguiente acción espera a que termine.`));
      }, plazo);
      this.pendientes.set(id, { resolve, reject, timer, terminar });
      this.proc.stdin.write(JSON.stringify({ id, method, params: params || {} }) + "\n");
    });
    respuesta.catch(() => {});      // el error lo recibe quien llame
    return { respuesta, fin };
  }

  detener() {
    if (this.proc) this.proc.kill();
  }
}

let motor = null;

// Escala de la interfaz, como SISMO E.030 (menús de 12.5 px): todo crece por igual; las alturas de las barras están en
// index.css (--sb-alto-*). Volver al tamaño anterior: 1
const ZOOM_INTERFAZ = 1.136;

function crearVentana() {
  const win = new BrowserWindow({
    width: 1600, height: 950, minWidth: 1100, minHeight: 700, frame: false, backgroundColor: "#ffffff",
    title: "STRUCTURAL DESIGN",
    icon: path.join(__dirname, "..", "scripts", "icono.ico"),
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, zoomFactor: ZOOM_INTERFAZ },
  });
  // Cambios sin guardar: el renderer detiene el cierre y aquí se pregunta (salir o seguir en la app)
  win.webContents.on("will-prevent-unload", (ev) => {
    const r = dialog.showMessageBoxSync(win, { type: "question", buttons: ["Salir sin guardar", "Cancelar"], defaultId: 1, cancelId: 1,
      title: "Cambios sin guardar", message: "Hay cambios sin guardar en este proyecto. ¿Salir y perderlos?" });
    if (r === 0) ev.preventDefault();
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
  // Un rechazo por ipcMain.handle llega al renderer solo con el mensaje (y con el prefijo «Error invoking remote
  // method…»): el error viaja como dato, con su tipo y la traza de Python, y backend.ts lo vuelve a lanzar
  ipcMain.handle("backend:call", async (_e, method, params) => {
    try {
      return await motor.llamar(method, params);
    } catch (e) {
      return { __errorMotor: { tipo: e?.tipo || e?.name || "Error", mensaje: e?.message || String(e), traza: e?.traza || "" } };
    }
  });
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
  // Ruta de un archivo que lee el motor (plano de AutoCAD): solo se elige, no se lee aquí
  ipcMain.handle("archivo:elegir", async (e, filtro) => {
    const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
      properties: ["openFile"], filters: [{ name: filtro.nombre, extensions: filtro.extensiones }],
    });
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  });
  ipcMain.handle("archivo:escribir", async (_e, ruta, contenido) => {
    if (!/\.sdproj$/i.test(ruta)) throw new Error("Solo se escriben archivos de proyecto (.sdproj).");
    await fs.promises.writeFile(ruta, contenido, "utf8");
    return ruta;
  });
  registrarMemorias();
  registrarActualizaciones(() => motor?.detener());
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
