// Albañilería confinada (NTE E.070): espejo de motor/albanileria_engine.py y de ConfiguracionAlbanileria (schemas.py).
// Unidades: m, tonf, tonf·m; esfuerzos del muro en tonf/m²; resistencias en kgf/cm²; áreas de acero y concreto en cm²;
// secciones de columnas y soleras en cm.

export interface ConfiguracionAlbanileria {
  fm: number;
  vm: number;
  hilada: number;
  /** L hasta las caras exteriores de las columnas modeladas en los extremos del muro. */
  largo_con_columnas: boolean;
  /** Profundidad de la base del modelo bajo el piso (m); 0: el modelo arranca en el NPT. */
  profundidad_base: number;
  /** Altura libre de los muros del primer piso para todos (m); 0: la del modelo. El ajuste de cada muro manda. */
  h_primer_piso?: number;
  /** Rótulo del muro en los planos («|»: salto de línea). */
  ladrillo: string;
  fc: number;
  fy: number;
  recubrimiento: number;
  mu: number;
  peralte_minimo: number;
  paso_peralte: number;
  diametros: string[];
  estribos: string[];
  h_solera: number;
  /** Un mismo tipo (C-1, VS-1) reúne los armados de una sección con al menos esta fracción del acero del mayor. */
  agrupar_armado: number;
  Z: number;
  U: number;
  S: number;
  factor_moderado: number;
  fraccion_cv: number;
  zona_1: boolean;
  ancho_minimo_cimiento: number;
  paso_cimiento: number;
  sobre_npt: number;
  bajo_npt: number;
  /** Fondo del cimiento corrido bajo el NPT (m); con `fondo_con_zapatas`, el de las zapatas (NFZ). */
  fondo_cimiento?: number;
  fondo_con_zapatas?: boolean;
  sobrecimiento_armado: boolean;
  gamma_ciclopeo: number;
}

export const CONFIG_ALBANILERIA_DEFECTO: ConfiguracionAlbanileria = {
  fm: 65, vm: 8.1, hilada: 0.10, largo_con_columnas: true, profundidad_base: 0, ladrillo: "LADRILLO TIPO IV|KK 18H", fc: 175, fy: 4200, recubrimiento: 2, mu: 1.0, peralte_minimo: 15, paso_peralte: 5,
  diametros: ["8mm", '3/8"', '1/2"', '5/8"', '3/4"'], estribos: ["6mm", "8mm", '3/8"'], h_solera: 20, agrupar_armado: 0.65,
  Z: 0.45, U: 1.0, S: 1.0, factor_moderado: 0.5, fraccion_cv: 0.25, zona_1: false,
  ancho_minimo_cimiento: 0.40, paso_cimiento: 0.10, sobre_npt: 0.20, bajo_npt: 0.30, fondo_cimiento: 1.0, fondo_con_zapatas: false, sobrecimiento_armado: false, gamma_ciclopeo: 2.3,
};

/** Lo que se fija a mano de un muro (id «nivel|label»); lo demás sale del modelo. */
export interface AjusteMuroAlb { L?: number; t?: number; h?: number; Nc?: number; Lm?: number; Pm?: number; Pg?: number; Ve?: number; Me?: number }

export interface ArmadoAlb { barras: [number, string][]; texto: string; As: number; cumple: boolean }

export interface EstribosAlb {
  d: string; Av: number; tn: number; s1: number | null; s2: number; s3: number; s4: number; s_calculo: number; zona: number;
  s: number; n: number; cumple: boolean; texto: string;
}

/** Columna del modelo en un muro: de confinamiento (E.070) o de concreto armado (forma pórtico: diseño P-M). */
export type ClaseColumna = "confinamiento" | "concreto";

export interface ColumnaAlb {
  clave: string; nombre: string; tipo: string; s: number; extrema: boolean; transversal: boolean; modelada: boolean;
  /** Id de la columna del modelo en este entrepiso ("" si no está modelada). */
  id_modelo: string;
  /** De concreto armado: sección del modelo y acero de su diseño P-M (`pm`: si lo hay), verificados contra 8.6.3. */
  concreto: boolean; concreto_auto: boolean; pm: boolean;
  /** Peralte de la columna en el modelo (cm; 0 si no está modelada): el diseño puede pedir uno mayor. */
  D_modelo: number;
  Pc: number; Pt: number; Vc: number; T: number; C: number; delta: number; mu: number; phi_t: number;
  Asf: number; Ast: number; As_min: number; As_req: number; armado: ArmadoAlb; As: number;
  An: number; Acf: number; A15: number; b: number; D: number; Ac: number; nucleo: number; estribos: EstribosAlb; cumple: boolean;
}

