import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  IcoAutocad, IcoConfinamiento, IcoCotas, IcoDespiece, IcoDiagramas, IcoRedisenar, IcoRedisenarCambios, IcoRestablecer, IcoSeccion,

} from "../ui/Iconos";
import { estilosActivos } from "../../lib/estiloAutocad";
import { useBeamStore, vigaDe } from "../../store/useBeamStore";
import { motivoGravedad, TEXTO_MOTIVO } from "../../lib/sistemaViga";
import { usaAlbanileria } from "../../lib/sistemaProyecto";
import { BotonHerramienta, Separador } from "../ui/MenuDesplegable";

export function BarraDetallado() {
  const s = useBeamStore();
  const viga = vigaDe(s.edificio, s.vigaActiva);
  const p = s.vigaActiva ? s.disenos[s.vigaActiva] : undefined;
  const ed = s.vigaActiva ? s.ediciones[s.vigaActiva] : undefined;
  const edEst = s.vigaActiva ? s.edicionesEstribos[s.vigaActiva] : undefined;
  const nEdBarras = Object.keys(ed ?? {}).length;
  const nEd = nEdBarras + Object.keys(edEst ?? {}).length;
  const fijo = s.vigaActiva ? s.armadoFijo[s.vigaActiva] : undefined;
  const dir = viga?.direccion ?? "X";
  const sistemaDir = dir === "X" ? s.config.sistema_x : s.config.sistema_y;
  const motivo = viga ? motivoGravedad(s.config, s.edificio, viga) : null;
  const vd = s.vistaDetalle;

  const toggleCompresion = () => void s.aplicarConfig({
    ...s.config, armado: { ...s.config.armado, considerar_as_compresion: !s.config.armado.considerar_as_compresion },
  });
  const toggleAlbanileria = () => {
    const nuevo = sistemaDir === "albanileria" ? "porticos" : "albanileria";
    void s.aplicarConfig({ ...s.config, ...(dir === "X" ? { sistema_x: nuevo } : { sistema_y: nuevo }) });
  };
  return (
    <div className="flex min-h-[24px] shrink-0 flex-wrap items-center gap-x-[2px] gap-y-[1px] whitespace-nowrap border-t border-[var(--sb-border)] bg-[var(--sb-panel)] px-1.5 text-[10.5px]">
      <BotonHerramienta titulo="Pórtico anterior" onClick={() => s.moverViga(-1)}><ChevronLeft size={12} /></BotonHerramienta>
      <BotonHerramienta titulo="Pórtico siguiente" onClick={() => s.moverViga(1)}><ChevronRight size={12} /></BotonHerramienta>
      <Separador />
      <BotonHerramienta titulo="Diseñar este elemento" onClick={() => { s.restablecerEdiciones(); void s.redisenarActiva(); }}>
        <IcoRedisenar size={13} />
      </BotonHerramienta>
      <BotonHerramienta
        titulo={"Rediseñar con mis cambios" + (fijo ? ` · ${fijo.barras.length} barra(s) fijada(s)` : "")}
        activo={!!fijo} onClick={() => void s.completarArmado()} deshabilitado={!p || (nEdBarras === 0 && !fijo)}>
        <IcoRedisenarCambios size={13} />
      </BotonHerramienta>
      <BotonHerramienta titulo={`Restablecer ediciones manuales (${nEd})`} onClick={s.restablecerEdiciones} deshabilitado={nEd === 0}><IcoRestablecer size={13} /></BotonHerramienta>
      <BotonHerramienta titulo="Plano en AutoCAD" onClick={() => void s.enviarAutocad(estilosActivos(), { tipo: "viga" })} deshabilitado={!p}>
        <IcoAutocad size={13} />
      </BotonHerramienta>
      <Separador />
      <BotonHerramienta titulo="Usar acero en compresión" activo={s.config.armado.considerar_as_compresion}
                        onClick={toggleCompresion}><i className="font-serif">A's</i></BotonHerramienta>
      {/* ×1.25 solo existe en un proyecto con albañilería confinada; las advertencias ya están en la vista */}
      {usaAlbanileria(s.config) && (
        <BotonHerramienta titulo={`Albañilería en dirección ${dir}: momentos sísmicos × 1.25`} activo={sistemaDir === "albanileria"}
                          onClick={toggleAlbanileria} deshabilitado={!!motivo}>×1.25</BotonHerramienta>
      )}
      <BotonHerramienta
        titulo={motivo
          ? `Solo por gravedad (${TEXTO_MOTIVO[motivo]}): sin los requisitos sísmicos del cap. 21. Clic: diseño sísmico de su dirección`
          : "Diseño sísmico de su dirección. Clic: solo por gravedad (sin cap. 21: sin Mpr, sin confinamiento 2h, sin M⁺ ≥ M⁻/k)"}
        activo={!!motivo} deshabilitado={!viga || s.ocupado}
        onClick={() => viga && void s.setGravedadViga(viga.id_viga, !motivo)}>Gravedad</BotonHerramienta>
      <label className="mx-1 flex cursor-pointer items-center gap-1 text-[10px] text-[var(--sb-text-dim)]"
             title="Al avanzar o retroceder (< >), saltar únicamente entre las vigas que no verifican">
        <input type="checkbox" className="sb-check" checked={vd.soloNoVerifica} onChange={() => s.toggleVistaDetalle("soloNoVerifica")} />
        No verifica
      </label>
      <Separador />
      <BotonHerramienta titulo="Mostrar/ocultar cotas y rótulos" activo={vd.cotas} onClick={() => s.toggleVistaDetalle("cotas")}><IcoCotas size={12} /></BotonHerramienta>
      <BotonHerramienta titulo="Mostrar/ocultar secciones transversales" activo={vd.secciones} onClick={() => s.toggleVistaDetalle("secciones")}><IcoSeccion size={12} /></BotonHerramienta>
      <BotonHerramienta titulo="Mostrar/ocultar despiece" activo={vd.despiece} onClick={() => s.toggleVistaDetalle("despiece")}><IcoDespiece size={12} /></BotonHerramienta>
      <BotonHerramienta titulo="Mostrar/ocultar diagramas Mu y Vu" activo={vd.diagramas} onClick={() => s.toggleVistaDetalle("diagramas")}><IcoDiagramas size={12} /></BotonHerramienta>
      <BotonHerramienta titulo="Mostrar/ocultar zona de confinamiento (2h desde la cara de los apoyos)" activo={vd.confinamiento} onClick={() => s.toggleVistaDetalle("confinamiento")}>
        <IcoConfinamiento size={12} />
      </BotonHerramienta>
    </div>
  );
}
