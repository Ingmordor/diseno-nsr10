// Escaleras de concreto armado (NTE E.060): espejo de motor/escaleras/diseno.py y de ConfiguracionEscaleras (schemas.py).
// Unidades: m, tonf, tonf·m; cargas en tonf/m²; acero en cm²/m; resistencias en kgf/cm².
// Un tramo es una cadena, de abajo hacia arriba: descanso inferior (opcional), rampa y descanso superior (opcional).

export type TipoApoyo = "cimiento" | "muro" | "viga" | "losa" | "placa" | "junta";
export const NOMBRE_APOYO: Record<TipoApoyo, string> = { cimiento: "Cimiento", muro: "Muro", viga: "Viga", losa: "Losa", placa: "Placa", junta: "Junta" };

/** Apoyo de un extremo. `b`: ancho del cimiento o de la viga, espesor del muro o de la placa. `h`: peralte de la viga,
 *  espesor de la losa o profundidad del fondo del cimiento bajo el piso. `e`: losa que sigue tras la viga (0: no hay), o
 *  altura del cimiento ciclópeo bajo el arranque (0: todo de concreto). Junta con una placa: el descanso no apoya en ella
 *  sino en un tabique debajo, de espesor `h`, a `e` m de la rampa. */
export interface ApoyoEscalera {
  tipo: TipoApoyo; b: number; h: number; e: number;
  /** Cimiento: ancho del muñón de arranque (0: el del cimiento). */
  m?: number;
  /** Viga dentro de un muro (solera de apoyo): ladrillo arriba y abajo. */
  muro?: boolean;
  /** Viga invertida: sube sobre el descanso, con su fondo al nivel del fondo del descanso. */
  invertida?: boolean;
  /** Cimiento: altura del ciclópeo fijada a mano; si no, el diseño la baja hasta que el muñón aloje el anclaje. */
  fijo?: boolean;
}

export interface MallaFija { d: string; s: number }
/** Lo que se fija a mano del armado; vacío, el del diseño. */
export interface ArmadoFijoEscalera {
  inf?: MallaFija; sup?: MallaFija;
  /** Inferior propio de los descansos. */
  desc?: MallaFija;
  /** Superior propio de un descanso de otro espesor que la garganta. */
  dsup?: MallaFija;
  temp?: MallaFija; anclaje?: number;
  /** Profundidad de las patas del arranque bajo el piso (m). */
  pata?: number;
}

/** Arranque de la rampa en el descanso inferior: en la misma losa; descanso partido (el primer contrapaso es su
 *  sobreespesor y la losa termina bajo él), o partido con un dado que baja hasta el fondo del descanso. */
export type QuiebreInferior = "losa" | "partido" | "dado";

export interface Escalera {
  id: string;
  /** Título del detalle («TRAMO 1») y su segundo renglón («1ER PISO»). */
  nombre: string;
  nivel: string;
  /** Contrapasos, altura que sube (m), paso (m) y garganta (m, también el espesor de los descansos). */
  n: number; H: number; p: number; t: number;
  /** Descansos (m): de la cara de su apoyo al primer contrapaso y del último contrapaso a la cara de su apoyo; 0: no hay. */
  L1: number; L2: number;
  apoyo_inf: ApoyoEscalera;
  apoyo_sup: ApoyoEscalera;
  /** Piso terminado y sobrecarga (tonf/m²); el peso propio lo metra el motor. */
  cm: number; cv: number;
  /** Nivel del piso de arranque (m): rótulo NPT del detalle. */
  npt: number;
  /** 1: sube hacia la derecha; −1: hacia la izquierda (el mismo detalle, en espejo). */
  sentido: 1 | -1;
  /** Espesor de cada descanso (m); 0: el de la garganta. */
  t1?: number; t2?: number;
  quiebre?: QuiebreInferior;
  /** Ancho del dado (m). */
  b_dado?: number;
  /** Descanso superior partido (sobreespesor de un contrapaso del lado del apoyo). */
  partido_sup?: boolean;
  /** Largo del sobreespesor de cada descanso partido (m); 0: medio descanso. */
  Lp1?: number; Lp2?: number;
  /** Id del tramo de cuyo descanso superior sale este (escalera de dos tramos): comparte ese descanso, su espesor y su
   *  apoyo, sube en sentido contrario y se dibuja en el mismo detalle. */
  sobre?: string;
  /** Acero superior de la rampa; sin él, el de la configuración. */
  superior?: "corrido" | "bastones";
  /** Ancho de la escalera (m); solo para el 3D: el diseño es por metro. */
  ancho?: number;
  /** Piso terminado sobre la losa a la que llega o de la que arranca (m); solo dibujo. */
  acabado?: number;
  armado: ArmadoFijoEscalera;
}

