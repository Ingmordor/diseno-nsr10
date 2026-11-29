import katex from "katex";
import { Copy, Play, Printer, Save } from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { modoBackend } from "../../api/backend";
import { useBeamStore } from "../../store/useBeamStore";
import type { Columna, Edificio } from "../../types/beamDTO";
import { estadoColumna, useColumnStore } from "../../store/useColumnStore";
import type { ConfiguracionColumnas, Poligono, ResultadoColumna, SistemaColumna } from "../../types/columnaDTO";
import { disenarColumnas } from "../layout/MenuYToolbar";
import { AlzadoEstribos, PALETA_MEMORIA, useContextoColumna } from "../views/AlzadoEstribos";
import { ANCHO_DER_PISOS, ANCHO_IZQ_PISOS, AlzadoPisos, geometriaPisos } from "../views/AlzadoPisos";
import { DIAMETROS_ESTRIBO } from "../views/SeccionEditor";
import { VentanaModal } from "./VentanaModal";
import { ControlesZoom, useZoomMemoria } from "./VisorMemoria";
import { COLOR_SECCION, colorPieza } from "../../lib/coloresSeccion";

const n2 = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : "—");
const n1 = (v: number) => (Number.isFinite(v) ? v.toFixed(1) : "—");

export const NOMBRES_SISTEMA_COL: Record<SistemaColumna, string> = {
  SPE: "Pórticos (E.060 21.6)", "Dual tipo II": "Dual tipo II (21.6)", "Dual tipo I": "Dual tipo I (21.4)", SME: "Muros estructurales (21.4)",
};

function Tex({ f, bloque = false }: { f: string; bloque?: boolean }) {
  const html = useMemo(() => katex.renderToString(f, { throwOnError: false, displayMode: bloque }), [f, bloque]);
  return <span dangerouslySetInnerHTML={{ __html: html }} />;
}

// ---------------------------------------------------------------------------
// Parámetros de columnas
// ---------------------------------------------------------------------------
function Campo({ etiqueta, children, ayuda }: { etiqueta: string; children: ReactNode; ayuda?: string }) {
  return (
    <label className="flex items-center gap-2" title={ayuda}>
      <span className="w-[178px] shrink-0 text-[var(--sb-text-dim)]">{etiqueta}</span>{children}
    </label>
  );
}

export function ModalConfigColumnas() {
  const cerrar = useBeamStore((s) => s.cerrarModal);
  const setMensaje = useBeamStore((s) => s.setMensaje);
  const cs = useColumnStore();
  const [c, setC] = useState<ConfiguracionColumnas>(cs.config);
  const set = (p: Partial<ConfiguracionColumnas>) => setC({ ...c, ...p });
  const num = (v: string, d: number) => { const x = parseFloat(v); return Number.isFinite(x) ? x : d; };
  const aplicar = async () => {
    cerrar();
    await cs.aplicarConfig(c);
    setMensaje("Parámetros de columnas aplicados: los diseños anteriores se recalculan al seleccionar o con «Diseñar columnas».");
  };
  const sistemas = Object.keys(NOMBRES_SISTEMA_COL) as SistemaColumna[];
  return (
    <VentanaModal titulo="Parámetros de diseño de columnas" ancho={520} onCerrar={cerrar} maximizable={false}
                  pie={<><div className="flex-1" />
                    <button type="button" className="sb-btn sb-btn-primary w-[80px]" onClick={() => void aplicar()}>Aplicar</button>
                    <button type="button" className="sb-btn w-[76px]" onClick={cerrar}>Cancelar</button></>}>
      <div className="space-y-3 px-4 py-3 text-[11px]">
        <fieldset className="space-y-1.5">
          <legend className="mb-1 font-semibold">Sistema estructural</legend>
          <Campo etiqueta="Sistema"><select className="sb-input flex-1" value={c.sistema_x} onChange={(e) => set({ sistema_x: e.target.value as SistemaColumna, sistema_y: e.target.value as SistemaColumna })}>{sistemas.map((s) => <option key={s} value={s}>{NOMBRES_SISTEMA_COL[s]}</option>)}</select></Campo>
          <p className="text-[10px] text-[var(--sb-text-dim)]">Pórticos y dual II: cortante por capacidad con Mpr = 1.25 fy. Muros y dual I: mín(2·Mn/hn, Vu con 2.5·S).</p>
        </fieldset>
        <fieldset className="space-y-1.5">
          <legend className="mb-1 font-semibold">Materiales, recubrimiento y armado inicial</legend>
          <p className="text-[10px] text-[var(--sb-text-dim)]">f'c: el del material de ETABS (175, 210, 245, 280, 315, 350 o 420; otro valor usa 210 con aviso). fy = 4200 kgf/cm².</p>
          <Campo etiqueta="Recubrimiento al estribo"><input className="sb-input w-[90px] text-right" value={c.recubrimiento} onChange={(e) => set({ recubrimiento: num(e.target.value, 4) })} /><span>cm</span></Campo>
          <Campo etiqueta="Estribo"><select className="sb-input w-[90px]" value={c.estribo} onChange={(e) => set({ estribo: e.target.value })}>{DIAMETROS_ESTRIBO.map((d) => <option key={d}>{d}</option>)}</select></Campo>
          <Campo etiqueta="Cuantía mínima de partida" ayuda="El armado automático parte de esta cuantía y solo la aumenta si la flexocompresión lo pide; E.060 10.9.1: 1 % ≤ ρ ≤ 6 %">
            <input className="sb-input w-[90px] text-right" value={(c.rho_inicial * 100).toFixed(2)} onChange={(e) => set({ rho_inicial: Math.min(0.06, Math.max(0.01, num(e.target.value, 1) / 100)) })} /><span>%</span>
          </Campo>
          <Campo etiqueta="Peralte de viga (si no se conoce)"><input className="sb-input w-[90px] text-right" value={c.h_viga_defecto} onChange={(e) => set({ h_viga_defecto: num(e.target.value, 0.6) })} /><span>m</span></Campo>
        </fieldset>
        <fieldset className="space-y-1.5">
          <legend className="mb-1 font-semibold">Criterios</legend>
          <Campo etiqueta="Diagrama de interacción"><select className="sb-input flex-1" value={c.norma_diagrama} onChange={(e) => set({ norma_diagrama: e.target.value as ConfiguracionColumnas["norma_diagrama"] })}>
            <option value="ACI318">ACI 318-25 (ϕ por deformación unitaria)</option><option value="E060">E.060 (ϕ = 0.70 / 0.90)</option></select></Campo>
          <Campo etiqueta="D/C biaxial"><select className="sb-input flex-1" value={c.criterio_dc} onChange={(e) => set({ criterio_dc: e.target.value as ConfiguracionColumnas["criterio_dc"] })}>
            <option value="RADIAL">Radial (P, Mx, My) sobre la superficie</option><option value="P_CONSTANTE">A carga axial constante</option><option value="BRESLER">Bresler (carga recíproca)</option></select></Campo>
          <Campo etiqueta="Redondeo de So y S"><select className="sb-input flex-1" value={c.paso_estribos ?? 2.5} onChange={(e) => set({ paso_estribos: Number(e.target.value) })}>
            <option value={2.5}>Cada 2.5 cm</option><option value={5}>Cada 5 cm</option></select></Campo>
          <label className="flex items-center gap-2"><input type="checkbox" className="sb-check" checked={c.empalme} onChange={(e) => set({ empalme: e.target.checked })} />Empalme por traslape en la mitad central (en un punto: Ls = 1.3·T)</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="sb-check" checked={c.confinar_toda} onChange={(e) => set({ confinar_toda: e.target.checked })} />Confinar toda la altura (columna fuerte - viga débil no verificada)</label>
        </fieldset>
      </div>
    </VentanaModal>
  );
}

