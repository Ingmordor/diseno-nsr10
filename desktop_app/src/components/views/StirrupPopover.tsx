import { X } from "lucide-react";
import { VentanaFlotante } from "../ui/VentanaFlotante";
import { useEffect, useState } from "react";
import { DIAMETROS_ESTRIBO } from "../../engine/aceros";
import { textoDistribucionEstribo } from "../../engine/capacidad";
import { textoRotuloEstribos } from "../../lib/rotuloArmado";
import { useBeamStore } from "../../store/useBeamStore";
import type { EdicionEstribo, EstriboRender } from "../../types/beamDTO";

export interface EstriboClic {
  tramoIdx: number;
  px: number;
  py: number;
}

const aCm = (m: number): number => Math.round(m * 1000) / 10;
const DIAMETROS_PIEL = ['3/8"', '1/2"', '5/8"', '3/4"'];

export function StirrupPopover({ clic, original, edicion, onCerrar }: {
  clic: EstriboClic;
  original: EstriboRender;
  edicion?: EdicionEstribo;
  /** Tamaño del panel: ya no hace falta (la ventana flotante se acomoda en la pantalla). */
  anchoPanel?: number;
  altoPanel?: number;
  onCerrar: () => void;
}) {
  const editarEstribo = useBeamStore((s) => s.editarEstribo);

  const inicial: EdicionEstribo = edicion ?? {
    diametro: original.diametro,
    n_ramas: original.n_ramas,
    solo_izquierda: false,
    n1: 1,
    s1: original.s1 || 0.05,
    n_confinados: original.n_confinados,
    So: original.So || 0.10,
    n_resto: 0,
    Snc: original.Snc || 0.20,
    n_transicion: original.n_transicion ?? 0,
    S_transicion: original.S_transicion || original.Snc || 0.20,
  };

  const [f, setF] = useState<EdicionEstribo>(inicial);
  const piel = f.piel !== undefined ? f.piel : original.piel ?? null;
  useEffect(() => { setF(edicion ?? inicial); }, [clic.tramoIdx]); // eslint-disable-line react-hooks/exhaustive-deps

  const cambiar = (parcial: Partial<EdicionEstribo>) => {
    const nuevo = { ...f, ...parcial };
    setF(nuevo);
    editarEstribo(clic.tramoIdx, nuevo);
  };

  // Junto al clic; la ventana flotante se acomoda entera en la pantalla y se puede arrastrar
  const x = clic.px - 120, y = clic.py + 14;

  const entero = (v: string, min: number, max: number) => Math.max(min, Math.min(max, parseInt(v, 10) || 0));
  const cm = (v: string, aplicar: (m: number) => void) => { const q = parseFloat(v); if (q > 0) aplicar(q / 100); };
  /** Una fila de la distribución: nombre, cantidad, separación en cm y una aclaración. */
  const fila = (nombre: string, ayuda: string, n: number, maxN: number, alCambiarN: (n: number) => void,
                s: number, minS: number, alCambiarS: (m: number) => void, nota?: string) => (
    <tr className="border-t border-[var(--sb-border)]" title={ayuda}>
      <td className="py-[3px] pr-2">{nombre}{nota && <span className="block text-[9.5px] leading-[11px] text-[var(--sb-text-dim)]">{nota}</span>}</td>
      <td className="py-[3px] text-center">
        <input type="number" min={0} max={maxN} step={1} aria-label={`${nombre}: cantidad`} className="sb-input w-[46px] px-1 text-center font-mono"
               value={n} onChange={(e) => alCambiarN(entero(e.target.value, 0, maxN))} />
      </td>
      <td className="py-[3px] text-center text-[var(--sb-text-dim)]">@</td>
      <td className="py-[3px]">
        <span className="flex items-center gap-1">
          <input type="number" min={minS} max={60} step={0.5} aria-label={`${nombre}: separación en cm`} className="sb-input w-[54px] px-1 text-center font-mono"
                 value={aCm(s)} onChange={(e) => cm(e.target.value, alCambiarS)} />
          <span className="text-[var(--sb-text-dim)]">cm</span>
        </span>
      </td>
    </tr>
  );

  return (
    <VentanaFlotante x={x} y={y} ancho={326}>
      <div className="mb-2 flex items-center">
        <span className="flex-1 font-semibold">Estribos · Tramo {clic.tramoIdx + 1}</span>
        <button type="button" title="Cerrar" onClick={onCerrar} className="text-[var(--sb-text-dim)] hover:text-[var(--sb-text)]">
          <X size={12} />
        </button>
      </div>

      {/* Estribo: diámetro y ramas */}
      <div className="mb-1 flex items-center gap-2">
        <span className="w-[62px] text-[var(--sb-text-dim)]">Diámetro</span>
        <select className="sb-input w-[70px]" value={f.diametro} onChange={(e) => cambiar({ diametro: e.target.value })}>
          {DIAMETROS_ESTRIBO.map((d) => <option key={d} value={d}>Ø{d}</option>)}
        </select>
        <span className="ml-2 text-[var(--sb-text-dim)]">Ramas</span>
        <input type="number" min={2} max={8} step={1} className="sb-input w-[46px] text-center font-mono"
               value={f.n_ramas} onChange={(e) => cambiar({ n_ramas: Math.max(2, Math.min(8, parseInt(e.target.value, 10) || 2)) })} />
      </div>
      <label className="mb-2 ml-[70px] flex items-center gap-1.5 text-[10.5px]">
        <input type="checkbox" className="sb-check" checked={f.solo_izquierda} onChange={(e) => cambiar({ solo_izquierda: e.target.checked })} />
        Distribuir solo desde la cara izquierda
      </label>

      {/* Distribución, desde cada cara hacia el centro */}
      <table className="mb-2 w-full border-collapse text-[10.5px]">
        <thead>
          <tr className="text-[9.5px] uppercase tracking-wide text-[var(--sb-text-dim)]">
            <th className="pb-1 text-left font-semibold">Desde la cara</th>
            <th className="pb-1 font-semibold">Cantidad</th>
            <th />
            <th className="pb-1 text-left font-semibold">Separación</th>
          </tr>
        </thead>
        <tbody>
          {fila("Primer estribo", "Distancia del primer estribo a la cara del apoyo", f.n1, 5, (n) => cambiar({ n1: n }), f.s1, 2, (m) => cambiar({ s1: m }))}
          {fila("Confinamiento", "Estribos de la zona de confinamiento (So)", f.n_confinados, 50, (n) => cambiar({ n_confinados: n }), f.So, 4, (m) => cambiar({ So: m }))}
          {fila("Transición", "Entre el confinamiento y el resto", f.n_transicion ?? 0, 50, (n) => cambiar({ n_transicion: n }),
            f.S_transicion ?? f.Snc, 4, (m) => cambiar({ S_transicion: m }), "0 = sin transición")}
          {fila("Resto", "Hasta el centro del vano", f.n_resto, 80, (n) => cambiar({ n_resto: n }), f.Snc, 5, (m) => cambiar({ Snc: m }),
            "0 = en todo el resto del vano")}
        </tbody>
      </table>

      {/* Acero de piel (torsión o piel): barras por cara lateral; 0 = sin piel. Sin tocar: el que propone el diseño */}
      <div className="mb-2 flex items-center gap-2 border-t border-[var(--sb-border)] pt-1.5" title="Acero longitudinal en las caras laterales (torsión, E.060 11.6.6.2, o piel, 10.6.7)">
        <span className="w-[62px] text-[var(--sb-text-dim)]">Piel</span>
        <input type="number" min={0} max={6} step={1} aria-label="Piel: barras por cara" className="sb-input w-[46px] px-1 text-center font-mono"
               value={piel?.n ?? 0}
               onChange={(e) => { const n = Math.max(0, Math.min(6, parseInt(e.target.value, 10) || 0)); cambiar({ piel: n > 0 ? { n, diametro: piel?.diametro ?? '3/8"' } : null }); }} />
        <span className="text-[var(--sb-text-dim)]">Ø</span>
        <select className="sb-input w-[64px]" aria-label="Piel: diámetro" value={piel?.diametro ?? '3/8"'} disabled={!piel?.n}
                onChange={(e) => cambiar({ piel: { n: piel?.n ?? 1, diametro: e.target.value } })}>
          {DIAMETROS_PIEL.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        <span className="text-[var(--sb-text-dim)]">c/cara{f.piel === undefined ? " (del diseño)" : ""}</span>
      </div>

      <div className="mb-2 rounded-[3px] bg-[var(--sb-panel)] px-2 py-1 text-[10.5px]">
        {/* El rótulo del plano, con el mismo compositor que el alzado y la memoria, y los n1 primeros estribos editados */}
        <span className="text-[var(--sb-text-dim)]">Queda: </span>
        <span className="text-[var(--sb-text)]">{textoRotuloEstribos(1, 0, textoDistribucionEstribo(f))}{f.n_ramas > 2 ? ` (${f.n_ramas} ramas)` : ""}</span>
      </div>

      <div className="flex items-center">
        <div className="flex-1" />
        <button type="button" className="sb-btn sb-btn-primary w-[68px]" onClick={onCerrar}>OK</button>
      </div>
    </VentanaFlotante>
  );
}
