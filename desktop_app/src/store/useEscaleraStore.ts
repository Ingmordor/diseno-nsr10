// Escaleras (NTE E.060): los tramos que define el usuario (no salen del modelo), la configuración y el último diseño del
// motor. El diseño es inmediato y se rehace con cada cambio. Los tramos y la configuración se guardan con el proyecto.
//
// Unidades: m, tonf, tonf·m.

import { create } from "zustand";
import { backend } from "../api/backend";
import { conApoyosValidos, conForma, nuevaEscalera, nuevoPar, sincronizar, paramsEscaleras, type FormaEscalera } from "../lib/escalera";
import { AJUSTES_CAD_INICIALES } from "../lib/planoCad";
import type { PlanoCadAjustes, PlanoCadDatos } from "../types/losaDTO";
import {
  CONFIG_ESCALERAS_DEFECTO, CV_USO, CV_USO_NSR10, type ApoyoEscalera, type ArmadoFijoEscalera, type ConfiguracionEscaleras, type Escalera,
  type ResultadoEscalera, type ResultadoEscaleras,
} from "../types/escaleraDTO";

/** Qué muestra el panel: el detalle (lo que va a AutoCAD) o el análisis (cargas, momentos y cortantes). */
export type ModoEscalera = "plano" | "analisis" | "3d";

interface Estado {
  escaleras: Escalera[];
  config: ConfiguracionEscaleras;
  activa: string | null;
  resultado: ResultadoEscaleras | null;
  firma: string | null;
  calculando: boolean;
  modo: ModoEscalera;
  /** Plano de AutoCAD (arquitectura) que se puede tener al lado del detalle, solo para leerlo: cómo se ve (se guarda) y
   *  sus líneas (no: se releen del archivo). `verCad`: su vista abierta. */
  plano: PlanoCadAjustes | null;
  planoCad: PlanoCadDatos | null;
  verCad: boolean;
  setVerCad: (v: boolean) => void;
  /** Lee el plano (sin ruta, relee el que hay). */
  importarCad: (ruta?: string) => Promise<string>;
  ajustarCad: (cambios: Partial<PlanoCadAjustes>) => void;
  quitarCad: () => void;
  agregar: (forma: FormaEscalera) => void;
  /** Dos tramos con el descanso común, ya enlazados. */
  agregarPar: () => void;
  duplicar: (id: string) => void;
  eliminar: (id: string) => void;
  /** Lleva el tramo a otro caso de geometría. */
  setForma: (id: string, forma: FormaEscalera) => void;
  editar: (id: string, cambios: Partial<Escalera>) => void;
  setApoyo: (id: string, extremo: "inf" | "sup", cambios: Partial<ApoyoEscalera>) => void;
  /** Fija a mano una parte del armado; `null` la devuelve al diseño. */
  fijarArmado: <K extends keyof ArmadoFijoEscalera>(id: string, clave: K, valor: ArmadoFijoEscalera[K] | null) => void;
  setConfig: (c: Partial<ConfiguracionEscaleras>) => void;
  setActiva: (id: string | null) => void;
  setModo: (m: ModoEscalera) => void;
  /** Diseña todos los tramos; devuelve el resumen para la barra de estado. */
  disenar: () => Promise<string>;
  cargar: (d?: { escaleras?: Escalera[]; config?: Partial<ConfiguracionEscaleras>; plano?: PlanoCadAjustes | null; planos?: Record<string, PlanoCadAjustes> } | null) => void;
  reiniciar: () => void;
}

/** Huella de todo lo que cambia el diseño. */
export const firmaEscaleras = (s: Pick<Estado, "escaleras" | "config">): string => JSON.stringify(paramsEscaleras(s.escaleras, s.config));

/** Diseño si corresponde a lo actual; si no, null. */
export const resultadoVigente = (s: Pick<Estado, "escaleras" | "config" | "resultado" | "firma">): ResultadoEscaleras | null =>
  (s.resultado && s.firma === firmaEscaleras(s) ? s.resultado : null);

/** Tramo activo (el primero si no hay uno elegido) y su diseño vigente. */
export function escaleraActiva(s: Pick<Estado, "escaleras" | "config" | "resultado" | "firma" | "activa">): { e: Escalera | null; r: ResultadoEscalera | null } {
  const e = s.escaleras.find((q) => q.id === s.activa) ?? s.escaleras[0] ?? null;
  return { e, r: e ? resultadoVigente(s)?.escaleras[e.id] ?? null : null };
}

const cvUso = (c: ConfiguracionEscaleras): number => {
  const tabla = c.norma_e060 === "2009" ? CV_USO : CV_USO_NSR10;
  return tabla[c.uso ?? "vivienda"]?.cv ?? tabla.vivienda.cv;
};
const siguiente = (es: Escalera[]): number => Math.max(0, ...es.map((q) => Number(q.id.replace(/\D/g, "")) || 0)) + 1;
const inicial = () => ({ escaleras: [nuevaEscalera("arranque", 1)], config: CONFIG_ESCALERAS_DEFECTO, activa: "E-1", resultado: null, firma: null,
  plano: null as PlanoCadAjustes | null, planoCad: null as PlanoCadDatos | null, verCad: false });

