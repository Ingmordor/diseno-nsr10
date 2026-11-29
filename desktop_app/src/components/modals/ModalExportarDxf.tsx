import { Copy } from "lucide-react";
import { useState, type ReactNode } from "react";
import { backend } from "../../api/backend";
import { useBeamStore, type AlcanceVigas } from "../../store/useBeamStore";
import { disenarColumnas } from "../layout/MenuYToolbar";
import { useColumnStore } from "../../store/useColumnStore";
import { useMuroStore } from "../../store/useMuroStore";
import { planoMuro } from "../../lib/planoMuro";
import { planoCimentacionDe } from "../../lib/planoCimentacion";
import { resultadoVigente, useCimentacionStore } from "../../store/useCimentacionStore";
import type { CapaCad, EstilosCad } from "../../types/beamDTO";
import { CLAVE_FORMATOS, ESTILOS_DEFECTO, FORMATO_BASE, PREFIJO_FORMATO, aciHex, leerFormatos } from "../../lib/estiloAutocad";

export { ESTILOS_DEFECTO, aciHex };
import { VentanaModal } from "./VentanaModal";

const PREFIJO = PREFIJO_FORMATO;
const TIPOS_LINEA = ["Continuous", "HIDDEN", "HIDDEN2", "DASHED", "DASHED2", "CENTER", "CENTER2", "DASHDOT", "DOT"];
const GROSORES = [0.0, 0.05, 0.09, 0.13, 0.15, 0.18, 0.2, 0.25, 0.3, 0.35, 0.4, 0.5, 0.53, 0.6, 0.7, 0.8, 1.0];
const FUENTES = ["isocp.shx", "romans.shx", "simplex.shx", "txt.shx", "arial.ttf"];
const NOMBRES_ACI: Record<number, string> = { 1: "Rojo", 2: "Amarillo", 3: "Verde", 4: "Cian", 5: "Azul", 6: "Magenta", 7: "Blanco / negro", 8: "Gris", 9: "Gris claro", 11: "Salmón", 12: "Rojo oscuro", 14: "Granate", 140: "Celeste" };

const CLAVE_LS = CLAVE_FORMATOS;
const guardarFormatos = (f: Record<string, EstilosCad>) => {
  try { localStorage.setItem(CLAVE_LS, JSON.stringify(f)); } catch { /* sin almacenamiento: solo esta sesión */ }
};
const copia = (e: EstilosCad): EstilosCad => JSON.parse(JSON.stringify(e)) as EstilosCad;

/**
 * Placas: el cuadro de las placas abiertas del nivel de la placa activa, cada una con el plano de su vista AUTOCAD (el
 * motor solo lo ubica y lo pasa a AutoCAD con las capas y estilos del formato).
 */
