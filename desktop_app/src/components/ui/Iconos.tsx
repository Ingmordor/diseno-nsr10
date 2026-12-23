// Iconos propios de la app, en la rejilla de lucide (24 × 24, trazo redondeado) para que convivan con los genéricos
// (deshacer, imprimir, cerrar…). Dibujan lo que hace el botón con el lenguaje del ingeniero: secciones con estribo y
// barras, planos con rótulo, diagramas, losas por nivel, zapatas en planta. El tono (relleno suave) da volumen; las
// barras de acero van en punto sólido. Una función, un icono, en todos los módulos.
import type { ReactNode } from "react";

export interface PropsIcono { size?: number; strokeWidth?: number; className?: string }

function Svg({ size = 13, strokeWidth = 1.5, className, children }: PropsIcono & { children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth}
         strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      {children}
    </svg>
  );
}

/** Relleno suave del color del trazo (concreto, losa, zona). */
const tono = { fill: "currentColor", fillOpacity: 0.18 } as const;
const tonoFuerte = { fill: "currentColor", fillOpacity: 0.4 } as const;
/** Barra de acero en sección. */
const Barra = ({ x, y, r = 1.35 }: { x: number; y: number; r?: number }) => <circle cx={x} cy={y} r={r} fill="currentColor" stroke="none" />;

/** Sección de viga o columna: concreto, estribo y cuatro barras. (x, y) esquina, l lado. */
function Seccion({ x, y, w, h }: { x: number; y: number; w: number; h: number }) {
  const r = 2.1;
  return (
    <>
      <rect x={x} y={y} width={w} height={h} rx={1} {...tono} />
      <rect x={x + 1.6} y={y + 1.6} width={w - 3.2} height={h - 3.2} rx={0.8} strokeWidth={0.9} />
      <Barra x={x + 1.6 + r} y={y + 1.6 + r} />
      <Barra x={x + w - 1.6 - r} y={y + 1.6 + r} />
      <Barra x={x + 1.6 + r} y={y + h - 1.6 - r} />
      <Barra x={x + w - 1.6 - r} y={y + h - 1.6 - r} />
    </>
  );
}

// ---------------------------------------------------------------- archivo
/** Abrir proyecto: carpeta abierta con un plano adentro. */
export const IcoAbrir = (p: PropsIcono) => (
  <Svg {...p}>
    <path d="M3.5 18.5V5.5A1.5 1.5 0 0 1 5 4h3.6l2 2.2H17a1.5 1.5 0 0 1 1.5 1.5V9.5" />
    <path d="M7.5 9.5V7.8h8.5v1.7" strokeWidth={0.9} />
    <path d="M3.5 18.5 6 11.3a1.4 1.4 0 0 1 1.3-.9H21a.9.9 0 0 1 .85 1.2L19.6 18a1.4 1.4 0 0 1-1.3.9H3.9" {...tono} />
  </Svg>
);

/** Guardar proyecto: disquete con su etiqueta. */
export const IcoGuardar = (p: PropsIcono) => (
  <Svg {...p}>
    <path d="M5 3.5h11.6l3.9 3.9V19a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.5Z" />
    <path d="M7.5 3.5v4.2h7.2V3.5" />
    <path d="M12.3 4.9v1.4" strokeWidth={1.2} />
    <rect x={6.8} y={12.5} width={10.4} height={8} rx={0.6} {...tono} />
    <path d="M9 15.3h6M9 17.8h4" strokeWidth={0.9} />
  </Svg>
);

/** Importar de ETABS: el pórtico del modelo entra a la bandeja. */
export const IcoImportarEtabs = (p: PropsIcono) => (
  <Svg {...p}>
    <path d="M3 4h10.5M3 8.75h10.5" />
    <path d="M3.8 4v9.5M8.25 4v9.5M12.7 4v9.5" strokeWidth={1.2} />
    <rect x={3} y={4} width={10.5} height={9.5} {...tono} stroke="none" />
    <path d="M2.3 13.5h11.9" strokeWidth={1} />
    <path d="M18.5 3.5v9.5M15.5 10l3 3 3-3" />
    <path d="M3 16.5v2.8a1.2 1.2 0 0 0 1.2 1.2h15.6a1.2 1.2 0 0 0 1.2-1.2v-2.8" />
  </Svg>
);

