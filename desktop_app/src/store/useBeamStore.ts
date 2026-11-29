import { despieceConTraslapes, estribosConTraslape } from "../lib/traslapes";
import { create } from "zustand";
import { clavePierDe } from "../lib/pierMuro";
import { backend, modoBackend, type FuenteModelo, type ModoBackend } from "../api/backend";
import { cadenasBastones } from "../engine/bastones";
import { recalcularCapacidad, type CasoDeflexion } from "../engine/capacidad";
import { seccionesEditadas } from "../engine/secciones";
import { vigaVerifica } from "../lib/verificaciones";
import { motivoAutomatico, sistemaDeViga, sistemasEspeciales } from "../lib/sistemaViga";
import { PALETA_INICIAL, type ElementoColor, type NumeroPaleta, type TablaColores } from "../lib/colores";
import { VISUALIZACION_INICIAL, type Visualizacion } from "../lib/anotaciones";
import { lineasFuerzas } from "../lib/geometria";
import { modoDisponible } from "../lib/funciones";
import { dibujoFisico, recalculoFisico } from "../lib/dibujoFisico";
import { estadoColumna, useColumnStore } from "./useColumnStore";
import type {
  ArmadoFijo, BarraDespiece, ConfigProyecto, ConfiguracionArmado, Direccion, EdicionBarra, EdicionEstribo, Edificio, EstilosCad, OffsetApoyo, OpcionesImportar,
  ModoDiseno, PayloadDiseno, ResumenDisenoViga, SistemaEstructural, VigaEdificio, VigaSecundaria,
} from "../types/beamDTO";
import type { SistemaColumna } from "../types/columnaDTO";

export const NOMBRE_MODO: Record<ModoDiseno, string> = { vigas: "vigas", columnas: "columnas", placas: "placas", albanileria: "albañilería", cimentacion: "cimentación" };

export type Tema = "claro" | "oscuro";
export type ColorArea = "albanileria" | "concreto";
export type Modal = null | "etabs" | "armado" | "memoria" | "pisos" | "tabla" | "acerca" | "dxf" | "corte" | "secciones" | "ayuda"
  | "filtros" | "colores" | "visualizacion" | "elevaciones" | "config_columnas" | "memoria_columna" | "cuadro_columnas" | "pisos_columnas" | "secciones_columnas"
  | "memoria_muro" | "secciones_cimentacion" | "suelo_cimentacion" | "memoria_zapata";
export type FiltroNiveles = "solo" | "todos";
/** Qué vigas van al plano: la activa, uno de sus tramos (índice desde 0) o todas las diseñadas. */
export type AlcanceVigas = { tipo: "viga" } | { tipo: "tramo"; tramo: number } | { tipo: "todas" };
export type PestanaIzq = "planta" | "elevacion" | "detallado" | "columna" | "muro" | "zapata";
export type TipoVista = "planta" | "3d" | "elevacion";

/** Ventana de vista: independiente de las demás en lo que muestra, su nivel y su eje. */
export interface Vista {
  id: string;
  tipo: TipoVista;
  visible: Visibilidad;
  /** null: sigue el nivel general hasta que se cambie en esta ventana. */
  nivel: string | null;
  eje: EjeElevacion | null;
  /** Caja de sección de la vista 3D: [xmin, ymin, zmin, xmax, ymax, zmax]; null si está apagada. */
  caja?: number[] | null;
}
/** Pórtico vertical (todos los niveles) de un eje. */
export interface EjeElevacion { eje: string; direccion: Direccion }
export type Ediciones = Record<string, EdicionBarra>;
export type EdicionesEstribos = Record<number, EdicionEstribo>;
export interface InstantaneaEdicion { barras: Ediciones; estribos: EdicionesEstribos }
/** Lo que el lápiz mágico reemplazó en cada pórtico del grupo: diseño, ediciones, armado fijo e historial. */
export interface InstantaneaLapiz {
  disenos: Record<string, PayloadDiseno>;
  ediciones: Record<string, Ediciones>;
  armadoFijo: Record<string, ArmadoFijo | undefined>;
  historial: Record<string, { pasado: InstantaneaEdicion[]; futuro: InstantaneaEdicion[] } | undefined>;
}

/** Estribos del diseño automático, guardados la primera vez que se rediseñan por una edición de barras. */
interface EstribosBase { render: PayloadDiseno["estribos_render"]; tramos: unknown[] }
type PayloadConBase = PayloadDiseno & { _estribosBase?: EstribosBase };

/**
 * Barras que se mandan fijas al motor: las del armado recalculado con las ediciones; un segundo diámetro va aparte
 * (en la corrida, como barra adicional que no cambia la corrida).
 */
function barrasParaMotor(barras: BarraDespiece[], ed: Ediciones, filtro: (b: BarraDespiece) => boolean): BarraDespiece[] {
  const out: BarraDespiece[] = [];
  barras.forEach((b) => {
    if (!filtro(b)) return;
    out.push(b);
    const e = ed[b.id_barra];
    if (e && e.cantidad2 > 0) {
      out.push({
        ...b, id_barra: `${b.id_barra}_D2`, cantidad: e.cantidad2, diametro: e.diametro2,
        tipo: b.tipo.startsWith("CORRIDA") ? `ADICIONAL_${b.cara === "sup" ? "SUPERIOR" : "INFERIOR"}` : b.tipo,
      });
    }
  });
  return out;
}
/** Alcance de la memoria de cálculo: un punto de la viga, un tramo o todo el edificio. */
export type DestinoMemoria =
  | { tipo: "punto"; x: number | null }
  | { tipo: "tramo"; tramoIdx: number }
  | { tipo: "viga" }
  | { tipo: "todas" };
export type TemaAyuda = "flexion_corte" | "anclaje" | "empalmes" | "deflexiones";

/** Sección de una viga para el filtro «Secciones de vigas» (nombre de ETABS o b×h). */
export const seccionDeViga = (v: VigaEdificio): string => `V${Math.round(v.b)}x${Math.round(v.h)}`;
export const seccionDeSecundaria = (s: VigaSecundaria): string => s.seccion || `VS${Math.round(s.b)}x${Math.round(s.h)}`;

/** Quita del modelo las vigas cuyas secciones se excluyeron (artificios del modelo de ETABS). */
export function filtrarEdificioPorSecciones(edOrig: Edificio, excluidas: Set<string>): Edificio {
  if (!excluidas.size) return edOrig;
  return {
    ...edOrig,
    vigas: edOrig.vigas.filter((v) => !excluidas.has(seccionDeViga(v))),
    vigas_secundarias: (edOrig.vigas_secundarias ?? []).filter((s) => !excluidas.has(seccionDeSecundaria(s))),
  };
}

export interface VistaDetalle {
  cotas: boolean;
  secciones: boolean;
  despiece: boolean;
  diagramas: boolean;
  escala12: boolean;
  soloNoVerifica: boolean;
  verificarDeflexion: boolean;
  /** Zona de confinamiento sombreada en el alzado (referencial). */
  confinamiento: boolean;
}

/** Elementos visibles en planta, elevación y 3D (las losas usan `visible.losas`). */
export interface FiltroElementos {
  vigas: boolean;
  columnas: boolean;
  muros: boolean;
}

/** Armado 3D (barras y estribos) en la vista 3D: solo vigas, solo columnas o ambos. */
export interface Armado3D {
  vigas: boolean;
  columnas: boolean;
}

export interface Visibilidad {
  ejes: boolean;
  cotas: boolean;
  nombres: boolean;
  m33: boolean;
  v22: boolean;
  /** M2-2 y V3-3 de columnas y muros (fuera del plano del eje local 2). */
  m22?: boolean;
  v33?: boolean;
  /** Fuerza axial P en columnas (modelos de ETABS). */
  p: boolean;
  ext: boolean;
  losas: boolean;
  /** Filtro de la ventana: elementos que se ven (planta, elevación y 3D). */
  vigas: boolean;
  columnas: boolean;
  muros: boolean;
  /** Solo 3D: concreto transparente y armado de vigas y columnas. */
  trsp: boolean;
  armadoVigas: boolean;
  armadoColumnas: boolean;
  /** Solo 3D: armado de las placas abiertas en el diseño de muros (sus secciones armadas). */
  armadoPlacas?: boolean;
  /** Solo 3D: parrilla de zapatas y acero de vigas de cimentación (con resultado vigente). */
  armadoCimentacion: boolean;
  /** Solo 3D: también el armado de los elementos que no verifican (resaltado); por defecto se ocultan. */
  armadoFallas: boolean;
  /** Solo 3D: plano de referencia del nivel que muestra la planta. */
  plano: boolean;
  /** Solo 3D: etiquetas «NIVEL» con el nombre de cada piso del modelo. */
  etNiveles: boolean;
}

/** Elementos visibles de una ventana. */
export const filtroDe = (v: Visibilidad): FiltroElementos => ({ vigas: v.vigas, columnas: v.columnas, muros: v.muros });

const CONFIG_INICIAL: ConfiguracionArmado = {
  sistema_estructural: "porticos", diametros_corridas: ['5/8"', '3/4"'], diametros_bastones: ['5/8"', '3/4"', '1"'],
  diametros_estribos: ['3/8"'], n_ramas_estribo: 2, n_corridas_base: 2, b_umbral_corridas_1: 40, n_corridas_umbral_1: 3,
  b_umbral_corridas_2: 60, n_corridas_umbral_2: 4, norma_e060: "2009", criterios_aci: true, vc_cero_confinamiento: false,metodo_peralte_d: "practico", d_practico_1capa: 6, d_practico_2capas: 8,
  rec_libre: 4, formula_vc: "simplificada", factor_servicio_vg: 1.25, criterio_corte: "envolvente_exacta", coef_baston_sup: 3,
  coef_baston_inf_continuo: 5, coef_baston_inf_apoyado: 7, distancia_minima_extender_gancho: 0.3, max_escalones: 2,
  ahorro_minimo_escalon: 0.15, h_gancho_sup: 0.2, h_gancho_inf: 0.15, viga_chata_sin_vc_estribos: true, h_max_viga_chata: 25,
  s_estribo_montaje: 0.25, considerar_as_compresion: false, considerar_4_3: true, verificar_pandeo_estribos_16db: true,
  anclaje_placas: "corrido",
};

