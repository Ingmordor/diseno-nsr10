// Modelo de la cimentación: zapatas y vigas de cimentación dibujadas en la planta de la base, sus secciones (zapata:
// espesor; viga: b × h), la configuración del suelo y el último resultado del motor (Proponer / Verificar /
// Optimizar). Se modelan desde su cara superior, en la base del edificio, hacia abajo. Todo es serializable a JSON y se
// guarda con el proyecto (el resultado no: se vuelve a verificar).
//
// Unidades: m.

import { create } from "zustand";
import { backend } from "../api/backend";
import {
  CONFIG_CIMENTACION_DEFECTO, type ConfiguracionCimentacion, type ModeloCimentacionMotor, type ResultadoCimentacion,
  type SeccionVigaCim, type SeccionZapata,
} from "../types/cimentacionDTO";

export type TipoZapata = "aislada" | "esquinera" | "perimetral" | "combinada";

export const NOMBRE_TIPO_ZAPATA: Record<TipoZapata, string> = {
  aislada: "Aislada", esquinera: "Esquinera", perimetral: "Perimetral", combinada: "Combinada",
};

/** Espesor de la cimentación en los alzados cuando no hay zapata dibujada (m). */
export const ESPESOR_ZAPATA = 0.75;
/** Lado de una zapata creada con un clic (m). */
export const LADO_ZAPATA = 1.0;
export const SECCION_ZAPATA_DEFECTO: SeccionZapata = { nombre: "Z-60", h: 0.60 };
export const SECCION_VIGA_DEFECTO: SeccionVigaCim = { nombre: "VC-40x70", b: 0.40, h: 0.70 };

export const nombreSeccionZapata = (h: number) => `Z-${Math.round(h * 100)}`;
export const nombreSeccionViga = (b: number, h: number) => `VC-${Math.round(b * 100)}x${Math.round(h * 100)}`;

/** Zapata rectangular, alineada con X e Y. ``espesor`` es el de su sección (se mantiene sincronizado). */
export interface Zapata {
  id: string;
  tipo: TipoZapata;
  x0: number; y0: number; x1: number; y1: number;
  seccion: string;
  espesor: number;
  /** Columnas que apoya (id). */
  columnas: string[];
  /** Placas que apoya (etiqueta del pier), según el motor. */
  placas?: string[];
  /** El tipo lo eligió el usuario: ya no se reclasifica al mover o estirar la zapata. */
  tipoManual?: boolean;
}

/** Viga de cimentación de eje a eje de dos columnas, con su resorte lineal; ``b`` y ``h`` son los de su sección. */
export interface VigaCimentacion {
  id: string;
  colA: string;
  colB: string;
  seccion: string;
  b: number;
  h: number;
  resorte: boolean;
}

export type HerramientaCim = "seleccionar" | "zapata_punto" | "zapata_rect" | "viga";

/** Resultado que se dibuja en la planta (como «Mostrar» de ETABS). */
export type MostrarCim = "modelo" | "presion" | "asentamiento" | "m11" | "m22" | "punzonamiento" | "corte" | "dc" | "armado" | "plano";

export const NOMBRE_MOSTRAR: Record<MostrarCim, string> = {
  modelo: "Modelo", presion: "Presión de contacto", asentamiento: "Asentamiento", m11: "Momento M11 (X)", m22: "Momento M22 (Y)",
  punzonamiento: "D/C punzonamiento", corte: "D/C corte", dc: "D/C máximo", armado: "Armado", plano: "Plano (AutoCAD)",
};

export interface ModeloCimentacion {
  zapatas: Zapata[];
  vigas: VigaCimentacion[];
  seccionesZapata: SeccionZapata[];
  seccionesViga: SeccionVigaCim[];
  config: ConfiguracionCimentacion;
}

export type AccionMotor = "proponer" | "verificar" | "optimizar";

/** Vistas del panel «Zapata». */
export type ModoZapata = "presiones" | "corte" | "punzonamiento" | "flexion" | "cad";

/** Lo que el motor necesita aparte del modelo: huellas físicas de las columnas de la base. */
export interface DatosMotor { huellas: Record<string, [number, number][]> }