export const useEscaleraStore = create<Estado>((set, get) => ({
  ...inicial(),
  calculando: false,
  modo: "plano",
  setVerCad: (verCad) => set({ verCad }),
  importarCad: async (ruta) => {
    const previo = get().plano, archivo = ruta ?? previo?.ruta;
    if (!archivo) return "No hay un plano que leer.";
    const d = await backend.cadImportar(archivo, previo && !ruta ? previo.unidades : "auto");
    const plano: PlanoCadAjustes = previo && !ruta ? { ...previo, archivo: d.archivo }
      : { ...AJUSTES_CAD_INICIALES, medioTono: false, colores: "originales", ruta: archivo, archivo: d.archivo, unidades: "auto", ocultas: d.capas.filter((c) => !c.encendida).map((c) => c.nombre) };
    set({ plano, planoCad: d });
    return `${d.archivo}: ${d.capas.length} capas en ${d.unidades}${d.avisos.length ? ` · ${d.avisos.join(" · ")}` : ""}`;
  },
  ajustarCad: (cambios) => set((s) => (s.plano ? { plano: { ...s.plano, ...cambios } } : {})),
  quitarCad: () => set({ plano: null, planoCad: null }),
  // Cada cambio deja al día los tramos que salen del descanso de otro (lib/escalera.ts: sincronizar); elegir un caso suelta
  // el tramo del descanso que compartía
  setForma: (id, forma) => set((s) => ({ escaleras: sincronizar(s.escaleras.map((q) => (q.id === id ? conForma({ ...q, sobre: undefined }, forma) : q))) })),
  agregarPar: () => set((s) => { const par = nuevoPar(siguiente(s.escaleras)).map((q) => ({ ...q, cv: cvUso(s.config) })); return { escaleras: [...s.escaleras, ...par], activa: par[0].id }; }),
  agregar: (forma) => set((s) => { const e = { ...nuevaEscalera(forma, siguiente(s.escaleras)), cv: cvUso(s.config) }; return { escaleras: [...s.escaleras, e], activa: e.id }; }),
  duplicar: (id) => set((s) => {
    const o = s.escaleras.find((q) => q.id === id);
    if (!o) return {};
    const k = siguiente(s.escaleras), e: Escalera = { ...structuredClone(o), id: `E-${k}`, nombre: `TRAMO ${k}`, sobre: undefined };
    return { escaleras: [...s.escaleras, e], activa: e.id };
  }),
  eliminar: (id) => set((s) => {
    const escaleras = sincronizar(s.escaleras.filter((q) => q.id !== id));
    return { escaleras, activa: s.activa === id ? escaleras[0]?.id ?? null : s.activa };
  }),
  editar: (id, cambios) => set((s) => ({ escaleras: sincronizar(s.escaleras.map((q) => (q.id === id ? conApoyosValidos({ ...q, ...cambios }) : q))) })),
  setApoyo: (id, extremo, cambios) => set((s) => ({
    escaleras: sincronizar(s.escaleras.map((q) => (q.id === id ? { ...q, [extremo === "inf" ? "apoyo_inf" : "apoyo_sup"]: { ...(extremo === "inf" ? q.apoyo_inf : q.apoyo_sup), ...cambios } } : q))),
  })),
  fijarArmado: (id, clave, valor) => set((s) => ({
    escaleras: s.escaleras.map((q) => {
      if (q.id !== id) return q;
      const { [clave]: _quitado, ...resto } = q.armado;
      return { ...q, armado: valor === null ? resto : { ...resto, [clave]: valor } };
    }),
  })),
  // Al cambiar el uso, los tramos que tenían la sobrecarga del uso anterior toman la del nuevo (lo escrito a mano queda)
  setConfig: (c) => set((s) => {
    const config = { ...s.config, ...c }, antes = cvUso(s.config), ahora = cvUso(config);
    return { config, escaleras: antes === ahora ? s.escaleras : s.escaleras.map((q) => (Math.abs(q.cv - antes) < 1e-9 ? { ...q, cv: ahora } : q)) };
  }),
  setActiva: (activa) => set({ activa }),
  setModo: (modo) => set({ modo }),
  disenar: async () => {
    if (!get().escaleras.length) return "No hay escaleras definidas.";
    const firma = firmaEscaleras(get());
    set({ calculando: true });
    try {
      const r = await backend.escalerasDisenar(paramsEscaleras(get().escaleras, get().config));
      // Propuesta del diseño: en el arranque, el ciclópeo que no se fijó a mano baja hasta que el muñón aloje el anclaje
      // (el resultado ya es el de esa altura). Solo si nada cambió mientras se diseñaba
      const antes = get().escaleras;
      const escaleras = firmaEscaleras(get()) !== firma ? antes : antes.map((q) => {
        const a = q.apoyo_inf, c = r.escaleras[q.id]?.anclaje?.ciclopeo;
        return a.tipo === "cimiento" && !a.fijo && c !== undefined && Math.abs(c - a.e) > 1e-6 ? { ...q, apoyo_inf: { ...a, e: c } } : q;
      });
      set(escaleras === antes || escaleras.every((q, i) => q === antes[i]) ? { resultado: r, firma }
        : { escaleras, resultado: r, firma: firmaEscaleras({ escaleras, config: get().config }) });
      return resumen(r);
    } finally {
      set({ calculando: false });
    }
  },
  cargar: (d) => {
    // Un proyecto anterior guardaba un plano por nivel: queda el primero
    const base = { ...inicial(), config: { ...CONFIG_ESCALERAS_DEFECTO, ...(d?.config ?? {}) }, plano: d?.plano ?? Object.values(d?.planos ?? {})[0] ?? null };
    set(d?.escaleras?.length ? { ...base, escaleras: sincronizar(d.escaleras), activa: d.escaleras[0].id } : base);
  },
  reiniciar: () => set(inicial()),
}));

function resumen(r: ResultadoEscaleras): string {
  const todas = Object.values(r.escaleras), malas = todas.filter((q) => !q.cumple);
  return `Escaleras: ${todas.length} tramo${todas.length === 1 ? "" : "s"}, ${malas.length ? `${malas.length} no cumple${malas.length === 1 ? "" : "n"} · ${malas[0].id}: ${malas[0].fallas[0] ?? ""}` : "todos cumplen"}`;
}