// ---------------------------------------------------------------- niveles y vistas
/** Plano de trabajo de la vista 3D: la losa del nivel con su rejilla. */
export const IcoPlanoTrabajo = (p: PropsIcono) => (
  <Svg {...p}>
    <path d="M2 18 8.5 9h13.5L15.5 18Z" {...tono} />
    <path d="M6.3 12h13.5M4.2 15h13.4M13 9l-6.5 9M17.5 9 11 18" strokeWidth={0.8} />
    <path d="M2 18h13.5" strokeWidth={1.9} />
  </Svg>
);

/** Etiquetas de nivel: el símbolo de nivel (▽ sobre la línea) con su rótulo. */
export const IcoNivelMarca = (p: PropsIcono) => (
  <Svg {...p}>
    <path d="M2.5 15h19" />
    <path d="M7 15 4.2 10.4h5.6Z" {...tonoFuerte} />
    <path d="M11.5 8.5h8M11.5 11.5h5.5" strokeWidth={1.2} />
    <path d="M2.5 19h19" strokeWidth={0.8} strokeDasharray="1.5 2" />
  </Svg>
);

/** Vista realista: bloque con caras iluminadas y el sol. */
export const IcoRealista = (p: PropsIcono) => (
  <Svg {...p}>
    <path d="M3 10.5 9.5 7.5l6.5 3-6.5 3Z" fill="currentColor" fillOpacity={0.12} />
    <path d="M3 10.5v7l6.5 3v-7Z" fill="currentColor" fillOpacity={0.45} />
    <path d="M9.5 13.5v7l6.5-3v-7Z" fill="currentColor" fillOpacity={0.25} />
    <circle cx={18.5} cy={5} r={2.2} />
    <path d="M18.5 1v.6M22.5 5h-.6M21.3 2.2l-.45.45M21.3 7.8l-.45-.45M15.7 2.2l.45.45" strokeWidth={1.1} />
  </Svg>
);

/** Aislar: un piso a la vista, los demás en línea oculta. */
export const IcoAislar = (p: PropsIcono) => (
  <Svg {...p}>
    <path d="M3 6.5 8.5 3.5h12.5L15.5 6.5Z" strokeDasharray="1.6 1.8" strokeWidth={1} />
    <path d="M3 13 8.5 10h12.5L15.5 13Z" {...tonoFuerte} />
    <path d="M3 19.5 8.5 16.5h12.5L15.5 19.5Z" strokeDasharray="1.6 1.8" strokeWidth={1} />
  </Svg>
);

/** Caja de sección: el bloque cortado por un plano. */
export const IcoCajaSeccion = (p: PropsIcono) => (
  <Svg {...p}>
    <path d="M8 6.25 16 10.75v9L8 15.25Z" {...tonoFuerte} strokeWidth={1.1} />
    <path d="M4 8.5 12 4l8 4.5v9L12 22l-8-4.5Z" />
    <path d="M4 8.5 12 13l8-4.5M12 13v9" strokeWidth={0.9} strokeDasharray="1.6 1.4" />
  </Svg>
);

// ---------------------------------------------------------------- diseño
/** Parámetros de diseño: reguladores. */
export const IcoParametros = (p: PropsIcono) => (
  <Svg {...p}>
    <path d="M3.5 6h4.3M12.2 6h8.3M3.5 12h9.3M17.2 12h3.3M3.5 18h2.3M10.2 18h10.3" />
    <circle cx={10} cy={6} r={2.2} {...tono} />
    <circle cx={15} cy={12} r={2.2} {...tono} />
    <circle cx={8} cy={18} r={2.2} {...tono} />
  </Svg>
);

/** Diseñar: la sección armada y la marcha. */
export const IcoDisenar = (p: PropsIcono) => (
  <Svg {...p}>
    <Seccion x={2.5} y={3} w={12} h={18} />
    <path d="M17 8.5v8.5l5.5-4.25Z" {...tonoFuerte} />
  </Svg>
);

/** Rediseñar: la sección armada dentro de la flecha que vuelve a empezar. */
export const IcoRedisenar = (p: PropsIcono) => (
  <Svg {...p}>
    <path d="M20.5 12a8.5 8.5 0 1 1-2.5-6" />
    <path d="M18.6 2.4 18 6l-3.6-.6" />
    <rect x={8} y={8} width={8} height={8} rx={0.8} {...tono} />
    <Barra x={10.3} y={10.3} r={1.1} /><Barra x={13.7} y={10.3} r={1.1} />
    <Barra x={10.3} y={13.7} r={1.1} /><Barra x={13.7} y={13.7} r={1.1} />
  </Svg>
);