export interface SoleraAlb {
  tipo: string; Ts: number; b: number; h: number; Acs: number; As_calculo: number; As_min: number; As_req: number;
  armado: ArmadoAlb; As: number; cumple: boolean; estribos: { d: string; texto: string };
  /** La sección es la de la viga del modelo que va sobre el muro. */
  modelada: boolean;
}

export interface CimientoAlb {
  b: number; h: number; w: number; /** tonf/m² sobre los vuelos (relleno, piso y s/c). */ q_vuelo?: number; sigma: number; qadm: number; cumple: boolean; nfc: number;
  sobrecimiento: { b: number; h: number; sobre_npt: number; armado: boolean };
}

export interface RefuerzoHorizontalAlb { requerido: boolean; n: number; d: string; hiladas: number; s: number; rho: number; texto: string }

/** Muro en un entrepiso. Una placa de concreto (`material`) solo trae geometría, cargas y `Vm`. */
export interface MuroAlb {
  id: string; label: string; nivel: string; direccion: "X" | "Y"; piso: number; material: "albanileria" | "concreto";
  L: number; t: number; h: number; hp: number; eje: [number, number, number, number];
  Pm: number; Pg: number; Ve: number; Me: number; VE: number; ME: number; Vm: number; avisos: string[];
  fc?: number;
  fm: number; vm: number; sigma_m: number; Fa: number; sigma_limite: number; cumple_axial: boolean; t_min: number; cumple_espesor: boolean;
  alfa_bruto: number; alfa: number; Vm_055: number; cumple_fisuracion: boolean; exceso_fisuracion: number;
  factor_bruto: number; factor: number; Vu: number; Mu: number; sigma_005: number;
  agrietado: boolean; por_axial: boolean; por_pisos: boolean; primer_piso: boolean;
  refuerzo_horizontal: RefuerzoHorizontalAlb; diseno: "agrietado" | "no_agrietado";
  Nc: number; Lm: number; M: number; F: number;
  columnas: ColumnaAlb[]; solera: SoleraAlb; cimiento: CimientoAlb | null; cumple: boolean;
}

export interface TablaDensidad {
  nivel: string; direccion: "X" | "Y"; Ap: number; suma: number; densidad: number; cumple: boolean;
  filas: { label: string; L: number; t: number; material: string; Lt: number }[];
}

export interface ColumnaPlantaAlb {
  clave: string; nombre: string; tipo: string; modelada: boolean; x: number; y: number; bx: number; by: number;
  As_req: number; armado: ArmadoAlb; estribos: EstribosAlb; muros: string[];
  /** De concreto armado (`auto`: por la regla automática) y sus columnas del modelo, una por entrepiso. */
  concreto: boolean; auto: boolean; ids: string[];
}

export interface ResultadoAlbanileria {
  config: ConfiguracionAlbanileria;
  direcciones: ("X" | "Y")[];
  niveles: string[];
  muros: MuroAlb[];
  densidad: { Z: number; U: number; S: number; N: number; limite: number; tablas: TablaDensidad[] };
  resistencia: { nivel: string; direccion: "X" | "Y"; suma_Vm: number; VE: number; fuente: "analisis" | "muros"; cumple: boolean; elastico: boolean }[];
  columnas: ColumnaPlantaAlb[];
  tipos_columna: { tipo: string; b: number; D: number; armado: string; estribos: string }[];
  tipos_solera: { tipo: string; b: number; h: number; armado: string; estribos: string }[];
  avisos: string[];
}

export interface ParamsAlbanileria {
  config: ConfiguracionAlbanileria;
  direcciones: ("X" | "Y")[];
  cimentacion: { qadm: number; hr: number };
  areas: Record<string, number>;
  ajustes: Record<string, AjusteMuroAlb>;
  /** Clase fijada a mano por columna en planta (clave). */
  clases: Record<string, ClaseColumna>;
  /** Diseño P-M de las columnas del modelo (id): acero (cm²) y rótulos. */
  armado_columnas: Record<string, { As: number; texto: string; estribos: string }>;
}

export const esAlbanileria = (m: MuroAlb): boolean => m.material === "albanileria";
