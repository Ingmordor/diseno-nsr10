import { Copy, Download, Maximize, ZoomIn, ZoomOut } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { A4_VERTICAL, abrirDescarga, descargarMemoria, type FormatoDescarga, type Papel } from "../../lib/descargaMemoria";

const ZOOM_MIN = 0.5, ZOOM_MAX = 3;
const BTN_ZOOM = "flex h-[20px] w-[22px] items-center justify-center rounded-[3px] hover:bg-[var(--sb-hover-ui)] disabled:opacity-40";
const acotar = (z: number) => Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)) * 100) / 100;

/** Zoom de un documento dentro de su visor, igual que la memoria de vigas: Ctrl + rueda, Ctrl + «+», «−», «0», de 50 % a 300 %. */
export function useZoomMemoria(anchoHoja: number) {
  const [zoom, setZoom] = useState(1.18);
  const visor = useRef<HTMLDivElement>(null);
  const ajustarAncho = useCallback(() => {
    // El ancho visible es el del contenedor con scroll: el del visor crece con una hoja más ancha que la ventana
    if (visor.current) setZoom(acotar(((visor.current.parentElement ?? visor.current).clientWidth - 40) / anchoHoja));
  }, [anchoHoja]);

  useEffect(() => {
    const el = visor.current;
    if (!el) return;
    const rueda = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      setZoom((z) => acotar(z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
    };
    const tecla = (e: KeyboardEvent) => {
      if (!e.ctrlKey) return;
      if (e.key === "+" || e.key === "=") { e.preventDefault(); setZoom((z) => acotar(z + 0.1)); }
      else if (e.key === "-") { e.preventDefault(); setZoom((z) => acotar(z - 0.1)); }
      else if (e.key === "0") { e.preventDefault(); setZoom(1); }
    };
    el.addEventListener("wheel", rueda, { passive: false });
    window.addEventListener("keydown", tecla);
    return () => { el.removeEventListener("wheel", rueda); window.removeEventListener("keydown", tecla); };
  });
  return { zoom, setZoom, visor, ajustarAncho };
}

/** Botones de zoom de la barra de la memoria. */
export function ControlesZoom({ zoom, setZoom, ajustarAncho }: { zoom: number; setZoom: (z: number) => void; ajustarAncho: () => void }) {
  return (
    <>
      <button type="button" className={BTN_ZOOM} title="Alejar (Ctrl + rueda o Ctrl + −)" disabled={zoom <= ZOOM_MIN} onClick={() => setZoom(acotar(zoom - 0.1))}><ZoomOut size={13} /></button>
      <button type="button" className="h-[20px] w-[42px] rounded-[3px] text-center hover:bg-[var(--sb-hover-ui)]" title="Tamaño real (Ctrl + 0)" onClick={() => setZoom(1)}>{Math.round(zoom * 100)} %</button>
      <button type="button" className={BTN_ZOOM} title="Acercar (Ctrl + rueda o Ctrl + +)" disabled={zoom >= ZOOM_MAX} onClick={() => setZoom(acotar(zoom + 0.1))}><ZoomIn size={13} /></button>
      <button type="button" className={BTN_ZOOM} title="Ajustar al ancho de la ventana" onClick={ajustarAncho}><Maximize size={12} /></button>
    </>
  );
}

const BTN_DESCARGA = "flex h-[20px] items-center gap-1 rounded-[3px] px-1.5 text-[var(--sb-text)] hover:bg-[var(--sb-hover-ui)] disabled:opacity-40";
const NOMBRE_FORMATO: Record<FormatoDescarga, string> = { pdf: "PDF", docx: "Word" };

/** Barra de todas las memorias: «PDF» y «Word» descargan la hoja a la carpeta Descargas en un clic (A4 vertical, nombre
 *  «Memoria de cálculo - {nombre}», sufijo « (1)» si ya existe), copiar el texto, lo propio de cada memoria (`children`:
 *  el selector del elemento, avisos) y el zoom. Tras descargar, el nombre del archivo queda unos segundos: clic, lo abre. */
export function BarraMemoria({ hoja, nombre, papel = A4_VERTICAL, zoom, copiar, children }: {
  hoja: RefObject<HTMLDivElement>; nombre: string; papel?: Papel; zoom: ReturnType<typeof useZoomMemoria>;
  /** Texto que se copia (por defecto, el de la hoja). */
  copiar?: { titulo: string; texto: (h: HTMLElement) => string }; children?: ReactNode;
}) {
  const [copiado, setCopiado] = useState(false);
  const [desc, setDesc] = useState<{ ocupado?: FormatoDescarga; ruta?: string; error?: string }>({});
  useEffect(() => {
    if (!desc.ruta && !desc.error) return;
    const t = setTimeout(() => setDesc({}), desc.error ? 15000 : 10000);
    return () => clearTimeout(t);
  }, [desc]);
  const descargar = async (f: FormatoDescarga) => {
    if (!hoja.current || desc.ocupado) return;
    setDesc({ ocupado: f });
    setDesc(await descargarMemoria(f, hoja.current, nombre, papel).catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) })));
  };
  const tamano = papel.papel + (papel.horizontal ? " horizontal" : "");
  return (
    <div className="flex h-[28px] shrink-0 items-center gap-2 border-y border-[var(--sb-border)] bg-[var(--sb-panel)] px-2 text-[10.5px] text-[var(--sb-text-dim)]">
      {(["pdf", "docx"] as const).map((f) => (
        <button key={f} type="button" className={BTN_DESCARGA} disabled={!!desc.ocupado} onClick={() => void descargar(f)}
                title={`Descargar ${NOMBRE_FORMATO[f]} (${tamano}) en la carpeta Descargas`}>
          <Download size={12} className={desc.ocupado === f ? "sb-pulso" : ""} />{NOMBRE_FORMATO[f]}
        </button>
      ))}
      <button type="button" title={copiado ? "¡Copiado!" : (copiar?.titulo ?? "Copiar texto")} className={copiado ? "text-[var(--sb-brand)]" : ""}
              onClick={() => {
                if (!hoja.current) return;
                void navigator.clipboard.writeText(copiar ? copiar.texto(hoja.current) : hoja.current.innerText);
                setCopiado(true); setTimeout(() => setCopiado(false), 1500);
              }}>
        <Copy size={12} />
      </button>
      {children}
      <div className="flex-1" />
      {desc.ruta && (
        <button type="button" className="min-w-0 truncate text-[var(--sb-brand)] hover:underline" title={`Abrir ${desc.ruta}`} onClick={() => abrirDescarga(desc.ruta!)}>
          ✓ {desc.ruta.split(/[\\/]/).pop()}
        </button>
      )}
      {desc.error && <span className="min-w-0 truncate text-[var(--sb-label-orange)]" title={desc.error}>{desc.error}</span>}
      <ControlesZoom zoom={zoom.zoom} setZoom={zoom.setZoom} ajustarAncho={zoom.ajustarAncho} />
    </div>
  );
}
