// Guardar y abrir proyecto: el modelo, las ediciones, las alertas ignoradas, la configuración y las ventanas en un archivo.
// Los diseños no se guardan: se recalculan al abrir cada pórtico, columna o muro, con sus ediciones.

import { backend } from "../api/backend";
import {
  filtrarEdificioPorSecciones, useBeamStore, VISIBLE_INICIAL, type FiltroElementos, type Visibilidad, type Vista,
} from "../store/useBeamStore";
import { useColumnStore } from "../store/useColumnStore";
import { useCimentacionStore, type ModeloCimentacion } from "../store/useCimentacionStore";
import { useMuroStore } from "../store/useMuroStore";
import { escritorio } from "../store/vistaPanel";
import { modoDisponible } from "./funciones";
import type { ModoDiseno } from "../types/beamDTO";

const VERSION = 1;
const TIPO = "structural-design-proyecto";
const FILTRO = { nombre: "Proyecto de STRUCTURAL DESIGN", extensiones: ["sdproj"] };

/** Lo que define el proyecto en cada store. */
const CLAVES_VIGAS = [
  "config", "gruposPisos", "gruposEjes", "ediciones", "edicionesEstribos", "armadoFijo", "ignoradas", "casosDeflexion", "offsetsApoyos", "seccionesExcluidas",
  "resumen", "modoDiseno", "filtroNiveles", "vistaDetalle", "vistas", "vistaActiva",
  "nivel", "ejeElevacion", "visible",
] as const;
const CLAVES_COLUMNAS = ["config", "ediciones", "ignoradas", "resumen", "armado3d", "verSeparacion"] as const;
const CLAVES_MUROS = ["muroActivo", "secciones", "cargas", "fuenteCargas", "opciones", "materiales", "armado", "grupoDe", "subsecciones"] as const;