// ---------------------------------------------------------------------------
// Pisos típicos y secciones de columnas
// ---------------------------------------------------------------------------
const INDEPENDIENTE = "Independiente";

/** Pisos consecutivos con las mismas columnas (etiqueta, forma y dimensiones) forman un grupo típico. */
function detectarPisosColumnas(ed: Edificio): Record<string, string> {
  const firma = (nivel: string) => ed.columnas.filter((q) => q.nivel === nivel)
    .map((q) => `${q.label}:${q.forma ?? "R"}:${q.bx}x${q.by}`).sort().join("|");
  const out: Record<string, string> = {};
  const orden = [...ed.niveles].sort((a, b) => a.z - b.z).map((n) => n.nombre);
  let k = 0, i = 0;
  while (i < orden.length) {
    let j = i;
    while (j + 1 < orden.length && firma(orden[j + 1]) === firma(orden[i])) j++;
    if (j > i) {
      k += 1;
      orden.slice(i, j + 1).forEach((n) => { out[n] = `Típico ${k}`; });
    }
    i = j + 1;
  }
  return out;
}

export function ModalPisosColumnas() {
  const cerrar = useBeamStore((s) => s.cerrarModal);
  const setMensaje = useBeamStore((s) => s.setMensaje);
  const ed = useBeamStore((s) => s.edificio);
  const cs = useColumnStore();
  const [gp, setGp] = useState<Record<string, string>>(cs.config.pisos_tipicos ?? {});
  const niveles = useMemo(() => [...(ed?.niveles ?? [])].sort((a, b) => b.z - a.z), [ed]);
  const opciones = [INDEPENDIENTE, ...niveles.map((_, i) => `Típico ${i + 1}`)];
  const aceptar = async () => {
    cerrar();
    await cs.aplicarConfig({ ...cs.config, pisos_tipicos: gp });
    const n = new Set(Object.values(gp)).size;
    setMensaje(n ? `${n} grupos de pisos típicos: las columnas de igual etiqueta y sección comparten armado, con la envolvente de sus pisos.` : "Sin pisos típicos: cada columna se diseña en su piso.");
  };
  return (
    <VentanaModal titulo="Pisos típicos de columnas" ancho={380} maximizable={false} minimizable={false} onCerrar={cerrar}
                  pie={<>
                    <button type="button" className="sb-btn" onClick={() => ed && setGp(detectarPisosColumnas(ed))}>Detectar</button>
                    <button type="button" className="sb-btn" onClick={() => setGp({})}>Todo aparte</button>
                    <div className="flex-1" />
                    <button type="button" className="sb-btn sb-btn-primary w-[76px]" onClick={() => void aceptar()}>Aceptar</button>
                    <button type="button" className="sb-btn w-[76px]" onClick={cerrar}>Cancelar</button>
                  </>}>
      <div className="px-3 py-2 text-[11px]">
        <p className="mb-2 text-[var(--sb-text-dim)]">En un grupo, las columnas de igual etiqueta y sección comparten armado: el automático resiste la demanda de todos sus pisos y cada una se verifica con sus fuerzas. Las de otra sección quedan aparte. Los pisos marcados en la elevación de una columna (pestaña «Elevación y estribos») priman sobre estos grupos.</p>
        <div className="sb-scroll max-h-[300px] overflow-y-auto rounded-[3px] border border-[var(--sb-border)]">
          {niveles.map((n, i) => (
            <label key={n.nombre} className={`flex items-center gap-2 px-2 py-[4px] ${i % 2 ? "bg-[var(--sb-panel)]" : ""}`}>
              <span className="flex-1 font-semibold">{n.nombre}</span>
              <select className="sb-input w-[120px]" value={gp[n.nombre] ?? INDEPENDIENTE} onChange={(e) => {
                const r = { ...gp };
                if (e.target.value === INDEPENDIENTE) delete r[n.nombre]; else r[n.nombre] = e.target.value;
                setGp(r);
              }}>{opciones.map((o) => <option key={o}>{o}</option>)}</select>
            </label>
          ))}
        </div>
      </div>
    </VentanaModal>
  );
}

/** Tipo y dimensión, sin importar orientación ni nombre. Debe coincidir con `clave_seccion` de columnas_engine.py. */
export function claveSeccion(c: Columna): string {
  const d = c.dims ?? {}, n = (v: number) => String(Math.round(v * 10) / 10);
  if (c.forma === "C" && d.D) return `C:${n(d.D)}`;
  if (c.forma === "T" && d.bf) return `T:${n(d.bf)}:${n(d.h)}:${n(d.tf)}:${n(d.bw)}`;
  if (c.forma === "L" && d.bx) {
    const alas = [[d.bx, d.tx], [d.by, d.ty]].sort((p, q) => q[0] - p[0] || q[1] - p[1]);
    return `L:${n(alas[0][0])}:${n(alas[0][1])}:${n(alas[1][0])}:${n(alas[1][1])}`;
  }
  const [a, b] = [c.bx * 100, c.by * 100].sort((p, q) => q - p);
  return `R:${n(a)}:${n(b)}`;
}

