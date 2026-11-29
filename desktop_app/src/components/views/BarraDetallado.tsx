import {
  AlignLeft, ChevronLeft, ChevronRight, FileText, LayoutGrid, RotateCcw, Ruler, Table2, Trash2, TrendingUp, TriangleAlert, Wand2,
} from "lucide-react";
import { useBeamStore, vigaDe } from "../../store/useBeamStore";
import { motivoGravedad, TEXTO_MOTIVO } from "../../lib/sistemaViga";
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
  const adv = p?.resumen_diseno.advertencias.length ?? 0;
  const vd = s.vistaDetalle;

  const toggleCompresion = () => void s.aplicarConfig({
    ...s.config, armado: { ...s.config.armado, considerar_as_compresion: !s.config.armado.considerar_as_compresion },
  });
  const toggleAlbanileria = () => {
    const nuevo = sistemaDir === "albanileria" ? "porticos" : "albanileria";
    void s.aplicarConfig({ ...s.config, ...(dir === "X" ? { sistema_x: nuevo } : { sistema_y: nuevo }) });
  };
  const verAdvertencias = () => {
    if (!p || !viga) return;
    s.setMensaje(adv ? `${viga.label}: ${p.resumen_diseno.advertencias.join(" · ")}` : `${viga.label}: sin advertencias.`);
  };

  return (
    <div className="flex min-h-[24px] shrink-0 flex-wrap items-center gap-x-[2px] gap-y-[1px] whitespace-nowrap border-t border-[var(--sb-border)] bg-[var(--sb-panel)] px-1.5 text-[10.5px]">
      <BotonHerramienta titulo="Pórtico anterior" onClick={() => s.moverViga(-1)}><ChevronLeft size={12} /></BotonHerramienta>
      <BotonHerramienta titulo="Pórtico siguiente" onClick={() => s.moverViga(1)}><ChevronRight size={12} /></BotonHerramienta>
      <Separador />
      <BotonHerramienta titulo="Rediseñar desde cero" onClick={() => { s.restablecerEdiciones(); void s.redisenarActiva(); }}>
        <RotateCcw size={12} />
      </BotonHerramienta>
      <BotonHerramienta
        titulo={"Rediseñar con mis cambios" + (fijo ? ` · ${fijo.barras.length} barra(s) fijada(s)` : "")}
        activo={!!fijo} onClick={() => void s.completarArmado()} deshabilitado={!p || (nEdBarras === 0 && !fijo)}>
        <Wand2 size={12} />
      </BotonHerramienta>
      <BotonHerramienta titulo={`Restablecer ediciones manuales (${nEd})`} onClick={s.restablecerEdiciones} deshabilitado={nEd === 0}><Trash2 size={12} /></BotonHerramienta>
      <BotonHerramienta titulo="Advertencias" onClick={verAdvertencias} deshabilitado={!p}>
        <span className="relative flex items-center">
          <TriangleAlert size={12} className={adv > 0 ? "text-[var(--sb-label-orange)]" : ""} />
          {adv > 0 && (
            <span className="ml-[1px] rounded-[3px] bg-[var(--sb-label-orange)] px-[2px] text-[8px] font-semibold leading-[10px] text-white">{adv}</span>
          )}
        </span>
      </BotonHerramienta>
      <BotonHerramienta titulo="Memoria de cálculo de todo el pórtico (pdf)" onClick={() => s.abrirModal("memoria")} deshabilitado={!p}><FileText size={12} /></BotonHerramienta>
      <BotonHerramienta titulo="Diseño por flexión y corte" onClick={() => s.abrirModal("tabla")} deshabilitado={!p}><Table2 size={12} /></BotonHerramienta>
      <Separador />
      <BotonHerramienta titulo="Usar acero en compresión" activo={s.config.armado.considerar_as_compresion}
                        onClick={toggleCompresion}><i className="font-serif">A's</i></BotonHerramienta>
      <BotonHerramienta titulo={`Albañilería en dirección ${dir}: momentos sísmicos × 1.25`} activo={sistemaDir === "albanileria"}
                        onClick={toggleAlbanileria} deshabilitado={!!motivo}>×1.25</BotonHerramienta>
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
      <BotonHerramienta titulo="Escala ampliada ×1.2" activo={vd.escala12} onClick={() => s.toggleVistaDetalle("escala12")}>1.2</BotonHerramienta>
      <BotonHerramienta titulo="Mostrar/ocultar cotas y rótulos" activo={vd.cotas} onClick={() => s.toggleVistaDetalle("cotas")}><Ruler size={11} /></BotonHerramienta>
      <BotonHerramienta titulo="Mostrar/ocultar secciones transversales" activo={vd.secciones} onClick={() => s.toggleVistaDetalle("secciones")}><LayoutGrid size={11} /></BotonHerramienta>
      <BotonHerramienta titulo="Mostrar/ocultar despiece" activo={vd.despiece} onClick={() => s.toggleVistaDetalle("despiece")}><AlignLeft size={11} /></BotonHerramienta>
      <BotonHerramienta titulo="Mostrar/ocultar diagramas Mu y Vu" activo={vd.diagramas} onClick={() => s.toggleVistaDetalle("diagramas")}><TrendingUp size={11} /></BotonHerramienta>
      <BotonHerramienta titulo="Mostrar/ocultar zona de confinamiento (2h desde la cara de los apoyos)" activo={vd.confinamiento} onClick={() => s.toggleVistaDetalle("confinamiento")}>
        <svg width={12} height={11} viewBox="0 0 12 11" fill="none" stroke="currentColor" strokeWidth={0.9}>
          <rect x={0.5} y={0.5} width={11} height={10} />
          <path d="M0.5 5 5 0.5M0.5 9.5 9.5 0.5M4 10.5 11.5 3M8 10.5l3.5-3.5" />
        </svg>
      </BotonHerramienta>
    </div>
  );
}
