import { abrirSeccionArchivo, abrirSeccionNueva, cargarSeccionesEjemplo } from "../../lib/seccionDibujada";
import { ChevronDown, ChevronUp, FileInput, Filter, FolderOpen, Play, Redo2, Save, Settings, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { FUNCIONES } from "../../lib/funciones";
import { exportarIFC } from "../../lib/ifc";
import { abrirProyecto, guardarProyecto } from "../../lib/proyecto";
import { useBeamStore, VISIBLE_INICIAL } from "../../store/useBeamStore";
import { cuantosFiltros, PanelFiltro, useTipoVistaActiva } from "../ui/PanelFiltro";
import { useColumnStore } from "../../store/useColumnStore";
import { useMuroStore } from "../../store/useMuroStore";
import { useCimentacionStore, resultadoVigente } from "../../store/useCimentacionStore";
import { columnasBase } from "../../lib/cimentacion";
import type { ModoDiseno } from "../../types/beamDTO";
import { BarraMenus, BotonHerramienta, Separador, type ItemMenu } from "../ui/MenuDesplegable";

/** Diseña las columnas de un nivel (o de todo el edificio) y lo informa en la barra de estado. */
export async function disenarColumnas(nivel?: string): Promise<void> {
  const b = useBeamStore.getState();
  b.setMensaje(`Diseñando columnas${nivel ? ` de ${nivel}` : " del edificio"}…`);
  try {
    b.setMensaje(await useColumnStore.getState().disenarTodas(nivel));
  } catch (e) {
    b.setMensaje(`Error: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    useBeamStore.setState({ progreso: null });
  }
}

/** Memoria de cimentación: abre la de la zapata más crítica (mayor D/C); en la ventana se elige otra. */
function abrirMemoriaZapata(): void {
  const c = useCimentacionStore.getState();
  const calc = c.zapatas.filter((q) => c.resultado?.zapatas[q.id]);
  const critica = calc.reduce<(typeof calc)[number] | null>((m, q) => (!m || c.resultado!.zapatas[q.id].dc > c.resultado!.zapatas[m.id].dc ? q : m), null);
  if (critica) c.setZapataActiva(critica.id);
  useBeamStore.getState().abrirModal("memoria_zapata");
}

/** La memoria de columnas muestra la verificación biaxial: necesita la superficie. */
const abrirMemoriaColumna = () => {
  void useColumnStore.getState().completar().then(() => useBeamStore.getState().abrirModal("memoria_columna"));
};

/** Cimentación al SAFE abierto, con las huellas físicas de las columnas de la base (como Verificar). */
async function exportarSafe(modo: "completo" | "cargas"): Promise<void> {
  const b = useBeamStore.getState();
  if (!b.edificio) return;
  const huellas = Object.fromEntries(columnasBase(b.edificio, b.offsetsApoyos).map((q) => [q.c.id, q.huella])) as Record<string, [number, number][]>;
  b.setMensaje(modo === "completo" ? "Exportando la cimentación a SAFE…" : "Exportando las cargas de la base a SAFE…");
  try {
    b.setMensaje(await useCimentacionStore.getState().exportarSafe(modo, { huellas }));
  } catch (e) {
    b.setMensaje(`No se pudo exportar a SAFE: ${e instanceof Error ? e.message : String(e)}`);
  }
}

export function MenuBar() {
  const s = useBeamStore();
  const cs = useColumnStore();
  const v = s.visible;
  const hayViga = !!s.vigaActiva && !!s.disenos[s.vigaActiva];
  const hayColumna = !!cs.columnaActiva && !!cs.disenos[cs.columnaActiva] && !cs.pendiente[cs.columnaActiva];
  const col = s.modoDiseno === "columnas", vigas = s.modoDiseno === "vigas", placas = s.modoDiseno === "placas";
  // Deshacer, rehacer, dxf y pdf actúan sobre el diseño activo; albañilería no tiene diseño
  const hayMuro = useMuroStore((m) => !!m.muroActivo && !!m.resultados[m.muroActivo]);
  const hayPlaca = useMuroStore((m) => !!m.muroActivo && !!m.secciones[m.muroActivo]);
  const cim = s.modoDiseno === "cimentacion";
  const hayCimentacion = useCimentacionStore((c) => c.zapatas.length > 0 && resultadoVigente(c));
  const hayDiseno = col ? hayColumna : placas ? hayPlaca : cim ? hayCimentacion : vigas && hayViga;
  const archivo: ItemMenu[] = [
    { etiqueta: "Abrir proyecto…", atajo: "Ctrl+O", accion: () => void abrirProyecto() },
    { etiqueta: "Guardar proyecto", atajo: "Ctrl+S", accion: () => void guardarProyecto(), deshabilitado: !s.edificio },
    { etiqueta: "Guardar proyecto como…", accion: () => void guardarProyecto(true), deshabilitado: !s.edificio },
    { tipo: "separador" },
    { etiqueta: "Importar de ETABS…", accion: () => s.abrirModal("etabs") },
    { etiqueta: "Reabrir último modelo de ETABS", accion: () => void s.cargarModelo("etabs_json"), deshabilitado: s.modo !== "electron" },
    { etiqueta: "Cargar el ejemplo", accion: () => void s.cargarModelo("demo") },
    { tipo: "separador" },
    { etiqueta: "Exportar a AutoCAD (dxf)…", accion: () => s.abrirModal("dxf"), deshabilitado: !hayDiseno },
    { etiqueta: "Memoria de cálculo (pdf)…", accion: () => (placas ? s.abrirModal("memoria_muro") : col ? abrirMemoriaColumna() : cim ? abrirMemoriaZapata() : s.abrirModal("memoria")), deshabilitado: placas ? !hayMuro : !hayDiseno },
    { etiqueta: "Exportar armado a IFC…", accion: () => void exportarIFC() },
    { tipo: "separador" },
    { etiqueta: "Salir", accion: () => window.structuralBeam?.window.close() },
  ];
  const editar: ItemMenu[] = [
    { etiqueta: "Deshacer", atajo: "Ctrl+Z", accion: col ? () => void cs.deshacer() : s.deshacer, deshabilitado: !col && !vigas },
    { etiqueta: "Rehacer", atajo: "Ctrl+Y", accion: col ? () => void cs.rehacer() : s.rehacer, deshabilitado: !col && !vigas },
    { tipo: "separador" },
    { etiqueta: "Restablecer armado de la viga", accion: s.restablecerEdiciones, deshabilitado: !vigas || !hayViga },
    { etiqueta: "Restablecer columnas movidas", accion: s.restablecerApoyos, deshabilitado: !Object.keys(s.offsetsApoyos).length },
  ];
  const ver: ItemMenu[] = [
    { etiqueta: "Planta", atajo: "pln", accion: () => s.setTipoVista("planta") },
    { etiqueta: "Nueva ventana de vista", atajo: "+", accion: () => s.nuevaVista() },
    { etiqueta: "Elevación del eje", atajo: "elv", accion: () => (s.pestanaIzq === "detallado" ? s.abrirElevacion() : s.abrirModal("elevaciones")), deshabilitado: !s.edificio },
    { etiqueta: "Detallado de la viga", accion: () => s.setPestanaIzq("detallado"), deshabilitado: !s.detalladoAbierto },
    { etiqueta: "Vista 3D", atajo: "3-d", accion: s.abrirVista3D },
    { tipo: "separador" },
    { etiqueta: "Ejes", accion: () => s.toggleVisible("ejes"), marcado: v.ejes },
    { etiqueta: "Cotas", accion: () => s.toggleVisible("cotas"), marcado: v.cotas },
    { etiqueta: "Nombres de viga", accion: () => s.toggleVisible("nombres"), marcado: v.nombres },
    { etiqueta: "Diagrama de momentos M33", accion: () => s.toggleVisible("m33"), marcado: v.m33 },
    { etiqueta: "Diagrama de cortantes V22", accion: () => s.toggleVisible("v22"), marcado: v.v22 },
    ...(s.modoDiseno !== "vigas" ? [
      { etiqueta: "Momentos M22 (columnas y muros)", accion: () => s.toggleVisible("m22"), marcado: !!v.m22 },
      { etiqueta: "Cortantes V33 (columnas y muros)", accion: () => s.toggleVisible("v33"), marcado: !!v.v33 },
    ] : []),
    { etiqueta: "Fuerza axial P (columnas y muros)", accion: () => s.toggleVisible("p"), marcado: v.p, deshabilitado: vigas },
    { etiqueta: "Elementos extruidos", accion: () => s.toggleVisible("ext"), marcado: v.ext },
    { etiqueta: "Losas", accion: () => s.toggleVisible("losas"), marcado: v.losas },
    { tipo: "separador" },
    { etiqueta: "Filtros…", accion: () => s.abrirModal("filtros") },
    { etiqueta: "Colores…", accion: () => s.abrirModal("colores") },
    { tipo: "separador" },
    { etiqueta: "Nivel superior", atajo: "▲", accion: () => s.moverNivel(1) },
    { etiqueta: "Nivel inferior", atajo: "▼", accion: () => s.moverNivel(-1) },
  ];
  // Solo las opciones del diseño activo
  const diseno: ItemMenu[] = vigas ? [
    { etiqueta: "Parámetros de diseño…", accion: () => s.abrirModal("armado") },
    { etiqueta: "Pisos y ejes típicos…", accion: () => s.abrirModal("pisos") },
    { etiqueta: "Secciones de vigas…", accion: () => s.abrirModal("secciones"), deshabilitado: !s.edificioOriginal },
    { tipo: "separador" },
    { etiqueta: "Diseñar todo", accion: () => void s.disenarTodo() },
    { etiqueta: "Rediseñar viga activa", accion: () => void s.redisenarActiva(), deshabilitado: !s.vigaActiva },
    { etiqueta: "Diseño por flexión y corte…", accion: () => s.abrirModal("tabla"), deshabilitado: !hayViga },
    { etiqueta: "Memoria de cálculo…", accion: () => s.abrirModal("memoria"), deshabilitado: !hayViga },
    { tipo: "separador" },
    { etiqueta: "Exportar a AutoCAD…", accion: () => s.abrirModal("dxf"), deshabilitado: !hayViga },
  ] : col ? [
    { etiqueta: "Parámetros de columnas…", accion: () => s.abrirModal("config_columnas") },
    { etiqueta: "Pisos típicos de columnas…", accion: () => s.abrirModal("pisos_columnas"), deshabilitado: !s.edificio },
    { etiqueta: "Secciones de columnas…", accion: () => s.abrirModal("secciones_columnas"), deshabilitado: !s.edificio },
    { tipo: "separador" },
    { etiqueta: "Diseñar columnas del nivel", accion: () => void disenarColumnas(s.nivel) },
    { etiqueta: "Diseñar todas las columnas", accion: () => void disenarColumnas() },
    { etiqueta: "Cuadro de columnas…", accion: () => s.abrirModal("cuadro_columnas") },
    { etiqueta: "Memoria de cálculo de columna…", accion: () => s.abrirModal("memoria_columna"), deshabilitado: !hayColumna },
    { etiqueta: "Plano de columnas en AutoCAD…", accion: () => s.abrirModal("dxf"), deshabilitado: !Object.keys(cs.resumen).length },
  ] : s.modoDiseno === "cimentacion" ? [
    { etiqueta: "Suelo y criterios…", accion: () => s.abrirModal("suelo_cimentacion") },
    { etiqueta: "Secciones de cimentación…", accion: () => s.abrirModal("secciones_cimentacion") },
    { tipo: "separador" },
    { etiqueta: "Memoria de cálculo de la zapata…", accion: () => abrirMemoriaZapata(), deshabilitado: !hayCimentacion },
    { etiqueta: "Plano de cimentación en AutoCAD…", accion: () => s.abrirModal("dxf"), deshabilitado: !hayCimentacion },
    { tipo: "separador" },
    { etiqueta: "Exportar a SAFE: modelo completo", accion: () => void exportarSafe("completo"), deshabilitado: !useCimentacionStore.getState().zapatas.length },
    { etiqueta: "Exportar a SAFE: solo cargas", accion: () => void exportarSafe("cargas"), deshabilitado: !s.edificio },
  ] : [
    ...(placas ? [{ etiqueta: "Dibujar sección de placa…", accion: () => void abrirSeccionNueva() },
      { etiqueta: "Abrir sección de placa…", accion: () => void abrirSeccionArchivo() },
      { etiqueta: "Secciones de placa de ejemplo (PL-01 a PL-04)", accion: () => void cargarSeccionesEjemplo() }, { tipo: "separador" as const },
      { etiqueta: "Memoria de cálculo del muro…", accion: () => s.abrirModal("memoria_muro"), deshabilitado: !hayMuro }]
      : [{ etiqueta: "Sin diseño disponible para estos muros", accion: () => undefined, deshabilitado: true }]),
  ];
  const opciones: ItemMenu[] = [
    { etiqueta: "Tema claro", accion: () => s.setTema("claro"), marcado: s.tema === "claro" },
    { etiqueta: "Tema oscuro", accion: () => s.setTema("oscuro"), marcado: s.tema === "oscuro" },
    { etiqueta: "Visualización…", accion: () => s.abrirModal("visualizacion") },
  ];
  const ayuda: ItemMenu[] = [
    { etiqueta: "Diseño por flexión, cortante y cap. 21 (E.060)…", accion: () => s.abrirAyuda("flexion_corte") },
    { etiqueta: "Anclaje del refuerzo (E.060)…", accion: () => s.abrirAyuda("anclaje") },
    { etiqueta: "Empalmes por traslape (E.060)…", accion: () => s.abrirAyuda("empalmes") },
    { etiqueta: "Control de deflexiones (E.060)…", accion: () => s.abrirAyuda("deflexiones") },
    { tipo: "separador" },
    { etiqueta: "Acerca de STRUCTURAL DESIGN", accion: () => s.abrirModal("acerca") },
  ];
  return (
    <div className="flex h-[19px] shrink-0 items-center bg-[var(--sb-app)] pl-0.5">
      <BarraMenus menus={[
        { titulo: "Archivo", items: archivo }, { titulo: "Editar", items: editar }, { titulo: "Ver", items: ver },
        { titulo: "Diseño", items: diseno }, { titulo: "Opciones", items: opciones }, { titulo: "Ayuda", items: ayuda },
      ]} />
    </div>
  );
}

/** Filtro de la ventana activa: el panel cambia según sea planta, elevación o 3D. */
function BotonFiltro() {
  const [abierto, setAbierto] = useState(false);
  const caja = useRef<HTMLDivElement>(null);
  const tipo = useTipoVistaActiva();
  const v = useBeamStore((s) => s.visible);
  const n = cuantosFiltros({ ...VISIBLE_INICIAL, ...v }, tipo);
  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: Event) => { if (!caja.current?.contains(e.target as Node)) setAbierto(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setAbierto(false); };
    window.addEventListener("pointerdown", fuera, true);
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("pointerdown", fuera, true); window.removeEventListener("keydown", esc); };
  }, [abierto]);
  useEffect(() => { if (!tipo) setAbierto(false); }, [tipo]);
  return (
    <div ref={caja} className="relative">
      <BotonHerramienta titulo="Qué elementos se ven" activo={abierto || n > 0}
                        deshabilitado={!tipo} onClick={() => setAbierto(!abierto)}>
        <span className="flex items-center gap-[3px]"><Filter size={11} strokeWidth={1.6} />{n > 0 && <span className="text-[9px] font-semibold">{n}</span>}</span>
      </BotonHerramienta>
      {abierto && (
        <div className="absolute left-0 top-[21px] z-[70] w-[160px] rounded-[3px] border border-[var(--sb-border-strong)] bg-[var(--sb-bg)] p-1 text-[11px] text-[var(--sb-text)] shadow-lg">
          <PanelFiltro />
        </div>
      )}
    </div>
  );
}

export function Toolbar() {
  const s = useBeamStore();
  const cs = useColumnStore();
  const v = s.visible;
  const id = s.vigaActiva;
  const col = s.modoDiseno === "columnas", vigas = s.modoDiseno === "vigas";
  // Deshacer/rehacer, dxf y pdf actúan sobre lo que se está diseñando; placas y albañilería no tienen diseño
  const gCol = cs.columnaActiva ? cs.disenos[cs.columnaActiva]?.grupo_armado : undefined;
  const h = col ? (gCol ? cs.historial[gCol] : undefined) : vigas && id ? s.historial[id] : undefined;
  // Con una pestaña de diseño activa (viga, columna, muro, zapata) no se muestran los controles de las vistas del modelo
  const enDiseno = s.pestanaIzq === "detallado" || s.pestanaIzq === "columna" || s.pestanaIzq === "muro" || s.pestanaIzq === "zapata";
  const tipoActiva = enDiseno ? null : s.vistas.find((q) => q.id === s.vistaActiva)?.tipo;
  const placas = s.modoDiseno === "placas";
  const hayMuro = useMuroStore((m) => !!m.muroActivo && !!m.resultados[m.muroActivo]);
  // Placas: el plano sale de la sección abierta (su vista AUTOCAD), no hace falta haber calculado
  const hayPlaca = useMuroStore((m) => !!m.muroActivo && !!m.secciones[m.muroActivo]);
  const cim = s.modoDiseno === "cimentacion";
  const hayCimentacion = useCimentacionStore((c) => c.zapatas.length > 0 && resultadoVigente(c));   // Verificar / Proponer al día
  const hayDiseno = col ? !!cs.columnaActiva && !!cs.disenos[cs.columnaActiva] : placas ? hayPlaca : cim ? hayCimentacion : vigas && !!id && !!s.disenos[id];
  const listo = hayDiseno && !(col && cs.columnaActiva && cs.pendiente[cs.columnaActiva]);   // sin resultados viejos en planos ni memoria
  return (
    <div className="flex h-[22px] shrink-0 items-center gap-[2px] border-b border-[var(--sb-border)] bg-[var(--sb-app)] px-1.5">
      <BotonHerramienta titulo="Abrir proyecto (Ctrl+O)" onClick={() => void abrirProyecto()}><FolderOpen size={13} strokeWidth={1.5} /></BotonHerramienta>
      <BotonHerramienta titulo="Guardar proyecto (Ctrl+S)" deshabilitado={!s.edificio} onClick={() => void guardarProyecto()}><Save size={13} strokeWidth={1.5} /></BotonHerramienta>
      <BotonHerramienta titulo="Importar de ETABS" onClick={() => s.abrirModal("etabs")}><FileInput size={13} strokeWidth={1.5} /></BotonHerramienta>
      <Separador />
      <BotonHerramienta titulo="Deshacer (Ctrl+Z)" onClick={col ? () => void cs.deshacer() : s.deshacer} deshabilitado={!h?.pasado.length && !(!col && id && s.lapizPrevio[id])}><Undo2 size={13} strokeWidth={1.5} /></BotonHerramienta>
      <BotonHerramienta titulo="Rehacer (Ctrl+Y)" onClick={col ? () => void cs.rehacer() : s.rehacer} deshabilitado={!h?.futuro.length}><Redo2 size={13} strokeWidth={1.5} /></BotonHerramienta>
      <Separador />
      <label className="flex shrink-0 items-center gap-1 text-[10.5px]" title="Qué se diseña">
        Diseño:
        <select aria-label="Elementos en diseño" className="sb-input h-[18px] w-[86px] px-0.5 text-[10.5px]" value={s.modoDiseno} onChange={(e) => s.setModoDiseno(e.target.value as ModoDiseno)}>
          <option value="vigas">Vigas</option>
          <option value="columnas">Columnas</option>
          {/* En desarrollo: solo con las funciones en desarrollo encendidas (src/lib/funciones.ts) */}
          {FUNCIONES.placas && <option value="placas">Placas</option>}
          {FUNCIONES.albanileria && <option value="albanileria">Albañilería</option>}
          {FUNCIONES.cimentacion && <option value="cimentacion">Cimentación</option>}
        </select>
      </label>
      {!enDiseno && (
        <>
          <Separador />
          <BotonHerramienta titulo="Nivel superior" deshabilitado={s.modoDiseno === "cimentacion"} onClick={() => s.moverNivel(1)}><ChevronUp size={13} strokeWidth={1.6} /></BotonHerramienta>
          <BotonHerramienta titulo={s.modoDiseno === "cimentacion" ? "En cimentación la planta muestra la base" : "Nivel inferior"} deshabilitado={s.modoDiseno === "cimentacion"} onClick={() => s.moverNivel(-1)}><ChevronDown size={13} strokeWidth={1.6} /></BotonHerramienta>
        </>
      )}
      <Separador />
      <BotonHerramienta titulo="Nueva ventana de vista" onClick={() => s.nuevaVista()}>+</BotonHerramienta>
      <BotonHerramienta titulo="Convertir la ventana activa en planta" activo={tipoActiva === "planta"} onClick={() => s.setTipoVista("planta")}>pln</BotonHerramienta>
      <BotonHerramienta titulo={s.pestanaIzq === "detallado" ? "Elevación del eje de la viga activa (todos los niveles)" : "Convertir la ventana activa en elevación: elegir un eje del modelo"} activo={tipoActiva === "elevacion"}
                        onClick={() => (s.pestanaIzq === "detallado" ? s.abrirElevacion() : s.abrirModal("elevaciones"))} deshabilitado={!s.edificio}>elv</BotonHerramienta>
      <BotonHerramienta titulo="Convertir la ventana activa en vista 3D" activo={tipoActiva === "3d"} onClick={s.abrirVista3D}>3-d</BotonHerramienta>
      <Separador />
      {/* Vistas del modelo (planta, elevación, 3D): cómo se ven y qué diagrama muestran; no aplican a una pestaña de diseño */}
      {!enDiseno && (
        <>
          {/* Cómo se ve la vista 3D activa */}
          <BotonHerramienta titulo="Vista 3D activa: elementos extruidos (sólidos); apagado, modelo analítico de líneas" activo={tipoActiva === "3d" && v.ext}
                            deshabilitado={tipoActiva !== "3d"} onClick={() => s.toggleVisible("ext")}>ext</BotonHerramienta>
          <BotonHerramienta titulo="Vista 3D activa: concreto transparente" activo={tipoActiva === "3d" && !!v.trsp}
                            deshabilitado={tipoActiva !== "3d"} onClick={() => s.toggleVisible("trsp")}>trsp</BotonHerramienta>
          <BotonFiltro />
          <Separador />
          <BotonHerramienta titulo="Diagrama de momentos M33 en la ventana activa (envolvente)" activo={v.m33} onClick={() => s.toggleVisible("m33")}>M33</BotonHerramienta>
          <BotonHerramienta titulo="Diagrama de cortantes V22 en la ventana activa (envolvente)" activo={v.v22} onClick={() => s.toggleVisible("v22")}>V22</BotonHerramienta>
          {!vigas && (
            <>
              <BotonHerramienta titulo="Momentos M22 de columnas y muros en la ventana activa (envolvente)" activo={!!v.m22} onClick={() => s.toggleVisible("m22")}>M22</BotonHerramienta>
              <BotonHerramienta titulo="Cortantes V33 de columnas y muros en la ventana activa (envolvente)" activo={!!v.v33} onClick={() => s.toggleVisible("v33")}>V33</BotonHerramienta>
            </>
          )}
          <BotonHerramienta titulo={vigas ? "Fuerza axial P: elija Diseño de columnas, placas o albañilería" : "Fuerza axial P en la ventana activa (envolvente)"} activo={v.p} deshabilitado={vigas} onClick={() => s.toggleVisible("p")}>P</BotonHerramienta>
          <Separador />
        </>
      )}
      {vigas && (
        <>
          <BotonHerramienta titulo="Parámetros de armado" onClick={() => s.abrirModal("armado")}><Settings size={13} strokeWidth={1.5} /></BotonHerramienta>
          <BotonHerramienta titulo="Diseñar todo" onClick={() => void s.disenarTodo()} deshabilitado={s.ocupado}><Play size={12} strokeWidth={1.6} /></BotonHerramienta>
          <Separador />
        </>
      )}
      <BotonHerramienta titulo={col ? "Exportar columnas a AutoCAD (capas y estilos)" : placas ? "Plano de placas en AutoCAD (lo que muestra la vista AUTOCAD del muro)" : cim ? "Plano de cimentación en AutoCAD (lo que muestra «Plano»)" : "Exportar a AutoCAD (capas y estilos)"}
                        onClick={() => s.abrirModal("dxf")} deshabilitado={!listo}>dxf</BotonHerramienta>
      <BotonHerramienta titulo={placas ? "Memoria de cálculo del muro" : col ? "Memoria de cálculo de la columna" : "Memoria de cálculo"}
                        onClick={() => (placas ? s.abrirModal("memoria_muro") : col ? abrirMemoriaColumna() : cim ? abrirMemoriaZapata() : s.abrirModal("memoria"))} deshabilitado={placas ? !hayMuro : !listo}>pdf</BotonHerramienta>
      <BotonHerramienta titulo="Exportar el modelo con su armado (vigas y columnas) a IFC 4" onClick={() => void exportarIFC()}>ifc</BotonHerramienta>
      {col && (
        <>
          <Separador />
          <BotonHerramienta titulo="Cuadro de columnas" onClick={() => s.abrirModal("cuadro_columnas")}>cuadro</BotonHerramienta>
          <BotonHerramienta titulo="Parámetros de columnas" onClick={() => s.abrirModal("config_columnas")}>
            <Settings size={12} strokeWidth={1.5} />
          </BotonHerramienta>
        </>
      )}
    </div>
  );
}