interface Estado extends ModeloCimentacion {
  herramienta: HerramientaCim;
  /** Zapata o viga seleccionada (id). */
  seleccion: string | null;
  seccionZapataActiva: string;
  seccionVigaActiva: string;
  resultado: ResultadoCimentacion | null;
  /** Huella del modelo con el que se obtuvo el resultado: si cambia, el resultado queda «Sin verificar». */
  firmaResultado: string | null;
  mostrar: MostrarCim;
  comboPresion: string;          // "Envolvente" o una combinación de servicio
  calculando: AccionMotor | null;
  /** Zapata del panel «Zapata» y la vista que muestra. */
  zapataActiva: string | null;
  modoZapata: ModoZapata;
  setZapataActiva: (id: string | null) => void;
  setModoZapata: (m: ModoZapata) => void;
  setHerramienta: (h: HerramientaCim) => void;
  seleccionar: (id: string | null) => void;
  agregarZapata: (z: Omit<Zapata, "id" | "seccion" | "espesor">) => string;
  actualizarZapata: (id: string, cambios: Partial<Omit<Zapata, "id">>) => void;
  agregarViga: (colA: string, colB: string) => string | null;
  quitar: (id: string) => void;
  asignarSeccion: (id: string, seccion: string) => void;
  definirSecciones: (zapatas: SeccionZapata[], vigas: SeccionVigaCim[]) => void;
  setSeccionActiva: (tipo: "zapata" | "viga", nombre: string) => void;
  setConfig: (c: ConfiguracionCimentacion) => void;
  setMostrar: (m: MostrarCim) => void;
  setComboPresion: (c: string) => void;
  ejecutar: (accion: AccionMotor, datos: DatosMotor) => Promise<string>;
  /** Cimentación al SAFE abierto: «completo» (modelo nuevo) o «cargas». */
  exportarSafe: (modo: "completo" | "cargas", datos: DatosMotor) => Promise<string>;
  cargar: (m: Partial<ModeloCimentacion> | null | undefined) => void;
  reiniciar: () => void;
}

const nuevoId = (prefijo: string, usados: { id: string }[]) => {
  let k = usados.length + 1;
  while (usados.some((q) => q.id === `${prefijo}${k}`)) k++;
  return `${prefijo}${k}`;
};

/** Rectángulo con x0 < x1 e y0 < y1, redondeado al milímetro. */
export const normalizar = <T extends { x0: number; y0: number; x1: number; y1: number }>(z: T): T => {
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return { ...z, x0: r(Math.min(z.x0, z.x1)), x1: r(Math.max(z.x0, z.x1)), y0: r(Math.min(z.y0, z.y1)), y1: r(Math.max(z.y0, z.y1)) };
};

/** Modelo en el formato del motor. */
export function modeloMotor(s: ModeloCimentacion): ModeloCimentacionMotor {
  return {
    zapatas: s.zapatas.map((z) => ({ id: z.id, tipo: z.tipo, x0: z.x0, y0: z.y0, x1: z.x1, y1: z.y1, seccion: z.seccion, columnas: z.columnas,
      placas: z.placas ?? [], tipo_manual: !!z.tipoManual })),
    vigas: s.vigas.map((v) => ({ id: v.id, colA: v.colA, colB: v.colB, seccion: v.seccion, resorte: v.resorte })),
    secciones_zapata: s.seccionesZapata, secciones_viga: s.seccionesViga,
  };
}

/** Huella de todo lo que cambia el análisis: geometría, secciones y configuración. */
export const firmaModelo = (s: ModeloCimentacion): string => JSON.stringify([modeloMotor(s), s.config]);

const conSeccionZapata = (z: Omit<Zapata, "espesor"> & { espesor?: number }, secs: SeccionZapata[]): Zapata => {
  const s = secs.find((q) => q.nombre === z.seccion) ?? secs[0];
  return { ...z, seccion: s.nombre, espesor: s.h };
};
const conSeccionViga = (v: Omit<VigaCimentacion, "b" | "h"> & { b?: number; h?: number }, secs: SeccionVigaCim[]): VigaCimentacion => {
  const s = secs.find((q) => q.nombre === v.seccion) ?? secs[0];
  return { ...v, seccion: s.nombre, b: s.b, h: s.h };
};

const VACIO = {
  zapatas: [] as Zapata[], vigas: [] as VigaCimentacion[], seccionesZapata: [SECCION_ZAPATA_DEFECTO], seccionesViga: [SECCION_VIGA_DEFECTO],
  config: CONFIG_CIMENTACION_DEFECTO, seleccion: null, herramienta: "seleccionar" as HerramientaCim, resultado: null, firmaResultado: null,
  seccionZapataActiva: SECCION_ZAPATA_DEFECTO.nombre, seccionVigaActiva: SECCION_VIGA_DEFECTO.nombre,
};

