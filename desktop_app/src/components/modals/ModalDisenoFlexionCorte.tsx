import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { seccionTxt } from "../../lib/geometria";
import { calcularBloquesTramo, Estado, f1, filaFlexion, indicesFlexion, NOMBRES_SISTEMA } from "../../engine/bloquesTramo";
import { recalcularCapacidad, verificarDeflexionViga, verificarFisuracionViga, Z_MAXIMO } from "../../engine/capacidad";
import { useBeamStore, vigaDe } from "../../store/useBeamStore";
import type { EdicionBarra, EdicionEstribo } from "../../types/beamDTO";
import { VentanaModal } from "./VentanaModal";
import { sistemaDeViga } from "../../lib/sistemaViga";

export { calcularBloquesTramo, NOMBRES_SISTEMA };

/** Rango rectangular de celdas de una tabla (filas y columnas inclusive). */
interface Rango { tabla: string; f0: number; c0: number; f1: number; c1: number }
interface Seleccion {
  rangos: Rango[];
  iniciar: (tabla: string, f: number, c: number, e: React.MouseEvent) => void;
  extender: (tabla: string, f: number, c: number) => void;
}
const SeleccionCeldas = createContext<Seleccion | null>(null);

const enRango = (r: Rango, tabla: string, f: number, c: number) =>
  r.tabla === tabla && f >= Math.min(r.f0, r.f1) && f <= Math.max(r.f0, r.f1) && c >= Math.min(r.c0, r.c1) && c <= Math.max(r.c0, r.c1);

/** Selección de celdas tipo hoja de cálculo: clic, arrastre, Mayús para extender y Ctrl para sumar otro grupo. */
function useSeleccionCeldas(): Seleccion {
  const [rangos, setRangos] = useState<Rango[]>([]);
  const arrastrando = useRef(false);
  useEffect(() => {
    const soltar = () => { arrastrando.current = false; };
    window.addEventListener("mouseup", soltar);
    return () => window.removeEventListener("mouseup", soltar);
  }, []);
  return useMemo(() => ({
    rangos,
    iniciar: (tabla, f, c, e) => {
      if (e.button !== 0) return;
      arrastrando.current = true;
      setRangos((prev) => {
        const ult = prev[prev.length - 1];
        if (e.shiftKey && ult?.tabla === tabla) return [...prev.slice(0, -1), { ...ult, f1: f, c1: c }];
        const nuevo = { tabla, f0: f, c0: c, f1: f, c1: c };
        return e.ctrlKey || e.metaKey ? [...prev, nuevo] : [nuevo];
      });
    },
    extender: (tabla, f, c) => {
      if (!arrastrando.current) return;
      setRangos((prev) => {
        const ult = prev[prev.length - 1];
        return ult?.tabla === tabla ? [...prev.slice(0, -1), { ...ult, f1: f, c1: c }] : prev;
      });
    },
  }), [rangos]);
}

/** Texto de los rangos, listo para pegar en Excel (tabulaciones entre columnas, líneas entre filas). */
function textoRangos(rangos: Rango[]): string {
  return rangos.map((r) => {
    const filas = document.querySelectorAll<HTMLTableRowElement>(`[data-tabla="${r.tabla}"] tbody tr`);
    const salida: string[] = [];
    for (let f = Math.min(r.f0, r.f1); f <= Math.max(r.f0, r.f1); f++) {
      const celdas = filas[f]?.cells;
      if (!celdas) continue;
      const fila: string[] = [];
      for (let c = Math.min(r.c0, r.c1); c <= Math.max(r.c0, r.c1); c++) fila.push(celdas[c]?.textContent?.trim() ?? "");
      salida.push(fila.join("\t"));
    }
    return salida.join("\n");
  }).join("\n");
}

