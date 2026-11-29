import { lazy, Suspense } from "react";
import { useBeamStore } from "../../store/useBeamStore";
import { IconoApp } from "../layout/TitleBar";
import { ModalArmadoConfig } from "./ModalArmadoConfig";
import { ModalSeccionesVigas } from "./ModalSeccionesVigas";
import { ModalCalculoCorte } from "./ModalCalculoCorte";
import { ModalExportarDxf } from "./ModalExportarDxf";
import { ModalDisenoFlexionCorte } from "./ModalDisenoFlexionCorte";
import { ModalImportarEtabs } from "./ModalImportarEtabs";
import { ModalPisosTipicos } from "./ModalPisosTipicos";
import { ModalElevaciones } from "./ModalElevaciones";
import { ModalColores, ModalFiltros, ModalVisualizacion } from "./ModalVista";
import { VentanaModal } from "./VentanaModal";

// La memoria de cálculo y las ventanas con fórmulas (KaTeX) se cargan aparte, la primera vez que se abren
const ModalReporteCalculo = lazy(() => import("./ModalReporteCalculo").then((m) => ({ default: m.ModalReporteCalculo })));
const ModalAyudaNorma = lazy(() => import("./ModalAyudaNorma").then((m) => ({ default: m.ModalAyudaNorma })));
const columnas = () => import("./ModalesColumnas");
const ModalConfigColumnas = lazy(() => columnas().then((m) => ({ default: m.ModalConfigColumnas })));
const ModalCuadroColumnas = lazy(() => columnas().then((m) => ({ default: m.ModalCuadroColumnas })));
const ModalMemoriaColumna = lazy(() => columnas().then((m) => ({ default: m.ModalMemoriaColumna })));
const ModalPisosColumnas = lazy(() => columnas().then((m) => ({ default: m.ModalPisosColumnas })));
const ModalSeccionesColumnas = lazy(() => columnas().then((m) => ({ default: m.ModalSeccionesColumnas })));
const cimentacion = () => import("./ModalesCimentacion");
const ModalSeccionesCimentacion = lazy(() => cimentacion().then((m) => ({ default: m.ModalSeccionesCimentacion })));
const ModalSueloCimentacion = lazy(() => cimentacion().then((m) => ({ default: m.ModalSueloCimentacion })));
const ModalMemoriaZapata = lazy(() => import("./ModalMemoriaZapata").then((m) => ({ default: m.ModalMemoriaZapata })));
const ModalMemoriaMuro = lazy(() => import("./ModalMemoriaMuro").then((m) => ({ default: m.ModalMemoriaMuro })));

function ModalAcerca() {
  const cerrar = useBeamStore((s) => s.cerrarModal);
  const modo = useBeamStore((s) => s.modo);
  return (
    <VentanaModal titulo="Acerca de STRUCTURAL DESIGN" ancho={380} onCerrar={cerrar} maximizable={false} minimizable={false}
                  pie={<><div className="flex-1" /><button type="button" className="sb-btn w-[76px]" onClick={cerrar}>OK</button></>}>
      <div className="flex gap-3 px-4 py-3 text-[11px]">
        <IconoApp size={36} />
        <div>
          <div className="text-[13px] font-semibold">STRUCTURAL DESIGN 0.1</div>
          <p className="mt-1 text-[var(--sb-text-dim)]">Diseño y detallado de vigas continuas de concreto armado según NTE E.060 con criterios del ACI 318.</p>
          <p className="mt-1 text-[var(--sb-text-dim)]">Motor: motor (Python) · {modo === "electron" ? "conectado por IPC" : "modo navegador (diseños precalculados)"}.</p>
        </div>
      </div>
    </VentanaModal>
  );
}

export function Modales() {
  return <Suspense fallback={null}><ModalActivo /></Suspense>;
}

function ModalActivo() {
  const modal = useBeamStore((s) => s.modal);
  switch (modal) {
    case "armado": return <ModalArmadoConfig />;
    case "etabs": return <ModalImportarEtabs />;
    case "pisos": return <ModalPisosTipicos />;
    case "memoria": return <ModalReporteCalculo />;
    case "tabla": return <ModalDisenoFlexionCorte />;
    case "acerca": return <ModalAcerca />;
    case "corte": return <ModalCalculoCorte />;
    case "dxf": return <ModalExportarDxf />;
    case "secciones": return <ModalSeccionesVigas />;
    case "ayuda": return <ModalAyudaNorma />;
    case "elevaciones": return <ModalElevaciones />;
    case "filtros": return <ModalFiltros />;
    case "colores": return <ModalColores />;
    case "visualizacion": return <ModalVisualizacion />;
    case "pisos_columnas": return <ModalPisosColumnas />;
    case "secciones_columnas": return <ModalSeccionesColumnas />;
    case "config_columnas": return <ModalConfigColumnas />;
    case "memoria_columna": return <ModalMemoriaColumna />;
    case "cuadro_columnas": return <ModalCuadroColumnas />;
    case "memoria_muro": return <ModalMemoriaMuro />;
    case "secciones_cimentacion": return <ModalSeccionesCimentacion />;
    case "suelo_cimentacion": return <ModalSueloCimentacion />;
    case "memoria_zapata": return <ModalMemoriaZapata />;
    default: return null;
  }
}
