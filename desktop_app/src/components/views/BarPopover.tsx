import { X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { DIAMETROS_POPOVER, areaBarra } from "../../engine/aceros";
import type { DemandaCapacidad } from "../../engine/capacidad";
import { useBeamStore } from "../../store/useBeamStore";
import type { BarraDespiece, EdicionBarra, PayloadDiseno } from "../../types/beamDTO";
import type { BarraClic } from "./DetalladoView";

type Lado = "izq" | "der";

/** Lado del apoyo que se edita: el del clic, si la barra se extiende hacia ese lado. */
export function ladoEditado(b: BarraDespiece, p: PayloadDiseno, x: number): Lado | null {
  if (b.apoyo_idx === null) return null;
  const a = p.apoyos_render[b.apoyo_idx];
  const preferido: Lado = x < (a.x_inicio + a.x_fin) / 2 ? "izq" : "der";
  if (preferido === "izq" ? b.L_izq != null : b.L_der != null) return preferido;
  return b.L_izq != null ? "izq" : b.L_der != null ? "der" : null;
}

/** «Bastón superior, apoyo derecho - Tramo 1» (como se nombra en planos). */
export function nombreBarra(b: BarraDespiece, lado: Lado | null): string {
  const cara = b.cara === "sup" ? "superior" : "inferior";
  if (b.tipo.startsWith("CORRIDA")) return `Acero corrido ${cara} - toda la viga`;
  if (b.tipo === "BALANCIN_CENTRAL" || b.apoyo_idx === null) return `Balancín ${cara} - Tramo ${(b.tramo_idx ?? 0) + 1}`;
  const a = b.apoyo_idx;
  if (lado === "izq") return `Bastón ${cara}, apoyo derecho - Tramo ${a}`;
  return `Bastón ${cara}, apoyo izquierdo - Tramo ${a + 1}`;
}

function Contador({ valor, onCambio, min = 0 }: { valor: number; onCambio: (v: number) => void; min?: number }) {
  return (
    <div className="flex h-[22px] items-center rounded-[3px] border border-[var(--sb-border-strong)] bg-[var(--sb-bg)]">
      <input className="w-[26px] bg-transparent text-center text-[11px] outline-none" value={valor}
             onChange={(e) => { const n = parseInt(e.target.value, 10); if (!Number.isNaN(n)) onCambio(Math.max(min, Math.min(8, n))); }} />
      <div className="flex flex-col border-l border-[var(--sb-border)] text-[7px] leading-[9px]">
        <button type="button" className="px-[3px] hover:bg-[var(--sb-hover-ui)]" onClick={() => onCambio(Math.min(8, valor + 1))}>▲</button>
        <button type="button" className="px-[3px] hover:bg-[var(--sb-hover-ui)]" onClick={() => onCambio(Math.max(min, valor - 1))}>▼</button>
      </div>
    </div>
  );
}

function SelectorDiametro({ valor, onCambio }: { valor: string; onCambio: (d: string) => void }) {
  return (
    <select className="sb-input w-[62px]" value={valor} onChange={(e) => onCambio(e.target.value)}>
      {DIAMETROS_POPOVER.map((d) => <option key={d} value={d}>{d}</option>)}
    </select>
  );
}

const Fila = ({ etiqueta, children }: { etiqueta: string; children: ReactNode }) => (
  <div className="flex min-h-[26px] items-center gap-1.5">
    <span className="w-[66px] shrink-0 text-[var(--sb-text-dim)]">{etiqueta}</span>{children}
  </div>
);

/** Popover anclado a la barra: recálculo instantáneo de ϕMn(x) y D/C en el frontend. */
export function BarPopover({ clic, original, edicion, dc, anchoPanel, altoPanel = 900, onCerrar }: {
  clic: BarraClic; original: BarraDespiece; edicion?: EdicionBarra; dc: DemandaCapacidad;
  anchoPanel: number; altoPanel?: number; onCerrar: () => void;
}) {
  const editarBarra = useBeamStore((s) => s.editarBarra);
  const pl = useBeamStore((s) => (s.vigaActiva ? s.disenos[s.vigaActiva] : undefined));
  const tieneGancho = original.gancho_inicio > 0 || original.gancho_fin > 0;
  const inicial: EdicionBarra = edicion ?? {
    cantidad: original.cantidad, diametro: original.diametro, cantidad2: 0, diametro2: original.diametro,
    L_izq: original.L_izq, L_der: original.L_der, gancho_exterior: tieneGancho, capa: original.capa,
  };
  const [f, setF] = useState<EdicionBarra>(inicial);
  useEffect(() => { setF(edicion ?? inicial); }, [original.id_barra]); // eslint-disable-line react-hooks/exhaustive-deps
  const lado = pl ? ladoEditado(original, pl, clic.x) : null;
  const claveL = lado === "izq" ? "L_izq" : "L_der";
  const Lorig = lado ? original[claveL] : null;
  const Lact = lado ? f[claveL] ?? Lorig : null;
  const [auto, setAuto] = useState(Lact == null || Math.abs((Lact ?? 0) - (Lorig ?? 0)) < 1e-6);

  const cambiar = (parcial: Partial<EdicionBarra>) => {
    const nuevo = { ...f, ...parcial };
    setF(nuevo);
    editarBarra(original.id_barra, nuevo);
  };
  const cambiarL = (v: number | null) => cambiar(lado === "izq" ? { L_izq: v } : { L_der: v });
  const As = f.cantidad * areaBarra(f.diametro) + f.cantidad2 * areaBarra(f.diametro2);
  const esCorrida = original.tipo.startsWith("CORRIDA");
  const ancho = esCorrida ? 392 : 470;
  const x = Math.max(4, Math.min(clic.px - 160, anchoPanel - ancho - 10));
  const y = Math.max(6, Math.min(clic.py + 14, altoPanel - (esCorrida ? 110 : 255)));
  const n2 = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : "—");
  const barras = (
    <>
      <Contador valor={f.cantidad} min={esCorrida ? 2 : 1} onCambio={(v) => cambiar({ cantidad: v })} />
      <span>ø</span>
      <SelectorDiametro valor={f.diametro} onCambio={(d) => cambiar({ diametro: d })} />
      <span className="px-0.5">+</span>
      <Contador valor={f.cantidad2} onCambio={(v) => cambiar({ cantidad2: v })} />
      <span>ø</span>
      <SelectorDiametro valor={f.diametro2} onCambio={(d) => cambiar({ diametro2: d })} />
      <span className="ml-2 text-[var(--sb-text-dim)]">As = <span className="font-mono text-[var(--sb-text)]">{As.toFixed(2)}</span> cm²</span>
    </>
  );
  const cabecera = (
    <div className="mb-1.5 flex items-center">
      <span className="flex-1 font-semibold">{nombreBarra(original, lado)}</span>
      <button type="button" title="Cerrar" onClick={onCerrar} className="text-[var(--sb-text-dim)] hover:text-[var(--sb-text)]"><X size={12} /></button>
    </div>
  );

  // Acero corrido: tarjeta compacta (solo cantidad/diámetro y As)
  if (esCorrida) {
    return (
      <div className="absolute z-30 rounded-[4px] border border-[var(--sb-border-strong)] bg-[var(--sb-bg)] p-2.5 text-[11px] shadow-xl"
           style={{ left: x, top: y, width: ancho }} onMouseDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}>
        {cabecera}
        <div className="flex min-h-[26px] items-center gap-1.5">{barras}</div>
        <div className="mt-2 flex items-center">
          <div className="flex-1" />
          <button type="button" className="sb-btn sb-btn-primary w-[72px]" onClick={onCerrar}>OK</button>
        </div>
      </div>
    );
  }

  return (
    <div className="absolute z-30 rounded-[4px] border border-[var(--sb-border-strong)] bg-[var(--sb-bg)] p-2.5 text-[11px] shadow-xl"
         style={{ left: x, top: y, width: ancho }} onMouseDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}>
      <div>
        {cabecera}
        <Fila etiqueta="Barras">{barras}</Fila>
        <Fila etiqueta="Longitud">
          <input type="number" step={0.05} min={0.3} className="sb-input w-[60px] font-mono" disabled={!lado || auto}
                 value={Lact != null ? Lact.toFixed(2) : (original.x_fin - original.x_inicio).toFixed(2)}
                 onChange={(e) => lado && cambiarL(parseFloat(e.target.value) || 0)} />
          <span>m</span>
          <label className={`ml-1 flex items-center gap-1 ${lado ? "" : "opacity-50"}`}>
            <input type="checkbox" className="sb-check" disabled={!lado} checked={auto}
                   onChange={(e) => { setAuto(e.target.checked); if (e.target.checked && lado) cambiarL(Lorig); }} />
            Automática
          </label>
        </Fila>
        <Fila etiqueta="Capa">
          <select className="sb-input w-[150px]" value={f.capa ?? original.capa} onChange={(e) => cambiar({ capa: Number(e.target.value) })}>
            <option value={1}>Primera</option><option value={2}>Segunda</option><option value={3}>Tercera (no recomendable)</option>
          </select>
        </Fila>
        {tieneGancho && (
          <Fila etiqueta="Anclaje">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" className="sb-check" checked={f.gancho_exterior !== false} onChange={(e) => cambiar({ gancho_exterior: e.target.checked })} />
              Gancho a 90° en el apoyo exterior
            </label>
          </Fila>
        )}
        <Fila etiqueta="Verificación">
          <span className={dc.cumple ? "text-[var(--sb-text)]" : "font-semibold text-[var(--sb-fail)]"}>
            <b>{dc.cumple ? "OK" : "No cumple"}</b> · Mu {n2(dc.Mu)} tonf·m · ϕMn {n2(dc.phiMn)} tonf·m · As req {n2(dc.As_req)} cm² · As col {n2(dc.As_col)} cm²
          </span>
        </Fila>
        <div className="mt-2 flex items-center">
          <button type="button" className="sb-btn" onClick={() => { cambiar({ cantidad: 0 }); onCerrar(); }}>Quitar bastón</button>
          <div className="flex-1" />
          <button type="button" className="sb-btn sb-btn-primary w-[80px]" onClick={onCerrar}>OK</button>
        </div>
      </div>
    </div>
  );
}
