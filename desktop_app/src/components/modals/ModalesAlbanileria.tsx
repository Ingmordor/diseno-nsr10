// Albañilería confinada: parámetros de la unidad, los confinamientos, el sismo y el cimiento corrido (NTE E.070).

import { useState, type ReactNode } from "react";
import { useAlbanileriaStore } from "../../store/useAlbanileriaStore";
import { useBeamStore } from "../../store/useBeamStore";
import type { ConfiguracionAlbanileria } from "../../types/albanileriaDTO";
import { VentanaModal } from "./VentanaModal";

import { CampoNumero } from "../ui/CampoNumero";

const DIAMETROS = ["8mm", '3/8"', '1/2"', '5/8"', '3/4"'];
const ESTRIBOS = ["6mm", '1/4"', "8mm", '3/8"'];
/** E.070, Tabla 9: resistencias características de la albañilería de arcilla, la única que diseña la app (kgf/cm²). */
const UNIDADES: { nombre: string; fm: number; vm: number }[] = [
  { nombre: "King Kong industrial", fm: 65, vm: 8.1 },
  { nombre: "King Kong artesanal", fm: 35, vm: 5.1 },
  { nombre: "Rejilla industrial", fm: 85, vm: 9.2 },
];

function Campo({ etiqueta, children, ayuda }: { etiqueta: string; children: ReactNode; ayuda?: string }) {
  return (
    <label className="flex items-center gap-2" title={ayuda}>
      <span className="w-[170px] shrink-0 text-[var(--sb-text-dim)]">{etiqueta}</span>{children}
    </label>
  );
}

