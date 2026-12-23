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
    // AutoCAD muestra de 1 px todo grosor de 0.25 mm o menos: lo que debe verse grueso (acero, columnas y placas) va por encima
    capa("Acero longitudinal", "acero", "- SECCIONES - REFUERZO", 9, "Continuous", 0.30),
    // En planta (losas, zapatas) el acero es delgado: con «Ver grosores» solo resaltan columnas y placas
    capa("Acero en planta (losas, zapatas)", "acero_planta", "- PLANTA - REFUERZO", 9, "Continuous", 0.13),
    capa("Estribos (elevación)", "estribos", "- SECCIONES - ESTRIBOS (ELEVACION)", 8, "Continuous", 0.13),
    capa("Cotas", "cotas", "- SECCIONES - COTAS", 3, "Continuous", 0.13),
    capa("Texto de cotas", "texto_cotas", "- SECCIONES - COTAS - TEXTO", 1, "Continuous", 0.13),
    capa("Textos (barras y estribos)", "rotulos", "- GENERAL - TEXTOS - GENERALES", 11, "Continuous", 0.15),
    capa("Títulos de vigas y cortes", "titulos", "- GENERAL - TEXTOS - SUBTITULOS", 2, "Continuous", 0.3),
    capa("Eje de la viga", "eje", "- SECCIONES - EJE", 4, "DASHED", 0.09),
    capa("Achurado de vigas que cruzan", "achurado", "- SECCIONES - ACHURADO", 4, "Continuous", 0.09),
    capa("Terreno y rellenos", "terreno", "- GENERAL - TERRENO", 221, "Continuous", 0.09),
    capa("Marco de cuadros (columnas, placas)", "cuadro", "- GENERAL - CUADROS", 2, "Continuous", 0.18),
    capa("Ejes y burbujas (planta)", "ejes_planta", "- PLANTA - EJES", 3, "DASHED", 0.09),
    capa("Columnas y placas (planta)", "columnas_planta", "- PLANTA - COLUMNAS Y PLACAS", 2, "Continuous", 0.40),
    // Su concreto cortado, en su amarillo y fino: con «Ver grosores» solo resalta el contorno
    capa("Achurado de columnas y placas (planta)", "achurado_planta", "- PLANTA - COLUMNAS Y PLACAS - ACHURADO", 2, "Continuous", 0.05),
    capa("Vigas (planta)", "vigas_planta", "- PLANTA - VIGAS", 7, "Continuous", 0.13),
    capa("Nombres de vigas (planta)", "nombres_vigas", "- PLANTA - VIGAS - NOMBRES", 6, "Continuous", 0.13),
    capa("Nervaduras del aligerado", "nervaduras", "- LOSAS - NERVADURAS", 8, "Continuous", 0.05),
    capa("Zapatas", "zapatas", "- CIMENTACION - ZAPATAS", 6, "Continuous", 0.18),
    capa("Vigas de cimentación (planta)", "vigas_cimentacion", "- CIMENTACION - VIGAS", 5, "Continuous", 0.18),
    capa("Textos de cimentación", "texto_cimentacion", "- CIMENTACION - TEXTOS", 153, "Continuous", 0.13),
    capa("Muros de albañilería", "albanileria", "- ALBAÑILERIA - MUROS", 30, "Continuous", 0.09),
  ],
  texto: { estilo: "ROMANS", fuente: "romans.shx", factor_ancho: 1, altura_titulo: 0.095, altura_textos: 0.045, altura_despiece: 0.045, inclinacion: 15 },
  cotas: { estilo: "ROMANS", altura_texto: 0.045, marca_oblicua: 0.025, decimales: 2 },
};

