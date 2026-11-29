// Estilos de AutoCAD del plano: capas (color ACI, tipo de línea), texto y cotas del diálogo «Exportar a AutoCAD», y la
// tinta con que las vistas AUTOCAD de la app dibujan el plano tal como se verá en AutoCAD (fondo oscuro del espacio
// modelo, colores por capa, texto ROMANS inclinado y cotas verdes con texto rojo). Motor: cad/autocad_engine.py.
import { useSyncExternalStore } from "react";
import type { CapaCad, EstilosCad } from "../types/beamDTO";

export const PREFIJO_FORMATO = "STRUCTURAL DESIGN";
export const FORMATO_BASE = `${PREFIJO_FORMATO} 1`;

/** Color aproximado (hex) de un índice ACI de AutoCAD (1-255). */
export function aciHex(n: number): string {
  const base: Record<number, string> = { 1: "#ff0000", 2: "#ffff00", 3: "#00ff00", 4: "#00ffff", 5: "#0000ff", 6: "#ff00ff", 7: "#ffffff", 8: "#808080", 9: "#c0c0c0" };
  if (base[n]) return base[n];
  if (n >= 250) { const g = [51, 91, 132, 173, 214, 255][n - 250]; return `rgb(${g},${g},${g})`; }
  // 10-249: 24 tonos cada 15°, con 5 brillos × (saturado / pastel) — esquema HSV de la paleta ACI
  const k = Math.max(0, n - 10), h = (Math.floor(k / 10) * 15) / 60, v = [1, 0.65, 0.5, 0.3, 0.15][Math.floor((k % 10) / 2)];
  const s = k % 2 ? 0.5 : 1, c = v * s, x = c * (1 - Math.abs((h % 2) - 1)), m = v - c;
  const [r, g, b] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
  return `rgb(${Math.round((r + m) * 255)},${Math.round((g + m) * 255)},${Math.round((b + m) * 255)})`;
}

const capa = (elemento: string, clave: string, nombre: string, color: number, linetype: string, lineweight: number): CapaCad =>
  ({ elemento, clave, nombre, color, linetype, lineweight });

/** Paleta del plano: concreto, texto de cotas y rótulos en el rojo por defecto de AutoCAD (ACI 1), acero gris, cotas verdes, eje y achurado cian. */
export const ESTILOS_DEFECTO: EstilosCad = {
  formato: FORMATO_BASE,
  capas: [
    capa("Concreto (vigas, columnas, muros)", "concreto", "- SECCIONES - CASCOS", 1, "Continuous", 0.3),
    capa("Acero longitudinal", "acero", "- SECCIONES - REFUERZO", 9, "Continuous", 0.25),
    capa("Estribos (elevación)", "estribos", "- SECCIONES - ESTRIBOS (ELEVACION)", 8, "Continuous", 0.13),
    capa("Cotas", "cotas", "- SECCIONES - COTAS", 3, "Continuous", 0.13),
    capa("Texto de cotas", "texto_cotas", "- SECCIONES - COTAS - TEXTO", 1, "Continuous", 0.13),
    capa("Textos (barras y estribos)", "rotulos", "- GENERAL - TEXTOS - GENERALES", 11, "Continuous", 0.15),
    capa("Títulos de vigas y cortes", "titulos", "- GENERAL - TEXTOS - SUBTITULOS", 2, "Continuous", 0.3),
    capa("Eje de la viga", "eje", "- SECCIONES - EJE", 4, "DASHED", 0.09),
    capa("Achurado de vigas que cruzan", "achurado", "- SECCIONES - ACHURADO", 4, "Continuous", 0.09),
  ],
  texto: { estilo: "ROMANS", fuente: "romans.shx", factor_ancho: 1, altura_titulo: 0.095, altura_textos: 0.045, altura_despiece: 0.045, inclinacion: 15 },
  cotas: { estilo: "ROMANS", altura_texto: 0.045, marca_oblicua: 0.025, decimales: 2 },
};

export const CLAVE_FORMATOS = "sb-formatos-cad-v2";
const CLAVE_PALETA = `${CLAVE_FORMATOS}-paleta-rojo-acad`;

