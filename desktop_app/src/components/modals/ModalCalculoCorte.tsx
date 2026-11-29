import type { ReactNode } from "react";
import { useBeamStore } from "../../store/useBeamStore";
import { VentanaModal } from "./VentanaModal";

const f2 = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v.toFixed(2) : "—");
const NOMBRE_TERMINO: Record<string, string> = {
  x_teo_mas_le: "Corte teórico + max(d, 12db)", doce_db: "12 db", Ld: "Longitud de desarrollo Ld", coef_Ln: "Ln / coeficiente",
};

/** Comprobación de la longitud de corte de un bastón (E.060 12.10 y 12.11), con los datos del diseño de motor. */
export function ModalCalculoCorte() {
  const s = useBeamStore();
  const p = s.vigaActiva ? s.disenos[s.vigaActiva] : undefined;
  const [id, lado] = (s.corteBarra ?? "|").split("|");
  const b = p?.barras_despiece.find((q) => q.id_barra === id);
  const m = /_(SUP|INF)_APOYO_(\d+)_ESC_(\d+)/.exec(id);
  const nudo = m && p?.detallado ? p.detallado.nudos[m[1] === "SUP" ? "superior" : "inferior"]?.[Number(m[2])] : undefined;
  const esc = nudo?.piezas?.flatMap((q: { escalones: { escalon: number }[] }) => q.escalones).find((e: { escalon: number }) => e.escalon === Number(m?.[3]));
  const datos = esc?.lados?.[lado] ?? esc?.lados?.izq ?? esc?.lados?.der;
  const tramo = b?.apoyo_idx != null ? (lado === "izq" ? b.apoyo_idx : b.apoyo_idx + 1) : (b?.tramo_idx ?? 0) + 1;

  const filas: [ReactNode, string, string][] = datos ? [
    ["Corte teórico (donde la corrida ya resiste Mu)", "m", f2(datos.x_teo)],
    ["Prolongación le = máx(d, 12db) (E.060 12.10.3)", "m", f2(datos.le)],
    ...Object.entries(datos.terminos as Record<string, number>).map(([k, v]) => [
      <span className={k === datos.gobierna ? "font-semibold" : ""}>{NOMBRE_TERMINO[k] ?? k}{k === datos.gobierna ? "  ← gobierna" : ""}</span>, "m", f2(v)] as [ReactNode, string, string]),
    ["Longitud requerida (máximo)", "m", f2(datos.L_requerida)],
    ["Longitud adoptada (múltiplo de 0.05 m)", "m", f2(datos.L_final)],
    ["ϕMn de la corrida en la sección de corte", "tonf·m", f2(datos.phiMn_base)],
    ["Peralte efectivo d", "cm", f2(datos.d)],
  ] : [];

  return (
    <VentanaModal titulo={`Cálculo del corte: ${b ? `${b.cantidad}ø${b.diametro}` : ""} · Tramo ${tramo}`} ancho={520} onCerrar={s.cerrarModal}
                  pie={<><div className="flex-1" /><button type="button" className="sb-btn w-[76px]" onClick={s.cerrarModal}>Cerrar</button></>}>
      <div className="px-3 py-2 text-[11px]">
        {!datos ? (
          <p className="text-[var(--sb-text-dim)]">No hay datos de corte para esta barra (las corridas y los balancines no se cortan por escalones).</p>
        ) : (
          <>
            <p className="mb-2 text-[var(--sb-text-dim)]">
              Bastón {nudo.cara === "sup" ? "superior" : "inferior"} en el apoyo {nudo.label} ({nudo.tipo_apoyo}), lado {lado === "izq" ? "izquierdo" : "derecho"},
              escalón {esc.escalon}: {String(esc.texto).replace(/Ø/g, "ø")}. La longitud desde la cara del apoyo es el mayor de los criterios (E.060 12.10 y 12.11).
            </p>
            <table className="w-full border-collapse">
              <thead><tr className="border-b border-[var(--sb-border)] text-left text-[10px] text-[var(--sb-text-dim)]"><th className="py-1 font-normal">CONCEPTO</th><th className="font-normal">UNIDAD</th><th className="text-right font-normal">VALOR</th></tr></thead>
              <tbody>{filas.map(([c, u, v], i) => (
                <tr key={i} className={i % 2 ? "bg-[var(--sb-panel)]" : ""}><td className="py-[3px] pr-2">{c}</td><td className="text-[var(--sb-text-dim)]">{u}</td><td className="text-right font-mono">{v}</td></tr>
              ))}</tbody>
            </table>
            {datos.notas?.length > 0 && <ul className="mt-2 list-disc pl-4 text-[var(--sb-text-dim)]">{datos.notas.map((n: string) => <li key={n}>{n}</li>)}</ul>}
          </>
        )}
      </div>
    </VentanaModal>
  );
}
