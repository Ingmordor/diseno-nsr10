import { ChevronLeft, ChevronRight, DraftingCompass, FileText, MoveHorizontal, Redo2, RotateCcw, Trash2, Undo2, Wand2 } from "lucide-react";
import { useMemo } from "react";
import { modoBackend } from "../../api/backend";
import { useBeamStore } from "../../store/useBeamStore";
import { useColumnStore } from "../../store/useColumnStore";
import { BotonHerramienta, Separador } from "../ui/MenuDesplegable";

/** Barra inferior del panel «Columna» (mismo formato que la del detallado de vigas). */
export function BarraColumna() {
  const s = useBeamStore();
  const cs = useColumnStore();
  const id = cs.columnaActiva;
  const r = id ? cs.disenos[id] : undefined;
  const g = r?.grupo_armado;
  const h = g ? cs.historial[g] : undefined;
  const editable = modoBackend() === "electron";
  const cad = cs.capaSeccion === "cad";   // vista AUTOCAD: solo lectura, sin controles de edición ni cotas de ayuda

  // Columnas del nivel de la activa, con su estado si ya se diseñaron
  const lista = useMemo(() => {
    const nivel = s.edificio?.columnas.find((c) => c.id === id)?.nivel ?? s.nivel;
    return (s.edificio?.columnas ?? []).filter((c) => (c.nivel ?? nivel) === nivel);
  }, [s.edificio, s.nivel, id]);
  const estado = (k: string) => {
    const q = cs.resumen[k];
    const lapiz = cs.ediciones[q?.grupo_armado ?? k] ? "  ✎" : "";
    return q ? `   ${q.cumple ? "OK" : q.estado_global === "falta_transversal" ? "~" : "✕"} ${q.dc_max.toFixed(2)}${lapiz}` : lapiz;
  };
  const mover = (d: 1 | -1) => {
    const i = lista.findIndex((c) => c.id === id);
    const sig = lista[(i + d + lista.length) % lista.length];
    if (sig) void s.abrirColumna(sig.id);
  };
  const pendiente = !!id && !!cs.pendiente[id];
  // Sin ediciones el motor propone el longitudinal (la menor cuantía que resiste) y, sobre él, estribos y grapas
  const automatica = () => void cs.restablecer().then(() => cs.calcular())
    .then((m) => s.setMensaje(`Armado automático · ${m}`)).catch((e: unknown) => s.setMensaje(e instanceof Error ? e.message : String(e)));

  return (
    <div className="flex min-h-[24px] shrink-0 flex-wrap items-center gap-x-[2px] gap-y-[1px] whitespace-nowrap border-t border-[var(--sb-border)] bg-[var(--sb-panel)] px-1.5 text-[10.5px]">
      <select className="sb-input h-[18px] w-[150px] shrink-0 text-[10.5px]" value={id ?? ""} onChange={(e) => void s.abrirColumna(e.target.value)}>
        {lista.map((c) => <option key={c.id} value={c.id}>{c.label} · {c.nivel}{estado(c.id)}</option>)}
      </select>
      <BotonHerramienta titulo="Columna anterior" onClick={() => mover(-1)}><ChevronLeft size={12} /></BotonHerramienta>
      <BotonHerramienta titulo="Columna siguiente" onClick={() => mover(1)}><ChevronRight size={12} /></BotonHerramienta>
      <Separador />
      {!cad && (
        <BotonHerramienta titulo="Armado automático: longitudinal, estribos complementarios y grapas (descarta ediciones)" onClick={automatica} deshabilitado={!r || !editable}>
          <Wand2 size={12} />
        </BotonHerramienta>
      )}
      <BotonHerramienta titulo="Deshacer (Ctrl+Z)" onClick={() => void cs.deshacer()} deshabilitado={!h?.pasado.length}><Undo2 size={12} /></BotonHerramienta>
      <BotonHerramienta titulo="Rehacer (Ctrl+Y)" onClick={() => void cs.rehacer()} deshabilitado={!h?.futuro.length}><Redo2 size={12} /></BotonHerramienta>
      <BotonHerramienta titulo="Restablecer el armado editado" onClick={() => void cs.restablecer()} deshabilitado={!g || !cs.ediciones[g]}><Trash2 size={12} /></BotonHerramienta>
      <BotonHerramienta titulo="Memoria de cálculo de la columna" onClick={() => s.abrirModal("memoria_columna")} deshabilitado={!r || pendiente}><FileText size={12} /></BotonHerramienta>
      <BotonHerramienta titulo="Plano de columnas en AutoCAD (sección, alzado, despiece y cuadro del nivel)" onClick={() => s.abrirModal("dxf")} deshabilitado={!r || pendiente}>
        <DraftingCompass size={12} />
      </BotonHerramienta>
      {!cad && (
        <>
          <Separador />
          <BotonHerramienta titulo="Rediseñar con la configuración actual" onClick={() => id && void cs.aplicarConfig(cs.config)} deshabilitado={!id}><RotateCcw size={12} /></BotonHerramienta>
          <BotonHerramienta titulo="Cotas entre barras" activo={cs.verSeparacion} onClick={cs.toggleSeparacion} deshabilitado={!r}>
            <MoveHorizontal size={12} />
          </BotonHerramienta>
        </>
      )}
      {!editable && <span className="ml-2 text-[10px] text-[var(--sb-label-orange)]">Edición del armado: app de escritorio</span>}
    </div>
  );
}
