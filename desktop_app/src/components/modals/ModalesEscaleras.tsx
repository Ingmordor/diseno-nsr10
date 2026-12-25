// Escaleras: parámetros de diseño (materiales, armado y criterios) según la NTE E.060.

import { useState, type ReactNode } from "react";
import { etiquetaBarra } from "../../engine/aceros";
import { aCargaSup, aEsfuerzo, aPesoEsp, deEsfuerzo, dePesoEsp, uCargaSup, uEsfuerzo, uPesoEsp } from "../../lib/unidades";
import { useBeamStore } from "../../store/useBeamStore";
import { useEscaleraStore } from "../../store/useEscaleraStore";
import { CV_USO, CV_USO_NSR10, type ConfiguracionEscaleras, type UsoEscalera } from "../../types/escaleraDTO";
import { VentanaModal } from "./VentanaModal";

const num = (v: string, d: number) => { const x = parseFloat(v); return Number.isFinite(x) && x > 0 ? x : d; };
const DIAMETROS = ["8mm", '3/8"', '1/2"', '5/8"', '3/4"'];

function Campo({ etiqueta, children, ayuda }: { etiqueta: string; children: ReactNode; ayuda?: string }) {
  return (
    <label className="flex items-center gap-2" title={ayuda}>
      <span className="w-[150px] shrink-0 text-[var(--sb-text-dim)]">{etiqueta}</span>{children}
    </label>
  );
}

