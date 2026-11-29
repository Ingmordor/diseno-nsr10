// Abrir, guardar y crear secciones de placa dibujadas en la app (sin ETABS): pasa a «Diseño: Placas», crea o activa la
// sección y abre su ventana. Aparte de los stores para no crear un ciclo entre ellos.
import { backend } from "../api/backend";
import { useBeamStore } from "../store/useBeamStore";
import { esDibujada, useMuroStore } from "../store/useMuroStore";
import type { CargaMuro, OpcionesMuro, SeccionMuro } from "../types/muroDTO";
import { seccionesEjemplo } from "./seccionesEjemplo";

/** Archivo de una sección de placa (.placa.json): la sección con su armado, sus cargas y sus opciones de diseño. */
interface ArchivoSeccion { formato: "seccion-placa"; version: 1; seccion: SeccionMuro; cargas: CargaMuro[]; opciones: Partial<OpcionesMuro> }
const FILTRO = { nombre: "Sección de placa", extensiones: ["json"] };

const abrirVentana = () => {
  const b = useBeamStore.getState();
  if (b.modoDiseno !== "placas") b.setModoDiseno("placas");
  useBeamStore.setState({ muroAbierto: true, pestanaIzq: "muro" });
};

/** Sección nueva: un paño de partida, la herramienta de línea activa y la ventana del muro abierta. */
export async function abrirSeccionNueva(): Promise<void> {
  const b = useBeamStore.getState();
  if (b.modoDiseno !== "placas") b.setModoDiseno("placas");
  const id = await useMuroStore.getState().nuevaSeccion();
  if (id) abrirVentana();
}

/** Activa una sección dibujada ya existente (desde la lista de la barra del muro). */
export async function abrirSeccionDibujada(id: string): Promise<void> {
  abrirVentana();
  await useMuroStore.getState().seleccionar(id);
}

/** Las cuatro secciones de ejemplo (PL-01 a PL-04) con sus cargas; abre la primera y diseña si hay motor. */
export async function cargarSeccionesEjemplo(): Promise<void> {
  const ms = useMuroStore.getState();
  const ids: string[] = [];
  for (const { seccion, cargas } of seccionesEjemplo()) ids.push(await ms.agregarSeccionDibujada(seccion, cargas, { hm: 12 }, false));
  abrirVentana();
  if (ids[0]) await useMuroStore.getState().seleccionar(ids[0]);
  useBeamStore.getState().setMensaje(`Secciones de ejemplo: ${ids.map((i) => i.split("|")[1]).join(", ")} (cargas de ejemplo; se cambian en la pestaña Cargas).`);
}

/** Guarda la sección activa (con su armado, cargas y opciones) en un archivo .json. */
export async function guardarSeccion(): Promise<void> {
  const ms = useMuroStore.getState(), id = ms.muroActivo;
  const sec = id ? ms.secciones[id] : undefined;
  if (!id || !sec) return;
  const datos: ArchivoSeccion = { formato: "seccion-placa", version: 1, seccion: sec, cargas: ms.cargas[id] ?? [], opciones: ms.opciones[id] ?? {} };
  const nombre = esDibujada(id) ? sec.nombre : id.replace("|", "_");
  const ruta = await backend.guardarArchivo(`${nombre}.placa.json`.replace(/[\/:*?"<>|]/g, "_"), JSON.stringify(datos, null, 1), FILTRO);
  useBeamStore.getState().setMensaje(ruta ? `Sección guardada: ${ruta}` : "Guardado cancelado.");
}

/** Abre una sección guardada: entra a la lista como sección dibujada y queda activa. */
export async function abrirSeccionArchivo(): Promise<void> {
  const a = await backend.abrirArchivo(FILTRO);
  if (!a) return;
  try {
    const d = JSON.parse(a.contenido) as Partial<ArchivoSeccion>;
    if (d.formato !== "seccion-placa" || !d.seccion?.paneles?.length) throw new Error("no es una sección de placa guardada por la app");
    await useMuroStore.getState().agregarSeccionDibujada(d.seccion, d.cargas ?? [], d.opciones ?? {}, true);
    abrirVentana();
    useBeamStore.getState().setMensaje(`Sección abierta: ${a.ruta}`);
  } catch (e) {
    useBeamStore.getState().setMensaje(`No se pudo abrir la sección: ${e instanceof Error ? e.message : String(e)}`);
  }
}