export function ModalConfigAlbanileria() {
  const cerrar = useBeamStore((s) => s.cerrarModal);
  const st = useAlbanileriaStore();
  const [c, setC] = useState<ConfiguracionAlbanileria>(st.config);
  const set = (p: Partial<ConfiguracionAlbanileria>) => setC({ ...c, ...p });
  const entrada = (v: number, f: (x: number) => void, w = 56) =>
    <CampoNumero className="sb-input text-right" style={{ width: w }} valor={v} min={Number.MIN_VALUE} alCambiar={f} />;
  const casilla = (v: boolean, f: (x: boolean) => void, texto: string, ayuda?: string) => (
    <label className="flex items-center gap-1.5" title={ayuda}><input type="checkbox" className="sb-check" checked={v} onChange={(e) => f(e.target.checked)} />{texto}</label>
  );
  const lista = (todos: string[], actual: string[], f: (d: string[]) => void) => todos.map((d) => (
    <label key={d} className="flex items-center gap-1">
      <input type="checkbox" className="sb-check" checked={actual.includes(d)} onChange={(e) => { const n = todos.filter((x) => (x === d ? e.target.checked : actual.includes(x))); if (n.length) f(n); }} />Ø{d}
    </label>
  ));
  const tabla = UNIDADES.find((u) => u.fm === c.fm && u.vm === c.vm);
  return (
    <VentanaModal titulo="Parámetros de albañilería" ancho={940} maximizable={false} onCerrar={cerrar}
                  pie={<><div className="flex-1" />
                    <button type="button" className="sb-btn sb-btn-primary w-[80px]" onClick={() => { st.setConfig(c); cerrar(); }}>Aplicar</button>
                    <button type="button" className="sb-btn w-[76px]" onClick={cerrar}>Cancelar</button></>}>
      {/* Dos columnas: materiales y confinamientos a la izquierda; sismo, modelo y cimiento a la derecha */}
      <div className="grid grid-cols-2 gap-x-8 px-4 py-3 text-[11px]">
        <div className="space-y-3">
        <fieldset className="space-y-1.5">
          <legend className="mb-1 font-semibold">Albañilería</legend>
          <Campo etiqueta="Unidad" ayuda="E.070, Tabla 9">
            <select className="sb-input w-[230px]" value={tabla?.nombre ?? ""} onChange={(e) => { const u = UNIDADES.find((q) => q.nombre === e.target.value); if (u) set({ fm: u.fm, vm: u.vm }); }}>
              {!tabla && <option value="">Otra</option>}
              {UNIDADES.map((u) => <option key={u.nombre}>{u.nombre}</option>)}
            </select>
          </Campo>
          <Campo etiqueta="f'm / v'm">{entrada(c.fm, (v) => set({ fm: v }))}<span>/</span>{entrada(c.vm, (v) => set({ vm: v }))}<span>kgf/cm²</span></Campo>
          <Campo etiqueta="Altura de hilada" ayuda="Ladrillo más junta: espaciamiento del refuerzo horizontal">{entrada(c.hilada, (v) => set({ hilada: v }))}<span>m</span></Campo>
          <Campo etiqueta="Rótulo en los planos" ayuda="«|» separa las dos líneas">
            <input className="sb-input w-[230px]" defaultValue={c.ladrillo} onBlur={(e) => set({ ladrillo: e.target.value.trim() || c.ladrillo })} />
          </Campo>
        </fieldset>
        <fieldset className="space-y-1.5">
          <legend className="mb-1 font-semibold">Columnas de confinamiento y vigas soleras</legend>
          <Campo etiqueta="f'c / fy">{entrada(c.fc, (v) => set({ fc: v }))}<span>/</span>{entrada(c.fy, (v) => set({ fy: v }))}<span>kgf/cm²</span></Campo>
          <Campo etiqueta="Recubrimiento al estribo">{entrada(c.recubrimiento, (v) => set({ recubrimiento: v }))}<span>cm</span></Campo>
          <Campo etiqueta="Junta columna - cimentación" ayuda="Coeficiente de fricción μ (E.070 8.6.3-a.2)">
            <select className="sb-input w-[230px]" value={c.mu} onChange={(e) => set({ mu: Number(e.target.value) })}>
              <option value={1}>Rugosa, sin lechada (μ = 1.0)</option>
              <option value={0.8}>Sin tratamiento (μ = 0.8)</option>
            </select>
          </Campo>
          <Campo etiqueta="Peralte mínimo / paso">{entrada(c.peralte_minimo, (v) => set({ peralte_minimo: v }))}<span>/</span>{entrada(c.paso_peralte, (v) => set({ paso_peralte: v }))}<span>cm</span></Campo>
          <Campo etiqueta="Peralte de la solera" ayuda="El espesor de la losa (E.070 7.2.4)">{entrada(c.h_solera, (v) => set({ h_solera: v }))}<span>cm</span></Campo>
          <Campo etiqueta="Refuerzo vertical">{lista(DIAMETROS, c.diametros, (d) => set({ diametros: d }))}</Campo>
          <Campo etiqueta="Estribos">{lista(ESTRIBOS, c.estribos, (d) => set({ estribos: d }))}</Campo>
          <Campo etiqueta="Agrupar por tipos" ayuda="Un tipo (C-1, VS-1) reúne los armados de una sección desde esta fracción del acero del mayor (100 %: uno por armado)">
            <span>desde</span>{entrada(Math.round(c.agrupar_armado * 100), (v) => set({ agrupar_armado: Math.min(1, Math.max(0.3, v / 100)) }), 46)}<span>% del acero del mayor</span>
          </Campo>
        </fieldset>
        </div>
        <div className="space-y-3">
        <fieldset className="space-y-1.5">
          <legend className="mb-1 font-semibold">Sismo</legend>
          <Campo etiqueta="Z / U / S" ayuda="Densidad mínima de muros: Z·U·S·N / 56 (E.070 7.1.2b)">
            {entrada(c.Z, (v) => set({ Z: v }), 46)}<span>/</span>{entrada(c.U, (v) => set({ U: v }), 46)}<span>/</span>{entrada(c.S, (v) => set({ S: v }), 46)}
          </Campo>
          <Campo etiqueta="Sismo moderado" ayuda="Fracción del sismo del modelo (el severo, R = 3)">{entrada(c.factor_moderado, (v) => set({ factor_moderado: Math.min(1, v) }), 46)}<span>× sismo severo</span></Campo>
          <Campo etiqueta="Carga viva en Pg" ayuda="E.030: 25 % en edificaciones comunes, 50 % en las A y B">{entrada(Math.round(c.fraccion_cv * 100), (v) => set({ fraccion_cv: Math.min(1, v / 100) }), 46)}<span>%</span></Campo>
          {casilla(c.zona_1, (v) => set({ zona_1: v }), "Zona sísmica 1: t ≥ h / 25", "E.070 7.1.1a")}
        </fieldset>
        <fieldset className="space-y-1.5">
          <legend className="mb-1 font-semibold">Modelo</legend>
          {casilla(c.largo_con_columnas, (v) => set({ largo_con_columnas: v }), "L hasta las caras exteriores de las columnas del modelo", "E.070 7.1.1b: L incluye el peralte de las columnas")}
        </fieldset>
        <fieldset className="space-y-1.5">
          <legend className="mb-1 font-semibold">Cimiento corrido y sobrecimiento</legend>
          <Campo etiqueta="Fondo del cimiento (NFC)">
            <select className="sb-input" value={c.fondo_con_zapatas ? "z" : "p"} onChange={(e) => set({ fondo_con_zapatas: e.target.value === "z" })}>
              <option value="p">Propio</option><option value="z">El de las zapatas (NFZ)</option>
            </select>
            {!c.fondo_con_zapatas && <>{entrada(c.fondo_cimiento ?? 1, (v) => set({ fondo_cimiento: v }))}<span className="whitespace-nowrap">m bajo NPT</span></>}
          </Campo>
          <Campo etiqueta="Ancho mínimo / paso">{entrada(c.ancho_minimo_cimiento, (v) => set({ ancho_minimo_cimiento: v }))}<span>/</span>{entrada(c.paso_cimiento, (v) => set({ paso_cimiento: v }))}<span>m</span></Campo>
          <Campo etiqueta="Sobrecimiento sobre / bajo NPT">{entrada(c.sobre_npt, (v) => set({ sobre_npt: v }))}<span>/</span>{entrada(c.bajo_npt, (v) => set({ bajo_npt: v }))}<span>m</span></Campo>
          {casilla(c.sobrecimiento_armado, (v) => set({ sobrecimiento_armado: v }), "Sobrecimiento armado")}
        </fieldset>
        </div>
      </div>
    </VentanaModal>
  );
}