async function exportarPlacas(destino: "autocad" | "archivo", estilos: EstilosCad, alcance: "actual" | "nivel" | "todas"): Promise<void> {
  const b = useBeamStore.getState(), ms = useMuroStore.getState();
  const nivel = ms.muroActivo ? ms.muroActivo.slice(0, ms.muroActivo.indexOf("|")) : b.nivel;
  const ids = (alcance === "actual" ? [ms.muroActivo ?? ""] : Object.keys(ms.secciones).filter((id) => alcance === "todas" || id.startsWith(`${nivel}|`)))
    .filter((id) => ms.secciones[id]).sort();
  if (!ids.length) { b.setMensaje("Abra el diseño de una placa para dibujarla en AutoCAD."); return; }
  const planos = ids.map((id) => planoMuro(ms.secciones[id], { nivel: id.slice(0, id.indexOf("|")), label: id.slice(id.indexOf("|") + 1) }, ms.materiales.fc, ms.materiales.fy));
  if (destino === "autocad") {
    b.setMensaje(`Dibujando ${planos.length} placa(s) de ${nivel} en AutoCAD: haga clic en el punto de inserción…`);
    const r = await backend.enviarAutocadMuros(planos, estilos);
    b.setMensaje(r.mensaje);
    return;
  }
  b.setMensaje(`Generando el cuadro de ${planos.length} placa(s) de ${nivel} en .dxf…`);
  const r = await backend.exportarDxfMuros(planos, estilos);
  if (!r.generado || !r.contenido) { b.setMensaje(r.mensaje); return; }
  const ruta = await backend.guardarArchivo(`Placas ${nivel}.dxf`.replace(/[\/:*?"<>|]/g, "_"), r.contenido, { nombre: "Dibujo DXF", extensiones: ["dxf"] });
  b.setMensaje(ruta ? `Cuadro de placas guardado: ${ruta}` : "Guardado cancelado.");
}

/** Cimentación: el plano que muestra «Mostrar: Plano» en la planta de la base (planta, cuadro de zapatas y vigas). */
async function exportarCimentacion(destino: "autocad" | "archivo", estilos: EstilosCad): Promise<void> {
  const b = useBeamStore.getState(), cim = useCimentacionStore.getState();
  const plano = b.edificio ? planoCimentacionDe(b.edificio, b.offsetsApoyos, { ...cim, vigente: resultadoVigente(cim) }) : null;
  if (!plano) { b.setMensaje("Verifique la cimentación (planta de la base) antes de dibujar su plano."); return; }
  if (destino === "autocad") {
    b.setMensaje("Dibujando el plano de cimentación en AutoCAD: haga clic en el punto de inserción…");
    const r = await backend.enviarAutocadCimentacion(plano, estilos);
    b.setMensaje(r.mensaje);
    return;
  }
  b.setMensaje("Generando el plano de cimentación en .dxf…");
  const r = await backend.exportarDxfCimentacion(plano, estilos);
  if (!r.generado || !r.contenido) { b.setMensaje(r.mensaje); return; }
  const ruta = await backend.guardarArchivo("Cimentacion.dxf", r.contenido, { nombre: "Dibujo DXF", extensiones: ["dxf"] });
  b.setMensaje(ruta ? `Plano de cimentación guardado: ${ruta}` : "Guardado cancelado.");
}

function Campo({ etiqueta, children }: { etiqueta: string; children: ReactNode }) {
  return <label className="flex items-center gap-2"><span className="w-[120px] shrink-0 text-[var(--sb-text-dim)]">{etiqueta}</span>{children}</label>;
}

export function ModalExportarDxf() {
  const cerrar = useBeamStore((s) => s.cerrarModal);
  const enviarAutocad = useBeamStore((s) => s.enviarAutocad);
  const [formatos, setFormatos] = useState(leerFormatos);
  const [nombre, setNombre] = useState<string>(() => {
    try { return localStorage.getItem(`${CLAVE_LS}-activo`) ?? FORMATO_BASE; } catch { return FORMATO_BASE; }
  });
  const [e, setE] = useState<EstilosCad>(() => copia(formatos[nombre] ?? ESTILOS_DEFECTO));
  const [aviso, setAviso] = useState<string | null>(null);
  // Alcance del plano según el modo: vigas (activa, un tramo o todas), columnas y placas (actual, nivel o todas)
  const modo = useBeamStore((s) => s.modoDiseno);
  const nTramos = useBeamStore((s) => (s.vigaActiva ? s.disenos[s.vigaActiva]?.tramos_render.length ?? 0 : 0));
  const [alcance, setAlcance] = useState<string>(modo === "vigas" ? "viga" : modo === "columnas" ? "nivel" : "nivel");
  const opcionesAlcance: [string, string][] = modo === "columnas"
    ? [["seccion", "Sección de la columna activa"], ["nivel", "Cuadro del nivel"], ["todas", "Cuadro de todas las columnas"]]
    : modo === "placas" ? [["actual", "Placa activa"], ["nivel", "Placas del nivel"], ["todas", "Todas las placas abiertas"]]
    : modo === "cimentacion" ? [["plano", "Planta de cimentación y vigas de cimentación"]]
    : [["viga", "Viga activa"], ...Array.from({ length: nTramos }, (_, k) => [`tramo:${k}`, `Tramo ${k + 1} de la viga activa`] as [string, string]), ["todas", "Todas las vigas diseñadas"]];

  const elegir = (n: string) => { setNombre(n); setE(copia(formatos[n] ?? ESTILOS_DEFECTO)); };
  const setCapa = (i: number, parcial: Partial<CapaCad>) => setE({ ...e, capas: e.capas.map((c, k) => (k === i ? { ...c, ...parcial } : c)) });
  const setTexto = (parcial: Partial<EstilosCad["texto"]>) => setE({ ...e, texto: { ...e.texto, ...parcial } });
  const setCotas = (parcial: Partial<EstilosCad["cotas"]>) => setE({ ...e, cotas: { ...e.cotas, ...parcial } });
  const num = (v: string, d = 0) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };

  const nuevo = () => {
    let k = Object.keys(formatos).length + 1;
    while (formatos[`${PREFIJO} ${k}`]) k++;
    const n = `${PREFIJO} ${k}`;
    const f = { ...formatos, [n]: { ...copia(e), formato: n } };
    setFormatos(f);
    guardarFormatos(f);
    setNombre(n);
  };
  const eliminar = () => {
    const f = { ...formatos };
    delete f[nombre];
    setFormatos(f);
    guardarFormatos(f);
    elegir(FORMATO_BASE);
  };
  const copiarDeAutocad = async () => {
    setAviso(null);
    const r = await backend.autocadEstilos(e.capas.map((c) => c.nombre), e.texto.estilo);
    if (!r.leido) { setAviso(r.mensaje); return; }
    const porNombre = new Map(r.capas.map((c) => [c.nombre, c]));
    setE({
      ...e, capas: e.capas.map((c) => {
        const a = porNombre.get(c.nombre);
        return a ? { ...c, color: a.color, linetype: a.linetype, lineweight: a.lineweight ?? c.lineweight } : c;
      }),
      texto: { ...e.texto, ...(r.texto?.fuente ? { fuente: r.texto.fuente } : {}), ...(r.texto?.factor_ancho ? { factor_ancho: r.texto.factor_ancho } : {}) },
    });
    setAviso(`${r.mensaje} Las capas que no existen en el dibujo conservan sus valores.`);
  };
  /**
   * Destino del plano: «autocad» lo inserta en el AutoCAD abierto con un clic; «archivo» lo guarda como .dxf sin AutoCAD.
   * Columnas: el cuadro del nivel de la columna activa (las diseñadas en la sesión).
   */
  const exportar = async (destino: "autocad" | "archivo") => {
    const f = { ...formatos, [nombre]: { ...e, formato: nombre } };
    guardarFormatos(f);
    try { localStorage.setItem(`${CLAVE_LS}-activo`, nombre); } catch { /* sin almacenamiento */ }
    cerrar();
    const estilos = { ...e, formato: nombre };
    const b = useBeamStore.getState();
    if (b.modoDiseno === "placas") {
      await exportarPlacas(destino, estilos, alcance as "actual" | "nivel" | "todas");
      return;
    }
    if (b.modoDiseno === "cimentacion") {
      await exportarCimentacion(destino, estilos);
      return;
    }
    if (b.modoDiseno !== "columnas") {
      const av: AlcanceVigas = alcance === "todas" ? { tipo: "todas" } : alcance.startsWith("tramo:") ? { tipo: "tramo", tramo: Number(alcance.slice(6)) } : { tipo: "viga" };
      await (destino === "autocad" ? enviarAutocad(estilos, av) : b.guardarDxf(estilos, av));
      return;
    }
    // Todas las columnas: las que no tienen diseño se diseñan antes de dibujar el cuadro
    if (alcance === "todas") {
      b.setMensaje("Diseñando las columnas sin diseño antes de dibujar el cuadro…");
      await disenarColumnas();
    }
    const nivel = (() => {
      const c = useColumnStore.getState();
      return (c.columnaActiva && c.disenos[c.columnaActiva]?.nivel) || b.nivel;
    })();
    // El plano se arma con los resultados del motor: lo editado sin «Calcular» se recalcula antes de dibujar
    if (Object.values(useColumnStore.getState().pendiente).some(Boolean)) {
      b.setMensaje("Recalculando las columnas con el armado editado antes de dibujar…");
      try {
        await useColumnStore.getState().calcularPendientes();
      } catch (err) {
        b.setMensaje(`No se dibujó: no se pudieron recalcular las columnas editadas (${err instanceof Error ? err.message : String(err)}).`);
        return;
      }
    }
    const cs = useColumnStore.getState();
    const ids = alcance === "seccion" ? (cs.columnaActiva && cs.resumen[cs.columnaActiva] ? [cs.columnaActiva] : [])
      : Object.values(cs.resumen).filter((r) => alcance === "todas" || r.nivel === nivel).map((r) => r.id);
    if (!ids.length) { b.setMensaje(alcance === "seccion" ? "Diseñe la columna activa antes de dibujarla." : "No hay columnas diseñadas para dibujar."); return; }
    if (destino === "autocad") {
      b.setMensaje(`Dibujando ${ids.length} columna(s) de ${nivel} en AutoCAD: haga clic en el punto de inserción…`);
      const r = await backend.enviarAutocadColumnas(ids, estilos);
      b.setMensaje(r.mensaje);
      return;
    }
    b.setMensaje(`Generando el cuadro de ${ids.length} columna(s) de ${nivel} en .dxf…`);
    const r = await backend.exportarDxfColumnas(ids, estilos);
    if (!r.generado || !r.contenido) { b.setMensaje(r.mensaje); return; }
    const ruta = await backend.guardarArchivo(`Columnas ${nivel}.dxf`.replace(/[\/:*?"<>|]/g, "_"), r.contenido, { nombre: "Dibujo DXF", extensiones: ["dxf"] });
    b.setMensaje(ruta ? `Cuadro de columnas guardado: ${ruta}` : "Guardado cancelado.");
  };

  const cab = "px-1.5 py-1 text-left font-normal text-[var(--sb-text-dim)]";
  return (
    <VentanaModal titulo="Exportar a AutoCAD (DXF)" ancho={700} alto={640} onCerrar={cerrar}
                  pie={<>
                    <button type="button" className="sb-btn" onClick={() => setE(copia({ ...ESTILOS_DEFECTO, formato: nombre }))}>Restaurar valores</button>
                    <button type="button" className="sb-btn flex items-center gap-1" onClick={() => void copiarDeAutocad()}><Copy size={11} /> Copiar estilos de AutoCAD</button>
                    <div className="flex-1" />
                    <button type="button" className="sb-btn w-[96px]" title="Guarda el plano como archivo .dxf, sin necesidad de AutoCAD" onClick={() => void exportar("archivo")}>Guardar .dxf</button>
                    <button type="button" className="sb-btn sb-btn-primary w-[120px]" title="Inserta el plano en el AutoCAD abierto: haga clic en el punto de inserción" onClick={() => void exportar("autocad")}>Enviar a AutoCAD</button>
                    <button type="button" className="sb-btn w-[76px]" onClick={cerrar}>Cancelar</button>
                  </>}>
      <div className="px-3 py-2 text-[11px]">
        <div className="mb-1 text-[var(--sb-text-dim)]">Alcance</div>
        <select className="sb-input mb-2 w-full" value={alcance} onChange={(ev) => setAlcance(ev.target.value)}>
          {opcionesAlcance.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        </select>
        <div className="mb-1 text-[var(--sb-text-dim)]">Formato</div>
        <div className="flex gap-1.5">
          <select className="sb-input flex-1" value={nombre} onChange={(ev) => elegir(ev.target.value)}>
            {Object.keys(formatos).map((n) => <option key={n}>{n}</option>)}
          </select>
          <button type="button" className="sb-btn" onClick={nuevo}>Nuevo</button>
          <button type="button" className="sb-btn" disabled={nombre === FORMATO_BASE} onClick={eliminar}>Eliminar</button>
        </div>

        <div className="mb-1 mt-3 text-[var(--sb-text-dim)]">Capas</div>
        <div className="sb-scroll max-h-[300px] overflow-y-auto border border-[var(--sb-border)]">
          <table className="w-full table-fixed border-collapse">
            <colgroup><col className="w-[150px]" /><col /><col className="w-[118px]" /><col className="w-[96px]" /><col className="w-[88px]" /></colgroup>
            <thead className="sticky top-0 z-10 bg-[var(--sb-bg)]">
              <tr className="border-b border-[var(--sb-border)]">
                <th className={cab}>Elemento</th><th className={cab}>Nombre de capa</th><th className={cab}>Color</th>
                <th className={cab}>Tipo de línea</th><th className={cab}>Grosor</th>
              </tr>
            </thead>
            <tbody>
              {e.capas.map((c, i) => (
                <tr key={c.clave} className={i % 2 ? "bg-[var(--sb-panel)]" : ""}>
                  <td className="truncate px-1.5" title={c.elemento}>{c.elemento}</td>
                  <td className="px-1"><input className="sb-input h-[19px] w-full" value={c.nombre} onChange={(ev) => setCapa(i, { nombre: ev.target.value })} /></td>
                  <td className="px-1">
                    <div className="flex items-center gap-1">
                      <span className="h-[11px] w-[11px] shrink-0 border border-[var(--sb-border-strong)]" style={{ background: aciHex(c.color) }} />
                      <select className="sb-input h-[19px] w-full px-0.5" value={c.color} onChange={(ev) => setCapa(i, { color: Number(ev.target.value) })}>
                        {Array.from({ length: 255 }, (_, k) => k + 1).map((n) => <option key={n} value={n}>{n} - {NOMBRES_ACI[n] ?? "ACI"}</option>)}
                      </select>
                    </div>
                  </td>
                  <td className="px-1">
                    <select className="sb-input h-[19px] w-full px-0.5" value={c.linetype} onChange={(ev) => setCapa(i, { linetype: ev.target.value })}>
                      {TIPOS_LINEA.map((t) => <option key={t}>{t}</option>)}
                    </select>
                  </td>
                  <td className="px-1">
                    <select className="sb-input h-[19px] w-full px-0.5" value={c.lineweight} onChange={(ev) => setCapa(i, { lineweight: Number(ev.target.value) })}>
                      {GROSORES.map((g) => <option key={g} value={g}>{g.toFixed(2)} mm</option>)}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mb-1 mt-3 text-[var(--sb-text-dim)]">Texto</div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-1">
          <Campo etiqueta="Estilo de texto"><input className="sb-input w-full" value={e.texto.estilo} onChange={(ev) => setTexto({ estilo: ev.target.value })} /></Campo>
          <Campo etiqueta="Fuente">
            <select className="sb-input w-full" value={e.texto.fuente} onChange={(ev) => setTexto({ fuente: ev.target.value })}>
              {[...new Set([e.texto.fuente, ...FUENTES])].map((f) => <option key={f}>{f}</option>)}
            </select>
          </Campo>
          <Campo etiqueta="Factor de ancho"><input className="sb-input w-full text-right" value={e.texto.factor_ancho} onChange={(ev) => setTexto({ factor_ancho: num(ev.target.value, 1) })} /></Campo>
          <Campo etiqueta="Altura título (m)"><input className="sb-input w-full text-right" value={e.texto.altura_titulo} onChange={(ev) => setTexto({ altura_titulo: num(ev.target.value, 0.095) })} /></Campo>
          <Campo etiqueta="Altura textos (m)"><input className="sb-input w-full text-right" value={e.texto.altura_textos} onChange={(ev) => setTexto({ altura_textos: num(ev.target.value, 0.045) })} /></Campo>
          <Campo etiqueta="Altura despiece (m)"><input className="sb-input w-full text-right" value={e.texto.altura_despiece} onChange={(ev) => setTexto({ altura_despiece: num(ev.target.value, 0.045) })} /></Campo>
          <Campo etiqueta="Inclinación (°)"><input className="sb-input w-full text-right" value={e.texto.inclinacion} onChange={(ev) => setTexto({ inclinacion: num(ev.target.value) })} /></Campo>
        </div>

        <div className="mb-1 mt-3 text-[var(--sb-text-dim)]">Cotas (nativas de AutoCAD)</div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-1">
          <Campo etiqueta="Estilo de cota"><input className="sb-input w-full" value={e.cotas.estilo} onChange={(ev) => setCotas({ estilo: ev.target.value })} /></Campo>
          <Campo etiqueta="Altura de texto (m)"><input className="sb-input w-full text-right" value={e.cotas.altura_texto} onChange={(ev) => setCotas({ altura_texto: num(ev.target.value, 0.045) })} /></Campo>
          <Campo etiqueta="Marca oblicua (m)"><input className="sb-input w-full text-right" value={e.cotas.marca_oblicua} onChange={(ev) => setCotas({ marca_oblicua: num(ev.target.value, 0.025) })} /></Campo>
          <Campo etiqueta="Decimales"><input className="sb-input w-full text-right" value={e.cotas.decimales} onChange={(ev) => setCotas({ decimales: Math.round(num(ev.target.value, 2)) })} /></Campo>
        </div>
        {aviso && <p className="mt-2 rounded-[3px] border border-[var(--sb-label-orange)] px-2 py-1 text-[10.5px] text-[var(--sb-label-orange)]">{aviso}</p>}
      </div>
    </VentanaModal>
  );
}
