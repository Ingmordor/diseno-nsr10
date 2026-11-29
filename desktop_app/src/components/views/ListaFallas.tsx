import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { textoBreve, type MotivoFalla } from "../../lib/mensajesFalla";
import { useBeamStore } from "../../store/useBeamStore";

/**
 * Motivos que no cumplen. Clic en el texto: señala dónde ocurre. Ojo: ignora la alerta, que sigue a la vista apagada.
 * Círculo «i»: otras soluciones y el artículo de la norma.
 */
/** breve: sin tramo ni ubicación, para la tarjeta que sale junto al punto de falla. */
export function ListaFallas({ motivos, idViga, onInfo, onUbicar, breve = false }: { motivos: MotivoFalla[]; idViga?: string | null; onInfo?: () => void; onUbicar?: (m: MotivoFalla) => void; breve?: boolean }) {
  const [abierto, setAbierto] = useState<number | null>(null);
  const ignoradas = useBeamStore((s) => (idViga ? s.ignoradas[idViga] : undefined));
  const alternar = useBeamStore((s) => s.alternarIgnorada);
  return (
    <ul className="select-text">
      {motivos.map((m, i) => {
        const ignorada = Boolean(m.id && ignoradas?.includes(m.id));
        return (
          <li key={m.id ?? i} className={`py-[3px] [&+li]:border-t [&+li]:border-[var(--sb-border)] ${ignorada ? "opacity-45" : ""}`}>
            <div className="flex items-start gap-1.5">
              <span className={`flex-1 ${onUbicar && m.lugar ? "cursor-pointer hover:underline" : ""}`} title={onUbicar && m.lugar ? "Señalar dónde ocurre" : undefined}
                    onClick={() => { if (m.lugar) { onUbicar?.(m); onInfo?.(); } }}>{breve ? textoBreve(m.texto) : m.texto}</span>
              {idViga && m.id && (
                <button type="button" aria-label={ignorada ? "Volver a considerar" : "Ignorar alerta"} title={ignorada ? "Volver a considerar esta alerta" : "Ignorar esta alerta: ya no cuenta como error"}
                        onClick={() => { alternar(idViga, m.id!); onInfo?.(); }}
                        className="mt-[1px] flex h-[14px] w-[16px] shrink-0 items-center justify-center rounded-[2px] text-[var(--sb-text-dim)] hover:bg-[var(--sb-hover-ui)] hover:text-[var(--sb-text)]">
                  {ignorada ? <Eye size={12} /> : <EyeOff size={12} />}
                </button>
              )}
              {(m.detalle || m.norma) && (
                <button type="button" aria-label="Más información" aria-expanded={abierto === i}
                        onClick={() => { setAbierto(abierto === i ? null : i); onInfo?.(); }}
                        className={`mt-[1px] flex h-[14px] w-[14px] shrink-0 items-center justify-center rounded-full border font-serif text-[10px] font-bold italic leading-none ${
                          abierto === i ? "border-[var(--sb-select)] bg-[var(--sb-select)] text-white" : "border-[var(--sb-text-dim)] text-[var(--sb-text-dim)] hover:border-[var(--sb-select)] hover:text-[var(--sb-select)]"}`}>
                  i
                </button>
              )}
            </div>
            {abierto === i && (
              <div className="mt-1 rounded-[2px] bg-[var(--sb-hover-ui)] px-1.5 py-1 text-[var(--sb-text)]">
                {m.detalle && <div>{m.detalle}</div>}
                {m.norma && <div className="text-[var(--sb-text-dim)]">Artículo: {m.norma}</div>}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
