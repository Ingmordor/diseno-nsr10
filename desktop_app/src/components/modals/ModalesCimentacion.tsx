// Cimentación: secciones (zapata = espesor; viga de cimentación = b × h) y suelo y criterios del diseño.

import { Plus, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { ksMorrison } from "../../lib/cimentacion";
import { useBeamStore } from "../../store/useBeamStore";
import { nombreSeccionViga, nombreSeccionZapata, useCimentacionStore } from "../../store/useCimentacionStore";
import type { ConfiguracionCimentacion, SeccionVigaCim, SeccionZapata } from "../../types/cimentacionDTO";
import { VentanaModal } from "./VentanaModal";

const num = (v: string, d: number) => { const x = parseFloat(v); return Number.isFinite(x) ? x : d; };
const cm = (m: number) => String(Math.round(m * 100));

function Campo({ etiqueta, children, ayuda }: { etiqueta: string; children: ReactNode; ayuda?: string }) {
  return (
    <label className="flex items-center gap-2" title={ayuda}>
      <span className="w-[178px] shrink-0 text-[var(--sb-text-dim)]">{etiqueta}</span>{children}
    </label>
  );
}

export function ModalSeccionesCimentacion() {
  const cerrar = useBeamStore((s) => s.cerrarModal);
  const st = useCimentacionStore();
  const [zs, setZs] = useState<SeccionZapata[]>(st.seccionesZapata);
  const [vs, setVs] = useState<SeccionVigaCim[]>(st.seccionesViga);
  const usadaZ = (n: string) => st.zapatas.some((z) => z.seccion === n);
  const usadaV = (n: string) => st.vigas.some((v) => v.seccion === n);
  const aceptar = () => { st.definirSecciones(zs, vs); cerrar(); };
  // El nombre sigue a las dimensiones mientras sea el automático
  const editarZ = (i: number, h: number) => setZs(zs.map((s, k) => (k === i ? { nombre: s.nombre === nombreSeccionZapata(s.h) ? nombreSeccionZapata(h) : s.nombre, h } : s)));
  const editarV = (i: number, b: number, h: number) => setVs(vs.map((s, k) => (k === i ? { nombre: s.nombre === nombreSeccionViga(s.b, s.h) ? nombreSeccionViga(b, h) : s.nombre, b, h } : s)));
  const fila = "flex items-center gap-2 px-2 py-[4px]";
  return (
    <VentanaModal titulo="Secciones de cimentación" ancho={420} maximizable={false} minimizable={false} onCerrar={cerrar}
                  pie={<><div className="flex-1" />
                    <button type="button" className="sb-btn sb-btn-primary w-[80px]" onClick={aceptar}>Aceptar</button>
                    <button type="button" className="sb-btn w-[80px]" onClick={cerrar}>Cancelar</button></>}>
      <div className="space-y-3 px-3 py-2 text-[11px]">
        <fieldset>
          <legend className="mb-1 flex w-full items-center font-semibold">Zapatas
            <button type="button" className="sb-btn ml-auto flex h-[19px] items-center gap-1" onClick={() => setZs([...zs, { nombre: nombreSeccionZapata(0.7), h: 0.7 }])}><Plus size={11} />Nueva</button>
          </legend>
          <div className="rounded-[3px] border border-[var(--sb-border)]">
            {zs.map((s, i) => (
              <div key={i} className={`${fila} ${i % 2 ? "bg-[var(--sb-panel)]" : ""}`}>
                <input className="sb-input w-[90px]" value={s.nombre} onChange={(e) => setZs(zs.map((q, k) => (k === i ? { ...q, nombre: e.target.value } : q)))} />
                <span className="ml-2 text-[var(--sb-text-dim)]">h</span>
                <input className="sb-input w-[56px] text-right" defaultValue={cm(s.h)} onBlur={(e) => editarZ(i, Math.max(0.2, num(e.target.value, s.h * 100) / 100))} />
                <span className="text-[var(--sb-text-dim)]">cm</span>
                <button type="button" title={usadaZ(s.nombre) ? "En uso" : "Borrar"} disabled={usadaZ(s.nombre) || zs.length === 1} className="ml-auto disabled:opacity-30"
                        onClick={() => setZs(zs.filter((_, k) => k !== i))}><Trash2 size={12} /></button>
              </div>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-1 flex w-full items-center font-semibold">Vigas de cimentación
            <button type="button" className="sb-btn ml-auto flex h-[19px] items-center gap-1" onClick={() => setVs([...vs, { nombre: nombreSeccionViga(0.3, 0.6), b: 0.3, h: 0.6 }])}><Plus size={11} />Nueva</button>
          </legend>
          <div className="rounded-[3px] border border-[var(--sb-border)]">
            {vs.map((s, i) => (
              <div key={i} className={`${fila} ${i % 2 ? "bg-[var(--sb-panel)]" : ""}`}>
                <input className="sb-input w-[90px]" value={s.nombre} onChange={(e) => setVs(vs.map((q, k) => (k === i ? { ...q, nombre: e.target.value } : q)))} />
                <span className="ml-2 text-[var(--sb-text-dim)]">b × h</span>
                <input className="sb-input w-[46px] text-right" defaultValue={cm(s.b)} onBlur={(e) => editarV(i, Math.max(0.15, num(e.target.value, s.b * 100) / 100), s.h)} />
                <span className="text-[var(--sb-text-dim)]">×</span>
                <input className="sb-input w-[46px] text-right" defaultValue={cm(s.h)} onBlur={(e) => editarV(i, s.b, Math.max(0.2, num(e.target.value, s.h * 100) / 100))} />
                <span className="text-[var(--sb-text-dim)]">cm</span>
                <button type="button" title={usadaV(s.nombre) ? "En uso" : "Borrar"} disabled={usadaV(s.nombre) || vs.length === 1} className="ml-auto disabled:opacity-30"
                        onClick={() => setVs(vs.filter((_, k) => k !== i))}><Trash2 size={12} /></button>
              </div>
            ))}
          </div>
        </fieldset>
      </div>
    </VentanaModal>
  );
}

export function ModalSueloCimentacion() {
  const cerrar = useBeamStore((s) => s.cerrarModal);
  const st = useCimentacionStore();
  const [c, setC] = useState<ConfiguracionCimentacion>(st.config);
  const set = (p: Partial<ConfiguracionCimentacion>) => setC({ ...c, ...p });
  const entrada = (v: number, f: (x: number) => void, d: number, w = 70) =>
    <input className="sb-input text-right" style={{ width: w }} defaultValue={v} onBlur={(e) => f(num(e.target.value, d))} />;
  return (
    <VentanaModal titulo="Suelo y criterios de cimentación" ancho={440} maximizable={false} onCerrar={cerrar}
                  pie={<><div className="flex-1" />
                    <button type="button" className="sb-btn sb-btn-primary w-[80px]" onClick={() => { st.setConfig(c); cerrar(); }}>Aplicar</button>
                    <button type="button" className="sb-btn w-[76px]" onClick={cerrar}>Cancelar</button></>}>
      <div className="space-y-3 px-4 py-3 text-[11px]">
        <fieldset className="space-y-1.5">
          <legend className="mb-1 font-semibold">Suelo</legend>
          <Campo etiqueta="Presión admisible qadm" ayuda="Con sismo se admite 1.3·qadm (E.060 15.2.4)">{entrada(c.qadm, (v) => set({ qadm: v }), 2)}<span>kgf/cm²</span></Campo>
          <Campo etiqueta="Módulo de balasto ks" ayuda="Vacío: tabla de Morrison según qadm">
            <input className="sb-input w-[70px] text-right" placeholder={ksMorrison(c.qadm).toFixed(2)} defaultValue={c.ks ?? ""}
                   onBlur={(e) => set({ ks: e.target.value.trim() ? num(e.target.value, ksMorrison(c.qadm)) : null })} /><span>kgf/cm³</span>
          </Campo>
          <Campo etiqueta="Relleno sobre la zapata" ayuda="Profundidad desde el piso hasta la cara superior de la zapata">{entrada(c.hr, (v) => set({ hr: v }), 1)}<span>m</span></Campo>
          <Campo etiqueta="Peso del relleno">{entrada(c.gamma_relleno, (v) => set({ gamma_relleno: v }), 1.8)}<span>tonf/m³</span></Campo>
          <Campo etiqueta="Sobrecarga del piso">{entrada(c.sc_piso, (v) => set({ sc_piso: v }), 0.25)}<span>tonf/m²</span></Campo>
          <Campo etiqueta="Contacto mínimo con sismo" ayuda="NCh433 7.2.1: 80 % del área en compresión">{entrada(Math.round(c.contacto_min_sismo * 100), (v) => set({ contacto_min_sismo: Math.min(1, v / 100) }), 80)}<span>%</span></Campo>
        </fieldset>
        <fieldset className="space-y-1.5">
          <legend className="mb-1 font-semibold">Concreto y refuerzo</legend>
          <Campo etiqueta="f'c">{entrada(c.fc, (v) => set({ fc: v }), 210)}<span>kgf/cm²</span></Campo>
          <Campo etiqueta="Recubrimiento" ayuda="Concreto vaciado contra el suelo: 7.5 cm (E.060 7.7.1)">{entrada(c.recubrimiento, (v) => set({ recubrimiento: v }), 7.5)}<span>cm</span></Campo>
          <Campo etiqueta="Peralte mínimo">{entrada(c.h_min, (v) => set({ h_min: v }), 0.5)}<span>m</span></Campo>
          <Campo etiqueta="Diámetros de la parrilla">
            {['1/2"', '5/8"', '3/4"', '1"'].map((d) => (
              <label key={d} className="flex items-center gap-1">
                <input type="checkbox" className="sb-check" checked={c.diametros.includes(d)}
                       onChange={(e) => set({ diametros: ['1/2"', '5/8"', '3/4"', '1"'].filter((x) => (x === d ? e.target.checked : c.diametros.includes(x))) })} />Ø{d}
              </label>
            ))}
          </Campo>
        </fieldset>
      </div>
    </VentanaModal>
  );
}