const TIPO_SECCION: Record<string, string> = { R: "Rectangular", C: "Circular", T: "En T", L: "En L" };

/** Secciones de columnas: un mismo armado para las de igual tipo y dimensión, cada una verificada con sus fuerzas. */
export function ModalSeccionesColumnas() {
  const cerrar = useBeamStore((s) => s.cerrarModal);
  const setMensaje = useBeamStore((s) => s.setMensaje);
  const ed = useBeamStore((s) => s.edificio);
  const cs = useColumnStore();
  const [uniformes, setUniformes] = useState<Set<string>>(() => new Set(cs.config.secciones_uniformes ?? []));
  const filas = useMemo(() => {
    const m = new Map<string, { nombres: Set<string>; n: number; niveles: Set<string>; giros: Set<string> }>();
    (ed?.columnas ?? []).forEach((q) => {
      const k = claveSeccion(q);
      const f = m.get(k) ?? { nombres: new Set<string>(), n: 0, niveles: new Set<string>(), giros: new Set<string>() };
      f.n += 1;
      f.niveles.add(q.nivel ?? "");
      if (q.seccion) f.nombres.add(q.seccion);
      f.giros.add(`${q.bx}x${q.by}|${q.dims?.giro ?? 0}|${q.angulo ?? 0}`);
      m.set(k, f);
    });
    return [...m.entries()].map(([clave, f]) => ({ clave, ...f })).sort((a, b) => a.clave.localeCompare(b.clave));
  }, [ed]);
  const alternar = (k: string) => setUniformes((prev) => {
    const r = new Set(prev);
    if (r.has(k)) r.delete(k); else r.add(k);
    return r;
  });
  const dims = (k: string) => {
    const v = k.split(":").slice(1);
    return k[0] === "T" ? `ala ${v[0]} × ${v[2]}, alma ${v[3]}, peralte ${v[1]}` : k[0] === "L" ? `alas ${v[0]} × ${v[1]} y ${v[2]} × ${v[3]}` : k[0] === "C" ? `Ø ${v[0]}` : v.join(" × ");
  };
  const aceptar = async () => {
    cerrar();
    await cs.aplicarConfig({ ...cs.config, secciones_uniformes: [...uniformes] });
    setMensaje(uniformes.size ? `${uniformes.size} secciones con armado uniforme: pulse «Diseñar todas las columnas» para verificarlas con las fuerzas de cada una.` : "Sin secciones uniformes: cada columna lleva su propio armado.");
  };
  return (
    <VentanaModal titulo="Secciones de columnas" ancho={560} maximizable={false} minimizable={false} onCerrar={cerrar}
                  pie={<>
                    <button type="button" className="sb-btn" onClick={() => setUniformes(new Set(filas.map((f) => f.clave)))}>Todas</button>
                    <button type="button" className="sb-btn" onClick={() => setUniformes(new Set())}>Ninguna</button>
                    <div className="flex-1" />
                    <button type="button" className="sb-btn sb-btn-primary w-[80px]" onClick={() => void aceptar()}>Aceptar</button>
                    <button type="button" className="sb-btn w-[80px]" onClick={cerrar}>Cancelar</button>
                  </>}>
      <div className="px-3 py-2 text-[11px]">
        <p className="mb-2 text-[var(--sb-text-dim)]">
          Marque una sección para que todas sus columnas lleven la misma distribución de acero. El armado gira con cada sección, y cada columna se verifica en sus ejes locales con sus combinaciones de carga, en el sentido de su diagrama de interacción. Con pisos típicos, lleva un armado por grupo de pisos.
        </p>
        <div className="sb-scroll max-h-[300px] overflow-y-auto rounded-[3px] border border-[var(--sb-border)]">
          {filas.map((f, i) => (
            <label key={f.clave} className={`flex cursor-pointer items-center gap-2 px-2 py-[5px] ${i % 2 ? "bg-[var(--sb-panel)]" : ""}`} title={[...f.nombres].join(", ")}>
              <input type="checkbox" className="sb-check" checked={uniformes.has(f.clave)} onChange={() => alternar(f.clave)} />
              <span className="w-[70px] font-semibold">{TIPO_SECCION[f.clave[0]]}</span>
              <span className="flex-1">{dims(f.clave)} cm</span>
              <span className="w-[86px] text-right text-[var(--sb-text-dim)]">{f.giros.size} {f.giros.size === 1 ? "orientación" : "orientaciones"}</span>
              <span className="w-[120px] text-right text-[var(--sb-text-dim)]">{f.n} columnas · {f.niveles.size} {f.niveles.size === 1 ? "nivel" : "niveles"}</span>
            </label>
          ))}
          {!filas.length && <p className="px-2 py-3 text-[var(--sb-text-dim)]">No hay un modelo cargado.</p>}
        </div>
      </div>
    </VentanaModal>
  );
}

