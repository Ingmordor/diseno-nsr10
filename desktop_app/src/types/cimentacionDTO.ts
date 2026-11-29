// Espejo de los DTOs de cimentación del motor (motor/etabs/schemas.py y motor/cimentacion_engine.py).
// Unidades: m; presiones en kgf/cm²; fuerzas en tonf; momentos en tonf·m; asentamientos en cm.

export interface SeccionZapata { nombre: string; h: number }
export interface SeccionVigaCim { nombre: string; b: number; h: number }

export interface ConfiguracionCimentacion {
  qadm: number;                  // kgf/cm²
  hr: number;                    // m, relleno sobre la zapata
  gamma_relleno: number;         // tonf/m³
  sc_piso: number;               // tonf/m²
  ks: number | null;             // kgf/cm³ (null: Morrison)
  fc: number;
  fy: number;
  recubrimiento: number;         // cm
  h_min: number;                 // m
  diametros: string[];
  paso_dim: number;
  paso_s: number;
  contacto_min_sismo: number;
  tam_malla: number;
}

export const CONFIG_CIMENTACION_DEFECTO: ConfiguracionCimentacion = {
  qadm: 2.0, hr: 1.0, gamma_relleno: 1.8, sc_piso: 0.25, ks: null, fc: 210, fy: 4200, recubrimiento: 7.5, h_min: 0.5,
  diametros: ['5/8"', '3/4"', '1"'], paso_dim: 0.05, paso_s: 0.025, contacto_min_sismo: 0.8, tam_malla: 0.25,
};

export interface ComboCimentacion { nombre: string; tipo: "servicio" | "ultima"; sismica: boolean; factores: Record<string, number> }

export interface PunzonamientoZapata { vu: number; phi_vc: number; dc: number; Vu: number; bo: number; alfa_s: number; caja: number[]; combo: string }
export interface CorteZapata { vu: number; phi_vn: number; dc: number; combo: string; seccion: number | null }
export interface FlexionZapata {
  mu_pos: number; mu_neg: number; combo_pos: string; combo_neg: string; seccion_pos: number | null; seccion_neg: number | null;
  as_min: number; ancho: number; franja: number; dc: number;
  as_inf: number | null; as_req_inf?: number; armado_inf: string | null; as_col_inf?: number | null; diametro_inf?: string | null; s_inf?: number | null;
  as_sup: number | null; armado_sup: string | null; diametro_sup?: string | null; s_sup?: number | null; phi_mn_simple?: number;
  ld?: number; ld_disponible?: number; gancho?: boolean;
  diagrama: [number, number, number][];
}

export interface ResultadoZapata {
  id: string; tipo: string; lx: number; ly: number; h: number; d: number;
  presion: { max: number; combo: string; admisible: number; dc: number };
  contacto: { min: number; combo: string; requerido: number; dc: number };
  asentamiento: { max: number; distorsion: number; dc: number; con?: string };
  punzonamiento: Record<string, PunzonamientoZapata>;
  corte: { x: CorteZapata; y: CorteZapata };
  flexion: { x: FlexionZapata; y: FlexionZapata };
  dc: number; estado: "ok" | "falla"; fallas: string[]; elementos: string[];
  /** Presión por los ejes del elemento (posición desde el borde de la zapata, m): servicio en kgf/cm², última en tonf/m². */
  perfiles?: Record<"servicio" | "ultima", { combo: string; x: [number, number][]; y: [number, number][] }>;
  /** Cargas de sus elementos por combinación: [P (compresión +), Mx, My]. */
  cargas?: { elementos: string[]; combos: { nombre: string; tipo: "servicio" | "ultima"; valores: Record<string, [number, number, number]> }[] };
}

export interface ResultadoVigaCim {
  id: string; estaciones: number[]; M_max: number[]; M_min: number[]; V: number[]; q_servicio: number[];
  mu_pos: number; mu_neg: number; vu: number; phi_vc: number; armado_inf: string | null; armado_sup: string | null;
  /** Bastones de cada cara (motor: armado_cara): desde x0 hasta x1 (m, desde el eje de la columna A). */
  bastones_inf?: BastonVigaCim[]; bastones_sup?: BastonVigaCim[];
  av_s: number; estado: "ok" | "falla"; fallas: string[]; dc: number;
}

/** Bastón de una viga de cimentación; capa 2: bajo el corrido, porque no cabe junto a él. */
export interface BastonVigaCim { x0: number; x1: number; n: number; d: string; texto: string; capa: 1 | 2 }

export interface CamposComponente {
  zapatas: string[];
  nodos: [number, number][];
  placa: boolean[];
  elems: [number, number, number, number][];
  zapata_elem: string[];
  presion: Record<string, number[]>;     // combinación de servicio → kgf/cm² por nodo
  asentamiento: number[];                // cm, CM + CV
  m11_max: number[]; m11_min: number[]; m22_max: number[]; m22_min: number[];   // tonf·m/m por elemento
}

export interface ResultadoCimentacion {
  combinaciones: ComboCimentacion[];
  componentes: CamposComponente[];
  zapatas: Record<string, ResultadoZapata>;
  vigas: Record<string, ResultadoVigaCim>;
  avisos: string[];
  ks: number;                            // kgf/cm³ usado por defecto
  tiempo_s: number;
}

/** Modelo que viaja al motor (zapatas y vigas con su sección). */
export interface ModeloCimentacionMotor {
  zapatas: { id: string; tipo: string; x0: number; y0: number; x1: number; y1: number; seccion: string; columnas: string[]; placas: string[]; tipo_manual: boolean }[];
  vigas: { id: string; colA: string; colB: string; seccion: string; resorte: boolean }[];
  secciones_zapata: SeccionZapata[];
  secciones_viga: SeccionVigaCim[];
}