/** Rediseñar con mis cambios: la flecha que vuelve a empezar alrededor del lápiz. */
export const IcoRedisenarCambios = (p: PropsIcono) => (
  <Svg {...p}>
    <path d="M20.5 12a8.5 8.5 0 1 1-2.5-6" />
    <path d="M18.6 2.4 18 6l-3.6-.6" />
    <path d="m14.6 7.8 1.6 1.6-5.9 5.9-2.2.6.6-2.2Z" {...tono} />
    <path d="m13.4 9 1.6 1.6" strokeWidth={0.9} />
  </Svg>
);

/** Armado automático: la sección armada con el destello. */
export const IcoArmadoAuto = (p: PropsIcono) => (
  <Svg {...p}>
    <Seccion x={2.5} y={8} w={13} h={13} />
    <path d="m19 1.5 1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1Z" {...tonoFuerte} strokeWidth={1.1} />
  </Svg>
);

/** Restablecer ediciones: borrador. */
export const IcoRestablecer = (p: PropsIcono) => (
  <Svg {...p}>
    <path d="m9.2 20.5-5-5a1.6 1.6 0 0 1 0-2.3l9.6-9.6a1.6 1.6 0 0 1 2.3 0l5 5a1.6 1.6 0 0 1 0 2.3l-9.6 9.6Z" />
    <path d="m4.2 15.5 5 5 5.1-5.1-5-5Z" {...tonoFuerte} stroke="none" />
    <path d="m9.3 10.4 5 5" />
    <path d="M9.2 20.5h11.3" />
  </Svg>
);

/** Cuadro de columnas: la tabla con la sección de cada columna. */
export const IcoCuadro = (p: PropsIcono) => (
  <Svg {...p}>
    <rect x={2.5} y={3.5} width={19} height={17} rx={1.5} />
    <path d="M2.5 8h19" />
    <rect x={2.5} y={3.5} width={19} height={4.5} rx={1.5} {...tono} stroke="none" />
    <path d="M8.8 3.5v17M15.2 3.5v17M2.5 15.5h19" strokeWidth={0.9} />
    {[5.65, 12, 18.35].map((x) => (
      <g key={x}><rect x={x - 1.8} y={10} width={3.6} height={3.6} rx={0.4} strokeWidth={0.9} /><Barra x={x} y={11.8} r={0.75} /></g>
    ))}
  </Svg>
);

/** Diseño por flexión y corte: la tabla de cálculo con sus verificaciones. */
export const IcoTablaDiseno = (p: PropsIcono) => (
  <Svg {...p}>
    <rect x={2.5} y={3.5} width={19} height={17} rx={1.5} />
    <path d="M2.5 8h19" />
    <rect x={2.5} y={3.5} width={19} height={4.5} rx={1.5} {...tono} stroke="none" />
    <path d="M9 8v12.5M15 8v12.5M2.5 12.2h19M2.5 16.4h19" strokeWidth={0.9} />
    <path d="M4.3 10.1h2.9M10.6 10.1h2.8M4.3 14.3h2.9M10.6 14.3h2.8M4.3 18.5h2.9M10.6 18.5h2.8" strokeWidth={0.9} />
    <path d="m16.8 10.2 1.1 1 2-2M16.8 14.4l1.1 1 2-2M16.8 18.6l1.1 1 2-2" strokeWidth={1.1} />
  </Svg>
);

/** Memoria de cálculo: la hoja con su título y una fórmula. */
export const IcoMemoria = (p: PropsIcono) => (
  <Svg {...p}>
    <path d="M6.2 2.5h8.3L19.5 7.5v12.6a1.4 1.4 0 0 1-1.4 1.4H6.2a1.4 1.4 0 0 1-1.4-1.4V3.9a1.4 1.4 0 0 1 1.4-1.4Z" />
    <path d="M14.5 2.5v5h5" {...tono} />
    <path d="M8 7h4" strokeWidth={1.3} />
    <path d="M12.4 10.8H8.2l2.3 2.6-2.3 2.6h4.2" strokeWidth={1.1} />
    <path d="M14.3 12.4h2.7M14.3 14.6h2.7M8.2 18.5h8.8" strokeWidth={0.9} />
  </Svg>
);