export const useCimentacionStore = create<Estado>((set, get) => ({
  ...VACIO,
  mostrar: "modelo",
  comboPresion: "Envolvente",
  calculando: null,
  zapataActiva: null,
  modoZapata: "cad",
  setZapataActiva: (zapataActiva) => set({ zapataActiva }),
  setModoZapata: (modoZapata) => set({ modoZapata }),
  setHerramienta: (herramienta) => set({ herramienta, seleccion: herramienta === "seleccionar" ? get().seleccion : null }),
  seleccionar: (seleccion) => set({ seleccion }),
  agregarZapata: (z) => {
    const id = nuevoId("Z", get().zapatas);
    set((s) => ({ zapatas: [...s.zapatas, normalizar(conSeccionZapata({ ...z, id, seccion: s.seccionZapataActiva }, s.seccionesZapata))], seleccion: id }));
    return id;
  },
  actualizarZapata: (id, cambios) => set((s) => ({ zapatas: s.zapatas.map((z) => (z.id === id ? normalizar(conSeccionZapata({ ...z, ...cambios }, s.seccionesZapata)) : z)) })),
  agregarViga: (colA, colB) => {
    if (colA === colB) return null;
    const ya = get().vigas.find((v) => (v.colA === colA && v.colB === colB) || (v.colA === colB && v.colB === colA));
    if (ya) return ya.id;
    const id = nuevoId("VC", get().vigas);
    // Toda viga de cimentación nace con su resorte lineal (ks·b) en los tramos fuera de las zapatas
    set((s) => ({ vigas: [...s.vigas, conSeccionViga({ id, colA, colB, seccion: s.seccionVigaActiva, resorte: true }, s.seccionesViga)], seleccion: id }));
    return id;
  },
  quitar: (id) => set((s) => ({ zapatas: s.zapatas.filter((z) => z.id !== id), vigas: s.vigas.filter((v) => v.id !== id), seleccion: s.seleccion === id ? null : s.seleccion })),
  asignarSeccion: (id, seccion) => set((s) => ({
    zapatas: s.zapatas.map((z) => (z.id === id ? conSeccionZapata({ ...z, seccion }, s.seccionesZapata) : z)),
    vigas: s.vigas.map((v) => (v.id === id ? conSeccionViga({ ...v, seccion }, s.seccionesViga) : v)),
  })),
  definirSecciones: (sz, sv) => set((s) => {
    const z = sz.length ? sz : [SECCION_ZAPATA_DEFECTO], v = sv.length ? sv : [SECCION_VIGA_DEFECTO];
    return {
      seccionesZapata: z, seccionesViga: v,
      zapatas: s.zapatas.map((q) => conSeccionZapata(q, z)), vigas: s.vigas.map((q) => conSeccionViga(q, v)),
      seccionZapataActiva: z.some((q) => q.nombre === s.seccionZapataActiva) ? s.seccionZapataActiva : z[0].nombre,
      seccionVigaActiva: v.some((q) => q.nombre === s.seccionVigaActiva) ? s.seccionVigaActiva : v[0].nombre,
    };
  }),
  setSeccionActiva: (tipo, nombre) => set(tipo === "zapata" ? { seccionZapataActiva: nombre } : { seccionVigaActiva: nombre }),
  setConfig: (config) => set({ config }),
  setMostrar: (mostrar) => set({ mostrar }),
  setComboPresion: (comboPresion) => set({ comboPresion }),
  ejecutar: async (accion, datos) => {
    const s = get();
    set({ calculando: accion });
    try {
      const params = { modelo: modeloMotor(s), config: s.config, huellas: datos.huellas };
      if (accion === "verificar") {
        const resultado = await backend.cimentacionVerificar(params);
        set({ resultado, firmaResultado: firmaModelo(get()), mostrar: get().mostrar === "modelo" ? "dc" : get().mostrar });
        return resumen(resultado);
      }
      const r = accion === "proponer" ? await backend.cimentacionProponer(params) : await backend.cimentacionOptimizar(params);
      aplicarModeloMotor(r.modelo);
      set({ resultado: r.resultado, firmaResultado: firmaModelo(get()), mostrar: get().mostrar === "modelo" ? "dc" : get().mostrar });
      return resumen(r.resultado);
    } finally {
      set({ calculando: null });
    }
  },
  exportarSafe: async (modo, datos) => {
    const s = get();
    const r = await backend.cimentacionExportarSafe({ modelo: modeloMotor(s), config: s.config, huellas: datos.huellas, modo });
    return r.avisos?.length ? `${r.mensaje} ${r.avisos.slice(0, 3).join(" · ")}` : r.mensaje;
  },
  cargar: (m) => {
    const sz = m?.seccionesZapata?.length ? m.seccionesZapata : [SECCION_ZAPATA_DEFECTO];
    const sv = m?.seccionesViga?.length ? m.seccionesViga : [SECCION_VIGA_DEFECTO];
    // Proyectos anteriores: zapatas con espesor y vigas con b × h, sin sección
    (m?.zapatas ?? []).forEach((z) => { if (!z.seccion && !sz.some((q) => Math.abs(q.h - z.espesor) < 1e-6)) sz.push({ nombre: nombreSeccionZapata(z.espesor), h: z.espesor }); });
    (m?.vigas ?? []).forEach((v) => { if (!v.seccion && !sv.some((q) => Math.abs(q.b - v.b) < 1e-6 && Math.abs(q.h - v.h) < 1e-6)) sv.push({ nombre: nombreSeccionViga(v.b, v.h), b: v.b, h: v.h }); });
    const secZ = (z: Zapata) => z.seccion || sz.find((q) => Math.abs(q.h - z.espesor) < 1e-6)!.nombre;
    const secV = (v: VigaCimentacion) => v.seccion || sv.find((q) => Math.abs(q.b - v.b) < 1e-6 && Math.abs(q.h - v.h) < 1e-6)!.nombre;
    set({
      ...VACIO, seccionesZapata: sz, seccionesViga: sv, config: { ...CONFIG_CIMENTACION_DEFECTO, ...(m?.config ?? {}) },
      zapatas: (m?.zapatas ?? []).map((z) => normalizar(conSeccionZapata({ ...z, seccion: secZ(z) }, sz))),
      vigas: (m?.vigas ?? []).map((v) => conSeccionViga({ ...v, seccion: secV(v), resorte: v.resorte ?? true }, sv)),
      seccionZapataActiva: sz[0].nombre, seccionVigaActiva: sv[0].nombre,
    });
  },
  reiniciar: () => set({ ...VACIO }),
}));

