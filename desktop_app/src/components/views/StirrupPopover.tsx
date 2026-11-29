import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { DIAMETROS_ESTRIBO } from "../../engine/aceros";
import { textoDistribucionEstribo } from "../../engine/capacidad";
import { useBeamStore } from "../../store/useBeamStore";
import type { EdicionEstribo, EstriboRender } from "../../types/beamDTO";

export interface EstriboClic {
  tramoIdx: number;
  px: number;
  py: number;
}

const aCm = (m: number): number => Math.round(m * 1000) / 10;

export function StirrupPopover({ clic, original, edicion, anchoPanel, altoPanel, onCerrar }: {
  clic: EstriboClic;
  original: EstriboRender;
  edicion?: EdicionEstribo;
  anchoPanel: number;
  altoPanel: number;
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
  useEffect(() => { setF(edicion ?? inicial); }, [clic.tramoIdx]); // eslint-disable-line react-hooks/exhaustive-deps

  const cambiar = (parcial: Partial<EdicionEstribo>) => {
    const nuevo = { ...f, ...parcial };
    setF(nuevo);
    editarEstribo(clic.tramoIdx, nuevo);
  };

  const x = Math.max(6, Math.min(clic.px - 120, anchoPanel - 336));
  const y = Math.max(6, Math.min(clic.py + 14, altoPanel - 268));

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
    <div className="absolute z-30 w-[326px] rounded-[4px] border border-[var(--sb-border-strong)] bg-[var(--sb-bg)] p-2.5 text-[11px] shadow-xl"
         style={{ left: x, top: y }} onMouseDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}>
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
          {DIAMETROS_ESTRIBO.map((d) => <option key={d} value={d}>ø{d}</option>)}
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

      <div className="mb-2 rounded-[3px] bg-[var(--sb-panel)] px-2 py-1 text-[10.5px]">
        <span className="text-[var(--sb-text-dim)]">Queda: </span>
        <span className="font-mono text-[var(--sb-text)]">{textoDistribucionEstribo(f)}</span>
      </div>

      <div className="flex items-center">
        <div className="flex-1" />
        <button type="button" className="sb-btn sb-btn-primary w-[68px]" onClick={onCerrar}>OK</button>
      </div>
    </div>
  );
}