/** Plano en AutoCAD: la lámina con su rótulo, una viga y su cota. */
export const IcoAutocad = (p: PropsIcono) => (
  <Svg {...p}>
    <rect x={2} y={3.5} width={20} height={17} rx={1.5} />
    <path d="M15.5 20.5v-3.3H22" />
    <rect x={15.5} y={17.2} width={6.5} height={3.3} {...tono} stroke="none" />
    <path d="M4.5 9.5h1.6v6.5H4.5ZM15.9 9.5h1.6v6.5h-1.6Z" {...tonoFuerte} strokeWidth={0.9} />
    <path d="M6.1 10.3h9.8v2.6H6.1Z" {...tono} strokeWidth={1} />
    <path d="M5.3 7h11.4M5.3 6v2M16.7 6v2" strokeWidth={0.9} />
  </Svg>
);

// ---------------------------------------------------------------- detalle de vigas
/** Cotas: línea de cota con sus líneas de extensión, marcas y el número. */
export const IcoCotas = (p: PropsIcono) => (
  <Svg {...p}>
    <path d="M4 7v12M20 7v12" strokeWidth={1} />
    <path d="M4 15h16" />
    <path d="m2.6 16.4 2.8-2.8M18.6 16.4l2.8-2.8" strokeWidth={1.6} />
    <path d="M9 11h6" strokeWidth={1.8} />
  </Svg>
);

/** Secciones transversales: el corte de la viga con su estribo y sus barras. */
export const IcoSeccion = (p: PropsIcono) => (
  <Svg {...p}>
    <rect x={5.5} y={2.5} width={13} height={19} rx={1} {...tono} />
    <rect x={7.4} y={4.4} width={9.2} height={15.2} rx={0.9} strokeWidth={1} />
    <Barra x={9.6} y={6.6} /><Barra x={14.4} y={6.6} /><Barra x={12} y={6.6} />
    <Barra x={9.6} y={17.4} /><Barra x={14.4} y={17.4} />
    <path d="M7.4 6.8 9 5.2" strokeWidth={1} />
  </Svg>
);

/** Despiece: barras de distinto largo con sus ganchos. */
export const IcoDespiece = (p: PropsIcono) => (
  <Svg {...p}>
    <path d="M3.5 3.5v3h17v-3" strokeWidth={1.9} />
    <path d="M3.5 12h12.5" strokeWidth={1.9} />
    <path d="M7 17.5v3h13.5" strokeWidth={1.9} />
  </Svg>
);

/** Diagramas Mu y Vu: el momento bajo el eje y el cortante. */
export const IcoDiagramas = (p: PropsIcono) => (
  <Svg {...p}>
    <path d="M2.5 4.5h19" />
    <path d="M2.5 4.5c3.4 8.5 15.6 8.5 19 0" {...tono} />
    <path d="M2.5 17h19" />
    <path d="M2.5 17v-3.6L21.5 20.6V17" {...tono} />
  </Svg>
);

/** Zona de confinamiento: la viga entre sus apoyos con los extremos achurados (2h). */
export const IcoConfinamiento = (p: PropsIcono) => (
  <Svg {...p}>
    <path d="M2 4v16M22 4v16" />
    <rect x={2} y={8} width={20} height={8} />
    <path d="M2 11.5 5.5 8M2 15.5 9.5 8M6 16l3.5-3.5M18.5 16 22 12.5M14.5 16l7.5-7.5M14.5 12 18 8.5" strokeWidth={0.9} />
    <path d="M9.5 8v8M14.5 8v8" strokeWidth={0.9} strokeDasharray="1.4 1.4" />
  </Svg>
);

// ---------------------------------------------------------------- cimentación
const columnaPlanta = (x: number, y: number, l = 3.6) => <rect x={x - l / 2} y={y - l / 2} width={l} height={l} {...tonoFuerte} strokeWidth={1.1} />;

/** Zapata 1 × 1: la zapata en planta bajo su columna. */
export const IcoZapataAislada = (p: PropsIcono) => (
  <Svg {...p}>
    <rect x={4} y={4} width={16} height={16} rx={0.8} {...tono} />
    {columnaPlanta(12, 12, 5)}
  </Svg>
);