// ---------------------------------------------------------------------------
// Cuadro de columnas
// ---------------------------------------------------------------------------
export function ModalCuadroColumnas() {
  const s = useBeamStore();
  const cs = useColumnStore();
  const [copiado, setCopiado] = useState(false);
  const ed = s.edificio;
  const niveles = [...(ed?.niveles ?? [])].reverse().map((n) => n.nombre);
  const etiquetas = [...new Set((ed?.columnas ?? []).map((c) => c.label))].sort((a, b) => a.localeCompare(b, "es", { numeric: true }));
  const celda = (nivel: string, label: string) => {
    const c = ed?.columnas.find((q) => q.label === label && (q.nivel ?? nivel) === nivel);
    return c ? { col: c, r: cs.resumen[c.id] } : null;
  };
  const tsv = () => [["Nivel", ...etiquetas].join("\t"), ...niveles.map((n) => [n, ...etiquetas.map((l) => {
    const x = celda(n, l);
    return x?.r ? `${x.r.designacion} ${x.r.texto_acero} | ${x.r.estribos} | D/C ${x.r.dc_max.toFixed(2)}` : "";
  })].join("\t"))].join("\n");
  const total = Object.keys(cs.resumen).length;
  const faltan = Object.values(cs.resumen).filter((r) => r.estado_global === "falta_transversal").length;
  const fallan = Object.values(cs.resumen).filter((r) => !r.cumple && r.estado_global !== "falta_transversal").length;
  return (
    <VentanaModal titulo="Cuadro de columnas" ancho={900} alto={560} onCerrar={s.cerrarModal} redimensionable
                  barra={
                    <div className="flex h-[28px] shrink-0 items-center gap-2 border-y border-[var(--sb-border)] bg-[var(--sb-panel)] px-2 text-[10.5px] text-[var(--sb-text-dim)]">
                      <button type="button" className="flex items-center gap-1" title="Diseñar todas las columnas" onClick={() => void disenarColumnas()} disabled={cs.ocupado}>
                        <Play size={12} /> Diseñar todas
                      </button>
                      <button type="button" title={copiado ? "¡Copiado!" : "Copiar (Excel)"} className={copiado ? "text-[var(--sb-ok)]" : ""}
                              onClick={() => { void navigator.clipboard.writeText(tsv()); setCopiado(true); setTimeout(() => setCopiado(false), 1500); }}>
                        <Copy size={12} />
                      </button>
                      <span>{total ? `${total} columnas diseñadas · ${total - fallan - faltan} cumplen · ${faltan} con falta de refuerzo transversal · ${fallan} no cumplen` : "Sin columnas diseñadas: pulse «Diseñar todas»."}</span>
                    </div>
                  }>
      <div className="sb-scroll h-full overflow-auto p-2">
        <table className="border-collapse text-[10.5px]">
          <thead className="sticky top-0 bg-[var(--sb-bg)]">
            <tr><th className="border border-[var(--sb-border)] px-2 py-1 text-left font-semibold">Nivel</th>
              {etiquetas.map((l) => <th key={l} className="min-w-[132px] border border-[var(--sb-border)] px-2 py-1 font-semibold">{l}</th>)}</tr>
          </thead>
          <tbody>
            {niveles.map((n) => (
              <tr key={n}>
                <td className="border border-[var(--sb-border)] px-2 py-1 font-semibold">{n}</td>
                {etiquetas.map((l) => {
                  const x = celda(n, l);
                  if (!x) return <td key={l} className="border border-[var(--sb-border)]" />;
                  return (
                    <td key={l} className="cursor-pointer border border-[var(--sb-border)] px-2 py-1 align-top hover:bg-[var(--sb-hover-ui)]"
                        onClick={() => { s.cerrarModal(); void s.abrirColumna(x.col.id); }}>
                      {x.r ? (
                        <>
                          <div className="font-semibold">{x.r.designacion}</div>
                          <div>{x.r.texto_acero} <span className="text-[var(--sb-text-dim)]">(ρ {(x.r.rho * 100).toFixed(2)} %)</span></div>
                          <div className="text-[var(--sb-estribo-txt)]">{x.r.estribos.replace(/^Estribos /, "")}</div>
                          <div className={`${x.r.cumple ? "" : "font-semibold"} ${estadoColumna(x.r).clase}`}>D/C {x.r.dc_max.toFixed(2)} · {estadoColumna(x.r).texto}</div>
                        </>
                      ) : <span className="text-[var(--sb-text-dim)]">{x.col.seccion || `${Math.round(x.col.bx * 100)}x${Math.round(x.col.by * 100)}`} · sin diseñar</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </VentanaModal>
  );
}

// ---------------------------------------------------------------------------
// Memoria de cálculo de la columna (estilo libro, igual que la de vigas)
// ---------------------------------------------------------------------------
const Estado = ({ ok }: { ok: boolean }) => <b>{ok ? "Cumple" : "No cumple"}</b>;
const Pie = ({ n, children }: { n: number; children: ReactNode }) => <p className="mb-4 mt-1 text-center text-[12.5px]"><b>Figura {n}.</b> {children}</p>;

function TablaMem({ titulo, cab, filas }: { titulo?: string; cab: string[]; filas: ReactNode[][] }) {
  return (
    <div className="my-3">
      {titulo && <div className="mb-1 text-[12.5px]"><b>{titulo.split(".")[0]}.</b>{titulo.slice(titulo.indexOf(".") + 1)}</div>}
      <table className="w-full border-collapse text-[12px]">
        <thead className="border-y-[1.5px] border-black"><tr>{cab.map((c) => <th key={c} className="px-1.5 py-1 text-left font-semibold">{c}</th>)}</tr></thead>
        <tbody>{filas.map((f, i) => <tr key={i} className={i === filas.length - 1 ? "border-b-[1.5px] border-black" : ""}>{f.map((c, j) => <td key={j} className="px-1.5 py-[2px] align-top">{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

function FigSeccion({ r, n }: { r: ResultadoColumna; n: number }) {
  const s = r.seccion;
  const [x0, y0, x1, y1] = s.caja;
  const W = 300, k = Math.min(220 / (x1 - x0), 220 / (y1 - y0));
  const P = (x: number, y: number) => [W / 2 + (x - (x0 + x1) / 2) * k, 130 - (y - (y0 + y1) / 2) * k];
  return (
    <figure className="my-3">
      <svg viewBox={`0 0 ${W} 270`} className="mx-auto w-[300px]" fontFamily="serif">
        {s.circular ? <circle cx={P(0, 0)[0]} cy={P(0, 0)[1]} r={(s.D / 2) * k} fill={COLOR_SECCION.concreto} stroke="black" strokeWidth={1} />
          : <polygon points={s.contorno.map(([x, y]) => P(x, y).join(",")).join(" ")} fill={COLOR_SECCION.concreto} stroke="black" strokeWidth={1} />}
        {s.piezas.map((p) => <polyline key={p.nombre} points={p.puntos.map(([x, y]) => P(x, y).join(",")).join(" ")} fill="none" stroke={colorPieza(p)}
                                        strokeWidth={1.3} strokeLinejoin="round" strokeLinecap="round" />)}
        {s.barras.map((b) => { const [bx, by] = P(b.x, b.y); return <circle key={b.n} cx={bx} cy={by} r={Math.max(2.2, (b.db / 2) * k)} fill={COLOR_SECCION.barra} />; })}
        {!s.circular && <>
          <text x={W / 2} y={262} fontSize={10} textAnchor="middle">{((x1 - x0) / 100).toFixed(2)} m</text>
          <text transform={`translate(${P(x1, 0)[0] + 16},${130}) rotate(-90)`} fontSize={10} textAnchor="middle">{((y1 - y0) / 100).toFixed(2)} m</text>
        </>}
      </svg>
      <Pie n={n}>Sección {s.designacion}: {s.texto_acero} (ρ = {(s.rho * 100).toFixed(2)} %), {r.estado.estribos.toLowerCase()}.</Pie>
    </figure>
  );
}

function FigPM({ r, eje, n }: { r: ResultadoColumna; eje: "x" | "y"; n: number }) {
  const dg = r.diagramas[eje], Mk = eje === "x" ? "Mx" : "My";
  // Columna patrón: los pares de todos los pisos y columnas del grupo
  const dem = r.patron ? r.patron.demandas[eje].map((d) => ({ clave: `${d.id}|${d.extremo}|${d.etiqueta}`, M: d.M, P: d.P, dc: d.dc }))
    : r.demandas[eje].map((d) => ({ clave: d.etiqueta, M: d[Mk], P: d.P, dc: d.dc }));
  const pols: Poligono[] = [dg.reducido];
  const xs = [...pols.flatMap((p) => p.M), ...dem.map((d) => d.M)], ys = [...pols.flatMap((p) => p.P), ...dem.map((d) => d.P)];
  const xmin = Math.min(0, ...xs), xmax = Math.max(0, ...xs), ymin = Math.min(0, ...ys), ymax = Math.max(0, ...ys);
  const W = 300, H = 230, X = (v: number) => 30 + ((v - xmin) / (xmax - xmin || 1)) * (W - 40), Y = (v: number) => H - 20 - ((v - ymin) / (ymax - ymin || 1)) * (H - 34);
  const d = (p: Poligono) => p.M.map((m, i) => `${i ? "L" : "M"}${X(m)},${Y(p.P[i])}`).join(" ") + "Z";
  return (
    <figure className="my-3 inline-block w-1/2 align-top">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" fontFamily="serif" fontSize={9}>
        <line x1={X(xmin)} x2={X(xmax)} y1={Y(0)} y2={Y(0)} stroke="black" strokeWidth={0.6} />
        <line x1={X(0)} x2={X(0)} y1={Y(ymin)} y2={Y(ymax)} stroke="black" strokeWidth={0.6} />
        <path d={d(dg.reducido)} fill="none" stroke="black" strokeWidth={1.3} />
        {dem.map((q) => <circle key={q.clave} cx={X(q.M)} cy={Y(q.P)} r={2.2} fill={q.dc > 1 ? "black" : "white"} stroke="black" strokeWidth={0.8} />)}
        <text x={W - 6} y={Y(0) - 4} textAnchor="end">{Mk} (tonf·m)</text>
        <text x={X(0) + 4} y={10}>P (tonf)</text>
      </svg>
      <Pie n={n}>Diagrama de interacción de diseño ϕPn-ϕM{Mk === "Mx" ? "nx" : "ny"} y pares Pu-Mu de las combinaciones{r.patron ? " de todos los pisos y columnas del grupo" : ""} (relleno: no cumple).</Pie>
    </figure>
  );
}

/** Términos de una separación; el valor fijo de la norma se nombra como límite. */
const terminosMem = (t: Record<string, number>) =>
  Object.entries(t).map(([k, v]) => `${/E\.060/.test(k) ? "límite de la norma" : k} = ${n1(v)} cm`).join("; ");

function FigElevacion({ r, n }: { r: ResultadoColumna; n: number }) {
  const c = r.confinamiento;
  const ctx = useContextoColumna(r);
  return (
    <figure className="my-3">
      <svg viewBox="0 0 440 380" className="mx-auto w-[440px]" fontFamily="serif">
        <AlzadoEstribos r={r} w={440} h={380} p={PALETA_MEMORIA} fs={9} ctx={ctx} />
      </svg>
      <Pie n={n}>Distribución de estribos en la altura libre y el nudo: {c.texto}.</Pie>
    </figure>
  );
}

/** La columna en todos los pisos; la barra negra marca los que comparten el armado de la columna patrón. */
function FigPisos({ r, n }: { r: ResultadoColumna; n: number }) {
  const pisos = r.pisos ?? [];
  const geo = geometriaPisos(pisos, 26, 22);
  const grupo = new Set((r.patron?.miembros ?? []).filter((m) => m.label === r.label).map((m) => m.nivel));
  grupo.add(r.nivel);
  const conf = new Map<string, { Lo: number; So: number; resto: number; zuncho: boolean }>(
    (r.patron?.miembros ?? []).filter((m) => m.label === r.label).map((m) => [m.nivel, m]));
  conf.set(r.nivel, r.confinamiento);
  const W = ANCHO_IZQ_PISOS + ANCHO_DER_PISOS + 150;
  return (
    <figure className="my-3">
      <svg viewBox={`0 0 ${W} ${geo.alto}`} className="mx-auto" style={{ width: W }} fontFamily="serif">
        <AlzadoPisos pisos={pisos} geo={geo} p={PALETA_MEMORIA} fs={9} cx={ANCHO_IZQ_PISOS} marcados={grupo} iguales={new Set()} confinamiento={conf}
                     activo={r.nivel} colorGrupo="#000" />
        {pisos.map((q) => (
          <text key={q.nivel} x={ANCHO_IZQ_PISOS + ANCHO_DER_PISOS} y={geo.centro(q) + 3} fontSize={9.5}>{q.nivel}{q.id ? ` · ${q.seccion}` : " · sin columna"}{q.activo ? " (patrón)" : ""}</text>
        ))}
      </svg>
      <Pie n={n}>Columna {r.label} en todos los pisos. La barra a la izquierda marca los pisos con el armado de la columna patrón ({r.nivel}).</Pie>
    </figure>
  );
}

const ext = (e: string) => (e === "inf" ? "inferior" : "superior");

/** De qué modelo salen las fuerzas de las columnas, según cómo se importó el edificio. */
function origenFuerzas(ed: Edificio | null): string | null {
  if (!ed || ed.fuente === "demo") return null;
  const aux = ed.info?.modelos_auxiliares;
  if (!aux) return "Fuerzas del modelo original de ETABS.";
  if (aux.fuerzas_columnas === "corregido") return "CM y CV de la copia con gravedad corregida (rigidez axial aumentada); SX y SY del modelo original de ETABS.";
  if (aux.corregido_axiales && aux.metodo_gravedad === "apoyos_z") return "Fuerzas del modelo original de ETABS: con apoyos fijos en Z las columnas casi no reciben axial por gravedad.";
  return "Fuerzas del modelo original de ETABS (el modelo articulado solo se usa para el cortante Vg de las vigas).";
}

function MemoriaColumna({ r, origen }: { r: ResultadoColumna; origen: string | null }) {
  const s = r.seccion, c = r.confinamiento, ent = r.entrada as { cargas?: Record<string, number[]> };
  const cargas = ent.cargas ?? {};
  const Ag = s.Ag, As = s.As;
  const ca = r.capacidad_axial;
  let fig = 0;
  return (
    <>
      <h1 className="text-center text-[22px]">Memoria de cálculo - Columna {r.label}</h1>
      <p className="text-center text-[15px]">Nivel {r.nivel} · Sección {s.designacion} ({r.seccion_etabs || "ETABS"}) · NTE E.060</p>
      <p className="mt-2 text-center text-[12px] italic">Norma de diseño: NTE E.060 Concreto Armado (Perú), diagrama de interacción según ACI 318-25.</p>

      <h2 className="mt-6 text-[16px] font-bold">1. Datos de la columna</h2>
      <TablaMem cab={["Dato", "Valor"]} filas={[
        ["Sección", `${s.designacion} · ${s.tipo === "R" ? "rectangular" : s.tipo === "C" ? "circular" : `en ${s.tipo}`}${r.angulo ? ` · girada ${r.angulo}°` : ""}`],
        ["Materiales", `f'c = ${r.fc} kgf/cm² · fy = ${r.fy} kgf/cm²`],
        ["Altura libre hn / peralte de viga", `${r.hn.toFixed(2)} m / ${r.h_viga.toFixed(2)} m`],
        ["Sistema estructural", `X-X: ${NOMBRES_SISTEMA_COL[r.sistema.X as SistemaColumna] ?? r.sistema.X} · Y-Y: ${NOMBRES_SISTEMA_COL[r.sistema.Y as SistemaColumna] ?? r.sistema.Y}`],
        ["Refuerzo longitudinal", `${s.texto_acero} · As = ${n2(As)} cm² · Ag = ${n1(Ag)} cm² · ρ = ${(s.rho * 100).toFixed(2)} %`],
        ["Refuerzo transversal", `${c.texto} · recubrimiento ${s.rc} cm`],
        ["Extremo que controla", r.extremo === "inf" ? "inferior (base del entrepiso)" : "superior (bajo la viga)"],
      ]} />
      <Tex bloque f={`\\rho = \\frac{A_s}{A_g} = \\frac{${n2(As)}}{${n1(Ag)}} = ${(s.rho * 100).toFixed(2)}\\% \\quad (1\\% \\le \\rho \\le 6\\%,\\ \\text{E.060 10.9.1})`} />

      <h2 className="mt-5 text-[16px] font-bold">2. Cargas y combinaciones</h2>
      {origen && <p className="text-[12px]">{origen}</p>}
      <TablaMem titulo="Tabla 1. Cargas de servicio en el extremo que controla (P > 0 compresión)" cab={["Caso", "P", "Mx", "My", "Vx", "Vy"]}
                filas={["CM", "CV", "SX", "SY", ...(cargas.SZ ? ["SZ"] : [])].map((k) => [k, ...(cargas[k] ?? [0, 0, 0, 0, 0]).map(n2)])} />
      <TablaMem titulo="Tabla 2. Combinaciones de diseño E.060 9.2 (por dirección del sismo)" cab={["Combinación", "Pu", "Mux", "Muy", "Vux", "Vuy"]}
                filas={r.combinaciones.map((k) => [k.etiqueta, n2(k.P), n2(k.Mx), n2(k.My), n2(k.Vx), n2(k.Vy)])} />
      {r.patron && <>
        <h3 className="mt-3 text-[13.5px] font-bold">Columna patrón y origen de las fuerzas</h3>
        <p className="text-[12px]">
          La columna {r.label} del nivel {r.nivel} es la columna patrón de su grupo de armado: {r.patron.miembros.length} columnas en {new Set(r.patron.miembros.map((m) => m.nivel)).size} pisos
          ({[...new Set(r.patron.miembros.map((m) => m.nivel))].join(", ")}). En flexocompresión no se usa envolvente: cada par (Pu, Mux), (Pu, Muy) y cada terna (Pu, Mux, Muy) de cada
          combinación, extremo, piso y columna se verifica con su signo, con el armado girado junto con cada sección. En cortante se usa la envolvente (Vud máximo) del grupo.
          {r.patron.miembros.some((m) => m.ejes_cruzados) && " Las columnas con la sección girada (↻) se dibujan con Mx y My intercambiados, en los ejes del patrón."}
        </p>
        <TablaMem titulo="Tabla 2b. Columnas del grupo: D/C y combinación que gobierna" cab={["Piso", "Columna", "D/C flexión", "Gobierna", "D/C cortante", "Estado"]}
                  filas={r.patron.miembros.map((m) => [m.nivel + (m.activa ? " (patrón)" : ""), m.label + (m.ejes_cruzados ? " ↻" : ""), n2(m.dc_flexion),
                    m.gobernante ? `${m.gobernante.combinacion}, extremo ${ext(m.gobernante.extremo)}` : "—", n2(m.dc_corte), <Estado ok={m.cumple} />])} />
      </>}

      <h2 className="mt-5 text-[16px] font-bold">3. Esbeltez (E.060 10.11 - 10.13)</h2>
      <Tex bloque f={"\\frac{k\\,l_u}{r} \\le 34 - 12\\,\\frac{M_1}{M_2} \\le 40 \\qquad \\delta_{ns} = \\frac{C_m}{1 - P_u / (0.75\\,P_c)} \\ge 1"} />
      <TablaMem cab={["Eje", "k·lu/r", "Límite", "δ", "Pu", "0.75·Pc", "Resultado"]}
                filas={Object.entries(r.pandeo).map(([k, p]) => [k, n1(p.klu_r), n1(p.limite), p.delta.toFixed(3), n2(p.Pu), n2(p.phiPcr),
                  p.despreciable ? "Esbeltez despreciable" : p.cumple ? "Momentos magnificados" : <b>No cumple</b>])} />

      <h2 className="mt-5 text-[16px] font-bold">4. Flexocompresión</h2>
      <p className="text-[12px]">Diagrama de interacción por compatibilidad de deformaciones (εcu = 0.003, bloque de Whitney) en {r.demandas.criterio === "Radial (P, Mx, My)" ? "72 orientaciones del eje neutro" : "las orientaciones del eje neutro"}. El factor ϕ varía entre compresión controlada y tracción controlada según la deformación del acero extremo.</p>
      <Tex bloque f={`P_o = 0.85 f'_c (A_g - A_{st}) + f_y A_{st} = ${n2(ca.Po)}\\ \\text{tonf} \\qquad \\phi P_{n,máx} = 0.80\\,\\phi\\,P_o = ${n2(ca.phiPn_max)}\\ \\text{tonf}`} />
      <TablaMem titulo="Tabla 3. Demanda y capacidad uniaxial" cab={["Combinación", "Pu", "Mux", "D/C P-Mx", "Muy", "D/C P-My"]}
                filas={r.demandas.x.map((d, i) => [d.etiqueta, n2(d.P), n2(d.Mx), n2(d.dc), n2(r.demandas.y[i]?.My ?? NaN), n2(r.demandas.y[i]?.dc ?? NaN)])} />
      <TablaMem titulo={`Tabla 4. Flexocompresión biaxial (${r.demandas.criterio})`} cab={["Combinación", "Pu", "Mux", "Muy", "D/C", "Estado"]}
                filas={r.demandas.biaxial.map((d) => [d.etiqueta, n2(d.P), n2(d.Mx), n2(d.My), n2(d.dc), <Estado ok={d.dc <= 1} />])} />
      {r.patron && (
        <TablaMem titulo={`Tabla 4b. Pares de todos los pisos y columnas del grupo (${r.demandas.criterio}, sin envolvente)`}
                  cab={["Piso", "Columna", "Extremo", "Combinación", "Pu", "Mux", "Muy", "D/C", "Estado"]}
                  filas={r.patron.pares.map((q) => [q.nivel, q.label, ext(q.extremo), q.combinacion, n2(q.Pu), n2(q.Mux), n2(q.Muy), n2(q.dc), <Estado ok={q.dc <= 1} />])} />
      )}
      <div className="text-center">
        <FigPM r={r} eje="x" n={++fig} />
        <FigPM r={r} eje="y" n={++fig} />
      </div>

      <h2 className="mt-5 text-[16px] font-bold">5. Cortante por capacidad (E.060 21.4.3 / 21.6.5 y 11.3)</h2>
      {r.patron && <>
        <p className="text-[12px]">Columna patrón: el cortante de diseño es la envolvente (Vud máximo) de todos los pisos y columnas del grupo, cada uno con su altura libre y sus combinaciones.</p>
        <TablaMem titulo="Tabla 5a. Envolvente del cortante de diseño del grupo" cab={["Dirección", "Vud máx", "ϕVn", "D/C", "Piso", "Columna", "Extremo", "Combinación"]}
                  filas={(["X", "Y"] as const).flatMap((d) => {
                    const e = r.patron!.cortante[d].envolvente;
                    return e ? [[`${d}-${d} (${d === "X" ? "V2" : "V3"})`, n2(e.Vud), n2(e.phiVn), n2(e.dc), e.nivel, e.label, ext(e.extremo), e.combinacion]] : [];
                  })} />
        <p className="text-[12px]">A continuación, el detalle de la columna patrón ({r.nivel}).</p>
      </>}
      {(["X", "Y"] as const).map((d) => {
        const k = r.cortante[d];
        const a = k.aportes[0];
        return (
          <div key={d}>
            <h3 className="mt-3 text-[13.5px] font-bold">Dirección {d}-{d} · {NOMBRES_SISTEMA_COL[k.sistema as SistemaColumna] ?? k.sistema}</h3>
            {k.capacidad
              ? <Tex bloque f={"V_u = \\frac{M_{pr,sup} + M_{pr,inf}}{h_n} = \\frac{2\\,M_{pr}}{h_n} \\ge V_u^{análisis} \\qquad (M_{pr}:\\ 1.25 f_y,\\ \\phi = 1)"} />
              : <Tex bloque f={"V_u = \\min\\left(\\frac{2\\,M_n}{h_n},\\; V_u (2.5\\,S)\\right)"} />}
            <TablaMem cab={["Combinación", "Pu", k.capacidad ? "Mpr" : "Mn", "Vn = 2M/hn", "Vu", "Vu (2.5S)", "Vud"]}
                      filas={k.filas.map((f) => [f.combinacion, n2(f.Pu), n2(f.Mn), n2(f.Vn), n2(f.Vu), n2(f.V25), n2(f.Vud)])} />
            {a && <>
              <Tex bloque f={`V_c = 0.53\\sqrt{f'_c}\\left(1 + \\frac{N_u}{140 A_g}\\right) b_w d = ${n2(a.Vc)}\\ \\text{tonf} \\qquad V_s = \\frac{A_v f_y d}{s} = ${n2(a.Vs)}\\ \\text{tonf}`} />
              <p className="text-center text-[12px]">b<sub>w</sub> = {n1(a.bw)} cm · d = {n1(a.d)} cm · A<sub>v</sub> = {n2(a.Av)} cm² · s = {n1(k.s)} cm · V<sub>s,máx</sub> = {n2(a.Vs_max)} tonf</p>
            </>}
            <Tex bloque f={`V_{ud} = ${n2(k.Vud)}\\ \\text{tonf} \\;${k.dc <= 1 ? "\\le" : ">"}\\; \\phi V_n = ${n2(k.phiVn)}\\ \\text{tonf} \\qquad D/C = ${n2(k.dc)}`} />
          </div>
        );
      })}

      <h2 className="mt-5 text-[16px] font-bold">6. Confinamiento y refuerzo transversal</h2>
      <Tex bloque f={`L_o = \\max\\left(\\frac{h_n}{6},\\ \\max(b, h),\\ 50\\ \\text{cm}\\right) = ${c.Lo.toFixed(0)}\\ \\text{cm} \\qquad S_o = ${c.So.toFixed(1)}\\ \\text{cm} \\qquad S = ${c.S.toFixed(1)}\\ \\text{cm}`} />
      <p className="text-[12px]">Términos de So ({c.articulo_So}): {terminosMem(c.terminos_So)}. Fuera de Lo ({c.articulo_S}): {terminosMem(c.terminos_S)}.</p>
      {r.ash.length > 0 && <>
        <Tex bloque f={"A_{sh} \\ge 0.3\\,\\frac{s\\,b_c\\,f'_c}{f_{yt}}\\left(\\frac{A_g}{A_{ch}} - 1\\right) \\qquad A_{sh} \\ge 0.09\\,\\frac{s\\,b_c\\,f'_c}{f_{yt}}"} />
        <TablaMem cab={["Dirección", "s (cm)", "bc (cm)", "Ash₁", "Ash₂", "Ash colocado", "Estado"]}
                  filas={r.ash.map((a) => [a.rol && a.rol !== "Sección" ? `${a.direccion} · ${a.rol.toLowerCase()}` : a.direccion, n1(a.s), n1(a.bc), n2(a.Ash1), n2(a.Ash2), n2(a.Ash), a.exigido ? a.estado : `${a.estado} (no exigido)`])} />
      </>}
      {r.nudo.length > 0 && <TablaMem titulo="Tabla 5. Refuerzo transversal en el nudo" cab={["Dirección", "s (cm)", "b (cm)", "Av mín (cm²)", "Av (cm²)", "Estado"]}
                filas={r.nudo.map((q) => [q.direccion, n1(q.s), n1(q.b), n2(q.Av_min), n2(q.Av), q.estado])} />}
      {r.empalme && <p className="text-[12px]">Empalme por traslape {r.empalme.diametro}: {r.empalme.T != null
        ? <>T = {n1(r.empalme.T)} cm (tabla de traslapes), Ls = 1.3·T = {n1(r.empalme.Ls)} cm</>
        : <>ld = {n1(r.empalme.ld)} cm, Ls = 1.3·ld = {n1(r.empalme.Ls)} cm</>}, ubicado en la mitad central de la altura libre{r.empalme.confinado ? " con estribos a So" : ""} ({r.empalme.cabe ? "cabe" : "no cabe"} en la zona permitida).</p>}
      <FigSeccion r={r} n={++fig} />
      <FigElevacion r={r} n={++fig} />
      {(r.pisos?.length ?? 0) > 1 && <FigPisos r={r} n={++fig} />}

      <h2 className="mt-5 text-[16px] font-bold">7. Resumen de verificaciones</h2>
      <TablaMem cab={["Verificación", "Ratio", "Estado"]} filas={r.verificaciones.map((v) => [v.nombre, v.ratio === null ? "—" : v.ratio > 99 ? "> 99" : n2(v.ratio), <Estado ok={v.cumple} />])} />
      <p className="mt-2 text-[12.5px]">Resultado: la columna <b>{r.cumple ? "cumple" : r.estado_global === "falta_transversal" ? `no cumple: falta refuerzo transversal (${r.falta_transversal?.join(", ")})` : "no cumple"}</b> con D/C máximo = {n2(r.estado.dc_max)} (flexocompresión {n2(r.estado.dc_flexion)}, cortante {n2(r.estado.dc_corte)}).
        {r.patron && ` Como columna patrón de su grupo: D/C de flexocompresión ${n2(r.patron.gobernante.dc_flexion)}${r.patron.gobernante.flexion ? ` (${r.patron.gobernante.flexion.nivel} · ${r.patron.gobernante.flexion.label})` : ""} y de cortante ${n2(r.patron.gobernante.dc_corte)}${r.patron.gobernante.corte ? ` (${r.patron.gobernante.corte.nivel} · ${r.patron.gobernante.corte.label})` : ""}.`}</p>
    </>
  );
}

const ANCHO_HOJA = 700;

export function ModalMemoriaColumna() {
  const s = useBeamStore();
  const cs = useColumnStore();
  const { zoom, setZoom, visor, ajustarAncho } = useZoomMemoria(ANCHO_HOJA);
  const [copiado, setCopiado] = useState(false);
  const hoja = useRef<HTMLDivElement>(null);
  const r = cs.columnaActiva ? cs.disenos[cs.columnaActiva] : undefined;
  if (!r) {
    return (
      <VentanaModal titulo="Memoria de cálculo de columna" ancho={420} onCerrar={s.cerrarModal}>
        <p className="px-4 py-6 text-center text-[11px] text-[var(--sb-text-dim)]">Seleccione una columna en la planta o en la vista 3D para generar su memoria de cálculo.</p>
      </VentanaModal>
    );
  }
  const barra = (
    <div className="flex h-[28px] shrink-0 items-center gap-2 border-y border-[var(--sb-border)] bg-[var(--sb-panel)] px-2 text-[10.5px] text-[var(--sb-text-dim)]">
      <button type="button" title="Exportar a PDF" onClick={() => window.print()}><Save size={13} /></button>
      <button type="button" title="Imprimir" onClick={() => window.print()}><Printer size={13} /></button>
      <button type="button" title={copiado ? "¡Copiado!" : "Copiar texto"} className={copiado ? "text-[var(--sb-ok)]" : ""}
              onClick={() => { if (hoja.current) { void navigator.clipboard.writeText(hoja.current.innerText); setCopiado(true); setTimeout(() => setCopiado(false), 1500); } }}>
        <Copy size={12} />
      </button>
      <span className="text-[var(--sb-text)]">Columna {r.label} · {r.nivel}</span>
      {modoBackend() !== "electron" && <span>(diseño precalculado del ejemplo)</span>}
      <div className="flex-1" />
      <ControlesZoom zoom={zoom} setZoom={setZoom} ajustarAncho={ajustarAncho} />
    </div>
  );
  return (
    <VentanaModal titulo={`Memoria de cálculo: Columna ${r.label} (${r.nivel})`} ancho={900} alto={660} onCerrar={s.cerrarModal} barra={barra} redimensionable>
      <div ref={visor} className="min-h-full w-fit min-w-full bg-[#e5e7eb] p-4 dark:bg-[#2a2f36]">
        <div ref={hoja} className="sb-imprimible mx-auto select-text bg-white px-14 py-12 font-serif text-[13px] leading-[1.45] text-black shadow-md" style={{ zoom, width: ANCHO_HOJA }}>
          <MemoriaColumna r={r} origen={origenFuerzas(s.edificio)} />
        </div>
      </div>
    </VentanaModal>
  );
}