/** Reemplaza zapatas y secciones por las que devolvió el motor (Proponer u Optimizar). */
function aplicarModeloMotor(m: ModeloCimentacionMotor): void {
  const st = useCimentacionStore.getState();
  const sz = m.secciones_zapata.length ? m.secciones_zapata : st.seccionesZapata;
  const sv = m.secciones_viga.length ? m.secciones_viga : st.seccionesViga;
  useCimentacionStore.setState({
    seccionesZapata: sz, seccionesViga: sv,
    zapatas: m.zapatas.map((z) => normalizar(conSeccionZapata({ ...z, tipo: z.tipo as TipoZapata, tipoManual: z.tipo_manual }, sz))),
    vigas: m.vigas.map((v) => conSeccionViga(v, sv)),
    seccionZapataActiva: sz.some((q) => q.nombre === st.seccionZapataActiva) ? st.seccionZapataActiva : sz[0].nombre,
  });
}

function resumen(r: ResultadoCimentacion): string {
  const zs = Object.values(r.zapatas), vs = Object.values(r.vigas);
  const malas = zs.filter((z) => z.estado !== "ok").length + vs.filter((v) => v.estado !== "ok").length;
  return `${zs.length} zapata${zs.length === 1 ? "" : "s"}${vs.length ? ` y ${vs.length} viga${vs.length === 1 ? "" : "s"}` : ""}: ${malas ? `${malas} no cumplen` : "todas cumplen"} (${r.tiempo_s.toFixed(1)} s)` +
    (r.avisos.length ? ` · ${r.avisos.join(" · ")}` : "");
}

/** El resultado corresponde al modelo actual. */
export const resultadoVigente = (s: Pick<Estado, "resultado" | "firmaResultado"> & ModeloCimentacion): boolean =>
  !!s.resultado && s.firmaResultado === firmaModelo(s);

/** Zapata bajo un punto en planta (con 5 cm de holgura), o null. */
export function zapataEn(zapatas: Zapata[], x: number, y: number): Zapata | null {
  const t = 0.05;
  return zapatas.find((z) => x >= z.x0 - t && x <= z.x1 + t && y >= z.y0 - t && y <= z.y1 + t) ?? null;
}