/** Zapata rectangular: dos esquinas definen la zapata. */
export const IcoZapataRect = (p: PropsIcono) => (
  <Svg {...p}>
    <rect x={2.5} y={6} width={19} height={12} rx={0.8} {...tono} strokeDasharray="2.2 1.6" />
    {columnaPlanta(12, 12, 4.4)}
    <rect x={1} y={4.5} width={3} height={3} fill="currentColor" stroke="none" />
    <rect x={20} y={16.5} width={3} height={3} fill="currentColor" stroke="none" />
  </Svg>
);

/** Viga de cimentación: dos zapatas unidas por la viga. */
export const IcoVigaCim = (p: PropsIcono) => (
  <Svg {...p}>
    <rect x={1.5} y={6.5} width={7} height={11} rx={0.6} strokeWidth={1} />
    <rect x={15.5} y={6.5} width={7} height={11} rx={0.6} strokeWidth={1} />
    <path d="M8.5 10.3h7M8.5 13.7h7" />
    <rect x={8.5} y={10.3} width={7} height={3.4} {...tono} stroke="none" />
    {columnaPlanta(5, 12)}
    {columnaPlanta(19, 12)}
  </Svg>
);

/** Cimiento corrido en el lindero: la franja del cimiento con el muro, junto a la línea de propiedad. */
export const IcoCimientoCorrido = (p: PropsIcono) => (
  <Svg {...p}>
    <path d="M1.5 4.5h21" strokeDasharray="5 1.6 1 1.6" strokeWidth={1.1} />
    <rect x={1.5} y={8} width={21} height={9} {...tono} />
    <path d="M1.5 11h21M1.5 14h21" strokeWidth={1.1} />
    <path d="M1.5 20.5h21" strokeWidth={0.8} strokeDasharray="1.5 2" />
  </Svg>
);

// ---------------------------------------------------------------- losas
/** Franja de diseño: la franja sobre el paño, con su eje. */
export const IcoFranja = (p: PropsIcono) => (
  <Svg {...p}>
    <rect x={2.5} y={3} width={19} height={18} rx={0.8} strokeWidth={0.9} strokeDasharray="1.6 1.6" />
    <rect x={2.5} y={8.5} width={19} height={7} {...tonoFuerte} />
    <path d="M1 12h22" strokeWidth={0.8} strokeDasharray="4 1.5 1 1.5" />
  </Svg>
);

/** Carga lineal (tabique): la carga repartida sobre la línea del tabique. */
export const IcoCargaLineal = (p: PropsIcono) => (
  <Svg {...p}>
    <path d="M3 4h18" />
    <path d="M5 4v8.5M12 4v8.5M19 4v8.5M3.5 11l1.5 1.5L6.5 11M10.5 11l1.5 1.5 1.5-1.5M17.5 11l1.5 1.5 1.5-1.5" strokeWidth={1.1} />
    <rect x={2.5} y={15.5} width={19} height={4} {...tonoFuerte} />
  </Svg>
);

/** Viga chata: banda ancha entre dos apoyos. */
export const IcoVigaChata = (p: PropsIcono) => (
  <Svg {...p}>
    <path d="M5 8.5h14v7H5Z" {...tono} />
    <path d="M5 12h14" strokeWidth={0.8} strokeDasharray="3 1.5 1 1.5" />
    {columnaPlanta(3.5, 12, 4.2)}
    {columnaPlanta(20.5, 12, 4.2)}
  </Svg>
);

/** Viga de borde: el paño de losa con la viga en su borde. */
export const IcoVigaBorde = (p: PropsIcono) => (
  <Svg {...p}>
    <rect x={2.5} y={3} width={19} height={18} rx={0.8} strokeWidth={0.9} strokeDasharray="1.6 1.6" />
    <rect x={2.5} y={16} width={19} height={5} {...tonoFuerte} />
  </Svg>
);

/** Vigueta de distribución: la vigueta que cruza las viguetas de la losa. */
export const IcoVigueta = (p: PropsIcono) => (
  <Svg {...p}>
    <path d="M5 3v18M10 3v18M15 3v18M20 3v18" strokeWidth={0.9} />
    <path d="M2 10.5h20v3H2Z" {...tonoFuerte} />
  </Svg>
);