export interface ConfiguracionEscaleras {
  fc: number; fy: number;
  /** Recubrimiento libre (cm) y peso específico del concreto (tonf/m³). */
  recubrimiento: number; gamma: number;
  d_inferior: string; d_superior: string; d_transversal: string;
  diametros: string[];
  /** Separación máxima que se coloca (m). */
  s_max: number;
  /** Reserva del principal inferior sobre el As calculado al elegirlo (1: sin reserva). */
  holgura_inferior: number;
  /** Todos los tramos llevan el armado longitudinal del más exigido. */
  uniformar: boolean;
  superior: "corrido" | "bastones";
  /** Acero transversal: 0.0018·b·t en cada capa o el total repartido entre las dos. */
  transversal: "cada_capa" | "repartido";
  /** Garganta mínima t = Ln / relación. */
  relacion_peralte: number;
  qadm: number; gamma_ciclopeo: number;
  /** Uso de la edificación: da la sobrecarga de los tramos (NSR-10 Tabla B.4.2.1-1 / E.020). */
  uso: UsoEscalera;
  /** Norma de diseño: "nsr10" (Colombia, defecto) o "2009" (E.060 Perú). */
  norma_e060?: "nsr10" | "2009";
}

export type UsoEscalera = "vivienda" | "oficinas" | "educacion";
/** Sobrecarga de escaleras y corredores según el uso (E.020, tonf/m²). */
export const CV_USO: Record<UsoEscalera, { nombre: string; cv: number }> = {
  vivienda: { nombre: "Vivienda", cv: 0.20 },
  oficinas: { nombre: "Oficinas", cv: 0.40 },
  educacion: { nombre: "Centros educativos", cv: 0.40 },
};
/** Sobrecarga de escaleras según NSR-10 Tabla B.4.2.1-1 (tonf/m²: 3.0 y 5.0 kN/m²). */
export const CV_USO_NSR10: Record<UsoEscalera, { nombre: string; cv: number }> = {
  vivienda: { nombre: "Residencial / Escaleras (NSR-10)", cv: 0.30 },
  oficinas: { nombre: "Oficinas / Uso público (NSR-10)", cv: 0.50 },
  educacion: { nombre: "Reunión / Educación (NSR-10)", cv: 0.50 },
};

export const CONFIG_ESCALERAS_DEFECTO: ConfiguracionEscaleras = {
  fc: 210, fy: 4200, recubrimiento: 2, gamma: 2.4, d_inferior: '1/2"', d_superior: '3/8"', d_transversal: '3/8"',
  diametros: ['3/8"', '1/2"', '5/8"', '3/4"'], s_max: 0.25, holgura_inferior: 1.25, uniformar: true, superior: "corrido", transversal: "cada_capa", relacion_peralte: 25,
  qadm: 2, gamma_ciclopeo: 2.3, uso: "vivienda", norma_e060: "nsr10",
};