export function ModalConfigEscaleras() {
  const cerrar = useBeamStore((s) => s.cerrarModal);
  const unidades = useBeamStore((s) => s.unidades);
  const st = useEscaleraStore();
  const [c, setC] = useState<ConfiguracionEscaleras>({ norma_e060: "nsr10", ...st.config });
  const nsr = c.norma_e060 !== "2009";
  const sLimMax = nsr ? 0.45 : 0.40;
  const tablaCV = nsr ? CV_USO_NSR10 : CV_USO;
  const set = (p: Partial<ConfiguracionEscaleras>) => setC({ ...c, ...p });
  const entrada = (v: number, f: (x: number) => void, w = 56) =>
    <input key={v} className="sb-input text-right" style={{ width: w }} defaultValue={Number(v.toFixed(2))} onBlur={(e) => f(num(e.target.value, v))} />;
  const diametro = (v: string, f: (d: string) => void) => (
    <select className="sb-input w-[70px]" value={v} onChange={(e) => f(e.target.value)}>{c.diametros.map((d) => <option key={d} value={d}>{nsr ? etiquetaBarra(d, "nsr10") : `Ø${d}`}</option>)}</select>
  );
  return (
    <VentanaModal titulo="Parámetros de diseño" ancho={470} maximizable={false} onCerrar={cerrar}
                  pie={<><div className="flex-1" />
                    <button type="button" className="sb-btn sb-btn-primary w-[80px]" onClick={() => { st.setConfig(c); cerrar(); }}>Aplicar</button>
                    <button type="button" className="sb-btn w-[76px]" onClick={cerrar}>Cancelar</button></>}>
      <div className="space-y-3 px-4 py-3 text-[11px]">
        <fieldset className="space-y-1.5">
          <legend className="mb-1 font-semibold">Norma de diseño</legend>
          <Campo etiqueta="Norma">
            <select className="sb-input w-[190px]" value={c.norma_e060 ?? "nsr10"} onChange={(e) => set({ norma_e060: e.target.value as "nsr10" | "2009" })}>
              <option value="nsr10">NSR-10 (Colombia)</option>
              <option value="2009">E.060 (Perú)</option>
            </select>
          </Campo>
        </fieldset>
        <fieldset className="space-y-1.5">
          <legend className="mb-1 font-semibold">Materiales</legend>
          <Campo etiqueta="f'c / fy">{entrada(aEsfuerzo(c.fc, unidades), (v) => set({ fc: deEsfuerzo(v, unidades) }))}<span>/</span>{entrada(aEsfuerzo(c.fy, unidades), (v) => set({ fy: deEsfuerzo(v, unidades) }))}<span>{uEsfuerzo(unidades)}</span></Campo>
          <Campo etiqueta="Recubrimiento libre" ayuda={nsr ? "NSR-10 C.7.7.1: losas, 2 cm" : "E.060 7.7.1: losas, 2 cm"}>{entrada(c.recubrimiento, (v) => set({ recubrimiento: v }))}<span>cm</span></Campo>
          <Campo etiqueta="Peso del concreto">{entrada(aPesoEsp(c.gamma, unidades), (v) => set({ gamma: dePesoEsp(v, unidades) }))}<span>{uPesoEsp(unidades)}</span></Campo>
        </fieldset>
        <fieldset className="space-y-1.5">
          <legend className="mb-1 font-semibold">Armado</legend>
          <Campo etiqueta="Diámetros">
            {DIAMETROS.map((d) => (
              <label key={d} className="flex items-center gap-1">
                <input type="checkbox" className="sb-check" checked={c.diametros.includes(d)} onChange={(e) => { const n = DIAMETROS.filter((x) => (x === d ? e.target.checked : c.diametros.includes(x))); if (n.length) set({ diametros: n }); }} />{nsr ? etiquetaBarra(d, "nsr10") : `Ø${d}`}
              </label>
            ))}
          </Campo>
          <Campo etiqueta="Inferior, desde" ayuda="Diámetro mínimo del acero principal">{diametro(c.d_inferior, (d) => set({ d_inferior: d }))}</Campo>
          <Campo etiqueta="Superior, desde">{diametro(c.d_superior, (d) => set({ d_superior: d }))}</Campo>
          <Campo etiqueta="Transversal, desde">{diametro(c.d_transversal, (d) => set({ d_transversal: d }))}</Campo>
          <Campo etiqueta="Separación máxima" ayuda={nsr ? "La norma: 3·t y 0.45 m (NSR-10 C.10.5.4)" : "La norma: 3·t y 0.40 m (E.060 10.5.4 y 9.7.3)"}>{entrada(c.s_max, (v) => set({ s_max: Math.min(sLimMax, v) }))}<span>m</span></Campo>
          <Campo etiqueta="Reserva del inferior" ayuda="El principal inferior se elige para este múltiplo del As calculado; 1: sin reserva. La verificación es contra el As requerido">{entrada(c.holgura_inferior, (v) => set({ holgura_inferior: Math.min(2, Math.max(1, v)) }))}<span>× As calculado</span></Campo>
          <label className="flex items-center gap-1.5" title="Todos los tramos llevan el acero inferior y superior del más exigido; lo fijado a mano en un tramo no cambia">
            <input type="checkbox" className="sb-check" checked={c.uniformar} onChange={(e) => set({ uniformar: e.target.checked })} />Mismo armado en todos los tramos
          </label>
          <Campo etiqueta="Acero transversal" ayuda="La E.060 9.7.2 pide 0.0018·b·t en total; repartido, cada capa lleva la mitad">
            <select className="sb-input w-[230px]" value={c.transversal} onChange={(e) => set({ transversal: e.target.value as ConfiguracionEscaleras["transversal"] })}>
              <option value="cada_capa">0.0018·b·t en cada capa</option>
              <option value="repartido">0.0018·b·t entre las dos capas</option>
            </select>
          </Campo>
          <Campo etiqueta="Acero superior">
            <select className="sb-input w-[230px]" value={c.superior} onChange={(e) => set({ superior: e.target.value as ConfiguracionEscaleras["superior"] })}>
              <option value="corrido">Corrido en toda la rampa</option>
              <option value="bastones">Bastones de hipotenusa / 3.5</option>
            </select>
          </Campo>
        </fieldset>
        <fieldset className="space-y-1.5">
          <legend className="mb-1 font-semibold">Criterios</legend>
          <Campo etiqueta="Uso de la edificación" ayuda={nsr ? "Sobrecarga de escaleras según NSR-10 Tabla B.4.2.1-1" : "Sobrecarga de escaleras según la E.020"}>
            <select className="sb-input w-[250px]" value={c.uso ?? "vivienda"} onChange={(e) => set({ uso: e.target.value as UsoEscalera })}>
              {(Object.keys(tablaCV) as UsoEscalera[]).map((u) => <option key={u} value={u}>{tablaCV[u].nombre} · CV = {aCargaSup(tablaCV[u].cv, unidades).toFixed(2)} {uCargaSup(unidades)}</option>)}
            </select>
          </Campo>
          <Campo etiqueta="Garganta mínima" ayuda="t ≥ Ln / relación"><span>Ln /</span>{entrada(c.relacion_peralte, (v) => set({ relacion_peralte: v }), 46)}</Campo>
          <Campo etiqueta="Presión admisible" ayuda="Suelo bajo el cimiento del arranque">{entrada(aEsfuerzo(c.qadm, unidades), (v) => set({ qadm: deEsfuerzo(v, unidades) }))}<span>{uEsfuerzo(unidades)}</span></Campo>
        </fieldset>
      </div>
    </VentanaModal>
  );
}
