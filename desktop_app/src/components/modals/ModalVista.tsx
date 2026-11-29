import { VISUALIZACION_INICIAL } from "../../lib/anotaciones";
import { coloresPlano, NOMBRES_ELEMENTO, NOMBRES_PALETA, paletasDisponibles, paletaVigente, type NumeroPaleta } from "../../lib/colores";
import { useBeamStore } from "../../store/useBeamStore";
import { PanelFiltro } from "../ui/PanelFiltro";
import { Seccion, VentanaModal } from "./VentanaModal";

/** Ver > Filtros: el filtro de la ventana activa, igual que el botón de la cinta rápida. */
export function ModalFiltros() {
  const cerrar = useBeamStore((s) => s.cerrarModal);
  return (
    <VentanaModal titulo="Filtro de la ventana activa" ancho={240} onCerrar={cerrar} maximizable={false} minimizable={false}
                  pie={<><div className="flex-1" /><button type="button" className="sb-btn w-[76px]" onClick={cerrar}>Cerrar</button></>}>
      <div className="px-2 pt-1 text-[11px]"><PanelFiltro /></div>
    </VentanaModal>
  );
}

function Muestras({ paleta }: { paleta: NumeroPaleta }) {
  const tema = useBeamStore((s) => s.tema);
  const c = coloresPlano(paleta, {}, tema);
  return (
    <span className="ml-auto flex gap-[3px]">
      {NOMBRES_ELEMENTO.map(([k, nombre]) => (
        <span key={k} title={nombre} className="h-[12px] w-[16px] rounded-[2px] border border-[var(--sb-border-strong)]" style={{ background: c[k] }} />
      ))}
    </span>
  );
}

const ESCALAS_TEXTO = [0.75, 0.9, 1, 1.15, 1.3, 1.5];

/** Opciones > Visualización: tamaño de las anotaciones de planta y elevación y su tamaño mínimo en pantalla. */
export function ModalVisualizacion() {
  const cerrar = useBeamStore((s) => s.cerrarModal);
  const v = useBeamStore((s) => s.visualizacion);
  const setV = useBeamStore((s) => s.setVisualizacion);
  const cm = (m: number) => `${Math.round(m * v.escalaTexto * 100)} cm`;
  return (
    <VentanaModal titulo="Visualización" ancho={360} onCerrar={cerrar} maximizable={false} minimizable={false}
                  pie={<>
                    <button type="button" className="sb-btn" onClick={() => setV(VISUALIZACION_INICIAL)}>Restablecer</button>
                    <div className="flex-1" />
                    <button type="button" className="sb-btn w-[76px]" onClick={cerrar}>Cerrar</button>
                  </>}>
      <div className="px-3 pt-2 text-[11px]">
        <Seccion titulo="Texto de anotaciones (planta y elevación)">
          <label className="flex h-[24px] items-center gap-2">
            <span className="flex-1">Tamaño del texto</span>
            <select className="sb-input h-[20px] w-[84px]" value={v.escalaTexto} onChange={(e) => setV({ escalaTexto: Number(e.target.value) })}>
              {ESCALAS_TEXTO.map((f) => <option key={f} value={f}>{Math.round(f * 100)} %</option>)}
            </select>
          </label>
          <p className="mb-1 text-[10.5px] text-[var(--sb-text-dim)]">
            Altura en el modelo: cotas {cm(0.16)}, nombres {cm(0.15)}, ejes {cm(0.26)}. Se dibujan a escala, como en el plano.
          </p>
          <label className="flex h-[24px] cursor-pointer items-center gap-1.5">
            <input type="checkbox" className="sb-check" checked={v.minimo} onChange={(e) => setV({ minimo: e.target.checked })} />
            <span className="flex-1">Mantener un tamaño mínimo en pantalla</span>
            <input type="number" min={5} max={16} step={1} disabled={!v.minimo} aria-label="Tamaño mínimo en píxeles"
                   className="sb-input h-[20px] w-[44px] px-1 text-center" value={v.minimoPx}
                   onChange={(e) => { const n = parseInt(e.target.value, 10); if (n >= 5 && n <= 16) setV({ minimoPx: n }); }} />
            <span className="text-[var(--sb-text-dim)]">px</span>
          </label>
          <p className="mb-1 text-[10.5px] text-[var(--sb-text-dim)]">
            Al alejar la vista los textos no bajan de este tamaño; al acercarla crecen con el dibujo.
          </p>
        </Seccion>
      </div>
    </VentanaModal>
  );
}

/** Ver > Colores: paleta (la combinada por defecto), color de cada elemento y tipo de muro que se muestra. */
export function ModalColores() {
  const cerrar = useBeamStore((s) => s.cerrarModal);
  const paleta = useBeamStore((s) => s.paletaColores);
  const personal = useBeamStore((s) => s.coloresPersonal);
  const tema = useBeamStore((s) => s.tema);
  const colorArea = useBeamStore((s) => s.colorArea);
  const setPaleta = useBeamStore((s) => s.setPaletaColores);
  const setColor = useBeamStore((s) => s.setColorElemento);
  const setColorArea = useBeamStore((s) => s.setColorArea);
  const c = coloresPlano(paleta, personal, tema);
  return (
    <VentanaModal titulo="Colores" ancho={340} onCerrar={cerrar} maximizable={false} minimizable={false}
                  pie={<>
                    <button type="button" className="sb-btn" disabled={!Object.keys(personal).length} onClick={() => setPaleta(paleta)}>Restablecer colores</button>
                    <div className="flex-1" />
                    <button type="button" className="sb-btn w-[76px]" onClick={cerrar}>Cerrar</button>
                  </>}>
      <div className="px-3 pt-2 text-[11px]">
        <Seccion titulo="Paleta">
          {paletasDisponibles(tema).map((n) => [n, NOMBRES_PALETA[n]] as const).map(([n, t]) => (
            <label key={n} className="flex h-[22px] cursor-pointer items-center gap-1.5">
              <input type="radio" className="sb-check" name="paleta" checked={paletaVigente(paleta, tema) === n} onChange={() => setPaleta(n)} />{t}
              <Muestras paleta={n} />
            </label>
          ))}
        </Seccion>
        <Seccion titulo="Color de cada elemento">
          {NOMBRES_ELEMENTO.map(([k, nombre]) => (
            <label key={k} className="flex h-[24px] cursor-pointer items-center">
              <span className="flex-1">{nombre}</span>
              <input type="color" aria-label={nombre} className="h-[18px] w-[44px] cursor-pointer rounded-[2px] border border-[var(--sb-border-strong)] bg-transparent p-0" value={c[k]} onChange={(e) => setColor(k, e.target.value)} />
            </label>
          ))}
        </Seccion>
        <Seccion titulo="Mostrar los muros como" className="mb-1">
          <div className="flex gap-4">
            <label className="flex cursor-pointer items-center gap-1.5"><input type="radio" className="sb-check" name="muro" checked={colorArea === "albanileria"} onChange={() => setColorArea("albanileria")} />Albañilería</label>
            <label className="flex cursor-pointer items-center gap-1.5"><input type="radio" className="sb-check" name="muro" checked={colorArea === "concreto"} onChange={() => setColorArea("concreto")} />Concreto</label>
          </div>
        </Seccion>
      </div>
    </VentanaModal>
  );
}