/** Capas que usa el plano de cada modo de diseño: las únicas que muestra «Exportar a AutoCAD» en ese modo. */
const COMUNES = ["cotas", "texto_cotas", "rotulos", "titulos"];
export const CAPAS_DE_MODO: Record<string, string[]> = {
  vigas: ["concreto", "acero", "estribos", "eje", "achurado", ...COMUNES],
  columnas: ["concreto", "acero", "estribos", "cuadro", ...COMUNES],
  placas: ["concreto", "acero", "cuadro", ...COMUNES],
  cimentacion: ["ejes_planta", "columnas_planta", "achurado_planta", "zapatas", "vigas_cimentacion", "texto_cimentacion", "concreto", "acero", "acero_planta", "estribos", "eje", "achurado", "terreno", "albanileria", ...COMUNES],
  losas: ["ejes_planta", "columnas_planta", "achurado_planta", "vigas_planta", "nombres_vigas", "nervaduras", "acero_planta", "achurado", ...COMUNES],
  albanileria: ["albanileria", "concreto", "acero", "terreno", "cuadro", ...COMUNES],
  escaleras: ["concreto", "acero", "achurado", "terreno", "albanileria", ...COMUNES],
};

export const CLAVE_FORMATOS = "sb-formatos-cad-v2";
const CLAVE_PALETA = `${CLAVE_FORMATOS}-grosores-visibles`;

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
    // Formatos guardados antes de que existiera una capa: la reciben con su valor por defecto
    Object.values(f).forEach((q) => { q.capas = [...q.capas, ...ESTILOS_DEFECTO.capas.filter((d) => !q.capas.some((c) => c.clave === d.clave))]; });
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

/** Cómo pinta AutoCAD cada capa del plano (por clave): color, grosor en mm y si su tipo de línea es segmentado; y el
 *  estilo del texto. */
export interface TintaAutocad {
  capas: Record<string, { color: string; grosor: number; segmentada: boolean }>;
  /** Inclinación del texto (°) y factor de ancho. */
  oblicuo: number; factorAncho: number;
}

export function tintaAutocad(e: EstilosCad = estilosActivos()): TintaAutocad {
  const capas = Object.fromEntries(ESTILOS_DEFECTO.capas.map((d) => {
    const q = e.capas.find((x) => x.clave === d.clave) ?? d;
    return [d.clave, { color: q.color === 7 ? "#ffffff" : aciHex(q.color), grosor: q.lineweight, segmentada: q.linetype !== "Continuous" }];
  }));
  return { capas, oblicuo: e.texto?.inclinacion ?? 15, factorAncho: e.texto?.factor_ancho ?? 1 };
}

/** Grosor en pantalla (px) de una capa de AutoCAD: fino para cotas, ejes y nervaduras; lo más grueso, el acero. */
export const grosorPx = (mm: number): number => Math.min(1.8, Math.max(0.55, mm * 4.2));

/** Altura de fuente SVG para una altura de texto de AutoCAD (la de AutoCAD es la de las mayúsculas). */
export const FUENTE_POR_ALTURA = 1.36;
/** Fuente que más se parece a ROMANS (trazo simple): se usa la del sistema más estrecha disponible. */
export const FUENTE_AUTOCAD = "'Romans', 'ISOCPEUR', 'Arial Narrow', 'Arial', sans-serif";
/** Letra de la vista AUTOCAD con la apariencia de la app (todos los módulos): angosta como la del plano, pero de trazo
 *  lleno. La Romans de AutoCAD es de un solo pelo y en fondo claro se ve tenue y con flecos de color. */
export const FUENTE_PLANO_APP = "'Arial Narrow', 'Arial', sans-serif";

// Vista AUTOCAD fiel (por defecto) o con la apariencia de la app: una sola preferencia para columnas, placas, zapatas y
// franjas; las plantas de losas y cimentación parten de ella y cada ventana elige la suya (store/vistaPanel.ts)
const CLAVE_FIEL = "sb-vista-autocad-fiel";
const oyentes = new Set<() => void>();
const leerFiel = () => { try { return localStorage.getItem(CLAVE_FIEL) !== "0"; } catch { return true; } };
let fiel = leerFiel();
export const fielGeneral = (): boolean => fiel;
export function setVistaAutocadFiel(v: boolean): void {
  fiel = v;
  try { localStorage.setItem(CLAVE_FIEL, v ? "1" : "0"); } catch { /* solo esta sesión */ }
  oyentes.forEach((f) => f());
}
/** true: la vista AUTOCAD se ve como en AutoCAD (fondo oscuro, colores de capa); false: con la apariencia de la app. */
export function useVistaAutocadFiel(): boolean {
  return useSyncExternalStore((f) => { oyentes.add(f); return () => oyentes.delete(f); }, () => fiel);
}