const leerTema = (): Tema => {
  try {
    return (localStorage.getItem("sb-tema") as Tema) || "claro";
  } catch {
    return "claro";
  }
};

const leerColorArea = (): ColorArea => {
  try {
    const v = localStorage.getItem("sb-color-area");
    return v === "albanileria" || v === "concreto" ? v : "concreto";
  } catch {
    return "concreto";
  }
};

const leerColores = (): { paletaColores: NumeroPaleta; coloresPersonal: Partial<TablaColores> } => {
  try {
    const v = JSON.parse(localStorage.getItem("sb-colores") ?? "{}");
    // Lo guardado antes de la paleta combinada (sin versión 2) pasa a la nueva paleta por defecto
    if (v.version !== 2) return { paletaColores: PALETA_INICIAL, coloresPersonal: {} };
    return { paletaColores: [1, 2, 3, 4].includes(v.paleta) ? v.paleta : PALETA_INICIAL, coloresPersonal: v.personal ?? {} };
  } catch {
    return { paletaColores: PALETA_INICIAL, coloresPersonal: {} };
  }
};
const guardarColores = (paleta: NumeroPaleta, personal: Partial<TablaColores>) => {
  try { localStorage.setItem("sb-colores", JSON.stringify({ version: 2, paleta, personal })); } catch { /* sin almacenamiento */ }
};

const leerVisualizacion = (): Visualizacion => {
  try {
    return { ...VISUALIZACION_INICIAL, ...JSON.parse(localStorage.getItem("sb-visualizacion") ?? "{}") };
  } catch {
    return VISUALIZACION_INICIAL;
  }
};

interface EstadoBeam {
  tema: Tema;
  /** Opciones > Visualización: tamaño de las anotaciones y tamaño mínimo en pantalla. */
  visualizacion: Visualizacion;
  setVisualizacion: (v: Partial<Visualizacion>) => void;
  colorArea: ColorArea;
  /** Ver > Colores: paleta elegida y colores cambiados a mano sobre ella. */
  paletaColores: NumeroPaleta;
  coloresPersonal: Partial<TablaColores>;
  modo: ModoBackend;
  mensaje: string;
  ocupado: boolean;
  error: string | null;

  edificio: Edificio | null;
  /** Modelo tal como se importó (antes del filtro de secciones). */
  edificioOriginal: Edificio | null;
  seccionesExcluidas: string[];
  nivel: string;
  filtroNiveles: FiltroNiveles;
  visible: Visibilidad;
  /** Qué se diseña: filtra los diagramas y qué elementos responden al clic. */
  modoDiseno: ModoDiseno;
  /** Columna o muro seleccionado, como «columna:id» o «placa:id» (en la app de vigas + columnas abre su diseño). */
  elementoActivo: string | null;
  /** Panel «Columna» abierto (columna activa en useColumnStore). */
  columnaAbierta: boolean;
  /** Sube con cada clic en una columna de la planta o la 3D: la ventana «Columna» se maximiza y las demás se ocultan. */
  maximizarColumna: number;
  /** Panel «Muro» abierto (pier activo en useMuroStore); solo en «Diseño: Placas». */
  muroAbierto: boolean;
  /** Panel «Zapata» abierto (zapata activa en useCimentacionStore); solo en «Diseño: Cimentación». */
  zapataAbierta: boolean;
  vistaDetalle: VistaDetalle;
  pestanaIzq: PestanaIzq;
  detalladoAbierto: boolean;
  vistas: Vista[];
  /** Última ventana de vista usada: a ella van M33, V22, P, el nivel y pln, elv y 3-d. */
  vistaActiva: string;
  activarVista: (id: string) => void;
  /** Convierte la ventana activa en planta, 3D o elevación. */
  setTipoVista: (tipo: TipoVista, eje?: EjeElevacion) => void;
  /** Abre otra ventana con la misma vista, sin diagramas. */
  nuevaVista: (tipo?: TipoVista, eje?: EjeElevacion | null) => void;
  cerrarVista: (id: string) => void;
  setCajaVista: (id: string, caja: number[] | null) => void;
  /** Enciende o apaga `clave` (plano de referencia, etiquetas de nivel…) en la ventana 3D `id`. */
  toggleVisibleVista: (id: string, clave: "plano" | "etNiveles") => void;
  ejeElevacion: EjeElevacion | null;
  /** Desplazamientos gráficos de columnas por id; los muros no se mueven y sus ids pueden repetir los de las columnas. */
  offsetsApoyos: Record<string, OffsetApoyo>;
  /** Barra cuyo «Cálculo del corte» se muestra. */
  corteBarra: string | null;

  vigaActiva: string | null;
  vigaHover: string | null;
  disenos: Record<string, PayloadDiseno>;
  resumen: Record<string, ResumenDisenoViga>;
  ediciones: Record<string, Ediciones>;
  edicionesEstribos: Record<string, EdicionesEstribos>;
  /** Lápiz mágico: armado que el usuario fijó por pórtico; el motor diseña el resto alrededor. */
  armadoFijo: Record<string, ArmadoFijo>;
  /** Estado de antes del último lápiz mágico, por pórtico: «Deshacer» vuelve a él. */
  lapizPrevio: Record<string, InstantaneaLapiz>;
  /** Archivo del proyecto y si tiene cambios sin guardar. */
  proyecto: { ruta: string | null; nombre: string | null; cambios: boolean };
  /** Avance del diseño masivo; null si no hay ninguno en curso. */
  progreso: { hecho: number; total: number; texto: string } | null;
  /** Alertas que el usuario ignoró, por pórtico: siguen a la vista apagadas y ya no cuentan como error. */
  ignoradas: Record<string, string[]>;
  alternarIgnorada: (idViga: string, id: string) => void;
  /** Caso de la tabla 9.2 de E.060 que se verifica en cada tramo, por pórtico (sin entrada: piso con elementos que no se dañan). */
  casosDeflexion: Record<string, Record<number, CasoDeflexion>>;
  setCasoDeflexion: (idViga: string, tramoIdx: number, caso: CasoDeflexion) => void;
  historial: Record<string, { pasado: InstantaneaEdicion[]; futuro: InstantaneaEdicion[] }>;
  config: ConfigProyecto;
  gruposPisos: Record<string, string>;
  gruposEjes: Record<string, string>;

  modal: Modal;
  memoria: DestinoMemoria;
  temaAyuda: TemaAyuda | null;

  setTema: (t: Tema) => void;
  setColorArea: (c: ColorArea) => void;
  setPaletaColores: (p: NumeroPaleta) => void;
  setColorElemento: (k: ElementoColor, color: string) => void;
  setMensaje: (m: string) => void;
  inicializar: () => Promise<void>;
  cargarModelo: (fuente: FuenteModelo, op?: OpcionesImportar) => Promise<boolean>;
  setNivel: (n: string) => void;
  moverNivel: (delta: 1 | -1) => void;
  setFiltroNiveles: (f: FiltroNiveles) => void;
  toggleVisible: (k: keyof Visibilidad) => void;
  setModoDiseno: (m: ModoDiseno) => void;
  seleccionarElemento: (clave: string) => void;
  toggleVistaDetalle: (k: keyof VistaDetalle) => void;
  /** Abre el panel «Columna»; el modo lo decide el selector «Diseño:». */
  abrirColumna: (id: string) => Promise<void>;
  /** Abre el panel «Muro» del pier del paño (placa) indicado. */
  abrirMuro: (idPlaca: string) => Promise<void>;
  abrirZapata: () => void;
  setPestanaIzq: (p: PestanaIzq) => void;
  cerrarPestana: (p: PestanaIzq) => void;
  abrirVista3D: () => void;
  setVigaHover: (id: string | null) => void;
  seleccionarViga: (id: string, abrirDetalle?: boolean) => Promise<void>;
  moverViga: (delta: 1 | -1) => void;
  redisenarActiva: () => Promise<void>;
  /** Pórtico solo por gravedad (true) o con el sistema sísmico de su dirección (false), sobre la regla automática. */
  setGravedadViga: (id: string, soloGravedad: boolean) => Promise<void>;
  /** Lápiz mágico: fija las barras editadas, prohíbe las quitadas y rediseña el resto de la viga activa. */
  completarArmado: () => Promise<void>;
  disenarTodo: () => Promise<void>;
  editarBarra: (idBarra: string, e: EdicionBarra) => void;
  quitarEdicion: (idBarra: string) => void;
  editarEstribo: (tramoIdx: number, e: EdicionEstribo) => void;
  quitarEdicionEstribo: (tramoIdx: number) => void;
  restablecerEdiciones: () => void;
  deshacer: () => void;
  rehacer: () => void;
  aplicarConfig: (c: ConfigProyecto) => Promise<void>;
  aplicarGrupos: (pisos: Record<string, string>, ejes: Record<string, string>) => Promise<void>;
  enviarAutocad: (estilos?: EstilosCad, alcance?: AlcanceVigas) => Promise<void>;
  /** Guarda el plano de la viga activa como archivo .dxf (sin AutoCAD). */
  guardarDxf: (estilos?: EstilosCad, alcance?: AlcanceVigas) => Promise<void>;
  abrirElevacion: (idViga?: string | null) => void;
  /** Elevación de un eje elegido en la lista de ejes del modelo (botón elv fuera del detallado). */
  abrirElevacionEje: (eje: string, direccion: Direccion) => void;
  /** Columna seleccionada en planta para moverla (diseño de vigas). */
  columnaMovil: string | null;
  alternarColumnaMovil: (id: string | null) => void;
  /** Mueve la columna, y con «Todos los niveles» también las de su misma ubicación en los demás niveles. */
  moverColumna: (id: string, dx: number, dy: number, detalle?: string) => void;
  restablecerApoyos: () => void;
  abrirCorte: (idBarra: string) => void;
  aplicarSeccionesExcluidas: (excluidas: string[]) => void;
  /** Diseña los pórticos que aún no tienen diseño (memoria de todas las vigas). */
  disenarFaltantes: () => Promise<void>;
  abrirAyuda: (tema: TemaAyuda) => void;
  /** «memoria» acepta una abscisa (modo punto, compatibilidad) o un DestinoMemoria. */
  abrirModal: (m: Modal, destino?: number | null | DestinoMemoria) => void;
  cerrarModal: () => void;
}