function Tabla({
  id,
  cabecera,
  filas,
  anchoPrimera = 135,
  filasResaltadas,
  colDim = 1,
}: {
  id: string;
  cabecera: ReactNode;
  filas: ReactNode[][];
  anchoPrimera?: number;
  filasResaltadas?: Set<number>;
  colDim?: number;
}) {
  const sel = useContext(SeleccionCeldas);
  return (
    <table data-tabla={id} className="border-collapse text-[10.5px] tabular-nums">
      <thead className="border-b border-[var(--sb-border)]">{cabecera}</thead>
      <tbody>
        {filas.map((f, i) => {
          const res = filasResaltadas?.has(i);
          return (
            <tr
              key={i}
              className={`h-[18px] border-b border-[var(--sb-border)]/55 ${
                res ? "bg-[var(--sb-hover-ui)]" : ""
              }`}
            >
              {f.map((c, j) => {
                const en = (a: number, b: number) => !!sel?.rangos.some((r) => enRango(r, id, a, b));
                const marcada = en(i, j);
                // Como una hoja de cálculo: un tinte suave y un solo borde alrededor del grupo, no una caja por celda
                const borde = marcada ? [
                  !en(i - 1, j) && "inset 0 1px 0 var(--sb-select)", !en(i + 1, j) && "inset 0 -1px 0 var(--sb-select)",
                  !en(i, j - 1) && "inset 1px 0 0 var(--sb-select)", !en(i, j + 1) && "inset -1px 0 0 var(--sb-select)",
                ].filter(Boolean).join(", ") : "";
                return (
                  <td
                    key={j}
                    style={{ ...(j === 0 ? { width: anchoPrimera } : {}), ...(marcada ? { background: "rgba(14, 165, 233, 0.10)", boxShadow: borde || undefined } : {}) }}
                    onMouseDown={(e) => sel?.iniciar(id, i, j, e)}
                    onMouseEnter={() => sel?.extender(id, i, j)}
                    className={`cursor-cell px-1.5 ${j === 0 ? "text-left" : "text-center"} ${
                      j === colDim ? "text-[var(--sb-text-dim)]" : ""
                    }`}
                  >
                    {c}
                  </td>
                );
              })}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function ModalDisenoFlexionCorte() {
  const s = useBeamStore();
  const [id, setId] = useState(s.vigaActiva ?? "");
  const [servicio, setServicio] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const seleccion = useSeleccionCeldas();
  const [celdasCopiadas, setCeldasCopiadas] = useState(false);
  const nCeldas = seleccion.rangos.reduce((a, r) => a + (Math.abs(r.f1 - r.f0) + 1) * (Math.abs(r.c1 - r.c0) + 1), 0);

  useEffect(() => {
    const copiar = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "c" || !seleccion.rangos.length) return;
      e.preventDefault();
      void navigator.clipboard.writeText(textoRangos(seleccion.rangos));
      setCeldasCopiadas(true);
      setTimeout(() => setCeldasCopiadas(false), 1500);
    };
    window.addEventListener("keydown", copiar);
    return () => window.removeEventListener("keydown", copiar);
  }, [seleccion.rangos]);

  useEffect(() => {
    if (s.vigaActiva && s.vigaActiva !== id) setId(s.vigaActiva);
  }, [s.vigaActiva]); // eslint-disable-line react-hooks/exhaustive-deps

  const p = s.disenos[id];
  const viga = vigaDe(s.edificio, id);
  const sistema = sistemaDeViga(s.config, s.edificio, viga);
  const edB: Record<string, EdicionBarra> = useMemo(() => s.ediciones[id] ?? {}, [s.ediciones, id]);
  const edE: Record<number, EdicionEstribo> = useMemo(() => s.edicionesEstribos[id] ?? {}, [s.edicionesEstribos, id]);
  const hayEdicionBarras = Object.keys(edB).length > 0;

  const rec = useMemo(
    () => (p ? recalcularCapacidad(p, edB, edE) : null),
    [p, edB, edE],
  );
  const deflexion = useMemo(
    () => (p && rec && servicio ? verificarDeflexionViga(p, rec, s.casosDeflexion[id]) : null),
    [p, rec, servicio, s.casosDeflexion, id],
  );
  const fisuracion = useMemo(() => (p && rec && servicio ? verificarFisuracionViga(p, rec) : null), [p, rec, servicio]);

  const bloquesTramo = useMemo(
    () => (p?.detallado && rec ? calcularBloquesTramo(p, rec, edE, hayEdicionBarras, sistema) : []),
    [p, rec, edE, hayEdicionBarras, sistema],
  );

  const copiar = async () => {
    if (!bloquesTramo.length) return;
    const lineas: string[] = [];
    bloquesTramo.forEach((bl) => {
      lineas.push(`Tramo ${bl.k + 1} (${seccionTxt(bl.b / 100, bl.h / 100)})`);
      lineas.push(["Concepto", "Unidad", "Sup. izq", "Sup. der", "Inf. izq", "Inf. centro", "Inf. der"].join("\t"));
      indicesFlexion(bl).forEach((i) => lineas.push(filaFlexion(bl, i, bl.flex.tsv[i]).join("\t")));
      lineas.push("", ["Verificación flexión", "E.060", "Unidad", "Límite", "Colocado", "Estado"].join("\t"));
      bl.verFlex.tsv.forEach((f) => lineas.push(f.join("\t")));
      lineas.push("", ["Diseño por corte", "Unidad", "Sismo izq.→der. (ext. der.)", "Sismo der.→izq. (ext. izq.)"].join("\t"));
      bl.tsvCorteIzq.forEach((f) => lineas.push(f.join("\t")));
      lineas.push("", ["Verificación corte", "E.060", "Unidad", "Límite", "Colocado", "Estado"].join("\t"));
      bl.tsvVerCorte.forEach((f) => lineas.push(f.join("\t")));
      lineas.push("");
    });
    await navigator.clipboard.writeText(lineas.join("\n"));
    setCopiado(true);
    setTimeout(() => setCopiado(false), 1500);
  };

  return (
    <VentanaModal
      titulo={`Diseño por flexión y corte - ${viga?.label ?? ""}`}
      ancho={1180}
      alto={680}
      onCerrar={s.cerrarModal}
      redimensionable
      pie={
        <>
          <span className="text-[10px] text-[var(--sb-text-dim)]">
            {celdasCopiadas ? "¡Celdas copiadas!" : nCeldas ? `${nCeldas} ${nCeldas === 1 ? "celda" : "celdas"} · Ctrl+C para copiar` : "Clic o arrastre para seleccionar celdas · Ctrl para sumar otro grupo"}
          </span>
          <div className="flex-1" />
          <select className="sb-input h-[18px] w-[76px] text-[10px]" defaultValue="tonf">
            <option value="tonf">tonf, m</option>
          </select>
        </>
      }
    >
      <SeleccionCeldas.Provider value={seleccion}>
      <div className="px-3 pb-3 text-[11px]">
        <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-[var(--sb-border)]/50 bg-[var(--sb-bg)] py-1.5">
          <span>Pórtico</span>
          <select
            className="sb-input w-[200px]"
            value={id}
            onChange={(e) => {
              setId(e.target.value);
              void s.seleccionarViga(e.target.value, false);
            }}
          >
            {s.edificio?.vigas.map((v) => (
              <option key={v.id_viga} value={v.id_viga}>{v.label}</option>
            ))}
          </select>
          <div className="flex-1" />
          <label className="flex cursor-pointer items-center gap-1.5 select-none">
            <input
              type="checkbox"
              className="sb-check"
              checked={servicio}
              onChange={(e) => setServicio(e.target.checked)}
            />
            <span>Servicio (deflexiones y fisuración)</span>
          </label>
          <button type="button" className="sb-btn" onClick={() => void copiar()}>
            {copiado ? "¡Copiado!" : "Copiar tabla (Excel)"}
          </button>
        </div>

        {!p?.detallado || !rec ? (
          <div className="py-10 text-center text-[var(--sb-text-dim)]">Diseñando…</div>
        ) : (
          <>
            {bloquesTramo.map((bl) => {
              const defTramo = deflexion?.tramos[bl.k];
              const fisTramo = fisuracion?.tramos[bl.k];
              return (
                <div key={bl.k} className="mt-3">
                  <div className="mb-1.5 text-[13px] font-medium">
                    Tramo {bl.k + 1} · {seccionTxt(bl.b / 100, bl.h / 100)}
                  </div>

                  {/* Flexión: las filas que deciden (como la memoria) + verificaciones normativas */}
                  <div className="flex flex-wrap items-start gap-5">
                    <div className="bg-[var(--sb-panel)]">
                      <Tabla
                        id={`f${bl.k}`}
                        anchoPrimera={130}
                        filas={indicesFlexion(bl).map((i) => filaFlexion(bl, i, bl.flex.filas[i]))}
                        cabecera={
                          <>
                            <tr className="text-[10px]">
                              <th rowSpan={2} className="px-1.5 py-0.5 font-normal">CONCEPTO</th>
                              <th rowSpan={2} className="px-1.5 py-0.5 font-normal">UNIDAD</th>
                              <th colSpan={2} className="py-0.5 font-normal">SUPERIOR (M⁻)</th>
                              <th colSpan={3} className="py-0.5 font-normal">INFERIOR (M⁺)</th>
                            </tr>
                            <tr className="text-[10px] text-[var(--sb-text-dim)]">
                              {["Izquierda", "Derecha", "Izquierda", "Centro", "Derecha"].map((c, i) => (
                                <th key={i} className="w-[66px] pb-0.5 font-normal">{c}</th>
                              ))}
                            </tr>
                          </>
                        }
                      />
                    </div>

                    <Tabla
                      id={`vf${bl.k}`}
                      anchoPrimera={310}
                      colDim={2}
                      filas={bl.verFlex.filas}
                      cabecera={
                        <tr className="text-[10px] text-[var(--sb-text-dim)]">
                          {["VERIFICACIÓN", "E.060", "UNIDAD", "LÍMITE", "COLOCADO", "ESTADO"].map((c, idx) => (
                            <th key={c} className={`px-1.5 py-1 font-normal ${idx === 0 ? "text-left" : "text-center"}`}>{c}</th>
                          ))}
                        </tr>
                      }
                    />
                  </div>

                  {/* Corte: tabla unificada por dirección de sismo + verificaciones de confinamiento y A's */}
                  <div className="mb-1 mt-3.5 text-[11px] font-medium">Diseño por corte</div>
                  <div className="flex flex-wrap items-start gap-5">
                    <div className="bg-[var(--sb-panel)]">
                      <Tabla
                        id={`c${bl.k}`}
                        anchoPrimera={196}
                        filas={bl.filasCorteIzq}
                        filasResaltadas={new Set([5])}
                        cabecera={
                          <>
                            <tr className="text-[10px]">
                              <th rowSpan={2} className="px-1.5 py-0.5 font-normal">CONCEPTO</th>
                              <th rowSpan={2} className="px-1.5 py-0.5 font-normal">UNIDAD</th>
                              <th className="w-[116px] py-0.5 font-normal">SISMO IZQ. → DER.</th>
                              <th className="w-[116px] py-0.5 font-normal">SISMO DER. → IZQ.</th>
                            </tr>
                            <tr className="text-[10px] text-[var(--sb-text-dim)]">
                              <th className="pb-0.5 font-normal">extremo derecho</th>
                              <th className="pb-0.5 font-normal">extremo izquierdo</th>
                            </tr>
                          </>
                        }
                      />
                    </div>

                    <Tabla
                      id={`vc${bl.k}`}
                      anchoPrimera={260}
                      colDim={2}
                      filas={bl.filasVerCorte}
                      cabecera={
                        <tr className="text-[10px] text-[var(--sb-text-dim)]">
                          {["VERIFICACIÓN", "E.060", "UNIDAD", "LÍMITE", "COLOCADO", "ESTADO"].map((c, idx) => (
                            <th key={c} className={`px-1.5 py-1 font-normal ${idx === 0 ? "text-left" : "text-center"}`}>{c}</th>
                          ))}
                        </tr>
                      }
                    />
                  </div>

                  {/* Servicio opcional (deflexiones E.060 9.5.2) */}
                  {servicio && defTramo && (
                    <div className="mt-3">
                      <div className="mb-1 text-[11px] font-medium">Estado límite de servicio (deflexiones y fisuración)</div>
                      <div className="inline-block bg-[var(--sb-panel)]">
                        <Tabla
                          id={`d${bl.k}`}
                          anchoPrimera={280}
                          colDim={2}
                          filas={[
                            [
                              <>Deflexión inmediata por sobrecarga Δ<sub>CV</sub> ≤ L<sub>n</sub> / {defTramo.den_inm}</>,
                              "9.6.2.6",
                              "mm",
                              f1(defTramo.lim_inm_mm),
                              f1(defTramo.delta_cv_mm),
                              <Estado ok={defTramo.delta_cv_mm <= defTramo.lim_inm_mm + 1e-3} />,
                            ],
                            ...(defTramo.lim_dif_mm !== null ? [[
                              <>Deflexión diferida activa Δ<sub>dif</sub> + Δ<sub>CV</sub> ≤ L<sub>n</sub> / {defTramo.den_dif} (ξ = 2.0)</>,
                              "9.6.2.6",
                              "mm",
                              f1(defTramo.lim_dif_mm),
                              f1(defTramo.delta_dif_mm),
                              <Estado ok={defTramo.delta_dif_mm <= defTramo.lim_dif_mm + 1e-3} />,
                            ]] : []),
                            ...(fisTramo?.secciones ?? []).map((q) => [
                              <>Fisuración Z = f<sub>s</sub>∛(d<sub>c</sub>A<sub>ct</sub>) ≤ {Z_MAXIMO}, {q.lugar === "centro" ? "centro" : `cara ${q.lugar}`}</>,
                              "9.9.3", "kN/mm", Z_MAXIMO.toFixed(1), q.Z.toFixed(2), <Estado ok={q.cumple} />,
                            ]),
                          ]}
                          cabecera={
                            <tr className="text-[10px] text-[var(--sb-text-dim)]">
                              {["VERIFICACIÓN", "E.060", "UNIDAD", "LÍMITE", "CALCULADO", "ESTADO"].map((c, idx) => (
                                <th key={c} className={`px-1.5 py-1 font-normal ${idx === 0 ? "text-left" : "text-center"}`}>{c}</th>
                              ))}
                            </tr>
                          }
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </>
        )}
      </div>
      </SeleccionCeldas.Provider>
    </VentanaModal>
  );
}
