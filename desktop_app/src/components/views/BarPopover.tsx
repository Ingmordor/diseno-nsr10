import { X } from "lucide-react";
import { VentanaFlotante } from "../ui/VentanaFlotante";
import type { ReactNode } from "react";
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
    <select className="sb-input w-[54px]" value={valor} onChange={(e) => onCambio(e.target.value)}>
      {DIAMETROS_POPOVER.map((d) => <option key={d} value={d}>{d}</option>)}
    </select>
  );
}

const Fila = ({ etiqueta, children }: { etiqueta: string; children: ReactNode }) => (
  <div className="flex min-h-[26px] items-center gap-1.5">
    <span className="w-[62px] shrink-0 text-[var(--sb-text-dim)]">{etiqueta}</span>{children}
  </div>
);

/** Popover anclado a la barra: recálculo instantáneo de ϕMn(x) y D/C en el frontend. `actual`: la barra tal como está (con
 *  lo editado, también lo arrastrado), de la que salen sus cotas y ganchos. */
export function BarPopover({ clic, original, actual, edicion, dc, onCerrar }: {
  clic: BarraClic; original: BarraDespiece; actual: BarraDespiece; edicion?: EdicionBarra; dc: DemandaCapacidad;
  anchoPanel?: number; altoPanel?: number; onCerrar: () => void;
}) {
  const editarBarra = useBeamStore((s) => s.editarBarra);
  const pl = useBeamStore((s) => (s.vigaActiva ? s.disenos[s.vigaActiva] : undefined));
  // Lo editado manda (también lo que se arrastró en el dibujo); si no hay edición, la barra del diseño
  const f: EdicionBarra = edicion ?? {
    cantidad: original.cantidad, diametro: original.diametro, cantidad2: 0, diametro2: original.diametro, capa: original.capa,
  };
  const lado = pl ? ladoEditado(original, pl, clic.x) : null;
  const claveL = lado === "izq" ? "L_izq" : "L_der";
  const claveX = lado === "izq" ? "x_inicio" : "x_fin";
  const Lact = lado ? actual[claveL] : null;
  // Automática: ese extremo como lo dejó el diseño (sin longitud ni extremo editados)
  const auto = !lado || (f[claveL] == null && f[claveX] == null);

  const cambiar = (parcial: Partial<EdicionBarra>) => editarBarra(original.id_barra, { ...f, ...parcial });
  // La longitud escrita es literal, desde la cara de la que se acota ese extremo (sin la regla «Anclar»)
  const cambiarL = (v: number | null) => {
    if (!lado || !pl) return;
    const ref = pl.apoyos_render[((lado === "izq" ? actual.apoyo_izq_idx : actual.apoyo_der_idx) ?? actual.apoyo_idx)!];
    if (v === null || !ref) { cambiar({ [claveL]: undefined, [claveX]: undefined }); return; }
    cambiar({ [claveL]: undefined, [claveX]: lado === "izq" ? ref.x_inicio - v : ref.x_fin + v });
  };
  const As = f.cantidad * areaBarra(f.diametro) + f.cantidad2 * areaBarra(f.diametro2);
  const esCorrida = original.tipo.startsWith("CORRIDA");
  const ancho = esCorrida ? 330 : 345;
  // Junto al clic; la ventana flotante se acomoda entera en la pantalla y se puede arrastrar
  const x = clic.px - 160, y = clic.py + 14;
  const barras = (
    <>
      <Contador valor={f.cantidad} min={esCorrida ? 2 : 1} onCambio={(v) => cambiar({ cantidad: v })} />
      <span>Ø</span>
      <SelectorDiametro valor={f.diametro} onCambio={(d) => cambiar({ diametro: d })} />
      <span className="px-0.5">+</span>
      <Contador valor={f.cantidad2} onCambio={(v) => cambiar({ cantidad2: v })} />
      <span>Ø</span>
      <SelectorDiametro valor={f.diametro2} onCambio={(d) => cambiar({ diametro2: d })} />
    </>
  );
  const cabecera = (
    <div className="mb-1.5 flex items-center">
      <span className="font-semibold">{nombreBarra(original, lado)}</span>
      <span className="ml-3 flex-1 text-[var(--sb-text-dim)]">As = <span className="font-mono text-[var(--sb-text)]">{As.toFixed(2)}</span> cm²</span>
      <button type="button" title="Cerrar" onClick={onCerrar} className="text-[var(--sb-text-dim)] hover:text-[var(--sb-text)]"><X size={12} /></button>
    </div>
  );

  // Acero corrido: tarjeta compacta (solo cantidad/diámetro y As)
  if (esCorrida) {
    return (
      <VentanaFlotante x={x} y={y} ancho={ancho}>
        {cabecera}
        <div className="flex min-h-[26px] items-center gap-1.5">{barras}</div>
        <div className="mt-2 flex items-center">
          <div className="flex-1" />
          <button type="button" className="sb-btn sb-btn-primary w-[72px]" onClick={onCerrar}>OK</button>
        </div>
      </VentanaFlotante>
    );
  }

  return (
    <VentanaFlotante x={x} y={y} ancho={ancho}>
      <div>
        {cabecera}
        <Fila etiqueta="Barras">{barras}</Fila>
        <Fila etiqueta="Longitud">
          <input type="number" step={0.05} min={0.05} className="sb-input w-[60px] font-mono" disabled={!lado || Lact == null}
                 value={Lact != null ? Lact.toFixed(2) : (actual.x_fin - actual.x_inicio).toFixed(2)}
                 onChange={(e) => { const v = parseFloat(e.target.value); if (lado && v > 0) cambiarL(v); }} />
          <span>m</span>
          <label className={`ml-1 flex items-center gap-1 ${lado ? "" : "opacity-50"}`}>
            <input type="checkbox" className="sb-check" disabled={!lado || auto} checked={auto}
                   onChange={(e) => { if (e.target.checked) cambiarL(null); }} />
            Automática
          </label>
        </Fila>
        <Fila etiqueta="Capa">
          <select className="sb-input w-[150px]" value={f.capa ?? original.capa} onChange={(e) => cambiar({ capa: Number(e.target.value) })}>
            <option value={1}>Primera</option><option value={2}>Segunda</option><option value={3}>Tercera (no recomendable)</option>
          </select>
        </Fila>
        <Fila etiqueta="Ganchos">
          {(["inicio", "fin"] as const).map((ext) => (
            <label key={ext} className="mr-2 flex items-center gap-1.5">
              <input type="checkbox" className="sb-check" checked={actual[ext === "inicio" ? "gancho_inicio" : "gancho_fin"] > 0}
                     onChange={(e) => cambiar(ext === "inicio" ? { con_gancho_inicio: e.target.checked, gancho_exterior: undefined } : { con_gancho_fin: e.target.checked, gancho_exterior: undefined })} />
              {ext === "inicio" ? "Extremo izquierdo" : "Extremo derecho"}
            </label>
          ))}
        </Fila>
        <Fila etiqueta="Verificación">
          <span className={dc.cumple ? "text-[var(--sb-text)]" : "font-semibold text-[var(--sb-fail)]"}>{dc.cumple ? "Cumple" : "No cumple"}</span>
        </Fila>
        <div className="mt-2 flex items-center">
          <button type="button" className="sb-btn" onClick={() => { cambiar({ cantidad: 0 }); onCerrar(); }}>Quitar bastón</button>
          <div className="flex-1" />
          <button type="button" className="sb-btn sb-btn-primary w-[80px]" onClick={onCerrar}>OK</button>
        </div>
      </div>
    </VentanaFlotante>
  );
}