export const vigaDe = (ed: Edificio | null, id: string | null): VigaEdificio | undefined =>
  ed?.vigas.find((v) => v.id_viga === id);

/**
 * El pórtico no verifica: con su diseño (y las ediciones y alertas ignoradas del usuario) o, sin el detalle, según el
 * resumen de «Diseñar todo». Es el mismo criterio de la planta, el detallado y la navegación «solo los que no verifican».
 */
export function vigaNoVerifica(s: Pick<EstadoBeam, "edificio" | "disenos" | "ediciones" | "edicionesEstribos" | "resumen" | "config" | "ignoradas">, id: string): boolean {
  const pl = s.disenos[id];
  if (pl) {
    const edB = s.ediciones[id] ?? {}, edE = s.edicionesEstribos[id] ?? {};
    const rec = recalcularCapacidad(pl, edB, edE);
    const sistema = sistemaDeViga(s.config, s.edificio, vigaDe(s.edificio, id));
    return !vigaVerifica(pl, rec, { edB, edE, sistema }, s.ignoradas[id]);
  }
  return s.resumen[id] ? !s.resumen[id].aprobado : false;
}

export { desplazarApoyosRender, dibujoFisico, payloadDibujo } from "../lib/dibujoFisico";

/** Misma geometría (±1 cm), sección y materiales: condición para compartir un diseño. Debe coincidir con `misma_geometria` de ipc_server.py. */
export function mismaGeometria(a: VigaEdificio, b: VigaEdificio): boolean {
  const ta = a.viga.tramos, tb = b.viga.tramos, pa = a.viga.apoyos, pb = b.viga.apoyos;
  return ta.length === tb.length && pa.length === pb.length
    && ta.every((t, i) => Math.abs(t.L_n - tb[i].L_n) <= 0.01 && t.b === tb[i].b && t.h === tb[i].h && t.fc === tb[i].fc && t.fy === tb[i].fy && t.x.length === tb[i].x.length)
    && pa.every((q, i) => Math.abs(q.dimension_paralela - pb[i].dimension_paralela) <= 0.01);
}

const claveGrupo = (x: VigaEdificio, gp: Record<string, string>, ge: Record<string, string>) =>
  `${gp[x.nivel] && gp[x.nivel] !== "Independiente" ? gp[x.nivel] : x.nivel}|` +
  `${ge[x.eje] && ge[x.eje] !== "Independiente" ? ge[x.eje] : x.eje}|${x.direccion}`;

/**
 * Pórticos que se diseñan juntos con la envolvente (pisos y ejes típicos). Los de un mismo grupo con otra geometría no
 * pueden compartir armado: forman su propio subgrupo en vez de impedir el diseño.
 */
export function idsGrupo(ed: Edificio, v: VigaEdificio, gp: Record<string, string>, ge: Record<string, string>,
                         cfg: ConfigProyecto = useBeamStore.getState().config): string[] {
  const k = claveGrupo(v, gp, ge);
  // Un pórtico solo por gravedad no comparte diseño con uno sísmico: otras reglas (cap. 21 frente a caps. 10 y 11)
  const sis = sistemaDeViga(cfg, ed, v);
  return ed.vigas.filter((x) => claveGrupo(x, gp, ge) === k && mismaGeometria(v, x) && sistemaDeViga(cfg, ed, x) === sis)
    .map((x) => x.id_viga);
}

/** Grupos de dos o más pórticos, para diseñar todo el edificio de una vez. */
export function gruposDiseno(ed: Edificio, gp: Record<string, string>, ge: Record<string, string>,
                             cfg: ConfigProyecto = useBeamStore.getState().config): string[][] {
  const vistos = new Set<string>();
  return ed.vigas.flatMap((v) => {
    if (vistos.has(v.id_viga)) return [];
    const ids = idsGrupo(ed, v, gp, ge, cfg);
    ids.forEach((i) => vistos.add(i));
    return ids.length > 1 ? [ids] : [];
  });
}

export const VISIBLE_INICIAL: Visibilidad = {
  ejes: true, cotas: true, nombres: true, m33: false, v22: false, p: false, ext: true, losas: true,
  vigas: true, columnas: true, muros: true, trsp: false, armadoVigas: false, armadoColumnas: false, armadoCimentacion: false, armadoFallas: false, plano: true, etNiveles: true,
};
/** La 3D se abre sin extruir y con transparencia, como el modelo analítico de ETABS. */
export const VISIBLE_3D_INICIAL: Visibilidad = { ...VISIBLE_INICIAL, ext: false, trsp: true };
const SIN_DIAGRAMAS = { m33: false, v22: false, m22: false, v33: false, p: false };

/** Sistema estructural de columnas (E.060 21.4 / 21.6) según el de vigas en cada dirección. */
const SISTEMA_COLUMNA: Record<SistemaEstructural, SistemaColumna> = { porticos: "SPE", muros: "SME", albanileria: "SME", no_sismica: "SME" };

/** El sistema que se definió para vigas (X e Y) vale también para columnas: una sola configuración del edificio. Las
 *  columnas ya diseñadas quedan pendientes de recalcular. */
function sistemaAColumnas(c: { sistema_x: SistemaEstructural; sistema_y: SistemaEstructural }): void {
  const cs = useColumnStore.getState();
  const sx = SISTEMA_COLUMNA[c.sistema_x], sy = SISTEMA_COLUMNA[c.sistema_y];
  if (cs.config.sistema_x === sx && cs.config.sistema_y === sy) return;
  useColumnStore.setState({
    config: { ...cs.config, sistema_x: sx, sistema_y: sy },
    pendiente: { ...cs.pendiente, ...Object.fromEntries(Object.keys(cs.disenos).map((k) => [k, true])) },
  });
}