export interface MallaEscalera { d: string; s: number; as_col: number; texto: string; fijo: boolean }
export interface CapaEscalera {
  mu: number; d: number; as_calc: number | null; as_min: number; as_req: number | null; as_max: number; s_max: number; holgura: number;
  malla: MallaEscalera | null; phi_mn: number; dc: number;
}
/** Una parte del tramo con su carga (tonf/m²). */
export interface CargaZona { clave: string; nombre: string; pp: number; cm: number; cv: number; wu: number; ws: number }
/** Sección a d de la cara de un apoyo: `d` y `phi_vc` de la sección que llega a él (descanso o garganta). */
export interface SeccionCorte { x: number; d: number; phi_vc: number; vu: number; en_rampa: boolean; dc: number }

export interface ResultadoEscalera {
  id: string; cumple: boolean; dc: number; fallas: string[];
  /** Geometría que no se puede diseñar (el dibujo sigue mostrando el casco). */
  error?: string;
  /** Con el armado uniforme: id del tramo que gobierna cada capa longitudinal. */
  uniforme?: { inf?: string; sup?: string; desc?: string };
  geometria: { cp: number; Lr: number; theta: number; cos: number; hipotenusa: number; sA: number; sB: number; sC: number };
  cargas: CargaZona[];
  /** Zonas de carga, de izquierda a derecha; `tipo`: la clave de su carga. */
  zonas: { x0: number; x1: number; tipo: string; wu: number; ws: number }[];
  analisis: {
    xi: number; xs: number; x_ini: number; x_fin: number; L: number; Ln: number; Ri_u: number; Rs_u: number; Ri_s: number; Rs_s: number; Mmax: number; x_Mmax: number;
    alfa: number; Mpos: number; Mneg_i: number; Mneg_s: number; Mvol_i: number; Mvol_s: number; grado_i: 0 | 1 | 2; grado_s: 0 | 1 | 2; x: number[]; V: number[]; M: number[];
  };
  inferior: CapaEscalera; superior: CapaEscalera;
  /** Inferior propio de los descansos (donde el principal de la rampa ya cruzó a la otra cara). */
  descanso: CapaEscalera | null;
  /** Superior propio del descanso de otro espesor (`inf`/`sup`: en qué descanso); empalmado con el de la rampa. */
  descanso_sup?: (CapaEscalera & { esp: number; inf: boolean; sup: boolean }) | null;
  transversal: { as_req: number; as_total: number; repartido: boolean; s_max: number; malla: MallaEscalera | null; dc: number };
  corte: { d: number; phi_vc: number; inf: SeccionCorte; sup: SeccionCorte; dc: number };
  peralte: { t: number; t_min: number; relacion: number; dc: number; cumple: boolean };
  anclaje: { ld_inf: number; ld_sup: number; inf: number; sup: number; fijo: boolean; ldg_inf: number; ldg_sup: number; baston: number; hipotenusa: number;
    /** Lo que cabe después del cruce en cada descanso que termina en muro, placa o viga sin losa (m); null si no aplica. */
    disponible_inf: number | null; disponible_sup: number | null;
    /** Arranque en cimiento: profundidad de las patas bajo el piso y del doblez de la inferior; altura del ciclópeo (la
     *  propuesta si no se fijó) y hasta dónde cuenta la pata: el fondo del muñón (m). */
    pata?: number; doblez?: number; ciclopeo?: number; munon?: number };
  deflexion: {
    ec: number; ig: number; icr: number; mcr: number; m_cm: number; m_s: number; ie_cm: number; ie_s: number; inmediata_cm: number; inmediata_cv: number;
    lambda: number; diferida: number; total: number; limite_cv: number; denominador_cv: number; limite_total: number; denominador_total: number; dc: number;
  } | null;
  cimiento: { R: number; peso: number; b: number; sigma: number; qadm: number; dc: number } | null;
}

export interface ResultadoEscaleras { config: ConfiguracionEscaleras; escaleras: Record<string, ResultadoEscalera> }
export interface ParamsEscaleras { config: ConfiguracionEscaleras; escaleras: Omit<Escalera, "nombre" | "nivel" | "npt" | "sentido" | "acabado">[] }