/** Formatos guardados (el base siempre presente). */
export function leerFormatos(): Record<string, EstilosCad> {
  try {
    const f = JSON.parse(localStorage.getItem(CLAVE_FORMATOS) ?? "{}") as Record<string, EstilosCad>;
    // Una sola vez: el formato base guardado con la paleta anterior da paso a la nueva; los formatos propios se conservan
    if (!localStorage.getItem(CLAVE_PALETA)) {
      delete f[FORMATO_BASE];
      localStorage.setItem(CLAVE_FORMATOS, JSON.stringify(f));
      localStorage.setItem(CLAVE_PALETA, "1");
    }
    return { [FORMATO_BASE]: ESTILOS_DEFECTO, ...f };
  } catch {
    return { [FORMATO_BASE]: ESTILOS_DEFECTO };
  }
}

/** Estilos del formato activo en «Exportar a AutoCAD» (con los que se generará el plano). */
export function estilosActivos(): EstilosCad {
  const f = leerFormatos();
  let nombre = FORMATO_BASE;
  try { nombre = localStorage.getItem(`${CLAVE_FORMATOS}-activo`) ?? FORMATO_BASE; } catch { /* sin almacenamiento */ }
  return f[nombre] ?? ESTILOS_DEFECTO;
}

/** Fondo del espacio modelo de AutoCAD (tema oscuro). */
export const FONDO_AUTOCAD = "#212830";

/** Colores (hex) de cada capa lógica del plano y estilo del texto, como los pinta AutoCAD. */
export interface TintaAutocad {
  concreto: string; acero: string; estribos: string; cotas: string; textoCotas: string; rotulos: string; titulos: string; eje: string;
  /** Inclinación del texto (°) y factor de ancho. */
  oblicuo: number; factorAncho: number;
  /** Segmentado de una capa (DASHED / HIDDEN) por clave. */
  segmentada: Record<string, boolean>;
}

export function tintaAutocad(e: EstilosCad = estilosActivos()): TintaAutocad {
  const c = (clave: string) => {
    const q = e.capas.find((x) => x.clave === clave) ?? ESTILOS_DEFECTO.capas.find((x) => x.clave === clave)!;
    return q.color === 7 ? "#ffffff" : aciHex(q.color);
  };
  return {
    concreto: c("concreto"), acero: c("acero"), estribos: c("estribos"), cotas: c("cotas"), textoCotas: c("texto_cotas"),
    rotulos: c("rotulos"), titulos: c("titulos"), eje: c("eje"),
    oblicuo: e.texto?.inclinacion ?? 15, factorAncho: e.texto?.factor_ancho ?? 1,
    segmentada: Object.fromEntries(e.capas.map((q) => [q.clave, q.linetype !== "Continuous"])),
  };
}

/** Altura de fuente SVG para una altura de texto de AutoCAD (la de AutoCAD es la de las mayúsculas). */
export const FUENTE_POR_ALTURA = 1.36;
/** Fuente que más se parece a ROMANS (trazo simple): se usa la del sistema más estrecha disponible. */
export const FUENTE_AUTOCAD = "'Romans', 'ISOCPEUR', 'Arial Narrow', 'Arial', sans-serif";

// Vista AUTOCAD fiel (por defecto) o con la apariencia de la app: una sola preferencia para columnas, placas y cimentación
const CLAVE_FIEL = "sb-vista-autocad-fiel";
const oyentes = new Set<() => void>();
const leerFiel = () => { try { return localStorage.getItem(CLAVE_FIEL) !== "0"; } catch { return true; } };
let fiel = leerFiel();
export function setVistaAutocadFiel(v: boolean): void {
  fiel = v;
  try { localStorage.setItem(CLAVE_FIEL, v ? "1" : "0"); } catch { /* solo esta sesión */ }
  oyentes.forEach((f) => f());
}
/** true: la vista AUTOCAD se ve como en AutoCAD (fondo oscuro, colores de capa); false: con la apariencia de la app. */
export function useVistaAutocadFiel(): boolean {
  return useSyncExternalStore((f) => { oyentes.add(f); return () => oyentes.delete(f); }, () => fiel);
}