export const useBeamStore = create<EstadoBeam>((set, get) => {
  /** Datos para dejar `id` como ventana activa. */
  const activar = (v: Vista, s: EstadoBeam) => ({
    vistaActiva: v.id, visible: { ...VISIBLE_INICIAL, ...v.visible }, pestanaIzq: (v.tipo === "elevacion" ? "elevacion" : "planta") as PestanaIzq,
    ...(v.tipo !== "elevacion" ? { nivel: v.nivel ?? s.nivel } : {}), ...(v.eje ? { ejeElevacion: v.eje } : {}),
  });
  const crearVista = (tipo: TipoVista, visible: Visibilidad, nivel: string | null, eje: EjeElevacion | null): Vista => {
    const n = Math.max(0, ...get().vistas.map((q) => Number(q.id.replace("vista-", "")) || 0)) + 1;
    return { id: `vista-${n}`, tipo, visible: { ...visible, ...SIN_DIAGRAMAS }, nivel, eje };
  };
  /** Si se cerraron todas las vistas, vuelve a abrir una planta. */
  const conVista = (): void => {
    if (!get().vistas.length) get().nuevaVista("planta");
  };
  const ocupado = async <T,>(mensaje: string, fn: () => Promise<T>): Promise<T | undefined> => {
    set({ ocupado: true, mensaje, error: null });
    try {
      return await fn();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      set({ error: msg, mensaje: `Error: ${msg}` });
      return undefined;
    } finally {
      set({ ocupado: false });
    }
  };

  const instantanea = (idViga: string): InstantaneaEdicion => ({
    barras: get().ediciones[idViga] ?? {},
    estribos: get().edicionesEstribos[idViga] ?? {},
  });

  /** Un diseño típico es un solo armado: lo editado en un pórtico vale para todo su grupo. */
  const sincronizarGrupo = (id: string) => {
    const grupo = get().disenos[id]?.grupo;
    if (!grupo || grupo.length < 2) return;
    set((s) => {
      const ediciones = { ...s.ediciones }, edicionesEstribos = { ...s.edicionesEstribos }, historial = { ...s.historial };
      grupo.forEach((k) => {
        ediciones[k] = s.ediciones[id] ?? {};
        edicionesEstribos[k] = s.edicionesEstribos[id] ?? {};
        historial[k] = s.historial[id];
      });
      return { ediciones, edicionesEstribos, historial };
    });
  };

  /**
   * Estribos para las barras editadas a mano: el motor diseña los estribos con ese armado exacto (todas las barras
   * fijas, sin agregar ni quitar ninguna) y del resultado se toman solo los estribos. Sin ediciones vuelven los del
   * diseño automático. Espera un momento tras el último cambio para no recalcular a cada clic.
   */
  // Un temporizador por viga: editar otra viga antes de que venza no cancela el rediseño de la anterior
  const esperaEstribos = new Map<string, number>();
  const estribosConBarras = (id: string) => {
    window.clearTimeout(esperaEstribos.get(id));
    esperaEstribos.set(id, window.setTimeout(() => {
      esperaEstribos.delete(id);
      void rediseñarEstribos(id);
    }, 450));
  };
  const rediseñarEstribos = async (id: string) => {
    const s = get();
    const pl = s.disenos[id] as PayloadConBase | undefined;
    if (!pl?.detallado || modoBackend() !== "electron") return;
    const ed = s.ediciones[id] ?? {};
    const grupo = pl.grupo ?? [id];
    const reemplazar = (render: PayloadDiseno["estribos_render"], tramos: unknown[], base: EstribosBase | undefined) => {
      const det = pl.detallado as { tramos: Record<string, unknown>[] } & Record<string, unknown>;
      const nuevo: PayloadConBase = {
        ...pl, estribos_render: render, _estribosBase: base,
        detallado: { ...det, tramos: det.tramos.map((t, k) => ({ ...t, estribos: tramos[k] ?? t.estribos })) } as PayloadDiseno["detallado"],
      };
      set((q) => ({ disenos: { ...q.disenos, ...Object.fromEntries(grupo.map((k) => [k, nuevo])) } }));
    };
    if (!Object.keys(ed).length) {
      if (pl._estribosBase) reemplazar(pl._estribosBase.render, pl._estribosBase.tramos, undefined);
      return;
    }
    const rec = recalcularCapacidad(pl, ed, s.edicionesEstribos[id] ?? {});
    const prohibidas: ArmadoFijo["prohibidas"] = [
      ...pl.apoyos_render.flatMap((a) => (["sup", "inf"] as const).map((cara) => ({ cara, apoyo_idx: a.apoyo_idx }))),
      ...pl.tramos_render.map((_, k) => ({ cara: "inf" as const, tramo_idx: k })),
    ];
    const fijo: ArmadoFijo = { barras: barrasParaMotor(rec.barras, ed, () => true), prohibidas };
    const v = vigaDe(s.edificio, id);
    if (!v || !s.edificio) return;
    const ids = idsGrupo(s.edificio, v, s.gruposPisos, s.gruposEjes);
    try {
      const sis = sistemasEspeciales(s.config, s.edificio);
      const pl2 = await (ids.length > 1 ? backend.disenarGrupo(ids, s.config, fijo, sis) : backend.disenarViga(id, s.config, fijo, sis));
      // Si mientras tanto cambiaron las ediciones o el diseño, este resultado ya no vale
      if (get().ediciones[id] !== ed || get().disenos[id] !== pl) return;
      const tramos2 = ((pl2.detallado as { tramos: Record<string, unknown>[] } | undefined)?.tramos ?? []).map((t) => t.estribos);
      const det = pl.detallado as { tramos: Record<string, unknown>[] };
      reemplazar(pl2.estribos_render, tramos2, pl._estribosBase ?? { render: pl.estribos_render, tramos: det.tramos.map((t) => t.estribos) });
      set({ mensaje: `${v.label}: estribos rediseñados con las barras editadas.` });
    } catch (e) {
      set({ mensaje: `No se pudieron rediseñar los estribos: ${e instanceof Error ? e.message : String(e)}` });
    }
  };

  /**
   * Datos del plano de la viga activa para AutoCAD o .dxf: el motor CAD dibuja desde el payload, en el modelo físico como el
   * detallado en pantalla: apoyos y concreto con las caras reales (punto de inserción de ETABS, columnas movidas en planta,
   * muros unidos) y las barras y estribos (con las ediciones manuales) medidos desde esas caras, con las mismas medidas del diseño.
   */
  const payloadCad = (estilos?: EstilosCad, idViga?: string, tramo?: number): PayloadDiseno | null => {
    const { disenos, edificio, offsetsApoyos } = get();
    const id = idViga ?? get().vigaActiva;
    const pl = id ? disenos[id] : undefined;
    const v = vigaDe(edificio, id);
    if (!pl || !v) {
      set({ mensaje: "Seleccione y diseñe una viga antes de exportar el plano." });
      return null;
    }
    const recDis = recalcularCapacidad(pl, get().ediciones[id!] ?? {}, get().edicionesEstribos[id!] ?? {});
    const { pVis: dibujo, mapa } = dibujoFisico(pl, v, edificio!, offsetsApoyos);
    const rec = recalculoFisico(recDis, mapa);
    const conTraslapes = despieceConTraslapes(rec.barras, dibujo, v.viga.tramos[0]?.fc ?? 210);
    return {
      ...dibujo,
      barras_despiece: conTraslapes.map((b) => ({ ...b, rotulo_cad: b.rotulo_texto.replace(/Ø/g, "%%C") })),
      estribos_render: estribosConTraslape(rec.estribos, conTraslapes, dibujo, v.viga.tramos[0]?.fc ?? 210),
      secciones_transversales: seccionesEditadas(dibujo, rec.barras, rec.estribos),
      cotas: { ...dibujo.cotas, bastones: cadenasBastones(dibujo, rec.barras) },
      ...(estilos ? { estilos_cad: estilos } : {}),
      ...(tramo !== undefined ? { tramo_plano: tramo } : {}),
    } as PayloadDiseno;
  };
  /** Payloads del alcance pedido: la viga activa, uno de sus tramos o todas las vigas diseñadas. */
  const payloadsAlcance = (estilos: EstilosCad | undefined, alcance: AlcanceVigas): PayloadDiseno[] => {
    if (alcance.tipo === "todas") {
      const ids = Object.keys(get().disenos);
      if (!ids.length) { set({ mensaje: "No hay vigas diseñadas: use «Diseñar todo»." }); return []; }
      return ids.map((id) => payloadCad(estilos, id)).filter((q): q is PayloadDiseno => !!q);
    }
    const q = payloadCad(estilos, undefined, alcance.tipo === "tramo" ? alcance.tramo : undefined);
    return q ? [q] : [];
  };

  const guardarHistorial = (idViga: string) => {
    const { historial } = get();
    const h = historial[idViga] ?? { pasado: [], futuro: [] };
    return { ...historial, [idViga]: { pasado: [...h.pasado, instantanea(idViga)].slice(-50), futuro: [] } };
  };

  return {
    tema: leerTema(),
    colorArea: leerColorArea(),
    ...leerColores(),
    modo: modoBackend(),
    mensaje: "Listo. Conecte con ETABS o cargue el ejemplo.",
    ocupado: false,
    error: null,
    edificio: null,
    edificioOriginal: null,
    seccionesExcluidas: [],
    nivel: "T1",
    filtroNiveles: "todos",
    visible: VISIBLE_INICIAL,
    vistas: [
      { id: "vista-1", tipo: "planta", visible: VISIBLE_INICIAL, nivel: null, eje: null },
      { id: "vista-2", tipo: "3d", visible: VISIBLE_3D_INICIAL, nivel: null, eje: null },
    ],
    vistaActiva: "vista-1",
    activarVista: (id) => set((s) => {
      const v = s.vistas.find((q) => q.id === id);
      return v ? activar(v, s) : {};
    }),
    setTipoVista: (tipo, eje) => {
      conVista();
      const s = get();
      // Con el detallado o la columna al frente se va a la vista que ya existe, sin perder ninguna
      if (s.pestanaIzq === "detallado" || s.pestanaIzq === "columna") {
        const ya = s.vistas.find((q) => q.tipo === tipo && (!eje || (q.eje?.eje === eje.eje && q.eje.direccion === eje.direccion)));
        if (ya) { set(activar(ya, s)); return; }
      }
      const id = s.vistas.some((q) => q.id === s.vistaActiva) ? s.vistaActiva : s.vistas[0].id;
      const vistas = s.vistas.map((q) => (q.id === id ? {
        ...q, tipo, eje: eje ?? q.eje, nivel: tipo === "elevacion" ? q.nivel : q.nivel ?? s.nivel,
        // Al pasar a 3D: sin extruir y con transparencia, como al abrirla
        ...(tipo === "3d" && q.tipo !== "3d" ? { visible: { ...q.visible, ext: false, trsp: true } } : {}),
      } : q));
      set({ vistas, ...activar(vistas.find((q) => q.id === id)!, s) });
    },
    nuevaVista: (tipo, eje) => set((s) => {
      const base = s.vistas.find((q) => q.id === s.vistaActiva);
      const t = tipo ?? base?.tipo ?? "planta";
      const visBase = base?.visible ?? VISIBLE_INICIAL;
      const v = crearVista(t, t === "3d" && base?.tipo !== "3d" ? { ...visBase, ext: false, trsp: true } : visBase, base?.nivel ?? s.nivel, eje ?? base?.eje ?? null);
      return { vistas: [...s.vistas, v], ...activar(v, s) };
    }),
    setCajaVista: (id, caja) => set((s) => ({ vistas: s.vistas.map((q) => (q.id === id ? { ...q, caja } : q)) })),
    toggleVisibleVista: (id, clave) => set((s) => {
      const v = s.vistas.find((q) => q.id === id);
      if (!v) return {};
      const visible = { ...VISIBLE_INICIAL, ...v.visible };
      visible[clave] = !visible[clave];
      return { vistas: s.vistas.map((q) => (q.id === id ? { ...q, visible } : q)), ...(s.vistaActiva === id ? { visible } : {}) };
    }),
    cerrarVista: (id) => set((s) => {
      const quedan = s.vistas.filter((q) => q.id !== id);
      // La última ventana del área de trabajo no se cierra
      if (!quedan.length && !s.detalladoAbierto && !s.columnaAbierta && !s.muroAbierto && !s.zapataAbierta) return {};
      if (s.vistaActiva !== id) return { vistas: quedan };
      return quedan.length ? { vistas: quedan, ...activar(quedan[quedan.length - 1], s) } : { vistas: quedan };
    }),
    modoDiseno: "vigas",
    elementoActivo: null,
    columnaAbierta: false,
    maximizarColumna: 0,
    muroAbierto: false,
    zapataAbierta: false,
    vistaDetalle: {
      cotas: true, secciones: false, despiece: false, diagramas: true,
      escala12: false, soloNoVerifica: false, verificarDeflexion: false, confinamiento: false,
    },
    pestanaIzq: "planta",
    detalladoAbierto: false,
    ejeElevacion: null,
    offsetsApoyos: {},
    columnaMovil: null,
    corteBarra: null,
    vigaActiva: null,
    vigaHover: null,
    disenos: {},
    resumen: {},
    ediciones: {},
    edicionesEstribos: {},
    armadoFijo: {},
    lapizPrevio: {},
    proyecto: { ruta: null, nombre: null, cambios: false },
    progreso: null,
    ignoradas: {},
    alternarIgnorada: (idViga, id) => set((s) => {
      const lista = s.ignoradas[idViga] ?? [];
      return { ignoradas: { ...s.ignoradas, [idViga]: lista.includes(id) ? lista.filter((q) => q !== id) : [...lista, id] } };
    }),
    casosDeflexion: {},
    setCasoDeflexion: (idViga, tramoIdx, caso) => set((s) => ({
      casosDeflexion: { ...s.casosDeflexion, [idViga]: { ...s.casosDeflexion[idViga], [tramoIdx]: caso } },
    })),
    historial: {},
    config: { armado: CONFIG_INICIAL, sistema_x: "porticos", sistema_y: "porticos", recubrimiento_chata: 3 },
    gruposPisos: {},
    gruposEjes: {},
    modal: null,
    memoria: { tipo: "punto", x: null },
    temaAyuda: null,

    setTema: (tema) => {
      try { localStorage.setItem("sb-tema", tema); } catch { /* sin almacenamiento */ }
      set({ tema });
    },
    visualizacion: leerVisualizacion(),
    setVisualizacion: (v) => {
      const visualizacion = { ...get().visualizacion, ...v };
      try { localStorage.setItem("sb-visualizacion", JSON.stringify(visualizacion)); } catch { /* sin almacenamiento */ }
      set({ visualizacion });
    },
    setColorArea: (colorArea) => {
      try { localStorage.setItem("sb-color-area", colorArea); } catch { /* sin almacenamiento */ }
      set({ colorArea });
    },
    // Elegir una paleta descarta los colores cambiados a mano
    setPaletaColores: (paletaColores) => { guardarColores(paletaColores, {}); set({ paletaColores, coloresPersonal: {} }); },
    setColorElemento: (k, color) => {
      const coloresPersonal = { ...get().coloresPersonal, [k]: color };
      guardarColores(get().paletaColores, coloresPersonal);
      set({ coloresPersonal });
    },
    setMensaje: (mensaje) => set({ mensaje }),

    inicializar: async () => {
      backend.alProgreso((m) => set({ progreso: m.hecho >= m.total ? null : m }));
      await ocupado("Conectando con el motor de diseño…", async () => {
        const armado = await backend.configDefault();
        set((s) => ({ config: { ...s.config, armado: { ...s.config.armado, ...armado } } }));
        await useColumnStore.getState().inicializar();
        sistemaAColumnas(get().config);
      });
      await get().cargarModelo("demo");
    },

    cargarModelo: async (fuente, op = {}) => {
      const conAux = !!(op.usar_articulado_vg || op.usar_corregido_axiales);
      const ed = await ocupado(fuente === "demo" ? "Cargando modelo de ejemplo…"
        : conAux ? "Corriendo modelos auxiliares en ETABS (copias del .EDB); puede tardar varios minutos…"
        : "Importando modelo de ETABS (geometría y fuerzas)…",
        () => backend.cargarModelo(fuente, op));
      if (!ed) return false;
      useColumnStore.getState().reiniciar();
      const inf = ed.info ?? {};
      const avisos = inf.advertencias?.length ?? 0;
      const avisosMat = inf.avisos_materiales ?? [];
      // Modelo recién cargado: la 3D sin extruir y con transparencia (la planta no cambia)
      const vistaEtabs = (q: Vista): Partial<Visibilidad> => (q.tipo === "3d" ? { ext: false, trsp: true } : {});
      set({
        edificio: ed, edificioOriginal: ed, seccionesExcluidas: [], proyecto: { ruta: null, nombre: null, cambios: false },
        nivel: ed.niveles[ed.niveles.length - 1].nombre, disenos: {}, resumen: {}, ediciones: {},
        edicionesEstribos: {}, armadoFijo: {}, lapizPrevio: {}, ignoradas: {}, casosDeflexion: {}, historial: {}, vigaActiva: null, vigaHover: null, detalladoAbierto: false, pestanaIzq: "planta",
        ejeElevacion: null, offsetsApoyos: {}, columnaMovil: null, elementoActivo: null, columnaAbierta: false, muroAbierto: false, zapataAbierta: false, modoDiseno: "vigas",
        visible: { ...get().visible, p: false },
        // De ETABS: dos ventanas, la planta a la izquierda y la 3D a la derecha (el escritorio se rearma al importar)
        ...(ed.fuente === "etabs" ? {
          vistas: [
            { id: "vista-1", tipo: "planta" as TipoVista, visible: { ...(get().vistas.find((q) => q.tipo === "planta")?.visible ?? VISIBLE_INICIAL), p: false }, nivel: ed.niveles[ed.niveles.length - 1].nombre, eje: null, caja: null },
            { id: "vista-2", tipo: "3d" as TipoVista, visible: VISIBLE_3D_INICIAL, nivel: ed.niveles[ed.niveles.length - 1].nombre, eje: null, caja: null },
          ],
          vistaActiva: "vista-1",
        } : {
          vistas: get().vistas.map((q) => ({ ...q, tipo: q.tipo === "elevacion" ? "planta" as TipoVista : q.tipo, nivel: ed.niveles[ed.niveles.length - 1].nombre, eje: null, caja: null, visible: { ...q.visible, p: false, ...vistaEtabs(q) } })),
        }),
        mensaje: ed.fuente === "demo"
          ? `Importado de MODELO DEMO: ${ed.vigas.length} pórticos. ` +
            "Combinaciones E.060 armadas en el programa (CM: CM | CV: CV | SX: SISMO X | SY: SISMO Y)."
          : (avisosMat.length ? `⚠ f'c: ${avisosMat.map((a) => a.charAt(0).toUpperCase() + a.slice(1)).join(" ")} ` : "") +
            `Importado de ETABS: ${ed.nombre} · ${ed.niveles.length} pisos · ${ed.vigas.length} pórticos diseñables` +
            ` (+${ed.vigas_secundarias?.length ?? 0} vigas secundarias) · ${ed.columnas.length} columnas · ` +
            `envolvente: ${inf.combo_envolvente ?? "—"} · servicio: ${inf.combo_servicio ?? "—"}` +
            (inf.modelos_auxiliares ? ` · modelos auxiliares: ${[inf.modelos_auxiliares.articulado_vg ? "Vg articulado" : "",
              inf.modelos_auxiliares.corregido_axiales ? (inf.modelos_auxiliares.metodo_gravedad === "apoyos_z" ? "gravedad con apoyos Z" : "gravedad con EA rigidizado") : ""]
              .filter(Boolean).join(" + ")} (${Math.round(inf.modelos_auxiliares.tiempo_total_s ?? 0)} s)` : "") +
            (inf.modelos_auxiliares?.corregido_axiales && inf.modelos_auxiliares.metodo_gravedad === "apoyos_z" ? " · con apoyos fijos en Z, las columnas usan las fuerzas del modelo base" : "") +
            (avisos ? ` · ${avisos} advertencias` : ""),
      });
      return true;
    },

    setNivel: (nivel) => set({ nivel }),
    moverNivel: (delta) => {
      const { edificio, nivel } = get();
      if (!edificio) return;
      const i = edificio.niveles.findIndex((n) => n.nombre === nivel);
      const j = Math.min(edificio.niveles.length - 1, Math.max(0, i + delta));
      set({ nivel: edificio.niveles[j].nombre });
    },
    setFiltroNiveles: (filtroNiveles) => set({ filtroNiveles }),
    toggleVisible: (k) => {
      set((s) => {
        if (k === "p" && s.modoDiseno === "vigas") return {};   // la axial solo se muestra en columnas y muros
        const actual = { ...VISIBLE_INICIAL, ...s.visible };
        const visible = { ...actual, [k]: !actual[k] };
        // M33, V22 y P son excluyentes: se muestra un solo diagrama a la vez
        if (visible[k] && (k === "m33" || k === "v22" || k === "m22" || k === "v33" || k === "p")) {
          for (const otro of ["m33", "v22", "m22", "v33", "p"] as const) if (otro !== k) visible[otro] = false;
        }
        return { visible, vistas: s.vistas.map((q) => (q.id === s.vistaActiva ? { ...q, visible } : q)) };
      });
      // Ver el armado 3D no diseña nada: muestra lo ya diseñado; la vista 3D ofrece «Diseñar faltantes»
    },
    setModoDiseno: (pedido) => set((s) => {
      // Un modo en desarrollo apagado (src/lib/funciones.ts) vuelve a vigas
      const modoDiseno: ModoDiseno = modoDisponible(pedido) ? pedido : "vigas";
      // Un solo diseño a la vez: la pestaña del otro se cierra, sin borrar diseños ni ediciones
      const detalladoAbierto = s.detalladoAbierto && modoDiseno === "vigas";
      const columnaAbierta = s.columnaAbierta && modoDiseno === "columnas";
      const muroAbierto = s.muroAbierto && modoDiseno === "placas";
      const zapataAbierta = s.zapataAbierta && modoDiseno === "cimentacion";
      const cerrada = (s.pestanaIzq === "detallado" && !detalladoAbierto) || (s.pestanaIzq === "columna" && !columnaAbierta)
        || (s.pestanaIzq === "muro" && !muroAbierto) || (s.pestanaIzq === "zapata" && !zapataAbierta);
      return {
        modoDiseno, elementoActivo: null, vigaHover: null, columnaMovil: null, detalladoAbierto, columnaAbierta, muroAbierto, zapataAbierta,
        // Cimentación: al frente la planta, que pasa a mostrar la base del edificio
        ...(cerrada || modoDiseno === "cimentacion" ? { pestanaIzq: "planta" as PestanaIzq } : {}),
        visible: modoDiseno === "vigas" ? { ...s.visible, p: false } : s.visible,
        vistas: modoDiseno === "vigas" ? s.vistas.map((q) => ({ ...q, visible: { ...q.visible, p: false } })) : s.vistas,
        mensaje: modoDiseno === "vigas" ? "Diseño de vigas: clic en un tramo para ver su armado."
          : modoDiseno === "columnas" ? "Diseño de columnas: clic en una columna para abrir su diseño."
          : modoDiseno === "placas" ? "Diseño de placas: clic en un muro de concreto para abrir su diseño (P-M2-M3, M-φ y E.060)."
          : modoDiseno === "cimentacion" ? "Cimentación: planta de la base. Dibuje zapatas y vigas, o use Proponer; Verificar y Optimizar están en la cinta inferior."
          : `Diseño de ${NOMBRE_MODO[modoDiseno]}: clic en un muro para seleccionarlo.`,
      };
    }),
    seleccionarElemento: (clave) => {
      const { edificio, modoDiseno } = get();
      // ETABS numera barras y áreas por separado: la columna 16 y el muro 16 son elementos distintos
      const id = clave.slice(clave.indexOf(":") + 1);
      if (clave.startsWith("columna:")) {
        set((s) => ({ maximizarColumna: s.maximizarColumna + 1 }));
        void get().abrirColumna(id);
        return;
      }
      if (clave.startsWith("placa:") && modoDiseno === "placas") {
        const pl = edificio?.placas.find((p) => p.id === id);
        if (pl && (pl.material ?? "concreto") === "concreto") {
          set((s) => ({ maximizarColumna: s.maximizarColumna + 1 }));
          void get().abrirMuro(id);
          return;
        }
      }
      const el = clave.startsWith("columna:") ? edificio?.columnas.find((c) => c.id === id) : edificio?.placas.find((p) => p.id === id);
      if (!el) return;
      const fuerzas = lineasFuerzas(el.fuerzas).join(" · ");
      set({ elementoActivo: clave, mensaje: `${el.label}${el.seccion ? ` · ${el.seccion}` : ""}${fuerzas ? ` · ${fuerzas}` : ""} · el diseño de ${NOMBRE_MODO[modoDiseno]} no está disponible en esta app.` });
    },
    toggleVistaDetalle: (k) => set((s) => ({ vistaDetalle: { ...s.vistaDetalle, [k]: !s.vistaDetalle[k] } })),
    abrirColumna: async (id) => {
      const col = get().edificio?.columnas.find((c) => c.id === id);
      // Al abrir el panel, la sección se ve en ARMADO (la vista de trabajo); AUTOCAD se elige después
      if (!get().columnaAbierta) useColumnStore.getState().setCapaSeccion("armado");
      set({ columnaAbierta: true, pestanaIzq: "columna", elementoActivo: `columna:${id}`, ...(col?.nivel ? { nivel: col.nivel } : {}) });
      try {
        const r = await useColumnStore.getState().seleccionar(id);
        if (r) {
          set({ mensaje: `${r.label} (${r.nivel}) · ${r.seccion.designacion} · ${r.seccion.texto_acero} · ` +
            `D/C ${r.estado.dc_max.toFixed(2)} · ${estadoColumna(r).texto} · extremo ${r.extremo === "inf" ? "inferior" : "superior"}` });
        }
      } catch (e) {
        set({ mensaje: `Columna ${col?.label ?? id}: ${e instanceof Error ? e.message : String(e)}` });
      }
    },
    abrirMuro: async (idPlaca) => {
      const pl = get().edificio?.placas.find((p) => p.id === idPlaca);
      if (!pl) return;
      const nivel = pl.nivel ?? get().nivel;
      const idMuro = `${nivel}|${pl.label}`;
      // El pier entero (todos sus paños) queda activo en la planta y la 3D
      const abierto = get().muroAbierto;
      set({ muroAbierto: true, pestanaIzq: "muro", elementoActivo: clavePierDe(get().edificio?.placas ?? [], idPlaca), nivel });
      const { useMuroStore } = await import("./useMuroStore");
      if (!abierto) useMuroStore.getState().setModoLienzo("armado");   // al abrir: BORDES · Estribos (el armado)
      await useMuroStore.getState().seleccionar(idMuro);
      const ms = useMuroStore.getState();
      const r = ms.resultados[idMuro];
      set({ mensaje: r ? `Muro ${pl.label} (${nivel}) · D/C flexión ${r.resumen.dc_flexion.toFixed(2)} · corte ${r.resumen.dc_corte.toFixed(2)}`
        + ` · ${r.resumen.requiere_bordes ? "requiere elementos de borde" : "sin elementos de borde"} · ${r.resumen.cumple ? "Cumple" : "No cumple"}`
        : `Muro ${pl.label} (${nivel}): ${ms.errores[idMuro] || "sin diseño"}` });
    },
    abrirZapata: () => set({ zapataAbierta: true, pestanaIzq: "zapata" }),
    setPestanaIzq: (pestanaIzq) => set({ pestanaIzq }),
    cerrarPestana: (p) => {
      if (p === "zapata") set({ zapataAbierta: false, pestanaIzq: "planta" });
      else if (p === "muro") set({ muroAbierto: false, pestanaIzq: get().detalladoAbierto ? "detallado" : get().columnaAbierta ? "columna" : "planta" });
      else if (p === "columna") set({ columnaAbierta: false, pestanaIzq: get().detalladoAbierto ? "detallado" : "planta" });
      else if (p === "detallado") set({ detalladoAbierto: false, pestanaIzq: get().columnaAbierta ? "columna" : "planta" });
      conVista();
    },
    abrirVista3D: () => get().setTipoVista("3d"),
    setVigaHover: (vigaHover) => set({ vigaHover }),

    seleccionarViga: async (id, abrirDetalle = true) => {
      const { edificio, disenos, config, gruposPisos, gruposEjes } = get();
      const v = vigaDe(edificio, id);
      if (!edificio || !v) return;
      if (get().modo === "navegador" && edificio.fuente === "etabs") {
        set({ vigaActiva: id, nivel: v.nivel, mensaje: `${v.label}: el diseño de pórticos de ETABS requiere la app de escritorio (motor Python).` });
        return;
      }
      set({ vigaActiva: id, nivel: v.nivel, ...(abrirDetalle ? { detalladoAbierto: true, pestanaIzq: "detallado" } : {}) });
      if (disenos[id]) return;
      const ids = idsGrupo(edificio, v, gruposPisos, gruposEjes);
      const fijo = get().armadoFijo[id];
      const pl = await ocupado(`Diseñando ${v.label}…`, () =>
        ids.length > 1 ? backend.disenarGrupo(ids, config, fijo, sistemasEspeciales(config, edificio)) : backend.disenarViga(id, config, fijo, sistemasEspeciales(config, edificio)));
      if (!pl) return;
      const nuevos: Record<string, PayloadDiseno> = {};
      const nuevosRes: Record<string, ResumenDisenoViga> = {};
      (pl.grupo ?? [id]).forEach((k) => {
        nuevos[k] = pl;
        nuevosRes[k] = {
          id_viga: k,
          aprobado: pl.resumen_diseno.aprobado,
          fallan: pl.resumen_diseno.resumen_verificaciones.fallan,
          total: pl.resumen_diseno.resumen_verificaciones.total,
          advertencias: pl.resumen_diseno.advertencias.length,
        };
      });
      set((s) => ({
        disenos: { ...s.disenos, ...nuevos },
        resumen: { ...s.resumen, ...nuevosRes },
        mensaje: `${v.label}: ${pl.resumen_diseno.aprobado ? "OK" : "No verifica"} · ` +
          `${pl.resumen_diseno.resumen_verificaciones.cumplen}/${pl.resumen_diseno.resumen_verificaciones.total} verificaciones` +
          (pl.grupo && pl.grupo.length > 1 ? ` · diseño típico con la envolvente de ${pl.grupo.length} pórticos` : ""),
      }));
    },

    moverViga: (delta) => {
      const { edificio, vigaActiva, vistaDetalle } = get();
      if (!edificio || !vigaActiva) return;
      const n = edificio.vigas.length;
      const i = edificio.vigas.findIndex((v) => v.id_viga === vigaActiva);
      if (!vistaDetalle.soloNoVerifica) {
        const j = (i + delta + n) % n;
        void get().seleccionarViga(edificio.vigas[j].id_viga);
        return;
      }
      const fallaViga = (id: string): boolean => vigaNoVerifica(get(), id);
      for (let paso = 1; paso <= n; paso++) {
        const idx = (i + delta * paso + n * 2) % n;
        const cand = edificio.vigas[idx].id_viga;
        if (fallaViga(cand)) {
          void get().seleccionarViga(cand);
          return;
        }
      }
      set({ mensaje: "Filtro «No verifica»: no hay otros pórticos diseñados que fallen. Use «Diseñar todo» (▶) para evaluar el edificio." });
    },

    setGravedadViga: async (id, soloGravedad) => {
      const { config, edificio, disenos, resumen } = get();
      const v = vigaDe(edificio, id);
      if (!v) return;
      // La decisión manual solo se guarda si se aparta de la regla automática (nivel o viga chata)
      const auto = motivoAutomatico(config, edificio, v) !== null;
      const gravedad = { ...(config.gravedad_vigas ?? {}) };
      if (soloGravedad === auto) delete gravedad[id];
      else gravedad[id] = soloGravedad;
      // Cambian sus reglas: su diseño y el de los pórticos con los que lo compartía (grupo típico) ya no valen
      const previo = disenos[id];
      const d = { ...disenos }, r = { ...resumen };
      Object.keys(d).forEach((k) => { if (k === id || (previo && d[k] === previo)) { delete d[k]; delete r[k]; } });
      set({ config: { ...config, gravedad_vigas: gravedad }, disenos: d, resumen: r, proyecto: { ...get().proyecto, cambios: true } });
      if (get().vigaActiva === id) await get().seleccionarViga(id);
      set({ mensaje: `${v.label}: ${soloGravedad ? "solo por gravedad (sin requisitos sísmicos del cap. 21)" : "diseño sísmico de su dirección"}.` });
    },

    redisenarActiva: async () => {
      const id = get().vigaActiva;
      if (!id) return;
      set((s) => {
        const d = { ...s.disenos };
        delete d[id];
        return { disenos: d };
      });
      await get().seleccionarViga(id);
    },

    completarArmado: async () => {
      const id = get().vigaActiva;
      const pl = id ? get().disenos[id] : undefined;
      if (!id || !pl) {
        set({ mensaje: "Lápiz mágico: seleccione y diseñe una viga primero." });
        return;
      }
      if (modoBackend() !== "electron") {
        set({ mensaje: "Lápiz mágico: completar el diseño usa el motor Python y requiere la app de escritorio." });
        return;
      }
      const ed = get().ediciones[id] ?? {};
      const previo = get().armadoFijo[id];
      if (!Object.keys(ed).length && !previo) {
        set({ mensaje: "Lápiz mágico: cambie primero alguna barra (corrida, bastón o balancín); el resto se diseña alrededor de sus cambios." });
        return;
      }
      // Lo quitado (cantidad 0) no vuelve: su zona queda sin bastón o balancín y la cubren las otras barras
      const prohibidas = [...(previo?.prohibidas ?? [])];
      pl.barras_despiece.forEach((b) => {
        if (ed[b.id_barra]?.cantidad !== 0 || b.tipo.startsWith("CORRIDA")) return;
        const z = b.apoyo_idx !== null ? { cara: b.cara, apoyo_idx: b.apoyo_idx } : b.tramo_idx !== null ? { cara: b.cara, tramo_idx: b.tramo_idx } : null;
        if (z && !prohibidas.some((q) => q.cara === z.cara && q.apoyo_idx === z.apoyo_idx && q.tramo_idx === z.tramo_idx)) prohibidas.push(z);
      });
      const enZonaProhibida = (b: BarraDespiece): boolean => !b.tipo.startsWith("CORRIDA") && prohibidas.some((z) => z.cara === b.cara &&
        ((z.apoyo_idx != null && z.apoyo_idx === b.apoyo_idx) || (z.tramo_idx != null && b.apoyo_idx === null && z.tramo_idx === b.tramo_idx)));
      // Fijas: lo editado o agregado, lo fijado en una pasada anterior y lo que el usuario dejó junto a una barra que quitó
      const rec = recalcularCapacidad(pl, ed, get().edicionesEstribos[id] ?? {});
      const barras = barrasParaMotor(rec.barras, ed, (b) => !!ed[b.id_barra] || !!b.fija || enZonaProhibida(b));
      const fijo: ArmadoFijo = { barras, prohibidas };
      const grupo = pl.grupo ?? [id];
      const antes = { disenos: get().disenos, ediciones: get().ediciones, armadoFijo: get().armadoFijo, historial: get().historial };
      // Para «Deshacer»: lo de cada pórtico del grupo tal como estaba antes del lápiz
      const antesLapiz: InstantaneaLapiz = { disenos: {}, ediciones: {}, armadoFijo: {}, historial: {} };
      grupo.forEach((k) => {
        if (antes.disenos[k]) antesLapiz.disenos[k] = antes.disenos[k];
        antesLapiz.ediciones[k] = antes.ediciones[k] ?? {};
        antesLapiz.armadoFijo[k] = antes.armadoFijo[k];
        antesLapiz.historial[k] = antes.historial[k];
      });
      // Las ediciones de barras pasan al armado fijo; las de estribos se conservan. El deshacer no cruza un rediseño.
      set((s) => {
        const disenos = { ...s.disenos }, ediciones = { ...s.ediciones }, armadoFijo = { ...s.armadoFijo }, historial = { ...s.historial };
        grupo.forEach((k) => { delete disenos[k]; ediciones[k] = {}; armadoFijo[k] = fijo; delete historial[k]; });
        return { disenos, ediciones, armadoFijo, historial };
      });
      await get().seleccionarViga(id);
      const nuevo = get().disenos[id];
      if (!nuevo) {
        set({ ...antes, mensaje: `Lápiz mágico: no se pudo completar el diseño; se restauró el armado anterior. ${get().error ?? ""}` });
        return;
      }
      const rv = nuevo.resumen_diseno.resumen_verificaciones;
      set((s) => ({
        lapizPrevio: { ...s.lapizPrevio, ...Object.fromEntries(grupo.map((k) => [k, antesLapiz])) },
        mensaje: `Lápiz mágico: ${barras.length} barra(s) fijada(s)` + (prohibidas.length ? `, ${prohibidas.length} zona(s) sin bastón/balancín` : "") +
          ` · resto rediseñado · ${rv.cumplen}/${rv.total} verificaciones · Ctrl+Z para volver`,
      }));
    },

    disenarTodo: async () => {
      const { edificio, config, gruposPisos, gruposEjes } = get();
      if (!edificio) return;
      if (get().modo === "navegador" && edificio.fuente === "etabs") {
        set({ mensaje: "Diseñar el modelo de ETABS requiere la app de escritorio (motor Python)." });
        return;
      }
      const t0 = performance.now();
      const res = await ocupado(`Diseñando ${edificio.vigas.length} pórticos…`, () =>
        backend.disenarTodo(edificio.vigas.map((v) => v.id_viga), config, gruposDiseno(edificio, gruposPisos, gruposEjes), sistemasEspeciales(config, edificio)));
      if (!res) return;
      const resumen = Object.fromEntries(res.map((r) => [r.id_viga, r]));
      const fallan = res.filter((r) => !r.aprobado).length;
      const corr = res[0]?.corridas;
      set({
        resumen,
        mensaje: `${res.length} pórticos · ${((performance.now() - t0) / 1000).toFixed(1)} s · ` +
          (corr ? `corridas ${corr.sup}, ${corr.inf} · ` : "") +
          (fallan ? `${fallan} pórticos no verifican` : "todos verifican"),
      });
    },

    editarBarra: (idBarra, e) => {
      const id = get().vigaActiva;
      if (!id) return;
      set((s) => ({
        historial: guardarHistorial(id),
        ediciones: { ...s.ediciones, [id]: { ...(s.ediciones[id] ?? {}), [idBarra]: e } },
      }));
      sincronizarGrupo(id);
      estribosConBarras(id);
    },
    quitarEdicion: (idBarra) => {
      const id = get().vigaActiva;
      if (!id || !get().ediciones[id]?.[idBarra]) return;
      set((s) => {
        const resto = { ...(s.ediciones[id] ?? {}) };
        delete resto[idBarra];
        return { historial: guardarHistorial(id), ediciones: { ...s.ediciones, [id]: resto } };
      });
      sincronizarGrupo(id);
      estribosConBarras(id);
    },
    editarEstribo: (tramoIdx, e) => {
      const id = get().vigaActiva;
      if (!id) return;
      set((s) => ({
        historial: guardarHistorial(id),
        edicionesEstribos: { ...s.edicionesEstribos, [id]: { ...(s.edicionesEstribos[id] ?? {}), [tramoIdx]: e } },
      }));
      sincronizarGrupo(id);
    },
    quitarEdicionEstribo: (tramoIdx) => {
      const id = get().vigaActiva;
      if (!id || !get().edicionesEstribos[id]?.[tramoIdx]) return;
      set((s) => {
        const resto = { ...(s.edicionesEstribos[id] ?? {}) };
        delete resto[tramoIdx];
        return { historial: guardarHistorial(id), edicionesEstribos: { ...s.edicionesEstribos, [id]: resto } };
      });
      sincronizarGrupo(id);
    },
    restablecerEdiciones: () => {
      const id = get().vigaActiva;
      if (!id) return;
      set((s) => {
        // También descarta el armado fijado con el lápiz mágico: el rediseño vuelve a la propuesta del programa
        const armadoFijo = { ...s.armadoFijo };
        (s.disenos[id]?.grupo ?? [id]).forEach((k) => delete armadoFijo[k]);
        return {
          historial: guardarHistorial(id),
          ediciones: { ...s.ediciones, [id]: {} },
          edicionesEstribos: { ...s.edicionesEstribos, [id]: {} },
          armadoFijo,
        };
      });
      sincronizarGrupo(id);
      estribosConBarras(id);
    },
    deshacer: () => {
      const id = get().vigaActiva;
      const h = id ? get().historial[id] : undefined;
      // Sin ediciones que deshacer después del lápiz mágico: se vuelve al armado de antes del lápiz
      const lapiz = id ? get().lapizPrevio[id] : undefined;
      if (id && lapiz && (!h || h.pasado.length === 0)) {
        set((s) => {
          const disenos = { ...s.disenos }, ediciones = { ...s.ediciones }, armadoFijo = { ...s.armadoFijo }, historial = { ...s.historial };
          const lapizPrevio = { ...s.lapizPrevio };
          Object.keys(lapiz.ediciones).forEach((k) => {
            if (lapiz.disenos[k]) disenos[k] = lapiz.disenos[k]; else delete disenos[k];
            ediciones[k] = lapiz.ediciones[k];
            const af = lapiz.armadoFijo[k];
            if (af) armadoFijo[k] = af; else delete armadoFijo[k];
            const hk = lapiz.historial[k];
            if (hk) historial[k] = hk; else delete historial[k];
            delete lapizPrevio[k];
          });
          return { disenos, ediciones, armadoFijo, historial, lapizPrevio, mensaje: "Lápiz mágico deshecho: se volvió al armado anterior." };
        });
        return;
      }
      if (!id || !h || h.pasado.length === 0) return;
      const previo = h.pasado[h.pasado.length - 1];
      const act = instantanea(id);
      set((s) => ({
        ediciones: { ...s.ediciones, [id]: previo.barras },
        edicionesEstribos: { ...s.edicionesEstribos, [id]: previo.estribos },
        historial: { ...s.historial, [id]: { pasado: h.pasado.slice(0, -1), futuro: [act, ...h.futuro] } },
      }));
      sincronizarGrupo(id);
      estribosConBarras(id);
    },
    rehacer: () => {
      const id = get().vigaActiva;
      const h = id ? get().historial[id] : undefined;
      if (!id || !h || h.futuro.length === 0) return;
      const sig = h.futuro[0];
      const act = instantanea(id);
      set((s) => ({
        ediciones: { ...s.ediciones, [id]: sig.barras },
        edicionesEstribos: { ...s.edicionesEstribos, [id]: sig.estribos },
        historial: { ...s.historial, [id]: { pasado: [...h.pasado, act], futuro: h.futuro.slice(1) } },
      }));
      sincronizarGrupo(id);
      estribosConBarras(id);
    },

    aplicarConfig: async (config) => {
      const antes = get().config;
      set({ config, disenos: {}, resumen: {}, modal: null });
      if (antes.sistema_x !== config.sistema_x || antes.sistema_y !== config.sistema_y) sistemaAColumnas(config);
      const id = get().vigaActiva;
      if (get().modo === "navegador") {
        set({ mensaje: "Modo navegador: los diseños son precalculados con la configuración por defecto. Use la app de escritorio para rediseñar." });
      }
      if (id) await get().seleccionarViga(id, false);
    },

    aplicarGrupos: async (gruposPisos, gruposEjes) => {
      // Otra envolvente, otro armado: los resultados y ediciones anteriores ya no valen
      const ed = get().edificio;
      const grupos = ed ? gruposDiseno(ed, gruposPisos, gruposEjes) : [];
      set({
        gruposPisos, gruposEjes, disenos: {}, resumen: {}, ediciones: {}, edicionesEstribos: {}, armadoFijo: {}, lapizPrevio: {}, historial: {}, modal: null,
        mensaje: grupos.length ? `${grupos.length} grupos típicos: ${grupos.reduce((a, g) => a + g.length, 0)} pórticos se diseñan con la envolvente de su grupo.` : "Sin pisos ni ejes típicos: cada pórtico se diseña aparte.",
      });
      const id = get().vigaActiva;
      if (id) await get().seleccionarViga(id, false);
    },

    enviarAutocad: async (estilos, alcance = { tipo: "viga" }) => {
      const datos = payloadsAlcance(estilos, alcance);
      if (!datos.length) return;
      const r = await ocupado("Enviando a AutoCAD: haga clic en el punto de inserción…",
        () => (datos.length > 1 ? backend.enviarAutocadVigas(datos) : backend.enviarAutocad(datos[0])));
      if (r) set({ mensaje: r.mensaje });
    },

    guardarDxf: async (estilos, alcance = { tipo: "viga" }) => {
      const datos = payloadsAlcance(estilos, alcance);
      if (!datos.length) return;
      const r = await ocupado("Generando el plano .dxf…", () => (datos.length > 1 ? backend.exportarDxfVigas(datos) : backend.exportarDxf(datos[0])));
      if (!r) return;
      if (!r.generado || !r.contenido) { set({ mensaje: r.mensaje }); return; }
      const nombre = `${(datos.length > 1 ? "Vigas" : vigaDe(get().edificio, get().vigaActiva)?.label ?? "viga").replace(/[\/:*?"<>|]/g, "_")}${alcance.tipo === "tramo" ? ` tramo ${alcance.tramo + 1}` : ""}.dxf`;
      const ruta = await backend.guardarArchivo(nombre, r.contenido, { nombre: "Dibujo DXF", extensiones: ["dxf"] });
      set({ mensaje: ruta ? `Plano guardado: ${ruta}` : "Guardado cancelado." });
    },

    abrirElevacion: (idViga) => {
      const { edificio, vigaActiva, vigaHover } = get();
      const v = vigaDe(edificio, idViga ?? vigaActiva ?? vigaHover);
      if (!v) {
        set({ mensaje: "Seleccione una viga en la planta para ver la elevación de su eje (doble clic sobre la viga)." });
        return;
      }
      // Doble clic en la planta: esa ventana se conserva y la elevación va en otra (o en la que ya hay)
      const eje = { eje: v.eje, direccion: v.direccion };
      set({ vigaActiva: v.id_viga, ejeElevacion: eje });
      const ya = get().vistas.find((q) => q.tipo === "elevacion");
      if (!ya) { get().nuevaVista("elevacion", eje); return; }
      const vistas = get().vistas.map((q) => (q.id === ya.id ? { ...q, eje } : q));
      set({ vistas, ...activar(vistas.find((q) => q.id === ya.id)!, get()) });
    },
    abrirElevacionEje: (eje, direccion) => get().setTipoVista("elevacion", { eje, direccion }),
    alternarColumnaMovil: (id) => set((s) => ({ columnaMovil: id !== null && s.columnaMovil !== id ? id : null })),
    moverColumna: (id, dx, dy, detalle) => set((s) => {
      const col = s.edificio?.columnas.find((c) => c.id === id);
      if (!col || !s.edificio) return {};
      const todos = s.filtroNiveles === "todos";
      const ids = todos ? s.edificio.columnas.filter((c) => Math.hypot(c.x - col.x, c.y - col.y) < 0.02).map((c) => c.id) : [id];
      const offsetsApoyos = { ...s.offsetsApoyos };
      ids.forEach((k) => {
        const o = offsetsApoyos[k] ?? { dx: 0, dy: 0 };
        offsetsApoyos[k] = { dx: o.dx + dx, dy: o.dy + dy };
      });
      const n = offsetsApoyos[id];
      return {
        offsetsApoyos,
        mensaje: `${col.label} desplazada (Δx = ${n.dx.toFixed(2)} m, Δy = ${n.dy.toFixed(2)} m) ${todos ? `en todos los niveles (${ids.length})` : "solo en este nivel"}` +
          `${detalle ? `, alineada: ${detalle}` : ""}. Es para planos y vistas, no cambia el diseño. Para restablecerla: Editar > Restablecer columnas movidas.`,
      };
    }),
    restablecerApoyos: () => set({ offsetsApoyos: {}, mensaje: "Columnas restablecidas a su posición del modelo." }),
    abrirCorte: (corteBarra) => set({ corteBarra, modal: "corte" }),

    aplicarSeccionesExcluidas: (excluidas) => {
      const { edificioOriginal, vigaActiva } = get();
      if (!edificioOriginal) return;
      const ed = filtrarEdificioPorSecciones(edificioOriginal, new Set(excluidas));
      const sigue = ed.vigas.some((v) => v.id_viga === vigaActiva);
      set({
        seccionesExcluidas: excluidas, edificio: ed, modal: null,
        ...(sigue ? {} : { vigaActiva: null, detalladoAbierto: false, pestanaIzq: "planta" as PestanaIzq }),
        mensaje: excluidas.length
          ? `Secciones quitadas del modelo: ${excluidas.join(", ")} · ${ed.vigas.length} pórticos diseñables.`
          : `Todas las secciones activas · ${ed.vigas.length} pórticos diseñables.`,
      });
    },

    disenarFaltantes: async () => {
      const { edificio, config, gruposPisos, gruposEjes } = get();
      if (!edificio) return;
      if (get().modo === "navegador" && edificio.fuente === "etabs") {
        set({ mensaje: "Diseñar todas las vigas de ETABS requiere la app de escritorio (motor Python)." });
        return;
      }
      const faltan = edificio.vigas.filter((v) => !get().disenos[v.id_viga]);
      if (!faltan.length) return;
      set({ ocupado: true, error: null });
      const total = edificio.vigas.length;
      try {
        for (const v of faltan) {
          if (get().disenos[v.id_viga]) continue;   // ya diseñado como parte de un grupo típico
          set({ mensaje: `Diseñando todas las vigas (${total - faltan.length + faltan.indexOf(v) + 1}/${total})…` });
          const ids = idsGrupo(edificio, v, gruposPisos, gruposEjes);
          const sis = sistemasEspeciales(config, edificio);
          const pl = ids.length > 1 ? await backend.disenarGrupo(ids, config, undefined, sis) : await backend.disenarViga(v.id_viga, config, undefined, sis);
          const nuevos: Record<string, PayloadDiseno> = {};
          (pl.grupo ?? [v.id_viga]).forEach((k) => { nuevos[k] = pl; });
          set((s) => ({ disenos: { ...s.disenos, ...nuevos } }));
        }
        set({ mensaje: `Todas las vigas diseñadas: ${total} pórticos.` });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        set({ error: msg, mensaje: `Error: ${msg}` });
      } finally {
        set({ ocupado: false });
      }
    },

    abrirAyuda: (temaAyuda) => set({ temaAyuda, modal: "ayuda" }),
    abrirModal: (modal, destino = null) => set(modal === "memoria"
      // Sin destino (botones y menús): la memoria de todo el pórtico; el punto y el tramo se piden desde el detallado
      ? { modal, memoria: destino === null ? { tipo: "viga" } : typeof destino === "object" ? destino : { tipo: "punto", x: destino } }
      : { modal }),
    cerrarModal: () => set({ modal: null }),
  };
});

// El nivel actual es uno solo para las ventanas de planta y 3D: al cambiarlo desde la planta, la 3D o la barra de
// herramientas, el plano de referencia de la 3D y la planta quedan en el mismo nivel (la elevación no usa nivel).
useBeamStore.subscribe((s, prev) => {
  if (s.nivel === prev.nivel && s.vistas === prev.vistas) return;
  if (s.vistas.some((q) => q.tipo !== "elevacion" && q.nivel !== s.nivel)) {
    useBeamStore.setState({ vistas: s.vistas.map((q) => (q.tipo !== "elevacion" && q.nivel !== s.nivel ? { ...q, nivel: s.nivel } : q)) });
  }
});