const elegir = (o: object, claves: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(claves.map((k) => [k, (o as Record<string, unknown>)[k]]));

let restaurando = false;

const nombreDeRuta = (ruta: string) => ruta.split(/[\\/]/).pop() ?? ruta;

function contenido(): string {
  const b = useBeamStore.getState(), c = useColumnStore.getState(), m = useMuroStore.getState();
  return JSON.stringify({
    tipo: TIPO, version: VERSION, guardado: new Date().toISOString(),
    edificio: b.edificioOriginal,
    vigas: elegir(b, CLAVES_VIGAS),
    columnas: elegir(c, CLAVES_COLUMNAS),
    muros: elegir(m, CLAVES_MUROS),
    cimentacion: (({ zapatas, vigas, seccionesZapata, seccionesViga, config }) => ({ zapatas, vigas, seccionesZapata, seccionesViga, config }))(useCimentacionStore.getState()),
    abierto: { viga: b.detalladoAbierto ? b.vigaActiva : null, columna: b.columnaAbierta ? c.columnaActiva : null, muro: m.muroActivo, pestana: b.pestanaIzq },
    ventanas: escritorio.guardar(),
  });
}

/** Guarda sobre el archivo abierto; sin archivo o con `comoNuevo` pide dónde. */
export async function guardarProyecto(comoNuevo = false): Promise<void> {
  const b = useBeamStore.getState();
  if (!b.edificioOriginal) { b.setMensaje("No hay un modelo para guardar."); return; }
  try {
    const previa = comoNuevo ? null : b.proyecto.ruta;
    const nombre = `${b.proyecto.nombre ?? b.edificioOriginal.nombre}`.replace(/\.sdproj$/i, "");
    const ruta = previa ? await backend.escribirArchivo(previa, contenido()) : await backend.guardarArchivo(`${nombre}.sdproj`, contenido(), FILTRO);
    if (!ruta) return;
    useBeamStore.setState({ proyecto: { ruta: window.structuralBeam ? ruta : null, nombre: nombreDeRuta(ruta), cambios: false }, mensaje: `Proyecto guardado: ${nombreDeRuta(ruta)}` });
  } catch (e) {
    b.setMensaje(`No se pudo guardar el proyecto: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Deja la app como se guardó. El archivo se valida antes de tocar nada: si no sirve, todo sigue igual. */
export async function restaurarProyecto(texto: string, ruta: string): Promise<void> {
  let d: {
    tipo?: string; version?: number; edificio?: ReturnType<typeof useBeamStore.getState>["edificioOriginal"];
    vigas?: Record<string, unknown>; columnas?: Record<string, unknown>; muros?: Record<string, unknown>;
    cimentacion?: Partial<ModeloCimentacion>;
    abierto?: { viga: string | null; columna: string | null; muro?: string | null; pestana: string }; ventanas?: unknown;
  };
  try { d = JSON.parse(texto) as typeof d; } catch { throw new Error("el archivo no es un proyecto válido"); }
  if (d.tipo !== TIPO || !d.edificio || !d.vigas || !d.columnas) throw new Error("el archivo no es un proyecto de STRUCTURAL DESIGN");
  if ((d.version ?? 0) > VERSION) throw new Error("el proyecto se guardó con una versión más nueva de la app");
  await backend.restaurarModelo(d.edificio);
  restaurando = true;
  try {
    const col = useColumnStore.getState();
    col.reiniciar();
    useColumnStore.setState({ ...d.columnas, disenos: {}, columnaActiva: null } as Partial<typeof col>);
    if (d.muros) {
      useMuroStore.setState({ ...d.muros, resultados: {}, pendiente: {}, errores: {}, historial: {} } as Partial<ReturnType<typeof useMuroStore.getState>>);
    }
    const excluidas = (d.vigas.seccionesExcluidas as string[] | undefined) ?? [];
    const { filtroElementos, transparencia3D, armado3D, ...vigas } = d.vigas as Record<string, unknown> & {
      filtroElementos?: FiltroElementos; transparencia3D?: boolean; armado3D?: { vigas: boolean; columnas: boolean };
    };
    const viejo: Partial<Visibilidad> = {
      ...filtroElementos, ...(transparencia3D !== undefined ? { trsp: transparencia3D } : {}),
      ...(armado3D ? { armadoVigas: armado3D.vigas, armadoColumnas: armado3D.columnas } : {}),
    };
    if (Array.isArray(vigas.vistas)) {
      vigas.vistas = (vigas.vistas as Vista[]).map((v) => ({ ...v, visible: { ...VISIBLE_INICIAL, ...viejo, ...v.visible } }));
    }
    // Un proyecto guardado en un modo en desarrollo apagado se abre en vigas
    if (typeof vigas.modoDiseno === "string" && !modoDisponible(vigas.modoDiseno as ModoDiseno)) vigas.modoDiseno = "vigas";
    useBeamStore.setState({
      casosDeflexion: {}, armadoFijo: {},
      ...vigas,
      edificioOriginal: d.edificio, edificio: filtrarEdificioPorSecciones(d.edificio, new Set(excluidas)),
      disenos: {}, historial: {}, vigaActiva: null, vigaHover: null, detalladoAbierto: false, columnaAbierta: false, pestanaIzq: "planta",
      elementoActivo: null, columnaMovil: null, modal: null,
      proyecto: { ruta: window.structuralBeam ? ruta : null, nombre: nombreDeRuta(ruta), cambios: false },
      mensaje: `Proyecto abierto: ${nombreDeRuta(ruta)}`,
    } as Partial<ReturnType<typeof useBeamStore.getState>>);
    if (d.ventanas) escritorio.restaurar(d.ventanas);
    useCimentacionStore.getState().cargar(d.cimentacion);
  } finally {
    restaurando = false;
  }
  if (d.abierto?.viga) await useBeamStore.getState().seleccionarViga(d.abierto.viga);
  if (d.abierto?.columna) await useBeamStore.getState().abrirColumna(d.abierto.columna);
  if (d.abierto?.muro) await useMuroStore.getState().seleccionar(d.abierto.muro);
  useBeamStore.setState((s) => ({ proyecto: { ...s.proyecto, cambios: false } }));
}

export async function abrirProyecto(): Promise<void> {
  const b = useBeamStore.getState();
  if (b.proyecto.cambios && !window.confirm("Hay cambios sin guardar en este proyecto. ¿Abrir otro y perderlos?")) return;
  try {
    const a = await backend.abrirArchivo(FILTRO);
    if (a) await restaurarProyecto(a.contenido, a.ruta);
  } catch (e) {
    b.setMensaje(`No se pudo abrir el proyecto: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// Cualquier cambio de lo que se guarda deja el proyecto «sin guardar»
const marcar = () => { if (!restaurando && !useBeamStore.getState().proyecto.cambios) useBeamStore.setState((s) => ({ proyecto: { ...s.proyecto, cambios: true } })); };
useBeamStore.subscribe((s, p) => {
  if (s.ediciones !== p.ediciones || s.edicionesEstribos !== p.edicionesEstribos || s.armadoFijo !== p.armadoFijo || s.ignoradas !== p.ignoradas || s.casosDeflexion !== p.casosDeflexion || s.offsetsApoyos !== p.offsetsApoyos
    || s.config !== p.config || s.gruposPisos !== p.gruposPisos || s.gruposEjes !== p.gruposEjes || s.seccionesExcluidas !== p.seccionesExcluidas) marcar();
});
useColumnStore.subscribe((s, p) => { if (s.ediciones !== p.ediciones || s.ignoradas !== p.ignoradas || s.config !== p.config) marcar(); });
useMuroStore.subscribe((s, p) => { if (s.secciones !== p.secciones || s.cargas !== p.cargas || s.opciones !== p.opciones || s.materiales !== p.materiales) marcar(); });
useCimentacionStore.subscribe((s, p) => { if (s.zapatas !== p.zapatas || s.vigas !== p.vigas || s.seccionesZapata !== p.seccionesZapata || s.seccionesViga !== p.seccionesViga || s.config !== p.config) marcar(); });
useBeamStore.subscribe((s, p) => { if (!restaurando && s.edificioOriginal !== p.edificioOriginal) useCimentacionStore.getState().reiniciar(); });
